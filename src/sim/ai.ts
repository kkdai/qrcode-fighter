import { ACTIONS } from './actions.ts';
import { getSpecial } from './specials.ts';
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
  return mix32(
    (state.rng ^ Math.imul(state.tick + 1, 0x9e3779b1) ^ (side * 0x517cc1b7) ^ salt) >>> 0,
  );
}

function specialCommandInput(idx: 0 | 1 | 2, facing: 1 | -1): Input {
  const dirBit =
    idx === 0 ? (facing === 1 ? INPUT_RIGHT : INPUT_LEFT) : idx === 1 ? INPUT_UP : INPUT_DOWN;
  return INPUT_DEFEND | dirBit | INPUT_ATTACK;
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
  const facingOpponent = (dx >= 0 && me.facing === 1) || (dx <= 0 && me.facing === -1);

  const oppSpec = ACTIONS[opp.action];
  const oppThreat =
    (oppSpec.power > 0 || opp.action === 'special') &&
    absDx <= 10000 &&
    absDz <= 2200;

  // Occasionally defend when opponent is attacking nearby
  const defendBucket = Math.floor(state.tick / 12);
  const defendRoll =
    mix32((state.rng ^ Math.imul(defendBucket + 1, 0x27d4eb2d) ^ (side * 0x165667b1)) >>> 0) % 100;
  if (oppThreat && me.y === 0 && defendRoll < 26) {
    return INPUT_DEFEND;
  }

  // Try using an equipped special when grounded, facing opponent, and off cooldown
  if (
    me.y === 0 &&
    (me.action === 'idle' || me.action === 'walk' || me.action === 'defend') &&
    (me.prevInput & INPUT_ATTACK) === 0
  ) {
    const roll = aiRand(state, side, 7) % 100;
    if (roll < 14) {
      for (const idx of [0, 1, 2] as const) {
        if (me.cooldowns[idx] > 0) continue;
        const sp = getSpecial(me.characterId, me.moves[idx]);
        if (sp.kind === 'heal') {
          if (me.hp * 100 < me.maxHp * 75 && me.healUses[idx] < (sp.uses ?? 2)) {
            return specialCommandInput(idx, me.facing);
          }
          continue;
        }
        if (sp.kind === 'shield') {
          if (me.shieldTicks === 0 && absDx < 20000) {
            return specialCommandInput(idx, me.facing);
          }
          continue;
        }
        if (!facingOpponent || oppSpec.invincible) continue;
        if (sp.kind === 'projectile' && absDx >= 8000 && absDx <= 35000 && absDz <= 2000) {
          return specialCommandInput(idx, me.facing);
        }
        if (sp.kind === 'trap' && absDx >= 6000 && absDx <= 22000 && absDz <= 2000) {
          return specialCommandInput(idx, me.facing);
        }
        if (
          (sp.kind === 'lunge' || sp.kind === 'teleport') &&
          absDx >= 6000 &&
          absDx <= 24000 &&
          absDz <= 1600
        ) {
          return specialCommandInput(idx, me.facing);
        }
        if (
          (sp.kind === 'melee' || sp.kind === 'area' || sp.kind === 'grab') &&
          absDx <= (sp.range ?? (sp.offset ?? 0) + (sp.rx ?? 6000)) &&
          absDz <= (sp.rz ?? 1500)
        ) {
          return specialCommandInput(idx, me.facing);
        }
      }
    }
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

  // In strike range on ground: face opponent then attack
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
