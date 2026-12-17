import React from 'react';
import { PanduanSectionData } from '../panduan';

export const pusatSyncPanduan: PanduanSectionData = {
    id: 'pusat_sync',
    badge: 'UPDATE',
    badgeColor: 'teal',
    title: 'Pusat Sinkronisasi, Resolusi Konflik & Multi-Admin Cloud',
    steps: [
        {
            title: '1. Ikhtisar Operasional: Mode Hub-and-Spoke (R2/Dropbox/WebDAV) vs Real-Time (Firebase/Supabase/D1)',
            color: 'teal',
            content: (
                <div className="space-y-3.5 text-sm text-gray-700">
                    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 text-xs flex items-start gap-2.5">
                        <i className="bi bi-shield-check text-amber-600 shrink-0 text-base mt-0.5"></i>
                        <div>
                            <strong className="font-bold text-amber-900 block mb-0.5">Hak Akses &amp; Delegasi Wewenang Admin Pengepul (syncAdmin):</strong>
                            Menu <strong>Pusat Sync</strong> di sidebar secara otomatis menyesuaikan tampilannya berdasarkan model dan penyedia Cloud yang aktif di <em>Pengaturan &gt; Cloud</em>. Selain <strong>Super Admin</strong>, akses ke halaman ini juga dapat didelegasikan kepada kepala tata usaha atau operator koordinator dengan mengaktifkan izin <strong>&quot;Admin Pengepul (Sync)&quot;</strong> pada menu <em>Pengaturan &gt; User &amp; Keamanan</em>.
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        {/* Mode Hub and Spoke */}
                        <div className="p-3.5 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-2">
                            <div className="flex items-center justify-between border-b border-indigo-200/70 pb-1.5">
                                <h5 className="font-bold text-indigo-900 flex items-center gap-1.5 text-xs">
                                    <span className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center text-[10px] font-black">A</span>
                                    Mode Hub &amp; Spoke (Cloudflare R2 / Dropbox / WebDAV)
                                </h5>
                                <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold uppercase">Pusat Sync</span>
                            </div>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Digunakan ketika pesantren mengandalkan penyimpanan awan berbasis berkas (<em>File-Based Sync</em> / Offline-First). Menu di sidebar akan bernama <strong>Pusat Sync</strong>.
                            </p>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-600 leading-relaxed">
                                <li><strong>Perangkat Staf (Spoke):</strong> Menekan tombol <em>Setor Data</em> di pojok kanan atas untuk mengirim paket perubahan (<code>.json</code> terkompresi) ke folder <code>/inbox</code> di Cloud (Cloudflare R2, Dropbox, atau WebDAV).</li>
                                <li><strong>Komputer Admin Pengepul (Hub):</strong> Membuka <strong>Pusat Sync</strong> untuk meninjau kiriman staf, menyelesaikan konflik jika ada, menggabungkannya ke database induk, lalu menekan <strong>Publikasikan Master</strong>.</li>
                            </ul>
                        </div>

                        {/* Mode Realtime */}
                        <div className="p-3.5 bg-teal-50/70 border border-teal-200 rounded-xl space-y-2">
                            <div className="flex items-center justify-between border-b border-teal-200/70 pb-1.5">
                                <h5 className="font-bold text-teal-900 flex items-center gap-1.5 text-xs">
                                    <span className="w-5 h-5 rounded-full bg-teal-600 text-white flex items-center justify-center text-[10px] font-black">B</span>
                                    Mode Cloud Real-Time (Firebase / Supabase / Cloudflare D1)
                                </h5>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase">Status Cloud</span>
                            </div>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Digunakan ketika pesantren mengaktifkan database live (<em>Firebase Firestore</em>, <em>Supabase PostgreSQL</em>, atau <em>Cloudflare D1 SQLite</em>).
                            </p>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-600 leading-relaxed">
                                <li><strong>Sinkronisasi Otomatis Seketika:</strong> Tidak perlu lagi menggabungkan file inbox manual karena setiap perubahan langsung mengalir antar perangkat via jaringan data.</li>
                                <li><strong>Log Audit Hemat Kuota (Bundel Terjadwal):</strong> Aktivitas staf tetap terekam penuh di <em>Log Audit</em> dan dikirim dalam satu bundel setiap <strong>15 menit</strong> (dapat diubah menjadi 10 menit, 30 menit, atau langsung di <em>Pengaturan &gt; Sync Cloud</em>), serta otomatis terdorong saat tutup tab, logout, atau klik sinkronkan. Hanya Owner/Admin yang dapat membaca bundel audit.</li>
                                <li><strong>Pusat Kontrol &amp; Diagnostik:</strong> Halaman ini berfungsi memantau status koneksi, jumlah entri aktif, serta menjalankan <strong>Tarik Paksa / Unggah Paksa Data Master</strong>.</li>
                            </ul>
                        </div>
                    </div>

                    {/* Cakupan Data Antar-Admin */}
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-2.5">
                        <div className="flex items-center gap-2 text-slate-800 font-bold">
                            <i className="bi bi-database-check text-emerald-600 text-base"></i>
                            <span>Audit Cakupan Data: 100% Seluruh Basis Data &amp; Status Santri Disinkronkan</span>
                        </div>
                        <p className="text-[11px] text-gray-600 leading-relaxed">
                            Pada seluruh opsi sinkronisasi antar-admin (baik <strong>Realtime</strong> maupun <strong>Hub &amp; Spoke</strong>), sistem menyinkronkan <strong>seluruh 41 tabel operasional</strong> tanpa pemotongan status santri (sementara riwayat sync lokal <code>syncHistory</code> dan lampiran offline perangkat <code>santriBerkas</code> sengaja dikecualikan agar kuota cloud tetap hemat dan berkas sensitif terisolasi lokal):
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-[11px]">
                            <div className="p-2 bg-white rounded-lg border border-slate-200 space-y-0.5">
                                <strong className="text-teal-800 font-semibold block">Data Santri &amp; Arsip Induk</strong>
                                <span className="text-gray-600">Semua status (Aktif, Lulus/Alumni, Keluar/Pindah/DO) beserta riwayat mutasi dan biodata lengkap.</span>
                            </div>
                            <div className="p-2 bg-white rounded-lg border border-slate-200 space-y-0.5">
                                <strong className="text-emerald-800 font-semibold block">Keuangan &amp; Akuntansi</strong>
                                <span className="text-gray-600">Tagihan SPP, pembayaran, tabungan santri, mutasi saldo, buku kas, COA, payroll guru, hutang-piutang.</span>
                            </div>
                            <div className="p-2 bg-white rounded-lg border border-slate-200 space-y-0.5">
                                <strong className="text-blue-800 font-semibold block">Akademik &amp; Kesiswaan</strong>
                                <span className="text-gray-600">Rapor santri, absensi harian, jurnal mengajar, setoran tahfizh, jadwal KBM &amp; ujian, jadwal piket.</span>
                            </div>
                            <div className="p-2 bg-white rounded-lg border border-slate-200 space-y-0.5">
                                <strong className="text-purple-800 font-semibold block">Layanan Penunjang</strong>
                                <span className="text-gray-600">Perpustakaan (buku &amp; sirkulasi), UKS (obat &amp; rekam medis), BK (konseling), buku tamu &amp; paket.</span>
                            </div>
                            <div className="p-2 bg-white rounded-lg border border-slate-200 space-y-0.5">
                                <strong className="text-amber-800 font-semibold block">Koperasi &amp; Logistik</strong>
                                <span className="text-gray-600">Produk POS, riwayat transaksi kasir, stok multi-gudang, transfer stok, antrean order, supplier.</span>
                            </div>
                            <div className="p-2 bg-white rounded-lg border border-slate-200 space-y-0.5">
                                <strong className="text-rose-800 font-semibold block">Sistem &amp; Administrasi</strong>
                                <span className="text-gray-600">Pendaftar PSB baru, template/arsip surat, akun user &amp; hak akses, aset tanda tangan &amp; stempel.</span>
                            </div>
                        </div>
                        <div className="p-2.5 bg-emerald-50/80 border border-emerald-200 rounded-lg text-[11px] text-emerald-950 flex items-start gap-2">
                            <i className="bi bi-info-circle-fill text-emerald-600 shrink-0 mt-0.5"></i>
                            <span>
                                <strong>Catatan:</strong> Filter santri aktif <em>hanya</em> berlaku pada saat mengekspor data ke <strong>Portal Publik Wali Santri</strong> demi privasi dan efisiensi kuota. Lampiran offline (<code>santriBerkas</code>) tidak ikut disinkronkan via Sync Cloud—gunakan fitur <em>Cadangan Berkas (.ZIP Terpisah)</em> di menu Backup untuk memindahkan lampiran antar komputer admin.
                            </span>
                        </div>
                        <div className="p-2.5 bg-teal-50/80 border border-teal-200 rounded-lg text-[11px] text-teal-950 flex items-start gap-2">
                            <i className="bi bi-shield-lock-fill text-teal-700 shrink-0 mt-0.5"></i>
                            <span>
                                <strong>E2EE Sync &amp; Karantina Plaintext:</strong> Bila E2EE modul Sync diaktifkan, paket GZIP Hub-and-Spoke (R2/Dropbox/WebDAV), dokumen koleksi <strong>Firebase</strong>, maupun setiap rekaman tabel pada mesin <em>Record-Store</em> (<strong>Cloudflare D1 &amp; Supabase</strong>) otomatis dienkripsi AES-256-GCM sebelum diunggah—server hanya melihat metadata (tabel, ID, urutan <code>serverSeq</code>, waktu) sementara isi data tersimpan sebagai amplop buram. Perangkat yang E2EE-nya masih terkunci akan menolak sinkronisasi (<code>E2EE_LOCKED</code>). Jika ditemukan paket/dokumen cloud yang masih berstatus <em>plaintext</em>, sistem menolaknya secara <em>fail-closed</em> (tidak langsung digabung &amp; tidak dihapus) lalu memasukkannya ke panel <strong>Karantina</strong> di Pusat Sync agar Admin dapat meninjau dan mengeklik <strong>&quot;Terima &amp; enkripsi ulang&quot;</strong> bila sumbernya sah.
                            </span>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '2. SOP 5 Langkah Harian Admin Pengepul (Mode Hub & Spoke: Cloudflare R2 / Dropbox / WebDAV)',
            color: 'indigo',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="leading-relaxed text-xs">
                        Agar seluruh data yang diinput oleh ustadz, wali kelas, kasir, maupun musyrif asrama tergabung secara utuh tanpa saling menimpa, ikuti alur kerja baku 5 langkah berikut di komputer Admin Pengepul:
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
                        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs space-y-1">
                            <span className="w-6 h-6 rounded-lg bg-blue-100 text-blue-700 font-bold flex items-center justify-center text-xs mb-1">1</span>
                            <strong className="text-slate-800 block">Segarkan Inbox</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Klik tombol <strong>Segarkan Inbox</strong> di kanan atas untuk memuat daftar kiriman terbaru dari folder Cloud.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs space-y-1">
                            <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-700 font-bold flex items-center justify-center text-xs mb-1">2</span>
                            <strong className="text-slate-800 block">Intip Rincian</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Klik tombol <strong>Rincian</strong> pada baris file untuk memverifikasi pengirim dan tabel modul apa saja yang diubah.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs space-y-1">
                            <span className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center text-xs mb-1">3</span>
                            <strong className="text-slate-800 block">Gabung Data</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Klik <strong>Gabung</strong> per baris atau <strong>Gabung Semua</strong> untuk memadukan data staff ke database lokal Admin.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs space-y-1">
                            <span className="w-6 h-6 rounded-lg bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center text-xs mb-1">4</span>
                            <strong className="text-slate-800 block">Publikasikan Master</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                <strong>Wajib</strong> klik tombol biru <strong>Publikasikan Master</strong> agar seluruh staff lain dapat menarik data gabungan terbaru.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs space-y-1">
                            <span className="w-6 h-6 rounded-lg bg-amber-100 text-amber-700 font-bold flex items-center justify-center text-xs mb-1">5</span>
                            <strong className="text-slate-800 block">Bersihkan Inbox</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Hapus file yang berstatus <em>Sudah Digabung</em> secara berkala agar kuota penyimpanan Cloud tetap lega.
                            </p>
                        </div>
                    </div>

                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 flex items-center gap-2.5">
                        <i className="bi bi-megaphone-fill text-amber-600 text-base shrink-0"></i>
                        <span>
                            <strong>Banner Pengingat Otomatis:</strong> Setiap kali Anda selesai menggabungkan file staff, sistem akan menampilkan banner pengingat kuning di bagian atas halaman hingga Anda menekan tombol <strong>Publikasikan Master</strong>.
                        </span>
                    </div>
                </div>
            )
        },
        {
            title: '3. Fitur Inspeksi Isi File ("Rincian") & Penggabungan Massal ("Gabung Semua")',
            color: 'blue',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="bg-white p-3.5 rounded-xl border border-gray-200 shadow-2xs space-y-2">
                            <h5 className="font-bold text-slate-900 flex items-center gap-1.5 text-xs">
                                <i className="bi bi-eye-fill text-teal-600"></i> Inspeksi Paket Sebelum Merge (Tombol &quot;Rincian&quot;)
                            </h5>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Sebelum menggabungkan kiriman staff, Anda dapat mengeklik tombol <strong>Rincian</strong> untuk membuka jendela pratinjau isi paket:
                            </p>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-600">
                                <li>Menampilkan identitas <strong>Pengirim</strong> dan <strong>Waktu Paket Dibuat</strong>.</li>
                                <li>Menampilkan jenis sinkronisasi: <em>Inkremental (Hanya Perubahan)</em> atau <em>Salinan Penuh (Full Sync)</em>.</li>
                                <li>Menampilkan <strong>Rincian Tabel yang Diubah</strong> beserta jumlah baris data per modul (misal: <em>Data Santri: 12 data</em>, <em>Absensi Santri: 45 data</em>).</li>
                            </ul>
                        </div>

                        <div className="bg-white p-3.5 rounded-xl border border-gray-200 shadow-2xs space-y-2">
                            <h5 className="font-bold text-slate-900 flex items-center gap-1.5 text-xs">
                                <i className="bi bi-collection-play-fill text-emerald-600"></i> Penggabungan Berurutan Otomatis (&quot;Gabung Semua&quot;)
                            </h5>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Jika terdapat lebih dari 1 file berstatus <strong>Baru</strong> di Inbox, tombol hijau <strong>Gabung Semua (N)</strong> akan muncul di header:
                            </p>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-600">
                                <li><strong>Urutan Kronologis (FIFO):</strong> Sistem otomatis mengurutkan dan menggabungkan file dari yang <em>paling awal dikirim</em> hingga yang <em>paling baru</em> agar kronologi perubahan data akurat.</li>
                                <li><strong>Jeda Otomatis Saat Konflik:</strong> Jika pada salah satu file terdeteksi konflik data dengan komputer Admin, antrean otomatis berhenti sejenak dan menampilkan jendela <em>Resolusi Konflik</em>.</li>
                            </ul>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '4. Panduan Resolusi Konflik Multi-Tabel (Local vs Staff vs Mix & Match)',
            color: 'purple',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="leading-relaxed text-xs">
                        Konflik terjadi apabila <strong>rekaman yang sama</strong> (misalnya biodata santri yang sama atau tagihan yang sama) telah diubah di komputer Admin pada waktu yang lebih baru dibandingkan paket yang dikirim oleh staff. Sistem memindai <strong>seluruh tabel sekaligus</strong> dalam satu file dan menampilkan modal perbandingan berdampingan:
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/50 space-y-1.5">
                            <strong className="text-blue-900 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-laptop text-blue-600"></i> 1. Gunakan Semua Data Lokal
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Mempertahankan 100% data yang saat ini ada di komputer Admin dan mengabaikan perubahan dari staff untuk item yang sedang ditampilkan.
                            </p>
                        </div>

                        <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/50 space-y-1.5">
                            <strong className="text-emerald-900 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-cloud-check text-emerald-600"></i> 2. Gunakan Semua Data Staff
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Menerima penuh seluruh kolom pembaruan yang dikirim oleh staff dan menimpa versi lokal di komputer Admin untuk item tersebut.
                            </p>
                        </div>

                        <div className="p-3.5 rounded-xl border border-purple-200 bg-purple-50/50 space-y-1.5">
                            <strong className="text-purple-900 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-stars text-purple-600"></i> 3. Mix &amp; Match (Per Kolom)
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Klik langsung kotak field tertentu di kolom kiri (Lokal) dan field lain di kolom kanan (Staff) untuk memilih nilai terbaik per baris, lalu klik <strong>Simpan Hasil Campuran</strong>.
                            </p>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '5. Manajemen Kuota Cloud & Audit Riwayat Penggabungan',
            color: 'orange',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                            <strong className="text-slate-900 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-trash3-fill text-red-600"></i> Pembersihan File Inbox Cloud
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                File yang sudah berstatus <span className="text-emerald-700 font-bold">Sudah Digabung</span> datanya telah tersimpan aman di database komputer Admin. Klik tombol <strong>&quot;Bersihkan yang Sudah Digabung&quot;</strong> untuk menghapus file-file lama tersebut dari folder penyimpanan Cloud (R2/Dropbox/WebDAV) agar kuota penyimpanan tetap lega.
                            </p>
                        </div>

                        <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                            <strong className="text-slate-900 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-clock-history text-teal-600"></i> Tab Riwayat Penggabungan
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Mencatat jejak waktu penggabungan, nama pengirim, nama berkas, jumlah baris data yang masuk, serta akun Admin yang mengeksekusi penggabungan. Perhatian: jangan menekan <em>Bersihkan Log Riwayat</em> sebelum file yang sudah digabung dihapus dari Cloud agar file lama tidak terbaca sebagai &quot;Baru&quot; kembali.
                            </p>
                        </div>
                    </div>

                    <div className="p-3.5 bg-teal-50/80 border border-teal-200 rounded-xl text-xs text-teal-950 space-y-1.5">
                        <strong className="font-bold text-teal-900 flex items-center gap-1.5">
                            <i className="bi bi-shield-lock-fill text-teal-600 text-sm"></i> Proteksi Otomatis Data Lokal yang Lupa Disetor (Pemisahan Terakhir Setor vs Unduh Master):
                        </strong>
                        <p className="text-[11px] text-gray-700 leading-relaxed">
                            Apabila seorang staf (misal Admin Keuangan atau Wali Kelas) lupa menekan <strong>Setor Data</strong> di hari sebelumnya, sementara Admin Pusat sudah mempublikasikan Master Data baru dari staf lain, <strong>data lokal staf yang belum disetor dijamin 100% aman dan tidak akan tertimpa</strong> saat staf tersebut login keesokan harinya:
                        </p>
                        <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700">
                            <li><strong>Pemisahan Penanda Waktu (Watermark):</strong> Sistem mencatat waktu <em>Terakhir Setor (Push)</em> dan <em>Terakhir Unduh Master (Pull)</em> secara terpisah di modal Sinkronisasi.</li>
                            <li><strong>Prioritas Data Lokal Belum Disetor:</strong> Saat <em>Auto-Pull Master</em> berjalan ketika login, sistem otomatis melindungi seluruh record lokal yang dimodifikasi setelah waktu setor terakhir dan tetap mempertahankannya di dalam antrean <strong>Perubahan Belum Disinkronkan</strong>.</li>
                            <li><strong>Pengingat Login &amp; Peringatan Logout:</strong> Sistem menampilkan notifikasi pengingat otomatis saat login serta peringatan konfirmasi saat hendak <em>Logout</em> apabila masih ada pekerjaan lokal yang belum disetor ke Cloud.</li>
                        </ul>
                    </div>
                </div>
            )
        },
        {
            title: '6. Panel Kontrol Mode Real-Time: Firebase, Supabase & Cloudflare D1',
            color: 'green',
            content: (
                <div className="space-y-3.5 text-sm text-gray-700">
                    <p className="leading-relaxed text-xs">
                        Saat pesantren menggunakan salah satu penyedia <strong>Mode Real-Time</strong>, menu sidebar berubah menjadi panel pemantauan &amp; kontrol langsung sesuai penyedia aktif:
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="bg-teal-50/60 p-3.5 rounded-xl border border-teal-200 space-y-2">
                            <strong className="text-teal-950 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-fire text-amber-500"></i> A. Status &amp; Kontrol Firebase Cloud
                            </strong>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700">
                                <li><strong>Tarik &amp; Segarkan dari Firebase:</strong> Mengunduh ulang seluruh koleksi dari Firebase Hub ke perangkat lokal (wajib dijalankan lebih dulu saat laptop baru selesai pairing).</li>
                                <li><strong>Unggah Semua ke Firebase:</strong> Mendorong seluruh isi database lokal ke Firebase Hub (dipakai saat migrasi awal atau pasca <em>Restore Backup JSON</em>).</li>
                                <li><strong>Sinkronkan Pendaftar PSB:</strong> Menyelaraskan dua arah khusus data pendaftar santri baru di meja posko PSB.</li>
                            </ul>
                        </div>

                        <div className="bg-cyan-50/60 p-3.5 rounded-xl border border-cyan-200 space-y-2">
                            <strong className="text-cyan-950 flex items-center gap-1.5 font-bold">
                                <i className="bi bi-hdd-stack-fill text-cyan-700"></i> B. Status &amp; Kontrol Cloudflare D1 / Supabase
                            </strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Menampilkan lencana peran (<code>OWNER</code>/<code>ADMIN</code>/<code>STAFF</code>/<code>VIEWER</code>), <strong>Cursor <code>serverSeq #N</code></strong>, dan jumlah <strong>Antrean Offline</strong> beserta 3 tombol kendali:
                            </p>
                            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-700">
                                <li><strong>Tarik Perubahan Baru:</strong> Menarik rekaman terbaru sejak kursor <code>#serverSeq</code> terakhir, lalu mendorong antrean perangkat ini.</li>
                                <li><strong>Kirim Antrean (N):</strong> Mengirim perubahan lokal yang sempat tertunda saat perangkat offline dalam batch aman.</li>
                                <li><strong>Unggah Semua ke D1 / Supabase:</strong> Mendorong penuh seluruh tabel lokal ke server untuk inisialisasi pertama kali atau setelah <em>Restore Backup</em>.</li>
                            </ul>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '7. Panel Status Sinkronisasi Seragam, Proteksi Perangkat Kosong & Pindah Penyedia Aman',
            color: 'blue',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs space-y-2 text-xs">
                        <strong className="text-slate-900 font-bold flex items-center gap-1.5">
                            <i className="bi bi-activity text-teal-600"></i> 5 Metrik Wajib pada Panel Status Sinkronisasi Seragam (Semua 6 Penyedia)
                        </strong>
                        <p className="text-[11px] text-gray-600 leading-relaxed">
                            Baik di mode Hub &amp; Spoke maupun Real-Time, bagian atas halaman Pusat Sync menampilkan 5 kotak diagnosa seragam:
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-[11px]">
                            <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                                <strong className="text-slate-800 block">1. Terakhir Sinkron</strong>
                                <span className="text-gray-600">Waktu sinkron terakhir beserta detail waktu <em>Tarik</em> dan <em>Kirim</em> secara terpisah.</span>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                                <strong className="text-slate-800 block">2. Antrean Tertunda</strong>
                                <span className="text-gray-600">Jumlah perubahan offline yang menunggu dikirim ke Cloud (atau status otomatis SDK di Firebase).</span>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                                <strong className="text-slate-800 block">3. Pembatasan Role</strong>
                                <span className="text-gray-600">Menampilkan tabel yang dilewati/ditolak karena batas peran (<code>staff</code>/<code>viewer</code>) atau akses dicabut. Klik <em>Rincian</em> untuk daftar tabelnya.</span>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                                <strong className="text-slate-800 block">4. Selisih Jam</strong>
                                <span className="text-gray-600">Mengukur selisih jam laptop terhadap jam server. Muncul peringatan bila melenceng <code>&gt; 2 menit</code> (segera aktifkan jam otomatis di OS).</span>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                                <strong className="text-slate-800 block">5. Audit Saldo &amp; Stok</strong>
                                <span className="text-gray-600">Mendeteksi selisih saldo uang saku &amp; stok koperasi pasca-sync, dilengkapi tombol <strong>Perbaiki</strong> saldo dari riwayat.</span>
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50/70 space-y-1.5">
                            <strong className="text-rose-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-database-exclamation text-rose-600"></i> Proteksi Perangkat Baru Kosong
                            </strong>
                            <p className="text-[11px] text-rose-900 leading-relaxed">
                                Jika database lokal perangkat ini masih <strong>0 catatan inti</strong> (perangkat baru atau habis hapus cache), sistem mencegah Anda menimpa cloud secara tidak sengaja: menekan <strong>Publikasikan Master</strong> atau <strong>Unggah Semua</strong> akan memunculkan dialog merah <em>&quot;Peringatan Perangkat Kosong&quot;</em>. Tekan <strong>Batal</strong>, lalu jalankan <strong>Tarik Data / Ambil Master</strong> terlebih dahulu.
                            </p>
                        </div>

                        <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/70 space-y-1.5">
                            <strong className="text-amber-950 font-bold flex items-center gap-1.5">
                                <i className="bi bi-arrow-left-right text-amber-600"></i> Pindah Penyedia Tanpa Hilang Data
                            </strong>
                            <p className="text-[11px] text-amber-900 leading-relaxed">
                                Saat mengganti penyedia di <em>Pengaturan &gt; Sync Cloud</em> (misal Dropbox &rarr; R2 atau Firebase &rarr; Supabase/D1), modal <strong>Konfirmasi Pindah Penyedia Sinkronisasi</strong> mengecek apakah masih ada antrean tertunda di penyedia lama. Data santri/keuangan lokal tetap utuh 100%, kredensial lama tidak dihapus, dan kursor/ETag lama diisolasi otomatis.
                            </p>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '8. FAQ: Mengapa Kunci Admin PSB & Portal Kosong di PC Baru?',
            color: 'amber',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/80 text-xs text-amber-950 flex items-start gap-2.5">
                        <i className="bi bi-shield-lock-fill text-amber-600 text-base shrink-0 mt-0.5"></i>
                        <div className="leading-relaxed text-[11px]">
                            <strong className="block mb-0.5">Demi keamanan, kunci rahasia admin sengaja tidak ikut dikirim ke cloud.</strong>
                            Aturan ini berlaku di seluruh 6 penyedia sinkronisasi (Dropbox, WebDAV, Cloudflare R2, Firebase, Cloudflare D1, dan Supabase) — <strong>meskipun Enkripsi E2EE sedang aktif</strong> — serta pada file <strong>backup <code>.json</code> polos (tanpa password)</strong>. Tujuannya agar kunci berwenang tinggi tidak ikut tersebar ke perangkat staf atau terbaca bila akun penyimpanan cloud/file backup biasa bocor.
                        </div>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                            <thead>
                                <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                                    <th className="py-2 px-3 font-bold">Fitur / Modul</th>
                                    <th className="py-2 px-3 font-bold">Ikut Sinkron Otomatis</th>
                                    <th className="py-2 px-3 font-bold">Tetap Lokal (Tidak Ikut Sync)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-600 align-top">
                                <tr>
                                    <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">PSB Cloud</td>
                                    <td className="py-2 px-3">Pilihan penyedia, URL endpoint, <code>PUBLIC_KEY</code>, folder Drive / bucket Supabase, metode kirim, &amp; template formulir.</td>
                                    <td className="py-2 px-3"><code>ADMIN_KEY</code> (<code>cloudAdminKey</code>), <code>API_KEY</code> (<code>cloudApiKey</code>), serta sesi login admin Supabase (sementara per browser).</td>
                                </tr>
                                <tr>
                                    <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">Portal Wali</td>
                                    <td className="py-2 px-3">Pilihan penyedia, URL endpoint, <code>PUBLIC_KEY</code>, Publishable/Anon Key Supabase, tema, &amp; pengumuman.</td>
                                    <td className="py-2 px-3"><code>ADMIN_KEY</code> GAS (<code>gasAdminKey</code>), <code>ADMIN_KEY</code> Cloudflare Worker (<code>cloudflareApiKey</code>), serta sesi login admin Supabase (sementara per browser).</td>
                                </tr>
                                <tr>
                                    <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">Rapor Cloud</td>
                                    <td className="py-2 px-3">Pilihan penyedia, URL endpoint, mode tab, tujuan WA, &amp; key yang tersimpan setelah menekan <em>Simpan Default Pondok</em>.</td>
                                    <td className="py-2 px-3">Tidak ada yang dibuang. <em>Tip:</em> jika memakai Cloudflare D1/R2 dengan <code>API_KEY</code> rahasia, aktifkan <strong>E2EE Sinkronisasi</strong>.</td>
                                </tr>
                                <tr>
                                    <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">AI Assistant (BYOK)</td>
                                    <td className="py-2 px-3">Pilihan penyedia &amp; model AI yang digunakan.</td>
                                    <td className="py-2 px-3">API key pribadi (Gemini, OpenAI, OpenRouter).</td>
                                </tr>
                                <tr>
                                    <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">Koneksi Sync Cloud</td>
                                    <td className="py-2 px-3">Tidak ada (diatur mandiri per perangkat atau lewat kode pairing).</td>
                                    <td className="py-2 px-3">Seluruh token/kunci koneksi sync (<code>cloudSyncConfig</code>). <em>Catatan:</em> backup <code>.json</code> polos juga membuang kunci D1/R2/Supabase.</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div className="p-3.5 rounded-xl border border-teal-200 bg-teal-50/70 text-[11px] text-teal-950 space-y-1.5 leading-relaxed">
                        <strong className="font-bold flex items-center gap-1.5 text-teal-900 text-xs">
                            <i className="bi bi-pc-display-horizontal text-teal-600"></i> Cara Pindah PC / Mengisi Ulang Kunci Admin
                        </strong>
                        <ul className="list-disc pl-4 space-y-1">
                            <li><strong>Cara Cepat (Sekali Jalan):</strong> Buat <strong>Cadangan Terenkripsi (<code>.json</code> dengan password AES-GCM)</strong> di <em>Pengaturan &gt; Backup &amp; Restore</em> pada PC utama, lalu restore di PC baru. Seluruh data sekaligus kunci admin ikut terbawa dengan aman.</li>
                            <li><strong>Cara Manual via Cloud Sync:</strong> Tarik Master Data seperti biasa (URL &amp; pengaturan umum langsung terisi), lalu buka menu <strong>PSB &gt; Koneksi Cloud</strong> dan <strong>Portal Wali</strong> untuk menempel <code>ADMIN_KEY</code> lama dari PC utama.</li>
                            <li><strong>Penting — Jangan Klik &ldquo;Acak Ulang&rdquo;:</strong> Jika URL endpoint sudah terhubung ke server yang aktif, <strong>jangan</strong> klik <em>Acak Ulang</em> kecuali Anda memang berencana mengganti kunci dan men-deploy ulang script GAS / Cloudflare Worker Anda.</li>
                        </ul>
                    </div>
                </div>
            )
        }
    ]
};
