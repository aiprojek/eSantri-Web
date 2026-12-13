# Dokumentasi Sistem Telemetri, Feedback & Self-Recording Error — eSantri Web

Dokumen ini menjelaskan **alasan & tujuan**, **alur kerja di Web, PWA, dan Desktop Native (Tauri)**, **sistem perekam error otomatis (*self-recording error reporter*) dengan persetujuan pengguna**, **arsitektur keamanan 2 lapis**, **peta kecocokan variabel**, serta **panduan setup lengkap langkah demi langkah** pada aplikasi **eSantri Web**.

> **Catatan Keamanan:** Panduan ini ditujukan bagi **pemilik/pengelola hosting & rilis aplikasi**. Pengguna akhir (operator pondok) tidak perlu mengatur variabel apa pun. Seluruh *secret* dan URL webhook (`GAS_WEBHOOK_URL`, `GAS_SHARED_SECRET`, `WORKER_SHARED_SECRET`, `TELEMETRY_WORKER_SECRET`) disimpan aman di panel Cloudflare / Google Apps Script, **tidak pernah** dimasukkan ke dalam kode klien (`App.tsx`, `components/`, `services/`) maupun repositori GitHub.

---

## 1. Alasan & Tujuan Sistem Telemetri

Karena **eSantri Web** berjalan secara *local-first & offline-first* (data santri, akademik, keuangan, keasramaan, dan pengaturan pondok tersimpan di perangkat pengguna via IndexedDB), pengembang tidak memiliki visibilitas dasar mengenai pemakaian aktif, ragam perangkat, maupun kendala di lapangan. Sistem ini dirancang untuk 4 tujuan utama:

1. **Mengukur Pemakaian Aktif Secara Valid (`Masa Aktif` & `Frekuensi Buka`)**
   - Menggunakan **metode ping 1× per sesi pembukaan aplikasi** (`action: "ping"`).
   - Di Google Sheets tab `Users`, setiap pembukaan sesi baru menambah `total_pings` (`+1`), sementara `active_days` bertambah `+1` hanya saat tanggal lokal (`YYYY-MM-DD`) berbeda.
2. **Merekam Identitas Profil Pondok (`nama_ponpes`, `alamat`, `website`, `kontak`)**
   - Mengambil ringkasan profil pesantren dari `PondokSettings` (`extractPondokTelemetryMeta()` di `services/telemetryService.ts`) agar pengembang mengetahui sebaran pondok pengguna aktif dan memiliki konteks saat menindaklanjuti laporan kendala:
     - `nama_ponpes`: Nama pondok pesantren (`settings.namaPonpes`)
     - `alamat`: Alamat + kabupaten/kota (`settings.alamat` + `settings.kabupatenKota`, tanpa duplikasi)
     - `website`: Website resmi pondok (`settings.website`)
     - `kontak`: Gabungan telepon & email pondok (`settings.telepon` / `settings.email`)
   - Data profil ini ikut tersimpan pada `action: "ping"` maupun `action: "feedback"`, serta diperbarui bila ada perubahan di pengaturan pondok (sesi portal publik `?portal=true` / `?psb=true` tidak memicu ping agar data contoh tidak mencemari data pondok).
3. **Mengetahui Ragam Perangkat & Runtime (`device_type`)**
   - Fungsi `detectDeviceType()` di `services/telemetryService.ts` otomatis mengenali OS/model perangkat serta runtime:
     - **Web Browser** (`... · Browser`)
     - **PWA Terpasang** (`... · PWA`)
     - **Desktop Tauri** (`... · Desktop (Tauri)`)
     - **Desktop Electron** (`... · Desktop (Electron)`)
     - **Android APK / iOS (Capacitor)** (`... · Android App (APK)` / `... · iOS App`)
4. **Saluran Laporan Bug, Saran Fitur & Self-Recording Error**
   - Pengguna dapat mengirim pesan langsung lewat **Tentang → Kontak** (`components/tentang/TabKontak.tsx`) dengan kategori `Bug`, `Saran Fitur`, atau `Pesan` tanpa perlu akun GitHub atau membuka aplikasi email.
   - Ketika terjadi error tak terduga, aplikasi otomatis merekam rincian error dan kronologi aktivitas terakhir (**Kejadian Sebelumnya**), lalu menampilkan **Modal Laporan Error** agar pengguna bisa meninjau data sebelum mengirimkannya untuk perbaikan ke depan.

### Prinsip Privasi (*Privacy-by-Design*)
- **Tanpa Data Operasional & PII Santri:** Telemetri tidak pernah mengirim data biodata santri, nilai, tagihan SPP, catatan BK, rekam medis, atau isi input formulir.
- **Penyaringan Otomatis pada Perekam Aktivitas (`errorRecorderService.ts`):**
  - Perekam klik hanya membaca label tombol/navigasi yang aman; elemen `<input>`, `<textarea>`, `<select>`, `contentEditable`, dan area bertanda `data-telemetry-ignore="true"` diabaikan total.
  - Parameter query URL sensitif (`?token=...`, `?secret=...`, `?pin=...`, dll.) disaring menjadi `?[disaring]` dan header `Bearer ...` disamarkan menjadi `Bearer [disaring]`.
- **Persetujuan Eksplisit Pengguna:** Laporan error tidak pernah dikirim diam-diam di latar belakang; pengguna meninjau rincian error, daftar *Kejadian Sebelumnya*, dan dapat mencentang/menghapus opsi penyertaan kronologi maupun profil pondok sebelum menekan **Kirim Laporan Error**.
- **ID Perangkat Acak & Resilien:** Identitas perangkat memakai UUID acak (`esantri_device_id` via `crypto.randomUUID()`). Jika perangkat offline atau endpoint belum dikonfigurasi, seluruh fitur operasional pesantren tetap berjalan normal 100%.

---

## 2. Alur Kerja Telemetri, Feedback & Self-Recording Error

### A. Kapan Ping Sesi Dikirim (`action: "ping"`)?
Dikelola oleh `initTelemetryLifecycle()` di `App.tsx` (hanya dijalankan setelah `isLoading === false` dan `!isPortal`) serta `sendAppOpenPing()` di `services/telemetryService.ts`:
1. **Saat aplikasi pertama kali dibuka** setelah pengaturan pondok selesai dimuat dari IndexedDB (jeda `2.5 detik` agar tidak mengganggu render awal).
2. **Saat koneksi internet kembali aktif (`online`)** apabila ping sesi ini belum berhasil terkirim.
3. **Saat pengguna kembali ke tab browser / PWA (`visibilitychange`)** apabila ping sesi belum terkirim atau aplikasi tetap terbuka melewati pergantian hari (`lastPingLocalDate !== today`).
4. **Saat aplikasi native mobile aktif kembali (`appStateChange`)** serta otomatis setelah pengguna berhasil mengirim feedback apabila sesi belum terhitung ping.

Status disimpan di memori sesi (`hasPingedThisSession`, `lastPingLocalDate`) dan **hanya ditandai berhasil jika server mengembalikan JSON valid `{ "status": "success" }`**.

### B. Alur Perekaman Error Mandiri (*Self-Recording Error*)
Dikelola oleh `services/errorRecorderService.ts`, `index.tsx`, `components/common/ErrorBoundary.tsx`, dan `components/common/ErrorReportModal.tsx`:
1. **Rekam Jejak Berkelanjutan (*Ring Buffer* maks. 25 item):**
   - `installGlobalErrorListeners(APP_VERSION)` dipasang sejak startup di `index.tsx`.
   - Mencatat event `'lifecycle'` (aplikasi dimulai), `'navigation'` (saat `currentPage` berubah di `App.tsx`), `'action'` (klik tombol/tab/link aman tanpa input sensitif), dan `'console'`.
2. **Penangkapan Error:**
   - Menangkap error dari React `<ErrorBoundary>` (`componentDidCatch`), `window` `'error'`, dan `'unhandledrejection'`.
   - Error berulang identik dalam 15 detik dide-duplikasi, *noise* seperti `ResizeObserver loop` diabaikan, dan pengiriman telemetri dibungkus `withSuppressedErrorCapture()` agar kegagalan jaringan saat mengirim laporan tidak memicu modal error berulang.
3. **Review & Persetujuan Pengguna (`GlobalErrorReportViewport` & `ErrorReportModal`):**
   - Modal tampil di atas aplikasi (terpasang di luar `<ErrorBoundary>` utama di `App.tsx`, sekaligus tersedia tombol *"Periksa & Kirim Laporan"* langsung di fallback `ErrorBoundary`).
   - Menampilkan: ringkasan error + *stack trace* opsional, daftar **Kejadian Sebelumnya**, kolom **Catatan Tambahan**, kolom **Kontak Balik Opsional**, checkbox persetujuan sertakan kronologi & profil pondok, serta tombol **Salin Detail**, **Tutup / Jangan Kirim**, dan **Kirim Laporan Error**.

### C. Alur Formulir Kontak (`Tentang → Kontak`)
Di `components/tentang/TabKontak.tsx`:
- Mendukung pilihan kategori (`Bug`, `Saran Fitur`, `Pesan`), subjek, kontak balik opsional, pesan, opsi sertakan profil pondok, dan opsi lampirkan hingga 10 aktivitas terakhir bila kategori adalah `Bug`.
- Mengirim via `submitFeedback()`:
  - **Jika berhasil:** Menampilkan notifikasi & banner sukses serta membersihkan formulir (tidak otomatis membuka aplikasi email).
  - **Jika gagal** (misal `offline`, `telemetry_endpoint_not_configured`, `http_403`, `invalid_non_json_response`): Menampilkan pesan & kode error serta tombol alternatif **Buka Aplikasi Email (Alternatif)** (`mailto:`).

### D. Resolusi Endpoint per Platform (`getTelemetryEndpoint()`)
Urutan prioritas di `services/telemetryService.ts`:
1. `localStorage.getItem('esantri_cf_endpoint')` *(untuk debugging/override sementara, harus berawalan `https://`, `http://`, atau `/`)*
2. `import.meta.env.VITE_TELEMETRY_ENDPOINT` *(disuntikkan saat build)*
3. `import.meta.env.VITE_TELEMETRY_WORKER_URL` *(opsional Mode B)*
4. **Fallback otomatis:**
   - **Web / PWA (HTTP/HTTPS non-native):** memakai jalur relatif same-origin `'/api/register'`.
   - **Native (Tauri Desktop, Electron, Capacitor APK):** mengembalikan `null` bila env belum diset saat build, karena path relatif di `tauri://localhost` / `file://` tidak mengarah ke server Cloudflare Anda.

> **Pengecualian Service Worker PWA (`sw.js`):**
> Di `sw.js`, request dengan awalan `/api/` langsung dilewati (`if (url.pathname.startsWith('/api/')) return;`), sehingga PWA yang terpasang tidak akan mencegat `/api/register` maupun `/api/register?deep=1` dengan cache HTML offline.

### E. Arsitektur Keamanan Berlapis

#### Mode A — Arsitektur 2 Lapis (Disarankan untuk Web, PWA & Desktop Tauri)
```text
[Web / PWA di Domain Anda] ── POST /api/register ──────────────────────┐
                                                                       ▼
[Desktop Tauri / Native]   ── POST https://domain-anda.com/api/register
                                       (CORS OPTIONS mengizinkan origin native)
                                       │
                                       ▼
[Cloudflare Pages Function: functions/api/register.js]
       │  - Validasi Origin (same-origin, tauri/native origins, TELEMETRY_ALLOWED_ORIGIN)
       │  - Validasi JSON, action ('ping' | 'feedback'), batas payload maks. 32 KB
       │  - Membaca TELEMETRY_WORKER_URL & menyuntikkan header X-Worker-Secret
       ▼
[Cloudflare Worker: workers/telemetry-worker.js]
       │  - Mencocokkan X-Worker-Secret dengan WORKER_SHARED_SECRET (constant-time)
       │  - Menyembunyikan GAS_WEBHOOK_URL & menyisipkan GAS_SHARED_SECRET
       │  - Menolak respons non-JSON/HTML dari GAS dengan HTTP 502
       ▼
[Google Apps Script Web App: doPost(e)]
       │  - Verifikasi GAS_SHARED_SECRET (Script Properties)
       │  - LockService + sanitasi formula spreadsheet (=, +, -, @)
       ▼
[Google Sheets]
   ├── Tab "Users"     -> Masa aktif perangkat + identitas pondok
   └── Tab "Feedback"  -> Saran, bug manual, dan laporan error self-recorded
```

#### Mode B — Direct Worker (Hosting Statis tanpa Pages Function)
```text
[Static Web / Desktop Tauri (VITE_TELEMETRY_WORKER_URL)]
       │  POST https://worker-anda.workers.dev
       ▼
[Cloudflare Worker: workers/telemetry-worker.js]
       │  (REQUIRE_WORKER_SECRET = "false", validasi ALLOWED_ORIGINS + origin native)
       ▼
[GAS Web App (GAS_SHARED_SECRET)] ──▶ [Google Sheets]
```

---

## 3. Peta Variabel & Pasangannya Antar Layanan

Gunakan tabel berikut untuk memastikan seluruh nama dan nilai variabel cocok antar layanan:

| Tempat Pengaturan | Nama Variabel | Tipe | Isi / Nilai | Pasangannya / Keterangan |
| :--- | :--- | :--- | :--- | :--- |
| **GAS** (*Script Properties*) | `GAS_SHARED_SECRET` | Text | String acak rahasia #1 *(buat sendiri)* | Harus sama persis dengan `GAS_SHARED_SECRET` di **Worker** |
| **Cloudflare Worker** | `GAS_WEBHOOK_URL` | **Secret** | URL `/exec` dari Web App GAS | Alamat Web App GAS Anda |
| **Cloudflare Worker** | `GAS_SHARED_SECRET` | **Secret** | String acak rahasia #1 | Sama persis dengan di **GAS** |
| **Cloudflare Worker** | `WORKER_SHARED_SECRET` | **Secret** | String acak rahasia #2 *(beda dari #1)* | Sama persis dengan `TELEMETRY_WORKER_SECRET` di **Pages** |
| **Cloudflare Worker** | `REQUIRE_WORKER_SECRET` | **Text** | `true` *(Mode A)* atau `false` *(Mode B)* | Wajib `true` bila melewati Pages Function |
| **Cloudflare Worker** | `ALLOWED_ORIGINS` | **Text** | Domain aplikasi, mis. `https://esantri.pages.dev` | Dipakai untuk validasi origin pada Mode B |
| **Cloudflare Pages** *(Production)* | `TELEMETRY_WORKER_URL` | **Encrypt** | URL Worker (`https://...workers.dev`) | Alamat Cloudflare Worker Anda |
| **Cloudflare Pages** *(Production)* | `TELEMETRY_WORKER_SECRET` | **Encrypt** | String acak rahasia #2 | Sama persis dengan `WORKER_SHARED_SECRET` di **Worker** |
| **Cloudflare Pages** *(Opsional)* | `TELEMETRY_ALLOWED_ORIGIN` | **Text** | Domain mirror tambahan (pisahkan koma) | Origin native (`tauri://localhost`, dll.) otomatis diizinkan |
| **GitHub Actions** *(Vars / Secrets)* & **`.env`** | `VITE_TELEMETRY_ENDPOINT` | Text / Env | `https://domain-anda.com/api/register` | **Wajib untuk build Desktop Tauri (Mode A)** |
| **GitHub Actions** *(Opsional Mode B)* | `VITE_TELEMETRY_WORKER_URL` | Text / Env | `https://...workers.dev` | Hanya bila memakai Mode B tanpa Pages Function |

> **Cara cepat membuat string acak untuk secret:**
> - Linux/macOS/Git Bash: `openssl rand -hex 24`
> - Windows PowerShell: `-join ((1..24) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })`
> - Console Browser (`F12`): `Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('')`

---

## 4. Skema Kolom Google Sheets

### Tab `Users` (`action: "ping"`)
| Kolom | Header | Keterangan |
| :---: | :--- | :--- |
| **A** | `first_seen` | Timestamp ISO pertama kali perangkat tercatat |
| **B** | `last_ping` | Timestamp ISO ping terakhir |
| **C** | `last_ping_date` | Tanggal lokal terakhir (`YYYY-MM-DD`, diformat teks `@`) |
| **D** | `device_id` | UUID acak perangkat (`esantri_device_id`) |
| **E** | `device_type` | OS/model & runtime (`Windows · Desktop (Tauri)`, `Linux · Browser`, `Android 14 · PWA`, dll.) |
| **F** | `nama_ponpes` | Nama Pondok Pesantren |
| **G** | `alamat` | Alamat & Kabupaten/Kota Pondok |
| **H** | `website` | Website Resmi Pondok |
| **I** | `kontak` | Telepon / Email Pondok |
| **J** | `active_days` | Akumulasi jumlah hari unik aplikasi dibuka (`+1` hanya saat tanggal berbeda) |
| **K** | `total_pings` | Total pembukaan aplikasi (`+1` setiap sesi baru terhubung internet) |
| **L** | `app_version` | Versi build (`APP_VERSION`, format `DDMMYYYY.HHMM`) |

### Tab `Feedback` (`action: "feedback"`) — *Otomatis dibuat oleh script*
| Kolom | Header | Keterangan |
| :---: | :--- | :--- |
| **A** | `timestamp` | Timestamp ISO saat laporan dikirim |
| **B** | `device_id` | UUID perangkat pengirim |
| **C** | `device_type` | OS & runtime perangkat pengirim |
| **D** | `nama_ponpes` | Nama Pondok Pesantren pengirim |
| **E** | `alamat` | Alamat Pondok pengirim |
| **F** | `website` | Website Pondok pengirim |
| **G** | `kontak` | Kontak resmi Pondok pengirim |
| **H** | `kategori` | `Bug`, `Saran Fitur`, atau `Pesan` |
| **I** | `pesan` | `[Subjek] Isi pesan` (atau detail error + kronologi *Kejadian Sebelumnya*, maks. 4000 karakter) |
| **J** | `kontak_pengirim` | Kontak balik opsional pengirim |
| **K** | `app_version` | Versi build (`APP_VERSION`) |
| **L** | `status` | Diisi otomatis `'Baru'` |

---

## 5. Panduan Setup Lengkap Langkah demi Langkah

### Tahap 1 — Siapkan Google Sheets & Google Apps Script (GAS)
1. Buka [Google Sheets](https://sheets.google.com), buat **Spreadsheet baru** (misal `eSantri Web Telemetry & Feedback`), lalu ubah nama tab pertama menjadi **`Users`**.
2. Klik **Extensions (Ekstensi) → Apps Script**, hapus seluruh kode bawaan, lalu tempel script berikut:

```javascript
function ensureHeaders_(sheet, headers) {
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    return;
  }
  var firstRow = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  var hasHeader =
    String(firstRow[0]).trim() === headers[0] &&
    String(firstRow[1]).trim() === headers[1];
  if (!hasHeader) {
    sheet.insertRowBefore(1);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
}

function safeText_(val) {
  var s = String(val == null ? '' : val);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function formatDateCell_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  return String(val || '').trim().slice(0, 10);
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    var expectedSecret = String(PropertiesService.getScriptProperties().getProperty('GAS_SHARED_SECRET') || '').trim();
    if (expectedSecret && String(data.secret || '').trim() !== expectedSecret) {
      return jsonOut_({ status: 'error', message: 'unauthorized' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var nowIso = new Date().toISOString();
    var todayWib = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
    var action = String(data.action || 'ping').toLowerCase();
    var deviceId = String(data.device_id || '').trim();
    var deviceType = String(data.device_type || 'Unknown Device').trim();
    var appVersion = String(data.app_version || '').trim();
    var namaPonpes = String(data.nama_ponpes || '').trim();
    var alamat = String(data.alamat || '').trim();
    var website = String(data.website || '').trim();
    var kontakPondok = String(data.kontak || '').trim();

    if (action === 'feedback') {
      var fbSheet = ss.getSheetByName('Feedback') || ss.insertSheet('Feedback');
      var fbHeaders = [
        'timestamp',
        'device_id',
        'device_type',
        'nama_ponpes',
        'alamat',
        'website',
        'kontak',
        'kategori',
        'pesan',
        'kontak_pengirim',
        'app_version',
        'status'
      ];
      ensureHeaders_(fbSheet, fbHeaders);

      var category = String(data.category || 'Pesan').trim();
      var message = String(data.message || '').trim();
      var senderContact = String(data.contact || '').trim();
      if (!message) {
        return jsonOut_({ status: 'error', message: 'empty_message' });
      }

      fbSheet.appendRow([
        nowIso,
        safeText_(deviceId),
        safeText_(deviceType),
        safeText_(namaPonpes),
        safeText_(alamat),
        safeText_(website),
        safeText_(kontakPondok),
        safeText_(category),
        safeText_(message),
        safeText_(senderContact),
        safeText_(appVersion),
        'Baru'
      ]);
      return jsonOut_({ status: 'success', action: 'feedback' });
    }

    var userSheet = ss.getSheetByName('Users') || ss.getSheetByName('users') || ss.insertSheet('Users');
    var userHeaders = [
      'first_seen',
      'last_ping',
      'last_ping_date',
      'device_id',
      'device_type',
      'nama_ponpes',
      'alamat',
      'website',
      'kontak',
      'active_days',
      'total_pings',
      'app_version'
    ];
    ensureHeaders_(userSheet, userHeaders);

    var pingDate = /^\d{4}-\d{2}-\d{2}$/.test(String(data.local_date || ''))
      ? String(data.local_date)
      : todayWib;

    var values = userSheet.getDataRange().getValues();
    var rowIndex = -1;
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][3] || '').trim() === deviceId && deviceId !== '') {
        rowIndex = i + 1;
        break;
      }
    }

    if (rowIndex > 0) {
      var prevDate = formatDateCell_(values[rowIndex - 1][2]);
      var prevDays = Number(values[rowIndex - 1][9] || 0) || 0;
      var prevPings = Number(values[rowIndex - 1][10] || 0) || 0;
      var nextDays = prevDate !== pingDate ? prevDays + 1 : Math.max(1, prevDays);
      var nextPings = prevPings + 1;

      userSheet.getRange(rowIndex, 2).setValue(nowIso);
      userSheet.getRange(rowIndex, 3).setNumberFormat('@').setValue(pingDate);
      if (deviceType && deviceType !== 'Unknown Device') {
        userSheet.getRange(rowIndex, 5).setValue(safeText_(deviceType));
      }
      if (namaPonpes) userSheet.getRange(rowIndex, 6).setValue(safeText_(namaPonpes));
      if (alamat) userSheet.getRange(rowIndex, 7).setValue(safeText_(alamat));
      if (website) userSheet.getRange(rowIndex, 8).setValue(safeText_(website));
      if (kontakPondok) userSheet.getRange(rowIndex, 9).setValue(safeText_(kontakPondok));
      userSheet.getRange(rowIndex, 10).setValue(nextDays);
      userSheet.getRange(rowIndex, 11).setValue(nextPings);
      if (appVersion) {
        userSheet.getRange(rowIndex, 12).setValue(safeText_(appVersion));
      }

      return jsonOut_({ status: 'success', action: 'ping', active_days: nextDays, total_pings: nextPings });
    }

    userSheet.appendRow([
      nowIso,
      nowIso,
      pingDate,
      safeText_(deviceId),
      safeText_(deviceType),
      safeText_(namaPonpes),
      safeText_(alamat),
      safeText_(website),
      safeText_(kontakPondok),
      1,
      1,
      safeText_(appVersion)
    ]);
    userSheet.getRange(userSheet.getLastRow(), 3).setNumberFormat('@');

    return jsonOut_({ status: 'success', action: 'ping', active_days: 1, total_pings: 1 });
  } catch (err) {
    return jsonOut_({ status: 'error', message: err.toString() });
  } finally {
    lock.releaseLock();
  }
}
```

3. Klik **Save (Simpan)**.
4. Buka **Project Settings (ikon roda gigi)** → **Script Properties** → tambahkan **`GAS_SHARED_SECRET`** berisi string acak rahasia #1.
5. Klik **Deploy → New deployment** *(atau **Manage deployments → Edit → Version: New version → Deploy** saat memperbarui)*:
   - **Type:** `Web app`
   - **Execute as:** `Me (akun Google Anda)`
   - **Who has access:** `Anyone (Siapa saja)`
6. Klik **Deploy → Authorize access**, lalu salin **Web app URL** berakhiran **`/exec`** *(bukan `/dev`)*.

---

### Tahap 2 — Deploy Cloudflare Worker Proxy (`workers/telemetry-worker.js`)

#### Cara A: Lewat Dashboard Web Cloudflare *(Tanpa Terminal)*
1. Buka **Cloudflare Dashboard → Workers & Pages → Create → Create Worker** (misal nama `esantri-telemetry-proxy`).
2. Klik **Edit code**, hapus isi bawaan, lalu **salin & tempel seluruh isi file `workers/telemetry-worker.js`** dari repositori ini *(jangan menempel `wrangler.toml.example` ke editor JS)*. Klik **Deploy**.
3. Masuk ke **Settings → Variables and Secrets → + Add**, lalu tambahkan:
   - `GAS_WEBHOOK_URL` (**Secret**) → URL `/exec` GAS.
   - `GAS_SHARED_SECRET` (**Secret**) → String acak rahasia #1 *(sama persis dengan di GAS)*.
   - `WORKER_SHARED_SECRET` (**Secret**) → String acak rahasia #2.
   - `REQUIRE_WORKER_SECRET` (**Text**) → `true` *(Mode A)* atau `false` *(Mode B)*.
   - `ALLOWED_ORIGINS` (**Text**) → Domain web Anda, mis. `https://esantri.pages.dev`.
4. Simpan perubahan dan catat URL Worker Anda (`https://esantri-telemetry-proxy.<subdomain>.workers.dev`).

#### Cara B: Lewat Terminal (Wrangler CLI)
```bash
cd workers
cp wrangler.toml.example wrangler.toml
# Sesuaikan ALLOWED_ORIGINS di wrangler.toml bila perlu
npx wrangler deploy
npx wrangler secret put GAS_WEBHOOK_URL
npx wrangler secret put GAS_SHARED_SECRET
npx wrangler secret put WORKER_SHARED_SECRET
```

---

### Tahap 3 — Hubungkan ke Cloudflare Pages (Web & PWA)
1. Pastikan file `functions/api/register.js` dan `sw.js` terbaru sudah ter-deploy ke Cloudflare Pages.
2. Buka **Cloudflare Pages → Project Anda → Settings → Environment variables** pada bagian **Production** *(dan Preview bila perlu)*.
3. Tambahkan variabel terenkripsi (**Encrypt**):
   - **`TELEMETRY_WORKER_URL`**: URL Worker Anda (`https://...workers.dev`).
   - **`TELEMETRY_WORKER_SECRET`**: String acak rahasia #2 *(harus sama persis dengan `WORKER_SHARED_SECRET` di Worker)*.
   - *(Opsional)* **`TELEMETRY_ALLOWED_ORIGIN`**: Domain tambahan jika web/PWA diakses dari domain cermin di luar Pages.
4. Hapus `GAS_WEBHOOK_URL` dari Environment Variables Pages jika pernah dipasang sebelumnya agar alur selalu melewati Worker (`"via": "worker"`).
5. Buka tab **Deployments → klik `⋮` pada deployment teratas → Retry deployment** agar environment variables terbaca oleh Pages Function.

---

### Tahap 4 — Konfigurasi untuk Desktop Native (Tauri)
Aplikasi Desktop Tauri berjalan di origin lokal perangkat (`tauri://localhost` atau `http://tauri.localhost`), sehingga tidak memiliki jalur relatif `/api/register`. Anda wajib menyuntikkan URL lengkap endpoint Pages melalui **`VITE_TELEMETRY_ENDPOINT`** saat proses build.

#### 1. Build Otomatis via GitHub Actions (`.github/workflows/release.yml`)
Workflow rilis Tauri sudah dikonfigurasi untuk membaca `VITE_TELEMETRY_ENDPOINT` dan `VITE_TELEMETRY_WORKER_URL`.
1. Buka repositori GitHub Anda → **Settings → Secrets and variables → Actions**.
2. Pada tab **Variables** *(atau Secrets)*, klik **New repository variable** dan isi:
   - **Name:** `VITE_TELEMETRY_ENDPOINT`
   - **Value:** `https://domain-pages-anda.com/api/register`
3. Jalankan rilis / workflow build Tauri agar installer Windows, macOS, dan Linux otomatis menyertakan endpoint telemetri.

#### 2. Build Lokal di Komputer Anda
Buat `.env.local` (jangan di-commit) atau sertakan langsung saat perintah build:
```bash
VITE_TELEMETRY_ENDPOINT="https://domain-pages-anda.com/api/register" npm run tauri build
```

---

## 6. Verifikasi & Pemecahan Masalah

### Langkah 1 — Uji Diagnostik Server (`?deep=1`)
Buka URL berikut di browser:
```text
https://domain-anda.com/api/register?deep=1
```
Respons sehat untuk **Mode A (2 Lapis Penuh)**:
```json
{
  "ok": true,
  "configured": true,
  "via": "worker",
  "hasPagesWorkerSecret": true,
  "workerStatus": 200,
  "workerConfigured": true,
  "workerRequireSecret": true,
  "workerHasSecret": true,
  "workerHasGasSecret": true
}
```
> Jika browser masih menampilkan halaman aplikasi eSantri saat membuka `/api/register?deep=1`, lakukan **Hard Refresh** atau tutup tab PWA lama agar Service Worker terbaru (`sw.js` dengan pengecualian `/api/`) aktif.

### Langkah 2 — Uji Web, PWA, Kontak & Modal Error
1. **Uji Web / PWA:** Buka aplikasi di jendela **Incognito/Private** baru. Setelah ~3 detik, cek tab `Users` di Google Sheets—1 baris baru akan muncul lengkap dengan `device_type` dan identitas pondok (`nama_ponpes`, `alamat`, `website`, `kontak`).
2. **Uji Form Kontak:** Buka menu **Tentang → Kontak**, pilih kategori, isi subjek dan pesan, lalu tekan **Kirim Saran & Laporan Bug**. Notifikasi sukses tampil tanpa membuka aplikasi email, dan baris baru masuk ke tab `Feedback`.
3. **Uji Self-Recording Error (DevTools Console):** Buka DevTools Console lalu uji error async tak tertangkap, misalnya `Promise.reject(new Error('Simulasi uji error'))`. Modal laporan error akan muncul menampilkan rincian error dan daftar **Kejadian Sebelumnya** untuk diperiksa sebelum dikirim.
4. **Override Endpoint Sementara (Debugging):** Untuk mengarahkan endpoint sementara di DevTools Console tanpa rebuild:
   ```javascript
   localStorage.setItem('esantri_cf_endpoint', 'https://domain-pages-anda.com/api/register');
   ```
   *(Hapus setelah selesai uji coba dengan `localStorage.removeItem('esantri_cf_endpoint')`.)*

### Daftar Error Umum & Solusinya
| Gejala / Kode Error | Penyebab | Solusi |
| :--- | :--- | :--- |
| `?deep=1` menampilkan halaman web eSantri | Cache Service Worker PWA lama mencegat `/api/*` | Pastikan `sw.js` terbaru ter-deploy, lalu *Update/Unregister* Service Worker atau uji di Incognito. |
| `?deep=1` menunjukkan `"via": "gas"` atau `"none"` | `TELEMETRY_WORKER_URL` belum diset di Pages Production atau belum *Retry deployment* | Isi `TELEMETRY_WORKER_URL` di Pages *Production*, hapus `GAS_WEBHOOK_URL` lama, lalu **Retry deployment**. |
| `telemetry_endpoint_not_configured` pada Desktop Tauri | Build native tanpa mengisi `VITE_TELEMETRY_ENDPOINT` | Isi `VITE_TELEMETRY_ENDPOINT=https://domain-anda.com/api/register` di GitHub Actions Variables/Secrets atau `.env.local` sebelum build. |
| `invalid_non_json_response` | Request mengenai URL statis yang mengembalikan HTML (`index.html`) | Pastikan `functions/api/register.js` ter-deploy di Cloudflare Pages dan endpoint berakhiran `/api/register`. |
| `403 unauthorized_worker_caller` | `WORKER_SHARED_SECRET` (Worker) tidak cocok dengan `TELEMETRY_WORKER_SECRET` (Pages) | Samakan persis kedua secret tersebut, lalu **Retry deployment** di Pages. |
| `502 unauthorized` | `GAS_SHARED_SECRET` di Worker berbeda dengan *Script Properties* di GAS | Samakan nilai `GAS_SHARED_SECRET` di Worker dan GAS tanpa spasi di awal/akhir. |
| `502 gas_auth_required_or_html_response` | URL GAS masih `/dev`, akses Web App belum *Anyone*, atau versi GAS baru belum di-deploy | Pakai URL `/exec`, set *Execute as: Me* & *Who has access: Anyone*, lalu **Manage deployments → Edit → Version: New version → Deploy**. |
| `403 origin_not_allowed` | Origin domain eksternal belum terdaftar di `TELEMETRY_ALLOWED_ORIGIN` / `ALLOWED_ORIGINS` | Daftarkan origin lengkap (`https://domain-anda.com`), atau pastikan `functions/api/register.js` terbaru ter-deploy untuk origin native. |
