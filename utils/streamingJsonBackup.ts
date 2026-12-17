import {
    compactAuditLogRow,
    DEFAULT_AUDIT_BACKUP_MAX_NON_WA,
    DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS,
    isAuditLogRowOversized,
} from './auditLogCompact';

export interface StreamingJsonProgress {
    bytesRead: number;
    totalBytes: number;
    charsProcessed: number;
    auditLogsCompacted: number;
    auditLogsSkipped: number;
}

export interface StreamingJsonParseOptions {
    compactAuditLogs?: boolean;
    maxNonWaAuditLogs?: number;
    maxAuditSnapshotChars?: number;
    maxAuditItemChars?: number;
    maxSingleValueChars?: number;
    totalBytes?: number;
    getBytesRead?: () => number;
    onProgress?: (progress: StreamingJsonProgress) => void;
}

const DEFAULT_MAX_AUDIT_ITEM_CHARS = 24_000_000; // 24M chars per single audit log row before skipping
const DEFAULT_MAX_SINGLE_VALUE_CHARS = 250_000_000; // Matches MAX_SAFE_BASE64_OUTPUT_CHARS ceiling
const STREAMED_NESTED_OBJECT_KEYS = new Set(['data']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

type FrameType = 'object' | 'array';

interface ContainerFrame {
    type: FrameType;
    key: string;
    targetObj?: Record<string, unknown>;
    targetArr?: unknown[];
    pendingKey?: string;
    expecting:
        | 'key_or_end'
        | 'colon'
        | 'value'
        | 'comma_or_end'
        | 'item_or_end';
    nonWaAuditKept?: Array<{ sortTs: number; item: Record<string, any> }>;
    waAuditKept?: unknown[];
}

const isWhitespace = (code: number): boolean =>
    code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;

const isDelimiter = (code: number): boolean =>
    isWhitespace(code) || code === 0x2c || code === 0x5d || code === 0x7d || code === 0x3a;

const safeJsonParse = (raw: string): unknown =>
    JSON.parse(raw, (key, value) => (FORBIDDEN_KEYS.has(key) ? undefined : value));

const getAuditTs = (item: Record<string, any>): number => {
    if (typeof item.lastModified === 'number' && Number.isFinite(item.lastModified)) {
        return item.lastModified;
    }
    if (typeof item.created_at === 'string') {
        const parsed = Date.parse(item.created_at);
        if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
};

const nowMs = (): number =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

const yieldToMain = (): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, 0);
    });

/**
 * Incrementally parses a top-level JSON object (and its table arrays, including nested
 * `data: { ... }` for staff inbox files) from a `ReadableStream<Uint8Array>` without
 * ever assembling a monolithic JSON string.
 */
export const parseLargeJsonBackupStream = async (
    stream: ReadableStream<Uint8Array>,
    options: StreamingJsonParseOptions = {}
): Promise<Record<string, unknown>> => {
    const compactAudit = options.compactAuditLogs !== false;
    const maxNonWaAuditLogs = options.maxNonWaAuditLogs ?? DEFAULT_AUDIT_BACKUP_MAX_NON_WA;
    const maxAuditSnapshotChars = options.maxAuditSnapshotChars ?? DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS;
    const maxAuditItemChars = options.maxAuditItemChars ?? DEFAULT_MAX_AUDIT_ITEM_CHARS;
    const maxSingleValueChars = options.maxSingleValueChars ?? DEFAULT_MAX_SINGLE_VALUE_CHARS;
    const totalBytes = options.totalBytes ?? 0;

    const decoder = new TextDecoder('utf-8', { fatal: false });
    const reader = stream.getReader();

    let rawBytesRead = 0;
    let charsProcessed = 0;
    let auditLogsCompacted = 0;
    let auditLogsSkipped = 0;
    let sawFirstChar = false;
    let finishedRoot = false;
    let lastYield = nowMs();

    const stack: ContainerFrame[] = [];
    let rootObj: Record<string, unknown> | null = null;

    // Raw value/key capture state
    type CaptureMode = 'none' | 'string' | 'compound' | 'primitive' | 'key';
    let captureMode: CaptureMode = 'none';
    let captureParts: string[] = [];
    let captureLen = 0;
    let captureDepth = 0;
    let captureInString = false;
    let captureEscaped = false;
    let captureIsAuditItem = false;
    let captureSkipping = false;
    let captureLimit = maxSingleValueChars;

    const emitProgress = () => {
        if (!options.onProgress) return;
        options.onProgress({
            bytesRead: options.getBytesRead ? options.getBytesRead() : rawBytesRead,
            totalBytes,
            charsProcessed,
            auditLogsCompacted,
            auditLogsSkipped,
        });
    };

    const appendCaptured = (slice: string) => {
        if (!slice) return;
        captureLen += slice.length;
        if (captureSkipping) return;
        if (captureLen > captureLimit) {
            if (captureIsAuditItem) {
                captureSkipping = true;
                captureParts = [];
                return;
            }
            throw new Error(
                `Salah satu elemen JSON terlalu besar (${captureLen.toLocaleString()} karakter, melebihi batas aman).`
            );
        }
        captureParts.push(slice);
    };

    const startCapture = (mode: CaptureMode, firstChar: string, isAuditItem: boolean) => {
        captureMode = mode;
        captureParts = [];
        captureLen = 0;
        captureDepth = mode === 'compound' ? 1 : 0;
        captureInString = mode === 'string' || mode === 'key';
        captureEscaped = false;
        captureIsAuditItem = isAuditItem;
        captureSkipping = false;
        captureLimit = isAuditItem ? maxAuditItemChars : maxSingleValueChars;
        appendCaptured(firstChar);
    };

    const attachAuditItem = (frame: ContainerFrame, item: unknown) => {
        if (!frame.waAuditKept) frame.waAuditKept = [];
        if (!frame.nonWaAuditKept) frame.nonWaAuditKept = [];
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            return;
        }
        const row = item as Record<string, any>;
        if (row.table_name === 'whatsapp_logs') {
            frame.waAuditKept.push(row);
            return;
        }
        let stored = row;
        if (compactAudit && isAuditLogRowOversized(row, maxAuditSnapshotChars)) {
            stored = compactAuditLogRow(row, maxAuditSnapshotChars);
            auditLogsCompacted++;
        }
        if (maxNonWaAuditLogs <= 0) return;
        const entry = { sortTs: getAuditTs(stored), item: stored };
        frame.nonWaAuditKept.push(entry);
        // Trim periodically when exceeding 2x cap to keep memory bounded
        if (frame.nonWaAuditKept.length > Math.max(maxNonWaAuditLogs * 2, maxNonWaAuditLogs + 250)) {
            frame.nonWaAuditKept.sort((a, b) => a.sortTs - b.sortTs);
            frame.nonWaAuditKept = frame.nonWaAuditKept.slice(frame.nonWaAuditKept.length - maxNonWaAuditLogs);
        }
    };

    const deliverValue = (value: unknown, skipped: boolean) => {
        const frame = stack[stack.length - 1];
        if (!frame) throw new Error('Struktur JSON tidak valid.');
        if (frame.type === 'object') {
            if (frame.expecting !== 'value') {
                throw new Error('Format objek JSON tidak valid.');
            }
            const key = frame.pendingKey ?? '';
            frame.pendingKey = undefined;
            if (!skipped && frame.targetObj && !FORBIDDEN_KEYS.has(key)) {
                frame.targetObj[key] = value;
            }
            frame.expecting = 'comma_or_end';
        } else {
            if (frame.expecting !== 'item_or_end' && frame.expecting !== 'value') {
                throw new Error('Format array JSON tidak valid.');
            }
            if (!skipped) {
                if (frame.key === 'auditLogs' && compactAudit) {
                    attachAuditItem(frame, value);
                } else if (frame.targetArr) {
                    frame.targetArr.push(value);
                }
            }
            frame.expecting = 'comma_or_end';
        }
    };

    const finishCapture = () => {
        const mode = captureMode;
        const skipped = captureSkipping;
        const isAuditItem = captureIsAuditItem;
        const raw = skipped ? '' : captureParts.join('');
        captureMode = 'none';
        captureParts = [];
        captureLen = 0;
        captureDepth = 0;
        captureInString = false;
        captureEscaped = false;
        captureIsAuditItem = false;
        captureSkipping = false;

        if (mode === 'key') {
            const frame = stack[stack.length - 1];
            if (!frame || frame.type !== 'object') {
                throw new Error('Kunci properti JSON berada di luar objek.');
            }
            frame.pendingKey = JSON.parse(raw) as string;
            frame.expecting = 'colon';
            return;
        }

        if (skipped) {
            if (isAuditItem) auditLogsSkipped++;
            deliverValue(undefined, true);
            return;
        }

        let parsed: unknown;
        try {
            parsed = safeJsonParse(raw);
        } catch {
            if (isAuditItem) {
                auditLogsSkipped++;
                deliverValue(undefined, true);
                return;
            }
            throw new Error('Gagal mengurai nilai JSON pada file cadangan.');
        }
        deliverValue(parsed, false);
    };

    const closeContainer = (expectedType: FrameType) => {
        const frame = stack.pop();
        if (!frame || frame.type !== expectedType) {
            throw new Error('Kurung penutup JSON tidak cocok.');
        }
        if (frame.type === 'object') {
            if (frame.expecting !== 'key_or_end' && frame.expecting !== 'comma_or_end') {
                throw new Error('Objek JSON berakhir secara tidak terduga.');
            }
        } else {
            if (frame.expecting !== 'item_or_end' && frame.expecting !== 'comma_or_end') {
                throw new Error('Array JSON berakhir secara tidak terduga.');
            }
        }

        let result: unknown;
        if (frame.type === 'object') {
            result = frame.targetObj ?? {};
        } else if (frame.key === 'auditLogs' && compactAudit) {
            const wa = frame.waAuditKept ?? [];
            let nonWa = frame.nonWaAuditKept ?? [];
            if (nonWa.length > maxNonWaAuditLogs) {
                nonWa.sort((a, b) => a.sortTs - b.sortTs);
                nonWa = nonWa.slice(nonWa.length - maxNonWaAuditLogs);
            }
            result = [...wa, ...nonWa.map((e) => e.item)];
        } else {
            result = frame.targetArr ?? [];
        }

        if (stack.length === 0) {
            if (frame.type !== 'object') {
                throw new Error('Akar file cadangan JSON harus berupa objek.');
            }
            rootObj = result as Record<string, unknown>;
            finishedRoot = true;
        } else {
            deliverValue(result, false);
        }
    };

    const processTextChunk = async (text: string) => {
        let i = 0;
        const len = text.length;
        if (!sawFirstChar && len > 0) {
            if (text.charCodeAt(0) === 0xfeff) {
                i = 1;
            }
            if (i < len) sawFirstChar = true;
        }

        while (i < len) {
            if (captureMode === 'string' || captureMode === 'key') {
                const start = i;
                while (i < len) {
                    const ch = text.charCodeAt(i);
                    if (captureEscaped) {
                        captureEscaped = false;
                        i++;
                        continue;
                    }
                    if (ch === 0x5c) {
                        captureEscaped = true;
                        i++;
                        continue;
                    }
                    if (ch === 0x22) {
                        i++;
                        appendCaptured(text.slice(start, i));
                        finishCapture();
                        break;
                    }
                    i++;
                }
                if ((captureMode as CaptureMode) !== 'none' && i > start) {
                    appendCaptured(text.slice(start, i));
                }
            } else if (captureMode === 'compound') {
                const start = i;
                while (i < len) {
                    const ch = text.charCodeAt(i);
                    if (captureInString) {
                        if (captureEscaped) {
                            captureEscaped = false;
                        } else if (ch === 0x5c) {
                            captureEscaped = true;
                        } else if (ch === 0x22) {
                            captureInString = false;
                        }
                        i++;
                        continue;
                    }
                    if (ch === 0x22) {
                        captureInString = true;
                    } else if (ch === 0x7b || ch === 0x5b) {
                        captureDepth++;
                    } else if (ch === 0x7d || ch === 0x5d) {
                        captureDepth--;
                        if (captureDepth === 0) {
                            i++;
                            appendCaptured(text.slice(start, i));
                            finishCapture();
                            break;
                        }
                    }
                    i++;
                }
                if ((captureMode as CaptureMode) !== 'none' && i > start) {
                    appendCaptured(text.slice(start, i));
                }
            } else if (captureMode === 'primitive') {
                const start = i;
                let ended = false;
                while (i < len) {
                    if (isDelimiter(text.charCodeAt(i))) {
                        ended = true;
                        break;
                    }
                    i++;
                }
                if (i > start) {
                    appendCaptured(text.slice(start, i));
                }
                if (ended) {
                    finishCapture();
                }
            } else {
                const ch = text.charCodeAt(i);
                if (isWhitespace(ch)) {
                    i++;
                    continue;
                }
                if (finishedRoot) {
                    throw new Error('Terdapat karakter tambahan setelah akhir objek JSON.');
                }
                if (stack.length === 0) {
                    if (ch !== 0x7b) {
                        throw new Error('File bukan objek JSON yang valid (harus diawali "{").');
                    }
                    stack.push({
                        type: 'object',
                        key: '',
                        targetObj: {},
                        expecting: 'key_or_end',
                    });
                    i++;
                    continue;
                }

                const frame = stack[stack.length - 1];
                if (frame.type === 'object') {
                    if (frame.expecting === 'key_or_end') {
                        if (ch === 0x7d) {
                            closeContainer('object');
                            i++;
                        } else if (ch === 0x22) {
                            startCapture('key', '"', false);
                            i++;
                        } else {
                            throw new Error('Diharapkan nama properti JSON atau "}".');
                        }
                    } else if (frame.expecting === 'colon') {
                        if (ch === 0x3a) {
                            frame.expecting = 'value';
                            i++;
                        } else {
                            throw new Error('Diharapkan tanda ":" setelah nama properti JSON.');
                        }
                    } else if (frame.expecting === 'comma_or_end') {
                        if (ch === 0x2c) {
                            frame.expecting = 'key_or_end';
                            // Reject trailing comma by checking next non-ws via pending flag? handled cleanly:
                            // wait: use separate expecting check? Let's keep strict: next must be '"'
                            i++;
                            while (i < len && isWhitespace(text.charCodeAt(i))) i++;
                            if (i < len && text.charCodeAt(i) === 0x7d) {
                                throw new Error('Koma berlebih sebelum "}" pada JSON.');
                            }
                        } else if (ch === 0x7d) {
                            closeContainer('object');
                            i++;
                        } else {
                            throw new Error('Diharapkan "," atau "}" dalam objek JSON.');
                        }
                    } else if (frame.expecting === 'value') {
                        const key = frame.pendingKey ?? '';
                        const isForbidden = FORBIDDEN_KEYS.has(key);
                        const shouldStreamNestedObj =
                            ch === 0x7b && !isForbidden && stack.length === 1 && STREAMED_NESTED_OBJECT_KEYS.has(key);
                        const shouldStreamArr = ch === 0x5b && !isForbidden && stack.length <= 2;

                        if (shouldStreamNestedObj) {
                            stack.push({
                                type: 'object',
                                key,
                                targetObj: {},
                                expecting: 'key_or_end',
                            });
                        } else if (shouldStreamArr) {
                            stack.push({
                                type: 'array',
                                key,
                                targetArr: key === 'auditLogs' && compactAudit ? undefined : [],
                                expecting: 'item_or_end',
                            });
                        } else if (ch === 0x7b || ch === 0x5b) {
                            startCapture('compound', text[i], false);
                        } else if (ch === 0x22) {
                            startCapture('string', '"', false);
                        } else if (isDelimiter(ch)) {
                            throw new Error('Nilai properti JSON tidak terduga.');
                        } else {
                            startCapture('primitive', text[i], false);
                        }
                        i++;
                    }
                } else {
                    if (frame.expecting === 'item_or_end') {
                        if (ch === 0x5d) {
                            closeContainer('array');
                            i++;
                        } else {
                            const isAuditItem = frame.key === 'auditLogs' && compactAudit;
                            if (ch === 0x7b || ch === 0x5b) {
                                startCapture('compound', text[i], isAuditItem);
                            } else if (ch === 0x22) {
                                startCapture('string', '"', isAuditItem);
                            } else if (isDelimiter(ch)) {
                                throw new Error('Elemen array JSON tidak terduga.');
                            } else {
                                startCapture('primitive', text[i], isAuditItem);
                            }
                            i++;
                        }
                    } else if (frame.expecting === 'value') {
                        const isAuditItem = frame.key === 'auditLogs' && compactAudit;
                        if (ch === 0x7b || ch === 0x5b) {
                            startCapture('compound', text[i], isAuditItem);
                        } else if (ch === 0x22) {
                            startCapture('string', '"', isAuditItem);
                        } else if (isDelimiter(ch)) {
                            throw new Error('Elemen array JSON tidak terduga setelah koma.');
                        } else {
                            startCapture('primitive', text[i], isAuditItem);
                        }
                        i++;
                    } else if (frame.expecting === 'comma_or_end') {
                        if (ch === 0x2c) {
                            frame.expecting = 'value';
                            i++;
                        } else if (ch === 0x5d) {
                            closeContainer('array');
                            i++;
                        } else {
                            throw new Error('Diharapkan "," atau "]" dalam array JSON.');
                        }
                    }
                }
            }

            if (nowMs() - lastYield >= 24) {
                emitProgress();
                await yieldToMain();
                lastYield = nowMs();
            }
        }
        charsProcessed += len;
    };

    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
                rawBytesRead += value.byteLength;
                const decoded = decoder.decode(value, { stream: true });
                if (decoded.length > 0) {
                    await processTextChunk(decoded);
                }
            }
        }
        const tail = decoder.decode();
        if (tail.length > 0) {
            await processTextChunk(tail);
        }
        if (captureMode !== 'none') {
            throw new Error('File JSON terpotong sebelum selesai.');
        }
        if (!finishedRoot || !rootObj) {
            throw new Error('File JSON kosong atau tidak lengkap.');
        }
        emitProgress();
        return rootObj;
    } finally {
        try {
            reader.releaseLock();
        } catch {
            // ignore
        }
    }
};

export interface BlobInspectResult {
    isGzip: boolean;
    startsWithObject: boolean;
    headText: string;
}

export const inspectBackupBlobHeader = async (blob: Blob): Promise<BlobInspectResult> => {
    const headBuf = await blob.slice(0, Math.min(256, blob.size)).arrayBuffer();
    const bytes = new Uint8Array(headBuf);
    const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    let offset = 0;
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        offset = 3;
    }
    while (offset < bytes.length && isWhitespace(bytes[offset])) {
        offset++;
    }
    const startsWithObject = offset < bytes.length && bytes[offset] === 0x7b;
    const headText = !isGzip && startsWithObject ? new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(offset)) : '';
    return { isGzip, startsWithObject, headText };
};

export interface ReadLargeBlobResult {
    data: Record<string, unknown>;
    wasGzip: boolean;
    usedStreaming: boolean;
    auditLogsCompacted: number;
    auditLogsSkipped: number;
}

const PLAIN_STREAM_THRESHOLD_BYTES = 20 * 1024 * 1024; // 20 MB
const GZIP_STREAM_THRESHOLD_BYTES = 1 * 1024 * 1024; // 1 MB compressed

/**
 * Reads and parses a backup `.json` file or GZIP-compressed cloud `master_data.json` / `master_config.json`
 * `File`/`Blob` safely, using streaming decompression and parsing whenever the payload is large so
 * 600 MB+ backups and 500 MB+ decompressed master files never exceed V8's max string length.
 */
export const readBackupOrSyncBlob = async (
    blob: Blob,
    options: Omit<StreamingJsonParseOptions, 'totalBytes' | 'getBytesRead'> & { forceStreaming?: boolean } = {}
): Promise<ReadLargeBlobResult> => {
    const header = await inspectBackupBlobHeader(blob);
    let lastProgress: StreamingJsonProgress = {
        bytesRead: 0,
        totalBytes: blob.size,
        charsProcessed: 0,
        auditLogsCompacted: 0,
        auditLogsSkipped: 0,
    };
    const wrappedProgress = (p: StreamingJsonProgress) => {
        lastProgress = p;
        options.onProgress?.(p);
    };

    const runStreamed = async (asGzip: boolean): Promise<ReadLargeBlobResult> => {
        let compressedBytesRead = 0;
        const sourceStream = blob.stream();
        const countedStream =
            asGzip && typeof TransformStream !== 'undefined'
                ? sourceStream.pipeThrough(
                      new TransformStream<Uint8Array, Uint8Array>({
                          transform(chunk, controller) {
                              compressedBytesRead += chunk.byteLength;
                              controller.enqueue(chunk);
                          },
                      })
                  )
                : sourceStream;

        let targetStream: ReadableStream<Uint8Array> = countedStream;
        if (asGzip) {
            if (typeof DecompressionStream === 'undefined') {
                throw new Error('Browser ini tidak mendukung dekompresi GZIP (DecompressionStream). Gunakan browser versi terbaru.');
            }
            targetStream = countedStream.pipeThrough(
                new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>
            );
        }

        const data = await parseLargeJsonBackupStream(targetStream, {
            ...options,
            totalBytes: blob.size,
            getBytesRead: asGzip ? () => compressedBytesRead : undefined,
            onProgress: wrappedProgress,
        });

        return {
            data,
            wasGzip: asGzip,
            usedStreaming: true,
            auditLogsCompacted: lastProgress.auditLogsCompacted,
            auditLogsSkipped: lastProgress.auditLogsSkipped,
        };
    };

    const shouldStream =
        Boolean(options.forceStreaming) ||
        (header.isGzip ? blob.size >= GZIP_STREAM_THRESHOLD_BYTES : blob.size >= PLAIN_STREAM_THRESHOLD_BYTES);

    if (shouldStream) {
        if (header.isGzip) {
            try {
                return await runStreamed(true);
            } catch (gzErr) {
                if (header.startsWithObject) {
                    return await runStreamed(false);
                }
                throw gzErr;
            }
        }
        return await runStreamed(false);
    }

    const finalizeSmallObject = (parsed: unknown, wasGzip: boolean): ReadLargeBlobResult => {
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('File bukan objek JSON yang valid.');
        }
        const obj = parsed as Record<string, unknown>;
        let compacted = 0;
        if (options.compactAuditLogs !== false && Array.isArray(obj.auditLogs)) {
            const maxSnap = options.maxAuditSnapshotChars ?? DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS;
            const maxNonWa = options.maxNonWaAuditLogs ?? DEFAULT_AUDIT_BACKUP_MAX_NON_WA;
            const wa: unknown[] = [];
            const nonWa: Array<{ sortTs: number; item: Record<string, any> }> = [];
            for (const row of obj.auditLogs) {
                if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
                const r = row as Record<string, any>;
                if (r.table_name === 'whatsapp_logs') {
                    wa.push(r);
                } else {
                    let stored = r;
                    if (isAuditLogRowOversized(r, maxSnap)) {
                        stored = compactAuditLogRow(r, maxSnap);
                        compacted++;
                    }
                    nonWa.push({ sortTs: getAuditTs(stored), item: stored });
                }
            }
            const keptNonWa =
                nonWa.length > maxNonWa
                    ? nonWa.sort((a, b) => a.sortTs - b.sortTs).slice(nonWa.length - maxNonWa)
                    : nonWa;
            obj.auditLogs = [...wa, ...keptNonWa.map((e) => e.item)];
        }
        return {
            data: obj,
            wasGzip,
            usedStreaming: false,
            auditLogsCompacted: compacted,
            auditLogsSkipped: 0,
        };
    };

    try {
        if (header.isGzip) {
            if (typeof DecompressionStream === 'undefined') {
                throw new Error('Browser ini tidak mendukung dekompresi GZIP (DecompressionStream).');
            }
            const ds = blob.stream().pipeThrough(
                new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>
            );
            const text = await new Response(ds).text();
            return finalizeSmallObject(safeJsonParse(text.replace(/^\uFEFF/, '')), true);
        }
        const text = await blob.text();
        return finalizeSmallObject(safeJsonParse(text.replace(/^\uFEFF/, '')), false);
    } catch (err) {
        if (err instanceof RangeError || header.isGzip) {
            return await runStreamed(header.isGzip);
        }
        throw err;
    }
};
