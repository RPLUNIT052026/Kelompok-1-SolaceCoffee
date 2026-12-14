'use strict';
/* Panel admin Solace Coffee: UC-02 Login, UC-08 Kelola Data Menu, UC-09 Daftar Pesanan, UC-10 Ubah Status Pesanan */
const API = new URL('api', document.baseURI).pathname.replace(/\/$/, '');
// perpindahan status yang diizinkan (sama dengan state machine di backend)
const TRANSISI = { menunggu: ['diproses', 'dibatalkan'], diproses: ['selesai', 'dibatalkan'], selesai: [], dibatalkan: [] };

let token = null, user = null, menu = [], orders = [];
let voucherStream = null, voucherScanFrame = null;
const $ = (id) => document.getElementById(id);
const rp = (n) => 'Rp ' + Number(n).toLocaleString('id-ID');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pesan = (el, teks, jenis) => { $(el).innerHTML = teks ? `<div class="alert ${jenis || 'info'}">${esc(teks)}</div>` : ''; };

function saveSession() {
  try {
    if (token) { localStorage.setItem('sc_token', token); localStorage.setItem('sc_user', JSON.stringify(user)); }
    else { localStorage.removeItem('sc_token'); localStorage.removeItem('sc_user'); }
  } catch (e) { /* abaikan */ }
}

async function api(path, opt = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(API + path, { method: opt.method || 'GET', headers, body: opt.body ? JSON.stringify(opt.body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* tanpa body */ }
  if (!res.ok) {
    if (res.status === 401 && token && !opt.noLogout) { adminLogout(); pesan('loginError', 'Sesi berakhir, silakan login kembali.', 'error'); }
    throw new Error((data && data.message) || 'Terjadi kesalahan');
  }
  return data;
}

/* ---------- login admin ---------- */
function tampilkan() {
  const admin = !!(user && user.role === 'admin');
  $('loginBox').style.display = admin ? 'none' : 'block';
  $('panel').style.display = admin ? 'block' : 'none';
  $('authArea').innerHTML = admin ? `<span>Halo, <b>${esc(user.nama)}</b></span><button class="btn" onclick="adminLogout()">Keluar</button>` : '';
}
async function adminLogin() {
  $('loginBtn').disabled = true;
  pesan('loginError', '');
  try {
    const r = await api('/users/login', { method: 'POST', body: { email: $('aEmail').value.trim(), password: $('aPass').value }, noLogout: true });
    if (r.user.role !== 'admin') throw new Error('Akun ini bukan admin');
    token = r.token; user = r.user; saveSession();
    tampilkan(); await muatMenu(); await muatPesanan();
  } catch (e) { pesan('loginError', e.message, 'error'); }
  $('loginBtn').disabled = false;
}
function adminLogout() { token = null; user = null; saveSession(); tampilkan(); }

function showTab(t) {
  if (t !== 'pesanan') stopVoucherScanner();
  $('viewMenu').style.display = t === 'menu' ? 'block' : 'none';
  $('viewPesanan').style.display = t === 'pesanan' ? 'block' : 'none';
  $('tabMenu').classList.toggle('active', t === 'menu');
  $('tabPesanan').classList.toggle('active', t === 'pesanan');
  if (t === 'pesanan') muatPesanan();
}

/* ---------- UC-08 Kelola Data Menu (gambar / GIF / video) ---------- */
const MB = 1024 * 1024;
const MAX_GAMBAR = 5 * MB;   // JPG, PNG, WEBP, GIF
const MAX_VIDEO = 6 * MB;    // MP4, WEBM
const TIPE_GAMBAR = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const TIPE_VIDEO = ['video/mp4', 'video/webm'];
let previewUrl = null;       // object URL untuk pratinjau file yang baru dipilih
let mediaLama = null;        // media menu yang sedang diubah (jika ada)

const isVideo = (src) => /\.(mp4|webm)(\?.*)?$/i.test(src || '');
const ukuran = (b) => (b >= MB ? (b / MB).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

function mediaTag(src, alt, kelas, atribut) {
  if (isVideo(src)) return `<video class="${kelas}" src="${esc(src)}" muted loop playsinline preload="metadata" ${atribut || ''}></video>`;
  return `<img class="${kelas}" src="${esc(src)}" alt="${esc(alt)}">`;
}

function validasiFile(file) {
  const video = TIPE_VIDEO.includes(file.type);
  if (!video && !TIPE_GAMBAR.includes(file.type)) return 'Format tidak didukung. Pakai gambar (JPG, PNG, WEBP), GIF, atau video (MP4, WEBM).';
  const maks = video ? MAX_VIDEO : MAX_GAMBAR;
  if (file.size > maks) return `Ukuran ${video ? 'video' : 'gambar'} maksimal ${ukuran(maks)} (file ini ${ukuran(file.size)}).`;
  return null;
}

function bacaMedia(input) {
  return new Promise((resolve, reject) => {
    const file = input && input.files && input.files[0];
    if (!file) { resolve(null); return; }
    const err = validasiFile(file);
    if (err) { reject(new Error(err)); return; }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Gagal membaca file'));
    reader.readAsDataURL(file);
  });
}

/* kotak unggah: tampilkan pratinjau (file baru atau media lama) */
function renderPreview() {
  const file = $('mGambar').files[0];
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  const box = $('mPreview');
  $('mDrop').classList.toggle('has-file', !!(file || mediaLama));
  if (file) {
    previewUrl = URL.createObjectURL(file);
    const vid = TIPE_VIDEO.includes(file.type);
    box.innerHTML = `
      <div class="prev-media">${vid ? `<video src="${previewUrl}" muted loop autoplay playsinline controls></video>` : `<img src="${previewUrl}" alt="Pratinjau">`}</div>
      <div class="prev-info"><b>${esc(file.name)}</b><span>${vid ? 'Video' : (file.type === 'image/gif' ? 'GIF' : 'Gambar')} &middot; ${ukuran(file.size)}</span>
      <button type="button" class="btn small btn-danger" onclick="hapusPilihan(event)">Hapus pilihan</button></div>`;
  } else if (mediaLama) {
    box.innerHTML = `
      <div class="prev-media">${isVideo(mediaLama) ? `<video src="${esc(mediaLama)}" muted loop autoplay playsinline controls></video>` : `<img src="${esc(mediaLama)}" alt="Media saat ini">`}</div>
      <div class="prev-info"><b>Media saat ini</b><span>Pilih file baru jika ingin menggantinya.</span></div>`;
  } else {
    box.innerHTML = '';
  }
}
function hapusPilihan(e) {
  if (e) { e.preventDefault(); e.stopPropagation(); }
  $('mGambar').value = '';
  renderPreview();
}
function pilihFile(file) {
  if (!file) return;
  const err = validasiFile(file);
  if (err) { $('mGambar').value = ''; pesan('menuMsg', err, 'error'); renderPreview(); return; }
  const dt = new DataTransfer(); dt.items.add(file);
  $('mGambar').files = dt.files;
  pesan('menuMsg', '');
  renderPreview();
}
function initDropzone() {
  const drop = $('mDrop'), input = $('mGambar');
  drop.addEventListener('click', (e) => { if (!e.target.closest('button,video')) input.click(); });
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => pilihFile(input.files[0]));
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (e) => pilihFile(e.dataTransfer.files[0]));
}

async function muatMenu() {
  try { menu = await api('/menu'); } catch (e) { pesan('menuMsg', e.message, 'error'); return; }
  $('menuRows').innerHTML = menu.length ? menu.map((m) => `
    <tr>
      <td>${m.gambar
        ? `<div class="thumb-wrap">${mediaTag(m.gambar, m.nama_menu, 'thumb', 'onmouseenter="this.play()" onmouseleave="this.pause()"')}${isVideo(m.gambar) ? '<span class="thumb-tag">VIDEO</span>' : (/\.gif$/i.test(m.gambar) ? '<span class="thumb-tag">GIF</span>' : '')}</div>`
        : '<div class="thumb thumb-kosong">-</div>'}</td>
      <td><b>${esc(m.nama_menu)}</b></td><td>${esc(m.kategori)}</td><td>${rp(m.harga)}</td><td>${esc(m.deskripsi)}</td>
      <td><div class="row-actions"><button class="btn small" onclick="editMenu(${m.id})">Ubah</button><button class="btn small btn-danger" onclick="hapusMenu(${m.id})">Hapus</button></div></td>
    </tr>`).join('') : '<tr><td colspan="6">Belum ada menu.</td></tr>';
}
function resetForm() {
  $('mId').value = ''; $('mNama').value = ''; $('mHarga').value = ''; $('mDeskripsi').value = ''; $('mKategori').value = 'Kopi';
  $('mGambar').value = '';
  mediaLama = null;
  renderPreview();
  $('formTitle').textContent = 'Tambah menu';
}
function editMenu(id) {
  const m = menu.find((x) => x.id === id);
  if (!m) return;
  $('mId').value = m.id; $('mNama').value = m.nama_menu; $('mKategori').value = m.kategori; $('mHarga').value = m.harga; $('mDeskripsi').value = m.deskripsi || '';
  $('mGambar').value = '';
  mediaLama = m.gambar || null;
  renderPreview();
  $('formTitle').textContent = 'Ubah menu #' + m.id;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
async function simpanMenu() {
  const id = $('mId').value;
  $('mSimpan').disabled = true;
  try {
    const body = { nama_menu: $('mNama').value, kategori: $('mKategori').value, harga: parseInt($('mHarga').value, 10), deskripsi: $('mDeskripsi').value };
    const media = await bacaMedia($('mGambar'));
    if (media) body.gambar_data = media;
    if (id) await api('/menu/' + id, { method: 'PUT', body }); else await api('/menu', { method: 'POST', body });
    pesan('menuMsg', id ? 'Menu berhasil diperbarui' : 'Menu berhasil ditambahkan', 'success');
    resetForm(); await muatMenu();
  } catch (e) { pesan('menuMsg', e.message, 'error'); }
  $('mSimpan').disabled = false;
}
async function hapusMenu(id) {
  const m = menu.find((x) => x.id === id);
  if (!m || !confirm('Hapus menu "' + m.nama_menu + '"?')) return;
  try { await api('/menu/' + id, { method: 'DELETE' }); pesan('menuMsg', 'Menu berhasil dihapus', 'success'); await muatMenu(); }
  catch (e) { pesan('menuMsg', e.message, 'error'); }
}

/* ---------- UC-09 Lihat Daftar Pesanan dan UC-10 Ubah Status ---------- */
async function muatPesanan() {
  try { orders = await api('/pesanan'); } catch (e) { pesan('orderMsg', e.message, 'error'); return; }
  if (!orders.length) { $('orderRows').innerHTML = '<tr><td colspan="8">Belum ada pesanan masuk.</td></tr>'; return; }
  $('orderRows').innerHTML = orders.map((o) => {
    const sim = o.penyedia === 'SIMULASI';
    const unpaidSim = sim && o.status_pembayaran !== 'berhasil';
    const next = TRANSISI[o.status].filter((status) => {
      if (o.metode === 'Midtrans' && status === 'diproses' && o.status_pembayaran !== 'berhasil') return false;
      if (unpaidSim && status === 'diproses') return false;
      return true;
    });
    const pendingPayment = (o.metode === 'Midtrans' && o.status_pembayaran === 'menunggu') || (sim && o.status_pembayaran === 'menunggu' && o.status === 'menunggu');
    const aksi = pendingPayment && !sim
      ? '<span class="sub-label">Menunggu konfirmasi Midtrans</span>'
      : next.length
      ? `<div class="row-actions"><select id="st${o.id}">${next.map((s) => `<option value="${s}">${s}</option>`).join('')}</select><button class="btn small btn-solid" onclick="ubahStatus(${o.id})">Simpan</button></div>`
      : '<span class="sub-label">Status akhir</span>';
    const label = sim ? (o.metode && o.metode !== 'Simulasi' ? o.metode : 'Belum pilih metode') : o.metode;
    const payment = o.metode
      ? `${esc(label)} (${pendingPayment ? 'menunggu pembayaran' : esc(o.status_pembayaran || '-')})${pendingPayment ? '<br><span class="sub-label">Pesanan otomatis diproses setelah pelanggan membayar.</span>' : ''}`
      : '-';
    return `<tr><td>#${o.id}</td><td>${new Date(o.tanggal).toLocaleString('id-ID')}</td><td>${esc(o.nama_pelanggan)}</td>
      <td>${o.items.map((i) => esc(i.nama_menu) + ' &times; ' + i.jumlah).join('<br>')}</td><td>${rp(o.total_harga)}</td>
      <td>${payment}</td><td><span class="badge ${o.status}">${o.status}</span></td><td>${aksi}</td></tr>`;
  }).join('');
}
async function ubahStatus(id) {
  const order = orders.find((o) => o.id === id);
  const nextStatus = $('st' + id).value;
  if (order && order.metode === 'QRIS' && order.status_pembayaran === 'menunggu' && nextStatus === 'diproses'
    && !confirm('Pastikan pembayaran QRIS sudah terlihat di aplikasi merchant sebelum mengonfirmasi pesanan ini. Lanjutkan?')) return;
  try {
    await api('/pesanan/' + id + '/status', { method: 'PUT', body: { status: nextStatus } });
    pesan('orderMsg', 'Status pesanan #' + id + ' diperbarui', 'info');
  } catch (e) { pesan('orderMsg', e.message, 'error'); }
  await muatPesanan();
}

async function startVoucherScanner() {
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Kamera tidak bisa diakses. Buka halaman ini lewat https dan izinkan akses kamera.');
    }
    // Pembaca QR: BarcodeDetector bawaan browser kalau ada, kalau tidak pakai jsQR (jsqr.js).
    let detector = null;
    if (typeof BarcodeDetector !== 'undefined') {
      try {
        const formats = await BarcodeDetector.getSupportedFormats();
        if (formats.includes('qr_code')) detector = new BarcodeDetector({ formats: ['qr_code'] });
      } catch (e) { detector = null; }
    }
    if (!detector && typeof jsQR !== 'function') {
      throw new Error('Pembaca QR belum dimuat. Pastikan file jsqr.js sudah diunggah.');
    }
    voucherStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
    const video = $('voucherVideo');
    video.srcObject = voucherStream;
    video.style.display = 'block';
    $('voucherScanBtn').disabled = true;
    $('voucherStopBtn').style.display = 'inline-block';
    await video.play();
    pesan('voucherMsg', 'Arahkan kamera ke QR voucher pelanggan.', 'info');

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const readFrame = async () => {
      if (detector) {
        const codes = await detector.detect(video);
        return codes.length ? codes[0].rawValue : null;
      }
      const w = video.videoWidth, h = video.videoHeight;
      if (!w || !h) return null;
      const scale = Math.min(1, 640 / w);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
      return result ? result.data : null;
    };
    const scan = async () => {
      if (!voucherStream) return;
      try {
        if (video.readyState >= 2) {
          const value = await readFrame();
          if (value) {
            $('voucherCode').value = value;
            stopVoucherScanner();
            await redeemVoucher();
            return;
          }
        }
      } catch (e) {
        stopVoucherScanner();
        pesan('voucherMsg', 'Gagal membaca QR: ' + e.message, 'error');
        return;
      }
      voucherScanFrame = requestAnimationFrame(scan);
    };
    scan();
  } catch (e) {
    stopVoucherScanner();
    const msg = e && e.name === 'NotAllowedError' ? 'Izin kamera ditolak. Izinkan akses kamera di browser, lalu coba lagi.'
      : e && e.name === 'NotFoundError' ? 'Kamera tidak ditemukan di perangkat ini. Coba pakai HP atau perangkat lain yang punya kamera.'
      : e.message;
    pesan('voucherMsg', msg, 'error');
  }
}

function stopVoucherScanner() {
  if (voucherScanFrame !== null) cancelAnimationFrame(voucherScanFrame);
  voucherScanFrame = null;
  if (voucherStream) voucherStream.getTracks().forEach((track) => track.stop());
  voucherStream = null;
  const video = $('voucherVideo');
  if (video) {
    video.pause();
    video.srcObject = null;
    video.style.display = 'none';
  }
  const scanButton = $('voucherScanBtn');
  if (scanButton) scanButton.disabled = false;
  const stopButton = $('voucherStopBtn');
  if (stopButton) stopButton.style.display = 'none';
}

async function redeemVoucher() {
  const code = $('voucherCode').value.trim();
  if (!code) {
    pesan('voucherMsg', 'Pindai QR voucher terlebih dahulu.', 'error');
    return;
  }
  $('voucherRedeemBtn').disabled = true;
  try {
    const result = await api('/voucher/redeem', { method: 'POST', body: { kode: code } });
    $('voucherCode').value = '';
    pesan('voucherMsg', result.message + ' (Pesanan #' + result.pesanan_id + ')', 'info');
    await muatPesanan();
  } catch (e) {
    pesan('voucherMsg', e.message, 'error');
  }
  $('voucherRedeemBtn').disabled = false;
}

/* ---------- mulai ---------- */
(async function init() {
  initDropzone();
  try { token = localStorage.getItem('sc_token'); user = JSON.parse(localStorage.getItem('sc_user') || 'null'); } catch (e) { token = null; user = null; }
  if (token && user && user.role === 'admin') {
    try { await api('/users/me', { noLogout: true }); } catch (e) { token = null; user = null; saveSession(); }
  } else { token = null; user = null; }
  tampilkan();
  if (user) { await muatMenu(); await muatPesanan(); }
})();