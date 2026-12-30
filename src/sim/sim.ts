import { statsAtLevel } from '../gen/growth.ts';
import { ACTIONS } from './actions.ts';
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
  RUN_SPEED_X,
  STAGE_MAX_X,
  STAGE_MAX_Z,
  STAGE_MIN_X,
  STAGE_MIN_Z,
  START_X_A,
  START_X_B,
  START_Z,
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
  SpecialCommand,
} from './types.ts';

function clamp(v: number, min: number, max: number): number {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

export function nextRng(state: number): number {
  // xorshift32 (non-zero seed guaranteed)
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

/**
 * M2 hook: parses defend + direction + attack input command.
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

export function mirrorInput(input: Input): Input {
  const hasLeft = (input & INPUT_LEFT) !== 0;
  const hasRight = (input & INPUT_RIGHT) !== 0;
  let mirrored = input & ~(INPUT_LEFT | INPUT_RIGHT);
  if (hasLeft) mirrored |= INPUT_RIGHT;
  if (hasRight) mirrored |= INPUT_LEFT;
  return mirrored;
}

function createFighterState(
  config: MatchConfig['fighters'][0],
  x: number,
  facing: Facing,
): FighterState {
  const stats = statsAtLevel(config.fighter, config.level);
  return {
    characterId: config.fighter.characterId,
    paletteId: config.fighter.paletteId,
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
    comboHits: 0,
    hasHit: false,
    usedAirAttack: false,
    prevInput: 0,
    lastTapDir: 0,
    lastTapTick: -100,
  };
}

export function createMatch(config: MatchConfig): MatchState {
  const seed = ((config.seed ?? 1) >>> 0) || 1;
  return {
    tick: 0,
    rng: seed,
    fighters: [
      createFighterState(config.fighters[0], START_X_A, 1),
      createFighterState(config.fighters[1], START_X_B, -1),
    ],
    winner: null,
    endReason: null,
  };
}

function enterAction(f: FighterState, action: ActionId): void {
  f.action = action;
  f.actionTick = 0;
  f.hasHit = false;
  if (action !== 'hurt') {
    f.comboHits = 0;
  }
  if (action === 'idle' || action === 'walk' || action === 'defend' || action === 'airLand') {
    f.usedAirAttack = false;
  }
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

function updateFighterPreHit(f: FighterState, input: Input, tick: number): FighterState {
  const next: FighterState = { ...f };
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
  if (next.action === 'hurt') {
    const nextTick = next.actionTick + 1;
    if (nextTick >= next.hurtDuration) {
      enterAction(next, 'idle');
      next.hurtDuration = 0;
    } else {
      next.actionTick = nextTick;
    }
  } else if (currentSpec.totalTicks !== null) {
    const nextTick = next.actionTick + 1;
    // Check recovery cancel for combo attacks (jab1 -> jab2 -> jab3)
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
  } else if (next.action === 'defend' || next.action === 'jump' || next.action === 'airAttack' || next.action === 'fall') {
    next.actionTick += 1;
  }

  // State transitions & velocity based on current action
  const action = next.action;
  if (action === 'idle' || action === 'walk') {
    if ((input & INPUT_DEFEND) !== 0) {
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
    if ((input & INPUT_DEFEND) !== 0) {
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
      // Opposite direction stops run
      enterAction(next, 'idle');
      next.vx = 0;
      next.vz = 0;
    } else {
      next.actionTick += 1;
      next.vx = next.facing * RUN_SPEED_X;
      next.vz = dirZ * WALK_SPEED_Z;
    }
  } else if (action === 'defend') {
    if ((input & INPUT_DEFEND) === 0) {
      enterAction(next, 'idle');
    }
    next.vx = 0;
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
  } else if (
    action === 'jab1' ||
    action === 'jab2' ||
    action === 'jab3' ||
    action === 'airLand' ||
    action === 'hurt' ||
    action === 'down' ||
    action === 'getup' ||
    action === 'ko'
  ) {
    next.vx = 0;
    next.vz = 0;
  }

  // Integrate physics
  next.x = clamp(next.x + next.vx, STAGE_MIN_X, STAGE_MAX_X);
  next.z = clamp(next.z + next.vz, STAGE_MIN_Z, STAGE_MAX_Z);

  const postSpec = ACTIONS[next.action];
  if (postSpec.airborne) {
    next.y += next.vy;
    next.vy -= GRAVITY;
    if (next.y <= 0) {
      next.y = 0;
      next.vy = 0;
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
  } else {
    next.y = 0;
    next.vy = 0;
  }

  next.prevInput = input;
  return next;
}

type HitEvent = {
  power: number;
  hitstun: number;
  knockdown: boolean;
  attackerAtk: number;
  attackerX: number;
  attackerFacing: Facing;
};

function checkHit(attacker: FighterState, defender: FighterState): HitEvent | null {
  if (attacker.hasHit) return null;
  if (!isAttackActive(attacker)) return null;
  if (ACTIONS[defender.action].invincible) return null;

  const spec = ACTIONS[attacker.action];
  const relX = (defender.x - attacker.x) * attacker.facing;
  if (relX < 0 || relX > spec.hitboxRange) return null;
  if (Math.abs(defender.z - attacker.z) > Z_HIT_THRESHOLD) return null;
  if (Math.abs(defender.y - attacker.y) > CHAR_HEIGHT) return null;

  return {
    power: spec.power,
    hitstun: spec.hitstun,
    knockdown: spec.knockdown,
    attackerAtk: attacker.atk,
    attackerX: attacker.x,
    attackerFacing: attacker.facing,
  };
}

function applyHit(defender: FighterState, hit: HitEvent): void {
  const rawDamage = calcDamage(hit.power, hit.attackerAtk, defender.def);
  const fromFront = (hit.attackerX - defender.x) * defender.facing >= 0;
  const blocked = isGuardActive(defender) && fromFront;
  const damage = blocked ? calcBlockedDamage(rawDamage) : rawDamage;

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

  if (blocked) {
    // Guard absorbs hitstun and knockdown; does not count toward comboHits
    return;
  }

  const nextComboHits = defender.action === 'hurt' ? defender.comboHits + 1 : 1;
  const forceKnockdown = nextComboHits >= 3;

  if (hit.knockdown || forceKnockdown || defender.y > 0) {
    enterAction(defender, 'fall');
    defender.vy = FALL_VY;
    defender.vx = hit.attackerFacing * FALL_VX;
    defender.vz = 0;
  } else {
    enterAction(defender, 'hurt');
    defender.hurtDuration = hit.hitstun;
    defender.comboHits = nextComboHits;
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

  // Phase 1: independent movement & action updates
  const fA = updateFighterPreHit(state.fighters[0], inputs[0], nextTick);
  const fB = updateFighterPreHit(state.fighters[1], inputs[1], nextTick);

  // Phase 2: evaluate hits simultaneously before mutating either fighter
  const hitOnB = checkHit(fA, fB);
  const hitOnA = checkHit(fB, fA);

  // Phase 3: mark hasHit on both attackers first, then apply hits symmetrically
  if (hitOnB !== null) {
    fA.hasHit = true;
  }
  if (hitOnA !== null) {
    fB.hasHit = true;
  }
  if (hitOnB !== null) {
    applyHit(fB, hitOnB);
  }
  if (hitOnA !== null) {
    applyHit(fA, hitOnA);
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
    // Compare hp / maxHp via integer cross-multiplication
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

  return {
    tick: nextTick,
    rng,
    fighters: [fA, fB],
    winner,
    endReason,
  };
}

export function hashState(state: MatchState): string {
  // Deterministic 128-bit hash (two 64-bit FNV-1a lanes) over canonical JSON, zero node:* deps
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
