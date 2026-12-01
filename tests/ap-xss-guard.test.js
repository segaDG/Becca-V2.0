/* ============================================================
   BECCA V2.0 — Automated test: regression guard untuk stored XSS
   dan bug lain di Account Payable (AP)
   ============================================================
   Bug yang diperbaiki (pola yang sama dgn news.js/daily-order.js/
   employee.js sebelumnya): field user-controlled (nama supplier,
   alamat, bank, noRek, atasNama, npwp, kategori, kota, email,
   catatan, keterangan/item, satuan, kodeAP, username di tooltip
   "Terakhir diedit") di-render ke innerHTML / atribut HTML
   (termasuk value="..." di form edit) TANPA Utils.esc() di BANYAK
   tempat — form "Kelola Supplier", form "Edit Supplier" (2 varian
   berbeda!), tabel daftar supplier, detail supplier, tabel AP utama,
   row-edit inline, dan rekap Verifikasi AP (VAP) per vendor.

   Vektor terpisah: nama vendor disisipkan mentah ke dalam onclick
   JS-string ('vapSelectVendor(...)') — sama seperti bug emp.nama di
   employee.js, diperbaiki dgn escape kedua jenis quote.

   Bug NON-XSS yang ditemukan+diperbaiki di modul ini:
   1. Tag <table id="ap-main-table" data-grid-select TANPA '>' penutup
      — browser salah parse <thead> jadi atribut bogus pada <table>,
      sehingga document.querySelector('#ap-main-table tbody') selalu
      mengambil tbody IMPLISIT (isi header) bukan #ap-tbody yang asli
      — GridSelect fill/paste jadi salah sasaran. Dibuktikan via
      scratch-test jsdom (thead count 0→1, selector salah→benar
      sebelum/sesudah fix).
   2. CSV export rawan formula/CSV injection (Excel/Sheets menjalankan
      cell yg diawali =/+/-/@ sbg formula) — kolom teks bebas (vendor/
      keterangan/item/satuan) sekarang di-prefix apostrof kalau diawali
      karakter itu; kolom angka TIDAK disentuh (supaya nilai negatif
      tetap angka asli, bukan ke-paksa jadi teks).

   Jalankan: node tests/ap-xss-guard.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'ap.js'), 'utf8');

const UNSAFE_PATTERNS = [
  { name: 'form edit supplier (openSupplierModal) nama tanpa esc', re: /value="\$\{editSupp\.nama\|\|''\}"/ },
  { name: 'form edit supplier (openSupplierModal) alamat tanpa esc', re: /value="\$\{editSupp\.alamat\|\|''\}"/ },
  { name: 'form edit supplier (openEditSupplierModal) nama tanpa esc', re: /value="\$\{s\.nama\|\|''\}"/ },
  { name: 'form edit supplier (openEditSupplierModal) npwp tanpa esc', re: /value="\$\{s\.npwp\|\|''\}"/ },
  { name: 'daftar supplier (_buildSupList) nama tanpa esc', re: /\$\{s\.nama\|\|'-'\}<\/div>/ },
  { name: 'tabel supplier utama (renderSuppliers) nama tanpa esc', re: /font-weight:700">\$\{s\.nama\|\|'-'\}<\/div>/ },
  { name: 'showSupplierDetail nama tanpa esc', re: /color:var\(--heading\)">\$\{s\.nama\}<\/div>/ },
  { name: 'form AP (openModal) dropdown supplier tanpa esc', re: /<option value="\$\{s\.nama\}"/ },
  { name: 'form AP (openModal) keterangan tanpa esc', re: /value="\$\{d\.keterangan\|\|d\.ket\|\|''\}"/ },
  { name: 'tabel AP utama (applyFilter) vendor tanpa esc', re: /tdL\+'">'\+\(r\.vendor\|\|r\.supplier\|\|r\.supplier_nama\|\|'-'\)\+'<\/td>'/ },
  { name: 'row-edit inline (_apRowEdit) inp() tanpa esc', re: /value="'\+\(v===0\?0:v\|\|''\)\+'"/ },
  { name: 'VAP per-vendor onclick tanpa handle double-quote', re: /_vapSelectVendor\(\\'\'\+supName\+'\\'/ },
  { name: 'tooltip "Terakhir diedit" (_le.by) tanpa esc', re: /title="Terakhir diedit: '\+_le\.by\+/ },
  { name: 'CSV esc() tanpa guard formula injection', re: /const esc = v => '"' \+ String\(v\|\|''\)\.replace/ },
];

const REQUIRED_SAFE_PATTERNS = [
  { name: 'form edit supplier (openSupplierModal) nama di-esc', re: /value="\$\{Utils\.esc\(editSupp\.nama\|\|''\)\}"/ },
  { name: 'form edit supplier (openEditSupplierModal) nama di-esc', re: /value="\$\{Utils\.esc\(s\.nama\|\|''\)\}"/ },
  { name: 'daftar supplier (_buildSupList) nama di-esc', re: /\$\{Utils\.esc\(s\.nama\|\|'-'\)\}<\/div>/ },
  { name: 'showSupplierDetail nama di-esc', re: /color:var\(--heading\)">\$\{Utils\.esc\(s\.nama\|\|''\)\}<\/div>/ },
  { name: 'form AP dropdown supplier di-esc', re: /<option value="\$\{Utils\.esc\(s\.nama\)\}"/ },
  { name: 'row-edit inline inp() di-esc', re: /value="'\+Utils\.esc\(v===0\?0:v\|\|''\)\+'"/ },
  { name: 'VAP vendor name escape kedua jenis quote (supNameJs)', re: /const supNameJs\s*=\s*supName\.replace\(\/'\/g,"\\\\'"\)\.replace\(\/"\/g,'&quot;'\)/ },
  { name: 'tooltip "Terakhir diedit" di-esc', re: /title="Terakhir diedit: '\+Utils\.esc\(_le\.by\)\+/ },
  { name: 'table#ap-main-table tag ditutup dgn > sebelum <thead>', re: /id="ap-main-table" data-grid-select>\s*\n\s*<thead>/ },
  { name: 'CSV esc()/escText() guard formula injection (=/+/-/@)', re: /if \(\/\^\[=\+\\-@\]\/\.test\(s\)\) s = "'" \+ s;/ },
  { name: '_vapSelectVendor pakai CSS.escape utk querySelector', re: /CSS\.escape\(vendorName\)/ },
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

console.log('AP — regression guard: XSS, malformed table tag, CSV injection\n');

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
