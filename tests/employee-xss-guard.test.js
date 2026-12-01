/* ============================================================
   BECCA V2.0 — Automated test: regression guard untuk stored XSS
   di Employee (Karyawan)
   ============================================================
   Bug yang diperbaiki: pola yang sama ditemukan di news.js dan
   daily-order.js sebelumnya — field user-controlled (emp.nama,
   jabatan, divisi/departemen, noHp, nip/nik, noRek, alamat, log
   catatan/ket/pj, payroll ket) di-render ke innerHTML / atribut
   HTML (termasuk value="..." di form edit & textarea) TANPA
   Utils.esc() di banyak tempat — tabel data, card view, modal
   detail logbook, form edit karyawan, dropdown autocomplete
   absensi/jadwal.

   Vektor terpisah: emp.nama juga disisipkan mentah ke dalam
   string JS di dalam atribut onclick="...('${emp.nama}')" —
   HTML attribute decoding terjadi SEBELUM JS string diparse,
   jadi escape HTML biasa tidak cukup di sana; fix-nya adalah
   escape KEDUA jenis quote (' jadi \' untuk JS, " jadi &quot;
   untuk HTML attribute) di titik interpolasi itu sendiri.

   Dibuktikan nyata lewat scratch-test jsdom (payload <xssmarker>
   jadi elemen DOM asli sebelum fix, 0 sesudah fix) sebelum ditutup
   di sini dengan regression guard zero-dependency ini.

   Jalankan: node tests/employee-xss-guard.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const empSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'employee.js'), 'utf8');

const UNSAFE_PATTERNS = [
  { name: 'emp.nama tanpa esc (badge/text generik)',         re: /[^.(]\$\{emp\.nama\}/ },
  { name: 'emp.nama||\'\' tanpa esc',                         re: /\$\{emp\.nama\|\|''\}/ },
  { name: 'emp.jabatan||\'-\' tanpa esc',                     re: /[^(]\$\{emp\.jabatan\|\|'-'\}/ },
  { name: 'emp.noHp||\'-\' tanpa esc (v: grid field)',        re: /v:\s*emp\.noHp\|\|'-'(?!\))/ },
  { name: 'emp.nik||emp.nip||\'-\' tanpa esc (tabel)',        re: /[^(]\$\{emp\.nik\|\|emp\.nip\|\|'-'\}/ },
  { name: 'form input nama value tanpa esc',                  re: /name="nama" class="form-control" value="\$\{d\.nama\|\|''\}"/ },
  { name: 'form input alamat value tanpa esc',                re: /name="alamat" class="form-control" value="\$\{d\.alamat\|\|''\}"/ },
  { name: 'form input noRek value tanpa esc',                 re: /name="noRek" class="form-control" value="\$\{d\.noRek\|\|''\}"/ },
  { name: 'form textarea catatan tanpa esc',                  re: /name="catatan" class="form-control" rows="3">\$\{d\.catatan\|\|''\}</ },
  { name: 'log.nama tanpa esc (header detail logbook)',       re: /[^(]\$\{log\.nama\|\|'-'\}/ },
  { name: 'log.ket||log.catatan tanpa esc',                   re: /v:\s*log\.ket\|\|log\.catatan\|\|'-'(?!\))/ },
  { name: 'log.pj tanpa esc',                                 re: /v:\s*log\.pj\|\|'-'(?!\))/ },
  { name: 'll.ket tanpa esc (riwayat log table)',              re: /[^(]\$\{ll\.ket\|\|'-'\}/ },
  { name: 'p.ket tanpa esc (payroll edit form)',              re: /name="ket" class="form-control" value="\$\{p\.ket\|\|''\}"/ },
  { name: 'onclick _cycleAbsensi dgn emp.nama tanpa handle double-quote', re: /_cycleAbsensi\('\$\{emp\.id\}','\$\{emp\.nama\.replace\(\/'\/g,''\)\}'/ },
  { name: 'onclick _cycleJadwal dgn emp.nama tanpa handle double-quote',  re: /_cycleJadwal\('\$\{emp\.id\}','\$\{emp\.nama\.replace\(\/'\/g,''\)\}'/ },
];

const REQUIRED_SAFE_PATTERNS = [
  { name: 'emp.nama di-esc utk badge/grid value',  re: /Utils\.esc\(emp\.nama/ },
  { name: 'emp.jabatan di-esc',                    re: /Utils\.esc\(emp\.jabatan/ },
  { name: 'emp.noHp di-esc',                       re: /Utils\.esc\(emp\.noHp/ },
  { name: 'emp.nik\\|\\|emp.nip di-esc',           re: /Utils\.esc\(emp\.nik\|\|emp\.nip\|\|'-'\)/ },
  { name: 'form input nama di-esc',                re: /name="nama" class="form-control" value="\$\{Utils\.esc\(d\.nama\|\|''\)\}"/ },
  { name: 'form input alamat di-esc',              re: /name="alamat" class="form-control" value="\$\{Utils\.esc\(d\.alamat\|\|''\)\}"/ },
  { name: 'form input noRek di-esc',               re: /name="noRek" class="form-control" value="\$\{Utils\.esc\(d\.noRek\|\|''\)\}"/ },
  { name: 'form textarea catatan di-esc',          re: /name="catatan" class="form-control" rows="3">\$\{Utils\.esc\(d\.catatan\|\|''\)\}</ },
  { name: 'log.nama di-esc (header detail)',       re: /\$\{Utils\.esc\(log\.nama\|\|'-'\)\}/ },
  { name: 'log.ket\\|\\|log.catatan di-esc',       re: /Utils\.esc\(log\.ket\|\|log\.catatan\|\|'-'\)/ },
  { name: 'log.pj di-esc',                         re: /Utils\.esc\(log\.pj\|\|'-'\)/ },
  { name: 'll.ket di-esc (riwayat log)',           re: /\$\{Utils\.esc\(ll\.ket\|\|'-'\)\}/ },
  { name: 'p.ket di-esc (payroll edit form)',      re: /name="ket" class="form-control" value="\$\{Utils\.esc\(p\.ket\|\|''\)\}"/ },
  { name: 'onclick _cycleAbsensi escape kedua jenis quote', re: /_cycleAbsensi\('\$\{emp\.id\}','\$\{emp\.nama\.replace\(\/'\/g,"\\\\'"\)\.replace\(\/"\/g,'&quot;'\)\}'/ },
  { name: 'onclick _cycleJadwal escape kedua jenis quote',  re: /_cycleJadwal\('\$\{emp\.id\}','\$\{emp\.nama\.replace\(\/'\/g,"\\\\'"\)\.replace\(\/"\/g,'&quot;'\)\}'/ },
  { name: 'onclick _openJadwalModal escape kedua jenis quote (x2)', re: /(_openJadwalModal\('\$\{emp\.id\}','\$\{emp\.nama\.replace\(\/'\/g,"\\\\'"\)\.replace\(\/"\/g,'&quot;'\)\}'[\s\S]*?){2}/ },
];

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

console.log('Employee — regression guard: field user-controlled tidak boleh unescaped\n');

UNSAFE_PATTERNS.forEach(({ name, re }) => {
  test(`TIDAK ada lagi pola rawan: ${name}`, () => {
    assert.strictEqual(re.test(empSrc), false, `pola mentah "${re}" masih ditemukan`);
  });
});

REQUIRED_SAFE_PATTERNS.forEach(({ name, re }) => {
  test(`fix benar-benar ada: ${name}`, () => {
    assert.strictEqual(re.test(empSrc), true, `pola aman "${re}" TIDAK ditemukan`);
  });
});

console.log(`\n${passed} test lulus.`);
