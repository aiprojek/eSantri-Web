# Panduan Teknis & Keamanan Sinkronisasi Cloudflare R2 (Fase R)

Dokumen ini menjelaskan implementasi **Cloudflare R2 (Model Hub & Spoke via Cloudflare Worker)** di `eSantri-Web` untuk sinkronisasi antarperangkat tanpa menyimpan kredensial S3 bucket R2 di browser.

Referensi kode terkait:
- Skrip Cloudflare Worker: `services/syncCloudflareWorkerScripts.ts` (`SYNC_R2_WORKER_SCRIPT`, `CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION`)
- Adapter penyimpanan objek: `services/syncProviders/r2WorkerAdapter.ts` (`R2WorkerFileStoreAdapter`)
- Registry penyedia: `services/syncProviderRegistry.ts` (`cloudflare_r2.dataSyncSupported = true`)
- Orkestrator Hub & Spoke: `services/syncService.ts`
- Panel Pengaturan & Pairing v2: `components/settings/cloud/R2CloudPanel.tsx`, `components/settings/tabs/TabCloud.tsx`
- Sanitasi rahasia: `utils/secretSanitizer.ts`
- Pengujian keamanan & konvergensi (mock): `tests/syncR2WorkerSecurity.test.ts`

---

## 1. Mengapa Melalui Cloudflare Worker (Bukan Kunci S3 di Browser)?

Menaruh `r2AccessKeyId` / `r2SecretAccessKey` langsung di browser berisiko karena:
1. Setiap perangkat staff akan memegang akses penuh bucket S3/R2 (dapat membaca, menimpa `master_data.json`, atau menghapus inbox staff lain).
2. Memerlukan konfigurasi CORS S3 bucket terbuka ke domain aplikasi.

Dengan `SYNC_R2_WORKER_SCRIPT`, akses bucket R2 dijembatani oleh binding privat `BUCKET` di Cloudflare Workers dengan **Pola Dua Kunci (Fail-Closed)**:

| Peran & Header | Kunci Worker | Operasi yang Diizinkan | Operasi yang Ditolak |
| --- | --- | --- | --- |
| **Publik** | *(tanpa kunci)* | `GET /version` *(hanya `service` & `scriptVersion`)*, `OPTIONS` CORS | Semua endpoint `/stats`, `/list`, `/obj/*` ditolak `401 UNAUTHORIZED` seragam |
| **Staff** (`X-Staff-Key` / `Bearer`) | `STAFF_KEY` | `PUT /obj/.../inbox_staff/<nama>.(json\|enc.json\|gz)` (dalam batas `MAX_INBOX_OBJECT_BYTES`), `GET`/`HEAD /obj/.../master_*` | `PUT` master (`403`), `GET`/`HEAD` inbox (`403`), `GET /list` (`403`), `GET /stats` (`403`), `DELETE /obj/*` (`403`) |
| **Admin Pusat** (`X-Admin-Key` / `Bearer`) | `ADMIN_KEY` | Semua operasi `PUT`/`GET`/`HEAD`/`DELETE /obj/*`, `GET /list`, `GET /stats` | Jika kunci kosong atau `ADMIN_KEY === STAFF_KEY` di Cloudflare → Worker fail-closed `500 MISCONFIGURED_WORKER` |

---

## 2. Pengamanan Lapisan Worker & Klien

1. **Perbandingan Kunci Konstan-Waktu (`constantTimeEqual`):** Menghindari *timing side-channel* dan mengembalikan `401 UNAUTHORIZED` seragam tanpa memberi tahu bagian mana yang salah.
2. **Validasi Path Ketat (`sanitizeAndValidatePath`):** Menolak `..`, backslash `\`, double-slash `//`, null byte `\0`, dan karakter di luar pola `[a-zA-Z0-9._-/]`. Staff juga dibatasi hanya boleh mengunggah berkas inbox sesuai regex penamaan valid (`inbox` / `inbox_staff`).
3. **Kontrol Konkurensi Atomik (`If-Match` / `If-None-Match` via R2 `onlyIf`):**
   - `publishMasterData` mengirim `If-Match: <masterVersionTag>`.
   - Worker meneruskan `onlyIf: { etagMatches }` langsung ke `env.BUCKET.put()`.
   - Jika admin lain sudah mempublikasikan versi lebih baru di R2, Worker mengembalikan `412 PRECONDITION_FAILED` dan adapter melempar `MasterVersionConflictError` (`"Master di cloud berubah, tarik dan proses inbox dulu."`).
4. **Zero-Knowledge E2EE & Sanitasi Kunci Lokal:**
   - Saat **E2EE modul Sync aktif**, seluruh muatan `master_data.json` dan paket inbox sudah berupa amplop AES-256-GCM (`__e2ee: 1`). Cloudflare Worker & R2 Bucket tidak pernah melihat plaintext data santri/keuangan.
   - `r2StaffKey` dan `r2AdminKey` dibersihkan otomatis dari:
     - `sanitizeSettingsForExternalSync` (sinkronisasi antarperangkat)
     - `sanitizeSettingsForPlainBackup` (ekspor JSON tidak terenkripsi)
     - `redactSecretsForAudit` (audit log tampil `[REDACTED]`)
   - `mergeSettingsPreservingLocalSecrets` menjaga `r2StaffKey` & `r2AdminKey` lokal agar tidak terhapus saat menerima pembaruan pengaturan dari cloud.
5. **Pairing Staff v2 (`ESANTRI-CLOUD2-`):**
   - Kode pairing R2 **hanya** membungkus `{ p: 'cloudflare_r2', u: r2WorkerUrl, s: r2StaffKey }` dengan enkripsi PBKDF2-HMAC-SHA256 + AES-256-GCM. **`r2AdminKey` tidak pernah dimasukkan ke dalam kode pairing maupun form perangkat staff non-admin.**

---

## 3. Batas & Kuota Resmi Cloudflare (R2 & Workers Free Plan)

Seluruh angka berikut diverifikasi dari dokumentasi resmi Cloudflare saat penyusunan Fase R:

| Komponen / Parameter | Batas Resmi Cloudflare | Konfigurasi / Mitigasi di eSantri-Web | Sumber Resmi |
| --- | --- | --- | --- |
| **R2 Kuota Gratis Bulanan (Standard)** | **10 GB-month** penyimpanan, **1.000.000** Class A ops (PUT/LIST), **10.000.000** Class B ops (GET/HEAD), **$0 egress** | `/stats` menampilkan total 10 GB; kompresi GZIP mengurangi ukuran snapshot master. | https://developers.cloudflare.com/r2/pricing/ |
| **R2 Ukuran Objek & Single-PUT** | Objek max **5 TiB**; Single-part PUT max **5 GiB**; Key max **1.024 bytes**; Metadata max **8.192 bytes** | Snapshot JSON terkompresi disetel jauh di bawah batas single PUT & limit memori Worker. | https://developers.cloudflare.com/r2/platform/limits/ |
| **Workers Waktu CPU (Free Plan)** | **10 ms** waktu CPU per invocation | Worker tidak mem-parsing JSON/GZIP; hanya validasi header, cek path, dan meneruskan byte langsung ke `BUCKET`. | https://developers.cloudflare.com/workers/platform/limits/ |
| **Workers Memori Isolate** | **128 MB** per isolate | Batas bawaan dapat dikonfigurasi: `MAX_OBJECT_BYTES = 50 MB` (`52.428.800` bytes) dan `MAX_INBOX_OBJECT_BYTES = 15 MB` (`15.728.640` bytes) agar aman di bawah 128 MB saat buffering. | https://developers.cloudflare.com/workers/platform/limits/ |
| **Workers HTTP Request Body Limit** | Free & Pro Plan: **100 MB** (`413` jika berlebih) | `MAX_OBJECT_BYTES` bawaan 50 MB berada di bawah batas 100 MB Free Plan dan bisa diturunkan lewat env var Worker. | https://developers.cloudflare.com/workers/platform/limits/ |
| **Workers Request Kuota (Free Plan)** | **100.000** request/hari; max **50** subrequest per invocation | `/stats` membatasi iterasi loop paginasi (`iterations < 10`, limit 500/halaman); opsional `RATE_LIMITER` binding didukung di Worker (`429 RATE_LIMITED`). | https://developers.cloudflare.com/workers/platform/limits/ |

---

## 4. CHECKLIST UJI MANUAL (Di Akun Cloudflare Sungguhan)

Pengujian otomatis (`vitest`) memakai *in-memory mock bucket* dan *mock fetch*, sehingga langkah manual di bawah **wajib** dijalankan langsung sebelum menandai Fase R lulus operasional:

- [ ] **1. Buat Bucket R2 Privat:** Buka Dashboard Cloudflare → *R2 Object Storage* → buat bucket baru (mis. `esantri-sync-bucket`), pastikan akses publik (`R2.dev` / Custom Domain) **NONAKTIF**.
- [ ] **2. Deploy Skrip Worker:** Buka aplikasi *eSantri-Web* → *Pengaturan > Cloud & Sync > Hub & Spoke > Cloudflare R2* → klik **Salin Skrip Worker**, tempel ke Cloudflare Worker baru lalu *Deploy*.
- [ ] **3. Pasang Binding & Secrets Worker:**
  - *Settings > Bindings* → tambahkan R2 Bucket Binding dengan nama variabel tepat **`BUCKET`** ke bucket di langkah 1.
  - *Settings > Variables and Secrets* → tambahkan dua **Secret** acak panjang yang **berbeda**: `ADMIN_KEY` dan `STAFF_KEY`. *(Opsional: tambahkan Rate Limiting binding bernama `RATE_LIMITER`)*.
- [ ] **4. Verifikasi Fail-Closed Publik & Uji Koneksi Admin:**
  - Buka URL `https://<worker-anda>.workers.dev/version` di browser/curl → pastikan hanya mengembalikan `{"success":true,"service":"esantri-r2-sync","scriptVersion":1}` tanpa kunci rahasia.
  - Buka `https://<worker-anda>.workers.dev/stats` tanpa header → pastikan ditolak **`401 UNAUTHORIZED`**.
  - Pada komputer **Admin**, masukkan URL Worker, `STAFF_KEY`, dan `ADMIN_KEY`, lalu klik **Uji Koneksi** → pastikan sukses & tidak muncul banner "Skrip versi lama", lalu klik **Simpan Perubahan**.
- [ ] **5. Publish Master & Uji Pairing Staff (Pola Dua Kunci):**
  - Pada Admin, buka *Pusat Sinkronisasi Cloud* → **Publikasikan Master** → pastikan berhasil mengunggah ke R2.
  - Kembali ke *Pengaturan > Cloud & Sync*, klik **Bagikan Sesi Pairing Staff**, isi passphrase → cek pada perangkat Staff bahwa masuk hanya dengan `r2WorkerUrl` + `r2StaffKey` (kolom Admin Key tidak muncul di perangkat akun Staff).
  - Pada perangkat/browser **Staff** (mode Incognito/profil terpisah), tempel kode pairing `ESANTRI-CLOUD2-...` + passphrase → pastikan validasi Staff Key lulus dan Master Data berhasil ditarik.
- [ ] **6. Setor Inbox Staff & Uji Penolakan Izin Staff:**
  - Di perangkat **Staff**, buat/ubah 1 data transaksi atau santri lalu kirim perubahan (**Setor Data**).
  - Verifikasi langsung (via `curl`/DevTools) bahwa `GET /list`, `GET /stats`, `PUT /obj/eSantri_Cloud/master_data.json`, atau `DELETE` menggunakan `X-Staff-Key` semuanya ditolak **`403 FORBIDDEN`**.
  - Di perangkat **Admin**, klik **Segarkan Inbox** → berkas inbox Staff muncul → klik **Gabung** → klik **Publikasikan Master** → tarik ulang di Staff dan pastikan data identik.
- [ ] **7. Uji Konflik Atomik (412) & E2EE (jika aktif):**
  - Jika E2EE modul Sync diaktifkan, periksa isi `eSantri_Cloud/master_data.json` di dashboard R2 Cloudflare → pastikan tidak ada teks nama santri/nominal yang terbaca polos (`__e2ee: 1`).
  - Simulasikan 2 perangkat Admin mempublikasikan master secara bergantian tanpa menarik ulang: Admin kedua harus tertolak dengan pesan konflik `412` (`"Master di cloud berubah, tarik dan proses inbox dulu."`).
- [ ] **8. Audit Sanitasi Cadangan Polos:**
  - Ekspor *Backup JSON Polos* dari menu Cadangan → buka file `.json` dengan teks editor → pastikan string `r2AdminKey` dan `r2StaffKey` **tidak muncul** di dalam berkas backup.
