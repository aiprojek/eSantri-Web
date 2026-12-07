# Panduan Sinkronisasi Real-Time Cloudflare D1 + Workers (Fase D)

Dokumen ini menjelaskan arsitektur, keamanan dua-kunci, batas kuota resmi Cloudflare D1 & Workers Free, cara pasang manual (salin-tempel SQL & skrip Worker), serta **Checklist Uji Manual** untuk memverifikasi perilaku pada layanan Cloudflare sungguhan.

Referensi kode terkait:
- Skema SQL & Skrip Worker D1: `services/syncD1WorkerScripts.ts` (re-export melalui `services/syncCloudflareWorkerScripts.ts`)
- Adapter Klien D1 (`RecordStoreAdapter`): `services/syncProviders/d1Adapter.ts`
- Mesin Record-Store Bersama: `services/recordStoreSync.ts`
- Matriks Role Tunggal: `services/firebaseRolePolicy.ts` (`exportSyncRoleMatrix`)
- Pengaturan & Panel D1: `components/settings/cloud/CloudflareD1Panel.tsx`, `components/settings/tabs/TabCloud.tsx`
- Pusat Kontrol D1: `components/AdminSyncDashboard.tsx`

---

## 1. Arsitektur Singkat

1. **Penyimpanan Server (`records`, `tenant_seq`, `members`):**
   - Setiap dokumen dari 41 tabel lokal disimpan sebagai satu baris di `records` dengan kunci komposit `(tenant_id, tbl, rec_id)` serta nomor urut global monotonik `server_seq` per `tenant_id`.
   - Penghapusan selalu berupa *soft-delete* (`deleted = 1`) sehingga perangkat yang sempat offline menerima tombstone saat menarik perubahan berikutnya.
2. **Mesin Klien Bersama (`services/recordStoreSync.ts`):**
   - Memasang Dexie hooks (`creating`, `updating`, `deleting`) pada 41 tabel tersinkronkan, menampung mutasi offline di `localStorage` (`esantri_rs_pending_v1`), dan menyimpan posisi tarikan terakhir di `esantri_rs_cursor_v1:cloudflare_d1:<tenantId>`.
   - Polling adaptif: setiap **5 detik** saat tab aktif, melambat menjadi **45 detik** saat tab tersembunyi, berhenti sementara saat `offline`, serta langsung berjalan ketika event `online`, tab kembali `visible`, atau perangkat E2EE dibuka.
   - Setelah sinkronisasi pada tabel saldo (`saldoSantri`, `transaksiSaldo`) atau stok (`produkKoperasi`, `riwayatStok`), rekonsiliasi buku besar (`autoReconcilePostSyncLedger`) berjalan otomatis.

---

## 2. Batas & Kuota Resmi Cloudflare (Terverifikasi)

Angka berikut mengacu pada dokumentasi resmi Cloudflare:
- **Cloudflare D1** (`https://developers.cloudflare.com/d1/platform/limits/`):
  - Ukuran maksimum 1 string / BLOB / 1 baris: **2.000.000 bytes (2 MB)**.
    *Mitigasi:* `D1RecordStoreAdapter` dan Worker membatasi satu amplop record maksimal `1.500.000 bytes` (`1,5 MB` dapat dikonfigurasi lewat `MAX_RECORD_BYTES`).
  - Jumlah parameter binding maksimum per query SQL: **100** (berlaku untuk setiap statement di dalam `db.batch()`, sedangkan seluruh `db.batch()` dihitung sebagai 1 query Worker).
    *Mitigasi:* Pre-read dan verifikasi pasca-batch Worker memecah klausa `IN (...)` menjadi potongan maksimal `80` ID (`80 + 2 = 82` parameter `< 100`).
  - Panjang maksimum 1 statement SQL: **100.000 bytes**.
  - Kuota Free Plan D1: penyimpanan **5 GB**, baca **5 juta baris/hari**, tulis **100 ribu baris/hari**.
- **Cloudflare Workers Free Plan** (`https://developers.cloudflare.com/workers/platform/limits/`):
  - Waktu CPU maksimum per permintaan HTTP: **10 ms** (memori isolate **128 MB**; ukuran body maksimum **100 MB**).
  - *Mitigasi:* Klien mendorong batch kecil bawaan `batchSize = 25` (batas Worker bawaan `MAX_BATCH_RECORDS = 50`) dan menarik halaman inkremental `limit = 150` (`MAX_PULL_LIMIT = 200`). Kriptografi E2EE tetap berjalan sepenuhnya di browser klien.

---

## 3. Model Keamanan Dua Kunci & Matriks Peran

### 3.1 `OWNER_KEY` vs Kunci Anggota (`members`)
- **`OWNER_KEY` (Worker Secret):** Disetel di Cloudflare Dashboard (**Settings > Variables and Secrets**). Diisi **hanya** pada perangkat Pemilik/Admin Pusat. Digunakan untuk membaca & menyinkronkan seluruh tabel serta mengakses endpoint manajemen anggota (`GET /members`, `POST /members`, `POST /members/role`, `POST /members/revoke`).
  - **JANGAN PERNAH** membagikan `OWNER_KEY` atau memasukkannya ke dalam Kode Pairing.
- **Kunci Anggota (`esd1_...`, header `X-Member-Key`):** Dibuat oleh Pemilik dari panel D1 dengan role `admin`, `staff`, atau `viewer`.
  - Worker hanya menyimpan **hash SHA-256** (`key_hash`) di tabel `members` (tidak menyimpan kunci mentah).
  - Pencabutan (`POST /members/revoke`) mengisi `revoked_at`, dan mulai permintaan berikutnya Worker langsung membalas `401 UNAUTHORIZED` seragam.
  - Kode Pairing v2 (`ESANTRI-CLOUD2-...`) untuk `cloudflare_d1` **hanya** membungkus `d1WorkerUrl`, `d1MemberKey`, `d1TenantId`, dan metadata tampilan role/label — tidak pernah membawa `d1OwnerKey`.

### 3.2 Fail-Closed & Penegakan Role Server-Side
- Jika binding `DB` tidak terpasang atau `OWNER_KEY` belum disetel/terlalu pendek (`< 16` karakter), Worker gagal tertutup (`500 DB_NOT_BOUND` atau `500 MISCONFIGURED_WORKER`).
- Kunci yang kosong, salah, atau sudah dicabut selalu menerima respons seragam `401 UNAUTHORIZED`.
- Worker menyematkan `ROLE_MATRIX` identik dari `exportSyncRoleMatrix()` (`services/firebaseRolePolicy.ts`):
  - Tabel tidak terdaftar -> `permission_denied`.
  - `viewer` -> semua tulis ditolak (`permission_denied`).
  - `staff` -> hanya baca pada `settings`, `chartOfAccounts`, `suppliers`; append-only pada `auditLogs` (`create` diizinkan, `update`/`delete` ditolak); `keuanganKoperasi` boleh `create`+`update` tanpa `delete`; akses baca/tulis pada `users` dan `payrollRecords` diblokir total.
  - Endpoint `/changes` selalu memajukan `nextCursor` hingga `server_seq` baris terakhir yang dipindai **sebelum** penyaringan peran agar perangkat `staff`/`viewer` tidak pernah macet saat ada baris `users` atau `auditLogs`.

### 3.3 E2EE & Sanitasi Kunci Lokal
- Bila **E2EE modul Sync** aktif, setiap amplop record dibungkus AES-256-GCM oleh `services/syncRecordEnvelope.ts` (context `rs-<table>`). Server D1 hanya melihat `table`, `id`, `serverSeq`, `lastModified`, `deleted`, dan blob ciphertext.
- Perangkat dengan vault terkunci (`E2EE_LOCKED`) menolak tarik maupun dorong data tanpa memajukan kursor maupun menghapus antrean.
- Baris plaintext dari cloud saat E2EE aktif dikarantina di memori UI (`AdminSyncDashboard.tsx`) dan dapat diselesaikan secara sadar melalui tombol **Terima & enkripsi ulang**.
- `d1OwnerKey`, `d1MemberKey`, dan `d1ApiToken` dibuang dari sinkronisasi eksternal & backup JSON polos serta disamarkan pada `auditLogs` oleh `utils/secretSanitizer.ts`.

---

## 4. Langkah Pemasangan Manual (Cloudflare Dashboard)

1. Buat database D1 baru di Cloudflare Dashboard (misal `esantri-sync-db`).
2. Di tab **Console** database D1 tersebut, salin dan eksekusi isi **Salin Skema SQL D1** (`SYNC_D1_SQL_SCHEMA`) dari menu **Pengaturan > Sync Cloud > Cloudflare D1**.
3. Buat Worker baru, tempel isi **Salin Skrip Worker D1** (`SYNC_D1_WORKER_SCRIPT`), lalu klik **Deploy**.
4. Pada pengaturan Worker:
   - **Bindings:** tambahkan D1 database dengan variable name persis `DB`. *(Opsional)* Tambahkan Rate Limiting binding bernama `RATE_LIMITER`.
   - **Variables and Secrets:** tambahkan **Secret** bernama `OWNER_KEY` berisi string acak panjang (>= 32 karakter).
5. Salin URL `*.workers.dev` ke kolom **Cloudflare Worker API URL** di perangkat Pemilik, isi **Owner Key**, klik **Uji Koneksi & Versi**, lalu simpan pengaturan.
6. Buat Kunci Anggota dari bagian **Manajemen Anggota & Kunci Perangkat**, lalu bagikan ke perangkat staf lewat **Kode Pairing v2**.

---

## 5. Penanganan Masalah Umum (Troubleshooting)

- **Banner kuning "Skrip Worker D1 Anda versi lama":** `CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION` di aplikasi lebih tinggi dari `/version` Worker. Salin ulang skrip terbaru dari panel D1 lalu deploy ulang di Cloudflare.
- **401 Unauthorized / Banner merah "Akses Anggota Dicabut":** Periksa apakah `OWNER_KEY` cocok atau apakah Member Key telah dicabut oleh Pemilik. Sinkronisasi push otomatis dihentikan hingga kunci valid baru dimasukkan.
- **E2EE_LOCKED saat sync:** Klik **Buka Kunci E2EE** pada banner kuning di atas aplikasi dan masukkan Master Password E2EE yang sesuai.
- **Error 429 RATE_LIMITED / CPU exceeded:** Pastikan ukuran batch default (`25`) tidak dinaikkan melebihi kapasitas Workers Free bila banyak dokumen berukuran besar (seperti `digitalAssets`).

---

## 6. CHECKLIST UJI MANUAL (Di Layanan Cloudflare Sungguhan)

Karena lingkungan pengujian otomatis memakai SQLite lokal (`node:sqlite`), jalankan checklist berikut setelah Anda men-deploy SQL dan Worker ke Cloudflare:

- [ ] **Uji Koneksi & Versi:** Di perangkat Pemilik, tekan **Uji Koneksi & Versi** dan pastikan muncul versi `v1` dengan peran `OWNER` tanpa error `DB_NOT_BOUND` / `MISCONFIGURED_WORKER`.
- [ ] **Uji Batas CPU Paket Gratis Workers (>= 1.000 Santri):** Masukkan/impor >= 1.000 data santri di perangkat Pemilik, klik **Unggah Semua ke D1** di Pusat Sinkronisasi Cloud, lalu pantau di **Cloudflare Dashboard > Workers > Logs / Metrics** bahwa seluruh permintaan `/batch` (`batchSize=25`) selesai sukses (HTTP 200) tanpa melebihi batas CPU 10 ms Workers Free.
- [ ] **Uji Tarik Awal Perangkat Baru (>= 1.000 Santri):** Pasangkan perangkat ke-2 via **Kode Pairing v2** (role `staff`) dan verifikasi tarikan awal paginated (`limit=150`) mengambil seluruh data santri tanpa timeout, sementara tabel `users` dan `auditLogs` tidak bocor ke perangkat `staff`.
- [ ] **Uji Konvergensi Real-Time 2 Perangkat:** Di tab browser yang terbuka berdampingan (Perangkat A = Owner, Perangkat B = Staff), ubah data tagihan/pembayaran di A lalu amati apakah perubahan muncul di B dalam ~5 detik (tanpa reload halaman). Ulangi dari B ke A.
- [ ] **Uji Offline Queue & Tombstone:** Matikan koneksi internet di perangkat B, tambahkan 2 transaksi & hapus 1 catatan (soft delete), lalu aktifkan koneksi kembali dan pastikan antrean ter-flush dan status terhapus ikut muncul di perangkat A.
- [ ] **Uji Penegakan Role, Login Perangkat Baru, & Pencabutan Kunci:**
  - Aktifkan `multiUserMode` di perangkat Pemilik lalu sinkronkan ke D1. Pada perangkat ke-2 (`staff`) yang tabel `users` lokalnya kosong, buka layar Login, klik **Masuk dengan Kunci Perangkat D1**, dan pastikan berhasil masuk dengan hak akses sesuai role D1.
  - Pasangkan perangkat C dengan role `viewer` -> pastikan setiap percobaan edit/hapus memunculkan penolakan **Mode Hanya Baca (Viewer)** dan tidak masuk ke D1.
  - Di perangkat Pemilik, klik **Cabut** untuk kunci perangkat B -> pastikan dalam ~5 detik perangkat B menampilkan banner merah **Akses Anggota Cloudflare D1 Dicabut (401)**, keluar otomatis dari sesi login berbasis kunci D1 (`remote_role`), dan tidak dapat masuk kembali dengan kunci tersebut.
- [ ] **Uji E2EE Terkunci, Terbuka, & Karantina:** Aktifkan E2EE modul Sync di kedua perangkat dengan Master Password sama, periksa tabel `records` di D1 Console (kolom `data` hanya berisi JSON `{"__e2ee":1,...}`), kunci vault di perangkat B lalu pastikan kursor tidak maju saat offline/locked, kemudian buka kunci lagi dan pastikan data terdekripsi sempurna.
