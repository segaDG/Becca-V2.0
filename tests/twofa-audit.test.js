/* ============================================================
   BECCA V2.0 — Automated test: audit fitur 2FA
   ============================================================
   User minta "check fitur 2fa". Ditemukan 3 bug, semua di-fix:

   1. settings.js disable2FA() & regenerateBackupCodes() pakai
      Modal.confirm({onConfirm, okText}) — pola yang TIDAK DIDUKUNG
      sama sekali oleh Modal.confirm() (lihat js/ui/modal.js: cuma
      return Promise<boolean>, baca opts.confirmText bukan okText,
      tidak pernah invoke opts.onConfirm). Klik "Ya, matikan" / klik
      "Generate" sebelumnya TIDAK melakukan apa-apa. Fix: pola
      await Modal.confirm() + cek boolean, SAMA seperti semua
      pemanggilan Modal.confirm() lain di settings.js.

   2. two-factor.js hash OTP pakai SHA-256 + salt STATIS yang
      hardcoded di source (bisa dibaca siapa saja). Karena OTP cuma
      6 digit (1 juta kemungkinan), brute-force OFFLINE (baca hash
      dari localStorage, coba semua 1 juta kombinasi) makan waktu
      <1 detik (diverifikasi langsung — lihat catatan sesi). Fix:
      PBKDF2 (100,000 iterasi) + salt RANDOM per-OTP, bikin
      brute-force 1 juta kombinasi jadi puluhan menit, bukan instan,
      sementara verify user asli tetap cepat (<50ms).

   3. two-factor.js limit percobaan OTP (MAX_ATTEMPTS=5) disimpan di
      in-memory Map yang RESET tiap module di-load ulang (page
      reload). Pending OTP di localStorage (valid 5 menit) TIDAK
      ikut reset, jadi attacker bisa reload halaman berulang utk
      dapat 5 percobaan baru terus dalam window 5 menit itu. Fix:
      attempt count disimpan DI DALAM object `pending` yang sama di
      localStorage, jadi reload tidak mereset budget percobaan.

   Jalankan: node tests/twofa-audit.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const settings = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'settings.js'), 'utf8');
const twofaSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'two-factor.js'), 'utf8');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok - ${name}`);
  } catch (e) {
    console.error(`  FAIL - ${name}`);
    console.error(`    ${e.message}`);
    process.exitCode = 1;
  }
}

console.log('2FA — audit: Modal.confirm pattern, OTP hash strength, attempt persistence\n');

test('settings.js: disable2FA() pakai await Modal.confirm() + cek boolean, BUKAN onConfirm callback', () => {
  const fnMatch = settings.match(/async function disable2FA\(\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, 'disable2FA tidak ditemukan');
  const body = fnMatch[0];
  assert.strictEqual(/const ok = await Modal\.confirm\(\{/.test(body), true, 'disable2FA belum await Modal.confirm()');
  assert.strictEqual(/if \(!ok\) return;/.test(body), true, 'disable2FA belum cek hasil boolean confirm');
  assert.strictEqual(/onConfirm/.test(body), false, 'disable2FA masih pakai pola onConfirm yang tidak didukung');
  assert.strictEqual(/confirmText: 'Ya, matikan'/.test(body), true, 'disable2FA belum pakai confirmText (bukan okText)');
});

test('settings.js: regenerateBackupCodes() pakai await Modal.confirm() + cek boolean, BUKAN onConfirm callback', () => {
  const fnMatch = settings.match(/async function regenerateBackupCodes\(\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, 'regenerateBackupCodes tidak ditemukan');
  const body = fnMatch[0];
  assert.strictEqual(/const ok = await Modal\.confirm\(\{/.test(body), true, 'regenerateBackupCodes belum await Modal.confirm()');
  assert.strictEqual(/if \(!ok\) return;/.test(body), true, 'regenerateBackupCodes belum cek hasil boolean confirm');
  assert.strictEqual(/onConfirm/.test(body), false, 'regenerateBackupCodes masih pakai pola onConfirm yang tidak didukung');
});

test('two-factor.js: OTP hash pakai PBKDF2 + salt random per-OTP (bukan SHA-256 + salt statis)', () => {
  assert.strictEqual(/async function _hashOTP\(code, salt\)/.test(twofaSrc), true, '_hashOTP tidak ditemukan');
  assert.strictEqual(/name: 'PBKDF2'/.test(twofaSrc), true, '_hashOTP belum pakai PBKDF2');
  assert.strictEqual(/function _randomSalt\(/.test(twofaSrc), true, '_randomSalt tidak ditemukan (salt harus random per-OTP)');
  assert.strictEqual(/const salt = _randomSalt\(\);\s*\n\s*const hash = await _hashOTP\(code, salt\);/.test(twofaSrc), true,
    'sendOTP belum generate salt random & pakai _hashOTP');
});

test('two-factor.js: backup codes TETAP pakai _sha256 lama (tidak diubah — hash lama di DB jangan jadi invalid)', () => {
  assert.strictEqual(/async function _sha256\(str\) \{\s*\n\s*const buf = await crypto\.subtle\.digest\('SHA-256', new TextEncoder\(\)\.encode\('becca_2fa_salt_' \+ str\)\);/.test(twofaSrc), true,
    '_sha256 (dipakai backup codes) semestinya tidak diubah — breaking change utk hash yg sudah tersimpan di DB');
  assert.strictEqual(/async function useBackupCode\(user, inputCode\) \{[\s\S]*?_sha256\(/.test(twofaSrc), true,
    'useBackupCode semestinya masih pakai _sha256 (bukan _hashOTP)');
});

test('two-factor.js: attempt count OTP disimpan di object pending (localStorage), BUKAN in-memory Map', () => {
  assert.strictEqual(/const _attempts = new Map\(\)/.test(twofaSrc), false, 'in-memory Map _attempts masih ada (harusnya sudah dihapus)');
  assert.strictEqual(/const attempts = \(pending\.attempts \|\| 0\) \+ 1;/.test(twofaSrc), true,
    'verifyOTP belum baca attempts dari pending object');
  assert.strictEqual(/pending\.attempts = attempts;\s*\n\s*try \{ localStorage\.setItem\(OTP_PENDING_KEY, JSON\.stringify\(pending\)\); \} catch \{\}/.test(twofaSrc), true,
    'verifyOTP belum persist attempts yang di-update kembali ke localStorage SEBELUM verify (supaya reload tidak reset)');
});

test('two-factor.js: sendOTP() reset attempts ke 0 saat generate OTP baru', () => {
  assert.strictEqual(/userId: user\.id, hash, salt, exp: Date\.now\(\) \+ OTP_TTL_MS, channel, attempts: 0,/.test(twofaSrc), true,
    'sendOTP belum set attempts:0 di pending object baru');
});

console.log(`\n${passed} test lulus.`);
