'use strict';
/* app.js — Solace Coffee (halaman pesan / index.html)
   Dibangun ulang: login & daftar (email + Google), daftar menu, keranjang, checkout,
   pembayaran (lewat payment.js / window.snap), dan riwayat pesanan.
   Urutan script di index.html: payment.js -> app.js -> nav.js */

const API = new URL('api', document.baseURI).pathname.replace(/\/$/, '');
const KATEGORI = ['Kopi', 'Non-Kopi', 'Snack', 'Makanan Berat', 'Dessert'];
const MAX_QTY = 50;

const $ = (id) => document.getElementById(id);
const rp = (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CUP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" width="64" height="64"><path d="M4 9h13v4a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6V9z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H16.5"/><path d="M8 3c-1 1.5 1 2.5 0 4M12 3c-1 1.5 1 2.5 0 4"/></svg>';

/* ================= STATE & STORAGE ================= */
// admin diarahkan ke panel admin (admin.html), pelanggan ke halaman pesan (index.html)
const halamanUntuk = (u) => (u && u.role === 'admin' ? 'admin.html' : 'index.html');

let token = null;
let user = null;
let menu = [];
let cart = {};                 // { "menuId|ukuran|gula|es|topping": jumlah }
let opsi = null;               // pilihan kustomisasi dari server
let activeKategori = 'Kopi';

function loadSession() {
  try {
    token = localStorage.getItem('sc_token') || null;
    user = JSON.parse(localStorage.getItem('sc_user') || 'null');
    cart = JSON.parse(localStorage.getItem('sc_cart') || '{}') || {};
  } catch (e) { token = null; user = null; cart = {}; }
  if (!token) user = null;
}
function saveSession(t, u) {
  token = t; user = u;
  try {
    if (t) { localStorage.setItem('sc_token', t); localStorage.setItem('sc_user', JSON.stringify(u)); }
    else { localStorage.removeItem('sc_token'); localStorage.removeItem('sc_user'); }
  } catch (e) { /* storage diblokir */ }
}
function saveCart() { try { localStorage.setItem('sc_cart', JSON.stringify(cart)); } catch (e) { /* abaikan */ } }

/* ================= API ================= */
async function api(path, method, body, auth) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth !== false && token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(API + path, { method: method || 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* tanpa body */ }
  if (!res.ok) {
    if (res.status === 401 && token && auth !== false) { saveSession(null, null); location.replace('landing.html'); }
    throw new Error((data && data.message) || 'Terjadi kesalahan, coba lagi');
  }
  return data;
}

/* ================= TOAST & STYLE TAMBAHAN ================= */
(function () {
  const s = document.createElement('style');
  s.textContent = `
  .sc-toast{position:fixed;left:50%;bottom:28px;z-index:100001;max-width:calc(100vw - 32px);padding:12px 20px;border-radius:99px;background:rgba(59,36,24,.96);color:#FFF3E2;
    font:500 14px Poppins,system-ui,sans-serif;box-shadow:0 18px 36px -14px rgba(42,24,16,.7);opacity:0;transform:translate(-50%,12px);transition:opacity .3s,transform .4s cubic-bezier(.22,1,.36,1);pointer-events:none}
  .sc-toast.show{opacity:1;transform:translate(-50%,0)}
  .sc-toast.err{background:#8A2A1E}
  .cart-item .meta{font-size:12.5px;color:var(--muted)}
  .cart-item .qty span{min-width:18px;text-align:center;font-weight:600}
  .order .meta{font-size:12.5px;color:var(--muted)}
  .order .tot{font-weight:700;color:var(--caramel)}
  .modal .summary{margin:14px 0}
  .modal .sum-row{display:flex;justify-content:space-between;gap:12px;padding:8px 0;font-size:14px;border-bottom:1px dashed rgba(59,36,24,.15)}
  .modal .sum-row.total{border-bottom:0;font-weight:700;font-size:16px}
  `;
  document.head.appendChild(s);
})();
let toastTimer;
function toast(msg, isErr) {
  let t = document.querySelector('.sc-toast');
  if (!t) { t = document.createElement('div'); t.className = 'sc-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.toggle('err', !!isErr);
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ================= NAVBAR: area login ================= */
function renderAuthArea() {
  const area = $('authArea');
  const loggedIn = !!(token && user);
  $('cartBtn').style.display = loggedIn ? '' : 'none';
  $('navPesanan').style.display = loggedIn ? '' : 'none';
  $('pesanan').style.display = loggedIn ? '' : 'none';
  if (loggedIn) {
    area.innerHTML = `<span>Halo, <b>${esc(user.nama)}</b></span><button class="btn small" type="button" onclick="logout()">Keluar</button>`;
  } else {
    area.innerHTML = `<button class="btn small" type="button" onclick="openAuth('login')">Masuk</button><button class="btn btn-solid small" type="button" onclick="openAuth('daftar')">Daftar</button>`;
  }
  renderCartBadge();
}

function logout() {
  saveSession(null, null);
  cart = {}; saveCart();
  location.replace('landing.html');
}

/* ================= MODAL (dipakai login & checkout) ================= */
function openModal(html) {
  $('modalBody').innerHTML = html;
  $('modalOverlay').classList.add('open');
}
function closeModal() {
  $('modalOverlay').classList.remove('open');
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('modalOverlay').classList.contains('open')) closeModal(); });
$('modalOverlay').addEventListener('click', (e) => { if (e.target === $('modalOverlay')) closeModal(); });

/* ================= LOGIN & DAFTAR ================= */
const EYE = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M4 4l16 16"/></svg>';
const GOOGLE = '<svg class="oauth-icon" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';

/* ---- ikon & gaya modal login/daftar (disuntik sekali, tidak perlu file CSS tambahan) ---- */
const IC = {
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20c0-3.6 3.4-6 7.5-6s7.5 2.4 7.5 6"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  table: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h16M6 9v10M18 9v10M3 9l1.5-4h15L21 9"/></svg>',
  card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="3"/><path d="M3 10.5h18"/></svg>',
};

(function injectAuthCss() {
  if (document.getElementById('auth-pro-css')) return;
  const st = document.createElement('style');
  st.id = 'auth-pro-css';
  st.textContent = `
  .page-app .modal:has(.auth-card){max-width:1000px;border-radius:36px;max-height:calc(100vh - 28px);background:#FFF8F0;
    box-shadow:0 50px 100px -30px rgba(42,24,16,.75),0 0 0 1px rgba(255,255,255,.5) inset}
  .page-app .auth-card{min-height:0}

  /* ---------- panel kiri ---------- */
  .page-app .auth-art{position:relative;isolation:isolate;margin:12px;padding:34px 32px 0;border-radius:28px;overflow:hidden;color:#FFEBD3;
    background:
      radial-gradient(110% 60% at 90% -15%,rgba(240,183,124,.3),transparent 62%),
      radial-gradient(90% 60% at 0% 100%,rgba(180,87,31,.55),transparent 65%),
      linear-gradient(160deg,#6B3A1E 0%,#3B2418 55%,#26150D 100%)}
  .page-app .auth-art::before{display:none}
  .page-app .auth-art::after{content:"";position:absolute;inset:0;z-index:-1;opacity:.16;mix-blend-mode:overlay;pointer-events:none;
    background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
  .page-app .art-orb{position:absolute;z-index:-1;border-radius:50%;filter:blur(40px);pointer-events:none;animation:orbDrift 14s ease-in-out infinite}
  .page-app .art-orb.o1{width:220px;height:220px;right:-70px;top:-60px;background:rgba(240,183,124,.38)}
  .page-app .art-orb.o2{width:200px;height:200px;left:-80px;bottom:90px;background:rgba(210,123,55,.35);animation-delay:-6s}
  @keyframes orbDrift{0%,100%{transform:translate(0,0) scale(1)}50%{transform:translate(18px,-22px) scale(1.12)}}
  .page-app .art-badge{display:inline-flex;align-items:center;gap:8px;padding:6px 14px 6px 8px;border-radius:99px;background:rgba(255,243,226,.12);
    border:1px solid rgba(255,243,226,.22);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-size:12.5px;font-weight:500;letter-spacing:.04em;color:#FFF3E2}
  .page-app .art-badge i{width:8px;height:8px;border-radius:50%;background:#7CD992;box-shadow:0 0 0 4px rgba(124,217,146,.25);animation:livePulse 2s ease-in-out infinite}
  @keyframes livePulse{50%{box-shadow:0 0 0 7px rgba(124,217,146,0)}}
  .page-app .auth-art h3{margin-top:18px;font-size:clamp(32px,3.4vw,44px);line-height:1.08;color:#FFF3E2}
  .page-app .auth-art h3 em{display:block;font-style:italic;font-weight:500;color:#F6C792}
  .page-app .auth-art p{margin-top:12px;max-width:30ch;font-size:14px;line-height:1.65;color:#F3D9BC}
  .page-app .art-perks{display:flex;flex-direction:column;gap:9px;margin-top:20px;list-style:none;padding:0}
  .page-app .art-perks li{display:flex;align-items:center;gap:11px;width:fit-content;padding:7px 16px 7px 8px;border-radius:99px;font-size:13px;font-weight:500;color:#FFF3E2;
    background:rgba(255,243,226,.09);border:1px solid rgba(255,243,226,.14);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);transition:transform .4s cubic-bezier(.22,1,.36,1),background .3s}
  .page-app .art-perks li:hover{transform:translateX(6px);background:rgba(255,243,226,.16)}
  .page-app .art-perks svg{width:26px;height:26px;padding:5px;border-radius:50%;flex:none;color:#3B2418;background:#F6C792}
  .page-app .coffee-art{position:relative;display:block;width:100%;max-width:340px;height:auto;margin:auto auto 0;filter:drop-shadow(0 22px 24px rgba(0,0,0,.3))}

  /* ---------- panel kanan ---------- */
  .page-app .auth-form{position:relative;max-width:470px;padding:30px 38px 26px;justify-content:center}
  .page-app .auth-form::before{content:"";position:absolute;right:-40px;top:-40px;width:200px;height:200px;border-radius:50%;pointer-events:none;
    background:radial-gradient(circle,rgba(240,183,124,.28),transparent 70%);z-index:-1}
  .page-app .auth-logo-row{margin-bottom:12px}
  .page-app .auth-logo{filter:drop-shadow(0 6px 10px rgba(59,36,24,.3))}
  .page-app .auth-tabs{position:relative;display:grid;grid-template-columns:1fr 1fr;margin:2px auto 18px;padding:4px;width:100%;border-radius:99px;background:rgba(59,36,24,.07)}
  .page-app .auth-tabs button{position:relative;z-index:1;padding:10px 0;border:0;background:none;border-radius:99px;font:600 14px var(--f-body);color:var(--muted);cursor:pointer;transition:color .3s}
  .page-app .auth-tabs button.on{color:#fff}
  .page-app .auth-tabs .tabind{position:absolute;top:4px;bottom:4px;left:4px;width:calc(50% - 4px);border-radius:99px;
    background:linear-gradient(135deg,var(--caramel),var(--caramel-2));box-shadow:0 8px 16px -8px rgba(180,87,31,.9);transition:transform .45s cubic-bezier(.22,1,.36,1)}
  .page-app .auth-tabs[data-mode="daftar"] .tabind{transform:translateX(100%)}
  .page-app .auth-form h2{font-size:32px}
  .page-app .auth-lead{margin:6px 0 18px}

  .page-app .auth-form .field{position:relative;margin-bottom:12px}
  .page-app .auth-form .field .ico{position:absolute;left:18px;top:50%;width:19px;height:19px;transform:translateY(-50%);color:#A38B79;pointer-events:none;transition:color .25s}
  .page-app .auth-form .field input{height:52px;padding:0 18px 0 48px;border:1.5px solid rgba(59,36,24,.12);box-shadow:0 6px 14px -12px rgba(59,36,24,.5);transition:border-color .25s,box-shadow .25s,background .25s}
  .page-app .auth-form .field input:hover{border-color:rgba(180,87,31,.35)}
  .page-app .auth-form .field input:focus{outline:none;border-color:var(--caramel-2);box-shadow:0 0 0 5px rgba(210,123,55,.18),0 10px 20px -14px rgba(180,87,31,.8)}
  .page-app .auth-form .field:focus-within .ico{color:var(--caramel)}
  .page-app .auth-form .field.bad input{border-color:#D14B3C;box-shadow:0 0 0 5px rgba(209,75,60,.12)}
  .page-app .auth-form .pass-wrap input{padding-right:54px}
  .page-app .pw-meter{display:none;gap:5px;margin:-2px 4px 4px}
  .page-app .pw-meter.show{display:flex;align-items:center}
  .page-app .pw-meter i{flex:1;height:5px;border-radius:9px;background:rgba(59,36,24,.12);transition:background .3s}
  .page-app .pw-meter small{margin-left:8px;font-size:11.5px;font-weight:600;min-width:46px;color:var(--muted)}
  .page-app .pw-meter[data-s="1"] i:nth-child(-n+1){background:#D14B3C}
  .page-app .pw-meter[data-s="2"] i:nth-child(-n+2){background:#E59A2F}
  .page-app .pw-meter[data-s="3"] i:nth-child(-n+3){background:#8DB34A}
  .page-app .pw-meter[data-s="4"] i:nth-child(-n+4){background:#3E9A55}

  .page-app .auth-form .confirm-btn{position:relative;display:flex;align-items:center;justify-content:center;gap:10px;height:54px;margin-top:8px;font:600 16px var(--f-head);letter-spacing:.05em}
  .page-app .auth-form .confirm-btn .spin{display:none;width:18px;height:18px;border:2.5px solid rgba(255,255,255,.4);border-top-color:#fff;border-radius:50%;animation:authSpin .7s linear infinite}
  .page-app .auth-form .confirm-btn.loading .spin{display:block}
  @keyframes authSpin{to{transform:rotate(360deg)}}
  .page-app .auth-divider{margin:16px 0 14px}
  .page-app .oauth-btn{height:50px;padding:0 16px;border-color:rgba(59,36,24,.14);font-weight:600;box-shadow:0 8px 16px -14px rgba(59,36,24,.6)}
  .page-app .oauth-btn:hover{background:#fff;border-color:var(--caramel-2)}
  .page-app .auth-foot{margin-top:14px;font-size:12.5px}
  .page-app .auth-foot b{color:var(--brown);font-weight:600}
  .page-app .auth-mhead{display:none}
  .page-app #authAlert .alert{display:flex;align-items:flex-start;gap:8px;margin-bottom:12px;animation:authRise .4s cubic-bezier(.22,1,.36,1) both}
  .page-app .auth-form.shake{animation:authShake .45s cubic-bezier(.36,.07,.19,.97)}
  @keyframes authShake{10%,90%{transform:translateX(-2px)}20%,80%{transform:translateX(4px)}30%,50%,70%{transform:translateX(-6px)}40%,60%{transform:translateX(6px)}}

  @media (prefers-reduced-motion:reduce){.page-app .art-orb,.page-app .art-badge i{animation:none}}
  @media (max-width:820px){
    .page-app .modal:has(.auth-card){max-width:480px;border-radius:30px}
    .page-app .auth-form{padding:0 22px 24px;max-width:none}
    .page-app .auth-mhead{display:block;margin:0 -22px 18px;padding:26px 64px 22px 24px;color:#FFF3E2;
      background:radial-gradient(100% 120% at 90% 0%,rgba(240,183,124,.5),transparent 60%),linear-gradient(160deg,#6B3A1E,#3B2418)}
    .page-app .auth-mhead b{display:block;font:600 24px/1.15 var(--f-head)}
    .page-app .auth-mhead b em{font-style:italic;font-weight:500;color:#F6C792}
    .page-app .auth-mhead span{display:block;margin-top:6px;font-size:13px;color:#F3D9BC}
    .page-app .auth-logo-row{display:none}
    .page-app .auth-x{background:rgba(255,243,226,.18);color:#FFF3E2}
  }`;
  document.head.appendChild(st);
})();

function authArt(mode) {
  const login = mode === 'login';
  return `
    <div class="auth-art">
      <span class="art-orb o1"></span><span class="art-orb o2"></span>
      <span class="art-badge"><i></i>Buka 08.00–00.00 WIB di Langsa</span>
      <h3>${login ? 'Tempat tenang <em>buat nugas.</em>' : 'Satu akun <em>untuk semua pesananmu.</em>'}</h3>
      <p>${login ? 'Kopi dibuat perlahan, buka 08.00–00.00 WIB, dan kamu boleh duduk lama.' : 'Pesan dari meja, bayar online, dan pantau statusnya.'}</p>
      <ul class="art-perks">
        <li>${IC.clock}Buka setiap hari, 08.00–00.00 WIB</li>
        <li>${IC.table}Pesan langsung dari meja</li>
        <li>${IC.card}Bayar online, pantau status</li>
      </ul>
      <svg class="coffee-art" viewBox="0 0 320 250" aria-hidden="true">
        <circle cx="160" cy="150" r="104" fill="#fff" opacity=".06"/>
        <circle cx="160" cy="150" r="68" fill="#fff" opacity=".07"/>
        <path class="steam s1" d="M135 84c-12-14 12-24 0-40"/><path class="steam s2" d="M160 82c-12-14 12-24 0-40"/><path class="steam s3" d="M185 84c-12-14 12-24 0-40"/>
        <g class="leaf l1"><path d="M48 222c-4-28 10-44 30-52 4 30-6 48-30 52z" fill="#7E9B6A"/><rect x="34" y="215" width="46" height="34" rx="4" fill="#F0B77C"/></g>
        <ellipse cx="160" cy="226" rx="104" ry="13" fill="#FFF3E2"/>
        <path d="M92 136h136v26a58 58 0 0 1-58 58h-20a58 58 0 0 1-58-58z" fill="#FFF3E2"/>
        <ellipse cx="160" cy="136" rx="68" ry="14" fill="#3B2418"/>
        <ellipse cx="160" cy="136" rx="52" ry="8" fill="#6B3A1E"/>
        <path d="M228 148h8a22 22 0 0 1 0 44h-14" fill="none" stroke="#FFF3E2" stroke-width="12" stroke-linecap="round"/>
        <path d="M100 170q60 20 122 0" fill="none" stroke="#F0B77C" stroke-width="7" stroke-linecap="round"/>
        <ellipse class="bean b1" cx="262" cy="96" rx="14" ry="8" fill="#8A5230" transform="rotate(25 262 96)"/>
        <ellipse class="bean b2" cx="60" cy="112" rx="12" ry="7" fill="#8A5230" transform="rotate(-30 60 112)"/>
      </svg>
    </div>`;
}

function pwScore(p) {
  let sc = 0;
  if (p.length >= 6) sc++;
  if (p.length >= 10) sc++;
  if (/[a-z]/i.test(p) && /\d/.test(p)) sc++;
  if (/[A-Z]/.test(p) && /[^A-Za-z0-9]/.test(p)) sc++;
  return p.length ? Math.max(1, sc) : 0;
}

function openAuth(mode, message) {
  const login = mode !== 'daftar';
  const html = `
  <div class="auth-card">
    <button class="auth-x" type="button" aria-label="Tutup" onclick="closeModal()">&times;</button>
    ${authArt(login ? 'login' : 'daftar')}
    <form class="auth-form" id="authForm" novalidate>
      <div class="auth-mhead"><b>${login ? 'Tempat tenang <em>buat nugas.</em>' : 'Satu akun <em>untuk semua pesananmu.</em>'}</b><span>${login ? 'Kopi dibuat perlahan, buka 08.00–00.00 WIB.' : 'Pesan dari meja, bayar online.'}</span></div>
      <div class="auth-logo-row">
        <svg class="auth-logo" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="20" fill="#3B2418"/><path d="M11 17h14v3a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6z" fill="#F0B77C"/><path d="M25 18h1.5a2.5 2.5 0 0 1 0 5H24" fill="none" stroke="#F0B77C" stroke-width="1.8"/><path d="M15 9c-1 1.5 1 2.5 0 4M19 9c-1 1.5 1 2.5 0 4" fill="none" stroke="#F0B77C" stroke-width="1.6" stroke-linecap="round"/></svg>
        <span class="auth-wordmark">Solace Coffee</span>
      </div>
      <div class="auth-tabs" data-mode="${login ? 'login' : 'daftar'}" role="tablist">
        <span class="tabind"></span>
        <button type="button" role="tab" class="${login ? 'on' : ''}" data-m="login" aria-selected="${login}">Masuk</button>
        <button type="button" role="tab" class="${login ? '' : 'on'}" data-m="daftar" aria-selected="${!login}">Daftar</button>
      </div>
      <h2>${login ? 'Masuk ke akunmu' : 'Buat akun baru'}</h2>
      <p class="auth-lead">${login ? 'Masuk untuk lanjut memesan.' : 'Cukup nama, email, dan password.'}</p>
      <div id="authAlert">${message ? `<div class="alert info">${esc(message)}</div>` : ''}</div>
      ${login ? '' : `<div class="field"><span class="ico">${IC.user}</span><input id="fNama" type="text" placeholder="Nama lengkap" autocomplete="name" required></div>`}
      <div class="field"><span class="ico">${IC.mail}</span><input id="fEmail" type="email" placeholder="Email" autocomplete="email" required></div>
      <div class="field pass-wrap"><span class="ico">${IC.lock}</span><input id="fPass" type="password" placeholder="${login ? 'Password' : 'Password (minimal 6 karakter)'}" autocomplete="${login ? 'current-password' : 'new-password'}" required>
        <button class="pass-toggle" id="passToggle" type="button" aria-label="Tampilkan password" aria-pressed="false">${EYE}</button></div>
      ${login ? '' : '<div class="pw-meter" id="pwMeter" data-s="0"><i></i><i></i><i></i><i></i><small id="pwTxt"></small></div>'}
      <button class="confirm-btn" id="authSubmit" type="submit"><span class="spin"></span><span id="authSubmitTxt">${login ? 'Masuk' : 'Daftar'}</span></button>
      <div class="auth-divider"><span>${login ? 'atau masuk dengan' : 'atau daftar dengan'}</span></div>
      <div class="auth-social" style="grid-template-columns:1fr">
        <button class="oauth-btn" type="button" data-provider="google" id="btnGoogle">${GOOGLE}<span>Lanjutkan dengan Google</span></button>
      </div>
      <p class="auth-foot">Butuh bantuan? Hubungi <b>0852-6099-4179</b></p>
    </form>
  </div>`;
  openModal(html);

  const form = $('authForm');
  const alertBox = $('authAlert');
  const showErr = (m, fieldId) => {
    alertBox.innerHTML = `<div class="alert error">${esc(m)}</div>`;
    form.querySelectorAll('.field').forEach((f) => f.classList.remove('bad'));
    const f = fieldId && $(fieldId);
    if (f) { f.closest('.field').classList.add('bad'); f.focus(); }
    form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
  };
  form.querySelectorAll('.field input').forEach((i) => i.addEventListener('input', () => i.closest('.field').classList.remove('bad')));

  form.querySelectorAll('.auth-tabs button').forEach((b) => b.addEventListener('click', () => {
    if ((b.dataset.m === 'login') !== login) openAuth(b.dataset.m);
  }));
  $('passToggle').addEventListener('click', () => {
    const inp = $('fPass'), on = inp.type === 'password';
    inp.type = on ? 'text' : 'password';
    $('passToggle').setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  if (!login) {
    const names = ['', 'Lemah', 'Cukup', 'Bagus', 'Kuat'];
    $('fPass').addEventListener('input', (e) => {
      const sc = pwScore(e.target.value), m = $('pwMeter');
      m.dataset.s = sc; m.classList.toggle('show', sc > 0); $('pwTxt').textContent = names[sc];
    });
  }
  $('btnGoogle').addEventListener('click', () => { location.href = API + '/oauth/google/start'; });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('fEmail').value.trim();
    const password = $('fPass').value;
    const nama = login ? '' : $('fNama').value.trim();
    if (!login && !nama) return showErr('Nama wajib diisi', 'fNama');
    if (!email) return showErr('Email wajib diisi', 'fEmail');
    if (!password) return showErr('Password wajib diisi', 'fPass');
    if (!login && password.length < 6) return showErr('Password minimal 6 karakter', 'fPass');
    const btn = $('authSubmit'), txt = $('authSubmitTxt');
    btn.disabled = true; btn.classList.add('loading'); txt.textContent = 'Memproses...';
    try {
      if (!login) await api('/users/register', 'POST', { nama, email, password }, false);
      const r = await api('/users/login', 'POST', { email, password }, false);
      saveSession(r.token, r.user);
      location.replace(halamanUntuk(r.user)); // login berhasil -> admin ke admin.html, pelanggan ke halaman user
    } catch (err) {
      showErr(err.message, /email|password/i.test(err.message) ? (/email/i.test(err.message) && !/password/i.test(err.message) ? 'fEmail' : 'fPass') : null);
      btn.disabled = false; btn.classList.remove('loading'); txt.textContent = login ? 'Masuk' : 'Daftar';
    }
  });
  setTimeout(() => { const f = $(login ? 'fEmail' : 'fNama'); if (f) f.focus(); }, 80);
}

/* ================= MENU ================= */
async function loadMenu() {
  try {
    [menu, opsi] = await Promise.all([api('/menu', 'GET', null, false), api('/opsi', 'GET', null, false).catch(() => null)]);
  } catch (e) {
    $('tabs').innerHTML = '';
    $('menuGrid').innerHTML = '<div class="empty-msg">Menu belum dapat dimuat. Muat ulang halaman ini.</div>';
    return;
  }
  renderMenu();
  renderCart();
}

function renderMenu() {
  const cats = KATEGORI.filter((k) => menu.some((m) => m.kategori === k));
  if (!cats.length) { $('tabs').innerHTML = ''; $('menuGrid').innerHTML = '<div class="empty-msg">Belum ada menu.</div>'; return; }
  if (!cats.includes(activeKategori)) activeKategori = cats[0];
  $('tabs').innerHTML = cats.map((c) => `<button class="tab ${c === activeKategori ? 'active' : ''}" type="button" data-k="${esc(c)}">${esc(c)}</button>`).join('');
  $('tabs').querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => { activeKategori = b.dataset.k; renderMenu(); }));
  $('menuGrid').innerHTML = menu.filter((m) => m.kategori === activeKategori).map((m) => `
    <article class="card">
      ${m.gambar ? `<img class="card-img" src="${esc(m.gambar)}" alt="${esc(m.nama_menu)}" loading="lazy">` : `<div class="card-img kosong" style="display:grid;place-items:center;color:rgba(180,87,31,.6)">${CUP}</div>`}
      <h3>${esc(m.nama_menu)}</h3>
      <div class="desc">${esc(m.deskripsi || '')}</div>
      <div class="row">
        <span class="price">${rp(m.harga)}</span>
        <button class="add-btn" type="button" onclick="addToCart(${m.id})">${opsiUntuk(m) ? 'Pilih' : 'Tambah'}</button>
      </div>
    </article>`).join('');
}

/* ================= KERANJANG ================= */
const cartCount = () => Object.values(cart).reduce((a, b) => a + b, 0);
const opsiUntuk = (m) => (opsi && m && !opsi.tanpa.includes(m.nama_menu) && opsi.kategori[m.kategori]) || null;

// kunci keranjang: menu + pilihan (pilihan yang tidak dikenal diganti bawaan)
function cartKey(id, sel) {
  const o = opsiUntuk(menu.find((m) => m.id === +id));
  if (!o) return String(+id);
  const pick = (g) => (o[g].find((x) => x.id === (sel && sel[g])) || o[g][0]).id;
  const top = o.topping.filter((t) => ((sel && sel.topping) || []).includes(t.id)).map((t) => t.id);
  return [+id, pick('ukuran'), pick('gula'), pick('es'), top.join('+')].join('|');
}

function lineInfo(key) {
  const [id, ukuran, gula, es, top] = key.split('|');
  const m = menu.find((x) => x.id === +id);
  if (!m) return null;
  const o = opsiUntuk(m);
  const sel = { ukuran, gula, es, topping: top ? top.split('+') : [] };
  let harga = m.harga;
  const label = [];
  if (o) {
    ['ukuran', 'gula', 'es'].forEach((g) => {
      const x = o[g].find((p) => p.id === sel[g]) || o[g][0];
      harga += x.harga; label.push(x.label);
    });
    o.topping.filter((t) => sel.topping.includes(t.id)).forEach((t) => { harga += t.harga; label.push('+ ' + t.label); });
  }
  return { m, sel: o ? sel : null, harga, label: label.join(', ') };
}

const cartTotal = () => Object.entries(cart).reduce((sum, [key, q]) => {
  const l = lineInfo(key);
  return sum + (l ? l.harga * q : 0);
}, 0);

function renderCartBadge() { const c = $('cartCount'); if (c) c.textContent = String(cartCount()); }

function addToCart(id) {
  if (!token || !user) { openAuth('login', 'Masuk dulu untuk menambahkan pesanan.'); return; }
  id = +id;
  const m = menu.find((x) => x.id === id);
  if (!m) return;
  if (opsiUntuk(m)) openCustom(m); else addLine(String(id), 1);
}

function addLine(key, n) {
  if ((cart[key] || 0) + n > MAX_QTY) { toast('Maksimal ' + MAX_QTY + ' per menu', true); return false; }
  cart[key] = (cart[key] || 0) + n;
  saveCart(); renderCart();
  return true;
}

/* ================= KUSTOMISASI ================= */
(function () {
  const s = document.createElement('style');
  s.textContent = `
  .cz fieldset{border:0;margin:14px 0 0;padding:0}.cz legend{font-weight:600;font-size:14px;margin-bottom:8px}
  .cz .chips{display:flex;flex-wrap:wrap;gap:8px}.cz label{cursor:pointer}.cz input{position:absolute;opacity:0}
  .cz label span{display:block;padding:8px 14px;border-radius:99px;border:1.5px solid rgba(59,36,24,.18);font-size:13px;background:#fff}
  .cz input:checked+span{background:#B4571F;border-color:#B4571F;color:#fff}
  .cz input:focus-visible+span{outline:3px solid rgba(180,87,31,.4)}`;
  document.head.appendChild(s);
})();

function openCustom(m) {
  const o = opsiUntuk(m);
  const group = (g, title, type) => `<fieldset><legend>${title}</legend><div class="chips">${o[g].map((x, i) =>
    `<label><input type="${type}" name="${g}" value="${x.id}" ${type === 'radio' && !i ? 'checked' : ''}><span>${esc(x.label)}${x.harga ? ' +' + rp(x.harga) : ''}</span></label>`).join('')}</div></fieldset>`;
  openModal(`<form class="cz" id="czForm">
    <h3>${esc(m.nama_menu)}</h3>
    ${group('ukuran', 'Ukuran', 'radio')}${group('gula', 'Gula', 'radio')}${group('es', 'Es', 'radio')}${group('topping', 'Topping (opsional)', 'checkbox')}
    <button class="confirm-btn" type="submit" id="czOk" style="margin-top:18px"></button>
    <button class="close-modal" type="button" onclick="closeModal()">Batal</button></form>`);
  const form = $('czForm');
  const current = () => {
    const f = new FormData(form);
    return cartKey(m.id, { ukuran: f.get('ukuran'), gula: f.get('gula'), es: f.get('es'), topping: f.getAll('topping') });
  };
  const update = () => { $('czOk').textContent = 'Masukkan keranjang · ' + rp(lineInfo(current()).harga); };
  form.addEventListener('change', update);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (addLine(current(), 1)) { closeModal(); toast(m.nama_menu + ' masuk keranjang'); }
  });
  update();
}

function changeQty(id, d) {
  const q = (cart[id] || 0) + d;
  if (q <= 0) delete cart[id];
  else if (q > MAX_QTY) { toast('Maksimal ' + MAX_QTY + ' per menu', true); return; }
  else cart[id] = q;
  saveCart(); renderCart();
}

function renderCart() {
  renderCartBadge();
  // buang item yang sudah tidak ada di menu
  if (menu.length) Object.keys(cart).forEach((k) => { if (!/^\d+(\|[a-z_+|]*)?$/.test(k) || !lineInfo(k)) delete cart[k]; });
  const ids = Object.keys(cart);
  $('drawerItems').innerHTML = ids.length ? ids.map((key) => {
    const l = lineInfo(key);
    if (!l) return '';
    return `<div class="cart-item">
      <div><div class="name">${esc(l.m.nama_menu)}</div>${l.label ? `<div class="meta">${esc(l.label)}</div>` : ''}<div class="meta">${rp(l.harga)} × ${cart[key]} = ${rp(l.harga * cart[key])}</div></div>
      <div class="qty"><button type="button" aria-label="Kurangi" onclick="changeQty('${key}',-1)">−</button><span>${cart[key]}</span><button type="button" aria-label="Tambah" onclick="changeQty('${key}',1)">+</button></div>
    </div>`;
  }).join('') : '<div class="empty-msg">Keranjang masih kosong. Pilih menu dulu, ya.</div>';
  $('totalPrice').textContent = rp(cartTotal());
  $('checkoutBtn').disabled = !ids.length;
}

function openDrawer() { $('drawer').classList.add('open'); $('overlay').classList.add('open'); }
function closeDrawer() { $('drawer').classList.remove('open'); $('overlay').classList.remove('open'); }

/* ================= CHECKOUT & PEMBAYARAN ================= */
function checkout() {
  if (!token || !user) { closeDrawer(); openAuth('login', 'Masuk dulu untuk checkout.'); return; }
  const ids = Object.keys(cart);
  if (!ids.length) return;
  const rows = ids.map((key) => {
    const l = lineInfo(key);
    return l ? `<div class="sum-row"><span>${esc(l.m.nama_menu)} × ${cart[key]}<br><small>${esc(l.label)}</small></span><span>${rp(l.harga * cart[key])}</span></div>` : '';
  }).join('');
  openModal(`
    <h3 style="margin-bottom:6px">Konfirmasi pesanan</h3>
    <p class="sub-label" style="margin-bottom:6px">Periksa pesananmu, lalu lanjutkan ke pembayaran.</p>
    <div class="summary">${rows}<div class="sum-row total"><span>Total</span><span>${rp(cartTotal())}</span></div></div>
    <div id="coAlert"></div>
    <button class="confirm-btn" id="coGo" type="button">Lanjut ke pembayaran</button>
    <button class="close-modal" type="button" onclick="closeModal()">Batal</button>`);
  $('coGo').addEventListener('click', buatPesanan);
}

async function buatPesanan() {
  const btn = $('coGo');
  const alertBox = $('coAlert');
  btn.disabled = true; btn.textContent = 'Memproses...';
  try {
    const items = Object.entries(cart).map(([key, q]) => ({ menu_id: parseInt(key, 10), jumlah: q, opsi: (lineInfo(key) || {}).sel }));
    const order = await api('/pesanan', 'POST', { items, ...(window.rewardCheckout ? window.rewardCheckout() : {}) });
    cart = {}; saveCart(); renderCart();       // pesanan sudah tercatat -> kosongkan keranjang
    closeModal(); closeDrawer();
    await loadOrders();
    bayar(order.id);
  } catch (err) {
    alertBox.innerHTML = `<div class="alert error">${esc(err.message)}</div>`;
    btn.disabled = false; btn.textContent = 'Lanjut ke pembayaran';
  }
}

async function bayar(orderId) {
  try {
    const r = await api('/pembayaran', 'POST', { pesanan_id: +orderId, metode: 'MIDTRANS' });
    if (!r || !r.token || !window.snap) throw new Error('Sesi pembayaran tidak tersedia');
    window.snap.pay(r.token, {
      token,
      onSuccess: () => { toast('Pembayaran berhasil. Terima kasih!'); loadOrders(); scrollToOrders(); },
      onPending: () => { toast('Menunggu pembayaran'); loadOrders(); },
      onError: () => { toast('Pembayaran gagal. Kamu bisa mencoba lagi dari Riwayat Pesanan.', true); loadOrders(); scrollToOrders(); },
      onClose: () => { toast('Pesananmu tersimpan. Selesaikan pembayaran dari Riwayat Pesanan.'); loadOrders(); scrollToOrders(); },
    });
  } catch (err) {
    toast(err.message, true);
    loadOrders();
  }
}

function scrollToOrders() {
  const el = $('pesanan');
  if (el && el.style.display !== 'none') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ================= RIWAYAT PESANAN ================= */
const fmtTgl = (t) => {
  const d = new Date(String(t).replace(' ', 'T'));
  return isNaN(d) ? esc(t) : d.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

async function loadOrders() {
  if (!token || !user) return;
  const box = $('orders');
  let list;
  try { list = await api('/pesanan/user/' + user.id, 'GET'); }
  catch (e) { box.innerHTML = '<div class="empty-msg">Riwayat pesanan belum dapat dimuat.</div>'; return; }
  if (!list.length) { box.innerHTML = '<div class="empty-msg">Belum ada pesanan. Yuk pesan kopi pertamamu.</div>'; return; }
  box.innerHTML = list.map((o) => {
    const paid = o.status_pembayaran === 'berhasil';
    const canPay = o.status === 'menunggu' && !paid;
    const external = !!o.penyedia && o.penyedia !== 'SIMULASI' && o.status_pembayaran === 'menunggu'; // menunggu penyedia: hanya admin yang bisa batalkan
    const canCancel = o.status === 'menunggu' && !paid && !external;
    return `<div class="order" data-id="${o.id}">
      <div class="order-head">
        <div><b>Pesanan #${o.id}</b><div class="meta">${fmtTgl(o.tanggal)}</div></div>
        <span class="badge ${esc(o.status)}">${esc(o.status)}</span>
      </div>
      <div class="order-items">${(o.items || []).map((i) => `${esc(i.nama_menu)} × ${i.jumlah}`).join('<br>')}</div>
      <div class="order-head"><span class="tot">${rp(o.total_harga)}</span>
        <span class="meta">${paid ? 'Sudah dibayar' : (o.status === 'dibatalkan' ? 'Dibatalkan' : 'Belum dibayar')}</span></div>
      ${(canPay || canCancel) ? `<div class="order-actions">
        ${canPay ? `<button class="btn btn-solid small" type="button" onclick="bayar(${o.id})">Bayar</button>` : ''}
        ${canCancel ? `<button class="btn btn-danger small" type="button" onclick="batalPesanan(${o.id})">Batalkan</button>` : ''}
      </div>` : ''}
      ${paid && o.status !== 'dibatalkan' ? `<div class="voucher-slot" id="vc${o.id}"></div>` : ''}
    </div>`;
  }).join('');
  list.forEach((o) => { if (o.status_pembayaran === 'berhasil' && o.status !== 'dibatalkan') loadVoucher(o.id); });
}

async function loadVoucher(orderId) {
  const slot = $('vc' + orderId);
  if (!slot) return;
  try {
    const v = await api('/voucher/pesanan/' + orderId, 'GET');
    const info = v.redeemed_at ? 'Voucher sudah dipakai.' : (v.expired ? 'Voucher sudah kedaluwarsa.' : 'Tunjukkan QR ini ke kasir.');
    // payment.js otomatis mengubah kode 64 karakter di dalam kotak ini menjadi gambar QR
    slot.innerHTML = `<div class="voucher-card"><b>QR voucher kasir</b><div class="meta" style="margin:4px 0 8px">${info}</div><span class="voucher-code">${esc(v.kode)}</span></div>`;
  } catch (e) { slot.innerHTML = ''; }
}

async function batalPesanan(id) {
  if (!confirm('Batalkan pesanan #' + id + '?')) return;
  try { await api('/pesanan/' + id + '/batal', 'PUT'); toast('Pesanan dibatalkan'); }
  catch (e) { toast(e.message, true); }
  loadOrders();
}

/* ================= INISIALISASI ================= */
async function consumeOauth() {
  // kembali dari login Google: ?oauth=success|error
  try {
    const r = await api('/oauth/consume', 'GET', null, false);
    saveSession(r.token, r.user);
    location.replace(halamanUntuk(r.user));
  } catch (e) {
    openAuth('login', 'Login Google tidak berhasil. Coba lagi atau masuk dengan email.');
  }
}

async function init() {
  loadSession();
  const q = new URLSearchParams(location.search);

  // sesi tersimpan: validasi ke server agar data user selalu terbaru
  if (token) {
    try {
      const me = await api('/users/me', 'GET');
      user = { id: me.id, nama: me.nama, email: me.email, role: me.role };
      saveSession(token, user);
    } catch (e) { /* 401 sudah ditangani di api(); gangguan jaringan -> pakai data tersimpan */ }
  }

  if (token && user && user.role === 'admin') { location.replace('admin.html'); return; }

  renderAuthArea();
  loadMenu();
  if (token && user) loadOrders();

  if (!token) {
    if (q.get('oauth') === 'success') consumeOauth();
    else if (q.get('oauth') === 'error') openAuth('login', 'Login Google tidak berhasil. Coba lagi atau masuk dengan email.');
    else if (q.get('auth') === 'daftar') openAuth('daftar');
    else if (q.get('auth') === 'login') openAuth('login');
  }
}

window.openAuth = openAuth; window.closeModal = closeModal; window.logout = logout;
window.addToCart = addToCart; window.changeQty = changeQty;
window.openDrawer = openDrawer; window.closeDrawer = closeDrawer;
window.checkout = checkout; window.bayar = bayar; window.batalPesanan = batalPesanan;

init();