import { defaultFacing, shouldMirror, perfConfig } from './device.js';
import { isSecureContextForCamera } from './utils.js';

export class CameraManager {
  constructor(videoEl) {
    this.video = videoEl;
    this.stream = null;
    this.facingMode = 'user';
    this.deviceId = null;
    this.mirrored = false;
    this.ready = false;
    this.torch = false;
  }

  async listCameras() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter(d => d.kind === 'videoinput').map((d, i) => ({
        id: d.deviceId,
        label: d.label || `Camera ${i + 1}`
      }));
    } catch {
      return [];
    }
  }

  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.video.srcObject = null;
    this.ready = false;
    this.torch = false;
  }

  async start({ deviceKind, perfMode, facingPref }) {
    if (!isSecureContextForCamera()) {
      throw new Error('Camera needs HTTPS or localhost. Open Bayu on a secure origin.');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera API not available in this browser.');
    }

    this.stop();
    const perf = perfConfig(perfMode);
    const pref = facingPref || defaultFacing(deviceKind);

    const constraints = {
      audio: false,
      video: {
        width: perf.video.width,
        height: perf.video.height,
        frameRate: perf.video.frameRate
      }
    };

    let requestedFacing = pref;
    if (typeof pref === 'string' && pref.startsWith('device:')) {
      this.deviceId = pref.slice('device:'.length);
      constraints.video.deviceId = { exact: this.deviceId };
      requestedFacing = 'device';
    } else {
      this.deviceId = null;
      requestedFacing = (pref === 'environment' || pref === 'user') ? pref : defaultFacing(deviceKind);
      constraints.video.facingMode = { ideal: requestedFacing };
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      // Fallback: try without facingMode/deviceId constraint.
      if (constraints.video.facingMode || constraints.video.deviceId) {
        delete constraints.video.facingMode;
        delete constraints.video.deviceId;
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        requestedFacing = requestedFacing === 'device' ? 'user' : requestedFacing;
      } else {
        throw err;
      }
    }

    this.stream = stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();

    const track = stream.getVideoTracks()[0];
    const trackSettings = track?.getSettings?.() || {};
    // Resolve actual facing mode when possible.
    this.facingMode = trackSettings.facingMode || (requestedFacing === 'device' ? this._guessFacingFromLabel(track?.label, deviceKind) : requestedFacing);
    this.mirrored = shouldMirror(this.facingMode, deviceKind);
    this.ready = true;

    return {
      facingMode: this.facingMode,
      mirrored: this.mirrored,
      width: trackSettings.width || this.video.videoWidth,
      height: trackSettings.height || this.video.videoHeight,
      frameRate: trackSettings.frameRate || null,
      label: track?.label || ''
    };
  }

  _guessFacingFromLabel(label = '', deviceKind) {
    const l = label.toLowerCase();
    if (l.includes('back') || l.includes('rear') || l.includes('environment')) return 'environment';
    if (l.includes('front') || l.includes('user') || l.includes('facetime')) return 'user';
    return deviceKind === 'phone' ? 'environment' : 'user';
  }

  getVideo() {
    return this.video;
  }

  getTrack() {
    return this.stream?.getVideoTracks?.()[0] || null;
  }

  supportsTorch() {
    try { return !!this.getTrack()?.getCapabilities?.().torch; } catch { return false; }
  }

  async setTorch(on) {
    const track = this.getTrack();
    try {
      if (!track?.getCapabilities?.().torch) return false;
      await track.applyConstraints({ advanced: [{ torch: !!on }] });
      this.torch = !!on;
    } catch {
      this.torch = false;
    }
    return this.torch;
  }
}
