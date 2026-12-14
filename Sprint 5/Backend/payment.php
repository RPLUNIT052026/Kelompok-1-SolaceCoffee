<?php
declare(strict_types=1);

/*
 * payment.php - Simulasi pembayaran Solace Coffee (pengganti Midtrans Snap).
 *
 * Mode diatur lewat .env:
 *   PAYMENT_MODE=simulasi   -> pembayaran palsu, uang tidak bergerak (DEFAULT)
 *   PAYMENT_MODE=midtrans   -> kembali ke Midtrans asli (butuh MIDTRANS_* di .env)
 *
 * PERINGATAN: di mode simulasi, pelanggan yang login bisa menandai pesanannya
 * "berhasil" tanpa membayar sungguhan. Jangan dipakai untuk jualan sungguhan.
 */

function simulationMode(): bool
{
    return strtolower(trim(setting('PAYMENT_MODE', 'simulasi'))) === 'simulasi';
}

/** Katalog metode pembayaran: id => [label, grup, tipe, prefix VA / kode] */
function simulationCatalog(): array
{
    return [
        'qris'       => ['label' => 'QRIS',                  'group' => 'QRIS',            'type' => 'qris'],
        'gopay'      => ['label' => 'GoPay',                 'group' => 'E-Wallet',        'type' => 'ewallet'],
        'ovo'        => ['label' => 'OVO',                   'group' => 'E-Wallet',        'type' => 'ewallet'],
        'dana'       => ['label' => 'DANA',                  'group' => 'E-Wallet',        'type' => 'ewallet'],
        'shopeepay'  => ['label' => 'ShopeePay',             'group' => 'E-Wallet',        'type' => 'ewallet'],
        'linkaja'    => ['label' => 'LinkAja',               'group' => 'E-Wallet',        'type' => 'ewallet'],
        'va_bca'     => ['label' => 'BCA Virtual Account',   'group' => 'Transfer Bank',   'type' => 'va', 'prefix' => '39358'],
        'va_bni'     => ['label' => 'BNI Virtual Account',   'group' => 'Transfer Bank',   'type' => 'va', 'prefix' => '8808'],
        'va_bri'     => ['label' => 'BRI Virtual Account',   'group' => 'Transfer Bank',   'type' => 'va', 'prefix' => '26215'],
        'va_mandiri' => ['label' => 'Mandiri Bill Payment',  'group' => 'Transfer Bank',   'type' => 'va', 'prefix' => '', 'biller' => '70012'],
        'va_permata' => ['label' => 'Permata Virtual Account', 'group' => 'Transfer Bank', 'type' => 'va', 'prefix' => '8528'],
        'va_cimb'    => ['label' => 'CIMB Niaga Virtual Account', 'group' => 'Transfer Bank', 'type' => 'va', 'prefix' => '5151'],
        'kartu'      => ['label' => 'Kartu Kredit/Debit',    'group' => 'Kartu',           'type' => 'card'],
        'alfamart'   => ['label' => 'Alfamart',              'group' => 'Gerai Retail',    'type' => 'store', 'prefix' => 'ALFA'],
        'indomaret'  => ['label' => 'Indomaret',             'group' => 'Gerai Retail',    'type' => 'store', 'prefix' => 'INDO'],
    ];
}

/** Dipakai frontend untuk menampilkan daftar (tanpa field internal). */
function simulationCatalogPublic(): array
{
    $out = [];
    foreach (simulationCatalog() as $id => $m) {
        $out[] = ['id' => $id, 'label' => $m['label'], 'group' => $m['group'], 'type' => $m['type']];
    }
    return $out;
}

/** Buat sesi pembayaran simulasi (menggantikan pembuatan transaksi Snap). */
function createSimulatedPayment(PDO $pdo, array $order): never
{
    $orderId = (int) $order['id'];

    $existing = $pdo->prepare(
        'SELECT status, snap_token, penyedia, (kedaluwarsa IS NOT NULL AND kedaluwarsa < NOW()) AS expired
         FROM pembayaran WHERE pesanan_id = ?'
    );
    $existing->execute([$orderId]);
    $row = $existing->fetch();
    if ($row && $row['status'] === 'menunggu' && $row['penyedia'] === 'SIMULASI'
        && !empty($row['snap_token']) && !(int) $row['expired']) {
        respond([
            'status' => 'menunggu',
            'token' => $row['snap_token'],
            'pesanan_id' => $orderId,
            'pesanan_status' => 'menunggu',
            'mode' => 'simulasi',
        ], 202);
    }

    $token = bin2hex(random_bytes(16));
    $reference = 'SIM-' . $orderId . '-' . strtoupper(bin2hex(random_bytes(4)));
    $save = $pdo->prepare(
        'INSERT INTO pembayaran (pesanan_id, metode, jumlah_bayar, status, referensi, snap_token, waktu_bayar, penyedia, detail, kedaluwarsa)
         VALUES (?, "Simulasi", ?, "menunggu", ?, ?, NULL, "SIMULASI", NULL, DATE_ADD(NOW(), INTERVAL 1 DAY))
         ON DUPLICATE KEY UPDATE metode = "Simulasi", jumlah_bayar = VALUES(jumlah_bayar), status = "menunggu",
           referensi = VALUES(referensi), snap_token = VALUES(snap_token), waktu_bayar = NULL,
           penyedia = "SIMULASI", detail = NULL, kedaluwarsa = VALUES(kedaluwarsa)'
    );
    $save->execute([$orderId, (int) $order['total_harga'], $reference, $token]);

    respond([
        'status' => 'menunggu',
        'token' => $token,
        'pesanan_id' => $orderId,
        'pesanan_status' => 'menunggu',
        'mode' => 'simulasi',
    ], 202);
}

function simulationLoad(PDO $pdo, string $token, array $user, bool $lock = false): array
{
    if (!preg_match('/^[a-f0-9]{32}$/', $token)) {
        throw new ApiError(404, 'Sesi pembayaran tidak ditemukan');
    }
    $sql = 'SELECT pb.pesanan_id, pb.metode, pb.jumlah_bayar, pb.status, pb.referensi, pb.detail, pb.kedaluwarsa,
                   (pb.kedaluwarsa IS NOT NULL AND pb.kedaluwarsa < NOW()) AS expired,
                   p.user_id, p.status AS status_pesanan
            FROM pembayaran pb JOIN pesanan p ON p.id = pb.pesanan_id
            WHERE pb.snap_token = ? AND pb.penyedia = "SIMULASI"' . ($lock ? ' FOR UPDATE' : '');
    $statement = $pdo->prepare($sql);
    $statement->execute([$token]);
    $payment = $statement->fetch();
    if (!$payment) {
        throw new ApiError(404, 'Sesi pembayaran tidak ditemukan atau sudah selesai');
    }
    if ((int) $payment['user_id'] !== (int) $user['id']) {
        throw new ApiError(403, 'Anda hanya dapat membayar pesanan milik sendiri');
    }
    return $payment;
}

function simulationMarkPaid(PDO $pdo, string $token, array $user, string $methodLabel, ?string $detail): array
{
    ensureVoucherSchema($pdo);
    $pdo->beginTransaction();
    try {
        $payment = simulationLoad($pdo, $token, $user, true);
        if ($payment['status'] !== 'menunggu') {
            throw new ApiError(409, 'Pembayaran ini sudah diproses');
        }
        if ((int) $payment['expired']) {
            throw new ApiError(410, 'Sesi pembayaran sudah kedaluwarsa. Silakan ulangi pembayaran.');
        }
        if ($payment['status_pesanan'] !== 'menunggu') {
            throw new ApiError(409, 'Pesanan ini tidak dapat dibayar (status: ' . $payment['status_pesanan'] . ')');
        }
        $orderId = (int) $payment['pesanan_id'];
        $pdo->prepare(
            'UPDATE pembayaran SET status = "berhasil", metode = ?, detail = ?, waktu_bayar = CURRENT_TIMESTAMP
             WHERE pesanan_id = ?'
        )->execute([$methodLabel, $detail, $orderId]);
        $pdo->prepare('UPDATE pesanan SET status = "diproses" WHERE id = ? AND status = "menunggu"')
            ->execute([$orderId]);
        $pdo->prepare(
            'INSERT IGNORE INTO voucher_pesanan (pesanan_id, kode, expires_at)
             VALUES (?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 30 DAY))'
        )->execute([$orderId, bin2hex(random_bytes(32))]);
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
    return ['pesanan_id' => $orderId, 'referensi' => $payment['referensi'], 'jumlah' => (int) $payment['jumlah_bayar']];
}

function simulationLuhn(string $number): bool
{
    $sum = 0;
    $alt = false;
    for ($i = strlen($number) - 1; $i >= 0; $i--) {
        $n = (int) $number[$i];
        if ($alt) {
            $n *= 2;
            if ($n > 9) {
                $n -= 9;
            }
        }
        $sum += $n;
        $alt = !$alt;
    }
    return $sum % 10 === 0;
}

/**
 * Rute simulasi, dipanggil dari api.php:
 *   GET  /api/pembayaran/sim/{token}         info sesi + daftar metode
 *   POST /api/pembayaran/sim/{token}/pilih   {metode}            pilih metode -> instruksi
 *   POST /api/pembayaran/sim/{token}/bayar   {hasil, kartu_no?}  simulasikan bayar berhasil/gagal
 *   POST /api/pembayaran/sim/{token}/batal                       batalkan sesi pembayaran
 */
function handleSimulatedPayment(PDO $pdo, array $segments, string $method, array $body): never
{
    if (!simulationMode()) {
        throw new ApiError(404, 'Mode simulasi pembayaran tidak aktif');
    }
    $user = authenticatedUser();
    $token = (string) ($segments[2] ?? '');
    $action = (string) ($segments[3] ?? '');
    $catalog = simulationCatalog();

    if ($method === 'GET' && $action === '') {
        $payment = simulationLoad($pdo, $token, $user);
        $order = findOrder($pdo, (int) $payment['pesanan_id']);
        respond([
            'pesanan_id' => (int) $payment['pesanan_id'],
            'referensi' => $payment['referensi'],
            'total' => (int) $payment['jumlah_bayar'],
            'status' => $payment['status'],
            'metode' => $payment['metode'] === 'Simulasi' ? null : $payment['metode'],
            'detail' => $payment['detail'] !== null ? json_decode((string) $payment['detail'], true) : null,
            'kedaluwarsa' => $payment['kedaluwarsa'],
            'kedaluwarsa_lewat' => (bool) (int) $payment['expired'],
            'items' => $order['items'] ?? [],
            'metode_tersedia' => simulationCatalogPublic(),
        ]);
    }

    if ($method === 'POST' && $action === 'pilih') {
        $payment = simulationLoad($pdo, $token, $user);
        if ($payment['status'] !== 'menunggu' || (int) $payment['expired']) {
            throw new ApiError(409, 'Sesi pembayaran tidak aktif');
        }
        $id = $body['metode'] ?? '';
        if (!is_string($id) || !isset($catalog[$id])) {
            throw new ApiError(400, 'Metode pembayaran tidak dikenal');
        }
        $m = $catalog[$id];
        $digits = substr(sprintf('%010u%010u', crc32($token . $id), crc32($id . $token)), 0, 12);
        $detail = ['id' => $id, 'type' => $m['type'], 'label' => $m['label']];
        switch ($m['type']) {
            case 'qris':
                $detail['qr_string'] = 'SOLACE.PAY|' . $payment['referensi'] . '|' . (int) $payment['jumlah_bayar'];
                break;
            case 'ewallet':
                $detail['kode'] = strtoupper(substr(hash('sha256', $token . $id), 0, 10));
                break;
            case 'va':
                $detail['nomor'] = ($m['prefix'] ?? '') . substr($digits, 0, 16 - strlen((string) ($m['prefix'] ?? '')));
                if (isset($m['biller'])) {
                    $detail['kode_biller'] = $m['biller'];
                    $detail['nomor'] = substr($digits, 0, 10);
                }
                break;
            case 'store':
                $detail['kode'] = $m['prefix'] . substr($digits, 0, 10);
                break;
            case 'card':
                break;
        }
        $pdo->prepare('UPDATE pembayaran SET metode = ?, detail = ? WHERE snap_token = ? AND status = "menunggu"')
            ->execute([$m['label'], json_encode($detail, JSON_UNESCAPED_UNICODE), $token]);
        respond(['metode' => $m['label'], 'detail' => $detail, 'total' => (int) $payment['jumlah_bayar'], 'referensi' => $payment['referensi']]);
    }

    if ($method === 'POST' && $action === 'bayar') {
        $payment = simulationLoad($pdo, $token, $user);
        if ($payment['metode'] === 'Simulasi' || $payment['detail'] === null) {
            throw new ApiError(409, 'Pilih metode pembayaran terlebih dahulu');
        }
        $detail = json_decode((string) $payment['detail'], true) ?: [];
        $result = $body['hasil'] ?? 'berhasil';

        if ($result === 'gagal') {
            $pdo->prepare(
                'UPDATE pembayaran SET status = "gagal", waktu_bayar = NULL, snap_token = NULL
                 WHERE snap_token = ? AND status = "menunggu"'
            )->execute([$token]);
            respond(['status' => 'gagal', 'pesanan_id' => (int) $payment['pesanan_id'], 'message' => 'Pembayaran gagal'], 200);
        }

        if (($detail['type'] ?? '') === 'card') {
            $number = preg_replace('/\D/', '', (string) ($body['kartu_no'] ?? ''));
            if (strlen($number) < 13 || strlen($number) > 19 || !simulationLuhn($number)) {
                throw new ApiError(400, 'Nomor kartu tidak valid');
            }
            // Nomor kartu TIDAK disimpan; hanya 4 digit terakhir.
            $detail['kartu_akhir'] = substr($number, -4);
            if ($number === '4911111111111113') {
                $pdo->prepare(
                    'UPDATE pembayaran SET status = "gagal", waktu_bayar = NULL, snap_token = NULL
                     WHERE snap_token = ? AND status = "menunggu"'
                )->execute([$token]);
                respond(['status' => 'gagal', 'pesanan_id' => (int) $payment['pesanan_id'], 'message' => 'Kartu ditolak oleh bank'], 200);
            }
        }

        $paid = simulationMarkPaid(
            $pdo,
            $token,
            $user,
            (string) $payment['metode'],
            json_encode($detail, JSON_UNESCAPED_UNICODE)
        );
        respond([
            'status' => 'berhasil',
            'pesanan_id' => $paid['pesanan_id'],
            'referensi' => $paid['referensi'],
            'total' => $paid['jumlah'],
            'metode' => $payment['metode'],
            'message' => 'Pembayaran berhasil',
        ]);
    }

    if ($method === 'POST' && $action === 'batal') {
        $payment = simulationLoad($pdo, $token, $user);
        $pdo->prepare(
            'UPDATE pembayaran SET status = "gagal", waktu_bayar = NULL, snap_token = NULL
             WHERE snap_token = ? AND status = "menunggu"'
        )->execute([$token]);
        respond(['status' => 'gagal', 'pesanan_id' => (int) $payment['pesanan_id'], 'message' => 'Sesi pembayaran dibatalkan']);
    }

    throw new ApiError(404, 'Endpoint tidak ditemukan');
}