# Kontrak Penyedia Sinkronisasi eSantri-Web (Fase 0 – Fase T)

Dokumen ini merupakan acuan terpadu untuk antarmuka standar, jaminan keamanan E2EE, aturan tombstone, pembagian peran, daftar tabel, kontrol konkurensi, panel status seragam, perpindahan penyedia aman, benchmark skala sintetis, serta batas kuota layanan bagi **seluruh 6 penyedia sinkronisasi aktif** `eSantri-Web`.

Referensi sumber kode utama:
- Registry kemampuan penyedia: `services/syncProviderRegistry.ts`
- Kontrak antarmuka & galat: `services/syncProviders/types.ts`
- Adapter Hub & Spoke aktif: `services/syncProviders/dropboxAdapter.ts`, `services/syncProviders/webdavAdapter.ts`, `services/syncProviders/r2WorkerAdapter.ts` *(panduan detail: `docs/sync-cloudflare-r2.md`)*
- Adapter & Mesin Record-Store aktif: `services/recordStoreSync.ts`, `services/syncProviders/d1Adapter.ts`, `services/syncProviders/supabaseAdapter.ts` *(panduan detail: `docs/sync-cloudflare-d1.md`, `docs/sync-supabase.md`)*
- Runtime Firebase Real-Time: `services/firebaseRealtimeRuntime.ts`, `services/firebasePairingRuntime.ts`
- Skrip Worker & SQL: `services/syncCloudflareWorkerScripts.ts`, `services/syncD1WorkerScripts.ts`, `services/syncSupabaseScripts.ts`
- Pembungkus amplop & utilitas domain bersama: `services/syncRecordEnvelope.ts`, `services/syncRecordDomainUtils.ts`
- Matriks izin peran: `services/firebaseRolePolicy.ts`
- Orkestrator Hub & Spoke: `services/syncService.ts`
- Panel status seragam & penjaga pindah penyedia: `components/sync/UnifiedSyncStatusPanel.tsx`, `services/syncProviderSwitchGuard.ts`

---

## 1. Dua Model Sinkronisasi & Kontrak Adapter

### 1.1 `FileStoreAdapter` (Model Hub & Spoke)
Dipakai oleh penyedia penyimpanan file objek/berkas (`dropbox`, `webdav`, dan `cloudflare_r2` via Worker R2 privat).

```ts
export interface FileStoreAdapter {
  readonly providerId: string;
  putFile(path: string, bytes: Uint8Array, options: FilePutOptions): Promise<FilePutResult>;
  getFile(path: string): Promise<FileGetResult | null>;
  listFiles(folder: string): Promise<FileListEntry[]>;
  deleteFile(path: string): Promise<void>;
  deleteMany?(paths: string[]): Promise<void>;
  exists(path: string): Promise<boolean>;
  getStorageStats?(): Promise<FileStorageStats | null>;
}
```

**Tata letak berkas Hub & Spoke:**
- `/eSantri_Cloud/master_data.json` — snapshot master seluruh tabel tersinkronkan (terkompresi GZIP, dibungkus amplop `sym_aes` bila E2EE modul Sync aktif).
- `/eSantri_Cloud/master_config.json` — konfigurasi akun & pengaturan pondok tersanitasi (`sanitizeSettingsForExternalSync` & `sanitizeUserForExternalSync`).
- `/eSantri_Cloud/inbox_staff/<timestamp>_<username>.json` — berkas perubahan staf sebelum digabung admin.

**Optimistic Concurrency Control (`publishMasterData`):**
- Bila `FilePutOptions.ifMatch` diisi (berisi `etag` atau Dropbox `rev` dari `masterVersionTag`), backend harus menolak penimpaan jika versi remote sudah berubah dengan melempar `MasterVersionConflictError` (`code: 'MASTER_VERSION_CONFLICT'`).
- Jika adapter/server tidak mengembalikan `etag` (mis. beberapa server WebDAV), `publishMasterData` memeriksa `master_data.json` remote terhadap `masterVersionTimestamp` lokal sebelum menulis; jika `remote.timestamp > local.masterVersionTimestamp`, lempar `MasterVersionConflictError`.

### 1.2 `RecordStoreAdapter` & Mesin `recordStoreSync.ts` (Model Real-Time / Database)
Kontrak untuk penyedia sinkronisasi berbasis baris/record terurut (**aktif pada `cloudflare_d1` sejak Fase D**; siap dipakai ulang oleh `supabase` di Fase S). Catatan: `firebase` tetap memakai runtime realtime khususnya (`services/firebaseRealtimeRuntime.ts`).

```ts
export interface SyncRecordEnvelope {
  id: string | number;
  table: string;
  data: Record<string, any> | string;
  serverSeq: number;
  lastModified: number;
  deleted: boolean;
}

export interface RecordStoreAdapter {
  readonly providerId: string;
  pullChanges(sinceCursor: string | number | null, limit: number): Promise<RecordPullResult>;
  pushBatch(records: Omit<SyncRecordEnvelope, 'serverSeq'>[]): Promise<RecordPushItemResult[]>;
  subscribe?(
    onChanges: (event: {
      records: SyncRecordEnvelope[];
      cursor: string | number | null;
      serverTime: number;
    }) => void,
    onError?: (error: Error) => void
  ): () => void;
}
```

**Semantik Mesin Bersama (`services/recordStoreSync.ts`):**
- **Kursor Monotonik Persisten (`esantri_rs_cursor_v1:<provider>:<tenant>`):** Hanya maju setelah seluruh item halaman berhasil didekripsi/diproses. Jika perangkat terkunci (`E2EE_LOCKED`), kursor **tidak pernah** dimajukan melewati halaman tersebut.
- **Antrean Offline Tahan Banting (`esantri_rs_pending_v1`):** Mutasi lokal (`creating`, `updating`, `deleting`) pada 41 tabel yang diizinkan oleh peran langsung direkam ke `localStorage`, dipadukan (coalesce) per `table:id`, lalu di-flush dalam batch kecil (`batchSize=25` bawaan).
- **Polling Adaptif:** Tab aktif `5.000 ms`, tab tersembunyi `45.000 ms`, berhenti sementara saat `offline`, serta memicu siklus segera saat event `online`, tab kembali `visible`, atau vault E2EE dibuka (`E2EE_CHANGED_EVENT`).
- **Resolusi Konflik (LWW):** Server dan klien membandingkan `lastModified` (dan *tie-breaker* kanonis ketika `lastModified` sama persis), digabung dengan `mergeInventarisSubArrays` khusus untuk sub-array `inventaris`, serta rekonsiliasi saldo/stok otomatis (`autoReconcilePostSyncLedger`).
- **Role Guard & Notice:** Role `viewer` diblokir lokal (`VIEWER_READ_ONLY` + `notifyFirebaseWriteBlocked`); tabel read-only bagi `staff` tidak masuk antrean tulis dan memunculkan notice non-fatal di `FirebaseRoleBanner`.

---

## 2. Aturan Tombstone & Masa Tenggang 30 Hari

1. **Penghapusan Wajib Soft Delete (Tombstone):**
   Setiap penghapusan record pada tabel yang disinkronkan **TIDAK boleh** menggunakan `.delete()` langsung pada alur aplikasi. Record harus disimpan kembali dengan:
   ```ts
   { ...record, deleted: true, lastModified: Date.now() }
   ```
   Semua query pembacaan UI/service wajib menyaring `!row.deleted`.
2. **Pembaruan Wajib Mengisi `lastModified`:**
   Setiap `.update()`/`.put()` pada tabel tersinkronkan wajib memperbarui `lastModified: Date.now()` agar terdeteksi oleh sinkronisasi inkremental dan menang/kalah dengan adil di LWW.
   *Pengecualian disengaja:* `db.users.update(..., { lastLogin })` pada `components/Login.tsx` tidak menaikkan `lastModified` agar login offline rutin tidak memicu antrean unggah/konflik antar perangkat.
3. **Masa Tenggang Purging (`healthCheckService.ts`):**
   Pembersihan permanen tombstone di Pengaturan > Cek Kesehatan DB (`TOMBSTONE_GRACE_MS = 30 hari`) **hanya** menghapus record dengan `deleted === true && lastModified > 0 && lastModified < Date.now() - 30 hari`. Tombstone berumur `< 30 hari` dilindungi agar perangkat yang lama offline tetap menerima status penghapusan.

---

## 3. Matriks Peran (RBAC)

Mengacu langsung pada `services/firebaseRolePolicy.ts` (`FIREBASE_SYNC_TABLES` & `getRolePermissionsForTable`):

| Peran | Akses Baca (`read`) | Akses Tulis (`create` / `update` / `delete`) |
| --- | --- | --- |
| `owner` | Seluruh 41 tabel | Penuh pada seluruh 41 tabel |
| `admin` | Seluruh 41 tabel | Penuh pada 40 tabel; `auditLogs` bersifat append-only (`create: true, update: false, delete: false`) |
| `staff` | 37 tabel (`settings`, `chartOfAccounts`, `suppliers` read-only) | Penuh pada 34 tabel operasional harian (`STAFF_FULL_OPERATIONAL_TABLES`); `create+update` tanpa `delete` pada `keuanganKoperasi`; `auditLogs` hanya `create`; diblokir total dari `users`, `payrollRecords`, serta baca `auditLogs` |
| `viewer` | 39 tabel (diblokir dari `users` & `auditLogs`) | Tidak ada (`false` untuk seluruh operasi tulis) |

---

## 4. Kontrak Amplop Zero-Knowledge E2EE

Saat **E2EE modul Sync aktif**:
1. **Hub & Spoke (`services/syncService.ts`):**
   - Seluruh bundel JSON dikompresi GZIP lalu dienkripsi AES-256-GCM (`encryptBytesSym`, context `sync-bundle`, format `gzip_b64`).
   - Penyedia penyimpanan hanya melihat byte JSON amplop `__e2ee: 1, mode: 'sym_aes'` (dan metadata publik `e2eeConfig` pada master/config untuk menuntun pembukaan kunci di perangkat baru).
2. **Per Record (`services/syncRecordEnvelope.ts`):**
   - Digunakan bersama oleh `firebaseRealtimeRuntime.ts` dan adaptor `RecordStoreAdapter` mendatang.
   - Server/database remote **hanya** boleh melihat metadata routing/urutan: `id` (atau `santriId` pada `saldoSantri`), `table`, `serverSeq` (khusus `RecordStoreAdapter`), `lastModified`, dan `deleted`.
   - Seluruh atribut bisnis disimpan di dalam amplop terenkripsi `sym_aes` (`wrapSyncRecordWithE2ee` / `unwrapSyncRecordEnvelope`).
3. **Fail-Closed:**
   - Perangkat dengan vault E2EE terkunci (`isDeviceUnlockedForConfig === false`) wajib menolak sinkronisasi (`E2EE_LOCKED`).
   - Data plaintext yang datang saat E2EE aktif wajib ditolak/dikarantina (`E2EE_PLAINTEXT_REJECTED`) tanpa menimpa data lokal atau menghapus bukti sumber secara diam-diam.

---

## 5. Daftar Tabel Disinkronkan vs Dikecualikan

Sumber kebenaran kode: `HUB_SPOKE_MASTER_TABLES` & `HUB_SPOKE_STAFF_TABLES` (`services/syncService.ts`), `FIREBASE_SYNC_TABLES` (`services/firebaseRolePolicy.ts`), serta daftar tabel `db.ts`.

### 5.1 Tabel Disinkronkan (41 Tabel)
1. `santri`
2. `tagihan`
3. `pembayaran`
4. `saldoSantri`
5. `transaksiSaldo`
6. `transaksiKas`
7. `chartOfAccounts`
8. `payrollRecords`
9. `produkKoperasi`
10. `transaksiKoperasi`
11. `riwayatStok`
12. `keuanganKoperasi`
13. `suratTemplates`
14. `arsipSurat`
15. `pendaftar`
16. `raporRecords`
17. `absensi`
18. `jurnalMengajar`
19. `tahfizh`
20. `buku`
21. `sirkulasi`
22. `obat`
23. `kesehatanRecords`
24. `bkSessions`
25. `bukuTamu`
26. `inventaris`
27. `calendarEvents`
28. `jadwalPelajaran`
29. `arsipJadwal`
30. `jadwalUjian`
31. `piketSchedules`
32. `users` *(kredensial sensitif/passwordHash disanitasi oleh `sanitizeUserForExternalSync` & digabung hati-hati via `mergeSyncedUserCredentials`)*
33. `auditLogs` *(snapshot rahasia disanitasi melalui `redactSecretsForAudit`)*
34. `pendingOrders`
35. `diskon`
36. `suppliers`
37. `pembayaranHutang`
38. `warehouses`
39. `stockTransfers`
40. `digitalAssets`
41. `settings` *(rahasia cloudSyncConfig, kunci admin PSB/Portal, & AI API key disanitasi via `sanitizeSettingsForExternalSync` dan dipelihara lokal lewat `mergeSettingsPreservingLocalSecrets`)*

### 5.2 Tabel Lokal yang Dikecualikan (2 Tabel)
- `santriBerkas`: dokumen biner lampiran santri/PSB; tetap lokal / diambil langsung dari penyimpanan berkas khusus agar ukuran payload sinkronisasi tidak meledak (`tests/santriBerkasExclusion.test.ts` menegakkan pengecualian ini).
- `syncHistory`: log lokal riwayat impor/penggabungan file inbox khusus masing-masing perangkat admin.

---

## 6. Keamanan Transport, Pairing, dan Waktu Perangkat

1. **Pairing Kode v2 (`utils/pairingCodeCodec.ts`):**
   - Format `ESANTRI-CLOUD2-<base64url>` terenkripsi PBKDF2-HMAC-SHA256 (`600.000` iterasi) + AES-256-GCM dengan kedaluwarsa bawaan 24 jam.
   - Format lama `ESANTRI-CLOUD-` tetap dibaca sebagai *fallback* dengan `legacyWarning` agar admin/staf menghapus jejak pesan chat.
2. **Pemantauan Selisih Jam (`utils/clockSkewMonitor.ts`):**
   - Header HTTP `Date` dari respons Dropbox/WebDAV (serta `serverTime` adapter nanti) dibandingkan terhadap `Date.now()`.
   - Jika `|clientNow - serverTime| > 2 menit` (`120.000 ms`), banner peringatan muncul di layar Pengaturan Cloud & Dashboard Sinkronisasi Admin.
3. **Sanitasi Rahasia (`utils/secretSanitizer.ts`):**
   - Semua kunci privat/token (`d1OwnerKey`, `d1MemberKey`, `d1ApiToken`, `r2StaffKey`, `r2AdminKey`, `r2AccessKeyId`, `r2SecretAccessKey`, `dropboxToken`, `dropboxRefreshToken`, `dropboxAppSecret`, `webdavPassword`, kunci admin PSB/Portal, AI BYOK) dibuang oleh `sanitizeSettingsForExternalSync`, direduksi oleh `redactSecretsForAudit`, dan dibersihkan pada backup JSON polos via `sanitizeSettingsForPlainBackup`.

---

## 7. Batas & Kuota Resmi Penyedia (Acuan Perancangan Fase R, D, S)

Seluruh angka di bawah diverifikasi dari dokumentasi resmi penyedia saat Fase 0 disusun:

| Penyedia / Layanan | Batas & Kuota Resmi (Terverifikasi) | Implikasi Desain Fase Berikutnya | Sumber Resmi |
| --- | --- | --- | --- |
| **Cloudflare D1** | Ukuran max string / BLOB / 1 baris tabel: **2.000.000 bytes (2 MB)**; max parameter binding per query: **100**; max panjang statement SQL: **100.000 bytes (100 KB)**; pada `db.batch()`, setiap statement tetap tunduk pada batas 100 KB & 100 params, namun seluruh batch dihitung sebagai 1 query terhadap batas per invocation Worker. Kuota Free: 5 GB, 5 juta baca/hari, 100 ribu tulis/hari *(kuota harian Free D1 belum diverifikasi ulang di web pada Fase T)*. | Ukuran batch `pushBatch` di D1 Worker harus memecah query multi-row agar parameter `< 100` (mis. maks 12–15 baris x 6 kolom per INSERT) dan membatasi ukuran satu amplop record `<= 1.5 MB` (margin aman dari 2 MB) dengan ukuran halaman yang dapat dikonfigurasi (`pullLimit = 150`, `batchSize = 25`). | https://developers.cloudflare.com/d1/platform/limits/ |
| **Cloudflare Workers (Free Plan)** | Waktu CPU per request: **10 ms**; Memori per isolate: **128 MB**; Ukuran body request HTTP maks (termasuk Free plan): **100 MB** (`413` jika terlampaui); Kuota Free: **100.000 request/hari**; Maks subrequest per invocation: **50**. | Operasi kompresi/ekstraksi masif tetap di sisi klien. Worker hanya memvalidasi auth, membaca cursor SQLite, dan menjalankan `batch()` terindeks agar CPU di bawah `10 ms`. R2 Worker memakai batas konservatif `MAX_OBJECT_BYTES = 50 MB` dan `MAX_INBOX_OBJECT_BYTES = 15 MB`. | https://developers.cloudflare.com/workers/platform/limits/ |
| **Cloudflare R2** | Ukuran max objek: **5 TiB**; Single-part PUT max: **5 GiB**; Key max: **1.024 bytes**; Metadata max: **8.192 bytes**. Kuota Free bulanan (Standard): **10 GB-month**, **1 juta Class A ops** (write/list), **10 juta Class B ops** (read), **egress $0**. | Paket `master_data.json` tunggal terkompresi GZIP aman dengan single PUT (`< 50 MB` Worker limit). Polling `/list` hanya dijalankan saat admin membuka Pusat Sinkronisasi / menekan Segarkan Inbox. | https://developers.cloudflare.com/r2/buckets/object-lifecycles/ dan https://developers.cloudflare.com/r2/pricing/ |
| **Supabase (Realtime & Database Free Plan)** | Database Free Plan: **500 MB**; Realtime Free Plan: **200** koneksi serentak, **100 pesan/detik**, **100 channel joins/detik**, payload **Broadcast maks 256 KB** (Pro 3.000 KB), payload **Postgres Changes maks 1.024 KB / 1 MB** (field > 64 bytes dipangkas jika baris > 1 MB). PostgREST default `db-max-rows`: **1.000 baris**. *(Project Free dapat di-pause bila tidak aktif; batas hari jeda belum diverifikasi ulang di web pada Fase T)*. | Jangan kirim blob besar lewat Realtime payload (> 1 MB). Batas klien konservatif: `SUPABASE_DEFAULT_MAX_PULL_LIMIT = 150`, `MAX_BATCH_RECORDS = 25`, `MAX_RECORD_BYTES = 900.000` bytes (dijaga juga oleh trigger SQL `esantri_check_payload_size()`). | https://supabase.com/docs/guides/realtime/limits dan https://supabase.com/docs/guides/platform/org-based-billing |
| **Firebase Firestore** | Batas ukuran 1 dokumen Firestore maks **1 MiB (1.048.576 bytes)**; kuota paket Spark gratis (50 ribu baca / 20 ribu tulis / 20 ribu hapus per hari, 1 GiB storage) *belum diverifikasi ulang langsung di web pada Fase T*. | Setiap record lokal disimpan sebagai 1 dokumen Firestore terenkripsi E2EE (`sym_aes`). `auditLogs` dibatasi `limit(500)` per tarikan agar tidak memboroskan kuota baca harian. | https://firebase.google.com/docs/firestore/quotas *(rujukan arsitektur)* |
| **Dropbox API** | Endpoint `/2/files/upload` batas single PUT: **150 MB** (file lebih besar butuh upload session); `/2/users/get_space_usage` mengembalikan kuota (akun Basic gratis mulai **2 GB**, **batas resmi maks 3 perangkat tertaut**). | Kompresi GZIP + pengecualian `santriBerkas` menjaga snapshot master jauh di bawah 150 MB. Banner peringatan 3-perangkat ditampilkan langsung pada panel Dropbox di Pengaturan Cloud. | https://www.dropbox.com/developers/documentation/http/documentation#files-upload |
| **WebDAV / Nextcloud** | Batas ukuran unggah, timeout koneksi, CORS browser, dan dukungan header `ETag` / `If-Match` sepenuhnya **bergantung konfigurasi server host/administrator** (tidak ada angka tunggal global). | Aplikasi menyediakan fallback pembacaan stempel waktu `masterVersionTimestamp` jika server WebDAV tidak mengembalikan `ETag`, dan mensyaratkan CORS aktif untuk domain web aplikasi. | *Bergantung server WebDAV masing-masing pondok* |

---

## 8. Matriks Akhir Penyedia × Model × Kemampuan (Fase T / T1)

Tabel berikut membandingkan **seluruh 6 penyedia aktif** di `services/syncProviderRegistry.ts` secara jujur beserta batasan operasional masing-masing:

| Penyedia (`providerId`) | Model | Mekanisme & Real-Time | Offline-First & Antrean | Zero-Knowledge E2EE (`sym_aes`) | Penegakan RBAC & Isolasi Data | Pencabutan Akses Per Anggota (`Revoke`) | Batasan & Pertimbangan Produksi Jujur |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`firebase`** | Real-Time | Firestore SDK listener (`onSnapshot` langsung saat online; latensi sub-detik). | Didukung cache IndexedDB bawaan Firestore SDK. | **Ya** — per record (`syncRecordEnvelope`, konteks per koleksi). | **Ya (Server + Klien)** — `firestore.rules` + `firebaseRolePolicy.ts` (`owner/admin/staff/viewer`). | **Ya** — hapus/ubah keanggotaan tenant langsung memblokir sinkronisasi & memicu banner cabut. | Membutuhkan login akun Google di perangkat admin/staf dan pemasangan `firestore.rules`; kuota baca/tulis harian paket gratis sensitif jika `Santri` + transaksi sangat banyak. |
| **`supabase`** | Real-Time | WebSocket `postgres_changes` via `@supabase/supabase-js` + polling cadangan `5s` aktif / `45s` tersembunyi. | **Ya** — antrean mutasi persisten `esantri_rs_pending_v1` + kursor `server_seq` anti-loncatan (`SELECT ... FOR UPDATE`). | **Ya** — per record (`payload JSONB` buram, konteks `rs-<table>`). | **Ya (Server RLS + Klien)** — `esantri_role_matrix()` & `esantri_role_can()` di PostgreSQL + `Zero anon access`. | **Ya (Seketika)** — mencabut baris pada `esantri_members` langsung menghentikan RPC & me-logout sesi remote D5. | Paket gratis terbatas **500 MB** DB & berisiko *auto-pause* jika pondok libur panjang tanpa aktivitas; wajib akun Email/Google Supabase untuk tiap staf (`D5`). |
| **`cloudflare_d1`** | Real-Time | Worker HTTP SQLite + polling adaptif **5 detik** (tab aktif) / **45 detik** (tab tersembunyi). | **Ya** — antrean `esantri_rs_pending_v1` + kursor monotonik `server_seq`. | **Ya** — per record (`records.data` buram, konteks `rs-<table>`). | **Ya (Server Worker + Klien)** — `ROLE_MATRIX` di Worker + `OWNER_KEY` terpisah dari hash SHA-256 `members`. | **Ya (Seketika)** — mengisi `revoked_at` memblokir semua `/changes` & `/batch` dengan `401` + logout sesi remote `esd1_...`. | Bukan push WebSocket sejati (latensi perubahan ~0–5 detik saat online); batas CPU Worker Free **10 ms** & **2 MB/baris** D1 mengharuskan batch kecil (`25`) tanpa lampiran `santriBerkas`. |
| **`cloudflare_r2`** | Hub & Spoke | Manual / Auto-Sync periodik (`Setor Data`, `Ambil Master`, `Publikasikan Master`). Atomik `If-Match` ETag R2. | **Ya (Sangat kuat)** — staf bekerja offline penuh berhari-hari lalu menyetor 1 paket GZIP terenkripsi ke inbox. | **Ya** — seluruh bundel JSON dikompresi GZIP lalu dienkripsi `sync-bundle`. | **Parsial (Dua Kunci Worker)** — `STAFF_KEY` hanya boleh `PUT inbox` & `GET master_*`, ditolak (`403`) untuk `/list`, `/stats`, `PUT master`, dan `DELETE`. | **Perlu Rotasi Kunci** — `STAFF_KEY` dipakai bersama antar staf (bukan kunci per-individu); jika 1 staf berhenti, Admin harus memutar `STAFF_KEY`. | Cocok untuk banyak staf (>3 perangkat, 10 GB gratis, $0 egress), namun staf tidak melihat editan staf lain sebelum Admin menggabungkan inbox & klik **Publikasikan Master**. |
| **`dropbox`** | Hub & Spoke | Manual / Auto-Sync periodik melalui Dropbox Content/API v2 (OAuth + Refresh Token + `rev` conflict guard). | **Ya** — kerja offline mandiri lalu setor/tarik bundel GZIP terenkripsi. | **Ya** — bundel GZIP terenkripsi `sync-bundle`. | **Sisi Klien + Pemisahan Alur** — kode pairing hanya menyertakan Refresh Token app bersama; pembagian Admin vs Staff dijaga UI/hak user aplikasi. | **Perlu Cabut Aplikasi** — tidak ada isolasi token per-staf; pencabutan penuh butuh ganti folder/cabut izin OAuth Dropbox. | Kebijakan **Dropbox Basic gratis dibatasi maksimal 3 perangkat aktif**. Sangat disarankan beralih ke Cloudflare R2 bila tim melebihi 3 perangkat. |
| **`webdav`** | Hub & Spoke | Manual / Auto-Sync periodik via protokol WebDAV (`PROPFIND`/`GET`/`PUT`/`DELETE`, Nextcloud/OwnCloud). | **Ya** — kerja offline mandiri lalu setor/tarik bundel GZIP terenkripsi. | **Ya** — bundel GZIP terenkripsi `sync-bundle`. | **Bergantung Server WebDAV** — umumnya menggunakan kredensial akun/folder bersama yang dibagi via Pairing v2. | **Perlu Ganti Password / Akun** — jika memakai akun WebDAV bersama, pencabutan satu staf butuh akun terpisah di Nextcloud/server. | Server WebDAV wajib mengaktifkan header **CORS** (`Authorization`, `Depth`, `If-Match`, `ETag`, `Date`) agar browser tidak memblokir permintaan. |

---

## 9. Panel Status Sinkronisasi Seragam (Fase T / T2)

Komponen `components/sync/UnifiedSyncStatusPanel.tsx` kini ditampilkan secara konsisten di **Pusat Sinkronisasi Cloud** (`components/AdminSyncDashboard.tsx`) pada seluruh 6 penyedia aktif dengan 5 metrik wajib yang seragam:
1. **Terakhir Sinkron (`lastSync`)** beserta detail timestamp tarik (`lastPullAt`) dan kirim (`lastPushAt`).
2. **Antrean Tertunda (`pendingChanges`)**: menampilkan jumlah operasi tertunda dari `esantri_rs_pending_v1` (D1/Supabase), antrean mutasi lokal Hub & Spoke (R2/Dropbox/WebDAV), atau status antrean otomatis Firestore SDK (Firebase).
3. **Pembatasan / Tabel Ditolak Role (`getFirebaseSyncNotices`)**: menampilkan daftar tabel yang dilewati atau ditolak karena batas peran (`staff` / `viewer`) maupun status akses dicabut (`401` / revoked).
4. **Selisih Jam Perangkat (`getClockSkewStatus`)**: mengukur perbedaan jam klien terhadap `serverTime` atau header HTTP `Date` server; memperingatkan otomatis jika selisih `> 2 menit`.
5. **Audit Saldo & Stok (`getLatestLedgerAuditReport`)**: menampilkan jumlah ketidakcocokan saldo uang saku santri, saldo terputus (*unreconcilable*), dan selisih stok koperasi dengan tautan langsung ke modal perbaikan saldo dari riwayat.

---

## 10. Keamanan Perpindahan Penyedia & Proteksi Perangkat Kosong (Fase T / T3)

Dikelola terpusat oleh `services/syncProviderSwitchGuard.ts` di `components/settings/tabs/TabCloud.tsx` dan `components/AdminSyncDashboard.tsx`:
1. **Audit Sebelum Pindah Penyedia (`evaluateProviderSwitchRisk`):**
   - Menghitung antrean lokal tertunda pada penyedia lama (`esantri_rs_pending_v1` untuk D1/Supabase atau `getPendingChangesCount` untuk Hub & Spoke). Jika `pending > 0`, modal konfirmasi menampilkan peringatan tegas agar pengguna menekan **Batal** dan menyetor perubahan terlebih dahulu sebelum berpindah.
   - Tidak menghapus database lokal (`santri`, `tagihan`, `pembayaran`, dsb.) dan tetap mempertahankan kredensial penyedia lama di `CloudSyncConfig` bila sewaktu-waktu ingin kembali.
2. **Isolasi Watermark & Kursor (`prepareCloudSyncConfigForSwitch`):**
   - Saat berpindah penyedia (mis. Dropbox → R2, Firebase → D1, D1 → Supabase), `masterVersionTag` (Dropbox `rev` / R2 `ETag`), `masterVersionTimestamp`, `lastSync`, `lastPullAt`, dan `lastPushAt` pada objek konfigurasi aktif **direset** agar tag versi penyedia lama tidak memicu galat konflik palsu (`412`) di penyedia baru.
   - Kursor & antrean Record-Store dikelompokkan berdasarkan `<providerId>:<tenantId>` sehingga tidak pernah tercampur.
3. **Perlindungan Perangkat Baru yang Masih Kosong (`evaluateEmptyDevicePublishGuard`):**
   - Aplikasi memeriksa 5 tabel operasional inti (`santri`, `tagihan`, `pembayaran`, `transaksiSaldo`, `transaksiKas` dengan `!deleted`).
   - Jika `activeCoreCount === 0`, tombol **Publikasikan Master** (R2/Dropbox/WebDAV) dan **Unggah Semua Data** (Firebase/D1/Supabase) menampilkan dialog peringatan merah **Risiko Timpa Data** dan menganjurkan pengguna menekan **Batal** lalu menjalankan **Tarik Data / Ambil Master** terlebih dahulu.
   - Saat berpindah ke penyedia baru atau baru login, aplikasi tidak pernah otomatis memanggil `publishMasterData` maupun `pushAllToRecordStore`.

---

## 11. Benchmark Skala Sintetis: 5.000 Santri + 200.000 Transaksi (Fase T / T4)

Pengujian dijalankan pada `tests/syncScaleBenchmark.test.ts` memakai `ESantriDatabase` (`fake-indexeddb` di Node.js) dengan **205.000 rekaman sintetis** (`5.000 santri + 200.000 transaksiSaldo`) dan **mock adapter** *(bukan jaringan internet maupun instance Cloudflare/Supabase sungguhan)*:

| Mode / Mesin Diuji | Skenario Tarik Awal (205.000 Rekaman) | Jumlah Request HTTP/RPC | Durasi Terukur (Mock Lokal) | Delta Memori Heap (Node) | Temuan & Optimasi Fase T |
| --- | --- | --- | --- | --- | --- |
| **Record-Store (`pullRecordStoreChanges`, `limit = 150`)** | Tarik awal penuh berpaginasi dari kursor `#0` → `#205.000` dengan `RecordStoreAdapter` tiruan | **1.367 request** (`ceil(205.000 / 150)`) | **9.963,6 ms** (~10,0 detik) | **333,1 MB** *(termasuk store `fake-indexeddb` in-memory)* | Batas keamanan `MAX_PAGES` dinaikkan dari `1.000` (maks 150 ribu baris) menjadi **`10.000`** (maks 1,5 juta baris) + pembacaan/penulisan halaman dioptimalkan ke `table.bulkGet` & `table.bulkPut` per tabel (`applyRemotePageToLocal`). |
| **Hub & Spoke (`publishMasterData` + `downloadAndMergeMaster`)** | Kompresi GZIP snapshot master dari 205.000 baris lalu 1 kali unduh & gabung ke DB staf kosong | **1 request GET** *(+1 PUT saat publish)* | Publish: **2.659,5 ms**; Tarik awal + merge: **35.052,8 ms** (~35,1 detik) | **198,8 MB** *(saat tarik + merge)* | Ukuran berkas `master_data.json` terkompresi GZIP hanya **2,33 MB** — jauh di bawah batas **50 MB** `MAX_OBJECT_BYTES` Cloudflare R2 Worker, **100 MB** Workers HTTP Body, **150 MB** Dropbox single-PUT, dan **5 GiB** R2 single-PUT. |

> **Catatan Jujur:** Angka waktu & memori di atas diukur di lingkungan simulasi Node.js (`fake-indexeddb`, latensi jaringan 0 ms, tanpa batas CPU Worker sungguhan). Latensi riil internet di pesantren dan waktu CPU SQLite Cloudflare D1/PostgreSQL Supabase di server produksi belum terukur oleh tes otomatis ini.

---

## 12. CHECKLIST UJI MANUAL LINTAS PENYEDIA (FASE T)

Jalankan daftar berikut pada lingkungan cloud sungguhan Anda sebelum menandai seluruh ekosistem sinkronisasi siap produksi:

- [ ] **1. Verifikasi Panel Status Seragam (T2) di Minimal 2 Penyedia:**
  - Aktifkan penyedia Real-Time (`Cloudflare D1` atau `Supabase`), lalu buka **Pusat Sinkronisasi Cloud** → pastikan **Panel Status Sinkronisasi Seragam** menampilkan ke-5 kolom (`Terakhir Sinkron`, `Antrean Tertunda`, `Pembatasan Role`, `Selisih Jam`, `Audit Saldo & Stok`).
  - Uji pada peran `staff`: edit 1 catatan di tabel read-only atau lihat log → pastikan kolom *Pembatasan Role* menampilkan rincian tabel yang dilewati/ditolak.
  - Uji selisih jam: majukan jam perangkat `+5 menit` sementara → pastikan kolom *Selisih Jam* dan banner peringatan berubah amber setelah sinkronisasi berikutnya, lalu kembalikan ke *Set time automatically*.
  - Beralih ke penyedia Hub & Spoke (`Cloudflare R2` / `Dropbox` / `WebDAV`) → pastikan ke-5 metrik pada panel status seragam tetap muncul konsisten.
- [ ] **2. Uji Pindah Penyedia Dengan Antrean Tertunda (T3):**
  - Pada penyedia A (mis. D1/Supabase atau R2/Dropbox), matikan internet lalu buat 1 transaksi baru sehingga *Antrean Tertunda* > 0.
  - Buka *Pengaturan > Sync Cloud*, pilih penyedia B → pastikan muncul modal **Konfirmasi Pindah Penyedia Sinkronisasi** yang menampilkan jumlah antrean tertunda di penyedia A. Tekan **Batal**, nyalakan internet, kirim antrean sampai 0, lalu ulangi pindah ke penyedia B.
- [ ] **3. Uji Migrasi Data Penuh Lintas Penyedia Tanpa Kehilangan Data (T3):**
  - Dari penyedia lama yang sudah berisi data santri & keuangan (mis. Firebase → D1, D1 → Supabase, atau Dropbox → R2), pindah ke penyedia baru, simpan pengaturan, cek bahwa seluruh data lokal masih lengkap (`Santri`, `Tagihan`, `Pembayaran`), lalu jalankan **Unggah Semua / Publikasikan Master** ke penyedia baru.
  - Pasangkan perangkat kedua ke penyedia baru tersebut via Pairing v2 dan pastikan seluruh data sama persis dengan perangkat pertama.
- [ ] **4. Uji Proteksi Perangkat Kosong (T3):**
  - Buka profil browser baru/Mode Samaran (database lokal kosong `0 santri`), sambungkan ke backend cloud yang **sudah berisi data master** (tanpa menekan *Tarik Data* terlebih dahulu).
  - Klik **Publikasikan Master** (R2/Dropbox/WebDAV) atau **Unggah Semua** (D1/Supabase/Firebase) → pastikan muncul peringatan merah **"Peringatan Perangkat Kosong — Risiko Timpa Data!"**. Tekan **Batal**, lalu klik **Tarik Perubahan Baru / Ambil Master** dan verifikasi data master dari cloud utuh tanpa tertimpa.
- [ ] **5. Uji Skala Besar Riil (Opsional / Pondok Besar ≥ 1.000 Santri):**
  - Pada akun Cloudflare D1 Workers Free & Supabase Free dengan data ≥ 1.000 santri + ribuan transaksi, uji inisialisasi perangkat baru dari kursor `#0` dan verifikasi Worker Logs tidak mencatat error CPU exceeded (`10 ms`).

---

## 13. Keamanan Supabase: Proteksi Multi-Tenant & Rekomendasi Pendaftaran (Butir B)

### 13.1 Anon Key Bukan Rahasia
Kunci `SUPABASE_ANON_KEY` dirancang sebagai kunci publik browser. Keamanan data eSantri pada Supabase **TIDAK bergantung pada kerahasiaan anon key**, melainkan sepenuhnya ditegakkan oleh:
1. **Row Level Security (RLS)** pada setiap tabel (`esantri_records`, `esantri_members`, `esantri_tenant_seq`, `esantri_invites`).
2. **Fungsi RPC Ber-Security Definer** dengan sanitasi parameter ketat (`sync_bootstrap_tenant`, `sync_create_invite`, `sync_join_tenant`).

### 13.2 Tabel Allowlist Pemilik (`esantri_tenant_owners`)
Untuk mencegah pengambilalihan tenant atau penghabisan kuota oleh akun yang baru mendaftar:
- Hanya akun yang terdaftar di `public.esantri_tenant_owners` yang diizinkan memanggil `sync_bootstrap_tenant`.
- Jika user terautentikasi yang belum masuk allowlist memanggil bootstrap, server mengembalikan galat `NOT_ALLOWED_TO_CREATE_TENANT` (ERRCODE `42501`).
- **Pendaftaran Akun Pemilik di SQL Editor**:
```sql
INSERT INTO public.esantri_tenant_owners (user_id, max_tenants)
SELECT id, 1 FROM auth.users WHERE email = 'admin@pesantren.com'
ON CONFLICT (user_id) DO NOTHING;
```

### 13.3 Rekomendasi Pengerasan Supabase Auth di Produksi
Setelah akun Admin / Pemilik dan operator selesai didaftarkan:
1. Buka **Supabase Dashboard > Authentication > Providers > Email**.
2. Nonaktifkan opsi **"Allow new users to sign up"** (OFF) agar publik tidak dapat mendaftar akun baru sembarangan.
3. Gunakan sistem undangan eSantri (`sync_create_invite` / pairing token 24 jam) untuk menambahkan perangkat atau staf baru.

---

## 14. Kebijakan Batching Log Audit vs Real-Time Audit Trail (Butir F)

### 14.1 Mengapa Batching Diterapkan?
Pada penyedia cloud kuota terbatas (Firebase Firestore gratis: 20.000 tulis/hari; Cloudflare D1 gratis: 100.000 tulis/hari; Supabase Free: batas baris database):
- Setiap tindakan klik atau mutasi kecil di aplikasi menghasilkan baris `auditLogs`.
- Jika dikirim secara instan (1 request per log), kuota gratis cloud akan habis dalam hitungan hari.
- Dengan batching terjadwal (default: **15 menit**), puluhan log aktivitas dikemas menjadi **1 bundel dokumen terpadu** (hemat >95% pemakaian kuota dan operasi tulis).

### 14.2 Jaminan Integritas & Kepatuhan Lokal
1. **Penyimpanan Lokal Selalu Instan**: Log audit lokal **SELALU** tersimpan seketika di IndexedDB (`db.auditLogs`) saat kejadian berlangsung. Pemeriksaan buku agenda, laporan lokal, dan penelusuran riwayat di browser sama sekali tidak tertunda.
2. **Ketahanan Saat Perangkat Mati / Offline**: Antrean batch disimpan di `localStorage` persisten (`esantri_fb_audit_batch_v1` dan `esantri_rs_pending_v1`). Jika komputer mati mendadak, log lokal tidak hilang dan otomatis dikirim saat aplikasi dibuka kembali.
3. **Opsi Real-Time (Tanpa Batch)**: Untuk lembaga yang membutuhkan salinan cloud seketika tanpa jeda 15 menit, opsi `auditLogSyncIntervalMinutes: 0` ("Real-time / Tanpa Batch") tersedia di Pengaturan Sinkronisasi.
4. **Pemicu Instan Manual**: Menekan tombol **Sinkronkan Sekarang** atau keluar aplikasi (*pagehide/visibilitychange*) secara otomatis mem-flush seluruh antrean audit log ke cloud.

---

## 15. Kebijakan Rekonsiliasi Stok Koperasi: Lapor + Konfirmasi Admin (Butir A)

1. **Prinsip Deteksi dan Lapor (Non-Destruktif)**:
   - Mesin rekonsiliasi pasca-sinkronisasi (`autoReconcilePostSyncLedger`) **TIDAK PERNAH** menimpa stok produk koperasi secara otomatis di latar belakang.
   - Perbedaan stok antara saldo fisik produk dan riwayat mutasi hanya dideteksi dan dilaporkan pada Panel Status Sinkronisasi, Dashboard Admin, dan Pengelola Produk.
2. **Perbaikan Eksplisit dengan Konfirmasi & Pratinjau**:
   - Perbaikan stok hanya dapat dilakukan melalui tombol admin **"Perbaiki Stok dari Riwayat"**.
   - Admin disajikan pratinjau lengkap (nama produk, stok sekarang, stok dari riwayat, dan selisih).
   - Produk dengan riwayat mutasi tidak lengkap, rantai terputus, atau varian ganda tanpa pembagian riwayat per varian ditandai **"Tidak Dapat Direkonsiliasi"** dan ditolak demi mencegah salah tebak.
3. **Pencatatan Jejak Audit Wajib**:
   - Setiap tindakan perbaikan stok wajib menulis entri `auditLogs` (mencatat aktor pengeksekusi, stok lama, stok baru, timestamp, dan penanda `repairedFromRiwayatStok: true`).


