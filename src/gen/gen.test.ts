import { spawnSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CHARACTERS,
  CHARACTER_COUNT,
  GROWTH_COUNT,
  GROWTH_CURVES,
  GROWTHS,
  MOVE_COMBINATIONS,
  MOVE_TIERS,
  PALETTE_COUNT,
  generateFighter,
  getMoveTier,
  qrHash,
  signatureSlot,
  statsAtLevel,
  xpToNext,
} from './index.ts';
import type { Fighter, GrowthId } from './index.ts';

const CLI_PATH = fileURLToPath(new URL('./cli.ts', import.meta.url));

function independentCombos6Choose3(): [number, number, number][] {
  const result: [number, number, number][] = [];
  for (let a = 0; a < 6; a += 1) {
    for (let b = a + 1; b < 6; b += 1) {
      for (let c = b + 1; c < 6; c += 1) {
        result.push([a, b, c]);
      }
    }
  }
  return result;
}

function independentSpecCalc(text: string, secret: string): {
  fighter: Fighter;
  rawScore: number;
} {
  const hash = createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
  const seed = createHmac('sha256', secret).update(`qrf:v1:${hash}`, 'utf8').digest();
  const w: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    w.push(seed.readUInt32BE(i * 4));
  }

  const combos = independentCombos6Choose3();
  let hp = 800 + (w[3]! % 401);
  let atk = 80 + (w[4]! % 41);
  let def = 80 + (w[5]! % 41);
  const rawScore = hp + atk * 10 + def * 10;
  if (rawScore > 3150) {
    hp = Math.floor((hp * 3150) / rawScore);
    atk = Math.floor((atk * 3150) / rawScore);
    def = Math.floor((def * 3150) / rawScore);
  } else if (rawScore < 2850) {
    hp = Math.ceil((hp * 2850) / rawScore);
    atk = Math.ceil((atk * 2850) / rawScore);
    def = Math.ceil((def * 2850) / rawScore);
  }

  return {
    rawScore,
    fighter: {
      ruleVersion: 'v1',
      characterId: (w[0]! % 6) as Fighter['characterId'],
      paletteId: (w[1]! % 12) as Fighter['paletteId'],
      moves: combos[w[2]! % 20]! as Fighter['moves'],
      base: { hp, atk, def },
      growthId: (w[6]! % 6) as Fighter['growthId'],
    },
  };
}

function runCli(args: string[], envOverrides: Record<string, string | undefined> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) {
      delete env[k];
    } else {
      env[k] = v;
    }
  }
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
    env,
  });
}

describe('SPEC tables (hardcoded against docs/SPEC.md)', () => {
  it('matches all 6 characters (code, name, role, move pool)', () => {
    expect(CHARACTER_COUNT).toBe(6);
    expect(CHARACTERS).toEqual({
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
    });
  });

  it('matches all 20 lexicographical move combinations', () => {
    expect(MOVE_COMBINATIONS).toEqual([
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
    ]);
  });

  it('matches all 6 growth definitions (bonus% and curve)', () => {
    expect(GROWTH_COUNT).toBe(6);
    expect(GROWTHS).toEqual({
      0: { id: 0, name: '均衡', bonus: { hp: 60, atk: 60, def: 60 }, curve: 'linear' },
      1: { id: 1, name: '攻勢', bonus: { hp: 45, atk: 90, def: 45 }, curve: 'linear' },
      2: { id: 2, name: '鐵壁', bonus: { hp: 45, atk: 45, def: 90 }, curve: 'linear' },
      3: { id: 3, name: '巨體', bonus: { hp: 90, atk: 45, def: 45 }, curve: 'linear' },
      4: { id: 4, name: '早熟', bonus: { hp: 60, atk: 60, def: 60 }, curve: 'early' },
      5: { id: 5, name: '大器晚成', bonus: { hp: 65, atk: 65, def: 65 }, curve: 'late' },
    });
  });

  it('matches exact progress values for all 3 curves at levels 2, 8, 15, 16, 23', () => {
    // linear: floor((L-1)*1000/29)
    expect(GROWTH_CURVES.linear(2)).toBe(34);
    expect(GROWTH_CURVES.linear(8)).toBe(241);
    expect(GROWTH_CURVES.linear(15)).toBe(482);
    expect(GROWTH_CURVES.linear(16)).toBe(517);
    expect(GROWTH_CURVES.linear(23)).toBe(758);

    // early: L<=15 ? floor((L-1)*700/14) : 700 + floor((L-15)*300/15)
    expect(GROWTH_CURVES.early(2)).toBe(50);
    expect(GROWTH_CURVES.early(8)).toBe(350);
    expect(GROWTH_CURVES.early(15)).toBe(700);
    expect(GROWTH_CURVES.early(16)).toBe(720);
    expect(GROWTH_CURVES.early(23)).toBe(860);

    // late: L<=15 ? floor((L-1)*300/14) : 300 + floor((L-15)*700/15)
    expect(GROWTH_CURVES.late(2)).toBe(21);
    expect(GROWTH_CURVES.late(8)).toBe(150);
    expect(GROWTH_CURVES.late(15)).toBe(300);
    expect(GROWTH_CURVES.late(16)).toBe(346);
    expect(GROWTH_CURVES.late(23)).toBe(673);
  });
});

describe('qrHash & generateFighter determinism and golden values', () => {
  it('produces identical output for identical inputs and does not trim QR text', () => {
    const h1 = qrHash('hello-qrf');
    const h2 = qrHash('hello-qrf');
    const hSpaced = qrHash(' hello-qrf ');

    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(hSpaced).not.toBe(h1);

    const f1 = generateFighter(h1, 'test-secret');
    const f2 = generateFighter(h2, 'test-secret');
    expect(f1).toEqual(f2);
  });

  it('produces different outputs for different secrets', () => {
    const hash = qrHash('same-qr-payload');
    const fA = generateFighter(hash, 'secret-alpha');
    const fB = generateFighter(hash, 'secret-beta');
    expect(fA).not.toEqual(fB);
  });

  it('matches independent SPEC formula computation for fixed golden inputs including s>3150, s<2850, and in-range', () => {
    const goldenCases: Array<{
      text: string;
      secret: string;
      branch?: 'high' | 'low' | 'mid';
    }> = [
      { text: 'golden-case-4', secret: 'golden-secret-v1', branch: 'high' },
      { text: 'golden-case-2', secret: 'golden-secret-v1', branch: 'low' },
      { text: 'golden-case-0', secret: 'golden-secret-v1', branch: 'mid' },
      { text: '台灣夜市烤攤QR測試', secret: 'golden-secret-v1' },
      { text: '  raw-untrimmed-text\n', secret: 'another-secret-42' },
    ];

    for (const { text, secret, branch } of goldenCases) {
      const hash = qrHash(text);
      const expectedHash = createHash('sha256').update(text, 'utf8').digest('hex');
      expect(hash).toBe(expectedHash);

      const actual = generateFighter(hash, secret);
      const { fighter: expected, rawScore } = independentSpecCalc(text, secret);

      if (branch === 'high') {
        expect(rawScore).toBeGreaterThan(3150);
      } else if (branch === 'low') {
        expect(rawScore).toBeLessThan(2850);
      } else if (branch === 'mid') {
        expect(rawScore).toBeGreaterThanOrEqual(2850);
        expect(rawScore).toBeLessThanOrEqual(3150);
      }

      expect(actual).toEqual(expected);

      const budget = actual.base.hp + actual.base.atk * 10 + actual.base.def * 10;
      expect(budget).toBeGreaterThanOrEqual(2850);
      expect(budget).toBeLessThanOrEqual(3150);
    }
  });
});

describe('large-scale statistical distribution & budget invariant', () => {
  it('covers all characters, palettes, move combos, growths uniformly and always keeps budget in [2850, 3150]', () => {
    const N = 24000;
    const secret = 'distribution-test-secret';

    const charCounts = new Array<number>(CHARACTER_COUNT).fill(0);
    const paletteCounts = new Array<number>(PALETTE_COUNT).fill(0);
    const moveComboCounts = new Map<string, number>();
    const growthCounts = new Array<number>(GROWTH_COUNT).fill(0);

    for (const combo of independentCombos6Choose3()) {
      moveComboCounts.set(combo.join(','), 0);
    }

    for (let i = 0; i < N; i += 1) {
      const hash = qrHash(`qrf-sample-${i}`);
      const fighter = generateFighter(hash, secret);

      charCounts[fighter.characterId] = (charCounts[fighter.characterId] ?? 0) + 1;
      paletteCounts[fighter.paletteId] = (paletteCounts[fighter.paletteId] ?? 0) + 1;
      growthCounts[fighter.growthId] = (growthCounts[fighter.growthId] ?? 0) + 1;

      const [m0, m1, m2] = fighter.moves;
      expect(m0).toBeGreaterThanOrEqual(0);
      expect(m0).toBeLessThan(m1);
      expect(m1).toBeLessThan(m2);
      expect(m2).toBeLessThanOrEqual(5);

      const comboKey = fighter.moves.join(',');
      expect(moveComboCounts.has(comboKey)).toBe(true);
      moveComboCounts.set(comboKey, (moveComboCounts.get(comboKey) ?? 0) + 1);

      const budget = fighter.base.hp + fighter.base.atk * 10 + fighter.base.def * 10;
      expect(budget).toBeGreaterThanOrEqual(2850);
      expect(budget).toBeLessThanOrEqual(3150);
      expect(Number.isInteger(fighter.base.hp)).toBe(true);
      expect(Number.isInteger(fighter.base.atk)).toBe(true);
      expect(Number.isInteger(fighter.base.def)).toBe(true);
    }

    const expectedChar = N / 6;
    for (const count of charCounts) {
      expect(count).toBeGreaterThan(expectedChar * 0.9);
      expect(count).toBeLessThan(expectedChar * 1.1);
    }

    const expectedPalette = N / 12;
    for (const count of paletteCounts) {
      expect(count).toBeGreaterThan(expectedPalette * 0.85);
      expect(count).toBeLessThan(expectedPalette * 1.15);
    }

    const expectedCombo = N / 20;
    for (const count of moveComboCounts.values()) {
      expect(count).toBeGreaterThan(expectedCombo * 0.82);
      expect(count).toBeLessThan(expectedCombo * 1.18);
    }

    const expectedGrowth = N / 6;
    for (const count of growthCounts) {
      expect(count).toBeGreaterThan(expectedGrowth * 0.9);
      expect(count).toBeLessThan(expectedGrowth * 1.1);
    }
  });

  it('distributes signatureSlot rule 1 evenly (12%–21% per move for every character across >=6000 hashes) and is deterministic', () => {
    const N = 7200;
    const secret = 'sig-slot-dist-secret';
    const perCharSlot: number[][] = Array.from({ length: CHARACTER_COUNT }, () =>
      new Array<number>(6).fill(0),
    );
    const perCharTotal = new Array<number>(CHARACTER_COUNT).fill(0);

    for (let i = 0; i < N; i += 1) {
      const f = generateFighter(qrHash(`sig-qr-${i}`), secret);
      const slot = signatureSlot(f, 1);
      // Deterministic & matches exact formula
      expect(slot).toBe(signatureSlot(f, 1));
      expect(slot).toBe(f.moves[(f.base.hp + f.base.atk + f.base.def) % 3]);
      expect(f.moves).toContain(slot);
      perCharSlot[f.characterId]![slot]! += 1;
      perCharTotal[f.characterId]! += 1;
    }

    for (let c = 0; c < CHARACTER_COUNT; c += 1) {
      const total = perCharTotal[c]!;
      expect(total).toBeGreaterThan(900);
      for (let s = 0; s < 6; s += 1) {
        const share = perCharSlot[c]![s]! / total;
        expect(share, `char ${c} slot ${s} share=${(share * 100).toFixed(1)}%`).toBeGreaterThanOrEqual(0.12);
        expect(share, `char ${c} slot ${s} share=${(share * 100).toFixed(1)}%`).toBeLessThanOrEqual(0.21);
      }
    }
  });

  it('defines MOVE_TIERS with exactly 1 elite, 2 rare, 3 common per character', () => {
    for (let c = 0; c < CHARACTER_COUNT; c += 1) {
      const tiers = MOVE_TIERS[c as 0 | 1 | 2 | 3 | 4 | 5];
      expect(tiers).toHaveLength(6);
      const counts = { elite: 0, rare: 0, common: 0 };
      for (let s = 0; s < 6; s += 1) {
        const t = getMoveTier(c as 0 | 1 | 2 | 3 | 4 | 5, s as 0 | 1 | 2 | 3 | 4 | 5);
        expect(t).toBe(tiers[s]);
        counts[t] += 1;
      }
      expect(counts).toEqual({ elite: 1, rare: 2, common: 3 });
    }
  });

  it('locks golden signatureSlot rule 2 outputs and distributes ~3% elite / ~22% rare / ~75% common across 36000 hashes', () => {
    // Golden regression values for rule 2
    const goldenCases: Array<{ input: string; expectedSlot: number }> = [
      { input: 'golden-0', expectedSlot: 3 },
      { input: 'golden-1', expectedSlot: 5 },
      { input: 'golden-2', expectedSlot: 1 },
      { input: 'golden-3', expectedSlot: 2 },
      { input: 'golden-4', expectedSlot: 1 },
      { input: 'golden-5', expectedSlot: 2 },
    ];
    for (const gc of goldenCases) {
      const f = generateFighter(qrHash(gc.input), 'rarity-golden-secret');
      expect(signatureSlot(f)).toBe(gc.expectedSlot);
      expect(signatureSlot(f, 2)).toBe(gc.expectedSlot);
    }

    const N = 36000;
    const secret = 'sig-rule2-dist-secret';
    const perCharSlot: number[][] = Array.from({ length: CHARACTER_COUNT }, () =>
      new Array<number>(6).fill(0),
    );
    const perCharTier = Array.from({ length: CHARACTER_COUNT }, () => ({
      elite: 0,
      rare: 0,
      common: 0,
      total: 0,
    }));

    for (let i = 0; i < N; i += 1) {
      const f = generateFighter(qrHash(`r2-qr-${i}`), secret);
      const slot = signatureSlot(f, 2);
      // Rule 3 (and default) must match Rule 2 bit-for-bit on every fighter
      expect(signatureSlot(f, 3)).toBe(slot);
      expect(signatureSlot(f)).toBe(slot);
      expect(f.moves).toContain(slot);
      perCharSlot[f.characterId]![slot]! += 1;
      const tier = getMoveTier(f.characterId, slot);
      perCharTier[f.characterId]![tier] += 1;
      perCharTier[f.characterId]!.total += 1;
    }

    for (let c = 0; c < CHARACTER_COUNT; c += 1) {
      const t = perCharTier[c]!;
      expect(t.total).toBeGreaterThan(5000);
      const elitePct = t.elite / t.total;
      const rarePct = t.rare / t.total;
      const commonPct = t.common / t.total;

      expect(elitePct, `char ${c} elite=${(elitePct * 100).toFixed(2)}%`).toBeGreaterThanOrEqual(0.02);
      expect(elitePct, `char ${c} elite=${(elitePct * 100).toFixed(2)}%`).toBeLessThanOrEqual(0.04);
      expect(rarePct, `char ${c} rare=${(rarePct * 100).toFixed(2)}%`).toBeGreaterThanOrEqual(0.18);
      expect(rarePct, `char ${c} rare=${(rarePct * 100).toFixed(2)}%`).toBeLessThanOrEqual(0.26);
      expect(commonPct, `char ${c} common=${(commonPct * 100).toFixed(2)}%`).toBeGreaterThanOrEqual(0.71);
      expect(commonPct, `char ${c} common=${(commonPct * 100).toFixed(2)}%`).toBeLessThanOrEqual(0.79);

      // Every single move slot 0..5 must be obtainable
      for (let s = 0; s < 6; s += 1) {
        expect(perCharSlot[c]![s], `char ${c} slot ${s}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('level growth and XP', () => {
  const baseFighter: Fighter = {
    ruleVersion: 'v1',
    characterId: 0,
    paletteId: 0,
    moves: [0, 1, 2],
    base: { hp: 1000, atk: 100, def: 100 },
    growthId: 0,
  };

  it('equals hardcoded SPEC stats at level 1, intermediate level 8, level 15, level 23, and level 30', () => {
    // Level 1: all equal base
    const growthIds: GrowthId[] = [0, 1, 2, 3, 4, 5];
    for (const growthId of growthIds) {
      expect(statsAtLevel({ ...baseFighter, growthId }, 1)).toEqual({ hp: 1000, atk: 100, def: 100 });
    }

    // Level 8 (intermediate)
    expect(statsAtLevel({ ...baseFighter, growthId: 0 }, 8)).toEqual({ hp: 1144, atk: 114, def: 114 });
    expect(statsAtLevel({ ...baseFighter, growthId: 4 }, 8)).toEqual({ hp: 1210, atk: 121, def: 121 });
    expect(statsAtLevel({ ...baseFighter, growthId: 5 }, 8)).toEqual({ hp: 1097, atk: 109, def: 109 });

    // Level 15 across all 6 growths
    expect(statsAtLevel({ ...baseFighter, growthId: 0 }, 15)).toEqual({ hp: 1289, atk: 128, def: 128 });
    expect(statsAtLevel({ ...baseFighter, growthId: 1 }, 15)).toEqual({ hp: 1216, atk: 143, def: 121 });
    expect(statsAtLevel({ ...baseFighter, growthId: 2 }, 15)).toEqual({ hp: 1216, atk: 121, def: 143 });
    expect(statsAtLevel({ ...baseFighter, growthId: 3 }, 15)).toEqual({ hp: 1433, atk: 121, def: 121 });
    expect(statsAtLevel({ ...baseFighter, growthId: 4 }, 15)).toEqual({ hp: 1420, atk: 142, def: 142 });
    expect(statsAtLevel({ ...baseFighter, growthId: 5 }, 15)).toEqual({ hp: 1195, atk: 119, def: 119 });

    // Level 23 (second-half intermediate)
    expect(statsAtLevel({ ...baseFighter, growthId: 4 }, 23)).toEqual({ hp: 1516, atk: 151, def: 151 });
    expect(statsAtLevel({ ...baseFighter, growthId: 5 }, 23)).toEqual({ hp: 1437, atk: 143, def: 143 });

    // Level 30: base + floor(base * bonus% / 100) with non-round base { hp: 1003, atk: 97, def: 103 }
    const oddBase: Fighter = { ...baseFighter, base: { hp: 1003, atk: 97, def: 103 } };
    expect(statsAtLevel({ ...oddBase, growthId: 0 }, 30)).toEqual({ hp: 1604, atk: 155, def: 164 });
    expect(statsAtLevel({ ...oddBase, growthId: 1 }, 30)).toEqual({ hp: 1454, atk: 184, def: 149 });
    expect(statsAtLevel({ ...oddBase, growthId: 2 }, 30)).toEqual({ hp: 1454, atk: 140, def: 195 });
    expect(statsAtLevel({ ...oddBase, growthId: 3 }, 30)).toEqual({ hp: 1905, atk: 140, def: 149 });
    expect(statsAtLevel({ ...oddBase, growthId: 4 }, 30)).toEqual({ hp: 1604, atk: 155, def: 164 });
    expect(statsAtLevel({ ...oddBase, growthId: 5 }, 30)).toEqual({ hp: 1654, atk: 160, def: 169 });
  });

  it('is monotonically non-decreasing across levels 1..30 for all curves and growths', () => {
    for (const curve of Object.values(GROWTH_CURVES)) {
      let prev = curve(1);
      expect(prev).toBe(0);
      for (let level = 2; level <= 30; level += 1) {
        const cur = curve(level);
        expect(cur).toBeGreaterThanOrEqual(prev);
        prev = cur;
      }
      expect(prev).toBe(1000);
    }

    const growthIds: GrowthId[] = [0, 1, 2, 3, 4, 5];
    for (const growthId of growthIds) {
      const fighter: Fighter = { ...baseFighter, growthId };
      let prev = statsAtLevel(fighter, 1);
      for (let level = 2; level <= 30; level += 1) {
        const cur = statsAtLevel(fighter, level);
        expect(cur.hp).toBeGreaterThanOrEqual(prev.hp);
        expect(cur.atk).toBeGreaterThanOrEqual(prev.atk);
        expect(cur.def).toBeGreaterThanOrEqual(prev.def);
        prev = cur;
      }
    }
  });

  it('has early > linear > late progress at level 15', () => {
    const earlyProgress = GROWTH_CURVES.early(15);
    const linearProgress = GROWTH_CURVES.linear(15);
    const lateProgress = GROWTH_CURVES.late(15);

    expect(earlyProgress).toBeGreaterThan(linearProgress);
    expect(linearProgress).toBeGreaterThan(lateProgress);

    const earlyStats = statsAtLevel({ ...baseFighter, growthId: 4 }, 15);
    const linearStats = statsAtLevel({ ...baseFighter, growthId: 0 }, 15);
    const lateStats = statsAtLevel({ ...baseFighter, growthId: 5 }, 15);

    expect(earlyStats.hp).toBeGreaterThan(linearStats.hp);
    expect(linearStats.hp).toBeGreaterThan(lateStats.hp);
  });

  it('computes xpToNext according to 100 + 20*(L-1)', () => {
    expect(xpToNext(1)).toBe(100);
    expect(xpToNext(2)).toBe(120);
    expect(xpToNext(15)).toBe(380);
    expect(xpToNext(30)).toBe(680);
  });
});

describe('boundary validation', () => {
  const validHash = qrHash('valid-input');
  const validFighter = generateFighter(validHash, 'valid-secret');

  it('throws on invalid qrHash, non-string qrHash/secret, or empty secret in generateFighter', () => {
    const invalidHashes: unknown[] = [
      '',
      'abc',
      'a'.repeat(63),
      'a'.repeat(65),
      'A'.repeat(64),
      `${'0'.repeat(63)}g`,
      ` ${'0'.repeat(63)}`,
      [validHash],
      null,
      undefined,
      123,
      { toString: () => validHash },
    ];

    for (const badHash of invalidHashes) {
      expect(() => generateFighter(badHash as string, 'secret')).toThrow();
    }

    const invalidSecrets: unknown[] = ['', ['secret'], null, undefined, 42];
    for (const badSecret of invalidSecrets) {
      expect(() => generateFighter(validHash, badSecret as string)).toThrow();
    }
  });

  it('throws on out-of-range or non-integer level in statsAtLevel and xpToNext', () => {
    const invalidLevels = [0, -1, 31, 100, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

    for (const badLevel of invalidLevels) {
      expect(() => statsAtLevel(validFighter, badLevel)).toThrow();
      expect(() => xpToNext(badLevel)).toThrow();
    }
  });
});

describe('CLI subprocess behavior', () => {
  it('outputs expected character, moves, stats, and growth with GEN_SECRET and applies --level', () => {
    const secret = 'cli-test-secret';
    const text = 'cli-sample-qr';
    const fighter = generateFighter(qrHash(text), secret);
    const char = CHARACTERS[fighter.characterId];
    const expectedMoves = fighter.moves.map((slot) => char.moves[slot]).join('、');
    const lv1Stats = statsAtLevel(fighter, 1);
    const lv15Stats = statsAtLevel(fighter, 15);

    const resLv1 = runCli([text], { GEN_SECRET: secret });
    expect(resLv1.status).toBe(0);
    expect(resLv1.stderr).toBe('');
    expect(resLv1.stdout).toContain(char.name);
    expect(resLv1.stdout).toContain(`#${fighter.paletteId}`);
    expect(resLv1.stdout).toContain(expectedMoves);
    expect(resLv1.stdout).toContain(`HP ${lv1Stats.hp} / ATK ${lv1Stats.atk} / DEF ${lv1Stats.def}`);

    const resLv15 = runCli([text, '--level', '15'], { GEN_SECRET: secret });
    expect(resLv15.status).toBe(0);
    expect(resLv15.stderr).toBe('');
    expect(resLv15.stdout).toContain(`素質 (Lv.15): HP ${lv15Stats.hp} / ATK ${lv15Stats.atk} / DEF ${lv15Stats.def}`);
    expect(lv15Stats).not.toEqual(lv1Stats);
  });

  it('warns on stderr when GEN_SECRET is unset', () => {
    const res = runCli(['no-secret-qr'], { GEN_SECRET: undefined });
    expect(res.status).toBe(0);
    expect(res.stderr).toContain('dev-only-secret');
  });

  it('supports --help and -h with exit code 0', () => {
    const resLong = runCli(['--help']);
    expect(resLong.status).toBe(0);
    expect(resLong.stdout).toContain('Usage:');

    const resShort = runCli(['-h']);
    expect(resShort.status).toBe(0);
    expect(resShort.stdout).toContain('Usage:');
  });

  it('treats argument after -- as QR text even when starting with dashes', () => {
    const secret = 'cli-dash-secret';
    const text = '--not-a-flag';
    const fighter = generateFighter(qrHash(text), secret);
    const char = CHARACTERS[fighter.characterId];

    const res = runCli(['--', text], { GEN_SECRET: secret });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain(char.name);
  });

  it('exits non-zero on unknown options, duplicate --level, invalid --level, or missing text', () => {
    expect(runCli(['hello', '--lvl', '5'], { GEN_SECRET: 's' }).status).not.toBe(0);
    expect(runCli(['-x', 'hello'], { GEN_SECRET: 's' }).status).not.toBe(0);
    expect(runCli(['hello', '--level', '5', '--level', '10'], { GEN_SECRET: 's' }).status).not.toBe(0);
    expect(runCli(['hello', '--level=5', '--level=10'], { GEN_SECRET: 's' }).status).not.toBe(0);
    expect(runCli(['hello', '--level', '31'], { GEN_SECRET: 's' }).status).not.toBe(0);
    expect(runCli(['hello', '--level', 'abc'], { GEN_SECRET: 's' }).status).not.toBe(0);
    expect(runCli([], { GEN_SECRET: 's' }).status).not.toBe(0);
  });
});
