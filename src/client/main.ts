import { statsAtLevel, xpToNext } from '../gen/growth.ts';
import { CHARACTERS, GROWTHS, MAX_LEVEL } from '../gen/registry.ts';
import type { OwnedFighter } from '../gen/types.ts';
import {
  TICKS_PER_SECOND,
  cpuInput,
  createMatch,
  getSpecial,
  step,
} from '../sim/index.ts';
import type { Input, MatchState } from '../sim/index.ts';
import type { BattleOutcome, FighterSource } from './fighterSource.ts';
import { KeyboardInput } from './input.ts';
import type { GameMode } from './input.ts';
import { renderMatch } from './render.ts';
import type { RenderAssets } from './render.ts';
import {
  CameraQrScanner,
  decodeQrFromImageFile,
  hashQrPayload,
} from './scanner.ts';
import { ApiClientError, ServerFighterSource } from './serverFighterSource.ts';
import { loadCharacterSprite, loadEffects } from './sprites.ts';
import { TouchInput } from './touch.ts';

type ViewId = 'home' | 'scan' | 'battle';
type LevelRule = 'free' | 'fair';

const FIXED_DT_MS = 1000 / TICKS_PER_SECOND;
const MAX_FRAME_DT_MS = 100;

function drawFighterThumb(canvas: HTMLCanvasElement, fighter: OwnedFighter, scale: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  void loadCharacterSprite(fighter.characterId, fighter.paletteId).then((sheet) => {
    const act = sheet.meta.actions.idle;
    const rect = act?.frames[0];
    if (!act || !rect) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      sheet.canvas,
      rect.x,
      rect.y,
      rect.w,
      rect.h,
      canvas.width / 2 - act.anchor[0] * scale,
      canvas.height - 12 - act.anchor[1] * scale,
      rect.w * scale,
      rect.h * scale,
    );
  });
}

async function createFighterSource(
  onStorageError: (msg: string) => void,
): Promise<{
  source: FighterSource;
  serverSource: ServerFighterSource | null;
}> {
  // Dev-only local mode (?local=1); tree-shaken completely in production builds so no dev secret is bundled
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('local') === '1') {
    const { LocalFighterSource } = await import('./fighterSource.ts');
    return {
      source: new LocalFighterSource(undefined, undefined, undefined, onStorageError),
      serverSource: null,
    };
  }
  const serverSource = new ServerFighterSource('', undefined, undefined, onStorageError);
  return { source: serverSource, serverSource };
}

async function main(): Promise<void> {
  const storageWarning = document.getElementById('storage-warning') as HTMLElement;
  const showStorageWarning = (msg: string): void => {
    storageWarning.textContent = msg;
    storageWarning.style.display = 'block';
  };

  const { source, serverSource } = await createFighterSource(showStorageWarning);

  // Navigation & Views
  const balanceBadge = document.getElementById('balance-badge') as HTMLElement;
  const authExpiredBanner = document.getElementById('auth-expired-banner') as HTMLElement;
  const btnAuthResetAsk = document.getElementById('btn-auth-reset-ask') as HTMLButtonElement;
  const authResetConfirm = document.getElementById('auth-reset-confirm') as HTMLElement;
  const btnAuthResetYes = document.getElementById('btn-auth-reset-yes') as HTMLButtonElement;
  const btnAuthResetNo = document.getElementById('btn-auth-reset-no') as HTMLButtonElement;
  const networkBanner = document.getElementById('network-banner') as HTMLElement;
  const networkBannerMsg = document.getElementById('network-banner-msg') as HTMLElement;
  const btnRetrySync = document.getElementById('btn-retry-sync') as HTMLButtonElement;

  const navBtns: Record<ViewId, HTMLButtonElement> = {
    home: document.getElementById('nav-home') as HTMLButtonElement,
    scan: document.getElementById('nav-scan') as HTMLButtonElement,
    battle: document.getElementById('nav-battle') as HTMLButtonElement,
  };
  const views: Record<ViewId, HTMLElement> = {
    home: document.getElementById('view-home') as HTMLElement,
    scan: document.getElementById('view-scan') as HTMLElement,
    battle: document.getElementById('view-battle') as HTMLElement,
  };

  // Home / Collection elements
  const emptyGuide = document.getElementById('empty-guide') as HTMLElement;
  const emptyScanBtn = document.getElementById('empty-scan-btn') as HTMLButtonElement;
  const homeScanBtn = document.getElementById('home-scan-btn') as HTMLButtonElement;
  const collectionSection = document.getElementById('collection-section') as HTMLElement;
  const collectionCount = document.getElementById('collection-count') as HTMLElement;
  const collectionGrid = document.getElementById('collection-grid') as HTMLElement;

  // Detail elements
  const detailCard = document.getElementById('detail-card') as HTMLElement;
  const detailPreview = document.getElementById('detail-preview') as HTMLCanvasElement;
  const detailName = document.getElementById('detail-name') as HTMLElement;
  const detailMeta = document.getElementById('detail-meta') as HTMLElement;
  const detailStats = document.getElementById('detail-stats') as HTMLElement;
  const detailXpText = document.getElementById('detail-xp-text') as HTMLElement;
  const detailXpFill = document.getElementById('detail-xp-fill') as HTMLElement;
  const detailMoves = document.getElementById('detail-moves') as HTMLElement;
  const detailBattleBtn = document.getElementById('detail-battle-btn') as HTMLButtonElement;
  const detailDeleteBtn = document.getElementById('detail-delete-btn') as HTMLButtonElement;
  const detailDeleteConfirm = document.getElementById('detail-delete-confirm') as HTMLElement;
  const detailDeleteYes = document.getElementById('detail-delete-yes') as HTMLButtonElement;
  const detailDeleteNo = document.getElementById('detail-delete-no') as HTMLButtonElement;
  const btnExitBattle = document.getElementById('btn-exit-battle') as HTMLButtonElement;

  // Scanner elements
  const btnStartCam = document.getElementById('btn-start-cam') as HTMLButtonElement;
  const btnStopCam = document.getElementById('btn-stop-cam') as HTMLButtonElement;
  const inputQrFile = document.getElementById('input-qr-file') as HTMLInputElement;
  const scanVideo = document.getElementById('scan-video') as HTMLVideoElement;
  const devTextBox = document.getElementById('dev-text-box') as HTMLElement;
  const inputDevText = document.getElementById('input-dev-text') as HTMLInputElement;
  const btnDevScan = document.getElementById('btn-dev-scan') as HTMLButtonElement;
  const scanStatus = document.getElementById('scan-status') as HTMLElement;

  // Battle elements
  const modeSelect = document.getElementById('mode-select') as HTMLSelectElement;
  const ruleSelect = document.getElementById('rule-select') as HTMLSelectElement;
  const pickP1 = document.getElementById('pick-p1') as HTMLSelectElement;
  const pickP2Wrap = document.getElementById('pick-p2-wrap') as HTMLElement;
  const pickP2 = document.getElementById('pick-p2') as HTMLSelectElement;
  const btnStartMatch = document.getElementById('btn-start-match') as HTMLButtonElement;
  const battleSetupMsg = document.getElementById('battle-setup-msg') as HTMLElement;
  const arenaWrap = document.getElementById('arena-wrap') as HTMLElement;
  const canvas = document.getElementById('arena') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const touchControlsEl = document.getElementById('touch-controls') as HTMLElement;
  const controlsHint = document.getElementById('controls-hint') as HTMLElement;
  const settlementPanel = document.getElementById('settlement-panel') as HTMLElement;
  const settlementTitle = document.getElementById('settlement-title') as HTMLElement;
  const settlementDetail = document.getElementById('settlement-detail') as HTMLElement;
  const btnRematch = document.getElementById('btn-rematch') as HTMLButtonElement;
  const btnBackHome = document.getElementById('btn-back-home') as HTMLButtonElement;

  if (import.meta.env.DEV) {
    devTextBox.style.display = 'flex';
  }

  const cameraScanner = new CameraQrScanner(scanVideo);
  const keyboard = new KeyboardInput(window);
  const touch = new TouchInput();
  touch.bindContainer(touchControlsEl);

  let collection: OwnedFighter[] = [];
  let selectedId: string | null = null;
  let activeView: ViewId = 'home';

  let matchState: MatchState | null = null;
  let activeMode: GameMode = 'cpu';
  let activeP1Id: string | null = null;
  let activeServerMatchId: string | null = null;
  let recordedInputs: Input[] = [];
  let settledThisMatch = false;
  let matchSeed = 1;
  let lastFailedAction: (() => Promise<void>) | null = null;

  const assets: RenderAssets = {
    sheets: [null, null],
    effects: null,
  };
  void loadEffects().then((fx) => {
    assets.effects = fx;
  });

  function updateBalanceBadge(): void {
    const bal = serverSource?.getBalance();
    balanceBadge.textContent =
      bal !== null && bal !== undefined ? `剩餘掃描次數：${bal}` : '本機開發模式';
  }

  function showNetworkError(msg: string, retry?: () => Promise<void>, err?: unknown): void {
    if (err instanceof ApiClientError && err.status === 401 && serverSource) {
      authExpiredBanner.style.display = 'flex';
      networkBanner.style.display = 'none';
      return;
    }
    networkBannerMsg.textContent = msg;
    networkBanner.style.display = 'flex';
    lastFailedAction = retry ?? null;
    btnRetrySync.style.display = retry ? 'inline-block' : 'none';
  }

  function clearNetworkError(): void {
    networkBanner.style.display = 'none';
    authExpiredBanner.style.display = 'none';
    authResetConfirm.style.display = 'none';
    btnAuthResetAsk.style.display = 'inline-block';
    lastFailedAction = null;
  }

  function setScanStatus(msg: string, kind: 'normal' | 'ok' | 'error' = 'normal'): void {
    scanStatus.textContent = msg;
    scanStatus.className = `status-msg${kind === 'normal' ? '' : ` ${kind}`}`;
  }

  function stopCamera(): void {
    cameraScanner.stop();
    scanVideo.style.display = 'none';
    btnStartCam.style.display = 'inline-block';
    btnStopCam.style.display = 'none';
  }

  function setInBattleClass(active: boolean): void {
    document.body.classList.toggle('in-battle', active);
  }

  function resetDeleteConfirm(): void {
    detailDeleteConfirm.style.display = 'none';
    detailDeleteBtn.style.display = 'inline-block';
  }

  function switchView(next: ViewId): void {
    if (activeView === 'scan' && next !== 'scan') {
      stopCamera();
    }
    if (next !== 'battle') {
      setInBattleClass(false);
    }
    activeView = next;
    for (const id of ['home', 'scan', 'battle'] as ViewId[]) {
      views[id].classList.toggle('active', id === next);
      navBtns[id].classList.toggle('active', id === next);
    }
    if (next === 'battle') {
      syncBattlePickers();
    }
  }

  function renderDetail(f: OwnedFighter | null): void {
    resetDeleteConfirm();
    if (!f) {
      detailCard.style.display = 'none';
      return;
    }
    detailCard.style.display = 'block';
    const ch = CHARACTERS[f.characterId];
    const gr = GROWTHS[f.growthId];
    const st = statsAtLevel(f, f.level);
    const need = f.level < MAX_LEVEL ? xpToNext(f.level) : 0;

    drawFighterThumb(detailPreview, f, 1.5);
    detailName.textContent = `${ch.name} Lv.${f.level}`;
    detailMeta.textContent = `定位：${ch.role} ｜ 配色 #${f.paletteId} ｜ 成長：${gr.name} (${gr.curve}, +${gr.bonus.hp}%/+${gr.bonus.atk}%/+${gr.bonus.def}%)`;
    detailStats.textContent = `HP ${st.hp} / ATK ${st.atk} / DEF ${st.def}`;
    if (f.level >= MAX_LEVEL) {
      detailXpText.textContent = '已達最高等級 Lv.30';
      detailXpFill.style.width = '100%';
    } else {
      detailXpText.textContent = `經驗值：${f.xp} / ${need}`;
      detailXpFill.style.width = `${Math.min(100, Math.round((f.xp / need) * 100))}%`;
    }

    const cmds = ['防+前+攻', '防+上+攻', '防+下+攻'] as const;
    detailMoves.innerHTML = f.moves
      .map((slot, idx) => {
        const sp = getSpecial(f.characterId, slot);
        return `<div><strong>${cmds[idx]}</strong> ${sp.name}（${sp.kind}，冷卻 ${sp.cooldownSec}s）</div>`;
      })
      .join('');
  }

  function renderCollection(): void {
    collectionCount.textContent = String(collection.length);
    const empty = collection.length === 0;
    emptyGuide.style.display = empty ? 'flex' : 'none';
    collectionSection.style.display = empty ? 'none' : 'block';

    collectionGrid.innerHTML = '';
    for (const f of collection) {
      const ch = CHARACTERS[f.characterId];
      const need = f.level < MAX_LEVEL ? xpToNext(f.level) : 1;
      const pct = f.level >= MAX_LEVEL ? 100 : Math.min(100, Math.round((f.xp / need) * 100));

      const card = document.createElement('div');
      card.className = `fighter-card${f.id === selectedId ? ' selected' : ''}`;

      const thumb = document.createElement('canvas');
      thumb.width = 96;
      thumb.height = 96;
      drawFighterThumb(thumb, f, 0.95);

      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.style.fontSize = '14px';
      title.textContent = `${ch.name} Lv.${f.level}`;

      const sub = document.createElement('div');
      sub.style.fontSize = '12px';
      sub.style.color = '#94a3b8';
      sub.textContent = `色#${f.paletteId} · ${GROWTHS[f.growthId].name}`;

      const bar = document.createElement('div');
      bar.className = 'xp-bar';
      const fill = document.createElement('div');
      fill.className = 'xp-bar-fill';
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      card.append(thumb, title, sub, bar);
      card.addEventListener('click', () => {
        selectedId = f.id;
        renderCollection();
      });
      collectionGrid.appendChild(card);
    }

    const active = collection.find((f) => f.id === selectedId) ?? collection[0] ?? null;
    selectedId = active ? active.id : null;
    renderDetail(active);
  }

  function syncBattlePickers(): void {
    const mode = (modeSelect.value === 'pvp' ? 'pvp' : 'cpu') as GameMode;
    pickP2Wrap.style.display = mode === 'pvp' ? 'inline-flex' : 'none';

    const prev1 = pickP1.value || selectedId || '';
    const prev2 = pickP2.value || '';
    pickP1.innerHTML = '';
    pickP2.innerHTML = '';

    for (const f of collection) {
      const ch = CHARACTERS[f.characterId];
      const label = `${ch.name} Lv.${f.level} (色#${f.paletteId})`;
      const o1 = document.createElement('option');
      o1.value = f.id;
      o1.textContent = label;
      pickP1.appendChild(o1);

      const o2 = document.createElement('option');
      o2.value = f.id;
      o2.textContent = label;
      pickP2.appendChild(o2);
    }

    if (collection.some((f) => f.id === prev1)) pickP1.value = prev1;
    if (collection.some((f) => f.id === prev2)) {
      pickP2.value = prev2;
    } else if (collection.length > 1) {
      pickP2.value = collection[1]!.id;
    }

    const enough = collection.length >= 1;
    btnStartMatch.disabled = !enough;
    battleSetupMsg.textContent = enough ? '' : '請先至「掃描 QR」取得至少一名格鬥家才能開始對戰。';
  }

  async function refreshCollection(): Promise<void> {
    try {
      collection = await source.list();
      clearNetworkError();
      updateBalanceBadge();
      renderCollection();
      syncBattlePickers();
    } catch (err) {
      showNetworkError(
        `連線失敗：${err instanceof Error ? err.message : String(err)}`,
        refreshCollection,
        err,
      );
    }
  }

  async function handleScannedHash(hash: string): Promise<void> {
    try {
      const { fighter, isNew } = await source.scan(hash);
      selectedId = fighter.id;
      clearNetworkError();
      await refreshCollection();
      const ch = CHARACTERS[fighter.characterId];
      setScanStatus(
        isNew
          ? `獲得新格鬥家：${ch.name}（色#${fighter.paletteId}）！`
          : `此 QRCode 已記錄：${ch.name} Lv.${fighter.level}（未重複扣次）。`,
        'ok',
      );
      switchView('home');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setScanStatus(msg, 'error');
      showNetworkError(msg, () => handleScannedHash(hash), err);
    }
  }

  async function startBattle(): Promise<void> {
    const mode = (modeSelect.value === 'pvp' ? 'pvp' : 'cpu') as GameMode;
    const rule = (ruleSelect.value === 'fair' ? 'fair' : 'free') as LevelRule;
    const p1 = collection.find((f) => f.id === pickP1.value);
    if (!p1) {
      battleSetupMsg.textContent = '請先選擇 1P 格鬥家。';
      return;
    }

    activeMode = mode;
    activeP1Id = p1.id;
    activeServerMatchId = null;
    recordedInputs = [];
    settledThisMatch = false;
    settlementPanel.classList.remove('visible');
    battleSetupMsg.textContent = '';
    keyboard.clear();
    touch.clear();

    let p1Config = { fighter: p1, level: rule === 'fair' ? 15 : p1.level };
    let p2Config = { fighter: p1, level: rule === 'fair' ? 15 : p1.level };
    let seed = matchSeed;

    if (mode === 'pvp') {
      const p2 = collection.find((f) => f.id === pickP2.value) ?? p1;
      p2Config = { fighter: p2, level: rule === 'fair' ? 15 : p2.level };
    } else if (serverSource) {
      try {
        const started = await serverSource.startCpuMatch(p1.id, rule);
        clearNetworkError();
        activeServerMatchId = started.matchId;
        seed = started.seed;
        p1Config = { fighter: started.fighters[0].fighter as OwnedFighter, level: started.fighters[0].level };
        p2Config = { fighter: started.fighters[1].fighter as OwnedFighter, level: started.fighters[1].level };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        battleSetupMsg.textContent = msg;
        showNetworkError(msg, startBattle, err);
        return;
      }
    } else if (import.meta.env.DEV) {
      const { generateRandomCpuFighter } = await import('./fighterSource.ts');
      p2Config = {
        fighter: generateRandomCpuFighter(matchSeed * 997 + Date.now()) as OwnedFighter,
        level: p1Config.level,
      };
    }

    arenaWrap.style.display = 'flex';
    setInBattleClass(true);
    matchState = createMatch({
      fighters: [p1Config, p2Config],
      seed,
    });
    matchSeed += 1;

    controlsHint.textContent =
      mode === 'cpu'
        ? '1P：方向鍵/虛擬鍵移動（雙擊跑）、J 攻、K 跳、L 防；特技：防+前/上/下+攻'
        : '1P：WASD + F/G/H ｜ 2P：方向鍵 + J/K/L ｜ 特技：防+前/上/下+攻';

    assets.sheets = [null, null];
    void loadCharacterSprite(p1Config.fighter.characterId, p1Config.fighter.paletteId).then((s) => {
      assets.sheets[0] = s;
    });
    void loadCharacterSprite(p2Config.fighter.characterId, p2Config.fighter.paletteId).then((s) => {
      assets.sheets[1] = s;
    });
  }

  async function settleBattleIfNeeded(state: MatchState): Promise<void> {
    if (settledThisMatch || state.winner === null) return;
    settledThisMatch = true;
    settlementPanel.classList.add('visible');

    if (activeMode !== 'cpu' || !activeP1Id) {
      settlementTitle.textContent =
        state.winner === 0 ? '1P 獲勝！' : state.winner === 1 ? '2P 獲勝！' : '平手！';
      settlementDetail.textContent = '本機雙人對戰不計算經驗值。';
      return;
    }

    const outcome: BattleOutcome =
      state.winner === 0 ? 'win' : state.winner === 1 ? 'loss' : 'draw';
    const outcomeLabel = outcome === 'win' ? '勝利' : outcome === 'loss' ? '敗北' : '平手';

    let tooEarlyRetries = 0;
    const submitSettlement = async (): Promise<void> => {
      try {
        const res =
          serverSource && activeServerMatchId
            ? await serverSource.submitCpuMatchResult(activeServerMatchId, recordedInputs)
            : await source.recordBattleResult(activeP1Id!, outcome);

        clearNetworkError();
        await refreshCollection();
        settlementTitle.textContent = `${outcomeLabel}！獲得 +${res.gainedXp} EXP`;
        if (res.newLevel > res.oldLevel) {
          settlementDetail.textContent =
            `升級！Lv.${res.oldLevel} → Lv.${res.newLevel} ｜ ` +
            `HP ${res.oldStats.hp}→${res.newStats.hp}、` +
            `ATK ${res.oldStats.atk}→${res.newStats.atk}、` +
            `DEF ${res.oldStats.def}→${res.newStats.def}`;
        } else if (res.newLevel >= MAX_LEVEL) {
          settlementDetail.textContent = `已達最高等級 Lv.${MAX_LEVEL}。`;
        } else {
          settlementDetail.textContent = `目前 Lv.${res.newLevel}（EXP ${res.fighter.xp} / ${xpToNext(res.newLevel)}）`;
        }
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 425 && tooEarlyRetries < 2) {
          tooEarlyRetries += 1;
          settlementTitle.textContent = outcomeLabel;
          settlementDetail.textContent = '正在同步結算時間，稍後自動重試…';
          setTimeout(() => {
            void submitSettlement();
          }, 1500);
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        settlementTitle.textContent = outcomeLabel;
        settlementDetail.textContent = `經驗結算失敗：${msg}`;
        showNetworkError(`結算連線失敗：${msg}`, submitSettlement, err);
      }
    };

    await submitSettlement();
  }

  // Wire events
  btnAuthResetAsk.addEventListener('click', () => {
    btnAuthResetAsk.style.display = 'none';
    authResetConfirm.style.display = 'inline-flex';
  });
  btnAuthResetNo.addEventListener('click', () => {
    authResetConfirm.style.display = 'none';
    btnAuthResetAsk.style.display = 'inline-block';
  });
  btnAuthResetYes.addEventListener('click', () => {
    serverSource?.resetAuth();
    selectedId = null;
    clearNetworkError();
    void refreshCollection();
  });

  btnRetrySync.addEventListener('click', () => {
    if (lastFailedAction) void lastFailedAction();
  });

  navBtns.home.addEventListener('click', () => switchView('home'));
  navBtns.scan.addEventListener('click', () => switchView('scan'));
  navBtns.battle.addEventListener('click', () => switchView('battle'));
  emptyScanBtn.addEventListener('click', () => switchView('scan'));
  homeScanBtn.addEventListener('click', () => switchView('scan'));

  detailBattleBtn.addEventListener('click', () => {
    switchView('battle');
    if (selectedId) pickP1.value = selectedId;
  });

  detailDeleteBtn.addEventListener('click', () => {
    if (!selectedId) return;
    detailDeleteBtn.style.display = 'none';
    detailDeleteConfirm.style.display = 'inline-flex';
  });

  detailDeleteNo.addEventListener('click', () => {
    resetDeleteConfirm();
  });

  detailDeleteYes.addEventListener('click', async () => {
    if (!selectedId) return;
    try {
      await source.remove(selectedId);
      selectedId = null;
      resetDeleteConfirm();
      await refreshCollection();
    } catch (err) {
      resetDeleteConfirm();
      showNetworkError(err instanceof Error ? err.message : String(err));
    }
  });

  btnExitBattle.addEventListener('click', () => {
    matchState = null;
    arenaWrap.style.display = 'none';
    setInBattleClass(false);
  });

  btnStartCam.addEventListener('click', async () => {
    setScanStatus('正在啟動相機…');
    scanVideo.style.display = 'block';
    btnStartCam.style.display = 'none';
    btnStopCam.style.display = 'inline-block';
    try {
      await cameraScanner.start((hash) => {
        stopCamera();
        void handleScannedHash(hash);
      });
      setScanStatus('請將鏡頭對準 QRCode…');
    } catch (err) {
      stopCamera();
      setScanStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  });

  btnStopCam.addEventListener('click', () => {
    stopCamera();
    setScanStatus('已關閉相機。');
  });

  inputQrFile.addEventListener('change', async () => {
    const file = inputQrFile.files?.[0];
    inputQrFile.value = '';
    if (!file) return;
    setScanStatus('正在解析圖片中的 QRCode…');
    try {
      const decoded = await decodeQrFromImageFile(file);
      if (decoded === null) {
        setScanStatus('圖片中找不到 QRCode，請換一張更清晰的照片。', 'error');
        return;
      }
      const hash = hashQrPayload(decoded);
      await handleScannedHash(hash);
    } catch (err) {
      setScanStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  });

  btnDevScan.addEventListener('click', () => {
    const text = inputDevText.value;
    if (text.length === 0) {
      setScanStatus('請輸入至少 1 個字元。', 'error');
      return;
    }
    const hash = hashQrPayload(text);
    inputDevText.value = '';
    void handleScannedHash(hash);
  });

  modeSelect.addEventListener('change', () => syncBattlePickers());
  btnStartMatch.addEventListener('click', () => void startBattle());
  btnRematch.addEventListener('click', () => void startBattle());
  btnBackHome.addEventListener('click', () => {
    matchState = null;
    arenaWrap.style.display = 'none';
    setInBattleClass(false);
    switchView('home');
  });

  await refreshCollection();

  let lastTime = performance.now();
  let accumulator = 0;

  const loop = (now: number): void => {
    const frameDt = Math.min(MAX_FRAME_DT_MS, Math.max(0, now - lastTime));
    lastTime = now;
    accumulator += frameDt;

    while (accumulator >= FIXED_DT_MS) {
      if (activeView === 'battle' && matchState !== null) {
        if (matchState.winner === null) {
          const [kbA, kbB] = keyboard.readPlayerInputs(activeMode);
          const inA = kbA | touch.readInput();
          if (activeMode === 'cpu') {
            recordedInputs.push(inA);
          }
          const inB = activeMode === 'cpu' ? cpuInput(matchState, 1) : kbB;
          matchState = step(matchState, [inA, inB]);
          if (matchState.winner !== null) {
            void settleBattleIfNeeded(matchState);
          }
        } else {
          matchState = step(matchState, [0, 0]);
        }
      }
      accumulator -= FIXED_DT_MS;
    }

    if (activeView === 'battle' && matchState !== null) {
      renderMatch(ctx, matchState, assets);
    }

    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

void main();
