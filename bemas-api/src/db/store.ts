import { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import {
  AiCacheEntry,
  CulinaryPlace,
  IssueReport,
  IssueReportCategory,
  IssueReportStatus,
  LoginAttemptRecord,
  MenuItem,
  PasswordResetTokenRecord,
  PaymentTransaction,
  Recipe,
  StoredUser,
  User,
  UserProState
} from '../types';
import { DEFAULT_USERS, INITIAL_PLACES } from './initialSeedData';
import {
  createInitialProStateForUser,
  getTierLimits,
  getTodayIsoDate,
  reconcileProStateOnLoad
} from '../services/proKitchenService';
import { hashPassword } from '../utils/security';

export interface CreatePlaceInput {
  id: string;
  name: string;
  category: CulinaryPlace['category'];
  address: string;
  lat: number;
  lng: number;
  operatingHours: string;
  phone?: string;
  featuredMenu: string;
  priceRange: CulinaryPlace['priceRange'];
  imageUrl: string;
  isVerified: boolean;
  menuList: MenuItem[];
}

export type UpdatePlaceInput = Partial<Omit<CreatePlaceInput, 'id'>>;

export interface CreateReportInput {
  id: string;
  userId: string | null;
  name: string;
  email: string;
  category: IssueReportCategory;
  subject: string;
  description: string;
  createdAt: string;
}

export interface BemasDataStore {
  ping(): Promise<boolean>;

  // Auth & Users
  findUserByEmail(email: string): Promise<StoredUser | null>;
  findUserById(id: string): Promise<User | null>;
  countUsers(): Promise<number>;
  createUser(user: StoredUser): Promise<User>;
  updateUserProfile(id: string, name: string): Promise<User | null>;
  updateUserPassword(id: string, passwordHash: string): Promise<boolean>;
  getLoginAttempt(email: string): Promise<LoginAttemptRecord | null>;
  upsertLoginAttempt(record: LoginAttemptRecord): Promise<void>;
  recordFailedLoginAttempt(
    email: string,
    nowMs: number,
    maxAttempts: number,
    lockoutDurationMs: number
  ): Promise<LoginAttemptRecord>;
  clearLoginAttempt(email: string): Promise<void>;

  // Password Reset (UC-02 Langkah 2a)
  createPasswordResetToken(record: PasswordResetTokenRecord): Promise<void>;
  consumePasswordResetToken(tokenHash: string, nowMs: number): Promise<string | null>;

  // Places & Menus
  listPlaces(options?: { includeDeleted?: boolean }): Promise<CulinaryPlace[]>;
  getPlaceById(id: string, includeDeleted?: boolean): Promise<CulinaryPlace | null>;
  createPlace(input: CreatePlaceInput): Promise<CulinaryPlace>;
  updatePlace(id: string, input: UpdatePlaceInput): Promise<CulinaryPlace | null>;
  softDeletePlace(id: string): Promise<boolean>;
  restorePlace(id: string): Promise<CulinaryPlace | null>;

  // Favorites
  listFavoriteRecipes(userId: string): Promise<Recipe[]>;
  toggleFavoriteRecipe(userId: string, recipe: Recipe): Promise<{ favorited: boolean; recipe: Recipe }>;
  removeFavoriteRecipe(userId: string, recipeId: string): Promise<boolean>;

  listFavoritePlaces(userId: string): Promise<CulinaryPlace[]>;
  toggleFavoritePlace(userId: string, placeId: string): Promise<{ favorited: boolean; place: CulinaryPlace } | null>;
  removeFavoritePlace(userId: string, placeId: string): Promise<boolean>;

  // Reports (FR-07 & FR-11)
  createReport(input: CreateReportInput): Promise<IssueReport>;
  listReports(filter?: { userId?: string; email?: string; status?: IssueReportStatus }): Promise<IssueReport[]>;
  replyReport(
    id: string,
    payload: { status: IssueReportStatus; adminReply: string; repliedBy: string; repliedAt: string }
  ): Promise<IssueReport | null>;
  markReportEmailSent(reportId: string, sentAt: string): Promise<void>;

  // AI Cache
  getAiCache(cacheKey: string): Promise<AiCacheEntry | null>;
  setAiCache(entry: AiCacheEntry): Promise<void>;

  // BEMAS Pro State & Sandbox Transactions (F1-F14)
  getProState(userId: string): Promise<UserProState | null>;
  saveProState(state: UserProState): Promise<UserProState>;
  reserveAiQuotaSlot(
    userId: string,
    nowMs?: number
  ): Promise<{ allowed: boolean; dailyAiUsed: number; dailyAiLimit: number }>;
  releaseAiQuotaSlot(userId: string, nowMs?: number): Promise<void>;
  listAllProStates(): Promise<UserProState[]>;
  listUsers(): Promise<User[]>;
  createPaymentTransaction(tx: PaymentTransaction): Promise<PaymentTransaction>;
  getPaymentTransactionById(id: string): Promise<PaymentTransaction | null>;
  updatePaymentTransactionStatus(
    id: string,
    status: PaymentTransaction['status'],
    paidAt: string | null
  ): Promise<PaymentTransaction | null>;
  listPaymentTransactions(userId?: string): Promise<PaymentTransaction[]>;
}

interface PlaceRow extends RowDataPacket {
  id: string;
  name: string;
  category: CulinaryPlace['category'];
  address: string;
  lat: string | number;
  lng: string | number;
  operating_hours: string;
  phone: string | null;
  rating: string | number;
  reviews_count: number;
  image_url: string;
  featured_menu: string;
  price_range: CulinaryPlace['priceRange'];
  is_verified: number | boolean;
  deleted_at: string | null;
}

interface MenuRow extends RowDataPacket {
  id: string;
  place_id: string;
  name: string;
  price: number;
  description: string | null;
  is_popular: number | boolean;
}

function mapPlaceRows(placeRows: PlaceRow[], menuRows: MenuRow[]): CulinaryPlace[] {
  const menusByPlace = new Map<string, MenuItem[]>();
  for (const row of menuRows) {
    const list = menusByPlace.get(row.place_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      price: Number(row.price),
      ...(row.description ? { description: row.description } : {}),
      ...(row.is_popular ? { isPopular: Boolean(row.is_popular) } : {})
    });
    menusByPlace.set(row.place_id, list);
  }

  return placeRows.map(row => ({
    id: row.id,
    name: row.name,
    category: row.category,
    address: row.address,
    lat: Number(row.lat),
    lng: Number(row.lng),
    operatingHours: row.operating_hours,
    ...(row.phone ? { phone: row.phone } : {}),
    rating: Number(row.rating),
    reviewsCount: Number(row.reviews_count),
    imageUrl: row.image_url,
    featuredMenu: row.featured_menu,
    priceRange: row.price_range,
    isVerified: Boolean(row.is_verified),
    deletedAt: row.deleted_at,
    menuList: menusByPlace.get(row.id) ?? []
  }));
}

function parseJsonColumn<T>(raw: unknown): T {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as T;
  }
  return raw as T;
}

export class MySqlDataStore implements BemasDataStore {
  constructor(private readonly pool: Pool) {}

  async ping(): Promise<boolean> {
    await this.pool.query('SELECT 1');
    return true;
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, name, email, password_hash, role, avatar, token_version, created_at FROM users WHERE email = ? LIMIT 1',
      [email.toLowerCase()]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      passwordHash: r.password_hash,
      role: r.role,
      ...(r.avatar ? { avatar: r.avatar } : {}),
      tokenVersion: Number(r.token_version ?? 0),
      createdAt: r.created_at
    };
  }

  async findUserById(id: string): Promise<User | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, name, email, role, avatar, token_version, created_at FROM users WHERE id = ? LIMIT 1',
      [id]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      ...(r.avatar ? { avatar: r.avatar } : {}),
      tokenVersion: Number(r.token_version ?? 0),
      createdAt: r.created_at
    };
  }

  async countUsers(): Promise<number> {
    const [rows] = await this.pool.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM users');
    return Number(rows[0]?.total ?? 0);
  }

  async createUser(user: StoredUser): Promise<User> {
    const tokenVersion = user.tokenVersion ?? 0;
    await this.pool.query(
      `INSERT INTO users (id, name, email, password_hash, role, avatar, token_version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.id,
        user.name,
        user.email.toLowerCase(),
        user.passwordHash,
        user.role,
        user.avatar ?? null,
        tokenVersion,
        user.createdAt
      ]
    );
    const { passwordHash: _ignored, ...publicUser } = user;
    return { ...publicUser, tokenVersion };
  }

  async updateUserProfile(id: string, name: string): Promise<User | null> {
    const [res] = await this.pool.query('UPDATE users SET name = ? WHERE id = ?', [name, id]);
    if (Number((res as { affectedRows: number }).affectedRows) === 0) {
      return null;
    }
    return this.findUserById(id);
  }

  async updateUserPassword(id: string, passwordHash: string): Promise<boolean> {
    const [res] = await this.pool.query(
      'UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?',
      [passwordHash, id]
    );
    return Number((res as { affectedRows: number }).affectedRows) > 0;
  }

  async getLoginAttempt(email: string): Promise<LoginAttemptRecord | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT email, attempt_count, last_attempt_at, locked_until FROM login_attempts WHERE email = ? LIMIT 1',
      [email.toLowerCase()]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      email: r.email,
      attemptCount: Number(r.attempt_count),
      lastAttemptAt: Number(r.last_attempt_at),
      lockedUntil: r.locked_until !== null ? Number(r.locked_until) : null
    };
  }

  async upsertLoginAttempt(record: LoginAttemptRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO login_attempts (email, attempt_count, last_attempt_at, locked_until)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         attempt_count = VALUES(attempt_count),
         last_attempt_at = VALUES(last_attempt_at),
         locked_until = VALUES(locked_until)`,
      [record.email.toLowerCase(), record.attemptCount, record.lastAttemptAt, record.lockedUntil]
    );
  }

  async recordFailedLoginAttempt(
    email: string,
    nowMs: number,
    maxAttempts: number,
    lockoutDurationMs: number
  ): Promise<LoginAttemptRecord> {
    const cleanEmail = email.toLowerCase();
    const initialLockedUntil = maxAttempts <= 1 ? nowMs + lockoutDurationMs : null;
    const nextLockedUntil = nowMs + lockoutDurationMs;
    await this.pool.query(
      `INSERT INTO login_attempts (email, attempt_count, last_attempt_at, locked_until)
       VALUES (?, 1, ?, ?)
       ON DUPLICATE KEY UPDATE
         attempt_count = IF(locked_until IS NOT NULL AND locked_until <= ?, 1, attempt_count + 1),
         locked_until = IF(
           attempt_count >= ?,
           ?,
           IF(locked_until IS NOT NULL AND locked_until <= ?, NULL, locked_until)
         ),
         last_attempt_at = VALUES(last_attempt_at)`,
      [cleanEmail, nowMs, initialLockedUntil, nowMs, maxAttempts, nextLockedUntil, nowMs]
    );
    const updated = await this.getLoginAttempt(cleanEmail);
    return (
      updated ?? {
        email: cleanEmail,
        attemptCount: 1,
        lastAttemptAt: nowMs,
        lockedUntil: initialLockedUntil
      }
    );
  }

  async clearLoginAttempt(email: string): Promise<void> {
    await this.pool.query('DELETE FROM login_attempts WHERE email = ?', [email.toLowerCase()]);
  }

  async createPasswordResetToken(record: PasswordResetTokenRecord): Promise<void> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        'UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
        [Date.now(), record.userId]
      );
      await conn.query(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          record.userId,
          record.tokenHash,
          record.expiresAt,
          record.usedAt,
          record.createdAt
        ]
      );
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async consumePasswordResetToken(tokenHash: string, nowMs: number): Promise<string | null> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id, user_id, expires_at, used_at
         FROM password_reset_tokens
         WHERE token_hash = ?
         LIMIT 1
         FOR UPDATE`,
        [tokenHash]
      );
      if (rows.length === 0) {
        await conn.rollback();
        return null;
      }
      const row = rows[0];
      if (row.used_at !== null || Number(row.expires_at) <= nowMs) {
        await conn.rollback();
        return null;
      }
      const [upd] = await conn.query(
        'UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL',
        [nowMs, row.id]
      );
      if (Number((upd as { affectedRows: number }).affectedRows) === 0) {
        await conn.rollback();
        return null;
      }
      await conn.commit();
      return String(row.user_id);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async listPlaces(options?: { includeDeleted?: boolean }): Promise<CulinaryPlace[]> {
    const includeDeleted = Boolean(options?.includeDeleted);
    const whereClause = includeDeleted ? '' : 'WHERE deleted_at IS NULL';
    const [placeRows] = await this.pool.query<PlaceRow[]>(
      `SELECT id, name, category, address, lat, lng, operating_hours, phone, rating, reviews_count, image_url, featured_menu, price_range, is_verified, deleted_at
       FROM culinary_places ${whereClause}
       ORDER BY created_at DESC, name ASC`
    );
    if (placeRows.length === 0) return [];
    const placeIds = placeRows.map(p => p.id);
    const placeholders = placeIds.map(() => '?').join(',');
    const [menuRows] = await this.pool.query<MenuRow[]>(
      `SELECT id, place_id, name, price, description, is_popular
       FROM culinary_menus
       WHERE place_id IN (${placeholders})
       ORDER BY sort_order ASC`,
      placeIds
    );
    return mapPlaceRows(placeRows, menuRows);
  }

  async getPlaceById(id: string, includeDeleted = false): Promise<CulinaryPlace | null> {
    const whereClause = includeDeleted ? 'WHERE id = ?' : 'WHERE id = ? AND deleted_at IS NULL';
    const [placeRows] = await this.pool.query<PlaceRow[]>(
      `SELECT id, name, category, address, lat, lng, operating_hours, phone, rating, reviews_count, image_url, featured_menu, price_range, is_verified, deleted_at
       FROM culinary_places ${whereClause} LIMIT 1`,
      [id]
    );
    if (placeRows.length === 0) return null;
    const [menuRows] = await this.pool.query<MenuRow[]>(
      `SELECT id, place_id, name, price, description, is_popular
       FROM culinary_menus WHERE place_id = ? ORDER BY sort_order ASC`,
      [id]
    );
    return mapPlaceRows(placeRows, menuRows)[0] ?? null;
  }

  private async insertMenus(conn: PoolConnection, placeId: string, menuList: MenuItem[]): Promise<void> {
    for (let idx = 0; idx < menuList.length; idx++) {
      const m = menuList[idx];
      await conn.query(
        `INSERT INTO culinary_menus (id, place_id, name, price, description, is_popular, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [m.id, placeId, m.name, m.price, m.description ?? null, Boolean(m.isPopular), idx]
      );
    }
  }

  async createPlace(input: CreatePlaceInput): Promise<CulinaryPlace> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        `INSERT INTO culinary_places
         (id, name, category, address, lat, lng, operating_hours, phone, rating, reviews_count, image_url, featured_menu, price_range, is_verified, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 4.50, 0, ?, ?, ?, ?, NULL)`,
        [
          input.id,
          input.name,
          input.category,
          input.address,
          input.lat,
          input.lng,
          input.operatingHours,
          input.phone ?? null,
          input.imageUrl,
          input.featuredMenu,
          input.priceRange,
          input.isVerified
        ]
      );
      await this.insertMenus(conn, input.id, input.menuList);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    const created = await this.getPlaceById(input.id, true);
    if (!created) throw new Error('Gagal membaca kembali data tempat kuliner yang dibuat');
    return created;
  }

  async updatePlace(id: string, input: UpdatePlaceInput): Promise<CulinaryPlace | null> {
    const existing = await this.getPlaceById(id, true);
    if (!existing || existing.deletedAt) return null;

    const merged: CulinaryPlace = {
      ...existing,
      ...input,
      menuList: input.menuList ?? existing.menuList
    };

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        `UPDATE culinary_places
         SET name = ?, category = ?, address = ?, lat = ?, lng = ?, operating_hours = ?, phone = ?, image_url = ?, featured_menu = ?, price_range = ?, is_verified = ?
         WHERE id = ?`,
        [
          merged.name,
          merged.category,
          merged.address,
          merged.lat,
          merged.lng,
          merged.operatingHours,
          merged.phone ?? null,
          merged.imageUrl,
          merged.featuredMenu,
          merged.priceRange,
          merged.isVerified ?? true,
          id
        ]
      );
      if (input.menuList) {
        const ownedIds = new Set(existing.menuList.map(m => m.id));
        const usedIds = new Set<string>();
        const safeMenus: MenuItem[] = input.menuList.map((m, idx) => {
          let nextId = m.id;
          if (!nextId || !ownedIds.has(nextId) || usedIds.has(nextId)) {
            nextId = `${id}-m-${Date.now().toString(36)}-${idx}`.slice(0, 64);
          }
          usedIds.add(nextId);
          return { ...m, id: nextId };
        });
        await conn.query('DELETE FROM culinary_menus WHERE place_id = ?', [id]);
        await this.insertMenus(conn, id, safeMenus);
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    return this.getPlaceById(id, true);
  }

  async softDeletePlace(id: string): Promise<boolean> {
    const [result] = await this.pool.query<RowDataPacket[] & { affectedRows: number }>(
      'UPDATE culinary_places SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL',
      [new Date().toISOString(), id]
    );
    return Number((result as unknown as { affectedRows: number }).affectedRows) > 0;
  }

  async restorePlace(id: string): Promise<CulinaryPlace | null> {
    const [result] = await this.pool.query<RowDataPacket[] & { affectedRows: number }>(
      'UPDATE culinary_places SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL',
      [id]
    );
    const affected = Number((result as unknown as { affectedRows: number }).affectedRows);
    if (affected === 0) return null;
    return this.getPlaceById(id, false);
  }

  async listFavoriteRecipes(userId: string): Promise<Recipe[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT recipe_json FROM favorite_recipes WHERE user_id = ? ORDER BY saved_at DESC',
      [userId]
    );
    return rows.map(r => parseJsonColumn<Recipe>(r.recipe_json));
  }

  async toggleFavoriteRecipe(
    userId: string,
    recipe: Recipe
  ): Promise<{ favorited: boolean; recipe: Recipe }> {
    const [existing] = await this.pool.query<RowDataPacket[]>(
      'SELECT id FROM favorite_recipes WHERE user_id = ? AND recipe_id = ? LIMIT 1',
      [userId, recipe.id]
    );
    if (existing.length > 0) {
      await this.pool.query('DELETE FROM favorite_recipes WHERE user_id = ? AND recipe_id = ?', [
        userId,
        recipe.id
      ]);
      return { favorited: false, recipe };
    }
    try {
      await this.pool.query(
        `INSERT INTO favorite_recipes (id, user_id, recipe_id, recipe_json, saved_at)
         VALUES (?, ?, ?, ?, ?)`,
        [
          `fav-rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId,
          recipe.id,
          JSON.stringify(recipe),
          Date.now()
        ]
      );
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'ER_DUP_ENTRY') {
        return { favorited: true, recipe };
      }
      throw err;
    }
    return { favorited: true, recipe };
  }

  async removeFavoriteRecipe(userId: string, recipeId: string): Promise<boolean> {
    const [res] = await this.pool.query(
      'DELETE FROM favorite_recipes WHERE user_id = ? AND recipe_id = ?',
      [userId, recipeId]
    );
    return Number((res as { affectedRows: number }).affectedRows) > 0;
  }

  async listFavoritePlaces(userId: string): Promise<CulinaryPlace[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT fp.place_id FROM favorite_places fp
       INNER JOIN culinary_places cp ON cp.id = fp.place_id
       WHERE fp.user_id = ? AND cp.deleted_at IS NULL
       ORDER BY fp.saved_at DESC`,
      [userId]
    );
    if (rows.length === 0) return [];
    const placeIds = rows.map(r => String(r.place_id));
    const placeholders = placeIds.map(() => '?').join(',');
    const [placeRows] = await this.pool.query<PlaceRow[]>(
      `SELECT id, name, category, address, lat, lng, operating_hours, phone, rating, reviews_count, image_url, featured_menu, price_range, is_verified, deleted_at
       FROM culinary_places
       WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
      placeIds
    );
    if (placeRows.length === 0) return [];
    const activeIds = placeRows.map(p => p.id);
    const activePlaceholders = activeIds.map(() => '?').join(',');
    const [menuRows] = await this.pool.query<MenuRow[]>(
      `SELECT id, place_id, name, price, description, is_popular
       FROM culinary_menus
       WHERE place_id IN (${activePlaceholders})
       ORDER BY sort_order ASC`,
      activeIds
    );
    const places = mapPlaceRows(placeRows, menuRows);
    const byId = new Map(places.map(p => [p.id, p]));
    return placeIds.map(id => byId.get(id)).filter((p): p is CulinaryPlace => Boolean(p));
  }

  async toggleFavoritePlace(
    userId: string,
    placeId: string
  ): Promise<{ favorited: boolean; place: CulinaryPlace } | null> {
    const place = await this.getPlaceById(placeId, false);
    if (!place) return null;

    const [existing] = await this.pool.query<RowDataPacket[]>(
      'SELECT id FROM favorite_places WHERE user_id = ? AND place_id = ? LIMIT 1',
      [userId, placeId]
    );
    if (existing.length > 0) {
      await this.pool.query('DELETE FROM favorite_places WHERE user_id = ? AND place_id = ?', [
        userId,
        placeId
      ]);
      return { favorited: false, place };
    }
    try {
      await this.pool.query(
        `INSERT INTO favorite_places (id, user_id, place_id, saved_at)
         VALUES (?, ?, ?, ?)`,
        [`fav-place-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, userId, placeId, Date.now()]
      );
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'ER_DUP_ENTRY') {
        return { favorited: true, place };
      }
      throw err;
    }
    return { favorited: true, place };
  }

  async removeFavoritePlace(userId: string, placeId: string): Promise<boolean> {
    const [res] = await this.pool.query(
      'DELETE FROM favorite_places WHERE user_id = ? AND place_id = ?',
      [userId, placeId]
    );
    return Number((res as { affectedRows: number }).affectedRows) > 0;
  }

  async createReport(input: CreateReportInput): Promise<IssueReport> {
    await this.pool.query(
      `INSERT INTO issue_reports
       (id, user_id, name, email, category, subject, description, status, admin_reply, replied_by, replied_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Baru', NULL, NULL, NULL, ?, ?)`,
      [
        input.id,
        input.userId,
        input.name,
        input.email.toLowerCase(),
        input.category,
        input.subject,
        input.description,
        input.createdAt,
        input.createdAt
      ]
    );
    return {
      id: input.id,
      userId: input.userId,
      name: input.name,
      email: input.email.toLowerCase(),
      category: input.category,
      subject: input.subject,
      description: input.description,
      status: 'Baru',
      createdAt: input.createdAt,
      updatedAt: input.createdAt
    };
  }

  async listReports(filter?: {
    userId?: string;
    email?: string;
    status?: IssueReportStatus;
  }): Promise<IssueReport[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter?.userId && filter?.email) {
      conditions.push('(user_id = ? OR LOWER(email) = ?)');
      params.push(filter.userId, filter.email.toLowerCase());
    } else if (filter?.userId) {
      conditions.push('user_id = ?');
      params.push(filter.userId);
    } else if (filter?.email) {
      conditions.push('LOWER(email) = ?');
      params.push(filter.email.toLowerCase());
    }

    if (filter?.status) {
      conditions.push('status = ?');
      params.push(filter.status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, user_id, name, email, category, subject, description, status, admin_reply, replied_by, replied_at, email_sent_at, created_at, updated_at
       FROM issue_reports ${whereClause}
       ORDER BY created_at DESC`,
      params
    );

    return rows.map(r => ({
      id: r.id,
      userId: r.user_id,
      name: r.name,
      email: r.email,
      category: r.category,
      subject: r.subject,
      description: r.description,
      status: r.status,
      ...(r.admin_reply ? { adminReply: r.admin_reply } : {}),
      repliedBy: r.replied_by,
      repliedAt: r.replied_at,
      ...(r.email_sent_at ? { emailSentAt: r.email_sent_at } : {}),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  async replyReport(
    id: string,
    payload: { status: IssueReportStatus; adminReply: string; repliedBy: string; repliedAt: string }
  ): Promise<IssueReport | null> {
    const [res] = await this.pool.query(
      `UPDATE issue_reports
       SET status = ?, admin_reply = ?, replied_by = ?, replied_at = ?, updated_at = ?
       WHERE id = ?`,
      [payload.status, payload.adminReply, payload.repliedBy, payload.repliedAt, payload.repliedAt, id]
    );
    if (Number((res as { affectedRows: number }).affectedRows) === 0) {
      return null;
    }
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, user_id, name, email, category, subject, description, status, admin_reply, replied_by, replied_at, email_sent_at, created_at, updated_at
       FROM issue_reports WHERE id = ? LIMIT 1`,
      [id]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: r.id,
      userId: r.user_id,
      name: r.name,
      email: r.email,
      category: r.category,
      subject: r.subject,
      description: r.description,
      status: r.status,
      adminReply: r.admin_reply ?? undefined,
      repliedBy: r.replied_by,
      repliedAt: r.replied_at,
      ...(r.email_sent_at ? { emailSentAt: r.email_sent_at } : {}),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  async markReportEmailSent(reportId: string, sentAt: string): Promise<void> {
    await this.pool.query('UPDATE issue_reports SET email_sent_at = ? WHERE id = ?', [
      sentAt,
      reportId
    ]);
  }

  async getAiCache(cacheKey: string): Promise<AiCacheEntry | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT cache_key, ingredients_key, recipes_json, model_used, expires_at, created_at FROM ai_recipe_cache WHERE cache_key = ? LIMIT 1',
      [cacheKey]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    const expiresAt = r.expires_at !== null && r.expires_at !== undefined ? Number(r.expires_at) : null;
    if (expiresAt !== null && expiresAt <= Date.now()) {
      return null;
    }
    return {
      cacheKey: r.cache_key,
      ingredientsKey: r.ingredients_key,
      recipes: parseJsonColumn<Recipe[]>(r.recipes_json),
      modelUsed: r.model_used,
      createdAt: r.created_at,
      expiresAt
    };
  }

  async setAiCache(entry: AiCacheEntry): Promise<void> {
    const defaultTtlMs = 7 * 24 * 60 * 60 * 1000;
    const expiresAt = entry.expiresAt !== undefined ? entry.expiresAt : Date.now() + defaultTtlMs;
    await this.pool.query(
      `INSERT INTO ai_recipe_cache (cache_key, ingredients_key, recipes_json, model_used, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         ingredients_key = VALUES(ingredients_key),
         recipes_json = VALUES(recipes_json),
         model_used = VALUES(model_used),
         expires_at = VALUES(expires_at),
         created_at = VALUES(created_at)`,
      [
        entry.cacheKey,
        entry.ingredientsKey,
        JSON.stringify(entry.recipes),
        entry.modelUsed,
        expiresAt,
        entry.createdAt
      ]
    );
  }

  async listUsers(): Promise<User[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, name, email, role, avatar, created_at FROM users ORDER BY created_at DESC'
    );
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      ...(r.avatar ? { avatar: r.avatar } : {}),
      createdAt: r.created_at
    }));
  }

  async getProState(userId: string): Promise<UserProState | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT state_json FROM user_pro_states WHERE user_id = ? LIMIT 1',
      [userId]
    );
    if (rows.length === 0) return null;
    return parseJsonColumn<UserProState>(rows[0].state_json);
  }

  async saveProState(state: UserProState): Promise<UserProState> {
    await this.pool.query(
      `INSERT INTO user_pro_states (user_id, plan_tier, subscription_status, state_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         plan_tier = VALUES(plan_tier),
         subscription_status = VALUES(subscription_status),
         state_json = VALUES(state_json),
         updated_at = VALUES(updated_at)`,
      [state.userId, state.planTier, state.subscriptionStatus, JSON.stringify(state), state.updatedAt]
    );
    return state;
  }

  async reserveAiQuotaSlot(
    userId: string,
    nowMs = Date.now()
  ): Promise<{ allowed: boolean; dailyAiUsed: number; dailyAiLimit: number }> {
    const seedState = createInitialProStateForUser(userId, nowMs);
    await this.pool.query(
      `INSERT IGNORE INTO user_pro_states (user_id, plan_tier, subscription_status, state_json, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      [seedState.userId, seedState.planTier, seedState.subscriptionStatus, JSON.stringify(seedState), seedState.updatedAt]
    );

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT state_json FROM user_pro_states WHERE user_id = ? LIMIT 1 FOR UPDATE',
        [userId]
      );
      const current = rows.length > 0 ? parseJsonColumn<UserProState>(rows[0].state_json) : seedState;
      const reconciled = reconcileProStateOnLoad(current, nowMs);
      const limits = getTierLimits(reconciled.planTier);

      if (reconciled.usage.dailyAiUsed >= limits.dailyAiLimit) {
        await conn.query(
          `UPDATE user_pro_states
           SET plan_tier = ?, subscription_status = ?, state_json = ?, updated_at = ?
           WHERE user_id = ?`,
          [reconciled.planTier, reconciled.subscriptionStatus, JSON.stringify(reconciled), reconciled.updatedAt, userId]
        );
        await conn.commit();
        return {
          allowed: false,
          dailyAiUsed: reconciled.usage.dailyAiUsed,
          dailyAiLimit: limits.dailyAiLimit
        };
      }

      reconciled.usage.dailyAiUsed += 1;
      reconciled.updatedAt = new Date(nowMs).toISOString();
      await conn.query(
        `UPDATE user_pro_states
         SET plan_tier = ?, subscription_status = ?, state_json = ?, updated_at = ?
         WHERE user_id = ?`,
        [reconciled.planTier, reconciled.subscriptionStatus, JSON.stringify(reconciled), reconciled.updatedAt, userId]
      );
      await conn.commit();
      return {
        allowed: true,
        dailyAiUsed: reconciled.usage.dailyAiUsed,
        dailyAiLimit: limits.dailyAiLimit
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async releaseAiQuotaSlot(userId: string, nowMs = Date.now()): Promise<void> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT state_json FROM user_pro_states WHERE user_id = ? LIMIT 1 FOR UPDATE',
        [userId]
      );
      if (rows.length === 0) {
        await conn.rollback();
        return;
      }
      const current = parseJsonColumn<UserProState>(rows[0].state_json);
      const today = getTodayIsoDate(nowMs);
      if (current.usage.dailyAiDate === today && current.usage.dailyAiUsed > 0) {
        current.usage.dailyAiUsed -= 1;
        current.updatedAt = new Date(nowMs).toISOString();
        await conn.query(
          `UPDATE user_pro_states
           SET plan_tier = ?, subscription_status = ?, state_json = ?, updated_at = ?
           WHERE user_id = ?`,
          [current.planTier, current.subscriptionStatus, JSON.stringify(current), current.updatedAt, userId]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async listAllProStates(): Promise<UserProState[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT state_json FROM user_pro_states ORDER BY updated_at DESC'
    );
    return rows.map(r => parseJsonColumn<UserProState>(r.state_json));
  }

  async createPaymentTransaction(tx: PaymentTransaction): Promise<PaymentTransaction> {
    await this.pool.query(
      `INSERT INTO payment_transactions
       (id, user_id, user_name, user_email, package_id, amount_idr, method, status, qris_code, created_at, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tx.id,
        tx.userId,
        tx.userName,
        tx.userEmail,
        tx.packageId,
        tx.amountIdr,
        tx.method,
        tx.status,
        tx.qrisCode,
        tx.createdAt,
        tx.paidAt
      ]
    );
    return tx;
  }

  async getPaymentTransactionById(id: string): Promise<PaymentTransaction | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, user_id, user_name, user_email, package_id, amount_idr, method, status, qris_code, created_at, paid_at
       FROM payment_transactions WHERE id = ? LIMIT 1`,
      [id]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: r.id,
      userId: r.user_id,
      userName: r.user_name,
      userEmail: r.user_email,
      packageId: r.package_id,
      amountIdr: Number(r.amount_idr),
      method: r.method,
      status: r.status,
      qrisCode: r.qris_code,
      createdAt: r.created_at,
      paidAt: r.paid_at
    };
  }

  async updatePaymentTransactionStatus(
    id: string,
    status: PaymentTransaction['status'],
    paidAt: string | null
  ): Promise<PaymentTransaction | null> {
    const [res] = await this.pool.query(
      "UPDATE payment_transactions SET status = ?, paid_at = ? WHERE id = ? AND status = 'pending'",
      [status, paidAt, id]
    );
    if (Number((res as { affectedRows: number }).affectedRows) === 0) {
      return null;
    }
    return this.getPaymentTransactionById(id);
  }

  async listPaymentTransactions(userId?: string): Promise<PaymentTransaction[]> {
    const sql = userId
      ? `SELECT id, user_id, user_name, user_email, package_id, amount_idr, method, status, qris_code, created_at, paid_at
         FROM payment_transactions WHERE user_id = ? ORDER BY created_at DESC`
      : `SELECT id, user_id, user_name, user_email, package_id, amount_idr, method, status, qris_code, created_at, paid_at
         FROM payment_transactions ORDER BY created_at DESC`;
    const [rows] = await this.pool.query<RowDataPacket[]>(sql, userId ? [userId] : []);
    return rows.map(r => ({
      id: r.id,
      userId: r.user_id,
      userName: r.user_name,
      userEmail: r.user_email,
      packageId: r.package_id,
      amountIdr: Number(r.amount_idr),
      method: r.method,
      status: r.status,
      qrisCode: r.qris_code,
      createdAt: r.created_at,
      paidAt: r.paid_at
    }));
  }
}

/**
 * In-memory store deterministik khusus pengujian otomatis Vitest/Supertest tanpa butuh server MySQL eksternal.
 */
function normalizeMenuListForStore(menuList: MenuItem[]): MenuItem[] {
  return menuList.map(m => ({
    id: m.id,
    name: m.name,
    price: Number(m.price),
    ...(m.description ? { description: m.description } : {}),
    ...(m.isPopular ? { isPopular: Boolean(m.isPopular) } : {})
  }));
}

function clonePlaceForStore(place: CulinaryPlace): CulinaryPlace {
  const { phone, ...rest } = place;
  return {
    ...rest,
    ...(phone ? { phone } : {}),
    lat: Number(place.lat),
    lng: Number(place.lng),
    rating: Number(place.rating),
    reviewsCount: Number(place.reviewsCount),
    isVerified: Boolean(place.isVerified),
    deletedAt: place.deletedAt ?? null,
    menuList: normalizeMenuListForStore(place.menuList)
  };
}

function toPublicUser(user: StoredUser, includeTokenVersion: boolean): User {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    ...(user.avatar ? { avatar: user.avatar } : {}),
    ...(includeTokenVersion ? { tokenVersion: user.tokenVersion ?? 0 } : {}),
    createdAt: user.createdAt
  };
}

export class InMemoryDataStore implements BemasDataStore {
  private users: StoredUser[] = [];
  private loginAttempts = new Map<string, LoginAttemptRecord>();
  private places: CulinaryPlace[] = [];
  private favoriteRecipes = new Map<string, Recipe[]>();
  private favoritePlaces = new Map<string, string[]>();
  private reports: IssueReport[] = [];
  private aiCache = new Map<string, AiCacheEntry>();
  private resetTokens: PasswordResetTokenRecord[] = [];
  private proStates = new Map<string, UserProState>();
  private paymentTransactions: PaymentTransaction[] = [];

  static async createSeeded(defaultPassword = 'Password123!'): Promise<InMemoryDataStore> {
    const store = new InMemoryDataStore();
    const passwordHash = await hashPassword(defaultPassword);
    store.users = DEFAULT_USERS.map(u => ({ ...u, passwordHash, tokenVersion: 0 }));
    store.places = INITIAL_PLACES.map(p => ({
      ...p,
      deletedAt: null,
      menuList: p.menuList.map(m => ({ ...m }))
    }));
    return store;
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const found = this.users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!found) return null;
    const { avatar, ...rest } = found;
    return {
      ...rest,
      ...(avatar ? { avatar } : {}),
      tokenVersion: found.tokenVersion ?? 0
    };
  }

  async findUserById(id: string): Promise<User | null> {
    const found = this.users.find(u => u.id === id);
    return found ? toPublicUser(found, true) : null;
  }

  async countUsers(): Promise<number> {
    return this.users.length;
  }

  async createUser(user: StoredUser): Promise<User> {
    const cleanEmail = user.email.toLowerCase();
    if (this.users.some(u => u.email.toLowerCase() === cleanEmail)) {
      throw Object.assign(new Error('Email sudah digunakan oleh akun lain.'), { code: 'ER_DUP_ENTRY' });
    }
    const stored: StoredUser = {
      ...user,
      email: cleanEmail,
      tokenVersion: user.tokenVersion ?? 0
    };
    this.users.push(stored);
    return toPublicUser(stored, true);
  }

  async updateUserProfile(id: string, name: string): Promise<User | null> {
    const found = this.users.find(u => u.id === id);
    if (!found) return null;
    found.name = name;
    return toPublicUser(found, true);
  }

  async updateUserPassword(id: string, passwordHash: string): Promise<boolean> {
    const found = this.users.find(u => u.id === id);
    if (!found) return false;
    found.passwordHash = passwordHash;
    found.tokenVersion = (found.tokenVersion ?? 0) + 1;
    return true;
  }

  async getLoginAttempt(email: string): Promise<LoginAttemptRecord | null> {
    const found = this.loginAttempts.get(email.toLowerCase());
    return found ? { ...found } : null;
  }

  async upsertLoginAttempt(record: LoginAttemptRecord): Promise<void> {
    this.loginAttempts.set(record.email.toLowerCase(), { ...record });
  }

  async recordFailedLoginAttempt(
    email: string,
    nowMs: number,
    maxAttempts: number,
    lockoutDurationMs: number
  ): Promise<LoginAttemptRecord> {
    const key = email.toLowerCase();
    const existing = this.loginAttempts.get(key);
    const prevCount =
      existing && existing.lockedUntil !== null && existing.lockedUntil <= nowMs
        ? 0
        : (existing?.attemptCount ?? 0);
    const nextCount = prevCount + 1;
    const lockedUntil = nextCount >= maxAttempts ? nowMs + lockoutDurationMs : null;
    const record: LoginAttemptRecord = {
      email: key,
      attemptCount: nextCount,
      lastAttemptAt: nowMs,
      lockedUntil
    };
    this.loginAttempts.set(key, record);
    return { ...record };
  }

  async clearLoginAttempt(email: string): Promise<void> {
    this.loginAttempts.delete(email.toLowerCase());
  }

  async createPasswordResetToken(record: PasswordResetTokenRecord): Promise<void> {
    const now = Date.now();
    for (const existing of this.resetTokens) {
      if (existing.userId === record.userId && existing.usedAt === null) {
        existing.usedAt = now;
      }
    }
    this.resetTokens.push({ ...record });
  }

  async consumePasswordResetToken(tokenHash: string, nowMs: number): Promise<string | null> {
    const found = this.resetTokens.find(t => t.tokenHash === tokenHash);
    if (!found || found.usedAt !== null || found.expiresAt <= nowMs) {
      return null;
    }
    found.usedAt = nowMs;
    return found.userId;
  }

  async listPlaces(options?: { includeDeleted?: boolean }): Promise<CulinaryPlace[]> {
    const includeDeleted = Boolean(options?.includeDeleted);
    return this.places
      .filter(p => includeDeleted || !p.deletedAt)
      .map(clonePlaceForStore);
  }

  async getPlaceById(id: string, includeDeleted = false): Promise<CulinaryPlace | null> {
    const found = this.places.find(p => p.id === id && (includeDeleted || !p.deletedAt));
    return found ? clonePlaceForStore(found) : null;
  }

  async createPlace(input: CreatePlaceInput): Promise<CulinaryPlace> {
    if (this.places.some(p => p.id === input.id)) {
      throw Object.assign(new Error('Duplicate culinary place id'), { code: 'ER_DUP_ENTRY' });
    }
    const created: CulinaryPlace = clonePlaceForStore({
      ...input,
      rating: 4.5,
      reviewsCount: 0,
      deletedAt: null,
      menuList: normalizeMenuListForStore(input.menuList)
    });
    this.places.unshift(created);
    return clonePlaceForStore(created);
  }

  async updatePlace(id: string, input: UpdatePlaceInput): Promise<CulinaryPlace | null> {
    const idx = this.places.findIndex(p => p.id === id && !p.deletedAt);
    if (idx === -1) return null;
    const existing = this.places[idx];

    let nextMenuList = existing.menuList;
    if (input.menuList) {
      const ownedIds = new Set(existing.menuList.map(m => m.id));
      const usedIds = new Set<string>();
      nextMenuList = input.menuList.map((m, mIdx) => {
        let nextId = m.id;
        if (!nextId || !ownedIds.has(nextId) || usedIds.has(nextId)) {
          nextId = `${id}-m-${Date.now().toString(36)}-${mIdx}`.slice(0, 64);
        }
        usedIds.add(nextId);
        return { ...m, id: nextId };
      });
    }

    const updated = clonePlaceForStore({
      ...existing,
      ...input,
      menuList: normalizeMenuListForStore(nextMenuList)
    });
    this.places[idx] = updated;
    return clonePlaceForStore(updated);
  }

  async softDeletePlace(id: string): Promise<boolean> {
    const found = this.places.find(p => p.id === id && !p.deletedAt);
    if (!found) return false;
    found.deletedAt = new Date().toISOString();
    return true;
  }

  async restorePlace(id: string): Promise<CulinaryPlace | null> {
    const found = this.places.find(p => p.id === id && Boolean(p.deletedAt));
    if (!found) return null;
    found.deletedAt = null;
    return clonePlaceForStore(found);
  }

  async listFavoriteRecipes(userId: string): Promise<Recipe[]> {
    return (this.favoriteRecipes.get(userId) ?? []).map(r => structuredClone(r));
  }

  async toggleFavoriteRecipe(
    userId: string,
    recipe: Recipe
  ): Promise<{ favorited: boolean; recipe: Recipe }> {
    const list = this.favoriteRecipes.get(userId) ?? [];
    const idx = list.findIndex(r => r.id === recipe.id);
    if (idx >= 0) {
      list.splice(idx, 1);
      this.favoriteRecipes.set(userId, list);
      return { favorited: false, recipe: structuredClone(recipe) };
    }
    const cloned = structuredClone(recipe);
    list.unshift(cloned);
    this.favoriteRecipes.set(userId, list);
    return { favorited: true, recipe: structuredClone(cloned) };
  }

  async removeFavoriteRecipe(userId: string, recipeId: string): Promise<boolean> {
    const list = this.favoriteRecipes.get(userId) ?? [];
    const next = list.filter(r => r.id !== recipeId);
    if (next.length === list.length) return false;
    this.favoriteRecipes.set(userId, next);
    return true;
  }

  async listFavoritePlaces(userId: string): Promise<CulinaryPlace[]> {
    const ids = this.favoritePlaces.get(userId) ?? [];
    const out: CulinaryPlace[] = [];
    for (const id of ids) {
      const place = await this.getPlaceById(id, false);
      if (place) out.push(place);
    }
    return out;
  }

  async toggleFavoritePlace(
    userId: string,
    placeId: string
  ): Promise<{ favorited: boolean; place: CulinaryPlace } | null> {
    const place = await this.getPlaceById(placeId, false);
    if (!place) return null;
    const ids = this.favoritePlaces.get(userId) ?? [];
    const idx = ids.indexOf(placeId);
    if (idx >= 0) {
      ids.splice(idx, 1);
      this.favoritePlaces.set(userId, ids);
      return { favorited: false, place };
    }
    ids.unshift(placeId);
    this.favoritePlaces.set(userId, ids);
    return { favorited: true, place };
  }

  async removeFavoritePlace(userId: string, placeId: string): Promise<boolean> {
    const ids = this.favoritePlaces.get(userId) ?? [];
    const next = ids.filter(id => id !== placeId);
    if (next.length === ids.length) return false;
    this.favoritePlaces.set(userId, next);
    return true;
  }

  async createReport(input: CreateReportInput): Promise<IssueReport> {
    const report: IssueReport = {
      id: input.id,
      userId: input.userId,
      name: input.name,
      email: input.email.toLowerCase(),
      category: input.category,
      subject: input.subject,
      description: input.description,
      status: 'Baru',
      createdAt: input.createdAt,
      updatedAt: input.createdAt
    };
    this.reports.unshift(report);
    return { ...report };
  }

  async listReports(filter?: {
    userId?: string;
    email?: string;
    status?: IssueReportStatus;
  }): Promise<IssueReport[]> {
    return this.reports
      .filter(r => {
        if (filter?.userId && filter?.email) {
          if (r.userId !== filter.userId && r.email.toLowerCase() !== filter.email.toLowerCase()) {
            return false;
          }
        } else if (filter?.userId && r.userId !== filter.userId) {
          return false;
        } else if (filter?.email && r.email.toLowerCase() !== filter.email.toLowerCase()) {
          return false;
        }
        if (filter?.status && r.status !== filter.status) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(r => ({
        ...r,
        repliedBy: r.repliedBy ?? null,
        repliedAt: r.repliedAt ?? null
      }));
  }

  async replyReport(
    id: string,
    payload: { status: IssueReportStatus; adminReply: string; repliedBy: string; repliedAt: string }
  ): Promise<IssueReport | null> {
    const found = this.reports.find(r => r.id === id);
    if (!found) return null;
    found.status = payload.status;
    found.adminReply = payload.adminReply;
    found.repliedBy = payload.repliedBy;
    found.repliedAt = payload.repliedAt;
    found.updatedAt = payload.repliedAt;
    return { ...found };
  }

  async markReportEmailSent(reportId: string, sentAt: string): Promise<void> {
    const found = this.reports.find(r => r.id === reportId);
    if (found) {
      found.emailSentAt = sentAt;
    }
  }

  async getAiCache(cacheKey: string): Promise<AiCacheEntry | null> {
    const entry = this.aiCache.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
      return null;
    }
    return structuredClone(entry);
  }

  async setAiCache(entry: AiCacheEntry): Promise<void> {
    const defaultTtlMs = 7 * 24 * 60 * 60 * 1000;
    const expiresAt = entry.expiresAt !== undefined ? entry.expiresAt : Date.now() + defaultTtlMs;
    this.aiCache.set(entry.cacheKey, {
      ...entry,
      recipes: structuredClone(entry.recipes),
      expiresAt
    });
  }

  async listUsers(): Promise<User[]> {
    return [...this.users]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(u => toPublicUser(u, false));
  }

  async getProState(userId: string): Promise<UserProState | null> {
    const found = this.proStates.get(userId);
    return found ? structuredClone(found) : null;
  }

  async saveProState(state: UserProState): Promise<UserProState> {
    const cloned = structuredClone(state);
    this.proStates.set(state.userId, cloned);
    return structuredClone(cloned);
  }

  async reserveAiQuotaSlot(
    userId: string,
    nowMs = Date.now()
  ): Promise<{ allowed: boolean; dailyAiUsed: number; dailyAiLimit: number }> {
    const existing = this.proStates.get(userId);
    const baseState = existing ? structuredClone(existing) : createInitialProStateForUser(userId, nowMs);
    const reconciled = reconcileProStateOnLoad(baseState, nowMs);
    const limits = getTierLimits(reconciled.planTier);

    if (reconciled.usage.dailyAiUsed >= limits.dailyAiLimit) {
      this.proStates.set(userId, structuredClone(reconciled));
      return {
        allowed: false,
        dailyAiUsed: reconciled.usage.dailyAiUsed,
        dailyAiLimit: limits.dailyAiLimit
      };
    }

    reconciled.usage.dailyAiUsed += 1;
    reconciled.updatedAt = new Date(nowMs).toISOString();
    this.proStates.set(userId, structuredClone(reconciled));
    return {
      allowed: true,
      dailyAiUsed: reconciled.usage.dailyAiUsed,
      dailyAiLimit: limits.dailyAiLimit
    };
  }

  async releaseAiQuotaSlot(userId: string, nowMs = Date.now()): Promise<void> {
    const existing = this.proStates.get(userId);
    if (!existing) return;
    const today = getTodayIsoDate(nowMs);
    if (existing.usage.dailyAiDate === today && existing.usage.dailyAiUsed > 0) {
      existing.usage.dailyAiUsed -= 1;
      existing.updatedAt = new Date(nowMs).toISOString();
    }
  }

  async listAllProStates(): Promise<UserProState[]> {
    return Array.from(this.proStates.values()).map(s => structuredClone(s));
  }

  async createPaymentTransaction(tx: PaymentTransaction): Promise<PaymentTransaction> {
    if (this.paymentTransactions.some(t => t.id === tx.id)) {
      throw Object.assign(new Error('Duplicate payment transaction id'), { code: 'ER_DUP_ENTRY' });
    }
    const cloned = { ...tx };
    this.paymentTransactions.unshift(cloned);
    return { ...cloned };
  }

  async getPaymentTransactionById(id: string): Promise<PaymentTransaction | null> {
    const found = this.paymentTransactions.find(t => t.id === id);
    return found ? { ...found } : null;
  }

  async updatePaymentTransactionStatus(
    id: string,
    status: PaymentTransaction['status'],
    paidAt: string | null
  ): Promise<PaymentTransaction | null> {
    const found = this.paymentTransactions.find(t => t.id === id);
    if (!found || found.status !== 'pending') return null;
    found.status = status;
    found.paidAt = paidAt;
    return { ...found };
  }

  async listPaymentTransactions(userId?: string): Promise<PaymentTransaction[]> {
    return this.paymentTransactions
      .filter(t => !userId || t.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(t => ({ ...t }));
  }
}
