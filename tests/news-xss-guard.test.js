/* ============================================================
   BECCA V2.0 — Automated test: regression guard untuk stored XSS di News
   ============================================================
   Bug yang diperbaiki: judul, isi, author, nama viewer/voter, dan
   pertanyaan/opsi polling di-render langsung ke innerHTML TANPA
   Utils.esc() — siapa pun dengan izin 'news create' (atau sekadar
   nama akun yang berisi HTML) bisa menyuntikkan HTML/JS yang akan
   tereksekusi di browser SETIAP user yang melihat feed News,
   termasuk admin. Dibuktikan nyata lewat scratch-test jsdom
   (payload <xssmarker> jadi elemen DOM asli sebelum fix, jadi teks
   aman sesudah fix) sebelum ditutup di sini.

   Test ini TIDAK butuh jsdom (sengaja — supaya tetap zero-dependency
   seperti test lain di folder ini). Ia membaca source news.js dan
   memastikan tiap field yang pernah jadi vektor XSS SELALU muncul
   terbungkus Utils.esc(...), bukan interpolasi mentah ${field}.
   Kalau ada yang menambah pemakaian baru tanpa Utils.esc, test ini
   akan gagal.

   Jalankan: node tests/news-xss-guard.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const SRC_PATH = path.join(__dirname, '..', 'js', 'modules', 'news.js');
const src = fs.readFileSync(SRC_PATH, 'utf8');

// Pola MENTAH (tanpa Utils.esc) yang dulu jadi vektor XSS — kalau salah satu
// dari ini masih ada di source, berarti ada regresi.
const UNSAFE_PATTERNS = [
  { name: 'item.judul tanpa Utils.esc',   re: /\$\{item\.judul\}/ },
  { name: 'item.isi tanpa Utils.esc',     re: /\$\{item\.isi\}/ },
  { name: 'item.author tanpa Utils.esc',  re: /\$\{item\.author\s*\|\|[^}]*\}/ },
  { name: 'poll.question tanpa Utils.esc',re: /\$\{poll\.question\}/ },
  { name: 'opt.text tanpa Utils.esc',     re: /\$\{opt\.text\}/ },
  { name: 'v.nama tanpa Utils.esc',       re: /\$\{v\.nama\s*\|\|[^}]*\}/ },
];

// Pola AMAN yang HARUS ada (bukti fix benar-benar diterapkan, bukan cuma
// field-nya dihapus/diganti nama).
const REQUIRED_SAFE_PATTERNS = [
  { name: 'item.judul via Utils.esc',   re: /Utils\.esc\(item\.judul\)/ },
  { name: 'item.isi via Utils.esc',     re: /Utils\.esc\(item\.isi\)/ },
  { name: 'item.author via Utils.esc',  re: /Utils\.esc\(item\.author/ },
  { name: 'poll.question via Utils.esc',re: /Utils\.esc\(poll\.question\)/ },
  { name: 'opt.text via Utils.esc',     re: /Utils\.esc\(opt\.text\)/ },
  { name: 'v.nama via Utils.esc',       re: /Utils\.esc\(v\.nama/ },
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

console.log('News — regression guard: field user-controlled tidak boleh unescaped\n');

UNSAFE_PATTERNS.forEach(({ name, re }) => {
  test(`TIDAK ada lagi pola rawan: ${name}`, () => {
    assert.strictEqual(re.test(src), false, `pola mentah "${re}" masih ditemukan di news.js`);
  });
});

REQUIRED_SAFE_PATTERNS.forEach(({ name, re }) => {
  test(`fix benar-benar ada: ${name}`, () => {
    assert.strictEqual(re.test(src), true, `pola aman "${re}" TIDAK ditemukan — field mungkin terhapus atau fix hilang`);
  });
});

console.log(`\n${passed} test lulus.`);
