import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { MAX_LEVEL, MIN_LEVEL, PALETTE_COUNT } from '../gen/registry.ts';
import type {
  CharacterId,
  Fighter,
  GrowthId,
  MoveSlot,
  OwnedFighter,
  PaletteId,
} from '../gen/types.ts';

export const CHALLENGE_CARD_PREFIX = 'QRFC1:';
export const TRANSFER_CODE_PREFIX = 'QRFM1:';
const TRANSFER_HEX_PATTERN = /^[0-9a-f]{64}$/;

export type ChallengeCardSnapshot = {
  v: 1;
  fighter: Fighter;
  level: number;
  exportedAt: number;
};

type RawChallengePayload = {
  v: 1;
  characterId: CharacterId;
  paletteId: PaletteId;
  moves: [MoveSlot, MoveSlot, MoveSlot];
  base: { hp: number; atk: number; def: number };
  growthId: GrowthId;
  level: number;
  exportedAt: number;
};

function deriveCardKey(genSecret: string): Buffer {
  return createHmac('sha256', genSecret).update('qrf:challenge-card:v1', 'utf8').digest();
}

function signPayload(payloadB64: string, genSecret: string): string {
  return createHmac('sha256', deriveCardKey(genSecret))
    .update(payloadB64, 'utf8')
    .digest('base64url');
}

export function createChallengeCard(
  owned: OwnedFighter,
  genSecret: string,
  nowMs: number,
): string {
  // Never include qrHash or playerId in the public challenge card
  const payload: RawChallengePayload = {
    v: 1,
    characterId: owned.characterId,
    paletteId: owned.paletteId,
    moves: [owned.moves[0], owned.moves[1], owned.moves[2]],
    base: { hp: owned.base.hp, atk: owned.base.atk, def: owned.base.def },
    growthId: owned.growthId,
    level: owned.level,
    exportedAt: nowMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, genSecret);
  return `${CHALLENGE_CARD_PREFIX}${payloadB64}.${sig}`;
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

export function verifyChallengeCard(
  card: unknown,
  genSecret: string,
): ChallengeCardSnapshot | null {
  if (typeof card !== 'string' || !card.startsWith(CHALLENGE_CARD_PREFIX)) {
    return null;
  }
  const rest = card.slice(CHALLENGE_CARD_PREFIX.length);
  const dotIdx = rest.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== rest.lastIndexOf('.')) {
    return null;
  }
  const payloadB64 = rest.slice(0, dotIdx);
  const sig = rest.slice(dotIdx + 1);
  if (payloadB64.length === 0 || sig.length === 0 || payloadB64.length > 2048) {
    return null;
  }

  const expectedSig = signPayload(payloadB64, genSecret);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const p = raw as Record<string, unknown>;

  if (p.v !== 1) return null;
  if (!isIntInRange(p.characterId, 0, 5)) return null;
  if (!isIntInRange(p.paletteId, 0, PALETTE_COUNT - 1)) return null;
  if (!isIntInRange(p.growthId, 0, 5)) return null;
  if (!isIntInRange(p.level, MIN_LEVEL, MAX_LEVEL)) return null;
  if (typeof p.exportedAt !== 'number' || !Number.isFinite(p.exportedAt)) return null;

  if (!Array.isArray(p.moves) || p.moves.length !== 3) return null;
  const [m0, m1, m2] = p.moves;
  if (!isIntInRange(m0, 0, 5) || !isIntInRange(m1, 0, 5) || !isIntInRange(m2, 0, 5)) return null;
  if (!(m0 < m1 && m1 < m2)) return null;

  if (typeof p.base !== 'object' || p.base === null) return null;
  const b = p.base as Record<string, unknown>;
  if (!isIntInRange(b.hp, 1, 10000)) return null;
  if (!isIntInRange(b.atk, 1, 10000)) return null;
  if (!isIntInRange(b.def, 1, 10000)) return null;

  return {
    v: 1,
    fighter: {
      ruleVersion: 'v1',
      characterId: p.characterId as CharacterId,
      paletteId: p.paletteId as PaletteId,
      moves: [m0 as MoveSlot, m1 as MoveSlot, m2 as MoveSlot],
      base: { hp: b.hp, atk: b.atk, def: b.def },
      growthId: p.growthId as GrowthId,
    },
    level: p.level,
    exportedAt: p.exportedAt,
  };
}

export function generateTransferCode(): string {
  return `${TRANSFER_CODE_PREFIX}${randomBytes(32).toString('hex')}`;
}

export function isValidTransferCodeFormat(code: unknown): code is string {
  if (typeof code !== 'string' || !code.startsWith(TRANSFER_CODE_PREFIX)) return false;
  return TRANSFER_HEX_PATTERN.test(code.slice(TRANSFER_CODE_PREFIX.length));
}
