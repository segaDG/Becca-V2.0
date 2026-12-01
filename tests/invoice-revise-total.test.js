/* ============================================================
   BECCA V2.0 — Automated test: rekalkulasi total invoice saat revisi
   ============================================================
   Duplikasi murni (logika saja) dari recalc block di
   js/modules/invoice.js:reviseInv(). Kalau formula di source berubah,
   update juga fungsi ini supaya test tetap mewakili perilaku nyata.

   Bug yang diperbaiki: reviseInv() sebelumnya hanya merevisi nomor
   invoice + totals breakdown di shadow cache lokal (becca_order_invoices),
   TANPA menyentuh inv.total/afterPph/sisa — akibatnya invoice tetap
   menagih jumlah LAMA walau rekap sudah menampilkan qty yang benar.

   Jalankan: node tests/invoice-revise-total.test.js
   ============================================================ */

const assert = require('assert');

const ORDER_COL_KEYS = [
  'breakfast','shift1','spare1','ot1','snack1','shift2','spare2','ot2','snack2',
  'shift3','spare3','ot3','snack3','snackBerat'
];

function custHarga(priceMap, key) { return priceMap[key] ?? 0; }

// Persis formula di reviseInv() setelah fix
function recalcRevision(updatedOrders, priceMap, custFlags, priorTotalTerbayar) {
  const newTotals = {};
  ORDER_COL_KEYS.forEach(k => {
    newTotals[k] = updatedOrders.reduce((s,o)=>s+(Number(o[k])||0),0);
  });
  const newSubtotal = ORDER_COL_KEYS.reduce((s,k) => s + (newTotals[k]||0) * custHarga(priceMap, k), 0);
  const newGrand = newSubtotal
    + (custFlags.pb1   ? Math.round(newSubtotal*0.10) : 0)
    - (custFlags.pph23 ? Math.round(newSubtotal*0.02) : 0);
  const sisa   = Math.max(0, newSubtotal - (priorTotalTerbayar||0));
  const status = (priorTotalTerbayar||0) >= newSubtotal ? 'Paid' : 'Unpaid';
  return { newTotals, newSubtotal, newGrand, sisa, status };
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

console.log('Invoice — rekalkulasi total saat Simpan Revisi\n');

test('qty dinaikkan via revisi → total ikut naik (bukan tetap pakai total lama)', () => {
  const priceMap = { shift1: 17500 };
  const orders = [{ id:'o1', shift1: 100 }]; // direvisi dari 80 jadi 100
  const r = recalcRevision(orders, priceMap, {}, 0);
  assert.strictEqual(r.newTotals.shift1, 100);
  assert.strictEqual(r.newSubtotal, 100 * 17500);
});

test('qty diturunkan via revisi → total ikut turun', () => {
  const priceMap = { breakfast: 20000 };
  const orders = [{ id:'o1', breakfast: 5 }]; // direvisi dari 10 jadi 5
  const r = recalcRevision(orders, priceMap, {}, 0);
  assert.strictEqual(r.newSubtotal, 5 * 20000);
});

test('sudah ada pembayaran parsial sebelum revisi → sisa dihitung dari TOTAL BARU, bukan total lama', () => {
  const priceMap = { shift1: 17500 };
  const orders = [{ id:'o1', shift1: 100 }];
  const priorTotalTerbayar = 1000000; // dibayar sebagian sebelum direvisi
  const r = recalcRevision(orders, priceMap, {}, priorTotalTerbayar);
  const expectedSubtotal = 100 * 17500; // 1.750.000
  assert.strictEqual(r.newSubtotal, expectedSubtotal);
  assert.strictEqual(r.sisa, expectedSubtotal - priorTotalTerbayar);
  assert.strictEqual(r.status, 'Unpaid');
});

test('revisi membuat total baru <= yang sudah terbayar → status ikut jadi Paid, sisa 0', () => {
  const priceMap = { breakfast: 10000 };
  const orders = [{ id:'o1', breakfast: 5 }]; // direvisi turun jadi kecil
  const priorTotalTerbayar = 500000; // sudah dibayar lebih dari cukup
  const r = recalcRevision(orders, priceMap, {}, priorTotalTerbayar);
  assert.strictEqual(r.newSubtotal, 50000);
  assert.strictEqual(r.sisa, 0);
  assert.strictEqual(r.status, 'Paid');
});

test('pb1 (10%) dan pph23 (2%) customer ikut dihitung ulang dari total baru', () => {
  const priceMap = { shift1: 100000 };
  const orders = [{ id:'o1', shift1: 10 }]; // subtotal = 1.000.000
  const r = recalcRevision(orders, priceMap, { pb1:true, pph23:true }, 0);
  assert.strictEqual(r.newSubtotal, 1000000);
  assert.strictEqual(r.newGrand, 1000000 + 100000 - 20000); // + pb1 10% - pph23 2%
});

test('totals breakdown per kategori harus match qty order yang sudah direvisi (multi-kategori)', () => {
  const priceMap = { breakfast: 20000, shift1: 17500, snack1: 5000 };
  const orders = [
    { id:'o1', breakfast: 3, shift1: 50, snack1: 10 },
    { id:'o2', breakfast: 2, shift1: 30, snack1: 0 },
  ];
  const r = recalcRevision(orders, priceMap, {}, 0);
  assert.strictEqual(r.newTotals.breakfast, 5);
  assert.strictEqual(r.newTotals.shift1, 80);
  assert.strictEqual(r.newTotals.snack1, 10);
  const expected = 5*20000 + 80*17500 + 10*5000;
  assert.strictEqual(r.newSubtotal, expected);
});

console.log(`\n${passed} test lulus.`);
