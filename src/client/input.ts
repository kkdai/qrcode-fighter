import {
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
} from '../sim/index.ts';
import type { Input } from '../sim/index.ts';

export type GameMode = 'cpu' | 'pvp';

const BLOCKED_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Space',
]);

export class KeyboardInput {
  private readonly held = new Set<string>();
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(target: Window = window) {
    this.onKeyDown = (e: KeyboardEvent) => {
      if (BLOCKED_KEYS.has(e.code)) {
        e.preventDefault();
      }
      this.held.add(e.code);
    };
    this.onKeyUp = (e: KeyboardEvent) => {
      this.held.delete(e.code);
    };
    this.onBlur = () => {
      this.held.clear();
    };

    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
  }

  clear(): void {
    this.held.clear();
  }

  private readArrowsJKL(): Input {
    let bits: Input = 0;
    if (this.held.has('ArrowLeft')) bits |= INPUT_LEFT;
    if (this.held.has('ArrowRight')) bits |= INPUT_RIGHT;
    if (this.held.has('ArrowUp')) bits |= INPUT_UP;
    if (this.held.has('ArrowDown')) bits |= INPUT_DOWN;
    if (this.held.has('KeyJ')) bits |= INPUT_ATTACK;
    if (this.held.has('KeyK')) bits |= INPUT_JUMP;
    if (this.held.has('KeyL')) bits |= INPUT_DEFEND;
    return bits;
  }

  private readWasdFGH(): Input {
    let bits: Input = 0;
    if (this.held.has('KeyA')) bits |= INPUT_LEFT;
    if (this.held.has('KeyD')) bits |= INPUT_RIGHT;
    if (this.held.has('KeyW')) bits |= INPUT_UP;
    if (this.held.has('KeyS')) bits |= INPUT_DOWN;
    if (this.held.has('KeyF')) bits |= INPUT_ATTACK;
    if (this.held.has('KeyG')) bits |= INPUT_JUMP;
    if (this.held.has('KeyH')) bits |= INPUT_DEFEND;
    return bits;
  }

  readPlayerInputs(mode: GameMode): [Input, Input] {
    if (mode === 'cpu') {
      return [this.readArrowsJKL(), 0];
    }
    return [this.readWasdFGH(), this.readArrowsJKL()];
  }
}
