/* ============================================================
   BECCA V2.0 — Automated test: Audit komprehensif Purchase Order
   (js/modules/po.js) + flow Belanja Pasar yang terhubung
   (js/modules/po-belanja-pasar.js)
   ============================================================
   Konteks: user minta "cek purchase order seluruhnya, berikut
   dengan flow yang berhubungan dengannya". Bug-bug nyata yang
   ditemukan dan diperbaiki dalam audit ini:

   1. [XSS KRITIS] _viewRow() di po.js — baris TAMPILAN (bukan edit)
      tabel Anggaran — namaBarang/satuan/keterangan di-render MENTAH
      tanpa Utils.esc(). Ini jalur render paling sering dipakai (baris
      default sebelum & setelah edit), beda dari _editRow() yang
      SUDAH escape via helper esc() lokalnya. Siapa pun dengan akses
      edit PO bisa menanam <script> di nama barang dan itu akan
      jalan untuk SEMUA user (finance, superadmin, dst) yang membuka
      Anggaran itu. Item name juga mengalir dari Daily Order (Kitchen
      Staff) → Belanja Pasar → Anggaran, jadi permukaan serangnya
      lebih luas dari sekadar PO Staff.

      Pola yang sama (it.item/it.satuan tanpa esc) juga ditemukan di
      po-belanja-pasar.js: _renderStep3 (tabel utama), _renderStep4
      (list Cikopo & per-shift Karawang), _printCikopo, _printKarawang
      — item name yang sama mengalir ke SEMUA render path ini.

   2. [Decimal-input, pola bug yang sama 5x ditemukan sesi ini] —
      po.js: _editRow() pakai pattern="[0-9]*" (blokir koma di
      keyboard mobile) utk qty/harga/alokasiDanaReal; _commitEdit()
      & _liveCalc() baca via parseFloat polos ("0,6"→0); _onFill()/
      _onPaste() (GridSelect) pakai parser regex strip-titik buatan
      sendiri (titik desimal literal "0.6" ikut terbuang jadi 6).
      po-belanja-pasar.js: totalQty pakai type="number" (blokir koma
      di level keystroke browser); qtyCikopo/qtySupplier dibaca via
      unary-plus `+this.value` — INI LEBIH PARAH: `+"0,6"` = NaN
      (bukan 0), lalu NaN merambat ke Math.max/Math.min jadi NaN,
      baru di titik akhir `||0` fallback menutupinya jadi 0 — hasil
      akhir ke user sama-sama "angka hilang jadi 0", cuma mekanisme
      internalnya beda (NaN-propagation, bukan parseFloat stop-at-
      first-non-digit). Semua diganti ke Utils.parseNum().

   3. [Data-loss / rollback hilang] _supImpConfirm() (import item
      Supplier dari Belanja Pasar → Anggaran): me-mutasi
      target.items (push) DAN bp.items[].supplierImportedTo SEBELUM
      DB.savePO/DB.saveBelanjaPasar selesai — kalau salah satu gagal,
      state di memori "berbohong" (item sudah ter-push /
      ter-tandai-imported padahal belum tersimpan). _onFill/_onPaste
      (GridSelect fill/paste massal di tabel Anggaran) & _pasteRow
      punya pola sama. Semua diberi snapshot sebelum mutasi +
      rollback penuh (termasuk re-render) di catch.

   4. [Display bug: double-escape] _approveRequestDo()/_rejectRequestDo()
      membungkus req.itemNama dengan Utils.esc() SEBELUM diteruskan ke
      Notify.success() — tapi Notify._show() SUDAH escape title/msg
      sendiri. Nama barang yang mengandung &, <, >, ", ' akan tampil
      ganda ter-escape (literal "&amp;" dst) di toast.

   Dibuktikan via scratch-test: Utils.parseNum("0,6")=0.6 (vs
   +"0,6"=NaN dan parseFloat("0,6")=0, dua varian bug lama) sebelum
   ditutup di sini dengan regression guard zero-dependency ini.

   Jalankan: node tests/po-comprehensive-audit.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const po   = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'po.js'), 'utf8');
const bp   = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'po-belanja-pasar.js'), 'utf8');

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

console.log('Purchase Order + Belanja Pasar — Audit Komprehensif\n');

/* ---- 1. XSS: _viewRow (po.js) ---- */
test('po.js _viewRow(): namaBarang/satuan/keterangan di-escape (bukan render mentah)', () => {
  assert.strictEqual(/<td style="padding:12px 8px;font-size:12px">\$\{Utils\.esc\(it\.namaBarang\|\|''\)\}<\/td>/.test(po), true,
    '_viewRow namaBarang belum di-escape');
  assert.strictEqual(/<td style="padding:12px 8px;font-size:12px">\$\{Utils\.esc\(it\.satuan\|\|''\)\}<\/td>/.test(po), true,
    '_viewRow satuan belum di-escape');
  assert.strictEqual(/<td style="padding:12px 8px;font-size:12px;color:var\(--text-2\)">\$\{Utils\.esc\(it\.keterangan\|\|''\)\}<\/td>/.test(po), true,
    '_viewRow keterangan belum di-escape');
});

test('po.js printAnggaran(): namaBarang/satuan/keterangan/namaPetugas di-escape', () => {
  assert.strictEqual(/\$\{Utils\.esc\(it\.namaBarang\|\|''\)\}<\/td>\s*\n\s*<td style="padding:4px 6px;text-align:center;font-size:10px">\$\{it\.qty/.test(po), true,
    'printAnggaran namaBarang belum di-escape');
  assert.strictEqual(/Nama Petugas:<\/span> <strong style="font-size:18px;color:#dc2626">\$\{Utils\.esc\(doc\.namaPetugas\|\|''\)\}<\/strong>/.test(po), true,
    'printAnggaran namaPetugas belum di-escape');
});

test('po.js _openSupplierImport(): it.item di-escape di preview modal', () => {
  assert.strictEqual(/<span style="flex:1;font-weight:500">\$\{Utils\.esc\(it\.item\)\}<\/span>/.test(po), true,
    'preview modal it.item belum di-escape');
});

test('po.js openAnggaran(): nomorEstimasi/namaPetugas di-escape saat jadi value="" attribute', () => {
  assert.strictEqual(/value="\$\{Utils\.esc\(doc\.nomorEstimasi\|\|''\)\}" onchange="POModule\._saveMeta/.test(po), true,
    'nomorEstimasi input value belum di-escape');
  assert.strictEqual(/value="\$\{Utils\.esc\(doc\.namaPetugas\|\|''\)\}" disabled/.test(po), true,
    'namaPetugas input value belum di-escape');
});

/* ---- 2. XSS: po-belanja-pasar.js item/satuan di semua render path ---- */
test('po-belanja-pasar.js: it.item di-escape di _renderStep3 (bp-item-name)', () => {
  assert.strictEqual(/<div class="bp-item-name">\$\{Utils\.esc\(it\.item\)\}/.test(bp), true,
    '_renderStep3 bp-item-name belum di-escape');
});

test('po-belanja-pasar.js: it.item/it.satuan di-escape di _renderStep4 (Cikopo & per-shift)', () => {
  const occurrences = bp.match(/\$\{Utils\.esc\(it\.item\)\}/g) || [];
  assert.ok(occurrences.length >= 3, `harapkan >=3 pemakaian Utils.esc(it.item) (renderStep3 + renderStep4 x2 + print x2), ditemukan ${occurrences.length}`);
  const satuanOccurrences = bp.match(/\$\{Utils\.esc\(it\.satuan\)\}/g) || [];
  assert.ok(satuanOccurrences.length >= 3, `harapkan >=3 pemakaian Utils.esc(it.satuan), ditemukan ${satuanOccurrences.length}`);
});

test('po-belanja-pasar.js: periode/namaPetugas di-escape di list, print, dan dialog konflik', () => {
  assert.strictEqual(/Icons\.use\('cart',\{size:1[23]\}\)\} \$\{Utils\.esc\(d\.periode\|\|'-'\)\}/.test(bp), true, '_renderList periode belum di-escape');
  assert.strictEqual(/Oleh: \$\{Utils\.esc\(d\.namaPetugas\|\|'-'\)\}/.test(bp), true, '_renderList namaPetugas belum di-escape');
  assert.strictEqual(/Icons\.use\('cart',\{size:12\}\)\} \$\{Utils\.esc\(conflict\.periode\|\|'-'\)\}<\/strong> \(oleh \$\{Utils\.esc\(conflict\.namaPetugas\|\|'-'\)\}\)/.test(bp), true,
    'dialog konflik form periode/namaPetugas belum di-escape');
  assert.strictEqual(/Petugas: \$\{Utils\.esc\(_doc\.namaPetugas\|\|'-'\)\}/.test(bp), true, '_openPrint namaPetugas belum di-escape');
});

/* ---- 3. Decimal input: po.js ---- */
test('po.js: TIDAK ada lagi pattern="[0-9]*" / parseFloat polos', () => {
  assert.strictEqual(/pattern="\[0-9\]\*"/.test(po), false, 'masih ada pattern="[0-9]*" di po.js');
  assert.strictEqual(/\bparseFloat\(/.test(po), false, 'masih ada parseFloat() polos di po.js');
});

test('po.js _editRow(): qty/harga/alokasiDanaReal pakai inputmode="decimal"', () => {
  assert.strictEqual(/data-key="qty"><input type="text" inputmode="decimal"/.test(po), true, '_editRow qty belum diperbaiki');
  assert.strictEqual(/data-key="harga"><input type="text" inputmode="decimal"/.test(po), true, '_editRow harga belum diperbaiki');
  assert.strictEqual(/data-key="alokasiDanaReal"><input type="text" inputmode="decimal"/.test(po), true, '_editRow alokasiDanaReal belum diperbaiki');
});

test('po.js _commitEdit() & _liveCalc() baca qty/harga via Utils.parseNum', () => {
  assert.strictEqual(/item\[key\] = Utils\.parseNum\(input\.value\) \|\| 0;/.test(po), true, '_commitEdit belum pakai Utils.parseNum');
  assert.strictEqual(/const q = Utils\.parseNum\(tr\.querySelector\('td\[data-key="qty"\] input'\)\?\.value\) \|\| 0;/.test(po), true, '_liveCalc qty belum pakai Utils.parseNum');
});

test('po.js _onFill()/_onPaste(): pakai Utils.parseNum, bukan regex strip-titik buatan sendiri', () => {
  const occurrences = po.match(/isNum \? Utils\.parseNum\(val\) : val/g) || [];
  assert.strictEqual(occurrences.length, 2, `_onFill/_onPaste harus ada 2 pemanggilan Utils.parseNum(val) (ditemukan ${occurrences.length})`);
});

/* ---- 4. Decimal input: po-belanja-pasar.js (NaN-via-unary-plus) ---- */
test('po-belanja-pasar.js: TIDAK ada lagi +this.value / +e.target.value utk qty (NaN silent-zero bug)', () => {
  assert.strictEqual(/\+this\.value/.test(bp), false, 'masih ada +this.value di po-belanja-pasar.js');
  assert.strictEqual(/\+e\.target\.value/.test(bp), false, 'masih ada +e.target.value di po-belanja-pasar.js');
});

test('po-belanja-pasar.js: totalQty/cikopo/supplier onchange pakai Utils.parseNum(this.value)', () => {
  assert.strictEqual(/_onBeliQtyChange\(\$\{i\},Utils\.parseNum\(this\.value\)\)/.test(bp), true, '_onBeliQtyChange belum pakai Utils.parseNum');
  assert.strictEqual(/_onCikopoChange\(\$\{i\},Utils\.parseNum\(this\.value\)\)/.test(bp), true, '_onCikopoChange onchange belum pakai Utils.parseNum');
  assert.strictEqual(/_onSupplierChange\(\$\{i\},Utils\.parseNum\(this\.value\)\)/.test(bp), true, '_onSupplierChange onchange belum pakai Utils.parseNum');
});

test('po-belanja-pasar.js: totalQty input type="text" inputmode="decimal" (bukan type="number")', () => {
  assert.strictEqual(/type="text" inputmode="decimal" value="\$\{it\.totalQty\|\|''\}"/.test(bp), true,
    'input totalQty belum type="text" inputmode="decimal"');
});

test('po-belanja-pasar.js: key-handler Enter/Tab (_onCikopoKey/_onSupplierKey) pakai Utils.parseNum', () => {
  assert.strictEqual(/_onCikopoChange\(idx, Utils\.parseNum\(e\.target\.value\)\);/.test(bp), true, '_onCikopoKey belum pakai Utils.parseNum');
  assert.strictEqual(/_onSupplierChange\(idx, Utils\.parseNum\(e\.target\.value\)\);/.test(bp), true, '_onSupplierKey belum pakai Utils.parseNum');
});

/* ---- 5. Rollback on save failure (po.js) ---- */
test('po.js _supImpConfirm(): rollback target.items + supplierImportedTo kalau save gagal', () => {
  assert.strictEqual(/target\.items = target\.items\.filter\(it => !pushedItems\.includes\(it\)\);/.test(po), true,
    '_supImpConfirm belum rollback target.items saat gagal save');
  assert.strictEqual(/flaggedBpItems\.forEach\(it => \{ it\.supplierImportedTo = null; \}\);/.test(po), true,
    '_supImpConfirm belum rollback supplierImportedTo saat gagal save');
});

test('po.js _onFill()/_onPaste(): rollback item ke snapshot sebelumnya kalau DB.savePO gagal', () => {
  const occurrences = po.match(/prevItems\.forEach\(\(\{ri, snap\}\) => \{ doc\.items\[ri\] = snap; \}\);/g) || [];
  assert.strictEqual(occurrences.length, 2, `_onFill/_onPaste harus ada 2 rollback (ditemukan ${occurrences.length})`);
});

test('po.js _pasteRow(): rollback (hapus baris yang baru di-splice) kalau DB.savePO gagal', () => {
  assert.strictEqual(/doc\.items\.splice\(idx \+ 1, 1\);\s*\n\s*openAnggaran\(docId\);\s*\n\s*Notify\.error/.test(po), true,
    '_pasteRow belum rollback splice saat gagal save');
});

/* ---- 6. Double-escape display bug ---- */
test('po.js: TIDAK ada lagi Utils.esc() dibungkus sebelum Notify.success (double-escape)', () => {
  assert.strictEqual(/Notify\.(success|error|warning|info)\([^)]*Utils\.esc\(/.test(po), false,
    'ada Notify.*() yang argumennya dibungkus Utils.esc() — Notify sudah escape sendiri, hasilnya double-escaped');
});

console.log(`\n${passed} test lulus.`);
