/* ============================================================
   BECCA V2.0 — Automated test: Divisi wajib diisi saat save karyawan
   ============================================================
   Permintaan user: "Setiap karyawan wajib memiliki divisi, karyawan
   baru dengan divisi kosong tidak dapat di save".

   Fix: _submitEmp() sekarang block save (Notify.warning + return,
   SAMA seperti validasi "nama") kalau field departemen (Divisi /
   Departemen) kosong/whitespace-only — baik untuk tambah karyawan
   baru maupun edit karyawan lama yang belum punya divisi. Form juga
   ditandai required + asterisk (konsisten dgn field wajib lain di
   form yang sama: Nama Lengkap, Grup Gajian).

   Sengaja TIDAK menyentuh DB.saveEmployee() call site lain yang
   beroperasi di background pada data yang SUDAH ADA (bukan lewat
   form tambah/edit): migrasi foto (_migratePhotos), changeStatus(),
   _recalcHutang()/recalcAllHutang() — field divisi legacy yang
   kosong di situ tidak boleh menghalangi operasi housekeeping itu.

   Jalankan: node tests/employee-divisi-required.test.js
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

console.log('Employee — Divisi wajib diisi\n');

test('form: label Divisi / Departemen punya asterisk required, input punya attribute required', () => {
  assert.strictEqual(/<label class="form-label">Divisi \/ Departemen <span class="req">\*<\/span><\/label>/.test(src), true,
    'label Divisi belum ditandai wajib (asterisk)');
  assert.strictEqual(/name="departemen"[^>]*\brequired\b/.test(src), true,
    'input departemen belum punya attribute required');
});

test('_submitEmp(): block save (return) kalau departemen kosong/whitespace, SEBELUM DB.saveEmployee dipanggil', () => {
  const fnMatch = src.match(/async function _submitEmp\(mid, editId=''\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, '_submitEmp tidak ditemukan');
  const body = fnMatch[0];
  const guardMatch = body.match(/if \(!String\(data\.departemen\|\|''\)\.trim\(\)\) \{ Notify\.warning\('Divisi wajib diisi'\); return; \}/);
  assert.ok(guardMatch, 'guard clause divisi wajib tidak ditemukan / salah bentuk');
  // Guard harus muncul SEBELUM baris yang panggil DB.saveEmployee di fungsi yang sama
  const guardIdx = body.indexOf(guardMatch[0]);
  const saveIdx  = body.indexOf('await DB.saveEmployee(data)');
  assert.ok(saveIdx > guardIdx, 'guard divisi harus ada SEBELUM DB.saveEmployee dipanggil (bukan setelah)');
});

test('_submitEmp(): guard divisi pakai .trim() — whitespace-only (bukan cuma empty string) juga wajib ditolak', () => {
  assert.strictEqual(/String\(data\.departemen\|\|''\)\.trim\(\)/.test(src), true,
    'guard tidak pakai .trim() — input spasi kosong (" ") akan lolos validasi padahal secara visual kosong');
});

test('background DB.saveEmployee lain (migrasi foto, changeStatus, recalcHutang) TIDAK disentuh guard divisi', () => {
  // _submitEmp harus satu-satunya tempat dengan guard ini — operasi background pada
  // data existing (yg legacy-nya mungkin belum punya divisi) tidak boleh ikut diblokir.
  const guardOccurrences = (src.match(/Notify\.warning\('Divisi wajib diisi'\)/g) || []).length;
  assert.strictEqual(guardOccurrences, 1, `guard "Divisi wajib diisi" harusnya cuma 1 lokasi (di _submitEmp), ditemukan ${guardOccurrences}`);
});

console.log(`\n${passed} test lulus.`);
