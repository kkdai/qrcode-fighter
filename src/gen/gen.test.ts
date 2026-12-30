import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CHARACTER_COUNT,
  GROWTH_COUNT,
  GROWTH_CURVES,
  GROWTHS,
  MOVE_COMBINATIONS,
  PALETTE_COUNT,
  generateFighter,
  qrHash,
  statsAtLevel,
  xpToNext,
} from './index.ts';
import type { Fighter, GrowthId } from './index.ts';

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

function independentSpecFighter(text: string, secret: string): Fighter {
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
  const s = hp + atk * 10 + def * 10;
  if (s > 3150) {
    hp = Math.floor((hp * 3150) / s);
    atk = Math.floor((atk * 3150) / s);
    def = Math.floor((def * 3150) / s);
  } else if (s < 2850) {
    hp = Math.ceil((hp * 2850) / s);
    atk = Math.ceil((atk * 2850) / s);
    def = Math.ceil((def * 2850) / s);
  }

  return {
    ruleVersion: 'v1',
    characterId: (w[0]! % 6) as Fighter['characterId'],
    paletteId: (w[1]! % 12) as Fighter['paletteId'],
    moves: combos[w[2]! % 20]! as Fighter['moves'],
    base: { hp, atk, def },
    growthId: (w[6]! % 6) as Fighter['growthId'],
  };
}

describe('qrHash & generateFighter determinism', () => {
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

  it('matches independent SPEC formula computation for 3+ fixed golden inputs', () => {
    const goldenCases: Array<{ text: string; secret: string }> = [
      { text: 'https://qrcode-fighter.example/card/001', secret: 'golden-secret-v1' },
      { text: '台灣夜市烤攤QR測試', secret: 'golden-secret-v1' },
      { text: '  raw-untrimmed-text\n', secret: 'another-secret-42' },
      { text: '', secret: 'empty-qr-secret' },
    ];

    for (const { text, secret } of goldenCases) {
      const hash = qrHash(text);
      const expectedHash = createHash('sha256').update(text, 'utf8').digest('hex');
      expect(hash).toBe(expectedHash);

      const actual = generateFighter(hash, secret);
      const expected = independentSpecFighter(text, secret);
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

    for (const combo of MOVE_COMBINATIONS) {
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

    expect(MOVE_COMBINATIONS).toHaveLength(20);

    const expectedChar = N / CHARACTER_COUNT;
    for (const count of charCounts) {
      expect(count).toBeGreaterThan(expectedChar * 0.9);
      expect(count).toBeLessThan(expectedChar * 1.1);
    }

    const expectedPalette = N / PALETTE_COUNT;
    for (const count of paletteCounts) {
      expect(count).toBeGreaterThan(expectedPalette * 0.85);
      expect(count).toBeLessThan(expectedPalette * 1.15);
    }

    const expectedCombo = N / MOVE_COMBINATIONS.length;
    for (const count of moveComboCounts.values()) {
      expect(count).toBeGreaterThan(expectedCombo * 0.82);
      expect(count).toBeLessThan(expectedCombo * 1.18);
    }

    const expectedGrowth = N / GROWTH_COUNT;
    for (const count of growthCounts) {
      expect(count).toBeGreaterThan(expectedGrowth * 0.9);
      expect(count).toBeLessThan(expectedGrowth * 1.1);
    }
  });
});

describe('level growth and XP', () => {
  const baseFighter: Fighter = {
    ruleVersion: 'v1',
    characterId: 0,
    paletteId: 0,
    moves: [0, 1, 2],
    base: { hp: 1003, atk: 97, def: 103 },
    growthId: 0,
  };

  it('equals base at level 1 and base + floor(base * bonus% / 100) at level 30 for all growths', () => {
    const growthIds: GrowthId[] = [0, 1, 2, 3, 4, 5];
    for (const growthId of growthIds) {
      const fighter: Fighter = { ...baseFighter, growthId };
      const growth = GROWTHS[growthId];

      expect(statsAtLevel(fighter, 1)).toEqual(fighter.base);

      const lv30 = statsAtLevel(fighter, 30);
      expect(lv30).toEqual({
        hp: fighter.base.hp + Math.floor((fighter.base.hp * growth.bonus.hp) / 100),
        atk: fighter.base.atk + Math.floor((fighter.base.atk * growth.bonus.atk) / 100),
        def: fighter.base.def + Math.floor((fighter.base.def * growth.bonus.def) / 100),
      });
    }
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

  it('throws on invalid qrHash or empty secret in generateFighter', () => {
    const invalidHashes = [
      '',
      'abc',
      'a'.repeat(63),
      'a'.repeat(65),
      'A'.repeat(64),
      `${'0'.repeat(63)}g`,
      ` ${'0'.repeat(63)}`,
    ];

    for (const badHash of invalidHashes) {
      expect(() => generateFighter(badHash, 'secret')).toThrow();
    }

    expect(() => generateFighter(validHash, '')).toThrow();
  });

  it('throws on out-of-range or non-integer level in statsAtLevel and xpToNext', () => {
    const invalidLevels = [0, -1, 31, 100, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

    for (const badLevel of invalidLevels) {
      expect(() => statsAtLevel(validFighter, badLevel)).toThrow();
      expect(() => xpToNext(badLevel)).toThrow();
    }
  });
});
