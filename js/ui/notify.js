/* ============================================
   BECCA V2.0 — Notify (Toast System)
   ============================================ */

const Notify = {
  _icons: {
    success: '✓',
    error:   '✕',
    warning: '!',
    info:    'i',
  },

  _show(title, msg, type = 'info', ms = 4000) {
    const root = document.getElementById('toast-container');
    if (!root) return;

    // title/msg sering berisi teks yang diketik user (nama bahan, nama
    // customer, dll, lewat caller seperti Notify.warning(`"${item}" ...`))
    // — escape dulu, innerHTML di bawah ini tidak boleh render HTML mentah.
    const safeTitle = Utils.esc(title);
    const safeMsg   = Utils.esc(msg);

    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.innerHTML = `
      <div class="toast-icon-wrap">${this._icons[type]}</div>
      <div class="toast-content">
        <div class="toast-title">${safeTitle}</div>
        ${safeMsg ? `<div class="toast-msg">${safeMsg}</div>` : ''}
      </div>
      <button onclick="this.parentElement.remove()" style="background:none;border:none;color:var(--text-3);cursor:pointer;font-size:16px;padding:0 0 0 8px;line-height:1">×</button>
    `;

    el.style.cursor = 'pointer';
    el.onclick = (e) => {
      if (e.target.tagName === 'BUTTON') return;
      el.classList.remove('show');
      setTimeout(() => el.remove(), 350);
    };

    root.appendChild(el);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => el.classList.add('show'));
    });

    if (ms > 0) {
      setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 350);
      }, ms);
    }
  },

  success(title, msg = '') { this._show(title, msg, 'success'); },
  error  (title, msg = '') { this._show(title, msg, 'error',   6000); },
  warning(title, msg = '') { this._show(title, msg, 'warning'); },
  info   (title, msg = '') { this._show(title, msg, 'info'); },

  /**
   * Error toast dengan tombol "Coba Lagi" → onRetry() saat diklik.
   * Untuk operasi yang gagal karena network/server, supaya user
   * tidak harus refresh atau ulang flow dari awal.
   *
   * Usage:
   *   Notify.errorRetry('Gagal simpan kas', 'Koneksi terputus', () => saveKas(data));
   */
  errorRetry(title, msg, onRetry, ms = 8000) {
    const root = document.getElementById('toast-container');
    if (!root) { Notify.error(title, msg); return; }
    const el = document.createElement('div');
    el.className = 'toast toast-error';
    const btnId = 'rty-' + Math.random().toString(36).slice(2,8);
    el.innerHTML = `
      <div class="toast-icon-wrap">${this._icons.error}</div>
      <div class="toast-content">
        <div class="toast-title">${Utils.esc(title)}</div>
        ${msg ? `<div class="toast-msg">${Utils.esc(msg)}</div>` : ''}
        <button id="${btnId}" style="margin-top:6px;background:rgba(255,255,255,.18);color:inherit;border:1px solid rgba(255,255,255,.35);border-radius:6px;padding:4px 10px;font-size:11px;font-weight:600;cursor:pointer">↻ Coba Lagi</button>
      </div>
      <button onclick="this.parentElement.remove()" style="background:none;border:none;color:var(--text-3);cursor:pointer;font-size:16px;padding:0 0 0 8px;line-height:1">×</button>
    `;
    root.appendChild(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
    el.querySelector('#' + btnId).onclick = (ev) => {
      ev.stopPropagation();
      el.classList.remove('show');
      setTimeout(() => el.remove(), 250);
      try { onRetry?.(); } catch (e) { Notify.error('Coba lagi gagal', e.message); }
    };
    if (ms > 0) setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 350); }, ms);
  },

  // Snackbar bawah layar dengan tombol Undo
  undo(title, onUndo, ms = 5000) {
    document.getElementById('_undo-snack')?.remove();
    const el = document.createElement('div');
    el.id = '_undo-snack';
    el.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:9999;display:flex;align-items:center;gap:12px;background:#1e293b;color:#f8fafc;border-radius:10px;padding:10px 16px 10px 18px;font-size:13px;font-weight:500;box-shadow:0 8px 24px rgba(0,0,0,.35);white-space:nowrap;transition:opacity .25s,transform .25s';
    el.innerHTML = `
      <span>${Utils.esc(title)}</span>
      <button id="_undo-act" style="background:#4f46e5;color:#fff;border:none;border-radius:6px;padding:5px 14px;cursor:pointer;font-size:12px;font-weight:700">↩ Undo</button>
      <button id="_undo-cls" style="background:none;border:none;color:rgba(248,250,252,.5);cursor:pointer;font-size:20px;padding:0 0 0 4px;line-height:1">×</button>
    `;
    document.body.appendChild(el);
    const remove = () => {
      el.style.opacity = '0'; el.style.transform = 'translateX(-50%) translateY(8px)';
      setTimeout(() => el.remove(), 250);
    };
    const timer = setTimeout(remove, ms);
    el.querySelector('#_undo-act').onclick = () => { clearTimeout(timer); el.remove(); onUndo(); };
    el.querySelector('#_undo-cls').onclick = () => { clearTimeout(timer); remove(); };
  },

  // Popup validasi kecil — hilang saat klik di luar atau tekan ×
  popup(msg) {
    document.getElementById('_val-popup')?.remove();
    const overlay = document.createElement('div');
    overlay.id = '_val-popup';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9990;display:flex;align-items:flex-start;justify-content:center;padding-top:70px';
    overlay.innerHTML = `
      <div onclick="event.stopPropagation()" style="background:var(--surface);border:1.5px solid var(--warning);border-radius:var(--r-md);padding:14px 18px;max-width:340px;min-width:240px;box-shadow:0 8px 24px rgba(0,0,0,.2);display:flex;align-items:flex-start;gap:10px">
        <div style="color:var(--warning);font-size:16px;flex-shrink:0;line-height:1.5">⚠</div>
        <div style="font-size:13px;color:var(--text);line-height:1.5;flex:1">${Utils.esc(msg)}</div>
        <button onclick="document.getElementById('_val-popup')?.remove()" style="background:none;border:none;color:var(--text-3);cursor:pointer;font-size:18px;padding:0;line-height:1;flex-shrink:0;margin-left:4px">×</button>
      </div>
    `;
    // stopPropagation PENTING: overlay ini position:fixed;inset:0 menutupi
    // SELURUH layar, jadi klik di mana pun (utk dismiss) tetap bubble sampai
    // ke document kalau tidak dihentikan — kalau ada listener klik-di-luar
    // lain yang aktif di document (mis. baris tabel yang sedang divalidasi,
    // lihat _ivOutsideClick di inventory.js), klik yang sama akan JUGA
    // memicu listener itu, yang bisa gagal validasi lagi dan memunculkan
    // popup IDENTIK berikutnya — user merasa "tidak bisa klik apa pun
    // kecuali tombol ×" padahal sebenarnya popup lama tertutup lalu langsung
    // muncul lagi. Hentikan di sini supaya klik dismiss benar2 cuma dismiss,
    // dan klik BERIKUTNYA baru benar2 sampai ke elemen di bawahnya.
    overlay.onclick = (e) => { e.stopPropagation(); overlay.remove(); };
    document.body.appendChild(overlay);
  },
};

window.Notify = Notify;
