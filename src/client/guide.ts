import { XP_DRAW, XP_LOSS, XP_WIN } from '../gen/growth.ts';
import {
  CHARACTERS,
  CHARACTER_COUNT,
  GROWTHS,
  GROWTH_COUNT,
  MAX_LEVEL,
  PALETTE_COUNT,
} from '../gen/registry.ts';
import type { CharacterId, GrowthId } from '../gen/types.ts';
import { MATCH_SECONDS, SPECIALS } from '../sim/index.ts';
import { CURVE_DESC_LABELS, KIND_LABELS } from './labels.ts';
import { drawIdlePreview, loadCharacterSprite } from './sprites.ts';

const MOVE_DESCRIPTIONS: Readonly<Record<CharacterId, readonly [string, string, string, string, string, string]>> = {
  // 0: 鐵衛（重甲騎士）
  0: [
    '近距離揮出沉重一斬，命中直接擊倒對手。',
    '朝前方短距離連射 3 顆灼熱火星，適合牽制近身對手。',
    '舉盾壓肩往前衝撞拉近距離，撞到對手直接擊倒。',
    '斬出一道飛得遠的烈焰衝擊波，命中把對手擊倒。',
    '起手慢但威力極高的前方跳劈重斬，命中直接擊倒。',
    '原地快速揮出 5 連斬，貼身壓制力強。',
  ],
  // 1: 嵐葉（精靈遊俠）
  1: [
    '以自己為中心迴旋掃踢周圍，命中把對手踢倒。',
    '超高速往前突進斬擊，命中直接擊倒。',
    '往前擲出精靈飛刃，命中會讓對手短暫暈眩。',
    '連續揮出 2 道高速風刃，中遠距離騷擾好用。',
    '往前躍起連續踢擊 2 下，可一口氣貼近對手。',
    '雙刃快速連斬 6 下，近距離輸出非常高。',
  ],
  // 2: 緋羽（弓箭手）
  2: [
    '射出遠距離火焰箭，冷卻短，命中把對手擊倒。',
    '連續射出 4 支高速連珠箭，遠距離壓制力強。',
    '在前方地面撒下鐵蒺藜陷阱，生效後對手踩到會暈眩。',
    '迴身橫掃長弓掀出氣浪，把對手大幅推開拉開距離。',
    '擺出護身架勢獲得 2 秒護盾，期間傷害剩約三成且不會硬直或倒地（無法擋抓投）。',
    '起手慢但在中距離降下高威力箭雨，命中直接擊倒。',
  ],
  // 3: 曜獅（獅族祭司）
  3: [
    '近距離拍出灼熱日輪掌勁，打中會讓對手暈眩。',
    '在前方刻下持續較久的聖印陷阱，踩中會長時間暈眩。',
    '化為流光瞬間往前閃現一大段距離，現身瞬間會攻擊身旁對手。',
    '射出極快的遠距離曜光衝擊波，命中直接擊倒。',
    '張開 1.5 秒曜日護盾，期間傷害剩約兩成且不會硬直或倒地（無法擋抓投）。',
    '在遠方喚下一道高威力天雷，起手慢但打中直接擊倒。',
  ],
  // 4: 青禾（德魯伊）
  4: [
    '揮出長距離藤蔓抽打，冷卻短，中距離就能先手打到。',
    '連續射出 3 顆種子彈，適合在中距離穩定磨血。',
    '從遠方地面竄出樹根突襲，命中直接擊倒對手。',
    '在前方散出大片花粉霧，碰到的對手會陷入暈眩。',
    '持橡木法杖往前突刺重斬，威力高且命中擊倒。',
    '引導自然之力回復 15% 最大血量，每場對戰最多只能使用 2 次。',
  ],
  // 5: 深藍（海民勇士）
  5: [
    '遠距離拋出錨鍊，無視防禦與護盾把對手拉到身邊並擊倒。',
    '放出慢慢飄行的遠程大氣泡，碰到的對手會被困住暈眩。',
    '乘著浪勢往前猛衝，撞到對手直接擊倒。',
    '潛入暗流（起手時無敵）後從遠處竄出突襲，命中擊倒。',
    '射出高速高威力的強力水柱，命中把對手擊倒。',
    '近身強力摔技，無視防禦與護盾且傷害極高，摔完直接擊倒。',
  ],
};

function populateConstants(): void {
  const values: Record<string, string> = {
    paletteCount: String(PALETTE_COUNT),
    matchSeconds: String(MATCH_SECONDS),
    xpWin: String(XP_WIN),
    xpLoss: String(XP_LOSS),
    xpDraw: String(XP_DRAW),
    maxLevel: String(MAX_LEVEL),
    growthCount: String(GROWTH_COUNT),
    charCount: String(CHARACTER_COUNT),
  };
  document.querySelectorAll<HTMLElement>('[data-const]').forEach((el) => {
    const key = el.dataset.const;
    if (key && values[key] !== undefined) {
      el.textContent = values[key];
    }
  });
}

function renderGrowths(): void {
  const grid = document.getElementById('growth-grid');
  if (!grid) return;
  grid.innerHTML = '';

  for (let i = 0; i < GROWTH_COUNT; i += 1) {
    const g = GROWTHS[i as GrowthId];
    const item = document.createElement('div');
    item.className = 'growth-item';

    const name = document.createElement('div');
    name.className = 'g-name';
    name.textContent = g.name;

    const bonus = document.createElement('div');
    bonus.textContent = `滿級增幅：HP +${g.bonus.hp}% ／ 攻 +${g.bonus.atk}% ／ 防 +${g.bonus.def}%`;

    const curve = document.createElement('div');
    curve.className = 'g-sub';
    curve.textContent = CURVE_DESC_LABELS[g.curve];

    item.append(name, bonus, curve);
    grid.appendChild(item);
  }
}

function drawIdleSprite(canvas: HTMLCanvasElement, characterId: CharacterId): void {
  void loadCharacterSprite(characterId, 0)
    .then((sheet) => {
      drawIdlePreview(canvas, sheet, 96, 96);
    })
    .catch(() => {});
}

function renderRoster(): void {
  const list = document.getElementById('roster-list');
  if (!list) return;
  list.innerHTML = '';

  for (let id = 0; id < CHARACTER_COUNT; id += 1) {
    const cid = id as CharacterId;
    const ch = CHARACTERS[cid];
    const specials = SPECIALS[cid];
    const descs = MOVE_DESCRIPTIONS[cid];

    const card = document.createElement('article');
    card.className = 'char-card';

    const head = document.createElement('div');
    head.className = 'char-head';

    const thumb = document.createElement('canvas');
    thumb.width = 96;
    thumb.height = 96;
    thumb.setAttribute('aria-label', `${ch.name} 待機圖`);
    drawIdleSprite(thumb, cid);

    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'char-title';
    title.textContent = ch.name;

    const role = document.createElement('span');
    role.className = 'char-role';
    role.textContent = `特色：${ch.role}`;

    info.append(title, role);
    head.append(thumb, info);

    const moveGrid = document.createElement('div');
    moveGrid.className = 'move-grid';

    for (let slot = 0; slot < specials.length; slot += 1) {
      const sp = specials[slot]!;
      const item = document.createElement('div');
      item.className = 'move-item';

      const top = document.createElement('div');
      top.className = 'move-top';

      const mName = document.createElement('span');
      mName.className = 'move-name';
      mName.textContent = sp.name;

      const mMeta = document.createElement('span');
      mMeta.className = 'move-meta';
      mMeta.textContent = `${KIND_LABELS[sp.kind]} · 冷卻 ${sp.cooldownSec} 秒`;

      top.append(mName, mMeta);

      const desc = document.createElement('div');
      desc.className = 'move-desc';
      desc.textContent = descs[slot]!;

      item.append(top, desc);
      moveGrid.appendChild(item);
    }

    card.append(head, moveGrid);
    list.appendChild(card);
  }
}

populateConstants();
renderGrowths();
renderRoster();
