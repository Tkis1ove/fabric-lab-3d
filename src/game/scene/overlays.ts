const LABEL_CAP = 48;

const LABEL_BASE_STYLE = [
  'position:absolute',
  'left:0',
  'top:0',
  'display:none',
  'align-items:center',
  'padding:3px 8px',
  'border-radius:7px',
  'background:rgba(9,16,28,.88)',
  'border:1px solid rgba(56,189,248,.32)',
  'box-shadow:0 4px 14px rgba(0,0,0,.38)',
  'color:#e6f0ff',
  'font:500 10.5px/1.4 "Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif',
  'letter-spacing:.15px',
  'white-space:nowrap',
  'pointer-events:none',
  'will-change:transform',
].join(';');

/** Soft translucent accent border for labels (only PFC/critical alerts stay bright). */
function softenBorderColor(input: string): string {
  const s = input.trim();
  const m = /^#([0-9a-f]{6})$/i.exec(s);
  if (!m) return s;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const isAlert = (r === 251 && g === 77 && b === 109) || (r === 239 && g === 68 && b === 68);
  const alpha = isAlert ? 0.82 : 0.34;
  return `rgba(${r},${g},${b},${alpha})`;
}

interface LabelSlot {
  el: HTMLDivElement;
  dot: HTMLSpanElement;
  text: HTMLSpanElement;
  badge: HTMLSpanElement;
  pauseIcon: HTMLSpanElement;
  badgeText: HTMLSpanElement;
  barWrap: HTMLDivElement;
  barFill: HTMLDivElement;
  visible: boolean;
  lastText: string;
  lastBadge: string;
  lastBorder: string;
  lastDot: string;
  lastBadgeColor: string;
  lastBarW: string;
  lastBarColor: string;
  lastBarVisible: boolean;
  lastTransform: string;
}

/**
 * Fixed-size DOM label pool (max 48 elements, never created/removed per frame).
 * Screen projection writes transform: translate3d(...) and mutates text/styles only on change.
 */
export class LabelOverlay {
  readonly container: HTMLDivElement;
  private readonly slots: LabelSlot[] = [];
  private readonly parent: HTMLElement;

  constructor(parent: HTMLElement, canvas: HTMLCanvasElement) {
    this.parent = parent;
    this.container = document.createElement('div');
    this.container.className = 'fabric-scene-labels';
    this.container.style.cssText =
      'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:auto;';
    if (canvas.parentElement === parent && canvas.nextSibling) {
      parent.insertBefore(this.container, canvas.nextSibling);
    } else {
      parent.appendChild(this.container);
    }

    for (let i = 0; i < LABEL_CAP; i++) {
      const el = document.createElement('div');
      el.style.cssText = LABEL_BASE_STYLE;

      const dot = document.createElement('span');
      dot.style.cssText = 'display:inline-block;width:5px;height:5px;border-radius:50%;margin-right:6px;background:#38bdf8;flex:none;';

      const text = document.createElement('span');
      text.style.cssText = 'display:inline-block;';

      const badge = document.createElement('span');
      badge.style.cssText = 'display:none;margin-left:6px;padding:0 4px;border-radius:3px;background:rgba(251,77,109,.2);font-weight:700;font-size:10px;line-height:1.4;align-items:center;';
      const pauseIcon = document.createElement('span');
      pauseIcon.style.cssText = 'display:none;margin-right:3px;width:6px;height:8px;border-left:2px solid currentColor;border-right:2px solid currentColor;box-sizing:border-box;';
      const badgeText = document.createElement('span');
      badge.appendChild(pauseIcon);
      badge.appendChild(badgeText);

      const barWrap = document.createElement('div');
      barWrap.style.cssText = 'display:none;margin-left:7px;width:26px;height:3px;border-radius:2px;background:rgba(148,163,184,.2);overflow:hidden;flex:none;';
      const barFill = document.createElement('div');
      barFill.style.cssText = 'width:0%;height:100%;background:#22d3ee;';
      barWrap.appendChild(barFill);

      el.appendChild(dot);
      el.appendChild(text);
      el.appendChild(badge);
      el.appendChild(barWrap);
      this.container.appendChild(el);

      this.slots.push({
        el,
        dot,
        text,
        badge,
        pauseIcon,
        badgeText,
        barWrap,
        barFill,
        visible: false,
        lastText: '',
        lastBadge: '',
        lastBorder: '',
        lastDot: '',
        lastBadgeColor: '',
        lastBarW: '',
        lastBarColor: '',
        lastBarVisible: false,
        lastTransform: '',
      });
    }
  }

  beginFrame(): void {
    // No-op hook for symmetry with caller loop.
  }

  setSlot(
    index: number,
    x: number,
    y: number,
    text: string,
    borderColor: string,
    dotColor: string,
    badge: string,
    badgeColor: string,
    barPct: number, // -1 = hide bar, 0..1 value
    barColor: string,
  ): void {
    if (index < 0 || index >= LABEL_CAP) return;
    const s = this.slots[index];
    if (!s.visible) {
      s.el.style.display = 'flex';
      s.visible = true;
    }
    // Quantize to half-pixel to avoid redundant style writes
    const qx = Math.round(x * 2) / 2;
    const qy = Math.round(y * 2) / 2;
    const tf = `translate3d(${qx}px,${qy - 8}px,0) translate(-50%,-100%)`;
    if (s.lastTransform !== tf) {
      s.el.style.transform = tf;
      s.lastTransform = tf;
    }
    if (s.lastText !== text) {
      s.text.textContent = text;
      s.lastText = text;
    }
    if (s.lastBorder !== borderColor) {
      s.el.style.borderColor = softenBorderColor(borderColor);
      s.lastBorder = borderColor;
    }
    if (s.lastDot !== dotColor) {
      s.dot.style.backgroundColor = dotColor;
      s.lastDot = dotColor;
    }
    if (s.lastBadge !== badge) {
      s.badge.style.display = badge ? 'inline-flex' : 'none';
      s.pauseIcon.style.display = badge === 'PFC' ? 'inline-block' : 'none';
      s.badgeText.textContent = badge;
      s.lastBadge = badge;
    }
    if (badge && s.lastBadgeColor !== badgeColor) {
      s.badge.style.color = badgeColor;
      s.badge.style.backgroundColor = badgeColor === '#fb4d6d'
        ? 'rgba(251,77,109,.32)'
        : badgeColor === '#ef4444'
          ? 'rgba(239,68,68,.2)'
          : 'rgba(251,191,36,.18)';
      s.lastBadgeColor = badgeColor;
    }
    const showBar = barPct >= 0;
    if (s.lastBarVisible !== showBar) {
      s.barWrap.style.display = showBar ? 'block' : 'none';
      s.lastBarVisible = showBar;
    }
    if (showBar) {
      const wStr = `${Math.round(Math.max(0, Math.min(1, barPct)) * 100)}%`;
      if (s.lastBarW !== wStr) {
        s.barFill.style.width = wStr;
        s.lastBarW = wStr;
      }
      if (s.lastBarColor !== barColor) {
        s.barFill.style.backgroundColor = barColor;
        s.lastBarColor = barColor;
      }
    }
  }

  endFrame(usedCount: number): void {
    for (let i = usedCount; i < LABEL_CAP; i++) {
      const s = this.slots[i];
      if (s.visible) {
        s.el.style.display = 'none';
        s.visible = false;
      }
    }
  }

  hideAll(): void {
    this.endFrame(0);
  }

  dispose(): void {
    if (this.container.parentElement === this.parent) {
      this.parent.removeChild(this.container);
    } else if (this.container.parentElement) {
      this.container.parentElement.removeChild(this.container);
    }
  }
}

/**
 * Hover tooltip DOM element — pointer-events:none, 3 concise info lines (+ optional 4th).
 */
export class TooltipOverlay {
  private readonly el: HTMLDivElement;
  private readonly lines: HTMLDivElement[] = [];
  private readonly lastText = ['', '', '', ''];
  private readonly lastColor = ['', '', '', ''];
  private readonly parent: HTMLElement;
  private visible = false;

  constructor(parent: HTMLElement, canvas: HTMLCanvasElement) {
    this.parent = parent;
    this.el = document.createElement('div');
    this.el.className = 'fabric-scene-tooltip';
    this.el.style.cssText = [
      'position:absolute',
      'left:0',
      'top:0',
      'display:none',
      'pointer-events:none',
      'padding:8px 11px',
      'border-radius:9px',
      'background:rgba(8,15,27,.95)',
      'border:1px solid rgba(56,189,248,.35)',
      'box-shadow:0 10px 28px rgba(0,0,0,.52)',
      'font:500 11px/1.55 "Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif',
      'color:#e2e8f0',
      'max-width:340px',
      'z-index:auto',
      'will-change:transform',
    ].join(';');
    for (let i = 0; i < 4; i++) {
      const line = document.createElement('div');
      line.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:none;';
      this.el.appendChild(line);
      this.lines.push(line);
    }
    if (canvas.parentElement === parent && canvas.nextSibling) {
      parent.insertBefore(this.el, canvas.nextSibling);
    } else {
      parent.appendChild(this.el);
    }
  }

  show(
    clientX: number,
    clientY: number,
    l1: string,
    l2: string,
    l3: string,
    accent: string,
    l3Color = '#93c5fd',
  ): void {
    const vals = [l1, l2, l3];
    const cols = ['#f1f5f9', '#cbd5e1', l3Color];
    for (let i = 0; i < 3; i++) {
      const line = this.lines[i];
      if (this.lastText[i] !== vals[i]) {
        line.textContent = vals[i];
        this.lastText[i] = vals[i];
      }
      if (this.lastColor[i] !== cols[i]) {
        line.style.color = cols[i];
        this.lastColor[i] = cols[i];
      }
      if (vals[i] && line.style.display !== 'block') line.style.display = 'block';
    }
    if (this.lines[3].style.display !== 'none') this.lines[3].style.display = 'none';
    this.el.style.borderColor = softenBorderColor(accent);

    // Convert client coords into parent-relative coords
    const rect = this.parent.getBoundingClientRect();
    let x = clientX - rect.left + 16;
    let y = clientY - rect.top + 14;
    const pw = rect.width || window.innerWidth;
    const ph = rect.height || window.innerHeight;
    x = Math.max(4, Math.min(x, pw - 330));
    y = Math.max(4, Math.min(y, ph - 76));

    this.el.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`;
    if (!this.visible) {
      this.el.style.display = 'block';
      this.visible = true;
    }
  }

  hide(): void {
    if (this.visible) {
      this.el.style.display = 'none';
      this.visible = false;
    }
  }

  dispose(): void {
    if (this.el.parentElement) this.el.parentElement.removeChild(this.el);
    void this.parent;
  }
}

export interface LayerTagItem {
  key: string;
  label: string;
  color: string;
  x: number;
  y: number;
  active: boolean;
}

const TAG_CAP = 12;

/**
 * Clickable DOM labels for exploded assembly layers (max 12 pooled elements).
 * Stops pointer propagation so clicking a tag never orbits/drags the 3D camera.
 */
export class LayerTagOverlay {
  readonly container: HTMLDivElement;
  private readonly parent: HTMLElement;
  private readonly slots: {
    el: HTMLDivElement;
    dot: HTMLSpanElement;
    text: HTMLSpanElement;
    key: string;
    lastText: string;
    lastColor: string;
    lastActive: boolean;
    lastTransform: string;
    visible: boolean;
  }[] = [];

  constructor(parent: HTMLElement, onSelect: (key: string) => void) {
    this.parent = parent;
    this.container = document.createElement('div');
    this.container.className = 'fabric-explode-labels';
    this.container.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:4;';
    parent.appendChild(this.container);

    for (let i = 0; i < TAG_CAP; i++) {
      const el = document.createElement('div');
      el.style.cssText = [
        'position:absolute',
        'left:0',
        'top:0',
        'display:none',
        'align-items:center',
        'gap:6px',
        'padding:4px 10px',
        'border-radius:7px',
        'background:rgba(10,19,33,.94)',
        'border:1px solid rgba(120,170,255,.3)',
        'box-shadow:0 6px 18px rgba(0,0,0,.45)',
        'font:600 11px/1.35 "Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif',
        'color:#e6f0ff',
        'white-space:nowrap',
        'cursor:pointer',
        'user-select:none',
        'pointer-events:auto',
        'will-change:transform',
      ].join(';');

      const dot = document.createElement('span');
      dot.style.cssText = 'display:inline-block;width:7px;height:7px;border-radius:50%;flex:none;background:#38bdf8;';
      const text = document.createElement('span');
      el.appendChild(dot);
      el.appendChild(text);

      const slot = { el, dot, text, key: '', lastText: '', lastColor: '', lastActive: false, lastTransform: '', visible: false };
      el.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (slot.key) onSelect(slot.key);
      });
      this.container.appendChild(el);
      this.slots.push(slot);
    }
  }

  update(items: LayerTagItem[], maxWidth: number): void {
    const usable = items
      .filter((it) => Number.isFinite(it.x) && Number.isFinite(it.y) && it.x > -40 && it.x < maxWidth - 60)
      .sort((a, b) => a.y - b.y)
      .slice(0, TAG_CAP);

    // Greedy vertical separation so tags never overlap even when zoomed far out
    let prevY = -Infinity;
    const placed: { it: LayerTagItem; y: number }[] = [];
    for (const it of usable) {
      const y = Math.max(it.y, prevY + 30);
      prevY = y;
      placed.push({ it, y });
    }

    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      const entry = placed[i];
      if (!entry) {
        if (s.visible) { s.el.style.display = 'none'; s.visible = false; s.key = ''; }
        continue;
      }
      if (!s.visible) { s.el.style.display = 'flex'; s.visible = true; }
      s.key = entry.it.key;
      const tf = `translate3d(${Math.round(entry.it.x) + 12}px,${Math.round(entry.y) - 14}px,0)`;
      if (s.lastTransform !== tf) { s.el.style.transform = tf; s.lastTransform = tf; }
      if (s.lastText !== entry.it.label) { s.text.textContent = entry.it.label; s.lastText = entry.it.label; }
      if (s.lastColor !== entry.it.color) { s.dot.style.backgroundColor = entry.it.color; s.lastColor = entry.it.color; }
      s.el.style.borderColor = entry.it.active ? entry.it.color : 'rgba(120,170,255,.3)';
      s.el.style.background = entry.it.active ? 'rgba(22,58,66,.96)' : 'rgba(10,19,33,.94)';
      s.text.style.color = entry.it.active ? '#7ef7e3' : '#e6f0ff';
      s.lastActive = entry.it.active;
    }
  }

  dispose(): void {
    if (this.container.parentElement) this.container.parentElement.removeChild(this.container);
  }
}
