import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pendaftar, PondokSettings } from '../../../types';
import {
    getPsbRegistrationNumber,
    calculatePsbAverageScore,
    openWhatsappChat,
    healPendaftarRecord,
    getPendaftarPhone,
    resolveCustomFieldLabel,
    formatIndonesianDateSafe,
    getTodayIsoDateLocal
} from '../utils/psbUtils';
import { printToPdfNative } from '../../../utils/pdfGenerator';
import { useAppContext } from '../../../AppContext';
import { getKopContactItems, getKopIdentityLines } from '../../common/PrintHeader';
import { isAttachmentRefValue } from '../../../services/santriBerkasService';
import {
    DEFAULT_PSB_PRINT_WA_TEMPLATE,
    PSB_WA_FOOTER_BLOCK,
    appendPsbWaFooter,
    renderPsbTemplatePlaceholders,
    stripPsbWaFooter,
} from '../utils/psbExamCardUtils';

type PsbPrintScaleMode = 'fit_1_page' | 'auto' | '95' | '90' | '85' | '80' | '75';
type PsbPrintColorMode = 'color' | 'bw';

interface PsbPrintFormModalProps {
    isOpen: boolean;
    onClose: () => void;
    pendaftar?: Pendaftar | null;
    pendaftarList?: Pendaftar[];
    settings: PondokSettings;
}

interface PsbApplicantSheetProps {
    pendaftar: Pendaftar;
    settings: PondokSettings;
    paperSize: 'A4' | 'F4' | 'A5';
    scaleMode: PsbPrintScaleMode;
    tempatTtd: string;
    colorMode: PsbPrintColorMode;
    isLastItem: boolean;
}

const PsbApplicantFormContent: React.FC<{
    pendaftar: Pendaftar;
    settings: PondokSettings;
    tempatTtd: string;
    colorMode: PsbPrintColorMode;
}> = ({ pendaftar, settings, tempatTtd, colorMode }) => {
    const isBw = colorMode === 'bw';
    const jenjang = settings.jenjang.find(j => j.id === pendaftar.jenjangId)?.nama || '-';
    const noReg = pendaftar.nomorRegistrasi || getPsbRegistrationNumber(pendaftar, jenjang);
    const avgScore = calculatePsbAverageScore(pendaftar.nilaiUjian);

    const customData = pendaftar.customData
        ? (() => {
              try {
                  return JSON.parse(pendaftar.customData);
              } catch {
                  return {};
              }
          })()
        : {};

    const pasFotoUrl =
        pendaftar.fotoUrl || customData['Pas Foto'] || customData['pas_foto'] || customData['foto'];

    const matchingTemplate = (settings.psbConfig?.templates || []).find(
        t =>
            t.targetJenjangId === pendaftar.jenjangId &&
            Array.isArray(t.customFields) &&
            t.customFields.length > 0
    );
    const activeCustomFields = (
        matchingTemplate?.customFields && matchingTemplate.customFields.length > 0
            ? matchingTemplate.customFields
            : settings.psbConfig?.customFields || []
    ).filter(f => f && f.type !== 'section' && f.type !== 'statement');

    const isFileValue = (val: any): boolean => {
        if (typeof val !== 'string') return false;
        return val.startsWith('http://') || val.startsWith('https://') || val.startsWith('data:') || isAttachmentRefValue(val);
    };

    const customDisplayEntries: Array<{
        key: string;
        label: string;
        value: string;
        isFile: boolean;
        hasFile?: boolean;
    }> = [];
    const seenLabels = new Set<string>();

    Object.entries(customData).forEach(([rawKey, rawVal]) => {
        if (rawVal === undefined || rawVal === null || rawVal === '') return;
        if (['Timestamp', 'sheetName', 'lastModified', 'driveFolderId', 'folderId'].includes(rawKey)) return;
        const strVal = Array.isArray(rawVal) ? rawVal.filter(Boolean).join(', ') : String(rawVal);
        if (!strVal.trim()) return;

        const resolvedLabel = resolveCustomFieldLabel(rawKey, settings, pendaftar.jenjangId, strVal);
        const normLbl = resolvedLabel.toLowerCase();
        if (seenLabels.has(normLbl)) return;
        seenLabels.add(normLbl);

        if (isFileValue(strVal)) {
            customDisplayEntries.push({
                key: rawKey,
                label: resolvedLabel,
                value: strVal.startsWith('data:')
                    ? '[ ✓ ] Terlampir (Dokumen Digital)'
                    : '[ ✓ ] Terlampir (Dokumen Digital Cloud)',
                isFile: true,
                hasFile: true
            });
        } else {
            customDisplayEntries.push({
                key: rawKey,
                label: resolvedLabel,
                value: strVal,
                isFile: false
            });
        }
    });

    activeCustomFields.forEach(cf => {
        const lbl = (cf.label || '').trim();
        if (!lbl) return;
        const normLbl = lbl.toLowerCase();
        if (seenLabels.has(normLbl)) return;
        seenLabels.add(normLbl);

        if (cf.type === 'file') {
            customDisplayEntries.push({
                key: cf.id,
                label: lbl,
                value: '[   ] Belum Dilampirkan / Bawa Fisik',
                isFile: true,
                hasFile: false
            });
        } else {
            customDisplayEntries.push({
                key: cf.id,
                label: lbl,
                value: '-',
                isFile: false
            });
        }
    });

    const customFileChecklistEntries = customDisplayEntries.filter(item => item.isFile);

    const alamatDetail = (pendaftar as any).alamatRumah || (pendaftar as any).alamat?.detail || '-';
    const desaKelurahan = (pendaftar as any).desaKelurahan || (pendaftar as any).alamat?.desaKelurahan || '-';
    const kecamatan = (pendaftar as any).kecamatan || (pendaftar as any).alamat?.kecamatan || '-';
    const kabupatenKota = (pendaftar as any).kabupatenKota || (pendaftar as any).alamat?.kabupatenKota || '-';
    const provinsi = (pendaftar as any).provinsi || (pendaftar as any).alamat?.provinsi || '-';
    const kodePos = (pendaftar as any).kodePos || (pendaftar as any).alamat?.kodePos || '';
    const asalSekolah = (pendaftar as any).sekolahAsal || (pendaftar as any).asalSekolah || '-';

    return (
        <div className={`text-slate-950 text-xs leading-snug ${isBw ? 'print-bw-mode' : ''}`}>
            {/* 1. Kop Pesantren */}
            {(() => {
                const kopIdentityItems = getKopIdentityLines(settings);
                const kopContactItems = getKopContactItems(settings);
                return (
                    <div className="border-b-2 border-double border-slate-900 pb-3 mb-3.5 flex items-center gap-3">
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
                                className={`psb-kop-logo w-16 h-16 rounded-full ${isBw ? 'bg-slate-900' : 'bg-teal-800'} text-white flex items-center justify-center text-2xl font-black shrink-0`}
                                style={{ width: '64px', height: '64px' }}
                            >
                                <i className="bi bi-building"></i>
                            </div>
                        )}
                        <div className="flex-grow text-center">
                            {settings.namaYayasan && (
                                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                                    {settings.namaYayasan}
                                </h3>
                            )}
                            <h1 className="text-lg font-black tracking-tight text-slate-950 uppercase leading-snug">
                                {settings.namaPonpes || 'PONDOK PESANTREN'}
                            </h1>
                            {kopIdentityItems.length > 0 && (
                                <p className="text-[10px] text-slate-700 font-semibold mt-0.5">
                                    {kopIdentityItems.join(' | ')}
                                </p>
                            )}
                            <p className="text-[11px] text-slate-700 leading-relaxed">
                                {settings.alamat || 'Alamat Pesantren'}
                            </p>
                            {kopContactItems.length > 0 && (
                                <p className="text-[10.5px] text-slate-600 leading-snug">
                                    {kopContactItems.join(' • ')}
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
                );
            })()}

            {/* 2. Judul Formulir & Identitas Registrasi */}
            <div className="text-center mb-3.5">
                <h2 className="text-sm font-black tracking-wider text-slate-950 uppercase underline decoration-2 underline-offset-4">
                    FORMULIR PENDAFTARAN SANTRI BARU (F-PSB)
                </h2>
                <p className="text-[11px] text-slate-700 mt-1 font-semibold">
                    Tahun Ajaran {settings.psbConfig?.tahunAjaranAktif || new Date().getFullYear()} • Gelombang{' '}
                    {pendaftar.gelombang || settings.psbConfig?.activeGelombang || '1'}
                </p>
            </div>

            {/* Baris Meta No. Reg & Foto */}
            <div className="flex items-start justify-between gap-4 mb-3.5 bg-slate-50 p-3 rounded-lg border border-slate-400">
                <div className="space-y-1">
                    <div className="flex items-center gap-2">
                        <span className="text-slate-700 font-semibold">Nomor Registrasi:</span>
                        <span className={`font-mono font-black text-sm bg-white px-2 py-0.5 rounded border ${isBw ? 'text-slate-950 border-slate-800' : 'text-teal-900 border-teal-600'}`}>
                            {noReg}
                        </span>
                    </div>
                    <div className="text-slate-800">
                        <span className="text-slate-600 font-medium">Tanggal Daftar: </span>
                        <span className="font-semibold text-slate-950">
                            {formatIndonesianDateSafe(pendaftar.tanggalDaftar, true)}
                        </span>
                    </div>
                    <div className="text-slate-800">
                        <span className="text-slate-600 font-medium">Jenjang &amp; Jalur: </span>
                        <span className="font-bold text-slate-950">{jenjang}</span>
                        <span className="text-slate-700"> ({pendaftar.jalurPendaftaran || 'Reguler'})</span>
                    </div>
                    <div className="text-slate-800">
                        <span className="text-slate-600 font-medium">Status Tahapan: </span>
                        <span className={`font-bold ${isBw ? 'text-slate-950' : 'text-teal-900'}`}>{pendaftar.status}</span>
                    </div>
                </div>

                {/* Foto 3x4 Box */}
                <div
                    className="psb-pasfoto-box w-24 h-32 border border-dashed border-slate-600 rounded bg-white flex flex-col items-center justify-center text-center p-1 shrink-0 overflow-hidden"
                    style={{
                        width: '90px',
                        height: '120px',
                        minWidth: '90px',
                        maxWidth: '90px',
                        maxHeight: '120px'
                    }}
                >
                    {(() => {
                        const fotoStr = pasFotoUrl ? String(pasFotoUrl).trim() : '';
                        const isDirectRenderableFoto =
                            Boolean(fotoStr) &&
                            (/^data:image\//i.test(fotoStr) ||
                                (/^https?:\/\//i.test(fotoStr) && !/drive\.google\.com|googleusercontent\.com/i.test(fotoStr)));
                        if (isDirectRenderableFoto) {
                            return (
                                <img
                                    src={fotoStr}
                                    alt="Pas Foto"
                                    width={82}
                                    height={112}
                                    className={`w-full h-full object-cover rounded-sm ${isBw ? 'grayscale print-bw-grayscale' : ''}`}
                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                />
                            );
                        }
                        return (
                            <div className="text-slate-500 flex flex-col items-center">
                                <i className="bi bi-person-bounding-box text-2xl mb-1"></i>
                                <span className="text-[9px] font-bold uppercase leading-tight">
                                    {fotoStr ? (
                                        /drive\.google\.com|googleusercontent\.com/i.test(fotoStr)
                                            ? 'Pas Foto di Drive'
                                            : 'Pas Foto di Cloud'
                                    ) : (
                                        <>
                                            Pas Foto
                                            <br />3 x 4 cm
                                        </>
                                    )}
                                </span>
                            </div>
                        );
                    })()}
                </div>
            </div>

            {/* 3. BAGIAN I: IDENTITAS CALON SANTRI */}
            <div className="mb-3.5">
                <h3 className={`text-xs font-bold uppercase tracking-wider ${isBw ? 'bg-slate-900' : 'bg-teal-900'} text-white px-2.5 py-1 rounded-t mb-0`}>
                    I. Data Identitas Calon Santri
                </h3>
                <table className="w-full border border-slate-400 border-collapse">
                    <tbody>
                        <tr className="border-b border-slate-300">
                            <td className="w-44 py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Nama Lengkap
                            </td>
                            <td className="py-1 px-3 font-bold text-slate-950 uppercase">{pendaftar.namaLengkap}</td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                NISN / NIK
                            </td>
                            <td className="py-1 px-3 font-mono text-slate-900">
                                {pendaftar.nisn || '-'} / {pendaftar.nik || '-'}
                            </td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Tempat, Tanggal Lahir
                            </td>
                            <td className="py-1 px-3 text-slate-900">
                                {pendaftar.tempatLahir || '-'},{' '}
                                {formatIndonesianDateSafe(pendaftar.tanggalLahir)}
                            </td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Jenis Kelamin / WN
                            </td>
                            <td className="py-1 px-3 text-slate-900">
                                {pendaftar.jenisKelamin} / {pendaftar.kewarganegaraan || 'WNI'}
                            </td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Anak Ke / Jumlah Saudara
                            </td>
                            <td className="py-1 px-3 text-slate-900">
                                Anak ke-{pendaftar.anakKe || '-'} dari {pendaftar.jumlahSaudara || '-'} bersaudara
                            </td>
                        </tr>
                        <tr className="border-b border-slate-300 last:border-b-0">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Asal Sekolah / Madrasah
                            </td>
                            <td className="py-1 px-3 font-medium text-slate-900">
                                {asalSekolah}
                                {pendaftar.alamatSekolahAsal ? ` (${pendaftar.alamatSekolahAsal})` : ''}
                            </td>
                        </tr>
                        {(pendaftar.tinggiBadan ||
                            pendaftar.beratBadan ||
                            pendaftar.golonganDarah ||
                            pendaftar.riwayatPenyakit) && (
                            <tr className="border-t border-slate-300">
                                <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                    Fisik &amp; Kesehatan
                                </td>
                                <td className="py-1 px-3 text-slate-900">
                                    TB: {pendaftar.tinggiBadan ? `${pendaftar.tinggiBadan} cm` : '-'} • BB:{' '}
                                    {pendaftar.beratBadan ? `${pendaftar.beratBadan} kg` : '-'} • Gol. Darah:{' '}
                                    {pendaftar.golonganDarah || '-'}
                                    {pendaftar.riwayatPenyakit ? ` • Riwayat Penyakit: ${pendaftar.riwayatPenyakit}` : ''}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {/* 4. BAGIAN II: ALAMAT TEMPAT TINGGAL */}
            <div className="mb-3.5">
                <h3 className={`text-xs font-bold uppercase tracking-wider ${isBw ? 'bg-slate-900' : 'bg-teal-900'} text-white px-2.5 py-1 rounded-t mb-0`}>
                    II. Alamat Domisili Calon Santri
                </h3>
                <table className="w-full border border-slate-400 border-collapse">
                    <tbody>
                        <tr className="border-b border-slate-300">
                            <td className="w-44 py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Jalan / Dusun / RT / RW
                            </td>
                            <td className="py-1 px-3 text-slate-900">{alamatDetail}</td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Desa / Kelurahan
                            </td>
                            <td className="py-1 px-3 text-slate-900">{desaKelurahan}</td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Kecamatan
                            </td>
                            <td className="py-1 px-3 text-slate-900">{kecamatan}</td>
                        </tr>
                        <tr>
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Kabupaten / Kota &amp; Provinsi
                            </td>
                            <td className="py-1 px-3 text-slate-900">
                                {kabupatenKota}, {provinsi} {kodePos ? `(Kode Pos: ${kodePos})` : ''}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>

            {/* 5. BAGIAN III: DATA ORANG TUA & WALI */}
            <div className="mb-3.5">
                <h3 className={`text-xs font-bold uppercase tracking-wider ${isBw ? 'bg-slate-900' : 'bg-teal-900'} text-white px-2.5 py-1 rounded-t mb-0`}>
                    III. Data Orang Tua &amp; Wali
                </h3>
                <table className="w-full border border-slate-400 border-collapse text-left">
                    <thead>
                        <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-400">
                            <th className="py-1 px-3 w-40 border-r border-slate-300">Keterangan</th>
                            <th className="py-1 px-3 w-1/2 border-r border-slate-300">Data Ayah Kandung</th>
                            <th className="py-1 px-3 w-1/2">Data Ibu Kandung</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Nama Lengkap
                            </td>
                            <td className="py-1 px-3 font-bold text-slate-950 border-r border-slate-300">
                                {pendaftar.namaAyah || '-'}
                            </td>
                            <td className="py-1 px-3 font-bold text-slate-950">{pendaftar.namaIbu || '-'}</td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                NIK
                            </td>
                            <td className="py-1 px-3 font-mono text-slate-900 border-r border-slate-300">
                                {pendaftar.nikAyah || '-'}
                            </td>
                            <td className="py-1 px-3 font-mono text-slate-900">{pendaftar.nikIbu || '-'}</td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Pekerjaan
                            </td>
                            <td className="py-1 px-3 text-slate-900 border-r border-slate-300">
                                {pendaftar.pekerjaanAyah || '-'}
                            </td>
                            <td className="py-1 px-3 text-slate-900">{pendaftar.pekerjaanIbu || '-'}</td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Pendidikan Terakhir
                            </td>
                            <td className="py-1 px-3 text-slate-900 border-r border-slate-300">
                                {pendaftar.pendidikanAyah || '-'}
                            </td>
                            <td className="py-1 px-3 text-slate-900">{pendaftar.pendidikanIbu || '-'}</td>
                        </tr>
                        <tr className="border-b border-slate-300">
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Penghasilan / Bulan
                            </td>
                            <td className="py-1 px-3 text-slate-900 border-r border-slate-300">
                                {pendaftar.penghasilanAyah || '-'}
                            </td>
                            <td className="py-1 px-3 text-slate-900">{pendaftar.penghasilanIbu || '-'}</td>
                        </tr>
                        <tr>
                            <td className="py-1 px-3 font-semibold bg-slate-50 text-slate-800 border-r border-slate-300">
                                Nomor Telepon / HP
                            </td>
                            <td className="py-1 px-3 text-slate-900 border-r border-slate-300">
                                {pendaftar.teleponAyah || '-'}
                            </td>
                            <td className="py-1 px-3 text-slate-900">{pendaftar.teleponIbu || '-'}</td>
                        </tr>
                    </tbody>
                </table>
                {pendaftar.namaWali && (
                    <div className="mt-1.5 p-2 bg-slate-50 border border-slate-400 rounded text-[11px] text-slate-900">
                        <span className="font-bold text-slate-950">Wali Santri: </span>
                        {pendaftar.namaWali} ({pendaftar.statusWali || 'Wali'})
                        {pendaftar.nikWali ? ` • NIK: ${pendaftar.nikWali}` : ''}
                        {' • '}Telp: {pendaftar.nomorHpWali || '-'}
                        {' • '}Pendidikan: {pendaftar.pendidikanWali || '-'}
                        {' • '}Pekerjaan: {pendaftar.pekerjaanWali || '-'}
                        {' • '}Penghasilan: {pendaftar.penghasilanWali || '-'}
                    </div>
                )}
            </div>

            {/* 6. BAGIAN IV: DATA TAMBAHAN & ISIAN KHUSUS FORMULIR */}
            {customDisplayEntries.length > 0 && (
                <div className="mb-3.5">
                    <h3 className={`text-xs font-bold uppercase tracking-wider ${isBw ? 'bg-slate-900' : 'bg-teal-900'} text-white px-2.5 py-1 rounded-t mb-0`}>
                        IV. Informasi Khusus, Pertanyaan Tambahan &amp; Lampiran Formulir
                    </h3>
                    <table className="w-full border border-slate-400 border-collapse text-left">
                        <tbody>
                            {customDisplayEntries.map((entry, idx) => (
                                <tr
                                    key={entry.key}
                                    className={`border-b border-slate-300 last:border-b-0 ${
                                        idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'
                                    }`}
                                >
                                    <td className="py-1 px-3 font-semibold text-slate-800 w-2/5 border-r border-slate-300">
                                        {entry.label}
                                    </td>
                                    <td
                                        className={`py-1 px-3 font-medium w-3/5 ${
                                            entry.isFile
                                                ? entry.hasFile
                                                    ? `${isBw ? 'text-slate-950' : 'text-teal-900'} font-bold`
                                                    : 'text-slate-600 italic'
                                                : 'text-slate-950'
                                        }`}
                                    >
                                        {entry.value}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* 7. BAGIAN V: VERIFIKASI BERKAS FISIK OLEH PANITIA LAPANGAN */}
            <div className="mb-3.5">
                <h3 className={`text-xs font-bold uppercase tracking-wider ${isBw ? 'bg-slate-900' : 'bg-teal-900'} text-white px-2.5 py-1 rounded-t mb-0`}>
                    {customDisplayEntries.length > 0 ? 'V' : 'IV'}. Checklist Verifikasi Berkas Fisik &amp; Lampiran
                </h3>
                <table className="w-full border border-slate-400 border-collapse">
                    <thead>
                        <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-400">
                            <th className="py-1 px-3 text-center w-12 border-r border-slate-300">No</th>
                            <th className="py-1 px-3 text-left border-r border-slate-300">
                                Jenis Berkas Persyaratan / Pertanyaan Dokumen
                            </th>
                            <th className="py-1 px-3 text-center w-40 border-r border-slate-300">Status Kelengkapan</th>
                            <th className="py-1 px-3 text-left">Paraf &amp; Keterangan</th>
                        </tr>
                    </thead>
                    <tbody>
                        {[
                            { label: 'Fotokopi Kartu Keluarga (KK)', key: 'kk' },
                            { label: 'Fotokopi Akta Kelahiran', key: 'akta' },
                            { label: 'Fotokopi Ijazah / SKL Asli', key: 'ijazahSkl' },
                            { label: 'Surat Keterangan Sehat Dokter', key: 'suratSehat' },
                            { label: 'Pas Foto 3x4 Resmi (3 Lembar)', key: 'pasFoto' }
                        ].map((doc, i) => {
                            const isChecked = pendaftar.berkasFisik ? (pendaftar.berkasFisik as any)[doc.key] : false;
                            return (
                                <tr key={doc.key} className="border-b border-slate-300 last:border-b-0">
                                    <td className="py-1 px-3 text-center text-slate-700 border-r border-slate-300">
                                        {i + 1}
                                    </td>
                                    <td className="py-1 px-3 font-medium text-slate-900 border-r border-slate-300">
                                        {doc.label}
                                    </td>
                                    <td className="py-1 px-3 text-center font-bold border-r border-slate-300">
                                        {isChecked ? (
                                            <span className={`${isBw ? 'text-slate-950' : 'text-emerald-800'} font-bold`}>[ ✓ ] Lengkap</span>
                                        ) : (
                                            <span className="text-slate-500 font-medium">[   ] Belum</span>
                                        )}
                                    </td>
                                    <td className="py-1 px-3 text-slate-600 italic text-[11px]">
                                        {i === 0 && pendaftar.berkasFisik?.catatanBerkas
                                            ? pendaftar.berkasFisik.catatanBerkas
                                            : '-'}
                                    </td>
                                </tr>
                            );
                        })}
                        {customFileChecklistEntries.map((fileItem, fIdx) => (
                            <tr
                                key={fileItem.key}
                                className={`${isBw ? 'bg-slate-100' : 'bg-teal-50'} border-t border-slate-300`}
                            >
                                <td className={`py-1 px-3 text-center ${isBw ? 'text-slate-950' : 'text-teal-900'} font-bold border-r border-slate-300`}>
                                    {5 + fIdx + 1}
                                </td>
                                <td className={`py-1 px-3 font-medium ${isBw ? 'text-slate-950' : 'text-teal-950'} border-r border-slate-300`}>
                                    <span>Berkas: {fileItem.label}</span>
                                </td>
                                <td className={`py-1 px-3 text-center font-semibold text-[11px] ${isBw ? 'text-slate-950' : 'text-teal-900'} border-r border-slate-300`}>
                                    {fileItem.hasFile ? (
                                        <span className={`${isBw ? 'bg-slate-200 text-slate-950 border border-slate-400' : 'bg-teal-100 text-teal-900'} px-2 py-0.5 rounded font-bold`}>
                                            [ ✓ ] Terupload
                                        </span>
                                    ) : (
                                        <span className="text-slate-500 font-medium">[   ] Belum</span>
                                    )}
                                </td>
                                <td className={`py-1 px-3 ${isBw ? 'text-slate-800' : 'text-teal-800'} text-[10px] truncate max-w-[180px]`}>
                                    {fileItem.hasFile
                                        ? fileItem.value.includes('Cloud')
                                            ? 'Google Drive Cloud'
                                            : 'Tersimpan Digital'
                                        : '-'}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* 8. BAGIAN VI: CATATAN SELEKSI & UJIAN */}
            {pendaftar.nilaiUjian && (
                <div className="mb-3.5">
                    <h3 className={`text-xs font-bold uppercase tracking-wider ${isBw ? 'bg-slate-900' : 'bg-teal-900'} text-white px-2.5 py-1 rounded-t mb-0`}>
                        {customDisplayEntries.length > 0 ? 'VI' : 'V'}. Hasil Ujian Masuk &amp; Seleksi (Panitia Penguji)
                    </h3>
                    <div className="border border-slate-400 p-2.5 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <span className="text-slate-600 font-medium">Tes Qur&apos;an: </span>
                            <span className="font-bold text-slate-950">{pendaftar.nilaiUjian.bacaQuran || '-'}</span>
                        </div>
                        <div>
                            <span className="text-slate-600 font-medium">Tahfidz: </span>
                            <span className="font-bold text-slate-950">{pendaftar.nilaiUjian.tahfizh || '-'}</span>
                        </div>
                        <div>
                            <span className="text-slate-600 font-medium">Akademik: </span>
                            <span className="font-bold text-slate-950">{pendaftar.nilaiUjian.akademik || '-'}</span>
                        </div>
                        <div>
                            <span className="text-slate-600 font-medium">Wawancara: </span>
                            <span className="font-bold text-slate-950">{pendaftar.nilaiUjian.wawancara || '-'}</span>
                        </div>
                        <div>
                            <span className="text-slate-600 font-medium">Rata-rata: </span>
                            <span className={`font-black text-sm ${isBw ? 'text-slate-950' : 'text-indigo-900'}`}>{avgScore || '-'}</span>
                        </div>
                        <div>
                            <span className="text-slate-600 font-medium">Rekomendasi: </span>
                            <span className={`font-bold ${isBw ? 'text-slate-950' : 'text-teal-900'}`}>{pendaftar.nilaiUjian.rekomendasi || '-'}</span>
                        </div>
                    </div>
                </div>
            )}

            {/* 9. LEMBAR TANDA TANGAN & PENGESAHAN LAPANGAN */}
            <div className="mt-4 pt-2.5 border-t border-slate-400">
                <div className="text-right text-slate-800 mb-3">
                    {(tempatTtd || '').trim() || settings.psbConfig?.printTempatTtdDefault || settings.kabupatenKota || settings.alamat?.split(',')[0] || 'Posko Panitia'},{' '}
                    {new Date().toLocaleDateString('id-ID', {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric'
                    })}
                </div>
                <div className="grid grid-cols-3 gap-4 text-center">
                    <div>
                        <p className="font-semibold text-slate-800 mb-12">Calon Santri,</p>
                        <p className="font-bold text-slate-950 underline uppercase">{pendaftar.namaLengkap}</p>
                        <p className="text-[10px] text-slate-600">Tanda Tangan &amp; Nama</p>
                    </div>
                    <div>
                        <p className="font-semibold text-slate-800 mb-12">Orang Tua / Wali Santri,</p>
                        <p className="font-bold text-slate-950 underline uppercase">
                            {pendaftar.namaWali || pendaftar.namaAyah || 'Orang Tua'}
                        </p>
                        <p className="text-[10px] text-slate-600">Tanda Tangan &amp; Nama</p>
                    </div>
                    <div>
                        <p className="font-semibold text-slate-800 mb-12">Panitia Penerimaan PSB,</p>
                        <p className="font-bold text-slate-950 underline uppercase">
                            ( ............................................ )
                        </p>
                        <p className="text-[10px] text-slate-600">Nama &amp; Cap Posko Lapangan</p>
                    </div>
                </div>
            </div>

            {/* Footer Print Info */}
            <div className="mt-5 pt-2 border-t border-dashed border-slate-400 text-[10px] text-slate-600 flex justify-between gap-2">
                <span>
                    dicetak dari eSantri Web by AI Projek | aiprojek01.my.id • Tanggal Cetak: {new Date().toLocaleString('id-ID')}
                </span>
                <span className="shrink-0">Dokumen Resmi Panitia PSB</span>
            </div>
        </div>
    );
};

const PsbApplicantVectorSheet: React.FC<PsbApplicantSheetProps> = ({
    pendaftar,
    settings,
    paperSize,
    scaleMode,
    tempatTtd,
    colorMode,
    isLastItem
}) => {
    const measureRef = useRef<HTMLDivElement>(null);
    const [naturalHeight, setNaturalHeight] = useState<number>(0);

    // A4 = 21cm × 29.7cm (safe 29.65cm), padding 0.8cm top/bottom & 1.0cm left/right => inner width 19cm (718px), inner height 28.05cm (~1055px)
    // F4 = 21.5cm × 33.0cm (safe 32.95cm), padding 0.8cm top/bottom & 1.0cm left/right => inner width 19.5cm (737px), inner height 31.35cm (~1180px)
    // A5 = 14.8cm × 21.0cm (safe 20.95cm), padding 0.6cm top/bottom & 0.7cm left/right => inner width 13.4cm (506px), inner height 19.75cm (~746px)
    const innerWidthPx = paperSize === 'A5' ? 506 : paperSize === 'F4' ? 737 : 718;
    const availableHeightPx = paperSize === 'A5' ? 746 : paperSize === 'F4' ? 1172 : 1048;
    const pageWidthCm = paperSize === 'A5' ? 14.8 : paperSize === 'F4' ? 21.5 : 21;
    const safePageHeightCm = paperSize === 'A5' ? 20.95 : paperSize === 'F4' ? 32.95 : 29.65;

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
    }, [scaleMode, paperSize, pendaftar, settings, tempatTtd, colorMode]);

    const fitScale = useMemo(() => {
        if (scaleMode !== 'fit_1_page' || naturalHeight <= 0) return 1;
        return Math.min(1, Math.max(0.35, Number(((availableHeightPx / naturalHeight) * 0.99).toFixed(4))));
    }, [scaleMode, naturalHeight, availableHeightPx]);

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
                        width: `${innerWidthPx}px`,
                        visibility: 'hidden',
                        pointerEvents: 'none',
                        zIndex: -1
                    }}
                >
                    <PsbApplicantFormContent
                        pendaftar={pendaftar}
                        settings={settings}
                        tempatTtd={tempatTtd}
                        colorMode={colorMode}
                    />
                </div>

                {/* Exact physical vector page box (same vector mechanism as Rapor) */}
                <div
                    data-print-orientation="portrait"
                    className={`psb-exact-page bg-white border border-slate-300 rounded-xl shadow-md mx-auto box-border ${
                        isBw ? 'print-bw-mode' : ''
                    } ${!isLastItem ? 'page-break-after' : ''}`}
                    style={{
                        width: `${pageWidthCm}cm`,
                        height: `${safePageHeightCm}cm`,
                        maxHeight: `${safePageHeightCm}cm`,
                        padding: '0.8cm 1cm',
                        position: 'relative',
                        overflow: 'hidden',
                        ...(isBw ? { filter: 'grayscale(100%)' } : {})
                    }}
                >
                    <div
                        className="psb-scaled-viewport"
                        style={{
                            width: `${Math.round(innerWidthPx * fitScale)}px`,
                            height: '100%',
                            margin: '0 auto',
                            position: 'relative'
                        }}
                    >
                        <div
                            className="psb-print-form-sheet psb-exact-page-inner"
                            style={{
                                width: `${innerWidthPx}px`,
                                position: isScaled ? 'absolute' : 'relative',
                                top: isScaled ? 0 : undefined,
                                left: isScaled ? 0 : undefined,
                                transform: isScaled ? `scale(${fitScale})` : undefined,
                                transformOrigin: 'top left'
                            }}
                        >
                            <PsbApplicantFormContent
                                pendaftar={pendaftar}
                                settings={settings}
                                tempatTtd={tempatTtd}
                                colorMode={colorMode}
                            />
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div
            className={`psb-print-form-sheet bg-white border border-slate-300 p-6 sm:p-8 rounded-xl shadow-md w-full max-w-[21cm] h-fit mx-auto text-slate-950 ${
                isBw ? 'print-bw-mode' : ''
            }`}
            style={{
                ...(manualScaleFactor < 1 ? ({ zoom: manualScaleFactor } as React.CSSProperties) : {}),
                ...(isBw ? { filter: 'grayscale(100%)' } : {})
            }}
        >
            <PsbApplicantFormContent
                pendaftar={pendaftar}
                settings={settings}
                tempatTtd={tempatTtd}
                colorMode={colorMode}
            />
        </div>
    );
};

export const PsbPrintFormModal: React.FC<PsbPrintFormModalProps> = ({
    isOpen,
    onClose,
    pendaftar: rawPendaftar,
    pendaftarList: rawPendaftarList,
    settings
}) => {
    const { showToast, onUpdateSettings } = useAppContext();
    const printAreaRef = useRef<HTMLDivElement>(null);
    const defaultTempatTtd = useMemo(
        () =>
            settings.psbConfig?.printTempatTtdDefault?.trim() ||
            settings.kabupatenKota?.trim() ||
            settings.alamat?.split(',')[0]?.trim() ||
            'Posko Panitia',
        [settings]
    );
    const defaultColorMode: PsbPrintColorMode = settings.psbConfig?.printColorModeDefault === 'bw' ? 'bw' : 'color';
    const defaultPaperSize: 'A4' | 'F4' | 'A5' = ['F4', 'A5'].includes(settings.psbConfig?.printPaperSizeDefault as any)
        ? (settings.psbConfig!.printPaperSizeDefault as 'F4' | 'A5')
        : 'A4';
    const defaultScaleMode: PsbPrintScaleMode = ['fit_1_page', 'auto', '95', '90', '85', '80', '75'].includes(settings.psbConfig?.printScaleModeDefault as any)
        ? (settings.psbConfig!.printScaleModeDefault as PsbPrintScaleMode)
        : 'fit_1_page';
    const defaultWaTemplate = useMemo(() => {
        const cleaned = stripPsbWaFooter(settings.psbConfig?.printWaTemplateDefault);
        return cleaned.length > 0 ? cleaned : DEFAULT_PSB_PRINT_WA_TEMPLATE;
    }, [settings.psbConfig?.printWaTemplateDefault]);

    const [paperSize, setPaperSize] = useState<'A4' | 'F4' | 'A5'>(defaultPaperSize);
    const [scaleMode, setScaleMode] = useState<PsbPrintScaleMode>(defaultScaleMode);
    const [tempatTtd, setTempatTtd] = useState<string>(defaultTempatTtd);
    const [colorMode, setColorMode] = useState<PsbPrintColorMode>(defaultColorMode);
    const [waTemplate, setWaTemplate] = useState<string>(defaultWaTemplate);
    const [isEditingWaTemplate, setIsEditingWaTemplate] = useState(false);
    const [isSavingDefault, setIsSavingDefault] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setPaperSize(defaultPaperSize);
            setScaleMode(defaultScaleMode);
            setTempatTtd(defaultTempatTtd);
            setColorMode(defaultColorMode);
            setWaTemplate(defaultWaTemplate);
        }
    }, [isOpen, defaultPaperSize, defaultScaleMode, defaultTempatTtd, defaultColorMode, defaultWaTemplate]);

    useEffect(() => {
        if (isOpen) {
            document.body.classList.add('modal-print-open');
            return () => {
                document.body.classList.remove('modal-print-open');
            };
        }
    }, [isOpen]);

    const items = useMemo(() => {
        const list =
            rawPendaftarList && rawPendaftarList.length > 0
                ? rawPendaftarList
                : rawPendaftar
                ? [rawPendaftar]
                : [];
        return list.map(p => healPendaftarRecord(p, settings));
    }, [rawPendaftar, rawPendaftarList, settings]);

    const handleSavePrintDefaults = async () => {
        setIsSavingDefault(true);
        try {
            await onUpdateSettings({
                ...settings,
                psbConfig: {
                    ...settings.psbConfig,
                    printPaperSizeDefault: paperSize,
                    printScaleModeDefault: scaleMode,
                    printTempatTtdDefault: tempatTtd.trim(),
                    printColorModeDefault: colorMode,
                    printWaTemplateDefault: stripPsbWaFooter(waTemplate) || DEFAULT_PSB_PRINT_WA_TEMPLATE,
                },
            });
            showToast('Pengaturan cetak & template pesan WA formulir disimpan sebagai default.', 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan pengaturan default cetak formulir.', 'error');
        } finally {
            setIsSavingDefault(false);
        }
    };

    const handleSaveWaTemplateOnly = async () => {
        setIsSavingDefault(true);
        try {
            await onUpdateSettings({
                ...settings,
                psbConfig: {
                    ...settings.psbConfig,
                    printWaTemplateDefault: stripPsbWaFooter(waTemplate) || DEFAULT_PSB_PRINT_WA_TEMPLATE,
                },
            });
            showToast('Template pesan konfirmasi WA pendaftaran disimpan sebagai default.', 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan template pesan WA.', 'error');
        } finally {
            setIsSavingDefault(false);
        }
    };

    if (!isOpen || items.length === 0) return null;

    const isBulk = items.length > 1;
    const firstPendaftar = items[0];
    const firstJenjang = settings.jenjang.find(j => j.id === firstPendaftar.jenjangId)?.nama || '-';
    const firstNoReg = firstPendaftar.nomorRegistrasi || getPsbRegistrationNumber(firstPendaftar, firstJenjang);

    const handlePrint = () => {
        const printOptions = {
            paperSize,
            orientation: 'portrait' as const,
            margin:
                scaleMode === 'fit_1_page'
                    ? undefined
                    : { top: 0.8, right: 1, bottom: 0.8, left: 1 }
        };

        if (isBulk) {
            printToPdfNative(
                'psb-print-form',
                `Formulir_PSB_Massal_${items.length}_Pendaftar_${getTodayIsoDateLocal()}`,
                printOptions
            );
        } else {
            const cleanName = (firstPendaftar.namaLengkap || 'Santri').replace(/[^a-zA-Z0-9_-]/g, '_');
            printToPdfNative('psb-print-form', `Formulir_PSB_${firstNoReg}_${cleanName}`, printOptions);
        }
    };

    const buildWaMessageFor = (pendaftar: Pendaftar) => {
        const jenjang = settings.jenjang.find(j => j.id === pendaftar.jenjangId)?.nama || '-';
        const noReg = pendaftar.nomorRegistrasi || getPsbRegistrationNumber(pendaftar, jenjang);
        const template = stripPsbWaFooter(waTemplate) || DEFAULT_PSB_PRINT_WA_TEMPLATE;
        const body = renderPsbTemplatePlaceholders(template, {
            namaPonpes: settings.namaPonpes || 'PONDOK PESANTREN',
            noReg,
            namaLengkap: pendaftar.namaLengkap || '-',
            jenjang,
            jalur: pendaftar.jalurPendaftaran || 'Reguler',
            status: pendaftar.status || '-',
            tanggalDaftar: formatIndonesianDateSafe(pendaftar.tanggalDaftar),
            namaWali: pendaftar.namaWali || pendaftar.namaAyah || pendaftar.namaIbu || '-',
            tahunAjaran: String(settings.psbConfig?.tahunAjaranAktif || new Date().getFullYear()),
            gelombang: String(pendaftar.gelombang || settings.psbConfig?.activeGelombang || '1'),
        });
        return appendPsbWaFooter(body);
    };

    const handleSendWa = (pendaftar: Pendaftar) => {
        const phone = getPendaftarPhone(pendaftar);
        const msg = buildWaMessageFor(pendaftar);
        const ok = openWhatsappChat(phone, msg);
        if (!ok) {
            showToast(
                'Nomor telepon/WhatsApp wali belum diisi atau tidak valid. Silakan lengkapi di Edit Pendaftar.',
                'error'
            );
        }
    };

    const WA_PLACEHOLDERS = [
        '{noReg}',
        '{namaLengkap}',
        '{jenjang}',
        '{jalur}',
        '{status}',
        '{tanggalDaftar}',
        '{namaWali}',
        '{tahunAjaran}',
        '{gelombang}',
        '{namaPonpes}',
    ];

    return createPortal(
        <div className="print-modal-target fixed inset-0 bg-black/60 z-[80] flex justify-center items-center p-2 sm:p-4 overflow-y-auto">
            <div className="print-modal-card bg-white rounded-2xl shadow-2xl w-full max-w-5xl flex flex-col max-h-[94vh] overflow-hidden my-auto border border-gray-200">
                {/* Modal Header */}
                <div className="p-4 border-b flex justify-between items-center bg-teal-800 text-white no-print">
                    <div className="flex items-center gap-3">
                        <i className="bi bi-file-earmark-text text-2xl text-teal-200"></i>
                        <div>
                            <h3 className="text-base sm:text-lg font-bold">
                                {isBulk
                                    ? `Cetak Massal Formulir Pendaftaran (F-PSB) — ${items.length} Pendaftar`
                                    : 'Lembar Formulir Pendaftaran Santri Baru (F-PSB)'}
                            </h3>
                            <p className="text-xs text-teal-100">
                                {isBulk
                                    ? `Setiap formulir pendaftar otomatis terpisah per halaman ${paperSize} vektor tajam saat dicetak`
                                    : `Dokumen formulir vektor tajam siap cetak ${paperSize} untuk arsip fisik panitia di lapangan`}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-teal-200 hover:text-white hover:bg-teal-700 transition-colors"
                        title="Tutup Modal"
                    >
                        <i className="bi bi-x-lg text-lg"></i>
                    </button>
                </div>

                {/* Control Action Bar (No Print) */}
                <div className="p-3 bg-teal-50 border-b border-teal-100 no-print flex flex-col gap-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        {isBulk ? (
                            <div className="text-gray-700 flex items-center gap-2">
                                <span className="bg-teal-700 text-white px-2.5 py-0.5 rounded-full font-bold text-[11px]">
                                    {items.length} Pendaftar Terpilih
                                </span>
                                <span className="text-gray-600 hidden md:inline">
                                    Gulir ke bawah untuk meninjau pratinjau tiap lembar formulir sebelum mencetak.
                                </span>
                            </div>
                        ) : (
                            <div className="text-gray-700 flex items-center gap-2">
                                <span className="font-semibold">Pendaftar:</span>
                                <span className="font-bold text-teal-900">{firstPendaftar.namaLengkap}</span>
                                <span className="bg-teal-100 text-teal-800 px-2 py-0.5 rounded font-mono font-bold text-[11px]">
                                    {firstNoReg}
                                </span>
                            </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setIsEditingWaTemplate(v => !v)}
                                className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 border transition-colors shadow-xs ${
                                    isEditingWaTemplate
                                        ? 'bg-emerald-100 border-emerald-400 text-emerald-950'
                                        : 'bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50'
                                }`}
                            >
                                <i className="bi bi-chat-square-text-fill"></i> Edit Pesan WA
                                <i className={`bi bi-chevron-${isEditingWaTemplate ? 'up' : 'down'} text-[10px]`}></i>
                            </button>
                            {!isBulk && (
                                <button
                                    type="button"
                                    onClick={() => handleSendWa(firstPendaftar)}
                                    className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg font-bold flex items-center gap-1.5 transition-colors shadow-xs"
                                >
                                    <i className="bi bi-whatsapp"></i> Kirim Bukti WA
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={handlePrint}
                                className="px-4 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-bold flex items-center gap-1.5 transition-colors shadow-xs"
                            >
                                <i className="bi bi-printer-fill"></i>{' '}
                                {isBulk ? `Cetak Semua (${items.length})` : `Cetak Formulir (${paperSize})`}
                            </button>
                        </div>
                    </div>

                    {/* Baris Pengaturan Tempat TTD, Ukuran Kertas, Zoom, Mode Warna & Simpan Default */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-teal-200/70">
                        <div className="flex flex-wrap items-center gap-2">
                            {/* Ukuran Kertas & Skala Vektor */}
                            <div className="flex items-center gap-1.5 bg-white border border-teal-200 rounded-lg px-2 py-1 shadow-2xs">
                                <i className="bi bi-file-earmark-medical text-teal-700"></i>
                                <select
                                    value={paperSize}
                                    onChange={e => setPaperSize(e.target.value as 'A4' | 'F4' | 'A5')}
                                    className="font-bold text-xs text-slate-800 bg-transparent outline-none cursor-pointer"
                                    title="Ukuran Kertas Cetak"
                                >
                                    <option value="A4">A4</option>
                                    <option value="F4">F4</option>
                                    <option value="A5">A5</option>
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

                            <label className="flex items-center gap-1.5 bg-white border border-teal-200 rounded-lg px-2.5 py-1 shadow-2xs">
                                <i className="bi bi-geo-alt-fill text-teal-700"></i>
                                <span className="font-semibold text-slate-600">Tempat TTD:</span>
                                <input
                                    type="text"
                                    value={tempatTtd}
                                    onChange={e => setTempatTtd(e.target.value)}
                                    placeholder="Contoh: Posko Panitia"
                                    className="font-semibold text-slate-900 bg-transparent outline-none w-32 sm:w-40"
                                />
                            </label>

                            <div className="flex items-center bg-white border border-teal-200 rounded-lg p-0.5 shadow-2xs">
                                <button
                                    type="button"
                                    onClick={() => setColorMode('color')}
                                    className={`px-2 py-1 rounded-md font-semibold flex items-center gap-1 transition-colors ${
                                        colorMode === 'color'
                                            ? 'bg-teal-700 text-white'
                                            : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                >
                                    <i className="bi bi-palette-fill"></i> Warna
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setColorMode('bw')}
                                    className={`px-2 py-1 rounded-md font-semibold flex items-center gap-1 transition-colors ${
                                        colorMode === 'bw'
                                            ? 'bg-slate-900 text-white'
                                            : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                >
                                    <i className="bi bi-circle-half"></i> B&amp;W
                                </button>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={handleSavePrintDefaults}
                            disabled={isSavingDefault}
                            className="px-3 py-1 bg-white hover:bg-teal-100 text-teal-900 border border-teal-300 rounded-lg font-bold flex items-center gap-1.5 transition-colors shadow-2xs disabled:opacity-50"
                            title="Simpan Ukuran Kertas, Zoom, Tempat TTD, Mode Warna dan Template Pesan WA ini sebagai bawaan otomatis"
                        >
                            <i className={`bi ${isSavingDefault ? 'bi-arrow-repeat animate-spin' : 'bi-bookmark-check-fill'}`}></i>
                            Set sebagai Default
                        </button>
                    </div>

                    {/* Panel Editor Pesan Konfirmasi WA (Collapsible) */}
                    {isEditingWaTemplate && (
                        <div className="bg-white border border-emerald-200 rounded-xl p-3 space-y-2.5 shadow-2xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <span className="font-bold text-slate-800">Template Pesan Konfirmasi WA Pendaftaran</span>
                                    <span className="ml-2 text-[11px] text-slate-500">
                                        Ubah atau tambahkan informasi tambahan sesuai kebutuhan pondok (mis. kontak, rekening, jadwal).
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => setWaTemplate(DEFAULT_PSB_PRINT_WA_TEMPLATE)}
                                        className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1"
                                    >
                                        <i className="bi bi-arrow-counterclockwise"></i> Reset Standar
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleSaveWaTemplateOnly}
                                        disabled={isSavingDefault}
                                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <i className="bi bi-bookmark-check-fill"></i> Simpan Default WA
                                    </button>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                                <span className="text-[10px] font-semibold text-slate-500 mr-1">Sisipkan variabel:</span>
                                {WA_PLACEHOLDERS.map(token => (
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
                                        Isi Template Pesan (tidak termasuk footer)
                                    </label>
                                    <textarea
                                        rows={7}
                                        value={waTemplate}
                                        onChange={e => setWaTemplate(e.target.value)}
                                        className="w-full border border-slate-300 border-b-0 rounded-t-lg p-2 text-[11px] font-mono text-slate-900 focus:ring-1 focus:ring-emerald-500 outline-none block"
                                        placeholder="Tulis isi pesan konfirmasi WA..."
                                    />
                                    <div
                                        className="w-full border border-slate-300 bg-slate-100 rounded-b-lg px-2.5 py-2 text-[10.5px] font-mono text-slate-500 select-none"
                                        title="Footer otomatis ini dikunci dan akan selalu disertakan di akhir pesan"
                                    >
                                        <div className="flex items-center gap-1 text-[9.5px] font-sans font-semibold text-slate-500 mb-1">
                                            <i className="bi bi-lock-fill text-slate-400"></i>
                                            Footer otomatis (dikunci, tidak dapat diubah)
                                        </div>
                                        <div className="whitespace-pre-wrap leading-tight">{PSB_WA_FOOTER_BLOCK}</div>
                                    </div>
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                        Pratinjau Pesan ({firstPendaftar.namaLengkap})
                                    </label>
                                    <div className="w-full h-[196px] overflow-y-auto whitespace-pre-wrap break-words bg-emerald-50/40 border border-emerald-200 rounded-lg p-2 text-[11px] text-slate-800">
                                        {buildWaMessageFor(firstPendaftar)}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Printable Document Container */}
                <div className="print-modal-scroll-wrapper flex-grow overflow-y-auto overflow-x-auto p-4 sm:p-6 bg-slate-200/70 flex flex-col items-center justify-start print:p-0 print:bg-white print:overflow-visible">
                    <div
                        ref={printAreaRef}
                        id="psb-print-form"
                        className="w-fit min-w-full flex flex-col items-center space-y-6 print:space-y-0 print:block print:w-full"
                    >
                        {items.map((pendaftar, idx) => (
                            <PsbApplicantVectorSheet
                                key={pendaftar.id}
                                pendaftar={pendaftar}
                                settings={settings}
                                paperSize={paperSize}
                                scaleMode={scaleMode}
                                tempatTtd={tempatTtd}
                                colorMode={colorMode}
                                isLastItem={idx === items.length - 1}
                            />
                        ))}
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};
