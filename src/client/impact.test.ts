import { describe, expect, it } from 'vitest';
import { SAMPLE_QR_HASH, generateFighter } from '../gen/generate.ts';
import type { CharacterId, MoveSlot } from '../gen/types.ts';
import {
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_JUMP,
  INPUT_RIGHT,
  SPECIALS,
  STAGE_MAX_X,
  cpuInput,
  createMatch,
  hashState,
  step,
} from '../sim/index.ts';
import type { Input, MatchState } from '../sim/index.ts';
import {
  CombatClock,
  IMPACT_PROFILES,
  KO_RECOVER_MS,
  KO_SKIP_LOCKOUT_MS,
  KO_SLOWMO_MS,
  SHIELDED_BOUNCE_PX,
  computeHitstopMs,
  deriveImpactEvents,
} from './impact.ts';
import { KeyboardInput } from './input.ts';
import {
  KO_BODY_HALF_W,
  clampKoVisualX,
  computeFighterVisualTransform,
  createHitFxState,
  recordHitFx,
  tickHitFx,
} from './render.ts';
import { ApiClientError } from './serverFighterSource.ts';
import { PendingSettlementQueue, runMatchSettlement } from './settlement.ts';
import { TouchInput } from './touch.ts';

const TEST_SECRET = 'impact-test-secret';

function makeBaseMatch(): MatchState {
  const f = generateFighter(SAMPLE_QR_HASH, TEST_SECRET);
  return createMatch({
    fighters: [
      { fighter: f, level: 10 },
      { fighter: f, level: 10 },
    ],
    seed: 42,
  });
}

describe('hit impact classification (single source of truth)', () => {
  it('classifies block, light, medium, heavy, knockdown, and ko levels accurately', () => {
    const base = makeBaseMatch();

    // block
    const blockNext: MatchState = {
      ...base,
      tick: base.tick + 1,
      fighters: [
        { ...base.fighters[0], action: 'jab1' },
        { ...base.fighters[1], hp: base.fighters[1].hp - 8, action: 'defend' },
      ],
    };
    const [evBlock] = deriveImpactEvents(base, blockNext);
    expect(evBlock?.level).toBe('block');
    expect(evBlock?.source).toBe('melee');
    expect(evBlock?.dir).toBe(1);
    expect(evBlock?.hitFromBehind).toBe(false);

    // light (jab1)
    const lightPrev: MatchState = {
      ...base,
      fighters: [{ ...base.fighters[0], action: 'jab1' }, base.fighters[1]],
    };
    const lightNext: MatchState = {
      ...lightPrev,
      tick: lightPrev.tick + 1,
      fighters: [
        lightPrev.fighters[0],
        { ...lightPrev.fighters[1], hp: lightPrev.fighters[1].hp - 30, action: 'hurt' },
      ],
    };
    const [evLight] = deriveImpactEvents(lightPrev, lightNext);
    expect(evLight?.level).toBe('light');
    expect(evLight?.zone).toBe('high');

    // medium (jab2 / airAttack)
    const medPrev: MatchState = {
      ...base,
      fighters: [{ ...base.fighters[0], action: 'jab2' }, base.fighters[1]],
    };
    const medNext: MatchState = {
      ...medPrev,
      tick: medPrev.tick + 1,
      fighters: [
        medPrev.fighters[0],
        { ...medPrev.fighters[1], hp: medPrev.fighters[1].hp - 52, action: 'hurt' },
      ],
    };
    const [evMed] = deriveImpactEvents(medPrev, medNext);
    expect(evMed?.level).toBe('medium');
    expect(evMed?.zone).toBe('low');

    // heavy (high power / dmg >= 85 without knockdown)
    const heavyPrev: MatchState = {
      ...base,
      fighters: [{ ...base.fighters[0], action: 'jab3' }, base.fighters[1]],
    };
    const heavyNext: MatchState = {
      ...heavyPrev,
      tick: heavyPrev.tick + 1,
      fighters: [
        heavyPrev.fighters[0],
        { ...heavyPrev.fighters[1], hp: heavyPrev.fighters[1].hp - 95, action: 'hurt' },
      ],
    };
    const [evHeavy] = deriveImpactEvents(heavyPrev, heavyNext);
    expect(evHeavy?.level).toBe('heavy');
    expect(evHeavy?.zone).toBe('body');

    // knockdown
    const kdNext: MatchState = {
      ...heavyPrev,
      tick: heavyPrev.tick + 1,
      fighters: [
        heavyPrev.fighters[0],
        { ...heavyPrev.fighters[1], hp: heavyPrev.fighters[1].hp - 80, action: 'fall' },
      ],
    };
    const [evKd] = deriveImpactEvents(heavyPrev, kdNext);
    expect(evKd?.level).toBe('knockdown');

    // ko
    const koNext: MatchState = {
      ...heavyPrev,
      tick: heavyPrev.tick + 1,
      fighters: [
        heavyPrev.fighters[0],
        { ...heavyPrev.fighters[1], hp: 0, action: 'ko' },
      ],
      winner: 0,
      endReason: 'ko',
    };
    const [evKo] = deriveImpactEvents(heavyPrev, koNext);
    expect(evKo?.level).toBe('ko');
  });

  it('detects hitFromBehind, projectile, trap, and shielded flags', () => {
    const base = makeBaseMatch();

    // Hit from behind: victim at x=55000 facing RIGHT (+1), attacker at x=25000 pushing RIGHT (+1)
    const behindPrev: MatchState = {
      ...base,
      fighters: [
        { ...base.fighters[0], action: 'jab1', x: 45000, facing: 1 },
        { ...base.fighters[1], x: 52000, facing: 1 },
      ],
    };
    const behindNext: MatchState = {
      ...behindPrev,
      tick: behindPrev.tick + 1,
      fighters: [
        behindPrev.fighters[0],
        { ...behindPrev.fighters[1], hp: behindPrev.fighters[1].hp - 35, action: 'hurt' },
      ],
    };
    const [evBehind] = deriveImpactEvents(behindPrev, behindNext);
    expect(evBehind?.hitFromBehind).toBe(true);
    expect(evBehind?.dir).toBe(1);

    // Projectile hit (60% hitstop, no attacker bounce)
    const projPrev: MatchState = {
      ...base,
      projectiles: [
        {
          owner: 0,
          castId: 10,
          characterId: 2,
          slot: 0,
          x: 53000,
          y: 4000,
          z: base.fighters[1].z,
          vx: 600,
          facing: 1,
          life: 40,
          zHalf: 1800,
          power: 70,
          atk: 120,
          effect: { type: 'down' },
        },
      ],
    };
    const projNext: MatchState = {
      ...projPrev,
      tick: projPrev.tick + 1,
      projectiles: [],
      fighters: [
        projPrev.fighters[0],
        { ...projPrev.fighters[1], hp: projPrev.fighters[1].hp - 60, action: 'fall' },
      ],
    };
    const [evProj] = deriveImpactEvents(projPrev, projNext);
    expect(evProj?.source).toBe('projectile');
    expect(evProj?.level).toBe('knockdown');
    expect(computeHitstopMs([evProj!])).toBe(Math.round(IMPACT_PROFILES.knockdown.hitstopMs * 0.6));

    // Trap hit
    const trapPrev: MatchState = {
      ...base,
      traps: [
        {
          owner: 0,
          castId: 11,
          characterId: 2,
          slot: 2,
          x: base.fighters[1].x,
          z: base.fighters[1].z,
          facing: 1,
          armRemaining: 0,
          life: 100,
          rx: 3000,
          rz: 2000,
          power: 60,
          atk: 120,
          effect: { type: 'stun', ticks: 40 },
        },
      ],
    };
    const trapNext: MatchState = {
      ...trapPrev,
      tick: trapPrev.tick + 1,
      traps: [],
      fighters: [
        trapPrev.fighters[0],
        { ...trapPrev.fighters[1], hp: trapPrev.fighters[1].hp - 50, action: 'hurt' },
      ],
    };
    const [evTrap] = deriveImpactEvents(trapPrev, trapNext);
    expect(evTrap?.source).toBe('trap');
    expect(evTrap?.zone).toBe('low');

    // Shielded hit: no victim recoil, larger attacker bounce, no blood
    const shieldPrev: MatchState = {
      ...base,
      fighters: [
        { ...base.fighters[0], action: 'jab1' },
        { ...base.fighters[1], shieldTicks: 40, shieldReduce: 30 },
      ],
    };
    const shieldNext: MatchState = {
      ...shieldPrev,
      tick: shieldPrev.tick + 1,
      fighters: [
        shieldPrev.fighters[0],
        { ...shieldPrev.fighters[1], hp: shieldPrev.fighters[1].hp - 25, shieldTicks: 39 },
      ],
    };
    const [evShield] = deriveImpactEvents(shieldPrev, shieldNext);
    expect(evShield?.shielded).toBe(true);

    const fx = createHitFxState();
    recordHitFx(fx, shieldPrev, shieldNext, { screenShake: true, haptics: false, bloodFx: true }, [
      evShield!,
    ]);
    expect(fx.recoils[1].active).toBe(false);
    expect(fx.bounces[0].active).toBe(true);
    expect(fx.bounces[0].maxPushPx).toBe(SHIELDED_BOUNCE_PX);
    expect(fx.bloodDrops).toHaveLength(0);
  });

  it('takes max hitstop across simultaneous hits rather than summing', () => {
    const base = makeBaseMatch();
    const next: MatchState = {
      ...base,
      tick: base.tick + 1,
      fighters: [
        { ...base.fighters[0], hp: base.fighters[0].hp - 30, action: 'hurt' },
        { ...base.fighters[1], hp: base.fighters[1].hp - 95, action: 'fall' },
      ],
    };
    const events = deriveImpactEvents(base, next);
    expect(events).toHaveLength(2);
    expect(computeHitstopMs(events)).toBe(IMPACT_PROFILES.knockdown.hitstopMs);
  });
});

describe('time-based hitstop, 60/120Hz parity, input buffering & KO sequence', () => {
  it('runs identical hitstop duration and FX ticks at 60Hz and 120Hz', () => {
    const simAtFps = (fps: number) => {
      const clock = new CombatClock();
      clock.triggerHitstop(150);
      const dt = 1000 / fps;
      let totalMs = 0;
      let simStepsDuringFreeze = 0;
      let fxStepsTotal = 0;
      let simResumedAtMs = -1;

      for (let i = 0; i < fps; i += 1) {
        const plan = clock.advance(dt);
        totalMs += dt;
        fxStepsTotal += plan.fxSteps;
        if (plan.inHitstop) {
          simStepsDuringFreeze += plan.simSteps;
        } else if (simResumedAtMs < 0 && plan.simSteps > 0) {
          simResumedAtMs = totalMs;
        }
      }
      return { simStepsDuringFreeze, fxStepsTotal, simResumedAtMs };
    };

    const r60 = simAtFps(60);
    const r120 = simAtFps(120);

    expect(r60.simStepsDuringFreeze).toBe(0);
    expect(r120.simStepsDuringFreeze).toBe(0);
    // Both resume right after 150ms (within 1 frame tolerance)
    expect(Math.abs(r60.simResumedAtMs - r120.simResumedAtMs)).toBeLessThanOrEqual(18);
    // Both advance ~60 FX ticks over 1 second (within 1 tick rounding)
    expect(Math.abs(r60.fxStepsTotal - r120.fxStepsTotal)).toBeLessThanOrEqual(1);
  });

  it('never drops keyboard, touch button, or special button presses made during hitstop', () => {
    const kb = new KeyboardInput();
    const touch = new TouchInput();
    const base = makeBaseMatch();

    // Tap and release KeyJ during hitstop (no readPlayerInputs called while frozen)
    kb.pressCode('KeyJ');
    kb.releaseCode('KeyJ');
    const [kbIn] = kb.readPlayerInputs('cpu');
    expect(kbIn & INPUT_ATTACK).toBe(INPUT_ATTACK);
    // Next tick should be cleared
    const [kbInNext] = kb.readPlayerInputs('cpu');
    expect(kbInNext & INPUT_ATTACK).toBe(0);

    // Tap touch jump button during hitstop
    touch.tapButton(INPUT_JUMP);
    const tIn = touch.readInput(1, base.fighters[0], 0);
    expect(tIn & INPUT_JUMP).toBe(INPUT_JUMP);
    expect(touch.readInput(1, base.fighters[0], 0) & INPUT_JUMP).toBe(0);

    // Trigger special button during hitstop: delivered cleanly on first post-hitstop tick
    touch.triggerSpecial(0);
    const spIn = touch.readInput(1, base.fighters[0], 0);
    expect(spIn).toBe(INPUT_DEFEND | INPUT_RIGHT | INPUT_ATTACK);
  });

  it('triggers KO slowmo ONLY on HP=0 KO (not timeout), completes within 1.8s, and supports skip/reset', () => {
    const base = makeBaseMatch();
    const clock = new CombatClock();

    // Timeout match: banner is immediately ready, no KO slowmo
    const timeoutState: MatchState = { ...base, winner: 0, endReason: 'timeout' };
    expect(clock.isBannerReady(timeoutState)).toBe(true);
    expect(clock.isKoActive()).toBe(false);

    // KO match: 280ms hitstop -> 1000ms 0.25x slowmo -> 320ms recover = 1600ms <= 1800ms
    const koState: MatchState = { ...base, winner: 0, endReason: 'ko' };
    clock.triggerKoSequence(1);
    expect(clock.isKoActive()).toBe(true);
    expect(clock.isBannerReady(koState)).toBe(false);

    // Advance 300ms -> enters slowmo
    const dt = 1000 / 60;
    let elapsed = 0;
    let slowmoSimSteps = 0;
    let slowmoFxSteps = 0;
    while (elapsed < 1800 && !clock.isBannerReady(koState)) {
      const plan = clock.advance(dt);
      elapsed += dt;
      if (plan.koPhase === 'slowmo') {
        slowmoSimSteps += plan.simSteps;
        slowmoFxSteps += plan.fxSteps;
      }
    }

    expect(clock.isBannerReady(koState)).toBe(true);
    expect(elapsed).toBeLessThanOrEqual(1800);
    expect(elapsed).toBeGreaterThanOrEqual(
      IMPACT_PROFILES.ko.hitstopMs + KO_SLOWMO_MS + KO_RECOVER_MS - 35,
    );
    // 1.0s at 0.25x speed => ~15 sim steps AND ~15 FX steps (both slowed together)
    expect(slowmoSimSteps).toBeGreaterThanOrEqual(12);
    expect(slowmoSimSteps).toBeLessThanOrEqual(18);
    expect(slowmoFxSteps).toBeGreaterThanOrEqual(12);
    expect(slowmoFxSteps).toBeLessThanOrEqual(18);

    // Skip is locked out for the first 900ms, then skips immediately
    expect(KO_SKIP_LOCKOUT_MS).toBe(900);
    const skipClock = new CombatClock();
    skipClock.triggerKoSequence(1);
    expect(skipClock.skipKo()).toBe(false);
    skipClock.advance(550);
    expect(skipClock.skipKo()).toBe(false);
    skipClock.advance(300); // 850ms total
    expect(skipClock.skipKo()).toBe(false);
    expect(skipClock.isBannerReady(koState)).toBe(false);
    skipClock.advance(60); // 910ms total
    expect(skipClock.skipKo()).toBe(true);
    expect(skipClock.isBannerReady(koState)).toBe(true);
    expect(skipClock.isKoActive()).toBe(false);

    // Reset clears all KO/hitstop state
    const resetClock = new CombatClock();
    resetClock.triggerKoSequence(1);
    resetClock.reset();
    expect(resetClock.isKoActive()).toBe(false);
    expect(resetClock.getHitstopRemainingMs()).toBe(0);
  });

  it('produces identical final MatchState when replaying recordedInputs after a match with hitstop', () => {
    const f = generateFighter(SAMPLE_QR_HASH, TEST_SECRET);
    const cfg = {
      fighters: [
        { fighter: f, level: 10 },
        { fighter: f, level: 10 },
      ] as [{ fighter: typeof f; level: number }, { fighter: typeof f; level: number }],
      seed: 77,
    };

    let live = createMatch(cfg);
    const clock = new CombatClock();
    const fx = createHitFxState();
    const recorded: Input[] = [];

    // Run 4 seconds of simulated 120Hz frames with aggressive inputs so hits & hitstop trigger
    const dt = 1000 / 120;
    for (let frame = 0; frame < 480; frame += 1) {
      const plan = clock.advance(dt);
      for (let s = 0; s < plan.simSteps; s += 1) {
        if (live.winner !== null) break;
        const inA: Input = frame % 12 < 6 ? INPUT_RIGHT | INPUT_ATTACK : INPUT_RIGHT;
        recorded.push(inA);
        const inB = cpuInput(live, 1);
        const prev = live;
        live = step(live, [inA, inB]);
        const events = deriveImpactEvents(prev, live);
        const hs = computeHitstopMs(events);
        if (hs > 0) clock.triggerHitstop(hs);
        recordHitFx(fx, prev, live, { screenShake: true, haptics: false }, events);
        if (hs > 0) break;
      }
      for (let k = 0; k < plan.fxSteps; k += 1) {
        tickHitFx(fx);
      }
      if (live.winner !== null) break;
    }

    // Pure deterministic replay from recordedInputs (exact server replay behavior)
    let replay = createMatch(cfg);
    for (const inA of recorded) {
      const inB = cpuInput(replay, 1);
      replay = step(replay, [inA, inB]);
    }

    expect(recorded.length).toBeGreaterThan(20);
    expect(hashState(replay)).toBe(hashState(live));
    expect(replay.tick).toBe(live.tick);
    expect(replay.fighters[0].hp).toBe(live.fighters[0].hp);
    expect(replay.fighters[1].hp).toBe(live.fighters[1].hp);
  });

  it('computes distinct victim recoil (front vs behind) and attacker melee bounce vs whiff', () => {
    const base = makeBaseMatch();
    const fx = createHitFxState();

    // Heavy front hit: victim tilts away (+angle) and attacker bounces back (-offsetX)
    const heavyPrev: MatchState = {
      ...base,
      fighters: [{ ...base.fighters[0], action: 'jab3' }, base.fighters[1]],
    };
    const heavyNext: MatchState = {
      ...heavyPrev,
      tick: heavyPrev.tick + 1,
      fighters: [
        heavyPrev.fighters[0],
        { ...heavyPrev.fighters[1], hp: heavyPrev.fighters[1].hp - 95, action: 'hurt' },
      ],
    };
    recordHitFx(fx, heavyPrev, heavyNext, { screenShake: true, haptics: false });
    const victimTransform = computeFighterVisualTransform(
      heavyNext.fighters[1],
      fx.recoils[1],
      fx.bounces[1],
    );
    expect(victimTransform.angleRad).toBeGreaterThan(0.15);
    expect(Math.abs(victimTransform.offsetX)).toBeLessThanOrEqual(10);

    // Advance past hitstop so attacker melee bounce peaks
    for (let i = 0; i < fx.bounces[0].holdTicks + 2; i += 1) {
      tickHitFx(fx);
    }
    const attackerBounce = computeFighterVisualTransform(
      heavyNext.fighters[0],
      fx.recoils[0],
      fx.bounces[0],
    );
    expect(attackerBounce.offsetX).toBeLessThan(-2);
    expect(attackerBounce.angleRad).toBeLessThan(-0.02);

    // KO sprite never rotates upside down or clips floor
    const koTransform = computeFighterVisualTransform(
      { ...heavyNext.fighters[1], action: 'ko' },
      fx.recoils[1],
      fx.bounces[1],
    );
    expect(koTransform.angleRad).toBe(0);
  });

  it('chains jab1 -> jab2 in real step() when Attack was held before hitstop and re-pressed during hitstop', () => {
    const kb = new KeyboardInput();
    let state = makeBaseMatch();
    state = {
      ...state,
      fighters: [
        { ...state.fighters[0], x: 36000, facing: 1 },
        { ...state.fighters[1], x: 41000, facing: -1 },
      ],
    };

    // Press & hold Attack to start jab1 and step until jab1 hits
    kb.pressCode('KeyJ');
    let hit = false;
    for (let t = 0; t < 10; t += 1) {
      const [inA] = kb.readPlayerInputs('cpu', state.fighters);
      const prev = state;
      state = step(state, [inA, 0]);
      if (state.fighters[1].hp < prev.fighters[1].hp) {
        hit = true;
        break;
      }
    }
    expect(hit).toBe(true);
    expect(state.fighters[0].action).toBe('jab1');
    // Sim's prevInput still has INPUT_ATTACK set (held before hitstop)
    expect(state.fighters[0].prevInput & INPUT_ATTACK).toBe(INPUT_ATTACK);

    // During hitstop (no sim ticks), player releases and presses Attack again
    kb.releaseCode('KeyJ');
    kb.pressCode('KeyJ');

    // Step after hitstop: KeyboardInput injects release+rising-edge at recovery so sim chains into jab2!
    let sawJab2 = false;
    for (let t = 0; t < 16; t += 1) {
      const [inA] = kb.readPlayerInputs('cpu', state.fighters);
      state = step(state, [inA, 0]);
      if (state.fighters[0].action === 'jab2') {
        sawJab2 = true;
        break;
      }
    }
    expect(sawJab2).toBe(true);
  });

  it('spawns ground blood stains ONLY when droplets land (never before landing)', () => {
    const base = makeBaseMatch();
    const heavyPrev: MatchState = {
      ...base,
      fighters: [{ ...base.fighters[0], action: 'jab3' }, base.fighters[1]],
    };
    const heavyNext: MatchState = {
      ...heavyPrev,
      tick: heavyPrev.tick + 1,
      fighters: [
        heavyPrev.fighters[0],
        { ...heavyPrev.fighters[1], hp: heavyPrev.fighters[1].hp - 95, action: 'fall' },
      ],
    };
    const fx = createHitFxState();
    recordHitFx(fx, heavyPrev, heavyNext, { screenShake: true, haptics: false, bloodFx: true });
    expect(fx.bloodDrops.length).toBeGreaterThan(0);
    // Zero ground stains at the moment of impact before droplets land
    expect(fx.bloodStains.length).toBe(0);

    // Within ~0.4s (25 ticks), droplets land and create stains
    for (let t = 0; t < 25; t += 1) {
      tickHitFx(fx);
    }
    expect(fx.bloodStains.length).toBeGreaterThan(0);
  });

  it('never drops settlement or retries when player exits or starts a new match (submits original match data)', async () => {
    let currentGen = 1;
    const submitted: Array<{ matchId: string; inputs: Input[] }> = [];
    let refreshed = 0;
    let uiUpdated = 0;
    let scheduledRetry: (() => void) | null = null;
    let manualRetry: (() => Promise<void>) | null = null;
    let attempt = 0;

    const origInputs: Input[] = [1, 2, 16];
    const dummyRes = {
      gainedXp: 100,
      oldLevel: 1,
      newLevel: 2,
      oldStats: { hp: 900, atk: 100, def: 100 },
      newStats: { hp: 950, atk: 110, def: 110 },
      fighter: {
        ...generateFighter(SAMPLE_QR_HASH, TEST_SECRET),
        id: 'p1-orig',
        playerId: 'player-1',
        qrHash: SAMPLE_QR_HASH,
        level: 2,
        xp: 0,
      },
    };

    await runMatchSettlement(
      {
        gen: 1,
        mode: 'cpu',
        p1Id: 'p1-orig',
        serverMatchId: 'match-orig',
        recordedInputs: origInputs,
        outcome: 'win',
        winnerText: '1P 獲勝！',
        outcomeLabel: '勝利',
      },
      {
        isCurrentMatch: (g) => g === currentGen,
        submitServer: async (matchId, inputs) => {
          attempt += 1;
          submitted.push({ matchId, inputs: [...inputs] });
          if (attempt === 1) throw new ApiClientError('too_early', 425);
          if (attempt === 2) throw new Error('network down');
          return dummyRes;
        },
        submitLocal: async () => dummyRes,
        refreshCollection: async () => {
          refreshed += 1;
        },
        clearNetworkError: () => {},
        showNetworkError: (_msg, retry) => {
          manualRetry = retry ?? null;
        },
        onSuccessUi: () => {
          uiUpdated += 1;
        },
        onRetryingUi: () => {},
        onErrorUi: () => {},
        onPvpUi: () => {},
        scheduleRetry: (fn) => {
          scheduledRetry = fn;
        },
      },
    );

    // Mutate original array & simulate user exiting and starting a new match (gen -> 2)
    origInputs.push(999);
    currentGen = 2;

    // 425 auto-retry still fires for original match and exposes manual retry on network error
    expect(scheduledRetry).not.toBeNull();
    scheduledRetry!();
    await new Promise((r) => setTimeout(r, 10));
    expect(submitted).toHaveLength(2);
    expect(submitted[1]).toEqual({ matchId: 'match-orig', inputs: [1, 2, 16] });
    expect(manualRetry).not.toBeNull();

    // Manual retry from error banner succeeds, refreshes collection, and does NOT touch new match's panel UI
    await manualRetry!();
    expect(submitted).toHaveLength(3);
    expect(submitted[2]).toEqual({ matchId: 'match-orig', inputs: [1, 2, 16] });
    expect(refreshed).toBe(1);
    expect(uiUpdated).toBe(0);
  });

  it('A: clamps KO launch visual X inside [KO_BODY_HALF_W, 800-KO_BODY_HALF_W] on both left and right walls', () => {
    // Right wall: baseSx = 752, knocked rightward +65px -> must stay <= 752 (body right <= 800)
    const rightClamped = clampKoVisualX(752, 65);
    expect(rightClamped + KO_BODY_HALF_W).toBeLessThanOrEqual(800);
    expect(rightClamped - KO_BODY_HALF_W).toBeGreaterThanOrEqual(0);

    // Left wall: baseSx = 48, knocked leftward -65px -> must stay >= 48 (body left >= 0)
    const leftClamped = clampKoVisualX(48, -65);
    expect(leftClamped - KO_BODY_HALF_W).toBeGreaterThanOrEqual(0);
    expect(leftClamped + KO_BODY_HALF_W).toBeLessThanOrEqual(800);

    // Full KO launch simulation against both walls stays within bounds
    const base = makeBaseMatch();
    for (const wall of ['left', 'right'] as const) {
      const fx = createHitFxState();
      const xV = wall === 'left' ? 0 : STAGE_MAX_X;
      const xA = wall === 'left' ? 5000 : STAGE_MAX_X - 5000;
      const prev: MatchState = {
        ...base,
        fighters: [
          { ...base.fighters[0], x: xA, facing: wall === 'left' ? -1 : 1, action: 'jab3' },
          { ...base.fighters[1], x: xV, facing: wall === 'left' ? 1 : -1, hp: 30 },
        ],
      };
      const next: MatchState = {
        ...prev,
        tick: prev.tick + 1,
        fighters: [
          prev.fighters[0],
          { ...prev.fighters[1], hp: 0, action: 'ko' },
        ],
        winner: 0,
        endReason: 'ko',
      };
      recordHitFx(fx, prev, next, { screenShake: true, haptics: false });
      expect(fx.koVisual).not.toBeNull();
      for (let t = 0; t < 40; t += 1) {
        tickHitFx(fx);
        const baseSx = 48 + (xV / STAGE_MAX_X) * (800 - 96);
        const sx = clampKoVisualX(baseSx, fx.koVisual!.xPx);
        expect(sx - KO_BODY_HALF_W).toBeGreaterThanOrEqual(0);
        expect(sx + KO_BODY_HALF_W).toBeLessThanOrEqual(800);
      }
    }
  });

  it('B: PendingSettlementQueue keeps multiple failed settlements across clearNetworkError and drops only succeeded or permanent errors', async () => {
    const queue = new PendingSettlementQueue();
    let failM1 = true;
    let clearCalled = 0;
    let refreshed = 0;

    const dummyRes = {
      gainedXp: 100,
      oldLevel: 1,
      newLevel: 2,
      oldStats: { hp: 900, atk: 100, def: 100 },
      newStats: { hp: 950, atk: 110, def: 110 },
      fighter: {
        ...generateFighter(SAMPLE_QR_HASH, TEST_SECRET),
        id: 'p1',
        playerId: 'player-1',
        qrHash: SAMPLE_QR_HASH,
        level: 2,
        xp: 0,
      },
    };

    const makeHooks = (submitServer: (id: string, inputs: Input[]) => Promise<typeof dummyRes>) => ({
      isCurrentMatch: () => false,
      submitServer,
      submitLocal: async () => dummyRes,
      refreshCollection: async () => {
        refreshed += 1;
      },
      clearNetworkError: () => {
        clearCalled += 1;
      },
      pendingQueue: queue,
      onSuccessUi: () => {},
      onRetryingUi: () => {},
      onErrorUi: () => {},
      onPvpUi: () => {},
    });

    // Match 1 fails transiently -> queued
    await runMatchSettlement(
      {
        gen: 1,
        mode: 'cpu',
        p1Id: 'p1',
        serverMatchId: 'm-1',
        recordedInputs: [1, 16],
        outcome: 'win',
        winnerText: '1P 獲勝！',
        outcomeLabel: '勝利',
      },
      makeHooks(async () => {
        if (failM1) throw new Error('offline');
        return dummyRes;
      }),
    );

    // Match 2 also fails transiently -> both queued independently
    await runMatchSettlement(
      {
        gen: 2,
        mode: 'cpu',
        p1Id: 'p1',
        serverMatchId: 'm-2',
        recordedInputs: [2, 16],
        outcome: 'win',
        winnerText: '1P 獲勝！',
        outcomeLabel: '勝利',
      },
      makeHooks(async () => {
        throw new Error('503 temporary');
      }),
    );

    // Match 3 fails with permanent match_expired (410) -> NOT kept in queue and NO retry callback passed
    let permanentRetryArg: (() => Promise<void>) | undefined = async () => {};
    await runMatchSettlement(
      {
        gen: 3,
        mode: 'cpu',
        p1Id: 'p1',
        serverMatchId: 'm-3',
        recordedInputs: [3],
        outcome: 'loss',
        winnerText: '2P 獲勝！',
        outcomeLabel: '敗北',
      },
      {
        ...makeHooks(async () => {
          throw new ApiClientError('match_expired', 410);
        }),
        showNetworkError: (_msg, retry) => {
          permanentRetryArg = retry;
        },
      },
    );
    expect(permanentRetryArg).toBeUndefined();

    expect(queue.size()).toBe(2);
    expect(queue.list().map((e) => e.id)).toEqual(['m-1', 'm-2']);

    // Retry when m-1 recovers but m-2 still fails -> only m-1 removed, m-2 preserved
    failM1 = false;
    await queue.retryAll();
    expect(queue.size()).toBe(1);
    expect(queue.list()[0]!.id).toBe('m-2');
    expect(refreshed).toBe(1);
    expect(clearCalled).toBe(1);
  });

  it('C: table-driven check over ALL 6 characters projectile & trap specials (point-blank, arming-tick trap with idle caster, simultaneous melee)', () => {
    const baseFighter = generateFighter(SAMPLE_QR_HASH, TEST_SECRET);

    const projectileCases: Array<{ cid: CharacterId; slot: MoveSlot; name: string }> = [];
    const trapCases: Array<{ cid: CharacterId; slot: MoveSlot; name: string }> = [];

    for (const cid of [0, 1, 2, 3, 4, 5] as const) {
      for (const sp of SPECIALS[cid]) {
        if (sp.kind === 'projectile') projectileCases.push({ cid, slot: sp.slot, name: sp.name });
        if (sp.kind === 'trap') trapCases.push({ cid, slot: sp.slot, name: sp.name });
      }
    }
    expect(projectileCases.length).toBeGreaterThanOrEqual(8);
    expect(trapCases.length).toBeGreaterThanOrEqual(2);

    // 1. Every projectile special point-blank (same-tick spawn & hit) -> source === 'projectile', NO attacker bounce
    for (const tc of projectileCases) {
      const fA = { ...baseFighter, characterId: tc.cid, moves: [tc.slot, 0, 1] as [MoveSlot, MoveSlot, MoveSlot] };
      let st = createMatch({
        fighters: [
          { fighter: fA, level: 10 },
          { fighter: baseFighter, level: 10 },
        ],
        seed: 11,
      });
      // Place point-blank so spawned projectile hits on exact spawn tick
      st = {
        ...st,
        fighters: [
          { ...st.fighters[0], x: 38000, facing: 1 },
          { ...st.fighters[1], x: 41000, facing: -1 },
        ],
      };

      // Cast slot 0 special (INPUT_DEFEND | INPUT_RIGHT | INPUT_ATTACK)
      let hitEvent = null;
      let hitPrev = st;
      let hitNext = st;
      for (let t = 0; t < 40; t += 1) {
        const inA = t === 0 ? INPUT_DEFEND | INPUT_RIGHT | INPUT_ATTACK : 0;
        const prev = st;
        st = step(st, [inA, 0]);
        if (st.fighters[1].hp < prev.fighters[1].hp) {
          const evs = deriveImpactEvents(prev, st);
          hitEvent = evs[0] ?? null;
          hitPrev = prev;
          hitNext = st;
          break;
        }
      }
      expect(hitEvent, `projectile ${tc.name} should hit point-blank`).not.toBeNull();
      expect(hitEvent!.source, `projectile ${tc.name} source`).toBe('projectile');
      const fx = createHitFxState();
      recordHitFx(fx, hitPrev, hitNext, { screenShake: true, haptics: false }, [hitEvent!]);
      expect(fx.bounces[0].active, `projectile ${tc.name} must not bounce attacker`).toBe(false);
    }

    // 2. Every trap special stepped on at the exact tick armRemaining transitions 1 -> 0 while caster is idle
    for (const tc of trapCases) {
      const fA = { ...baseFighter, characterId: tc.cid, moves: [tc.slot, 0, 1] as [MoveSlot, MoveSlot, MoveSlot] };
      let st = createMatch({
        fighters: [
          { fighter: fA, level: 10 },
          { fighter: baseFighter, level: 10 },
        ],
        seed: 12,
      });
      const sp = SPECIALS[tc.cid][tc.slot];
      const trapX = 30000 + (sp.offset ?? 0);
      st = {
        ...st,
        fighters: [
          { ...st.fighters[0], x: 30000, facing: 1 },
          { ...st.fighters[1], x: trapX, facing: -1 },
        ],
      };

      // Cast trap, then wait while caster returns to idle and trap arms & triggers immediately
      let hitEvent = null;
      let hitPrev = st;
      let hitNext = st;
      for (let t = 0; t < 80; t += 1) {
        const inA = t === 0 ? INPUT_DEFEND | INPUT_RIGHT | INPUT_ATTACK : 0;
        const prev = st;
        st = step(st, [inA, 0]);
        if (st.fighters[1].hp < prev.fighters[1].hp) {
          const evs = deriveImpactEvents(prev, st);
          hitEvent = evs[0] ?? null;
          hitPrev = prev;
          hitNext = st;
          break;
        }
      }
      expect(hitEvent, `trap ${tc.name} should trigger on arming tick`).not.toBeNull();
      expect(hitEvent!.source, `trap ${tc.name} source`).toBe('trap');
      const fx = createHitFxState();
      recordHitFx(fx, hitPrev, hitNext, { screenShake: true, haptics: false }, [hitEvent!]);
      expect(fx.bounces[0].active, `trap ${tc.name} must not bounce attacker`).toBe(false);
    }

    // 3. Simultaneous melee jab while an unarmed trap is on screen -> source === 'melee', attacker DOES bounce
    {
      let st = makeBaseMatch();
      st = {
        ...st,
        fighters: [
          { ...st.fighters[0], x: 38000, facing: 1 },
          { ...st.fighters[1], x: 42000, facing: -1 },
        ],
        traps: [
          {
            owner: 0,
            castId: 99,
            characterId: 2,
            slot: 2,
            x: 60000,
            z: st.fighters[1].z,
            facing: 1,
            armRemaining: 10,
            life: 200,
            rx: 3000,
            rz: 2000,
            power: 60,
            atk: 100,
            effect: { type: 'stun', ticks: 40 },
          },
        ],
      };
      let hitEvent = null;
      let hitPrev = st;
      let hitNext = st;
      for (let t = 0; t < 10; t += 1) {
        const prev = st;
        st = step(st, [t === 0 ? INPUT_ATTACK : 0, 0]);
        if (st.fighters[1].hp < prev.fighters[1].hp) {
          const evs = deriveImpactEvents(prev, st);
          hitEvent = evs[0] ?? null;
          hitPrev = prev;
          hitNext = st;
          break;
        }
      }
      expect(hitEvent).not.toBeNull();
      expect(hitEvent!.source).toBe('melee');
      const fx = createHitFxState();
      recordHitFx(fx, hitPrev, hitNext, { screenShake: true, haptics: false }, [hitEvent!]);
      expect(fx.bounces[0].active).toBe(true);
    }
  });

  it('E: resetting CombatClock after async startBattle guarantees fresh KO sequence (never stuck in done)', () => {
    const base = makeBaseMatch();
    const clock = new CombatClock();
    const koState: MatchState = { ...base, winner: 0, endReason: 'ko' };

    // Simulate old match triggering KO during async startBattle before reset
    clock.triggerKoSequence(1);
    for (let i = 0; i < 120; i += 1) clock.advance(1000 / 60);
    expect(clock.getKoPhase()).toBe('done');
    expect(clock.isBannerReady(koState)).toBe(true);

    // Without reset(), triggerKoSequence on a new match would be a no-op and banner would show immediately!
    clock.triggerKoSequence(0);
    expect(clock.getKoPhase()).toBe('done');

    // With reset() right before assigning the new matchState, KO sequence always plays in full
    clock.reset();
    clock.triggerKoSequence(0);
    expect(clock.getKoPhase()).toBe('hitstop');
    expect(clock.isBannerReady(koState)).toBe(false);
  });
});
