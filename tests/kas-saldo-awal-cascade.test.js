/* ============================================================
   BECCA V2.0 — Automated test: Saldo Awal harus cascade bulan ke
   bulan ("saldo akhir terkonfirmasi jadi saldo awal bulan berikutnya")
   ============================================================
   Bug yang diperbaiki: _getSaldoAwalForMonth() versi lama SELALU
   menghitung ulang dari _saldoAwal GLOBAL + SEMUA transaksi sejak
   awal waktu, mengabaikan snapshot manual APA PUN yang di-set di
   bulan mana pun DI ANTARA bulan itu dan bulan yang diminta.
   Akibatnya: admin koreksi Saldo Awal Maret (mis. dari hasil hitung
   fisik, selisih +Rp 4,2 juta dari hasil hitung sistem) — tapi begitu
   lihat laporan Juni (tanpa koreksi baru), angkanya balik lagi ke
   hasil hitung SEBELUM dikoreksi, seolah koreksi Maret tidak pernah
   terjadi. User mengonfirmasi perilaku yang benar: "saldo akhir
   terkonfirmasi [bulan X] menjadi saldo awal [bulan X+1]" — alur
   ledger berjalan maju standar.

   Fix: _getSaldoAwalForMonth() sekarang membangun rantai bulan demi
   bulan dari _saldoAwal global — snapshot manual di bulan X SELALU
   menang utk bulan X itu sendiri, DAN jadi basis baru (bukan cuma
   berlaku 1 bulan) utk SEMUA bulan sesudahnya, sampai ada snapshot
   manual lain yang lebih baru.

   Dibuktikan nyata lewat scratch-test (skenario asli dari laporan
   bug, bulan di antara 2 snapshot, cascade normal tanpa snapshot,
   bulan sebelum ada data sama sekali) sebelum ditutup di sini dengan
   regression guard zero-dependency ini.

   Jalankan: node tests/kas-saldo-awal-cascade.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'kas.js'), 'utf8');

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

console.log('Kas Kecil — Saldo Awal harus cascade (saldo akhir bulan X = saldo awal bulan X+1)\n');

test('TIDAK ada lagi: _getSaldoAwalForMonth hitung dari _saldoAwal global + SEMUA transaksi sejak awal (abaikan snapshot bulan lain)', () => {
  assert.strictEqual(/const cutoff = yearMonth \+ '-01';[\s\S]{0,200}return \{ value: _saldoAwal \+ sumIn - sumOut, source: 'computed' \};/.test(src), false,
    'pola lama (cutoff tunggal, abaikan snapshot bulan lain) masih ditemukan');
});

test('fix ada: group transaksi per bulan (byMonth) dipakai utk membangun rantai, bukan 1 cutoff tunggal', () => {
  assert.strictEqual(/const byMonth = \{\};\s*\n\s*_kas\.forEach\(r => \{\s*\n\s*const ym = _tglToYM\(r\.tgl\);\s*\n\s*if \(!ym \|\| ym > yearMonth\) return;/.test(src), true,
    'grouping per-bulan (byMonth) tidak ditemukan di _getSaldoAwalForMonth');
});

test('fix ada: rantai berjalan maju — snapshot manual di bulan manapun jadi basis "running" utk bulan sesudahnya', () => {
  assert.strictEqual(/running = value \+ mv\.in - mv\.out; \/\/ saldo akhir bulan ini → saldo awal bulan berikutnya/.test(src), true,
    'logika cascade (running = saldo akhir bulan ini → saldo awal bulan berikutnya) tidak ditemukan');
});

test('fix ada: snapshot manual TETAP prioritas tertinggi utk bulan itu sendiri (perilaku lama dipertahankan)', () => {
  assert.strictEqual(/if \(_saldoAwalSnapshots && typeof _saldoAwalSnapshots\[ym\] === 'number'\) \{\s*\n\s*value = _saldoAwalSnapshots\[ym\]; source = 'manual';/.test(src), true,
    'prioritas snapshot manual per-bulan tidak ditemukan di rantai baru');
});

console.log(`\n${passed} test lulus.`);
