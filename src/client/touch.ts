import {
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
  TICKS_PER_SECOND,
  getSpecial,
} from '../sim/index.ts';
import type { Facing, FighterState, Input } from '../sim/index.ts';

const ACTION_BIT_MAP: Record<string, Input> = {
  attack: INPUT_ATTACK,
  jump: INPUT_JUMP,
  defend: INPUT_DEFEND,
};

const DEADZONE_RATIO = 0.22;
const RUN_THRESHOLD_RATIO = 0.82;

export function computeJoystickBits(
  dx: number,
  dy: number,
  maxRadius: number,
): { bits: Input; runDir: -1 | 0 | 1 } {
  const dist = Math.hypot(dx, dy);
  if (maxRadius <= 0 || dist < maxRadius * DEADZONE_RATIO) {
    return { bits: 0, runDir: 0 };
  }

  // 8-way direction sectors (each 45 degrees)
  const angle = Math.atan2(dy, dx); // -PI..PI, 0=right, PI/2=down
  const sector = Math.round(angle / (Math.PI / 4));
  let bits: Input = 0;

  if (sector === 0) bits = INPUT_RIGHT;
  else if (sector === 1) bits = INPUT_RIGHT | INPUT_DOWN;
  else if (sector === 2) bits = INPUT_DOWN;
  else if (sector === 3) bits = INPUT_LEFT | INPUT_DOWN;
  else if (sector === 4 || sector === -4) bits = INPUT_LEFT;
  else if (sector === -3) bits = INPUT_LEFT | INPUT_UP;
  else if (sector === -2) bits = INPUT_UP;
  else if (sector === -1) bits = INPUT_RIGHT | INPUT_UP;

  let runDir: -1 | 0 | 1 = 0;
  if (Math.abs(dx) >= maxRadius * RUN_THRESHOLD_RATIO && Math.abs(dy) < Math.abs(dx) * 0.7) {
    runDir = dx > 0 ? 1 : -1;
  }

  return { bits, runDir };
}

/**
 * Multi-touch virtual controller:
 * - Left: 8-way virtual joystick with deadzone, drag-to-switch, and push-to-edge / double-flick run.
 * - Right: Large Attack (>=72px), Jump, Defend, and 3 one-tap Special buttons that emit
 *   the exact existing Defend+Dir+Attack sequence so sim & server replay remain unchanged.
 */
export class TouchInput {
  private readonly activeButtons = new Map<number, { bit: Input; el: HTMLElement }>();
  private joystickPointerId: number | null = null;
  private joystickBase: HTMLElement | null = null;
  private joystickKnob: HTMLElement | null = null;
  private joystickBits: Input = 0;
  private lastRunDir: -1 | 0 | 1 = 0;
  private runPulseQueue: Input[] = [];
  private specialPulseQueue: Array<0 | 1 | 2> = [];
  private specialBtns: Array<HTMLElement | null> = [null, null, null];

  bindContainer(container: HTMLElement): void {
    this.joystickBase = container.querySelector<HTMLElement>('#joystick-base');
    this.joystickKnob = container.querySelector<HTMLElement>('#joystick-knob');
    this.specialBtns = [
      container.querySelector<HTMLElement>('[data-special-idx="0"]'),
      container.querySelector<HTMLElement>('[data-special-idx="1"]'),
      container.querySelector<HTMLElement>('[data-special-idx="2"]'),
    ];

    if (this.joystickBase) {
      const base = this.joystickBase;
      const updateFromPointer = (clientX: number, clientY: number): void => {
        const rect = base.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const maxR = Math.max(20, rect.width / 2 - 14);
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxR) {
          dx = (dx / dist) * maxR;
          dy = (dy / dist) * maxR;
        }
        if (this.joystickKnob) {
          this.joystickKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
        }

        const { bits, runDir } = computeJoystickBits(dx, dy, maxR);
        this.joystickBits = bits;

        // When pushing all the way to left/right edge, inject a clean double-tap pulse to trigger sim run
        if (runDir !== 0 && runDir !== this.lastRunDir) {
          const dirBit = runDir === 1 ? INPUT_RIGHT : INPUT_LEFT;
          this.runPulseQueue = [dirBit, 0, dirBit];
        }
        this.lastRunDir = runDir;
      };

      base.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (this.joystickPointerId !== null) return;
        this.joystickPointerId = e.pointerId;
        try {
          base.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events
        }
        base.classList.add('pressed');
        updateFromPointer(e.clientX, e.clientY);
      });

      base.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.joystickPointerId) return;
        e.preventDefault();
        updateFromPointer(e.clientX, e.clientY);
      });

      const releaseStick = (e: PointerEvent): void => {
        if (e.pointerId !== this.joystickPointerId) return;
        this.joystickPointerId = null;
        this.joystickBits = 0;
        this.lastRunDir = 0;
        this.runPulseQueue = [];
        base.classList.remove('pressed');
        if (this.joystickKnob) {
          this.joystickKnob.style.transform = 'translate(0px, 0px)';
        }
      };

      base.addEventListener('pointerup', releaseStick);
      base.addEventListener('pointercancel', releaseStick);
      base.addEventListener('lostpointercapture', releaseStick);
    }

    // Bind standard action buttons (attack, jump, defend)
    const buttons = container.querySelectorAll<HTMLElement>('[data-touch-btn]');
    buttons.forEach((btn) => {
      const key = btn.dataset.touchBtn ?? '';
      const bit = ACTION_BIT_MAP[key];
      if (!bit) return;

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events
        }
        this.activeButtons.set(e.pointerId, { bit, el: btn });
        btn.classList.add('pressed');
      });

      const release = (e: PointerEvent): void => {
        const entry = this.activeButtons.get(e.pointerId);
        if (entry) {
          this.activeButtons.delete(e.pointerId);
          entry.el.classList.remove('pressed');
        }
      };

      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    });

    // Bind 3 one-tap special buttons
    this.specialBtns.forEach((btn, idx) => {
      if (!btn) return;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.classList.add('pressed');
        this.specialPulseQueue.push(idx as 0 | 1 | 2);
      });
      const release = (): void => {
        btn.classList.remove('pressed');
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('pointerleave', release);
    });

    window.addEventListener('blur', () => this.clear());
  }

  updateSpecialLabels(fighter: FighterState): void {
    for (let i = 0; i < 3; i += 1) {
      const btn = this.specialBtns[i];
      if (!btn) continue;
      const slot = fighter.moves[i]!;
      const sp = getSpecial(fighter.characterId, slot);
      const cd = fighter.cooldowns[i]!;
      const nameEl = btn.querySelector('.sp-name');
      const cdEl = btn.querySelector('.sp-cd');
      if (nameEl) nameEl.textContent = sp.name;
      if (cdEl) {
        cdEl.textContent = cd > 0 ? `${(cd / TICKS_PER_SECOND).toFixed(1)}s` : 'OK';
      }
      btn.classList.toggle('on-cd', cd > 0);
    }
  }

  clear(): void {
    this.joystickPointerId = null;
    this.joystickBits = 0;
    this.lastRunDir = 0;
    this.runPulseQueue = [];
    this.specialPulseQueue = [];
    for (const entry of this.activeButtons.values()) {
      entry.el.classList.remove('pressed');
    }
    this.activeButtons.clear();
    this.joystickBase?.classList.remove('pressed');
    if (this.joystickKnob) {
      this.joystickKnob.style.transform = 'translate(0px, 0px)';
    }
  }

  readInput(facing: Facing = 1): Input {
    // One-tap special button emits exact Defend + Dir + Attack input for 1 tick
    if (this.specialPulseQueue.length > 0) {
      const idx = this.specialPulseQueue.shift()!;
      const dirBit =
        idx === 0 ? (facing === 1 ? INPUT_RIGHT : INPUT_LEFT) : idx === 1 ? INPUT_UP : INPUT_DOWN;
      return INPUT_DEFEND | dirBit | INPUT_ATTACK;
    }

    let bits: Input = this.joystickBits;
    if (this.runPulseQueue.length > 0) {
      const pulse = this.runPulseQueue.shift()!;
      bits = (bits & ~(INPUT_LEFT | INPUT_RIGHT)) | pulse;
    }
    for (const entry of this.activeButtons.values()) {
      bits |= entry.bit;
    }
    return bits;
  }
}
