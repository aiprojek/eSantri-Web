import { loadHtml2Canvas, loadJsPdf } from "./lazyClientLibs";

interface PdfGeneratorOptions {
    paperSize: string; // 'A4', 'F4', 'Legal', 'Letter'
    fileName: string;
    margin?: string; // 'narrow', 'normal', 'wide'
}

// Utility to get dimensions in mm
const getPageDimensions = (paperSize: string): [number, number] => {
    switch (paperSize) {
        case 'A4': return [210, 297];
        case 'F4': return [215, 330];
        case 'Legal': return [216, 356];
        case 'Letter': return [216, 279];
        default: return [210, 297];
    }
};

const getRenderablePages = (element: HTMLElement): HTMLElement[] => {
    const explicitReportPages = element.querySelectorAll('.print-portrait, .print-landscape');
    if (explicitReportPages.length > 0) {
        return Array.from(explicitReportPages) as HTMLElement[];
    }

    const wrappers = element.querySelectorAll('.printable-content-wrapper');

    if (wrappers.length > 1) {
        return Array.from(wrappers) as HTMLElement[];
    }

    if (wrappers.length === 1) {
        const wrapper = wrappers[0] as HTMLElement;
        if (
            wrapper.style.pageBreakAfter === 'always' ||
            wrapper.style.width === '21cm' ||
            wrapper.style.width === '21.5cm' ||
            wrapper.style.width === '29.7cm' ||
            wrapper.style.width === '33cm' ||
            wrapper.classList.contains('rapor-fit-1-page') ||
            wrapper.classList.contains('rapor-exact-page')
        ) {
            return [wrapper];
        }
        return Array.from(wrapper.children) as HTMLElement[];
    }

    return [element];
};

const renderPageCanvas = async (page: HTMLElement) => {
    const html2canvas = await loadHtml2Canvas();
    return html2canvas(page, {
        scale: 3,
        useCORS: true,
        allowTaint: true,
        logging: false,
        backgroundColor: '#ffffff',
        width: page.offsetWidth || 794,
        height: page.offsetHeight || 1123,
        windowWidth: 1400,
        windowHeight: 2200,
        onclone: (clonedDoc) => {
            clonedDoc
                .querySelectorAll('[data-html2canvas-ignore], [data-rapor-measure-only="true"]')
                .forEach((el) => el.remove());

            const reportPages = clonedDoc.querySelectorAll('.printable-content-wrapper > div');
            reportPages.forEach((p) => {
                p.classList.remove('shadow-lg');
                const htmlEl = p as HTMLElement;
                htmlEl.style.boxShadow = 'none';
                htmlEl.style.filter = 'none';
                htmlEl.style.backdropFilter = 'none';
            });
        }
    });
};

const isCalendarElement = (elementId: string): boolean => elementId === 'calendar-print-area';

// Method 1: Visual Generator using html2canvas (Bitmap PDF)
export const generatePdf = async (elementId: string, options: PdfGeneratorOptions): Promise<void> => {
    const element = document.getElementById(elementId);
    if (!element) return;
    const [{ jsPDF }] = await Promise.all([loadJsPdf()]);
    const previewWrapper = elementId === 'preview-area'
        ? (element.querySelector('.printable-content-wrapper') as HTMLElement | null)
        : null;
    const previousTransform = previewWrapper?.style.transform;
    const previousTransition = previewWrapper?.style.transition;

    if (previewWrapper) {
        previewWrapper.style.transform = 'none';
        previewWrapper.style.transition = 'none';
    }

    try {
        const pages = getRenderablePages(element as HTMLElement);

        if (pages.length === 0) return;

        let format: [number, number] = getPageDimensions(options.paperSize);
        
        const isFirstPageLandscape =
            pages[0].classList.contains('print-landscape') ||
            pages[0].getAttribute('data-print-orientation') === 'landscape';
        const orientation = isFirstPageLandscape ? 'l' : 'p';

        const doc = new jsPDF({
            orientation: orientation,
            unit: 'mm',
            format: format,
            compress: true
        });

        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();

        const calendarMode = isCalendarElement(elementId);

        for (let i = 0; i < pages.length; i++) {
            const page = pages[i];
            if (page.style.display === 'none') continue;

            const isLandscape =
                page.classList.contains('print-landscape') ||
                page.getAttribute('data-print-orientation') === 'landscape';

            const canvas = await renderPageCanvas(page);

            if (canvas.width > 0) {
                if (calendarMode) {
                    const isVeryFirstOutputPage = i === 0;
                    if (!isVeryFirstOutputPage) {
                        doc.addPage(format, isLandscape ? 'l' : 'p');
                    }

                    const imgAspect = canvas.width / canvas.height;
                    const pageAspect = pageWidth / pageHeight;
                    let pdfImgWidth = pageWidth;
                    let pdfImgHeight = pageHeight;
                    let offsetX = 0;
                    let offsetY = 0;

                    if (imgAspect > pageAspect) {
                        pdfImgHeight = pageWidth / imgAspect;
                        offsetY = (pageHeight - pdfImgHeight) / 2;
                    } else {
                        pdfImgWidth = pageHeight * imgAspect;
                        offsetX = (pageWidth - pdfImgWidth) / 2;
                    }

                    const imgData = canvas.toDataURL('image/png');
                    try {
                        doc.addImage(imgData, 'PNG', offsetX, offsetY, pdfImgWidth, pdfImgHeight, undefined, 'FAST');
                    } catch (e) {
                        console.error("PDF addImage error:", e);
                        try {
                            doc.addImage(imgData, offsetX, offsetY, pdfImgWidth, pdfImgHeight);
                        } catch (e2) {
                            console.error("PDF addImage fallback error:", e2);
                        }
                    }
                    continue;
                }

                const pageCanvasHeightPx = Math.floor((canvas.width * pageHeight) / pageWidth);
                const totalSlices = Math.max(1, Math.ceil(canvas.height / pageCanvasHeightPx));

                for (let sliceIndex = 0; sliceIndex < totalSlices; sliceIndex++) {
                    const sourceY = sliceIndex * pageCanvasHeightPx;
                    const sliceHeightPx = Math.min(pageCanvasHeightPx, canvas.height - sourceY);
                    if (sliceHeightPx <= 0) continue;

                    const sliceCanvas = document.createElement('canvas');
                    sliceCanvas.width = canvas.width;
                    sliceCanvas.height = sliceHeightPx;
                    const sliceCtx = sliceCanvas.getContext('2d');
                    if (!sliceCtx) continue;
                    sliceCtx.drawImage(
                        canvas,
                        0,
                        sourceY,
                        canvas.width,
                        sliceHeightPx,
                        0,
                        0,
                        canvas.width,
                        sliceHeightPx
                    );

                    const isVeryFirstOutputPage = i === 0 && sliceIndex === 0;
                    if (!isVeryFirstOutputPage) {
                        doc.addPage(format, isLandscape ? 'l' : 'p');
                    }

                    const pdfImgWidth = pageWidth;
                    const pdfImgHeight = (sliceHeightPx * pageWidth) / canvas.width;
                    const imgData = sliceCanvas.toDataURL('image/png');

                    try {
                        doc.addImage(imgData, 'PNG', 0, 0, pdfImgWidth, pdfImgHeight, undefined, 'FAST');
                    } catch (e) {
                        console.error("PDF addImage error:", e);
                        try {
                            doc.addImage(imgData, 0, 0, pdfImgWidth, pdfImgHeight);
                        } catch (e2) {
                            console.error("PDF addImage fallback error:", e2);
                        }
                    }
                }
            }
        }

        doc.save(options.fileName);
    } finally {
        if (previewWrapper) {
            previewWrapper.style.transform = previousTransform || '';
            previewWrapper.style.transition = previousTransition || '';
        }
    }
};

export const printVisualPreview = async (elementId: string, paperSize: string): Promise<void> => {
    const element = document.getElementById(elementId);
    if (!element) return;
    const previewWrapper = elementId === 'preview-area'
        ? (element.querySelector('.printable-content-wrapper') as HTMLElement | null)
        : null;
    const previousTransform = previewWrapper?.style.transform;
    const previousTransition = previewWrapper?.style.transition;

    if (previewWrapper) {
        previewWrapper.style.transform = 'none';
        previewWrapper.style.transition = 'none';
    }

    try {
        const pages = getRenderablePages(element as HTMLElement).filter((page) => page.style.display !== 'none');
        if (pages.length === 0) return;

        const [pageWidthMm, pageHeightMm] = getPageDimensions(paperSize);
        const calendarMode = isCalendarElement(elementId);
        const renderedPages: Array<{ src: string; widthMm: number; heightMm: number }> = [];

        for (const page of pages) {
            const canvas = await renderPageCanvas(page);
            const isLandscape = page.classList.contains('print-landscape');
            const widthMm = isLandscape ? pageHeightMm : pageWidthMm;
            const heightMm = isLandscape ? pageWidthMm : pageHeightMm;

            if (calendarMode) {
                renderedPages.push({
                    src: canvas.toDataURL('image/png'),
                    widthMm,
                    heightMm
                });
                continue;
            }

            const pageCanvasHeightPx = Math.floor((canvas.width * heightMm) / widthMm);
            const totalSlices = Math.max(1, Math.ceil(canvas.height / pageCanvasHeightPx));

            for (let sliceIndex = 0; sliceIndex < totalSlices; sliceIndex++) {
                const sourceY = sliceIndex * pageCanvasHeightPx;
                const sliceHeightPx = Math.min(pageCanvasHeightPx, canvas.height - sourceY);
                if (sliceHeightPx <= 0) continue;

                const sliceCanvas = document.createElement('canvas');
                sliceCanvas.width = canvas.width;
                sliceCanvas.height = sliceHeightPx;
                const sliceCtx = sliceCanvas.getContext('2d');
                if (!sliceCtx) continue;
                sliceCtx.drawImage(
                    canvas,
                    0,
                    sourceY,
                    canvas.width,
                    sliceHeightPx,
                    0,
                    0,
                    canvas.width,
                    sliceHeightPx
                );

                renderedPages.push({
                    src: sliceCanvas.toDataURL('image/png'),
                    widthMm,
                    heightMm
                });
            }
        }

        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        document.body.appendChild(iframe);

        const doc = iframe.contentWindow?.document;
        if (!doc) return;

        const pagesHtml = renderedPages.map((page, index) => `
        <div class="print-page ${index < renderedPages.length - 1 ? 'page-break-after' : ''}" style="width:${page.widthMm}mm;height:${page.heightMm}mm;">
            <img src="${page.src}" alt="Preview halaman ${index + 1}" />
        </div>
    `).join('');

        doc.open();
        doc.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <style>
                @media print {
                    @page { margin: 0; }
                    body { margin: 0; }
                    .page-break-after { page-break-after: always; break-after: page; }
                }
                html, body {
                    margin: 0;
                    padding: 0;
                    background: white;
                }
                .print-page {
                    margin: 0 auto;
                    display: flex;
                    align-items: stretch;
                    justify-content: center;
                    overflow: hidden;
                }
                .print-page img {
                    width: 100%;
                    height: 100%;
                    object-fit: contain;
                    display: block;
                }
            </style>
        </head>
        <body>
            ${pagesHtml}
            <script>
                window.onload = () => {
                    setTimeout(() => {
                        window.focus();
                        window.print();
                    }, 700);
                };
            </script>
        </body>
        </html>
    `);
        doc.close();

        setTimeout(() => {
            if (document.body.contains(iframe)) {
                document.body.removeChild(iframe);
            }
        }, 60000);
    } finally {
        if (previewWrapper) {
            previewWrapper.style.transform = previousTransform || '';
            previewWrapper.style.transition = previousTransition || '';
        }
    }
};

// Method 2: Native Browser Print (Vector PDF)
// This creates a temporary iframe, copies content + styles, and triggers the browser's print dialog.
// This allows the user to "Save as PDF" with 100% perfect rendering (Vector text, sharp images).
interface PrintToPdfNativeOptions {
    paperSize?: string;
    orientation?: 'portrait' | 'landscape';
    margin?: { top: number; right: number; bottom: number; left: number };
}
export const printToPdfNative = (elementId: string, fileName: string, options?: PrintToPdfNativeOptions) => {
    const element = document.getElementById(elementId);
    if (!element) return;

    const paperSize = options?.paperSize || 'A4';
    const orientation = options?.orientation || 'portrait';
    const margin = options?.margin;

    // Clone node first to strip offscreen measurement containers and reset preview zoom transform cleanly
    const clonedElement = element.cloneNode(true) as HTMLElement;
    clonedElement.style.transform = 'none';
    clonedElement.style.transition = 'none';
    clonedElement.style.filter = 'none';
    clonedElement.style.backdropFilter = 'none';
    clonedElement
        .querySelectorAll('[data-rapor-measure-only="true"]')
        .forEach((node) => node.remove());

    const raporPages = Array.from(clonedElement.querySelectorAll<HTMLElement>('.rapor-exact-page, .psb-exact-page'));
    const hasPortraitRapor = raporPages.some(
        (p) => (p.getAttribute('data-print-orientation') || 'portrait') !== 'landscape'
    );
    const hasLandscapeRapor = raporPages.some(
        (p) => p.getAttribute('data-print-orientation') === 'landscape' || p.classList.contains('print-landscape')
    );
    const hasMixedRaporOrientations = hasPortraitRapor && hasLandscapeRapor;

    // Normalize page-break markers across all discrete Rapor / PSB exact pages in DOM order
    if (raporPages.length > 0) {
        raporPages.forEach((pageEl, idx) => {
            const isLast = idx === raporPages.length - 1;
            const curOrient = pageEl.getAttribute('data-print-orientation') || (pageEl.classList.contains('print-landscape') ? 'landscape' : 'portrait');
            pageEl.setAttribute('data-print-orientation', curOrient);

            if (isLast) {
                pageEl.classList.remove('page-break-after');
                pageEl.style.pageBreakAfter = 'auto';
                pageEl.style.breakAfter = 'auto';
            } else {
                const nextEl = raporPages[idx + 1];
                const nextOrient = nextEl.getAttribute('data-print-orientation') || (nextEl.classList.contains('print-landscape') ? 'landscape' : 'portrait');
                // When switching named @page orientations, CSS page-name change already triggers a page break;
                // omitting break-after avoids a duplicate blank page in Chromium.
                if (hasMixedRaporOrientations && curOrient !== nextOrient) {
                    pageEl.classList.remove('page-break-after');
                    pageEl.style.pageBreakAfter = 'auto';
                    pageEl.style.breakAfter = 'auto';
                } else {
                    pageEl.classList.add('page-break-after');
                    pageEl.style.pageBreakAfter = 'always';
                    pageEl.style.breakAfter = 'page';
                }
            }
        });
    }

    // Detect orientation from the preview content
    let actualOrientation: 'portrait' | 'landscape';
    if (raporPages.length > 0) {
        if (hasLandscapeRapor && !hasPortraitRapor) {
            actualOrientation = 'landscape';
        } else if (hasPortraitRapor && !hasLandscapeRapor) {
            actualOrientation = 'portrait';
        } else {
            actualOrientation = orientation === 'landscape' ? 'landscape' : 'portrait';
        }
    } else {
        const isLandscape =
            clonedElement.querySelector('.print-landscape, [data-print-orientation="landscape"]') !== null ||
            orientation === 'landscape' ||
            clonedElement.classList.contains('print-landscape') ||
            clonedElement.getAttribute('data-print-orientation') === 'landscape';
        actualOrientation = isLandscape ? 'landscape' : 'portrait';
    }

    const isJadwalPrint = elementId === 'jadwal-print-area';
    const isCalendarPrint = elementId === 'calendar-print-area';
    const isPerpusPrint = ['preview-kartu', 'preview-slip', 'preview-label'].includes(elementId);
    const isA6BadgePrint = elementId === 'tiket-pass-tamu-print' || paperSize === 'A6';
    const paperDimensions: Record<string, [number, number]> = {
        A4: [21, 29.7],
        A5: [14.8, 21],
        A6: [10.5, 14.8],
        F4: [21.5, 33],
        Legal: [21.6, 35.6],
        Letter: [21.59, 27.94]
    };
    const [portraitWidth, portraitHeight] = paperDimensions[paperSize] || paperDimensions.A4;
    const pageWidth = actualOrientation === 'landscape' ? portraitHeight : portraitWidth;
    const pageHeight = actualOrientation === 'landscape' ? portraitWidth : portraitHeight;
    // Subtract 0.05cm (0.5mm) from fixed page box height so OS DPI rounding never overflows the physical page slot
    const safePortraitHeight = Number((portraitHeight - 0.05).toFixed(2));
    const safeLandscapeHeight = Number((portraitWidth - 0.05).toFixed(2));
    const safeDefaultHeight = actualOrientation === 'landscape' ? safeLandscapeHeight : safePortraitHeight;

    // Keep outer wrapper id/class so print-specific selectors (e.g. #calendar-print-area) can apply correctly.
    const content = clonedElement.outerHTML;

    // Create an isolated printing iframe
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.left = '0';
    iframe.style.top = '0';
    iframe.style.width = '100vw';
    iframe.style.height = '100vh';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.zIndex = '-9999';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if(!doc) return;

    // Collect all styles from the main document (Tailwind, custom styles, etc)
    let styles = '';
    document.querySelectorAll('style, link[rel="stylesheet"]').forEach(node => {
        styles += node.outerHTML;
    });

    // Build margin string
    const marginStr = isPerpusPrint
        ? '0'
        : isA6BadgePrint
        ? '4mm 5mm'
        : margin
        ? `${margin.top}cm ${margin.right}cm ${margin.bottom}cm ${margin.left}cm`
        : '0';

    // Add specific print overrides to ensure background colors print and layout is preserved
    styles += `
    <style>
        @media print {
            html, body { 
                -webkit-print-color-adjust: exact !important; 
                print-color-adjust: exact !important; 
                background: #ffffff !important;
                background-color: #ffffff !important; 
                filter: none !important;
                -webkit-filter: none !important;
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
                text-rendering: geometricPrecision !important;
                -webkit-font-smoothing: antialiased !important;
                margin: 0 !important;
                padding: 0 !important;
            }
            @page { 
                margin: ${marginStr}; 
                size: ${paperSize === 'F4' ? `${pageWidth}cm ${pageHeight}cm` : `${paperSize} ${actualOrientation}`}; 
            }
            ${hasMixedRaporOrientations ? `
            @page rapor-portrait {
                margin: 0;
                size: ${paperSize === 'F4' ? `${portraitWidth}cm ${portraitHeight}cm` : `${paperSize} portrait`};
            }
            @page rapor-landscape {
                margin: 0;
                size: ${paperSize === 'F4' ? `${portraitHeight}cm ${portraitWidth}cm` : `${paperSize} landscape`};
            }
            ` : ''}
            *, *::before, *::after {
                box-shadow: none !important;
                -webkit-box-shadow: none !important;
                text-shadow: none !important;
                filter: none !important;
                -webkit-filter: none !important;
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
            }
            /* Force pure normal-flow block containers for all Rapor ancestors so browser pagination never drops sibling formats */
            #rapor-preview-container,
            #batch-print-container,
            #rapor-design-preview-print-area,
            .dynamic-rapor-container,
            .rapor-sheet-group,
            .rapor-page-slot,
            .rapor-batch-item {
                display: block !important;
                position: static !important;
                float: none !important;
                width: auto !important;
                max-width: none !important;
                height: auto !important;
                min-height: 0 !important;
                max-height: none !important;
                margin: 0 !important;
                padding: 0 !important;
                overflow: visible !important;
                transform: none !important;
                gap: 0 !important;
            }
            .printable-content-wrapper {
                transform: none !important;
                box-shadow: none !important;
                overflow: visible !important;
            }
            /* Hide items tagged with no-print */
            .no-print { display: none !important; }

            /* Ensure pages take full sheet and handle breaks */
            .page-break-after {
                page-break-after: always !important;
                break-after: page !important;
                margin-top: 0 !important;
                margin-bottom: 0 !important;
                box-shadow: none !important;
                border: none !important;
            }
            .page-break-after,
            .printable-content-wrapper {
                page-break-inside: auto !important;
                break-inside: auto !important;
            }
            /* Exact Paginated Rapor & PSB Sheets & Fit to 1 Page Rules */
            .printable-content-wrapper.rapor-fit-1-page,
            .rapor-fit-1-page,
            .printable-content-wrapper.rapor-exact-page,
            .rapor-exact-page,
            .psb-exact-page {
                display: block !important;
                position: relative !important;
                width: ${pageWidth}cm !important;
                height: ${safeDefaultHeight}cm !important;
                max-height: ${safeDefaultHeight}cm !important;
                min-height: 0 !important;
                margin: 0 auto !important;
                border: none !important;
                border-radius: 0 !important;
                page-break-inside: avoid !important;
                break-inside: avoid !important;
                box-sizing: border-box !important;
                overflow: hidden !important;
                background: #ffffff !important;
            }
            .printable-content-wrapper.rapor-exact-page[data-print-orientation="portrait"],
            .rapor-exact-page[data-print-orientation="portrait"],
            .psb-exact-page[data-print-orientation="portrait"] {
                width: ${portraitWidth}cm !important;
                height: ${safePortraitHeight}cm !important;
                max-height: ${safePortraitHeight}cm !important;
                ${hasMixedRaporOrientations ? 'page: rapor-portrait;' : ''}
            }
            .printable-content-wrapper.rapor-exact-page[data-print-orientation="landscape"],
            .rapor-exact-page[data-print-orientation="landscape"],
            .psb-exact-page[data-print-orientation="landscape"] {
                width: ${portraitHeight}cm !important;
                height: ${safeLandscapeHeight}cm !important;
                max-height: ${safeLandscapeHeight}cm !important;
                ${hasMixedRaporOrientations ? 'page: rapor-landscape;' : ''}
            }
            .rapor-scaled-viewport,
            .psb-scaled-viewport {
                overflow: visible !important;
                position: relative !important;
            }
            .rapor-fit-1-page.page-break-after,
            .rapor-exact-page.page-break-after,
            .psb-exact-page.page-break-after {
                page-break-after: always !important;
                break-after: page !important;
            }
            .rapor-credit-footer,
            .rapor-credit-footer * {
                color: #666666 !important;
                border-top-color: #bfbfbf !important;
                text-decoration: none !important;
            }
            .report-signature-footer {
                position: relative !important;
                left: auto !important;
                right: auto !important;
                bottom: auto !important;
                margin-top: auto !important;
                padding-top: 0.2cm !important;
                color: #666666 !important;
                border-top-color: #bfbfbf !important;
                page-break-inside: avoid !important;
                break-inside: avoid !important;
            }
            #calendar-print-area {
                width: 21cm !important;
                margin: 0 auto !important;
                padding: 0 !important;
                background: white !important;
            }
            #calendar-print-area .printable-content-wrapper {
                width: 21cm !important;
                min-height: 29.7cm !important;
                box-sizing: border-box !important;
                margin: 0 !important;
                page-break-inside: avoid !important;
                break-inside: avoid-page !important;
                page-break-after: always !important;
                break-after: page !important;
                overflow: hidden !important;
            }
            #calendar-print-area .calendar-sheet-header {
                display: block !important;
                page-break-after: avoid !important;
                break-after: avoid-page !important;
            }
            #calendar-print-area .printable-content-wrapper:last-child {
                page-break-after: auto !important;
                break-after: auto !important;
            }
            #jadwal-print-area .page-break-after,
            #jadwal-print-area .printable-content-wrapper {
                width: 100% !important;
                max-width: 29.7cm !important;
                min-height: auto !important;
                overflow: visible !important;
                box-sizing: border-box !important;
            }
            #jadwal-print-area .jadwal-sheet {
                display: flex !important;
                flex-direction: column !important;
                height: auto !important;
                overflow: visible !important;
            }
            #jadwal-print-area .jadwal-header-block {
                flex: 0 0 auto !important;
            }
            #jadwal-print-area .jadwal-table-block {
                flex: 1 1 auto !important;
                min-height: 0 !important;
                overflow: visible !important;
            }
            #preview-kartu,
            #preview-slip,
            #preview-label {
                display: block !important;
                width: auto !important;
                margin: 0 !important;
                padding: 0 !important;
                transform: none !important;
            }
            #preview-kartu .perpus-print-page,
            #preview-slip .perpus-print-page,
            #preview-label .perpus-print-page {
                margin: 0 !important;
                box-shadow: none !important;
                border-radius: 0 !important;
                box-sizing: border-box !important;
                overflow: hidden !important;
                page-break-inside: avoid !important;
                break-inside: avoid-page !important;
            }
            #preview-kartu .perpus-print-page:last-child,
            #preview-slip .perpus-print-page:last-child,
            #preview-label .perpus-print-page:last-child {
                page-break-after: auto !important;
                break-after: auto !important;
            }

            /* Visitor Badge A6 Print Styling */
            #tiket-pass-tamu-print {
                display: block !important;
                width: 100% !important;
                max-width: 95mm !important;
                margin: 0 auto !important;
                padding: 4mm !important;
                box-shadow: none !important;
                border: 1px dashed #9ca3af !important;
                border-radius: 8px !important;
                page-break-inside: avoid !important;
                break-inside: avoid !important;
            }

            /* Rekap Buku Tamu Print Styling */
            #rekap-buku-tamu-print-area {
                display: block !important;
                width: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                background: white !important;
            }

            /* Label Pintu Kamar Asrama Print Styling */
            #label-pintu-kamar-print-area {
                display: block !important;
                width: 100% !important;
                max-width: 21cm !important;
                margin: 0 auto !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                background: white !important;
            }

            /* BK Surat Print Styling */
            #bk-surat-printable-sheet {
                display: block !important;
                width: 100% !important;
                max-width: 21cm !important;
                margin: 0 auto !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                background: white !important;
            }

            /* PSB Print Form (F-PSB) & Exam Card Print Styling (Single & Bulk) */
            #psb-print-form {
                display: block !important;
                width: 100% !important;
                max-width: 100% !important;
                height: auto !important;
                min-height: 0 !important;
                margin: 0 !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                background: white !important;
                overflow: visible !important;
            }

            .psb-print-form-sheet:not(.psb-exact-page-inner) {
                display: block !important;
                width: 100% !important;
                max-width: 100% !important;
                height: auto !important;
                min-height: 0 !important;
                margin: 0 !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                border-radius: 0 !important;
                background: white !important;
                box-sizing: border-box !important;
                overflow: visible !important;
            }

            .psb-print-form-sheet:not(.psb-exact-page-inner):not(:last-child) {
                page-break-after: always !important;
                break-after: page !important;
            }

            .psb-kop-logo {
                width: 64px !important;
                height: 64px !important;
                max-width: 64px !important;
                max-height: 64px !important;
                object-fit: contain !important;
                flex-shrink: 0 !important;
            }

            .psb-pasfoto-box {
                width: 90px !important;
                height: 120px !important;
                min-width: 90px !important;
                max-width: 90px !important;
                max-height: 120px !important;
                overflow: hidden !important;
                flex-shrink: 0 !important;
            }

            #psb-exam-card {
                display: block !important;
                width: 100% !important;
                max-width: 100% !important;
                height: auto !important;
                min-height: 0 !important;
                margin: 0 !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                background: white !important;
                overflow: visible !important;
            }

            .psb-exam-card-sheet:not(.psb-exact-page-inner) {
                display: block !important;
                width: 100% !important;
                max-width: ${paperSize === 'A5' ? '13.4cm' : '19cm'} !important;
                height: auto !important;
                min-height: 0 !important;
                margin: 0.6cm auto !important;
                padding: 0.7cm 0.8cm !important;
                box-shadow: none !important;
                border: 1.5px solid #1e293b !important;
                border-radius: 10px !important;
                background: white !important;
                box-sizing: border-box !important;
                page-break-inside: avoid !important;
                break-inside: avoid !important;
                overflow: visible !important;
            }

            .psb-exam-card-sheet:not(.psb-exact-page-inner):not(:last-child) {
                page-break-after: always !important;
                break-after: page !important;
            }

            /* PSB Executive Dashboard Report & Announcement Sheets */
            #psb-dashboard-report-sheet,
            #psb-announcement-sheet {
                display: block !important;
                width: 100% !important;
                max-width: 100% !important;
                height: auto !important;
                min-height: 0 !important;
                margin: 0 !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                background: white !important;
                overflow: visible !important;
            }

            .psb-announcement-sheet-page {
                display: flex !important;
                flex-direction: column !important;
                justify-content: space-between !important;
                width: 100% !important;
                min-height: 297mm !important;
                box-sizing: border-box !important;
                padding: 10mm 12mm !important;
                margin: 0 !important;
                page-break-after: always !important;
                break-after: page !important;
                background: white !important;
            }
            .psb-announcement-sheet-page:last-child {
                page-break-after: auto !important;
                break-after: auto !important;
            }

            /* PSB Offline Written Test Print Sheet */
            #psb-written-test-print-sheet,
            #psb-written-test-submission-print-sheet {
                display: block !important;
                width: 100% !important;
                max-width: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                background: white !important;
                overflow: visible !important;
            }
            .wt-sub-print-page {
                page-break-after: always !important;
                break-after: page !important;
                border-bottom: none !important;
            }
            .wt-print-question {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
            }
            .wt-print-arabic {
                font-family: 'Amiri', 'Traditional Arabic', 'Scheherazade New', serif !important;
                line-height: 1.95 !important;
            }

            /* Universal and complete shadow & filter removal for clean vector print */
            *, *::before, *::after,
            .rounded-lg, .rounded-xl, .rounded-2xl,
            .shadow-2xs, .shadow-xs, .shadow-sm, .shadow, .shadow-md, .shadow-lg, .shadow-xl, .shadow-2xl, .shadow-inner {
                box-shadow: none !important;
                -webkit-box-shadow: none !important;
                text-shadow: none !important;
                filter: none !important;
                -webkit-filter: none !important;
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
            }
            * { transition: none !important; animation: none !important; }
            .print-bw-mode,
            .print-bw-mode *,
            .print-bw-grayscale {
                filter: grayscale(100%) !important;
                -webkit-filter: grayscale(100%) !important;
            }
        }
        body { background-color: white; margin: 0; padding: 0; }
        .printable-content-wrapper { transform: none !important; margin: 0 auto; }
        ${isCalendarPrint ? '#calendar-print-area .printable-content-wrapper { width: 21cm; min-height: 29.7cm; box-sizing: border-box; }' : ''}
    </style>`;

    const safeDocTitle = String(fileName || 'Dokumen')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    doc.open();
    doc.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8" />
            <meta name="format-detection" content="telephone=no, date=no, address=no, email=no" />
            <title>${safeDocTitle}</title>
            ${styles}
        </head>
        <body>
            ${content}
            <script>
                window.printCalled = false;
                function triggerPrintOnce() {
                    if (window.printCalled) return;
                    window.printCalled = true;
                    window.focus();
                    window.print();
                }
                function waitForAllAssetsAndPrint() {
                    var imgs = Array.prototype.slice.call(document.images || []);
                    var imgPromises = imgs.map(function(img) {
                        if (img.complete) return Promise.resolve();
                        return new Promise(function(resolve) {
                            img.addEventListener('load', resolve, { once: true });
                            img.addEventListener('error', resolve, { once: true });
                        });
                    });
                    var fontPromise = (document.fonts && document.fonts.ready)
                        ? document.fonts.ready.catch(function() {})
                        : Promise.resolve();
                    Promise.all([Promise.all(imgPromises), fontPromise]).then(function() {
                        requestAnimationFrame(function() {
                            requestAnimationFrame(function() {
                                setTimeout(triggerPrintOnce, 180);
                            });
                        });
                    });
                }
                if (document.readyState === 'complete') {
                    waitForAllAssetsAndPrint();
                } else {
                    window.addEventListener('load', waitForAllAssetsAndPrint, { once: true });
                }
                // Fallback if assets take too long
                setTimeout(triggerPrintOnce, 3500);
            </script>
        </body>
        </html>
    `);
    doc.close();
    
    // Clean up iframe after a sufficient delay (allow user to interact with print dialog)
    setTimeout(() => {
        if(document.body.contains(iframe)) {
            document.body.removeChild(iframe);
        }
    }, 60000); // 1 minute cleanup timer
};
