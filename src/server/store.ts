import type { Fighter, OwnedFighter, SignatureRule, Stats } from '../gen/types.ts';
import type { MatchFighterConfig } from '../sim/index.ts';

export type LedgerType = 'signup' | 'daily' | 'consume' | 'purchase' | 'refund';

export type LedgerEntry = {
  id: string;
  playerId: string;
  type: LedgerType;
  delta: number;
  idempotencyKey: string;
  createdAt: number;
};

export type ActiveMatchRef = {
  matchId: string;
  expiresAt: number;
};

export type PlayerRecord = {
  playerId: string;
  tokenHash: string;
  createdAt: number;
  balanceCache: number;
  fighterCount: number;
  activeMatches: ActiveMatchRef[];
  cpuSkill?: number;
};

export type MatchMode = 'free' | 'fair';

export type MatchSettledResult = {
  outcome: 'win' | 'loss' | 'draw';
  gainedXp: number;
  oldLevel: number;
  newLevel: number;
  oldStats: Stats;
  newStats: Stats;
  fighter: OwnedFighter;
  cpuSkill?: { old: number; new: number };
};

export type MatchRecord = {
  matchId: string;
  playerId: string;
  fighterId: string;
  mode: MatchMode;
  seed: number;
  fighters: [MatchFighterConfig, MatchFighterConfig];
  createdAt: number;
  expiresAt: number;
  settledResult: MatchSettledResult | null;
  cpuSkill?: number;
  ranked?: boolean;
  singleSpecial?: boolean;
  signatureRule?: SignatureRule;
};

export type StoreErrorCode =
  | 'insufficient_scans'
  | 'collection_full'
  | 'fighter_not_found'
  | 'too_many_active_matches'
  | 'match_not_found'
  | 'match_expired'
  | 'transfer_not_found'
  | 'transfer_already_redeemed'
  | 'transfer_expired'
  | 'cannot_redeem_own_transfer'
  | 'already_owned';

export type TransferRecord = {
  codeHash: string;
  fromPlayerId: string;
  fighterId: string;
  qrHash: string;
  createdAt: number;
  expiresAt: number;
  redeemedBy: string | null;
};

export class StoreError extends Error {
  readonly code: StoreErrorCode;
  readonly status: number;

  constructor(code: StoreErrorCode, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export const SIGNUP_BONUS = 5;
export const DAILY_MIN_BALANCE = 3;
export const MAX_COLLECTION_SIZE = 100;
export const MAX_ACTIVE_MATCHES_PER_PLAYER = 3;
export const MATCH_TTL_MS = 10 * 60 * 1000;
export const TRANSFER_TTL_MS = 24 * 60 * 60 * 1000;

export function taipeiDateString(nowMs: number): string {
  // UTC+8 date string YYYY-MM-DD
  const d = new Date(nowMs + 8 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export interface Store {
  createPlayer(params: {
    playerId: string;
    tokenHash: string;
    nowMs: number;
  }): Promise<PlayerRecord>;

  findPlayerByTokenHash(tokenHash: string): Promise<PlayerRecord | null>;

  getMe(playerId: string, nowMs: number): Promise<{
    playerId: string;
    balance: number;
    fighters: OwnedFighter[];
  }>;

  scanQr(params: {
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
  }>;

  deleteFighter(playerId: string, fighterId: string): Promise<boolean>;

  getFighter(playerId: string, fighterId: string): Promise<OwnedFighter | null>;

  createMatchRecord(params: {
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
    signatureRule?: SignatureRule;
    nowMs: number;
  }): Promise<MatchRecord>;

  getMatchRecord(playerId: string, matchId: string): Promise<MatchRecord | null>;

  settleMatchRecord(params: {
    playerId: string;
    matchId: string;
    outcome: 'win' | 'loss' | 'draw';
    nowMs: number;
  }): Promise<MatchSettledResult>;

  createTransferCode(params: {
    playerId: string;
    fighterId: string;
    codeHash: string;
    nowMs: number;
  }): Promise<{ expiresAt: number }>;

  redeemTransferCode(params: {
    toPlayerId: string;
    codeHash: string;
    nowMs: number;
  }): Promise<{ fighter: OwnedFighter }>;

  getLedgerSum(playerId: string): Promise<number>;
}
