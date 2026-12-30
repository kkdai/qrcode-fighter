import {
  GROWTH_CURVES,
  GROWTHS,
  MAX_LEVEL,
  MIN_LEVEL,
} from './registry.ts';
import type { Fighter, Stats } from './types.ts';

export const XP_WIN = 100;
export const XP_LOSS = 40;
export const XP_DRAW = 40;

function assertLevel(level: number): void {
  if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) {
    throw new RangeError(`level must be an integer between ${MIN_LEVEL} and ${MAX_LEVEL}, got ${level}`);
  }
}

export function statsAtLevel(fighter: Fighter, level: number): Stats {
  assertLevel(level);
  const growth = GROWTHS[fighter.growthId];
  const progress = GROWTH_CURVES[growth.curve](level);
  return {
    hp: fighter.base.hp + Math.floor((fighter.base.hp * growth.bonus.hp * progress) / 100000),
    atk: fighter.base.atk + Math.floor((fighter.base.atk * growth.bonus.atk * progress) / 100000),
    def: fighter.base.def + Math.floor((fighter.base.def * growth.bonus.def * progress) / 100000),
  };
}

export function xpToNext(level: number): number {
  assertLevel(level);
  return 100 + 20 * (level - 1);
}

export function applyXp(
  level: number,
  xp: number,
  gainedXp: number,
): { level: number; xp: number; leveledUp: boolean } {
  assertLevel(level);
  if (!Number.isInteger(xp) || xp < 0) {
    throw new RangeError(`xp must be a non-negative integer, got ${xp}`);
  }
  if (!Number.isInteger(gainedXp) || gainedXp < 0) {
    throw new RangeError(`gainedXp must be a non-negative integer, got ${gainedXp}`);
  }

  let curLevel = level;
  let curXp = curLevel >= MAX_LEVEL ? 0 : xp + gainedXp;

  while (curLevel < MAX_LEVEL) {
    const needed = xpToNext(curLevel);
    if (curXp < needed) break;
    curXp -= needed;
    curLevel += 1;
  }

  if (curLevel >= MAX_LEVEL) {
    curLevel = MAX_LEVEL;
    curXp = 0;
  }

  return {
    level: curLevel,
    xp: curXp,
    leveledUp: curLevel > level,
  };
}
