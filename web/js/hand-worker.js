let landmarker = null;
let delegate = 'none';
let delegateReason = '';
let numHands = 1;

async function init(msg) {
  const { wasmRoot, modelAssetPath, numHands: nh } = msg;
  numHands = nh || 1;
  const vision = await import(msg.visionBundleUrl);
  const { FilesetResolver, HandLandmarker } = vision;
  const fileset = await FilesetResolver.forVisionTasks(wasmRoot);

  const makeOptions = (del) => ({
    baseOptions: { modelAssetPath, delegate: del },
    runningMode: 'VIDEO',
    numHands,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5
  });

  try {
    landmarker = await HandLandmarker.createFromOptions(fileset, makeOptions('GPU'));
    delegate = 'GPU';
    delegateReason = '';
  } catch (err) {
    delegate = 'CPU';
    delegateReason = String(err?.message || err || 'GPU unavailable');
    try {
      landmarker = await HandLandmarker.createFromOptions(fileset, makeOptions('CPU'));
    } catch (err2) {
      throw new Error(`CPU fallback failed: ${err2?.message || err2}`);
    }
  }

  return { ok: true, delegate, delegateReason, numHands };
}

function detect(msg) {
  if (!landmarker) return { ok: false, error: 'not-ready' };
  const { bitmap, ts } = msg;
  const t0 = performance.now();
  let result;
  try {
    result = landmarker.detectForVideo(bitmap, ts);
  } finally {
    try { bitmap.close?.(); } catch {}
  }
  const inferenceMs = performance.now() - t0;
  const hands = [];
  const lms = result?.landmarks || [];
  const handed = result?.handednesses || result?.handedness || [];
  for (let i = 0; i < lms.length; i++) {
    const lm = lms[i];
    const label = handed[i]?.[0]?.categoryName || (i === 0 ? 'Right' : 'Left');
    const score = handed[i]?.[0]?.score ?? 0;
    hands.push({ label, score, landmarks: lm.map(p => [p.x, p.y, p.z || 0]) });
  }
  return { ok: true, hands, inferenceMs, ts, delegate, delegateReason, numHands };
}

async function reconfigure(msg) {
  // Recreate landmarker with new numHands if needed.
  numHands = msg.numHands || numHands;
  if (!landmarker) return { ok: true, numHands };
  // MediaPipe hand landmarker numHands is fixed at creation; easiest to recreate.
  // For simplicity signal main thread to reinit; but we can do it here.
  return { ok: true, numHands, needsReinit: true };
}

self.onmessage = async (e) => {
  const msg = e.data || {};
  try {
    if (msg.type === 'init') {
      const res = await init(msg);
      self.postMessage({ type: 'inited', ...res });
      return;
    }
    if (msg.type === 'detect') {
      const res = detect(msg);
      self.postMessage({ type: 'result', ...res });
      return;
    }
    if (msg.type === 'reconfigure') {
      const res = await reconfigure(msg);
      self.postMessage({ type: 'reconfigured', ...res });
      return;
    }
    if (msg.type === 'close') {
      try { landmarker?.close?.(); } catch {}
      landmarker = null;
      self.postMessage({ type: 'closed' });
    }
  } catch (err) {
    self.postMessage({ type: 'error', error: String(err?.message || err), stack: String(err?.stack || '') });
  }
};
