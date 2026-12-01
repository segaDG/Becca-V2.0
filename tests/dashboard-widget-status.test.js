/* ============================================================
   BECCA V2.0 — Automated test: field konvensi widget Dashboard
   ============================================================
   Duplikasi murni (logika saja) dari _renderData() di
   js/modules/dashboard.js. Kalau formula/field di source berubah,
   update juga fungsi ini.

   Bug yang diperbaiki:
   1. "Barang Aktif" / "Nilai Inventory" cek p.status (field yang
      TIDAK PERNAH ADA di produk inventory — field aslinya adalah
      boolean `aktif`, default true). Akibatnya kedua widget itu
      SELALU 0 / Rp0 berapa pun banyak barang aktif yang sebenarnya ada.
   2. "Invoice Belum Lunas" cek status === 'LUNAS', padahal invoice.js
      pakai 'Paid'/'Unpaid' (beda dari AP yang memang pakai 'LUNAS'/
      'BELUM'). Akibatnya filter tidak pernah match apa pun, jadi
      widget menjumlahkan SEMUA invoice (termasuk yang sudah lunas),
      bukan hanya yang belum terbayar.

   Jalankan: node tests/dashboard-widget-status.test.js
   ============================================================ */

const assert = require('assert');

// Persis logika _renderData() setelah fix
function activeInventory(invItems) {
  return invItems.filter(p => p.aktif !== false);
}
function inventoryValue(activeList) {
  return activeList.reduce((s,p)=>s+(+(p.balance||p._stok)||0)*(+(p._weightedAvgPrice||p.hargaSatuan)||0),0);
}
function invoiceBelumLunas(invoices) {
  return invoices.filter(i=>i.status!=='Paid').reduce((s,i)=>s+(+i.total||0),0);
}
function apBelumLunas(apList) {
  return apList.filter(a=>a.status!=='LUNAS').reduce((s,a)=>s+(+a.total||0),0);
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

console.log('Dashboard — konvensi field status per modul (inventory/invoice/AP)\n');

test('inventory: item TANPA field aktif sama sekali (data lama) dianggap AKTIF by default', () => {
  const items = [{ id:'legacy', _stok:10, hargaSatuan:1000 }]; // tidak punya field aktif
  assert.strictEqual(activeInventory(items).length, 1);
});

test('inventory: aktif:false harus DIKECUALIKAN dari "Barang Aktif" dan "Nilai Inventory"', () => {
  const items = [
    { id:'a', aktif:true,  _stok:50,  hargaSatuan:10000, _weightedAvgPrice:12000 },
    { id:'b', aktif:false, _stok:999, hargaSatuan:5000 },
  ];
  const active = activeInventory(items);
  assert.strictEqual(active.length, 1, 'harus hanya 1 item aktif, bukan 2');
  assert.strictEqual(inventoryValue(active), 50*12000, 'nilai inventory tidak boleh ikut hitung item nonaktif');
});

test('inventory: nilai pakai _weightedAvgPrice dulu (match formula Nilai Stok di inventory.js), bukan hargaSatuan', () => {
  const items = [{ id:'a', aktif:true, _stok:10, hargaSatuan:1000, _weightedAvgPrice:1500 }];
  assert.strictEqual(inventoryValue(items), 10*1500);
});

test('invoice: status "Paid" harus DIKECUALIKAN dari Invoice Belum Lunas', () => {
  const invoices = [
    { status:'Paid',   total: 1000000 },
    { status:'Unpaid', total: 2000000 },
  ];
  assert.strictEqual(invoiceBelumLunas(invoices), 2000000, 'harus hanya sum Unpaid, bukan keduanya');
});

test('invoice: cek status literal "LUNAS" (bug lama) tidak pernah match — regression guard', () => {
  // Kalau ada yang tidak sengaja balik lagi ke 'LUNAS', semua invoice akan
  // ikut terhitung "belum lunas" termasuk yang Paid — test ini memastikan
  // filter yang BENAR ('Paid') memang mengecualikan invoice yang sudah lunas.
  const invoices = [{ status:'Paid', total: 999999 }];
  assert.strictEqual(invoiceBelumLunas(invoices), 0, 'invoice Paid tidak boleh masuk hitungan belum lunas');
});

test('AP: tetap pakai status "LUNAS"/"BELUM" (beda dari invoice) — tidak boleh ikut diubah ke Paid/Unpaid', () => {
  const ap = [
    { status:'LUNAS', total: 500000 },
    { status:'BELUM', total: 300000 },
  ];
  assert.strictEqual(apBelumLunas(ap), 300000);
});

console.log(`\n${passed} test lulus.`);
