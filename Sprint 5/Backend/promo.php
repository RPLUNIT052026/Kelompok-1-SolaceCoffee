<?php
declare(strict_types=1);

/* promo.php - poin pelanggan, kode promo, rating & ulasan. Letakkan di sebelah api.php. */

const RUPIAH_PER_POIN = 10000;  // belanja Rp10.000 (pesanan selesai) = 1 poin
const NILAI_POIN = 500;         // 1 poin = potongan Rp500
const MINIMAL_BAYAR = 1000;     // total setelah potongan tidak boleh di bawah ini

function ensureRewardSchema(PDO $pdo): void
{
    static $ok = false;
    if ($ok) {
        return;
    }
    $pdo->exec("CREATE TABLE IF NOT EXISTS promo (
        id INT AUTO_INCREMENT PRIMARY KEY, kode VARCHAR(20) NOT NULL UNIQUE,
        jenis VARCHAR(10) NOT NULL, nilai INT NOT NULL, min_belanja INT NOT NULL DEFAULT 0,
        maks_diskon INT NOT NULL DEFAULT 0, kuota INT NOT NULL DEFAULT 0,
        berlaku_sampai DATE NULL, aktif TINYINT(1) NOT NULL DEFAULT 1
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    $pdo->exec('CREATE TABLE IF NOT EXISTS ulasan (
        pesanan_id INT NOT NULL, menu_id INT NOT NULL, user_id INT NOT NULL,
        rating TINYINT NOT NULL, komentar VARCHAR(300) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (pesanan_id, menu_id),
        FOREIGN KEY (pesanan_id) REFERENCES pesanan(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
    foreach (['diskon' => 'INT NOT NULL DEFAULT 0', 'poin_dipakai' => 'INT NOT NULL DEFAULT 0', 'promo_id' => 'INT NULL'] as $col => $def) {
        if (!$pdo->query("SHOW COLUMNS FROM pesanan LIKE '{$col}'")->fetch()) {
            $pdo->exec("ALTER TABLE pesanan ADD COLUMN {$col} {$def}");
        }
    }
    $ok = true;
}

function satuNilai(PDO $pdo, string $sql, array $params): int
{
    $s = $pdo->prepare($sql);
    $s->execute($params);
    return (int) $s->fetchColumn();
}

/** Saldo dihitung dari riwayat pesanan, jadi pesanan batal otomatis mengembalikan poin. */
function saldoPoin(PDO $pdo, int $userId): int
{
    $dapat = satuNilai($pdo, 'SELECT COALESCE(SUM(FLOOR(total_harga / ' . RUPIAH_PER_POIN . ')), 0) FROM pesanan WHERE user_id = ? AND status = "selesai"', [$userId]);
    $pakai = satuNilai($pdo, 'SELECT COALESCE(SUM(poin_dipakai), 0) FROM pesanan WHERE user_id = ? AND status <> "dibatalkan"', [$userId]);
    return max(0, $dapat - $pakai);
}

/** @return array{diskon:int, poin:int, promo_id:?int, bayar:int} */
function hitungDiskon(PDO $pdo, int $userId, int $total, mixed $kode, bool $pakaiPoin): array
{
    $diskon = 0;
    $promoId = null;
    $batas = max(0, $total - MINIMAL_BAYAR);
    $kode = is_string($kode) ? strtoupper(trim($kode)) : '';
    if ($kode !== '') {
        $s = $pdo->prepare('SELECT * FROM promo WHERE kode = ? AND aktif = 1 AND (berlaku_sampai IS NULL OR berlaku_sampai >= CURDATE()) FOR UPDATE');
        $s->execute([$kode]);
        $p = $s->fetch();
        if (!$p) {
            throw new ApiError(400, 'Kode promo tidak ditemukan atau sudah berakhir');
        }
        if ($total < (int) $p['min_belanja']) {
            throw new ApiError(400, 'Minimal belanja Rp ' . number_format((int) $p['min_belanja'], 0, ',', '.'));
        }
        $aktif = 'SELECT COUNT(*) FROM pesanan WHERE promo_id = ? AND status <> "dibatalkan"';
        if ((int) $p['kuota'] > 0 && satuNilai($pdo, $aktif, [$p['id']]) >= (int) $p['kuota']) {
            throw new ApiError(409, 'Kuota promo sudah habis');
        }
        if (satuNilai($pdo, $aktif . ' AND user_id = ?', [$p['id'], $userId]) > 0) {
            throw new ApiError(409, 'Kamu sudah memakai promo ini');
        }
        $diskon = $p['jenis'] === 'persen' ? intdiv($total * (int) $p['nilai'], 100) : (int) $p['nilai'];
        if ((int) $p['maks_diskon'] > 0) {
            $diskon = min($diskon, (int) $p['maks_diskon']);
        }
        $diskon = min($diskon, $batas);
        $promoId = (int) $p['id'];
    }
    $poin = 0;
    if ($pakaiPoin) {
        $poin = min(saldoPoin($pdo, $userId), intdiv($batas - $diskon, NILAI_POIN));
        $diskon += $poin * NILAI_POIN;
    }
    return ['diskon' => $diskon, 'poin' => $poin, 'promo_id' => $promoId, 'bayar' => $total - $diskon];
}

function handleReward(PDO $pdo, array $segments, string $method, array $body): never
{
    ensureRewardSchema($pdo);
    $root = $segments[0];
    $sub = $segments[1] ?? '';

    // publik: ringkasan dan isi ulasan per menu
    if ($root === 'ulasan' && $method === 'GET' && $sub === '') {
        respond($pdo->query('SELECT menu_id, ROUND(AVG(rating), 1) AS rata, COUNT(*) AS jumlah FROM ulasan GROUP BY menu_id')->fetchAll());
    }
    if ($root === 'ulasan' && $method === 'GET' && $sub === 'menu') {
        $s = $pdo->prepare('SELECT u.nama, r.rating, r.komentar FROM ulasan r JOIN users u ON u.id = r.user_id WHERE r.menu_id = ? ORDER BY r.created_at DESC LIMIT 30');
        $s->execute([(int) ($segments[2] ?? 0)]);
        respond($s->fetchAll());
    }

    $user = authenticatedUser();
    $userId = (int) $user['id'];

    if ($root === 'poin' && $method === 'GET') {
        respond(['saldo' => saldoPoin($pdo, $userId), 'nilai' => NILAI_POIN]);
    }

    if ($root === 'ulasan') {
        if ($method === 'GET' && $sub === 'saya') {
            $s = $pdo->prepare('SELECT pesanan_id, menu_id FROM ulasan WHERE user_id = ?');
            $s->execute([$userId]);
            respond($s->fetchAll());
        }
        if ($method === 'GET' && $sub === 'semua') {
            requireAdmin($user);
            respond($pdo->query('SELECT r.pesanan_id, r.menu_id, u.nama, m.nama_menu, r.rating, r.komentar FROM ulasan r JOIN users u ON u.id = r.user_id JOIN menu m ON m.id = r.menu_id ORDER BY r.created_at DESC LIMIT 100')->fetchAll());
        }
        if ($method === 'DELETE') {
            requireAdmin($user);
            $pdo->prepare('DELETE FROM ulasan WHERE pesanan_id = ? AND menu_id = ?')->execute([(int) $sub, (int) ($segments[2] ?? 0)]);
            respond(['message' => 'Ulasan dihapus']);
        }
        if ($method === 'POST') {
            $order = (int) ($body['pesanan_id'] ?? 0);
            $menu = (int) ($body['menu_id'] ?? 0);
            $rating = filter_var($body['rating'] ?? null, FILTER_VALIDATE_INT);
            if ($rating === false || $rating < 1 || $rating > 5) {
                throw new ApiError(400, 'Rating harus 1 sampai 5');
            }
            $boleh = satuNilai($pdo, 'SELECT COUNT(*) FROM pesanan p JOIN detail_pesanan d ON d.pesanan_id = p.id WHERE p.id = ? AND d.menu_id = ? AND p.user_id = ? AND p.status = "selesai"', [$order, $menu, $userId]);
            if (!$boleh) {
                throw new ApiError(403, 'Ulasan hanya untuk menu dari pesananmu yang sudah selesai');
            }
            preg_match('/^.{0,300}/us', trim((string) ($body['komentar'] ?? '')), $m);
            $pdo->prepare('REPLACE INTO ulasan (pesanan_id, menu_id, user_id, rating, komentar) VALUES (?, ?, ?, ?, ?)')
                ->execute([$order, $menu, $userId, $rating, $m[0] ?? '']);
            respond(['message' => 'Terima kasih atas ulasanmu']);
        }
    }

    if ($root === 'promo') {
        if ($method === 'POST' && $sub === 'cek') {
            respond(hitungDiskon($pdo, $userId, (int) ($body['total'] ?? 0), $body['kode_promo'] ?? '', !empty($body['pakai_poin'])));
        }
        if ($method === 'GET') {
            $where = ($user['role'] ?? '') === 'admin' ? '' : ' WHERE p.aktif = 1 AND (p.berlaku_sampai IS NULL OR p.berlaku_sampai >= CURDATE())';
            respond($pdo->query('SELECT p.*, (SELECT COUNT(*) FROM pesanan o WHERE o.promo_id = p.id AND o.status <> "dibatalkan") AS terpakai FROM promo p' . $where . ' ORDER BY p.id DESC')->fetchAll());
        }
        requireAdmin($user);
        if ($method === 'DELETE') {
            $pdo->prepare('UPDATE promo SET aktif = 1 - aktif WHERE id = ?')->execute([(int) $sub]);
            respond(['message' => 'Status promo diubah']);
        }
        if ($method === 'POST') {
            $kode = strtoupper(requiredString($body, 'kode'));
            $jenis = $body['jenis'] ?? '';
            $angka = fn(string $k): int => max(0, (int) ($body[$k] ?? 0));
            $nilai = $angka('nilai');
            $sampai = requiredString($body, 'berlaku_sampai');
            if (!preg_match('/^[A-Z0-9]{3,20}$/', $kode)) {
                throw new ApiError(400, 'Kode 3-20 huruf/angka tanpa spasi');
            }
            if (!in_array($jenis, ['persen', 'nominal'], true) || $nilai < 1 || ($jenis === 'persen' && $nilai > 100)) {
                throw new ApiError(400, 'Jenis atau nilai diskon tidak valid');
            }
            if ($sampai !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $sampai)) {
                throw new ApiError(400, 'Tanggal tidak valid');
            }
            if (satuNilai($pdo, 'SELECT COUNT(*) FROM promo WHERE kode = ?', [$kode])) {
                throw new ApiError(409, 'Kode sudah dipakai');
            }
            $pdo->prepare('INSERT INTO promo (kode, jenis, nilai, min_belanja, maks_diskon, kuota, berlaku_sampai) VALUES (?, ?, ?, ?, ?, ?, ?)')
                ->execute([$kode, $jenis, $nilai, $angka('min_belanja'), $angka('maks_diskon'), $angka('kuota'), $sampai ?: null]);
            respond(['message' => 'Promo ditambahkan'], 201);
        }
    }
    throw new ApiError(404, 'Endpoint tidak ditemukan');
}
