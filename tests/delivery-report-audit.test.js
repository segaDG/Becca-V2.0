/* ============================================================
   BECCA V2.0 — Automated test: Audit Delivery + Laporan (Report)
   ============================================================
   Konteks: user minta "cek modul delivery dan laporan, khusus
   untuk laporan, cek juga data2 nya, apakah sudah benar semua".
   Bug data-correctness & XSS nyata yang ditemukan dan diperbaiki:

   1. [DATA SALAH, PALING KRITIS] Saldo Kas Kecil yang ditampilkan
      di laporan (report.js renderKas) DAN di top-bar KasModule
      sendiri (_renderBalanceCards) sama-sama pakai formula naif:
      "_saldoAwal GLOBAL + Σ SEMUA transaksi sejak awal waktu" — ini
      MENGABAIKAN koreksi manual Saldo Awal per-bulan
      (saldoAwalSnapshots) yang sudah benar di-cascade oleh
      KasModule._getSaldoAwalForMonth() sejak sesi sebelumnya (fix:
      "saldo akhir bulan X jadi saldo awal bulan X+1"). Begitu admin
      pernah koreksi Saldo Awal utk bulan manapun, DUA angka ini
      (Balance di halaman Kas Kecil, dan Saldo di Laporan Kas) akan
      BERBEDA dari laporan bulanan utk bulan yang sama — dua sumber
      "kebenaran" yang saling bertentangan. Diperbaiki dengan rantai
      cascade yang sama persis (saldo awal bulan ini + Σ transaksi
      BULAN INI saja, bukan all-time).

   2. [DATA SALAH] report.js renderKaryawan(): "Total Gaji/Bulan"
      cuma pakai (e.gaji||e.gajiPokok||0) — DROP total tunjangan utk
      karyawan modern yang gajiPokok+tunjangan terpisah. Bug
      underpay/undercount yang SAMA persis dgn yang sudah diperbaiki
      di employee.js generatePayroll() sesi sebelumnya, cuma di sini
      reimplementasi independen yang tidak ikut ter-fix.

   3. [DATA SALAH] report.js renderTrend(): proyeksi payroll 30/60/90
      hari (monthlyPayroll) punya bug drop-tunjangan yang SAMA.

   4. [LOGIKA SALAH] report.js renderProfitability(): avgLtv di-guard
      oleh `activeCount > 0` tapi pembaginya `list.length` — kalau
      SEMUA customer happen jadi churned/at-risk (activeCount=0) tapi
      list.length>0, Avg LTV salah tampil Rp 0 padahal datanya valid.
      Guard diperbaiki match pembagi (list.length), activeCount yang
      jadi unused dihapus.

   5. [XSS KRITIS, SHARED COMPONENT] Utils.initCombo() di
      utils-extensions.js — komponen combobox pencarian yang dipakai
      di SELURUH app (customer picker, driver picker, item picker,
      dll) — render dropdown via innerHTML TANPA escape nama/label
      sama sekali. Siapa pun yang bisa menanam nama (customer, item,
      driver, dll) dgn payload HTML akan menjalankan script begitu
      user lain mengetik query yang match di combo manapun. 1 fix di
      sini menutup celah utk SEMUA pemanggil di seluruh app.

   6. [XSS TERSIMPAN] delivery.js — driver/PIC/customer/checkpoint
      name di-render mentah di ~15 tempat (card jadwal, form edit
      value="", textarea Catatan — termasuk celah rawtext-breakout
      </textarea> yang sama kelasnya dgn </title> yg ditemukan sesi
      lalu —, tabel summary driver/PIC, anomaly findings, tracking,
      checkpoint manager). Semua sekarang di-escape.

   7. [XSS TERSIMPAN] report.js renderProfitability()/openCustomerDetail():
      nama customer & field master (pic/noHp/jenis/kota) di-render
      mentah di Top10 list, tabel detail, Modal title, dan tombol WA
      share — termasuk 1 titik onclick dual-context (JS-string DALAM
      HTML-attribute) yang cuma di-escape SATU layer (hanya tanda
      kutip tunggal, belum tanda kutip ganda/&) — pola yang sama
      persis dgn yang ditemukan & diperbaiki di menu.js sesi lalu.

   8. [NATIVE DIALOG] 3 window.confirm() di delivery.js (deleteEntry,
      resetWeek, deleteCheckpoint) diganti Modal.confirm().

   Dibuktikan via scratch-test: skenario saldo-awal-snapshot konkret
   (koreksi +Rp 1.000.000 di bulan Februari) membuktikan formula lama
   menghasilkan Rp 1.265.000 sementara formula baru (cascade-aware,
   sama dgn KasModule._getSaldoAwalForMonth) menghasilkan Rp
   2.065.000 — selisih persis sesuai efek koreksi. Payload XSS
   <img onerror=...> pada initCombo juga dibuktikan ternetralisir,
   dgn highlight search tetap berfungsi normal pada label yang sah.

   Jalankan: node tests/delivery-report-audit.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const kas  = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'kas.js'), 'utf8');
const rpt  = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'report.js'), 'utf8');
const dlv  = fs.readFileSync(path.join(__dirname, '..', 'js', 'modules', 'delivery.js'), 'utf8');
const utx  = fs.readFileSync(path.join(__dirname, '..', 'js', 'utils-extensions.js'), 'utf8');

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

console.log('Delivery + Laporan — Audit Komprehensif\n');

/* ---- 1. Saldo Kas Kecil cascade fix (kas.js + report.js) ---- */
test('kas.js _renderBalanceCards(): balance pakai saldo awal bulan ini (cascade), bukan _saldoAwal global + all-time', () => {
  assert.strictEqual(/const saldoAwalBulan = _getSaldoAwalForMonth\(todayYM\)\.value;/.test(kas), true,
    '_renderBalanceCards belum pakai _getSaldoAwalForMonth utk balance');
  assert.strictEqual(/const balance   = saldoAwalBulan \+ totalMasukBulan - totalKeluarBulan;/.test(kas), true,
    '_renderBalanceCards balance belum dihitung dari bulan ini saja (cascade-aware)');
});

test('report.js renderKas(): saldo pakai rantai cascade saldoAwalSnapshots, bukan formula naif all-time', () => {
  assert.strictEqual(/const saldoAwalSnapshots = \(_cfg && _cfg\.saldoAwalSnapshots/.test(rpt), true,
    'renderKas belum baca saldoAwalSnapshots dari settings');
  assert.strictEqual(/const saldo = saldoAwalBulanIni \+ totalMasukBulanIni - totalKeluarBulanIni;/.test(rpt), true,
    'renderKas saldo belum dihitung via rantai cascade bulan ini');
});

/* ---- 2 & 3. Tunjangan drop bug (report.js, 2 lokasi independen) ---- */
test('report.js renderKaryawan(): totalGaji termasuk tunjangan (gajiPokok+tunjangan), bukan cuma gaji||gajiPokok', () => {
  assert.strictEqual(/const gajiPokok = e\.gajiPokok \|\| e\.gaji \|\| 0;\s*\n\s*const tunjangan = e\.gajiPokok \? \(e\.tunjangan \|\| 0\) : 0;\s*\n\s*return s \+ gajiPokok \+ tunjangan;/.test(rpt), true,
    'renderKaryawan totalGaji belum termasuk tunjangan');
});

test('report.js renderTrend(): monthlyPayroll (proyeksi cash flow) termasuk tunjangan', () => {
  assert.strictEqual(/const gajiPokok = e\.gajiPokok \|\| e\.gaji \|\| 0;\s*\n\s*const tunjangan = e\.gajiPokok \? \(e\.tunjangan \|\| 0\) : 0;\s*\n\s*return s \+ gajiPokok \+ tunjangan;\s*\n\s*\}, 0\);/.test(rpt), true,
    'renderTrend monthlyPayroll belum termasuk tunjangan');
});

/* ---- 4. avgLtv guard mismatch ---- */
test('report.js renderProfitability(): avgLtv guard match pembagi (list.length), activeCount dead code dihapus', () => {
  assert.strictEqual(/const avgLtv        = list\.length > 0 \? totalLtv \/ list\.length : 0;/.test(rpt), true,
    'avgLtv guard belum diperbaiki match list.length');
  assert.strictEqual(/const activeCount/.test(rpt), false, 'activeCount dead code masih ada di report.js');
});

/* ---- 5. Shared initCombo XSS (utils-extensions.js) ---- */
test('utils-extensions.js initCombo(): label di-escape sebelum masuk innerHTML dropdown', () => {
  assert.strictEqual(/const safeLabel = Utils\.esc\(m\.label\);/.test(utx), true, 'initCombo belum escape label');
  assert.strictEqual(/\$\{q\.trim\(\) \? _hl\(q\.trim\(\), safeLabel\) : safeLabel\}/.test(utx), true,
    'initCombo render belum pakai safeLabel yang sudah di-escape');
});

/* ---- 6. delivery.js XSS sweep ---- */
test('delivery.js: textarea Catatan di-escape (cegah </textarea> rawtext-breakout)', () => {
  assert.strictEqual(/<textarea id="dlv-notes" class="form-control" rows="2" placeholder="Opsional\.\.\.">\$\{Utils\.esc\(existing\?\.notes\|\|''\)\}<\/textarea>/.test(dlv), true,
    'textarea Catatan belum di-escape');
});

test('delivery.js: form value="" customer/driver di-escape (attribute-breakout)', () => {
  assert.strictEqual(/value="\$\{Utils\.esc\(existing\?\.customerName\|\|''\)\}" autocomplete="off">/.test(dlv), true, 'form customer value belum di-escape');
  assert.strictEqual(/value="\$\{Utils\.esc\(existing\?\.driverName\|\|''\)\}" autocomplete="off">/.test(dlv), true, 'form driver value belum di-escape');
});

test('delivery.js: nama driver/PIC di kartu jadwal & tabel summary di-escape', () => {
  assert.strictEqual(/\$\{Utils\.esc\(_custShort\(entry\.customerName\)\)\}/.test(dlv), true, 'card customer name belum di-escape');
  const picSpan = /\$\{Utils\.esc\(name\)\}<\/span>/.test(dlv);
  assert.strictEqual(picSpan, true, 'card PIC name belum di-escape');
});

test('delivery.js: anomaly findings (unassigned/pastDue/lowCompletion/paxOutlier) escape nama di construction time', () => {
  assert.strictEqual(/Customer: \$\{Utils\.esc\(\[\.\.\.new Set/.test(dlv), true, 'finding unassigned belum escape nama customer');
  assert.strictEqual(/title: `Pengantaran lewat tanggal: \$\{Utils\.esc\(e\.customerName\|\|'-'\)\}`/.test(dlv), true, 'finding pastDue belum escape nama customer');
  assert.strictEqual(/title: `Driver completion rate rendah: \$\{Utils\.esc\(drvName\)\}`/.test(dlv), true, 'finding lowCompletion belum escape nama driver');
  assert.strictEqual(/title: `Pax tidak wajar: \$\{Utils\.esc\(cust\)\}`/.test(dlv), true, 'finding paxOutlier belum escape nama customer');
});

test('delivery.js: tracking & checkpoint manager (nama driver/checkpoint) di-escape', () => {
  assert.strictEqual(/Aktif — \$\{Utils\.esc\(activeDrv\?\.nama\|\|''\)\}<\/span>/.test(dlv), true, 'activeDrv nama belum di-escape');
  assert.strictEqual(/<td style="font-weight:600">\$\{Utils\.esc\(cp\.nama\)\}<\/td>/.test(dlv), true, 'checkpoint manager nama belum di-escape');
  assert.strictEqual(/<td>\$\{Utils\.esc\(l\.nearestName\|\|'-'\)\}<\/td>/.test(dlv), true, 'tracking log nearestName belum di-escape');
});

test('delivery.js: TIDAK ada lagi window.confirm() native', () => {
  assert.strictEqual(/[^.]confirm\(/.test(dlv), false, 'masih ada confirm() native di delivery.js');
});

test('delivery.js: deleteEntry/resetWeek/deleteCheckpoint pakai Modal.confirm()', () => {
  assert.strictEqual(/title: 'Hapus Delivery', message: 'Hapus delivery ini\?'/.test(dlv), true, 'deleteEntry belum pakai Modal.confirm');
  assert.strictEqual(/title: 'Reset Jadwal Minggu Ini'/.test(dlv), true, 'resetWeek belum pakai Modal.confirm');
  assert.strictEqual(/title: 'Hapus Checkpoint', message: 'Hapus checkpoint ini\?'/.test(dlv), true, 'deleteCheckpoint belum pakai Modal.confirm');
});

/* ---- 7. report.js customer-name XSS (Profitability tab) ---- */
test('report.js: Top10 list & detail table escape nama customer (text content + title attr)', () => {
  assert.strictEqual(/title="\$\{Utils\.esc\(c\.name\)\}">\$\{Utils\.esc\(c\.name\)\}<\/span>/.test(rpt), true, 'Top10 list nama belum di-escape');
  assert.strictEqual(/title="\$\{Utils\.esc\(c\.name\)\}">\$\{Utils\.esc\(c\.name\)\}<\/td>/.test(rpt), true, 'detail table nama belum di-escape');
});

test('report.js: onclick openCustomerDetail dual-escape (JS-string + HTML-attribute)', () => {
  assert.strictEqual(/const nameJs = \(c\.name\|\|''\)\.replace\(\/\\\\\/g,'\\\\\\\\'\)\.replace\(\/'\/g,"\\\\'"\)\.replace\(\/&\/g,'&amp;'\)\.replace\(\/"\/g,'&quot;'\);/.test(rpt), true,
    'onclick openCustomerDetail belum dual-escape');
});

test('report.js openCustomerDetail(): Modal title & master fields di-escape', () => {
  assert.strictEqual(/title: `\$\{Icons\.use\('bar-chart',\{size:15\}\)\} Detail Customer: \$\{Utils\.esc\(customerName\)\}`,/.test(rpt), true, 'Modal title belum di-escape');
  assert.strictEqual(/\$\{Utils\.esc\(master\?\.pic \|\| '—'\)\}/.test(rpt), true, 'master.pic belum di-escape');
});

test('report.js: tombol WA share escape master.pic/noHp/customerName (dual-context)', () => {
  assert.strictEqual(/const jsEsc = s => String\(s\|\|''\)\.replace/.test(rpt), true, 'WA share belum punya helper jsEsc dual-escape');
});

test('report.js printProfitability(): nama customer di-escape di print window', () => {
  assert.strictEqual(/<td>\$\{Utils\.esc\(c\.name\)\}<\/td>/.test(rpt), true, 'printProfitability nama belum di-escape');
});

console.log(`\n${passed} test lulus.`);
