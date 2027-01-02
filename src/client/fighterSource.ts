import { generateFighter, qrHash } from '../gen/generate.ts';
import { applyXp, statsAtLevel, XP_DRAW, XP_LOSS, XP_WIN } from '../gen/growth.ts';
import { MAX_LEVEL, MIN_LEVEL, PALETTE_COUNT } from '../gen/registry.ts';
import type {
  CharacterId,
  Fighter,
  GrowthId,
  MoveSlot,
  OwnedFighter,
  PaletteId,
  Stats,
} from '../gen/types.ts';

export type BattleOutcome = 'win' | 'loss' | 'draw';

export type ScanResult = {
  fighter: OwnedFighter;
  isNew: boolean;
};

export type BattleXpResult = {
  fighter: OwnedFighter;
  gainedXp: number;
  oldLevel: number;
  newLevel: number;
  oldStats: Stats;
  newStats: Stats;
  cpuSkill?: { old: number; new: number };
};

export interface FighterSource {
  scan(hash: string): Promise<ScanResult>;
  list(): Promise<OwnedFighter[]>;
  remove(id: string): Promise<void>;
  recordBattleResult(id: string, outcome: BattleOutcome): Promise<BattleXpResult>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'qrf:collection';
const STORAGE_VERSION = 1;
const LOCAL_PLAYER_ID = 'local-player';
export const DEV_GEN_SECRET = 'dev-only-secret';
const QR_HASH_PATTERN = /^[0-9a-f]{64}$/;

type StoredPayload = {
  version: number;
  fighters: OwnedFighter[];
};

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function isValidOwnedFighter(raw: unknown): raw is OwnedFighter {
  if (typeof raw !== 'object' || raw === null) return false;
  const f = raw as Record<string, unknown>;
  if (typeof f.id !== 'string' || f.id.length === 0) return false;
  if (typeof f.playerId !== 'string') return false;
  if (typeof f.qrHash !== 'string' || !QR_HASH_PATTERN.test(f.qrHash)) return false;
  if (f.ruleVersion !== 'v1') return false;
  if (!isIntInRange(f.characterId, 0, 5)) return false;
  if (!isIntInRange(f.paletteId, 0, PALETTE_COUNT - 1)) return false;
  if (!isIntInRange(f.growthId, 0, 5)) return false;
  if (!isIntInRange(f.level, MIN_LEVEL, MAX_LEVEL)) return false;
  if (typeof f.xp !== 'number' || !Number.isInteger(f.xp) || f.xp < 0) return false;

  if (!Array.isArray(f.moves) || f.moves.length !== 3) return false;
  const [m0, m1, m2] = f.moves;
  if (!isIntInRange(m0, 0, 5) || !isIntInRange(m1, 0, 5) || !isIntInRange(m2, 0, 5)) return false;
  if (!(m0 < m1 && m1 < m2)) return false;

  if (typeof f.base !== 'object' || f.base === null) return false;
  const b = f.base as Record<string, unknown>;
  if (!isIntInRange(b.hp, 1, 10000)) return false;
  if (!isIntInRange(b.atk, 1, 10000)) return false;
  if (!isIntInRange(b.def, 1, 10000)) return false;

  return true;
}

function cloneOwned(f: OwnedFighter): OwnedFighter {
  return {
    id: f.id,
    playerId: f.playerId,
    qrHash: f.qrHash,
    ruleVersion: f.ruleVersion,
    characterId: f.characterId as CharacterId,
    paletteId: f.paletteId as PaletteId,
    moves: [f.moves[0] as MoveSlot, f.moves[1] as MoveSlot, f.moves[2] as MoveSlot],
    base: { hp: f.base.hp, atk: f.base.atk, def: f.base.def },
    growthId: f.growthId as GrowthId,
    level: f.level,
    xp: f.xp,
  };
}

export const STORAGE_WARNING_MSG =
  '瀏覽器封鎖了本機儲存空間（或容量不足），重整頁面後帳號或收藏可能無法保留。';

export class LocalFighterSource implements FighterSource {
  private readonly storage: StorageLike | null;
  private readonly secret: string;
  private readonly storageKey: string;
  private readonly onStorageError?: (message: string) => void;
  private memoryFallback: OwnedFighter[] = [];

  constructor(
    storage?: StorageLike,
    secret: string = DEV_GEN_SECRET,
    storageKey: string = STORAGE_KEY,
    onStorageError?: (message: string) => void,
  ) {
    this.onStorageError = onStorageError;
    let resolved: StorageLike | null = null;
    if (storage !== undefined) {
      resolved = storage;
    } else {
      try {
        resolved = globalThis.localStorage;
      } catch {
        this.onStorageError?.(STORAGE_WARNING_MSG);
      }
    }
    this.storage = resolved;
    this.secret = secret;
    this.storageKey = storageKey;
  }

  private readAll(): OwnedFighter[] {
    if (!this.storage) return this.memoryFallback.map(cloneOwned);
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return this.memoryFallback.map(cloneOwned);
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) return [];
      const payload = parsed as Partial<StoredPayload>;
      if (payload.version !== STORAGE_VERSION || !Array.isArray(payload.fighters)) {
        return [];
      }
      const valid = payload.fighters.filter(isValidOwnedFighter).map(cloneOwned);
      this.memoryFallback = valid.map(cloneOwned);
      return valid;
    } catch {
      this.onStorageError?.(STORAGE_WARNING_MSG);
      return this.memoryFallback.map(cloneOwned);
    }
  }

  private writeAll(fighters: OwnedFighter[]): void {
    this.memoryFallback = fighters.map(cloneOwned);
    if (!this.storage) return;
    try {
      const payload: StoredPayload = {
        version: STORAGE_VERSION,
        fighters,
      };
      this.storage.setItem(this.storageKey, JSON.stringify(payload));
    } catch {
      this.onStorageError?.(STORAGE_WARNING_MSG);
    }
  }

  async list(): Promise<OwnedFighter[]> {
    return this.readAll();
  }

  async scan(hash: string): Promise<ScanResult> {
    const fighters = this.readAll();
    const existing = fighters.find((f) => f.qrHash === hash);
    if (existing) {
      return { fighter: cloneOwned(existing), isNew: false };
    }

    const generated = generateFighter(hash, this.secret);
    const owned: OwnedFighter = {
      ...generated,
      id: `local-${hash.slice(0, 16)}`,
      playerId: LOCAL_PLAYER_ID,
      qrHash: hash,
      level: 1,
      xp: 0,
    };
    fighters.push(owned);
    this.writeAll(fighters);
    return { fighter: cloneOwned(owned), isNew: true };
  }

  async remove(id: string): Promise<void> {
    const fighters = this.readAll().filter((f) => f.id !== id);
    this.writeAll(fighters);
  }

  async recordBattleResult(id: string, outcome: BattleOutcome): Promise<BattleXpResult> {
    const fighters = this.readAll();
    const target = fighters.find((f) => f.id === id);
    if (!target) {
      throw new Error(`Fighter not found: ${id}`);
    }

    const gainedXp = outcome === 'win' ? XP_WIN : outcome === 'loss' ? XP_LOSS : XP_DRAW;
    const oldLevel = target.level;
    const oldStats = statsAtLevel(target, oldLevel);
    const updated = applyXp(target.level, target.xp, gainedXp);

    target.level = updated.level;
    target.xp = updated.xp;
    const newStats = statsAtLevel(target, target.level);

    this.writeAll(fighters);

    return {
      fighter: cloneOwned(target),
      gainedXp,
      oldLevel,
      newLevel: target.level,
      oldStats,
      newStats,
    };
  }
}

export function generateRandomCpuFighter(seedNumber: number): Fighter {
  const hash = qrHash(`qrf-cpu-opponent-${seedNumber}`);
  return generateFighter(hash, DEV_GEN_SECRET);
}
