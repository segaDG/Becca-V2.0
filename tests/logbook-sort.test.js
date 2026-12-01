/* ============================================================
   BECCA V2.0 — Automated test: urutan sort Logbook karyawan
   ============================================================
   Duplikasi murni (logika saja) dari sort block di
   js/modules/employee.js:_renderLogRows(). Kalau sort logic di source
   berubah, update juga fungsi ini supaya test tetap mewakili perilaku
   nyata.

   Jalankan: node tests/logbook-sort.test.js
   ============================================================ */

const assert = require('assert');

function sortLogs(logs) {
  return logs
    .map((l, idx) => ({ l, idx }))
    .sort((a, b) => {
      const dateCmp = (b.l.tanggal||b.l.tgl||'').localeCompare(a.l.tanggal||a.l.tgl||'');
      return dateCmp !== 0 ? dateCmp : b.idx - a.idx;
    })
    .map(x => x.l);
}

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

console.log('Logbook — urutan sort (tanggal desc, tie-break: baru ditambah di atas)\n');

test('tanggal beda: yang lebih baru di atas', () => {
  const logs = [
    { nama: 'A', tgl: '2026-11-30' },
    { nama: 'B', tgl: '2026-12-01' },
  ];
  const out = sortLogs(logs);
  assert.strictEqual(out[0].nama, 'B');
  assert.strictEqual(out[1].nama, 'A');
});

test('tanggal SAMA, entri ditambah belakangan (index lebih tinggi) harus di ATAS grup itu', () => {
  // Persis skenario yang dilaporkan: Enja/Munawar/Umad/Abdul (idx 0-3, sudah
  // ada duluan) lalu Nurdin baru di-push belakangan (idx 4), semua tgl sama.
  const logs = [
    { nama: 'Enja',         tgl: '2026-12-01' },
    { nama: 'Munawar',      tgl: '2026-12-01' },
    { nama: 'Umad Jaelani', tgl: '2026-12-01' },
    { nama: 'Abdul Maksum', tgl: '2026-12-01' },
    { nama: 'Nurdin',       tgl: '2026-12-01' }, // baru di-push, idx=4 (paling tinggi)
  ];
  const out = sortLogs(logs);
  assert.strictEqual(out[0].nama, 'Nurdin', 'Nurdin (idx tertinggi) harus di posisi [0], malah di: ' + out.map(o=>o.nama).join(','));
});

test('campuran: beberapa tanggal, beberapa sama — urutan akhir harus benar', () => {
  const logs = [
    { nama: 'Lama-1',  tgl: '2026-11-01' },
    { nama: 'Sama-1',  tgl: '2026-12-01' },
    { nama: 'Sama-2',  tgl: '2026-12-01' },
    { nama: 'Lama-2',  tgl: '2026-11-15' },
    { nama: 'Sama-3-baru', tgl: '2026-12-01' }, // idx=4, paling baru di grup 12-01
  ];
  const out = sortLogs(logs);
  const names = out.map(o => o.nama);
  assert.deepStrictEqual(names, ['Sama-3-baru', 'Sama-2', 'Sama-1', 'Lama-2', 'Lama-1'],
    'Urutan aktual: ' + names.join(','));
});

test('field tanggal pakai `tanggal` bukan `tgl` — tetap harus jalan', () => {
  const logs = [
    { nama: 'X', tanggal: '2026-12-01' },
    { nama: 'Y', tanggal: '2026-12-02' },
  ];
  const out = sortLogs(logs);
  assert.strictEqual(out[0].nama, 'Y');
});

console.log(`\n${passed} test lulus.`);

// ── Test tambahan: simulasi urutan kejadian NYATA ──
// init() juga sort _logs (tanpa tie-break) setiap fetch awal — pastikan
// kombinasi "sort awal tanpa tiebreak" + "push entri baru" + "sort render
// dengan tiebreak" tetap menghasilkan urutan yang benar, bukan cuma sort
// render-nya doang yang diuji terpisah.
function initSort(logs) {
  return [...logs].sort((a,b)=>((b.tanggal||b.tgl||'')).localeCompare((a.tanggal||a.tgl||'')));
}

test('simulasi penuh: init-sort (tanpa tiebreak) lalu push baru lalu render-sort (dgn tiebreak)', () => {
  let logs = [
    { nama: 'Enja',         tgl: '2026-12-01' },
    { nama: 'Munawar',      tgl: '2026-12-01' },
    { nama: 'Umad Jaelani', tgl: '2026-12-01' },
    { nama: 'Abdul Maksum', tgl: '2026-12-01' },
    { nama: 'Lama',         tgl: '2026-11-01' },
  ];
  logs = initSort(logs); // simulasi hard refresh / init()
  logs.push({ nama: 'Nurdin', tgl: '2026-12-01' }); // simulasi _logs.push(savedLog)
  const out = sortLogs(logs); // simulasi _renderLogRows()
  assert.strictEqual(out[0].nama, 'Nurdin', 'Nurdin harus di posisi [0], aktual: ' + out.map(o=>o.nama).join(','));
});
