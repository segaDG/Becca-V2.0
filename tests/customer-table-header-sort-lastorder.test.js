/* ============================================================
   BECCA V2.0 — Automated test: header font 1 warna + sort + kolom
   Terakhir Order
   ============================================================
   User minta 3 hal di tabel Data Customer:

   1. "Kenapa warna font header ada yg hitam dan putih? buat jadi 1
      warna saja kecuali kolom tempo" — root cause: _th() (dipakai
      utk kolom #, ID, PIC, No HP, Kota, Lok, Catatan, action) pakai
      color:var(--thead-text) (#b0b8d4, abu-abu muram) sementara
      _thS() (dipakai kolom lain yg sortable) pakai color:#fff —
      beda warna dalam satu baris header yang sama. Fix: _th() ganti
      jadi color:#fff juga, SATU warna seragam. Kolom "Tempo (hr)"
      TETAP pakai warna sendiri (oranye/amber saat di-sort) — itu
      exception yang diminta dipertahankan.

   2. "Buat fitur sort pada header data customer nya" — kolom ID,
      PIC, No HP, Kota sebelumnya pakai _th() (TIDAK sortable).
      Diganti ke _thS() (field customerId/pic/noHp/kota) supaya bisa
      di-klik utk sort, konsisten dgn kolom lain yang sudah sortable
      (Nama Perusahaan, Jenis Pelayanan, Harga/Pax, dst — itu semua
      sudah ada SEBELUM request ini, tidak disentuh).

   3. "tambahkan kolom hari terakhir pelayanan berdasarkan tanggal
      orderan terakhir" — kolom baru "Terakhir Order", computed dari
      tanggal order TERAKHIR (tglOrder) per customer (match by nama
      === namaPerusahaan), di-build sbg map sekali di init() dari
      DB.getOrders() (bukan baca localStorage langsung, sesuai
      CLAUDE.md rule #2). Kolom ini SORTABLE juga (field
      '_lastOrderTgl', computed field yang di-inject ke tiap row
      SEBELUM proses sort generik berjalan, supaya comparator yang
      sudah ada bisa langsung pakai tanpa perlu kode sort khusus).
      Threshold warna 30/60 hari disamakan dgn dashboard.js punya
      (at-risk/churn) utk konsistensi app-wide.

   Semua diverifikasi: logika map-building + threshold warna lewat
   simulasi Node, dan tampilan visual lewat headless Chrome
   screenshot — lihat catatan sesi.

   Jalankan: node tests/customer-table-header-sort-lastorder.test.js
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

console.log('Customer — header 1 warna + sort kolom baru + Terakhir Order\n');

test('_th() sekarang pakai color:#fff (satu warna, bukan var(--thead-text) yang beda dari _thS)', () => {
  const fnMatch = src.match(/function _th\(label, field, align, width, cls\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, '_th tidak ditemukan');
  assert.strictEqual(/color:#fff;white-space:nowrap/.test(fnMatch[0]), true, '_th belum pakai color:#fff');
  assert.strictEqual(/color:var\(--thead-text\)/.test(fnMatch[0]), false, '_th masih pakai var(--thead-text) lama');
});

test('kolom Tempo TETAP exception — warna sendiri (oranye/amber), tidak ikut diseragamkan', () => {
  assert.strictEqual(/color:\$\{_sortCol==='tempo'\?'#fbbf24':'#f97316'\}/.test(src), true,
    'kolom Tempo semestinya tetap pakai warna oranye/amber sendiri');
});

test('kolom ID, PIC, No HP, Kota sekarang sortable (pakai _thS, bukan _th lagi)', () => {
  assert.strictEqual(/\$\{_thS\('customerId','ID','52px','center','cst-s1'\)\}/.test(src), true, 'kolom ID belum sortable');
  assert.strictEqual(/\$\{_thS\('pic','PIC','120px'\)\}/.test(src), true, 'kolom PIC belum sortable');
  assert.strictEqual(/\$\{_thS\('noHp','No HP','110px'\)\}/.test(src), true, 'kolom No HP belum sortable');
  assert.strictEqual(/\$\{_thS\('kota','Kota','90px'\)\}/.test(src), true, 'kolom Kota belum sortable');
});

test('kolom baru "Terakhir Order" ada di header, sortable, posisi setelah Lok sebelum Status', () => {
  assert.strictEqual(/\$\{_th\('Lok','','center','40px'\)\}\s*\n\s*\$\{_thS\('_lastOrderTgl','Terakhir Order','110px','center'\)\}\s*\n\s*\$\{_thS\('status','Status','75px','center'\)\}/.test(src), true,
    'kolom Terakhir Order belum ada di posisi yang benar / belum sortable');
});

test('init(): _lastOrderMap dibangun dari DB.getOrders() (bukan localStorage langsung), ambil tglOrder TERBESAR per nama', () => {
  const fnMatch = src.match(/const orders = await DB\.getOrders\(\);[\s\S]*?_lastOrderMap = map;/);
  assert.ok(fnMatch, 'logic build _lastOrderMap dari DB.getOrders() tidak ditemukan');
  assert.strictEqual(/if \(!map\[o\.namaPerusahaan\] \|\| o\.tglOrder > map\[o\.namaPerusahaan\]\) map\[o\.namaPerusahaan\] = o\.tglOrder;/.test(fnMatch[0]), true,
    'logic ambil tglOrder TERBESAR (terbaru) per customer belum benar');
});

test('_render(): _lastOrderTgl di-inject ke tiap row SEBELUM sort generik jalan (supaya sortable)', () => {
  const fnMatch = src.match(/let list = q[\s\S]*?if \(_sortCol\) \{/);
  assert.ok(fnMatch, 'bagian filter+inject+sort tidak ditemukan');
  assert.strictEqual(/c\._lastOrderTgl = _lastOrderMap\[c\.nama\] \|\| '';/.test(fnMatch[0]), true,
    '_lastOrderTgl belum di-inject SEBELUM blok sort (_sortCol)');
});

test('_tdLastOrder(): threshold warna 30/60 hari (samakan dgn dashboard.js at-risk/churn), "Belum pernah" kalau tidak ada order', () => {
  const fnMatch = src.match(/function _tdLastOrder\(tgl\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, '_tdLastOrder tidak ditemukan');
  const body = fnMatch[0];
  assert.strictEqual(/if \(!tgl\) return `<td[^`]*Belum pernah<\/td>`;/.test(body), true, 'kasus tanpa order belum handle "Belum pernah"');
  assert.strictEqual(/days <= 30 \? 'var\(--success\)' : days <= 60 \? '#f59e0b' : '#ef4444'/.test(body), true,
    'threshold warna 30\\/60 hari belum sesuai');
});

test('colspan empty-state dibenerin dari 33 ke 34 (nambah 1 kolom baru)', () => {
  assert.strictEqual(/colspan="34"/.test(src), true, 'colspan empty-state belum di-update ke 34');
  assert.strictEqual(/colspan="33"/.test(src), false, 'colspan lama (33) masih ada, harusnya sudah diganti');
});

console.log(`\n${passed} test lulus.`);
