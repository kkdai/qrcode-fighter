import { CHARACTERS } from '../gen/registry.ts';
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
export const ATTACK_VOICE_MIN_INTERVAL_TICKS = 40;
export const HURT_VOICE_MIN_INTERVAL_TICKS = 24;
export const SAME_CHAR_VOICE_RATE_P2 = 0.94;

export type ShoeMaterial = 'metal' | 'leather' | 'cloth';

export const SHOE_MATERIAL: Readonly<Record<CharacterId, ShoeMaterial>> = {
  0: 'metal', // forge
  1: 'leather', // chime
  2: 'leather', // ember
  3: 'cloth', // volt
  4: 'cloth', // moss
  5: 'leather', // tide
};

export type CharacterVoiceCode = 'forge' | 'chime' | 'ember' | 'volt' | 'moss' | 'tide';

export type VoiceKind = 'attack' | 'shout' | 'hurt' | 'ko';

export const VOICE_PRIORITY: Readonly<Record<VoiceKind, number>> = {
  attack: 1,
  shout: 2,
  hurt: 3,
  ko: 4,
};

export type VoiceSampleName =
  | `attack_${CharacterVoiceCode}`
  | `shout_${CharacterVoiceCode}`
  | `hurt_${CharacterVoiceCode}`
  | `ko_${CharacterVoiceCode}`
  | `swing_${CharacterVoiceCode}`
  | `hit_${CharacterVoiceCode}`;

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
  | 'bow'
  | VoiceSampleName;

export type FoleyCategory = 'footstep' | 'movement' | 'swing' | 'hit' | 'block' | 'voice';

export type FoleyEvent = {
  name: FoleySampleName;
  side: Side;
  gain: number;
  delay?: number;
  rate?: number;
  category: FoleyCategory;
  voiceKind?: VoiceKind;
};

export type FoleyState = {
  lastStepTick: [number, number];
  fallPlayed: [boolean, boolean];
  lastAttackVoiceTick: [number, number];
  lastHurtVoiceTick: [number, number];
  koVoicePlayed: [boolean, boolean];
  lastMultiHitVoiceKey: [string | null, string | null];
};

export function createFoleyState(): FoleyState {
  return {
    lastStepTick: [-1000, -1000],
    fallPlayed: [false, false],
    lastAttackVoiceTick: [-1000, -1000],
    lastHurtVoiceTick: [-1000, -1000],
    koVoicePlayed: [false, false],
    lastMultiHitVoiceKey: [null, null],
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

function getCharCode(characterId: CharacterId): CharacterVoiceCode {
  return CHARACTERS[characterId].code as CharacterVoiceCode;
}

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

function isWeaponSwingSample(name: FoleySampleName): boolean {
  return (
    name === 'swing_sword' ||
    name === 'swing_heavy' ||
    name === 'swing_dagger' ||
    name === 'swing_staff' ||
    name === 'swing_anchor'
  );
}

function pushSwingWithVoiceUpgrade(
  out: FoleyEvent[],
  name: FoleySampleName,
  characterId: CharacterId,
  side: Side,
  baseGain: number,
  voiceEnabled: boolean,
): void {
  if (!voiceEnabled) {
    out.push({ name, side, gain: baseGain, category: 'swing' });
    return;
  }

  // Ember bow -> exclusive swing_ember + CC0 bow at 0.45x
  if (characterId === 2 && name === 'bow') {
    out.push({ name: 'swing_ember', side, gain: 0.9, category: 'swing' });
    out.push({ name: 'bow', side, gain: baseGain * 0.45, category: 'swing' });
    return;
  }

  // Weapon swings (except ember's swing_staff bow-bash) -> exclusive swing_<id> + CC0 at 0.35x
  if (isWeaponSwingSample(name) && !(characterId === 2 && name === 'swing_staff')) {
    const code = getCharCode(characterId);
    out.push({
      name: `swing_${code}`,
      side,
      gain: 0.9,
      ...(name === 'swing_heavy' ? { rate: 0.88 } : {}),
      category: 'swing',
    });
    out.push({ name, side, gain: baseGain * 0.35, category: 'swing' });
    return;
  }

  // swing_body, armor, magic, water, leaves, ember swing_staff -> unchanged CC0
  out.push({ name, side, gain: baseGain, category: 'swing' });
}

export function fighterXToPan(x: number): number {
  const norm = x / STAGE_MAX_X - 0.5;
  return Math.max(-0.5, Math.min(0.5, norm));
}

export type DeriveFoleyOptions = {
  isCpuOpponent?: boolean;
  voiceEnabled?: boolean;
  rand?: () => number;
};

export function deriveFoley(
  prev: MatchState,
  next: MatchState,
  impacts: readonly ImpactEvent[],
  state?: FoleyState,
  options?: DeriveFoleyOptions,
): FoleyEvent[] {
  const out: FoleyEvent[] = [];
  const isCpu = options?.isCpuOpponent ?? false;
  const voiceEnabled = options?.voiceEnabled ?? false;
  const rand = options?.rand ?? Math.random;
  const sameChar = next.fighters[0].characterId === next.fighters[1].characterId;
  const voiceRateFor = (side: Side): number | undefined =>
    side === 1 && sameChar ? SAME_CHAR_VOICE_RATE_P2 : undefined;

  const koVoiceSidesThisTick = new Set<Side>();

  for (const side of [0, 1] as const) {
    const pF = prev.fighters[side];
    const nF = next.fighters[side];
    const mat = SHOE_MATERIAL[nF.characterId];
    const code = getCharCode(nF.characterId);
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

    // 4. Normal attack swings + Attack voice (skipped automatically if interrupted into hurt/fall/ko)
    if (isNormalAttackAction(nF.action)) {
      const triggerTick = getNormalAttackTriggerTick(nF.action);
      const isNewAttackTick =
        pF.action !== nF.action ||
        pF.actionTick !== nF.actionTick ||
        pF.attackSeq !== nF.attackSeq;
      if (nF.actionTick === triggerTick && isNewAttackTick) {
        pushSwingWithVoiceUpgrade(
          out,
          NORMAL_ATTACK_SWING[nF.characterId][nF.action],
          nF.characterId,
          side,
          0.9,
          voiceEnabled,
        );

        if (voiceEnabled) {
          const lastAtkVoice = state ? state.lastAttackVoiceTick[side] : -1000;
          if (next.tick - lastAtkVoice >= ATTACK_VOICE_MIN_INTERVAL_TICKS) {
            const prob =
              nF.action === 'jab3' || nF.action === 'runAttack' || nF.action === 'airAttack'
                ? 0.7
                : 0.25;
            if (rand() < prob) {
              if (state) state.lastAttackVoiceTick[side] = next.tick;
              const rate = voiceRateFor(side);
              out.push({
                name: `attack_${code}`,
                side,
                gain: 0.8,
                ...(rate !== undefined ? { rate } : {}),
                category: 'voice',
                voiceKind: 'attack',
              });
            }
          }
        }
      }
    }

    // 5. Special shout voice (first tick of entering special, 100%) + Special swings/elemental sounds
    if (nF.action === 'special' && nF.specialSlot !== null) {
      const enteredSpecial =
        nF.actionTick === 0 && (pF.action !== 'special' || pF.attackSeq !== nF.attackSeq);
      if (voiceEnabled && enteredSpecial) {
        const rate = voiceRateFor(side);
        out.push({
          name: `shout_${code}`,
          side,
          gain: 1,
          ...(rate !== undefined ? { rate } : {}),
          category: 'voice',
          voiceKind: 'shout',
        });
      }

      const entry = SPECIAL_FOLEY_TABLE[nF.characterId][nF.specialSlot];
      const triggerTicks = getSpecialTriggerTicks(nF, nF.specialSlot, entry);
      const isNewSpecialTick =
        pF.action !== 'special' ||
        pF.actionTick !== nF.actionTick ||
        pF.attackSeq !== nF.attackSeq;
      if (isNewSpecialTick && triggerTicks.includes(nF.actionTick)) {
        for (const s of entry.sounds) {
          pushSwingWithVoiceUpgrade(
            out,
            s.name,
            nF.characterId,
            side,
            s.gain ?? 0.9,
            voiceEnabled,
          );
        }
      }
    }

    // 6. KO voice (HP reaches 0; timeout does NOT play KO voice; double KO plays both)
    if (
      voiceEnabled &&
      next.endReason !== 'timeout' &&
      nF.hp <= 0 &&
      (pF.hp > 0 || (state && !state.koVoicePlayed[side]))
    ) {
      if (state) state.koVoicePlayed[side] = true;
      koVoiceSidesThisTick.add(side);
      const rate = voiceRateFor(side);
      out.push({
        name: `ko_${code}`,
        side,
        gain: 1,
        delay: 0.06,
        ...(rate !== undefined ? { rate } : {}),
        category: 'voice',
        voiceKind: 'ko',
      });
    }
  }

  // 7. Hit & Block layers + Hurt voice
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

    // Weapon hit layer (with exclusive hit_<attacker> when voice pack is active)
    if (ev.source === 'melee') {
      const cc0Hit: FoleySampleName | null =
        swing === 'swing_sword' || swing === 'swing_heavy' || swing === 'swing_dagger'
          ? 'hit_blade'
          : swing === 'swing_staff'
            ? 'hit_wood'
            : swing === 'swing_anchor'
              ? 'hit_anchor'
              : null;

      if (cc0Hit) {
        // Ember only uses hit_ember on arrow projectile hits, NOT melee swing_staff
        if (voiceEnabled && pA.characterId !== 2) {
          out.push({
            name: `hit_${getCharCode(pA.characterId)}`,
            side: ev.victim,
            gain: hitGain,
            category: 'hit',
          });
          out.push({ name: cc0Hit, side: ev.victim, gain: hitGain * 0.45, category: 'hit' });
        } else {
          out.push({ name: cc0Hit, side: ev.victim, gain: hitGain, category: 'hit' });
        }
      }
    } else if (ev.source === 'projectile' && pA.characterId === 2) {
      if (voiceEnabled) {
        out.push({ name: 'hit_ember', side: ev.victim, gain: 0.7, category: 'hit' });
        out.push({ name: 'hit_blade', side: ev.victim, gain: 0.7 * 0.45, category: 'hit' });
      } else {
        out.push({ name: 'hit_blade', side: ev.victim, gain: 0.7, category: 'hit' });
      }
    }

    // Hurt voice (skipped on shield, KO, or when KO voice fired this tick)
    if (
      voiceEnabled &&
      !ev.shielded &&
      ev.level !== 'ko' &&
      !koVoiceSidesThisTick.has(ev.victim) &&
      next.fighters[ev.victim].hp > 0
    ) {
      const multiKey = ev.multiHit ? `${ev.attacker}:${nA.attackSeq}` : null;
      const multiBlocked =
        multiKey !== null && state !== undefined && state.lastMultiHitVoiceKey[ev.victim] === multiKey;
      const intervalBlocked =
        ev.level !== 'knockdown' &&
        state !== undefined &&
        next.tick - state.lastHurtVoiceTick[ev.victim] < HURT_VOICE_MIN_INTERVAL_TICKS;

      if (!multiBlocked && !intervalBlocked) {
        const prob =
          ev.level === 'light' ? 0.35 : ev.level === 'medium' ? 0.65 : 1.0;
        if (prob >= 1 || rand() < prob) {
          if (state) {
            state.lastHurtVoiceTick[ev.victim] = next.tick;
            if (multiKey !== null) {
              state.lastMultiHitVoiceKey[ev.victim] = multiKey;
            }
          }
          const victimCode = getCharCode(next.fighters[ev.victim].characterId);
          const rate = voiceRateFor(ev.victim);
          out.push({
            name: `hurt_${victimCode}`,
            side: ev.victim,
            gain: 0.9,
            delay: 0.04,
            ...(rate !== undefined ? { rate } : {}),
            category: 'voice',
            voiceKind: 'hurt',
          });
        }
      }
    }
  }

  return out;
}
