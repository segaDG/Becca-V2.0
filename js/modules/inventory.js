/* ============================================
   BECCA V2.0 — Inventory Module
   Depends: db.js, utils.js, modal.js, notify.js, auth.js

   Schemas:
   - InventoryItem (produk/bahan):
     { id, nama, satuan, kategori, stokMin, hargaSatuan, keterangan }
   - InventoryLog (transaksi stok):
     { id, tgl, itemId, itemNama, jenis ('MASUK'|'KELUAR'|'OPNAME'),
       jumlah, stokAkhir, harga, supplier, catatan, createdBy }
============================================ */

if(window.BECCA_DEBUG) console.log('[BECCA] InventoryModule v20260327k loaded');
const InventoryModule = (() => {

  let _lastEditMap = {};  // {rowId: {by, at, ts, type}} — for "Terakhir diedit" tooltip
  let _items      = [];   // master barang
  let _itemLookup = new Map(); // id→item (String keys), always in sync with _items
  let _logs       = [];   // activity line (MASUK/KELUAR only)
  let _opnameLogs = [];   // stok opname (terpisah)
  let _activeTab   = 'stok';
  let _filterKat   = '';
  let _search      = '';
  let _logsLoaded  = false; // false = first paint, show skeleton; true = data fetched (even if empty)
  let _laporanBulan = null; // selected month for laporan tab
  let _opnamePeriod = new Date().toISOString().slice(0,7); // period filter for opname
  let _opnameSearch = ''; // live search query on opname table
  let _opnameDraft  = {}; // itemId → value (string, as typed) — live draft state
  let _opnameAutoMatched = {}; // itemId → true kalau draft diisi via "✓ Sesuai" (bukan diketik manual)
  let _opnameSortField = null; // null = default (kategori lalu nama)
  let _opnameSortDir   = 'asc';
  let _opnameTgl    = new Date().toISOString().slice(0,10);  // tanggal opname
  let _opnameSaveTimer = null;
  let _opnameSyncTimer = null;
  let _opnameDraftRev  = 0; // local revision counter — increment on every change
  let _opnameDraftSavedRev = 0; // last revision saved to DB
  const _OP_DRAFT_LS_KEY = 'becca_opname_draft'; // local fallback only

  // Round to max 2 decimal places (avoids floating-point noise like "30.580000000000005")
  function _r2(n) {
    const x = Math.round((Number(n)||0) * 100) / 100;
    return x % 1 === 0 ? String(x) : x.toFixed(2);
  }

  // Save draft to Supabase (debounced 800ms) + immediate localStorage backup
  function _saveOpnameDraft() {
    try { localStorage.setItem(_OP_DRAFT_LS_KEY, JSON.stringify({ period:_opnamePeriod, tgl:_opnameTgl, draft:_opnameDraft, autoMatched:_opnameAutoMatched })); } catch {}
    _opnameDraftRev++;
    if (_opnameSaveTimer) clearTimeout(_opnameSaveTimer);
    _opnameSaveTimer = setTimeout(async () => {
      const revToSave = _opnameDraftRev;
      try {
        const cfg = await DB.getSettings().catch(()=>({})) || {};
        const _opnameDraftDB = {
          period: _opnamePeriod,
          tgl: _opnameTgl,
          draft: _opnameDraft,
          autoMatched: _opnameAutoMatched,
          updatedAt: new Date().toISOString(),
          updatedBy: Auth.currentUser()?.id || '',
        };
        await DB.saveSettings({ ...cfg, _opnameDraft: _opnameDraftDB });
        _opnameDraftSavedRev = revToSave;
      } catch (e) { if(window.BECCA_DEBUG) console.warn('[Opname] save to DB failed, kept in localStorage:', e); }
    }, 800);
  }

  // Load draft from Supabase (with localStorage fallback)
  async function _loadOpnameDraft() {
    try {
      const cfg = await DB.getSettings().catch(()=>({})) || {};
      const dbDraft = cfg._opnameDraft;
      if (dbDraft && dbDraft.period === _opnamePeriod) {
        _opnameDraft = dbDraft.draft || {};
        _opnameAutoMatched = dbDraft.autoMatched || {};
        if (dbDraft.tgl) _opnameTgl = dbDraft.tgl;
        return;
      }
    } catch {}
    // Fallback to localStorage
    try {
      const raw = localStorage.getItem(_OP_DRAFT_LS_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.period === _opnamePeriod) {
        _opnameDraft = data.draft || {};
        _opnameAutoMatched = data.autoMatched || {};
        if (data.tgl) _opnameTgl = data.tgl;
      }
    } catch {}
  }

  // Clear draft from both DB and localStorage
  async function _clearOpnameDraft() {
    try { localStorage.removeItem(_OP_DRAFT_LS_KEY); } catch {}
    try {
      const cfg = await DB.getSettings().catch(()=>({})) || {};
      delete cfg._opnameDraft;
      await DB.saveSettings(cfg);
    } catch {}
  }

  // Poll DB every 10s while user is on opname tab — sync changes from other users
  async function _pollOpnameDraft() {
    if (_activeTab !== 'opname') return;
    try {
      const cfg = await DB.getSettings().catch(()=>({})) || {};
      const dbDraft = cfg._opnameDraft;
      if (!dbDraft || dbDraft.period !== _opnamePeriod) return;
      // Skip if local has unsaved changes (don't overwrite user's typing)
      if (_opnameDraftRev !== _opnameDraftSavedRev) return;
      // Skip if data identical (avoid unnecessary re-render)
      const incoming = JSON.stringify(dbDraft.draft || {});
      const current  = JSON.stringify(_opnameDraft);
      if (incoming === current) return;
      // Preserve currently focused input value
      const focusedEl = document.activeElement;
      const focusedItemId = focusedEl?.id?.startsWith('op-in-') ? focusedEl.id.replace('op-in-','') : null;
      const focusedVal = focusedEl?.value;
      _opnameDraft = dbDraft.draft || {};
      _opnameAutoMatched = dbDraft.autoMatched || {};
      if (focusedItemId && focusedVal !== undefined) _opnameDraft[focusedItemId] = focusedVal;
      renderOpnameTab();
      // Restore focus
      if (focusedItemId) { const el = document.getElementById('op-in-'+focusedItemId); if (el) el.focus(); }
    } catch {}
  }
  let _bulkSelected = new Set(); // bulk delete selection

  const KATEGORIS = ['Bahan Baku','Bumbu','Minuman','Kemasan','Peralatan','Sembako','Fresh','Lain-lain'];
  const SATUANS   = ['kg','gr','liter','ml','pcs','pack','karton','lusin','botol','sachet'];

  /* ===================== INIT ===================== */
  async function init() {
    const page = document.getElementById('page-inventory');
    // Pull-to-refresh mobile (auto-no-op desktop)
    if (Utils.pullToRefresh && !page._ptrAttached) {
      page._ptrAttached = true;
      Utils.pullToRefresh(page, async () => {
        try { _logs  = await DB.getInventory();      _logs.sort((a,b)=>(b.tgl||'').localeCompare(a.tgl||'')); } catch {}
        try { _items = await DB.getInventoryItems(); } catch {}
        _recalcStok();
        if (_activeTab === 'transaksi') renderTransaksi();
        else if (_activeTab === 'stok') renderStok();
      });
    }
    page.innerHTML = `
      <div class="page-header">
        <div class="page-header-left">
          <h2>Inventory</h2>
          <p>Manajemen stok bahan dan barang</p>
        </div>
        <div class="page-header-right" id="inv-header-btns">
          ${Auth.can('inventory','edit') ? `
            <button class="btn btn-primary" onclick="InventoryModule.openItemModal()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15">
                <path d="M12 5v14M5 12h14"/>
              </svg>
              Barang Baru
            </button>
          ` : ''}
        </div>
      </div>

      <div class="tabs">
        <button id="inv-tab-btn-stok" class="tab-btn active" data-tab="stok"     onclick="InventoryModule.switchTab('stok')">${Icons.use('package',{size:12})} Stok Barang</button>
        <button id="inv-tab-btn-transaksi" class="tab-btn" data-tab="transaksi" onclick="InventoryModule.switchTab('transaksi')">${Icons.use('clipboard',{size:12})} Activity Line</button>
        <button id="inv-tab-btn-alert" class="tab-btn" data-tab="alert"     onclick="InventoryModule.switchTab('alert')">${Icons.use('alert-triangle',{size:12})} Stok Menipis</button>
        <button id="inv-tab-btn-opname" class="tab-btn" data-tab="opname"    onclick="InventoryModule.switchTab('opname')">Stok Opname</button>
        <button id="inv-tab-btn-laporan" class="tab-btn" data-tab="laporan"  onclick="InventoryModule.switchTab('laporan')">${Icons.use('bar-chart',{size:12})} Laporan Bulanan</button>
        <button id="inv-tab-btn-summary" class="tab-btn" data-tab="summary"  onclick="InventoryModule.switchTab('summary')">${Icons.use('trending-up',{size:12})} Summary</button>
        <button id="inv-tab-btn-request" class="tab-btn" data-tab="request"  onclick="InventoryModule.switchTab('request')">${Icons.use('mail',{size:12})} Request Barang</button>
      </div>

      <div id="inv-tab-stok"></div>
      <div id="inv-tab-transaksi" class="hidden"></div>
      <div id="inv-tab-alert"     class="hidden"></div>
      <div id="inv-tab-opname"    class="hidden"></div>
      <div id="inv-tab-laporan"   class="hidden"></div>
      <div id="inv-tab-summary"   class="hidden"></div>
      <div id="inv-tab-request"   class="hidden"></div>
    `;

    // Level 4 — gunakan cache jika warm, render segera lalu background-load jika cold
    const cachedItems  = DB.getCached('inv_products');
    const cachedLogs   = DB.getCached('inv_activities');
    const cachedOpname = DB.getCached('opname_logs');

    if (cachedItems)  _items      = cachedItems;
    if (cachedLogs)   { _logs = cachedLogs; _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||'')); _logsLoaded = true; }
    if (cachedOpname) _opnameLogs = cachedOpname;

    // Reset edit state
    _invEditId = null;
    _invLogPage = 1;
    try { _invLocked = new Set(JSON.parse(localStorage.getItem(_INV_LOCK_KEY)||'[]')); } catch { _invLocked = new Set(); }
    // Restore opname draft from DB (survives refresh, shared across users)
    _loadOpnameDraft().then(() => { if (_activeTab === 'opname') renderOpnameTab(); });

    // Restore filter state from URL (refresh / shared link)
    let _restoredTab = '';
    if (Utils.urlState) {
      const r = Utils.urlState.read('inventory', ['tab','nama','tgl','page']);
      if (r.nama) _logFilterNama = String(r.nama).toLowerCase();
      if (r.tgl)  _logFilterTgl  = r.tgl;
      if (r.page) { const p = parseInt(r.page); if (p > 0) _invLogPage = p; }
      if (r.tab && ['transaksi','alert','opname','laporan','summary'].includes(r.tab)) _restoredTab = r.tab;
    }

    // Render segera dengan data yang ada (cache atau kosong)
    _recalcStok();
    // Preserve active tab: URL → in-memory → default 'stok'
    const restoreTab = _restoredTab || _activeTab || 'stok';
    switchTab(restoreTab);

    // Fast first page for activity logs (heaviest table)
    if (!cachedLogs) {
      const first = await DB.getPage('inv_activities', { page:1, perPage:100, orderBy:'created_at', ascending:false });
      if (first.data.length) { _logs = first.data; _logs.sort((a,b)=>(b.tgl||'').localeCompare(a.tgl||'')); _logsLoaded = true; _recalcStok();
        if (_activeTab === 'transaksi') renderTransaksi();
      }
    }

    // Background-load full dataset
    if (!cachedItems?.length || !cachedLogs?.length || !cachedOpname?.length) {
      const [freshItems, freshLogs, freshOpname] = await Promise.all([
        cachedItems?.length  ? Promise.resolve(cachedItems)  : DB.getInventoryItems(),
        cachedLogs?.length   ? Promise.resolve(cachedLogs)   : DB.getInventory(),
        cachedOpname?.length ? Promise.resolve(cachedOpname) : (typeof DB.getOpnameLogs === 'function' ? DB.getOpnameLogs().catch(()=>[]) : Promise.resolve([])),
      ]);
      if (freshItems?.length)  _items = freshItems;
      if (freshLogs?.length)   _logs  = freshLogs; else if (!_logs.length && freshLogs) _logs = freshLogs;
      _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
      _logsLoaded = true;
      if (freshOpname?.length) _opnameLogs = freshOpname; else if (!_opnameLogs.length && freshOpname) _opnameLogs = freshOpname;

      // Auto-dedup: jika ada nama barang ganda (dari double-migration), bersihkan otomatis
      _checkAndDedup();

      // One-time migration: clear HPP on MASUK rows
      if (!localStorage.getItem('becca_hpp_masuk_fix')) {
        const toFix = _logs.filter(l => l.jenis === 'MASUK' && (l.hpp === true || l.hpp === 'ya'));
        if (toFix.length) {
          if(window.BECCA_DEBUG) console.log('[Inventory] Fixing HPP on ' + toFix.length + ' MASUK rows');
          for (const l of toFix) { l.hpp = null; DB.saveInventoryLog({...l}).catch(()=>{}); }
        }
        localStorage.setItem('becca_hpp_masuk_fix', '1');
      }

      // Hitung stok setiap item dari logs + auto-update hargaSatuan
      _recalcStok();
      _items.forEach(item => {
        if (item._hargaTerbaru && item._hargaTerbaru !== item._savedHarga) {
          DB.saveInventoryItem({...item}).catch(()=>{});
          item._savedHarga = item._hargaTerbaru;
        }
      });
      // Load last-edit map untuk tooltip "Terakhir diedit"
      DB.getLastEditMap?.(['edit_inventory','add_inventory','delete_inventory']).then(m => {
        _lastEditMap = m || {};
        if (_activeTab === 'transaksi') renderTransaksi();
      }).catch(()=>{});
      // Re-render current tab without switching away
      if (_activeTab === 'stok') renderStok();
      else if (_activeTab === 'transaksi') renderTransaksi();
      else if (_activeTab === 'laporan') renderLaporanBulanan();
      else if (_activeTab === 'summary') renderSummary();
      else if (_activeTab === 'alert') renderAlert();
      else if (_activeTab === 'opname') renderOpnameTab();
      // Update sync badges on tab + sidebar (without needing Activity Line to be active)
      _updateSyncBadges();
    } else {
      // Hanya simpan hargaSatuan jika cache sudah fresh
      _items.forEach(item => {
        if (item._hargaTerbaru && item._hargaTerbaru !== item._savedHarga) {
          DB.saveInventoryItem({...item}).catch(()=>{});
          item._savedHarga = item._hargaTerbaru;
        }
      });
    }
  }

  /* ===================== AUTO DEDUP ====================== */
  // Deteksi duplikat nama → jalankan DB.deduplicateInventoryProducts() sekali
  const _DEDUP_FLAG = 'becca_inv_deduped_v1';
  function _checkAndDedup() {
    if (localStorage.getItem(_DEDUP_FLAG)) return;  // sudah pernah dijalankan
    const seen = new Set();
    const hasDupe = _items.some(item => {
      const key = (item.nama || '').trim().toLowerCase();
      if (!key) return false;
      if (seen.has(key)) return true;
      seen.add(key);
      return false;
    });
    if (!hasDupe) {
      localStorage.setItem(_DEDUP_FLAG, '1'); // tidak ada duplikat, tandai selesai
      return;
    }
    Notify.warning('Mendeteksi duplikat barang inventory — membersihkan otomatis...');
    DB.deduplicateInventoryProducts().then(async n => {
      if (n > 0) {
        _items = await DB.getInventoryItems();
        _logs  = await DB.getInventory();
        _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
        _recalcStok();
        renderStok();
        Notify.success('Duplikat dibersihkan: ' + n + ' item dihapus dari database ✓');
      }
      localStorage.setItem(_DEDUP_FLAG, '1');
    }).catch(err => {
      console.warn('[Inventory] Dedup error:', err);
    });
  }

  /* ===================== HITUNG STOK ===================== */
  function _recalcStok() {
    // Group logs by itemId first — O(logs) instead of O(items×logs)
    const logsByItem = Object.create(null);
    for (const l of _logs) {
      if (!l.itemId) continue;
      if (!logsByItem[l.itemId]) logsByItem[l.itemId] = [];
      logsByItem[l.itemId].push(l);
    }
    // Stok hanya dari MASUK dan KELUAR - OPNAME terpisah
    _items.forEach(item => {
      const logsItem = logsByItem[item.id] || [];

      // ---- Hitung stok ----
      item._stok = logsItem.reduce((acc, l) => {
        if (l.jenis === 'MASUK')  return acc + (l.jumlah || 0);
        if (l.jenis === 'KELUAR') return acc - (l.jumlah || 0);
        return acc;
      }, 0);

      // ---- Hitung Weighted Average Price dari sisa stok (FIFO) ----
      // Sort MASUK ascending (oldest first) untuk simulasi FIFO
      const masukLogs = logsItem
        .filter(l => l.jenis === 'MASUK' && (l.harga || 0) > 0 && (l.jumlah || 0) > 0)
        .sort((a, b) => (a.tgl || '').localeCompare(b.tgl || ''));

      const totalKeluar = logsItem
        .filter(l => l.jenis === 'KELUAR')
        .reduce((s, l) => s + (l.jumlah || 0), 0);

      const currentStok = item._stok;

      if (masukLogs.length === 0 || currentStok <= 0) {
        item._weightedAvgPrice = item.hargaSatuan || 0;
      } else {
        // FIFO: consume KELUAR dari batch tertua, sisa = stok sekarang
        // Kita perlu tahu batch mana yang tersisa
        let consumed = totalKeluar;
        let remainingBatches = [];

        for (const log of masukLogs) {
          if (consumed <= 0) {
            // Batch ini masih fully tersedia
            remainingBatches.push({ qty: log.jumlah, harga: log.harga });
          } else if (consumed >= log.jumlah) {
            // Batch ini habis dikonsumsi keluar
            consumed -= log.jumlah;
          } else {
            // Batch ini sebagian dikonsumsi
            const sisaBatch = log.jumlah - consumed;
            remainingBatches.push({ qty: sisaBatch, harga: log.harga });
            consumed = 0;
          }
        }

        if (remainingBatches.length > 0) {
          const totalNilai = remainingBatches.reduce((s, b) => s + b.qty * b.harga, 0);
          const totalQty   = remainingBatches.reduce((s, b) => s + b.qty, 0);
          item._weightedAvgPrice = totalQty > 0 ? Math.round(totalNilai / totalQty) : 0;
        } else {
          // Semua batch terkonsumsi, pakai harga masuk terbaru
          item._weightedAvgPrice = masukLogs[masukLogs.length - 1]?.harga || 0;
        }

      }
    });
    // Rebuild lookup map so openItemModal can find items by String(id) regardless of type
    _itemLookup = new Map(_items.map(it => [String(it.id), it]));
  }

  /* ===================== TAB SWITCH ===================== */
  function switchTab(tab) {
    // Stop opname polling if leaving opname tab
    if (_activeTab === 'opname' && tab !== 'opname' && _opnameSyncTimer) {
      clearInterval(_opnameSyncTimer); _opnameSyncTimer = null;
    }
    _activeTab = tab;
    // Sync tab to URL (so refresh stays on same tab)
    if (typeof _syncInvUrlState === 'function') _syncInvUrlState();
    // Update header button based on active tab
    const hdrBtns = document.getElementById('inv-header-btns');
    if (hdrBtns && Auth.can('inventory','edit')) {
      if (tab === 'transaksi') {
        hdrBtns.innerHTML = ''; // Button is above table in renderTransaksi
      } else if (tab === 'opname' || tab === 'laporan' || tab === 'summary' || tab === 'request') {
        hdrBtns.innerHTML = '';
      } else {
        hdrBtns.innerHTML = '<button class="btn btn-primary" onclick="InventoryModule.openItemModal()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15"><path d=\"M12 5v14M5 12h14\"/></svg> Barang Baru</button>';
      }
    }
    ['stok','transaksi','alert','opname','laporan','summary','request'].forEach(t => {
      const tabContent = document.getElementById('inv-tab-'+t);
      if (tabContent) tabContent.classList.toggle('hidden', t !== tab);
      const tabBtn = document.getElementById('inv-tab-btn-'+t);
      if (tabBtn) tabBtn.classList.toggle('active', t === tab);
    });
    if (tab === 'transaksi') {
      UndoRedo.setActive('inv');
      _bpDocsCache = null; // force refresh BP docs on tab switch
      // Render immediately with current data, then refresh from DB
      renderTransaksi();
      DB.getInventory().then(freshLogs => {
        if (!freshLogs || !freshLogs.length) { if(window.BECCA_DEBUG) console.warn('[Inventory] Fresh logs empty, keeping cached data'); return; }
        _logs = freshLogs;
        _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
        _recalcStok();
        renderTransaksi();
      }).catch(() => {});
    } else if (tab === 'opname') {
      // Reload opname logs dari DB terpisah
      const _getOp = typeof DB.getOpnameLogs === 'function' ? DB.getOpnameLogs() : Promise.resolve([]);
      _getOp.catch(()=>[]).then(fresh => {
        _opnameLogs = fresh;
        renderOpnameTab();
      });
      // Reload draft from DB and start polling for collaborative editing
      _loadOpnameDraft().then(() => renderOpnameTab());
      if (_opnameSyncTimer) clearInterval(_opnameSyncTimer);
      _opnameSyncTimer = setInterval(_pollOpnameDraft, 10000);
    } else if (tab === 'laporan') {
      renderLaporanBulanan();
    } else if (tab === 'summary') {
      renderSummary();
    } else if (tab === 'request') {
      renderRequestTab();
    } else {
      const renders = { stok: renderStok, alert: renderAlert };
      renders[tab]?.();
    }
  }

  /* ===================== TAB: STOK BARANG ===================== */
  function renderStok() {
    let filtered = _items;
    if (_filterKat) filtered = filtered.filter(i => i.kategori === _filterKat);
    if (_search) {
      const q = _search.toLowerCase();
      filtered = filtered.filter(i => (i.nama||'').toLowerCase().includes(q) || (i.kategori||'').toLowerCase().includes(q) || (i.satuan||'').toLowerCase().includes(q));
    }

    const totalNilai = filtered.reduce((a, i) => a + (i._stok || 0) * (i.hargaSatuan || 0), 0);
    // Pre-build log lookup map: itemId → {in, out} — avoids O(n·m) in render loop
    if (!_logStockMap || _logStockMapVer !== _logs.length) {
      _logStockMap = {};
      _logs.forEach(l => {
        if (!l.itemId) return;
        if (!_logStockMap[l.itemId]) _logStockMap[l.itemId] = { in:0, out:0 };
        if (l.jenis === 'MASUK') _logStockMap[l.itemId].in += (l.jumlah||0);
        else if (l.jenis === 'KELUAR') _logStockMap[l.itemId].out += (l.jumlah||0);
      });
      _logStockMapVer = _logs.length;
    }
    const totalStokPg = Math.max(1, Math.ceil(filtered.length / _stokPerPage));
    if (_stokPage > totalStokPg) _stokPage = totalStokPg;
    const stokOffset  = (_stokPage - 1) * _stokPerPage;
    const pagedItems  = filtered.slice(stokOffset, stokOffset + _stokPerPage);

    document.getElementById('inv-tab-stok').innerHTML = `
      <!-- Stats -->
      <div style="display:flex;gap:var(--s3);margin-bottom:var(--s4);flex-wrap:wrap">
        ${[
          { l:'Total Jenis Barang', v: _items.length, c:'var(--primary-h)' },
          { l:'Ditampilkan',        v: filtered.length, c:'var(--text-1)' },
          { l:'Nilai Stok',         v: Utils.formatRupiah(totalNilai, true), c:'var(--success)' },
          { l:'Stok Menipis',       v: _items.filter(i => i.aktif!==false && (i.stokMin||0) > 0 && (i._stok||0) <= (i.stokMin||0)).length, c:'var(--warning)' },
        ].map(s => `
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-md);padding:12px 18px;flex:1 1 160px;min-width:0;max-width:220px">
            <div style="font-size:11px;color:var(--text-3);margin-bottom:4px">${s.l}</div>
            <div style="font-size:18px;font-weight:700;color:${s.c};font-family:var(--font-mono)">${s.v}</div>
          </div>
        `).join('')}
      </div>

      <!-- Filter -->
      <div class="filter-bar">
        <button class="btn btn-sm ${!_filterKat?'btn-primary':'btn-ghost'}"
                onclick="InventoryModule.setKatFilter('')">Semua</button>
        ${KATEGORIS.map(k => `
          <button class="btn btn-sm ${_filterKat===k?'btn-primary':'btn-ghost'}"
                  onclick="InventoryModule.setKatFilter('${k}')">${k}</button>
        `).join('')}
      </div>

      <!-- Search Bar -->
      <div style="padding:8px 0 6px;display:flex;align-items:center;gap:10px">
        <div style="position:relative;flex:1;max-width:300px">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13" style="position:absolute;left:9px;top:50%;transform:translateY(-50%);color:var(--text-3)"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
          <input id="inv-stok-search" placeholder="Cari nama / kategori... (tekan Enter)" value="${_search}"
            enterkeyhint="search"
            style="width:100%;padding:6px 8px 6px 28px;border:1px solid var(--border);border-radius:7px;background:var(--surface2);font-size:12px;color:var(--text);outline:none;box-sizing:border-box"
            onkeydown="if(event.key==='Enter'){event.preventDefault();InventoryModule.setSearch(this.value);}">
        </div>
        <span style="font-size:11px;color:var(--text-3)" id="inv-stok-count">${filtered.length} barang</span>
        <select onchange="InventoryModule.setStokPerPage(+this.value)"
          style="padding:3px 6px;border:1px solid var(--border);border-radius:5px;
                 background:var(--surface2);color:var(--text);font-size:11px;cursor:pointer">
          ${[20,50,100].map(n=>`<option value="${n}" ${_stokPerPage===n?'selected':''}>${n}/hal</option>`).join('')}
        </select>
      </div>

      <!-- Table -->
      <div class="table-wrapper">
        <div class="table-scroll">
          <table class="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Nama Barang</th>
                <th>Kategori</th>
                <th class="num" style="color:var(--success)">Stock In</th>
                <th class="num" style="color:var(--danger)">Stock Out</th>
                <th class="num">Stok Sekarang</th>
                <th class="num">Stok Min</th>
                <th class="num">Harga Satuan</th>
                <th class="num">Nilai Stok</th>
                <th>Status</th>
                ${Auth.can('inventory','edit') ? '<th>Aksi</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${pagedItems.length ? pagedItems.map((item, i) => {
                const i_abs = stokOffset + i;
                const stok    = item._stok || 0;
                const min     = item.stokMin || 0;
                // FIFO: nilai stok menggunakan harga batch terbaru
                const nilai   = _getFIFOStockValue(item.id);
                const isLow   = stok <= min;
                const isEmpty = stok <= 0;
                // Stock in/out from pre-built map (O(1) lookup)
                const _ls = _logStockMap[item.id] || { in:0, out:0 };
                const stockIn = _ls.in;
                const stockOut = _ls.out;
                return `
                  <tr>
                    <td class="text-muted text-small">${i_abs+1}</td>
                    <td>
                      <div class="font-semibold">${Utils.esc(item.nama)}</div>
                      ${item.keterangan ? `<div class="text-small text-muted">${Utils.esc(item.keterangan)}</div>` : ''}
                    </td>
                    <td><span class="badge badge-neutral">${Utils.esc(item.kategori||'-')}</span></td>
                    <td class="num text-small" style="color:var(--success)">${+stockIn.toFixed(2)} ${Utils.esc(item.satuan||'')}</td>
                    <td class="num text-small" style="color:var(--danger)">${+stockOut.toFixed(2)} ${Utils.esc(item.satuan||'')}</td>
                    <td class="num font-semibold" style="color:${isEmpty?'var(--danger)':isLow?'var(--warning)':'var(--success)'}">
                      ${+stok.toFixed(2)} ${Utils.esc(item.satuan||'')}
                    </td>
                    <td class="num text-muted text-small">${+min.toFixed(2)} ${Utils.esc(item.satuan||'')}</td>
                    <td class="num text-small" title="${(() => {
                      const masuk = _logs.filter(l=>l.itemId===item.id && l.jenis==='MASUK' && l.harga>0).sort((a,b)=>(a.tgl||'').localeCompare(b.tgl||''));
                      if (!masuk.length) return 'Belum ada data harga';
                      const totalK = _logs.filter(l=>l.itemId===item.id && l.jenis==='KELUAR').reduce((s,l)=>s+(l.jumlah||0),0);
                      let skip=totalK, batches=[];
                      for(const l of masuk){if(skip<=0){batches.push(l.jumlah+'x'+Utils.formatRupiah(l.harga));}else if(skip>=l.jumlah){skip-=l.jumlah;}else{batches.push((l.jumlah-skip)+'x'+Utils.formatRupiah(l.harga));skip=0;}}
                      return 'WAC dari sisa stok:\n'+batches.join(' + ');
                    })()}">${Utils.formatRupiah(item._weightedAvgPrice||item.hargaSatuan||0)}</td>
                    <td class="num text-small">${Utils.formatRupiah(nilai)}</td>
                    <td>
                      ${item.aktif===false
                        ? '<span class="badge badge-neutral">Non-aktif</span>'
                        : `<span class="badge ${isEmpty?'badge-danger':isLow?'badge-warning':'badge-success'}">${isEmpty ? '❌ Habis' : isLow ? '⚠️ Menipis' : '✅ Aman'}</span>`}
                    </td>
                    ${Auth.can('inventory','edit') ? `
                      <td class="actions" style="white-space:nowrap">
                        <button class="btn-icon" title="Edit Barang"
                                onclick="InventoryModule.openItemModal('${item.id}')">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
                            <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
                          </svg>
                        </button>
                        <button class="btn-icon" title="Hapus Barang"
                                style="color:var(--danger)"
                                onclick="InventoryModule.deleteItem('${item.id}')">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="3,6 5,6 21,6"/>
                            <path d="M19 6l-1 14H6L5 6"/>
                            <path d="M10 11v6M14 11v6M9 6V4h6v2"/>
                          </svg>
                        </button>
                      </td>
                    ` : ''}
                  </tr>
                `;
              }).join('') : `
                <tr>
                  <td colspan="11">
                    ${UI.empty({iconKey:'box', title:'Belum ada data barang', desc:'Klik "Barang Baru" untuk menambahkan'})}
                  </td>
                </tr>
              `}
            </tbody>
          </table>
        </div>
      </div>
      ${UI.pagination({ page: _stokPage, totalPages: totalStokPg, total: filtered.length, perPage: _stokPerPage, onPage: 'InventoryModule.goStokPage', onPerPage: 'InventoryModule.setStokPerPage', label: 'barang' })}
    `;
  }

  function setKatFilter(kat) {
    _filterKat = kat;
    _stokPage = 1;
    renderStok();
  }

  /* ===================== TAB: TRANSAKSI ===================== */
  /* ===================== ACTIVITY LINE — click to edit ===================== */
  let _invEditId   = null;
  let _stokPage      = 1;
  let _stokPerPage   = parseInt(localStorage.getItem('becca_inv_stok_perPage') || '50');
  let _logStockMap   = null; // itemId → {in, out} — cached for render performance
  let _logStockMapVer = 0;
  let _invLogPage    = 1;
  let _invLogPerPage = parseInt(localStorage.getItem('becca_inv_log_perPage') || '50');
  let _logFilterNama = '';
  let _logFilterTgl  = '';
  let _invLocked   = new Set();
  const _INV_LOCK_KEY = 'becca_inv_locked_ids';

  // FIX: named function so removeEventListener works correctly
  async function _ivOutsideClick(e) {
    if (!_invEditId) return;
    if (e.target.closest('.becca-combo-drop,.notify-popup,.notify-container')) return;
    const el = document.getElementById('iv-row-'+_invEditId);
    if (el && !el.contains(e.target)) {
      const id = _invEditId;
      document.removeEventListener('click', _ivOutsideClick);
      // Jika baris baru kosong, cancel saja (bukan commit). PENTING: row.itemId
      // di _logs TIDAK PERNAH di-update oleh combo onSelect — itu cuma menulis
      // ke hidden input DOM (#ivf-item-<id>), baru benar2 masuk ke row.itemId
      // saat _invCommit() jalan. Kalau cek row.itemId di sini, baris yang SUDAH
      // dipilih barangnya tapi belum di-commit akan selalu dianggap "kosong" dan
      // DIHAPUS — bug: pilih barang apapun lalu klik di luar baris selalu kena
      // "Baris baru dibatalkan" walau barang sudah benar dipilih. Baca dari DOM
      // (live), bukan dari row.itemId yang basi.
      const row = _logs.find(r => r.id === id);
      const liveItemId = _ivReadDOM(id).itemId;
      if (row && row._isNew && !liveItemId) {
        cancelLogEdit(id);
        return;
      }
      const ok = await _invCommit(id);
      if (ok) _invEditId = null;
    }
  }

  function goInvLogPage(p) {
    if (_invEditId) {
      document.removeEventListener('click', _ivOutsideClick);
      const prevId = _invEditId;
      _invEditId = null;
      _invCommit(prevId, true); // force-save before page switch
    }
    _invLogPage = p;
    renderTransaksi();
  }

  function goStokPage(p)        { _stokPage = p; renderStok(); }
  function setStokPerPage(n)    { _stokPerPage = n; localStorage.setItem('becca_inv_stok_perPage', n); _stokPage = 1; renderStok(); }
  function setInvLogPerPage(n)  { _invLogPerPage = n; localStorage.setItem('becca_inv_log_perPage', n); _invLogPage = 1; renderTransaksi(); }

  function setLogFilterNama(v) { _logFilterNama = v.trim().toLowerCase(); _invLogPage = 1; renderTransaksi(); _syncInvUrlState(); }
  function setLogFilterTgl(v)  { _logFilterTgl  = v; _invLogPage = 1; renderTransaksi(); _syncInvUrlState(); }
  function clearLogFilter() {
    const btn = document.getElementById('inv-log-reset');
    if (btn) { btn.classList.add('spinning'); setTimeout(() => btn.classList.remove('spinning'), 600); }
    _logFilterNama = ''; _logFilterTgl = ''; _invLogPage = 1; renderTransaksi();
    Utils.urlState?.clear('inventory');
  }
  function _syncInvUrlState() {
    Utils.urlState?.write('inventory', {
      tab: _activeTab && _activeTab !== 'stok' ? _activeTab : '',
      nama: _logFilterNama,
      tgl:  _logFilterTgl,
      page: _invLogPage > 1 ? _invLogPage : '',
    });
  }

  /* ═══ SYNC FORM PRODUKSI → ACTIVITY LINE ═══ */
  let _syncChecked = {}; // formId → Set of checked item indices
  let _bpDocsCache = null; // cached belanja pasar docs for sync dashboard

  async function _updateSyncBadges() {
    let forms = [];
    try { forms = await DB.getDailyOrderForms(); } catch {}
    // Build syncTag lookup map once — O(n) instead of O(n*m) nested filters
    const stMap = {};
    _logs.forEach(l => { if (l.syncTag) (stMap[l.syncTag] = stMap[l.syncTag]||[]).push(l); });

    const now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3);
    const cutoffStr = cutoff.getFullYear()+'-'+String(cutoff.getMonth()+1).padStart(2,'0')+'-'+String(cutoff.getDate()).padStart(2,'0');
    const relevant = forms.filter(f => f.tanggal >= cutoffStr && (f.items||[]).some(it => _n(it.estQty)>0 || _n(it.aktQty)>0));
    let pendingProduksi = relevant.filter(f => {
      const sl = stMap['do_'+(f.tanggal||'').replace(/-/g,'')+'_'+f.shift] || [];
      const si = (f.items||[]).filter(it => _n(it.estQty)>0 || _n(it.aktQty)>0);
      return sl.length < si.length;
    }).length;

    let bpDocs = [];
    try { bpDocs = await DB.getBelanjaPasar(); } catch {}
    const pendingBP = bpDocs.filter(d => {
      if (d.kasStatus !== 'confirmed') return false;
      const sl = stMap['bp_'+d.id] || [];
      const si = (d.kasItems||[]).filter(it => _n(it.aktQty)>0);
      return sl.length < si.length;
    }).length;

    const totalPending = pendingProduksi + pendingBP;

    // Activity Line tab badge
    const tabBtn = document.getElementById('inv-tab-btn-transaksi');
    if (tabBtn) {
      const old = tabBtn.querySelector('.sync-badge');
      if (old) old.remove();
      if (totalPending > 0) {
        tabBtn.style.position = 'relative';
        tabBtn.insertAdjacentHTML('beforeend',
          `<span class="sync-badge" style="position:absolute;top:-4px;right:-4px;min-width:16px;height:16px;background:#ef4444;color:#fff;font-size:9px;font-weight:700;border-radius:99px;display:flex;align-items:center;justify-content:center;padding:0 4px;border:2px solid var(--surface)">${totalPending}</span>`);
      }
    }
    // Sidebar badge
    const sideLink = document.querySelector('[data-page="inventory"]');
    if (sideLink) {
      const old = sideLink.querySelector('.sync-badge');
      if (old) old.remove();
      if (totalPending > 0) {
        sideLink.style.position = 'relative';
        sideLink.insertAdjacentHTML('beforeend',
          `<span class="sync-badge" style="position:absolute;top:4px;right:4px;min-width:14px;height:14px;background:#ef4444;color:#fff;font-size:8px;font-weight:700;border-radius:99px;display:flex;align-items:center;justify-content:center;padding:0 3px">${totalPending}</span>`);
      }
    }
  }

  async function _renderSyncDashboard(tab) {
    // Kartu sync pakai data-tip (popup custom position:fixed, bukan title=""
    // native) supaya tooltip tanggal/shift tidak pernah ke-clip oleh wrapper
    // overflow-x:auto di sekitarnya — init idempotent, aman dipanggil berkali-kali.
    Utils._injectHelpTipCss?.();
    Utils._initHelpTipHandler?.();
    let el = document.getElementById('inv-sync-dash');
    if (!el) {
      el = document.createElement('div'); el.id = 'inv-sync-dash';
      el.style.cssText = 'margin-bottom:12px';
      tab.insertBefore(el, tab.firstChild);
    }
    // Load daily order forms dari DB (cross-device)
    let forms = [];
    try { forms = await DB.getDailyOrderForms(); } catch(e) {
      try { forms = JSON.parse(localStorage.getItem('becca_daily_order_forms')||'[]'); } catch {}
    }
    if (!forms.length) { el.innerHTML = ''; return; }

    const today = new Date().toISOString().slice(0,10);
    // Show forms with aktual data from last 3 days + today
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate()-3);
    const cutoffStr = cutoff.toISOString().slice(0,10);
    // Show forms that have estQty OR aktQty data (not just aktQty)
    const relevant = forms.filter(f => f.tanggal >= cutoffStr && (f.items||[]).some(it => _n(it.estQty) > 0 || _n(it.aktQty) > 0));
    if (!relevant.length) { el.innerHTML = ''; return; }

    // Build syncTag lookup — O(1) per form instead of O(logs)
    const stMap = {};
    _logs.forEach(l => { if (l.syncTag) (stMap[l.syncTag] = stMap[l.syncTag]||[]).push(l); });
    const cards = relevant.sort((a,b) => (b.tanggal||'').localeCompare(a.tanggal||'')).map(f => {
      const syncTag = 'do_' + (f.tanggal||'').replace(/-/g,'') + '_' + f.shift;
      const syncedLogs = stMap[syncTag] || [];
      const syncItems = (f.items||[]).filter(it => _n(it.estQty) > 0 || _n(it.aktQty) > 0);
      const totalItems = syncItems.length;
      const syncedCount = syncedLogs.length;
      const needsUpdate = syncItems.some(it => {
        const baseQty = _n(it.aktQty) > 0 ? _n(it.aktQty) : _n(it.estQty);
        const log = syncedLogs.find(l => (l.itemNama||'').toLowerCase() === (it.item||'').toLowerCase());
        return log && log.jumlah !== baseQty;
      });
      const isFullSync = syncedCount >= totalItems && !needsUpdate;
      const shiftLabel = (f.shift||'').startsWith('EVT') ? 'C'+(f.shift||'').replace('EVT','') :
        {S1:'Shift 1',S2:'Shift 2&3',SNK1:'Snack 1',SNK2:'Snack 2',SNK3:'Snack 3',SNK4:'Snack Brt'}[f.shift]||f.shift;
      const dateLabel = new Date(f.tanggal+'T00:00:00').toLocaleDateString('id-ID',{day:'2-digit',month:'short'});
      const statusColor = isFullSync ? '#10b981' : syncedCount > 0 ? '#f59e0b' : 'var(--text-3)';
      const statusText = isFullSync ? 'Synced' : syncedCount > 0 ? (needsUpdate ? 'Update' : 'Partial') : 'Belum';
      const statusBg = isFullSync ? 'rgba(16,185,129,.1)' : syncedCount > 0 ? 'rgba(245,158,11,.1)' : 'var(--surface2)';

      return `<button onclick="InventoryModule.syncFormProduksi('${f.id}')" data-tip="${Utils.esc(f.tanggal + ' ' + shiftLabel)}"
        style="display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 10px;
        border:1px solid ${isFullSync?'rgba(16,185,129,.3)':syncedCount>0?'rgba(245,158,11,.3)':'var(--border)'};
        border-radius:8px;background:${statusBg};cursor:pointer;min-width:70px;transition:.15s;
        ${isFullSync?'opacity:.5;filter:grayscale(.3)':''}"
        onmouseover="this.style.transform='translateY(-1px)';this.style.boxShadow='0 2px 8px rgba(0,0,0,.1)';this.style.opacity='1';this.style.filter=''"
        onmouseout="this.style.transform='';this.style.boxShadow='';${isFullSync?`this.style.opacity='.5';this.style.filter='grayscale(.3)'`:``}">
        <span style="font-size:9px;font-weight:700;color:var(--text-3)">${dateLabel}</span>
        <span style="font-size:11px;font-weight:700;color:var(--text)">${shiftLabel}</span>
        <span style="font-size:9px;font-weight:700;color:${statusColor}">${isFullSync?'✓ Synced':statusText}</span>
        <span style="font-size:8px;color:var(--text-3)">${syncedCount}/${totalItems}</span>
      </button>`;
    }).join('');

    // Count pending for dashboard display
    const pendingCount = relevant.filter(f => {
      const sl = stMap['do_'+(f.tanggal||'').replace(/-/g,'')+'_'+f.shift] || [];
      const si = (f.items||[]).filter(it => _n(it.estQty)>0 || _n(it.aktQty)>0);
      return sl.length < si.length;
    }).length;

    // Badges handled by _updateSyncBadges (called on init + after sync)
    _updateSyncBadges();

    el.innerHTML = `
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:10px 14px">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);margin-bottom:8px;display:flex;align-items:center;gap:6px">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><path d="M4 4v5h5M20 20v-5h-5"/><path d="M20.49 9A9 9 0 005.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 013.51 15"/></svg>
          Sync Form Produksi
          <button onclick="InventoryModule._toggleSyncInfo(this)" title="Informasi"
            style="width:15px;height:15px;border-radius:50%;border:1.5px solid rgba(100,116,139,.5);background:transparent;color:var(--text-3);font-size:9px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;flex-shrink:0;font-style:italic;line-height:1">i</button>
          ${pendingCount>0?'<span style="background:#ef4444;color:#fff;font-size:9px;padding:1px 6px;border-radius:10px;font-weight:700">'+pendingCount+' pending</span>':''}
        </div>
        <div style="display:flex;gap:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:4px">${cards}</div>
      </div>`;

    // ── Belanja Pasar sync section ──
    if (!_bpDocsCache) { try { _bpDocsCache = await DB.getBelanjaPasar(); } catch { _bpDocsCache = []; } }
    const confirmedBP = _bpDocsCache.filter(d => d.kasStatus === 'confirmed');
    if (confirmedBP.length) {
      const bpCards = confirmedBP.map(d => {
        const syncTag = 'bp_' + d.id;
        const syncedLogs = stMap[syncTag] || [];
        const bpItems = (d.kasItems||[]).filter(it => _n(it.aktQty) > 0);
        const totalItems = bpItems.length;
        const syncedCount = syncedLogs.length;
        const isFullSync = syncedCount >= totalItems;
        const statusColor = isFullSync ? '#0891b2' : syncedCount > 0 ? '#f59e0b' : 'var(--text-3)';
        const statusText = isFullSync ? 'Synced' : syncedCount > 0 ? 'Partial' : 'Belum';
        const statusBg = isFullSync ? 'rgba(8,145,178,.1)' : syncedCount > 0 ? 'rgba(245,158,11,.1)' : 'var(--surface2)';
        const isAdmin = Auth.currentUser()?.role === 'superadmin' || Auth.currentUser()?.role === 'admin';
        return `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 10px;
          border:1px solid ${isFullSync?'rgba(8,145,178,.3)':syncedCount>0?'rgba(245,158,11,.3)':'var(--border)'};
          border-radius:8px;background:${statusBg};min-width:80px;position:relative">
          <div onclick="InventoryModule.syncBelanjaPasar('${d.id}')" style="cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px;width:100%"
            onmouseover="this.parentElement.style.transform='translateY(-1px)'" onmouseout="this.parentElement.style.transform=''">
            <span style="font-size:9px;font-weight:700;color:var(--text-3)">🛒 ${d.periode||'-'}</span>
            <span style="font-size:9px;font-weight:700;color:${statusColor}">${statusText}</span>
            <span style="font-size:8px;color:var(--text-3)">${syncedCount}/${totalItems}</span>
          </div>
          ${isAdmin ? `<button onclick="event.stopPropagation();InventoryModule.deleteBPSync('${d.id}')" title="Hapus sync belanja pasar"
            style="position:absolute;top:-6px;right:-6px;width:16px;height:16px;border-radius:99px;border:none;background:#ef4444;color:#fff;font-size:9px;cursor:pointer;display:flex;align-items:center;justify-content:center;font-weight:700;line-height:1">×</button>` : ''}
        </div>`;
      }).join('');
      el.innerHTML += `
        <div style="background:var(--surface);border:1px solid rgba(8,145,178,.2);border-radius:10px;padding:10px 14px;margin-top:8px">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#0891b2;margin-bottom:8px;display:flex;align-items:center;gap:6px">
            🛒 Sync Belanja Pasar → Inventory (MASUK)
            <button onclick="InventoryModule._toggleBPSyncInfo(this)" title="Informasi"
              style="width:15px;height:15px;border-radius:50%;border:1.5px solid rgba(8,145,178,.5);background:transparent;color:#0891b2;font-size:9px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;flex-shrink:0;font-style:italic;line-height:1">i</button>
          </div>
          <div style="display:flex;gap:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-top:8px;padding-bottom:4px;margin-top:-8px">${bpCards}</div>
        </div>`;
    }
  }

  async function syncFormProduksi(formId) {
    let forms = [];
    try { forms = await DB.getDailyOrderForms(); } catch(e) {
      try { forms = JSON.parse(localStorage.getItem('becca_daily_order_forms')||'[]'); } catch {}
    }
    const form = forms.find(f => f.id === formId);
    if (!form || !form.items?.length) { Notify.warning('Form tidak ditemukan'); return; }

    const syncTag = 'do_' + (form.tanggal||'').replace(/-/g,'') + '_' + form.shift;
    const syncedLogs = _logs.filter(l => l.syncTag === syncTag);
    // Use estQty for initial sync (first time), aktQty if already revised
    const syncItems = (form.items||[]).filter(it => _n(it.estQty) > 0 || _n(it.aktQty) > 0);
    const shiftLabel = (form.shift||'').startsWith('EVT') ? 'Event C'+(form.shift||'').replace('EVT','') :
      {S1:'SHIFT 1',S2:'SHIFT 2',SNK1:'SHIFT 1',SNK2:'SHIFT 2',SNK3:'SHIFT 3',SNK4:'SHIFT 3'}[form.shift]||form.shift;
    const dateLabel = new Date(form.tanggal+'T00:00:00').toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'});

    // Init checked state
    if (!_syncChecked[formId]) _syncChecked[formId] = new Set();
    const checked = _syncChecked[formId];

    // Build preview rows — initial qty from estQty, revisi column for adjustments
    const rows = syncItems.map((it, i) => {
      const invItem = _items.find(x => (x.nama||'').toLowerCase() === (it.item||'').toLowerCase());
      const existing = syncedLogs.find(l => (l.itemNama||'').toLowerCase() === (it.item||'').toLowerCase());
      const isNew = !existing;
      // First sync: use estQty. Re-sync after revision: prefer aktQty
      const baseQty = _n(it.aktQty) > 0 ? _n(it.aktQty) : _n(it.estQty);
      const qtyChanged = existing && existing.jumlah !== baseQty;
      const noMatch = !invItem;
      const isChecked = checked.has(i);
      const highlight = qtyChanged ? 'background:rgba(245,158,11,.12)' : isNew ? 'background:rgba(99,102,241,.06)' : '';
      const itemKey = (it.item||'').replace(/'/g,"\\'");
      return `<tr style="${highlight};border-bottom:1px solid var(--border)">
        <td style="padding:5px;text-align:center">
          ${noMatch ? '<span style="color:#ef4444;font-size:9px">-</span>' :
            `<input type="checkbox" ${isChecked?'checked':''} onchange="InventoryModule._toggleSyncCheck('${formId}',${i})"
              style="width:15px;height:15px;accent-color:#10b981;cursor:pointer">`}
        </td>
        <td style="padding:5px 6px;font-weight:600;font-size:11px${noMatch?';color:#ef4444;text-decoration:line-through':''}">${Utils.esc(it.item||'')}</td>
        <td style="padding:5px 6px;text-align:right;font-family:var(--font-mono);font-size:11px;font-weight:700">${baseQty}</td>
        <td style="padding:4px 3px;text-align:center">
          <input type="number" min="0" step="1" value="${baseQty}" data-sync-idx="${i}" data-item="${itemKey}" data-harga="${_n(it.hargaSatuan)}" data-orig="${baseQty}"
            style="width:55px;padding:3px 4px;text-align:right;border:1px solid var(--border);border-radius:4px;
            font-size:11px;font-family:var(--font-mono);background:var(--surface);color:var(--text)"
            onfocus="this.select()" oninput="InventoryModule._updateSyncTotals()">
        </td>
        <td style="padding:5px 6px;text-align:center;font-size:10px;color:var(--text-3)">${it.satuan||''}</td>
        <td style="padding:5px 6px;text-align:center;font-size:9px">
          ${noMatch ? '<span style="color:#ef4444;font-weight:700">NO MATCH</span>' :
            isNew ? '<span style="color:#6366f1;font-weight:700">BARU</span>' :
            qtyChanged ? '<span style="color:#f59e0b;font-weight:700">UPDATE</span>' :
            '<span style="color:#10b981">OK</span>'}
        </td>
      </tr>`;
    }).join('');

    const checkedCount = checked.size;
    const syncableCount = syncItems.filter((it,i) => _items.some(x => (x.nama||'').toLowerCase() === (it.item||'').toLowerCase())).length;

    const mid = 'sync-preview-' + Utils.uid();
    window._syncPreviewMid = mid;
    Modal.open({
      id: mid, title: 'Sync Form Produksi → Activity Line', size: 'modal-xl',
      body: `
        <style>.modal-xl{max-width:750px!important}</style>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
          <div>
            <div style="font-size:14px;font-weight:700">${dateLabel}</div>
            <div style="font-size:12px;color:var(--primary);font-weight:600">${shiftLabel}</div>
          </div>
          <div style="text-align:right;font-size:11px;color:var(--text-3)">
            ${syncItems.length} item &middot; ${syncedLogs.length} sudah sync
          </div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap">
          ${(()=>{
            const aktTotal = syncItems.reduce((s,it)=>s+(_n(it.aktQty)>0?_n(it.aktQty):_n(it.estQty))*_n(it.hargaSatuan),0);
            const budgetShift = _n(form._budget) || _n(form.budgetBelanja) || 0;
            const sisaAkt = budgetShift > 0 ? budgetShift - aktTotal : 0;
            const rp = n => 'Rp '+Math.round(n).toLocaleString('id');
            return `
            <div style="flex:1;min-width:100px;background:var(--surface2);border:1px solid var(--border);border-radius:6px;padding:6px 10px">
              <div style="font-size:8px;font-weight:700;color:var(--text-3)">AKT TOTAL</div>
              <div style="font-size:13px;font-weight:800;color:#6366f1;font-family:var(--font-mono)">${rp(aktTotal)}</div>
            </div>
            <div style="flex:1;min-width:100px;background:var(--surface2);border:1px solid var(--border);border-radius:6px;padding:6px 10px">
              <div style="font-size:8px;font-weight:700;color:#f59e0b">REVISI TOTAL</div>
              <div style="font-size:13px;font-weight:800;color:#f59e0b;font-family:var(--font-mono)" id="sync-revisi-total">${rp(aktTotal)}</div>
            </div>
            <div style="flex:1;min-width:100px;background:${sisaAkt>=0?'rgba(16,185,129,.05)':'rgba(239,68,68,.05)'};border:1px solid ${sisaAkt>=0?'rgba(16,185,129,.2)':'rgba(239,68,68,.2)'};border-radius:6px;padding:6px 10px">
              <div style="font-size:8px;font-weight:700;color:${sisaAkt>=0?'#10b981':'#ef4444'}">SISA AKT</div>
              <div style="font-size:13px;font-weight:800;font-family:var(--font-mono);color:${sisaAkt>=0?'#10b981':'#ef4444'}" id="sync-sisa-total">${sisaAkt>=0?'+':'-'}${rp(Math.abs(sisaAkt))}</div>
              <div style="font-size:8px;color:var(--text-3)" id="sync-sisa-label" data-budget="${budgetShift}">${budgetShift>0?'Budget: '+rp(budgetShift):'budget belum tersedia'}</div>
            </div>`;
          })()}
        </div>
        <div style="font-size:10px;color:var(--text-3);margin-bottom:6px;display:flex;gap:12px">
          <span><span style="display:inline-block;width:10px;height:10px;background:rgba(99,102,241,.15);border-radius:2px;margin-right:3px;vertical-align:middle"></span>Baru</span>
          <span><span style="display:inline-block;width:10px;height:10px;background:rgba(245,158,11,.15);border-radius:2px;margin-right:3px;vertical-align:middle"></span>Qty berubah</span>
        </div>
        <div style="overflow-x:auto;border:1px solid var(--border);border-radius:8px">
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead><tr style="background:var(--surface2)">
              <th style="padding:5px;width:30px"></th>
              <th style="padding:5px 6px;text-align:left;font-size:9px;font-weight:700;color:var(--text-3)">ITEM</th>
              <th style="padding:5px 6px;text-align:right;font-size:9px;font-weight:700;color:var(--text-3)">AKT QTY</th>
              <th style="padding:5px 6px;text-align:center;font-size:9px;font-weight:700;color:#f59e0b">REVISI</th>
              <th style="padding:5px 6px;text-align:center;font-size:9px;font-weight:700;color:var(--text-3)">SAT</th>
              <th style="padding:5px 6px;text-align:center;font-size:9px;font-weight:700;color:var(--text-3)">STATUS</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div style="margin-top:10px;display:flex;align-items:center;justify-content:space-between">
          <span style="font-size:11px;color:var(--text-3)"><span class="sync-checked-count">${checkedCount}</span> / ${syncableCount} item dicentang</span>
          <div style="display:flex;gap:8px">
            <button class="btn btn-ghost" onclick="Modal.close(window._syncPreviewMid)">Batal</button>
            <button class="btn btn-primary" onclick="InventoryModule._confirmSync('${formId}')"
              style="background:#10b981;border-color:#10b981;${checkedCount?'':'opacity:.4;pointer-events:none'}">
              Sync ${checkedCount} Item
            </button>
          </div>
        </div>`,
      buttons: []
    });
  }

  function _toggleSyncCheck(formId, idx) {
    if (!_syncChecked[formId]) _syncChecked[formId] = new Set();
    const s = _syncChecked[formId];
    if (s.has(idx)) s.delete(idx); else s.add(idx);
    // Update button text + state tanpa refresh modal
    const cnt = s.size;
    const btn = document.querySelector('[onclick*="_confirmSync"]');
    if (btn) {
      btn.textContent = 'Sync ' + cnt + ' Item';
      btn.style.opacity = cnt ? '1' : '.4';
      btn.style.pointerEvents = cnt ? 'auto' : 'none';
    }
    const cntEl = document.querySelector('.sync-checked-count');
    if (cntEl) cntEl.textContent = cnt;
  }

  function _updateSyncTotals() {
    const rp = n => 'Rp '+Math.round(n).toLocaleString('id');
    let revTotal = 0, origTotal = 0;
    document.querySelectorAll('[data-sync-idx]').forEach(inp => {
      const qty = parseFloat(inp.value)||0;
      const harga = parseFloat(inp.dataset.harga)||0;
      const orig = parseFloat(inp.dataset.orig)||0;
      revTotal += qty * harga;
      origTotal += orig * harga;
      inp.style.borderColor = qty !== orig ? '#f59e0b' : 'var(--border)';
    });
    // Update Revisi Total
    const revEl = document.getElementById('sync-revisi-total');
    if (revEl) revEl.textContent = rp(revTotal);
    // Update Sisa AKT — budget - revisi total
    const sisaEl = document.getElementById('sync-sisa-total');
    const sisaLbl = document.getElementById('sync-sisa-label');
    if (sisaEl) {
      const budget = parseFloat(sisaLbl?.dataset?.budget)||0;
      if (budget > 0) {
        const sisa = budget - revTotal;
        sisaEl.textContent = (sisa>=0?'+':'-')+rp(Math.abs(sisa));
        sisaEl.style.color = sisa>=0?'#10b981':'#ef4444';
      }
    }
  }

  async function _confirmSync(formId) {
    let forms = [];
    try { forms = await DB.getDailyOrderForms(); } catch(e) {
      try { forms = JSON.parse(localStorage.getItem('becca_daily_order_forms')||'[]'); } catch {}
    }
    const form = forms.find(f => f.id === formId);
    if (!form) return;

    const syncTag = 'do_' + (form.tanggal||'').replace(/-/g,'') + '_' + form.shift;
    const shiftCode = (form.shift||'').startsWith('EVT') ? 'EVENT' :
      {S1:'SHIFT 1',S2:'SHIFT 2',SNK1:'SHIFT 1',SNK2:'SHIFT 2',SNK3:'SHIFT 3',SNK4:'SHIFT 3'}[form.shift]||form.shift;
    const checked = _syncChecked[formId] || new Set();
    const syncItems = (form.items||[]).filter(it => _n(it.estQty) > 0 || _n(it.aktQty) > 0);
    let synced = 0, revised = 0;

    // Read revised QTY from DOM — keyed by item name for safety
    const revInputs = document.querySelectorAll('[data-sync-idx]');
    const revByName = {};
    revInputs.forEach(inp => {
      const name = (inp.dataset.item||'').toLowerCase().trim();
      if (name) revByName[name] = parseFloat(inp.value)||0;
    });

    for (const [i, it] of syncItems.entries()) {
      if (!checked.has(i)) continue;
      const invItem = _items.find(x => (x.nama||'').toLowerCase() === (it.item||'').toLowerCase());
      if (!invItem) continue;

      const baseQty = _n(it.aktQty) > 0 ? _n(it.aktQty) : _n(it.estQty);
      const itemKey = (it.item||'').toLowerCase().trim();
      const revQty = revByName[itemKey] !== undefined ? revByName[itemKey] : baseQty;
      const qtyToSync = revQty;

      // Write revisi back as aktQty in form produksi
      it.aktQty = revQty;
      it.aktTotal = revQty * _n(it.hargaSatuan);
      if (revQty !== baseQty) {
        it._syncRevised = true;
        revised++;
      }

      const existing = _logs.find(l => l.syncTag === syncTag && l.itemId === invItem.id);
      const logData = {
        id: existing?.id || undefined,
        tgl: form.tanggal, itemId: invItem.id, itemNama: invItem.nama,
        jenis: 'KELUAR', jumlah: qtyToSync, harga: _n(it.hargaSatuan),
        kodeAktivitas: shiftCode, hpp: true,
        pengambil: 'Form Produksi',
        penanggungJawab: (typeof Auth!=='undefined'&&Auth.currentUser()) ? (Auth.currentUser().nama||Auth.currentUser().username||'Sync') : 'Sync',
        catatan: '', syncTag,
      };
      try {
        const saved = await DB.saveInventoryLog(logData);
        if (existing) { Object.assign(existing, saved); }
        else { _logs.unshift(saved); }
        synced++;
      } catch(e) { console.warn('[Sync]', e); }
    }

    // Always save form back — aktQty updated from revisi
    if (synced > 0) {
      form.updatedAt = new Date().toISOString();
      try { await DB.saveDailyOrderForm(form); } catch(e) { console.warn('[Sync] save form:', e); }
    }

    // Log sync activity (#5: history tercatat)
    DB.logActivity({type:'sync_inventory', detail:`Sync ${synced} item dari ${(form.shift||'').startsWith('EVT')?'Event':'Shift'} ${form.tanggal}${revised?' ('+revised+' revisi)':''}`,
      snapshot:{syncTag, formId, synced, revised}});

    _syncChecked[formId] = new Set();
    Modal.close(window._syncPreviewMid);
    const msg = [synced + ' item di-sync'];
    if (revised) msg.push(revised + ' revisi QTY');
    Notify.success(msg.join(', '));
    renderTransaksi();
  }

  /* ── Sync Belanja Pasar → Inventory (MASUK) ─── */
  let _bpSyncChecked = {};
  async function syncBelanjaPasar(docId) {
    if (!_bpDocsCache) { try { _bpDocsCache = await DB.getBelanjaPasar(); } catch { _bpDocsCache = []; } }
    const bpDocs = _bpDocsCache;
    const doc = bpDocs.find(d => d.id === docId);
    if (!doc || !doc.kasItems?.length) { Notify.warning('Data belanja pasar tidak ditemukan'); return; }

    const syncTag = 'bp_' + doc.id;
    const syncedLogs = _logs.filter(l => l.syncTag === syncTag);
    const bpItems = doc.kasItems.filter(it => _n(it.aktQty) > 0);

    if (!_bpSyncChecked[docId]) _bpSyncChecked[docId] = new Set();
    const checked = _bpSyncChecked[docId];

    const rows = bpItems.map((it, i) => {
      const invItem = _items.find(x => (x.nama||'').toLowerCase() === (it.item||'').toLowerCase());
      const existing = syncedLogs.find(l => (l.itemNama||'').toLowerCase() === (it.item||'').toLowerCase());
      const noMatch = !invItem;
      const isChecked = checked.has(i);
      const isNew = !existing;
      const highlight = isNew ? 'background:rgba(8,145,178,.06)' : '';
      return `<tr style="${highlight};border-bottom:1px solid var(--border)">
        <td style="padding:5px;text-align:center">
          ${noMatch ? '<span style="color:#ef4444;font-size:9px">-</span>' :
            `<input type="checkbox" ${isChecked?'checked':''} onchange="InventoryModule._toggleBPSyncCheck('${docId}',${i})"
              style="width:15px;height:15px;accent-color:#0891b2;cursor:pointer">`}
        </td>
        <td style="padding:5px 6px;font-weight:600;font-size:11px${noMatch?';color:#ef4444;text-decoration:line-through':''}">${Utils.esc(it.item||'')}</td>
        <td style="padding:5px 6px;text-align:right;font-family:var(--font-mono);font-size:11px;font-weight:700">${_n(it.aktQty)}</td>
        <td style="padding:5px 6px;text-align:center;font-size:10px;color:var(--text-3)">${it.satuan||''}</td>
        <td style="padding:5px 6px;text-align:right;font-family:var(--font-mono);font-size:11px">Rp ${Math.round(_n(it.aktHarga)).toLocaleString('id')}</td>
        <td style="padding:5px 6px;text-align:center;font-size:9px">
          ${noMatch ? '<span style="color:#ef4444;font-weight:700">NO MATCH</span>' :
            isNew ? '<span style="color:#0891b2;font-weight:700">BARU</span>' :
            '<span style="color:#10b981">OK</span>'}
        </td>
      </tr>`;
    }).join('');

    const syncableCount = bpItems.filter(it => _items.some(x => (x.nama||'').toLowerCase() === (it.item||'').toLowerCase())).length;
    const mid = 'bp-sync-' + Utils.uid();
    window._bpSyncMid = mid;
    Modal.open({
      id: mid, title: '🛒 Sync Belanja Pasar → Inventory (MASUK)', size: 'modal-xl',
      body: `
        <style>.modal-xl{max-width:700px!important}</style>
        <div style="display:flex;justify-content:space-between;margin-bottom:12px">
          <div><div style="font-size:14px;font-weight:700">${doc.periode||'-'}</div>
            <div style="font-size:11px;color:#0891b2;font-weight:600">Belanja Pasar → MASUK inventory</div></div>
          <div style="font-size:11px;color:var(--text-3)">${bpItems.length} item · ${syncedLogs.length} synced</div>
        </div>
        <div style="overflow-x:auto;max-height:50vh;overflow-y:auto">
          <table style="width:100%;border-collapse:collapse;font-size:12px"><thead>
            <tr style="background:rgba(8,145,178,.08)"><th style="padding:5px;width:30px">✓</th><th style="padding:5px;text-align:left">Item</th><th style="padding:5px;text-align:right;width:60px">QTY</th><th style="padding:5px;width:50px">Sat</th><th style="padding:5px;text-align:right;width:80px">Harga</th><th style="padding:5px;width:70px">Status</th></tr>
          </thead><tbody>${rows}</tbody></table>
        </div>
        <div style="margin-top:10px;display:flex;align-items:center;justify-content:space-between">
          <span style="font-size:11px;color:var(--text-3)"><span class="bp-sync-cnt">${checked.size}</span> / ${syncableCount} item</span>
          <div style="display:flex;gap:8px">
            <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
            <button class="btn btn-primary" onclick="InventoryModule._confirmBPSync('${docId}')"
              style="background:#0891b2;border-color:#0891b2;${checked.size?'':'opacity:.4;pointer-events:none'}">
              Sync ${checked.size} Item
            </button>
          </div>
        </div>`,
      buttons: []
    });
  }

  function _toggleBPSyncCheck(docId, idx) {
    if (!_bpSyncChecked[docId]) _bpSyncChecked[docId] = new Set();
    const s = _bpSyncChecked[docId];
    if (s.has(idx)) s.delete(idx); else s.add(idx);
    const cnt = s.size;
    const btn = document.querySelector('[onclick*="_confirmBPSync"]');
    if (btn) { btn.textContent = 'Sync ' + cnt + ' Item'; btn.style.opacity = cnt?'1':'.4'; btn.style.pointerEvents = cnt?'auto':'none'; }
    const cntEl = document.querySelector('.bp-sync-cnt');
    if (cntEl) cntEl.textContent = cnt;
  }

  async function _confirmBPSync(docId) {
    if (!_bpDocsCache) { try { _bpDocsCache = await DB.getBelanjaPasar(); } catch { _bpDocsCache = []; } }
    const doc = _bpDocsCache.find(d => d.id === docId);
    if (!doc) return;

    const syncTag = 'bp_' + doc.id;
    const checked = _bpSyncChecked[docId] || new Set();
    const bpItems = (doc.kasItems||[]).filter(it => _n(it.aktQty) > 0);
    let synced = 0;

    for (const [i, it] of bpItems.entries()) {
      if (!checked.has(i)) continue;
      const invItem = _items.find(x => (x.nama||'').toLowerCase() === (it.item||'').toLowerCase());
      if (!invItem) continue;

      const existing = _logs.find(l => l.syncTag === syncTag && l.itemId === invItem.id);
      const logData = {
        id: existing?.id || undefined,
        tgl: new Date().toISOString().slice(0,10),
        itemId: invItem.id, itemNama: invItem.nama,
        jenis: 'MASUK', jumlah: _n(it.aktQty), harga: _n(it.aktHarga),
        kodeAktivitas: 'BELANJA PASAR', hpp: false,
        pengambil: 'Belanja Pasar',
        penanggungJawab: Auth.currentUser()?.nama || 'Sync',
        catatan: doc.periode || '',
        syncTag,
        sourceFormIds: (doc.selectedForms||[]).map(sf => sf.formId),
      };
      try {
        const saved = await DB.saveInventoryLog(logData);
        if (existing) Object.assign(existing, saved);
        else _logs.unshift(saved);
        synced++;
      } catch(e) { console.warn('[BPSync]', e); }
    }

    if (synced > 0) {
      doc.invSyncStatus = 'synced';
      doc.invSyncedAt = new Date().toISOString();
      doc.invSyncedBy = Auth.currentUser()?.nama || '-';
      try { await DB.saveBelanjaPasar(doc); } catch {}
    }

    DB.logActivity({type:'sync_belanja_pasar', detail:`Sync ${synced} item belanja pasar → inventory (MASUK)`, snapshot:{syncTag, docId, synced}});
    _bpSyncChecked[docId] = new Set();
    Modal.close(window._bpSyncMid);
    Notify.success(synced + ' item MASUK ke inventory');
    renderTransaksi();
  }

  async function deleteBPSync(docId) {
    const role = Auth.currentUser()?.role;
    if (role !== 'superadmin' && role !== 'admin') { Notify.warning('Hanya Admin/Superadmin'); return; }

    // Refresh logs from DB to get accurate sync state
    try { _logs = await DB.getInventory(); _logs.sort((a,b)=>(b.tgl||'').localeCompare(a.tgl||'')); } catch {}
    const syncTag = 'bp_' + docId;
    const syncedLogs = _logs.filter(l => l.syncTag === syncTag);

    // Use cached docs
    if (!_bpDocsCache) { try { _bpDocsCache = await DB.getBelanjaPasar(); } catch { _bpDocsCache = []; } }
    const doc = _bpDocsCache.find(d => d.id === docId);
    const periode = doc?.periode || '-';

    // First confirmation
    const ok1 = await Modal.confirm({
      title: 'Hapus Sync Belanja Pasar',
      message: `<div style="font-size:13px">
        <p>Hapus sync <strong>🛒 ${periode}</strong>?</p>
        ${syncedLogs.length > 0 ? `<div style="margin-top:10px;padding:10px;background:rgba(239,68,68,.06);border:1px solid rgba(239,68,68,.2);border-radius:8px">
          <div style="font-weight:700;color:#ef4444;margin-bottom:4px">⚠ ${syncedLogs.length} item MASUK akan dihapus dari Activity Line:</div>
          <div style="max-height:150px;overflow-y:auto;font-size:11px;color:var(--text-2)">
            ${syncedLogs.map(l => `• ${Utils.esc(l.itemNama)} — ${l.jumlah} ${Utils.esc(l.satuan||'')}`).join('<br>')}
          </div>
          <div style="font-size:11px;color:#ef4444;margin-top:6px;font-weight:600">Stok inventory akan berkurang sesuai jumlah yang dihapus.</div>
        </div>` : '<p style="color:var(--text-3);margin-top:8px">Belum ada item yang ter-sync.</p>'}
      </div>`,
      danger: true,
      confirmText: 'Lanjut Hapus',
    });
    if (!ok1) return;

    // Second confirmation
    const ok2 = await Modal.confirm({
      title: 'Konfirmasi Ulang — Hapus Permanen',
      message: `<p style="color:#ef4444;font-weight:700;font-size:15px">⚠ Tindakan ini TIDAK BISA dibatalkan.</p>
        <p style="margin-top:10px"><strong>${syncedLogs.length} log MASUK</strong> akan dihapus permanen dan stok inventory akan berkurang.</p>
        <p style="margin-top:8px">Yakin ingin melanjutkan?</p>`,
      danger: true,
      confirmText: 'Ya, Hapus Permanen',
    });
    if (!ok2) return;

    // Delete all synced logs
    let deleted = 0;
    for (const log of syncedLogs) {
      try {
        await DB.deleteInventoryLog(log.id);
        _logs = _logs.filter(l => l.id !== log.id);
        deleted++;
      } catch(e) { console.warn('[DeleteBPSync]', e); }
    }

    // Reset doc sync status
    if (doc) {
      doc.invSyncStatus = null;
      doc.invSyncedAt = null;
      doc.invSyncedBy = null;
      try { await DB.saveBelanjaPasar(doc); } catch {}
    }

    // Recalc stock
    _recalcStok();

    DB.logActivity({type:'delete_bp_sync', detail:`Hapus sync belanja pasar ${periode}: ${deleted} log MASUK dihapus`, snapshot:{syncTag, docId, deleted}});
    Notify.success(`${deleted} log MASUK dihapus dari inventory`);
    renderTransaksi();
  }

  function _n(v) { return Number(v)||0; }

  function reArrangeInv() {
    _invLogPage = 1;
    _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
    renderTransaksi();
    Notify.success('Data diurutkan berdasarkan tanggal');
  }

  function renderTransaksi() {
    const canEdit = Auth.can('inventory','edit');
    const sorted  = [..._logs]
      .filter(l => l.jenis !== 'OPNAME' && l.jenis !== 'REQUEST')
      .filter(l => !_logFilterNama || (l.itemNama||'').toLowerCase().includes(_logFilterNama))
      .filter(l => !_logFilterTgl  || (l.tgl||'') === _logFilterTgl);

    const totalPages = Math.max(1, Math.ceil(sorted.length / _invLogPerPage));
    if (_invLogPage > totalPages) _invLogPage = totalPages;
    const offset   = (_invLogPage - 1) * _invLogPerPage;
    const pageData = sorted.slice(offset, offset + _invLogPerPage);

    if (!document.getElementById('inv-ss-style')) {
      const st=document.createElement('style'); st.id='inv-ss-style';
      st.textContent=`
        .iv-tbl{width:100%;border-collapse:collapse;font-size:13px;}
        .iv-tbl th{background:var(--surface2);color:var(--text-3);font-size:10px;text-transform:uppercase;
          letter-spacing:.05em;padding:7px 8px;border:1px solid var(--border);white-space:nowrap;
          position:sticky;top:0;z-index:2;}
        .iv-tbl td{border:1px solid var(--border);padding:0;height:32px;background:var(--surface);vertical-align:middle;}
        .iv-tbl td .ivc{display:flex;align-items:center;padding:0 8px;height:32px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px;}
        .iv-tbl tr.iv-view:hover td{background:var(--surface2);cursor:pointer;}
        .iv-tbl tr.iv-editing td{background:rgba(99,102,241,.06)!important;outline:1px solid var(--primary);outline-offset:-1px;}
        .iv-inp{width:100%;height:32px;border:none;outline:none;padding:0 6px;background:transparent;color:var(--text);font-size:13px;font-family:var(--font);box-sizing:border-box;}
        .iv-inp:focus{background:rgba(99,102,241,.08)}
        .iv-sel{width:100%;height:32px;border:none;outline:none;padding:0 4px;background:var(--surface3);color:var(--text);font-size:12px;font-family:var(--font);cursor:pointer;}
        .iv-num{text-align:right;font-family:var(--font-mono);}
        .iv-num .ivc{justify-content:flex-end;}
        .iv-del{width:26px;height:26px;border:none;background:transparent;cursor:pointer;color:var(--text-3);border-radius:4px;display:flex;align-items:center;justify-content:center;margin:auto;transition:all .15s;}
        .iv-del:hover{background:rgba(239,68,68,.15);color:var(--danger);}
        .iv-saved{animation:ivSv .5s ease;}@keyframes ivSv{0%{background:rgba(34,197,94,.25)}100%{background:transparent}}
        .iv-tbl tr.iv-synced td{background:rgba(139,92,246,.04)!important;border-left-color:rgba(139,92,246,.15)}
        .iv-tbl tr.iv-synced:hover td{background:rgba(139,92,246,.1)!important}
        .iv-tbl tr.iv-synced td:first-child{border-left:3px solid #8b5cf6!important}
        .iv-tbl tr.iv-bp-synced td{background:rgba(8,145,178,.04)!important}
        .iv-tbl tr.iv-bp-synced:hover td{background:rgba(8,145,178,.1)!important}
        .iv-tbl tr.iv-bp-synced td:first-child{border-left:3px solid #0891b2!important}
      `;
      document.head.appendChild(st);
    }

    const tab = document.getElementById('inv-tab-transaksi');
    if (!tab) return;

    // ── Sync Dashboard ──
    _renderSyncDashboard(tab);

    // ── Filter bar: only inject once so typing doesn't lose focus ──
    if (!document.getElementById('inv-log-filter')) {
      const bar = document.createElement('div');
      bar.id = 'inv-log-filter';
      bar.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px';
      bar.innerHTML = `
        <input id="inv-log-search" type="text" placeholder="Cari nama barang…"
          oninput="InventoryModule.setLogFilterNama(this.value)"
          style="padding:7px 11px;border:1px solid var(--border);border-radius:8px;background:var(--surface);color:var(--text);font-size:12px;width:200px">
        <input id="inv-log-date" type="date"
          onchange="InventoryModule.setLogFilterTgl(this.value)"
          style="padding:7px 11px;border:1px solid var(--border);border-radius:8px;background:var(--surface);color:var(--text);font-size:12px">
        <button onclick="UndoRedo.undo('inv')" title="Undo (Ctrl+Z)" style="height:30px;width:30px;min-width:30px;border-radius:var(--r-sm);border:1px solid var(--border2);background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text-2);font-size:13px">↩</button>
        <button onclick="UndoRedo.redo('inv')" title="Redo (Ctrl+Shift+Z)" style="height:30px;width:30px;min-width:30px;border-radius:var(--r-sm);border:1px solid var(--border2);background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text-2);font-size:13px">↪</button>
        <button onclick="InventoryModule.reArrangeInv()" title="Urutkan berdasarkan tanggal" style="height:30px;padding:0 10px;border-radius:var(--r-sm);border:1px solid var(--border2);background:transparent;cursor:pointer;display:flex;align-items:center;gap:4px;color:var(--text-2);font-size:11px;font-weight:600;white-space:nowrap"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><path d="M3 6h18M3 12h12M3 18h6"/></svg>Re-arrange</button>
        <button id="inv-log-reset" class="filter-reset-btn" onclick="InventoryModule.clearLogFilter()">↺</button>
        <button title="Lihat aktivitas terbaru" onclick="Utils.openActivityDrawer('inventory')"
          style="height:30px;padding:0 12px;border-radius:var(--r-sm);border:1px solid var(--border2);background:transparent;cursor:pointer;display:inline-flex;align-items:center;gap:5px;color:var(--text-2);font-size:12px;font-weight:500;white-space:nowrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          Aktivitas
        </button>
        <span id="inv-log-count" style="font-size:11px;color:var(--text-3);margin-left:auto"></span>
      `;
      tab.insertBefore(bar, tab.firstChild);
    }
    // Sync filter bar state without touching focused element
    const focused = document.activeElement?.id;
    if (focused !== 'inv-log-search') {
      const s = document.getElementById('inv-log-search');
      if (s) s.value = _logFilterNama;
    }
    if (focused !== 'inv-log-date') {
      const d = document.getElementById('inv-log-date');
      if (d) d.value = _logFilterTgl;
    }
    const resetBtn = document.getElementById('inv-log-reset');
    if (resetBtn) {
      if (_logFilterNama || _logFilterTgl) resetBtn.classList.add('active');
      else resetBtn.classList.remove('active');
    }
    const countEl = document.getElementById('inv-log-count');
    if (countEl) countEl.textContent = sorted.length + ' baris';
    // Update undo/redo button state
    document.querySelectorAll('#inv-log-filter button[onclick*="UndoRedo"]').forEach(btn => {
      const isUndo = btn.onclick?.toString().includes('undo');
      const canDo = isUndo ? UndoRedo.canUndo('inv') : UndoRedo.canRedo('inv');
      btn.style.opacity = canDo ? '1' : '.3';
      btn.style.pointerEvents = canDo ? 'auto' : 'none';
    });

    // ── Table: always re-render ──
    let tableDiv = document.getElementById('inv-log-table');
    if (!tableDiv) {
      tableDiv = document.createElement('div');
      tableDiv.id = 'inv-log-table';
      tab.appendChild(tableDiv);
    }
    tableDiv.innerHTML = `
      ${canEdit ? '<div style="margin-bottom:8px"><span style="font-size:11px;color:var(--text-3);font-style:italic">Klik baris untuk edit · Enter untuk simpan · + untuk tambah baris baru</span></div>' : ''}
      <div style="overflow-x:auto;-webkit-overflow-scrolling:touch;overscroll-behavior-x:contain;border:1px solid var(--border);border-radius:var(--r-lg)">
        <table class="iv-tbl" id="inv-grid" data-grid-select>
          <thead><tr>
            <th style="width:32px;padding:0;text-align:center">
              ${canEdit
                ? `<button title="Tambah Baris Baru" onclick="InventoryModule.addLogRow()"
                    style="width:26px;height:26px;border-radius:6px;
                           background:rgba(99,102,241,.25);
                           border:1.5px solid rgba(99,102,241,.5);
                           cursor:pointer;color:var(--primary-h);
                           font-size:15px;font-weight:900;line-height:1;
                           display:flex;align-items:center;justify-content:center;
                           transition:all .15s;margin:auto;"
                    onmouseover="this.style.background='var(--primary)';this.style.color='white';this.style.borderColor='var(--primary)'"
                    onmouseout="this.style.background='rgba(99,102,241,.25)';this.style.color='var(--primary-h)';this.style.borderColor='rgba(99,102,241,.5)'">+</button>`
                : '<span style="color:var(--text-3);font-size:11px">#</span>'}
            </th>
            <th style="width:108px">Tanggal</th>
            <th style="min-width:160px">Nama Barang</th>
            <th style="width:90px">Jenis</th>
            <th style="width:75px" class="iv-num">Jumlah</th>
            <th style="width:100px" class="iv-num">Harga (Rp)</th>
            <th style="width:110px">Kode Aktivitas${Utils.helpTip('Tag tujuan pemakaian item: SHIFT 1, SHIFT 2, EVENT, dll. Auto-fill saat sync dari Form Produksi.')}</th>
            <th style="width:80px;text-align:center" id="hpp-ai-header">HPP <span
              style="font-size:9px;background:rgba(99,102,241,.2);color:var(--primary-h);border-radius:3px;padding:1px 4px;margin-left:4px;vertical-align:middle;font-weight:700;cursor:pointer"
              onclick="InventoryModule._showHPPAIInfo()"
              title="Klik untuk lihat statistik AI HPP">AI</span>${Utils.helpTip('HPP = Harga Pokok Penjualan. Ditandai HPP berarti dipakai untuk produksi/jual. Non-HPP = pemakaian internal (stok pribadi, dll). AI auto-suggest berdasarkan history.')}</th>
            <th style="width:110px">Pengambil</th>
            <th style="width:130px">Penanggung Jawab</th>
            <th style="min-width:140px">Catatan</th>
            ${canEdit ? '<th style="width:32px"></th>' : ''}
            ${canEdit ? `<th style="width:28px;padding:0;text-align:center"><input type="checkbox" title="Pilih semua" onchange="InventoryModule._bulkToggleAll(this.checked)" style="cursor:pointer"></th>` : ''}
          </tr></thead>
          <tbody id="inv-tbody">
            ${pageData.length ? pageData.map((r,i)=>_ivRowView(r,i+1+offset,canEdit)).join('') :
              (_logsLoaded
                ? `<tr><td colspan="${canEdit?14:11}" style="text-align:center;padding:40px;color:var(--text-3)">Belum ada data. Klik + di header untuk mulai.</td></tr>`
                : (Utils.skeletonRows ? Utils.skeletonRows(canEdit?14:11, 8) : `<tr><td colspan="${canEdit?14:11}" style="text-align:center;padding:40px;color:var(--text-3)">Memuat...</td></tr>`))}
          </tbody>
        </table>
      </div>
      ${UI.pagination({ page: _invLogPage, totalPages: totalPages, total: sorted.length, perPage: _invLogPerPage, onPage: 'InventoryModule.goInvLogPage', onPerPage: 'InventoryModule.setInvLogPerPage', label: 'baris' })}
    `;
    // Wire GridSelect drag-copy & paste
    if (window.GridSelect) {
      GridSelect.onFill('inv-grid', _onGridFill);
      GridSelect.onPaste('inv-grid', _onGridPaste);
    }
  }

  // GridSelect column map: index → field name
  const _IV_COL_MAP = ['','tgl','itemNama','jenis','jumlah','harga','kodeAktivitas','hpp','pengambil','penanggungJawab','catatan'];

  function _onGridFill(tblId, colIdx, srcRow, targetRows, val) {
    const tbody = document.getElementById('inv-tbody');
    if (!tbody) return;
    const key = _IV_COL_MAP[colIdx];
    if (!key) return;
    const isNum = key==='jumlah'||key==='harga';
    const parsed = isNum ? parseFloat(String(val).replace(/[Rp\s\u00a0.]/g,'').replace(',','.'))||0 : val;
    let saved = 0;
    targetRows.forEach(ri => {
      const tr = tbody.children[ri]; if (!tr) return;
      const id = tr.dataset.id;
      const row = _logs.find(r=>r.id===id);
      if (!row || _invLocked.has(id)) return;
      row[key] = parsed;
      if (key==='jumlah'||key==='harga') _recalcStok();
      DB.saveInventoryLog({...row}).catch(()=>{});
      saved++;
    });
    if (saved) { Notify.success(saved+' baris diperbarui'); renderTransaksi(); renderStok(); }
  }

  function _onGridPaste(tblId, startRow, startCol, pasteRows) {
    const tbody = document.getElementById('inv-tbody');
    if (!tbody) return;
    let saved = 0;
    pasteRows.forEach((cols, ri) => {
      const tr = tbody.children[startRow+ri]; if (!tr) return;
      const id = tr.dataset.id;
      const row = _logs.find(r=>r.id===id);
      if (!row || _invLocked.has(id)) return;
      cols.forEach((val, ci) => {
        const key = _IV_COL_MAP[startCol+ci];
        if (!key) return;
        const isNum = key==='jumlah'||key==='harga';
        row[key] = isNum ? parseFloat(String(val).replace(/[Rp\s\u00a0.]/g,'').replace(',','.'))||0 : val;
      });
      DB.saveInventoryLog({...row}).catch(()=>{});
      saved++;
    });
    if (saved) { _recalcStok(); Notify.success(saved+' baris diperbarui'); renderTransaksi(); renderStok(); }
  }

  function _ivRowView(r, rowNum, canEdit) {
    const jColor = r.jenis==='MASUK'?'var(--success)':r.jenis==='KELUAR'?'var(--danger)':'var(--warning)';
    const isSync = !!r.syncTag;
    const isBPSync = isSync && (r.syncTag||'').startsWith('bp_');
    const syncClass = isBPSync ? ' iv-bp-synced' : isSync ? ' iv-synced' : '';
    const _le = _lastEditMap[r.id];
    const _leTip = _le ? `Terakhir diedit: ${Utils.esc(_le.by)} · ${Utils.timeAgo(_le.at)}` : '';
    return `<tr class="iv-view${syncClass}" id="iv-row-${r.id}" data-id="${r.id}"
              ${_leTip ? `title="${_leTip}"` : ''}
              ${canEdit && !_invLocked.has(r.id) ? `ondblclick="InventoryModule.startLogEdit('${r.id}',event.target.closest('td')?.dataset?.field)"` : ''}>
      <td onclick="event.stopPropagation();${_invLocked.has(r.id)?`InventoryModule.unlockInvRow('${r.id}')`:'void(0)'}"
          title="${_invLocked.has(r.id)?'Klik untuk buka kunci':''}"
          style="cursor:${_invLocked.has(r.id)?'pointer':'default'}">
        <div class="ivc" style="justify-content:center;color:var(--text-3);font-size:11px">
          ${_invLocked.has(r.id) ? '🔒' : rowNum}
        </div>
      </td>
      <td data-field="ivf-tgl-${r.id}"><div class="ivc">${r.tgl?(r.tgl.split('-').reverse().join('-')):''}</div></td>
      <td data-field="ivf-item-txt-${r.id}"><div class="ivc">${Utils.esc(r.itemNama||'')}${isBPSync?'<span style="font-size:8px;background:rgba(8,145,178,.15);color:#0891b2;padding:1px 4px;border-radius:3px;margin-left:4px;font-weight:700;vertical-align:middle">PASAR</span>':isSync?'<span style="font-size:8px;background:rgba(139,92,246,.15);color:#8b5cf6;padding:1px 4px;border-radius:3px;margin-left:4px;font-weight:700;vertical-align:middle">SYNC</span>':''}</div></td>
      <td data-field="ivf-jenis-${r.id}"><div class="ivc"><span class="badge" style="background:${jColor}18;color:${jColor};border:1px solid ${jColor}40;font-size:10px">${r.jenis||''}</span></div></td>
      <td data-field="ivf-jumlah-${r.id}" class="iv-num"><div class="ivc">${r.jumlah||0}</div></td>
      <td data-field="ivf-harga-${r.id}" class="iv-num"><div class="ivc">${r.harga?Utils.formatRupiah(r.harga):'-'}</div></td>
      <td data-field="ivf-kode-${r.id}"><div class="ivc">${r.kodeAktivitas||''}</div></td>
      <td data-field="ivf-hpp-${r.id}" style="text-align:center"><div class="ivc" style="justify-content:center">
        ${r.jenis==='MASUK'?'<span style="font-size:11px;color:var(--text-3)">—</span>'
          :r.hpp===true||r.hpp==='ya'?'<span style="font-size:11px;font-weight:600;color:var(--success)">HPP</span>'
          :r.hpp===false||r.hpp==='tidak'?'<span style="font-size:11px;color:var(--text-3)">Non-HPP</span>'
          :'<span style="font-size:11px;font-weight:600;color:var(--success)">HPP</span>'}
      </div></td>
      <td data-field="ivf-sup-${r.id}"><div class="ivc">${Utils.esc(r.pengambil||'')}</div></td>
      <td data-field="ivf-pj-${r.id}"><div class="ivc">${Utils.esc(r.penanggungJawab||'')}</div></td>
      <td data-field="ivf-cat-${r.id}"><div class="ivc">${Utils.esc(r.catatan||'')}</div></td>
      ${canEdit?`<td>
        <div style='display:flex;gap:2px;align-items:center'>
          ${_invLocked.has(r.id)?
            `<button onclick='event.stopPropagation();InventoryModule.unlockInvRow("${r.id}")'
              title='Buka kunci untuk edit'
              style='width:22px;height:22px;border-radius:4px;border:1px solid rgba(99,102,241,.4);background:rgba(99,102,241,.1);cursor:pointer;color:var(--primary-h);font-size:12px;display:flex;align-items:center;justify-content:center;flex-shrink:0'
              onmouseover='this.style.background="var(--primary)";this.style.color="white"'
              onmouseout='this.style.background="rgba(99,102,241,.1)";this.style.color="var(--primary-h)"'>🔓</button>`
            :`<button onclick='event.stopPropagation();InventoryModule.startLogEdit("${r.id}")'
              title='Edit baris' style='width:22px;height:22px;border-radius:4px;border:1px solid var(--border);background:transparent;cursor:pointer;color:var(--text-3);font-size:12px;display:flex;align-items:center;justify-content:center;flex-shrink:0'
              onmouseover='this.style.background="var(--surface2)"' onmouseout='this.style.background="transparent"'>✎</button>`}
          <button class='iv-del' onclick='event.stopPropagation();InventoryModule.deleteLogRow("${r.id}")' title='Hapus'>
            <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' width='12' height='12'><polyline points='3,6 5,6 21,6'/><path d='M19 6l-1 14H6L5 6'/></svg>
          </button>
        </div>
      </td>`:''}
      ${canEdit?`<td style="width:28px;padding:0;text-align:center" onclick="event.stopPropagation()">
        <input type="checkbox" class="iv-bulk-chk" data-id="${r.id}" ${_bulkSelected.has(r.id)?'checked':''}
          onchange="InventoryModule._bulkToggle('${r.id}',this.checked)" style="cursor:pointer">
      </td>`:''}\n    </tr>`;
  }

  function _ivRowEdit(r, rowNum, canEdit) {
    const jenisOpts = ['MASUK','KELUAR'].map(j=>`<option value="${j}" ${r.jenis===j?'selected':''}>${j}</option>`).join('');
    const curNama   = r.itemId ? (_items.find(i=>i.id===r.itemId)?.nama || r.itemNama || '') : '';
    return `<tr class="iv-editing" id="iv-row-${r.id}" data-id="${r.id}" onclick="event.stopPropagation()">
      <td><div class="ivc" style="justify-content:center;color:var(--primary-h);font-size:11px">${rowNum}</div></td>
      <td><input class="iv-inp" type="date" value="${r.tgl||''}" id="ivf-tgl-${r.id}" onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')"></td>
      <td style="position:relative;min-width:150px">
        <input type="hidden" id="ivf-item-${r.id}" value="${r.itemId||''}" data-nama="${Utils.esc(curNama)}">
        <input class="iv-inp" id="ivf-item-txt-${r.id}" type="text" autocomplete="off"
          placeholder="Cari barang..." value="${Utils.esc(curNama)}" style="min-width:140px"
          onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')">
      </td>
      <td><select class="iv-sel" id="ivf-jenis-${r.id}"
            onchange="InventoryModule._onJenisChange('${r.id}')"
            onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')"
            ${!r.itemId ? 'disabled style="opacity:.4;cursor:not-allowed" title=\"Pilih barang dulu\"' : ''}>${jenisOpts}</select></td>
      <td class="iv-num"><input class="iv-inp" type="text" inputmode="decimal" value="${r.jumlah||0}" id="ivf-jumlah-${r.id}" style="text-align:right"
        oninput="InventoryModule._onQtyChange('${r.id}',this.value)"
        onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')"></td>
      <td class="iv-num"><input class="iv-inp" type="text" inputmode="numeric" value="${Utils.formatRupiah(r.harga||0)}" id="ivf-harga-${r.id}" style="text-align:right"
        onfocus="this.value=Utils.parseNum(this.value);this.select()"
        onblur="this.value=Utils.formatRupiah(Utils.parseNum(this.value))"
        onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')"></td>
      <td><select class="iv-sel" id="ivf-kode-${r.id}"
            onchange="InventoryModule._onKodeChange('${r.id}')"
            onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')">
          ${['','SHIFT 1','SHIFT 2','SHIFT 3','RETUR / RUSAK','PENJUALAN','EVENT','STOCK IN','OPNAME'].map(k=>'<option value="'+k+'" '+(r.kodeAktivitas===k?'selected':'')+'>'+( k||'— Pilih —')+'</option>').join('')}
        </select></td>
      <td style="text-align:center;padding:0 4px">
        <select class="iv-sel" id="ivf-hpp-${r.id}" style="width:80px;font-size:11px"
          onchange="InventoryModule._updateHPPBadge('${r.id}',this.value==='ya')"
          onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')">
          <option value="" ${!r.hpp&&r.hpp!==false?'selected':''}>— AI —</option>
          <option value="ya" ${r.hpp===true||r.hpp==='ya'?'selected':''}>Ya</option>
          <option value="tidak" ${r.hpp===false||r.hpp==='tidak'?'selected':''}>Tidak</option>
        </select>
      </td>
      <td><input class="iv-inp" type="text" value="${(r.pengambil||'').replace(/"/g,'&quot;')}" id="ivf-sup-${r.id}" placeholder="Pengambil" onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')"></td>
      <td><input class="iv-inp" type="text" value="${(r.penanggungJawab||'').replace(/"/g,'&quot;')}" id="ivf-pj-${r.id}" placeholder="Penanggung Jawab" onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')"></td>
      <td><input class="iv-inp" type="text" value="${(r.catatan||'').replace(/"/g,'&quot;')}" id="ivf-cat-${r.id}" placeholder="Catatan"
        onkeydown="InventoryModule._logRowKeyDown(event,'${r.id}')"></td>
      ${canEdit?`<td><button class="iv-del" style="color:var(--success)" onclick="event.stopPropagation();InventoryModule.commitLogEdit('${r.id}')" title="Simpan">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><polyline points="20,6 9,17 4,12"/></svg>
      </button></td>`:''}
      ${canEdit?'<td style="width:28px"></td>':''}
    </tr>`;
  }

  // ============================================================
  // AI HPP — dengan Learning Capability
  // Setiap keputusan user disimpan ke localStorage sebagai training data
  // AI memprioritaskan learned rules di atas built-in rules
  // ============================================================
  const _HPP_STORAGE_KEY = 'becca_hpp_ai_learned';

  const _HPP_BUILTIN = {
    isHPP: [
      {keys:['SHIFT 1','SHIFT 2','SHIFT 3','PENJUALAN','EVENT'], match:'kode'},
      {keys:['KELUAR'], match:'jenis'},
      {keys:['ayam','daging','ikan','sapi','udang','telur','sayur','buah','beras','minyak','tepung',
              'gula','garam','bumbu','rempah','santan','tahu','tempe','susu','wortel','kentang',
              'bawang','tomat','cabe','cabai','merica','jahe','kunyit','kencur','cabai','sosis',
              'nugget','fillet','tulang','hati','ampela','usus','ceker','kepala'], match:'nama'},
    ],
    notHPP: [
      {keys:['RETUR / RUSAK','STOCK IN','OPNAME'], match:'kode'},
      {keys:['MASUK','OPNAME'], match:'jenis'},
      {keys:['bensin','solar','listrik','pdam','pulsa','gaji','seragam','alat','kemasan',
              'plastik','sabun','deterjen','pembersih','tisu','tissue','sarung','gelang',
              'stiker','label','spidol','pena','buku','printer','tinta'], match:'nama'},
    ]
  };

  // Load / save learned data
  function _hppLearnedLoad() {
    try { return JSON.parse(localStorage.getItem(_HPP_STORAGE_KEY) || '{"items":{},"keywords":{}}'); }
    catch { return {items:{}, keywords:{}}; }
  }

  function _hppLearnedSave(data) {
    try { localStorage.setItem(_HPP_STORAGE_KEY, JSON.stringify(data)); } catch{}
  }

  // Simpan keputusan user (dipanggil saat user ubah value HPP dropdown)
  function hppLearn(itemNama, kode, jenis, userDecision) {
    if (userDecision === null || userDecision === undefined) return;
    const learned = _hppLearnedLoad();
    const key = (itemNama||'').toLowerCase().trim();
    // Simpan per nama item
    if (key) {
      learned.items[key] = {hpp: userDecision, updatedAt: new Date().toISOString()};
    }
    // Extract keywords dari nama (min 3 chars) dan simpan
    if (key.length >= 3) {
      const words = key.split(/\s+/).filter(w => w.length >= 3);
      words.forEach(word => {
        if (!learned.keywords[word]) learned.keywords[word] = {ya:0, tidak:0};
        learned.keywords[word][userDecision ? 'ya' : 'tidak']++;
      });
    }
    _hppLearnedSave(learned);
  }

  // Saran AI dengan prioritas: learned > builtin
  function _suggestHPP(kode, jenis, itemNama) {
    const nama = (itemNama||'').toLowerCase().trim();
    const k = (kode||'').toUpperCase();
    const j = (jenis||'').toUpperCase();
    const learned = _hppLearnedLoad();

    // 1. Cek exact item name match (highest priority — user explicitly set this)
    if (learned.items[nama] !== undefined) {
      return learned.items[nama].hpp;
    }

    // 2. Cek partial nama match di learned items
    for (const [learnedNama, data] of Object.entries(learned.items)) {
      if (nama.includes(learnedNama) || learnedNama.includes(nama)) {
        return data.hpp;
      }
    }

    // 3. Cek learned keywords (jika score dominan)
    const words = nama.split(/\s+/).filter(w=>w.length>=3);
    let yaScore = 0, tidakScore = 0;
    words.forEach(w => {
      if (learned.keywords[w]) {
        yaScore    += learned.keywords[w].ya    || 0;
        tidakScore += learned.keywords[w].tidak || 0;
      }
    });
    if (yaScore > tidakScore && yaScore >= 2)    return true;
    if (tidakScore > yaScore && tidakScore >= 2) return false;

    // 4. Fallback ke built-in rules
    for (const rule of _HPP_BUILTIN.notHPP) {
      if (rule.match==='kode' && rule.keys.includes(k)) return false;
      if (rule.match==='jenis' && rule.keys.includes(j)) return false;
      if (rule.match==='nama' && rule.keys.some(kw=>nama.includes(kw))) return false;
    }
    for (const rule of _HPP_BUILTIN.isHPP) {
      if (rule.match==='kode' && rule.keys.includes(k)) return true;
      if (rule.match==='jenis' && rule.keys.includes(j)) return true;
      if (rule.match==='nama' && rule.keys.some(kw=>nama.includes(kw))) return true;
    }
    return null;
  }

  // Statistik AI untuk display
  function hppAIStats() {
    const learned = _hppLearnedLoad();
    const itemCount = Object.keys(learned.items).length;
    const kwCount   = Object.keys(learned.keywords).length;
    const totalDecisions = Object.values(learned.items).length;
    const hppCount  = Object.values(learned.items).filter(v=>v.hpp===true).length;
    const nonHPP    = Object.values(learned.items).filter(v=>v.hpp===false).length;
    return {itemCount, kwCount, totalDecisions, hppCount, nonHPP};
  }

  // Reset AI learning data
  function hppAIReset() {
    localStorage.removeItem(_HPP_STORAGE_KEY);
    Notify.success('AI HPP reset — mulai belajar dari awal');
  }

  // ============ FIFO Weighted Average Price untuk KELUAR ============
  // Contoh: stok 500 (250@17000 + 250@18000), keluar 300
  // → ambil 250@17000 + 50@18000 = (250×17000 + 50×18000)/300 = Rp 17.167
  function _getFIFOAveragePrice(itemId, qty) {
    if (!qty || qty <= 0) return 0;

    // Semua MASUK logs, sort oldest first (FIFO)
    const masukLogs = _logs
      .filter(l => l.itemId === itemId && l.jenis === 'MASUK' && (l.harga||0) > 0 && (l.jumlah||0) > 0)
      .sort((a, b) => (a.tgl||'').localeCompare(b.tgl||''));

    if (!masukLogs.length) {
      const item = _items.find(i => i.id === itemId);
      return item?.hargaSatuan || 0;
    }

    // Hitung berapa yang sudah keluar sebelumnya (untuk tahu posisi FIFO)
    const totalSudahKeluar = _logs
      .filter(l => l.itemId === itemId && l.jenis === 'KELUAR')
      .reduce((s, l) => s + (l.jumlah || 0), 0);

    // Simulasi FIFO: skip batch yang sudah habis terpakai sebelumnya
    let skipQty = totalSudahKeluar;
    let ambilQty = qty;
    let totalCost = 0;
    let totalAmbil = 0;

    for (const log of masukLogs) {
      if (ambilQty <= 0) break;
      const batchQty = log.jumlah || 0;

      if (skipQty >= batchQty) {
        // Batch ini sudah habis dipakai keluar sebelumnya
        skipQty -= batchQty;
        continue;
      }

      // Sisa batch ini yang belum terpakai
      const tersedia = batchQty - skipQty;
      skipQty = 0;

      const diambil = Math.min(tersedia, ambilQty);
      totalCost  += diambil * (log.harga || 0);
      totalAmbil += diambil;
      ambilQty   -= diambil;
    }

    // Jika masih kurang (stok tidak cukup), pakai harga batch terakhir
    if (ambilQty > 0) {
      const lastHarga = masukLogs[masukLogs.length - 1]?.harga || 0;
      totalCost  += ambilQty * lastHarga;
      totalAmbil += ambilQty;
    }

    return totalAmbil > 0 ? Math.round(totalCost / totalAmbil) : 0;
  }

  function _getFIFOStockValue(itemId) {
    // Nilai stok = _weightedAvgPrice × sisa stok
    // _weightedAvgPrice sudah dihitung di _recalcStok()
    const item = _items.find(i => i.id === itemId);
    if (!item) return 0;
    const currentStok = item._stok || 0;
    if (currentStok <= 0) return 0;
    const hargaWAC = item._weightedAvgPrice || item.hargaSatuan || 0;
    return Math.round(currentStok * hargaWAC);
  }

  function _ivOnItemSelect(id, itemId, labelText) {
    const item = _items.find(i=>i.id===itemId);
    // Enable jenis select when item is selected
    const jenisEl2 = document.getElementById('ivf-jenis-'+id);
    if (jenisEl2 && itemId) {
      jenisEl2.disabled = false;
      jenisEl2.style.opacity = '1';
      jenisEl2.style.cursor = 'pointer';
      jenisEl2.title = '';
    }
    const hargaEl = document.getElementById('ivf-harga-'+id);
    if (!hargaEl) return;
    const jenisEl = document.getElementById('ivf-jenis-'+id);
    const jenis = jenisEl?.value || 'MASUK';
    const jumlahEl = document.getElementById('ivf-jumlah-'+id);
    const qty = Utils.parseNum(jumlahEl?.value)||1;
    if (item) {
      // Auto-fill harga:
      // MASUK: pakai harga item (weighted avg dari sisa stok)
      // KELUAR: pakai FIFO weighted avg sesuai qty yang diambil
      if (jenis==='KELUAR') {
        hargaEl.value = Utils.formatRupiah(_getFIFOAveragePrice(itemId, qty));
      } else {
        // MASUK: tampilkan harga satuan terbaru (WAC)
        hargaEl.value = Utils.formatRupiah(item._weightedAvgPrice || item.hargaSatuan || 0);
      }
      // AI: suggest HPP
      const kodeEl = document.getElementById('ivf-kode-'+id);
      const hppEl  = document.getElementById('ivf-hpp-'+id);
      if (kodeEl && hppEl) {
        const suggested = _suggestHPP(kodeEl.value, jenis, item.nama);
        if (suggested !== null) {
          hppEl.value = suggested ? 'ya' : 'tidak';
          _updateHPPBadge(id, suggested);
        }
      }
    }
  }

  function _ivReadDOM(id) {
    const g = (suf) => document.getElementById('ivf-'+suf+'-'+id);
    const itemHid = g('item');
    return {
      tgl:       g('tgl')?.value        || '',
      itemId:    itemHid?.value         || '',
      itemNama:  itemHid?.dataset?.nama || g('item-txt')?.value?.trim() || '',
      jenis:     g('jenis')?.value   || 'MASUK',
      jumlah:         Utils.parseNum(g('jumlah')?.value) || 0,
      harga:          Utils.parseNum(g('harga')?.value) || 0,
      kodeAktivitas:  g('kode')?.value    || '',
      hpp:            g('hpp')?.value==='ya' ? true : g('hpp')?.value==='tidak' ? false : null,
      pengambil:      g('sup')?.value     || '',
      penanggungJawab:g('pj')?.value      || '',
      catatan:        g('cat')?.value     || '',
    };
  }

  async function startLogEdit(id, focusField) {
    if (_invEditId === id) return;
    if (_invLocked.has(id)) return;  // Row terkunci
    // FIX: remove listener first
    document.removeEventListener('click', _ivOutsideClick);
    // Commit previous (with validation — block switching if incomplete)
    if (_invEditId) {
      const prevId = _invEditId;
      _invEditId = null;
      const ok = await _invCommit(prevId);
      if (!ok) return; // validation failed, stay on previous row
    }
    _invEditId = id;
    const row  = _logs.find(r=>r.id===id);
    const trEl = document.getElementById('iv-row-'+id);
    if (!row || !trEl) { _invEditId = null; return; }
    // Save original for change detection
    row._original = JSON.stringify({tgl:row.tgl,itemId:row.itemId,itemNama:row.itemNama,jenis:row.jenis,
      jumlah:row.jumlah,harga:row.harga,kodeAktivitas:row.kodeAktivitas,
      hpp:row.hpp,pengambil:row.pengambil,penanggungJawab:row.penanggungJawab,catatan:row.catatan});
    const tbody   = document.getElementById('inv-tbody');
    const allRows = Array.from(tbody.querySelectorAll('tr'));
    const rowNum  = allRows.indexOf(trEl)+1;
    trEl.outerHTML = _ivRowEdit(row, rowNum, true);
    setTimeout(() => {
      const txtEl = document.getElementById('ivf-item-txt-'+id);
      if (txtEl) {
        // Frequency: count how many times each itemId appears in logs
        const freq = {};
        _logs.forEach(l => { if (l.itemId) freq[l.itemId] = (freq[l.itemId] || 0) + 1; });
        Utils.initCombo(txtEl,
          _items.map(i => ({ label: i.nama + (i.satuan ? ' ('+i.satuan+')' : ''), value: i.id, nama: i.nama })),
          { frequency: freq,
            onSelect: entry => {
              const hid = document.getElementById('ivf-item-'+id);
              if (hid) { hid.value = entry.value; hid.dataset.nama = entry.nama; }
              _ivOnItemSelect(id, entry.value, entry.label);
          }}
        );
        document.getElementById(focusField || 'ivf-item-txt-'+id)?.focus();
      }
      document.addEventListener('click', _ivOutsideClick);
    }, 50);
  }

  async function _invCommit(id, skipValidation = false) {
    const row = _logs.find(r=>r.id===id);
    if (!row) return true;

    // Baris baru yang masih kosong (belum pilih item) saat di-force-flush
    // (skipValidation=true, misal pindah tab/halaman) — discard, jangan
    // simpan sampah ke DB. Jalur commit normal tetap divalidasi seperti biasa
    // di bawah (skipValidation=false), supaya user tidak kehilangan draft-nya.
    // PENTING: row.itemId belum pernah ter-update di titik ini (combo onSelect
    // cuma menulis ke hidden input DOM, baru masuk ke row.itemId setelah
    // Object.assign di bawah) — cek dari DOM langsung, bukan row.itemId yang
    // masih versi lama (selalu kosong untuk baris baru, apa pun barang yang
    // sudah dipilih user).
    if (skipValidation && row._isNew && !_ivReadDOM(id).itemId) {
      _logs = _logs.filter(r => r.id !== id);
      DB.deleteInventoryLog(id).catch(() => {});
      const trEl = document.getElementById('iv-row-'+id);
      if (trEl) trEl.remove();
      return true;
    }

    const vals = _ivReadDOM(id);

    if (!skipValidation) {
      const _failV = (msg) => {
        Notify.popup(msg);
        _invEditId = id;
        setTimeout(() => document.addEventListener('click', _ivOutsideClick), 50);
        return false;
      };
      if (!vals.itemId)
        return _failV('Nama Barang wajib dipilih sebelum menyimpan');
      if (row._isNew) {
        if (!vals.tgl)
          return _failV('Tanggal wajib diisi');
        if (!vals.jumlah || vals.jumlah <= 0)
          return _failV('Jumlah wajib diisi dan harus lebih dari 0');
        if (!vals.kodeAktivitas)
          return _failV('Kode Aktivitas wajib dipilih');
        if (!vals.pengambil || !vals.pengambil.trim())
          return _failV('Pengambil wajib diisi');
        if (!vals.penanggungJawab || !vals.penanggungJawab.trim())
          return _failV('Penanggung Jawab wajib diisi');
      }
    }
    const origStr = row._original || '{}';
    Object.assign(row, vals);
    const newStr = JSON.stringify({tgl:row.tgl,itemId:row.itemId,itemNama:row.itemNama,jenis:row.jenis,jumlah:row.jumlah,harga:row.harga,kodeAktivitas:row.kodeAktivitas,hpp:row.hpp,pengambil:row.pengambil,penanggungJawab:row.penanggungJawab,catatan:row.catatan});
    row._hasChanged = origStr !== newStr;
    _destroyItemCombo(id);
    const trEl = document.getElementById('iv-row-'+id);
    if (trEl) {
      const tbody   = document.getElementById('inv-tbody');
      const allRows = Array.from(tbody.querySelectorAll('tr'));
      const rowNum  = allRows.indexOf(trEl)+1;
      trEl.outerHTML = _ivRowView(row, rowNum, true);
    }
    if (row._hasChanged === false) {
      // Tidak ada perubahan - skip save dan log
      delete row._original; delete row._hasChanged; delete row._isNew;
      return true;
    }
    const origData = JSON.parse(origStr);
    UndoRedo.push('inv', {
      id, before: origData, after: {...row},
      save: async (data) => { const r = _logs.find(x=>x.id===id); if(r) { Object.assign(r,data); await DB.saveInventoryLog({...r}); } },
      render: () => renderTransaksi()
    });
    delete row._original; delete row._hasChanged; delete row._isNew;
    // AWAIT save — mencegah race condition saat switch tab
    try {
      await DB.saveInventoryLog(row);
      _recalcStok();
      if (row.jenis==='MASUK' && row.harga>0 && row.itemId) {
        const item = _items.find(i=>i.id===row.itemId);
        if (item) { item.hargaSatuan = row.harga; DB.saveInventoryItem(item).catch(()=>{}); }
      }
      const _ivBefore = (()=>{ try{return JSON.parse(origStr)}catch{return null} })();
      DB.logActivity({type:'edit_inventory', detail:'Edit: '+(row.itemNama||id), rowId:id, snapshot:{before:_ivBefore, after:{id:row.id,tgl:row.tgl,itemId:row.itemId,itemNama:row.itemNama,jenis:row.jenis,jumlah:row.jumlah,harga:row.harga,kodeAktivitas:row.kodeAktivitas,pengambil:row.pengambil,penanggungJawab:row.penanggungJawab,catatan:row.catatan}}});
      // Update tooltip cache
      const _cu = (typeof Auth !== 'undefined' && Auth.currentUser()) ? (Auth.currentUser().username || Auth.currentUser().nama) : 'me';
      _lastEditMap[id] = { by: _cu, at: new Date().toISOString(), ts: Date.now(), type: 'edit_inventory' };
      const newTr = document.getElementById('iv-row-'+id);
      if (newTr) { newTr.classList.add('iv-saved'); setTimeout(()=>newTr.classList.remove('iv-saved'),500); }
    } catch(e) { Notify.error('Gagal simpan', e.message); }
    return true;
  }

  async function commitLogEdit(id) {
    if (_invEditId !== id) return;
    document.removeEventListener('click', _ivOutsideClick);
    const prevTgl = _logs.find(r => r.id === id)?.tgl;
    const ok = await _invCommit(id);
    if (ok) {
      _invEditId = null;
      const row = _logs.find(r => r.id === id);
      const tglChanged = row && row.tgl !== prevTgl;
      const hasFilter  = !!(_logFilterNama || _logFilterTgl);
      // _invCommit sudah menukar baris ini sendiri (lihat trEl.outerHTML di
      // dalamnya) — rebuild penuh cuma perlu kalau urutan/filter bisa berubah
      // (tgl beda posisinya di sort, atau ada filter aktif yg bisa sembunyikan/
      // munculkan baris ini). Kalau tidak, hindari rebuild seluruh tabel.
      if (tglChanged || hasFilter) {
        _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
        renderTransaksi();
      }
    }
    // if !ok: _invEditId stays, listener re-attached in _invCommit
  }

  // Enter: save current row + open new row immediately
  async function commitAndAddLogRow(id) {
    if (_invEditId !== id) return;
    document.removeEventListener('click', _ivOutsideClick);
    const ok = await _invCommit(id);
    if (ok) { _invEditId = null; _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||'')); addLogRow(); }
  }

  // Esc: discard changes + close edit (no new row)
  function cancelLogEdit(id) {
    if (_invEditId !== id) return;
    document.removeEventListener('click', _ivOutsideClick);
    // Dismiss any validation popup
    document.getElementById('_val-popup')?.remove();
    const row = _logs.find(r => r.id === id);
    // Baris baru: Esc selalu cancel (hapus dari local + DB), terlepas dari apa yg sudah diketik
    if (row && row._isNew) {
      _invEditId = null;
      _logs = _logs.filter(r => r.id !== id);
      DB.deleteInventoryLog(id).catch(() => {});
      renderTransaksi();
      Notify.info('Baris baru dibatalkan');
      return;
    }
    if (row?._original) {
      try { Object.assign(row, JSON.parse(row._original)); } catch {}
    }
    _invEditId = null;
    _destroyItemCombo(id);
    const trEl = document.getElementById('iv-row-'+id);
    if (trEl) {
      const tbody   = document.getElementById('inv-tbody');
      const allRows = Array.from(tbody.querySelectorAll('tr'));
      const rowNum  = allRows.indexOf(trEl) + 1;
      trEl.outerHTML = _ivRowView(row, rowNum, true);
    }
  }

  // Combo dropdown (Utils.initCombo) attach-nya ke input, tapi elemen
  // dropdown-nya numpuk di document.body — kalau input-nya dibuang lewat
  // outerHTML tanpa destroy() dulu, dropdown itu jadi orphan permanen.
  function _destroyItemCombo(id) {
    const txtEl = document.getElementById('ivf-item-txt-'+id);
    txtEl?._comboHandle?.destroy?.();
  }

  function _logRowKeyDown(e, id) {
    if (e.key === 'Enter')       { e.preventDefault(); commitAndAddLogRow(id); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelLogEdit(id); }
  }

  function unlockInvRow(id) {
    _invLocked.delete(id);
    localStorage.setItem(_INV_LOCK_KEY, JSON.stringify([..._invLocked]));
    startLogEdit(id);
  }

  async function addLogRow() {
    if (_invEditId) {
      document.removeEventListener('click', _ivOutsideClick);
      const prevId = _invEditId;
      _invEditId = null;
      const ok = await _invCommit(prevId);
      if (!ok) return; // validation failed, block adding new row
    }
    // Clear active filters so new empty row is visible
    if (_logFilterNama || _logFilterTgl) {
      _logFilterNama = ''; _logFilterTgl = '';
      const s = document.getElementById('inv-log-search'); if (s) s.value = '';
      const d = document.getElementById('inv-log-date'); if (d) d.value = '';
    }
    const today = new Date().toISOString().split('T')[0];
    const _user = (typeof Auth!=='undefined'&&Auth.currentUser()) ? (Auth.currentUser().nama||Auth.currentUser().username||'') : '';
    const newRow = {
      id: Utils.uid(), _isNew: true, // strict validation until first commit
      tgl:today,itemId:'',itemNama:'',jenis:'MASUK',jumlah:0,stokAkhir:0,harga:0,kodeAktivitas:'',hpp:0,pengambil:'',penanggungJawab:_user,catatan:''
    };
    // Tampil instan tanpa nunggu DB — baru benar2 tersimpan (+ dicatat ke
    // activity log sekali oleh _invCommit) saat user commit baris ini.
    _logs.unshift(newRow);
    _invLogPage = 1;
    renderTransaksi();
    // Wait for DOM to be fully rendered before starting edit
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const trEl = document.getElementById('iv-row-'+newRow.id);
        if (trEl) startLogEdit(newRow.id);
      });
    });
  }

  /* ── Bulk Delete ── */
  function _bulkToggle(id, checked) {
    if (checked) _bulkSelected.add(id); else _bulkSelected.delete(id);
    _renderBulkBar();
  }
  function _bulkToggleAll(checked) {
    const chks = document.querySelectorAll('.iv-bulk-chk');
    chks.forEach(c => { if (checked) _bulkSelected.add(c.dataset.id); else _bulkSelected.delete(c.dataset.id); c.checked = checked; });
    _renderBulkBar();
  }
  function _renderBulkBar() {
    let bar = document.getElementById('iv-bulk-bar');
    if (_bulkSelected.size === 0) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'iv-bulk-bar';
      bar.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:500;background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:8px 16px;display:flex;align-items:center;gap:12px;box-shadow:0 8px 32px rgba(0,0,0,.25);';
      document.body.appendChild(bar);
    }
    bar.innerHTML = `
      <span style="font-size:13px;font-weight:600;color:var(--text)">${_bulkSelected.size} dipilih</span>
      <button onclick="InventoryModule._bulkDelete()" style="padding:6px 16px;border-radius:8px;border:none;background:#ef4444;color:#fff;font-size:12px;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:4px">
        🗑 Hapus
      </button>
      <button onclick="InventoryModule._bulkClear()" style="padding:6px 12px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);font-size:12px;cursor:pointer">Batal</button>`;
  }
  function _bulkClear() {
    _bulkSelected.clear();
    document.querySelectorAll('.iv-bulk-chk').forEach(c => c.checked = false);
    const hdr = document.querySelector('#inv-grid thead input[type="checkbox"]');
    if (hdr) hdr.checked = false;
    _renderBulkBar();
  }
  async function _bulkDelete() {
    const count = _bulkSelected.size;
    const ok = await Modal.confirm({ title:'Hapus Bulk', message:`Hapus <strong>${count}</strong> baris inventory secara permanen?`, danger:true, confirmText:`Hapus ${count} Baris` });
    if (!ok) return;
    const ids = [..._bulkSelected];
    let deleted = 0;
    for (const id of ids) {
      try { await DB.deleteInventoryLog(id); _logs = _logs.filter(r=>r.id!==id); deleted++; } catch (e) { console.warn('[Inventory] bulkDelete:', e); }
    }
    _bulkSelected.clear();
    const bar = document.getElementById('iv-bulk-bar'); if (bar) bar.remove();
    _recalcStok();
    renderTransaksi(); renderStok();
    if (deleted < ids.length) {
      Notify.warning(`${deleted} dari ${ids.length} baris dihapus`, `${ids.length - deleted} gagal — periksa koneksi lalu coba lagi.`);
    } else {
      Notify.success(`${deleted} baris dihapus`);
    }
    DB.logActivity({type:'bulk_delete_inventory', detail:`${deleted} baris dihapus`});
  }

  async function deleteLogRow(id) {
    if (_invEditId===id) { document.removeEventListener('click',_ivOutsideClick); _invEditId=null; }
    const ok = await Modal.confirm({title:'Hapus Baris',message:'Transaksi dihapus permanen.',danger:true,confirmText:'Hapus'});
    if (!ok) return;
    const mid = Utils.uid();
    try {
      await DB.deleteInventoryLog(id);
      _logs=_logs.filter(r=>r.id!==id);
      _recalcStok();
      DB.logActivity({type:'delete_inventory', detail:'Baris dihapus'});
      renderTransaksi(); renderStok();
      Notify.success('Baris dihapus');
    } catch(e) { Notify.error('Gagal', e.message); }
  }



  /* ===================== MODAL: BARANG ===================== */
  /* ============================================================
     HPP TREND CHART — line chart 30 hari harga MASUK per item
     Render di dalam openItemModal saat editId.
     ============================================================ */
  function _renderHppTrendSection(itemId) {
    if (!itemId) return '';
    const cutoff = Date.now() - 30 * 86400000;
    const purchases = (_logs || [])
      .filter(l => String(l.itemId) === String(itemId) && l.jenis === 'MASUK' && +l.harga > 0)
      .filter(l => {
        const t = new Date((l.tgl || '') + 'T00:00:00').getTime();
        return Number.isFinite(t) && t >= cutoff;
      })
      .sort((a, b) => (a.tgl || '').localeCompare(b.tgl || ''));

    if (!purchases.length) {
      return `
        <div style="margin-top:18px;padding-top:14px;border-top:1px dashed var(--border)">
          <div style="font-size:12px;font-weight:700;color:var(--text-2);margin-bottom:6px">📈 Trend HPP 30 Hari</div>
          <div style="padding:18px;text-align:center;color:var(--text-3);font-size:11px;background:var(--surface2);border-radius:6px">
            Belum ada riwayat pembelian dalam 30 hari terakhir
          </div>
        </div>`;
    }

    // Group per tanggal — ambil rata-rata harga per hari
    const byDay = {};
    purchases.forEach(p => {
      const k = p.tgl;
      if (!byDay[k]) byDay[k] = { total: 0, count: 0 };
      byDay[k].total += +p.harga;
      byDay[k].count++;
    });
    const points = Object.keys(byDay).sort().map(tgl => ({
      tgl,
      harga: Math.round(byDay[tgl].total / byDay[tgl].count),
    }));

    const firstPrice = points[0].harga;
    const lastPrice  = points[points.length - 1].harga;
    const minPrice   = Math.min(...points.map(p => p.harga));
    const maxPrice   = Math.max(...points.map(p => p.harga));
    const avgPrice   = Math.round(points.reduce((s, p) => s + p.harga, 0) / points.length);
    const delta      = lastPrice - firstPrice;
    const deltaPct   = firstPrice > 0 ? Math.round((delta / firstPrice) * 100) : 0;

    // SVG mini chart
    const W = 480, H = 140, padL = 8, padR = 8, padT = 18, padB = 22;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const range  = (maxPrice - minPrice) || 1;
    const xStep  = innerW / Math.max(points.length - 1, 1);
    const xPos   = (i) => padL + i * xStep;
    const yPos   = (v) => padT + innerH - ((v - minPrice) / range) * innerH;

    const polyline = points.map((p, i) => `${xPos(i)},${yPos(p.harga)}`).join(' ');
    // Area fill polygon (close to bottom)
    const areaPoly = `${padL},${padT + innerH} ${polyline} ${padL + innerW},${padT + innerH}`;

    const dots = points.map((p, i) => {
      const cx = xPos(i), cy = yPos(p.harga);
      const dateStr = p.tgl.split('-').reverse().join('-');
      return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#6366f1" stroke="#fff" stroke-width="1.5">
        <title>${dateStr}: ${Utils.formatRupiah(p.harga)}</title>
      </circle>`;
    }).join('');

    // X-axis: tanggal pertama, tengah, terakhir
    const fmtTgl = (t) => t.split('-').reverse().slice(0,2).join('/');
    const xLabels = [
      { i: 0, label: fmtTgl(points[0].tgl) },
      { i: Math.floor(points.length / 2), label: fmtTgl(points[Math.floor(points.length / 2)].tgl) },
      { i: points.length - 1, label: fmtTgl(points[points.length - 1].tgl) },
    ].filter((l, i, arr) => arr.findIndex(x => x.i === l.i) === i)
     .map(l => `<text x="${xPos(l.i)}" y="${H - 6}" text-anchor="middle" fill="var(--text-3)" font-size="9">${l.label}</text>`).join('');

    const deltaColor = delta > 0 ? '#ef4444' : delta < 0 ? '#10b981' : '#6b7280';
    const deltaIcon  = delta > 0 ? '▲' : delta < 0 ? '▼' : '─';
    const deltaWarn  = Math.abs(deltaPct) >= 5;

    return `
      <div style="margin-top:18px;padding-top:14px;border-top:1px dashed var(--border)">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
          <div style="font-size:12px;font-weight:700;color:var(--text-2)">📈 Trend HPP 30 Hari</div>
          <div style="font-size:11px;color:var(--text-3)">${points.length} data point dari ${purchases.length} transaksi MASUK</div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin-bottom:10px">
          <div style="padding:8px 10px;background:rgba(99,102,241,.06);border:1px solid rgba(99,102,241,.18);border-radius:6px">
            <div style="font-size:9px;color:var(--text-3);font-weight:600;text-transform:uppercase">Terakhir</div>
            <div style="font-size:14px;font-weight:700;color:var(--primary);font-family:var(--font-mono)">${Utils.formatRupiah(lastPrice)}</div>
          </div>
          <div style="padding:8px 10px;background:rgba(0,0,0,.03);border:1px solid var(--border);border-radius:6px">
            <div style="font-size:9px;color:var(--text-3);font-weight:600;text-transform:uppercase">Rata-rata</div>
            <div style="font-size:14px;font-weight:700;color:var(--text-2);font-family:var(--font-mono)">${Utils.formatRupiah(avgPrice)}</div>
          </div>
          <div style="padding:8px 10px;background:rgba(0,0,0,.03);border:1px solid var(--border);border-radius:6px">
            <div style="font-size:9px;color:var(--text-3);font-weight:600;text-transform:uppercase">Min — Max</div>
            <div style="font-size:11px;font-weight:600;color:var(--text-2);font-family:var(--font-mono)">${Utils.formatRupiah(minPrice, true)} — ${Utils.formatRupiah(maxPrice, true)}</div>
          </div>
          <div style="padding:8px 10px;background:${deltaWarn ? (delta>0?'rgba(239,68,68,.06)':'rgba(16,185,129,.06)') : 'rgba(0,0,0,.03)'};border:1px solid ${deltaWarn ? (delta>0?'rgba(239,68,68,.3)':'rgba(16,185,129,.3)') : 'var(--border)'};border-radius:6px">
            <div style="font-size:9px;color:var(--text-3);font-weight:600;text-transform:uppercase">vs 30 Hari Lalu</div>
            <div style="font-size:14px;font-weight:700;color:${deltaColor};font-family:var(--font-mono)">${deltaIcon} ${deltaPct >= 0 ? '+' : ''}${deltaPct}%</div>
          </div>
        </div>
        <div style="border:1px solid var(--border);border-radius:8px;padding:8px;background:var(--surface)">
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:auto;display:block" role="img" aria-label="HPP trend chart">
            <defs>
              <linearGradient id="hpp-grad-${itemId}" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%"   stop-color="#6366f1" stop-opacity="0.25"/>
                <stop offset="100%" stop-color="#6366f1" stop-opacity="0"/>
              </linearGradient>
            </defs>
            <polygon points="${areaPoly}" fill="url(#hpp-grad-${itemId})"/>
            <polyline fill="none" stroke="#6366f1" stroke-width="2" stroke-linejoin="round" points="${polyline}"/>
            ${dots}
            ${xLabels}
            <text x="${padL}" y="${padT - 4}" fill="var(--text-3)" font-size="9">${Utils.formatRupiah(maxPrice, true)}</text>
            <text x="${padL}" y="${padT + innerH + 14}" fill="var(--text-3)" font-size="9">${Utils.formatRupiah(minPrice, true)}</text>
          </svg>
        </div>
        ${deltaWarn ? `<div style="margin-top:8px;padding:8px 10px;border-radius:6px;background:${delta>0?'rgba(239,68,68,.06)':'rgba(16,185,129,.06)'};border:1px solid ${delta>0?'rgba(239,68,68,.2)':'rgba(16,185,129,.2)'};font-size:11px;color:var(--text-2)">
          ${delta>0 ? `⚠ <strong>Harga naik ${deltaPct}%</strong> dalam 30 hari. Cek vendor & negosiasi ulang kalau perlu.` : `✓ <strong>Harga turun ${Math.abs(deltaPct)}%</strong> dalam 30 hari. Bagus!`}
        </div>` : ''}
      </div>`;
  }

  async function openItemModal(editId = null) {
    // Use lookup map (String keys) to handle any numeric/string type mismatch
    let existing = editId ? (_itemLookup.get(String(editId)) || null) : null;
    // Fallback: if not in lookup, try _items with String comparison then fetch from DB
    if (editId && !existing) {
      existing = _items.find(i => String(i.id) === String(editId)) || null;
    }
    if (editId && !existing) {
      try {
        const all = await DB.getInventoryItems();
        existing = all.find(i => String(i.id) === String(editId)) || null;
        if (existing) { _items = all; _recalcStok(); }
      } catch {}
    }
    const d = existing || {};
    const isEdit = !!editId;
    const mid = Utils.uid();
    Modal.open({ id: mid,
      title: isEdit ? 'Edit Barang' : 'Tambah Barang Baru',
      size:  isEdit ? 'modal-lg' : 'modal-md',
      body: `
        <form id="inv-item-form">
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Nama Barang <span class="req">*</span></label>
              <input name="nama" class="form-control" value="${Utils.esc(d.nama||'')}" required placeholder="Nama bahan/barang">
            </div>
            <div class="form-group">
              <label class="form-label">Kategori</label>
              <select name="kategori" class="form-control">
                ${KATEGORIS.map(k=>`<option value="${k}" ${d.kategori===k?'selected':''}>${k}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Satuan <span class="req">*</span></label>
              <input name="satuan" class="form-control" list="inv-sat-list" value="${Utils.esc(d.satuan||'')}" required>
              <datalist id="inv-sat-list">${SATUANS.map(s=>`<option value="${s}">`).join('')}</datalist>
            </div>
            <div class="form-group">
              <label class="form-label">Stok Minimum</label>
              <input name="stokMin" type="number" min="0" class="form-control" value="${d.stokMin||0}">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Harga Satuan (Rp)</label>
            <input name="hargaSatuan" type="number" min="0" class="form-control" value="${d.hargaSatuan||d.harga||0}">
          </div>
          <div class="form-group">
            <label class="form-label">Keterangan</label>
            <input name="keterangan" class="form-control" value="${Utils.esc(d.keterangan||d.ket||'')}" placeholder="Opsional">
          </div>
          <div class="form-group">
            <label class="form-label">Status Barang</label>
            <label class="form-check" style="cursor:pointer;display:flex;align-items:center;gap:8px">
              <input name="aktif" type="checkbox" value="1" ${d.aktif!==false?'checked':''} style="accent-color:var(--primary);width:16px;height:16px">
              <span style="font-size:13px">Aktif</span>
            </label>
            <div style="font-size:11px;color:var(--text-3);margin-top:2px">Non-aktif: tidak masuk stok opname dan notif low stok</div>
          </div>
        </form>
        ${isEdit ? _renderHppTrendSection(editId) : ''}`,
      footer: `
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
        <button class="btn btn-primary" onclick="InventoryModule._submitItem('${mid}','${editId||''}')">
          ${isEdit ? 'Simpan' : 'Tambah Barang'}
        </button>`,
    });
    return mid;
  }

  async function _submitItem(modalId, editId = '') {
    const fd   = new FormData(document.getElementById('inv-item-form'));
    const data = Object.fromEntries(fd.entries());
    if (!data.nama || !data.satuan) { Notify.warning('Nama dan Satuan wajib diisi'); return; }
    data.stokMin      = parseInt(data.stokMin)     || 0;
    data.hargaSatuan  = Utils.parseNum(data.hargaSatuan);
    data.aktif        = data.aktif === '1';
    if (editId) {
      data.id = editId;
      const existing = _items.find(i => String(i.id) === String(editId));
      if (existing) Utils.mergePreserve(data, existing);
    }
    try {
      const saved = await DB.saveInventoryItem(data);
      const idx   = _items.findIndex(i => String(i.id) === String(saved.id));
      if (idx >= 0) _items[idx] = saved; else _items.push(saved);
      _recalcStok();
      renderStok();
      Modal.close(modalId);
      Notify.success(editId ? 'Barang diperbarui' : 'Barang ditambahkan');
      DB.logActivity({type: editId?'edit_item':'add_item', detail: 'Barang: '+data.nama});
    } catch(err) { Notify.error('Gagal', err.message); }
  }

  async function deleteItem(id) {
    const item = _itemLookup.get(String(id)) || _items.find(i => String(i.id) === String(id));
    const ok = await Modal.confirm({
      title: 'Hapus Barang',
      message: `Hapus <strong>${Utils.esc(item?.nama || 'barang ini')}</strong> secara permanen?<br><span style="font-size:12px;color:var(--text-muted)">Seluruh riwayat transaksi terkait juga akan tetap ada.</span>`,
      danger: true,
      confirmText: 'Hapus'
    });
    if (!ok) return;
    try {
      await DB.deleteInventoryItem(id);
      _items = _items.filter(i => String(i.id) !== String(id));
      _recalcStok();
      renderStok();
      Notify.success('Barang dihapus');
      DB.logActivity({ type:'delete_item', detail:'Hapus barang: '+(item?.nama||id) });
    } catch(err) { Notify.error('Gagal', err.message); }
  }

  /* ===================== MODAL: TRANSAKSI STOK ===================== */
  function openTransaksiModal(preItemId = null, preJenis = '') {
    const itemOpts = _items.map(it =>
      `<option value="${it.id}" ${preItemId===it.id?'selected':''}>${Utils.esc(it.nama)} (${Utils.esc(it.satuan||'')})</option>`
    ).join('');
    const mid = Utils.uid();
    Modal.open({ id: mid,
      title: 'Tambah Transaksi Stok',
      body: `
        <form id="inv-trx-form">
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Tanggal</label>
              <input name="tgl" type="date" class="form-control" value="${new Date().toISOString().split('T')[0]}">
            </div>
            <div class="form-group">
              <label class="form-label">Jenis <span class="req">*</span></label>
              <select name="jenis" class="form-control" id="inv-jenis-sel" onchange="InventoryModule._onItemChange(this)">
                <option value="MASUK"  ${(!preJenis||preJenis==='MASUK') ?'selected':''}>📥 MASUK</option>
                <option value="KELUAR" ${preJenis==='KELUAR'?'selected':''}>📤 KELUAR</option>
                <option value="OPNAME" ${preJenis==='OPNAME'?'selected':''}>📋 OPNAME</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Barang <span class="req">*</span></label>
            <select name="itemId" class="form-control" onchange="InventoryModule._onItemChange(this)" required>
              <option value="">Pilih barang...</option>
              ${itemOpts}
            </select>
          </div>
          <div id="inv-stok-info" style="margin-bottom:var(--s3);font-size:12px;color:var(--text-3)"></div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Jumlah <span class="req">*</span></label>
              <input name="jumlah" type="number" min="0" step="1" class="form-control" value="0" required>
            </div>
            <div class="form-group">
              <label class="form-label">Harga/Unit (Rp)</label>
              <input name="harga" type="number" min="0" class="form-control" value="0">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Supplier</label>
              <input name="supplier" class="form-control" placeholder="Nama supplier">
            </div>
            <div class="form-group">
              <label class="form-label">Catatan</label>
              <input name="catatan" class="form-control" placeholder="Opsional">
            </div>
          </div>
        </form>`,
      footer: `
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
        <button class="btn btn-primary" onclick="InventoryModule._submitTransaksi('${mid}')">Simpan Transaksi</button>`,
    });
    if (preItemId) setTimeout(() => InventoryModule._onItemChange(null), 100);
    return mid;
  }

  function _onItemChange(sel) {
    const form    = document.getElementById('inv-trx-form');
    if (!form) return;
    const itemId  = form.querySelector('[name="itemId"]')?.value;
    const item    = _items.find(i => i.id === itemId);
    const infoEl  = document.getElementById('inv-stok-info');
    if (infoEl && item) {
      infoEl.innerHTML = `Stok saat ini: <strong style="color:${(item._stok||0)<=0?'var(--danger)':'var(--success)'}">${item._stok||0} ${item.satuan||''}</strong>`;
    }
  }

  async function _submitTransaksi(modalId) {
    const fd   = new FormData(document.getElementById('inv-trx-form'));
    const data = Object.fromEntries(fd.entries());
    if (!data.itemId || !data.jumlah) { Notify.warning('Barang dan Jumlah wajib diisi'); return; }
    data.jumlah = parseFloat(data.jumlah) || 0;
    data.harga  = Utils.parseNum(data.harga);
    // Find item name
    const item  = _items.find(i => i.id === data.itemId);
    data.itemNama = item?.nama || '';
    // Calc stok akhir
    const prevStok = item?._stok || 0;
    if (data.jenis === 'MASUK')  data.stokAkhir = prevStok + data.jumlah;
    if (data.jenis === 'KELUAR') data.stokAkhir = prevStok - data.jumlah;
    if (data.jenis === 'OPNAME') data.stokAkhir = data.jumlah;
    try {
      const saved = await DB.saveInventoryLog(data);
      _logs.unshift(saved);
      _recalcStok();
      renderStok();
      Modal.close(modalId);
      Notify.success('Transaksi disimpan');
      DB.logActivity({type:'add_inventory', detail:`${data.jenis} ${data.itemNama}: ${data.jumlah}`});
    } catch(err) { Notify.error('Gagal', err.message); }
  }

  /* ===================== TAB: STOK MENIPIS ===================== */
  /**
   * D1 — Saran PO untuk item low-stock.
   * Hitung avg pemakaian harian 30 hari terakhir → reorder point + saran qty.
   * Vendor + harga ambil dari kas/AP history terakhir untuk item ini.
   *
   * Reorder point = avg_daily × lead_time + safety_stock (stokMin)
   * Suggested qty = max(reorder_point − current_stock, avg_daily × 7)
   */
  let _kasCacheForAutoPO = null;
  async function _ensureKasCacheForAutoPO() {
    if (_kasCacheForAutoPO) return;
    try {
      const cached = DB.getCached?.('kas') || await DB.getKas();
      _kasCacheForAutoPO = cached || [];
    } catch { _kasCacheForAutoPO = []; }
  }
  function _suggestRestock(item) {
    const today = new Date();
    const cutoff = new Date(today.getTime() - 30*86400000).toISOString().slice(0,10);
    // Sum KELUAR 30 hari terakhir
    const keluar = _logs.filter(l =>
      String(l.itemId) === String(item.id) && l.jenis === 'KELUAR' && (l.tgl||'') >= cutoff
    );
    const usage = keluar.reduce((s,l) => s + (l.jumlah||0), 0);
    const days = Math.max(1, Math.min(30, Math.ceil((today - new Date(cutoff)) / 86400000)));
    const avgDaily = usage / days;
    const leadTime = 3; // default 3 hari (bisa configurable lewat settings nanti)
    const safety = item.stokMin || 0;
    const reorderPoint = Math.ceil(avgDaily * leadTime + safety);
    const currentStok = item._stok || 0;
    const suggestedQty = Math.max(reorderPoint - currentStok, Math.ceil(avgDaily * 7), 1);
    // Vendor + harga dari kas history (matching nama item, ambil yang paling baru)
    const kasMatches = (_kasCacheForAutoPO||[])
      .filter(k => (k.nama||'').toLowerCase().includes((item.nama||'').toLowerCase()))
      .sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
    const lastKas = kasMatches[0];
    return {
      avgDaily: Math.round(avgDaily * 100) / 100,
      reorderPoint,
      suggestedQty,
      vendor: lastKas?.vendor || '',
      lastPrice: lastKas?.hargaSatuan || 0,
      lastTgl: lastKas?.tgl || '',
    };
  }
  function _fmtRp(n) { return n ? 'Rp ' + Math.round(n).toLocaleString('id') : '-'; }
  // Format angka stok/qty: max 2 desimal, hilangkan trailing zero (3.30000001 → "3.3", 533 → "533")
  function _fmtNum(n) {
    if (n == null || isNaN(n)) return '0';
    const r = Math.round(Number(n) * 100) / 100;
    return Number.isInteger(r) ? String(r) : String(r).replace(/\.?0+$/, '');
  }

  // State tabel Stok Menipis — sort kolom, filter frekuensi pakai, toggle
  // tampilkan item yang sudah di-"sembunyikan" (lihat excludeFromRestock).
  let _alertSortField  = 'stok';
  let _alertSortDir    = 'asc';
  let _alertMinUsage   = 0;
  let _alertShowHidden = false;

  function _alertSort(field) {
    if (_alertSortField === field) _alertSortDir = _alertSortDir === 'asc' ? 'desc' : 'asc';
    else { _alertSortField = field; _alertSortDir = field === 'nama' || field === 'vendor' ? 'asc' : 'desc'; }
    renderAlert();
  }

  function _setAlertMinUsage(v) {
    _alertMinUsage = parseFloat(v) || 0;
    renderAlert();
  }

  function _toggleAlertShowHidden() {
    _alertShowHidden = !_alertShowHidden;
    renderAlert();
  }

  // Konfirmasi "Sembunyikan dari Stok Menipis?" dgn checkbox "jangan tampilkan
  // konfirmasi ini lagi selama 5 menit" — dipakai saat user menyembunyikan
  // BANYAK barang berturut-turut supaya tidak perlu konfirmasi tiap klik.
  // Modal.confirm() bawaan tidak bisa membaca state checkbox custom (modal
  // sudah ke-close duluan sebelum promise resolve), jadi dibuat manual di sini
  // mengikuti pola yang sama persis dgn Modal.confirm().
  let _hideConfirmSkipUntil = 0;
  function _confirmHideItem(itemNama) {
    return new Promise((resolve) => {
      const mid = Utils.uid();
      Modal.open({
        id: mid,
        title: 'Sembunyikan dari Stok Menipis?',
        size: '',
        body: `
          <div class="confirm-dialog">
            <div class="confirm-icon warning">${Icons.use('alert-triangle',{size:24,color:'#f59e0b'})}</div>
            <div class="confirm-title">Sembunyikan dari Stok Menipis?</div>
            <p class="confirm-desc">Barang <strong>${Utils.esc(itemNama)}</strong> tidak akan muncul lagi di daftar Stok Menipis sampai ditampilkan ulang lewat tombol "Tampilkan yang di-hide".</p>
            <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-size:13px;cursor:pointer;text-align:left">
              <input type="checkbox" id="hide-skip-${mid}" style="width:16px;height:16px;cursor:pointer;flex-shrink:0">
              Jangan tampilkan konfirmasi ini lagi selama 5 menit
            </label>
          </div>
        `,
        footer: `
          <button class="btn btn-ghost" id="hide-cancel-${mid}">Batal</button>
          <button class="btn btn-primary" id="hide-ok-${mid}">Ya, Sembunyikan</button>
        `,
      });
      const finish = (ok) => {
        const skip = ok && (document.getElementById('hide-skip-'+mid)?.checked || false);
        Modal.close(mid);
        resolve({ ok, skip });
      };
      document.getElementById('hide-ok-'+mid).onclick     = () => finish(true);
      document.getElementById('hide-cancel-'+mid).onclick = () => finish(false);
    });
  }

  // Tandai item supaya tidak lagi muncul di Stok Menipis ("tidak semua
  // barang ingin di pesan lagi") — disimpan di item itu sendiri (bukan
  // localStorage) supaya keputusannya konsisten utk SEMUA user/device, sama
  // seperti field item.aktif. Arah MENYEMBUNYIKAN wajib dikonfirmasi + bisa
  // di-undo (salah klik gampang terjadi di tabel yang padat); arah
  // MENAMPILKAN LAGI tidak perlu (aksi ringan, tidak merugikan).
  async function _toggleRestockHide(itemId) {
    if (!Auth.can('inventory','edit')) return;
    const idx = _items.findIndex(i => i.id === itemId);
    if (idx < 0) return;
    const item = _items[idx];
    const willHide = item.excludeFromRestock !== true;

    if (willHide) {
      const skipDialog = _hideConfirmSkipUntil > Date.now();
      if (!skipDialog) {
        const { ok, skip } = await _confirmHideItem(item.nama || '');
        if (!ok) return;
        if (skip) _hideConfirmSkipUntil = Date.now() + 5*60*1000;
      }
    }

    const prevVal = item.excludeFromRestock === true;
    item.excludeFromRestock = !prevVal;
    renderAlert(); // optimistic, instan

    const saveNow = async () => {
      try {
        const saved = await DB.saveInventoryItem({...item});
        const i2 = _items.findIndex(i => i.id === itemId);
        if (i2 >= 0) _items[i2] = saved;
      } catch (e) {
        item.excludeFromRestock = prevVal;
        Notify.error('Gagal menyimpan', e.message);
        renderAlert();
      }
    };

    if (willHide) {
      // Tunda penulisan ke DB sampai jendela undo lewat — salah klik bisa
      // dibatalkan tanpa sempat benar2 tersimpan sama sekali.
      const t = setTimeout(saveNow, 5000);
      Notify.undo('Barang disembunyikan dari Stok Menipis', () => {
        clearTimeout(t);
        item.excludeFromRestock = prevVal;
        renderAlert();
        Notify.success('Dibatalkan — barang tetap tampil di Stok Menipis');
      });
    } else {
      saveNow();
    }
  }

  function renderAlert() {
    // Item TANPA stokMin (banyak di real data — gampang lupa diisi admin)
    // sebelumnya TIDAK PERNAH masuk daftar restock sama sekali, meski
    // stoknya 0/minus — karena syarat lama mewajibkan stokMin > 0 dulu.
    // Fallback: pakai reorder point berbasis rata-rata pemakaian 30 hari
    // terakhir (formula sama dgn _suggestRestock, leadTime 3 hari) sebagai
    // ambang implisit — kalau belum ada histori pemakaian, reorder point
    // jadi 0 sehingga tetap ke-cover kasus paling kritis (stok habis/minus).
    // Item yang SUDAH punya stokMin eksplisit tidak disentuh (perilaku lama
    // dipertahankan persis).
    const _alertToday  = new Date();
    const _alertCutoff = new Date(_alertToday.getTime() - 30*86400000).toISOString().slice(0,10);
    const _alertDays   = Math.max(1, Math.min(30, Math.ceil((_alertToday - new Date(_alertCutoff)) / 86400000)));
    const _usage30ByItem = {};
    _logs.forEach(l => {
      if (l.jenis === 'KELUAR' && l.itemId && (l.tgl||'') >= _alertCutoff) {
        _usage30ByItem[l.itemId] = (_usage30ByItem[l.itemId]||0) + (l.jumlah||0);
      }
    });
    const lowAll = _items.filter(i => {
      if (i.aktif === false) return false;
      const stok = i._stok || 0;
      const min  = i.stokMin || 0;
      if (min > 0) return stok <= min;
      const avgDaily     = (_usage30ByItem[i.id]||0) / _alertDays;
      const reorderPoint = Math.ceil(avgDaily * 3);
      return stok <= reorderPoint;
    });
    const hiddenCount = lowAll.filter(i => i.excludeFromRestock === true).length;
    // Hitung saran (avgDaily/vendor/harga) sekali per item SEBELUM sort,
    // supaya kolom hasil-kalkulasi (Pakai/hari, Saran Qty, Vendor, Harga)
    // juga bisa dipakai utk sorting header, bukan cuma utk ditampilkan.
    let rows = (_alertShowHidden ? lowAll : lowAll.filter(i => i.excludeFromRestock !== true))
      .filter(i => {
        if (_alertMinUsage <= 0) return true;
        const avgDaily = (_usage30ByItem[i.id]||0) / _alertDays;
        return avgDaily >= _alertMinUsage;
      })
      .map(item => ({ item, s: _suggestRestock(item) }));

    const _alertSortVal = ({item, s}) => {
      switch (_alertSortField) {
        case 'nama':     return (item.nama||'').toLowerCase();
        case 'avgDaily': return s.avgDaily||0;
        case 'saran':    return s.suggestedQty||0;
        case 'vendor':   return (s.vendor||'').toLowerCase();
        case 'harga':    return s.lastPrice||0;
        case 'stok': default: return item._stok||0;
      }
    };
    rows.sort((a,b) => {
      const va = _alertSortVal(a), vb = _alertSortVal(b);
      const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
      return _alertSortDir === 'asc' ? cmp : -cmp;
    });

    const sortIcon = (field) => _alertSortField === field ? (_alertSortDir === 'asc' ? ' ↑' : ' ↓') : ' ⇅';
    const th = (field, label, title) => `<th class="${['stok','avgDaily','saran','harga'].includes(field)?'num':''}" ${title?`title="${Utils.esc(title)}"`:''}
      style="cursor:pointer;user-select:none" onclick="InventoryModule._alertSort('${field}')">${label}${sortIcon(field)}</th>`;

    // Trigger background load kas history utk vendor/harga suggestion — TAPI
    // hanya re-render saat cache BARU pertama kali ter-load. Sebelumnya selalu
    // re-render → infinite loop karena _ensureKasCacheForAutoPO langsung return
    // saat cache sudah ada → renderAlert dipanggil lagi → terus berulang.
    if (!_kasCacheForAutoPO) {
      _ensureKasCacheForAutoPO().then(() => {
        if (_activeTab === 'alert' && _kasCacheForAutoPO) renderAlert();
      });
    }
    const canEdit = Auth.can('inventory','edit');
    document.getElementById('inv-tab-alert').innerHTML = lowAll.length === 0 ? `
      ${UI.empty({iconKey:'check', title:'Semua stok aman', desc:'Tidak ada barang yang perlu restock', height:'40vh'})}` : `
      <div style="margin-bottom:12px;padding:10px 14px;background:rgba(99,102,241,.06);border:1px solid rgba(99,102,241,.2);border-radius:8px;display:flex;align-items:center;gap:8px">
        <span style="font-size:16px">✨</span>
        <div style="flex:1">
          <div style="font-size:12px;font-weight:700;color:var(--primary-h)">Saran Restock Otomatis</div>
          <div style="font-size:11px;color:var(--text-3)">Berdasarkan rata-rata pemakaian 30 hari terakhir + history vendor dari kas kecil. Lead time default 3 hari. Klik header kolom utk urutkan.</div>
        </div>
      </div>
      <div class="filter-bar" style="margin-bottom:10px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2)">
          Min. pakai/hari
          <input type="number" min="0" step="0.1" value="${_alertMinUsage||''}" placeholder="0" style="width:70px"
            class="form-control form-control-sm" onchange="InventoryModule._setAlertMinUsage(this.value)" title="Sembunyikan barang yang pemakaian hariannya di bawah angka ini">
        </label>
        ${hiddenCount > 0 ? `<button class="btn btn-ghost btn-sm" onclick="InventoryModule._toggleAlertShowHidden()">
          ${_alertShowHidden ? 'Sembunyikan yang di-hide ('+hiddenCount+')' : 'Tampilkan yang di-hide ('+hiddenCount+')'}
        </button>` : ''}
        <span class="text-muted text-small" style="margin-left:auto">${rows.length} dari ${lowAll.length} barang</span>
      </div>
      <div class="table-wrapper">
        <div class="table-scroll">
          <table class="table">
            <thead>
              <tr>
                <th>#</th>
                ${th('nama','Nama Barang')}
                ${th('stok','Stok / Min')}
                ${th('avgDaily','Pakai/hari','Rata-rata pemakaian harian (KELUAR 30 hari terakhir) — klik utk urutkan dari yang paling sering dipakai')}
                ${th('saran','Saran Qty','Reorder point: avg × lead_time + safety')}
                ${th('vendor','Vendor','Vendor yang biasa dipakai (terakhir dari kas kecil)')}
                ${th('harga','Harga','Harga terakhir dari kas kecil')}
                ${canEdit ? '<th>Aksi</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map(({item, s}, i) => {
                const stok = item._stok || 0;
                const estimasi = s.suggestedQty * (s.lastPrice||0);
                const isHidden = item.excludeFromRestock === true;
                return `
                <tr style="${isHidden?'opacity:.5':stok<=0?'background:rgba(239,68,68,.05)':''}">
                  <td class="text-muted">${i+1}</td>
                  <td class="font-semibold">${Utils.esc(item.nama)}${isHidden?' <span class="badge badge-neutral" style="font-size:9px">disembunyikan</span>':''}<div style="font-size:10px;color:var(--text-3);font-weight:400">${Utils.esc(item.kategori||'')}</div></td>
                  <td class="num" style="color:${stok<=0?'var(--danger)':'var(--warning)'};font-weight:700">
                    ${_fmtNum(stok)}${item.stokMin?'<span style="color:var(--text-3);font-weight:400"> / '+_fmtNum(item.stokMin)+'</span>':''}<div style="font-size:9px;color:var(--text-3);font-weight:400">${Utils.esc(item.satuan||'')}</div>
                  </td>
                  <td class="num" style="font-family:var(--font-mono);color:var(--text-2)">${s.avgDaily ? _fmtNum(s.avgDaily) + ' '+Utils.esc(item.satuan||'') : '—'}<div style="font-size:9px;color:var(--text-3)">avg 30 hari</div></td>
                  <td class="num" style="font-family:var(--font-mono);font-weight:700;color:var(--primary-h)">${_fmtNum(s.suggestedQty)} ${Utils.esc(item.satuan||'')}${s.reorderPoint?`<div style="font-size:9px;color:var(--text-3);font-weight:400">RP: ${_fmtNum(s.reorderPoint)}</div>`:''}</td>
                  <td style="font-size:11px;color:var(--text-2)">${s.vendor?Utils.esc(s.vendor):'<span style="color:var(--text-3);font-style:italic">—</span>'}${s.lastTgl?`<div style="font-size:9px;color:var(--text-3)">last: ${s.lastTgl}</div>`:''}</td>
                  <td class="num" style="font-family:var(--font-mono);font-size:11px">${_fmtRp(s.lastPrice)}${estimasi?`<div style="font-size:9px;color:var(--text-3)">est: ${_fmtRp(estimasi)}</div>`:''}</td>
                  ${canEdit ? `
                    <td style="white-space:nowrap">
                      <button class="btn btn-sm btn-primary" onclick="InventoryModule.openTransaksiModal('${item.id}','MASUK')" title="Catat masuk barang dari pembelian">
                        Restock
                      </button>
                      <button class="btn-icon" title="${isHidden?'Tampilkan lagi di Stok Menipis':'Jangan tampilkan barang ini lagi di Stok Menipis'}" onclick="InventoryModule._toggleRestockHide('${item.id}')">
                        ${isHidden ? Icons.use('eye',{size:13}) : Icons.use('eye-off',{size:13})}
                      </button>
                    </td>` : ''}
                </tr>`;
              }).join('') : `<tr><td colspan="${canEdit?7:6}" style="text-align:center;padding:24px;color:var(--text-3)">Tidak ada barang yang cocok dengan filter</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }


  /* ===================== STOK OPNAME TAB ===================== */
  // Filter: exclude non-aktif, show if stok > 0 OR has transactions in selected period.
  // Dipakai BERSAMA oleh renderOpnameTab() dan _markAllRemainingMatch() supaya kedua
  // tempat selalu melihat daftar barang yang SAMA PERSIS (hindari drift spt bug
  // renderData/_renderDataTable yang pernah ditemukan di employee.js).
  function _getOpnamePeriodItems() {
    return _items.filter(item => {
      if (item.aktif === false) return false;
      if ((item._stok || 0) > 0) return true;
      return _logs.some(l => String(l.itemId) === String(item.id) && (l.tgl||'').startsWith(_opnamePeriod));
    });
  }

  function _opnameSort(field) {
    if (_opnameSortField === field) _opnameSortDir = _opnameSortDir === 'asc' ? 'desc' : 'asc';
    else { _opnameSortField = field; _opnameSortDir = 'asc'; }
    renderOpnameTab();
  }

  function renderOpnameTab() {
    let periodItems = _getOpnamePeriodItems();
    if (!_opnameSortField) {
      // Default: kategori lalu nama (perilaku asli, dipakai saat belum ada
      // kolom yang diklik utk sort).
      periodItems.sort((a,b) => {
        const k = (a.kategori||'').localeCompare(b.kategori||'');
        return k || (a.nama||'').localeCompare(b.nama||'');
      });
    } else {
      const valOf = (item) => {
        const draftVal = _opnameDraft[item.id];
        const hasDraft = draftVal !== undefined && draftVal !== '';
        switch (_opnameSortField) {
          case 'nama':     return (item.nama||'').toLowerCase();
          case 'kategori': return (item.kategori||'').toLowerCase();
          case 'satuan':   return (item.satuan||'').toLowerCase();
          case 'stok':     return item._stok || 0;
          case 'jumlah':   return hasDraft ? parseFloat(draftVal)||0 : null;
          case 'selisih':  return hasDraft ? (parseFloat(draftVal)||0) - (item._stok||0) : null;
          default:         return 0;
        }
      };
      periodItems.sort((a,b) => {
        const va = valOf(a), vb = valOf(b);
        // Baris yang belum diisi (null) SELALU di bawah, apa pun arah sort —
        // supaya barang yang sudah terisi (yang relevan utk dibandingkan)
        // selalu mengelompok rapi di atas.
        if (va === null && vb === null) return 0;
        if (va === null) return 1;
        if (vb === null) return -1;
        const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
        return _opnameSortDir === 'asc' ? cmp : -cmp;
      });
    }

    const sortIcon = (field) => _opnameSortField === field ? (_opnameSortDir === 'asc' ? ' ↑' : ' ↓') : ' ⇅';
    const th = (field, label, extraStyle) => `<th class="${['stok','jumlah','selisih'].includes(field)?'num':''}" style="cursor:pointer;user-select:none${extraStyle?';'+extraStyle:''}" onclick="InventoryModule._opnameSort('${field}')">${label}${sortIcon(field)}</th>`;

    const filledCount = periodItems.filter(it => _opnameDraft[it.id] !== undefined && _opnameDraft[it.id] !== '').length;
    const unfilledCount = periodItems.length - filledCount;
    const recentLogs  = [..._opnameLogs].filter(l=>(l.tgl||'').startsWith(_opnamePeriod)).sort((a,b)=>(b.tgl||'').localeCompare(a.tgl||''));

    document.getElementById('inv-tab-opname').innerHTML = `
      <!-- Header bar -->
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:var(--s4);flex-wrap:wrap;gap:8px">
        <div style="display:flex;align-items:center;gap:6px">
          <button class="btn btn-sm" onclick="InventoryModule._adjOpnamePeriod(-1)">‹</button>
          <input type="month" value="${_opnamePeriod}" onchange="InventoryModule._setOpnamePeriod(this.value)"
            style="padding:6px 10px;border:1px solid var(--border);border-radius:7px;background:var(--surface2);color:var(--text);font-size:13px;font-weight:700;cursor:pointer">
          <button class="btn btn-sm" onclick="InventoryModule._adjOpnamePeriod(1)">›</button>
          <span style="font-size:12px;color:var(--text-3);margin-left:4px">${periodItems.length} barang aktif</span>
          <span style="font-size:10px;color:var(--success);margin-left:4px;display:flex;align-items:center;gap:4px" title="Draft tersimpan otomatis ke database — bisa dilanjutkan dari device lain">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="11" height="11"><path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/><polyline points="9 12 11 14 15 10"/></svg>
            Sync ke DB
          </span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:6px">
            <label style="font-size:11px;color:var(--text-3);font-weight:600;white-space:nowrap">Tgl Opname</label>
            <input type="date" value="${_opnameTgl}" onchange="InventoryModule._setOpnameTgl(this.value)"
              style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface2);color:var(--text);font-size:12px">
          </div>
          <button class="btn btn-ghost btn-sm" onclick="InventoryModule.exportOpnameCSV()">Export CSV</button>
          ${unfilledCount > 0 && Auth.can('inventory','edit') ? `
            <button class="btn btn-ghost btn-sm" onclick="InventoryModule._markAllRemainingMatch()" title="Tandai semua barang yang BELUM diisi sebagai sesuai Stok Sistem — pakai hanya kalau sudah benar2 dicek fisik">
              ✓ Tandai Sisanya Sesuai (${unfilledCount})
            </button>` : ''}
          ${filledCount > 0 && Auth.can('inventory','edit') ? `
            <button class="btn btn-ghost btn-sm" onclick="InventoryModule._resetOpnameDraft()">Reset Draft</button>
            <button class="btn btn-primary" onclick="InventoryModule._submitOpnameBulk()">
              💾 Simpan ${filledCount} Item
            </button>` : ''}
        </div>
      </div>

      <!-- Search bar -->
      <div style="margin-bottom:var(--s3)">
        <div style="position:relative;max-width:360px">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"
            style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--text-3);pointer-events:none">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input id="opname-search-inp" type="text" placeholder="Cari nama barang atau kategori…"
            value="${Utils.esc(_opnameSearch)}"
            oninput="InventoryModule._filterOpname(this.value)"
            style="width:100%;padding:7px 32px 7px 32px;border:1px solid var(--border);border-radius:8px;
              background:var(--surface2);color:var(--text);font-size:13px;box-sizing:border-box;outline:none">
          ${_opnameSearch ? `<button onclick="InventoryModule._filterOpname('');document.getElementById('opname-search-inp').value=''"
            style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;
              cursor:pointer;color:var(--text-3);font-size:16px;line-height:1;padding:0">×</button>` : ''}
        </div>
      </div>

      <!-- Spreadsheet grid -->
      <div class="table-wrapper">
        <div class="table-scroll">
          <table class="table" style="font-size:12px">
            <thead>
              <tr style="position:sticky;top:0;z-index:1">
                <th style="width:28px">#</th>
                ${th('nama','Nama Barang')}
                ${th('kategori','Kategori')}
                ${th('satuan','Sat.','width:52px')}
                ${th('stok','Stok Sistem','color:#6366f1;width:90px')}
                ${th('jumlah','Jumlah Fisik','color:#f59e0b;width:150px')}
                ${th('selisih','Selisih','width:110px')}
              </tr>
            </thead>
            <tbody>
              ${periodItems.length === 0
                ? `<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text-3)">
                    Tidak ada barang aktif pada periode ${_opnamePeriod}
                   </td></tr>`
                : periodItems.map((item,i) => {
                    const stokSis  = item._stok || 0;
                    const draftVal = _opnameDraft[item.id];
                    const hasDraft = draftVal !== undefined && draftVal !== '';
                    const isAutoMatched = hasDraft && _opnameAutoMatched[item.id] === true;
                    const jumlah   = hasDraft ? parseFloat(draftVal) || 0 : null;
                    const selisih  = jumlah !== null ? jumlah - stokSis : null;
                    const sc       = selisih===null?'var(--text-3)':selisih===0?'var(--text-2)':selisih>0?'#10b981':'#ef4444';
                    const satuanJs = (item.satuan||'').replace(/'/g,"\\'").replace(/"/g,'&quot;');
                    return `
                      <tr id="op-row-${item.id}" style="${isAutoMatched?'background:rgba(16,185,129,.06)':hasDraft?'background:rgba(99,102,241,.05)':''}">
                        <td class="text-muted text-small">${i+1}</td>
                        <td class="font-semibold">${Utils.esc(item.nama)}</td>
                        <td><span class="badge badge-neutral">${Utils.esc(item.kategori||'-')}</span></td>
                        <td class="text-muted text-small">${Utils.esc(item.satuan||'')}</td>
                        <td class="num" style="color:#6366f1;font-family:var(--font-mono)">${+stokSis.toFixed(2)}</td>
                        <td class="num">
                          <div style="display:flex;align-items:center;gap:4px;justify-content:flex-end">
                            <input type="text" inputmode="decimal"
                              id="op-in-${item.id}"
                              data-op-row="${i}"
                              value="${Utils.esc(hasDraft?draftVal:'')}"
                              placeholder="${+stokSis.toFixed(2)}"
                              oninput="InventoryModule._onOpnameInput('${item.id}',${stokSis},'${satuanJs}')"
                              onkeydown="InventoryModule._onOpnameKey(event,${i})"
                              style="width:80px;padding:4px 7px;border:1px solid ${isAutoMatched?'#10b981':hasDraft?'#6366f1':'var(--border)'};
                                border-radius:5px;background:var(--surface);color:var(--text);font-size:12px;
                                text-align:right;font-family:var(--font-mono);outline:none;box-sizing:border-box">
                            ${Auth.can('inventory','edit') ? `<button class="btn-icon" title="Tandai sesuai Stok Sistem (${+stokSis.toFixed(2)} ${Utils.esc(item.satuan||'')})"
                              onclick="InventoryModule._markOpnameMatch('${item.id}')" style="flex-shrink:0;width:22px;height:22px">✓</button>` : ''}
                          </div>
                          ${isAutoMatched ? `<div id="op-tag-${item.id}" style="font-size:9px;color:#10b981;text-align:right;margin-top:2px">disamakan otomatis</div>` : `<div id="op-tag-${item.id}" style="display:none"></div>`}
                        </td>
                        <td class="num">
                          <span id="op-sel-${item.id}"
                            style="font-family:var(--font-mono);font-weight:600;font-size:12px;color:${sc}">
                            ${selisih===null?'—':(selisih>=0?'+':'')+selisih.toFixed(2)+' '+Utils.esc(item.satuan||'')}
                          </span>
                        </td>
                      </tr>`;
                  }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      ${filledCount > 0 && Auth.can('inventory','edit') ? `
        <div style="margin-top:var(--s3);display:flex;justify-content:flex-end;gap:8px">
          <button class="btn btn-ghost" onclick="InventoryModule._resetOpnameDraft()">Reset Draft</button>
          <button class="btn btn-primary" onclick="InventoryModule._submitOpnameBulk()" style="min-width:200px">
            💾 Simpan Opname — ${filledCount} item terisi
          </button>
        </div>` : ''}

      <!-- Riwayat opname periode ini -->
      ${recentLogs.length > 0 ? `
        <div style="margin-top:var(--s5)">
          <div style="font-size:13px;font-weight:700;margin-bottom:var(--s3)">
            📋 Riwayat Opname — ${_opnamePeriod}
            <span style="font-size:11px;font-weight:400;color:var(--text-3);margin-left:6px">${recentLogs.length} record</span>
          </div>
          <div class="table-scroll">
            <table class="table" style="font-size:12px">
              <thead>
                <tr>
                  <th>Tanggal</th><th>Nama Barang</th>
                  <th class="num">Jumlah Fisik</th><th class="num">Stok Sistem</th>
                  <th class="num">Selisih</th><th>Catatan</th>
                  ${Auth.can('inventory','edit') ? '<th style="width:32px"></th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${recentLogs.map(l => {
                  const sel = (l.jumlah||0) - (l.stokSistem||0);
                  const sc  = sel===0?'var(--text-2)':sel>0?'#10b981':'#ef4444';
                  return `<tr>
                    <td style="white-space:nowrap">${(l.tgl||'').split('-').reverse().join('-')}</td>
                    <td class="font-semibold">${Utils.esc(l.itemNama||'')}</td>
                    <td class="num" style="font-family:var(--font-mono)">${_r2(l.jumlah||0)}</td>
                    <td class="num text-muted" style="font-family:var(--font-mono)">${l.stokSistem==null?'-':_r2(l.stokSistem)}</td>
                    <td class="num font-semibold" style="color:${sc};font-family:var(--font-mono)">${sel>=0?'+':''}${_r2(sel)}</td>
                    <td class="text-muted text-small">${Utils.esc(l.catatan||'')}</td>
                    ${Auth.can('inventory','edit') ? `<td><button class="iv-del" title="Hapus"
                      onclick="InventoryModule.deleteOpnameRow('${l.id}')">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
                        <polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14H6L5 6"/>
                        <path d="M10 11v6M14 11v6M9 6V4h6v2"/>
                      </svg></button></td>` : ''}
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>` : ''}
    `;
    if (_opnameSearch) _applyOpnameFilter();
  }

  function _filterOpname(q) {
    _opnameSearch = (q || '').trim();
    const inp = document.getElementById('opname-search-inp');
    const btn = inp?.parentElement?.querySelector('button');
    if (btn) btn.style.display = _opnameSearch ? '' : 'none';
    _applyOpnameFilter();
  }

  function _applyOpnameFilter() {
    const q = _opnameSearch.toLowerCase();
    document.querySelectorAll('[id^="op-row-"]').forEach(row => {
      if (!q) { row.style.display = ''; return; }
      const nama = (row.cells[1]?.textContent || '').toLowerCase();
      const kat  = (row.cells[2]?.textContent || '').toLowerCase();
      row.style.display = (nama.includes(q) || kat.includes(q)) ? '' : 'none';
    });
  }

  async function deleteOpnameRow(id) {
    const ok = await Modal.confirm({title:'Hapus Opname',message:'Data opname dihapus permanen.',danger:true,confirmText:'Hapus'});
    if (!ok) return;
    try {
      if (typeof DB.deleteOpnameLog === 'function') {
        await DB.deleteOpnameLog(id);
      } else {
        await DB.delete('opname_logs', id);
      }
      _opnameLogs = _opnameLogs.filter(r=>r.id!==id);
      renderOpnameTab();
      Notify.success('Data opname dihapus');
    } catch(e) { Notify.error('Gagal', e.message); }
  }

  /* ===================== EDIT OPNAME WITH APPROVAL WORKFLOW ===================== */
  function editOpnameRow(id) {
    const row = _opnameLogs.find(l => String(l.id) === String(id));
    if (!row) { Notify.warning('Data tidak ditemukan'); return; }
    const item = _items.find(i => String(i.id) === String(row.itemId)) || _items.find(i => i.nama === row.itemNama);
    const sat = item?.satuan || '';
    const userRole = Auth.currentUser()?.role || '';
    const isAdmin = userRole === 'superadmin' || userRole === 'admin';
    const mid = 'edit-op-'+id;
    Modal.open({
      id: mid,
      title: 'Edit Hasil Stok Opname',
      size: 'modal-md',
      body: `
        <div style="margin-bottom:12px;padding:10px 14px;background:var(--surface2);border-radius:6px">
          <div style="font-size:11px;color:var(--text-3);text-transform:uppercase">Barang</div>
          <div style="font-size:14px;font-weight:700;color:var(--heading)">${Utils.esc(row.itemNama||'-')}</div>
          <div style="font-size:11px;color:var(--text-3);margin-top:4px">Tanggal: ${(row.tgl||'').split('-').reverse().join('-')} · Stok Sistem: <strong>${_r2(row.stokSistem||0)} ${sat}</strong></div>
        </div>
        ${!isAdmin ? `<div style="padding:10px 14px;background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.2);border-radius:6px;margin-bottom:12px;font-size:12px;color:var(--warning)">
          ⏳ Perubahan akan menunggu approval dari admin sebelum disimpan permanen.
        </div>` : ''}
        <div class="form-group" style="margin-bottom:12px">
          <label class="form-label">Jumlah Fisik (${sat})</label>
          <input type="number" min="0" step="0.01" id="ed-op-jumlah" value="${row.jumlah||0}" class="form-control" style="font-family:var(--font-mono)">
        </div>
        <div class="form-group" style="margin-bottom:0">
          <label class="form-label">Catatan (opsional)</label>
          <textarea id="ed-op-catatan" class="form-control" rows="2" placeholder="Alasan perubahan...">${Utils.esc(row.catatan||'')}</textarea>
        </div>`,
      footer: `<button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
               <button class="btn btn-primary" onclick="InventoryModule._submitOpnameEdit('${id}','${mid}')">${isAdmin?'💾 Simpan':'⏳ Ajukan Approval'}</button>`,
    });
    setTimeout(() => { document.getElementById('ed-op-jumlah')?.focus(); document.getElementById('ed-op-jumlah')?.select(); }, 100);
  }

  async function _submitOpnameEdit(id, mid) {
    const row = _opnameLogs.find(l => String(l.id) === String(id));
    if (!row) return;
    const newJumlah = parseFloat(document.getElementById('ed-op-jumlah')?.value) || 0;
    const newCatatan = document.getElementById('ed-op-catatan')?.value || '';
    if (newJumlah === row.jumlah && newCatatan === (row.catatan||'')) {
      Notify.info('Tidak ada perubahan');
      Modal.close(mid);
      return;
    }
    const userRole = Auth.currentUser()?.role || '';
    const isAdmin = userRole === 'superadmin' || userRole === 'admin';
    const user = Auth.currentUser() || {};

    if (isAdmin) {
      // Direct save
      const before = { jumlah: row.jumlah, catatan: row.catatan||'' };
      row.jumlah  = newJumlah;
      row.catatan = newCatatan;
      row.pendingChange = null;
      row.pendingBy = null;
      row.pendingAt = null;
      try {
        await DB.saveOpnameLog({...row});
        DB.logActivity({ type:'opname_edit', detail:`Edit opname "${row.itemNama}": ${_r2(before.jumlah)} → ${_r2(newJumlah)}` });
        Modal.close(mid);
        Notify.success('Hasil opname diperbarui');
        renderLaporanBulanan();
      } catch(e) { Notify.error('Gagal simpan', e.message); }
    } else {
      // Save as pending change for admin approval
      row.pendingChange = { jumlah: newJumlah, catatan: newCatatan };
      row.pendingBy = user.nama || user.username || user.id || '-';
      row.pendingAt = new Date().toISOString();
      try {
        await DB.saveOpnameLog({...row});
        DB.logActivity({ type:'opname_edit_pending', detail:`Pending edit opname "${row.itemNama}" oleh ${row.pendingBy}` });
        Modal.close(mid);
        Notify.success('Perubahan diajukan — menunggu approval admin');
        renderLaporanBulanan();
      } catch(e) { Notify.error('Gagal ajukan', e.message); }
    }
  }

  async function approveOpnameChange(id) {
    const row = _opnameLogs.find(l => String(l.id) === String(id));
    if (!row || !row.pendingChange) return;
    const before = { jumlah: row.jumlah, catatan: row.catatan||'' };
    const after  = { jumlah: row.pendingChange.jumlah, catatan: row.pendingChange.catatan||'' };
    const sat = (_items.find(i => String(i.id) === String(row.itemId))?.satuan) || '';
    const ok = await Modal.confirm({
      title: 'Setujui Perubahan Opname',
      message: `<div style="font-size:13px">
        <p style="margin-bottom:8px"><strong>${Utils.esc(row.itemNama)}</strong> — diajukan oleh <strong>${Utils.esc(row.pendingBy||'-')}</strong></p>
        <table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:8px">
          <thead><tr style="background:var(--surface2)">
            <th style="padding:6px 8px;text-align:left">Field</th>
            <th style="padding:6px 8px;text-align:right;color:var(--text-3)">Sebelum</th>
            <th style="padding:6px 8px;text-align:right;color:var(--success)">Sesudah</th>
          </tr></thead>
          <tbody>
            <tr style="border-bottom:1px solid var(--border)">
              <td style="padding:6px 8px;font-weight:600">Jumlah Fisik</td>
              <td style="padding:6px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-3)">${_r2(before.jumlah)} ${sat}</td>
              <td style="padding:6px 8px;text-align:right;font-family:var(--font-mono);font-weight:700;color:${after.jumlah>before.jumlah?'#10b981':after.jumlah<before.jumlah?'#ef4444':'var(--text)'}">${_r2(after.jumlah)} ${sat}</td>
            </tr>
            <tr>
              <td style="padding:6px 8px;font-weight:600">Catatan</td>
              <td style="padding:6px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-3);font-size:11px">${Utils.esc(before.catatan)||'-'}</td>
              <td style="padding:6px 8px;text-align:right;font-family:var(--font-mono);font-weight:700;font-size:11px">${Utils.esc(after.catatan)||'-'}</td>
            </tr>
          </tbody>
        </table>
        <p style="margin-top:10px;font-size:11px;color:var(--text-3)">Diajukan pada: ${row.pendingAt?new Date(row.pendingAt).toLocaleString('id-ID'):'-'}</p>
      </div>`,
      confirmText: 'Setujui & Simpan',
      cancelText: 'Batal'
    });
    if (!ok) return;
    row.jumlah  = after.jumlah;
    row.catatan = after.catatan;
    row.pendingChange = null;
    row.pendingBy = null;
    row.pendingAt = null;
    try {
      await DB.saveOpnameLog({...row});
      DB.logActivity({ type:'opname_approve', detail:`Approve perubahan opname "${row.itemNama}": ${_r2(before.jumlah)} → ${_r2(after.jumlah)}` });
      Notify.success('Perubahan disetujui');
      renderLaporanBulanan();
    } catch(e) { Notify.error('Gagal approve', e.message); }
  }

  async function rejectOpnameChange(id) {
    const row = _opnameLogs.find(l => String(l.id) === String(id));
    if (!row || !row.pendingChange) return;
    const ok = await Modal.confirm({
      title: 'Tolak Perubahan',
      message: `<p>Tolak perubahan opname "<strong>${Utils.esc(row.itemNama)}</strong>" dari ${Utils.esc(row.pendingBy||'-')}?</p>
        <p style="font-size:11px;color:var(--text-3);margin-top:6px">Perubahan akan dihapus dan data tetap menggunakan nilai sebelumnya.</p>`,
      confirmText: 'Tolak', confirmClass: 'btn-danger', danger: true
    });
    if (!ok) return;
    const reqBy = row.pendingBy;
    row.pendingChange = null;
    row.pendingBy = null;
    row.pendingAt = null;
    try {
      await DB.saveOpnameLog({...row});
      DB.logActivity({ type:'opname_reject', detail:`Tolak perubahan opname "${row.itemNama}" dari ${reqBy}` });
      Notify.success('Perubahan ditolak');
      renderLaporanBulanan();
    } catch(e) { Notify.error('Gagal tolak', e.message); }
  }

  // Bulk approve semua pending opname di bulan terpilih (admin/superadmin)
  async function _bulkApproveOpname(month) {
    if (!Auth.can('inventory','edit')) { Notify.error('Tidak punya hak akses'); return; }
    const pending = _opnameLogs.filter(l => l.pendingChange && (l.tgl||'').startsWith(month||''));
    if (!pending.length) { Notify.info('Tidak ada pending approval'); return; }
    const sumDelta = pending.reduce((s,r) => s + ((r.pendingChange?.jumlah || 0) - (r.jumlah || 0)), 0);
    const ok = await Modal.confirm({
      title: '⚡ Approve Semua Pending Opname',
      message: `<div style="font-size:13px">
        <p style="margin-bottom:10px">Setujui <strong>${pending.length} perubahan opname</strong> sekaligus di bulan ini?</p>
        <div style="background:rgba(16,185,129,.08);border:1px solid rgba(16,185,129,.3);border-radius:8px;padding:10px;margin-bottom:10px">
          <div style="font-size:11px;color:#10b981;font-weight:700">RINGKASAN PERUBAHAN</div>
          <div style="font-size:12px;color:var(--text-2);margin-top:4px">Net qty change: <strong style="color:${sumDelta>=0?'#10b981':'#ef4444'};font-family:var(--font-mono)">${sumDelta>=0?'+':''}${sumDelta.toLocaleString('id-ID',{maximumFractionDigits:2})}</strong></div>
        </div>
        <div style="max-height:200px;overflow-y:auto;border:1px solid var(--border);border-radius:6px">
          <table style="width:100%;border-collapse:collapse;font-size:11px">
            <thead style="position:sticky;top:0;background:var(--surface2)"><tr>
              <th style="text-align:left;padding:5px 8px;font-size:9px;color:var(--text-3);text-transform:uppercase">Item</th>
              <th style="text-align:right;padding:5px 8px;font-size:9px;color:var(--text-3);text-transform:uppercase">Lama</th>
              <th style="text-align:right;padding:5px 8px;font-size:9px;color:#10b981;text-transform:uppercase">Baru</th>
              <th style="text-align:right;padding:5px 8px;font-size:9px;color:var(--text-3);text-transform:uppercase">Δ</th>
            </tr></thead>
            <tbody>
              ${pending.map((r,i) => {
                const sat = (_items.find(it => String(it.id) === String(r.itemId))?.satuan) || '';
                const delta = (r.pendingChange?.jumlah || 0) - (r.jumlah || 0);
                return `<tr style="border-bottom:.5px solid var(--border-light);background:${i%2?'var(--surface2)':'transparent'}">
                  <td style="padding:5px 8px;font-weight:500">${Utils.esc(r.itemNama||'-')}</td>
                  <td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-3)">${_r2(r.jumlah||0)} ${sat}</td>
                  <td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:#10b981;font-weight:600">${_r2(r.pendingChange?.jumlah||0)} ${sat}</td>
                  <td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:${delta>0?'#10b981':delta<0?'#ef4444':'var(--text-3)'}">${delta>=0?'+':''}${_r2(delta)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>`,
      confirmText: 'Approve Semua',
      cancelText: 'Batal',
    });
    if (!ok) return;
    // Apply changes sequentially (avoid race condition)
    let success = 0, failed = 0;
    for (const row of pending) {
      try {
        const after = { jumlah: row.pendingChange.jumlah, catatan: row.pendingChange.catatan || '' };
        const before = { jumlah: row.jumlah, catatan: row.catatan || '' };
        const reqBy = row.pendingBy;
        row.jumlah = after.jumlah;
        row.catatan = after.catatan;
        row.pendingChange = null;
        row.pendingBy = null;
        row.pendingAt = null;
        await DB.saveOpnameLog({...row});
        DB.logActivity({
          type: 'opname_approve',
          detail: `Bulk approve opname "${row.itemNama}" dari ${reqBy}: ${before.jumlah} → ${after.jumlah}`,
          rowId: row.id,
          snapshot: { before, after },
        });
        success++;
      } catch (e) {
        console.warn('[Inventory] bulk approve failed for', row.id, e);
        failed++;
      }
    }
    if (failed > 0) Notify.warning(`${success} approved, ${failed} gagal`);
    else Notify.success(`${success} perubahan opname disetujui`);
    renderLaporanBulanan();
  }

  /* ===================== DELETE / RESET OPNAME (admin only) ===================== */
  async function deleteOpnameLog(id) {
    const userRole = Auth.currentUser()?.role || '';
    if (userRole !== 'superadmin' && userRole !== 'admin') {
      Notify.error('Akses ditolak', 'Hanya admin/superadmin yang dapat menghapus hasil opname');
      return;
    }
    const row = _opnameLogs.find(l => String(l.id) === String(id));
    if (!row) { Notify.warning('Data tidak ditemukan'); return; }
    const sat = (_items.find(i => String(i.id) === String(row.itemId))?.satuan) || '';
    const ok = await Modal.confirm({
      title: 'Hapus Hasil Stok Opname',
      message: `<p>Hapus hasil opname berikut?</p>
        <div style="margin:8px 0;padding:10px 14px;background:var(--surface2);border-radius:6px;font-size:12px">
          <div><strong>${Utils.esc(row.itemNama||'-')}</strong></div>
          <div style="color:var(--text-3);margin-top:4px">Tanggal: ${(row.tgl||'').split('-').reverse().join('-')}</div>
          <div style="color:var(--text-3)">Stok Sistem: ${_r2(row.stokSistem||0)} ${sat} → Jumlah Fisik: ${_r2(row.jumlah||0)} ${sat}</div>
        </div>
        <p style="font-size:11px;color:var(--danger)">⚠ Aksi ini permanen dan tidak dapat dibatalkan.</p>`,
      confirmText: 'Hapus', confirmClass: 'btn-danger', danger: true
    });
    if (!ok) return;
    try {
      if (typeof DB.deleteOpnameLog === 'function') await DB.deleteOpnameLog(id);
      else await DB.delete('opname_logs', id);
      _opnameLogs = _opnameLogs.filter(r => r.id !== id);
      DB.logActivity({ type:'opname_delete', detail:`Hapus opname "${row.itemNama}" (${(row.tgl||'').split('-').reverse().join('-')})` });
      Notify.success('Hasil opname dihapus');
      renderLaporanBulanan();
    } catch(e) { Notify.error('Gagal hapus', e.message); }
  }

  async function resetOpnameMonth(yearMonth) {
    const userRole = Auth.currentUser()?.role || '';
    if (userRole !== 'superadmin' && userRole !== 'admin') {
      Notify.error('Akses ditolak', 'Hanya admin/superadmin yang dapat reset bulan');
      return;
    }
    const period = yearMonth || _opnamePeriod;
    const monthLogs = _opnameLogs.filter(l => (l.tgl||'').startsWith(period));
    if (!monthLogs.length) { Notify.info('Tidak ada data opname pada bulan ini'); return; }
    const BULAN = {1:'Januari',2:'Februari',3:'Maret',4:'April',5:'Mei',6:'Juni',7:'Juli',8:'Agustus',9:'September',10:'Oktober',11:'November',12:'Desember'};
    const [yr, mo] = period.split('-');
    const bulanLabel = (BULAN[parseInt(mo)]||mo) + ' ' + yr;

    // Two-step confirmation untuk safety
    const ok1 = await Modal.confirm({
      title: 'Reset Hasil Opname',
      message: `<p>Hapus <strong>seluruh ${monthLogs.length} hasil opname</strong> pada periode <strong>${bulanLabel}</strong>?</p>
        <div style="margin:8px 0;padding:10px 14px;background:rgba(239,68,68,.06);border:1px solid rgba(239,68,68,.2);border-radius:6px;font-size:12px;color:var(--danger)">
          <strong>⚠ Hanya menghapus data hasil opname (bukan data inventory).</strong>
          <div style="margin-top:4px;color:var(--text-2)">Stok barang dan transaksi MASUK/KELUAR tetap aman. Hanya hasil perhitungan opname pada periode ini yang akan dihapus.</div>
        </div>`,
      confirmText: 'Lanjut',
      confirmClass: 'btn-danger',
      danger: true
    });
    if (!ok1) return;

    const ok2 = await Modal.confirm({
      title: 'Konfirmasi Akhir',
      message: `<p style="font-size:13px">Anda yakin ingin <strong style="color:var(--danger)">menghapus ${monthLogs.length} record hasil opname</strong> periode <strong>${bulanLabel}</strong>?</p>
        <p style="margin-top:8px;font-size:11px;color:var(--text-3)">Klik "Ya, Hapus Semua" hanya jika Anda benar-benar yakin.</p>`,
      confirmText: 'Ya, Hapus Semua',
      confirmClass: 'btn-danger',
      danger: true
    });
    if (!ok2) return;

    Notify.info('Memproses reset bulan...');
    let deleted = 0, errors = 0;
    const CHUNK = 10;
    for (let i = 0; i < monthLogs.length; i += CHUNK) {
      const batch = monthLogs.slice(i, i + CHUNK);
      const results = await Promise.allSettled(batch.map(l =>
        typeof DB.deleteOpnameLog === 'function' ? DB.deleteOpnameLog(l.id) : DB.delete('opname_logs', l.id)
      ));
      deleted += results.filter(r => r.status === 'fulfilled').length;
      errors  += results.filter(r => r.status === 'rejected').length;
    }
    _opnameLogs = _opnameLogs.filter(l => !(l.tgl||'').startsWith(period));
    DB.logActivity({ type:'opname_reset_month', detail:`Reset opname ${bulanLabel}: ${deleted} record dihapus${errors?', '+errors+' error':''}` });
    Notify.success(`Reset ${bulanLabel}: ${deleted} record dihapus${errors ? ', '+errors+' gagal' : ''}`);
    renderLaporanBulanan();
  }

  /* ===================== PRINT OPNAME REPORT (PDF) ===================== */
  function printOpnameReport(yearMonth) {
    const period = yearMonth || _opnamePeriod;
    const opnameMonth = [..._opnameLogs].filter(l => (l.tgl||'').startsWith(period))
      .sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
    if (!opnameMonth.length) { Notify.warning('Tidak ada data opname'); return; }
    const [yr, mo] = period.split('-');
    const BULAN = {1:'Januari',2:'Februari',3:'Maret',4:'April',5:'Mei',6:'Juni',7:'Juli',8:'Agustus',9:'September',10:'Oktober',11:'November',12:'Desember'};
    const bulanLabel = (BULAN[parseInt(mo)]||mo) + ' ' + yr;

    const totalSelisihQty = opnameMonth.reduce((s,l)=>s+((l.jumlah||0)-(l.stokSistem||0)),0);
    const totalSelisihVal = opnameMonth.reduce((s,l) => {
      const item = _items.find(i => String(i.id) === String(l.itemId)) || _items.find(i => i.nama === l.itemNama);
      const harga = item?._hargaTerbaru || item?.hargaSatuan || l.harga || 0;
      return s + ((l.jumlah||0) - (l.stokSistem||0)) * harga;
    }, 0);
    const cntPlus  = opnameMonth.filter(l => ((l.jumlah||0)-(l.stokSistem||0)) > 0).length;
    const cntMinus = opnameMonth.filter(l => ((l.jumlah||0)-(l.stokSistem||0)) < 0).length;
    const cntZero  = opnameMonth.filter(l => ((l.jumlah||0)-(l.stokSistem||0)) === 0).length;

    const rowsHtml = opnameMonth.map((l,i) => {
      const sel = (l.jumlah||0) - (l.stokSistem||0);
      const item = _items.find(it => String(it.id) === String(l.itemId)) || _items.find(it => it.nama === l.itemNama);
      const harga = item?._hargaTerbaru || item?.hargaSatuan || l.harga || 0;
      const selVal = sel * harga;
      const sat = item?.satuan || '';
      const tgl2 = (l.tgl||'').split('-').reverse().join('-');
      const sc = sel===0?'#475569':sel>0?'#16a34a':'#dc2626';
      return `<tr>
        <td style="text-align:right">${i+1}</td>
        <td>${tgl2}</td>
        <td>${Utils.esc(l.itemNama||'-')}</td>
        <td>${Utils.esc(item?.kategori||'-')}</td>
        <td style="text-align:right;font-family:monospace">${_r2(l.stokSistem||0)} ${Utils.esc(sat)}</td>
        <td style="text-align:right;font-family:monospace;font-weight:600">${_r2(l.jumlah||0)} ${Utils.esc(sat)}</td>
        <td style="text-align:right;font-family:monospace;color:${sc};font-weight:700">${sel>=0?'+':''}${_r2(sel)} ${Utils.esc(sat)}</td>
        <td style="text-align:right;font-family:monospace;color:${sc}">${sel===0?'—':(sel>=0?'+':'-')+'Rp '+Math.abs(selVal).toLocaleString('id-ID')}</td>
        <td>${Utils.esc(l.catatan||'-')}</td>
      </tr>`;
    }).join('');

    const printDate = new Date().toLocaleString('id-ID',{day:'2-digit',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});
    const sumColor = totalSelisihVal>=0?'#16a34a':'#dc2626';
    const w = window.open('','_blank');
    w.document.write(`<!DOCTYPE html><html><head><title>Laporan Stok Opname — ${bulanLabel}</title>
      <style>
        *{margin:0;padding:0;box-sizing:border-box}
        body{font-family:'Inter',Arial,sans-serif;padding:18px;color:#1e293b;font-size:11px}
        h1{font-size:18px;margin-bottom:4px}
        h2{font-size:13px;color:#64748b;font-weight:500;margin-bottom:12px}
        .summary{display:flex;gap:14px;margin:12px 0;padding:10px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;flex-wrap:wrap}
        .summary span{font-size:11px}
        .summary strong{font-size:13px;display:block;margin-top:2px}
        table{width:100%;border-collapse:collapse;margin-top:8px}
        th,td{padding:5px 7px;border:1px solid #e2e8f0;font-size:10px;vertical-align:top}
        th{background:#1e293b;color:#fff;text-transform:uppercase;letter-spacing:.04em;font-size:9px;text-align:left}
        tfoot td{background:#f1f5f9;font-weight:700}
        .footer{margin-top:14px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:9px;color:#94a3b8}
        @page{size:landscape;margin:10mm}
        @media print{body{padding:0}.no-print{display:none}}
      </style></head><body>
      <h1>Laporan Stok Opname — ${bulanLabel}</h1>
      <h2>BECCA Inventory Management · ${opnameMonth.length} item di-opname</h2>
      <div class="summary">
        <span>Lebih: <strong style="color:#16a34a">${cntPlus} item</strong></span>
        <span>Kurang: <strong style="color:#dc2626">${cntMinus} item</strong></span>
        <span>Cocok: <strong style="color:#475569">${cntZero} item</strong></span>
        <span style="margin-left:auto">Total Selisih Qty: <strong style="color:${sumColor}">${totalSelisihQty>=0?'+':''}${_r2(totalSelisihQty)} unit</strong></span>
        <span>Total Nilai Selisih: <strong style="color:${sumColor}">${totalSelisihVal>=0?'+':''}Rp ${Math.abs(totalSelisihVal).toLocaleString('id-ID')}</strong></span>
      </div>
      <table>
        <thead><tr>
          <th style="width:30px">#</th>
          <th style="width:75px">Tanggal</th>
          <th>Nama Barang</th>
          <th style="width:90px">Kategori</th>
          <th style="width:80px;text-align:right">Stok Sistem</th>
          <th style="width:80px;text-align:right">Jumlah Fisik</th>
          <th style="width:90px;text-align:right">Selisih Qty</th>
          <th style="width:100px;text-align:right">Selisih Nilai</th>
          <th>Catatan</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div class="footer">
        <span>Dicetak: ${printDate}</span>
        <span>Laporan Stok Opname — BECCA V2.0</span>
      </div>
      <script>setTimeout(()=>window.print(),300)<\/script>
      </body></html>`);
    w.document.close();
  }

  function exportOpnameCSV() {
    const rows = [..._opnameLogs].sort((a,b)=>(b.tgl||'').localeCompare(a.tgl||''));
    const hdr = ['Tanggal','Nama Barang','Jumlah Fisik','Stok Sistem','Selisih','Catatan'];
    // Cegah CSV/formula injection — Excel/Sheets menjalankan cell yang diawali
    // =/+/-/@ sebagai formula. Prefix dgn apostrof, HANYA utk kolom teks bebas
    // (nama barang/catatan) — jangan sentuh kolom angka (selisih bisa negatif).
    const q = v => `"${String(v==null?'':v).replace(/"/g,'""')}"`;
    const qText = v => { let s=String(v==null?'':v); if(/^[=+\-@]/.test(s)) s="'"+s; return q(s); };
    const data = rows.map(l => {
      const s = (l.jumlah||0)-(l.stokSistem||0);
      return [q(l.tgl), qText(l.itemNama), q(l.jumlah||0), q(l.stokSistem??''), q((s>=0?'+':'')+s), qText(l.catatan||'')].join(',');
    });
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([[hdr.join(','),...data].join('\n')], {type:'text/csv;charset=utf-8;'})),
      download: `opname-${new Date().toISOString().split('T')[0]}.csv`
    });
    a.click(); URL.revokeObjectURL(a.href);
    Notify.success('CSV di-export');
  }

  /* ===================== NEW OPNAME HELPERS ===================== */
  function _onOpnameInput(itemId, stokSistem, satuan) {
    const inp = document.getElementById('op-in-' + itemId);
    if (!inp) return;
    const val = inp.value;
    _opnameDraft[itemId] = val;
    // Baris yang tadinya "disamakan otomatis" (lewat tombol ✓ Sesuai) tapi
    // sekarang user ketik ulang nilai BEDA dari stok sistem — ini bukan lagi
    // auto-match, anggap sebagai hitungan manual (sembunyikan tag-nya).
    if (_opnameAutoMatched[itemId] && Utils.parseNum(val) !== stokSistem) {
      delete _opnameAutoMatched[itemId];
      const tagEl = document.getElementById('op-tag-' + itemId);
      if (tagEl) tagEl.style.display = 'none';
    }
    _saveOpnameDraft();
    const stillAutoMatched = _opnameAutoMatched[itemId] === true;
    inp.style.borderColor = stillAutoMatched ? '#10b981' : val !== '' ? '#6366f1' : 'var(--border)';
    // Update row highlight
    const row = document.getElementById('op-row-' + itemId);
    if (row) row.style.background = stillAutoMatched ? 'rgba(16,185,129,.06)' : val !== '' ? 'rgba(99,102,241,.05)' : '';
    // Update selisih cell instantly — no re-render needed
    const selEl = document.getElementById('op-sel-' + itemId);
    if (selEl) {
      if (val === '') {
        selEl.textContent = '—';
        selEl.style.color = 'var(--text-3)';
      } else {
        const jumlah  = Utils.parseNum(val) || 0;
        const selisih = jumlah - stokSistem;
        selEl.textContent = (selisih >= 0 ? '+' : '') + selisih.toFixed(2) + ' ' + satuan;
        selEl.style.color = selisih === 0 ? 'var(--text-2)' : selisih > 0 ? '#10b981' : '#ef4444';
      }
    }
    // Update counter badges without re-render
    const filled = Object.values(_opnameDraft).filter(v => v !== '').length;
    document.querySelectorAll('.op-save-btn').forEach(el => {
      el.textContent = filled > 0 ? `💾 Simpan ${filled} Item` : '';
      el.style.display = filled > 0 ? '' : 'none';
    });
  }

  // Isi langsung Jumlah Fisik = Stok Sistem utk 1 barang ("✓ Sesuai") —
  // ditandai excludeFromRestock-style flag _opnameAutoMatched supaya reviewer
  // tetap bisa bedakan mana yang benar2 dihitung fisik vs disamakan sekali
  // klik. Pakai full re-render (bukan DOM-patch spt _onOpnameInput) karena ini
  // aksi klik tombol yang jarang terjadi, bukan tiap keystroke.
  function _markOpnameMatch(itemId) {
    if (!Auth.can('inventory','edit')) return;
    const item = _items.find(i => i.id === itemId);
    if (!item) return;
    _opnameDraft[itemId] = _r2(item._stok || 0);
    _opnameAutoMatched[itemId] = true;
    _saveOpnameDraft();
    renderOpnameTab();
  }

  // Bulk: tandai SEMUA barang yang BELUM diisi sebagai sesuai Stok Sistem.
  async function _markAllRemainingMatch() {
    if (!Auth.can('inventory','edit')) return;
    const remaining = _getOpnamePeriodItems().filter(it => {
      const v = _opnameDraft[it.id];
      return v === undefined || v === '';
    });
    if (!remaining.length) { Notify.info('Semua barang sudah terisi'); return; }
    const ok = await Modal.confirm({
      title: 'Tandai Sisanya Sesuai Stok Sistem?',
      message: `<p><strong>${remaining.length} barang</strong> yang belum diisi akan ditandai "disamakan otomatis" dengan Stok Sistem (dianggap tidak ada selisih).</p>
        <p style="margin-top:8px;font-size:12px;color:var(--warning)">⚠ Gunakan hanya utk barang yang SUDAH benar-benar dicek fisik dan memang sesuai — jangan dipakai utk melewati barang yang belum sempat dihitung.</p>`,
      confirmText: `Ya, Tandai ${remaining.length} Barang`,
    });
    if (!ok) return;
    remaining.forEach(it => {
      _opnameDraft[it.id] = _r2(it._stok || 0);
      _opnameAutoMatched[it.id] = true;
    });
    _saveOpnameDraft();
    renderOpnameTab();
    Notify.success(`${remaining.length} barang ditandai sesuai Stok Sistem`);
  }

  function _onOpnameKey(e, rowIdx) {
    if (e.key !== 'Enter' && e.key !== 'Tab') return;
    e.preventDefault();
    const dir = e.shiftKey ? -1 : 1;
    const inputs = Array.from(document.querySelectorAll('input[data-op-row]'));
    if (!inputs.length) return;
    // Find next non-disabled input
    let nextIdx = rowIdx + dir;
    while (nextIdx >= 0 && nextIdx < inputs.length) {
      const next = inputs[nextIdx];
      if (next && !next.disabled) {
        next.focus();
        next.select();
        return;
      }
      nextIdx += dir;
    }
    // No next row — blur current input (auto-save already happened via oninput)
    e.target.blur();
  }

  async function _adjOpnamePeriod(delta) {
    const [y, m] = _opnamePeriod.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    _opnamePeriod = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    _opnameDraft  = {};
    _opnameAutoMatched = {};
    renderOpnameTab();
    await _loadOpnameDraft(); // restore draft for new period if exists
    renderOpnameTab();
  }

  async function _setOpnamePeriod(val) {
    if (!val) return;
    _opnamePeriod = val;
    _opnameDraft  = {};
    _opnameAutoMatched = {};
    renderOpnameTab();
    await _loadOpnameDraft();
    renderOpnameTab();
  }

  function _setOpnameTgl(val) { _opnameTgl = val; _saveOpnameDraft(); }

  async function _resetOpnameDraft() {
    _opnameDraft = {};
    _opnameAutoMatched = {};
    await _clearOpnameDraft();
    renderOpnameTab();
  }

  async function _submitOpnameBulk() {
    const toSave = [];
    for (const item of _items) {
      const val = _opnameDraft[item.id];
      if (val === undefined || val === '') continue;
      const jumlah = Utils.parseNum(val);
      if (isNaN(jumlah)) continue;
      toSave.push({ item, jumlah, autoMatched: _opnameAutoMatched[item.id] === true });
    }
    if (!toSave.length) { Notify.warning('Belum ada data yang diisi'); return; }

    // Confirmation with summary table — round to 2 decimal places
    const rowsHtml = toSave.slice(0, 15).map(({ item, jumlah, autoMatched }) => {
      const stokSis = item._stok || 0;
      const sel = jumlah - stokSis;
      const sc  = sel === 0 ? 'var(--text-2)' : sel > 0 ? '#10b981' : '#ef4444';
      return `<tr>
        <td style="padding:4px 8px;font-size:12px">${Utils.esc(item.nama)}${autoMatched?' <span style="font-size:9px;color:#10b981">(otomatis)</span>':''}</td>
        <td style="padding:4px 8px;font-size:12px;text-align:right;font-family:monospace">${_r2(stokSis)} → ${_r2(jumlah)} ${Utils.esc(item.satuan||'')}</td>
        <td style="padding:4px 8px;font-size:12px;text-align:right;font-family:monospace;color:${sc};font-weight:700">${sel>=0?'+':''}${_r2(sel)}</td>
      </tr>`;
    }).join('');
    const moreHtml = toSave.length > 15
      ? `<tr><td colspan="3" style="padding:4px 8px;font-size:11px;color:var(--text-3)">...dan ${toSave.length - 15} item lainnya</td></tr>`
      : '';

    const adjCount = toSave.filter(({item,jumlah}) => Math.abs(jumlah-(item._stok||0)) >= 0.001).length;
    const ok = await Modal.confirm({
      title   : `Simpan Stok Opname — ${_opnameTgl}`,
      message : `
        <p style="margin-bottom:8px;font-size:13px">Pastikan jumlah berikut sudah benar sebelum disimpan:</p>
        <div style="max-height:240px;overflow-y:auto;border:1px solid var(--border);border-radius:6px">
          <table style="width:100%;border-collapse:collapse">
            <thead style="background:var(--surface2);position:sticky;top:0">
              <tr>
                <th style="padding:6px 8px;font-size:11px;text-align:left">Barang</th>
                <th style="padding:6px 8px;font-size:11px;text-align:right">Sistem → Fisik</th>
                <th style="padding:6px 8px;font-size:11px;text-align:right">Selisih</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}${moreHtml}</tbody>
          </table>
        </div>
        <p style="margin-top:8px;font-size:12px;color:var(--text-3)">${toSave.length} item akan disimpan ke riwayat opname.</p>
        ${adjCount>0?`<p style="margin-top:4px;font-size:12px;font-weight:600;color:var(--info)">${adjCount} item memiliki selisih — stok aktual akan disesuaikan otomatis (transaksi MASUK/KELUAR).</p>`:'<p style="margin-top:4px;font-size:12px;color:var(--text-3)">Tidak ada selisih — stok tidak berubah.</p>'}`,
      confirmText: adjCount > 0 ? 'Simpan & Terapkan ke Stok' : 'Simpan Sekarang',
      danger: false,
    });
    if (!ok) return;

    let savedCount = 0;
    for (const { item, jumlah, autoMatched } of toSave) {
      const log = {
        tgl       : _opnameTgl,
        itemId    : item.id,
        itemNama  : item.nama,
        jumlah,
        stokSistem: item._stok || 0,
        selisih   : jumlah - (item._stok || 0),
        catatan   : 'Stok Opname ' + _opnamePeriod + (autoMatched ? ' (disamakan otomatis dgn stok sistem, bukan hasil hitung fisik)' : ''),
      };
      try { const s = await DB.saveOpnameLog(log); _opnameLogs.unshift(s); savedCount++; }
      catch(e) { console.error('[Opname] save error:', e); }
    }

    // Buat transaksi penyesuaian untuk item yang ada selisih
    const _user = (typeof Auth!=='undefined'&&Auth.currentUser()) ? (Auth.currentUser().nama||Auth.currentUser().username||'') : '';
    let adjSaved = 0;
    for (const { item, jumlah } of toSave) {
      const stokSis = item._stok || 0;
      const selisih = jumlah - stokSis;
      if (Math.abs(selisih) < 0.001) continue;
      const adjLog = {
        tgl: _opnameTgl, itemId: item.id, itemNama: item.nama,
        jenis: selisih > 0 ? 'MASUK' : 'KELUAR',
        jumlah: Math.abs(selisih), harga: 0, kodeAktivitas: 'OPNAME', hpp: 0,
        pengambil: _user, penanggungJawab: _user,
        catatan: 'Penyesuaian Opname ' + _opnamePeriod,
      };
      try { const s = await DB.saveInventoryLog(adjLog); _logs.unshift(s); adjSaved++; }
      catch(e) { console.error('[Opname adj] error:', e); }
    }
    if (adjSaved > 0) {
      _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
      _recalcStok();
    }

    _opnameDraft = {};
    _opnameAutoMatched = {};
    await _clearOpnameDraft();
    renderOpnameTab();
    const msg = adjSaved > 0 ? `${savedCount} opname tersimpan, ${adjSaved} penyesuaian stok dibuat ✓` : `Stok Opname tersimpan: ${savedCount} item ✓`;
    Notify.success(msg);
    DB.logActivity({ type:'opname_bulk', detail:`Opname: ${savedCount} item, ${adjSaved} adj pada ${_opnameTgl}` });
  }

  /* ===================== TAB: REQUEST BARANG ===================== */
  async function renderRequestTab() {
    const el = document.getElementById('inv-tab-request');
    if (!el) return;
    // Fetch fresh dari DB agar request dari semua user (termasuk superadmin) selalu tampil
    try {
      DB.invalidateCache?.('inv_activities');
      const fresh = await DB.getInventory();
      if (fresh?.length) {
        _logs = fresh;
        _logs.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
      }
    } catch {}
    const requests = _logs.filter(l => l.jenis === 'REQUEST').sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
    const canEdit  = Auth.can('inventory','edit');
    const canApprove = Auth.isSuperAdmin?.() || Auth.currentUser()?.role === 'admin' || Auth.currentUser()?.role === 'purchaser';
    const statusMap = { pending:{label:'Pending',bg:'var(--warning-bg)',color:'var(--warning)'}, fulfilled:{label:'Disetujui',bg:'var(--success-bg)',color:'var(--success)'}, rejected:{label:'Ditolak',bg:'var(--danger-bg)',color:'var(--danger)'} };
    const rejectedUnack = requests.filter(r => r.reqStatus === 'rejected' && !r.reqAcknowledged);
    el.innerHTML = `
      ${rejectedUnack.length ? `
      <div style="margin-bottom:var(--s4)">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
          <span style="font-size:13px;font-weight:700;color:#ef4444">Request Ditolak</span>
          <span style="font-size:11px;background:rgba(239,68,68,.12);color:#ef4444;padding:2px 8px;border-radius:10px;font-weight:700">${rejectedUnack.length} item</span>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          ${rejectedUnack.map(r => `
            <div data-rej-id="${r.id}" style="background:rgba(239,68,68,.06);border:1px solid rgba(239,68,68,.25);border-radius:10px;padding:10px 14px;min-width:200px;max-width:240px">
              <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px">
                <span style="font-size:9px;font-weight:700;color:#ef4444;background:rgba(239,68,68,.12);padding:1px 6px;border-radius:8px;letter-spacing:.04em">DITOLAK</span>
                <span style="font-size:10px;color:var(--text-3)">${r.tgl||'-'}</span>
              </div>
              <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:2px">${Utils.esc(r.itemNama||'-')}</div>
              <div style="font-size:12px;color:var(--text-2);margin-bottom:4px">${r.jumlah||0} ${r.kodeAktivitas||''}</div>
              ${r.reqRejectAlasan ? `<div style="font-size:11px;color:#ef4444;margin-bottom:6px;font-style:italic">"${Utils.esc(r.reqRejectAlasan)}"</div>` : ''}
              ${r.rejectedBy ? `<div style="font-size:10px;color:var(--text-3);margin-bottom:6px">Ditolak oleh: ${Utils.esc(r.rejectedBy)}</div>` : ''}
              <button onclick="InventoryModule._acknowledgeRejection('${r.id}')"
                style="width:100%;padding:5px;border:1px solid rgba(239,68,68,.4);border-radius:7px;background:rgba(239,68,68,.08);color:#ef4444;font-size:11px;font-weight:700;cursor:pointer;transition:background .15s"
                onmouseover="this.style.background='rgba(239,68,68,.18)'" onmouseout="this.style.background='rgba(239,68,68,.08)'">
                Mengerti
              </button>
            </div>`).join('')}
        </div>
      </div>` : ''}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--s4);margin-bottom:var(--s4);align-items:start">
        <!-- Form Request -->
        <div class="card">
          <div class="card-header"><span class="card-title">Ajukan Request Barang</span></div>
          <div class="form-group">
            <label class="form-label">Nama Barang <span class="req">*</span></label>
            <input id="req-item-txt" type="text" class="form-control"
              placeholder="Ketik atau pilih nama barang..."
              list="req-item-dl" autocomplete="off"
              oninput="InventoryModule._reqItemInput(this)">
            <datalist id="req-item-dl"></datalist>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Jumlah <span class="req">*</span></label>
              <input id="req-jumlah" type="number" min="0.01" step="0.5" class="form-control" placeholder="0">
            </div>
            <div class="form-group">
              <label class="form-label">Satuan</label>
              <input id="req-satuan" class="form-control" placeholder="kg, pcs, ltr..." list="inv-sat-list">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Alasan / Keterangan</label>
            <textarea id="req-catatan" class="form-control" rows="2" placeholder="Misal: stok habis, untuk produksi tanggal..."></textarea>
          </div>
          <button class="btn btn-primary" style="width:100%" onclick="InventoryModule.submitRequest()">Kirim Request</button>
        </div>
        <!-- Stats -->
        <div style="display:flex;flex-direction:column;gap:var(--s3)">
          ${[{k:'pending',label:'Pending'},{k:'fulfilled',label:'Disetujui'},{k:'rejected',label:'Ditolak'}].map(s=>{
            const cnt = requests.filter(r=>(r.reqStatus||'pending')===s.k).length;
            const st = statusMap[s.k];
            return `<div style="background:${st.bg};border:1px solid ${st.color}30;border-radius:var(--r-md);padding:12px 16px;display:flex;align-items:center;justify-content:space-between">
              <span style="font-size:12px;font-weight:600;color:${st.color}">${s.label}</span>
              <span style="font-size:20px;font-weight:700;color:${st.color};font-family:var(--font-mono)">${cnt}</span>
            </div>`;
          }).join('')}
        </div>
      </div>
      <!-- Request List -->
      <div class="card">
        <div class="card-header"><span class="card-title">Daftar Request (${requests.length})</span></div>
        <div class="table-scroll"><table class="table" style="font-size:12px">
          <thead><tr>
            <th>#</th><th>Tgl</th><th>Item</th><th class="num">Jumlah</th><th>Oleh</th><th>Keterangan</th><th>Status</th><th></th>
          </tr></thead>
          <tbody>
            ${requests.length === 0 ? '<tr><td colspan="8" style="text-align:center;padding:32px;color:var(--text-3)">Belum ada request</td></tr>' :
              requests.map((r,i) => {
                const st = statusMap[r.reqStatus||'pending']||statusMap.pending;
                return `<tr>
                  <td class="text-muted text-small">${i+1}</td>
                  <td style="white-space:nowrap">${r.tgl||'-'}</td>
                  <td style="font-weight:600">${Utils.esc(r.itemNama||r.catatan?.split('|')[0]||'-')}</td>
                  <td class="num" style="font-family:var(--font-mono)">${r.jumlah||'-'} ${r.kodeAktivitas||''}</td>
                  <td style="color:var(--text-3);font-size:11px">${Utils.esc(r.pengambil||'-')}</td>
                  <td style="color:var(--text-3);font-size:11px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${Utils.esc(r.catatan||'-')}</td>
                  <td><span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:var(--r-full);background:${st.bg};color:${st.color}">${st.label}</span></td>
                  <td style="white-space:nowrap">
                    ${(r.reqStatus||'pending')==='pending' && canApprove ? `
                      <button class="btn-icon" title="Tandai Disetujui" style="color:var(--success)" onclick="InventoryModule._updateReqStatus('${r.id}','fulfilled')">✓</button>
                      <button class="btn-icon" title="Tolak" style="color:var(--danger)" onclick="InventoryModule._updateReqStatus('${r.id}','rejected')">✕</button>` : ''}
                    ${canEdit ? `<button class="btn-icon" title="Hapus" style="color:var(--text-3)" onclick="InventoryModule._deleteRequest('${r.id}')">🗑</button>` : ''}
                  </td>
                </tr>`;
              }).join('')}
          </tbody>
        </table></div>
      </div>`;
    // Populate datalist dari _items (fetch jika belum ada)
    const _fillReqDl = (items) => {
      const dl = document.getElementById('req-item-dl');
      if (!dl) return;
      dl.innerHTML = '';
      items.filter(i => i.aktif !== false)
        .sort((a, b) => (a.nama||'').localeCompare(b.nama||'', 'id'))
        .forEach(it => {
          const opt = document.createElement('option');
          opt.value = it.nama;
          dl.appendChild(opt);
        });
    };
    if (_items.length) {
      _fillReqDl(_items);
    } else {
      DB.getInventoryItems().then(fresh => {
        if (fresh?.length) { _items = fresh; _itemLookup = new Map(_items.map(i=>[String(i.id),i])); }
        _fillReqDl(_items);
      }).catch(() => {});
    }
  }

  function _reqItemInput(inp) {
    const nama = (inp.value || '').trim().toLowerCase();
    const item = _items.find(i => (i.nama||'').toLowerCase() === nama);
    const satuanEl = document.getElementById('req-satuan');
    if (satuanEl && item?.satuan) satuanEl.value = item.satuan;
  }

  async function submitRequest() {
    const namaTxt = (document.getElementById('req-item-txt')?.value || '').trim();
    if (!namaTxt) { Notify.warning('Nama barang wajib diisi'); return; }
    const item = _items.find(i => (i.nama||'').toLowerCase() === namaTxt.toLowerCase());
    if (!item) { Notify.warning('Barang "' + namaTxt + '" tidak ditemukan di inventory. Pilih dari daftar yang tersedia.'); return; }
    const itemId   = item.id;
    const itemNama = item.nama;
    const jumlah = parseFloat(document.getElementById('req-jumlah')?.value)||0;
    const catatan= (document.getElementById('req-catatan')?.value||'').trim();
    const satuan = (document.getElementById('req-satuan')?.value||'').trim() || item.satuan || '';
    if (jumlah <= 0) { Notify.warning('Jumlah wajib diisi'); return; }
    const _user = (typeof Auth!=='undefined'&&Auth.currentUser()) ? (Auth.currentUser().nama||Auth.currentUser().username||'') : '';
    const req = {
      tgl: new Date().toISOString().split('T')[0],
      itemId, itemNama,
      jenis: 'REQUEST', jumlah, harga:0, hpp:0,
      kodeAktivitas: satuan,
      catatan, pengambil: _user, penanggungJawab: '',
      reqStatus: 'pending',
    };
    try {
      const saved = await DB.saveInventoryLog(req);
      _logs.unshift(saved);
      renderRequestTab();
      Notify.success('Request terkirim');
      DB.logActivity({ type:'request_barang', detail:`Request: ${itemNama} ${jumlah} ${satuan}`, snapshot:{req} });
    } catch(e) { Notify.error('Gagal: '+e.message); }
  }

  async function _updateReqStatus(id, status) {
    const r = _logs.find(l => l.id === id); if (!r) return;
    r.reqStatus = status;
    r.penanggungJawab = (typeof Auth!=='undefined'&&Auth.currentUser()) ? (Auth.currentUser().nama||Auth.currentUser().username||'') : '';
    try {
      await DB.saveInventoryLog(r);
      renderRequestTab();
      Notify.success(status==='fulfilled'?'Request disetujui':'Request ditolak');
      if (window.PushModule) {
        try {
          const allTokens = await DB.getPushTokens({});
          const invTokens = (allTokens || []).filter(t => {
            const priv = (typeof Auth!=='undefined'&&Auth._getPrivileges?.(t.role)) || {};
            return priv.inventory === 'all' || priv.inventory === 'view';
          });
          const tokens = invTokens.map(t => t.token).filter(Boolean);
          if (tokens.length) {
            const actor = r.penanggungJawab || '';
            if (status === 'fulfilled') {
              PushModule._send?.({ tokens, title: '✅ Request Disetujui', body: `${r.itemNama} ${r.jumlah||''} ${r.kodeAktivitas||''} — disetujui oleh ${actor}`, data: { type:'request_approved', reqId: r.id } });
            } else {
              PushModule._send?.({ tokens, title: '❌ Request Ditolak', body: `${r.itemNama} — ditolak oleh ${actor}`, data: { type:'request_rejected', reqId: r.id } });
            }
          }
        } catch {}
      }
    }
    catch(e) { Notify.error('Gagal: '+e.message); }
  }

  async function _deleteRequest(id) {
    const ok = await Modal.confirm({ title: 'Hapus Request?', message: 'Hapus request ini?', confirmText: 'Hapus', confirmClass: 'btn-danger', danger: true });
    if (!ok) return;
    try {
      await DB.deleteInventoryLog(id);
      _logs = _logs.filter(l => l.id !== id);
      renderRequestTab();
    } catch(e) { Notify.error('Gagal: '+e.message); }
  }

  async function _acknowledgeRejection(id) {
    const req = _logs.find(l => l.id === id);
    if (!req) {
      document.querySelector(`[data-rej-id="${id}"]`)?.remove();
      return;
    }
    req.reqAcknowledged = true;
    req.reqAcknowledgedAt = new Date().toISOString();
    try {
      await DB.saveInventoryLog(req);
      renderRequestTab();
    } catch(e) { Notify.error('Gagal: ' + e.message); }
  }

  // ============ AI Helpers ============
  function _updateHPPBadge(id, isHPPVal) {
    // isHPPVal: true/false/'ya'/'tidak'/undefined
    const isHPP = isHPPVal === true || isHPPVal === 'ya' ? true
                : isHPPVal === false || isHPPVal === 'tidak' ? false : null;
    const sel = document.getElementById('ivf-hpp-'+id);
    if (!sel) return;
    if (isHPP === true) {
      sel.style.color = 'var(--success)';
      sel.style.borderColor = 'rgba(34,197,94,.4)';
    } else if (isHPP === false) {
      sel.style.color = 'var(--text-3)';
      sel.style.borderColor = '';
    } else {
      sel.style.color = '';
      sel.style.borderColor = '';
    }
    // === LEARNING: simpan keputusan user ke AI training data ===
    if (isHPP !== null) {
      const row = _logs.find(r => r.id === id);
      if (row) {
        hppLearn(row.itemNama || '', row.kodeAktivitas || '', row.jenis || '', isHPP);
      }
    }
  }

  function _showHPPAIInfo() {
    const stats   = hppAIStats();
    const learned = _hppLearnedLoad();
    const topItems = Object.entries(learned.items)
      .sort((a,b) => new Date(b[1].updatedAt||0) - new Date(a[1].updatedAt||0))
      .slice(0, 8);

    const statsCards = [
      {l:'Item Dipelajari', v:stats.itemCount,  c:'var(--primary-h)'},
      {l:'Termasuk HPP',    v:stats.hppCount,   c:'var(--success)'},
      {l:'Non-HPP',         v:stats.nonHPP,     c:'var(--text-3)'},
    ].map(s =>
      '<div style="background:var(--surface2);border:1px solid var(--border);border-radius:var(--r-md);padding:10px 14px;text-align:center">'
      + '<div style="font-size:11px;color:var(--text-3);margin-bottom:3px">'+s.l+'</div>'
      + '<div style="font-size:20px;font-weight:700;color:'+s.c+';font-family:var(--font-mono)">'+s.v+'</div>'
      + '</div>'
    ).join('');

    const itemRows = topItems.map(([nama, d]) =>
      '<tr>'
      + '<td>'+nama+'</td>'
      + '<td style="text-align:center">'+(d.hpp ? '<span style="color:var(--success);font-weight:600">Ya</span>' : '<span style="color:var(--text-3)">Tidak</span>')+'</td>'
      + '<td class="text-muted text-small">'+(d.updatedAt ? new Date(d.updatedAt).toLocaleDateString('id-ID') : '-')+'</td>'
      + '</tr>'
    ).join('');

    const learnedSection = topItems.length
      ? '<div class="section-title" style="margin-top:var(--s4)">Item yang sudah dipelajari (terbaru)</div>'
        + '<div style="max-height:200px;overflow-y:auto"><table class="table" style="font-size:12px">'
        + '<thead><tr><th>Nama Item</th><th style="text-align:center">HPP</th><th>Dipelajari</th></tr></thead>'
        + '<tbody>'+itemRows+'</tbody></table></div>'
      : '<div style="text-align:center;padding:20px;color:var(--text-3)">AI belum punya data. Edit kolom HPP di Activity Line untuk melatih AI.</div>';

    const mid = Utils.uid();
    Modal.open({ id: mid,
      title: 'AI HPP — Learning Stats',
      size: 'modal-md',
      body: '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:var(--s3);margin-bottom:var(--s4)">'
        + statsCards + '</div>'
        + '<div style="font-size:12px;color:var(--text-3);margin-bottom:var(--s3)">AI belajar dari setiap perubahan HPP yang Anda buat. Keyword unik: <strong style="color:var(--primary-h)">'+stats.kwCount+'</strong></div>'
        + learnedSection,
      footer: '<button class="btn btn-ghost btn-sm" style="color:var(--danger)" onclick="InventoryModule.hppAIReset();Modal.close(\'' + mid + '\')" >Reset AI</button>'
        + '<button class="btn btn-ghost" onclick="Modal.close(\'' + mid + '\')" >Tutup</button>',
    });
  }

  function _aiSuggestHPP(id) {
    const jenisEl = document.getElementById('ivf-jenis-'+id);
    const kodeEl  = document.getElementById('ivf-kode-'+id);
    const hppEl   = document.getElementById('ivf-hpp-'+id);
    // Get item name from current row data
    const trEl    = document.getElementById('iv-row-'+id);
    const row     = _logs.find(r=>r.id===id);
    const itemNama = row?.itemNama || '';
    const jenis   = jenisEl?.value || '';
    const kode    = kodeEl?.value  || '';
    const suggested = _suggestHPP(kode, jenis, itemNama);
    if (hppEl && suggested !== null) {
      hppEl.value = suggested ? 'ya' : 'tidak';
      _updateHPPBadge(id, suggested);
      Notify.success('AI: HPP = '+(suggested?'Ya':'Tidak')+' (berdasarkan kode & jenis)');
    } else {
      Notify.warning('AI tidak dapat menentukan HPP. Pilih manual.');
    }
  }

  function _onKodeChange(id) {
    // When kode changes, re-suggest HPP
    const kodeEl = document.getElementById('ivf-kode-'+id);
    const jenisEl= document.getElementById('ivf-jenis-'+id);
    const hppEl  = document.getElementById('ivf-hpp-'+id);
    const row    = _logs.find(r=>r.id===id);
    if (!row) return;
    const kode   = kodeEl?.value  || '';
    const jenis  = jenisEl?.value || '';
    const suggested = _suggestHPP(kode, jenis, row.itemNama||'');
    if (suggested !== null && hppEl) {
      hppEl.value = suggested ? 'ya' : 'tidak';
      _updateHPPBadge(id, suggested);
    }
    // Also update kodeAktivitas auto-suggest for STOCK IN
    if (kode==='STOCK IN' || kode==='OPNAME') {
      const jenisSelEl = document.getElementById('ivf-jenis-'+id);
      if (jenisSelEl && kode==='STOCK IN') jenisSelEl.value = 'MASUK';
    }
  }

  function _onQtyChange(id, val) {
    // Saat qty berubah, recalc harga KELUAR via FIFO
    const jenisEl = document.getElementById('ivf-jenis-'+id);
    if (!jenisEl || jenisEl.value !== 'KELUAR') return;
    const row  = _logs.find(r=>r.id===id);
    if (!row || !row.itemId) return;
    const qty  = Utils.parseNum(val) || 0;
    if (qty <= 0) return;
    const hargaEl = document.getElementById('ivf-harga-'+id);
    if (hargaEl) {
      hargaEl.value = Utils.formatRupiah(_getFIFOAveragePrice(row.itemId, qty));
    }
  }

  function _onJenisChange(id) {
    // When jenis changes, re-calc harga via FIFO
    const jenisEl = document.getElementById('ivf-jenis-'+id);
    const jenis   = jenisEl?.value || 'MASUK';
    const row     = _logs.find(r=>r.id===id);
    if (!row || !row.itemId) return;
    const hargaEl  = document.getElementById('ivf-harga-'+id);
    const jumlahEl = document.getElementById('ivf-jumlah-'+id);
    const qty = Utils.parseNum(jumlahEl?.value)||1;
    if (hargaEl) {
      const itemRef = _items.find(i=>i.id===row.itemId);
      hargaEl.value = Utils.formatRupiah(jenis==='KELUAR'
        ? _getFIFOAveragePrice(row.itemId, qty)
        : (itemRef?._weightedAvgPrice || itemRef?.hargaSatuan || 0));
    }
    // Re-suggest HPP
    const kodeEl = document.getElementById('ivf-kode-'+id);
    const hppEl  = document.getElementById('ivf-hpp-'+id);
    const suggested = _suggestHPP(kodeEl?.value||'', jenis, row.itemNama||'');
    if (suggested !== null && hppEl) {
      hppEl.value = suggested ? 'ya' : 'tidak';
      _updateHPPBadge(id, suggested);
    }
  }

  
  function setSearch(val) {
    const inp = document.getElementById('inv-stok-search');
    const pos = inp ? inp.selectionStart : val.length;
    _search = (val||'').toLowerCase();
    _stokPage = 1;
    renderStok();
    requestAnimationFrame(()=>{
      const el = document.getElementById('inv-stok-search');
      if(el){ el.focus(); try{el.setSelectionRange(pos,pos);}catch(e){} }
    });
  }
  // Debounce search input — render hanya 200ms setelah stop typing.
  const _setSearchDebounced = Utils.debounce(v => setSearch(v), 200);

  /* ===================== TAB: LAPORAN BULANAN ===================== */
  function setLaporanBulan(bulan) {
    _laporanBulan = bulan;
    renderLaporanBulanan();
  }

  function renderLaporanBulanan() {
    const el = document.getElementById('inv-tab-laporan');
    if (!el) return;

    const BULAN = {1:'Jan',2:'Feb',3:'Mar',4:'Apr',5:'Mei',6:'Jun',7:'Jul',8:'Ags',9:'Sep',10:'Okt',11:'Nov',12:'Des'};
    const allMonths = [...new Set(_logs.filter(l=>l.tgl).map(l=>l.tgl.slice(0,7)))].sort();
    if (!allMonths.length) {
      el.innerHTML = UI.empty({iconKey:'list', title:'Belum ada data Activity Inventory', desc:'Input transaksi MASUK/KELUAR di tab Stok atau import via Settings → Data → Import Inventory'});
      return;
    }
    // Default month: BULAN INI (current month) bukan last-month-with-data.
    // User audit feedback: data terbaru lebih relevan dari historical.
    // Kalau bulan ini belum ada data, fallback ke bulan terakhir yg ada data.
    const thisMonth = new Date().toISOString().slice(0,7);
    const currMonth = (_laporanBulan && allMonths.includes(_laporanBulan))
      ? _laporanBulan
      : (allMonths.includes(thisMonth) ? thisMonth : allMonths[allMonths.length - 1]);
    const [yr, mo] = currMonth.split('-');
    const bulanLabel = (BULAN[parseInt(mo)]||mo) + ' ' + yr;

    const monthLogs  = _logs.filter(l => l.tgl && l.tgl.startsWith(currMonth));
    const opnameLogs = monthLogs.filter(l => l.kodeAktivitas && l.kodeAktivitas.toUpperCase() === 'STOCK OPNAME');
    const masukLogs  = monthLogs.filter(l => l.jenis === 'MASUK' && (!l.kodeAktivitas || l.kodeAktivitas.toUpperCase() !== 'STOCK OPNAME'));
    const returLogs  = monthLogs.filter(l => l.isRetur || (l.kodeAktivitas && (l.kodeAktivitas.toUpperCase().includes('RUSAK') || l.kodeAktivitas.toUpperCase().includes('RETUR'))));
    const keluarLogs = monthLogs.filter(l => l.jenis === 'KELUAR' && !returLogs.includes(l));

    // Hasil Stok Opname — dari _opnameLogs (tabel terpisah)
    const opnameMonth = [..._opnameLogs].filter(l => (l.tgl||'').startsWith(currMonth))
      .sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
    const opSelisihPlus  = opnameMonth.filter(l => ((l.jumlah||0) - (l.stokSistem||0)) > 0);
    const opSelisihMinus = opnameMonth.filter(l => ((l.jumlah||0) - (l.stokSistem||0)) < 0);
    const opSelisihZero  = opnameMonth.filter(l => ((l.jumlah||0) - (l.stokSistem||0)) === 0);
    const opTotalSelisihQty = opnameMonth.reduce((s,l) => s + ((l.jumlah||0) - (l.stokSistem||0)), 0);
    const opTotalSelisihVal = opnameMonth.reduce((s,l) => {
      const item = _items.find(i => String(i.id) === String(l.itemId)) || _items.find(i => i.nama === l.itemNama);
      const harga = item?._hargaTerbaru || item?.hargaSatuan || l.harga || 0;
      return s + ((l.jumlah||0) - (l.stokSistem||0)) * harga;
    }, 0);

    // Helper: hitung HPP per transaksi. l.hpp lama bisa jadi flag (true/1) bukan amount —
    // hanya gunakan l.hpp jika nilainya wajar (number > 100), selain itu hitung dari jumlah×harga.
    const _hppOf = l => {
      const v = (typeof l.hpp === 'number' && l.hpp > 100) ? l.hpp : (l.jumlah||0)*(l.harga||0);
      return v;
    };

    const totalMasukQty  = masukLogs.reduce((s,l)=>s+(l.jumlah||0),0);
    const totalMasukVal  = masukLogs.reduce((s,l)=>s+(l.jumlah||0)*(l.harga||0),0);
    const totalKeluarQty = keluarLogs.reduce((s,l)=>s+(l.jumlah||0),0);
    const totalKeluarHPP = keluarLogs.reduce((s,l)=>s+_hppOf(l),0);
    const totalReturQty  = returLogs.reduce((s,l)=>s+(l.jumlah||0),0);
    const totalReturVal  = returLogs.reduce((s,l)=>s+(l.jumlah||0)*(l.harga||0),0);

    // Top 10 items by HPP keluar
    const byItem = {};
    keluarLogs.forEach(l => {
      if (!l.itemNama) return;
      if (!byItem[l.itemNama]) byItem[l.itemNama] = { nama:l.itemNama, qty:0, hpp:0 };
      byItem[l.itemNama].qty += l.jumlah||0;
      byItem[l.itemNama].hpp += _hppOf(l);
    });
    const top10 = Object.values(byItem).sort((a,b)=>b.hpp-a.hpp).slice(0,10);

    const pendingApprovalCount = opnameMonth.filter(l => l.pendingChange).length;

    el.innerHTML = `
      <div style="padding-top:var(--s4)">
        <div style="display:flex;align-items:center;gap:var(--s3);margin-bottom:var(--s4);flex-wrap:wrap">
          <span style="font-size:13px;color:var(--text-3)">Bulan:</span>
          <select onchange="InventoryModule.setLaporanBulan(this.value)"
            style="padding:5px 10px;border:1px solid var(--border);border-radius:var(--r);background:var(--surface2);color:var(--text);font-size:13px">
            ${allMonths.map(m=>{const[y,m2]=m.split('-');return`<option value="${m}"${m===currMonth?' selected':''}>${(BULAN[parseInt(m2)]||m2)+' '+y}</option>`;}).join('')}
          </select>
          <span style="font-size:15px;font-weight:700;color:var(--heading)">Laporan Inventory — ${bulanLabel}</span>
        </div>

        ${pendingApprovalCount > 0 ? `
        <div style="background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.3);border-radius:10px;padding:12px 16px;margin-bottom:var(--s4);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:10px">
            <span style="font-size:22px;animation:pulse 2s ease-in-out infinite">⏳</span>
            <div>
              <div style="font-size:13px;font-weight:700;color:#f59e0b">${pendingApprovalCount} Stok Opname Menunggu Approval</div>
              <div style="font-size:11px;color:var(--text-3);margin-top:2px">Ada perubahan opname yg perlu di-review &amp; approve oleh admin sebelum tersimpan permanen.</div>
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${(typeof Auth!=='undefined' && Auth.can && Auth.can('inventory','edit')) ? `<button onclick="InventoryModule._bulkApproveOpname('${currMonth}')"
              style="background:#10b981;color:#fff;border:none;border-radius:8px;padding:8px 14px;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap"
              title="Setujui semua pending opname di bulan ini sekaligus">⚡ Approve Semua</button>` : ''}
            <button onclick="document.querySelector('[data-opname-section]')?.scrollIntoView({behavior:'smooth',block:'start'})"
              style="background:transparent;color:#f59e0b;border:1px solid #f59e0b;border-radius:8px;padding:8px 14px;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap">
              Lihat Pending ↓
            </button>
          </div>
        </div>` : ''}

        ${(()=>{
          // Total HPP bulan ini = HPP keluar + nilai retur (sesuai filter bulan)
          const totalHPPMonth = totalKeluarHPP + totalReturVal;
          // Nilai inventory: real-time jika bulan berjalan, snapshot akhir bulan jika periode lampau
          const today = new Date();
          const todayYM = today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0');
          const isCurrentMonth = currMonth >= todayYM;
          let totalInventoryValue = 0;
          let invSubtitle = '';
          if (isCurrentMonth) {
            totalInventoryValue = _items.reduce((s,it) => {
              const stok = it._stok || 0;
              const harga = it._weightedAvgPrice || it._hargaTerbaru || it.hargaSatuan || 0;
              return s + stok * harga;
            }, 0);
            invSubtitle = _items.length + ' item · real-time';
          } else {
            // Hitung stok di akhir bulan terpilih untuk setiap item
            const [yyy, mmm] = currMonth.split('-').map(Number);
            const cutoffDate = new Date(yyy, mmm, 0); // tanggal terakhir bulan
            const cutoff = cutoffDate.getFullYear() + '-' + String(cutoffDate.getMonth()+1).padStart(2,'0') + '-' + String(cutoffDate.getDate()).padStart(2,'0');
            totalInventoryValue = _items.reduce((s,it) => {
              // Anchor dari opname terakhir <= cutoff (jika ada)
              const opnames = _opnameLogs
                .filter(l => String(l.itemId) === String(it.id) && (l.tgl||'') <= cutoff)
                .sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
              let stok = 0;
              let anchorTgl = '';
              if (opnames.length) {
                stok = opnames[0].jumlah || 0;
                anchorTgl = opnames[0].tgl;
              }
              // Apply MASUK/KELUAR setelah anchor s.d. cutoff
              _logs.forEach(l => {
                if (String(l.itemId) !== String(it.id)) return;
                if ((l.tgl||'') > cutoff) return;
                if (anchorTgl && (l.tgl||'') <= anchorTgl) return; // skip same-day & before opname
                if (l.jenis === 'MASUK') stok += (l.jumlah||0);
                else if (l.jenis === 'KELUAR') stok -= (l.jumlah||0);
              });
              stok = Math.max(0, stok);
              // Harga: pakai latest MASUK price <= cutoff, fallback ke avg/current
              const masuks = _logs
                .filter(l => String(l.itemId) === String(it.id) && l.jenis === 'MASUK' && (l.tgl||'') <= cutoff && (l.harga||0) > 0)
                .sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
              const harga = (masuks[0]?.harga) || it._weightedAvgPrice || it._hargaTerbaru || it.hargaSatuan || 0;
              return s + stok * harga;
            }, 0);
            invSubtitle = `Akhir ${cutoffDate.getDate()}/${cutoffDate.getMonth()+1}/${cutoffDate.getFullYear()}`;
          }
          const cards = [
            {l:'Stock In (Masuk)',  v:Utils.formatRupiah(totalMasukVal), sub:_r2(totalMasukQty)+' unit',  c:'var(--success)'},
            {l:'Stock Out (Keluar)', v:Utils.formatRupiah(totalKeluarHPP), sub:_r2(totalKeluarQty)+' unit', c:'var(--danger)'},
            {l:'Rusak / Retur',     v:Utils.formatRupiah(totalReturVal), sub:_r2(totalReturQty)+' unit',  c:'var(--warning)'},
            {l:'Stock Opname',      v:opnameMonth.length+' item',        sub:opnameMonth.length?(opTotalSelisihQty>=0?'+':'')+_r2(opTotalSelisihQty)+' selisih':'belum ada', c:'var(--primary)'},
            {l:'Total HPP',         v:Utils.formatRupiah(totalHPPMonth), sub:'Periode '+bulanLabel, c:'#dc2626'},
            {l:'Nilai Inventory',   v:Utils.formatRupiah(totalInventoryValue), sub:invSubtitle, c:'#7c3aed'},
          ];
          return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:var(--s2);margin-bottom:var(--s4)">
            ${cards.map(c=>`
              <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-md);padding:10px 12px;min-width:0">
                <div style="font-size:10px;color:var(--text-3);margin-bottom:3px;text-transform:uppercase;letter-spacing:.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${c.l}</div>
                <div style="font-size:14px;font-weight:800;color:${c.c};font-family:var(--font-mono);line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${c.v}">${c.v}</div>
                <div style="font-size:10px;color:var(--text-3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${c.sub}">${c.sub}</div>
              </div>`).join('')}
          </div>`;
        })()}

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:var(--s5);align-items:start">

          <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);overflow:hidden;min-width:0">
            <div style="padding:12px 18px;border-bottom:1px solid var(--border);font-size:14px;font-weight:700;color:var(--heading)">
              Top 10 Produk — HPP Tertinggi
            </div>
            <div style="overflow-x:auto">
              <table class="table" style="font-size:12px;table-layout:fixed;width:100%">
                <colgroup>
                  <col style="width:32px">
                  <col>
                  <col style="width:80px">
                  <col style="width:115px">
                </colgroup>
                <thead><tr><th>#</th><th>Nama Produk</th><th class="num">Qty</th><th class="num">HPP</th></tr></thead>
                <tbody>
                  ${top10.length ? top10.map((it,i)=>`<tr>
                    <td class="text-muted">${i+1}</td>
                    <td style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${Utils.esc(it.nama)}">${Utils.esc(it.nama)}</td>
                    <td class="num" style="font-family:var(--font-mono);font-size:11px">${_r2(it.qty)}</td>
                    <td class="num" style="font-family:var(--font-mono);color:var(--danger);font-size:11px">${Utils.formatRupiah(it.hpp)}</td>
                  </tr>`).join('')
                  : '<tr><td colspan="4" style="text-align:center;padding:24px;color:var(--text-3)">Belum ada data keluar</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);overflow:hidden;min-width:0">
            <div style="padding:12px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center">
              <span style="font-size:14px;font-weight:700;color:var(--heading)">⚠️ Barang Rusak / Retur</span>
              <span style="font-size:11px;color:var(--text-3)">${returLogs.length} transaksi</span>
            </div>
            <div style="overflow-x:auto">
              <table class="table" style="font-size:12px;table-layout:fixed;width:100%">
                <colgroup>
                  <col style="width:78px">
                  <col>
                  <col style="width:60px">
                  <col style="width:90px">
                  <col style="width:70px">
                  <col style="width:70px">
                </colgroup>
                <thead><tr><th>Tanggal</th><th>Nama Produk</th><th class="num">Qty</th><th class="num">Nilai</th><th>Kode</th><th>PJ</th></tr></thead>
                <tbody>
                  ${returLogs.length ? returLogs.sort((a,b)=>(a.tgl||'').localeCompare(b.tgl||'')).map(l=>{
                    const tgl2=(l.tgl||'').slice(8,10)+'-'+(l.tgl||'').slice(5,7)+'-'+(l.tgl||'').slice(0,4);
                    return `<tr>
                      <td style="white-space:nowrap;color:var(--text-2);font-size:11px">${tgl2||'-'}</td>
                      <td style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${Utils.esc(l.itemNama||'-')}">${Utils.esc(l.itemNama||'-')}</td>
                      <td class="num" style="font-family:var(--font-mono);color:var(--warning);font-size:11px">${_r2(l.jumlah||0)}</td>
                      <td class="num" style="font-family:var(--font-mono);font-size:11px">${Utils.formatRupiah((l.jumlah||0)*(l.harga||0))}</td>
                      <td style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${Utils.esc(l.kodeAktivitas||'-')}"><span class="badge badge-warning" style="font-size:9px">${Utils.esc(l.kodeAktivitas||'-')}</span></td>
                      <td style="color:var(--text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px" title="${Utils.esc(l.penanggungJawab||'-')}">${Utils.esc(l.penanggungJawab||'-')}</td>
                    </tr>`;
                  }).join('') : '<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--text-3)">Tidak ada data rusak/retur</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

        </div>

        <!-- HASIL STOK OPNAME -->
        <div data-opname-section style="margin-top:var(--s5);background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);overflow:hidden;scroll-margin-top:80px">
          <div style="padding:12px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <div>
              <span style="font-size:14px;font-weight:700;color:var(--heading)">📋 Hasil Stok Opname — ${bulanLabel}</span>
              <span style="font-size:11px;color:var(--text-3);margin-left:6px">${opnameMonth.length} item di-opname</span>
              ${opnameMonth.filter(l=>l.pendingChange).length ? `<span style="font-size:11px;color:#f59e0b;margin-left:6px;font-weight:600">⏳ ${opnameMonth.filter(l=>l.pendingChange).length} menunggu approval</span>` : ''}
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              ${opnameMonth.length ? `
                <div style="display:flex;gap:12px;flex-wrap:wrap;margin-right:8px">
                  <span style="font-size:11px;color:var(--text-3)">Lebih: <strong style="color:#10b981">${opSelisihPlus.length}</strong></span>
                  <span style="font-size:11px;color:var(--text-3)">Kurang: <strong style="color:#ef4444">${opSelisihMinus.length}</strong></span>
                  <span style="font-size:11px;color:var(--text-3)">Cocok: <strong style="color:var(--text-2)">${opSelisihZero.length}</strong></span>
                  <span style="font-size:11px;color:var(--text-3)">Total nilai: <strong style="color:${opTotalSelisihVal>=0?'#10b981':'#ef4444'};font-family:var(--font-mono)">${opTotalSelisihVal>=0?'+':''}${Utils.formatRupiah(Math.abs(opTotalSelisihVal))}</strong></span>
                </div>
                <button class="btn btn-ghost btn-sm" onclick="InventoryModule.printOpnameReport('${currMonth}')" title="Cetak laporan opname">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><path d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2M6 14h12v8H6z"/></svg>
                  Print PDF
                </button>
                ${(()=>{const r=Auth.currentUser()?.role||'';return (r==='superadmin'||r==='admin')?`
                <button class="btn btn-ghost btn-sm" style="color:var(--danger);border-color:rgba(239,68,68,.3)" onclick="InventoryModule.resetOpnameMonth('${currMonth}')" title="Hapus seluruh hasil opname bulan ini">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6M9 6V4h6v2"/></svg>
                  Reset
                </button>`:''})()}` : ''}
            </div>
          </div>
          <div class="table-scroll" style="max-height:500px;overflow-y:auto">
            <table class="table" style="font-size:12px">
              <thead>
                <tr style="position:sticky;top:0;background:var(--surface2);z-index:1">
                  <th>Tanggal</th>
                  <th>Nama Barang</th>
                  <th>Kategori</th>
                  <th class="num" style="color:#6366f1">Stok Sistem</th>
                  <th class="num" style="color:#f59e0b">Jumlah Fisik</th>
                  <th class="num">Selisih Qty</th>
                  <th class="num">Selisih Nilai</th>
                  <th>Catatan</th>
                  ${Auth.can('inventory','edit') ? '<th style="width:90px">Aksi</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${opnameMonth.length ? opnameMonth.map(l => {
                  const sel = (l.jumlah||0) - (l.stokSistem||0);
                  const sc  = sel===0?'var(--text-2)':sel>0?'#10b981':'#ef4444';
                  const item = _items.find(i => String(i.id) === String(l.itemId)) || _items.find(i => i.nama === l.itemNama);
                  const harga = item?._hargaTerbaru || item?.hargaSatuan || l.harga || 0;
                  const selVal = sel * harga;
                  const sat = item?.satuan || '';
                  const tgl2 = (l.tgl||'').split('-').reverse().join('-');
                  const hasPending = !!l.pendingChange;
                  const userRole = Auth.currentUser()?.role || '';
                  const isAdmin = userRole === 'superadmin' || userRole === 'admin';
                  return `<tr style="${hasPending?'background:rgba(245,158,11,.06)':''}">
                    <td style="white-space:nowrap;color:var(--text-2)">${tgl2}</td>
                    <td class="font-semibold">${Utils.esc(l.itemNama||'-')}${hasPending?' <span style="font-size:9px;background:#f59e0b;color:#fff;padding:1px 6px;border-radius:3px;font-weight:700;margin-left:4px">⏳ PENDING</span>':''}</td>
                    <td><span class="badge badge-neutral" style="font-size:10px">${Utils.esc(item?.kategori||'-')}</span></td>
                    <td class="num" style="color:#6366f1;font-family:var(--font-mono)">${_r2(l.stokSistem||0)} ${sat}</td>
                    <td class="num" style="color:#f59e0b;font-family:var(--font-mono);font-weight:600">${_r2(l.jumlah||0)} ${sat}</td>
                    <td class="num font-semibold" style="color:${sc};font-family:var(--font-mono)">${sel>=0?'+':''}${_r2(sel)} ${sat}</td>
                    <td class="num" style="color:${sc};font-family:var(--font-mono)">${sel===0?'—':(sel>=0?'+':'')+Utils.formatRupiah(Math.abs(selVal))}</td>
                    <td class="text-muted text-small">${Utils.esc(l.catatan||'-')}</td>
                    ${Auth.can('inventory','edit') ? `<td>
                      <div style="display:flex;gap:4px">
                        ${hasPending && isAdmin ? `
                          <button class="btn btn-sm" style="background:#10b981;color:#fff;padding:3px 8px;font-size:10px" onclick="InventoryModule.approveOpnameChange('${l.id}')" title="Setujui perubahan">✓</button>
                          <button class="btn btn-sm" style="background:#ef4444;color:#fff;padding:3px 8px;font-size:10px" onclick="InventoryModule.rejectOpnameChange('${l.id}')" title="Tolak perubahan">✕</button>
                        ` : hasPending ? `
                          <span style="font-size:10px;color:var(--warning);font-weight:600">Menunggu admin</span>
                        ` : `
                          <button class="btn btn-sm btn-ghost" style="padding:3px 8px;font-size:10px" onclick="InventoryModule.editOpnameRow('${l.id}')" title="Edit hasil opname">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="11" height="11"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                          </button>
                          ${isAdmin ? `<button class="btn btn-sm btn-ghost" style="padding:3px 8px;font-size:10px;color:var(--danger)" onclick="InventoryModule.deleteOpnameLog('${l.id}')" title="Hapus hasil opname">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="11" height="11"><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6M9 6V4h6v2"/></svg>
                          </button>` : ''}
                        `}
                      </div>
                    </td>` : ''}
                  </tr>`;
                }).join('') : '<tr><td colspan="9" style="text-align:center;padding:32px;color:var(--text-3)">Belum ada stok opname pada bulan ini</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <!-- ANOMALI INVENTORY -->
        ${(() => {
          // Detect 3 anomaly types untuk bulan ini, reuse 2σ pattern from kas.js
          const findings = [];
          const monthLogsAll = monthLogs; // already computed above
          const keluarOnly = keluarLogs;   // KELUAR yang bukan retur

          // Helper: severity colors
          const sevColors = {high:'#dc2626', medium:'#f59e0b', low:'var(--text-3)'};
          const sevBg     = {high:'rgba(220,38,38,.06)', medium:'rgba(245,158,11,.06)', low:'rgba(148,163,184,.06)'};
          const sevBorder = {high:'rgba(220,38,38,.2)', medium:'rgba(245,158,11,.2)', low:'rgba(148,163,184,.2)'};
          const sevLabels = {high:'Tinggi', medium:'Sedang', low:'Info'};

          // 1. USAGE SPIKE — daily KELUAR qty per item > mean + 2σ vs item's own daily mean
          //    Group by itemId+date, lalu detect outlier per item
          const itemDaily = {}; // itemId → { name, dailyQty: { date: qty } }
          keluarOnly.forEach(l => {
            if (!l.itemId || !l.tgl) return;
            const key = String(l.itemId);
            if (!itemDaily[key]) itemDaily[key] = { name: l.itemNama || '-', satuan: l.satuan || '', dailyQty: {} };
            itemDaily[key].dailyQty[l.tgl] = (itemDaily[key].dailyQty[l.tgl] || 0) + (l.jumlah || 0);
          });
          Object.entries(itemDaily).forEach(([itemId, info]) => {
            const dates = Object.keys(info.dailyQty);
            if (dates.length < 5) return; // perlu min 5 data point
            const vals = dates.map(d => info.dailyQty[d]);
            const mean = vals.reduce((s,v) => s+v, 0) / vals.length;
            if (mean <= 0) return;
            const stddev = Math.sqrt(vals.reduce((s,v) => s+(v-mean)**2, 0) / vals.length);
            const threshold = mean + 2 * stddev;
            dates.forEach(d => {
              const q = info.dailyQty[d];
              if (q > threshold && q > mean * 1.5) {
                findings.push({
                  severity: 'high', icon: '📈',
                  title: `Lonjakan pemakaian: ${Utils.esc(info.name)}`,
                  desc: `Pada ${d.split('-').reverse().join('-')} keluar <strong>${_r2(q)} ${info.satuan}</strong> — biasanya rata-rata ${_r2(mean)} ${info.satuan}/hari (${((q/mean-1)*100).toFixed(0)}% di atas normal). Cek kemungkinan typo input atau pemakaian tidak biasa.`,
                  amount: q,
                });
              }
            });
          });

          // 2. NEGATIVE STOCK — item dengan stock current < 0 (data corruption / unrecorded MASUK)
          _items.forEach(it => {
            const stok = it._stok || 0;
            if (stok < 0) {
              findings.push({
                severity: 'high', icon: '⚠',
                title: `Stok minus: ${Utils.esc(it.nama)}`,
                desc: `Stok saat ini <strong>${_r2(stok)} ${it.satuan||''}</strong> — kemungkinan ada KELUAR tanpa MASUK terdokumentasi atau opname belum di-input. Lakukan stok opname untuk koreksi.`,
                amount: Math.abs(stok),
              });
            }
          });

          // 3. NO MOVEMENT — item dengan stok > 0 tapi tidak ada activity > 60 hari (mati stok)
          const today = new Date().toISOString().slice(0, 10);
          const cutoff60 = new Date(Date.now() - 60*86400000).toISOString().slice(0, 10);
          _items.forEach(it => {
            const stok = it._stok || 0;
            if (stok <= 0) return;
            const itemLogs = _logs.filter(l => String(l.itemId) === String(it.id) && (l.jenis === 'MASUK' || l.jenis === 'KELUAR'));
            if (!itemLogs.length) return;
            const lastDate = itemLogs.map(l => l.tgl||'').sort().pop();
            if (!lastDate || lastDate < cutoff60) {
              const days = lastDate ? Math.floor((new Date(today) - new Date(lastDate)) / 86400000) : 999;
              const harga = it._weightedAvgPrice || it._hargaTerbaru || it.hargaSatuan || 0;
              const tied = stok * harga;
              findings.push({
                severity: 'medium', icon: '🐢',
                title: `Mati stok: ${Utils.esc(it.nama)}`,
                desc: `Stok ${_r2(stok)} ${it.satuan||''} (Rp ${tied.toLocaleString('id-ID')}) — tidak ada aktivitas MASUK/KELUAR selama <strong>${days} hari</strong>. Pertimbangkan dijual cepat atau dihapus.`,
                amount: tied,
              });
            }
          });

          // Sort: high → medium → low, then by amount desc
          const sevOrder = {high:0, medium:1, low:2};
          findings.sort((a,b) => (sevOrder[a.severity]||9) - (sevOrder[b.severity]||9) || (b.amount||0) - (a.amount||0));

          // Show top 20 to avoid wall of text
          const top = findings.slice(0, 20);

          return `<div style="margin-top:var(--s5);background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);overflow:hidden">
            <div style="padding:12px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              <div>
                <span style="font-size:14px;font-weight:700;color:var(--heading)">🚨 Anomali & Peringatan Inventory</span>
                <span style="font-size:11px;color:var(--text-3);margin-left:6px">${findings.length} temuan</span>
              </div>
              ${findings.length > 20 ? `<span style="font-size:11px;color:var(--text-3)">Menampilkan 20 teratas</span>` : ''}
            </div>
            <div style="padding:var(--s4);max-height:480px;overflow-y:auto">
              ${top.length ? top.map(f => `
                <div style="margin-bottom:8px;padding:10px 14px;border-radius:8px;border:1px solid ${sevBorder[f.severity]};background:${sevBg[f.severity]}">
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
                    <span style="font-size:14px">${f.icon}</span>
                    <span style="font-size:12px;font-weight:700;color:var(--heading);flex:1">${f.title}</span>
                    <span style="font-size:9px;padding:2px 6px;border-radius:3px;font-weight:700;background:${sevBg[f.severity]};color:${sevColors[f.severity]};border:1px solid ${sevBorder[f.severity]}">${sevLabels[f.severity]}</span>
                  </div>
                  <div style="font-size:11px;color:var(--text-2);line-height:1.6;padding-left:22px">${f.desc}</div>
                </div>
              `).join('') : `<div style="padding:24px;text-align:center;color:var(--success);font-size:13px">✅ Tidak ada anomali terdeteksi pada periode ini.</div>`}
            </div>
          </div>`;
        })()}
      </div>
    `;
  }

  /* ===================== TAB: SUMMARY (3-BULAN) ===================== */
  function renderSummary() {
    const el = document.getElementById('inv-tab-summary');
    if (!el) return;

    const BULAN = {1:'Jan',2:'Feb',3:'Mar',4:'Apr',5:'Mei',6:'Jun',7:'Jul',8:'Ags',9:'Sep',10:'Okt',11:'Nov',12:'Des'};
    const _bl = m => { const [y,m2]=m.split('-'); return (BULAN[parseInt(m2)]||m2)+' '+y; };

    const allMonths = [...new Set(_logs.filter(l=>l.tgl).map(l=>l.tgl.slice(0,7)))].sort();
    if (!allMonths.length) {
      el.innerHTML = UI.empty({iconKey:'chart', title:'Belum ada data untuk dianalisa', desc:'Tambah transaksi MASUK/KELUAR di tab Stok untuk lihat analisa di sini'});
      return;
    }
    const last3 = allMonths.slice(-3);

    // Build stats per month
    const stats = last3.map(m => {
      const logs    = _logs.filter(l => l.tgl && l.tgl.startsWith(m));
      const retur   = logs.filter(l => l.isRetur || (l.kodeAktivitas && (l.kodeAktivitas.toUpperCase().includes('RUSAK')||l.kodeAktivitas.toUpperCase().includes('RETUR'))));
      const masuk   = logs.filter(l => l.jenis==='MASUK' && (!l.kodeAktivitas||l.kodeAktivitas.toUpperCase()!=='STOCK OPNAME'));
      const keluar  = logs.filter(l => l.jenis==='KELUAR' && !retur.includes(l));
      const masukVal   = masuk.reduce((s,l)=>s+(l.jumlah||0)*(l.harga||0),0);
      const keluarHPP  = keluar.reduce((s,l)=>s+(l.hpp||(l.jumlah||0)*(l.harga||0)),0);
      const returVal   = retur.reduce((s,l)=>s+(l.jumlah||0)*(l.harga||0),0);
      // HPP by kode
      const byKode = {};
      keluar.forEach(l => {
        const k = l.kodeAktivitas||'Lainnya';
        byKode[k] = (byKode[k]||0) + (l.hpp||(l.jumlah||0)*(l.harga||0));
      });
      return { m, label:_bl(m), masukCnt:masuk.length, keluarCnt:keluar.length, masukVal, keluarHPP, returVal, byKode };
    });

    // Top items across all 3 months (by HPP keluar)
    const itemMap = {};
    last3.forEach(m => {
      const logs = _logs.filter(l=>l.tgl&&l.tgl.startsWith(m)&&l.jenis==='KELUAR'&&!l.isRetur);
      logs.forEach(l => {
        if (!l.itemNama) return;
        if (!itemMap[l.itemNama]) itemMap[l.itemNama] = { nama:l.itemNama, months:{} };
        itemMap[l.itemNama].months[m] = (itemMap[l.itemNama].months[m]||0) + (l.hpp||(l.jumlah||0)*(l.harga||0));
      });
    });
    const topItems = Object.values(itemMap)
      .map(it => ({ ...it, total: Object.values(it.months).reduce((s,v)=>s+v,0) }))
      .sort((a,b)=>b.total-a.total).slice(0,15);

    const maxHPP = Math.max(...stats.map(s=>s.keluarHPP), 1);

    // Analysis text
    const analysis = (() => {
      if (stats.length < 2) return '<div style="color:var(--text-3)">Minimal 2 bulan data diperlukan.</div>';
      const prev = stats[stats.length-2], curr = stats[stats.length-1];
      const hppDiff = curr.keluarHPP - prev.keluarHPP;
      const hppPct  = prev.keluarHPP > 0 ? ((hppDiff/prev.keluarHPP)*100).toFixed(1) : 0;
      const buyDiff = curr.masukVal - prev.masukVal;
      const buyPct  = prev.masukVal > 0 ? ((buyDiff/prev.masukVal)*100).toFixed(1) : 0;
      const retDiff = curr.returVal - prev.returVal;
      return `
        <div style="padding:var(--s3);background:var(--surface2);border-radius:var(--r-md)">
          <div style="font-weight:600;margin-bottom:6px">HPP ${curr.label} vs ${prev.label}</div>
          <div style="font-size:18px;font-weight:700;font-family:var(--font-mono);color:${hppDiff>0?'var(--danger)':'var(--success)'}">
            ${hppDiff>0?'+':''}${Utils.formatRupiah(hppDiff)}
            <span style="font-size:13px">(${hppDiff>0?'+':''}${hppPct}%)</span>
          </div>
          <div style="font-size:11px;color:var(--text-3);margin-top:4px">${hppDiff>0?'HPP meningkat — perlu evaluasi efisiensi':'HPP menurun — efisiensi membaik'}</div>
        </div>
        <div style="padding:var(--s3);background:var(--surface2);border-radius:var(--r-md)">
          <div style="font-weight:600;margin-bottom:6px">Pembelian ${curr.label} vs ${prev.label}</div>
          <div style="font-size:18px;font-weight:700;font-family:var(--font-mono);color:${buyDiff>0?'var(--warning)':'var(--success)'}">
            ${buyDiff>0?'+':''}${Utils.formatRupiah(buyDiff)}
            <span style="font-size:13px">(${buyDiff>0?'+':''}${buyPct}%)</span>
          </div>
          <div style="font-size:11px;color:var(--text-3);margin-top:4px">${buyDiff>0?'Pembelian meningkat':'Pembelian lebih efisien'}</div>
        </div>
        ${retDiff!==0?`
        <div style="padding:var(--s3);background:var(--surface2);border-radius:var(--r-md)">
          <div style="font-weight:600;margin-bottom:6px">Rusak/Retur ${curr.label} vs ${prev.label}</div>
          <div style="font-size:18px;font-weight:700;font-family:var(--font-mono);color:${retDiff>0?'var(--danger)':'var(--success)'}">
            ${retDiff>0?'+':''}${Utils.formatRupiah(retDiff)}
          </div>
          <div style="font-size:11px;color:var(--text-3);margin-top:4px">${retDiff>0?'Kerugian meningkat':'Kerugian berkurang'}</div>
        </div>`:''}
        ${topItems.length?`
        <div style="padding:var(--s3);background:var(--surface2);border-radius:var(--r-md)">
          <div style="font-weight:600;margin-bottom:8px">Top 5 Produk HPP (${curr.label})</div>
          ${topItems.slice(0,5).map((it,i)=>`
            <div style="display:flex;justify-content:space-between;margin-bottom:4px;font-size:12px">
              <span>${i+1}. ${Utils.esc(it.nama)}</span>
              <span style="font-family:var(--font-mono);color:var(--danger)">${Utils.formatRupiah(it.months[curr.m]||0)}</span>
            </div>`).join('')}
        </div>`:''}
      `;
    })();

    el.innerHTML = `
      <div style="padding-top:var(--s4)">
        <div style="font-size:16px;font-weight:700;color:var(--heading);margin-bottom:var(--s5)">
          📈 Summary Inventory — Perbandingan ${last3.length} Bulan
        </div>

        <div style="display:grid;grid-template-columns:repeat(${last3.length},1fr);gap:var(--s4);margin-bottom:var(--s5)">
          ${stats.map(ms=>`
            <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);overflow:hidden">
              <div style="padding:14px 18px;border-bottom:1px solid var(--border);background:var(--surface2);text-align:center">
                <div style="font-size:15px;font-weight:700;color:var(--heading)">${ms.label}</div>
              </div>
              <div style="padding:var(--s4)">
                ${[
                  {l:'Nilai Stock In',    v:Utils.formatRupiah(ms.masukVal),  c:'var(--success)'},
                  {l:'HPP Stock Out',     v:Utils.formatRupiah(ms.keluarHPP), c:'var(--danger)'},
                  {l:'Nilai Rusak/Retur', v:Utils.formatRupiah(ms.returVal),  c:'var(--warning)'},
                  {l:'Transaksi Masuk',   v:ms.masukCnt+' baris',             c:'var(--text-2)'},
                  {l:'Transaksi Keluar',  v:ms.keluarCnt+' baris',            c:'var(--text-2)'},
                ].map(r=>`
                  <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)">
                    <span style="font-size:11px;color:var(--text-3)">${r.l}</span>
                    <span style="font-size:12px;font-weight:600;color:${r.c};font-family:var(--font-mono)">${r.v}</span>
                  </div>`).join('')}
                <div style="margin-top:var(--s3)">
                  <div style="font-size:10px;color:var(--text-3);margin-bottom:4px">HPP (relatif)</div>
                  <div style="background:var(--surface2);border-radius:4px;height:8px">
                    <div style="height:8px;width:${(ms.keluarHPP/maxHPP*100).toFixed(1)}%;background:var(--danger);border-radius:4px"></div>
                  </div>
                </div>
              </div>
            </div>`).join('')}
        </div>

        <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);overflow:hidden;margin-bottom:var(--s5)">
          <div style="padding:12px 18px;border-bottom:1px solid var(--border);font-size:14px;font-weight:700;color:var(--heading)">
            Top 15 Produk — HPP per Bulan
          </div>
          <div class="table-scroll">
            <table class="table" style="font-size:12px">
              <thead><tr>
                <th>#</th><th>Nama Produk</th>
                ${last3.map(m=>`<th class="num">${_bl(m)}</th>`).join('')}
                <th class="num" style="color:var(--danger)">Total HPP</th>
              </tr></thead>
              <tbody>
                ${topItems.length ? topItems.map((it,i)=>{
                  const nmSafe = String(it.nama||'').replace(/'/g,"\\'").replace(/"/g,'&quot;');
                  return `<tr style="cursor:pointer;transition:background .15s"
                    onclick="InventoryModule._openHPPItemDetail('${nmSafe}', ${JSON.stringify(last3).replace(/"/g,'&quot;')})"
                    onmouseover="this.style.background='var(--surface2)'"
                    onmouseout="this.style.background=''"
                    title="Klik untuk detail transaksi keluar item ini">
                  <td class="text-muted">${i+1}</td>
                  <td style="font-weight:500">${Utils.esc(it.nama)}</td>
                  ${last3.map(m=>`<td class="num" style="font-family:var(--font-mono);color:var(--text-2)">${it.months[m]?Utils.formatRupiah(it.months[m]):'-'}</td>`).join('')}
                  <td class="num" style="font-family:var(--font-mono);font-weight:700;color:var(--danger)">${Utils.formatRupiah(it.total)}</td>
                </tr>`;}).join('')
                : `<tr><td colspan="${3+last3.length}" style="text-align:center;padding:24px;color:var(--text-3)">Belum ada data keluar</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);padding:var(--s5)">
          <div style="font-size:14px;font-weight:700;color:var(--heading);margin-bottom:var(--s4)">💡 Analisa</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--s4);font-size:13px">
            ${analysis}
          </div>
        </div>
      </div>
    `;
  }

  // Modal: detail transaksi KELUAR untuk 1 item dalam 3 bulan terakhir.
  // Dipanggil dari klik row "Top 15 Produk HPP per Bulan" di tab Laporan.
  function _openHPPItemDetail(itemName, monthsCsv) {
    const months = Array.isArray(monthsCsv) ? monthsCsv : (() => {
      try { return JSON.parse(String(monthsCsv).replace(/&quot;/g,'"')); } catch { return []; }
    })();
    const monthSet = new Set(months);
    // FIX: Inventory log pakai field 'jenis' (bukan 'action'), 'jumlah' (bukan
    // 'qty'), 'itemNama' (bukan 'namaProduk'), 'tgl' (bukan 'tanggal'),
    // 'harga' (bukan 'hargaSatuan'), 'catatan' (bukan 'keterangan').
    // Resolve itemNama via itemId lookup → fallback ke itemNama field.
    const itemByName = {};
    (_items||[]).forEach(i => { itemByName[(i.nama||'').trim()] = i; });
    const targetItem = itemByName[itemName];
    const matches = (_logs||[]).filter(l => {
      if (!l || l.jenis !== 'KELUAR') return false;
      // Match by itemId kalau ada, fallback ke itemNama
      let nm = '';
      if (l.itemId && targetItem && String(l.itemId) === String(targetItem.id)) nm = itemName;
      if (!nm) nm = String(l.itemNama||'').trim();
      if (nm !== itemName) return false;
      const ym = (l.tgl||'').substring(0,7);
      return !months.length || monthSet.has(ym);
    });
    matches.sort((a,b) => (b.tgl||'').localeCompare(a.tgl||''));
    const total = matches.reduce((s,l) => s + ((l.jumlah||0) * (l.harga||l._hpp||0)), 0);
    const totalQty = matches.reduce((s,l) => s + (l.jumlah||0), 0);
    const fmtRp = Utils.formatRupiah;
    const fmtTgl = (t) => t ? t.split('-').reverse().join('-') : '-';
    const MONTHS = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    const _bl = ym => { if(!ym) return ''; const[y,m]=ym.split('-'); return (MONTHS[parseInt(m)]||m)+' '+y; };
    const periode = months.length ? months.map(_bl).join(' / ') : 'Semua';

    const body = matches.length === 0
      ? `<div style="text-align:center;padding:32px;color:var(--text-3)">Tidak ada transaksi keluar untuk item ini di periode tersebut</div>`
      : `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin-bottom:16px">
          <div style="background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:10px">
            <div style="font-size:9px;color:var(--text-3);letter-spacing:.04em;font-weight:700">TOTAL HPP</div>
            <div style="font-size:14px;font-weight:800;font-family:var(--font-mono);color:var(--danger)">${fmtRp(total)}</div>
            <div style="font-size:10px;color:var(--text-3)">${matches.length} transaksi</div>
          </div>
          <div style="background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:10px">
            <div style="font-size:9px;color:var(--text-3);letter-spacing:.04em;font-weight:700">TOTAL QTY</div>
            <div style="font-size:14px;font-weight:800;font-family:var(--font-mono);color:var(--text)">${totalQty.toLocaleString('id-ID',{maximumFractionDigits:2})}</div>
            <div style="font-size:10px;color:var(--text-3)">${(targetItem && targetItem.satuan) || 'unit'}</div>
          </div>
        </div>
        <div style="max-height:420px;overflow-y:auto;border:1px solid var(--border);border-radius:8px">
          <table style="width:100%;border-collapse:collapse;font-size:11px">
            <thead style="position:sticky;top:0;background:var(--surface2);z-index:1">
              <tr style="border-bottom:1px solid var(--border)">
                <th style="text-align:left;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">Tgl</th>
                <th style="text-align:left;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">Keterangan</th>
                <th style="text-align:right;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">Qty</th>
                <th style="text-align:right;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">Harga</th>
                <th style="text-align:right;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              ${matches.map((l,i) => {
                const qty = l.jumlah || 0;
                const harga = l.harga || l._hpp || 0;
                const sub = qty * harga;
                const sat = (targetItem && targetItem.satuan) || '';
                return `<tr style="border-bottom:.5px solid var(--border-light);background:${i%2?'var(--surface)':'transparent'}">
                  <td style="padding:7px 10px;font-family:var(--font-mono);font-size:10px;white-space:nowrap;color:var(--text-2)">${fmtTgl(l.tgl)}</td>
                  <td style="padding:7px 10px;color:var(--text);font-size:11px">${Utils.esc(l.catatan||'-')}</td>
                  <td style="padding:7px 10px;text-align:right;font-family:var(--font-mono);font-size:11px">${qty.toLocaleString('id-ID',{maximumFractionDigits:2})}${sat?' '+sat:''}</td>
                  <td style="padding:7px 10px;text-align:right;font-family:var(--font-mono);font-size:11px;color:var(--text-3)">${fmtRp(harga)}</td>
                  <td style="padding:7px 10px;text-align:right;font-family:var(--font-mono);font-weight:600;color:var(--danger)">${fmtRp(sub)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`;

    Modal.open({
      id: 'inv-hpp-detail',
      title: `📦 ${Utils.esc(itemName)} · ${periode}`,
      size: 'modal-lg',
      body,
      footer: `<button class="btn btn-ghost" onclick="Modal.close('inv-hpp-detail')">Tutup</button>`,
    });
  }

  // Force-save current edit to DB (pre-save to localStorage) without validation.
  // Called by app.js navigate() before page switch so in-progress data is not lost.
  function flushPendingEdit() {
    if (!_invEditId) return;
    const id = _invEditId;
    document.removeEventListener('click', _ivOutsideClick);
    _invEditId = null;
    _invCommit(id, true); // skipValidation = true
  }

  function _toggleBPSyncInfo(btn) {
    const existing = document.getElementById('inv-bpsync-info-pop');
    if (existing) { existing.remove(); if (existing._srcBtn === btn) return; }
    const rect = btn.getBoundingClientRect();
    const pop = document.createElement('div');
    pop.id = 'inv-bpsync-info-pop';
    pop._srcBtn = btn;
    pop.style.cssText = `position:fixed;z-index:9990;top:${rect.bottom+6}px;left:${Math.min(rect.left,window.innerWidth-280)}px;width:264px;background:var(--surface,#fff);border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:14px 16px;box-shadow:0 4px 20px rgba(0,0,0,.14);font-size:12px;line-height:1.6`;
    pop.innerHTML = `
      <div style="font-weight:700;color:var(--text,#111);font-size:13px;margin-bottom:10px">Panduan Sync Belanja Pasar</div>
      <div style="display:flex;flex-direction:column;gap:7px">
        <div style="padding:8px 10px;background:rgba(8,145,178,.06);border-radius:7px;border-left:3px solid #0891b2">
          <div style="font-weight:700;color:#0891b2;margin-bottom:2px">Klik Card</div>
          <div style="color:var(--text-2,#555)">Membuka pratinjau item dari Belanja Pasar yang sudah terkonfirmasi. Item yang dicentang akan dicatat sebagai MASUK di Activity Line (menambah stok inventory).</div>
        </div>
        <div style="padding:8px 10px;background:rgba(239,68,68,.05);border-radius:7px;border-left:3px solid #ef4444">
          <div style="font-weight:700;color:#ef4444;margin-bottom:2px">Belum</div>
          <div style="color:var(--text-2,#555)">Belanja pasar sudah terkonfirmasi, namun belum ada item yang disinkronisasi ke Activity Line.</div>
        </div>
        <div style="padding:8px 10px;background:rgba(245,158,11,.06);border-radius:7px;border-left:3px solid #f59e0b">
          <div style="font-weight:700;color:#d97706;margin-bottom:2px">Partial</div>
          <div style="color:var(--text-2,#555)">Sebagian item sudah tercatat sebagai MASUK. Mungkin ada item baru atau yang belum disinkronisasi.</div>
        </div>
        <div style="padding:8px 10px;background:rgba(8,145,178,.06);border-radius:7px;border-left:3px solid #0891b2">
          <div style="font-weight:700;color:#0891b2;margin-bottom:2px">Synced</div>
          <div style="color:var(--text-2,#555)">Semua item dari Belanja Pasar sudah tercatat sebagai MASUK di Activity Line. Stok inventory sudah diperbarui.</div>
        </div>
      </div>`;
    document.body.appendChild(pop);
    setTimeout(() => {
      const close = (e) => {
        if (!pop.contains(e.target) && e.target !== btn) { pop.remove(); document.removeEventListener('click', close); }
      };
      document.addEventListener('click', close);
    }, 0);
  }

  function _toggleSyncInfo(btn) {
    const existing = document.getElementById('inv-sync-info-pop');
    if (existing) { existing.remove(); if (existing._srcBtn === btn) return; }
    const rect = btn.getBoundingClientRect();
    const pop = document.createElement('div');
    pop.id = 'inv-sync-info-pop';
    pop._srcBtn = btn;
    pop.style.cssText = `position:fixed;z-index:9990;top:${rect.bottom+6}px;left:${Math.min(rect.left,window.innerWidth-280)}px;width:264px;background:var(--surface,#fff);border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:14px 16px;box-shadow:0 4px 20px rgba(0,0,0,.14);font-size:12px;line-height:1.6`;
    pop.innerHTML = `
      <div style="font-weight:700;color:var(--text,#111);font-size:13px;margin-bottom:10px">Panduan Sync Form Produksi</div>
      <div style="display:flex;flex-direction:column;gap:7px">
        <div style="padding:8px 10px;background:rgba(99,102,241,.06);border-radius:7px;border-left:3px solid #6366f1">
          <div style="font-weight:700;color:#6366f1;margin-bottom:2px">Klik Card</div>
          <div style="color:var(--text-2,#555)">Membuka pratinjau data Form Produksi yang akan disinkronisasi ke Activity Line (pencatatan pemakaian bahan di Inventory).</div>
        </div>
        <div style="padding:8px 10px;background:rgba(239,68,68,.05);border-radius:7px;border-left:3px solid #ef4444">
          <div style="font-weight:700;color:#ef4444;margin-bottom:2px">Belum</div>
          <div style="color:var(--text-2,#555)">Form produksi ini belum pernah disinkronisasi. Data pemakaian bahan belum tercatat di Activity Line.</div>
        </div>
        <div style="padding:8px 10px;background:rgba(245,158,11,.06);border-radius:7px;border-left:3px solid #f59e0b">
          <div style="font-weight:700;color:#d97706;margin-bottom:2px">Partial / Update</div>
          <div style="color:var(--text-2,#555)">Sebagian item sudah tersinkron, atau ada perubahan qty yang perlu diperbarui di Activity Line.</div>
        </div>
        <div style="padding:8px 10px;background:rgba(16,185,129,.06);border-radius:7px;border-left:3px solid #10b981">
          <div style="font-weight:700;color:#10b981;margin-bottom:2px">Synced</div>
          <div style="color:var(--text-2,#555)">Semua item dari Form Produksi sudah tercatat di Activity Line. Tidak ada tindakan lebih lanjut yang diperlukan.</div>
        </div>
      </div>`;
    document.body.appendChild(pop);
    setTimeout(() => {
      const close = (e) => {
        if (!pop.contains(e.target) && e.target !== btn) { pop.remove(); document.removeEventListener('click', close); }
      };
      document.addEventListener('click', close);
    }, 0);
  }

  return {
    init,
    switchTab,
    setKatFilter,
    setSearch,
    _setSearchDebounced,
    setLaporanBulan,
    openItemModal,
    _submitItem,
    deleteItem,
    openTransaksiModal,
    _onItemChange,
    _submitTransaksi,
    startLogEdit,
    commitLogEdit,
    commitAndAddLogRow,
    cancelLogEdit,
    _logRowKeyDown,
    unlockInvRow,
    addLogRow,
    deleteLogRow, _bulkToggle, _bulkToggleAll, _bulkDelete, _bulkClear,
    goInvLogPage,
    goStokPage,
    setStokPerPage,
    setInvLogPerPage,
    flushPendingEdit,
    _openHPPItemDetail,
    _bulkApproveOpname,
    renderOpnameTab,
    _opnameSort,
    _markOpnameMatch,
    _markAllRemainingMatch,
    _filterOpname,
    _onOpnameInput,
    _onOpnameKey,
    _adjOpnamePeriod,
    _setOpnamePeriod,
    _setOpnameTgl,
    _resetOpnameDraft,
    _submitOpnameBulk,
    _ivOnItemSelect,
    _updateHPPBadge,
    _aiSuggestHPP,
    _onKodeChange,
    _onJenisChange,
    _onQtyChange,
    deleteOpnameRow,
    editOpnameRow,
    _submitOpnameEdit,
    approveOpnameChange,
    rejectOpnameChange,
    deleteOpnameLog,
    resetOpnameMonth,
    printOpnameReport,
    exportOpnameCSV,
    hppLearn,
    hppAIStats,
    hppAIReset,
    _showHPPAIInfo,
    renderLaporanBulanan,
    _toggleSyncInfo, _toggleBPSyncInfo,
    renderSummary,
    renderRequestTab, submitRequest, _reqItemInput, _updateReqStatus, _deleteRequest, _acknowledgeRejection,
    setLogFilterNama, setLogFilterTgl, clearLogFilter, reArrangeInv,
    syncFormProduksi, _toggleSyncCheck, _confirmSync, _updateSyncTotals, _toggleSyncInfo,
    syncBelanjaPasar, _toggleBPSyncCheck, _confirmBPSync, deleteBPSync, _toggleBPSyncInfo,
    _alertSort, _setAlertMinUsage, _toggleAlertShowHidden, _toggleRestockHide,
    get _invEditId() { return _invEditId; },
  };

})();

window.InventoryModule = InventoryModule;
