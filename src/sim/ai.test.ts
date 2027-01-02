import { describe, expect, it } from 'vitest';
import { generateFighter, qrHash } from '../gen/generate.ts';
import { benchmarkSkill } from '../../tools/cpu-balance.ts';
import {
  CPU_SKILL_TABLE,
  INPUT_ATTACK,
  MAX_CPU_SKILL,
  MAX_PLAYER_CPU_SKILL,
  MAX_TICKS,
  clampCpuSkill,
  clampPlayerCpuSkill,
  cpuInput,
  createMatch,
  hashState,
  step,
} from './index.ts';

describe('CPU skill 10 exact legacy parity lock', () => {
  const GOLDEN_LOCK = [
    {
      a: 'ai-lock-0a',
      b: 'ai-lock-0b',
      seed: 101,
      lvA: 1,
      lvB: 1,
      tick: 1578,
      winner: 1,
      inHash: '9f475ea8',
      stateHash: '6733083019bd2fac53153f6a81710f45',
    },
    {
      a: 'ai-lock-1a',
      b: 'ai-lock-1b',
      seed: 202,
      lvA: 15,
      lvB: 15,
      tick: 2587,
      winner: 1,
      inHash: '35fc987a',
      stateHash: 'a9e24a21c2b98ef9cb7881354635ba44',
    },
    {
      a: 'ai-lock-2a',
      b: 'ai-lock-2b',
      seed: 303,
      lvA: 10,
      lvB: 12,
      tick: 1501,
      winner: 1,
      inHash: '36de0715',
      stateHash: '0e750d36186786314e28ed041e75f102',
    },
    {
      a: 'ai-lock-3a',
      b: 'ai-lock-3b',
      seed: 404,
      lvA: 30,
      lvB: 30,
      tick: 1813,
      winner: 0,
      inHash: '94ff1803',
      stateHash: '665f34065648cb0ca87303490c1144ad',
    },
  ] as const;

  it('produces bit-for-bit identical tick inputs and final hashes for skill=10 and default skill', () => {
    expect(MAX_CPU_SKILL).toBe(10);

    for (const c of GOLDEN_LOCK) {
      let sDefault = createMatch({
        fighters: [
          { fighter: generateFighter(qrHash(c.a), 'lock-secret'), level: c.lvA },
          { fighter: generateFighter(qrHash(c.b), 'lock-secret'), level: c.lvB },
        ],
        seed: c.seed,
      });
      let sExplicit = createMatch({
        fighters: [
          { fighter: generateFighter(qrHash(c.a), 'lock-secret'), level: c.lvA },
          { fighter: generateFighter(qrHash(c.b), 'lock-secret'), level: c.lvB },
        ],
        seed: c.seed,
      });

      let inHash = 0x811c9dc5;
      while (sDefault.winner === null && sDefault.tick < MAX_TICKS) {
        const inA = cpuInput(sDefault, 0);
        const inB = cpuInput(sDefault, 1);
        const inA10 = cpuInput(sExplicit, 0, 10);
        const inB10 = cpuInput(sExplicit, 1, 10);
        expect(inA10).toBe(inA);
        expect(inB10).toBe(inB);
        inHash = Math.imul(inHash ^ ((inA << 8) | inB), 0x01000193) >>> 0;
        sDefault = step(sDefault, [inA, inB]);
        sExplicit = step(sExplicit, [inA10, inB10]);
      }

      expect(sDefault.tick).toBe(c.tick);
      expect(sDefault.winner).toBe(c.winner);
      expect(inHash.toString(16)).toBe(c.inHash);
      expect(hashState(sDefault)).toBe(c.stateHash);
      expect(hashState(sExplicit)).toBe(c.stateHash);
    }
  });
});

describe('CPU skill table monotonicity & behavioral invariants', () => {
  it('clamps out-of-range and non-integer skills cleanly to 0..10 and player skills to 0..9', () => {
    expect(MAX_PLAYER_CPU_SKILL).toBe(9);
    expect(clampCpuSkill(-5)).toBe(0);
    expect(clampCpuSkill(0)).toBe(0);
    expect(clampCpuSkill(4.9)).toBe(4);
    expect(clampCpuSkill(10)).toBe(10);
    expect(clampCpuSkill(99)).toBe(10);
    expect(clampCpuSkill(Number.NaN)).toBe(10);

    expect(clampPlayerCpuSkill(-5)).toBe(0);
    expect(clampPlayerCpuSkill(0)).toBe(0);
    expect(clampPlayerCpuSkill(9)).toBe(9);
    expect(clampPlayerCpuSkill(10)).toBe(9);
    expect(clampPlayerCpuSkill(99)).toBe(9);
    expect(clampPlayerCpuSkill(Number.NaN)).toBe(0);
  });

  it('keeps all CPU_SKILL_TABLE columns monotonic across levels 0..9', () => {
    expect(CPU_SKILL_TABLE).toHaveLength(10);
    for (let i = 1; i < CPU_SKILL_TABLE.length; i += 1) {
      const prev = CPU_SKILL_TABLE[i - 1]!;
      const cur = CPU_SKILL_TABLE[i]!;
      expect(cur.graceTicks).toBeLessThanOrEqual(prev.graceTicks);
      expect(cur.attackWindow).toBeLessThanOrEqual(prev.attackWindow);
      expect(cur.attackPct).toBeGreaterThanOrEqual(prev.attackPct);
      expect(cur.maxCombo).toBeGreaterThanOrEqual(prev.maxCombo);
      expect(cur.comboFinishPct).toBeGreaterThanOrEqual(prev.comboFinishPct);
      expect(cur.specialPct).toBeGreaterThanOrEqual(prev.specialPct);
      if (prev.specialWindow > 0) {
        expect(cur.specialWindow).toBeGreaterThan(0);
        expect(cur.specialWindow).toBeLessThanOrEqual(prev.specialWindow);
      }
      expect(cur.defendPct).toBeGreaterThanOrEqual(prev.defendPct);
      expect(cur.hoverDist).toBeLessThanOrEqual(prev.hoverDist);
    }
  });

  it('never attacks or uses specials during skill-0 grace period and never uses specials at skill 0..1', () => {
    const fA = generateFighter(qrHash('grace-p1'), 'ai-test');
    const fB = generateFighter(qrHash('grace-cpu'), 'ai-test');
    for (const skill of [0, 1]) {
      let state = createMatch({
        fighters: [
          { fighter: fA, level: 1 },
          { fighter: fB, level: 1 },
        ],
        seed: 42 + skill,
      });
      const grace = CPU_SKILL_TABLE[skill]!.graceTicks;
      for (let t = 0; t < 1800 && state.winner === null; t += 1) {
        const inB = cpuInput(state, 1, skill);
        if (state.tick < grace) {
          expect(inB & INPUT_ATTACK).toBe(0);
        }
        state = step(state, [0, inB]);
        expect(state.fighters[1].action).not.toBe('special');
        expect(state.fighters[1].action).not.toBe('jab2');
        expect(state.fighters[1].action).not.toBe('jab3');
      }
    }
  });

  it('satisfies key progressive difficulty thresholds on fast benchmark sample (0..9)', () => {
    const n0 = benchmarkSkill('novice', 0, 30);
    const n3 = benchmarkSkill('novice', 3, 30);
    const n5 = benchmarkSkill('novice', 5, 30);
    const n7 = benchmarkSkill('novice', 7, 30);
    const n9 = benchmarkSkill('novice', 9, 30);
    const c4 = benchmarkSkill('casual', 4, 30);

    expect(n0.winRatePct).toBeGreaterThanOrEqual(95);
    expect(n0.avgHpPct).toBeGreaterThanOrEqual(70);
    expect(n0.cpuAttacksPerMin).toBeLessThanOrEqual(6);
    expect(n3.winRatePct).toBeGreaterThanOrEqual(90);
    expect(n5.winRatePct).toBeGreaterThanOrEqual(85);
    expect(n7.winRatePct).toBeGreaterThanOrEqual(55);
    expect(n7.winRatePct).toBeLessThanOrEqual(90);
    expect(n9.winRatePct).toBeGreaterThanOrEqual(25);
    expect(n9.winRatePct).toBeLessThanOrEqual(65);
    expect(n9.winRatePct).toBeLessThan(n5.winRatePct);
    expect(c4.winRatePct).toBeGreaterThanOrEqual(80);
  });
});
