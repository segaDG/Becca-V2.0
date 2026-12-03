/* ============================================================
   BECCA V2.0 — Automated test: Audit flow Order → Invoice → PDF
   ============================================================
   Konteks: user minta "cek flow order masuk, jadi invoice, pdf dll
   apakah semua sudah benar?". Bug nyata yang ditemukan & diperbaiki:

   1. [DATA SALAH] invoice.js _computeMonthly() (Laporan Bulanan)
      reimplementasi lookup customer utk pb1 SENDIRI, dengan URUTAN
      PRIORITAS TERBALIK dari _taxBreakdown() — fungsi yang secara
      eksplisit didokumentasikan sbg "SATU-SATUNYA tempat hitung
      pajak invoice ... supaya totalnya tidak pernah berbeda-beda".
      _taxBreakdown cari match by NAMA dulu, baru customerId;
      _computeMonthly (versi lama) cari by customerId dulu, baru
      nama. Kalau ada 2 customer record yg nama-nya match persis tapi
      customerId overlap dgn record lain (skenario nyata: customer
      di-rename, lihat [[project_becca_saas]] test "cascade rename"),
      pb1 di Laporan Bulanan bisa BEDA dari pb1 yg dipakai print/
      email/WA utk invoice yg SAMA. Dibuktikan via skenario konkret:
      pb1 versi lama Rp100.000 vs versi _taxBreakdown (benar) Rp0,
      utk invoice yg identik.

   2. [DATA SALAH, LEBIH PARAH] invoice.js _convertOrderInv() — jalur
      recovery utk order-invoice yg sempat tersimpan di localStorage
      tapi belum ke-sync ke DB (safety net saat init()) — hardcoded
      "afterPph = totalAmt * 0.9" (potongan FLAT 10%) tanpa peduli
      flag pb1/pph23 customer sama sekali. Utk customer dgn kedua
      flag aktif, nilai yg benar justru SUBTOTAL+8% (pb1 10% - pph23
      2%), bukan -10%. Dibuktikan: skenario konkret selisih Rp180.000
      (20% dari subtotal Rp1jt) antara versi lama dan versi benar.
      Invoice yg "diselamatkan" lewat jalur ini bisa under-bill atau
      over-bill signifikan dibanding kalau dibuat normal via
      _createInvoice (yg sudah benar pakai _taxBreakdown).

   3. [DATA SALAH / TRUST] invoice.js reviseInv() & savePayment() —
      mutasi invoice/order di memori SEBELUM DB save selesai, lalu
      kalau DB save gagal: reviseInv cuma console.warn (TETAP klaim
      "Revisi tersimpan" via Notify.success + tutup modal — User
      dibohongi bahwa revisi sudah tersimpan padahal belum).
      savePayment sudah benar kasih Notify.error, TAPI tidak rollback
      state di memori — invoice detail tetap menampilkan
      Terbayar/Sisa/Status versi BARU (belum tersimpan) sampai reload
      penuh. Keduanya sekarang snapshot sebelum mutasi + rollback
      penuh (termasuk re-render) kalau save gagal.

   4. [XSS TERSIMPAN, LUAS] order.js & invoice.js — nama customer/
      PO/invoiceNum/pelapor di-render mentah di SANGAT BANYAK tempat:
      tabel order utama, tabel AR/Overdue/Soon-Due, modal detail
      invoice, dropdown create-invoice, preview create, dan window
      print PDF (termasuk <title> breakout yg sama kelasnya dgn yg
      sudah diperbaiki di modul lain sesi ini). 1 titik di
      order.js (_ofCustFilter) juga punya celah dual-context yg sama
      (JS-string escape doang, belum HTML-attribute escape) seperti
      yg ditemukan di menu.js/report.js sebelumnya.
      CATATAN PENTING: email/WA draft text (plain text utk mailto:/
      wa.me, BUKAN HTML) SENGAJA TIDAK di-escape — itu justru benar,
      escape di situ akan menampilkan "&amp;" literal di email/pesan
      asli yg dikirim ke customer. Hanya preview HTML-nya yg di-escape.

   Jalankan: node tests/order-invoice-flow-audit.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ord = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'order.js'), 'utf8');
const inv = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'invoice.js'), 'utf8');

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

console.log('Order → Invoice → PDF — Audit Komprehensif\n');

/* ---- 1. _computeMonthly tax-lookup consistency ---- */
test('invoice.js _computeMonthly(): pakai _taxBreakdown() utk pb1, bukan reimplementasi lookup sendiri', () => {
  assert.strictEqual(/months\[m\]\.pb1 \+= _taxBreakdown\(inv\)\.pb1;/.test(inv), true,
    '_computeMonthly belum pakai _taxBreakdown untuk pb1');
  assert.strictEqual(/_custTaxMap\[String\(inv\.customerId\|\|''\)\] \|\| _custTaxMap\[inv\.customer\|\|''\]/.test(inv), false,
    '_computeMonthly masih punya reimplementasi lookup customerId-first (urutan prioritas terbalik dari _taxBreakdown)');
});

/* ---- 2. _convertOrderInv hardcoded 10% fix ---- */
test('invoice.js _convertOrderInv(): afterPph pakai _taxBreakdown(), bukan hardcoded totalAmt*0.9', () => {
  assert.strictEqual(/afterPph:\s*_taxBreakdown\(\{ customer: rec\.customer, total: totalAmt \}\)\.grand,/.test(inv), true,
    '_convertOrderInv afterPph belum pakai _taxBreakdown');
  assert.strictEqual(/afterPph:\s*Math\.round\(totalAmt \* 0\.9\),/.test(inv), false,
    '_convertOrderInv masih ada hardcoded afterPph = totalAmt * 0.9 (potongan flat 10% salah)');
});

/* ---- 3. reviseInv & savePayment rollback-on-failure ---- */
test('invoice.js reviseInv(): snapshot sebelum mutasi + rollback kalau DB sync gagal (tidak klaim sukses palsu)', () => {
  assert.strictEqual(/const _prevInv = \{ invoiceNum: inv\.invoiceNum, totals: inv\.totals, total: inv\.total, afterPph: inv\.afterPph, sisa: inv\.sisa, status: inv\.status \};/.test(inv), true,
    'reviseInv belum snapshot state sebelum mutasi');
  assert.strictEqual(/Object\.assign\(inv, _prevInv\);\s*\n\s*Notify\.error\('Gagal menyimpan revisi ke server'/.test(inv), true,
    'reviseInv belum rollback + beri tahu user kalau DB sync gagal (dulu cuma console.warn, tetap klaim sukses)');
});

test('invoice.js savePayment(): snapshot sebelum mutasi + rollback kalau DB save gagal', () => {
  assert.strictEqual(/const _prevInv = \{ totalTerbayar: inv\.totalTerbayar, tglTerbayar: inv\.tglTerbayar, lamaTerbayar: inv\.lamaTerbayar, sisa: inv\.sisa, status: inv\.status \};/.test(inv), true,
    'savePayment belum snapshot state sebelum mutasi');
  assert.strictEqual(/Object\.assign\(inv, _prevInv\);\s*\n\s*Notify\.error\('Gagal simpan ke DB'/.test(inv), true,
    'savePayment belum rollback state saat gagal (dulu cuma notify error, tapi state tetap berubah)');
});

/* ---- 4. XSS sweep: order.js ---- */
test('order.js: tabel utama (pelapor/namaPerusahaan) di-escape', () => {
  assert.strictEqual(/\$\{Utils\.esc\(o\.pelapor\|\|'-'\)\}<\/td>/.test(ord), true, 'tabel order pelapor belum di-escape');
  assert.strictEqual(/\$\{Utils\.esc\(o\.namaPerusahaan\|\|'-'\)\}<\/div>/.test(ord), true, 'tabel order namaPerusahaan belum di-escape');
});

test('order.js: dropdown customer inline-edit & duplicate-confirm modal di-escape', () => {
  assert.strictEqual(/\$\{custs\.map\(c=>`<option value="\$\{Utils\.esc\(c\.nama\)\}"/.test(ord), true, 'dropdown inline-edit belum di-escape');
  assert.strictEqual(/Order <strong>\$\{Utils\.esc\(newOrder\.namaPerusahaan\)\}<\/strong>/.test(ord), true, 'duplicate-confirm modal belum di-escape');
  assert.strictEqual(/message: `Hapus order <strong>\$\{Utils\.esc\(o\.namaPerusahaan\)\}<\/strong>/.test(ord), true, 'deleteOrder confirm belum di-escape');
});

test('order.js _ofCustFilter(): dual-escape (JS-string + HTML-attribute) utk onmousedown, text content di-escape', () => {
  assert.strictEqual(/const safe = c\.nama\.replace\(\/\\\\\/g,'\\\\\\\\'\)\.replace\(\/'\/g,"\\\\'"\)\.replace\(\/&\/g,'&amp;'\)\.replace\(\/"\/g,'&quot;'\);/.test(ord), true,
    '_ofCustFilter safe belum dual-escape (dulu cuma escape JS-string, belum HTML-attribute)');
  assert.strictEqual(/\$\{badge\}\$\{label\}/.test(ord), true, 'struktur render dropdown berubah tak terduga');
});

/* ---- 5. XSS sweep: invoice.js ---- */
test('invoice.js _renderAR/_renderOverdue/_renderSoon: customer/invoiceNum/po di-escape di tabel utama', () => {
  const custEsc = inv.match(/\$\{Utils\.esc\(inv\.customer\)\}/g) || [];
  assert.ok(custEsc.length >= 5, `harapkan >=5 pemakaian Utils.esc(inv.customer) di tabel2 (ditemukan ${custEsc.length})`);
});

test('invoice.js openInvDetail(): invoiceNum/customer/po di modal detail di-escape', () => {
  assert.strictEqual(/color:#6366f1">\$\{Utils\.esc\(inv\.invoiceNum\|\|'-'\)\}<\/span><\/div>/.test(inv), true, 'detail invoiceNum belum di-escape');
  assert.strictEqual(/<span class="inv-det-val" style="font-weight:600">\$\{Utils\.esc\(inv\.customer\)\}<\/span>/.test(inv), true, 'detail customer belum di-escape');
});

test('invoice.js _sendEmail(): preview HTML di-escape TAPI draft plain-text (mailto) TIDAK di-escape', () => {
  // Preview (HTML, ditampilkan di modal) harus escaped
  assert.strictEqual(/<span style="font-weight:600">\$\{Utils\.esc\(inv\.customer\)\}<\/span>\s*\n\s*<span style="font-size:11px;color:var\(--text-3\)">Total Tagihan<\/span>/.test(inv), true,
    'preview detail pengiriman customer belum di-escape');
  // Draft plain-text (dikirim via mailto, BUKAN HTML) harus TETAP RAW — escape di sini adalah bug baru
  assert.strictEqual(/const emailSubject =\s*\n\s*`Invoice #\$\{inv\.invoiceNum\} — \$\{inv\.customer\}/.test(inv), true,
    'emailSubject (plain text utk mailto) seharusnya TETAP tidak di-escape — escape di sini akan merusak email asli yg dikirim');
});

test('invoice.js _openInvPrintWin(): <title>, billTo, po, _signDate, addRows jenis di-escape', () => {
  assert.strictEqual(/<title>\$\{Utils\.esc\(inv\.invoiceNum\)\} — \$\{Utils\.esc\(inv\.customer\)\}<\/title>/.test(inv), true,
    'print <title> belum di-escape — rawan </title> breakout');
  assert.strictEqual(/const _signDate = Utils\.esc\(inv\._signDate \|\| periodeStr\);/.test(inv), true, '_signDate belum di-escape');
  assert.strictEqual(/const desc = 'Additional — ' \+ Utils\.esc\(addDescMap\[r\.jenis\] \|\| r\.jenis\);/.test(inv), true, 'addRows jenis fallback belum di-escape');
});

test('invoice.js openCreateModal/_previewCreate: dropdown customer & extra-order table di-escape', () => {
  assert.strictEqual(/\$\{custAvail\.map\(n=>`<option value="\$\{Utils\.esc\(n\)\}">\$\{Utils\.esc\(n\)\}<\/option>`\)\.join\(''\)\}/.test(inv), true,
    'dropdown create-invoice customer belum di-escape');
  assert.strictEqual(/title="'\+Utils\.esc\(o\.namaPerusahaan\)\+'">'\+Utils\.esc\(o\.namaPerusahaan\)\+'<\/td>'/.test(inv), true,
    'extra-order table namaPerusahaan belum di-escape');
});

test('invoice.js deleteInv(): confirm message escape label (invoiceNum/customer)', () => {
  assert.strictEqual(/message: `Hapus invoice <strong>\$\{Utils\.esc\(label\)\}<\/strong>/.test(inv), true,
    'deleteInv confirm belum di-escape');
});

console.log(`\n${passed} test lulus.`);
