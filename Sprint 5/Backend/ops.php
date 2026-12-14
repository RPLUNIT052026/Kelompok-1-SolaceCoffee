<?php
declare(strict_types=1);

/* ops.php - stok, sold out, jam operasional, best seller, dashboard, reservasi meja. Sebelah api.php. */

const DURASI_RESERVASI = 120; // menit

function ensureOpsSchema(PDO $pdo): void
{
    static $ok = false;
    if ($ok) {
        return;
    }
    foreach (['menu' => ['stok' => 'INT NULL', 'habis' => 'TINYINT(1) NOT NULL DEFAULT 0'], 'detail_pesanan' => ['stok_dipotong' => 'TINYINT(1) NOT NULL DEFAULT 0']] as $table => $cols) {
        foreach ($cols as $col => $def) {
            if (!$pdo->query("SHOW COLUMNS FROM {$table} LIKE '{$col}'")->fetch()) {
                $pdo->exec("ALTER TABLE {$table} ADD COLUMN {$col} {$def}");
            }
        }
    }
    $pdo->exec('CREATE TABLE IF NOT EXISTS pengaturan (k VARCHAR(30) PRIMARY KEY, v VARCHAR(100) NOT NULL) ENGINE=InnoDB');
    $pdo->exec("INSERT IGNORE INTO pengaturan VALUES ('jam_buka','00:00'),('jam_tutup','00:00'),('tutup_sementara','0'),('jumlah_meja','10'),('kursi_meja','4')");
    $pdo->exec("CREATE TABLE IF NOT EXISTS reservasi (
        id INT AUTO_INCREMENT PRIMARY KEY, user_id INT NOT NULL, meja INT NOT NULL, waktu DATETIME NOT NULL,
        orang INT NOT NULL, catatan VARCHAR(200) NULL, status VARCHAR(12) NOT NULL DEFAULT 'menunggu'
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    // sekali saja: ubah jam bawaan menjadi 08.00 - 00.00 (setelah itu bisa diatur dari admin)
    if ($pdo->exec("INSERT IGNORE INTO pengaturan VALUES ('jam_awal','1')") === 1) {
        $pdo->exec("UPDATE pengaturan SET v = '08:00' WHERE k = 'jam_buka'");
        $pdo->exec("UPDATE pengaturan SET v = '00:00' WHERE k = 'jam_tutup'");
    }
    $ok = true;
}

function pengaturan(PDO $pdo): array
{
    return $pdo->query('SELECT k, v FROM pengaturan')->fetchAll(PDO::FETCH_KEY_PAIR);
}

function sekarangWib(): DateTimeImmutable
{
    return new DateTimeImmutable('now', new DateTimeZone('Asia/Jakarta'));
}

/** Jam buka sama dengan jam tutup = 24 jam. Mendukung tutup lewat tengah malam. */
function dalamJam(array $s, string $jam): bool
{
    [$a, $b] = [$s['jam_buka'], $s['jam_tutup']];
    if ($a === $b) {
        return true;
    }
    return $a < $b ? ($jam >= $a && $jam < $b) : ($jam >= $a || $jam < $b);
}

function cekBuka(PDO $pdo): void
{
    $s = pengaturan($pdo);
    if ($s['tutup_sementara'] === '1' || !dalamJam($s, sekarangWib()->format('H:i'))) {
        throw new ApiError(409, 'Maaf, kedai sedang tutup. Pesanan belum bisa dibuat.');
    }
}

/** Dipanggil di dalam transaksi pesanan. true jika stok dikurangi. */
function ambilStok(PDO $pdo, int $menuId, int $jumlah): bool
{
    $q = $pdo->prepare('SELECT nama_menu, stok, habis FROM menu WHERE id = ? FOR UPDATE');
    $q->execute([$menuId]);
    $m = $q->fetch();
    if (!$m || (int) $m['habis'] === 1 || ($m['stok'] !== null && (int) $m['stok'] < $jumlah)) {
        throw new ApiError(409, ($m['nama_menu'] ?? 'Menu') . ' habis atau stok tidak cukup');
    }
    if ($m['stok'] === null) {
        return false;
    }
    $pdo->prepare('UPDATE menu SET stok = stok - ? WHERE id = ?')->execute([$jumlah, $menuId]);
    return true;
}

function kembalikanStok(PDO $pdo, int $orderId): void
{
    $q = $pdo->prepare('SELECT menu_id, jumlah FROM detail_pesanan WHERE pesanan_id = ? AND stok_dipotong = 1');
    $q->execute([$orderId]);
    foreach ($q->fetchAll() as $d) {
        $pdo->prepare('UPDATE menu SET stok = stok + ? WHERE id = ?')->execute([$d['jumlah'], $d['menu_id']]);
    }
    $pdo->prepare('UPDATE detail_pesanan SET stok_dipotong = 0 WHERE pesanan_id = ?')->execute([$orderId]);
}

function handleOps(PDO $pdo, array $segments, string $method, array $body): never
{
    ensureOpsSchema($pdo);
    $sub = $segments[1] ?? '';
    $id = (int) ($segments[2] ?? 0);
    $lunas = "FROM pesanan p JOIN pembayaran pb ON pb.pesanan_id = p.id AND pb.status = 'berhasil'";
    $tgl = "DATE(CONVERT_TZ(p.tanggal, @@session.time_zone, '+07:00'))";
    $hariIni = sekarangWib()->format('Y-m-d');
    $mulai = sekarangWib()->modify('-29 days')->format('Y-m-d');
    $terlaris = "SELECT m.id, m.nama_menu, SUM(d.jumlah) AS terjual {$lunas}
        JOIN detail_pesanan d ON d.pesanan_id = p.id JOIN menu m ON m.id = d.menu_id
        WHERE p.status <> 'dibatalkan' AND {$tgl} >= '{$mulai}' GROUP BY m.id, m.nama_menu ORDER BY terjual DESC LIMIT ";

    if ($sub === 'info' && $method === 'GET') {
        $s = pengaturan($pdo);
        respond($s + [
            'buka' => $s['tutup_sementara'] !== '1' && dalamJam($s, sekarangWib()->format('H:i')),
            'best' => array_map('intval', array_column($pdo->query($terlaris . '3')->fetchAll(), 'id')),
        ]);
    }

    $user = authenticatedUser();
    $admin = ($user['role'] ?? '') === 'admin';

    if ($sub === 'reservasi') {
        if ($method === 'GET') {
            $q = $pdo->prepare('SELECT r.*, u.nama FROM reservasi r JOIN users u ON u.id = r.user_id'
                . ($admin ? '' : ' WHERE r.user_id = ?') . ' ORDER BY r.waktu DESC LIMIT 100');
            $q->execute($admin ? [] : [(int) $user['id']]);
            respond($q->fetchAll());
        }
        if ($method === 'PUT') {
            $status = $body['status'] ?? '';
            $boleh = $admin ? ['disetujui', 'ditolak', 'selesai', 'dibatalkan'] : ['dibatalkan'];
            if (!in_array($status, $boleh, true)) {
                throw new ApiError(403, 'Status tidak diizinkan');
            }
            $q = $pdo->prepare("UPDATE reservasi SET status = ? WHERE id = ? AND status IN ('menunggu','disetujui')" . ($admin ? '' : ' AND user_id = ?'));
            $q->execute($admin ? [$status, $id] : [$status, $id, (int) $user['id']]);
            respond(['message' => 'Reservasi diperbarui']);
        }
        if ($method === 'POST') {
            $waktu = DateTimeImmutable::createFromFormat('!Y-m-d H:i', ($body['tanggal'] ?? '') . ' ' . ($body['jam'] ?? ''), new DateTimeZone('Asia/Jakarta'));
            $orang = (int) ($body['orang'] ?? 0);
            if (!$waktu || $waktu <= sekarangWib() || $waktu > sekarangWib()->modify('+30 days')) {
                throw new ApiError(400, 'Pilih waktu yang akan datang, maksimal 30 hari ke depan');
            }
            preg_match('/^.{0,200}/us', trim((string) ($body['catatan'] ?? '')), $c);
            $pdo->beginTransaction();
            try {
                // kunci satu baris agar dua orang tidak mendapat meja yang sama
                $pdo->query("SELECT v FROM pengaturan WHERE k = 'jumlah_meja' FOR UPDATE")->fetch();
                $s = pengaturan($pdo);
                if ($orang < 1 || $orang > (int) $s['kursi_meja']) {
                    throw new ApiError(400, "Jumlah orang 1 sampai {$s['kursi_meja']} per meja");
                }
                if (!dalamJam($s, $waktu->format('H:i'))) {
                    throw new ApiError(400, 'Di luar jam operasional');
                }
                $q = $pdo->prepare("SELECT COUNT(*) FROM reservasi WHERE user_id = ? AND status IN ('menunggu','disetujui') AND waktu > ?");
                $q->execute([(int) $user['id'], sekarangWib()->format('Y-m-d H:i:s')]);
                if ((int) $q->fetchColumn() >= 2) {
                    throw new ApiError(409, 'Maksimal 2 reservasi aktif');
                }
                $at = $waktu->format('Y-m-d H:i:s');
                $q = $pdo->prepare("SELECT meja FROM reservasi WHERE status IN ('menunggu','disetujui') AND ABS(TIMESTAMPDIFF(MINUTE, waktu, ?)) < " . DURASI_RESERVASI);
                $q->execute([$at]);
                $kosong = array_diff(range(1, max(1, (int) $s['jumlah_meja'])), array_map('intval', $q->fetchAll(PDO::FETCH_COLUMN)));
                if (!$kosong) {
                    throw new ApiError(409, 'Meja penuh pada jam tersebut');
                }
                $meja = reset($kosong);
                $pdo->prepare('INSERT INTO reservasi (user_id, meja, waktu, orang, catatan) VALUES (?, ?, ?, ?, ?)')
                    ->execute([(int) $user['id'], $meja, $at, $orang, $c[0] ?? '']);
                $pdo->commit();
            } catch (Throwable $e) {
                $pdo->rollBack();
                throw $e;
            }
            respond(['message' => "Reservasi terkirim (meja {$meja}), menunggu persetujuan"], 201);
        }
    }

    requireAdmin($user);
    if ($sub === 'pengaturan' && $method === 'PUT') {
        $simpan = $pdo->prepare('UPDATE pengaturan SET v = ? WHERE k = ?');
        foreach (['jam_buka', 'jam_tutup', 'tutup_sementara', 'jumlah_meja', 'kursi_meja'] as $k) {
            $v = (string) ($body[$k] ?? '');
            $pola = str_starts_with($k, 'jam') ? '/^([01]\d|2[0-3]):[0-5]\d$/' : '/^\d{1,3}$/';
            if (!preg_match($pola, $v)) {
                throw new ApiError(400, "Nilai {$k} tidak valid");
            }
            $simpan->execute([$v, $k]);
        }
        respond(['message' => 'Pengaturan disimpan']);
    }
    if ($sub === 'stok' && $method === 'PUT') {
        $stok = ($body['stok'] ?? '') === '' ? null : max(0, (int) $body['stok']);
        $pdo->prepare('UPDATE menu SET stok = ?, habis = ? WHERE id = ?')->execute([$stok, empty($body['habis']) ? 0 : 1, $id]);
        respond(['message' => 'Stok disimpan']);
    }
    if ($sub === 'dashboard' && $method === 'GET') {
        $q = $pdo->query("SELECT {$tgl} AS hari, COUNT(*) AS pesanan, SUM(p.total_harga) AS omzet {$lunas}
            WHERE p.status <> 'dibatalkan' AND {$tgl} >= '{$mulai}' GROUP BY hari ORDER BY hari");
        respond(['hari_ini' => $hariIni, 'harian' => $q->fetchAll(), 'terlaris' => $pdo->query($terlaris . '5')->fetchAll()]);
    }
    throw new ApiError(404, 'Endpoint tidak ditemukan');
}