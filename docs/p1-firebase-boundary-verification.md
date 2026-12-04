# P1 Firebase Boundary Verification & Panduan Rilis Sinkron

Dokumen ini memandu verifikasi batas keamanan `firestore.rules` dan `storage.rules` serta urutan rilis sinkron untuk penegakan role (`owner` | `admin` | `staff` | `viewer`).

---

## 1) Urutan Rilis Sinkron & Prosedur Rollback (Butir C5)

> **WAJIB IKUTI URUTAN INI** — Jika `firestore.rules` (Bagian C) di-deploy sebelum klien Bagian B terpasang di perangkat `staff`/`viewer`, klien lama yang memasang listener/write pada semua 41 tabel akan mengalami kegagalan sinkronisasi mentah.

### Urutan Rilis Produksi
1. **Tahap 1 — Rilis Klien Bagian B (`ROLE_ENFORCEMENT_ACTIVE = false`)**:
   - Pastikan seluruh perangkat pengguna telah memperbarui ke build klien yang memuat Bagian B (`firebaseRolePolicy.ts`, listener/push selektif per role, `viewer` read-only lokal, dan penanganan `permission-denied` non-fatal).
   - Pada tahap ini, UI tetap menampilkan label pengingat `"belum membatasi akses"` karena `ROLE_ENFORCEMENT_ACTIVE` di `services/firebasePairingRuntime.ts` masih `false`.
2. **Tahap 2 — Tinjau Anggota oleh Pemilik Tenant**:
   - Minta pemilik tenant membuka **Pengaturan > Sinkronisasi Cloud**, memeriksa daftar anggota, memastikan role setiap anggota (`admin`/`staff`/`viewer`) sudah sesuai, dan mencabut akses perangkat yang tidak dikenal.
   - Anggota lama tanpa field `role` di `memberLinks` atau hanya di `metadata/members.uids` otomatis tetap berstatus `'admin'` (tidak ada anggota lama yang terkunci).
3. **Tahap 3 — Deploy `firestore.rules` & `storage.rules` (Bagian C)**:
   - Uji manual/emulator terlebih dahulu (lihat Bagian 3 & 4 di bawah).
   - Deploy rules dari komputer pengelola (jangan dari container):
     ```bash
     firebase deploy --only firestore:rules,storage
     ```
4. **Tahap 4 — Aktifkan Penanda UI (`ROLE_ENFORCEMENT_ACTIVE = true`)**:
   - Setelah `firestore.rules` & `storage.rules` sukses ter-deploy dan terverifikasi pada akun ke-2 (`staff` dan `viewer`), ubah `export const ROLE_ENFORCEMENT_ACTIVE = true;` di `services/firebasePairingRuntime.ts` dan rilis pembaruan klien.

### Prosedur Rollback Darurat (Jika Terjadi Masalah Setelah Deploy Rules)
Jika perangkat klien lama masih beredar atau terjadi regresi produksi pasca-deploy `firestore.rules`:
1. Kembalikan `firestore.rules` dan `storage.rules` ke baseline sebelum Bagian C (`d40b80f` / Tahap 3a+3b):
   ```bash
   git checkout d40b80f -- firestore.rules storage.rules
   firebase deploy --only firestore:rules,storage
   ```
2. Jika `ROLE_ENFORCEMENT_ACTIVE` sempat diubah ke `true`, kembalikan ke `false` pada `services/firebasePairingRuntime.ts` dan rilis ulang klien.
3. Klien Bagian B tetap aman berjalan baik terhadap rules `d40b80f` maupun rules Bagian C karena kedua versi menjaga kontrak `memberLinks`, `metadata/members`, dan `publicPortals`.

> **Catatan Keamanan Tambahan**:
> - Untuk endpoint publik PSB (`/tenants/{tenantId}/pendaftar` & Storage `/tenants/{tenantId}/psb/{fileName}`), aktifkan **Firebase App Check (reCAPTCHA v3 / Enterprise)** di Firebase Console.
> - Verifikasi otomatis di repositori (`tests/firebaseRulesSecurity.test.ts`) adalah **analisis statis teks rules**, BUKAN eksekusi Firebase Emulator (Java tidak tersedia di environment build ini). Uji nyata wajib dijalankan lewat langkah manual atau Firebase Emulator Suite di mesin pengembang.

---

## 2) Matriks Izin Aktif (Bagian C: Penegakan Role Koleksi)

| Path Firestore / Storage | `owner` (`tenantOwner`) | `admin` & Legacy Member | `staff` | `viewer` | Publik / Non-Anggota |
| --- | --- | --- | --- | --- | --- |
| `tenants/{tenantId}` (root) | `get, create, update, delete` | `get` saja | `get` saja | `get` saja | Ditolak |
| `tenants/{tenantId}/metadata/members` | `read, write` | `read` saja | `read` saja | `read` saja | Ditolak |
| `tenants/{tenantId}/metadata/memberLinks/{uid}` | `get, list, update (ubah role), delete` | `get, list`; `create/update/delete` self (tidak bisa ubah `role`) | Sama | Sama | `get` ditolak (kecuali `uid == userId` terauth) |
| `tenantInvites/{inviteId}` | `get, list, create, update TTL, delete` | `get` (tahu ID); `update` atomic join saja | Sama | Sama | Ditolak |
| `publicPortals/{tenantId}` (root) | `get, create, update, delete` | `get` saja | `get` saja | `get` saja | `get` saja (`list: false`) |
| `publicPortals/{tenantId}/entries/{entryId}` | `get, list, create, update, delete` | `get, list, create, update, delete` | `get, list, create, update, delete` | `get, list` (**write/delete ditolak**) | `get` per `entryId` saja |
| `tenants/{tenantId}/users/{id}` | CRUD | CRUD | **DITOLAK** | **DITOLAK** | Ditolak |
| `tenants/{tenantId}/auditLogs/{id}` | CRUD | `read, create` (`update/delete` ditolak) | **`create` saja** (`read/update/delete` ditolak) | **DITOLAK** | Ditolak |
| `tenants/{tenantId}/payrollRecords/{id}` | CRUD | CRUD | **DITOLAK** | `read` saja | Ditolak |
| `tenants/{tenantId}/settings/{id}`, `chartOfAccounts/{id}`, `suppliers/{id}` | CRUD | CRUD | `read` saja (`write` ditolak) | `read` saja (`write` ditolak) | Ditolak |
| `tenants/{tenantId}/keuanganKoperasi/{id}` | CRUD | CRUD | `read, create, update` (**`delete` ditolak**) | `read` saja | Ditolak |
| `tenants/{tenantId}/pendaftar/{id}` | CRUD | CRUD | CRUD | `read` saja | `create` tervalidasi (`isValidPublicPendaftar`) |
| 33 koleksi operasional harian lainnya | CRUD | CRUD | CRUD | `read` saja | Ditolak |
| Storage `/tenants/{tenantId}/psb/{fileName}` | `get, list, delete` | `get, list, delete` | `get, list, delete` | `get, list` (**`delete` ditolak**) | `create` only (`<=5MB`, allowlist MIME) |

---

## 3) Langkah Uji Manual Wajib Sebelum Produksi Penuh

1. **Uji `owner` & Legacy Member**:
   - Login sebagai `owner` -> pastikan seluruh sync, undangan ber-role, cleanup undangan, ubah role, dan cabut akses bekerja normal.
   - Uji akun anggota lama (`memberLinks` tanpa `role` atau hanya di `metadata/members`) -> pastikan masih resolved sebagai `admin` dan tetap dapat membaca/menulis semua koleksi operasional.
2. **Uji `staff` (Akses Terbatas + Cross-Collection)**:
   - Pair akun ke-2 dengan undangan ber-role `staff`.
   - Verifikasi `staff` **bisa** CRUD data santri/tagihan/pembayaran/koperasi/`keuanganKoperasi` (create+update) + `create` `auditLogs`, serta **bisa** sinkronisasi `entries` Portal Wali.
   - Verifikasi `staff` **ditolak** (di UI & server) saat mencoba membaca/menulis `users` & `payrollRecords`, mengubah `settings`/`chartOfAccounts`/`suppliers`, atau menghapus `keuanganKoperasi`/`auditLogs`, tanpa merusak sync tabel lain.
   - Uji login Google `staff` di perangkat baru ketika `db.users` masih kosong -> fallback login terverifikasi berhasil tanpa mengunduh `tenants/{id}/users`.
3. **Uji `viewer` (Mode Baca-Saja Permanen)**:
   - Pair akun ke-3 dengan undangan ber-role `viewer`.
   - Verifikasi banner biru/kuning baca-saja tampil, mutasi lokal pada data operasional diblokir, `Upload Data` dinonaktifkan, dan tulis langsung ke Firestore (`santri`, `auditLogs`, `publicPortals/entries`) atau hapus file Storage PSB ditolak server (`permission-denied`).
4. **Uji Anti-Eskalasi Hak Akses (`C4`)**:
   - Uji dari konsol/skrip bahwa akun `staff` atau `viewer` **ditolak** saat mencoba memodifikasi `memberLinks/{uid}.role` menjadi `'admin'`, menghapus field `role`, atau membuat `tenantInvites`.
5. **Uji Pencabutan Akses & Downgrade Runtime**:
   - Sebagai `owner`, ubah role akun ke-2 dari `admin` -> `viewer` atau klik **Cabut akses anggota** saat akun ke-2 sedang aktif.
   - Pastikan banner/state klien akun ke-2 langsung berpindah ke read-only/revoked dan write berikutnya ditolak server.
6. **Uji Form Publik PSB & Portal Wali Tanpa Login**:
   - Kirim pendaftar baru + lampiran tanpa login -> berhasil masuk `pendaftar` & Storage, namun `get`/`list` koleksi tenant tetap ditolak.

---

## 4) Checklist Uji Firebase Emulator Suite (Tanpa Menambah Dependensi Repo)

Karena repositori ini tidak memasang `@firebase/rules-unit-testing` di `package.json`, jalankan emulator pada mesin dengan Node.js + Java 17+:

```bash
# 1. Pastikan Java & Firebase CLI tersedia
java -version
firebase --version

# 2. Jalankan emulator Firestore & Storage memakai rules repo
firebase emulators:start --only firestore,storage
```

Atau jalankan skrip verifikasi eksternal dari direktori terpisah di luar repo (`npm init -y && npm i @firebase/rules-unit-testing firebase`):

```bash
firebase emulators:exec --only firestore,storage "node /path/to/verify-esantri-rules.mjs"
```

Skenario minimum yang harus diuji di emulator script:
- `assertSucceeds` / `assertFails` untuk seluruh 41 koleksi pada matriks `owner`, `admin`, `legacyMember`, `staff`, `viewer`, `revoked`, dan `unauthenticated`.
- `assertSucceeds` untuk `writeBatch` 450 dokumen pada 1 `tenantId` oleh `owner`, `staff`, dan `legacyMember` (memverifikasi batas `get()`/`exists()` tidak terlampaui).
- `assertFails` saat `staff`/`viewer` mencoba mengubah `memberLinks/{uid}.role`, membuat `tenantInvites`, menulis `users`/`settings`, atau menulis ke koleksi tak dikenal `tenants/{id}/arbitrary/1`.
- `assertSucceeds` untuk `pendaftar` public `create` valid dan `assertFails` untuk field terlarang / `status != 'Baru'`.
- `assertFails` saat `viewer` mencoba `storage.ref('tenants/t1/psb/file.pdf').delete()`.

---

## 5) Ringkasan Hasil Uji Manual

- Project ID:
- Waktu deploy:
- Commit hash:
- Penguji:
- Hasil akhir:
  - [ ] Lulus seluruh 6 langkah uji manual dengan akun ke-2 & ke-3
  - [ ] Lulus uji Firebase Emulator Suite (opsional / staging)
  - [ ] `ROLE_ENFORCEMENT_ACTIVE` siap / telah diaktifkan
