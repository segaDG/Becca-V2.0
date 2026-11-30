// BECCA — Minimal signed token (JWT-shaped, HMAC-SHA256) for Edge Functions.
// Tidak pakai library eksternal — cuma Web Crypto API bawaan Deno, konsisten
// dengan pola signing yang sudah ada di supabase/functions/send-push/index.ts.
//
// Token ini BUKAN pengganti Supabase Auth — cuma dipakai supaya
// supabase/functions/secure-write bisa tahu "siapa yang request" tanpa
// percaya begitu saja pada data yang dikirim client. Ditandatangani oleh
// auth-token setelah verifikasi username/password server-side, diverifikasi
// ulang oleh secure-write sebelum eksekusi tulis yang sensitif.

function b64url(data: ArrayBuffer | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export interface BeccaTokenPayload {
  sub: string;      // user id
  username: string;
  role: string;
  iat: number;
  exp: number;
}

export async function signToken(payload: BeccaTokenPayload, secret: string): Promise<string> {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'BECCA' }));
  const body   = b64url(JSON.stringify(payload));
  const toSign = `${header}.${body}`;
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(toSign));
  return `${toSign}.${b64url(sig)}`;
}

/** Return payload kalau valid (signature cocok + belum expired), null kalau tidak. */
export async function verifyToken(token: string, secret: string): Promise<BeccaTokenPayload | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const key = await hmacKey(secret);
    const valid = await crypto.subtle.verify(
      'HMAC', key, b64urlDecode(sig), new TextEncoder().encode(`${header}.${body}`)
    );
    if (!valid) return null;
    const payload: BeccaTokenPayload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
    if (!payload.exp || Math.floor(Date.now() / 1000) >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}
