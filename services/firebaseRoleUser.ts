import { User } from '../types';
import { FirebaseEffectiveRole } from './firebaseRolePolicy';

export interface BuildFirebaseRoleUserParams {
    uid: string;
    email?: string | null;
    displayName?: string | null;
    role: FirebaseEffectiveRole;
    lastLogin?: string;
    username?: string;
}

export const computeDeterministicNegativeUserId = (uid: string): number => {
    const hash = uid.split('').reduce((acc: number, ch: string) => ((acc * 31 + ch.charCodeAt(0)) | 0), 17);
    if (hash === 0) return -1;
    const abs = Math.abs(hash);
    return Number.isSafeInteger(abs) ? -abs : -1;
};

export const formatRemoteRoleUsername = (
    provider: 'firebase' | 'cloudflare_d1' | 'supabase',
    label?: string | null,
    memberId?: string | null
): string => {
    const cleanLabel = String(label || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, '_')
        .replace(/^_+|_+$/g, '');
    if (cleanLabel) return cleanLabel;
    const cleanMember = String(memberId || '').trim() || 'member';
    if (provider === 'cloudflare_d1') return `d1_${cleanMember}`;
    if (provider === 'supabase') return `sb_${cleanMember}`;
    return cleanMember;
};

export const buildFirebaseRoleUser = ({
    uid,
    email,
    displayName,
    role,
    lastLogin,
    username,
}: BuildFirebaseRoleUserParams): User => {
    const isViewer = role === 'viewer';
    const isOwnerOrAdmin = role === 'owner' || role === 'admin';
    const opLevel: 'read' | 'write' = isViewer ? 'read' : 'write';

    return {
        id: computeDeterministicNegativeUserId(uid),
        username: username || email || uid,
        passwordHash: '',
        fullName: displayName || email || `Anggota (${role})`,
        email: email || undefined,
        role: isOwnerOrAdmin ? 'admin' : 'staff',
        permissions: {
            santri: opLevel,
            psb: opLevel,
            whatsapp: opLevel,
            akademik: opLevel,
            sertifikat: opLevel,
            absensi: opLevel,
            tahfizh: opLevel,
            sarpras: opLevel,
            kalender: opLevel,
            perpustakaan: opLevel,
            kesehatan: opLevel,
            bk: opLevel,
            bukutamu: opLevel,
            datamaster: isOwnerOrAdmin ? 'write' : 'read',
            keuangan: opLevel,
            keasramaan: opLevel,
            bukukas: opLevel,
            surat: opLevel,
            laporan: 'read',
            auditlog: isOwnerOrAdmin ? 'read' : 'none',
            pengaturan: isOwnerOrAdmin ? 'write' : 'none',
            portalwali: opLevel,
            koperasi: opLevel,
            koperasi_manajer: isOwnerOrAdmin ? 'write' : (isViewer ? 'read' : 'none'),
            syncAdmin: isOwnerOrAdmin,
        },
        lastLogin: lastLogin || new Date().toISOString(),
    };
};

export const buildRemoteRoleUser = buildFirebaseRoleUser;

