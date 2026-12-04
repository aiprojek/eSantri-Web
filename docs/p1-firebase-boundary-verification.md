# P1 Firebase Boundary Verification

Dokumen ini dipakai untuk memverifikasi boundary keamanan Firebase (`firestore.rules` & `storage.rules`) secara nyata:

- deploy `firestore.rules`
- uji alur `invite -> join tenant` (single-use + role)
- uji boundary `owner` vs `member` (Tahap 3a) & kompatibilitas `role` (Tahap 3b)
- uji boundary `portal publik`
- uji pencabutan akses anggota & pembersihan undangan lama

## 1) Persiapan & Peringatan Rilis Sinkron

> **PENTING — RILIS SINKRON:** Pastikan **versi aplikasi klien terbaru** sudah tersedia/digunakan sebelum atau bersamaan dengan deploy `firestore.rules` baru agar perubahan pembatasan `publicPortals/{tenantId}` root (khusus pemilik tenant) dan skema `role` pada undangan/memberLinks berjalan mulus tanpa error mentah pada anggota. **Uji terlebih dahulu memakai akun kedua (non-pemilik)** sebelum mengaktifkan di produksi penuh.

Prasyarat:

- project Firebase produksi/staging sudah aktif
- akun **owner tenant** dan **akun anggota (non-pemilik) penguji** tersedia
- CLI Firebase login (`firebase login`) pada mesin penguji

Perintah deploy rules (Firestore & Storage):

```bash
firebase deploy --only firestore:rules,storage
```

> **Catatan Keamanan (Batasan yang diketahui):**
> - **Tahap 3a (Aktif):** `owner` vs `member` sudah ditegakkan untuk dokumen induk `tenants/{tenantId}`, `metadata/members`, `metadata/memberLinks/{otherUid}`, `tenantInvites`, dan `publicPortals/{tenantId}` root.
> - **Tahap 3b (Kerangka):** Field `role` (`admin`, `staff`, `viewer`) dan helper `memberRole(tenantId)` sudah aktif pada skema `tenantInvites` & `memberLinks` (dengan fallback `'admin'` untuk dokumen lama tanpa `role`), namun **pembatasan per koleksi data operasional belum diaktifkan** di `firestore.rules` (lihat `docs/firestore-role-design.md`). Anggota yang sudah paired masih dapat membaca/menulis 41 koleksi operasional tenant.
> - Untuk endpoint publik PSB (`/tenants/{tenantId}/pendaftar` & `/tenants/{tenantId}/psb/{fileName}`), aktifkan **Firebase App Check (reCAPTCHA v3/Enterprise)** di Firebase Console.

## 2) Matriks Izin Sebelum vs Sesudah (Tahap 3a + 3b)

| Path Firestore | Sebelumnya | Sesudah (Owner / `tenantOwner`) | Sesudah (Member / `memberLinks` & legacy) | Sesudah (Publik / Non-anggota) |
| --- | --- | --- | --- | --- |
| `tenants/{tenantId}` (root) | `isTenantMember` (read & write) | `get` + `create, update, delete` | **`get` saja; `create/update/delete` DITOLAK** | Ditolak semua |
| `tenants/{tenantId}/metadata/members` | Read member, write owner | `read` + `write` | `read` saja (`write` ditolak) | Ditolak semua |
| `tenants/{tenantId}/metadata/memberLinks/{uid}` | Read/list member; create self via invite; update/delete owner atau self (3 field immutable) | `get, list, update (boleh ubah role), delete` siapa saja | `get, list`; `create` self (warisi `role` invite); `update` self (tidak bisa ubah `uid/inviteId/joinedAt/role`); `delete` milik sendiri saja (**milik orang lain ditolak**) | Ditolak semua (`get` ditolak jika bukan `userId`/member) |
| `tenants/{tenantId}/pendaftar/{id}` | Public validated create; member CRUD | CRUD | CRUD | `create` tervalidasi saja |
| `tenants/{tenantId}/{collectionName}/{docId}` | `isTenantMember` CRUD | CRUD | CRUD (belum dibatasi per role pada Tahap 3b) | Ditolak semua |
| `tenantInvites/{inviteId}` | Auth `get`, owner `list/create/delete`, update TTL/join atomic | `get, list, create (opsional role), update TTL, delete` | `get` (tahu ID); `update` **hanya** menandai `usedBy/usedAt` atomik saat join (**tidak bisa ubah `role`**); `list/create/delete` ditolak | Ditolak semua |
| `publicPortals/{tenantId}` (root) | `get` publik; `isTenantMember` write/delete | `get` + **`create, update, delete` khusus owner** | **`create/update/delete` DITOLAK** | `get` saja (`list: false`) |
| `publicPortals/{tenantId}/entries/{entryId}` | `get` publik; `isTenantMember` list/write/delete | `get, list, create, update, delete` | `get, list, create, update, delete` (skema `hasOnly`) | `get` per `entryId` saja |

## 3) Langkah Uji Manual (Minimal 5 Langkah Wajib Sebelum Deploy Rules Penuh)

1. **Uji Pembatasan Root & Koleksi Anggota (Akun Ke-2 / Member):**
   - Login dengan akun ke-2 yang sudah join ke tenant owner.
   - Pastikan sinkronisasi data operasional (santri/tagihan) dan sinkronisasi entri Portal Wali (`entries`) tetap berhasil dengan catatan bahwa profil utama portal hanya diperbarui oleh pemilik.
   - Verifikasi bahwa akun anggota **ditolak** saat mencoba menghapus `tenants/{tenantId}`, mengubah `metadata/members`, mengubah `publicPortals/{tenantId}` root, atau menghapus/mengubah `memberLinks/{uidOrangLain}`.
2. **Uji Undangan Ber-Role & Kompatibilitas Undangan/Member Lama:**
   - Sebagai owner, buat kode pairing baru dengan role `staff` -> join dengan akun ke-2 -> pastikan `memberLinks/{uid}` tercatat `role: 'staff'`.
   - Pastikan akun anggota lama (yang `memberLinks` tidak memiliki field `role`) tetap bisa sinkronisasi normal tanpa terblokir.
3. **Uji Anti-Replay & Pembersihan Undangan Lama:**
   - Pastikan kode undangan yang sudah dipakai gagal dipakai akun ke-3.
   - Klik **"Bersihkan undangan lama"** di Pengaturan > Sinkronisasi Cloud dan pastikan undangan terpakai/kedaluwarsa terhapus sementara undangan aktif tetap bertahan.
4. **Uji Pencabutan Akses Anggota ("Cabut akses anggota"):**
   - Sebagai owner, cabut akses akun ke-2 lewat tombol **"Cabut akses anggota"** di daftar anggota.
   - Pastikan akun ke-2 langsung menerima `permission-denied` saat mencoba membaca/menulis data tenant.
5. **Uji Portal Publik & E2EE Tanpa Login:**
   - Buka Portal Wali tanpa login; pastikan `get` ke `publicPortals/{tenantId}` dan `entries/{entryId}` berfungsi normal, sementara `list` pada root atau baca koleksi `tenants/{tenantId}/*` tetap ditolak.

## 4) Uji Rules Lokal dengan Firebase Emulator (Opsional, Tanpa Menambah Dependensi Repo)

Karena repo tidak menyertakan dependensi emulator di `package.json`, pengembang dapat menjalankan **Firebase Emulator Suite** secara manual menggunakan Firebase CLI global:

```bash
firebase emulators:start --only firestore,storage
```

Atau dengan skrip uji eksternal (dari folder terpisah di luar repo yang menginstal `@firebase/rules-unit-testing`):

```bash
firebase emulators:exec --only firestore,storage "node /path/to/external-rules-test.mjs"
```

## 5) Ringkasan Hasil Uji Manual

- Project ID:
- Waktu deploy:
- Commit hash:
- Penguji:
- Hasil akhir:
  - [ ] Lulus seluruh 5 langkah uji dengan akun ke-2
  - [ ] Siap produksi
