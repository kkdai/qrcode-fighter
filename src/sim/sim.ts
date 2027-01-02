import { signatureSlot } from '../gen/generate.ts';
import { statsAtLevel } from '../gen/growth.ts';
import type { MoveSlot, SignatureRule } from '../gen/types.ts';
import { ACTIONS } from './actions.ts';
import { getSpecial } from './specials.ts';
import type { SpecialEffect, SpecialSpec } from './specials.ts';
import {
  CHAR_HEIGHT,
  DOUBLE_TAP_WINDOW,
  FALL_VX,
  FALL_VY,
  GRAVITY,
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
  JUMP_VY,
  MAX_TICKS,
  PROJECTILE_HIT_X,
  RUN_SPEED_X,
  STAGE_MAX_X,
  STAGE_MAX_Z,
  STAGE_MIN_X,
  STAGE_MIN_Z,
  START_X_A,
  START_X_B,
  START_Z,
  TICKS_PER_SECOND,
  WALK_SPEED_X,
  WALK_SPEED_Z,
  Z_HIT_THRESHOLD,
} from './types.ts';
import type {
  ActionId,
  Facing,
  FighterState,
  Input,
  MatchConfig,
  MatchState,
  ProjectileState,
  Side,
  SpecialCommand,
  TrapState,
} from './types.ts';

function clamp(v: number, min: number, max: number): number {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

export function nextRng(state: number): number {
  let x = (state >>> 0) || 0x9e3779b9;
  x ^= (x << 13) >>> 0;
  x ^= x >>> 17;
  x ^= (x << 5) >>> 0;
  return x >>> 0;
}

export function calcDamage(power: number, atk: number, def: number): number {
  return Math.max(1, Math.floor((power * atk) / def));
}

export function calcBlockedDamage(rawDamage: number): number {
  return Math.max(1, Math.floor(rawDamage / 5));
}

export function calcShieldDamage(rawDamage: number, reducePct: number): number {
  return Math.max(1, Math.floor((rawDamage * reducePct) / 100));
}

/**
 * Parses defend + direction + newly-pressed attack into a special command.
 */
export function parseSpecialCommand(
  input: Input,
  prevInput: Input,
  facing: Facing,
): SpecialCommand {
  const pressed = input & ~prevInput;
  if ((input & INPUT_DEFEND) === 0 || (pressed & INPUT_ATTACK) === 0) {
    return null;
  }
  const forwardBit = facing === 1 ? INPUT_RIGHT : INPUT_LEFT;
  if ((input & forwardBit) !== 0) return 'forward';
  if ((input & INPUT_UP) !== 0) return 'up';
  if ((input & INPUT_DOWN) !== 0) return 'down';
  return null;
}

function commandToEquippedIndex(cmd: SpecialCommand): 0 | 1 | 2 | null {
  if (cmd === 'forward') return 0;
  if (cmd === 'up') return 1;
  if (cmd === 'down') return 2;
  return null;
}

export function mirrorInput(input: Input): Input {
  const hasLeft = (input & INPUT_LEFT) !== 0;
  const hasRight = (input & INPUT_RIGHT) !== 0;
  let mirrored = input & ~(INPUT_LEFT | INPUT_RIGHT);
  if (hasLeft) mirrored |= INPUT_RIGHT;
  if (hasRight) mirrored |= INPUT_LEFT;
  return mirrored;
}

export type UsableSpecial = {
  readonly equippedIdx: 0 | 1 | 2;
  readonly slot: MoveSlot;
  readonly spec: SpecialSpec;
  readonly cooldown: number;
  readonly healUses: number;
};

/**
 * Shared helper for sim, AI, HUD, and touch controls:
 * returns the fighter's single signature special when singleSpecial is active,
 * or all 3 equipped specials in legacy mode.
 */
export function getUsableSpecials(
  f: FighterState,
  singleSpecial?: boolean,
): readonly UsableSpecial[] {
  const indices: readonly (0 | 1 | 2)[] =
    singleSpecial && f.signatureIdx !== undefined ? [f.signatureIdx] : [0, 1, 2];
  const rev = f.specialRev ?? 1;
  return indices.map((equippedIdx) => {
    const slot = f.moves[equippedIdx]!;
    return {
      equippedIdx,
      slot,
      spec: getSpecial(f.characterId, slot, rev),
      cooldown: f.cooldowns[equippedIdx]!,
      healUses: f.healUses[equippedIdx]!,
    };
  });
}

function createFighterState(
  config: MatchConfig['fighters'][0],
  x: number,
  facing: Facing,
  singleSpecial: boolean,
  signatureRule: SignatureRule,
): FighterState {
  const stats = statsAtLevel(config.fighter, config.level);
  const sigSlot = singleSpecial ? signatureSlot(config.fighter, signatureRule) : null;
  const sigIdx =
    sigSlot !== null
      ? (Math.max(0, config.fighter.moves.indexOf(sigSlot)) as 0 | 1 | 2)
      : undefined;
  return {
    characterId: config.fighter.characterId,
    paletteId: config.fighter.paletteId,
    moves: [config.fighter.moves[0], config.fighter.moves[1], config.fighter.moves[2]],
    level: config.level,
    maxHp: stats.hp,
    hp: stats.hp,
    atk: stats.atk,
    def: stats.def,
    x,
    y: 0,
    z: START_Z,
    vx: 0,
    vy: 0,
    vz: 0,
    facing,
    action: 'idle',
    actionTick: 0,
    hurtDuration: 0,
    pushbackVel: 0,
    pushbackTicks: 0,
    comboHits: 0,
    lastHitCastId: -1,
    attackSeq: 0,
    hasHit: false,
    usedAirAttack: false,
    prevInput: 0,
    lastTapDir: 0,
    lastTapTick: -100,
    specialSlot: null,
    specialSegmentHit: -1,
    specialShotsFired: 0,
    grabHit: false,
    cooldowns: [0, 0, 0],
    healUses: [0, 0, 0],
    shieldTicks: 0,
    shieldReduce: 0,
    ...(sigIdx !== undefined ? { signatureIdx: sigIdx } : {}),
    ...(singleSpecial && signatureRule === 3 ? { specialRev: 2 as const } : {}),
  };
}

export function createMatch(config: MatchConfig): MatchState {
  const seed = ((config.seed ?? 1) >>> 0) || 1;
  const singleSpecial = config.singleSpecial === true;
  const signatureRule: SignatureRule = config.signatureRule ?? 1;
  return {
    tick: 0,
    rng: seed,
    fighters: [
      createFighterState(config.fighters[0], START_X_A, 1, singleSpecial, signatureRule),
      createFighterState(config.fighters[1], START_X_B, -1, singleSpecial, signatureRule),
    ],
    projectiles: [],
    traps: [],
    winner: null,
    endReason: null,
    ...(singleSpecial ? { singleSpecial: true } : {}),
  };
}

const ATTACK_ACTIONS = new Set<ActionId>([
  'jab1',
  'jab2',
  'jab3',
  'runAttack',
  'airAttack',
  'special',
]);

function enterAction(f: FighterState, action: ActionId, specialSlot: MoveSlot | null = null): void {
  f.action = action;
  f.actionTick = 0;
  f.hasHit = false;
  f.specialSlot = action === 'special' ? specialSlot : null;
  f.specialSegmentHit = -1;
  f.specialShotsFired = 0;
  f.grabHit = false;
  if (ATTACK_ACTIONS.has(action)) {
    f.attackSeq += 1;
  }
  if (action !== 'hurt' && action !== 'defend') {
    f.pushbackVel = 0;
    f.pushbackTicks = 0;
  }
  if (action !== 'hurt') {
    f.comboHits = 0;
    f.lastHitCastId = -1;
  }
  if (action === 'idle' || action === 'walk' || action === 'defend' || action === 'airLand') {
    f.usedAirAttack = false;
  }
}

function getActiveSpecialSpec(f: FighterState): SpecialSpec | null {
  if (f.action !== 'special' || f.specialSlot === null) return null;
  return getSpecial(f.characterId, f.specialSlot, f.specialRev ?? 1);
}

function isFighterInvincible(f: FighterState): boolean {
  if (ACTIONS[f.action].invincible) return true;
  const sp = getActiveSpecialSpec(f);
  if (sp !== null && sp.invincibleStartup && f.actionTick < sp.startup) {
    return true;
  }
  return false;
}

function isAttackActive(f: FighterState): boolean {
  const spec = ACTIONS[f.action];
  if (spec.activeRange !== null) {
    return f.actionTick >= spec.activeRange[0] && f.actionTick <= spec.activeRange[1];
  }
  if (spec.activeUntilLand !== undefined) {
    return f.actionTick >= spec.activeUntilLand && f.y > 0;
  }
  return false;
}

function isGuardActive(f: FighterState): boolean {
  const spec = ACTIONS[f.action];
  return spec.guardStartup !== undefined && f.actionTick >= spec.guardStartup;
}

function tryStartSpecial(f: FighterState, input: Input, singleSpecial: boolean): boolean {
  let idx: 0 | 1 | 2 | null;
  if (singleSpecial) {
    const pressed = input & ~f.prevInput;
    if ((input & INPUT_DEFEND) === 0 || (pressed & INPUT_ATTACK) === 0) {
      return false;
    }
    const usable = getUsableSpecials(f, true);
    idx = usable[0]?.equippedIdx ?? null;
  } else {
    const cmd = parseSpecialCommand(input, f.prevInput, f.facing);
    idx = commandToEquippedIndex(cmd);
  }
  if (idx === null) return false;
  if (f.cooldowns[idx] > 0) return false;

  const slot = f.moves[idx];
  const spec = getSpecial(f.characterId, slot, f.specialRev ?? 1);
  if (spec.kind === 'heal' && spec.uses !== undefined && f.healUses[idx] >= spec.uses) {
    return false;
  }

  f.cooldowns[idx] = spec.cooldownSec * TICKS_PER_SECOND;
  enterAction(f, 'special', slot);
  f.vx = 0;
  f.vz = 0;
  return true;
}

type PreHitResult = {
  fighter: FighterState;
  spawnedProjectiles: ProjectileState[];
  spawnedTrap: TrapState | null;
  grabThrowTriggered: boolean;
};

function updateFighterPreHit(
  f: FighterState,
  oppX: number,
  side: Side,
  input: Input,
  tick: number,
  singleSpecial: boolean,
): PreHitResult {
  const next: FighterState = {
    ...f,
    moves: [f.moves[0], f.moves[1], f.moves[2]],
    cooldowns: [
      Math.max(0, f.cooldowns[0] - 1),
      Math.max(0, f.cooldowns[1] - 1),
      Math.max(0, f.cooldowns[2] - 1),
    ],
    healUses: [f.healUses[0], f.healUses[1], f.healUses[2]],
  };

  if (next.shieldTicks > 0) {
    next.shieldTicks -= 1;
    if (next.shieldTicks === 0) {
      next.shieldReduce = 0;
    }
  }

  const spawnedProjectiles: ProjectileState[] = [];
  let spawnedTrap: TrapState | null = null;
  let grabThrowTriggered = false;

  const pressed = input & ~next.prevInput;

  const leftHeld = (input & INPUT_LEFT) !== 0;
  const rightHeld = (input & INPUT_RIGHT) !== 0;
  const upHeld = (input & INPUT_UP) !== 0;
  const downHeld = (input & INPUT_DOWN) !== 0;

  const dirX: -1 | 0 | 1 = leftHeld && !rightHeld ? -1 : rightHeld && !leftHeld ? 1 : 0;
  const dirZ: -1 | 0 | 1 = upHeld && !downHeld ? -1 : downHeld && !upHeld ? 1 : 0;

  // Double-tap tracking on horizontal edge press
  let doubleTappedDir: -1 | 0 | 1 = 0;
  const leftPressed = (pressed & INPUT_LEFT) !== 0 && !rightHeld;
  const rightPressed = (pressed & INPUT_RIGHT) !== 0 && !leftHeld;
  if (leftPressed) {
    if (next.lastTapDir === -1 && tick - next.lastTapTick <= DOUBLE_TAP_WINDOW) {
      doubleTappedDir = -1;
    }
    next.lastTapDir = -1;
    next.lastTapTick = tick;
  } else if (rightPressed) {
    if (next.lastTapDir === 1 && tick - next.lastTapTick <= DOUBLE_TAP_WINDOW) {
      doubleTappedDir = 1;
    }
    next.lastTapDir = 1;
    next.lastTapTick = tick;
  }

  // Advance timer for timed actions
  const currentSpec = ACTIONS[next.action];
  if (next.action === 'special') {
    const sp = getActiveSpecialSpec(next)!;
    const total = sp.startup + sp.active + sp.recovery;
    const nextTick = next.actionTick + 1;
    if (nextTick >= total) {
      enterAction(next, 'idle');
    } else {
      next.actionTick = nextTick;
    }
  } else if (next.action === 'hurt') {
    const nextTick = next.actionTick + 1;
    if (nextTick >= next.hurtDuration) {
      enterAction(next, 'idle');
      next.hurtDuration = 0;
    } else {
      next.actionTick = nextTick;
    }
  } else if (currentSpec.totalTicks !== null) {
    const nextTick = next.actionTick + 1;
    if (
      currentSpec.recoveryCancelTo !== undefined &&
      currentSpec.activeRange !== null &&
      nextTick > currentSpec.activeRange[1] &&
      nextTick < currentSpec.totalTicks &&
      (pressed & INPUT_ATTACK) !== 0
    ) {
      enterAction(next, currentSpec.recoveryCancelTo);
    } else if (nextTick >= currentSpec.totalTicks) {
      enterAction(next, currentSpec.nextOnEnd ?? 'idle');
    } else {
      next.actionTick = nextTick;
    }
  } else if (
    next.action === 'defend' ||
    next.action === 'jump' ||
    next.action === 'airAttack' ||
    next.action === 'fall' ||
    next.action === 'grabbed'
  ) {
    next.actionTick += 1;
  }

  // State transitions & velocity based on current action
  const action = next.action;
  if (action === 'idle' || action === 'walk') {
    if (tryStartSpecial(next, input, singleSpecial)) {
      // Entered special on same tick as defend+dir+attack
    } else if ((input & INPUT_DEFEND) !== 0) {
      enterAction(next, 'defend');
      next.vx = 0;
      next.vz = 0;
    } else if ((pressed & INPUT_JUMP) !== 0) {
      enterAction(next, 'jump');
      next.vy = JUMP_VY;
      if (dirX !== 0) next.facing = dirX;
      next.vx = dirX * WALK_SPEED_X;
      next.vz = dirZ * WALK_SPEED_Z;
    } else if ((pressed & INPUT_ATTACK) !== 0) {
      if (dirX !== 0) next.facing = dirX;
      enterAction(next, 'jab1');
      next.vx = 0;
      next.vz = 0;
    } else if (doubleTappedDir !== 0) {
      next.facing = doubleTappedDir;
      enterAction(next, 'run');
      next.vx = next.facing * RUN_SPEED_X;
      next.vz = dirZ * WALK_SPEED_Z;
    } else if (dirX !== 0 || dirZ !== 0) {
      if (dirX !== 0) next.facing = dirX;
      if (next.action !== 'walk') {
        enterAction(next, 'walk');
      } else {
        next.actionTick += 1;
      }
      next.vx = dirX * WALK_SPEED_X;
      next.vz = dirZ * WALK_SPEED_Z;
    } else {
      if (next.action !== 'idle') {
        enterAction(next, 'idle');
      } else {
        next.actionTick += 1;
      }
      next.vx = 0;
      next.vz = 0;
    }
  } else if (action === 'run') {
    if (tryStartSpecial(next, input, singleSpecial)) {
      // Entered special from run
    } else if ((input & INPUT_DEFEND) !== 0) {
      enterAction(next, 'defend');
      next.vx = 0;
      next.vz = 0;
    } else if ((pressed & INPUT_JUMP) !== 0) {
      enterAction(next, 'jump');
      next.vy = JUMP_VY;
      next.vx = next.facing * RUN_SPEED_X;
      next.vz = dirZ * WALK_SPEED_Z;
    } else if ((pressed & INPUT_ATTACK) !== 0) {
      enterAction(next, 'runAttack');
      next.vx = next.facing * (ACTIONS.runAttack.lungeSpeedX ?? 0);
      next.vz = 0;
    } else if (dirX === -next.facing) {
      enterAction(next, 'idle');
      next.vx = 0;
      next.vz = 0;
    } else {
      next.actionTick += 1;
      next.vx = next.facing * RUN_SPEED_X;
      next.vz = dirZ * WALK_SPEED_Z;
    }
  } else if (action === 'defend') {
    if (tryStartSpecial(next, input, singleSpecial)) {
      // Entered special from defend
    } else if ((input & INPUT_DEFEND) === 0) {
      enterAction(next, 'idle');
    }
    if (next.action === 'defend' && next.pushbackTicks > 0) {
      next.vx = next.pushbackVel;
      next.pushbackTicks -= 1;
      if (next.pushbackTicks === 0) next.pushbackVel = 0;
    } else {
      next.vx = 0;
    }
    next.vz = 0;
  } else if (action === 'jump') {
    if ((pressed & INPUT_ATTACK) !== 0 && !next.usedAirAttack) {
      enterAction(next, 'airAttack');
      next.usedAirAttack = true;
    }
  } else if (action === 'runAttack') {
    const spec = ACTIONS.runAttack;
    const inLunge = spec.activeRange !== null && next.actionTick <= spec.activeRange[1];
    next.vx = inLunge ? next.facing * (spec.lungeSpeedX ?? 0) : 0;
    next.vz = 0;
  } else if (action === 'jab2') {
    // Forward step 900 units total across 4-tick startup (4 x 225 = 900)
    next.vx = next.actionTick < 4 ? next.facing * 225 : 0;
    next.vz = 0;
  } else if (action === 'jab3') {
    // Forward step 900 units total across first 6 startup ticks (6 x 150 = 900)
    next.vx = next.actionTick < 6 ? next.facing * 150 : 0;
    next.vz = 0;
  } else if (action === 'hurt') {
    if (next.pushbackTicks > 0) {
      next.vx = next.pushbackVel;
      next.pushbackTicks -= 1;
      if (next.pushbackTicks === 0) next.pushbackVel = 0;
    } else {
      next.vx = 0;
    }
    next.vz = 0;
  } else if (action === 'special') {
    // Handled below
  } else if (
    action === 'jab1' ||
    action === 'airLand' ||
    action === 'down' ||
    action === 'getup' ||
    action === 'ko' ||
    action === 'grabbed'
  ) {
    next.vx = 0;
    next.vz = 0;
  }

  // Execute data-driven special tick behavior
  if (next.action === 'special') {
    const sp = getActiveSpecialSpec(next)!;
    const t = next.actionTick;
    next.vx = 0;
    next.vz = 0;

    if (sp.kind === 'projectile') {
      const count = sp.count ?? 1;
      const interval = sp.interval ?? 0;
      const fireTick = sp.startup + next.specialShotsFired * interval;
      if (next.specialShotsFired < count && t === fireTick) {
        next.specialShotsFired += 1;
        spawnedProjectiles.push({
          owner: side,
          castId: next.attackSeq,
          characterId: next.characterId,
          slot: sp.slot,
          x: clamp(next.x + next.facing * 2000, STAGE_MIN_X, STAGE_MAX_X),
          y: next.y + 3000,
          z: next.z,
          vx: next.facing * (sp.speed ?? 600),
          facing: next.facing,
          life: sp.life ?? 60,
          zHalf: sp.zHalf ?? Z_HIT_THRESHOLD,
          power: sp.power,
          atk: next.atk,
          effect: sp.effect,
        });
      }
    } else if (sp.kind === 'lunge') {
      const inActive = t >= sp.startup && t < sp.startup + sp.active;
      if (inActive) {
        next.vx = next.facing * (sp.speed ?? 700);
        if (sp.hopVy !== undefined && t === sp.startup) {
          next.vy = sp.hopVy;
        }
      }
    } else if (sp.kind === 'trap') {
      if (t === sp.startup) {
        spawnedTrap = {
          owner: side,
          castId: next.attackSeq,
          characterId: next.characterId,
          slot: sp.slot,
          x: clamp(next.x + next.facing * (sp.offset ?? 0), STAGE_MIN_X, STAGE_MAX_X),
          z: next.z,
          facing: next.facing,
          armRemaining: sp.arm ?? 20,
          life: sp.life ?? 300,
          rx: sp.rx ?? 2500,
          rz: sp.rz ?? 2000,
          power: sp.power,
          atk: next.atk,
          effect: sp.effect,
        };
      }
    } else if (sp.kind === 'teleport') {
      if (t === sp.startup) {
        next.x = clamp(next.x + next.facing * (sp.distance ?? 20000), STAGE_MIN_X, STAGE_MAX_X);
      }
    } else if (sp.kind === 'shield') {
      if (t === sp.startup) {
        next.shieldTicks = sp.duration ?? 90;
        next.shieldReduce = sp.reduce ?? 30;
      }
    } else if (sp.kind === 'heal') {
      if (t === sp.startup) {
        const idx = next.moves.indexOf(sp.slot);
        if (idx === 0 || idx === 1 || idx === 2) {
          next.healUses[idx] += 1;
        }
        const healAmount = Math.floor((next.maxHp * (sp.pct ?? 15)) / 100);
        next.hp = Math.min(next.maxHp, next.hp + healAmount);
      }
    } else if (sp.kind === 'grab') {
      const throwTick = sp.startup + sp.active + Math.floor(sp.recovery / 2);
      if (next.grabHit && t === throwTick) {
        grabThrowTriggered = true;
      }
    }
  }

  // Integrate physics (multi-hit lunge stops ~3000 in front of opponent instead of passing through)
  let nextX = clamp(next.x + next.vx, STAGE_MIN_X, STAGE_MAX_X);
  const activeSp = getActiveSpecialSpec(next);
  if (
    activeSp !== null &&
    activeSp.kind === 'lunge' &&
    (activeSp.hits ?? 1) > 1 &&
    next.vx !== 0
  ) {
    const stopX = clamp(oppX - next.facing * 3000, STAGE_MIN_X, STAGE_MAX_X);
    if (next.facing === 1 && next.x <= oppX && nextX > stopX) {
      nextX = Math.max(next.x, stopX);
    } else if (next.facing === -1 && next.x >= oppX && nextX < stopX) {
      nextX = Math.min(next.x, stopX);
    }
  }
  next.x = nextX;
  next.z = clamp(next.z + next.vz, STAGE_MIN_Z, STAGE_MAX_Z);

  const postSpec = ACTIONS[next.action];
  const isHoppingSpecial =
    next.action === 'special' && (next.y > 0 || next.vy > 0);
  if (postSpec.airborne || isHoppingSpecial) {
    next.y += next.vy;
    next.vy -= GRAVITY;
    if (next.y <= 0) {
      next.y = 0;
      next.vy = 0;
      if (postSpec.airborne) {
        next.vx = 0;
        next.vz = 0;
        if (next.action === 'airAttack') {
          enterAction(next, 'airLand');
        } else if (next.action === 'fall') {
          enterAction(next, 'down');
        } else {
          enterAction(next, 'idle');
        }
      }
    }
  } else {
    next.y = 0;
    next.vy = 0;
  }

  next.prevInput = input;
  return {
    fighter: next,
    spawnedProjectiles,
    spawnedTrap,
    grabThrowTriggered,
  };
}

type HitEvent = {
  castId: number;
  power: number;
  effect: SpecialEffect;
  attackerAtk: number;
  attackerX: number;
  attackerFacing: Facing;
  ignoreGuard: boolean;
  ignoreShield: boolean;
  segmentIndex?: number;
  skipPushback?: boolean;
  isGrabConnect?: boolean;
};

function checkFighterHit(attacker: FighterState, defender: FighterState): HitEvent | null {
  if (isFighterInvincible(defender)) return null;

  // Normal actions (jab1..3, runAttack, airAttack)
  if (attacker.action !== 'special') {
    if (attacker.hasHit) return null;
    if (!isAttackActive(attacker)) return null;

    const spec = ACTIONS[attacker.action];
    const relX = (defender.x - attacker.x) * attacker.facing;
    if (relX < 0 || relX > spec.hitboxRange) return null;
    if (Math.abs(defender.z - attacker.z) > Z_HIT_THRESHOLD) return null;
    if (Math.abs(defender.y - attacker.y) > CHAR_HEIGHT) return null;

    return {
      castId: attacker.attackSeq,
      power: spec.power,
      effect: spec.knockdown ? { type: 'down' } : { type: 'stun', ticks: spec.hitstun },
      attackerAtk: attacker.atk,
      attackerX: attacker.x,
      attackerFacing: attacker.facing,
      ignoreGuard: false,
      ignoreShield: false,
    };
  }

  // Special actions
  const sp = getActiveSpecialSpec(attacker);
  if (sp === null) return null;
  const t = attacker.actionTick;
  if (t < sp.startup || t >= sp.startup + sp.active) return null;

  if (sp.kind === 'melee' || sp.kind === 'lunge') {
    const hits = sp.hits ?? 1;
    const seg = Math.min(hits - 1, Math.floor(((t - sp.startup) * hits) / sp.active));
    if (seg <= attacker.specialSegmentHit) return null;

    const range = sp.range ?? 6500;
    const relX = (defender.x - attacker.x) * attacker.facing;
    const minRelX = sp.kind === 'lunge' ? -2000 : 0;
    if (relX < minRelX || relX > range) return null;
    if (Math.abs(defender.z - attacker.z) > Z_HIT_THRESHOLD) return null;
    if (Math.abs(defender.y - attacker.y) > CHAR_HEIGHT) return null;

    return {
      castId: attacker.attackSeq,
      power: sp.power,
      effect: sp.effect,
      attackerAtk: attacker.atk,
      attackerX: attacker.x,
      attackerFacing: attacker.facing,
      ignoreGuard: false,
      ignoreShield: false,
      segmentIndex: seg,
      // Only push back on the final segment of multi-hit specials so flurries connect fully
      skipPushback: hits > 1 && seg < hits - 1,
    };
  }

  if (sp.kind === 'area') {
    if (attacker.specialSegmentHit >= 0) return null;
    const cx = clamp(attacker.x + attacker.facing * (sp.offset ?? 0), STAGE_MIN_X, STAGE_MAX_X);
    if (Math.abs(defender.x - cx) > (sp.rx ?? 4000)) return null;
    if (Math.abs(defender.z - attacker.z) > (sp.rz ?? 2500)) return null;
    if (Math.abs(defender.y - attacker.y) > CHAR_HEIGHT) return null;

    return {
      castId: attacker.attackSeq,
      power: sp.power,
      effect: sp.effect,
      attackerAtk: attacker.atk,
      attackerX: cx,
      attackerFacing: attacker.facing,
      ignoreGuard: false,
      ignoreShield: false,
      segmentIndex: 0,
    };
  }

  if (sp.kind === 'teleport') {
    // Teleport only checks on the exact appearance tick (t === sp.startup)
    if (t !== sp.startup || attacker.specialSegmentHit >= 0) return null;
    const range = sp.range ?? 6000;
    if (Math.abs(defender.x - attacker.x) > range) return null;
    if (Math.abs(defender.z - attacker.z) > Z_HIT_THRESHOLD) return null;
    if (Math.abs(defender.y - attacker.y) > CHAR_HEIGHT) return null;

    return {
      castId: attacker.attackSeq,
      power: sp.power,
      effect: sp.effect,
      attackerAtk: attacker.atk,
      attackerX: attacker.x,
      attackerFacing: attacker.facing,
      ignoreGuard: false,
      ignoreShield: false,
      segmentIndex: 0,
    };
  }

  if (sp.kind === 'grab') {
    if (attacker.grabHit) return null;
    const range = sp.range ?? 6500;
    const relX = (defender.x - attacker.x) * attacker.facing;
    if (relX < 0 || relX > range) return null;
    if (Math.abs(defender.z - attacker.z) > Z_HIT_THRESHOLD) return null;
    if (Math.abs(defender.y - attacker.y) > CHAR_HEIGHT) return null;

    return {
      castId: attacker.attackSeq,
      power: 0,
      effect: { type: 'none' },
      attackerAtk: attacker.atk,
      attackerX: attacker.x,
      attackerFacing: attacker.facing,
      ignoreGuard: true,
      ignoreShield: true,
      segmentIndex: 0,
      isGrabConnect: true,
    };
  }

  return null;
}

function applyHit(defender: FighterState, hit: HitEvent): void {
  if (defender.hp === 0 || defender.action === 'ko') {
    return;
  }

  const rawDamage = calcDamage(hit.power, hit.attackerAtk, defender.def);
  const fromFront = (hit.attackerX - defender.x) * defender.facing >= 0;
  const guarded = !hit.ignoreGuard && isGuardActive(defender) && fromFront;
  const shielded = !hit.ignoreShield && defender.shieldTicks > 0;

  let damage = rawDamage;
  if (guarded) {
    damage = calcBlockedDamage(rawDamage);
  } else if (shielded) {
    damage = calcShieldDamage(rawDamage, defender.shieldReduce);
  }

  defender.hp = Math.max(0, defender.hp - damage);

  if (defender.hp === 0) {
    const wasAirborne = defender.y > 0;
    enterAction(defender, 'ko');
    defender.vx = 0;
    defender.vz = 0;
    if (!wasAirborne) {
      defender.vy = 0;
    }
    return;
  }

  if (guarded) {
    // Guarded hit slides defender back 500 units over 5 ticks (5 x 100)
    const pushDir: Facing =
      defender.x > hit.attackerX
        ? 1
        : defender.x < hit.attackerX
          ? -1
          : hit.attackerFacing;
    defender.pushbackVel = pushDir * 100;
    defender.pushbackTicks = 5;
    return;
  }
  if (shielded) {
    return;
  }

  // Already knocked down on this same tick: keep damage above, do NOT overwrite fall back to hurt
  if (defender.action === 'fall') {
    return;
  }

  let nextComboHits: number;
  if (defender.action === 'hurt') {
    nextComboHits =
      hit.castId === defender.lastHitCastId ? defender.comboHits : defender.comboHits + 1;
  } else {
    nextComboHits = 1;
  }
  const forceKnockdown = nextComboHits >= 3;

  if (hit.effect.type === 'push') {
    const pushDir: Facing =
      defender.x > hit.attackerX
        ? 1
        : defender.x < hit.attackerX
          ? -1
          : hit.attackerFacing;
    defender.x = clamp(defender.x + pushDir * hit.effect.distance, STAGE_MIN_X, STAGE_MAX_X);
  }

  if (hit.effect.type === 'down' || forceKnockdown || defender.y > 0) {
    enterAction(defender, 'fall');
    defender.vy = FALL_VY;
    defender.vx = hit.attackerFacing * FALL_VX;
    defender.vz = 0;
  } else {
    const stunTicks = hit.effect.type === 'stun' ? hit.effect.ticks : 18;
    const pushDir: Facing =
      defender.x > hit.attackerX
        ? 1
        : defender.x < hit.attackerX
          ? -1
          : hit.attackerFacing;
    enterAction(defender, 'hurt');
    defender.hurtDuration = stunTicks;
    defender.comboHits = nextComboHits;
    defender.lastHitCastId = hit.castId;
    // Unblocked hit slides defender back 900 units over 6 ticks (6 x 150)
    if (!hit.skipPushback) {
      defender.pushbackVel = pushDir * 150;
      defender.pushbackTicks = 6;
    }
    defender.vx = 0;
    defender.vz = 0;
  }
}

function settleAirborneFighter(f: FighterState): FighterState {
  if (f.y <= 0) {
    return f;
  }
  const next: FighterState = { ...f };
  next.x = clamp(next.x + next.vx, STAGE_MIN_X, STAGE_MAX_X);
  next.z = clamp(next.z + next.vz, STAGE_MIN_Z, STAGE_MAX_Z);
  next.y += next.vy;
  next.vy -= GRAVITY;
  if (next.y <= 0) {
    next.y = 0;
    next.vy = 0;
    next.vx = 0;
    next.vz = 0;
    if (next.action === 'fall') {
      enterAction(next, 'down');
    } else if (next.action !== 'ko') {
      enterAction(next, 'idle');
    }
  }
  return next;
}

export function step(state: MatchState, inputs: readonly [Input, Input]): MatchState {
  if (state.winner !== null) {
    if (state.fighters[0].y <= 0 && state.fighters[1].y <= 0) {
      return state;
    }
    return {
      ...state,
      tick: state.tick + 1,
      fighters: [
        settleAirborneFighter(state.fighters[0]),
        settleAirborneFighter(state.fighters[1]),
      ],
    };
  }

  const nextTick = state.tick + 1;
  const rng = nextRng(state.rng);

  // Phase 1: independent fighter updates
  const singleSpecial = state.singleSpecial === true;
  const preA = updateFighterPreHit(state.fighters[0], state.fighters[1].x, 0, inputs[0], nextTick, singleSpecial);
  const preB = updateFighterPreHit(state.fighters[1], state.fighters[0].x, 1, inputs[1], nextTick, singleSpecial);
  const fA = preA.fighter;
  const fB = preB.fighter;

  // Release grabbed fighter if grabber is no longer holding them
  if (fA.action === 'grabbed' && !(fB.action === 'special' && fB.grabHit)) {
    enterAction(fA, 'idle');
  }
  if (fB.action === 'grabbed' && !(fA.action === 'special' && fA.grabHit)) {
    enterAction(fB, 'idle');
  }

  // Advance existing projectiles & add newly spawned ones
  const projectiles: ProjectileState[] = [];
  for (const p of state.projectiles) {
    const nx = p.x + p.vx;
    const nlife = p.life - 1;
    if (nx >= STAGE_MIN_X && nx <= STAGE_MAX_X && nlife > 0) {
      projectiles.push({ ...p, x: nx, life: nlife });
    }
  }
  projectiles.push(...preA.spawnedProjectiles, ...preB.spawnedProjectiles);

  // Advance existing traps & replace per-owner when newly placed
  let traps: TrapState[] = [];
  for (const tr of state.traps) {
    if (tr.armRemaining > 0) {
      traps.push({ ...tr, armRemaining: tr.armRemaining - 1 });
    } else if (tr.life > 1) {
      traps.push({ ...tr, life: tr.life - 1 });
    }
  }
  if (preA.spawnedTrap !== null) {
    traps = traps.filter((tr) => tr.owner !== 0);
    traps.push(preA.spawnedTrap);
  }
  if (preB.spawnedTrap !== null) {
    traps = traps.filter((tr) => tr.owner !== 1);
    traps.push(preB.spawnedTrap);
  }

  // Phase 2: evaluate ALL hits simultaneously before mutating either fighter
  const hitOnB = checkFighterHit(fA, fB);
  const hitOnA = checkFighterHit(fB, fA);

  const projHitsOnA: HitEvent[] = [];
  const projHitsOnB: HitEvent[] = [];
  const remainingProjectiles: ProjectileState[] = [];

  for (const p of projectiles) {
    const target = p.owner === 0 ? fB : fA;
    const hit =
      !isFighterInvincible(target) &&
      Math.abs(target.x - p.x) <= PROJECTILE_HIT_X &&
      Math.abs(target.z - p.z) <= p.zHalf &&
      target.y <= CHAR_HEIGHT;

    if (hit) {
      const ev: HitEvent = {
        castId: p.castId,
        power: p.power,
        effect: p.effect,
        attackerAtk: p.atk,
        attackerX: p.x,
        attackerFacing: p.facing,
        ignoreGuard: false,
        ignoreShield: false,
      };
      if (p.owner === 0) {
        projHitsOnB.push(ev);
      } else {
        projHitsOnA.push(ev);
      }
    } else {
      remainingProjectiles.push(p);
    }
  }

  const trapHitsOnA: HitEvent[] = [];
  const trapHitsOnB: HitEvent[] = [];
  const remainingTraps: TrapState[] = [];

  for (const tr of traps) {
    const target = tr.owner === 0 ? fB : fA;
    const triggered =
      tr.armRemaining === 0 &&
      !isFighterInvincible(target) &&
      Math.abs(target.x - tr.x) <= tr.rx &&
      Math.abs(target.z - tr.z) <= tr.rz &&
      target.y <= CHAR_HEIGHT;

    if (triggered) {
      const ev: HitEvent = {
        castId: tr.castId,
        power: tr.power,
        effect: tr.effect,
        attackerAtk: tr.atk,
        attackerX: tr.x,
        attackerFacing: tr.facing,
        ignoreGuard: false,
        ignoreShield: false,
      };
      if (tr.owner === 0) {
        trapHitsOnB.push(ev);
      } else {
        trapHitsOnA.push(ev);
      }
    } else {
      remainingTraps.push(tr);
    }
  }

  // Phase 3: mark attacker hit flags FIRST on both sides, then apply hits symmetrically
  const mutualGrab = Boolean(hitOnB?.isGrabConnect && hitOnA?.isGrabConnect);

  if (mutualGrab) {
    // Same-tick mutual grab cancels out symmetrically; both return to idle, positions unchanged
    enterAction(fA, 'idle');
    enterAction(fB, 'idle');
  } else {
    if (hitOnB !== null) {
      if (hitOnB.segmentIndex !== undefined) {
        fA.specialSegmentHit = hitOnB.segmentIndex;
        if (hitOnB.isGrabConnect) fA.grabHit = true;
      } else {
        fA.hasHit = true;
      }
    }
    if (hitOnA !== null) {
      if (hitOnA.segmentIndex !== undefined) {
        fB.specialSegmentHit = hitOnA.segmentIndex;
        if (hitOnA.isGrabConnect) fB.grabHit = true;
      } else {
        fB.hasHit = true;
      }
    }

    // Apply fighter melee/special hits (handle grab connects separately)
    if (hitOnB !== null) {
      if (hitOnB.isGrabConnect) {
        enterAction(fB, 'grabbed');
        fB.x = clamp(fA.x + fA.facing * 3500, STAGE_MIN_X, STAGE_MAX_X);
        fB.z = fA.z;
        fB.y = 0;
      } else {
        applyHit(fB, hitOnB);
      }
    }
    if (hitOnA !== null) {
      if (hitOnA.isGrabConnect) {
        enterAction(fA, 'grabbed');
        fA.x = clamp(fB.x + fB.facing * 3500, STAGE_MIN_X, STAGE_MAX_X);
        fA.z = fB.z;
        fA.y = 0;
      } else {
        applyHit(fA, hitOnA);
      }
    }
  }

  // Apply grab throws triggered on this tick
  if (preA.grabThrowTriggered && fB.action === 'grabbed') {
    const sp = getActiveSpecialSpec(fA)!;
    fA.grabHit = false;
    applyHit(fB, {
      castId: fA.attackSeq,
      power: sp.power,
      effect: sp.effect,
      attackerAtk: fA.atk,
      attackerX: fA.x,
      attackerFacing: fA.facing,
      ignoreGuard: true,
      ignoreShield: true,
    });
  }
  if (preB.grabThrowTriggered && fA.action === 'grabbed') {
    const sp = getActiveSpecialSpec(fB)!;
    fB.grabHit = false;
    applyHit(fA, {
      castId: fB.attackSeq,
      power: sp.power,
      effect: sp.effect,
      attackerAtk: fB.atk,
      attackerX: fB.x,
      attackerFacing: fB.facing,
      ignoreGuard: true,
      ignoreShield: true,
    });
  }

  // Apply projectile & trap hits
  for (const ev of projHitsOnB) {
    if (fB.hp > 0) applyHit(fB, ev);
  }
  for (const ev of projHitsOnA) {
    if (fA.hp > 0) applyHit(fA, ev);
  }
  for (const ev of trapHitsOnB) {
    if (fB.hp > 0) applyHit(fB, ev);
  }
  for (const ev of trapHitsOnA) {
    if (fA.hp > 0) applyHit(fA, ev);
  }

  // If a grabber was hit & interrupted while holding, release the grabbed opponent
  if (fA.action === 'grabbed' && !(fB.action === 'special' && fB.grabHit)) {
    enterAction(fA, 'idle');
  }
  if (fB.action === 'grabbed' && !(fA.action === 'special' && fA.grabHit)) {
    enterAction(fB, 'idle');
  }

  // Phase 4: match end resolution
  let winner: MatchState['winner'] = null;
  let endReason: MatchState['endReason'] = null;

  if (fA.hp === 0 && fB.hp === 0) {
    winner = 'draw';
    endReason = 'ko';
  } else if (fA.hp === 0) {
    winner = 1;
    endReason = 'ko';
  } else if (fB.hp === 0) {
    winner = 0;
    endReason = 'ko';
  } else if (nextTick >= MAX_TICKS) {
    const lhs = fA.hp * fB.maxHp;
    const rhs = fB.hp * fA.maxHp;
    if (lhs > rhs) {
      winner = 0;
    } else if (rhs > lhs) {
      winner = 1;
    } else {
      winner = 'draw';
    }
    endReason = 'timeout';
  }

  // Clear all projectiles and traps once winner is decided
  return {
    tick: nextTick,
    rng,
    fighters: [fA, fB],
    projectiles: winner !== null ? [] : remainingProjectiles,
    traps: winner !== null ? [] : remainingTraps,
    winner,
    endReason,
    ...(singleSpecial ? { singleSpecial: true } : {}),
  };
}

export function hashState(state: MatchState): string {
  const payload = JSON.stringify(state);
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x84222325cbf29ce4n;
  const prime1 = 0x100000001b3n;
  const prime2 = 0x100000001b5n;
  const mask64 = 0xffffffffffffffffn;

  for (let i = 0; i < payload.length; i += 1) {
    const c = BigInt(payload.charCodeAt(i));
    h1 = ((h1 ^ c) * prime1) & mask64;
    h2 = ((h2 ^ (c + BigInt(i))) * prime2) & mask64;
  }

  return h1.toString(16).padStart(16, '0') + h2.toString(16).padStart(16, '0');
}
