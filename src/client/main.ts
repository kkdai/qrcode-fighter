import { SAMPLE_QR_HASH, signatureSlot } from '../gen/generate.ts';
import { statsAtLevel, xpToNext } from '../gen/growth.ts';
import { CHARACTERS, GROWTHS, MAX_LEVEL, getMoveTier } from '../gen/registry.ts';
import type {
  CharacterId,
  Fighter,
  MoveSlot,
  MoveTier,
  OwnedFighter,
  SignatureRule,
} from '../gen/types.ts';
import {
  MAX_CPU_SKILL,
  MAX_PLAYER_CPU_SKILL,
  MAX_TICKS,
  TICKS_PER_SECOND,
  clampPlayerCpuSkill,
  cpuInput,
  createMatch,
  getSpecial,
  getUsableSpecials,
  step,
} from '../sim/index.ts';
import type { Input, MatchState } from '../sim/index.ts';
import { SoundEngine, playBattleAudio } from './audio.ts';
import type { BattleOutcome, FighterSource } from './fighterSource.ts';
import {
  CombatClock,
  IMPACT_PROFILES,
  computeHitstopMs,
  deriveImpactEvents,
} from './impact.ts';
import { KeyboardInput } from './input.ts';
import type { GameMode } from './input.ts';
import { CURVE_SHORT_LABELS, KIND_LABELS } from './labels.ts';
import { classifyQrPayload, downloadCanvasPng, renderQrToCanvas } from './qrRender.ts';
import {
  advanceAmbientTime,
  createHitFxState,
  recordHitFx,
  renderMatch,
  tickHitFx,
} from './render.ts';
import type { FeedbackSettings, HitFxState, RenderAssets } from './render.ts';
import {
  FrameRateMonitor,
  computeViewportCanvasResolution,
  loadStageAssets,
  waitForStageAssets,
} from './stage.ts';
import {
  CameraQrScanner,
  decodeQrFromImageFile,
  hashQrPayload,
} from './scanner.ts';
import { ApiClientError, ServerFighterSource } from './serverFighterSource.ts';
import type { VerifiedChallengeCard } from './serverFighterSource.ts';
import { loadFeedbackSettings, saveFeedbackSettings } from './settings.ts';
import { PendingSettlementQueue, runMatchSettlement } from './settlement.ts';
import {
  drawIdlePreview,
  drawPortraitPreview,
  loadCharacterSprite,
  loadEffects,
} from './sprites.ts';
import { TouchInput } from './touch.ts';

type ViewId = 'home' | 'scan' | 'battle';
type LevelRule = 'free' | 'fair';

const MAX_FRAME_DT_MS = 100;

function formatSkillLabel(skill: number): string {
  const display = clampPlayerCpuSkill(skill) + 1;
  return display >= MAX_PLAYER_CPU_SKILL + 1 ? `${display}（最強）` : String(display);
}

function formatCpuSkillLine(change: { old: number; new: number }): string {
  if (change.new > change.old) {
    return `下一位對手會強一點（對手強度 ${formatSkillLabel(change.old)} → ${formatSkillLabel(change.new)}）`;
  }
  if (change.new < change.old) {
    return `下一位對手會放水一點（對手強度 ${formatSkillLabel(change.old)} → ${formatSkillLabel(change.new)}）`;
  }
  return `對手強度 ${formatSkillLabel(change.new)}`;
}

function createSkillIconBadge(
  characterId: CharacterId,
  slot: MoveSlot,
  sizePx = 28,
): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.className = 'skill-icon-badge';
  wrap.style.width = `${sizePx}px`;
  wrap.style.height = `${sizePx}px`;
  const xPct = (slot / 5) * 100;
  const yPct = (characterId / 6) * 100;
  wrap.style.backgroundImage = "url('./ui/icons.webp')";
  wrap.style.backgroundSize = '600% 700%';
  wrap.style.backgroundPosition = `${xPct}% ${yPct}%`;
  const sp = getSpecial(characterId, slot);
  wrap.title = `${sp.name}（${KIND_LABELS[sp.kind]}）`;
  wrap.setAttribute('aria-hidden', 'true');
  return wrap;
}

function createRarityBadge(tier: MoveTier): HTMLSpanElement | null {
  if (tier === 'common') return null;
  const badge = document.createElement('span');
  badge.className = `tier-badge tier-${tier}`;
  badge.textContent = tier === 'elite' ? '精英' : '稀有';
  return badge;
}

function formatTierDropdownSuffix(tier: MoveTier): string {
  if (tier === 'elite') return ' ★精英';
  if (tier === 'rare') return ' ◆稀有';
  return '';
}

function renderSignatureMoveRow(
  container: HTMLElement,
  fighter: Fighter,
  showCommand = true,
): void {
  const slot = signatureSlot(fighter);
  const sp = getSpecial(fighter.characterId, slot);
  const tier = getMoveTier(fighter.characterId, slot);
  container.innerHTML = '';
  const row = document.createElement('div');
  row.className = 'sig-move-row';
  const icon = createSkillIconBadge(fighter.characterId, slot, 32);
  const text = document.createElement('div');
  text.style.minWidth = '0';
  const title = document.createElement('div');
  title.className = 'sig-move-title';
  const nameStrong = document.createElement('strong');
  nameStrong.textContent = `絕招：${sp.name}`;
  title.appendChild(nameStrong);
  const badge = createRarityBadge(tier);
  if (badge) title.appendChild(badge);
  const metaSpan = document.createElement('span');
  metaSpan.textContent = `（${KIND_LABELS[sp.kind]}，冷卻 ${sp.cooldownSec}s）`;
  title.appendChild(metaSpan);
  text.appendChild(title);
  if (showCommand) {
    const cmd = document.createElement('div');
    cmd.style.fontSize = '12px';
    cmd.style.color = '#94a3b8';
    cmd.textContent = '指令：單鍵絕招（U / R 或觸控絕招鍵）或 防+攻';
    text.appendChild(cmd);
  }
  row.append(icon, text);
  container.appendChild(row);
}

function drawFighterThumb(canvas: HTMLCanvasElement, fighter: Fighter, cssW: number, cssH: number): void {
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  void loadCharacterSprite(fighter.characterId, fighter.paletteId)
    .then((sheet) => {
      drawIdlePreview(canvas, sheet, cssW, cssH);
    })
    .catch(() => {});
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
  const homeNotice = document.getElementById('home-notice') as HTMLElement;
  const emptyGuide = document.getElementById('empty-guide') as HTMLElement;
  const btnSampleStart = document.getElementById('btn-sample-start') as HTMLButtonElement;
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
  const detailChallengeBtn = document.getElementById('detail-challenge-btn') as HTMLButtonElement;
  const detailTransferBtn = document.getElementById('detail-transfer-btn') as HTMLButtonElement;
  const detailDeleteBtn = document.getElementById('detail-delete-btn') as HTMLButtonElement;
  const detailDeleteConfirm = document.getElementById('detail-delete-confirm') as HTMLElement;
  const detailDeleteYes = document.getElementById('detail-delete-yes') as HTMLButtonElement;
  const detailDeleteNo = document.getElementById('detail-delete-no') as HTMLButtonElement;
  const qrExportPanel = document.getElementById('qr-export-panel') as HTMLElement;
  const qrExportTitle = document.getElementById('qr-export-title') as HTMLElement;
  const qrExportWarning = document.getElementById('qr-export-warning') as HTMLElement;
  const qrExportCanvas = document.getElementById('qr-export-canvas') as HTMLCanvasElement;
  const qrExportText = document.getElementById('qr-export-text') as HTMLInputElement;
  const qrExportDownload = document.getElementById('qr-export-download') as HTMLButtonElement;
  const qrExportCopy = document.getElementById('qr-export-copy') as HTMLButtonElement;
  const qrExportClose = document.getElementById('qr-export-close') as HTMLButtonElement;
  const qrExportMsg = document.getElementById('qr-export-msg') as HTMLElement;

  // Unified Battle HUD, Winner Banner & Pause Modal elements
  const hudP1Portrait = document.getElementById('hud-p1-portrait') as HTMLCanvasElement;
  const hudP1Tag = document.getElementById('hud-p1-tag') as HTMLElement;
  const hudP1Name = document.getElementById('hud-p1-name') as HTMLElement;
  const hudP1Lv = document.getElementById('hud-p1-lv') as HTMLElement;
  const hudP1HpGhost = document.getElementById('hud-p1-hp-ghost') as HTMLElement;
  const hudP1HpFill = document.getElementById('hud-p1-hp-fill') as HTMLElement;
  const hudP1HpText = document.getElementById('hud-p1-hp-text') as HTMLElement;
  const hudP1SpTrack = document.getElementById('hud-p1-sp-track') as HTMLElement;
  const hudP1SpFill = document.getElementById('hud-p1-sp-fill') as HTMLElement;
  const hudP1SpText = document.getElementById('hud-p1-sp-text') as HTMLElement;

  const hudP2Portrait = document.getElementById('hud-p2-portrait') as HTMLCanvasElement;
  const hudP2Tag = document.getElementById('hud-p2-tag') as HTMLElement;
  const hudP2Name = document.getElementById('hud-p2-name') as HTMLElement;
  const hudP2Lv = document.getElementById('hud-p2-lv') as HTMLElement;
  const hudP2HpGhost = document.getElementById('hud-p2-hp-ghost') as HTMLElement;
  const hudP2HpFill = document.getElementById('hud-p2-hp-fill') as HTMLElement;
  const hudP2HpText = document.getElementById('hud-p2-hp-text') as HTMLElement;
  const hudP2SpTrack = document.getElementById('hud-p2-sp-track') as HTMLElement;
  const hudP2SpFill = document.getElementById('hud-p2-sp-fill') as HTMLElement;
  const hudP2SpText = document.getElementById('hud-p2-sp-text') as HTMLElement;

  const hudTimer = document.getElementById('hud-timer') as HTMLElement;
  const btnHudSfx = document.getElementById('btn-hud-sfx') as HTMLButtonElement;
  const btnHudPause = document.getElementById('btn-hud-pause') as HTMLButtonElement;
  const winnerBanner = document.getElementById('winner-banner') as HTMLElement;
  const winnerBannerTitle = document.getElementById('winner-banner-title') as HTMLElement;
  const winnerBannerSub = document.getElementById('winner-banner-sub') as HTMLElement;
  const pauseModal = document.getElementById('pause-modal') as HTMLElement;
  const btnPauseResume = document.getElementById('btn-pause-resume') as HTMLButtonElement;
  const btnPauseExit = document.getElementById('btn-pause-exit') as HTMLButtonElement;

  // Scanner elements
  const btnStartCam = document.getElementById('btn-start-cam') as HTMLButtonElement;
  const btnStopCam = document.getElementById('btn-stop-cam') as HTMLButtonElement;
  const inputQrFile = document.getElementById('input-qr-file') as HTMLInputElement;
  const btnScanSample = document.getElementById('btn-scan-sample') as HTMLButtonElement;
  const scanVideo = document.getElementById('scan-video') as HTMLVideoElement;
  const inputCardPaste = document.getElementById('input-card-paste') as HTMLInputElement;
  const btnCardPaste = document.getElementById('btn-card-paste') as HTMLButtonElement;
  const devTextBox = document.getElementById('dev-text-box') as HTMLElement;
  const inputDevText = document.getElementById('input-dev-text') as HTMLInputElement;
  const btnDevScan = document.getElementById('btn-dev-scan') as HTMLButtonElement;
  const scanStatus = document.getElementById('scan-status') as HTMLElement;
  const challengePreviewCard = document.getElementById('challenge-preview-card') as HTMLElement;
  const challengePreviewCanvas = document.getElementById('challenge-preview-canvas') as HTMLCanvasElement;
  const challengePreviewName = document.getElementById('challenge-preview-name') as HTMLElement;
  const challengePreviewMeta = document.getElementById('challenge-preview-meta') as HTMLElement;
  const challengePreviewStats = document.getElementById('challenge-preview-stats') as HTMLElement;
  const challengePreviewMoves = document.getElementById('challenge-preview-moves') as HTMLElement;
  const challengePickP1 = document.getElementById('challenge-pick-p1') as HTMLSelectElement;
  const challengeRule = document.getElementById('challenge-rule') as HTMLSelectElement;
  const btnStartChallenge = document.getElementById('btn-start-challenge') as HTMLButtonElement;
  const btnCancelChallenge = document.getElementById('btn-cancel-challenge') as HTMLButtonElement;

  // Battle elements
  const modeSelect = document.getElementById('mode-select') as HTMLSelectElement;
  const ruleSelect = document.getElementById('rule-select') as HTMLSelectElement;
  const pickP1 = document.getElementById('pick-p1') as HTMLSelectElement;
  const pickP2Wrap = document.getElementById('pick-p2-wrap') as HTMLElement;
  const pickP2 = document.getElementById('pick-p2') as HTMLSelectElement;
  const btnStartMatch = document.getElementById('btn-start-match') as HTMLButtonElement;
  const optSfx = document.getElementById('opt-sfx') as HTMLInputElement;
  const optBlood = document.getElementById('opt-blood') as HTMLInputElement;
  const optShake = document.getElementById('opt-shake') as HTMLInputElement;
  const optVibrate = document.getElementById('opt-vibrate') as HTMLInputElement;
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
  let hitFx: HitFxState = createHitFxState();
  const feedbackSettings: FeedbackSettings = loadFeedbackSettings();
  const reducedMotionQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const effectiveFeedbackSettings = (): FeedbackSettings => ({
    ...feedbackSettings,
    reducedMotion: !feedbackSettings.screenShake || Boolean(reducedMotionQuery?.matches),
  });
  const combatClock = new CombatClock();
  const fpsMonitor = new FrameRateMonitor();
  const sound = new SoundEngine();

  function syncCanvasResolution(): void {
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width || canvas.clientWidth || 800;
    const cssH = rect.height || canvas.clientHeight || 450;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const target = computeViewportCanvasResolution(cssW, cssH, dpr, fpsMonitor.isDegraded());
    if (canvas.width !== target.width || canvas.height !== target.height) {
      canvas.width = target.width;
      canvas.height = target.height;
    }
  }
  window.addEventListener('resize', syncCanvasResolution);
  window.addEventListener('orientationchange', syncCanvasResolution);
  document.addEventListener('fullscreenchange', syncCanvasResolution);

  // Probe optional skill icon sheet so buttons cleanly switch from text fallback to icons
  if (typeof Image !== 'undefined') {
    const iconProbe = new Image();
    iconProbe.onload = () => {
      if (iconProbe.naturalWidth > 0) {
        document.body.classList.add('icons-loaded');
      }
    };
    iconProbe.src = './ui/icons.webp';
  }

  let isPaused = false;
  const hpGhostRatio: [number, number] = [1, 1];

  const SFX_ON_SVG =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.5 9.5 0 0 1 0 14"/></svg>';
  const SFX_OFF_SVG =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

  function updateSfxButtonUi(): void {
    const enabled = feedbackSettings.sfx ?? true;
    btnHudSfx.innerHTML = enabled ? SFX_ON_SVG : SFX_OFF_SVG;
    btnHudSfx.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  }

  function setPaused(paused: boolean): void {
    if (paused && (activeView !== 'battle' || matchState === null || matchState.winner !== null)) {
      return;
    }
    isPaused = paused;
    pauseModal.classList.toggle('visible', paused);
    if (paused) {
      keyboard.clear();
      touch.clear();
      sound.suspend();
    } else {
      lastTime = performance.now();
    }
  }

  function updateBattleHud(state: MatchState, dtMs: number, bannerReady: boolean): void {
    const [fA, fB] = state.fighters;
    const charA = CHARACTERS[fA.characterId];
    const charB = CHARACTERS[fB.characterId];

    hudP1Tag.textContent = 'P1';
    hudP2Tag.textContent = activeMode === 'cpu' ? 'CPU' : 'P2';
    const shortA = charA.name.replace(/（[^）]*）/, '').trim();
    const shortB = charB.name.replace(/（[^）]*）/, '').trim();
    hudP1Name.textContent = shortA;
    hudP1Lv.textContent = `Lv.${fA.level}`;
    hudP2Name.textContent = shortB;
    hudP2Lv.textContent = `Lv.${fB.level}`;

    const ratioA = fA.maxHp > 0 ? Math.max(0, Math.min(1, fA.hp / fA.maxHp)) : 0;
    const ratioB = fB.maxHp > 0 ? Math.max(0, Math.min(1, fB.hp / fB.maxHp)) : 0;

    // Delayed damage ghost bar smoothly catches up to real HP
    const decay = Math.max(0, dtMs) * 0.00045;
    hpGhostRatio[0] =
      hpGhostRatio[0] > ratioA ? Math.max(ratioA, hpGhostRatio[0] - decay) : ratioA;
    hpGhostRatio[1] =
      hpGhostRatio[1] > ratioB ? Math.max(ratioB, hpGhostRatio[1] - decay) : ratioB;

    hudP1HpFill.style.width = `${(ratioA * 100).toFixed(2)}%`;
    hudP1HpGhost.style.width = `${(hpGhostRatio[0] * 100).toFixed(2)}%`;
    hudP1HpText.textContent = `${fA.hp} / ${fA.maxHp}`;

    hudP2HpFill.style.width = `${(ratioB * 100).toFixed(2)}%`;
    hudP2HpGhost.style.width = `${(hpGhostRatio[1] * 100).toFixed(2)}%`;
    hudP2HpText.textContent = `${fB.hp} / ${fB.maxHp}`;

    const updateSp = (
      f: typeof fA,
      trackEl: HTMLElement,
      fillEl: HTMLElement,
      textEl: HTMLElement,
    ): void => {
      const usable = getUsableSpecials(f, state.singleSpecial);
      const item = usable[0];
      if (!item) return;
      const maxCd = Math.max(1, Math.round(item.spec.cooldownSec * TICKS_PER_SECOND));
      const ready = item.cooldown <= 0;
      const pct = ready ? 100 : Math.max(0, Math.min(100, (1 - item.cooldown / maxCd) * 100));
      fillEl.style.width = `${pct.toFixed(1)}%`;
      trackEl.classList.toggle('ready', ready);
      textEl.textContent = ready
        ? '絕招 可用'
        : `${(item.cooldown / TICKS_PER_SECOND).toFixed(1)}s`;
    };
    updateSp(fA, hudP1SpTrack, hudP1SpFill, hudP1SpText);
    updateSp(fB, hudP2SpTrack, hudP2SpFill, hudP2SpText);

    const remainingTicks = Math.max(0, MAX_TICKS - state.tick);
    const seconds = Math.ceil(remainingTicks / TICKS_PER_SECOND);
    hudTimer.textContent = String(seconds).padStart(2, '0');
    hudTimer.classList.toggle('urgent', seconds <= 10);

    const settlementShown = settlementPanel.classList.contains('visible');
    if (state.winner !== null && bannerReady && !settlementShown) {
      let title = '平手 DRAW';
      if (state.winner === 0) title = `P1 ${charA.name} 獲勝！`;
      if (state.winner === 1) {
        title = `${activeMode === 'cpu' ? 'CPU' : 'P2'} ${charB.name} 獲勝！`;
      }
      const reasonText = state.endReason === 'timeout' ? '時間到（HP 比例判定）' : 'KO';
      winnerBannerTitle.textContent = title;
      winnerBannerSub.textContent = `${reasonText} — 點「再戰一場」繼續挑戰`;
      winnerBanner.classList.add('visible');
    } else {
      winnerBanner.classList.remove('visible');
    }
  }

  sound.setEnabled(feedbackSettings.sfx ?? true);
  if (feedbackSettings.sfx ?? true) {
    void sound.preloadSamples();
  }
  optSfx.checked = feedbackSettings.sfx ?? true;
  optBlood.checked = feedbackSettings.bloodFx ?? true;
  optShake.checked = feedbackSettings.screenShake;
  optVibrate.checked = feedbackSettings.haptics;
  updateSfxButtonUi();

  const unlockAudioOnce = (): void => {
    sound.unlock();
  };
  window.addEventListener('pointerdown', unlockAudioOnce, { once: true, passive: true });
  window.addEventListener('touchstart', unlockAudioOnce, { once: true, passive: true });
  window.addEventListener('keydown', unlockAudioOnce, { once: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    fpsMonitor.onVisibilityBreak();
    if (document.hidden) {
      sound.suspend();
      if (activeView === 'battle' && matchState !== null && matchState.winner === null) {
        setPaused(true);
      }
    }
  });
  let activeMode: GameMode = 'cpu';
  let activeP1Id: string | null = null;
  let activeServerMatchId: string | null = null;
  let activeChallengeCard: string | null = null;
  let activeCpuSkill = MAX_CPU_SKILL;
  let localCpuSkill = 0;
  let pendingChallengeCard: { raw: string; verified: VerifiedChallengeCard } | null = null;
  let qrExportFilename = 'qrcode-fighter.png';
  let recordedInputs: Input[] = [];
  let settledThisMatch = false;
  let pendingSettlementReveal = false;
  let matchGeneration = 0;
  let matchSeed = 1;
  let lastFailedAction: (() => Promise<void>) | null = null;
  let homeNoticeTimer: ReturnType<typeof setTimeout> | null = null;

  function showHomeNotice(msg: string, eliteReveal = false): void {
    homeNotice.textContent = msg;
    homeNotice.style.display = 'block';
    homeNotice.classList.remove('elite-reveal');
    if (eliteReveal) {
      void homeNotice.offsetWidth;
      homeNotice.classList.add('elite-reveal');
    }
    if (homeNoticeTimer !== null) clearTimeout(homeNoticeTimer);
    homeNoticeTimer = setTimeout(() => {
      homeNotice.style.display = 'none';
      homeNotice.classList.remove('elite-reveal');
      homeNoticeTimer = null;
    }, 6000);
  }

  function clearHomeNotice(): void {
    homeNotice.style.display = 'none';
    homeNotice.classList.remove('elite-reveal');
    if (homeNoticeTimer !== null) {
      clearTimeout(homeNoticeTimer);
      homeNoticeTimer = null;
    }
  }

  const assets: RenderAssets = {
    sheets: [null, null],
    effects: null,
  };
  void loadEffects()
    .then((fx) => {
      assets.effects = fx;
    })
    .catch(() => {});
  void loadStageAssets();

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

  const pendingSettlements = new PendingSettlementQueue();
  const pendingSettlementBanner = document.getElementById('pending-settlement-banner') as HTMLDivElement;
  const pendingSettlementMsg = document.getElementById('pending-settlement-msg') as HTMLSpanElement;
  const pendingSettlementRetryBtn = document.getElementById('btn-retry-settlement') as HTMLButtonElement;
  pendingSettlementRetryBtn.addEventListener('click', () => {
    void pendingSettlements.retryAll();
  });

  function renderPendingSettlementBanner(): void {
    const items = pendingSettlements.list();
    const activelyFighting =
      activeView === 'battle' && matchState !== null && matchState.winner === null;
    if (items.length === 0 || activelyFighting) {
      pendingSettlementBanner.style.display = 'none';
      return;
    }
    const latest = items[items.length - 1]!;
    pendingSettlementMsg.textContent =
      items.length === 1
        ? `有 1 場對戰經驗尚未結算：${latest.lastError}`
        : `有 ${items.length} 場對戰經驗尚未結算（最新：${latest.lastError}）`;
    pendingSettlementBanner.style.display = 'flex';
  }
  pendingSettlements.onChange(renderPendingSettlementBanner);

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

  function hideQrExport(): void {
    qrExportPanel.style.display = 'none';
    qrExportMsg.textContent = '';
  }

  function hideChallengePreview(): void {
    pendingChallengeCard = null;
    challengePreviewCard.style.display = 'none';
  }

  function formatFighterOptionLabel(f: OwnedFighter): string {
    const fch = CHARACTERS[f.characterId];
    const shortName = fch.name.replace(/（[^）]*）/, '').trim();
    const sigSlot = signatureSlot(f);
    const sigSp = getSpecial(f.characterId, sigSlot);
    const tierSuffix = formatTierDropdownSuffix(getMoveTier(f.characterId, sigSlot));
    return `${shortName} Lv.${f.level}・${sigSp.name}${tierSuffix} (色#${f.paletteId})`;
  }

  function renderChallengePreview(raw: string, verified: VerifiedChallengeCard): void {
    pendingChallengeCard = { raw, verified };
    challengePreviewCard.style.display = 'block';
    const ch = CHARACTERS[verified.fighter.characterId];
    const gr = GROWTHS[verified.fighter.growthId];
    const st = statsAtLevel(verified.fighter, verified.level);

    drawFighterThumb(challengePreviewCanvas, verified.fighter, 140, 140);
    challengePreviewName.textContent = `挑戰對手：${ch.name} Lv.${verified.level}`;
    challengePreviewMeta.textContent = `定位：${ch.role} ｜ 配色 #${verified.fighter.paletteId} ｜ 成長：${gr.name}`;
    challengePreviewStats.textContent = `HP ${st.hp} / ATK ${st.atk} / DEF ${st.def}`;
    renderSignatureMoveRow(challengePreviewMoves, verified.fighter, false);

    challengePickP1.innerHTML = '';
    for (const f of collection) {
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = formatFighterOptionLabel(f);
      challengePickP1.appendChild(opt);
    }
    if (selectedId && collection.some((f) => f.id === selectedId)) {
      challengePickP1.value = selectedId;
    }
    btnStartChallenge.disabled = collection.length === 0;
  }

  function switchView(next: ViewId): void {
    if (activeView === 'home' && next !== 'home') {
      clearHomeNotice();
    }
    if (activeView === 'scan' && next !== 'scan') {
      stopCamera();
    }
    if (next !== 'battle') {
      if (combatClock.isKoActive()) {
        combatClock.skipKo(true);
      }
      setPaused(false);
      winnerBanner.classList.remove('visible');
      settlementPanel.classList.remove('visible');
      setInBattleClass(false);
      sound.suspend();
    } else if (matchState !== null) {
      setInBattleClass(true);
      arenaWrap.style.display = 'flex';
      if (matchState.winner !== null && combatClock.isBannerReady(matchState)) {
        pendingSettlementReveal = false;
        settlementPanel.classList.add('visible');
      }
    }
    activeView = next;
    for (const id of ['home', 'scan', 'battle'] as ViewId[]) {
      views[id].classList.toggle('active', id === next);
      navBtns[id].classList.toggle('active', id === next);
    }
    if (next === 'battle') {
      syncBattlePickers();
    }
    renderPendingSettlementBanner();
  }

  function renderDetail(f: OwnedFighter | null): void {
    resetDeleteConfirm();
    hideQrExport();
    if (!f) {
      detailCard.style.display = 'none';
      return;
    }
    detailCard.style.display = 'block';
    const ch = CHARACTERS[f.characterId];
    const gr = GROWTHS[f.growthId];
    const st = statsAtLevel(f, f.level);
    const need = f.level < MAX_LEVEL ? xpToNext(f.level) : 0;

    drawFighterThumb(detailPreview, f, 160, 160);
    detailName.textContent = `${ch.name} Lv.${f.level}`;
    detailMeta.textContent = `定位：${ch.role} ｜ 配色 #${f.paletteId} ｜ 成長：${gr.name} (${CURVE_SHORT_LABELS[gr.curve]}, +${gr.bonus.hp}%/+${gr.bonus.atk}%/+${gr.bonus.def}%)`;
    detailStats.textContent = `HP ${st.hp} / ATK ${st.atk} / DEF ${st.def}`;
    if (f.level >= MAX_LEVEL) {
      detailXpText.textContent = '已達最高等級 Lv.30';
      detailXpFill.style.width = '100%';
    } else {
      detailXpText.textContent = `經驗值：${f.xp} / ${need}`;
      detailXpFill.style.width = `${Math.min(100, Math.round((f.xp / need) * 100))}%`;
    }

    renderSignatureMoveRow(detailMoves, f, true);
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
      drawFighterThumb(thumb, f, 96, 96);

      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.style.fontSize = '14px';
      title.textContent = `${ch.name} Lv.${f.level}`;

      const sub = document.createElement('div');
      sub.style.fontSize = '12px';
      sub.style.color = '#94a3b8';
      sub.textContent = `色#${f.paletteId} · ${GROWTHS[f.growthId].name}`;

      const sig = signatureSlot(f);
      const sigSp = getSpecial(f.characterId, sig);
      const sigTier = getMoveTier(f.characterId, sig);
      const sigBadge = document.createElement('div');
      sigBadge.className = 'card-sig-badge';
      sigBadge.append(createSkillIconBadge(f.characterId, sig, 20));
      const sigText = document.createElement('span');
      sigText.className = 'card-sig-name';
      sigText.textContent = `${sigSp.name}（${KIND_LABELS[sigSp.kind]}）`;
      sigBadge.append(sigText);
      const tierEl = createRarityBadge(sigTier);
      if (tierEl) sigBadge.append(tierEl);

      const bar = document.createElement('div');
      bar.className = 'xp-bar';
      const fill = document.createElement('div');
      fill.className = 'xp-bar-fill';
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);

      card.append(thumb, title, sub, sigBadge, bar);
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
      const label = formatFighterOptionLabel(f);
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
      const sigSlot = signatureSlot(fighter);
      const sigSp = getSpecial(fighter.characterId, sigSlot);
      const sigTier = getMoveTier(fighter.characterId, sigSlot);
      const isEliteNew = isNew && sigTier === 'elite';
      const msg = isEliteNew
        ? `✨ 精英絕招！獲得新格鬥家：${ch.name}（色#${fighter.paletteId}）！抽到【${sigSp.name}（${KIND_LABELS[sigSp.kind]}）】！`
        : isNew
          ? `獲得新格鬥家：${ch.name}（色#${fighter.paletteId}）！抽到絕招【${sigSp.name}（${KIND_LABELS[sigSp.kind]}）】！`
          : `此 QRCode 已記錄：${ch.name} Lv.${fighter.level} ｜ 絕招【${sigSp.name}（${KIND_LABELS[sigSp.kind]}）】（未重複扣次）。`;
      setScanStatus(msg, 'ok');
      showHomeNotice(msg, isEliteNew);
      switchView('home');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setScanStatus(msg, 'error');
      showNetworkError(msg, () => handleScannedHash(hash), err);
    }
  }

  async function handleChallengeCard(cardText: string): Promise<void> {
    if (!serverSource) {
      setScanStatus('本機開發模式不支援挑戰卡驗證，請連接伺服器模式。', 'error');
      return;
    }
    setScanStatus('正在驗證挑戰卡…');
    try {
      const verified = await serverSource.verifyChallengeCard(cardText);
      clearNetworkError();
      renderChallengePreview(cardText, verified);
      setScanStatus('挑戰卡驗證成功！請選擇我方角色後開始挑戰。', 'ok');
    } catch (err) {
      hideChallengePreview();
      const msg = err instanceof Error ? err.message : String(err);
      setScanStatus(msg, 'error');
      showNetworkError(msg, () => handleChallengeCard(cardText), err);
    }
  }

  async function handleTransferCode(codeText: string): Promise<void> {
    if (!serverSource) {
      setScanStatus('本機開發模式不支援搬家碼，請連接伺服器模式。', 'error');
      return;
    }
    setScanStatus('正在兌換搬家碼…');
    try {
      const fighter = await serverSource.redeemTransferCode(codeText);
      clearNetworkError();
      selectedId = fighter.id;
      await refreshCollection();
      const ch = CHARACTERS[fighter.characterId];
      const msg = `成功接收搬家角色：${ch.name} Lv.${fighter.level}！`;
      setScanStatus(msg, 'ok');
      showHomeNotice(msg);
      switchView('home');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setScanStatus(msg, 'error');
      showNetworkError(msg, undefined, err);
    }
  }

  async function handleDecodedQr(raw: string | Uint8Array): Promise<void> {
    const classified = classifyQrPayload(raw);
    if (classified.kind === 'challenge') {
      await handleChallengeCard(classified.text);
      return;
    }
    if (classified.kind === 'transfer') {
      await handleTransferCode(classified.text);
      return;
    }
    await handleScannedHash(hashQrPayload(classified.raw));
  }

  async function startBattle(challengeCardOverride?: string | null): Promise<void> {
    const challengeCard = challengeCardOverride ?? null;
    const mode: GameMode = challengeCard
      ? 'cpu'
      : ((modeSelect.value === 'pvp' ? 'pvp' : 'cpu') as GameMode);
    const rule = (
      challengeCard ? (challengeRule.value === 'fair' ? 'fair' : 'free') : (ruleSelect.value === 'fair' ? 'fair' : 'free')
    ) as LevelRule;
    const p1Id = challengeCard ? challengePickP1.value : pickP1.value;
    const p1 = collection.find((f) => f.id === p1Id);
    if (!p1) {
      battleSetupMsg.textContent = '請先選擇 1P 格鬥家。';
      return;
    }

    activeMode = mode;
    activeP1Id = p1.id;
    activeServerMatchId = null;
    activeChallengeCard = challengeCard;
    activeCpuSkill = MAX_CPU_SKILL;
    matchGeneration += 1;
    const startGen = matchGeneration;
    // Clear previous match BEFORE any async await so the rAF loop cannot tick/KO the old match
    matchState = null;
    combatClock.reset();
    recordedInputs = [];
    settledThisMatch = false;
    pendingSettlementReveal = false;
    settlementPanel.classList.remove('visible');
    battleSetupMsg.textContent = '';
    keyboard.clear();
    touch.clear();

    let p1Config = { fighter: p1, level: rule === 'fair' ? 15 : p1.level };
    let p2Config = { fighter: p1, level: rule === 'fair' ? 15 : p1.level };
    let seed = matchSeed;
    let useSingleSpecial = true;
    let useSignatureRule: SignatureRule = 3;

    if (mode === 'pvp') {
      const p2 = collection.find((f) => f.id === pickP2.value) ?? p1;
      p2Config = { fighter: p2, level: rule === 'fair' ? 15 : p2.level };
    } else if (serverSource) {
      try {
        const started = await serverSource.startCpuMatch(p1.id, rule, challengeCard ?? undefined);
        if (startGen !== matchGeneration) return;
        clearNetworkError();
        activeServerMatchId = started.matchId;
        activeCpuSkill =
          typeof started.cpuSkill === 'number'
            ? clampPlayerCpuSkill(started.cpuSkill)
            : MAX_CPU_SKILL;
        useSingleSpecial = started.singleSpecial === true;
        useSignatureRule =
          started.signatureRule === 3 ? 3 : started.signatureRule === 2 ? 2 : 1;
        seed = started.seed;
        p1Config = { fighter: started.fighters[0].fighter as OwnedFighter, level: started.fighters[0].level };
        p2Config = { fighter: started.fighters[1].fighter as OwnedFighter, level: started.fighters[1].level };
      } catch (err) {
        if (startGen !== matchGeneration) return;
        const msg = err instanceof Error ? err.message : String(err);
        battleSetupMsg.textContent = msg;
        showNetworkError(msg, () => startBattle(challengeCard), err);
        return;
      }
    } else if (import.meta.env.DEV) {
      const { generateRandomCpuFighter } = await import('./fighterSource.ts');
      if (startGen !== matchGeneration) return;
      activeCpuSkill = localCpuSkill;
      p2Config = {
        fighter: generateRandomCpuFighter(matchSeed * 997 + Date.now()) as OwnedFighter,
        level: p1Config.level,
      };
    }

    if (activeView !== 'battle') {
      switchView('battle');
    }

    await waitForStageAssets(3000);
    if (startGen !== matchGeneration) return;

    arenaWrap.style.display = 'flex';
    setInBattleClass(true);
    setPaused(false);
    winnerBanner.classList.remove('visible');
    hpGhostRatio[0] = 1;
    hpGhostRatio[1] = 1;
    combatClock.reset();
    fpsMonitor.reset();
    syncCanvasResolution();
    hitFx = createHitFxState();
    sound.resetBattleFoley();
    sound.unlock();
    sound.play('matchStart');
    matchState = createMatch({
      fighters: [p1Config, p2Config],
      seed,
      singleSpecial: useSingleSpecial,
      signatureRule: useSignatureRule,
    });
    matchSeed += 1;
    touch.updateSpecialLabels(matchState.fighters[0], matchState.singleSpecial);
    updateBattleHud(matchState, 0, false);
    renderPendingSettlementBanner();

    // Request fullscreen on mobile/touch viewports when available (non-blocking)
    if (window.matchMedia('(pointer: coarse)').matches && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => {});
    }

    controlsHint.textContent =
      mode === 'cpu'
        ? '1P：方向鍵/虛擬鍵移動（雙擊跑）、J 攻、K 跳、L 防、U 絕招（或 防+攻）'
        : '1P：WASD + F/G/H + R 絕招 ｜ 2P：方向鍵 + J/K/L + U 絕招（皆支援 防+攻）';

    assets.sheets = [null, null];
    const p1PortraitCtx = hudP1Portrait.getContext('2d');
    p1PortraitCtx?.clearRect(0, 0, hudP1Portrait.width, hudP1Portrait.height);
    const p2PortraitCtx = hudP2Portrait.getContext('2d');
    p2PortraitCtx?.clearRect(0, 0, hudP2Portrait.width, hudP2Portrait.height);
    void loadCharacterSprite(p1Config.fighter.characterId, p1Config.fighter.paletteId)
      .then((s) => {
        if (startGen !== matchGeneration) return;
        assets.sheets[0] = s;
        drawPortraitPreview(hudP1Portrait, s, 56);
      })
      .catch(() => {});
    void loadCharacterSprite(p2Config.fighter.characterId, p2Config.fighter.paletteId)
      .then((s) => {
        if (startGen !== matchGeneration) return;
        assets.sheets[1] = s;
        drawPortraitPreview(hudP2Portrait, s, 56);
      })
      .catch(() => {});
  }

  async function settleBattleIfNeeded(state: MatchState): Promise<void> {
    if (settledThisMatch || state.winner === null) return;
    settledThisMatch = true;

    if (combatClock.isBannerReady(state)) {
      settlementPanel.classList.add('visible');
      pendingSettlementReveal = false;
    } else {
      pendingSettlementReveal = true;
    }

    const charA = CHARACTERS[state.fighters[0].characterId];
    const charB = CHARACTERS[state.fighters[1].characterId];
    const p2Tag = activeMode === 'cpu' ? 'CPU' : 'P2';
    const winnerText =
      state.winner === 0
        ? `P1 ${charA.name} 獲勝！`
        : state.winner === 1
          ? `${p2Tag} ${charB.name} 獲勝！`
          : '平手！';
    const outcome: BattleOutcome =
      state.winner === 0 ? 'win' : state.winner === 1 ? 'loss' : 'draw';
    const outcomeLabel = outcome === 'win' ? '勝利' : outcome === 'loss' ? '敗北' : '平手';

    await runMatchSettlement(
      {
        gen: matchGeneration,
        mode: activeMode,
        p1Id: activeP1Id,
        serverMatchId: serverSource ? activeServerMatchId : null,
        recordedInputs: [...recordedInputs],
        outcome,
        winnerText,
        outcomeLabel,
      },
      {
        isCurrentMatch: (gen) => gen === matchGeneration,
        submitServer: (matchId, inputs) => serverSource!.submitCpuMatchResult(matchId, inputs),
        submitLocal: async (p1Id, out) => {
          const res = await source.recordBattleResult(p1Id, out);
          const oldSkill = localCpuSkill;
          const delta = out === 'win' ? 1 : out === 'loss' ? -1 : 0;
          localCpuSkill = clampPlayerCpuSkill(oldSkill + delta);
          return { ...res, cpuSkill: { old: oldSkill, new: localCpuSkill } };
        },
        refreshCollection,
        clearNetworkError,
        showNetworkError,
        pendingQueue: pendingSettlements,
        onPvpUi: (snap) => {
          settlementTitle.textContent = snap.winnerText;
          settlementDetail.textContent = '本機雙人對戰不計算經驗值。';
        },
        onRetryingUi: (snap) => {
          settlementTitle.textContent = snap.winnerText;
          settlementDetail.textContent = '正在同步結算時間，稍後自動重試…';
        },
        onErrorUi: (msg, snap) => {
          settlementTitle.textContent = snap.winnerText;
          settlementDetail.textContent = `經驗結算失敗：${msg}`;
        },
        onSuccessUi: (res, snap) => {
          settlementTitle.textContent = '';
          const expSpan = document.createElement('span');
          expSpan.style.whiteSpace = 'nowrap';
          if (snap.outcome === 'draw') {
            settlementTitle.append('平手！');
            expSpan.textContent = `獲得 +${res.gainedXp} EXP`;
          } else {
            settlementTitle.append(`${snap.winnerText} `);
            expSpan.textContent = `（${snap.outcomeLabel} +${res.gainedXp} EXP）`;
          }
          settlementTitle.append(expSpan);
          let xpLine: string;
          if (res.newLevel > res.oldLevel) {
            xpLine =
              `升級！Lv.${res.oldLevel} → Lv.${res.newLevel} ｜ ` +
              `HP ${res.oldStats.hp}→${res.newStats.hp}、` +
              `ATK ${res.oldStats.atk}→${res.newStats.atk}、` +
              `DEF ${res.oldStats.def}→${res.newStats.def}`;
          } else if (res.newLevel >= MAX_LEVEL) {
            xpLine = `已達最高等級 Lv.${MAX_LEVEL}。`;
          } else {
            xpLine = `目前 Lv.${res.newLevel}（EXP ${res.fighter.xp} / ${xpToNext(res.newLevel)}）`;
          }
          settlementDetail.textContent = '';
          const xpDiv = document.createElement('div');
          xpDiv.textContent = xpLine;
          settlementDetail.append(xpDiv);
          if (res.cpuSkill) {
            const skillDiv = document.createElement('div');
            skillDiv.style.marginTop = '4px';
            skillDiv.textContent = formatCpuSkillLine(res.cpuSkill);
            settlementDetail.append(skillDiv);
          }
        },
      },
    );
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
  btnSampleStart.addEventListener('click', () => void handleScannedHash(SAMPLE_QR_HASH));
  btnScanSample.addEventListener('click', () => void handleScannedHash(SAMPLE_QR_HASH));

  const syncSettings = (): void => {
    feedbackSettings.sfx = optSfx.checked;
    feedbackSettings.bloodFx = optBlood.checked;
    feedbackSettings.screenShake = optShake.checked;
    feedbackSettings.haptics = optVibrate.checked;
    sound.setEnabled(optSfx.checked);
    updateSfxButtonUi();
    saveFeedbackSettings(feedbackSettings);
  };
  optSfx.addEventListener('change', syncSettings);
  optBlood.addEventListener('change', syncSettings);
  optShake.addEventListener('change', syncSettings);
  optVibrate.addEventListener('change', syncSettings);

  btnHudSfx.addEventListener('click', () => {
    optSfx.checked = !optSfx.checked;
    syncSettings();
  });
  btnHudPause.addEventListener('click', () => {
    setPaused(!isPaused);
  });
  btnPauseResume.addEventListener('click', () => {
    setPaused(false);
  });
  btnPauseExit.addEventListener('click', () => {
    setPaused(false);
    matchGeneration += 1;
    combatClock.reset();
    pendingSettlementReveal = false;
    winnerBanner.classList.remove('visible');
    settlementPanel.classList.remove('visible');
    matchState = null;
    arenaWrap.style.display = 'none';
    setInBattleClass(false);
    sound.suspend();
    renderPendingSettlementBanner();
  });

  detailBattleBtn.addEventListener('click', () => {
    switchView('battle');
    if (selectedId) pickP1.value = selectedId;
  });

  detailChallengeBtn.addEventListener('click', async () => {
    if (!selectedId) return;
    if (!serverSource) {
      showNetworkError('本機開發模式不支援產生挑戰卡，請連接伺服器模式。');
      return;
    }
    const f = collection.find((c) => c.id === selectedId);
    if (!f) return;
    try {
      const card = await serverSource.createChallengeCard(f.id);
      clearNetworkError();
      const ch = CHARACTERS[f.characterId];
      qrExportTitle.textContent = `挑戰卡 QR（${ch.name} Lv.${f.level}）— 可公開分享給朋友挑戰`;
      qrExportWarning.style.display = 'none';
      qrExportWarning.textContent = '';
      renderQrToCanvas(qrExportCanvas, card, 240);
      qrExportText.value = card;
      qrExportFilename = `challenge-${ch.code}-lv${f.level}.png`;
      qrExportMsg.textContent = '';
      qrExportPanel.style.display = 'flex';
    } catch (err) {
      showNetworkError(err instanceof Error ? err.message : String(err), undefined, err);
    }
  });

  detailTransferBtn.addEventListener('click', async () => {
    if (!selectedId) return;
    if (!serverSource) {
      showNetworkError('本機開發模式不支援產生搬家碼，請連接伺服器模式。');
      return;
    }
    const f = collection.find((c) => c.id === selectedId);
    if (!f) return;
    try {
      const { code } = await serverSource.createTransferCode(f.id);
      clearNetworkError();
      const ch = CHARACTERS[f.characterId];
      qrExportTitle.textContent = `搬家碼 QR（${ch.name} Lv.${f.level}）`;
      qrExportWarning.textContent =
        '⚠️ 私人搬家碼，請勿給別人！掃描兌換後此角色會從本帳號移出。24 小時有效，重新產生會使舊碼作廢。';
      qrExportWarning.style.display = 'block';
      renderQrToCanvas(qrExportCanvas, code, 240);
      qrExportText.value = code;
      qrExportFilename = `transfer-${ch.code}-lv${f.level}.png`;
      qrExportMsg.textContent = '';
      qrExportPanel.style.display = 'flex';
    } catch (err) {
      showNetworkError(err instanceof Error ? err.message : String(err), undefined, err);
    }
  });

  qrExportDownload.addEventListener('click', () => {
    downloadCanvasPng(qrExportCanvas, qrExportFilename);
  });

  qrExportCopy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(qrExportText.value);
      qrExportMsg.textContent = '已複製到剪貼簿！';
    } catch {
      qrExportText.select();
      qrExportMsg.textContent = '已選取文字，請手動複製。';
    }
  });

  qrExportClose.addEventListener('click', () => hideQrExport());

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

  // Allow skipping KO finish slowmo after 900ms lockout by tapping canvas, touch Attack, or fresh Attack keydown
  const trySkipKo = (): void => {
    if (activeView === 'battle' && matchState !== null && combatClock.isKoActive()) {
      combatClock.skipKo();
    }
  };
  canvas.addEventListener('pointerdown', trySkipKo);
  touchControlsEl
    .querySelector<HTMLElement>('[data-touch-btn="attack"]')
    ?.addEventListener('pointerdown', trySkipKo);
  window.addEventListener('keydown', (e) => {
    if (!e.repeat && e.code === 'Escape' && activeView === 'battle' && matchState !== null && matchState.winner === null) {
      setPaused(!isPaused);
      return;
    }
    if (!e.repeat && (e.code === 'KeyJ' || e.code === 'KeyF')) {
      trySkipKo();
    }
  });

  btnStartCam.addEventListener('click', async () => {
    setScanStatus('正在啟動相機…');
    scanVideo.style.display = 'block';
    btnStartCam.style.display = 'none';
    btnStopCam.style.display = 'inline-block';
    try {
      await cameraScanner.start((bytes) => {
        stopCamera();
        void handleDecodedQr(bytes);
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
      await handleDecodedQr(decoded);
    } catch (err) {
      setScanStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  });

  btnCardPaste.addEventListener('click', () => {
    const text = inputCardPaste.value.trim();
    if (text.length === 0) {
      setScanStatus('請貼上挑戰卡 (QRFC1:) 或搬家碼 (QRFM1:) 文字。', 'error');
      return;
    }
    const classified = classifyQrPayload(text);
    if (classified.kind === 'scan') {
      setScanStatus('僅接受以 QRFC1: 開頭的挑戰卡或 QRFM1: 開頭的搬家碼。', 'error');
      return;
    }
    inputCardPaste.value = '';
    void handleDecodedQr(text);
  });

  btnStartChallenge.addEventListener('click', () => {
    if (!pendingChallengeCard) return;
    const card = pendingChallengeCard.raw;
    hideChallengePreview();
    void startBattle(card);
  });

  btnCancelChallenge.addEventListener('click', () => {
    hideChallengePreview();
    setScanStatus('已取消挑戰。');
  });

  btnDevScan.addEventListener('click', () => {
    const text = inputDevText.value;
    if (text.length === 0) {
      setScanStatus('請輸入至少 1 個字元。', 'error');
      return;
    }
    inputDevText.value = '';
    void handleDecodedQr(text);
  });

  modeSelect.addEventListener('change', () => syncBattlePickers());
  btnStartMatch.addEventListener('click', () => void startBattle(null));
  btnRematch.addEventListener('click', () => void startBattle(activeChallengeCard));
  btnBackHome.addEventListener('click', () => {
    matchGeneration += 1;
    combatClock.reset();
    pendingSettlementReveal = false;
    settlementPanel.classList.remove('visible');
    matchState = null;
    arenaWrap.style.display = 'none';
    setInBattleClass(false);
    switchView('home');
  });

  await refreshCollection();

  let lastTime = performance.now();

  const loop = (now: number): void => {
    const rawDt = Math.max(0, now - lastTime);
    const frameDt = Math.min(MAX_FRAME_DT_MS, rawDt);
    lastTime = now;

    if (activeView === 'battle' && matchState !== null) {
      if (isPaused) {
        renderMatch(ctx, matchState, assets, hitFx, {
          canvasCssWidth: canvas.clientWidth || 800,
          touchControlsVisible: getComputedStyle(touchControlsEl).display !== 'none',
          showWinnerBanner: false,
          degraded: fpsMonitor.isDegraded(),
          skipCanvasHud: true,
          p2Label: activeMode === 'cpu' ? 'CPU' : 'P2',
        });
        requestAnimationFrame(loop);
        return;
      }

      if (!document.hidden && fpsMonitor.recordFrame(rawDt)) {
        syncCanvasResolution();
      }
      const plan = combatClock.advance(frameDt);
      const effSettings = effectiveFeedbackSettings();
      hitFx.reducedMotion = Boolean(effSettings.reducedMotion);
      advanceAmbientTime(hitFx, frameDt);

      for (let s = 0; s < plan.simSteps; s += 1) {
        if (matchState.winner === null) {
          const [kbA, kbB] = keyboard.readPlayerInputs(activeMode, matchState.fighters);
          const inA = touch.readInput(
            matchState.fighters[0].facing,
            matchState.fighters[0],
            kbA,
            matchState.singleSpecial,
          );
          if (activeMode === 'cpu') {
            recordedInputs.push(inA);
          }
          const inB = activeMode === 'cpu' ? cpuInput(matchState, 1, activeCpuSkill) : kbB;
          const prevState = matchState;
          matchState = step(matchState, [inA, inB]);

          const events = deriveImpactEvents(prevState, matchState);
          const hitstopMs = computeHitstopMs(events);

          if (matchState.winner !== null && matchState.endReason === 'ko') {
            const loser =
              matchState.winner === 0
                ? 1
                : matchState.winner === 1
                  ? 0
                  : matchState.fighters[0].hp <= 0
                    ? 0
                    : 1;
            combatClock.triggerKoSequence(
              loser,
              Math.max(hitstopMs, IMPACT_PROFILES.ko.hitstopMs),
            );
          } else if (hitstopMs > 0) {
            combatClock.triggerHitstop(hitstopMs);
          }

          recordHitFx(hitFx, prevState, matchState, effSettings, events);
          playBattleAudio(sound, prevState, matchState, events, {
            isCpuOpponent: activeMode === 'cpu',
          });

          if (matchState.winner !== null) {
            renderPendingSettlementBanner();
            void settleBattleIfNeeded(matchState);
          }

          touch.updateSpecialLabels(matchState.fighters[0], matchState.singleSpecial);

          // Freeze immediately on impact or match end so hitstop / KO sequence starts cleanly
          if (matchState.winner !== null || hitstopMs > 0) break;
        } else {
          matchState = step(matchState, [0, 0]);
          touch.updateSpecialLabels(matchState.fighters[0], matchState.singleSpecial);
        }
      }

      for (let f = 0; f < plan.fxSteps; f += 1) {
        tickHitFx(hitFx);
      }

      const bannerReady = combatClock.isBannerReady(matchState);
      if (pendingSettlementReveal && bannerReady) {
        pendingSettlementReveal = false;
        settlementPanel.classList.add('visible');
      }

      hitFx.koZoomWeight = plan.koZoomWeight;
      hitFx.koLoser = plan.koLoser;
      hitFx.reducedMotion = Boolean(effSettings.reducedMotion);

      updateBattleHud(matchState, frameDt, bannerReady);

      const touchVisible = getComputedStyle(touchControlsEl).display !== 'none';
      renderMatch(ctx, matchState, assets, hitFx, {
        canvasCssWidth: canvas.clientWidth || 800,
        touchControlsVisible: touchVisible,
        showWinnerBanner: bannerReady,
        degraded: fpsMonitor.isDegraded(),
        skipCanvasHud: true,
        p2Label: activeMode === 'cpu' ? 'CPU' : 'P2',
      });
    }

    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

void main();
