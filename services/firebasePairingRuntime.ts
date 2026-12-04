import { auth } from '../firebaseAuth';
import {
    liteDb as fdb,
    doc,
    setDoc,
    getDoc,
    writeBatch,
    serverTimestamp,
    handleFirestoreError,
    OperationType,
} from '../firebaseLite';

export const INVITE_CLIENT_TTL_MS = 23 * 60 * 60 * 1000 + 50 * 60 * 1000; // 23j50m (< batas 24j server + buffer clock skew)
const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export const generateInviteId = (): string => {
    const csprng = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
    if (!csprng || typeof csprng.getRandomValues !== 'function') {
        throw new Error('CSPRNG (crypto.getRandomValues) tidak tersedia untuk membuat pairing code.');
    }
    const bytes = new Uint8Array(16); // 128-bit entropi
    csprng.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

export const createTenantInvite = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
        throw new Error('User must be logged in to join a tenant');
    }

    const inviteId = generateInviteId();
    const inviteRef = doc(fdb, 'tenantInvites', inviteId);

    try {
        await setDoc(inviteRef, {
            tenantId: currentUser.uid,
            ownerUid: currentUser.uid,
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
            expiresAt?: { toDate?: () => Date } | Date;
            usedBy?: string;
            usedAt?: unknown;
        };

        if (invite.usedBy || invite.usedAt) {
            throw new Error('Pairing code sudah pernah digunakan.');
        }

        const expiresAt = invite.expiresAt instanceof Date
            ? invite.expiresAt
            : invite.expiresAt?.toDate?.();

        if (!invite.tenantId || !VALID_DOC_ID_RE.test(invite.tenantId) || !expiresAt || expiresAt.getTime() < Date.now()) {
            throw new Error('Pairing code sudah kedaluwarsa.');
        }

        const memberLinkRef = doc(fdb, `tenants/${invite.tenantId}/metadata/memberLinks`, currentUser.uid);
        const existingLinkSnap = await getDoc(memberLinkRef);
        if (existingLinkSnap.exists() && existingLinkSnap.data()?.uid === currentUser.uid) {
            return invite.tenantId;
        }

        const batch = writeBatch(fdb);
        batch.set(memberLinkRef, {
            uid: currentUser.uid,
            inviteId: cleanInviteId,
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
