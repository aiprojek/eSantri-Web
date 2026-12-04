import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

    it('B2: memberLinks update membatasi field dengan hasOnly dan mengunci uid, inviteId, joinedAt agar immutable', () => {
        const memberLinksBlock = extractMatchBlock(firestoreRulesText, 'match /metadata/memberLinks/{userId}');
        const updateStart = memberLinksBlock.indexOf('allow update:');
        const deleteStart = memberLinksBlock.indexOf('allow delete:');
        expect(updateStart).toBeGreaterThan(-1);
        expect(deleteStart).toBeGreaterThan(updateStart);

        const updateRule = memberLinksBlock.slice(updateStart, deleteStart);
        expect(updateRule).toContain("request.resource.data.keys().hasAll(['uid', 'inviteId', 'joinedAt'])");
        expect(updateRule).toContain("request.resource.data.keys().hasOnly(['uid', 'inviteId', 'joinedAt'])");
        expect(updateRule).toContain('request.resource.data.uid == resource.data.uid');
        expect(updateRule).toContain('request.resource.data.inviteId == resource.data.inviteId');
        expect(updateRule).toContain('request.resource.data.joinedAt == resource.data.joinedAt');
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
