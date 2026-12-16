<p align="center">
  <img src="web/assets/icons/logo-darkbg.png" alt="Bayu logo" width="120">
</p>

# Bayu

**Bayu** is a browser mixed-reality workspace you control with your hands. It uses your camera for passthrough, tracks your hands, and puts floating panels in front of you — a "VR without VR" that runs on a phone or laptop with no extra hardware.

> Status: **Stage (a) complete** (camera + PWA shell). Hand tracking, gestures, and floating panels are built in the next stages.

## Features (planned / in progress)

**Must-have (target):**
- Floating panels: Notes, To-do, Pomodoro, Clock & Weather, Link opener, Local media player, Calculator
- Air draw over the camera view (colors, undo, clear)
- Camera tools: photo/short video with Bayu watermark + share/download
- Gesture-controlled mini game (balloon pop) with score
- Themes/wallpapers + Space background mode
- Layout saving (separate profiles for phone and laptop)
- Onboarding with a 20-second gesture tutorial
- Settings: Lite/High mode, left-hand mode, sound, hand skeleton, camera selection

**Nice to have (later):** voice commands, ambient focus sounds, phone-only compass/level/flashlight.

## Devices

| | Phone (Android / iOS browser) | Laptop (Chrome/Edge/Firefox/Safari) |
|---|---|---|
| Camera | Back camera default (front optional) | Webcam (mirrored) |
| Look around | Device motion sensors | Mouse-drag / trackpad, Arrow keys or WASD, scroll to zoom |
| Performance | **Lite** mode default (lower res/fps) | **High** mode default |
| Fallback | Touch works for every action | Mouse + keyboard works for every action |

Bayu auto-detects device and picks sensible defaults. You can override device, performance mode, and camera in Settings.

## Run it (local)

Camera access requires a secure context (**HTTPS** or `localhost`).

```bash
# from the repo root
cd web
python3 -m http.server 8080
```

Then open:
- Laptop: `http://localhost:8080`
- Phone (same Wi‑Fi): `http://<your-laptop-ip>:8080` (camera may require HTTPS on some mobile browsers; GitHub Pages is the easiest HTTPS option)

## Deploy to GitHub Pages

1. Push this repo to GitHub.
2. In **Settings → Pages**, set Source to **Deploy from a branch**.
3. Select your branch and set folder to **`/web`**.
4. Save. Your site will be available at `https://<user>.github.io/<repo>/`.

The service worker and manifest use relative paths, so it works under the repo subpath.

## Install as a PWA

- **Phone (Chrome/Android):** open the site → browser menu → *Add to Home screen* / *Install app*.
- **Laptop (Chrome/Edge):** open the site → install icon in the address bar → *Install*.

After the first load, the app shell works offline (camera/hand tracking need the device; weather needs network).

## Stage (a) — what works now

- Camera passthrough (back/front/webcam selection, permission handling)
- Device auto-detect + Lite/High default + manual override
- Mirrored webcam on laptop; natural back-camera view on phone
- Phone motion-sensor look-around (permission-gated) + laptop mouse/keyboard look-around
- Recenter, Settings, Debug overlay (FPS/frame/camera/view), Space background toggle
- PWA manifest + service worker + icons generated from `logo.png`
- Keyboard shortcuts: `M` menu, `R` recenter, `H` skeleton toggle, `S` screenshot (stage d), `Esc` close

### How to test stage (a)

**Laptop:**
1. `cd web && python3 -m http.server 8080`, open `http://localhost:8080`.
2. Click *Start camera*, allow webcam. Confirm video appears mirrored.
3. Drag to look around, scroll to zoom, press `R` to recenter. Press `M` to open menu.
4. In Settings, switch Background to *Space*, toggle Debug overlay, switch Performance mode, change camera, then *Apply*.
5. Confirm the status pill shows `Camera live` and the debug overlay shows FPS/camera info.

**Phone:**
1. Open the GitHub Pages URL (HTTPS) on your phone.
2. Tap *Start camera*, allow camera (and motion if prompted). Confirm back camera shows (not mirrored).
3. Move the phone gently — the placeholder panel/view should respond (motion). Use touch for menu/buttons.
4. Open Settings: switch to front camera + Apply (should mirror), toggle Space background, confirm Lite mode is default.
5. Add to Home Screen, reopen, then toggle airplane mode and reopen — the shell should load offline.

## Tech

- UI: HTML + CSS + vanilla JS (ES modules)
- 3D/panels: Three.js (stage c+) with canvas-textured panels for WebXR compatibility
- Hand tracking: MediaPipe Hand Landmarker (self-hosted for offline, stage b)
- Gesture engine: Rust → WebAssembly (`wasm-pack` + `wasm-bindgen`) (stage b)
- PWA: manifest + service worker

## Build the Rust gesture engine (stage b+)

Prereqs: Rust toolchain + `wasm-pack`.

```bash
# install (once)
curl https://sh.rustup.rs -sSf | sh
cargo install wasm-pack

# build
cd gestures
wasm-pack build --target web --out-dir ../web/wasm --release
```

The repo will include a prebuilt `web/wasm/` bundle so GitHub Pages works with no build step.

## Project structure

```text
/web        app (index.html, css, js modules, assets, manifest, sw, wasm)
/gestures   Rust gesture crate (stage b)
/docs       screenshots / demo GIF
```

## Notes

- **Privacy:** camera frames are processed locally in your browser. No video is uploaded.
- **Weather:** uses [Open-Meteo](https://open-meteo.com/) (geolocation; optional manual city fallback). Open-Meteo's free API is for **non-commercial use** — review their terms before any commercial deployment.
- **Browser support:** best in Chromium-based browsers. Safari/Firefox supported for core camera/UI; some features (WebXR, certain codecs) vary by browser.

## License

MIT — see [LICENSE](LICENSE).
