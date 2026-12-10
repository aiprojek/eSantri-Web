/**
 * Utilities for chunked JSON serialization and memory-safe Base64 encoding so large
 * IndexedDB exports/sync bundles never hit V8's single-string length limit
 * (`RangeError: Invalid string length`).
 */

const DEFAULT_CHUNK_CHARS = 512 * 1024; // ~512K UTF-16 code units (~1 MB)
const SAFE_STRING_SLICE_CHARS = 256 * 1024;
const BASE64_CHUNK_BYTES = 3 * 8192; // 24,576 bytes (divisible by 3 -> zero mid-stream '=' padding)
export const MAX_SAFE_BASE64_OUTPUT_CHARS = 240_000_000;

const pushJsonStringParts = (value: string, parts: string[], sliceChars: number = SAFE_STRING_SLICE_CHARS): void => {
    if (value.length <= sliceChars) {
        parts.push(JSON.stringify(value));
        return;
    }
    parts.push('"');
    let idx = 0;
    while (idx < value.length) {
        let end = Math.min(idx + sliceChars, value.length);
        // Never split across a UTF-16 surrogate pair
        if (end < value.length) {
            const lastCode = value.charCodeAt(end - 1);
            if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
                end += 1;
            }
        }
        const segment = value.slice(idx, end);
        const escaped = JSON.stringify(segment);
        parts.push(escaped.slice(1, -1));
        idx = end;
    }
    parts.push('"');
};

const safeStringifyValueToParts = (
    value: unknown,
    parts: string[],
    maxChunkChars: number,
    seen: WeakSet<object> = new WeakSet()
): void => {
    if (typeof value === 'string') {
        pushJsonStringParts(value, parts);
        return;
    }
    try {
        const serialized = JSON.stringify(value);
        if (serialized !== undefined) {
            parts.push(serialized);
        } else {
            parts.push('null');
        }
        return;
    } catch (err) {
        if (!(err instanceof RangeError) || !value || typeof value !== 'object') {
            throw err;
        }
    }

    if (seen.has(value as object)) {
        throw new TypeError('Converting circular structure to JSON');
    }
    seen.add(value as object);

    try {
        if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
            const jsonVal = (value as { toJSON: () => unknown }).toJSON();
            if (jsonVal !== value) {
                safeStringifyValueToParts(jsonVal, parts, maxChunkChars, seen);
                return;
            }
        }

        if (Array.isArray(value)) {
            parts.push('[');
            for (let i = 0; i < value.length; i++) {
                if (i > 0) parts.push(',');
                const item = value[i];
                if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
                    parts.push('null');
                } else {
                    safeStringifyValueToParts(item, parts, maxChunkChars, seen);
                }
            }
            parts.push(']');
            return;
        }

        // Fallback for an unusually huge single object that failed JSON.stringify
        const obj = value as Record<string, unknown>;
        parts.push('{');
        let firstProp = true;
        for (const [k, v] of Object.entries(obj)) {
            if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
            if (!firstProp) parts.push(',');
            firstProp = false;
            parts.push(JSON.stringify(k));
            parts.push(':');
            safeStringifyValueToParts(v, parts, maxChunkChars, seen);
        }
        parts.push('}');
    } finally {
        seen.delete(value as object);
    }
};

/**
 * Serializes a top-level object (e.g. full IndexedDB dump or sync bundle) into
 * bounded `string[]` chunks suitable for `new Blob(parts, { type: 'application/json' })`
 * or incremental UTF-8 encoding without ever allocating one monolithic JSON string.
 */
export const serializeObjectToJsonParts = (
    obj: Record<string, unknown>,
    options?: { maxChunkChars?: number }
): string[] => {
    if (!obj || typeof obj !== 'object') {
        return [JSON.stringify(obj ?? {}) ?? 'null'];
    }
    const maxChunkChars = Math.max(8192, options?.maxChunkChars ?? DEFAULT_CHUNK_CHARS);
    const parts: string[] = [];
    let currentBuffer = '{';

    const flushBuffer = () => {
        if (currentBuffer.length > 0) {
            parts.push(currentBuffer);
            currentBuffer = '';
        }
    };

    const appendText = (text: string) => {
        if (currentBuffer.length + text.length > maxChunkChars && currentBuffer.length > 0) {
            flushBuffer();
        }
        if (text.length > maxChunkChars) {
            flushBuffer();
            parts.push(text);
        } else {
            currentBuffer += text;
        }
    };

    let firstKey = true;
    for (const [key, val] of Object.entries(obj)) {
        if (val === undefined || typeof val === 'function' || typeof val === 'symbol') {
            continue;
        }

        const keyPrefix = `${firstKey ? '' : ','}${JSON.stringify(key)}:`;
        firstKey = false;

        if (Array.isArray(val)) {
            appendText(`${keyPrefix}[`);
            for (let i = 0; i < val.length; i++) {
                if (i > 0) appendText(',');
                const item = val[i];
                if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
                    appendText('null');
                    continue;
                }
                try {
                    const serializedItem = JSON.stringify(item);
                    appendText(serializedItem === undefined ? 'null' : serializedItem);
                } catch (err) {
                    if (err instanceof RangeError) {
                        flushBuffer();
                        safeStringifyValueToParts(item, parts, maxChunkChars);
                    } else {
                        throw err;
                    }
                }
            }
            appendText(']');
        } else if (typeof val === 'string' && val.length > SAFE_STRING_SLICE_CHARS) {
            appendText(keyPrefix);
            flushBuffer();
            pushJsonStringParts(val, parts);
        } else {
            appendText(keyPrefix);
            try {
                const serializedVal = JSON.stringify(val);
                appendText(serializedVal === undefined ? 'null' : serializedVal);
            } catch (err) {
                if (err instanceof RangeError) {
                    flushBuffer();
                    safeStringifyValueToParts(val, parts, maxChunkChars);
                } else {
                    throw err;
                }
            }
        }
    }

    appendText('}');
    flushBuffer();
    return parts;
};

/**
 * Encodes chunked JSON parts directly into a single Uint8Array without
 * concatenating the parts into one huge JavaScript string.
 */
export const encodeJsonPartsToUint8Array = (parts: string[]): Uint8Array => {
    const encoder = new TextEncoder();
    const encodedChunks: Uint8Array[] = new Array(parts.length);
    let totalBytes = 0;
    for (let i = 0; i < parts.length; i++) {
        const chunk = encoder.encode(parts[i]);
        encodedChunks[i] = chunk;
        totalBytes += chunk.byteLength;
    }
    const out = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of encodedChunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
};

/**
 * Encodes bytes into Base64 in 3-byte-aligned chunks so no giant intermediate
 * binary string is allocated via repeated `+=`, and rejects payloads whose
 * Base64 representation would exceed safe browser string capacity.
 */
export const bytesToBase64Chunked = (
    bytes: Uint8Array,
    options?: { maxOutputChars?: number; contextLabel?: string }
): string => {
    if (bytes.length === 0) return '';
    const maxOutputChars = options?.maxOutputChars ?? MAX_SAFE_BASE64_OUTPUT_CHARS;
    const expectedLen = Math.ceil(bytes.length / 3) * 4;
    if (expectedLen > maxOutputChars) {
        const mb = (bytes.length / (1024 * 1024)).toFixed(1);
        const label = options?.contextLabel || 'Data terenkripsi';
        throw new Error(
            `${label} terlalu besar (${mb} MB) untuk dikemas sebagai satu string Base64 di browser. ` +
                'Gunakan ekspor Arsip Berkas ZIP lalu hapus salinan cloud/lampiran besar, atau bersihkan log audit lama terlebih dahulu.'
        );
    }

    const base64Parts: string[] = [];
    for (let i = 0; i < bytes.length; i += BASE64_CHUNK_BYTES) {
        const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_BYTES, bytes.length));
        base64Parts.push(btoa(String.fromCharCode(...slice)));
    }
    return base64Parts.join('');
};
