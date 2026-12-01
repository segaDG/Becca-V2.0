/* ============================================================
   BECCA V2.0 — Automated test: konsistensi Pb1/PPh23 breakdown
   ============================================================
   Duplikasi murni (logika saja) dari _taxBreakdown() di
   js/modules/invoice.js. Kalau formula di source berubah, update
   juga fungsi ini supaya test tetap mewakili perilaku nyata.

   Bug yang diperbaiki: _sendEmail()/_sendWA() sebelumnya SELALU
   menerapkan Pb1 10% + PPh23 2% secara hardcoded, tidak peduli
   apakah customer itu memang di-flag pb1/pph23 di master data atau
   tidak — sementara halaman cetak invoice (_openInvPrintWin) SELALU
   cek flag customer dulu. Akibatnya total yang dikirim via Email/WA
   bisa berbeda dari total di invoice resmi yang dicetak, untuk
   customer yang tidak punya kedua flag itu persis sama.

   Jalankan: node tests/invoice-tax-breakdown.test.js
   ============================================================ */

const assert = require('assert');

// Persis formula _taxBreakdown() di invoice.js
function taxBreakdown(inv, custsList) {
  const subtotal = inv.total || 0;
  const custData = custsList.find(x => x.nama === inv.customer)
                 || custsList.find(x => x.customerId && String(x.customerId) === String(inv.customerId||''))
                 || null;
  const hasPb1   = !!custData?.pb1;
  const hasPph23 = !!custData?.pph23;
  const pb1   = hasPb1   ? Math.round(subtotal * 0.10) : 0;
  const pph   = hasPph23 ? Math.round(subtotal * 0.02) : 0;
  const grand = subtotal + pb1 - pph;
  return { subtotal, hasPb1, hasPph23, pb1, pph, grand };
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

console.log('Invoice — konsistensi Pb1/PPh23 breakdown (print vs email vs WA)\n');

test('customer TANPA flag pb1/pph23 → grand total = subtotal persis (tidak boleh dipotong/ditambah apa pun)', () => {
  const inv = { customer: 'PT TANPA PAJAK', total: 1000000 };
  const custs = [{ nama: 'PT TANPA PAJAK' }]; // tidak ada pb1/pph23
  const r = taxBreakdown(inv, custs);
  assert.strictEqual(r.hasPb1, false);
  assert.strictEqual(r.hasPph23, false);
  assert.strictEqual(r.grand, 1000000, 'grand harus sama dengan subtotal — ini yang dulu SALAH di email/WA (selalu +10%-2%)');
});

test('customer dengan KEDUA flag → pb1 +10% dan pph23 -2% diterapkan', () => {
  const inv = { customer: 'PT FULL TAX', total: 1000000 };
  const custs = [{ nama: 'PT FULL TAX', pb1: true, pph23: true }];
  const r = taxBreakdown(inv, custs);
  assert.strictEqual(r.pb1, 100000);
  assert.strictEqual(r.pph, 20000);
  assert.strictEqual(r.grand, 1000000 + 100000 - 20000);
});

test('customer HANYA pb1 (tanpa pph23) → hanya pb1 yang muncul, pph harus 0', () => {
  const inv = { customer: 'PT PB1 ONLY', total: 1000000 };
  const custs = [{ nama: 'PT PB1 ONLY', pb1: true, pph23: false }];
  const r = taxBreakdown(inv, custs);
  assert.strictEqual(r.hasPb1, true);
  assert.strictEqual(r.hasPph23, false);
  assert.strictEqual(r.pph, 0);
  assert.strictEqual(r.grand, 1100000);
});

test('customer HANYA pph23 (tanpa pb1) → hanya pph yang muncul, pb1 harus 0', () => {
  const inv = { customer: 'PT PPH ONLY', total: 1000000 };
  const custs = [{ nama: 'PT PPH ONLY', pb1: false, pph23: true }];
  const r = taxBreakdown(inv, custs);
  assert.strictEqual(r.hasPb1, false);
  assert.strictEqual(r.pb1, 0);
  assert.strictEqual(r.grand, 980000);
});

test('fallback lookup via customerId kalau nama tidak match persis', () => {
  const inv = { customer: 'Nama Berubah di Invoice', customerId: '27', total: 500000 };
  const custs = [{ nama: 'PT Nama Baru', customerId: '27', pb1: true, pph23: true }];
  const r = taxBreakdown(inv, custs);
  assert.strictEqual(r.hasPb1, true);
  assert.strictEqual(r.hasPph23, true);
});

test('customer tidak ditemukan sama sekali → treated sebagai tanpa pajak, bukan crash', () => {
  const inv = { customer: 'Tidak Ada Di Master', total: 777000 };
  const r = taxBreakdown(inv, []);
  assert.strictEqual(r.grand, 777000);
});

console.log(`\n${passed} test lulus.`);
