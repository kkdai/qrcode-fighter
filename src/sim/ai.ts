import { ACTIONS } from './actions.ts';
import {
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
} from './types.ts';
import type { Input, MatchState, Side } from './types.ts';

function mix32(seed: number): number {
  let x = seed >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function aiRand(state: MatchState, side: Side, salt: number): number {
  return mix32((state.rng ^ Math.imul(state.tick + 1, 0x9e3779b1) ^ (side * 0x517cc1b7) ^ salt) >>> 0);
}

export function cpuInput(state: MatchState, side: Side): Input {
  if (state.winner !== null) return 0;

  const me = state.fighters[side];
  const opp = state.fighters[side === 0 ? 1 : 0];

  const dx = opp.x - me.x;
  const dz = opp.z - me.z;
  const absDx = Math.abs(dx);
  const absDz = Math.abs(dz);
  const towardBit = dx >= 0 ? INPUT_RIGHT : INPUT_LEFT;
  const awayBit = dx >= 0 ? INPUT_LEFT : INPUT_RIGHT;

  const oppSpec = ACTIONS[opp.action];
  const oppThreat =
    oppSpec.power > 0 && absDx <= oppSpec.hitboxRange + 1500 && absDz <= 2000;

  // Occasionally defend when opponent is attacking nearby (use 12-tick window so guard passes 3-tick startup)
  const defendBucket = Math.floor(state.tick / 12);
  const defendRoll = mix32((state.rng ^ Math.imul(defendBucket + 1, 0x27d4eb2d) ^ (side * 0x165667b1)) >>> 0) % 100;
  if (oppThreat && me.y === 0 && defendRoll < 28) {
    return INPUT_DEFEND;
  }

  // If opponent is invincible (knocked down / getting up), keep spacing
  if (oppSpec.invincible && absDx < 12000) {
    return awayBit;
  }

  let input: Input = 0;

  // Align Z depth
  if (absDz > 1100) {
    input |= dz > 0 ? INPUT_DOWN : INPUT_UP;
  }

  // Approach horizontally when out of strike range
  if (absDx > 5800) {
    input |= towardBit;
    // Occasionally jump to vary approach
    if (me.y === 0 && absDx < 15000 && absDx > 9000 && aiRand(state, side, 1) % 60 === 0) {
      input |= INPUT_JUMP;
    }
    return input;
  }

  // Airborne attack when close
  if (me.y > 0 && !me.usedAirAttack && absDx <= 7500 && absDz <= 1400) {
    if ((me.prevInput & INPUT_ATTACK) === 0) {
      input |= INPUT_ATTACK;
    }
    return input;
  }

  // In strike range on ground: face opponent then attack (pulsing attack for edge-triggered combos)
  const facingOpponent = (dx >= 0 && me.facing === 1) || (dx <= 0 && me.facing === -1);
  if (!facingOpponent) {
    input |= towardBit;
    return input;
  }

  if (absDz <= 1400 && (me.prevInput & INPUT_ATTACK) === 0) {
    if (aiRand(state, side, 2) % 100 < 75) {
      input |= INPUT_ATTACK;
    }
  }

  return input;
}
