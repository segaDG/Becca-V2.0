/* ============================================================
   BECCA V2.0 — Automated test: migrasi emoji→SVG icon (batch 3)
   ============================================================
   Scope sesi ini (beda dari batch 1 & 2): user minta khusus EMOJI
   DI SUB-TAB pada modul dashboard, inventory, karyawan (employee),
   daily order, dan menu — dengan aturan: pakai Icons.use() kalau ada
   icon yang proper, HAPUS SAJA emoji-nya kalau tidak ada match yang
   cocok (jangan paksa pakai icon yang tidak proper).

   Emoji yang DIHAPUS (bukan diganti icon) karena tidak ada match proper:
   - inventory.js: 🔢 "Stok Opname" (tidak ada icon kalkulator/angka)
   - employee.js: 🪪 "Employee Card" (tidak ada icon ID card)
   - daily-order.js: ⚖️ "Cek Selisih" (tidak ada icon timbangan)
   - menu.js: 🍳 "Menu Generator" (tidak ada icon masak/cooking)

   Untuk modul dashboard, user klarifikasi bukan sub-tab (dashboard
   tidak punya sub-tab) tapi ICON PADA CARD-nya — badge/lencana ikon
   di header tiap card widget dashboard. Modal popup yang dibuka dari
   klik card (drill-down detail) TIDAK termasuk scope ini — hanya
   card yang terlihat langsung di halaman dashboard.

   Jalankan: node tests/icons-migration-3.test.js
   ============================================================ */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const inv  = read('js/modules/inventory.js');
const emp  = read('js/modules/employee.js');
const dord = read('js/modules/daily-order.js');
const menu = read('js/modules/menu.js');
const dash = read('js/modules/dashboard.js');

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

console.log('Icons — Migrasi emoji→SVG batch 3 (sub-tab: inventory/employee/daily-order/menu + dashboard card)\n');

/* ---- inventory.js sub-tabs ---- */
test('inventory.js: 6 dari 7 sub-tab pakai Icons.use(), "Stok Opname" emoji dihapus tanpa pengganti', () => {
  assert.strictEqual(/Icons\.use\('package',\{size:12\}\)\} Stok Barang/.test(inv), true, 'tab Stok Barang belum migrasi');
  assert.strictEqual(/Icons\.use\('clipboard',\{size:12\}\)\} Activity Line/.test(inv), true, 'tab Activity Line belum migrasi');
  assert.strictEqual(/Icons\.use\('alert-triangle',\{size:12\}\)\} Stok Menipis/.test(inv), true, 'tab Stok Menipis belum migrasi');
  assert.strictEqual(/Icons\.use\('bar-chart',\{size:12\}\)\} Laporan Bulanan/.test(inv), true, 'tab Laporan Bulanan belum migrasi');
  assert.strictEqual(/Icons\.use\('trending-up',\{size:12\}\)\} Summary/.test(inv), true, 'tab Summary belum migrasi');
  assert.strictEqual(/Icons\.use\('mail',\{size:12\}\)\} Request Barang/.test(inv), true, 'tab Request Barang belum migrasi');
  assert.strictEqual(/switchTab\('opname'\)">Stok Opname<\/button>/.test(inv), true, 'tab Stok Opname harusnya tanpa icon/emoji (🔢 tidak ada match proper)');
  assert.strictEqual(/🔢/.test(inv), false, 'emoji 🔢 masih ada di inventory.js');
});

/* ---- employee.js sub-tabs ---- */
test('employee.js: 6 dari 7 sub-tab pakai Icons.use(), "Employee Card" emoji dihapus tanpa pengganti', () => {
  assert.strictEqual(/Icons\.use\('users',\{size:12\}\)\} Data Karyawan/.test(emp), true, 'tab Data Karyawan belum migrasi');
  assert.strictEqual(/Icons\.use\('clipboard',\{size:12\}\)\} Logbook/.test(emp), true, 'tab Logbook belum migrasi');
  assert.strictEqual(/Icons\.use\('calendar',\{size:12\}\)\} Absensi/.test(emp), true, 'tab Absensi belum migrasi');
  assert.strictEqual(/Icons\.use\('credit-card',\{size:12\}\)\} Payroll/.test(emp), true, 'tab Payroll belum migrasi');
  assert.strictEqual(/Icons\.use\('clock',\{size:12\}\)\} Jadwal Shift/.test(emp), true, 'tab Jadwal Shift belum migrasi');
  assert.strictEqual(/Icons\.use\('folder',\{size:12\}\)\} Arsip/.test(emp), true, 'tab Arsip belum migrasi');
  assert.strictEqual(/switchTab\('card'\)">Employee Card<\/button>/.test(emp), true, 'tab Employee Card harusnya tanpa icon/emoji (🪪 tidak ada match proper)');
  // Catatan: 🪪 masih dipakai di tempat lain (badge KTP, dll) — itu di luar scope
  // permintaan ini (khusus sub-tab), jadi TIDAK di-assert zero di seluruh file.
});

/* ---- daily-order.js sub-tabs ---- */
test('daily-order.js: 3 dari 4 sub-tab pakai Icons.use(), "Cek Selisih" emoji dihapus tanpa pengganti', () => {
  assert.strictEqual(/\{id:'form',\s*label:`\$\{Icons\.use\('clipboard',\{size:12\}\)\} Form Produksi`\}/.test(dord), true, 'tab Form Produksi belum migrasi');
  assert.strictEqual(/\{id:'analysis', label:`\$\{Icons\.use\('bar-chart',\{size:12\}\)\} Data Analysis`\}/.test(dord), true, 'tab Data Analysis belum migrasi');
  assert.strictEqual(/\{id:'summary',  label:`\$\{Icons\.use\('calendar',\{size:12\}\)\} Summary`\}/.test(dord), true, 'tab Summary belum migrasi');
  assert.strictEqual(/\{id:'selisih',\s*label:'Cek Selisih'\}/.test(dord), true, 'tab Cek Selisih harusnya tanpa icon/emoji (⚖️ tidak ada match proper)');
  assert.strictEqual(/⚖/.test(dord), false, 'emoji ⚖️ masih ada di daily-order.js');
});

/* ---- menu.js sub-tabs ---- */
test('menu.js: 2 dari 3 sub-tab pakai Icons.use(), "Menu Generator" emoji dihapus tanpa pengganti', () => {
  assert.strictEqual(/switchTab\('generator'\)">Menu Generator<\/button>/.test(menu), true, 'tab Menu Generator harusnya tanpa icon/emoji (🍳 tidak ada match proper)');
  assert.strictEqual(/Icons\.use\('folder',\{size:12\}\)\} Menu Library/.test(menu), true, 'tab Menu Library belum migrasi');
  assert.strictEqual(/Icons\.use\('users',\{size:12\}\)\} Grup Menu/.test(menu), true, 'tab Grup Menu belum migrasi');
  assert.strictEqual(/🍳/.test(menu), false, 'emoji 🍳 masih ada di menu.js');
});

/* ---- dashboard.js: icon badge pada card dihapus (bukan sub-tab, dashboard tidak punya tab) ---- */
test('dashboard.js: icon badge pada card At Risk/Churned/Growth/Kas/Stok/Hutang dihapus semua', () => {
  assert.strictEqual(/const card = \(title, color, list, listKey\) => \{/.test(dash), true, 'fungsi card() helper belum disederhanakan (icon param belum dihapus)');
  assert.strictEqual(/card\('At Risk · 30-60 hari', '#f59e0b', atRisk, 'atRisk'\)/.test(dash), true, 'call card() At Risk belum bersih dari emoji/icon arg');
  assert.strictEqual(/card\('Churned · >60 hari', '#ef4444', churned, 'churned'\)/.test(dash), true, 'call card() Churned belum bersih dari emoji/icon arg');
  assert.strictEqual(/<div style="font-size:14px;font-weight:700;color:var\(--text\)">Customer Growth<\/div>/.test(dash), true, 'badge icon Customer Growth (👥) belum dihapus');
  assert.strictEqual(/<div class="card-title">Kas Bulanan<\/div>/.test(dash), true, 'title Kas Bulanan masih ada emoji 📊');
  assert.strictEqual(/'<div style="font-size:14px;font-weight:700">Transaksi Kas Terbaru<\/div>'/.test(dash), true, 'badge icon Transaksi Kas Terbaru (💰) belum dihapus');
  assert.strictEqual(/'<div><div style="font-size:14px;font-weight:700">Stok Menipis · Saran PO<\/div>'/.test(dash), true, 'badge icon Stok Menipis (🛒) belum dihapus');
  assert.strictEqual(/'<div style="font-size:14px;font-weight:700">Hutang Karyawan Terbesar<\/div>'/.test(dash), true, 'badge icon Hutang Karyawan (💳) belum dihapus');
  assert.strictEqual(/Top by Revenue \(LTV\)<\/div>/.test(dash) && !/🏆 Top by Revenue/.test(dash), true, 'sub-header Top by Revenue masih ada emoji 🏆');
  assert.strictEqual(/>Buat PO Draft<\/button>' : ''\)/.test(dash), true, 'button Buat PO Draft masih ada emoji ⚡');
  assert.strictEqual(/Semua stok aman<\/div>/.test(dash) && !/Semua stok aman ✅/.test(dash), true, 'empty-state "Semua stok aman" masih ada emoji ✅');
});

test('dashboard.js: KPI stat-card utama (.stat-icon-wrap) dihapus total, CSS orphan ikut dibersihkan', () => {
  assert.strictEqual(/<div class="stat-icon-wrap">\$\{w\.icon\}<\/div>/.test(dash), false, 'stat-icon-wrap div masih dirender di stat-card');
  assert.strictEqual(/\.stat-icon-wrap\{/.test(dash), false, 'CSS .stat-icon-wrap masih ada padahal sudah tidak dipakai (dead code)');
  assert.strictEqual(/<div class="stat-arrow">\$\{arrowSVG\}<\/div>\s*\n\s*<div class="stat-label">/.test(dash), true, 'stat-card harusnya langsung lanjut ke stat-label setelah stat-arrow');
});

test('dashboard.js: Edit Widget modal (settings, bukan card) TETAP pakai w.icon — di luar scope', () => {
  assert.strictEqual(/<span style="font-size:18px">\$\{w\.icon\}<\/span>/.test(dash), true,
    'Edit Widget modal checkbox list semestinya tetap pakai w.icon (ini settings panel, bukan card dashboard)');
});

test('dashboard.js: Modal popup (drill-down detail) TETAP emoji mentah — di luar scope "icon pada card"', () => {
  assert.strictEqual(/title: \(listKey === 'atRisk' \? '⚠️ At Risk Customer' : '💤 Churned Customer'\)/.test(dash), true,
    'Modal title churn detail semestinya tetap emoji mentah (bukan card, tapi modal drill-down)');
  assert.strictEqual(/title: '💰 Detail Transaksi Kas'/.test(dash), true, 'Modal title kas detail semestinya tetap emoji mentah');
  assert.strictEqual(/title: '💳 Detail Karyawan'/.test(dash), true, 'Modal title karyawan detail semestinya tetap emoji mentah');
});

/* ---- Balance check: hapus div wrapper icon tidak boleh ninggalin tag nyangkut ---- */
test('dashboard.js: tag <div> seimbang di seluruh file setelah hapus icon badge (tidak ada tag nyangkut)', () => {
  const opens = (dash.match(/<div/g) || []).length;
  const closes = (dash.match(/<\/div>/g) || []).length;
  assert.strictEqual(opens, closes, `<div> tidak seimbang: ${opens} opens vs ${closes} closes`);
});

console.log(`\n${passed} test lulus.`);
