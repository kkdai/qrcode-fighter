import { describe, expect, it } from 'vitest';
import { SAMPLE_QR_HASH, generateFighter } from '../gen/generate.ts';
import { STAGE_MAX_X, STAGE_MAX_Z, createMatch } from '../sim/index.ts';
import type { MatchState } from '../sim/index.ts';
import {
  advanceAmbientTime,
  createHitFxState,
  recordHitFx,
} from './render.ts';
import {
  FrameRateMonitor,
  PARALLAX_FACTORS,
  STAGE_LOGICAL_W,
  computeCanvasResolution,
  computeLayerOffset,
  computeWarmRimAlpha,
  doesLayerCoverX,
} from './stage.ts';

describe('night market stage parallax, HiDPI, auto-degrade & crowd reactions', () => {
  it('covers full viewport across zoom 1.0..1.68 and all camX extremes for all 5 layers', () => {
    const factors = Object.values(PARALLAX_FACTORS);
    const zooms = [1.0, 1.12, 1.3, 1.5, 1.6, 1.68];

    for (const zoom of zooms) {
      const halfW = STAGE_LOGICAL_W / (2 * zoom);
      const camXs = [halfW, STAGE_LOGICAL_W / 2, STAGE_LOGICAL_W - halfW];
      for (const camX of camXs) {
        for (const factor of factors) {
          expect(
            doesLayerCoverX(factor, zoom, camX, false, 14),
            `factor=${factor} zoom=${zoom} camX=${camX}`,
          ).toBe(true);
          expect(
            doesLayerCoverX(factor, zoom, camX, true, 14),
            `reducedMotion factor=${factor} zoom=${zoom} camX=${camX}`,
          ).toBe(true);
        }
      }
    }
  });

  it('returns zero parallax offset when reducedMotion is true or on ground layer (factor=1)', () => {
    for (const factor of Object.values(PARALLAX_FACTORS)) {
      expect(computeLayerOffset(factor, 250, 190, true, 0.25)).toEqual({ dx: 0, dy: 0 });
    }
    expect(computeLayerOffset(PARALLAX_FACTORS.ground, 250, 190, false, 0.25)).toEqual({
      dx: 0,
      dy: 0,
    });
    // Non-ground layers shift when camera pans off center
    expect(computeLayerOffset(PARALLAX_FACTORS.sky, 520, 225, false).dx).toBeGreaterThan(0);
    expect(computeLayerOffset(PARALLAX_FACTORS.foreground, 520, 225, false).dx).toBeLessThan(0);
  });

  it('computes HiDPI canvas resolution clamped to [800, 1600] and 800x450 when degraded', () => {
    expect(computeCanvasResolution(320, 2, false)).toEqual({ width: 800, height: 450, scale: 1 });
    expect(computeCanvasResolution(390, 3, false)).toEqual({
      width: 1170,
      height: 658,
      scale: 1170 / 800,
    });
    expect(computeCanvasResolution(693, 3, false)).toEqual({ width: 1600, height: 900, scale: 2 });
    expect(computeCanvasResolution(1280, 1, false)).toEqual({
      width: 1280,
      height: 720,
      scale: 1.6,
    });
    // Degraded always drops to 800x450 regardless of cssWidth/dpr
    expect(computeCanvasResolution(844, 3, true)).toEqual({ width: 800, height: 450, scale: 1 });
  });

  it('auto-degrades after ~2s sustained >22ms frames, ignores background spikes, and stays degraded until reset', () => {
    const mon = new FrameRateMonitor();

    // Normal 60fps for 5 seconds -> never degrades
    for (let i = 0; i < 300; i += 1) {
      expect(mon.recordFrame(16.67)).toBe(false);
    }
    expect(mon.isDegraded()).toBe(false);

    // Background tab pause spike (5000ms) -> ignored, does NOT degrade
    expect(mon.recordFrame(5000)).toBe(false);
    expect(mon.isDegraded()).toBe(false);

    // Brief slow burst (1 second) interrupted by visibility break -> does NOT degrade
    for (let i = 0; i < 40; i += 1) {
      mon.recordFrame(26);
    }
    mon.onVisibilityBreak();
    expect(mon.isDegraded()).toBe(false);

    // Continuous ~2s of 26ms frames -> triggers degrade once and stays degraded
    let triggeredCount = 0;
    for (let i = 0; i < 95; i += 1) {
      if (mon.recordFrame(26)) triggeredCount += 1;
    }
    expect(triggeredCount).toBe(1);
    expect(mon.isDegraded()).toBe(true);

    // Even after fast frames return, stays degraded for the rest of the match
    for (let i = 0; i < 120; i += 1) {
      expect(mon.recordFrame(16)).toBe(false);
    }
    expect(mon.isDegraded()).toBe(true);

    // Reset for next match restores HiDPI
    mon.reset();
    expect(mon.isDegraded()).toBe(false);
  });

  it('caps warm rim light alpha at <= 0.35 and scales with stall-lamp proximity', () => {
    const underLampBack = computeWarmRimAlpha(29000, 0);
    const frontFar = computeWarmRimAlpha(STAGE_MAX_X, STAGE_MAX_Z);

    expect(underLampBack).toBeLessThanOrEqual(0.35);
    expect(underLampBack).toBeGreaterThan(frontFar);
    expect(frontFar).toBeGreaterThanOrEqual(0.08);
  });

  it('triggers crowd jump on heavy hit, ~1.5s cheer on KO, and advances ambient time independently of state.tick', () => {
    const f = generateFighter(SAMPLE_QR_HASH, 'stage-test-secret');
    const base = createMatch({
      fighters: [
        { fighter: f, level: 10 },
        { fighter: f, level: 10 },
      ],
      seed: 3,
    });

    const fx = createHitFxState();
    // Heavy hit -> crowd jumps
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
    expect(fx.crowdJumpMs).toBeGreaterThan(0);

    // Ambient time advances independently of state.tick
    advanceAmbientTime(fx, 100);
    expect(fx.animTimeMs).toBe(100);
    expect(fx.crowdJumpMs).toBeLessThan(280);

    // KO -> crowd cheers for ~1500ms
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
    recordHitFx(fx, heavyPrev, koNext, { screenShake: true, haptics: false });
    expect(fx.crowdCheerMs).toBe(1500);

    // Reduced motion freezes ambient animation time
    fx.reducedMotion = true;
    advanceAmbientTime(fx, 200);
    expect(fx.animTimeMs).toBe(100);
  });
});
