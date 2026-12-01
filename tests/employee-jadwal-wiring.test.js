/* ============================================================
   BECCA V2.0 — Automated test: tab "Jadwal Shift" harus reachable
   ============================================================
   Bug yang diperbaiki: seluruh fitur Jadwal Shift (renderJadwal,
   _cycleJadwal, _openJadwalModal, _jadwalFillAll, dkk — ~380 baris,
   fully implemented & exported) TIDAK PERNAH bisa diakses user sama
   sekali, karena:
     1. Tidak ada tombol tab ("Jadwal Shift") di init()'s HTML shell
        — hanya data/card/logbook/absensi/payroll/arsip yang punya
        tombol, padahal switchTab() sudah menangani case 'jadwal'.
     2. Tidak ada <div id="emp-tab-jadwal"> container — renderJadwal()
        akan early-return (document.getElementById(...) === null)
        meski berhasil dipanggil.
     3. _jadwal (state array) TIDAK PERNAH diisi dari DB.getEmpJadwal()
        di init() — selalu [] di awal, padahal DB.saveEmpJadwal()/
        DB.deleteEmpJadwal() sudah dipanggil dan BENAR-BENAR menyimpan
        ke tabel emp_jadwal. Data jadwal yang di-set akan "hilang"
        dari UI setiap reload walau sebenarnya tersimpan di server.

   Test ini regex-check source text (pola yang sama dgn *-xss-guard
   test lain di folder ini) supaya ketiga potongan wiring ini tidak
   bisa ke-regresi diam-diam di masa depan.

   Jalankan: node tests/employee-jadwal-wiring.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'employee.js'), 'utf8');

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

console.log('Employee — tab Jadwal Shift harus reachable (tombol + container + load DB)\n');

test('tombol tab "Jadwal" ada di init() dgn onclick switchTab(\'jadwal\')', () => {
  assert.ok(/id="emp-tab-btn-jadwal"[\s\S]{0,40}onclick="EmployeeModule\.switchTab\('jadwal'\)"/.test(src),
    'tombol tab jadwal tidak ditemukan di page shell');
});

test('container <div id="emp-tab-jadwal"> ada di init()', () => {
  assert.ok(/<div id="emp-tab-jadwal"\s+class="hidden">/.test(src),
    'container div emp-tab-jadwal tidak ditemukan — renderJadwal() akan early-return');
});

test('switchTab() tab-list sudah termasuk \'jadwal\' (toggle hidden/active)', () => {
  assert.ok(/\['data','card','logbook','absensi','payroll','jadwal','arsip'\]/.test(src));
});

test('switchTab() benar-benar memanggil renderJadwal() utk tab jadwal', () => {
  assert.ok(/if \(tab === 'jadwal'\)\s*renderJadwal\(\);/.test(src));
});

test('init() memuat _jadwal dari DB.getEmpJadwal() — bukan selalu []', () => {
  assert.ok(/DB\.getEmpJadwal\(\)\.catch\(\(\)=>\[\]\)/.test(src),
    '_jadwal tidak pernah di-load dari DB — data jadwal tersimpan tapi tidak pernah muncul lagi setelah reload');
  assert.ok(/_jadwal\s*=\s*freshJadwal/.test(src),
    'hasil DB.getEmpJadwal() tidak pernah di-assign ke _jadwal');
});

console.log(`\n${passed} test lulus.`);
