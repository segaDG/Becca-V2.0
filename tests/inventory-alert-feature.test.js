/* ============================================================
   BECCA V2.0 — Automated test: Stok Menipis — sort header, filter
   pemakaian, sembunyikan barang + tooltip kartu sync tidak native
   ============================================================
   Fitur baru di tab "Stok Menipis" (renderAlert):
   1. Header kolom bisa diklik utk sort (nama/stok/avgDaily/saran/
      vendor/harga), toggle asc/desc — _alertSort().
   2. Filter "Min. pakai/hari" — sembunyikan barang yang pemakaian
      hariannya di bawah ambang yang diisi user — _setAlertMinUsage().
   3. Tombol "✕" per baris menandai item.excludeFromRestock=true
      (disimpan ke DB via DB.saveInventoryItem, BUKAN localStorage —
      supaya konsisten utk semua user/device) — _toggleRestockHide().
      Toggle "Tampilkan yang di-hide" (_toggleAlertShowHidden) utk
      meninjau/mengembalikan barang yang sudah disembunyikan.

   Perbaikan terpisah: kartu "Sync Form Produksi" sebelumnya pakai
   title="" (tooltip native browser) yang terlihat terpotong di atas
   kartu — tooltip native TIDAK BISA dikontrol posisi/clipping-nya
   lewat CSS halaman sama sekali. Diganti pakai sistem tooltip custom
   yang sudah ada (Utils._initHelpTipHandler, dipakai Utils.helpTip()
   utk ikon "i" di banyak header tabel) — isHelpTip() diperluas
   (aman, backward-compatible) supaya elemen APA PUN dengan atribut
   data-tip langsung ikut memicu popup custom position:fixed yang
   sama, tanpa perlu ikut gaya ikon bulat .help-tip.

   Jalankan: node tests/inventory-alert-feature.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const invSrc   = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'inventory.js'), 'utf8');
const utilsSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'utils.js'), 'utf8');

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

console.log('Inventory — fitur Stok Menipis (sort/filter/hide) + tooltip kartu sync\n');

test('fix ada: kartu Sync Form Produksi pakai data-tip, bukan title="" native', () => {
  assert.strictEqual(/data-tip="\$\{Utils\.esc\(f\.tanggal \+ ' ' \+ shiftLabel\)\}"/.test(invSrc), true,
    'kartu sync belum pakai data-tip custom tooltip');
  assert.strictEqual(/title="\$\{f\.tanggal\} \$\{shiftLabel\}"/.test(invSrc), false,
    'kartu sync masih pakai title="" native (clipping tidak bisa dikontrol)');
});

test('fix ada: _renderSyncDashboard init custom tooltip system (idempotent, aman dipanggil berkali-kali)', () => {
  assert.strictEqual(/Utils\._injectHelpTipCss\?\.\(\);\s*\n\s*Utils\._initHelpTipHandler\?\.\(\);/.test(invSrc), true,
    '_renderSyncDashboard belum memanggil init tooltip custom');
});

test('fix ada: isHelpTip di utils.js kenali data-tip langsung, bukan cuma class .help-tip', () => {
  assert.strictEqual(/const isHelpTip = \(t\) => t && \(\(t\.classList && t\.classList\.contains\('help-tip'\)\) \|\| \(t\.dataset && t\.dataset\.tip !== undefined\)\);/.test(utilsSrc), true,
    'isHelpTip belum diperluas utk menerima data-tip tanpa class .help-tip');
});

test('fitur ada: _alertSort() tersedia & di-ekspor', () => {
  assert.strictEqual(/function _alertSort\(field\)/.test(invSrc), true, '_alertSort tidak ditemukan');
  assert.strictEqual(/_alertSort, _setAlertMinUsage, _toggleAlertShowHidden, _toggleRestockHide,/.test(invSrc), true,
    'fungsi fitur baru belum di-ekspor di return object module');
});

test('fitur ada: renderAlert menghitung rows via _suggestRestock SEBELUM sort (bukan di dalam render loop)', () => {
  assert.strictEqual(/\.map\(item => \(\{ item, s: _suggestRestock\(item\) \}\)\);/.test(invSrc), true,
    'perhitungan _suggestRestock per item sebelum sort tidak ditemukan');
});

test('fitur ada: filter min-usage (_alertMinUsage) diterapkan sebelum render', () => {
  assert.strictEqual(/if \(_alertMinUsage <= 0\) return true;\s*\n\s*const avgDaily = \(_usage30ByItem\[i\.id\]\|\|0\) \/ _alertDays;\s*\n\s*return avgDaily >= _alertMinUsage;/.test(invSrc), true,
    'filter _alertMinUsage tidak ditemukan di renderAlert');
});

test('fitur ada: _toggleRestockHide menyimpan ke DB (item.excludeFromRestock), bukan localStorage', () => {
  assert.strictEqual(/item\.excludeFromRestock = !prevVal;[\s\S]{0,120}DB\.saveInventoryItem\(\{\.\.\.item\}\)/.test(invSrc), true,
    '_toggleRestockHide belum menyimpan excludeFromRestock via DB.saveInventoryItem');
});

test('fitur ada: default hidden (excludeFromRestock=true) dikecualikan dari tabel kecuali _alertShowHidden aktif', () => {
  assert.strictEqual(/\(_alertShowHidden \? lowAll : lowAll\.filter\(i => i\.excludeFromRestock !== true\)\)/.test(invSrc), true,
    'logika show/hide berbasis _alertShowHidden tidak ditemukan');
});

console.log(`\n${passed} test lulus.`);
