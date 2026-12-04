import { auth } from '../firebaseAuth';
import {
    liteDb as fdb,
    doc,
    collection,
    query,
    where,
    getDocs,
    setDoc,
    getDoc,
    updateDoc,
    deleteDoc,
    writeBatch,
    serverTimestamp,
    handleFirestoreError,
    OperationType,
} from '../firebaseLite';
import type { FirebaseEffectiveRole } from './firebaseRolePolicy';

export const INVITE_CLIENT_TTL_MS = 23 * 60 * 60 * 1000 + 50 * 60 * 1000; // 23j50m (< batas 24j server + buffer clock skew)
export const INVITE_CLEANUP_BATCH_LIMIT = 450;
const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export type TenantMemberRole = 'admin' | 'staff' | 'viewer';
export const TENANT_MEMBER_ROLES: readonly TenantMemberRole[] = ['admin', 'staff', 'viewer'] as const;

/**
 * Balik ke `true` HANYA setelah Bagian B dirilis ke semua perangkat dan Bagian C (`firestore.rules`) selesai di-deploy.
 */
export const ROLE_ENFORCEMENT_ACTIVE = false;

export const TENANT_ROLE_HELP_TEXT: Record<TenantMemberRole, string> = {
    admin: 'Semua akses data & operasional kecuali kepemilikan tenant',
    staff: 'Data operasional harian',
    viewer: 'Hanya baca',
};

export interface CleanupTenantInvitesResult {
    deletedCount: number;
    skippedActiveCount: number;
}

export interface TenantMemberInfo {
    uid: string;
    inviteId: string;
    joinedAt: string | null;
    role: TenantMemberRole;
    isLegacyDefaultRole: boolean;
}

export const isValidTenantMemberRole = (value: unknown): value is TenantMemberRole => {
    return typeof value === 'string' && (TENANT_MEMBER_ROLES as readonly string[]).includes(value);
};

export const normalizeTenantMemberRole = (value: unknown): TenantMemberRole => {
    return isValidTenantMemberRole(value) ? value : 'admin';
};

const parseTimestampMs = (raw: unknown): number | null => {
    if (raw === null || raw === undefined) return null;
    if (raw instanceof Date) {
        const ms = raw.getTime();
        return Number.isFinite(ms) ? ms : null;
    }
    if (typeof raw === 'number') {
        return Number.isFinite(raw) ? raw : null;
    }
    if (typeof raw === 'string') {
        const ms = Date.parse(raw);
        return Number.isFinite(ms) ? ms : null;
    }
    if (typeof raw === 'object') {
        const obj = raw as { toDate?: () => Date; seconds?: number };
        if (typeof obj.toDate === 'function') {
            const d = obj.toDate();
            if (d instanceof Date && Number.isFinite(d.getTime())) {
                return d.getTime();
            }
        }
        if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
            return obj.seconds * 1000;
        }
    }
    return null;
};

const formatTimestampIso = (raw: unknown): string | null => {
    const ms = parseTimestampMs(raw);
    return ms !== null ? new Date(ms).toISOString() : null;
};

export const generateInviteId = (): string => {
    const csprng = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
    if (!csprng || typeof csprng.getRandomValues !== 'function') {
        throw new Error('CSPRNG (crypto.getRandomValues) tidak tersedia untuk membuat pairing code.');
    }
    const bytes = new Uint8Array(16); // 128-bit entropi
    csprng.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

export const createTenantInvite = async (role: TenantMemberRole = 'admin') => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
        throw new Error('User must be logged in to join a tenant');
    }

    if (!isValidTenantMemberRole(role)) {
        throw new Error('Role undangan tidak valid. Pilih admin, staff, atau viewer.');
    }

    const inviteId = generateInviteId();
    const inviteRef = doc(fdb, 'tenantInvites', inviteId);

    try {
        await setDoc(inviteRef, {
            tenantId: currentUser.uid,
            ownerUid: currentUser.uid,
            role,
            createdAt: serverTimestamp(),
            expiresAt: new Date(Date.now() + INVITE_CLIENT_TTL_MS),
        });

        return inviteId;
    } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, inviteRef.path);
    }

    throw new Error('Gagal membuat pairing code.');
};

export const joinTenant = async (inviteId: string) => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
        throw new Error('User must be logged in to join a tenant');
    }

    const cleanInviteId = String(inviteId || '').trim();
    if (!VALID_DOC_ID_RE.test(cleanInviteId)) {
        throw new Error('Format pairing code tidak valid.');
    }

    const inviteRef = doc(fdb, 'tenantInvites', cleanInviteId);

    try {
        const inviteSnap = await getDoc(inviteRef);
        if (!inviteSnap.exists()) {
            throw new Error('Pairing code tidak ditemukan atau sudah tidak berlaku.');
        }

        const invite = inviteSnap.data() as {
            tenantId?: string;
            role?: unknown;
            expiresAt?: { toDate?: () => Date } | Date;
            usedBy?: string;
            usedAt?: unknown;
        };

        if (invite.usedBy || invite.usedAt) {
            throw new Error('Pairing code sudah pernah digunakan.');
        }

        const expiresMs = parseTimestampMs(invite.expiresAt);
        if (!invite.tenantId || !VALID_DOC_ID_RE.test(invite.tenantId) || expiresMs === null || expiresMs < Date.now()) {
            throw new Error('Pairing code sudah kedaluwarsa.');
        }

        if (invite.role !== undefined && !isValidTenantMemberRole(invite.role)) {
            throw new Error('Role undangan pada pairing code tidak valid.');
        }
        const resolvedRole: TenantMemberRole = normalizeTenantMemberRole(invite.role);

        const memberLinkRef = doc(fdb, `tenants/${invite.tenantId}/metadata/memberLinks`, currentUser.uid);
        const existingLinkSnap = await getDoc(memberLinkRef);
        if (existingLinkSnap.exists() && existingLinkSnap.data()?.uid === currentUser.uid) {
            return invite.tenantId;
        }

        const batch = writeBatch(fdb);
        batch.set(memberLinkRef, {
            uid: currentUser.uid,
            inviteId: cleanInviteId,
            role: resolvedRole,
            joinedAt: serverTimestamp(),
        });
        batch.update(inviteRef, {
            usedBy: currentUser.uid,
            usedAt: serverTimestamp(),
        });
        await batch.commit();

        return invite.tenantId;
    } catch (error) {
        if (error instanceof Error && !error.message.startsWith('{')) {
            throw error;
        }

        handleFirestoreError(error, OperationType.WRITE, inviteRef.path);
    }

    throw new Error('Gagal bergabung ke tenant.');
};

export const cleanupTenantInvites = async (options?: {
    pairedTenantId?: string | null;
    now?: number;
}): Promise<CleanupTenantInvitesResult> => {
    const currentUser = auth.currentUser;
    if (!currentUser?.uid) {
        return { deletedCount: 0, skippedActiveCount: 0 };
    }

    const pairedTenantId = options?.pairedTenantId?.trim();
    if (pairedTenantId && pairedTenantId !== currentUser.uid) {
        return { deletedCount: 0, skippedActiveCount: 0 };
    }

    const nowMs = typeof options?.now === 'number' && Number.isFinite(options.now)
        ? options.now
        : Date.now();

    const invitesQuery = query(
        collection(fdb, 'tenantInvites'),
        where('ownerUid', '==', currentUser.uid)
    );
    const snapshot = await getDocs(invitesQuery);

    const refsToDelete: any[] = [];
    let skippedActiveCount = 0;

    for (const inviteDoc of snapshot.docs) {
        const data = (inviteDoc.data() || {}) as {
            ownerUid?: string;
            usedBy?: unknown;
            usedAt?: unknown;
            expiresAt?: unknown;
        };

        if (data.ownerUid && data.ownerUid !== currentUser.uid) {
            continue;
        }

        const isUsed = Boolean(data.usedBy || data.usedAt);
        const expiresMs = parseTimestampMs(data.expiresAt);
        const isExpired = expiresMs !== null && expiresMs <= nowMs;

        if (isUsed || isExpired) {
            refsToDelete.push(inviteDoc.ref || doc(fdb, 'tenantInvites', inviteDoc.id));
        } else {
            skippedActiveCount += 1;
        }
    }

    for (let i = 0; i < refsToDelete.length; i += INVITE_CLEANUP_BATCH_LIMIT) {
        const chunk = refsToDelete.slice(i, i + INVITE_CLEANUP_BATCH_LIMIT);
        const batch = writeBatch(fdb);
        for (const ref of chunk) {
            batch.delete(ref);
        }
        await batch.commit();
    }

    return {
        deletedCount: refsToDelete.length,
        skippedActiveCount,
    };
};

export const listTenantMembers = async (pairedTenantId?: string | null): Promise<TenantMemberInfo[]> => {
    const currentUser = auth.currentUser;
    if (!currentUser?.uid) {
        return [];
    }

    const paired = pairedTenantId?.trim();
    if (paired && paired !== currentUser.uid) {
        return [];
    }

    const colRef = collection(fdb, `tenants/${currentUser.uid}/metadata/memberLinks`);
    const snapshot = await getDocs(colRef);

    const members: TenantMemberInfo[] = [];
    for (const memberDoc of snapshot.docs) {
        const data = (memberDoc.data() || {}) as {
            uid?: string;
            inviteId?: string;
            joinedAt?: unknown;
            role?: unknown;
        };
        const uid = typeof data.uid === 'string' && data.uid ? data.uid : memberDoc.id;
        const hasValidRole = isValidTenantMemberRole(data.role);
        members.push({
            uid,
            inviteId: typeof data.inviteId === 'string' ? data.inviteId : '',
            joinedAt: formatTimestampIso(data.joinedAt),
            role: normalizeTenantMemberRole(data.role),
            isLegacyDefaultRole: !hasValidRole,
        });
    }

    return members.sort((a, b) => a.uid.localeCompare(b.uid));
};

export const revokeTenantMemberAccess = async (
    targetUid: string,
    pairedTenantId?: string | null
): Promise<void> => {
    const currentUser = auth.currentUser;
    if (!currentUser?.uid) {
        throw new Error('Silakan login dengan Google terlebih dahulu.');
    }

    const paired = pairedTenantId?.trim();
    if (paired && paired !== currentUser.uid) {
        throw new Error('Hanya pemilik tenant yang dapat mencabut akses anggota.');
    }

    const cleanUid = String(targetUid || '').trim();
    if (!VALID_DOC_ID_RE.test(cleanUid)) {
        throw new Error('ID anggota tidak valid.');
    }
    if (cleanUid === currentUser.uid) {
        throw new Error('Pemilik tenant tidak dapat mencabut akses dirinya sendiri.');
    }

    const memberLinkRef = doc(fdb, `tenants/${currentUser.uid}/metadata/memberLinks`, cleanUid);
    await deleteDoc(memberLinkRef);

    try {
        const legacyMembersRef = doc(fdb, `tenants/${currentUser.uid}/metadata`, 'members');
        const legacySnap = await getDoc(legacyMembersRef);
        if (legacySnap.exists()) {
            const legacyData = legacySnap.data() as { uids?: unknown };
            if (Array.isArray(legacyData?.uids) && legacyData.uids.includes(cleanUid)) {
                const nextUids = legacyData.uids.filter((item) => item !== cleanUid);
                await setDoc(legacyMembersRef, { uids: nextUids }, { merge: true });
            }
        }
    } catch (legacyErr) {
        console.warn('Pembaruan metadata/members legacy saat cabut akses dilewati:', legacyErr);
    }
};

export interface ResolvedMemberRoleDetails {
    role: FirebaseEffectiveRole;
    effectiveTenantId: string;
    isOwner: boolean;
    isMember: boolean;
    isLegacyDefaultRole: boolean;
    readFailed: boolean;
    isRevoked: boolean;
    errorMessage?: string;
}

export const resolveCurrentMemberRoleDetails = async (
    pairedTenantId?: string | null
): Promise<ResolvedMemberRoleDetails> => {
    const currentUser = auth?.currentUser;
    const trimmedPaired = typeof pairedTenantId === 'string' ? pairedTenantId.trim() : '';

    if (!currentUser?.uid) {
        return {
            role: 'viewer',
            effectiveTenantId: trimmedPaired,
            isOwner: false,
            isMember: false,
            isLegacyDefaultRole: false,
            readFailed: true,
            isRevoked: false,
            errorMessage: 'Sesi Google Firebase belum aktif. Sinkronisasi tulis diblokir.',
        };
    }

    const effectiveTenantId = trimmedPaired || currentUser.uid;
    if (effectiveTenantId === currentUser.uid) {
        return {
            role: 'owner',
            effectiveTenantId,
            isOwner: true,
            isMember: false,
            isLegacyDefaultRole: false,
            readFailed: false,
            isRevoked: false,
        };
    }

    try {
        const memberLinkRef = doc(fdb, `tenants/${effectiveTenantId}/metadata/memberLinks`, currentUser.uid);
        const linkSnap = await getDoc(memberLinkRef);
        if (linkSnap.exists()) {
            const data = (linkSnap.data() || {}) as { role?: unknown };
            const hasValidRole = isValidTenantMemberRole(data.role);
            return {
                role: normalizeTenantMemberRole(data.role),
                effectiveTenantId,
                isOwner: false,
                isMember: true,
                isLegacyDefaultRole: !hasValidRole,
                readFailed: false,
                isRevoked: false,
            };
        }

        const legacyMembersRef = doc(fdb, `tenants/${effectiveTenantId}/metadata`, 'members');
        const legacySnap = await getDoc(legacyMembersRef);
        if (legacySnap.exists()) {
            const legacyData = legacySnap.data() as { uids?: unknown };
            if (Array.isArray(legacyData?.uids) && legacyData.uids.includes(currentUser.uid)) {
                return {
                    role: 'admin',
                    effectiveTenantId,
                    isOwner: false,
                    isMember: true,
                    isLegacyDefaultRole: true,
                    readFailed: false,
                    isRevoked: false,
                };
            }
        }

        return {
            role: 'viewer',
            effectiveTenantId,
            isOwner: false,
            isMember: false,
            isLegacyDefaultRole: false,
            readFailed: false,
            isRevoked: true,
            errorMessage: 'Akses Anda ke tenant Firebase ini tidak terdaftar atau telah dicabut oleh pemilik.',
        };
    } catch (error) {
        console.warn('Gagal membaca role anggota Firebase dari memberLinks:', error);
        return {
            role: 'viewer',
            effectiveTenantId,
            isOwner: false,
            isMember: false,
            isLegacyDefaultRole: false,
            readFailed: true,
            isRevoked: false,
            errorMessage:
                'Gagal memverifikasi role anggota dari Firebase. Mode konservatif (hanya baca, push diblokir) diaktifkan.',
        };
    }
};

export const resolveCurrentMemberRole = async (
    pairedTenantId?: string | null
): Promise<FirebaseEffectiveRole> => {
    const details = await resolveCurrentMemberRoleDetails(pairedTenantId);
    return details.role;
};

export const updateTenantMemberRole = async (
    targetUid: string,
    newRole: TenantMemberRole,
    pairedTenantId?: string | null
): Promise<TenantMemberInfo> => {
    const currentUser = auth?.currentUser;
    if (!currentUser?.uid) {
        throw new Error('Silakan login dengan Google terlebih dahulu.');
    }

    const paired = pairedTenantId?.trim();
    if (paired && paired !== currentUser.uid) {
        throw new Error('Hanya pemilik tenant yang dapat mengubah role anggota.');
    }

    if (!isValidTenantMemberRole(newRole)) {
        throw new Error('Role anggota tidak valid. Pilih admin, staff, atau viewer.');
    }

    const cleanUid = String(targetUid || '').trim();
    if (!VALID_DOC_ID_RE.test(cleanUid)) {
        throw new Error('ID anggota tidak valid.');
    }
    if (cleanUid === currentUser.uid) {
        throw new Error('Role pemilik tenant tidak dapat diubah.');
    }

    const memberLinkRef = doc(fdb, `tenants/${currentUser.uid}/metadata/memberLinks`, cleanUid);
    const snap = await getDoc(memberLinkRef);
    if (!snap.exists()) {
        throw new Error('Tautan anggota (memberLinks) tidak ditemukan. Minta anggota pairing ulang jika masih memakai daftar legacy.');
    }

    await updateDoc(memberLinkRef, { role: newRole });

    const data = (snap.data() || {}) as {
        uid?: string;
        inviteId?: string;
        joinedAt?: unknown;
    };

    return {
        uid: typeof data.uid === 'string' && data.uid ? data.uid : cleanUid,
        inviteId: typeof data.inviteId === 'string' ? data.inviteId : '',
        joinedAt: formatTimestampIso(data.joinedAt),
        role: newRole,
        isLegacyDefaultRole: false,
    };
};

