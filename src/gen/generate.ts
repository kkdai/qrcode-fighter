import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  CHARACTER_COUNT,
  GROWTH_COUNT,
  MOVE_COMBINATIONS,
  PALETTE_COUNT,
  RULE_VERSION,
  getMoveTier,
} from './registry.ts';
import type {
  CharacterId,
  Fighter,
  GrowthId,
  MoveSlot,
  MoveTriple,
  PaletteId,
  SignatureRule,
  Stats,
} from './types.ts';

export { applyXp, statsAtLevel, xpToNext, XP_DRAW, XP_LOSS, XP_WIN } from './growth.ts';

export type SignatureSlotFighter = Pick<
  Fighter,
  'characterId' | 'moves' | 'base' | 'paletteId' | 'growthId'
>;

export const SIGNATURE_ELITE_ROLL_PCT = 6;
export const SIGNATURE_RARE_WEIGHT = 1;
export const SIGNATURE_COMMON_WEIGHT = 3;

function mixUint32(h: number, v: number): number {
  let x = (h ^ (v >>> 0)) >>> 0;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * Deterministically picks the fighter's single signature move slot from its 3-move triple.
 * - Rule 1 (legacy): moves[(hp + atk + def) % 3]
 * - Rule 2 (rarity-weighted): pure uint32 mix of characterId, moves, base, paletteId, growthId
 *   yielding ~3% elite, ~22% rare, ~75% common per character.
 * - Rule 3 (default): identical draw result to Rule 2 (paired with balance rev 2 move stats in sim).
 */
export function signatureSlot(
  fighter: SignatureSlotFighter,
  rule: SignatureRule = 3,
): MoveSlot {
  if (rule === 1) {
    const idx = (fighter.base.hp + fighter.base.atk + fighter.base.def) % 3;
    return fighter.moves[idx]!;
  }

  let h = 0x811c9dc5;
  h = mixUint32(h, fighter.characterId);
  h = mixUint32(h, fighter.moves[0]);
  h = mixUint32(h, fighter.moves[1]);
  h = mixUint32(h, fighter.moves[2]);
  h = mixUint32(h, fighter.base.hp);
  h = mixUint32(h, fighter.base.atk);
  h = mixUint32(h, fighter.base.def);
  h = mixUint32(h, fighter.paletteId);
  h = mixUint32(h, fighter.growthId);

  const roll1 = mixUint32(h, 0x9e3779b9);
  const roll2 = mixUint32(h, 0x7f4a7c15);

  let eliteSlot: MoveSlot | null = null;
  for (const s of fighter.moves) {
    if (getMoveTier(fighter.characterId, s) === 'elite') {
      eliteSlot = s;
      break;
    }
  }

  let candidates: MoveSlot[];
  if (eliteSlot !== null) {
    if (roll1 % 100 < SIGNATURE_ELITE_ROLL_PCT) {
      return eliteSlot;
    }
    candidates = fighter.moves.filter((s) => s !== eliteSlot);
  } else {
    candidates = [fighter.moves[0], fighter.moves[1], fighter.moves[2]];
  }

  let totalWeight = 0;
  const weights: number[] = [];
  for (const s of candidates) {
    const w =
      getMoveTier(fighter.characterId, s) === 'rare'
        ? SIGNATURE_RARE_WEIGHT
        : SIGNATURE_COMMON_WEIGHT;
    weights.push(w);
    totalWeight += w;
  }

  const pick = roll2 % totalWeight;
  let acc = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    acc += weights[i]!;
    if (pick < acc) {
      return candidates[i]!;
    }
  }
  return candidates[candidates.length - 1]!;
}

const QR_HASH_PATTERN = /^[0-9a-f]{64}$/;
const BUDGET_MIN = 2850;
const BUDGET_MAX = 3150;

function divFloor(num: number, den: number): number {
  return Math.floor(num / den);
}

function divCeil(num: number, den: number): number {
  return Math.floor((num + den - 1) / den);
}

function balanceStats(hp: number, atk: number, def: number): Stats {
  const score = hp + atk * 10 + def * 10;
  if (score > BUDGET_MAX) {
    return {
      hp: divFloor(hp * BUDGET_MAX, score),
      atk: divFloor(atk * BUDGET_MAX, score),
      def: divFloor(def * BUDGET_MAX, score),
    };
  }
  if (score < BUDGET_MIN) {
    return {
      hp: divCeil(hp * BUDGET_MIN, score),
      atk: divCeil(atk * BUDGET_MIN, score),
      def: divCeil(def * BUDGET_MIN, score),
    };
  }
  return { hp, atk, def };
}

export const SAMPLE_QR_TEXT = 'qrcode-fighter:sample:v1';

export function qrHash(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? utf8ToBytes(input) : input;
  return bytesToHex(sha256(bytes));
}

export const SAMPLE_QR_HASH = qrHash(SAMPLE_QR_TEXT);

export function generateFighter(hash: string, secret: string): Fighter {
  if (typeof hash !== 'string' || !QR_HASH_PATTERN.test(hash)) {
    throw new Error('qrHash must be 64 lowercase hexadecimal characters');
  }
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('secret must be a non-empty string');
  }

  const seed = hmac(
    sha256,
    utf8ToBytes(secret),
    utf8ToBytes(`qrf:${RULE_VERSION}:${hash}`),
  );
  const view = new DataView(seed.buffer, seed.byteOffset, seed.byteLength);

  const w0 = view.getUint32(0, false);
  const w1 = view.getUint32(4, false);
  const w2 = view.getUint32(8, false);
  const w3 = view.getUint32(12, false);
  const w4 = view.getUint32(16, false);
  const w5 = view.getUint32(20, false);
  const w6 = view.getUint32(24, false);
  // w7 (offset 28) is reserved by spec

  const characterId = (w0 % CHARACTER_COUNT) as CharacterId;
  const paletteId = (w1 % PALETTE_COUNT) as PaletteId;
  const moveCombo = MOVE_COMBINATIONS[w2 % MOVE_COMBINATIONS.length]!;
  const moves: MoveTriple = [moveCombo[0], moveCombo[1], moveCombo[2]];

  const rawHp = 800 + (w3 % 401);
  const rawAtk = 80 + (w4 % 41);
  const rawDef = 80 + (w5 % 41);
  const base = balanceStats(rawHp, rawAtk, rawDef);

  const growthId = (w6 % GROWTH_COUNT) as GrowthId;

  return {
    ruleVersion: RULE_VERSION,
    characterId,
    paletteId,
    moves,
    base,
    growthId,
  };
}
