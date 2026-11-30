/* ============================================================
   BECCA V2.0 — SecureWrite
   Jembatan ke Supabase Edge Function (secure-write) untuk operasi
   paling sensitif: payroll, hapus kas, ganti password.
   Lihat supabase/functions/secure-write/index.ts untuk logikanya,
   dan js/auth.js (Auth.login) untuk dari mana token-nya didapat.
   ============================================================ */
const SecureWrite = {
  _TOKEN_KEY: 'becca_svc_token',
  _FN_URL: null,

  _getFnUrl(name) {
    if (!this._FN_URL) {
      // Pakai URL Supabase yang sama dengan DB module (lihat js/db.js)
      const base = (typeof DB !== 'undefined' && DB._getSupabaseUrl)
        ? DB._getSupabaseUrl()
        : 'https://pevwkyrsfpmzhwxkoask.supabase.co';
      this._FN_URL = base.replace(/\/$/, '') + '/functions/v1/';
    }
    return this._FN_URL + name;
  },

  setToken(token) {
    try { sessionStorage.setItem(this._TOKEN_KEY, token); } catch {}
  },
  clearToken() {
    try { sessionStorage.removeItem(this._TOKEN_KEY); } catch {}
  },
  _getToken() {
    try { return sessionStorage.getItem(this._TOKEN_KEY); } catch { return null; }
  },

  async _call(action, payload) {
    const token = this._getToken();
    if (!token) throw new Error('Sesi keamanan tidak ditemukan — silakan logout lalu login ulang.');
    const anonKey = (typeof DB !== 'undefined' && DB._getSupabaseKey) ? DB._getSupabaseKey() : '';
    let res;
    try {
      res = await fetch(this._getFnUrl('secure-write'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${anonKey}` },
        body: JSON.stringify({ token, action, payload }),
      });
    } catch (e) {
      throw new Error('Tidak bisa terhubung ke server keamanan. Periksa koneksi internet.');
    }
    let json;
    try { json = await res.json(); } catch { json = {}; }
    if (!res.ok || json.error) throw new Error(json.error || `Operasi ditolak server (${res.status})`);
    return json.data;
  },

  savePayroll(rec)                         { return this._call('save_payroll', rec); },
  deletePayroll(id)                        { return this._call('delete_payroll', { id }); },
  deleteKas(id)                            { return this._call('delete_kas', { id }); },
  changePassword(oldPassword, newPassword) { return this._call('change_password', { oldPassword, newPassword }); },
  adminResetPassword(targetUserId, newPassword) { return this._call('admin_reset_password', { targetUserId, newPassword }); },
};
window.SecureWrite = SecureWrite;
