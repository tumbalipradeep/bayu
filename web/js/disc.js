const APPS = [
  { id: 'notes', label: 'Notes', icon: 'N' },
  { id: 'todo', label: 'To-do', icon: 'T' },
  { id: 'pomodoro', label: 'Pomodoro', icon: 'P' },
  { id: 'clock', label: 'Clock', icon: 'C' },
  { id: 'browser', label: 'Browser', icon: 'B' },
  { id: 'media', label: 'Media', icon: 'M' },
  { id: 'calculator', label: 'Calc', icon: '=' },
  { id: 'draw', label: 'Air Draw', icon: 'D' },
  { id: 'game', label: 'Game', icon: 'G' },
  { id: 'camera', label: 'Camera', icon: '📷' },
  { id: 'themes', label: 'Themes', icon: '🎨' },
  { id: 'settings', label: 'Settings', icon: '⚙' }
];

const PAGE_SIZE = 8;
const TAU = Math.PI * 2;
const DWELL_MS = 500;
const GRACE_MS = 1000;

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function angDiffDeg(a, b) {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

function drawRune(ctx, x, y, angle, size, rng) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const pts = [];
  for (let i = 0; i < 4; i++) pts.push([(rng() * 2 - 1) * size, (rng() * 2 - 1) * size]);
  const strokes = 2 + Math.floor(rng() * 3);
  ctx.beginPath();
  for (let i = 0; i < strokes; i++) {
    const a = pts[Math.floor(rng() * 4)];
    const b = pts[Math.floor(rng() * 4)];
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.stroke();
  ctx.restore();
}

function makeRingTexture({ size, radiusFrac, ticks, glyphs, color, seed, dotEvery }) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2, cy = size / 2;
  const radius = size * radiusFrac;
  const rng = mulberry32(seed);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1, size * 0.0022);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.arc(cx, cy, radius - size * 0.014, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = 1;

  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * TAU;
    const len = i % 6 === 0 ? size * 0.024 : size * 0.011;
    const r0 = radius + size * 0.004;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len));
    ctx.stroke();
    if (dotEvery && i % dotEvery === 0) {
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * (radius - size * 0.03), cy + Math.sin(a) * (radius - size * 0.03), size * 0.004, 0, TAU);
      ctx.fill();
    }
  }
  for (let i = 0; i < glyphs; i++) {
    const a = ((i + 0.5) / glyphs) * TAU;
    const gr = radius - size * 0.055;
    drawRune(ctx, cx + Math.cos(a) * gr, cy + Math.sin(a) * gr, a + Math.PI / 2, size * 0.016, rng);
  }
  return c.toDataURL('image/png');
}

export class AppDisc {
  constructor({ onSelect, onClose, onRequestSettings, onFeedback }) {
    this.onSelect = onSelect;
    this.onFeedback = onFeedback;
    this.onClose = onClose;
    this.onRequestSettings = onRequestSettings;

    this.open = false;
    this.launching = false;
    this.center = { x: 0.5, y: 0.5 };
    this.holderLabel = null;
    this.page = 0;
    this.pages = [];
    for (let i = 0; i < APPS.length; i += PAGE_SIZE) this.pages.push(APPS.slice(i, i + PAGE_SIZE));
    this.pageApps = [];

    this.r = 150;
    this.cx = 0;
    this.cy = 0;
    this.itemSize = 58;

    this.hoverId = null;
    this.hoverSince = 0;
    this.hoverSource = null;
    this.progress = 0;

    this.deviceKind = 'laptop';
    this.controlMode = 'point';
    this.sensitivity = 'normal';
    this.rotaryIndex = 0;
    this.rotaryOffset = 0;
    this.rotaryTarget = 0;
    this.rotaryRefX = null;
    this.pointerHistory = [];
    this.sawOpenRelease = false;
    this.openPalmProgress = 0;

    this.tip = null;
    this.trail = [];
    this.tipTrail = [];
    this.particles = [];
    this.lastPageMs = 0;

    this.sawHand = false;
    this.lastHandMs = 0;

    this.effectsPref = 'auto';
    this.perfMode = 'high';
    this.effects = 'high';
    this.maxParticles = 80;

    this.debug = false;
    this.debugAngle = null;
    this.debugDist = 0;

    this.root = document.createElement('div');
    this.root.className = 'app-disc';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="disc-stage">
        <div class="disc-ring ring-outer"><div class="disc-ring-img"></div></div>
        <div class="disc-ring ring-mid"><div class="disc-ring-img"></div></div>
        <div class="disc-ring ring-inner"><div class="disc-ring-img"></div></div>
        <svg class="disc-draw" viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="96"></circle></svg>
        <canvas class="disc-fx" aria-hidden="true"></canvas>
        <div class="disc-items"></div>
        <button class="disc-center" type="button" aria-label="Close app disc">
          <span class="disc-center-dot"></span>
          <span class="disc-center-label">Close</span>
        </button>
        <div class="disc-page">
          <button class="disc-page-btn" type="button" data-page="-1" aria-label="Previous page">‹</button>
          <div class="disc-dots"></div>
          <button class="disc-page-btn" type="button" data-page="1" aria-label="Next page">›</button>
        </div>
      </div>
    `;
    document.body.appendChild(this.root);

    this.stage = this.root.querySelector('.disc-stage');
    this.itemsHost = this.root.querySelector('.disc-items');
    this.fx = this.root.querySelector('.disc-fx');
    this.fxCtx = this.fx.getContext('2d');
    this.centerBtn = this.root.querySelector('.disc-center');
    this.pageRow = this.root.querySelector('.disc-page');
    this.dots = this.root.querySelector('.disc-dots');
    this.centerBtn.addEventListener('click', () => this.hide('center'));
    for (const b of this.root.querySelectorAll('.disc-page-btn')) {
      b.addEventListener('click', (e) => { e.stopPropagation(); this.changePage(Number(b.dataset.page)); });
    }

    this.itemsById = {};
    for (const app of APPS) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'disc-item';
      el.dataset.app = app.id;
      el.setAttribute('aria-label', app.label);
      el.innerHTML = `
        <span class="disc-icon">${app.icon}</span>
        <span class="disc-label">${app.label}</span>
        <svg class="disc-progress" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46"></circle></svg>
      `;
      el.addEventListener('click', (e) => { e.stopPropagation(); this.select(app.id); });
      el.addEventListener('pointerenter', () => {
        if (!this.open || this.launching || this.controlMode !== 'point') return;
        this.setHover(app.id, 'mouse');
      });
      this.itemsHost.appendChild(el);
      const circle = el.querySelector('.disc-progress circle');
      circle.style.strokeDasharray = String(TAU * 46);
      circle.style.strokeDashoffset = String(TAU * 46);
      this.itemsById[app.id] = { app, el, circle, lastP: -1 };
    }

    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('click', (e) => { if (e.target === this.root) this.hide('backdrop'); });

    this.setEffects('auto', 'high');
    this._buildTextures();
    window.addEventListener('resize', () => { if (this.open) this.layout(); });

    this._fxRaf = 0;
    this._fxRunning = false;
    this._lastFx = 0;
    this._spawnAcc = 0;
    this._closeTimer = null;
  }

  _buildTextures() {
    const size = 448;
    const layers = [
      ['.ring-outer', { radiusFrac: 0.48, ticks: 84, glyphs: 26, color: 'rgba(94,224,255,0.55)', seed: 1337, dotEvery: 7 }],
      ['.ring-mid', { radiusFrac: 0.40, ticks: 56, glyphs: 18, color: 'rgba(255,255,255,0.34)', seed: 4242, dotEvery: 0 }],
      ['.ring-inner', { radiusFrac: 0.32, ticks: 40, glyphs: 12, color: 'rgba(94,224,255,0.62)', seed: 9001, dotEvery: 5 }]
    ];
    for (const [sel, opts] of layers) {
      const el = this.root.querySelector(`${sel} .disc-ring-img`);
      el.style.backgroundImage = `url("${makeRingTexture({ size, ...opts })}")`;
    }
  }

  setEffects(pref, perfMode) {
    this.effectsPref = pref || 'auto';
    this.perfMode = perfMode || 'high';
    this.effects = this.effectsPref === 'auto'
      ? (this.perfMode === 'lite' ? 'low' : 'high')
      : this.effectsPref;
    this.maxParticles = this.effects === 'high' ? 80 : 30;
    this.root.dataset.effects = this.effects;
    if (this.particles.length > this.maxParticles) this.particles.length = this.maxParticles;
  }

  show(atNorm, holderLabel) {
    if (this.open) return;
    this.open = true;
    this.launching = false;
    this.holderLabel = holderLabel || null;
    if (atNorm && Number.isFinite(atNorm.x) && Number.isFinite(atNorm.y)) {
      this.center = { x: clamp(atNorm.x, 0, 1), y: clamp(atNorm.y, 0, 1) };
    }
    this.page = 0;
    this.sawHand = false;
    this.lastHandMs = performance.now();
    this.tip = null;
    this.trail = [];
    this.tipTrail = [];
    this.particles = [];
    this.hoverId = null;
    this.hoverSince = 0;
    this.hoverSource = null;
    this.progress = 0;
    this.lastPageMs = 0;
    this.pointerHistory = [];
    this.sawOpenRelease = false;
    this.openPalmProgress = 0;

    clearTimeout(this._closeTimer);
    this.root.hidden = false;
    this.root.classList.remove('closing');
    this.layout();
    this.renderPage();
    void this.stage.offsetWidth;
    requestAnimationFrame(() => { if (this.open) this.root.classList.add('open'); });
    this.startFx();
  }

  hide(reason) {
    if (!this.open) return;
    this.open = false;
    this.root.classList.remove('open');
    this.root.classList.add('closing');
    this.setHover(null);
    clearTimeout(this._closeTimer);
    this._closeTimer = setTimeout(() => {
      this.root.hidden = true;
      this.root.classList.remove('closing');
      this.stopFx();
      this.onClose?.(reason || 'close');
    }, 190);
  }

  toggle(atNorm) {
    if (this.open) this.hide('toggle');
    else this.show(atNorm || { x: 0.5, y: 0.5 });
  }

  layout() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const base = this.deviceKind === 'phone' ? 0.34 : 0.28;
    const maxR = this.deviceKind === 'phone' ? 220 : 200;
    const r = Math.max(96, Math.min(maxR, Math.min(vw, vh) * base));
    const cx = clamp(this.center.x * vw, r + 12, vw - r - 12);
    const cy = clamp(this.center.y * vh, r + 12, vh - r - 44);
    this.r = r;
    this.cx = cx;
    this.cy = cy;
    this.stage.style.left = `${cx}px`;
    this.stage.style.top = `${cy}px`;
    this.stage.style.width = `${r * 2}px`;
    this.stage.style.height = `${r * 2}px`;

    this.itemSize = Math.round(clamp(r * 0.38, this.deviceKind === 'phone' ? 64 : 52, 78));
    const centerSize = Math.round(clamp(r * 0.5, 64, 82));
    this.centerBtn.style.width = `${centerSize}px`;
    this.centerBtn.style.height = `${centerSize}px`;

    const dpr = this.effects === 'high' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    this.fxScale = dpr;
    this.fx.width = Math.round(r * 2 * dpr);
    this.fx.height = Math.round(r * 2 * dpr);

    if (this.open) this.positionItems();
  }

  positionItems() {
    const n = this.pageApps.length || 1;
    const step = 360 / n;
    const ringR = this.r * 0.78;
    for (let i = 0; i < this.pageApps.length; i++) {
      const app = this.pageApps[i];
      const it = this.itemsById[app.id];
      if (!it) continue;
      const offset = this.controlMode === 'rotary' ? this.rotaryOffset : 0;
      const a = (-90 + i * step + offset) * Math.PI / 180;
      const x = this.r + Math.cos(a) * ringR;
      const y = this.r + Math.sin(a) * ringR;
      it.el.style.width = `${this.itemSize}px`;
      it.el.style.height = `${this.itemSize}px`;
      it.el.style.left = `${x - this.itemSize / 2}px`;
      it.el.style.top = `${y - this.itemSize / 2}px`;
      it.el.style.setProperty('--d', `${0.06 + i * 0.025}s`);
    }
  }

  renderPage() {
    this.pageApps = this.pages[this.page] || [];
    const ids = new Set(this.pageApps.map((a) => a.id));
    for (const app of APPS) {
      const it = this.itemsById[app.id];
      it.el.hidden = !ids.has(app.id);
      it.el.classList.remove('hover', 'launch', 'selected');
    }
    this.hoverId = null;
    this.hoverSince = 0;
    this.hoverSource = null;
    this.progress = 0;
    this.rotaryIndex = 0;
    this.rotaryOffset = 0;
    this.rotaryTarget = 0;
    this.rotaryRefX = null;
    this.updateProgressUI();
    this.positionItems();
    if (this.controlMode === 'rotary') this.updateRotaryClasses();

    this.dots.textContent = '';
    for (let i = 0; i < this.pages.length; i++) {
      const d = document.createElement('span');
      d.className = 'disc-dot' + (i === this.page ? ' active' : '');
      this.dots.appendChild(d);
    }
    this.pageRow.hidden = this.pages.length < 2;
  }

  changePage(dir, fromRotary = false) {
    if (this.pages.length < 2) return;
    this.page = (this.page + dir + this.pages.length) % this.pages.length;
    this.renderPage();
    if (fromRotary) {
      const n = this.pageApps.length;
      this.rotaryIndex = dir > 0 ? 0 : n - 1;
      this.rotaryTarget = -(this.rotaryIndex * 360 / Math.max(1, n));
      this.rotaryOffset = this.rotaryTarget;
      this.rotaryRefX = null;
      this.positionItems();
      this.updateRotaryClasses();
    }
  }

  setHover(id, source) {
    if (this.hoverId === id) {
      if (source && this.hoverSource !== source) this.hoverSource = source;
      return;
    }
    if (this.hoverId && this.itemsById[this.hoverId]) this.itemsById[this.hoverId].el.classList.remove('hover');
    this.hoverId = id;
    this.hoverSince = id ? performance.now() : 0;
    this.hoverSource = id ? (source || null) : null;
    this.progress = 0;
    if (id && this.itemsById[id]) this.itemsById[id].el.classList.add('hover');
  }

  updateProgressUI() {
    const activeId = this.controlMode === 'rotary'
      ? this.pageApps[this.rotaryIndex]?.id
      : this.hoverId;
    for (const id in this.itemsById) {
      const it = this.itemsById[id];
      const p = id === activeId ? this.progress : 0;
      if (Math.abs(p - it.lastP) < 0.02) continue;
      it.lastP = p;
      it.circle.style.strokeDashoffset = String(TAU * 46 * (1 - p));
    }
  }

  select(id) {
    if (this.launching) return;
    const it = this.itemsById[id];
    if (!it) {
      if (id === 'settings' && this.onRequestSettings) this.onRequestSettings();
      return;
    }
    this.launching = true;
    this.onFeedback?.('select');
    it.el.classList.add('launch');
    this.burst(id, this.effects === 'high' ? 18 : 9);
    setTimeout(() => {
      this.hide('select');
      if (id === 'settings' && this.onRequestSettings) this.onRequestSettings();
      else this.onSelect?.(id);
    }, 170);
  }

  burst(id, count) {
    const idx = this.pageApps.findIndex((a) => a.id === id);
    if (idx < 0) return;
    const n = this.pageApps.length;
    const a = (-90 + idx * (360 / n)) * Math.PI / 180;
    const bx = this.r + Math.cos(a) * this.r * 0.78;
    const by = this.r + Math.sin(a) * this.r * 0.78;
    for (let i = 0; i < count && this.particles.length < this.maxParticles; i++) {
      const ang = Math.random() * TAU;
      const sp = 40 + Math.random() * 120;
      this.particles.push({
        x: bx, y: by,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        life: 320 + Math.random() * 420,
        max: 740,
        size: 1 + Math.random() * 2.2,
        color: Math.random() < 0.6 ? 'cyan' : 'white'
      });
    }
  }

  startFx() {
    if (this._fxRunning) return;
    this._fxRunning = true;
    this._lastFx = performance.now();
    const loop = () => {
      if (!this._fxRunning) return;
      const now = performance.now();
      const dt = Math.min(50, now - this._lastFx);
      this._lastFx = now;
      this.stepFx(dt);
      this.drawFx();
      this._fxRaf = requestAnimationFrame(loop);
    };
    this._fxRaf = requestAnimationFrame(loop);
  }

  stopFx() {
    this._fxRunning = false;
    if (this._fxRaf) cancelAnimationFrame(this._fxRaf);
    this._fxRaf = 0;
  }

  stepFx(dt) {
    const rate = this.effects === 'high' ? 55 : 16;
    this._spawnAcc += (dt / 1000) * rate;
    while (this._spawnAcc >= 1 && this.particles.length < this.maxParticles) {
      this._spawnAcc -= 1;
      const a = Math.random() * TAU;
      const rr = this.r * (0.52 + Math.random() * 0.5);
      const out = 14 + Math.random() * 42;
      this.particles.push({
        x: this.r + Math.cos(a) * rr,
        y: this.r + Math.sin(a) * rr,
        vx: Math.cos(a) * out + (Math.random() - 0.5) * 18,
        vy: Math.sin(a) * out + (Math.random() - 0.5) * 18,
        life: 520 + Math.random() * 900,
        max: 1420,
        size: 0.6 + Math.random() * 1.8,
        color: Math.random() < 0.55 ? 'cyan' : 'white'
      });
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt / 1000;
      p.y += p.vy * dt / 1000;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    const now = performance.now();
    while (this.trail.length && now - this.trail[0].t > 240) this.trail.shift();
  }

  drawFx() {
    const ctx = this.fxCtx;
    const s = this.fxScale;
    const size = this.r * 2;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.clearRect(0, 0, size, size);

    for (const p of this.particles) {
      const a = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color === 'cyan' ? 'rgba(94,224,255,1)' : 'rgba(235,252,255,1)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (this.tip) {
      const t = this.tip;
      if (this.effects === 'high') {
        for (let i = 0; i < this.trail.length; i++) {
          const tr = this.trail[i];
          const a = (i + 1) / this.trail.length;
          ctx.globalAlpha = a * 0.5;
          ctx.fillStyle = 'rgba(94,224,255,1)';
          ctx.beginPath();
          ctx.arc(tr.x, tr.y, 2 + a * 3, 0, TAU);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        const g = ctx.createRadialGradient(t.x, t.y, 0, t.x, t.y, 20);
        g.addColorStop(0, 'rgba(235,252,255,0.95)');
        g.addColorStop(0.35, 'rgba(94,224,255,0.55)');
        g.addColorStop(1, 'rgba(94,224,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(t.x, t.y, 20, 0, TAU);
        ctx.fill();
      } else {
        ctx.fillStyle = 'rgba(94,224,255,0.85)';
        ctx.beginPath();
        ctx.arc(t.x, t.y, 8, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(240,253,255,0.95)';
        ctx.beginPath();
        ctx.arc(t.x, t.y, 3, 0, TAU);
        ctx.fill();
      }
    }

    if (this.debug) this.drawDebug(ctx);
  }

  drawDebug(ctx) {
    const n = this.pageApps.length || 1;
    const step = 360 / n;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, monospace';
    for (let i = 0; i < n; i++) {
      const a = (-90 + i * step + step / 2) * Math.PI / 180;
      ctx.strokeStyle = 'rgba(255,90,120,0.55)';
      ctx.beginPath();
      ctx.moveTo(this.r, this.r);
      ctx.lineTo(this.r + Math.cos(a) * this.r * 0.96, this.r + Math.sin(a) * this.r * 0.96);
      ctx.stroke();
      const la = (-90 + i * step) * Math.PI / 180;
      ctx.fillStyle = 'rgba(255,140,160,0.8)';
      ctx.fillText(String(i), this.r + Math.cos(la) * this.r * 0.5 - 3, this.r + Math.sin(la) * this.r * 0.5 + 3);
    }
    if (this.debugAngle !== null) {
      const a = this.debugAngle * Math.PI / 180;
      ctx.strokeStyle = 'rgba(120,255,170,0.95)';
      ctx.beginPath();
      ctx.moveTo(this.r, this.r);
      ctx.lineTo(this.r + Math.cos(a) * this.r * 0.9, this.r + Math.sin(a) * this.r * 0.9);
      ctx.stroke();
      ctx.fillStyle = 'rgba(160,255,200,0.95)';
      ctx.fillText(`${this.debugAngle.toFixed(0)}° d=${this.debugDist.toFixed(0)}`, 8, this.r * 2 - 8);
    }
    ctx.restore();
  }

  configure(frame) {
    const deviceKind = frame.deviceKind || this.deviceKind;
    let changed = false;
    if (deviceKind !== this.deviceKind) { this.deviceKind = deviceKind; changed = true; }
    const mode = frame.control === 'rotary' || frame.control === 'point' ? frame.control : this.controlMode;
    if (mode !== this.controlMode) {
      this.controlMode = mode;
      this.setHover(null);
      this.rotaryIndex = 0;
      this.rotaryOffset = 0;
      this.rotaryTarget = 0;
      this.rotaryRefX = null;
      changed = true;
    }
    if (frame.sensitivity && frame.sensitivity !== this.sensitivity) this.sensitivity = frame.sensitivity;
    if (changed && this.open) {
      this.layout();
      this.updateRotaryClasses();
    }
  }

  update(frame) {
    if (!this.open) return;
    this.configure(frame);
    const now = performance.now();

    if (frame.effects !== undefined && (frame.effects !== this.effectsPref || frame.perfMode !== this.perfMode)) {
      this.setEffects(frame.effects, frame.perfMode);
    }
    this.debug = !!frame.debug;

    const handsPresent = !!frame.handsPresent;
    if (handsPresent) { this.sawHand = true; this.lastHandMs = now; }
    if (frame.trackingActive && this.sawHand && now - this.lastHandMs > GRACE_MS) {
      this.hide('no-hand');
      return;
    }
    if (frame.fistGesture) { this.hide('fist'); return; }

    const pointer = frame.indexTip
      ? { x: clamp(frame.indexTip.x, 0, 1) * window.innerWidth, y: clamp(frame.indexTip.y, 0, 1) * window.innerHeight }
      : null;
    if (pointer) {
      this.tip = { x: pointer.x - (this.cx - this.r), y: pointer.y - (this.cy - this.r) };
      this.trail.push({ x: this.tip.x, y: this.tip.y, t: now });
      if (this.trail.length > 8) this.trail.shift();
      this.pointerHistory.push({ x: pointer.x, y: pointer.y, t: now });
      while (this.pointerHistory.length && now - this.pointerHistory[0].t > 400) this.pointerHistory.shift();
      if (this.controlMode === 'point') this.trackSwipe(pointer.x, now);
    } else {
      this.tip = null;
      this.inDead = false;
      this.debugAngle = null;
    }

    // Open-palm launch: armed only after the palm is released once, so opening the disc does not auto-launch.
    if (!frame.openPalm) this.sawOpenRelease = true;
    const held = frame.openPalmHeldMs || 0;
    this.openPalmProgress = frame.openPalm ? clamp(held / 500, 0, 1) : 0;
    if (frame.openPalm && this.sawOpenRelease && held >= 500 && !this.launching) {
      this.launchSelected();
      return;
    }

    if (this.controlMode === 'rotary') {
      this.progress = this.openPalmProgress;
      this.updateRotary(pointer);
    } else {
      this.updatePoint(pointer, now);
    }
    this.updateProgressUI();

    if (frame.pinchStart && !this.launching) {
      if (this.controlMode === 'rotary') {
        this.launchSelected();
        return;
      }
      const frozen = this.pointerAt(now - 150) || pointer;
      const id = frozen ? this.iconAt(frozen.x, frozen.y) : this.hoverId;
      if (id) { this.setHover(id, 'hand'); this.select(id); return; }
    }

    if (this.controlMode === 'point') {
      if (frame.swipe === 'left') this.changePage(1);
      else if (frame.swipe === 'right') this.changePage(-1);
    }
  }

  launchSelected() {
    const id = this.controlMode === 'rotary'
      ? this.pageApps[this.rotaryIndex]?.id
      : this.hoverId;
    if (id) this.select(id);
  }

  pointerAt(t) {
    let best = null;
    for (const p of this.pointerHistory) if (p.t <= t) best = p;
    return best || this.pointerHistory[0] || null;
  }

  iconAt(px, py) {
    if (!this.pageApps.length) return null;
    const ang = Math.atan2(py - this.cy, px - this.cx) * 180 / Math.PI;
    const n = this.pageApps.length;
    const step = 360 / n;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(angDiffDeg(ang, -90 + i * step));
      if (d < bestD) { bestD = d; best = i; }
    }
    return this.pageApps[best].id;
  }

  updatePoint(pointer, now) {
    if (!pointer) { this.progress = 0; return; }
    const dx = pointer.x - this.cx;
    const dy = pointer.y - this.cy;
    const dist = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx) * 180 / Math.PI;
    this.debugAngle = ang;
    this.debugDist = dist;
    this.inDead = dist <= this.r * 0.28;

    if (!this.inDead) {
      const n = this.pageApps.length;
      const step = 360 / n;
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const d = Math.abs(angDiffDeg(ang, -90 + i * step));
        if (d < bestD) { bestD = d; best = i; }
      }
      const curIdx = this.pageApps.findIndex((a) => a.id === this.hoverId);
      let chosen = best;
      if (curIdx >= 0) {
        const curD = Math.abs(angDiffDeg(ang, -90 + curIdx * step));
        if (curD <= step / 2 + 14) chosen = curIdx;
      }
      this.setHover(this.pageApps[chosen].id, 'hand');
    }

    if (this.hoverId && this.hoverSource === 'hand' && !this.inDead) {
      if (!this.hoverSince) this.hoverSince = now;
      this.progress = clamp((now - this.hoverSince) / DWELL_MS, 0, 1);
      if (this.progress >= 1) { this.select(this.hoverId); return; }
    } else {
      this.progress = 0;
      if (!this.hoverId) this.hoverSince = 0;
    }
  }

  updateRotary(pointer) {
    if (pointer) {
      if (this.rotaryRefX === null) this.rotaryRefX = pointer.x;
      const stepX = Math.max(36, window.innerWidth * 0.1);
      const steps = Math.round((pointer.x - this.rotaryRefX) / stepX);
      if (steps !== 0) {
        this.rotaryRefX += steps * stepX;
        this.rotate(steps);
      }
    }
    const delta = this.rotaryTarget - this.rotaryOffset;
    if (Math.abs(delta) > 0.05) {
      this.rotaryOffset += delta * 0.22;
      this.positionItems();
    } else if (this.rotaryOffset !== this.rotaryTarget) {
      this.rotaryOffset = this.rotaryTarget;
      this.positionItems();
    }
  }

  rotate(steps) {
    const n = this.pageApps.length;
    if (!n) return;
    let idx = this.rotaryIndex + steps;
    let pageChanged = false;
    if (idx >= n && this.pages.length > 1) { this.changePage(1, true); pageChanged = true; }
    else if (idx < 0 && this.pages.length > 1) { this.changePage(-1, true); pageChanged = true; }
    else idx = clamp(idx, 0, n - 1);
    if (!pageChanged && idx !== this.rotaryIndex) {
      this.rotaryIndex = idx;
      this.rotaryTarget = -(idx * 360 / n);
      this.onFeedback?.('tick');
      this.updateRotaryClasses();
    }
  }

  updateRotaryClasses() {
    this.pageApps.forEach((app, i) => {
      const it = this.itemsById[app.id];
      if (it) it.el.classList.toggle('selected', this.controlMode === 'rotary' && i === this.rotaryIndex);
    });
  }

  trackSwipe(px, now) {
    if (this.pages.length < 2 || this.launching) return;
    this.tipTrail.push({ x: px, t: now });
    while (this.tipTrail.length && now - this.tipTrail[0].t > 300) this.tipTrail.shift();
    if (now - this.lastPageMs < 700) return;
    const first = this.tipTrail[0];
    if (!first || now - first.t < 90) return;
    const dx = px - first.x;
    if (Math.abs(dx) > window.innerWidth * 0.18) {
      this.changePage(dx < 0 ? 1 : -1);
      this.lastPageMs = now;
      this.tipTrail = [];
    }
  }
}

export function getDiscApps() { return APPS.slice(); }
