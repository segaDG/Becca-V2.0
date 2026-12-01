// BECCA — Edge Function: tulis tervalidasi untuk operasi paling sensitif.
//
// Dipanggil dari js/secure-write.js, menggantikan DB.saveEmpPayroll /
// DB.deleteEmpPayroll / DB.deleteKas / (sebagian) DB.saveUser untuk
// password — bukan untuk semua CRUD app (yang lain tetap lewat anon key
// seperti biasa, sesuai keputusan "Opsi B" — lihat audit).
//
// PENTING: ini cuma jadi proteksi NYATA kalau dipasangkan dengan RLS yang
// menolak anon langsung di tabel kas (DELETE) & emp_payroll (UPDATE/DELETE)
// — lihat supabase_rls_deny_anon_sensitive.sql. Function ini pakai
// SERVICE_ROLE_KEY yang otomatis bypass RLS, jadi tetap bisa nulis walau
// anon sudah ditolak.
//
// Secrets: BECCA_JWT_SECRET (sama seperti auth-token).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { verifyToken } from '../_shared/token.ts';
import { can } from '../_shared/privileges.ts';

const CORS = {
  'Access-Control-Allow-Origin':  'https://becca-catering.vercel.app',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function isHashed(s: unknown): boolean {
  return typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
}
async function hashPassword(password: string): Promise<string> {
  const data = new TextEncoder().encode('becca_salt_v1_' + password);
  const buf  = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function err(status: number, message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}
function ok(data: unknown) {
  return new Response(JSON.stringify({ data }), { headers: { ...CORS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return err(405, 'Method not allowed');

  const JWT_SECRET = Deno.env.get('BECCA_JWT_SECRET');
  if (!JWT_SECRET) return err(500, 'BECCA_JWT_SECRET belum diset');

  let body: { token?: string; action?: string; payload?: Record<string, unknown> };
  try { body = await req.json(); } catch { return err(400, 'Invalid JSON'); }
  const { token, action, payload } = body;
  if (!token || !action) return err(400, 'token dan action wajib');

  const claims = await verifyToken(token, JWT_SECRET);
  if (!claims) return err(401, 'Sesi tidak valid atau sudah habis — silakan login ulang.');

  const sb = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  // Ambil _privileges custom (settings.id='main'.data._privileges) — mirror
  // persis Auth._getPrivileges() di js/auth.js supaya role custom apa pun
  // yang sudah dikasih izin granular tetap dihormati, bukan cuma superadmin.
  let customPrivileges: Record<string, Record<string, string>> | null = null;
  try {
    const { data: settingsRow } = await sb.from('settings').select('data').eq('id', 'main').maybeSingle();
    if (settingsRow?.data) {
      const parsed = typeof settingsRow.data === 'string' ? JSON.parse(settingsRow.data) : settingsRow.data;
      customPrivileges = parsed?._privileges || null;
    }
  } catch { /* fallback ke default privileges saja */ }

  const role = claims.role;

  try {
    switch (action) {
      case 'save_payroll': {
        if (!can(role, customPrivileges, 'emp_finance', 'all')) return err(403, 'Tidak punya izin edit payroll');
        const rec = payload as Record<string, unknown>;
        if (!rec) return err(400, 'payload wajib');
        // Payroll baru (dari generatePayroll) belum punya id — generate di sini,
        // mirror perilaku js/db.js _save() yang auto-assign id kalau kosong.
        if (!rec.id) rec.id = crypto.randomUUID();
        // emp_payroll TIDAK punya kolom updated_at (lihat NO_UPDATED_AT di
        // js/db.js) — menyertakannya bikin PostgREST menolak dengan
        // "Could not find the 'updated_at' column in the schema cache".
        const minimal = { id: rec.id, data: JSON.stringify(rec) };
        // Pakai .select() array, bukan .single() — upsert yang tidak mengubah
        // apa pun bisa balas HTTP 204 (no content) dan .single() akan error
        // PGRST116 di situasi itu. Sama seperti pola di js/db.js _save().
        const { data: rows, error } = await sb.from('emp_payroll').upsert(minimal, { onConflict: 'id' }).select();
        if (error) throw error;
        const data = rows?.[0] || minimal;
        await sb.from('activity_logs').insert({
          id: crypto.randomUUID(),
          data: JSON.stringify({ type: 'edit_emp_payroll_secure', detail: `Payroll (via secure-write) oleh ${claims.username}`, rowId: rec.id }),
          created_at: new Date().toISOString(),
        }).then(() => {}, () => {});
        return ok({ ...rec, _row: data });
      }

      case 'delete_payroll': {
        if (!can(role, customPrivileges, 'emp_finance', 'all')) return err(403, 'Tidak punya izin hapus payroll');
        const id = payload?.id as string;
        if (!id) return err(400, 'payload.id wajib');
        const { error } = await sb.from('emp_payroll').delete().eq('id', id);
        if (error) throw error;
        return ok({ id });
      }

      case 'delete_kas': {
        if (!can(role, customPrivileges, 'kas', 'all')) return err(403, 'Tidak punya izin hapus kas');
        const id = payload?.id as string;
        if (!id) return err(400, 'payload.id wajib');
        const { error } = await sb.from('kas').delete().eq('id', id);
        if (error) throw error;
        return ok({ id });
      }

      case 'change_password': {
        // Self-service — siapa pun yang login boleh ganti password sendiri,
        // tidak butuh privilege khusus, tapi password lama wajib cocok.
        const { oldPassword, newPassword } = (payload || {}) as { oldPassword?: string; newPassword?: string };
        if (!oldPassword || !newPassword) return err(400, 'oldPassword dan newPassword wajib');
        if (newPassword.length < 6) return err(400, 'Password baru minimal 6 karakter');
        const { data: row, error } = await sb.from('users').select('id, data').eq('id', claims.sub).maybeSingle();
        if (error) throw error;
        if (!row) return err(404, 'User tidak ditemukan');
        const u = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        const oldHash = await hashPassword(oldPassword);
        const matches = isHashed(u.password) ? u.password === oldHash : u.password === oldPassword;
        if (!matches) return err(401, 'Password lama salah');
        u.password = await hashPassword(newPassword);
        const { error: upErr } = await sb.from('users').update({ data: JSON.stringify(u), updated_at: new Date().toISOString() }).eq('id', row.id);
        if (upErr) throw upErr;
        return ok({ id: row.id });
      }

      case 'admin_reset_password': {
        // Admin mereset password user lain — tidak perlu password lama,
        // tapi butuh privilege Settings (sama seperti yang menggerbangi
        // tab User Management di UI).
        if (!can(role, customPrivileges, 'settings', 'all')) return err(403, 'Tidak punya izin reset password user lain');
        const { targetUserId, newPassword } = (payload || {}) as { targetUserId?: string; newPassword?: string };
        if (!targetUserId || !newPassword) return err(400, 'targetUserId dan newPassword wajib');
        if (newPassword.length < 6) return err(400, 'Password baru minimal 6 karakter');
        const { data: row, error } = await sb.from('users').select('id, data').eq('id', targetUserId).maybeSingle();
        if (error) throw error;
        if (!row) return err(404, 'User tidak ditemukan');
        const u = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        u.password = await hashPassword(newPassword);
        const { error: upErr } = await sb.from('users').update({ data: JSON.stringify(u), updated_at: new Date().toISOString() }).eq('id', row.id);
        if (upErr) throw upErr;
        await sb.from('activity_logs').insert({
          id: crypto.randomUUID(),
          data: JSON.stringify({ type: 'reset_password_secure', detail: `Password direset oleh ${claims.username}`, rowId: targetUserId }),
          created_at: new Date().toISOString(),
        }).then(() => {}, () => {});
        return ok({ id: row.id });
      }

      default:
        return err(400, `Unknown action: ${action}`);
    }
  } catch (e) {
    return err(500, (e as Error).message);
  }
});
