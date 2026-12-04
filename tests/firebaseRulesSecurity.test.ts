import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPortalFirebaseGuide } from '../services/portalGasService';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const storageRulesPath = path.resolve(process.cwd(), 'storage.rules');
const firestoreRulesText = fs.readFileSync(rulesPath, 'utf8');
const storageRulesText = fs.readFileSync(storageRulesPath, 'utf8');

function extractFunctionBlock(rulesText: string, fnSignature: string): string {
    const start = rulesText.indexOf(fnSignature);
    expect(start).toBeGreaterThan(-1);
    const nextSection = rulesText.indexOf('\n    match ', start);
    const nextFn = rulesText.indexOf('\n    function ', start + fnSignature.length);
    const candidates = [nextSection, nextFn].filter((idx) => idx > -1);
    const end = candidates.length > 0 ? Math.min(...candidates) : rulesText.length;
    return rulesText.slice(start, end);
}

function extractMatchBlock(rulesText: string, matchHeader: string): string {
    const start = rulesText.indexOf(matchHeader);
    expect(start).toBeGreaterThan(-1);
    let depth = 0;
    let started = false;
    for (let i = start + matchHeader.length; i < rulesText.length; i++) {
        const ch = rulesText[i];
        if (ch === '{') {
            depth++;
            started = true;
        } else if (ch === '}') {
            depth--;
            if (started && depth === 0) {
                return rulesText.slice(start, i + 1);
            }
        }
    }
    throw new Error(`Unclosed match block for: ${matchHeader}`);
}

describe('Bagian B — Analisis Statis Keamanan firestore.rules & storage.rules', () => {
    it('tidak memiliki aturan allow ... : if true; dan menjaga default-deny global pada kedua file rules', () => {
        expect(firestoreRulesText).not.toMatch(/\ballow\b[^;]*:\s*if\s+true\b/i);
        expect(storageRulesText).not.toMatch(/\ballow\b[^;]*:\s*if\s+true\b/i);

        expect(firestoreRulesText).toContain('match /{document=**}');
        expect(firestoreRulesText).toContain('allow read, write: if false;');

        expect(storageRulesText).toContain('match /{allPaths=**}');
        expect(storageRulesText).toContain('allow read, write: if false;');
    });

    it('B1: tenantInvites membatasi TTL maks 24 jam pada create & update serta mewajibkan single-use atomik dengan getAfter()/existsAfter()', () => {
        const validInviteFn = extractFunctionBlock(firestoreRulesText, 'function validInviteForTenant(inviteId, tenantId)');
        expect(validInviteFn).toContain("!('usedBy' in get(");
        expect(validInviteFn).toContain("!('usedAt' in get(");
        expect(validInviteFn).toContain('getAfter(/databases/$(database)/documents/tenantInvites/$(inviteId)).data.usedBy == request.auth.uid');
        expect(validInviteFn).toContain('getAfter(/databases/$(database)/documents/tenantInvites/$(inviteId)).data.usedAt == request.time');

        const isValidInviteFn = extractFunctionBlock(firestoreRulesText, 'function isValidTenantInvite(data)');
        expect(isValidInviteFn).toContain("duration.value(24, 'h')");

        const invitesBlock = extractMatchBlock(firestoreRulesText, 'match /tenantInvites/{inviteId}');
        expect(invitesBlock).toContain("!('usedBy' in resource.data)");
        expect(invitesBlock).toContain("!('usedAt' in resource.data)");
        expect(invitesBlock).toContain("duration.value(24, 'h')");
        expect(invitesBlock).toContain('existsAfter(/databases/$(database)/documents/tenants/$(resource.data.tenantId)/metadata/memberLinks/$(request.auth.uid))');
        expect(invitesBlock).toContain('getAfter(/databases/$(database)/documents/tenants/$(resource.data.tenantId)/metadata/memberLinks/$(request.auth.uid)).data.inviteId == inviteId');
        expect(invitesBlock).toContain('request.resource.data.usedBy == request.auth.uid');
        expect(invitesBlock).toContain('request.resource.data.usedAt == request.time');
    });

    it('B2 + 3b: memberLinks update membatasi field dengan hasOnly (termasuk role opsional), mengunci uid/inviteId/joinedAt, dan mencegah anggota mengubah role sendiri', () => {
        const memberLinksBlock = extractMatchBlock(firestoreRulesText, 'match /metadata/memberLinks/{userId}');
        const updateStart = memberLinksBlock.indexOf('allow update:');
        const deleteStart = memberLinksBlock.indexOf('allow delete:');
        expect(updateStart).toBeGreaterThan(-1);
        expect(deleteStart).toBeGreaterThan(updateStart);

        const updateRule = memberLinksBlock.slice(updateStart, deleteStart);
        expect(updateRule).toContain("request.resource.data.keys().hasAll(['uid', 'inviteId', 'joinedAt'])");
        expect(updateRule).toContain("request.resource.data.keys().hasOnly(['uid', 'inviteId', 'joinedAt', 'role'])");
        expect(updateRule).toContain('request.resource.data.uid == resource.data.uid');
        expect(updateRule).toContain('request.resource.data.inviteId == resource.data.inviteId');
        expect(updateRule).toContain('request.resource.data.joinedAt == resource.data.joinedAt');
        expect(updateRule).toContain('tenantOwner(tenantId)');
        expect(updateRule).toContain('request.resource.data.role == resource.data.role');
    });

    it('B3: isValidPublicPortalEntry memakai data.keys().hasOnly(...) dan batas ukuran field', () => {
        const portalEntryFn = extractFunctionBlock(firestoreRulesText, 'function isValidPublicPortalEntry(data)');
        expect(portalEntryFn).toContain("data.keys().hasAll(['id', 'nis', 'namaLengkap'])");
        expect(portalEntryFn).toContain('data.keys().hasOnly([');
        expect(portalEntryFn).toContain("'__e2eePortal'");
        expect(portalEntryFn).toContain("'ct'");
        expect(portalEntryFn).toContain("'updatedAt'");
        expect(portalEntryFn).toContain('500000');
        expect(portalEntryFn).toContain('5000000');

        const hasOnlyMatch = portalEntryFn.match(/data\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/);
        expect(hasOnlyMatch).not.toBeNull();
        const allowedKeys = (hasOnlyMatch![1].match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1));
        expect(allowedKeys).toContain('nis');
        expect(allowedKeys).toContain('namaLengkap');
        expect(allowedKeys).toContain('iv');
        expect(allowedKeys).toContain('ct');
        expect(allowedKeys).not.toContain('arbitraryMaliciousField');
    });

    it('B4: storage.rules memiliki komentar peringatan endpoint publik tanpa rate limit & melarang update/overwrite', () => {
        expect(storageRulesText).toContain('allow update: if false;');
        expect(storageRulesText).toContain('5 * 1024 * 1024');
        expect(storageRulesText).toMatch(/rate limit/i);
        expect(storageRulesText).toContain('App Check');
    });
});

describe('Bagian B1 — Runtime Pairing (CSPRNG inviteId, TTL < 24j, batch atomik)', () => {
    beforeEach(() => {
        vi.stubGlobal('crypto', webcrypto);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('generateInviteId menghasilkan minimal 128-bit ID CSPRNG yang lolos regex ID Firestore tanpa Math.random', async () => {
        const mathRandomSpy = vi.spyOn(Math, 'random');
        const { generateInviteId, INVITE_CLIENT_TTL_MS } = await import('../services/firebasePairingRuntime');

        const ids = new Set<string>();
        for (let i = 0; i < 20; i++) {
            const id = generateInviteId();
            expect(id).toMatch(/^[a-zA-Z0-9_-]{32,128}$/);
            expect(id.length).toBeGreaterThanOrEqual(32); // >= 128 bit hex
            ids.add(id);
        }

        expect(ids.size).toBe(20);
        expect(mathRandomSpy).not.toHaveBeenCalled();
        expect(INVITE_CLIENT_TTL_MS).toBeLessThan(24 * 60 * 60 * 1000);
        expect(INVITE_CLIENT_TTL_MS).toBeGreaterThan(23 * 60 * 60 * 1000);
    });

    it('generateInviteId gagal tertutup (fail-closed) jika CSPRNG tidak tersedia', async () => {
        vi.stubGlobal('crypto', undefined);
        const { generateInviteId } = await import('../services/firebasePairingRuntime');
        expect(() => generateInviteId()).toThrow(/CSPRNG/i);
    });

    it('pairing runtime memakai writeBatch atomik untuk menandai usedBy/usedAt bersamaan dengan memberLinks', () => {
        const pairingSource = fs.readFileSync(
            path.resolve(process.cwd(), 'services/firebasePairingRuntime.ts'),
            'utf8'
        );
        expect(pairingSource).toContain('writeBatch');
        expect(pairingSource).toContain('usedBy: currentUser.uid');
        expect(pairingSource).toContain('usedAt: serverTimestamp()');
        expect(pairingSource).toContain('batch.set(memberLinkRef');
        expect(pairingSource).toContain('batch.update(inviteRef');
        expect(pairingSource).toContain('await batch.commit()');
        expect(pairingSource).not.toContain('deleteDoc(inviteRef)');
        expect(pairingSource).not.toContain('Math.random');
    });
});

describe('Bagian 1, 2, & 3 — Panduan Rules, Cleanup Undangan, dan Penegakan Role Firestore (Analisis Statis)', () => {
    it('1.3: getPortalFirebaseGuide tidak mengandung aturan longgar (if true / write: if request.auth != null) dan merujuk firestore.rules lengkap', () => {
        const guide = getPortalFirebaseGuide();

        expect(guide).not.toMatch(/allow\s+write\s*:\s*if\s+true/i);
        expect(guide).not.toMatch(/allow\s+read\s*:\s*if\s+true/i);
        expect(guide).not.toMatch(/allow\s+[^;]*write[^;]*:\s*if\s+request\.auth\s*!=\s*null\s*;/i);
        expect(guide).not.toMatch(/allow\s+create,\s*update,\s*delete\s*:\s*if\s+request\.auth\s*!=\s*null\s*;/i);

        expect(guide).toContain('firestore.rules');
        expect(guide).toContain('match /publicPortals/{tenantId}');
        expect(guide).toContain('tenantOwner(tenantId)');
        expect(guide).toContain('isTenantMember(tenantId)');
        expect(guide).toContain('isValidPublicPortalEntry(request.resource.data)');
    });

    it('2.3: firestore.rules mengizinkan owner melakukan list by ownerUid dan delete pada tenantInvites', () => {
        const invitesBlock = extractMatchBlock(firestoreRulesText, 'match /tenantInvites/{inviteId}');
        expect(invitesBlock).toContain('allow list: if isAuthenticated() && resource.data.ownerUid == request.auth.uid;');
        expect(invitesBlock).toContain('allow delete: if isAuthenticated() &&');
        expect(invitesBlock).toContain('resource.data.ownerUid == request.auth.uid');
        expect(invitesBlock).toContain('tenantOwner(resource.data.tenantId)');
        expect(invitesBlock).not.toContain('allow list: if isAuthenticated();');
    });

    it('3a: dokumen root tenants, publicPortals root, dan metadata/members dikunci hanya untuk tenantOwner(tenantId)', () => {
        const publicPortalBlock = extractMatchBlock(firestoreRulesText, 'match /publicPortals/{tenantId}');
        const entriesIndex = publicPortalBlock.indexOf('match /entries/{entryId}');
        expect(entriesIndex).toBeGreaterThan(-1);
        const publicPortalRootRules = publicPortalBlock.slice(0, entriesIndex);
        expect(publicPortalRootRules).toContain('allow get: if isValidId(tenantId);');
        expect(publicPortalRootRules).toContain('allow list: if false;');
        expect(publicPortalRootRules).toContain('allow create, update, delete: if isValidId(tenantId) && tenantOwner(tenantId);');

        const entriesBlock = extractMatchBlock(publicPortalBlock, 'match /entries/{entryId}');
        expect(entriesBlock).toContain('isTenantMember(tenantId)');

        const tenantBlock = extractMatchBlock(firestoreRulesText, 'match /tenants/{tenantId}');
        const pendaftarIndex = tenantBlock.indexOf('match /pendaftar/{pendaftarId}');
        expect(pendaftarIndex).toBeGreaterThan(-1);
        const tenantRootRules = tenantBlock.slice(0, pendaftarIndex);
        expect(tenantRootRules).toContain('allow get: if isValidId(tenantId) && isTenantMember(tenantId);');
        expect(tenantRootRules).toContain('allow list: if false;');
        expect(tenantRootRules).toContain('allow create, update, delete: if isValidId(tenantId) && tenantOwner(tenantId);');

        const legacyMembersBlock = extractMatchBlock(firestoreRulesText, 'match /metadata/members');
        expect(legacyMembersBlock).toContain('allow read: if isValidId(tenantId) && isTenantMember(tenantId);');
        expect(legacyMembersBlock).toContain('allow write: if isValidId(tenantId) && tenantOwner(tenantId);');
        expect(legacyMembersBlock).not.toContain('allow write: if isValidId(tenantId) && isTenantMember(tenantId)');
    });

    it('3b + Bagian C: firestore.rules mendefinisikan memberRole fallback admin dan menegakkan matriks role pada seluruh 41 koleksi + publicPortals/entries + storage delete', async () => {
        const { FIREBASE_SYNC_TABLES, canRoleReadTable, canRoleWriteTable } = await import('../services/firebaseRolePolicy');

        const validRoleFn = extractFunctionBlock(firestoreRulesText, 'function isValidTenantRole(role)');
        expect(validRoleFn).toContain("role in ['admin', 'staff', 'viewer']");

        const memberRoleFn = extractFunctionBlock(firestoreRulesText, 'function memberRole(tenantId)');
        expect(memberRoleFn).toContain('tenantOwner(tenantId)');
        expect(memberRoleFn).toContain("'owner'");
        expect(memberRoleFn).toContain('hasMemberLink(tenantId)');
        expect(memberRoleFn).toContain('hasLegacyMemberAccess(tenantId)');
        expect(memberRoleFn).toContain("'admin'");
        expect(memberRoleFn).toContain("'none'");

        // Koleksi data operasional kini menegakkan memberRole(tenantId) per operasi & menolak unknown collection
        const collectionWildcardBlock = extractMatchBlock(firestoreRulesText, 'match /{collectionName}/{docId}');
        expect(collectionWildcardBlock).toContain('canReadCollectionWithRole(memberRole(tenantId), collectionName)');
        expect(collectionWildcardBlock).toContain('canCreateCollectionWithRole(memberRole(tenantId), collectionName)');
        expect(collectionWildcardBlock).toContain('canUpdateCollectionWithRole(memberRole(tenantId), collectionName)');
        expect(collectionWildcardBlock).toContain('canDeleteCollectionWithRole(memberRole(tenantId), collectionName)');
        expect(collectionWildcardBlock).not.toMatch(/\bisTenantMember\s*\(\s*tenantId\s*\)/);

        // C2: pendaftar menjaga public validated create + role read/update/delete
        const pendaftarBlock = extractMatchBlock(firestoreRulesText, 'match /pendaftar/{pendaftarId}');
        expect(pendaftarBlock).toContain("memberRole(tenantId) in ['owner', 'admin', 'staff']");
        expect(pendaftarBlock).toContain('isValidPublicPendaftar(request.resource.data)');
        expect(pendaftarBlock).toContain("memberRole(tenantId) in ['owner', 'admin', 'staff', 'viewer']");
        expect(pendaftarBlock).not.toContain('allow get, update, delete');

        // publicPortals/entries: viewer boleh list, namun create/update/delete ditolak bagi viewer
        const entriesBlock = extractMatchBlock(firestoreRulesText, 'match /entries/{entryId}');
        expect(entriesBlock).toContain("allow create: if isValidId(tenantId) && isValidId(entryId) && memberRole(tenantId) in ['owner', 'admin', 'staff']");
        expect(entriesBlock).toContain("allow update: if isValidId(tenantId) && isValidId(entryId) && memberRole(tenantId) in ['owner', 'admin', 'staff']");
        expect(entriesBlock).toContain("allow delete: if isValidId(tenantId) && isValidId(entryId) && memberRole(tenantId) in ['owner', 'admin', 'staff']");

        // Storage rules: delete lampiran PSB juga menolak viewer
        expect(storageRulesText).toContain('function memberRole(tenantId)');
        expect(storageRulesText).toContain("memberRole(tenantId) in ['owner', 'admin', 'staff']");

        // C1 + C4: Pastikan seluruh 41 tabel di FIREBASE_SYNC_TABLES tercakup di firestore.rules
        const operationalFn = extractFunctionBlock(firestoreRulesText, 'function isOperationalFullCollection(collectionName)');
        const knownSyncFn = extractFunctionBlock(firestoreRulesText, 'function isKnownSyncCollection(collectionName)');
        const rulesCombinedText = `${operationalFn}\n${knownSyncFn}`;
        for (const table of FIREBASE_SYNC_TABLES) {
            if (table === 'pendaftar') continue;
            expect(rulesCombinedText).toContain(`'${table}'`);
        }

        // Konsistensi matriks kritis (C4): users, settings, auditLogs, payrollRecords, keuanganKoperasi
        const canReadFn = extractFunctionBlock(firestoreRulesText, 'function canReadCollectionWithRole(role, collectionName)');
        const canCreateFn = extractFunctionBlock(firestoreRulesText, 'function canCreateCollectionWithRole(role, collectionName)');
        const canUpdateFn = extractFunctionBlock(firestoreRulesText, 'function canUpdateCollectionWithRole(role, collectionName)');
        const canDeleteFn = extractFunctionBlock(firestoreRulesText, 'function canDeleteCollectionWithRole(role, collectionName)');

        expect(canReadFn).toContain("!(collectionName in ['users', 'auditLogs', 'payrollRecords'])");
        expect(canReadFn).toContain("!(collectionName in ['users', 'auditLogs'])");
        expect(canReadFn).toContain('isKnownSyncCollection(collectionName)');
        expect(canCreateFn).toContain("collectionName == 'auditLogs'");
        expect(canCreateFn).toContain("collectionName == 'keuanganKoperasi'");
        expect(canUpdateFn).toContain("collectionName != 'auditLogs'");
        expect(canUpdateFn).toContain("collectionName == 'keuanganKoperasi'");
        expect(canDeleteFn).toContain("collectionName != 'auditLogs'");
        expect(canDeleteFn).not.toContain("collectionName == 'keuanganKoperasi'");

        // Verifikasi silang dengan kebijakan klien TypeScript
        expect(canRoleReadTable('staff', 'users')).toBe(false);
        expect(canRoleWriteTable('staff', 'users', 'create')).toBe(false);
        expect(canRoleReadTable('viewer', 'users')).toBe(false);
        expect(canRoleReadTable('staff', 'payrollRecords')).toBe(false);
        expect(canRoleWriteTable('staff', 'settings', 'update')).toBe(false);
        expect(canRoleReadTable('staff', 'auditLogs')).toBe(false);
        expect(canRoleWriteTable('staff', 'auditLogs', 'create')).toBe(true);
        expect(canRoleWriteTable('staff', 'auditLogs', 'update')).toBe(false);
        expect(canRoleWriteTable('admin', 'auditLogs', 'delete')).toBe(false);
        expect(canRoleWriteTable('owner', 'auditLogs', 'delete')).toBe(true);
        expect(canRoleWriteTable('staff', 'keuanganKoperasi', 'update')).toBe(true);
        expect(canRoleWriteTable('staff', 'keuanganKoperasi', 'delete')).toBe(false);

        // Invite dan memberLink tetap mendukung role opsional & pewarisan role + anti-eskalasi
        const isValidInviteFn = extractFunctionBlock(firestoreRulesText, 'function isValidTenantInvite(data)');
        expect(isValidInviteFn).toContain("'role'");
        expect(isValidInviteFn).toContain('isValidTenantRole(data.role)');
        expect(isValidInviteFn).toContain('data.ownerUid == request.auth.uid');
        expect(isValidInviteFn).toContain('data.tenantId == request.auth.uid');

        const memberLinksBlock = extractMatchBlock(firestoreRulesText, 'match /metadata/memberLinks/{userId}');
        expect(memberLinksBlock).toContain("request.resource.data.keys().hasOnly(['uid', 'inviteId', 'joinedAt', 'role'])");
        expect(memberLinksBlock).toContain("request.resource.data.role == get(/databases/$(database)/documents/tenantInvites/$(request.resource.data.inviteId)).data.role");
        expect(memberLinksBlock).toContain("request.resource.data.role == 'admin'");
    });
});
