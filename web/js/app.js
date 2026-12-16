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

const app = document.getElementById('app');
const video = document.getElementById('camera');
const canvas = document.getElementById('world');

const overlayCanvas = document.getElementById('overlay');
const camera = new CameraManager(video);
const tracker = new HandTracker();
const overlay = new OverlayRenderer(overlayCanvas);
let scene = null;
let ui = null;

const APP_VERSION = '0.2.1-stage-b';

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
  inferenceMs: 0,
  lastGesture: null,
  lastPrimary: null,
  lastHands: [],
  lastCursor: null,
  lastGestures: [],
  standModeActive: false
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
      const info = await tracker.init({ perfMode: runtime.perfMode });
      runtime.delegate = info.delegate;
      runtime.trackingReady = true;
      runtime.trackingError = '';
      ui.setGestureStatus('Hand tracking ready. Show your hand.', true);
      showToast(`Hand tracking: ${info.delegate} · ${eng.engine}`);
    } catch (err) {
      console.error('Hand tracking init failed', err);
      runtime.trackingReady = false;
      runtime.trackingError = String(err?.message || err);
      ui.setGestureStatus('Hand tracking unavailable (camera still works).', false);
      showToast('Hand tracking failed to load. Touch/mouse still work.');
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
  settings.set(key, value);

  if (key === 'deviceMode' || key === 'perfMode') {
    applyDeviceMode();
    ui.syncSettings(settings.all());
    // Keep look hint/menu in sync
    if (runtime.started) {
      // Restart camera if perf/device changed because constraints differ.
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
  const lines = [
    `v: ${APP_VERSION}  fps: ${runtime.fps.toFixed(0)}  frame: ${frameMs.toFixed(1)} ms`,
    `device: ${runtime.deviceKind}  perf: ${runtime.perfMode}`,
    `camera: ${info ? `${info.facingMode}${info.mirrored ? ' mirrored' : ''} ${info.width}x${info.height}` : 'not started'}`,
    `motion: ${runtime.motionPermission} / ${v?.motion ? 'active' : 'idle'}  stand: ${runtime.standModeActive ? 'on' : 'off'}`,
    `view: yaw ${v?.yaw.toFixed(2)} pitch ${v?.pitch.toFixed(2)} zoom ${v?.zoom.toFixed(2)}`,
    `bg: ${v?.background}  skel: ${settings.get('showSkeleton') ? 'on' : 'off'}  leftHand: ${settings.get('leftHandMode') ? 'on' : 'off'}`,
    `track: ${runtime.trackingReady ? 'ready' : (runtime.trackingError ? 'error' : 'loading')}  engine: ${runtime.gestureEngine}  delegate: ${runtime.delegate}`,
    `inference: ${runtime.inferenceMs.toFixed(1)} ms  hands: ${hands}`,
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

function runTracking(now) {
  if (!runtime.started || !runtime.trackingReady) return;
  const res = tracker.detect(camera.getVideo(), now);
  if (res.skipped) return;
  runtime.inferenceMs = res.inferenceMs || 0;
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
  // Merge engine output (gestures/cursor/palm) with display landmarks.
  const displayHands = mapHandsForDisplay(res.hands || [], mirrored);
  const byLabel = new Map((out.hands || []).map(h => [h.label, h]));
  runtime.lastHands = displayHands.map(h => ({ ...h, ...(byLabel.get(h.label) || {}) }));
  // include any engine-only hands (unlikely)
  for (const h of (out.hands || [])) {
    if (!runtime.lastHands.find(x => x.label === h.label)) runtime.lastHands.push(h);
  }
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
}

function renderOverlay() {
  overlay.render({
    hands: runtime.lastHands || [],
    primaryHandLabel: runtime.lastPrimary,
    cursor: runtime.lastCursor,
    showSkeleton: !!settings.get('showSkeleton'),
    gesture: runtime.lastGesture?.primary || null
  });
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
  renderOverlay();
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
      // Screenshot arrives stage (d)
      showToast('Screenshot arrives in stage (d).');
    }
    if (k === ' ' || k === 'spacebar') {
      // App disc toggle arrives in stage (c). Must ignore while text input focused.
      if (isTextInputFocused()) return;
      e.preventDefault();
      showToast('App disc arrives in stage (c).');
    }
    if (k === 'escape') {
      ui.setMenuOpen(false);
      ui.setAboutOpen(false);
    }
  });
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
    onAboutClose
  });

  ui.syncSettings(settings.all());
  applyDeviceMode();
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
}

init();
