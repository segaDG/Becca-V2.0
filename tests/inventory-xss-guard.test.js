/* ============================================================
   BECCA V2.0 — Automated test: regression guard untuk stored XSS
   dan bug lain di Inventory
   ============================================================
   Bug yang diperbaiki (pola yang sama dgn news.js/daily-order.js/
   employee.js/ap.js sebelumnya): field user-controlled (nama barang,
   kategori, satuan, keterangan, catatan, pengambil, penanggungJawab,
   vendor, username di tooltip "Terakhir diedit") di-render ke
   innerHTML / atribut HTML (termasuk value="..." di form edit) TANPA
   Utils.esc() di banyak tempat — tabel Stok, form Tambah/Edit Barang,
   dropdown Transaksi, Saran Restock, baris tabel Transaksi (view
   mode — edit mode sudah aman), berbagai Modal.confirm (hapus
   barang, hapus sync belanja pasar), laporan bulanan (Top 10 HPP,
   Rusak/Retur, Hasil Opname), anomaly findings, print report opname,
   dan summary 3-bulan (Top 5/15 Produk HPP).

   Bug NON-XSS yang diperbaiki: native confirm() di _deleteRequest
   diganti Modal.confirm() (satu-satunya native confirm/alert yang
   tersisa di modul ini — semua modul lain sudah pakai Modal.confirm
   sejak audit sebelumnya). CSV export (exportOpnameCSV) rawan
   formula/CSV injection — kolom teks bebas (nama barang/catatan)
   sekarang di-prefix apostrof kalau diawali =/+/-/@; kolom angka
   (jumlah/stokSistem/selisih) TIDAK disentuh supaya nilai negatif
   tetap angka asli.

   Jalankan: node tests/inventory-xss-guard.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'inventory.js'), 'utf8');

const UNSAFE_PATTERNS = [
  { name: 'tabel Stok (renderStok) nama barang tanpa esc', re: /<div class="font-semibold">\$\{item\.nama\}<\/div>/ },
  { name: 'form Tambah\\/Edit Barang nama tanpa esc', re: /name="nama" class="form-control" value="\$\{d\.nama\|\|''\}"/ },
  { name: 'form Tambah\\/Edit Barang keterangan tanpa esc', re: /name="keterangan" class="form-control" value="\$\{d\.keterangan\|\|d\.ket\|\|''\}"/ },
  { name: 'dropdown Transaksi (openTransaksiModal) nama tanpa esc', re: /\$\{it\.nama\} \(\$\{it\.satuan\|\|''\}\)/ },
  { name: 'Saran Restock (renderAlert) nama barang tanpa esc', re: /class="font-semibold">\$\{item\.nama\}</ },
  { name: '_ivRowView catatan tanpa esc', re: /ivf-cat-\$\{r\.id\}"><div class="ivc">\$\{r\.catatan\|\|''\}/ },
  { name: 'Modal.confirm hapus barang tanpa esc', re: /Hapus <strong>\$\{item\?\.nama \|\| 'barang ini'\}<\/strong>/ },
  { name: 'tooltip "Terakhir diedit" (_le.by) tanpa esc', re: /`Terakhir diedit: \$\{_le\.by\} /},
  { name: 'native confirm() di _deleteRequest', re: /if \(!confirm\('Hapus request ini\?'\)\) return;/ },
  { name: 'CSV export tanpa guard formula injection', re: /\.map\(v=>`"\$\{String\(v\)\.replace/ },
];

const REQUIRED_SAFE_PATTERNS = [
  { name: 'tabel Stok nama barang di-esc', re: /<div class="font-semibold">\$\{Utils\.esc\(item\.nama\)\}<\/div>/ },
  { name: 'form Tambah\\/Edit Barang nama di-esc', re: /name="nama" class="form-control" value="\$\{Utils\.esc\(d\.nama\|\|''\)\}"/ },
  { name: 'form Tambah\\/Edit Barang keterangan di-esc', re: /name="keterangan" class="form-control" value="\$\{Utils\.esc\(d\.keterangan\|\|d\.ket\|\|''\)\}"/ },
  { name: 'dropdown Transaksi nama di-esc', re: /\$\{Utils\.esc\(it\.nama\)\} \(\$\{Utils\.esc\(it\.satuan\|\|''\)\}\)/ },
  { name: '_ivRowView catatan di-esc', re: /ivf-cat-\$\{r\.id\}"><div class="ivc">\$\{Utils\.esc\(r\.catatan\|\|''\)\}/ },
  { name: 'Modal.confirm hapus barang di-esc', re: /Hapus <strong>\$\{Utils\.esc\(item\?\.nama \|\| 'barang ini'\)\}<\/strong>/ },
  { name: 'tooltip "Terakhir diedit" di-esc', re: /`Terakhir diedit: \$\{Utils\.esc\(_le\.by\)\} /},
  { name: '_deleteRequest pakai Modal.confirm, bukan native confirm', re: /const ok = await Modal\.confirm\(\{ title: 'Hapus Request\?'/ },
  { name: 'CSV export guard formula injection (=/+/-/@)', re: /if\(\/\^\[=\+\\-@\]\/\.test\(s\)\) s="'"\+s;/ },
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

console.log('Inventory — regression guard: XSS, native confirm, CSV injection\n');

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
