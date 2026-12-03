/* ============================================================
   BECCA V2.0 — Automated test: migrasi emoji → SVG icon (batch 2)
   ============================================================
   Lanjutan dari tests/icons-migration.test.js (delivery.js + order.js).
   Batch ini meng-cover sisa 7 modul "menengah" yg disetujui user:
   task.js, po-belanja-pasar.js, invoice.js, po.js, ap.js, report.js,
   plus perbaikan terpusat di js/ui/modal.js (Modal.confirm icon) dan
   js/ui/icons.js (rotate-ccw + style vertical-align baru).

   Prinsip yang dipegang (sama seperti batch 1, lihat header file itu
   untuk detail lengkap). Tambahan yang ditemukan di batch ini:
   - <option> tag TIDAK bisa render nested SVG/HTML — hanya plain text.
     Emoji di dalam <option> (invoice.js status filter, ap.js status
     filter/select) WAJIB dibiarkan mentah.
   - Konten yang akan di-clone atau di-tulis ulang ke window print
     terpisah (window.open + document.write / cloneNode().outerHTML)
     TIDAK punya akses ke <symbol> sprite yang di-inject Icons._inject()
     ke document.body utama — Icons.use() di situ akan render svg
     kosong/rusak. Emoji di jalur print (invoice.js _openInvPrintWin,
     po.js printAnggaran, ap.js printVAP/#vap-print-area, report.js
     printProfitability) WAJIB dibiarkan mentah.
   - set(id, txt) yang pakai el.textContent (bukan innerHTML) TIDAK
     bisa render SVG — akan tampil sbg teks mentah "<svg...". Emoji di
     po.js set('po-f-selisih', ...) WAJIB dibiarkan mentah.
   - Payload Push.sendToUser/_notifyInvUsers (native OS notification)
     WAJIB dibiarkan mentah — sama seperti toast Notify.* di batch 1.

   Jalankan: node tests/icons-migration-2.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const icons = read('js/ui/icons.js');
const modal = read('js/ui/modal.js');
const task  = read('js/modules/task.js');
const bp    = read('js/modules/po-belanja-pasar.js');
const inv   = read('js/modules/invoice.js');
const po    = read('js/modules/po.js');
const ap    = read('js/modules/ap.js');
const rpt   = read('js/modules/report.js');
const ord   = read('js/modules/order.js');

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

console.log('Icons — Migrasi emoji→SVG batch 2 (task/po-belanja-pasar/invoice/po/ap/report + modal/icons)\n');

/* ---- icons.js: semua icon yg dipakai di 9 modul scope benar2 terdaftar ---- */
test('icons.js: semua nama icon yang dipanggil Icons.use() di seluruh modul scope terdaftar di PATHS', () => {
  const match = icons.match(/const PATHS = \{([\s\S]*?)\n  \};/);
  assert.ok(match, 'PATHS object tidak ditemukan');
  const registered = new Set();
  const nameRe = /^\s*'?([a-zA-Z0-9-]+)'?:\s*'/gm;
  let m;
  while ((m = nameRe.exec(match[1]))) registered.add(m[1]);

  const files = { task, bp, inv, po, ap, rpt, ord, modal };
  const used = new Set();
  Object.values(files).forEach(src => {
    const ur = /Icons\.use\(\s*'([a-zA-Z0-9-]+)'/g;
    let mm;
    while ((mm = ur.exec(src))) used.add(mm[1]);
  });
  const missing = [...used].filter(u => !registered.has(u));
  assert.deepStrictEqual(missing, [], `icon dipakai tapi belum terdaftar di PATHS: ${missing.join(', ')}`);
  assert.ok(used.size >= 20, `harapkan cukup banyak icon unik dipakai di batch ini, hanya ditemukan ${used.size}`);
});

test('icons.js: rotate-ccw terdaftar & svg wrapper punya style vertical-align:middle;flex-shrink:0', () => {
  assert.strictEqual(/'rotate-ccw':\s*'/.test(icons), true, 'icon rotate-ccw tidak ditemukan');
  assert.strictEqual(/style="vertical-align:middle;flex-shrink:0"/.test(icons), true, 'style vertical-align belum ditambahkan ke use()');
});

/* ---- modal.js: Modal.confirm() pakai Icons.use, bukan emoji 🗑/⚠️ hardcoded ---- */
test('modal.js: Modal.confirm() icon badge pakai Icons.use(trash/alert-triangle), bukan emoji mentah', () => {
  assert.strictEqual(/const icon = Icons\.use\(opts\.danger \? 'trash' : 'alert-triangle'/.test(modal), true,
    'Modal.confirm icon belum pakai Icons.use');
  assert.strictEqual(/const icon = opts\.danger \? '🗑' : '⚠️';/.test(modal), false,
    'Modal.confirm masih punya emoji hardcoded lama');
});

/* ---- task.js: tab labels, urgent badge, assignee/deadline, reopen/restore, hapus ---- */
test('task.js: tab labels (Board/Arsip/Terlambat) pakai Icons.use(folder/package/alert-triangle)', () => {
  assert.strictEqual(/Icons\.use\('folder',\{size:13\}\)\} Board/.test(task), true, 'tab Board belum pakai Icons.use folder');
  assert.strictEqual(/Icons\.use\('package',\{size:13\}\)\} Arsip/.test(task), true, 'tab Arsip belum pakai Icons.use package');
  assert.strictEqual(/Icons\.use\('alert-triangle',\{size:13\}\)\} Terlambat/.test(task), true, 'tab Terlambat belum pakai Icons.use alert-triangle');
});

test('task.js: Reopen/Restore button pakai Icons.use(rotate-ccw), Hapus pakai trash', () => {
  const reopenRestore = task.match(/Icons\.use\('rotate-ccw',\{size:10\}\)\} (Reopen|Restore)/g) || [];
  assert.strictEqual(reopenRestore.length, 2, `harapkan 2 pemakaian rotate-ccw (Reopen+Restore), ditemukan ${reopenRestore.length}`);
  assert.strictEqual(/Icons\.use\('trash',\{size:10\}\)\} Hapus/.test(task), true, 'tombol Hapus task belum pakai Icons.use trash');
});

test('task.js: TIDAK migrasi toast/push/WA plain-text (🚨/📋/🔴🟡🟢/🔗 di _waText & Notify & Push tetap mentah)', () => {
  assert.strictEqual(/t\.urgent \? '🚨 Task ditandai URGENT!'/.test(task), true, 'toast urgent harusnya tetap emoji mentah (plain-text toast)');
  assert.strictEqual(/title: '📋 Task Baru: '/.test(task), true, 'push notif title harusnya tetap emoji mentah (native OS notif)');
  assert.strictEqual(/PRIO_LBL\s*=\s*\{\s*high:'🔴 High'/.test(task), true, 'WA plain-text PRIO_LBL harusnya tetap emoji mentah');
});

/* ---- po-belanja-pasar.js: cart/alert-triangle/x/calendar ---- */
test('po-belanja-pasar.js: periode label pakai Icons.use(cart), DUPLIKAT badge pakai alert-triangle, delete pakai x', () => {
  const cartCount = (bp.match(/Icons\.use\('cart',\{size:1[23]\}\)/g) || []).length;
  assert.ok(cartCount >= 3, `harapkan >=3 pemakaian Icons.use cart (list/step3/step4/conflict), ditemukan ${cartCount}`);
  assert.strictEqual(/Icons\.use\('alert-triangle',\{size:9\}\)\} DUPLIKAT/.test(bp), true, 'badge DUPLIKAT belum pakai Icons.use alert-triangle');
  assert.strictEqual(/title="Hapus form ini"[\s\S]{0,400}>\$\{Icons\.use\('x',\{size:12\}\)\}<\/button>/.test(bp), true, 'tombol delete form belum pakai Icons.use x');
  assert.strictEqual(/Icons\.use\('calendar',\{size:9\}\)\}/.test(bp), true, 'item-sub tanggal belum pakai Icons.use calendar');
});

/* ---- invoice.js: statusBadge, tabs, dan <option>/print-window exceptions ---- */
test('invoice.js: _statusBadge() pakai Icons.use(check/clock/alert-triangle), bukan ✓/⏱/⚠ mentah', () => {
  assert.strictEqual(/function _statusBadge\(inv\) \{[\s\S]{0,600}Icons\.use\('check',\{size:10\}\)[\s\S]{0,400}Icons\.use\('clock',\{size:10\}\)/.test(inv), true,
    '_statusBadge belum pakai Icons.use check/clock');
});

test('invoice.js: 4 tab label (Daftar AR/Summary/Overdue/Soon Due) pakai Icons.use()', () => {
  assert.strictEqual(/Icons\.use\('clipboard',\{size:1[0-9]\}\)\} Daftar AR/.test(inv), true, 'tab Daftar AR belum migrasi');
  assert.strictEqual(/Icons\.use\('bar-chart',\{size:1[0-9]\}\)\} Summary Bulanan/.test(inv), true, 'tab Summary Bulanan belum migrasi');
  assert.strictEqual(/Icons\.use\('alert-triangle',\{size:1[0-9]\}\)\} Overdue/.test(inv), true, 'tab Overdue belum migrasi');
  assert.strictEqual(/Icons\.use\('bell',\{size:1[0-9]\}\)\} Soon Due/.test(inv), true, 'tab Soon Due belum migrasi');
});

test('invoice.js: <option> status filter TETAP emoji mentah (option tag tidak render nested svg)', () => {
  assert.strictEqual(/<option value="Paid"[^>]*>✓ Lunas<\/option>/.test(inv), true, 'option Paid semestinya tetap emoji mentah ✓');
  assert.strictEqual(/<option value="Unpaid"[^>]*>⏱ Belum Bayar<\/option>/.test(inv), true, 'option Unpaid semestinya tetap emoji mentah ⏱');
  assert.strictEqual(/<option value="Overdue"[^>]*>⚠ Overdue<\/option>/.test(inv), true, 'option Overdue semestinya tetap emoji mentah ⚠');
});

test('invoice.js: konten _openInvPrintWin (print window terpisah) TETAP emoji mentah (tidak punya akses sprite)', () => {
  const printFnMatch = inv.match(/function _openInvPrintWin\([\s\S]*?\n  \}\n/);
  assert.ok(printFnMatch, '_openInvPrintWin tidak ditemukan');
  assert.strictEqual(/📞/.test(printFnMatch[0]), true, 'print header phone semestinya tetap emoji mentah 📞 (bukan Icons.use)');
  assert.strictEqual(/🖨 Print \/ Save PDF/.test(printFnMatch[0]), true, 'print button semestinya tetap emoji mentah 🖨');
});

/* ---- po.js: Request Barang mail, Setujui/Tolak check/x, print window exception ---- */
test('po.js: header Request Barang pakai Icons.use(mail), tombol Setujui/Tolak pakai check/x', () => {
  assert.strictEqual(/Icons\.use\('mail',\{size:13\}\)\} Request Barang/.test(po), true, 'header Request Barang belum migrasi');
  assert.strictEqual(/Icons\.use\('check',\{size:12\}\)\} Setujui → Belanja Pasar/.test(po), true, 'tombol Setujui belum migrasi');
  assert.strictEqual(/Icons\.use\('x',\{size:12\}\)\} Tolak/.test(po), true, 'tombol Tolak belum migrasi');
});

test('po.js: _notifyInvUsers (push notif) & printAnggaran (print window) TETAP emoji mentah', () => {
  assert.strictEqual(/_notifyInvUsers\('✅ Request Disetujui'/.test(po), true, 'push notif approve semestinya tetap emoji mentah');
  assert.strictEqual(/_notifyInvUsers\('❌ Request Ditolak'/.test(po), true, 'push notif reject semestinya tetap emoji mentah');
  const printFnMatch = po.match(/function printAnggaran\([\s\S]*?\n  \}\n/);
  assert.ok(printFnMatch, 'printAnggaran tidak ditemukan');
  assert.strictEqual(/✓ Confirmed by/.test(printFnMatch[0]), true, 'print anggaran confirmed-by semestinya tetap emoji mentah ✓');
});

test('po.js: set(\'po-f-selisih\', ...) pakai textContent — TETAP emoji mentah, bukan Icons.use', () => {
  assert.strictEqual(/set\('po-f-selisih', selisih===0\?'Rp 0 ✓'/.test(po), true,
    'po-f-selisih set() via textContent semestinya tetap emoji mentah (Icons.use akan tampil sbg teks mentah di textContent)');
});

/* ---- ap.js: tab buttons, option tags, vap-print-area exception ---- */
test('ap.js: 4 tab AP (Transaksi/Payment/Summary/Supplier) pakai Icons.use()', () => {
  assert.strictEqual(/Icons\.use\('clipboard',\{size:12\}\)\} Transaksi AP/.test(ap), true, 'tab Transaksi AP belum migrasi');
  assert.strictEqual(/Icons\.use\('credit-card',\{size:12\}\)\} Vendor AP Payment/.test(ap), true, 'tab Vendor AP Payment belum migrasi');
  assert.strictEqual(/Icons\.use\('bar-chart',\{size:12\}\)\} Summary/.test(ap), true, 'tab Summary belum migrasi');
  assert.strictEqual(/Icons\.use\('briefcase',\{size:12\}\)\} Supplier/.test(ap), true, 'tab Supplier belum migrasi');
});

test('ap.js: <option> status filter TETAP emoji mentah', () => {
  assert.strictEqual(/<option value="LUNAS">✅ Lunas<\/option>/.test(ap), true, 'option LUNAS semestinya tetap emoji mentah');
  assert.strictEqual(/<option value="BELUM">⏳ Belum Bayar<\/option>/.test(ap), true, 'option BELUM semestinya tetap emoji mentah');
});

test('ap.js: konten yang di-clone utk printVAP (#vap-print-area) TETAP emoji mentah (clone tidak bawa sprite)', () => {
  assert.strictEqual(/\+'<span>🏦 '\+Utils\.esc\(sup\.bank\)\+'<\/span>'/.test(ap), true,
    'bank span dalam vap-print-area semestinya tetap emoji mentah 🏦 (akan ikut di-clone utk print, sprite tidak ikut)');
  assert.strictEqual(/<span>📅 \$\{periodeLabel\}<\/span>/.test(ap), true,
    'periode span dalam vap-print-area semestinya tetap emoji mentah 📅');
});

test('ap.js: edit/delete row button & inline commit/cancel pakai Icons.use()', () => {
  assert.strictEqual(/Icons\.use\('edit',\{size:11\}\)/.test(ap), true, 'tombol edit AP row belum migrasi');
  assert.strictEqual(/Icons\.use\('trash',\{size:11\}\)/.test(ap), true, 'tombol delete AP row belum migrasi');
  assert.strictEqual(/Icons\.use\('check',\{size:11\}\)\+'<\/button>'/.test(ap), true, 'tombol commit inline-edit belum migrasi');
  assert.strictEqual(/Icons\.use\('x',\{size:11\}\)\+'<\/button>'/.test(ap), true, 'tombol cancel inline-edit belum migrasi');
});

/* ---- report.js: tab buttons, KPI icon fields, printProfitability exception ---- */
test('report.js: 5 tab laporan pakai Icons.use()', () => {
  assert.strictEqual(/Icons\.use\('trending-up',\{size:12\}\)\} Trend 12 Bulan/.test(rpt), true, 'tab Trend belum migrasi');
  assert.strictEqual(/Icons\.use\('diamond',\{size:12\}\)\} Profitability/.test(rpt), true, 'tab Profitability belum migrasi');
  assert.strictEqual(/Icons\.use\('credit-card',\{size:12\}\)\} Laporan Kas/.test(rpt), true, 'tab Laporan Kas belum migrasi');
  assert.strictEqual(/Icons\.use\('clipboard',\{size:12\}\)\} Laporan Order/.test(rpt), true, 'tab Laporan Order belum migrasi');
  assert.strictEqual(/Icons\.use\('users',\{size:12\}\)\} Laporan Karyawan/.test(rpt), true, 'tab Laporan Karyawan belum migrasi');
});

test('report.js: KPI icon field (object literal) pakai Icons.use(), bukan string emoji mentah', () => {
  assert.strictEqual(/icon:Icons\.use\('credit-card',\{size:14\}\)/.test(rpt), true, 'KPI Saldo Kas Kecil belum migrasi');
  assert.strictEqual(/icon:Icons\.use\('trending-up',\{size:14\}\)/.test(rpt), true, 'KPI Total Masuk belum migrasi');
  assert.strictEqual(/icon:Icons\.use\('trending-down',\{size:14\}\)/.test(rpt), true, 'KPI Total Keluar belum migrasi');
});

test('report.js: _segmentBadge() pakai Icons.use(diamond/check/alert-triangle/user-x), bukan emoji mentah', () => {
  assert.strictEqual(/vip:\s*\{ label:`\$\{Icons\.use\('diamond',\{size:10\}\)\} VIP`/.test(rpt), true, 'segment VIP belum migrasi');
  assert.strictEqual(/churned:\s*\{ label:`\$\{Icons\.use\('user-x',\{size:10\}\)\} Churned`/.test(rpt), true, 'segment Churned belum migrasi');
});

test('report.js: printProfitability() (print window terpisah) TETAP emoji mentah', () => {
  const printFnMatch = rpt.match(/function printProfitability\([\s\S]*?\n  \}\n/);
  assert.ok(printFnMatch, 'printProfitability tidak ditemukan');
  assert.strictEqual(/💎 VIP/.test(printFnMatch[0]), true, 'print profitability seg-card VIP semestinya tetap emoji mentah');
  assert.strictEqual(/💀 Churned/.test(printFnMatch[0]), true, 'print profitability seg-card Churned semestinya tetap emoji mentah');
});

/* ---- order.js: ✓INV badge (deferred low-priority di batch 1, diselesaikan di batch 2) ---- */
test('order.js: badge ✓INV pakai Icons.use(check), bukan dingbat mentah', () => {
  assert.strictEqual(/\$\{Icons\.use\('check',\{size:9\}\)\}INV<\/span>/.test(ord), true, 'badge INV belum pakai Icons.use check');
});

console.log(`\n${passed} test lulus.`);
