# Desain & Implementasi Penegakan Role Firestore Bertahap (eSantri-Web)

Dokumen ini menjelaskan arsitektur penegakan batas akses di Cloud Firestore dan Firebase Storage:
- **Tahap 3a (Baseline `d40b80f`)**: Pemisahan **Pemilik Tenant (`owner`)** vs **Anggota Tenant (`member`)** pada dokumen struktural (`tenants/{tenantId}`, `metadata/members`, `memberLinks/{otherUid}`, `tenantInvites`, `publicPortals/{tenantId}`).
- **Tahap 3b (Baseline `d40b80f`)**: Skema `role` (`admin` | `staff` | `viewer`) pada `tenantInvites` & `metadata/memberLinks/{userId}` serta fungsi `memberRole(tenantId)` dengan fallback legacy -> `'admin'`.
- **Bagian B (Klien Siap Role)**: `services/firebaseRolePolicy.ts`, `firebaseRealtimeRuntime.ts`, `Login.tsx`, `FirebaseRoleBanner.tsx`, sanitasi `aiConfig` API keys, penegakan `viewer` read-only lokal, dan penanganan `permission-denied` non-fatal.
- **Bagian C (`firestore.rules` & `storage.rules`)**: Penegakan role per koleksi di server secara eksplisit untuk seluruh 41 koleksi `TABLES_TO_SYNC` + `publicPortals/{tenantId}/entries` + hapus berkas Storage PSB.

---

## 1. Daftar Koleksi Tenant Aktual (`TABLES_TO_SYNC`)

Sumber kebenaran tunggal: `FIREBASE_SYNC_TABLES` pada `services/firebaseRolePolicy.ts` dan `TABLES_TO_SYNC` pada `services/firebaseRealtimeRuntime.ts` (total **41** tabel di bawah `tenants/{tenantId}/{collectionName}`):

1. **Kesiswaan & PSB (3)**: `santri`, `pendaftar` *(aturan khusus: public validated create)*, `digitalAssets`
2. **Keuangan & Akuntansi (7)**: `tagihan`, `pembayaran`, `saldoSantri`, `transaksiSaldo`, `transaksiKas`, `chartOfAccounts`, `payrollRecords`
3. **Koperasi & Inventaris Barang (10)**: `produkKoperasi`, `transaksiKoperasi`, `riwayatStok`, `keuanganKoperasi`, `pendingOrders`, `diskon`, `suppliers`, `pembayaranHutang`, `warehouses`, `stockTransfers`
4. **Akademik & Tahfizh (9)**: `raporRecords`, `absensi`, `jurnalMengajar`, `tahfizh`, `calendarEvents`, `jadwalPelajaran`, `arsipJadwal`, `jadwalUjian`, `piketSchedules`
5. **Perpustakaan, Kesehatan, BK, Surat, Sarpras, Keamanan (9)**: `buku`, `sirkulasi`, `obat`, `kesehatanRecords`, `bkSessions`, `bukuTamu`, `inventaris`, `suratTemplates`, `arsipSurat`
6. **Sistem & Administrasi (3)**: `users`, `auditLogs`, `settings`

Koleksi non-sync / struktural:
- `tenants/{tenantId}` (dokumen induk)
- `tenants/{tenantId}/metadata/members` (daftar `uids` legacy)
- `tenants/{tenantId}/metadata/memberLinks/{userId}` (tautan pairing v2 dengan field opsional `role`)
- `tenantInvites/{inviteId}` (undangan pairing sekali pakai ber-TTL maks 24 jam)
- `publicPortals/{tenantId}` & `publicPortals/{tenantId}/entries/{entryId}` (Portal Wali & konfigurasi publik)
- Storage: `tenants/{tenantId}/psb/{fileName}` (lampiran PSB)

---

## 2. Matriks Koleksi -> Role (Aktif di Bagian B & Bagian C)

| Kategori / Koleksi | `owner` (`uid == tenantId`) | `admin` (termasuk legacy tanpa `role`) | `staff` | `viewer` | Publik (Tanpa Login / Non-Anggota) |
| --- | --- | --- | --- | --- | --- |
| `tenants/{tenantId}` root & `metadata/members` | Read + Write | `get` / `read` saja | `get` / `read` saja | `get` / `read` saja | Ditolak |
| `metadata/memberLinks/{uid}` | Read + Write + Ubah Role + Delete siapa saja | Read/List; `update` self (tidak bisa ubah `uid/inviteId/joinedAt/role`); `delete` self | Sama dengan `admin` (tidak bisa ubah `role`) | Sama dengan `admin` (tidak bisa ubah `role`) | `get` ditolak (kecuali `uid == userId` terauth) |
| `tenantInvites/{inviteId}` | `get, list, create, update TTL, delete` | `get` (jika tahu ID); `update` atomic join saja; `list/create/delete` ditolak | Sama dengan `admin` | Sama dengan `admin` | Ditolak |
| `publicPortals/{tenantId}` root | `get` + `create, update, delete` | `get` saja (Write ditolak) | `get` saja (Write ditolak) | `get` saja (Write ditolak) | `get` saja (`list: false`) |
| `publicPortals/{tenantId}/entries/{entryId}` | `get, list, create, update, delete` | `get, list, create, update, delete` | `get, list, create, update, delete` | `get, list` saja (**write/delete ditolak**) | `get` per `entryId` saja |
| `users` | `read + create/update/delete` | `read + create/update/delete` | **DITOLAK (read & write)** | **DITOLAK (read & write)** | Ditolak |
| `auditLogs` | `read + create/update/delete` | `read + create` (`update/delete` ditolak) | **`create` saja** (`read/update/delete` ditolak) | **DITOLAK (read & write)** | Ditolak |
| `payrollRecords` | `read + create/update/delete` | `read + create/update/delete` | **DITOLAK (read & write)** | `read` saja (`write` ditolak) | Ditolak |
| `settings`, `chartOfAccounts`, `suppliers` | `read + create/update/delete` | `read + create/update/delete` | `read` saja (`write` ditolak) | `read` saja (`write` ditolak) | Ditolak |
| `keuanganKoperasi` | `read + create/update/delete` | `read + create/update/delete` | `read + create + update` (**`delete` ditolak**) | `read` saja (`write` ditolak) | Ditolak |
| `pendaftar` | `read + create/update/delete` | `read + create/update/delete` | `read + create/update/delete` | `read` saja (`update/delete` ditolak; `create` hanya via validasi publik) | `create` tervalidasi saja (`isValidPublicPendaftar`) |
| 33 koleksi operasional lainnya (`santri`, `tagihan`, `pembayaran`, `transaksiKas`, `produkKoperasi`, `transaksiKoperasi`, `pembayaranHutang`, `diskon`, `warehouses`, `stockTransfers`, akademik, perpus, UKS, BK, sarpras, surat) | `read + create/update/delete` | `read + create/update/delete` | `read + create/update/delete` | `read` saja (`write` ditolak) | Ditolak |
| Koleksi tak dikenal di bawah `tenants/{tenantId}/{unknown}` | Ditolak (`isKnownSyncCollection`) | Ditolak | Ditolak | Ditolak | Ditolak |
| Storage `/tenants/{tenantId}/psb/{fileName}` | `get, list, delete` | `get, list, delete` | `get, list, delete` | `get, list` (**`delete` ditolak**) | `create` only (`<=5MB`, allowlist MIME) |

> **Catatan Sanitasi `settings` (Bagian B2(ii))**: Saat menyinkronkan `settings` ke cloud atau ekspor plain JSON, `aiConfig.openaiApiKey`, `aiConfig.geminiApiKey`, `aiConfig.openrouterApiKey`, dan rahasia backend/cloud lainnya dibersihkan oleh `sanitizeSettingsForExternalSync()`, lalu dipertahankan dari perangkat lokal melalui `mergeSettingsPreservingLocalSecrets()`.

---

## 3. Analisis Biaya & Batas Evaluasi `get()`/`exists()` Firestore Rules (Butir C3)

Cloud Firestore Security Rules membatasi panggilan akses dokumen lintas dokumen (`get()`, `exists()`, `getAfter()`, `existsAfter()`) sebanyak:
- **Maksimum 10 panggilan unik** per permintaan tunggal (`get`, `list`, `create`, `update`, `delete`).
- **Maksimum 20 panggilan unik** di seluruh satu batch atomik (`writeBatch`, maks 450–500 dokumen) atau `transaction`.

Dampak pada `firestore.rules` saat ini:
1. **Pemilik Tenant (`request.auth.uid == tenantId`)**:
   - `memberRole(tenantId)` melakukan short-circuit pada `tenantOwner(tenantId)` sebelum `hasMemberLink` atau `hasLegacyMemberAccess`.
   - Biaya `get()`/`exists()`: **0 dokumen** untuk single request maupun batch 450 dokumen (termasuk `cleanupTenantInvites` & `pushAllToFirebase`).
2. **Anggota dengan `metadata/memberLinks/{uid}`**:
   - Seluruh operasi dalam satu request atau satu `writeBatch` milik tenant yang sama merujuk **path dokumen identitas yang identik**: `/tenants/$(tenantId)/metadata/memberLinks/$(request.auth.uid)`.
   - Mesin evaluasi Firestore Rules men-cache hasil `exists()` dan `get()` berdasarkan path dokumen yang sama dalam satu evaluasi request/batch.
   - Selain itu, aturan `match /{collectionName}/{docId}` memanggil `memberRole(tenantId)` **satu kali** dan meneruskan string hasilnya ke helper murni (`canReadCollectionWithRole(role, collectionName)`, dst.), sehingga tidak ada duplikasi pemanggilan fungsi role per klausa aturan.
   - Biaya dokumen berbeda per permintaan/batch 450 dokumen pada satu `tenantId`: **1 dokumen** (`memberLinks/{uid}`), jauh di bawah batas 10 (single) dan 20 (batch).
3. **Anggota Legacy (`metadata/members.uids` tanpa `memberLinks`)**:
   - Mengecek `exists(memberLinks/{uid})` (miss, 1 lookup) + `exists/get(metadata/members)` (1 lookup) = **2 dokumen berbeda** dalam satu request/batch 450 dokumen — tetap aman di bawah batas 10 dan 20.
4. **Batasan yang Wajib Dijaga di Klien**:
   - Jangan pernah menggabungkan penulisan ke **lebih dari 10 `tenantId` berbeda** dalam satu `writeBatch` dari akun non-owner (saat ini seluruh batch di `firebaseRealtimeRuntime.ts` dan `firebasePairingRuntime.ts` selalu terisolasi ke satu `pairedTenantId` / `ownerUid`).

---

## 4. Pencegahan Eskalasi Hak Akses (Butir C4)

1. **`users` & `settings`**: `staff` dan `viewer` diblokir menulis `users` maupun `settings` (tidak dapat membuat user Admin lokal di cloud, tidak dapat mengubah `cloudSyncConfig` / `e2eeConfig` / `psbConfig` tenant). `staff` juga diblokir membaca `users` dan `payrollRecords`.
2. **`memberLinks/{userId}`**:
   - Hanya `tenantOwner(tenantId)` yang dapat mengubah `role` anggota lain atau menurunkan/menaikkan role.
   - Anggota yang melakukan `update` pada `memberLinks/{request.auth.uid}` wajib menjaga `uid`, `inviteId`, `joinedAt`, dan `role` identik dengan `resource.data` (termasuk melarang penghapusan field `role` jika sebelumnya ada, agar tidak memicu fallback legacy `'admin'`).
   - Pada `create`, `role` wajib sama persis dengan `tenantInvites/{inviteId}.role` (atau tanpa `role` / `'admin'` jika undangan lama tidak memiliki `role`).
3. **`tenantInvites/{inviteId}`**: Hanya `tenantOwner` (`ownerUid == request.auth.uid && tenantId == request.auth.uid`) yang boleh membuat, mendaftar, memperbarui TTL, atau menghapus undangan. Anggota biasa (`admin`/`staff`/`viewer`) hanya dapat melakukan atomic redeem (`usedBy`/`usedAt`) pada undangan yang sudah tahu ID-nya.
4. **`auditLogs`**: `admin` dan `staff` hanya `create` (append-only); hanya `owner` yang dapat `update`/`delete` log audit.
5. **Koleksi tak dikenal**: Ditolak oleh `isKnownSyncCollection(collectionName)` agar tidak ada koleksi bayangan (`tenants/{id}/backdoor/{doc}`) yang lolos aturan.
