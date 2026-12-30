import { CHARACTERS, PALETTE_COUNT } from '../gen/registry.ts';
import type { CharacterId, MoveSlot, PaletteId } from '../gen/types.ts';
import { getSpecial } from '../sim/index.ts';
import { getSheetRenderScale, loadCharacterSprite } from './sprites.ts';
import type { LoadedSpriteSheet } from './sprites.ts';

const ACTION_ORDER = [
  'idle',
  'walk',
  'run',
  'jump',
  'punch',
  'runAttack',
  'airAttack',
  'defend',
  'hurt',
  'fall',
  'getup',
  'ko',
  'special0',
  'special1',
  'special2',
  'special3',
  'special4',
  'special5',
] as const;

function main(): void {
  const charSelect = document.getElementById('char-select') as HTMLSelectElement;
  const paletteSelect = document.getElementById('palette-select') as HTMLSelectElement;
  const flipCheck = document.getElementById('flip-check') as HTMLInputElement;
  const playAllBtn = document.getElementById('play-all-btn') as HTMLButtonElement;
  const actionList = document.getElementById('action-list') as HTMLDivElement;
  const info = document.getElementById('info') as HTMLDivElement;
  const canvas = document.getElementById('preview') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  for (const id of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
    const opt = document.createElement('option');
    opt.value = String(id);
    opt.textContent = `${CHARACTERS[id].name} (${CHARACTERS[id].code})`;
    charSelect.appendChild(opt);
  }
  for (let p = 0; p < PALETTE_COUNT; p += 1) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `配色 #${p}`;
    paletteSelect.appendChild(opt);
  }

  let charId: CharacterId = 0;
  let paletteId: PaletteId = 0;
  let currentAction: string = 'idle';
  let autoCycle = false;
  let tick = 0;
  let sheet: LoadedSpriteSheet | null = null;

  const renderActionButtons = (): void => {
    actionList.innerHTML = '';
    for (const act of ACTION_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      if (act.startsWith('special')) {
        const slot = Number(act.slice('special'.length)) as MoveSlot;
        const sp = getSpecial(charId, slot);
        btn.textContent = `特技${slot}: ${sp.name}`;
      } else {
        btn.textContent = act;
      }
      if (act === currentAction) btn.classList.add('active');
      btn.addEventListener('click', () => {
        autoCycle = false;
        playAllBtn.textContent = '自動輪播全部動作';
        currentAction = act;
        tick = 0;
        renderActionButtons();
      });
      actionList.appendChild(btn);
    }
  };

  const reload = async (): Promise<void> => {
    sheet = await loadCharacterSprite(charId, paletteId);
    renderActionButtons();
  };

  charSelect.addEventListener('change', () => {
    charId = Number(charSelect.value) as CharacterId;
    void reload();
  });
  paletteSelect.addEventListener('change', () => {
    paletteId = Number(paletteSelect.value) as PaletteId;
    void reload();
  });
  playAllBtn.addEventListener('click', () => {
    autoCycle = !autoCycle;
    playAllBtn.textContent = autoCycle ? '停止輪播' : '自動輪播全部動作';
    tick = 0;
  });

  void reload();

  const loop = (): void => {
    tick += 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw floor & anchor crosshair
    ctx.fillStyle = '#252d3d';
    ctx.fillRect(0, 240, canvas.width, 48);
    ctx.strokeStyle = '#475569';
    ctx.beginPath();
    ctx.moveTo(0, 264);
    ctx.lineTo(canvas.width, 264);
    ctx.stroke();

    if (sheet) {
      const actMeta = sheet.meta.actions[currentAction] ?? sheet.meta.actions.idle!;
      const dur = Math.max(1, actMeta.duration);
      const frameIdx = Math.floor(tick / dur) % actMeta.frames.length;
      const rect = actMeta.frames[frameIdx]!;

      if (autoCycle && tick >= actMeta.frames.length * dur * 2) {
        const nextIdx = (ACTION_ORDER.indexOf(currentAction as (typeof ACTION_ORDER)[number]) + 1) % ACTION_ORDER.length;
        currentAction = ACTION_ORDER[nextIdx]!;
        tick = 0;
        renderActionButtons();
      }

      ctx.save();
      ctx.translate(144, 264);
      if (flipCheck.checked) ctx.scale(-1, 1);
      const scale = 2.5 * (getSheetRenderScale(sheet.meta) / 1.2);
      ctx.drawImage(
        sheet.canvas,
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        -actMeta.anchor[0] * scale,
        -actMeta.anchor[1] * scale,
        rect.w * scale,
        rect.h * scale,
      );
      ctx.restore();

      info.textContent = `${CHARACTERS[charId].name} · ${currentAction} · Frame ${frameIdx + 1}/${actMeta.frames.length}`;
    }

    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

main();
