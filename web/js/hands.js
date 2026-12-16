import { perfConfig } from './device.js';

/**
 * MediaPipe Hand Landmarker wrapper.
 * - GPU delegate with automatic CPU fallback
 * - Detection throttled to target FPS; camera rendering stays full-rate
 */
export class HandTracker {
  constructor() {
    this.landmarker = null;
    this.running = false;
    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
    this.lastInferenceMs = 0;
    this.delegate = 'none';
    this.modelAssetPath = './assets/mediapipe/hand_landmarker.task';
    this.wasmRoot = './assets/mediapipe/wasm';
  }

  async init({ perfMode }) {
    const perf = perfConfig(perfMode);
    const vision = await import('../assets/mediapipe/vision_bundle.mjs');
    const { FilesetResolver, HandLandmarker } = vision;
    const fileset = await FilesetResolver.forVisionTasks(this.wasmRoot);

    const base = {
      baseOptions: {
        modelAssetPath: this.modelAssetPath,
        delegate: 'GPU'
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    };

    try {
      this.landmarker = await HandLandmarker.createFromOptions(fileset, { ...base, baseOptions: { ...base.baseOptions, delegate: 'GPU' } });
      this.delegate = 'GPU';
    } catch (err) {
      console.warn('GPU delegate failed, falling back to CPU:', err);
      this.landmarker = await HandLandmarker.createFromOptions(fileset, { ...base, baseOptions: { ...base.baseOptions, delegate: 'CPU' } });
      this.delegate = 'CPU';
    }

    this.perfMode = perfMode;
    this.targetIntervalMs = 1000 / perf.inferenceFps;
    this.running = true;
    return { delegate: this.delegate, inferenceFps: perf.inferenceFps };
  }

  setPerfMode(perfMode) {
    this.perfMode = perfMode;
    this.targetIntervalMs = 1000 / perfConfig(perfMode).inferenceFps;
  }

  /**
   * Run detection if enough time has elapsed. Returns result or null (skipped).
   */
  detect(video, nowMs) {
    if (!this.landmarker || !this.running) return { skipped: true, reason: 'not-ready' };
    if (!video || video.readyState < 2) return { skipped: true, reason: 'video-not-ready' };
    if (nowMs - this.lastDetectMs < this.targetIntervalMs) return { skipped: true, reason: 'throttled' };

    const vt = video.currentTime;
    if (vt === this.lastVideoTime) return { skipped: true, reason: 'same-frame' };

    this.lastVideoTime = vt;
    this.lastDetectMs = nowMs;
    const t0 = performance.now();
    let result;
    try {
      result = this.landmarker.detectForVideo(video, nowMs);
    } catch (err) {
      console.warn('detectForVideo error', err);
      return { skipped: true, reason: 'error' };
    }
    this.lastInferenceMs = performance.now() - t0;

    const hands = [];
    const lms = result?.landmarks || [];
    const handed = result?.handednesses || result?.handedness || [];
    for (let i = 0; i < lms.length; i++) {
      const lm = lms[i];
      const label = handed[i]?.[0]?.categoryName || (i === 0 ? 'Right' : 'Left');
      const score = handed[i]?.[0]?.score ?? 0;
      hands.push({
        label,
        score,
        landmarks: lm.map(p => [p.x, p.y, p.z || 0])
      });
    }
    return { skipped: false, hands, inferenceMs: this.lastInferenceMs, ts: nowMs };
  }

  getInferenceMs() { return this.lastInferenceMs; }
  getDelegate() { return this.delegate; }

  destroy() {
    this.running = false;
    try { this.landmarker?.close?.(); } catch {}
    this.landmarker = null;
  }
}
