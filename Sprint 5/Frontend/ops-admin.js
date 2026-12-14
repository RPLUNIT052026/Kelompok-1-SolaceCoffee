'use strict';
/* ops-admin.js - tab Operasional di panel admin. Muat setelah admin.js dan promo-admin.js. */
(function () {
  /* ---- Notifikasi melayang (toast): selalu terlihat walau halaman sedang di-scroll ke bawah ---- */
  (function () {
    if (document.getElementById('ops-toast-css')) return;
    const st = document.createElement('style');
    st.id = 'ops-toast-css';
    st.textContent = '.ops-toast{position:fixed;left:50%;bottom:28px;z-index:100001;display:flex;align-items:center;gap:10px;max-width:calc(100vw - 32px);padding:13px 22px;border-radius:99px;background:rgba(59,36,24,.96);color:#FFF3E2;font:500 14px Poppins,system-ui,sans-serif;box-shadow:0 18px 40px -14px rgba(0,0,0,.55);opacity:0;pointer-events:none;transform:translate(-50%,16px);transition:opacity .3s,transform .35s cubic-bezier(.2,.8,.2,1)}' +
      '.ops-toast.show{opacity:1;transform:translate(-50%,0)}' +
      '.ops-toast.err{background:#8A2A1E}' +
      '.ops-toast i{font-style:normal;display:grid;place-items:center;flex:none;width:22px;height:22px;border-radius:50%;background:#4C8A4A;color:#fff;font-size:13px;font-weight:700}' +
      '.ops-toast.err i{background:#E5483A}';
    document.head.appendChild(st);
  })();
  let toastTimer;
  function notif(msg, isErr) {
    let t = document.querySelector('.ops-toast');
    if (!t) { t = document.createElement('div'); t.className = 'ops-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.innerHTML = '<i>' + (isErr ? '!' : '\u2713') + '</i><span></span>';
    t.querySelector('span').textContent = msg;
    t.classList.toggle('err', !!isErr);
    requestAnimationFrame(() => t.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }
  const tab = document.createElement('button');
  tab.className = 'tab';
  tab.textContent = 'Operasional';
  const tabs = $('tabPesanan').parentElement;
  tabs.appendChild(tab);
  const view = document.createElement('div');
  view.style.display = 'none';
  const input = (id, label, type) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" min="0"></div>`;
  const table = (heads, id) => `<div class="table-wrap"><table class="data"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody id="${id}"></tbody></table></div>`;
  view.innerHTML = `<div id="oMsg"></div>
    <div class="panel"><h3>Dashboard penjualan</h3><div id="oDash"></div></div>
    <div class="panel"><h3>Jam operasional & meja</h3><div class="form-grid">
      ${input('oBuka', 'Jam buka (WIB)', 'time')}${input('oTutup', 'Jam tutup (sama dengan jam buka = 24 jam)', 'time')}
      ${input('oMeja', 'Jumlah meja', 'number')}${input('oKursi', 'Kursi per meja', 'number')}</div>
      <label><input type="checkbox" id="oLibur"> Tutup sementara</label><br><button class="btn btn-solid" id="oSimpan">Simpan</button></div>
    <div class="panel"><h3>Reservasi meja</h3>${table(['Waktu', 'Pelanggan', 'Meja', 'Orang', 'Catatan', 'Status', 'Aksi'], 'oRes')}</div>
    <div class="panel"><h3>Stok & sold out</h3><p class="sub-label">Kosongkan stok jika tidak dibatasi.</p>${table(['Menu', 'Stok', 'Sold out', 'Aksi'], 'oStok')}</div>`;
  $('panel').appendChild(view);

  async function dashboard() {
    const d = await api('/ops/dashboard');
    const sum = (list, k) => list.reduce((a, x) => a + Number(x[k]), 0);
    const today = d.harian.filter((x) => x.hari === d.hari_ini);
    const week = d.harian.slice(-7);
    const max = Math.max(1, ...week.map((x) => +x.omzet));
    $('oDash').innerHTML = `<p>Hari ini: <b>${rp(sum(today, 'omzet'))}</b> (${sum(today, 'pesanan')} pesanan)<br>30 hari: <b>${rp(sum(d.harian, 'omzet'))}</b> (${sum(d.harian, 'pesanan')} pesanan)</p>
      <h4>7 hari penjualan terakhir</h4>${week.map((x) => `<div style="display:flex;gap:10px;align-items:center;font-size:13px;margin:5px 0"><span style="width:80px">${x.hari.slice(5)}</span><span style="height:14px;border-radius:8px;background:#B4571F;width:${(x.omzet / max) * 50}%"></span>${rp(x.omzet)}</div>`).join('') || '<p>Belum ada penjualan.</p>'}
      <h4>Menu terlaris (30 hari)</h4>${d.terlaris.map((m, i) => `<div>${i + 1}. ${esc(m.nama_menu)} (${m.terjual})</div>`).join('') || '-'}`;
  }
  async function reservations() {
    const list = await api('/ops/reservasi');
    const btn = (r, s, label) => `<button class="btn small" data-res="${r.id}" data-s="${s}">${label}</button>`;
    $('oRes').innerHTML = list.map((r) => `<tr><td>${esc(r.waktu.slice(0, 16))}</td><td>${esc(r.nama)}</td><td>${r.meja}</td><td>${r.orang}</td><td>${esc(r.catatan)}</td><td>${esc(r.status)}</td>
      <td><div class="row-actions">${r.status === 'menunggu' ? btn(r, 'disetujui', 'Setujui') + btn(r, 'ditolak', 'Tolak') : r.status === 'disetujui' ? btn(r, 'selesai', 'Selesai') + btn(r, 'dibatalkan', 'Batalkan') : ''}</div></td></tr>`).join('') || '<tr><td colspan="7">Belum ada reservasi.</td></tr>';
  }
  async function load() {
    try {
      const [s, items] = await Promise.all([api('/ops/info'), api('/menu')]);
      $('oBuka').value = s.jam_buka; $('oTutup').value = s.jam_tutup; $('oMeja').value = s.jumlah_meja; $('oKursi').value = s.kursi_meja;
      $('oLibur').checked = s.tutup_sementara === '1';
      $('oStok').innerHTML = items.map((m) => `<tr data-id="${m.id}"><td>${esc(m.nama_menu)}</td><td><input type="number" min="0" style="width:90px" value="${m.stok ?? ''}"></td>
        <td><input type="checkbox" ${+m.habis ? 'checked' : ''}></td><td><button class="btn small" data-stok>Simpan</button></td></tr>`).join('');
      await Promise.all([dashboard(), reservations()]);
    } catch (e) { pesan('oMsg', e.message, 'error'); }
  }

  tabs.addEventListener('click', (e) => {
    const mine = e.target === tab;
    if (mine) window.showTab('ops');
    view.style.display = mine ? 'block' : 'none';
    tab.classList.toggle('active', mine);
    if (mine) load();
  });
  view.addEventListener('click', async (e) => {
    const res = e.target.closest('[data-res]'), stok = e.target.closest('[data-stok]');
    const simpanUmum = e.target.id === 'oSimpan';
    const btn = res || stok || (simpanUmum ? e.target : null);
    if (!btn || btn.disabled) return;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Menyimpan…';
    let ok = false;
    try {
      let r, teks;
      if (res) { r = await api('/ops/reservasi/' + res.dataset.res, { method: 'PUT', body: { status: res.dataset.s } }); teks = 'Status reservasi berhasil diperbarui'; }
      else if (stok) {
        const row = stok.closest('tr'), [num, check] = row.querySelectorAll('input');
        r = await api('/ops/stok/' + row.dataset.id, { method: 'PUT', body: { stok: num.value, habis: check.checked } });
        teks = 'Stok "' + row.cells[0].textContent.trim() + '" berhasil disimpan';
      } else {
        r = await api('/ops/pengaturan', { method: 'PUT', body: { jam_buka: $('oBuka').value, jam_tutup: $('oTutup').value, jumlah_meja: $('oMeja').value, kursi_meja: $('oKursi').value, tutup_sementara: $('oLibur').checked ? '1' : '0' } });
        teks = 'Pengaturan berhasil disimpan';
      }
      ok = true;
      const pesanServer = r && r.message ? r.message : teks;
      pesan('oMsg', pesanServer, 'success');
      notif(stok || res ? teks : pesanServer, false);
      if (res) reservations();
    } catch (err) {
      const m = (err && err.message) || 'Gagal menyimpan. Coba lagi.';
      pesan('oMsg', m, 'error');
      notif('Gagal menyimpan: ' + m, true);
    }
    // umpan balik langsung di tombol (kalau barisnya tidak dirender ulang)
    if (btn.isConnected) {
      btn.textContent = ok ? '\u2713 Tersimpan' : label;
      setTimeout(() => { if (btn.isConnected) { btn.textContent = label; btn.disabled = false; } }, ok ? 1600 : 0);
      if (!ok) btn.disabled = false;
    }
  });
})();