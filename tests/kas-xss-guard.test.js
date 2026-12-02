/* ============================================================
   BECCA V2.0 — Automated test: regression guard untuk stored XSS,
   native confirm, dan CSV injection di Kas Kecil
   ============================================================
   Bug yang diperbaiki (pola yang sama dgn news.js/daily-order.js/
   employee.js/ap.js/inventory.js sebelumnya): field user-controlled
   (nama transaksi, vendor, penerima, satuan, search query, username
   di tooltip "Terakhir diedit") di-render ke innerHTML / atribut HTML
   TANPA Utils.esc() di banyak tempat — tabel transaksi utama (view
   mode), kartu "Kas Masuk" di laporan bulanan, tabel detail kategori,
   dan (paling signifikan) findings anomaly-detection (outlier,
   duplikat, harga tidak wajar, nilai bulat) yang desc-nya dirender
   RAW di popup detail.

   Bug NON-XSS yang diperbaiki:
   - 1 native confirm() (_bpDeleteItem) diganti Modal.confirm(),
     konsisten dgn pola yang sudah dipakai di SELURUH modul ini.
   - exportCSV() rawan formula/CSV injection (Excel/Sheets menjalankan
     cell yg diawali =/+/-/@ sbg formula) — kolom teks bebas (nama/
     vendor/satuan/penerima) di-prefix apostrof kalau diawali
     karakter itu; kolom angka (qty/harga/jumlah) TIDAK disentuh.

   CATATAN: _doCommit()'s guard "baris baru kosong → discard" SUDAH
   BENAR sejak awal (baca live DOM via _readRowFromDOM, bukan row.nama
   yang basi) — ini justru REFERENSI yang dipakai utk memperbaiki bug
   yang sama di inventory.js Activity Line sebelumnya di sesi ini,
   jadi TIDAK ada regression test utk itu di sini (tidak ada yang
   diubah).

   Jalankan: node tests/kas-xss-guard.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'kas.js'), 'utf8');

const UNSAFE_PATTERNS = [
  { name: '_rowView tooltip "Terakhir diedit" (_le.by) tanpa esc', re: /`Terakhir diedit: \$\{_le\.by\} /},
  { name: '_rowView nama (text content, bukan title attr) tanpa esc', re: /<span>\$\{r\.nama\|\|''\}<\/span>/ },
  { name: '_rowView vendor (text content) tanpa esc', re: /class="ks-cell" \$\{r\.vendor\?`title="\$\{Utils\.esc\(r\.vendor\|\|''\)\}"`:''\}>\$\{r\.vendor\|\|''\}/ },
  { name: '_rowView penerima (text content) tanpa esc', re: /class="ks-cell" \$\{r\.penerima\?`title="\$\{Utils\.esc\(r\.penerima\|\|''\)\}"`:''\}>\$\{r\.penerima\|\|''\}/ },
  { name: 'floating search bar value="" tanpa esc', re: /value="\$\{_filter\.search\|\|''\}"/ },
  { name: 'kas-masuk table (laporan bulanan) nama/vendor tanpa esc', re: /font-weight:500">\$\{r\.nama\|\|'-'\}<\/td>\s*\n\s*<td style="padding:7px 12px;color:var\(--text-3\)">\$\{r\.vendor\|\|'-'\}/ },
  { name: 'native confirm() di _bpDeleteItem', re: /if \(!confirm\(`Hapus item "\$\{it\.item\}"\?`\)\) return;/ },
  { name: 'exportCSV tanpa guard formula injection', re: /\.map\(v=>`"\$\{String\(v\|\|''\)\.replace/ },
];

const REQUIRED_SAFE_PATTERNS = [
  { name: '_rowView tooltip di-esc', re: /`Terakhir diedit: \$\{Utils\.esc\(_le\.by\)\} /},
  { name: '_rowView nama text content di-esc', re: /<span>\$\{Utils\.esc\(r\.nama\|\|''\)\}<\/span>/ },
  { name: 'floating search bar value di-esc', re: /value="\$\{Utils\.esc\(_filter\.search\|\|''\)\}"/ },
  { name: '_bpDeleteItem pakai Modal.confirm, bukan native confirm', re: /const ok = await Modal\.confirm\(\{ title: 'Hapus Item\?'/ },
  { name: 'exportCSV guard formula injection (=/+/-/@) utk kolom teks bebas', re: /if\(\/\^\[=\+\\-@\]\/\.test\(s\)\) s="'"\+s;/ },
  { name: 'exportCSV TIDAK menyentuh kolom angka dgn guard formula (qty/harga/jumlah tetap q(), bukan qText())', re: /\[q\(r\.tgl\), qText\(r\.nama\), q\(r\.type\), qText\(r\.vendor\), q\(r\.qty\), qText\(r\.satuan\), q\(r\.hargaSatuan\), q\(r\.jumlah\), qText\(r\.penerima\), q\(r\.status\), q\(r\.bulan\)\]/ },
  { name: 'anomaly finding "harga tidak wajar" (desc) nama+satuan di-esc', re: /desc:`"\$\{Utils\.esc\(expensiveItem\?\.nama\|\|nama\)\}"/ },
  { name: 'anomaly finding "outlier" (desc) nama di-esc', re: /desc:`"\$\{Utils\.esc\(r\.nama\|\|'-'\)\}" pada \$\{\(r\.tgl\|\|''\)/ },
];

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

console.log('Kas Kecil — regression guard: XSS, native confirm, CSV injection\n');

UNSAFE_PATTERNS.forEach(({ name, re }) => {
  test(`TIDAK ada lagi pola rawan: ${name}`, () => {
    assert.strictEqual(re.test(src), false, `pola mentah "${re}" masih ditemukan`);
  });
});

REQUIRED_SAFE_PATTERNS.forEach(({ name, re }) => {
  test(`fix benar-benar ada: ${name}`, () => {
    assert.strictEqual(re.test(src), true, `pola aman "${re}" TIDAK ditemukan`);
  });
});

console.log(`\n${passed} test lulus.`);
