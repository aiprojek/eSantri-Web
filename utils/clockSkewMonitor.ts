export const CLOCK_SKEW_WARNING_THRESHOLD_MS = 2 * 60 * 1000; // 2 menit
export const CLOCK_SKEW_UPDATED_EVENT = 'esantri:clock-skew-updated';

export interface ClockSkewStatus {
    hasSample: boolean;
    skewMs: number; // clientNowMs - serverTimeMs (positif = jam perangkat lebih cepat)
    absSkewMs: number;
    isWarning: boolean;
    serverTimeMs: number | null;
    clientTimeMs: number | null;
    provider: string | null;
    observedAt: string | null;
    message: string | null;
}

let latestSample: ClockSkewStatus = {
    hasSample: false,
    skewMs: 0,
    absSkewMs: 0,
    isWarning: false,
    serverTimeMs: null,
    clientTimeMs: null,
    provider: null,
    observedAt: null,
    message: null,
};

export const formatSkewDuration = (absSkewMs: number): string => {
    const totalSeconds = Math.round(absSkewMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes <= 0) return `${totalSeconds} detik`;
    if (seconds === 0) return `${minutes} menit`;
    return `${minutes} menit ${seconds} detik`;
};

export const recordServerTimeSample = (
    serverTimeMs: number,
    provider: string,
    clientNowMs: number = Date.now()
): ClockSkewStatus => {
    if (!Number.isFinite(serverTimeMs) || serverTimeMs <= 0 || !Number.isFinite(clientNowMs)) {
        return latestSample;
    }

    const skewMs = Math.round(clientNowMs - serverTimeMs);
    const absSkewMs = Math.abs(skewMs);
    const isWarning = absSkewMs > CLOCK_SKEW_WARNING_THRESHOLD_MS;
    const direction = skewMs > 0 ? 'lebih cepat' : 'lebih lambat';

    const next: ClockSkewStatus = {
        hasSample: true,
        skewMs,
        absSkewMs,
        isWarning,
        serverTimeMs,
        clientTimeMs: clientNowMs,
        provider,
        observedAt: new Date(clientNowMs).toISOString(),
        message: isWarning
            ? `Jam perangkat ini ${direction} ${formatSkewDuration(absSkewMs)} dibanding waktu server (${provider}). Sinkronisasi LWW bergantung pada jam perangkat — harap aktifkan "Set time automatically" agar perubahan tidak tertimpa.`
            : null,
    };

    latestSample = next;

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(CLOCK_SKEW_UPDATED_EVENT, { detail: next }));
    }

    return next;
};

export const recordServerDateHeader = (
    dateHeader: string | null | undefined,
    provider: string,
    clientNowMs: number = Date.now()
): ClockSkewStatus => {
    if (!dateHeader || !String(dateHeader).trim()) {
        return latestSample;
    }
    const parsedMs = Date.parse(dateHeader);
    if (!Number.isFinite(parsedMs) || parsedMs <= 0) {
        return latestSample;
    }
    return recordServerTimeSample(parsedMs, provider, clientNowMs);
};

export const getClockSkewStatus = (): ClockSkewStatus => latestSample;

export const resetClockSkewStatus = (): void => {
    latestSample = {
        hasSample: false,
        skewMs: 0,
        absSkewMs: 0,
        isWarning: false,
        serverTimeMs: null,
        clientTimeMs: null,
        provider: null,
        observedAt: null,
        message: null,
    };
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(CLOCK_SKEW_UPDATED_EVENT, { detail: latestSample }));
    }
};
