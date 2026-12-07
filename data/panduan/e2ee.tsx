import React from 'react';
import { PanduanSectionData } from '../panduan';

export const e2eePanduan: PanduanSectionData = {
    id: 'e2ee',
    badge: 'E2EE',
    badgeColor: 'teal',
    title: 'Keamanan Zero-Knowledge (E2EE) & Berkas Offline',
    steps: [
        {
            title: '1. Konsep Zero-Knowledge End-to-End Encryption (E2EE)',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="bg-teal-50 p-4 rounded-xl border border-teal-200 text-xs text-teal-950 space-y-2">
                        <h5 className="font-bold flex items-center gap-2 text-teal-900 text-sm">
                            <i className="bi bi-shield-lock-fill text-teal-700 text-base"></i>
                            Data Pondok Terenkripsi di Perangkat Sebelum Dikirim ke Cloud
                        </h5>
                        <p className="leading-relaxed text-gray-700">
                            Dengan mengaktifkan <strong>E2EE Zero-Knowledge</strong> di <em>Pengaturan &gt; User &amp; Keamanan</em>, data sensitif pondok dienkripsi langsung di browser Anda menggunakan standar <strong>Web Crypto AES-256-GCM</strong> sebelum menyentuh server cloud (Firebase, Cloudflare R2/D1, Dropbox, WebDAV, Supabase, maupun Google Apps Script). Penyedia layanan cloud hanya menyimpan paket acak (<em>ciphertext</em>) dan tidak pernah mengetahui isi data maupun Master Password Anda.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <strong className="text-teal-900 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-key-fill text-teal-600"></i> Master Password (&ge; 12 Karakter)
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Kunci utama diturunkan dengan <strong>PBKDF2-SHA256 (600.000 iterasi)</strong>. Password tidak pernah dikirim atau disimpan di server mana pun.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <strong className="text-amber-900 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-file-earmark-lock2-fill text-amber-600"></i> Kunci Darurat (.txt Self-Contained)
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Saat setup, aplikasi menghasilkan kode <code>ESNTR-...</code> dan file <code>kunci-darurat-e2ee-*.txt</code>. File ini menyimpan bundel kunci pemulihan lengkap untuk memulihkan akses bahkan di browser baru yang kosong.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <strong className="text-indigo-900 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-fingerprint text-indigo-600"></i> Verifikasi Public Key Fingerprint
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Formulir HTML PSB &amp; Rapor menanamkan kunci publik RSA-OAEP beserta <em>pinned fingerprint</em> SHA-256 untuk mencegah penyisipan kunci palsu di tengah jalan.
                            </p>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '2. Cakupan 4 Modul E2EE & Aturan Penting Tiap Modul',
            color: 'blue',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="text-xs text-gray-600 leading-relaxed">
                        Di panel <strong>Enkripsi End-to-End (E2EE)</strong> pada menu <em>Pengaturan &gt; User &amp; Keamanan</em>, Anda dapat menyalakan atau mematikan perlindungan secara terpisah untuk 4 modul berikut:
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="bg-blue-50/70 p-3.5 rounded-xl border border-blue-200 space-y-1.5">
                            <strong className="text-blue-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-cloud-check-fill text-blue-600"></i> 1. Multi-Admin Cloud Sync (Semua 6 Penyedia)
                            </strong>
                            <p className="text-[11px] text-gray-700 leading-relaxed">
                                Mengenkripsi bundel GZIP <code>master_data.json</code> &amp; kiriman inbox staf di <strong>Cloudflare R2 / Dropbox / WebDAV</strong>, dokumen koleksi di <strong>Firebase</strong>, serta setiap amplop rekaman (<code>rs-&lt;tabel&gt;</code>) di <strong>Cloudflare D1 &amp; Supabase</strong> sehingga server hanya melihat metadata (tabel, ID, <code>serverSeq</code>, waktu). Perangkat terkunci menolak sinkronisasi (<code>E2EE_LOCKED</code>).
                            </p>
                        </div>

                        <div className="bg-indigo-50/70 p-3.5 rounded-xl border border-indigo-200 space-y-1.5">
                            <strong className="text-indigo-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-journal-check text-indigo-600"></i> 2. Rapor Digital &amp; Form Guru HTML
                            </strong>
                            <p className="text-[11px] text-gray-700 leading-relaxed">
                                Form Ledger Guru HTML mengenkripsi nilai secara hibrida sebelum dikirim ke endpoint (GAS/D1/Supabase/R2). <em>Auto-Push Leger</em> dan <em>Tarik Nilai dari Cloud</em> bekerja penuh dengan amplop E2EE.
                            </p>
                        </div>

                        <div className="bg-amber-50/70 p-3.5 rounded-xl border border-amber-200 space-y-1.5">
                            <strong className="text-amber-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-person-plus-fill text-amber-600"></i> 3. PSB Online (Biodata Teks Saja)
                            </strong>
                            <p className="text-[11px] text-gray-700 leading-relaxed">
                                Melindungi <strong>biodata &amp; isian teks pendaftar</strong> dari Form HTML/Firebase. <strong>Penting:</strong> Berkas lampiran (KK, Akta, Ijazah, Foto) tetap diunggah <strong>mentah</strong> agar dapat langsung diverifikasi di Drive/Storage backend; gunakan GAS v4 (izin folder privat) untuk menjaganya.
                            </p>
                        </div>

                        <div className="bg-emerald-50/70 p-3.5 rounded-xl border border-emerald-200 space-y-1.5">
                            <strong className="text-emerald-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-person-badge-fill text-emerald-600"></i> 4. Portal Wali Zero-Knowledge (PIN + HTTPS)
                            </strong>
                            <p className="text-[11px] text-gray-700 leading-relaxed">
                                Data ringkasan tiap santri dienkripsi per individu dengan AES-GCM (PBKDF2 600k) memakai kombinasi <strong>NIS + Tanggal Lahir + PIN Portal Santri (v3/v4)</strong>. Browser wali santri hanya dapat mendekripsi datanya jika Portal dibuka melalui koneksi aman <strong>HTTPS</strong> (atau <code>localhost</code>).
                            </p>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '3. Mode Kunci Perangkat (Device Vault): Sesi Ini Saja vs Ingat Perangkat',
            color: 'indigo',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="text-xs text-gray-600 leading-relaxed">
                        Saat membuka kunci E2EE dengan Master Password, Anda dapat memilih bagaimana kunci sesi disimpan di perangkat tersebut:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="bg-teal-50/70 p-3.5 rounded-xl border border-teal-200 space-y-1.5">
                            <div className="flex items-center justify-between">
                                <strong className="text-teal-950 font-bold">A. Sesi Ini Saja (Default Aman)</strong>
                                <span className="px-2 py-0.5 rounded bg-teal-600 text-white text-[10px] font-bold">Rekomendasi</span>
                            </div>
                            <p className="text-[11px] text-gray-700 leading-relaxed">
                                Kunci dekripsi hanya berada di memori sesi tab aktif. Begitu tab atau browser ditutup, perangkat otomatis terkunci kembali. Wajib digunakan pada komputer bersama atau meja posko yang dipakai bergantian.
                            </p>
                        </div>

                        <div className="bg-white p-3.5 rounded-xl border border-gray-200 shadow-2xs space-y-1.5">
                            <div className="flex items-center justify-between">
                                <strong className="text-slate-900 font-bold">B. Ingat Perangkat (IDB Non-Extractable)</strong>
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">Perangkat Pribadi</span>
                            </div>
                            <p className="text-[11px] text-gray-700 leading-relaxed">
                                Membungkus Master Data Key memakai <code>CryptoKey</code> berstatus <em>non-extractable</em> di IndexedDB sehingga tidak dapat disalin keluar browser. Gunakan hanya di laptop pribadi admin dan klik <strong>&quot;Lupakan Perangkat Ini&quot;</strong> sebelum menyerahkan laptop ke orang lain.
                            </p>
                        </div>
                    </div>

                    <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-950 flex items-start gap-2.5">
                        <i className="bi bi-exclamation-octagon-fill text-rose-600 text-base shrink-0 mt-0.5"></i>
                        <div className="text-[11px] leading-relaxed">
                            <strong>Batas Ancaman Browser (Same-Origin &amp; Akses Fisik):</strong> Selama perangkat dalam status <em>Terbuka (Unlocked)</em>, aplikasi maupun skrip pada origin yang sama dapat membaca data yang didekripsi. Selalu klik <strong>Kunci Sesi Sekarang</strong> atau gunakan mode <em>Sesi Ini Saja</em> bila meninggalkan komputer.
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '4. Enkripsi Lokal Berkas Lampiran (santriBerkas) & Pembatas Sisi Klien',
            color: 'orange',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="bg-white p-3.5 rounded-xl border border-gray-200 shadow-2xs space-y-2 text-xs">
                        <strong className="text-slate-900 font-bold flex items-center gap-1.5">
                            <i className="bi bi-folder-fill text-teal-600"></i> Penyimpanan Offline Terisolasi (IndexedDB <code>santriBerkas</code>)
                        </strong>
                        <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700 leading-relaxed">
                            <li>
                                <strong>Dikecualikan dari Sync &amp; JSON Backup:</strong> Berkas lampiran offline (KK, Akta, Ijazah, Pas Foto) disimpan terpisah di tabel lokal <code>santriBerkas</code> dan tidak pernah ikut terunggah ke Firebase, Supabase, Cloudflare D1/R2, Dropbox, maupun WebDAV, serta tidak masuk ke file Backup <code>.JSON</code> reguler (cadangkan lewat <strong>Cadangan Berkas .ZIP Terpisah</strong> di <em>Pengaturan &gt; Backup &amp; Restore</em>).
                            </li>
                            <li>
                                <strong>Enkripsi HKDF <code>berkas-local</code> (Fail-Closed):</strong> Bila E2EE aktif, isi berkas dienkripsi di perangkat memakai kunci turunan HKDF-SHA256 (<code>info: berkas-local</code>) sebelum disimpan, disertai checksum <code>sha256</code> dari data asli untuk verifikasi integritas. Jika vault E2EE sedang terkunci saat unduh berjalan, sistem <strong>menolak menyimpan plaintext</strong> dan menandai status berkas sebagai <code>cloud</code> (<em>menunggu buka kunci E2EE</em>).
                            </li>
                            <li>
                                <strong>Pratinjau &amp; Validasi Ketat:</strong> Setiap unduhan dan impor ZIP divalidasi ukuran (&le; 5 MB), allowlist MIME (PDF/JPG/PNG/WebP), dan <em>magic bytes</em>, lalu ditampilkan via modal pratinjau aman (<code>createSafeBlobPreviewUrl</code>) tanpa membuka tab eksternal berisiko.
                            </li>
                        </ul>
                    </div>

                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-950 space-y-1.5">
                        <strong className="font-bold flex items-center gap-1.5 text-amber-900">
                            <i className="bi bi-shield-exclamation text-amber-600 text-base"></i> Pembatas Hak Akses Sisi Klien (Client-Side Boundary)
                        </strong>
                        <p className="text-[11px] leading-relaxed text-amber-950">
                            Akses ke tab <strong>Berkas</strong> Santri, pratinjau lampiran, unduh ulang, penerapan pasfoto profil, ekspor/impor ZIP berkas, dan penghapusan salinan cloud dibatasi baik di antarmuka maupun di layanan untuk <strong>Super Admin</strong> atau staf dengan izin tulis <strong>PSB (<code>psb: write</code>)</strong> / <strong>Santri (<code>santri: write</code>)</strong>, serta direkam di <code>auditLogs</code>. Karena eSantri adalah aplikasi SPA lokal-pertama di sisi klien, pembatasan peran ini merupakan <strong>batas layanan/antarmuka sisi klien (bukan batas server kriptografis yang keras)</strong>; perlindungan kriptografis penuh bergantung pada pengaktifan E2EE dan penguncian sesi perangkat.
                        </p>
                    </div>
                </div>
            )
        },
        {
            title: '5. Karantina Plaintext, Pemulihan Kunci & Penonaktifan E2EE',
            color: 'purple',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="bg-purple-50/70 p-3.5 rounded-xl border border-purple-200 space-y-1.5">
                            <strong className="text-purple-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-shield-shaded text-purple-600"></i> Karantina Data Plaintext (Fail-Closed)
                            </strong>
                            <p className="text-[11px] text-gray-700 leading-relaxed">
                                Ketika modul E2EE aktif dan aplikasi menerima data tanpa amplop enkripsi (baik di <em>Hub &amp; Spoke</em>, <em>Firebase</em>, <em>Cloudflare D1</em>, <em>Supabase</em>, <em>Rekap PSB</em>, maupun <em>Import Nilai Rapor</em>), data tersebut <strong>ditolak masuk secara otomatis dan tidak dihapus dari cloud</strong>. Panel <strong>Karantina</strong> muncul di <em>Pusat Sync</em> agar Admin dapat memverifikasi lalu mengeklik <strong>&quot;Terima &amp; enkripsi ulang&quot;</strong> bila sumbernya sah.
                            </p>
                        </div>

                        <div className="bg-white p-3.5 rounded-xl border border-gray-200 shadow-2xs space-y-1.5">
                            <strong className="text-slate-900 font-bold flex items-center gap-1.5">
                                <i className="bi bi-arrow-counterclockwise text-teal-600"></i> Ganti Password, Regenerasi &amp; Nonaktifkan (4 Langkah)
                            </strong>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700 leading-relaxed">
                                <li><strong>Lupa Master Password:</strong> Gunakan <em>Recovery Key</em> (<code>ESNTR-...</code>) atau unggah file <code>kunci-darurat-e2ee-*.txt</code> di panel E2EE (berfungsi bahkan pada instalasi browser baru).</li>
                                <li><strong>Ganti Password / Regenerasi Kode Darurat:</strong> Tersedia di panel E2EE saat perangkat dalam kondisi terbuka.</li>
                                <li><strong>Menonaktifkan E2EE:</strong> Melewati wizard <strong>4 langkah pengaman</strong>—peringatan dampak, <strong>wajib unduh backup <code>.json</code> terenkripsi</strong> (min. 6 karakter), pilihan menjaga cloud tetap terenkripsi atau mengunggah ulang plaintext, serta konfirmasi ketik <code>NONAKTIFKAN</code>.</li>
                            </ul>
                        </div>
                    </div>
                </div>
            )
        }
    ]
};
