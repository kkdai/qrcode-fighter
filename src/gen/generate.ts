import { createHash, createHmac } from 'node:crypto';
import {
  CHARACTER_COUNT,
  GROWTH_COUNT,
  GROWTH_CURVES,
  GROWTHS,
  MAX_LEVEL,
  MIN_LEVEL,
  MOVE_COMBINATIONS,
  PALETTE_COUNT,
  RULE_VERSION,
} from './registry.ts';
import type {
  CharacterId,
  Fighter,
  GrowthId,
  MoveTriple,
  PaletteId,
  Stats,
} from './types.ts';

const QR_HASH_PATTERN = /^[0-9a-f]{64}$/;
const BUDGET_MIN = 2850;
const BUDGET_MAX = 3150;

function assertLevel(level: number): void {
  if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) {
    throw new RangeError(`level must be an integer between ${MIN_LEVEL} and ${MAX_LEVEL}, got ${level}`);
  }
}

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

export function qrHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function generateFighter(hash: string, secret: string): Fighter {
  if (typeof hash !== 'string' || !QR_HASH_PATTERN.test(hash)) {
    throw new Error('qrHash must be 64 lowercase hexadecimal characters');
  }
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('secret must be a non-empty string');
  }

  const seed = createHmac('sha256', secret)
    .update(`qrf:${RULE_VERSION}:${hash}`, 'utf8')
    .digest();

  const w0 = seed.readUInt32BE(0);
  const w1 = seed.readUInt32BE(4);
  const w2 = seed.readUInt32BE(8);
  const w3 = seed.readUInt32BE(12);
  const w4 = seed.readUInt32BE(16);
  const w5 = seed.readUInt32BE(20);
  const w6 = seed.readUInt32BE(24);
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

export function statsAtLevel(fighter: Fighter, level: number): Stats {
  assertLevel(level);
  const growth = GROWTHS[fighter.growthId];
  const progress = GROWTH_CURVES[growth.curve](level);
  return {
    hp: fighter.base.hp + divFloor(fighter.base.hp * growth.bonus.hp * progress, 100000),
    atk: fighter.base.atk + divFloor(fighter.base.atk * growth.bonus.atk * progress, 100000),
    def: fighter.base.def + divFloor(fighter.base.def * growth.bonus.def * progress, 100000),
  };
}

export function xpToNext(level: number): number {
  assertLevel(level);
  return 100 + 20 * (level - 1);
}
