import React from 'react';
import { PanduanSectionData } from '../panduan';

export const d1Panduan: PanduanSectionData = {
    id: 'd1',
    badge: 'REAL-TIME',
    badgeColor: 'cyan',
    title: 'Cloudflare D1 + Workers (Edge SQLite Real-Time)',
    steps: [
        {
            title: '1. Arsitektur & Batas Gratis Resmi Cloudflare D1 + Workers',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="bg-cyan-50 p-4 rounded-xl border-l-4 border-cyan-500 text-xs text-cyan-950 space-y-2">
                        <p className="font-bold text-sm text-cyan-900 flex items-center gap-2">
                            <i className="bi bi-hdd-stack text-cyan-600"></i>
                            Database Serverless SQLite + Polling Adaptif (5s Aktif / 45s Tersembunyi)
                        </p>
                        <p className="leading-relaxed">
                            <strong>Cloudflare D1</strong> menyimpan setiap baris dokumen e-Santri dalam tabel SQLite dengan
                            urutan global <code>server_seq</code> dan manajemen anggota berbasis hash SHA-256. Aplikasi menarik
                            perubahan baru secara inkremental menggunakan kursor <code>serverSeq</code> sehingga hemat baca D1.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-eye-fill text-cyan-600"></i> 5 Juta Baris Baca / 100 Ribu Tulis / Hari
                            </span>
                            <p className="text-[11px] text-gray-600">
                                Kuota gratis D1 disertai penyimpanan 5 GB. Maksimum ukuran 1 nilai/baris D1: <strong>2 MB</strong> (aplikasi menjaga batas aman 1,5 MB) &amp; maks <strong>100</strong> parameter per query SQL.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-cpu text-green-600"></i> Workers Free: 10 ms CPU / Request
                            </span>
                            <p className="text-[11px] text-gray-600">
                                Oleh karena batas 10 ms waktu CPU pada Workers Free (128 MB RAM), aplikasi mengirim perubahan dalam potongan kecil (<code>batchSize=25</code>) dan menarik halaman kecil (<code>limit=150</code>).
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-shield-lock-fill text-amber-600"></i> Pola Dua Kunci + E2EE
                            </span>
                            <p className="text-[11px] text-gray-600">
                                <code>OWNER_KEY</code> tersimpan privat di perangkat Pemilik. Perangkat staff memakai <strong>Member Key</strong> (admin/staff/viewer) yang bisa dicabut kapan saja.
                            </p>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '2. Setup Database D1 & Deploy Worker (Salin-Tempel Manual)',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <ol className="list-decimal pl-5 space-y-2.5 text-xs bg-gray-50 p-3.5 rounded-xl border border-gray-200">
                        <li>
                            <strong>Buat Database D1:</strong> Buka <a href="https://dash.cloudflare.com" target="_blank" rel="noreferrer" className="text-cyan-700 font-bold underline">dash.cloudflare.com</a> &rarr; <strong>Storage &amp; Databases &gt; D1 SQL Database</strong> &rarr; <strong>Create database</strong> (misal <code>esantri-d1</code>, region APAC).
                        </li>
                        <li>
                            <strong>Jalankan Skema SQL:</strong> Di tab <strong>Console</strong> database D1 tersebut, tempel dan eksekusi isi tombol <strong>Salin Skema SQL D1</strong> dari panel pengaturan aplikasi (membuat tabel <code>records</code>, <code>tenant_seq</code>, dan <code>members</code>).
                        </li>
                        <li>
                            <strong>Buat Worker API:</strong> Buka <strong>Workers &amp; Pages &gt; Create Worker</strong>, lalu tempel isi tombol <strong>Salin Skrip Worker D1</strong> dan klik <strong>Deploy</strong>.
                        </li>
                        <li>
                            <strong>Pasang Binding &amp; Secret:</strong>
                            <ul className="list-disc pl-4 mt-1 space-y-1 text-gray-600">
                                <li>
                                    Di <strong>Settings &gt; Bindings</strong> (bukan <em>Variables and Secrets</em>), klik <strong>+ Add</strong> &rarr; pilih <strong>D1 database</strong>: isi <strong>Variable name</strong> persis <code>DB</code> (huruf kapital semua, bukan nama databasenya), lalu pilih database D1 Anda di dropdown <strong>D1 database</strong>.
                                </li>
                                <li>
                                    Di <strong>Settings &gt; Variables and Secrets</strong>, tambahkan Secret terenkripsi bernama <code>OWNER_KEY</code> (minimal 24 karakter acak panjang).
                                </li>
                                <li>
                                    Pastikan perubahan Binding &amp; Secret sudah di-<strong>Deploy / Save</strong> pada environment <strong>Production</strong> Worker yang URL-nya Anda tempel di eSantri.
                                </li>
                                <li>(Opsional) Tambahkan Rate Limiting binding bernama <code>RATE_LIMITER</code> dan secret/var <code>ALLOWED_ORIGINS</code> bila ingin membatasi domain.</li>
                            </ul>
                        </li>
                    </ol>
                </div>
            )
        },
        {
            title: '3. Konfigurasi Pemilik (Owner) & Inisialisasi Data Awal',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <ol className="list-decimal pl-5 space-y-2 text-xs bg-white p-3.5 rounded-xl border border-cyan-200">
                        <li>Buka <strong>Pengaturan &gt; Sync Cloud</strong> &rarr; pada Langkah 1 pilih <strong>Mode Real-Time</strong>, lalu pada Langkah 2 pilih <strong>Cloudflare D1 + Workers</strong>.</li>
                        <li>Isi <strong>Cloudflare Worker API URL</strong>, biarkan <strong>ID Tenant Pondok</strong> = <code>default</code> (atau kode cabang bila berbagi 1 D1), dan masukkan <strong>Owner Key</strong> (sama persis dengan Secret <code>OWNER_KEY</code> Worker).</li>
                        <li>Klik <strong>Uji Koneksi &amp; Versi</strong> untuk memastikan skrip versi terbaru terhubung dan peran terdeteksi sebagai <code>OWNER</code>.</li>
                        <li>Klik <strong>Simpan Perubahan</strong> di bagian bawah halaman.</li>
                        <li>
                            <strong>Unggah Data Awal:</strong> Jika komputer Owner ini sudah memiliki data pondok dan database D1 masih kosong, buka menu sidebar <strong>Status &amp; Kontrol Cloudflare D1</strong> (Pusat Sync) &rarr; klik <strong>Unggah Semua ke D1</strong>. <em>(Jika D1 sudah berisi data dari perangkat lain, tekan <strong>Tarik Perubahan Baru</strong> terlebih dahulu—jangan unggah dari perangkat kosong!)</em>
                        </li>
                    </ol>
                </div>
            )
        },
        {
            title: '4. Menambahkan Perangkat Staff lewat Member Key & Kode Pairing v2',
            color: 'purple',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="text-xs">
                        <strong>Jangan pernah membagikan <code>OWNER_KEY</code> ke perangkat staf.</strong> Buat kunci individu per perangkat agar peran terisolasi dan mudah dicabut kapan saja:
                    </p>
                    <ol className="list-decimal pl-5 space-y-2 text-xs bg-purple-50 p-3.5 rounded-xl border border-purple-200">
                        <li>Di panel D1 perangkat Pemilik, masuk ke kartu <strong>Manajemen Anggota &amp; Kunci Perangkat (Khusus Owner)</strong>.</li>
                        <li>Isi <strong>Label Perangkat / Petugas</strong> (misal: <em>Kasir Putra</em>), pilih <strong>Role Izin</strong> (<code>staff</code>, <code>admin</code>, atau <code>viewer</code>), lalu klik <strong>Buat Kunci Anggota Baru</strong>.</li>
                        <li>Pada kotak hijau yang muncul, klik <strong>Buat Kode Pairing v2 untuk Anggota Ini</strong>, tentukan <strong>Passphrase</strong> (min. 6 karakter), lalu kirimkan kode <code>ESANTRI-CLOUD2-...</code> dan passphrase lewat saluran terpisah.</li>
                        <li>Di perangkat staf, buka <strong>Pengaturan &gt; Sync Cloud</strong> &rarr; gulir ke <strong>B. Setup Cepat (Untuk Staff)</strong> &rarr; tempel kode &amp; passphrase, lalu klik <strong>Hubungkan</strong>. Sistem otomatis menguji <code>Member Key</code> dan menarik data awal dari kursor <code>#0</code>.</li>
                        <li>Jika E2EE modul Sync aktif di pondok, pastikan staf membuka kunci E2EE (Master Password pondok) agar proses tarik &amp; kirim berjalan lancar.</li>
                    </ol>
                </div>
            )
        },
        {
            title: '5. Matriks Peran (RBAC), Pencabutan Akses & Kontrol Sinkronisasi',
            color: 'orange',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                        <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-1">
                            <strong className="text-cyan-900 block">Owner &amp; Admin</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Baca dan tulis penuh ke seluruh tabel operasional termasuk <code>settings</code>, <code>users</code>, dan <code>payrollRecords</code>. Khusus Owner yang memegang <code>OWNER_KEY</code> dapat membuat/mencabut Member Key.
                            </p>
                        </div>
                        <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-1">
                            <strong className="text-teal-900 block">Staff (Operasional)</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Bebas membaca &amp; mencatat data harian (santri, pembayaran, kas, absensi, tahfizh, POS). Ditolak server bila mencoba menulis <code>settings</code>/<code>chartOfAccounts</code>/<code>suppliers</code> atau menghapus <code>keuanganKoperasi</code>; tabel dilewati tampil di <em>Panel Status Sinkronisasi Seragam</em>.
                            </p>
                        </div>
                        <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-1">
                            <strong className="text-slate-800 block">Viewer (Hanya Baca)</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Hanya menarik pembaruan dari D1 (read-only); setiap permintaan tulis ke Worker otomatis ditolak server. Cocok untuk laptop pemantauan pimpinan.
                            </p>
                        </div>
                    </div>
                    <p className="text-[11px] text-red-900 bg-red-50 border border-red-200 rounded-xl p-2.5">
                        <strong>Pencabutan Seketika:</strong> Jika perangkat staf hilang atau petugas berhenti, Owner cukup menekan tombol <strong>Cabut</strong> pada daftar Anggota D1. Permintaan berikutnya langsung ditolak <code>401 Unauthorized</code> dan sesi perangkat terkait otomatis keluar.
                    </p>
                </div>
            )
        }
    ]
};
