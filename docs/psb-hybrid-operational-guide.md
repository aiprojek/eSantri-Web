# Panduan Operasional PSB Hybrid (Opsi A)

Panduan ini menjadi pegangan baku operasional PSB eSantri dengan alur:

- Form Publik -> Google Apps Script
- Data -> Google Sheet
- Berkas -> Google Drive
- Backup notifikasi -> WhatsApp Admin
- Rekap/seleksi -> eSantri

## Tujuan

- Menjalankan PSB online yang stabil tanpa membuka kredensial Dropbox/WebDAV ke publik.
- Menjaga alur sederhana untuk panitia.
- Menyediakan checklist verifikasi agar minim trial-error.

## Arsitektur Singkat

1. Calon santri mengisi form HTML yang digenerate dari menu PSB.
2. Form mengirim data ke endpoint Google Apps Script (`/exec`).
3. Script menyimpan data ke sheet target dan upload berkas ke Drive.
4. Untuk mode Hybrid, form juga menyiapkan backup pesan ke WhatsApp Admin.
5. Admin menarik data dari Google Sheet ke modul `PSB > Rekap`.
6. Backup database aplikasi tetap dikelola dari `Pengaturan > Sync Cloud` (Dropbox/WebDAV/Firebase) di sisi admin, bukan di form publik.

## Setup Pertama Kali (Wajib)

1. Buka `PSB > Form Builder`.
2. Pilih metode submit `Hybrid (Sheet + WA Backup)`.
3. Siapkan Google Sheet baru untuk pendaftar.
4. Buka `Extensions > Apps Script`, paste script dari helper di Form Builder.
5. Deploy sebagai Web App:
   - `Execute as`: `Me`
   - `Who has access`: `Anyone`
6. Salin URL deployment yang berakhiran `/exec`.
7. Tempel URL tersebut ke field Google Script URL di Form Builder.
8. Simpan konfigurasi.
9. Download file formulir HTML dari Form Builder.
10. Publikasikan form ke panitia/salur pendaftaran.

## Checklist Uji 5 Menit (Setiap Ada Perubahan Script/Form)

1. Isi 1 data pendaftar dummy dari form.
2. Upload minimal 1 file kecil (misal PDF/JPG).
3. Cek Google Sheet:
   - baris baru masuk
   - kolom data utama terisi
4. Cek Google Drive:
   - file terupload
   - nama file mengikuti format rename otomatis
5. Buka `PSB > Rekap`, jalankan ambil data dari Google Sheet.
6. Pastikan data dummy muncul di rekap.

Jika langkah 1-6 sukses, form aman dipakai operasional.

## SOP Operasional Harian

1. Panitia membagikan form PSB (link/file HTML).
2. Panitia memantau pendaftar dari `PSB > Rekap`.
3. Gunakan tombol sinkronisasi Google Sheet secara berkala.
4. Verifikasi berkas dari link dokumen yang masuk.
5. Lanjutkan proses seleksi/status di modul PSB sesuai alur pondok.

## SOP Operasional Mingguan

1. Ekspor arsip rekap pendaftar (CSV/Excel) untuk cadangan administrasi.
2. Unduh/arsip dokumen bila diperlukan.
3. Lakukan backup database eSantri dari menu backup/sync cloud admin.
4. Catat kendala operasional pada log internal panitia.

## Troubleshooting Cepat

### Data tidak masuk ke sheet

- Pastikan URL script menggunakan endpoint `/exec`, bukan `/dev`.
- Pastikan deployment terbaru sudah dipublish ulang setelah ubah script.
- Pastikan akses Web App adalah `Anyone`.

### Upload berkas gagal

- Cek ukuran file (maks 5MB per file dari form saat ini).
- Cek tipe file (umumnya PDF/JPG/PNG).
- Cek izin Drive pada akun pemilik script.

### Di form terlihat sukses tapi data belum ada

- Mode kirim browser memakai pendekatan yang tidak selalu memberi respon detail.
- Patokan valid: cek langsung baris di Sheet dan file di Drive.

### Nama file tidak berubah sesuai pola

- Biasanya script lama belum diganti.
- Paste ulang script terbaru dari Form Builder, lalu redeploy `/exec`.

### Test Koneksi GAS selalu gagal meski `PUBLIC_KEY` dan `ADMIN_KEY` sudah diisi

- **Wajib `New version` saat update script:** Jika Anda mengedit `Code.gs` pada deployment yang sudah ada, klik **Deploy > Manage deployments > Edit (ikon pensil) > Version: New version > Deploy**. Menekan Save saja tidak memperbarui URL `/exec`.
- **Izin Web App:** Pastikan `Execute as: Me` dan `Who has access: Anyone` (`Siapa saja`), bukan `Only myself`.
- **Terikat ke Google Sheets:** Pastikan script dibuat lewat **Google Spreadsheet > Ekstensi > Apps Script** (bukan project Apps Script kosong/standalone).
- **Script Properties lama & Diagnostik Terautentikasi:** Mulai skrip v4 dengan pelacakan `*_SEED`, memperbarui `DEFAULT_PUBLIC_KEY` / `DEFAULT_ADMIN_KEY` di `Code.gs` otomatis menyegarkan `Script Properties` setelah deploy versi baru. Probe publik `doGet?action=version` sengaja hanya mengembalikan `scriptVersion` dan `service` (tanpa status konfigurasi kunci), dan penolakan pra-autentikasi selalu mengembalikan `UNAUTHORIZED` seragam. Diagnostik lengkap status kunci dijalankan melalui `POST action=diagnose` yang memakai `ADMIN_KEY`. Pastikan nilai `ADMIN_KEY` di aplikasi persis sama dengan di `Code.gs` / `Script Properties`, dan klik **Simpan Konfigurasi** sebelum menguji.

### Error `Akses ditolak: berkas berada di luar folder tujuan PSB yang dikonfigurasi`

- **Jika `DRIVE_FOLDER_ID` diisi:** Mulai revisi terbaru GAS v4, `getFile` dan `deleteFile` **hanya** meloloskan berkas yang salah satu folder induknya (hingga 6 tingkat) benar-benar cocok dengan `DRIVE_FOLDER_ID` yang dikonfigurasi. Jika Anda memindahkan file dari folder lain atau mengunggah ke folder berbeda sebelum mengubah ID folder, pastikan ID folder tujuan sudah sesuai dengan lokasi berkas tersebut.
- **Jika `DRIVE_FOLDER_ID` dikosongkan:** Aplikasi/skrip tidak lagi mengunci ke 1 ID folder tetap—pendaftaran baru otomatis membuat/memakai folder bernama `berkas-psb-<tahun-ajaran>`, dan pengecekan `getFile`/`deleteFile` beralih menggunakan pencocokan awalan nama folder `berkas-psb-` (dalam 3 tingkat induk). Pastikan nama folder berkas lama Anda diawali `berkas-psb-` bila memilih mengosongkan `DRIVE_FOLDER_ID`.

## Batasan yang Perlu Dipahami

- Form publik tidak boleh memuat pairing code Dropbox/WebDAV.
- Kredensial cloud admin harus tetap di aplikasi admin, bukan di form publik.
- Jika nanti butuh upload langsung ke Dropbox/WebDAV secara publik, perlu backend relay terpisah.

## Multi Formulir & Multi GAS

- Anda boleh membuat lebih dari satu formulir PSB aktif (gelombang/jenjang berbeda).
- Setiap formulir bisa memakai URL GAS berbeda saat submit.
- Namun tombol `Ambil dari Google Sheet` di `PSB > Rekap` saat ini membaca URL GAS aktif global pada pengaturan PSB.

Rekomendasi operasional:

1. Pakai satu GAS utama untuk semua formulir.
2. Bedakan data per formulir lewat `sheetName` (otomatis dari nama template/form).
3. Jika tetap memakai banyak GAS, tarik data dilakukan bergantian dengan mengganti URL aktif sebelum sync.

Catatan metode WhatsApp:

- Multi formulir via WhatsApp tetap bisa dipakai selama pesan mengandung blok kode `PSB_START ... PSB_END` (atau backup `PSB_BACKUP_START ... PSB_BACKUP_END`).
- Admin tinggal copy-paste isi pesan ke menu `Impor WA` di Rekap PSB.

## Catatan Tanggung Jawab Panitia

- Operator wajib simpan akses akun Google pemilik script dengan aman.
- Setiap perubahan form/script harus melewati `Checklist Uji 5 Menit`.
- Jangan mengganti struktur field form tanpa uji sinkronisasi ke rekap.

## Keamanan Firebase Storage Rules & `getDownloadURL` (Jika Menggunakan Firebase)

Jika pondok menggunakan mode **Firebase** (`tenants/{tenantId}/psb/{fileName}`):

1. **Template Rules di Repo (`storage.rules` & `firebase.json`)**:
   - `storage.rules` menerapkan pola *default-deny* untuk seluruh bucket, lalu mengizinkan `create` lampiran PSB per tenant (`tenants/{tenantId}/psb/{fileName}`) dengan batas ukuran **maksimal 5 MB**, tipe MIME terbatas pada `application/pdf`, `image/jpeg`, `image/png`, dan `image/webp`, serta menolak penimpaan file (`allow update: if false`, karena `create` di Cloud Storage Rules hanya cocok saat objek belum ada / `resource == null`).
   - **Peringatan Risiko Publik (Tanpa Rate Limit Bawaan):** Path `create` pada `/tenants/{tenantId}/psb/{fileName}` (dan `/tenants/{tenantId}/pendaftar` di Firestore) merupakan **endpoint publik tanpa autentikasi** dan Firebase Rules tidak menyediakan pembatasan laju (*rate limiting*) bawaan. Untuk mencegah spam unggahan/pengisian massal, sangat disarankan mengaktifkan **Firebase App Check** di Firebase Console atau menggunakan backend **GAS / Cloudflare R2 / Supabase Storage** untuk formulir PSB publik.
   - Akses `get`, `list`, dan `delete` di Storage dibatasi hanya untuk anggota tenant yang terautentikasi (`isTenantMember(tenantId)`).
2. **Perilaku & Risiko Token `getDownloadURL`**:
   - Fungsi `getDownloadURL()` menghasilkan tautan HTTPS berisi parameter `?alt=media&token=...` agar admin dapat langsung mempratinjau dokumen/foto.
   - Siapa pun yang memperoleh URL lengkap beserta token tersebut dapat mengunduh berkas selama token belum dicabut di Firebase Console Storage (meskipun akses `list`/direktori tetap diblokir).
   - **Praktik aman:** Jangan pernah membagikan tautan `getDownloadURL` lampiran PSB ke publik/pihak luar. Setelah berkas selesai diverifikasi atau diarsipkan secara offline, hapus/cabut token file lama bila sudah tidak diperlukan.
3. **Firebase App Check (Konfigurasi Manual Console — Tidak Dipaksakan di Kode/Rules)**:
   - Untuk melindungi endpoint publik Firestore & Storage dari bot/skrip otomatis tanpa mengubah alur form saat ini, Anda dapat mengaktifkan **App Check** secara manual di Firebase Console:
     1. Buka **Firebase Console > Build > App Check > Apps**, pilih Web App proyek eSantri Anda.
     2. Daftarkan penyedia **reCAPTCHA v3** atau **reCAPTCHA Enterprise** (salin Site Key & Secret Key dari Google Cloud / reCAPTCHA Admin Console) dan atur **TTL token** (misal 1 jam).
     3. Pastikan inisialisasi SDK klien Web menyertakan `initializeAppCheck` dengan Site Key tersebut sebelum mengaktifkan mode paksa.
     4. Di menu **App Check > APIs**, pantau metrik permintaan terverifikasi terlebih dahulu (*Unenforced* / monitoring), lalu tekan **Enforce** pada **Cloud Firestore** dan **Cloud Storage** setelah memastikan seluruh klien & formulir publik aktif mengirim token valid.
   - *(Catatan: Repo ini sengaja **tidak** memaksakan token App Check di kode maupun rules agar deployment pondok yang belum mengatur reCAPTCHA di Console tidak langsung terputus).*
4. **Deploy Manual via Firebase CLI** *(perubahan di repo belum diterapkan otomatis ke proyek cloud Anda)*:
   ```bash
   firebase login
   firebase use <ID_PROJECT_FIREBASE_ANDA>
   firebase deploy --only firestore:rules,storage
   ```

## Catatan Keamanan Lampiran PSB (Tidak Dienkripsi E2EE)

- Sesuai keputusan desain produk agar panitia dapat langsung mempratinjau dan memverifikasi dokumen dari Google Drive / Storage / backend, **berkas lampiran PSB (KK, akta kelahiran, ijazah/SKL, pas foto) diunggah dalam bentuk mentah (tidak dienkripsi E2EE)**.
- Saat modul E2EE PSB diaktifkan, perlindungan E2EE berlaku pada **biodata dan isian teks** (`__e2ee_bio`), disertai verifikasi pin fingerprint public key.
- Untuk menjaga kerahasiaan lampiran mentah:
  1. Gunakan skrip GAS v4+ (tidak memberi izin `ANYONE_WITH_LINK`, hanya mengikuti izin folder tujuan privat akun panitia).
  2. Batasi akses folder Google Drive / R2 / Supabase / Firebase Console hanya untuk admin yang berwenang.
  3. Arsipkan dokumen secara berkala lalu pindahkan ke tempat sampah / hapus file sementara di cloud jika masa seleksi telah selesai.

## Konfigurasi CORS Bucket Firebase Storage (Wajib untuk Unduh Berkas Offline)

Agar fitur **"Simpan lampiran ke perangkat"** maupun ekspor ZIP pada backend **Firebase** dapat membaca isi berkas lewat Firebase Storage SDK (`getBlob` / `getDownloadURL`), bucket Cloud Storage perlu mengizinkan permintaan `GET`/`HEAD` dari origin aplikasi admin Anda:

1. Buat file `cors.json`:
   ```json
   [
     {
       "origin": ["https://DOMAIN_APLIKASI_ANDA", "http://localhost:3000"],
       "method": ["GET", "HEAD"],
       "maxAgeSeconds": 3600
     }
   ]
   ```
2. Terapkan ke bucket Firebase Storage (ganti `<NAMA_BUCKET>` sesuai `storageBucket` di konfigurasi Firebase):
   ```bash
   gsutil cors set cors.json gs://<NAMA_BUCKET>
   ```
3. **Status Provider untuk Tarik Lampiran Offline & Pratinjau Aman:**
   - **Google Apps Script + Drive (`gas`):** Didukung penuh melalui aksi `POST action=getFile` dengan `ADMIN_KEY` dan verifikasi checksum `sha256`.
   - **Firebase Storage (`firebase`):** Didukung penuh via Firebase Storage SDK (`getBlob` / `getDownloadURL`) dengan CORS `GET/HEAD`.
    - **Cloudflare D1 + R2 (`cloudflare_d1`) & Cloudflare R2 Only (`cloudflare_r2`):** Didukung penuh sejak **Worker v1** (dan diperketat ke **Worker v2**) melalui `GET ?action=file&key=berkas/...` yang diautentikasi dengan `X-Admin-Key: ADMIN_KEY` serta validasi MIME/magic-bytes/5 MB dan *origin pinning*.
    - **Supabase PostgreSQL + Storage (`supabase`):** Didukung penuh sejak **Skrip SQL v2** (dan diperketat ke **v3** dengan daftar admin `psb_admins`) melalui endpoint `/storage/v1/object/authenticated/<bucket>/<path>` menggunakan header `apikey` (Publishable/Anon key) + `Authorization: Bearer <Admin_JWT>` dari sesi Login Admin Supabase.

## Keamanan Cloudflare Worker v2 (`cloudflare_d1` & `cloudflare_r2`)

1. **Arsitektur Dual-Key (`PUBLIC_WRITE_KEY` vs `ADMIN_KEY`):**
   - `PUBLIC_WRITE_KEY` (Worker Secret): disamarkan (*obfuscated*) ke dalam file formulir HTML mandiri dan **hanya** mengizinkan `POST` pendaftaran publik (dengan `multipart/form-data` sebagai format utama serta fallback JSON+base64 terbatas).
   - `ADMIN_KEY` (Worker Secret, min. 32 karakter acak dan **tidak boleh sama** dengan `PUBLIC_WRITE_KEY`): hanya disimpan di pengaturan Admin eSantri dan Secret Worker. Wajib untuk menarik daftar pendaftar (`GET` berpaginasi `cursor` + `limit`), `POST ?action=diagnose`, `GET ?action=file`, serta `POST ?action=deleteFile`.
   - Probe `?action=version` (`scriptVersion: 2`) hanya mengembalikan metadata versi tanpa membocorkan status kunci; aplikasi otomatis menampilkan banner peringatan bila Worker masih versi lama (`< 2`).
2. **Bucket R2 Privat & Anti-Spam (`RATE_LIMITER` Pra-Parse & Honeypot `_hp`):**
   - Bucket R2 (`psb-berkas` / `psb-bucket`) bersifat **privat** (tidak perlu mengaktifkan akses publik `r2.dev`). Lampiran disimpan di `berkas/<tahun>/<fileName>`.
   - Worker R2-Only menyimpan 1 objek JSON per pendaftar (`submissions/<tahun>/<id>.json`) untuk menghindari *race condition* dan mendukung paginasi `cursor`.
   - Formulir HTML menyertakan input honeypot tersembunyi `_hp`; bila terisi oleh bot, Worker v2 mengembalikan respons sukses palsu (`200`) tanpa menulis apa pun ke D1 maupun R2. Pembatas laju (`RATE_LIMITER`) pada permintaan publik dijalankan **sebelum** parsing body (multipart maupun JSON), sedangkan permintaan admin tidak terkena rate limit.

## Keamanan Supabase v3 (`supabase`)

1. **Daftar Admin Terverifikasi (`psb_admins`), RLS Ketat & Rate Limit Database:**
   - Skrip SQL Setup v3 mengatur tabel `public.psb_submissions` agar peran `anon` dan `authenticated` **hanya boleh `INSERT`** (disertai validasi panjang, bentuk JSONB, penolakan `_hp` terisi, dan trigger `trg_psb_submissions_rate_limit` maks. 20 kiriman/menit per hash IP).
   - Akses `SELECT`, `UPDATE`, dan `DELETE` pada `psb_submissions` serta `storage.objects` (bucket `psb-berkas`) tidak lagi memakai `auth.role() = 'authenticated'`, melainkan memeriksa `public.is_psb_admin()` (`SECURITY DEFINER`, `SET search_path = public`) terhadap tabel `public.psb_admins` (RLS aktif tanpa policy, akses tabel dicabut dari `PUBLIC`, `anon`, dan `authenticated`).
   - **Langkah setup & migrasi wajib:** Buat akun panitia di **Supabase Dashboard > Authentication > Users**, jalankan SQL Setup v3, lalu **daftarkan admin** lewat SQL Editor:
     ```sql
     insert into public.psb_admins (user_id, email)
     select id, email from auth.users where email = 'admin@contoh.com'
     on conflict do nothing;
     ```
     *(Akun lama yang belum didaftarkan di `psb_admins` akan ditolak oleh RLS / mengembalikan daftar kosong; aplikasi mengecek `POST /rest/v1/rpc/psb_is_admin_session` setelah login dan saat tarik data agar langsung menampilkan peringatan yang jelas).* Tetap nonaktifkan *"Allow new users to sign up"* di *Authentication > Settings* sebagai lapisan tambahan (*defense in depth*).
2. **Bucket Storage Privat `psb-berkas`, Pembatasan Laju Unggah & Aturan Kunci Klien:**
   - Bucket `psb-berkas` bersifat privat (`public: false`, maks. 5 MB, allowlist MIME PDF/JPG/PNG/WebP). Publik hanya boleh mengunggah ke pola jalur `<tahun>/<nama-berkas>.<ext>`, sedangkan pembacaan dan penghapusan hanya lewat Admin terdaftar di `psb_admins`.
   - Policy `psb_berkas_anon_insert` juga memanggil `public.psb_storage_insert_allowed()` (`SECURITY DEFINER`, kunci `'file:' || md5(ip)` pada `psb_submission_rate_limits`) untuk membatasi laju unggahan maksimal 60 berkas/menit per IP hash. Karena perilaku header `request.headers` pada layanan Storage bergantung pada konfigurasi `storage-api` Supabase, **pembatasan kuota ukuran bucket dan pemantauan penggunaan Storage tetap harus dikonfigurasi di level proyek Supabase (Dashboard > Storage & Usage)** sebagai lapisan perlindungan kapasitas.
   - Aplikasi klien selalu mengirim `apikey` (Publishable Key `sb_publishable_...` atau Anon Key legacy), **memblokir keras** penggunaan `sb_secret_`, dan **hanya** mengirim header `Authorization: Bearer <token>` bila nilainya berupa JWT (`eyJ...`) hasil Login Admin Supabase.
   - Fungsi RPC `public.psb_schema_version()` (`schemaVersion: 3`) memungkinkan aplikasi mendeteksi skema SQL versi lama (`< 3`) dan menampilkan banner peringatan tanpa memutus pembacaan data.

## Keamanan Akses Lokal & Enkripsi `santriBerkas` (Offline IndexedDB)

Lampiran yang ditarik ke penyimpanan perangkat disimpan pada tabel lokal `santriBerkas` di IndexedDB dan **dikecualikan** dari seluruh jalur sinkronisasi cloud (Firebase, Dropbox, WebDAV) maupun ekspor/impor JSON reguler.

1. **Enkripsi Lokal E2EE (`berkas-local`, Fail-Closed):**
   - Jika E2EE aktif, isi berkas dienkripsi di perangkat menggunakan kunci turunan **HKDF-SHA256** (`info: berkas-local`) dari Master Key Device Vault sebelum ditulis ke `santriBerkas`.
   - Checksum `sha256` selalu dihitung dari isi asli (*plaintext*) sebelum enkripsi agar integritas tetap dapat diverifikasi saat ekspor/pemulihan.
   - Bila E2EE aktif tetapi Master Password sedang terkunci saat penarikan berlangsung, aplikasi **menolak menyimpan plaintext** dan menandai status entri sebagai `cloud` (*Menunggu buka kunci Master Password E2EE*).
2. **Pembatas Hak Akses Sisi Klien (Client-Side Boundary):**
   - Akses melihat, mempratinjau, mengunduh ulang, menerapkan `fotoUrl`, mencadangkan/memulihkan `.ZIP`, dan menghapus `santriBerkas` dibatasi baik di antarmuka maupun di lapisan layanan (`santriBerkasService`) hanya untuk `role === 'admin'`, `permissions.psb === 'write'`, atau `permissions.santri === 'write'`, disertai pencatatan di `auditLogs` (`logActivity`).
   - **Batasan Penting:** Karena eSantri adalah aplikasi SPA lokal-pertama (*client-side*), pengecekan peran dan hak akses di aplikasi merupakan **pembatas antarmuka/layanan di sisi klien (*client-side boundary*), bukan batas keamanan kriptografis atau server yang keras**. Skrip *same-origin* atau pengguna dengan akses fisik penuh ke DevTools/IndexedDB tetap dapat mengakses penyimpanan browser, sehingga kunci perlindungan kriptografis sejati bergantung pada pengaktifan E2EE dan penguncian sesi Device Vault saat perangkat ditinggalkan.
3. **Mitigasi Same-Origin, Sanitasi, dan Pratinjau Aman:**
   - Seluruh hasil unduhan divalidasi MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), *magic bytes*, serta batas ukuran maks **5 MB** untuk menolak spoofing HTML/skrip.
   - Pratinjau berkas dilakukan melalui `openPsbBerkasPreviewSafe` & `createSafeBlobPreviewUrl` (memprioritaskan salinan offline lokal di `santriBerkas`, lalu pengambilan terautentikasi dengan *origin pinning*, dan pembersihan `URL.revokeObjectURL`), serta didukung konfigurasi CSP Tauri (`object-src 'none'; frame-src 'self' blob:`).

## Hapus Salinan Cloud & Pembersihan Pasca-PSB

Untuk menjaga kebersihan kuota penyimpanan serta mengurangi risiko menyimpan berkas sensitif terlalu lama di server publik setelah PSB ditutup:

1. **Prasyarat Wajib Sebelum Menghapus Salinan Cloud:**
   - Salinan cloud berkas **hanya boleh dihapus** untuk entri `santriBerkas` yang sudah berstatus `tersimpan`, memiliki payload `Blob` lokal non-kosong, dan memiliki checksum `sha256` 64-heksadesimal yang valid.
   - Pastikan seluruh pendaftar sudah ditarik ke Rekap PSB, diterima ke Buku Induk Santri (jika lulus), serta dicadangkan lewat **Ekspor Excel**, **Arsip ZIP Berkas** (atau ZIP cadangan terenkripsi di `Pengaturan > Backup`), dan dikunci di **Arsip & Dokumen PSB**.
2. **Perilaku Penghapusan Berkas per Provider (Melalui `Hapus Salinan Cloud` di Rekap PSB):**
   - **GAS + Google Drive (`gas`):** Mengirim `POST action=deleteFile` disertai `ADMIN_KEY`; memindahkan file di dalam folder tujuan PSB ke **Trash Google Drive** (`file.setTrashed(true)`).
   - **Firebase Storage (`firebase`):** Memanggil `deleteObject` pada Storage SDK sesuai aturan `storage.rules` (`allow delete: if isTenantMember(tenantId)`). Penghapusan bersifat permanen di bucket Storage.
   - **Cloudflare D1+R2 (`cloudflare_d1`) & R2 Only (`cloudflare_r2`):** Mengirim `POST ?action=deleteFile` memakai `X-Admin-Key: ADMIN_KEY` (dengan *origin pinning*); menghapus permanen objek berkas di R2 Bucket.
   - **Supabase Storage (`supabase`):** Mengirim `DELETE /storage/v1/object/<bucket>/<path>` memakai `apikey` + JWT Admin Supabase; menghapus permanen objek di bucket privat `psb-berkas`.
3. **Pelestarian Salinan Lokal & Pembersihan Baris Teks di Cloud:**
   - Menghapus salinan cloud hanya menandai `cloudDeletedAt` pada metadata lokal dan **tidak menghapus** berkas offline di tabel `santriBerkas` (pratinjau tetap terbuka dari cache lokal). Setiap penghapusan dicatat di `auditLogs`.
   - Setelah seluruh berkas aman di perangkat/ZIP, jika panitia juga ingin membersihkan baris teks pendaftar dari cloud setelah PSB ditutup:
     - **GAS:** Arsipkan/kosongkan baris pendaftar di Google Sheet (sisakan baris header) dan kosongkan Google Drive Trash bila perlu.
     - **Cloudflare D1 / R2:** Jalankan `DELETE FROM psb_submissions WHERE tahun_ajaran = '...';` di D1 Console atau hapus folder `submissions/<tahun>/` di R2 Dashboard.
     - **Supabase:** Jalankan `DELETE FROM public.psb_submissions WHERE tahun_ajaran = '...';` di SQL Editor (atau hapus lewat panel Table Editor setelah login Admin).

## Penerimaan Santri, Penjagaan Duplikat & Migrasi `santriBerkas`

1. **Penjagaan Duplikat `status_nama`:**
   - Pencocokan otomatis *duplikat persis* dilakukan berdasarkan ID, NIK, NISN, atau Nama Lengkap + Tanggal Lahir yang keduanya terisi cocok.
   - Jika nama sama persis tetapi salah satu atau kedua tanggal lahir kosong (`status_nama`), sistem **tidak menautkan otomatis** agar nama umum tidak tertaut keliru ke santri lain—panitia akan dimintai konfirmasi manual terlebih dahulu.
2. **Pemindahan `santriBerkas` saat Duplikat Persis Ditautkan:**
   - Apabila panitia menautkan pendaftar ke santri yang sudah ada, seluruh entri `santriBerkas` yang terhubung dengan `pendaftarId` tersebut ikut diperbarui agar merujuk ke `santriId` tujuan (dan lampiran yang belum terunduh tetap bisa ditarik dari Tab **Berkas** santri).


