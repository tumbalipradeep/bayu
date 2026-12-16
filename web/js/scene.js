import { clamp } from './utils.js';

export class SceneView {
  constructor(canvas, { deviceKind, perfMode }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.deviceKind = deviceKind;
    this.perfMode = perfMode;
    this.background = 'camera'; // camera | space

    this.yaw = 0;
    this.pitch = 0;
    this.zoom = 1;
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.targetZoom = 1;

    this.dragging = false;
    this.dragPointerId = null;
    this.lastPointer = null;

    this.motionEnabled = false;
    this.motionActive = false;
    this.motionSuspended = false;
    this._motionHandler = (e) => this._onMotion(e);

    this.stars = this._makeStars(140);
    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    this._bindPointer();
    this.resize();
  }

  setMode({ deviceKind, perfMode }) {
    this.deviceKind = deviceKind;
    this.perfMode = perfMode;
    this.resize();
    if (deviceKind === 'phone') this.enableMotion();
    else this.disableMotion();
  }

  setMotionSuspended(suspended) {
    this.motionSuspended = !!suspended;
    if (this.motionSuspended) {
      this.motionActive = false;
      this.targetYaw = 0;
      this.targetPitch = 0;
    }
  }

  setBackground(mode) {
    this.background = mode === 'space' ? 'space' : 'camera';
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.perfMode === 'lite' ? 1.5 : 2);
    const w = Math.floor(window.innerWidth * dpr);
    const h = Math.floor(window.innerHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
  }

  recenter() {
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.targetZoom = 1;
  }

  _bindPointer() {
    const el = this.canvas;
    // Canvas is behind UI but we also listen on window for drag when menu not capturing.
    window.addEventListener('pointerdown', (e) => {
      if (this.deviceKind !== 'laptop') return;
      if (e.button !== 0) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (['input', 'select', 'button', 'textarea', 'label'].includes(tag)) return;
      if (e.target?.closest?.('.menu, .about, .hud, .center-hint button')) return;
      this.dragging = true;
      this.dragPointerId = e.pointerId;
      this.lastPointer = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging || e.pointerId !== this.dragPointerId) return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.targetYaw += dx * 0.0055;
      this.targetPitch = clamp(this.targetPitch + dy * 0.0045, -0.7, 0.7);
    });
    const endDrag = (e) => {
      if (e.pointerId !== this.dragPointerId) return;
      this.dragging = false;
      this.dragPointerId = null;
      this.lastPointer = null;
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    window.addEventListener('wheel', (e) => {
      if (this.deviceKind !== 'laptop') return;
      if (e.target?.closest?.('.menu, .about')) return;
      this.targetZoom = clamp(this.targetZoom + (e.deltaY > 0 ? -0.06 : 0.06), 0.7, 1.4);
      e.preventDefault();
    }, { passive: false });

    window.addEventListener('keydown', (e) => {
      if (this.deviceKind !== 'laptop') return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (['input', 'select', 'textarea'].includes(tag)) return;
      const step = 0.07;
      if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') this.targetYaw -= step;
      if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') this.targetYaw += step;
      if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'w') this.targetPitch = clamp(this.targetPitch - step, -0.7, 0.7);
      if (e.key === 'ArrowDown' || e.key.toLowerCase() === 's') this.targetPitch = clamp(this.targetPitch + step, -0.7, 0.7);
    });
  }

  async enableMotion() {
    if (this.motionEnabled || !window.DeviceOrientationEvent) return;
    // Permission must be requested from a user gesture on iOS; we try, but don't throw.
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        // Defer actual request to an explicit UI action if needed; mark as available.
        this.motionEnabled = true;
        return;
      }
      window.addEventListener('deviceorientation', this._motionHandler, true);
      this.motionEnabled = true;
    } catch {
      this.motionEnabled = false;
    }
  }

  async requestMotionPermission() {
    if (!window.DeviceOrientationEvent) return false;
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res === 'granted') {
          window.addEventListener('deviceorientation', this._motionHandler, true);
          this.motionEnabled = true;
          return true;
        }
        return false;
      }
      // non-iOS: already enabled
      if (!this.motionEnabled) {
        window.addEventListener('deviceorientation', this._motionHandler, true);
        this.motionEnabled = true;
      }
      return true;
    } catch {
      return false;
    }
  }

  disableMotion() {
    window.removeEventListener('deviceorientation', this._motionHandler, true);
    this.motionEnabled = false;
    this.motionActive = false;
  }

  _onMotion(e) {
    if (this.deviceKind !== 'phone' || this.motionSuspended) return;
    // gamma: left-right tilt (-90..90), beta: front-back (-180..180)
    if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
    const g = clamp(e.gamma, -45, 45);
    const b = clamp(e.beta, -45, 45);
    // Map to a gentle look offset. Neutral phone hold is around beta ~45deg.
    this.targetYaw = (g / 45) * 0.55;
    this.targetPitch = ((b - 35) / 45) * 0.35;
    this.motionActive = true;
  }

  _makeStars(n) {
    const arr = [];
    for (let i = 0; i < n; i++) {
      arr.push({
        x: Math.random(),
        y: Math.random(),
        z: 0.2 + Math.random() * 1.0,
        r: 0.4 + Math.random() * 1.8,
        p: Math.random() * Math.PI * 2
      });
    }
    return arr;
  }

  update(dt) {
    const k = 1 - Math.pow(0.06, dt / 16.666);
    this.yaw += (this.targetYaw - this.yaw) * k;
    this.pitch += (this.targetPitch - this.pitch) * k;
    this.zoom += (this.targetZoom - this.zoom) * k;
  }

  render(time) {
    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();

    if (this.background === 'space') {
      this._renderSpace(ctx, w, h, time);
    } else {
      // Camera passthrough: keep canvas transparent but draw a subtle vignette.
      this._renderVignette(ctx, w, h);
    }

    this._renderAnchor(ctx, w, h);
  }

  _renderSpace(ctx, w, h, time) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0a1630');
    g.addColorStop(0.5, '#050912');
    g.addColorStop(1, '#020307');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // parallax offset from view
    const ox = this.yaw * w * 0.25;
    const oy = this.pitch * h * 0.25;

    for (const s of this.stars) {
      const tw = 0.65 + 0.35 * Math.sin(time * 0.0012 + s.p);
      const x = ((s.x * w - ox * s.z) % w + w) % w;
      const y = ((s.y * h - oy * s.z) % h + h) % h;
      ctx.fillStyle = `rgba(220,245,255,${0.25 + 0.55 * tw})`;
      ctx.beginPath();
      ctx.arc(x, y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // soft cyan nebula
    const nx = w * 0.7 - ox * 0.2;
    const ny = h * 0.35 - oy * 0.2;
    const rg = ctx.createRadialGradient(nx, ny, 0, nx, ny, Math.max(w, h) * 0.35);
    rg.addColorStop(0, 'rgba(94,224,255,0.12)');
    rg.addColorStop(1, 'rgba(94,224,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, w, h);

    this._renderVignette(ctx, w, h);
  }

  _renderVignette(ctx, w, h) {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.7);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  _renderAnchor(ctx, w, h) {
    // Placeholder "floating panel" anchor that responds to look/zoom.
    // Real panels arrive in stage (c). This proves the scene layer & motion/look plumbing.
    const cx = w / 2 + this.yaw * w * 0.35;
    const cy = h / 2 + this.pitch * h * 0.45;
    const pw = Math.min(440, w * 0.86) * this.zoom;
    const ph = Math.max(210, pw * 0.62);
    const r = 20;
    const x = cx - pw / 2;
    const y = cy - ph / 2;
    const pad = Math.max(16, pw * 0.055);

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 16;
    roundRect(ctx, x, y, pw, ph, r);
    ctx.fillStyle = 'rgba(16, 20, 28, 0.42)';
    ctx.fill();
    ctx.restore();

    roundRect(ctx, x, y, pw, ph, r);
    ctx.strokeStyle = 'rgba(94,224,255,0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // header line
    ctx.fillStyle = 'rgba(94,224,255,0.08)';
    roundRect(ctx, x, y, pw, 46, [r, r, 0, 0]);
    ctx.fill();
    ctx.fillStyle = '#9edff0';
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    ctx.fillText('BAYU WORKSPACE', x + pad, y + 28);

    // body
    const titleSize = Math.max(16, Math.min(24, pw * 0.058));
    const bodySize = Math.max(12, Math.min(15, pw * 0.036));
    const lineH = Math.max(20, bodySize * 1.65);
    const maxW = pw - pad * 2;

    ctx.fillStyle = 'rgba(244,247,251,0.92)';
    ctx.font = `700 ${titleSize}px system-ui, -apple-system, sans-serif`;
    const titleY = y + 84;
    wrapText(ctx, 'Hand tracking is live (stage b)', x + pad, titleY, maxW, titleSize * 1.25);

    ctx.fillStyle = 'rgba(180,192,210,0.95)';
    ctx.font = `400 ${bodySize}px system-ui, -apple-system, sans-serif`;
    const lines = [
      'Camera shell + hand tracking are active.',
      'Show your hand: point, pinch, open palm, fist.',
      'Floating panels and the app disc arrive next.'
    ];
    let yy = titleY + titleSize * 1.35 + 18;
    for (const line of lines) {
      yy = wrapText(ctx, line, x + pad, yy, maxW, lineH);
    }

    // accent chip
    const chip = 'Stage (b)';
    ctx.font = '700 12px system-ui, -apple-system, sans-serif';
    const tw = Math.min(ctx.measureText(chip).width, pw - 40);
    const chipW = tw + 20;
    const cxp = x + pw - chipW - 14;
    const cyp = y + 11;
    roundRect(ctx, cxp, cyp, chipW, 24, 999);
    ctx.fillStyle = 'rgba(94,224,255,0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(94,224,255,0.35)';
    ctx.stroke();
    ctx.fillStyle = '#8fe8fb';
    ctx.fillText(chip, cxp + 10, cyp + 16);

    ctx.restore();
  }

  getDebugInfo() {
    return {
      yaw: this.yaw,
      pitch: this.pitch,
      zoom: this.zoom,
      motion: this.motionActive,
      background: this.background
    };
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = normalizeRadius(r, w, h);
  ctx.beginPath();
  ctx.moveTo(x + rr.tl, y);
  ctx.lineTo(x + w - rr.tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr.tr);
  ctx.lineTo(x + w, y + h - rr.br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr.br, y + h);
  ctx.lineTo(x + rr.bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr.bl);
  ctx.lineTo(x, y + rr.tl);
  ctx.quadraticCurveTo(x, y, x + rr.tl, y);
  ctx.closePath();
}

function normalizeRadius(r, w, h) {
  let tl, tr, br, bl;
  if (typeof r === 'number') { tl = tr = br = bl = r; }
  else if (Array.isArray(r)) { [tl, tr, br, bl] = r; }
  else { tl = tr = br = bl = 0; }
  const max = Math.min(w, h) / 2;
  return { tl: Math.min(tl, max), tr: Math.min(tr, max), br: Math.min(br, max), bl: Math.min(bl, max) };
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text).split(/\s+/);
  let line = '';
  let yy = y;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, yy);
      line = words[i];
      yy += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, x, yy);
    yy += lineHeight;
  }
  return yy;
}
