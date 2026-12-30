import { applyXp, statsAtLevel, XP_DRAW, XP_LOSS, XP_WIN } from '../gen/growth.ts';
import type { Fighter, OwnedFighter } from '../gen/types.ts';
import {
  DAILY_MIN_BALANCE,
  MATCH_TTL_MS,
  MAX_ACTIVE_MATCHES_PER_PLAYER,
  MAX_COLLECTION_SIZE,
  MAX_SIGNUPS_PER_IP_PER_DAY,
  SIGNUP_BONUS,
  StoreError,
  taipeiDateString,
} from './store.ts';
import type {
  LedgerEntry,
  MatchMode,
  MatchRecord,
  MatchSettledResult,
  PlayerRecord,
  Store,
} from './store.ts';

function cloneFighter(f: OwnedFighter): OwnedFighter {
  return {
    ...f,
    moves: [f.moves[0], f.moves[1], f.moves[2]],
    base: { ...f.base },
  };
}

export class MemoryStore implements Store {
  private readonly players = new Map<string, PlayerRecord>();
  private readonly tokenIndex = new Map<string, string>(); // tokenHash -> playerId
  private readonly ledgers = new Map<string, LedgerEntry[]>(); // playerId -> entries
  private readonly fighters = new Map<string, OwnedFighter[]>(); // playerId -> owned fighters
  private readonly matches = new Map<string, MatchRecord>(); // matchId -> record
  private readonly ipSignups = new Map<string, number>(); // `${ipHash}:${date}` -> count
  private readonly locks = new Map<string, Promise<void>>();
  private ledgerSeq = 0;

  private async withLock<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    const chained = prev.then(() => next);
    this.locks.set(key, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === chained) {
        this.locks.delete(key);
      }
    }
  }

  private computeBalance(playerId: string): number {
    const entries = this.ledgers.get(playerId) ?? [];
    let sum = 0;
    for (const e of entries) sum += e.delta;
    return sum;
  }

  private hasIdempotencyKey(playerId: string, key: string): boolean {
    const entries = this.ledgers.get(playerId) ?? [];
    return entries.some((e) => e.idempotencyKey === key);
  }

  private appendLedger(
    playerId: string,
    type: LedgerEntry['type'],
    delta: number,
    idempotencyKey: string,
    nowMs: number,
  ): void {
    const entries = this.ledgers.get(playerId) ?? [];
    this.ledgerSeq += 1;
    entries.push({
      id: `l_${this.ledgerSeq}`,
      playerId,
      type,
      delta,
      idempotencyKey,
      createdAt: nowMs,
    });
    this.ledgers.set(playerId, entries);
    const p = this.players.get(playerId);
    if (p) {
      p.balanceCache = this.computeBalance(playerId);
    }
  }

  private ensureDailyGrant(playerId: string, nowMs: number): number {
    const dateStr = taipeiDateString(nowMs);
    const key = `daily:${playerId}:${dateStr}`;
    let balance = this.computeBalance(playerId);
    if (!this.hasIdempotencyKey(playerId, key)) {
      const delta = Math.max(0, DAILY_MIN_BALANCE - balance);
      this.appendLedger(playerId, 'daily', delta, key, nowMs);
      balance = this.computeBalance(playerId);
    }
    return balance;
  }

  async createPlayer(params: {
    playerId: string;
    tokenHash: string;
    ipHash: string;
    nowMs: number;
  }): Promise<PlayerRecord> {
    const dateStr = taipeiDateString(params.nowMs);
    const rateKey = `${params.ipHash}:${dateStr}`;

    return this.withLock(`ip:${rateKey}`, () => {
      const count = this.ipSignups.get(rateKey) ?? 0;
      if (count >= MAX_SIGNUPS_PER_IP_PER_DAY) {
        throw new StoreError('signup_rate_limited', 429);
      }
      this.ipSignups.set(rateKey, count + 1);

      const player: PlayerRecord = {
        playerId: params.playerId,
        tokenHash: params.tokenHash,
        createdAt: params.nowMs,
        balanceCache: 0,
        fighterCount: 0,
        activeMatches: [],
      };
      this.players.set(params.playerId, player);
      this.tokenIndex.set(params.tokenHash, params.playerId);
      this.ledgers.set(params.playerId, []);
      this.fighters.set(params.playerId, []);

      this.appendLedger(
        params.playerId,
        'signup',
        SIGNUP_BONUS,
        `signup:${params.playerId}`,
        params.nowMs,
      );
      this.ensureDailyGrant(params.playerId, params.nowMs);

      return { ...player };
    });
  }

  async findPlayerByTokenHash(tokenHash: string): Promise<PlayerRecord | null> {
    const pid = this.tokenIndex.get(tokenHash);
    if (!pid) return null;
    const p = this.players.get(pid);
    return p ? { ...p } : null;
  }

  async getMe(playerId: string, nowMs: number): Promise<{
    playerId: string;
    balance: number;
    fighters: OwnedFighter[];
  }> {
    return this.withLock(`player:${playerId}`, () => {
      const balance = this.ensureDailyGrant(playerId, nowMs);
      const list = (this.fighters.get(playerId) ?? []).map(cloneFighter);
      return { playerId, balance, fighters: list };
    });
  }

  async scanQr(params: {
    playerId: string;
    qrHash: string;
    fighterId: string;
    generatedFighter: Fighter;
    nowMs: number;
  }): Promise<{
    fighter: OwnedFighter;
    charged: boolean;
    balance: number;
  }> {
    return this.withLock(`player:${params.playerId}`, () => {
      let balance = this.ensureDailyGrant(params.playerId, params.nowMs);
      const list = this.fighters.get(params.playerId) ?? [];

      // Already owned -> return existing, no charge
      const existing = list.find((f) => f.qrHash === params.qrHash);
      if (existing) {
        return { fighter: cloneFighter(existing), charged: false, balance };
      }

      if (list.length >= MAX_COLLECTION_SIZE) {
        throw new StoreError('collection_full', 409);
      }

      const consumeKey = `scan:${params.playerId}:${params.qrHash}`;
      const alreadyConsumed = this.hasIdempotencyKey(params.playerId, consumeKey);
      let charged = false;

      if (!alreadyConsumed) {
        if (balance < 1) {
          throw new StoreError('insufficient_scans', 402);
        }
        this.appendLedger(params.playerId, 'consume', -1, consumeKey, params.nowMs);
        balance = this.computeBalance(params.playerId);
        charged = true;
      }

      const owned: OwnedFighter = {
        ...params.generatedFighter,
        moves: [
          params.generatedFighter.moves[0],
          params.generatedFighter.moves[1],
          params.generatedFighter.moves[2],
        ],
        base: { ...params.generatedFighter.base },
        id: params.fighterId,
        playerId: params.playerId,
        qrHash: params.qrHash,
        level: 1,
        xp: 0,
      };
      list.push(owned);
      this.fighters.set(params.playerId, list);
      const p = this.players.get(params.playerId);
      if (p) p.fighterCount = list.length;

      return { fighter: cloneFighter(owned), charged, balance };
    });
  }

  async deleteFighter(playerId: string, fighterId: string): Promise<boolean> {
    return this.withLock(`player:${playerId}`, () => {
      const list = this.fighters.get(playerId) ?? [];
      const next = list.filter((f) => f.id !== fighterId);
      if (next.length === list.length) return false;
      this.fighters.set(playerId, next);
      const p = this.players.get(playerId);
      if (p) p.fighterCount = next.length;
      return true;
    });
  }

  async createMatchRecord(params: {
    matchId: string;
    playerId: string;
    fighterId: string;
    mode: MatchMode;
    seed: number;
    cpuFighter: Fighter;
    nowMs: number;
  }): Promise<MatchRecord> {
    return this.withLock(`player:${params.playerId}`, () => {
      const list = this.fighters.get(params.playerId) ?? [];
      const playerFighter = list.find((f) => f.id === params.fighterId);
      if (!playerFighter) {
        throw new StoreError('fighter_not_found', 404);
      }

      const player = this.players.get(params.playerId);
      if (!player) {
        throw new StoreError('fighter_not_found', 404);
      }

      // Prune expired entries; if still at cap (3), evict the oldest unsettled match
      const activeMatches = player.activeMatches.filter((m) => m.expiresAt > params.nowMs);
      activeMatches.sort((a, b) => a.expiresAt - b.expiresAt);
      while (activeMatches.length >= MAX_ACTIVE_MATCHES_PER_PLAYER) {
        const evicted = activeMatches.shift();
        if (evicted) {
          this.matches.delete(evicted.matchId);
        }
      }

      const level = params.mode === 'fair' ? 15 : playerFighter.level;
      const expiresAt = params.nowMs + MATCH_TTL_MS;
      const record: MatchRecord = {
        matchId: params.matchId,
        playerId: params.playerId,
        fighterId: params.fighterId,
        mode: params.mode,
        seed: params.seed,
        fighters: [
          {
            fighter: {
              ruleVersion: playerFighter.ruleVersion,
              characterId: playerFighter.characterId,
              paletteId: playerFighter.paletteId,
              moves: [...playerFighter.moves],
              base: { ...playerFighter.base },
              growthId: playerFighter.growthId,
            },
            level,
          },
          {
            fighter: {
              ruleVersion: params.cpuFighter.ruleVersion,
              characterId: params.cpuFighter.characterId,
              paletteId: params.cpuFighter.paletteId,
              moves: [...params.cpuFighter.moves],
              base: { ...params.cpuFighter.base },
              growthId: params.cpuFighter.growthId,
            },
            level,
          },
        ],
        createdAt: params.nowMs,
        expiresAt,
        settledResult: null,
      };
      activeMatches.push({ matchId: params.matchId, expiresAt });
      player.activeMatches = activeMatches;
      this.matches.set(params.matchId, record);
      return structuredClone(record);
    });
  }

  async getMatchRecord(playerId: string, matchId: string): Promise<MatchRecord | null> {
    const rec = this.matches.get(matchId);
    if (!rec || rec.playerId !== playerId) return null;
    return structuredClone(rec);
  }

  async settleMatchRecord(params: {
    playerId: string;
    matchId: string;
    outcome: 'win' | 'loss' | 'draw';
    nowMs: number;
  }): Promise<MatchSettledResult> {
    return this.withLock(`player:${params.playerId}`, () => {
      const rec = this.matches.get(params.matchId);
      if (!rec || rec.playerId !== params.playerId) {
        throw new StoreError('match_not_found', 404);
      }
      if (rec.settledResult !== null) {
        return structuredClone(rec.settledResult);
      }
      if (params.nowMs > rec.expiresAt) {
        throw new StoreError('match_expired', 410);
      }

      const list = this.fighters.get(params.playerId) ?? [];
      const target = list.find((f) => f.id === rec.fighterId);
      if (!target) {
        throw new StoreError('fighter_not_found', 404);
      }

      const gainedXp =
        params.outcome === 'win' ? XP_WIN : params.outcome === 'loss' ? XP_LOSS : XP_DRAW;
      const oldLevel = target.level;
      const oldStats = statsAtLevel(target, oldLevel);
      const updated = applyXp(target.level, target.xp, gainedXp);
      target.level = updated.level;
      target.xp = updated.xp;
      const newStats = statsAtLevel(target, target.level);

      const settled: MatchSettledResult = {
        outcome: params.outcome,
        gainedXp,
        oldLevel,
        newLevel: target.level,
        oldStats,
        newStats,
        fighter: cloneFighter(target),
      };
      rec.settledResult = settled;
      const player = this.players.get(params.playerId);
      if (player) {
        player.activeMatches = player.activeMatches.filter(
          (m) => m.matchId !== params.matchId && m.expiresAt > params.nowMs,
        );
      }
      return structuredClone(settled);
    });
  }

  async getLedgerSum(playerId: string): Promise<number> {
    return this.withLock(`player:${playerId}`, () => this.computeBalance(playerId));
  }
}
