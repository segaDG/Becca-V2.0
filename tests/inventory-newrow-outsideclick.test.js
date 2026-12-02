/* ============================================================
   BECCA V2.0 — Automated test: baris baru Activity Line tidak
   boleh dibatalkan setelah barang dipilih dari dropdown
   ============================================================
   Bug yang diperbaiki: _ivOutsideClick() dan _invCommit()'s
   skipValidation-branch sama-sama mengecek row.itemId (properti
   di _logs) untuk menentukan apakah baris baru masih "kosong" dan
   boleh di-discard. Tapi row.itemId TIDAK PERNAH di-update oleh
   combo onSelect (lihat startLogEdit) — onSelect cuma menulis ke
   hidden input DOM (#ivf-item-<id>), baru benar2 masuk ke
   row.itemId saat _invCommit() jalan (Object.assign). Akibatnya:
   user pilih barang apapun dari dropdown lalu klik di luar baris
   (utk pindah ke field lain / tab lain) → row.itemId MASIH '' →
   selalu dianggap kosong → baris DIHAPUS dengan toast "Baris baru
   dibatalkan", walau barang sudah benar-benar dipilih.

   Bug class yang SAMA PERSIS sudah pernah terjadi & diperbaiki di
   kas.js, dan ap.js's _apOutsideClick sudah benar (baca live DOM,
   bukan row.keterangan) — persis komentarnya menyebut riwayat bug
   ini. inventory.js tidak pernah ikut diperbaiki sampai sekarang.

   Jalankan: node tests/inventory-newrow-outsideclick.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'inventory.js'), 'utf8');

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

console.log('Inventory — baris baru Activity Line tidak boleh dibatalkan setelah pilih barang\n');

test('TIDAK ada lagi: _ivOutsideClick cek row.itemId yang basi', () => {
  assert.strictEqual(/if \(row && row\._isNew && !row\.itemId\) \{\s*\n\s*cancelLogEdit/.test(src), false,
    'pola lama (cek row.itemId basi) masih ditemukan di _ivOutsideClick');
});

test('TIDAK ada lagi: _invCommit skipValidation-branch cek row.itemId yang basi', () => {
  assert.strictEqual(/if \(skipValidation && row\._isNew && !row\.itemId\) \{/.test(src), false,
    'pola lama (cek row.itemId basi) masih ditemukan di _invCommit');
});

test('fix ada: _ivOutsideClick baca itemId LIVE dari DOM via _ivReadDOM', () => {
  assert.strictEqual(/const liveItemId = _ivReadDOM\(id\)\.itemId;\s*\n\s*if \(row && row\._isNew && !liveItemId\)/.test(src), true,
    '_ivOutsideClick belum membaca itemId live dari DOM');
});

test('fix ada: _invCommit skipValidation-branch baca itemId LIVE dari DOM', () => {
  assert.strictEqual(/if \(skipValidation && row\._isNew && !_ivReadDOM\(id\)\.itemId\) \{/.test(src), true,
    '_invCommit skipValidation-branch belum membaca itemId live dari DOM');
});

console.log(`\n${passed} test lulus.`);
