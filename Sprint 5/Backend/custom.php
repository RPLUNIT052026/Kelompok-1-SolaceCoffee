<?php
declare(strict_types=1);

/* custom.php - pilihan kustomisasi menu. Letakkan di sebelah api.php.
 * Ubah nama/harga pilihan cukup di file ini. Pilihan pertama = bawaan. */

const KATEGORI_KUSTOM = ['Kopi', 'Non-Kopi'];
const TANPA_KUSTOM = ['Air Mineral'];

function daftarOpsi(string $kategori): array
{
    $topping = [
        'boba'    => ['Boba', 5000],
        'jelly'   => ['Jelly', 4000],
        'whip'    => ['Whipped Cream', 4000],
        'karamel' => ['Saus Karamel', 4000],
    ];
    if ($kategori === 'Kopi') {
        $topping = ['shot' => ['Extra Shot', 6000]] + $topping;
    }
    return [
        'ukuran'  => ['reguler' => ['Reguler', 0], 'large' => ['Large', 5000]],
        'gula'    => ['normal' => ['Gula normal', 0], 'less' => ['Kurang gula', 0], 'tanpa' => ['Tanpa gula', 0]],
        'es'      => ['normal' => ['Es normal', 0], 'sedikit' => ['Es sedikit', 0], 'tanpa' => ['Tanpa es', 0], 'panas' => ['Panas', 0]],
        'topping' => $topping,
    ];
}

/** Data untuk GET /api/opsi */
function opsiPublik(): array
{
    $hasil = ['tanpa' => TANPA_KUSTOM, 'kategori' => []];
    foreach (KATEGORI_KUSTOM as $kategori) {
        foreach (daftarOpsi($kategori) as $grup => $pilihan) {
            foreach ($pilihan as $id => [$label, $harga]) {
                $hasil['kategori'][$kategori][$grup][] = ['id' => $id, 'label' => $label, 'harga' => $harga];
            }
        }
    }
    return $hasil;
}

/** Validasi pilihan pelanggan. Hasil: [tambahan harga, data untuk disimpan] */
function hitungOpsi(string $kategori, string $nama, mixed $input): array
{
    if (!in_array($kategori, KATEGORI_KUSTOM, true) || in_array($nama, TANPA_KUSTOM, true)) {
        return [0, null];
    }
    $input = is_array($input) ? $input : [];
    $daftar = daftarOpsi($kategori);
    $tambahan = 0;
    $simpan = [];
    $label = [];
    foreach (['ukuran', 'gula', 'es'] as $grup) {
        $id = $input[$grup] ?? array_key_first($daftar[$grup]);
        if (!is_string($id) || !isset($daftar[$grup][$id])) {
            throw new ApiError(400, "Pilihan {$grup} tidak valid");
        }
        $simpan[$grup] = $id;
        $label[] = $daftar[$grup][$id][0];
        $tambahan += $daftar[$grup][$id][1];
    }
    $simpan['topping'] = [];
    $topping = is_array($input['topping'] ?? null) ? $input['topping'] : [];
    foreach ($topping as $id) {
        if (!is_string($id) || !isset($daftar['topping'][$id])) {
            throw new ApiError(400, 'Topping tidak valid');
        }
        if (in_array($id, $simpan['topping'], true)) {
            continue;
        }
        $simpan['topping'][] = $id;
        $label[] = '+ ' . $daftar['topping'][$id][0];
        $tambahan += $daftar['topping'][$id][1];
    }
    $simpan['label'] = implode(', ', $label);
    return [$tambahan, $simpan];
}

function ensureOpsiColumn(PDO $pdo): void
{
    static $ensured = false;
    if (!$ensured && !$pdo->query("SHOW COLUMNS FROM detail_pesanan LIKE 'opsi'")->fetch()) {
        $pdo->exec('ALTER TABLE detail_pesanan ADD COLUMN opsi TEXT NULL');
    }
    $ensured = true;
}