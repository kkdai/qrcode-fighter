import {
  GROWTH_CURVES,
  GROWTHS,
  MAX_LEVEL,
  MIN_LEVEL,
} from './registry.ts';
import type { Fighter, Stats } from './types.ts';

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
