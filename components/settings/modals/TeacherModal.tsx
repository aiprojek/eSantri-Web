import React, { useState, useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../db';
import { TenagaPengajar, RiwayatJabatan, KetersediaanPengajar, Jenjang, Kelas, Rombel } from '../../../types';
import { useAppContext } from '../../../AppContext';
import { SignatureDropzone } from '../../common/SignatureDropzone';
import { findStrictTeacherTtdAsset } from '../../../utils/digitalAssetUtils';
import { generateSyncSafeId } from '../../../utils/idGenerator';
import { DateInput } from '../../common/DateInput';

export interface TeacherTtdPayload {
    action: 'upsert' | 'remove' | 'unchanged';
    base64Image?: string;
}

interface TeacherModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (teacher: TenagaPengajar, ttdPayload?: TeacherTtdPayload) => void;
    modalData: {
        mode: 'add' | 'edit';
        item?: TenagaPengajar;
    };
}

export const TeacherModal: React.FC<TeacherModalProps> = ({ isOpen, onClose, onSave, modalData }) => {
    const { showAlert, showToast, settings } = useAppContext();
    const { mode, item } = modalData;
    const [teacher, setTeacher] = useState<Partial<TenagaPengajar>>({});
    const digitalAssets = useLiveQuery(() => db.digitalAssets.filter(a => !a.deleted).toArray(), []) || [];
    const existingTtdAsset = useMemo(
        () => (mode === 'edit' && item ? findStrictTeacherTtdAsset(digitalAssets, item) : undefined),
        [digitalAssets, mode, item]
    );
    const [ttdBase64, setTtdBase64] = useState<string | null>(null);
    const [ttdDirty, setTtdDirty] = useState(false);

    const isNonPendidik = teacher.jenisPegawai === 'kependidikan';

    const days = [
        { val: 1, label: 'Senin' },
        { val: 2, label: 'Selasa' },
        { val: 3, label: 'Rabu' },
        { val: 4, label: 'Kamis' },
        { val: 5, label: 'Jumat' },
        { val: 6, label: 'Sabtu' },
        { val: 0, label: 'Ahad' },
    ];

    useEffect(() => {
        if (isOpen) {
            let defaultJenis: 'pendidik' | 'kependidikan' = 'pendidik';
            if (item?.jenisPegawai) {
                defaultJenis = item.jenisPegawai;
            } else if (item?.riwayatJabatan && item.riwayatJabatan.length > 0) {
                const jbt = (item.riwayatJabatan[0].jabatan || '').toLowerCase();
                if (jbt.includes('satpam') || jbt.includes('security') || jbt.includes('kasir') || jbt.includes('keuangan') || jbt.includes('tu') || jbt.includes('tata usaha') || jbt.includes('bk') || jbt.includes('konseling') || jbt.includes('kebersihan') || jbt.includes('dapur')) {
                    defaultJenis = 'kependidikan';
                }
            }

            setTeacher(item ? {
                ...item,
                jenisPegawai: defaultJenis,
                kategoriStaf: item.kategoriStaf || 'Tata Usaha (TU)',
            } : {
                nama: '',
                nip: '',
                telepon: '',
                email: '',
                status: 'Aktif',
                jenisPegawai: 'pendidik',
                kategoriStaf: 'Tata Usaha (TU)',
                riwayatJabatan: [{ id: generateSyncSafeId(), jabatan: 'Guru Mapel', tanggalMulai: new Date().toISOString().split('T')[0] }],
                ketersediaanPengajar: [],
                hariMasuk: [], 
                jamMasuk: [],
                availableRombelIds: [],
                availableKelasIds: [],
                kompetensiMapelIds: []
            });
            setTtdDirty(false);
        }
    }, [isOpen, item]);

    useEffect(() => {
        if (isOpen && !ttdDirty) {
            setTtdBase64(existingTtdAsset?.base64Image || null);
        }
    }, [isOpen, existingTtdAsset, ttdDirty]);

    // Group Mapel by Jenjang for Display
    const mapelByJenjang = useMemo(() => {
        return settings.jenjang.map(j => ({
            jenjang: j,
            mapel: settings.mataPelajaran.filter(m => m.jenjangId === j.id)
        })).filter(g => g.mapel.length > 0);
    }, [settings.jenjang, settings.mataPelajaran]);

    if (!isOpen) return null;

    const handleTeacherChange = <K extends keyof TenagaPengajar>(key: K, value: TenagaPengajar[K]) => {
        setTeacher(prev => ({ ...prev, [key]: value }));
    };

    const handleDayToggle = (dayVal: number) => {
        const currentDays = teacher.hariMasuk || [];
        if (currentDays.includes(dayVal)) {
            handleTeacherChange('hariMasuk', currentDays.filter(d => d !== dayVal));
        } else {
            handleTeacherChange('hariMasuk', [...currentDays, dayVal]);
        }
    };

    const handleJamToggle = (jamUrutan: number) => {
        const currentJams = teacher.jamMasuk || [];
        if (currentJams.includes(jamUrutan)) {
            handleTeacherChange('jamMasuk', currentJams.filter(j => j !== jamUrutan));
        } else {
            handleTeacherChange('jamMasuk', [...currentJams, jamUrutan]);
        }
    };

    const handleRombelToggle = (rombelId: number) => {
        const current = teacher.availableRombelIds || [];
        if (current.includes(rombelId)) {
            handleTeacherChange('availableRombelIds', current.filter(id => id !== rombelId));
        } else {
            handleTeacherChange('availableRombelIds', [...current, rombelId]);
        }
    };

    const handleKelasToggle = (kelasId: number) => {
        const current = teacher.availableKelasIds || [];
        if (current.includes(kelasId)) {
            handleTeacherChange('availableKelasIds', current.filter(id => id !== kelasId));
        } else {
            handleTeacherChange('availableKelasIds', [...current, kelasId]);
        }
    };

    const handleMapelToggle = (mapelId: number) => {
        const currentMapels = teacher.kompetensiMapelIds || [];
        if (currentMapels.includes(mapelId)) {
            handleTeacherChange('kompetensiMapelIds', currentMapels.filter(id => id !== mapelId));
        } else {
            handleTeacherChange('kompetensiMapelIds', [...currentMapels, mapelId]);
        }
    };

    const handleRiwayatChange = (index: number, field: keyof RiwayatJabatan, value: any) => {
        const updatedRiwayat = [...(teacher.riwayatJabatan || [])];
        updatedRiwayat[index] = { ...updatedRiwayat[index], [field]: value };
        handleTeacherChange('riwayatJabatan', updatedRiwayat);
    }

    const addRiwayat = () => {
        const newRiwayat: RiwayatJabatan = {
            id: generateSyncSafeId(),
            jabatan: '',
            tanggalMulai: new Date().toISOString().split('T')[0],
        };
        handleTeacherChange('riwayatJabatan', [...(teacher.riwayatJabatan || []), newRiwayat]);
    }

    const removeRiwayat = (index: number) => {
        const updatedRiwayat = (teacher.riwayatJabatan || []).filter((_, i) => i !== index);
        handleTeacherChange('riwayatJabatan', updatedRiwayat);
    }

    // --- NEW KETERSEDIAAN LOGIC ---
    const addKetersediaan = () => {
        const newKet: KetersediaanPengajar = {
            id: generateSyncSafeId(),
            jenjangId: 0,
            kelasId: 0,
            rombelId: 0
        };
        handleTeacherChange('ketersediaanPengajar', [...(teacher.ketersediaanPengajar || []), newKet]);
    }

    const updateKetersediaan = (index: number, field: keyof KetersediaanPengajar, value: number) => {
        const updated = [...(teacher.ketersediaanPengajar || [])];
        const item = { ...updated[index], [field]: value };
        
        // Reset children if parent changes
        if (field === 'jenjangId') {
            item.kelasId = 0;
            item.rombelId = 0;
        } else if (field === 'kelasId') {
            item.rombelId = 0;
        }
        
        updated[index] = item;
        handleTeacherChange('ketersediaanPengajar', updated);
    }

    const removeKetersediaan = (index: number) => {
        const updated = (teacher.ketersediaanPengajar || []).filter((_, i) => i !== index);
        handleTeacherChange('ketersediaanPengajar', updated);
    }

    const handleSave = () => {
        if (!teacher.nama?.trim()) {
            showAlert('Input Tidak Lengkap', 'Nama pegawai / tenaga pendidik tidak boleh kosong.');
            return;
        }
        
        const teacherToSave: TenagaPengajar = {
            id: item?.id || Date.now(),
            nama: teacher.nama || '',
            nip: teacher.nip?.trim() || undefined,
            telepon: teacher.telepon,
            email: teacher.email,
            status: teacher.status || 'Aktif',
            jenisPegawai: teacher.jenisPegawai || 'pendidik',
            kategoriStaf: teacher.kategoriStaf,
            kodeGuru: isNonPendidik ? undefined : teacher.kodeGuru,
            riwayatJabatan: teacher.riwayatJabatan || [],
            ketersediaanPengajar: isNonPendidik ? [] : (teacher.ketersediaanPengajar || []),
            hariMasuk: isNonPendidik ? [] : (teacher.hariMasuk || []),
            jamMasuk: isNonPendidik ? [] : (teacher.jamMasuk || []),
            availableRombelIds: isNonPendidik ? [] : (teacher.availableRombelIds || []),
            availableKelasIds: isNonPendidik ? [] : (teacher.availableKelasIds || []),
            kompetensiMapelIds: isNonPendidik ? [] : (teacher.kompetensiMapelIds || []),
            configGaji: item?.configGaji
        };

        let ttdPayload: TeacherTtdPayload = { action: 'unchanged' };
        if (ttdDirty) {
            if (ttdBase64) {
                ttdPayload = { action: 'upsert', base64Image: ttdBase64 };
            } else {
                ttdPayload = { action: 'remove' };
            }
        }
        onSave(teacherToSave, ttdPayload);
    }
    
    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex justify-center items-start p-4 overflow-y-auto">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl my-8 flex flex-col max-h-[90vh]">
                <div className="p-5 border-b flex justify-between items-center bg-gray-50 rounded-t-lg shrink-0">
                    <div>
                        <h3 className="text-lg font-semibold text-gray-800">
                            {mode === 'add' ? 'Tambah' : 'Edit'} {isNonPendidik ? 'Tenaga Kependidikan / Staf' : 'Tenaga Pendidik (Guru)'}
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                            {isNonPendidik 
                                ? 'Kelola data staf non-pengajar (TU, Kasir, Satpam, BK, dsb).' 
                                : 'Kelola data guru/asatidz dan penugasan pengajaran.'}
                        </p>
                    </div>
                    <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Tutup modal"><i className="bi bi-x-lg"></i></button>
                </div>
                
                <div className="p-6 space-y-6 overflow-y-auto flex-grow">
                    {/* PILIHAN JENIS PEGAWAI */}
                    <div className="bg-gray-50 p-3.5 rounded-xl border border-gray-200">
                        <label className="block mb-2 text-xs font-bold text-gray-600 uppercase tracking-wider">Kategori Kepegawaian</label>
                        <div className="grid grid-cols-2 gap-3">
                            <label className={`flex items-center gap-3 p-3 rounded-lg border-2 cursor-pointer transition-all ${
                                !isNonPendidik 
                                    ? 'border-teal-600 bg-teal-50/70 text-teal-900 shadow-sm' 
                                    : 'border-gray-200 bg-white hover:bg-gray-50 text-gray-600'
                            }`}>
                                <input 
                                    type="radio" 
                                    name="jenisPegawai" 
                                    value="pendidik" 
                                    checked={!isNonPendidik} 
                                    onChange={() => {
                                        handleTeacherChange('jenisPegawai', 'pendidik');
                                        if (teacher.riwayatJabatan?.length === 1 && !teacher.riwayatJabatan[0].jabatan) {
                                            handleRiwayatChange(0, 'jabatan', 'Guru Mapel');
                                        }
                                    }} 
                                    className="text-teal-600 focus:ring-teal-500" 
                                />
                                <div>
                                    <p className="font-bold text-sm flex items-center gap-1.5">
                                        <i className="bi bi-mortarboard-fill text-teal-600"></i> Tenaga Pendidik
                                    </p>
                                    <p className="text-[11px] text-gray-500">Guru, Ustadz/Ustadzah, Pengajar KBM</p>
                                </div>
                            </label>

                            <label className={`flex items-center gap-3 p-3 rounded-lg border-2 cursor-pointer transition-all ${
                                isNonPendidik 
                                    ? 'border-indigo-600 bg-indigo-50/70 text-indigo-900 shadow-sm' 
                                    : 'border-gray-200 bg-white hover:bg-gray-50 text-gray-600'
                            }`}>
                                <input 
                                    type="radio" 
                                    name="jenisPegawai" 
                                    value="kependidikan" 
                                    checked={isNonPendidik} 
                                    onChange={() => {
                                        handleTeacherChange('jenisPegawai', 'kependidikan');
                                        if (teacher.riwayatJabatan?.length === 1 && (!teacher.riwayatJabatan[0].jabatan || teacher.riwayatJabatan[0].jabatan === 'Guru Mapel')) {
                                            handleRiwayatChange(0, 'jabatan', teacher.kategoriStaf || 'Tata Usaha (TU)');
                                        }
                                    }} 
                                    className="text-indigo-600 focus:ring-indigo-500" 
                                />
                                <div>
                                    <p className="font-bold text-sm flex items-center gap-1.5">
                                        <i className="bi bi-person-gear text-indigo-600"></i> Tenaga Kependidikan / Staf
                                    </p>
                                    <p className="text-[11px] text-gray-500">TU, Bendahara/Kasir, BK, Satpam, dll</p>
                                </div>
                            </label>
                        </div>

                        {isNonPendidik && (
                            <div className="mt-3 pt-3 border-t border-gray-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block mb-1 text-xs font-semibold text-gray-700">Unit Kerja / Bidang Staf</label>
                                    <select 
                                        value={teacher.kategoriStaf || 'Tata Usaha (TU)'} 
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            handleTeacherChange('kategoriStaf', val);
                                            if (teacher.riwayatJabatan?.length === 1) {
                                                handleRiwayatChange(0, 'jabatan', val);
                                            }
                                        }} 
                                        className="bg-white border border-gray-300 text-gray-900 text-sm rounded-lg focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2"
                                    >
                                        <option value="Tata Usaha (TU)">Tata Usaha (TU) / Administrasi</option>
                                        <option value="Keuangan / Kasir">Keuangan / Bendahara / Kasir</option>
                                        <option value="Bimbingan Konseling (BK)">Bimbingan Konseling (BK) / Konselor</option>
                                        <option value="Pengasuhan / Asrama">Pengasuhan / Pembina Asrama</option>
                                        <option value="Keamanan / Satpam">Keamanan / Satpam / Pos Penjagaan</option>
                                        <option value="Perpustakaan">Perpustakaan</option>
                                        <option value="Kesehatan / UKS">Kesehatan / Poskestren / UKS</option>
                                        <option value="Sarana & Prasarana">Sarana & Prasarana / Logistik</option>
                                        <option value="Dapur & Konsumsi">Dapur & Konsumsi</option>
                                        <option value="Lainnya">Lainnya / Umum</option>
                                    </select>
                                </div>
                                <div className="flex items-center text-xs text-indigo-700 bg-indigo-50 p-2.5 rounded-lg border border-indigo-100">
                                    <i className="bi bi-info-circle-fill mr-2 text-base shrink-0"></i>
                                    <span>Staf non-pengajar tidak akan dimasukkan ke dalam penjadwalan KBM / jadwal pelajaran.</span>
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="md:col-span-2">
                            <label className="block mb-1 text-sm font-medium text-gray-700">Nama Lengkap</label>
                            <input 
                                type="text" 
                                value={teacher.nama || ''} 
                                onChange={(e) => handleTeacherChange('nama', e.target.value)} 
                                autoFocus 
                                className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg focus:ring-teal-500 focus:border-teal-500 block w-full p-2.5" 
                                placeholder={isNonPendidik ? "Contoh: Bpk. Bambang Sugiono" : "Contoh: Ust. Ahmad, S.Pd.I"} 
                            />
                        </div>
                        <div>
                            <label className="block mb-1 text-sm font-medium text-gray-700">NIP / NIY (Opsional)</label>
                            <input
                                type="text"
                                value={teacher.nip || ''}
                                onChange={(e) => handleTeacherChange('nip', e.target.value)}
                                className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg focus:ring-teal-500 focus:border-teal-500 block w-full p-2.5"
                                placeholder="Nomor Induk (Tampil di Rapor/SK)"
                            />
                        </div>
                        {!isNonPendidik && (
                            <div>
                                <label className="block mb-1 text-sm font-medium text-gray-700">Kode Guru (Opsional)</label>
                                <input type="text" value={teacher.kodeGuru || ''} onChange={(e) => handleTeacherChange('kodeGuru', e.target.value)} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg focus:ring-teal-500 focus:border-teal-500 block w-full p-2.5" placeholder="Contoh: AH, 01, dll (Untuk Jadwal)" />
                            </div>
                        )}
                        <div className={!isNonPendidik ? "md:col-span-2" : ""}>
                            <label className="block mb-1 text-sm font-medium text-gray-700">No. Telepon/WA</label>
                            <input type="tel" value={teacher.telepon || ''} onChange={(e) => handleTeacherChange('telepon', e.target.value)} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg focus:ring-teal-500 focus:border-teal-500 block w-full p-2.5" placeholder="Contoh: 08123456789" />
                        </div>
                    </div>

                    {/* KETERSEDIAAN PENGAJARAN (HANYA UNTUK PENDIDIK) */}
                    {!isNonPendidik && (
                    <div className="bg-teal-50 p-4 rounded-lg border border-teal-100 shadow-sm">
                        <div className="flex justify-between items-center mb-3">
                            <h4 className="text-sm font-bold text-teal-800 flex items-center gap-2">
                                <i className="bi bi-person-workspace text-teal-600"></i> Ketersediaan Pengajaran (Opsional)
                            </h4>
                            <button 
                                onClick={addKetersediaan}
                                className="text-[10px] bg-teal-600 text-white px-2 py-1 rounded hover:bg-teal-700 transition-colors flex items-center gap-1"
                            >
                                <i className="bi bi-plus-lg"></i> Tambah KBM
                            </button>
                        </div>
                        <p className="text-[10px] text-teal-600 mb-3 italic">Tentukan Marhalah & Rombel yang bisa diajar oleh pengajar ini.</p>
                        
                        <div className="space-y-2">
                            {teacher.ketersediaanPengajar?.map((ket, idx) => {
                                const availableKelas = settings.kelas.filter(k => k.jenjangId === ket.jenjangId);
                                const availableRombel = settings.rombel.filter(r => r.kelasId === ket.kelasId);
                                
                                return (
                                    <div key={ket.id} className="grid grid-cols-12 gap-2 p-2 bg-white rounded border border-teal-200 relative group animate-fade-in">
                                        <div className="col-span-11 grid grid-cols-3 gap-2">
                                            <select 
                                                value={ket.jenjangId} 
                                                onChange={e => updateKetersediaan(idx, 'jenjangId', parseInt(e.target.value))}
                                                className="text-xs bg-gray-50 border border-teal-100 rounded p-1.5"
                                            >
                                                <option value={0}>-- Marhalah --</option>
                                                {settings.jenjang.map(j => <option key={j.id} value={j.id}>{j.nama}</option>)}
                                            </select>
                                            <select 
                                                value={ket.kelasId} 
                                                onChange={e => updateKetersediaan(idx, 'kelasId', parseInt(e.target.value))}
                                                disabled={!ket.jenjangId}
                                                className="text-xs bg-gray-50 border border-teal-100 rounded p-1.5 disabled:opacity-50"
                                            >
                                                <option value={0}>-- Kelas --</option>
                                                {availableKelas.map(k => <option key={k.id} value={k.id}>{k.nama}</option>)}
                                            </select>
                                            <select 
                                                value={ket.rombelId} 
                                                onChange={e => updateKetersediaan(idx, 'rombelId', parseInt(e.target.value))}
                                                disabled={!ket.kelasId}
                                                className="text-xs bg-gray-50 border border-teal-100 rounded p-1.5 disabled:opacity-50"
                                            >
                                                <option value={0}>-- Rombel/Grup --</option>
                                                {availableRombel.map(r => <option key={r.id} value={r.id}>{r.nama}</option>)}
                                            </select>
                                        </div>
                                        <div className="col-span-1 flex justify-center items-center">
                                            <button 
                                                onClick={() => removeKetersediaan(idx)}
                                                className="text-red-400 hover:text-red-600 transition-colors"
                                            >
                                                <i className="bi bi-x-circle-fill"></i>
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                            
                            {(!teacher.ketersediaanPengajar || teacher.ketersediaanPengajar.length === 0) && (
                                <div className="text-center py-4 border border-dashed border-teal-200 rounded text-xs text-teal-400 bg-white/50">
                                    Belum ada batas ketersediaan. (Dapat mengajar di semua kelas)
                                </div>
                            )}
                        </div>
                    </div>
                    )}

                    <div className="pt-2 border-t mt-4 lg:grid lg:grid-cols-12 lg:gap-6 space-y-6 lg:space-y-0 text-white">
                        <div className="lg:col-span-12">
                            <div className="flex justify-between items-center mb-3">
                                 <h4 className="text-sm font-bold text-gray-700 flex items-center gap-2">
                                     <i className="bi bi-briefcase text-blue-600"></i> Riwayat & Tugas Jabatan
                                 </h4>
                                 <button onClick={addRiwayat} className="text-xs text-blue-600 hover:text-blue-800 font-bold bg-blue-50 px-2 py-1 rounded border border-blue-200 flex items-center gap-1 shadow-sm">
                                     <i className="bi bi-plus-lg"></i> Tambah Jabatan
                                 </button>
                            </div>
                            
                            <div className="space-y-4">
                                {teacher.riwayatJabatan?.map((riwayat, index) => {
                                    const availableRombels = settings.rombel.map(r => {
                                        const kelas = settings.kelas.find(k => k.id === r.kelasId);
                                        const jenjang = settings.jenjang.find(j => j.id === kelas?.jenjangId);
                                        return { ...r, label: `${jenjang?.nama || ''} ${kelas?.nama || ''} - ${r.nama}` };
                                    });

                                    return (
                                        <div key={index} className="p-4 border rounded-lg bg-gray-50 space-y-4 relative group hover:border-blue-300 transition-all border-gray-200">
                                            <button onClick={() => removeRiwayat(index)} className="absolute top-2 right-2 text-red-400 hover:text-red-600 opacity-0 group-hover:opacity-100 transition-opacity bg-white rounded-full p-1 shadow-sm border border-red-100" aria-label="Hapus riwayat jabatan"><i className="bi bi-trash-fill"></i></button>
                                            
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-gray-800">
                                                <div>
                                                    <label className="block mb-1 text-xs font-bold text-gray-600 uppercase tracking-wider">Pilih Jabatan</label>
                                                    <select 
                                                        value={riwayat.jabatan === 'Wali Kelas' || riwayat.jabatan === 'Guru Mapel' ? riwayat.jabatan : (riwayat.jabatan ? 'Lainnya' : '')} 
                                                        onChange={e => {
                                                            const val = e.target.value;
                                                            if (val === 'Lainnya') {
                                                                handleRiwayatChange(index, 'jabatan', '');
                                                            } else {
                                                                handleRiwayatChange(index, 'jabatan', val);
                                                            }
                                                        }}
                                                        className="bg-white border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5"
                                                    >
                                                        <option value="">-- Pilih Jabatan --</option>
                                                        <option value="Wali Kelas">Wali Kelas (Homeroom Teacher)</option>
                                                        <option value="Guru Mapel">Guru Mata Pelajaran</option>
                                                        <option value="Lainnya">Lainnya (Ketik Manual)</option>
                                                    </select>
                                                </div>

                                                {(riwayat.jabatan === 'Wali Kelas') && (
                                                    <div>
                                                        <label className="block mb-1 text-xs font-bold text-gray-600 uppercase tracking-wider">Pilih Rombel (Wali Kelas)</label>
                                                        <select 
                                                            value={riwayat.rombelId || ''} 
                                                            onChange={e => handleRiwayatChange(index, 'rombelId', e.target.value ? parseInt(e.target.value) : undefined)}
                                                            className="bg-white border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5"
                                                        >
                                                            <option value="">-- Pilih Rombel --</option>
                                                            {availableRombels.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                                                        </select>
                                                    </div>
                                                )}

                                                {(riwayat.jabatan === '' || (riwayat.jabatan !== 'Wali Kelas' && riwayat.jabatan !== 'Guru Mapel')) && (
                                                    <div>
                                                        <label className="block mb-1 text-xs font-bold text-gray-600 uppercase tracking-wider">Ketik Nama Jabatan</label>
                                                        <input 
                                                            type="text" 
                                                            value={riwayat.jabatan} 
                                                            onChange={e => handleRiwayatChange(index, 'jabatan', e.target.value)} 
                                                            className="bg-white border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5" 
                                                            placeholder="contoh: Mudir Marhalah, Bagian Keamanan, dsb" 
                                                        />
                                                    </div>
                                                )}
                                            </div>

                                            <div className="grid grid-cols-2 gap-3 text-gray-800">
                                                <div>
                                                    <label className="block mb-1 text-xs font-bold text-gray-600 uppercase tracking-wider">Tanggal Mulai</label>
                                                    <DateInput value={riwayat.tanggalMulai} onChange={e => handleRiwayatChange(index, 'tanggalMulai', e.target.value)} className="bg-white border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2" />
                                                </div>
                                                <div>
                                                    <label className="block mb-1 text-xs font-bold text-gray-600 uppercase tracking-wider">Tanggal Selesai</label>
                                                    <DateInput value={riwayat.tanggalSelesai || ''} onChange={e => handleRiwayatChange(index, 'tanggalSelesai', e.target.value)} className="bg-white border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2" placeholder="Masih Aktif" />
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                                {(!teacher.riwayatJabatan || teacher.riwayatJabatan.length === 0) && (
                                    <p className="text-center text-gray-400 text-xs py-6 border border-dashed rounded-lg bg-gray-50">Belum ada riwayat jabatan.</p>
                                )}
                            </div>
                        </div>
                    </div>

                    {!isNonPendidik && (
                    <details className="pt-4 border-t group">
                        <summary className="text-sm font-bold text-gray-500 cursor-pointer hover:text-gray-700 flex items-center justify-between">
                            <span>Opsi Lanjutan & Kompetensi Mapel</span>
                            <i className="bi bi-chevron-down transition-transform group-open:rotate-180"></i>
                        </summary>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-4 animate-fade-in">
                            {/* Hari Availability */}
                            <div className="bg-blue-50 p-3 rounded-lg border border-blue-200">
                                <label className="block mb-2 text-sm font-bold text-blue-800">Hari Masuk</label>
                                <div className="flex flex-wrap gap-2">
                                    {days.map(day => {
                                        const isSelected = (teacher.hariMasuk || []).includes(day.val);
                                        return (
                                            <button
                                                key={day.val}
                                                type="button"
                                                onClick={() => handleDayToggle(day.val)}
                                                className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${isSelected ? 'bg-blue-600 text-white border-blue-600 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
                                            >
                                                {day.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Jam Availability */}
                            <div className="bg-purple-50 p-3 rounded-lg border border-purple-200">
                                <label className="block mb-2 text-sm font-bold text-purple-800">Jam Masuk (Urutan)</label>
                                <div className="flex flex-wrap gap-2">
                                    {[1,2,3,4,5,6,7,8,9,10].map(jam => {
                                        const isSelected = (teacher.jamMasuk || []).includes(jam);
                                        return (
                                            <button
                                                key={jam}
                                                type="button"
                                                onClick={() => handleJamToggle(jam)}
                                                className={`w-8 h-8 rounded-md text-xs font-medium border transition-colors ${isSelected ? 'bg-purple-600 text-white border-purple-600 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
                                            >
                                                {jam}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Rombel & Kelas Availability OLD (HIDDEN IN SUMMARY BUT KEPT) */}
                            <div className="hidden">
                                {/* Keeping logic here but hidden from user as they asked for a simplified flow */}
                            </div>

                             {/* Kompetensi Mapel */}
                             <div className="bg-green-50 p-3 rounded-lg border border-green-200 md:col-span-2">
                                <label className="block mb-2 text-sm font-bold text-green-800">Kompetensi Mata Pelajaran</label>
                                <div className="max-h-40 overflow-y-auto pr-1 space-y-3">
                                    {mapelByJenjang.length > 0 ? mapelByJenjang.map(group => (
                                        <div key={group.jenjang.id}>
                                            <h5 className="text-[10px] font-bold text-gray-400 mb-1 uppercase border-b border-green-200 pb-1">{group.jenjang.nama}</h5>
                                            <div className="flex flex-wrap gap-2">
                                                {group.mapel.map(m => {
                                                    const isChecked = (teacher.kompetensiMapelIds || []).includes(m.id);
                                                    return (
                                                        <label key={m.id} className={`flex items-center gap-1.5 px-2 py-1 rounded text-[10px] cursor-pointer border transition-colors ${isChecked ? 'bg-green-600 text-white border-green-600' : 'bg-white text-gray-600 border-gray-300 hover:border-green-400'}`}>
                                                            <input 
                                                                type="checkbox" 
                                                                className="hidden" 
                                                                checked={isChecked} 
                                                                onChange={() => handleMapelToggle(m.id)} 
                                                            />
                                                            {isChecked && <i className="bi bi-check"></i>}
                                                            <span>{m.nama}</span>
                                                        </label>
                                                    )
                                                })}
                                            </div>
                                        </div>
                                    )) : <p className="text-xs text-gray-400 italic">Belum ada mata pelajaran.</p>}
                                </div>
                            </div>
                        </div>
                    </details>
                    )}

                    {/* TANDA TANGAN DIGITAL (TERINTEGRASI OTOMATIS KE DAFTAR ASET DIGITAL) */}
                    <div className="rounded-xl border border-teal-200 bg-teal-50/30 p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                            <div>
                                <h4 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                                    <i className="bi bi-pen-fill text-teal-600"></i>
                                    Tanda Tangan Digital (TTD)
                                </h4>
                                <p className="text-xs text-slate-600 mt-0.5">
                                    Otomatis tersimpan di <strong>Daftar Aset Digital</strong> dan langsung terhubung ke Rapor & Surat Menyurat sesuai jabatan pegawai ini.
                                </p>
                            </div>
                            {existingTtdAsset && !ttdDirty && (
                                <span className="text-[11px] font-medium text-teal-700 shrink-0 flex items-center gap-1">
                                    <i className="bi bi-check-circle-fill"></i> Terdaftar di Aset
                                </span>
                            )}
                        </div>
                        <SignatureDropzone
                            value={ttdBase64}
                            onChange={(next) => {
                                setTtdBase64(next);
                                setTtdDirty(true);
                            }}
                            label=""
                            compact
                            helperText="Seret & lepas (drag & drop) gambar TTD ke sini, klik pilih berkas, atau tempel (Ctrl+V). Tersedia fitur Hapus Background Putih otomatis."
                            onError={(msg) => showToast(msg, 'error')}
                        />
                    </div>
                </div>
                
                <div className="p-4 border-t flex justify-end space-x-2 bg-gray-50 rounded-b-lg shrink-0">
                    <button onClick={onClose} type="button" className="text-gray-500 bg-white hover:bg-gray-100 focus:ring-4 focus:outline-none focus:ring-blue-300 rounded-lg border border-gray-200 text-sm font-medium px-5 py-2.5 hover:text-gray-900 focus:z-10">Batal</button>
                    <button onClick={handleSave} type="button" className="text-white bg-teal-700 hover:bg-teal-800 focus:ring-4 focus:outline-none focus:ring-teal-300 font-medium rounded-lg text-sm px-5 py-2.5 text-center shadow-md">Simpan Data</button>
                </div>
            </div>
        </div>
    )
}
