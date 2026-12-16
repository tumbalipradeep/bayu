import { perfConfig } from './device.js';

/**
 * MediaPipe Hand Landmarker wrapper (main thread).
 * - GPU delegate with automatic CPU fallback (reported)
 * - Detection throttled to the target FPS; camera/render stays full-rate
 * - Skips duplicate video frames
 */
export class HandTracker {
  constructor() {
    this.running = false;
    this.ready = false;
    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
    this.lastInferenceMs = 0;
    this.delegate = 'none';
    this.delegateReason = '';
    this.perfMode = 'lite';
    this.targetIntervalMs = 100;
    this.numHands = 2;
    this.detectorWidth = 320;
    this.detectorHeight = 240;
    this.lastResult = null;
    this._onResult = null;
    this._landmarker = null;
  }

  async init({ perfMode }) {
    this.perfMode = perfMode;
    this._applyPerfConfig();
    this.running = true;
    await this._initMainThread();
    return this._status();
  }

  _status() {
    return {
      delegate: this.delegate,
      inferenceFps: 1000 / this.targetIntervalMs,
      delegateReason: this.delegateReason,
      numHands: this.numHands,
      detectorWidth: this.detectorWidth,
      detectorHeight: this.detectorHeight
    };
  }

  _applyPerfConfig() {
    const perf = perfConfig(this.perfMode);
    this.targetIntervalMs = 1000 / perf.inferenceFps;
    // Always track both hands. Lite keeps the smaller input frame for speed.
    this.numHands = 2;
    this.detectorWidth = this.perfMode === 'lite' ? 320 : 480;
    this.detectorHeight = this.perfMode === 'lite' ? 240 : 360;
  }

  setPerfMode(perfMode) {
    const oldHands = this.numHands;
    this.perfMode = perfMode;
    this._applyPerfConfig();
    if (this.ready && oldHands !== this.numHands) this._reinit();
  }

  async _reinit() {
    try {
      this._landmarker?.close?.();
      this._landmarker = null;
      await this._initMainThread();
    } catch (err) {
      console.warn('Hand landmarker reinit failed:', err);
    }
  }

  async _initMainThread() {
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
      this.delegate = 'GPU';
      this.delegateReason = '';
    } catch (err) {
      this.delegateReason = String(err?.message || err);
      console.warn('GPU delegate failed, falling back to CPU:', err);
      this._landmarker = await HandLandmarker.createFromOptions(fileset, { ...base, baseOptions: { ...base.baseOptions, delegate: 'CPU' } });
      this.delegate = 'CPU';
    }
    this.ready = true;
  }

  onResult(fn) { this._onResult = fn; }

  tick(video, nowMs) {
    if (!this.running || !this.ready) return { status: 'not-ready' };
    if (!video || video.readyState < 2) return { status: 'video-not-ready' };
    if (nowMs - this.lastDetectMs < this.targetIntervalMs) return { status: 'throttled' };
    const vt = video.currentTime;
    if (vt === this.lastVideoTime) return { status: 'same-frame' };
    this.lastVideoTime = vt;
    this.lastDetectMs = nowMs;
    this._detectMainThread(video, nowMs);
    return { status: 'main-thread' };
  }

  _detectMainThread(video, nowMs) {
    if (!this._landmarker) return;
    try {
      const t0 = performance.now();
      const result = this._landmarker.detectForVideo(video, nowMs);
      this.lastInferenceMs = performance.now() - t0;
      const hands = [];
      const lms = result?.landmarks || [];
      const handed = result?.handednesses || result?.handedness || [];
      for (let i = 0; i < lms.length; i++) {
        const lm = lms[i];
        const label = handed[i]?.[0]?.categoryName || (i === 0 ? 'Right' : 'Left');
        hands.push({ label, score: handed[i]?.[0]?.score ?? 0, landmarks: lm.map((p) => [p.x, p.y, p.z || 0]) });
      }
      this.lastResult = { hands, inferenceMs: this.lastInferenceMs, ts: nowMs };
      if (this._onResult) this._onResult(this.lastResult);
    } catch (err) {
      console.warn('Hand detection error:', err);
    }
  }

  getInferenceMs() { return this.lastInferenceMs; }
  getDelegate() { return this.delegate; }
  getDelegateReason() { return this.delegateReason; }
  getDetectorSize() { return { w: this.detectorWidth, h: this.detectorHeight }; }

  destroy() {
    this.running = false;
    try { this._landmarker?.close?.(); } catch {}
    this._landmarker = null;
  }
}
