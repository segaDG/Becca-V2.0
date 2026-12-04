/* ============================================================
   BECCA V2.0 — Automated test: customerId → invoice number collision
   ============================================================
   User minta cek fungsi ID customer dari input sampai pembentukan
   invoice. Ditemukan: customer baru yang ditambah lewat form
   Tambah Customer (_submit()) TIDAK PERNAH dapat customerId otomatis
   — field itu cuma ke-isi via _ID_MAP (hardcoded utk ~40 customer
   lama) atau lewat fitur edit-ID manual terpisah (opsional).

   Akibatnya di invoice.js _genInvNo(): customerId kosong fallback ke
   cid "000". Simulasi nyata (lihat catatan sesi): dua customer BEDA
   yang keduanya belum punya ID, bikin invoice periode yang SAMA →
   customer kedua dapat nomor invoice PERSIS SAMA + "R", seolah
   invoice-nya REVISI dari invoice customer pertama — padahal dua
   perusahaan yang sama sekali tidak terkait.

   Fix (2 bagian):
   1. customer.js: _submit() sekarang auto-assign customerId (via
      _nextCustomerId(): max ID numerik existing + 1) utk customer
      BARU yang bukan bagian — jadi tidak ada lagi yang kosong by
      default dari langkah input-nya.
   2. invoice.js: _genInvNo()'s cek "sudah ada invoice dgn nomor ini"
      sekarang WAJIB verifikasi itu invoice CUSTOMER YANG SAMA (via
      customerId match, atau fallback exact-name match kalau
      customerId kosong) — bukan cuma cocok prefix nomor doang. Ini
      jaga-jaga tambahan utk data lama yg masih kosong ID-nya.

   Jalankan: node tests/customer-id-invoice-collision.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const customerSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'customer.js'), 'utf8');
const invoiceSrc  = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'invoice.js'), 'utf8');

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

console.log('Customer ID → Invoice — audit collision & fix\n');

test('customer.js: _nextCustomerId() ada, hitung max ID numerik existing + 1', () => {
  assert.strictEqual(/function _nextCustomerId\(\) \{/.test(customerSrc), true, '_nextCustomerId tidak ditemukan');
  assert.strictEqual(/const max = nums\.length \? Math\.max\(\.\.\.nums\) : 0;\s*\n\s*return String\(max \+ 1\);/.test(customerSrc), true,
    '_nextCustomerId belum pakai pola max+1');
});

test('customer.js: _submit() auto-assign customerId utk customer BARU (bukan bagian)', () => {
  assert.strictEqual(/if \(!id && !obj\.parentId\) obj\.customerId = _nextCustomerId\(\);/.test(customerSrc), true,
    '_submit() belum auto-assign customerId utk customer baru');
});

test('customer.js: auto-assign TIDAK menyentuh bagian (parentId set) — bagian tetap pakai _nextBagianId', () => {
  // Pastikan guard-nya exclude parentId, dan _nextBagianId tetap ada/tidak terganggu
  assert.strictEqual(/function _nextBagianId\(parent\) \{/.test(customerSrc), true, '_nextBagianId semestinya tidak disentuh');
  assert.strictEqual(/!id && !obj\.parentId/.test(customerSrc), true, 'guard auto-assign belum exclude bagian (parentId)');
});

test('invoice.js: _genInvNo() collision-check verifikasi customer SAMA (bukan cuma prefix nomor)', () => {
  const fnMatch = invoiceSrc.match(/function _genInvNo\(custName, dari, sampai\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, '_genInvNo tidak ditemukan');
  const body = fnMatch[0];
  assert.strictEqual(/if \(cidNum > 0\) return String\(i\.customerId\|\|''\) === cidRaw;/.test(body), true,
    'collision-check belum verifikasi customerId match saat cidNum>0');
  assert.strictEqual(/return i\.customer === custName;/.test(body), true,
    'collision-check belum fallback ke exact-name match saat customerId kosong (cidNum===0)');
});

test('SIMULASI: dua customer BEDA dgn customerId unik (hasil fix input) TIDAK collide nomor invoice', () => {
  function genInvNo(custName, dari, sampai, custs, invoices) {
    const cust = custs.find(c => c.nama === custName);
    const cidRaw = cust && cust.customerId ? String(cust.customerId) : '0';
    const cidNum = parseInt(cidRaw.replace(/[^0-9]/g,'')) || 0;
    const cid = String(cidNum).padStart(3, '0');
    const d1 = new Date(dari), d2 = new Date(sampai);
    const dd = String(d1.getDate()).padStart(2,'0'), ss = String(d2.getDate()).padStart(2,'0');
    const yy = String(d1.getFullYear()).slice(-2), bb = String(d1.getMonth()+1).padStart(2,'0');
    const base = cid+dd+ss+yy+bb;
    const existing = invoices.filter(i => {
      if (!i.invoiceNum || !(i.invoiceNum === base || i.invoiceNum.startsWith(base))) return false;
      if (cidNum > 0) return String(i.customerId||'') === cidRaw;
      return i.customer === custName;
    });
    return existing.length === 0 ? base : base + 'R'.repeat(existing.length);
  }
  const custs = [{ nama:'PT. Customer Baru A', customerId:'72' }, { nama:'PT. Customer Baru B', customerId:'73' }];
  let invoices = [];
  const noA = genInvNo('PT. Customer Baru A', '2026-03-01', '2026-03-15', custs, invoices);
  invoices.push({ invoiceNum: noA, customer:'PT. Customer Baru A', customerId:'72' });
  const noB = genInvNo('PT. Customer Baru B', '2026-03-01', '2026-03-15', custs, invoices);
  assert.notStrictEqual(noA, noB, 'nomor invoice dua customer berbeda semestinya TIDAK sama');
  assert.strictEqual(noB.endsWith('R'), false, 'invoice customer B salah dianggap revisi invoice customer A');
});

test('SIMULASI: customer YANG SAMA bikin invoice 2x periode sama TETAP kena nomor revisi "R" (regresi guard)', () => {
  function genInvNo(custName, dari, sampai, custs, invoices) {
    const cust = custs.find(c => c.nama === custName);
    const cidRaw = cust && cust.customerId ? String(cust.customerId) : '0';
    const cidNum = parseInt(cidRaw.replace(/[^0-9]/g,'')) || 0;
    const cid = String(cidNum).padStart(3, '0');
    const d1 = new Date(dari), d2 = new Date(sampai);
    const dd = String(d1.getDate()).padStart(2,'0'), ss = String(d2.getDate()).padStart(2,'0');
    const yy = String(d1.getFullYear()).slice(-2), bb = String(d1.getMonth()+1).padStart(2,'0');
    const base = cid+dd+ss+yy+bb;
    const existing = invoices.filter(i => {
      if (!i.invoiceNum || !(i.invoiceNum === base || i.invoiceNum.startsWith(base))) return false;
      if (cidNum > 0) return String(i.customerId||'') === cidRaw;
      return i.customer === custName;
    });
    return existing.length === 0 ? base : base + 'R'.repeat(existing.length);
  }
  const custs = [{ nama:'PT. Customer Baru A', customerId:'72' }];
  let invoices = [];
  const r1 = genInvNo('PT. Customer Baru A', '2026-03-01', '2026-03-15', custs, invoices);
  invoices.push({ invoiceNum: r1, customer:'PT. Customer Baru A', customerId:'72' });
  const r2 = genInvNo('PT. Customer Baru A', '2026-03-01', '2026-03-15', custs, invoices);
  assert.strictEqual(r2, r1 + 'R', 'invoice customer yang sama di periode sama semestinya tetap dapat suffix revisi R');
});

console.log(`\n${passed} test lulus.`);
