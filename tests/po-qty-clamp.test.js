/* ============================================================
   BECCA V2.0 — Automated test: PO Belanja Pasar qty-clamp formula
   ============================================================
   Logika di sini adalah duplikasi murni (angka saja, tanpa DOM)
   dari js/modules/po-belanja-pasar.js:_onCikopoChange / _onSupplierChange.
   Kalau formula di source berubah, update juga dua fungsi di bawah
   supaya test ini tetap mewakili perilaku nyata.

   Jalankan: node tests/po-qty-clamp.test.js
   Tidak butuh browser/Supabase — murni logika kalkulasi.
   ============================================================ */

const assert = require('assert');

function onCikopoChange(item, val) {
  const supplier = item.qtySupplier || 0;
  const qtyCikopo = Math.min(Math.max(val, 0), Math.max(0, item.totalQty - supplier));
  const qtyKarawang = Math.round((item.totalQty - qtyCikopo - supplier) * 100) / 100;
  return { ...item, qtyCikopo, qtyKarawang };
}

function onSupplierChange(item, val) {
  const cikopo = item.qtyCikopo || 0;
  const qtySupplier = Math.min(Math.max(val, 0), Math.max(0, item.totalQty - cikopo));
  const qtyKarawang = Math.round((item.totalQty - cikopo - qtySupplier) * 100) / 100;
  return { ...item, qtySupplier, qtyKarawang };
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

console.log('PO Belanja Pasar — qty-clamp formula\n');

test('split normal: totalQty 100, cikopo 30 -> karawang 70', () => {
  const r = onCikopoChange({ totalQty: 100, qtySupplier: 0 }, 30);
  assert.strictEqual(r.qtyCikopo, 30);
  assert.strictEqual(r.qtyKarawang, 70);
});

test('cikopo + supplier sudah terisi, lalu ubah cikopo: karawang = total - cikopo - supplier', () => {
  const r = onCikopoChange({ totalQty: 100, qtySupplier: 40 }, 20);
  assert.strictEqual(r.qtyCikopo, 20);
  assert.strictEqual(r.qtyKarawang, 40); // 100 - 20 - 40
});

test('input cikopo melebihi sisa (totalQty - supplier): diklamp ke sisa maksimum', () => {
  // totalQty 100, supplier sudah 40 -> sisa utk cikopo cuma 60, user ketik 90
  const r = onCikopoChange({ totalQty: 100, qtySupplier: 40 }, 90);
  assert.strictEqual(r.qtyCikopo, 60); // bukan 90 — ini bug yang pernah terjadi di CLAUDE.md gotchas
  assert.strictEqual(r.qtyKarawang, 0);
});

test('input cikopo negatif: diklamp ke 0', () => {
  const r = onCikopoChange({ totalQty: 100, qtySupplier: 0 }, -15);
  assert.strictEqual(r.qtyCikopo, 0);
  assert.strictEqual(r.qtyKarawang, 100);
});

test('supplier + cikopo simetris dengan cikopo + supplier', () => {
  const r = onSupplierChange({ totalQty: 100, qtyCikopo: 30 }, 50);
  assert.strictEqual(r.qtySupplier, 50);
  assert.strictEqual(r.qtyKarawang, 20); // 100 - 30 - 50
});

test('input supplier melebihi sisa: diklamp', () => {
  const r = onSupplierChange({ totalQty: 100, qtyCikopo: 70 }, 50);
  assert.strictEqual(r.qtySupplier, 30); // sisa cuma 100-70=30
  assert.strictEqual(r.qtyKarawang, 0);
});

test('totalQty berupa desimal: pembulatan 2 angka di belakang koma', () => {
  const r = onCikopoChange({ totalQty: 10.333, qtySupplier: 0 }, 3.111);
  assert.strictEqual(r.qtyKarawang, 7.22); // round((10.333-3.111-0)*100)/100
});

console.log(`\n${passed} test lulus.`);
