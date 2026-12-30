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

const BUTTON_BIT_MAP: Record<string, Input> = {
  left: INPUT_LEFT,
  right: INPUT_RIGHT,
  up: INPUT_UP,
  down: INPUT_DOWN,
  attack: INPUT_ATTACK,
  jump: INPUT_JUMP,
  defend: INPUT_DEFEND,
};

const DPAD_KEYS = new Set(['left', 'right', 'up', 'down']);

type ActivePointer = {
  bit: Input;
  el: HTMLElement | null;
  isDpad: boolean;
};

/**
 * Multi-touch on-screen virtual controller.
 * - Supports simultaneous D-pad + Attack/Jump/Defend touches (e.g. Defend+Forward+Attack).
 * - Supports sliding finger across D-pad buttons to switch direction seamlessly.
 */
export class TouchInput {
  private readonly activePointers = new Map<number, ActivePointer>();
  private container: HTMLElement | null = null;

  private refreshPressedClasses(): void {
    if (!this.container) return;
    const activeEls = new Set<HTMLElement>();
    for (const p of this.activePointers.values()) {
      if (p.el) activeEls.add(p.el);
    }
    const buttons = this.container.querySelectorAll<HTMLElement>('[data-touch-btn]');
    buttons.forEach((btn) => {
      btn.classList.toggle('pressed', activeEls.has(btn));
    });
  }

  bindContainer(container: HTMLElement): void {
    this.container = container;
    const buttons = container.querySelectorAll<HTMLElement>('[data-touch-btn]');

    buttons.forEach((btn) => {
      const key = btn.dataset.touchBtn ?? '';
      const bit = BUTTON_BIT_MAP[key];
      if (!bit) return;
      const isDpad = DPAD_KEYS.has(key);

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic PointerEvents without active pointer capture
        }
        this.activePointers.set(e.pointerId, { bit, el: btn, isDpad });
        this.refreshPressedClasses();
      });

      btn.addEventListener('pointermove', (e) => {
        const entry = this.activePointers.get(e.pointerId);
        if (!entry || !entry.isDpad) return;
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const targetBtn = under?.closest<HTMLElement>('[data-touch-btn]') ?? null;
        const targetKey = targetBtn?.dataset.touchBtn ?? '';
        if (targetBtn && DPAD_KEYS.has(targetKey)) {
          const newBit = BUTTON_BIT_MAP[targetKey] ?? 0;
          if (entry.bit !== newBit || entry.el !== targetBtn) {
            entry.bit = newBit;
            entry.el = targetBtn;
            this.refreshPressedClasses();
          }
        } else if (entry.bit !== 0) {
          entry.bit = 0;
          entry.el = null;
          this.refreshPressedClasses();
        }
      });

      const release = (e: PointerEvent): void => {
        if (this.activePointers.delete(e.pointerId)) {
          this.refreshPressedClasses();
        }
      };

      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    });

    window.addEventListener('blur', () => this.clear());
  }

  clear(): void {
    this.activePointers.clear();
    this.refreshPressedClasses();
  }

  readInput(): Input {
    let bits: Input = 0;
    for (const p of this.activePointers.values()) {
      bits |= p.bit;
    }
    return bits;
  }
}
