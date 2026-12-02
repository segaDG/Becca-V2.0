/* ============================================================
   BECCA V2.0 — Automated test: Kas Kecil Qty/Harga Satuan harus
   bisa input desimal koma (format Indonesia), sama seperti bug yang
   sudah 2x diperbaiki di inventory.js (Activity Line, Stok Opname)
   dan baru saja di ap.js (modal Tambah/Edit AP, GridSelect).
   ============================================================
   Bug: baris utama tabel Kas Kecil (qty & harga satuan) pakai
   `type="text" inputmode="numeric" pattern="[0-9]*"` — pattern ini
   hanya mengizinkan digit 0-9 di keyboard mobile, user tidak bisa
   ketik koma sama sekali. Lebih fatal lagi, pembacaannya (_calcTotal,
   _readRowFromDOM) pakai parseFloat() polos: parseFloat("0,6") = 0
   (bukan NaN!) karena parseFloat berhenti di karakter non-digit
   pertama — nilai desimal hilang diam-diam jadi 0, bukan error.

   GridSelect fill/paste (_onGridFill/_onGridPaste) punya bug kedua:
   parser angka buatan sendiri men-strip SEMUA titik tanpa syarat
   sebelum parseFloat — titik desimal literal (paste "0.6") malah
   disalahartikan sbg pemisah ribuan dan hilang ("0.6"→"06"→6).
   Keduanya ikut diberi rollback kalau DB.saveKas() gagal (row di
   memori sempat dimutasi duluan sebelum save, sama seperti bug yang
   baru diperbaiki di ap.js).

   Fix: semua situs baca angka pakai Utils.parseNum() (comma-aware,
   hanya strip titik yg benar2 berpola pemisah ribuan).

   Dibuktikan via scratch-test: Utils.parseNum("0,6")=0.6 (vs
   parseFloat("0,6")=0) dan Utils.parseNum("0.6")=0.6 (vs pendekatan
   strip-titik lama yg hasilnya 6) — sebelum ditutup di sini dgn
   regression guard zero-dependency ini.

   Jalankan: node tests/kas-decimal-qty.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'kas.js'), 'utf8');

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

console.log('Kas Kecil — Qty/Harga Satuan harus bisa desimal koma\n');

test('TIDAK ada lagi: input qty/hargaSatuan pattern="[0-9]*" (blokir keyboard desimal mobile)', () => {
  assert.strictEqual(/pattern="\[0-9\]\*"/.test(src), false, 'masih ada pattern="[0-9]*" di kas.js');
});

test('fix ada: input qty baris utama pakai inputmode="decimal"', () => {
  assert.strictEqual(/id="ks-qty-\$\{r\.id\}" oninput="KasModule\._calcTotal/.test(src), true, 'id ks-qty tidak ditemukan');
  assert.strictEqual(/type="text" inputmode="decimal" value="\$\{r\.qty\|\|0\}"/.test(src), true,
    'input qty baris utama belum inputmode="decimal"');
});

test('fix ada: input hargaSatuan baris utama pakai inputmode="decimal"', () => {
  assert.strictEqual(/type="text" inputmode="decimal" value="\$\{r\.hargaSatuan\|\|0\}"/.test(src), true,
    'input hargaSatuan baris utama belum inputmode="decimal"');
});

test('TIDAK ada lagi: _calcTotal / _readRowFromDOM baca qty/harga via parseFloat polos', () => {
  assert.strictEqual(/const qty\s*=\s*parseFloat\(document\.getElementById\('ks-qty-'\+id\)/.test(src), false,
    '_calcTotal masih parseFloat polos utk qty');
  assert.strictEqual(/const harga\s*=\s*parseFloat\(document\.getElementById\('ks-harga-'\+id\)/.test(src), false,
    '_calcTotal masih parseFloat polos utk harga');
  assert.strictEqual(/qty:\s*parseFloat\(get\('qty'\)\?\.value\)/.test(src), false,
    '_readRowFromDOM masih parseFloat polos utk qty');
  assert.strictEqual(/hargaSatuan:\s*parseFloat\(get\('harga'\)\?\.value\)/.test(src), false,
    '_readRowFromDOM masih parseFloat polos utk hargaSatuan');
});

test('fix ada: _calcTotal & _readRowFromDOM baca qty/harga via Utils.parseNum', () => {
  assert.strictEqual(/const qty\s*=\s*Utils\.parseNum\(document\.getElementById\('ks-qty-'\+id\)\?\.value\)\s*\|\|\s*0;/.test(src), true,
    '_calcTotal belum pakai Utils.parseNum utk qty');
  assert.strictEqual(/const harga\s*=\s*Utils\.parseNum\(document\.getElementById\('ks-harga-'\+id\)\?\.value\)\s*\|\|\s*0;/.test(src), true,
    '_calcTotal belum pakai Utils.parseNum utk harga');
  assert.strictEqual(/qty:\s*Utils\.parseNum\(get\('qty'\)\?\.value\)\s*\|\|\s*0,/.test(src), true,
    '_readRowFromDOM belum pakai Utils.parseNum utk qty');
  assert.strictEqual(/hargaSatuan:\s*Utils\.parseNum\(get\('harga'\)\?\.value\)\s*\|\|\s*0,/.test(src), true,
    '_readRowFromDOM belum pakai Utils.parseNum utk hargaSatuan');
});

test('TIDAK ada lagi: GridSelect fill/paste pakai regex strip-titik buatan sendiri (bug titik desimal literal)', () => {
  const stripAllDotsPattern = /replace\(\/\[Rp\\s\\u00a0\.\]\/g,''\)\.replace\(','/;
  assert.strictEqual(stripAllDotsPattern.test(src), false,
    'parser lama (strip semua titik tanpa syarat) masih ada di _onGridFill/_onGridPaste');
});

test('fix ada: _onGridFill & _onGridPaste pakai Utils.parseNum utk qty/hargaSatuan', () => {
  const occurrences = src.match(/isNum \? Utils\.parseNum\(val\) : val/g) || [];
  assert.strictEqual(occurrences.length, 2, `_onGridFill/_onGridPaste harus ada 2 pemanggilan Utils.parseNum(val) (ditemukan ${occurrences.length})`);
});

test('fix ada: _onGridFill & _onGridPaste rollback row kalau DB.saveKas gagal', () => {
  const occurrences = src.match(/DB\.saveKas\(\{\.\.\.row\}\)\.catch\(\(\)=>\{ Object\.assign\(row, prev\); renderTransaksi\(\); \}\)/g) || [];
  assert.strictEqual(occurrences.length, 2, `_onGridFill/_onGridPaste harus ada 2 rollback catch (ditemukan ${occurrences.length})`);
});

console.log(`\n${passed} test lulus.`);
