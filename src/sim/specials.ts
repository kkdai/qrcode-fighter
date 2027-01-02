import type { CharacterId, MoveSlot } from '../gen/types.ts';

export type SpecialKind =
  | 'melee'
  | 'projectile'
  | 'lunge'
  | 'area'
  | 'trap'
  | 'grab'
  | 'teleport'
  | 'shield'
  | 'heal';

export type SpecialEffect =
  | { readonly type: 'none' }
  | { readonly type: 'hit' }
  | { readonly type: 'down' }
  | { readonly type: 'stun'; readonly ticks: number }
  | { readonly type: 'push'; readonly distance: number };

export type SpecialSpec = {
  readonly characterId: CharacterId;
  readonly slot: MoveSlot;
  readonly name: string;
  readonly kind: SpecialKind;
  readonly startup: number;
  readonly active: number;
  readonly recovery: number;
  readonly power: number;
  readonly effect: SpecialEffect;
  readonly cooldownSec: number;
  // Kind-specific parameters (all optional, data-driven)
  readonly range?: number;
  readonly hits?: number;
  readonly speed?: number;
  readonly count?: number;
  readonly interval?: number;
  readonly life?: number;
  readonly zHalf?: number;
  readonly offset?: number;
  readonly rx?: number;
  readonly rz?: number;
  readonly arm?: number;
  readonly hopVy?: number;
  readonly pull?: boolean;
  readonly distance?: number;
  readonly invincibleStartup?: boolean;
  readonly duration?: number;
  readonly reduce?: number;
  readonly pct?: number;
  readonly uses?: number;
};

export const SPECIALS: Readonly<Record<CharacterId, readonly [SpecialSpec, SpecialSpec, SpecialSpec, SpecialSpec, SpecialSpec, SpecialSpec]>> = {
  // 0: forge 鐵衛
  0: [
    {
      characterId: 0, slot: 0, name: '破甲重斬', kind: 'melee',
      startup: 12, active: 4, recovery: 18, power: 110, effect: { type: 'down' },
      range: 8000, cooldownSec: 4,
    },
    {
      characterId: 0, slot: 1, name: '火星濺射', kind: 'projectile',
      startup: 10, active: 1, recovery: 20, power: 25, effect: { type: 'hit' },
      speed: 700, count: 3, interval: 4, life: 25, zHalf: 2500, cooldownSec: 4,
    },
    {
      characterId: 0, slot: 2, name: '盾肩衝撞', kind: 'lunge',
      startup: 10, active: 18, recovery: 20, power: 90, effect: { type: 'down' },
      speed: 800, cooldownSec: 5,
    },
    {
      characterId: 0, slot: 3, name: '烈焰波', kind: 'projectile',
      startup: 18, active: 1, recovery: 24, power: 80, effect: { type: 'down' },
      speed: 500, count: 1, life: 90, zHalf: 2000, cooldownSec: 6,
    },
    {
      characterId: 0, slot: 4, name: '天墜斬', kind: 'area',
      startup: 24, active: 4, recovery: 26, power: 140, effect: { type: 'down' },
      offset: 6000, rx: 5000, rz: 3000, cooldownSec: 8,
    },
    {
      characterId: 0, slot: 5, name: '百鍊連斬', kind: 'melee',
      startup: 8, active: 36, recovery: 18, power: 22, effect: { type: 'hit' },
      range: 7500, hits: 5, cooldownSec: 6,
    },
  ],
  // 1: chime 嵐葉
  1: [
    {
      characterId: 1, slot: 0, name: '迴旋踢', kind: 'area',
      startup: 8, active: 10, recovery: 16, power: 70, effect: { type: 'down' },
      offset: 0, rx: 7500, rz: 2500, cooldownSec: 4,
    },
    {
      characterId: 1, slot: 1, name: '疾風突刺', kind: 'lunge',
      startup: 6, active: 20, recovery: 16, power: 70, effect: { type: 'down' },
      speed: 1100, cooldownSec: 5,
    },
    {
      characterId: 1, slot: 2, name: '飛刃', kind: 'projectile',
      startup: 14, active: 1, recovery: 18, power: 65, effect: { type: 'stun', ticks: 30 },
      speed: 650, count: 1, life: 60, zHalf: 1800, cooldownSec: 4,
    },
    {
      characterId: 1, slot: 3, name: '風刃', kind: 'projectile',
      startup: 12, active: 1, recovery: 20, power: 40, effect: { type: 'hit' },
      speed: 900, count: 2, interval: 10, life: 60, zHalf: 1500, cooldownSec: 5,
    },
    {
      characterId: 1, slot: 4, name: '二段跳踢', kind: 'lunge',
      startup: 8, active: 24, recovery: 14, power: 40, effect: { type: 'hit' },
      speed: 600, hits: 2, hopVy: 700, cooldownSec: 5,
    },
    {
      characterId: 1, slot: 5, name: '亂舞雙刃', kind: 'melee',
      startup: 6, active: 40, recovery: 22, power: 18, effect: { type: 'hit' },
      range: 7500, hits: 6, cooldownSec: 7,
    },
  ],
  // 2: ember 緋羽
  2: [
    {
      characterId: 2, slot: 0, name: '火焰箭', kind: 'projectile',
      startup: 14, active: 1, recovery: 18, power: 70, effect: { type: 'down' },
      speed: 600, count: 1, life: 90, zHalf: 1800, cooldownSec: 3,
    },
    {
      characterId: 2, slot: 1, name: '連珠箭', kind: 'projectile',
      startup: 10, active: 1, recovery: 24, power: 22, effect: { type: 'hit' },
      speed: 1000, count: 4, interval: 6, life: 50, zHalf: 1200, cooldownSec: 5,
    },
    {
      characterId: 2, slot: 2, name: '鐵蒺藜', kind: 'trap',
      startup: 16, active: 1, recovery: 18, power: 60, effect: { type: 'stun', ticks: 40 },
      offset: 9000, arm: 20, life: 300, rx: 3000, rz: 2000, cooldownSec: 7,
    },
    {
      characterId: 2, slot: 3, name: '迴弓掃', kind: 'area',
      startup: 10, active: 6, recovery: 18, power: 50, effect: { type: 'push', distance: 12000 },
      offset: 6000, rx: 6000, rz: 3500, cooldownSec: 5,
    },
    {
      characterId: 2, slot: 4, name: '護身架勢', kind: 'shield',
      startup: 8, active: 1, recovery: 8, power: 0, effect: { type: 'none' },
      duration: 120, reduce: 30, cooldownSec: 9,
    },
    {
      characterId: 2, slot: 5, name: '箭雨', kind: 'area',
      startup: 22, active: 4, recovery: 20, power: 120, effect: { type: 'down' },
      offset: 10000, rx: 6000, rz: 3000, cooldownSec: 8,
    },
  ],
  // 3: volt 曜獅
  3: [
    {
      characterId: 3, slot: 0, name: '日輪掌', kind: 'melee',
      startup: 8, active: 4, recovery: 16, power: 60, effect: { type: 'stun', ticks: 36 },
      range: 7500, cooldownSec: 4,
    },
    {
      characterId: 3, slot: 1, name: '聖印陷阱', kind: 'trap',
      startup: 18, active: 1, recovery: 16, power: 50, effect: { type: 'stun', ticks: 60 },
      offset: 7000, arm: 30, life: 420, rx: 2500, rz: 2000, cooldownSec: 8,
    },
    {
      characterId: 3, slot: 2, name: '瞬光', kind: 'teleport',
      startup: 10, active: 4, recovery: 16, power: 50, effect: { type: 'hit' },
      distance: 20000, range: 6000, cooldownSec: 5,
    },
    {
      characterId: 3, slot: 3, name: '曜光波', kind: 'projectile',
      startup: 22, active: 1, recovery: 22, power: 90, effect: { type: 'down' },
      speed: 1200, count: 1, life: 40, zHalf: 1500, cooldownSec: 6,
    },
    {
      characterId: 3, slot: 4, name: '曜日護盾', kind: 'shield',
      startup: 6, active: 1, recovery: 10, power: 0, effect: { type: 'none' },
      duration: 90, reduce: 20, cooldownSec: 9,
    },
    {
      characterId: 3, slot: 5, name: '天雷落', kind: 'area',
      startup: 24, active: 4, recovery: 20, power: 130, effect: { type: 'down' },
      offset: 12000, rx: 7000, rz: 2500, cooldownSec: 8,
    },
  ],
  // 4: moss 青禾
  4: [
    {
      characterId: 4, slot: 0, name: '藤鞭', kind: 'melee',
      startup: 12, active: 6, recovery: 18, power: 65, effect: { type: 'hit' },
      range: 14000, cooldownSec: 3,
    },
    {
      characterId: 4, slot: 1, name: '種子彈', kind: 'projectile',
      startup: 10, active: 1, recovery: 18, power: 20, effect: { type: 'hit' },
      speed: 800, count: 3, interval: 8, life: 50, zHalf: 1500, cooldownSec: 4,
    },
    {
      characterId: 4, slot: 2, name: '破土根', kind: 'area',
      startup: 20, active: 6, recovery: 18, power: 100, effect: { type: 'down' },
      offset: 10500, rx: 5500, rz: 2500, cooldownSec: 6,
    },
    {
      characterId: 4, slot: 3, name: '花粉霧', kind: 'area',
      startup: 14, active: 12, recovery: 20, power: 30, effect: { type: 'stun', ticks: 45 },
      offset: 7000, rx: 6000, rz: 4000, cooldownSec: 7,
    },
    {
      characterId: 4, slot: 4, name: '橡杖斬', kind: 'lunge',
      startup: 8, active: 10, recovery: 20, power: 115, effect: { type: 'down' },
      speed: 800, cooldownSec: 4,
    },
    {
      characterId: 4, slot: 5, name: '回春', kind: 'heal',
      startup: 30, active: 1, recovery: 20, power: 0, effect: { type: 'none' },
      pct: 15, uses: 2, cooldownSec: 10,
    },
  ],
  // 5: tide 深藍
  5: [
    {
      characterId: 5, slot: 0, name: '錨鍊鉤', kind: 'grab',
      startup: 16, active: 4, recovery: 28, power: 70, effect: { type: 'down' },
      range: 16000, pull: true, cooldownSec: 6,
    },
    {
      characterId: 5, slot: 1, name: '氣泡牢', kind: 'projectile',
      startup: 18, active: 1, recovery: 20, power: 30, effect: { type: 'stun', ticks: 60 },
      speed: 350, count: 1, life: 120, zHalf: 2500, cooldownSec: 8,
    },
    {
      characterId: 5, slot: 2, name: '浪頭撞', kind: 'lunge',
      startup: 12, active: 16, recovery: 22, power: 85, effect: { type: 'down' },
      speed: 800, cooldownSec: 5,
    },
    {
      characterId: 5, slot: 3, name: '深潛突襲', kind: 'teleport',
      startup: 24, active: 4, recovery: 20, power: 90, effect: { type: 'down' },
      distance: 24000, range: 7000, invincibleStartup: true, cooldownSec: 8,
    },
    {
      characterId: 5, slot: 4, name: '水壓炮', kind: 'projectile',
      startup: 20, active: 1, recovery: 26, power: 100, effect: { type: 'down' },
      speed: 1000, count: 1, life: 50, zHalf: 1800, cooldownSec: 7,
    },
    {
      characterId: 5, slot: 5, name: '漩渦摔', kind: 'grab',
      startup: 8, active: 4, recovery: 30, power: 130, effect: { type: 'down' },
      range: 6500, cooldownSec: 7,
    },
  ],
};

export type SpecialRev = 1 | 2;

/** Legacy rev-1 stat overrides for the 4 moves buffed in balance rev 2 (preserved for replay parity). */
const SPECIAL_REV1_OVERRIDES: Readonly<Record<string, SpecialSpec>> = {
  '2:5': {
    characterId: 2, slot: 5, name: '箭雨', kind: 'area',
    startup: 30, active: 4, recovery: 20, power: 120, effect: { type: 'down' },
    offset: 12000, rx: 4000, rz: 3000, cooldownSec: 8,
  },
  '3:5': {
    characterId: 3, slot: 5, name: '天雷落', kind: 'area',
    startup: 36, active: 4, recovery: 20, power: 130, effect: { type: 'down' },
    offset: 18000, rx: 3500, rz: 2500, cooldownSec: 8,
  },
  '4:2': {
    characterId: 4, slot: 2, name: '破土根', kind: 'area',
    startup: 28, active: 6, recovery: 18, power: 100, effect: { type: 'down' },
    offset: 15000, rx: 3000, rz: 2500, cooldownSec: 6,
  },
  '4:4': {
    characterId: 4, slot: 4, name: '橡杖斬', kind: 'lunge',
    startup: 12, active: 10, recovery: 20, power: 95, effect: { type: 'down' },
    speed: 700, cooldownSec: 5,
  },
};

export function getSpecial(
  characterId: CharacterId,
  slot: MoveSlot,
  rev: SpecialRev = 2,
): SpecialSpec {
  if (rev === 1) {
    const legacy = SPECIAL_REV1_OVERRIDES[`${characterId}:${slot}`];
    if (legacy) return legacy;
  }
  return SPECIALS[characterId][slot];
}
