/* ============================================
   @updated: 2026-03-19T05:29:27.116Z
   BECCA V2.0 — Account Payable Module
============================================ */
const APModule = (() => {
  let _ap = [];
  let _lastEditMap = {}; // {rowId: {by, at, ts, type}} — for "Terakhir diedit" tooltip
  let _suppliers = [];
  let _apPage = 1;
  let _apPerPage = parseInt(localStorage.getItem('becca_ap_perPage')||'50');

  async function init() {
    const page = document.getElementById('page-ap');
    // Pull-to-refresh mobile (auto-no-op desktop)
    if (Utils.pullToRefresh && !page._ptrAttached) {
      page._ptrAttached = true;
      Utils.pullToRefresh(page, async () => {
        try { _ap = await DB.getAP(); _ap.sort((a,b)=>((b.tgl_transaksi||b.tgl||'')).localeCompare((a.tgl_transaksi||a.tgl||''))); } catch {}
        if (_activeTab === 'list') applyFilter();
      });
    }
    // Inject hover CSS
    if (!document.getElementById('ap-hover-style')) {
      const st = document.createElement('style');
      st.id = 'ap-hover-style';
      st.textContent = '#ap-main-table tbody tr:hover{filter:brightness(1.08);cursor:pointer}';
      document.head.appendChild(st);
    }
    page.innerHTML = `
      <div class="page-header">
        <div class="page-header-left">
          <h2>Account Payable</h2>
          <p>Transaksi hutang dan tagihan vendor/supplier</p>
        </div>
        <div class="page-header-right" id="ap-header-actions"></div>
      </div>
      <div class="tabs">
        <button class="tab-btn active" id="ap-tab-btn-list"     onclick="APModule.switchTab('list')">${Icons.use('clipboard',{size:12})} Transaksi AP</button>
        <button class="tab-btn"        id="ap-tab-btn-payment"  onclick="APModule.switchTab('payment')">${Icons.use('credit-card',{size:12})} Vendor AP Payment</button>
        <button class="tab-btn"        id="ap-tab-btn-summary"  onclick="APModule.switchTab('summary')">${Icons.use('bar-chart',{size:12})} Summary</button>
        <button class="tab-btn"        id="ap-tab-btn-supplier" onclick="APModule.switchTab('supplier')">${Icons.use('briefcase',{size:12})} Supplier</button>
      </div>
      <div id="ap-tab-list"></div>
      <div id="ap-tab-payment" class="hidden"></div>
      <div id="ap-tab-summary" class="hidden"></div>
      <div id="ap-tab-supplier" class="hidden"></div>
    `;
    Promise.all([DB.getAP().catch(()=>[]), DB.getSuppliers().catch(()=>[])]).then(([ap, sup]) => {
      _ap        = ap;
      _ap.sort((a,b)=>((b.tgl_transaksi||b.tgl||'')).localeCompare((a.tgl_transaksi||a.tgl||'')));
      _suppliers = sup;
      switchTab('list');
      // Load last-edit map untuk tooltip "Terakhir diedit"
      DB.getLastEditMap?.(['edit_ap','add_ap','delete_ap']).then(m => {
        _lastEditMap = m || {};
        if (_activeTab === 'list') applyFilter();
      }).catch(()=>{});
    });
  }

  let _activeTab  = 'list';
  let _apEditId   = null;
  let _apLocked   = new Set();
  const _AP_LOCK_KEY = 'becca_ap_locked_ids';
  let _vapChecked = new Set();

  function switchTab(tab) {
    _activeTab = tab;
    ['list','payment','summary','supplier'].forEach(t => {
      const el  = document.getElementById('ap-tab-'+t);
      const btn = document.getElementById('ap-tab-btn-'+t);
      if (el)  el.classList.toggle('hidden', t !== tab);
      if (btn) btn.classList.toggle('active', t === tab);
    });
    const hdr = document.getElementById('ap-header-actions');
    if (hdr) {
      if (tab === 'list' && Auth.can('ap','edit')) {
        hdr.innerHTML = '<button class="btn btn-primary" onclick="APModule.openModal()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15"><path d="M12 5v14M5 12h14"/></svg> Tambah AP</button>';
      } else if (tab === 'supplier' && Auth.can('ap','edit')) {
        hdr.innerHTML = '<button class="btn btn-primary" onclick="APModule.openAddSupplierModal()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15"><path d="M12 5v14M5 12h14"/></svg> Tambah Supplier</button>';
      } else if (tab === 'payment') {
        hdr.innerHTML = '';
      } else if (tab === 'summary') {
        hdr.innerHTML = '';
      } else {
        hdr.innerHTML = '';
      }
    }
    if (tab === 'list')     { UndoRedo.setActive('ap'); render(); }
    if (tab === 'payment')  renderVAP();
    if (tab === 'summary')  renderSummaryAP();
    if (tab === 'supplier') renderSuppliers();
  }


  // Normalize status: kosong/undefined/null → 'LUNAS' (data lama tanpa status = sudah lunas)
  function _st(r) { const s = r.status; return (s && s !== 'undefined' && s !== 'null') ? s.toUpperCase() : 'LUNAS'; }
  function _isLunas(r) { return _st(r) === 'LUNAS'; }

  function render() {
    const canEdit = Auth.can('ap','edit');
    const today   = new Date().toISOString().split('T')[0];
    const BL      = {1:'Jan',2:'Feb',3:'Mar',4:'Apr',5:'Mei',6:'Jun',7:'Jul',8:'Ags',9:'Sep',10:'Okt',11:'Nov',12:'Des'};
    const sorted  = [..._ap].sort((a,b)=>(b.tgl||'').localeCompare(a.tgl||''));

    const totalHutang  = _ap.filter(r=>!_isLunas(r)).reduce((s,r)=>s+(r.total||0)-(r.terbayar||0),0);
    const totalLunas   = _ap.filter(r=>_isLunas(r)).reduce((s,r)=>s+(r.total||0),0);
    const totalTagihan = _ap.reduce((s,r)=>s+(r.total||0),0);

    // Month options
    const months = [...new Set(sorted.map(r=>r.tgl?.substring(0,7)).filter(Boolean))].sort().reverse();
    const monthOpts = months.map(m=>{
      const [y,mo]=m.split('-');
      return '<option value="'+m+'">'+BL[parseInt(mo)]+' '+y+'</option>';
    }).join('');

    // Supplier options
    const supOpts = [...new Set(sorted.map(r=>r.supplier).filter(Boolean))].sort()
      .map(s=>'<option value="'+s+'">'+s+'</option>').join('');

    // Color per supplier
    const COLORS = [
      {bg:'rgba(99,102,241,.07)',bar:'#6366f1'},
      {bg:'rgba(16,185,129,.07)',bar:'#10b981'},
      {bg:'rgba(245,158,11,.07)',bar:'#f59e0b'},
      {bg:'rgba(236,72,153,.07)',bar:'#ec4899'},
      {bg:'rgba(59,130,246,.07)',bar:'#3b82f6'},
      {bg:'rgba(239,68,68,.07)', bar:'#ef4444'},
    ];
    const supList = [...new Set(sorted.map(r=>r.supplier).filter(Boolean))].sort();
    const supColor = {};
    supList.forEach((s,i)=>{ supColor[s]=COLORS[i%COLORS.length]; });

    const el = document.getElementById('ap-tab-list');
    el.innerHTML = `
      <!-- STATS CARDS -->
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:var(--s3);margin-bottom:var(--s5)">
        ${[
          {l:'Sisa Hutang',    v:Utils.formatRupiah(totalHutang,true),  c:'#ef4444', ic:'⚠️', sub:_ap.filter(r=>!_isLunas(r)).length+' tagihan belum lunas', click:true},
          {l:'Sudah Dibayar',  v:Utils.formatRupiah(totalLunas,true),   c:'#10b981', ic:'✅', sub:_ap.filter(r=>_isLunas(r)).length+' transaksi lunas'},
          {l:'Total AP',       v:Utils.formatRupiah(totalTagihan,true),  c:'#6366f1', ic:'📋', sub:sorted.length+' total transaksi'},
          {l:'Supplier Aktif', v:_suppliers.length+' supplier',          c:'#f59e0b', ic:'🏭', sub:supList.length+' supplier punya tagihan'},
        ].map(s=>`
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px 20px;position:relative;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.08)${s.click?';cursor:pointer':''}"${s.click?' onclick="APModule.filterBelum()"':''}>
            <div style="position:absolute;top:0;left:0;width:4px;height:100%;background:${s.c};border-radius:4px 0 0 4px"></div>
            <div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--text-3);margin-bottom:6px">${s.l}</div>
            <div style="font-size:20px;font-weight:800;color:${s.c};font-family:var(--font-mono);letter-spacing:-.02em">${s.v}</div>
            <div style="font-size:10px;color:var(--text-3);margin-top:4px">${s.sub}</div>
          </div>`).join('')}
      </div>

      <!-- FILTER BAR -->
      <div style="display:flex;gap:8px;align-items:center;background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:8px 12px;margin-bottom:var(--s4);flex-wrap:wrap">
        <div style="position:relative;flex:1;min-width:180px;max-width:280px">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13" style="position:absolute;left:9px;top:50%;transform:translateY(-50%);color:var(--text-3)"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
          <input type="text" id="ap-fil-search" class="form-control" placeholder="Cari vendor / item / no... (tekan Enter)"
            enterkeyhint="search"
            style="width:100%;height:28px;padding:0 8px 0 28px;font-size:11px;border:1px solid var(--border);border-radius:7px;background:var(--surface2);color:var(--text);outline:none;box-sizing:border-box"
            onkeydown="if(event.key==='Enter'){event.preventDefault();APModule.applyFilter();}">
        </div>
        <input type="date" id="ap-fil-from" class="form-control" style="width:128px;height:28px;font-size:11px" title="Dari" onchange="APModule.applyFilter()">
        <span style="font-size:11px;color:var(--text-3)">—</span>
        <input type="date" id="ap-fil-to" class="form-control" style="width:128px;height:28px;font-size:11px" title="Sampai" onchange="APModule.applyFilter()">
        <select id="ap-fil-bulan" class="form-control" style="width:110px;height:28px;font-size:11px" onchange="APModule.applyFilter()">
          <option value="">Semua Bulan</option>${monthOpts}
        </select>
        <select id="ap-fil-sup" class="form-control" style="width:150px;height:28px;font-size:11px" onchange="APModule.applyFilter()">
          <option value="">Semua Supplier</option>${supOpts}
        </select>
        <select id="ap-fil-status" class="form-control" style="width:110px;height:28px;font-size:11px" onchange="APModule.applyFilter()">
          <option value="">Semua Status</option>
          <option value="LUNAS">✅ Lunas</option>
          <option value="BELUM">⏳ Belum Bayar</option>
        </select>
        <button onclick="APModule.resetFilter()" class="filter-reset-btn" id="ap-reset-btn">↺</button>
        <button title="Lihat aktivitas terbaru" onclick="Utils.openActivityDrawer('ap')" style="height:30px;padding:0 12px;border-radius:var(--r-sm);border:1px solid var(--border2);background:transparent;cursor:pointer;display:inline-flex;align-items:center;gap:5px;color:var(--text-2);font-size:11px;font-weight:500;white-space:nowrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>Aktivitas
        </button>
        <button onclick="APModule.reArrangeAP()" title="Urutkan" style="padding:7px 12px;border:1px solid var(--border);border-radius:8px;background:var(--surface2);color:var(--text-3);font-size:12px;cursor:pointer;display:flex;align-items:center;gap:4px;white-space:nowrap"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><path d="M3 6h18M3 12h12M3 18h6"/></svg>Re-arrange</button>
        <button onclick="UndoRedo.undo('ap')" title="Undo (Ctrl+Z)" style="height:30px;width:30px;min-width:30px;border-radius:var(--r-sm);border:1px solid var(--border2);background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text-2);font-size:13px">↩</button>
        <button onclick="UndoRedo.redo('ap')" title="Redo (Ctrl+Shift+Z)" style="height:30px;width:30px;min-width:30px;border-radius:var(--r-sm);border:1px solid var(--border2);background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text-2);font-size:13px">↪</button>
        <span id="ap-count-label" style="margin-left:auto;font-size:11px;color:var(--text-3);white-space:nowrap"></span>
      </div>
      </div>

      <!-- TABLE -->
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:12px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.08)">
        <div style="overflow-x:auto;-webkit-overflow-scrolling:touch;overscroll-behavior-x:contain">
          <table style="width:100%;border-collapse:collapse;min-width:960px" id="ap-main-table" data-grid-select>
            <thead>
              <tr style="background:var(--surface2);border-bottom:2px solid var(--border)">
                <th style="padding:10px 12px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);width:36px">#</th>
                <th style="padding:10px 12px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);white-space:nowrap;width:88px">Tanggal</th>
                <th style="padding:10px 12px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);min-width:130px">Supplier</th>
                <th style="padding:10px 12px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);min-width:200px">Item Description</th>
                <th style="padding:10px 12px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);width:70px">Qty</th>
                <th style="padding:10px 12px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);width:70px">Satuan</th>
                <th style="padding:10px 12px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);width:100px">Harga/Item</th>
                <th style="padding:10px 12px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);width:100px">Total</th>
                <th style="padding:10px 12px;text-align:right;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);width:100px">Tgl Bayar</th>
                <th style="padding:10px 12px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);width:72px">Status</th>
                <th style="padding:10px 12px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3);width:96px">Kode VAP</th>
                ${canEdit?'<th style="padding:10px 12px;width:56px"></th>':''}
              </tr>
            </thead>
            <tbody id="ap-tbody">${Utils.skeletonRows ? Utils.skeletonRows(12, 6) : '<tr><td colspan="12" style="text-align:center;padding:48px;color:var(--text-3)">Memuat data...</td></tr>'}</tbody>
          </table>
        </div>
        <!-- Footer total -->
        <div id="ap-footer-total" style="border-top:2px solid var(--border);background:var(--surface2);padding:10px 16px;display:flex;gap:var(--s5);justify-content:flex-end;font-size:12px;font-family:var(--font-mono)"></div>
      </div>
    `;

    // Restore filter state from URL (refresh / shared link), then apply
    setTimeout(() => {
      if (Utils.urlState) {
        const r = Utils.urlState.read('ap', ['from','to','bulan','sup','status','search','page']);
        if (r.from)   { const e=document.getElementById('ap-fil-from');   if(e) e.value = r.from;   }
        if (r.to)     { const e=document.getElementById('ap-fil-to');     if(e) e.value = r.to;     }
        if (r.bulan)  { const e=document.getElementById('ap-fil-bulan');  if(e) e.value = r.bulan;  }
        if (r.sup)    { const e=document.getElementById('ap-fil-sup');    if(e) e.value = r.sup;    }
        if (r.status) { const e=document.getElementById('ap-fil-status'); if(e) e.value = r.status; }
        if (r.search) { const e=document.getElementById('ap-fil-search'); if(e) e.value = r.search; }
        if (r.page)   { const p=parseInt(r.page); if (p>0) _apPage = p; }
      }
      APModule.applyFilter();
    }, 10);
  }


  function filterBelum() {
    const el = document.getElementById('ap-fil-status');
    if (el) { el.value = 'BELUM'; applyFilter(); }
    const tb = document.getElementById('ap-main-table');
    if (tb) tb.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function applyFilter() {
    const from   = document.getElementById('ap-fil-from')?.value  || '';
    const to     = document.getElementById('ap-fil-to')?.value    || '';
    const bulan  = document.getElementById('ap-fil-bulan')?.value || '';
    const sup    = document.getElementById('ap-fil-sup')?.value   || '';
    const status = document.getElementById('ap-fil-status')?.value|| '';
    const search = (document.getElementById('ap-fil-search')?.value || '').trim().toLowerCase();

    Utils.urlState?.write('ap', { from, to, bulan, sup, status, search, page: _apPage>1?_apPage:'' });

    let data = [..._ap];

    if (from)   data = data.filter(r => (r.tgl_transaksi||r.tgl||'') >= from);
    if (to)     data = data.filter(r => (r.tgl_transaksi||r.tgl||'') <= to);
    if (bulan)  data = data.filter(r => (r.tgl_transaksi||r.tgl||'').substring(0,7) === bulan);
    if (sup)    data = data.filter(r => r.supplier_id === sup || (r.vendor||'').toLowerCase().includes(sup.toLowerCase()));
    if (status) data = data.filter(r => r.status === status);
    if (search) {
      // Search across multiple fields: vendor, supplier, keterangan, item, no transaksi, jatuhTempo
      data = data.filter(r => {
        const hay = [
          r.vendor, r.supplier_nama, r.supplier, r.keterangan, r.item, r.ket,
          r.no_transaksi, r.id, r.tgl_transaksi, r.tgl, r.jatuhTempo, r.penerima
        ].map(v => String(v||'').toLowerCase()).join(' | ');
        return hay.includes(search);
      });
    }

    const total = data.length;
    const totalPg = Math.max(1, Math.ceil(total / _apPerPage));
    if (_apPage > totalPg) _apPage = totalPg;
    const paged = data.slice((_apPage-1)*_apPerPage, _apPage*_apPerPage);

    const countEl = document.getElementById('ap-count');
    if (countEl) countEl.textContent = total + ' transaksi';
    const apReset = document.getElementById('ap-reset-btn');
    if (apReset) { if (from||to||bulan||sup||status||search) apReset.classList.add('active'); else apReset.classList.remove('active'); }

    // Pagination bar
    let pgEl = document.getElementById('ap-pagination');
    if (!pgEl) {
      pgEl = document.createElement('div'); pgEl.id = 'ap-pagination';
      const tbl = document.getElementById('ap-main-table');
      if (tbl) tbl.parentNode.insertBefore(pgEl, tbl.nextSibling);
    }
    pgEl.innerHTML = UI.pagination({ page: _apPage, totalPages: totalPg, total: total, perPage: _apPerPage, onPage: 'APModule.goApPage', onPerPage: 'APModule.setApPerPage', label: 'tagihan' });

    const tbody = document.getElementById('ap-tbody');
    if (!tbody) return;

    if (!data.length) {
      tbody.innerHTML = '<tr><td colspan="13">' + UI.empty({iconKey:'money', title:'Tidak ada tagihan yang cocok', desc:'Coba reset filter (tombol ↺) atau ganti rentang tanggal. Tambah AP baru via tombol "+ Tambah AP" di pojok kanan atas.'}) + '</td></tr>';
      _updateSummaryCards(data);
      return;
    }

    const canEdit = Auth.can('ap','edit');
    const tdL = 'padding:8px 16px;font-size:11px;color:var(--text-2)';
    const tdR = 'padding:8px 16px;font-size:11px;color:var(--text-3);text-align:right;font-family:var(--font-mono)';
    const tdC = 'padding:8px 16px;font-size:11px;text-align:center';

    const fmtDate = (d) => {
      if (!d) return '-';
      const p = String(d).substring(0,10).split('-');
      return p.length === 3 ? p[2]+'/'+p[1]+'/'+p[0] : d;
    };

    tbody.innerHTML = paged.map((r, i) => {
      const sisa = _isLunas(r) ? 0 : (r.total||0)-(r.jumlah_bayar||r.terbayar||0);
      const st = _st(r);
      const badgeC = st==='LUNAS' ? '#10b981' : '#ef4444';
      const badge  = '<span style="background:'+badgeC+'15;color:'+badgeC+';padding:2px 8px;border-radius:10px;font-size:10px;font-weight:600">'+st+'</span>';
      const acts = canEdit
  ? '<td style="padding:8px 16px;text-align:center"><div style="display:flex;gap:4px;justify-content:center">'
          +'<button onclick="APModule.apStartEdit(this.dataset.id)" data-id="'+r.id+'" style="padding:3px 6px;border-radius:4px;border:1px solid var(--border);background:var(--surface2);cursor:pointer;font-size:10px" title="Edit">'+Icons.use('edit',{size:11})+'</button>'
          +'<button onclick="APModule._deleteAP(this.dataset.id)" data-id="'+r.id+'" style="padding:3px 6px;border-radius:4px;border:1px solid var(--border);background:var(--surface2);cursor:pointer;font-size:10px" title="Hapus">'+Icons.use('trash',{size:11})+'</button>'
    +'</div></td>'
  : '<td></td>';

      const _le = _lastEditMap[r.id];
      const _leTip = _le ? ' title="Terakhir diedit: '+Utils.esc(_le.by)+' · '+Utils.timeAgo(_le.at)+'"' : '';
      return '<tr id="ap-row-'+r.id+'"'+_leTip+' style="border-bottom:.5px solid var(--border);'+(st==='LUNAS'?'background:rgba(16,185,129,.06)':'')+'">'
        +'<td style="'+tdR+';width:36px">'+( i+1)+'</td>'
        +'<td style="'+tdL+';white-space:nowrap">'+fmtDate(r.tgl_transaksi||r.tgl)+'</td>'
        +'<td style="'+tdL+'">'+Utils.esc(r.vendor||r.supplier||r.supplier_nama||'-')+'</td>'
        +'<td style="'+tdL+'">'+Utils.esc(r.item||r.keterangan||'-')+'</td>'
        +'<td style="'+tdR+'">'+(r.qty ? Number(r.qty).toLocaleString('id-ID') : '-')+'</td>'
        +'<td style="'+tdL+'">'+Utils.esc(r.satuan||'-')+'</td>'
        +'<td style="'+tdR+'">'+((r.hargaSatuan||r.harga_satuan) ? Utils.formatRupiah(r.hargaSatuan||r.harga_satuan) : '-')+'</td>'
        +'<td style="'+tdR+';font-weight:600">'+Utils.formatRupiah(r.total)+'</td>'
        +(canEdit
          ? '<td style="'+tdL+';padding:4px 16px"><input type="date" value="'+(r.tglBayar||r.tgl_bayar||'')+'" data-ap-tgl="'+r.id+'" style="border:none;background:transparent;font-size:11px;color:var(--text-2);font-family:inherit;cursor:pointer;width:110px" onchange="APModule._apQuickSave(\''+r.id+'\',\'tglBayar\',this.value)" title="Klik untuk pilih tanggal bayar"></td>'
          : '<td style="'+tdL+';white-space:nowrap">'+(r.tglBayar||r.tgl_bayar||'-')+'</td>')
        +(canEdit
          ? '<td style="'+tdC+'"><select data-ap-st="'+r.id+'" style="border:none;background:'+badgeC+'15;color:'+badgeC+';padding:2px 8px;border-radius:10px;font-size:10px;font-weight:600;cursor:pointer;outline:none" onchange="APModule._apQuickSave(\''+r.id+'\',\'status\',this.value,this)"><option value="BELUM"'+(st==='BELUM'?' selected':'')+'>BELUM</option><option value="LUNAS"'+(st==='LUNAS'?' selected':'')+'>LUNAS</option></select></td>'
          : '<td style="'+tdC+'">'+badge+'</td>')
        +'<td style="'+tdC+'">'+(r.kodeAP?'<span style="font-size:9px;font-weight:700;color:#10b981;background:rgba(16,185,129,.1);padding:2px 6px;border-radius:6px;white-space:nowrap">'+Utils.esc(r.kodeAP)+'</span>':'-')+'</td>'
        +acts
        +'</tr>';
    }).join('');

    _updateSummaryCards(data);
    // Wire GridSelect
    if (window.GridSelect) {
      GridSelect.onFill('ap-main-table', _onGridFill);
      GridSelect.onPaste('ap-main-table', _onGridPaste);
    }
  }

  const _AP_COL_MAP = ['','tgl','supplier','keterangan','qty','satuan','hargaSatuan','total','tglBayar','status'];

  async function _onGridFill(tblId, colIdx, srcRow, targetRows, val) {
    const tbody = document.querySelector('#ap-main-table tbody');
    if (!tbody) return;
    const key = _AP_COL_MAP[colIdx]; if (!key) return;
    const isNum = key==='qty'||key==='hargaSatuan'||key==='total';
    const parsed = isNum ? Utils.parseNum(val) : val;
    let skipped = 0;
    const saves = [];
    targetRows.forEach(ri => {
      const tr = tbody.children[ri]; if (!tr) return;
      const id = tr.id.replace('ap-row-','');
      const row = _ap.find(r=>r.id===id); if (!row) return;
      if (key === 'status' && parsed === 'LUNAS' && !(row.tglBayar || row.tgl_bayar)) { skipped++; return; }
      const prev = {...row};
      row[key] = parsed;
      if (key === 'tglBayar') row.tgl_bayar = parsed;
      if (key==='qty'||key==='hargaSatuan') row.total=(row.qty||0)*(row.hargaSatuan||0);
      // Hitung sukses dari hasil save ASLI, bukan asumsi \u2014 dulu `saved++`
      // jalan tanpa peduli DB.saveAP gagal atau tidak (selalu klaim sukses).
      saves.push(DB.saveAP({...row}).then(() => true).catch(() => { Object.assign(row, prev); return false; }));
    });
    const results = await Promise.all(saves);
    const saved  = results.filter(Boolean).length;
    const failed = results.length - saved;
    if (skipped) Notify.warning(skipped+' baris dilewati \u2014 isi tanggal bayar dulu sebelum set LUNAS');
    if (saved) applyFilter();
    if (failed) Notify.error(failed+' baris gagal disimpan', 'Periksa koneksi lalu coba lagi.');
    else if (saved) Notify.success(saved+' baris diperbarui');
  }

  async function _onGridPaste(tblId, startRow, startCol, pasteRows) {
    const tbody = document.querySelector('#ap-main-table tbody');
    if (!tbody) return;
    let skipped = 0;
    const saves = [];
    pasteRows.forEach((cols, ri) => {
      const tr = tbody.children[startRow+ri]; if (!tr) return;
      const id = tr.id.replace('ap-row-','');
      const row = _ap.find(r=>r.id===id); if (!row) return;
      const prev = {...row};
      cols.forEach((val, ci) => {
        const key = _AP_COL_MAP[startCol+ci]; if (!key) return;
        const isNum = key==='qty'||key==='hargaSatuan'||key==='total';
        const parsed = isNum ? Utils.parseNum(val) : val;
        if (key === 'status' && parsed === 'LUNAS' && !(row.tglBayar || row.tgl_bayar)) { skipped++; return; }
        row[key] = parsed;
        if (key === 'tglBayar') row.tgl_bayar = parsed;
      });
      if (row.qty && row.hargaSatuan) row.total=(row.qty||0)*(row.hargaSatuan||0);
      saves.push(DB.saveAP({...row}).then(() => true).catch(() => { Object.assign(row, prev); return false; }));
    });
    const results = await Promise.all(saves);
    const saved  = results.filter(Boolean).length;
    const failed = results.length - saved;
    if (skipped) Notify.warning(skipped+' baris dilewati \u2014 isi tanggal bayar dulu sebelum set LUNAS');
    if (saved) applyFilter();
    if (failed) Notify.error(failed+' baris gagal disimpan', 'Periksa koneksi lalu coba lagi.');
    else if (saved) Notify.success(saved+' baris diperbarui');
  }

  function _updateSummaryCards(data) {
    const el = document.getElementById('ap-footer-total');
    if (!el) return;
    const totalAP    = data.reduce((s, r) => s + (r.total || 0), 0);
    const totalLunas = data.filter(r => _isLunas(r))
                           .reduce((s, r) => s + (r.total || 0), 0);
    // Belum Lunas = sisa tagihan yang belum lunas (total - terbayar per row)
    const totalBelum = data.filter(r => !_isLunas(r))
                           .reduce((s, r) => s + (r.total || 0) - (r.terbayar || 0), 0);
    el.innerHTML =
      '<span style="color:var(--text-3)">Total: <b style="color:var(--heading)">' + Utils.formatRupiah(totalAP) + '</b></span>' +
      '<span style="color:#10b981">Lunas: <b>' + Utils.formatRupiah(totalLunas) + '</b></span>' +
      '<span style="color:#ef4444">Belum Lunas: <b>' + Utils.formatRupiah(totalBelum) + '</b></span>';
  }

  function resetFilter() {
    const btn = document.getElementById('ap-reset-btn');
    if (btn) { btn.classList.add('spinning'); setTimeout(() => btn.classList.remove('spinning'), 600); }
    ['ap-fil-from','ap-fil-to','ap-fil-bulan','ap-fil-sup','ap-fil-status','ap-fil-search'].forEach(id=>{
      const el = document.getElementById(id); if(el) el.value='';
    });
    _apPage = 1;
    Utils.urlState?.clear('ap');
    applyFilter();
  }
  function goApPage(p) { _apPage = Math.max(1,p); applyFilter(); }
  function setApPerPage(n) { _apPerPage = n; localStorage.setItem('becca_ap_perPage',n); _apPage = 1; applyFilter(); }


  function openModal(editId = null) {
    const existing = editId ? _ap.find(r => r.id === editId) : null;
    const d = existing || { tgl: Utils.today ? Utils.today() : '', status: 'BELUM' };
    const suppOpts = _suppliers.map(s => `<option value="${Utils.esc(s.nama)}" ${d.supplier===s.nama?'selected':''}>${Utils.esc(s.nama)}</option>`).join('');
    const mid = Utils.uid(); Modal.open({ id: mid,
      title: editId ? 'Edit AP' : 'Tambah Account Payable',
      body: `
        <form id="ap-form">
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Tanggal <span class="req">*</span></label>
              <input name="tgl" type="date" class="form-control" value="${d.tgl||''}">
            </div>
            <div class="form-group">
              <label class="form-label">Jatuh Tempo</label>
              <input name="jatuhTempo" type="date" class="form-control" value="${d.jatuhTempo||''}">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Supplier <span class="req">*</span></label>
            <select name="supplier" class="form-control" required>
              <option value="">— Pilih Supplier —</option>
              ${suppOpts}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Keterangan / Item</label>
            <input name="keterangan" class="form-control" placeholder="Nama barang / keterangan" value="${Utils.esc(d.keterangan||d.ket||'')}">
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Qty</label>
              <input name="qty" type="text" inputmode="decimal" class="form-control" value="${d.qty||0}"
                oninput="(function(){const q=Utils.parseNum(this.value)||0;const h=Utils.parseNum(document.querySelector('[name=hargaSatuan]')?.value)||0;const t=document.querySelector('[name=total]');if(t)t.value=q*h;}).call(this)">
            </div>
            <div class="form-group">
              <label class="form-label">Satuan</label>
              <input name="satuan" class="form-control" placeholder="Pcs, Kg, Ltr..." value="${d.satuan||''}">
            </div>
            <div class="form-group">
              <label class="form-label">Harga Satuan (Rp)</label>
              <input name="hargaSatuan" type="text" inputmode="decimal" class="form-control" value="${d.hargaSatuan||0}"
                oninput="(function(){const h=Utils.parseNum(this.value)||0;const q=Utils.parseNum(document.querySelector('[name=qty]')?.value)||0;const t=document.querySelector('[name=total]');if(t)t.value=q*h;}).call(this)">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Total (Rp)</label>
              <input name="total" type="text" inputmode="decimal" class="form-control" value="${d.total||0}">
            </div>
            <div class="form-group">
              <label class="form-label">Terbayar (Rp)</label>
              <input name="terbayar" type="text" inputmode="decimal" class="form-control" value="${d.terbayar||0}">
            </div>
            <div class="form-group">
              <label class="form-label">Status</label>
              <select name="status" class="form-control">
                <option value="BELUM"   ${(d.status||'BELUM')==='BELUM'  ?'selected':''}>⏳ Belum</option>
                <option value="CICILAN" ${d.status==='CICILAN'?'selected':''}>🔸 Cicilan</option>
                <option value="LUNAS"   ${d.status==='LUNAS'  ?'selected':''}>✅ Lunas</option>
              </select>
            </div>
          </div>
        </form>
      `,
      footer: `
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
        <button class="btn btn-primary" onclick="APModule._submit('${mid}','${editId||''}')">Simpan</button>
      `,
    });
    return mid;
  }

  function openSupplierModal(editSuppId=null) {
    const editSupp = editSuppId ? _suppliers.find(s=>s.id===editSuppId) : null;
    const mid = Utils.uid();

    function _buildSupList() {
      if (!_suppliers.length) return '<div style="text-align:center;padding:20px;color:var(--text-3)">Belum ada supplier</div>';
      return _suppliers.map(s => `
        <div style="border:1px solid var(--border);border-radius:var(--r-md);padding:10px 12px;margin-bottom:8px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between">
            <div>
              <div style="font-weight:700;font-size:13px">${Utils.esc(s.nama||'-')}</div>
              <div style="font-size:11px;color:var(--text-3);margin-top:2px">
                ${s.alamat ? '<span>'+Icons.use('map-pin',{size:10})+' '+Utils.esc(s.alamat)+'</span> · ' : ''}
                ${s.noHp   ? '<span>'+Icons.use('phone',{size:10})+' '+Utils.esc(s.noHp)+'</span> · '   : ''}
                ${s.email  ? '<span>'+Icons.use('mail',{size:10})+' '+Utils.esc(s.email)+'</span>'      : ''}
              </div>
              ${s.bank||s.noRek ? `<div style="font-size:11px;color:var(--text-3);margin-top:2px">
                ${Icons.use('credit-card',{size:10})} ${Utils.esc(s.bank||'')} ${Utils.esc(s.noRek||'')}
              </div>` : ''}
            </div>
            <div style="display:flex;gap:4px">
              <button class="btn btn-ghost btn-sm" onclick="APModule.openSupplierModal('${s.id}')">Edit</button>
              <button class="btn btn-ghost btn-sm" style="color:var(--danger)" onclick="APModule._deleteSupplier('${s.id}')">Hapus</button>
            </div>
          </div>
        </div>
      `).join('');
    }

    Modal.open({ id: mid,
      title: editSupp ? 'Edit Supplier' : 'Kelola Supplier',
      size: 'modal-lg',
      body: editSupp ? `
        <form id="sup-edit-form">
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Nama Supplier <span class="req">*</span></label>
              <input name="nama" class="form-control" value="${Utils.esc(editSupp.nama||'')}" required>
            </div>
            <div class="form-group" style="max-width:120px">
              <label class="form-label">Kode Supplier</label>
              <input name="supplierCode" class="form-control" value="${Utils.esc(editSupp.supplierCode||'')}" placeholder="01, 02...">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">No. HP / Telepon</label>
              <input name="noHp" class="form-control" value="${Utils.esc(editSupp.noHp||'')}">
            </div>
            <div class="form-group">
              <label class="form-label">Bidang / Kategori</label>
              <input name="kategori" class="form-control" value="${Utils.esc(editSupp.kategori||'')}" placeholder="Contoh: Bahan Baku, Kemasan, Jasa">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Kota</label>
              <input name="kota" class="form-control" value="${Utils.esc(editSupp.kota||'')}">
            </div>
            <div class="form-group" style="flex:2">
              <label class="form-label">Alamat</label>
              <input name="alamat" class="form-control" value="${Utils.esc(editSupp.alamat||'')}">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Nama Bank</label>
              <input name="bank" class="form-control" value="${Utils.esc(editSupp.bank||'')}" placeholder="BCA, Mandiri, BNI...">
            </div>
            <div class="form-group">
              <label class="form-label">No. Rekening</label>
              <input name="noRek" class="form-control" value="${Utils.esc(editSupp.noRek||'')}">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Atas Nama Rekening</label>
              <input name="atasNama" class="form-control" value="${Utils.esc(editSupp.atasNama||'')}">
            </div>
            <div class="form-group">
              <label class="form-label">NPWP</label>
              <input name="npwp" class="form-control" value="${Utils.esc(editSupp.npwp||'')}">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Catatan</label>
            <textarea name="catatan" class="form-control" rows="2">${Utils.esc(editSupp.catatan||'')}</textarea>
          </div>
        </form>
      ` : `
        <!-- Daftar supplier -->
        <div style="max-height:300px;overflow-y:auto;margin-bottom:var(--s4)" id="sup-list-wrap">
          ${_buildSupList()}
        </div>
        <!-- Form tambah baru -->
        <div style="border-top:1px solid var(--border);padding-top:var(--s4)">
          <div style="font-weight:600;font-size:13px;margin-bottom:var(--s3)">+ Tambah Supplier Baru</div>
          <form id="sup-add-form">
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Nama <span class="req">*</span></label>
                <input name="nama" id="new-sup-name" class="form-control" placeholder="Nama supplier" required>
              </div>
              <div class="form-group">
                <label class="form-label">No. HP</label>
                <input name="noHp" class="form-control" placeholder="08xx">
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Bank</label>
                <input name="bank" class="form-control" placeholder="BCA, Mandiri...">
              </div>
              <div class="form-group">
                <label class="form-label">No. Rekening</label>
                <input name="noRek" class="form-control">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Alamat</label>
              <input name="alamat" class="form-control" placeholder="Alamat supplier">
            </div>
          </form>
        </div>
      `,
      footer: editSupp ? `
        <button class="btn btn-ghost" onclick="APModule.openSupplierModal()">← Kembali</button>
        <button class="btn btn-primary" onclick="APModule._saveEditSupplier('${mid}','${editSuppId}')">Simpan</button>
      ` : `
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Tutup</button>
        <button class="btn btn-primary" onclick="APModule._addSupplierFull('${mid}')">+ Tambah Supplier</button>
      `,
    });
  }


  async function _addSupplierFull(mid) {
    const form = document.getElementById('sup-add-form');
    const fd   = new FormData(form);
    const data = Object.fromEntries(fd.entries());
    if (!data.nama?.trim()) { Notify.warning('Nama supplier wajib diisi'); return; }
    try {
      const saved = await DB.saveSupplier({ ...data, nama: data.nama.trim() });
      _suppliers.push(saved);
      render();
      Modal.close(mid);
      Notify.success('Supplier ditambahkan: ' + saved.nama);
      DB.logActivity({ type: 'add_supplier', detail: 'Supplier baru: ' + saved.nama });
    } catch(err) { Notify.error('Gagal', err.message); }
  }

  async function _saveEditSupplier(mid, editId) {
    const form = document.getElementById('sup-edit-form');
    const fd   = new FormData(form);
    const data = Object.fromEntries(fd.entries());
    if (!data.nama?.trim()) { Notify.warning('Nama supplier wajib diisi'); return; }
    try {
      const existing = _suppliers.find(s => s.id === editId);
      if (!existing) { Notify.error('Supplier tidak ditemukan'); return; }
      const updated  = { ...existing, ...data, nama: data.nama.trim() };
      await DB.saveSupplier(updated);
      const idx = _suppliers.findIndex(s => s.id === editId);
      if (idx >= 0) _suppliers[idx] = updated;
      render();
      Modal.close(mid);
      Notify.success('Supplier diperbarui: ' + updated.nama);
      DB.logActivity({ type: 'edit_supplier', detail: 'Edit supplier: ' + updated.nama });
    } catch(err) { Notify.error('Gagal', err.message); }
  }

  async function _deleteAP(id) {
    const deleted = _ap.find(r => r.id === id);
    if (!deleted) return;
    _ap = _ap.filter(r => r.id !== id);
    render();
    const t = setTimeout(() => {
      DB.deleteAP(id).catch(()=>{});
      DB.logActivity({type:'delete_ap', detail:'AP dihapus: '+deleted.supplier});
    }, 5000);
    Notify.undo('AP dihapus', () => {
      clearTimeout(t);
      _ap.unshift(deleted);
      render();
      Notify.success('Undo berhasil');
    });
  }

  async function _deleteSupplier(id) {
    try {
      await DB.deleteSupplier(id);
      _suppliers = _suppliers.filter(s => s.id !== id);
      render();
      Notify.success('Supplier dihapus');
    } catch(e) { Notify.error('Gagal', e.message); }
  }

  async function _submit(modalId, editId='') {
    const fd   = new FormData(document.getElementById('ap-form'));
    const data = Object.fromEntries(fd.entries());
    if (!data.supplier) { Notify.warning('Supplier wajib diisi'); return; }
    data.total       = Utils.parseNum(data.total)       || 0;
    data.terbayar    = Utils.parseNum(data.terbayar)    || 0;
    data.qty         = Utils.parseNum(data.qty)         || 0;
    data.hargaSatuan = Utils.parseNum(data.hargaSatuan);
    // Normalize keterangan field
    if (!data.keterangan) data.keterangan = data.ket || '';
    if (editId) {
      data.id = editId;
      const existing = _ap.find(r => r.id === editId);
      if (existing) Utils.mergePreserve(data, existing);
    }
    try {
      const saved = await DB.saveAP(data);
      const idx   = _ap.findIndex(r => r.id === saved.id);
      if (idx >= 0) _ap[idx] = saved; else _ap.unshift(saved);
      render();
      Modal.close(modalId);
      Notify.success(editId ? 'AP berhasil diperbarui!' : 'AP baru ditambahkan!');
      DB.logActivity({type:editId?'edit_ap':'add_ap',detail:`AP Supplier: ${data.supplier}`});
    } catch(err) { Notify.error('Gagal', err.message); }
  }

  /* ===================== SUPPLIER PAGE ===================== */
  function renderSuppliers() {
    const el = document.getElementById('ap-tab-supplier');
    if (!el) return;

    // Stats
    const totalSup  = _suppliers.length;
    const supWithAP = _suppliers.filter(s => _ap.some(a => a.supplier===s.nama)).length;

    el.innerHTML = `
      <!-- Stats -->
      <div style="display:flex;gap:var(--s3);margin-bottom:var(--s4);flex-wrap:wrap">
        ${[
          {l:'Total Supplier', v:totalSup+' supplier',       c:'var(--primary-h)'},
          {l:'Punya Tagihan',  v:supWithAP+' supplier',      c:'var(--warning)'},
          {l:'Total AP Aktif', v:_ap.filter(a=>!_isLunas(a)).length+' tagihan', c:'var(--danger)'},
        ].map(s=>`
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-md);padding:12px 18px;flex:1 1 150px;min-width:0;max-width:220px;box-shadow:0 1px 4px rgba(0,0,0,.08)">
            <div style="font-size:11px;color:var(--text-3);margin-bottom:4px">${s.l}</div>
            <div style="font-size:16px;font-weight:700;color:${s.c};font-family:var(--font-mono)">${s.v}</div>
          </div>`).join('')}
      </div>

      <!-- Supplier Table -->
      <div class="table-wrapper">
        <table class="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Kode</th>
              <th>Nama Supplier</th>
              <th>Bidang</th>
              <th>No. HP</th>
              <th>Kota</th>
              <th>Bank</th>
              <th>No. Rekening</th>
              <th>Atas Nama</th>
              <th class="num">Total AP</th>
              <th class="num">Sisa Hutang</th>
              ${Auth.can('ap','edit') ? '<th>Aksi</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${!_suppliers.length ? `<tr><td colspan="12">
              ${UI.empty({iconKey:'cart', title:'Belum ada data supplier', desc:'Klik "+ Tambah Supplier" untuk menambahkan'})}
            </td></tr>` :
            _suppliers.map((s,i) => {
              const apItems    = _ap.filter(a => a.supplier === s.nama);
              const totalAP    = apItems.reduce((sum,a)=>sum+(a.total||0),0);
              const totalBayar = apItems.reduce((sum,a)=>sum+(a.terbayar||0),0);
              const sisa       = totalAP - totalBayar;
              return `<tr style="cursor:pointer" onclick="APModule.showSupplierDetail('${s.id}')"
                onmouseover="this.style.background='var(--surface2)'" onmouseout="this.style.background=''">
                <td class="text-muted">${i+1}</td>
                <td style="font-family:var(--font-mono);font-weight:700;text-align:center">${Utils.esc(s.supplierCode||'-')}</td>
                <td>
                  <div style="font-weight:700">${Utils.esc(s.nama||'-')}</div>
                  ${s.alamat ? `<div style="font-size:11px;color:var(--text-3)">${Icons.use('map-pin',{size:10})} ${Utils.esc(s.alamat)}</div>` : ''}
                </td>
                <td><span class="badge badge-neutral">${Utils.esc(s.data?.bidang||s.kategori||'-')}</span></td>
                <td class="text-muted">${Utils.esc(s.kontak||s.data?.hp||s.noHp||'-')}</td>
                <td class="text-muted text-small">${Utils.esc(s.data?.kota||s.kota||'-')}</td>
                <td class="text-muted">${Utils.esc(s.data?.bank||s.bank||'-')}</td>
        <td class="text-muted">${Utils.esc(s.data?.no_rekening||s.noRekening||s.noRek||'-')}</td>
                <td class="text-muted">${Utils.esc(s.data?.nama_rekening||s.atasNama||'-')}</td>
                <td class="num" style="font-family:var(--font-mono)">${totalAP>0?Utils.formatRupiah(totalAP,true):'-'}</td>
                <td class="num" style="font-family:var(--font-mono);color:${sisa>0?'var(--danger)':'var(--text-3)'}">
                  ${sisa>0?Utils.formatRupiah(sisa,true):'-'}
                </td>
                ${Auth.can('ap','edit') ? `<td onclick="event.stopPropagation()">
                  <div style="display:flex;gap:4px">
                    <button class="btn-icon" title="Edit" onclick="APModule.openEditSupplierModal('${s.id}')">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4z"/></svg>
                    </button>
                    <button class="btn-icon" title="Hapus" onclick="APModule._deleteSupplier('${s.id}')">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14H6L5 6"/></svg>
                    </button>
                  </div>
                </td>` : ''}
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function showSupplierDetail(suppId) {
    const s      = _suppliers.find(x => x.id === suppId);
    if (!s) return;
    const apItems    = _ap.filter(a => a.supplier === s.nama);
    const totalAP    = apItems.reduce((sum,a)=>sum+(a.total||0),0);
    const totalBayar = apItems.reduce((sum,a)=>sum+(a.terbayar||0),0);
    const sisa       = totalAP - totalBayar;
    const mid        = Utils.uid();

    Modal.open({ id: mid,
      title: `${Icons.use('briefcase',{size:15})} Detail Supplier`,
      size: 'modal-lg',
      body: `
        <!-- Header supplier -->
        <div style="display:flex;gap:16px;padding:14px 16px;background:var(--surface2);border-radius:var(--r-md);margin-bottom:var(--s4)">
          <div style="width:52px;height:52px;border-radius:10px;background:rgba(99,102,241,.15);
                      color:var(--primary-h);display:flex;align-items:center;justify-content:center;
                      font-size:22px;font-weight:800;flex-shrink:0">
            ${Utils.esc(s.nama?.substring(0,1).toUpperCase()||'?')}
          </div>
          <div style="flex:1">
            <div style="font-size:18px;font-weight:700;color:var(--heading)">${Utils.esc(s.nama||'')}</div>
            <div style="font-size:12px;color:var(--text-3)">${Utils.esc(s.kategori||'')} ${s.alamat?'· '+Icons.use('map-pin',{size:10})+' '+Utils.esc(s.alamat):''}</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:10px;color:var(--text-3)">Sisa Hutang</div>
            <div style="font-size:20px;font-weight:800;color:${sisa>0?'var(--danger)':'var(--success)'};font-family:var(--font-mono)">
              ${Utils.formatRupiah(sisa,true)}
            </div>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--s4)">
          <!-- Info supplier -->
          <div>
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-3);margin-bottom:var(--s2)">Informasi Supplier</div>
            <table style="width:100%;border-collapse:collapse;font-size:13px">
              ${[
                {l:'No. HP',        v: Utils.esc(s.noHp||'-')},
                {l:'Kota',          v: Utils.esc(s.kota||'-')},
                {l:'Alamat',        v: Utils.esc(s.alamat||'-')},
                {l:'Bank',          v: Utils.esc(s.bank||'-')},
                {l:'No. Rekening',  v: Utils.esc(s.noRek||'-')},
                {l:'Atas Nama',     v: Utils.esc(s.atasNama||'-')},
                {l:'NPWP',          v: Utils.esc(s.npwp||'-')},
                {l:'Catatan',       v: Utils.esc(s.catatan||'-')},
              ].map(r=>`<tr>
                <td style="padding:6px 8px;color:var(--text-3);border-bottom:1px solid var(--border);width:40%">${r.l}</td>
                <td style="padding:6px 8px;font-weight:500;border-bottom:1px solid var(--border)">${r.v}</td>
              </tr>`).join('')}
            </table>
            <!-- Summary AP -->
            <div style="margin-top:var(--s3);padding:10px 12px;background:var(--surface2);border-radius:var(--r-md)">
              <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                <span style="color:var(--text-3)">Total AP</span>
                <span style="font-family:var(--font-mono)">${Utils.formatRupiah(totalAP)}</span>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                <span style="color:var(--text-3)">Total Terbayar</span>
                <span style="font-family:var(--font-mono);color:var(--success)">${Utils.formatRupiah(totalBayar)}</span>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;border-top:1px solid var(--border);padding-top:6px;margin-top:4px">
                <span>Sisa Hutang</span>
                <span style="color:${sisa>0?'var(--danger)':'var(--success)'}">${Utils.formatRupiah(sisa)}</span>
              </div>
            </div>
          </div>

          <!-- Riwayat AP -->
          <div>
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-3);margin-bottom:var(--s2)">
              Riwayat AP (${apItems.length} tagihan)
            </div>
            <div style="max-height:320px;overflow-y:auto">
              ${apItems.length ? `
              <table style="width:100%;border-collapse:collapse;font-size:12px">
                <thead><tr style="background:var(--surface2)">
                  <th style="padding:5px 8px;text-align:left;color:var(--text-3)">Tanggal</th>
                  <th style="padding:5px 8px;text-align:left;color:var(--text-3)">Keterangan</th>
                  <th style="padding:5px 8px;text-align:right;color:var(--text-3)">Total</th>
                  <th style="padding:5px 8px;text-align:right;color:var(--text-3)">Sisa</th>
                  <th style="padding:5px 8px;text-align:center;color:var(--text-3)">Status</th>
                </tr></thead>
                <tbody>
                  ${apItems.sort((a,b)=>(b.tgl||'').localeCompare(a.tgl||'')).map(a=>{
                    const sisaA = _isLunas(a) ? 0 : (a.total||0)-(a.terbayar||0);
                    const sc    = _isLunas(a)?'badge-success':_st(a)==='CICILAN'?'badge-warning':'badge-danger';
                    return `<tr>
                      <td style="padding:5px 8px;border-bottom:1px solid var(--border);white-space:nowrap">${a.tgl?a.tgl.split('-').reverse().join('/'):'-'}</td>
                      <td style="padding:5px 8px;border-bottom:1px solid var(--border)">${Utils.esc(a.keterangan||'-')}</td>
                      <td style="padding:5px 8px;border-bottom:1px solid var(--border);text-align:right;font-family:var(--font-mono)">${Utils.formatRupiah(a.total||0)}</td>
                      <td style="padding:5px 8px;border-bottom:1px solid var(--border);text-align:right;font-family:var(--font-mono);color:${sisaA>0?'var(--danger)':'var(--success)'}">${sisaA>0?Utils.formatRupiah(sisaA):'-'}</td>
                      <td style="padding:5px 8px;border-bottom:1px solid var(--border);text-align:center">
                        <span class="badge ${sc}" style="font-size:10px">${a.status||'BELUM'}</span>
                      </td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>` : `<div style="text-align:center;padding:30px;color:var(--text-3)">Belum ada tagihan AP</div>`}
            </div>
          </div>
        </div>
      `,
      footer: `
        ${Auth.can('ap','edit') ? `<button class="btn btn-ghost" onclick="APModule.openEditSupplierModal('${suppId}');Modal.close('${mid}')">Edit Supplier</button>` : ''}
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Tutup</button>
      `,
    });
  }

  function openAddSupplierModal() {
    const mid = Utils.uid();
    Modal.open({ id: mid,
      title: '+ Tambah Supplier Baru',
      size: 'modal-lg',
      body: `<form id="sup-form">
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Nama Supplier <span class="req">*</span></label>
            <input name="nama" class="form-control" required placeholder="Nama supplier">
          </div>
          <div class="form-group">
            <label class="form-label">Kategori / Jenis</label>
            <input name="kategori" class="form-control" placeholder="Bahan Baku, Kemasan, Jasa...">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">No. HP / Telepon</label>
            <input name="noHp" class="form-control" placeholder="08xx">
          </div>
          <div class="form-group">
            <label class="form-label">Email</label>
            <input name="email" type="email" class="form-control">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Alamat</label>
          <input name="alamat" class="form-control" placeholder="Alamat lengkap supplier">
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Nama Bank</label>
            <input name="bank" class="form-control" placeholder="BCA, Mandiri, BNI...">
          </div>
          <div class="form-group">
            <label class="form-label">No. Rekening</label>
            <input name="noRek" class="form-control">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Atas Nama Rekening</label>
            <input name="atasNama" class="form-control">
          </div>
          <div class="form-group">
            <label class="form-label">NPWP</label>
            <input name="npwp" class="form-control">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Catatan</label>
          <textarea name="catatan" class="form-control" rows="2" placeholder="Catatan tambahan"></textarea>
        </div>
      </form>`,
      footer: `
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
        <button class="btn btn-primary" onclick="APModule._submitSupplier('${mid}')">Tambah Supplier</button>
      `,
    });
    setTimeout(() => document.querySelector('#sup-form input')?.focus(), 100);
  }

  function openEditSupplierModal(suppId) {
    const s   = _suppliers.find(x => x.id === suppId);
    if (!s) return;
    const mid = Utils.uid();
    Modal.open({ id: mid,
      title: 'Edit Supplier',
      size: 'modal-lg',
      body: `<form id="sup-form">
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Nama Supplier <span class="req">*</span></label>
            <input name="nama" class="form-control" value="${Utils.esc(s.nama||'')}" required>
          </div>
          <div class="form-group">
            <label class="form-label">Kategori / Jenis</label>
            <input name="kategori" class="form-control" value="${Utils.esc(s.kategori||'')}">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">No. HP / Telepon</label>
            <input name="noHp" class="form-control" value="${Utils.esc(s.noHp||'')}">
          </div>
          <div class="form-group">
            <label class="form-label">Email</label>
            <input name="email" type="email" class="form-control" value="${Utils.esc(s.email||'')}">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Alamat</label>
          <input name="alamat" class="form-control" value="${Utils.esc(s.alamat||'')}">
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Nama Bank</label>
            <input name="bank" class="form-control" value="${Utils.esc(s.bank||'')}">
          </div>
          <div class="form-group">
            <label class="form-label">No. Rekening</label>
            <input name="noRek" class="form-control" value="${Utils.esc(s.noRek||'')}">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Atas Nama Rekening</label>
            <input name="atasNama" class="form-control" value="${Utils.esc(s.atasNama||'')}">
          </div>
          <div class="form-group">
            <label class="form-label">NPWP</label>
            <input name="npwp" class="form-control" value="${Utils.esc(s.npwp||'')}">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Catatan</label>
          <textarea name="catatan" class="form-control" rows="2">${Utils.esc(s.catatan||'')}</textarea>
        </div>
      </form>`,
      footer: `
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
        <button class="btn btn-primary" onclick="APModule._submitSupplier('${mid}','${suppId}')">Simpan</button>
      `,
    });
  }

  async function _submitSupplier(mid, editId='') {
    const form = document.getElementById('sup-form');
    const fd   = new FormData(form);
    const data = Object.fromEntries(fd.entries());
    if (!data.nama?.trim()) { Notify.warning('Nama supplier wajib diisi'); return; }
    if (editId) {
      data.id = editId;
      const existing = _suppliers.find(s => s.id === editId);
      if (existing) Utils.mergePreserve(data, existing);
    }
    try {
      const saved = await DB.saveSupplier(data);
      const idx   = _suppliers.findIndex(s=>s.id===saved.id);
      if (idx>=0) _suppliers[idx]=saved; else _suppliers.push(saved);
      Modal.close(mid);
      Notify.success(editId ? 'Supplier diperbarui!' : 'Supplier "'+data.nama+'" ditambahkan!');
      renderSuppliers();
      DB.logActivity({type:'supplier', detail:(editId?'Edit: ':'Tambah: ')+data.nama});
    } catch(e) { Notify.error('Gagal', e.message); }
  }


  /* ===================== VAP PAYMENT PAGE ===================== */
  function renderVAP() {
    const el = document.getElementById('ap-tab-payment');
    if (!el) return;
    _vapChecked.clear();

    // Default period: bulan ini
    const now = new Date();
    const defDari  = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0,10);
    const defSampai= new Date(now.getFullYear(), now.getMonth()+1, 0).toISOString().slice(0,10);

    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:var(--s3);margin-bottom:var(--s4);flex-wrap:wrap">
        <div style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:10px 16px;display:flex;align-items:center;gap:10px;box-shadow:0 1px 4px rgba(0,0,0,.08);flex-wrap:wrap">
          <span style="font-size:10px;font-weight:800;color:var(--text-3);text-transform:uppercase;letter-spacing:.08em">Periode</span>
          <input type="date" id="vap-dari"   value="${defDari}"   class="form-control" style="width:140px;height:32px;font-size:13px" onchange="APModule.applyVAPFilter()">
          <span style="color:var(--text-3);font-size:12px">–</span>
          <input type="date" id="vap-sampai" value="${defSampai}" class="form-control" style="width:140px;height:32px;font-size:13px" onchange="APModule.applyVAPFilter()">
          <button onclick="APModule._vapQuickPeriod('thisMonth')" class="btn btn-sm btn-ghost" style="height:32px">Bulan Ini</button>
          <button onclick="APModule._vapQuickPeriod('lastMonth')" class="btn btn-sm btn-ghost" style="height:32px">Bulan Lalu</button>
          <select id="vap-fil-status" class="form-control" style="width:140px;height:32px;font-size:13px;font-weight:500" onchange="APModule.applyVAPFilter()">
            <option value="unpaid">Belum Lunas</option>
            <option value="all">Semua Transaksi</option>
          </select>
        </div>
        <div style="display:flex;align-items:center;gap:var(--s2);margin-left:auto">
          <label class="no-print" style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);cursor:pointer;user-select:none">
            <input type="checkbox" id="vap-check-all" onchange="APModule._vapSelectAll(this.checked)" style="width:14px;height:14px;cursor:pointer">
            Pilih Semua
          </label>
          <button id="vap-pay-btn" class="btn btn-success btn-sm no-print" style="display:none" onclick="APModule._vapOpenPayModal()">
            Bayar Terpilih (<span id="vap-pay-count">0</span>)
          </button>
          <button onclick="APModule.printVAP()" style="height:36px;padding:0 16px;border-radius:10px;border:1.5px solid var(--border);background:var(--surface);cursor:pointer;font-size:12px;font-weight:700;color:var(--text-2);display:flex;align-items:center;gap:8px;transition:all .15s" onmouseover="this.style.background='var(--primary-h)';this.style.color='white';this.style.borderColor='var(--primary-h)'" onmouseout="this.style.background='var(--surface)';this.style.color='var(--text-2)';this.style.borderColor='var(--border)'">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
            Cetak / Print
          </button>
        </div>
      </div>
      <div id="vap-content"></div>
    `;
    APModule.applyVAPFilter();
  }

  function applyVAPFilter() {
    const dari   = document.getElementById('vap-dari')?.value    || '';
    const sampai = document.getElementById('vap-sampai')?.value  || '';
    const status = document.getElementById('vap-fil-status')?.value || 'unpaid';
    const el     = document.getElementById('vap-content');
    if (!el) return;

    _vapChecked.clear();
    const checkAllEl = document.getElementById('vap-check-all');
    if (checkAllEl) checkAllEl.checked = false;
    _vapUpdatePayBtn();

    const MONTHS = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    const today  = new Date();
    const todayFmt = today.getDate()+' '+MONTHS[today.getMonth()]+' '+today.getFullYear();

    let data = [..._ap];
    if (dari)   data = data.filter(r=>(r.tgl||'') >= dari);
    if (sampai) data = data.filter(r=>(r.tgl||'') <= sampai);
    if (status==='unpaid') data = data.filter(r=>!_isLunas(r));

    const supGroups = {};
    data.forEach(r=>{ if(!supGroups[r.supplier]) supGroups[r.supplier]=[]; supGroups[r.supplier].push(r); });

    const totalUnpaid = data.reduce((s,r)=>s+(r.total||0)-(r.terbayar||0),0);
    const vendorCount = Object.keys(supGroups).length;

    const fmtShort = d => { if(!d) return ''; const p=d.split('-'); return p[2]+'/'+p[1]+'/'+p[0]; };
    let periodeLabel = dari||sampai
      ? (dari?fmtShort(dari):'…')+' – '+(sampai?fmtShort(sampai):'…')
      : 'Semua';

    // Bold color palette — each vendor gets a strong distinct color
    const COLORS = ['#6366f1','#0891b2','#059669','#d97706','#dc2626','#7c3aed','#0284c7','#ca8a04'];

    let rowsHtml = '';
    let vIdx = 0;
    Object.entries(supGroups).forEach(([supName, items]) => {
      const sup      = _suppliers.find(s=>s.nama===supName);
      const payable  = items.reduce((s,r)=>s+(r.total||0)-(r.terbayar||0),0);
      if (payable<=0 && status==='unpaid') return;
      const C = COLORS[vIdx % COLORS.length];
      vIdx++;
      const vId = 'v-'+vIdx;
      const supNameEsc = Utils.esc(supName);
      const supNameJs  = supName.replace(/'/g,"\\'").replace(/"/g,'&quot;');

      // Vendor header — bold colored banner
      rowsHtml +=
        '<tr>'
        +'<td colspan="7" style="padding:0">'
          +'<div style="display:flex;align-items:center;justify-content:space-between;padding:14px 20px;background:'+C+';color:#fff;margin-top:'+(vIdx>1?'12px':'0')+';border-radius:10px 10px 0 0">'
            +'<div style="display:flex;align-items:center;gap:12px">'
              +'<label class="no-print" style="display:flex;align-items:center;gap:6px;cursor:pointer" title="Pilih semua item '+supNameEsc+'">'
                +'<input type="checkbox" data-vname="'+supNameEsc+'" onchange="APModule._vapSelectVendor(\''+supNameJs+'\',this.checked)" style="width:15px;height:15px;cursor:pointer;accent-color:white">'
              +'</label>'
              +'<div style="width:40px;height:40px;border-radius:10px;background:rgba(255,255,255,.2);'
                +'font-weight:900;font-size:18px;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-family:var(--font-mono)" title="Vendor #'+vIdx+'">'
                +vIdx
              +'</div>'
              +'<div>'
                +'<div style="font-weight:800;font-size:15px;letter-spacing:.01em">'+supNameEsc
                  +(sup?.supplierCode?'<span style="opacity:.5;font-size:11px;margin-left:6px;font-weight:600">#'+Utils.esc(sup.supplierCode)+'</span>':'')
                +'</div>'
                +'<div style="font-size:11px;opacity:.8;margin-top:2px">'+Utils.esc(sup?.kategori||'Supplier')+'</div>'
                +(sup?.bank?'<div style="display:flex;gap:12px;margin-top:4px;font-size:13px;font-weight:700;opacity:1">'
                  +'<span>🏦 '+Utils.esc(sup.bank)+'</span>'
                  +(sup?.noRek?'<span style="font-family:var(--font-mono);letter-spacing:.03em;font-weight:700">'+Utils.esc(sup.noRek)+'</span>':'')
                  +(sup?.atasNama?'<span style="font-weight:700">a/n '+Utils.esc(sup.atasNama)+'</span>':'')
                +'</div>':'')
              +'</div>'
            +'</div>'
            +'<div style="text-align:right">'
              +'<div style="font-family:var(--font-mono);font-size:20px;font-weight:900">'+Utils.formatRupiah(payable)+'</div>'
              +'<div style="font-size:10px;opacity:.7;margin-top:1px">'+items.length+' tagihan</div>'
            +'</div>'
          +'</div>'
        +'</td>'
        +'</tr>';

      // Detail header
      rowsHtml += '<tr style="background:'+C+'12;border-bottom:2px solid '+C+'30">'
        +'<td class="no-print" style="padding:7px 8px;width:36px"></td>'
        +'<td style="padding:7px 20px;font-size:9px;font-weight:800;color:'+C+';text-transform:uppercase;letter-spacing:.06em">ITEM</td>'
        +'<td style="padding:7px 16px;font-size:9px;font-weight:800;color:'+C+'">TANGGAL</td>'
        +'<td style="padding:7px 16px;font-size:9px;font-weight:800;color:'+C+'">QTY</td>'
        +'<td style="padding:7px 16px;font-size:9px;font-weight:800;color:'+C+';text-align:right">HARGA SAT.</td>'
        +'<td style="padding:7px 16px;font-size:9px;font-weight:800;color:'+C+';text-align:right">TOTAL</td>'
        +'<td style="padding:7px 12px;font-size:9px;font-weight:800;color:'+C+';text-align:center">KODE VAP</td>'
        +'</tr>';

      // Detail rows — tinted with vendor color
      items.sort((a,b)=>(a.tgl||'').localeCompare(b.tgl||'')).forEach((r,ri)=>{
        const rowTotal  = (r.total||0);
        const tglFmt    = r.tgl?r.tgl.split('-').reverse().join('/'):'-';
        const hs        = (r.hargaSatuan||r.harga_satuan) ? Utils.formatRupiah(r.hargaSatuan||r.harga_satuan) : '-';
        const stripe    = ri%2 ? C+'0d' : C+'06';
        const isUnpaid  = !_isLunas(r);
        const kodeCell  = r.kodeAP
          ? '<span style="font-size:9px;font-weight:700;color:#10b981;background:rgba(16,185,129,.12);padding:2px 6px;border-radius:6px;white-space:nowrap">'+Utils.esc(r.kodeAP)+'</span>'
          : '-';
        rowsHtml +=
          '<tr style="background:'+stripe+';border-bottom:1px solid '+C+'15;border-left:3px solid '+C+'">'
          +'<td class="no-print" style="padding:8px;text-align:center;width:36px">'
            +(isUnpaid
              ? '<input type="checkbox" data-vid="'+r.id+'" data-vname="'+supNameEsc+'"'
                +(_vapChecked.has(r.id)?' checked':'')
                +' onchange="APModule._vapToggle(\''+r.id+'\',this.checked)" style="width:14px;height:14px;cursor:pointer">'
              : '')
          +'</td>'
          +'<td style="padding:10px 20px;font-size:12px;font-weight:600;color:var(--text)">'+Utils.esc(r.item||r.keterangan||'-')+'</td>'
          +'<td style="padding:10px 16px;font-size:11px;color:var(--text-2)">'+tglFmt+'</td>'
          +'<td style="padding:10px 16px;font-size:11px;color:var(--text-2);font-family:var(--font-mono)">'
            +((r.qty)?Number(r.qty).toLocaleString('id',{minimumFractionDigits:(r.qty)%1?2:0})+' '+((r.satuan||'')||''):'-')
          +'</td>'
          +'<td style="padding:10px 16px;font-size:11px;color:var(--text-2);text-align:right;font-family:var(--font-mono)">'+hs+'</td>'
          +'<td style="padding:10px 16px;text-align:right;font-family:var(--font-mono);font-size:13px;font-weight:800;color:'+C+';white-space:nowrap">'+Utils.formatRupiah(rowTotal)+'</td>'
          +'<td style="padding:10px 12px;text-align:center">'+kodeCell+'</td>'
          +'</tr>';
      });
    });

    // Grand total
    rowsHtml +=
      '<tr style="border-top:3px solid rgba(0,0,0,.1)">'
      +'<td class="no-print" style="padding:18px 8px"></td>'
      +'<td colspan="4" style="padding:18px 20px">'
        +'<div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:var(--text-2)">Total Payable</div>'
        +'<div style="font-size:11px;color:var(--text-3);margin-top:3px">'+vendorCount+' vendor · '+data.length+' transaksi · '+periodeLabel+'</div>'
      +'</td>'
      +'<td style="padding:18px 20px;text-align:right;white-space:nowrap">'
        +'<div style="font-family:var(--font-mono);font-size:24px;font-weight:900;'
          +'background:linear-gradient(135deg,#ef4444,#dc2626);-webkit-background-clip:text;'
          +'-webkit-text-fill-color:transparent;background-clip:text">'+Utils.formatRupiah(totalUnpaid)+'</div>'
      +'</td>'
      +'<td></td>'
      +'</tr>';

    DB.getSettings().then(sets=>{
      const co     = (Array.isArray(sets)?sets[0]:sets)||{};
      const cName  = co.namaPerusahaan || 'BOGA PANGAN SENTOSA';
      const cAddr  = co.alamat  || 'Jl. Baladewa, Blok PB no.1, Perumnas bumi teluk jambe, RT. 006/020 Karawang Barat, Indonesia';
      const cPhone = co.telepon || '(+62)815-7818-1888';
      const cTag   = co.tagline || 'YOUR CATERING SERVICE SOLUTION';

      el.innerHTML = `
        <!-- DOCUMENT CARD -->
        <div id="vap-print-area" style="background:var(--surface);border:1px solid var(--border);border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.06)">

          <!-- GRADIENT HEADER -->
          <div style="background:linear-gradient(135deg,#1e1b4b 0%,#4338ca 50%,#7c3aed 100%);padding:18px 28px;position:relative;overflow:hidden">
            <!-- decorative circles -->
            <div style="position:absolute;top:-40px;right:-40px;width:160px;height:160px;border-radius:50%;background:rgba(255,255,255,.06)"></div>
            <div style="position:absolute;bottom:-60px;right:80px;width:200px;height:200px;border-radius:50%;background:rgba(255,255,255,.04)"></div>

            <div style="display:flex;align-items:flex-start;justify-content:space-between;position:relative">
              <!-- Company Info -->
              <div>
                <div style="font-size:22px;font-weight:900;color:white;letter-spacing:.02em;line-height:1.1">${cName}</div>
                <div style="font-size:11px;color:rgba(255,255,255,.6);letter-spacing:.12em;text-transform:uppercase;margin-top:4px;font-weight:500">${cTag}</div>
                <div style="margin-top:8px;font-size:11px;color:rgba(255,255,255,.75);line-height:1.6">${cAddr}<br>${cPhone}</div>
              </div>
              <!-- Date + Total -->
              <div style="text-align:right;flex-shrink:0">
                <div style="font-size:10px;color:rgba(255,255,255,.55);text-transform:uppercase;letter-spacing:.1em;margin-bottom:3px">Tanggal Cetak</div>
                <div style="font-size:16px;font-weight:800;color:white">${todayFmt}</div>
                <div style="margin-top:10px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.2);border-radius:10px;padding:12px 18px;backdrop-filter:blur(8px)">
                  <div style="font-size:10px;color:rgba(255,255,255,.65);text-transform:uppercase;letter-spacing:.08em;font-weight:600">Total Unpaid</div>
                  <div style="font-family:var(--font-mono);font-size:17px;font-weight:900;color:#fbbf24;margin-top:2px;white-space:nowrap">${Utils.formatRupiah(totalUnpaid)}</div>
                </div>
              </div>
            </div>

            <!-- Doc Title Bar -->
            <div style="margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,.15);display:flex;align-items:center;justify-content:space-between">
              <div style="font-size:18px;font-weight:800;color:white;letter-spacing:.06em;text-transform:uppercase">Vendor Account Payable</div>
              <div style="display:flex;gap:20px;font-size:12px;color:rgba(255,255,255,.75);font-weight:500">
                <span>${data.length} Tagihan</span>
                <span>${vendorCount} Vendor</span>
                <span>📅 ${periodeLabel}</span>
              </div>
            </div>
          </div>

          <!-- TABLE -->
          <div style="overflow-x:auto;-webkit-overflow-scrolling:touch;overscroll-behavior-x:contain">
            <table style="width:100%;border-collapse:collapse;min-width:720px" id="vap-table">
              <thead>
                <tr style="background:var(--surface2);border-bottom:2px solid var(--border)">
                  <th class="no-print" style="padding:11px 8px;width:36px"></th>
                  <th style="padding:11px 20px;text-align:left;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--text-3)">Item / Keterangan</th>
                  <th style="padding:11px 16px;text-align:left;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--text-3)">Tanggal</th>
                  <th style="padding:11px 16px;text-align:left;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--text-3)">Qty</th>
                  <th style="padding:11px 16px;text-align:right;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--text-3)">Harga Sat.</th>
                  <th style="padding:11px 16px;text-align:right;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--text-3)">Total</th>
                  <th style="padding:11px 12px;text-align:center;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--text-3)">Kode VAP</th>
                </tr>
              </thead>
              <tbody>${rowsHtml||'<tr><td colspan="7">'+UI.empty({iconKey:'check', title:'Tidak ada tagihan belum lunas', desc:'Semua tagihan sudah lunas'})+'</td></tr>'}</tbody>
            </table>
          </div>

          <!-- FOOTER -->
          <div style="padding:14px 24px;border-top:1px solid var(--border);background:var(--surface2);display:flex;align-items:center;justify-content:space-between">
            <div style="display:flex;align-items:center;gap:8px">
              <div style="width:4px;height:4px;border-radius:50%;background:var(--text-3)"></div>
              <span style="font-size:11px;color:var(--text-3);font-style:italic">Seluruh transaksi telah dicek kebenarannya dan dapat dipertanggung jawabkan</span>
            </div>
            <span style="font-size:11px;color:var(--text-3);font-weight:600">${todayFmt}</span>
          </div>
        </div>
      `;
    }).catch(()=>{});
  }

  function printVAP() {
    const area = document.getElementById('vap-print-area');
    if (!area) { Notify.warning('Buka tab Vendor AP Payment terlebih dahulu'); return; }
    const MONTHS = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    const today  = new Date();
    const todayFmt = today.getDate()+' '+MONTHS[today.getMonth()]+' '+today.getFullYear();

    const printCSS = `
      @page { margin: 10mm 10mm; size: A4 landscape; }
      * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; box-sizing: border-box; overflow: visible !important; }
      body { margin:0; padding:0; font-family: 'Segoe UI', Arial, sans-serif; font-size: 10px; color: #111; background: white; width: 100%; }
      table { width: 100% !important; border-collapse: collapse; min-width: 0 !important; table-layout: auto; }
      .vap-vendor-row td { background: #f8f7ff !important; }
      thead tr { background: #f1f0ff !important; }
      th { padding: 7px 10px; font-size: 8px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; color: #555; border-bottom: 2px solid #e5e7eb; }
      td { vertical-align: middle; padding: 7px 10px; }
      .grad-header { background: linear-gradient(135deg,#1e1b4b 0%,#4338ca 50%,#7c3aed 100%) !important; color: white !important; padding: 16px 20px; }
      .no-print { display: none !important; }
      div { border-radius: 0 !important; }
    `;

    const cloneEl = area.cloneNode(true);
    // Remove decorative elements that won't print well
    cloneEl.querySelectorAll('[style*="position:absolute"]').forEach(d => d.remove());
    // Hapus overflow:hidden dan overflow-x:auto agar tidak clip di print
    cloneEl.querySelectorAll('[style]').forEach(el => {
      el.style.overflow  = 'visible';
      el.style.minWidth  = '';
      el.style.maxWidth  = '';
      el.style.borderRadius = '0';
    });
    // Hapus inline min-width dari table agar muat di halaman
    const tbl = cloneEl.querySelector('table');
    if (tbl) { tbl.style.width = '100%'; tbl.style.minWidth = '0'; }

    const dari   = document.getElementById('vap-dari')?.value   || '';
    const sampai = document.getElementById('vap-sampai')?.value || '';
    const fmtShort = d => { if(!d) return ''; const p=d.split('-'); return p[2]+'/'+p[1]+'/'+p[0]; };
    const periodeStr = dari||sampai ? (dari?fmtShort(dari):'…')+' – '+(sampai?fmtShort(sampai):'…') : 'Semua';

    const w = window.open('','_blank','width=900,height=700');
    if (!w) { Notify.error('Pop-up diblokir', 'Izinkan pop-up untuk mencetak'); return; }
    w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>VAP '+periodeStr+' — '+todayFmt+'</title><style>'+printCSS+'</style></head><body>');
    w.document.write(cloneEl.outerHTML);
    w.document.write('<script>setTimeout(()=>{window.print();},400);<\/script></body></html>');
    w.document.close();
  }


  /* ============= AP INLINE EDIT ============= */
  function _apKey(event) {
    const k   = event.key;
    const eid = event.target?.dataset?.eid;
    if (!eid) return;
    if (k === 'Enter')  { event.preventDefault(); APModule._apCommit(eid); }
    if (k === 'Escape') { event.preventDefault(); APModule._apCancel(eid); }
    if (k === 'Tab') {
      const tr = document.getElementById('ap-row-'+eid);
      if (!tr) return;
      const inputs = [...tr.querySelectorAll('input,select')];
      const idx = inputs.indexOf(event.target);
      if (!event.shiftKey && idx === inputs.length - 1) { event.preventDefault(); APModule._apCommit(eid); }
    }
  }

  function _apLoadLocks() {
    try { _apLocked = new Set(JSON.parse(localStorage.getItem(_AP_LOCK_KEY)||'[]')); } catch { _apLocked=new Set(); }
  }
  function _apSaveLocks() { localStorage.setItem(_AP_LOCK_KEY, JSON.stringify([..._apLocked])); }

  async function _apOutsideClick(e) {
    if (!_apEditId) return;
    if (document.getElementById('_val-popup')) return;
    // Ignore clicks on modal overlays or confirm dialogs
    if (e.target.closest('.modal-overlay,.modal-backdrop')) return;
    const tr = document.getElementById('ap-row-'+_apEditId);
    if (tr && !tr.contains(e.target)) {
      // Baris baru kosong → cancel. Cek nilai LIVE dari DOM (sama seperti
      // yang dibaca _apCommit via data-f), bukan row.keterangan yang baru
      // ter-update SETELAH _apCommit jalan — kalau pakai row.keterangan,
      // baris yang baru saja diisi malah ikut terhapus (bug yang sama
      // pernah terjadi di kas.js).
      const row = _ap.find(r => r.id === _apEditId);
      const liveKet = tr.querySelector('[data-f="keterangan"]')?.value || '';
      if (row && row._isNew && !liveKet.trim()) {
        _apCancel(_apEditId);
        return;
      }
      await _apCommit(_apEditId);
    }
  }

  async function apStartEdit(id) {
    if (_apLocked.has(id)) { _apLocked.delete(id); _apSaveLocks(); }
    if (_apEditId === id) return;
    if (_apEditId) {
      const ok = await _apCommit(_apEditId);
      if (!ok) return; // validasi gagal di baris sebelumnya — jangan pindah baris
    }
    _apEditId = id;
    const tr = document.getElementById('ap-row-'+id);
    if (!tr) return;
    const row = _ap.find(r=>r.id===id);
    if (!row) return;
    row._orig = JSON.stringify({tgl:row.tgl,supplier:row.supplier,keterangan:row.keterangan,qty:row.qty,satuan:row.satuan,hargaSatuan:row.hargaSatuan,total:row.total,terbayar:row.terbayar,tglBayar:row.tglBayar||row.tgl_bayar,status:row.status,jatuhTempo:row.jatuhTempo});
    tr.outerHTML = _apRowEdit(row);
    document.getElementById('ap-row-'+id)?.querySelector('input,select')?.focus();
    setTimeout(() => document.addEventListener('click', _apOutsideClick), 50);
  }

  async function _apCommitAndAdd(id) {
    if (!id) return;
    document.removeEventListener('click', _apOutsideClick);
    // Save current, then add new row
    const ok = await _apCommit(id);
    if (ok) apAddRow();
  }

  /** Return true kalau commit berhasil (atau tidak ada perubahan), false
   *  kalau validasi gagal (baris masih dalam mode edit, user harus
   *  melengkapi dulu atau klik Batal). */
  async function _apCommit(id) {
    if (!id) return true;
    document.removeEventListener('click', _apOutsideClick);
    const tr = document.getElementById('ap-row-'+id);
    if (!tr) { _apEditId=null; applyFilter(); return true; }
    const row = _ap.find(r=>r.id===id);
    if (!row) { _apEditId=null; applyFilter(); return true; }
    const g = f => { const el = tr.querySelector('[data-f="'+f+'"]'); return el ? el.value : null; };
    const ket = (g('keterangan') || row.keterangan || row.item || row.ket || '').trim();
    const sat = (g('satuan') || row.satuan || '').trim();
    const qty = Utils.parseNum(g('qty') || row.qty) || 0;
    const hs  = Utils.parseNum(g('hargaSatuan') || row.hargaSatuan || row.harga_satuan) || 0;

    // Validasi hanya untuk baris baru
    if (row._isNew) {
      const missing = [];
      if (!ket) missing.push('Nama Barang');
      if (!sat) missing.push('Jenis/Satuan');
      if (!qty) missing.push('Jumlah');
      if (!hs)  missing.push('Harga');
      if (missing.length) {
        Notify.warning('Lengkapi field: ' + missing.join(', '));
        setTimeout(() => document.addEventListener('click', _apOutsideClick), 50);
        return false;
      }
    }

    const newStatus = g('status') || row.status || 'LUNAS';
    const newTglBayar = g('tglBayar') || row.tglBayar || row.tgl_bayar || '';
    if (newStatus === 'LUNAS' && !newTglBayar) {
      Notify.warning('Isi tanggal bayar terlebih dahulu sebelum ubah ke LUNAS');
      const tglEl = tr.querySelector('[data-f="tglBayar"]');
      if (tglEl) tglEl.focus();
      setTimeout(() => document.addEventListener('click', _apOutsideClick), 50);
      return false;
    }
    Object.assign(row, {
      tgl: g('tgl') || row.tgl,
      supplier: g('supplier') || row.supplier,
      keterangan: ket, item: ket, qty, satuan: sat,
      hargaSatuan: hs, total: qty && hs ? qty*hs : (Utils.parseNum(g('total') || row.total) || 0),
      terbayar: Utils.parseNum(g('terbayar') || row.terbayar) || 0,
      tglBayar: newTglBayar, tgl_bayar: newTglBayar,
      status: newStatus,
      jatuhTempo: g('jatuhTempo') || row.jatuhTempo,
    });
    const origData = row._orig ? JSON.parse(row._orig) : null;
    delete row._orig;
    delete row._isNew;
    if (origData) {
      UndoRedo.push('ap', {
        id, before: origData, after: {...row},
        save: async (data) => { const r = _ap.find(x=>x.id===id); if(r) { Object.assign(r,data); await DB.saveAP({...r}); } },
        render: () => applyFilter()
      });
    }
    _apEditId = null;
    try {
      await DB.saveAP(row);
      const logType = row._wasNew ? 'add_ap' : 'edit_ap';
      DB.logActivity({type:logType, detail:(row._wasNew?'AP baru: ':'Edit AP: ')+(row.keterangan||id), rowId:id,
        snapshot:{before:origData, after:{id,tgl:row.tgl,supplier:row.supplier,keterangan:row.keterangan,qty:row.qty,satuan:row.satuan,hargaSatuan:row.hargaSatuan,total:row.total,status:row.status}}});
      // Update tooltip cache supaya fresh tanpa reload
      const _cu = (typeof Auth !== 'undefined' && Auth.currentUser()) ? (Auth.currentUser().username || Auth.currentUser().nama) : 'me';
      _lastEditMap[id] = { by: _cu, at: new Date().toISOString(), ts: Date.now(), type: logType };
      if (!_apEditId) applyFilter();
      Notify.success('AP disimpan!');
    } catch(e) { Notify.error('Gagal', e.message); }
    return true;
  }

  function _apCancel(id) {
    document.removeEventListener('click', _apOutsideClick);
    document.getElementById('_val-popup')?.remove();
    const row = _ap.find(r=>r.id===id);
    // Baris baru: Esc selalu cancel (hapus dari local + DB), terlepas dari apa yg sudah diketik
    if (row && row._isNew) {
      _apEditId = null;
      _ap = _ap.filter(r => r.id !== id);
      DB.deleteAP(id).catch(() => {});
      applyFilter();
      Notify.info('Baris baru dibatalkan');
      return;
    }
    _apEditId = null;
    if (row && row._orig) { const orig=JSON.parse(row._orig); Object.keys(orig).forEach(k=>{ row[k]=orig[k]; }); delete row._orig; }
    applyFilter();
  }

  async function _apQuickSave(id, field, value, el) {
    const row = _ap.find(r => r.id === id);
    if (!row) return;
    if (field === 'status' && value === 'LUNAS' && !(row.tglBayar || row.tgl_bayar)) {
      Notify.warning('Isi tanggal bayar terlebih dahulu sebelum ubah ke LUNAS');
      if (el) el.value = _st(row);
      const tr = document.getElementById('ap-row-' + id);
      const tglInput = tr?.querySelector('input[type="date"]');
      if (tglInput) { tglInput.focus(); tglInput.showPicker?.(); }
      return;
    }
    const prevVal = row[field];
    const prevTglBayar = row.tgl_bayar;
    row[field] = value;
    if (field === 'tglBayar') row.tgl_bayar = value;
    try {
      await DB.saveAP({...row});
      const _cu = (typeof Auth !== 'undefined' && Auth.currentUser?.()) ? (Auth.currentUser().username || Auth.currentUser().nama) : 'me';
      _lastEditMap[id] = { by: _cu, at: new Date().toISOString(), ts: Date.now(), type: 'edit_ap' };
      Notify.success('Tersimpan');
      applyFilter();
    } catch(e) {
      row[field] = prevVal;
      row.tgl_bayar = prevTglBayar;
      if (el) el.value = prevVal;
      Notify.error('Gagal', e.message);
    }
  }

  function _apRowEdit(r) {
    const supOpts = _suppliers.map(s=>'<option value="'+Utils.esc(s.nama)+'" '+(r.supplier===s.nama?'selected':'')+'>'+Utils.esc(s.nama)+'</option>').join('');
    const curSt   = _st(r);
    const stOpts  = ['BELUM','LUNAS'].map(s=>'<option value="'+s+'" '+(curSt===s?'selected':'')+'>'+s+'</option>').join('');
    const eid = (r.id||'').replace(/'/g,'');
    const inp = (f,v,t,ex) => '<input data-f="'+f+'" data-eid="'+eid+'" type="'+(t||'text')+'" value="'+Utils.esc(v===0?0:v||'')+'" '+(ex||'')+' style="width:100%;border:none;outline:none;background:transparent;padding:0 4px;font-size:12px;font-family:inherit" onkeydown="APModule._apKey(event)">';
    const p = 'padding:6px 8px;';
    return '<tr id="ap-row-'+eid+'" style="background:rgba(99,102,241,.06);outline:2px solid var(--primary);outline-offset:-1px">'
      +'<td style="'+p+'text-align:center"><div style="display:flex;gap:2px;justify-content:center">'
        +'<button onclick="event.stopPropagation();APModule._apCommit(\''+eid+'\')" style="width:20px;height:20px;border-radius:4px;border:1px solid #10b981;background:rgba(16,185,129,.1);cursor:pointer;color:#10b981;font-size:11px;display:flex;align-items:center;justify-content:center" title="Simpan">'+Icons.use('check',{size:11})+'</button>'
        +'<button onclick="event.stopPropagation();APModule._apCancel(\''+eid+'\')" style="width:20px;height:20px;border-radius:4px;border:1px solid var(--border);background:transparent;cursor:pointer;color:var(--text-3);font-size:11px;display:flex;align-items:center;justify-content:center" title="Batal">'+Icons.use('x',{size:11})+'</button>'
      +'</div></td>'
      +'<td style="'+p+'">'+inp('tgl',r.tgl,'date')+'</td>'
      +'<td style="'+p+'"><select data-f="supplier" data-eid="'+eid+'" onkeydown="APModule._apKey(event)" style="width:100%;border:none;outline:none;background:transparent;font-size:12px;padding:0 4px">'+supOpts+'</select></td>'
      +'<td style="'+p+'">'+inp('keterangan',r.keterangan||r.item||r.ket||'')+'</td>'
      +'<td style="'+p+'">'+inp('qty',r.qty,'text','inputmode="decimal" style="text-align:right"')+'</td>'
      +'<td style="'+p+'">'+inp('satuan',r.satuan)+'</td>'
      +'<td style="'+p+'">'+inp('hargaSatuan',r.hargaSatuan,'text','inputmode="decimal"')+'</td>'
      +'<td style="'+p+'">'+inp('total',r.total,'text','inputmode="decimal"')+'</td>'
      +'<td style="'+p+'">'+inp('tglBayar',r.tglBayar||r.tgl_bayar||'','date')+'</td>'
      +'<td style="'+p+'"><select data-f="status" data-eid="'+eid+'" onkeydown="APModule._apKey(event)" style="width:100%;border:none;outline:none;background:transparent;font-size:11px;font-weight:700;padding:0 4px">'+stOpts+'</select></td>'
      +'<td style="'+p+'"></td>'
      +'<td style="'+p+'"></td>'
      +'</tr>';
  }

  async function apAddRow() {
    if (_apEditId) {
      const ok = await _apCommit(_apEditId);
      if (!ok) return; // validasi baris sebelumnya masih gagal, jangan buka baris baru
    }
    const today = new Date().toISOString().split('T')[0];
    const newRow = {
      id: Utils.uid(), _isNew: true,
      tgl:today, supplier:'', keterangan:'', qty:0, satuan:'Pcs', hargaSatuan:0, total:0, terbayar:0, status:'BELUM', jatuhTempo:'',
    };
    // Tampil instan tanpa nunggu DB — baru benar2 tersimpan saat _apCommit
    // pertama kali berhasil. Baris yang dibatalkan sebelum terisi tidak
    // pernah menyentuh DB sama sekali (lihat _apCancel/_apOutsideClick).
    _ap.unshift(newRow);
    applyFilter();
    requestAnimationFrame(() => requestAnimationFrame(() => apStartEdit(newRow.id)));
  }


  function _fmtJt(n) {
    if (!n) return '<span style="font-family:var(--font-mono)">Rp 0</span>';
    if (n >= 1e9) return '<span style="font-family:var(--font-mono)">Rp '
      + Math.round(n/1e9).toLocaleString('id')
      + '<sup style="font-size:9px;font-weight:400;color:var(--text-3);font-family:inherit">M</sup></span>';
    if (n >= 1e6) return '<span style="font-family:var(--font-mono)">Rp '
      + Math.round(n/1e6).toLocaleString('id')
      + '<sup style="font-size:9px;font-weight:400;color:var(--text-3);font-family:inherit">jt</sup></span>';
    if (n >= 1e3) return '<span style="font-family:var(--font-mono)">Rp '
      + Math.round(n/1e3).toLocaleString('id')
      + '<sup style="font-size:9px;font-weight:400;color:var(--text-3);font-family:inherit">rb</sup></span>';
    return '<span style="font-family:var(--font-mono)">' + Utils.formatRupiah(n) + '</span>';
  }

  /* ============= AP SUMMARY PER SUPPLIER ============= */
  async function renderSummaryAP() {
    const page = document.getElementById('ap-tab-summary');
    if (!page) return;
    page.innerHTML = `
      <div style="padding:var(--s4) 0">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:var(--s3);margin-bottom:var(--s5)">
          ${[1,2,3,4].map(()=>Utils.skeletonCard?.({height:'72px'}) || '<div class="skeleton" style="height:72px;border-radius:var(--r-md)"></div>').join('')}
        </div>
        <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-md);overflow:hidden">
          <table class="table" style="font-size:12px"><tbody>${Utils.skeletonRows?.(5, 6) || ''}</tbody></table>
        </div>
      </div>`;

    const raw = await DB.getAP();
    if (!Array.isArray(raw)) { page.innerHTML = '<div style="padding:40px;text-align:center;color:var(--danger)">Gagal memuat data</div>'; return; }

    // Flatten data field
    const data = raw.map(r => { const f={...r}; if(r.data&&typeof r.data==='object') Object.assign(f,r.data); return f; });

    // --- Aggregate per vendor + per item (no vendor) ---
    // Separation: entry dengan vendor field jelas → vendor map.
    // Entry tanpa vendor (utilities, periode, dll) → item map by keterangan.
    const vendorMap = {};
    const itemMap = {};
    data.forEach(r => {
      const vendorName = String(r.vendor || r.supplier_nama || r.supplier || '').trim();
      const bln = (r.tgl_transaksi||r.tgl||'').substring(0,7);
      const total = r.total || 0;
      const paid = _isLunas(r) ? total : 0;
      const unpaid = total - paid;

      if (vendorName) {
        if (!vendorMap[vendorName]) vendorMap[vendorName] = { vendor:vendorName, count:0, total:0, paid:0, unpaid:0, bulanData:{} };
        vendorMap[vendorName].count++;
        vendorMap[vendorName].total += total;
        vendorMap[vendorName].paid += paid;
        vendorMap[vendorName].unpaid += unpaid;
        if (bln) vendorMap[vendorName].bulanData[bln] = (vendorMap[vendorName].bulanData[bln]||0) + total;
      } else {
        // No vendor — group by item/keterangan (truncate long descriptions)
        const itemRaw = String(r.keterangan || r.item || 'Tanpa Keterangan').trim();
        const itemKey = itemRaw.length > 60 ? itemRaw.substring(0, 57) + '…' : itemRaw;
        if (!itemMap[itemKey]) itemMap[itemKey] = { item:itemKey, count:0, total:0, paid:0, unpaid:0 };
        itemMap[itemKey].count++;
        itemMap[itemKey].total += total;
        itemMap[itemKey].paid += paid;
        itemMap[itemKey].unpaid += unpaid;
      }
    });
    const vendors = Object.values(vendorMap).sort((a,b) => b.total - a.total);
    const items = Object.values(itemMap).sort((a,b) => b.total - a.total);
    const vendorTotal = vendors.reduce((s,v) => s + v.total, 0);
    const itemTotal = items.reduce((s,i) => s + i.total, 0);

    // --- Aggregate per bulan ---
    const bulanMap = {};
    data.forEach(r => {
      const bln = (r.tgl_transaksi||r.tgl||'').substring(0,7);
      if (!bln) return;
      if (!bulanMap[bln]) bulanMap[bln] = { bulan:bln, count:0, total:0, paid:0, vendors:new Set() };
      bulanMap[bln].count++;
      bulanMap[bln].total += (r.total||0);
      if (_isLunas(r)) bulanMap[bln].paid += (r.total||0);
      bulanMap[bln].vendors.add(r.vendor||'?');
    });
    const bulans = Object.values(bulanMap).sort((a,b) => a.bulan.localeCompare(b.bulan));

    // --- Grand totals ---
    const grandTotal  = data.reduce((s,r)=>s+(r.total||0),0);
    const grandPaid   = data.filter(r=>_isLunas(r)).reduce((s,r)=>s+(r.total||0),0);
    const grandUnpaid = grandTotal - grandPaid;
    const grandCount  = data.length;
    const lunasCnt    = data.filter(r=>_isLunas(r)).length;

    // Bulan names
    const MONTHS = ['','JAN','FEB','MAR','APR','MEI','JUN','JUL','AGS','SEP','OKT','NOV','DES'];
    const fmtBln = (b) => { const p=b.split('-'); return MONTHS[parseInt(p[1])]||b; };
    const fmtRp  = (v) => v>=1e9 ? (v/1e9).toFixed(1)+'M' : v>=1e6 ? (v/1e6).toFixed(1)+'jt' : v>=1e3 ? (v/1e3).toFixed(0)+'rb' : String(v);
    const fmtFull = (v) => 'Rp '+Number(v).toLocaleString('id-ID');
    const pct = (a,b) => b>0 ? Math.round(a/b*100) : 0;

    // Bar chart for vendor
    const maxV = Math.max(...vendors.map(v=>v.total), 1);
    const VENDOR_COLORS = ['#6366f1','#10b981','#f59e0b','#ec4899','#3b82f6','#ef4444','#8b5cf6'];

    page.innerHTML = `
      <style>
        @media(max-width:880px){
          .ap-summary-grid{grid-template-columns:1fr !important}
        }
      </style>
      <!-- Download Button -->
      <div style="display:flex;justify-content:flex-end;margin-bottom:16px">
        <button onclick="APModule.openDownloadModal()" style="display:flex;align-items:center;gap:8px;padding:9px 18px;border-radius:10px;border:1.5px solid var(--primary);background:var(--primary);color:#fff;font-size:12px;font-weight:700;cursor:pointer;transition:all .15s"
          onmouseover="this.style.opacity='.85'" onmouseout="this.style.opacity='1'">
          &#8595; Download Laporan
        </button>
      </div>
      <!-- Summary Header Cards -->
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:16px;margin-bottom:24px">
        <div style="background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:16px;padding:20px;color:#fff;box-shadow:0 1px 4px rgba(0,0,0,.08)">
          <div style="font-size:11px;opacity:.8;font-weight:600;text-transform:uppercase;letter-spacing:.05em">Total AP</div>
          <div style="font-size:22px;font-weight:800;margin:6px 0">${fmtRp(grandTotal)}</div>
          <div style="font-size:12px;opacity:.8">${grandCount} transaksi</div>
        </div>
        <div style="background:linear-gradient(135deg,#10b981,#059669);border-radius:16px;padding:20px;color:#fff;box-shadow:0 1px 4px rgba(0,0,0,.08)">
          <div style="font-size:11px;opacity:.8;font-weight:600;text-transform:uppercase;letter-spacing:.05em">Sudah Dibayar</div>
          <div style="font-size:22px;font-weight:800;margin:6px 0">${fmtRp(grandPaid)}</div>
          <div style="font-size:12px;opacity:.8">${lunasCnt} transaksi lunas</div>
        </div>
        <div style="background:linear-gradient(135deg,#ef4444,#dc2626);border-radius:16px;padding:20px;color:#fff;box-shadow:0 1px 4px rgba(0,0,0,.08)">
          <div style="font-size:11px;opacity:.8;font-weight:600;text-transform:uppercase;letter-spacing:.05em">Sisa Hutang</div>
          <div style="font-size:22px;font-weight:800;margin:6px 0">${fmtRp(grandUnpaid)}</div>
          <div style="font-size:12px;opacity:.8">${grandCount-lunasCnt} belum lunas</div>
        </div>
        <div style="background:linear-gradient(135deg,#f59e0b,#d97706);border-radius:16px;padding:20px;color:#fff;box-shadow:0 1px 4px rgba(0,0,0,.08)">
          <div style="font-size:11px;opacity:.8;font-weight:600;text-transform:uppercase;letter-spacing:.05em">Persentase Lunas</div>
          <div style="font-size:22px;font-weight:800;margin:6px 0">${pct(grandPaid,grandTotal)}%</div>
          <div style="font-size:12px;opacity:.8;background:rgba(255,255,255,.2);border-radius:20px;height:6px;margin-top:8px"><div style="background:#fff;height:6px;border-radius:20px;width:${pct(grandPaid,grandTotal)}%"></div></div>
        </div>
      </div>

      <!-- Main content 2 columns -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:20px" class="ap-summary-grid">
        <!-- Per Vendor Chart -->
        <div style="background:var(--surface2);border-radius:14px;padding:20px;border:.5px solid var(--border);box-shadow:0 1px 4px rgba(0,0,0,.08)">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;flex-wrap:wrap;gap:8px">
            <div style="font-size:13px;font-weight:700;color:var(--text);display:flex;align-items:center;gap:5px">${Icons.use('bar-chart',{size:13})} AP per Vendor</div>
            <div style="font-size:10px;color:var(--text-3)">${vendors.length} vendor · ${fmtFull(vendorTotal)}</div>
          </div>
          ${vendors.length === 0 ? `<div style="text-align:center;padding:24px;color:var(--text-3);font-size:12px">Belum ada AP dengan vendor</div>` : ''}
          <div style="max-height:520px;overflow-y:auto;padding-right:4px">
          ${vendors.map((v,i) => `
            <div style="margin-bottom:14px;padding:6px;border-radius:8px;cursor:pointer;transition:background .15s"
              onclick="APModule._openSummaryDetail('vendor', ${JSON.stringify(v.vendor).replace(/"/g,'&quot;')})"
              onmouseover="this.style.background='var(--surface3)'"
              onmouseout="this.style.background=''"
              title="Klik untuk lihat detail transaksi ${Utils.esc(v.vendor)}">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;gap:8px">
                <div style="font-size:12px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${Utils.esc(v.vendor)}</div>
                <div style="font-size:11px;color:var(--text-3);white-space:nowrap;flex-shrink:0">${v.count}x · ${fmtRp(v.total)}</div>
              </div>
              <div style="background:var(--surface3);border-radius:6px;height:8px;overflow:hidden">
                <div style="background:${VENDOR_COLORS[i%VENDOR_COLORS.length]};height:8px;border-radius:6px;width:${pct(v.total,maxV)}%;transition:width .5s"></div>
              </div>
              <div style="display:flex;gap:8px;margin-top:4px;flex-wrap:wrap">
                <span style="font-size:10px;color:#10b981">${Icons.use('check',{size:9})} ${fmtRp(v.paid)}</span>
                ${v.unpaid>0?'<span style="font-size:10px;color:#ef4444">'+Icons.use('alert-triangle',{size:9})+' '+fmtRp(v.unpaid)+'</span>':''}
              </div>
            </div>
          `).join('')}
          </div>
        </div>

        <!-- Per Bulan Table -->
        <div style="background:var(--surface2);border-radius:14px;padding:20px;border:.5px solid var(--border);box-shadow:0 1px 4px rgba(0,0,0,.08)">
          <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:16px;display:flex;align-items:center;gap:5px">${Icons.use('calendar',{size:13})} AP per Bulan</div>
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead>
              <tr style="border-bottom:1px solid var(--border)">
                <th style="text-align:left;padding:6px 8px;color:var(--text-3);font-weight:600;font-size:10px;text-transform:uppercase">Bulan</th>
                <th style="text-align:right;padding:6px 8px;color:var(--text-3);font-weight:600;font-size:10px;text-transform:uppercase">Transaksi</th>
                <th style="text-align:right;padding:6px 8px;color:var(--text-3);font-weight:600;font-size:10px;text-transform:uppercase">Total AP</th>
                <th style="text-align:right;padding:6px 8px;color:var(--text-3);font-weight:600;font-size:10px;text-transform:uppercase">Lunas</th>
              </tr>
            </thead>
            <tbody>
              ${bulans.map(b => `
                <tr style="border-bottom:.5px solid var(--border-light);cursor:pointer;transition:background .15s"
                  onclick="APModule._openSummaryDetail('bulan','${b.bulan}')"
                  onmouseover="this.style.background='var(--surface3)'"
                  onmouseout="this.style.background=''"
                  title="Klik untuk lihat detail transaksi bulan ${fmtBln(b.bulan)} ${b.bulan.split('-')[0]}">
                  <td style="padding:8px;font-weight:600">${fmtBln(b.bulan)} ${b.bulan.split('-')[0]}</td>
                  <td style="padding:8px;text-align:right;color:var(--text-3)">${b.count}</td>
                  <td style="padding:8px;text-align:right;font-weight:600">${fmtRp(b.total)}</td>
                  <td style="padding:8px;text-align:right">
                    <div style="background:var(--surface3);border-radius:10px;height:4px;width:60px;margin-left:auto">
                      <div style="background:#10b981;height:4px;border-radius:10px;width:${pct(b.paid,b.total)}%"></div>
                    </div>
                    <div style="font-size:10px;color:var(--text-3);margin-top:2px">${pct(b.paid,b.total)}%</div>
                  </td>
                </tr>
              `).join('')}
              <tr style="border-top:2px solid var(--border);font-weight:700;background:var(--surface3)">
                <td style="padding:8px">TOTAL</td>
                <td style="padding:8px;text-align:right">${grandCount}</td>
                <td style="padding:8px;text-align:right;color:var(--primary)">${fmtRp(grandTotal)}</td>
                <td style="padding:8px;text-align:right;color:#10b981">${pct(grandPaid,grandTotal)}%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- AP per Item / Tanpa Vendor (utilities, periode-based, dsb) -->
      ${items.length > 0 ? `
      <div style="background:var(--surface2);border-radius:14px;padding:20px;border:.5px solid var(--border);box-shadow:0 1px 4px rgba(0,0,0,.08);margin-bottom:20px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;flex-wrap:wrap;gap:8px">
          <div>
            <div style="font-size:13px;font-weight:700;color:var(--text);display:flex;align-items:center;gap:5px">${Icons.use('package',{size:13})} AP Tanpa Vendor (Item / Utilities)</div>
            <div style="font-size:10px;color:var(--text-3);margin-top:2px;font-style:italic">Entry yg tidak punya vendor jelas — biasanya gas/listrik/air/sewa/dll. Edit AP untuk tambah vendor.</div>
          </div>
          <div style="font-size:10px;color:var(--text-3)">${items.length} item · ${fmtFull(itemTotal)}</div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px">
          ${items.slice(0, 12).map((it, i) => `
            <div style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:12px;cursor:pointer;transition:transform .15s,box-shadow .15s"
              onclick="APModule._openSummaryDetail('item', ${JSON.stringify(it.item).replace(/"/g,'&quot;')})"
              onmouseover="this.style.transform='translateY(-1px)';this.style.boxShadow='0 2px 8px rgba(0,0,0,.06)'"
              onmouseout="this.style.transform='';this.style.boxShadow=''"
              title="Klik untuk lihat detail transaksi">
              <div style="font-size:12px;font-weight:600;color:var(--text);margin-bottom:6px;line-height:1.3;min-height:32px">${Utils.esc(it.item)}</div>
              <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px">
                <div style="font-size:11px;color:var(--text-3)">${it.count}× transaksi</div>
                <div style="font-size:14px;font-weight:800;font-family:var(--font-mono);color:var(--text)">${fmtRp(it.total)}</div>
              </div>
              <div style="background:var(--surface3);border-radius:4px;height:5px;overflow:hidden">
                <div style="background:#10b981;height:5px;border-radius:4px;width:${pct(it.paid,it.total)}%"></div>
              </div>
              <div style="display:flex;justify-content:space-between;margin-top:4px;font-size:9px">
                <span style="color:#10b981">${Icons.use('check',{size:9})} ${fmtRp(it.paid)}</span>
                ${it.unpaid>0?'<span style="color:#ef4444">'+Icons.use('alert-triangle',{size:9})+' '+fmtRp(it.unpaid)+'</span>':'<span style="color:var(--text-3)">lunas</span>'}
              </div>
            </div>
          `).join('')}
        </div>
        ${items.length > 12 ? `<div style="text-align:center;margin-top:10px;font-size:10px;color:var(--text-3)">+${items.length - 12} item lain di tabel detail bawah</div>` : ''}
      </div>` : ''}

      <!-- Detail tabel per vendor -->
      <div style="background:var(--surface2);border-radius:14px;padding:20px;border:.5px solid var(--border)">
        <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:16px;display:flex;align-items:center;gap:5px">${Icons.use('clipboard',{size:13})} Detail AP per Vendor & Bulan</div>
        <div style="overflow-x:auto">
          <table style="width:100%;border-collapse:collapse;font-size:12px;min-width:600px">
            <thead>
              <tr style="background:var(--surface3);border-radius:8px">
                <th style="text-align:left;padding:10px 12px;font-size:10px;font-weight:700;text-transform:uppercase;color:var(--text-3)">Vendor / Supplier</th>
                <th style="text-align:right;padding:10px 12px;font-size:10px;font-weight:700;text-transform:uppercase;color:var(--text-3)">Transaksi</th>
                ${bulans.map(b=>'<th style="text-align:right;padding:10px 12px;font-size:10px;font-weight:700;text-transform:uppercase;color:var(--text-3)">'+fmtBln(b.bulan)+'</th>').join('')}
                <th style="text-align:right;padding:10px 12px;font-size:10px;font-weight:700;text-transform:uppercase;color:var(--text-3)">Total</th>
              </tr>
            </thead>
            <tbody>
              ${vendors.map((v,vi) => {
                const vEscJson = JSON.stringify(v.vendor).replace(/"/g,'&quot;');
                return `
                <tr style="border-bottom:.5px solid var(--border-light)">
                  <td style="padding:10px 12px;font-weight:600;cursor:pointer"
                      onclick="APModule._openSummaryDetail('vendor', ${vEscJson})"
                      onmouseover="this.style.background='var(--surface3)'" onmouseout="this.style.background=''"
                      title="Klik untuk detail vendor ${Utils.esc(v.vendor)}">
                    <div style="display:flex;align-items:center;gap:8px">
                      <div style="width:8px;height:8px;border-radius:50%;background:${VENDOR_COLORS[vi%VENDOR_COLORS.length]};flex-shrink:0"></div>
                      ${Utils.esc(v.vendor)}
                    </div>
                  </td>
                  <td style="padding:10px 12px;text-align:right;color:var(--text-3)">${v.count}</td>
                  ${bulans.map(b=>{
                    const cellVal = v.bulanData[b.bulan];
                    if (!cellVal) return '<td style="padding:10px 12px;text-align:right;color:var(--text-3);font-family:var(--font-mono)">-</td>';
                    return `<td style="padding:10px 12px;text-align:right;color:var(--text-3);font-family:var(--font-mono);cursor:pointer;transition:background .15s"
                      onclick="APModule._openSummaryDetail('vendor-bulan', ${vEscJson}, '${b.bulan}')"
                      onmouseover="this.style.background='var(--surface3)';this.style.color='var(--primary)'"
                      onmouseout="this.style.background='';this.style.color='var(--text-3)'"
                      title="Klik untuk detail">${fmtRp(cellVal)}</td>`;
                  }).join('')}
                  <td style="padding:10px 12px;text-align:right;font-weight:700;color:var(--primary)">${fmtRp(v.total)}</td>
                </tr>
              `;}).join('')}
              <tr style="border-top:2px solid var(--border);font-weight:700;background:var(--surface3)">
                <td style="padding:10px 12px">TOTAL</td>
                <td style="padding:10px 12px;text-align:right">${grandCount}</td>
                ${bulans.map(b=>'<td style="padding:10px 12px;text-align:right;font-weight:700;color:var(--primary)">'+fmtRp(b.total)+'</td>').join('')}
                <td style="padding:10px 12px;text-align:right;font-weight:700;color:var(--primary)">${fmtRp(grandTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }


  function reArrangeAP() { _ap.sort((a,b)=>((b.tgl_transaksi||b.tgl||'')).localeCompare((a.tgl_transaksi||a.tgl||''))); _apPage=1; applyFilter(); Notify.success('Data diurutkan berdasarkan tanggal'); }

  /* ── Summary Detail Popup ── Klik vendor/bulan/item/cell di summary
     buka modal dengan list transaksi terkait. */
  function _openSummaryDetail(scope, arg1, arg2) {
    const data = (_ap||[]).map(r => { const f={...r}; if(r.data&&typeof r.data==='object') Object.assign(f,r.data); return f; });
    let filtered = [];
    let title = '';
    if (scope === 'vendor') {
      const v = String(arg1||'');
      filtered = data.filter(r => String(r.vendor||r.supplier_nama||r.supplier||'').trim() === v);
      title = Icons.use('briefcase',{size:15}) + ' ' + Utils.esc(v);
    } else if (scope === 'bulan') {
      const b = String(arg1||'');
      filtered = data.filter(r => (r.tgl_transaksi||r.tgl||'').substring(0,7) === b);
      const MONTHS = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
      const [y,m] = b.split('-');
      title = Icons.use('calendar',{size:15}) + ' ' + (MONTHS[parseInt(m)]||m) + ' ' + Utils.esc(y);
    } else if (scope === 'item') {
      const itLabel = String(arg1||'');
      filtered = data.filter(r => {
        const vendorName = String(r.vendor||r.supplier_nama||r.supplier||'').trim();
        if (vendorName) return false; // hanya entries tanpa vendor
        const itemRaw = String(r.keterangan||r.item||'Tanpa Keterangan').trim();
        const itemKey = itemRaw.length > 60 ? itemRaw.substring(0,57)+'…' : itemRaw;
        return itemKey === itLabel;
      });
      title = Icons.use('package',{size:15}) + ' ' + Utils.esc(itLabel);
    } else if (scope === 'vendor-bulan') {
      const v = String(arg1||''); const b = String(arg2||'');
      filtered = data.filter(r =>
        String(r.vendor||r.supplier_nama||r.supplier||'').trim() === v &&
        (r.tgl_transaksi||r.tgl||'').substring(0,7) === b
      );
      const MONTHS = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agt','Sep','Okt','Nov','Des'];
      const [y,m] = b.split('-');
      title = Icons.use('briefcase',{size:15}) + ' ' + Utils.esc(v) + ' · ' + (MONTHS[parseInt(m)]||m) + ' ' + Utils.esc(y);
    } else return;

    filtered.sort((a,b)=> (a.tgl_transaksi||a.tgl||'').localeCompare(b.tgl_transaksi||b.tgl||''));
    const totalAll = filtered.reduce((s,r)=>s+(r.total||0),0);
    const totalPaid = filtered.filter(r=>_isLunas(r)).reduce((s,r)=>s+(r.total||0),0);
    const totalUnpaid = totalAll - totalPaid;
    const lunasCnt = filtered.filter(r=>_isLunas(r)).length;
    const fmtRp = (v) => 'Rp ' + Number(v||0).toLocaleString('id-ID');
    const fmtTgl = (t) => t ? t.split('-').reverse().join('-') : '-';

    const body = filtered.length === 0
      ? `<div style="text-align:center;padding:32px;color:var(--text-3)">Tidak ada transaksi</div>`
      : `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin-bottom:16px">
          <div style="background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:10px">
            <div style="font-size:9px;color:var(--text-3);letter-spacing:.04em;font-weight:700">TOTAL</div>
            <div style="font-size:14px;font-weight:800;font-family:var(--font-mono);color:var(--text)">${fmtRp(totalAll)}</div>
            <div style="font-size:10px;color:var(--text-3)">${filtered.length} transaksi</div>
          </div>
          <div style="background:rgba(16,185,129,.08);border:1px solid rgba(16,185,129,.3);border-radius:8px;padding:10px">
            <div style="font-size:9px;color:#10b981;letter-spacing:.04em;font-weight:700">LUNAS</div>
            <div style="font-size:14px;font-weight:800;font-family:var(--font-mono);color:#10b981">${fmtRp(totalPaid)}</div>
            <div style="font-size:10px;color:var(--text-3)">${lunasCnt} transaksi</div>
          </div>
          <div style="background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.3);border-radius:8px;padding:10px">
            <div style="font-size:9px;color:#ef4444;letter-spacing:.04em;font-weight:700">SISA HUTANG</div>
            <div style="font-size:14px;font-weight:800;font-family:var(--font-mono);color:#ef4444">${fmtRp(totalUnpaid)}</div>
            <div style="font-size:10px;color:var(--text-3)">${filtered.length-lunasCnt} belum</div>
          </div>
        </div>
        <div style="max-height:420px;overflow-y:auto;border:1px solid var(--border);border-radius:8px">
          <table style="width:100%;border-collapse:collapse;font-size:11px">
            <thead style="position:sticky;top:0;background:var(--surface2);z-index:1">
              <tr style="border-bottom:1px solid var(--border)">
                <th style="text-align:left;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">Tgl</th>
                <th style="text-align:left;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">${scope==='vendor'||scope==='vendor-bulan'?'Item / Keterangan':'Vendor'}</th>
                <th style="text-align:left;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">${scope==='vendor'||scope==='vendor-bulan'?'':'Keterangan'}</th>
                <th style="text-align:right;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">Total</th>
                <th style="text-align:center;padding:8px 10px;font-size:9px;text-transform:uppercase;color:var(--text-3);font-weight:700">Status</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((r,i) => {
                const isLunas = _isLunas(r);
                const statusBadge = isLunas
                  ? '<span style="background:rgba(16,185,129,.15);color:#10b981;padding:2px 7px;border-radius:10px;font-size:9px;font-weight:700">LUNAS</span>'
                  : '<span style="background:rgba(239,68,68,.12);color:#ef4444;padding:2px 7px;border-radius:10px;font-size:9px;font-weight:700">BELUM</span>';
                const vName = String(r.vendor||r.supplier_nama||r.supplier||'-').trim() || '-';
                const ket = String(r.keterangan||r.item||'-').trim() || '-';
                return `<tr style="border-bottom:.5px solid var(--border-light);background:${i%2?'var(--surface)':'transparent'}">
                  <td style="padding:7px 10px;font-family:var(--font-mono);font-size:10px;white-space:nowrap;color:var(--text-2)">${fmtTgl(r.tgl_transaksi||r.tgl)}</td>
                  <td style="padding:7px 10px;color:var(--text)">${Utils.esc(scope==='vendor'||scope==='vendor-bulan' ? ket : vName)}</td>
                  <td style="padding:7px 10px;color:var(--text-3);font-size:10px">${Utils.esc(scope==='vendor'||scope==='vendor-bulan' ? '' : ket)}</td>
                  <td style="padding:7px 10px;text-align:right;font-family:var(--font-mono);font-weight:600">${fmtRp(r.total||0)}</td>
                  <td style="padding:7px 10px;text-align:center">${statusBadge}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`;

    Modal.open({
      id: 'ap-summary-detail',
      title: title,
      size: 'modal-lg',
      body,
      footer: `<button class="btn btn-ghost" onclick="Modal.close('ap-summary-detail')">Tutup</button>`,
    });
  }

  /* ── Download Laporan AP ─────────────────────────── */
  function openDownloadModal() {
    const data = (_ap||[]).map(r => { const f={...r}; if(r.data&&typeof r.data==='object') Object.assign(f,r.data); return f; });
    const allVendors = [...new Set(data.map(r => String(r.vendor||r.supplier_nama||r.supplier||'').trim()).filter(Boolean))].sort();
    const allYears   = [...new Set(data.map(r => (r.tgl_transaksi||r.tgl||'').substring(0,4)).filter(Boolean))].sort((a,b)=>b-a);
    const allMonths  = [...new Set(data.map(r => (r.tgl_transaksi||r.tgl||'').substring(0,7)).filter(Boolean))].sort((a,b)=>b.localeCompare(a));
    const MONTHS_ID  = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    const mid = 'ap-download-modal';

    const vendorChks = allVendors.map(v =>
      `<label style="display:flex;align-items:center;gap:8px;padding:5px 0;cursor:pointer;border-bottom:.5px solid var(--border-light)">
        <input type="checkbox" class="ap-dl-vendor" value="${Utils.esc(v)}" checked style="width:14px;height:14px;accent-color:var(--primary)">
        <span style="font-size:12px">${Utils.esc(v)}</span>
      </label>`
    ).join('');

    const yearOpts  = allYears.map(y  => `<option value="${y}">${y}</option>`).join('');
    const monthOpts = allMonths.map(b => {
      const [y,m] = b.split('-');
      return `<option value="${b}">${MONTHS_ID[parseInt(m)]||m} ${y}</option>`;
    }).join('');

    Modal.open({ id: mid, title: 'Download Laporan AP', size: 'modal-lg', body: `
      <div style="display:flex;flex-direction:column;gap:20px">

        <!-- Tipe Laporan -->
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;margin-bottom:10px">Tipe Laporan</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${[['bulanan','Bulanan'],['tahunan','Tahunan'],['custom','Custom']].map(([v,l]) =>
              `<label style="display:flex;align-items:center;gap:6px;padding:8px 16px;border-radius:8px;border:1.5px solid var(--border);cursor:pointer;font-size:12px;font-weight:600;transition:all .15s"
                id="ap-dl-lbl-${v}" onclick="APModule._apDlSetType('${v}')">
                <input type="radio" name="ap-dl-type" value="${v}" ${v==='custom'?'checked':''} style="accent-color:var(--primary)"> ${l}
              </label>`
            ).join('')}
          </div>
        </div>

        <!-- Periode Selector (dynamic) -->
        <div id="ap-dl-periode-wrap">
          <!-- Bulanan -->
          <div id="ap-dl-p-bulanan" style="display:none">
            <div style="font-size:11px;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px">Pilih Bulan</div>
            <select id="ap-dl-month" class="form-control" style="max-width:240px">
              ${monthOpts || '<option>Tidak ada data</option>'}
            </select>
          </div>
          <!-- Tahunan -->
          <div id="ap-dl-p-tahunan" style="display:none">
            <div style="font-size:11px;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px">Pilih Tahun</div>
            <select id="ap-dl-year" class="form-control" style="max-width:160px">
              ${yearOpts || '<option>Tidak ada data</option>'}
            </select>
          </div>
          <!-- Custom -->
          <div id="ap-dl-p-custom">
            <div style="font-size:11px;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px">Rentang Tanggal</div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <input type="date" id="ap-dl-from" class="form-control" style="max-width:160px">
              <span style="color:var(--text-3);font-size:12px">s/d</span>
              <input type="date" id="ap-dl-to"   class="form-control" style="max-width:160px">
            </div>
          </div>
        </div>

        <!-- Status -->
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px">Status Pembayaran</div>
          <div style="display:flex;gap:16px">
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer">
              <input type="checkbox" id="ap-dl-st-belum" checked style="accent-color:var(--primary)"> Belum Lunas
            </label>
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer">
              <input type="checkbox" id="ap-dl-st-lunas" checked style="accent-color:var(--primary)"> Lunas
            </label>
          </div>
        </div>

        <!-- Vendor Checkboxes -->
        ${allVendors.length ? `
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <div style="font-size:11px;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.05em">Vendor / Supplier</div>
            <label style="display:flex;align-items:center;gap:6px;font-size:11px;cursor:pointer;color:var(--primary);font-weight:600">
              <input type="checkbox" id="ap-dl-all-vendor" checked onchange="document.querySelectorAll('.ap-dl-vendor').forEach(c=>c.checked=this.checked)">
              Pilih Semua
            </label>
          </div>
          <div style="max-height:200px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:8px 12px">
            ${vendorChks}
          </div>
        </div>` : ''}

        <!-- Sertakan transaksi tanpa vendor -->
        ${data.some(r=>!String(r.vendor||r.supplier_nama||r.supplier||'').trim()) ? `
        <label style="display:flex;align-items:center;gap:8px;font-size:12px;cursor:pointer">
          <input type="checkbox" id="ap-dl-no-vendor" checked style="accent-color:var(--primary)">
          Sertakan transaksi tanpa vendor (utilities, dll)
        </label>` : ''}

      </div>`,
      footer: `
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
        <button class="btn" onclick="APModule._apDownloadCSV('${mid}')"
          style="border:1.5px solid #10b981;color:#10b981;background:rgba(16,185,129,.06);font-weight:700">
          CSV / Excel
        </button>
        <button class="btn btn-primary" onclick="APModule._apDownloadPDF('${mid}')">
          Download PDF
        </button>`,
    });
    // Set default type = custom, style active tab
    setTimeout(() => APModule._apDlSetType('custom'), 50);
  }

  function _apDlSetType(type) {
    ['bulanan','tahunan','custom'].forEach(t => {
      const lbl = document.getElementById(`ap-dl-lbl-${t}`);
      const sec = document.getElementById(`ap-dl-p-${t}`);
      const radio = document.querySelector(`input[name="ap-dl-type"][value="${t}"]`);
      if (lbl) { lbl.style.borderColor = t===type ? 'var(--primary)' : 'var(--border)'; lbl.style.background = t===type ? 'rgba(99,102,241,.08)' : ''; lbl.style.color = t===type ? 'var(--primary)' : 'var(--text)'; }
      if (sec) sec.style.display = t===type ? 'block' : 'none';
      if (radio) radio.checked = t===type;
    });
  }

  function _apDlGetFilter() {
    const type = document.querySelector('input[name="ap-dl-type"]:checked')?.value || 'custom';
    let dateFrom = '', dateTo = '';
    if (type === 'bulanan') {
      const m = document.getElementById('ap-dl-month')?.value;
      if (m) { dateFrom = m + '-01'; dateTo = m + '-31'; }
    } else if (type === 'tahunan') {
      const y = document.getElementById('ap-dl-year')?.value;
      if (y) { dateFrom = y + '-01-01'; dateTo = y + '-12-31'; }
    } else {
      dateFrom = document.getElementById('ap-dl-from')?.value || '';
      dateTo   = document.getElementById('ap-dl-to')?.value   || '';
    }
    const stBelum = document.getElementById('ap-dl-st-belum')?.checked ?? true;
    const stLunas = document.getElementById('ap-dl-st-lunas')?.checked ?? true;
    const checkedVendors = new Set([...document.querySelectorAll('.ap-dl-vendor:checked')].map(c=>c.value));
    const inclNoVendor   = document.getElementById('ap-dl-no-vendor')?.checked ?? true;
    return { type, dateFrom, dateTo, stBelum, stLunas, checkedVendors, inclNoVendor };
  }

  function _apDlFilterData(f) {
    const raw = (_ap||[]).map(r => { const d={...r}; if(r.data&&typeof r.data==='object') Object.assign(d,r.data); return d; });
    return raw.filter(r => {
      const tgl = r.tgl_transaksi || r.tgl || '';
      if (f.dateFrom && tgl < f.dateFrom) return false;
      if (f.dateTo   && tgl > f.dateTo)   return false;
      const isLunas = _isLunas(r);
      if (!f.stBelum && !isLunas) return false;
      if (!f.stLunas && isLunas)  return false;
      const vName = String(r.vendor||r.supplier_nama||r.supplier||'').trim();
      if (vName) { if (!f.checkedVendors.has(vName)) return false; }
      else { if (!f.inclNoVendor) return false; }
      return true;
    }).sort((a,b) => (a.tgl_transaksi||a.tgl||'').localeCompare(b.tgl_transaksi||b.tgl||''));
  }

  function _apDownloadPDF(mid) {
    const f = _apDlGetFilter();
    const rows = _apDlFilterData(f);
    if (!rows.length) { Notify.warning('Tidak ada data untuk filter yang dipilih'); return; }

    const MONTHS_ID = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    const fmtRp = v => 'Rp ' + Number(v||0).toLocaleString('id-ID');
    const fmtTgl = s => { if (!s) return '-'; const d = new Date(s+'T00:00:00'); return d.toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}); };
    const totalAll = rows.reduce((s,r)=>s+(r.total||0),0);
    const totalLunas = rows.filter(r=>(r.status||'').toUpperCase()==='LUNAS').reduce((s,r)=>s+(r.total||0),0);

    const typeLabels = { bulanan: 'Laporan Bulanan', tahunan: 'Laporan Tahunan', custom: 'Laporan Custom' };
    let periodeLabel = '';
    if (f.type === 'bulanan') {
      const [y,m] = (document.getElementById('ap-dl-month')?.value||'').split('-');
      periodeLabel = (MONTHS_ID[parseInt(m)]||m) + ' ' + y;
    } else if (f.type === 'tahunan') {
      periodeLabel = 'Tahun ' + (document.getElementById('ap-dl-year')?.value||'');
    } else {
      periodeLabel = (f.dateFrom ? fmtTgl(f.dateFrom) : '—') + ' s/d ' + (f.dateTo ? fmtTgl(f.dateTo) : '—');
    }

    // Group by vendor and by vendor×month
    const vMap = {};
    const vmMap = {}; // vmMap[vendor][YYYY-MM] = total
    const monthSet = new Set();
    rows.forEach(r => {
      const v   = String(r.vendor||r.supplier_nama||r.supplier||'(Tanpa Vendor)').trim();
      const bln = (r.tgl_transaksi||r.tgl||'').substring(0,7);
      if (!vMap[v]) vMap[v] = { total:0, lunas:0, count:0 };
      vMap[v].total  += r.total||0;
      vMap[v].lunas  += (r.status||'').toUpperCase()==='LUNAS' ? (r.total||0) : 0;
      vMap[v].count++;
      if (bln) {
        monthSet.add(bln);
        if (!vmMap[v]) vmMap[v] = {};
        vmMap[v][bln] = (vmMap[v][bln]||0) + (r.total||0);
      }
    });
    const months = [...monthSet].sort();
    const fmtBln = b => { const [y,m]=b.split('-'); return (MONTHS_ID[parseInt(m)]||m).substring(0,3)+' '+y.slice(-2); };

    // Pivot: vendor × month table
    const vendorsSorted = Object.entries(vMap).sort((a,b)=>b[1].total-a[1].total).map(([v])=>v);
    const monthTotals   = months.map(m => vendorsSorted.reduce((s,v)=>s+(vmMap[v]?.[m]||0),0));
    const landscape     = months.length > 5;

    const pivotHeaderCols = months.map(m => `<th style="padding:5px 6px;font-size:8px;text-align:right;white-space:nowrap">${fmtBln(m)}</th>`).join('');
    const pivotRows = vendorsSorted.map((v,vi) => {
      const bg = vi%2 ? 'background:#f9fafb' : '';
      const cells = months.map(m => {
        const val = vmMap[v]?.[m]||0;
        return `<td style="padding:4px 5px;text-align:right;font-family:monospace;font-size:9px;${bg}">${val ? 'Rp '+Number(val).toLocaleString('id-ID') : '<span style="color:#d1d5db">—</span>'}</td>`;
      }).join('');
      return `<tr style="${bg};border-bottom:.5px solid #e5e7eb">
        <td style="padding:4px 6px;font-size:9px;font-weight:600;${bg}">${Utils.esc(v)}</td>
        ${cells}
        <td style="padding:4px 6px;text-align:right;font-family:monospace;font-size:9px;font-weight:700;color:#4f46e5;${bg}">Rp ${Number(vMap[v].total).toLocaleString('id-ID')}</td>
      </tr>`;
    }).join('');
    const pivotFooter = `<tr style="background:#eef2ff;font-weight:700;border-top:2px solid #6366f1">
      <td style="padding:5px 6px;font-size:9px">TOTAL</td>
      ${monthTotals.map(t=>`<td style="padding:5px 6px;text-align:right;font-family:monospace;font-size:9px">Rp ${Number(t).toLocaleString('id-ID')}</td>`).join('')}
      <td style="padding:5px 6px;text-align:right;font-family:monospace;font-size:9px;color:#4f46e5">Rp ${Number(totalAll).toLocaleString('id-ID')}</td>
    </tr>`;

    const detailRows = rows.map((r,i) => {
      const isL = (r.status||'').toUpperCase()==='LUNAS';
      return `<tr style="border-bottom:.5px solid #e5e7eb;${i%2?'background:#f9fafb':''}">
        <td style="padding:4px 6px;font-size:9px;color:#6b7280">${fmtTgl(r.tgl_transaksi||r.tgl)}</td>
        <td style="padding:4px 6px;font-size:10px;font-weight:600">${Utils.esc(r.vendor||r.supplier_nama||r.supplier||'-')}</td>
        <td style="padding:4px 6px;font-size:9px;color:#6b7280;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${Utils.esc(r.keterangan||r.item||'-')}</td>
        <td style="padding:4px 6px;font-size:9px;text-align:right;font-family:monospace">${fmtTgl(r.tgl_bayar||r.jatuhTempo)}</td>
        <td style="padding:4px 6px;font-size:10px;text-align:right;font-family:monospace;font-weight:600">${fmtRp(r.total)}</td>
        <td style="padding:4px 6px;font-size:9px;text-align:center">
          <span style="padding:1px 7px;border-radius:10px;font-size:8px;font-weight:700;${isL?'background:#dcfce7;color:#15803d':'background:#fef2f2;color:#dc2626'}">${isL?'LUNAS':'BELUM'}</span>
        </td>
      </tr>`;
    }).join('');

    const summaryRows = Object.entries(vMap).sort((a,b)=>b[1].total-a[1].total).map(([v,s]) =>
      `<tr style="border-bottom:.5px solid #e5e7eb">
        <td style="padding:5px 8px;font-size:10px;font-weight:600">${Utils.esc(v)}</td>
        <td style="padding:5px 8px;font-size:10px;text-align:center;color:#6b7280">${s.count}</td>
        <td style="padding:5px 8px;font-size:10px;text-align:right;font-family:monospace;font-weight:700">${fmtRp(s.total)}</td>
        <td style="padding:5px 8px;font-size:10px;text-align:right;font-family:monospace;color:#15803d">${fmtRp(s.lunas)}</td>
        <td style="padding:5px 8px;font-size:10px;text-align:right;font-family:monospace;color:#dc2626">${fmtRp(s.total-s.lunas)}</td>
      </tr>`
    ).join('');

    const printDate = new Date().toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});
    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
      <title>Laporan AP — ${periodeLabel}</title>
      <style>
        *{box-sizing:border-box;margin:0;padding:0}
        body{font-family:Arial,sans-serif;font-size:11px;padding:20px;color:#1a1a2e}
        @page{size:${landscape?'A4 landscape':'A4 portrait'};margin:10mm}
        @media print{.no-print{display:none!important}}
        table{width:100%;border-collapse:collapse}
        h2{font-size:18px;font-weight:900;color:#1a1a2e;margin:4px 0}
        .badge-lunas{background:#dcfce7;color:#15803d;padding:1px 7px;border-radius:10px;font-size:8px;font-weight:700}
        .badge-belum{background:#fef2f2;color:#dc2626;padding:1px 7px;border-radius:10px;font-size:8px;font-weight:700}
      </style></head><body>
      <button class="no-print" onclick="window.print()" style="position:fixed;top:10px;right:10px;padding:8px 20px;background:#6366f1;color:#fff;border:none;border-radius:8px;cursor:pointer;font-weight:700;z-index:99">Print / Save PDF</button>
      <!-- Header -->
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid #6366f1">
        <div>
          <div style="font-size:11px;font-weight:700;color:#6366f1;background:#eef2ff;display:inline-block;padding:2px 8px;border-radius:3px;margin-bottom:4px">BPS</div>
          <h2>Laporan Account Payable</h2>
          <div style="font-size:12px;color:#6b7280;margin-top:2px">${typeLabels[f.type]} · ${periodeLabel}</div>
        </div>
        <div style="text-align:right;font-size:9px;color:#9ca3af">
          <div>Dicetak: ${printDate}</div>
          <div>${rows.length} transaksi</div>
        </div>
      </div>
      <!-- Summary Cards -->
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:16px">
        <div style="background:#eef2ff;border-radius:8px;padding:10px 14px">
          <div style="font-size:9px;color:#6366f1;font-weight:700;text-transform:uppercase">Total AP</div>
          <div style="font-size:16px;font-weight:900;color:#4f46e5;margin-top:2px">Rp ${Number(totalAll).toLocaleString('id-ID')}</div>
          <div style="font-size:9px;color:#6b7280">${rows.length} transaksi</div>
        </div>
        <div style="background:#f0fdf4;border-radius:8px;padding:10px 14px">
          <div style="font-size:9px;color:#15803d;font-weight:700;text-transform:uppercase">Sudah Dibayar</div>
          <div style="font-size:16px;font-weight:900;color:#15803d;margin-top:2px">Rp ${Number(totalLunas).toLocaleString('id-ID')}</div>
          <div style="font-size:9px;color:#6b7280">${rows.filter(r=>(r.status||'').toUpperCase()==='LUNAS').length} transaksi lunas</div>
        </div>
        <div style="background:#fef2f2;border-radius:8px;padding:10px 14px">
          <div style="font-size:9px;color:#dc2626;font-weight:700;text-transform:uppercase">Sisa Hutang</div>
          <div style="font-size:16px;font-weight:900;color:#dc2626;margin-top:2px">Rp ${Number(totalAll-totalLunas).toLocaleString('id-ID')}</div>
          <div style="font-size:9px;color:#6b7280">${rows.filter(r=>(r.status||'').toUpperCase()!=='LUNAS').length} belum lunas</div>
        </div>
      </div>
      <!-- Ringkasan per Vendor -->
      <div style="margin-bottom:16px">
        <div style="font-size:11px;font-weight:700;margin-bottom:8px;color:#1a1a2e">Ringkasan per Vendor</div>
        <table>
          <thead><tr style="background:#6366f1;color:#fff">
            <th style="padding:6px 8px;font-size:9px;text-align:left">Vendor</th>
            <th style="padding:6px 8px;font-size:9px;text-align:center">Transaksi</th>
            <th style="padding:6px 8px;font-size:9px;text-align:right">Total AP</th>
            <th style="padding:6px 8px;font-size:9px;text-align:right">Lunas</th>
            <th style="padding:6px 8px;font-size:9px;text-align:right">Sisa</th>
          </tr></thead>
          <tbody>${summaryRows}</tbody>
          <tfoot><tr style="background:#eef2ff;font-weight:700">
            <td style="padding:6px 8px;font-size:10px">TOTAL</td>
            <td style="padding:6px 8px;font-size:10px;text-align:center">${rows.length}</td>
            <td style="padding:6px 8px;font-size:10px;text-align:right;font-family:monospace">${fmtRp(totalAll)}</td>
            <td style="padding:6px 8px;font-size:10px;text-align:right;font-family:monospace;color:#15803d">${fmtRp(totalLunas)}</td>
            <td style="padding:6px 8px;font-size:10px;text-align:right;font-family:monospace;color:#dc2626">${fmtRp(totalAll-totalLunas)}</td>
          </tr></tfoot>
        </table>
      </div>
      <!-- Total per Bulan per Supplier -->
      ${months.length > 1 ? `
      <div style="margin-bottom:16px;page-break-inside:avoid">
        <div style="font-size:11px;font-weight:700;margin-bottom:8px;color:#1a1a2e">Total per Bulan per Supplier</div>
        <div style="overflow-x:auto">
        <table style="min-width:400px">
          <thead><tr style="background:#1a1a2e;color:#fff">
            <th style="padding:5px 6px;font-size:8px;text-align:left;white-space:nowrap">Vendor / Supplier</th>
            ${pivotHeaderCols}
            <th style="padding:5px 6px;font-size:8px;text-align:right;background:rgba(99,102,241,.3)">TOTAL</th>
          </tr></thead>
          <tbody>${pivotRows}</tbody>
          <tfoot>${pivotFooter}</tfoot>
        </table>
        </div>
      </div>` : ''}
      <!-- Detail Transaksi -->
      <div style="font-size:11px;font-weight:700;margin-bottom:8px;color:#1a1a2e">Detail Transaksi</div>
      <table>
        <thead><tr style="background:#1a1a2e;color:#fff">
          <th style="padding:5px 6px;font-size:9px;text-align:left">Tanggal</th>
          <th style="padding:5px 6px;font-size:9px;text-align:left">Vendor</th>
          <th style="padding:5px 6px;font-size:9px;text-align:left">Keterangan</th>
          <th style="padding:5px 6px;font-size:9px;text-align:right">Jatuh Tempo</th>
          <th style="padding:5px 6px;font-size:9px;text-align:right">Total</th>
          <th style="padding:5px 6px;font-size:9px;text-align:center">Status</th>
        </tr></thead>
        <tbody>${detailRows}</tbody>
      </table>
      <script>setTimeout(()=>window.print(),400)<\/script>
      </body></html>`;

    Modal.close(mid);
    const w = window.open('','_blank','width=900,height=900');
    if (w) { w.document.write(html); w.document.close(); }
  }

  function _apDownloadCSV(mid) {
    const f = _apDlGetFilter();
    const rows = _apDlFilterData(f);
    if (!rows.length) { Notify.warning('Tidak ada data untuk filter yang dipilih'); return; }

    const MONTHS_CSV = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'];
    const fmtTgl = s => { if(!s) return ''; const d=new Date(s+'T00:00:00'); return d.toLocaleDateString('id-ID',{day:'2-digit',month:'2-digit',year:'numeric'}); };
    // Cegah CSV/formula injection — Excel/Sheets menjalankan cell yang diawali
    // =/+/-/@ sebagai formula. Prefix dgn apostrof, HANYA utk kolom teks bebas
    // (vendor/keterangan/item/satuan) — jangan sentuh kolom angka (qty/harga/
    // total bisa legitimately negatif utk entri koreksi/retur).
    const esc = v => '"' + String(v==null?'':v).replace(/"/g,'""') + '"';
    const escText = v => {
      let s = String(v==null?'':v);
      if (/^[=+\-@]/.test(s)) s = "'" + s;
      return esc(s);
    };

    // Detail transaksi
    const header = ['Tanggal','Vendor','Keterangan','Item','Qty','Satuan','Harga Satuan','Total','Jatuh Tempo','Tgl Bayar','Status'];
    const csvRows = rows.map(r => [
      esc(fmtTgl(r.tgl_transaksi||r.tgl)),
      escText(r.vendor||r.supplier_nama||r.supplier||''),
      escText(r.keterangan||''),
      escText(r.item||''),
      esc(r.qty||''),
      escText(r.satuan||''),
      esc(r.hargaSatuan||''),
      esc(r.total||0),
      esc(fmtTgl(r.jatuhTempo)),
      esc(fmtTgl(r.tgl_bayar)),
      esc((r.status||'').toUpperCase()||'BELUM LUNAS'),
    ].join(','));

    // Pivot: Total per Bulan per Supplier
    const pvVMap = {}, pvMonthSet = new Set();
    rows.forEach(r => {
      const v   = String(r.vendor||r.supplier_nama||r.supplier||'(Tanpa Vendor)').trim();
      const bln = (r.tgl_transaksi||r.tgl||'').substring(0,7);
      if (!pvVMap[v]) pvVMap[v] = {};
      pvVMap[v][bln] = (pvVMap[v][bln]||0) + (r.total||0);
      if (bln) pvMonthSet.add(bln);
    });
    const pvMonths = [...pvMonthSet].sort();
    const pvFmtBln = b => { const [y,m]=b.split('-'); return (MONTHS_CSV[parseInt(m)]||m)+' '+y; };
    const pvVendors = Object.keys(pvVMap).sort((a,b) =>
      Object.values(pvVMap[b]).reduce((s,v)=>s+v,0) - Object.values(pvVMap[a]).reduce((s,v)=>s+v,0));

    const pvHeader  = ['Vendor / Supplier', ...pvMonths.map(pvFmtBln), 'TOTAL'].map(esc).join(',');
    const pvRows    = pvVendors.map(v => {
      const rowTotals = pvMonths.map(m => pvVMap[v][m]||0);
      const rowTotal  = rowTotals.reduce((s,x)=>s+x,0);
      return [escText(v), ...[...rowTotals, rowTotal].map(esc)].join(',');
    });
    const pvFooter  = ['TOTAL', ...pvMonths.map(m => pvVendors.reduce((s,v)=>s+(pvVMap[v][m]||0),0)),
      pvVendors.reduce((s,v)=>s+Object.values(pvVMap[v]).reduce((ss,x)=>ss+x,0),0)].map(esc).join(',');

    const csv = '﻿' + [
      // Section 1: Detail
      esc('DETAIL TRANSAKSI'), '',
      header.map(esc).join(','), ...csvRows,
      // Section 2: Pivot
      '', esc('TOTAL PER BULAN PER SUPPLIER'), '',
      pvHeader, ...pvRows, pvFooter,
    ].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    let fname = 'Laporan-AP';
    if (f.type==='bulanan') { const [y,m]=(document.getElementById('ap-dl-month')?.value||'').split('-'); fname+=`-${MONTHS_CSV[parseInt(m)]||m}-${y}`; }
    else if (f.type==='tahunan') { fname+=`-${document.getElementById('ap-dl-year')?.value||''}`; }
    else { if(f.dateFrom) fname+=`-${f.dateFrom}`; if(f.dateTo) fname+=`_sd_${f.dateTo}`; }
    a.href = url; a.download = fname + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
    Modal.close(mid);
    Notify.success('CSV berhasil didownload');
  }

  /* ============= VAP BATCH PAYMENT ============= */

  function _genVAPCode(yearMonth) {
    const prefix = 'VAP-' + yearMonth + '-';
    const existing = new Set(_ap.filter(r => (r.kodeAP || '').startsWith(prefix)).map(r => r.kodeAP));
    const seq = String(existing.size + 1).padStart(3, '0');
    return prefix + seq;
  }

  function _vapQuickPeriod(type) {
    const now = new Date();
    let dari, sampai;
    if (type === 'thisMonth') {
      dari   = new Date(now.getFullYear(), now.getMonth(), 1);
      sampai = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    } else {
      dari   = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      sampai = new Date(now.getFullYear(), now.getMonth(), 0);
    }
    const fmt = d => d.toISOString().slice(0, 10);
    const dEl = document.getElementById('vap-dari');
    const sEl = document.getElementById('vap-sampai');
    if (dEl) dEl.value = fmt(dari);
    if (sEl) sEl.value = fmt(sampai);
    applyVAPFilter();
  }

  function _vapToggle(id, checked) {
    if (checked) _vapChecked.add(id); else _vapChecked.delete(id);
    _vapUpdatePayBtn();
  }

  function _vapSelectVendor(vendorName, checked) {
    document.querySelectorAll('#vap-table input[type="checkbox"][data-vid][data-vname="'+CSS.escape(vendorName)+'"]').forEach(cb => {
      cb.checked = checked;
      _vapToggle(cb.dataset.vid, checked);
    });
  }

  function _vapSelectAll(checked) {
    document.querySelectorAll('#vap-table input[type="checkbox"][data-vid]').forEach(cb => {
      cb.checked = checked;
      _vapToggle(cb.dataset.vid, checked);
    });
    // Sync per-vendor checkboxes
    document.querySelectorAll('#vap-table input[type="checkbox"][data-vname]').forEach(cb => {
      cb.checked = checked;
    });
  }

  function _vapUpdatePayBtn() {
    const btn = document.getElementById('vap-pay-btn');
    const cnt = document.getElementById('vap-pay-count');
    if (!btn) return;
    btn.style.display = _vapChecked.size > 0 ? '' : 'none';
    if (cnt) cnt.textContent = _vapChecked.size;
  }

  function _vapOpenPayModal() {
    const n = _vapChecked.size;
    if (!n) return;
    const today = new Date().toISOString().slice(0, 10);
    const dari  = document.getElementById('vap-dari')?.value || today;
    const ym    = dari.slice(0, 7).replace('-', '');
    const suggestedCode = _genVAPCode(ym);
    const mid = 'vap-pay-modal';
    Modal.open({
      id: mid,
      title: 'Tandai Lunas — '+n+' Transaksi',
      closable: true,
      body: `
        <p style="color:var(--text-3);font-size:12px;margin-bottom:18px">${n} transaksi akan ditandai LUNAS dengan kode batch yang sama.</p>
        <div class="form-group">
          <label class="form-label">Tanggal Bayar <span class="req">*</span></label>
          <input type="date" id="vap-pay-date" class="form-control" value="${today}">
        </div>
        <div class="form-group">
          <label class="form-label">Kode Batch VAP</label>
          <input type="text" id="vap-pay-code" class="form-control" value="${suggestedCode}" placeholder="VAP-YYYYMM-NNN">
          <div class="form-hint">Kode ini akan dicatat di setiap transaksi yang dibayar.</div>
        </div>
      `,
      footer: `
        <button class="btn btn-ghost" onclick="Modal.close('${mid}')">Batal</button>
        <button class="btn btn-success" onclick="APModule._vapPayConfirm('${mid}')">Konfirmasi Bayar</button>
      `
    });
  }

  async function _vapPayConfirm(mid) {
    const tglBayar = document.getElementById('vap-pay-date')?.value || '';
    const kodeAP   = (document.getElementById('vap-pay-code')?.value || '').trim();
    if (!tglBayar) { Notify.warning('Isi tanggal bayar terlebih dahulu'); return; }
    if (!kodeAP)   { Notify.warning('Kode batch VAP tidak boleh kosong'); return; }
    Modal.close(mid || 'vap-pay-modal');
    const ids = [..._vapChecked];
    let ok = 0, fail = 0;
    for (const id of ids) {
      const row = _ap.find(r => r.id === id);
      if (!row) continue;
      const prev = { status: row.status, tglBayar: row.tglBayar, tgl_bayar: row.tgl_bayar, kodeAP: row.kodeAP };
      Object.assign(row, { status: 'LUNAS', tglBayar, tgl_bayar: tglBayar, kodeAP });
      try {
        await DB.saveAP({...row});
        const cu = (typeof Auth !== 'undefined' && Auth.currentUser?.()) ? (Auth.currentUser().username || Auth.currentUser().nama) : 'me';
        _lastEditMap[id] = { by: cu, at: new Date().toISOString(), ts: Date.now(), type: 'edit_ap' };
        ok++;
      } catch(e) { Object.assign(row, prev); fail++; }
    }
    _vapChecked.clear();
    Notify.success(ok+' transaksi berhasil dibayar · '+kodeAP+(fail?' ('+fail+' gagal)':''));
    applyVAPFilter();
    if (_activeTab === 'list') applyFilter();
  }

  return { init, render, filterBelum, applyFilter, resetFilter, reArrangeAP, goApPage, setApPerPage, renderVAP, applyVAPFilter, printVAP, renderSummaryAP, _openSummaryDetail, _fmtJt, switchTab, renderSuppliers, showSupplierDetail, openAddSupplierModal, openEditSupplierModal, _submitSupplier, openModal, openSupplierModal, _submit, _deleteAP, _deleteSupplier, _addSupplierFull, _saveEditSupplier, apStartEdit, _apCommit, _apCommitAndAdd, _apCancel, _apQuickSave, apAddRow, _apKey,
    openDownloadModal, _apDlSetType, _apDownloadPDF, _apDownloadCSV,
    _vapToggle, _vapSelectAll, _vapSelectVendor, _vapUpdatePayBtn, _vapOpenPayModal, _vapPayConfirm, _vapQuickPeriod,
    get _apEditId() { return _apEditId; } };
})();
window.APModule = APModule;
