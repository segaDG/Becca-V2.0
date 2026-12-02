/* ============================================================
   BECCA V2.0 — Automated test: 3 perbaikan UI/UX Inventory
   ============================================================
   1. Tombol × "Hapus sync belanja pasar" terpotong — wrapper card
      row pakai overflow-x:auto tanpa ruang atas, padahal tombol
      di-posisikan top:-6px (overflow pada satu axis ikut meng-clip
      axis lainnya kalau tidak diberi ruang). Fix: padding-top +
      margin-top negatif penyeimbang supaya posisi visual tetap sama
      tapi area clip overflow punya ruang utk tombol.

   2. Tab "Stok Menipis" tidak menampilkan banyak item dgn stok
      sedikit — filter lama mewajibkan item.stokMin > 0 dulu sebelum
      dicek sama sekali. Item yang belum pernah diisi stokMin-nya
      (sangat umum di data riil) jadi TIDAK PERNAH muncul di daftar
      restock sama sekali, walau stoknya 0/minus. Fix: item tanpa
      stokMin sekarang pakai reorder point berbasis rata-rata
      pemakaian 30 hari terakhir (formula sama dgn _suggestRestock)
      sbg ambang implisit — minimal tetap ke-cover kasus stok habis.

   3. Kolom Harga di baris yang sedang diedit tampil angka mentah
      ("25000"), beda dari baris tersimpan yang tampil "Rp 25.000"
      — field Harga sekarang jadi masked currency input: format saat
      blur, angka mentah saat focus (supaya gampang diketik ulang),
      dan dibaca via Utils.parseNum() saat commit (robust baik masih
      mentah atau sudah berformat).

   Jalankan: node tests/inventory-ui-fixes.test.js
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

console.log('Inventory — 3 perbaikan UI/UX (tombol terpotong, stok menipis, kolom harga)\n');

// ── 1. Tombol × terpotong ──
test('TIDAK ada lagi: wrapper card belanja pasar tanpa padding-top (tombol -6px ke-clip)', () => {
  assert.strictEqual(/overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:4px">\$\{bpCards\}/.test(src), false,
    'wrapper lama (tanpa padding-top) masih ditemukan');
});
test('fix ada: wrapper card belanja pasar punya padding-top + margin-top penyeimbang', () => {
  assert.strictEqual(/overflow-x:auto;-webkit-overflow-scrolling:touch;padding-top:8px;padding-bottom:4px;margin-top:-8px">\$\{bpCards\}/.test(src), true,
    'padding-top/margin-top fix tidak ditemukan di wrapper card belanja pasar');
});

// ── 2. Stok Menipis tidak lengkap ──
test('TIDAK ada lagi: filter renderAlert mewajibkan stokMin > 0 utk SEMUA item', () => {
  assert.strictEqual(/const low = _items\.filter\(i => i\.aktif!==false && \(i\.stokMin\|\|0\) > 0 && \(i\._stok\|\|0\) <= \(i\.stokMin\|\|0\)\)/.test(src), false,
    'pola filter lama (wajib stokMin>0) masih ditemukan');
});
test('fix ada: item tanpa stokMin pakai reorder point berbasis pemakaian 30 hari', () => {
  assert.strictEqual(/const avgDaily\s*=\s*\(_usage30ByItem\[i\.id\]\|\|0\) \/ _alertDays;\s*\n\s*const reorderPoint = Math\.ceil\(avgDaily \* 3\);\s*\n\s*return stok <= reorderPoint;/.test(src), true,
    'fallback reorder-point utk item tanpa stokMin tidak ditemukan');
});
test('fix tidak mengubah perilaku item yang SUDAH punya stokMin eksplisit', () => {
  assert.strictEqual(/if \(min > 0\) return stok <= min;/.test(src), true,
    'cek stokMin eksplisit (perilaku lama) harus tetap ada, tidak boleh ikut berubah');
});

// ── 3. Kolom Harga tidak berformat Rp saat diedit ──
test('TIDAK ada lagi: input Harga tampil angka mentah tanpa format saat render edit-mode', () => {
  assert.strictEqual(/value="\$\{r\.harga\|\|0\}" id="ivf-harga-\$\{r\.id\}"/.test(src), false,
    'input Harga masih pakai value mentah (tanpa Utils.formatRupiah)');
});
test('fix ada: input Harga di-render dgn Utils.formatRupiah + onfocus/onblur masked-input', () => {
  assert.strictEqual(/value="\$\{Utils\.formatRupiah\(r\.harga\|\|0\)\}" id="ivf-harga-\$\{r\.id\}"[\s\S]{0,80}onfocus="this\.value=Utils\.parseNum\(this\.value\);this\.select\(\)"[\s\S]{0,40}onblur="this\.value=Utils\.formatRupiah\(Utils\.parseNum\(this\.value\)\)"/.test(src), true,
    'masked-input render (formatRupiah + onfocus/onblur) tidak ditemukan di _ivRowEdit');
});
test('fix ada: _ivReadDOM baca harga via Utils.parseNum (bukan parseFloat polos)', () => {
  assert.strictEqual(/harga:\s*Utils\.parseNum\(g\('harga'\)\?\.value\) \|\| 0,/.test(src), true,
    '_ivReadDOM belum pakai Utils.parseNum utk field harga');
});
test('fix ada: auto-fill harga dari pilih barang (_ivOnItemSelect) ikut diformat', () => {
  const matches = src.match(/hargaEl\.value = Utils\.formatRupiah\(/g) || [];
  assert.ok(matches.length >= 4, `hanya ${matches.length} dari 4 titik auto-fill harga yang sudah pakai Utils.formatRupiah`);
});

console.log(`\n${passed} test lulus.`);
