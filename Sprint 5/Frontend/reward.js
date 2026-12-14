'use strict';
/* reward.js - poin, kode promo, rating & ulasan (pelanggan). Muat setelah app.js. */
(function () {
  if (!document.getElementById('orders')) return;
  const style = document.createElement('style');
  style.textContent = `.rw-bar{margin-bottom:18px;padding:14px 18px;border-radius:18px;background:rgba(255,255,255,.75);font-size:14px}
  .rw-bar code{display:inline-block;margin:6px 6px 0 0;padding:3px 10px;border:1.5px dashed #B4571F;border-radius:8px}
  .rw-star{align-self:flex-start;margin:4px 8px 0;border:0;background:none;color:#B4571F;font:600 13px Poppins,sans-serif;cursor:pointer}
  .rw-box{margin:12px 0;text-align:left;font-size:13.5px}
  .rw-box input[type=text],.rw-box select,.rw-box textarea{width:100%;margin:6px 0;padding:10px 12px;border:1.5px solid rgba(59,36,24,.18);border-radius:12px;font:inherit}`;
  document.head.appendChild(style);

  const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
  let ratings = [], point = { saldo: 0, nilai: 0 }, timer;

  const bar = document.createElement('div');
  bar.className = 'rw-bar';
  bar.hidden = true;
  $('tabs').before(bar);

  async function loadPoints() {
    if (!token || !user) return;
    try {
      const [p, promos] = await Promise.all([api('/poin'), api('/promo')]);
      point = p;
      bar.innerHTML = `<b>Poin kamu: ${p.saldo}</b> (senilai ${rp(p.saldo * p.nilai)})`
        + (promos.length ? '<div>' + promos.filter((x) => +x.aktif).map((x) => `<code>${esc(x.kode)}</code>${x.jenis === 'persen' ? x.nilai + '%' : rp(x.nilai)}${+x.min_belanja ? ', min. ' + rp(x.min_belanja) : ''} `).join('') + '</div>' : '');
      bar.hidden = false;
    } catch (e) { /* abaikan */ }
  }

  /* ---- checkout: kode promo & pakai poin ---- */
  window.rewardCheckout = () => ({ kode_promo: $('rwKode') ? $('rwKode').value.trim() : '', pakai_poin: !!($('rwPoin') && $('rwPoin').checked) });

  new MutationObserver(() => {
    if (!$('coGo') || $('rwKode')) return;
    const box = document.createElement('div');
    box.className = 'rw-box';
    box.innerHTML = `<input type="text" id="rwKode" placeholder="Kode promo (opsional)" maxlength="20" autocomplete="off">
      <label><input type="checkbox" id="rwPoin" ${point.saldo ? '' : 'disabled'}> Pakai poin (${point.saldo})</label>
      <div id="rwHasil" aria-live="polite"></div>`;
    $('coAlert').before(box);
    const preview = async () => {
      try {
        const r = await api('/promo/cek', 'POST', { total: cartTotal(), ...window.rewardCheckout() });
        $('rwHasil').innerHTML = r.diskon ? `Potongan ${rp(r.diskon)}<br><b>Bayar ${rp(r.bayar)}</b>` : '';
      } catch (e) { $('rwHasil').textContent = e.message; }
    };
    $('rwKode').addEventListener('change', preview);
    $('rwPoin').addEventListener('change', preview);
  }).observe($('modalBody'), { childList: true });

  /* ---- rating di kartu menu ---- */
  function decorateMenu() {
    $('menuGrid').querySelectorAll('.card').forEach((card) => {
      const id = +(card.querySelector('.add-btn')?.getAttribute('onclick') || '').match(/\d+/)?.[0];
      const r = ratings.find((x) => +x.menu_id === id);
      card.querySelector('.rw-star')?.remove();
      if (r) card.querySelector('h3').insertAdjacentHTML('afterend', `<button type="button" class="rw-star" data-reviews="${id}">★ ${Number(r.rata).toFixed(1)} (${r.jumlah} ulasan)</button>`);
    });
  }
  async function loadRatings() {
    try { ratings = await api('/ulasan', 'GET', null, false); decorateMenu(); } catch (e) { /* abaikan */ }
  }

  /* ---- potongan & tombol ulasan di riwayat ---- */
  let orders = [], mine = [];
  async function decorateOrders() {
    if (!token || !user) return;
    try { [orders, mine] = await Promise.all([api('/pesanan/user/' + user.id), api('/ulasan/saya')]); } catch (e) { return; }
    orders.forEach((o) => {
      const card = document.querySelector(`#orders .order[data-id="${o.id}"]`);
      if (!card) return;
      card.querySelector('.rw-extra')?.remove();
      const done = o.status === 'selesai';
      if (!done && !+o.diskon) return;
      card.insertAdjacentHTML('beforeend', `<div class="rw-extra">${+o.diskon ? `<div class="meta">Hemat ${rp(o.diskon)}</div>` : ''}
        ${done ? `<div class="order-actions"><button type="button" class="btn small" data-review="${o.id}">Beri rating & ulasan</button></div>` : ''}</div>`);
    });
  }

  function reviewForm(o) {
    const items = [...new Map(o.items.map((i) => [i.menu_id, i])).values()];
    openModal(`<div class="rw-box"><h3>Ulasan pesanan #${o.id}</h3>
      <select id="rwMenu">${items.map((i) => `<option value="${i.menu_id}">${esc(i.nama_menu)}${mine.some((m) => +m.pesanan_id === o.id && +m.menu_id === i.menu_id) ? ' (sudah diulas)' : ''}</option>`).join('')}</select>
      <select id="rwRating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${stars(n)}</option>`).join('')}</select>
      <textarea id="rwText" rows="3" maxlength="300" placeholder="Komentar (opsional)"></textarea>
      <button type="button" class="confirm-btn" id="rwSend">Kirim ulasan</button>
      <button type="button" class="close-modal" onclick="closeModal()">Tutup</button></div>`);
    $('rwSend').addEventListener('click', async () => {
      try {
        const r = await api('/ulasan', 'POST', { pesanan_id: o.id, menu_id: +$('rwMenu').value, rating: +$('rwRating').value, komentar: $('rwText').value });
        closeModal(); toast(r.message); loadRatings(); decorateOrders();
      } catch (e) { toast(e.message, true); }
    });
  }

  document.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-review]');
    if (a) { const o = orders.find((x) => x.id === +a.dataset.review); if (o) reviewForm(o); return; }
    const b = e.target.closest('[data-reviews]');
    if (!b) return;
    try {
      const list = await api('/ulasan/menu/' + b.dataset.reviews, 'GET', null, false);
      openModal(`<div class="rw-box"><h3>Ulasan pelanggan</h3>${list.map((r) => `<p><b>${esc(r.nama)}</b> ${stars(+r.rating)}<br>${esc(r.komentar)}</p>`).join('')}
        <button type="button" class="close-modal" onclick="closeModal()">Tutup</button></div>`);
    } catch (err) { toast(err.message, true); }
  });

  new MutationObserver(decorateMenu).observe($('menuGrid'), { childList: true });
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => { decorateOrders(); loadPoints(); }, 400);
  }).observe($('orders'), { childList: true });

  setTimeout(() => { loadPoints(); loadRatings(); decorateOrders(); }, 600);
})();
