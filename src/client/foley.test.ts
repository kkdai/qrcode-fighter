import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { CHARACTERS } from '../gen/registry.ts';
import type { CharacterId, Fighter, MoveSlot } from '../gen/types.ts';
import {
  ACTIONS,
  INPUT_JUMP,
  createMatch,
  getSpecial,
  step,
} from '../sim/index.ts';
import type { MatchState } from '../sim/index.ts';
import { SoundEngine, playBattleAudio } from './audio.ts';
import type { SampleManifest } from './audio.ts';
import {
  ATTACK_VOICE_MIN_INTERVAL_TICKS,
  FOOTSTEP_MIN_INTERVAL_TICKS,
  HURT_VOICE_MIN_INTERVAL_TICKS,
  LOCOMOTION_FRAME_COUNT,
  NORMAL_ATTACK_SWING,
  RUN_FRAME_TICKS,
  SAME_CHAR_VOICE_RATE_P2,
  SHOE_MATERIAL,
  SPECIAL_FOLEY_TABLE,
  WALK_FRAME_TICKS,
  createFoleyState,
  deriveFoley,
} from './foley.ts';
import type { NormalAttackAction } from './foley.ts';
import type { ImpactEvent } from './impact.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function makeFighter(charId: CharacterId, moves: [MoveSlot, MoveSlot, MoveSlot] = [0, 1, 2]): Fighter {
  return {
    ruleVersion: 'v1',
    characterId: charId,
    paletteId: 0,
    moves,
    base: { hp: 1000, atk: 100, def: 100 },
    growthId: 0,
  };
}

function makeMatch(charA: CharacterId, charB: CharacterId = 0): MatchState {
  return createMatch({
    fighters: [
      { fighter: makeFighter(charA), level: 1 },
      { fighter: makeFighter(charB), level: 1 },
    ],
    seed: 123,
  });
}

describe('foley asset invariants (sprite durations & sfx.json coverage)', () => {
  it('matches WALK_FRAME_TICKS and RUN_FRAME_TICKS with every public/sprites/*.json', () => {
    for (const cid of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
      const code = CHARACTERS[cid].code;
      const json = JSON.parse(
        readFileSync(resolve(ROOT, `public/sprites/${code}.json`), 'utf8'),
      ) as { actions: { walk: { duration: number; frames: unknown[] }; run: { duration: number; frames: unknown[] } } };
      expect(json.actions.walk.duration, `${code} walk.duration`).toBe(WALK_FRAME_TICKS);
      expect(json.actions.run.duration, `${code} run.duration`).toBe(RUN_FRAME_TICKS);
      expect(json.actions.walk.frames.length, `${code} walk.frames`).toBe(LOCOMOTION_FRAME_COUNT);
      expect(json.actions.run.frames.length, `${code} run.frames`).toBe(LOCOMOTION_FRAME_COUNT);
    }
  });

  it('references only sample names present in public/sfx/sfx.json', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(ROOT, 'public/sfx/sfx.json'), 'utf8'),
    ) as SampleManifest;
    const keys = new Set(Object.keys(manifest));

    const referenced = new Set<string>([
      'hit_blade',
      'hit_wood',
      'hit_anchor',
      'block_blade',
      'block_wood',
      'fall_metal',
      'fall_soft',
    ]);
    for (const mat of Object.values(SHOE_MATERIAL)) {
      referenced.add(`step_${mat}`);
      referenced.add(`land_${mat}`);
    }
    for (const cid of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
      for (const swing of Object.values(NORMAL_ATTACK_SWING[cid])) {
        referenced.add(swing);
      }
      for (const entry of SPECIAL_FOLEY_TABLE[cid]) {
        for (const s of entry.sounds) {
          referenced.add(s.name);
        }
      }
    }

    for (const name of referenced) {
      expect(keys.has(name), `missing "${name}" in public/sfx/sfx.json`).toBe(true);
    }
  });

  const voiceManifestPath = resolve(ROOT, 'public/sfx/voice.json');
  it.skipIf(!existsSync(voiceManifestPath))(
    'contains all 6x6 voice & exclusive weapon keys in public/sfx/voice.json when present',
    () => {
      const manifest = JSON.parse(readFileSync(voiceManifestPath, 'utf8')) as SampleManifest;
      const keys = new Set(Object.keys(manifest));
      for (const cid of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
        const code = CHARACTERS[cid].code;
        for (const prefix of ['attack', 'shout', 'hurt', 'ko', 'swing', 'hit']) {
          const k = `${prefix}_${code}`;
          expect(keys.has(k), `missing "${k}" in public/sfx/voice.json`).toBe(true);
        }
      }
    },
  );
});

describe('deriveFoley (materials, footsteps, jump/land, fall/KO, weapons, specials, hits/blocks)', () => {
  it('maps each character to the specified shoe material', () => {
    expect(SHOE_MATERIAL[0]).toBe('metal'); // forge
    expect(SHOE_MATERIAL[1]).toBe('leather'); // chime
    expect(SHOE_MATERIAL[2]).toBe('leather'); // ember
    expect(SHOE_MATERIAL[3]).toBe('cloth'); // volt
    expect(SHOE_MATERIAL[4]).toBe('cloth'); // moss
    expect(SHOE_MATERIAL[5]).toBe('leather'); // tide
  });

  it('emits exact footsteps across 3 full walk and run cycles and enforces 9-tick rapid-tap throttle', () => {
    // 3 full walk cycles = 3 * 8 * 4 = 96 ticks -> 6 footsteps at actionTicks 0, 16, 32, 48, 64, 80
    const walkState = createFoleyState();
    const walkTicks: number[] = [];
    let prev = makeMatch(0);
    for (let t = 0; t < 3 * LOCOMOTION_FRAME_COUNT * WALK_FRAME_TICKS; t += 1) {
      const next: MatchState = {
        ...prev,
        tick: prev.tick + 1,
        fighters: [
          { ...prev.fighters[0], action: 'walk', actionTick: t },
          prev.fighters[1],
        ],
      };
      const evs = deriveFoley(prev, next, [], walkState);
      for (const e of evs) {
        if (e.side === 0 && e.name === 'step_metal') {
          walkTicks.push(t);
          expect(e.gain).toBeCloseTo(0.55, 5);
        }
      }
      prev = next;
    }
    expect(walkTicks).toEqual([0, 16, 32, 48, 64, 80]);

    // 3 full run cycles = 3 * 8 * 3 = 72 ticks -> 6 footsteps at actionTicks 0, 12, 24, 36, 48, 60
    const runState = createFoleyState();
    const runTicks: number[] = [];
    prev = makeMatch(3); // volt = cloth
    for (let t = 0; t < 3 * LOCOMOTION_FRAME_COUNT * RUN_FRAME_TICKS; t += 1) {
      const next: MatchState = {
        ...prev,
        tick: prev.tick + 1,
        fighters: [
          { ...prev.fighters[0], action: 'run', actionTick: t },
          prev.fighters[1],
        ],
      };
      const evs = deriveFoley(prev, next, [], runState);
      for (const e of evs) {
        if (e.side === 0 && e.name === 'step_cloth') {
          runTicks.push(t);
          expect(e.gain).toBeCloseTo(0.8, 5);
        }
      }
      prev = next;
    }
    expect(runTicks).toEqual([0, 12, 24, 36, 48, 60]);

    // Rapid tapping walk/idle every 2 ticks -> never exceeds 1 step per FOOTSTEP_MIN_INTERVAL_TICKS (9)
    const tapState = createFoleyState();
    const tapStepTicks: number[] = [];
    prev = makeMatch(1); // chime = leather
    for (let tick = 1; tick <= 30; tick += 1) {
      const isWalk = tick % 2 === 1;
      const next: MatchState = {
        ...prev,
        tick,
        fighters: [
          { ...prev.fighters[0], action: isWalk ? 'walk' : 'idle', actionTick: 0 },
          prev.fighters[1],
        ],
      };
      const evs = deriveFoley(prev, next, [], tapState);
      for (const e of evs) {
        if (e.side === 0 && e.name === 'step_leather') tapStepTicks.push(tick);
      }
      prev = next;
    }
    expect(tapStepTicks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < tapStepTicks.length; i += 1) {
      expect(tapStepTicks[i]! - tapStepTicks[i - 1]!).toBeGreaterThanOrEqual(
        FOOTSTEP_MIN_INTERVAL_TICKS,
      );
    }
  });

  it('emits jump takeoff, single foot landing (including airAttack), single body fall without land, and single grounded KO fall', () => {
    // Real sim jump + land
    const fs = createFoleyState();
    let st = makeMatch(0); // forge = metal
    const jumpEvents: string[] = [];
    const landEvents: string[] = [];

    for (let t = 0; t < 60; t += 1) {
      const next = step(st, [t === 0 ? INPUT_JUMP : 0, 0]);
      const evs = deriveFoley(st, next, [], fs);
      for (const e of evs) {
        if (e.side === 0) {
          if (t === 0) jumpEvents.push(e.name);
          if (e.name.startsWith('land_')) landEvents.push(e.name);
        }
      }
      st = next;
    }
    expect(jumpEvents).toEqual(['step_metal', 'swing_body']);
    expect(landEvents).toEqual(['land_metal']);

    // Launched fall -> lands into down -> fall_metal ONCE, NO land_metal
    const fallState = createFoleyState();
    const fallBase = makeMatch(0);
    const midAir: MatchState = {
      ...fallBase,
      tick: 10,
      fighters: [{ ...fallBase.fighters[0], action: 'fall', y: 500 }, fallBase.fighters[1]],
    };
    const landedDown: MatchState = {
      ...midAir,
      tick: 11,
      fighters: [{ ...midAir.fighters[0], action: 'down', y: 0 }, midAir.fighters[1]],
    };
    const stayedDown: MatchState = {
      ...landedDown,
      tick: 12,
      fighters: [{ ...landedDown.fighters[0], action: 'down', y: 0, actionTick: 1 }, landedDown.fighters[1]],
    };
    const ev1 = deriveFoley(midAir, landedDown, [], fallState);
    const ev2 = deriveFoley(landedDown, stayedDown, [], fallState);
    expect(ev1.map((e) => e.name)).toEqual(['fall_metal']);
    expect(ev2).toEqual([]);

    // Grounded KO (y stays 0) -> fall_soft ONCE
    const koState = createFoleyState();
    const koBase = makeMatch(2); // ember = fall_soft
    const koNext: MatchState = {
      ...koBase,
      tick: 20,
      fighters: [{ ...koBase.fighters[0], action: 'ko', y: 0, hp: 0 }, koBase.fighters[1]],
    };
    const koNext2: MatchState = {
      ...koNext,
      tick: 21,
      fighters: [{ ...koNext.fighters[0], action: 'ko', y: 0, hp: 0, actionTick: 1 }, koNext.fighters[1]],
    };
    expect(deriveFoley(koBase, koNext, [], koState).map((e) => e.name)).toEqual(['fall_soft']);
    expect(deriveFoley(koNext, koNext2, [], koState)).toEqual([]);
  });

  it('emits expected swing for all 6 characters x 5 normal attacks and skips interrupted startups', () => {
    const actions: NormalAttackAction[] = ['jab1', 'jab2', 'jab3', 'runAttack', 'airAttack'];
    for (const cid of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
      const base = makeMatch(cid);
      for (const act of actions) {
        const expectedSwing = NORMAL_ATTACK_SWING[cid][act];
        const expectedTick =
          act === 'airAttack' ? 1 : Math.max(0, ACTIONS[act].activeRange![0] - 3);
        const prev: MatchState = {
          ...base,
          tick: 5,
          fighters: [
            { ...base.fighters[0], action: act, actionTick: Math.max(0, expectedTick - 1), attackSeq: 1 },
            base.fighters[1],
          ],
        };
        const next: MatchState = {
          ...prev,
          tick: 6,
          fighters: [
            { ...prev.fighters[0], action: act, actionTick: expectedTick, attackSeq: 1 },
            prev.fighters[1],
          ],
        };
        const evs = deriveFoley(prev, next, []);
        expect(evs.map((e) => e.name), `char ${cid} ${act}`).toContain(expectedSwing);

        // Interrupted into hurt on trigger tick -> must NOT emit swing
        const interrupted: MatchState = {
          ...prev,
          tick: 6,
          fighters: [{ ...prev.fighters[0], action: 'hurt', actionTick: 0 }, prev.fighters[1]],
        };
        expect(
          deriveFoley(prev, interrupted, []).filter((e) => e.category === 'swing'),
        ).toHaveLength(0);
      }
    }
  });

  it('emits foley for all 36 specials, multi-hit swings (5x/6x), and per-shot arrows (4x)', () => {
    for (const cid of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
      for (const slot of [0, 1, 2, 3, 4, 5] as MoveSlot[]) {
        const sp = getSpecial(cid, slot, 2);
        const base = makeMatch(cid);
        const total = sp.startup + sp.active + sp.recovery;
        const emitted: string[] = [];

        let prev: MatchState = {
          ...base,
          fighters: [{ ...base.fighters[0], specialRev: 2 }, base.fighters[1]],
        };
        for (let t = 0; t < total; t += 1) {
          const next: MatchState = {
            ...prev,
            tick: prev.tick + 1,
            fighters: [
              {
                ...prev.fighters[0],
                action: 'special',
                specialSlot: slot,
                actionTick: t,
                attackSeq: 1,
                specialRev: 2,
              },
              prev.fighters[1],
            ],
          };
          for (const e of deriveFoley(prev, next, [])) {
            if (e.side === 0 && e.category === 'swing') emitted.push(e.name);
          }
          prev = next;
        }

        expect(emitted.length, `char ${cid} slot ${slot} (${sp.name})`).toBeGreaterThanOrEqual(1);
        if (cid === 0 && slot === 5) {
          expect(emitted.filter((n) => n === 'swing_sword')).toHaveLength(5); // 百鍊連斬
        }
        if (cid === 1 && slot === 5) {
          expect(emitted.filter((n) => n === 'swing_dagger')).toHaveLength(6); // 亂舞雙刃
        }
        if (cid === 2 && slot === 1) {
          expect(emitted.filter((n) => n === 'bow')).toHaveLength(4); // 連珠箭
        }
      }
    }
  });

  it('adds weapon hit/block layers on melee & ember arrow impacts and omits them for unarmed body hits', () => {
    const base = makeMatch(0, 1); // forge vs chime
    const prev: MatchState = {
      ...base,
      fighters: [{ ...base.fighters[0], action: 'jab1', actionTick: 4 }, base.fighters[1]],
    };
    const hitEv: ImpactEvent = {
      attacker: 0,
      victim: 1,
      damage: 40,
      level: 'heavy',
      source: 'melee',
      dir: 1,
      zone: 'body',
      shielded: false,
      hitFromBehind: false,
      multiHit: false,
    };
    const hitFoley = deriveFoley(prev, prev, [hitEv]);
    expect(hitFoley).toContainEqual(
      expect.objectContaining({ name: 'hit_blade', side: 1, gain: 0.9, category: 'hit' }),
    );

    const blockEv: ImpactEvent = { ...hitEv, level: 'block', damage: 8 };
    const blockFoley = deriveFoley(prev, prev, [blockEv]);
    expect(blockFoley).toContainEqual(
      expect.objectContaining({ name: 'block_blade', side: 1, category: 'block' }),
    );

    // Unarmed jab3 for chime (swing_body) -> no extra hit/block layer
    const chimeBase = makeMatch(1, 0);
    const chimePrev: MatchState = {
      ...chimeBase,
      fighters: [{ ...chimeBase.fighters[0], action: 'jab3', actionTick: 7 }, chimeBase.fighters[1]],
    };
    expect(deriveFoley(chimePrev, chimePrev, [hitEv]).filter((e) => e.category === 'hit')).toEqual([]);
    expect(deriveFoley(chimePrev, chimePrev, [blockEv]).filter((e) => e.category === 'block')).toEqual([]);

    // Ember arrow projectile hit -> hit_blade 0.7
    const emberBase = makeMatch(2, 0);
    const arrowHit: ImpactEvent = { ...hitEv, source: 'projectile' };
    expect(deriveFoley(emberBase, emberBase, [arrowHit])).toContainEqual(
      expect.objectContaining({ name: 'hit_blade', gain: 0.7, category: 'hit' }),
    );
  });

  it('enforces voice probability boundaries, intervals, shout, KO/double-KO/timeout, multiHit, block/shield, and same-char pitch', () => {
    // 1. Attack voice probability boundaries & 40-tick interval
    const base = makeMatch(0, 1); // forge vs chime
    const makeAtkStep = (
      act: NormalAttackAction,
      tick: number,
      state: ReturnType<typeof createFoleyState>,
      randVal: number,
    ) => {
      const trig = act === 'airAttack' ? 1 : Math.max(0, ACTIONS[act].activeRange![0] - 3);
      const prev: MatchState = {
        ...base,
        tick: tick - 1,
        fighters: [{ ...base.fighters[0], action: act, actionTick: Math.max(0, trig - 1), attackSeq: tick }, base.fighters[1]],
      };
      const next: MatchState = {
        ...prev,
        tick,
        fighters: [{ ...prev.fighters[0], action: act, actionTick: trig, attackSeq: tick }, prev.fighters[1]],
      };
      return deriveFoley(prev, next, [], state, { voiceEnabled: true, rand: () => randVal }).filter(
        (e) => e.voiceKind === 'attack',
      );
    };

    expect(makeAtkStep('jab3', 10, createFoleyState(), 0.69)).toHaveLength(1);
    expect(makeAtkStep('jab3', 10, createFoleyState(), 0.7)).toHaveLength(0);
    expect(makeAtkStep('jab1', 10, createFoleyState(), 0.24)).toHaveLength(1);
    expect(makeAtkStep('jab1', 10, createFoleyState(), 0.25)).toHaveLength(0);

    const atkState = createFoleyState();
    expect(makeAtkStep('runAttack', 50, atkState, 0.1)).toHaveLength(1);
    expect(makeAtkStep('runAttack', 50 + ATTACK_VOICE_MIN_INTERVAL_TICKS - 1, atkState, 0.1)).toHaveLength(0);
    expect(makeAtkStep('runAttack', 50 + ATTACK_VOICE_MIN_INTERVAL_TICKS, atkState, 0.1)).toHaveLength(1);

    // 2. Shout voice on entering special tick 0 (100%, gain 1)
    const spNext: MatchState = {
      ...base,
      tick: 20,
      fighters: [{ ...base.fighters[0], action: 'special', specialSlot: 0, actionTick: 0, attackSeq: 1 }, base.fighters[1]],
    };
    const shoutEvs = deriveFoley(base, spNext, [], createFoleyState(), {
      voiceEnabled: true,
      rand: () => 0.99,
    }).filter((e) => e.voiceKind === 'shout');
    expect(shoutEvs).toEqual([
      expect.objectContaining({ name: 'shout_forge', side: 0, gain: 1, voiceKind: 'shout' }),
    ]);

    // 3. Hurt voice: light 35%, medium 65%, heavy/knockdown 100%, block/shield skipped, multiHit once, 24-tick interval (knockdown bypasses)
    const makeHit = (overrides: Partial<ImpactEvent>): ImpactEvent => ({
      attacker: 0,
      victim: 1,
      damage: 30,
      level: 'light',
      source: 'melee',
      dir: 1,
      zone: 'body',
      shielded: false,
      hitFromBehind: false,
      multiHit: false,
      ...overrides,
    });
    const nextAt = (tick: number, attackSeq = 1): MatchState => ({
      ...base,
      tick,
      fighters: [{ ...base.fighters[0], attackSeq }, base.fighters[1]],
    });

    expect(
      deriveFoley(base, nextAt(10), [makeHit({ level: 'light' })], createFoleyState(), {
        voiceEnabled: true,
        rand: () => 0.34,
      }).filter((e) => e.voiceKind === 'hurt'),
    ).toEqual([
      expect.objectContaining({ name: 'hurt_chime', side: 1, gain: 0.9, delay: 0.04 }),
    ]);
    expect(
      deriveFoley(base, nextAt(10), [makeHit({ level: 'light' })], createFoleyState(), {
        voiceEnabled: true,
        rand: () => 0.35,
      }).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(0);
    expect(
      deriveFoley(base, nextAt(10), [makeHit({ level: 'medium' })], createFoleyState(), {
        voiceEnabled: true,
        rand: () => 0.64,
      }).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(1);
    expect(
      deriveFoley(base, nextAt(10), [makeHit({ level: 'medium' })], createFoleyState(), {
        voiceEnabled: true,
        rand: () => 0.65,
      }).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(0);
    // Block & shield -> no hurt voice
    expect(
      deriveFoley(base, nextAt(10), [makeHit({ level: 'block' })], createFoleyState(), {
        voiceEnabled: true,
        rand: () => 0,
      }).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(0);
    expect(
      deriveFoley(base, nextAt(10), [makeHit({ level: 'heavy', shielded: true })], createFoleyState(), {
        voiceEnabled: true,
        rand: () => 0,
      }).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(0);

    // MultiHit fires only once for same attackSeq, and 24-tick interval is bypassed by knockdown
    const hurtState = createFoleyState();
    expect(
      deriveFoley(base, nextAt(100, 7), [makeHit({ level: 'heavy', multiHit: true })], hurtState, {
        voiceEnabled: true,
        rand: () => 0,
      }).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(1);
    expect(
      deriveFoley(base, nextAt(105, 7), [makeHit({ level: 'heavy', multiHit: true })], hurtState, {
        voiceEnabled: true,
        rand: () => 0,
      }).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(0);
    // Within 24 ticks -> normal heavy suppressed, knockdown bypasses!
    expect(
      deriveFoley(
        base,
        nextAt(100 + HURT_VOICE_MIN_INTERVAL_TICKS - 1, 8),
        [makeHit({ level: 'heavy' })],
        hurtState,
        { voiceEnabled: true, rand: () => 0 },
      ).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(0);
    expect(
      deriveFoley(
        base,
        nextAt(100 + HURT_VOICE_MIN_INTERVAL_TICKS - 1, 9),
        [makeHit({ level: 'knockdown' })],
        hurtState,
        { voiceEnabled: true, rand: () => 0 },
      ).filter((e) => e.voiceKind === 'hurt'),
    ).toHaveLength(1);

    // 4. KO replaces hurt; double KO plays both; timeout plays none
    const koNext: MatchState = {
      ...base,
      tick: 200,
      winner: 0,
      endReason: 'ko',
      fighters: [base.fighters[0], { ...base.fighters[1], hp: 0, action: 'ko' }],
    };
    const koEvs = deriveFoley(base, koNext, [makeHit({ level: 'ko' })], createFoleyState(), {
      voiceEnabled: true,
      rand: () => 0,
    });
    expect(koEvs.filter((e) => e.voiceKind === 'ko')).toEqual([
      expect.objectContaining({ name: 'ko_chime', side: 1, gain: 1, delay: 0.06 }),
    ]);
    expect(koEvs.filter((e) => e.voiceKind === 'hurt')).toHaveLength(0);

    const doubleKo: MatchState = {
      ...base,
      tick: 200,
      winner: 'draw',
      endReason: 'ko',
      fighters: [
        { ...base.fighters[0], hp: 0, action: 'ko' },
        { ...base.fighters[1], hp: 0, action: 'ko' },
      ],
    };
    const dkoEvs = deriveFoley(base, doubleKo, [], createFoleyState(), { voiceEnabled: true }).filter(
      (e) => e.voiceKind === 'ko',
    );
    expect(dkoEvs.map((e) => e.name)).toEqual(['ko_forge', 'ko_chime']);

    const timeoutState: MatchState = {
      ...base,
      tick: 5400,
      winner: 0,
      endReason: 'timeout',
      fighters: [base.fighters[0], { ...base.fighters[1], hp: 100 }],
    };
    expect(
      deriveFoley(base, timeoutState, [], createFoleyState(), { voiceEnabled: true }).filter(
        (e) => e.voiceKind === 'ko',
      ),
    ).toHaveLength(0);

    // 5. Same-character mirror: side 1 voice rate = 0.94, side 0 rate = undefined
    const mirror = makeMatch(4, 4); // moss vs moss
    const mirrorShout: MatchState = {
      ...mirror,
      tick: 30,
      fighters: [
        { ...mirror.fighters[0], action: 'special', specialSlot: 0, actionTick: 0, attackSeq: 1 },
        { ...mirror.fighters[1], action: 'special', specialSlot: 0, actionTick: 0, attackSeq: 1 },
      ],
    };
    const mirrorVoices = deriveFoley(mirror, mirrorShout, [], createFoleyState(), {
      voiceEnabled: true,
    }).filter((e) => e.voiceKind === 'shout');
    expect(mirrorVoices).toHaveLength(2);
    expect(mirrorVoices[0]!.rate).toBeUndefined();
    expect(mirrorVoices[1]!.rate).toBe(SAME_CHAR_VOICE_RATE_P2);
  });

  it('upgrades weapon swings/hits with exclusive voice sounds (with ember exceptions) and leaves CC0 unchanged when disabled', () => {
    // Forge jab3 (swing_heavy) -> swing_forge (rate 0.88, gain 0.9) + CC0 swing_heavy (0.35x)
    const forgeBase = makeMatch(0, 1);
    const jab3Trig = Math.max(0, ACTIONS.jab3.activeRange![0] - 3);
    const prevJab3: MatchState = {
      ...forgeBase,
      tick: 4,
      fighters: [{ ...forgeBase.fighters[0], action: 'jab3', actionTick: Math.max(0, jab3Trig - 1), attackSeq: 1 }, forgeBase.fighters[1]],
    };
    const nextJab3: MatchState = {
      ...prevJab3,
      tick: 5,
      fighters: [{ ...prevJab3.fighters[0], action: 'jab3', actionTick: jab3Trig, attackSeq: 1 }, prevJab3.fighters[1]],
    };
    const noVoice = deriveFoley(prevJab3, nextJab3, [], createFoleyState(), { voiceEnabled: false });
    expect(noVoice.filter((e) => e.category === 'swing')).toEqual([
      expect.objectContaining({ name: 'swing_heavy', gain: 0.9 }),
    ]);
    const withVoice = deriveFoley(prevJab3, nextJab3, [], createFoleyState(), {
      voiceEnabled: true,
      rand: () => 0.99,
    });
    expect(withVoice.filter((e) => e.category === 'swing')).toEqual([
      expect.objectContaining({ name: 'swing_forge', gain: 0.9, rate: 0.88 }),
      expect.objectContaining({ name: 'swing_heavy', gain: 0.9 * 0.35 }),
    ]);

    // Ember exceptions:
    // (a) jab1 (swing_staff) stays pure CC0 (no swing_ember) AND melee hit stays pure CC0 hit_wood (no hit_ember)
    const emberBase = makeMatch(2, 0);
    const ePrev: MatchState = {
      ...emberBase,
      tick: 1,
      fighters: [{ ...emberBase.fighters[0], action: 'jab1', actionTick: 0, attackSeq: 1 }, emberBase.fighters[1]],
    };
    const eNext: MatchState = {
      ...ePrev,
      tick: 2,
      fighters: [{ ...ePrev.fighters[0], action: 'jab1', actionTick: 1, attackSeq: 1 }, ePrev.fighters[1]],
    };
    const emberStaffEvs = deriveFoley(ePrev, eNext, [], createFoleyState(), {
      voiceEnabled: true,
      rand: () => 0.99,
    });
    expect(emberStaffEvs.filter((e) => e.category === 'swing')).toEqual([
      expect.objectContaining({ name: 'swing_staff', gain: 0.9 }),
    ]);

    const meleeHit: ImpactEvent = {
      attacker: 0,
      victim: 1,
      damage: 25,
      level: 'medium',
      source: 'melee',
      dir: 1,
      zone: 'body',
      shielded: false,
      hitFromBehind: false,
      multiHit: false,
    };
    const emberMeleeHits = deriveFoley(eNext, eNext, [meleeHit], createFoleyState(), {
      voiceEnabled: true,
      rand: () => 0.99,
    }).filter((e) => e.category === 'hit');
    expect(emberMeleeHits).toEqual([expect.objectContaining({ name: 'hit_wood', gain: 0.75 })]);

    // (b) Ember bow (slot 0) -> swing_ember (0.9) + CC0 bow (0.45x); arrow hit -> hit_ember (0.7) + CC0 hit_blade (0.45x)
    const bowPrev: MatchState = {
      ...emberBase,
      tick: 10,
      fighters: [{ ...emberBase.fighters[0], action: 'special', specialSlot: 0, actionTick: 10, attackSeq: 2 }, emberBase.fighters[1]],
    };
    const bowNext: MatchState = {
      ...bowPrev,
      tick: 11,
      fighters: [{ ...bowPrev.fighters[0], action: 'special', specialSlot: 0, actionTick: 11, attackSeq: 2 }, bowPrev.fighters[1]],
    };
    expect(
      deriveFoley(bowPrev, bowNext, [], createFoleyState(), { voiceEnabled: true }).filter(
        (e) => e.category === 'swing',
      ),
    ).toEqual([
      expect.objectContaining({ name: 'swing_ember', gain: 0.9 }),
      expect.objectContaining({ name: 'bow', gain: 0.9 * 0.45 }),
    ]);

    const arrowHit: ImpactEvent = { ...meleeHit, source: 'projectile' };
    expect(
      deriveFoley(bowNext, bowNext, [arrowHit], createFoleyState(), {
        voiceEnabled: true,
        rand: () => 0.99,
      }).filter((e) => e.category === 'hit'),
    ).toEqual([
      expect.objectContaining({ name: 'hit_ember', gain: 0.7 }),
      expect.objectContaining({ name: 'hit_blade', gain: 0.7 * 0.45 }),
    ]);
  });
});

describe('SoundEngine sample loading, fallback & 14-voice priority cap', () => {
  function createFakeAudioContextCtor(opts?: {
    decodeMode?: 'promise-ok' | 'callback-ok' | 'promise-fail' | 'callback-fail';
  }) {
    const startedSamples: Array<{ offset?: number; duration?: number; stopCalled: boolean }> = [];
    const startedSynths: number[] = [];

    class FakeAudioContext {
      state: AudioContextState = 'running';
      currentTime = 1.0;
      sampleRate = 32000;
      destination = {};

      createGain() {
        return {
          gain: { value: 1, setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
          connect: () => {},
          disconnect: () => {},
        };
      }
      createDynamicsCompressor() {
        return {
          threshold: { value: 0 },
          knee: { value: 0 },
          ratio: { value: 0 },
          attack: { value: 0 },
          release: { value: 0 },
          connect: () => {},
        };
      }
      createStereoPanner() {
        return { pan: { value: 0 }, connect: () => {}, disconnect: () => {} };
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          Q: { value: 1 },
          frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
          connect: () => {},
          disconnect: () => {},
        };
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
          connect: () => {},
          disconnect: () => {},
          start: () => {
            startedSynths.push(1);
          },
          stop: () => {},
          onended: null as (() => void) | null,
        };
      }
      createBuffer(_ch: number, len: number, sr: number) {
        return { length: len, sampleRate: sr, getChannelData: () => new Float32Array(len) };
      }
      createBufferSource() {
        const rec = { offset: undefined as number | undefined, duration: undefined as number | undefined, stopCalled: false };
        return {
          buffer: null as unknown,
          playbackRate: { value: 1 },
          connect: () => {},
          disconnect: () => {},
          start: (_when?: number, offset?: number, duration?: number) => {
            if (offset !== undefined) {
              rec.offset = offset;
              rec.duration = duration;
              startedSamples.push(rec);
            } else {
              startedSynths.push(1);
            }
          },
          stop: () => {
            rec.stopCalled = true;
          },
          onended: null as (() => void) | null,
        };
      }
      decodeAudioData(
        _buf: ArrayBuffer,
        ok?: (b: AudioBuffer) => void,
        err?: (e: Error) => void,
      ): Promise<AudioBuffer> | undefined {
        const mode = opts?.decodeMode ?? 'promise-ok';
        const fakeBuf = { duration: 18 } as unknown as AudioBuffer;
        if (mode === 'callback-ok') {
          ok?.(fakeBuf);
          return undefined;
        }
        if (mode === 'callback-fail') {
          err?.(new Error('decode failed'));
          return undefined;
        }
        if (mode === 'promise-fail') {
          return Promise.reject(new Error('decode rejected'));
        }
        return Promise.resolve(fakeBuf);
      }
      resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      suspend() {
        this.state = 'suspended';
        return Promise.resolve();
      }
    }

    return {
      Ctor: FakeAudioContext as unknown as typeof AudioContext,
      startedSamples,
      startedSynths,
    };
  }

  const fakeManifest: SampleManifest = {
    step_metal: [[0.03, 0.22], [0.28, 0.22]],
    hit_blade: [[10.84, 0.22]],
  };

  function makeFetchOk() {
    return vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith('.json')) {
        return { ok: true, json: async () => fakeManifest } as unknown as Response;
      }
      return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer } as unknown as Response;
    }) as unknown as typeof fetch;
  }

  it('falls back to synth cleanly without throwing on fetch failure, decode failure, or before load completes', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // 1. Fetch failure
      const fake1 = createFakeAudioContextCtor();
      const failFetch = vi.fn(async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch;
      const eng1 = new SoundEngine({ fetchImpl: failFetch, audioContextCtor: fake1.Ctor });
      await eng1.preloadSamples();
      eng1.unlock();
      expect(eng1.hasSamples()).toBe(false);

      const st0 = makeMatch(0);
      const st1 = step(st0, [INPUT_JUMP, 0]);
      playBattleAudio(eng1, st0, st1, []);
      expect(fake1.startedSynths.length).toBeGreaterThan(0);

      // 2. Decode failure (callback)
      const fake2 = createFakeAudioContextCtor({ decodeMode: 'callback-fail' });
      const eng2 = new SoundEngine({ fetchImpl: makeFetchOk(), audioContextCtor: fake2.Ctor });
      eng2.unlock();
      await eng2.preloadSamples();
      expect(eng2.hasSamples()).toBe(false);
      expect(() => playBattleAudio(eng2, st0, st1, [])).not.toThrow();

      // 3. Unloaded (never called preloadSamples)
      const fake3 = createFakeAudioContextCtor();
      const eng3 = new SoundEngine({ fetchImpl: failFetch, audioContextCtor: fake3.Ctor });
      expect(eng3.hasSamples()).toBe(false);
      expect(() => playBattleAudio(eng3, st0, st1, [])).not.toThrow();
      expect(errSpy).not.toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });

  it('decodes via iOS callback API and enforces 14-voice cap: drops footsteps when full, never drops hits', async () => {
    const fake = createFakeAudioContextCtor({ decodeMode: 'callback-ok' });
    const eng = new SoundEngine({ fetchImpl: makeFetchOk(), audioContextCtor: fake.Ctor });
    eng.unlock();
    await eng.preloadSamples();
    expect(eng.hasSamples()).toBe(true);

    // Fill all 14 sample voices with low-priority footsteps
    for (let i = 0; i < 14; i += 1) {
      expect(eng.playSample('step_metal', { priority: 'low', gain: 0.55 })).toBe(true);
    }
    expect(eng.getActiveSampleVoices()).toBe(14);

    // 15th footstep MUST be dropped
    expect(eng.playSample('step_metal', { priority: 'low', gain: 0.55 })).toBe(false);
    expect(eng.getActiveSampleVoices()).toBe(14);

    // High-priority hit MUST NOT be dropped (evicts a footstep and plays)
    expect(eng.playSample('hit_blade', { priority: 'high', gain: 0.9 })).toBe(true);
    expect(fake.startedSamples.some((s) => s.stopCalled)).toBe(true);
    expect(fake.startedSamples[fake.startedSamples.length - 1]!.offset).toBeCloseTo(10.84, 2);

    // Even if all 14 voices are high-priority hits, another hit STILL plays
    eng.suspend();
    // Resume after suspend
    eng.unlock();
    for (let i = 0; i < 14; i += 1) {
      expect(eng.playSample('hit_blade', { priority: 'high' })).toBe(true);
    }
    expect(eng.playSample('step_metal', { priority: 'low' })).toBe(false);
    expect(eng.playSample('hit_blade', { priority: 'high' })).toBe(true);
  });

  it('loads sfx and voice packs independently, never fetches voice when voiceEnabled=false, and arbitrates per-side voice priority', async () => {
    const voiceManifest: SampleManifest = {
      attack_forge: [[0.1, 0.26]],
      shout_forge: [[1.45, 1.37]],
      hurt_forge: [[2.92, 0.36]],
      ko_forge: [[4.69, 0.76]],
    };

    // 1. voiceEnabled=false -> zero requests to voice.*
    const fakeNoVoice = createFakeAudioContextCtor();
    const spyFetch = makeFetchOk();
    const engNoVoice = new SoundEngine({
      fetchImpl: spyFetch,
      audioContextCtor: fakeNoVoice.Ctor,
      voiceEnabled: false,
    });
    engNoVoice.unlock();
    await engNoVoice.preloadSamples();
    expect(engNoVoice.hasSamples()).toBe(true);
    expect(engNoVoice.hasVoiceSamples()).toBe(false);
    const urls = (spyFetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('voice'))).toBe(false);

    // 2. sfx fails, voice succeeds -> independent
    const fakeVoiceOnly = createFakeAudioContextCtor();
    const voiceOnlyFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('voice.json')) return { ok: true, json: async () => voiceManifest } as unknown as Response;
      if (s.includes('voice.mp3')) return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } as unknown as Response;
      return { ok: false, status: 500 } as unknown as Response;
    }) as unknown as typeof fetch;
    const engVoiceOnly = new SoundEngine({
      fetchImpl: voiceOnlyFetch,
      audioContextCtor: fakeVoiceOnly.Ctor,
      voiceEnabled: true,
    });
    engVoiceOnly.unlock();
    await engVoiceOnly.preloadSamples();
    expect(engVoiceOnly.hasSamples()).toBe(false);
    expect(engVoiceOnly.hasVoiceSamples()).toBe(true);

    // 3. Per-side voice arbitration: ko > hurt > shout > attack
    expect(engVoiceOnly.playSample('attack_forge', { voiceSide: 0, voiceKind: 'attack' })).toBe(true);
    // Higher priority (shout) interrupts attack with fade-out
    expect(engVoiceOnly.playSample('shout_forge', { voiceSide: 0, voiceKind: 'shout' })).toBe(true);
    expect(fakeVoiceOnly.startedSamples[0]!.stopCalled).toBe(true);
    // Lower priority (attack) suppressed while shout is active
    expect(engVoiceOnly.playSample('attack_forge', { voiceSide: 0, voiceKind: 'attack' })).toBe(false);
    // Higher priority (hurt) interrupts shout
    expect(engVoiceOnly.playSample('hurt_forge', { voiceSide: 0, voiceKind: 'hurt' })).toBe(true);
    // Equal priority (hurt) interrupts hurt
    expect(engVoiceOnly.playSample('hurt_forge', { voiceSide: 0, voiceKind: 'hurt' })).toBe(true);
    // Highest priority (ko) interrupts hurt
    expect(engVoiceOnly.playSample('ko_forge', { voiceSide: 0, voiceKind: 'ko' })).toBe(true);
    // Lower priority (hurt) suppressed while ko is active
    expect(engVoiceOnly.playSample('hurt_forge', { voiceSide: 0, voiceKind: 'hurt' })).toBe(false);
  });
});
