import React from 'react';
import { PanduanSectionData } from '../panduan';

export const r2Panduan: PanduanSectionData = {
    id: 'r2',
    badge: 'NEW',
    badgeColor: 'orange',
    title: 'Cloudflare R2 (Hub & Spoke Privat via Worker)',
    steps: [
        {
            title: '1. Mengapa Menggunakan Cloudflare R2 via Worker?',
            color: 'orange',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="bg-orange-50 p-4 rounded-xl border-l-4 border-orange-500 text-xs text-orange-950 space-y-2">
                        <p className="font-bold text-sm text-orange-900 flex items-center gap-2">
                            <i className="bi bi-box-seam-fill text-orange-600"></i>
                            Penyimpanan Objek Privat + Pola Dua Kunci (Admin &amp; Staff)
                        </p>
                        <p className="leading-relaxed">
                            <strong>Cloudflare R2</strong> kini berjalan melalui <strong>Cloudflare Worker</strong> ber-binding langsung ke bucket R2 privat.
                            Kunci S3 bucket tidak pernah disimpan di browser atau dibagikan ke komputer staf! Admin hanya membagikan{' '}
                            <em>Staff Key</em> (khusus setor inbox &amp; baca master), sedangkan <em>Admin Key</em> disimpan di komputer Admin Pusat saja.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-hdd-fill text-orange-600"></i> 10 GB Kuota Gratis
                            </span>
                            <p className="text-[11px] text-gray-600">
                                Kuota gratis bulanan Cloudflare R2: 10 GB-month, 1 juta Class A ops &amp; 10 juta Class B ops, dengan $0 biaya egress.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-shield-lock-fill text-green-600"></i> Keamanan Dua Kunci
                            </span>
                            <p className="text-[11px] text-gray-600">
                                Staff hanya bisa menyetor paket inbox &amp; mengunduh Master; tidak dapat membaca/menghapus inbox staf lain atau menimpa Master.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-infinity text-blue-600"></i> Kontrol Konkurensi 412
                            </span>
                            <p className="text-[11px] text-gray-600">
                                Worker menggunakan kondisi atomik R2 (If-Match ETag) sehingga publikasi master ganda tidak saling menimpa secara diam-diam.
                            </p>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '2. Cara Setup Bucket & Worker di Cloudflare (Admin Pusat)',
            color: 'orange',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p>Ikuti langkah berikut di dashboard Cloudflare (sekitar 3 menit, gratis tanpa kartu kredit untuk kuota R2/Workers):</p>
                    <ol className="list-decimal pl-5 space-y-2.5 text-xs bg-gray-50 p-3.5 rounded-xl border border-gray-200">
                        <li>
                            <strong>Buat Bucket R2 Privat:</strong> Buka <a href="https://dash.cloudflare.com" target="_blank" rel="noreferrer" className="text-orange-600 font-bold underline">dash.cloudflare.com</a> &gt; <strong>R2 Object Storage &gt; Create bucket</strong> (misal: <code className="bg-white px-1.5 py-0.5 rounded border border-gray-300 font-bold text-orange-700">esantri-sync-bucket</code>). Pastikan <strong>Public Access (R2.dev)</strong> tetap nonaktif.
                        </li>
                        <li>
                            <strong>Buat Worker &amp; Tempel Skrip:</strong>
                            <ul className="list-disc pl-4 mt-1 space-y-1 text-gray-600">
                                <li>Di aplikasi e-Santri, buka <strong>Pengaturan &gt; Cloud &gt; Cloudflare R2</strong>, lalu klik <strong>Salin Skrip Worker</strong>.</li>
                                <li>Di Cloudflare Dashboard, buka <strong>Workers &amp; Pages &gt; Create &gt; Create Worker</strong> (misal: <code>esantri-r2-sync</code>).</li>
                                <li>Hapus kode bawaan, tempel skrip Worker R2 e-Santri, lalu klik <strong>Deploy</strong>.</li>
                            </ul>
                        </li>
                        <li>
                            <strong>Pasang Binding R2 Bucket:</strong>
                            <ul className="list-disc pl-4 mt-1 space-y-1 text-gray-600">
                                <li>Masuk ke menu <strong>Settings &gt; Bindings &gt; Add &gt; R2 Bucket</strong> pada Worker tersebut.</li>
                                <li>Isi Variable name persis dengan huruf besar: <code className="bg-white px-1.5 py-0.5 rounded border font-bold text-orange-700">BUCKET</code>.</li>
                                <li>Pilih bucket R2 yang Anda buat di langkah 1, lalu simpan/deploy ulang.</li>
                            </ul>
                        </li>
                        <li>
                            <strong>Tambahkan Secret ADMIN_KEY &amp; STAFF_KEY:</strong>
                            <ul className="list-disc pl-4 mt-1 space-y-1 text-gray-600">
                                <li>Masuk ke <strong>Settings &gt; Variables and Secrets &gt; Add</strong> (pilih tipe <strong>Secret</strong>).</li>
                                <li>Tambahkan <code className="bg-white px-1 rounded border font-bold">ADMIN_KEY</code> (string acak panjang, khusus komputer Admin Pusat).</li>
                                <li>Tambahkan <code className="bg-white px-1 rounded border font-bold">STAFF_KEY</code> (string acak panjang yang <strong>berbeda</strong> dari <code>ADMIN_KEY</code>).</li>
                            </ul>
                        </li>
                    </ol>
                </div>
            )
        },
        {
            title: '3. Konfigurasi & Uji Koneksi di Komputer Admin Pusat',
            color: 'orange',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <ol className="list-decimal pl-5 space-y-2 text-xs bg-white p-3.5 rounded-xl border border-orange-200">
                        <li>Buka <strong>Pengaturan &gt; Sync Cloud</strong> &rarr; pada Langkah 1 pilih <strong>Mode Hub &amp; Spoke</strong>, lalu pada Langkah 2 pilih <strong>Cloudflare R2 (Worker API)</strong>.</li>
                        <li>Masukkan <strong>Cloudflare Worker URL</strong> (contoh: <code>https://esantri-r2-sync.username.workers.dev</code>).</li>
                        <li>Di komputer Admin Pusat, masukkan <strong>Staff Key</strong> (<code>STAFF_KEY</code>) sekaligus <strong>Admin Key</strong> (<code>ADMIN_KEY</code>). <em>(Perangkat staf nantinya tidak akan pernah mengisi kolom Admin Key.)</em></li>
                        <li>Klik <strong>Uji Koneksi</strong> untuk memastikan Worker aktif, versi skrip tidak usang, binding <code>BUCKET</code> terbaca, dan autentikasi Admin/Staff valid.</li>
                        <li>Klik <strong>Simpan Perubahan</strong> di bagian bawah layar. Jika database lokal Admin sudah berisi data pondok, buka menu <strong>Pusat Sync</strong> &rarr; klik <strong>Publikasikan Master</strong> untuk pertama kali.</li>
                    </ol>
                    <div className="p-3 bg-green-50 border border-green-200 rounded-xl text-green-900 text-xs flex items-center gap-2">
                        <i className="bi bi-shield-lock-fill text-green-600 text-base"></i>
                        <span><code>Admin Key</code> dan <code>Staff Key</code> otomatis disaring dari ekspor JSON polos, log audit, dan sinkronisasi eksternal. Jika muncul peringatan skrip versi lama saat Uji Koneksi, klik <strong>Salin Skrip Worker</strong> lalu deploy ulang di Cloudflare.</span>
                    </div>
                </div>
            )
        },
        {
            title: '4. Membagikan Akses ke Perangkat Staff (Pairing Code v2)',
            color: 'purple',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="text-xs">
                        Staf tidak perlu membuka dashboard Cloudflare dan tidak pernah menerima <code>ADMIN_KEY</code>.
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3.5 bg-purple-50 border border-purple-200 rounded-xl space-y-1.5">
                            <strong className="text-purple-900 block font-bold flex items-center gap-1.5">
                                <span className="w-5 h-5 rounded-full bg-purple-600 text-white flex items-center justify-center text-[10px]">A</span>
                                Komputer Admin (Pusat)
                            </strong>
                            <ol className="list-decimal pl-4 space-y-1 text-[11px] text-gray-600 leading-relaxed">
                                <li>Di panel R2, klik tombol <strong>&quot;Bagikan Sesi Pairing Staff&quot;</strong>.</li>
                                <li>Tentukan <strong>Passphrase</strong> pelindung minimal 6 karakter lalu klik <strong>Enkripsi &amp; Buat Kode</strong>.</li>
                                <li>Kirimkan kode <code>ESANTRI-CLOUD2-...</code> dan passphrase lewat dua saluran terpisah (misal WA + SMS/telepon).</li>
                            </ol>
                        </div>
                        <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl space-y-1.5">
                            <strong className="text-blue-900 block font-bold flex items-center gap-1.5">
                                <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">B</span>
                                Komputer Staf (Cabang / Spoke)
                            </strong>
                            <ol className="list-decimal pl-4 space-y-1 text-[11px] text-gray-600 leading-relaxed">
                                <li>Buka <strong>Pengaturan &gt; Sync Cloud</strong> &rarr; gulir ke kotak <strong>&quot;B. Setup Cepat (Untuk Staff)&quot;</strong>.</li>
                                <li>Tempel kode <code>ESANTRI-CLOUD2-...</code>, isi <strong>Passphrase</strong> yang muncul di bawahnya, lalu klik <strong>Hubungkan</strong>.</li>
                                <li>Sistem memverifikasi <code>STAFF_KEY</code> dan langsung mengunduh akun serta Master Data terbaru (bila sudah dipublikasikan Admin).</li>
                            </ol>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '5. SOP Operasional Harian R2 (Staff vs Admin Pusat)',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3.5 bg-white rounded-xl border border-slate-200 space-y-1.5">
                            <strong className="text-slate-900 font-bold block">Alur Harian Perangkat Staf (Spoke)</strong>
                            <ol className="list-decimal pl-4 space-y-1 text-[11px] text-gray-600 leading-relaxed">
                                <li><strong>Pagi / Saat Login:</strong> Aplikasi menarik Master Data terbaru secara otomatis saat login (<em>Auto-Pull</em>) tanpa menimpa kerjaan lokal yang lupa disetor.</li>
                                <li><strong>Siang:</strong> Input data transaksi/absensi seperti biasa (tetap jalan saat offline).</li>
                                <li><strong>Sore:</strong> Klik tombol <strong>Setor Data</strong> (atau aktifkan <em>Auto Sync Tiap 5 Menit</em>) untuk mengirim paket GZIP terenkripsi ke inbox R2.</li>
                            </ol>
                        </div>
                        <div className="p-3.5 bg-white rounded-xl border border-slate-200 space-y-1.5">
                            <strong className="text-slate-900 font-bold block">Alur Harian Komputer Admin Pusat (Hub)</strong>
                            <ol className="list-decimal pl-4 space-y-1 text-[11px] text-gray-600 leading-relaxed">
                                <li>Buka menu <strong>Pusat Sync</strong> &rarr; klik <strong>Segarkan Inbox</strong>.</li>
                                <li>Tinjau isi paket via <strong>Rincian</strong>, lalu klik <strong>Gabung</strong> atau <strong>Gabung Semua</strong> (selesaikan konflik jika muncul).</li>
                                <li>Klik <strong>Publikasikan Master</strong> (wajib agar staf menerima gabungan terbaru) dan klik <strong>Bersihkan yang Sudah Digabung</strong> berkala.</li>
                            </ol>
                        </div>
                    </div>
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                        <strong>Catatan Rotasi &amp; Keamanan:</strong> Karena <code>STAFF_KEY</code> dipakai bersama oleh seluruh perangkat staf, apabila ada staf yang berhenti bertugas, ganti Secret <code>STAFF_KEY</code> di Worker Cloudflare lalu bagikan Kode Pairing v2 baru ke perangkat yang masih aktif.
                    </p>
                </div>
            )
        }
    ]
};
