import { describe, expect, it } from 'vitest';
import { signatureSlot } from '../gen/generate.ts';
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
  getUsableSpecials,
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
    ALL_36_SPECS.push({ charId, slot, spec: getSpecial(charId, slot, 1) });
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

describe('M2 combat edge-case rules (from COMBAT.md)', () => {
  it('cancels same-tick mutual grab symmetrically (both return to idle, positions unchanged)', () => {
    // Both Tide with slot 5 (漩渦摔, startup 8, range 6500) at equipped index 2 (down)
    const tide = makeFighter(5, [0, 1, 5]);
    let state = createMatch({
      fighters: [
        { fighter: tide, level: 1 },
        { fighter: tide, level: 1 },
      ],
      seed: 1,
    });
    state = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 37500, facing: 1 },
        { ...state.fighters[1], x: 42500, facing: -1 },
      ],
    };

    const cmd = INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK;
    state = step(state, [cmd, cmd]);
    for (let i = 0; i < 8; i += 1) {
      state = step(state, [0, 0]);
    }
    // On tick 8 (startup), both grabs connect simultaneously -> cancel to idle, positions unchanged
    expect(state.fighters[0].action).toBe('idle');
    expect(state.fighters[1].action).toBe('idle');
    expect(state.fighters[0].x).toBe(37500);
    expect(state.fighters[1].x).toBe(42500);
    expect(state.fighters[0].hp).toBe(1000);
    expect(state.fighters[1].hp).toBe(1000);
  });

  it('keeps knockdown when knockdown melee and non-knockdown projectile hit on the same tick', () => {
    const forge = makeFighter(0, [0, 1, 2]);
    let state = createMatch({
      fighters: [
        { fighter: forge, level: 1 },
        { fighter: forge, level: 1 },
      ],
      seed: 1,
    });
    // Set A at tick 11 of 鐵砧拳 (slot 0, startup 12, power 110, down) and a 火星 projectile hitting B on the exact next tick
    state = {
      ...state,
      fighters: [
        {
          ...state.fighters[0],
          x: 35000,
          facing: 1,
          action: 'special',
          specialSlot: 0,
          actionTick: 11,
          specialSegmentHit: -1,
          attackSeq: 2,
        },
        { ...state.fighters[1], x: 40000, facing: -1 },
      ],
      projectiles: [
        {
          owner: 0,
          castId: 1,
          characterId: 0,
          slot: 1,
          x: 39300,
          y: 3000,
          z: 10000,
          vx: 700,
          facing: 1,
          life: 10,
          zHalf: 2500,
          power: 25,
          atk: 100,
          effect: { type: 'hit' },
        },
      ],
    };

    state = step(state, [0, 0]);
    // Both 鐵砧拳 (110) and 火星 (25) deal damage (total 135), and knockdown ('fall') is NOT overwritten to 'hurt'
    expect(state.fighters[1].hp).toBe(1000 - 110 - 25);
    expect(state.fighters[1].action).toBe('fall');
  });

  it('clears all projectiles and traps when match winner is decided', () => {
    const ember = makeFighter(2, [0, 2, 3]);
    let state = createMatch({
      fighters: [
        { fighter: ember, level: 1 },
        { fighter: ember, level: 1 },
      ],
      seed: 1,
    });
    state = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 35000, facing: 1, action: 'jab1', actionTick: 3, hasHit: false },
        { ...state.fighters[1], x: 40000, facing: -1, hp: 10 },
      ],
      projectiles: [
        {
          owner: 0,
          castId: 1,
          characterId: 2,
          slot: 0,
          x: 20000,
          y: 3000,
          z: 10000,
          vx: 600,
          facing: 1,
          life: 50,
          zHalf: 1800,
          power: 70,
          atk: 100,
          effect: { type: 'down' },
        },
      ],
      traps: [
        {
          owner: 1,
          castId: 1,
          characterId: 2,
          slot: 2,
          x: 60000,
          z: 10000,
          facing: -1,
          armRemaining: 0,
          life: 200,
          rx: 3000,
          rz: 2000,
          power: 60,
          atk: 100,
          effect: { type: 'stun', ticks: 40 },
        },
      ],
    };

    state = step(state, [0, 0]);
    expect(state.winner).toBe(0);
    expect(state.projectiles).toEqual([]);
    expect(state.traps).toEqual([]);
  });

  it('only checks teleport hit on the exact appearance tick (t === startup)', () => {
    // Volt slot 2: 跳電瞬移 (startup 10, active 4, distance 20000, range 6000)
    const volt = makeFighter(3, [0, 1, 2]);
    let state = createMatch({
      fighters: [
        { fighter: volt, level: 1 },
        { fighter: volt, level: 1 },
      ],
      seed: 1,
    });
    // Start A at 20000 (will teleport to 40000 on tick 10). Put B at 46200 (just outside range 6000 on tick 10),
    // walking left so B enters range 6000 on tick 11 (which is still inside active=4, but NOT appearance tick!).
    state = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 20000, facing: 1 },
        { ...state.fighters[1], x: 49200, facing: -1 },
      ],
    };

    state = step(state, [INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK, 0]);
    for (let i = 0; i < 10; i += 1) {
      state = step(state, [0, INPUT_LEFT]); // B moves 3000 -> 46200 on tick 10 (dist 6200 > 6000)
    }
    expect(state.fighters[0].x).toBe(40000);
    expect(state.fighters[1].x).toBe(46200);
    expect(state.fighters[1].hp).toBe(1000); // missed on appearance tick

    // Next 3 ticks (still within active window): B walks well inside range 6000, must NOT be hit
    for (let i = 0; i < 3; i += 1) {
      state = step(state, [0, INPUT_LEFT]);
    }
    expect(state.fighters[1].x).toBe(45300); // dist 5300 <= 6000
    expect(state.fighters[1].hp).toBe(1000); // teleport did NOT hit after appearance tick
  });

  it('counts a multi-hit special or projectile burst as 1 combo hit so all segments land on stationary target', () => {
    // 1) Forge slot 5: 百鍊連打 (5 hits, power 22 each -> 110 total)
    const forge = makeFighter(0, [0, 1, 5]);
    let s1 = createMatch({
      fighters: [
        { fighter: forge, level: 1 },
        { fighter: forge, level: 1 },
      ],
      seed: 1,
    });
    s1 = {
      ...s1,
      fighters: [
        { ...s1.fighters[0], x: 35000, facing: 1 },
        { ...s1.fighters[1], x: 40000, facing: -1 },
      ],
    };
    s1 = step(s1, [INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK, 0]);
    for (let i = 0; i < 65; i += 1) s1 = step(s1, [0, 0]);
    expect(s1.fighters[1].hp).toBe(1000 - 22 * 5);

    // 2) Chime slot 5: 限時連踢 (6 hits, power 18 each -> 108 total)
    const chime = makeFighter(1, [0, 1, 5]);
    let s2 = createMatch({
      fighters: [
        { fighter: chime, level: 1 },
        { fighter: chime, level: 1 },
      ],
      seed: 1,
    });
    s2 = {
      ...s2,
      fighters: [
        { ...s2.fighters[0], x: 35000, facing: 1 },
        { ...s2.fighters[1], x: 40000, facing: -1 },
      ],
    };
    s2 = step(s2, [INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK, 0]);
    for (let i = 0; i < 70; i += 1) s2 = step(s2, [0, 0]);
    expect(s2.fighters[1].hp).toBe(1000 - 18 * 6);

    // 3) Ember slot 1: 竹籤連射 (4 projectiles, power 22 each -> 88 total)
    const ember = makeFighter(2, [0, 1, 2]);
    let s3 = createMatch({
      fighters: [
        { fighter: ember, level: 1 },
        { fighter: ember, level: 1 },
      ],
      seed: 1,
    });
    s3 = {
      ...s3,
      fighters: [
        { ...s3.fighters[0], x: 30000, facing: 1 },
        { ...s3.fighters[1], x: 42000, facing: -1 },
      ],
    };
    s3 = step(s3, [INPUT_DEFEND | INPUT_UP | INPUT_ATTACK, 0]);
    for (let i = 0; i < 80; i += 1) s3 = step(s3, [0, 0]);
    expect(s3.fighters[1].hp).toBe(1000 - 22 * 4);
  });

  it('stops multi-hit lunge in front of opponent so 二段跳踢 hits both segments at close range', () => {
    // Chime slot 4: 二段跳踢 (lunge, startup 8, active 24, hits 2, power 40, speed 600, hopVy 700)
    const chime = makeFighter(1, [0, 1, 4]);
    let state = createMatch({
      fighters: [
        { fighter: chime, level: 1 },
        { fighter: chime, level: 1 },
      ],
      seed: 1,
    });
    state = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 35000, facing: 1 },
        { ...state.fighters[1], x: 40000, facing: -1 },
      ],
    };

    state = step(state, [INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK, 0]);
    for (let i = 0; i < 50; i += 1) {
      state = step(state, [0, 0]);
      // Never passes through opponent (stays >= 3000 in front of opponent's live position)
      expect(state.fighters[0].x).toBeLessThanOrEqual(state.fighters[1].x - 3000);
    }
    expect(state.fighters[1].hp).toBe(1000 - 40 * 2);
  });

  it('enforces singleSpecial mode: defend+attack (with or without any direction) always fires signatureSlot only', () => {
    // base { hp: 1000, atk: 100, def: 100 } -> sum 1200 % 3 === 0 -> moves[0]
    // Change hp to 1001 -> sum 1201 % 3 === 1 -> moves[1] = slot 3
    const fA: Fighter = {
      ...makeFighter(0, [0, 3, 5]),
      base: { hp: 1001, atk: 100, def: 100 },
    };
    expect(signatureSlot(fA, 1)).toBe(3);

    const base = createMatch({
      fighters: [
        { fighter: fA, level: 1 },
        { fighter: makeFighter(1, [0, 1, 2]), level: 1 },
      ],
      seed: 42,
      singleSpecial: true,
    });
    // signatureRule omitted must be bit-for-bit identical to signatureRule: 1
    const baseRule1 = createMatch({
      fighters: [
        { fighter: fA, level: 1 },
        { fighter: makeFighter(1, [0, 1, 2]), level: 1 },
      ],
      seed: 42,
      singleSpecial: true,
      signatureRule: 1,
    });
    expect(base).toEqual(baseRule1);
    expect(base.singleSpecial).toBe(true);
    expect(getUsableSpecials(base.fighters[0], true)).toHaveLength(1);
    expect(getUsableSpecials(base.fighters[0], true)[0]!.slot).toBe(3);

    // Rule 2 picks signatureSlot(f, 2) cleanly
    const rule2Match = createMatch({
      fighters: [
        { fighter: fA, level: 1 },
        { fighter: makeFighter(1, [0, 1, 2]), level: 1 },
      ],
      seed: 42,
      singleSpecial: true,
      signatureRule: 2,
    });
    expect(getUsableSpecials(rule2Match.fighters[0], true)[0]!.slot).toBe(signatureSlot(fA, 2));

    // Trigger with defend+attack (no dir), defend+right+attack, defend+up+attack, defend+down+attack -> all fire slot 3!
    const inputsToTest: Input[] = [
      INPUT_DEFEND | INPUT_ATTACK,
      INPUT_DEFEND | INPUT_RIGHT | INPUT_ATTACK,
      INPUT_DEFEND | INPUT_UP | INPUT_ATTACK,
      INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK,
    ];
    for (const cmd of inputsToTest) {
      const next = step(base, [cmd, 0]);
      expect(next.fighters[0].action).toBe('special');
      expect(next.fighters[0].specialSlot).toBe(3);
    }

    // AI in singleSpecial mode only ever triggers signatureSlot
    let aiState = base;
    const seenSpecialSlots = new Set<number>();
    for (let t = 0; t < 1800 && aiState.winner === null; t += 1) {
      const inA = cpuInput(aiState, 0, 9);
      const inB = cpuInput(aiState, 1, 9);
      aiState = step(aiState, [inA, inB]);
      if (aiState.fighters[0].action === 'special' && aiState.fighters[0].specialSlot !== null) {
        seenSpecialSlots.add(aiState.fighters[0].specialSlot);
      }
    }
    for (const slot of seenSpecialSlots) {
      expect(slot).toBe(3);
    }
  });

  it('keeps rev 1 stats for rules 1 & 2 (no specialRev on state) and applies balance rev 2 buffs for rule 3 (preserved across ticks)', () => {
    const findRuleFighter = (cid: CharacterId, slot: MoveSlot, rule: 1 | 2 | 3): Fighter => {
      const pool: MoveSlot[] = [0, 1, 2, 3, 4, 5];
      const others = pool.filter((s) => s !== slot);
      for (let a = 0; a < others.length; a += 1) {
        for (let b = a + 1; b < others.length; b += 1) {
          const moves = [slot, others[a]!, others[b]!].sort((x, y) => x - y) as [MoveSlot, MoveSlot, MoveSlot];
          for (let hp = 1000; hp <= 1020; hp += 1) {
            for (let pal = 0; pal < 12; pal += 1) {
              const cand: Fighter = {
                ruleVersion: 'v1',
                characterId: cid,
                paletteId: pal as Fighter['paletteId'],
                moves,
                base: { hp, atk: 100, def: 100 },
                growthId: 0,
              };
              if (signatureSlot(cand, rule) === slot) return cand;
            }
          }
        }
      }
      throw new Error(`No fighter for ${cid}/${slot} rule ${rule}`);
    };

    const dummy = makeFighter(0, [0, 1, 2]);
    const specialTrigger = INPUT_DEFEND | INPUT_ATTACK;

    // 1) Three buffed area moves: 2/5 箭雨, 3/5 天雷落, 4/2 破土根
    // At close distance dx = 6000: rev 1 (rules 1 & 2) MISSES; rev 2 (rule 3) HITS at the new faster startup!
    const areaCases: Array<{
      cid: CharacterId;
      slot: MoveSlot;
      oldStartup: number;
      newStartup: number;
      cooldownSec: number;
    }> = [
      { cid: 2, slot: 5, oldStartup: 30, newStartup: 22, cooldownSec: 8 },
      { cid: 3, slot: 5, oldStartup: 36, newStartup: 24, cooldownSec: 8 },
      { cid: 4, slot: 2, oldStartup: 28, newStartup: 20, cooldownSec: 6 },
    ];

    for (const tc of areaCases) {
      // Rules 1 & 2 -> no specialRev, legacy startup, misses at dx=6000
      for (const rule of [1, 2] as const) {
        const fA = findRuleFighter(tc.cid, tc.slot, rule);
        let st = createMatch({
          fighters: [
            { fighter: fA, level: 1 },
            { fighter: dummy, level: 1 },
          ],
          seed: 77,
          singleSpecial: true,
          signatureRule: rule,
        });
        expect('specialRev' in st.fighters[0]).toBe(false);
        st.fighters[0].x = 30000;
        st.fighters[1].x = 36000; // dx = 6000
        const initHp = st.fighters[1].hp;
        st = step(st, [specialTrigger, 0]);
        expect(st.fighters[0].specialSlot).toBe(tc.slot);
        expect(st.fighters[0].cooldowns[st.fighters[0].signatureIdx!]).toBe(tc.cooldownSec * 60);
        for (let t = 0; t < tc.oldStartup + 10; t += 1) {
          st = step(st, [0, 0]);
        }
        expect(st.fighters[1].hp).toBe(initHp); // rev 1 misses at dx=6000
        expect('specialRev' in st.fighters[0]).toBe(false);
      }

      // Rule 3 -> specialRev === 2 preserved across ticks, hits at dx=6000 right on newStartup
      const fA3 = findRuleFighter(tc.cid, tc.slot, 3);
      let st3 = createMatch({
        fighters: [
          { fighter: fA3, level: 1 },
          { fighter: dummy, level: 1 },
        ],
        seed: 77,
        singleSpecial: true,
        signatureRule: 3,
      });
      expect(st3.fighters[0].specialRev).toBe(2);
      st3.fighters[0].x = 30000;
      st3.fighters[1].x = 36000; // dx = 6000
      const initHp3 = st3.fighters[1].hp;
      st3 = step(st3, [specialTrigger, 0]);
      expect(st3.fighters[0].specialSlot).toBe(tc.slot);
      expect(st3.fighters[0].specialRev).toBe(2);
      // Before newStartup -> not hit yet
      for (let t = 1; t < tc.newStartup; t += 1) {
        st3 = step(st3, [0, 0]);
      }
      expect(st3.fighters[1].hp).toBe(initHp3);
      // On newStartup -> connects!
      st3 = step(st3, [0, 0]);
      expect(st3.fighters[1].hp).toBeLessThan(initHp3);
      expect(st3.fighters[0].specialRev).toBe(2);
    }

    // 2) 4/4 橡杖斬: rev 1 (startup 12, power 95, speed 700, cd 5s=300) vs rev 2 (startup 8, power 115, speed 800, cd 4s=240)
    const fMossR2 = findRuleFighter(4, 4, 2);
    let stOld = createMatch({
      fighters: [
        { fighter: fMossR2, level: 1 },
        { fighter: dummy, level: 1 },
      ],
      seed: 88,
      singleSpecial: true,
      signatureRule: 2,
    });
    expect('specialRev' in stOld.fighters[0]).toBe(false);
    stOld.fighters[0].x = 30000;
    stOld.fighters[1].x = 35000;
    const oldHp0 = stOld.fighters[1].hp;
    stOld = step(stOld, [specialTrigger, 0]);
    expect(stOld.fighters[0].cooldowns[stOld.fighters[0].signatureIdx!]).toBe(5 * 60);
    for (let t = 1; t < 12; t += 1) stOld = step(stOld, [0, 0]);
    expect(stOld.fighters[1].hp).toBe(oldHp0); // rev 1 hasn't hit before tick 12
    for (let t = 0; t < 10; t += 1) stOld = step(stOld, [0, 0]);
    expect(oldHp0 - stOld.fighters[1].hp).toBe(95); // power 95 * 100 / 100

    const fMossR3 = findRuleFighter(4, 4, 3);
    let stNew = createMatch({
      fighters: [
        { fighter: fMossR3, level: 1 },
        { fighter: dummy, level: 1 },
      ],
      seed: 88,
      singleSpecial: true,
      signatureRule: 3,
    });
    expect(stNew.fighters[0].specialRev).toBe(2);
    stNew.fighters[0].x = 30000;
    stNew.fighters[1].x = 35000;
    const newHp0 = stNew.fighters[1].hp;
    stNew = step(stNew, [specialTrigger, 0]);
    expect(stNew.fighters[0].cooldowns[stNew.fighters[0].signatureIdx!]).toBe(4 * 60);
    for (let t = 1; t < 8; t += 1) stNew = step(stNew, [0, 0]);
    expect(stNew.fighters[1].hp).toBe(newHp0); // rev 2 hasn't hit before tick 8
    for (let t = 0; t < 10; t += 1) stNew = step(stNew, [0, 0]);
    expect(newHp0 - stNew.fighters[1].hp).toBe(115); // power 115 * 100 / 100
    expect(stNew.fighters[0].specialRev).toBe(2);
  });
});
