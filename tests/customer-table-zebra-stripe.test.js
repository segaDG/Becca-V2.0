/* ============================================================
   BECCA V2.0 — Automated test: zebra stripe konsisten di semua kolom
   ============================================================
   User lihat screenshot tabel Data Customer: kolom "Nama Perusahaan"
   (kolom sticky ke-3, class .cst-s2) punya background selang-seling
   (zebra stripe) per baris genap/ganjil, tapi kolom lain di
   sebelahnya (Nama Singkat, Jenis Pelayanan, Harga/Pax, dst) TIDAK —
   selalu putih polos. Root cause: CSS zebra-stripe HANYA menyasar
   .cst-s0/.cst-s1/.cst-s2 (3 kolom sticky), sementara <td> kolom lain
   tidak punya background sendiri DAN <tr>-nya sendiri cuma dikasih
   background kalau baris itu "bagian" (sub-divisi) — utk baris
   normal, background tr kosong, jadi semua kolom non-sticky selalu
   putih.

   Fix: tambah CSS rule baru yang nge-zebra-stripe SEMUA <td> (bukan
   cuma kolom sticky), tapi KECUALIKAN baris bagian (:not(.cst-bagian-
   row)) supaya tint ungu muda bagian row tetap ketara sbg penanda
   sub-divisi, bukan ikut pola zebra biasa. Baris bagian sekarang
   ditandai class="cst-bagian-row" di <tr>-nya.

   Sekalian dibersihkan 4 variabel dead code (bg, bgHover, bgS, bgS2)
   yang sudah dihitung tapi tidak pernah dipakai — sisa percobaan fix
   lama utk masalah yang sama yang tidak pernah kelar di-wire.

   Diverifikasi visual via headless Chrome screenshot sebelum &
   sesudah fix — lihat catatan sesi.

   Jalankan: node tests/customer-table-zebra-stripe.test.js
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

console.log('Customer — zebra stripe konsisten di semua kolom tabel\n');

test('CSS baru: zebra background utk SEMUA td (light + dark mode), kecuali baris bagian', () => {
  assert.strictEqual(/tbody tr:nth-child\(odd\):not\(\.cst-bagian-row\)\s+td \{ background:#ffffff; \}/.test(src), true,
    'rule zebra odd (light) belum ada');
  assert.strictEqual(/tbody tr:nth-child\(even\):not\(\.cst-bagian-row\) td \{ background:#f4f4f8; \}/.test(src), true,
    'rule zebra even (light) belum ada');
  assert.strictEqual(/tbody tr:hover:not\(\.cst-bagian-row\) td \{ background:#eef0fb; \}/.test(src), true,
    'rule hover belum ada');
  assert.strictEqual(/\[data-theme="dark"\] tbody tr:nth-child\(odd\):not\(\.cst-bagian-row\)\s+td \{ background:#16182a; \}/.test(src), true,
    'rule zebra odd (dark) belum ada');
  assert.strictEqual(/\[data-theme="dark"\] tbody tr:nth-child\(even\):not\(\.cst-bagian-row\) td \{ background:#1e2030; \}/.test(src), true,
    'rule zebra even (dark) belum ada');
});

test('baris "bagian" (sub-divisi) ditandai class cst-bagian-row di <tr>, supaya CSS zebra baru di-skip utk baris itu', () => {
  assert.strictEqual(/return `<tr class="\$\{isBagian\?'cst-bagian-row':''\}" style="border-bottom:1px solid var\(--border\);background:\$\{bagianBg\}/.test(src), true,
    '<tr> baris customer belum ditandai class cst-bagian-row secara kondisional');
});

test('dead-code variabel (bg, bgHover, bgS, bgS2) di row-render sudah dibersihkan — tidak pernah dipakai, sisa percobaan fix lama', () => {
  const fnStart = src.indexOf('list.map((c, i) => {');
  const fnChunk = src.slice(fnStart, fnStart + 1200);
  assert.strictEqual(/const bg\s*=\s*i%2===1/.test(fnChunk), false, 'variabel bg (dead code) masih ada');
  assert.strictEqual(/const bgHover\s*=/.test(fnChunk), false, 'variabel bgHover (dead code) masih ada');
  assert.strictEqual(/const bgS\s*=/.test(fnChunk), false, 'variabel bgS (dead code) masih ada');
  assert.strictEqual(/const bgS2\s*=/.test(fnChunk), false, 'variabel bgS2 (dead code) masih ada');
});

test('CSS rule baru TIDAK pakai !important — supaya rule .cst-s0/s1/s2 yang sudah ada (lebih spesifik) tetap menang utk kolom sticky', () => {
  const m = src.match(/tbody tr:nth-child\(odd\):not\(\.cst-bagian-row\)\s+td \{ background:#ffffff; \}/);
  assert.ok(m, 'rule tidak ditemukan');
  assert.strictEqual(m[0].includes('!important'), false, 'rule zebra baru semestinya TIDAK pakai !important');
});

console.log(`\n${passed} test lulus.`);
