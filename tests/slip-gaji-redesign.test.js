/* ============================================================
   BECCA V2.0 — Automated test: redesign Slip Gaji
   ============================================================
   User minta perbaiki design & UX Slip Gaji, tambahkan logo, buat
   lebih proper dan detail. Perubahan di js/modules/employee.js:

   - Logo SELALU tampil: settings.logoUrl (kalau admin sudah upload)
     ATAU fallback ke logo default BECCA di `location.origin +
     '/img/logo-bps.png'` — WAJIB absolute URL (bukan relative "img/
     logo-bps.png" polos), karena printSlipGaji() nulis HTML ke
     window.open('','_blank') yang base URL-nya "about:blank"; path
     relative tidak akan resolve ke domain app di situ, logo-nya
     bakal broken image. Diverifikasi visual via headless Chrome
     screenshot — logo ke-load benar dari absolute URL.
   - Layout direstruktur: info box (Nama/NIK/Jabatan/Divisi/No.
     Rekening + field BARU "Periode Kerja"), PENDAPATAN & POTONGAN
     jadi 2 kolom side-by-side (konvensi slip gaji standar) dgn
     subtotal masing-masing, badge status bayar skrg tampilkan
     tanggal dibayar (tglDibayarLabel) kalau statusnya Lunas, dan
     tambahan baris tanda-tangan "Diterima oleh" / "Mengetahui" di
     bagian bawah (elemen formal yg biasa ada di slip gaji resmi).
   - Modal preview (openSlipGaji) dan print window (printSlipGaji)
     dibuat KONSISTEN — keduanya dapat upgrade yang sama, cuma beda
     cara styling (CSS var utk modal yg theme-aware, hex literal utk
     print window yg tidak share context CSS app).

   Jalankan: node tests/slip-gaji-redesign.test.js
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

console.log('Employee — redesign Slip Gaji (logo, layout, detail)\n');

test('_slipGajiData(): logo fallback ke absolute URL location.origin + "/img/logo-bps.png" kalau settings.logoUrl kosong', () => {
  assert.strictEqual(/logoUrl: settings\.logoUrl \|\| \(typeof location !== 'undefined' \? location\.origin \+ '\/img\/logo-bps\.png' : ''\)/.test(src), true,
    'logo fallback belum pakai absolute URL dari location.origin');
});

test('_slipGajiData(): data pendapatan/potongan disiapkan sebagai array terstruktur + totalEarnings/totalDeductions', () => {
  const fnMatch = src.match(/function _slipGajiData\(payId\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, '_slipGajiData tidak ditemukan');
  const body = fnMatch[0];
  assert.strictEqual(/const earnings = \[/.test(body), true, 'earnings array belum ada');
  assert.strictEqual(/const deductions = \[/.test(body), true, 'deductions array belum ada');
  assert.strictEqual(/const totalEarnings\s*=\s*earnings\.reduce/.test(body), true, 'totalEarnings belum dihitung');
  assert.strictEqual(/const totalDeductions = deductions\.reduce/.test(body), true, 'totalDeductions belum dihitung');
});

test('_slipGajiData(): field BARU periodeLabel & tglDibayarLabel utk detail slip', () => {
  const fnMatch = src.match(/function _slipGajiData\(payId\) \{[\s\S]*?\n  \}\n/);
  const body = fnMatch[0];
  assert.strictEqual(/periodeLabel: \(p\.periodeStart && p\.periodeEnd\)/.test(body), true, 'periodeLabel belum ada');
  assert.strictEqual(/tglDibayarLabel: p\.tglDibayar \? fmtTgl\(p\.tglDibayar\) : ''/.test(body), true, 'tglDibayarLabel belum ada');
});

test('openSlipGaji() (modal preview): logo <img> tidak lagi conditional-kosong, pakai onerror fallback', () => {
  const fnMatch = src.match(/function openSlipGaji\(payId\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, 'openSlipGaji tidak ditemukan');
  const body = fnMatch[0];
  assert.strictEqual(/<img src="\$\{logoUrl\}" alt="Logo \$\{Utils\.esc\(companyName\)\}"[\s\S]{0,80}onerror="this\.style\.display='none'"/.test(body), true,
    'modal logo img belum selalu dirender dgn onerror fallback');
  assert.strictEqual(/Periode Kerja/.test(body), true, 'modal belum tampilkan Periode Kerja');
  assert.strictEqual(/Diterima oleh/.test(body) && /Mengetahui/.test(body), true, 'modal belum ada baris tanda-tangan');
});

test('printSlipGaji() (print window): logo <img> tidak lagi conditional-kosong, pakai onerror fallback', () => {
  const fnMatch = src.match(/function printSlipGaji\(payId\) \{[\s\S]*?win\.document\.close\(\);\n  \}\n/);
  assert.ok(fnMatch, 'printSlipGaji tidak ditemukan');
  const body = fnMatch[0];
  assert.strictEqual(/<img src="\$\{logoUrl\}" style="width:48px;height:48px;object-fit:contain;flex-shrink:0" onerror="this\.style\.display='none'">/.test(body), true,
    'print logo img belum selalu dirender dgn onerror fallback');
  assert.strictEqual(/Periode Kerja/.test(body), true, 'print belum tampilkan Periode Kerja');
  assert.strictEqual(/Diterima oleh/.test(body) && /Mengetahui/.test(body), true, 'print belum ada baris tanda-tangan');
});

test('modal & print: PENDAPATAN/POTONGAN pakai layout 2-kolom side-by-side (col() helper), bukan stacked list lama', () => {
  const modalMatch = src.match(/function openSlipGaji\(payId\) \{[\s\S]*?\n  \}\n/)[0];
  const printMatch = src.match(/function printSlipGaji\(payId\) \{[\s\S]*?win\.document\.close\(\);\n  \}\n/)[0];
  assert.strictEqual(/\$\{col\('Pendapatan', earnings, totalEarnings\)\}/.test(modalMatch), true, 'modal belum pakai col() 2-kolom utk Pendapatan');
  assert.strictEqual(/\$\{col\('Potongan', deductions, totalDeductions/.test(modalMatch), true, 'modal belum pakai col() 2-kolom utk Potongan');
  assert.strictEqual(/\$\{col\('Pendapatan', earnings, totalEarnings\)\}/.test(printMatch), true, 'print belum pakai col() 2-kolom utk Pendapatan');
});

console.log(`\n${passed} test lulus.`);
