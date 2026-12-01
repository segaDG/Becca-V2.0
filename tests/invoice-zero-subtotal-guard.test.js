/* ============================================================
   BECCA V2.0 — Automated test: guard subtotal Rp0 saat Create Invoice
   ============================================================
   Duplikasi murni (logika saja) dari safety-net check di
   js/modules/invoice.js:_createInvoice(). Kalau logika di source
   berubah, update juga fungsi ini.

   Kenapa ini penting: order punya qty tapi subtotal jadi Rp0 artinya
   lookup harga customer gagal (harga belum diisi, ATAU nama customer
   baru diganti — lihat customer-rename-cascade.test.js). Daripada
   diam-diam membuat invoice Rp0 yang bisa terkirim ke client, harus
   minta konfirmasi dulu sebelum lanjut.

   Jalankan: node tests/invoice-zero-subtotal-guard.test.js
   ============================================================ */

const assert = require('assert');

// Persis kondisi guard di _createInvoice() setelah fix
function needsZeroSubtotalWarning(tots, subtotal) {
  const totalQty = Object.values(tots).reduce((s,v) => s + (v||0), 0);
  return subtotal === 0 && totalQty > 0;
}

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

console.log('Invoice — guard subtotal Rp0 saat qty order > 0\n');

test('qty > 0 tapi subtotal Rp0 → harus warning (harga customer kemungkinan hilang/belum diisi)', () => {
  assert.strictEqual(needsZeroSubtotalWarning({ shift1: 50 }, 0), true);
});

test('qty > 0 dan subtotal > 0 (normal) → TIDAK warning', () => {
  assert.strictEqual(needsZeroSubtotalWarning({ shift1: 50 }, 875000), false);
});

test('qty 0 (order kosong) dan subtotal 0 → TIDAK warning (bukan kasus yang dicurigai, cuma order kosong)', () => {
  assert.strictEqual(needsZeroSubtotalWarning({ shift1: 0, breakfast: 0 }, 0), false);
});

test('multi-kategori, total qty dihitung dari semua kategori bukan cuma satu', () => {
  assert.strictEqual(needsZeroSubtotalWarning({ shift1: 0, breakfast: 5 }, 0), true);
});

console.log(`\n${passed} test lulus.`);
