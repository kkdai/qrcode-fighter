import { Firestore } from '@google-cloud/firestore';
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

export class FirestoreStore implements Store {
  private readonly db: Firestore;

  constructor(firestore?: Firestore) {
    this.db = firestore ?? new Firestore();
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

  private matchesCol() {
    return this.db.collection('matches');
  }

  async createPlayer(params: {
    playerId: string;
    tokenHash: string;
    ipHash: string;
    nowMs: number;
  }): Promise<PlayerRecord> {
    const dateStr = taipeiDateString(params.nowMs);
    const rateRef = this.db.collection('ip_signups').doc(`${params.ipHash}_${dateStr}`);
    const playerRef = this.playerRef(params.playerId);
    const tokenRef = this.db.collection('tokens').doc(params.tokenHash);
    const signupKey = `signup:${params.playerId}`;
    const dailyKey = `daily:${params.playerId}:${dateStr}`;
    const ledgerRef = this.ledgerCol(params.playerId).doc(signupKey);
    const dailyRef = this.ledgerCol(params.playerId).doc(dailyKey);

    return this.db.runTransaction(async (tx) => {
      const rateSnap = await tx.get(rateRef);
      const count = rateSnap.exists ? ((rateSnap.data()?.count as number) ?? 0) : 0;
      if (count >= MAX_SIGNUPS_PER_IP_PER_DAY) {
        throw new StoreError('signup_rate_limited', 429);
      }

      const player: PlayerRecord = {
        playerId: params.playerId,
        tokenHash: params.tokenHash,
        createdAt: params.nowMs,
        balanceCache: SIGNUP_BONUS,
        activeMatches: [],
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

      tx.set(rateRef, { count: count + 1, updatedAt: params.nowMs }, { merge: true });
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

    return this.db.runTransaction(async (tx) => {
      const [ledgerSnap, fightersSnap, dailySnap] = await Promise.all([
        tx.get(this.ledgerCol(playerId)),
        tx.get(this.fightersCol(playerId)),
        tx.get(dailyRef),
      ]);

      let balance = 0;
      for (const doc of ledgerSnap.docs) {
        balance += (doc.data().delta as number) ?? 0;
      }

      if (!dailySnap.exists) {
        const delta = Math.max(0, DAILY_MIN_BALANCE - balance);
        const entry: LedgerEntry = {
          id: dailyKey,
          playerId,
          type: 'daily',
          delta,
          idempotencyKey: dailyKey,
          createdAt: nowMs,
        };
        balance += delta;
        tx.set(dailyRef, entry);
        tx.set(playerRef, { balanceCache: balance }, { merge: true });
      }

      const fighters = fightersSnap.docs.map((d) => d.data() as OwnedFighter);
      return { playerId, balance, fighters };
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
    const dateStr = taipeiDateString(params.nowMs);
    const dailyKey = `daily:${params.playerId}:${dateStr}`;
    const consumeKey = `scan:${params.playerId}:${params.qrHash}`;
    const playerRef = this.playerRef(params.playerId);
    const dailyRef = this.ledgerCol(params.playerId).doc(dailyKey);
    const consumeRef = this.ledgerCol(params.playerId).doc(consumeKey);
    const fighterRef = this.fightersCol(params.playerId).doc(params.fighterId);

    return this.db.runTransaction(async (tx) => {
      const [ledgerSnap, fightersSnap, dailySnap, consumeSnap] = await Promise.all([
        tx.get(this.ledgerCol(params.playerId)),
        tx.get(this.fightersCol(params.playerId)),
        tx.get(dailyRef),
        tx.get(consumeRef),
      ]);

      let balance = 0;
      for (const doc of ledgerSnap.docs) {
        balance += (doc.data().delta as number) ?? 0;
      }

      if (!dailySnap.exists) {
        const delta = Math.max(0, DAILY_MIN_BALANCE - balance);
        tx.set(dailyRef, {
          id: dailyKey,
          playerId: params.playerId,
          type: 'daily',
          delta,
          idempotencyKey: dailyKey,
          createdAt: params.nowMs,
        } satisfies LedgerEntry);
        balance += delta;
      }

      const fighters = fightersSnap.docs.map((d) => d.data() as OwnedFighter);
      const existing = fighters.find((f) => f.qrHash === params.qrHash);
      if (existing) {
        tx.set(playerRef, { balanceCache: balance }, { merge: true });
        return { fighter: existing, charged: false, balance };
      }

      if (fighters.length >= MAX_COLLECTION_SIZE) {
        throw new StoreError('collection_full', 409);
      }

      let charged = false;
      if (!consumeSnap.exists) {
        if (balance < 1) {
          throw new StoreError('insufficient_scans', 402);
        }
        tx.set(consumeRef, {
          id: consumeKey,
          playerId: params.playerId,
          type: 'consume',
          delta: -1,
          idempotencyKey: consumeKey,
          createdAt: params.nowMs,
        } satisfies LedgerEntry);
        balance -= 1;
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

      tx.set(fighterRef, owned);
      tx.set(playerRef, { balanceCache: balance }, { merge: true });

      return { fighter: owned, charged, balance };
    });
  }

  async deleteFighter(playerId: string, fighterId: string): Promise<boolean> {
    const ref = this.fightersCol(playerId).doc(fighterId);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      tx.delete(ref);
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
      if (activeMatches.length >= MAX_ACTIVE_MATCHES_PER_PLAYER) {
        throw new StoreError('too_many_active_matches', 429);
      }

      const playerFighter = fighterSnap.data() as OwnedFighter;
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
      const target = fighterSnap.data() as OwnedFighter;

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
        fighter: target,
      };

      const playerData = playerSnap.exists ? (playerSnap.data() as Partial<PlayerRecord>) : {};
      const nextActive = (playerData.activeMatches ?? []).filter(
        (m) => m.matchId !== params.matchId && m.expiresAt > params.nowMs,
      );

      tx.set(fighterRef, target);
      tx.set(matchRef, { settledResult: settled }, { merge: true });
      tx.set(playerRef, { activeMatches: nextActive }, { merge: true });
      return settled;
    });
  }
}
