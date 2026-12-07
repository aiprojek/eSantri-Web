import React from 'react';
import { PanduanSectionData } from '../panduan';

export const supabasePanduan: PanduanSectionData = {
    id: 'supabase',
    badge: 'NEW',
    badgeColor: 'emerald',
    title: 'Supabase (Realtime PostgreSQL Cloud)',
    steps: [
        {
            title: '1. Apa itu Supabase Realtime?',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="bg-emerald-50 p-4 rounded-xl border-l-4 border-emerald-500 text-xs text-emerald-950 space-y-2">
                        <p className="font-bold text-sm text-emerald-900 flex items-center gap-2">
                            <i className="bi bi-database-check text-emerald-600"></i>
                            Database PostgreSQL Terbuka dengan Sinkronisasi WebSocket Instan
                        </p>
                        <p className="leading-relaxed">
                            <strong>Supabase</strong> adalah alternatif open-source dari Firebase yang menggunakan mesin database relasional <strong>PostgreSQL</strong>.
                            Di e-Santri, Supabase berjalan dalam <strong>Mode Real-Time</strong>: setiap kali bendahara menginput pembayaran SPP atau guru mencatat absensi, 
                            layar komputer admin lain akan langsung diperbarui dalam hitungan detik melalui sambungan <em>WebSocket Channels</em>.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-hdd-network text-emerald-600"></i> 500 MB Database Gratis
                            </span>
                            <p className="text-[11px] text-gray-600">
                                Kapasitas database relasional yang sangat lega untuk ribuan rekam jejak santri dan log keuangan pesantren.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-broadcast text-blue-600"></i> Realtime WebSocket
                            </span>
                            <p className="text-[11px] text-gray-600">
                                Tidak perlu lagi proses manual "Setor Data" dan "Gabung Inbox". Perubahan data mengalir otomatis antar komputer.
                            </p>
                        </div>
                        <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs space-y-1">
                            <span className="font-bold text-slate-800 block flex items-center gap-1">
                                <i className="bi bi-table text-purple-600"></i> Relasional &amp; Terstruktur
                            </span>
                            <p className="text-[11px] text-gray-600">
                                Menggunakan SQL murni sehingga mudah diekspor ke format SQL standar atau diintegrasikan ke dashboard analitik lain.
                            </p>
                        </div>
                    </div>
                </div>
            )
        },
        {
            title: '2. Cara Setup di Platform Supabase (Admin Pusat)',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p>Ikuti panduan berikut di dashboard Supabase untuk menyiapkan database:</p>
                    <ol className="list-decimal pl-5 space-y-2.5 text-xs bg-gray-50 p-3.5 rounded-xl border border-gray-200">
                        <li>
                            <strong>Buat Akun Supabase:</strong> Buka <a href="https://supabase.com" target="_blank" rel="noreferrer" className="text-emerald-600 font-bold underline">supabase.com</a> dan buat akun gratis (bisa login menggunakan akun GitHub).
                        </li>
                        <li>
                            <strong>Buat Project Baru:</strong>
                            <ul className="list-disc pl-4 mt-1 space-y-1 text-gray-600">
                                <li>Klik tombol <strong>New Project</strong>.</li>
                                <li>Pilih Organization Anda.</li>
                                <li>Name: Beri nama project, misal: <code className="bg-white px-1.5 py-0.5 rounded border border-gray-300 font-bold text-emerald-700">esantri-pondok</code>.</li>
                                <li>Database Password: Buat password yang kuat dan catat di tempat aman.</li>
                                <li>Region: Pilih lokasi terdekat, disarankan <strong>Singapore (ap-southeast-1)</strong> untuk latensi tercepat di Indonesia.</li>
                                <li>Klik <strong>Create new project</strong> dan tunggu sekitar 1-2 menit hingga provisioning database selesai.</li>
                            </ul>
                        </li>
                        <li>
                            <strong>Dapatkan Project URL &amp; API Key:</strong>
                            <ul className="list-disc pl-4 mt-1 space-y-1 text-gray-600">
                                <li>Di sidebar kiri, klik ikon gerigi <strong>Project Settings</strong>.</li>
                                <li>Pilih sub-menu <strong>API</strong>.</li>
                                <li>Salin <strong>Project URL</strong> (format: <code>https://xyzabcdefghijklmn.supabase.co</code>).</li>
                                    <li>Pada bagian <strong>Project API keys</strong>, salin kunci bertuliskan <strong>Publishable key</strong> (<code>sb_publishable_...</code>) atau <strong>anon public</strong> (kunci aman untuk klien browser).</li>
                                <li className="text-amber-800 font-semibold">* Dilarang keras memakai kunci <code>sb_secret_</code> atau <code>service_role</code> di browser! Khusus untuk modul <strong>PSB Supabase v2</strong> (bucket privat <code>psb-berkas</code>), siapkan pula akun Admin di <em>Authentication &gt; Users</em> dan matikan pendaftaran user publik di <em>Authentication &gt; Settings</em>.</li>
                            </ul>
                        </li>
                    </ol>
                </div>
            )
        },
        {
            title: '3. Konfigurasi Skema SQL, Inisialisasi Owner & Unggah Awal di e-Santri',
            color: 'teal',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <ol className="list-decimal pl-5 space-y-2 text-xs bg-white p-3.5 rounded-xl border border-emerald-200">
                        <li>Buka aplikasi e-Santri &gt; menu <strong>Pengaturan &gt; Sync Cloud</strong>.</li>
                        <li>Pada <strong>Langkah 1</strong>, pilih kartu <strong>Mode Real-Time</strong>, lalu pada <strong>Langkah 2</strong> pilih <strong>Supabase (PostgreSQL Realtime)</strong>.</li>
                        <li>Klik <strong>&ldquo;1. Salin Skema SQL Supabase&rdquo;</strong>, buka <em>Supabase Dashboard &gt; SQL Editor</em>, tempel skrip SQL tersebut, lalu klik <strong>Run</strong>. Skrip ini idempotent (aman dijalankan ulang saat pembaruan), memasang 4 tabel tetap (<code>esantri_*</code>), RLS ketat (akses <code>anon</code> = nol), fungsi RPC keamanan, dan publikasi WebSocket Realtime.</li>
                        <li>
                            Kembali ke e-Santri dan isi konfigurasi:
                            <ul className="list-disc pl-4 mt-1 space-y-1 text-gray-600">
                                <li><strong>Project URL Supabase:</strong> Paste URL project Anda.</li>
                                <li><strong>Publishable / Anon Public Key:</strong> Paste token <code>sb_publishable_...</code> atau <code>anon public</code> (dilarang keras menempel <code>sb_secret_</code>).</li>
                                <li><strong>Tenant ID Pondok:</strong> Biarkan <code>default</code> (Sync v1 mengisolasi multi-pondok lewat <code>tenant_id</code> pada tabel tetap <code>esantri_*</code>).</li>
                            </ul>
                        </li>
                        <li>Klik <strong>&ldquo;2. Uji Koneksi &amp; Versi Skema&rdquo;</strong>, lalu klik <strong>&ldquo;Simpan Perubahan&rdquo;</strong> di bagian bawah halaman.</li>
                        <li>Pada kartu <strong>Sesi Akun Supabase (Autentikasi RLS)</strong>, masuk atau daftar dengan <strong>Email &amp; Sandi</strong> <em>(disarankan untuk Staff/Admin karena tanpa setup Redirect OAuth)</em> atau <strong>Login Google (OAuth Supabase)</strong>, isi <em>Label perangkat Owner</em> (opsional), lalu klik <strong>&ldquo;Inisialisasi Tenant Sebagai Pemilik (Owner)&rdquo;</strong>.</li>
                        <li>Jika perangkat Owner ini sudah berisi data pondok dan Supabase masih baru, buka menu sidebar <strong>Status &amp; Kontrol Supabase</strong> &rarr; klik <strong>Unggah Semua ke Supabase</strong>.</li>
                    </ol>
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-950">
                        <strong>Catatan untuk Pendaftaran Santri Baru (PSB):</strong> Konfigurasi <strong>PSB Supabase v2</strong> dikelola terpisah di <strong>PSB &gt; Koneksi Cloud</strong> dengan Skrip SQL v2 (tabel <code>psb_submissions</code>, rate limit pendaftar, dan bucket privat <code>psb-berkas</code>).
                    </div>
                </div>
            )
        },
        {
            title: '4. Membagikan Akses ke Staf (Kode Pairing Undangan ≤ 24 Jam)',
            color: 'purple',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <p className="text-xs">
                        Untuk menghubungkan perangkat Admin, Staff (Bendahara/Guru), atau Viewer ke tenant Supabase yang sama secara aman tanpa membagikan sesi login pemilik:
                    </p>
                    <ol className="list-decimal pl-5 space-y-2 text-xs bg-purple-50 p-3.5 rounded-xl border border-purple-200">
                        <li>Di komputer Pemilik/Admin, pilih <strong>Role Perangkat</strong> (<code>staff</code>, <code>admin</code>, atau <code>viewer</code>) &amp; isi <strong>Label / Nama Staf</strong>, lalu klik <strong>&ldquo;Buat Kode Pairing (≤24j)&rdquo;</strong> dan tentukan passphrase pelindung.</li>
                        <li>Kirimkan kode <code>ESANTRI-CLOUD2-...</code> dan passphrase lewat saluran terpisah. Kode hanya membawa <strong>token undangan sekali pakai</strong> (kedaluwarsa maks. 24 jam) + URL/Key publik.</li>
                        <li>
                            <strong>Di perangkat staf:</strong> buka <strong>Pengaturan &gt; Sync Cloud</strong> &rarr; tempel kode &amp; passphrase di kotak <strong>&ldquo;B. Setup Cepat (Untuk Staff)&rdquo;</strong> &rarr; klik <strong>Hubungkan</strong>:
                            <ul className="list-disc pl-4 mt-1 space-y-1 text-gray-700">
                                <li>Jika staf belum login akun Supabase, aplikasi menyimpan konfigurasi URL/Key publik dahulu lalu meminta staf masuk/daftar di panel <strong>Sesi Akun Supabase</strong> (cukup pakai <strong>Masuk / Daftar Akun Email &amp; Sandi</strong> di bawahnya).</li>
                                <li>Setelah login akun Supabase, klik tombol <strong>Hubungkan</strong> sekali lagi untuk menukar token undangan dan otomatis menarik data awal dari kursor <code>#0</code>.</li>
                            </ul>
                        </li>
                        <li>Selanjutnya di layar login aplikasi, staf cukup memakai bagian <strong>Atau Masuk Supabase</strong> (<em>Masuk dengan Email Supabase</em> atau <em>Masuk dengan Google (Supabase)</em>); perannya diverifikasi langsung oleh PostgreSQL RLS (<code>sync_whoami</code>).</li>
                    </ol>
                </div>
            )
        },
        {
            title: '5. Matriks Peran RLS, Cabut Akses & Batas Kuota Free Tier',
            color: 'orange',
            content: (
                <div className="space-y-3 text-sm text-gray-700">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3.5 bg-white rounded-xl border border-slate-200 space-y-1.5">
                            <strong className="text-slate-900 font-bold block">Penegakan Role di Server PostgreSQL &amp; Pencabutan</strong>
                            <p className="text-[11px] text-gray-600 leading-relaxed">
                                Role <code>owner</code>, <code>admin</code>, <code>staff</code>, dan <code>viewer</code> ditegakkan langsung di fungsi RLS Supabase (<code>esantri_role_can</code>). Pemilik dapat mengubah role atau menekan <strong>Cabut</strong> di tabel anggota kapan saja—anggota yang dicabut langsung ditolak oleh database dan sesi loginnya keluar otomatis. Gunakan juga tombol <strong>Bersihkan Undangan Kedaluwarsa</strong> secara berkala.
                            </p>
                        </div>
                        <div className="p-3.5 bg-amber-50 rounded-xl border border-amber-200 space-y-1.5">
                            <strong className="text-amber-950 font-bold block">Batas &amp; Pertimbangan Paket Gratis Supabase</strong>
                            <p className="text-[11px] text-amber-900 leading-relaxed">
                                Paket gratis menyediakan <strong>500 MB database</strong>, 200 koneksi Realtime serentak, dan batas muatan 1 rekaman aman di bawah 900 KB (berkas lampiran <code>santriBerkas</code> dikecualikan otomatis). Project gratis yang tidak memiliki aktivitas sama sekali selama periode tertentu dapat di-<em>pause</em> otomatis oleh Supabase—aktifkan kembali lewat dashboard Supabase dan selalu simpan cadangan berkala.
                            </p>
                        </div>
                    </div>
                </div>
            )
        }
    ]
};
