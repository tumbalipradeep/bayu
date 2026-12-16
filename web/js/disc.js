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

export class AppDisc {
  constructor({ onSelect, onClose, onRequestSettings }) {
    this.onSelect = onSelect;
    this.onClose = onClose;
    this.onRequestSettings = onRequestSettings;
    this.open = false;
    this.center = { x: 0.5, y: 0.5 }; // normalized
    this.radius = 132;
    this.itemSize = 58;
    this.hoverId = null;
    this.hoverSince = 0;
    this.dwellMs = 850;
    this.lastSelectMs = 0;
    this.lastOpenMs = 0;
    this.autoCloseMs = 5000;
    this.lastInteractMs = 0;
    this.cursor = null; // normalized
    this.pinchWas = false;

    this.root = document.createElement('div');
    this.root.className = 'app-disc';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="disc-ring" aria-label="App disc" role="menu">
        <button class="disc-center" type="button" data-app="close" aria-label="Close disc">
          <span class="disc-center-dot"></span>
          <span class="disc-center-label">Close</span>
        </button>
      </div>
    `;
    this.ring = this.root.querySelector('.disc-ring');
    this.centerBtn = this.root.querySelector('.disc-center');
    this.centerBtn.addEventListener('click', () => this.hide('center'));

    this.items = [];
    for (let i = 0; i < APPS.length; i++) {
      const app = APPS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'disc-item';
      btn.dataset.app = app.id;
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = `<span class="disc-icon">${app.icon}</span><span class="disc-label">${app.label}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.select(app.id);
      });
      btn.addEventListener('pointerenter', () => { this.hoverId = app.id; this.hoverSince = performance.now(); this.lastInteractMs = performance.now(); this._syncHover(); });
      btn.addEventListener('pointerleave', () => { if (this.hoverId === app.id) { this.hoverId = null; this._syncHover(); } });
      this.ring.appendChild(btn);
      this.items.push({ ...app, el: btn });
    }

    // prevent page scroll/selection weirdness
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('click', (e) => { if (e.target === this.root) this.hide('backdrop'); });
    document.body.appendChild(this.root);
  }

  layout() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const r = Math.min(this.radius, vw * 0.28, vh * 0.28);
    const cx = Math.max(r + 16, Math.min(vw - r - 16, this.center.x * vw));
    const cy = Math.max(r + 16, Math.min(vh - r - 16, this.center.y * vh));
    this.ring.style.left = cx + 'px';
    this.ring.style.top = cy + 'px';
    this.ring.style.width = (r * 2) + 'px';
    this.ring.style.height = (r * 2) + 'px';
    const n = this.items.length;
    for (let i = 0; i < n; i++) {
      const a = (-Math.PI / 2) + (i * (Math.PI * 2 / n));
      const ix = r + Math.cos(a) * (r - this.itemSize * 0.45) - this.itemSize / 2;
      const iy = r + Math.sin(a) * (r - this.itemSize * 0.45) - this.itemSize / 2;
      const el = this.items[i].el;
      el.style.left = ix + 'px';
      el.style.top = iy + 'px';
      el.style.width = this.itemSize + 'px';
      el.style.height = this.itemSize + 'px';
    }
  }

  show(atNorm) {
    if (atNorm && Number.isFinite(atNorm.x) && Number.isFinite(atNorm.y)) {
      this.center = { x: atNorm.x, y: atNorm.y };
    }
    this.open = true;
    this.root.hidden = false;
    this.root.classList.add('open');
    this.lastOpenMs = performance.now();
    this.lastInteractMs = performance.now();
    this.hoverId = null;
    this.hoverSince = 0;
    this.pinchWas = false;
    this.layout();
    this._syncHover();
  }

  hide(reason) {
    if (!this.open) return;
    this.open = false;
    this.root.classList.remove('open');
    this.root.hidden = true;
    this.hoverId = null;
    this._syncHover();
    if (this.onClose) this.onClose(reason || 'close');
  }

  toggle(atNorm) {
    if (this.open) this.hide('toggle');
    else this.show(atNorm || { x: 0.5, y: 0.5 });
  }

  containsPoint(clientX, clientY) {
    const r = this.ring.getBoundingClientRect();
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    return Math.hypot(dx, dy) <= (r.width / 2 + 10);
  }

  select(id) {
    const now = performance.now();
    if (now - this.lastSelectMs < 500) return;
    this.lastSelectMs = now;
    if (id === 'close') { this.hide('center'); return; }
    this.hide('select');
    if (id === 'settings' && this.onRequestSettings) {
      this.onRequestSettings();
      return;
    }
    if (this.onSelect) this.onSelect(id);
  }

  _syncHover() {
    for (const item of this.items) {
      item.el.classList.toggle('hover', item.id === this.hoverId);
    }
  }

  _itemAtCursor(cursorNorm) {
    if (!cursorNorm) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const x = cursorNorm.x * vw;
    const y = cursorNorm.y * vh;
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const btn = el.closest?.('.disc-item');
    if (btn && this.root.contains(btn)) return btn.dataset.app || null;
    const center = el.closest?.('.disc-center');
    if (center && this.root.contains(center)) return 'close';
    return null;
  }

  update(frame) {
    if (!this.open) return;
    const now = performance.now();
    const cursor = frame.cursor || null;
    this.cursor = cursor;

    // hover by cursor position
    const hit = this._itemAtCursor(cursor);
    if (hit !== this.hoverId) {
      this.hoverId = hit;
      this.hoverSince = hit ? now : 0;
      this._syncHover();
    }
    if (hit) this.lastInteractMs = now;

    // dwell select
    if (hit && this.hoverSince && (now - this.hoverSince) >= this.dwellMs && (now - this.lastSelectMs) > 700) {
      this.select(hit);
      return;
    }

    // pinch select
    const pinch = !!frame.pinch;
    const pinchStart = !!frame.pinchStart;
    if (pinchStart && hit) {
      this.select(hit);
      this.pinchWas = true;
      return;
    }
    // also support quick pinch tap over item
    if (pinch && !this.pinchWas && hit) {
      this.select(hit);
      this.pinchWas = true;
      return;
    }
    if (!pinch) this.pinchWas = false;

    // fist closes
    if (frame.fistGesture) {
      this.hide('fist');
      return;
    }

    // auto close after idle, but pause while hovering icon
    const hovering = !!this.hoverId;
    if (!hovering && (now - this.lastInteractMs) > this.autoCloseMs) {
      this.hide('timeout');
    }
  }
}

export function getDiscApps() { return APPS.slice(); }
