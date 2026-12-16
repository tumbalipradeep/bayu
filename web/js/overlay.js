const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],        // thumb
  [0,5],[5,6],[6,7],[7,8],        // index
  [5,9],[9,10],[10,11],[11,12],   // middle
  [9,13],[13,14],[14,15],[15,16], // ring
  [13,17],[17,18],[18,19],[19,20],// pinky
  [0,17]                          // palm
];

export class OverlayRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.w = 0;
    this.h = 0;
    this.lite = false;
    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    this.resize();
  }

  setPerfMode(mode) {
    this.lite = mode === 'lite';
    this.resize();
  }

  resize() {
    // Lite mode: DPR 1 for skeleton layer to save fill-rate.
    this.dpr = this.lite ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(window.innerWidth * this.dpr);
    const h = Math.floor(window.innerHeight * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.w = window.innerWidth;
    this.h = window.innerHeight;
  }

  clear() {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();
  }

  render({ hands, primaryHandLabel, cursor, showSkeleton, gesture }) {
    this.clear();
    const ctx = this.ctx;
    const dpr = this.dpr;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (showSkeleton && hands && hands.length) {
      for (const hand of hands) {
        this._drawHand(hand, hand.label === primaryHandLabel);
      }
    }

    // Cursor
    if (cursor) {
      const x = cursor[0] * this.w;
      const y = cursor[1] * this.h;
      const active = gesture === 'pinch' || gesture === 'pinch_start' || gesture === 'pinch_hold' || gesture === 'two_hand_pinch';
      ctx.beginPath();
      ctx.arc(x, y, active ? 10 : 14, 0, Math.PI * 2);
      ctx.strokeStyle = active ? 'rgba(94,224,255,0.95)' : 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#5ee0ff' : '#ffffff';
      ctx.fill();

      if (gesture) {
        ctx.font = '12px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = 'rgba(220,245,255,0.95)';
        ctx.fillText(labelForGesture(gesture), x + 16, y - 14);
      }
    }

    ctx.restore();
  }

  _drawHand(hand, isPrimary) {
    const ctx = this.ctx;
    const pts = hand.landmarks || [];
    if (pts.length !== 21) return;
    const p = (i) => ({ x: pts[i][0] * this.w, y: pts[i][1] * this.h });

    // Bones only: no shadows, no blur.
    ctx.lineWidth = isPrimary ? 2 : 1.5;
    ctx.strokeStyle = isPrimary ? 'rgba(94,224,255,0.9)' : 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    for (const [a,b] of CONNECTIONS) {
      const pa = p(a), pb = p(b);
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
    }
    ctx.stroke();

    // 21 points only.
    for (let i = 0; i < pts.length; i++) {
      const pt = p(i);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, i === 8 || i === 4 ? 3.5 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = (i === 8 || i === 4) ? (isPrimary ? '#5ee0ff' : '#d7f7ff') : 'rgba(255,255,255,0.9)';
      ctx.fill();
    }

    // label
    const wrist = p(0);
    ctx.font = '11px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = isPrimary ? 'rgba(94,224,255,0.95)' : 'rgba(255,255,255,0.75)';
    ctx.fillText(hand.label || '', wrist.x + 8, wrist.y + 14);
  }
}

function labelForGesture(g) {
  const map = {
    point: 'point',
    pinch: 'pinch',
    pinch_start: 'pinch',
    pinch_hold: 'pinch hold',
    pinch_end: 'release',
    open_palm: 'open palm',
    open_palm_hold: 'open palm hold',
    fist: 'fist',
    fist_gesture: 'fist',
    swipe_left: 'swipe left',
    swipe_right: 'swipe right',
    two_hand_pinch: 'resize'
  };
  return map[g] || g;
}
