/* ============================================================
   BECCA V2.0 — Automated test: Audit Notes, To-Do, Floating Sticker
   (js/modules/personal.js)
   ============================================================
   Konteks: user minta "cek notes, to do dan floating sticker". Bug
   nyata yang ditemukan dan diperbaiki:

   1. [XSS KRITIS] openNoteModal() — textarea Isi catatan di-render
      MENTAH (tanpa _esc) saat edit catatan yang sudah ada. Sama
      kelasnya dengan bug </title> yang sudah diperbaiki di modul lain
      sesi ini: isi catatan yang mengandung literal "</textarea>"
      bisa keluar dari rawtext-parsing mode textarea dan memulai
      elemen baru (termasuk <script>) begitu modal edit dibuka.
      Field Judul (value="" attribute) juga tidak di-escape — celah
      attribute-breakout kalau judul mengandung tanda kutip ganda.

   2. [XSS TERSIMPAN] Floating Sticky Note (_renderFloat) — note.title
      TIDAK konsisten di-escape: input value saat mode edit (baris
      564) SUDAH benar pakai _esc(), tapi mode VIEW (baris 568, judul
      besar di body) dan header bar floating (baris 586) merender
      note.title MENTAH. Padahal note.content di floating widget ini
      SUDAH benar di-escape di semua mode — title-nya yang kelewat.

   3. [NATIVE DIALOG] deleteNote() pakai window.confirm() native —
      diganti Modal.confirm() biar konsisten dgn seluruh app.

   4. [DATA SALAH / TRUST] _archiveNote() — kalau DB.savePersonalNote
      gagal (di-catch tapi diabaikan via .catch(()=>{})), fungsi ini
      TETAP menghapus catatan dari _notes DAN menampilkan
      "Catatan diarsipkan" (klaim sukses) — padahal belum tersimpan
      ke server. Reload akan membuat catatan itu muncul lagi
      (tidak ter-arsip), membingungkan user yang sudah dikasih tahu
      "berhasil". Sekarang snapshot state sebelum mutasi + rollback +
      Notify.error yang benar kalau save gagal.

   CATATAN: _noteCard() (kartu catatan di tab Notes) dan textarea/
   title floating-note mode EDIT, serta deleteNote()'s try/catch
   (TIDAK menghapus dari _notes kalau DB.deletePersonalNote gagal),
   dan saveFloatingContent() (TIDAK apply mutasi optimis kalau DB
   save gagal) — SEMUA sudah ditulis BENAR sejak awal, dikonfirmasi
   lewat pembacaan kode, bukan ditambahkan di sini supaya tidak
   mengaburkan bug yang benar-benar baru diperbaiki.

   Jalankan: node tests/personal-notes-audit.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'personal.js'), 'utf8');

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

console.log('Personal — Notes, To-Do, Floating Sticker — Audit\n');

test('openNoteModal(): textarea Isi catatan di-escape (cegah </textarea> rawtext-breakout)', () => {
  assert.strictEqual(/<textarea id="note-content" class="form-control" rows="8" placeholder="Tulis catatan\.\.\.">\$\{_esc\(existing\?\.content\|\|''\)\}<\/textarea>/.test(src), true,
    'textarea note-content belum di-escape');
});

test('openNoteModal(): input Judul value="" di-escape (attribute-breakout)', () => {
  assert.strictEqual(/<input id="note-title" class="form-control" value="\$\{_esc\(existing\?\.title\|\|''\)\}"/.test(src), true,
    'input note-title value belum di-escape');
});

test('_renderFloat(): note.title di-escape konsisten di mode view DAN di header bar', () => {
  assert.strictEqual(/<div style="font-size:14px;font-weight:700;margin-bottom:6px">\$\{_esc\(note\.title\)\|\|'Tanpa judul'\}<\/div>/.test(src), true,
    'floating note view-mode title belum di-escape');
  assert.strictEqual(/\$\{_esc\(\(note\.title\|\|''\)\.slice\(0,18\)\)\}<\/span>/.test(src), true,
    'floating note header title belum di-escape');
});

test('TIDAK ada lagi window.confirm() native di personal.js', () => {
  assert.strictEqual(/[^.]confirm\(/.test(src), false, 'masih ada confirm() native di personal.js');
});

test('deleteNote(): pakai Modal.confirm()', () => {
  assert.strictEqual(/const ok = await Modal\.confirm\(\{ title: 'Hapus Catatan', message: 'Hapus catatan ini\?'/.test(src), true,
    'deleteNote belum pakai Modal.confirm');
});

test('_archiveNote(): snapshot sebelum mutasi + rollback & Notify.error kalau DB save gagal (tidak klaim sukses palsu)', () => {
  assert.strictEqual(/const _prevArchived = n\.archived, _prevUpdatedAt = n\.updatedAt;/.test(src), true,
    '_archiveNote belum snapshot state sebelum mutasi');
  assert.strictEqual(/n\.archived = _prevArchived; n\.updatedAt = _prevUpdatedAt;\s*\n\s*Notify\.error\('Gagal mengarsipkan catatan'/.test(src), true,
    '_archiveNote belum rollback + Notify.error yang benar saat DB save gagal');
  assert.strictEqual(/await DB\.savePersonalNote\(n\)\.catch\(\(\)=>\{\}\);\s*\n\s*_notes = _notes\.filter/.test(src), false,
    '_archiveNote masih ada pola lama: catch kosong lalu tetap filter+klaim sukses tanpa syarat');
});

console.log(`\n${passed} test lulus.`);
