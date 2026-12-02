/* ============================================================
   BECCA V2.0 — Automated test: Jumlah di Activity Line harus bisa
   desimal (format Indonesia "0,6"), bukan cuma bilangan bulat
   ============================================================
   Bug yang diperbaiki: field Jumlah di baris edit Activity Line
   pakai `pattern="[0-9]*"` (hanya digit) dan SEMUA titik baca
   nilainya pakai parseFloat() polos. parseFloat("0,6") di JS
   berhenti di karakter non-digit PERTAMA (koma) dan menghasilkan 0
   — bukan error, jadi bug-nya SENYAP: user ketik "0,6", submit, yang
   benar2 tersimpan ke DB adalah 0. Koma adalah pemisah desimal baku
   di Indonesia, jadi kuantitas pecahan (mis. 0,6 kg bahan) sama
   sekali tidak bisa dicatat sebelumnya.

   Fix: `pattern="[0-9]*"` dihapus (mencegah keyboard mobile
   menampilkan tombol angka-saja tanpa koma/titik) dan `inputmode`
   diganti ke "decimal"; SEMUA titik baca nilai Jumlah (commit via
   _ivReadDOM, auto-fill harga via _ivOnItemSelect/_onQtyChange/
   _onJenisChange) diganti dari parseFloat() ke Utils.parseNum() yang
   sudah menangani format Indonesia ("0,6" → 0.6, "1.500,5" → 1500.5).

   Jalankan: node tests/inventory-decimal-qty.test.js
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

console.log('Inventory — Activity Line: Jumlah harus bisa desimal (format Indonesia)\n');

test('TIDAK ada lagi: input Jumlah pattern="[0-9]*" (hanya digit, blokir keyboard desimal mobile)', () => {
  assert.strictEqual(/id="ivf-jumlah-\$\{r\.id\}"/.test(src), true, 'input Jumlah tidak ditemukan sama sekali');
  assert.strictEqual(/inputmode="numeric" pattern="\[0-9\]\*" value="\$\{r\.jumlah\|\|0\}" id="ivf-jumlah-\$\{r\.id\}"/.test(src), false,
    'input Jumlah masih pakai inputmode=numeric + pattern digit-only');
});

test('fix ada: input Jumlah pakai inputmode="decimal" tanpa pattern digit-only', () => {
  assert.strictEqual(/inputmode="decimal" value="\$\{r\.jumlah\|\|0\}" id="ivf-jumlah-\$\{r\.id\}"/.test(src), true,
    'input Jumlah belum pakai inputmode=decimal');
});

test('TIDAK ada lagi: _ivReadDOM baca jumlah via parseFloat polos (motong "0,6" jadi 0)', () => {
  assert.strictEqual(/jumlah:\s*parseFloat\(g\('jumlah'\)\?\.value\) \|\| 0,/.test(src), false,
    'pola parseFloat polos utk jumlah masih ditemukan di _ivReadDOM');
});

test('fix ada: _ivReadDOM baca jumlah via Utils.parseNum (menangani koma desimal)', () => {
  assert.strictEqual(/jumlah:\s*Utils\.parseNum\(g\('jumlah'\)\?\.value\) \|\| 0,/.test(src), true,
    '_ivReadDOM belum pakai Utils.parseNum utk jumlah');
});

test('fix ada: _onQtyChange (recalc harga KELUAR) baca qty via Utils.parseNum', () => {
  assert.strictEqual(/const qty\s*=\s*Utils\.parseNum\(val\) \|\| 0;\s*\n\s*if \(qty <= 0\) return;/.test(src), true,
    '_onQtyChange belum pakai Utils.parseNum');
});

test('fix ada: _ivOnItemSelect baca qty via Utils.parseNum', () => {
  assert.strictEqual(/const qty = Utils\.parseNum\(jumlahEl\?\.value\)\|\|1;\s*\n\s*if \(item\) \{/.test(src), true,
    '_ivOnItemSelect belum pakai Utils.parseNum');
});

test('fix ada: _onJenisChange baca qty via Utils.parseNum', () => {
  assert.strictEqual(/const qty = Utils\.parseNum\(jumlahEl\?\.value\)\|\|1;\s*\n\s*if \(hargaEl\) \{/.test(src), true,
    '_onJenisChange belum pakai Utils.parseNum');
});

console.log(`\n${passed} test lulus.`);
