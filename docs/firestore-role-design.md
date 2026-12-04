# Desain Penegakan Role Firestore Bertahap (eSantri-Web)

Dokumen ini menjelaskan arsitektur penegakan batas akses di Cloud Firestore dalam dua tahap:
- **Tahap 3a (Aktif pada `firestore.rules`)**: Pemisahan tegas **Pemilik Tenant (`owner`)** vs **Anggota Tenant (`member`)**.
- **Tahap 3b (Kerangka Skema Aktif, Pembatasan Koleksi Masih Rencana)**: Skema `role` (`admin` | `staff` | `viewer`) pada `tenantInvites` & `metadata/memberLinks/{userId}` serta fungsi `memberRole(tenantId)` di `firestore.rules`.

---

## 1. Daftar Koleksi Tenant Aktual (`TABLES_TO_SYNC`)

Sumber kebenaran: `TABLES_TO_SYNC` pada `services/firebaseRealtimeRuntime.ts` (total 41 tabel di bawah path `tenants/{tenantId}/{collectionName}`):

1. **Kesiswaan & PSB**: `santri`, `pendaftar`, `digitalAssets`
2. **Keuangan & Akuntansi**: `tagihan`, `pembayaran`, `saldoSantri`, `transaksiSaldo`, `transaksiKas`, `chartOfAccounts`, `payrollRecords`
3. **Koperasi & Inventaris Barang**: `produkKoperasi`, `transaksiKoperasi`, `riwayatStok`, `keuanganKoperasi`, `pendingOrders`, `diskon`, `suppliers`, `pembayaranHutang`, `warehouses`, `stockTransfers`
4. **Akademik & Tahfizh**: `raporRecords`, `absensi`, `jurnalMengajar`, `tahfizh`, `calendarEvents`, `jadwalPelajaran`, `arsipJadwal`, `jadwalUjian`, `piketSchedules`
5. **Perpustakaan, Kesehatan, BK, Surat, Sarpras, Keamanan**: `buku`, `sirkulasi`, `obat`, `kesehatanRecords`, `bkSessions`, `bukuTamu`, `inventaris`, `suratTemplates`, `arsipSurat`
6. **Sistem & Administrasi**: `users`, `auditLogs`, `settings`

Selain `TABLES_TO_SYNC`, terdapat dokumen struktural:
- `tenants/{tenantId}` (dokumen induk)
- `tenants/{tenantId}/metadata/members` (daftar `uids` legacy)
- `tenants/{tenantId}/metadata/memberLinks/{userId}` (tautan pairing v2)
- `tenantInvites/{inviteId}` (undangan pairing sekali pakai)
- `publicPortals/{tenantId}` & `publicPortals/{tenantId}/entries/{entryId}` (Portal Wali & konfigurasi publik)

---

## 2. Usulan Pemetaan Koleksi -> Role (Untuk Fase Penegakan Berikutnya)

| Role | Deskripsi | Hak Baca (`get`, `list`) | Hak Tulis (`create`, `update`, `delete`) |
| --- | --- | --- | --- |
| `owner` (`request.auth.uid == tenantId`) | Pemilik utama proyek/tenant | Seluruh koleksi tenant + `metadata/*` + `tenantInvites` + `publicPortals` | Penuh termasuk dokumen induk `tenants/{tenantId}`, `metadata/members`, `memberLinks/*`, `tenantInvites`, `publicPortals/{tenantId}` root, `settings`, `users` |
| `admin` (termasuk fallback legacy tanpa `role`) | Wakil admin / operator penuh | Seluruh 41 koleksi operasional tenant + `memberLinks` + `publicPortals/entries` | Seluruh 41 koleksi operasional (termasuk `users`, `settings`, `pendaftar`) + `publicPortals/entries` |
| `staff` | Staff operasional harian | Seluruh koleksi operasional non-konfigurasi sensitif (atau dibatasi sesuai fase) | Tulis pada data operasional (`santri`, `tagihan`, `pembayaran`, `saldoSantri`, `transaksiSaldo`, `transaksiKas`, `pendaftar`, `absensi`, `raporRecords`, `jurnalMengajar`, `tahfizh`, `buku`, `sirkulasi`, `obat`, `kesehatanRecords`, `bkSessions`, `bukuTamu`, `inventaris`, `produkKoperasi`, `transaksiKoperasi`, `riwayatStok`, `pendingOrders`, `suratTemplates`, `arsipSurat`, `digitalAssets`, `auditLogs`, `publicPortals/entries`); **blokir** tulis `users`, `settings`, `payrollRecords`, `chartOfAccounts`, `keuanganKoperasi` |
| `viewer` | Pemantau / pimpinan baca-saja | Seluruh koleksi operasional (kecuali `users` jika diputuskan terisolasi) | **Ditolak semua tulis** di koleksi tenant & `publicPortals/entries` (lebih aman ditolak total termasuk `auditLogs` untuk `viewer`) |

---

## 3. Risiko & Tantangan Implementasi

1. **Sinkronisasi Otomatis Seluruh 41 Tabel di `startFirebaseSync()`**:
   - `services/firebaseRealtimeRuntime.ts` memasang listener `onSnapshot` dan Dexie hooks (`creating`/`updating`/`deleting`) pada **semua** `TABLES_TO_SYNC` sekaligus.
   - Jika `viewer` atau `staff` menjalankan proses lokal yang menyentuh tabel terlarang (misalnya `settings`, `users`, atau `auditLogs` otomatis saat login/migrasi lokal), Firestore akan mengembalikan `permission-denied` pada listener atau write queue dan memicu `handleFirestoreError` yang saat ini melempar error keras.
2. **Operasi Lintas-Koleksi (Cross-Collection Writes)**:
   - Contoh nyata: pembayaran SPP atau transaksi Koperasi dapat menulis ke `pembayaran`/`transaksiKoperasi` **sekaligus** memutakhirkan `transaksiKas`, `saldoSantri`, dan `auditLogs`. Jika `staff` boleh menulis POS/tagihan tetapi dilarang menulis `transaksiKas` atau `auditLogs`, sinkronisasi parsial akan gagal separuh dan menyebabkan ketidaksinkronan cloud vs lokal.
3. **Pengguna Lokal vs Akun Google Firebase**:
   - Satu perangkat bisa login Google sebagai akun `staff` di Firebase, namun di dalam aplikasi lokal eSantri tetap memiliki akun user lokal (`db.users`) dengan izin berbeda (`User.role` & `permissions`). Tanpa sinkronisasi yang konsisten antara role Firebase (`memberLinks.role`) dan UI lokal, pengguna akan bingung ketika tombol di UI aktif tetapi write Firestore ditolak.
4. **Kompatibilitas Anggota & Undangan Lama**:
   - Anggota yang paired sebelum pembaruan ini memiliki dokumen `memberLinks/{uid}` **tanpa** field `role`, atau terdaftar hanya di `metadata/members.uids`. Karena itu, `memberRole(tenantId)` di `firestore.rules` **wajib** mempertahankan fallback ke `'admin'` agar sinkronisasi anggota lama tidak terputus mendadak saat rules di-deploy.

---

## 4. Rencana Migrasi Bertahap Sebelum Penegakan Koleksi Diaktifkan

1. **Fase 1 (Selesai di Tahap 3a & 3b saat ini)**:
   - Terapkan pembatasan `owner` vs `member` pada resource struktural (`tenants/{tenantId}` root, `publicPortals/{tenantId}` root, `metadata/members`, `tenantInvites`, `memberLinks` milik orang lain).
   - Tambahkan field opsional `role` (`admin` | `staff` | `viewer`) pada `tenantInvites` & `memberLinks`, dengan fallback `'admin'` untuk dokumen legacy.
   - Sediakan UI pemilihan role undangan dan pencabutan akses anggota bagi pemilik tenant.
2. **Fase 2 (Persiapan Klien — Sebelum Rules Koleksi Diaktifkan)**:
   - Tambahkan deteksi `currentMemberRole` di `FirebaseRealtimeRuntime`: jangan pasang write hook Dexie untuk tabel yang read-only bagi role tersebut, serta hentikan/peringatkan write ke `auditLogs`/`settings` untuk `viewer`.
   - Tangani error `permission-denied` per tabel secara non-fatal di `onSnapshot` dan antrean sync agar tidak merusak seluruh sesi sync.
   - Pastikan pemilik tenant meninjau daftar anggota di Pengaturan > Sinkronisasi Cloud dan memperbarui/mencabut akses jika ada anggota yang seharusnya bukan `admin`.
3. **Fase 3 (Aktivasi Penegakan Koleksi di `firestore.rules`)**:
   - Setelah versi aplikasi klien Fase 2 terpasang merata, perbarui `match /{collectionName}/{docId}` dan `match /pendaftar/{pendaftarId}` untuk memakai `memberRole(tenantId) in ['owner', 'admin', ...]`.
   - Uji menyeluruh di Firebase Emulator Suite untuk skenario cross-collection (`staff`, `viewer`, `admin`, legacy member tanpa `role`).
   - Deploy `firestore.rules` secara sinkron dengan rilis aplikasi klien terkait.
