'use strict';
/* landing.js — Solace Coffee
   Navbar floating pill, hero minuman berputar, animasi tombol, reveal, menu dari API,
   + Lenis (smooth scroll), Vanta NET (background hero), Motion (animasi card),
   dan marquee menu.
   Library dimuat lewat <script> CDN di landing.html (THREE, VANTA, Lenis, Motion). */
const API = new URL('api', document.baseURI).pathname.replace(/\/$/, '');
const KATEGORI = ['Kopi', 'Non-Kopi', 'Snack', 'Makanan Berat', 'Dessert'];
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (id) => document.getElementById(id);
const rp = (n) => 'Rp ' + Number(n).toLocaleString('id-ID');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================= 0a. LENIS: SMOOTH SCROLL ================= */
let lenis = null;
(function () {
  if (reduce || typeof Lenis === 'undefined') return;
  lenis = new Lenis({
    duration: 1.15,
    easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
    smoothWheel: true,
  });
  const raf = (time) => { lenis.raf(time); requestAnimationFrame(raf); };
  requestAnimationFrame(raf);

  // klik link anchor (#menu, #lokasi, dst.) ikut scroll halus Lenis
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href');
    if (id.length < 2) return;
    const target = document.querySelector(id);
    if (!target) return;
    e.preventDefault();
    lenis.scrollTo(target, { offset: -90, duration: 1.3 });
  });
})();

/* ================= 0b. VANTA NET: BACKGROUND HERO (warna brand) ================= */
(function () {
  const el = document.getElementById('vantaHero');
  const hero = document.getElementById('beranda');
  if (!el || reduce || typeof VANTA === 'undefined' || typeof THREE === 'undefined') return;
  let fx = null;
  const mobile = window.matchMedia('(max-width:760px)').matches;

  function start() {
    if (fx) return;
    fx = VANTA.NET({
      el,
      THREE,
      mouseControls: true,
      touchControls: false,
      gyroControls: false,
      minHeight: 200,
      minWidth: 200,
      scale: 1,
      scaleMobile: 1,
      color: 0xb4571f,          // --caramel (garis & titik)
      backgroundColor: 0xfff8f0, // --cream
      backgroundAlpha: 0,        // transparan: gradient halaman tetap terlihat
      points: mobile ? 7 : 11,
      maxDistance: mobile ? 17 : 21,
      spacing: mobile ? 17 : 19,
      showDots: true,
    });
  }
  function stop() { if (fx) { fx.destroy(); fx = null; } }

  // hemat baterai/GPU: aktif hanya saat hero terlihat
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((l) => l.forEach((en) => (en.isIntersecting ? start() : stop())), { threshold: 0.05 }).observe(hero);
  } else start();
})();

/* ================= 0c. MOTION: helper animasi card ================= */
const M = window.Motion || null;
const EASE = [0.22, 1, 0.36, 1];
const canHover = window.matchMedia('(hover:hover)').matches;

/** Animasi masuk (fade + naik + scale, berurutan) saat grup elemen terlihat di layar */
function motionIn(container, selector) {
  const items = [...container.querySelectorAll(selector)];
  if (!items.length) return;
  if (!M || reduce) return; // tanpa Motion: card langsung tampil normal
  items.forEach((el) => { el.style.opacity = 0; });
  const stopObs = M.inView(container, () => {
    M.animate(items,
      { opacity: [0, 1], y: [44, 0], scale: [0.94, 1] },
      { duration: 0.75, delay: M.stagger(0.08), ease: EASE });
    if (typeof stopObs === 'function') stopObs();
  }, { amount: 0.12 });
}

/** Animasi hover (spring) untuk card; gambar di dalamnya ikut zoom halus */
function motionHover(container, selector, opts) {
  if (!M || reduce || !canHover) return;
  const o = Object.assign({ y: -8, scale: 1.02, img: 1.08 }, opts);
  container.querySelectorAll(selector).forEach((el) => {
    const img = el.querySelector('img, svg');
    const spring = { type: 'spring', stiffness: 320, damping: 22 };
    el.addEventListener('pointerenter', () => {
      M.animate(el, { y: o.y, scale: o.scale }, spring);
      if (img) M.animate(img, { scale: o.img }, { duration: 0.6, ease: EASE });
    });
    el.addEventListener('pointerleave', () => {
      M.animate(el, { y: 0, scale: 1 }, spring);
      if (img) M.animate(img, { scale: 1 }, { duration: 0.6, ease: EASE });
    });
  });
}

// card statis (keunggulan)
(function () {
  const perks = document.querySelector('.perks-in');
  if (!perks) return;
  motionIn(perks, 'li');
  motionHover(perks, 'li', { y: -4, scale: 1.03, img: 1 });
})();

/* ================= 1. NAVBAR PILL ================= */
(function () {
  const pill = $('pill'), links = $('links'), ind = links.querySelector('.ind');
  const anchors = [...links.querySelectorAll('a')];
  let current = anchors[0];

  function moveInd(a) {
    if (!a) return;
    ind.style.width = a.offsetWidth + 'px';
    ind.style.transform = `translateX(${a.offsetLeft}px)`;
    ind.style.opacity = 1;
  }
  anchors.forEach((a) => {
    a.addEventListener('mouseenter', () => moveInd(a));
    a.addEventListener('focus', () => moveInd(a));
  });
  links.addEventListener('mouseleave', () => moveInd(current));

  function setActive(href) {
    const a = anchors.find((x) => x.getAttribute('href') === href);
    if (!a) return;
    current = a;
    anchors.forEach((x) => x.classList.toggle('active', x === a));
    moveInd(a);
  }

  // section aktif saat scroll
  const secs = anchors.map((a) => document.querySelector(a.getAttribute('href'))).filter(Boolean);
  function onScroll() {
    pill.classList.toggle('scrolled', window.scrollY > 40);
    const y = window.scrollY + window.innerHeight * 0.35;
    let id = secs[0].id;
    secs.forEach((s) => { if (s.offsetTop <= y) id = s.id; });
    setActive('#' + id);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => moveInd(current));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => moveInd(current));
  onScroll();
  setTimeout(() => moveInd(current), 100);

  // mobile
  const burger = $('burger');
  const toggle = (open) => {
    pill.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', open);
  };
  burger.addEventListener('click', () => toggle(!pill.classList.contains('open')));
  pill.querySelectorAll('.mobile a').forEach((a) => a.addEventListener('click', () => toggle(false)));
  document.addEventListener('click', (e) => { if (!pill.contains(e.target)) toggle(false); });
})();

/* ================= 2. HERO: MINUMAN BERPUTAR ================= */
(function () {
  const ring = $('ring'), slots = [...ring.querySelectorAll('.slot')], dotsEl = $('dots'), cap = document.querySelector('.caption');
  const N = slots.length;
  let step = 0, timer = null;

  dotsEl.innerHTML = slots.map((_, i) => `<button aria-label="Minuman ${i + 1}"></button>`).join('');
  const dots = [...dotsEl.children];

  function render() {
    ring.style.transform = `rotate(${-step * 120}deg)`;
    const act = ((step % N) + N) % N;
    slots.forEach((s, j) => {
      // putar balik agar gambar tetap tegak
      s.querySelector('.wrap').style.transform = `rotate(${-j * 120 + step * 120}deg)`;
      s.classList.toggle('on', j === act);
    });
    dots.forEach((d, j) => d.classList.toggle('on', j === act));
    cap.classList.add('swap');
    setTimeout(() => {
      $('capName').textContent = slots[act].dataset.name;
      $('capTag').innerHTML = slots[act].dataset.tag;
      cap.classList.remove('swap');
    }, 350);
  }
  function go(to) { step = to; render(); restart(); }
  function restart() {
    clearInterval(timer);
    if (!reduce) timer = setInterval(() => { step++; render(); }, 4500);
  }
  $('next').addEventListener('click', () => go(step + 1));
  $('prev').addEventListener('click', () => go(step - 1));
  dots.forEach((d, i) => d.addEventListener('click', () => {
    const act = ((step % N) + N) % N;
    go(step + (i - act)); // putar lewat jalur terdekat
  }));
  const stage = $('stage');
  stage.addEventListener('mouseenter', () => clearInterval(timer));
  stage.addEventListener('mouseleave', restart);

  slots.forEach((s) => s.querySelector('.wrap').style.transition = 'none');
  render();
  requestAnimationFrame(() => requestAnimationFrame(() => slots.forEach((s) => s.querySelector('.wrap').style.transition = '')));
  restart();
})();

/* ================= 3. ANIMASI TOMBOL: ripple + magnetic ================= */
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.btn');
  if (!b || reduce) return;
  const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height);
  const s = document.createElement('span');
  s.className = 'ripple';
  s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  b.appendChild(s);
  setTimeout(() => s.remove(), 700);
});
if (!reduce && window.matchMedia('(hover:hover)').matches) {
  document.querySelectorAll('[data-magnetic]').forEach((el) => {
    el.addEventListener('mousemove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.18}px,${(e.clientY - r.top - r.height / 2) * 0.28 - 3}px)`;
    });
    el.addEventListener('mouseleave', () => { el.style.transform = ''; });
  });
}

/* ================= 4. REVEAL SAAT SCROLL ================= */
(function () {
  const els = document.querySelectorAll('[data-reveal]');
  if (!('IntersectionObserver' in window) || reduce) { els.forEach((e) => e.classList.add('in')); return; }
  const io = new IntersectionObserver((list) => list.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
  }), { threshold: 0.12 });
  els.forEach((el, i) => { el.style.transitionDelay = (i % 4) * 90 + 'ms'; io.observe(el); });
})();

/* ================= 5. MENU DARI API ================= */
const CUP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h13v4a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6V9z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H16.5"/><path d="M8 3c-1 1.5 1 2.5 0 4M12 3c-1 1.5 1 2.5 0 4"/></svg>';
const ARROW = '<svg class="ic"><use href="#i-arrow"/></svg>';
let menu = [];
let activeKategori = 'Kopi';

async function loadMenu() {
  try {
    const res = await fetch(API + '/menu');
    if (!res.ok) throw new Error();
    menu = await res.json();
  } catch (e) {
    $('menuGrid').innerHTML = '<div class="empty-msg">Menu belum dapat dimuat. Pastikan server berjalan, lalu muat ulang halaman.</div>';
    $('sigRow').innerHTML = '';
    return;
  }
  renderSignature();
  renderMenu();
  renderMarquee();
}

function setKategori(k) { activeKategori = k; renderMenu(); }

function renderSignature() {
  const pool = menu.filter((m) => m.kategori === 'Kopi' || m.kategori === 'Non-Kopi');
  const pick = [...pool.filter((m) => m.gambar), ...pool.filter((m) => !m.gambar)].slice(0, 5);
  const row = $('sigRow');
  row.innerHTML = pick.map((m) => `
    <a class="sig-card" href="#menu">
      <div class="pic">${m.gambar ? `<img src="${esc(m.gambar)}" alt="${esc(m.nama_menu)}" loading="lazy">` : CUP}</div>
      <div class="foot-r"><span>${esc(m.nama_menu)}</span><span class="go">${ARROW}</span></div>
    </a>`).join('');
  motionIn(row, '.sig-card');
  motionHover(row, '.sig-card', { y: -10, scale: 1.03, img: 1.1 });
}

function renderMenu() {
  const cats = KATEGORI.filter((k) => menu.some((m) => m.kategori === k));
  if (!cats.length) { $('tabs').innerHTML = ''; $('menuGrid').innerHTML = '<div class="empty-msg">Belum ada menu.</div>'; return; }
  if (!cats.includes(activeKategori)) activeKategori = cats[0];
  $('tabs').innerHTML = cats.map((c) => `<button class="tab ${c === activeKategori ? 'active' : ''}" data-k="${esc(c)}">${esc(c)}</button>`).join('');
  $('tabs').querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setKategori(b.dataset.k)));
  const grid = $('menuGrid');
  grid.innerHTML = menu.filter((m) => m.kategori === activeKategori).map((m) => `
    <article class="card">
      <div class="pic">${m.gambar ? `<img src="${esc(m.gambar)}" alt="${esc(m.nama_menu)}" loading="lazy">` : CUP}</div>
      <div class="body">
        <h3>${esc(m.nama_menu)}</h3>
        <div class="desc">${esc(m.deskripsi || '')}</div>
        <span class="price">${rp(m.harga)}</span>
      </div>
    </article>`).join('');
  motionIn(grid, '.card');
  motionHover(grid, '.card', { y: -10, scale: 1.02, img: 1.1 });
}

/* ================= 6. MARQUEE SLIDER MENU ================= */
function renderMarquee() {
  const sec = $('marquee');
  if (!sec || menu.length < 3) return;
  const rows = menu.length >= 6
    ? [menu.filter((_, i) => i % 2 === 0), menu.filter((_, i) => i % 2 === 1)]
    : [menu, []];

  const item = (m) => `
    <div class="mq-item">
      <div class="mq-pic">${m.gambar ? `<img src="${esc(m.gambar)}" alt="" loading="lazy">` : CUP}</div>
      <div class="mq-txt"><b>${esc(m.nama_menu)}</b><span>${rp(m.harga)}</span></div>
    </div>`;

  rows.forEach((list, i) => {
    const box = $('mqRow' + (i + 1));
    if (!list.length) { box.remove(); return; }
    // ulang daftar agar satu track selalu lebih lebar dari layar
    let pool = list;
    while (pool.length < 8) pool = pool.concat(list);
    const html = pool.map(item).join('');
    box.innerHTML = `<div class="mq-track">${html}</div><div class="mq-track" aria-hidden="true">${html}</div>`;
    box.style.setProperty('--mq-dur', Math.max(28, pool.length * 4.5) + 's');
    box.querySelectorAll('.mq-track').forEach((t) => t.style.setProperty('--mq-dur', Math.max(28, pool.length * 4.5) + 's'));
  });
  sec.hidden = false;

  // card marquee: masuk halus + hover spring
  if (M && !reduce) {
    M.inView(sec, () => {
      M.animate(sec.querySelectorAll('.mq-row'), { opacity: [0, 1], y: [30, 0] }, { duration: 0.8, delay: M.stagger(0.15), ease: EASE });
    }, { amount: 0.2 });
  }
  motionHover(sec, '.mq-item', { y: -5, scale: 1.05, img: 1.12 });
}

loadMenu();