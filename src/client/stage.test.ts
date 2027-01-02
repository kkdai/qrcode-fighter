import { describe, expect, it } from 'vitest';
import { SAMPLE_QR_HASH, generateFighter } from '../gen/generate.ts';
import { createMatch } from '../sim/index.ts';
import type { MatchState } from '../sim/index.ts';
import {
  advanceAmbientTime,
  computeCameraTarget,
  createHitFxState,
  recordHitFx,
} from './render.ts';
import {
  FrameRateMonitor,
  MAX_BACKING_PIXELS,
  PARALLAX_FACTORS,
  STAGE_LOGICAL_W,
  computeCanvasResolution,
  computeLayerOffset,
  computeViewportCanvasResolution,
  doesLayerCoverX,
  loadStageAssets,
  resetStageAssetsForTest,
} from './stage.ts';
import type { StageBitmap } from './stage.ts';

describe('night market stage parallax, HiDPI, auto-degrade & crowd reactions', () => {
  it('covers full viewport across zoom 1.0..2.0 and all camX extremes for all 3 layers', () => {
    expect(Object.keys(PARALLAX_FACTORS)).toEqual(['sky', 'near', 'ground']);
    const factors = Object.values(PARALLAX_FACTORS);
    const zooms = [1.0, 1.12, 1.3, 1.5, 1.68, 2.0];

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
    expect(computeLayerOffset(PARALLAX_FACTORS.near, 520, 225, false).dx).toBeGreaterThan(0);
  });

  it('computes variable-height portrait/landscape viewport backing store capped at DPR<=2 and <=2.2M pixels', () => {
    const portrait = computeViewportCanvasResolution(390, 844, 3, false);
    expect(portrait.logicalW).toBe(800);
    expect(portrait.logicalH).toBe(Math.round((800 * 844) / 390));
    expect(portrait.width * portrait.height).toBeLessThanOrEqual(MAX_BACKING_PIXELS);

    const degraded = computeViewportCanvasResolution(390, 844, 3, true);
    expect(degraded.width).toBe(800);
    expect(degraded.scale).toBe(1);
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

  it('frames portrait camera with zoom 1.0..2.0, both fighters inside viewport, and feet in 52-60% height band', () => {
    const f = generateFighter(SAMPLE_QR_HASH, 'portrait-cam-test');
    const base = createMatch({
      fighters: [
        { fighter: f, level: 10 },
        { fighter: f, level: 10 },
      ],
      seed: 11,
      singleSpecial: true,
    });
    const fx = createHitFxState();

    // Test 3 portrait mobile aspect ratios: 320x568, 390x844, 430x932
    const portraitCases = [
      { w: 320, h: 568 },
      { w: 390, h: 844 },
      { w: 430, h: 932 },
    ];
    for (const vp of portraitCases) {
      const res = computeViewportCanvasResolution(vp.w, vp.h, 3, false);
      expect(res.width * res.height).toBeLessThanOrEqual(MAX_BACKING_PIXELS);

      // Close distance vs far distance
      const closeState: MatchState = {
        ...base,
        fighters: [
          { ...base.fighters[0], x: 35_000 },
          { ...base.fighters[1], x: 45_000 },
        ],
      };
      const farState: MatchState = {
        ...base,
        fighters: [
          { ...base.fighters[0], x: 6_000 },
          { ...base.fighters[1], x: 74_000 },
        ],
      };

      const closeCam = computeCameraTarget(closeState, fx, res.logicalH);
      const farCam = computeCameraTarget(farState, fx, res.logicalH);

      expect(closeCam.isPortrait).toBe(true);
      expect(closeCam.zoom).toBeGreaterThanOrEqual(1.0);
      expect(closeCam.zoom).toBeLessThanOrEqual(2.0);
      expect(farCam.zoom).toBeGreaterThanOrEqual(1.0);
      expect(farCam.zoom).toBeLessThanOrEqual(2.0);
      expect(closeCam.zoom).toBeGreaterThan(farCam.zoom);

      // Feet screen Y ratio must land in 52%..60% of logicalH
      for (const [st, cam] of [
        [closeState, closeCam],
        [farState, farCam],
      ] as const) {
        const avgGroundY = 230 + (st.fighters[0].z + st.fighters[1].z) / 2 / 100;
        const feetScreenY = res.logicalH / 2 + (avgGroundY - cam.camY) * cam.zoom;
        const feetRatio = feetScreenY / res.logicalH;
        expect(feetRatio, `${vp.w}x${vp.h}`).toBeGreaterThanOrEqual(0.52);
        expect(feetRatio, `${vp.w}x${vp.h}`).toBeLessThanOrEqual(0.6);

        // Both fighters must remain strictly inside horizontal viewport [0, 800]
        const sxA = 48 + (st.fighters[0].x / 80_000) * 704;
        const sxB = 48 + (st.fighters[1].x / 80_000) * 704;
        const scrA = 400 + (sxA - cam.camX) * cam.zoom;
        const scrB = 400 + (sxB - cam.camX) * cam.zoom;
        expect(scrA).toBeGreaterThanOrEqual(0);
        expect(scrA).toBeLessThanOrEqual(800);
        expect(scrB).toBeGreaterThanOrEqual(0);
        expect(scrB).toBeLessThanOrEqual(800);
      }
    }
  });

  it('retries only failed stage textures on subsequent loadStageAssets() calls without reloading succeeded ones', async () => {
    const calls = new Map<string, number>();
    let failTransient = true;

    const fakeBitmap = (tag: string): StageBitmap =>
      ({ width: 100, height: 100, tag }) as unknown as StageBitmap;

    resetStageAssetsForTest(async (src) => {
      calls.set(src, (calls.get(src) ?? 0) + 1);
      if (failTransient && (src.endsWith('near.webp') || src.endsWith('crowd.webp'))) {
        return null;
      }
      return fakeBitmap(src);
    });

    try {
      // First load: 2 succeed, 2 fail
      const first = await loadStageAssets();
      expect(first.sky).not.toBeNull();
      expect(first.ground).not.toBeNull();
      expect(first.near).toBeNull();
      expect(first.crowd).toBeNull();
      expect(calls.get('./stage/sky.webp')).toBe(1);
      expect(calls.get('./stage/near.webp')).toBe(1);
      expect(calls.get('./stage/ground.webp')).toBe(1);
      expect(calls.get('./stage/crowd.webp')).toBe(1);

      // Next match: transient failure cleared -> retries ONLY near & crowd
      failTransient = false;
      const second = await loadStageAssets();
      expect(second.near).not.toBeNull();
      expect(second.crowd).not.toBeNull();
      expect(calls.get('./stage/sky.webp')).toBe(1);
      expect(calls.get('./stage/ground.webp')).toBe(1);
      expect(calls.get('./stage/near.webp')).toBe(2);
      expect(calls.get('./stage/crowd.webp')).toBe(2);

      // Subsequent call once all 4 loaded: zero additional loads
      await loadStageAssets();
      expect(calls.get('./stage/near.webp')).toBe(2);
      expect(calls.get('./stage/crowd.webp')).toBe(2);
    } finally {
      resetStageAssetsForTest();
    }
  });
});
