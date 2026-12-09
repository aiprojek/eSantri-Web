import { base64ToBytes, bytesToBase64 } from '../services/e2eeService';

export const PAIRING_CODE_V1_PREFIX = 'ESANTRI-CLOUD-';
export const PAIRING_CODE_V2_PREFIX = 'ESANTRI-CLOUD2-';
export const PAIRING_KDF_ITERATIONS = 600000;
export const DEFAULT_PAIRING_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam

export interface DecodedPairingResult<T = Record<string, any>> {
    version: 1 | 2;
    payload: T;
    legacyWarning?: string;
    createdAt?: string;
    expiresAt?: string;
}

interface PairingV2OuterEnvelope {
    v: 2;
    alg: 'PBKDF2-SHA256-AES256GCM';
    iter: number;
    salt: string;
    iv: string;
    ct: string;
    createdAt: string;
    expiresAt: string;
}

interface PairingV2InnerPayload<T = Record<string, any>> {
    createdAt: string;
    expiresAt: string;
    data: T;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const getCryptoSubtle = () => {
    const c = (globalThis as any).crypto;
    if (!c?.subtle) {
        throw new Error('Web Crypto API tidak tersedia untuk memproses kode pairing terenkripsi.');
    }
    return c as Crypto;
};

const toBuf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => {
    const out = new Uint8Array(bytes.byteLength);
    out.set(bytes);
    return out;
};

const toBase64Url = (bytes: Uint8Array): string =>
    bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

const fromBase64Url = (b64u: string): Uint8Array => {
    const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
    return base64ToBytes(padded);
};

const derivePairingKey = async (
    passphrase: string,
    salt: Uint8Array,
    iterations: number
): Promise<CryptoKey> => {
    const cryptoApi = getCryptoSubtle();
    const baseKey = await cryptoApi.subtle.importKey(
        'raw',
        toBuf(textEncoder.encode(passphrase)),
        'PBKDF2',
        false,
        ['deriveKey']
    );
    return cryptoApi.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: toBuf(salt),
            iterations,
            hash: 'SHA-256',
        },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
};

export const isPairingCodeV2 = (code: string): boolean =>
    String(code || '').trim().startsWith(PAIRING_CODE_V2_PREFIX);

export const isPairingCodeV1 = (code: string): boolean =>
    String(code || '').trim().startsWith(PAIRING_CODE_V1_PREFIX) && !isPairingCodeV2(code);

export const encodePairingCodeV2 = async <T extends Record<string, any>>(
    payload: T,
    passphrase: string,
    options?: { ttlMs?: number; nowMs?: number; iterations?: number }
): Promise<string> => {
    const cleanPass = String(passphrase || '');
    if (cleanPass.trim().length < 6) {
        throw new Error('Passphrase pairing minimal 6 karakter.');
    }

    const cryptoApi = getCryptoSubtle();
    const nowMs = options?.nowMs ?? Date.now();
    const ttlMs = options?.ttlMs ?? DEFAULT_PAIRING_TTL_MS;
    const iterations = options?.iterations ?? PAIRING_KDF_ITERATIONS;
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + ttlMs).toISOString();

    const inner: PairingV2InnerPayload<T> = {
        createdAt,
        expiresAt,
        data: payload,
    };

    const salt = cryptoApi.getRandomValues(new Uint8Array(16));
    const iv = cryptoApi.getRandomValues(new Uint8Array(12));
    const aesKey = await derivePairingKey(cleanPass, salt, iterations);

    const aad = textEncoder.encode('esantri-pairing-v2');
    const ctBuf = await cryptoApi.subtle.encrypt(
        {
            name: 'AES-GCM',
            iv: toBuf(iv),
            additionalData: toBuf(aad),
        },
        aesKey,
        toBuf(textEncoder.encode(JSON.stringify(inner)))
    );

    const envelope: PairingV2OuterEnvelope = {
        v: 2,
        alg: 'PBKDF2-SHA256-AES256GCM',
        iter: iterations,
        salt: bytesToBase64(salt),
        iv: bytesToBase64(iv),
        ct: bytesToBase64(new Uint8Array(ctBuf)),
        createdAt,
        expiresAt,
    };

    const encoded = toBase64Url(textEncoder.encode(JSON.stringify(envelope)));
    return `${PAIRING_CODE_V2_PREFIX}${encoded}`;
};

export const decodePairingCode = async <T = Record<string, any>>(
    code: string,
    passphrase?: string,
    options?: { nowMs?: number }
): Promise<DecodedPairingResult<T>> => {
    const trimmed = String(code || '').trim();
    if (!trimmed) {
        throw new Error('Kode pairing kosong.');
    }

    if (trimmed.startsWith(PAIRING_CODE_V2_PREFIX)) {
        const cleanPass = String(passphrase || '');
        if (!cleanPass) {
            throw new Error('PAIRING_PASSPHRASE_REQUIRED: Masukkan passphrase untuk membuka kode pairing terenkripsi (v2).');
        }

        const rawPart = trimmed.slice(PAIRING_CODE_V2_PREFIX.length).trim();
        if (rawPart.length > 50000) {
            throw new Error('Ukuran kode pairing v2 terlalu besar.');
        }

        let envelope: PairingV2OuterEnvelope;
        try {
            envelope = JSON.parse(textDecoder.decode(fromBase64Url(rawPart)));
        } catch {
            throw new Error('Format kode pairing v2 rusak atau tidak valid.');
        }

        if (
            !envelope ||
            envelope.v !== 2 ||
            !envelope.salt ||
            !envelope.iv ||
            !envelope.ct ||
            typeof envelope.iter !== 'number' ||
            envelope.iter < 200000 ||
            envelope.iter > 2000000
        ) {
            throw new Error('Iterasi PBKDF2 kode pairing v2 harus berada dalam rentang [200.000, 2.000.000] atau amplop tidak valid.');
        }

        const cryptoApi = getCryptoSubtle();
        const salt = base64ToBytes(envelope.salt);
        const iv = base64ToBytes(envelope.iv);
        const ct = base64ToBytes(envelope.ct);

        if (salt.length < 8 || salt.length > 64 || iv.length < 8 || iv.length > 32 || ct.length === 0 || ct.length > 200000) {
            throw new Error('Panjang parameter kriptografi kode pairing v2 tidak valid.');
        }
        const aesKey = await derivePairingKey(cleanPass, salt, envelope.iter);
        const aad = textEncoder.encode('esantri-pairing-v2');

        let inner: PairingV2InnerPayload<T>;
        try {
            const ptBuf = await cryptoApi.subtle.decrypt(
                {
                    name: 'AES-GCM',
                    iv: toBuf(iv),
                    additionalData: toBuf(aad),
                },
                aesKey,
                toBuf(ct)
            );
            inner = JSON.parse(textDecoder.decode(new Uint8Array(ptBuf)));
        } catch {
            throw new Error('Passphrase pairing salah atau kode pairing telah berubah.');
        }

        const nowMs = options?.nowMs ?? Date.now();
        const expiresMs = Date.parse(inner.expiresAt || envelope.expiresAt || '');
        if (Number.isFinite(expiresMs) && nowMs > expiresMs) {
            throw new Error('Kode pairing sudah kedaluwarsa. Minta Admin membuat kode baru.');
        }

        return {
            version: 2,
            payload: inner.data,
            createdAt: inner.createdAt,
            expiresAt: inner.expiresAt,
        };
    }

    // Legacy v1 (`ESANTRI-CLOUD-...` base64 polos) — tetap bisa dibaca tapi ditandai dengan peringatan
    const rawCode = trimmed.startsWith(PAIRING_CODE_V1_PREFIX)
        ? trimmed.slice(PAIRING_CODE_V1_PREFIX.length).trim()
        : trimmed;
    let payload: T;
    try {
        const decoded = atob(rawCode);
        payload = JSON.parse(decoded) as T;
    } catch {
        throw new Error('Format kode pairing tidak dikenali atau rusak.');
    }

    return {
        version: 1,
        payload,
        legacyWarning:
            'Peringatan Keamanan: Anda menggunakan kode pairing format lama (ESANTRI-CLOUD-) yang hanya dikodekan Base64 tanpa enkripsi passphrase dan tanpa kedaluwarsa. Hapus pesan kode dari riwayat chat setelah berhasil terhubung.',
    };
};

export const generateRandomPassphrase = (): string => {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const c = (globalThis as any).crypto;
    const buf = new Uint8Array(8);
    if (c?.getRandomValues) {
        c.getRandomValues(buf);
    } else {
        for (let i = 0; i < 8; i++) buf[i] = Math.floor(Math.random() * 256);
    }
    let s = '';
    for (let i = 0; i < 8; i++) {
        if (i === 4) s += '-';
        s += chars[buf[i] % chars.length];
    }
    return s;
};

