import { settings } from './storage.js';
import { clamp } from './utils.js';

const NOTES_KEY = 'bayu.notes';
const TODO_KEY = 'bayu.todo';
const LINKS_KEY = 'bayu.links';

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function loadText(key, fallback = '') {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function saveText(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

function weatherLabel(code) {
  const c = Number(code);
  if (c === 0) return 'Clear';
  if (c === 1) return 'Mostly clear';
  if (c === 2) return 'Partly cloudy';
  if (c === 3) return 'Cloudy';
  if (c === 45 || c === 48) return 'Fog';
  if (c >= 51 && c <= 57) return 'Drizzle';
  if (c >= 61 && c <= 67) return 'Rain';
  if (c >= 71 && c <= 77) return 'Snow';
  if (c >= 80 && c <= 82) return 'Showers';
  if (c >= 85 && c <= 86) return 'Snow showers';
  if (c >= 95) return 'Thunderstorm';
  return 'Weather';
}

function fmtClock(sec) {
  const m = Math.floor(Math.max(0, sec) / 60);
  const s = Math.floor(Math.max(0, sec) % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function normalizeUrl(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch { return null; }
}

/* Panel content builders. Each gets (body, api). */
const PANELS = {
  notes: {
    title: 'Notes', icon: 'N',
    build(body, api) {
      const ta = document.createElement('textarea');
      ta.className = 'panel-text';
      ta.placeholder = 'Jot something…';
      ta.value = loadText(NOTES_KEY);
      let t = null;
      const save = () => saveText(NOTES_KEY, ta.value);
      ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(save, 250); });
      api.onClose(() => { clearTimeout(t); save(); });
      body.appendChild(ta);
    }
  },

  todo: {
    title: 'To-do', icon: 'T',
    build(body) {
      const state = loadJSON(TODO_KEY, []);
      const persist = () => saveJSON(TODO_KEY, state);
      const row = document.createElement('div');
      row.className = 'panel-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = 'Add a task…';
      input.maxLength = 120;
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'small-btn';
      add.textContent = 'Add';
      const list = document.createElement('ul');
      list.className = 'todo-list';

      function render() {
        list.textContent = '';
        if (!state.length) {
          const empty = document.createElement('li');
          empty.className = 'todo-empty';
          empty.textContent = 'Nothing yet. Add your first task.';
          list.appendChild(empty);
        }
        state.forEach((item, i) => {
          const li = document.createElement('li');
          li.className = 'todo-item';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = !!item.done;
          cb.addEventListener('change', () => { item.done = cb.checked; persist(); render(); });
          const span = document.createElement('span');
          span.textContent = item.text;
          if (item.done) span.className = 'done';
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'mini-btn';
          del.setAttribute('aria-label', 'Delete task');
          del.textContent = '✕';
          del.addEventListener('click', () => { state.splice(i, 1); persist(); render(); });
          li.append(cb, span, del);
          list.appendChild(li);
        });
      }
      function addTask() {
        const text = input.value.trim();
        if (!text) return;
        state.push({ text, done: false });
        input.value = '';
        persist();
        render();
      }
      add.addEventListener('click', addTask);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTask(); } });
      row.append(input, add);
      body.append(row, list);
      render();
    }
  },

  pomodoro: {
    title: 'Pomodoro', icon: 'P',
    build(body, api) {
      let total = 25 * 60;
      let remaining = total;
      let running = false;
      let endAt = 0;
      let timer = null;

      const display = document.createElement('div');
      display.className = 'pomo-time';
      const bar = document.createElement('div');
      bar.className = 'pomo-bar';
      const fill = document.createElement('div');
      fill.className = 'pomo-fill';
      bar.appendChild(fill);
      const modes = document.createElement('div');
      modes.className = 'panel-row wrap';
      const controls = document.createElement('div');
      controls.className = 'panel-row';

      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'small-btn primary';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'small-btn';
      resetBtn.textContent = 'Reset';
      const ambBtn = document.createElement('button');
      ambBtn.type = 'button';
      ambBtn.className = 'small-btn';
      ambBtn.textContent = 'Focus sound';
      let noiseCtx = null;
      let noiseSrc = null;
      function stopAmbient() {
        try { noiseSrc?.stop(); } catch {}
        noiseSrc = null;
        if (noiseCtx) { try { noiseCtx.close(); } catch {} noiseCtx = null; }
        ambBtn.classList.remove('active');
        ambBtn.textContent = 'Focus sound';
      }
      ambBtn.addEventListener('click', () => {
        if (noiseCtx) { stopAmbient(); return; }
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          noiseCtx = new AC();
          const buf = noiseCtx.createBuffer(1, noiseCtx.sampleRate * 2, noiseCtx.sampleRate);
          const data = buf.getChannelData(0);
          for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.35;
          noiseSrc = noiseCtx.createBufferSource();
          noiseSrc.buffer = buf;
          noiseSrc.loop = true;
          const filter = noiseCtx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.value = 900;
          const gain = noiseCtx.createGain();
          gain.gain.value = 0.03;
          noiseSrc.connect(filter).connect(gain).connect(noiseCtx.destination);
          noiseSrc.start();
          ambBtn.classList.add('active');
          ambBtn.textContent = 'Sound on';
        } catch { stopAmbient(); }
      });
      api.onClose(stopAmbient);
      controls.append(startBtn, resetBtn, ambBtn);

      function paint() {
        display.textContent = fmtClock(remaining);
        fill.style.width = `${clamp(100 - (remaining / total) * 100, 0, 100)}%`;
        startBtn.textContent = running ? 'Pause' : 'Start';
      }
      function stop() {
        running = false;
        if (timer) clearInterval(timer);
        timer = null;
        paint();
      }
      function tick() {
        remaining = Math.max(0, (endAt - Date.now()) / 1000);
        paint();
        if (remaining <= 0) {
          stop();
          api.toast?.('Pomodoro complete.');
        }
      }
      function setMode(minutes, label) {
        stop();
        total = minutes * 60;
        remaining = total;
        for (const b of modes.querySelectorAll('button')) b.classList.toggle('active', b.dataset.mode === label);
        paint();
      }
      for (const [min, label] of [[25, 'focus'], [5, 'short'], [15, 'long']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'small-btn';
        b.dataset.mode = label;
        b.textContent = `${min}m`;
        b.addEventListener('click', () => setMode(min, label));
        modes.appendChild(b);
      }
      startBtn.addEventListener('click', () => {
        if (running) {
          remaining = Math.max(0, (endAt - Date.now()) / 1000);
          stop();
        } else {
          endAt = Date.now() + remaining * 1000;
          running = true;
          timer = setInterval(tick, 250);
          paint();
        }
      });
      resetBtn.addEventListener('click', () => { stop(); remaining = total; paint(); });
      api.onClose(() => { if (timer) clearInterval(timer); });
      body.append(display, bar, modes, controls);
      paint();
    }
  },

  clock: {
    title: 'Clock & Weather', icon: 'C',
    build(body, api) {
      const time = document.createElement('div');
      time.className = 'clock-time';
      const date = document.createElement('div');
      date.className = 'clock-date';
      const weather = document.createElement('div');
      weather.className = 'clock-weather';
      weather.textContent = 'Weather: loading…';
      const compass = document.createElement('div');
      compass.className = 'clock-compass';
      compass.textContent = 'Heading: --';
      body.append(time, date, weather, compass);

      if (window.DeviceOrientationEvent) {
        const onOrient = (e) => {
          if (typeof e.alpha !== 'number') return;
          const deg = (360 - e.alpha) % 360;
          const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
          compass.textContent = `Heading: ${Math.round(deg)}° ${dirs[Math.round(deg / 45) % 8]}`;
        };
        window.addEventListener('deviceorientation', onOrient, true);
        api.onClose(() => window.removeEventListener('deviceorientation', onOrient, true));
      }

      function paint() {
        const d = new Date();
        time.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        date.textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
      }
      paint();
      const timer = setInterval(paint, 1000);
      api.onClose(() => clearInterval(timer));

      (async () => {
        try {
          let coords = null;
          let place = '';
          try {
            coords = await new Promise((resolve, reject) => {
              if (!navigator.geolocation) return reject(new Error('no geolocation'));
              navigator.geolocation.getCurrentPosition(
                (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
                reject,
                { timeout: 8000, maximumAge: 600000 }
              );
            });
          } catch {}
          if (!coords) {
            const city = settings.get('weatherCity');
            if (!city) {
              weather.textContent = 'Weather: allow location or set a city in Settings.';
              return;
            }
            const g = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`).then((r) => r.json());
            const hit = g?.results?.[0];
            if (!hit) { weather.textContent = `Weather: city not found (${city}).`; return; }
            coords = { lat: hit.latitude, lon: hit.longitude };
            place = `${hit.name}${hit.country_code ? ', ' + hit.country_code : ''}`;
          }
          const w = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&current=temperature_2m,weather_code&timezone=auto`).then((r) => r.json());
          const temp = w?.current?.temperature_2m;
          const code = w?.current?.weather_code;
          if (typeof temp !== 'number') throw new Error('no data');
          weather.textContent = `Weather${place ? ` (${place})` : ''}: ${Math.round(temp)}°C · ${weatherLabel(code)}`;
        } catch {
          weather.textContent = 'Weather unavailable (offline or blocked).';
        }
      })();
    }
  },

  calculator: {
    title: 'Calculator', icon: '=',
    build(body) {
      const out = document.createElement('div');
      out.className = 'calc-out';
      out.textContent = '0';
      const pad = document.createElement('div');
      pad.className = 'calc-pad';
      let expr = '';

      function paint() { out.textContent = expr || '0'; }
      function evaluate() {
        if (!expr) return;
        if (!/^[0-9+\-*/(). %]+$/.test(expr)) { out.textContent = 'Error'; expr = ''; return; }
        try {
          const v = Function(`"use strict";return (${expr})`)();
          const r = Number.isFinite(v) ? String(Math.round(v * 1e10) / 1e10) : 'Error';
          out.textContent = r;
          expr = r === 'Error' ? '' : r;
        } catch { out.textContent = 'Error'; expr = ''; }
      }
      const keys = [
        ['C', 'clear'], ['⌫', 'back'], ['%', '%'], ['÷', '/'],
        ['7', '7'], ['8', '8'], ['9', '9'], ['×', '*'],
        ['4', '4'], ['5', '5'], ['6', '6'], ['−', '-'],
        ['1', '1'], ['2', '2'], ['3', '3'], ['+', '+'],
        ['0', '0'], ['.', '.'], ['=', 'equals']
      ];
      for (const [label, val] of keys) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'calc-key' + (val === 'equals' ? ' equals' : '') + (/[+\-*/%]/.test(val) ? ' op' : '');
        b.textContent = label;
        b.addEventListener('click', () => {
          if (val === 'clear') { expr = ''; paint(); return; }
          if (val === 'back') { expr = expr.slice(0, -1); paint(); return; }
          if (val === 'equals') { evaluate(); return; }
          expr += val;
          paint();
        });
        pad.appendChild(b);
      }
      body.append(out, pad);
    }
  },

  browser: {
    title: 'Browser & Links', icon: 'B',
    build(body, api) {
      const links = loadJSON(LINKS_KEY, [
        { title: 'Google', url: 'https://www.google.com' },
        { title: 'Wikipedia', url: 'https://wikipedia.org' },
        { title: 'GitHub', url: 'https://github.com' }
      ]);
      const persist = () => saveJSON(LINKS_KEY, links);
      const row = document.createElement('div');
      row.className = 'panel-row';
      const input = document.createElement('input');
      input.type = 'url';
      input.placeholder = 'https://example.com';
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'small-btn';
      add.textContent = 'Add';
      const list = document.createElement('ul');
      list.className = 'link-list';

      function render() {
        list.textContent = '';
        links.forEach((link, i) => {
          const li = document.createElement('li');
          li.className = 'link-item';
          const open = document.createElement('button');
          open.type = 'button';
          open.className = 'link-open';
          open.textContent = link.title || link.url;
          open.title = link.url;
          open.addEventListener('click', () => window.open(link.url, '_blank', 'noopener,noreferrer'));
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'mini-btn';
          del.textContent = '✕';
          del.setAttribute('aria-label', 'Remove link');
          del.addEventListener('click', () => { links.splice(i, 1); persist(); render(); });
          li.append(open, del);
          list.appendChild(li);
        });
      }
      function addLink() {
        const url = normalizeUrl(input.value.trim());
        if (!url) { api.toast?.('Enter a valid http(s) link.'); return; }
        let title = url;
        try { title = new URL(url).hostname.replace(/^www\./, ''); } catch {}
        links.push({ title, url });
        input.value = '';
        persist();
        render();
      }
      add.addEventListener('click', addLink);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } });
      row.append(input, add);
      body.append(row, list);
      render();
    }
  },

  tutorial: {
    title: 'Gesture tutorial', icon: '?',
    build(body, api) {
      const steps = [
        { label: 'Show an open palm', test: (s) => !!s.openPalm },
        { label: 'Pinch thumb + index finger', test: (s) => !!s.pinch },
        { label: 'Point with your index finger', test: (s) => String(s.gesture || '').includes('point') }
      ];
      let current = 0;
      let finished = false;
      const done = new Set();

      const list = document.createElement('div');
      list.className = 'tut-list';
      const rows = steps.map((step, i) => {
        const el = document.createElement('div');
        el.className = 'tut-step';
        el.innerHTML = `<span class="tut-num">${i + 1}</span><span class="tut-text">${step.label}</span><span class="tut-check">–</span>`;
        list.appendChild(el);
        return el;
      });
      const status = document.createElement('div');
      status.className = 'tut-status';
      status.textContent = 'Show your hand to the camera.';
      const bar = document.createElement('div');
      bar.className = 'practice-hold';
      const fill = document.createElement('div');
      fill.className = 'practice-hold-fill';
      bar.appendChild(fill);
      const actions = document.createElement('div');
      actions.className = 'panel-row';
      const skip = document.createElement('button');
      skip.type = 'button'; skip.className = 'small-btn'; skip.textContent = 'Skip';
      const restart = document.createElement('button');
      restart.type = 'button'; restart.className = 'small-btn'; restart.textContent = 'Restart';
      actions.append(skip, restart);

      function paint(s) {
        if (!s) return;
        while (current < steps.length && steps[current].test(s)) { done.add(current); current++; }
        rows.forEach((el, i) => {
          el.classList.toggle('done', done.has(i));
          el.classList.toggle('active', i === current);
          const check = el.querySelector('.tut-check');
          if (check) check.textContent = done.has(i) ? '✓' : (i === current ? '…' : '–');
        });
        fill.style.width = `${(done.size / steps.length) * 100}%`;
        status.textContent = current >= steps.length
          ? 'Tutorial complete. The app disc is ready.'
          : `Step ${current + 1}: ${steps[current].label}`;
        if (current >= steps.length && !finished) {
          finished = true;
          settings.set('hasOnboarded', true);
          api.toast?.('Tutorial complete.');
        }
      }

      skip.addEventListener('click', () => {
        settings.set('hasOnboarded', true);
        api.close?.();
      });
      restart.addEventListener('click', () => {
        current = 0;
        finished = false;
        done.clear();
        fill.style.width = '0%';
        paint(api.getHandState?.());
      });

      api.onHandState?.(paint);
      body.append(list, status, bar, actions);
      paint(api.getHandState?.());
    }
  },

  practice: {
    title: 'Disc practice', icon: '◎',
    build(body, api) {
      const state = document.createElement('div');
      state.className = 'practice-state';
      const canvas = document.createElement('canvas');
      canvas.className = 'practice-canvas';
      canvas.width = 260;
      canvas.height = 160;
      const tips = document.createElement('ul');
      tips.className = 'practice-tips';
      const hold = document.createElement('div');
      hold.className = 'practice-hold';
      const holdFill = document.createElement('div');
      holdFill.className = 'practice-hold-fill';
      hold.appendChild(holdFill);
      body.append(state, canvas, hold, tips);

      function paint(s) {
        if (!s) { state.textContent = 'Waiting for hand tracking…'; return; }
        const d = s.angleDeg;
        const mode = s.control === 'rotary' ? 'Rotary' : 'Point';
        const zone = !s.handCount ? 'out of frame' : s.tooFar ? 'too far' : s.tooClose ? 'too close' : 'good distance';
        state.innerHTML = `<div><b>${mode}</b> · sensitivity <b>${s.sensitivity || 'normal'}</b></div>
          <div>gesture: <b>${s.gesture || 'none'}</b> · hands: <b>${s.handCount}</b></div>
          <div>angle: <b>${d == null ? 'n/a' : Math.round(d) + '°'}</b> · distance: <b>${zone}</b></div>
          <div>open palm: <b>${s.openPalm ? 'yes' : 'no'}</b> · hold: <b>${Math.round(s.holdMs || 0)} ms</b></div>`;
        const p = Math.min(1, (s.holdMs || 0) / Math.max(1, s.holdThresholdMs || 500));
        holdFill.style.width = `${(s.openPalm ? p : 0) * 100}%`;

        const list = [];
        if (!s.handCount) list.push('Show your hand in frame · more light helps');
        else if (s.tooFar) list.push('Move closer to the camera');
        else if (s.tooClose) list.push('Move back a little');
        if (s.handCount && !s.openPalm) list.push('Hold your palm flat toward the camera');
        if (s.openPalm && p < 1) list.push(`Keep holding… ${Math.round(s.holdMs || 0)}/${s.holdThresholdMs} ms`);
        if (s.openPalm && p >= 1) list.push('Open-palm hold ready');
        if (s.control === 'rotary') list.push('Move left/right to spin · pinch to launch');
        else list.push('Point at a wedge · pinch to confirm');
        tips.innerHTML = list.map((t) => `<li>${t}</li>`).join('');

        const ctx = canvas.getContext('2d');
        const w = canvas.width, h = canvas.height;
        const cx = w / 2, cy = h / 2, r = Math.min(w, h) * 0.4;
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(94,224,255,0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
        const n = 8;
        for (let i = 0; i < n; i++) {
          const a = (-90 + i * 360 / n) * Math.PI / 180;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          ctx.stroke();
        }
        if (d != null) {
          const a = d * Math.PI / 180;
          ctx.strokeStyle = 'rgba(120,255,170,0.95)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          ctx.stroke();
          ctx.fillStyle = 'rgba(120,255,170,1)';
          ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 4, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = 'rgba(94,224,255,0.9)';
        ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
      }

      const initial = api.getHandState?.();
      if (initial) paint(initial);
      api.onHandState?.(paint);
    }
  },

  media: {
    title: 'Media', icon: 'M',
    build(body, api) {
      const row = document.createElement('div');
      row.className = 'panel-row wrap';
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'audio/*,video/*';
      input.hidden = true;
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'small-btn';
      add.textContent = 'Open file';
      add.addEventListener('click', () => input.click());
      const name = document.createElement('span');
      name.className = 'media-name';
      name.textContent = 'Nothing loaded';
      row.append(add, input, name);

      const media = document.createElement('video');
      media.className = 'media-el';
      media.controls = true;
      media.playsInline = true;
      media.preload = 'metadata';
      let url = null;
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(file);
        media.src = url;
        name.textContent = file.name;
        media.play?.().catch(() => {});
      });
      api.onClose(() => {
        if (url) URL.revokeObjectURL(url);
        try { media.pause(); media.removeAttribute('src'); media.load(); } catch {}
      });
      body.append(row, media);
    }
  },

  draw: {
    title: 'Air Draw', icon: 'D',
    build(body, api) {
      const bar = document.createElement('div');
      bar.className = 'panel-row wrap';
      const colors = ['#5ee0ff', '#ffffff', '#53f0a6', '#ffd166', '#ff6a7a', '#b18cff'];
      let color = colors[0];
      let size = 4;
      const chips = [];
      for (const c of colors) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'color-chip';
        b.style.background = c;
        b.setAttribute('aria-label', `Color ${c}`);
        b.addEventListener('click', () => {
          color = c;
          for (const chip of chips) chip.classList.toggle('active', chip === b);
        });
        chips.push(b);
        bar.appendChild(b);
      }
      chips[0].classList.add('active');

      const sizeRange = document.createElement('input');
      sizeRange.type = 'range';
      sizeRange.min = '1';
      sizeRange.max = '14';
      sizeRange.value = String(size);
      sizeRange.className = 'draw-size';
      sizeRange.setAttribute('aria-label', 'Brush size');
      sizeRange.addEventListener('input', () => { size = Number(sizeRange.value); });

      const undo = document.createElement('button');
      undo.type = 'button'; undo.className = 'small-btn'; undo.textContent = 'Undo';
      const clear = document.createElement('button');
      clear.type = 'button'; clear.className = 'small-btn'; clear.textContent = 'Clear';
      const save = document.createElement('button');
      save.type = 'button'; save.className = 'small-btn'; save.textContent = 'Save';
      bar.append(sizeRange, undo, clear, save);

      const canvas = document.createElement('canvas');
      canvas.className = 'draw-canvas';
      canvas.width = 640;
      canvas.height = 420;
      const ctx = canvas.getContext('2d');
      const strokes = [];
      let current = null;
      let handDown = false;

      function redraw() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for (const st of strokes) {
          if (!st.points.length) continue;
          ctx.strokeStyle = st.color;
          ctx.lineWidth = st.size;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(st.points[0].x, st.points[0].y);
          for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i].x, st.points[i].y);
          ctx.stroke();
        }
      }
      function toCanvas(clientX, clientY) {
        const rect = canvas.getBoundingClientRect();
        return {
          x: (clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
          y: (clientY - rect.top) * (canvas.height / Math.max(1, rect.height))
        };
      }
      function start(pt) {
        current = { color, size, points: [pt] };
        strokes.push(current);
        redraw();
      }
      function move(pt) {
        if (!current) return;
        current.points.push(pt);
        redraw();
      }
      function end() { current = null; }

      canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture?.(e.pointerId);
        start(toCanvas(e.clientX, e.clientY));
      });
      canvas.addEventListener('pointermove', (e) => { if (current) move(toCanvas(e.clientX, e.clientY)); });
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);
      canvas.addEventListener('pointerleave', end);

      undo.addEventListener('click', () => { strokes.pop(); redraw(); });
      clear.addEventListener('click', () => { strokes.length = 0; redraw(); });
      save.addEventListener('click', () => {
        canvas.toBlob((blob) => {
          if (!blob) return;
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'bayu-drawing.png';
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }, 'image/png');
      });

      api.onHandFrame(({ x, y, pinch }) => {
        const pt = toCanvas(x, y);
        if (pinch) {
          if (!handDown) { handDown = true; start(pt); }
          else move(pt);
        } else {
          handDown = false;
          end();
        }
      });

      body.append(bar, canvas);
    }
  },

  game: {
    title: 'Balloon Pop', icon: 'G',
    build(body, api) {
      const head = document.createElement('div');
      head.className = 'panel-row';
      const scoreEl = document.createElement('span');
      scoreEl.className = 'game-score';
      scoreEl.textContent = 'Score 0';
      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'small-btn primary';
      startBtn.textContent = 'Start';
      head.append(scoreEl, startBtn);

      const canvas = document.createElement('canvas');
      canvas.className = 'game-canvas';
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      body.append(head, canvas);

      const colors = ['#5ee0ff', '#53f0a6', '#ffd166', '#ff6a7a', '#b18cff'];
      let balloons = [];
      let score = 0;
      let running = false;
      let raf = 0;
      let last = 0;
      let spawnAcc = 0;

      function spawn() {
        const r = 22 + Math.random() * 16;
        balloons.push({
          x: r + Math.random() * (canvas.width - r * 2),
          y: canvas.height + r,
          r,
          vy: -(28 + Math.random() * 40),
          sway: Math.random() * Math.PI * 2,
          color: colors[Math.floor(Math.random() * colors.length)]
        });
      }
      function toCanvas(clientX, clientY) {
        const rect = canvas.getBoundingClientRect();
        return {
          x: (clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
          y: (clientY - rect.top) * (canvas.height / Math.max(1, rect.height))
        };
      }
      function popAt(x, y) {
        for (let i = balloons.length - 1; i >= 0; i--) {
          const b = balloons[i];
          if (Math.hypot(x - b.x, y - b.y) <= b.r * 1.15) {
            balloons.splice(i, 1);
            score++;
            scoreEl.textContent = `Score ${score}`;
          }
        }
      }
      function loop(ts) {
        if (!running) return;
        const dt = Math.min(50, last ? ts - last : 16);
        last = ts;
        spawnAcc += dt;
        if (spawnAcc > 650) { spawnAcc = 0; spawn(); }
        for (const b of balloons) {
          b.y += b.vy * dt / 1000;
          b.sway += dt / 600;
        }
        balloons = balloons.filter((b) => b.y + b.r > 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for (const b of balloons) {
          const x = b.x + Math.sin(b.sway) * 10;
          ctx.fillStyle = b.color;
          ctx.beginPath();
          ctx.ellipse(x, b.y, b.r * 0.82, b.r, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.beginPath();
          ctx.moveTo(x, b.y + b.r);
          ctx.quadraticCurveTo(x + 6, b.y + b.r + 14, x, b.y + b.r + 26);
          ctx.stroke();
        }
        raf = requestAnimationFrame(loop);
      }
      function start() {
        running = true;
        startBtn.textContent = 'Stop';
        balloons = [];
        score = 0;
        scoreEl.textContent = 'Score 0';
        last = 0;
        spawnAcc = 0;
        for (let i = 0; i < 3; i++) spawn();
        raf = requestAnimationFrame(loop);
      }
      function stop() {
        running = false;
        startBtn.textContent = 'Start';
        cancelAnimationFrame(raf);
      }
      startBtn.addEventListener('click', () => { running ? stop() : start(); });
      canvas.addEventListener('pointerdown', (e) => {
        const p = toCanvas(e.clientX, e.clientY);
        popAt(p.x, p.y);
      });
      api.onHandFrame(({ x, y, pinchStart }) => {
        if (!running || !pinchStart) return;
        const p = toCanvas(x, y);
        popAt(p.x, p.y);
      });
      api.onClose(() => stop());
    }
  },

  themes: {
    title: 'Themes', icon: '🎨',
    build(body, api) {
      const toggles = [
        ['showSkeleton', 'Show hand skeleton', !!settings.get('showSkeleton')],
        ['sound', 'Sound effects', !!settings.get('sound')],
        ['leftHandMode', 'Left-hand mode', !!settings.get('leftHandMode')]
      ];
      const wrap = document.createElement('div');
      wrap.className = 'panel-stack';
      for (const [key, label, checked] of toggles) {
        const l = document.createElement('label');
        l.className = 'toggle';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.addEventListener('change', () => api.onChange?.(key, cb.checked));
        const span = document.createElement('span');
        span.textContent = label;
        l.append(cb, span);
        wrap.appendChild(l);
      }
      body.append(wrap);
      api.mountWallpaperUI?.();
    }
  },

  camera: {
    title: 'Camera', icon: '📷',
    build(body, api) {
      const info = document.createElement('div');
      info.className = 'panel-info';
      function paint() {
        const c = api.getCameraInfo?.();
        info.textContent = c
          ? `${c.facingMode}${c.mirrored ? ' · mirrored' : ''} · ${c.width}x${c.height}${c.frameRate ? ` @${Math.round(c.frameRate)}fps` : ''}`
          : 'Camera not started.';
      }
      paint();
      const row = document.createElement('div');
      row.className = 'panel-row wrap';
      const flip = document.createElement('button');
      flip.type = 'button'; flip.className = 'small-btn'; flip.textContent = 'Flip camera';
      flip.addEventListener('click', async () => { await api.flipCamera?.(); paint(); });
      const recenter = document.createElement('button');
      recenter.type = 'button'; recenter.className = 'small-btn'; recenter.textContent = 'Recenter view';
      recenter.addEventListener('click', () => api.recenter?.());
      const menu = document.createElement('button');
      menu.type = 'button'; menu.className = 'small-btn'; menu.textContent = 'More settings';
      menu.addEventListener('click', () => api.openSettings?.());
      const torch = document.createElement('button');
      torch.type = 'button'; torch.className = 'small-btn'; torch.textContent = 'Torch';
      torch.disabled = !api.getTorchSupport?.();
      torch.title = torch.disabled ? 'Torch not available on this camera' : 'Toggle flashlight';
      torch.addEventListener('click', async () => {
        const on = await api.toggleTorch?.();
        torch.classList.toggle('active', !!on);
        torch.textContent = on ? 'Torch on' : 'Torch';
      });
      const photo = document.createElement('button');
      photo.type = 'button'; photo.className = 'small-btn'; photo.textContent = 'Photo';
      photo.addEventListener('click', () => { api.capturePhoto?.(); });
      const record = document.createElement('button');
      record.type = 'button'; record.className = 'small-btn'; record.textContent = 'Record 8s';
      record.addEventListener('click', () => {
        api.toggleRecording?.();
        setTimeout(() => { record.textContent = api.isRecording?.() ? 'Stop' : 'Record 8s'; }, 80);
      });
      api.onClose(() => { if (api.isRecording?.()) api.stopRecording?.(); });
      row.append(flip, recenter, torch, photo, record, menu);
      body.append(info, row);
    }
  }
};

export const PANEL_IDS = Object.keys(PANELS);

export class PanelManager {
  constructor({
    container, onToast, onOpenSettings, onSettingChange,
    getCameraInfo, onFlipCamera, onRecenter,
    mountWallpaperUI, getHandState,
    capturePhoto, toggleRecording, stopRecording, isRecording,
    getTorchSupport, toggleTorch
  }) {
    this.container = container;
    this.onToast = onToast;
    this.onOpenSettings = onOpenSettings;
    this.onSettingChange = onSettingChange;
    this.getCameraInfo = getCameraInfo;
    this.onFlipCamera = onFlipCamera;
    this.onRecenter = onRecenter;
    this.mountWallpaperUI = mountWallpaperUI;
    this.getHandState = getHandState;
    this.capturePhoto = capturePhoto;
    this.toggleRecording = toggleRecording;
    this.stopRecording = stopRecording;
    this.isRecording = isRecording;
    this.getTorchSupport = getTorchSupport;
    this.toggleTorch = toggleTorch;
    this.handListeners = new Set();
    this.handHooks = new Map();

    this.entries = new Map();
    this.zTop = 10;
    this.view = { yaw: 0, pitch: 0, zoom: 1, w: window.innerWidth, h: window.innerHeight };
    this.deviceKind = 'laptop';
    this.maxPanels = 8;
    this.savedPos = {};
    this.savedOpen = [];
    this.restored = false;
    this.drag = null;
    this.hoverEl = null;
  }

  setDevice(deviceKind, maxPanels) {
    this.deviceKind = deviceKind === 'phone' ? 'phone' : 'laptop';
    this.maxPanels = Math.max(1, maxPanels || 8);
    const layout = settings.getLayout(this.deviceKind);
    this.savedPos = layout?.pos || {};
    this.savedOpen = Array.isArray(layout?.open) ? layout.open : [];
  }

  restore() {
    if (this.restored) return;
    this.restored = true;
    for (const id of this.savedOpen.slice(0, this.maxPanels)) this.open(id, { silent: true });
  }

  toggle(id) {
    if (this.entries.has(id)) this.close(id);
    else this.open(id);
  }

  open(id, { silent = false } = {}) {
    const def = PANELS[id];
    if (!def) {
      if (!silent) this.onToast?.(`${id} panel arrives next.`);
      return null;
    }
    const existing = this.entries.get(id);
    if (existing) { this.focus(id); return existing.el; }

    if (this.entries.size >= this.maxPanels) {
      const oldest = [...this.entries.values()].sort((a, b) => a.z - b.z)[0];
      if (oldest) {
        this.close(oldest.id);
        if (!silent) this.onToast?.(`Closed ${oldest.def.title} to make room.`);
      }
    }

    const el = document.createElement('article');
    el.className = 'panel';
    el.dataset.app = id;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', def.title);

    const head = document.createElement('header');
    head.className = 'panel-head';
    const title = document.createElement('span');
    title.className = 'panel-title';
    title.innerHTML = `<span class="panel-icon">${def.icon}</span> ${def.title}`;
    const actions = document.createElement('div');
    actions.className = 'panel-actions';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mini-btn';
    closeBtn.setAttribute('aria-label', `Close ${def.title}`);
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close(id));
    actions.appendChild(closeBtn);
    head.append(title, actions);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'panel-body';
    el.append(head, bodyEl);
    this.container.appendChild(el);

    const saved = this.savedPos[id];
    const idx = this.entries.size;
    const entry = {
      id, def, el, body: bodyEl,
      x: Number.isFinite(saved?.x) ? saved.x : ((idx % 3) - 1) * 52,
      y: Number.isFinite(saved?.y) ? saved.y : ((idx % 4) - 1.5) * 38,
      z: ++this.zTop,
      cleanups: []
    };
    this.entries.set(id, entry);
    el.style.zIndex = String(entry.z);
    this.position(entry);
    this.bindDrag(entry, head);

    const api = {
      toast: (m) => this.onToast?.(m),
      close: () => this.close(id),
      openSettings: () => this.onOpenSettings?.(),
      onChange: (k, v) => this.onSettingChange?.(k, v),
      getCameraInfo: () => this.getCameraInfo?.(),
      flipCamera: () => this.onFlipCamera?.(),
      recenter: () => this.onRecenter?.(),
      mountWallpaperUI: () => this.mountWallpaperUI?.(bodyEl),
      getHandState: () => this.getHandState?.(),
      capturePhoto: () => this.capturePhoto?.(),
      toggleRecording: () => this.toggleRecording?.(),
      stopRecording: () => this.stopRecording?.(),
      isRecording: () => this.isRecording?.() || false,
      getTorchSupport: () => this.getTorchSupport?.() || false,
      toggleTorch: () => this.toggleTorch?.(),
      onHandState: (fn) => {
        if (typeof fn !== 'function') return;
        this.handListeners.add(fn);
        entry.cleanups.push(() => this.handListeners.delete(fn));
      },
      onHandFrame: (fn) => {
        if (typeof fn !== 'function') return;
        this.handHooks.set(id, fn);
        entry.cleanups.push(() => this.handHooks.delete(id));
      },
      onClose: (fn) => { if (typeof fn === 'function') entry.cleanups.push(fn); }
    };
    try {
      def.build(bodyEl, api);
    } catch (err) {
      console.warn('panel build failed', id, err);
      bodyEl.textContent = 'This panel failed to load.';
    }

    this.saveLayout();
    if (!silent) this.focus(id);
    return el;
  }

  close(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    for (const fn of entry.cleanups) {
      try { fn(); } catch {}
    }
    entry.el.remove();
    this.entries.delete(id);
    if (this.hoverEl && entry.el.contains(this.hoverEl)) this.hoverEl = null;
    this.saveLayout();
  }

  closeTop() {
    if (!this.entries.size) return false;
    const top = [...this.entries.values()].sort((a, b) => b.z - a.z)[0];
    this.close(top.id);
    return true;
  }

  focus(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.z = ++this.zTop;
    entry.el.style.zIndex = String(entry.z);
  }

  bindDrag(entry, head) {
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target.closest('button, input, select, textarea, a, label')) return;
      this.focus(entry.id);
      const start = { px: e.clientX, py: e.clientY, x: entry.x, y: entry.y };
      let moved = false;
      const move = (ev) => {
        const zoom = this.view.zoom || 1;
        const maxX = (this.view.w / 2) / zoom;
        const maxY = (this.view.h / 2) / zoom;
        entry.x = clamp(start.x + (ev.clientX - start.px) / zoom, -maxX, maxX);
        entry.y = clamp(start.y + (ev.clientY - start.py) / zoom, -maxY, maxY);
        moved = true;
        this.position(entry);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (moved) this.saveLayout();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      e.preventDefault();
    });
  }

  update(view) {
    this.view = { ...this.view, ...view };
    if (!this.entries.size) return;
    for (const entry of this.entries.values()) this.position(entry);
  }

  position(entry) {
    const { yaw, pitch, zoom, w, h } = this.view;
    const cx = w / 2 + (entry.x - yaw * w * 0.35) * zoom;
    const cy = h / 2 + (entry.y - pitch * h * 0.45) * zoom;
    entry.el.style.left = `${cx}px`;
    entry.el.style.top = `${cy}px`;
    entry.el.style.transform = `translate(-50%, -50%) scale(${zoom})`;
  }

  updateHandState(state) {
    if (!this.handListeners.size) return;
    for (const fn of this.handListeners) {
      try { fn(state); } catch {}
    }
  }

  saveLayout() {
    const pos = { ...this.savedPos };
    for (const entry of this.entries.values()) pos[entry.id] = { x: Math.round(entry.x), y: Math.round(entry.y) };
    this.savedPos = pos;
    const open = [...this.entries.keys()];
    this.savedOpen = open;
    settings.setLayout(this.deviceKind, { open, pos });
  }

  /* Hand cursor: hover highlight + pinch-to-click on panel controls. */
  handFrame({ cursor, pinchStart, pinch }) {
    const now = performance.now();
    if (!cursor) { this.setHover(null); return; }
    const x = clamp(cursor.x, 0, 1) * this.view.w;
    const y = clamp(cursor.y, 0, 1) * this.view.h;

    // Panel hooks (drawing, game) need every frame, not just on pinch.
    if (this.handHooks.size) {
      for (const fn of this.handHooks.values()) {
        try { fn({ x, y, pinch: !!pinch, pinchStart: !!pinchStart }); } catch {}
      }
    }

    if (!pinchStart && now - (this._lastHandMs || 0) < 90) return;
    this._lastHandMs = now;
    const hit = document.elementFromPoint ? document.elementFromPoint(x, y) : null;
    const target = hit?.closest?.('.panel button, .panel input, .panel select, .panel textarea, .panel a, .panel label') || null;
    this.setHover(target);
    if (pinchStart && target) {
      if (target.matches('input, textarea, select')) target.focus();
      else target.click();
    }
  }

  setHover(target) {
    if (this.hoverEl === target) return;
    if (this.hoverEl) this.hoverEl.classList.remove('hand-hover');
    this.hoverEl = target;
    if (this.hoverEl) this.hoverEl.classList.add('hand-hover');
  }
}
