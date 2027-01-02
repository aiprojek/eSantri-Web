import React from 'react';
import { PanduanSectionData } from '../panduan';

export const psbPanduan: PanduanSectionData = {
    id: 'admin',
    badge: 11,
    badgeColor: 'teal',
    title: 'Penerimaan Santri Baru (PSB)',
    steps: [
        {
            title: 'Ikhtisar Arsitektur PSB: Formulir HTML Mandiri, Multi-Cloud & Isolasi Tahun Ajaran',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="bg-teal-50 p-4 rounded-xl border border-teal-200 text-xs text-teal-950 space-y-2.5">
                        <h5 className="font-bold flex items-center gap-2 text-teal-900 text-sm">
                            <i className="bi bi-compass-fill text-teal-700 text-base"></i>
                            Alur 6 Tahap Penerimaan Santri Baru Terpadu
                        </h5>
                        <p className="leading-relaxed text-gray-700">
                            Modul PSB eSantri Web dirancang berpusat pada <strong>Formulir HTML Mandiri per jenjang/template</strong> yang terhubung ke pilihan server Cloud (Google Apps Script + Drive, Cloudflare D1/R2, atau Supabase) maupun pesan WhatsApp, lalu terintegrasi langsung ke Buku Induk Santri, Keuangan, Arsip Surat, dan WhatsApp Center:
                        </p>
                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-1 text-center font-medium">
                            <div className="bg-white p-2 rounded-lg border border-teal-200 shadow-2xs">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold mb-1">1</span>
                                <strong className="text-teal-950 block text-[11px]">TA &amp; Form</strong>
                                <span className="text-[10px] text-gray-500">Desain &amp; Template</span>
                            </div>
                            <div className="bg-white p-2 rounded-lg border border-teal-200 shadow-2xs">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold mb-1">2</span>
                                <strong className="text-teal-950 block text-[11px]">Cloud Backend</strong>
                                <span className="text-[10px] text-gray-500">GAS / CF / Supabase</span>
                            </div>
                            <div className="bg-white p-2 rounded-lg border border-teal-200 shadow-2xs">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold mb-1">3</span>
                                <strong className="text-teal-950 block text-[11px]">Sebar HTML</strong>
                                <span className="text-[10px] text-gray-500">File Mandiri &amp; Poster</span>
                            </div>
                            <div className="bg-white p-2 rounded-lg border border-teal-200 shadow-2xs">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold mb-1">4</span>
                                <strong className="text-teal-950 block text-[11px]">Tarik Cloud</strong>
                                <span className="text-[10px] text-gray-500">Rekap &amp; Anti-Duplikat</span>
                            </div>
                            <div className="bg-white p-2 rounded-lg border border-teal-200 shadow-2xs">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold mb-1">5</span>
                                <strong className="text-teal-950 block text-[11px]">Ujian &amp; SK</strong>
                                <span className="text-[10px] text-gray-500">Kartu, F-PSB &amp; PDF</span>
                            </div>
                            <div className="bg-white p-2 rounded-lg border border-teal-200 shadow-2xs">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold mb-1">6</span>
                                <strong className="text-teal-950 block text-[11px]">Terima Santri</strong>
                                <span className="text-[10px] text-gray-500">NIS, Tagihan &amp; Arsip</span>
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-teal-800 flex items-center gap-1.5 text-xs">
                                <i className="bi bi-cloud-check-fill text-teal-600"></i> Hybrid: Cloud + WA (Rekomendasi)
                            </span>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Data dan berkas unggahan (KK, Foto, Akta, Ijazah) dikirim langsung ke Cloud panitia, lalu WhatsApp Admin terbuka dengan ringkasan konfirmasi otomatis sebagai cadangan ganda.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-teal-800 flex items-center gap-1.5 text-xs">
                                <i className="bi bi-hdd-stack-fill text-teal-600"></i> Cloud Backend Langsung
                            </span>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Pendaftar mengirim formulir dan lampiran berkas langsung ke endpoint pilihan (Google Apps Script + Drive, Cloudflare D1+R2, Cloudflare R2, atau Supabase) tanpa membuka WhatsApp.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-teal-800 flex items-center gap-1.5 text-xs">
                                <i className="bi bi-whatsapp text-emerald-600"></i> WhatsApp Teks / Offline
                            </span>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Tanpa perlu server cloud: pendaftar mengirim blok teks <code>PSB_START...PSB_END</code> ke WhatsApp resmi pondok, lalu panitia memasukkannya lewat tombol <em>Impor WA</em>.
                            </p>
                        </div>
                    </div>

                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-950 flex items-start gap-2.5">
                        <i className="bi bi-file-earmark-code-fill text-blue-600 text-base shrink-0 mt-0.5"></i>
                        <div className="leading-relaxed text-[11px]">
                            <strong>Fokus pada File Formulir HTML Mandiri:</strong> Agar pengiriman formulir dan unggahan file lampiran berjalan konsisten di berbagai HP wali santri, publikasi online dipusatkan pada file <strong>Formulir HTML Mandiri (.html)</strong> yang diunduh dari tab <em>Desain Formulir</em> (tautan portal langsung sementara dinonaktifkan). File HTML tersebut bisa dibagikan langsung lewat WhatsApp, dibuka di browser HP/laptop, atau ditaruh di situs web pondok / GitHub Pages secara gratis.
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '1. Desain Formulir Online, Tahun Ajaran PSB, Cetak Vektor & Poster AI',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="bg-teal-50 p-3.5 rounded-xl border border-teal-200 text-xs text-teal-950 space-y-2">
                        <strong className="font-bold flex items-center gap-1.5 text-teal-900 text-sm">
                            <i className="bi bi-calendar-check-fill text-teal-700 text-base"></i>
                            Isolasi Tahun Ajaran PSB (`TA PSB Aktif`)
                        </strong>
                        <p className="leading-relaxed text-gray-700 text-[11px]">
                            Di bagian <strong>1. Konfigurasi Dasar</strong> pada tab <em>Desain Formulir</em>, tersedia pengaturan <strong>Tahun Ajaran PSB</strong> lengkap dengan tombol cepat <strong>TA Aktif</strong> dan <strong>TA Depan</strong>. Panitia dapat membuka pendaftaran untuk tahun ajaran berikutnya lebih awal (misal membuka PSB 2026/2027 saat KBM 2025/2026 masih berjalan) tanpa mengubah Tahun Ajaran Aktif pondok. Nilai ini otomatis menjadi patokan di Header PSB, Dashboard Tren, filter default Rekap Pendaftar, hingga nama folder berkas otomatis di Google Drive / Supabase Storage.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 space-y-2">
                            <strong className="text-gray-800 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-sliders2 text-teal-700"></i> Kustomisasi Template, Field &amp; Pengesahan
                            </strong>
                            <ul className="list-disc pl-4 space-y-1 text-gray-600 text-[11px]">
                                <li><strong>Multi-Template per Jenjang:</strong> Simpan template terpisah (misal Form MTs, Form MA) lengkap dengan target jenjang dan endpoint cloud-nya masing-masing.</li>
                                <li><strong>Kelengkapan Data &amp; Wajib Isi:</strong> Centang field standar yang tampil, tandai status <em>Wajib?</em>, dan edit <em>Hint</em> petunjuk pengisian agar format isian wali seragam.</li>
                                <li><strong>Persyaratan Berkas &amp; Pertanyaan Kustom:</strong> Tambahkan daftar ceklis berkas fisik serta pertanyaan bebas termasuk tipe <strong>Unggah Dokumen</strong> (maks. 5 MB/berkas) dan teks berformat Markdown.</li>
                                <li><strong>Masa Berlaku Formulir (Deadline &amp; Jam Terakhir) &amp; Tanda Tangan:</strong> Tentukan tanggal &amp; opsional <strong>jam terakhir</strong> penutupan otomatis formulir per template (dengan hitung mundur bila &lt; 24 jam dan penguncian otomatis saat waktu habis), serta isi nama/jabatan Ketua Panitia, Pimpinan, dan Kota untuk Laporan &amp; SK Kelulusan.</li>
                            </ul>
                        </div>
                        <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 space-y-2">
                            <strong className="text-gray-800 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-printer-fill text-teal-700"></i> Pratinjau, Cetak PDF Vektor &amp; Poster AI
                            </strong>
                            <ul className="list-disc pl-4 space-y-1 text-gray-600 text-[11px]">
                                <li><strong>Gaya Desain &amp; Unduh HTML:</strong> Pilih tema formulir (Klasik, Modern, Bold, Ceria), lalu klik <strong>Unduh Formulir HTML</strong> untuk menghasilkan 1 file mandiri siap sebar.</li>
                                <li><strong>Cetak / PDF Vektor Tajam:</strong> Pada toolbar pratinjau kanan, pilih ukuran kertas (<strong>A4</strong> / <strong>F4</strong>) dan mode skala (<strong>Fit 1 Halaman</strong> atau persentase manual), lalu klik <strong>Cetak / PDF</strong> untuk menggandakan formulir kertas di posko.</li>
                                <li><strong>Tab Poster AI:</strong> Susun prompt &amp; hasilkan desain gambar poster PSB sesuai rasio (Story 9:16, Feed 1:1/4:5, Spanduk), unduh gambar PNG, dan simpan sebagai template poster panitia.</li>
                            </ul>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '2. Multi-Backend Cloud & Penyimpanan Berkas Lampiran Terstruktur',
            content: (
                <div className="space-y-3.5 text-sm text-gray-700">
                    <p className="text-xs text-gray-600 leading-relaxed">
                        Saat memilih metode pengiriman <strong>Hybrid</strong> atau <strong>Cloud Backend Langsung</strong> (di tab <em>Desain Formulir</em> maupun lewat tombol <strong>Koneksi Cloud</strong> di tab <em>Rekap Pendaftar</em>), panitia dapat memilih satu dari empat adapter backend berikut beserta penyimpanan berkas lampirannya:
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        {/* GAS + Drive */}
                        <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between">
                                <strong className="text-teal-950 font-bold flex items-center gap-1.5 text-xs">
                                    <i className="bi bi-google text-teal-700"></i> 1. Google Apps Script (v4) + Drive
                                </strong>
                                <span className="px-2 py-0.5 rounded-full bg-teal-700 text-white text-[10px] font-bold">Rekomendasi</span>
                            </div>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700">
                                <li><strong>Folder Tujuan &amp; Pembatasan Akses Ketat:</strong> Folder tujuan disimpan di Script Properties GAS (<code>DRIVE_FOLDER_ID</code>). Jika ID folder diisi, aksi unduh (<code>getFile</code>) &amp; hapus (<code>deleteFile</code>) memverifikasi ketat bahwa berkas berada di dalam folder tersebut (menolak berkas di luar folder). Jika ID dikosongkan, GAS membuat folder <code>berkas-psb-&lt;tahun-ajaran&gt;</code> dan memakai pencocokan awalan nama <code>berkas-psb-</code>. Berkas mewarisi izin privat folder tujuan (tidak lagi <code>ANYONE_WITH_LINK</code>).</li>
                                <li><strong>Penamaan &amp; Validasi Magic-Bytes:</strong> Lampiran otomatis dinamai <code>&lt;nomorRegistrasi&gt;_&lt;INISIAL&gt;_&lt;jenis&gt;-&lt;rand4&gt;.&lt;ext&gt;</code> serta divalidasi ukuran (&le; 5 MB) dan isi asli PDF/JPG/PNG/WebP.</li>
                                <li><strong>Dua Kunci &amp; Diagnostik Terautentikasi:</strong> <code>PUBLIC_KEY</code> ditanam di formulir HTML untuk kirim daftar; <code>ADMIN_KEY</code> (&ge; 32 karakter) wajib untuk menarik data, mendiagnosis koneksi (<code>POST action=diagnose</code>), menarik berkas offline (<code>getFile</code>), dan memindahkan salinan Drive ke Trash (<code>deleteFile</code>). Probe publik <code>?action=version</code> hanya mengembalikan versi skrip tanpa status kunci, dan galat pra-autentikasi seragam (<code>UNAUTHORIZED</code>).</li>
                            </ul>
                        </div>

                        {/* Cloudflare D1 + R2 */}
                        <div className="bg-orange-50/70 border border-orange-200 rounded-xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between">
                                <strong className="text-orange-950 font-bold flex items-center gap-1.5 text-xs">
                                    <i className="bi bi-cloud-lightning-fill text-orange-600"></i> 2. Cloudflare D1 + R2 (Worker v2)
                                </strong>
                                <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 text-[10px] font-bold">Edge SQL + R2 Privat</span>
                            </div>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700">
                                <li><strong>Penyimpanan Privat &amp; Terstruktur:</strong> Biodata masuk ke <strong>Cloudflare D1</strong> (<code>db_psb</code>), sedangkan berkas foto/PDF diunggah via <code>multipart/form-data</code> ke <strong>R2 Bucket Privat</strong> (<code>berkas/...</code>, tanpa perlu akses publik <code>r2.dev</code>).</li>
                                <li><strong>Keamanan Dual-Key &amp; Anti-Bot:</strong> Atur 2 Secret Worker: <code>PUBLIC_WRITE_KEY</code> (tertanam terobfuskasi di HTML untuk kirim pendaftaran) dan <code>ADMIN_KEY</code> (&ge; 32 karakter, khusus menarik data berpaginasi, diagnostik, unduh berkas, &amp; hapus R2), serta opsional binding <code>RATE_LIMITER</code> + honeypot <code>_hp</code>.</li>
                                <li><strong>Offline &amp; Bersihkan Cloud Penuh:</strong> Fitur <em>Simpan Lampiran Offline</em>, pratinjau aman di aplikasi, <em>Arsip ZIP</em>, serta <em>Hapus Salinan Cloud</em> dari Rekap PSB didukung penuh.</li>
                            </ul>
                        </div>

                        {/* Cloudflare R2 Only */}
                        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between">
                                <strong className="text-amber-950 font-bold flex items-center gap-1.5 text-xs">
                                    <i className="bi bi-bucket-fill text-amber-600"></i> 3. Cloudflare R2 Only (Worker v2)
                                </strong>
                                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">1 Bucket Privat</span>
                            </div>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700">
                                <li><strong>1 Objek per Pendaftar (Anti-Bentrok):</strong> Tanpa database SQL terpisah; biodata (<code>submissions/&lt;tahun&gt;/&lt;id&gt;.json</code>) dan lampiran privat (<code>berkas/...</code>) tersimpan rapi di 1 Bucket R2 (gratis 10 GB/bln) dengan penarikan berpaginasi <code>cursor</code>.</li>
                                <li><strong>Dual-Key &amp; Dukungan Offline Penuh:</strong> Gunakan Worker R2 v2 dengan Secret <code>PUBLIC_WRITE_KEY</code> + <code>ADMIN_KEY</code> (dan opsional <code>RATE_LIMITER</code> pra-parse). <em>Simpan Lampiran Offline</em>, pratinjau aman, dan <em>Hapus Salinan Cloud</em> didukung penuh.</li>
                            </ul>
                        </div>

                        {/* Supabase */}
                        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between">
                                <strong className="text-emerald-950 font-bold flex items-center gap-1.5 text-xs">
                                    <i className="bi bi-database-fill-check text-emerald-700"></i> 4. Supabase PostgreSQL + Storage (v3)
                                </strong>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">SQL + Bucket Privat v3</span>
                            </div>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700">
                                <li><strong>RLS &amp; Daftar Admin Terverifikasi (<code>psb_admins</code>):</strong> Jalankan Skrip SQL v3: publik (<code>anon</code>) hanya boleh <em>INSERT</em> pendaftar (dilindungi trigger rate limit 20/menit &amp; anti-bot) serta mengunggah ke bucket privat <code>psb-berkas</code> (maks. 5 MB), sementara baca/ubah/hapus hanya diizinkan untuk akun yang terdaftar di tabel <code>public.psb_admins</code> (<code>is_psb_admin()</code>).</li>
                                <li><strong>Langkah Setup &amp; Login Admin:</strong> Buat akun Admin di <em>Authentication &gt; Users</em>, jalankan SQL v3, daftarkan email admin lewat <code>INSERT INTO public.psb_admins</code>, matikan sign-up publik sebagai lapisan tambahan, lalu masuk lewat modal <strong>Koneksi Cloud</strong> untuk menarik data &amp; berkas offline.</li>
                            </ul>
                        </div>
                    </div>

                    {/* Peringatan Lampiran Mentah & E2EE */}
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-950 flex items-start gap-2.5">
                        <i className="bi bi-exclamation-triangle-fill text-amber-600 text-base shrink-0 mt-0.5"></i>
                        <div className="leading-relaxed text-[11px]">
                            <strong>Kebijakan Lampiran PSB &amp; E2EE:</strong> Berkas lampiran unggahan pendaftar (KK, akta, ijazah, pas foto) diunggah <strong>mentah (tidak dienkripsi E2EE)</strong> agar tetap terbaca langsung saat diverifikasi panitia (lalu dienkripsi lokal HKDF <code>berkas-local</code> saat ditarik ke perangkat jika E2EE aktif). Biodata &amp; isian teks dienkripsi hibrida (<code>RSA-OAEP + AES-GCM</code> + verifikasi <em>pinned fingerprint</em>), dan kiriman plaintext otomatis masuk <strong>Karantina</strong>.
                        </div>
                    </div>

                    {/* Langkah Kritis GAS / Cloudflare / Supabase */}
                    <div className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 space-y-2 text-xs">
                        <h6 className="font-bold text-gray-800 uppercase tracking-wider flex items-center gap-1.5">
                            <i className="bi bi-list-check text-teal-700"></i> Ringkasan Pemasangan &amp; Pembaruan Keamanan Cloud PSB:
                        </h6>
                        <ol className="list-decimal pl-4 space-y-1.5 text-gray-700 text-[11px] leading-relaxed">
                            <li><strong>GAS v4:</strong> Isi <code>PUBLIC_KEY</code> &amp; <code>ADMIN_KEY</code> (&ge; 32 karakter, tidak boleh sama), salin skrip ke Apps Script, Deploy <em>Version: New version</em>, jalankan <code>makeExistingFilesPrivate()</code> untuk file lama, lalu terbitkan ulang HTML jika kunci publik berubah.</li>
                            <li><strong>Cloudflare Worker v2 (D1+R2 / R2):</strong> Pasang Secret <code>PUBLIC_WRITE_KEY</code> &amp; <code>ADMIN_KEY</code> di Cloudflare Dashboard, pastikan R2 Bucket bersifat privat, tempel kode Worker v2 terbaru &amp; deploy, lalu uji di <strong>Koneksi Cloud</strong> (aplikasi otomatis memperingatkan bila Worker masih versi lama).</li>
                            <li><strong>Supabase v3:</strong> Buat akun Admin panitia di <em>Authentication &gt; Users</em>, jalankan SQL Setup v3 di <em>SQL Editor</em> (membuat tabel <code>psb_admins</code>, fungsi <code>is_psb_admin()</code> &amp; <code>psb_is_admin_session()</code>, <code>psb_schema_version()</code> v3, serta bucket privat <code>psb-berkas</code>), jalankan perintah <code>INSERT INTO public.psb_admins</code> untuk mendaftarkan admin, matikan <em>Allow new users to sign up</em>, lalu masuk lewat tombol <strong>Login Admin Supabase</strong> dan uji koneksi.</li>
                            <li><strong>1 Database Terpadu untuk Formulir &amp; Tes Tertulis:</strong> Semua provider di atas (GAS, Cloudflare D1+R2, Cloudflare R2, dan Supabase) otomatis dipakai ulang oleh tab <strong>Tes Tertulis</strong> dengan penanda <code>sheetName = &quot;Hasil Tes PSB&quot;</code> dan <code>recordType = &quot;written_test&quot;</code>. Re-deploy GAS/Worker disarankan bila ingin penyaringan berjalan langsung di sisi server, namun deployment lama tetap aman karena filter juga aktif di sisi aplikasi.</li>
                        </ol>
                    </div>

                    {/* Kebijakan Sinkronisasi Kunci Admin PSB */}
                    <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-950 flex items-start gap-2.5">
                        <i className="bi bi-shield-lock-fill text-rose-600 text-base shrink-0 mt-0.5"></i>
                        <div className="leading-relaxed text-[11px]">
                            <strong>Kunci Admin Tidak Ikut Sinkron Cloud:</strong> URL endpoint, pilihan penyedia, folder Drive/bucket, dan <code>PUBLIC_KEY</code> ikut tersinkron bersama Master Data. Namun <strong><code>ADMIN_KEY</code> dan <code>API_KEY</code> sengaja tidak ikut dikirim lewat Sinkronisasi Cloud maupun backup JSON biasa</strong> (walau E2EE aktif) demi keamanan. Di PC baru, buka <strong>Koneksi Cloud</strong> lalu tempel <code>ADMIN_KEY</code> lama dari PC utama (jangan klik <em>Acak Ulang</em> kecuali ingin mengganti kunci di server), atau pindahkan sekaligus menggunakan <strong>Cadangan Terenkripsi (dengan kata sandi)</strong>. Untuk Supabase, sesi login admin juga perlu masuk ulang di PC baru.
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '3. Tarik Data Multi-Endpoint, Auto-Healing & Isolasi Anti-Duplikasi',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="leading-relaxed text-xs text-gray-600">
                        Di tab <strong>Rekap Pendaftar</strong>, panitia dapat mengelola data pendaftar masuk dari berbagai jalur sekaligus dengan perlindungan isolasi tahun ajaran:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 space-y-1.5">
                            <strong className="text-gray-800 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-cloud-download-fill text-teal-700"></i> Tarik Cloud Multi-Template &amp; Impor Lainnya
                            </strong>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-600">
                                <li><strong>Tarik Cloud:</strong> Mengambil baris pendaftar baru dari endpoint utama sekaligus seluruh endpoint berbeda pada masing-masing <em>Template Formulir</em> jenjang (termasuk campuran GAS, Cloudflare, dan Supabase).</li>
                                <li><strong>Impor WA:</strong> Mem-parsing kode pesan pendaftaran <code>PSB_START...PSB_END</code> dari WhatsApp panitia.</li>
                                <li><strong>Sync Antar-Admin Posko:</strong> Sinkronisasi internal sesama perangkat panitia via <em>Firebase Realtime Hub</em> atau <em>Dropbox Inbox</em>.</li>
                                <li><strong>Tambah Manual &amp; Editor Massal:</strong> Input langsung pendaftar walk-in atau ubah data banyak peserta sekaligus.</li>
                            </ul>
                        </div>
                        <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 space-y-1.5">
                            <strong className="text-gray-800 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-shield-lock-fill text-teal-700"></i> Auto-Healing Kolom &amp; Anti-Duplikasi Lintas Tahun
                            </strong>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-600">
                                <li><strong>Filter Tahun Ajaran:</strong> Daftar pendaftar, kartu hitung status, dan pengumuman default terkunci sesuai <em>TA PSB Aktif</em>, namun riwayat tahun lama tetap bisa dilihat via filter dropdown Tahun Ajaran.</li>
                                <li><strong>Auto-Healing Kolom &amp; Jenjang:</strong> Data yang terlanjur tersimpan di kolom kustom atau memakai nama/alias jenjang otomatis dipetakan ke kolom biodata standar (termasuk nomor HP wali, orang tua, dan lampiran berkas).</li>
                                <li><strong>Anti-Duplikasi Cerdas:</strong> Pengecekan identitas gabungan (<strong>Tahun Ajaran + Nama + NIK / NISN / HP / Tanggal Lahir</strong>) mencegah data ganda pada tahun yang sama tanpa mengganggu pendaftar bernama sama dari tahun ajaran berbeda.</li>
                            </ul>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '4. Dashboard Tren, Komparasi Multi-Tahun & Arsip Historis Permanen',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="leading-relaxed text-xs text-gray-600">
                        Tab <strong>Dashboard</strong> menyajikan analisa pendaftaran yang selalu fokus pada <strong>Tahun Ajaran PSB Aktif</strong> sehingga angka statistik tidak tercampur dengan pendaftar tahun-tahun sebelumnya:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <strong className="text-teal-900 flex items-center gap-1.5">
                                <i className="bi bi-graph-up-arrow text-teal-600"></i> Statistik &amp; Komparasi Multi-Tahun
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Memantau grafik tren harian 7 hari terakhir, capaian target kuota, sebaran L/P per jenjang, serta grafik pertumbuhan nyata melawan tahun ajaran pembanding.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <strong className="text-teal-900 flex items-center gap-1.5">
                                <i className="bi bi-file-earmark-bar-graph-fill text-teal-600"></i> Cetak Laporan Rekapitulasi (PDF)
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Tersedia di Dashboard maupun tab Rekap. Menghasilkan dokumen laporan statistik resmi bertanda tangan panitia/pimpinan dengan kop pesantren dan ekspor PDF vektor.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-2xs space-y-1">
                            <strong className="text-teal-900 flex items-center gap-1.5">
                                <i className="bi bi-archive-fill text-amber-600"></i> Arsip &amp; Dokumen PSB Permanen
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Rekap akhir tahun ajaran dapat dikunci ke <strong>Arsip Historis PSB</strong> di pengaturan aplikasi (ikut tersimpan pada Backup JSON &amp; Cloud Sync) sehingga grafik komparasi multi-tahun tetap terjaga meski data mentah pendaftar lama telah dibersihkan.
                            </p>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '5. Seleksi Ujian, Pengumuman Kelulusan PDF & Arsip Surat Otomatis',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 space-y-1.5">
                            <strong className="text-gray-800 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-file-earmark-text-fill text-teal-700"></i> Formulir F-PSB &amp; Kartu Ujian (Satuan / Massal)
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Klik ikon cetak pada baris pendaftar—atau centang beberapa peserta lalu pilih <strong>Cetak Formulir (N)</strong> / <strong>Cetak Kartu Ujian (N)</strong>—untuk mencetak lembar verifikasi berkas F-PSB beserta tautan/pratinjau lampiran digital maupun Kartu Peserta Ujian Masuk (nomor tes, ruang, jadwal materi uji, pas foto, dan kolom paraf penguji).
                            </p>
                        </div>
                        <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 space-y-1.5">
                            <strong className="text-gray-800 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-megaphone-fill text-teal-700"></i> Dokumen Pengumuman Kelulusan (PDF) &amp; Modul Surat
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Klik tombol <strong>Pengumuman (PDF)</strong> untuk menerbitkan daftar resmi kategori <em>Diterima</em>, <em>Cadangan</em>, dan <em>Tidak Diterima</em>. Mendukung filter Tahun Ajaran &amp; Jenjang, pengurutan ranking nilai ujian, kustomisasi catatan/petunjuk daftar ulang, serta <strong>simpan otomatis ke Arsip Surat Keluar</strong> di Modul Surat (tersinkronisasi ke Cloud).
                            </p>
                        </div>
                        <div className="bg-indigo-50/70 p-3 rounded-xl border border-indigo-200 space-y-1.5">
                            <strong className="text-indigo-950 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-table text-indigo-700"></i> Cetak Daftar Pendaftar &amp; Rekap Keuangan
                            </strong>
                            <p className="text-[11px] text-indigo-950/90 leading-relaxed">
                                Klik <strong>Cetak Daftar</strong> (atau centang baris lalu klik <strong>Cetak Daftar (N)</strong>) untuk mencetak PDF maupun ekspor Excel. Tersedia sumber data <em>Sesuai Filter</em>, <strong>Hanya Santri Diterima</strong>, <em>Baris Dicentang</em>, atau <em>Semua Pendaftar</em>, lengkap dengan pilihan kolom biodata.
                            </p>
                            <ul className="list-disc pl-4 text-[11px] text-indigo-950/90 space-y-1">
                                <li><strong>Sumber Patokan Biaya Awal:</strong> Di tab <em>Keuangan PSB</em> (atau tombol cepat di tab <em>Kolom</em>), pilih <strong>Master Biaya Aplikasi</strong>, <strong>Isian Form PSB (Per Jenjang)</strong>, atau <strong>Gabungan (Master App + Form PSB)</strong>.</li>
                                <li><strong>Isian Biaya Form PSB (Otomatis per Jenjang):</strong> Opsi jawaban dan jumlah pemilih otomatis dikelompokkan per jenjang meski pertanyaan di form sama (gunakan <strong>Pilih Otomatis</strong> untuk pemetaan cepat; mencentang kolom otomatis mengaktifkan mode form/gabungan). Sistem membaca nominal <code>Rp</code>, singkatan (<code>1,5 jt</code>, <code>500rb</code>), maupun angka tanpa titik, serta mendukung koreksi tarif Rp manual per jenjang/opsi dan tombol opsional <strong>+ Kolom</strong>.</li>
                                <li><strong>Komposisi Total &amp; Rekap Per Jenjang:</strong> Panel rincian menampilkan asal angka <strong>Komposisi Total Kewajiban Daftar Ulang</strong> (pendaftaran + master + form + manual + fallback tagihan). Blok <strong>Rekapitulasi Opsi Biaya Form PSB per Jenjang</strong> otomatis tampil di pratinjau cetak serta menjadi sheet <code>Rekap Biaya per Jenjang</code> di ekspor Excel.</li>
                            </ul>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '6. Tes Tertulis PSB (Desainer Tes & Rekap Nilai Terpadu)',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="text-xs text-gray-600 leading-relaxed">
                        Tab <strong>Tes Tertulis</strong> menggunakan <strong>1 database, URL endpoint, dan provider Cloud yang sama</strong> dengan <em>Desain Formulir</em> (otomatis mengikuti pilihan GAS, Cloudflare D1+R2, Cloudflare R2, atau Supabase) tanpa perlu setup ulang. Menu ini terdiri dari tiga sub-tab:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="bg-teal-50/70 p-3 rounded-xl border border-teal-200 space-y-1.5">
                            <strong className="text-teal-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-ui-radios text-teal-700"></i> Sub-Tab Desainer Tes
                            </strong>
                            <ul className="list-disc pl-4 text-[11px] text-gray-700 space-y-1">
                                <li><strong>Editor Visual (WYSIWYG) Langsung:</strong> Kolom petunjuk, wacana, pertanyaan, rubrik isian, hingga pilihan jawaban &amp; pasangan <em>Menjodohkan</em> mendukung format visual langsung (tebal, miring, garis bawah, coret, sorot kuning, pangkat/indeks, kode, kutipan, daftar berpoin/bernomor, kombinasi tebal+miring, simbol &amp; harakat Arab RTL otomatis, serta rumus LaTeX <code>$...$</code> / <code>$$...$$</code>). Tersedia pintasan keyboard (<code>Ctrl+B</code>, <code>Ctrl+I</code>, <code>Ctrl+U</code>, <code>Ctrl+Shift+X</code>), tombol <em>Hapus Format</em>, toolbar melayang rapi pada pilihan jawaban, dan tombol beralih ke mode <em>Teks Mentah</em> bila diperlukan.</li>
                                <li><strong>Tambah &amp; Sisipkan Soal Cepat:</strong> Di bawah setiap kartu soal tersedia baris <strong>+ Sisipkan</strong> (dan tombol <em>Tambah Soal Berikutnya</em> di bagian bawah) untuk langsung menambahkan soal di posisi tersebut tanpa perlu kembali ke atas. Sistem otomatis menggulir dan memfokuskan kursor ke soal baru.</li>
                                <li><strong>Gelombang Target per Paket Soal:</strong> Pada panel <em>Konfigurasi Tes</em>, setiap paket soal bisa ditetapkan untuk <strong>Semua Gelombang</strong> atau gelombang tertentu (<em>Gelombang 1, 2, 3, dst.</em>). Label gelombang otomatis tampil di pemilih paket, header file HTML tes online, serta lembar cetak soal.</li>
                                <li><strong>5 Jenis Soal &amp; Opsi Tanpa Kunci:</strong> <em>Pilihan Ganda</em>, <em>PG Kompleks</em>, <em>Benar/Salah</em>, <em>Menjodohkan</em> (koreksi otomatis skor parsial &amp; sisi kanan diacak bila pasangan lengkap), dan <em>Isian</em> (koreksi manual dengan rubrik admin). Soal objektif juga dapat diset <strong>Tanpa Kunci (Manual)</strong> bila ingin dinilai langsung oleh penguji.</li>
                                <li><strong>5 Gaya Desain &amp; Opsi Ujian:</strong> Tersedia tema <em>Classic, Modern, Bold, Dark,</em> dan <em>Ceria</em>, plus opsi <strong>timer pengerjaan</strong> (otomatis kirim jawaban seadanya saat waktu habis) serta <strong>acak soal/pilihan</strong>.</li>
                                <li><strong>Jadwal Aktif &amp; Anti-Curang (Khusus HTML Online):</strong> Opsional atur <strong>tanggal &amp; jam buka/tutup</strong> (di luar jadwal tampil layar <em>Belum Dimulai</em> dengan hitung mundur atau <em>Kedaluwarsa</em>), serta <strong>detektor pindah tab / tutup soal</strong> dengan pilihan batas toleransi peringatan sebelum kirim otomatis. <em>Tata Tertib</em> online hanya muncul di file HTML sesuai opsi yang aktif (tidak ikut tercetak di lembar luring).</li>
                                <li><strong>Identitas Peserta Fleksibel:</strong> Meminta <strong>No. Registrasi PSB</strong> (disarankan) dengan fallback pencocokan otomatis lewat <em>Nama Lengkap + Tanggal Lahir (<code>dd/mm/yyyy</code>) / No. WA</em>.</li>
                                <li><strong>Kunci Jawaban Aman:</strong> Kunci benar &amp; rubrik koreksi isian hanya tersimpan di aplikasi admin dan <strong>tidak pernah disertakan</strong> ke file HTML peserta.</li>
                                <li><strong>Cetak Soal (Tes Luring):</strong> Tersedia tombol <em>Cetak Soal</em> (A4/F4) dengan kop resmi, info jenjang &amp; gelombang (bila diatur), kotak identitas tulis tangan, garis jawab isian, dukungan RTL/font Arab otomatis, kode paket acak, serta opsi terpisah <em>Kunci Jawaban (Khusus Penguji)</em>.</li>
                                <li><strong>Atur Bobot Poin ke 100:</strong> Gunakan tombol <em>Atur Bobot ke 100</em> di daftar soal untuk membagi poin otomatis (rasio jenis, persentase kategori, atau bagi rata) dengan total tepat bulat. Poin tiap soal tetap bebas diubah manual.</li>
                                <li><strong>Smart Input (Paste dari Word &amp; Teks Arab):</strong> Tempel banyak soal sekaligus untuk dideteksi otomatis menjadi PG, Menjodohkan (<code>→</code>, <code>=</code>, <code>|</code>, atau Tab Word), maupun Isian (termasuk isian bersub-poin <code>a./b.</code> dengan opsi <em>Pecah Sub-soal</em>). Mendukung penuh <strong>soal berbahasa Arab</strong> (angka <code>١–٩</code>, pilihan <code>أ/ب/ج/د</code>, tanda kunci <code>*</code> / <code>(صحيح)</code> / <code>✓</code> / <code>الإجابة:</code>, serta pemisah bagian Arab).</li>
                            </ul>
                        </div>
                        <div className="bg-indigo-50/70 p-3 rounded-xl border border-indigo-200 space-y-1.5">
                            <strong className="text-indigo-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-clipboard-data-fill text-indigo-700"></i> Sub-Tab Rekap &amp; Penilaian
                            </strong>
                            <ul className="list-disc pl-4 text-[11px] text-gray-700 space-y-1">
                                <li><strong>Tarik Cloud, Manual &amp; Cadangan WA:</strong> Ambil jawaban langsung dari Cloud (terpisah otomatis dari baris pendaftar), input nilai manual (otomatis mengikuti paket aktif dan menampilkan label <code>[Gel. X]</code>), atau impor blok <code>PSB_TEST_START...PSB_TEST_END</code> dari pesan WA / file <code>.txt</code>.</li>
                                <li><strong>Filter Tes &amp; Gelombang:</strong> Saring hasil tes berdasarkan <strong>paket soal</strong> (lengkap dengan label <code>[Gel. X]</code>), <strong>gelombang pendaftar</strong>, status koreksi, maupun kelulusan.</li>
                                <li><strong>Koreksi Otomatis &amp; Manual:</strong> Pilihan Ganda, PG Kompleks, Benar/Salah &amp; Menjodohkan <em>yang memiliki kunci lengkap</em> langsung dinilai otomatis saat ditarik. Soal Isian, soal <strong>Tanpa Kunci</strong>, dan Menjodohkan yang pasangannya belum lengkap otomatis ditandai <em>Menunggu Koreksi</em> lengkap dengan kolom input skor manual (tersedia pula override nilai akhir 0–100).</li>
                                <li><strong>KKM &amp; Status Kelulusan:</strong> Atur nilai minimal (KKM) per tes atau keseluruhan untuk menetapkan status <em>Lulus</em> / <em>Tidak Lulus</em> secara cepat.</li>
                                <li><strong>Konfirmasi Sebelum Terapkan:</strong> Penerapan nilai &amp; status ke <em>Data Pendaftar</em> (satuan maupun massal) selalu melewati <strong>modal konfirmasi</strong> dengan peringatan jika ada peserta yang belum selesai dikoreksi atau belum cocok dengan data pendaftar.</li>
                                <li><strong>Cetak Lembar Jawaban (Koreksi Manual):</strong> Cetak jawaban peserta satuan maupun massal (A4/F4, tiap peserta di halaman baru) dengan dukungan Arab/RTL, kotak <em>Benar/Salah/Sebagian</em>, serta kolom skor &amp; paraf penguji. Opsi kunci jawaban &amp; skor otomatis <strong>otomatis mengikuti desain soal</strong> (aktif default bila template berkunci, mati default bila tanpa kunci — tetap bisa diubah manual), dan soal tanpa kunci otomatis berlabel <em>Koreksi manual</em>.</li>
                            </ul>
                        </div>
                        <div className="bg-emerald-50/70 p-3 rounded-xl border border-emerald-200 space-y-1.5">
                            <strong className="text-emerald-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-whatsapp text-emerald-700"></i> Sub-Tab Kirim Undangan WA
                            </strong>
                            <ul className="list-disc pl-4 text-[11px] text-gray-700 space-y-1">
                                <li><strong>2 Mode (Online &amp; Luring):</strong> Pilih undangan <em>Tes Online</em> (link tersimpan <strong>per paket soal</strong> lengkap dengan jadwal, durasi &amp; aturan) atau <em>Tes Luring</em> (tanggal, jam, ruang/lokasi &amp; catatan perlengkapan).</li>
                                <li><strong>Pencocokan Otomatis Jenjang &amp; Gelombang:</strong> Pada mode otomatis, sistem memprioritaskan paket yang cocok <em>jenjang + gelombang</em> peserta, lalu paket <em>jenjang sama (semua gelombang)</em>, kemudian paket <em>semua jenjang (gelombang sama)</em>.</li>
                                <li><strong>Data Lengkap Siap Salin:</strong> Otomatis mengisi No. Registrasi, Nama Lengkap, Tanggal Lahir (<code>dd/mm/yyyy</code>), Gelombang (<code>&#123;gelombang&#125;</code>), dan No. WA wali dengan template yang bebas diedit &amp; disimpan sebagai default.</li>
                                <li><strong>Status Kirim &amp; Anti Salah Kirim:</strong> Status <em>Terkirim</em> dicatat per <em>santri + paket tes</em>, disertai badge gelombang, peringatan otomatis bila link paket belum diisi atau <strong>jenjang / gelombang paket berbeda</strong>, tombol <em>Edit</em> (pratinjau peserta lengkap dengan info gelombang), <em>Salin</em>, serta <em>Kirim &amp; Lanjut</em> via <code>wa.me</code>.</li>
                            </ul>
                        </div>
                    </div>
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] text-amber-950 flex items-start gap-2">
                        <i className="bi bi-lightbulb-fill text-amber-600 text-sm shrink-0 mt-0.5"></i>
                        <span>
                            <strong>Tips Sebelum Membagikan Soal:</strong> Untuk membuat paket gelombang baru dengan cepat, klik <strong>Duplikat</strong> pada paket lama lalu cukup ganti <em>Gelombang Target</em> dan jadwal ujiannya. Jika Anda mengganti provider cloud atau URL endpoint di <em>Desain Formulir</em>, unduh ulang file HTML tes dari <strong>Desainer Tes</strong> agar mengarah ke endpoint terbaru. Data hasil tes tetap tidak akan masuk sebagai pendaftar ganda di tab <em>Rekap Pendaftar</em>.
                        </span>
                    </div>
                </div>
            )
        },
        {
            title: '7. Integrasi Lintas Modul: Daftar Tunggu, Tahun Ajaran, NIS, Keuangan & WhatsApp',
            color: 'emerald',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="text-xs text-gray-600 leading-relaxed">
                        Saat panitia mengklik <strong>Terima Santri</strong> pada satu peserta atau melakukan <strong>Ubah Status Massal &rarr; Diterima</strong>, sistem mengeksekusi migrasi atomik ke seluruh modul terkait dengan pengaman tahun ajaran dan pesan WhatsApp:
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="bg-emerald-50/70 p-3 rounded-xl border border-emerald-200 space-y-1.5">
                            <strong className="text-emerald-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-person-check-fill text-emerald-700"></i> 1. Tahun Ajaran Masuk, Daftar Tunggu &amp; NIS Berbasis TA
                            </strong>
                            <ul className="list-disc pl-4 text-[11px] text-emerald-900 space-y-1">
                                <li><strong>Pilihan Tahun Ajaran &amp; Hijriah Opsional:</strong> Jika <em>Tahun Ajaran Masuk</em> dari formulir PSB belum ada di Data Master, sistem otomatis membuatnya berstatus <strong>Mendatang</strong> tanpa mengubah TA aktif berjalan. Tersedia pula panel opsional untuk langsung mengatur <strong>label &amp; rentang bulan/tahun Hijriah</strong> (dapat disesuaikan lagi kapan saja di <em>Data Master &rarr; Tahun Ajaran</em>).</li>
                                <li><strong>Daftar Tunggu Santri Baru vs Aktif Langsung:</strong> Untuk PSB tahun depan, mode bawaan adalah <strong>Daftar Tunggu Santri Baru</strong> (status <code>Diterima</code>, belum masuk kelas aktif) agar tidak bercampur dengan santri Kelas 1 yang sedang berjalan. Selama berstatus <code>Diterima</code> di Daftar Tunggu, data santri <strong>sudah bisa diedit tanpa wajib mengisi NIS/kelas/rombel</strong> terlebih dahulu. Saat tahun ajaran baru tiba, buka <em>Data Santri &rarr; Tab Daftar Tunggu PSB</em>, centang santri, lalu klik <strong>Aktifkan &amp; Pilih Kelas</strong> untuk mengubah status ke <strong>Aktif</strong>, memilih kelas/rombel, dan membuat NIS yang tertunda dalam satu langkah.</li>
                                <li><strong>NIS Mengikuti Tahun Ajaran &amp; Opsi Tunda:</strong> Pembuatan NIS otomatis kini mengambil tahun mulai <code>tahunAjaranMasuk</code> (bukan tahun hari penerimaan) pada mode otomatis Custom maupun Global, serta mendukung opsi <strong>Tunda pembuatan NIS</strong> sampai santri diaktifkan di Data Santri.</li>
                                <li><strong>Deteksi Duplikat Aman &amp; Lintas Jenjang:</strong> Pencocokan berdasar ID, NIK, NISN, atau Nama+Tanggal Lahir. Jika nama sama tetapi tanggal lahir salah satu kosong (<code>status_nama</code>), sistem meminta konfirmasi manual agar nama umum tidak tertaut keliru. Untuk <strong>santri lama yang mendaftar ke jenjang/marhalah lebih tinggi</strong> (misal Ibtidaiyah &rarr; Tsanawi), sistem menampilkan konfirmasi <em>lintas jenjang</em> agar penerimaan tidak terblokir sebagai duplikat.</li>
                                <li><strong>Prioritas Data Perbaikan Edit PSB:</strong> Perbaikan nomor HP, tanggal lahir, atau biodata lain dari menu Edit PSB diprioritaskan dan tidak lagi tertimpa oleh data bawaan server lama saat disimpan ulang maupun saat ditarik ke <em>Data Santri</em>.</li>
                            </ul>
                        </div>

                        <div className="bg-teal-50/70 p-3 rounded-xl border border-teal-200 space-y-1.5">
                            <strong className="text-teal-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-card-list text-teal-700"></i> 2. Lampiran Offline (<code>santriBerkas</code>), ZIP &amp; Hapus Cloud
                            </strong>
                            <ul className="list-disc pl-4 text-[11px] text-teal-900 space-y-1">
                                <li>Ringkasan riwayat PSB &amp; <code>customData</code> tampil di <strong>Detail Santri &rarr; Tab Data Lain-lain</strong>, sedangkan lampiran digital yang disimpan ke perangkat tampil di <strong>Tab Berkas</strong> (terenkripsi lokal HKDF <code>berkas-local</code> bila E2EE aktif, dengan proteksi <em>fail-closed</em> saat terkunci).</li>
                                <li>Gunakan tombol <strong>Simpan Lampiran</strong>, <strong>Arsip ZIP</strong>, atau <strong>Hapus Salinan Cloud</strong> di Rekap PSB (penghapusan cloud hanya diizinkan bila salinan lokal sudah <code>tersimpan</code> &amp; memiliki checksum SHA-256 valid, dan salinan lokal tetap dipertahankan).</li>
                            </ul>
                        </div>

                        <div className="bg-amber-50/70 p-3 rounded-xl border border-amber-200 space-y-1.5">
                            <strong className="text-amber-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-cash-coin text-amber-700"></i> 3. Tagihan Daftar Ulang, Biaya Kustom Form PSB &amp; Laporan Tunggakan
                            </strong>
                            <ul className="list-disc pl-4 text-[11px] text-amber-900 space-y-1">
                                <li>Saat klik <strong>Terima Santri</strong>, panitia dapat memilih dua mode penerbitan tagihan beserta <strong>Batas Tanggal Daftar Ulang (<code>jatuhTempo</code>)</strong>:
                                    <ul className="list-disc pl-4 mt-1 space-y-0.5">
                                        <li><strong>Otomatis dari Opsi Form PSB:</strong> Aktif otomatis bila formulir pendaftar memiliki pilihan biaya kustom yang terisi (misalnya infak pembangunan, seragam, atau syahriah). Tarif khusus opsi form yang sudah diatur di <em>Cetak Daftar Pendaftar &amp; Rekap Keuangan PSB</em> ikut terbaca otomatis. Setiap pilihan bernominal positif dipecah menjadi <strong>tagihan terpisah</strong> di <em>Menu Keuangan</em> sesuai jawaban masing-masing santri, mendukung <strong>terima massal lintas jenjang/gelombang</strong>, opsi menyertakan <em>Biaya Pendaftaran</em> &amp; tambahan <em>Master Biaya</em>, serta <em>Nominal Cadangan</em> bagi santri yang belum memilih opsi biaya.</li>
                                        <li><strong>1 Tagihan Tunggal:</strong> Menerbitkan satu tagihan nominal flat dari pengaturan <em>Master Biaya</em> atau nominal manual untuk setiap santri yang diterima.</li>
                                    </ul>
                                </li>
                                <li>Pilihan bernilai <strong>Rp 0</strong> (seperti <em>Beasiswa Penuh</em>) tidak dibuatkan tagihan positif dan tidak tertimpa nominal cadangan; total yang dikirim ke template pesan WhatsApp penerimaan otomatis mengikuti jumlah tagihan masing-masing santri.</li>
                                <li>Di modul <strong>Keuangan &amp; Laporan Tunggakan</strong>, piutang daftar ulang menggunakan tanggal jatuh tempo/tahun ajaran tujuan sehingga tidak prematur terbaca sebagai tunggakan macet sebelum batas waktunya lewat.</li>
                            </ul>
                        </div>

                        <div className="bg-blue-50/70 p-3 rounded-xl border border-blue-200 space-y-1.5">
                            <strong className="text-blue-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-whatsapp text-blue-700"></i> 4. Konfirmasi WA (Diterima, Cadangan &amp; Ditolak) &amp; WA Center
                            </strong>
                            <ul className="list-disc pl-4 text-[11px] text-blue-900 space-y-1">
                                <li>Di modal penerimaan—maupun saat mengubah status ke <strong>Cadangan</strong> atau <strong>Ditolak</strong>—tersedia opsi menyiapkan pesan WhatsApp lengkap dengan editor template, chip variabel, catatan tambahan opsional, pratinjau langsung, dan tombol <strong>Simpan Default WA</strong>.</li>
                                <li>Saat opsi ini aktif, aplikasi <strong>tidak langsung mengarahkan ke WhatsApp</strong>, melainkan membuka layar <strong>Siap Kirim WhatsApp</strong> untuk meninjau/mengedit pesan akhir, menyalin teks, atau membuka WhatsApp secara manual per santri (mendukung satuan maupun massal).</li>
                                <li>Di menu <strong>WhatsApp Communication Center</strong>, seluruh pendaftar PSB tampil sebagai audiens khusus dengan nomor HP &amp; nama wali yang sudah dibersihkan otomatis. Ringkasan metrik PSB tahun aktif juga otomatis tampil pada widget <strong>Dashboard Utama</strong>.</li>
                            </ul>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '8. SOP Kerja Multi-Admin (Hub & Spoke) & Kebijakan Penyimpanan Pasca-PSB',
            color: 'teal',
            content: (
                <div className="space-y-3.5 text-sm text-gray-700">
                    {/* Hub and Spoke */}
                    <div className="bg-gradient-to-br from-teal-900 to-slate-900 p-4 rounded-xl text-white space-y-3 shadow-sm">
                        <div className="flex items-center justify-between">
                            <span className="px-2.5 py-0.5 rounded-full bg-teal-400/20 text-teal-300 text-[10px] font-mono font-bold tracking-wide uppercase border border-teal-400/30">
                                Arsitektur Multi-Posko Terdistribusi
                            </span>
                            <span className="text-[11px] text-teal-200/80 flex items-center gap-1">
                                <i className="bi bi-broadcast"></i> Firebase Realtime / Dropbox Sync
                            </span>
                        </div>
                        <div>
                            <h4 className="font-bold text-base text-white flex items-center gap-2">
                                <i className="bi bi-diagram-3-fill text-teal-400"></i> Pembagian Peran &amp; SOP Sinkronisasi Tim Posko
                            </h4>
                            <p className="text-xs text-slate-300 leading-relaxed mt-1">
                                Didukung cache offline lokal (IndexedDB) dan sinkronisasi <strong>Hub &amp; Spoke</strong>, posko tetap berjalan lancar saat jaringan pondok terputus lalu melakukan rekonsiliasi otomatis ketika internet pulih.
                            </p>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
                            <div className="bg-white/10 p-2.5 rounded-lg border border-white/15 space-y-1">
                                <strong className="text-teal-300 block">1. Koordinator PSB (Hub Master)</strong>
                                <p className="text-[11px] text-slate-300">Mengatur TA PSB Aktif, kuota, konfigurasi backend Cloud, menarik data Cloud harian, serta mengesahkan SK Pengumuman Kelulusan &amp; Arsip Historis.</p>
                            </div>
                            <div className="bg-white/10 p-2.5 rounded-lg border border-white/15 space-y-1">
                                <strong className="text-emerald-300 block">2. Meja Verifikasi, Penguji &amp; Kasir (Spokes)</strong>
                                <p className="text-[11px] text-slate-300">Mencetak F-PSB &amp; Kartu Ujian, memverifikasi berkas Drive/R2/Supabase, menginput skor ujian seleksi, dan menindaklanjuti tagihan daftar ulang.</p>
                            </div>
                        </div>
                    </div>

                    {/* Pasca-PSB */}
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-2 text-xs text-blue-950">
                        <strong className="text-blue-900 text-sm font-bold flex items-center gap-2">
                            <i className="bi bi-info-circle-fill text-blue-600"></i> Kebijakan Penyimpanan &amp; Pembersihan Cloud Pasca-PSB
                        </strong>
                        <p className="leading-relaxed text-blue-900 text-[11px]">
                            Setelah masa PSB selesai dan seluruh pendaftar sudah ditarik: tarik semua berkas ke perangkat lewat <strong>Simpan Lampiran Offline</strong>, unduh cadangan <strong>Excel &amp; Arsip ZIP</strong>, lalu gunakan <strong>Hapus Salinan Cloud</strong> untuk mengosongkan berkas di Drive / R2 / Bucket Privat Supabase / Firebase Storage tanpa menghapus salinan offline di perangkat. Jika baris teks pendaftar di Rekap PSB atau cloud juga dibersihkan saat rotasi tahun baru, <strong>data santri yang sudah diterima di Buku Induk Santri tetap aman dan tidak ikut terhapus</strong>.
                        </p>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-2.5 text-xs text-gray-700">
                        <strong className="text-gray-900 font-bold block text-xs flex items-center gap-1.5">
                            <i className="bi bi-card-checklist text-teal-700"></i> SOP 4 Langkah Penutupan Gelombang / Tahun Ajaran PSB
                        </strong>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-center pt-1">
                            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold">1</span>
                                <strong className="text-slate-900 block text-[11px]">Terima &amp; Tarik Berkas</strong>
                                <p className="text-[10px] text-gray-500">Terima peserta lulus ke <em>Daftar Tunggu PSB</em> (atau langsung Aktif) &amp; simpan lampiran ke perangkat.</p>
                            </div>
                            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold">2</span>
                                <strong className="text-slate-900 block text-[11px]">Ekspor Excel &amp; ZIP</strong>
                                <p className="text-[10px] text-gray-500">Unduh cadangan Excel Rekap &amp; <em>Arsip ZIP</em> berkas offline sebelum bersih-bersih.</p>
                            </div>
                            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold">3</span>
                                <strong className="text-slate-900 block text-[11px]">Kunci &amp; Hapus Cloud</strong>
                                <p className="text-[10px] text-gray-500">Kunci <em>Arsip Historis PSB</em> lalu jalankan <em>Hapus Salinan Cloud</em> agar storage bersih.</p>
                            </div>
                            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1">
                                <span className="w-5 h-5 mx-auto bg-teal-700 text-white rounded-full flex items-center justify-center text-[10px] font-bold">4</span>
                                <strong className="text-slate-900 block text-[11px]">Rotasi TA &amp; Aktifkan</strong>
                                <p className="text-[10px] text-gray-500">Aktifkan TA baru (cek setelan Hijriah) lalu di <em>Data Santri &rarr; Daftar Tunggu</em> klik <em>Aktifkan &amp; Pilih Kelas</em>.</p>
                            </div>
                        </div>
                    </div>
                </div>
            )
        }
    ]
};
