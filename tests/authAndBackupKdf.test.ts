import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    hashSecret,
    hashString,
    MAX_PBKDF2_ITERATIONS,
    MIN_PBKDF2_ITERATIONS,
    PBKDF2_ITERATIONS,
    verifySecret,
} from '../services/authService';
import {
    decryptBackupPayload,
    ENCRYPTED_BACKUP_ITERATIONS,
    encryptBackupPayload,
    MAX_BACKUP_KDF_ITERATIONS,
    MIN_BACKUP_KDF_ITERATIONS,
    type EncryptedBackupEnvelope,
} from '../utils/encryptedBackup';

// Fixture deterministik hash auth PBKDF2 310.000 iterasi (versi sebelum upgrade ke 600.000)
const LEGACY_310K_PASSWORD = 'SantriAman!2025';
const LEGACY_310K_HASH =
    'pbkdf2_sha256$310000$KioqKioqKioqKioqKioqKg==$T9ZAxnfiQz8WHfwfemnXmyT6UcOdkQsnO9scvvoSQ6U=';

// Fixture deterministik amplop cadangan terenkripsi PBKDF2 310.000 iterasi (versi lama)
const LEGACY_310K_BACKUP_PASSWORD = 'BackupRahasia#2025';
const LEGACY_310K_BACKUP_ENVELOPE: EncryptedBackupEnvelope = {
    format: 'esantri-encrypted-backup',
    version: 1,
    cipher: 'AES-GCM',
    kdf: 'PBKDF2',
    kdfHash: 'SHA-256',
    iterations: 310000,
    salt: 'KioqKioqKioqKioqKioqKg==',
    iv: 'W1tbW1tbW1tbW1tb',
    ciphertext:
        'yRWkCk57LxDdSvcyjtF0VYFC5rSGuXEl2tMQ3KKNquNDh10J8MbnQVmhVM+vL6Bu9M4o7Td7i4h0ctQ31uguuA==',
    createdAt: '2025-01-15T08:00:00.000Z',
};

beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('Bagian A — Auth PBKDF2 310k -> 600k & batas iterasi', () => {
    it('menggunakan 600.000 iterasi untuk hash baru dan tetap memvalidasi hash 310.000 lama dengan needsRehash=true', async () => {
        expect(PBKDF2_ITERATIONS).toBe(600000);

        const legacyOk = await verifySecret(LEGACY_310K_PASSWORD, LEGACY_310K_HASH);
        expect(legacyOk).toEqual({ valid: true, needsRehash: true });

        const legacyWrong = await verifySecret('SalahPassword', LEGACY_310K_HASH);
        expect(legacyWrong).toEqual({ valid: false, needsRehash: false });

        // Hash SHA-256 legacy tanpa prefix PBKDF2 tetap valid dan meminta rehash
        const shaLegacyHash = await hashString('KunciLama123');
        expect(await verifySecret('KunciLama123', shaLegacyHash)).toEqual({
            valid: true,
            needsRehash: true,
        });
    });

    it('membuat hash 600.000 iterasi yang terverifikasi dengan needsRehash=false', async () => {
        const modernHash = await hashSecret('RahasiaModern#2026');
        expect(modernHash.startsWith('pbkdf2_sha256$600000$')).toBe(true);

        const check = await verifySecret('RahasiaModern#2026', modernHash);
        expect(check).toEqual({ valid: true, needsRehash: false });

        const wrong = await verifySecret('PasswordLain', modernHash);
        expect(wrong).toEqual({ valid: false, needsRehash: false });
    });

    it('menolak iterasi di luar batas aman pada verifySecret tanpa memanggil deriveBits', async () => {
        const deriveBitsSpy = vi.spyOn(webcrypto.subtle, 'deriveBits');
        const salt = 'KioqKioqKioqKioqKioqKg==';
        const digest = 'T9ZAxnfiQz8WHfwfemnXmyT6UcOdkQsnO9scvvoSQ6U=';

        const invalidHashes = [
            `pbkdf2_sha256$0$${salt}$${digest}`,
            `pbkdf2_sha256$-100$${salt}$${digest}`,
            `pbkdf2_sha256$${MIN_PBKDF2_ITERATIONS - 1}$${salt}$${digest}`,
            `pbkdf2_sha256$310000.5$${salt}$${digest}`,
            `pbkdf2_sha256$NaN$${salt}$${digest}`,
            `pbkdf2_sha256$Infinity$${salt}$${digest}`,
            `pbkdf2_sha256$${MAX_PBKDF2_ITERATIONS + 1}$${salt}$${digest}`,
            `pbkdf2_sha256$999999999$${salt}$${digest}`,
        ];

        for (const tampered of invalidHashes) {
            const res = await verifySecret(LEGACY_310K_PASSWORD, tampered);
            expect(res).toEqual({ valid: false, needsRehash: false });
        }

        expect(deriveBitsSpy).not.toHaveBeenCalled();
    });
});

describe('Bagian A — Encrypted Backup PBKDF2 310k -> 600k & batas iterasi', () => {
    it('tetap bisa mendekripsi amplop cadangan lama dengan 310.000 iterasi', async () => {
        const restored = await decryptBackupPayload(
            LEGACY_310K_BACKUP_ENVELOPE,
            LEGACY_310K_BACKUP_PASSWORD
        );
        expect(restored).toEqual({
            santri: [{ id: 1, nama: 'Ahmad' }],
            version: 1,
        });

        await expect(
            decryptBackupPayload(LEGACY_310K_BACKUP_ENVELOPE, 'PasswordSalah')
        ).rejects.toThrow();
    });

    it('mengenkripsi cadangan baru dengan 600.000 iterasi dan berhasil round-trip', async () => {
        expect(ENCRYPTED_BACKUP_ITERATIONS).toBe(600000);

        const payload = {
            santri: [{ id: 10, nama: 'Zaid' }],
            tagihan: [{ id: 99, nominal: 500000 }],
        };
        const env = await encryptBackupPayload(payload, 'PassCadanganKuat!2026');
        expect(env.iterations).toBe(600000);

        const restored = await decryptBackupPayload(env, 'PassCadanganKuat!2026');
        expect(restored).toEqual(payload);
    });

    it('menolak envelope.iterations di luar batas [MIN_BACKUP_KDF_ITERATIONS, MAX_BACKUP_KDF_ITERATIONS] tanpa deriveKey', async () => {
        const deriveKeySpy = vi.spyOn(webcrypto.subtle, 'deriveKey');

        const outOfBoundsIterations = [
            0,
            -1,
            100000,
            MIN_BACKUP_KDF_ITERATIONS - 1,
            310000.25,
            Number.NaN,
            Number.POSITIVE_INFINITY,
            MAX_BACKUP_KDF_ITERATIONS + 1,
            50000000,
        ];

        for (const iter of outOfBoundsIterations) {
            await expect(
                decryptBackupPayload(
                    { ...LEGACY_310K_BACKUP_ENVELOPE, iterations: iter },
                    LEGACY_310K_BACKUP_PASSWORD
                )
            ).rejects.toThrow();
        }

        expect(deriveKeySpy).not.toHaveBeenCalled();
    });
});
