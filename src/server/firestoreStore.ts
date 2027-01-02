import { Firestore } from '@google-cloud/firestore';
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

function sanitizeOwnedFighter(
  raw: OwnedFighter & { activeTransferCodeHash?: string },
): OwnedFighter {
  const { activeTransferCodeHash: _drop, ...clean } = raw;
  return clean;
}

export class FirestoreStore implements Store {
  private readonly db: Firestore;

  constructor(firestore?: Firestore, databaseId?: string) {
    const dbId = databaseId ?? process.env.FIRESTORE_DATABASE;
    this.db = firestore ?? new Firestore(dbId ? { databaseId: dbId } : undefined);
  }

  private playerRef(playerId: string) {
    return this.db.collection('players').doc(playerId);
  }

  private ledgerCol(playerId: string) {
    return this.playerRef(playerId).collection('ledger');
  }

  private fightersCol(playerId: string) {
    return this.playerRef(playerId).collection('fighters');
  }

  private rescanGrantsCol(playerId: string) {
    return this.playerRef(playerId).collection('rescan_grants');
  }

  private transfersCol() {
    return this.db.collection('transfers');
  }

  private matchesCol() {
    return this.db.collection('matches');
  }

  async createPlayer(params: {
    playerId: string;
    tokenHash: string;
    nowMs: number;
  }): Promise<PlayerRecord> {
    const dateStr = taipeiDateString(params.nowMs);
    const playerRef = this.playerRef(params.playerId);
    const tokenRef = this.db.collection('tokens').doc(params.tokenHash);
    const signupKey = `signup:${params.playerId}`;
    const dailyKey = `daily:${params.playerId}:${dateStr}`;
    const ledgerRef = this.ledgerCol(params.playerId).doc(signupKey);
    const dailyRef = this.ledgerCol(params.playerId).doc(dailyKey);

    return this.db.runTransaction(async (tx) => {
      const player: PlayerRecord = {
        playerId: params.playerId,
        tokenHash: params.tokenHash,
        createdAt: params.nowMs,
        balanceCache: SIGNUP_BONUS,
        fighterCount: 0,
        activeMatches: [],
        cpuSkill: 0,
      };
      const entry: LedgerEntry = {
        id: signupKey,
        playerId: params.playerId,
        type: 'signup',
        delta: SIGNUP_BONUS,
        idempotencyKey: signupKey,
        createdAt: params.nowMs,
      };
      const dailyEntry: LedgerEntry = {
        id: dailyKey,
        playerId: params.playerId,
        type: 'daily',
        delta: 0,
        idempotencyKey: dailyKey,
        createdAt: params.nowMs,
      };

      tx.set(playerRef, player);
      tx.set(tokenRef, { playerId: params.playerId, createdAt: params.nowMs });
      tx.set(ledgerRef, entry);
      tx.set(dailyRef, dailyEntry);

      return player;
    });
  }

  async findPlayerByTokenHash(tokenHash: string): Promise<PlayerRecord | null> {
    const tokenSnap = await this.db.collection('tokens').doc(tokenHash).get();
    if (!tokenSnap.exists) return null;
    const playerId = tokenSnap.data()?.playerId as string | undefined;
    if (!playerId) return null;
    const playerSnap = await this.playerRef(playerId).get();
    if (!playerSnap.exists) return null;
    return playerSnap.data() as PlayerRecord;
  }

  async getMe(playerId: string, nowMs: number): Promise<{
    playerId: string;
    balance: number;
    fighters: OwnedFighter[];
  }> {
    const dateStr = taipeiDateString(nowMs);
    const dailyKey = `daily:${playerId}:${dateStr}`;
    const playerRef = this.playerRef(playerId);
    const dailyRef = this.ledgerCol(playerId).doc(dailyKey);

    // O(1) transaction: only reads playerRef + dailyRef (never scans full ledger)
    const balance = await this.db.runTransaction(async (tx) => {
      const [playerSnap, dailySnap] = await Promise.all([
        tx.get(playerRef),
        tx.get(dailyRef),
      ]);
      const pData = playerSnap.exists ? (playerSnap.data() as Partial<PlayerRecord>) : {};
      let bal = pData.balanceCache ?? 0;

      if (!dailySnap.exists) {
        const delta = Math.max(0, DAILY_MIN_BALANCE - bal);
        const entry: LedgerEntry = {
          id: dailyKey,
          playerId,
          type: 'daily',
          delta,
          idempotencyKey: dailyKey,
          createdAt: nowMs,
        };
        bal += delta;
        tx.set(dailyRef, entry);
        tx.set(playerRef, { balanceCache: bal }, { merge: true });
      }
      return bal;
    });

    const fightersSnap = await this.fightersCol(playerId).get();
    const fighters = fightersSnap.docs.map((d) =>
      sanitizeOwnedFighter(d.data() as OwnedFighter & { activeTransferCodeHash?: string }),
    );
    return { playerId, balance, fighters };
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
    const dateStr = taipeiDateString(params.nowMs);
    const dailyKey = `daily:${params.playerId}:${dateStr}`;
    const legacyConsumeKey = `scan:${params.playerId}:${params.qrHash}`;
    const playerRef = this.playerRef(params.playerId);
    const dailyRef = this.ledgerCol(params.playerId).doc(dailyKey);
    const legacyConsumeRef = this.ledgerCol(params.playerId).doc(legacyConsumeKey);
    const grantRef = this.rescanGrantsCol(params.playerId).doc(params.qrHash);
    const fighterRef = this.fightersCol(params.playerId).doc(params.fighterId);

    // O(1) transaction: single-document reads only
    return this.db.runTransaction(async (tx) => {
      const [playerSnap, dailySnap, grantSnap, legacyConsumeSnap, fighterSnap] = await Promise.all([
        tx.get(playerRef),
        tx.get(dailyRef),
        tx.get(grantRef),
        tx.get(legacyConsumeRef),
        tx.get(fighterRef),
      ]);

      const pData = playerSnap.exists ? (playerSnap.data() as Partial<PlayerRecord>) : {};
      let balance = pData.balanceCache ?? 0;
      const fighterCount = pData.fighterCount ?? 0;

      if (!dailySnap.exists) {
        const delta = Math.max(0, DAILY_MIN_BALANCE - balance);
        tx.create(dailyRef, {
          id: dailyKey,
          playerId: params.playerId,
          type: 'daily',
          delta,
          idempotencyKey: dailyKey,
          createdAt: params.nowMs,
        } satisfies LedgerEntry);
        balance += delta;
      }

      if (fighterSnap.exists) {
        const existing = sanitizeOwnedFighter(
          fighterSnap.data() as OwnedFighter & { activeTransferCodeHash?: string },
        );
        if (!dailySnap.exists) {
          tx.set(playerRef, { balanceCache: balance }, { merge: true });
        }
        return { fighter: existing, charged: false, isNew: false, balance };
      }

      if (fighterCount >= MAX_COLLECTION_SIZE) {
        throw new StoreError('collection_full', 409);
      }

      let freeRescan = false;
      let epoch = 0;
      let backfillGrant = false;
      if (grantSnap.exists) {
        const grantData = grantSnap.data() as { freeRescan?: boolean; epoch?: number };
        freeRescan = Boolean(grantData.freeRescan);
        epoch = grantData.epoch ?? 0;
      } else if (legacyConsumeSnap.exists) {
        // Legacy account (pre-rescan_grants) already paid for this QR -> free rescan, never overwrite ledger
        freeRescan = true;
        epoch = 0;
        backfillGrant = true;
      }

      const isSampleQr = params.qrHash === SAMPLE_QR_HASH;
      let charged = false;
      if (!isSampleQr && !freeRescan) {
        if (balance < 1) {
          throw new StoreError('insufficient_scans', 402);
        }
        const consumeKey =
          epoch === 0
            ? legacyConsumeKey
            : `scan:${params.playerId}:${params.qrHash}:${epoch}`;
        const consumeRef = this.ledgerCol(params.playerId).doc(consumeKey);
        // tx.create guarantees append-only ledger (never overwrites an existing ledger doc)
        tx.create(consumeRef, {
          id: consumeKey,
          playerId: params.playerId,
          type: 'consume',
          delta: -1,
          idempotencyKey: consumeKey,
          createdAt: params.nowMs,
        } satisfies LedgerEntry);
        tx.set(grantRef, { freeRescan: true, epoch });
        balance -= 1;
        charged = true;
      } else if (backfillGrant) {
        tx.set(grantRef, { freeRescan: true, epoch: 0 });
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

      tx.set(fighterRef, owned);
      tx.set(
        playerRef,
        { balanceCache: balance, fighterCount: fighterCount + 1 },
        { merge: true },
      );

      return { fighter: owned, charged, isNew: true, balance };
    });
  }

  async deleteFighter(playerId: string, fighterId: string): Promise<boolean> {
    const playerRef = this.playerRef(playerId);
    const fighterRef = this.fightersCol(playerId).doc(fighterId);
    return this.db.runTransaction(async (tx) => {
      const [playerSnap, fighterSnap] = await Promise.all([
        tx.get(playerRef),
        tx.get(fighterRef),
      ]);
      if (!fighterSnap.exists) return false;
      const fData = fighterSnap.data() as OwnedFighter & { activeTransferCodeHash?: string };
      if (fData.activeTransferCodeHash) {
        tx.delete(this.transfersCol().doc(fData.activeTransferCodeHash));
      }
      const pData = playerSnap.exists ? (playerSnap.data() as Partial<PlayerRecord>) : {};
      const nextCount = Math.max(0, (pData.fighterCount ?? 1) - 1);
      tx.delete(fighterRef);
      tx.set(playerRef, { fighterCount: nextCount }, { merge: true });
      return true;
    });
  }

  async getFighter(playerId: string, fighterId: string): Promise<OwnedFighter | null> {
    const snap = await this.fightersCol(playerId).doc(fighterId).get();
    if (!snap.exists) return null;
    return sanitizeOwnedFighter(snap.data() as OwnedFighter & { activeTransferCodeHash?: string });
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
    const playerRef = this.playerRef(params.playerId);
    const fighterRef = this.fightersCol(params.playerId).doc(params.fighterId);
    const matchRef = this.matchesCol().doc(params.matchId);

    return this.db.runTransaction(async (tx) => {
      const [playerSnap, fighterSnap] = await Promise.all([
        tx.get(playerRef),
        tx.get(fighterRef),
      ]);

      if (!fighterSnap.exists || !playerSnap.exists) {
        throw new StoreError('fighter_not_found', 404);
      }

      const playerData = playerSnap.data() as Partial<PlayerRecord>;
      const activeMatches = (playerData.activeMatches ?? []).filter(
        (m) => m.expiresAt > params.nowMs,
      );
      activeMatches.sort((a, b) => a.expiresAt - b.expiresAt);
      const evictedIds: string[] = [];
      while (activeMatches.length >= MAX_ACTIVE_MATCHES_PER_PLAYER) {
        const evicted = activeMatches.shift();
        if (evicted) evictedIds.push(evicted.matchId);
      }

      const playerFighter = fighterSnap.data() as OwnedFighter;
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
              cpuSkill: clampPlayerCpuSkill(playerData.cpuSkill ?? 0),
              ranked: params.ranked ?? true,
            }
          : {}),
        ...(params.singleSpecial ? { singleSpecial: true } : {}),
        ...(params.singleSpecial && (params.signatureRule === 2 || params.signatureRule === 3)
          ? { signatureRule: params.signatureRule }
          : {}),
      };
      activeMatches.push({ matchId: params.matchId, expiresAt });
      for (const evictedId of evictedIds) {
        tx.delete(this.matchesCol().doc(evictedId));
      }
      tx.set(matchRef, record);
      tx.set(playerRef, { activeMatches }, { merge: true });
      return record;
    });
  }

  async getMatchRecord(playerId: string, matchId: string): Promise<MatchRecord | null> {
    const snap = await this.matchesCol().doc(matchId).get();
    if (!snap.exists) return null;
    const rec = snap.data() as MatchRecord;
    if (rec.playerId !== playerId) return null;
    return rec;
  }

  async settleMatchRecord(params: {
    playerId: string;
    matchId: string;
    outcome: 'win' | 'loss' | 'draw';
    nowMs: number;
  }): Promise<MatchSettledResult> {
    const matchRef = this.matchesCol().doc(params.matchId);

    return this.db.runTransaction(async (tx) => {
      const matchSnap = await tx.get(matchRef);
      if (!matchSnap.exists) {
        throw new StoreError('match_not_found', 404);
      }
      const rec = matchSnap.data() as MatchRecord;
      if (rec.playerId !== params.playerId) {
        throw new StoreError('match_not_found', 404);
      }
      if (rec.settledResult !== null) {
        return rec.settledResult;
      }
      if (params.nowMs > rec.expiresAt) {
        throw new StoreError('match_expired', 410);
      }

      const playerRef = this.playerRef(params.playerId);
      const fighterRef = this.fightersCol(params.playerId).doc(rec.fighterId);
      const [playerSnap, fighterSnap] = await Promise.all([
        tx.get(playerRef),
        tx.get(fighterRef),
      ]);
      if (!fighterSnap.exists) {
        throw new StoreError('fighter_not_found', 404);
      }
      const target = sanitizeOwnedFighter(
        fighterSnap.data() as OwnedFighter & { activeTransferCodeHash?: string },
      );

      const gainedXp =
        params.outcome === 'win' ? XP_WIN : params.outcome === 'loss' ? XP_LOSS : XP_DRAW;
      const oldLevel = target.level;
      const oldStats = statsAtLevel(target, oldLevel);
      const updated = applyXp(target.level, target.xp, gainedXp);
      target.level = updated.level;
      target.xp = updated.xp;
      const newStats = statsAtLevel(target, target.level);

      const playerData = playerSnap.exists ? (playerSnap.data() as Partial<PlayerRecord>) : {};
      const nextActive = (playerData.activeMatches ?? []).filter(
        (m) => m.matchId !== params.matchId && m.expiresAt > params.nowMs,
      );

      const playerUpdate: Partial<PlayerRecord> = { activeMatches: nextActive };
      let cpuSkillUpdate: { old: number; new: number } | undefined;
      if (rec.cpuSkill !== undefined) {
        const oldSkill = clampPlayerCpuSkill(playerData.cpuSkill ?? 0);
        if (rec.ranked === true) {
          const delta = params.outcome === 'win' ? 1 : params.outcome === 'loss' ? -1 : 0;
          const newSkill = clampPlayerCpuSkill(oldSkill + delta);
          playerUpdate.cpuSkill = newSkill;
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
        fighter: target,
        ...(cpuSkillUpdate !== undefined ? { cpuSkill: cpuSkillUpdate } : {}),
      };

      tx.set(fighterRef, { level: target.level, xp: target.xp }, { merge: true });
      tx.set(matchRef, { settledResult: settled }, { merge: true });
      tx.set(playerRef, playerUpdate, { merge: true });
      return settled;
    });
  }

  async createTransferCode(params: {
    playerId: string;
    fighterId: string;
    codeHash: string;
    nowMs: number;
  }): Promise<{ expiresAt: number }> {
    const fighterRef = this.fightersCol(params.playerId).doc(params.fighterId);
    const newTransferRef = this.transfersCol().doc(params.codeHash);

    return this.db.runTransaction(async (tx) => {
      const fighterSnap = await tx.get(fighterRef);
      if (!fighterSnap.exists) {
        throw new StoreError('fighter_not_found', 404);
      }
      const fData = fighterSnap.data() as OwnedFighter & { activeTransferCodeHash?: string };
      if (fData.activeTransferCodeHash && fData.activeTransferCodeHash !== params.codeHash) {
        tx.delete(this.transfersCol().doc(fData.activeTransferCodeHash));
      }

      const expiresAt = params.nowMs + TRANSFER_TTL_MS;
      const rec: TransferRecord = {
        codeHash: params.codeHash,
        fromPlayerId: params.playerId,
        fighterId: params.fighterId,
        qrHash: fData.qrHash,
        createdAt: params.nowMs,
        expiresAt,
        redeemedBy: null,
      };
      tx.set(newTransferRef, rec);
      tx.set(fighterRef, { activeTransferCodeHash: params.codeHash }, { merge: true });
      return { expiresAt };
    });
  }

  async redeemTransferCode(params: {
    toPlayerId: string;
    codeHash: string;
    nowMs: number;
  }): Promise<{ fighter: OwnedFighter }> {
    const transferRef = this.transfersCol().doc(params.codeHash);

    return this.db.runTransaction(async (tx) => {
      const transferSnap = await tx.get(transferRef);
      if (!transferSnap.exists) {
        throw new StoreError('transfer_not_found', 404);
      }
      const rec = transferSnap.data() as TransferRecord;
      if (rec.redeemedBy !== null) {
        throw new StoreError('transfer_already_redeemed', 409);
      }
      if (params.nowMs > rec.expiresAt) {
        throw new StoreError('transfer_expired', 410);
      }
      if (rec.fromPlayerId === params.toPlayerId) {
        throw new StoreError('cannot_redeem_own_transfer', 400);
      }

      const fromPlayerRef = this.playerRef(rec.fromPlayerId);
      const toPlayerRef = this.playerRef(params.toPlayerId);
      const fromFighterRef = this.fightersCol(rec.fromPlayerId).doc(rec.fighterId);
      const toFighterRef = this.fightersCol(params.toPlayerId).doc(rec.fighterId);
      const fromGrantRef = this.rescanGrantsCol(rec.fromPlayerId).doc(rec.qrHash);
      const toGrantRef = this.rescanGrantsCol(params.toPlayerId).doc(rec.qrHash);

      const [
        fromPlayerSnap,
        toPlayerSnap,
        fromFighterSnap,
        toFighterSnap,
        fromGrantSnap,
        toGrantSnap,
      ] = await Promise.all([
        tx.get(fromPlayerRef),
        tx.get(toPlayerRef),
        tx.get(fromFighterRef),
        tx.get(toFighterRef),
        tx.get(fromGrantRef),
        tx.get(toGrantRef),
      ]);

      if (!fromFighterSnap.exists) {
        throw new StoreError('fighter_not_found', 404);
      }
      if (toFighterSnap.exists) {
        throw new StoreError('already_owned', 409);
      }

      const toData = toPlayerSnap.exists ? (toPlayerSnap.data() as Partial<PlayerRecord>) : {};
      const toCount = toData.fighterCount ?? 0;
      if (toCount >= MAX_COLLECTION_SIZE) {
        throw new StoreError('collection_full', 409);
      }

      const fromData = fromPlayerSnap.exists ? (fromPlayerSnap.data() as Partial<PlayerRecord>) : {};
      const fromCount = Math.max(0, (fromData.fighterCount ?? 1) - 1);

      const fromGrantData = fromGrantSnap.exists
        ? (fromGrantSnap.data() as { epoch?: number })
        : {};
      const nextFromEpoch = (fromGrantData.epoch ?? 0) + 1;

      const toGrantData = toGrantSnap.exists
        ? (toGrantSnap.data() as { epoch?: number })
        : {};
      const nextToEpoch = (toGrantData.epoch ?? 0) + 1;

      const cleanSource = sanitizeOwnedFighter(
        fromFighterSnap.data() as OwnedFighter & { activeTransferCodeHash?: string },
      );
      const moved: OwnedFighter = {
        ...cleanSource,
        playerId: params.toPlayerId,
      };

      tx.delete(fromFighterRef);
      tx.set(fromPlayerRef, { fighterCount: fromCount }, { merge: true });
      tx.set(fromGrantRef, { freeRescan: false, epoch: nextFromEpoch });

      tx.set(toFighterRef, moved);
      tx.set(toPlayerRef, { fighterCount: toCount + 1 }, { merge: true });
      tx.set(toGrantRef, { freeRescan: false, epoch: nextToEpoch });
      tx.set(transferRef, { redeemedBy: params.toPlayerId }, { merge: true });

      return { fighter: moved };
    });
  }

  async getLedgerSum(playerId: string): Promise<number> {
    const snap = await this.ledgerCol(playerId).get();
    let sum = 0;
    for (const doc of snap.docs) {
      sum += (doc.data().delta as number) ?? 0;
    }
    return sum;
  }
}
