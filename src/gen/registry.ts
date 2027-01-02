import type {
  CharacterId,
  CharacterSpec,
  GrowthCurve,
  GrowthId,
  GrowthSpec,
  MoveSlot,
  MoveTier,
  MoveTriple,
} from './types.ts';

export const RULE_VERSION = 'v1' as const;
export const PALETTE_COUNT = 12;
export const MIN_LEVEL = 1;
export const MAX_LEVEL = 30;

export const CHARACTERS: Readonly<Record<CharacterId, CharacterSpec>> = {
  0: {
    id: 0,
    code: 'forge',
    name: '鐵衛（重甲騎士）',
    role: '重拳',
    moves: ['破甲重斬', '火星濺射', '盾肩衝撞', '烈焰波', '天墜斬', '百鍊連斬'],
  },
  1: {
    id: 1,
    code: 'chime',
    name: '嵐葉（精靈遊俠）',
    role: '快踢',
    moves: ['迴旋踢', '疾風突刺', '飛刃', '風刃', '二段跳踢', '亂舞雙刃'],
  },
  2: {
    id: 2,
    code: 'ember',
    name: '緋羽（弓箭手）',
    role: '投射',
    moves: ['火焰箭', '連珠箭', '鐵蒺藜', '迴弓掃', '護身架勢', '箭雨'],
  },
  3: {
    id: 3,
    code: 'volt',
    name: '曜獅（獅族祭司）',
    role: '控制',
    moves: ['日輪掌', '聖印陷阱', '瞬光', '曜光波', '曜日護盾', '天雷落'],
  },
  4: {
    id: 4,
    code: 'moss',
    name: '青禾（德魯伊）',
    role: '中距',
    moves: ['藤鞭', '種子彈', '破土根', '花粉霧', '橡杖斬', '回春'],
  },
  5: {
    id: 5,
    code: 'tide',
    name: '深藍（海民勇士）',
    role: '抓投',
    moves: ['錨鍊鉤', '氣泡牢', '浪頭撞', '深潛突襲', '水壓炮', '漩渦摔'],
  },
};

export const CHARACTER_COUNT = Object.keys(CHARACTERS).length;

/**
 * Per-character move rarity tiers indexed by slot 0..5.
 * Every character has exactly 1 elite, 2 rare, and 3 common moves.
 */
export const MOVE_TIERS: Readonly<
  Record<CharacterId, readonly [MoveTier, MoveTier, MoveTier, MoveTier, MoveTier, MoveTier]>
> = {
  // 0 forge: elite 0 破甲重斬; rare 5 百鍊連斬, 4 天墜斬; common 1,2,3
  0: ['elite', 'common', 'common', 'common', 'rare', 'rare'],
  // 1 chime: elite 5 亂舞雙刃; rare 1 疾風突刺, 0 迴旋踢; common 2,3,4
  1: ['rare', 'rare', 'common', 'common', 'common', 'elite'],
  // 2 ember: elite 4 護身架勢; rare 1 連珠箭, 3 迴弓掃; common 0,2,5
  2: ['common', 'rare', 'common', 'rare', 'elite', 'common'],
  // 3 volt: elite 0 日輪掌; rare 4 曜日護盾, 3 曜光波; common 1,2,5
  3: ['elite', 'common', 'common', 'rare', 'rare', 'common'],
  // 4 moss: elite 4 橡杖斬; rare 0 藤鞭, 5 回春; common 1,2,3
  4: ['rare', 'common', 'common', 'common', 'elite', 'rare'],
  // 5 tide: elite 5 漩渦摔; rare 2 浪頭撞, 0 錨鍊鉤; common 1,3,4
  5: ['rare', 'common', 'rare', 'common', 'common', 'elite'],
};

export function getMoveTier(characterId: CharacterId, slot: MoveSlot): MoveTier {
  return MOVE_TIERS[characterId][slot];
}

export const MOVE_COMBINATIONS: readonly MoveTriple[] = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 1, 4],
  [0, 1, 5],
  [0, 2, 3],
  [0, 2, 4],
  [0, 2, 5],
  [0, 3, 4],
  [0, 3, 5],
  [0, 4, 5],
  [1, 2, 3],
  [1, 2, 4],
  [1, 2, 5],
  [1, 3, 4],
  [1, 3, 5],
  [1, 4, 5],
  [2, 3, 4],
  [2, 3, 5],
  [2, 4, 5],
  [3, 4, 5],
] as const;

export const GROWTHS: Readonly<Record<GrowthId, GrowthSpec>> = {
  0: { id: 0, name: '均衡', bonus: { hp: 60, atk: 60, def: 60 }, curve: 'linear' },
  1: { id: 1, name: '攻勢', bonus: { hp: 45, atk: 90, def: 45 }, curve: 'linear' },
  2: { id: 2, name: '鐵壁', bonus: { hp: 45, atk: 45, def: 90 }, curve: 'linear' },
  3: { id: 3, name: '巨體', bonus: { hp: 90, atk: 45, def: 45 }, curve: 'linear' },
  4: { id: 4, name: '早熟', bonus: { hp: 60, atk: 60, def: 60 }, curve: 'early' },
  5: { id: 5, name: '大器晚成', bonus: { hp: 65, atk: 65, def: 65 }, curve: 'late' },
};

export const GROWTH_COUNT = Object.keys(GROWTHS).length;

export const GROWTH_CURVES: Readonly<Record<GrowthCurve, (level: number) => number>> = {
  linear: (level) => Math.floor(((level - 1) * 1000) / 29),
  early: (level) =>
    level <= 15
      ? Math.floor(((level - 1) * 700) / 14)
      : 700 + Math.floor(((level - 15) * 300) / 15),
  late: (level) =>
    level <= 15
      ? Math.floor(((level - 1) * 300) / 14)
      : 300 + Math.floor(((level - 15) * 700) / 15),
};
