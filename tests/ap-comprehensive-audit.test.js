/* ============================================================
   BECCA V2.0 — Automated test: Audit komprehensif Account Payable
   ============================================================
   Konteks: user minta "Account payable di cek keseluruhan" — audit
   penuh (bukan cuma re-check ringan) atas js/modules/ap.js. Bug-bug
   nyata yang ditemukan dan diperbaiki dalam sesi ini:

   1. Input desimal koma (mis. "0,6") hilang jadi 0 — pola bug yang
      sama yg sudah 2x ditemukan sebelumnya di inventory.js (Activity
      Line, Stok Opname). Di ap.js ditemukan di 3 tempat: modal Tambah/
      Edit AP (qty/hargaSatuan/total/terbayar — type="number" MEMBLOKIR
      karakter koma sama sekali di keystroke level), _apRowEdit (inline
      row editor table), dan _submit()/_apCommit() yang baca field itu
      pakai parseFloat polos. Fix: semua jadi type="text"
      inputmode="decimal" + baca via Utils.parseNum().

   2. GridSelect fill/paste (_onGridFill/_onGridPaste) punya parser
      angka buatan sendiri yg STRIP SEMUA titik tanpa syarat sebelum
      parseFloat — artinya titik desimal literal (mis. paste "0.6")
      malah disalahartikan sbg pemisah ribuan dan dibuang ("0.6" →
      "06" → 6). Fix: ganti dgn Utils.parseNum() yg hanya strip titik
      kalau benar2 berpola pemisah ribuan (grup 3 digit).

   3. _submitSupplier() (jalur edit supplier UTAMA — tombol Edit di
      tabel Supplier & di detail modal) TIDAK merge data existing
      sebelum save — melanggar CLAUDE.md rule #3. Form editnya tidak
      punya field supplierCode (field itu HANYA ada di form edit jalur
      LAIN, openSupplierModal/_saveEditSupplier, yg sudah benar merge).
      Akibat nyata: edit supplier manapun via tombol Edit utama di
      tabel Supplier akan MENGHAPUS DIAM-DIAM kode supplier (kolom
      "Kode" di tabel, dan badge "#kode" di halaman VAP) serta field
      lain yg tidak ada di form itu. Fix: tambahkan Utils.mergePreserve
      sebelum DB.saveSupplier, sama seperti jalur _saveEditSupplier.

   4. Optimistic-mutate-tanpa-rollback: 4 tempat (_vapPayConfirm,
      _onGridFill, _onGridPaste, _apQuickSave) langsung mengubah
      object `row` di array _ap SEBELUM DB.saveAP() dipanggil. Kalau
      save gagal (network error dll), `row` di memori tetap menyimpan
      nilai baru yg TIDAK pernah tersimpan ke DB — row tampil sbg
      LUNAS/nilai-baru di UI padahal belum benar2 tersimpan, sampai
      reload membuktikan sebaliknya. Ini bug integritas data finansial
      (status pembayaran bisa "bohong" sementara). Fix: simpan snapshot
      nilai lama SEBELUM mutasi, rollback via Object.assign kalau
      catch(e) tertangkap.

   5. Inkonsistensi status LUNAS: _isLunas(r)/_st(r) (dipakai di
      hampir SEMUA tempat lain di ap.js) menormalkan status jadi
      uppercase DAN menganggap status kosong/null/undefined sbg LUNAS
      (utk data lama sebelum field status ada). Tapi renderSummaryAP(),
      _openSummaryDetail(), dan _apDlFilterData() (filter download PDF/
      CSV) pakai perbandingan mentah `r.status === 'LUNAS'` — row dgn
      status lowercase "lunas" atau status kosong akan tampil LUNAS di
      tabel utama tapi dihitung BELUM LUNAS di laporan ringkasan & file
      export. Fix: semua situs itu diganti pakai _isLunas(r).

   6. _addSupplier() — dead code, tidak pernah dipanggil dari mana pun
      (tidak ada di return API publik modul), dihapus.

   Dibuktikan via scratch-test: Utils.parseNum("0,6")=0.6 (vs
   parseFloat("0,6")=0, bug lama) dan Utils.parseNum("0.6")=0.6 (vs
   pendekatan strip-titik lama yg hasilnya 6, bug lama #2) — sebelum
   ditutup di sini dgn regression guard zero-dependency ini.

   Jalankan: node tests/ap-comprehensive-audit.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'ap.js'), 'utf8');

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

console.log('Account Payable — Audit Komprehensif\n');

/* ---- 1. Decimal input (comma) ---- */
test('TIDAK ada lagi parseFloat() polos di ap.js (semua baca angka harus via Utils.parseNum)', () => {
  assert.strictEqual(/\bparseFloat\(/.test(src), false, 'masih ada pemanggilan parseFloat() mentah di ap.js');
});

test('modal Tambah/Edit AP: qty pakai type="text" inputmode="decimal" (bukan type="number" yg blokir koma)', () => {
  assert.strictEqual(/name="qty" type="text" inputmode="decimal"/.test(src), true,
    'input qty di modal AP masih type="number" atau belum inputmode=decimal');
});

test('modal Tambah/Edit AP: hargaSatuan pakai type="text" inputmode="decimal"', () => {
  assert.strictEqual(/name="hargaSatuan" type="text" inputmode="decimal"/.test(src), true,
    'input hargaSatuan di modal AP masih type="number" atau belum inputmode=decimal');
});

test('modal Tambah/Edit AP: total & terbayar pakai type="text" inputmode="decimal"', () => {
  assert.strictEqual(/name="total" type="text" inputmode="decimal"/.test(src), true, 'input total belum diperbaiki');
  assert.strictEqual(/name="terbayar" type="text" inputmode="decimal"/.test(src), true, 'input terbayar belum diperbaiki');
});

test('oninput kalkulasi total di modal AP pakai Utils.parseNum, bukan parseFloat', () => {
  assert.strictEqual(/const q=Utils\.parseNum\(this\.value\)\|\|0;const h=Utils\.parseNum\(document\.querySelector/.test(src), true,
    'oninput qty masih parseFloat');
  assert.strictEqual(/const h=Utils\.parseNum\(this\.value\)\|\|0;const q=Utils\.parseNum\(document\.querySelector/.test(src), true,
    'oninput hargaSatuan masih parseFloat');
});

test('_apRowEdit: qty/hargaSatuan/total input pakai inputmode="decimal", bukan pattern="[0-9]*"', () => {
  assert.strictEqual(/inp\('qty',r\.qty,'text','inputmode="decimal"/.test(src), true, '_apRowEdit qty belum diperbaiki');
  assert.strictEqual(/inp\('hargaSatuan',r\.hargaSatuan,'text','inputmode="decimal"'\)/.test(src), true, '_apRowEdit hargaSatuan belum diperbaiki');
  assert.strictEqual(/inp\('total',r\.total,'text','inputmode="decimal"'\)/.test(src), true, '_apRowEdit total belum diperbaiki');
  assert.strictEqual(/pattern="\[0-9\]\*"/.test(src), false, 'masih ada pattern="[0-9]*" (memblokir input desimal koma) di ap.js');
});

test('_apCommit & _submit baca qty/hargaSatuan/total/terbayar via Utils.parseNum', () => {
  assert.strictEqual(/const qty = Utils\.parseNum\(g\('qty'\) \|\| row\.qty\) \|\| 0;/.test(src), true);
  assert.strictEqual(/const hs  = Utils\.parseNum\(g\('hargaSatuan'\) \|\| row\.hargaSatuan \|\| row\.harga_satuan\) \|\| 0;/.test(src), true);
  assert.strictEqual(/data\.total {7}= Utils\.parseNum\(data\.total\)/.test(src), true, '_submit data.total belum pakai parseNum');
  assert.strictEqual(/data\.terbayar {4}= Utils\.parseNum\(data\.terbayar\)/.test(src), true, '_submit data.terbayar belum pakai parseNum');
  assert.strictEqual(/data\.qty {9}= Utils\.parseNum\(data\.qty\)/.test(src), true, '_submit data.qty belum pakai parseNum');
});

/* ---- 2. GridSelect fill/paste parser ---- */
test('_onGridFill & _onGridPaste pakai Utils.parseNum, bukan regex strip-titik buatan sendiri', () => {
  assert.strictEqual(/isNum \? Utils\.parseNum\(val\) : val/.test(src), true,
    'GridSelect fill/paste belum pakai Utils.parseNum');
  assert.strictEqual(/replace\(\/\[Rp\\s[^\]]*\.\]\/g,''\)\.replace\(','/.test(src), false,
    'parser regex lama (strip semua titik tanpa syarat) masih ada — bug: titik desimal literal ikut terbuang');
});

/* ---- 3. Supplier edit — merge existing data ---- */
test('_submitSupplier() sekarang merge existing data sebelum save (CLAUDE.md rule #3)', () => {
  const m = src.match(/async function _submitSupplier\(mid, editId=''\) \{[\s\S]{0,400}\}/);
  assert.ok(m, '_submitSupplier tidak ditemukan');
  assert.strictEqual(/if \(editId\) \{\s*\n\s*data\.id = editId;\s*\n\s*const existing = _suppliers\.find\(s => s\.id === editId\);\s*\n\s*if \(existing\) Utils\.mergePreserve\(data, existing\);\s*\n\s*\}/.test(m[0]), true,
    '_submitSupplier belum merge existing supplier data — field seperti supplierCode bisa hilang saat edit');
});

test('_addSupplier() dead code sudah dihapus (tidak pernah dipanggil, tidak ada di public API)', () => {
  assert.strictEqual(/async function _addSupplier\(\)/.test(src), false, '_addSupplier() masih ada di source (dead code)');
});

/* ---- 4. Optimistic mutate tanpa rollback ---- */
test('_vapPayConfirm: rollback row ke status sebelumnya kalau DB.saveAP gagal', () => {
  assert.strictEqual(/async function _vapPayConfirm\(mid\) \{/.test(src), true, '_vapPayConfirm tidak ditemukan');
  assert.strictEqual(/const prev = \{ status: row\.status, tglBayar: row\.tglBayar, tgl_bayar: row\.tgl_bayar, kodeAP: row\.kodeAP \};/.test(src), true,
    '_vapPayConfirm belum menyimpan snapshot sebelum mutasi optimistic');
  assert.strictEqual(/catch\(e\) \{ Object\.assign\(row, prev\); fail\+\+; \}/.test(src), true,
    '_vapPayConfirm belum rollback row saat save gagal — status LUNAS bisa "bohong" di UI');
});

test('_onGridFill & _onGridPaste: rollback row kalau DB.saveAP gagal', () => {
  const occurrences = src.match(/catch\(\(\) => \{ Object\.assign\(row, prev\); return false; \}\)/g) || [];
  assert.strictEqual(occurrences.length, 2, `_onGridFill/_onGridPaste harus punya 2 rollback catch (ditemukan ${occurrences.length})`);
});

test('_apQuickSave: rollback field (dan el.value) kalau DB.saveAP gagal', () => {
  assert.strictEqual(/async function _apQuickSave\(id, field, value, el\) \{/.test(src), true, '_apQuickSave tidak ditemukan');
  assert.strictEqual(/const prevVal = row\[field\];/.test(src), true, '_apQuickSave belum snapshot nilai lama');
  assert.strictEqual(/row\[field\] = prevVal;/.test(src), true, '_apQuickSave belum rollback field saat gagal');
});

/* ---- 5. Status LUNAS consistency across reports/exports ---- */
test('renderSummaryAP, _openSummaryDetail, _apDlFilterData pakai _isLunas(r) — bukan r.status===\'LUNAS\' mentah', () => {
  assert.strictEqual(/r\.status *=== *'LUNAS'/.test(src), false,
    'masih ada perbandingan status mentah (r.status===\'LUNAS\') — row dgn status kosong/lowercase akan salah dihitung di laporan vs tabel utama');
  assert.strictEqual(/r\.status==='LUNAS'/.test(src), false,
    'masih ada perbandingan status mentah (r.status===\'LUNAS\') tanpa spasi');
});

console.log(`\n${passed} test lulus.`);
