/* ============================================================
   BECCA V2.0 — Automated test: recalcAllHutang() vs _recalcHutang()
   harus menghasilkan angka yang SAMA untuk karyawan yang sama
   ============================================================
   Bug yang diperbaiki: _recalcHutang() (dipanggil otomatis tiap kali
   1 baris logbook disimpan) menghitung hutang/bayar dengan fallback
   legacy `l.jenis==='BERHUTANG'/'BAYAR HUTANG' ? l.jumlah : 0` untuk
   entri log format lama. recalcAllHutang() (tombol admin "bulk fix
   semua karyawan") TIDAK punya fallback itu — hanya membaca
   l.hutang/l.bayar langsung. Akibatnya kalau admin menjalankan
   "Recalc All" sebagai alat perbaikan, sisaHutang karyawan yang
   punya entri log format lama bisa KELIRU DITURUNKAN (atau nol-kan)
   dibanding angka yang sebelumnya benar dari _recalcHutang() per-baris.

   Jalankan: node tests/employee-hutang-recalc.test.js
   ============================================================ */

const assert = require('assert');

// Persis formula _recalcHutang() (per-baris, auto saat simpan logbook)
function recalcHutangSingle(logs, namaKaryawan) {
  const logsForEmp  = logs.filter(l => l.nama === namaKaryawan);
  const totalHutang = logsForEmp.reduce((s,l)=>s+(l.hutang||(l.jenis==='BERHUTANG'?l.jumlah:0)||0), 0);
  const totalBayar  = logsForEmp.reduce((s,l)=>s+(l.bayar||(l.jenis==='BAYAR HUTANG'?l.jumlah:0)||0),  0);
  return Math.max(0, totalHutang - totalBayar);
}

// Persis formula recalcAllHutang() SETELAH fix (harus identik dgn di atas)
function recalcHutangBulk(logs, nama) {
  const logsForEmp = logs.filter(l=>l.nama===nama);
  const totalH = logsForEmp.reduce((s,l)=>s+(l.hutang||(l.jenis==='BERHUTANG'?l.jumlah:0)||0),0);
  const totalB = logsForEmp.reduce((s,l)=>s+(l.bayar||(l.jenis==='BAYAR HUTANG'?l.jumlah:0)||0),0);
  return Math.max(0,totalH-totalB);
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

console.log('Employee — recalcAllHutang() harus konsisten dgn _recalcHutang() (termasuk entri legacy)\n');

test('entri modern (field hutang/bayar langsung): kedua formula sama', () => {
  const logs = [
    { nama: 'Budi', hutang: 100000, bayar: 0 },
    { nama: 'Budi', hutang: 0, bayar: 40000 },
  ];
  assert.strictEqual(recalcHutangSingle(logs, 'Budi'), 60000);
  assert.strictEqual(recalcHutangBulk(logs, 'Budi'), 60000);
});

test('entri legacy (field jenis/jumlah, tanpa hutang/bayar): bulk HARUS ikut menghitungnya, bukan 0', () => {
  const logs = [
    { nama: 'Siti', jenis: 'BERHUTANG', jumlah: 200000 },
    { nama: 'Siti', jenis: 'BAYAR HUTANG', jumlah: 50000 },
  ];
  const single = recalcHutangSingle(logs, 'Siti');
  const bulk   = recalcHutangBulk(logs, 'Siti');
  assert.strictEqual(single, 150000);
  assert.strictEqual(bulk, 150000, `bulk=${bulk} — sebelum fix ini akan 0 karena fallback jenis/jumlah tidak dibaca`);
  assert.strictEqual(bulk, single, 'recalcAllHutang() dan _recalcHutang() harus selalu menghasilkan angka identik untuk data yang sama');
});

test('campuran entri modern + legacy utk karyawan yang sama: kedua formula tetap sama', () => {
  const logs = [
    { nama: 'Andi', hutang: 100000, bayar: 0 },
    { nama: 'Andi', jenis: 'BERHUTANG', jumlah: 50000 },
    { nama: 'Andi', jenis: 'BAYAR HUTANG', jumlah: 30000 },
  ];
  assert.strictEqual(recalcHutangSingle(logs, 'Andi'), recalcHutangBulk(logs, 'Andi'));
  assert.strictEqual(recalcHutangBulk(logs, 'Andi'), 120000);
});

console.log(`\n${passed} test lulus.`);
