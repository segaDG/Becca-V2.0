/* ============================================================
   BECCA V2.0 — Automated test: referensi pajak per-customer
   ============================================================
   Duplikasi murni (logika saja) dari _taxRefFor() + seed loop di
   js/modules/customer.js:init(), dan dari _bulkUpdateTax(). Kalau
   logika di source berubah, update juga fungsi ini.

   Bug yang diperbaiki: init() dulu punya migrasi kedua yang TANPA
   PANDANG BULU men-set pb1=true & pph23=true untuk SEMUA customer,
   dijalankan sekali per BROWSER (localStorage flag) — menimpa
   referensi per-customer yang justru sudah benar di migrasi
   pertama. Karena flag-nya device-local, bug ini bisa nyala ulang
   di device baru kapan pun dan menimpa ulang data yang sudah
   dibenarkan manual. Migrasi blanket itu sekarang dihapus; setiap
   customer tetap bisa punya ketentuan pajak sendiri-sendiri.

   Jalankan: node tests/customer-tax-reference.test.js
   ============================================================ */

const assert = require('assert');

const TAX_BY_NAME = {
  'SODEXO INDONESIA': { pb1:true, pph23:false },
  'PT. DIC':           { pb1:false, pph23:false },
};
const TAX_BY_ID = {
  '51': { pb1:true, pph23:false },
  '68': { pb1:false, pph23:false },
};
function taxRefFor(c) { return TAX_BY_NAME[c.nama] || TAX_BY_ID[String(c.customerId||'')] || null; }

// Persis logika seed di init() setelah fix — HANYA isi kalau belum pernah diisi
function seedTax(data) {
  data.forEach(c => {
    const needPb1   = c.pb1   === undefined || c.pb1   === null;
    const needPph23 = c.pph23 === undefined || c.pph23 === null;
    if (needPb1 || needPph23) {
      const tax = taxRefFor(c);
      if (tax) {
        if (needPb1)   c.pb1   = tax.pb1;
        if (needPph23) c.pph23 = tax.pph23;
      }
    }
  });
  return data;
}

// Persis logika _bulkUpdateTax() setelah fix — HANYA customer yang ada di referensi
function restoreTaxFromReference(data) {
  const known = data.filter(c => taxRefFor(c));
  known.forEach(c => { const tax = taxRefFor(c); c.pb1 = tax.pb1; c.pph23 = tax.pph23; });
  return known;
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

console.log('Customer — referensi pajak per-customer (tidak boleh blanket true/true)\n');

test('customer baru/belum diisi, ADA di referensi → di-seed sesuai referensi, bukan true/true', () => {
  const data = [{ id:'c1', nama:'SODEXO INDONESIA', customerId:'51' }];
  seedTax(data);
  assert.strictEqual(data[0].pb1, true);
  assert.strictEqual(data[0].pph23, false, 'SODEXO harus pph23:false — ini yang dulu ketimpa jadi true oleh migrasi blanket');
});

test('customer belum diisi, TIDAK ADA di referensi → tetap unset, tidak dipaksa true', () => {
  const data = [{ id:'c2', nama:'PT Tidak Dikenal' }];
  seedTax(data);
  assert.strictEqual(data[0].pb1, undefined);
  assert.strictEqual(data[0].pph23, undefined);
});

test('customer SUDAH diisi manual (beda dari referensi) → seed TIDAK menimpa', () => {
  const data = [{ id:'c3', nama:'PT. DIC', customerId:'68', pb1:true, pph23:true }];
  seedTax(data);
  assert.strictEqual(data[0].pb1, true, 'nilai manual harus tetap, walau referensi bilang false');
  assert.strictEqual(data[0].pph23, true);
});

test('tombol "Restore Pajak ke Referensi" hanya menyentuh customer yang ADA di referensi', () => {
  const data = [
    { id:'a', nama:'PT. DIC', customerId:'68', pb1:true, pph23:true }, // ada di referensi, akan dikoreksi
    { id:'b', nama:'PT Lain', pb1:true, pph23:true },                  // tidak ada di referensi, harus tidak disentuh
  ];
  const touched = restoreTaxFromReference(data);
  assert.strictEqual(touched.length, 1);
  assert.strictEqual(touched[0].id, 'a');
  assert.strictEqual(data[0].pb1, false, 'PT. DIC harus dikoreksi balik ke referensi (false/false)');
  assert.strictEqual(data[1].pb1, true, 'customer tanpa referensi tidak boleh disentuh oleh tombol restore');
});

console.log(`\n${passed} test lulus.`);
