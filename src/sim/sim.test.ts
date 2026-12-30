import { describe, expect, it } from 'vitest';
import type { Fighter } from '../gen/types.ts';
import {
  ACTIONS,
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
  MAX_TICKS,
  STAGE_MAX_X,
  calcBlockedDamage,
  calcDamage,
  cpuInput,
  createMatch,
  hashState,
  mirrorInput,
  parseSpecialCommand,
  step,
} from './index.ts';
import type { Input, MatchState } from './index.ts';

const FIGHTER_A: Fighter = {
  ruleVersion: 'v1',
  characterId: 0,
  paletteId: 0,
  moves: [0, 1, 2],
  base: { hp: 1000, atk: 100, def: 100 },
  growthId: 0,
};

const FIGHTER_B: Fighter = {
  ruleVersion: 'v1',
  characterId: 1,
  paletteId: 3,
  moves: [0, 2, 5],
  base: { hp: 900, atk: 110, def: 95 },
  growthId: 1,
};

function runSequence(
  initial: MatchState,
  sequence: ReadonlyArray<readonly [Input, Input]>,
): MatchState {
  let state = initial;
  for (const inputs of sequence) {
    state = step(state, inputs);
  }
  return state;
}

function buildDemoSequence(): Array<[Input, Input]> {
  const seq: Array<[Input, Input]> = [];
  // Walk toward each other for 40 ticks (25000 + 12000 = 37000 vs 55000 - 12000 = 43000, dist = 6000 <= 7000)
  for (let i = 0; i < 40; i += 1) {
    seq.push([INPUT_RIGHT, INPUT_LEFT]);
  }
  // A does jab1 -> jab2 -> jab3 combo while B is idle then defends late
  seq.push([INPUT_ATTACK, 0]); // jab1 start (tick 0)
  for (let i = 0; i < 7; i += 1) seq.push([0, 0]); // reach recovery (tick 7)
  seq.push([INPUT_ATTACK, 0]); // cancel into jab2
  for (let i = 0; i < 7; i += 1) seq.push([0, 0]); // reach recovery
  seq.push([INPUT_ATTACK, 0]); // cancel into jab3 (knockdown)
  for (let i = 0; i < 100; i += 1) seq.push([0, 0]); // watch fall -> down -> getup
  // B double-taps left to run and runAttack while A defends
  seq.push([INPUT_DEFEND, INPUT_LEFT]);
  seq.push([INPUT_DEFEND, 0]);
  seq.push([INPUT_DEFEND, INPUT_LEFT]); // run!
  for (let i = 0; i < 8; i += 1) seq.push([INPUT_DEFEND, 0]);
  seq.push([INPUT_DEFEND, INPUT_ATTACK]); // runAttack into A's guard
  for (let i = 0; i < 35; i += 1) seq.push([INPUT_DEFEND, 0]);
  return seq;
}

describe('replay determinism and golden hash', () => {
  it('produces identical final state hash on replay and matches golden hash', () => {
    const seq = buildDemoSequence();
    const m1 = runSequence(
      createMatch({
        fighters: [
          { fighter: FIGHTER_A, level: 1 },
          { fighter: FIGHTER_B, level: 1 },
        ],
        seed: 42,
      }),
      seq,
    );
    const m2 = runSequence(
      createMatch({
        fighters: [
          { fighter: FIGHTER_A, level: 1 },
          { fighter: FIGHTER_B, level: 1 },
        ],
        seed: 42,
      }),
      seq,
    );

    const h1 = hashState(m1);
    const h2 = hashState(m2);
    expect(h1).toBe(h2);
    expect(h1).toBe('e234543bd92fa2af31ce7c556c246a2c');

    // Verify JSON serializability
    expect(JSON.parse(JSON.stringify(m1))).toEqual(m1);

    // Independent HP verification on the sequence:
    // A(atk=100, def=100) hits B(atk=110, def=95) with jab1(40), jab2(40), jab3(70):
    // jab1 = floor(40*100/95) = 42, jab2 = 42, jab3 = floor(70*100/95) = 73 -> total 157
    expect(m1.fighters[1].hp).toBe(900 - 42 - 42 - 73);
    // B hits guarding A with runAttack(90): raw = floor(90*110/100) = 99, blocked = floor(99/5) = 19
    expect(m1.fighters[0].hp).toBe(1000 - 19);
  });
});

describe('mirror symmetry (A/B swap with mirrored inputs)', () => {
  it('produces exact horizontally mirrored state at every tick', () => {
    const seq = buildDemoSequence();
    let s1 = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 10 },
        { fighter: FIGHTER_B, level: 12 },
      ],
      seed: 123,
    });
    let s2 = createMatch({
      fighters: [
        { fighter: FIGHTER_B, level: 12 },
        { fighter: FIGHTER_A, level: 10 },
      ],
      seed: 123,
    });

    for (const [inA, inB] of seq) {
      s1 = step(s1, [inA, inB]);
      s2 = step(s2, [mirrorInput(inB), mirrorInput(inA)]);

      expect(s2.tick).toBe(s1.tick);
      expect(s2.rng).toBe(s1.rng);

      // s1.fighters[0] mirrors s2.fighters[1], and s1.fighters[1] mirrors s2.fighters[0]
      for (const [i, j] of [
        [0, 1],
        [1, 0],
      ] as const) {
        const f1 = s1.fighters[i];
        const f2 = s2.fighters[j];
        expect(f2.x).toBe(STAGE_MAX_X - f1.x);
        expect(f2.vx).toBe(f1.vx === 0 ? 0 : -f1.vx);
        expect(f2.facing).toBe(-f1.facing);
        expect(f2.y).toBe(f1.y);
        expect(f2.vy).toBe(f1.vy);
        expect(f2.z).toBe(f1.z);
        expect(f2.vz).toBe(f1.vz);
        expect(f2.hp).toBe(f1.hp);
        expect(f2.action).toBe(f1.action);
        expect(f2.actionTick).toBe(f1.actionTick);
        expect(f2.hasHit).toBe(f1.hasHit);
      }

      const expectedWinner =
        s1.winner === 0 ? 1 : s1.winner === 1 ? 0 : s1.winner;
      expect(s2.winner).toBe(expectedWinner);
    }
  });

  it('resolves simultaneous same-tick hits and simultaneous KO symmetrically (draw)', () => {
    let state = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 1 },
        { fighter: FIGHTER_A, level: 1 },
      ],
      seed: 7,
    });

    // Bring within 6000 units
    for (let i = 0; i < 40; i += 1) {
      state = step(state, [INPUT_RIGHT, INPUT_LEFT]);
    }
    // Simultaneous jab1
    state = step(state, [INPUT_ATTACK, INPUT_ATTACK]);
    for (let i = 0; i < 4; i += 1) {
      state = step(state, [0, 0]);
    }
    // Both hit on tick 4 of jab1 -> both take floor(40*100/100) = 40 and enter hurt
    expect(state.fighters[0].hp).toBe(960);
    expect(state.fighters[1].hp).toBe(960);
    expect(state.fighters[0].action).toBe('hurt');
    expect(state.fighters[1].action).toBe('hurt');

    // Verify ENTIRE mirrored state matches after same-tick mutual hit (including hasHit & comboHits)
    const [fA, fB] = state.fighters;
    expect(fA.hasHit).toBe(false);
    expect(fB.hasHit).toBe(false);
    expect(fB).toEqual({
      ...fA,
      x: STAGE_MAX_X - fA.x,
      vx: fA.vx === 0 ? 0 : -fA.vx,
      pushbackVel: fA.pushbackVel === 0 ? 0 : -fA.pushbackVel,
      facing: -fA.facing,
      prevInput: mirrorInput(fA.prevInput),
      lastTapDir: fA.lastTapDir === 0 ? 0 : -fA.lastTapDir,
    });

    // Now test simultaneous KO
    let koState: MatchState = {
      ...state,
      fighters: [
        { ...state.fighters[0], hp: 10, action: 'idle', actionTick: 0, hurtDuration: 0 },
        { ...state.fighters[1], hp: 10, action: 'idle', actionTick: 0, hurtDuration: 0 },
      ],
    };
    koState = step(koState, [INPUT_ATTACK, INPUT_ATTACK]);
    for (let i = 0; i < 4; i += 1) {
      koState = step(koState, [0, 0]);
    }
    expect(koState.fighters[0].hp).toBe(0);
    expect(koState.fighters[1].hp).toBe(0);
    expect(koState.winner).toBe('draw');
    expect(koState.endReason).toBe('ko');
  });
});

describe('damage, defense, knockdown, airAttack, and timeout rules', () => {
  it('computes integer damage and blocked damage per SPEC formulas with minimum 1', () => {
    expect(calcDamage(40, 100, 100)).toBe(40);
    expect(calcDamage(70, 105, 95)).toBe(77); // floor(7350/95) = 77
    expect(calcDamage(1, 10, 500)).toBe(1); // minimum 1
    expect(calcBlockedDamage(99)).toBe(19); // floor(99/5) = 19
    expect(calcBlockedDamage(4)).toBe(1); // minimum 1
  });

  it('guards only from front after 3-tick startup and prevents knockdown', () => {
    let state = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 1 },
        { fighter: FIGHTER_A, level: 1 },
      ],
      seed: 1,
    });
    // Position A at 35000 facing right, B at 40000 facing left (front-to-front, dist 5000)
    state = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 35000, facing: 1 },
        { ...state.fighters[1], x: 40000, facing: -1 },
      ],
    };

    // Case 1: B presses defend too late (only 1 tick before A's jab1 active tick) -> NOT guarded
    let lateGuard = step(state, [INPUT_ATTACK, 0]); // jab1 tick 0
    lateGuard = step(lateGuard, [0, 0]); // tick 1
    lateGuard = step(lateGuard, [0, 0]); // tick 2
    lateGuard = step(lateGuard, [0, INPUT_DEFEND]); // tick 3, defend tick 0
    lateGuard = step(lateGuard, [0, INPUT_DEFEND]); // tick 4 (active!), defend tick 1 < 3
    expect(lateGuard.fighters[1].hp).toBe(960); // full 40 damage
    expect(lateGuard.fighters[1].action).toBe('hurt');

    // Case 2: B holds defend from start -> after 3 ticks, guard active -> 1/5 damage, no hurt
    let frontGuard = step(state, [INPUT_ATTACK, INPUT_DEFEND]); // jab1 tick 0, defend tick 0
    for (let i = 0; i < 4; i += 1) {
      frontGuard = step(frontGuard, [0, INPUT_DEFEND]); // at tick 4, defend tick 4 >= 3
    }
    expect(frontGuard.fighters[1].hp).toBe(1000 - 8); // floor(40/5) = 8
    expect(frontGuard.fighters[1].action).toBe('defend');

    // Case 3: B faces AWAY (facing right while A is to the left) -> guard does NOT block back attacks
    let backGuard: MatchState = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 35000, facing: 1 },
        { ...state.fighters[1], x: 40000, facing: 1 },
      ],
    };
    backGuard = step(backGuard, [INPUT_ATTACK, INPUT_DEFEND]);
    for (let i = 0; i < 4; i += 1) {
      backGuard = step(backGuard, [0, INPUT_DEFEND]);
    }
    expect(backGuard.fighters[1].hp).toBe(960); // full 40 damage
    expect(backGuard.fighters[1].action).toBe('hurt');
  });

  it('transitions knockdown through fall -> down (45) -> getup (20) -> idle with invincibility', () => {
    let state = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 1 },
        { fighter: FIGHTER_A, level: 1 },
      ],
      seed: 1,
    });
    // Start A in jab3 active range against B
    state = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 35000, facing: 1, action: 'jab3', actionTick: 7, hasHit: false },
        { ...state.fighters[1], x: 40000, facing: -1 },
      ],
    };

    // Next tick: jab3 tick 8 (active) hits B for 70 and knocks down into fall
    state = step(state, [0, 0]);
    expect(state.fighters[1].hp).toBe(930);
    expect(state.fighters[1].action).toBe('fall');

    // Step until B lands into down
    let fallTicks = 0;
    while (state.fighters[1].action === 'fall' && fallTicks < 100) {
      state = step(state, [0, 0]);
      fallTicks += 1;
    }
    expect(state.fighters[1].action).toBe('down');
    expect(ACTIONS.down.invincible).toBe(true);

    // Try hitting B while down — must deal 0 damage
    const hpWhileDown = state.fighters[1].hp;
    let downTicks = 1; // already on tick 0 of down
    state = step(state, [INPUT_ATTACK, 0]);
    downTicks += 1;
    while (state.fighters[1].action === 'down' && downTicks < 100) {
      state = step(state, [0, 0]);
      downTicks += 1;
    }
    expect(downTicks - 1).toBe(45);
    expect(state.fighters[1].hp).toBe(hpWhileDown);
    expect(state.fighters[1].action).toBe('getup');

    let getupTicks = 1;
    while (state.fighters[1].action === 'getup' && getupTicks < 100) {
      state = step(state, [0, 0]);
      getupTicks += 1;
    }
    expect(getupTicks - 1).toBe(20);
    expect(state.fighters[1].action).toBe('idle');
  });

  it('allows airAttack once per jump with 8000 hitbox range and 8-tick landing recovery', () => {
    let state = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 1 },
        { fighter: FIGHTER_A, level: 1 },
      ],
      seed: 1,
    });
    // Place 7800 units apart (> 7000 ground jab, <= 8000 airAttack)
    state = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 35000, facing: 1 },
        { ...state.fighters[1], x: 42800, facing: -1 },
      ],
    };

    state = step(state, [INPUT_JUMP, 0]);
    expect(state.fighters[0].action).toBe('jump');
    state = step(state, [INPUT_ATTACK, 0]);
    expect(state.fighters[0].action).toBe('airAttack');
    expect(state.fighters[0].usedAirAttack).toBe(true);

    // Step until landing
    let landed = false;
    for (let i = 0; i < 60; i += 1) {
      state = step(state, [0, 0]);
      if (state.fighters[0].action === 'airLand') {
        landed = true;
        break;
      }
    }
    expect(landed).toBe(true);
    expect(state.fighters[1].hp).toBe(930); // airAttack power 70 hit at 7800 range
  });

  it('resolves timeout at tick 5400 by HP/maxHp ratio (integer cross-multiplication) and draw on tie', () => {
    const base = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 1 }, // maxHp 1000
        { fighter: FIGHTER_B, level: 1 }, // maxHp 900
      ],
      seed: 1,
    });

    // A has 500/1000 (50%), B has 451/900 (>50%) -> B wins even though raw HP 451 < 500!
    const almostDone: MatchState = {
      ...base,
      tick: MAX_TICKS - 1,
      fighters: [
        { ...base.fighters[0], hp: 500 },
        { ...base.fighters[1], hp: 451 },
      ],
    };
    const resB = step(almostDone, [0, 0]);
    expect(resB.tick).toBe(MAX_TICKS);
    expect(resB.winner).toBe(1);
    expect(resB.endReason).toBe('timeout');

    // Equal ratio: A 500/1000 (50%), B 450/900 (50%) -> draw
    const tieState: MatchState = {
      ...base,
      tick: MAX_TICKS - 1,
      fighters: [
        { ...base.fighters[0], hp: 500 },
        { ...base.fighters[1], hp: 450 },
      ],
    };
    const resTie = step(tieState, [0, 0]);
    expect(resTie.winner).toBe('draw');
    expect(resTie.endReason).toBe('timeout');
  });

  it('prevents infinite jab1 loop by forcing knockdown on 3rd consecutive hit while in hurt', () => {
    let state = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 1 },
        { fighter: FIGHTER_A, level: 1 },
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

    // Attacker spams ONLY jab1 (waits until idle, then presses attack — never cancels into jab2)
    let consecutiveHitsBeforeKnockdown = 0;
    let knockedDown = false;
    let prevHp = state.fighters[1].hp;

    for (let t = 0; t < 120; t += 1) {
      const aInput: Input =
        state.fighters[0].action === 'idle' && (state.fighters[0].prevInput & INPUT_ATTACK) === 0
          ? INPUT_ATTACK
          : 0;
      state = step(state, [aInput, 0]);

      // Ensure attacker never used jab2/jab3
      expect(state.fighters[0].action).not.toBe('jab2');
      expect(state.fighters[0].action).not.toBe('jab3');

      if (state.fighters[1].hp < prevHp) {
        consecutiveHitsBeforeKnockdown += 1;
        prevHp = state.fighters[1].hp;
        if (state.fighters[1].action === 'fall') {
          knockedDown = true;
          break;
        }
      }
    }

    expect(knockedDown).toBe(true);
    expect(consecutiveHitsBeforeKnockdown).toBe(3);
    expect(state.fighters[1].comboHits).toBe(0);
  });

  it('continues settling airborne fighters after winner is decided, then freezes state once all land', () => {
    const base = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 1 },
        { fighter: FIGHTER_A, level: 1 },
      ],
      seed: 1,
    });

    // Place A airborne in jump, B airborne with low HP about to be KO'd by timeout or hit
    // Case 1: B is KO'd in mid-air while A is also airborne
    let state: MatchState = {
      ...base,
      fighters: [
        {
          ...base.fighters[0],
          x: 35000,
          y: 2000,
          vy: 200,
          facing: 1,
          action: 'airAttack',
          actionTick: 4,
          hasHit: false,
        },
        {
          ...base.fighters[1],
          x: 40000,
          y: 3000,
          vy: 100,
          hp: 10,
          facing: -1,
          action: 'jump',
          actionTick: 5,
        },
      ],
    };

    // Hit connects in mid-air -> B is KO'd with y > 0, winner = 0
    state = step(state, [0, 0]);
    expect(state.winner).toBe(0);
    expect(state.endReason).toBe('ko');
    expect(state.fighters[1].hp).toBe(0);
    expect(state.fighters[1].action).toBe('ko');
    expect(state.fighters[0].y).toBeGreaterThan(0);
    expect(state.fighters[1].y).toBeGreaterThan(0);

    const winnerBefore = state.winner;
    const hpABefore = state.fighters[0].hp;

    // Step until both land
    let safety = 0;
    while ((state.fighters[0].y > 0 || state.fighters[1].y > 0) && safety < 120) {
      state = step(state, [INPUT_ATTACK, INPUT_ATTACK]);
      // Winner and HP must not change after match end
      expect(state.winner).toBe(winnerBefore);
      expect(state.fighters[0].hp).toBe(hpABefore);
      expect(state.fighters[1].hp).toBe(0);
      safety += 1;
    }

    expect(state.fighters[0].y).toBe(0);
    expect(state.fighters[1].y).toBe(0);
    expect(state.fighters[0].action).toBe('idle');
    expect(state.fighters[1].action).toBe('ko');

    // Once both have landed, step() must return the exact same state object
    const frozen = step(state, [INPUT_RIGHT | INPUT_ATTACK, INPUT_LEFT | INPUT_JUMP]);
    expect(frozen).toBe(state);
  });

  it('slides defender back 900 on hit, 500 on guard (clamped at wall), and lands full 3-hit jab combo from distance 6000', () => {
    const base = createMatch({
      fighters: [
        { fighter: FIGHTER_A, level: 1 },
        { fighter: FIGHTER_A, level: 1 },
      ],
      seed: 1,
    });

    // 1) Unblocked jab1 pushback: 900 units over 6 ticks (not teleported on hit tick)
    let sHit: MatchState = {
      ...base,
      fighters: [
        { ...base.fighters[0], x: 35000, facing: 1 },
        { ...base.fighters[1], x: 40000, facing: -1 },
      ],
    };
    sHit = step(sHit, [INPUT_ATTACK, 0]);
    for (let i = 0; i < 4; i += 1) sHit = step(sHit, [0, 0]); // tick 4 active hit
    expect(sHit.fighters[1].hp).toBe(960);
    expect(sHit.fighters[1].x).toBe(40000); // did NOT teleport instantaneously on hit tick
    for (let i = 0; i < 6; i += 1) sHit = step(sHit, [0, 0]);
    expect(sHit.fighters[1].x).toBe(40900); // slid back 900 units total

    // 2) Guarded jab1 pushback: 500 units over 5 ticks, clamped at stage wall
    let sGuard: MatchState = {
      ...base,
      fighters: [
        { ...base.fighters[0], x: 75000, facing: 1 },
        { ...base.fighters[1], x: 79800, facing: -1 },
      ],
    };
    sGuard = step(sGuard, [INPUT_ATTACK, INPUT_DEFEND]);
    for (let i = 0; i < 4; i += 1) sGuard = step(sGuard, [0, INPUT_DEFEND]);
    expect(sGuard.fighters[1].action).toBe('defend');
    for (let i = 0; i < 5; i += 1) sGuard = step(sGuard, [0, INPUT_DEFEND]);
    expect(sGuard.fighters[1].x).toBe(STAGE_MAX_X); // clamped cleanly at 80000

    // Guard pushback in open space = exact 500
    let sGuardOpen: MatchState = {
      ...base,
      fighters: [
        { ...base.fighters[0], x: 35000, facing: 1 },
        { ...base.fighters[1], x: 40000, facing: -1 },
      ],
    };
    sGuardOpen = step(sGuardOpen, [INPUT_ATTACK, INPUT_DEFEND]);
    for (let i = 0; i < 4; i += 1) sGuardOpen = step(sGuardOpen, [0, INPUT_DEFEND]);
    for (let i = 0; i < 5; i += 1) sGuardOpen = step(sGuardOpen, [0, INPUT_DEFEND]);
    expect(sGuardOpen.fighters[1].x).toBe(40500);

    // 3) Full jab1 -> jab2 -> jab3 combo starting at distance 6000 must connect ALL 3 hits
    let sCombo: MatchState = {
      ...base,
      fighters: [
        { ...base.fighters[0], x: 35000, facing: 1 },
        { ...base.fighters[1], x: 41000, facing: -1 },
      ],
    };
    sCombo = step(sCombo, [INPUT_ATTACK, 0]); // jab1
    for (let i = 0; i < 7; i += 1) sCombo = step(sCombo, [0, 0]);
    sCombo = step(sCombo, [INPUT_ATTACK, 0]); // jab2 (steps forward 900)
    for (let i = 0; i < 7; i += 1) sCombo = step(sCombo, [0, 0]);
    sCombo = step(sCombo, [INPUT_ATTACK, 0]); // jab3 (steps forward 900)
    for (let i = 0; i < 12; i += 1) sCombo = step(sCombo, [0, 0]);

    // jab1(40) + jab2(40) + jab3(70) = 150 total damage & knocked down
    expect(sCombo.fighters[1].hp).toBe(1000 - 40 - 40 - 70);
    expect(sCombo.fighters[1].action).toBe('fall');
  });

  it('parses defend+direction+attack special command hook for M2', () => {
    expect(parseSpecialCommand(INPUT_DEFEND | INPUT_RIGHT | INPUT_ATTACK, INPUT_DEFEND | INPUT_RIGHT, 1)).toBe('forward');
    expect(parseSpecialCommand(INPUT_DEFEND | INPUT_LEFT | INPUT_ATTACK, INPUT_DEFEND | INPUT_LEFT, -1)).toBe('forward');
    expect(parseSpecialCommand(INPUT_DEFEND | INPUT_UP | INPUT_ATTACK, INPUT_DEFEND | INPUT_UP, 1)).toBe('up');
    expect(parseSpecialCommand(INPUT_DEFEND | INPUT_DOWN | INPUT_ATTACK, INPUT_DEFEND | INPUT_DOWN, 1)).toBe('down');
    expect(parseSpecialCommand(INPUT_ATTACK, 0, 1)).toBeNull();
  });
});

describe('CPU vs CPU simulation', () => {
  it('completes 100 CPU vs CPU matches within the 5400-tick time limit', () => {
    let koCount = 0;
    for (let seed = 1; seed <= 100; seed += 1) {
      let state = createMatch({
        fighters: [
          { fighter: FIGHTER_A, level: 15 },
          { fighter: FIGHTER_B, level: 15 },
        ],
        seed,
      });

      while (state.winner === null && state.tick < MAX_TICKS) {
        const inA = cpuInput(state, 0);
        const inB = cpuInput(state, 1);
        state = step(state, [inA, inB]);
      }

      expect(state.winner).not.toBeNull();
      expect(state.tick).toBeLessThanOrEqual(MAX_TICKS);
      if (state.endReason === 'ko') {
        koCount += 1;
      }
    }
    // Sanity check: CPU actually fights and produces KOs, not just passive timeouts
    expect(koCount).toBeGreaterThan(50);
  });
});
