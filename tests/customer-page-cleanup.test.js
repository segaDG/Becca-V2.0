/* ============================================================
   BECCA V2.0 — Automated test: Data Customer page cleanup
   ============================================================
   User minta 2 hal di modul Customer:
   1. Ganti subtitle "Manajemen data perusahaan klien catering —
      N perusahaan" jadi "Management Client" (teks statis, tidak
      lagi menampilkan count dinamis).
   2. Hapus tombol & fungsi "Recalc Harga" — tombol ini DESTRUCTIVE:
      overwrite SEMUA harga shift (Breakfast/Shift1-3/OT/Snack/Snack
      Berat) tiap customer jadi = Harga/Pax, dan nol-kan semua field
      Spare, TANPA ada cara undo. Ini jelas tool migrasi/one-time-fix
      lama (modal konfirmasinya menyebut kasus spesifik), bukan fitur
      operasional harian — dan menimbulkan risiko nyata: siapa pun
      yang klik tombol ini tanpa paham akan menghapus differensiasi
      harga per-shift yang sudah dikonfigurasi dengan sengaja untuk
      ~60 perusahaan sekaligus. User konfirmasi sistem sudah tidak
      ada bug yang butuh tool ini lagi → dihapus total (tombol,
      fungsi _bulkRecalcPrices, dan referensi export-nya).

   "Restore Pajak ke Referensi" (_bulkUpdateTax) TIDAK disentuh —
   beda fungsi, bukan yang diminta dihapus, dan tidak destruktif
   total (cuma menyentuh customer yang memang ada di data referensi
   pajak yang diketahui).

   Jalankan: node tests/customer-page-cleanup.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'customer.js'), 'utf8');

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

console.log('Customer — page header cleanup (subtitle + hapus Recalc Harga)\n');

test('page subtitle diganti jadi "Management Client" (bukan count dinamis lagi)', () => {
  assert.strictEqual(/<p>Management Client<\/p>/.test(src), true, 'subtitle belum diganti ke "Management Client"');
  assert.strictEqual(/Manajemen data perusahaan klien catering/.test(src), false, 'subtitle lama masih ada');
});

test('tombol "Recalc Harga" sudah dihapus dari page header', () => {
  assert.strictEqual(/Recalc Harga/.test(src), false, 'teks tombol "Recalc Harga" masih ada');
  assert.strictEqual(/CustomerModule\._bulkRecalcPrices\(\)/.test(src), false, 'onclick _bulkRecalcPrices() masih ada');
});

test('fungsi _bulkRecalcPrices() sudah dihapus total (bukan cuma tombolnya)', () => {
  assert.strictEqual(/async function _bulkRecalcPrices\(\)/.test(src), false, 'fungsi _bulkRecalcPrices masih ada di source');
});

test('_bulkRecalcPrices sudah dihapus dari daftar export public API', () => {
  const exportMatch = src.match(/return \{ init,[\s\S]*?\};/);
  assert.ok(exportMatch, 'export statement tidak ditemukan');
  assert.strictEqual(/_bulkRecalcPrices/.test(exportMatch[0]), false, '_bulkRecalcPrices masih di-export');
});

test('"Restore Pajak ke Referensi" (_bulkUpdateTax) TIDAK ikut dihapus — beda fungsi, bukan yang diminta', () => {
  assert.strictEqual(/Restore Pajak ke Referensi/.test(src), true, 'tombol Restore Pajak ke Referensi semestinya tetap ada');
  assert.strictEqual(/async function _bulkUpdateTax\(\)/.test(src), true, 'fungsi _bulkUpdateTax semestinya tetap ada');
});

console.log(`\n${passed} test lulus.`);
