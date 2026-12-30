import type {
  CharacterId,
  CharacterSpec,
  GrowthCurve,
  GrowthId,
  GrowthSpec,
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
    name: '鍛哥（鐵匠）',
    role: '重拳',
    moves: ['鐵砧拳', '火星濺射', '風箱衝撞', '淬火波', '大槌落', '百鍊連打'],
  },
  1: {
    id: 1,
    code: 'chime',
    name: '風鈴（快遞員）',
    role: '快踢',
    moves: ['迴旋踢', '急件衝刺', '紙箱飛擲', '鈴風刃', '二段跳踢', '限時連踢'],
  },
  2: {
    id: 2,
    code: 'ember',
    name: '炭叔（烤攤主）',
    role: '投射',
    moves: ['炭火彈', '竹籤連射', '油鍋潑灑', '熱浪扇', '鐵板盾', '爆米香'],
  },
  3: {
    id: 3,
    code: 'volt',
    name: '閃閃（電工）',
    role: '控制',
    moves: ['電弧掌', '線圈陷阱', '跳電瞬移', '高壓波', '絕緣護罩', '雷擊落'],
  },
  4: {
    id: 4,
    code: 'moss',
    name: '青禾（園藝師）',
    role: '中距',
    moves: ['藤鞭', '種子彈', '破土根', '花粉霧', '修枝斬', '回春'],
  },
  5: {
    id: 5,
    code: 'tide',
    name: '深藍（潛水員）',
    role: '抓投',
    moves: ['錨鍊鉤', '氣泡牢', '浪頭撞', '深潛突襲', '水壓炮', '漩渦摔'],
  },
};

export const CHARACTER_COUNT = Object.keys(CHARACTERS).length;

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
