import { settings } from './storage.js';

const DB_NAME = 'bayu-wallpapers';
const DB_VERSION = 1;
const STORE = 'items';
const MAX_IMAGE = 1280;
const MAX_VIDEO_BYTES = 40 * 1024 * 1024;

export const BUILTIN_WALLPAPERS = [
  {
    id: 'aurora', name: 'Aurora', particles: 'drift', color: 'rgba(94,224,255,0.55)',
    css: 'radial-gradient(120% 90% at 18% 8%, rgba(40,120,140,0.55) 0%, rgba(8,20,28,0.9) 48%, #03060a 100%), linear-gradient(160deg, rgba(94,224,255,0.18), rgba(120,90,255,0.16))'
  },
  {
    id: 'dusk', name: 'Dusk', particles: null, color: '',
    css: 'linear-gradient(180deg, #2a1c45 0%, #141226 45%, #07060f 100%)'
  },
  {
    id: 'ocean', name: 'Ocean', particles: null, color: '',
    css: 'radial-gradient(120% 100% at 70% 20%, #0e3a44 0%, #072026 45%, #02070b 100%)'
  },
  {
    id: 'ember', name: 'Ember', particles: null, color: '',
    css: 'radial-gradient(110% 90% at 30% 80%, #4a1c10 0%, #1e0b08 48%, #070303 100%)'
  },
  {
    id: 'violet', name: 'Violet haze', particles: null, color: '',
    css: 'radial-gradient(120% 100% at 50% 0%, #2b1a4d 0%, #120b22 55%, #05040a 100%)'
  },
  {
    id: 'forest', name: 'Forest night', particles: null, color: '',
    css: 'radial-gradient(120% 100% at 20% 100%, #12352b 0%, #071a16 50%, #020806 100%)'
  },
  {
    id: 'grid', name: 'Neon grid', particles: null, color: '',
    css: 'linear-gradient(rgba(94,224,255,0.1) 1px, transparent 1px), linear-gradient(90deg, rgba(94,224,255,0.1) 1px, transparent 1px), radial-gradient(120% 100% at 50% 0%, #0b2030 0%, #050a12 60%, #020408 100%)'
  },
  {
    id: 'stardust', name: 'Stardust', particles: 'rise', color: 'rgba(220,245,255,0.6)',
    css: 'radial-gradient(100% 80% at 50% 10%, #101a33 0%, #070a14 55%, #020308 100%)'
  }
];

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
function uid(prefix) { return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`; }

function idbOpen() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

async function idbAll() {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(id) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(item) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(item);
    tx.oncomplete = () => resolve(item);
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(id) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function readFileAsImage(file) {
  return new Promise((resolve, reject) => {
    if (typeof createImageBitmap === 'function') {
      createImageBitmap(file).then(resolve, reject);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image')); };
    img.src = url;
  });
}

export class WallpaperManager {
  constructor({ root, videoEl, fxCanvas, dimEl, pipCanvas, getVideo, getScene, onToast }) {
    this.root = root;
    this.videoEl = videoEl;
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d');
    this.dimEl = dimEl;
    this.pipCanvas = pipCanvas;
    this.pipCtx = pipCanvas.getContext('2d');
    this.getVideo = getVideo;
    this.getScene = getScene;
    this.onToast = onToast;

    this.deviceKind = 'laptop';
    this.perfMode = 'high';
    this.saved = [];
    this.current = 'camera';
    this.fxActive = null;
    this.fxColor = 'rgba(94,224,255,0.55)';
    this.dots = [];
    this._objectUrl = null;
    this._thumbUrls = [];
    this._lastPip = 0;
    this._fxW = 0;
    this._fxH = 0;

    this.pipCanvas.width = 320;
    this.pipCanvas.height = 200;
    this._onResize = () => this._resizeFx();
    window.addEventListener('resize', this._onResize);
  }

  selectionKey() {
    return this.deviceKind === 'phone' ? 'wallpaperPhone' : 'wallpaperLaptop';
  }

  getSelection() {
    return settings.get(this.selectionKey()) || 'camera';
  }

  async init(deviceKind, perfMode) {
    this.deviceKind = deviceKind === 'phone' ? 'phone' : 'laptop';
    this.perfMode = perfMode || 'high';
    this._resizeFx();
    try { this.saved = await idbAll(); } catch { this.saved = []; }
    this.apply();
  }

  setDevice(deviceKind, perfMode) {
    const kind = deviceKind === 'phone' ? 'phone' : 'laptop';
    const mode = perfMode || this.perfMode;
    if (kind === this.deviceKind && mode === this.perfMode) return;
    this.deviceKind = kind;
    this.perfMode = mode;
    this.apply();
  }

  setSelection(value) {
    settings.set(this.selectionKey(), value || 'camera');
    this.apply();
  }

  _clearMedia() {
    if (this._objectUrl) {
      try { URL.revokeObjectURL(this._objectUrl); } catch {}
      this._objectUrl = null;
    }
    try {
      this.videoEl.pause();
      this.videoEl.removeAttribute('src');
      this.videoEl.load();
    } catch {}
    this.videoEl.hidden = true;
  }

  apply() {
    const sel = this.getSelection();
    this.current = sel;
    this._clearMedia();
    this.root.hidden = sel === 'camera' || sel === 'space';
    this.root.style.backgroundImage = '';
    this.fxActive = null;
    this.dots = [];

    this.getScene?.()?.setBackground(sel === 'space' ? 'space' : 'camera');

    if (sel.startsWith('builtin:')) {
      const b = BUILTIN_WALLPAPERS.find((x) => x.id === sel.slice('builtin:'.length));
      if (b) {
        this.root.hidden = false;
        this.root.style.backgroundImage = b.css;
        this.fxActive = b.particles;
        this.fxColor = b.color || 'rgba(94,224,255,0.55)';
        this._initDots();
      }
    } else if (sel.startsWith('saved:')) {
      this._applySaved(sel.slice('saved:'.length));
    }
    this.updateStyle();
  }

  async _applySaved(id) {
    let item = null;
    try { item = await idbGet(id); } catch {}
    if (!item) {
      this.onToast?.('Wallpaper not found. Using camera.');
      settings.set(this.selectionKey(), 'camera');
      this.current = 'camera';
      this.root.hidden = true;
      return;
    }
    if (this.current !== `saved:${id}`) return; // selection changed while loading
    const url = URL.createObjectURL(item.blob);
    this._objectUrl = url;
    if (item.type === 'video') {
      if (this.perfMode !== 'high') {
        this.onToast?.('Video wallpapers are High mode only. Using camera.');
        settings.set(this.selectionKey(), 'camera');
        this.current = 'camera';
        this.root.hidden = true;
        try { URL.revokeObjectURL(url); } catch {}
        this._objectUrl = null;
        return;
      }
      this.root.hidden = false;
      this.videoEl.src = url;
      this.videoEl.hidden = false;
      this.videoEl.play?.().catch(() => {});
    } else {
      this.root.hidden = false;
      this.root.style.backgroundImage = `url("${url}")`;
    }
  }

  updateStyle() {
    const dim = clamp(Number(settings.get('wallDim')) || 0, 0, 80);
    this.dimEl.style.opacity = String(dim / 100);
    let blur = clamp(Number(settings.get('wallBlur')) || 0, 0, 16);
    if (this.perfMode === 'lite') blur = Math.min(blur, 6);
    this.root.style.filter = blur > 0 ? `blur(${blur}px)` : '';
    const parallax = !!settings.get('wallParallax');
    if (!parallax) this.root.style.transform = blur > 0 ? 'scale(1.06)' : 'scale(1.02)';
    this.pipCanvas.hidden = this.root.hidden || !settings.get('cameraPip');
  }

  _resizeFx() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this._fxW = w;
    this._fxH = h;
    this.fxCanvas.width = w;
    this.fxCanvas.height = h;
  }

  _initDots() {
    if (!this.fxActive) { this.dots = []; return; }
    const count = this.perfMode === 'lite' ? 24 : 60;
    this.dots = [];
    for (let i = 0; i < count; i++) {
      const rise = this.fxActive === 'rise';
      this.dots.push({
        x: Math.random() * this._fxW,
        y: Math.random() * this._fxH,
        vx: rise ? (Math.random() - 0.5) * 8 : 6 + Math.random() * 14,
        vy: rise ? -(6 + Math.random() * 16) : (Math.random() - 0.5) * 6,
        r: 0.6 + Math.random() * 1.6,
        phase: Math.random() * Math.PI * 2,
        seed: Math.random() * Math.PI * 2
      });
    }
  }

  update(dt, view) {
    if (this.root.hidden) return;
    if (settings.get('wallParallax')) {
      const k = this.perfMode === 'lite' ? 10 : 22;
      const x = clamp(view?.yaw || 0, -1, 1) * k;
      const y = clamp(view?.pitch || 0, -1, 1) * k;
      this.root.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(1.05)`;
    }
    if (this.fxActive && this.dots.length) this._drawDots(dt);
    this._drawPip();
  }

  _drawDots(dt) {
    const ctx = this.fxCtx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this._fxW, this._fxH);
    ctx.fillStyle = this.fxColor;
    for (const d of this.dots) {
      d.x += d.vx * dt / 1000;
      d.y += d.vy * dt / 1000;
      d.phase += dt / 1000;
      if (d.x < -12) d.x = this._fxW + 12;
      if (d.x > this._fxW + 12) d.x = -12;
      if (d.y < -12) d.y = this._fxH + 12;
      if (d.y > this._fxH + 12) d.y = -12;
      const a = 0.2 + 0.4 * (0.5 + 0.5 * Math.sin(d.phase * 1.4 + d.seed));
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(d.x + Math.sin(d.phase + d.seed) * 5, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  _drawPip() {
    if (this.pipCanvas.hidden) return;
    const now = performance.now();
    if (now - this._lastPip < 120) return;
    this._lastPip = now;
    const v = this.getVideo?.();
    if (!v || v.readyState < 2 || !v.videoWidth) return;
    const w = this.pipCanvas.width;
    const h = this.pipCanvas.height;
    const scale = Math.max(w / v.videoWidth, h / v.videoHeight);
    const dw = v.videoWidth * scale;
    const dh = v.videoHeight * scale;
    try {
      this.pipCtx.drawImage(v, (w - dw) / 2, (h - dh) / 2, dw, dh);
    } catch {}
  }

  async _compress(source) {
    let sw = 0;
    let sh = 0;
    let bitmap = null;
    const isVideo = typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement;
    if (isVideo) {
      sw = source.videoWidth;
      sh = source.videoHeight;
    } else if (source instanceof Blob) {
      bitmap = await readFileAsImage(source);
      sw = bitmap.width;
      sh = bitmap.height;
    } else {
      bitmap = source;
      sw = source.width || source.videoWidth;
      sh = source.height || source.videoHeight;
    }
    if (!sw || !sh) throw new Error('Empty image');
    const scale = Math.min(1, MAX_IMAGE / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (isVideo) {
      const cover = Math.max(w / sw, h / sh);
      const dw = sw * cover;
      const dh = sh * cover;
      ctx.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh);
    } else {
      ctx.drawImage(bitmap, 0, 0, w, h);
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    return { blob, w, h };
  }

  async addPhoto(file) {
    try {
      const { blob, w, h } = await this._compress(file);
      const item = {
        id: uid('wall'),
        name: (file.name || 'Photo').replace(/\.[^.]+$/, '') || 'Photo',
        type: 'image', blob, w, h, createdAt: Date.now()
      };
      await idbPut(item);
      this.saved.unshift(item);
      return item;
    } catch (err) {
      this.onToast?.(`Could not save photo: ${err?.message || err}`);
      return null;
    }
  }

  async addVideo(file) {
    if (this.perfMode !== 'high') { this.onToast?.('Video wallpapers are High mode only.'); return null; }
    if (file.size > MAX_VIDEO_BYTES) { this.onToast?.('Video is too large (max 40 MB).'); return null; }
    try {
      const item = {
        id: uid('wall'),
        name: (file.name || 'Video').replace(/\.[^.]+$/, '') || 'Video',
        type: 'video', blob: file, w: 0, h: 0, createdAt: Date.now()
      };
      await idbPut(item);
      this.saved.unshift(item);
      return item;
    } catch (err) {
      this.onToast?.(`Could not save video: ${err?.message || err}`);
      return null;
    }
  }

  async captureRoomPhoto() {
    const v = this.getVideo?.();
    if (!v || v.readyState < 2 || !v.videoWidth) {
      this.onToast?.('Start the camera first to capture your room.');
      return null;
    }
    try {
      const { blob, w, h } = await this._compress(v);
      const item = { id: uid('wall'), name: 'Room photo', type: 'image', blob, w, h, createdAt: Date.now() };
      await idbPut(item);
      this.saved.unshift(item);
      return item;
    } catch (err) {
      this.onToast?.(`Could not capture: ${err?.message || err}`);
      return null;
    }
  }

  async deleteSaved(id) {
    try { await idbDelete(id); } catch {}
    this.saved = this.saved.filter((x) => x.id !== id);
    if (this.getSelection() === `saved:${id}`) this.setSelection('camera');
  }

  async fillSelect(selectEl) {
    if (!selectEl) return;
    if (!this.saved.length) {
      try { this.saved = await idbAll(); } catch {}
    }
    const cur = this.getSelection();
    selectEl.textContent = '';
    const add = (value, label) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      selectEl.appendChild(o);
    };
    add('camera', 'Camera passthrough');
    add('space', 'Space');
    for (const b of BUILTIN_WALLPAPERS) add(`builtin:${b.id}`, b.name);
    for (const it of this.saved) add(`saved:${it.id}`, it.name || (it.type === 'video' ? 'Video' : 'Photo'));
    selectEl.value = cur;
    if (selectEl.value !== cur) selectEl.value = 'camera';
  }

  buildUI(container, { onChanged } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'panel-stack';

    const label = document.createElement('div');
    label.className = 'section-label';
    label.textContent = 'Wallpaper';

    const grid = document.createElement('div');
    grid.className = 'wall-grid';

    const swatches = [];
    const addSwatch = (value, name, css, extraClass) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'wall-swatch' + (extraClass ? ` ${extraClass}` : '');
      if (css) b.style.backgroundImage = css;
      b.dataset.value = value;
      b.innerHTML = `<span>${name}</span><span class="wall-check" hidden>✓</span>`;
      b.addEventListener('click', () => { this.setSelection(value); refresh(); onChanged?.(); });
      grid.appendChild(b);
      swatches.push(b);
    };
    addSwatch('camera', 'Camera', '', 'camera');
    addSwatch('space', 'Space', '', 'space');
    for (const b of BUILTIN_WALLPAPERS) addSwatch(`builtin:${b.id}`, b.name, b.css);

    const savedHead = document.createElement('div');
    savedHead.className = 'section-label';
    savedHead.textContent = 'My wallpapers';
    const savedList = document.createElement('div');
    savedList.className = 'wall-saved';

    const actions = document.createElement('div');
    actions.className = 'panel-row wrap';
    const photoInput = document.createElement('input');
    photoInput.type = 'file';
    photoInput.accept = 'image/*';
    photoInput.hidden = true;
    const videoInput = document.createElement('input');
    videoInput.type = 'file';
    videoInput.accept = 'video/*';
    videoInput.hidden = true;
    const addPhotoBtn = document.createElement('button');
    addPhotoBtn.type = 'button';
    addPhotoBtn.className = 'small-btn';
    addPhotoBtn.textContent = 'Add photo';
    addPhotoBtn.addEventListener('click', () => photoInput.click());
    const addVideoBtn = document.createElement('button');
    addVideoBtn.type = 'button';
    addVideoBtn.className = 'small-btn';
    addVideoBtn.textContent = 'Add video';
    addVideoBtn.disabled = this.perfMode !== 'high';
    addVideoBtn.title = this.perfMode === 'high' ? '' : 'High mode only';
    addVideoBtn.addEventListener('click', () => videoInput.click());
    const roomBtn = document.createElement('button');
    roomBtn.type = 'button';
    roomBtn.className = 'small-btn';
    roomBtn.textContent = 'From room';
    roomBtn.addEventListener('click', async () => {
      const item = await this.captureRoomPhoto();
      if (item) { this.setSelection(`saved:${item.id}`); await refreshSaved(); refresh(); onChanged?.(); }
    });
    actions.append(addPhotoBtn, addVideoBtn, roomBtn, photoInput, videoInput);

    photoInput.addEventListener('change', async () => {
      const f = photoInput.files?.[0];
      photoInput.value = '';
      if (!f) return;
      const item = await this.addPhoto(f);
      if (item) { this.setSelection(`saved:${item.id}`); await refreshSaved(); refresh(); onChanged?.(); }
    });
    videoInput.addEventListener('change', async () => {
      const f = videoInput.files?.[0];
      videoInput.value = '';
      if (!f) return;
      const item = await this.addVideo(f);
      if (item) { this.setSelection(`saved:${item.id}`); await refreshSaved(); refresh(); onChanged?.(); }
    });

    const dimRow = this._rangeRow('Dim', 'wallDim', 0, 80, 1);
    const blurRow = this._rangeRow('Blur', 'wallBlur', 0, 16, 1);

    const options = document.createElement('div');
    options.className = 'panel-stack';
    options.append(
      this._checkRow('Parallax', 'wallParallax'),
      this._checkRow('Camera picture-in-picture', 'cameraPip')
    );

    wrap.append(label, grid, savedHead, savedList, actions, dimRow, blurRow, options);
    container.appendChild(wrap);

    const refresh = () => {
      const cur = this.getSelection();
      for (const b of swatches) {
        const active = b.dataset.value === cur;
        b.classList.toggle('active', active);
        const check = b.querySelector('.wall-check');
        if (check) check.hidden = !active;
      }
    };

    const refreshSaved = async () => {
      for (const u of this._thumbUrls) { try { URL.revokeObjectURL(u); } catch {} }
      this._thumbUrls = [];
      try { this.saved = await idbAll(); } catch {}
      savedList.textContent = '';
      if (!this.saved.length) {
        const empty = document.createElement('div');
        empty.className = 'wall-empty';
        empty.textContent = 'No saved wallpapers yet. Add a photo or capture your room.';
        savedList.appendChild(empty);
        refresh();
        return;
      }
      for (const item of this.saved) {
        const row = document.createElement('div');
        row.className = 'wall-saved-row';
        let thumb;
        if (item.type === 'video') {
          thumb = document.createElement('div');
          thumb.className = 'wall-thumb';
          thumb.style.display = 'grid';
          thumb.style.placeItems = 'center';
          thumb.textContent = '▶';
        } else {
          thumb = document.createElement('img');
          thumb.className = 'wall-thumb';
          const url = URL.createObjectURL(item.blob);
          this._thumbUrls.push(url);
          thumb.src = url;
          thumb.alt = '';
        }
        const name = document.createElement('button');
        name.type = 'button';
        name.className = 'wall-saved-name';
        name.style.textAlign = 'left';
        name.style.background = 'transparent';
        name.style.border = '0';
        name.textContent = item.name || (item.type === 'video' ? 'Video' : 'Photo');
        name.addEventListener('click', () => { this.setSelection(`saved:${item.id}`); refresh(); onChanged?.(); });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'mini-btn';
        del.textContent = '✕';
        del.setAttribute('aria-label', 'Delete wallpaper');
        del.addEventListener('click', async () => { await this.deleteSaved(item.id); await refreshSaved(); onChanged?.(); });
        row.append(thumb, name, del);
        savedList.appendChild(row);
      }
      refresh();
    };

    refreshSaved();
    refresh();
  }

  _rangeRow(label, key, min, max, step) {
    const row = document.createElement('label');
    row.className = 'wall-range';
    const span = document.createElement('span');
    span.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(Number(settings.get(key)) || 0);
    const out = document.createElement('output');
    out.textContent = input.value;
    input.addEventListener('input', () => {
      settings.set(key, Number(input.value));
      out.textContent = input.value;
      this.updateStyle();
    });
    row.append(span, input, out);
    return row;
  }

  _checkRow(label, key) {
    const l = document.createElement('label');
    l.className = 'toggle';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!settings.get(key);
    cb.addEventListener('change', () => { settings.set(key, cb.checked); this.updateStyle(); });
    const span = document.createElement('span');
    span.textContent = label;
    l.append(cb, span);
    return l;
  }
}
