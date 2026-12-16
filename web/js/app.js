import { settings } from './storage.js';
import { detectDeviceKind, resolvePerfMode, defaultFacing, describeDevice, perfConfig, hasMotionSensors } from './device.js';
import { CameraManager } from './camera.js';
import { SceneView } from './scene.js';
import { createUI } from './ui.js';
import { registerServiceWorker } from './pwa.js';
import { clamp } from './utils.js';
import { HandTracker } from './hands.js';
import { initGestureEngine, processFrame, resetGestureEngine } from './gestures.js';
import { OverlayRenderer } from './overlay.js';
import { AppDisc } from './disc.js';
import { PanelManager } from './panels.js';
import { WallpaperManager } from './wallpapers.js';
import { CaptureManager } from './capture.js';

const app = document.getElementById('app');
const video = document.getElementById('camera');
const canvas = document.getElementById('world');

const overlayCanvas = document.getElementById('overlay');
const camera = new CameraManager(video);
const tracker = new HandTracker();
const overlay = new OverlayRenderer(overlayCanvas);
let scene = null;
let ui = null;
let disc = null;
let panels = null;
let wallpapers = null;
let captures = null;

const APP_VERSION = '0.10.0-stage-f';

const runtime = {
  deviceKind: 'laptop',
  perfMode: 'high',
  cameraFacing: 'user',
  cameraInfo: null,
  started: false,
  lastFrame: performance.now(),
  fps: 0,
  fpsAccum: 0,
  fpsCount: 0,
  fpsLast: performance.now(),
  motionPermission: 'unknown',
  trackingReady: false,
  trackingError: '',
  gestureEngine: 'none',
  delegate: 'none',
  delegateReason: '',
  inferenceMs: 0,
  lastGesture: null,
  lastPrimary: null,
  lastHands: [],
  lastCursor: null,
  lastGestures: [],
  standModeActive: false,
  // detection interpolation
  prevHands: [],
  prevCursor: null,
  prevDetTs: 0,
  lastDetTs: 0,
  detIntervalMs: 100,
  // open-palm hold tracking
  openPalmSince: 0,
  openPalmLastMs: 0,
  openPalmHeldMs: 0,
  lastDiscOpenMs: 0,
  lastPointer: null,
  handState: null,
  everSawHand: false,
  tutorialShown: false,
  // adaptive perf
  slowInferenceCount: 0,
  fastInferenceCount: 0,
  adapted: false,
  adaptLevel: 0
};

function applyDeviceMode() {
  runtime.deviceKind = detectDeviceKind();
  runtime.perfMode = resolvePerfMode(runtime.deviceKind);
  runtime.cameraFacing = settings.get('cameraFacing') || defaultFacing(runtime.deviceKind);

  app.dataset.device = runtime.deviceKind;
  app.dataset.mode = runtime.perfMode;

  const perf = perfConfig(runtime.perfMode);
  ui.setDeviceTag(describeDevice(runtime.deviceKind, runtime.perfMode));
  ui.setLookHintVisible(runtime.deviceKind === 'laptop');

  if (!scene) {
    scene = new SceneView(canvas, { deviceKind: runtime.deviceKind, perfMode: runtime.perfMode });
  } else {
    scene.setMode({ deviceKind: runtime.deviceKind, perfMode: runtime.perfMode });
  }
  scene.setBackground(settings.get('background'));
  applyStandMode(runtime.cameraInfo?.facingMode || runtime.cameraFacing);

  ui.setGestureStatus(stageAStatusText(), false);

  return perf;
}

function computeStandModeActive(facingMode) {
  const pref = settings.get('standMode') || 'auto';
  if (pref === 'on') return true;
  if (pref === 'off') return false;
  // auto: stand mode when using front camera on phone (propped/desk usage)
  return runtime.deviceKind === 'phone' && facingMode === 'user';
}

function applyStandMode(facingMode) {
  runtime.standModeActive = computeStandModeActive(facingMode);
  scene?.setMotionSuspended(runtime.standModeActive);
}

function stageAStatusText() {
  return 'Hand tracking ready. Show your hand to the camera.';
}

async function refreshCameraList() {
  const cams = await camera.listCameras();
  ui.setCameraOptions(cams, settings.get('cameraFacing'));
}

async function ensureTracking() {
  if (runtime.trackingReady || runtime._trackingInit) return runtime._trackingInit;
  runtime._trackingInit = (async () => {
    try {
      ui.setGestureStatus('Loading hand tracking…', false);
      const eng = await initGestureEngine();
      runtime.gestureEngine = eng.engine;
      tracker.onResult(onTrackingResult);
      const info = await tracker.init({ perfMode: runtime.perfMode });
      runtime.delegate = info.delegate;
      runtime.delegateReason = info.delegateReason || '';
      runtime.detIntervalMs = 1000 / (info.inferenceFps || 10);
      runtime.trackingReady = true;
      runtime.trackingError = '';
      overlay.setPerfMode(runtime.perfMode);
      const reason = runtime.delegateReason ? ` (${runtime.delegateReason})` : '';
      ui.setGestureStatus('Hand tracking ready. Show your hand.', true);
      showToast(`Hand tracking: ${info.delegate}${reason} · ${eng.engine}`);
      if (runtime.delegate === 'CPU' && runtime.delegateReason) {
        console.warn('MediaPipe GPU delegate failed, using CPU:', runtime.delegateReason);
      }
    } catch (err) {
      console.error('Hand tracking init failed', err);
      runtime.trackingReady = false;
      runtime.trackingError = String(err?.message || err);
      ui.setGestureStatus('Hand tracking unavailable (camera still works).', false);
      showToast('Hand tracking failed to load. Touch/mouse still work.');
      window.__bayuShowError?.('Hand tracking failed to initialize', `${err?.stack || err}\n\nCheck Settings > Self-test and the network tab (MediaPipe assets under web/assets/mediapipe/).`);
    }
  })();
  return runtime._trackingInit;
}

async function startCamera(fromUserGesture = false, { facingOverride } = {}) {
  ui.setStartBusy(true, 'Starting…');
  ui.setStatus('Requesting camera…', 'warn');
  ui.setHintDetail('Requesting camera permission…');

  try {
    // On phone iOS, motion permission must be requested in a user gesture.
    if (fromUserGesture && runtime.deviceKind === 'phone' && scene) {
      const granted = await scene.requestMotionPermission();
      runtime.motionPermission = granted ? 'granted' : 'denied';
    }

    const perf = perfConfig(runtime.perfMode);
    const facingPref = facingOverride || (ui.getCameraSelection ? ui.getCameraSelection() : runtime.cameraFacing) || settings.get('cameraFacing') || runtime.cameraFacing;
    let info;
    try {
      info = await camera.start({
        deviceKind: runtime.deviceKind,
        perfMode: runtime.perfMode,
        facingPref
      });
    } catch (err) {
      // If front camera fails, show clear message and fall back to back camera.
      const triedFront = facingPref === 'user';
      if (triedFront) {
        console.warn('Front camera failed, falling back to back camera:', err);
        showToast('Front camera unavailable. Switching to back camera.');
        ui.setHintDetail('Front camera failed. Trying back camera…');
        settings.set('cameraFacing', 'environment');
        runtime.cameraFacing = 'environment';
        ui.syncSettings(settings.all());
        info = await camera.start({
          deviceKind: runtime.deviceKind,
          perfMode: runtime.perfMode,
          facingPref: 'environment'
        });
      } else {
        throw err;
      }
    }

    runtime.cameraInfo = info;
    runtime.started = true;
    runtime.cameraFacing = info.facingMode || facingPref;

    // Remember actual choice (front/back) for next session.
    if (info.facingMode === 'user' || info.facingMode === 'environment') {
      settings.set('cameraFacing', info.facingMode);
    } else if (facingPref === 'user' || facingPref === 'environment') {
      settings.set('cameraFacing', facingPref);
    }

    app.dataset.mirror = info.mirrored ? 'true' : 'false';
    applyStandMode(info.facingMode);
    ui.setHintVisible(false);
    ui.setStatus('Camera live', 'ok');
    ui.setStartBusy(false, 'Start camera');

    await refreshCameraList();
    // Keep selection in sync
    ui.syncSettings(settings.all());

    updateDebug(0);
    const standNote = runtime.standModeActive ? ' · stand mode' : '';
    showToast(`Camera: ${info.facingMode}${info.mirrored ? ' (mirrored)' : ''} · ${perf.label}${standNote}`);
    if (info.facingMode === 'user' && runtime.deviceKind === 'phone' && settings.get('standMode') === 'auto') {
      showToast('Front camera: stand mode on (panels fixed). Change in Settings.');
    }

    panels?.setDevice(runtime.deviceKind, perfConfig(runtime.perfMode).maxPanels);
    wallpapers?.setDevice(runtime.deviceKind, runtime.perfMode);
    populateWallpaperSelect();
    panels?.restore();
    if (!settings.get('hasOnboarded') && !runtime.tutorialShown) {
      runtime.tutorialShown = true;
      panels?.open('tutorial');
    }

    // Start hand tracking after camera is live (non-blocking for render loop).
    ensureTracking();
  } catch (err) {
    console.error(err);
    runtime.started = false;
    app.dataset.mirror = 'false';
    ui.setStatus('Camera unavailable', 'err');
    ui.setHintVisible(true);
    ui.setHintDetail(friendlyCameraError(err));
    ui.setStartBusy(false, 'Try again');
  }
}

function friendlyCameraError(err) {
  const msg = String(err?.message || err || '');
  const name = err?.name || '';
  if (name === 'NotAllowedError' || /denied|permission/i.test(msg)) {
    return 'Camera permission was denied. Allow camera access in browser/site settings, then try again.';
  }
  if (name === 'NotFoundError' || /not found|no camera/i.test(msg)) {
    return 'No camera was found. Connect a webcam or pick a different camera in Settings.';
  }
  if (name === 'NotReadableError' || /in use|busy/i.test(msg)) {
    return 'Camera is in use by another app. Close other camera apps and try again.';
  }
  if (/secure|https/i.test(msg)) {
    return msg;
  }
  return `Could not start camera. ${msg || 'Check permissions and try again.'}`;
}

function showToast(text) {
  let t = document.querySelector('.toast');
  if (!t) {
    t = document.createElement('div');
    t.className = 'toast';
    Object.assign(t.style, {
      position: 'fixed',
      left: '50%',
      top: '84px',
      transform: 'translateX(-50%)',
      padding: '10px 14px',
      background: 'rgba(10,14,20,0.88)',
      border: '1px solid rgba(94,224,255,0.28)',
      color: '#eaf7fb',
      borderRadius: '12px',
      font: '13px system-ui, -apple-system, sans-serif',
      zIndex: '50',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity .2s ease',
      maxWidth: 'min(86vw, 560px)',
      textAlign: 'center',
      backdropFilter: 'blur(10px)'
    });
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.style.opacity = '1';
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => { t.style.opacity = '0'; }, 2200);
}

async function flipCamera() {
  const current = runtime.cameraInfo?.facingMode || settings.get('cameraFacing') || defaultFacing(runtime.deviceKind);
  const next = current === 'user' ? 'environment' : 'user';
  settings.set('cameraFacing', next);
  runtime.cameraFacing = next;
  ui.syncSettings(settings.all());
  if (runtime.started) await startCamera(false, { facingOverride: next });
  else showToast(`Camera set to ${next === 'user' ? 'front' : 'back'}. Press Start camera.`);
}

function onSettingsChange(key, value) {
  if (key === '__flipCamera__') { flipCamera(); return; }
  if (key === '__wallpaper__') { wallpapers?.setSelection(value); return; }
  if (key === '__wallpaperManage__') { onToggleMenu(false); panels?.open('themes'); return; }
  settings.set(key, value);

  if (key === 'deviceMode' || key === 'perfMode') {
    applyDeviceMode();
    ui.syncSettings(settings.all());
    tracker.setPerfMode?.(runtime.perfMode);
    overlay?.setPerfMode?.(runtime.perfMode);
    panels?.setDevice(runtime.deviceKind, perfConfig(runtime.perfMode).maxPanels);
    if (runtime.started) {
      showToast('Applying mode change…');
      startCamera(false);
    } else {
      ui.setStatus('Ready to start', 'warn');
    }
    return;
  }

  if (key === 'background') {
    scene?.setBackground(value);
  }

  if (key === 'standMode') {
    applyStandMode(runtime.cameraInfo?.facingMode || settings.get('cameraFacing'));
    showToast(runtime.standModeActive ? 'Stand mode: on (panels fixed).' : 'Stand mode: off (motion look-around).');
  }

  if (key === 'debug') {
    ui.setDebugVisible(value);
  }

  if (key === 'showSkeleton') {
    // Stage (b) will use this. For now just reflect state.
    showToast(value ? 'Hand skeleton will show when tracking is active.' : 'Hand skeleton hidden.');
  }

  if (key === 'leftHandMode') {
    showToast(value ? 'Left-hand mode enabled.' : 'Left-hand mode disabled.');
  }

  if (key === 'sound') {
    // Stage (d) will use this.
  }
}

async function onApplyCamera() {
  const value = ui.getCameraSelection();
  settings.set('cameraFacing', value);
  runtime.cameraFacing = value;
  if (runtime.started) {
    await startCamera(false, { facingOverride: value });
  } else {
    showToast('Camera selection saved. Press Start camera.');
  }
}

function onSaveCity() {
  const city = ui.getCityValue();
  settings.set('weatherCity', city);
  showToast(city ? `Weather city saved: ${city}` : 'Weather city cleared.');
}

function onResetLayout() {
  settings.resetLayout(runtime.deviceKind);
  scene?.recenter();
  showToast(`Layout reset for ${runtime.deviceKind}.`);
}

function onToggleMenu(force) {
  const open = typeof force === 'boolean' ? force : !ui.isMenuOpen();
  if (open) ui.setAboutOpen(false);
  ui.setMenuOpen(open);
}

function onAbout() {
  ui.setMenuOpen(false);
  ui.setAboutOpen(true);
}
function onAboutClose() {
  ui.setAboutOpen(false);
}

function updateDebug(frameMs) {
  const info = runtime.cameraInfo;
  const v = scene?.getDebugInfo();
  const g = runtime.lastGesture;
  const hands = (runtime.lastHands || []).map(h => `${h.label}${h.pinch?' pinch':''}${h.openPalm?' palm':''}${h.fist?' fist':''}`).join(', ') || 'none';
  const det = tracker.getDetectorSize ? tracker.getDetectorSize() : {w:0,h:0};
  const delegateReason = (runtime.delegateReason || '').slice(0, 80);
  const detFps = tracker.targetIntervalMs ? (1000 / tracker.targetIntervalMs).toFixed(0) : '?';
  const lines = [
    `v: ${APP_VERSION}  fps: ${runtime.fps.toFixed(0)}  frame: ${frameMs.toFixed(1)} ms`,
    `device: ${runtime.deviceKind}  perf: ${runtime.perfMode}${runtime.adapted ? ` (adapted L${runtime.adaptLevel})` : ''}`,
    `camera: ${info ? `${info.facingMode}${info.mirrored ? ' mirrored' : ''} ${info.width}x${info.height}` : 'not started'}`,
    `motion: ${runtime.motionPermission} / ${v?.motion ? 'active' : 'idle'}  stand: ${runtime.standModeActive ? 'on' : 'off'}`,
    `track: ${runtime.trackingReady ? 'ready' : (runtime.trackingError ? 'error' : 'loading')}  engine: ${runtime.gestureEngine}`,
    `delegate: ${runtime.delegate}${delegateReason ? ` (${delegateReason})` : ''}`,
    `inference: ${runtime.inferenceMs.toFixed(1)} ms  det: ${det.w}x${det.h}@${detFps}fps  hands: ${runtime.lastHands.length}`,
    `gesture: ${g?.primary || 'none'}  all: ${(g?.gestures||[]).join(',') || '-'}`
  ];
  ui.setDebugLines(lines);
}

function onVisibilityChange() {
  // Pause camera when hidden to save battery (mobile-friendly). Resume on return.
  if (document.hidden) {
    // keep stream alive for fast resume; just avoid extra work is handled by rAF throttling naturally
  }
}

function gesturesHas(name) {
  return !!(runtime.lastGesture?.gestures || []).includes(name);
}

function pickPrimaryHand(hands) {
  if (!hands || !hands.length) return null;
  const preferLeft = !!settings.get('leftHandMode');
  const wanted = preferLeft ? 'Left' : 'Right';
  return hands.find(h => h.label === wanted) || hands[0];
}

function mapHandsForDisplay(rawHands, mirrored) {
  return (rawHands || []).map((h, i) => {
    let label = (h.label || '').toLowerCase().includes('left') ? 'Left' : (h.label || '').toLowerCase().includes('right') ? 'Right' : (i === 0 ? 'Right' : 'Left');
    if (mirrored) label = label === 'Left' ? 'Right' : 'Left';
    const landmarks = (h.landmarks || []).map(p => [mirrored ? (1 - p[0]) : p[0], p[1], p[2] || 0]);
    return { ...h, label, landmarks };
  });
}

function resolveDiscControl() {
  const pref = settings.get('discControl') || 'auto';
  if (pref === 'rotary' || pref === 'point') return pref;
  return runtime.deviceKind === 'phone' ? 'rotary' : 'point';
}

function sensitivityConfig() {
  const lvl = settings.get('gestureSensitivity') || 'normal';
  if (lvl === 'high') return { level: 'high', holdMs: 300, cooldownMs: 500, minFingers: 2 };
  if (lvl === 'low') return { level: 'low', holdMs: 750, cooldownMs: 1200, minFingers: 4 };
  return { level: 'normal', holdMs: 500, cooldownMs: 800, minFingers: 3 };
}

function ptDist(a, b) {
  return Math.hypot((a[0] || 0) - (b[0] || 0), (a[1] || 0) - (b[1] || 0));
}

function countExtendedFingers(lm) {
  if (!lm || lm.length < 21) return 0;
  const wrist = lm[0];
  let n = 0;
  for (const [tip, pip] of [[8, 6], [12, 10], [16, 14], [20, 18]]) {
    if (ptDist(lm[tip], wrist) > ptDist(lm[pip], wrist) * 1.08) n++;
  }
  return n;
}

function steadyPointer(hand) {
  const lm = hand?.landmarks;
  if (!lm || lm.length < 9) return null;
  return { x: (lm[8][0] + lm[5][0]) / 2, y: (lm[8][1] + lm[5][1]) / 2 };
}

function onTrackingResult(res) {
  const now = performance.now();
  runtime.inferenceMs = res.inferenceMs || 0;
  runtime.delegate = tracker.getDelegate();
  runtime.delegateReason = tracker.getDelegateReason();
  const mirrored = !!runtime.cameraInfo?.mirrored;
  const frame = {
    t_ms: now,
    width: camera.getVideo()?.videoWidth || 0,
    height: camera.getVideo()?.videoHeight || 0,
    mirrored,
    hands: res.hands || []
  };
  const out = processFrame(frame);
  runtime.lastGesture = out;
  const displayHands = mapHandsForDisplay(res.hands || [], mirrored);
  const byLabel = new Map((out.hands || []).map(h => [h.label, h]));
  const merged = displayHands.map(h => ({ ...h, ...(byLabel.get(h.label) || {}) }));
  for (const h of (out.hands || [])) {
    if (!merged.find(x => x.label === h.label)) merged.push(h);
  }

  // save previous for interpolation
  runtime.prevHands = runtime.lastHands || [];
  runtime.prevCursor = runtime.lastCursor;
  runtime.prevDetTs = runtime.lastDetTs || now;
  runtime.lastDetTs = now;

  runtime.lastHands = merged;
  if (merged.length) runtime.everSawHand = true;
  runtime.lastGestures = out.gestures || [];
  runtime.gestureEngine = out.engine || runtime.gestureEngine;
  const primary = pickPrimaryHand(runtime.lastHands);
  runtime.lastPrimary = primary?.label || null;
  runtime.lastCursor = primary?.cursor || out.cursor || null;

  const g = out.primary || 'none';
  if (runtime.lastHands.length) {
    ui.setGestureStatus(`Hand: ${runtime.lastHands.map(h=>h.label).join('+')} · ${g}`, true);
  } else {
    ui.setGestureStatus('No hand detected. Show your hand to the camera.', false);
  }

  // Open-palm hold (JS thresholds, sensitivity-configurable) opens the disc.
  const sens = sensitivityConfig();
  const hands = runtime.lastHands || [];
  let palmHand = null;
  for (const h of hands) {
    if (h.pinch || h.fist) continue;
    const fingers = countExtendedFingers(h.landmarks);
    if (h.openPalm || fingers >= sens.minFingers) { palmHand = h; break; }
  }
  if (palmHand) {
    if (!runtime.openPalmSince) runtime.openPalmSince = now;
    runtime.openPalmLastMs = now;
  } else if (runtime.openPalmSince && now - runtime.openPalmLastMs > 200) {
    runtime.openPalmSince = 0;
  }
  runtime.openPalmHeldMs = palmHand && runtime.openPalmSince ? now - runtime.openPalmSince : 0;

  if (!disc.open && runtime.openPalmHeldMs >= sens.holdMs && now - runtime.lastDiscOpenMs > sens.cooldownMs) {
    const control = resolveDiscControl();
    const palm = palmHand?.palmCenter;
    const at = control === 'rotary'
      ? { x: 0.5, y: 0.5 }
      : {
          x: palm ? clamp(palm[0], 0.18, 0.82) : 0.5,
          y: palm ? clamp(palm[1], 0.22, 0.7) : 0.5
        };
    disc.show(at, palmHand?.label || null);
    runtime.lastDiscOpenMs = now;
  }

  // Practice / tuning state for the Disc practice panel.
  const steady = steadyPointer(palmHand || hands[0]);
  const palmSize = palmHand?.palmSize || (palmHand?.landmarks ? ptDist(palmHand.landmarks[0], palmHand.landmarks[9]) : 0);
  const handState = {
    handCount: hands.length,
    gesture: g,
    openPalm: !!palmHand,
    holdMs: runtime.openPalmHeldMs,
    pinch: gesturesHas('pinch_start') || !!palmHand?.pinch,
    pointer: steady,
    angleDeg: steady ? Math.atan2(steady.y - 0.5, steady.x - 0.5) * 180 / Math.PI : null,
    distNorm: steady ? Math.hypot(steady.x - 0.5, steady.y - 0.5) : null,
    palmSize,
    tooFar: !!palmHand && palmSize > 0 && palmSize < 0.07,
    tooClose: !!palmHand && palmSize > 0.32,
    trackingReady: runtime.trackingReady,
    sensitivity: sens.level,
    holdThresholdMs: sens.holdMs,
    control: resolveDiscControl()
  };
  runtime.handState = handState;
  panels?.updateHandState(handState);

  adaptivePerfCheck(runtime.inferenceMs);
}

function runTracking(now) {
  if (!runtime.started || !runtime.trackingReady) return;
  tracker.tick(camera.getVideo(), now);
}

function lerp(a,b,t){ return a + (b-a)*t; }
function lerpPt(a,b,t){ return [lerp(a[0],b[0],t), lerp(a[1],b[1],t), lerp((a[2]||0),(b[2]||0),t)]; }

function interpolateHands(now) {
  const hands = runtime.lastHands || [];
  const prev = runtime.prevHands || [];
  if (!hands.length) return { hands: [], cursor: null };
  const dt = runtime.lastDetTs - runtime.prevDetTs;
  if (!dt || dt <= 0 || !prev.length) return { hands, cursor: runtime.lastCursor };
  // extrapolate slightly toward next expected frame for lower perceived latency
  const t = Math.max(0, Math.min(1.3, (now - runtime.lastDetTs) / dt));
  const byLabel = new Map(prev.map(h => [h.label, h]));
  const interp = hands.map(h => {
    const p = byLabel.get(h.label);
    if (!p || !p.landmarks || !h.landmarks || p.landmarks.length !== h.landmarks.length) return h;
    return {
      ...h,
      landmarks: h.landmarks.map((lm, i) => lerpPt(p.landmarks[i], lm, t))
    };
  });
  let cursor = runtime.lastCursor;
  if (runtime.prevCursor && runtime.lastCursor) cursor = lerpPt(runtime.prevCursor, runtime.lastCursor, t);
  return { hands: interp, cursor };
}

function adaptivePerfCheck(inferenceMs) {
  if (runtime.perfMode !== 'lite') return;
  if (inferenceMs > 70) { runtime.slowInferenceCount++; runtime.fastInferenceCount = 0; }
  else if (inferenceMs < 45) { runtime.fastInferenceCount++; runtime.slowInferenceCount = Math.max(0, runtime.slowInferenceCount-1); }
  // sustained slow: ~3 seconds worth
  if (runtime.slowInferenceCount >= 20 && runtime.adaptLevel < 2) {
    runtime.adaptLevel++;
    runtime.slowInferenceCount = 0;
    if (runtime.adaptLevel === 1) {
      tracker.targetIntervalMs = Math.max(tracker.targetIntervalMs, 125); // ~8fps
      runtime.adapted = true;
      showToast('Performance adapted: lower detection rate.');
    } else if (runtime.adaptLevel === 2) {
      tracker.targetIntervalMs = Math.max(tracker.targetIntervalMs, 165); // ~6fps
      runtime.adapted = true;
      showToast('Performance adapted: reduced detection rate.');
    }
  }
}

function renderOverlay(now) {
  const interp = interpolateHands(now || performance.now());
  overlay.render({
    hands: interp.hands,
    primaryHandLabel: runtime.lastPrimary,
    cursor: interp.cursor,
    showSkeleton: !!settings.get('showSkeleton'),
    gesture: runtime.lastGesture?.primary || null
  });

  const g = runtime.lastGesture;
  const gestures = g?.gestures || [];
  const primaryHand = (runtime.lastHands || [])[0];
  const cursorNorm = interp.cursor ? { x: interp.cursor[0], y: interp.cursor[1] } : null;

  if (panels) {
    panels.update({
      yaw: scene?.yaw ?? 0,
      pitch: scene?.pitch ?? 0,
      zoom: scene?.zoom ?? 1,
      w: window.innerWidth,
      h: window.innerHeight
    });
    if (!disc?.open) {
      panels.handFrame({ cursor: cursorNorm, pinchStart: gestures.includes('pinch_start'), pinch: !!primaryHand?.pinch });
    }
  }

  if (disc) {
    const hands = interp.hands || [];
    let tipHand = null;
    if (disc.open) {
      // Two-hand: the hand that is not holding the disc drives the pointer.
      const others = hands.filter(h => h.label !== disc.holderLabel);
      tipHand = others.find(h => h.pointing) || others[0] || null;
    }
    if (!tipHand) tipHand = hands.find(h => h.pointing) || hands[0] || null;
    const lm = tipHand?.landmarks?.[8];
    const indexTip = lm ? { x: lm[0], y: lm[1] } : null;

    disc.update({
      indexTip,
      pinch: !!primaryHand?.pinch,
      pinchStart: gestures.includes('pinch_start'),
      fistGesture: gestures.includes('fist_gesture'),
      openPalm: runtime.openPalmHeldMs > 0,
      openPalmHeldMs: runtime.openPalmHeldMs,
      handsPresent: hands.length > 0,
      trackingActive: runtime.trackingReady,
      swipe: gestures.includes('swipe_left') ? 'left' : gestures.includes('swipe_right') ? 'right' : null,
      debug: !!settings.get('discDebug'),
      effects: settings.get('effects'),
      perfMode: runtime.perfMode,
      control: resolveDiscControl(),
      sensitivity: settings.get('gestureSensitivity') || 'normal',
      deviceKind: runtime.deviceKind
    });
  }
}

function frame(now) {
  const dt = clamp(now - runtime.lastFrame, 1, 50);
  runtime.lastFrame = now;

  // FPS / frame timing
  runtime.frameMs = dt;
  runtime.fpsAccum += dt;
  runtime.fpsCount += 1;
  if (now - runtime.fpsLast >= 500) {
    runtime.fps = (runtime.fpsCount * 1000) / (now - runtime.fpsLast);
    runtime.avgFrameMs = runtime.fpsAccum / Math.max(1, runtime.fpsCount);
    runtime.fpsAccum = 0;
    runtime.fpsCount = 0;
    runtime.fpsLast = now;
  }

  // Camera renders every frame; detection is internally throttled.
  runTracking(now);
  scene?.update(dt);
  scene?.render(now);
  wallpapers?.update(dt, { yaw: scene?.yaw || 0, pitch: scene?.pitch || 0 });
  renderOverlay(now);
  if (settings.get('debug') && (!runtime._lastDebugPaint || now - runtime._lastDebugPaint > 250)) {
    runtime._lastDebugPaint = now;
    updateDebug(runtime.avgFrameMs || runtime.frameMs || dt);
  }
  requestAnimationFrame(frame);
}

function isTextInputFocused() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    return !['button', 'submit', 'checkbox', 'radio', 'range', 'color', 'file'].includes(type);
  }
  return el.isContentEditable === true;
}

function bindKeys() {
  window.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (['input', 'select', 'textarea'].includes(tag)) return;
    const k = e.key.toLowerCase();
    if (k === 'm') onToggleMenu();
    if (k === 'r') scene?.recenter();
    if (k === 'h') {
      settings.set('showSkeleton', !settings.get('showSkeleton'));
      ui.syncSettings(settings.all());
      showToast(settings.get('showSkeleton') ? 'Hand skeleton: on' : 'Hand skeleton: off');
    }
    if (k === 's') {
      captures?.capturePhoto();
    }
    if (k === ' ' || k === 'spacebar') {
      // App disc toggle. Must ignore while text input focused.
      if (isTextInputFocused()) return;
      e.preventDefault();
      disc?.toggle({ x: 0.5, y: 0.5 });
    }
    if (k === 'escape') {
      const hadOverlay = disc?.open || ui.isMenuOpen() || ui.isAboutOpen?.();
      disc?.hide('escape');
      ui.setMenuOpen(false);
      ui.setAboutOpen(false);
      if (!hadOverlay) panels?.closeTop();
    }
  });
}

async function populateWallpaperSelect() {
  const sel = document.getElementById('setWallpaper');
  if (sel && wallpapers) await wallpapers.fillSelect(sel);
}

let audioCtx = null;
function playBlip(kind) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = kind === 'select' ? 680 : 460;
    osc.connect(gain).connect(audioCtx.destination);
    const t = audioCtx.currentTime;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(kind === 'select' ? 0.05 : 0.02, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'select' ? 0.18 : 0.08));
    osc.start(t);
    osc.stop(t + 0.2);
  } catch {}
}
function onDiscFeedback(kind) {
  if (settings.get('haptics') && navigator.vibrate) {
    try { navigator.vibrate(kind === 'select' ? 18 : 8); } catch {}
  }
  if (settings.get('sound')) playBlip(kind);
}

async function runSelfTest() {
  const out = document.getElementById('selfTestOut');
  const lines = [];
  const add = (name, ok, detail = '') => {
    lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
    return ok;
  };

  let cacheName = '';
  try {
    const swText = await fetch('./sw.js', { cache: 'no-store' }).then((r) => r.text());
    const m = swText.match(/CACHE_NAME\s*=\s*'([^']+)'/);
    cacheName = m ? m[1] : '';
    const keys = await caches.keys();
    const ok = !!cacheName && keys.includes(cacheName);
    add('Service worker cache', ok, ok ? `${cacheName} active` : `expected ${cacheName || '?'}, found ${keys.join(', ') || 'none'} (reload after first install?)`);
    add('Service worker controls page', !!navigator.serviceWorker?.controller, navigator.serviceWorker?.controller ? 'yes' : 'no controller yet');
  } catch (err) {
    add('Service worker cache', false, err?.message || String(err));
  }

  add('WASM gesture engine', runtime.gestureEngine === 'wasm', runtime.gestureEngine);
  add('MediaPipe model loaded', runtime.trackingReady, runtime.trackingReady ? 'tracker ready' : (runtime.trackingError || 'not initialized'));
  add('Delegate in use', runtime.delegate === 'GPU' || runtime.delegate === 'CPU', `${runtime.delegate}${runtime.delegateReason ? ` (${runtime.delegateReason.slice(0, 90)})` : ''}`);
  const v = camera.getVideo();
  add('Camera running', !!runtime.started && !!v && v.readyState >= 2, runtime.cameraInfo ? `${runtime.cameraInfo.facingMode} ${runtime.cameraInfo.width}x${runtime.cameraInfo.height}` : 'not started');
  add('First hand detection', !!runtime.everSawHand, runtime.everSawHand ? 'yes' : 'no hand seen yet');

  if (out) {
    out.textContent = `Bayu ${APP_VERSION}\n` + lines.join('\n');
    out.hidden = false;
  }
  return lines;
}

async function init() {
  ui = createUI({
    onStart: () => startCamera(true),
    onRecenter: () => { scene?.recenter(); showToast('Recentered.'); },
    onToggleMenu,
    onSettingsChange,
    onApplyCamera,
    onSaveCity,
    onResetLayout,
    onAbout,
    onAboutClose,
    onPractice: () => { onToggleMenu(false); panels?.open('practice'); },
    onTutorial: () => { onToggleMenu(false); panels?.open('tutorial'); }
  });

  wallpapers = new WallpaperManager({
    root: document.getElementById('wallpaper'),
    videoEl: document.getElementById('wallpaperVideo'),
    fxCanvas: document.getElementById('wallpaperFx'),
    dimEl: document.getElementById('wallpaperDim'),
    pipCanvas: document.getElementById('cameraPip'),
    getVideo: () => camera.getVideo(),
    getScene: () => scene,
    onToast: showToast
  });

  captures = new CaptureManager({
    getVideo: () => camera.getVideo(),
    getWorldCanvas: () => canvas,
    getOverlayCanvas: () => overlayCanvas,
    getMirror: () => !!runtime.cameraInfo?.mirrored,
    getDeviceKind: () => runtime.deviceKind,
    onToast: showToast
  });

  panels = new PanelManager({
    container: document.getElementById('panels'),
    onToast: showToast,
    onOpenSettings: () => onToggleMenu(true),
    onSettingChange: onSettingsChange,
    getCameraInfo: () => runtime.cameraInfo,
    onFlipCamera: flipCamera,
    onRecenter: () => { scene?.recenter(); showToast('Recentered.'); },
    getHandState: () => runtime.handState,
    mountWallpaperUI: (container) => wallpapers?.buildUI(container, { onChanged: () => populateWallpaperSelect() }),
    capturePhoto: () => captures?.capturePhoto(),
    toggleRecording: () => captures?.toggleRecording(),
    stopRecording: () => captures?.stopRecording(),
    isRecording: () => captures?.isRecording(),
    getTorchSupport: () => camera.supportsTorch(),
    toggleTorch: () => camera.setTorch(!camera.torch)
  });
  panels.setDevice(runtime.deviceKind, perfConfig(runtime.perfMode).maxPanels);

  disc = new AppDisc({
    onSelect: (id) => {
      if (id === 'settings') return;
      panels?.toggle(id);
    },
    onClose: () => {},
    onRequestSettings: () => onToggleMenu(true),
    onFeedback: onDiscFeedback
  });
  document.getElementById('btnDisc')?.addEventListener('click', () => disc.toggle({ x: 0.5, y: 0.5 }));
  document.getElementById('btnSelfTest')?.addEventListener('click', () => { runSelfTest(); });

  ui.syncSettings(settings.all());
  applyDeviceMode();
  await wallpapers.init(runtime.deviceKind, runtime.perfMode);
  await populateWallpaperSelect();
  ui.setDebugVisible(settings.get('debug'));
  ui.setStatus('Ready to start', 'warn');
  ui.setHintDetail(runtime.deviceKind === 'phone'
    ? 'Tap Start camera. Allow camera access. Motion permission may be requested to anchor the view.'
    : 'Click Start camera and allow webcam access. You can look around with mouse/keyboard after starting.');
  ui.setGestureStatus(stageAStatusText(), false);

  await refreshCameraList();

  // Re-evaluate on resize/orientation changes (e.g. tablet rotation)
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const newKind = detectDeviceKind();
      const newPerf = resolvePerfMode(newKind);
      if (newKind !== runtime.deviceKind || newPerf !== runtime.perfMode) {
        applyDeviceMode();
        ui.syncSettings(settings.all());
        if (runtime.started) startCamera(false);
      }
    }, 200);
  });

  // Camera device change (plug/unplug webcam)
  navigator.mediaDevices?.addEventListener?.('devicechange', refreshCameraList);

  bindKeys();
  registerServiceWorker();
  requestAnimationFrame(frame);
  window.__bayuBooted = true;
}

init().catch((err) => {
  console.error('Bayu startup failed', err);
  window.__bayuShowError?.('Startup error', err?.stack || String(err));
});
