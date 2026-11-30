-- ============================================================
--  BECCA V2.0 — Tutup celah anon untuk kas/payroll/password
--  Jalankan di: Supabase Dashboard → SQL Editor → New Query
--  STATUS: DISIAPKAN UNTUK REVIEW — BELUM DIJALANKAN.
-- ============================================================
--
-- LATAR BELAKANG
-- Audit 2026-11-30 menemukan anon role punya USING(true) penuh untuk
-- SELECT/INSERT/UPDATE/DELETE di kas & emp_payroll — siapa pun yang pegang
-- anon key (publik, ada di js/db.js) bisa hapus kas atau ubah/hapus payroll
-- langsung lewat REST API, melewati app sama sekali.
--
-- JANGAN JALANKAN FILE INI SEBELUM:
--   1. Edge Functions auth-token & secure-write SUDAH di-deploy dan
--      BECCA_JWT_SECRET sudah diset (lihat supabase/functions/*/index.ts
--      dan catatan deploy di bawah).
--   2. js/secure-write.js, js/auth.js, js/modules/kas.js,
--      js/modules/employee.js, js/modules/settings.js (versi yang sudah
--      pakai SecureWrite) SUDAH live di production.
-- Kalau dijalankan SEBELUM itu, semua hapus-kas dan edit/hapus-payroll di
-- app akan GAGAL (RLS menolak, tidak ada Edge Function pengganti).
--
-- ============================================================

-- ── 1. Kas: tolak DELETE langsung dari anon ──────────────────
-- (SELECT/INSERT/UPDATE kas TIDAK disentuh — hapus kas scope-nya aja)

DROP POLICY IF EXISTS "anon_delete_kas" ON public.kas;
CREATE POLICY "anon_delete_kas" ON public.kas
  FOR DELETE TO anon USING (false);

-- ── 2. Payroll: tolak INSERT/UPDATE/DELETE langsung dari anon ─
-- (SELECT tetap dibuka — laporan/dashboard yang baca payroll apa adanya
-- tidak diubah; cuma TULIS payroll yang wajib lewat secure-write sekarang)

DROP POLICY IF EXISTS "anon_insert_emp_payroll" ON public.emp_payroll;
CREATE POLICY "anon_insert_emp_payroll" ON public.emp_payroll
  FOR INSERT TO anon WITH CHECK (false);

DROP POLICY IF EXISTS "anon_update_emp_payroll" ON public.emp_payroll;
CREATE POLICY "anon_update_emp_payroll" ON public.emp_payroll
  FOR UPDATE TO anon USING (false);

DROP POLICY IF EXISTS "anon_delete_emp_payroll" ON public.emp_payroll;
CREATE POLICY "anon_delete_emp_payroll" ON public.emp_payroll
  FOR DELETE TO anon USING (false);

-- ── 3. Trigger: kolom password di 'users' tidak bisa diubah ──
-- langsung via anon, HARUS lewat secure-write (service_role).
--
-- Kenapa trigger, bukan RLS policy: RLS cuma bisa membatasi per-BARIS,
-- tidak bisa per-KOLOM. UPDATE table users dibutuhkan terus oleh app
-- untuk field lain (link ke karyawan, toggle 2FA, edit profil) — kalau
-- UPDATE ditutup total, semua itu ikut rusak. Trigger ini HANYA blok kalau
-- kolom password BENAR-BENAR berubah nilainya, dan HANYA untuk role anon —
-- service_role (dipakai Edge Function) tidak kena.
--
-- Cara kerja current_setting('role', true): PostgREST men-SET ROLE sesuai
-- klaim JWT (anon/authenticated/service_role) sebelum query jalan — ini
-- WAJIB diverifikasi manual sebelum dianggap final, lihat langkah test
-- di bawah. Kalau nama settingnya berbeda di versi Supabase Anda, cek
-- dengan: SELECT current_setting('role', true);  -- dari anon key vs
-- dari Edge Function.

CREATE OR REPLACE FUNCTION public.becca_protect_user_password()
RETURNS TRIGGER AS $$
BEGIN
  IF (OLD.data->>'password') IS DISTINCT FROM (NEW.data->>'password')
     AND coalesce(current_setting('role', true), '') NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Password hanya bisa diubah lewat jalur resmi (SecureWrite)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_becca_protect_user_password ON public.users;
CREATE TRIGGER trg_becca_protect_user_password
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.becca_protect_user_password();

-- ── Verifikasi setelah jalan ──
SELECT tablename, policyname, cmd, roles, qual
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('kas','emp_payroll')
ORDER BY tablename, cmd;

SELECT tgname, tgrelid::regclass AS table_name, tgenabled
FROM pg_trigger
WHERE tgname = 'trg_becca_protect_user_password';

-- ============================================================
--  WAJIB DITES SETELAH JALAN (sebelum dianggap selesai):
--
--  1. Test trigger TIDAK memblokir Edge Function:
--     - Login di app, buka Settings → ganti password sendiri.
--     - Harus SUKSES (lewat secure-write, role=service_role, trigger lolos).
--  2. Test trigger MEMBLOKIR anon langsung — dari browser console app:
--       await DB.getClient().from('users').update({data: JSON.stringify({...})}).eq('id','<id user lain>')
--     (ganti field password di JSON itu) — harus GAGAL dengan error dari
--     RAISE EXCEPTION di atas.
--  3. Test field LAIN di users (bukan password) masih bisa diubah via
--     anon seperti biasa — misal toggle aktif/nonaktif user, edit nama.
--     Harus TETAP SUKSES (trigger tidak menghalangi kalau password-nya
--     tidak berubah).
--  4. Test hapus kas via tombol di app (bukan bulk) — harus sukses
--     (lewat secure-write). Coba juga hapus kas langsung via anon key
--     (REST API manual) — harus GAGAL (RLS menolak).
--  5. Test generate/edit/tandai-lunas/hapus payroll di app — semua harus
--     tetap sukses (lewat secure-write).
--  6. await BeccaTests.runAll() — pastikan 0 failed.
--
-- ============================================================
--  ROLLBACK — kembalikan ke USING(true) seperti sebelum file ini,
--  dan hapus trigger password.
-- ============================================================
--
-- CREATE POLICY "anon_delete_kas" ON public.kas FOR DELETE TO anon USING (true);
-- -- (drop dulu yang baru sebelum create ulang kalau masih ada)
--
-- DROP POLICY IF EXISTS "anon_insert_emp_payroll" ON public.emp_payroll;
-- CREATE POLICY "anon_insert_emp_payroll" ON public.emp_payroll FOR INSERT TO anon WITH CHECK (true);
-- DROP POLICY IF EXISTS "anon_update_emp_payroll" ON public.emp_payroll;
-- CREATE POLICY "anon_update_emp_payroll" ON public.emp_payroll FOR UPDATE TO anon USING (true) WITH CHECK (true);
-- DROP POLICY IF EXISTS "anon_delete_emp_payroll" ON public.emp_payroll;
-- CREATE POLICY "anon_delete_emp_payroll" ON public.emp_payroll FOR DELETE TO anon USING (true);
--
-- DROP TRIGGER IF EXISTS trg_becca_protect_user_password ON public.users;
-- DROP FUNCTION IF EXISTS public.becca_protect_user_password();
-- ============================================================
