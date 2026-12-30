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

/**
 * Multi-touch on-screen virtual controller.
 * Tracks active pointerIds per button so simultaneous presses (e.g. Defend+Forward+Attack)
 * and double-tap Left/Right to run work reliably on mobile screens.
 */
export class TouchInput {
  private readonly activePointers = new Map<number, Input>();

  bindContainer(container: HTMLElement): void {
    const buttons = container.querySelectorAll<HTMLElement>('[data-touch-btn]');
    buttons.forEach((btn) => {
      const key = btn.dataset.touchBtn ?? '';
      const bit = BUTTON_BIT_MAP[key];
      if (!bit) return;

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture(e.pointerId);
        this.activePointers.set(e.pointerId, bit);
        btn.classList.add('pressed');
      });

      const release = (e: PointerEvent): void => {
        if (this.activePointers.has(e.pointerId)) {
          this.activePointers.delete(e.pointerId);
        }
        btn.classList.remove('pressed');
      };

      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    });

    window.addEventListener('blur', () => this.clear());
  }

  clear(): void {
    this.activePointers.clear();
  }

  readInput(): Input {
    let bits: Input = 0;
    for (const bit of this.activePointers.values()) {
      bits |= bit;
    }
    return bits;
  }
}
