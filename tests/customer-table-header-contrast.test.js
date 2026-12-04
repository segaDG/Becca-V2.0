/* ============================================================
   BECCA V2.0 — Automated test: header tabel Data Customer lebih kontras
   ============================================================
   User minta warna header tabel yang "bisa di slide" (bagian yang
   scroll horizontal, bukan kolom sticky) dibuat lebih kontras biar
   lebih jelas. Root cause: kolom sticky (#, ID, Nama Perusahaan —
   .cst-s0/s1/s2) sudah dipaksa background #6366f1 (indigo terang)
   via CSS !important, tapi <tr> header utamanya sendiri masih pakai
   var(--thead-bg) yang resolve ke #1c2248 (navy gelap, dipakai
   GLOBAL di seluruh tabel app lewat css/tables.css) — bikin seam
   warna yang jelas kelihatan pas kolom non-sticky (Nama Singkat,
   Jenis Pelayanan, dst) mulai, karena warnanya beda jauh dari bagian
   sticky. Diverifikasi visual via headless Chrome screenshot
   before/after — seam itu kelihatan jelas di "before".

   Fix: <tr> header tabel Data Customer sekarang pakai background
   #6366f1 langsung (SAMA dgn kolom sticky), bukan var(--thead-bg).
   Scoped HANYA ke tabel ini (bukan ubah variabel --thead-bg global
   di base.css, yang dipakai tabel lain di seluruh app).

   Jalankan: node tests/customer-table-header-contrast.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'customer.js'), 'utf8');
const baseCss = fs.readFileSync(path.join(__dirname, '..', 'css', 'base.css'), 'utf8');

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

console.log('Customer — header tabel lebih kontras (match kolom sticky)\n');

test('header <tr> tabel Data Customer pakai #6366f1 langsung, SAMA dgn kolom sticky (.cst-s0/s1/s2)', () => {
  assert.strictEqual(/<tr style="background:#6366f1">\s*\n\s*\$\{_th\('#','','center','36px','cst-s0'\)\}/.test(src), true,
    'header <tr> belum pakai background #6366f1');
  assert.strictEqual(/thead \.cst-s0 \{ background:#6366f1!important/.test(src), true,
    'referensi warna kolom sticky (#6366f1) semestinya tetap ada sbg acuan konsistensi');
});

test('header <tr> TIDAK lagi pakai var(--thead-bg) (warna global navy gelap yang beda jauh dari sticky)', () => {
  assert.strictEqual(/<tr style="background:var\(--thead-bg\)">/.test(src), false,
    'header <tr> masih pakai var(--thead-bg) — seam warna blm hilang');
});

test('variabel --thead-bg GLOBAL di base.css TIDAK diubah — fix scoped hanya ke tabel Data Customer, bukan seluruh app', () => {
  assert.strictEqual(/--thead-bg:\s*#1c2248;/.test(baseCss), true,
    '--thead-bg global semestinya tidak disentuh (dipakai tabel lain di seluruh app)');
});

console.log(`\n${passed} test lulus.`);
