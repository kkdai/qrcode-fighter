import { getMoveTier } from '../gen/registry.ts';
import {
  ACTIONS,
  INPUT_ATTACK,
  INPUT_DEFEND,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
  TICKS_PER_SECOND,
  getUsableSpecials,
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
  private pendingSpecial: { idx: 0 | 1 | 2; ttl: number } | null = null;
  private latchedButtons: Input = 0;
  private freshButtons: Input = 0;
  private pendingRepressButtons: Input = 0;
  private lastEmittedInput: Input = 0;
  private specialBtns: Array<HTMLElement | null> = [null, null, null];
  private lastSpecialCooldowns: [number, number, number] = [0, 0, 0];

  /** Latches a brief button press so inputs tapped during hitstop are delivered on the next sim tick. */
  tapButton(bit: Input): void {
    this.latchedButtons |= bit;
    this.freshButtons |= bit;
  }

  /** Updates joystick state from local (dx, dy) relative to stick center; also usable in tests. */
  setJoystickOffset(dx: number, dy: number, maxR: number): void {
    const { bits, runDir } = computeJoystickBits(dx, dy, maxR);
    this.joystickBits = bits;
    // Inject [0, dir, 0, dir] so sim always sees two fresh rising edges within DOUBLE_TAP_WINDOW,
    // even if the player was already walking in that direction for > 0.2s.
    if (runDir !== 0 && runDir !== this.lastRunDir) {
      const dirBit = runDir === 1 ? INPUT_RIGHT : INPUT_LEFT;
      this.runPulseQueue = [0, dirBit, 0, dirBit];
    }
    this.lastRunDir = runDir;
  }

  triggerSpecial(idx: 0 | 1 | 2): void {
    this.pendingSpecial = { idx, ttl: 18 };
  }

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

        this.setJoystickOffset(dx, dy, maxR);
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
        this.latchedButtons |= bit;
        this.freshButtons |= bit;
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
        this.triggerSpecial(idx as 0 | 1 | 2);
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

  updateSpecialLabels(fighter: FighterState, singleSpecial?: boolean): void {
    const usable = getUsableSpecials(fighter, singleSpecial);
    for (let i = 0; i < this.specialBtns.length; i += 1) {
      const btn = this.specialBtns[i];
      if (!btn) continue;
      const item = usable[i];
      if (!item) {
        btn.style.display = 'none';
        continue;
      }
      btn.style.display = '';
      const slotWrap = btn.closest('.skill-slot-wrap');
      const nameEl = (slotWrap ?? btn).querySelector<HTMLElement>('.sp-name');
      const cdEl = btn.querySelector<HTMLElement>('.sp-cd');
      const fillEl = btn.querySelector<HTMLElement>('.sp-cd-fill');
      const iconEl = btn.querySelector<HTMLElement>('.skill-btn-icon');
      const fallbackEl = btn.querySelector<HTMLElement>('.skill-btn-fallback');

      if (nameEl) nameEl.textContent = item.spec.name;
      if (fallbackEl) fallbackEl.textContent = item.spec.name.slice(0, 2);

      if (iconEl) {
        const xPct = (item.slot / 5) * 100;
        const yPct = (fighter.characterId / 6) * 100;
        iconEl.style.backgroundPosition = `${xPct}% ${yPct}%`;
      }

      const maxCdTicks = Math.max(1, Math.round(item.spec.cooldownSec * TICKS_PER_SECOND));
      const onCd = item.cooldown > 0;
      const prevCd = this.lastSpecialCooldowns[i] ?? 0;
      this.lastSpecialCooldowns[i] = item.cooldown;

      if (cdEl) {
        cdEl.textContent = onCd ? `${(item.cooldown / TICKS_PER_SECOND).toFixed(1)}s` : '';
      }
      if (fillEl) {
        const progressPct = onCd
          ? Math.max(0, Math.min(100, Math.round((1 - item.cooldown / maxCdTicks) * 100)))
          : 100;
        fillEl.style.height = onCd ? `${progressPct}%` : '0%';
      }

      btn.classList.toggle('on-cd', onCd);
      btn.classList.toggle('sp-ready', !onCd);
      btn.classList.toggle('sp-elite', getMoveTier(fighter.characterId, item.slot) === 'elite');

      if (prevCd > 0 && !onCd) {
        btn.classList.remove('sp-ready-flash');
        // Force reflow so one-shot CSS flash animation replays cleanly
        void btn.offsetWidth;
        btn.classList.add('sp-ready-flash');
      }
    }
  }

  clear(): void {
    this.joystickPointerId = null;
    this.joystickBits = 0;
    this.lastRunDir = 0;
    this.runPulseQueue = [];
    this.pendingSpecial = null;
    this.latchedButtons = 0;
    this.freshButtons = 0;
    this.pendingRepressButtons = 0;
    this.lastEmittedInput = 0;
    this.lastSpecialCooldowns = [0, 0, 0];
    for (const entry of this.activeButtons.values()) {
      entry.el.classList.remove('pressed');
    }
    this.activeButtons.clear();
    this.joystickBase?.classList.remove('pressed');
    if (this.joystickKnob) {
      this.joystickKnob.style.transform = 'translate(0px, 0px)';
    }
  }

  readInput(
    facing: Facing = 1,
    fighter?: FighterState,
    externalHeldBits: Input = 0,
    singleSpecial?: boolean,
  ): Input {
    let bits: Input = this.joystickBits | externalHeldBits | this.latchedButtons;
    const fresh = this.freshButtons;
    this.latchedButtons = 0;
    this.freshButtons = 0;
    if (this.runPulseQueue.length > 0) {
      const pulse = this.runPulseQueue.shift()!;
      bits = (bits & ~(INPUT_LEFT | INPUT_RIGHT)) | pulse;
    }
    for (const entry of this.activeButtons.values()) {
      bits |= entry.bit;
    }

    const actionMask = INPUT_ATTACK | INPUT_JUMP | INPUT_DEFEND;
    const prevBits = fighter ? fighter.prevInput : this.lastEmittedInput;
    const spec = fighter ? ACTIONS[fighter.action] : null;
    const inPreWindow = Boolean(
      fighter && spec?.recoveryCancelTo && spec.activeRange && fighter.actionTick <= spec.activeRange[1],
    );

    if (inPreWindow && ((fresh | this.pendingRepressButtons) & INPUT_ATTACK) !== 0) {
      this.pendingRepressButtons |= INPUT_ATTACK;
      bits &= ~INPUT_ATTACK;
    } else if (this.pendingRepressButtons !== 0) {
      const stillHeld = this.pendingRepressButtons & prevBits & actionMask;
      if (stillHeld !== 0) {
        bits &= ~stillHeld;
      } else {
        bits |= this.pendingRepressButtons;
        this.pendingRepressButtons = 0;
      }
    } else {
      const needsGap = fresh & prevBits & actionMask;
      if (needsGap !== 0) {
        bits &= ~needsGap;
        this.pendingRepressButtons = needsGap;
      }
    }

    if (this.pendingSpecial !== null) {
      const { idx } = this.pendingSpecial;
      const usable = fighter ? getUsableSpecials(fighter, singleSpecial) : [];
      const cdIdx = singleSpecial ? (usable[0]?.equippedIdx ?? idx) : idx;
      if (fighter && fighter.cooldowns[cdIdx]! > 0) {
        this.pendingSpecial = null;
      } else {
        const prevIn = fighter ? fighter.prevInput : this.lastEmittedInput;
        const canAct =
          !fighter ||
          fighter.action === 'idle' ||
          fighter.action === 'walk' ||
          fighter.action === 'run' ||
          fighter.action === 'defend';

        if (canAct && (prevIn & INPUT_ATTACK) === 0) {
          const specialInput = singleSpecial
            ? INPUT_DEFEND | INPUT_ATTACK
            : INPUT_DEFEND |
              (idx === 0
                ? facing === 1
                  ? INPUT_RIGHT
                  : INPUT_LEFT
                : idx === 1
                  ? INPUT_UP
                  : INPUT_DOWN) |
              INPUT_ATTACK;
          this.pendingSpecial = null;
          this.lastEmittedInput = specialInput;
          return specialInput;
        }

        // Wait until actionable and ensure Attack is released for at least 1 tick
        // so parseSpecialCommand sees a clean rising edge on INPUT_ATTACK.
        this.pendingSpecial.ttl -= 1;
        if (this.pendingSpecial.ttl <= 0) {
          this.pendingSpecial = null;
        }
        bits &= ~INPUT_ATTACK;
      }
    }

    this.lastEmittedInput = bits;
    return bits;
  }
}
