<?php
declare(strict_types=1);

require __DIR__ . '/config.php';
require __DIR__ . '/payment.php';
require __DIR__ . '/favorit.php';
require __DIR__ . '/custom.php';
require __DIR__ . '/promo.php';
require __DIR__ . '/ops.php';

const KATEGORI_MENU = ['Kopi', 'Non-Kopi', 'Snack', 'Makanan Berat', 'Dessert'];
const METODE_PEMBAYARAN = ['MIDTRANS'];
const TRANSISI_STATUS = [
    'menunggu' => ['diproses', 'dibatalkan'],
    'diproses' => ['selesai', 'dibatalkan'],
    'selesai' => [],
    'dibatalkan' => [],
];

final class ApiError extends RuntimeException
{
    public function __construct(public readonly int $status, string $message)
    {
        parent::__construct($message);
    }
}

function respond(mixed $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function requestBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }

    $body = json_decode($raw, true);
    if (!is_array($body)) {
        throw new ApiError(400, 'Format JSON tidak valid');
    }
    return $body;
}

function requiredString(array $body, string $key): string
{
    return isset($body[$key]) && is_string($body[$key]) ? trim($body[$key]) : '';
}

function jwtToken(array $user): string
{
    $secret = setting('JWT_SECRET', 'ganti-secret-ini-di-produksi');
    $header = rtrim(strtr(base64_encode('{"alg":"HS256","typ":"JWT"}'), '+/', '-_'), '=');
    $payload = rtrim(strtr(base64_encode(json_encode([
        'id' => (int) $user['id'],
        'nama' => $user['nama'],
        'role' => $user['role'],
        'iat' => time(),
        'exp' => time() + 28800,
    ], JSON_UNESCAPED_UNICODE)), '+/', '-_'), '=');
    $signature = rtrim(strtr(base64_encode(hash_hmac('sha256', $header . '.' . $payload, $secret, true)), '+/', '-_'), '=');
    return $header . '.' . $payload . '.' . $signature;
}

function authenticatedUser(): array
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if (!preg_match('/^Bearer\s+(.+)$/i', $header, $match)) {
        throw new ApiError(401, 'Silakan login terlebih dahulu');
    }

    $parts = explode('.', $match[1]);
    if (count($parts) !== 3) {
        throw new ApiError(401, 'Sesi tidak valid atau sudah berakhir, silakan login ulang');
    }
    [$encodedHeader, $encodedPayload, $signature] = $parts;
    $expected = rtrim(strtr(base64_encode(hash_hmac(
        'sha256',
        $encodedHeader . '.' . $encodedPayload,
        setting('JWT_SECRET', 'ganti-secret-ini-di-produksi'),
        true
    )), '+/', '-_'), '=');
    $payloadJson = base64_decode(strtr($encodedPayload, '-_', '+/'));
    $payload = $payloadJson === false ? null : json_decode($payloadJson, true);
    if (!hash_equals($expected, $signature) || !is_array($payload) || (int) ($payload['exp'] ?? 0) <= time()) {
        throw new ApiError(401, 'Sesi tidak valid atau sudah berakhir, silakan login ulang');
    }
    return $payload;
}

function requireAdmin(array $user): void
{
    if (($user['role'] ?? '') !== 'admin') {
        throw new ApiError(403, 'Hanya admin yang dapat mengakses fitur ini');
    }
}

function ensureMenuImageColumn(PDO $pdo): void
{
    static $ensured = false;
    if ($ensured) {
        return;
    }
    try {
        $pdo->exec('ALTER TABLE menu ADD COLUMN gambar VARCHAR(255) NULL');
    } catch (PDOException $e) {
        // kolom sudah ada (MySQL 1060 / SQLSTATE 42S21) - abaikan
        $msg = $e->getMessage();
        if (strpos($msg, '1060') === false && strpos($msg, 'Duplicate column') === false && $e->getCode() !== '42S21') {
            throw $e;
        }
    }
    $ensured = true;
}

function ensurePaymentSchema(PDO $pdo): void
{
    static $ensured = false;
    if ($ensured) {
        return;
    }

    $status = $pdo->query("SHOW COLUMNS FROM pembayaran LIKE 'status'")->fetch();
    if (!$status) {
        throw new RuntimeException('Kolom status pembayaran tidak ditemukan');
    }
    if (strpos((string) $status['Type'], "'menunggu'") === false) {
        $pdo->exec("ALTER TABLE pembayaran MODIFY status ENUM('menunggu', 'berhasil', 'gagal') NOT NULL");
    }

    $paidAt = $pdo->query("SHOW COLUMNS FROM pembayaran LIKE 'waktu_bayar'")->fetch();
    if (!$paidAt) {
        throw new RuntimeException('Kolom waktu_bayar tidak ditemukan');
    }
    if ($paidAt['Null'] !== 'YES') {
        $pdo->exec('ALTER TABLE pembayaran MODIFY waktu_bayar TIMESTAMP NULL DEFAULT NULL');
    }

    $method = $pdo->query("SHOW COLUMNS FROM pembayaran LIKE 'metode'")->fetch();
    if (!$method) {
        throw new RuntimeException('Kolom metode pembayaran tidak ditemukan');
    }
    if (strpos(strtolower((string) $method['Type']), 'enum(') === 0) {
        $pdo->exec('ALTER TABLE pembayaran MODIFY metode VARCHAR(50) NOT NULL');
    }

    $snapToken = $pdo->query("SHOW COLUMNS FROM pembayaran LIKE 'snap_token'")->fetch();
    if (!$snapToken) {
        $pdo->exec('ALTER TABLE pembayaran ADD COLUMN snap_token VARCHAR(100) NULL');
    }

    // Kolom untuk simulasi pembayaran
    foreach (['penyedia' => 'VARCHAR(20) NULL', 'detail' => 'TEXT NULL', 'kedaluwarsa' => 'DATETIME NULL'] as $column => $definition) {
        if (!$pdo->query("SHOW COLUMNS FROM pembayaran LIKE '{$column}'")->fetch()) {
            $pdo->exec("ALTER TABLE pembayaran ADD COLUMN {$column} {$definition}");
        }
    }

    $ensured = true;
}

function ensureVoucherSchema(PDO $pdo): void
{
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS voucher_pesanan (
            id INT AUTO_INCREMENT PRIMARY KEY,
            pesanan_id INT NOT NULL UNIQUE,
            kode CHAR(64) NOT NULL UNIQUE,
            expires_at DATETIME NOT NULL,
            redeemed_at DATETIME NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (pesanan_id) REFERENCES pesanan(id) ON DELETE CASCADE
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
    );
}

function midtransConfig(): array
{
    $serverKey = trim(setting('MIDTRANS_SERVER_KEY', ''));
    $clientKey = trim(setting('MIDTRANS_CLIENT_KEY', ''));
    if ($serverKey === '' || $clientKey === '') {
        throw new ApiError(503, 'Pembayaran Midtrans belum dikonfigurasi di server');
    }
    $production = filter_var(
        setting('MIDTRANS_IS_PRODUCTION', 'false'),
        FILTER_VALIDATE_BOOLEAN,
        FILTER_NULL_ON_FAILURE
    );
    if ($production === null) {
        throw new ApiError(500, 'MIDTRANS_IS_PRODUCTION harus bernilai true atau false');
    }

    return [
        'server_key' => $serverKey,
        'client_key' => $clientKey,
        'production' => $production,
    ];
}

function createMidtransSnapTransaction(
    array $order,
    array $customer,
    string $gatewayOrderId,
    string $serverKey,
    bool $production
): array
{
    if (!function_exists('curl_init')) {
        throw new ApiError(503, 'Ekstensi cURL PHP diperlukan untuk pembayaran Midtrans');
    }

    $itemDetails = [];
    foreach ($order['items'] as $item) {
        $quantity = (int) $item['jumlah'];
        $itemDetails[] = [
            'id' => (string) $item['menu_id'],
            'price' => (int) ($item['subtotal'] / $quantity),
            'quantity' => $quantity,
            'name' => substr((string) $item['nama_menu'], 0, 50),
        ];
    }

    if ((int) ($order['diskon'] ?? 0) > 0) {
        $itemDetails[] = ['id' => 'DISKON', 'price' => -(int) $order['diskon'], 'quantity' => 1, 'name' => 'Potongan'];
    }

    $payload = [
        'transaction_details' => [
            'order_id' => $gatewayOrderId,
            'gross_amount' => (int) $order['total_harga'],
        ],
        'item_details' => $itemDetails,
        'customer_details' => [
            'first_name' => (string) $customer['nama'],
            'email' => (string) $customer['email'],
        ],
    ];
    $baseUrl = $production ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
    $curl = curl_init($baseUrl . '/snap/v1/transactions');
    curl_setopt_array($curl, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPAUTH => CURLAUTH_BASIC,
        CURLOPT_USERPWD => $serverKey . ':',
        CURLOPT_HTTPHEADER => ['Accept: application/json', 'Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode($payload, JSON_THROW_ON_ERROR),
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_TIMEOUT => 25,
    ]);

    $response = curl_exec($curl);
    $httpStatus = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $curlError = curl_error($curl);
    curl_close($curl);
    if ($response === false) {
        error_log('Midtrans connection failed: ' . $curlError);
        throw new ApiError(502, 'Tidak dapat terhubung ke Midtrans. Silakan coba lagi.');
    }

    $result = json_decode($response, true);
    if ($httpStatus < 200 || $httpStatus >= 300 || !is_array($result) || !isset($result['token'])) {
        error_log('Midtrans Snap rejected a transaction request (HTTP ' . $httpStatus . ')');
        throw new ApiError(502, 'Midtrans gagal membuat sesi pembayaran. Periksa konfigurasi akun.');
    }

    return $result;
}

function menuPayload(array $body): array
{
    $name = requiredString($body, 'nama_menu');
    $category = $body['kategori'] ?? null;
    $price = $body['harga'] ?? null;
    if (is_string($price) && preg_match('/^-?\d+$/', trim($price))) {
        $price = (int) trim($price);
    }
    if ($name === '') {
        throw new ApiError(400, 'Nama menu wajib diisi');
    }
    if (!is_string($category) || !in_array($category, KATEGORI_MENU, true)) {
        throw new ApiError(400, 'Kategori harus salah satu dari: ' . implode(', ', KATEGORI_MENU));
    }
    if (!is_int($price) || $price < 0) {
        throw new ApiError(400, 'Harga harus berupa bilangan bulat tidak negatif');
    }
    $description = $body['deskripsi'] ?? null;
    if ($description !== null && !is_string($description)) {
        throw new ApiError(400, 'Deskripsi tidak valid');
    }
    return [$name, $category, $price, $description === '' ? null : $description];
}

function frontendPublicDirectory(): string
{
    $directories = [
        __DIR__ . '/../frontend/public',
        __DIR__ . '/frontend/public',
    ];
    foreach ($directories as $directory) {
        if (is_dir($directory)) {
            return $directory;
        }
    }
    throw new ApiError(500, 'Folder frontend/public tidak ditemukan');
}

function saveMenuImage(array $body): ?string
{
    $data = $body['gambar_data'] ?? null;
    if ($data === null || $data === '') {
        return null;
    }
    if (!is_string($data)) {
        throw new ApiError(400, 'Data media tidak valid');
    }
    $pos = strpos($data, ';base64,');
    if (strncmp($data, 'data:', 5) !== 0 || $pos === false) {
        throw new ApiError(400, 'Format file tidak valid');
    }
    $mime = strtolower(substr($data, 5, $pos - 5));
    $types = [
        'image/png'  => 'png',
        'image/jpeg' => 'jpg',
        'image/jpg'  => 'jpg',
        'image/webp' => 'webp',
        'image/gif'  => 'gif',
        'video/mp4'  => 'mp4',
        'video/webm' => 'webm',
    ];
    if (!isset($types[$mime])) {
        throw new ApiError(400, 'Format harus gambar (PNG, JPG, WEBP), GIF, atau video (MP4, WEBM)');
    }
    $ext = $types[$mime];
    $binary = base64_decode(substr($data, $pos + 8), true);
    if ($binary === false || $binary === '') {
        throw new ApiError(400, 'Data file tidak dapat dibaca');
    }
    $isVideo = in_array($ext, ['mp4', 'webm'], true);
    $maxBytes = $isVideo ? 6 * 1024 * 1024 : 5 * 1024 * 1024;
    if (strlen($binary) > $maxBytes) {
        throw new ApiError(400, $isVideo ? 'Ukuran video maksimal 6 MB' : 'Ukuran gambar maksimal 5 MB');
    }
    // cek isi file (bukan hanya tipe yang dikirim browser)
    $head = substr($binary, 0, 12);
    $valid = match ($ext) {
        'png'  => strncmp($head, "\x89PNG", 4) === 0,
        'jpg'  => strncmp($head, "\xFF\xD8", 2) === 0,
        'gif'  => strncmp($head, 'GIF8', 4) === 0,
        'webp' => strncmp($head, 'RIFF', 4) === 0 && substr($head, 8, 4) === 'WEBP',
        'mp4'  => substr($head, 4, 4) === 'ftyp',
        'webm' => strncmp($head, "\x1A\x45\xDF\xA3", 4) === 0,
        default => false,
    };
    if (!$valid) {
        throw new ApiError(400, 'Isi file tidak sesuai dengan formatnya');
    }
    $dir = frontendPublicDirectory() . DIRECTORY_SEPARATOR . 'uploads';
    if (!is_dir($dir) && !mkdir($dir, 0777, true) && !is_dir($dir)) {
        throw new ApiError(500, 'Folder frontend/public/uploads tidak ditemukan dan gagal dibuat');
    }
    if (!is_writable($dir)) {
        throw new ApiError(500, 'Folder frontend/public/uploads tidak memiliki izin tulis. Periksa permission folder uploads di hosting.');
    }
    $name = 'menu_' . date('Ymd_His') . '_' . bin2hex(random_bytes(4)) . '.' . $ext;
    if (file_put_contents($dir . DIRECTORY_SEPARATOR . $name, $binary) === false) {
        throw new ApiError(500, 'Gagal menyimpan file ke folder frontend/public/uploads. Periksa permission folder uploads di hosting.');
    }
    return 'uploads/' . $name;
}
function deleteMenuImage(?string $path): void
{
    if (!$path) {
        return;
    }
    $publicDirectory = frontendPublicDirectory();
    $relativePath = str_replace(['/', '\\'], DIRECTORY_SEPARATOR, ltrim($path, '/\\'));
    $full = $publicDirectory . DIRECTORY_SEPARATOR . $relativePath;
    $base = realpath($publicDirectory . DIRECTORY_SEPARATOR . 'uploads');
    $real = realpath($full);
    if ($base && $real && strpos($real, $base . DIRECTORY_SEPARATOR) === 0 && is_file($real)) {
        @unlink($real);
    }
}

function oauthAppUrl(): string
{
    $url = rtrim(setting('APP_URL', ''), '/');
    $parts = parse_url($url);
    if ($url === '' || !is_array($parts) || !isset($parts['scheme'], $parts['host']) || isset($parts['query']) || isset($parts['fragment'])) {
        throw new ApiError(500, 'APP_URL OAuth belum dikonfigurasi dengan URL aplikasi yang valid');
    }
    if (!in_array($parts['scheme'], ['http', 'https'], true)) {
        throw new ApiError(500, 'APP_URL harus menggunakan HTTP atau HTTPS');
    }
    if ($parts['scheme'] !== 'https' && !in_array($parts['host'], ['localhost', '127.0.0.1'], true)) {
        throw new ApiError(500, 'OAuth di hosting harus menggunakan HTTPS');
    }
    return $url;
}

function startOauthSession(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $parts = parse_url(oauthAppUrl());
    $path = isset($parts['path']) && $parts['path'] !== '' ? rtrim($parts['path'], '/') . '/' : '/';
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => $path,
        'secure' => $parts['scheme'] === 'https',
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    if (!session_start()) {
        throw new ApiError(500, 'Sesi OAuth tidak dapat dimulai');
    }
}

function oauthCallbackUri(string $provider): string
{
    return oauthAppUrl() . '/api/oauth/' . $provider . '/callback';
}

function oauthProviderSettings(string $provider): array
{
    if ($provider === 'google') {
        $clientId = setting('GOOGLE_CLIENT_ID', '');
        $clientSecret = setting('GOOGLE_CLIENT_SECRET', '');
    } else {
        throw new ApiError(404, 'Provider login tidak dikenal');
    }
    if ($clientId === '' || $clientSecret === '') {
        throw new ApiError(503, 'OAuth provider belum dikonfigurasi');
    }
    return [$clientId, $clientSecret];
}

function oauthHttpJson(string $url, ?array $post = null, ?string $bearerToken = null): array
{
    if (!function_exists('curl_init')) {
        throw new ApiError(503, 'Server PHP membutuhkan ekstensi cURL untuk login sosial');
    }
    $curl = curl_init($url);
    $headers = ['Accept: application/json'];
    if ($bearerToken !== null) {
        $headers[] = 'Authorization: Bearer ' . $bearerToken;
    }
    curl_setopt_array($curl, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_FOLLOWLOCATION => false,
    ]);
    if ($post !== null) {
        curl_setopt($curl, CURLOPT_POST, true);
        curl_setopt($curl, CURLOPT_POSTFIELDS, http_build_query($post));
        $headers[] = 'Content-Type: application/x-www-form-urlencoded';
        curl_setopt($curl, CURLOPT_HTTPHEADER, $headers);
    }
    $response = curl_exec($curl);
    $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    if ($response === false) {
        error_log('OAuth HTTP request failed: ' . curl_error($curl));
        curl_close($curl);
        throw new ApiError(502, 'Tidak dapat menghubungi provider login');
    }
    curl_close($curl);
    $data = json_decode($response, true);
    if ($status < 200 || $status >= 300 || !is_array($data)) {
        error_log('OAuth provider returned HTTP ' . $status);
        throw new ApiError(502, 'Provider login menolak permintaan');
    }
    return $data;
}

function ensureOauthIdentityTable(PDO $pdo): void
{
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS oauth_identities (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            provider VARCHAR(16) NOT NULL,
            subject VARCHAR(160) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_oauth_provider_subject (provider, subject),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
    );
}

function publicOauthUser(PDO $pdo, string $provider, array $profile): array
{
    $subject = $profile['sub'] ?? null;
    $email = isset($profile['email']) && is_string($profile['email']) ? strtolower(trim($profile['email'])) : '';
    $name = isset($profile['name']) && is_string($profile['name']) ? trim($profile['name']) : '';
    if (!is_string($subject) || $subject === '' || strlen($subject) > 160) {
        throw new ApiError(502, 'Provider tidak memberikan identitas akun yang valid');
    }
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 100) {
        throw new ApiError(400, 'Provider tidak memberikan email yang valid. Pastikan izin email diberikan.');
    }
    if ($provider === 'google' && !in_array($profile['email_verified'] ?? false, [true, 'true', 1, '1'], true)) {
        throw new ApiError(403, 'Email Google belum terverifikasi');
    }
    if ($name === '') {
        $name = strstr($email, '@', true) ?: 'Pelanggan';
    }
    $name = substr($name, 0, 100);
    ensureOauthIdentityTable($pdo);
    $pdo->beginTransaction();
    try {
        $statement = $pdo->prepare(
            'SELECT u.id, u.nama, u.email, u.role FROM oauth_identities oi
             JOIN users u ON u.id = oi.user_id WHERE oi.provider = ? AND oi.subject = ?'
        );
        $statement->execute([$provider, $subject]);
        $user = $statement->fetch();
        if (!$user) {
            $statement = $pdo->prepare('SELECT id, nama, email, role FROM users WHERE email = ?');
            $statement->execute([$email]);
            $user = $statement->fetch();
            if ($user && $user['role'] === 'admin') {
                throw new ApiError(403, 'Akun admin tidak dapat masuk melalui login sosial');
            }
            if (!$user) {
                $password = bin2hex(random_bytes(32));
                $statement = $pdo->prepare('INSERT INTO users (nama, email, password, role) VALUES (?, ?, ?, "pelanggan")');
                $statement->execute([$name, $email, password_hash($password, PASSWORD_BCRYPT)]);
                $user = [
                    'id' => (int) $pdo->lastInsertId(),
                    'nama' => $name,
                    'email' => $email,
                    'role' => 'pelanggan',
                ];
            }
            $statement = $pdo->prepare('INSERT INTO oauth_identities (user_id, provider, subject) VALUES (?, ?, ?)');
            $statement->execute([(int) $user['id'], $provider, $subject]);
        }
        if ($user['role'] === 'admin') {
            throw new ApiError(403, 'Akun admin tidak dapat masuk melalui login sosial');
        }
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }

    return [
        'id' => (int) $user['id'],
        'nama' => $user['nama'],
        'email' => $user['email'],
        'role' => $user['role'],
    ];
}

function beginOauth(string $provider): never
{
    [$clientId] = oauthProviderSettings($provider);
    startOauthSession();
    $state = bin2hex(random_bytes(32));
    $_SESSION['oauth_state'][$provider] = $state;
    $redirectUri = oauthCallbackUri($provider);
    if ($provider === 'google') {
        $url = 'https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query([
            'client_id' => $clientId,
            'redirect_uri' => $redirectUri,
            'response_type' => 'code',
            'scope' => 'openid email profile',
            'state' => $state,
            'prompt' => 'select_account',
        ]);
    } else {
        throw new ApiError(404, 'Provider login tidak dikenal');
    }
    header('Cache-Control: no-store');
    header('Location: ' . $url, true, 302);
    exit;
}

function finishOauth(PDO $pdo, string $provider): never
{
    startOauthSession();
    $state = $_GET['state'] ?? '';
    $expectedState = $_SESSION['oauth_state'][$provider] ?? '';
    unset($_SESSION['oauth_state'][$provider]);
    if (!is_string($state) || !is_string($expectedState) || $expectedState === '' || !hash_equals($expectedState, $state)) {
        throw new ApiError(400, 'Validasi state OAuth gagal');
    }
    if (isset($_GET['error'])) {
        throw new ApiError(401, 'Login sosial dibatalkan atau ditolak');
    }
    $code = $_GET['code'] ?? '';
    if (!is_string($code) || $code === '') {
        throw new ApiError(400, 'Kode OAuth tidak diterima');
    }
    [$clientId, $clientSecret] = oauthProviderSettings($provider);
    $redirectUri = oauthCallbackUri($provider);
    if ($provider === 'google') {
        $tokenData = oauthHttpJson('https://oauth2.googleapis.com/token', [
            'code' => $code,
            'client_id' => $clientId,
            'client_secret' => $clientSecret,
            'redirect_uri' => $redirectUri,
            'grant_type' => 'authorization_code',
        ]);
        if (!isset($tokenData['access_token']) || !is_string($tokenData['access_token'])) {
            throw new ApiError(502, 'Token Google tidak diterima');
        }
        $profile = oauthHttpJson('https://openidconnect.googleapis.com/v1/userinfo', null, $tokenData['access_token']);
    } else {
        throw new ApiError(404, 'Provider login tidak dikenal');
    }
    $user = publicOauthUser($pdo, $provider, $profile);
    session_regenerate_id(true);
    $_SESSION['oauth_login'] = [
        'token' => jwtToken($user),
        'user' => $user,
        'created_at' => time(),
    ];
    $base = oauthAppUrl();
    header('Cache-Control: no-store');
    header('Location: ' . $base . '/index.html?oauth=success', true, 302);
    exit;
}

function redirectOauthError(Throwable $error): never
{
    error_log((string) $error);
    try {
        $url = oauthAppUrl() . '/index.html?oauth=error';
    } catch (Throwable $configError) {
        respond(['message' => 'Login sosial gagal. Periksa konfigurasi APP_URL OAuth.'], 500);
    }
    header('Cache-Control: no-store');
    header('Location: ' . $url, true, 302);
    exit;
}

function attachOrderItems(PDO $pdo, array $orders): array
{
    if ($orders === []) {
        return $orders;
    }
    ensureOpsiColumn($pdo);
    $ids = array_map(static fn(array $order): int => (int) $order['id'], $orders);
    $marks = implode(',', array_fill(0, count($ids), '?'));
    $statement = $pdo->prepare(
        "SELECT d.pesanan_id, d.menu_id, m.nama_menu, d.jumlah, d.subtotal, d.opsi
         FROM detail_pesanan d JOIN menu m ON m.id = d.menu_id
         WHERE d.pesanan_id IN ({$marks}) ORDER BY d.id"
    );
    $statement->execute($ids);
    $items = $statement->fetchAll();
    foreach ($orders as &$order) {
        $order['id'] = (int) $order['id'];
        $order['user_id'] = (int) $order['user_id'];
        $order['total_harga'] = (int) $order['total_harga'];
        $order['items'] = [];
        foreach ($items as $item) {
            if ((int) $item['pesanan_id'] === $order['id']) {
                $opsi = json_decode((string) ($item['opsi'] ?? ''), true);
                $nama = $item['nama_menu'] . (is_array($opsi) ? ' (' . $opsi['label'] . ')' : '');
                $order['items'][] = [
                    'pesanan_id' => (int) $item['pesanan_id'],
                    'menu_id' => (int) $item['menu_id'],
                    'nama_menu' => $nama,
                    'opsi' => $opsi,
                    'jumlah' => (int) $item['jumlah'],
                    'subtotal' => (int) $item['subtotal'],
                ];
            }
        }
        unset($order['status_pembayaran']);
        if (isset($order['status_pembayaran_internal'])) {
            $order['status_pembayaran'] = $order['status_pembayaran_internal'];
            unset($order['status_pembayaran_internal']);
        }
    }
    unset($order);
    return $orders;
}

function orderQuery(PDO $pdo, string $where = '', array $params = [], string $sort = ''): array
{
    ensurePaymentSchema($pdo);
    ensureRewardSchema($pdo);
    $sql = "SELECT p.id, p.user_id, u.nama AS nama_pelanggan, p.tanggal, p.status, p.total_harga, p.diskon, p.poin_dipakai,
                   pb.metode, pb.penyedia, pb.referensi, pb.waktu_bayar, pb.status AS status_pembayaran_internal
            FROM pesanan p JOIN users u ON u.id = p.user_id
            LEFT JOIN pembayaran pb ON pb.pesanan_id = p.id";
    if ($where !== '') {
        $sql .= ' WHERE ' . $where;
    }
    $sql .= $sort;
    $statement = $pdo->prepare($sql);
    $statement->execute($params);
    return attachOrderItems($pdo, $statement->fetchAll());
}

function findOrder(PDO $pdo, int $id): ?array
{
    $orders = orderQuery($pdo, 'p.id = ?', [$id]);
    return $orders[0] ?? null;
}

function handleMidtransNotification(PDO $pdo, array $notification): never
{
    $serverKey = trim(setting('MIDTRANS_SERVER_KEY', ''));
    if ($serverKey === '') {
        throw new ApiError(503, 'Kunci server Midtrans belum dikonfigurasi');
    }

    $orderId = $notification['order_id'] ?? null;
    $statusCode = $notification['status_code'] ?? null;
    $grossAmount = $notification['gross_amount'] ?? null;
    $signature = $notification['signature_key'] ?? null;
    if (!is_string($orderId) || !is_scalar($statusCode) || !is_scalar($grossAmount) || !is_string($signature)) {
        throw new ApiError(400, 'Notifikasi Midtrans tidak lengkap');
    }

    $expectedSignature = hash('sha512', $orderId . (string) $statusCode . (string) $grossAmount . $serverKey);
    if (!hash_equals($expectedSignature, strtolower($signature))) {
        throw new ApiError(403, 'Tanda tangan notifikasi Midtrans tidak valid');
    }
    if (!is_numeric($grossAmount)) {
        throw new ApiError(400, 'Nominal notifikasi Midtrans tidak valid');
    }

    $transactionStatus = $notification['transaction_status'] ?? '';
    $fraudStatus = $notification['fraud_status'] ?? '';
    if (!is_string($transactionStatus) || !is_string($fraudStatus)) {
        throw new ApiError(400, 'Status notifikasi Midtrans tidak valid');
    }

    $paymentStatus = 'menunggu';
    if ((string) $statusCode === '200' && ($transactionStatus === 'settlement' || ($transactionStatus === 'capture' && $fraudStatus === 'accept'))) {
        $paymentStatus = 'berhasil';
    } elseif ((string) $statusCode === '201' && $transactionStatus === 'pending') {
        $paymentStatus = 'menunggu';
    } elseif ((string) $statusCode === '202' && in_array($transactionStatus, ['deny', 'cancel', 'expire', 'failure'], true)) {
        $paymentStatus = 'gagal';
    } elseif (!((string) $statusCode === '200' && $transactionStatus === 'capture' && $fraudStatus === 'challenge')) {
        throw new ApiError(400, 'Status transaksi dan kode respons Midtrans tidak cocok');
    }

    ensurePaymentSchema($pdo);
    if ($paymentStatus === 'berhasil') {
        ensureVoucherSchema($pdo);
    }

    $pdo->beginTransaction();
    try {
        $statement = $pdo->prepare(
            'SELECT pb.pesanan_id, pb.jumlah_bayar, pb.status AS status_pembayaran, p.status AS status_pesanan
             FROM pembayaran pb JOIN pesanan p ON p.id = pb.pesanan_id
             WHERE pb.referensi = ? FOR UPDATE'
        );
        $statement->execute([$orderId]);
        $payment = $statement->fetch();
        if (!$payment) {
            $pdo->commit();
            respond(['message' => 'Notifikasi diterima; transaksi lama atau tidak dikenal diabaikan']);
        }
        if ((int) round((float) $grossAmount * 100) !== (int) $payment['jumlah_bayar'] * 100) {
            throw new ApiError(400, 'Nominal notifikasi tidak cocok dengan pesanan');
        }
        if ($payment['status_pembayaran'] === 'berhasil' && $paymentStatus !== 'berhasil') {
            $pdo->commit();
            respond(['message' => 'Notifikasi lama diabaikan; pembayaran sudah terverifikasi']);
        }
        if ($payment['status_pembayaran'] === 'gagal' && $paymentStatus === 'menunggu') {
            $pdo->commit();
            respond(['message' => 'Notifikasi status lama diabaikan; transaksi sudah gagal']);
        }

        if ($paymentStatus === 'berhasil') {
            $update = $pdo->prepare(
                'UPDATE pembayaran SET status = ?, waktu_bayar = CURRENT_TIMESTAMP
                 WHERE pesanan_id = ?'
            );
            $update->execute([$paymentStatus, $payment['pesanan_id']]);
            if ($payment['status_pesanan'] !== 'dibatalkan') {
                $pdo->prepare('UPDATE pesanan SET status = "diproses" WHERE id = ? AND status = "menunggu"')
                    ->execute([$payment['pesanan_id']]);
                $voucher = $pdo->prepare(
                    'INSERT IGNORE INTO voucher_pesanan (pesanan_id, kode, expires_at)
                     VALUES (?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 30 DAY))'
                );
                $voucher->execute([$payment['pesanan_id'], bin2hex(random_bytes(32))]);
            }
        } elseif ($paymentStatus === 'gagal') {
            $update = $pdo->prepare(
                'UPDATE pembayaran SET status = ?, waktu_bayar = NULL, snap_token = NULL
                 WHERE pesanan_id = ?'
            );
            $update->execute([$paymentStatus, $payment['pesanan_id']]);
        } else {
            $update = $pdo->prepare(
                'UPDATE pembayaran SET status = ? WHERE pesanan_id = ?'
            );
            $update->execute([$paymentStatus, $payment['pesanan_id']]);
        }
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }

    respond(['message' => 'Notifikasi Midtrans berhasil diproses']);
}

function dispatch(): void
{
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $path = trim((string) ($_GET['path'] ?? ''), '/');
    $segments = $path === '' ? [] : explode('/', $path);
    $body = requestBody();

    if (($segments[0] ?? '') === 'oauth') {
        $provider = $segments[1] ?? '';
        $action = $segments[2] ?? '';
        if ($method === 'GET' && $action === 'start') {
            try {
                beginOauth($provider);
            } catch (Throwable $error) {
                redirectOauthError($error);
            }
        }
        if ($method === 'GET' && $action === 'callback') {
            try {
                finishOauth(database(), $provider);
            } catch (Throwable $error) {
                redirectOauthError($error);
            }
        }
        if ($method === 'GET' && $provider === 'consume') {
            startOauthSession();
            $login = $_SESSION['oauth_login'] ?? null;
            unset($_SESSION['oauth_login']);
            if (!is_array($login) || !isset($login['created_at']) || time() - (int) $login['created_at'] > 300) {
                throw new ApiError(401, 'Sesi login sosial tidak ditemukan atau sudah kedaluwarsa');
            }
            respond(['token' => $login['token'], 'user' => $login['user']]);
        }
    }

    if (($segments[0] ?? '') === 'pembayaran' && ($segments[1] ?? '') === 'config' && $method === 'GET') {
        if (simulationMode()) {
            respond(['client_key' => 'SIMULASI', 'production' => false, 'mode' => 'simulasi']);
        }
        $config = midtransConfig();
        respond(['client_key' => $config['client_key'], 'production' => $config['production']]);
    }

    $pdo = database();

    if (($segments[0] ?? '') === 'opsi' && $method === 'GET') {
        respond(opsiPublik());
    }

    if (in_array($segments[0] ?? '', ['poin', 'promo', 'ulasan'], true)) {
        handleReward($pdo, $segments, $method, $body);
    }

    if (($segments[0] ?? '') === 'ops') {
        handleOps($pdo, $segments, $method, $body);
    }

    if (($segments[0] ?? '') === 'favorit') {
        handleFavorit($pdo, $segments, $method);
    }

    if (($segments[0] ?? '') === 'pembayaran' && ($segments[1] ?? '') === 'sim') {
        handleSimulatedPayment($pdo, $segments, $method, $body);
    }

    if (($segments[0] ?? '') === 'payments' && ($segments[1] ?? '') === 'midtrans'
        && ($segments[2] ?? '') === 'notification' && $method === 'POST') {
        handleMidtransNotification($pdo, $body);
    }

    if (($segments[0] ?? '') === 'users') {
        $action = $segments[1] ?? '';
        if ($method === 'POST' && $action === 'register') {
            $name = requiredString($body, 'nama');
            $email = requiredString($body, 'email');
            $password = $body['password'] ?? '';
            if ($name === '') {
                throw new ApiError(400, 'Nama wajib diisi');
            }
            if (!is_string($password) || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
                throw new ApiError(400, 'Format email tidak valid');
            }
            if (strlen($password) < 6) {
                throw new ApiError(400, 'Password minimal 6 karakter');
            }
            $statement = $pdo->prepare('SELECT id FROM users WHERE email = ?');
            $statement->execute([$email]);
            if ($statement->fetch()) {
                throw new ApiError(409, 'Email sudah terdaftar');
            }
            try {
                $statement = $pdo->prepare('INSERT INTO users (nama, email, password, role) VALUES (?, ?, ?, "pelanggan")');
                $statement->execute([$name, $email, password_hash($password, PASSWORD_BCRYPT)]);
            } catch (PDOException $error) {
                if ($error->getCode() === '23000') {
                    throw new ApiError(409, 'Email sudah terdaftar');
                }
                throw $error;
            }
            respond(['id' => (int) $pdo->lastInsertId(), 'message' => 'Registrasi berhasil'], 201);
        }
        if ($method === 'POST' && $action === 'login') {
            $email = requiredString($body, 'email');
            $password = $body['password'] ?? '';
            if ($email === '' || !is_string($password) || $password === '') {
                throw new ApiError(400, 'Email dan password wajib diisi');
            }
            $statement = $pdo->prepare('SELECT * FROM users WHERE email = ?');
            $statement->execute([$email]);
            $user = $statement->fetch();
            if (!$user || !password_verify($password, $user['password'])) {
                throw new ApiError(401, 'Email atau password salah');
            }
            $publicUser = ['id' => (int) $user['id'], 'nama' => $user['nama'], 'email' => $user['email'], 'role' => $user['role']];
            respond(['message' => 'Login berhasil', 'token' => jwtToken($publicUser), 'user' => $publicUser]);
        }
        if ($method === 'GET' && $action === 'me') {
            $user = authenticatedUser();
            $statement = $pdo->prepare('SELECT id, nama, email, role FROM users WHERE id = ?');
            $statement->execute([(int) $user['id']]);
            $profile = $statement->fetch();
            if (!$profile) {
                throw new ApiError(404, 'Pengguna tidak ditemukan');
            }
            $profile['id'] = (int) $profile['id'];
            respond($profile);
        }
    }

    if (($segments[0] ?? '') === 'menu') {
        ensureMenuImageColumn($pdo);
        ensureOpsSchema($pdo);
        $id = isset($segments[1]) ? filter_var($segments[1], FILTER_VALIDATE_INT) : null;
        if ($method === 'GET' && $id === null) {
            $category = $_GET['kategori'] ?? null;
            if ($category !== null && !in_array($category, KATEGORI_MENU, true)) {
                throw new ApiError(400, 'Kategori tidak dikenal');
            }
            $sql = 'SELECT id, nama_menu, kategori, harga, deskripsi, gambar, stok, habis FROM menu WHERE tersedia = 1';
            $params = [];
            if ($category !== null) {
                $sql .= ' AND kategori = ?';
                $params[] = $category;
            }
            $sql .= ' ORDER BY FIELD(kategori, "Kopi", "Non-Kopi", "Snack", "Makanan Berat", "Dessert"), id';
            $statement = $pdo->prepare($sql);
            $statement->execute($params);
            $menus = $statement->fetchAll();
            foreach ($menus as &$item) {
                $item['id'] = (int) $item['id'];
                $item['harga'] = (int) $item['harga'];
            }
            unset($item);
            respond($menus);
        }
        if ($method === 'GET' && $id !== null) {
            $statement = $pdo->prepare('SELECT id, nama_menu, kategori, harga, deskripsi, gambar, stok, habis FROM menu WHERE id = ? AND tersedia = 1');
            $statement->execute([$id]);
            $item = $statement->fetch();
            if (!$item) {
                throw new ApiError(404, 'Menu tidak ditemukan');
            }
            $item['id'] = (int) $item['id'];
            $item['harga'] = (int) $item['harga'];
            respond($item);
        }
        if (in_array($method, ['POST', 'PUT', 'DELETE'], true)) {
            $user = authenticatedUser();
            requireAdmin($user);
            if ($method === 'POST' && $id === null) {
                $payload = menuPayload($body);
                $gambar = saveMenuImage($body);
                $statement = $pdo->prepare('INSERT INTO menu (nama_menu, kategori, harga, deskripsi, gambar) VALUES (?, ?, ?, ?, ?)');
                $statement->execute([...$payload, $gambar]);
                respond(['id' => (int) $pdo->lastInsertId(), 'message' => 'Menu berhasil ditambahkan'], 201);
            }
            if ($id === null) {
                throw new ApiError(400, 'ID menu tidak valid');
            }
            if ($method === 'PUT') {
                $statement = $pdo->prepare('SELECT id, gambar FROM menu WHERE id = ? AND tersedia = 1');
                $statement->execute([$id]);
                $existing = $statement->fetch();
                if (!$existing) {
                    throw new ApiError(404, 'Menu tidak ditemukan');
                }
                $payload = menuPayload($body);
                $gambarBaru = saveMenuImage($body);
                $gambar = $gambarBaru !== null ? $gambarBaru : ($existing['gambar'] ?? null);
                $statement = $pdo->prepare('UPDATE menu SET nama_menu = ?, kategori = ?, harga = ?, deskripsi = ?, gambar = ? WHERE id = ? AND tersedia = 1');
                $statement->execute([...$payload, $gambar, $id]);
                if ($gambarBaru !== null && !empty($existing['gambar'])) {
                    deleteMenuImage($existing['gambar']);
                }
                respond(['message' => 'Menu berhasil diperbarui']);
            }
            if ($method === 'DELETE') {
                $statement = $pdo->prepare('UPDATE menu SET tersedia = 0 WHERE id = ? AND tersedia = 1');
                $statement->execute([$id]);
                if ($statement->rowCount() === 0) {
                    throw new ApiError(404, 'Menu tidak ditemukan');
                }
                respond(['message' => 'Menu berhasil dihapus']);
            }
        }
    }

    if (($segments[0] ?? '') === 'pesanan') {
        if ($method === 'POST' && count($segments) === 1) {
            $user = authenticatedUser();
            $items = $body['items'] ?? null;
            if (!is_array($items) || $items === []) {
                throw new ApiError(400, 'Keranjang kosong: tambahkan minimal satu menu');
            }
            if (count($items) > 50) {
                throw new ApiError(400, 'Terlalu banyak item dalam satu pesanan');
            }
            ensureOpsSchema($pdo);
            cekBuka($pdo);
            ensureRewardSchema($pdo);
            ensureOpsiColumn($pdo);                 // harus sebelum transaksi
            $pdo->beginTransaction();
            try {
                // kunci akun agar poin tidak bisa dipakai dua kali sekaligus
                $pdo->prepare('SELECT id FROM users WHERE id = ? FOR UPDATE')->execute([(int) $user['id']]);
                if (!empty($body['kode_promo']) && is_string($body['kode_promo'])) {
                    $pdo->prepare('SELECT id FROM promo WHERE kode = ? FOR UPDATE')->execute([strtoupper(trim($body['kode_promo']))]);
                }
                $find = $pdo->prepare('SELECT nama_menu, kategori, harga FROM menu WHERE id = ? AND tersedia = 1');
                $lines = [];
                $dipotong = [];
                $total = 0;
                foreach ($items as $item) {
                    $menuId = filter_var($item['menu_id'] ?? null, FILTER_VALIDATE_INT);
                    $quantity = filter_var($item['jumlah'] ?? null, FILTER_VALIDATE_INT);
                    if ($menuId === false || $menuId === null || $menuId <= 0) {
                        throw new ApiError(400, 'menu_id tidak valid');
                    }
                    if ($quantity === false || $quantity === null || $quantity < 1 || $quantity > 50) {
                        throw new ApiError(400, 'Jumlah tiap menu harus 1 sampai 50');
                    }
                    $find->execute([$menuId]);
                    $menu = $find->fetch();
                    if (!$menu) {
                        throw new ApiError(400, "Menu dengan id {$menuId} tidak tersedia");
                    }
                    if (ambilStok($pdo, $menuId, $quantity)) {
                        $dipotong[] = $menuId;
                    }
                    // harga selalu dihitung di server
                    [$extra, $opsi] = hitungOpsi($menu['kategori'], $menu['nama_menu'], $item['opsi'] ?? null);
                    $subtotal = ((int) $menu['harga'] + $extra) * $quantity;
                    $total += $subtotal;
                    $lines[] = [$menuId, $quantity, $subtotal, $opsi === null ? null : json_encode($opsi, JSON_UNESCAPED_UNICODE)];
                }
                $potongan = hitungDiskon($pdo, (int) $user['id'], $total, $body['kode_promo'] ?? '', !empty($body['pakai_poin']));
                $statement = $pdo->prepare('INSERT INTO pesanan (user_id, status, total_harga, diskon, poin_dipakai, promo_id) VALUES (?, "menunggu", ?, ?, ?, ?)');
                $statement->execute([(int) $user['id'], $potongan['bayar'], $potongan['diskon'], $potongan['poin'], $potongan['promo_id']]);
                $orderId = (int) $pdo->lastInsertId();
                $detail = $pdo->prepare('INSERT INTO detail_pesanan (pesanan_id, menu_id, jumlah, subtotal, opsi) VALUES (?, ?, ?, ?, ?)');
                foreach ($lines as $line) {
                    $detail->execute([$orderId, ...$line]);
                }
                foreach ($dipotong as $menuId) {
                    $pdo->prepare('UPDATE detail_pesanan SET stok_dipotong = 1 WHERE pesanan_id = ? AND menu_id = ?')->execute([$orderId, $menuId]);
                }
                $pdo->commit();
            } catch (Throwable $error) {
                $pdo->rollBack();
                throw $error;
            }
            respond(findOrder($pdo, $orderId), 201);
        }
        if ($method === 'GET' && count($segments) === 1) {
            $user = authenticatedUser();
            requireAdmin($user);
            respond(orderQuery($pdo, '', [], ' ORDER BY p.id DESC'));
        }
        if ($method === 'GET' && ($segments[1] ?? '') === 'user' && isset($segments[2])) {
            $user = authenticatedUser();
            $userId = filter_var($segments[2], FILTER_VALIDATE_INT);
            if ($userId === false) {
                throw new ApiError(400, 'ID pengguna tidak valid');
            }
            if (($user['role'] ?? '') !== 'admin' && $userId !== (int) $user['id']) {
                throw new ApiError(403, 'Anda hanya dapat melihat pesanan milik sendiri');
            }
            respond(orderQuery($pdo, 'p.user_id = ?', [$userId], ' ORDER BY p.id DESC'));
        }
        $orderId = isset($segments[1]) ? filter_var($segments[1], FILTER_VALIDATE_INT) : false;
        if ($orderId !== false && $orderId !== null && $method === 'PUT' && ($segments[2] ?? '') === 'status') {
            $user = authenticatedUser();
            requireAdmin($user);
            $status = $body['status'] ?? '';
            if (!is_string($status) || !array_key_exists($status, TRANSISI_STATUS)) {
                throw new ApiError(400, 'Status harus salah satu dari: ' . implode(', ', array_keys(TRANSISI_STATUS)));
            }
            $order = findOrder($pdo, $orderId);
            if (!$order) {
                throw new ApiError(404, 'Pesanan tidak ditemukan');
            }
            if (!in_array($status, TRANSISI_STATUS[$order['status']], true)) {
                throw new ApiError(409, "Status tidak dapat diubah dari \"{$order['status']}\" ke \"{$status}\"");
            }
            $simPayment = ($order['penyedia'] ?? null) === 'SIMULASI';
            $pendingManualQris = !$simPayment && ($order['metode'] ?? null) === 'QRIS' && ($order['status_pembayaran'] ?? null) === 'menunggu';
            $midtransPayment = ($order['metode'] ?? null) === 'Midtrans';
            if ($simPayment) {
                if ($status === 'dibatalkan' && ($order['status_pembayaran'] ?? null) === 'berhasil') {
                    throw new ApiError(409, 'Pesanan sudah dibayar. Proses pengembalian dana sebelum membatalkannya.');
                }
                if ($status === 'diproses' && ($order['status_pembayaran'] ?? null) !== 'berhasil') {
                    throw new ApiError(409, 'Pesanan belum dibayar pelanggan.');
                }
            }
            if ($midtransPayment && $status === 'dibatalkan' && $order['status_pembayaran'] === 'berhasil') {
                throw new ApiError(409, 'Pesanan sudah dibayar. Proses pengembalian dana sebelum membatalkannya.');
            }
            if ($midtransPayment && $order['status_pembayaran'] !== 'berhasil') {
                throw new ApiError(409, 'Status pesanan Midtrans menunggu konfirmasi pembayaran. Coba lagi setelah status pembayaran diperbarui.');
            }
            if ($status === 'diproses' && $pendingManualQris) {
                ensurePaymentSchema($pdo);
            }
            ensureOpsSchema($pdo);
            $pdo->beginTransaction();
            try {
                $statement = $pdo->prepare('UPDATE pesanan SET status = ? WHERE id = ?');
                $statement->execute([$status, $orderId]);
                if ($status === 'dibatalkan') {
                    kembalikanStok($pdo, $orderId);
                }
                if ($simPayment && $status === 'dibatalkan') {
                    $pdo->prepare('UPDATE pembayaran SET status = "gagal", snap_token = NULL WHERE pesanan_id = ? AND status = "menunggu"')
                        ->execute([$orderId]);
                }
                if ($status === 'diproses' && $pendingManualQris) {
                    $payment = $pdo->prepare(
                        'UPDATE pembayaran SET status = "berhasil", waktu_bayar = CURRENT_TIMESTAMP
                         WHERE pesanan_id = ? AND metode = "QRIS" AND status = "menunggu"'
                    );
                    $payment->execute([$orderId]);
                }
                $pdo->commit();
            } catch (Throwable $error) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $error;
            }
            respond(['message' => 'Status pesanan diperbarui', 'id' => $orderId, 'status' => $status]);
        }
        if ($orderId !== false && $orderId !== null && $method === 'PUT' && ($segments[2] ?? '') === 'batal') {
            $user = authenticatedUser();
            $order = findOrder($pdo, $orderId);
            if (!$order) {
                throw new ApiError(404, 'Pesanan tidak ditemukan');
            }
            if ($order['user_id'] !== (int) $user['id']) {
                throw new ApiError(403, 'Anda hanya dapat membatalkan pesanan milik sendiri');
            }
            if ($order['status'] !== 'menunggu') {
                throw new ApiError(409, 'Hanya pesanan berstatus "menunggu" yang dapat dibatalkan');
            }
            if (($order['penyedia'] ?? null) !== 'SIMULASI' && in_array($order['metode'] ?? null, ['QRIS', 'Midtrans'], true) && ($order['status_pembayaran'] ?? null) === 'menunggu') {
                throw new ApiError(409, 'Pembayaran sedang menunggu penyedia. Hubungi admin untuk membatalkan pesanan ini.');
            }
            $pdo->prepare('UPDATE pesanan SET status = "dibatalkan" WHERE id = ?')->execute([$orderId]);
            ensureOpsSchema($pdo);
            kembalikanStok($pdo, $orderId);
            if (($order['penyedia'] ?? null) === 'SIMULASI') {
                $pdo->prepare('UPDATE pembayaran SET status = "gagal", snap_token = NULL WHERE pesanan_id = ? AND status = "menunggu"')
                    ->execute([$orderId]);
            }
            respond(['message' => 'Pesanan dibatalkan', 'id' => $orderId, 'status' => 'dibatalkan']);
        }
    }

    if (($segments[0] ?? '') === 'voucher') {
        $user = authenticatedUser();
        if ($method === 'GET' && ($segments[1] ?? '') === 'pesanan' && isset($segments[2])) {
            $orderId = filter_var($segments[2], FILTER_VALIDATE_INT);
            if ($orderId === false) {
                throw new ApiError(400, 'ID pesanan tidak valid');
            }
            ensureVoucherSchema($pdo);
            $statement = $pdo->prepare(
                'SELECT p.user_id, pb.status AS status_pembayaran, v.kode, v.expires_at, v.redeemed_at,
                        (v.expires_at <= CURRENT_TIMESTAMP) AS expired
                 FROM pesanan p JOIN pembayaran pb ON pb.pesanan_id = p.id
                 LEFT JOIN voucher_pesanan v ON v.pesanan_id = p.id
                 WHERE p.id = ?'
            );
            $statement->execute([$orderId]);
            $voucher = $statement->fetch();
            if (!$voucher) {
                throw new ApiError(404, 'Pembayaran pesanan tidak ditemukan');
            }
            if (($user['role'] ?? '') !== 'admin' && (int) $voucher['user_id'] !== (int) $user['id']) {
                throw new ApiError(403, 'Anda hanya dapat melihat voucher milik sendiri');
            }
            if ($voucher['status_pembayaran'] !== 'berhasil' || $voucher['kode'] === null) {
                throw new ApiError(409, 'Voucher akan tersedia setelah pembayaran terverifikasi');
            }
            respond([
                'kode' => $voucher['kode'],
                'expires_at' => $voucher['expires_at'],
                'redeemed_at' => $voucher['redeemed_at'],
                'expired' => (bool) $voucher['expired'],
            ]);
        }

        if ($method === 'POST' && ($segments[1] ?? '') === 'redeem') {
            requireAdmin($user);
            $code = $body['kode'] ?? '';
            if (!is_string($code) || !preg_match('/^[a-f0-9]{64}$/i', $code)) {
                throw new ApiError(400, 'Kode QR voucher tidak valid');
            }
            ensureVoucherSchema($pdo);
            $pdo->beginTransaction();
            try {
                $statement = $pdo->prepare(
                    'SELECT v.id, v.pesanan_id, v.expires_at, v.redeemed_at, pb.status AS status_pembayaran,
                            p.status AS status_pesanan, (v.expires_at <= CURRENT_TIMESTAMP) AS expired
                     FROM voucher_pesanan v
                     JOIN pembayaran pb ON pb.pesanan_id = v.pesanan_id
                     JOIN pesanan p ON p.id = v.pesanan_id
                     WHERE v.kode = ? FOR UPDATE'
                );
                $statement->execute([strtolower($code)]);
                $voucher = $statement->fetch();
                if (!$voucher) {
                    throw new ApiError(404, 'Voucher tidak ditemukan');
                }
                if ($voucher['status_pembayaran'] !== 'berhasil') {
                    throw new ApiError(409, 'Pembayaran untuk voucher ini belum terverifikasi');
                }
                if ($voucher['redeemed_at'] !== null) {
                    throw new ApiError(409, 'Voucher ini sudah pernah digunakan');
                }
                if ((bool) $voucher['expired']) {
                    throw new ApiError(409, 'Masa berlaku voucher sudah habis');
                }
                if (!in_array($voucher['status_pesanan'], ['diproses', 'selesai'], true)) {
                    throw new ApiError(409, 'Status pesanan tidak mengizinkan voucher digunakan');
                }
                $updateVoucher = $pdo->prepare(
                    'UPDATE voucher_pesanan SET redeemed_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND redeemed_at IS NULL AND expires_at > CURRENT_TIMESTAMP'
                );
                $updateVoucher->execute([$voucher['id']]);
                if ($updateVoucher->rowCount() !== 1) {
                    throw new ApiError(409, 'Voucher sudah digunakan atau kedaluwarsa');
                }
                $pdo->prepare('UPDATE pesanan SET status = "selesai" WHERE id = ? AND status = "diproses"')
                    ->execute([$voucher['pesanan_id']]);
                $pdo->commit();
            } catch (Throwable $error) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $error;
            }
            respond([
                'message' => 'Voucher valid dan berhasil digunakan',
                'pesanan_id' => (int) $voucher['pesanan_id'],
                'status_pesanan' => 'selesai',
            ]);
        }
    }

    if (($segments[0] ?? '') === 'pembayaran' && $method === 'POST' && count($segments) === 1) {
        $user = authenticatedUser();
        $orderId = $body['pesanan_id'] ?? null;
        $methodName = $body['metode'] ?? null;
        if (!is_int($orderId)) {
            throw new ApiError(400, 'pesanan_id wajib diisi');
        }
        if (!is_string($methodName) || !in_array($methodName, METODE_PEMBAYARAN, true)) {
            throw new ApiError(400, 'Metode pembayaran harus salah satu dari: ' . implode(', ', METODE_PEMBAYARAN));
        }
        $order = findOrder($pdo, $orderId);
        if (!$order) {
            throw new ApiError(404, 'Pesanan tidak ditemukan');
        }
        if ($order['user_id'] !== (int) $user['id']) {
            throw new ApiError(403, 'Anda hanya dapat membayar pesanan milik sendiri');
        }
        if ($order['status'] !== 'menunggu') {
            throw new ApiError(409, 'Pesanan ini tidak dapat dibayar (status: ' . $order['status'] . ')');
        }
        if ($order['total_harga'] <= 0) {
            throw new ApiError(400, 'Jumlah pembayaran tidak valid');
        }
        ensurePaymentSchema($pdo);
        if (simulationMode()) {
            createSimulatedPayment($pdo, $order);
        }
        $config = midtransConfig();
        $existing = $pdo->prepare('SELECT status, referensi, snap_token FROM pembayaran WHERE pesanan_id = ?');
        $existing->execute([$orderId]);
        $existingPayment = $existing->fetch();
        if ($existingPayment && $existingPayment['status'] === 'menunggu') {
            if (!empty($existingPayment['snap_token'])) {
                respond([
                    'status' => 'menunggu',
                    'token' => $existingPayment['snap_token'],
                    'pesanan_id' => $orderId,
                ], 202);
            }
            throw new ApiError(409, 'Sesi pembayaran sedang dibuat. Silakan coba beberapa saat lagi.');
        }

        $customerStatement = $pdo->prepare('SELECT nama, email FROM users WHERE id = ?');
        $customerStatement->execute([(int) $user['id']]);
        $customer = $customerStatement->fetch();
        if (!$customer) {
            throw new ApiError(404, 'Data pelanggan tidak ditemukan');
        }
        $gatewayOrderId = 'SC-' . $orderId . '-' . strtoupper(bin2hex(random_bytes(5)));
        $savePayment = $pdo->prepare(
            'INSERT INTO pembayaran (pesanan_id, metode, jumlah_bayar, status, referensi, snap_token, waktu_bayar)
             VALUES (?, "Midtrans", ?, "menunggu", ?, NULL, NULL)
             ON DUPLICATE KEY UPDATE metode = VALUES(metode), jumlah_bayar = VALUES(jumlah_bayar),
               status = "menunggu", referensi = VALUES(referensi), snap_token = NULL, waktu_bayar = NULL'
        );
        $savePayment->execute([$orderId, $order['total_harga'], $gatewayOrderId]);
        try {
            $snap = createMidtransSnapTransaction(
                $order,
                $customer,
                $gatewayOrderId,
                $config['server_key'],
                $config['production']
            );
        } catch (Throwable $error) {
            $pdo->prepare('UPDATE pembayaran SET status = "gagal", snap_token = NULL WHERE pesanan_id = ? AND referensi = ?')
                ->execute([$orderId, $gatewayOrderId]);
            throw $error;
        }
        $saveToken = $pdo->prepare(
            'UPDATE pembayaran SET snap_token = ? WHERE pesanan_id = ? AND referensi = ? AND status = "menunggu"'
        );
        $saveToken->execute([$snap['token'], $orderId, $gatewayOrderId]);
        respond([
            'status' => 'menunggu',
            'token' => $snap['token'],
            'pesanan_id' => $orderId,
            'pesanan_status' => 'menunggu',
        ], 202);
    }

    throw new ApiError(404, 'Endpoint tidak ditemukan');
}

try {
    dispatch();
} catch (ApiError $error) {
    respond(['message' => $error->getMessage()], $error->status);
} catch (Throwable $error) {
    error_log((string) $error);
    respond(['message' => 'Terjadi kesalahan pada server'], 500);
}