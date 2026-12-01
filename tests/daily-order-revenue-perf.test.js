/* ============================================================
   BECCA V2.0 — Automated test: konsolidasi _calcRevenue jadi 1 pass
   ============================================================
   Duplikasi murni (logika saja) dari _calcAllShiftRevenue() di
   js/modules/daily-order.js. Kalau formula di source berubah,
   update juga fungsi ini.

   Perf bug yang diperbaiki: _htmlFormProduksi() dulu memanggil
   _calcRevenue(date, shift) 7× per render (1× utk shift aktif +
   6× di dalam _fcpRev utk card "Total Hari Ini") — masing-masing
   scan ulang SELURUH _orders hari itu + resolve customer per
   order dari nol. Sekarang 1 pass menghasilkan revenue semua
   shift sekaligus. Test ini membuktikan hasilnya IDENTIK dengan
   formula per-shift yang lama (OLD, didupilkasi di bawah) untuk
   skenario multi-order multi-customer — jadi konsolidasi ini
   murni soal performa, bukan ganti logika.

   Jalankan: node tests/daily-order-revenue-perf.test.js
   ============================================================ */

const assert = require('assert');

function n(v) { return Number(v) || 0; }

// Formula LAMA — 1 shift per panggilan (persis _calcRevenue sebelum fix)
function calcRevenueOld(orders, customers, date, shift) {
  const dayOrds = orders.filter(o => o.tglOrder === date);
  let total = 0;
  dayOrds.forEach(o => {
    const c = customers.find(x => x.nama === o.namaPerusahaan) || {};
    let gross = 0, qty = 0;
    if (shift === 'S1') {
      gross += n(o.breakfast)*n(c.hargaBreakfast||c.hargaShift1) + n(o.shift1)*n(c.hargaShift1) + n(o.spare1)*n(c.hargaSpare1) + n(o.ot1)*n(c.hargaOT1||c.hargaShift1);
      qty = n(o.breakfast)+n(o.shift1)+n(o.spare1)+n(o.ot1);
    } else if (shift === 'S2') {
      gross += n(o.shift2)*n(c.hargaShift2) + n(o.spare2)*n(c.hargaSpare2) + n(o.ot2)*n(c.hargaOT2||c.hargaShift2) + n(o.shift3)*n(c.hargaShift3) + n(o.spare3)*n(c.hargaSpare3) + n(o.ot3)*n(c.hargaOT3||c.hargaShift3);
      qty = n(o.shift2)+n(o.spare2)+n(o.ot2)+n(o.shift3)+n(o.spare3)+n(o.ot3);
    } else if (shift === 'SNK1') { gross += n(o.snack1)*n(c.hargaSnack1); qty = n(o.snack1); }
    else if (shift === 'SNK2') { gross += n(o.snack2)*n(c.hargaSnack2); qty = n(o.snack2); }
    else if (shift === 'SNK3') { gross += n(o.snack3)*n(c.hargaSnack3); qty = n(o.snack3); }
    else if (shift === 'SNK4') { gross += n(o.snackBerat)*n(c.hargaSnackBerat); qty = n(o.snackBerat); }
    const isSnk = shift.startsWith('SNK');
    const pph = c.pph23 ? Math.round(gross*0.02) : 0;
    const box = isSnk ? 0 : n(c.biayaBox)*qty;
    const other = isSnk ? 0 : n(c.biayaLainnya)*qty;
    total += gross - pph - box - other;
  });
  return total;
}

// Formula BARU — 1 pass, semua shift (persis _calcAllShiftRevenue setelah fix)
function calcAllShiftRevenueNew(orders, customers, date) {
  const result = {S1:0, S2:0, SNK1:0, SNK2:0, SNK3:0, SNK4:0};
  const dayOrds = orders.filter(o => o.tglOrder === date);
  dayOrds.forEach(o => {
    const c = customers.find(x => x.nama === o.namaPerusahaan) || {};
    const pph = (gross) => c.pph23 ? Math.round(gross * 0.02) : 0;
    let g1 = n(o.breakfast)*n(c.hargaBreakfast||c.hargaShift1) + n(o.shift1)*n(c.hargaShift1) + n(o.spare1)*n(c.hargaSpare1) + n(o.ot1)*n(c.hargaOT1||c.hargaShift1);
    const q1 = n(o.breakfast)+n(o.shift1)+n(o.spare1)+n(o.ot1);
    result.S1 += g1 - pph(g1) - n(c.biayaBox)*q1 - n(c.biayaLainnya)*q1;
    let g2 = n(o.shift2)*n(c.hargaShift2) + n(o.spare2)*n(c.hargaSpare2) + n(o.ot2)*n(c.hargaOT2||c.hargaShift2) + n(o.shift3)*n(c.hargaShift3) + n(o.spare3)*n(c.hargaSpare3) + n(o.ot3)*n(c.hargaOT3||c.hargaShift3);
    const q2 = n(o.shift2)+n(o.spare2)+n(o.ot2)+n(o.shift3)+n(o.spare3)+n(o.ot3);
    result.S2 += g2 - pph(g2) - n(c.biayaBox)*q2 - n(c.biayaLainnya)*q2;
    const gs1 = n(o.snack1)*n(c.hargaSnack1);         result.SNK1 += gs1 - pph(gs1);
    const gs2 = n(o.snack2)*n(c.hargaSnack2);         result.SNK2 += gs2 - pph(gs2);
    const gs3 = n(o.snack3)*n(c.hargaSnack3);         result.SNK3 += gs3 - pph(gs3);
    const gs4 = n(o.snackBerat)*n(c.hargaSnackBerat); result.SNK4 += gs4 - pph(gs4);
  });
  return result;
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

console.log('Daily Order — konsolidasi _calcRevenue (1 pass semua shift vs 7x panggilan lama)\n');

const customers = [
  { nama: 'PT A', hargaShift1: 17500, hargaShift2: 18000, hargaSnack1: 5000, biayaBox: 1000, biayaLainnya: 500, pph23: true },
  { nama: 'PT B', hargaBreakfast: 10000, hargaShift3: 16000, hargaSnackBerat: 7000, biayaBox: 0, biayaLainnya: 0, pph23: false },
];
const orders = [
  { tglOrder: '2026-12-01', namaPerusahaan: 'PT A', shift1: 50, snack1: 20 },
  { tglOrder: '2026-12-01', namaPerusahaan: 'PT B', breakfast: 10, shift3: 30, snackBerat: 15 },
  { tglOrder: '2026-12-02', namaPerusahaan: 'PT A', shift1: 100 }, // beda tanggal, tidak boleh ikut
];

test('semua 6 shift menghasilkan nilai IDENTIK dengan formula lama per-shift', () => {
  const allNew = calcAllShiftRevenueNew(orders, customers, '2026-12-01');
  ['S1','S2','SNK1','SNK2','SNK3','SNK4'].forEach(sh => {
    const old = calcRevenueOld(orders, customers, '2026-12-01', sh);
    assert.strictEqual(allNew[sh], old, `shift ${sh}: baru=${allNew[sh]} lama=${old}`);
  });
});

test('tanggal lain tidak ikut tercampur ke hasil', () => {
  const allNew = calcAllShiftRevenueNew(orders, customers, '2026-12-02');
  assert.strictEqual(allNew.S2, 0);
  assert.ok(allNew.S1 > 0, 'tanggal 02 harus tetap punya S1 revenue dari order PT A nya sendiri');
});

test('PPH23 diterapkan benar per customer (PT A kena, PT B tidak)', () => {
  const allNew = calcAllShiftRevenueNew(orders, customers, '2026-12-01');
  // S1 PT A (shift1): gross=50*17500=875000, pph23=2%=17500, box=1000*50=50000, lain=500*50=25000 -> 782500
  // S1 PT B (breakfast, fallback ke hargaBreakfast karena ada): gross=10*10000=100000, pph23=false, box/lain=0 -> 100000
  const expectedS1 = (875000 - 17500 - 50000 - 25000) + 100000;
  assert.strictEqual(allNew.S1, expectedS1);
});

console.log(`\n${passed} test lulus.`);
