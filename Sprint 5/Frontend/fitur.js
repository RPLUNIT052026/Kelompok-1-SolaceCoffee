'use strict';
/* fitur.js - lacak pesanan live, notifikasi, pesan lagi, struk digital, favorit.
   Muat SETELAH app.js (memakai api, user, menu, cart, loadOrders, dll dari app.js). */
(function () {
  if (!document.getElementById('orders')) return;

  const STEPS = ['Dibuat', 'Dibayar', 'Diproses', 'Selesai'];
  let orders = [];      // data pesanan terakhir dari server
  let favs = [];        // id menu favorit
  let timer, debounce, busy = false;

  const key = (n) => 'sc_' + n + '_' + user.id;
  const read = (n, d) => { try { return JSON.parse(localStorage.getItem(key(n))) || d; } catch (e) { return d; } };
  const write = (n, v) => { try { localStorage.setItem(key(n), JSON.stringify(v)); } catch (e) { /* abaikan */ } };
  const loggedIn = () => !!(token && user);

  /* ================= NOTIFIKASI ================= */
  const bell = document.createElement('button');
  bell.type = 'button';
  bell.className = 'ft-bell';
  bell.setAttribute('aria-label', 'Notifikasi');
  bell.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/></svg><span class="ft-num" hidden></span>';
  const panel = document.createElement('div');
  panel.className = 'ft-panel';
  panel.hidden = true;
  $('cartBtn').before(bell);
  document.body.appendChild(panel);

  function renderNotif() {
    if (!loggedIn()) { bell.hidden = true; return; }
    bell.hidden = false;
    const list = read('notif', []);
    const unread = list.filter((n) => !n.read).length;
    const num = bell.querySelector('.ft-num');
    num.hidden = !unread;
    num.textContent = unread > 9 ? '9+' : unread;
    const canAsk = 'Notification' in window && Notification.permission === 'default';
    panel.innerHTML = '<b>Notifikasi</b>'
      + (canAsk ? '<button type="button" class="ft-allow">Aktifkan notifikasi perangkat</button>' : '')
      + (list.length ? list.map((n) => `<a href="#pesanan"><span>${esc(n.text)}</span><small>${new Date(n.at).toLocaleString('id-ID')}</small></a>`).join('')
        : '<p>Belum ada notifikasi.</p>');
  }

  bell.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      renderNotif();                                   // tampilkan dulu, lalu tandai terbaca
      write('notif', read('notif', []).map((n) => ({ ...n, read: true })));
      bell.querySelector('.ft-num').hidden = true;
    }
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('.ft-allow')) { e.stopPropagation(); Notification.requestPermission().then(renderNotif); return; }
    if (!panel.contains(e.target)) panel.hidden = true;
  }, true);

  async function notify(text) {
    write('notif', [{ text, at: Date.now(), read: false }, ...read('notif', [])].slice(0, 30));
    renderNotif();
    toast(text);
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opt = { body: text, icon: 'foto/favicon.png' };
    try {
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (reg) await reg.showNotification('Solace Coffee', opt);
      else new Notification('Solace Coffee', opt);
    } catch (e) { /* browser tidak mendukung */ }
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  /* ================= LIVE ORDER TRACKING ================= */
  const stateOf = (o) => o.status + '|' + (o.status_pembayaran === 'berhasil' ? 1 : 0);
  const active = (o) => o.status === 'menunggu' || o.status === 'diproses';

  function message(o, old) {
    if (!old) return `Pesanan #${o.id} diterima.`;
    if (o.status === 'selesai') return `Pesanan #${o.id} sudah selesai. Selamat menikmati!`;
    if (o.status === 'dibatalkan') return `Pesanan #${o.id} dibatalkan.`;
    if (o.status === 'diproses') return `Pesanan #${o.id} sedang diproses.`;
    return `Pembayaran pesanan #${o.id} berhasil.`;
  }

  async function sync() {
    clearTimeout(timer);
    if (busy || !loggedIn()) return;
    busy = true;
    try {
      const list = await api('/pesanan/user/' + user.id, 'GET');
      const seen = read('seen', null);                 // null = pertama kali, jangan kirim notifikasi
      let changed = false;
      const next = {};
      list.forEach((o) => {
        next[o.id] = stateOf(o);
        if (seen && seen[o.id] !== next[o.id]) { changed = true; notify(message(o, seen[o.id])); }
      });
      write('seen', next);
      orders = list;
      if (changed) loadOrders(); else decorate();
    } catch (e) { /* jaringan putus, coba lagi nanti */ }
    busy = false;
    // hemat kuota hosting: cepat hanya jika ada pesanan aktif
    const delay = !orders.some(active) ? 60000 : (document.hidden ? 30000 : 10000);
    timer = setTimeout(sync, delay);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

  function tracker(o) {
    if (o.status === 'dibatalkan') return '<div class="ft-cancel">Pesanan dibatalkan</div>';
    const paid = o.status_pembayaran === 'berhasil';
    const at = o.status === 'selesai' ? 3 : o.status === 'diproses' ? 2 : paid ? 1 : 0;
    return (active(o) ? '<div class="ft-live">Lacak langsung</div>' : '')
      + '<ol class="ft-track">' + STEPS.map((s, i) => `<li class="${i <= at ? 'done' : ''} ${i === at && active(o) ? 'now' : ''}">${s}</li>`).join('') + '</ol>';
  }

  function decorate() {
    document.querySelectorAll('#orders .order[data-id]').forEach((card) => {
      const o = orders.find((x) => x.id === +card.dataset.id);
      if (!o) return;
      let box = card.querySelector('.ft-extra');
      if (!box) {
        box = document.createElement('div');
        box.className = 'ft-extra';
        card.appendChild(box);
      }
      const html = tracker(o) + `<div class="order-actions">
        <button class="btn btn-solid small" type="button" data-again="${o.id}">Pesan lagi</button>
        ${o.status_pembayaran === 'berhasil' ? `<button class="btn small" type="button" data-receipt="${o.id}">Struk digital</button>` : ''}</div>`;
      if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
    });
  }

  /* ================= PESAN LAGI ================= */
  function orderAgain(o) {
    if (!menu.length) return toast('Menu masih dimuat, coba sebentar lagi', true);
    let skipped = 0;
    o.items.forEach((i) => {
      if (!menu.some((m) => m.id === i.menu_id)) { skipped++; return; }
      const k = cartKey(i.menu_id, i.opsi);
      cart[k] = Math.min(MAX_QTY, (cart[k] || 0) + i.jumlah);
    });
    saveCart(); renderCart();
    if (skipped === o.items.length) return toast('Menu di pesanan ini sudah tidak tersedia', true);
    openDrawer();
    toast(skipped ? skipped + ' menu sudah tidak tersedia, sisanya masuk keranjang' : 'Masuk keranjang (harga terbaru)');
  }

  /* ================= STRUK DIGITAL ================= */
  function receipt(o) {
    document.querySelector('.ft-receipt-wrap')?.remove();
    const row = (a, b, c) => `<div class="ft-row ${c || ''}"><span>${a}</span><span>${b}</span></div>`;
    const el = document.createElement('div');
    el.className = 'ft-receipt-wrap';
    el.innerHTML = `<div class="ft-receipt" role="dialog" aria-label="Struk digital">
      <h3>Solace Coffee</h3>
      <p>Gampong Jawa, Langsa Kota, Aceh<br>0852-6099-4179</p><hr>
      ${row('No. pesanan', '#' + o.id)}
      ${row('Pelanggan', esc(o.nama_pelanggan))}
      ${row('Tanggal', fmtTgl(o.tanggal))}
      ${o.waktu_bayar ? row('Dibayar', fmtTgl(o.waktu_bayar)) : ''}
      ${row('Metode', esc(o.metode || '-'))}
      ${o.referensi ? row('Referensi', esc(o.referensi)) : ''}<hr>
      ${o.items.map((i) => row(`${esc(i.nama_menu)}<br><small>${i.jumlah} × ${rp(i.subtotal / i.jumlah)}</small>`, rp(i.subtotal))).join('')}<hr>
      ${+o.diskon ? row('Potongan', '- ' + rp(o.diskon)) : ''}
      ${row('Total', rp(o.total_harga), 'ft-total')}
      <p><b>LUNAS</b><br>${o.penyedia === 'SIMULASI' ? 'Pembayaran simulasi, bukan bukti bayar asli' : 'Terima kasih!'}</p>
      <div class="ft-actions"><button type="button" data-print>Cetak / Simpan PDF</button><button type="button" data-close>Tutup</button></div>
    </div>`;
    el.addEventListener('click', (e) => {
      if (e.target === el || e.target.closest('[data-close]')) el.remove();
      else if (e.target.closest('[data-print]')) window.print();
    });
    document.body.appendChild(el);
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-again],[data-receipt]');
    if (!b) return;
    const o = orders.find((x) => x.id === +(b.dataset.again || b.dataset.receipt));
    if (!o) return;
    if (b.dataset.again) orderAgain(o); else receipt(o);
  });

  /* ================= FAVORIT ================= */
  const section = document.createElement('div');
  section.className = 'ft-favs';
  section.hidden = true;
  $('tabs').before(section);

  const heart = (id) => `<button type="button" class="ft-heart ${favs.includes(id) ? 'on' : ''}" data-fav="${id}" aria-label="Favorit" aria-pressed="${favs.includes(id)}">♥</button>`;

  function renderFavs() {
    $('menuGrid').querySelectorAll('.card').forEach((card) => {
      const id = +(card.querySelector('.add-btn')?.getAttribute('onclick') || '').match(/\d+/)?.[0];
      if (!id) return;
      card.querySelector('.ft-heart')?.remove();
      card.insertAdjacentHTML('beforeend', heart(id));
    });
    const list = favs.map((id) => menu.find((m) => m.id === id)).filter(Boolean);
    section.hidden = !list.length;
    section.innerHTML = '<h3>Favoritmu</h3><div class="ft-fav-list">' + list.map((m) => `
      <div class="ft-fav">${heart(m.id)}<b>${esc(m.nama_menu)}</b><span>${rp(m.harga)}</span>
        <button class="add-btn" type="button" onclick="addToCart(${m.id})">Tambah</button></div>`).join('') + '</div>';
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-fav]');
    if (!b) return;
    if (!loggedIn()) return openAuth('login', 'Masuk dulu untuk menyimpan favorit.');
    const id = +b.dataset.fav, had = favs.includes(id);
    const before = favs;
    favs = had ? favs.filter((x) => x !== id) : [id, ...favs];
    renderFavs();
    try { await api('/favorit/' + id, had ? 'DELETE' : 'PUT'); }
    catch (err) { favs = before; renderFavs(); toast(err.message, true); }
  });

  /* ================= MULAI ================= */
  new MutationObserver(renderFavs).observe($('menuGrid'), { childList: true });
  new MutationObserver(() => {
    decorate();
    clearTimeout(debounce);
    debounce = setTimeout(sync, 300);
  }).observe($('orders'), { childList: true });

  // app.js memvalidasi sesi dulu, jadi tunggu sebentar
  setTimeout(async () => {
    renderNotif();
    if (!loggedIn()) return;
    sync();
    try { favs = await api('/favorit', 'GET'); } catch (e) { /* abaikan */ }
    renderFavs();
  }, 500);
})();