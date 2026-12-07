# Sinkronisasi Real-Time Supabase (PostgreSQL + RLS + Realtime WebSocket)

Dokumen ini menjelaskan arsitektur, batas resmi platform Supabase, model keamanan Row Level Security (RLS), urutan sekuens `server_seq` anti-loncatan commit, serta daftar uji manual untuk fitur Sinkronisasi Multi-Admin Supabase di eSantri Web.

---

## 1. Arsitektur Ringkas

Supabase berjalan menggunakan mesin **Record-Store bersama** (`services/recordStoreSync.ts`) tanpa mengubah logika inti mesin sinkronisasi. Komponen khusus Fase S meliputi:

1. **Skema SQL Idempoten (`services/syncSupabaseScripts.ts`)** — `SYNC_SUPABASE_SQL_SETUP` (`CURRENT_SYNC_SUPABASE_SCHEMA_VERSION = 1`):
   - **4 Tabel Tetap**:
     - `public.esantri_tenant_seq` (`tenant_id PK`, `next_seq`) — generator sekuens per-tenant terkunci baris (`SELECT ... FOR UPDATE`).
     - `public.esantri_records` (`(tenant_id, table_name, record_id) PK`, `server_seq`, `deleted`, `last_modified`, `updated_by`, `payload JSONB`, `updated_at`).
     - `public.esantri_members` (`(tenant_id, user_id) PK`, `email`, `role`, `label`, `created_at`).
     - `public.esantri_invites` (`invite_id PK`, `tenant_id`, `token_hash UNIQUE`, `role`, `label`, `expires_at`, `used_at`, `used_by`, `created_by`).
   - **Catat Pembaruan Kolom `supabaseTablePrefix`**:
     Sync v1 menggunakan tabel tetap `esantri_*` dengan isolasi kolom `tenant_id`. Field lama `supabaseTablePrefix` ditandai `@deprecated` dan diabaikan pada Sync v1 agar kebijakan RLS, RPC, indeks, dan publikasi Realtime konsisten di semua perangkat.
2. **Klien `@supabase/supabase-js` dengan Header & Secret Guard (`services/supabaseClient.ts`)**:
   - Memakai SDK resmi `@supabase/supabase-js` (`createClient`, `auth.signInWithPassword`, `auth.signUp`, `auth.refreshSession`, `rpc`) serta PKCE (S256) untuk opsi Google OAuth.
   - Menolak `sb_secret_...` dan JWT ber-klaim `"role": "service_role"` secara keras di browser, serta membungkus `fetch` agar key modern `sb_publishable_...` hanya terkirim di header `apikey` (tidak pernah sebagai `Authorization: Bearer`).
   - Sesi login Supabase (`accessToken`, `refreshToken`) disimpan terpisah pada `localStorage['esantri_sync_supabase_session_v1']`, **di luar `db.settings`** sehingga tidak pernah terbawa di cadangan polos, log audit, maupun payload sinkronisasi.
3. **Adapter Record-Store & Realtime (`services/syncProviders/supabaseAdapter.ts`)**:
   - `SupabaseRecordStoreAdapter` mengeksekusi RPC PostgreSQL lewat `sdk.rpc(...)` dan membuka kanal **Realtime `postgres_changes`** lewat `@supabase/supabase-js` (`client.channel(...).on('postgres_changes', ...)`), dengan dukungan injection `fetchFn`/`webSocketFactory` untuk uji deterministik.
   - Event `postgres_changes` untuk `public.esantri_records` memicu `pullRecordStoreChanges` segera, sementara polling cadangan (5 detik aktif / 45 detik tersembunyi) menjamin konvergensi meski WebSocket terputus atau melewati payload besar.

---

## 2. Mengapa `esantri_tenant_seq` (`FOR UPDATE`), Bukan `BIGSERIAL`?

Pada PostgreSQL, `BIGSERIAL` / `SEQUENCE` naik di luar transaksi. Bila Transaksi A mendapat `seq = 10` lalu baru commit setelah Transaksi B (`seq = 11`) selesai lebih dulu:
- Klien yang melakukan pull antara dua commit akan melihat `seq = 11`, memajukan kursor lokalnya ke `11`, dan **melewatkan** `seq = 10` selamanya.

Dengan tabel `public.esantri_tenant_seq` dan `SELECT next_seq ... FOR UPDATE` di dalam RPC `sync_upsert_batch`, alokasi nomor urut **terseri per tenant dan baru terlihat setelah commit sesuai urutan sekuens**, sehingga kursor inkremental `afterSeq` tidak pernah melewati mutasi yang tertinggal commit-nya.

---

## 3. Batas Layanan Resmi & Angka Konservatif Klien

> Catatan verifikasi: Lingkungan build offline tidak melakukan pengambilan halaman web langsung; parameter konservatif di klien dapat dikonfigurasi lewat opsi `SupabaseRecordStoreAdapter`. Sumber dokumentasi resmi Supabase yang dijadikan rujukan arsitektur:
> - Supabase Pricing & Free Plan: https://supabase.com/pricing (Free: 500 MB database, 5 GB egress, 50.000 MAU, 200 koneksi Realtime bersamaan, 2 juta pesan Realtime/bulan)
> - Supabase Realtime Limits: https://supabase.com/docs/guides/realtime/limits (Postgres Changes maksimal payload perubahan 1 MB; kolom >64 byte yang tidak muat dipangkas dari event payload)
> - PostgREST Max Rows Configuration: https://supabase.com/docs/guides/api/rest/configuring-postgrest (default `db-max-rows` = 1.000 baris per respons)

Konfigurasi konservatif di `SupabaseRecordStoreAdapter`:
- `SUPABASE_DEFAULT_MAX_PULL_LIMIT = 150` baris/halaman (< batas default 1.000 baris PostgREST; kursor `nextSeq` selalu maju melampaui baris yang terfilter role).
- `SUPABASE_DEFAULT_MAX_BATCH_RECORDS = 25` rekaman/permintaan push.
- `SUPABASE_DEFAULT_MAX_RECORD_BYTES = 900_000` byte (900 KB) — menjaga setiap record tetap di bawah batas 1 MB Postgres Changes + dijaga juga oleh trigger SQL `esantri_check_payload_size()`.

---

## 4. Keamanan RLS, Peran, Undangan & E2EE

1. **Zero `anon` Access**:
   - Semua 4 tabel mengaktifkan `ROW LEVEL SECURITY` dan `REVOKE ALL ON TABLE ... FROM anon`.
   - Tidak ada kebijakan yang mengizinkan akses hanya bermodal `auth.role() = 'authenticated'`; seluruh policy mensyaratkan keanggotaan aktif pada `public.esantri_members` untuk `tenant_id` tersebut.
2. **Enforce Matriks Peran Canonical 41×4×4**:
   - Matriks peran dari `exportSyncRoleMatrix()` ditanam ke fungsi immutable SQL `public.esantri_role_matrix()` dan ditegakkan oleh `public.esantri_role_can(role, table, op)` di sisi server (`sync_pull_changes` dan `sync_upsert_batch`).
3. **Undangan Pairing v2 Sekali Pakai (≤24 Jam)**:
   - Pemilik/Admin memanggil `sync_create_invite` -> token mentah tidak pernah disimpan di DB (hanya SHA-256 `token_hash`), wajib `<= 24 jam`, dan `sync_accept_invite` menukarnya secara atomik (`WHERE used_at IS NULL AND expires_at > NOW()`).
   - Kode Pairing v2 dienkripsi PBKDF2-SHA256 + AES-256-GCM dan **hanya** membawa `{ p: 'supabase', u, k (public key), t, i (invite token), r, l }` — tidak pernah membawa token sesi admin maupun secret key.
4. **E2EE Opaque Envelope**:
   - Jika E2EE modul Sync aktif, payload tiap rekaman disimpan sebagai amplop buram (`v/ct/iv/...`) di `payload JSONB`, sehingga server Supabase hanya melihat metadata `(tenant_id, table_name, record_id, server_seq, deleted, last_modified)`.

---

## 5. Daftar Uji Manual (`CHECKLIST UJI MANUAL`)

Lakukan uji berikut pada project Supabase uji sebelum dipakai produksi:

1. **Setup Skema & Versi Skema**:
   - [ ] Buka *Supabase Dashboard > SQL Editor*, tempel hasil tombol **1. Salin Skema SQL Supabase**, klik **Run**, pastikan sukses tanpa error.
   - [ ] Di eSantri **Pengaturan > Cloud > Mode Real-Time > Supabase**, isi Project URL & Publishable/Anon Key, klik **2. Uji Koneksi & Versi Skema** -> tampil status **Skema SQL v1 terhubung**.
   - [ ] Coba tempel kunci `sb_secret_...` atau `service_role` pada input key -> harus langsung ditolak dengan banner merah.
2. **Inisialisasi Pemilik (Owner) & Login Supabase**:
   - [ ] Daftar/masuk akun Supabase Owner (Email/Password atau Google OAuth PKCE).
   - [ ] Klik **Inisialisasi Tenant Sebagai Pemilik (Owner)** -> peran terbaca `OWNER`.
   - [ ] Klik **Unggah Semua ke Supabase** di *Pusat Sinkronisasi Cloud* -> data santri & keuangan masuk ke `esantri_records`.
3. **Pairing Staf/Viewer (2 Browser / Mode Samaran)**:
   - [ ] Di browser Owner, pilih role `staff`, buat **Kode Pairing (≤24j)** + passphrase.
   - [ ] Di browser kedua (Staf), buka *Pengaturan > Cloud*, tempel kode pairing + passphrase -> sistem meminta login akun Supabase Staf sendiri, lalu setelah login klik **Hubungkan** ulang -> bergabung sebagai `STAFF` dan menarik data sesuai izin tabel `staff` (tanpa tabel sensitif yang dilarang seperti `users`).
   - [ ] Coba pakai ulang kode pairing yang sama pada akun ketiga -> harus gagal (`Undangan tidak ditemukan, kedaluwarsa, atau sudah terpakai`).
4. **Sinkronisasi Real-Time WebSocket & Antrean Offline**:
   - [ ] Saat kedua browser online di tab aktif, tambah/ubah data santri atau tagihan di Owner -> browser Staf menerima update dalam hitungan detik (cursor `serverSeq` naik di Control Center).
   - [ ] Matikan koneksi jaringan di browser Staf, buat perubahan pembayaran, lalu nyalakan jaringan kembali -> antrean offline (`pendingChanges`) otomatis terkirim dan konvergen di kedua browser.
5. **Login Perangkat Baru (D5) & Pencabutan Akses (Revoke)**:
   - [ ] Aktifkan *Mode Multi-User*, muat ulang browser Staf, lalu masuk dari layar login memakai **Masuk dengan Email/Google Supabase** -> masuk sebagai role `staff` (atau `viewer` read-only) tanpa mengunduh tabel `users` lokal.
   - [ ] Di browser Owner, buka tabel anggota di panel Supabase lalu klik **Cabut** untuk akun Staf -> di browser Staf: banner peringatan merah muncul (`401 Unauthorized`), sinkronisasi berhenti, dan sesi login Staf ditolak saat reload/masuk ulang.
6. **E2EE & Karantina Plaintext**:
   - [ ] Aktifkan E2EE modul Sync di Owner, dorong perubahan baru, verifikasi isi kolom `payload` di Table Editor Supabase berwujud terenkripsi (`ct`/`iv`, bukan plaintext nama/nominal santri).
   - [ ] Simulasikan baris plaintext di server -> browser E2EE aktif menaruhnya ke karantina tanpa menimpa data lokal hingga admin menekan **Terima & enkripsi ulang** di *Pusat Sinkronisasi Cloud*.
