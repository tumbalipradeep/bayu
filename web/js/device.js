import { settings } from './storage.js';

function uaMobile() {
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

export function detectDeviceKind() {
  const forced = settings.get('deviceMode');
  if (forced === 'phone' || forced === 'laptop') return forced;

  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const small = Math.min(window.innerWidth, window.innerHeight) < 820;
  const touch = navigator.maxTouchPoints > 1;
  const mobile = uaMobile();

  // Phones/tablets in hand: coarse pointer + touch, or mobile UA on small screen.
  if (mobile && (coarse || small)) return 'phone';
  if (coarse && touch && small) return 'phone';
  return 'laptop';
}

export function resolvePerfMode(deviceKind) {
  const forced = settings.get('perfMode');
  if (forced === 'lite' || forced === 'high') return forced;
  return deviceKind === 'phone' ? 'lite' : 'high';
}

export function perfConfig(perfMode) {
  if (perfMode === 'lite') {
    return {
      perfMode,
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } },
      renderDprCap: 1.5,
      inferenceFps: 15,
      maxPanels: 6,
      label: 'Lite'
    };
  }
  return {
    perfMode,
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
    renderDprCap: 2,
    inferenceFps: 24,
    maxPanels: 8,
    label: 'High'
  };
}

export function defaultFacing(deviceKind) {
  const set = settings.get('cameraFacing');
  if (set === 'user' || set === 'environment') return set;
  if (typeof set === 'string' && set.startsWith('device:')) return set;
  return deviceKind === 'phone' ? 'environment' : 'user';
}

export function shouldMirror(facingMode, deviceKind) {
  // Mirror front/selfie camera. Back camera and environment should not be mirrored.
  if (facingMode === 'user') return true;
  if (facingMode === 'environment') return false;
  // auto/device-id fallback: laptops default to webcam mirrored.
  return deviceKind === 'laptop';
}

export function hasMotionSensors() {
  return typeof window.DeviceOrientationEvent !== 'undefined';
}

export function isTouchPrimary() {
  return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
}

export function describeDevice(deviceKind, perfMode) {
  const perf = perfMode === 'lite' ? 'Lite' : 'High';
  return deviceKind === 'phone' ? `Phone · ${perf}` : `Laptop · ${perf}`;
}
