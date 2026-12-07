/**
 * Safely triggers a browser file download from a Blob and defers object URL revocation
 * so large downloads or slower browser download managers are never cut off prematurely.
 */
export const triggerBlobDownload = (
    blob: Blob,
    filename: string,
    revokeDelayMs: number = 1500
): void => {
    const urlApi = typeof window !== 'undefined' && typeof window.URL?.createObjectURL === 'function'
        ? window.URL
        : URL;
    const url = urlApi.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';

    const parent = document.body || document.documentElement;
    parent?.appendChild(link);
    try {
        link.click();
    } finally {
        if (link.parentNode) {
            link.parentNode.removeChild(link);
        }
        const safeDelay = Number.isFinite(revokeDelayMs) && revokeDelayMs >= 0 ? revokeDelayMs : 1500;
        setTimeout(() => {
            urlApi.revokeObjectURL(url);
        }, safeDelay);
    }
};
