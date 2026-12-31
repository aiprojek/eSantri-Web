import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { Pendaftar, PondokSettings, PsbExamCardVerifikasiItem, PsbNilaiUjianScoreKey } from '../../../types';
import {
    generatePsbExamScheduleMessage,
    getPendaftarPhone,
    getPsbRegistrationNumber,
    getTodayIsoDateLocal,
    healPendaftarRecord,
    openWhatsappChat,
    resolvePendaftarGelombang,
    resolvePendaftarTahunAjaran,
} from '../utils/psbUtils';
import {
    DEFAULT_PSB_EXAM_CARD_RULES,
    DEFAULT_PSB_EXAM_CARD_RULES_TITLE,
    DEFAULT_PSB_EXAM_CARD_VERIFIKASI_ITEMS,
    DEFAULT_PSB_EXAM_CARD_VERIFIKASI_TITLE,
    DEFAULT_PSB_EXAM_WA_TEMPLATE,
    PsbExamCardColorMode,
    PsbExamCardPaperSize,
    PsbPrintScaleMode,
    formatIndonesianDateSafe,
    formatPsbExamCardFooterText,
    formatPsbExamCardTitimangsa,
    getPsbExamCardDefaults,
    normalizePsbExamCardVerifikasiItems,
    parsePsbExamCardRules,
    stripPsbWaFooter,
} from '../utils/psbExamCardUtils';
import { printToPdfNative } from '../../../utils/pdfGenerator';
import { useAppContext } from '../../../AppContext';
import { getKopContactItems, getKopIdentityLines } from '../../common/PrintHeader';
import { DateInput } from '../../common/DateInput';

interface PsbExamCardModalProps {
    isOpen: boolean;
    onClose: () => void;
    pendaftar?: Pendaftar | null;
    pendaftarList?: Pendaftar[];
    settings: PondokSettings;
}

interface PsbExamCardSheetProps {
    pendaftar: Pendaftar;
    settings: PondokSettings;
    qrCodeUrl: string;
    tanggalUjian: string;
    ruangUjian: string;
    showTataTertib: boolean;
    tataTertibTitle: string;
    rulesList: string[];
    showVerifikasi: boolean;
    verifikasiTitle: string;
    verifikasiItems: PsbExamCardVerifikasiItem[];
    titimangsaText: string;
    footerText: string;
    colorMode: PsbExamCardColorMode;
    paperSize: PsbExamCardPaperSize;
    scaleMode: PsbPrintScaleMode;
    isLastItem: boolean;
}

const PsbExamCardContent: React.FC<
    Omit<PsbExamCardSheetProps, 'paperSize' | 'scaleMode' | 'isLastItem'>
> = ({
    pendaftar,
    settings,
    qrCodeUrl,
    tanggalUjian,
    ruangUjian,
    showTataTertib,
    tataTertibTitle,
    rulesList,
    showVerifikasi,
    verifikasiTitle,
    verifikasiItems,
    titimangsaText,
    footerText,
    colorMode,
}) => {
    const isBw = colorMode === 'bw';
    const jenjang = settings.jenjang.find(j => j.id === pendaftar.jenjangId)?.nama || '-';
    const noReg = pendaftar.nomorRegistrasi || getPsbRegistrationNumber(pendaftar, jenjang);
    const waveNum = resolvePendaftarGelombang(pendaftar, settings.psbConfig?.activeGelombang || 1);
    const taLabel = resolvePendaftarTahunAjaran(pendaftar) || settings.psbConfig?.tahunAjaranAktif || String(new Date().getFullYear());
    const waliPhone = getPendaftarPhone(pendaftar);
    const kopIdentityItems = getKopIdentityLines(settings);
    const kopContactItems = getKopContactItems(settings);

    return (
        <>
            {/* Kop Pesantren */}
            <div className="border-b-2 border-double border-gray-800 pb-3 mb-4 flex items-center gap-3">
                {settings.logoYayasanUrl || settings.logoPonpesUrl ? (
                    <img
                        src={settings.logoYayasanUrl || settings.logoPonpesUrl}
                        alt="Logo"
                        width={64}
                        height={64}
                        className={`psb-kop-logo w-16 h-16 object-contain shrink-0 ${isBw ? 'grayscale print-bw-grayscale' : ''}`}
                        referrerPolicy="no-referrer"
                    />
                ) : (
                    <div
                        className={`psb-kop-logo w-16 h-16 rounded-full ${isBw ? 'bg-gray-800' : 'bg-teal-800'} text-white flex items-center justify-center text-2xl font-black shrink-0`}
                        style={{ width: '64px', height: '64px' }}
                    >
                        <i className="bi bi-building"></i>
                    </div>
                )}
                <div className="flex-grow text-center">
                    {settings.namaYayasan && (
                        <p className="text-[10px] font-bold uppercase tracking-wider text-gray-600 leading-tight">
                            {settings.namaYayasan}
                        </p>
                    )}
                    <h2 className="text-lg font-black tracking-tight text-gray-900 uppercase leading-tight">
                        {settings.namaPonpes || 'PONDOK PESANTREN'}
                    </h2>
                    {kopIdentityItems.length > 0 && (
                        <p className="text-[10px] font-semibold text-gray-600 mt-0.5">
                            {kopIdentityItems.join(' | ')}
                        </p>
                    )}
                    <p className="text-xs text-gray-600 leading-tight mt-0.5">
                        {settings.alamat || 'Alamat Pesantren Belum Diatur'}
                    </p>
                    {kopContactItems.length > 0 && (
                        <p className="text-[11px] text-gray-500 mt-0.5">
                            {kopContactItems.join(' | ')}
                        </p>
                    )}
                </div>
                {settings.logoYayasanUrl && settings.logoPonpesUrl && (
                    <img
                        src={settings.logoPonpesUrl}
                        alt="Logo Ponpes"
                        width={64}
                        height={64}
                        className={`psb-kop-logo w-16 h-16 object-contain shrink-0 ${isBw ? 'grayscale print-bw-grayscale' : ''}`}
                        referrerPolicy="no-referrer"
                    />
                )}
            </div>

            {/* Judul Kartu */}
            <div className="text-center mb-4">
                <div
                    className={`inline-block border px-4 py-1 rounded-full ${
                        isBw ? 'bg-gray-100 border-gray-400' : 'bg-teal-50 border-teal-200'
                    }`}
                >
                    <h3 className={`text-xs sm:text-sm font-black uppercase tracking-wide ${isBw ? 'text-gray-950' : 'text-teal-900'}`}>
                        KARTU TANDA PESERTA UJIAN SELEKSI MASUK
                    </h3>
                </div>
                <p className="text-[11px] text-gray-600 mt-1">
                    Penerimaan Santri Baru (PSB) Tahun Ajaran {taLabel} • Gelombang {waveNum}
                </p>
            </div>

            {/* Body Kartu: Data Calon Santri & QR */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 p-3.5 bg-slate-50 rounded-xl border border-gray-200 mb-4">
                {/* QR & Photo Box */}
                <div className="sm:col-span-1 flex flex-col items-center justify-center gap-2 bg-white p-2.5 rounded-lg border border-gray-200">
                    {qrCodeUrl ? (
                        <img
                            src={qrCodeUrl}
                            alt="QR Code Registrasi"
                            width={96}
                            height={96}
                            className={`w-24 h-24 object-contain rounded ${isBw ? 'grayscale print-bw-grayscale' : ''}`}
                            style={{
                                width: '96px',
                                height: '96px',
                                maxWidth: '96px',
                                maxHeight: '96px',
                                objectFit: 'contain',
                            }}
                        />
                    ) : (
                        <div className="w-24 h-24 bg-gray-100 flex items-center justify-center text-gray-400 text-xs text-center p-1">
                            QR Code
                        </div>
                    )}
                    <span
                        className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                            isBw
                                ? 'text-gray-900 bg-gray-100 border-gray-300'
                                : 'text-teal-800 bg-teal-50 border-teal-200'
                        }`}
                    >
                        {noReg}
                    </span>
                </div>

                {/* Data Santri Details */}
                <div className="sm:col-span-3 space-y-1.5 text-xs text-gray-700">
                    <div className="grid grid-cols-3 gap-1">
                        <span className="font-semibold text-gray-500">Nama Lengkap</span>
                        <span className="col-span-2 font-bold text-gray-900 text-sm">{pendaftar.namaLengkap}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                        <span className="font-semibold text-gray-500">No. Registrasi</span>
                        <span className={`col-span-2 font-mono font-bold ${isBw ? 'text-gray-950' : 'text-teal-900'}`}>{noReg}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                        <span className="font-semibold text-gray-500">NISN / NIK</span>
                        <span className="col-span-2 font-mono">{pendaftar.nisn || pendaftar.nik || '-'}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                        <span className="font-semibold text-gray-500">Jenjang / Jalur</span>
                        <span className="col-span-2 font-medium">
                            <span
                                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold mr-1.5 ${
                                    isBw ? 'bg-gray-200 text-gray-900' : 'bg-blue-100 text-blue-800'
                                }`}
                            >
                                {jenjang}
                            </span>
                            {pendaftar.jalurPendaftaran || 'Reguler'} • Gel. {waveNum}
                        </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                        <span className="font-semibold text-gray-500">Jenis Kelamin</span>
                        <span className="col-span-2">{pendaftar.jenisKelamin}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                        <span className="font-semibold text-gray-500">Asal Sekolah</span>
                        <span className="col-span-2">{pendaftar.asalSekolah || pendaftar.sekolahAsal || '-'}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                        <span className="font-semibold text-gray-500">Wali / No. HP</span>
                        <span className="col-span-2">
                            {pendaftar.namaWali || pendaftar.namaAyah || '-'} ({waliPhone || '-'})
                        </span>
                    </div>
                </div>
            </div>

            {/* Jadwal & Lokasi Ujian */}
            <div
                className={`p-3 rounded-xl border mb-4 text-xs ${
                    isBw ? 'bg-gray-50 border-gray-300' : 'bg-teal-50/60 border-teal-200'
                }`}
            >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                        <span className={`font-bold block ${isBw ? 'text-gray-950' : 'text-teal-900'}`}>Jadwal Ujian:</span>
                        <span className="font-medium text-gray-800">
                            {formatIndonesianDateSafe(tanggalUjian, true)}
                        </span>
                    </div>
                    <div>
                        <span className={`font-bold block ${isBw ? 'text-gray-950' : 'text-teal-900'}`}>Ruang / Lokasi:</span>
                        <span className="font-medium text-gray-800">{ruangUjian || 'Posko PSB'}</span>
                    </div>
                </div>
            </div>

            {/* Lembar Verifikasi Penilaian Posko */}
            {showVerifikasi && verifikasiItems.length > 0 && (
                <div className="mb-4">
                    <h4 className="text-xs font-bold text-gray-800 uppercase tracking-wide mb-1.5 flex items-center gap-1.5">
                        <i className={`bi bi-pencil-square ${isBw ? 'text-gray-800' : 'text-teal-700'}`}></i>{' '}
                        {verifikasiTitle || DEFAULT_PSB_EXAM_CARD_VERIFIKASI_TITLE}
                    </h4>
                    <table className="w-full text-xs border border-gray-300 rounded-lg overflow-hidden">
                        <thead className="bg-gray-100 text-gray-700 font-semibold text-[11px]">
                            <tr>
                                <th className="p-2 border border-gray-300 text-center w-8">No</th>
                                <th className="p-2 border border-gray-300 text-left">Materi Ujian</th>
                                <th className="p-2 border border-gray-300 text-center w-24">Skor (0-100)</th>
                                <th className="p-2 border border-gray-300 text-center w-36">Paraf Penguji</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 text-gray-800">
                            {verifikasiItems.map((item, idx) => {
                                const scoreValue =
                                    item.scoreKey && item.scoreKey !== 'none'
                                        ? pendaftar.nilaiUjian?.[item.scoreKey]
                                        : undefined;
                                return (
                                    <tr key={`${idx}-${item.label}`}>
                                        <td className="p-1.5 border border-gray-300 text-center">{idx + 1}</td>
                                        <td className="p-1.5 border border-gray-300">{item.label}</td>
                                        <td className="p-1.5 border border-gray-300 text-center font-bold">
                                            {scoreValue !== undefined && scoreValue !== null && String(scoreValue) !== ''
                                                ? scoreValue
                                                : '........'}
                                        </td>
                                        <td className="p-1.5 border border-gray-300 text-center text-gray-400">...................</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Catatan Tata Tertib */}
            {showTataTertib && rulesList.length > 0 && (
                <div
                    className={`p-3 border rounded-lg mb-6 text-[10px] leading-relaxed ${
                        isBw
                            ? 'bg-gray-50 border-gray-300 text-gray-900'
                            : 'bg-amber-50/70 border-amber-200/80 text-amber-900'
                    }`}
                >
                    <p className="font-bold mb-1">{tataTertibTitle || DEFAULT_PSB_EXAM_CARD_RULES_TITLE}</p>
                    <ul className="list-disc list-inside space-y-0.5">
                        {rulesList.map((rule, idx) => (
                            <li key={idx}>{rule}</li>
                        ))}
                    </ul>
                </div>
            )}

            {/* Tanda Tangan */}
            <div className="grid grid-cols-2 gap-4 text-center text-xs mt-6 pt-2">
                <div>
                    <p className="text-gray-500">&nbsp;</p>
                    <p className="text-gray-500">Calon Santri / Wali,</p>
                    <div className="h-14"></div>
                    <p className="font-bold border-t border-gray-400 inline-block px-4 pt-1">
                        {pendaftar.namaLengkap}
                    </p>
                </div>
                <div>
                    <p className="font-semibold text-gray-700">{titimangsaText}</p>
                    <p className="text-gray-500">Panitia PSB Posko,</p>
                    <div className="h-14"></div>
                    <p className="font-bold border-t border-gray-400 inline-block px-4 pt-1">
                        (.........................................)
                    </p>
                </div>
            </div>

            {/* Footer Print Info */}
            <div className="mt-5 pt-2 border-t border-dashed border-gray-400 text-[10px] text-gray-600 flex flex-wrap justify-between items-center gap-2">
                <span>{footerText}</span>
                <span className="shrink-0">Dokumen Resmi Panitia PSB</span>
            </div>
        </>
    );
};

const PsbExamCardVectorSheet: React.FC<PsbExamCardSheetProps> = ({
    pendaftar,
    settings,
    qrCodeUrl,
    tanggalUjian,
    ruangUjian,
    showTataTertib,
    tataTertibTitle,
    rulesList,
    showVerifikasi,
    verifikasiTitle,
    verifikasiItems,
    titimangsaText,
    footerText,
    colorMode,
    paperSize,
    scaleMode,
    isLastItem,
}) => {
    const measureRef = useRef<HTMLDivElement>(null);
    const [naturalHeight, setNaturalHeight] = useState<number>(0);

    const paperMetrics = useMemo(() => {
        if (paperSize === 'F4') {
            return {
                pageWidthCm: 21.5,
                safePageHeightCm: 32.95,
                availableWidthPx: 759,
                availableHeightPx: 1200,
                naturalWidthPx: 759,
            };
        }
        if (paperSize === 'A5') {
            return {
                pageWidthCm: 14.8,
                safePageHeightCm: 20.95,
                availableWidthPx: 506,
                availableHeightPx: 746,
                naturalWidthPx: 680,
            };
        }
        return {
            pageWidthCm: 21,
            safePageHeightCm: 29.65,
            availableWidthPx: 740,
            availableHeightPx: 1075,
            naturalWidthPx: 740,
        };
    }, [paperSize]);

    useLayoutEffect(() => {
        if (scaleMode !== 'fit_1_page') return;
        const el = measureRef.current;
        if (!el) return;

        const updateHeight = () => {
            const h = el.scrollHeight || el.offsetHeight;
            if (h > 0) setNaturalHeight(h);
        };

        updateHeight();
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateHeight) : null;
        if (ro) ro.observe(el);

        return () => {
            if (ro) ro.disconnect();
        };
    }, [scaleMode, paperSize, pendaftar, settings, qrCodeUrl, tanggalUjian, ruangUjian, showTataTertib, tataTertibTitle, rulesList, showVerifikasi, verifikasiTitle, verifikasiItems, titimangsaText, footerText, colorMode]);

    const fitScale = useMemo(() => {
        if (scaleMode !== 'fit_1_page') return 1;
        const widthFit = paperMetrics.availableWidthPx / paperMetrics.naturalWidthPx;
        const heightFit = naturalHeight > 0 ? (paperMetrics.availableHeightPx / naturalHeight) * 0.985 : 1;
        return Math.min(1, Math.max(0.35, Number(Math.min(widthFit, heightFit).toFixed(4))));
    }, [scaleMode, naturalHeight, paperMetrics]);

    const manualScaleFactor = useMemo(() => {
        if (['95', '90', '85', '80', '75'].includes(scaleMode)) {
            return Number(scaleMode) / 100;
        }
        return 1;
    }, [scaleMode]);

    const isBw = colorMode === 'bw';

    if (scaleMode === 'fit_1_page') {
        const isScaled = fitScale < 0.999;
        return (
            <div className="relative">
                {/* Offscreen unscaled measurement clone — stripped automatically by printToPdfNative */}
                <div
                    ref={measureRef}
                    data-rapor-measure-only="true"
                    aria-hidden="true"
                    style={{
                        position: 'fixed',
                        left: '-9999px',
                        top: 0,
                        width: `${paperMetrics.naturalWidthPx}px`,
                        visibility: 'hidden',
                        pointerEvents: 'none',
                        zIndex: -1,
                    }}
                >
                    <div className="bg-white border-2 border-dashed border-gray-400 p-6 rounded-xl text-gray-900">
                        <PsbExamCardContent
                            pendaftar={pendaftar}
                            settings={settings}
                            qrCodeUrl={qrCodeUrl}
                            tanggalUjian={tanggalUjian}
                            ruangUjian={ruangUjian}
                            showTataTertib={showTataTertib}
                            tataTertibTitle={tataTertibTitle}
                            rulesList={rulesList}
                            showVerifikasi={showVerifikasi}
                            verifikasiTitle={verifikasiTitle}
                            verifikasiItems={verifikasiItems}
                            titimangsaText={titimangsaText}
                            footerText={footerText}
                            colorMode={colorMode}
                        />
                    </div>
                </div>

                {/* Exact physical vector page box */}
                <div
                    data-print-orientation="portrait"
                    className={`psb-exact-page bg-white border border-slate-300 rounded-xl shadow-md mx-auto box-border ${
                        isBw ? 'print-bw-mode' : ''
                    } ${!isLastItem ? 'page-break-after' : ''}`}
                    style={{
                        width: `${paperMetrics.pageWidthCm}cm`,
                        height: `${paperMetrics.safePageHeightCm}cm`,
                        maxHeight: `${paperMetrics.safePageHeightCm}cm`,
                        padding: '0.6cm 0.7cm',
                        position: 'relative',
                        overflow: 'hidden',
                        ...(isBw ? { filter: 'grayscale(100%)' } : {}),
                    }}
                >
                    <div
                        className="psb-scaled-viewport"
                        style={{
                            width: `${Math.round(paperMetrics.naturalWidthPx * fitScale)}px`,
                            height: '100%',
                            margin: '0 auto',
                            position: 'relative',
                        }}
                    >
                        <div
                            className={`psb-exam-card-sheet psb-exact-page-inner bg-white border-2 border-dashed border-gray-400 p-6 rounded-xl text-gray-900 print:border-solid print:border-black ${
                                isBw ? 'print-bw-mode' : ''
                            }`}
                            style={{
                                width: `${paperMetrics.naturalWidthPx}px`,
                                position: isScaled ? 'absolute' : 'relative',
                                top: isScaled ? 0 : undefined,
                                left: isScaled ? 0 : undefined,
                                transform: isScaled ? `scale(${fitScale})` : undefined,
                                transformOrigin: 'top left',
                            }}
                        >
                            <PsbExamCardContent
                                pendaftar={pendaftar}
                                settings={settings}
                                qrCodeUrl={qrCodeUrl}
                                tanggalUjian={tanggalUjian}
                                ruangUjian={ruangUjian}
                                showTataTertib={showTataTertib}
                                tataTertibTitle={tataTertibTitle}
                                rulesList={rulesList}
                                showVerifikasi={showVerifikasi}
                                verifikasiTitle={verifikasiTitle}
                                verifikasiItems={verifikasiItems}
                                titimangsaText={titimangsaText}
                                footerText={footerText}
                                colorMode={colorMode}
                            />
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    const manualMaxWidth = paperSize === 'A5' ? '13.4cm' : paperSize === 'F4' ? '20.1cm' : '19.6cm';

    return (
        <div
            className={`psb-exam-card-sheet bg-white border-2 border-dashed border-gray-400 p-6 sm:p-8 rounded-xl shadow-md w-full h-fit mx-auto text-gray-900 print:shadow-none print:border-solid print:border-black print:m-0 print:p-6 ${
                isBw ? 'print-bw-mode' : ''
            }`}
            style={{
                maxWidth: manualMaxWidth,
                ...(manualScaleFactor < 1 ? ({ zoom: manualScaleFactor } as React.CSSProperties) : {}),
                ...(isBw ? { filter: 'grayscale(100%)' } : {}),
            }}
        >
            <PsbExamCardContent
                pendaftar={pendaftar}
                settings={settings}
                qrCodeUrl={qrCodeUrl}
                tanggalUjian={tanggalUjian}
                ruangUjian={ruangUjian}
                showTataTertib={showTataTertib}
                tataTertibTitle={tataTertibTitle}
                rulesList={rulesList}
                showVerifikasi={showVerifikasi}
                verifikasiTitle={verifikasiTitle}
                verifikasiItems={verifikasiItems}
                titimangsaText={titimangsaText}
                footerText={footerText}
                colorMode={colorMode}
            />
        </div>
    );
};

export const PsbExamCardModal: React.FC<PsbExamCardModalProps> = ({
    isOpen,
    onClose,
    pendaftar: rawPendaftar,
    pendaftarList: rawPendaftarList,
    settings,
}) => {
    const { showToast, onUpdateSettings } = useAppContext();
    const defaults = useMemo(() => getPsbExamCardDefaults(settings), [settings]);

    const [qrCodeMap, setQrCodeMap] = useState<Record<number, string>>({});
    const [paperSize, setPaperSize] = useState<PsbExamCardPaperSize>(defaults.paperSize);
    const [scaleMode, setScaleMode] = useState<PsbPrintScaleMode>(defaults.scaleMode);
    const [tanggalUjian, setTanggalUjian] = useState<string>(defaults.tanggalUjian);
    const [ruangUjian, setRuangUjian] = useState<string>(defaults.ruangUjian);
    const [catatan] = useState<string>('Harap hadir 15 menit sebelum waktu ujian');
    const [colorMode, setColorMode] = useState<PsbExamCardColorMode>(defaults.colorMode);
    const [tempatKartu, setTempatKartu] = useState<string>(defaults.tempat);
    const [tanggalKartu, setTanggalKartu] = useState<string>(defaults.tanggal);
    const [showTataTertib, setShowTataTertib] = useState<boolean>(defaults.showTataTertib);
    const [tataTertibTitle, setTataTertibTitle] = useState<string>(defaults.tataTertibTitle);
    const [tataTertib, setTataTertib] = useState<string>(defaults.tataTertib);
    const [showVerifikasi, setShowVerifikasi] = useState<boolean>(defaults.showVerifikasi);
    const [verifikasiTitle, setVerifikasiTitle] = useState<string>(defaults.verifikasiTitle);
    const [verifikasiItems, setVerifikasiItems] = useState<PsbExamCardVerifikasiItem[]>(defaults.verifikasiItems);
    const [waTemplate, setWaTemplate] = useState<string>(defaults.waTemplate);
    const [activeEditorPanel, setActiveEditorPanel] = useState<'none' | 'rules' | 'verifikasi' | 'wa'>('none');
    const [isSavingDefault, setIsSavingDefault] = useState<boolean>(false);
    const [printTimestamp, setPrintTimestamp] = useState<Date>(() => new Date());
    const printAreaRef = useRef<HTMLDivElement>(null);

    const items = useMemo(
        () =>
            (rawPendaftarList && rawPendaftarList.length > 0
                ? rawPendaftarList
                : rawPendaftar
                    ? [rawPendaftar]
                    : []
            ).map(p => healPendaftarRecord(p, settings)),
        [rawPendaftar, rawPendaftarList, settings]
    );

    const rulesList = useMemo(() => parsePsbExamCardRules(tataTertib), [tataTertib]);
    const activeVerifikasiItems = useMemo(
        () => verifikasiItems.filter(item => item.label.trim().length > 0),
        [verifikasiItems]
    );

    const wasOpenRef = useRef(false);

    useEffect(() => {
        if (!isOpen) {
            wasOpenRef.current = false;
            return;
        }
        if (wasOpenRef.current) return;
        wasOpenRef.current = true;
        setPaperSize(defaults.paperSize);
        setScaleMode(defaults.scaleMode);
        setColorMode(defaults.colorMode);
        setTempatKartu(defaults.tempat);
        setTanggalKartu(defaults.tanggal);
        setShowTataTertib(defaults.showTataTertib);
        setTataTertibTitle(defaults.tataTertibTitle);
        setTataTertib(defaults.tataTertib);
        setShowVerifikasi(defaults.showVerifikasi);
        setVerifikasiTitle(defaults.verifikasiTitle);
        setVerifikasiItems(defaults.verifikasiItems.map(item => ({ ...item })));
        setWaTemplate(defaults.waTemplate);
        const first = items[0];
        setTanggalUjian(
            !defaults.hasSavedTanggalUjian && first?.nilaiUjian?.tanggalUjian
                ? first.nilaiUjian.tanggalUjian.split('T')[0]
                : defaults.tanggalUjian
        );
        setRuangUjian(
            !defaults.hasSavedRuangUjian && first?.nilaiUjian?.ruangUjian
                ? first.nilaiUjian.ruangUjian
                : defaults.ruangUjian
        );
        setPrintTimestamp(new Date());
    }, [isOpen, defaults, items]);

    useEffect(() => {
        if (isOpen) {
            document.body.classList.add('modal-print-open');
            return () => {
                document.body.classList.remove('modal-print-open');
            };
        }
    }, [isOpen]);

    const qrPayloads = useMemo(() => {
        if (items.length === 0) return [];
        const activeWave = settings.psbConfig?.activeGelombang || 1;
        const activeTa = settings.psbConfig?.tahunAjaranAktif || '';
        return items.map(p => {
            const jenjang = settings.jenjang.find(j => j.id === p.jenjangId)?.nama || '-';
            const noReg = p.nomorRegistrasi || getPsbRegistrationNumber(p, jenjang);
            return {
                id: p.id,
                payload: JSON.stringify({
                    noReg,
                    nama: p.namaLengkap,
                    jenjang,
                    jalur: p.jalurPendaftaran || 'Reguler',
                    gelombang: resolvePendaftarGelombang(p, activeWave),
                    tahunAjaran: resolvePendaftarTahunAjaran(p) || activeTa,
                    ponpes: settings.namaPonpes,
                }),
            };
        });
    }, [items, settings.jenjang, settings.namaPonpes, settings.psbConfig?.activeGelombang, settings.psbConfig?.tahunAjaranAktif]);

    const qrPayloadsKey = useMemo(
        () => qrPayloads.map(entry => `${entry.id}:${entry.payload}`).join('|'),
        [qrPayloads]
    );

    useEffect(() => {
        if (!isOpen || qrPayloads.length === 0) return;

        let cancelled = false;
        const generateAllQrCodes = async () => {
            const newMap: Record<number, string> = {};
            for (const entry of qrPayloads) {
                try {
                    const url = await QRCode.toDataURL(entry.payload, { width: 140, margin: 1 });
                    newMap[entry.id] = url;
                } catch (err) {
                    console.error('Failed to generate QR code', err);
                }
            }
            if (!cancelled) {
                setQrCodeMap(newMap);
            }
        };

        generateAllQrCodes();

        return () => {
            cancelled = true;
        };
    }, [isOpen, qrPayloadsKey]);

    if (!isOpen || items.length === 0) return null;

    const isBulk = items.length > 1;
    const firstPendaftar = items[0];
    const firstJenjang = settings.jenjang.find(j => j.id === firstPendaftar.jenjangId)?.nama || '-';
    const firstNoReg = firstPendaftar.nomorRegistrasi || getPsbRegistrationNumber(firstPendaftar, firstJenjang);
    const footerText = formatPsbExamCardFooterText(printTimestamp);
    const titimangsaText = formatPsbExamCardTitimangsa(tempatKartu, tanggalKartu);

    const handleSaveDefaults = async (toastMsg?: string) => {
        setIsSavingDefault(true);
        try {
            const normalizedVerifikasi = normalizePsbExamCardVerifikasiItems(activeVerifikasiItems);
            await onUpdateSettings({
                ...settings,
                psbConfig: {
                    ...settings.psbConfig,
                    examCardPaperSizeDefault: paperSize,
                    examCardScaleModeDefault: scaleMode,
                    examCardTempatDefault: tempatKartu.trim(),
                    examCardTanggalDefault: tanggalKartu,
                    examCardColorModeDefault: colorMode,
                    examCardShowTataTertibDefault: showTataTertib,
                    examCardTataTertibTitleDefault: tataTertibTitle.trim() || DEFAULT_PSB_EXAM_CARD_RULES_TITLE,
                    examCardTataTertibDefault: tataTertib.trim() || DEFAULT_PSB_EXAM_CARD_RULES,
                    examCardShowVerifikasiDefault: showVerifikasi,
                    examCardVerifikasiTitleDefault: verifikasiTitle.trim() || DEFAULT_PSB_EXAM_CARD_VERIFIKASI_TITLE,
                    examCardVerifikasiItemsDefault: normalizedVerifikasi,
                    examCardWaTemplateDefault: stripPsbWaFooter(waTemplate) || DEFAULT_PSB_EXAM_WA_TEMPLATE,
                    examCardTanggalUjianDefault: tanggalUjian,
                    examCardRuangUjianDefault: ruangUjian.trim(),
                },
            });
            showToast(
                toastMsg || 'Pengaturan kartu ujian, tata tertib, lembar verifikasi & nilai, dan template pesan WA disimpan sebagai default.',
                'success'
            );
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan pengaturan default kartu ujian PSB.', 'error');
        } finally {
            setIsSavingDefault(false);
        }
    };

    const handlePrint = () => {
        setPrintTimestamp(new Date());
        const printOptions = {
            paperSize,
            orientation: 'portrait' as const,
            margin:
                scaleMode === 'fit_1_page'
                    ? undefined
                    : { top: 0.6, right: 0.7, bottom: 0.6, left: 0.7 },
        };

        if (isBulk) {
            printToPdfNative(
                'psb-exam-card',
                `Kartu_Ujian_PSB_Massal_${items.length}_Peserta_${getTodayIsoDateLocal()}`,
                printOptions
            );
        } else {
            const cleanName = (firstPendaftar.namaLengkap || 'Santri').replace(/[^a-zA-Z0-9_-]/g, '_');
            printToPdfNative('psb-exam-card', `Kartu_Ujian_PSB_${firstNoReg}_${cleanName}`, printOptions);
        }
    };

    const buildExamWaMessageFor = (pendaftar: Pendaftar) =>
        generatePsbExamScheduleMessage(pendaftar, settings, {
            tanggalUjian,
            ruangUjian,
            catatan,
            customTemplate: stripPsbWaFooter(waTemplate) || DEFAULT_PSB_EXAM_WA_TEMPLATE,
            materiItems: activeVerifikasiItems,
            rulesList,
        });

    const handleSendWa = (pendaftar: Pendaftar) => {
        const phone = getPendaftarPhone(pendaftar);
        const msg = buildExamWaMessageFor(pendaftar);
        const ok = openWhatsappChat(phone, msg);
        if (!ok) {
            showToast('Nomor telepon/WhatsApp wali belum diisi atau tidak valid. Silakan lengkapi di Edit Pendaftar.', 'error');
        }
    };

    const togglePanel = (panel: 'rules' | 'verifikasi' | 'wa') => {
        setActiveEditorPanel(prev => (prev === panel ? 'none' : panel));
    };

    const EXAM_WA_PLACEHOLDERS = [
        '{noReg}',
        '{namaLengkap}',
        '{jenjang}',
        '{jalur}',
        '{tanggalUjian}',
        '{ruangUjian}',
        '{namaWali}',
        '{materiUjian}',
        '{tataTertib}',
        '{tahunAjaran}',
        '{namaPonpes}',
    ];

    return createPortal(
        <div className="print-modal-target fixed inset-0 bg-black/60 z-[80] flex justify-center items-center p-2 sm:p-4 overflow-y-auto">
            <div className="print-modal-card bg-white rounded-2xl shadow-2xl w-full max-w-5xl flex flex-col max-h-[94vh] overflow-hidden my-auto border border-gray-200">
                {/* Modal Header */}
                <div className="p-4 border-b flex justify-between items-center bg-teal-800 text-white no-print">
                    <div className="flex items-center gap-2.5">
                        <i className="bi bi-card-heading text-2xl text-teal-200"></i>
                        <div>
                            <h3 className="text-base sm:text-lg font-bold">
                                {isBulk
                                    ? `Cetak Massal Kartu Ujian Seleksi PSB — ${items.length} Peserta`
                                    : 'Kartu Tanda Peserta Ujian Seleksi PSB'}
                            </h3>
                            <p className="text-xs text-teal-100">
                                {isBulk
                                    ? `Setiap kartu peserta ujian otomatis terpisah per halaman ${paperSize} saat dicetak`
                                    : `Siap dicetak pada kertas ${paperSize} sebagai kartu fisik / pass ujian calon santri`}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-teal-200 hover:text-white hover:bg-teal-700/50 transition-colors"
                        title="Tutup Modal"
                    >
                        <i className="bi bi-x-lg text-lg"></i>
                    </button>
                </div>

                {/* Control Bar (No Print) */}
                <div className="p-3 bg-teal-50/70 border-b border-teal-100/80 no-print flex flex-col gap-2 text-xs">
                    {/* Baris 1: 1 Baris Rapi — Kertas, Zoom, Tgl Ujian, Ruang Tes, Warna/BW & Set Default */}
                    <div className="flex items-center justify-between gap-2 flex-nowrap overflow-x-auto pb-0.5">
                        <div className="flex items-center gap-1.5 shrink-0">
                            {isBulk && (
                                <span className="bg-purple-700 text-white px-2 py-0.5 rounded-full font-bold text-[11px] shrink-0 whitespace-nowrap">
                                    {items.length} Peserta
                                </span>
                            )}
                            {/* Ukuran Kertas & Skala Vektor */}
                            <div className="flex items-center gap-1 bg-white border border-teal-200 rounded-lg px-2 py-1 shadow-2xs shrink-0">
                                <i className="bi bi-file-earmark-medical text-teal-700"></i>
                                <select
                                    value={paperSize}
                                    onChange={e => setPaperSize(e.target.value as PsbExamCardPaperSize)}
                                    className="font-bold text-xs text-slate-800 bg-transparent outline-none cursor-pointer"
                                    title="Ukuran Kertas Cetak Kartu Ujian"
                                >
                                    <option value="A4">Kertas A4</option>
                                    <option value="F4">Kertas F4</option>
                                    <option value="A5">Kertas A5</option>
                                </select>
                                <span className="text-slate-300">|</span>
                                <i className="bi bi-aspect-ratio text-indigo-600"></i>
                                <select
                                    value={scaleMode}
                                    onChange={e => setScaleMode(e.target.value as PsbPrintScaleMode)}
                                    className="font-bold text-xs text-indigo-950 bg-transparent outline-none cursor-pointer"
                                    title="Mode Skala / Zoom Vektor Cetak"
                                >
                                    <option value="fit_1_page">Fit 1 Hal.</option>
                                    <option value="auto">100%</option>
                                    <option value="95">95%</option>
                                    <option value="90">90%</option>
                                    <option value="85">85%</option>
                                    <option value="80">80%</option>
                                    <option value="75">75%</option>
                                </select>
                            </div>

                            <label className="flex items-center gap-1 bg-white border border-teal-200 rounded-lg px-2 py-1 shadow-2xs shrink-0 whitespace-nowrap">
                                <i className="bi bi-calendar-check text-teal-700"></i>
                                <span className="font-semibold text-slate-600">Tgl Ujian:</span>
                                <DateInput
                                    value={tanggalUjian}
                                    onChange={(e) => setTanggalUjian(e.target.value)}
                                    className="font-semibold text-slate-900 bg-transparent outline-none w-[104px] text-[11px]"
                                />
                            </label>

                            <label className="flex items-center gap-1 bg-white border border-teal-200 rounded-lg px-2 py-1 shadow-2xs shrink-0 whitespace-nowrap">
                                <i className="bi bi-door-open-fill text-teal-700"></i>
                                <span className="font-semibold text-slate-600">Ruang:</span>
                                <input
                                    type="text"
                                    value={ruangUjian}
                                    onChange={(e) => setRuangUjian(e.target.value)}
                                    className="font-semibold text-slate-900 bg-transparent outline-none w-24 sm:w-28"
                                    placeholder="Ruang Seleksi"
                                />
                            </label>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                            <div className="flex items-center bg-white border border-teal-200 rounded-lg p-0.5 shadow-2xs shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setColorMode('color')}
                                    className={`px-2 py-1 rounded-md font-semibold flex items-center gap-1 transition-colors whitespace-nowrap ${
                                        colorMode === 'color'
                                            ? 'bg-teal-700 text-white'
                                            : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                >
                                    <i className="bi bi-palette-fill"></i>
                                    Warna
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setColorMode('bw')}
                                    className={`px-2 py-1 rounded-md font-semibold flex items-center gap-1 transition-colors whitespace-nowrap ${
                                        colorMode === 'bw'
                                            ? 'bg-slate-900 text-white'
                                            : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                >
                                    <i className="bi bi-circle-half"></i>
                                    B&amp;W
                                </button>
                            </div>

                            <button
                                type="button"
                                onClick={() => void handleSaveDefaults()}
                                disabled={isSavingDefault}
                                className="px-2.5 py-1 bg-white hover:bg-teal-100 text-teal-900 border border-teal-300 rounded-lg font-bold flex items-center gap-1.5 transition-colors shadow-2xs disabled:opacity-50 whitespace-nowrap shrink-0"
                                title="Simpan semua pengaturan kartu ujian, tata tertib, lembar verifikasi & nilai, dan template pesan WA sebagai default"
                            >
                                <i className={`bi ${isSavingDefault ? 'bi-arrow-repeat animate-spin' : 'bi-bookmark-check-fill'}`}></i>
                                Set sebagai Default
                            </button>
                        </div>
                    </div>

                    {/* Baris 2: 1 Baris Rapi — Tempat TTD, Tgl TTD, Edit Verifikasi & Nilai, Edit Tata Tertib & Edit Pesan WA */}
                    <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto pt-2 pb-0.5 border-t border-teal-200/70">
                        <label className="flex items-center gap-1 bg-white border border-teal-200 rounded-lg px-2 py-1 shadow-2xs shrink-0 whitespace-nowrap">
                            <i className="bi bi-geo-alt-fill text-teal-700"></i>
                            <span className="font-semibold text-slate-600">Tempat TTD:</span>
                            <input
                                type="text"
                                value={tempatKartu}
                                onChange={(e) => setTempatKartu(e.target.value)}
                                placeholder="Contoh: Banyumas"
                                className="font-semibold text-slate-900 bg-transparent outline-none w-24 sm:w-28"
                            />
                        </label>

                        <label className="flex items-center gap-1 bg-white border border-teal-200 rounded-lg px-2 py-1 shadow-2xs shrink-0 whitespace-nowrap">
                            <i className="bi bi-calendar-event-fill text-teal-700"></i>
                            <span className="font-semibold text-slate-600">Tgl TTD:</span>
                            <DateInput
                                value={tanggalKartu}
                                onChange={(e) => setTanggalKartu(e.target.value)}
                                className="font-semibold text-slate-900 bg-transparent outline-none w-[104px] text-[11px]"
                            />
                        </label>

                        <button
                            type="button"
                            onClick={() => togglePanel('verifikasi')}
                            className={`px-2 py-1 rounded-lg border font-semibold flex items-center gap-1 transition-colors shadow-2xs shrink-0 whitespace-nowrap ${
                                activeEditorPanel === 'verifikasi'
                                    ? 'bg-indigo-100 border-indigo-400 text-indigo-950'
                                    : 'bg-white border-teal-200 text-slate-700 hover:bg-slate-50'
                            }`}
                        >
                            <i className="bi bi-pencil-square text-indigo-700"></i>
                            Edit Verifikasi &amp; Nilai ({showVerifikasi ? activeVerifikasiItems.length : 'Sembunyi'})
                            <i className={`bi bi-chevron-${activeEditorPanel === 'verifikasi' ? 'up' : 'down'} text-[10px]`}></i>
                        </button>

                        <button
                            type="button"
                            onClick={() => togglePanel('rules')}
                            className={`px-2 py-1 rounded-lg border font-semibold flex items-center gap-1 transition-colors shadow-2xs shrink-0 whitespace-nowrap ${
                                activeEditorPanel === 'rules'
                                    ? 'bg-amber-100 border-amber-400 text-amber-950'
                                    : 'bg-white border-teal-200 text-slate-700 hover:bg-slate-50'
                            }`}
                        >
                            <i className="bi bi-list-check text-amber-700"></i>
                            Edit Tata Tertib ({showTataTertib ? rulesList.length : 'Sembunyi'})
                            <i className={`bi bi-chevron-${activeEditorPanel === 'rules' ? 'up' : 'down'} text-[10px]`}></i>
                        </button>

                        <button
                            type="button"
                            onClick={() => togglePanel('wa')}
                            className={`px-2 py-1 rounded-lg border font-semibold flex items-center gap-1 transition-colors shadow-2xs shrink-0 whitespace-nowrap ${
                                activeEditorPanel === 'wa'
                                    ? 'bg-emerald-100 border-emerald-400 text-emerald-950'
                                    : 'bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50'
                            }`}
                        >
                            <i className="bi bi-chat-square-text-fill text-emerald-700"></i>
                            Edit Pesan WA
                            <i className={`bi bi-chevron-${activeEditorPanel === 'wa' ? 'up' : 'down'} text-[10px]`}></i>
                        </button>
                    </div>

                    {/* Panel Editor Lembar Verifikasi & Nilai Penguji */}
                    {activeEditorPanel === 'verifikasi' && (
                        <div className="bg-white border border-indigo-200 rounded-xl p-3 space-y-2.5 shadow-2xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-3">
                                    <span className="font-bold text-slate-800">Edit Lembar Verifikasi &amp; Nilai Penguji</span>
                                    <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={showVerifikasi}
                                            onChange={e => setShowVerifikasi(e.target.checked)}
                                            className="rounded text-indigo-600 border-gray-300"
                                        />
                                        Tampilkan di kartu
                                    </label>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setShowVerifikasi(true);
                                            setVerifikasiTitle(DEFAULT_PSB_EXAM_CARD_VERIFIKASI_TITLE);
                                            setVerifikasiItems(DEFAULT_PSB_EXAM_CARD_VERIFIKASI_ITEMS.map(item => ({ ...item })));
                                        }}
                                        className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1"
                                    >
                                        <i className="bi bi-arrow-counterclockwise"></i> Reset Standar
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleSaveDefaults('Lembar Verifikasi & Nilai Penguji disimpan sebagai default.')}
                                        disabled={isSavingDefault}
                                        className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <i className="bi bi-bookmark-check-fill"></i> Simpan Default
                                    </button>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <label className="text-[11px] font-semibold text-slate-600">Judul Bagian:</label>
                                <input
                                    type="text"
                                    value={verifikasiTitle}
                                    onChange={e => setVerifikasiTitle(e.target.value)}
                                    placeholder={DEFAULT_PSB_EXAM_CARD_VERIFIKASI_TITLE}
                                    className="flex-1 min-w-[200px] border border-slate-300 rounded-lg px-2.5 py-1 text-xs text-slate-900 focus:ring-1 focus:ring-indigo-500 outline-none"
                                />
                            </div>
                            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                                {verifikasiItems.map((item, idx) => (
                                    <div key={idx} className="flex items-center gap-2">
                                        <span className="w-5 text-center text-[11px] font-bold text-slate-500">{idx + 1}.</span>
                                        <input
                                            type="text"
                                            value={item.label}
                                            onChange={e => {
                                                const next = [...verifikasiItems];
                                                next[idx] = { ...next[idx], label: e.target.value };
                                                setVerifikasiItems(next);
                                            }}
                                            placeholder="Nama materi ujian..."
                                            className="flex-1 border border-slate-300 rounded-lg px-2 py-1 text-xs text-slate-900 outline-none focus:ring-1 focus:ring-indigo-500"
                                        />
                                        <select
                                            value={item.scoreKey || 'none'}
                                            onChange={e => {
                                                const next = [...verifikasiItems];
                                                next[idx] = { ...next[idx], scoreKey: e.target.value as PsbNilaiUjianScoreKey };
                                                setVerifikasiItems(next);
                                            }}
                                            className="border border-slate-300 rounded-lg px-2 py-1 text-[11px] bg-slate-50 text-slate-700 outline-none"
                                            title="Ambil nilai otomatis dari hasil ujian pendaftar"
                                        >
                                            <option value="none">Manual / Kosong</option>
                                            <option value="bacaQuran">Nilai Baca Qur&apos;an</option>
                                            <option value="tahfizh">Nilai Tahfizh</option>
                                            <option value="akademik">Nilai Akademik</option>
                                            <option value="wawancara">Nilai Wawancara</option>
                                        </select>
                                        <button
                                            type="button"
                                            onClick={() => setVerifikasiItems(prev => prev.filter((_, i) => i !== idx))}
                                            className="p-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200"
                                            title="Hapus baris materi"
                                        >
                                            <i className="bi bi-trash"></i>
                                        </button>
                                    </div>
                                ))}
                            </div>
                            <button
                                type="button"
                                onClick={() => setVerifikasiItems(prev => [...prev, { label: '', scoreKey: 'none' }])}
                                className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-bold flex items-center gap-1"
                            >
                                <i className="bi bi-plus-circle"></i> Tambah Materi Ujian
                            </button>
                        </div>
                    )}

                    {/* Panel Editor Tata Tertib (Collapsible) */}
                    {activeEditorPanel === 'rules' && (
                        <div className="bg-white border border-amber-200 rounded-xl p-3 space-y-2 shadow-2xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-3">
                                    <span className="font-bold text-slate-800">Edit Tata Tertib Peserta Ujian</span>
                                    <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={showTataTertib}
                                            onChange={e => setShowTataTertib(e.target.checked)}
                                            className="rounded text-amber-600 border-gray-300"
                                        />
                                        Tampilkan di kartu
                                    </label>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setShowTataTertib(true);
                                            setTataTertibTitle(DEFAULT_PSB_EXAM_CARD_RULES_TITLE);
                                            setTataTertib(DEFAULT_PSB_EXAM_CARD_RULES);
                                        }}
                                        className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1 transition-colors"
                                    >
                                        <i className="bi bi-arrow-counterclockwise"></i>
                                        Reset Standar
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleSaveDefaults('Tata tertib kartu ujian disimpan sebagai default.')}
                                        disabled={isSavingDefault}
                                        className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <i className="bi bi-bookmark-check-fill"></i> Simpan Default
                                    </button>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <label className="text-[11px] font-semibold text-slate-600">Judul Bagian:</label>
                                <input
                                    type="text"
                                    value={tataTertibTitle}
                                    onChange={e => setTataTertibTitle(e.target.value)}
                                    placeholder={DEFAULT_PSB_EXAM_CARD_RULES_TITLE}
                                    className="flex-1 min-w-[200px] border border-slate-300 rounded-lg px-2.5 py-1 text-xs text-slate-900 focus:ring-1 focus:ring-amber-500 outline-none"
                                />
                            </div>
                            <p className="text-[11px] text-slate-500">Pisahkan setiap poin tata tertib dengan baris baru (Enter).</p>
                            <textarea
                                rows={4}
                                value={tataTertib}
                                onChange={(e) => setTataTertib(e.target.value)}
                                placeholder="Masukkan butir tata tertib ujian (satu baris per poin)..."
                                className="w-full border border-slate-300 rounded-lg p-2 text-xs text-slate-900 focus:ring-1 focus:ring-teal-500 outline-none"
                            />
                        </div>
                    )}

                    {/* Panel Editor Pesan WA Jadwal Ujian */}
                    {activeEditorPanel === 'wa' && (
                        <div className="bg-white border border-emerald-200 rounded-xl p-3 space-y-2.5 shadow-2xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <span className="font-bold text-slate-800">Template Pesan WA Jadwal Ujian PSB</span>
                                    <span className="ml-2 text-[11px] text-slate-500">
                                        Sisipkan instruksi tambahan atau ubah format pesan sesuai kebutuhan pondok.
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => setWaTemplate(DEFAULT_PSB_EXAM_WA_TEMPLATE)}
                                        className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1"
                                    >
                                        <i className="bi bi-arrow-counterclockwise"></i> Reset Standar
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleSaveDefaults('Template pesan WA jadwal ujian disimpan sebagai default.')}
                                        disabled={isSavingDefault}
                                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <i className="bi bi-bookmark-check-fill"></i> Simpan Default WA
                                    </button>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                                <span className="text-[10px] font-semibold text-slate-500 mr-1">Sisipkan variabel:</span>
                                {EXAM_WA_PLACEHOLDERS.map(token => (
                                    <button
                                        key={token}
                                        type="button"
                                        onClick={() => setWaTemplate(prev => `${prev}${prev && !prev.endsWith('\n') && !prev.endsWith(' ') ? ' ' : ''}${token}`)}
                                        className="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-mono text-[10px]"
                                    >
                                        {token}
                                    </button>
                                ))}
                            </div>
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                        Isi Template Pesan
                                    </label>
                                    <textarea
                                        rows={8}
                                        value={waTemplate}
                                        onChange={e => setWaTemplate(e.target.value)}
                                        className="w-full border border-slate-300 rounded-lg p-2 text-[11px] font-mono text-slate-900 focus:ring-1 focus:ring-emerald-500 outline-none block"
                                        placeholder="Tulis isi pesan jadwal ujian WA..."
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                        Pratinjau Pesan ({firstPendaftar.namaLengkap})
                                    </label>
                                    <div className="w-full h-[148px] overflow-y-auto whitespace-pre-wrap break-words bg-emerald-50/40 border border-emerald-200 rounded-lg p-2 text-[11px] text-slate-800">
                                        {buildExamWaMessageFor(firstPendaftar)}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Printable Exam Card Sheet */}
                <div className="print-modal-scroll-wrapper flex-grow overflow-y-auto overflow-x-auto p-4 sm:p-6 bg-slate-200/70 flex flex-col items-center justify-start print:p-0 print:bg-white print:overflow-visible">
                    <div
                        ref={printAreaRef}
                        id="psb-exam-card"
                        className="w-fit min-w-full flex flex-col items-center space-y-6 print:space-y-0 print:block print:w-full"
                    >
                        {items.map((pendaftar, idx) => (
                            <PsbExamCardVectorSheet
                                key={pendaftar.id}
                                pendaftar={pendaftar}
                                settings={settings}
                                qrCodeUrl={qrCodeMap[pendaftar.id] || ''}
                                tanggalUjian={tanggalUjian}
                                ruangUjian={ruangUjian}
                                showTataTertib={showTataTertib}
                                tataTertibTitle={tataTertibTitle}
                                rulesList={rulesList}
                                showVerifikasi={showVerifikasi}
                                verifikasiTitle={verifikasiTitle}
                                verifikasiItems={activeVerifikasiItems}
                                titimangsaText={titimangsaText}
                                footerText={footerText}
                                colorMode={colorMode}
                                paperSize={paperSize}
                                scaleMode={scaleMode}
                                isLastItem={idx === items.length - 1}
                            />
                        ))}
                    </div>
                </div>

                {/* Footer Modal */}
                <div className="p-3.5 sm:p-4 border-t bg-gray-50 flex justify-end gap-2 no-print">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 bg-white hover:bg-gray-100 text-gray-700 rounded-xl text-xs font-semibold border border-gray-300 transition-colors"
                    >
                        Tutup
                    </button>
                    {!isBulk && (
                        <button
                            type="button"
                            onClick={() => handleSendWa(firstPendaftar)}
                            className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 shadow-xs"
                        >
                            <i className="bi bi-whatsapp"></i> Bagikan Info ke WhatsApp
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={handlePrint}
                        className="px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 shadow-xs"
                    >
                        <i className="bi bi-printer-fill"></i>{' '}
                        {isBulk ? `Cetak Semua Kartu (${items.length})` : `Cetak Kartu (${paperSize})`}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};
