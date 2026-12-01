/* ============================================================
   BECCA V2.0 — Automated test: dedup display customer duplikat
   ============================================================
   Duplikasi murni (logika saja) dari blok "De-duplicate: DISPLAY
   only" di js/modules/customer.js:init(). Kalau logika di source
   berubah, update juga fungsi ini.

   Bug yang diperbaiki: versi lama pakai .filter() langsung dan
   mencoba "menukar" mana yang disimpan di _seen ketika duplikat
   belakangan punya customerId tapi yang pertama tidak — tapi
   filter() sudah memutuskan true/false untuk item SEBELUMNYA dan
   tidak bisa dibatalkan, jadi kedua baris tetap tampil (gagal
   dedup) tepat di skenario itu.

   Jalankan: node tests/customer-dedup.test.js
   ============================================================ */

const assert = require('assert');

// Persis logika setelah fix
function dedupCustomers(data) {
  const _seen = {};
  const _dupToRemove = new Set();
  data.forEach(c => {
    if (c.parentId) return;
    const key = (c.nama.trim() + '||' + (c.namaShort||'')).toLowerCase();
    const existing = _seen[key];
    if (!existing) { _seen[key] = c; return; }
    if (!existing.customerId && c.customerId) { _dupToRemove.add(existing.id); _seen[key] = c; }
    else { _dupToRemove.add(c.id); }
  });
  return data.filter(c => !_dupToRemove.has(c.id));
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

console.log('Customer — dedup display (nama+namaShort duplikat)\n');

test('duplikat PERTAMA tanpa customerId, KEDUA punya customerId — hasil akhir harus 1 baris saja (bug lama: tampil 2)', () => {
  const data = [
    { id:'a', nama:'PT Sama', namaShort:'', customerId:'' },
    { id:'b', nama:'PT Sama', namaShort:'', customerId:'5' },
  ];
  const out = dedupCustomers(data);
  assert.strictEqual(out.length, 1, 'harus hanya 1 baris tersisa, bug lama menyisakan 2');
  assert.strictEqual(out[0].id, 'b', 'yang disimpan harus yang PUNYA customerId');
});

test('duplikat PERTAMA sudah punya customerId, KEDUA tidak — tetap 1 baris, simpan yang pertama', () => {
  const data = [
    { id:'a', nama:'PT Sama', namaShort:'', customerId:'5' },
    { id:'b', nama:'PT Sama', namaShort:'', customerId:'' },
  ];
  const out = dedupCustomers(data);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].id, 'a');
});

test('tiga baris sama persis, cuma SATU yang punya customerId di tengah — hasil 1 baris, yang punya id', () => {
  const data = [
    { id:'a', nama:'PT Sama', namaShort:'', customerId:'' },
    { id:'b', nama:'PT Sama', namaShort:'', customerId:'9' },
    { id:'c', nama:'PT Sama', namaShort:'', customerId:'' },
  ];
  const out = dedupCustomers(data);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].id, 'b');
});

test('customer dengan parentId (bagian) tidak ikut dedup di sini — sudah ditangani blok lain', () => {
  const data = [
    { id:'a', nama:'PT Sama', namaShort:'', customerId:'', parentId:'p1' },
    { id:'b', nama:'PT Sama', namaShort:'', customerId:'5', parentId:'p1' },
  ];
  const out = dedupCustomers(data);
  assert.strictEqual(out.length, 2, 'bagian (punya parentId) tidak boleh ikut dibuang di sini');
});

test('tidak ada duplikat sama sekali — semua tetap tersisa', () => {
  const data = [
    { id:'a', nama:'PT A', namaShort:'' },
    { id:'b', nama:'PT B', namaShort:'' },
  ];
  assert.strictEqual(dedupCustomers(data).length, 2);
});

console.log(`\n${passed} test lulus.`);
