/* ============================================================
   BECCA V2.0 — Automated test: Notify.popup() tidak boleh memicu
   listener klik-di-luar lain saat di-dismiss
   ============================================================
   Bug yang diperbaiki: Notify.popup() (dipakai utk pesan validasi
   kecil, mis. "Jumlah wajib diisi dan harus lebih dari 0" di
   inventory.js/kas.js) membuat overlay position:fixed;inset:0 yang
   menutupi SELURUH layar. overlay.onclick men-dismiss popup itu
   sendiri, TAPI klik yang sama tetap bubble sampai ke document
   (menghapus elemen dari DOM saat event masih berjalan tidak
   menghentikan bubbling). Modul dengan inline-edit-row (inventory.js
   nya _ivOutsideClick, dkk) punya listener klik-di-luar di level
   document yang, kalau baris masih invalid, akan GAGAL VALIDASI
   LAGI dan memunculkan popup yang SAMA PERSIS lagi — pada SAAT YANG
   SAMA klik itu juga men-dismiss popup lama. Hasilnya user melihat
   seolah popup tidak pernah hilang kecuali diklik tombol × (yang
   benar2 stopPropagation di elemen dalam) — padahal sebenarnya
   popup lama tertutup lalu LANGSUNG muncul lagi karena re-trigger
   validasi, bukan "stuck" beneran.

   Fix: overlay.onclick sekarang stopPropagation() sebelum remove(),
   supaya klik dismiss benar2 berhenti di situ — klik BERIKUTNYA baru
   sampai ke elemen tabel di bawahnya, bukan ikut memicu ulang
   validasi baris yang sama.

   Dibuktikan nyata lewat scratch-test jsdom (overlay tanpa stopPropagation
   membuat klik dismiss ikut ter-deteksi di listener document lain; dengan
   stopPropagation, tidak) sebelum ditutup di sini dengan regression guard
   zero-dependency ini (tests/ lain di proyek ini juga tidak pakai jsdom).

   Jalankan: node tests/notify-popup-click-loop.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'ui', 'notify.js'), 'utf8');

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

console.log('Notify.popup() — dismiss click tidak boleh ikut memicu listener klik-di-luar lain\n');

test('source: overlay.onclick memanggil stopPropagation sebelum remove', () => {
  assert.strictEqual(/overlay\.onclick = \(e\) => \{ e\.stopPropagation\(\); overlay\.remove\(\); \};/.test(src), true,
    'overlay.onclick belum stopPropagation — klik dismiss akan ikut bubble ke document');
});

test('source: event parameter "e" benar2 dipakai (bukan () => tanpa param, yang berarti stopPropagation tidak mungkin jalan)', () => {
  // Jaga-jaga kalau seseorang nanti "menyederhanakan" balik ke () => overlay.remove()
  // tanpa parameter event — pola itu TIDAK BISA stopPropagate apa pun.
  assert.strictEqual(/overlay\.onclick = \(\) => overlay\.remove\(\);/.test(src), false,
    'overlay.onclick balik ke versi tanpa parameter event (tidak bisa stopPropagation) — regresi ke bug klik-di-luar re-trigger');
});

console.log(`\n${passed} test lulus.`);
