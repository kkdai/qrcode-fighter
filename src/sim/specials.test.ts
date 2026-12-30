import { describe, expect, it } from 'vitest';
import type { CharacterId, Fighter, MoveSlot, MoveTriple } from '../gen/types.ts';
import {
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
  STAGE_MAX_X,
  TICKS_PER_SECOND,
  calcDamage,
  calcShieldDamage,
  cpuInput,
  createMatch,
  getSpecial,
  hashState,
  mirrorInput,
  step,
} from './index.ts';
import type { Input, MatchState, SpecialSpec } from './index.ts';

function makeFighter(characterId: CharacterId, moves: MoveTriple): Fighter {
  return {
    ruleVersion: 'v1',
    characterId,
    paletteId: 0,
    moves,
    base: { hp: 1000, atk: 100, def: 100 },
    growthId: 0,
  };
}

function makeMovesContaining(slot: MoveSlot): { moves: MoveTriple; equippedIdx: 0 | 1 | 2 } {
  const pool: MoveSlot[] = [0, 1, 2, 3, 4, 5];
  const others = pool.filter((s) => s !== slot).slice(0, 2);
  const sorted = [slot, others[0]!, others[1]!].sort((a, b) => a - b) as MoveTriple;
  const equippedIdx = sorted.indexOf(slot) as 0 | 1 | 2;
  return { moves: sorted, equippedIdx };
}

function commandForIdx(idx: 0 | 1 | 2, facing: 1 | -1): Input {
  const dir = idx === 0 ? (facing === 1 ? INPUT_RIGHT : INPUT_LEFT) : idx === 1 ? INPUT_UP : INPUT_DOWN;
  return INPUT_DEFEND | dir | INPUT_ATTACK;
}

const ALL_36_SPECS: Array<{ charId: CharacterId; slot: MoveSlot; spec: SpecialSpec }> = [];
for (const charId of [0, 1, 2, 3, 4, 5] as const) {
  for (const slot of [0, 1, 2, 3, 4, 5] as const) {
    ALL_36_SPECS.push({ charId, slot, spec: getSpecial(charId, slot) });
  }
}

describe('all 36 specials behavioral tests (hit, effect, cooldown)', () => {
  for (const { charId, slot, spec } of ALL_36_SPECS) {
    it(`[char ${charId} slot ${slot}] ${spec.name} (${spec.kind}) executes expected behavior and cooldown`, () => {
      const { moves, equippedIdx } = makeMovesContaining(slot);
      const fA = makeFighter(charId, moves);
      const fB = makeFighter(0, [0, 1, 2]);
      let state = createMatch({
        fighters: [
          { fighter: fA, level: 1 },
          { fighter: fB, level: 1 },
        ],
        seed: 99,
      });

      // Position fighters cleanly based on special kind
      const startAX = 25000;
      let startBX = 31000;
      if (spec.kind === 'area') {
        startBX = Math.min(STAGE_MAX_X - 5000, startAX + (spec.offset ?? 0));
      } else if (spec.kind === 'trap') {
        startBX = startAX + (spec.offset ?? 7000) + (spec.rx ?? 2500) + 5000;
      } else if (spec.kind === 'teleport') {
        startBX = startAX + (spec.distance ?? 20000);
      } else if (spec.kind === 'projectile') {
        startBX = startAX + 12000;
      } else if (spec.kind === 'lunge') {
        startBX = startAX + 8000;
      } else if (spec.kind === 'grab') {
        startBX = startAX + Math.min(spec.range ?? 6500, 6000);
      }

      state = {
        ...state,
        fighters: [
          {
            ...state.fighters[0],
            x: startAX,
            facing: 1,
            hp: spec.kind === 'heal' ? 500 : 1000,
          },
          {
            ...state.fighters[1],
            x: startBX,
            facing: -1,
          },
        ],
      };

      const cmd = commandForIdx(equippedIdx, 1);

      // Trigger special
      state = step(state, [cmd, 0]);
      expect(state.fighters[0].action).toBe('special');
      expect(state.fighters[0].specialSlot).toBe(slot);
      expect(state.fighters[0].cooldowns[equippedIdx]).toBe(spec.cooldownSec * TICKS_PER_SECOND);

      const expectedSingleDmg =
        spec.power > 0 ? calcDamage(spec.power, state.fighters[0].atk, state.fighters[1].def) : 0;

      if (spec.kind === 'heal') {
        for (let i = 0; i < spec.startup + spec.active + spec.recovery; i += 1) {
          state = step(state, [0, 0]);
        }
        const expectedHeal = Math.floor((1000 * (spec.pct ?? 15)) / 100);
        expect(state.fighters[0].hp).toBe(500 + expectedHeal);
        expect(state.fighters[0].healUses[equippedIdx]).toBe(1);
        return;
      }

      if (spec.kind === 'shield') {
        for (let i = 0; i < spec.startup; i += 1) {
          state = step(state, [0, 0]);
        }
        expect(state.fighters[0].shieldTicks).toBe(spec.duration);
        expect(state.fighters[0].shieldReduce).toBe(spec.reduce);

        // Verify shield reduces incoming damage and prevents hurt/knockdown
        state = {
          ...state,
          fighters: [
            { ...state.fighters[0], x: 35000, action: 'idle', actionTick: 0 },
            { ...state.fighters[1], x: 40000, facing: -1, action: 'jab3', actionTick: 7, hasHit: false },
          ],
        };
        const hpBefore = state.fighters[0].hp;
        state = step(state, [0, 0]);
        const expectedReduced = calcShieldDamage(calcDamage(70, 100, 100), spec.reduce ?? 30);
        expect(state.fighters[0].hp).toBe(hpBefore - expectedReduced);
        expect(state.fighters[0].action).toBe('idle'); // no hurt/fall
        return;
      }

      if (spec.kind === 'trap') {
        // Wait for startup to place trap
        for (let i = 0; i < spec.startup; i += 1) {
          state = step(state, [0, 0]);
        }
        expect(state.traps).toHaveLength(1);
        const trapX = state.traps[0]!.x;

        // Wait for trap to arm, then walk B into trap
        for (let i = 0; i < (spec.arm ?? 20) + 2; i += 1) {
          state = step(state, [0, 0]);
        }
        expect(state.traps[0]!.armRemaining).toBe(0);

        let triggered = false;
        for (let i = 0; i < 60; i += 1) {
          const bInput = state.fighters[1].x > trapX ? INPUT_LEFT : 0;
          state = step(state, [0, bInput]);
          if (state.fighters[1].hp < 1000) {
            triggered = true;
            break;
          }
        }
        expect(triggered).toBe(true);
        expect(state.fighters[1].hp).toBe(1000 - expectedSingleDmg);
        expect(state.traps).toHaveLength(0);
        if (spec.effect.type === 'stun') {
          expect(state.fighters[1].action).toBe('hurt');
          expect(state.fighters[1].hurtDuration).toBe(spec.effect.ticks);
        }
        return;
      }

      if (spec.kind === 'grab') {
        // Even if B is actively defending from front, grab ignores guard!
        state = {
          ...state,
          fighters: [
            state.fighters[0],
            { ...state.fighters[1], action: 'defend', actionTick: 10 },
          ],
        };
        let sawGrabbed = false;
        const total = spec.startup + spec.active + spec.recovery;
        for (let i = 0; i < total; i += 1) {
          state = step(state, [0, INPUT_DEFEND]);
          if (state.fighters[1].action === 'grabbed') {
            sawGrabbed = true;
          }
        }
        expect(sawGrabbed).toBe(true);
        expect(state.fighters[1].hp).toBe(1000 - expectedSingleDmg);
        expect(['fall', 'down']).toContain(state.fighters[1].action);
        return;
      }

      // melee, projectile, lunge, area, teleport
      const startBPos = state.fighters[1].x;
      let sawProjectile = false;
      let hitCount = 0;
      let prevHp = state.fighters[1].hp;
      let lastHitAction = state.fighters[1].action;
      let lastHurtDuration = 0;

      const simTicks =
        spec.kind === 'projectile'
          ? spec.startup + (spec.count ?? 1) * (spec.interval ?? 0) + (spec.life ?? 60)
          : spec.startup + spec.active + spec.recovery;

      for (let i = 0; i < simTicks; i += 1) {
        state = step(state, [0, 0]);
        if (state.projectiles.length > 0) {
          sawProjectile = true;
        }
        if (state.fighters[1].hp < prevHp) {
          hitCount += 1;
          prevHp = state.fighters[1].hp;
          lastHitAction = state.fighters[1].action;
          lastHurtDuration = state.fighters[1].hurtDuration;
        }
      }

      if (spec.kind === 'projectile') {
        expect(sawProjectile).toBe(true);
      }

      expect(hitCount).toBeGreaterThanOrEqual(1);
      expect(state.fighters[1].hp).toBe(1000 - expectedSingleDmg * hitCount);

      if (spec.effect.type === 'down') {
        expect(lastHitAction).toBe('fall');
      } else if (spec.effect.type === 'stun') {
        expect(lastHitAction).toBe('hurt');
        expect(lastHurtDuration).toBe(spec.effect.ticks);
      } else if (spec.effect.type === 'push') {
        expect(state.fighters[1].x).toBeGreaterThanOrEqual(startBPos + spec.effect.distance - 1);
      }

      // Verify cannot re-trigger while on cooldown
      state = {
        ...state,
        fighters: [
          { ...state.fighters[0], action: 'idle', actionTick: 0, prevInput: 0 },
          state.fighters[1],
        ],
      };
      expect(state.fighters[0].cooldowns[equippedIdx]).toBeGreaterThan(0);
      const afterRetry = step(state, [cmd, 0]);
      expect(afterRetry.fighters[0].action).not.toBe('special');
    });
  }
});

describe('specials replay determinism, mirror symmetry, and CPU usage', () => {
  it('maintains replay determinism and exact A/B mirror symmetry with specials, projectiles, and traps', () => {
    // Ember (char 2): moves [0=炭火彈(proj), 2=油鍋潑灑(trap), 3=熱浪扇(area)]
    // Volt  (char 3): moves [1=線圈陷阱(trap), 2=跳電瞬移(tp), 3=高壓波(proj)]
    const ember = makeFighter(2, [0, 2, 3]);
    const volt = makeFighter(3, [1, 2, 3]);

    const seq: Array<[Input, Input]> = [];
    // Place traps first (ember trap = slot 2 -> up, volt trap = slot 1 -> forward=left)
    seq.push([INPUT_DEFEND | INPUT_UP | INPUT_ATTACK, INPUT_DEFEND | INPUT_LEFT | INPUT_ATTACK]);
    for (let i = 0; i < 40; i += 1) seq.push([0, 0]);
    // Both fire projectiles while traps are armed on the field
    seq.push([INPUT_DEFEND | INPUT_RIGHT | INPUT_ATTACK, INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK]);
    for (let i = 0; i < 45; i += 1) seq.push([INPUT_RIGHT, INPUT_LEFT]);
    // Teleport / area
    seq.push([INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK, INPUT_DEFEND | INPUT_UP | INPUT_ATTACK]);
    for (let i = 0; i < 60; i += 1) seq.push([0, 0]);

    let s1 = createMatch({
      fighters: [
        { fighter: ember, level: 15 },
        { fighter: volt, level: 15 },
      ],
      seed: 777,
    });
    let s1Replay = createMatch({
      fighters: [
        { fighter: ember, level: 15 },
        { fighter: volt, level: 15 },
      ],
      seed: 777,
    });
    let s2 = createMatch({
      fighters: [
        { fighter: volt, level: 15 },
        { fighter: ember, level: 15 },
      ],
      seed: 777,
    });

    let sawProj = false;
    let sawTrap = false;

    for (const [inA, inB] of seq) {
      s1 = step(s1, [inA, inB]);
      s1Replay = step(s1Replay, [inA, inB]);
      s2 = step(s2, [mirrorInput(inB), mirrorInput(inA)]);

      if (s1.projectiles.length > 0) sawProj = true;
      if (s1.traps.length > 0) sawTrap = true;

      for (const [i, j] of [
        [0, 1],
        [1, 0],
      ] as const) {
        const f1 = s1.fighters[i];
        const f2 = s2.fighters[j];
        expect(f2.x).toBe(STAGE_MAX_X - f1.x);
        expect(f2.vx).toBe(f1.vx === 0 ? 0 : -f1.vx);
        expect(f2.facing).toBe(-f1.facing);
        expect(f2.hp).toBe(f1.hp);
        expect(f2.action).toBe(f1.action);
        expect(f2.actionTick).toBe(f1.actionTick);
        expect(f2.cooldowns).toEqual(f1.cooldowns);
      }

      // Projectiles & traps mirror cleanly per owner
      expect(s2.projectiles.length).toBe(s1.projectiles.length);
      for (const p1 of s1.projectiles) {
        const matchP2 = s2.projectiles.find(
          (p2) =>
            p2.owner === (p1.owner === 0 ? 1 : 0) &&
            p2.x === STAGE_MAX_X - p1.x &&
            p2.vx === -p1.vx &&
            p2.life === p1.life,
        );
        expect(matchP2).toBeDefined();
      }
      expect(s2.traps.length).toBe(s1.traps.length);
      for (const t1 of s1.traps) {
        const matchT2 = s2.traps.find(
          (t2) =>
            t2.owner === (t1.owner === 0 ? 1 : 0) &&
            t2.x === STAGE_MAX_X - t1.x &&
            t2.armRemaining === t1.armRemaining &&
            t2.life === t1.life,
        );
        expect(matchT2).toBeDefined();
      }
    }

    expect(sawProj).toBe(true);
    expect(sawTrap).toBe(true);
    expect(hashState(s1)).toBe(hashState(s1Replay));
  });

  it('verifies CPU uses specials during matches', () => {
    let state: MatchState = createMatch({
      fighters: [
        { fighter: makeFighter(0, [0, 1, 2]), level: 15 },
        { fighter: makeFighter(2, [0, 1, 4]), level: 15 },
      ],
      seed: 1234,
    });
    let specialCount = 0;
    for (let i = 0; i < 600 && state.winner === null; i += 1) {
      const inA = cpuInput(state, 0);
      const inB = cpuInput(state, 1);
      state = step(state, [inA, inB]);
      if (state.fighters[0].action === 'special' && state.fighters[0].actionTick === 0) {
        specialCount += 1;
      }
      if (state.fighters[1].action === 'special' && state.fighters[1].actionTick === 0) {
        specialCount += 1;
      }
    }
    expect(specialCount).toBeGreaterThan(0);
  });
});
