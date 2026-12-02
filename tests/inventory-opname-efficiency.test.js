/* ============================================================
   BECCA V2.0 — Automated test: fitur efisiensi Stok Opname —
   "✓ Sesuai" per-baris, "Tandai Sisanya Sesuai" massal, dan sort
   header kolom
   ============================================================
   Fitur baru (renderOpnameTab + fungsi pendukung):
   1. Tombol "✓ Sesuai" per baris (_markOpnameMatch) — isi Jumlah
      Fisik = Stok Sistem sekali klik, ditandai excludeFromRestock-
      style flag _opnameAutoMatched supaya reviewer tetap bisa
      bedakan mana yang benar2 dihitung fisik vs disamakan otomatis.
      Tag "disamakan otomatis" tampil di baris, dan catatan di log
      opname yang TERSIMPAN juga ikut ditandai (bukan cuma draft).
   2. Kalau user mengetik ulang nilai BERBEDA dari stok sistem pada
      baris yang sudah "disamakan otomatis", flag-nya otomatis
      dicabut (_onOpnameInput) — dianggap sudah jadi hitungan manual.
   3. "Tandai Sisanya Sesuai" (_markAllRemainingMatch) — HANYA
      menyentuh barang yang BELUM diisi draft-nya sama sekali, lewat
      konfirmasi dulu (bukan aksi tanpa dialog spt per-baris, karena
      efeknya massal).
   4. Header kolom (Nama Barang/Kategori/Sat./Stok Sistem/Jumlah
      Fisik/Selisih) bisa diklik utk sort asc/desc (_opnameSort);
      baris yang BELUM diisi (Jumlah Fisik/Selisih = null) SELALU di
      bawah apa pun arah sort-nya, supaya baris yang sudah terisi
      tetap mengelompok rapi di atas.

   Perbaikan lain yang disertakan sekalian krn menyentuh kode yang
   sama: Jumlah Fisik di Stok Opname punya bug desimal yang SAMA
   persis dgn Activity Line (parseFloat("0,6") 0 - lihat
   inventory-decimal-qty.test.js) — diperbaiki jadi Utils.parseNum di
   semua titik baca (_onOpnameInput, _submitOpnameBulk); input type
   diganti dari type="number" step="1" (blokir desimal + rawan bug
   keydown Android per CLAUDE.md) ke type="text" inputmode="decimal".
   Kategori/satuan yang sebelumnya di-render mentah (tanpa Utils.esc)
   ikut diperbaiki.

   Dibuktikan nyata lewat scratch-test (default sort, sort+null-last,
   demosi auto-match, filter "belum diisi" utk bulk-match) sebelum
   ditutup di sini dengan regression guard zero-dependency ini.

   Jalankan: node tests/inventory-opname-efficiency.test.js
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

console.log('Inventory — Stok Opname: match-sekali-klik, bulk-match, sort header\n');

test('_getOpnamePeriodItems() diekstrak sbg helper bersama (hindari drift spt bug renderData/_renderDataTable)', () => {
  assert.strictEqual(/function _getOpnamePeriodItems\(\) \{/.test(src), true, '_getOpnamePeriodItems tidak ditemukan');
});

test('renderOpnameTab() dan _markAllRemainingMatch() SAMA-SAMA pakai _getOpnamePeriodItems()', () => {
  const matches = src.match(/_getOpnamePeriodItems\(\)/g) || [];
  assert.ok(matches.length >= 2, `_getOpnamePeriodItems() hanya dipanggil ${matches.length}x, harus dipakai di kedua tempat`);
});

test('_opnameSort() ada & diekspor, default sort (kategori lalu nama) dipertahankan', () => {
  assert.strictEqual(/function _opnameSort\(field\)/.test(src), true, '_opnameSort tidak ditemukan');
  assert.strictEqual(/_opnameSort,\s*\n\s*_markOpnameMatch,\s*\n\s*_markAllRemainingMatch,/.test(src), true,
    'fungsi fitur baru belum diekspor');
  assert.strictEqual(/if \(!_opnameSortField\) \{[\s\S]{0,160}periodItems\.sort\(\(a,b\) => \{\s*\n\s*const k = \(a\.kategori\|\|''\)\.localeCompare\(b\.kategori\|\|''\);/.test(src), true,
    'default sort (kategori lalu nama) saat belum ada kolom diklik tidak ditemukan/berubah');
});

test('sort: baris belum-terisi (null) SELALU di bawah, apa pun arah sort', () => {
  assert.strictEqual(/if \(va === null && vb === null\) return 0;\s*\n\s*if \(va === null\) return 1;\s*\n\s*if \(vb === null\) return -1;/.test(src), true,
    'null-handling (unfilled selalu di bawah) tidak ditemukan di comparator sort opname');
});

test('_markOpnameMatch(): isi draft = stok sistem + tandai _opnameAutoMatched, dibatasi Auth.can', () => {
  assert.strictEqual(/function _markOpnameMatch\(itemId\) \{\s*\n\s*if \(!Auth\.can\('inventory','edit'\)\) return;/.test(src), true,
    'guard permission tidak ditemukan di _markOpnameMatch');
  assert.strictEqual(/_opnameDraft\[itemId\] = _r2\(item\._stok \|\| 0\);\s*\n\s*_opnameAutoMatched\[itemId\] = true;/.test(src), true,
    'isi draft + tandai auto-matched tidak ditemukan');
});

test('_markAllRemainingMatch(): hanya proses barang yang BELUM punya draft, via konfirmasi dulu', () => {
  assert.strictEqual(/const remaining = _getOpnamePeriodItems\(\)\.filter\(it => \{\s*\n\s*const v = _opnameDraft\[it\.id\];\s*\n\s*return v === undefined \|\| v === '';/.test(src), true,
    'filter "belum diisi" tidak ditemukan di _markAllRemainingMatch');
  assert.strictEqual(/const ok = await Modal\.confirm\(\{\s*\n\s*title: 'Tandai Sisanya Sesuai Stok Sistem\?'/.test(src), true,
    'konfirmasi sebelum bulk-match tidak ditemukan');
});

test('_onOpnameInput(): auto-matched flag dicabut kalau user ketik nilai beda dari stok sistem', () => {
  assert.strictEqual(/if \(_opnameAutoMatched\[itemId\] && Utils\.parseNum\(val\) !== stokSistem\) \{\s*\n\s*delete _opnameAutoMatched\[itemId\];/.test(src), true,
    'logika demosi auto-matched tidak ditemukan di _onOpnameInput');
});

test('_opnameAutoMatched ikut di-persist/di-restore bersama draft (DB + localStorage + poll)', () => {
  assert.strictEqual(/draft:_opnameDraft, autoMatched:_opnameAutoMatched/.test(src), true, 'localStorage save belum ikut autoMatched');
  assert.strictEqual(/_opnameAutoMatched = dbDraft\.autoMatched \|\| \{\};/.test(src), true, '_loadOpnameDraft belum restore autoMatched');
  assert.strictEqual(/_opnameAutoMatched = data\.autoMatched \|\| \{\};/.test(src), true, 'localStorage fallback belum restore autoMatched');
});

test('catatan log opname TERSIMPAN ikut ditandai utk entri auto-matched (bukan cuma draft)', () => {
  assert.strictEqual(/catatan\s*:\s*'Stok Opname ' \+ _opnamePeriod \+ \(autoMatched \? ' \(disamakan otomatis dgn stok sistem, bukan hasil hitung fisik\)' : ''\),/.test(src), true,
    'tagging catatan utk entri auto-matched tidak ditemukan di _submitOpnameBulk');
});

test('bug desimal Jumlah Fisik Stok Opname (sama persis dgn Activity Line) ikut diperbaiki', () => {
  assert.strictEqual(/type="text" inputmode="decimal"[\s\S]{0,40}id="op-in-\$\{item\.id\}"/.test(src), true,
    'input Jumlah Fisik opname belum diganti ke inputmode=decimal');
  assert.strictEqual(/const jumlah\s*=\s*Utils\.parseNum\(val\) \|\| 0;\s*\n\s*const selisih = jumlah - stokSistem;/.test(src), true,
    '_onOpnameInput belum pakai Utils.parseNum');
  assert.strictEqual(/const jumlah = Utils\.parseNum\(val\);\s*\n\s*if \(isNaN\(jumlah\)\) continue;/.test(src), true,
    '_submitOpnameBulk belum pakai Utils.parseNum');
});

console.log(`\n${passed} test lulus.`);
