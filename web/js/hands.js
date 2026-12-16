import { perfConfig } from './device.js';

/**
 * MediaPipe Hand Landmarker wrapper.
 * Runs detection in a Web Worker (when available) so inference never blocks rendering/touch.
 * - GPU delegate with automatic CPU fallback (reported)
 * - Detection throttled to target FPS
 * - Processes one frame at a time; drops frames while busy (no queue build-up)
 * - Feeds a small downscaled frame to detector
 */
export class HandTracker {
  constructor() {
    this.worker = null;
    this.running = false;
    this.ready = false;
    this.busy = false;
    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
    this.lastInferenceMs = 0;
    this.delegate = 'none';
    this.delegateReason = '';
    this.perfMode = 'lite';
    this.targetIntervalMs = 100;
    this.numHands = 1;
    this.detectorWidth = 320;
    this.detectorHeight = 240;
    this.lastResult = null;
    this._initPromise = null;
    this._onResult = null;
    this._canvas = null;
    this._ctx = null;
  }

  async init({ perfMode }) {
    this.perfMode = perfMode;
    this._applyPerfConfig();
    this.running = true;

    if (typeof Worker !== 'undefined') {
      try {
        await this._initWorker();
        return this._status();
      } catch (err) {
        console.warn('Hand worker init failed, falling back to main thread:', err);
        this.delegateReason = `worker failed: ${err?.message || err}`;
        try { this.worker?.terminate(); } catch {}
        this.worker = null;
      }
    } else {
      this.delegateReason = 'Worker unavailable';
    }

    await this._initMainThread();
    return this._status();
  }

  _status() {
    return { delegate: this.delegate, inferenceFps: 1000 / this.targetIntervalMs, delegateReason: this.delegateReason, numHands: this.numHands, detectorWidth: this.detectorWidth, detectorHeight: this.detectorHeight };
  }

  _applyPerfConfig() {
    const perf = perfConfig(this.perfMode);
    this.targetIntervalMs = 1000 / perf.inferenceFps;
    // Lite: single hand, small frame. High: 2 hands.
    this.numHands = this.perfMode === 'lite' ? 1 : 2;
    this.detectorWidth = this.perfMode === 'lite' ? 320 : 480;
    this.detectorHeight = this.perfMode === 'lite' ? 240 : 360;
  }

  setPerfMode(perfMode) {
    const oldHands = this.numHands;
    this.perfMode = perfMode;
    this._applyPerfConfig();
    // if numHands changed and worker is used, reinit worker
    if (this.worker && oldHands !== this.numHands) {
      // async reinit; safe to keep old running until ready
      this._initWorker().catch(e => console.warn('worker reinit failed', e));
    }
  }

  setDetectorSize(w, h) {
    this.detectorWidth = w;
    this.detectorHeight = h;
  }

  _initWorker() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = new Promise((resolve, reject) => {
      try { this.worker?.terminate(); } catch {}
      const w = new Worker(new URL('./hand-worker.js', import.meta.url), { type: 'module' });
      this.worker = w;
      const timeout = setTimeout(() => reject(new Error('worker init timeout')), 30000);
      w.onmessage = (e) => {
        const msg = e.data || {};
        if (msg.type === 'inited') {
          clearTimeout(timeout);
          this.delegate = msg.delegate || 'unknown';
          this.delegateReason = msg.delegateReason || '';
          this.ready = true;
          this.busy = false;
          resolve();
        } else if (msg.type === 'result') {
          this.busy = false;
          if (msg.ok) {
            this.lastInferenceMs = msg.inferenceMs || 0;
            this.delegate = msg.delegate || this.delegate;
            this.delegateReason = msg.delegateReason || this.delegateReason;
            this.lastResult = { hands: msg.hands || [], inferenceMs: msg.inferenceMs || 0, ts: msg.ts };
            if (this._onResult) this._onResult(this.lastResult);
          } else {
            this.lastInferenceMs = msg.inferenceMs || this.lastInferenceMs;
          }
        } else if (msg.type === 'error') {
          this.busy = false;
          console.warn('Hand worker error:', msg.error);
          if (!this.ready) { clearTimeout(timeout); reject(new Error(msg.error || 'worker error')); }
        }
      };
      w.onerror = (err) => {
        this.busy = false;
        console.warn('Hand worker onerror:', err);
        if (!this.ready) { clearTimeout(timeout); reject(new Error(err?.message || 'worker error')); }
      };
      w.postMessage({
        type: 'init',
        visionBundleUrl: new URL('../assets/mediapipe/vision_bundle.mjs', import.meta.url).href,
        wasmRoot: new URL('../assets/mediapipe/wasm', import.meta.url).href,
        modelAssetPath: new URL('../assets/mediapipe/hand_landmarker.task', import.meta.url).href,
        numHands: this.numHands
      });
    }).finally(() => { this._initPromise = null; });
    return this._initPromise;
  }

  async _initMainThread() {
    // Fallback: run on main thread (older browsers). Still throttled/small frame.
    const vision = await import('../assets/mediapipe/vision_bundle.mjs');
    const { FilesetResolver, HandLandmarker } = vision;
    const fileset = await FilesetResolver.forVisionTasks(new URL('../assets/mediapipe/wasm', import.meta.url).href);
    const base = {
      baseOptions: { modelAssetPath: new URL('../assets/mediapipe/hand_landmarker.task', import.meta.url).href, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numHands: this.numHands,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    };
    try {
      this._landmarker = await HandLandmarker.createFromOptions(fileset, { ...base, baseOptions: { ...base.baseOptions, delegate: 'GPU' } });
      this.delegate = 'GPU'; this.delegateReason = '';
    } catch (err) {
      this.delegateReason = String(err?.message || err);
      console.warn('GPU delegate failed, falling back to CPU:', err);
      this._landmarker = await HandLandmarker.createFromOptions(fileset, { ...base, baseOptions: { ...base.baseOptions, delegate: 'CPU' } });
      this.delegate = 'CPU';
    }
    this.ready = true;
  }

  onResult(fn) { this._onResult = fn; }

  /**
   * Called every render frame. Sends a frame to worker when due. Non-blocking.
   */
  tick(video, nowMs) {
    if (!this.running || !this.ready) return { status: 'not-ready' };
    if (!video || video.readyState < 2) return { status: 'video-not-ready' };
    if (nowMs - this.lastDetectMs < this.targetIntervalMs) return { status: 'throttled' };
    const vt = video.currentTime;
    if (vt === this.lastVideoTime) return { status: 'same-frame' };
    if (this.busy) return { status: 'busy' }; // drop frame, no queue build-up

    this.lastVideoTime = vt;
    this.lastDetectMs = nowMs;

    if (this.worker) {
      this._sendToWorker(video, nowMs);
      return { status: 'sent' };
    }
    // main-thread fallback (sync)
    this._detectMainThread(video, nowMs);
    return { status: 'main-thread' };
  }

  async _sendToWorker(video, nowMs) {
    this.busy = true;
    try {
      let bitmap;
      if (typeof createImageBitmap === 'function') {
        bitmap = await createImageBitmap(video, { resizeWidth: this.detectorWidth, resizeHeight: this.detectorHeight, resizeQuality: 'low' });
      } else {
        // Fallback: draw to canvas then create bitmap/blob-less path not available; use main thread.
        if (!this._canvas) { this._canvas = document.createElement('canvas'); this._ctx = this._canvas.getContext('2d', { willReadFrequently: true }); }
        this._canvas.width = this.detectorWidth; this._canvas.height = this.detectorHeight;
        this._ctx.drawImage(video, 0, 0, this.detectorWidth, this.detectorHeight);
        bitmap = await createImageBitmap(this._canvas);
      }
      this.worker.postMessage({ type: 'detect', bitmap, ts: nowMs }, [bitmap]);
    } catch (err) {
      this.busy = false;
      console.warn('createImageBitmap/postMessage failed:', err);
    }
  }

  _detectMainThread(video, nowMs) {
    if (!this._landmarker) return;
    try {
      // draw small frame to canvas for detection
      if (!this._canvas) { this._canvas = document.createElement('canvas'); this._ctx = this._canvas.getContext('2d', { willReadFrequently: true }); }
      this._canvas.width = this.detectorWidth; this._canvas.height = this.detectorHeight;
      this._ctx.drawImage(video, 0, 0, this.detectorWidth, this.detectorHeight);
      const t0 = performance.now();
      const result = this._landmarker.detectForVideo(this._canvas, nowMs);
      this.lastInferenceMs = performance.now() - t0;
      const hands = [];
      const lms = result?.landmarks || [];
      const handed = result?.handednesses || result?.handedness || [];
      for (let i = 0; i < lms.length; i++) {
        const lm = lms[i];
        const label = handed[i]?.[0]?.categoryName || (i === 0 ? 'Right' : 'Left');
        hands.push({ label, score: handed[i]?.[0]?.score ?? 0, landmarks: lm.map(p => [p.x, p.y, p.z || 0]) });
      }
      this.lastResult = { hands, inferenceMs: this.lastInferenceMs, ts: nowMs };
      if (this._onResult) this._onResult(this.lastResult);
    } catch (err) {
      console.warn('main-thread detect error', err);
    }
  }

  getInferenceMs() { return this.lastInferenceMs; }
  getDelegate() { return this.delegate; }
  getDelegateReason() { return this.delegateReason; }
  getDetectorSize() { return { w: this.detectorWidth, h: this.detectorHeight }; }

  destroy() {
    this.running = false;
    try { this.worker?.postMessage({ type: 'close' }); } catch {}
    try { this.worker?.terminate(); } catch {}
    this.worker = null;
    try { this._landmarker?.close?.(); } catch {}
    this._landmarker = null;
  }
}
