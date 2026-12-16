import { settings } from './storage.js';
import { detectDeviceKind, resolvePerfMode, defaultFacing, describeDevice, perfConfig, hasMotionSensors } from './device.js';
import { CameraManager } from './camera.js';
import { SceneView } from './scene.js';
import { createUI } from './ui.js';
import { registerServiceWorker } from './pwa.js';
import { clamp } from './utils.js';

const app = document.getElementById('app');
const video = document.getElementById('camera');
const canvas = document.getElementById('world');

const camera = new CameraManager(video);
let scene = null;
let ui = null;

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
  motionPermission: 'unknown'
};

function applyDeviceMode() {
  runtime.deviceKind = detectDeviceKind();
  runtime.perfMode = resolvePerfMode(runtime.deviceKind);
  runtime.cameraFacing = defaultFacing(runtime.deviceKind);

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

  // Gesture indicator placeholder for stage (a)
  ui.setGestureStatus(stageAStatusText(), false);

  return perf;
}

function stageAStatusText() {
  return 'Stage (a): camera shell ready. Hand tracking arrives in stage (b).';
}

async function refreshCameraList() {
  const cams = await camera.listCameras();
  ui.setCameraOptions(cams, settings.get('cameraFacing'));
}

async function startCamera(fromUserGesture = false) {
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
    const facingPref = ui.getCameraSelection ? ui.getCameraSelection() : runtime.cameraFacing;
    const info = await camera.start({
      deviceKind: runtime.deviceKind,
      perfMode: runtime.perfMode,
      facingPref
    });
    runtime.cameraInfo = info;
    runtime.started = true;

    app.dataset.mirror = info.mirrored ? 'true' : 'false';
    ui.setHintVisible(false);
    ui.setStatus('Camera live', 'ok');
    ui.setGestureStatus(stageAStatusText(), false);
    ui.setStartBusy(false, 'Start camera');

    await refreshCameraList();
    // Keep selected value in sync if auto was used
    if (settings.get('cameraFacing') === 'auto') {
      ui.el.setCamera.value = 'auto';
    }

    updateDebug(0);
    showToast(`Camera: ${info.facingMode}${info.mirrored ? ' (mirrored)' : ''} · ${perf.label} mode`);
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

function onSettingsChange(key, value) {
  settings.set(key, value);

  if (key === 'deviceMode' || key === 'perfMode') {
    const prevFacing = runtime.cameraFacing;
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
    await startCamera(false);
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
  if (!settings.get('debug')) return;
  const info = runtime.cameraInfo;
  const v = scene?.getDebugInfo();
  const lines = [
    `fps: ${runtime.fps.toFixed(0)}  frame: ${frameMs.toFixed(1)} ms`,
    `device: ${runtime.deviceKind}  perf: ${runtime.perfMode}`,
    `camera: ${info ? `${info.facingMode}${info.mirrored ? ' mirrored' : ''} ${info.width}x${info.height}` : 'not started'}`,
    `motion: ${runtime.motionPermission} / ${v?.motion ? 'active' : 'idle'}`,
    `view: yaw ${v?.yaw.toFixed(2)} pitch ${v?.pitch.toFixed(2)} zoom ${v?.zoom.toFixed(2)}`,
    `bg: ${v?.background}  skeleton: ${settings.get('showSkeleton') ? 'on' : 'off'}  leftHand: ${settings.get('leftHandMode') ? 'on' : 'off'}`,
    `gesture: (stage b)  inference: -- ms`
  ];
  ui.setDebugLines(lines);
}

function onVisibilityChange() {
  // Pause camera when hidden to save battery (mobile-friendly). Resume on return.
  if (document.hidden) {
    // keep stream alive for fast resume; just avoid extra work is handled by rAF throttling naturally
  }
}

function frame(now) {
  const dt = clamp(now - runtime.lastFrame, 1, 50);
  runtime.lastFrame = now;

  // FPS
  runtime.fpsAccum += dt;
  runtime.fpsCount += 1;
  if (now - runtime.fpsLast >= 500) {
    runtime.fps = (runtime.fpsCount * 1000) / (now - runtime.fpsLast);
    runtime.fpsCount = 0;
    runtime.fpsLast = now;
    updateDebug(runtime.fpsAccum / Math.max(1, runtime.fpsCount || 1));
  }

  scene?.update(dt);
  scene?.render(now);
  requestAnimationFrame(frame);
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
