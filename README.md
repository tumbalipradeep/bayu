<p align="center">
  <img src="web/assets/icons/logo-darkbg.png" alt="Bayu logo" width="120">
</p>

# Bayu

**Bayu** is a browser mixed-reality workspace you control with your hands. It uses your camera for passthrough, tracks your hands, and puts floating panels in front of you — a "VR without VR" that runs on a phone or laptop with no extra hardware.

> Status: **Feature-complete** through stage (f). All planned must-have features are implemented.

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

## Stage (b) — what works now

- Camera passthrough (back/front/webcam selection, permission handling) + one-tap front/back flip button
- Device auto-detect + Lite/High default + manual override
- Mirrored webcam on laptop; natural back-camera view on phone
- One-tap camera flip button (front/back), remembered between sessions
- Phone motion-sensor look-around (permission-gated) + laptop mouse/keyboard look-around
- Stand mode: auto on front camera (phone) to keep panels fixed; manual toggle in Settings
- Hand tracking: MediaPipe Hand Landmarker (self-hosted) with **GPU delegate + automatic CPU fallback**
- Detection runs at throttled rate (Lite ~15fps, High ~24fps) while camera/render stays full-rate
- Rust/WASM gesture engine (`gestures/`, prebuilt in `web/wasm/`) with JS fallback
- Gestures detected: `point`, `pinch/start/hold/end`, `open_palm`, `open_palm_hold` (palm center/size), `fist`, `swipe_left/right`, `two_hand_pinch`
- Gesture priority + cooldown/debounce to avoid accidental triggers
- Mirrored-camera consistency: landmark X and left/right labels are flipped for mirrored views
- On-screen hand skeleton + cursor + gesture label; debug overlay shows FPS, inference ms, engine/delegate, hands, gesture
- Recenter, Settings, Space background toggle, PWA manifest + service worker
- Keyboard shortcuts: `M` menu, `R` recenter, `H` skeleton toggle, `S` screenshot, `Space` app-disc (ignored while typing), `Esc` close

### How to test stage (b)

**Laptop:**
1. `cd web && python3 -m http.server 8080`, open `http://localhost:8080`.
2. Click *Start camera*, allow webcam. Confirm video is mirrored and status shows `Camera live`.
3. Hold one hand up. Confirm skeleton/cursor appears, handedness label matches your real hand, and gesture label changes (`point`, `pinch`, `open_palm`, `fist`).
4. Open Menu → enable *Debug overlay*. Confirm it shows `engine: wasm` (or js-fallback), `delegate: GPU/CPU`, inference ms, FPS, and current gesture.
5. Move hand: cursor should track smoothly (not jumpy). Pinch thumb+index; make a fist; hold open palm still ~0.5s (watch `open_palm_hold` in debug). Confirm camera stays smooth while inference runs.
6. Switch camera/mode in Settings; press `H` to hide/show skeleton; `R` recenter.

**Phone:**
1. Open the GitHub Pages HTTPS URL (or local HTTPS) on your phone.
2. Tap *Start camera*, allow camera/motion. Confirm back camera is NOT mirrored and Lite mode is default.
3. Hold your hand in view (good light). Confirm skeleton/cursor tracks and gesture indicator updates.
4. Open Menu → enable *Debug overlay*. Confirm inference ms and FPS are shown (Lite throttles detection; camera should remain smooth).
5. Try gestures: point (index only), pinch (thumb+index), open palm, fist, hold open palm still ~0.5s (debug shows `open_palm_hold`). Try front camera too (should mirror and labels should still match your real hand).
6. Confirm touch/menu still works if hand tracking is unavailable/blocked.

## Stage (c) — app disc

- Spell-circle inspired disc: layered concentric rings with original generated rune glyphs and tick marks, rotating at different speeds/directions
- Opens on **open-palm hold** (~0.5s) and **locks** at the palm position (it does not follow your hand afterwards)
- **Direction select:** the angle from the disc center to your index fingertip highlights the nearest icon (whole wedge is a target, with a center dead zone)
- **Magnetic hysteresis:** the highlight stays on the current icon until the fingertip is clearly inside another wedge
- Confirm by **pinch** (anywhere while an icon is highlighted) or **dwell** (~0.5s, shown as a filling arc around the icon)
- Two-hand use: one open palm holds the disc, the other hand points
- First ring shows up to 8 large icons; extra apps are on a second page (swipe left/right or the ‹ › buttons)
- Stays open while a hand is near; closes after ~1s if tracking drops. **Fist** or the center button also closes it
- Opening draws the circle, expands the rings, then staggers the icons in; closing reverses quickly
- Cyan/white sparks, fingertip glow/trail, and a flare+pulse on launch (particles capped; pre-rendered ring textures; no blur in Low)
- Touch/mouse fallback: click any icon; Settings opens the menu
- **Rotary mode (default on phones):** the top icon is selected and shown large; move your hand left/right to spin one step (eased, with tick feedback). Pinch or a second open-palm hold (~0.5s) launches it.
- **Point mode** (Settings → Disc control): steadier pointer (index tip + MCP), larger center dead zone, wider hysteresis, and the highlight is frozen from ~150ms before a pinch.
- **Gesture sensitivity** (Settings): High = 300ms hold / 2 fingers, Normal = 500ms / 3, Low = 750ms / 4 (plus cooldowns).
- **Disc practice** panel (Settings → Disc practice): live gesture, angle, hand distance (too far/close/out of frame), hold progress, and tips.
- Haptics + soft tick/select sounds (Settings toggles).
- Settings → **Disc effects** (Auto/Low/High) and **Disc debug** (wedge boundaries + angle)

### How to test stage (c)

**Laptop:** start camera, hold an open palm still ~0.5s → disc appears and stays put even if you move that hand. Point your index finger around the ring: the nearest icon highlights and the arc fills; hold ~0.5s or pinch to launch. Make a fist to close. Try `Space` and ◉ too. Enable Settings → Disc debug to see wedges and the angle.

**Phone:** same in good light, or tap ◉. Use the ‹ › buttons (or a quick sideways flick) for page 2. Touch an icon to select, tap outside to close. Try Effects Low/High and compare smoothness.

## Stage (d) — floating panels

- Floating, draggable glass panels anchored in the look-around space (parallax with yaw/pitch, scale with zoom)
- Panels: Notes, To-do, Pomodoro, Clock & Weather, Calculator, Browser & Links, Themes, Camera controls
- Open from the app disc, the HUD ◉ button, or `Space`; close with ✕ or `Esc`
- Layout per device profile: open panels and positions are remembered (phone vs laptop)
- Panel cap by performance mode (Lite 6, High 8); the least-recently-focused panel closes to make room
- Hand control: cursor highlights panel controls; **pinch** taps them (mouse/touch always works)
- Weather uses Open-Meteo with geolocation, falling back to the city saved in Settings
- Notes/To-do/Links persist in `localStorage`
- **Wallpapers** (Themes panel or Settings → Wallpaper): Camera, Space, 8 original built-ins (gradients + 2 animated particle styles), and your own images/videos. Uploaded images are resized (max 1280px), compressed, and stored in IndexedDB; multiple wallpapers can be saved and deleted. Selection is per device (phone/laptop).
- Dim and blur sliders (blur capped/off by default in Lite), optional parallax, optional camera picture-in-picture.
- Video wallpapers are High mode only. "From room" captures a still from the camera.
- The camera stream and hand tracking keep running behind the wallpaper.
- Media player (local audio/video), Air Draw (mouse/touch or pinch), and the balloon game (tap or pinch to pop)

### How to test stage (d)

**Laptop:** start camera → press `Space` → open Notes and Calculator. Type a note, reload the page, reopen Notes (text persists). Drag panels by their header. Pinch over a calculator key with your hand to press it. `Esc` closes the top panel.

**Phone:** tap ◉ → open To-do, add a task, tap outside to close. Reopen To-do to confirm it persisted. Try Clock & Weather (allow location, or set a city in Settings). Pinch a panel control with your hand if tracking is available.

**Wallpaper test:** Themes → pick a built-in, then Add photo (gallery), adjust Dim/Blur, enable Parallax and Camera PiP. Delete a saved wallpaper. Switch device profile (Phone/Laptop) and confirm the selection is remembered separately.

## Troubleshooting

- A red startup panel appears on screen if a module fails to load or the app does not finish booting; it includes the failing file/URL.
- Settings → **Self-test** reports: service worker cache/control, WASM engine, MediaPipe model, delegate (GPU/CPU), camera, and first hand detection.
- If the wasm engine is missing, re-run `wasm-pack build --target web --out-dir ../web/wasm --release` in `gestures/` and make sure `web/wasm/` is committed (delete the generated `web/wasm/.gitignore`, which otherwise excludes it from git).

## Stage (e) — capture tools and tutorial

- Photo capture (`S` key or Camera panel → Photo): composites camera + world + hand overlay with a Bayu watermark, then shares (Web Share) or downloads.
- Short video capture (Camera panel → Record 8s): records the same composite with `MediaRecorder` (webm), auto-stops at 8s.
- First-run gesture tutorial panel (open palm → pinch → point) with live step detection; also in Settings → Gesture tutorial. Skip marks it done.
- `hasOnboarded` is saved so the tutorial does not auto-open again.

### How to test stage (e)

**Laptop:** start camera → hold a hand up → press `S` (a PNG downloads). Open the Camera panel → Record 8s → move your hand → stop or wait. On first run, the tutorial opens; follow the three steps or Skip.
**Phone:** Camera panel → Photo (share sheet appears if supported) → Record 8s. Finish or skip the tutorial; reload and confirm it does not auto-open again.

## Stage (f) — polish and phone extras

- Camera panel **Torch** button (only enabled when the camera track supports it; phones).
- Pomodoro **Focus sound**: soft looping filtered noise via WebAudio, with a toggle.
- Clock panel **compass heading** on phones with orientation sensors (degrades to `--`).
- Capture errors are surfaced as toasts instead of unhandled rejections.

### How to test stage (f)

**Phone:** Camera panel → Torch (on a phone with a flash). Clock panel → rotate the phone and watch the heading. Pomodoro → Focus sound on/off.
**Laptop:** Torch is disabled; Focus sound works; heading stays `--` (no sensor).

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

## Third-party notices

- **MediaPipe Tasks Vision / Hand Landmarker** (Google) — Apache License 2.0. Used for on-device hand landmark detection. Model/runtime assets are vendored under `web/assets/mediapipe/` for offline use. See https://developers.google.com/mediapipe and the Apache 2.0 license: https://www.apache.org/licenses/LICENSE-2.0
- **Three.js** (when enabled in later stages) — MIT License.

## License

MIT — see [LICENSE](LICENSE).
