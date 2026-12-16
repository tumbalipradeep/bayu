const KEY = 'bayu.v1';

const DEFAULTS = {
  version: 2,
  deviceMode: 'auto',      // auto | phone | laptop
  perfMode: 'auto',        // auto | lite | high
  cameraFacing: 'auto',    // auto | environment | user | device:<id>
  background: 'camera',    // camera | space
  leftHandMode: false,
  showSkeleton: true,
  sound: true,
  debug: false,
  effects: 'auto',       // auto | low | high
  discDebug: false,
  discControl: 'auto',   // auto | rotary | point
  gestureSensitivity: 'normal', // low | normal | high
  haptics: true,
  wallpaperPhone: 'camera',
  wallpaperLaptop: 'camera',
  wallDim: 20,
  wallBlur: 0,
  wallParallax: false,
  cameraPip: false,
  weatherCity: '',
  hasOnboarded: false,
  standMode: 'auto',       // auto | on | off
  layouts: {
    phone: null,
    laptop: null
  }
};

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS, layouts: { ...DEFAULTS.layouts } };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULTS,
      ...parsed,
      layouts: { ...DEFAULTS.layouts, ...(parsed.layouts || {}) }
    };
  } catch {
    return { ...DEFAULTS, layouts: { ...DEFAULTS.layouts } };
  }
}

const state = load();
const listeners = new Set();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage may be unavailable (private mode/quota). App still works in-memory.
  }
}

export const settings = {
  get(key) {
    return state[key];
  },
  set(key, value) {
    state[key] = value;
    persist();
    for (const fn of listeners) fn(key, value, state);
  },
  patch(obj) {
    Object.assign(state, obj);
    persist();
    for (const fn of listeners) fn('*', obj, state);
  },
  all() {
    return { ...state };
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  profileKey(deviceKind) {
    return deviceKind === 'phone' ? 'phone' : 'laptop';
  },
  getLayout(deviceKind) {
    return state.layouts[this.profileKey(deviceKind)] || null;
  },
  setLayout(deviceKind, layout) {
    const key = this.profileKey(deviceKind);
    state.layouts[key] = layout;
    persist();
  },
  resetLayout(deviceKind) {
    const key = this.profileKey(deviceKind);
    state.layouts[key] = null;
    persist();
  }
};
