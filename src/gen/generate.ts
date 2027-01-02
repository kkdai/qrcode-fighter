import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  CHARACTER_COUNT,
  GROWTH_COUNT,
  MOVE_COMBINATIONS,
  PALETTE_COUNT,
  RULE_VERSION,
} from './registry.ts';
import type {
  CharacterId,
  Fighter,
  GrowthId,
  MoveSlot,
  MoveTriple,
  PaletteId,
  Stats,
} from './types.ts';

export { applyXp, statsAtLevel, xpToNext, XP_DRAW, XP_LOSS, XP_WIN } from './growth.ts';

/**
 * Deterministically picks the fighter's single signature move slot from its 3-move triple
 * using base stats: moves[(hp + atk + def) % 3].
 */
export function signatureSlot(fighter: Pick<Fighter, 'moves' | 'base'>): MoveSlot {
  const idx = (fighter.base.hp + fighter.base.atk + fighter.base.def) % 3;
  return fighter.moves[idx]!;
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
