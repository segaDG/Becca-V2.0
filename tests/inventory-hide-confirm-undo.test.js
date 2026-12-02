/* ============================================================
   BECCA V2.0 — Automated test: konfirmasi ganda + undo utk
   "Sembunyikan dari Stok Menipis" (tombol ✕)
   ============================================================
   Permintaan: tombol ✕ (hide item dari Stok Menipis) wajib (1)
   konfirmasi dulu sebelum benar-benar disembunyikan, (2) ada
   checkbox "Jangan tampilkan konfirmasi ini lagi selama 5 menit"
   utk user yang mau sembunyikan banyak barang berturut-turut tanpa
   di-prompt tiap klik, dan (3) ada kesempatan UNDO kalau salah klik.

   Implementasi (_toggleRestockHide + _confirmHideItem):
   - Arah MENYEMBUNYIKAN: tampilkan dialog konfirmasi custom (modal
     dibuat manual, BUKAN Modal.confirm() bawaan — Modal.confirm()
     sudah close duluan sebelum promise resolve, jadi tidak bisa baca
     state checkbox custom). Centang "skip 5 menit" men-set
     _hideConfirmSkipUntil = now + 5 menit; selama window itu, hide
     berikutnya TIDAK menampilkan dialog lagi.
   - Penulisan ke DB DITUNDA 5 detik (setTimeout), BUKAN langsung —
     toast Notify.undo() yang muncul bisa membatalkan (clearTimeout +
     revert) SEBELUM benar2 tersimpan sama sekali.
   - Arah MENAMPILKAN LAGI (un-hide): tidak perlu dialog/undo (aksi
     ringan, tidak merugikan) — simpan langsung.

   Dibuktikan nyata lewat scratch-test (5 skenario: cancel, confirm+
   skip-checkbox, undo sebelum timer, timer lewat tanpa undo, restore)
   sebelum ditutup di sini dengan regression guard zero-dependency ini.

   Jalankan: node tests/inventory-hide-confirm-undo.test.js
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

console.log('Inventory — konfirmasi ganda + skip-5-menit + undo utk hide Stok Menipis\n');

test('_confirmHideItem ada: dialog custom dgn checkbox skip-5-menit', () => {
  assert.strictEqual(/function _confirmHideItem\(itemNama\)/.test(src), true, '_confirmHideItem tidak ditemukan');
  assert.strictEqual(/Jangan tampilkan konfirmasi ini lagi selama 5 menit/.test(src), true,
    'label checkbox skip-5-menit tidak ditemukan');
});

test('_toggleRestockHide: arah hide wajib lewat dialog KECUALI skip-window aktif', () => {
  assert.strictEqual(/const skipDialog = _hideConfirmSkipUntil > Date\.now\(\);\s*\n\s*if \(!skipDialog\) \{\s*\n\s*const \{ ok, skip \} = await _confirmHideItem\(item\.nama \|\| ''\);\s*\n\s*if \(!ok\) return;/.test(src), true,
    'logic skip-dialog berdasarkan _hideConfirmSkipUntil tidak ditemukan');
});

test('checkbox skip tercentang -> _hideConfirmSkipUntil di-set 5 menit ke depan', () => {
  assert.strictEqual(/if \(skip\) _hideConfirmSkipUntil = Date\.now\(\) \+ 5\*60\*1000;/.test(src), true,
    '_hideConfirmSkipUntil tidak di-set 5 menit saat checkbox dicentang');
});

test('penulisan DB ditunda (setTimeout) supaya bisa di-undo sebelum benar2 tersimpan', () => {
  assert.strictEqual(/const t = setTimeout\(saveNow, 5000\);\s*\n\s*Notify\.undo\('Barang disembunyikan dari Stok Menipis', \(\) => \{\s*\n\s*clearTimeout\(t\);\s*\n\s*item\.excludeFromRestock = prevVal;/.test(src), true,
    'pola tunda-simpan + undo via Notify.undo tidak ditemukan');
});

test('arah un-hide (tampilkan lagi) TIDAK lewat dialog/undo — simpan langsung', () => {
  assert.strictEqual(/\} else \{\s*\n\s*saveNow\(\);\s*\n\s*\}\s*\n\s*\}/.test(src), true,
    'jalur simpan-langsung utk un-hide tidak ditemukan');
});

test('_toggleRestockHide tetap dibatasi Auth.can(\'inventory\',\'edit\')', () => {
  assert.strictEqual(/async function _toggleRestockHide\(itemId\) \{\s*\n\s*if \(!Auth\.can\('inventory','edit'\)\) return;/.test(src), true,
    'guard permission di awal _toggleRestockHide tidak ditemukan');
});

console.log(`\n${passed} test lulus.`);
