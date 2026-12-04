/* ============================================================
   BECCA V2.0 — Automated test: stat card "Aktif" & "Tanpa Divisi"
   ============================================================
   User melaporkan 2 hal di tab Data Karyawan:
   1. "karyawan percobaan itu termasuk karyawan aktif" — stat card
      "Aktif" di renderData() pakai filter inline sendiri
      (['AKTIF','ACTIVE','Active','Tetap']) yang TIDAK termasuk
      'Kontrak'/'Percobaan'/'Harian' — padahal variabel `active` di
      scope yang sama SUDAH benar pakai ACTIVE_STATS (termasuk ketiga
      status itu) utk menentukan siapa yang masuk tab Data Karyawan
      sama sekali. Akibatnya karyawan status Percobaan/Kontrak/Harian
      MUNCUL di tabel tapi TIDAK ikut dihitung di angka "Aktif" —
      angka jadi lebih kecil dari jumlah baris yg sebenarnya tampil.
      Fix: pakai `active.length` langsung (tidak re-filter dgn list
      yang lebih sempit).
   2. "card tanpa divisi di karyawan di hapus saja" — stat card
      "Tanpa Divisi" dihapus total dari renderData(). Alasan: sejak
      field Divisi jadi wajib diisi saat tambah/edit karyawan (lihat
      tests/employee-divisi-required.test.js), card ini jadi makin
      kurang relevan menampilkan angka — user minta dihapus saja.

   Catatan: statusColor badge-coloring (Tetap=hijau, Kontrak/Percobaan
   =kuning warning, Resign=merah) di _cardHTML()/_renderDataTable()
   TIDAK disentuh — itu skema visual yang sengaja beda (bukan soal
   dihitung aktif atau tidak), di luar scope laporan user.

   Jalankan: node tests/employee-aktif-card.test.js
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

console.log('Employee — stat card Aktif (termasuk Percobaan) & hapus card Tanpa Divisi\n');

test('renderData(): stat card "Aktif" pakai active.length langsung, TIDAK re-filter dgn list sempit', () => {
  const fnMatch = src.match(/function renderData\(\) \{[\s\S]*?\n  function _searchEmp/);
  assert.ok(fnMatch, 'renderData() tidak ditemukan');
  const body = fnMatch[0];
  assert.strictEqual(/<div style="font-size:11px;color:var\(--text-3\);margin-bottom:4px">Aktif<\/div>\s*\n\s*<div style="font-size:18px;font-weight:700;color:var\(--success\);font-family:var\(--font-mono\)">\$\{active\.length\}<\/div>/.test(body), true,
    'stat card Aktif belum pakai active.length — masih re-filter dgn list yang mengecualikan Percobaan/Kontrak/Harian');
  assert.strictEqual(/active\.filter\(e=>\['AKTIF','ACTIVE','Active','Tetap'\]\.includes\(e\.status\)\)\.length/.test(body), false,
    'masih ada filter inline sempit yang mengecualikan Percobaan/Kontrak/Harian dari hitungan Aktif');
});

test('renderData(): ACTIVE_STATS (yang dipakai utk isi variabel `active`) tetap termasuk Kontrak/Percobaan/Harian', () => {
  assert.strictEqual(/const ACTIVE_STATS = \['AKTIF','ACTIVE','Active','Tetap','Kontrak','Percobaan','Harian'\];/.test(src), true,
    'ACTIVE_STATS di renderData() tidak lagi termasuk Kontrak/Percobaan/Harian (regresi)');
});

test('renderData(): card "Tanpa Divisi" sudah dihapus total', () => {
  assert.strictEqual(/Tanpa Divisi/.test(src), false, 'card "Tanpa Divisi" masih ada di employee.js');
});

test('statusColor badge-coloring (Tetap/Kontrak/Percobaan/Resign) TIDAK disentuh — di luar scope', () => {
  assert.strictEqual(/const statusColor = \['AKTIF','ACTIVE','Active','Tetap'\]\.includes\(emp\.status\)\?'var\(--success\)'/.test(src), true,
    '_cardHTML() statusColor scheme semestinya tetap ada (skema visual beda, bukan soal hitung aktif)');
});

console.log(`\n${passed} test lulus.`);
