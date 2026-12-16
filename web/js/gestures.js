/**
 * Gesture bridge: uses Rust/WASM engine when available, else JS fallback.
 * Input frame: { t_ms, width, height, mirrored, hands: [{label, landmarks:[[x,y,z],...21]}] }
 * Output: { hands, gestures, primary, cursor, engine }
 */
let wasm = null;
let engine = null;

export async function initGestureEngine() {
  try {
    const mod = await import('../wasm/bayu_gestures.js');
    await mod.default(); // init wasm
    engine = new mod.GestureEngine();
    wasm = mod;
    return { ok: true, engine: 'wasm' };
  } catch (err) {
    console.warn('Bayu WASM gesture engine unavailable, using JS fallback:', err);
    engine = createJsFallback();
    return { ok: true, engine: 'js-fallback', error: String(err?.message || err) };
  }
}

export function resetGestureEngine() {
  try { engine?.reset?.(); } catch {}
}

export function processFrame(frame) {
  if (!engine) return { hands: [], gestures: [], primary: null, cursor: null, engine: 'none' };
  try {
    if (wasm && engine.process) {
      const out = JSON.parse(engine.process(JSON.stringify(frame)));
      out.engine = 'wasm';
      return out;
    }
    const out = engine.process(frame);
    out.engine = 'js-fallback';
    return out;
  } catch (err) {
    console.warn('gesture process error', err);
    return { hands: [], gestures: [], primary: null, cursor: null, engine: 'error' };
  }
}

/* ---------- JS fallback (minimal, keeps app usable without WASM) ---------- */
function createJsFallback() {
  const state = { hands: {}, lastSwipe: -10000, lastOpen: -10000, lastFist: -10000, lastDiscrete: -10000 };
  const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,(a.z||0)-(b.z||0));
  const lerp = (a,b,t) => ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:(a.z||0)+((b.z||0)-(a.z||0))*t});
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const norm = (p, mirrored) => ({x: clamp01(mirrored ? 1-p[0] : p[0]), y: clamp01(p[1]), z: p[2]||0});
  const ext = (pts, tip,pip,mcp) => dist(pts[tip],pts[0]) > dist(pts[pip],pts[0])*1.05 && dist(pts[pip],pts[0]) > dist(pts[mcp],pts[0])*0.95;
  const curled = (pts, tip,pip) => dist(pts[tip],pts[0]) < dist(pts[pip],pts[0]) * 0.92;
  function process(frame) {
    const hands = [];
    const gestures = [];
    let cursor = null;
    let pinchPoints = [];
    let openHold = false;
    let fistFired = false;
    const seen = [];
    for (let i=0;i<(frame.hands||[]).length;i++) {
      const h = frame.hands[i];
      if (!h.landmarks || h.landmarks.length !== 21) continue;
      const pts = h.landmarks.map(p => norm(p, frame.mirrored));
      let label = (h.label||'').toLowerCase().includes('left') ? 'Left' : (h.label||'').toLowerCase().includes('right') ? 'Right' : (i===0?'Right':'Left');
      // MediaPipe assumes a mirrored input; the camera frame is raw, so always swap once.
      label = label === 'Left' ? 'Right' : 'Left';
      seen.push(label);
      const prev = state.hands[label] || { smooth: pts, cursor: pts[8], pinch:false, pinchStart:frame.t_ms, swipeRefX: pts[0].x, swipeRefMs: frame.t_ms, openSince:-1, openArmed:true, fistSince:-1, fistArmed:true };
      const smooth = pts.map((p,idx) => lerp(prev.smooth[idx]||p, p, 0.35));
      const indexExt = ext(smooth,8,6,5), middleExt=ext(smooth,12,10,9), ringExt=ext(smooth,16,14,13), pinkyExt=ext(smooth,20,18,17);
      const indexCurled = curled(smooth,8,6), middleCurled=curled(smooth,12,10), ringCurled=curled(smooth,16,14), pinkyCurled=curled(smooth,20,18);
      const thumbExt = dist(smooth[4],smooth[17]) > dist(smooth[3],smooth[17])*1.05;
      const thumbCurled = dist(smooth[4],smooth[9]) < dist(smooth[2],smooth[9])*1.1;
      const psize = Math.max(0.02, dist(smooth[0], smooth[9]));
      const pinchDist = dist(smooth[4], smooth[8]);
      const wasPinch = prev.pinch;
      let pinch = prev.pinch;
      let pinchStart = prev.pinchStart;
      if (!pinch && pinchDist < psize*0.38) { pinch = true; pinchStart = frame.t_ms; }
      else if (pinch && pinchDist > psize*0.52) { pinch = false; }
      const pointing = indexExt && !middleExt && !ringExt && !pinkyExt && !pinch;
      const openPalm = indexExt && middleExt && ringExt && pinkyExt && thumbExt && !pinch && pinchDist > psize*0.55;
      const fist = indexCurled && middleCurled && ringCurled && pinkyCurled && thumbCurled && !pinch;
      let openSince = prev.openSince, openArmed = prev.openArmed, fistSince = prev.fistSince, fistArmed = prev.fistArmed;
      if (openPalm) {
        if (openSince < 0) openSince = frame.t_ms;
        if (frame.t_ms-openSince >= 500 && openArmed && frame.t_ms-state.lastDiscrete>700 && frame.t_ms-state.lastOpen>1200) { openHold=true; openArmed=false; state.lastOpen=frame.t_ms; state.lastDiscrete=frame.t_ms; }
      } else { openSince=-1; openArmed=true; }
      if (fist) {
        if (fistSince < 0) fistSince = frame.t_ms;
        if (frame.t_ms-fistSince >= 120 && fistArmed && frame.t_ms-state.lastDiscrete>500 && frame.t_ms-state.lastFist>800) { fistFired=true; fistArmed=false; state.lastFist=frame.t_ms; state.lastDiscrete=frame.t_ms; }
      } else { fistSince=-1; fistArmed=true; }
      const rawCursor = pointing ? smooth[8] : {x:(smooth[4].x+smooth[8].x)/2, y:(smooth[4].y+smooth[8].y)/2, z:(smooth[4].z+smooth[8].z)/2};
      const cur = lerp(prev.cursor||rawCursor, rawCursor, 0.45);
      let swipeRefX = prev.swipeRefX, swipeRefMs = prev.swipeRefMs;
      if (frame.t_ms - swipeRefMs > 250) { swipeRefX = smooth[0].x; swipeRefMs = frame.t_ms; }
      let swipe = null;
      const dx = smooth[0].x - swipeRefX, dt = frame.t_ms - swipeRefMs;
      if (openPalm && dt>80 && dt<400 && Math.abs(dx)>0.18 && frame.t_ms-state.lastSwipe>900 && frame.t_ms-state.lastDiscrete>700 && !openHold) {
        swipe = dx>0 ? 'swipe_right':'swipe_left'; state.lastSwipe=frame.t_ms; state.lastDiscrete=frame.t_ms; swipeRefX=smooth[0].x; swipeRefMs=frame.t_ms;
      }
      state.hands[label] = { smooth, cursor: cur, pinch, pinchStart, swipeRefX, swipeRefMs, openSince, openArmed, fistSince, fistArmed };
      if (pinch) { pinchPoints.push(cur); gestures.push(wasPinch ? (frame.t_ms-pinchStart>250?'pinch_hold':'pinch') : 'pinch_start'); }
      else if (wasPinch) gestures.push('pinch_end');
      else if (pointing) gestures.push('point');
      else if (openPalm) gestures.push('open_palm');
      else if (fist) gestures.push('fist');
      if (swipe) gestures.push(swipe);
      if (!cursor || label==='Right') cursor = [cur.x, cur.y, cur.z];
      const palm = {x:(smooth[0].x+smooth[5].x+smooth[9].x+smooth[13].x+smooth[17].x)/5, y:(smooth[0].y+smooth[5].y+smooth[9].y+smooth[13].y+smooth[17].y)/5};
      hands.push({ label, cursor:[cur.x,cur.y,cur.z], pinch, pinchStrength: clamp01(1-(pinchDist/(psize*0.75))), pointing, openPalm, fist, palmCenter:[palm.x,palm.y], palmSize:psize, swipe });
    }
    for (const k of Object.keys(state.hands)) if (!seen.includes(k)) delete state.hands[k];
    if (hands.filter(h=>h.pinch).length >= 2) {
      gestures.push('two_hand_pinch');
      if (pinchPoints.length>=2) cursor = [(pinchPoints[0].x+pinchPoints[1].x)/2,(pinchPoints[0].y+pinchPoints[1].y)/2, Math.hypot(pinchPoints[0].x-pinchPoints[1].x,pinchPoints[0].y-pinchPoints[1].y)];
    }
    if (openHold) gestures.push('open_palm_hold');
    if (fistFired) gestures.push('fist_gesture');
    const priority = ["fist_gesture","two_hand_pinch","pinch_hold","pinch_start","pinch_end","open_palm_hold","swipe_left","swipe_right","pinch","point","open_palm","fist"];
    const primary = priority.find(p => gestures.includes(p)) || gestures[0] || null;
    return { hands, gestures, primary, cursor };
  }
  return { process, reset() { state.hands={}; } };
}
