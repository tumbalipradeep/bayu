import { $, clamp } from './utils.js';

export function createUI({ onStart, onRecenter, onToggleMenu, onSettingsChange, onApplyCamera, onSaveCity, onResetLayout, onAbout, onAboutClose, onPractice, onTutorial }) {
  const el = {
    app: $('app'),
    start: $('btnStart'),
    recenter: $('btnRecenter'),
    recenter2: $('btnRecenter2'),
    flip: $('btnFlipCamera'),
    menu: $('btnMenu'),
    menuClose: $('btnMenuClose'),
    menuPanel: $('menuPanel'),
    about: $('btnAbout'),
    practice: $('btnPractice'),
    tutorial: $('btnTutorial'),
    aboutClose: $('btnAboutClose'),
    aboutPanel: $('aboutPanel'),
    statusDot: $('statusDot'),
    statusText: $('statusText'),
    deviceTag: $('deviceTag'),
    debug: $('debugOverlay'),
    debugText: $('debugText'),
    gestureIndicator: $('gestureIndicator'),
    giDot: $('giDot'),
    giText: $('giText'),
    hint: $('centerHint'),
    hintDetail: $('hintDetail'),
    lookHint: $('lookHint'),
    // settings
    setDevice: $('setDevice'),
    setPerf: $('setPerf'),
    setCamera: $('setCamera'),
    setWallpaper: $('setWallpaper'),
    wallpaperManage: $('btnWallpaperManage'),
    setLeftHand: $('setLeftHand'),
    setSkeleton: $('setSkeleton'),
    setSound: $('setSound'),
    setDebug: $('setDebug'),
    setEffects: $('setEffects'),
    setDiscDebug: $('setDiscDebug'),
    setDiscControl: $('setDiscControl'),
    setGestureSensitivity: $('setGestureSensitivity'),
    setHaptics: $('setHaptics'),
    setStandMode: $('setStandMode'),
    setCity: $('setCity'),
    btnApplyCamera: $('btnApplyCamera'),
    btnSaveCity: $('btnSaveCity'),
    btnResetLayout: $('btnResetLayout')
  };

  el.start.addEventListener('click', onStart);
  el.recenter.addEventListener('click', onRecenter);
  el.recenter2.addEventListener('click', () => { onRecenter(); });
  el.flip.addEventListener('click', () => onSettingsChange('__flipCamera__', true));
  el.menu.addEventListener('click', () => onToggleMenu());
  el.menuClose.addEventListener('click', () => onToggleMenu(false));
  el.about.addEventListener('click', () => onAbout());
  el.practice.addEventListener('click', () => onPractice?.());
  el.tutorial.addEventListener('click', () => onTutorial?.());
  el.aboutClose.addEventListener('click', () => onAboutClose());
  el.btnApplyCamera.addEventListener('click', onApplyCamera);
  el.btnSaveCity.addEventListener('click', onSaveCity);
  el.btnResetLayout.addEventListener('click', onResetLayout);
  el.wallpaper?.addEventListener('change', () => onSettingsChange('__wallpaper__', el.wallpaper.value));
  el.wallpaperManage?.addEventListener('click', () => onSettingsChange('__wallpaperManage__', true));

  const settingsInputs = [
    ['setDevice', 'deviceMode'],
    ['setPerf', 'perfMode'],
    ['setLeftHand', 'leftHandMode', 'checked'],
    ['setSkeleton', 'showSkeleton', 'checked'],
    ['setSound', 'sound', 'checked'],
    ['setDebug', 'debug', 'checked'],
    ['setEffects', 'effects'],
    ['setDiscDebug', 'discDebug', 'checked'],
    ['setDiscControl', 'discControl'],
    ['setGestureSensitivity', 'gestureSensitivity'],
    ['setHaptics', 'haptics', 'checked'],
    ['setStandMode', 'standMode']
  ];

  for (const [id, key, prop] of settingsInputs) {
    const node = el[id];
    node.addEventListener('change', () => {
      const value = prop === 'checked' ? node.checked : node.value;
      onSettingsChange(key, value);
    });
  }

  // close menu by clicking outside
  window.addEventListener('pointerdown', (e) => {
    if (!el.menuPanel.hidden) {
      const inside = e.target.closest('#menuPanel') || e.target.closest('#btnMenu');
      if (!inside) onToggleMenu(false);
    }
    if (!el.aboutPanel.hidden) {
      const inside = e.target.closest('#aboutPanel') || e.target.closest('#btnAbout');
      if (!inside) onAboutClose();
    }
  });

  return {
    el,

    setStatus(text, kind = 'warn') {
      el.statusText.textContent = text;
      el.statusDot.className = 'dot ' + (kind === 'ok' ? 'ok' : kind === 'err' ? 'err' : '');
    },

    setDeviceTag(text) {
      el.deviceTag.textContent = text;
    },

    setHintVisible(visible) {
      el.hint.hidden = !visible;
    },

    setHintDetail(text) {
      el.hintDetail.textContent = text;
    },

    setStartBusy(busy, label) {
      el.start.disabled = busy;
      el.start.textContent = label || (busy ? 'Starting…' : 'Start camera');
    },

    setMenuOpen(open) {
      el.menuPanel.hidden = !open;
      el.menu.setAttribute('aria-expanded', String(open));
    },

    isMenuOpen() {
      return !el.menuPanel.hidden;
    },

    setAboutOpen(open) {
      el.aboutPanel.hidden = !open;
    },

    isAboutOpen() {
      return !el.aboutPanel.hidden;
    },

    setLookHintVisible(visible) {
      el.lookHint.hidden = !visible;
    },

    setDebugVisible(visible) {
      el.debug.hidden = !visible;
    },

    setDebugLines(lines) {
      el.debugText.innerHTML = lines.map(escapeHtml).join('<br>');
    },

    setGestureStatus(text, live = false) {
      el.giText.textContent = text;
      el.giDot.className = 'gi-dot' + (live ? ' live' : '');
    },

    syncSettings(s) {
      el.setDevice.value = s.deviceMode;
      el.setPerf.value = s.perfMode;
      el.setLeftHand.checked = !!s.leftHandMode;
      el.setSkeleton.checked = !!s.showSkeleton;
      el.setSound.checked = !!s.sound;
      el.setDebug.checked = !!s.debug;
      el.setEffects.value = s.effects || 'auto';
      el.setDiscDebug.checked = !!s.discDebug;
      el.setDiscControl.value = s.discControl || 'auto';
      el.setGestureSensitivity.value = s.gestureSensitivity || 'normal';
      el.setHaptics.checked = !!s.haptics;
      el.setStandMode.value = s.standMode || 'auto';
      el.setCity.value = s.weatherCity || '';
    },

    setCameraOptions(cameras, selectedValue) {
      const sel = el.setCamera;
      const keep = selectedValue || sel.value;
      sel.innerHTML = '<option value="auto">Auto</option>';
      for (const cam of cameras) {
        const opt = document.createElement('option');
        opt.value = `device:${cam.id}`;
        opt.textContent = cam.label;
        sel.appendChild(opt);
      }
      // Add facing options too
      const env = document.createElement('option');
      env.value = 'environment';
      env.textContent = 'Back camera (environment)';
      sel.appendChild(env);
      const user = document.createElement('option');
      user.value = 'user';
      user.textContent = 'Front camera (selfie)';
      sel.appendChild(user);

      const has = Array.from(sel.options).some(o => o.value === keep);
      sel.value = has ? keep : 'auto';
    },

    getCameraSelection() {
      return el.setCamera.value;
    },

    getCityValue() {
      return el.setCity.value.trim();
    }
  };
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
