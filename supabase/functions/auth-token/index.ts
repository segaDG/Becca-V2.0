// BECCA — Edge Function: verifikasi login server-side + mint token tervalidasi.
//
// Login utama tetap di js/auth.js (custom session, tidak diubah). Fungsi ini
// dipanggil TAMBAHAN setelah login sukses, murni untuk mendapat token yang
// bisa diverifikasi server — dipakai oleh secure-write untuk operasi
// sensitif (payroll, hapus kas, ganti password). Kalau panggilan ke sini
// gagal (network/dsb), login tetap jalan seperti biasa — lihat js/auth.js.
//
// Secrets yang dibutuhkan (Edge Functions → Secrets):
//   BECCA_JWT_SECRET  = string acak panjang, BUKAN password siapa pun.
//     generate misal: openssl rand -base64 48
// SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY sudah otomatis tersedia di semua
// Edge Function Supabase — tidak perlu diset manual.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { signToken } from '../_shared/token.ts';

const CORS = {
  'Access-Control-Allow-Origin':  'https://becca-catering.vercel.app',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const TOKEN_TTL_SECONDS = 24 * 60 * 60; // 24 jam — sesi app sendiri sudah auto-logout 30 menit idle

function isHashed(s: unknown): boolean {
  return typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
}

async function hashPassword(password: string): Promise<string> {
  const data = new TextEncoder().encode('becca_salt_v1_' + password);
  const buf  = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: CORS });
  }

  const JWT_SECRET = Deno.env.get('BECCA_JWT_SECRET');
  if (!JWT_SECRET) {
    return new Response(JSON.stringify({ error: 'BECCA_JWT_SECRET belum diset' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  let body: { username?: string; password?: string };
  try { body = await req.json(); } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400, headers: CORS });
  }
  const { username, password } = body;
  if (!username || !password) {
    return new Response(JSON.stringify({ error: 'username dan password wajib' }), { status: 400, headers: CORS });
  }

  const sb = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  try {
    const { data: rows, error } = await sb.from('users').select('id, data');
    if (error) throw error;

    const hashedInput = await hashPassword(password);
    let matchRow: { id: string; data: unknown } | null = null;
    let matchUser: Record<string, unknown> | null = null;

    for (const row of rows || []) {
      let u: Record<string, unknown>;
      try { u = typeof row.data === 'string' ? JSON.parse(row.data) : (row.data as Record<string, unknown>); }
      catch { continue; }
      if (!u || typeof u.username !== 'string') continue;
      if (u.username.toLowerCase() !== username.toLowerCase()) continue;
      if (u.aktif === false) continue;

      const stored = u.password;
      if (isHashed(stored)) {
        if (stored === hashedInput) { matchRow = row; matchUser = u; break; }
      } else if (stored === password) {
        // Legacy plaintext — match, lalu auto-upgrade ke hash (mirror Auth.login)
        matchRow = row; matchUser = u;
        u.password = hashedInput;
        sb.from('users').update({ data: JSON.stringify(u), updated_at: new Date().toISOString() })
          .eq('id', row.id).then(() => {}, () => {});
        break;
      }
    }

    if (!matchRow || !matchUser) {
      return new Response(JSON.stringify({ error: 'Username atau password salah, atau akun tidak aktif' }), {
        status: 401, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const now = Math.floor(Date.now() / 1000);
    const token = await signToken({
      sub: matchRow.id,
      username: matchUser.username as string,
      role: (matchUser.role as string) || 'viewer',
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    }, JWT_SECRET);

    return new Response(JSON.stringify({ token }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
