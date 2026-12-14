'use strict';
/* promo-admin.js - tab Promo & Ulasan di panel admin. Muat setelah admin.js. */
(function () {
  const tab = document.createElement('button');
  tab.className = 'tab';
  tab.textContent = 'Promo & Ulasan';
  $('tabPesanan').after(tab);

  const view = document.createElement('div');
  view.style.display = 'none';
  const field = (id, label, type, extra) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" ${extra || ''}></div>`;
  view.innerHTML = `<div class="panel"><h3>Tambah kode promo</h3><div id="pMsg"></div><div class="form-grid">
    ${field('pKode', 'Kode', 'text', 'maxlength="20" placeholder="HEMAT10"')}
    <div class="field"><label for="pJenis">Jenis</label><select id="pJenis"><option value="persen">Persen (%)</option><option value="nominal">Nominal (Rp)</option></select></div>
    ${field('pNilai', 'Nilai diskon', 'number', 'min="1"')}
    ${field('pMin', 'Minimal belanja (Rp)', 'number', 'min="0"')}
    ${field('pMaks', 'Maksimal potongan (Rp, 0 = bebas)', 'number', 'min="0"')}
    ${field('pKuota', 'Kuota (0 = tanpa batas)', 'number', 'min="0"')}
    ${field('pSampai', 'Berlaku sampai (opsional)', 'date')}
    </div><button class="btn btn-solid" id="pSimpan">Simpan promo</button></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>Kode</th><th>Diskon</th><th>Min. belanja</th><th>Terpakai</th><th>Sampai</th><th>Aksi</th></tr></thead><tbody id="pRows"></tbody></table></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>Pelanggan</th><th>Menu</th><th>Rating</th><th>Komentar</th><th>Aksi</th></tr></thead><tbody id="uRows"></tbody></table></div>`;
  $('panel').appendChild(view);

  async function load() {
    try {
      const [promos, reviews] = await Promise.all([api('/promo'), api('/ulasan/semua')]);
      $('pRows').innerHTML = promos.map((p) => `<tr><td><b>${esc(p.kode)}</b></td><td>${p.jenis === 'persen' ? p.nilai + '%' : rp(p.nilai)}</td><td>${rp(p.min_belanja)}</td>
        <td>${p.terpakai}${+p.kuota ? ' / ' + p.kuota : ''}</td><td>${esc(p.berlaku_sampai || '-')}</td>
        <td><button class="btn small" data-promo="${p.id}">${+p.aktif ? 'Nonaktifkan' : 'Aktifkan'}</button></td></tr>`).join('') || '<tr><td colspan="6">Belum ada promo.</td></tr>';
      $('uRows').innerHTML = reviews.map((r) => `<tr><td>${esc(r.nama)}</td><td>${esc(r.nama_menu)}</td><td>${'★'.repeat(+r.rating)}</td><td>${esc(r.komentar)}</td>
        <td><button class="btn small btn-danger" data-ulasan="${r.pesanan_id}/${r.menu_id}">Hapus</button></td></tr>`).join('') || '<tr><td colspan="5">Belum ada ulasan.</td></tr>';
    } catch (e) { pesan('pMsg', e.message, 'error'); }
  }

  const original = window.showTab;
  window.showTab = (t) => {
    view.style.display = 'none';
    tab.classList.remove('active');
    original(t);
  };
  tab.addEventListener('click', () => {
    original('promo');          // menyembunyikan tab lain
    view.style.display = 'block';
    tab.classList.add('active');
    load();
  });

  $('pSimpan').addEventListener('click', async () => {
    try {
      const r = await api('/promo', { method: 'POST', body: { kode: $('pKode').value.trim(), jenis: $('pJenis').value, nilai: $('pNilai').value,
        min_belanja: $('pMin').value, maks_diskon: $('pMaks').value, kuota: $('pKuota').value, berlaku_sampai: $('pSampai').value } });
      pesan('pMsg', r.message, 'success');
      load();
    } catch (e) { pesan('pMsg', e.message, 'error'); }
  });
  view.addEventListener('click', async (e) => {
    const p = e.target.closest('[data-promo]'), u = e.target.closest('[data-ulasan]');
    if (!p && (!u || !confirm('Hapus ulasan ini?'))) return;
    try { await api(p ? '/promo/' + p.dataset.promo : '/ulasan/' + u.dataset.ulasan, { method: 'DELETE' }); load(); }
    catch (err) { pesan('pMsg', err.message, 'error'); }
  });
})();
