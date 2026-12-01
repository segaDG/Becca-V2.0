/* ============================================================
   BECCA V2.0 — Automated test: tunjangan harus ikut dihitung di payroll
   ============================================================
   Duplikasi murni (logika saja) dari potongan generatePayroll() di
   js/modules/employee.js. Kalau formula di source berubah, update
   juga fungsi ini supaya test tetap mewakili perilaku nyata.

   Bug yang diperbaiki: generatePayroll() menghitung totalGaji HANYA
   dari emp.gajiPokok — field emp.tunjangan (yang menurut CLAUDE.md
   dan form edit karyawan sendiri wajib dijumlah: gaji = gajiPokok +
   tunjangan) tidak pernah ikut ditambahkan. Akibatnya setiap payroll
   yang di-generate untuk karyawan dengan tunjangan > 0 selalu
   underpay sebesar tunjangan-nya — bug finansial nyata, bukan kosmetik.
   _submitPayrollEdit() (recompute saat admin edit bonus/lembur/potongan)
   punya bug yang sama persis, diperbaiki dengan cara yang sama.

   Slip gaji (openSlipGaji/printSlipGaji) juga diperbaiki supaya baris
   "Tunjangan" muncul di breakdown Pendapatan, sejajar dengan Bonus/Lembur.

   Jalankan: node tests/payroll-tunjangan.test.js
   ============================================================ */

const assert = require('assert');

// Persis formula gajiPokok/tunjangan/totalGaji di generatePayroll()
function computePayrollTotal(emp, hariKerja, hariAlpha) {
  const gajiPokok   = emp.gajiPokok || emp.gaji || 0;
  const tunjangan   = emp.gajiPokok ? (emp.tunjangan || 0) : 0;
  const gajiPerHari = hariKerja > 0 ? Math.round(gajiPokok / hariKerja) : 0;
  const potAbsensi  = hariAlpha * gajiPerHari;
  const sisaHutang  = emp.sisaHutang || 0;
  const potHutang   = Math.min(sisaHutang, Math.floor(gajiPokok * 0.5));
  const totalGaji   = Math.max(0, gajiPokok + tunjangan - potAbsensi - potHutang);
  return { gajiPokok, tunjangan, potAbsensi, potHutang, totalGaji };
}

// Persis formula recompute di _submitPayrollEdit()
function recomputeAfterEdit(p) {
  return Math.max(0, (p.gajiPokok||0) + (p.tunjangan||0) - p.potonganAbsensi - p.potonganHutang + p.bonus + p.lembur);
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

console.log('Payroll — tunjangan wajib ikut dihitung (bug: dulu selalu underpay)\n');

test('karyawan baru (gajiPokok+tunjangan terpisah): totalGaji = gajiPokok + tunjangan, tanpa potongan', () => {
  const emp = { gajiPokok: 3000000, tunjangan: 500000, sisaHutang: 0 };
  const r = computePayrollTotal(emp, 26, 0);
  assert.strictEqual(r.tunjangan, 500000);
  assert.strictEqual(r.totalGaji, 3500000, `totalGaji=${r.totalGaji}, harus 3500000 (3jt + 500rb tunjangan)`);
});

test('karyawan legacy (hanya emp.gaji, tanpa gajiPokok terpisah): tunjangan TIDAK dihitung dobel', () => {
  // emp.gaji sudah termasuk tunjangan lama — gajiPokok fallback ke emp.gaji utuh
  const emp = { gaji: 3500000, sisaHutang: 0 }; // tidak ada emp.gajiPokok sama sekali
  const r = computePayrollTotal(emp, 26, 0);
  assert.strictEqual(r.gajiPokok, 3500000);
  assert.strictEqual(r.tunjangan, 0, 'tunjangan harus 0 di jalur legacy supaya tidak dihitung dobel');
  assert.strictEqual(r.totalGaji, 3500000);
});

test('tunjangan tetap ditambahkan meski ada potongan absensi + hutang', () => {
  const emp = { gajiPokok: 2600000, tunjangan: 400000, sisaHutang: 1000000 };
  const r = computePayrollTotal(emp, 26, 2); // 2 hari alpha
  const gajiPerHari = Math.round(2600000/26); // 100000
  const potAbsensi  = 2 * gajiPerHari; // 200000
  const potHutang   = Math.min(1000000, Math.floor(2600000*0.5)); // 1000000
  const expected    = Math.max(0, 2600000 + 400000 - potAbsensi - potHutang);
  assert.strictEqual(r.totalGaji, expected);
  assert.ok(r.totalGaji > 2600000 - potAbsensi - potHutang, 'tunjangan harus menaikkan totalGaji dibanding versi tanpa tunjangan (bug lama)');
});

test('karyawan tanpa tunjangan sama sekali: hasil identik dgn sebelum fix (tidak ada regresi)', () => {
  const emp = { gajiPokok: 3000000, tunjangan: 0, sisaHutang: 0 };
  const r = computePayrollTotal(emp, 26, 0);
  assert.strictEqual(r.totalGaji, 3000000);
});

test('_submitPayrollEdit recompute: tunjangan dari record payroll ikut ditambahkan', () => {
  const p = { gajiPokok: 3000000, tunjangan: 500000, potonganAbsensi: 0, potonganHutang: 0, bonus: 100000, lembur: 50000 };
  const total = recomputeAfterEdit(p);
  assert.strictEqual(total, 3000000 + 500000 + 100000 + 50000);
});

test('_submitPayrollEdit recompute: payroll lama tanpa field tunjangan (undefined) tidak crash, treated sebagai 0', () => {
  const p = { gajiPokok: 3000000, potonganAbsensi: 0, potonganHutang: 0, bonus: 0, lembur: 0 }; // tunjangan tidak ada
  const total = recomputeAfterEdit(p);
  assert.strictEqual(total, 3000000);
});

console.log(`\n${passed} test lulus.`);
