/**
 * Captures what the user sees (camera + world + hand overlay, no DOM panels)
 * as a photo or a short silent video, with a Bayu watermark.
 */
export class CaptureManager {
  constructor({ getVideo, getWorldCanvas, getOverlayCanvas, getMirror, getDeviceKind, onToast }) {
    this.getVideo = getVideo;
    this.getWorldCanvas = getWorldCanvas;
    this.getOverlayCanvas = getOverlayCanvas;
    this.getMirror = getMirror;
    this.getDeviceKind = getDeviceKind;
    this.onToast = onToast;
    this.recorder = null;
    this.recordRaf = 0;
    this.recordCanvas = null;
    this.maxRecordMs = 8000;
  }

  _size() {
    const max = 1280;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const scale = Math.min(1, max / Math.max(vw, vh));
    return { w: Math.max(2, Math.round(vw * scale)), h: Math.max(2, Math.round(vh * scale)) };
  }

  _drawFrame(ctx, w, h, withOverlay = true) {
    const video = this.getVideo?.();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, w, h);
    if (video && video.readyState >= 2 && video.videoWidth) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const cover = Math.max(w / vw, h / vh);
      const dw = vw * cover;
      const dh = vh * cover;
      ctx.save();
      if (this.getMirror?.()) { ctx.translate(w, 0); ctx.scale(-1, 1); }
      ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.restore();
    }
    const world = this.getWorldCanvas?.();
    if (world) ctx.drawImage(world, 0, 0, w, h);
    if (withOverlay) {
      const overlay = this.getOverlayCanvas?.();
      if (overlay) ctx.drawImage(overlay, 0, 0, w, h);
    }
    this._watermark(ctx, w, h);
  }

  _watermark(ctx, w, h) {
    const pad = Math.max(10, Math.round(w * 0.018));
    ctx.save();
    ctx.font = `600 ${Math.max(11, Math.round(w * 0.016))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillText('Bayu', w - pad + 1, h - pad + 1);
    ctx.fillStyle = 'rgba(235,252,255,0.9)';
    ctx.fillText('Bayu', w - pad, h - pad);
    ctx.restore();
  }

  _canCapture() {
    const video = this.getVideo?.();
    if (!video || video.readyState < 2) {
      this.onToast?.('Start the camera first.');
      return false;
    }
    return true;
  }

  async capturePhoto() {
    if (!this._canCapture()) return null;
    try {
      const { w, h } = this._size();
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      this._drawFrame(ctx, w, h, true);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return null;
      await this.deliver(blob, `bayu-${Date.now()}.png`);
      return blob;
    } catch (err) {
      this.onToast?.(`Capture failed: ${err?.message || err}`);
      return null;
    }
  }

  isRecording() { return !!this.recorder && this.recorder.state === 'recording'; }

  async toggleRecording() {
    if (this.isRecording()) { this.stopRecording(); return; }
    await this.startRecording();
  }

  async startRecording() {
    if (!this._canCapture()) return;
    const { w, h } = this._size();
    this.recordCanvas = document.createElement('canvas');
    this.recordCanvas.width = w;
    this.recordCanvas.height = h;
    const ctx = this.recordCanvas.getContext('2d');
    if (typeof this.recordCanvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      this.onToast?.('Video recording is not supported in this browser.');
      return;
    }
    const stream = this.recordCanvas.captureStream(24);
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      .find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
    const chunks = [];
    try {
      this.recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch (err) {
      this.onToast?.(`Could not start recording: ${err?.message || err}`);
      return;
    }
    this.recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    this.recorder.onstop = async () => {
      cancelAnimationFrame(this.recordRaf);
      this.recordRaf = 0;
      const type = mime || 'video/webm';
      const blob = new Blob(chunks, { type });
      this.recorder = null;
      try { if (blob.size) await this.deliver(blob, `bayu-${Date.now()}.webm`); }
      catch (err) { this.onToast?.(`Could not save recording: ${err?.message || err}`); }
    };
    const draw = () => {
      if (!this.isRecording()) return;
      this._drawFrame(ctx, w, h, true);
      this.recordRaf = requestAnimationFrame(draw);
    };
    this.recorder.start();
    draw();
    this.onToast?.(`Recording up to ${Math.round(this.maxRecordMs / 1000)}s…`);
    clearTimeout(this._recordTimer);
    this._recordTimer = setTimeout(() => this.stopRecording(), this.maxRecordMs);
  }

  stopRecording() {
    clearTimeout(this._recordTimer);
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
  }

  async deliver(blob, filename) {
    const file = typeof File !== 'undefined' ? new File([blob], filename, { type: blob.type }) : null;
    if (file && navigator.canShare?.({ files: [file] }) && navigator.share) {
      try {
        await navigator.share({ files: [file], title: 'Bayu capture' });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    this.onToast?.('Saved capture.');
  }

  destroy() {
    this.stopRecording();
    cancelAnimationFrame(this.recordRaf);
  }
}
