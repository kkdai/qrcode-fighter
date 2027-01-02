import type {
  CharacterId,
  Fighter,
  MoveSlot,
  MoveTriple,
  PaletteId,
  SignatureRule,
} from '../gen/types.ts';
import type { SpecialEffect } from './specials.ts';

export const TICKS_PER_SECOND = 60;
export const MATCH_SECONDS = 90;
export const MAX_TICKS = TICKS_PER_SECOND * MATCH_SECONDS; // 5400

export const UNIT_PER_PX = 100;
export const STAGE_MIN_X = 0;
export const STAGE_MAX_X = 80000;
export const STAGE_MIN_Z = 0;
export const STAGE_MAX_Z = 20000;

export const CHAR_HEIGHT = 8000;
export const Z_HIT_THRESHOLD = 1500;
export const PROJECTILE_HIT_X = 2200;

export const WALK_SPEED_X = 300;
export const WALK_SPEED_Z = 200;
export const RUN_SPEED_X = 600;
export const DOUBLE_TAP_WINDOW = 12;

export const JUMP_VY = 900;
export const FALL_VY = 500;
export const FALL_VX = 250;
export const GRAVITY = 45;

export const START_X_A = 25000;
export const START_X_B = 55000;
export const START_Z = 10000;

export const INPUT_LEFT = 1 << 0;
export const INPUT_RIGHT = 1 << 1;
export const INPUT_UP = 1 << 2;
export const INPUT_DOWN = 1 << 3;
export const INPUT_ATTACK = 1 << 4;
export const INPUT_JUMP = 1 << 5;
export const INPUT_DEFEND = 1 << 6;

export type Input = number;
export type Facing = 1 | -1;
export type Side = 0 | 1;

export type ActionId =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jab1'
  | 'jab2'
  | 'jab3'
  | 'runAttack'
  | 'jump'
  | 'airAttack'
  | 'airLand'
  | 'defend'
  | 'hurt'
  | 'fall'
  | 'down'
  | 'getup'
  | 'ko'
  | 'special'
  | 'grabbed';

export type SpecialCommand = 'forward' | 'up' | 'down' | null;

export type ActionSpec = {
  readonly id: ActionId;
  /** Fixed total ticks; null for open-ended / physics-driven / special actions */
  readonly totalTicks: number | null;
  /** Inclusive [start, end] tick range when attack hitbox is active; null if not an attack */
  readonly activeRange: readonly [number, number] | null;
  /** Active from this tick until landing (for airAttack) */
  readonly activeUntilLand?: number;
  readonly hitboxRange: number;
  readonly power: number;
  readonly hitstun: number;
  readonly knockdown: boolean;
  /** Guard startup ticks before blocking becomes active */
  readonly guardStartup?: number;
  readonly invincible: boolean;
  readonly airborne: boolean;
  /** Action to cancel into when attack is pressed during recovery (after activeRange[1]) */
  readonly recoveryCancelTo?: ActionId;
  /** Action to transition into automatically when totalTicks completes */
  readonly nextOnEnd?: ActionId;
  /** Forward speed during startup+active for lunging attacks (e.g., runAttack) */
  readonly lungeSpeedX?: number;
};

export type ProjectileState = {
  owner: Side;
  castId: number;
  characterId: CharacterId;
  slot: MoveSlot;
  x: number;
  y: number;
  z: number;
  vx: number;
  facing: Facing;
  life: number;
  zHalf: number;
  power: number;
  atk: number;
  effect: SpecialEffect;
};

export type TrapState = {
  owner: Side;
  castId: number;
  characterId: CharacterId;
  slot: MoveSlot;
  x: number;
  z: number;
  facing: Facing;
  armRemaining: number;
  life: number;
  rx: number;
  rz: number;
  power: number;
  atk: number;
  effect: SpecialEffect;
};

export type FighterState = {
  characterId: CharacterId;
  paletteId: PaletteId;
  moves: MoveTriple;
  level: number;
  maxHp: number;
  hp: number;
  atk: number;
  def: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  facing: Facing;
  action: ActionId;
  actionTick: number;
  hurtDuration: number;
  pushbackVel: number;
  pushbackTicks: number;
  comboHits: number;
  lastHitCastId: number;
  attackSeq: number;
  hasHit: boolean;
  usedAirAttack: boolean;
  prevInput: Input;
  lastTapDir: -1 | 0 | 1;
  lastTapTick: number;
  // Special state (M2)
  specialSlot: MoveSlot | null;
  specialSegmentHit: number;
  specialShotsFired: number;
  grabHit: boolean;
  cooldowns: [number, number, number];
  healUses: [number, number, number];
  shieldTicks: number;
  shieldReduce: number;
  /** Set only when MatchConfig.singleSpecial is true (omitted in legacy mode for hash parity). */
  signatureIdx?: 0 | 1 | 2;
  /** Set only when signatureRule === 3 (omitted for rules 1/2 & legacy mode for hash parity). */
  specialRev?: 2;
};

export type MatchWinner = Side | 'draw' | null;
export type EndReason = 'ko' | 'timeout' | null;

export type MatchState = {
  tick: number;
  rng: number;
  fighters: [FighterState, FighterState];
  projectiles: ProjectileState[];
  traps: TrapState[];
  winner: MatchWinner;
  endReason: EndReason;
  /** Set only when MatchConfig.singleSpecial is true (omitted in legacy mode for hash parity). */
  singleSpecial?: boolean;
};

export type MatchFighterConfig = {
  fighter: Fighter;
  level: number;
};

export type MatchConfig = {
  fighters: [MatchFighterConfig, MatchFighterConfig];
  seed?: number;
  singleSpecial?: boolean;
  /** Signature selection rule (1 = legacy default for replay parity, 2 = rarity-weighted). */
  signatureRule?: SignatureRule;
};
