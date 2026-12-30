import type { GrowthCurve } from '../gen/types.ts';
import type { SpecialKind } from '../sim/index.ts';

export const KIND_LABELS: Readonly<Record<SpecialKind, string>> = {
  melee: '近戰',
  projectile: '飛彈',
  lunge: '突進',
  area: '範圍',
  trap: '陷阱',
  grab: '抓投',
  teleport: '瞬移',
  shield: '護盾',
  heal: '回復',
};

export const CURVE_SHORT_LABELS: Readonly<Record<GrowthCurve, string>> = {
  linear: '穩定',
  early: '早熟型',
  late: '晚成型',
};

export const CURVE_DESC_LABELS: Readonly<Record<GrowthCurve, string>> = {
  linear: '穩定平均成長',
  early: '前期成長特別快，中後期漸緩',
  late: '前期較慢，過 Lv.15 後大幅追上',
};
