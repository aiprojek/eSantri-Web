import { exportSyncRoleMatrix } from './firebaseRolePolicy';

/**
 * Skrip Skema SQL & RPC Supabase PostgreSQL untuk Sinkronisasi Real-Time eSantri-Web (Fase S).
 *
 * Arsitektur & Keamanan:
 * - Tabel tetap berawalan `esantri_*`: `esantri_records`, `esantri_tenant_seq`, `esantri_members`, `esantri_invites`.
 * - RLS AKTIF pada seluruh 4 tabel. Peran `anon` TIDAK punya hak baca/tulis/eksekusi data (zero access).
 * - Fungsi helper `esantri_member_role(tenant, uid)` & seluruh RPC memakai `SECURITY DEFINER` +
 *   `SET search_path = public, pg_temp` dan `REVOKE ALL ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated`.
 * - Matriks izin Role × Tabel × Operasi diekspor langsung dari `services/firebaseRolePolicy.ts` (41 tabel × 4 role × 4 op).
 * - Urutan `server_seq` dialokasikan dengan row-lock (`SELECT ... FROM public.esantri_tenant_seq FOR UPDATE`)
 *   sehingga commit transaksi selalu berurutan (bebas commit-order sequence gap milik BIGSERIAL/IDENTITY).
 * - Kode undangan sekali pakai: hash SHA-256 disimpan di `esantri_invites`, masa berlaku maks. 24 jam, klaim atomik.
 *
 * Batas Supabase Free Plan yang dijaga (sumber: dokumentasi resmi supabase.com):
 * - Database Postgres Free: 500 MB per proyek, 5 GB egress/bulan, jeda otomatis bila nonaktif 1 minggu.
 * - Supabase Auth Free: 50.000 MAU/bulan.
 * - PostgREST `db-max-rows`: default 1.000 baris/respons -> RPC `sync_pull_changes` mengembalikan 1 JSONB berpaginasi
 *   dengan batas aman <= 200 baris/tarikan.
 * - Supabase Realtime Free: 200 koneksi konkuren, 100 pesan/detik, Broadcast 256 KB, Postgres Changes 1.024 KB (1 MB).
 *   -> Batas aman ukuran JSON record pada `sync_upsert_batch` adalah 900.000 byte (900 KB) agar tidak terpotong Realtime.
 */

export const CURRENT_SYNC_SUPABASE_SCHEMA_VERSION = 2;

const EMBEDDED_ROLE_MATRIX_JSON = JSON.stringify(exportSyncRoleMatrix().roles);

export const SYNC_SUPABASE_SQL_SETUP = `-- ============================================================================
-- SKEMA SINKRONISASI REAL-TIME SUPABASE POSTGRESQL UNTUK eSANTRI-WEB (v${CURRENT_SYNC_SUPABASE_SCHEMA_VERSION})
-- ============================================================================
-- Jalankan SELURUH skrip ini (idempoten / aman dijalankan ulang) di:
--   Supabase Dashboard > SQL Editor > New Query > Run
--
-- CATATAN KEAMANAN & ISOLASI:
-- 1) Seluruh tabel wajib mengaktifkan RLS. Pengguna anonim (anon) memiliki
--    akses NOL pada tabel data, anggota, undangan, dan allowlist pemilik.
-- 2) Fungsi SECURITY DEFINER mematok search_path = public, pg_temp serta
--    dicabut hak eksekusinya dari PUBLIC dan anon.
-- 3) TIDAK ada penggunaan service_role key pada aplikasi klien.
-- 4) Urutan server_seq dialokasikan via row-lock public.esantri_tenant_seq
--    sehingga bebas celah urutan commit konkurensi (BIGSERIAL gap-free).
-- 5) Pendaftaran Owner dilindungi tabel allowlist public.esantri_tenant_owners (v2).
-- ============================================================================

-- 1. TABEL PENYIMPANAN REKAMAN, PENGGILIRAN SEKUENS, ANGGOTA, UNDANGAN, & ALLOWLIST OWNER
CREATE TABLE IF NOT EXISTS public.esantri_tenant_seq (
  tenant_id TEXT PRIMARY KEY,
  last_seq BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.esantri_tenant_owners (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  max_tenants INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.esantri_records (
  tenant_id TEXT NOT NULL DEFAULT 'default',
  tbl TEXT NOT NULL,
  rec_id TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  server_seq BIGINT NOT NULL,
  last_modified BIGINT NOT NULL,
  deleted BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, tbl, rec_id)
);

CREATE INDEX IF NOT EXISTS idx_esantri_records_tenant_seq
  ON public.esantri_records (tenant_id, server_seq);

CREATE INDEX IF NOT EXISTS idx_esantri_records_tenant_tbl
  ON public.esantri_records (tenant_id, tbl);

CREATE TABLE IF NOT EXISTS public.esantri_members (
  tenant_id TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'staff', 'viewer')),
  label TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_esantri_members_user
  ON public.esantri_members (user_id, tenant_id);

CREATE TABLE IF NOT EXISTS public.esantri_invites (
  invite_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'staff', 'viewer')),
  label TEXT NOT NULL DEFAULT '',
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT chk_esantri_invite_ttl_24h CHECK (expires_at <= created_at + INTERVAL '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_esantri_invites_tenant
  ON public.esantri_invites (tenant_id, expires_at);

-- 2. HAK AKSES TABEL DASAR (FAIL-CLOSED UNTUK ANON & PUBLIC)
REVOKE ALL ON TABLE public.esantri_tenant_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.esantri_tenant_owners FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.esantri_invites FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.esantri_members FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.esantri_records FROM PUBLIC, anon;

GRANT SELECT ON TABLE public.esantri_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.esantri_records TO authenticated;

-- 3. MATRIKS PERAN KANONIKAL & HELPER KEANGGOTAAN (SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.esantri_role_matrix()
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT '${EMBEDDED_ROLE_MATRIX_JSON}'::jsonb;
$$;

REVOKE ALL ON FUNCTION public.esantri_role_matrix() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.esantri_role_matrix() TO authenticated;

CREATE OR REPLACE FUNCTION public.esantri_role_can(
  p_role TEXT,
  p_table TEXT,
  p_op TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (public.esantri_role_matrix() -> p_role -> p_table ->> p_op)::boolean,
    false
  );
$$;

REVOKE ALL ON FUNCTION public.esantri_role_can(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.esantri_role_can(TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.esantri_member_role(
  p_tenant_id TEXT,
  p_user_id UUID
)
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR p_user_id IS NULL OR p_user_id <> auth.uid() THEN NULL::text
    ELSE (
      SELECT m.role
      FROM public.esantri_members m
      WHERE m.tenant_id = p_tenant_id
        AND m.user_id = p_user_id
      LIMIT 1
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.esantri_member_role(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.esantri_member_role(TEXT, UUID) TO authenticated;

-- 4. AKTIFKAN RLS PADA SELURUH TABEL & TERAPKAN POLICY PER-OPERASI
ALTER TABLE public.esantri_tenant_seq ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esantri_tenant_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esantri_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esantri_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esantri_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "esantri_tenant_owners_deny_all" ON public.esantri_tenant_owners;
CREATE POLICY "esantri_tenant_owners_deny_all"
  ON public.esantri_tenant_owners
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "esantri_tenant_seq_deny_all" ON public.esantri_tenant_seq;
CREATE POLICY "esantri_tenant_seq_deny_all"
  ON public.esantri_tenant_seq
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "esantri_invites_deny_all" ON public.esantri_invites;
CREATE POLICY "esantri_invites_deny_all"
  ON public.esantri_invites
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "esantri_members_select_policy" ON public.esantri_members;
CREATE POLICY "esantri_members_select_policy"
  ON public.esantri_members
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (
      user_id = auth.uid()
      OR public.esantri_member_role(tenant_id, auth.uid()) IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "esantri_records_select_policy" ON public.esantri_records;
CREATE POLICY "esantri_records_select_policy"
  ON public.esantri_records
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND public.esantri_role_can(public.esantri_member_role(tenant_id, auth.uid()), tbl, 'read')
  );

DROP POLICY IF EXISTS "esantri_records_insert_policy" ON public.esantri_records;
CREATE POLICY "esantri_records_insert_policy"
  ON public.esantri_records
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND public.esantri_role_can(public.esantri_member_role(tenant_id, auth.uid()), tbl, 'create')
  );

DROP POLICY IF EXISTS "esantri_records_update_policy" ON public.esantri_records;
CREATE POLICY "esantri_records_update_policy"
  ON public.esantri_records
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND public.esantri_role_can(public.esantri_member_role(tenant_id, auth.uid()), tbl, 'update')
  )
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND public.esantri_role_can(public.esantri_member_role(tenant_id, auth.uid()), tbl, 'update')
  );

DROP POLICY IF EXISTS "esantri_records_delete_policy" ON public.esantri_records;
CREATE POLICY "esantri_records_delete_policy"
  ON public.esantri_records
  FOR DELETE
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND public.esantri_role_can(public.esantri_member_role(tenant_id, auth.uid()), tbl, 'delete')
  );

-- 5. TRIGGER PERTAHANAN LWW & SEKUENS MONOTONIK (UNTUK AKSES TABEL LANGSUNG)
CREATE OR REPLACE FUNCTION public.esantri_records_before_write_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_seq BIGINT;
BEGIN
  IF COALESCE(current_setting('esantri.in_batch_rpc', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.last_modified < OLD.last_modified
       OR (NEW.last_modified = OLD.last_modified AND NEW.data::text < OLD.data::text) THEN
      RAISE EXCEPTION 'VERSION_CONFLICT: Data server lebih baru' USING ERRCODE = '40001';
    END IF;
  END IF;

  IF octet_length(NEW.data::text) > 900000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Ukuran payload record melebihi batas aman 900 KB' USING ERRCODE = '22001';
  END IF;

  INSERT INTO public.esantri_tenant_seq (tenant_id, last_seq)
  VALUES (NEW.tenant_id, 0)
  ON CONFLICT (tenant_id) DO NOTHING;

  UPDATE public.esantri_tenant_seq
  SET last_seq = last_seq + 1
  WHERE tenant_id = NEW.tenant_id
  RETURNING last_seq INTO v_seq;

  NEW.server_seq := v_seq;
  NEW.updated_by := COALESCE(NEW.updated_by, auth.uid());
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.esantri_records_before_write_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_esantri_records_lww_seq ON public.esantri_records;
CREATE TRIGGER trg_esantri_records_lww_seq
  BEFORE INSERT OR UPDATE ON public.esantri_records
  FOR EACH ROW
  EXECUTE FUNCTION public.esantri_records_before_write_guard();

-- 6. RPC VERSI SKEMA (TANPA MEMBOCORKAN RAHASIA)
CREATE OR REPLACE FUNCTION public.sync_schema_version()
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'service', 'esantri-sync-supabase',
    'schemaVersion', ${CURRENT_SYNC_SUPABASE_SCHEMA_VERSION},
    'protocolVersion', 1,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
$$;

REVOKE ALL ON FUNCTION public.sync_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_schema_version() TO anon, authenticated;

-- 7. RPC INISIALISASI TENANT PERTAMA KALI (OWNER CLAIM FAIL-CLOSED)
CREATE OR REPLACE FUNCTION public.sync_bootstrap_tenant(
  p_tenant_id TEXT DEFAULT 'default',
  p_label TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := btrim(coalesce(p_tenant_id, 'default'));
  v_label TEXT := left(btrim(coalesce(p_label, '')), 80);
  v_existing public.esantri_members%ROWTYPE;
  v_max_tenants INT;
  v_owned_count INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase terlebih dahulu.' USING ERRCODE = '42501';
  END IF;
  IF v_tenant = '' THEN
    v_tenant := 'default';
  END IF;
  IF v_tenant !~ '^[a-zA-Z0-9_.:-]{1,128}$' THEN
    RAISE EXCEPTION 'INVALID_TENANT: Format tenant_id tidak valid.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.esantri_tenant_seq (tenant_id, last_seq)
  VALUES (v_tenant, 0)
  ON CONFLICT (tenant_id) DO NOTHING;

  PERFORM 1 FROM public.esantri_tenant_seq WHERE tenant_id = v_tenant FOR UPDATE;

  SELECT * INTO v_existing
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'tenantId', v_existing.tenant_id,
      'role', v_existing.role,
      'label', v_existing.label,
      'alreadyMember', true,
      'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
    );
  END IF;

  IF EXISTS (SELECT 1 FROM public.esantri_members WHERE tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'TENANT_ALREADY_EXISTS: Tenant ini sudah memiliki pemilik. Minta kode pairing undangan dari admin pondok.'
      USING ERRCODE = '42501';
  END IF;

  -- Pemeriksaan Allowlist Pemilik (BUTIR 1 — Cegah squatting / penyalahgunaan kuota)
  SELECT coalesce(max_tenants, 1) INTO v_max_tenants
  FROM public.esantri_tenant_owners
  WHERE user_id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_ALLOWED_TO_CREATE_TENANT: Akun Anda belum terdaftar dalam allowlist pemilik tenant. Daftarkan akun Anda di tabel public.esantri_tenant_owners melalui SQL Editor.'
      USING ERRCODE = '42501';
  END IF;

  SELECT count(DISTINCT tenant_id) INTO v_owned_count
  FROM public.esantri_members
  WHERE user_id = v_uid AND role = 'owner';

  IF v_owned_count >= v_max_tenants THEN
    RAISE EXCEPTION 'NOT_ALLOWED_TO_CREATE_TENANT: Akun Anda telah mencapai kuota maksimum kepemilikan tenant (% dari %).', v_owned_count, v_max_tenants
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.esantri_members (tenant_id, user_id, role, label)
  VALUES (v_tenant, v_uid, 'owner', v_label);

  RETURN jsonb_build_object(
    'success', true,
    'tenantId', v_tenant,
    'role', 'owner',
    'label', v_label,
    'alreadyMember', false,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_bootstrap_tenant(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_bootstrap_tenant(TEXT, TEXT) TO authenticated;

-- 8. RPC IDENTITAS & PERAN PENGGUNA SAAT INI
CREATE OR REPLACE FUNCTION public.sync_whoami(
  p_tenant_id TEXT DEFAULT 'default'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := nullif(btrim(coalesce(p_tenant_id, '')), '');
  v_mem public.esantri_members%ROWTYPE;
  v_email TEXT := '';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sesi Supabase tidak valid.' USING ERRCODE = '42501';
  END IF;

  IF v_tenant IS NOT NULL THEN
    SELECT * INTO v_mem
    FROM public.esantri_members
    WHERE tenant_id = v_tenant AND user_id = v_uid
    LIMIT 1;
  ELSE
    SELECT * INTO v_mem
    FROM public.esantri_members
    WHERE user_id = v_uid
    ORDER BY CASE role WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'staff' THEN 3 ELSE 4 END ASC, created_at ASC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Akun ini belum terdaftar pada tenant atau akses telah dicabut.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(email, '') INTO v_email FROM auth.users WHERE id = v_uid;

  RETURN jsonb_build_object(
    'success', true,
    'isOwner', (v_mem.role = 'owner'),
    'userId', v_uid::text,
    'email', v_email,
    'tenantId', v_mem.tenant_id,
    'role', v_mem.role,
    'label', v_mem.label,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_whoami(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_whoami(TEXT) TO authenticated;

-- 9. RPC PULL INKREMENTAL BERPAGINASI (KURSOR AMAN UNTUK STAFF/VIEWER)
CREATE OR REPLACE FUNCTION public.sync_pull_changes(
  p_tenant_id TEXT DEFAULT 'default',
  p_since_seq BIGINT DEFAULT 0,
  p_limit INT DEFAULT 150
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := coalesce(nullif(btrim(p_tenant_id), ''), 'default');
  v_role TEXT;
  v_since BIGINT := GREATEST(COALESCE(p_since_seq, 0), 0);
  v_limit INT := LEAST(GREATEST(COALESCE(p_limit, 150), 1), 200);
  v_records JSONB := '[]'::jsonb;
  v_next_cursor BIGINT := v_since;
  v_has_more BOOLEAN := false;
  v_count INT := 0;
  v_row RECORD;
  v_id JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase terlebih dahulu.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Anda bukan anggota tenant ini.' USING ERRCODE = '42501';
  END IF;

  FOR v_row IN
    SELECT tbl, rec_id, data, server_seq, last_modified, deleted
    FROM public.esantri_records
    WHERE tenant_id = v_tenant
      AND server_seq > v_since
    ORDER BY server_seq ASC
    LIMIT v_limit + 1
  LOOP
    v_count := v_count + 1;
    IF v_count > v_limit THEN
      v_has_more := true;
      EXIT;
    END IF;

    -- Penting: kursor selalu maju ke baris terakhir yang dipindai meskipun baris disembunyikan oleh role
    v_next_cursor := v_row.server_seq;

    IF public.esantri_role_can(v_role, v_row.tbl, 'read') THEN
      IF v_row.rec_id ~ '^[0-9]+$'
         AND v_row.tbl NOT IN ('settings', 'auditLogs', 'digitalAssets')
         AND length(v_row.rec_id) <= 15 THEN
        v_id := to_jsonb(v_row.rec_id::bigint);
      ELSE
        v_id := to_jsonb(v_row.rec_id);
      END IF;

      v_records := v_records || jsonb_build_array(
        jsonb_build_object(
          'id', v_id,
          'table', v_row.tbl,
          'data', v_row.data,
          'serverSeq', v_row.server_seq,
          'lastModified', v_row.last_modified,
          'deleted', v_row.deleted
        )
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'records', v_records,
    'nextCursor', v_next_cursor,
    'hasMore', v_has_more,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_pull_changes(TEXT, BIGINT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_pull_changes(TEXT, BIGINT, INT) TO authenticated;

-- 10. RPC PUSH BATCH ATOMIK (LOCK MONOTONIC SEQ + SERVER-SIDE LWW + MATRIX PERAN)
CREATE OR REPLACE FUNCTION public.sync_upsert_batch(
  p_tenant_id TEXT DEFAULT 'default',
  p_records JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := coalesce(nullif(btrim(p_tenant_id), ''), 'default');
  v_role TEXT;
  v_seq BIGINT := 0;
  v_results JSONB := '[]'::jsonb;
  v_item JSONB;
  v_tbl TEXT;
  v_rec_id TEXT;
  v_raw_id JSONB;
  v_data JSONB;
  v_last_mod BIGINT;
  v_deleted BOOLEAN;
  v_existing public.esantri_records%ROWTYPE;
  v_op TEXT;
  v_cur_id JSONB;
  v_item_count INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase terlebih dahulu.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Anda bukan anggota tenant ini.' USING ERRCODE = '42501';
  END IF;

  IF p_records IS NULL OR jsonb_typeof(p_records) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: records harus berupa array JSON.' USING ERRCODE = '22023';
  END IF;

  v_item_count := jsonb_array_length(p_records);
  IF v_item_count > 50 THEN
    RAISE EXCEPTION 'BATCH_TOO_LARGE: Maksimal 50 record per batch RPC.' USING ERRCODE = '22023';
  END IF;

  IF v_item_count = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'results', '[]'::jsonb,
      'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
    );
  END IF;

  -- Kunci baris sekuens tenant agar server_seq selalu sesuai urutan COMMIT
  INSERT INTO public.esantri_tenant_seq (tenant_id, last_seq)
  VALUES (v_tenant, 0)
  ON CONFLICT (tenant_id) DO NOTHING;

  SELECT last_seq INTO v_seq
  FROM public.esantri_tenant_seq
  WHERE tenant_id = v_tenant
  FOR UPDATE;

  PERFORM set_config('esantri.in_batch_rpc', '1', true);

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_records) LOOP
    v_tbl := btrim(coalesce(v_item->>'table', ''));
    v_raw_id := v_item->'id';
    IF v_raw_id IS NULL OR jsonb_typeof(v_raw_id) = 'null' THEN
      v_rec_id := '';
    ELSIF jsonb_typeof(v_raw_id) = 'string' THEN
      v_rec_id := btrim(v_raw_id #>> '{}');
    ELSE
      v_rec_id := btrim(v_raw_id::text);
    END IF;

    BEGIN
      v_last_mod := floor((v_item->>'lastModified')::numeric)::bigint;
    EXCEPTION WHEN OTHERS THEN
      v_last_mod := -1;
    END;

    v_deleted := COALESCE((v_item->>'deleted')::boolean, false);
    v_data := COALESCE(v_item->'data', '{}'::jsonb);

    IF v_tbl = '' OR v_rec_id = '' OR v_last_mod < 0 OR length(v_rec_id) > 128 THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object(
          'status', 'rejected',
          'table', CASE WHEN v_tbl = '' THEN 'unknown' ELSE v_tbl END,
          'id', COALESCE(v_raw_id, to_jsonb(''::text)),
          'reason', 'validation_error'
        )
      );
      CONTINUE;
    END IF;

    IF octet_length(v_data::text) > 900000 THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object(
          'status', 'rejected',
          'table', v_tbl,
          'id', v_raw_id,
          'reason', 'validation_error'
        )
      );
      CONTINUE;
    END IF;

    SELECT * INTO v_existing
    FROM public.esantri_records
    WHERE tenant_id = v_tenant
      AND tbl = v_tbl
      AND rec_id = v_rec_id
    LIMIT 1;

    IF v_deleted THEN
      v_op := 'delete';
    ELSIF FOUND THEN
      v_op := 'update';
    ELSE
      v_op := 'create';
    END IF;

    IF NOT public.esantri_role_can(v_role, v_tbl, v_op) THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object(
          'status', 'rejected',
          'table', v_tbl,
          'id', v_raw_id,
          'reason', 'permission_denied'
        )
      );
      CONTINUE;
    END IF;

    IF FOUND THEN
      IF v_existing.rec_id ~ '^[0-9]+$'
         AND v_existing.tbl NOT IN ('settings', 'auditLogs', 'digitalAssets')
         AND length(v_existing.rec_id) <= 15 THEN
        v_cur_id := to_jsonb(v_existing.rec_id::bigint);
      ELSE
        v_cur_id := to_jsonb(v_existing.rec_id);
      END IF;

      IF v_last_mod < v_existing.last_modified THEN
        v_results := v_results || jsonb_build_array(
          jsonb_build_object(
            'status', 'rejected',
            'table', v_tbl,
            'id', v_raw_id,
            'reason', 'version_conflict',
            'currentRecord', jsonb_build_object(
              'id', v_cur_id,
              'table', v_existing.tbl,
              'data', v_existing.data,
              'serverSeq', v_existing.server_seq,
              'lastModified', v_existing.last_modified,
              'deleted', v_existing.deleted
            )
          )
        );
        CONTINUE;
      END IF;

      IF v_last_mod = v_existing.last_modified THEN
        IF v_existing.data = v_data AND v_existing.deleted = v_deleted THEN
          v_results := v_results || jsonb_build_array(
            jsonb_build_object(
              'status', 'accepted',
              'table', v_tbl,
              'id', v_raw_id,
              'serverSeq', v_existing.server_seq
            )
          );
          CONTINUE;
        END IF;

        IF v_data::text < v_existing.data::text THEN
          v_results := v_results || jsonb_build_array(
            jsonb_build_object(
              'status', 'rejected',
              'table', v_tbl,
              'id', v_raw_id,
              'reason', 'version_conflict',
              'currentRecord', jsonb_build_object(
                'id', v_cur_id,
                'table', v_existing.tbl,
                'data', v_existing.data,
                'serverSeq', v_existing.server_seq,
                'lastModified', v_existing.last_modified,
                'deleted', v_existing.deleted
              )
            )
          );
          CONTINUE;
        END IF;
      END IF;
    END IF;

    v_seq := v_seq + 1;

    INSERT INTO public.esantri_records (
      tenant_id, tbl, rec_id, data, server_seq, last_modified, deleted, updated_by, updated_at
    ) VALUES (
      v_tenant, v_tbl, v_rec_id, v_data, v_seq, v_last_mod, v_deleted, v_uid, NOW()
    )
    ON CONFLICT (tenant_id, tbl, rec_id) DO UPDATE SET
      data = EXCLUDED.data,
      server_seq = EXCLUDED.server_seq,
      last_modified = EXCLUDED.last_modified,
      deleted = EXCLUDED.deleted,
      updated_by = EXCLUDED.updated_by,
      updated_at = EXCLUDED.updated_at;

    v_results := v_results || jsonb_build_array(
      jsonb_build_object(
        'status', 'accepted',
        'table', v_tbl,
        'id', v_raw_id,
        'serverSeq', v_seq
      )
    );
  END LOOP;

  UPDATE public.esantri_tenant_seq
  SET last_seq = v_seq
  WHERE tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'success', true,
    'results', v_results,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_upsert_batch(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_upsert_batch(TEXT, JSONB) TO authenticated;

-- 11. RPC MANAJEMEN ANGGOTA & UNDANGAN SEKALI PAKAI (MAKS 24 JAM)
CREATE OR REPLACE FUNCTION public.sync_list_members(
  p_tenant_id TEXT DEFAULT 'default'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := coalesce(nullif(btrim(p_tenant_id), ''), 'default');
  v_caller_role TEXT;
  v_members JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN: Hanya owner atau admin yang dapat melihat daftar anggota.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'userId', m.user_id::text,
      'tenantId', m.tenant_id,
      'email', coalesce(u.email, ''),
      'role', m.role,
      'label', m.label,
      'createdAt', (EXTRACT(EPOCH FROM m.created_at) * 1000)::bigint
    ) ORDER BY CASE m.role WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'staff' THEN 3 ELSE 4 END ASC, m.created_at ASC
  ), '[]'::jsonb)
  INTO v_members
  FROM public.esantri_members m
  LEFT JOIN auth.users u ON u.id = m.user_id
  WHERE m.tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'success', true,
    'members', v_members,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_list_members(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_list_members(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_update_member_role(
  p_tenant_id TEXT,
  p_target_user_id UUID,
  p_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := coalesce(nullif(btrim(p_tenant_id), ''), 'default');
  v_caller_role TEXT;
  v_target_role TEXT;
  v_next_role TEXT := btrim(coalesce(p_role, ''));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN: Hanya owner atau admin yang dapat mengubah role anggota.' USING ERRCODE = '42501';
  END IF;

  IF v_next_role NOT IN ('admin', 'staff', 'viewer') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Role anggota hanya boleh admin, staff, atau viewer.' USING ERRCODE = '22023';
  END IF;

  SELECT role INTO v_target_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = p_target_user_id
  LIMIT 1;

  IF v_target_role IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Anggota tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN: Role pemilik utama (owner) tidak dapat diturunkan.' USING ERRCODE = '42501';
  END IF;
  IF v_caller_role = 'admin' AND v_target_role = 'admin' AND p_target_user_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Hanya owner yang dapat mengubah role sesama admin.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.esantri_members
  SET role = v_next_role
  WHERE tenant_id = v_tenant AND user_id = p_target_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'userId', p_target_user_id::text,
    'role', v_next_role,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_update_member_role(TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_update_member_role(TEXT, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_revoke_member(
  p_tenant_id TEXT,
  p_target_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := coalesce(nullif(btrim(p_tenant_id), ''), 'default');
  v_caller_role TEXT;
  v_target_role TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN: Hanya owner atau admin yang dapat mencabut akses anggota.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_target_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = p_target_user_id
  LIMIT 1;

  IF v_target_role IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Anggota tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN: Pemilik utama (owner) tidak dapat dicabut.' USING ERRCODE = '42501';
  END IF;
  IF v_caller_role = 'admin' AND v_target_role = 'admin' THEN
    RAISE EXCEPTION 'FORBIDDEN: Hanya owner yang dapat mencabut sesama admin.' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = p_target_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'userId', p_target_user_id::text,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_revoke_member(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_revoke_member(TEXT, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_create_invite(
  p_tenant_id TEXT DEFAULT 'default',
  p_role TEXT DEFAULT 'staff',
  p_label TEXT DEFAULT '',
  p_ttl_hours INT DEFAULT 24
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := coalesce(nullif(btrim(p_tenant_id), ''), 'default');
  v_caller_role TEXT;
  v_role TEXT := btrim(coalesce(p_role, 'staff'));
  v_label TEXT := left(btrim(coalesce(p_label, '')), 80);
  v_ttl INT := LEAST(GREATEST(COALESCE(p_ttl_hours, 24), 1), 24);
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_expires_at TIMESTAMPTZ;
  v_invite_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN: Hanya owner atau admin yang dapat membuat undangan pairing.' USING ERRCODE = '42501';
  END IF;

  IF v_role NOT IN ('admin', 'staff', 'viewer') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Role undangan hanya boleh admin, staff, atau viewer.' USING ERRCODE = '22023';
  END IF;

  -- Bersihkan undangan kedaluwarsa/terpakai agar tabel tetap ramping
  DELETE FROM public.esantri_invites
  WHERE tenant_id = v_tenant
    AND (used_at IS NOT NULL OR expires_at <= NOW());

  -- Batasi jumlah undangan aktif per tenant (B4: maksimal 20 undangan aktif)
  IF (
    SELECT count(*)
    FROM public.esantri_invites
    WHERE tenant_id = v_tenant AND used_at IS NULL AND expires_at > NOW()
  ) >= 20 THEN
    RAISE EXCEPTION 'LIMIT_EXCEEDED: Jumlah undangan aktif untuk tenant ini telah mencapai batas maksimum (20). Tunggu hingga kedaluwarsa atau gunakan undangan yang ada.'
      USING ERRCODE = '54000';
  END IF;

  v_raw_token := 'essi_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_token_hash := encode(sha256(convert_to(v_raw_token, 'UTF8')), 'hex');
  v_expires_at := NOW() + make_interval(hours => v_ttl);

  INSERT INTO public.esantri_invites (
    tenant_id, token_hash, role, label, created_by, expires_at
  ) VALUES (
    v_tenant, v_token_hash, v_role, v_label, v_uid, v_expires_at
  )
  RETURNING invite_id INTO v_invite_id;

  RETURN jsonb_build_object(
    'success', true,
    'inviteId', v_invite_id::text,
    'inviteToken', v_raw_token,
    'tenantId', v_tenant,
    'role', v_role,
    'label', v_label,
    'expiresAt', (EXTRACT(EPOCH FROM v_expires_at) * 1000)::bigint,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_create_invite(TEXT, TEXT, TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_create_invite(TEXT, TEXT, TEXT, INT) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_accept_invite(
  p_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean TEXT := btrim(coalesce(p_token, ''));
  v_hash TEXT;
  v_claimed RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Anda harus login akun Supabase sebelum menerima undangan pairing.' USING ERRCODE = '42501';
  END IF;
  IF length(v_clean) < 16 THEN
    RAISE EXCEPTION 'INVALID_OR_EXPIRED_INVITE: Token undangan tidak valid.' USING ERRCODE = '42501';
  END IF;

  v_hash := encode(sha256(convert_to(v_clean, 'UTF8')), 'hex');

  -- Klaim atomik sekali pakai (race-condition safe)
  UPDATE public.esantri_invites
  SET used_at = NOW(),
      used_by = v_uid
  WHERE token_hash = v_hash
    AND used_at IS NULL
    AND expires_at > NOW()
  RETURNING tenant_id, role, label
  INTO v_claimed;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_OR_EXPIRED_INVITE: Kode undangan tidak ditemukan, sudah digunakan, atau telah kedaluwarsa.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.esantri_members (tenant_id, user_id, role, label)
  VALUES (v_claimed.tenant_id, v_uid, v_claimed.role, coalesce(v_claimed.label, ''))
  ON CONFLICT (tenant_id, user_id) DO UPDATE SET
    role = CASE
      WHEN public.esantri_members.role = 'owner' THEN 'owner'
      ELSE EXCLUDED.role
    END,
    label = COALESCE(NULLIF(EXCLUDED.label, ''), public.esantri_members.label);

  RETURN jsonb_build_object(
    'success', true,
    'tenantId', v_claimed.tenant_id,
    'role', v_claimed.role,
    'label', coalesce(v_claimed.label, ''),
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_accept_invite(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_accept_invite(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_cleanup_invites(
  p_tenant_id TEXT DEFAULT 'default'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := coalesce(nullif(btrim(p_tenant_id), ''), 'default');
  v_caller_role TEXT;
  v_deleted INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN: Hanya owner atau admin yang dapat membersihkan undangan.' USING ERRCODE = '42501';
  END IF;

  WITH del AS (
    DELETE FROM public.esantri_invites
    WHERE tenant_id = v_tenant
      AND (used_at IS NOT NULL OR expires_at <= NOW())
    RETURNING 1
  )
  SELECT count(*)::int INTO v_deleted FROM del;

  RETURN jsonb_build_object(
    'success', true,
    'deletedCount', v_deleted,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_cleanup_invites(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_cleanup_invites(TEXT) TO authenticated;

-- 12. PUBLIKASI REALTIME POSTGRES CHANGES (IDEMPOTEN)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.esantri_records;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.esantri_members;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;
`;

export const SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL = `-- ============================================================================
-- MIGRASI SKEMA SINKRONISASI SUPABASE POSTGRESQL: v1 -> v2 (Allowlist Pemilik & Kuota)
-- ============================================================================
-- Jalankan skrip idempoten ini di Supabase Dashboard > SQL Editor bila database Anda
-- sebelumnya telah menjalankan skema v1.
--
-- PEMBAHARUAN KEAMANAN v2:
-- 1. Membuat tabel public.esantri_tenant_owners (dengan RLS aktif & hak fail-closed).
-- 2. Memasukkan seluruh pemilik & admin tenant yang sudah ada di public.esantri_members
--    ke public.esantri_tenant_owners agar instalasi berjalan tidak terkunci.
-- 3. Memperbarui RPC public.sync_bootstrap_tenant dengan pengecekan allowlist & batas kuota.
-- 4. Memperbarui RPC public.sync_create_invite dengan batas maksimal 20 undangan aktif.
-- 5. Memperbarui RPC public.sync_schema_version mengembalikan schemaVersion = 2.
-- ============================================================================

-- 1. TABEL ALLOWLIST PEMILIK & HAK AKSES FAIL-CLOSED
CREATE TABLE IF NOT EXISTS public.esantri_tenant_owners (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  max_tenants INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

REVOKE ALL ON TABLE public.esantri_tenant_owners FROM PUBLIC, anon, authenticated;
ALTER TABLE public.esantri_tenant_owners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "esantri_tenant_owners_deny_all" ON public.esantri_tenant_owners;
CREATE POLICY "esantri_tenant_owners_deny_all"
  ON public.esantri_tenant_owners
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- 2. BACKFILL ANGGOTA LAMA (OWNER & ADMIN) SUPAYA INSTALASI v1 TIDAK TERKUNCI
INSERT INTO public.esantri_tenant_owners (user_id, max_tenants)
SELECT m.user_id, GREATEST(COUNT(DISTINCT m.tenant_id), 1)::INT
FROM public.esantri_members m
WHERE m.role IN ('owner', 'admin')
GROUP BY m.user_id
ON CONFLICT (user_id) DO NOTHING;

-- 3. PERBARUI RPC sync_schema_version KE VERSI 2
CREATE OR REPLACE FUNCTION public.sync_schema_version()
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'service', 'esantri-sync-supabase',
    'schemaVersion', 2,
    'protocolVersion', 1,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
$$;

REVOKE ALL ON FUNCTION public.sync_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_schema_version() TO anon, authenticated;

-- 4. PERBARUI RPC sync_bootstrap_tenant (DENGAN ALLOWLIST & KUOTA)
CREATE OR REPLACE FUNCTION public.sync_bootstrap_tenant(
  p_tenant_id TEXT DEFAULT 'default',
  p_label TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := btrim(coalesce(p_tenant_id, 'default'));
  v_label TEXT := left(btrim(coalesce(p_label, '')), 80);
  v_existing public.esantri_members%ROWTYPE;
  v_max_tenants INT;
  v_owned_count INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase terlebih dahulu.' USING ERRCODE = '42501';
  END IF;
  IF v_tenant = '' THEN
    v_tenant := 'default';
  END IF;
  IF v_tenant !~ '^[a-zA-Z0-9_.:-]{1,128}$' THEN
    RAISE EXCEPTION 'INVALID_TENANT: Format tenant_id tidak valid.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.esantri_tenant_seq (tenant_id, last_seq)
  VALUES (v_tenant, 0)
  ON CONFLICT (tenant_id) DO NOTHING;

  PERFORM 1 FROM public.esantri_tenant_seq WHERE tenant_id = v_tenant FOR UPDATE;

  SELECT * INTO v_existing
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'tenantId', v_existing.tenant_id,
      'role', v_existing.role,
      'label', v_existing.label,
      'alreadyMember', true,
      'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
    );
  END IF;

  IF EXISTS (SELECT 1 FROM public.esantri_members WHERE tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'TENANT_ALREADY_EXISTS: Tenant ini sudah memiliki pemilik. Minta kode pairing undangan dari admin pondok.'
      USING ERRCODE = '42501';
  END IF;

  -- Pemeriksaan Allowlist Pemilik (BUTIR 1 — Cegah squatting / penyalahgunaan kuota)
  SELECT coalesce(max_tenants, 1) INTO v_max_tenants
  FROM public.esantri_tenant_owners
  WHERE user_id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_ALLOWED_TO_CREATE_TENANT: Akun Anda belum terdaftar dalam allowlist pemilik tenant. Daftarkan akun Anda di tabel public.esantri_tenant_owners melalui SQL Editor.'
      USING ERRCODE = '42501';
  END IF;

  SELECT count(DISTINCT tenant_id) INTO v_owned_count
  FROM public.esantri_members
  WHERE user_id = v_uid AND role = 'owner';

  IF v_owned_count >= v_max_tenants THEN
    RAISE EXCEPTION 'NOT_ALLOWED_TO_CREATE_TENANT: Akun Anda telah mencapai kuota maksimum kepemilikan tenant (% dari %).', v_owned_count, v_max_tenants
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.esantri_members (tenant_id, user_id, role, label)
  VALUES (v_tenant, v_uid, 'owner', v_label);

  RETURN jsonb_build_object(
    'success', true,
    'tenantId', v_tenant,
    'role', 'owner',
    'label', v_label,
    'alreadyMember', false,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_bootstrap_tenant(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_bootstrap_tenant(TEXT, TEXT) TO authenticated;

-- 5. PERBARUI RPC sync_create_invite (BATAS 20 UNDANGAN AKTIF)
CREATE OR REPLACE FUNCTION public.sync_create_invite(
  p_tenant_id TEXT DEFAULT 'default',
  p_role TEXT DEFAULT 'staff',
  p_label TEXT DEFAULT '',
  p_ttl_hours INT DEFAULT 24
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tenant TEXT := coalesce(nullif(btrim(p_tenant_id), ''), 'default');
  v_caller_role TEXT;
  v_role TEXT := btrim(coalesce(p_role, 'staff'));
  v_label TEXT := left(btrim(coalesce(p_label, '')), 80);
  v_ttl INT := LEAST(GREATEST(COALESCE(p_ttl_hours, 24), 1), 24);
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_expires_at TIMESTAMPTZ;
  v_invite_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Harus login Supabase.' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.esantri_members
  WHERE tenant_id = v_tenant AND user_id = v_uid
  LIMIT 1;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN: Hanya owner atau admin yang dapat membuat undangan pairing.' USING ERRCODE = '42501';
  END IF;

  IF v_role NOT IN ('admin', 'staff', 'viewer') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Role undangan hanya boleh admin, staff, atau viewer.' USING ERRCODE = '22023';
  END IF;

  -- Bersihkan undangan kedaluwarsa/terpakai agar tabel tetap ramping
  DELETE FROM public.esantri_invites
  WHERE tenant_id = v_tenant
    AND (used_at IS NOT NULL OR expires_at <= NOW());

  -- Batasi jumlah undangan aktif per tenant (B4: maksimal 20 undangan aktif)
  IF (
    SELECT count(*)
    FROM public.esantri_invites
    WHERE tenant_id = v_tenant AND used_at IS NULL AND expires_at > NOW()
  ) >= 20 THEN
    RAISE EXCEPTION 'LIMIT_EXCEEDED: Jumlah undangan aktif untuk tenant ini telah mencapai batas maksimum (20). Tunggu hingga kedaluwarsa atau gunakan undangan yang ada.'
      USING ERRCODE = '54000';
  END IF;

  v_raw_token := 'essi_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_token_hash := encode(sha256(convert_to(v_raw_token, 'UTF8')), 'hex');
  v_expires_at := NOW() + make_interval(hours => v_ttl);

  INSERT INTO public.esantri_invites (
    tenant_id, token_hash, role, label, created_by, expires_at
  ) VALUES (
    v_tenant, v_token_hash, v_role, v_label, v_uid, v_expires_at
  )
  RETURNING invite_id INTO v_invite_id;

  RETURN jsonb_build_object(
    'success', true,
    'inviteId', v_invite_id::text,
    'inviteToken', v_raw_token,
    'tenantId', v_tenant,
    'role', v_role,
    'label', v_label,
    'expiresAt', (EXTRACT(EPOCH FROM v_expires_at) * 1000)::bigint,
    'serverTime', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_create_invite(TEXT, TEXT, TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_create_invite(TEXT, TEXT, TEXT, INT) TO authenticated;
`;
