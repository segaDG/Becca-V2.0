-- ============================================================
--  BECCA V2.0 — Tighten RLS: hapus akses role `public` yang kebablasan
--  Jalankan di: Supabase Dashboard → SQL Editor → New Query
--  STATUS: DISIAPKAN UNTUK REVIEW — BELUM DIJALANKAN.
-- ============================================================
--
-- LATAR BELAKANG
-- Hasil query pg_policies (2026-11-30) menunjukkan 8 tabel punya policy
-- tambahan "allow all ..." untuk role `public` (cmd ALL, USING true,
-- WITH CHECK true) DI ATAS policy anon_* yang sudah ada dari
-- supabase_rls_setup.sql. Role `public` di Postgres otomatis mencakup
-- SEMUA role (anon, authenticated, service_role, dan role baru apa pun
-- di masa depan) — jadi policy ini lebih lebar dari yang dibutuhkan.
--
-- App BECCA HANYA PERNAH connect sebagai `anon` (lihat js/db.js createClient
-- pakai anon key). Maka menghapus/menyempitkan policy `public` di bawah ini
-- TIDAK mengubah perilaku app sama sekali — anon tetap dapat akses penuh
-- lewat policy anon_* yang sudah ada. Ini murni mempersempit permukaan
-- serangan untuk role lain yang mungkin ada/ditambahkan nanti.
--
-- DUA KELOMPOK TABEL (beda treatment, jangan disamakan):
--   A. customers, invoices, orders, tasks, users
--      -> Sudah py anon_select/insert/update/delete terpisah.
--      -> Policy "public" ini 100% redundan -> aman DROP langsung.
--   B. column_config, order_history, privilege_config
--      -> TIDAK punya policy anon_* lain. Policy "public" ini satu-
--         satunya jalan akses tabel tsb. DROP SAJA akan MEMATIKAN akses
--         app ke 3 tabel ini. Maka di sini policy diganti (DROP +
--         CREATE ulang scoped ke `anon` saja), bukan dihapus polos.
--
-- CARA VERIFIKASI SEBELUM MENJALANKAN DI PRODUCTION:
--   1. Kalau ada Supabase project staging terpisah, jalankan di sana dulu,
--      lalu klik-test fitur yang pakai column_config/order_history/
--      privilege_config/customers/invoices/orders/tasks/users.
--   2. Kalau tidak ada staging: jalankan script ini di production,
--      LALU SEGERA login ke app (superadmin) dan jalankan
--      `await BeccaTests.runAll()` di console — pastikan 0 failed.
--   3. Coba manual: buka halaman Settings (column_config), Orders
--      (order_history/orders), Invoice, Users, Customers, Tasks —
--      pastikan semua bisa load/save/delete normal.
--   4. Kalau ada yang rusak, jalankan ROLLBACK di paling bawah file ini.
--
-- ============================================================

-- ── Kelompok A: DROP langsung (redundan, anon_* sudah menangani) ──

DROP POLICY IF EXISTS "allow all customers" ON public.customers;
DROP POLICY IF EXISTS "allow all invoices"  ON public.invoices;
DROP POLICY IF EXISTS "allow all orders"    ON public.orders;
DROP POLICY IF EXISTS "allow_all_tasks"     ON public.tasks;
DROP POLICY IF EXISTS "allow all users"     ON public.users;

-- ── Kelompok B: DROP lalu CREATE ulang scoped ke anon saja ──
-- (logika USING/WITH CHECK persis sama — cuma role-nya yang dipersempit)

DROP POLICY IF EXISTS "allow all column_config" ON public.column_config;
CREATE POLICY "anon_all_column_config" ON public.column_config
  FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow all order_history" ON public.order_history;
CREATE POLICY "anon_all_order_history" ON public.order_history
  FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow all privilege_config" ON public.privilege_config;
CREATE POLICY "anon_all_privilege_config" ON public.privilege_config
  FOR ALL TO anon USING (true) WITH CHECK (true);

-- ── Verifikasi setelah jalan ──
SELECT tablename, policyname, permissive, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('customers','invoices','orders','tasks','users',
                     'column_config','order_history','privilege_config')
ORDER BY tablename, cmd;

-- ============================================================
--  ROLLBACK — kalau ternyata ada yang rusak, jalankan ini untuk
--  mengembalikan persis seperti sebelum script ini jalan.
-- ============================================================
--
-- CREATE POLICY "allow all customers" ON public.customers FOR ALL TO public USING (true) WITH CHECK (true);
-- CREATE POLICY "allow all invoices"  ON public.invoices  FOR ALL TO public USING (true) WITH CHECK (true);
-- CREATE POLICY "allow all orders"    ON public.orders    FOR ALL TO public USING (true) WITH CHECK (true);
-- CREATE POLICY "allow_all_tasks"     ON public.tasks     FOR ALL TO public USING (true) WITH CHECK (true);
-- CREATE POLICY "allow all users"     ON public.users     FOR ALL TO public USING (true) WITH CHECK (true);
--
-- DROP POLICY IF EXISTS "anon_all_column_config" ON public.column_config;
-- CREATE POLICY "allow all column_config" ON public.column_config FOR ALL TO public USING (true) WITH CHECK (true);
--
-- DROP POLICY IF EXISTS "anon_all_order_history" ON public.order_history;
-- CREATE POLICY "allow all order_history" ON public.order_history FOR ALL TO public USING (true) WITH CHECK (true);
--
-- DROP POLICY IF EXISTS "anon_all_privilege_config" ON public.privilege_config;
-- CREATE POLICY "allow all privilege_config" ON public.privilege_config FOR ALL TO public USING (true) WITH CHECK (true);
--
-- ============================================================
--  BELUM TERMASUK DI SCRIPT INI (butuh keputusan terpisah, lihat
--  audit lengkap untuk konteks):
--
--  - anon_* masih USING(true)/WITH CHECK(true) penuh di kas, kas_masuk,
--    invoices, ap, emp_payroll, employees, users, dll — siapa pun yang
--    pegang anon key tetap bisa CRUD semua baris. Ini TIDAK bisa
--    diperbaiki hanya lewat SQL karena app tidak punya identitas
--    per-user di level Postgres (auth murni di app layer). Perlu
--    migrasi ke Supabase Auth asli (JWT per user) ATAU Edge Function
--    tervalidasi untuk operasi sensitif (payroll, hapus kas, ganti
--    password) sebelum anon_* bisa dipersempit dengan aman.
--  - Password masih plaintext di tabel users (known limitation).
-- ============================================================
