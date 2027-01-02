import { ACTIONS, CHAR_HEIGHT, PROJECTILE_HIT_X, getSpecial } from '../sim/index.ts';
import type { FighterState, MatchState, Side } from '../sim/index.ts';

export type ImpactLevel = 'block' | 'light' | 'medium' | 'heavy' | 'knockdown' | 'ko';
export type ImpactSource = 'melee' | 'projectile' | 'trap';
export type ImpactZone = 'high' | 'body' | 'low';

export type ImpactEvent = {
  victim: Side;
  attacker: Side;
  source: ImpactSource;
  /** Force direction: +1 pushed right, -1 pushed left */
  dir: -1 | 1;
  level: ImpactLevel;
  zone: ImpactZone;
  hitFromBehind: boolean;
  shielded: boolean;
  damage: number;
  /** Rapid multi-hit special (kept snappy in hitstop so gameplay stays responsive) */
  multiHit: boolean;
};

export type ImpactProfile = {
  readonly hitstopMs: number;
  readonly recoilDeg: number;
  readonly recoilPushPx: number;
  readonly recoilSquash: number;
  readonly recoilRecoverTicks: number;
  readonly attackerBouncePx: number;
  readonly attackerBounceDeg: number;
  readonly attackerRecoverTicks: number;
  readonly shakeMag: number;
  readonly shakeDurationMs: number;
  readonly zoomKick: number;
  readonly bloodStreamCount: number;
  readonly bloodMistCount: number;
  readonly bloodDropCount: number;
  readonly screenFlashTicks: number;
  readonly hapticVictimMs: number;
  readonly hapticAttackerMs: number;
};

/**
 * Single source of truth for combat impact feel across hitstop, recoil,
 * attacker bounce, camera shake/zoom, blood particles, audio, and haptics.
 */
export const IMPACT_PROFILES: Readonly<Record<ImpactLevel, ImpactProfile>> = {
  block: {
    hitstopMs: 50,
    recoilDeg: 0,
    recoilPushPx: 5,
    recoilSquash: 0.06,
    recoilRecoverTicks: 9,
    attackerBouncePx: 10,
    attackerBounceDeg: 12,
    attackerRecoverTicks: 12,
    shakeMag: 2.5,
    shakeDurationMs: 100,
    zoomKick: 0,
    bloodStreamCount: 0,
    bloodMistCount: 0,
    bloodDropCount: 0,
    screenFlashTicks: 0,
    hapticVictimMs: 25,
    hapticAttackerMs: 15,
  },
  light: {
    hitstopMs: 65,
    recoilDeg: 8,
    recoilPushPx: 4,
    recoilSquash: 0.06,
    recoilRecoverTicks: 9,
    attackerBouncePx: 3,
    attackerBounceDeg: 2,
    attackerRecoverTicks: 7,
    shakeMag: 1.8,
    shakeDurationMs: 85,
    zoomKick: 0,
    bloodStreamCount: 0,
    bloodMistCount: 3,
    bloodDropCount: 5,
    screenFlashTicks: 0,
    hapticVictimMs: 30,
    hapticAttackerMs: 12,
  },
  medium: {
    hitstopMs: 100,
    recoilDeg: 13,
    recoilPushPx: 7,
    recoilSquash: 0.1,
    recoilRecoverTicks: 12,
    attackerBouncePx: 5,
    attackerBounceDeg: 3.5,
    attackerRecoverTicks: 9,
    shakeMag: 4.5,
    shakeDurationMs: 145,
    zoomKick: 0,
    bloodStreamCount: 6,
    bloodMistCount: 10,
    bloodDropCount: 16,
    screenFlashTicks: 0,
    hapticVictimMs: 55,
    hapticAttackerMs: 18,
  },
  heavy: {
    hitstopMs: 150,
    recoilDeg: 20,
    recoilPushPx: 10,
    recoilSquash: 0.15,
    recoilRecoverTicks: 15,
    attackerBouncePx: 7,
    attackerBounceDeg: 5,
    attackerRecoverTicks: 12,
    shakeMag: 7.5,
    shakeDurationMs: 210,
    zoomKick: 0.065,
    bloodStreamCount: 14,
    bloodMistCount: 18,
    bloodDropCount: 28,
    screenFlashTicks: 4,
    hapticVictimMs: 95,
    hapticAttackerMs: 24,
  },
  knockdown: {
    hitstopMs: 180,
    recoilDeg: 21,
    recoilPushPx: 10,
    recoilSquash: 0.16,
    recoilRecoverTicks: 15,
    attackerBouncePx: 7,
    attackerBounceDeg: 5,
    attackerRecoverTicks: 12,
    shakeMag: 9.5,
    shakeDurationMs: 250,
    zoomKick: 0.075,
    bloodStreamCount: 18,
    bloodMistCount: 22,
    bloodDropCount: 34,
    screenFlashTicks: 5,
    hapticVictimMs: 120,
    hapticAttackerMs: 28,
  },
  ko: {
    hitstopMs: 280,
    recoilDeg: 22,
    recoilPushPx: 10,
    recoilSquash: 0.18,
    recoilRecoverTicks: 18,
    attackerBouncePx: 8,
    attackerBounceDeg: 6,
    attackerRecoverTicks: 14,
    shakeMag: 12.5,
    shakeDurationMs: 320,
    zoomKick: 0.08,
    bloodStreamCount: 24,
    bloodMistCount: 26,
    bloodDropCount: 42,
    screenFlashTicks: 6,
    hapticVictimMs: 150,
    hapticAttackerMs: 40,
  },
};

export const SHIELDED_BOUNCE_PX = 10;
export const SHIELDED_BOUNCE_DEG = 12;

function classifySpecialZone(characterId: FighterState['characterId'], slot: number): ImpactZone {
  // Low hits: ground traps, sweeps, roots, low kicks
  if (
    (characterId === 1 && (slot === 0 || slot === 5)) || // 迴旋踢, 限時連踢
    (characterId === 2 && slot === 2) || // 油鍋潑灑
    (characterId === 3 && slot === 1) || // 線圈陷阱
    (characterId === 4 && slot === 2) // 破土根
  ) {
    return 'low';
  }
  // High hits: overhead slams, lightning, jumping kicks, high slashes/waves
  if (
    (characterId === 0 && (slot === 0 || slot === 4)) || // 鐵砧拳, 大槌落
    (characterId === 1 && (slot === 3 || slot === 4)) || // 鈴風刃, 二段跳踢
    (characterId === 3 && (slot === 3 || slot === 5)) || // 高壓波, 雷擊落
    (characterId === 4 && slot === 4) || // 修枝斬
    (characterId === 5 && slot === 4) // 水壓炮
  ) {
    return 'high';
  }
  return 'body';
}

function classifyNormalZone(attacker: FighterState, victim: FighterState): ImpactZone {
  if (attacker.action === 'airAttack' || attacker.y > victim.y + 1200) {
    return 'high';
  }
  if (attacker.action === 'jab1') return 'high';
  if (attacker.action === 'jab2') return 'low';
  return 'body';
}

function classifyHitLevel(
  prevVictim: FighterState,
  nextVictim: FighterState,
  power: number,
  dmg: number,
): ImpactLevel {
  if (nextVictim.hp <= 0 || (nextVictim.action === 'ko' && prevVictim.action !== 'ko')) {
    return 'ko';
  }
  if (nextVictim.action === 'defend') {
    return 'block';
  }
  if (
    (nextVictim.action === 'fall' && prevVictim.action !== 'fall') ||
    (nextVictim.action === 'down' && prevVictim.action !== 'down')
  ) {
    return 'knockdown';
  }
  if (power >= 90 || dmg >= 85 || (power >= 75 && dmg >= 65)) {
    return 'heavy';
  }
  if (power >= 50 || dmg >= 45) {
    return 'medium';
  }
  return 'light';
}

/**
 * Pure derivation of impact events from a single sim step (prev -> next).
 * Used as the single source of truth by render, hitstop, audio, and haptics.
 */
export function deriveImpactEvents(prev: MatchState, next: MatchState): ImpactEvent[] {
  const events: ImpactEvent[] = [];

  for (const victim of [0, 1] as const) {
    const pV = prev.fighters[victim];
    const nV = next.fighters[victim];
    const dmg = pV.hp - nV.hp;
    if (dmg <= 0) continue;

    const attacker: Side = victim === 0 ? 1 : 0;
    const pA = prev.fighters[attacker];
    const nA = next.fighters[attacker];

    let source: ImpactSource = 'melee';
    let dir: -1 | 1 = nV.x !== nA.x ? (nV.x > nA.x ? 1 : -1) : nA.facing;
    let power = 0;
    let zone: ImpactZone = classifyNormalZone(pA, pV);
    let multiHit = false;

    // Detect whether attacker actually connected a melee/lunge/area/grab hit on this tick
    const pASpecial =
      pA.action === 'special' && pA.specialSlot !== null
        ? getSpecial(pA.characterId, pA.specialSlot, pA.specialRev ?? 1)
        : null;
    const nASpecial =
      nA.action === 'special' && nA.specialSlot !== null
        ? getSpecial(nA.characterId, nA.specialSlot, nA.specialRev ?? 1)
        : null;
    const activeSp = nASpecial ?? pASpecial;
    const isNonMeleeSpecial = activeSp?.kind === 'projectile' || activeSp?.kind === 'trap';

    const meleeConnected =
      !isNonMeleeSpecial &&
      ((nA.hasHit && !pA.hasHit) ||
        (nA.specialSegmentHit !== pA.specialSegmentHit && nA.specialSegmentHit > 0) ||
        (pA.grabHit && !nA.grabHit));

    // 1. Check if an armed (or arming->armed this tick: armRemaining <= 1) trap from attacker triggered
    const triggeredTrap = !meleeConnected
      ? prev.traps.find((t) => {
          if (t.owner !== attacker || t.armRemaining > 1 || (t.armRemaining === 0 && t.life <= 1)) {
            return false;
          }
          const stillExists = next.traps.some(
            (nt) => nt.owner === t.owner && nt.castId === t.castId && nt.x === t.x && nt.z === t.z,
          );
          if (stillExists) return false;
          const hitPrev =
            Math.abs(pV.x - t.x) <= t.rx + 2500 &&
            Math.abs(pV.z - t.z) <= t.rz + 2500 &&
            pV.y <= CHAR_HEIGHT;
          const hitNext =
            Math.abs(nV.x - t.x) <= t.rx + 2500 &&
            Math.abs(nV.z - t.z) <= t.rz + 2500 &&
            nV.y <= CHAR_HEIGHT;
          return hitPrev || hitNext;
        })
      : undefined;

    // 2. Check if an existing projectile from attacker hit on this tick
    const hitProj =
      !meleeConnected && !triggeredTrap
        ? prev.projectiles.find((p) => {
            if (p.owner !== attacker || p.life <= 1) return false;
            const stillExists = next.projectiles.some(
              (np) =>
                np.owner === p.owner &&
                np.castId === p.castId &&
                np.slot === p.slot &&
                np.life === p.life - 1,
            );
            if (stillExists) return false;
            const predX = p.x + p.vx;
            const hitX = Math.min(Math.abs(pV.x - predX), Math.abs(nV.x - predX));
            const hitZ = Math.min(Math.abs(pV.z - p.z), Math.abs(nV.z - p.z));
            return hitX <= PROJECTILE_HIT_X + 2500 && hitZ <= p.zHalf + 2500;
          })
        : undefined;

    // 3. Check if a projectile was spawned AND hit point-blank on this exact tick
    const sameTickProjSpecial =
      !meleeConnected && !triggeredTrap && !hitProj && activeSp?.kind === 'projectile'
        ? activeSp
        : null;
    const sameTickTrapSpecial =
      !meleeConnected && !triggeredTrap && !hitProj && !sameTickProjSpecial && activeSp?.kind === 'trap'
        ? activeSp
        : null;

    if (triggeredTrap) {
      source = 'trap';
      dir = nV.x !== triggeredTrap.x ? (nV.x > triggeredTrap.x ? 1 : -1) : triggeredTrap.facing;
      power = triggeredTrap.power;
      zone = 'low';
    } else if (hitProj) {
      source = 'projectile';
      dir = hitProj.facing;
      power = hitProj.power;
      const projRev = prev.fighters[hitProj.owner].specialRev ?? 1;
      const sp = getSpecial(hitProj.characterId, hitProj.slot, projRev);
      zone = classifySpecialZone(hitProj.characterId, hitProj.slot);
      multiHit = (sp.count ?? 1) > 1;
    } else if (sameTickProjSpecial) {
      source = 'projectile';
      dir = nA.facing;
      power = sameTickProjSpecial.power;
      zone = classifySpecialZone(sameTickProjSpecial.characterId, sameTickProjSpecial.slot);
      multiHit = (sameTickProjSpecial.count ?? 1) > 1;
    } else if (sameTickTrapSpecial) {
      source = 'trap';
      dir = nA.facing;
      power = sameTickTrapSpecial.power;
      zone = 'low';
    } else {
      source = 'melee';
      if (activeSp) {
        power = activeSp.power;
        zone = classifySpecialZone(activeSp.characterId, activeSp.slot);
        multiHit = (activeSp.hits ?? 1) > 1;
      } else {
        const act = pA.action in ACTIONS ? ACTIONS[pA.action] : null;
        power = act?.power ?? 40;
      }
    }

    const level = classifyHitLevel(pV, nV, power, dmg);
    const shielded = pV.shieldTicks > 0 || nV.shieldTicks > 0;
    // Force pushes in the same direction victim is already facing => hit from behind!
    const hitFromBehind = dir === pV.facing;

    events.push({
      victim,
      attacker,
      source,
      dir,
      level,
      zone,
      hitFromBehind,
      shielded,
      damage: dmg,
      multiHit,
    });
  }

  return events;
}

/**
 * Computes hitstop duration in milliseconds from impact events in a single tick.
 * Simultaneous hits take the max (never sum). Projectiles are 60%.
 * Multi-hit specials are capped so rapid strings never lock up controls.
 */
export function computeHitstopMs(events: readonly ImpactEvent[]): number {
  let maxMs = 0;
  for (const ev of events) {
    let ms = IMPACT_PROFILES[ev.level].hitstopMs;
    if (ev.source === 'projectile') {
      ms = Math.round(ms * 0.6);
    }
    if (ev.multiHit && ev.level !== 'ko' && ev.level !== 'knockdown') {
      ms = Math.min(ms, 45);
    }
    if (ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

export const FIXED_STEP_MS = 1000 / 60;
export const KO_SLOWMO_MS = 1000;
export const KO_SLOWMO_SCALE = 0.25;
export const KO_RECOVER_MS = 320;
export const KO_SKIP_LOCKOUT_MS = 900;
export const KO_ZOOM_RAMP_MS = 150;

export type KoPhase = 'none' | 'hitstop' | 'slowmo' | 'recover' | 'done';

export type FrameStepPlan = {
  simSteps: number;
  fxSteps: number;
  inHitstop: boolean;
  koPhase: KoPhase;
  koLoser: Side | null;
  /** 0..1 interpolation factor for KO camera zoom (reaches 1.0 within 150ms of slowmo) */
  koZoomWeight: number;
};

/**
 * Time-based combat clock for hitstop, 60Hz fixed-step sim/FX, and KO dramatic finish.
 * Independent of monitor refresh rate (60Hz vs 120Hz produce identical timing).
 */
export class CombatClock {
  private hitstopRemainingMs = 0;
  private simAccumMs = 0;
  private fxAccumMs = 0;
  private koPhase: KoPhase = 'none';
  private koPhaseElapsedMs = 0;
  private koTotalElapsedMs = 0;
  private koLoser: Side | null = null;

  reset(): void {
    this.hitstopRemainingMs = 0;
    this.simAccumMs = 0;
    this.fxAccumMs = 0;
    this.koPhase = 'none';
    this.koPhaseElapsedMs = 0;
    this.koTotalElapsedMs = 0;
    this.koLoser = null;
  }

  triggerHitstop(ms: number): void {
    if (ms > this.hitstopRemainingMs) {
      this.hitstopRemainingMs = ms;
    }
  }

  /** Starts the KO dramatic sequence (only called when endReason === 'ko', never on timeout). */
  triggerKoSequence(loser: Side, hitstopMs = IMPACT_PROFILES.ko.hitstopMs): void {
    if (this.koPhase !== 'none') return;
    this.koLoser = loser;
    this.koPhase = 'hitstop';
    this.koPhaseElapsedMs = 0;
    this.koTotalElapsedMs = 0;
    this.triggerHitstop(hitstopMs);
  }

  /**
   * Skips an in-progress KO sequence once the 500ms accidental-skip lockout has passed.
   * Returns true if skipped, false if still locked out or not in KO.
   */
  skipKo(force = false): boolean {
    if (this.koPhase === 'none' || this.koPhase === 'done') return false;
    if (!force && this.koTotalElapsedMs < KO_SKIP_LOCKOUT_MS) return false;
    this.hitstopRemainingMs = 0;
    this.koPhase = 'done';
    this.koPhaseElapsedMs = 0;
    return true;
  }

  isKoActive(): boolean {
    return this.koPhase === 'hitstop' || this.koPhase === 'slowmo' || this.koPhase === 'recover';
  }

  getKoPhase(): KoPhase {
    return this.koPhase;
  }

  getHitstopRemainingMs(): number {
    return this.hitstopRemainingMs;
  }

  /** Winner banner & settlement panel wait for KO finish sequence to complete (or be skipped). */
  isBannerReady(state: MatchState): boolean {
    if (state.winner === null) return false;
    if (state.endReason !== 'ko') return true;
    return this.koPhase === 'done' || this.koPhase === 'none';
  }

  /**
   * Advances time by `dtMs` and returns how many 60Hz sim steps and FX steps to run this frame.
   * During KO slowmo, both sim AND FX use the same 0.25x timeScale.
   */
  advance(dtMs: number): FrameStepPlan {
    const dt = Math.max(0, dtMs);

    let inHitstop = false;
    let simSteps = 0;
    let fxSteps = 0;

    if (this.isKoActive()) {
      this.koTotalElapsedMs += dt;
    }

    if (this.hitstopRemainingMs > 0) {
      inHitstop = true;
      this.hitstopRemainingMs = Math.max(0, this.hitstopRemainingMs - dt);
      this.simAccumMs = 0;
      // FX micro-jitter ticks at 60Hz during hitstop
      this.fxAccumMs += dt;
      while (this.fxAccumMs >= FIXED_STEP_MS) {
        this.fxAccumMs -= FIXED_STEP_MS;
        fxSteps += 1;
      }
      if (this.hitstopRemainingMs === 0 && this.koPhase === 'hitstop') {
        this.koPhase = 'slowmo';
        this.koPhaseElapsedMs = 0;
      }
    } else {
      let timeScale = 1;
      if (this.koPhase === 'slowmo') {
        timeScale = KO_SLOWMO_SCALE;
        this.koPhaseElapsedMs += dt;
        if (this.koPhaseElapsedMs >= KO_SLOWMO_MS) {
          this.koPhase = 'recover';
          this.koPhaseElapsedMs = 0;
        }
      } else if (this.koPhase === 'recover') {
        timeScale = 1;
        this.koPhaseElapsedMs += dt;
        if (this.koPhaseElapsedMs >= KO_RECOVER_MS) {
          this.koPhase = 'done';
          this.koPhaseElapsedMs = 0;
        }
      }

      // Sim AND FX share the same timeScale so particles & recoil also slow down during KO slowmo
      this.simAccumMs += dt * timeScale;
      while (this.simAccumMs >= FIXED_STEP_MS) {
        this.simAccumMs -= FIXED_STEP_MS;
        simSteps += 1;
      }
      this.fxAccumMs += dt * timeScale;
      while (this.fxAccumMs >= FIXED_STEP_MS) {
        this.fxAccumMs -= FIXED_STEP_MS;
        fxSteps += 1;
      }
    }

    let koZoomWeight = 0;
    if (this.koPhase === 'hitstop') {
      koZoomWeight = Math.min(0.6, 0.25 + (this.koTotalElapsedMs / Math.max(1, IMPACT_PROFILES.ko.hitstopMs)) * 0.35);
    } else if (this.koPhase === 'slowmo') {
      koZoomWeight = Math.min(1, 0.6 + (this.koPhaseElapsedMs / KO_ZOOM_RAMP_MS) * 0.4);
    } else if (this.koPhase === 'recover') {
      koZoomWeight = Math.max(0, 1 - this.koPhaseElapsedMs / KO_RECOVER_MS);
    }

    return {
      simSteps,
      fxSteps,
      inHitstop,
      koPhase: this.koPhase,
      koLoser: this.koLoser,
      koZoomWeight,
    };
  }
}
