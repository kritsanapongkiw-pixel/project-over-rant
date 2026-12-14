import { DurableObject } from 'cloudflare:workers';
import { FFA_CONFIG } from '../shared/constants';
import {
  BotDifficulty,
  DEFAULT_ROOM_SETTINGS,
  GameMode,
  RoomBrowserEntry,
  RoomSettings
} from '../shared/protocol';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function sanitizeRoomId(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
  return cleaned.length >= 3 ? cleaned : generateRoomCode();
}

export function sanitizeRoomSettings(raw?: Partial<RoomSettings>): RoomSettings {
  const mode: GameMode =
    raw?.mode === 'tdm' || raw?.mode === 'practice' || raw?.mode === 'ffa'
      ? raw.mode
      : DEFAULT_ROOM_SETTINGS.mode;
  const rawScore = typeof raw?.scoreLimit === 'number' && Number.isFinite(raw.scoreLimit) ? Math.round(raw.scoreLimit) : 25;
  const scoreLimit = mode === 'practice' ? 999 : rawScore === 15 || rawScore === 25 || rawScore === 40 ? rawScore : 25;
  const botsEnabled = mode === 'practice' ? true : typeof raw?.botsEnabled === 'boolean' ? raw.botsEnabled : true;
  const botDifficulty: BotDifficulty =
    raw?.botDifficulty === 'easy' || raw?.botDifficulty === 'hard' || raw?.botDifficulty === 'normal'
      ? raw.botDifficulty
      : 'normal';
  const isPrivate = mode === 'practice' ? true : Boolean(raw?.isPrivate);

  return { mode, scoreLimit, botsEnabled, botDifficulty, isPrivate };
}

interface RoomSqlRow {
  room_id: string;
  human_count: number;
  max_players: number;
  updated_at: number;
  mode: string;
  score_limit: number;
  bots_enabled: number;
  bot_difficulty: string;
  is_private: number;
  [key: string]: SqlStorageValue;
}

export class MatchmakerDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS rooms (
          room_id TEXT PRIMARY KEY,
          human_count INTEGER NOT NULL,
          max_players INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          mode TEXT NOT NULL DEFAULT 'ffa',
          score_limit INTEGER NOT NULL DEFAULT 25,
          bots_enabled INTEGER NOT NULL DEFAULT 1,
          bot_difficulty TEXT NOT NULL DEFAULT 'normal',
          is_private INTEGER NOT NULL DEFAULT 0
        )
      `);

      // Safe schema upgrade for previously deployed Durable Object instances
      const migrations = [
        "ALTER TABLE rooms ADD COLUMN mode TEXT NOT NULL DEFAULT 'ffa'",
        'ALTER TABLE rooms ADD COLUMN score_limit INTEGER NOT NULL DEFAULT 25',
        'ALTER TABLE rooms ADD COLUMN bots_enabled INTEGER NOT NULL DEFAULT 1',
        "ALTER TABLE rooms ADD COLUMN bot_difficulty TEXT NOT NULL DEFAULT 'normal'",
        'ALTER TABLE rooms ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0'
      ];
      for (const sql of migrations) {
        try {
          this.ctx.storage.sql.exec(sql);
        } catch {
          // Column already exists
        }
      }
    });
  }

  private pruneStaleRooms(now: number): void {
    const cutoff = now - 90_000;
    this.ctx.storage.sql.exec('DELETE FROM rooms WHERE updated_at < ?', cutoff);
  }

  public async quickPlay(mode: 'ffa' | 'tdm' = 'ffa'): Promise<{ roomId: string; created: boolean; settings: RoomSettings }> {
    const now = Date.now();
    this.pruneStaleRooms(now);
    const targetMode: GameMode = mode === 'tdm' ? 'tdm' : 'ffa';

    // Prefer an active public room matching the requested mode
    const rows = this.ctx.storage.sql
      .exec<RoomSqlRow>(
        `SELECT room_id, human_count, max_players, updated_at, mode, score_limit, bots_enabled, bot_difficulty, is_private
         FROM rooms
         WHERE is_private = 0 AND mode = ? AND human_count < max_players AND human_count > 0
         ORDER BY human_count DESC, updated_at DESC
         LIMIT 1`,
        targetMode
      )
      .toArray();

    if (rows.length > 0) {
      const r = rows[0];
      return {
        roomId: r.room_id,
        created: false,
        settings: sanitizeRoomSettings({
          mode: r.mode as GameMode,
          scoreLimit: r.score_limit,
          botsEnabled: r.bots_enabled !== 0,
          botDifficulty: r.bot_difficulty as BotDifficulty,
          isPrivate: r.is_private !== 0
        })
      };
    }

    // Match simultaneous quick-play clicks into a freshly created room (<25s old)
    const fresh = this.ctx.storage.sql
      .exec<RoomSqlRow>(
        `SELECT room_id, human_count, max_players, updated_at, mode, score_limit, bots_enabled, bot_difficulty, is_private
         FROM rooms
         WHERE is_private = 0 AND mode = ? AND human_count = 0 AND updated_at > ?
         ORDER BY updated_at DESC
         LIMIT 1`,
        targetMode,
        now - 25_000
      )
      .toArray();

    if (fresh.length > 0) {
      const r = fresh[0];
      return {
        roomId: r.room_id,
        created: false,
        settings: sanitizeRoomSettings({
          mode: r.mode as GameMode,
          scoreLimit: r.score_limit,
          botsEnabled: r.bots_enabled !== 0,
          botDifficulty: r.bot_difficulty as BotDifficulty,
          isPrivate: r.is_private !== 0
        })
      };
    }

    const roomId = generateRoomCode();
    const settings = sanitizeRoomSettings({ mode: targetMode, scoreLimit: targetMode === 'tdm' ? 40 : 25 });
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO rooms
       (room_id, human_count, max_players, updated_at, mode, score_limit, bots_enabled, bot_difficulty, is_private)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      roomId,
      0,
      FFA_CONFIG.MAX_PLAYERS,
      now,
      settings.mode,
      settings.scoreLimit,
      settings.botsEnabled ? 1 : 0,
      settings.botDifficulty,
      settings.isPrivate ? 1 : 0
    );
    return { roomId, created: true, settings };
  }

  public async createRoom(
    requestedId?: string,
    rawSettings?: Partial<RoomSettings>
  ): Promise<{ roomId: string; settings: RoomSettings }> {
    const now = Date.now();
    this.pruneStaleRooms(now);
    const settings = sanitizeRoomSettings(rawSettings);
    const roomId =
      settings.mode === 'practice'
        ? `PRAC_${generateRoomCode(5)}`
        : requestedId
          ? sanitizeRoomId(requestedId)
          : generateRoomCode();

    const existing = this.ctx.storage.sql
      .exec<RoomSqlRow>(
        `SELECT room_id, human_count, max_players, updated_at, mode, score_limit, bots_enabled, bot_difficulty, is_private
         FROM rooms WHERE room_id = ?`,
        roomId
      )
      .toArray();

    if (existing.length > 0 && existing[0].human_count > 0) {
      const r = existing[0];
      return {
        roomId,
        settings: sanitizeRoomSettings({
          mode: r.mode as GameMode,
          scoreLimit: r.score_limit,
          botsEnabled: r.bots_enabled !== 0,
          botDifficulty: r.bot_difficulty as BotDifficulty,
          isPrivate: r.is_private !== 0
        })
      };
    }

    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO rooms
       (room_id, human_count, max_players, updated_at, mode, score_limit, bots_enabled, bot_difficulty, is_private)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      roomId,
      0,
      settings.mode === 'practice' ? 1 : FFA_CONFIG.MAX_PLAYERS,
      now,
      settings.mode,
      settings.scoreLimit,
      settings.botsEnabled ? 1 : 0,
      settings.botDifficulty,
      settings.isPrivate ? 1 : 0
    );

    return { roomId, settings };
  }

  public async reportRoomCount(
    roomId: string,
    humanCount: number,
    maxPlayers: number,
    rawSettings?: Partial<RoomSettings>
  ): Promise<void> {
    const now = Date.now();
    if (humanCount <= 0) {
      this.ctx.storage.sql.exec('DELETE FROM rooms WHERE room_id = ?', roomId);
      return;
    }
    const settings = sanitizeRoomSettings(rawSettings);
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO rooms
       (room_id, human_count, max_players, updated_at, mode, score_limit, bots_enabled, bot_difficulty, is_private)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      roomId,
      humanCount,
      maxPlayers,
      now,
      settings.mode,
      settings.scoreLimit,
      settings.botsEnabled ? 1 : 0,
      settings.botDifficulty,
      settings.isPrivate ? 1 : 0
    );
  }

  public async listRooms(): Promise<RoomBrowserEntry[]> {
    const now = Date.now();
    this.pruneStaleRooms(now);
    const rows = this.ctx.storage.sql
      .exec<RoomSqlRow>(
        `SELECT room_id, human_count, max_players, updated_at, mode, score_limit, bots_enabled, bot_difficulty, is_private
         FROM rooms
         WHERE is_private = 0 AND mode != 'practice' AND human_count > 0
         ORDER BY human_count DESC, updated_at DESC
         LIMIT 20`
      )
      .toArray();

    return rows.map((r) => ({
      roomId: r.room_id,
      mode: r.mode === 'tdm' ? 'tdm' : 'ffa',
      scoreLimit: r.score_limit,
      humanCount: r.human_count,
      maxPlayers: r.max_players,
      botsEnabled: r.bots_enabled !== 0,
      botDifficulty: r.bot_difficulty === 'easy' || r.bot_difficulty === 'hard' ? r.bot_difficulty : 'normal',
      updatedAt: r.updated_at
    }));
  }
}
