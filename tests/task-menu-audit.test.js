/* ============================================================
   BECCA V2.0 — Automated test: Audit Task + Menu + share.html
   ============================================================
   Konteks: user minta "cek task dan menu". Bug-bug nyata yang
   ditemukan dan diperbaiki:

   1. [XSS REFLECTED, PALING KRITIS] share.html — halaman publik
      (tidak perlu login, URL statis di domain production) baca
      parameter URL `a` (assignee), lalu taruh MENTAH ke innerHTML
      tanpa escape apa pun. `status`/`priority` juga ikut lewat jalur
      yang sama kalau nilainya di luar whitelist map yg dikenal.
      Karena halaman ini publik & tidak butuh login, siapa pun bisa
      kirim link `share.html?a=<img src=x onerror=...>` ke pengguna
      BECCA manapun — tidak perlu attacker punya akun sama sekali.
      Ini LEBIH parah dari XSS tersimpan di dalam app (yg minimal
      butuh attacker sudah jadi user yg bisa create data).

   2. [XSS TERSIMPAN] task.js _cardHTML() — kartu Kanban utama,
      jalur render task yg paling sering dilihat — judul, deskripsi,
      assignee, createdBy semua di-render MENTAH tanpa Utils.esc().
      Siapa pun yg bisa buat task bisa tanam <script> di judul/
      deskripsi dan itu jalan utk pembuat, assignee, DAN superadmin
      (yg selalu lihat semua task). Gap yang sama ada di modal
      "Detail Task" (read-only view utk non-pembuat) dan di
      value="" form edit (judul/deskripsi) — jalur attribute-breakout.

   3. [XSS onchange attribute+JS-string breakout] menu.js — nilai
      komposisi (`komp`, dari cust.menuKomposisi/g.komposisi — bisa
      berisi data custom/legacy di luar KOMP_OPTIONS enum) ditaruh
      MENTAH di dalam argumen JS-string bertanda kutip satu, YANG
      JUGA berada di dalam attribute HTML bertanda kutip dua
      (onchange="...('${komp}'...)"). Butuh escape GANDA: dulu
      escape utk JS-string (\\, ') baru escape utk HTML-attribute
      (&, ") — kalau cuma salah satu, celah masih ada di sisi lain.

   4. [Native dialog] 3 titik window.confirm() (task.js deleteTask,
      menu.js deleteMenu & _deleteGroup) diganti Modal.confirm() —
      konsisten dgn style dialog di seluruh app. _deleteGroup juga
      sekaligus diberi Utils.esc()/_esc() pada nama grup yg
      diinterpolasi ke message (grup custom-named, bukan enum).

   5. [Konsistensi kecil] print PDF menu (_printMenuPDF) escape
      custName di <div> body tapi TIDAK di <title> — </title> bisa
      dipakai utk keluar dari rawtext parsing mode title dan
      memulai elemen baru (termasuk <script>) di halaman print yg
      di-document.write() ke window baru.

   Dibuktikan via scratch-test: payload "x');alert(1);//" di-escape
   dulu utk JS-string lalu utk HTML-attribute, lalu disimulasikan
   full round-trip (HTML-attr-decode → eval sbg JS string literal) —
   hasil akhir persis sama dgn string asli, TANPA eksekusi kode.
   Payload <img onerror=...> & </title><script> di share.html juga
   dibuktikan ternetralisir oleh esc() yang baru ditambahkan.

   Jalankan: node tests/task-menu-audit.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const task  = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'task.js'), 'utf8');
const menu  = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'menu.js'), 'utf8');
const share = fs.readFileSync(path.join(__dirname, '..', 'share.html'), 'utf8');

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

console.log('Task + Menu + share.html — Audit Komprehensif\n');

/* ---- 1. share.html reflected XSS ---- */
test('share.html: ada fungsi esc() lokal utk escape HTML', () => {
  assert.strictEqual(/function esc\(s\) \{/.test(share), true, 'fungsi esc() tidak ditemukan di share.html');
});

test('share.html: parameter assignee di-escape sebelum masuk innerHTML', () => {
  assert.strictEqual(/if \(assignee\) items\.push\(\{ label: 'Assignee', value: esc\(assignee\) \}\);/.test(share), true,
    'assignee belum di-escape — reflected XSS via ?a= masih terbuka');
});

test('share.html: status/priority pakai esc() di cabang fallback (nilai di luar whitelist)', () => {
  assert.strictEqual(/\$\{STATUS_LBL\[status\] \|\| esc\(status\)\}/.test(share), true, 'status fallback belum di-escape');
  assert.strictEqual(/\$\{PRIO_LBL\[priority\] \|\| esc\(priority\)\}/.test(share), true, 'priority fallback belum di-escape');
});

test('share.html: label meta-grid & deadline ikut di-escape', () => {
  assert.strictEqual(/'<div class="meta-label">' \+ esc\(m\.label\) \+ '<\/div>'/.test(share), true, 'meta-label belum di-escape');
  assert.strictEqual(/value: esc\(fmtDate\(deadline\)\)/.test(share), true, 'deadline value belum di-escape');
});

/* ---- 2. task.js stored XSS ---- */
test('task.js _cardHTML(): judul/deskripsi/assignee/createdBy di-escape', () => {
  assert.strictEqual(/>\$\{Utils\.esc\(t\.judul\|\|'Tanpa judul'\)\}<\/span>/.test(task), true, 'card judul belum di-escape');
  assert.strictEqual(/overflow:hidden">\$\{Utils\.esc\(t\.deskripsi\)\}<\/p>/.test(task), true, 'card deskripsi belum di-escape');
  assert.strictEqual(/Icons\.use\('user',\{size:10\}\)\} \$\{Utils\.esc\(assignDisp\)\}<\/span>/.test(task), true, 'card assignee belum di-escape');
  assert.strictEqual(/<span>by \$\{Utils\.esc\(t\.createdBy\)\}<\/span>/.test(task), true, 'card createdBy belum di-escape');
});

test('task.js openModal(): read-only detail view judul/deskripsi/assignee/createdBy di-escape', () => {
  assert.strictEqual(/font-size:15px">\$\{Utils\.esc\(d\.judul\|\|'-'\)\}<\/div>/.test(task), true, 'detail judul belum di-escape');
  assert.strictEqual(/font-size:13px">\$\{Utils\.esc\(d\.deskripsi\)\}<\/div>/.test(task), true, 'detail deskripsi belum di-escape');
});

test('task.js openModal(): form edit value="" judul/deskripsi di-escape (attribute-breakout)', () => {
  assert.strictEqual(/name="judul" class="form-control" value="\$\{Utils\.esc\(d\.judul\|\|''\)\}" required>/.test(task), true,
    'form judul value belum di-escape');
  assert.strictEqual(/name="deskripsi" class="form-control" value="\$\{Utils\.esc\(d\.deskripsi\|\|''\)\}">/.test(task), true,
    'form deskripsi value belum di-escape');
});

test('task.js: TIDAK ada lagi window.confirm() native', () => {
  assert.strictEqual(/[^.]confirm\(/.test(task), false, 'masih ada confirm() native di task.js');
});

test('task.js deleteTask(): pakai Modal.confirm()', () => {
  assert.strictEqual(/const ok = await Modal\.confirm\(\{ title: 'Hapus Task'/.test(task), true, 'deleteTask belum pakai Modal.confirm');
});

/* ---- 3. menu.js onchange attribute+JS-string dual escape ---- */
test('menu.js: komp di-escape ganda (JS-string lalu HTML-attribute) sebelum masuk onchange', () => {
  const kompJsLine = "const kompJs = komp.replace(/\\\\/g,'\\\\\\\\').replace(/'/g,\"\\\\'\").replace(/&/g,'&amp;').replace(/\"/g,'&quot;');";
  assert.strictEqual(menu.includes(kompJsLine), true, 'kompJs belum di-escape ganda dgn urutan yg benar (JS-string: \\\\ dan \', lalu HTML-attr: & dan ")');
  assert.strictEqual(menu.includes("onchange=\"MenuModule._genSetCell('${custId}','${shift}',${di},'${kompJs}',this.value)\""), true,
    'onchange _genSetCell belum pakai kompJs yg sudah di-escape');
});

test('menu.js: label komp (text content) ikut di-escape', () => {
  assert.strictEqual(/<div style="font-size:8px;color:var\(--text-3\);margin-bottom:1px">\$\{_esc\(komp\)\}<\/div>/.test(menu), true,
    'label komp text content belum di-escape');
});

test('menu.js: TIDAK ada lagi window.confirm() native', () => {
  assert.strictEqual(/[^.]confirm\(/.test(menu), false, 'masih ada confirm() native di menu.js');
});

test('menu.js deleteMenu() & _deleteGroup(): pakai Modal.confirm(), _deleteGroup escape nama grup', () => {
  assert.strictEqual(/const ok = await Modal\.confirm\(\{ title: 'Hapus Menu'/.test(menu), true, 'deleteMenu belum pakai Modal.confirm');
  assert.strictEqual(/async function _deleteGroup\(gid\) \{/.test(menu), true, '_deleteGroup belum jadi async (perlu await Modal.confirm)');
  assert.strictEqual(/message: 'Hapus grup "'\+_esc\(g\.nama\)\+'"\?'/.test(menu), true, '_deleteGroup belum escape nama grup di message');
});

test('menu.js _printMenuPDF(): custName di-escape di <title> (bukan cuma di body)', () => {
  assert.strictEqual(/<title>Menu \$\{_esc\(custName\)\} — \$\{period\}<\/title>/.test(menu), true,
    '<title> print PDF belum escape custName — rawan </title> breakout');
});

console.log(`\n${passed} test lulus.`);
