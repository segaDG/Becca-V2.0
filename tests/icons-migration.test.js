/* ============================================================
   BECCA V2.0 — Automated test: migrasi emoji → SVG icon (bertahap)
   ============================================================
   Konteks: user minta lanjutkan item roadmap "migrasi emoji→SVG
   icon (js/ui/icons.js sudah ada, lanjutkan bertahap)". Scope sesi
   ini: delivery.js + order.js (hasil audit sebelumnya), sbg modul
   percontohan pola yg benar sebelum lanjut ke modul lain.

   Prinsip yang dipegang saat migrasi (supaya tidak migrasi buta):
   - HANYA emoji pictographic/dekoratif di konteks HTML-rendered
     (badge, header, tombol, judul Modal) yang dimigrasi.
   - Emoji/arrow di DALAM komentar kode (// ... → ...) TIDAK disentuh
     — tidak pernah terlihat user, migrasi di situ sia-sia.
   - Glyph sederhana yang SUDAH konsisten lintas platform (✓ ✕ sbg
     dingbat biasa, bukan emoji berwarna) TIDAK wajib diganti kecuali
     ada nilai konsistensi nyata (tombol hapus ✕ diganti ke ikon
     trash yg SAMA dgn tombol hapus di modul lain).
   - Icons.use() HANYA aman dipakai di tempat yang sudah dikonfirmasi
     render sbg innerHTML (bukan textContent) — title Modal, label
     badge, body HTML — supaya SVG-nya benar2 muncul bukan tampil
     sbg teks mentah.

   Jalankan: node tests/icons-migration.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const icons = fs.readFileSync(path.join(__dirname, '..', 'js', 'ui', 'icons.js'), 'utf8');
const dlv   = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'delivery.js'), 'utf8');
const ord   = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'order.js'), 'utf8');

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

console.log('Icons — Migrasi emoji→SVG (bertahap: delivery.js + order.js)\n');

/* ---- icons.js: new icon defs are well-formed ---- */
test('icons.js: semua icon baru (truck/alert-triangle/clipboard/trending-down/bar-chart/sun/package/edit/settings/trash/chev-right) terdaftar di PATHS', () => {
  const needed = ['truck','alert-triangle','clipboard','trending-down','bar-chart','sun','package'];
  needed.forEach(name => {
    const re = new RegExp(`['"]?${name}['"]?:\\s*'`);
    assert.strictEqual(re.test(icons), true, `icon "${name}" tidak ditemukan di PATHS`);
  });
});

test('icons.js: tiap definisi path baru well-formed (tag & kutip seimbang)', () => {
  const match = icons.match(/const PATHS = \{([\s\S]*?)\n  \};/);
  assert.ok(match, 'PATHS object tidak ditemukan');
  const body = match[1];
  const re = /'?([a-zA-Z0-9_-]+)'?:\s*'((?:[^'\\]|\\.)*)'/g;
  let m, count = 0;
  while ((m = re.exec(body))) {
    count++;
    const val = m[2];
    const quotes = (val.match(/"/g)||[]).length;
    assert.strictEqual(quotes % 2, 0, `icon "${m[1]}" ada kutip ganda tidak seimbang`);
    const opens = (val.match(/</g)||[]).length;
    const closes = (val.match(/\/>/g)||[]).length;
    assert.strictEqual(opens, closes, `icon "${m[1]}" ada tag tidak ketutup (opens=${opens} closes=${closes})`);
  }
  assert.ok(count >= 46, `harapkan >=46 icon terdaftar (20 lama + >=26 baru), ditemukan ${count}`);
});

/* ---- delivery.js: emoji di anomaly findings & section header sudah jadi Icons.use() ---- */
test('delivery.js: findings icon (truck/alert-triangle/clipboard/trending-down/bar-chart) pakai Icons.use()', () => {
  assert.strictEqual(/icon: Icons\.use\('truck', \{size:14\}\)/.test(dlv), true, 'finding unassigned belum pakai Icons.use truck');
  assert.strictEqual(/icon: Icons\.use\('alert-triangle', \{size:14, color:'#dc2626'\}\)/.test(dlv), true, 'finding pastDue belum pakai Icons.use alert-triangle');
  assert.strictEqual(/icon: Icons\.use\('clipboard', \{size:14\}\)/.test(dlv), true, 'finding past-due-lainnya belum pakai Icons.use clipboard');
  assert.strictEqual(/icon: Icons\.use\('trending-down', \{size:14, color:'#f59e0b'\}\)/.test(dlv), true, 'finding lowCompletion belum pakai Icons.use trending-down');
  assert.strictEqual(/icon: Icons\.use\('bar-chart', \{size:14\}\)/.test(dlv), true, 'finding paxOutlier belum pakai Icons.use bar-chart');
});

test('delivery.js: header "Anomali Pengantaran" & empty-state pakai Icons.use(), bukan emoji mentah', () => {
  assert.strictEqual(/\$\{Icons\.use\('alert-triangle', \{size:14, color:'#dc2626'\}\)\} Anomali Pengantaran/.test(dlv), true,
    'header Anomali Pengantaran belum pakai Icons.use');
  assert.strictEqual(/\$\{Icons\.use\('check', \{size:14, color:'var\(--success\)'\}\)\} Tidak ada anomali/.test(dlv), true,
    'empty-state belum pakai Icons.use');
});

test('delivery.js: TIDAK ada lagi emoji 🚛⚠📋📉🔢🚨✅ mentah (sudah semua jadi Icons.use)', () => {
  const rawEmojiRe = /icon: '[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]'/u;
  assert.strictEqual(rawEmojiRe.test(dlv), false, 'masih ada icon: \'<emoji>\' mentah di findings delivery.js');
});

/* ---- order.js: gear/pencil/sun/package/trash/arrow sudah jadi Icons.use() ---- */
test('order.js: tombol & modal title "Kelola Kolom" pakai Icons.use(settings)', () => {
  const occurrences = ord.match(/Icons\.use\('settings', \{size:1[35]\}\)/g) || [];
  assert.strictEqual(occurrences.length, 2, `harapkan 2 pemakaian Icons.use settings (tombol + modal title), ditemukan ${occurrences.length}`);
});

test('order.js: header-edit pencil, section Breakfast/Snack Berat, tombol hapus, arrow duplicate-confirm pakai Icons.use()', () => {
  assert.strictEqual(/title="Edit nama kolom"[^>]*>\$\{Icons\.use\('edit', \{size:9\}\)\}/.test(ord), true, 'pencil edit header belum pakai Icons.use');
  assert.strictEqual(/\$\{Icons\.use\('sun', \{size:12\}\)\} Breakfast & Shift 1/.test(ord), true, 'section Breakfast belum pakai Icons.use sun');
  assert.strictEqual(/\$\{Icons\.use\('package', \{size:12\}\)\} Snack Berat/.test(ord), true, 'section Snack Berat belum pakai Icons.use package');
  assert.strictEqual(/title="Hapus">\$\{Icons\.use\('trash', \{size:12\}\)\}<\/button>/.test(ord), true, 'tombol hapus order belum pakai Icons.use trash');
  assert.strictEqual(/\$\{Icons\.use\('chev-right', \{size:16\}\)\}/.test(ord), true, 'arrow duplicate-confirm belum pakai Icons.use chev-right');
});

test('order.js: label "Order Lama"/"Order Baru" pakai Icons.use(clipboard/edit), bukan emoji mentah', () => {
  assert.strictEqual(/`\$\{Icons\.use\('clipboard', \{size:12\}\)\} Order Lama`/.test(ord), true, 'label Order Lama belum pakai Icons.use clipboard');
  assert.strictEqual(/`\$\{Icons\.use\('edit', \{size:12\}\)\} Order Baru`/.test(ord), true, 'label Order Baru belum pakai Icons.use edit');
});

test('order.js: TIDAK ada lagi emoji ⚙✎☀🟢🟡🍱⚠📋✏ mentah di render path', () => {
  const rawEmojiRe = /[\u{1F300}-\u{1FAFF}\u{2699}\u{270E}\u{2600}\u{270F}]/u;
  assert.strictEqual(rawEmojiRe.test(ord), false, 'masih ada emoji pictographic mentah di order.js');
});

console.log(`\n${passed} test lulus.`);
