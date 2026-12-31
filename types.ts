
export type Page = 
  | 'Dashboard' | 'Santri' | 'Absensi' | 'Tahfizh' | 'Akademik' | 'Kurikulum' | 'Rapor' | 'Sertifikat' | 'Sarpras' 
  | 'Kalender' | 'Perpustakaan' | 'Kesehatan' | 'BK' | 'BukuTamu' | 'DataMaster' 
  | 'Keuangan' | 'Keasramaan' | 'BukuKas' | 'Koperasi' | 'Surat' | 'PSB' 
  | 'PortalWali' | 'Pengaturan' | 'Laporan' | 'AuditLog' | 'WhatsApp' | 'SyncAdmin' | 'Tentang';

export const Page = {
  Dashboard: 'Dashboard',
  Santri: 'Santri',
  Absensi: 'Absensi',
  Tahfizh: 'Tahfizh',
  Akademik: 'Akademik',
  Kurikulum: 'Kurikulum',
  Rapor: 'Rapor',
  Sertifikat: 'Sertifikat',
  Sarpras: 'Sarpras',
  Kalender: 'Kalender',
  Perpustakaan: 'Perpustakaan',
  Kesehatan: 'Kesehatan',
  BK: 'BK',
  BukuTamu: 'BukuTamu',
  DataMaster: 'DataMaster',
  Keuangan: 'Keuangan',
  Keasramaan: 'Keasramaan',
  BukuKas: 'BukuKas',
  Koperasi: 'Koperasi',
  Surat: 'Surat',
  PSB: 'PSB',
  PortalWali: 'PortalWali',
  Pengaturan: 'Pengaturan',
  Laporan: 'Laporan',
  AuditLog: 'AuditLog',
  WhatsApp: 'WhatsApp',
  SyncAdmin: 'SyncAdmin',
  Tentang: 'Tentang'
} as const;

export type AccessLevel = 'none' | 'read' | 'write';

export interface UserPermissions {
    santri?: AccessLevel;
    psb?: AccessLevel;
    whatsapp?: AccessLevel;
    akademik?: AccessLevel;
    sertifikat?: AccessLevel;
    absensi?: AccessLevel;
    tahfizh?: AccessLevel;
    sarpras?: AccessLevel;
    kalender?: AccessLevel;
    perpustakaan?: AccessLevel;
    kesehatan?: AccessLevel;
    bk?: AccessLevel;
    bukutamu?: AccessLevel;
    datamaster?: AccessLevel;
    keuangan?: AccessLevel;
    keasramaan?: AccessLevel;
    bukukas?: AccessLevel;
    surat?: AccessLevel;
    laporan?: AccessLevel;
    auditlog?: AccessLevel;
    pengaturan?: AccessLevel;
    portalwali?: AccessLevel;
    koperasi?: AccessLevel;
    koperasi_manajer?: AccessLevel;
    syncAdmin?: boolean;
}

export interface User {
    id: number;
    username: string;
    passwordHash: string;
    fullName: string;
    email?: string;
    role: 'admin' | 'staff' | 'wali_kelas';
    permissions: UserPermissions;
    securityQuestion?: string;
    securityAnswerHash?: string;
    recoveryKeyHash?: string;
    isDefaultAdmin?: boolean;
    mustChangePassword?: boolean;
    mustSetupSecurity?: boolean;
    lastLogin?: string;
    permissionVersion?: number;
    deleted?: boolean;
    lastModified?: number;
}

export interface Alamat {
    detail: string;
    desaKelurahan?: string;
    kecamatan?: string;
    kabupatenKota?: string;
    provinsi?: string;
    kodePos?: string;
}

export interface Prestasi {
    id: number;
    jenis: string;
    tingkat: string;
    nama: string;
    tahun: number;
    penyelenggara: string;
}

export interface Pelanggaran {
    id: number;
    tanggal: string;
    jenis: 'Ringan' | 'Sedang' | 'Berat';
    deskripsi: string;
    tindakLanjut: string;
    pelapor: string;
}

export interface RiwayatStatus {
    id: number;
    status: 'Aktif' | 'Hiatus' | 'Lulus' | 'Keluar/Pindah' | 'Masuk' | 'Baru' | 'Diterima' | 'Cadangan' | 'Ditolak';
    tanggal: string;
    keterangan: string;
}

export interface Santri {
    id: number;
    nis: string;
    nisn?: string;
    nik?: string;
    namaLengkap: string;
    namaHijrah?: string;
    jenisKelamin: 'Laki-laki' | 'Perempuan';
    tempatLahir: string;
    tanggalLahir: string;
    kewarganegaraan: 'WNI' | 'WNA' | 'Keturunan';
    
    alamat: Alamat;
    
    // Orang Tua
    namaAyah: string;
    nikAyah?: string;
    statusAyah?: string;
    pekerjaanAyah?: string;
    pendidikanAyah?: string;
    penghasilanAyah?: string;
    teleponAyah?: string;
    alamatAyah?: Alamat;
    tanggalLahirAyah?: string;
    tempatLahirAyah?: string;

    namaIbu: string;
    nikIbu?: string;
    statusIbu?: string;
    pekerjaanIbu?: string;
    pendidikanIbu?: string;
    penghasilanIbu?: string;
    teleponIbu?: string;
    alamatIbu?: Alamat;
    tanggalLahirIbu?: string;
    tempatLahirIbu?: string;

    // Wali
    namaWali?: string;
    nikWali?: string;
    statusWali?: string; // Hubungan
    statusHidupWali?: string;
    pekerjaanWali?: string;
    pendidikanWali?: string;
    penghasilanWali?: string;
    teleponWali?: string;
    alamatWali?: Alamat;
    tanggalLahirWali?: string;
    tempatLahirWali?: string;

    // Akademik
    jenjangId: number;
    kelasId: number;
    rombelId: number;
    tanggalMasuk: string;
    tahunAjaranMasuk?: string; // Tahun ajaran masuk santri (mis. "2027/2028" dari PSB)
    status: 'Aktif' | 'Hiatus' | 'Lulus' | 'Keluar/Pindah' | 'Masuk' | 'Baru' | 'Diterima' | 'Cadangan' | 'Ditolak';
    tanggalStatus?: string;
    
    fotoUrl?: string;
    
    // Extra
    anakKe?: number;
    jumlahSaudara?: number;
    berkebutuhanKhusus?: string;
    riwayatPenyakit?: string;
    hobi?: string[];
    citaCita?: string;
    tinggiBadan?: number;
    beratBadan?: number;
    jarakKePondok?: string;
    
    jenisSantri: string; // Mondok - Baru etc.
    statusKeluarga?: string;
    
    sekolahAsal?: string;
    asalSekolah?: string;
    alamatSekolahAsal?: string;
    nomorIjazahSebelumnya?: string;
    tahunLulusSebelumnya?: string;
    
    namaPanggilan?: string;
    agama?: string;
    statusAnak?: string;
    golonganDarah?: string;
    gedungId?: number;
    kamarId?: number;
    halaqahId?: number;
    targetJuz?: number;
    telepon?: string;
    noHp?: string;
    noHpAyah?: string;
    noHpIbu?: string;
    noHpWali?: string;
    desaKelurahan?: string;
    kecamatan?: string;
    kabupatenKota?: string;
    kodePos?: string;

    catatan?: string; // Catatan khusus santri (format Markdown / teks terformat)
    customData?: string; // Data kustom JSON dari formulir pendaftaran PSB
    portalPin?: string; // PIN Portal Wali Santri (minimal 6 digit CSPRNG)

    riwayatStatus?: RiwayatStatus[];
    prestasi?: Prestasi[];
    pelanggaran?: Pelanggaran[];
    
    deleted?: boolean;
    lastModified?: number;
}

export interface Jenjang {
    id: number;
    nama: string;
    kode?: string;
    mudirId?: number;
    hariLibur?: number[]; // 0=Sunday
}

export interface Kelas {
    id: number;
    nama: string;
    jenjangId: number;
}

export interface Rombel {
    id: number;
    nama: string;
    kelasId: number;
    waliKelasId?: number; // TenagaPengajar ID
    waliKelasUserId?: number; // User ID for login access
    kapasitas?: number;
}

export interface ConfigGaji {
    gajiPokok: number;
    tunjanganJabatan: number;
    honorPerJam: number;
    tunjanganLain: number;
    potonganLain: number;
    bank?: string;
    noRekening?: string;
}

export interface RiwayatJabatan {
    id: number;
    jabatan: string;
    rombelId?: number; // Added for Wali Kelas link
    tanggalMulai: string;
    tanggalSelesai?: string;
    keterangan?: string; // For manual input "Lainnya"
}

export interface KetersediaanPengajar {
    id: number;
    jenjangId: number;
    kelasId: number;
    rombelId: number;
}

export type JenisPegawai = 'pendidik' | 'kependidikan';

export interface TenagaPengajar {
    id: number;
    nama: string;
    nip?: string;
    telepon?: string;
    email?: string;
    status?: string;
    jenisPegawai?: JenisPegawai; // 'pendidik' (Guru/Ustadz) atau 'kependidikan' (Staf/TU/BK/Kasir/Satpam/dll)
    kategoriStaf?: string; // e.g. 'Tata Usaha', 'Keuangan/Kasir', 'Bimbingan Konseling (BK)', 'Keamanan/Satpam', 'Pengasuhan/Asrama', 'Umum/Lainnya'
    kodeGuru?: string; // Kode guru untuk legenda jadwal
    riwayatJabatan: RiwayatJabatan[];
    ketersediaanPengajar?: KetersediaanPengajar[];
    hariMasuk?: number[]; // Days available (0=Ahad, 1=Senin, ...)
    jamMasuk?: number[]; // Jam Ke available (1, 2, 3, ...)
    availableRombelIds?: number[];
    availableKelasIds?: number[];
    kompetensiMapelIds?: number[];
    configGaji?: ConfigGaji;
}

export type RumpunMapel = 'Diniyah' | 'Umum' | 'Bahasa' | 'Tahfizh' | 'Muatan Lokal';

export interface MataPelajaran {
    id: number;
    nama: string;
    jenjangId: number;
    modul?: string;
    linkUnduh?: string;
    linkPembelian?: string;
    modulList?: string[];
    linkUnduhList?: string[];
    linkPembelianList?: string[];
    kkm?: number;
    rumpun?: RumpunMapel;
    kodeMapel?: string;
    alokasiJamDefault?: number; // Target alokasi jam tatap muka per pekan
    jamPerMinggu?: number; // Alias untuk alokasi jam per pekan
    targetBabSemester?: string[]; // Target pokok bahasan / silabus bab per semester
}

export interface Biaya {
    id: number;
    nama: string;
    jenis: 'Bulanan' | 'Sekali Bayar' | 'Cicilan';
    nominal: number;
    jenjangId?: number;
    tahunMasuk?: number;
    jumlahCicilan?: number;
    nominalCicilan?: number;
}

export interface GedungAsrama {
    id: number;
    nama: string;
    jenis: 'Putra' | 'Putri';
}

export interface Kamar {
    id: number;
    nama: string;
    gedungId: number;
    kapasitas: number;
    musyrifId?: number;
    ketuaKamarId?: number; // Santri ID (Rais Ghorfah / Ketua Kamar)
    lantai?: string | number; // Lantai 1, Lantai 2, etc.
    fasilitas?: string; // e.g. '4 Ranjang Susun, 8 Lemari, 2 Kipas Angin'
    kondisiFasilitas?: 'Baik' | 'Cukup' | 'Perlu Perbaikan';
    catatan?: string;
}

export interface InspeksiKamar {
    id: number;
    tanggal: string; // YYYY-MM-DD
    kamarId: number;
    skorKebersihan: number; // 0 - 100
    skorKerapian: number;   // 0 - 100
    skorKedisiplinan: number; // 0 - 100
    skorTotal: number;      // rata-rata 0 - 100
    predikat: 'Mumtaz' | 'Jayyid Jiddan' | 'Jayyid' | 'Maqbul' | 'Rasib';
    catatan?: string;
    musyrifPemeriksa?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface JurnalAsrama {
    id: number;
    tanggal: string; // YYYY-MM-DD
    waktu?: string;  // HH:mm
    gedungId?: number;
    kamarId?: number;
    santriId?: number;
    jenisKegiatan: 'Kebersihan' | 'Kedisiplinan' | 'Pembinaan' | 'Kunjungan Wali' | 'Kesehatan/P3K' | 'Lainnya';
    keterangan: string;
    tindakan?: string;
    musyrifId?: number;
    namaMusyrif?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface KelompokHalaqah {
    id: number;
    nama: string;
    muhaffizhId?: number; // TenagaPengajar ID
    targetJuz?: number;
    lokasi?: string;
    keterangan?: string;
    santriIds?: number[];
}

export interface NisJenjangConfig {
    jenjangId: number;
    method: 'custom' | 'global' | 'dob';
    format: string;
    prefix: string;
    useYearPrefix: boolean;
    useJenjangCode: boolean;
    startNumber: number;
    padding: number;
}

export interface NisSettings {
    useIndependentSettings: boolean;
    generationMethod: 'custom' | 'global' | 'dob';
    format: string;
    jenjangConfig: NisJenjangConfig[];
    masehiYearSource: 'auto' | 'manual';
    manualMasehiYear: number;
    hijriahYearSource: 'auto' | 'manual';
    manualHijriahYear: number;
    globalPrefix: string;
    globalUseYearPrefix: boolean;
    globalUseJenjangCode: boolean;
    globalStartNumber: number;
    globalPadding: number;
    dobFormat: 'YYYYMMDD' | 'DDMMYY' | 'YYMMDD';
    dobSeparator: string;
    dobUseJenjangCode: boolean;
    dobPadding: number;
}

export type SyncModelType = 'none' | 'realtime' | 'hub_spoke';

export type SyncProvider = 
    | 'none' 
    // Real-Time Live Sync:
    | 'firebase' 
    | 'supabase' 
    | 'cloudflare_d1'
    // Hub & Spoke (Offline-First / Batch):
    | 'cloudflare_r2' 
    | 'dropbox' 
    | 'webdav';

export type AuditLogSyncIntervalMinutes = 0 | 10 | 15 | 30;

export interface CloudSyncConfig {
    provider: SyncProvider;
    syncModel?: SyncModelType;
    role?: 'hub' | 'spoke';
    dropboxAppKey?: string;
    dropboxAppSecret?: string; // New field for Secret
    dropboxRefreshToken?: string;
    dropboxToken?: string;
    dropboxTokenExpiresAt?: number;
    webdavUrl?: string;
    webdavUsername?: string;
    webdavPassword?: string;
    firebasePairedTenantId?: string; // New field for Firebase Multi-User
    firebaseApiKey?: string;
    firebaseAuthDomain?: string;
    firebaseProjectId?: string;
    firebaseAppId?: string;
    firebaseDatabaseId?: string;
    // Cloudflare R2 (Hub & Spoke via Worker API - Fase R)
    r2WorkerUrl?: string;
    r2StaffKey?: string;
    r2AdminKey?: string;
    /** @deprecated Digantikan oleh r2WorkerUrl + r2StaffKey/r2AdminKey via Worker R2 */
    r2AccountId?: string;
    /** @deprecated Digantikan oleh r2WorkerUrl + r2StaffKey/r2AdminKey via Worker R2 */
    r2AccessKeyId?: string;
    /** @deprecated Digantikan oleh r2WorkerUrl + r2StaffKey/r2AdminKey via Worker R2 */
    r2SecretAccessKey?: string;
    /** @deprecated Digantikan oleh r2WorkerUrl + r2StaffKey/r2AdminKey via Worker R2 */
    r2BucketName?: string;
    /** @deprecated Digantikan oleh r2WorkerUrl + r2StaffKey/r2AdminKey via Worker R2 */
    r2Endpoint?: string;
    /** @deprecated Tidak digunakan dalam sinkron data */
    r2PublicUrl?: string;
    // Supabase (Real-Time PostgreSQL Database - Fase S)
    supabaseUrl?: string;
    supabaseAnonKey?: string;
    supabasePairedTenantId?: string;
    supabaseMemberRole?: 'owner' | 'admin' | 'staff' | 'viewer';
    supabaseMemberLabel?: string;
    /** @deprecated Sync v1 memakai tabel tetap esantri_* dengan isolasi tenant_id */
    supabaseTablePrefix?: string;
    // Cloudflare D1 (Real-Time Database via Worker API - Fase D)
    d1WorkerUrl?: string;
    d1OwnerKey?: string;
    d1MemberKey?: string;
    d1TenantId?: string;
    d1MemberRole?: 'owner' | 'admin' | 'staff' | 'viewer';
    d1MemberLabel?: string;
    /** @deprecated Legacy single token; dipetakan sebagai member/owner key fallback bila d1OwnerKey/d1MemberKey kosong */
    d1ApiToken?: string;
    d1DatabaseName?: string;
    // Metadata & Notifications
    lastSync?: string;
    lastPushAt?: string;
    lastPullAt?: string;
    masterVersionTag?: string;
    masterVersionTimestamp?: string;
    autoSync?: boolean;
    auditLogSyncIntervalMinutes?: AuditLogSyncIntervalMinutes;
    portalEnabled?: boolean;
    adminNotifyName?: string;
    adminNotifyWhatsapp?: string;
    adminNotifyTelegram?: string;
}

export type BackupFrequency = 'daily' | 'weekly' | 'never';

export interface BackupConfig {
    frequency: BackupFrequency;
    lastBackup?: string;
}

export type AiProvider = 'pollinations' | 'openai' | 'gemini' | 'openrouter';

export interface AiConfig {
    provider: AiProvider;
    preferByok: boolean;
    openaiApiKey?: string;
    openaiModel?: string;
    openaiImageModel?: string;
    geminiApiKey?: string;
    geminiModel?: string;
    openrouterApiKey?: string;
    openrouterModel?: string;
    openrouterAutoFreeFallback?: boolean;
    openrouterFreeModelPool?: string[];
    enablePosterImageGeneration?: boolean;
    openaiLastTestAt?: string;
    openaiLastTestOk?: boolean;
    geminiLastTestAt?: string;
    geminiLastTestOk?: boolean;
    openrouterLastTestAt?: string;
    openrouterLastTestOk?: boolean;
}

export interface JamPelajaran {
    id: number;
    urutan: number;
    jamMulai: string;
    jamSelesai: string;
    jenis: 'KBM' | 'Istirahat' | 'Sholat' | 'Lainnya';
    jenjangId: number;
}

// PSB Types
export type PsbDesignStyle = 'classic' | 'modern' | 'bold' | 'dark' | 'ceria';
export type PsbFieldType = 'text' | 'paragraph' | 'markdown' | 'date' | 'number' | 'radio' | 'checkbox' | 'select' | 'file' | 'section' | 'statement';
export type PsbSubmissionMethod = 'whatsapp' | 'google_sheet' | 'hybrid' | 'portal';

export interface PsbCustomField {
    id: string;
    type: PsbFieldType;
    label: string;
    required: boolean;
    options?: string[]; // for radio/checkbox/select
    hint?: string; // Petunjuk / format pengisian di bawah pertanyaan
    defaultValue?: string;
    placeholder?: string;
}

export type PsbCloudProvider = 'gas' | 'cloudflare_d1' | 'cloudflare_r2' | 'supabase';

export interface PsbFormTemplate {
    id: string;
    name: string;
    tahunAjaranAktif?: string;
    gelombang?: number;
    targetJenjangId?: number;
    designStyle?: PsbDesignStyle;
    activeFields: string[];
    requiredStandardFields?: string[];
    requiredDocuments: string[];
    customFields?: PsbCustomField[];
    submissionMethod?: PsbSubmissionMethod;
    backendProvider?: PsbCloudProvider;
    googleScriptUrl?: string;
    cloudApiKey?: string;
    cloudPublicKey?: string;
    cloudAdminKey?: string;
    driveFolderId?: string;
    supabaseBucket?: string;
    pinnedE2eeFingerprint?: string;
    fieldHints?: Record<string, string>;
    biayaPendaftaran?: number;
    infoRekening?: string;
    pesanSukses?: string;
    registrationDeadline?: string;
    registrationDeadlineTime?: string; // HH:mm (opsional; kosong = 23:59)
    nomorHpAdmin?: string;
}

export interface PsbPosterTemplate {
    id: string;
    name: string;
    style: PsbDesignStyle;
    ratio: string;
    customInfo: string;
    details: string;
    generatedPrompt?: string;
}

export interface PsbConfig {
    tahunAjaranAktif: string;
    targetKuota: number;
    nomorHpAdmin: string;
    pesanSukses: string;
    activeGelombang: number;
    biayaPendaftaran: number;
    infoRekening: string;
    targetJenjangId?: number;
    activeFields: string[];
    requiredStandardFields?: string[];
    requiredDocuments: string[];
    designStyle?: PsbDesignStyle;
    posterTitle?: string;
    posterSubtitle?: string;
    posterInfo?: string;
    customFields?: PsbCustomField[];
    templates?: PsbFormTemplate[];
    posterTemplates?: PsbPosterTemplate[];
    submissionMethod?: PsbSubmissionMethod;
    backendProvider?: PsbCloudProvider;
    googleScriptUrl?: string;
    cloudApiKey?: string;
    cloudPublicKey?: string;
    cloudAdminKey?: string;
    driveFolderId?: string;
    supabaseBucket?: string;
    pinnedE2eeFingerprint?: string;
    registrationDeadline?: string;
    registrationDeadlineTime?: string; // HH:mm (opsional; kosong = 23:59)
    fieldHints?: Record<string, string>;
    namaAdminPsb?: string;
    jabatanAdminPsb?: string;
    namaPimpinanPsb?: string;
    jabatanPimpinanPsb?: string;
    kotaSuratPsb?: string;
    nomorSuratPengumumanPsb?: string;
    formatNomorSuratPsb?: 'hybrid' | 'panitia' | 'tu';
    printTempatTtdDefault?: string;
    printColorModeDefault?: 'color' | 'bw';
    printPaperSizeDefault?: 'A4' | 'F4' | 'A5';
    printScaleModeDefault?: 'fit_1_page' | 'auto' | '95' | '90' | '85' | '80' | '75';
    printWaTemplateDefault?: string;
    examCardTempatDefault?: string;
    examCardTanggalDefault?: string;
    examCardColorModeDefault?: 'color' | 'bw';
    examCardTataTertibDefault?: string;
    examCardTataTertibTitleDefault?: string;
    examCardShowTataTertibDefault?: boolean;
    examCardShowVerifikasiDefault?: boolean;
    examCardVerifikasiTitleDefault?: string;
    examCardVerifikasiItemsDefault?: PsbExamCardVerifikasiItem[];
    examCardWaTemplateDefault?: string;
    examCardPaperSizeDefault?: 'A4' | 'F4' | 'A5';
    examCardScaleModeDefault?: 'fit_1_page' | 'auto' | '95' | '90' | '85' | '80' | '75';
    examCardTanggalUjianDefault?: string;
    examCardRuangUjianDefault?: string;
    acceptanceWaTemplateDefault?: string;
    cadanganWaTemplateDefault?: string;
    ditolakWaTemplateDefault?: string;
    archives?: PsbArchiveRecord[];
    writtenTestConfig?: PsbWrittenTestConfig;
}

export type PsbWrittenTestQuestionType = 'multiple_choice' | 'multiple_select' | 'true_false' | 'essay' | 'matching';

export interface PsbWrittenTestMatchingPair {
    id: string;
    left: string;
    right: string;
}

export interface PsbWrittenTestQuestion {
    id: string;
    type: PsbWrittenTestQuestionType;
    prompt: string;
    points: number;
    section?: string; // Judul bagian / kelompok soal opsional (mis. "Bagian A: Pilihan Ganda")
    stimulus?: string; // Teks bacaan / kutipan / ayat pengantar soal opsional
    imageDataUrl?: string; // Gambar soal opsional (data URL terkompresi atau URL HTTPS)
    imageCaption?: string; // Keterangan gambar opsional
    options?: string[];
    correctOptionIndex?: number; // Disimpan hanya di sisi admin, tidak pernah masuk ke HTML peserta
    correctOptionIndices?: number[]; // Kunci PG Kompleks (beberapa jawaban benar), hanya sisi admin
    trueFalseAnswer?: boolean; // Kunci Benar/Salah (true = Benar, false = Salah), hanya sisi admin
    matchingPairs?: PsbWrittenTestMatchingPair[]; // Pasangan left-right benar disimpan hanya di sisi admin
    essayKeyNote?: string; // Panduan/rubrik koreksi manual admin
    essayLines?: number; // Override jumlah baris jawab cetak untuk soal isian ini
}

export interface PsbWrittenTestTemplate {
    id: string;
    name: string;
    tahunAjaranAktif?: string;
    gelombang?: number;
    targetJenjangId?: number;
    designStyle?: PsbDesignStyle;
    instructions?: string;
    durationMinutes?: number; // Opsional; 0 atau undefined = tanpa timer
    shuffleQuestions?: boolean;
    shuffleOptions?: boolean;
    optionsColumns?: 'auto' | 1 | 2; // Tata letak pilihan ganda pada cetak & pratinjau
    passingScore?: number; // KKM 0-100
    targetScoreField?: PsbNilaiUjianScoreKey;
    submissionMethod?: PsbSubmissionMethod;
    // Opsional khusus HTML online (tidak ditampilkan di cetak luring)
    activeWindowEnabled?: boolean;
    activeStartDate?: string; // ISO YYYY-MM-DD
    activeStartTime?: string; // HH:mm
    activeEndDate?: string; // ISO YYYY-MM-DD
    activeEndTime?: string; // HH:mm
    antiLeaveEnabled?: boolean;
    antiLeaveMaxWarnings?: number; // 0 = langsung kirim, 1+ = beri N kali peringatan lalu kirim otomatis
    questions: PsbWrittenTestQuestion[];
}

export interface PsbWrittenTestSubmission {
    id: string;
    testId: string;
    testName: string;
    tahunAjaran?: string;
    submittedAt: string;
    source: 'cloud' | 'manual' | 'wa_import';
    nomorRegistrasi?: string;
    namaLengkap: string;
    tanggalLahir?: string;
    noHp?: string;
    matchedPendaftarId?: number;
    answers: Record<string, string | Record<string, string>>;
    essayScores: Record<string, number>;
    autoScoreEarned: number;
    autoScoreMax: number;
    essayScoreEarned: number;
    essayScoreMax: number;
    totalEarned: number;
    totalMax: number;
    finalScore: number; // Skala 0-100
    gradingStatus: 'selesai' | 'menunggu_koreksi';
    passStatus: 'belum' | 'lulus' | 'tidak_lulus';
    manualOverrideScore?: number;
    catatanPenguji?: string;
    submitReason?: 'manual' | 'timeout' | 'schedule_end' | 'tab_leave' | 'page_close';
    leaveWarningCount?: number;
    appliedToPendaftarAt?: string;
    appliedPendaftarId?: number;
    needsReapply?: boolean;
}

export type PsbWrittenTestWaMode = 'online' | 'offline';

export interface PsbWrittenTestWaSentLog {
    mode: PsbWrittenTestWaMode;
    sentAt: string; // ISO string
    testId?: string;
    phone?: string;
}

export interface PsbWrittenTestWaSettings {
    mode: PsbWrittenTestWaMode;
    autoMatchByJenjang?: boolean; // Default true: cocokkan paket soal & link berdasarkan jenjang peserta
    selectedTestId?: string; // Paket soal pilihan manual atau fallback jika jenjang belum punya paket khusus
    onlineLink?: string; // Legacy fallback single link
    onlineLinksByTestId?: Record<string, string>; // Link tes online per template.id (anti salah kirim antar jenjang)
    onlineMessageTemplate?: string;
    offlineDate?: string; // ISO YYYY-MM-DD
    offlineTime?: string; // HH:mm
    offlineLocation?: string;
    offlineNotes?: string;
    offlineMessageTemplate?: string;
    sentLogs?: Record<string, PsbWrittenTestWaSentLog>; // Key: `${pendaftarId}::${testId}` (legacy: `${pendaftarId}`)
}

export interface PsbWrittenTestConfig {
    activeTestId?: string;
    passingScoreDefault?: number;
    templates: PsbWrittenTestTemplate[];
    submissions: PsbWrittenTestSubmission[];
    waSettings?: PsbWrittenTestWaSettings;
}

export type PsbNilaiUjianScoreKey = 'bacaQuran' | 'tahfizh' | 'akademik' | 'wawancara' | 'none';

export interface PsbExamCardVerifikasiItem {
    label: string;
    scoreKey?: PsbNilaiUjianScoreKey;
}

export interface PsbArchiveRecord {
    id: string;
    type: 'pengumuman-sk' | 'laporan-rekapitulasi';
    tahunAjaran: string;
    gelombang?: string;
    nomorSurat?: string;
    tanggalArsip: string;
    totalPendaftar: number;
    diterima: number;
    cadangan: number;
    ditolak: number;
    summaryByJenjang: { id?: number; name: string; count: number; l: number; p: number }[];
    summaryByJalur?: { name: string; count: number }[];
    adminName?: string;
    pimpinanName?: string;
    catatan?: string;
}

export type AcademicYearCalendarType = 'Masehi' | 'Hijriah';

export interface AcademicYearConfig {
    id: string;
    labelMasehi: string;
    masehiStartMonth: number;
    masehiStartYear: number;
    masehiEndMonth: number;
    masehiEndYear: number;
    hijriEnabled?: boolean;
    labelHijriah?: string;
    hijriStartMonth?: number;
    hijriStartYear?: number;
    hijriEndMonth?: number;
    hijriEndYear?: number;
    isActive: boolean;
    semesterAktif?: 'Ganjil' | 'Genap';
    status?: 'Aktif' | 'Mendatang' | 'Arsip';
}

export type PageFitCount = 'auto' | number;

export interface RaporSheet {
    id: string;
    name: string;
    customTitle?: string; // Judul cetak resmi dokumen (bisa 1-3 baris teks), e.g. "RAPOR HASIL BELAJAR\nMDTA AL-HIKMAH\nSEMESTER GANJIL"
    rowCount: number;
    colCount: number;
    cells: GridCell[][];
    paperSize?: 'A4' | 'F4';
    orientation?: 'portrait' | 'landscape';
    showJudul?: boolean;
    showBiodataHeader?: boolean;
    fitToPage?: boolean;
    fitWidthPages?: PageFitCount;  // Fit lebar ke X halaman ('auto' = lanjut halaman samping, 1..4 = paksa X halaman)
    fitHeightPages?: PageFitCount; // Fit tinggi ke Y halaman ('auto' = oper sisa ke halaman bawah, 1..5 = paksa Y halaman)
    repeatHeaderRows?: boolean;    // Ulangi baris judul tabel pada halaman lanjutan (Halaman 2, dst.)
    printScale?: number | 'auto';
    marginMode?: 'normal' | 'narrow' | 'none';
}

export type CustomSignatoryMode = 'global' | 'per_rombel' | 'halaqah';

export interface RaporCustomSignatory {
    id: string;
    slot: number; // 1 = $NAMA_PENGAMPU / $TTD_PENGAMPU, 2 = $NAMA_PENGAMPU_2 / $TTD_PENGAMPU_2, dst.
    label: string; // Contoh: "Pengampu Hafalan Hadits", "Musyrif Mutun", "Koordinator Tahfizh"
    mode: CustomSignatoryMode;
    defaultTeacherId?: number; // Digunakan pada mode 'global', atau cadangan jika rombel belum dipetakan
    rombelTeacherMap?: Record<string, number>; // Peta String(rombelId) -> teacherId untuk mode 'per_rombel'
}

export interface RaporTemplate {
    id: string;
    name: string;
    customTitle?: string; // Judul cetak default dokumen (bisa 1-3 baris teks)
    jenjangId?: number; // Lock to specific Marhalah
    kelasId?: number;   // Lock to specific Kelas
    rombelId?: number;  // Lock to specific Rombel
    customSignatories?: RaporCustomSignatory[]; // Konfigurasi Pengampu / Guru Khusus (Global / Per Rombel / Halaqah)
    rowCount: number;
    colCount: number;
    cells: GridCell[][];
    sheets?: RaporSheet[]; // Multi-sheet / Multi-worksheet support
    activeSheetId?: string;
    lastModified: string;
    showJudul?: boolean;
    showBiodataHeader?: boolean;
    paperSize?: 'A4' | 'F4';
    orientation?: 'portrait' | 'landscape';
    fitToPage?: boolean;
    fitWidthPages?: PageFitCount;
    fitHeightPages?: PageFitCount;
    repeatHeaderRows?: boolean;
    printScale?: number | 'auto';
    marginMode?: 'normal' | 'narrow' | 'none';
}

export type RaporColumnType = 'label' | 'data' | 'input' | 'formula' | 'dropdown';
export type RaporInputMode = 'auto' | 'number' | 'text';

export interface StempelOverlayConfig {
    enabled: boolean;
    source?: 'auto' | 'ponpes' | 'marhalah' | string;
    position?: 'left' | 'center' | 'right';
    size?: 'sm' | 'md' | 'lg';
    showWhenTtdEmpty?: boolean;
}

export interface GridCell {
    id: string;
    row: number;
    col: number;
    value: string;
    type: RaporColumnType;
    inputMode?: RaporInputMode;
    stempelOverlay?: StempelOverlayConfig;
    colSpan?: number;
    rowSpan?: number;
    width?: number;
    height?: number;
    key?: string; // For input/data mapping
    options?: string[]; // For dropdown
    align?: 'left' | 'center' | 'right';
    borders?: { top: boolean; right: boolean; bottom: boolean; left: boolean };
    hidden?: boolean;
    bold?: boolean;
    italic?: boolean;
    backgroundColor?: string;
    color?: string;
    fontSize?: number;
    verticalAlign?: 'top' | 'middle' | 'bottom';
    textWrap?: 'wrap' | 'float' | 'clip';
    textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize' | 'sentence';
    decimalPlaces?: number;
}

export interface PortalContact {
    id: string;
    label: string;
    value: string;
    icon: string;
}

export interface PortalAnnouncementPost {
    id: string;
    title: string;
    content: string;
    publishedAt: string;
    isPublished: boolean;
}

export type PortalProvider = 'gas' | 'cloudflare' | 'firebase' | 'supabase' | 'standalone';

export interface PortalConfig {
    enabled: boolean;
    provider?: PortalProvider;
    portalId?: string;
    // Google Apps Script (GAS)
    gasEndpoint?: string;
    gasApiKey?: string;
    gasPublicKey?: string;
    gasAdminKey?: string;
    // Cloudflare Pages / Worker (D1/KV)
    cloudflareWorkerUrl?: string;
    cloudflareApiKey?: string;
    // Firebase Firestore
    firebaseCollection?: string;
    // Supabase (PostgreSQL REST)
    supabaseUrl?: string;
    supabaseAnonKey?: string;
    supabaseTable?: string;
    // Tema & Modul
    portalRequirePin?: boolean;
    theme: 'teal' | 'blue' | 'indigo' | 'slate' | 'rose' | 'emerald' | 'cyan';
    showFinance: boolean;
    showAcademic: boolean;
    showAttendance: boolean;
    showTahfizh: boolean;
    showHealth: boolean;
    showLibrary: boolean;
    welcomeMessage: string;
    announcement: string;
    announcementPosts?: PortalAnnouncementPost[];
    contacts: PortalContact[];
    customLinks: { label: string; url: string }[];
    baseUrl?: string;
    standalonePublicUrl?: string;
    useStandaloneUrl?: boolean;
    lastSyncedAt?: string;
    lastSyncedSantriCount?: number;
    lastSyncedCount?: number;
    lastPayloadSize?: number;
}

export interface WaTemplate {
    id: string;
    name: string;
    content: string;
    audience?: 'santri' | 'psb' | 'all';
    lastModified?: number;
}

export type WaGatewayProvider = 'manual' | 'fonnte' | 'wablas' | 'custom';

export interface WaGatewayConfig {
    provider: WaGatewayProvider;
    apiKey?: string;
    endpointUrl?: string;
    senderNumber?: string;
    autoSendReceipt?: boolean;
    autoSendInvoice?: boolean;
}

export interface DigitalAsset {
    id: string;
    type: 'ttd' | 'stempel' | 'kop' | 'lainnya';
    namaPemilik: string;
    jabatan: string;
    guruId?: number;
    jenjangId?: number;
    systemRole?: 'logo_ponpes' | 'logo_yayasan' | 'stempel_ponpes' | 'kop_utama';
    base64Image: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface RaporCloudConfig {
    backendProvider?: 'gas' | 'cloudflare_d1' | 'supabase' | 'cloudflare_r2';
    googleScriptUrl?: string;
    customEndpoint?: string;
    apiKey?: string;
    submissionMethod?: 'whatsapp' | 'google_sheet' | 'hybrid';
    waDestination?: string;
    tabMode?: 'per_rombel' | 'per_jenjang' | 'per_file';
    updatedAt?: string;
    lastSyncedAt?: string;
    lastSyncedStudents?: number;
    lastPurgedAt?: string;
}

export interface E2eeModuleToggles {
    sync: boolean;
    rapor: boolean;
    psb: boolean;
    portal: boolean;
}

export interface E2eeConfig {
    enabled: boolean;
    version: number;
    kdfVersion?: number;
    kdfIterations?: number;
    recoveryKdfIterations?: number;
    keyId: string;
    salt: string;
    recoverySalt: string;
    passwordWrappedMdk: string;
    recoveryWrappedMdk: string;
    publicKeySpki: string;
    publicKeyFingerprint?: string;
    encryptedPrivateKeyPkcs8: string;
    keyCheck: string;
    passwordHint?: string;
    modules: E2eeModuleToggles;
    createdAt: string;
    updatedAt: string;
    disabledAt?: string;
}

export interface PondokCustomInfoField {
    id: string;
    label: string;
    value: string;
    showInKop: boolean;
}

export interface PondokSettings {
    id?: number;
    namaYayasan: string;
    namaPonpes: string;
    nspp: string;
    npsn: string;
    showNsppInKop?: boolean;
    showNpsnInKop?: boolean;
    showTeleponInKop?: boolean;
    showWebsiteInKop?: boolean;
    showEmailInKop?: boolean;
    customInfoFields?: PondokCustomInfoField[];
    alamat: string;
    telepon: string;
    email: string;
    website: string;
    logoYayasanUrl?: string;
    logoPonpesUrl?: string;
    stempelPonpesUrl?: string;
    
    mudirAamId?: number;
    namaMudir?: string;
    namaBendahara?: string;
    kabupatenKota?: string;
    tahunAjaranAktif?: string;
    semesterAktif?: 'Ganjil' | 'Genap';
    
    jenjang: Jenjang[];
    kelas: Kelas[];
    rombel: Rombel[];
    tenagaPengajar: TenagaPengajar[];
    mataPelajaran: MataPelajaran[];
    jamPelajaran?: JamPelajaran[];
    biaya: Biaya[];
    gedungAsrama: GedungAsrama[];
    kamar: Kamar[];
    kelompokHalaqah?: KelompokHalaqah[];
    inspeksiKamar?: InspeksiKamar[];
    jurnalAsrama?: JurnalAsrama[];
    
    multiUserMode: boolean;
    nisSettings: NisSettings;
    cloudSyncConfig: CloudSyncConfig;
    backupConfig: BackupConfig;
    e2eeConfig?: E2eeConfig;
    aiConfig?: AiConfig;
    psbConfig: PsbConfig;
    academicYears?: AcademicYearConfig[];
    portalConfig?: PortalConfig;
    waTemplates?: WaTemplate[];
    waGatewayConfig?: WaGatewayConfig;
    
    raporTemplates?: RaporTemplate[];
    raporCloudConfig?: RaporCloudConfig;
    sertifikatTemplates?: SertifikatTemplate[];
    
    // Surat Menyurat Redaksi
    suratTagihanPembuka: string;
    suratTagihanPenutup: string;
    suratTagihanCatatan: string;
    pesanWaTunggakan: string;

    hijriAdjustment: number;
    
    // Dokumen Rapor & Syahadah Default (Universal)
    tanggalRaporDefault?: string;
    tempatRaporDefault?: string;
    formatTanggalRaporDefault?: 'masehi' | 'hijriah_masehi' | 'hijriah';
    manualHijriRaporDefault?: string;
    raporApprovalStatus?: Record<string, 'draft' | 'verified' | 'locked'>;

    tanggalSyahadahDefault?: string;
    tempatSyahadahDefault?: string;
    formatTanggalSyahadahDefault?: 'masehi' | 'hijriah_masehi' | 'hijriah';
    manualHijriSyahadahDefault?: string;

    perpusConfig?: PerpusConfig;
    koperasiSettings?: KoperasiSettingsConfig;

    lastModified?: number;
}

export interface KoperasiSettingsConfig {
    headerLine1: string;
    headerLine2: string;
    footerText: string;
    paperSize: '58mm' | '80mm';
    autoPrint: boolean;
    defaultLimitKasbon?: number;
    printerMethod?: 'browser' | 'bluetooth' | 'usb' | 'rawbt';
    printerName?: string;
    cashDrawerKick?: boolean;
    feedLines?: number;
}

export interface PerpusConfig {
    dendaPerHari: number;
    durasiPinjamDefault: number;
    maksPinjamBuku?: number;
    kategoriKoleksi?: string[];
}

export interface Tagihan {
    id: number;
    santriId: number;
    biayaId: number;
    deskripsi: string;
    bulan: number;
    tahun: number;
    nominal: number;
    nominalAwal?: number;
    sudahDicicil?: number;
    isCicilan?: boolean;
    status: 'Lunas' | 'Belum Lunas';
    tanggalLunas?: string;
    pembayaranId?: number;
    jatuhTempo?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface Pembayaran {
    id: number;
    santriId: number;
    tagihanIds: number[];
    jumlah: number;
    tanggal: string;
    metode: 'Tunai' | 'Transfer' | 'Potong Saldo';
    catatan?: string;
    disetorKeKas: boolean; // false = di laci, true = masuk kas umum
    deleted?: boolean;
    lastModified?: number;
}

export interface SaldoSantri {
    santriId: number;
    saldo: number;
    limitHarian?: number;
    deleted?: boolean;
    lastModified?: number;
}

export interface TransaksiSaldo {
    id: number;
    santriId: number;
    tanggal: string;
    jenis: 'Deposit' | 'Penarikan';
    jumlah: number;
    keterangan: string;
    saldoSetelah: number;
    operator?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface ChartOfAccount {
    id: number;
    kode: string;
    nama: string;
    kategori: 'Harta' | 'Kewajiban' | 'Modal' | 'Pendapatan' | 'Beban';
    deleted?: boolean;
    lastModified?: number;
}

export interface TransaksiKas {
    id: number;
    tanggal: string;
    jenis: 'Pemasukan' | 'Pengeluaran';
    kategori: string;
    deskripsi: string;
    jumlah: number;
    saldoSetelah: number;
    penanggungJawab: string;
    rekening?: string;
    deleted?: boolean;
    lastModified?: number;
}

export type SignatoryMode = 'auto' | 'manual';
export type SignatorySourceType = 'mudir' | 'guru' | 'wali_kelas' | 'musyrif' | 'digital_asset' | 'custom';

export interface SuratSignatory {
    id: string;
    mode?: SignatoryMode;
    sourceType?: SignatorySourceType;
    sourceId?: string | number;
    jabatan: string;
    nama: string;
    nip?: string;
    signatureUrl?: string;
    showNip?: boolean;
}

export interface MengetahuiConfig {
    show: boolean;
    jabatan: string;
    align: 'left' | 'center' | 'right';
}

export interface TempatTanggalConfig {
    show: boolean;
    position: 'top-right' | 'bottom-left' | 'bottom-right';
    align: 'left' | 'center' | 'right';
}

export interface MarginConfig {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

export interface StampConfig {
    show: boolean;
    stampUrl?: string;
    placementSignatoryId?: string; // ID of signatory to overlay stamp
}

export interface SuratTemplate {
    id: number;
    nama: string;
    kategori: 'Resmi' | 'Pemberitahuan' | 'Izin' | 'Lainnya';
    kodeSurat?: string; // e.g. "SKA", "SIP", "SKB", "UND", "REK", "MUT"
    judul: string; // Kop/Header
    konten: string; // HTML Content
    signatories?: SuratSignatory[];
    mengetahuiConfig?: MengetahuiConfig;
    tempatTanggalConfig?: TempatTanggalConfig;
    marginConfig?: MarginConfig;
    stampConfig?: StampConfig;
    showJudul?: boolean;
    usePrePrintedKop?: boolean;
    kopMarginTop?: number;
    deleted?: boolean;
    lastModified?: number;
}

export type SertifikatTheme = 'classic' | 'modern' | 'vertical' | 'dark' | 'ceria' | 'polos';
export type SertifikatStampMode = 'auto' | 'seal' | 'image' | 'none';
export type SertifikatKategori = 'Mutun' | 'Tahfizh' | 'Daurah & Kitab' | 'Perlombaan' | 'Apresiasi';

export interface SertifikatIdentityItem {
    label?: string;
    value: string;
}

export interface SertifikatSignatoryConfig {
    id: string;
    sourceType: 'mudir' | 'halaqah' | 'wali_kelas' | 'guru' | 'manual';
    teacherId?: number;
    labelTop: string;
    nama: string;
    roleBottom: string;
    nip?: string;
    showNip?: boolean;
    useDigitalTtd?: boolean;
    signatureUrl?: string;
}

export interface SertifikatTemplate {
    id: string;
    nama: string;
    kategori: SertifikatKategori;
    kodeNomor: string;
    tema: SertifikatTheme;
    showBismillah: boolean;
    showWatermarkLogo: boolean;
    judulDokumen: string;
    kalimatPengantar: string;
    deskripsiCapaian: string;
    capaianUtamaDefault: string;
    showPredikat: boolean;
    predikatLabel: string;
    predikatDefault: string;
    catatanDoaDefault: string;
    signatoryCount: 1 | 2;
    leftSignatory: SertifikatSignatoryConfig;
    rightSignatory: SertifikatSignatoryConfig;
    stampMode: SertifikatStampMode;
    stampBottomText: string;
    customStampAssetId?: string;
    footerText?: string;
    defaultRecipientMode?: 'single' | 'bulk' | 'manual';
    lastModified?: number;
}

export interface SertifikatArchiveSnapshot {
    tema: SertifikatTheme;
    showBismillah: boolean;
    showWatermarkLogo: boolean;
    judulDokumen: string;
    nomorSertifikat: string;
    kalimatPengantar: string;
    namaPenerima: string;
    identitasItems: SertifikatIdentityItem[];
    deskripsiCapaian: string;
    capaianUtama: string;
    showPredikat: boolean;
    predikatLabel: string;
    predikatValue: string;
    catatanDoa?: string;
    tempatPenetapan: string;
    tanggalRaw: string;
    tanggalFormatted: string;
    signatoryCount: 1 | 2;
    leftSignatory?: SertifikatSignatoryConfig;
    rightSignatory: SertifikatSignatoryConfig;
    stampMode: SertifikatStampMode;
    stampUrl?: string;
    stampBottomText: string;
    footerText?: string;
    kategori?: SertifikatKategori;
    kodeNomor?: string;
}

export interface ArsipSurat {
    id: number;
    nomorSurat: string;
    perihal: string;
    tujuan: string;
    isiSurat: string; // Processed HTML content
    tanggalBuat: string;
    templateId: number;
    jenisDokumen?: 'surat' | 'sertifikat';
    
    // Snapshot of config at time of creation
    tempatCetak?: string;
    tanggalCetak?: string;
    tempatTanggalConfig?: TempatTanggalConfig;
    signatoriesSnapshot?: SuratSignatory[];
    mengetahuiSnapshot?: MengetahuiConfig;
    marginConfig?: MarginConfig;
    stampSnapshot?: StampConfig;
    showJudulSnapshot?: boolean;
    usePrePrintedKopSnapshot?: boolean;
    nomorHpTujuan?: string;
    santriId?: number;
    sertifikatSnapshot?: SertifikatArchiveSnapshot;

    deleted?: boolean;
    lastModified?: number;
}

export interface PsbBerkasFisik {
    kk?: boolean;
    akta?: boolean;
    ijazahSkl?: boolean;
    suratSehat?: boolean;
    pasFoto?: boolean;
    catatanBerkas?: string;
    checkedAt?: string;
    checkedBy?: string;
}

export interface PsbNilaiUjian {
    bacaQuran?: number; // 0-100
    tulisArab?: number; // 0-100 (legacy field)
    tahfizh?: number; // 0-100
    akademik?: number; // 0-100
    wawancara?: number; // 0-100
    pengetahuanUmum?: number; // 0-100 (legacy field)
    totalSkor?: number;
    rekomendasi?: 'Sangat Direkomendasikan' | 'Direkomendasikan' | 'Dipertimbangkan' | 'Tidak Direkomendasikan';
    penguji?: string;
    catatanUjian?: string;
    tanggalUjian?: string;
    ruangUjian?: string;
}

export type PendaftarStatus = 'Baru' | 'Verifikasi Berkas' | 'Ujian Masuk' | 'Cadangan' | 'Diterima' | 'Ditolak';

export interface Pendaftar extends Omit<Santri, 'id' | 'status' | 'riwayatStatus' | 'prestasi' | 'pelanggaran' | 'kamarId' | 'fotoUrl'> {
    id: number;
    nomorRegistrasi?: string; // e.g. PSB-2025-SMP-001
    tanggalDaftar: string;
    status: PendaftarStatus;
    catatan?: string;
    jalurPendaftaran?: string; // Reguler, Prestasi, Beasiswa
    gelombang?: number;
    tahunAjaran?: string;
    santriId?: number;
    customData?: string; // JSON string for flexible additional fields
    
    // Checklist Berkas Fisik Posko
    berkasFisik?: PsbBerkasFisik;

    // Penilaian Ujian Masuk
    nilaiUjian?: PsbNilaiUjian;

    // Inherited from Santri but re-declared for clarity in Pendaftar context
    namaAyah: string;
    namaIbu: string;
    nomorHpWali?: string; // Alias for teleponWali often used in forms
    asalSekolah?: string; // Alias for sekolahAsal
    
    // Mapping back to Santri props if accepted
    fotoUrl?: string;
    kamarId?: number;
    lastModified?: number;
}

export type SantriBerkasJenis = 'kk' | 'akta' | 'ijazah' | 'foto' | 'lainnya';
export type SantriBerkasSumber = 'gas' | 'cloudflare_d1' | 'cloudflare_r2' | 'supabase' | 'firebase' | 'lokal';
export type SantriBerkasStatusUnduh = 'tersimpan' | 'cloud' | 'gagal' | 'tidak_didukung';

export interface SantriBerkas {
    id?: number;
    santriId?: number;
    pendaftarId?: number;
    jenis: SantriBerkasJenis;
    fieldId: string;
    fieldLabel?: string;
    namaBerkas?: string;
    mime: string;
    ukuran: number;
    sha256: string;
    sumberSha256?: string;
    blob?: Blob;
    sumber: SantriBerkasSumber;
    sumberRef: string;
    statusUnduh: SantriBerkasStatusUnduh;
    pesanError?: string;
    terenkripsi: boolean;
    encryptionMeta?: {
        iv: string;
        kid: string;
        context: string;
        kdf: 'hkdf-sha256';
    };
    asliTanpaKompresi?: boolean;
    cloudDeletedAt?: string;
    createdAt: string;
    lastModified: number;
}

export interface AuditLog {
    id: string;
    table_name: string;
    record_id: string;
    operation: 'INSERT' | 'UPDATE' | 'DELETE';
    old_data?: any;
    new_data?: any;
    changed_by: string;
    username?: string;
    created_at: string;
    lastModified?: number;
}

export interface SyncHistory {
    id: string;
    fileId: string;
    fileName: string;
    mergedAt: string;
    mergedBy: string;
    recordCount: number;
}

export interface SyncFileRecord {
    id: string;
    name: string;
    path_lower: string;
    client_modified: string;
    size: number;
    status: 'pending' | 'merged';
}

export interface ConflictItem {
    id: string;
    tableName: string;
    recordId: number;
    localData: any;
    cloudData: any;
    resolved: boolean;
}

export interface StorageStats {
    used: number;
    total: number;
    percent: number;
}

export interface RaporRecord {
    id: number;
    santriId: number;
    tahunAjaran: string;
    semester: 'Ganjil' | 'Genap';
    rombelId: number; // Snapshot
    jenjangId: number; // Snapshot
    kelasId: number; // Snapshot
    nilai: NilaiMapel[]; // Array of values

    // Tahfizh Data (Dynamic Tags)
    tahfizhGanjil?: { averagePredikat: string; lastJuz: number; lastSurah: string; catatan: string };
    tahfizhGenap?: { averagePredikat: string; lastJuz: number; lastSurah: string; catatan: string };
    juzYangDiujikan?: number;

    // Sikap & Absensi (Summary)
    sakit: number;
    izin: number;
    alpha: number;
    kepribadian: { aspek: string; nilai: string }[];
    ekstrakurikuler: { kegiatan: string; nilai: string; keterangan: string }[];

    catatanWaliKelas?: string;
    keputusan?: string; // Naik kelas / Lulus

    tanggalRapor: string;
    customData?: string; // JSON string for flexible fields from dynamic templates
    deleted?: boolean;
    lastModified?: number;
}

export interface NilaiMapel {
    mapelId: number;
    nilaiAngka: number;
    predikat: string;
    deskripsi?: string;
}

export type SesiAbsensi = 'KBM Pagi' | 'Sholat Subuh' | 'Sholat Maghrib-Isya' | 'Halaqah Asrama' | 'Ekstrakurikuler' | 'Lainnya';

export interface AbsensiRecord {
    id: number;
    santriId: number;
    rombelId: number;
    tanggal: string; // YYYY-MM-DD
    status: 'H' | 'S' | 'I' | 'A';
    keterangan?: string;
    sesi?: SesiAbsensi | string;
    recordedBy?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface JurnalMengajarRecord {
    id: number;
    tanggal: string; // YYYY-MM-DD
    rombelId: number;
    guruId: number;
    mataPelajaranId?: number;
    tipeEntri?: 'kbm' | 'ekstra' | 'campuran';
    jamPelajaranIds?: number[];
    sesiEkstra?: {
        kegiatan: string;
        materi?: string;
        waktuMulai: string;
        waktuSelesai: string;
    }[];
    kompetensiMateri: string;
    catatanKejadian?: string;
    recordedBy?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface KelompokHalaqah {
    id: number;
    nama: string;
    muhaffizhId?: number;
    targetJuz?: number;
    lokasi?: string;
    keterangan?: string;
    santriIds?: number[];
    lastModified?: number;
}

export interface TahfizhRecord {
    id: number;
    santriId: number;
    tanggal: string;
    tipe: 'Ziyadah' | 'Murojaah' | "Tasmi'" | 'Ujian Hafalan';
    sesiUjian?: 'Ganjil' | 'Genap' | 'Munaqosyah Khusus'; // Only used when tipe = 'Ujian Hafalan'
    juz: number;
    surah: string;
    ayatAwal: number;
    ayatAkhir: number;
    predikat: 'Sangat Lancar' | 'Lancar' | 'Kurang Lancar' | 'Belum Lulus';
    catatan?: string;
    
    // Fitur Catat Teguran & Kesalahan
    jumlahTeguran?: number;      // Frekuensi teguran / tawaqquf / peringatan
    jumlahKesalahan?: number;    // Frekuensi kesalahan fatal / tajwid / makhraj / khatha'
    kategoriKesalahan?: {
        tajwid?: number;         // Salah hukum tajwid
        makhraj?: number;        // Salah makhraj / sifat huruf
        kelancaran?: number;     // Tawaqquf / macet / ragu
        terlewat?: number;       // Ayat terlewat / tertukar
    };
    rincianKesalahan?: string;   // Catatan spesifik ayat atau koreksi teguran & kesalahan

    muhaffizhId?: number;
    halaqahId?: number;
    nilaiAngka?: number; // 0 - 100
    deleted?: boolean;
    lastModified?: number;
}

export interface SarprasMaintenanceLog {
    id: string;
    tanggal: string;
    jenisTindakan: 'Perbaikan' | 'Perawatan Rutin' | 'Kalibrasi / Cek Fisik' | 'Renovasi';
    deskripsi: string;
    teknisiVendor?: string;
    biaya: number;
    kondisiSetelah: 'Baik' | 'Rusak Ringan' | 'Rusak Berat' | 'Afkir';
    catatKeBukuKas?: boolean;
    operator?: string;
}

export interface SarprasBorrowLog {
    id: string;
    peminjam: string;
    tipePeminjam: 'Guru/Staf' | 'Santri' | 'Unit/Panitia' | 'Umum';
    kontakPeminjam?: string;
    jumlahPinjam: number;
    keperluan: string;
    tanggalPinjam: string;
    estimasiKembali: string;
    tanggalKembaliAktual?: string;
    kondisiKembali?: 'Baik' | 'Rusak Ringan' | 'Rusak Berat' | 'Afkir';
    status: 'Dipinjam' | 'Dikembalikan';
    catatan?: string;
    operator?: string;
}

export interface Inventaris {
    id: number;
    kode: string;
    nama: string;
    jenis: 'Bergerak' | 'Tidak Bergerak';
    kategori: string; // Elektronik, Meubeler, Tanah, Bangunan
    kondisi: 'Baik' | 'Rusak Ringan' | 'Rusak Berat' | 'Afkir';
    lokasi: string;
    jumlah: number;
    satuan?: string; // Unit, Pcs, Set
    luas?: number; // m2 (untuk tanah/bangunan)
    tanggalPerolehan: string;
    sumber: 'Beli Sendiri' | 'Wakaf' | 'Hibah/Hadiah' | 'Bantuan Pemerintah';
    hargaPerolehan: number;
    keterangan?: string;
    legalitas?: string; // SHM No..., Akta Wakaf No...
    noSertifikat?: string;
    merkSpesifikasi?: string;
    penanggungJawab?: string;
    umurEkonomisTahun?: number;
    nadzirWakaf?: string;
    statusPinjam?: 'Tersedia' | 'Dipinjam';
    riwayatServis?: SarprasMaintenanceLog[];
    riwayatPeminjaman?: SarprasBorrowLog[];
    deleted?: boolean;
    lastModified?: number;
}

export interface CalendarEvent {
    id: number;
    title: string;
    startDate: string; // YYYY-MM-DD
    endDate: string;
    category: 'Libur' | 'Ujian' | 'Kegiatan' | 'Rapat' | 'Lainnya';
    color: string; // Tailwind class like 'bg-red-500'
    description?: string;
    jenjangId?: number;
    kelasId?: number;
    rombelId?: number;
    deleted?: boolean;
    lastModified?: number;
}

export interface Buku {
    id: number;
    kodeBuku: string;
    judul: string;
    penulis?: string;
    penerbit?: string;
    tahunTerbit?: number;
    kategori: string; // Kitab, Umum, Pelajaran
    stok: number;
    lokasiRak?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface Sirkulasi {
    id: number;
    santriId: number;
    bukuId: number;
    tanggalPinjam: string;
    tanggalKembaliSeharusnya: string;
    tanggalDikembalikan?: string;
    status: 'Dipinjam' | 'Kembali' | 'Hilang' | 'Rusak';
    denda?: number;
    catatan?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface Obat {
    id: number;
    nama: string;
    jenis: string; // Tablet, Sirup, Salep, dll
    stok: number;
    satuan: string;
    stokMinimum?: number; // Ambang batas minimum stok (default: 5)
    tglKadaluarsa?: string; // Tanggal expired format YYYY-MM-DD
    keterangan?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface ResepItem {
    obatId: number;
    namaObat: string;
    jumlah: number;
    dosis: string;
}

export interface KesehatanRecord {
    id: number;
    santriId: number;
    tanggal: string;
    keluhan: string;
    diagnosa: string;
    tindakan: string;
    resep?: ResepItem[]; // JSON stored usually or linked
    status: 'Rawat Jalan' | 'Rawat Inap (Pondok)' | 'Rujuk RS/Klinik' | 'Sembuh';
    pemeriksa: string;
    catatan?: string;
    // Tanda Vital (Vital Signs)
    suhuTubuh?: number; // Suhu tubuh (°C)
    tekananDarah?: string; // Tensi darah (misal: 120/80 mmHg)
    beratBadan?: number; // Berat badan (kg)
    // Parameter Medis Tambahan
    lamaIstirahatHari?: number; // Durasi anjuran istirahat (hari)
    faskesRujukan?: string; // Nama faskes tujuan rujukan (misal: Puskesmas / RSUD)
    alasanRujukan?: string; // Alasan dirujuk ke faskes luar
    deleted?: boolean;
    lastModified?: number;
}

export type BkKategori = 'Pribadi' | 'Sosial' | 'Belajar' | 'Karir' | 'Keluarga' | 'Ibadah' | 'Homesick' | 'Kedisiplinan' | 'Perundungan' | 'Lainnya';

export interface BkFollowUpLog {
    id: string;
    tanggal: string;
    catatan: string;
    konselor: string;
    statusSetelahnya?: 'Baru' | 'Proses' | 'Pemantauan' | 'Selesai';
}

export interface BkSession {
    id: number;
    santriId: number;
    tanggal: string;
    kategori: BkKategori;
    keluhan: string;
    penanganan: string;
    hasil?: string;
    status: 'Baru' | 'Proses' | 'Selesai' | 'Pemantauan';
    privasi: 'Biasa' | 'Rahasia' | 'Sangat Rahasia';
    konselor: string;
    tanggalBerikutnya?: string; // Jadwal tindak lanjut / kontrol berikutnya
    pihakTerlibat?: string[]; // e.g. ['Musyrif Asrama', 'Wali Kelas', 'Orang Tua / Wali']
    komitmenSantri?: string; // Kesepakatan / komitmen perbaikan
    followUpLogs?: BkFollowUpLog[]; // Riwayat sesi lanjutan bertahap
    deleted?: boolean;
    lastModified?: number;
}

export interface BukuTamu {
    id: number;
    tanggal: string;
    jamMasuk: string;
    jamKeluar?: string;
    namaTamu: string;
    noHp?: string;
    kategori: 'Wali Santri' | 'Tamu Dinas' | 'Vendor/Paket' | 'Alumni' | 'Lainnya';
    santriId?: number; // Jika wali santri
    bertemuDengan?: string; // Jika dinas
    keperluan: string;
    kendaraan?: string;
    platNomor?: string;
    status: 'Bertamu' | 'Selesai';
    petugas: string;
    nomorBadge?: string; // Nomor Badge Visitor (misal: B-01, T-05)
    jenisIdentitas?: 'KTP' | 'SIM' | 'Kartu Pegawai' | 'Lainnya';
    nomorIdentitas?: string; // Nomor KTP/SIM yang ditinggal di pos
    jumlahRombongan?: number; // Jumlah orang (default: 1)
    tipeEntri?: 'Kunjungan Langsung' | 'Titipan Paket';
    statusPaket?: 'Di Pos Satpam' | 'Sudah Diambil';
    namaKurirEkspedisi?: string; // Kurir J&T, SiCepat, Shopee, Pos, dll
    noResi?: string;
    deskripsiPaket?: string;
    penerimaPaket?: string; // Santri / Ustadz penerima paket
    waktuDiambil?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface JadwalPelajaran {
    id: number;
    rombelId: number;
    hari: number; // 0=Ahad, 1=Senin
    jamKe: number;
    mapelId?: number;
    guruId?: number;
    ruangan?: string;
    keterangan?: string; // Istirahat, Upacara
    deleted?: boolean;
    lastModified?: number;
}

export interface ArsipJadwal {
    id: number;
    judul: string;
    tahunAjaran: string;
    semester: 'Ganjil' | 'Genap';
    jenjangId: number;
    tanggalArsip: string;
    dataJSON: string; // Stringified JadwalPelajaran[]
    deleted?: boolean;
    lastModified?: number;
}

export interface JadwalUjian {
    id: number;
    jenjangId: number;
    rombelId: number;
    jenisUjian: string; // e.g. 'PTS', 'PAS', 'PAT', 'Ujian Diniyah', 'Munaqosyah'
    tahunAjaran?: string;
    semester?: 'Ganjil' | 'Genap';
    tanggal: string; // YYYY-MM-DD
    hari: number; // 0=Ahad, 1=Senin, ..., 6=Sabtu
    hariKe?: number;
    sesiKe: number; // 1, 2, 3
    jamMulai: string; // e.g. "07:30"
    jamSelesai: string; // e.g. "09:00"
    mapelId?: number;
    pengawasId?: number; // Tenaga Pengajar
    pengawas2Id?: number;
    ruangan?: string;
    keterangan?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface PayrollRecord {
    id: number;
    guruId: number;
    namaGuru: string;
    jabatan: string;
    bulan: number;
    tahun: number;
    tanggalBayar: string;
    
    // Rincian
    gajiPokok: number;
    tunjanganJabatan: number;
    totalJamMengajar: number;
    honorPerJam: number;
    totalHonorJTM: number;
    tunjanganLain: number;
    bonus: number;
    
    potonganAbsen: number;
    potonganLain: number;
    
    totalDiterima: number;
    catatan?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface PiketSchedule {
    id: number;
    tanggal: string; // YYYY-MM-DD
    sholat: 'Subuh' | 'Dzuhur' | 'Ashar' | 'Maghrib' | 'Isya';
    muadzinSantriId?: number;
    imamSantriId?: number;
    deleted?: boolean;
    lastModified?: number;
}

export interface PiketPrintConfig {
    tempat?: string;
    leftTitle?: string;
    leftName?: string;
    rightTitle?: string;
    rightName?: string;
    judulKetentuan?: string;
    ketentuanList?: string[];
    showKetentuan?: boolean;
    showTandaTangan?: boolean;
}

// KOPERASI TYPES
export interface ProdukKoperasi {
    id: number;
    nama: string;
    kategori: string;
    hargaBeli: number;
    hargaJual: number;
    stok: number; // Total stock across all warehouses
    satuan: string;
    barcode?: string;
    minStok?: number;
    supplierId?: number;
    
    // Multi-Warehouse Support
    warehouseStocks?: Record<number, number>; // warehouseId -> qty
    
    hasVarian?: boolean;
    varian?: VarianProduk[];
    grosir?: GrosirTier[];
    
    deleted?: boolean;
    lastModified?: number;
}

export interface VarianProduk {
    nama: string; // Coklat, Strawberry, XL, L
    stok: number;
    harga?: number; // Override harga jual
}

export interface GrosirTier {
    minQty: number;
    harga: number;
}

export interface CartItem {
    produkId: number;
    nama: string;
    harga: number;
    qty: number;
    subtotal: number;
    stokTersedia: number;
    varian?: string;
    isGrosirApplied?: boolean;
    hargaAsli?: number;
}

export interface TransaksiKoperasi {
    id: number;
    tanggal: string;
    tipePembeli: 'Santri' | 'Guru' | 'Umum';
    pembeliId?: number; // SantriID or null
    namaPembeli: string;
    metodePembayaran: 'Tunai' | 'Tabungan' | 'Non-Tunai' | 'Hutang';
    catatanPembayaran?: string; // Ref No, Bukti Trf
    warehouseId?: number;
    
    items: CartItem[];
    totalBelanja: number;
    diskonId?: number;
    diskonNama?: string;
    potonganDiskon?: number;
    totalFinal: number;
    
    bayar?: number;
    kembali?: number;
    kembalianMasukSaldo?: boolean;

    // Hutang & Void Logic
    statusTransaksi: 'Lunas' | 'Belum Lunas' | 'Dibatalkan';
    sisaTagihan?: number;
    alasanBatal?: string;
    dibatalkanOleh?: string;
    tanggalBatal?: string;
    
    kasir: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface RiwayatStok {
    id?: number;
    produkId: number;
    warehouseId?: number; // Target Warehouse
    tanggal: string;
    tipe: 'Masuk' | 'Penjualan' | 'Koreksi' | 'Retur' | 'Transfer';
    jumlah: number;
    stokAwal: number;
    stokAkhir: number;
    keterangan?: string;
    operator: string;
    varian?: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface KeuanganKoperasi {
    id: number;
    tanggal: string;
    jenis: 'Pemasukan' | 'Pengeluaran';
    kategori: string; // Operasional, Kulakan, Gaji Pegawai, Penjualan, Setor ke Kas Pondok
    deskripsi: string;
    jumlah: number;
    laba?: number;
    metode?: 'Tunai' | 'Non-Tunai (Tabungan)' | 'Transfer';
    isDisetorKePondok?: boolean;
    transaksiId?: number;
    operator: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface PendingOrder {
    id: number;
    customerName: string;
    timestamp: string;
    items: CartItem[];
    customerType?: 'Santri' | 'Umum' | 'Guru';
    deleted?: boolean;
    lastModified?: number;
}

export interface Diskon {
    id: number;
    nama: string;
    tipe: 'Persen' | 'Nominal';
    nilai: number;
    aktif: boolean;
    deleted?: boolean;
    lastModified?: number;
}

export interface Supplier {
    id: number;
    nama: string;
    kontak?: string;
    email?: string;
    telepon?: string;
    alamat?: string;
    npwp?: string;
    kategori?: string[]; // e.g., ["Sembako", "Alat Tulis"]
    keterangan?: string;
    status?: 'Aktif' | 'Non-Aktif';
    deleted?: boolean;
    lastModified?: number;
}

export interface Warehouse {
    id: number;
    nama: string;
    kode: string;
    lokasi?: string;
    penanggungJawab?: string;
    keterangan?: string;
    isDefault?: boolean;
    deleted?: boolean;
    lastModified?: number;
}

export interface StockTransfer {
    id: number;
    tanggal: string;
    produkId: number;
    varian?: string;
    dariWarehouseId: number;
    keWarehouseId: number;
    qty: number;
    keterangan?: string;
    operator: string;
    deleted?: boolean;
    lastModified?: number;
}

export interface PembayaranHutang {
    id: number;
    transaksiId: number;
    tanggal: string;
    jumlah: number;
    metode: 'Tunai' | 'Tabungan' | 'Non-Tunai';
    operator: string;
    catatan?: string;
    deleted?: boolean;
    lastModified?: number;
}

export enum ReportType {
  DashboardSummary = 'DashboardSummary',
  OperasionalHarian = 'OperasionalHarian',
  EarlyWarningSantri = 'EarlyWarningSantri',
  FinanceSummary = 'FinanceSummary',
  KinerjaPengajar = 'KinerjaPengajar',
  TahfizhProgress = 'TahfizhProgress',
  KelasAsramaBermasalah = 'KelasAsramaBermasalah',
  LaporanMutasi = 'LaporanMutasi',
  CohortSantri = 'CohortSantri',
  KepatuhanAdministrasi = 'KepatuhanAdministrasi',
  EfektivitasPSB = 'EfektivitasPSB',
  Biodata = 'Biodata',
  DaftarRombel = 'DaftarRombel',
  LembarAbsensi = 'LembarAbsensi',
  LembarNilai = 'LembarNilai',
  LembarPembinaan = 'LembarPembinaan',
  RekeningKoranSantri = 'RekeningKoranSantri',
  LaporanArusKas = 'LaporanArusKas',
  KartuSantri = 'KartuSantri',
  LabelSantri = 'LabelSantri',
  LaporanEMIS = 'LaporanEMIS',
  LaporanAsrama = 'LaporanAsrama',
  FormulirIzin = 'FormulirIzin',
  DaftarWaliKelas = 'DaftarWaliKelas',
  LaporanKontak = 'LaporanKontak',
  LaporanKontakStaf = 'LaporanKontakStaf',
  LaporanMapel = 'LaporanMapel',
  LembarKedatangan = 'LembarKedatangan',
  LembarRapor = 'LembarRapor',
  RaporLengkap = 'RaporLengkap',
  JurnalMengajar = 'JurnalMengajar',
  RekapKesehatan = 'RekapKesehatan',
  RekapKonseling = 'RekapKonseling',
  BukuIndukSantri = 'BukuIndukSantri',
  MatriksTunggakanSPP = 'MatriksTunggakanSPP',
}

// --- NEW GLOBAL STATE TYPES ---

export interface ToastData {
    id: number;
    message: string;
    type: 'success' | 'error' | 'info';
}

export interface ConfirmationState {
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void | Promise<void>;
    confirmText?: string;
    confirmColor?: string;
}

export interface AlertState {
    isOpen: boolean;
    title: string;
    message: string;
}

export interface BackupModalState {
    isOpen: boolean;
    reason: 'periodic' | 'action';
}

export interface SantriFilters {
    search: string;
    jenjang: string;
    kelas: string;
    rombel: string;
    status: string;
    gender: string;
    provinsi: string;
    kabupatenKota: string;
    kecamatan: string;
}

export type SyncStatus = 'idle' | 'syncing' | 'success' | 'error';
