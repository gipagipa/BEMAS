import { Pool, RowDataPacket } from 'mysql2/promise';
import { DEFAULT_USERS, INITIAL_PLACES } from './initialSeedData';
import { hashPassword } from '../utils/security';

const DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('user', 'mitra', 'admin') NOT NULL DEFAULT 'user',
    avatar VARCHAR(512) NULL,
    token_version INT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    INDEX idx_users_role (role)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS login_attempts (
    email VARCHAR(254) PRIMARY KEY,
    attempt_count INT NOT NULL DEFAULT 0,
    last_attempt_at BIGINT NOT NULL,
    locked_until BIGINT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS culinary_places (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    category ENUM('Warung Makan', 'Cafe', 'Restoran', 'Street Food', 'Bakso & Mie') NOT NULL,
    address VARCHAR(255) NOT NULL,
    lat DECIMAL(10, 7) NOT NULL,
    lng DECIMAL(10, 7) NOT NULL,
    operating_hours VARCHAR(100) NOT NULL,
    phone VARCHAR(40) NULL,
    rating DECIMAL(3, 2) NOT NULL DEFAULT 4.50,
    reviews_count INT NOT NULL DEFAULT 0,
    image_url VARCHAR(512) NOT NULL,
    featured_menu VARCHAR(255) NOT NULL,
    price_range ENUM('Murah', 'Sedang', 'Mahal') NOT NULL DEFAULT 'Murah',
    is_verified BOOLEAN NOT NULL DEFAULT TRUE,
    deleted_at VARCHAR(40) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_places_active (deleted_at, category, price_range),
    INDEX idx_places_coords (lat, lng)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS culinary_menus (
    id VARCHAR(64) PRIMARY KEY,
    place_id VARCHAR(64) NOT NULL,
    name VARCHAR(160) NOT NULL,
    price INT NOT NULL DEFAULT 0,
    description VARCHAR(255) NULL,
    is_popular BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0,
    CONSTRAINT fk_menus_place FOREIGN KEY (place_id)
      REFERENCES culinary_places(id) ON DELETE CASCADE,
    INDEX idx_menus_place (place_id, sort_order)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS favorite_recipes (
    id VARCHAR(80) PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL,
    recipe_id VARCHAR(120) NOT NULL,
    recipe_json JSON NOT NULL,
    saved_at BIGINT NOT NULL,
    UNIQUE KEY uq_user_recipe (user_id, recipe_id),
    CONSTRAINT fk_fav_recipe_user FOREIGN KEY (user_id)
      REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS favorite_places (
    id VARCHAR(80) PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL,
    place_id VARCHAR(64) NOT NULL,
    saved_at BIGINT NOT NULL,
    UNIQUE KEY uq_user_place (user_id, place_id),
    CONSTRAINT fk_fav_place_user FOREIGN KEY (user_id)
      REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_fav_place_target FOREIGN KEY (place_id)
      REFERENCES culinary_places(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS issue_reports (
    id VARCHAR(80) PRIMARY KEY,
    user_id VARCHAR(64) NULL,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL,
    category ENUM(
      'Bug / Error Aplikasi',
      'Data Kuliner Tidak Akurat',
      'Kendala Resep AI',
      'Kendala Peta / GPS',
      'Saran & Lainnya'
    ) NOT NULL,
    subject VARCHAR(160) NOT NULL,
    description TEXT NOT NULL,
    status ENUM('Baru', 'Diproses', 'Selesai') NOT NULL DEFAULT 'Baru',
    admin_reply TEXT NULL,
    replied_by VARCHAR(64) NULL,
    replied_at VARCHAR(40) NULL,
    email_sent_at VARCHAR(40) NULL,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    INDEX idx_reports_status (status, created_at),
    INDEX idx_reports_email (email)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS ai_recipe_cache (
    cache_key VARCHAR(160) PRIMARY KEY,
    ingredients_key VARCHAR(512) NOT NULL,
    recipes_json JSON NOT NULL,
    model_used VARCHAR(80) NOT NULL,
    expires_at BIGINT NULL,
    created_at VARCHAR(40) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id VARCHAR(64) PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at BIGINT NOT NULL,
    used_at BIGINT NULL,
    created_at VARCHAR(40) NOT NULL,
    INDEX idx_reset_user_exp (user_id, expires_at),
    CONSTRAINT fk_reset_user FOREIGN KEY (user_id)
      REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS user_pro_states (
    user_id VARCHAR(64) PRIMARY KEY,
    plan_tier VARCHAR(20) NOT NULL DEFAULT 'free',
    subscription_status VARCHAR(24) NOT NULL DEFAULT 'free',
    state_json JSON NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    CONSTRAINT fk_pro_state_user FOREIGN KEY (user_id)
      REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS payment_transactions (
    id VARCHAR(80) PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(120) NOT NULL,
    user_email VARCHAR(254) NOT NULL,
    package_id VARCHAR(32) NOT NULL,
    amount_idr INT NOT NULL,
    method VARCHAR(32) NOT NULL,
    status VARCHAR(24) NOT NULL,
    qris_code TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    paid_at VARCHAR(40) NULL,
    INDEX idx_tx_user (user_id, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];

const SQL_IDENTIFIER_REGEX = /^[a-zA-Z0-9_]+$/;

export async function ensureColumnExists(
  pool: Pool,
  tableName: string,
  columnName: string,
  columnDef: string
): Promise<void> {
  if (!SQL_IDENTIFIER_REGEX.test(tableName) || !SQL_IDENTIFIER_REGEX.test(columnName)) {
    throw new Error(`Invalid SQL identifier: ${tableName}.${columnName}`);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [tableName, columnName]
  );
  const exists = Number(rows[0]?.cnt ?? 0) > 0;
  if (!exists) {
    await pool.query(`ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${columnDef}`);
  }
}

export async function runMigrations(pool: Pool): Promise<void> {
  for (const ddl of DDL_STATEMENTS) {
    await pool.query(ddl);
  }
  await ensureColumnExists(pool, 'users', 'token_version', 'INT NOT NULL DEFAULT 0 AFTER created_at');
  await ensureColumnExists(pool, 'issue_reports', 'email_sent_at', 'VARCHAR(40) NULL AFTER replied_at');
  await ensureColumnExists(pool, 'ai_recipe_cache', 'expires_at', 'BIGINT NULL AFTER model_used');
  const [qrisColRows] = await pool.query<RowDataPacket[]>(
    `SELECT DATA_TYPE AS dataType
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payment_transactions' AND COLUMN_NAME = 'qris_code'
     LIMIT 1`
  );
  if (qrisColRows.length > 0 && String(qrisColRows[0]?.dataType || '').toLowerCase() !== 'text') {
    await pool.query('ALTER TABLE `payment_transactions` MODIFY COLUMN `qris_code` TEXT NOT NULL');
  }
}

export async function seedInitialData(pool: Pool, defaultPassword: string): Promise<void> {
  for (const user of DEFAULT_USERS) {
    const [existing] = await pool.query<RowDataPacket[]>(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      [user.email.toLowerCase()]
    );
    if (existing.length === 0) {
      const passwordHash = await hashPassword(defaultPassword);
      await pool.query(
        `INSERT INTO users (id, name, email, password_hash, role, avatar, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), email = VALUES(email), role = VALUES(role)`,
        [
          user.id,
          user.name,
          user.email.toLowerCase(),
          passwordHash,
          user.role,
          user.avatar ?? null,
          user.createdAt
        ]
      );
    }
  }

  const [placeCountRows] = await pool.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS total FROM culinary_places'
  );
  const totalPlaces = Number(placeCountRows[0]?.total ?? 0);

  if (totalPlaces === 0) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const place of INITIAL_PLACES) {
        await conn.query(
          `INSERT IGNORE INTO culinary_places
           (id, name, category, address, lat, lng, operating_hours, phone, rating, reviews_count, image_url, featured_menu, price_range, is_verified, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          [
            place.id,
            place.name,
            place.category,
            place.address,
            place.lat,
            place.lng,
            place.operatingHours,
            place.phone ?? null,
            place.rating,
            place.reviewsCount,
            place.imageUrl,
            place.featuredMenu,
            place.priceRange,
            place.isVerified ?? true
          ]
        );
        for (let idx = 0; idx < place.menuList.length; idx++) {
          const menu = place.menuList[idx];
          await conn.query(
            `INSERT IGNORE INTO culinary_menus (id, place_id, name, price, description, is_popular, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              menu.id,
              place.id,
              menu.name,
              menu.price,
              menu.description ?? null,
              Boolean(menu.isPopular),
              idx
            ]
          );
        }
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
}
