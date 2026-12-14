'use strict';
/* ops.js - status buka, stok/sold out, best seller, reservasi (pelanggan). Muat setelah app.js. */
(function () {
  if (!document.getElementById('menuGrid')) return;
  const style = document.createElement('style');
  style.textContent = `.op-status{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:18px;font-weight:600}
  .op-tag{display:inline-block;align-self:flex-start;margin:4px 8px 0;padding:2px 10px;border-radius:99px;font-size:12px;font-weight:600;background:#FFF0C2;color:#7A5A0B}
  .op-sold .card-img{filter:grayscale(1);opacity:.6}.op-sold .add-btn{opacity:.5;cursor:not-allowed}
  .op-res{max-width:560px}.op-res input{width:100%;margin:4px 0 10px;padding:10px 12px;border:1.5px solid rgba(59,36,24,.18);border-radius:12px;font:inherit}
  .op-res li{display:flex;justify-content:space-between;gap:10px;padding:10px 0;list-style:none;border-bottom:1px dashed rgba(59,36,24,.2)}`;
  document.head.appendChild(style);
  let info = null;

  const status = document.createElement('div');
  status.className = 'op-status';
  $('tabs').before(status);

  function decorate() {
    if (!info) return;
    $('menuGrid').querySelectorAll('.card').forEach((card) => {
      const btn = card.querySelector('.add-btn');
      const id = +(btn?.getAttribute('onclick') || '').match(/\d+/)?.[0];
      const m = menu.find((x) => x.id === id);
      if (!m) return;
      card.querySelectorAll('.op-tag').forEach((t) => t.remove());
      const sold = +m.habis === 1 || (m.stok !== null && +m.stok <= 0);
      const tags = [sold ? 'Sold out' : '', info.best.includes(id) ? '🔥 Best seller' : '', !sold && m.stok !== null && +m.stok <= 5 ? 'Sisa ' + m.stok : ''];
      tags.filter(Boolean).forEach((t) => card.querySelector('h3').insertAdjacentHTML('afterend', `<span class="op-tag">${t}</span>`));
      card.classList.toggle('op-sold', sold);
      btn.disabled = sold || !info.buka;
      if (sold) btn.textContent = 'Habis';
    });
  }

  const add = window.addToCart;
  window.addToCart = (id) => {
    const m = menu.find((x) => x.id === +id);
    if (info && !info.buka) return toast('Kedai sedang tutup', true);
    if (m && (+m.habis === 1 || (m.stok !== null && +m.stok <= 0))) return toast(m.nama_menu + ' sedang habis', true);
    return add(id);
  };

  async function refresh() {
    try {
      info = await api('/ops/info', 'GET', null, false);
      const fresh = await api('/menu', 'GET', null, false);
      const changed = JSON.stringify(fresh) !== JSON.stringify(menu);
      const jam = info.jam_buka === info.jam_tutup ? '24 jam' : `${info.jam_buka}–${info.jam_tutup} WIB`;
      status.innerHTML = `<span>${info.buka ? '🟢 Buka' : '🔴 Sedang tutup'} · ${jam}</span><a class="btn small" href="#reservasi">Reservasi meja</a>`;
      if (changed && menu.length) { menu = fresh; renderMenu(); renderCart(); }
      decorate();
    } catch (e) { /* coba lagi nanti */ }
  }

  /* ---- reservasi ---- */
  const section = document.createElement('section');
  section.id = 'reservasi';
  section.style.padding = '20px 0 60px';
  section.innerHTML = `<div class="wrap"><div class="section-head"><h2>Reservasi meja</h2></div>
    <div class="op-res"><label>Tanggal<input type="date" id="rsTgl"></label><label>Jam (WIB)<input type="time" id="rsJam"></label>
    <label>Jumlah orang<input type="number" id="rsOrang" min="1" value="2"></label><label>Catatan<input id="rsNote" maxlength="200"></label>
    <button type="button" class="btn btn-solid" id="rsKirim">Pesan meja</button><ul id="rsList"></ul></div></div>`;
  $('lokasi').before(section);

  async function mine() {
    if (!token || !user) return;
    try {
      const list = await api('/ops/reservasi');
      $('rsList').innerHTML = list.slice(0, 5).map((r) => `<li><span>${fmtTgl(r.waktu)} · meja ${r.meja} · ${r.orang} orang<br><small>${esc(r.status)}</small></span>
        ${['menunggu', 'disetujui'].includes(r.status) ? `<button type="button" class="btn btn-danger small" data-batal="${r.id}">Batal</button>` : ''}</li>`).join('');
    } catch (e) { /* abaikan */ }
  }
  section.addEventListener('click', async (e) => {
    const batal = e.target.closest('[data-batal]');
    if (!batal && e.target.id !== 'rsKirim') return;
    if (!token || !user) return openAuth('login', 'Masuk dulu untuk reservasi.');
    try {
      const r = batal ? await api('/ops/reservasi/' + batal.dataset.batal, 'PUT', { status: 'dibatalkan' })
        : await api('/ops/reservasi', 'POST', { tanggal: $('rsTgl').value, jam: $('rsJam').value, orang: +$('rsOrang').value, catatan: $('rsNote').value });
      toast(r.message); mine();
    } catch (err) { toast(err.message, true); }
  });

  new MutationObserver(decorate).observe($('menuGrid'), { childList: true });
  setTimeout(() => { refresh(); mine(); }, 700);
  setInterval(() => { if (!document.hidden) { refresh(); mine(); } }, 60000);
})();
