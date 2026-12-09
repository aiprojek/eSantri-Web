import type { ESantriDatabase } from '../db';
import type { Pendaftar, PendaftarStatus, PsbBerkasFisik, PsbNilaiUjian } from '../types';
import { sanitizePendaftar } from './sanitizePendaftar';

const PSB_STATUS_RANK: Record<string, number> = {
    Baru: 0,
    'Verifikasi Berkas': 1,
    'Ujian Masuk': 2,
    Cadangan: 3,
    Ditolak: 4,
    Diterima: 5,
};

export const getPsbStatusProgressRank = (status?: string): number => {
    if (!status) return 0;
    return PSB_STATUS_RANK[status] ?? 0;
};

const INDONESIAN_AND_ENGLISH_MONTHS: Record<string, string> = {
    januari: '01',
    january: '01',
    jan: '01',
    februari: '02',
    february: '02',
    feb: '02',
    maret: '03',
    march: '03',
    mar: '03',
    april: '04',
    apr: '04',
    mei: '05',
    may: '05',
    juni: '06',
    june: '06',
    jun: '06',
    juli: '07',
    july: '07',
    jul: '07',
    agustus: '08',
    august: '08',
    agt: '08',
    aug: '08',
    september: '09',
    sep: '09',
    sept: '09',
    oktober: '10',
    october: '10',
    okt: '10',
    oct: '10',
    november: '11',
    nov: '11',
    nop: '11',
    desember: '12',
    december: '12',
    des: '12',
    dec: '12',
};

export const normalizePsbTahunAjaranKey = (raw?: string): string => {
    const trimmed = String(raw || '').trim().toLowerCase();
    if (!trimmed) return '';
    return trimmed
        .replace(/^(?:tahun\s*ajaran|th\.?\s*ajaran|ta)\s*[:\-]?\s*/i, '')
        .replace(/\s*[-–—\/\\]\s*/g, '/')
        .replace(/\s+/g, ' ')
        .trim();
};

export const parsePsbCustomDataObject = (raw: unknown): Record<string, any> => {
    if (!raw) return {};
    if (typeof raw === 'object' && !Array.isArray(raw)) {
        return { ...(raw as Record<string, any>) };
    }
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return {};
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parsed as Record<string, any>;
            }
        } catch {
            return {};
        }
    }
    return {};
};

export const resolvePendaftarTahunAjaranRaw = (
    p?: Partial<Pendaftar> | null,
    fallbackTa = ''
): string => {
    if (!p) return String(fallbackTa || '').trim();
    const direct = String((p as any).tahunAjaran || (p as any).tahunAjaranAktif || '').trim();
    if (direct) return direct;
    const customObj = parsePsbCustomDataObject(p.customData);
    const fromCustom = String(
        customObj.tahunAjaran || customObj.tahunAjaranAktif || customObj.psbTahunAjaran || ''
    ).trim();
    if (fromCustom) return fromCustom;
    return String(fallbackTa || '').trim();
};

export const normalizePsbDateYmd = (raw: unknown): string => {
    const str = String(raw || '').trim();
    if (!str) return '';

    // ISO YYYY-MM-DD or YYYY/MM/DD (with optional time)
    const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
    if (isoMatch) {
        const year = isoMatch[1];
        const month = isoMatch[2].padStart(2, '0');
        const day = isoMatch[3].padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
    const dmyMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:\s.*)?$/);
    if (dmyMatch) {
        const first = parseInt(dmyMatch[1], 10);
        const second = parseInt(dmyMatch[2], 10);
        const year = dmyMatch[3];
        // Handle MM/DD/YYYY only when second > 12 and first <= 12; default ID format is DD/MM/YYYY
        const month = second > 12 && first <= 12 ? String(first).padStart(2, '0') : String(second).padStart(2, '0');
        const day = second > 12 && first <= 12 ? String(second).padStart(2, '0') : String(first).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    // Named month: "15 Mei 2012"
    const namedMatch = str.toLowerCase().match(/^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/);
    if (namedMatch) {
        const m = INDONESIAN_AND_ENGLISH_MONTHS[namedMatch[2]];
        if (m) {
            return `${namedMatch[3]}-${m}-${namedMatch[1].padStart(2, '0')}`;
        }
    }

    return str.toLowerCase();
};

export const normalizePsbPhoneKey = (raw: unknown): string => {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.length < 8) return '';
    if (digits.startsWith('62')) return `0${digits.slice(2)}`;
    if (digits.startsWith('8')) return `0${digits}`;
    return digits;
};

export const extractPsbPhoneKeys = (p?: Partial<Pendaftar> | null): string[] => {
    if (!p) return [];
    const anyP = p as Record<string, unknown>;
    const rawCandidates = [
        anyP.nomorHpWali,
        anyP.noHpWali,
        anyP.teleponWali,
        anyP.teleponAyah,
        anyP.noHpAyah,
        anyP.teleponIbu,
        anyP.noHpIbu,
        anyP.telepon,
        anyP.noHp,
    ];
    const set = new Set<string>();
    for (const c of rawCandidates) {
        const key = normalizePsbPhoneKey(c);
        if (key) set.add(key);
    }
    return Array.from(set);
};

export const normalizePsbNameKey = (raw: unknown): string => {
    return String(raw || '')
        .toLowerCase()
        .replace(/[.,'`’"]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
};

export const extractPsbCloudSubmissionId = (p?: Partial<Pendaftar> | null): string => {
    if (!p) return '';
    const custom = parsePsbCustomDataObject(p.customData);
    const raw =
        custom.__cloudSubmissionId ||
        (p as any).__cloudSubmissionId ||
        (p as any).submissionId ||
        '';
    return String(raw || '').trim();
};

export const withPsbCloudSubmissionId = (customData: unknown, rawId: unknown): string => {
    const cleanId = String(rawId ?? '').trim();
    const obj = parsePsbCustomDataObject(customData);
    if (cleanId && !obj.__cloudSubmissionId) {
        obj.__cloudSubmissionId = cleanId;
    }
    return Object.keys(obj).length > 0 ? JSON.stringify(obj) : '{}';
};

const hasAnyOverlap = (a: string[], b: string[]): boolean => {
    if (a.length === 0 || b.length === 0) return false;
    const setB = new Set(b);
    return a.some((val) => setB.has(val));
};

const hasMatchingParentName = (a: Partial<Pendaftar>, b: Partial<Pendaftar>): boolean => {
    const ayahA = normalizePsbNameKey(a.namaAyah);
    const ayahB = normalizePsbNameKey(b.namaAyah);
    if (ayahA && ayahB && ayahA === ayahB) return true;

    const ibuA = normalizePsbNameKey(a.namaIbu);
    const ibuB = normalizePsbNameKey(b.namaIbu);
    if (ibuA && ibuB && ibuA === ibuB) return true;

    const waliA = normalizePsbNameKey(a.namaWali);
    const waliB = normalizePsbNameKey(b.namaWali);
    if (waliA && waliB && waliA === waliB) return true;

    return false;
};

/**
 * Checks whether two Pendaftar records represent the same applicant within the same academic year.
 * Tolerates differing registration number generations, date formats (DD/MM/YYYY vs YYYY-MM-DD),
 * academic year formatting (2026-2027 vs 2026/2027), and jenjang edits.
 */
export const isSamePendaftarIdentity = (
    a: Partial<Pendaftar>,
    b: Partial<Pendaftar>,
    activeTa = ''
): boolean => {
    const taA = normalizePsbTahunAjaranKey(resolvePendaftarTahunAjaranRaw(a, activeTa));
    const taB = normalizePsbTahunAjaranKey(resolvePendaftarTahunAjaranRaw(b, activeTa));
    if (taA && taB && taA !== taB) return false;

    const cloudA = extractPsbCloudSubmissionId(a);
    const cloudB = extractPsbCloudSubmissionId(b);
    if (cloudA && cloudB && cloudA === cloudB) return true;

    const nikA = String(a.nik || '').replace(/\D/g, '');
    const nikB = String(b.nik || '').replace(/\D/g, '');
    if (nikA.length >= 12 && nikB.length >= 12) {
        return nikA === nikB;
    }

    const nameA = normalizePsbNameKey(a.namaLengkap);
    const nameB = normalizePsbNameKey(b.namaLengkap);
    const dobA = normalizePsbDateYmd(a.tanggalLahir);
    const dobB = normalizePsbDateYmd(b.tanggalLahir);
    const phonesA = extractPsbPhoneKeys(a);
    const phonesB = extractPsbPhoneKeys(b);
    const phoneOverlap = hasAnyOverlap(phonesA, phonesB);
    const parentOverlap = hasMatchingParentName(a, b);

    const nisnA = String(a.nisn || '').replace(/\D/g, '');
    const nisnB = String(b.nisn || '').replace(/\D/g, '');
    if (nisnA.length >= 8 && nisnB.length >= 8) {
        if (nisnA !== nisnB) return false;
        if (
            (nameA && nameB && nameA === nameB) ||
            (dobA && dobB && dobA === dobB) ||
            phoneOverlap ||
            parentOverlap
        ) {
            return true;
        }
    }

    const regA = String(a.nomorRegistrasi || '').trim().toLowerCase();
    const regB = String(b.nomorRegistrasi || '').trim().toLowerCase();
    if (regA && regB && regA === regB) {
        return true;
    }

    if (!nameA || !nameB || nameA !== nameB) return false;

    if (nikA.length >= 8 && nikB.length >= 8) {
        return nikA === nikB;
    }

    if (nisnA.length >= 6 && nisnB.length >= 6) {
        return nisnA === nisnB;
    }

    if (dobA && dobB) {
        if (dobA === dobB) return true;
        // Allow DOB typo fix only if both phone and parent match
        if (phoneOverlap && parentOverlap) return true;
        return false;
    }

    if (phoneOverlap) return true;
    if (parentOverlap) return true;

    const tglDaftarA = a.tanggalDaftar ? Date.parse(String(a.tanggalDaftar)) : NaN;
    const tglDaftarB = b.tanggalDaftar ? Date.parse(String(b.tanggalDaftar)) : NaN;
    if (Number.isFinite(tglDaftarA) && Number.isFinite(tglDaftarB) && Math.abs(tglDaftarA - tglDaftarB) <= 2000) {
        return true;
    }

    return !a.jenjangId || !b.jenjangId || a.jenjangId === b.jenjangId;
};

/**
 * Generates a deterministic 53-bit-safe positive numeric ID (>= 1_000_000_000_000)
 * so independent admins pulling the exact same cloud/portal/WA entry derive the same numeric key.
 */
export const deriveDeterministicPsbId = (
    candidate: Partial<Pendaftar>,
    activeTa = '',
    reservedIds?: Set<number>
): number => {
    const ta = normalizePsbTahunAjaranKey(resolvePendaftarTahunAjaranRaw(candidate, activeTa)) || 'default';
    const cloudSubId = extractPsbCloudSubmissionId(candidate);
    const nik = String(candidate.nik || '').replace(/\D/g, '');
    const nisn = String(candidate.nisn || '').replace(/\D/g, '');
    const name = normalizePsbNameKey(candidate.namaLengkap);
    const dob = normalizePsbDateYmd(candidate.tanggalLahir);
    const phone = extractPsbPhoneKeys(candidate)[0] || '';
    const reg = String(candidate.nomorRegistrasi || '').trim().toLowerCase();
    const submittedAt = String(candidate.tanggalDaftar || '').trim().slice(0, 19);

    let canonicalSeed = '';
    if (cloudSubId) {
        canonicalSeed = `sub|${ta}|${cloudSubId}`;
    } else if (nik.length >= 12) {
        canonicalSeed = `nik|${ta}|${nik}`;
    } else if (nisn.length >= 8 && name) {
        canonicalSeed = `nisn|${ta}|${nisn}|${name}`;
    } else if (reg) {
        canonicalSeed = `reg|${ta}|${reg}|${name}`;
    } else {
        canonicalSeed = `bio|${ta}|${name}|${dob}|${phone}|${submittedAt}`;
    }

    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < canonicalSeed.length; i++) {
        const ch = canonicalSeed.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= ch + i;
        h2 = Math.imul(h2, 0x85ebca6b);
    }
    const combined = (BigInt(h1 >>> 0) << 21n) ^ BigInt((h2 >>> 0) & 0x1fffff);
    // Keep within [1_000_000_000_000, 8_999_999_999_999]
    let id = 1_000_000_000_000 + Number(combined % 7_999_999_999_999n);
    if (reservedIds) {
        while (reservedIds.has(id)) {
            id += 1;
        }
        reservedIds.add(id);
    }
    return id;
};

export const findMatchingPendaftarInPool = (
    pool: Pendaftar[],
    candidate: Partial<Pendaftar>,
    activeTa = '',
    options?: { includeDeleted?: boolean }
): Pendaftar | undefined => {
    const activePool = pool.filter((p) => !p.deleted);
    const activeMatches = activePool.filter((p) => isSamePendaftarIdentity(p, candidate, activeTa));
    if (activeMatches.length > 0) {
        activeMatches.sort((a, b) => {
            const rankDiff = getPsbStatusProgressRank(b.status) - getPsbStatusProgressRank(a.status);
            if (rankDiff !== 0) return rankDiff;
            return (b.lastModified || 0) - (a.lastModified || 0);
        });
        return activeMatches[0];
    }

    if (options?.includeDeleted) {
        return pool.find((p) => p.deleted && isSamePendaftarIdentity(p, candidate, activeTa));
    }
    return undefined;
};

const isEmptyValue = (v: unknown): boolean =>
    v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

const mergeCustomDataObjects = (
    primaryRaw: unknown,
    secondaryRaw: unknown,
    preferSecondaryOnConflict: boolean
): string => {
    const primary = parsePsbCustomDataObject(primaryRaw);
    const secondary = parsePsbCustomDataObject(secondaryRaw);
    const merged: Record<string, any> = { ...primary };

    for (const [key, secVal] of Object.entries(secondary)) {
        if (isEmptyValue(secVal)) continue;
        if (key === '__cloudSubmissionId') {
            if (isEmptyValue(merged[key])) {
                merged[key] = secVal;
            }
            continue;
        }
        if (isEmptyValue(merged[key]) || preferSecondaryOnConflict) {
            merged[key] = secVal;
        }
    }

    return Object.keys(merged).length > 0 ? JSON.stringify(merged) : '{}';
};

const mergeBerkasFisik = (
    a?: PsbBerkasFisik,
    b?: PsbBerkasFisik
): PsbBerkasFisik | undefined => {
    if (!a && !b) return undefined;
    return {
        kk: Boolean(a?.kk || b?.kk),
        akta: Boolean(a?.akta || b?.akta),
        ijazahSkl: Boolean(a?.ijazahSkl || b?.ijazahSkl),
        suratSehat: Boolean(a?.suratSehat || b?.suratSehat),
        pasFoto: Boolean(a?.pasFoto || b?.pasFoto),
        catatanBerkas: a?.catatanBerkas || b?.catatanBerkas || '',
        checkedAt: a?.checkedAt || b?.checkedAt,
        checkedBy: a?.checkedBy || b?.checkedBy,
    };
};

const mergeNilaiUjian = (
    primary?: PsbNilaiUjian,
    secondary?: PsbNilaiUjian
): PsbNilaiUjian | undefined => {
    if (!primary && !secondary) return undefined;
    return {
        bacaQuran: primary?.bacaQuran ?? secondary?.bacaQuran,
        tulisArab: primary?.tulisArab ?? secondary?.tulisArab,
        tahfizh: primary?.tahfizh ?? secondary?.tahfizh,
        akademik: primary?.akademik ?? secondary?.akademik,
        wawancara: primary?.wawancara ?? secondary?.wawancara,
        totalSkor: primary?.totalSkor ?? secondary?.totalSkor,
        rekomendasi: primary?.rekomendasi ?? secondary?.rekomendasi,
        catatanUjian: primary?.catatanUjian || secondary?.catatanUjian,
        penguji: primary?.penguji || secondary?.penguji,
        tanggalUjian: primary?.tanggalUjian || secondary?.tanggalUjian,
        ruangUjian: primary?.ruangUjian || secondary?.ruangUjian,
    };
};

const mergeAlamatObj = (primary?: any, secondary?: any): any => {
    const pObj = typeof primary === 'object' && primary !== null ? primary : { detail: String(primary || '') };
    const sObj = typeof secondary === 'object' && secondary !== null ? secondary : { detail: String(secondary || '') };
    return {
        detail: pObj.detail || sObj.detail || '',
        desaKelurahan: pObj.desaKelurahan || sObj.desaKelurahan || '',
        kecamatan: pObj.kecamatan || sObj.kecamatan || '',
        kabupatenKota: pObj.kabupatenKota || sObj.kabupatenKota || '',
        provinsi: pObj.provinsi || sObj.provinsi || '',
        kodePos: pObj.kodePos || sObj.kodePos || '',
    };
};

/**
 * Merges an incoming Pendaftar record into an existing local record without regressing
 * administrative workflow progress ('Verifikasi Berkas', 'Ujian Masuk', 'Cadangan', 'Ditolak', 'Diterima')
 * back to 'Baru', and preserving berkas/nilai/santriId.
 */
export const mergePendaftarRecordsPreservingProgress = (
    existing: Pendaftar,
    incoming: Partial<Pendaftar>,
    options?: {
        sourceType?: 'cloud_form' | 'peer_sync';
        existingTime?: number;
        incomingTime?: number;
        preserveTargetId?: number;
    }
): Pendaftar => {
    const sourceType = options?.sourceType || 'peer_sync';
    const existingTime = options?.existingTime ?? (existing.lastModified || 0);
    const incomingTime = options?.incomingTime ?? (incoming.lastModified || 0);
    const existingRank = getPsbStatusProgressRank(existing.status);
    const incomingRank = getPsbStatusProgressRank(incoming.status);

    // If matching against a cloud/WA/Dropbox form submission, local record is ALWAYS authoritative for status & admin edits.
    if (sourceType === 'cloud_form') {
        const merged: Record<string, any> = { ...existing };
        for (const [k, incVal] of Object.entries(incoming)) {
            if (
                k === 'id' ||
                k === 'status' ||
                k === 'deleted' ||
                k === 'tanggalStatus' ||
                k === 'lastModified' ||
                k === 'santriId' ||
                k === 'nis' ||
                k === 'kelasId' ||
                k === 'rombelId' ||
                k === 'nomorRegistrasi' ||
                k === 'berkasFisik' ||
                k === 'nilaiUjian' ||
                k === 'customData' ||
                k === 'alamat'
            ) {
                continue;
            }
            if (k === 'jenjangId') {
                if ((!merged.jenjangId || merged.jenjangId === 0) && typeof incVal === 'number' && incVal > 0) {
                    merged.jenjangId = incVal;
                }
                continue;
            }
            if (isEmptyValue(merged[k]) && !isEmptyValue(incVal)) {
                merged[k] = incVal;
            }
        }
        merged.alamat = mergeAlamatObj(existing.alamat, incoming.alamat);
        merged.customData = mergeCustomDataObjects(existing.customData, incoming.customData, false);
        if (!merged.berkasFisik && incoming.berkasFisik) merged.berkasFisik = incoming.berkasFisik;
        if (!merged.nilaiUjian && incoming.nilaiUjian) merged.nilaiUjian = incoming.nilaiUjian;
        merged.id = options?.preserveTargetId ?? existing.id;
        return sanitizePendaftar(merged);
    }

    // Peer-to-peer multi-device sync:
    const incomingWinsTimestamp = incomingTime > existingTime;
    const isSameId = incoming.id === undefined || Number(incoming.id) === Number(existing.id);

    // Never allow a 'Baru' twin (different ID or unprogressed duplicate) to regress a progressed record!
    let resolvedStatus: PendaftarStatus = existing.status;
    let resolvedTanggalStatus = existing.tanggalStatus;
    if (incoming.status && incoming.status !== existing.status) {
        if (!isSameId) {
            if (incomingRank > existingRank || (incomingRank === existingRank && incomingWinsTimestamp)) {
                resolvedStatus = incoming.status;
                resolvedTanggalStatus = incoming.tanggalStatus || existing.tanggalStatus;
            }
        } else {
            // Same ID: if incoming is 'Baru' while existing already progressed and has a newer or close status timestamp,
            // only regress if incoming is genuinely newer AND has a newer explicit status change or higher rank.
            if (incomingRank >= existingRank) {
                if (incomingWinsTimestamp || incomingRank > existingRank) {
                    resolvedStatus = incoming.status;
                    resolvedTanggalStatus = incoming.tanggalStatus || existing.tanggalStatus;
                }
            } else if (incomingWinsTimestamp) {
                const incStatusTs = incoming.tanggalStatus ? Date.parse(incoming.tanggalStatus) : 0;
                const exStatusTs = existing.tanggalStatus ? Date.parse(existing.tanggalStatus) : 0;
                // Guard against auto-heal or stale 'Baru' device touching lastModified without an explicit status change
                if (incoming.status !== 'Baru' || (incStatusTs > 0 && incStatusTs >= exStatusTs)) {
                    resolvedStatus = incoming.status;
                    resolvedTanggalStatus = incoming.tanggalStatus || existing.tanggalStatus;
                }
            }
        }
    }

    const primary = incomingWinsTimestamp ? incoming : existing;
    const secondary = incomingWinsTimestamp ? existing : incoming;

    const merged: Record<string, any> = { ...secondary };
    for (const [k, pVal] of Object.entries(primary)) {
        if (k === 'id' || k === 'customData' || k === 'alamat' || k === 'berkasFisik' || k === 'nilaiUjian') {
            continue;
        }
        if (!isEmptyValue(pVal) || (typeof pVal === 'boolean')) {
            merged[k] = pVal;
        }
    }

    merged.id = options?.preserveTargetId ?? existing.id;
    merged.status = resolvedStatus;
    if (resolvedTanggalStatus) merged.tanggalStatus = resolvedTanggalStatus;
    merged.santriId = existing.santriId ?? incoming.santriId;
    merged.nis = existing.nis || incoming.nis || '';
    merged.kelasId = (existing.kelasId && existing.kelasId > 0 ? existing.kelasId : incoming.kelasId) ?? 0;
    merged.rombelId = (existing.rombelId && existing.rombelId > 0 ? existing.rombelId : incoming.rombelId) ?? 0;
    merged.nomorRegistrasi = primary.nomorRegistrasi || secondary.nomorRegistrasi || '';
    merged.berkasFisik = mergeBerkasFisik(
        incomingWinsTimestamp ? incoming.berkasFisik : existing.berkasFisik,
        incomingWinsTimestamp ? existing.berkasFisik : incoming.berkasFisik
    );
    merged.nilaiUjian = mergeNilaiUjian(
        incomingWinsTimestamp ? incoming.nilaiUjian : existing.nilaiUjian,
        incomingWinsTimestamp ? existing.nilaiUjian : incoming.nilaiUjian
    );
    merged.alamat = mergeAlamatObj(primary.alamat, secondary.alamat);
    merged.customData = mergeCustomDataObjects(
        existing.customData,
        incoming.customData,
        incomingWinsTimestamp
    );
    merged.deleted = isSameId ? Boolean(incomingWinsTimestamp ? incoming.deleted : existing.deleted) : Boolean(existing.deleted && incoming.deleted);
    merged.lastModified = Math.max(existingTime, incomingTime) || Date.now();

    return sanitizePendaftar(merged);
};

const getCompletenessScore = (p: Pendaftar): number => {
    let score = 0;
    if (p.berkasFisik && (p.berkasFisik.kk || p.berkasFisik.akta || p.berkasFisik.ijazahSkl || p.berkasFisik.suratSehat || p.berkasFisik.pasFoto)) {
        score += 3;
    }
    if (p.nilaiUjian && (p.nilaiUjian.bacaQuran !== undefined || p.nilaiUjian.akademik !== undefined || p.nilaiUjian.wawancara !== undefined || p.nilaiUjian.totalSkor !== undefined)) {
        score += 3;
    }
    if (p.santriId) score += 5;
    if (p.nomorRegistrasi) score += 2;
    if (p.nik) score += 1;
    if (p.nisn) score += 1;
    return score;
};

/**
 * Finds active duplicate Pendaftar rows sharing the same applicant identity, consolidates
 * their data into the highest-progress canonical record, and returns records to bulkPut
 * (canonical survivor + soft-deleted twin tombstones).
 */
export const buildConsolidatedPendaftarUpdates = (
    allRows: Pendaftar[],
    activeTa = '',
    nowMs = Date.now()
): Pendaftar[] => {
    const activeRows = allRows.filter((p) => !p.deleted);
    if (activeRows.length <= 1) return [];

    const visitedIndices = new Set<number>();
    const emittedSurvivorIds = new Set<number>();
    const updatesById = new Map<number, Pendaftar>();

    for (let i = 0; i < activeRows.length; i++) {
        if (visitedIndices.has(i)) continue;
        const seed = activeRows[i];

        const cluster: Pendaftar[] = [seed];
        visitedIndices.add(i);

        // Transitive pass within activeRows for matching identity (index-based so string/number or duplicate IDs are never skipped)
        let expanded = true;
        while (expanded) {
            expanded = false;
            for (let j = 0; j < activeRows.length; j++) {
                if (visitedIndices.has(j)) continue;
                const cand = activeRows[j];
                if (cluster.some((member) => isSamePendaftarIdentity(member, cand, activeTa))) {
                    cluster.push(cand);
                    visitedIndices.add(j);
                    expanded = true;
                }
            }
        }

        if (cluster.length <= 1) continue;

        // Pick canonical survivor: highest status progress > completeness > newest lastModified > numeric id
        const sorted = [...cluster].sort((a, b) => {
            const rankDiff = getPsbStatusProgressRank(b.status) - getPsbStatusProgressRank(a.status);
            if (rankDiff !== 0) return rankDiff;
            const compDiff = getCompletenessScore(b) - getCompletenessScore(a);
            if (compDiff !== 0) return compDiff;
            const timeDiff = (b.lastModified || 0) - (a.lastModified || 0);
            if (timeDiff !== 0) return timeDiff;
            return Number(b.id || 0) - Number(a.id || 0);
        });

        const rawSurvivorId = Number(sorted[0].id);
        const numericFallbackMember = sorted.find(
            (m) => Number.isFinite(Number(m.id)) && Number(m.id) > 0
        );
        const survivorId =
            Number.isFinite(rawSurvivorId) && rawSurvivorId > 0
                ? Math.floor(rawSurvivorId)
                : numericFallbackMember
                  ? Math.floor(Number(numericFallbackMember.id))
                  : deriveDeterministicPsbId(sorted[0], activeTa);

        let survivor = sanitizePendaftar({ ...sorted[0], id: survivorId });
        let maxClusterTime = survivor.lastModified || 0;
        const twins = sorted.slice(1);

        for (const twin of twins) {
            maxClusterTime = Math.max(maxClusterTime, twin.lastModified || 0);
            survivor = mergePendaftarRecordsPreservingProgress(survivor, twin, {
                sourceType: 'peer_sync',
                preserveTargetId: survivorId,
            });
        }

        const effectiveTs = Math.max(nowMs, maxClusterTime + 1);
        emittedSurvivorIds.add(survivorId);
        updatesById.set(
            survivorId,
            sanitizePendaftar({
                ...survivor,
                id: survivorId,
                deleted: false,
                lastModified: effectiveTs,
            })
        );

        for (const twin of twins) {
            const twinNumId = Number(twin.id);
            if (
                Number.isFinite(twinNumId) &&
                twinNumId > 0 &&
                Math.floor(twinNumId) !== survivorId &&
                !emittedSurvivorIds.has(Math.floor(twinNumId))
            ) {
                const tombstoneId = Math.floor(twinNumId);
                updatesById.set(
                    tombstoneId,
                    sanitizePendaftar({
                        ...twin,
                        id: tombstoneId,
                        deleted: true,
                        lastModified: effectiveTs,
                    })
                );
            }
        }
    }

    return Array.from(updatesById.values());
};

export const reconcileDuplicatePendaftarInDb = async (
    database: ESantriDatabase,
    activeTa = ''
): Promise<number> => {
    return await database.transaction('rw', database.pendaftar, async () => {
        const rawEntries: Array<{ primaryKey: unknown; row: Pendaftar }> = [];
        await database.pendaftar.toCollection().each((row, cursor) => {
            rawEntries.push({ primaryKey: cursor.primaryKey, row });
        });
        if (rawEntries.length === 0) return 0;

        const stalePrimaryKeysToDelete: Array<string | number> = [];
        const reservedNumericIds = new Set<number>();
        for (const { primaryKey, row } of rawEntries) {
            if (
                typeof primaryKey === 'number' &&
                Number.isFinite(primaryKey) &&
                primaryKey > 0 &&
                Math.floor(primaryKey) === primaryKey
            ) {
                reservedNumericIds.add(primaryKey);
            } else if (typeof row?.id === 'number' && Number.isFinite(row.id) && row.id > 0) {
                reservedNumericIds.add(Math.floor(row.id));
            }
        }

        const byNumericId = new Map<number, Pendaftar>();
        const mutatedByNormalization = new Set<number>();
        let sameIdMergedCount = 0;

        for (const { primaryKey, row } of rawEntries) {
            const pkIsValidNum =
                typeof primaryKey === 'number' &&
                Number.isFinite(primaryKey) &&
                primaryKey > 0 &&
                Math.floor(primaryKey) === primaryKey;

            let targetNumId: number;
            if (pkIsValidNum) {
                targetNumId = primaryKey as number;
            } else {
                stalePrimaryKeysToDelete.push(primaryKey as string | number);
                const parsedPk = Number(primaryKey);
                const parsedRowId = Number(row?.id);
                if (Number.isFinite(parsedPk) && parsedPk > 0) {
                    targetNumId = Math.floor(parsedPk);
                } else if (Number.isFinite(parsedRowId) && parsedRowId > 0) {
                    targetNumId = Math.floor(parsedRowId);
                } else {
                    targetNumId = deriveDeterministicPsbId(row, activeTa, reservedNumericIds);
                }
            }

            const pkStr = typeof primaryKey === 'string' ? primaryKey.trim() : '';
            const withCloudSub =
                !pkIsValidNum && pkStr && isNaN(Number(pkStr))
                    ? { ...row, customData: withPsbCloudSubmissionId(row?.customData, pkStr) }
                    : row;

            const normalizedRow = sanitizePendaftar({
                ...withCloudSub,
                id: targetNumId,
            });

            if (!pkIsValidNum || row?.id !== targetNumId) {
                mutatedByNormalization.add(targetNumId);
            }

            const existingForId = byNumericId.get(targetNumId);
            if (!existingForId) {
                byNumericId.set(targetNumId, normalizedRow);
            } else {
                sameIdMergedCount += 1;
                mutatedByNormalization.add(targetNumId);
                if (!existingForId.deleted && normalizedRow.deleted) {
                    const exTime = existingForId.lastModified || 0;
                    const incTime = normalizedRow.lastModified || 0;
                    if (
                        incTime > exTime &&
                        getPsbStatusProgressRank(existingForId.status) <= getPsbStatusProgressRank(normalizedRow.status)
                    ) {
                        byNumericId.set(
                            targetNumId,
                            sanitizePendaftar({ ...existingForId, ...normalizedRow, id: targetNumId, deleted: true })
                        );
                    }
                } else if (existingForId.deleted && !normalizedRow.deleted) {
                    const exTime = existingForId.lastModified || 0;
                    const incTime = normalizedRow.lastModified || 0;
                    if (incTime >= exTime || getPsbStatusProgressRank(normalizedRow.status) > 0) {
                        byNumericId.set(targetNumId, normalizedRow);
                    }
                } else {
                    const merged = mergePendaftarRecordsPreservingProgress(existingForId, normalizedRow, {
                        sourceType: 'peer_sync',
                        existingTime: existingForId.lastModified || 0,
                        incomingTime: normalizedRow.lastModified || 0,
                        preserveTargetId: targetNumId,
                    });
                    byNumericId.set(targetNumId, merged);
                }
            }
        }

        const normalizedPool = Array.from(byNumericId.values());
        const consolidatedUpdates = buildConsolidatedPendaftarUpdates(normalizedPool, activeTa);

        const putMap = new Map<number, Pendaftar>();
        for (const normId of mutatedByNormalization) {
            const item = byNumericId.get(normId);
            if (item) putMap.set(normId, item);
        }
        for (const upd of consolidatedUpdates) {
            putMap.set(upd.id, upd);
        }

        if (stalePrimaryKeysToDelete.length > 0) {
            await database.pendaftar.bulkDelete(stalePrimaryKeysToDelete as any[]);
        }
        const finalPuts = Array.from(putMap.values());
        if (finalPuts.length > 0) {
            await database.pendaftar.bulkPut(finalPuts);
        }

        const consolidatedTombstones = consolidatedUpdates.filter((u) => u.deleted).length;
        return consolidatedTombstones + sameIdMergedCount;
    });
};
