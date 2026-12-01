/* ============================================================
   BECCA V2.0 — Automated test: regression guard untuk stored XSS
   di Daily Order (+ Notify, dipakai module ini dan semua modul lain)
   ============================================================
   Bug yang diperbaiki: nama bahan (it.item), catatan (it.catatan),
   nama customer (c.nama/_shortName), dan nama event customer
   (evtCustomer) di-render ke innerHTML / atribut HTML TANPA
   Utils.esc() di banyak tempat — Form Produksi table, edit row
   (value="..."), modal konfirmasi hapus, print window, dan
   dropdown autocomplete bahan. Modul ini dipakai staff produksi
   sehari-hari (bukan cuma admin), jadi permukaan serangnya lebih
   luas dari modul lain.

   Terpisah, Notify._show()/errorRetry()/undo()/popup() (dipakai
   LITERALLY semua modul lewat Notify.success/warning/error/info)
   juga ditemukan tidak pernah escape title/msg — satu fix di
   notify.js melindungi seluruh app sekaligus, jadi test untuk itu
   ditaruh di sini juga (tidak ada file test khusus notify.js).

   Dibuktikan nyata lewat scratch-test jsdom (payload <xssmarker>
   jadi elemen DOM asli sebelum fix, 0 sesudah fix) sebelum ditutup
   di sini dengan regression guard zero-dependency ini.

   Jalankan: node tests/daily-order-xss-guard.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const doSrc     = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'daily-order.js'), 'utf8');
const notifySrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'ui', 'notify.js'), 'utf8');

const DO_UNSAFE_PATTERNS = [
  { name: 'it.item tanpa Utils.esc (Form Produksi row)', re: /[^.]\$\{it\.item\}/ },
  { name: 'it.catatan tanpa Utils.esc (Form Produksi row)', re: /\$\{it\.catatan\|\|''\}/ },
  { name: 'r.item tanpa Utils.esc (Cek Selisih row)', re: /[^.]\$\{r\.item\}/ },
  { name: 'x.nama tanpa Utils.esc (Bahan Dasar modal)', re: /[^.]\$\{x\.nama\}/ },
  { name: 'edit-row item value tanpa Utils.esc', re: /value="\$\{it\?\.item\|\|''\}"/ },
  { name: 'edit-row catatan value tanpa Utils.esc', re: /value="\$\{it\?\.catatan\|\|''\}"/ },
  { name: 'evtCustomer title tanpa Utils.esc', re: /title="\$\{date\} \$\{label\}: \$\{evt\.evtCustomer/ },
  { name: 'evtCustomer input value tanpa Utils.esc', re: /value="\$\{\(form\.evtCustomer/ },
];

const DO_REQUIRED_SAFE_PATTERNS = [
  /Utils\.esc\(it\.item\)/,
  /Utils\.esc\(it\.catatan\|\|''\)/,
  /Utils\.esc\(r\.item\)/,
  /Utils\.esc\(x\.nama\)/,
  /Utils\.esc\(it\?\.item\|\|''\)/,
  /Utils\.esc\(it\?\.catatan\|\|''\)/,
  /Utils\.esc\(_shortName\(/,
];

const NOTIFY_REQUIRED_SAFE_PATTERNS = [
  { name: '_show() escapes title', re: /safeTitle\s*=\s*Utils\.esc\(title\)/ },
  { name: '_show() escapes msg',   re: /safeMsg\s*=\s*Utils\.esc\(msg\)/ },
  { name: 'errorRetry() escapes title/msg', re: /Utils\.esc\(title\)[\s\S]{0,80}Utils\.esc\(msg\)/ },
  { name: 'undo() escapes title', re: /<span>\$\{Utils\.esc\(title\)\}<\/span>/ },
  { name: 'popup() escapes msg', re: /flex:1">\$\{Utils\.esc\(msg\)\}/ },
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

console.log('Daily Order + Notify — regression guard: field user-controlled tidak boleh unescaped\n');

DO_UNSAFE_PATTERNS.forEach(({ name, re }) => {
  test(`[daily-order] TIDAK ada lagi pola rawan: ${name}`, () => {
    assert.strictEqual(re.test(doSrc), false, `pola mentah "${re}" masih ditemukan`);
  });
});

DO_REQUIRED_SAFE_PATTERNS.forEach((re, i) => {
  test(`[daily-order] fix benar-benar ada (#${i+1}): ${re}`, () => {
    assert.strictEqual(re.test(doSrc), true, `pola aman "${re}" TIDAK ditemukan`);
  });
});

NOTIFY_REQUIRED_SAFE_PATTERNS.forEach(({ name, re }) => {
  test(`[notify] ${name}`, () => {
    assert.strictEqual(re.test(notifySrc), true, `pola aman "${re}" TIDAK ditemukan di notify.js`);
  });
});

console.log(`\n${passed} test lulus.`);
