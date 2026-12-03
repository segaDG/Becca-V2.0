/* ============================================================
   BECCA V2.0 — Automated test: migrasi emoji→SVG icon (batch 4)
   ============================================================
   Scope sesi ini:
   1. settings.js — card "💰 Kas Kecil" di panel Data Management:
      emoji dihapus (card lain di sekitarnya, misal 🛒 Order Catering,
      SENGAJA tidak disentuh — scope cuma yang diminta user).
   2. inventory.js — fitur tampilkan/sembunyikan ("hide") di tab
      Stok Menipis:
      - Tombol ringkasan "👁 Tampilkan yang di-hide (N)" /
        "🙈 Sembunyikan yang di-hide (N)" → emoji dihapus (ada teks
        label di sampingnya, jadi hapus aman, button tetap jelas).
      - Tombol per-baris (icon-only, TANPA teks sama sekali) →
        BUKAN dihapus polos (kalau dihapus, button jadi kosong/
        tidak kelihatan ada aksi apa) — pakai Icons.use('eye'/'eye-off')
        karena kebetulan ada match icon yang proper utk konsep show/hide.
      - Custom confirm-dialog icon (🙈) saat user klik hide →
        migrasi ke Icons.use('alert-triangle', color #f59e0b) —
        pola SAMA EXACT dengan Modal.confirm() bawaan (modal.js:98),
        karena komentar di kode bilang dialog ini sengaja dibuat
        manual utk mengikuti pola Modal.confirm().

   Catatan: ✨ "Saran Restock Otomatis" DEKAT fitur hide ini SENGAJA
   tidak disentuh — itu dekorasi utk fitur lain (auto-PO suggestion),
   bukan bagian dari show/hide yang diminta user.

   Jalankan: node tests/icons-migration-4.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const settings = read('js/modules/settings.js');
const inv      = read('js/modules/inventory.js');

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

console.log('Icons — Migrasi emoji→SVG batch 4 (settings card Kas Kecil + inventory show/hide)\n');

test('settings.js: card "Kas Kecil" di Data Management sudah tanpa emoji 💰', () => {
  assert.strictEqual(/<div style="font-size:13px;font-weight:600;margin-bottom:4px">Kas Kecil<\/div>/.test(settings), true,
    'card title Kas Kecil masih ada emoji 💰');
});

test('settings.js: card sibling lain (Order Catering dkk) TIDAK disentuh — di luar scope permintaan', () => {
  assert.strictEqual(/🛒 Order Catering/.test(settings), true,
    'card Order Catering semestinya tetap emoji mentah (di luar scope — hanya card Kas Kecil yg diminta)');
});

test('inventory.js: tombol ringkasan show/hide (ada teks label) emoji dihapus', () => {
  assert.strictEqual(/\$\{_alertShowHidden \? 'Sembunyikan yang di-hide \('\+hiddenCount\+'\)' : 'Tampilkan yang di-hide \('\+hiddenCount\+'\)'\}/.test(inv), true,
    'tombol ringkasan show/hide masih ada emoji 👁/🙈');
});

test('inventory.js: tombol per-baris (icon-only) pakai Icons.use(eye/eye-off), bukan dihapus polos', () => {
  assert.strictEqual(/\$\{isHidden \? Icons\.use\('eye',\{size:13\}\) : Icons\.use\('eye-off',\{size:13\}\)\}/.test(inv), true,
    'tombol per-baris belum migrasi ke Icons.use eye/eye-off');
});

test('inventory.js: custom confirm-dialog icon hide-item pakai Icons.use(alert-triangle), sama pola dgn Modal.confirm()', () => {
  assert.strictEqual(/<div class="confirm-icon warning">\$\{Icons\.use\('alert-triangle',\{size:24,color:'#f59e0b'\}\)\}<\/div>/.test(inv), true,
    'confirm-icon dialog hide-item belum pakai Icons.use alert-triangle');
});

test('inventory.js: ✨ "Saran Restock Otomatis" TIDAK disentuh — dekorasi fitur lain, di luar scope show/hide', () => {
  assert.strictEqual(/<span style="font-size:16px">✨<\/span>/.test(inv), true,
    'sparkle Saran Restock Otomatis semestinya tetap emoji mentah (bukan bagian fitur show/hide)');
});

console.log(`\n${passed} test lulus.`);
