
import React from 'react';

export interface FaqItemData {
    question: string;
    answer: string | React.ReactNode;
}

export interface FaqCategoryData {
    title: string;
    icon: string;
    colorClass: string;
    items: FaqItemData[];
}

export const faqData: FaqCategoryData[] = [
    {
        title: "Umum & Keamanan Akun",
        icon: "bi-shield-lock-fill",
        colorClass: "bg-purple-50 border-purple-500 text-purple-900",
        items: [
            {
                question: "Bagaimana cara menangani data santri yang sudah lulus agar tidak memenuhi penyimpanan?",
                answer: (
                    <div>
                        <p className="mb-2"><strong>Sangat disarankan untuk TIDAK MENGHAPUS data santri yang sudah lulus.</strong> Berikut adalah strategi pengarsipan (Archiving Strategy) yang kami rekomendasikan:</p>
                        <ol className="list-decimal pl-5 space-y-2">
                            <li><strong>Gunakan Status "Lulus" atau "Alumni":</strong> Ubah status santri menjadi Lulus. Filter default aplikasi hanya menampilkan santri "Aktif", sehingga data alumni tidak akan memperlambat pencarian harian Anda.</li>
                            <li><strong>Alasan Keuangan & Akademik:</strong> Data santri lulus tetap diperlukan untuk melacak histori keuangan (terutama jika masih ada tunggakan) dan histori akademik (jika santri meminta legalisir ijazah/rapor di kemudian hari).</li>
                            <li><strong>Kapasitas Penyimpanan:</strong> Kapasitas penyimpanan lokal browser (IndexedDB) bisa mencapai 10GB, sangat besar untuk data teks. Anda bisa menyimpan ratusan ribu data santri tanpa masalah. Yang memakan tempat biasanya adalah foto, pastikan foto sudah dikompresi.</li>
                            <li><strong>Pemisahan Database (Cold Storage):</strong> Jika data alumni sudah mencapai puluhan ribu dan dirasa berat, gunakan fitur "Ekspor ke Excel" khusus untuk alumni tahun tertentu, simpan file tersebut dengan aman, lalu baru Anda boleh menghapusnya dari aplikasi.</li>
                        </ol>
                    </div>
                )
            },
            {
                question: "Apa manfaat mengaktifkan Mode Multi-User?",
                answer: (
                    <div>
                        <p className="mb-2">Mode Multi-User sangat disarankan, terutama jika Anda menggunakan fitur <strong>Absensi</strong>, <strong>Keuangan</strong>, dan <strong>Keamanan</strong>. Manfaat utamanya:</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>Akuntabilitas:</strong> Sistem akan mencatat siapa petugas yang melakukan entri data (misal: 'Pak Satpam' di Buku Tamu atau 'Ust. Ahmad' di Absensi).</li>
                            <li><strong>Keamanan:</strong> Membatasi akses orang lain yang meminjam komputer Anda.</li>
                            <li><strong>Pembagian Tugas (Role):</strong> Anda bisa membuat akun Staff yang hanya bisa akses menu tertentu (misal: Satpam hanya akses Buku Tamu, tidak bisa lihat Keuangan).</li>
                        </ul>
                    </div>
                )
            },
            {
                question: "Saya lupa password Admin, bagaimana cara resetnya?",
                answer: (
                    <div>
                        <p className="mb-2">Jika menggunakan mode Multi-User, gunakan <strong>Kunci Pemulihan (Recovery Key)</strong>:</p>
                        <ol className="list-decimal pl-5 space-y-1">
                            <li>Di halaman login, klik "Gunakan Kunci Darurat".</li>
                            <li>Masukkan kode unik (ESANTRI-XXXX...) yang diberikan saat setup.</li>
                            <li>Jika kunci valid, Anda bisa membuat password baru.</li>
                        </ol>
                        <p className="mt-2 text-xs italic text-red-600">Catatan: Jika Anda juga kehilangan Kunci Pemulihan, data tidak dapat diakses (terenkripsi). Solusinya adalah melakukan Reset Aplikasi (Hapus Data).</p>
                    </div>
                )
            },
            {
                question: "Apakah aplikasi ini butuh internet?",
                answer: "Secara umum TIDAK. Aplikasi ini berkonsep 'Offline-First'. Anda bisa input data, bayar SPP, dan cetak laporan tanpa internet. Internet HANYA dibutuhkan saat melakukan Sinkronisasi Cloud (Firebase, Supabase, Cloudflare D1/R2, Dropbox, WebDAV), menggunakan fitur AI Magic Draft, atau mengirim Formulir Online (PSB/Rapor)."
            },
            {
                question: "Apa yang terjadi jika saya 'Clear Cache' browser?",
                answer: <span className="text-red-600 font-bold">BAHAYA! Menghapus Cache/History akan MENGHAPUS SEMUA DATA. Pastikan Anda rutin melakukan "Unduh Cadangan Data" (file JSON) atau Sinkronisasi Cloud agar data aman.</span>
            }
        ]
    },
    {
        title: "Koperasi & Kantin",
        icon: "bi-shop",
        colorClass: "bg-pink-100 text-pink-700 border-pink-200",
        items: [
            {
                 question: "Bagaimana cara kerja 'Parkir Pesanan'?",
                 answer: "Saat santri di kasir lupa bawa uang atau ingin menambah barang tapi antrean panjang, klik tombol 'Simpan Sementara'. Pesanan akan disimpan. Anda bisa melayani santri lain dulu. Nanti, klik tombol Keranjang (warna oranye) di atas untuk memanggil kembali pesanan tersebut." 
            },
            {
                 question: "Bagaimana jika santri ingin Kasbon/Hutang?",
                 answer: "Di halaman pembayaran (Checkout), pilih metode 'Hutang'. Jika pelanggan adalah 'Umum', Anda wajib mengisi Nama dan No HP. Data hutang akan masuk ke tab 'Kasbon' dan tidak dihitung sebagai pemasukan kas sampai dilunasi."
            },
            {
                 question: "Cara menghubungkan Printer Thermal Bluetooth?",
                 answer: "Buka tab 'Pengaturan' di menu Koperasi. Klik tombol 'Cari & Hubungkan Printer'. Pastikan Bluetooth laptop/HP aktif dan printer sudah dinyalakan. Setelah terhubung, struk akan otomatis tercetak saat transaksi selesai."
            }
        ]
    },
    {
        title: "Akademik & Jadwal",
        icon: "bi-mortarboard",
        colorClass: "bg-indigo-100 text-indigo-600 border-indigo-200",
        items: [
            { question: "Kenapa nama guru tidak muncul saat mengisi Jadwal?", answer: "Sistem memfilter guru berdasarkan 'Kompetensi Mapel' dan 'Hari Ketersediaan'. Buka menu Data Master > Tenaga Pendidik, edit guru tersebut, dan pastikan Anda sudah mencentang Mapel yang sesuai dan Hari dimana guru tersebut bisa mengajar." },
            { question: "Bagaimana cara menyalin jadwal pelajaran?", answer: "Masuk menu Jadwal, pilih kelas target yang masih kosong. Klik tombol 'Salin Jadwal Dari...', lalu pilih kelas sumber yang sudah ada jadwalnya. Jadwal akan terduplikasi." },
            { question: "Guru tidak bisa membuka file input nilai di HP?", answer: "Pastikan guru menggunakan browser modern (Chrome/Firefox/Safari). File formulir nilai berbasis HTML5 standar yang ringan dan tidak butuh aplikasi khusus." },
            { question: "Rumus Ranking di Rapor tidak muncul?", answer: "Pastikan Anda menggunakan formula =RANK($TOTAL_NILAI, \"rombel\") atau variabel $PERINGKAT pada kolom ranking di Desain Rapor." },
            { question: "Bagaimana cara menjumlahkan atau merata-rata nilai tanpa mengetik kode satu per satu?", answer: "Sama seperti di Excel: ketik =SUM( atau =RATA2( pada sel formula, lalu langsung klik dan seret (blok) sel-sel nilai di tabel untuk menyisipkan rentang otomatis (misal =SUM(D6:D15)). Anda juga bisa memblok sel nilai lalu klik tombol cepat 'Σ Jumlah' atau 'x̄ Rerata'." },
            { question: "Bagaimana cara menampilkan Nilai Rata-Rata Kelas (NRK / Rerata Kelas) untuk suatu mata pelajaran di Rapor?", answer: "Gunakan formula =RATA2_KELAS(D6) (atau alias =RERATA_KELAS(D6) / =NRK(D6)) pada kolom Rerata Kelas di samping nilai santri: cukup ketik =RATA2_KELAS( lalu klik sel nilai mapelnya (misal D6) atau gunakan kode variabelnya seperti =RATA2_KELAS($FIQIH). Untuk rata-rata umum seluruh kelas gunakan =RATA2_KELAS() atau tag $RATA_RATA_KELAS. Kolom Rerata Kelas juga bisa dibuat otomatis lewat tombol 'Generate dari Kurikulum'." },
            { question: "Bagaimana cara kerja kode $KKM dan rumus =KKM() di Rapor jika nama mata pelajaran diketik manual oleh user?", answer: "Kode $KKM (atau $MAPEL_KKM) dan rumus =KKM() terhubung langsung ke Data Master > Mata Pelajaran sesuai Jenjang/Kelas/Rombel santri. Walaupun nama mata pelajaran ditulis manual di tabel (termasuk penomoran seperti '1. Fiqih', nama kitab seperti 'Al-Jurumiyah', singkatan/kode mapel, variasi ejaan Fiqih/Fikih, atau kode input $MAPEL), sistem otomatis memindai baris tersebut dan mencocokkan KKM-nya ke Data Master. Anda juga dapat memanggil KKM spesifik dengan $KKM_<MAPEL> (misal $KKM_FIQIH), mereferensikan sel nama mapel dengan =KKM(B6), memberi nilai cadangan =KKM(B6, 75), atau memakainya di logika ketuntasan =IF(D6>=KKM(B6), \"Tuntas\", \"Remidi\"). Klik sel KKM di Desain Rapor untuk melihat status deteksi mapel Data Master pada panel kanan." },
            { question: "Bagaimana jika ada mata pelajaran di template rapor yang memang belum diajarkan pada semester ini? Sebaiknya dikosongkan, diisi tanda '-', atau diisi 0?", answer: "Gunakan tanda strip '-' (bukan angka 0 dan bukan dikosongkan begitu saja). Sistem membedakan ketiganya dengan cerdas: (1) Diisi tanda strip '-' adalah standar resmi untuk mapel yang belum/tidak diajarkan — nilainya otomatis diabaikan dari pembagi =RATA2, =RATA2_KELAS, jumlah nilai, dan ranking, rumus =IF/=PREDIKAT otomatis menampilkan '-' (tidak memicu status 'Remidi' palsu), serta status progres di Monitoring, Portal Audit Tanpa Login, Cloud Server, dan filter 'Siap Cetak 100%' tetap dihitung LENGKAP (100%). (2) Dikosongkan ('') juga aman bagi seluruh rumus rata-rata dan =IF, namun pada Monitoring & Portal Audit akan tetap dihitung BELUM LENGKAP (< 100%) sebagai penanda bahwa guru pengampu belum menyetor nilai. (3) Jangan pernah mengisi angka 0 untuk mapel belum diajarkan, karena 0 dianggap nilai ujian murni nol yang akan menjatuhkan rata-rata santri/kelas dan memicu status Remidi." },
            { question: "Apakah di Desain Rapor bisa tarik deret (Fill Series) dan tarik rumus ke bawah/samping dengan kunci sel ($) seperti Excel?", answer: "Bisa. Pilih sel atau blok beberapa sel, lalu seret kotak kecil di pojok kanan bawah seleksi (Fill Handle) ke bawah/atas/kanan/kiri — atau klik ganda kotak tersebut untuk mengisi otomatis sampai baris terakhir tabel (tersedia juga pintasan Ctrl+D untuk Isi ke Bawah dan Ctrl+R untuk Isi ke Kanan). Deret nomor (1, 2...), angka Arab (١, ٢...), teks bernomor (UH 1, UH 2...), nama Hari, serta Bulan Masehi/Hijriah akan berlanjut otomatis. Untuk rumus, referensi sel akan bergeser mengikuti arah tarikan kecuali dikunci memakai tanda $ (misal $D$6 kunci penuh, D$6 kunci baris, $D6 kunci kolom) dengan menekan tombol F4 atau tombol '$ Kunci (F4)' saat mengedit rumus." },
            { question: "Kenapa nama atau TTD Wali Kelas / Mudir Marhalah belum muncul di Rapor?", answer: "Untuk Wali Kelas, gunakan kode $NAMA_WALI_KELAS, $NIP_WALI_KELAS, dan $TTD_WALI_KELAS serta pastikan Wali Kelas sudah dipilih pada Data Master > Struktur Pendidikan > Rombel. Untuk Mudir Marhalah, gunakan kode $NAMA_MUDIR_MARHALAH, $NIP_MUDIR_MARHALAH, dan $TTD_MUDIR_MARHALAH serta pastikan Mudir Marhalah sudah dipilih pada Data Master > Struktur Pendidikan > Jenjang. TTD masing-masing ustadz dapat diunggah langsung via Drag & Drop di Data Master > Tenaga Pendidik (otomatis tersinkron ke Aset Digital). Jika ustadz terkait belum memiliki TTD digital, area tanda tangan sengaja dikosongkan untuk tanda tangan basah dan tidak akan meminjam TTD pejabat lain." },
            { question: "Bagaimana cara menampilkan Stempel tepat di atas TTD Mudir Marhalah atau Pimpinan di Rapor?", answer: "Ada 2 cara praktis: (1) Gunakan langsung tag gabungan $TTD_STEMPEL_MUDIR_MARHALAH (untuk TTD + Stempel Marhalah), $TTD_STEMPEL_MUDIR (untuk TTD + Stempel Pondok), $TTD_STEMPEL_WALI_KELAS, atau $TTD_STEMPEL_PENGAMPU; atau (2) Klik sel yang berisi $TTD_... di Desain Rapor, lalu aktifkan saklar 'Tumpuk Stempel di Atas TTD' pada panel kanan untuk mengatur sumber stempel, posisi (Kiri TTD / Tengah / Kanan), dan ukuran. Stempel dirender di lapisan atas TTD dengan efek tinta transparan sehingga tanda tangan di bawahnya tetap terlihat jelas." },
            { question: "Bagaimana cara mengatur TTD Pengampu / Guru Khusus untuk Rapor Hafalan Hadits, Mutun, atau Tahfizh (baik 1 guru semua rombel maupun beda tiap rombel)?", answer: "Gunakan tag $JABATAN_PENGAMPU, $TTD_PENGAMPU (atau $TTD_STEMPEL_PENGAMPU), $NAMA_PENGAMPU, dan $NIP_PENGAMPU pada Desain Rapor. Saat sel tersebut diklik (atau melalui tab Lembar & Kertas di Desain Rapor maupun tombol 'Atur Pengampu' di Cetak Rapor), pilih salah satu dari 3 mode: (1) '1 Guru Semua Rombel' untuk satu pengampu terpusat, (2) 'Tiap Rombel' untuk memetakan guru yang berbeda di masing-masing rombel, atau (3) 'Halaqah' agar otomatis mengikuti Muhaffizh kelompok halaqah tiap santri. Jika butuh 2 pengampu/penguji sekaligus, klik '+ Tambah Pengampu Ke-2' dan gunakan tag akhiran _2 ($TTD_PENGAMPU_2, $NAMA_PENGAMPU_2)." },
            { question: "Bagaimana cara menggabungkan kata di formula CONCAT agar ada spasinya dan memanggil Tahun Ajaran Hijriah/Masehi?", answer: "Tambahkan spasi di dalam tanda kutip seperti =CONCAT(\"Semester \", $SEMESTER, \" T.A. \", TAHUN_AJAR_GABUNGAN()) atau gunakan =CONCAT_SPASI(\"Kelas\", $KELAS) agar otomatis diberi spasi. Untuk Tahun Ajaran tersedia =TAHUN_AJAR_MASEHI(), =TAHUN_AJAR_HIJRIAH(), dan =TAHUN_AJAR_GABUNGAN()." },
            { question: "Saat membuka Leger Nilai di HP, bagaimana agar kolom nilai tidak tertutup atau sempit?", answer: "Pada tab Leger Nilai di layar HP, ubah tampilan ke mode 'Kartu Santri' untuk membaca seluruh nilai, rata-rata, dan ranking secara vertikal tanpa geser ke samping. Jika tetap ingin menggunakan mode 'Tabel', kolom nama otomatis dilepas agar ruang nilai lega, dan Anda bisa menekan tombol 'Kunci Kolom' kapan saja jika ingin membekukan kolom nama." },
            { question: "Bagaimana cara mengatur agar cetak Rapor pas 1 halaman atau otomatis lanjut ke halaman berikutnya seperti Excel?", answer: "Pada Preview Desain Rapor maupun tab Cetak Rapor, tersedia pengaturan Fit Halaman ala Excel: (1) Pilih 'Fit 1 Halaman' (Lebar 1 Hal × Tinggi 1 Hal) agar seluruh isi otomatis diperkecil pas di satu muka kertas A4/F4; (2) Pilih 'Fit Lebar 1 Hal' dengan 'Tinggi Otomatis' agar lebar tabel rapi memenuhi kertas sementara sisa baris bagian bawah otomatis di-oper ke Halaman 2, Halaman 3, dst. tanpa menggantung; atau (3) Atur 'Fit Lebar ke X Halaman', 'Fit Tinggi ke Y Halaman', maupun 'Skala Manual (%)', lengkap dengan opsi 'Ulangi Judul Tabel' di halaman lanjutan dan blok tanda tangan yang dijaga utuh tidak terbelah." },
            { question: "Bagaimana cara memanggil Tempat dan Tanggal Penandatanganan Rapor (Titimangsa) dalam format Masehi, Hijriah, atau Gabungan?", answer: "Seluruh pengaturan tempat & tanggal pada tab Cetak Rapor (kolom Titimangsa) terhubung otomatis ke Desain Rapor. Untuk menampilkan Tempat + Tanggal sekaligus, gunakan =TITIMANGSA() (mengikuti format Masehi/Hijriah/Gabungan yang dipilih di Cetak Rapor), =TITIMANGSA_GABUNGAN() (contoh: 'Banyumas, 5 Muharram 1448 H / 20 Juni 2026 M', mendukung mode \"masehi_dulu\", \"dua_baris\", atau \"arab\"), =TITIMANGSA_MASEHI(), atau =TITIMANGSA_HIJRIAH(). Jika ingin dipisah pada sel tersendiri (misal baris 'Ditetapkan di' dan 'Pada tanggal'), gunakan =TEMPAT_RAPOR() untuk nama kota saja, serta =TANGGAL_RAPOR(), =TANGGAL_RAPOR_GABUNGAN(), =TANGGAL_RAPOR_MASEHI(), atau =TANGGAL_RAPOR_HIJRIAH() untuk tanggalnya saja." },
            { question: "Apakah harus membuat 1 Link Google Apps Script (GAS) untuk setiap file HTML Ledger Rapor?", answer: "Tidak perlu. Anda juga tidak harus memakai Google Apps Script saja—di tab Generate Form kini tersedia 4 pilihan backend cloud universal: Google Apps Script (GAS v3.1), Cloudflare Workers + D1, Supabase PostgreSQL, dan Cloudflare Workers + R2. Cukup pasang 1 Endpoint Cloud pilihan Anda lalu klik 'Simpan Default Pondok'. Satu konfigurasi endpoint tersebut bisa dipakai oleh seluruh Rombel, seluruh Jenjang, berbagai Template Rapor, Portal Audit Tanpa Login, hingga tombol 'Tarik Nilai dari Cloud' di aplikasi." },
            { question: "Bagaimana cara Pengurus Pondok atau Kepala Madrasah yang tidak punya akses login aplikasi mengecek progres audit nilai dan rekap leger?", answer: "Buka menu Rapor > Generate Form lalu pilih mode '2. Portal Audit & Leger Tanpa Login (.html)' (atau klik tombol 'Portal Audit Tanpa Login (.html)' di tab Progres Nilai). File HTML mandiri ini menyematkan Endpoint Cloud yang sama dengan Ledger Guru (baik GAS, Cloudflare D1, Supabase, maupun Cloudflare R2) beserta Snapshot Lokal opsional, dan bisa langsung dibuka di HP/Laptop tanpa perlu login. Pengurus dapat memantau persentase ketuntasan per rombel, mengecek mapel/guru yang belum menyetor nilai, hingga melihat dan mengekspor Rekap Leger Nilai lengkap dengan rumus, KKM, dan ranking secara live." },
        ]
    },
    {
        title: "Buku Tamu & Keamanan",
        icon: "bi-shield-check",
        colorClass: "bg-gray-50 border-gray-500 text-gray-900",
        items: [
            {
                question: "Apakah data tamu bisa dihapus?",
                answer: "Hanya Admin yang bisa menghapus data tamu. Petugas biasa (Staff) hanya bisa melakukan 'Check-In' dan 'Check-Out' untuk menjaga integritas data kunjungan."
            },
            {
                question: "Apa fungsi tombol Check-Out?",
                answer: "Tombol Check-Out menandakan tamu sudah pulang/meninggalkan area pondok. Ini penting agar sistem bisa menampilkan daftar 'Tamu Aktif' (yang masih berada di dalam area) secara akurat di Dashboard Keamanan."
            },
            {
                question: "Bisakah mencatat plat nomor kendaraan?",
                answer: "Bisa. Saat Check-In, ada kolom opsional untuk mencatat jenis kendaraan dan plat nomor. Ini berguna untuk pengawasan parkir."
            }
        ]
    },
    {
        title: "Perpustakaan",
        icon: "bi-book-half",
        colorClass: "bg-teal-50 border-teal-500 text-teal-900",
        items: [
            {
                question: "Bagaimana cara mencetak label punggung buku?",
                answer: "Masuk ke menu Perpustakaan > Cetak Kartu. Pilih tab 'Label', lalu pilih buku yang ingin dicetak labelnya. Label ini memuat kode panggil (Call Number) dan informasi Rak untuk ditempel di punggung buku."
            },
            {
                question: "Apakah stok buku berkurang otomatis?",
                answer: "Ya. Saat Anda mencatat peminjaman di menu Sirkulasi, stok buku di Katalog akan berkurang otomatis. Stok akan kembali bertambah saat buku dikembalikan."
            },
            {
                question: "Apakah bisa input buku secara massal?",
                answer: "Tentu. Gunakan tombol 'Tambah Massal' di menu Katalog Buku. Anda bisa menginput Judul, Penulis, Penerbit, dll dalam format tabel."
            }
        ]
    },
    {
        title: "Kesehatan & BK",
        icon: "bi-heart-pulse-fill",
        colorClass: "bg-red-50 border-red-500 text-red-900",
        items: [
             {
                question: "Apa perbedaan fitur BK dan Pelanggaran?",
                answer: (
                    <ul className="list-disc pl-5 space-y-1">
                        <li><strong>Pelanggaran:</strong> Bersifat publik/administratif (hukuman, poin). Data ini bisa muncul di rapor santri atau surat panggilan wali.</li>
                        <li><strong>BK (Bimbingan Konseling):</strong> Bersifat personal/privat (curhat, masalah keluarga, motivasi). Data ini <strong>RAHASIA</strong> dan tidak muncul di laporan umum.</li>
                    </ul>
                )
            },
            {
                question: "Siapa yang bisa melihat data BK?",
                answer: "Hanya user dengan role 'Admin' atau user 'Staff' yang diberikan izin khusus akses modul BK. Staff biasa (misal bagian dapur atau keamanan) tidak akan melihat menu BK sama sekali jika tidak diberi akses."
            },
            {
                question: "Apakah stok obat berkurang otomatis?",
                answer: "Ya. Saat Anda mencatat pemeriksaan dan menambahkan 'Resep Obat' di formulir, stok obat di gudang akan otomatis berkurang sesuai jumlah yang diberikan."
            },
            {
                question: "Bagaimana jika santri sakit (Rawat Inap)?",
                answer: "Sistem terintegrasi otomatis. Jika Anda memilih status 'Rawat Inap (Pondok)' atau 'Rujuk RS/Klinik' di menu Kesehatan, maka di menu Absensi santri akan otomatis tercatat 'S' (Sakit) pada tanggal tersebut. Status 'Rawat Jalan' tidak mengubah absensi otomatis."
            }
        ]
    },
    {
        title: "Absensi & Kehadiran",
        icon: "bi-calendar-check-fill",
        colorClass: "bg-teal-50 border-teal-500 text-teal-900",
        items: [
            {
                question: "Apa bedanya 'Export PDF' dan 'Cetak Laporan' di Rekap Absensi?",
                answer: (
                    <div>
                        <p className="mb-1"><strong>Export PDF:</strong> Menghasilkan file PDF digital yang sangat rapi (High Quality/Vector), lengkap dengan Kop Surat, judul, dan tanda tangan. Cocok untuk dikirim via WhatsApp/Email.</p>
                        <p><strong>Cetak Laporan:</strong> Menggunakan fitur print bawaan browser. Lebih cepat jika ingin langsung print ke kertas, namun tampilannya bergantung pada pengaturan printer Anda.</p>
                    </div>
                )
            },
            {
                question: "Bisakah saya mengabsen untuk tanggal yang sudah lewat (Backdate)?",
                answer: "BISA. Saat masuk ke menu Absensi, Anda bebas memilih tanggal berapapun. Ini berguna jika petugas piket lupa menginput data hari sebelumnya."
            },
            {
                question: "Bagaimana cara mengubah status santri yang salah input?",
                answer: "Cukup ulangi proses absensi pada tanggal dan kelas yang sama. Pilih status yang benar, lalu simpan ulang. Data lama akan tertimpa dengan yang baru."
            },
            {
                question: "Apakah Guru bisa mengabsen lewat HP mereka sendiri?",
                answer: (
                    <div>
                        <p className="mb-2"><strong>BISA dan SANGAT DISARANKAN.</strong> Aplikasi ini didesain <em>Mobile First</em>.</p>
                        <p>Dengan mengaktifkan fitur <strong>Sync Cloud</strong> dan <strong>Mode Multi-User</strong>:</p>
                        <ul className="list-disc pl-5 space-y-1 mt-1 text-sm">
                            <li>Guru bisa login di HP/Laptop masing-masing menggunakan akun staff.</li>
                            <li>Guru melakukan absensi langsung di kelas (tidak perlu antri di komputer Admin).</li>
                            <li>Jika menggunakan Hub &amp; Spoke (Cloudflare R2/Dropbox/WebDAV), klik "Setor Data". Jika menggunakan Mode Real-Time (Firebase, Supabase, atau Cloudflare D1), perubahan tersinkron otomatis.</li>
                        </ul>
                    </div>
                )
            }
        ]
    },
    {
        title: "Keuangan & Pembayaran",
        icon: "bi-cash-coin",
        colorClass: "bg-green-50 border-green-500 text-green-900",
        items: [
            {
                question: "Kenapa Saldo Kas tidak bertambah setelah ada pembayaran?",
                answer: "Pembayaran santri masuk ke status 'Di Laci Kasir' (Pending). Admin Keuangan harus melakukan 'Setoran Kas' di menu Keuangan agar uang tercatat resmi masuk ke Buku Kas Umum Pondok."
            },
            {
                question: "Apakah fitur Keuangan & Payroll aman digunakan?",
                answer: (
                    <div>
                        <p className="mb-2">Sangat aman, namun kami <strong>SANGAT MEREKOMENDASIKAN</strong> dua hal ini untuk Bendahara:</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>Multi-User:</strong> Aktifkan di Pengaturan. Buat akun khusus untuk Bendahara agar setiap transaksi tercatat atas nama petugas (Audit Trail).</li>
                            <li><strong>Sync Cloud:</strong> Data keuangan adalah data vital. Sinkronisasi ke penyedia Cloud pilihan pondok (Firebase, Supabase, Cloudflare D1/R2, Dropbox, atau WebDAV) memastikan data aman dan selalu tercadangkan.</li>
                        </ul>
                    </div>
                )
            },
            {
                question: "Bagaimana cara hitung gaji guru otomatis?",
                answer: "Gunakan menu Keuangan > Penggajian. Pastikan Anda sudah mengatur Jadwal Pelajaran terlebih dahulu. Sistem akan menghitung estimasi honor berdasarkan (Jumlah Jam Mengajar x Honor per Jam) + Gaji Pokok."
            }
        ]
    },
    {
        title: "Sinkronisasi Tim & Portal Wali",
        icon: "bi-cloud-arrow-up-fill",
        colorClass: "bg-gray-50 border-gray-500 text-gray-900",
        items: [
            {
                question: "Apa itu Portal Wali Santri (Hybrid Bridge)?",
                answer: (
                    <div>
                        <p className="mb-2">Portal Wali Santri adalah fitur yang memungkinkan orang tua/wali untuk melihat perkembangan anak mereka secara online (seperti absensi, nilai, dan tagihan).</p>
                        <p className="mb-2"><strong>Hybrid Bridge</strong> adalah teknologi yang kami gunakan jika Anda menyimpan data utama di Dropbox/WebDAV. Karena Dropbox menyimpan seluruh data pondok (termasuk data sensitif), kita tidak boleh memberikan akses Dropbox ke wali santri.</p>
                        <p>Oleh karena itu, fitur ini akan "menjembatani" data ringkas yang aman dari Dropbox Anda, lalu mengirimkannya ke <strong>Firebase</strong>. Wali santri nantinya hanya akan mengakses Firebase ini, sehingga privasi data internal pondok tetap terjaga 100%.</p>
                    </div>
                )
            },
            {
                question: "Saya menggunakan versi Desktop (Tauri), apakah link portalnya jadi localhost?",
                answer: "Jika Anda menggunakan versi Desktop, link defaultnya memang akan mengarah ke localhost. Namun, Anda bisa mengatur 'Domain / URL Web Portal' di menu Pengaturan > Portal Wali. Masukkan URL web aplikasi Anda yang sudah dionlinekan (misal di Vercel) agar link yang dibagikan ke wali santri valid dan bisa diakses dari mana saja."
            },
            {
                question: "Di mana saya bisa mendapatkan link/URL untuk dibagikan ke wali santri?",
                answer: "Link portal dapat ditemukan di menu Pengaturan > Portal Wali. Di bagian atas halaman akan muncul panel 'URL Portal Wali Santri' lengkap dengan tombol 'Salin'. Link ini akan otomatis menyesuaikan apakah Anda membuka aplikasi via domain online atau localhost."
            },
            {
                question: "Apa username dan password untuk wali santri login ke portal?",
                answer: "Wali santri login menggunakan NIS (Nomor Induk Santri) sebagai username. Untuk password, secara default menggunakan Tanggal Lahir santri (format DDMMYYYY) atau PIN yang telah diatur oleh Admin di data santri."
            },
            {
                question: "Bagaimana cara mengaktifkan Portal Wali Santri?",
                answer: "Buka menu Pengaturan > Portal Wali. Pastikan status portal 'Aktif'. Jika Anda menggunakan Dropbox/WebDAV, Anda akan diminta login dengan Google (Firebase) di menu Sync Cloud sebagai jembatan. Setelah terhubung, klik tombol 'Update Data Portal' untuk mengirim data terbaru ke portal."
            },
            {
                question: "Bisakah saya membatasi data apa saja yang dilihat wali santri?",
                answer: "BISA. Di menu Pengaturan > Portal Wali, terdapat bagian 'Visibilitas Modul'. Anda dapat mencentang atau menghilangkan centang pada modul Keuangan, Akademik, Absensi, Tahfizh, Kesehatan, dan Perpustakaan sesuai kebijakan pondok."
            },
            {
                question: "Bagaimana cara mengubah warna tampilan portal wali?",
                answer: "Buka menu Pengaturan > Portal Wali, lalu pilih salah satu warna pada bagian 'Tema Warna Portal'. Tersedia 7 pilihan warna profesional yang akan mengubah nuansa dashboard portal wali secara instan."
            },
            {
                question: "Wali santri mengeluh data di portal tidak update, apa solusinya?",
                answer: "Pastikan Anda sudah mengklik tombol 'Update Data Portal' di menu Pengaturan > Portal Wali setelah melakukan perubahan data di aplikasi utama. Jika menggunakan Dropbox/WebDAV, pastikan juga koneksi internet stabil saat proses update berlangsung."
            },
            {
                question: "Apa fungsi fitur 'Kontak Penting' di pengaturan portal?",
                answer: "Fitur ini memungkinkan Anda menampilkan nomor WhatsApp atau telepon pengurus pondok di dashboard wali santri. Wali cukup mengklik ikon yang tersedia di portal untuk langsung menghubungi pengurus tanpa perlu menyimpan nomor secara manual."
            },
            {
                question: "Apa bedanya 'Kirim Perubahan' dan 'Ambil Master'?",
                answer: "Kirim Perubahan (Upload) mengirim pekerjaan Anda ke Cloud. Ambil Master (Download) mengambil data terbaru yang sudah disahkan Admin Pusat. Sistem otomatis menarik Master saat Anda login."
            },
            {
                question: "Bagaimana jika staf lupa 'Setor Data' kemarin, lalu hari ini login dan sistem otomatis mengunduh Master Data baru? Apakah data kemarin hilang?",
                answer: (
                    <div>
                        <p className="mb-2"><strong>TIDAK HILANG dan DIJAMIN AMAN.</strong> Sistem memisahkan pencatatan waktu <strong>Terakhir Setor (Push)</strong> dan <strong>Terakhir Unduh Master (Pull)</strong>:</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li>Saat Anda login dan sistem otomatis menarik Master Data terbaru dari Admin Pusat, setiap data lokal yang Anda ubah/input setelah waktu setor terakhir akan <strong>dilindungi otomatis</strong> agar tidak tertimpa oleh data lama di dalam Master.</li>
                            <li>Data Anda yang belum disetor tetap tersimpan di daftar <strong>Perubahan Belum Disinkronkan</strong> dan sistem akan memunculkan notifikasi pengingat agar Anda segera menekan <em>Setor Data ke Cloud</em>.</li>
                            <li>Selain itu, jika Anda hendak <strong>Logout</strong> saat masih ada perubahan yang belum disetor, sistem akan memberikan peringatan konfirmasi terlebih dahulu.</li>
                        </ul>
                    </div>
                )
            },
            {
                question: "Apakah bisa real-time collaboration?",
                answer: "BISA. Pada Model Real-Time (Firebase Firestore, Supabase PostgreSQL Realtime, atau Cloudflare D1 + Workers), perubahan mengalir otomatis antar perangkat. Sedangkan pada Model Hub & Spoke (Cloudflare R2, Dropbox, atau WebDAV), sistem menggunakan alur setor/tarik offline-first dengan kurasi Admin Pusat."
            },
            {
                question: "Apa fungsi 'Kode Pairing' di menu Sync?",
                answer: "Kode Pairing v2 terenkripsi (ESANTRI-CLOUD2-... disertai Passphrase) memungkinkan perangkat staf terhubung dengan cepat tanpa perlu menyalin konfigurasi kunci server secara manual. Untuk Cloudflare R2/D1/Supabase/Firebase, kode hanya membawa kunci Staff/undangan terbatas dan tidak pernah membagikan Admin/Owner Key atau sesi login pemilik."
            },
            {
                question: "PSB saya punya banyak formulir dan link Google Apps Script berbeda, apakah aman?",
                answer: "Bisa dipakai, tetapi saat ini tombol 'Ambil dari Google Sheet' di Rekap membaca satu URL GAS aktif global. Rekomendasi paling stabil: gunakan satu GAS utama untuk semua formulir, lalu pisahkan data memakai sheetName/tab per formulir."
            },
            {
                question: "Setelah selesai periode PSB, apakah daftar pendaftar di Rekap perlu dihapus untuk menghemat storage?",
                answer: "TIDAK WAJIB. Data teks pendaftar di eSantri Web sangat ringan (1.000 pendaftar hanya sekitar 1-2 MB di database lokal), dan berkas dokumen tersimpan di Google Drive panitia. Selain itu, calon santri yang sudah diterima otomatis disalin permanen ke Master Santri Aktif. Menghapus data hanya dianjurkan untuk data uji coba/spam atau saat rotasi tahunan menjelang periode PSB baru berikutnya, setelah Anda mengekspor arsip Excel dan berkas ZIP."
            }
        ]
    },
    {
        title: "Smart WhatsApp Automation",
        icon: "bi-whatsapp",
        colorClass: "bg-green-50 border-green-500 text-green-900",
        items: [
            {
                question: "Bagaimana cara mengirim pesan massal?",
                answer: "Pilih template, tentukan penerima melalui daftar centang, lalu klik tombol 'Kirim Ke [X] Santri'. Karena aplikasi menggunakan metode redirect manual, Anda tetap perlu menekan tombol send di WhatsApp Web/Desktop satu per satu untuk memastikan keamanan nomor Anda."
            },
            {
                question: "Apakah pesan ini otomatis terkirim tanpa saya buka WA?",
                answer: "Metode default adalah Semi-Otomatis (Redirect). Anda diarahkan ke WA dengan pesan yang sudah jadi. Untuk pengiriman Otomatis Penuh di latar belakang, Anda memerlukan layanan API Gateway pihak ketiga yang bisa diintegrasikan di masa depan."
            },
            {
                question: "Apakah variabel seperti [nama_santri] bekerja?",
                answer: "Ya! Saat Anda menekan tombol kirim, sistem akan otomatis mengganti [nama_santri] dengan nama santri yang bersangkutan, [ortu] dengan nama Ayah/Ibu, dan [nominal] dengan nilai yang relevan."
            },
            {
                question: "Kalau formulir PSB lebih dari satu, apakah metode WhatsApp tetap bisa?",
                answer: "Bisa. Selama pesan berisi blok kode PSB_START...PSB_END (atau PSB_BACKUP_START...PSB_BACKUP_END), admin cukup copy-paste ke menu Impor WA di Rekap PSB."
            },
            {
                question: "Data saya tidak muncul nomor WA-nya?",
                answer: "Pastikan pada menu Manajemen Santri, kolom Nomor Telepon Ayah/Ibu sudah terisi dengan benar (diawali 08... atau 62...). Sistem akan otomatis memformatnya ke standar internasional."
            }
        ]
    },
    {
        title: "Kalender & Jadwal Ibadah",
        icon: "bi-calendar-range-fill",
        colorClass: "bg-yellow-50 border-yellow-500 text-yellow-900",
        items: [
            {
                question: "Apakah Kalender bisa dicetak?",
                answer: "Tentu. Anda bisa mencetak Kalender Akademik dalam berbagai layout (1 lembar, 3 lembar, 4 lembar) dan memilih penanggalan utama (Masehi atau Hijriah). Klik tombol 'Cetak / Export' di menu Kalender."
            },
            {
                question: "Bagaimana cara membuat Jadwal Piket Imam & Muadzin?",
                answer: "Buka menu **Kalender > Tab 'Jadwal Piket Ibadah'**. Pilih tanggal, lalu klik tombol **'Auto Isi'** (ikon tongkat sihir). Sistem akan mengacak santri putra aktif untuk mengisi slot yang masih kosong secara otomatis. Anda juga bisa mengedit manual."
            },
             {
                question: "Apakah penanda puasa Ramadhan di kalender akurat?",
                answer: "Penanda puasa (Ramadhan/Sunnah) di kalender menggunakan metode **Hisab/Estimasi**. Untuk penetapan awal Ramadhan dan Hari Raya, tetap ikuti keputusan resmi pemerintah (Sidang Isbat). Anda bisa menyesuaikan selisih hari di menu **Pengaturan > Umum > Koreksi Tanggal Hijriah**."
            }
        ]
    },
    {
        title: "Pemeliharaan & Diagnosa",
        icon: "bi-heart-pulse-fill",
        colorClass: "bg-red-50 border-red-200 text-red-900",
        items: [
            {
                question: "Apa itu menu Diagnosa Sistem?",
                answer: "Menu Diagnosa adalah fitur 'kesehatan' untuk database eSantri. Fitur ini memindai database lokal Anda untuk mencari data yang rusak, hilang kaitannya (orphan), atau tidak memiliki index sinkronisasi yang lengkap."
            },
            {
                question: "Apakah aman mengklik tombol 'Perbaiki'? Berbahayakah bagi data?",
                answer: (
                    <div>
                        <p className="mb-2"><strong>UMUMNYA AMAN.</strong> Fitur perbaikan otomatis (Auto-Fix) dirancang untuk menambal data yang kurang atau menghapus data sampah.</p>
                        <ul className="list-disc pl-5 mt-1 space-y-1">
                            <li><strong>Perbaiki Saldo:</strong> Menambah data (saldo 0), bukan menghapus.</li>
                            <li><strong>Re-Index:</strong> Hanya memperbarui timestamp, tidak mengubah angka/teks.</li>
                            <li><strong>Bersihkan Orphan:</strong> Menghapus data sampah yang sudah tidak punya pemilik.</li>
                        </ul>
                        <p className="mt-2 text-xs italic">Namun, sebagai SOP IT yang baik, <strong>selalu lakukan Backup (Ekspor JSON)</strong> sebelum menjalankan perbaikan apa pun.</p>
                    </div>
                )
            },
            {
                question: "Kapan saya harus menjalankan Diagnosa?",
                answer: "Kami menyarankan Admin melakukan scan diagnosa minimal satu bulan sekali, atau segera jika Anda merasa ada data yang tidak sinkron antara laptop staff dan laptop admin pusat."
            }
        ]
    }
];
