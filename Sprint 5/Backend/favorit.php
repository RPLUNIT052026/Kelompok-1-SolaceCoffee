<?php
declare(strict_types=1);

/* favorit.php - simpan menu favorit per akun. Letakkan di sebelah api.php.
 *   GET    /api/favorit            daftar id menu favorit
 *   PUT    /api/favorit/{menuId}   tambah
 *   DELETE /api/favorit/{menuId}   hapus
 */
function handleFavorit(PDO $pdo, array $segments, string $method): never
{
    $userId = (int) authenticatedUser()['id'];
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS favorit (
            user_id INT NOT NULL,
            menu_id INT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, menu_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (menu_id) REFERENCES menu(id) ON DELETE CASCADE
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
    );

    if ($method === 'GET' && count($segments) === 1) {
        $statement = $pdo->prepare('SELECT menu_id FROM favorit WHERE user_id = ? ORDER BY created_at DESC');
        $statement->execute([$userId]);
        respond(array_map('intval', $statement->fetchAll(PDO::FETCH_COLUMN)));
    }

    $menuId = filter_var($segments[1] ?? null, FILTER_VALIDATE_INT);
    if ($menuId === false || $menuId <= 0) {
        throw new ApiError(400, 'ID menu tidak valid');
    }
    if ($method === 'PUT') {
        $pdo->prepare('INSERT IGNORE INTO favorit (user_id, menu_id) SELECT ?, id FROM menu WHERE id = ? AND tersedia = 1')
            ->execute([$userId, $menuId]);
        respond(['message' => 'Ditambahkan ke favorit']);
    }
    if ($method === 'DELETE') {
        $pdo->prepare('DELETE FROM favorit WHERE user_id = ? AND menu_id = ?')->execute([$userId, $menuId]);
        respond(['message' => 'Dihapus dari favorit']);
    }
    throw new ApiError(404, 'Endpoint tidak ditemukan');
}
