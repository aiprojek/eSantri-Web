import { Pendaftar, PondokSettings, Santri } from '../../../types';

const normalizeText = (value?: string | null): string =>
    String(value || '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();

const normalizeIdToken = (value?: string | null): string =>
    String(value || '')
        .trim()
        .replace(/[^a-zA-Z0-9]/g, '')
        .toLowerCase();

const normalizeDobForCompare = (value?: string | null): string => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
        return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    }
    const dmyMatch = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (dmyMatch) {
        return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    }
    return raw.slice(0, 10);
};

const SEQUENTIAL_DUMMY_IDS = [
    '01234567890123456789',
    '12345678901234567890',
    '98765432109876543210',
];

/**
 * Checks whether a NIK / NISN string is a meaningful identifier (not empty,
 * repeated placeholder chars like "0000000000000000", or trivial sequences like "12345678").
 */
export const isSignificantIdentifier = (value: string | undefined | null, minLength: number): boolean => {
    const token = normalizeIdToken(value);
    if (token.length < minLength) return false;
    if (/^(.)\1+$/.test(token)) return false;
    if (SEQUENTIAL_DUMMY_IDS.some((seq) => seq.includes(token))) return false;
    return true;
};

const areNamesCompatible = (a?: string | null, b?: string | null): boolean => {
    const na = normalizeText(a);
    const nb = normalizeText(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const minLen = Math.min(na.length, nb.length);
    if (minLen >= 4 && (na.includes(nb) || nb.includes(na))) {
        return true;
    }
    return false;
};

export type DuplicateMatchReason = 'santriId' | 'nama_dob' | 'status_nama' | 'nik' | 'nisn' | 'cross_jenjang';

export interface PsbDuplicateCheckOptions {
    ignoreIdentifierConflict?: boolean;
    targetJenjangId?: number;
    targetTahunAjaran?: string;
}

export interface PsbDuplicateCheckResult {
    kind: 'none' | 'exact_duplicate' | 'identifier_conflict';
    matchedSantri?: Santri;
    reason?: DuplicateMatchReason;
}

const normalizeAcademicYearToken = (raw?: string | null): string =>
    String(raw || '')
        .replace(/\s*M$/i, '')
        .replace(/[\u2013\u2014\\-]/g, '/')
        .replace(/\s+/g, '')
        .trim();

const isCrossJenjangMatch = (
    santri: Santri,
    pendaftar: Pendaftar,
    options?: PsbDuplicateCheckOptions
): boolean => {
    const targetJenjangId = Number(options?.targetJenjangId || pendaftar.jenjangId || 0);
    const existingJenjangId = Number(santri.jenjangId || 0);
    if (targetJenjangId > 0 && existingJenjangId > 0 && targetJenjangId !== existingJenjangId) {
        return true;
    }
    return false;
};

export const checkPendaftarAgainstSantriPool = (
    pendaftar: Pendaftar,
    santriPool: Santri[],
    options?: PsbDuplicateCheckOptions
): PsbDuplicateCheckResult => {
    const cleanNama = normalizeText(pendaftar.namaLengkap);
    const cleanDob = normalizeDobForCompare(pendaftar.tanggalLahir);
    const cleanNik = isSignificantIdentifier(pendaftar.nik, 8) ? normalizeIdToken(pendaftar.nik) : '';
    const cleanNisn = isSignificantIdentifier(pendaftar.nisn, 6) ? normalizeIdToken(pendaftar.nisn) : '';
    const targetTa = normalizeAcademicYearToken(options?.targetTahunAjaran || pendaftar.tahunAjaran);

    let conflictCandidate: { santri: Santri; reason: 'nik' | 'nisn' | 'status_nama' | 'cross_jenjang' } | null = null;

    const recordStrongMatch = (
        santri: Santri,
        baseReason: 'santriId' | 'nama_dob' | 'nik' | 'nisn'
    ): PsbDuplicateCheckResult | null => {
        const crossJenjang = isCrossJenjangMatch(santri, pendaftar, options);
        const existingTa = normalizeAcademicYearToken(santri.tahunAjaranMasuk);
        const differentTaSameJenjang =
            Boolean(targetTa && existingTa && targetTa !== existingTa);

        if (crossJenjang) {
            if (!options?.ignoreIdentifierConflict && !conflictCandidate) {
                conflictCandidate = { santri, reason: 'cross_jenjang' };
            } else if (!options?.ignoreIdentifierConflict && conflictCandidate?.reason === 'status_nama') {
                conflictCandidate = { santri, reason: 'cross_jenjang' };
            }
            return null;
        }

        // If the same student already has a record in the SAME jenjang for a DIFFERENT academic year
        // (e.g. re-enrolling/repeating), ask confirmation rather than silently blocking.
        if (differentTaSameJenjang && baseReason !== 'santriId') {
            if (!options?.ignoreIdentifierConflict && !conflictCandidate) {
                conflictCandidate = { santri, reason: 'cross_jenjang' };
            }
            return null;
        }

        return { kind: 'exact_duplicate', matchedSantri: santri, reason: baseReason };
    };

    for (const s of santriPool) {
        if (!s || s.deleted) continue;

        if (pendaftar.santriId && s.id === pendaftar.santriId) {
            const matched = recordStrongMatch(s, 'santriId');
            if (matched) return matched;
            continue;
        }

        const sNama = normalizeText(s.namaLengkap);
        const sDob = normalizeDobForCompare(s.tanggalLahir);

        if (cleanNama && cleanDob && sNama === cleanNama && sDob === cleanDob) {
            const matched = recordStrongMatch(s, 'nama_dob');
            if (matched) return matched;
            continue;
        }

        if (pendaftar.status === 'Diterima' && cleanNama && sNama === cleanNama) {
            // If both DOBs exist and differ, they are different people.
            // If either DOB is empty, NEVER auto-link silently (risk of mis-linking common names like "Muhammad Rizki");
            // raise a confirmation conflict unless the admin explicitly overrides.
            if ((!cleanDob || !sDob) && !conflictCandidate) {
                conflictCandidate = {
                    santri: s,
                    reason: isCrossJenjangMatch(s, pendaftar, options) ? 'cross_jenjang' : 'status_nama',
                };
            }
        }

        const sNik = isSignificantIdentifier(s.nik, 8) ? normalizeIdToken(s.nik) : '';
        if (cleanNik && sNik && sNik === cleanNik) {
            if (areNamesCompatible(pendaftar.namaLengkap, s.namaLengkap)) {
                const matched = recordStrongMatch(s, 'nik');
                if (matched) return matched;
                continue;
            }
            if (!conflictCandidate || conflictCandidate.reason === 'status_nama') {
                conflictCandidate = { santri: s, reason: 'nik' };
            }
        }

        const sNisn = isSignificantIdentifier(s.nisn, 6) ? normalizeIdToken(s.nisn) : '';
        if (cleanNisn && sNisn && sNisn === cleanNisn) {
            if (areNamesCompatible(pendaftar.namaLengkap, s.namaLengkap)) {
                const matched = recordStrongMatch(s, 'nisn');
                if (matched) return matched;
                continue;
            }
            if (!conflictCandidate || conflictCandidate.reason === 'status_nama') {
                conflictCandidate = { santri: s, reason: 'nisn' };
            }
        }
    }

    if (conflictCandidate && !options?.ignoreIdentifierConflict) {
        return {
            kind: 'identifier_conflict',
            matchedSantri: conflictCandidate.santri,
            reason: conflictCandidate.reason,
        };
    }

    return { kind: 'none' };
};

export interface PartitionedAcceptanceBatch {
    toMigrate: Pendaftar[];
    exactDuplicates: Array<{
        pendaftar: Pendaftar;
        matchedSantri: Santri;
        reason: DuplicateMatchReason;
    }>;
    identifierConflicts: Array<{
        pendaftar: Pendaftar;
        matchedSantri: Santri;
        reason: 'nik' | 'nisn' | 'status_nama' | 'cross_jenjang';
    }>;
}

export const partitionPendaftarForAcceptance = (
    rawList: Pendaftar[],
    santriPool: Santri[],
    options?: PsbDuplicateCheckOptions & {
        resolveTargetJenjangId?: (pendaftar: Pendaftar) => number;
    }
): PartitionedAcceptanceBatch => {
    const toMigrate: Pendaftar[] = [];
    const exactDuplicates: PartitionedAcceptanceBatch['exactDuplicates'] = [];
    const identifierConflicts: PartitionedAcceptanceBatch['identifierConflicts'] = [];

    for (const p of rawList) {
        const res = checkPendaftarAgainstSantriPool(p, santriPool, {
            ignoreIdentifierConflict: options?.ignoreIdentifierConflict,
            targetJenjangId: options?.resolveTargetJenjangId
                ? options.resolveTargetJenjangId(p)
                : options?.targetJenjangId,
            targetTahunAjaran: options?.targetTahunAjaran,
        });
        if (res.kind === 'exact_duplicate' && res.matchedSantri && res.reason) {
            exactDuplicates.push({
                pendaftar: p,
                matchedSantri: res.matchedSantri,
                reason: res.reason,
            });
        } else if (
            res.kind === 'identifier_conflict' &&
            res.matchedSantri &&
            (res.reason === 'nik' ||
                res.reason === 'nisn' ||
                res.reason === 'status_nama' ||
                res.reason === 'cross_jenjang')
        ) {
            identifierConflicts.push({
                pendaftar: p,
                matchedSantri: res.matchedSantri,
                reason: res.reason,
            });
        } else {
            toMigrate.push(p);
        }
    }

    return { toMigrate, exactDuplicates, identifierConflicts };
};

export const describeExistingSantriLocation = (santri: Santri, settings: PondokSettings): string => {
    const jenjangNama = settings.jenjang.find((j) => j.id === santri.jenjangId)?.nama;
    const kelasNama = settings.kelas.find((k) => k.id === santri.kelasId)?.nama;
    const rombelNama = settings.rombel.find((r) => r.id === santri.rombelId)?.nama;
    const placementParts = [jenjangNama, kelasNama, rombelNama].filter(Boolean);
    const placement = placementParts.length > 0 ? placementParts.join(' / ') : 'Belum ditempatkan';
    const nisInfo = santri.nis ? `NIS ${santri.nis}` : 'Belum punya NIS';
    return `${santri.namaLengkap} (${nisInfo}, Status: ${santri.status || 'Aktif'}, Kelas: ${placement})`;
};
