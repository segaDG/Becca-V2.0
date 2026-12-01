/* ============================================================
   BECCA V2.0 — Automated test: cascade rename customer ke order pending
   ============================================================
   Duplikasi murni (logika saja) dari blok cascade-rename di
   js/modules/customer.js:_submit(). Kalau logika di source berubah,
   update juga fungsi ini.

   Bug yang diperbaiki: mengganti nama perusahaan di Customer tidak
   pernah merambat ke order yang belum di-invoice. invoice.js mencari
   harga per customer dengan exact-name match (_custHarga) — begitu
   nama lama hilang dari _data, order lama itu akan tetap bisa
   dipilih untuk di-invoice (nama lama masih ada di data order), tapi
   lookup harganya gagal diam-diam dan menghasilkan invoice Rp0 di
   semua kategori tanpa peringatan.

   Jalankan: node tests/customer-rename-cascade.test.js
   ============================================================ */

const assert = require('assert');

// Persis logika cascade di _submit() setelah fix
function cascadeRename(orders, oldNama, newNama) {
  if (!oldNama || oldNama === newNama) return { affected: [] };
  const affected = orders.filter(o => o.namaPerusahaan === oldNama && !o.invoiced);
  affected.forEach(o => { o.namaPerusahaan = newNama; });
  return { affected };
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

console.log('Customer — cascade rename ke order pending (bukan yang sudah di-invoice)\n');

test('order yang BELUM di-invoice ikut berganti nama', () => {
  const orders = [{ id:'o1', namaPerusahaan:'PT OLD', invoiced:false }];
  const { affected } = cascadeRename(orders, 'PT OLD', 'PT NEW');
  assert.strictEqual(affected.length, 1);
  assert.strictEqual(orders[0].namaPerusahaan, 'PT NEW');
});

test('order yang SUDAH di-invoice TIDAK ikut berganti nama (catatan historis)', () => {
  const orders = [{ id:'o1', namaPerusahaan:'PT OLD', invoiced:true }];
  const { affected } = cascadeRename(orders, 'PT OLD', 'PT NEW');
  assert.strictEqual(affected.length, 0);
  assert.strictEqual(orders[0].namaPerusahaan, 'PT OLD', 'order yang sudah di-invoice harus tetap pakai nama lama');
});

test('order milik customer LAIN (nama berbeda) tidak ikut tersentuh', () => {
  const orders = [
    { id:'o1', namaPerusahaan:'PT OLD', invoiced:false },
    { id:'o2', namaPerusahaan:'PT LAIN', invoiced:false },
  ];
  cascadeRename(orders, 'PT OLD', 'PT NEW');
  assert.strictEqual(orders[1].namaPerusahaan, 'PT LAIN');
});

test('nama tidak berubah (edit customer lain, nama sama) → tidak ada yang disentuh', () => {
  const orders = [{ id:'o1', namaPerusahaan:'PT SAMA', invoiced:false }];
  const { affected } = cascadeRename(orders, 'PT SAMA', 'PT SAMA');
  assert.strictEqual(affected.length, 0);
});

console.log(`\n${passed} test lulus.`);
