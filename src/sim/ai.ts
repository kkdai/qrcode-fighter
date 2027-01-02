import { ACTIONS } from './actions.ts';
import { getUsableSpecials } from './sim.ts';
import {
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
  STAGE_MAX_X,
  STAGE_MAX_Z,
} from './types.ts';
import type { Input, MatchState, Side } from './types.ts';

export const MAX_CPU_SKILL = 10;
export const MAX_PLAYER_CPU_SKILL = 9;

export function clampCpuSkill(skill: number): number {
  if (!Number.isFinite(skill)) return MAX_CPU_SKILL;
  return Math.max(0, Math.min(MAX_CPU_SKILL, Math.trunc(skill)));
}

export function clampPlayerCpuSkill(skill: number): number {
  if (!Number.isFinite(skill)) return 0;
  return Math.max(0, Math.min(MAX_PLAYER_CPU_SKILL, Math.trunc(skill)));
}

export type CpuSkillProfile = {
  readonly graceTicks: number;
  readonly attackWindow: number;
  readonly attackPct: number;
  readonly maxCombo: 1 | 2 | 3;
  readonly comboFinishPct: number;
  readonly specialWindow: number;
  readonly specialPct: number;
  readonly allowStrongSpecials: boolean;
  readonly allowAirAttack: boolean;
  readonly defendPct: number;
  readonly mercyLowHp: boolean;
  readonly mercyGetup: boolean;
  readonly hoverDist: number;
};

/**
 * Progressive CPU difficulty table for skill levels 0..9.
 * Skill 10 uses the exact legacy cpuInputMax() path for 100% replay compatibility.
 */
export const CPU_SKILL_TABLE: readonly [
  CpuSkillProfile,
  CpuSkillProfile,
  CpuSkillProfile,
  CpuSkillProfile,
  CpuSkillProfile,
  CpuSkillProfile,
  CpuSkillProfile,
  CpuSkillProfile,
  CpuSkillProfile,
  CpuSkillProfile,
] = [
  // 0: Beginner-friendly — long grace, rare single jab1, no specials, minimal guard
  {
    graceTicks: 600,
    attackWindow: 240,
    attackPct: 40,
    maxCombo: 1,
    comboFinishPct: 0,
    specialWindow: 0,
    specialPct: 0,
    allowStrongSpecials: false,
    allowAirAttack: false,
    defendPct: 5,
    mercyLowHp: true,
    mercyGetup: true,
    hoverDist: 9200,
  },
  // 1: Still gentle — no specials, single jab1
  {
    graceTicks: 440,
    attackWindow: 175,
    attackPct: 46,
    maxCombo: 1,
    comboFinishPct: 0,
    specialWindow: 0,
    specialPct: 0,
    allowStrongSpecials: false,
    allowAirAttack: false,
    defendPct: 7,
    mercyLowHp: true,
    mercyGetup: true,
    hoverDist: 8700,
  },
  // 2: Introduces occasional light specials (no grab/area)
  {
    graceTicks: 310,
    attackWindow: 125,
    attackPct: 52,
    maxCombo: 1,
    comboFinishPct: 0,
    specialWindow: 260,
    specialPct: 24,
    allowStrongSpecials: false,
    allowAirAttack: false,
    defendPct: 9,
    mercyLowHp: true,
    mercyGetup: true,
    hoverDist: 8200,
  },
  // 3: Introduces jab2 and air attacks (window stays wide so attacks/min steps smoothly)
  {
    graceTicks: 240,
    attackWindow: 121,
    attackPct: 55,
    maxCombo: 2,
    comboFinishPct: 0,
    specialWindow: 230,
    specialPct: 28,
    allowStrongSpecials: false,
    allowAirAttack: true,
    defendPct: 11,
    mercyLowHp: true,
    mercyGetup: true,
    hoverDist: 7800,
  },
  // 4: Gentle step up, still merciful on low HP & no grab/area
  {
    graceTicks: 185,
    attackWindow: 103,
    attackPct: 59,
    maxCombo: 2,
    comboFinishPct: 0,
    specialWindow: 195,
    specialPct: 33,
    allowStrongSpecials: false,
    allowAirAttack: true,
    defendPct: 13,
    mercyLowHp: true,
    mercyGetup: true,
    hoverDist: 7400,
  },
  // 5: Unlocks grab/area specials, drops low-HP mercy
  {
    graceTicks: 125,
    attackWindow: 81,
    attackPct: 64,
    maxCombo: 2,
    comboFinishPct: 0,
    specialWindow: 150,
    specialPct: 40,
    allowStrongSpecials: true,
    allowAirAttack: true,
    defendPct: 16,
    mercyLowHp: false,
    mercyGetup: true,
    hoverDist: 7000,
  },
  // 6: Full 3-hit combo unlocked (gradual jab3 finisher rate), drops getup mercy
  {
    graceTicks: 92,
    attackWindow: 75,
    attackPct: 68,
    maxCombo: 3,
    comboFinishPct: 18,
    specialWindow: 124,
    specialPct: 46,
    allowStrongSpecials: true,
    allowAirAttack: true,
    defendPct: 18,
    mercyLowHp: false,
    mercyGetup: false,
    hoverDist: 6500,
  },
  // 7: Active pressure
  {
    graceTicks: 60,
    attackWindow: 61,
    attackPct: 72,
    maxCombo: 3,
    comboFinishPct: 33,
    specialWindow: 96,
    specialPct: 55,
    allowStrongSpecials: true,
    allowAirAttack: true,
    defendPct: 21,
    mercyLowHp: false,
    mercyGetup: false,
    hoverDist: 6200,
  },
  // 8: Strong pressure
  {
    graceTicks: 42,
    attackWindow: 58,
    attackPct: 75,
    maxCombo: 3,
    comboFinishPct: 38,
    specialWindow: 82,
    specialPct: 60,
    allowStrongSpecials: true,
    allowAirAttack: true,
    defendPct: 23,
    mercyLowHp: false,
    mercyGetup: false,
    hoverDist: 6000,
  },
  // 9: Max player-facing CPU skill (10/10 in UI)
  {
    graceTicks: 24,
    attackWindow: 52,
    attackPct: 78,
    maxCombo: 3,
    comboFinishPct: 48,
    specialWindow: 68,
    specialPct: 66,
    allowStrongSpecials: true,
    allowAirAttack: true,
    defendPct: 26,
    mercyLowHp: false,
    mercyGetup: false,
    hoverDist: 5800,
  },
];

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

function matchSalt(state: MatchState, side: Side): number {
  const me = state.fighters[side];
  const opp = state.fighters[side === 0 ? 1 : 0];
  const a =
    (me.characterId |
      (opp.characterId << 4) |
      (me.paletteId << 8) |
      (opp.paletteId << 12) |
      (me.moves[0] << 16) |
      (me.moves[1] << 20) |
      (opp.moves[2] << 24)) >>>
    0;
  const b = (me.maxHp ^ (opp.maxHp << 11) ^ (me.atk << 5) ^ (opp.def << 17)) >>> 0;
  return mix32((a ^ Math.imul(b, 0x9e3779b1)) >>> 0);
}

function bucketRand(state: MatchState, side: Side, bucket: number, salt: number): number {
  return mix32(
    (matchSalt(state, side) ^ Math.imul(bucket + 1, 0x27d4eb2d) ^ (side * 0x165667b1) ^ salt) >>> 0,
  );
}

function specialCommandInput(idx: 0 | 1 | 2, facing: 1 | -1, singleSpecial?: boolean): Input {
  if (singleSpecial) {
    return INPUT_DEFEND | INPUT_ATTACK;
  }
  const dirBit =
    idx === 0 ? (facing === 1 ? INPUT_RIGHT : INPUT_LEFT) : idx === 1 ? INPUT_UP : INPUT_DOWN;
  return INPUT_DEFEND | dirBit | INPUT_ATTACK;
}

function pickUsableSpecial(
  state: MatchState,
  side: Side,
  absDx: number,
  absDz: number,
  facingOpponent: boolean,
  oppInvincible: boolean,
  allowStrongSpecials: boolean,
): Input {
  const me = state.fighters[side];
  const single = state.singleSpecial === true;
  for (const item of getUsableSpecials(me, single)) {
    if (item.cooldown > 0) continue;
    const sp = item.spec;
    const idx = item.equippedIdx;
    if (!allowStrongSpecials && (sp.kind === 'grab' || sp.kind === 'area')) {
      continue;
    }
    if (sp.kind === 'heal') {
      if (me.hp * 100 < me.maxHp * 75 && item.healUses < (sp.uses ?? 2)) {
        return specialCommandInput(idx, me.facing, single);
      }
      continue;
    }
    if (sp.kind === 'shield') {
      if (me.shieldTicks === 0 && absDx < 20000) {
        return specialCommandInput(idx, me.facing, single);
      }
      continue;
    }
    if (!facingOpponent || oppInvincible) continue;
    if (sp.kind === 'projectile' && absDx >= 8000 && absDx <= 35000 && absDz <= 2000) {
      return specialCommandInput(idx, me.facing, single);
    }
    if (sp.kind === 'trap' && absDx >= 6000 && absDx <= 22000 && absDz <= 2000) {
      return specialCommandInput(idx, me.facing, single);
    }
    if (
      (sp.kind === 'lunge' || sp.kind === 'teleport') &&
      absDx >= 6000 &&
      absDx <= 24000 &&
      absDz <= 1600
    ) {
      return specialCommandInput(idx, me.facing, single);
    }
    if (
      (sp.kind === 'melee' || sp.kind === 'area' || sp.kind === 'grab') &&
      absDx <= (sp.range ?? (sp.offset ?? 0) + (sp.rx ?? 6000)) &&
      absDz <= (sp.rz ?? 1500)
    ) {
      return specialCommandInput(idx, me.facing, single);
    }
  }
  return 0;
}

/**
 * Exact legacy skill-10 AI preserved bit-for-bit for replay compatibility.
 */
function cpuInputMax(state: MatchState, side: Side): Input {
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
      const spInput = pickUsableSpecial(
        state,
        side,
        absDx,
        absDz,
        facingOpponent,
        oppSpec.invincible,
        true,
      );
      if (spInput !== 0) return spInput;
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

function cpuInputScaled(state: MatchState, side: Side, profile: CpuSkillProfile): Input {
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
  const nearBackWall =
    (awayBit === INPUT_LEFT && me.x < 10000) ||
    (awayBit === INPUT_RIGHT && me.x > STAGE_MAX_X - 10000);

  const oppSpec = ACTIONS[opp.action];
  const oppThreat =
    (oppSpec.power > 0 || opp.action === 'special') &&
    absDx <= 10000 &&
    absDz <= 2200;

  // 1. Defend nearby incoming attack based on skill defendPct
  const defendBucket = Math.floor(state.tick / 12);
  const defendRoll = bucketRand(state, side, defendBucket, 0) % 100;
  if (oppThreat && me.y === 0 && defendRoll < profile.defendPct) {
    return INPUT_DEFEND;
  }

  // 2. Keep respectful spacing while opponent is knocked down / getting up
  if (oppSpec.invincible) {
    const safeDist = profile.mercyGetup ? 14500 : 12000;
    if (absDx < safeDist && !nearBackWall) {
      return awayBit;
    }
    return 0;
  }

  const inGrace = state.tick < profile.graceTicks;

  // 3. Special move decision (outside grace, when enabled for this skill level)
  if (
    !inGrace &&
    profile.specialWindow > 0 &&
    profile.specialPct > 0 &&
    me.y === 0 &&
    (me.action === 'idle' || me.action === 'walk' || me.action === 'defend') &&
    (me.prevInput & INPUT_ATTACK) === 0
  ) {
    const spBucket = Math.floor(state.tick / profile.specialWindow);
    const spTickInBucket = state.tick - spBucket * profile.specialWindow;
    if (spTickInBucket < 12) {
      const spRoll = bucketRand(state, side, spBucket, 0x51a7) % 100;
      if (spRoll < profile.specialPct) {
        const spInput = pickUsableSpecial(
          state,
          side,
          absDx,
          absDz,
          facingOpponent,
          oppSpec.invincible,
          profile.allowStrongSpecials,
        );
        if (spInput !== 0) return spInput;
      }
    }
  }

  // 4. Determine whether this tick is inside an active attack window
  let wantAttackWindow = false;
  let inStrikePhase = false;
  let allowFinishCombo = false;
  if (!inGrace) {
    const oppLowHp = profile.mercyLowHp && opp.hp * 100 < opp.maxHp * 30;
    const effWindow = oppLowHp ? profile.attackWindow * 2 : profile.attackWindow;
    const atkBucket = Math.floor(state.tick / effWindow);
    const atkRoll = bucketRand(state, side, atkBucket, 0x1357) % 100;
    if (atkRoll < profile.attackPct) {
      const tickInBucket = state.tick - atkBucket * effWindow;
      const leadTicks = Math.max(0, Math.min(18, Math.floor((effWindow - 24) * 0.35)));
      const finishRoll = bucketRand(state, side, atkBucket, 0x7351) % 100;
      allowFinishCombo = profile.maxCombo === 3 && finishRoll < profile.comboFinishPct;
      const strikeSpan =
        profile.maxCombo === 1 ? 14 : allowFinishCombo ? 34 : 22;
      if (tickInBucket < leadTicks + strikeSpan) {
        wantAttackWindow = true;
        inStrikePhase = tickInBucket >= leadTicks;
      }
    }
  }

  // 5. Airborne attack when allowed
  if (
    !inGrace &&
    profile.allowAirAttack &&
    me.y > 0 &&
    !me.usedAirAttack &&
    absDx <= 7500 &&
    absDz <= 1400
  ) {
    if ((me.prevInput & INPUT_ATTACK) === 0) {
      return INPUT_ATTACK;
    }
    return 0;
  }

  // 6. Active attack window: close in, align Z, and strike within maxCombo limit
  if (wantAttackWindow) {
    let input: Input = 0;
    if (absDz > 1100) {
      input |= dz > 0 ? INPUT_DOWN : INPUT_UP;
    }
    if (absDx > 5800) {
      input |= towardBit;
      if (
        profile.allowAirAttack &&
        me.y === 0 &&
        absDx < 15000 &&
        absDx > 9000 &&
        aiRand(state, side, 1) % 60 === 0
      ) {
        input |= INPUT_JUMP;
      }
      return input;
    }
    if (!facingOpponent) {
      input |= towardBit;
      return input;
    }
    if (inStrikePhase && absDz <= 1400 && (me.prevInput & INPUT_ATTACK) === 0) {
      const comboBlocked =
        (profile.maxCombo === 1 && (me.action === 'jab1' || me.action === 'jab2')) ||
        (!allowFinishCombo && me.action === 'jab2');
      if (!comboBlocked) {
        input |= INPUT_ATTACK;
      }
    }
    return input;
  }

  // 7. Observing / pacing outside attack windows:
  //    Walks smoothly in 36-tick (0.6s) buckets near outer strike edge without fleeing or corner jitter.
  const moveBucket = Math.floor(state.tick / 36);
  const stance = bucketRand(state, side, moveBucket, 0x2468) % 100;
  let input: Input = 0;

  // Gently align Z when noticeably off-lane
  if (absDz > 1500) {
    input |= dz > 0 ? INPUT_DOWN : INPUT_UP;
  } else if (stance >= 60 && stance < 74) {
    // Subtle vertical strafe within stage Z bounds
    if (stance % 2 === 0 && me.z < STAGE_MAX_Z - 3500) {
      input |= INPUT_DOWN;
    } else if (stance % 2 === 1 && me.z > 3500) {
      input |= INPUT_UP;
    }
  }

  if (absDx > profile.hoverDist + 2400) {
    input |= towardBit;
  } else if (absDx < 5200) {
    // Only occasionally step back if not near wall; otherwise hold so player can hit
    if (stance < 30 && !nearBackWall) {
      input |= awayBit;
    } else if (!facingOpponent && stance < 60) {
      input |= towardBit;
    }
  } else {
    // Outer edge of strike range: probe in, occasionally step back, or pause briefly
    if (stance < 36) {
      input |= towardBit;
    } else if (stance < 54 && !nearBackWall) {
      input |= awayBit;
    }
  }

  return input;
}

export function cpuInput(
  state: MatchState,
  side: Side,
  skill: number = MAX_CPU_SKILL,
): Input {
  const s = clampCpuSkill(skill);
  if (s >= MAX_CPU_SKILL) {
    return cpuInputMax(state, side);
  }
  return cpuInputScaled(state, side, CPU_SKILL_TABLE[s]!);
}
