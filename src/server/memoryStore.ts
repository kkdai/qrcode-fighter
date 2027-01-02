import { SAMPLE_QR_HASH } from '../gen/generate.ts';
import { applyXp, statsAtLevel, XP_DRAW, XP_LOSS, XP_WIN } from '../gen/growth.ts';
import type { Fighter, OwnedFighter } from '../gen/types.ts';
import { clampPlayerCpuSkill } from '../sim/index.ts';
import {
  DAILY_MIN_BALANCE,
  MATCH_TTL_MS,
  MAX_ACTIVE_MATCHES_PER_PLAYER,
  MAX_COLLECTION_SIZE,
  SIGNUP_BONUS,
  StoreError,
  TRANSFER_TTL_MS,
  taipeiDateString,
} from './store.ts';
import type {
  LedgerEntry,
  MatchMode,
  MatchRecord,
  MatchSettledResult,
  PlayerRecord,
  Store,
  TransferRecord,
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
  private readonly rescanGrants = new Map<string, { freeRescan: boolean; epoch: number }>(); // `${playerId}:${qrHash}`
  private readonly transfers = new Map<string, TransferRecord>(); // codeHash -> record
  private readonly activeFighterTransfer = new Map<string, string>(); // `${playerId}:${fighterId}` -> codeHash
  private readonly matches = new Map<string, MatchRecord>(); // matchId -> record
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
    if (entries.some((e) => e.idempotencyKey === idempotencyKey)) {
      throw new Error(`Refusing to overwrite existing ledger entry: ${idempotencyKey}`);
    }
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
    nowMs: number;
  }): Promise<PlayerRecord> {
    return this.withLock(`player:${params.playerId}`, () => {
      const player: PlayerRecord = {
        playerId: params.playerId,
        tokenHash: params.tokenHash,
        createdAt: params.nowMs,
        balanceCache: 0,
        fighterCount: 0,
        activeMatches: [],
        cpuSkill: 0,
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
    isNew: boolean;
    balance: number;
  }> {
    return this.withLock(`player:${params.playerId}`, () => {
      let balance = this.ensureDailyGrant(params.playerId, params.nowMs);
      const list = this.fighters.get(params.playerId) ?? [];

      // Already owned -> return existing, no charge
      const existing = list.find((f) => f.qrHash === params.qrHash);
      if (existing) {
        return { fighter: cloneFighter(existing), charged: false, isNew: false, balance };
      }

      if (list.length >= MAX_COLLECTION_SIZE) {
        throw new StoreError('collection_full', 409);
      }

      const isSampleQr = params.qrHash === SAMPLE_QR_HASH;
      const grantKey = `${params.playerId}:${params.qrHash}`;
      const existingGrant = this.rescanGrants.get(grantKey);
      const legacyConsumeKey = `scan:${params.playerId}:${params.qrHash}`;
      let freeRescan = false;
      let epoch = 0;

      if (existingGrant) {
        freeRescan = existingGrant.freeRescan;
        epoch = existingGrant.epoch;
      } else if (this.hasIdempotencyKey(params.playerId, legacyConsumeKey)) {
        // Legacy account (pre-rescan_grants) already paid for this QR -> free rescan, never overwrite ledger
        freeRescan = true;
        epoch = 0;
        this.rescanGrants.set(grantKey, { freeRescan: true, epoch: 0 });
      }

      let charged = false;

      if (!isSampleQr && !freeRescan) {
        if (balance < 1) {
          throw new StoreError('insufficient_scans', 402);
        }
        const consumeKey =
          epoch === 0
            ? legacyConsumeKey
            : `scan:${params.playerId}:${params.qrHash}:${epoch}`;
        this.appendLedger(params.playerId, 'consume', -1, consumeKey, params.nowMs);
        balance = this.computeBalance(params.playerId);
        this.rescanGrants.set(grantKey, { freeRescan: true, epoch });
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

      return { fighter: cloneFighter(owned), charged, isNew: true, balance };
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
      const oldCode = this.activeFighterTransfer.get(`${playerId}:${fighterId}`);
      if (oldCode) {
        this.transfers.delete(oldCode);
        this.activeFighterTransfer.delete(`${playerId}:${fighterId}`);
      }
      return true;
    });
  }

  async getFighter(playerId: string, fighterId: string): Promise<OwnedFighter | null> {
    const list = this.fighters.get(playerId) ?? [];
    const found = list.find((f) => f.id === fighterId);
    return found ? cloneFighter(found) : null;
  }

  async createMatchRecord(params: {
    matchId: string;
    playerId: string;
    fighterId: string;
    mode: MatchMode;
    seed: number;
    cpuFighter: Fighter;
    cpuLevel?: number;
    useCpuSkill?: boolean;
    ranked?: boolean;
    singleSpecial?: boolean;
    signatureRule?: 1 | 2 | 3;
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
      const cpuLevel = params.mode === 'fair' ? 15 : (params.cpuLevel ?? level);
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
            level: cpuLevel,
          },
        ],
        createdAt: params.nowMs,
        expiresAt,
        settledResult: null,
        ...(params.useCpuSkill
          ? {
              cpuSkill: clampPlayerCpuSkill(player.cpuSkill ?? 0),
              ranked: params.ranked ?? true,
            }
          : {}),
        ...(params.singleSpecial ? { singleSpecial: true } : {}),
        ...(params.singleSpecial && (params.signatureRule === 2 || params.signatureRule === 3)
          ? { signatureRule: params.signatureRule }
          : {}),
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

      const player = this.players.get(params.playerId);
      let cpuSkillUpdate: { old: number; new: number } | undefined;
      if (rec.cpuSkill !== undefined && player) {
        const oldSkill = clampPlayerCpuSkill(player.cpuSkill ?? 0);
        if (rec.ranked === true) {
          const delta = params.outcome === 'win' ? 1 : params.outcome === 'loss' ? -1 : 0;
          const newSkill = clampPlayerCpuSkill(oldSkill + delta);
          player.cpuSkill = newSkill;
          cpuSkillUpdate = { old: oldSkill, new: newSkill };
        } else {
          cpuSkillUpdate = { old: oldSkill, new: oldSkill };
        }
      }

      const settled: MatchSettledResult = {
        outcome: params.outcome,
        gainedXp,
        oldLevel,
        newLevel: target.level,
        oldStats,
        newStats,
        fighter: cloneFighter(target),
        ...(cpuSkillUpdate !== undefined ? { cpuSkill: cpuSkillUpdate } : {}),
      };
      rec.settledResult = settled;
      if (player) {
        player.activeMatches = player.activeMatches.filter(
          (m) => m.matchId !== params.matchId && m.expiresAt > params.nowMs,
        );
      }
      return structuredClone(settled);
    });
  }

  async createTransferCode(params: {
    playerId: string;
    fighterId: string;
    codeHash: string;
    nowMs: number;
  }): Promise<{ expiresAt: number }> {
    return this.withLock('transfers', () => {
      const list = this.fighters.get(params.playerId) ?? [];
      const target = list.find((f) => f.id === params.fighterId);
      if (!target) {
        throw new StoreError('fighter_not_found', 404);
      }

      const key = `${params.playerId}:${params.fighterId}`;
      const prevHash = this.activeFighterTransfer.get(key);
      if (prevHash) {
        this.transfers.delete(prevHash);
      }

      const expiresAt = params.nowMs + TRANSFER_TTL_MS;
      this.transfers.set(params.codeHash, {
        codeHash: params.codeHash,
        fromPlayerId: params.playerId,
        fighterId: params.fighterId,
        qrHash: target.qrHash,
        createdAt: params.nowMs,
        expiresAt,
        redeemedBy: null,
      });
      this.activeFighterTransfer.set(key, params.codeHash);
      return { expiresAt };
    });
  }

  async redeemTransferCode(params: {
    toPlayerId: string;
    codeHash: string;
    nowMs: number;
  }): Promise<{ fighter: OwnedFighter }> {
    return this.withLock('transfers', () => {
      const rec = this.transfers.get(params.codeHash);
      if (!rec) {
        throw new StoreError('transfer_not_found', 404);
      }
      if (rec.redeemedBy !== null) {
        throw new StoreError('transfer_already_redeemed', 409);
      }
      if (params.nowMs > rec.expiresAt) {
        throw new StoreError('transfer_expired', 410);
      }
      if (rec.fromPlayerId === params.toPlayerId) {
        throw new StoreError('cannot_redeem_own_transfer', 400);
      }

      const fromList = this.fighters.get(rec.fromPlayerId) ?? [];
      const fighterIdx = fromList.findIndex((f) => f.id === rec.fighterId);
      if (fighterIdx < 0) {
        throw new StoreError('fighter_not_found', 404);
      }

      const toList = this.fighters.get(params.toPlayerId) ?? [];
      if (toList.some((f) => f.qrHash === rec.qrHash)) {
        // Target already owns same qrHash: reject, code NOT invalidated
        throw new StoreError('already_owned', 409);
      }
      if (toList.length >= MAX_COLLECTION_SIZE) {
        // Target collection full: reject, code NOT invalidated
        throw new StoreError('collection_full', 409);
      }

      // Move fighter atomically from source to target
      const [sourceFighter] = fromList.splice(fighterIdx, 1);
      this.fighters.set(rec.fromPlayerId, fromList);
      const fromPlayer = this.players.get(rec.fromPlayerId);
      if (fromPlayer) fromPlayer.fighterCount = fromList.length;

      // Clear source's free-rescan grant & increment epoch so source pays -1 if rescanning original QR
      const fromGrantKey = `${rec.fromPlayerId}:${rec.qrHash}`;
      const prevFromGrant = this.rescanGrants.get(fromGrantKey) ?? { freeRescan: false, epoch: 0 };
      this.rescanGrants.set(fromGrantKey, { freeRescan: false, epoch: prevFromGrant.epoch + 1 });

      // Ensure target also pays -1 if they later delete & rescan this QR (even if target had a legacy scan)
      const toGrantKey = `${params.toPlayerId}:${rec.qrHash}`;
      const prevToGrant = this.rescanGrants.get(toGrantKey) ?? { freeRescan: false, epoch: 0 };
      this.rescanGrants.set(toGrantKey, { freeRescan: false, epoch: prevToGrant.epoch + 1 });

      const moved: OwnedFighter = {
        ...cloneFighter(sourceFighter!),
        playerId: params.toPlayerId,
      };
      toList.push(moved);
      this.fighters.set(params.toPlayerId, toList);
      const toPlayer = this.players.get(params.toPlayerId);
      if (toPlayer) toPlayer.fighterCount = toList.length;

      rec.redeemedBy = params.toPlayerId;
      this.activeFighterTransfer.delete(`${rec.fromPlayerId}:${rec.fighterId}`);

      return { fighter: cloneFighter(moved) };
    });
  }

  async getLedgerSum(playerId: string): Promise<number> {
    return this.withLock(`player:${playerId}`, () => this.computeBalance(playerId));
  }

  /**
   * Test helper: seed a legacy (69b073a) account that has scan:<pid>:<qrHash> in ledger
   * and an owned fighter, with NO rescan_grants entry.
   */
  seedLegacyPlayerWithScan(params: {
    playerId: string;
    tokenHash: string;
    qrHash: string;
    fighterId: string;
    generatedFighter: Fighter;
    nowMs: number;
  }): void {
    const signupKey = `signup:${params.playerId}`;
    const scanKey = `scan:${params.playerId}:${params.qrHash}`;
    this.players.set(params.playerId, {
      playerId: params.playerId,
      tokenHash: params.tokenHash,
      createdAt: params.nowMs,
      balanceCache: SIGNUP_BONUS - 1,
      fighterCount: 1,
      activeMatches: [],
    });
    this.tokenIndex.set(params.tokenHash, params.playerId);
    this.ledgers.set(params.playerId, [
      {
        id: signupKey,
        playerId: params.playerId,
        type: 'signup',
        delta: SIGNUP_BONUS,
        idempotencyKey: signupKey,
        createdAt: params.nowMs,
      },
      {
        id: scanKey,
        playerId: params.playerId,
        type: 'consume',
        delta: -1,
        idempotencyKey: scanKey,
        createdAt: params.nowMs,
      },
    ]);
    this.fighters.set(params.playerId, [
      {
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
      },
    ]);
  }
}
