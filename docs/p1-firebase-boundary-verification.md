# P1 Firebase Boundary Verification

Dokumen ini dipakai untuk menutup item P1 yang butuh verifikasi environment nyata Firebase:

- deploy `firestore.rules`
- uji alur `invite -> join tenant`
- uji boundary `portal publik`
- uji pairing staff di perangkat baru

## 1) Persiapan

Prasyarat:

- project Firebase produksi/staging sudah aktif
- akun owner tenant dan akun staff penguji tersedia
- CLI Firebase login (`firebase login`) pada mesin penguji

Perintah deploy rules (Firestore & Storage):

```bash
firebase deploy --only firestore:rules,storage
```

> **Catatan Keamanan (Batasan yang diketahui):** Tanpa penegakan *role* di Firestore, setiap anggota tenant yang sudah paired dapat membaca/menulis seluruh koleksi tenant tersebut. Untuk endpoint publik PSB (`/tenants/{tenantId}/pendaftar` & `/tenants/{tenantId}/psb/{fileName}`), aktifkan **Firebase App Check (reCAPTCHA v3/Enterprise)** secara manual di Firebase Console setelah pengujian selesai.

Catat:

- Project ID:
- Waktu deploy:
- Commit hash:

## 2) Checklist Verifikasi

### A. Invite -> Join Tenant

1. Owner membuat invite dari aplikasi (ID acak CSPRNG >= 128-bit, batas kedaluwarsa <= 24 jam).
2. Staff join menggunakan invite valid (batch atomik membuat `memberLinks/{uid}` sekaligus menandai `usedBy` dan `usedAt`).
3. Percobaan pemakaian ulang (`joinTenant` kedua dengan kode yang sama oleh akun lain) **ditolak**.
4. Invite kedaluwarsa atau perpanjangan `expiresAt > 24 jam` ditolak.
5. `update` pada `memberLinks/{uid}` yang mencoba mengubah `uid`, `inviteId`, atau `joinedAt` ditolak.
6. Staff hanya mendapat akses tenant yang diundang.

Status:

- [ ] Lulus
- [ ] Gagal

Catatan:

### B. Portal Publik Boundary

1. Buka portal publik tanpa login.
2. Pastikan data yang tampil hanya dari path `publicPortals/{tenantId}`.
3. Pastikan data internal tenant tidak bisa terbaca publik.

Status:

- [ ] Lulus
- [ ] Gagal

Catatan:

### C. Pairing Staff Perangkat Baru

1. Staff login di perangkat baru.
2. Lakukan pairing/sync sesuai flow aplikasi.
3. Pastikan data yang tersinkron mengikuti role/permission staff.
4. Pastikan staff tidak bisa mengakses path tenant lain.

Status:

- [ ] Lulus
- [ ] Gagal

Catatan:

## 3) Bukti Uji Minimal

- Screenshot invite berhasil dibuat
- Screenshot join staff berhasil
- Screenshot akses ditolak untuk data tenant lain (jika diuji)
- Screenshot portal publik
- Potongan log error jika ada kegagalan

## 4) Uji Rules Lokal dengan Firebase Emulator (Opsional, Tanpa Menambah Dependensi Repo)

Karena repo tidak menyertakan dependensi emulator di `package.json`, pengembang dapat menjalankan **Firebase Emulator Suite** secara manual menggunakan Firebase CLI global:

1. Pastikan `firebase-tools` (`firebase --version`) dan Java (JRE 11+) terpasang di mesin lokal.
2. Jalankan emulator Firestore & Storage yang otomatis membaca `firebase.json`, `firestore.rules`, dan `storage.rules` di root repo:
   ```bash
   firebase emulators:start --only firestore,storage
   ```
3. Atau jalankan skrip uji eksternal (dari folder terpisah di luar repo yang menginstal `@firebase/rules-unit-testing`) menggunakan:
   ```bash
   firebase emulators:exec --only firestore,storage "node /path/to/external-rules-test.mjs"
   ```
4. Verifikasi skenario kunci pada emulator:
   - `tenantInvites` tidak bisa dipakai dua kali, tidak bisa dibuat/diperpanjang `> 24 jam`, dan `memberLinks` gagal dibuat tanpa menandai undangan secara atomik.
   - `memberLinks` menolak perubahan `uid`, `inviteId`, `joinedAt`, atau penambahan field asing.
   - `publicPortals/{tenantId}/entries/{entryId}` menolak field di luar allowlist `hasOnly`.

## 5) Ringkasan Hasil

- Verifikasi tanggal:
- Penguji:
- Hasil akhir:
  - [ ] Siap tutup P1
  - [ ] Perlu perbaikan lanjutan

