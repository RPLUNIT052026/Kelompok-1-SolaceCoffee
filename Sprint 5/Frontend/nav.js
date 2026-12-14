'use strict';
/* nav.js — navbar floating pill + efek ripple tombol untuk index.html dan admin.html.
   Tidak mengubah logika app.js / admin.js. */
(function () {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pill = document.getElementById('pill');
  const links = document.getElementById('links');

  /* ---- Pill: mengecil saat scroll ---- */
  if (pill) {
    const onScroll = () => pill.classList.toggle('scrolled', window.scrollY > 40);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ---- Indikator link (jika ada link anchor) ---- */
  if (links) {
    const ind = links.querySelector('.ind');
    const anchors = () => [...links.querySelectorAll('a[href^="#"]')].filter((a) => a.offsetParent !== null);
    let current = null;

    const move = (a) => {
      if (!ind || !a) return;
      ind.style.width = a.offsetWidth + 'px';
      ind.style.transform = `translateX(${a.offsetLeft}px)`;
      ind.style.opacity = 1;
    };
    const setActive = (a) => {
      current = a;
      links.querySelectorAll('a').forEach((x) => x.classList.toggle('active', x === a));
      move(a);
    };
    links.addEventListener('mouseover', (e) => { const a = e.target.closest('a'); if (a) move(a); });
    links.addEventListener('mouseleave', () => move(current));

    const track = () => {
      const list = anchors();
      if (!list.length) return;
      const y = window.scrollY + window.innerHeight * 0.35;
      let hit = list[0];
      list.forEach((a) => {
        const s = document.querySelector(a.getAttribute('href'));
        if (s && s.offsetParent !== null && s.offsetTop <= y) hit = a;
      });
      if (hit !== current) setActive(hit);
    };
    window.addEventListener('scroll', track, { passive: true });
    window.addEventListener('resize', () => move(current));
    // link "Riwayat Pesanan" muncul/hilang setelah login -> posisi ulang
    new MutationObserver(() => { track(); move(current); }).observe(links, { subtree: true, attributes: true, attributeFilter: ['style'] });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(track);
    setTimeout(track, 120);
    links.addEventListener('click', () => setTimeout(track, 700));
  }

  /* ---- Badge keranjang: sembunyi jika 0, "bump" saat bertambah ---- */
  const cnt = document.getElementById('cartCount');
  if (cnt) {
    let last = cnt.textContent.trim();
    const sync = () => {
      const v = cnt.textContent.trim();
      cnt.classList.toggle('zero', v === '' || v === '0');
      if (v !== last && !reduce) { cnt.classList.remove('bump'); void cnt.offsetWidth; cnt.classList.add('bump'); }
      last = v;
    };
    new MutationObserver(sync).observe(cnt, { childList: true, characterData: true, subtree: true });
    sync();
  }

  /* ---- Ripple untuk semua tombol ---- */
  if (!reduce) {
    document.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('.btn, .add-btn, .confirm-btn, .checkout-btn, .oauth-btn');
      if (!b) return;
      const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height);
      const s = document.createElement('span');
      s.className = 'ripple';
      s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
      if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
      b.style.overflow = 'hidden';
      b.appendChild(s);
      setTimeout(() => s.remove(), 700);
    });
  }
})();

/* ---- Gerbang login: halaman user (index.html) hanya terbuka setelah berhasil login ----
   - Belum login & buka langsung  -> dialihkan ke landing.html
   - Dari tombol Masuk/Daftar (?auth=...) -> modal login tampil seperti biasa
   - Begitu login berhasil (token tersimpan) -> halaman user dimuat ulang dan terbuka
   - Logout -> kembali ke landing.html
   Hanya berlaku untuk halaman .page-app (admin tidak terpengaruh). */
(function () {
  if (!document.body.classList.contains('page-app')) return;
  const LANDING = 'landing.html';
  const looksJwt = (v) => typeof v === 'string' && /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(v);

  function readToken() {            // melempar error jika storage diblokir browser
    for (const store of [window.localStorage, window.sessionStorage]) {
      const direct = store.getItem('sc_token');
      if (looksJwt(direct)) return direct;
      for (let i = 0; i < store.length; i++) {
        const raw = store.getItem(store.key(i));
        if (looksJwt(raw)) return raw;
        try { const o = JSON.parse(raw); if (o && looksJwt(o.token)) return o.token; } catch (e) { /* bukan JSON */ }
      }
    }
    return null;
  }

  let token;
  try { token = readToken(); } catch (e) { return; } // storage diblokir: jangan mengunci halaman

  // sudah login: pantau logout
  if (token) {
    setInterval(() => { try { if (!readToken()) location.replace(LANDING); } catch (e) { /* abaikan */ } }, 1000);
    return;
  }

  // belum login & tidak datang dari tombol Masuk/Daftar/Google.
  // app.js bisa menghapus ?auth= dari alamat setelah modal dibuka, jadi alamat ASLI saat
  // halaman dibuka ikut diperiksa (performance navigation entry), bukan hanya location.search.
  const modalOv = document.getElementById('modalOverlay');
  let firstUrl = '';
  try { firstUrl = (performance.getEntriesByType('navigation')[0] || {}).name || ''; } catch (e) { /* abaikan */ }
  const fromAuth = /[?&](auth|oauth)=/.test(location.search) || /[?&](auth|oauth)=/.test(firstUrl) ||
    !!(modalOv && modalOv.classList.contains('open')) || !!document.querySelector('.auth-card');
  if (!fromAuth) { location.replace(LANDING); return; }

  // belum login, datang dari tombol Masuk/Daftar: biarkan halaman & modal tampil apa adanya
  // (tidak ada yang disembunyikan). Tunggu login berhasil, atau kembali ke landing jika modal ditutup.
  const t0 = Date.now();
  let seenOpen = false;
  const timer = setInterval(() => {
    let tk = null;
    try { tk = readToken(); } catch (e) { /* abaikan */ }
    if (tk) { clearInterval(timer); location.replace('index.html'); return; } // login berhasil
    const ov = document.getElementById('modalOverlay');
    const open = !!(ov && ov.classList.contains('open'));
    if (open) seenOpen = true;
    else if (seenOpen && Date.now() - t0 > 1000) { clearInterval(timer); location.replace(LANDING); } // modal ditutup
  }, 400);
})();

/* ---- Hapus tombol Facebook di modal login/daftar (sementara, sampai dihapus di app.js asli) ---- */
(function () {
  const clean = () => {
    document.querySelectorAll('.auth-social').forEach((box) => {
      [...box.children].forEach((el) => { if (/facebook/i.test(el.outerHTML)) el.remove(); });
      box.style.gridTemplateColumns = '1fr';
    });
    document.querySelectorAll('.oauth-btn').forEach((b) => { if (/facebook/i.test(b.outerHTML)) b.remove(); });
  };
  new MutationObserver(clean).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', clean);
  clean();
})();