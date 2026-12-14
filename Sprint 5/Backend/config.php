<?php
declare(strict_types=1);

function loadEnvironment(): void
{
    $file = __DIR__ . '/.env';
    if (!is_file($file)) {
        return;
    }

    foreach (file($file, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#') || !str_contains($line, '=')) {
            continue;
        }

        [$key, $value] = explode('=', $line, 2);
        $key = trim($key);
        $value = trim(trim($value), "\"'");
        if ($key !== '') {
            $_ENV[$key] = $value;
            $_SERVER[$key] = $value;
            @putenv($key . '=' . $value);
        }
    }
}

function setting(string $key, string $default): string
{
    if (isset($_ENV[$key]) && $_ENV[$key] !== '') {
        return (string) $_ENV[$key];
    }
    if (isset($_SERVER[$key]) && $_SERVER[$key] !== '') {
        return (string) $_SERVER[$key];
    }
    $value = getenv($key);
    return ($value === false || $value === '') ? $default : $value;
}

loadEnvironment();

function database(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $host = setting('DB_HOST', 'sql202.infinityfree.com');
    $port = setting('DB_PORT', '3306');
    $name = setting('DB_NAME', 'if0_43393400_solace');
    $dsn = "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4";
    $pdo = new PDO($dsn, setting('DB_USER', 'if0_43393400'), setting('DB_PASSWORD', 'W7f3MMxncLVKS'), [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);

    return $pdo;
}