import {
  ACTIONS,
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
} from '../sim/index.ts';
import type { FighterState, Input } from '../sim/index.ts';

export type GameMode = 'cpu' | 'pvp';

const BLOCKED_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Space',
]);

const ACTION_REPRESS_MASK = INPUT_ATTACK | INPUT_JUMP | INPUT_DEFEND;

export class KeyboardInput {
  private readonly held = new Set<string>();
  private readonly latched = new Set<string>();
  private readonly freshPress = new Set<string>();
  private lastEmitted: [Input, Input] = [0, 0];
  private pendingRepress: [Input, Input] = [0, 0];
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(target?: Pick<Window, 'addEventListener'>) {
    this.onKeyDown = (e: KeyboardEvent) => {
      if (BLOCKED_KEYS.has(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat && !this.held.has(e.code)) {
        this.freshPress.add(e.code);
      }
      this.held.add(e.code);
      this.latched.add(e.code);
    };
    this.onKeyUp = (e: KeyboardEvent) => {
      this.held.delete(e.code);
    };
    this.onBlur = () => {
      this.clear();
    };

    const eventTarget = target ?? (typeof window !== 'undefined' ? window : undefined);
    if (eventTarget) {
      eventTarget.addEventListener('keydown', this.onKeyDown as EventListener);
      eventTarget.addEventListener('keyup', this.onKeyUp as EventListener);
      eventTarget.addEventListener('blur', this.onBlur as EventListener);
    }
  }

  /** Programmatic key press (also used in unit tests to verify hitstop input buffering). */
  pressCode(code: string): void {
    if (!this.held.has(code)) {
      this.freshPress.add(code);
    }
    this.held.add(code);
    this.latched.add(code);
  }

  releaseCode(code: string): void {
    this.held.delete(code);
  }

  clear(): void {
    this.held.clear();
    this.latched.clear();
    this.freshPress.clear();
    this.lastEmitted = [0, 0];
    this.pendingRepress = [0, 0];
  }

  private isActive(code: string): boolean {
    return this.held.has(code) || this.latched.has(code);
  }

  private readArrowsJKL(source: 'active' | 'fresh'): Input {
    const has = source === 'fresh' ? (c: string) => this.freshPress.has(c) : (c: string) => this.isActive(c);
    let bits: Input = 0;
    if (has('ArrowLeft')) bits |= INPUT_LEFT;
    if (has('ArrowRight')) bits |= INPUT_RIGHT;
    if (has('ArrowUp')) bits |= INPUT_UP;
    if (has('ArrowDown')) bits |= INPUT_DOWN;
    if (has('KeyJ')) bits |= INPUT_ATTACK;
    if (has('KeyK')) bits |= INPUT_JUMP;
    if (has('KeyL')) bits |= INPUT_DEFEND;
    if (has('KeyU')) bits |= INPUT_DEFEND | INPUT_ATTACK;
    return bits;
  }

  private readWasdFGH(source: 'active' | 'fresh'): Input {
    const has = source === 'fresh' ? (c: string) => this.freshPress.has(c) : (c: string) => this.isActive(c);
    let bits: Input = 0;
    if (has('KeyA')) bits |= INPUT_LEFT;
    if (has('KeyD')) bits |= INPUT_RIGHT;
    if (has('KeyW')) bits |= INPUT_UP;
    if (has('KeyS')) bits |= INPUT_DOWN;
    if (has('KeyF')) bits |= INPUT_ATTACK;
    if (has('KeyG')) bits |= INPUT_JUMP;
    if (has('KeyH')) bits |= INPUT_DEFEND;
    if (has('KeyR')) bits |= INPUT_DEFEND | INPUT_ATTACK;
    return bits;
  }

  private isInCancelPreWindow(fighter?: FighterState): boolean {
    if (!fighter) return false;
    const spec = ACTIONS[fighter.action];
    return Boolean(spec.recoveryCancelTo && spec.activeRange && fighter.actionTick <= spec.activeRange[1]);
  }

  private applyRepress(
    idx: 0 | 1,
    rawBits: Input,
    freshBits: Input,
    fighter?: FighterState,
  ): Input {
    const prevBits = fighter ? fighter.prevInput : this.lastEmitted[idx];
    const inPreWindow = this.isInCancelPreWindow(fighter);

    // If a fresh attack press arrived while still in jab1/jab2 active ticks, hold it for the first recovery tick
    if (inPreWindow && ((freshBits | this.pendingRepress[idx]) & INPUT_ATTACK) !== 0) {
      this.pendingRepress[idx] |= INPUT_ATTACK;
      const out = rawBits & ~INPUT_ATTACK;
      this.lastEmitted[idx] = out;
      return out;
    }

    if (this.pendingRepress[idx] !== 0) {
      const pending = this.pendingRepress[idx];
      // Ensure 1 tick of release before rising edge if prevBits still had the bit
      const stillHeldInSim = pending & prevBits & ACTION_REPRESS_MASK;
      if (stillHeldInSim !== 0) {
        const out = rawBits & ~stillHeldInSim;
        this.lastEmitted[idx] = out;
        return out;
      }
      const out = rawBits | pending;
      this.pendingRepress[idx] = 0;
      this.lastEmitted[idx] = out;
      return out;
    }

    const needsGap = freshBits & prevBits & ACTION_REPRESS_MASK;
    if (needsGap !== 0) {
      const out = rawBits & ~needsGap;
      this.pendingRepress[idx] = needsGap;
      this.lastEmitted[idx] = out;
      return out;
    }
    this.lastEmitted[idx] = rawBits;
    return rawBits;
  }

  readPlayerInputs(
    mode: GameMode,
    fighters?: readonly [FighterState, FighterState],
  ): [Input, Input] {
    const rawA = mode === 'cpu' ? this.readArrowsJKL('active') : this.readWasdFGH('active');
    const rawB = mode === 'cpu' ? 0 : this.readArrowsJKL('active');
    const freshA = mode === 'cpu' ? this.readArrowsJKL('fresh') : this.readWasdFGH('fresh');
    const freshB = mode === 'cpu' ? 0 : this.readArrowsJKL('fresh');
    this.latched.clear();
    this.freshPress.clear();
    return [
      this.applyRepress(0, rawA, freshA, fighters?.[0]),
      this.applyRepress(1, rawB, freshB, fighters?.[1]),
    ];
  }
}
