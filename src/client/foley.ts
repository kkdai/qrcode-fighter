import type { CharacterId, MoveSlot } from '../gen/types.ts';
import { ACTIONS, STAGE_MAX_X, getSpecial } from '../sim/index.ts';
import type { ActionId, FighterState, MatchState, Side } from '../sim/index.ts';
import type { ImpactEvent } from './impact.ts';

/**
 * Animation frame durations (ticks/frame) matching public/sprites/*.json walk & run.
 * Verified by unit test against every character sprite JSON so footsteps never desync.
 */
export const WALK_FRAME_TICKS = 4;
export const RUN_FRAME_TICKS = 3;
export const LOCOMOTION_FRAME_COUNT = 8;
export const FOOTSTEP_MIN_INTERVAL_TICKS = 9;

export type ShoeMaterial = 'metal' | 'leather' | 'cloth';

export const SHOE_MATERIAL: Readonly<Record<CharacterId, ShoeMaterial>> = {
  0: 'metal', // forge
  1: 'leather', // chime
  2: 'leather', // ember
  3: 'cloth', // volt
  4: 'cloth', // moss
  5: 'leather', // tide
};

export type FoleySampleName =
  | 'step_metal'
  | 'land_metal'
  | 'step_leather'
  | 'land_leather'
  | 'step_cloth'
  | 'land_cloth'
  | 'fall_metal'
  | 'fall_soft'
  | 'swing_sword'
  | 'swing_heavy'
  | 'swing_dagger'
  | 'swing_staff'
  | 'swing_body'
  | 'swing_anchor'
  | 'hit_blade'
  | 'hit_wood'
  | 'hit_anchor'
  | 'block_blade'
  | 'block_wood'
  | 'armor'
  | 'magic'
  | 'water'
  | 'leaves'
  | 'bow';

export type FoleyCategory = 'footstep' | 'movement' | 'swing' | 'hit' | 'block';

export type FoleyEvent = {
  name: FoleySampleName;
  side: Side;
  gain: number;
  delay?: number;
  rate?: number;
  category: FoleyCategory;
};

export type FoleyState = {
  lastStepTick: [number, number];
  fallPlayed: [boolean, boolean];
};

export function createFoleyState(): FoleyState {
  return {
    lastStepTick: [-1000, -1000],
    fallPlayed: [false, false],
  };
}

export type NormalAttackAction = 'jab1' | 'jab2' | 'jab3' | 'runAttack' | 'airAttack';

export type SwingSoundName =
  | 'swing_sword'
  | 'swing_heavy'
  | 'swing_dagger'
  | 'swing_staff'
  | 'swing_body'
  | 'swing_anchor';

export const NORMAL_ATTACK_SWING: Readonly<
  Record<CharacterId, Readonly<Record<NormalAttackAction, SwingSoundName>>>
> = {
  0: {
    jab1: 'swing_sword',
    jab2: 'swing_sword',
    jab3: 'swing_heavy',
    runAttack: 'swing_sword',
    airAttack: 'swing_heavy',
  },
  1: {
    jab1: 'swing_dagger',
    jab2: 'swing_dagger',
    jab3: 'swing_body',
    runAttack: 'swing_dagger',
    airAttack: 'swing_body',
  },
  2: {
    jab1: 'swing_staff',
    jab2: 'swing_body',
    jab3: 'swing_body',
    runAttack: 'swing_body',
    airAttack: 'swing_body',
  },
  3: {
    jab1: 'swing_staff',
    jab2: 'swing_body',
    jab3: 'swing_staff',
    runAttack: 'swing_staff',
    airAttack: 'swing_staff',
  },
  4: {
    jab1: 'swing_staff',
    jab2: 'swing_body',
    jab3: 'swing_staff',
    runAttack: 'swing_staff',
    airAttack: 'swing_staff',
  },
  5: {
    jab1: 'swing_body',
    jab2: 'swing_anchor',
    jab3: 'swing_anchor',
    runAttack: 'swing_anchor',
    airAttack: 'swing_anchor',
  },
};

export type SpecialFoleyEntry = {
  readonly mode: 'startup' | 'multiHit' | 'perShot';
  readonly sounds: readonly { readonly name: FoleySampleName; readonly gain?: number }[];
};

/** Data-driven per-character, per-slot special foley table (6 x 6 = 36 moves). */
export const SPECIAL_FOLEY_TABLE: Readonly<
  Record<
    CharacterId,
    readonly [
      SpecialFoleyEntry,
      SpecialFoleyEntry,
      SpecialFoleyEntry,
      SpecialFoleyEntry,
      SpecialFoleyEntry,
      SpecialFoleyEntry,
    ]
  >
> = {
  // 0 forge
  0: [
    { mode: 'startup', sounds: [{ name: 'swing_heavy' }] }, // 0 破甲重斬
    { mode: 'startup', sounds: [{ name: 'swing_sword' }] }, // 1 火星濺射
    { mode: 'startup', sounds: [{ name: 'armor' }, { name: 'swing_body' }] }, // 2 盾肩衝撞
    { mode: 'startup', sounds: [{ name: 'swing_heavy' }] }, // 3 烈焰波
    { mode: 'startup', sounds: [{ name: 'swing_heavy' }] }, // 4 天墜斬
    { mode: 'multiHit', sounds: [{ name: 'swing_sword' }] }, // 5 百鍊連斬
  ],
  // 1 chime
  1: [
    { mode: 'startup', sounds: [{ name: 'swing_body' }] }, // 0 迴旋踢
    { mode: 'startup', sounds: [{ name: 'swing_dagger' }] }, // 1 疾風突刺
    { mode: 'startup', sounds: [{ name: 'swing_dagger' }] }, // 2 飛刃
    { mode: 'perShot', sounds: [{ name: 'swing_dagger' }] }, // 3 風刃
    { mode: 'multiHit', sounds: [{ name: 'swing_body' }] }, // 4 二段跳踢
    { mode: 'multiHit', sounds: [{ name: 'swing_dagger' }] }, // 5 亂舞雙刃
  ],
  // 2 ember
  2: [
    { mode: 'startup', sounds: [{ name: 'bow' }] }, // 0 火焰箭
    { mode: 'perShot', sounds: [{ name: 'bow' }] }, // 1 連珠箭
    { mode: 'startup', sounds: [{ name: 'swing_body' }] }, // 2 鐵蒺藜
    { mode: 'startup', sounds: [{ name: 'swing_staff' }] }, // 3 迴弓掃
    { mode: 'startup', sounds: [{ name: 'armor', gain: 0.7 }] }, // 4 護身架勢
    { mode: 'startup', sounds: [{ name: 'bow' }] }, // 5 箭雨
  ],
  // 3 volt
  3: [
    { mode: 'startup', sounds: [{ name: 'swing_body' }, { name: 'magic' }] }, // 0 日輪掌
    { mode: 'startup', sounds: [{ name: 'swing_staff' }, { name: 'magic' }] }, // 1 聖印陷阱
    { mode: 'startup', sounds: [{ name: 'magic' }] }, // 2 瞬光
    { mode: 'startup', sounds: [{ name: 'magic' }] }, // 3 曜光波
    { mode: 'startup', sounds: [{ name: 'magic' }] }, // 4 曜日護盾
    { mode: 'startup', sounds: [{ name: 'magic' }] }, // 5 天雷落
  ],
  // 4 moss
  4: [
    { mode: 'startup', sounds: [{ name: 'swing_staff' }, { name: 'leaves' }] }, // 0 藤鞭
    { mode: 'perShot', sounds: [{ name: 'leaves' }] }, // 1 種子彈
    { mode: 'startup', sounds: [{ name: 'leaves' }, { name: 'swing_staff' }] }, // 2 破土根
    { mode: 'startup', sounds: [{ name: 'leaves' }] }, // 3 花粉霧
    { mode: 'startup', sounds: [{ name: 'swing_staff' }] }, // 4 橡杖斬
    { mode: 'startup', sounds: [{ name: 'magic' }] }, // 5 回春
  ],
  // 5 tide
  5: [
    { mode: 'startup', sounds: [{ name: 'swing_anchor' }] }, // 0 錨鍊鉤
    { mode: 'startup', sounds: [{ name: 'water' }] }, // 1 氣泡牢
    { mode: 'startup', sounds: [{ name: 'swing_body' }, { name: 'water' }] }, // 2 浪頭撞
    { mode: 'startup', sounds: [{ name: 'water' }] }, // 3 深潛突襲
    { mode: 'startup', sounds: [{ name: 'water' }] }, // 4 水壓炮
    { mode: 'startup', sounds: [{ name: 'swing_anchor' }] }, // 5 漩渦摔
  ],
};

function isNormalAttackAction(action: ActionId): action is NormalAttackAction {
  return (
    action === 'jab1' ||
    action === 'jab2' ||
    action === 'jab3' ||
    action === 'runAttack' ||
    action === 'airAttack'
  );
}

function getNormalAttackTriggerTick(action: NormalAttackAction): number {
  if (action === 'airAttack') return 1;
  const activeStart = ACTIONS[action].activeRange?.[0] ?? 3;
  return Math.max(0, activeStart - 3);
}

function getSpecialTriggerTicks(
  f: FighterState,
  slot: MoveSlot,
  entry: SpecialFoleyEntry,
): number[] {
  const sp = getSpecial(f.characterId, slot, f.specialRev ?? 1);
  if (entry.mode === 'multiHit') {
    const hits = Math.max(1, sp.hits ?? 1);
    const ticks: number[] = [];
    for (let k = 0; k < hits; k += 1) {
      const segStart = sp.startup + Math.floor((k * sp.active) / hits);
      ticks.push(Math.max(0, segStart - 3));
    }
    return ticks;
  }
  if (entry.mode === 'perShot') {
    const count = Math.max(1, sp.count ?? 1);
    const interval = sp.interval ?? 0;
    const ticks: number[] = [];
    for (let k = 0; k < count; k += 1) {
      ticks.push(Math.max(0, sp.startup + k * interval - 3));
    }
    return ticks;
  }
  return [Math.max(0, sp.startup - 3)];
}

/** Resolves the primary melee swing class of an attacker's action for hit/block layering. */
function resolveAttackerSwingCategory(f: FighterState): SwingSoundName | null {
  if (isNormalAttackAction(f.action)) {
    return NORMAL_ATTACK_SWING[f.characterId][f.action];
  }
  if (f.action === 'special' && f.specialSlot !== null) {
    const entry = SPECIAL_FOLEY_TABLE[f.characterId][f.specialSlot];
    for (const s of entry.sounds) {
      if (
        s.name === 'swing_sword' ||
        s.name === 'swing_heavy' ||
        s.name === 'swing_dagger' ||
        s.name === 'swing_staff' ||
        s.name === 'swing_anchor' ||
        s.name === 'swing_body'
      ) {
        return s.name;
      }
    }
  }
  return null;
}

export function fighterXToPan(x: number): number {
  const norm = x / STAGE_MAX_X - 0.5;
  return Math.max(-0.5, Math.min(0.5, norm));
}

export function deriveFoley(
  prev: MatchState,
  next: MatchState,
  impacts: readonly ImpactEvent[],
  state?: FoleyState,
  options?: { isCpuOpponent?: boolean },
): FoleyEvent[] {
  const out: FoleyEvent[] = [];
  const isCpu = options?.isCpuOpponent ?? false;

  for (const side of [0, 1] as const) {
    const pF = prev.fighters[side];
    const nF = next.fighters[side];
    const mat = SHOE_MATERIAL[nF.characterId];
    const oppStepMul = side === 1 && isCpu ? 0.75 : 1;

    // Reset knockdown latch once fighter leaves fall/down/ko
    const inFallOrDown = nF.action === 'fall' || nF.action === 'down' || nF.action === 'ko';
    if (!inFallOrDown && state) {
      state.fallPlayed[side] = false;
    }

    // 1. Footsteps (walk: 4 ticks/frame, run: 3 ticks/frame; trigger on frames 0 and 4)
    if (nF.action === 'walk' || nF.action === 'run') {
      const frameTicks = nF.action === 'walk' ? WALK_FRAME_TICKS : RUN_FRAME_TICKS;
      const curFrame = Math.floor(nF.actionTick / frameTicks) % LOCOMOTION_FRAME_COUNT;
      const enteredLocomotion = pF.action !== nF.action;
      const prevFrame = enteredLocomotion
        ? -1
        : Math.floor(pF.actionTick / frameTicks) % LOCOMOTION_FRAME_COUNT;
      if ((curFrame === 0 || curFrame === 4) && curFrame !== prevFrame) {
        const lastTick = state ? state.lastStepTick[side] : -1000;
        if (next.tick - lastTick >= FOOTSTEP_MIN_INTERVAL_TICKS) {
          if (state) state.lastStepTick[side] = next.tick;
          const baseGain = nF.action === 'walk' ? 0.55 : 0.8;
          out.push({
            name: `step_${mat}`,
            side,
            gain: baseGain * oppStepMul,
            category: 'footstep',
          });
        }
      }
    }

    // 2. Jump takeoff
    if (nF.action === 'jump' && pF.action !== 'jump' && pF.y === 0) {
      out.push({
        name: `step_${mat}`,
        side,
        gain: 0.7,
        rate: 1.15,
        category: 'movement',
      });
      out.push({
        name: 'swing_body',
        side,
        gain: 0.35,
        category: 'movement',
      });
    }

    // 3. Body fall / KO landing vs Foot landing (mutually exclusive; fall plays once per knockdown)
    const landedFromAir = pF.y > 0 && nF.y === 0;
    const enteredGroundedDownOrKo =
      pF.y === 0 &&
      nF.y === 0 &&
      (nF.action === 'down' || nF.action === 'ko') &&
      pF.action !== 'down' &&
      pF.action !== 'ko';

    if ((landedFromAir && inFallOrDown) || enteredGroundedDownOrKo) {
      const alreadyPlayed = state ? state.fallPlayed[side] : false;
      if (!alreadyPlayed) {
        if (state) state.fallPlayed[side] = true;
        out.push({
          name: nF.characterId === 0 ? 'fall_metal' : 'fall_soft',
          side,
          gain: 1,
          category: 'movement',
        });
      }
    } else if (landedFromAir && !inFallOrDown) {
      out.push({
        name: `land_${mat}`,
        side,
        gain: 1,
        category: 'movement',
      });
    }

    // 4. Normal attack swings (skipped automatically if interrupted into hurt/fall/ko)
    if (isNormalAttackAction(nF.action)) {
      const triggerTick = getNormalAttackTriggerTick(nF.action);
      const isNewAttackTick =
        pF.action !== nF.action ||
        pF.actionTick !== nF.actionTick ||
        pF.attackSeq !== nF.attackSeq;
      if (nF.actionTick === triggerTick && isNewAttackTick) {
        out.push({
          name: NORMAL_ATTACK_SWING[nF.characterId][nF.action],
          side,
          gain: 0.9,
          category: 'swing',
        });
      }
    }

    // 5. Special attack swings / elemental sounds
    if (nF.action === 'special' && nF.specialSlot !== null) {
      const entry = SPECIAL_FOLEY_TABLE[nF.characterId][nF.specialSlot];
      const triggerTicks = getSpecialTriggerTicks(nF, nF.specialSlot, entry);
      const isNewSpecialTick =
        pF.action !== 'special' ||
        pF.actionTick !== nF.actionTick ||
        pF.attackSeq !== nF.attackSeq;
      if (isNewSpecialTick && triggerTicks.includes(nF.actionTick)) {
        for (const s of entry.sounds) {
          out.push({
            name: s.name,
            side,
            gain: s.gain ?? 0.9,
            category: 'swing',
          });
        }
      }
    }
  }

  // 6. Hit & Block layers (layered on top of synth hits/blocks)
  for (const ev of impacts) {
    const pA = prev.fighters[ev.attacker];
    const nA = next.fighters[ev.attacker];
    const swing = resolveAttackerSwingCategory(nA) ?? resolveAttackerSwingCategory(pA);

    if (ev.level === 'block') {
      const isEmberArrow = ev.source === 'projectile' && pA.characterId === 2;
      if (
        isEmberArrow ||
        (ev.source === 'melee' &&
          (swing === 'swing_sword' ||
            swing === 'swing_heavy' ||
            swing === 'swing_dagger' ||
            swing === 'swing_anchor'))
      ) {
        out.push({
          name: 'block_blade',
          side: ev.victim,
          gain: 0.85,
          category: 'block',
        });
      } else if (ev.source === 'melee' && swing === 'swing_staff') {
        out.push({
          name: 'block_wood',
          side: ev.victim,
          gain: 0.8,
          category: 'block',
        });
      }
      continue;
    }

    const hitGain =
      ev.level === 'light'
        ? 0.6
        : ev.level === 'medium'
          ? 0.75
          : ev.level === 'heavy'
            ? 0.9
            : 1.0;

    if (ev.source === 'melee') {
      if (swing === 'swing_sword' || swing === 'swing_heavy' || swing === 'swing_dagger') {
        out.push({ name: 'hit_blade', side: ev.victim, gain: hitGain, category: 'hit' });
      } else if (swing === 'swing_staff') {
        out.push({ name: 'hit_wood', side: ev.victim, gain: hitGain, category: 'hit' });
      } else if (swing === 'swing_anchor') {
        out.push({ name: 'hit_anchor', side: ev.victim, gain: hitGain, category: 'hit' });
      }
    } else if (ev.source === 'projectile' && pA.characterId === 2) {
      out.push({ name: 'hit_blade', side: ev.victim, gain: 0.7, category: 'hit' });
    }
  }

  return out;
}
