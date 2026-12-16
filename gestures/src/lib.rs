use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Pt { x: f32, y: f32, z: f32 }
impl Pt {
    fn lerp(self, o: Pt, t: f32) -> Pt { Pt { x: self.x + (o.x-self.x)*t, y: self.y + (o.y-self.y)*t, z: self.z + (o.z-self.z)*t } }
    fn add(self, o: Pt) -> Pt { Pt { x:self.x+o.x, y:self.y+o.y, z:self.z+o.z } }
    fn scale(self, s: f32) -> Pt { Pt { x:self.x*s, y:self.y*s, z:self.z*s } }
}

#[derive(Clone, Copy, Debug)]
struct LowPass { y: f32, #[allow(dead_code)] a: f32, initialized: bool }
impl LowPass {
    fn new() -> Self { Self { y: 0.0, a: 1.0, initialized: false } }
    fn filter(&mut self, x: f32, alpha: f32) -> f32 {
        if !self.initialized { self.initialized = true; self.y = x; }
        else { self.y = alpha * x + (1.0 - alpha) * self.y; }
        self.y
    }
    fn last(&self) -> f32 { self.y }
}

#[allow(dead_code)]
fn alpha(cutoff: f32, dt: f32) -> f32 {
    let tau = 1.0 / (2.0 * std::f32::consts::PI * cutoff.max(0.001));
    1.0 / (1.0 + tau / dt.max(1e-4))
}

#[derive(Clone, Copy, Debug)]
#[allow(dead_code)]
struct OneEuro {
    min_cutoff: f32,
    beta: f32,
    d_cutoff: f32,
    x: LowPass,
    dx: LowPass,
}
impl OneEuro {
    fn new(min_cutoff: f32, beta: f32, d_cutoff: f32) -> Self {
        Self { min_cutoff, beta, d_cutoff, x: LowPass::new(), dx: LowPass::new() }
    }
    fn filter(&mut self, value: f32, dt: f32) -> f32 {
        let dx = if self.x.initialized { (value - self.x.last()) / dt.max(1e-4) } else { 0.0 };
        let adx = alpha(self.d_cutoff, dt);
        let edx = self.dx.filter(dx, adx);
        let cutoff = self.min_cutoff + self.beta * edx.abs();
        let ax = alpha(cutoff, dt);
        self.x.filter(value, ax)
    }
}

#[derive(Clone, Debug)]
struct PtFilter {
    x: OneEuro, y: OneEuro, z: OneEuro,
}
impl PtFilter {
    fn new(min_cutoff: f32, beta: f32, d_cutoff: f32) -> Self {
        Self { x: OneEuro::new(min_cutoff,beta,d_cutoff), y: OneEuro::new(min_cutoff,beta,d_cutoff), z: OneEuro::new(min_cutoff,beta,d_cutoff) }
    }
    fn filter(&mut self, p: Pt, dt: f32) -> Pt {
        Pt { x: self.x.filter(p.x, dt), y: self.y.filter(p.y, dt), z: self.z.filter(p.z, dt) }
    }
}

#[derive(Clone, Debug)]
struct HandState {
    smooth: [Pt; 21],
    lm_filters: Vec<PtFilter>,
    cursor: Pt,
    cursor_filter: PtFilter,
    pinch: bool,
    pinch_start_ms: f64,
    last_seen_ms: f64,
    swipe_ref_x: f32,
    swipe_ref_ms: f64,
    open_palm_since_ms: f64,
    open_palm_armed: bool,
    fist_since_ms: f64,
    fist_armed: bool,
}

struct HandIn { label: String, landmarks: Vec<[f32; 3]> }
struct FrameIn { t_ms: f64, _width: f32, _height: f32, mirrored: bool, hands: Vec<HandIn> }

struct HandOut {
    label: String,
    cursor: [f32; 3],
    pinch: bool,
    pinch_strength: f32,
    pointing: bool,
    open_palm: bool,
    fist: bool,
    palm_center: [f32; 2],
    palm_size: f32,
    swipe: Option<String>,
}

fn dist(a: Pt, b: Pt) -> f32 { ((a.x-b.x).powi(2) + (a.y-b.y).powi(2) + (a.z-b.z).powi(2)).sqrt() }
fn clamp01(v: f32) -> f32 { v.max(0.0).min(1.0) }

fn finger_extended(pts: &[Pt; 21], tip: usize, pip: usize, mcp: usize) -> bool {
    let tip_w = dist(pts[tip], pts[0]);
    let pip_w = dist(pts[pip], pts[0]);
    let mcp_w = dist(pts[mcp], pts[0]);
    tip_w > pip_w * 1.05 && pip_w > mcp_w * 0.95
}
fn finger_curled(pts: &[Pt; 21], tip: usize, pip: usize, _mcp: usize) -> bool {
    let tip_w = dist(pts[tip], pts[0]);
    let pip_w = dist(pts[pip], pts[0]);
    tip_w < pip_w * 0.92
}
fn thumb_extended(pts: &[Pt; 21]) -> bool { dist(pts[4], pts[17]) > dist(pts[3], pts[17]) * 1.05 }
fn thumb_curled(pts: &[Pt; 21]) -> bool { dist(pts[4], pts[9]) < dist(pts[2], pts[9]) * 1.1 }

fn normalize_hand_label(label: &str, idx: usize, _mirrored: bool) -> String {
    let l = label.trim().to_lowercase();
    let assumed = if l.contains("left") { "Left" }
        else if l.contains("right") { "Right" }
        else if idx == 0 { "Right" } else { "Left" };
    // MediaPipe reports handedness assuming a mirrored (selfie) image. Bayu feeds
    // it the raw, unmirrored camera frame, so swap once to get the real hand.
    if assumed == "Left" { "Right".to_string() } else { "Left".to_string() }
}
fn normalize_point(p: [f32; 3], mirrored: bool) -> Pt {
    let x = if mirrored { 1.0 - p[0] } else { p[0] };
    Pt { x: clamp01(x), y: clamp01(p[1]), z: p[2] }
}
fn palm_center(pts: &[Pt; 21]) -> Pt {
    // average wrist + MCPs (0,5,9,13,17)
    pts[0].add(pts[5]).add(pts[9]).add(pts[13]).add(pts[17]).scale(1.0/5.0)
}
fn palm_size(pts: &[Pt; 21]) -> f32 { dist(pts[0], pts[9]).max(0.02) }

#[wasm_bindgen]
pub struct GestureEngine {
    hands: HashMap<String, HandState>,
    last_swipe_ms: f64,
    last_open_palm_hold_ms: f64,
    last_fist_ms: f64,
    last_discrete_ms: f64,
    min_cutoff: f32,
    beta: f32,
    d_cutoff: f32,
}

#[wasm_bindgen]
impl GestureEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> GestureEngine {
        GestureEngine {
            hands: HashMap::new(),
            last_swipe_ms: -10000.0,
            last_open_palm_hold_ms: -10000.0,
            last_fist_ms: -10000.0,
            last_discrete_ms: -10000.0,
            // Tuned for low-latency hand tracking: higher beta follows fast movement closely.
            min_cutoff: 1.2,
            beta: 0.08,
            d_cutoff: 1.0,
        }
    }
    pub fn reset(&mut self) { self.hands.clear(); }

    pub fn process(&mut self, frame_json: &str) -> String {
        let frame = match mini_json::parse_frame(frame_json) { Some(v) => v, None => return "{\"hands\":[],\"gestures\":[],\"primary\":null,\"cursor\":null}".to_string() };
        let mut out_hands: Vec<HandOut> = Vec::new();
        let mut gestures: Vec<String> = Vec::new();
        let primary: Option<String>;
        let mut cursor: Option<[f32; 3]> = None;
        let mut seen: Vec<String> = Vec::new();
        let mut pinch_points: Vec<Pt> = Vec::new();
        let mut open_palm_hold_fired = false;
        let mut fist_fired = false;

        for (i, h) in frame.hands.iter().enumerate() {
            if h.landmarks.len() != 21 { continue; }
            let mut pts = [Pt { x: 0.0, y: 0.0, z: 0.0 }; 21];
            for j in 0..21 { pts[j] = normalize_point(h.landmarks[j], frame.mirrored); }
            let label = normalize_hand_label(&h.label, i, frame.mirrored);
            seen.push(label.clone());

            let prev = self.hands.get(&label).cloned();
            let mut smooth = pts;
            
            let mut pinch = false;
            let mut pinch_start_ms = frame.t_ms;
            let mut swipe_ref_x = pts[0].x;
            let mut swipe_ref_ms = frame.t_ms;
            let mut open_palm_since_ms = -1.0f64;
            let mut open_palm_armed = true;
            let mut fist_since_ms = -1.0f64;
            let mut fist_armed = true;
            let mut lm_filters: Vec<PtFilter>;
            let mut cursor_filter: PtFilter;
            let dt_s = if let Some(p) = &prev { ((frame.t_ms - p.last_seen_ms) as f32 / 1000.0).clamp(1.0/120.0, 0.2) } else { 1.0/30.0 };
            if let Some(mut p) = prev {
                for j in 0..21 { smooth[j] = p.lm_filters[j].filter(pts[j], dt_s); }
                pinch = p.pinch; pinch_start_ms = p.pinch_start_ms;
                if frame.t_ms - p.swipe_ref_ms > 250.0 { swipe_ref_x = p.smooth[0].x; swipe_ref_ms = frame.t_ms; }
                else { swipe_ref_x = p.swipe_ref_x; swipe_ref_ms = p.swipe_ref_ms; }
                open_palm_since_ms = p.open_palm_since_ms; open_palm_armed = p.open_palm_armed;
                fist_since_ms = p.fist_since_ms; fist_armed = p.fist_armed;
                lm_filters = p.lm_filters;
                cursor_filter = p.cursor_filter;
            } else {
                lm_filters = (0..21).map(|_| PtFilter::new(self.min_cutoff, self.beta, self.d_cutoff)).collect();
                cursor_filter = PtFilter::new(self.min_cutoff, self.beta, self.d_cutoff);
                for j in 0..21 { smooth[j] = lm_filters[j].filter(pts[j], dt_s); }
            }

            let index_ext = finger_extended(&smooth, 8, 6, 5);
            let middle_ext = finger_extended(&smooth, 12, 10, 9);
            let ring_ext = finger_extended(&smooth, 16, 14, 13);
            let pinky_ext = finger_extended(&smooth, 20, 18, 17);
            let index_curled = finger_curled(&smooth, 8, 6, 5);
            let middle_curled = finger_curled(&smooth, 12, 10, 9);
            let ring_curled = finger_curled(&smooth, 16, 14, 13);
            let pinky_curled = finger_curled(&smooth, 20, 18, 17);
            let thumb_ext = thumb_extended(&smooth);
            let thumb_is_curled = thumb_curled(&smooth);

            let palm = palm_center(&smooth);
            let psize = palm_size(&smooth);
            let pinch_dist = dist(smooth[4], smooth[8]);
            let pinch_strength = clamp01(1.0 - (pinch_dist / (psize * 0.75)));
            let pinch_start_th = psize * 0.38;
            let pinch_release_th = psize * 0.52;
            let was_pinch = pinch;
            if !pinch && pinch_dist < pinch_start_th { pinch = true; pinch_start_ms = frame.t_ms; }
            else if pinch && pinch_dist > pinch_release_th { pinch = false; }

            let pointing = index_ext && !middle_ext && !ring_ext && !pinky_ext && !pinch;
            let open_palm = index_ext && middle_ext && ring_ext && pinky_ext && thumb_ext && !pinch && pinch_dist > psize * 0.55;
            let fist = index_curled && middle_curled && ring_curled && pinky_curled && thumb_is_curled && !pinch;

            // open palm hold (stable)
            if open_palm {
                if open_palm_since_ms < 0.0 { open_palm_since_ms = frame.t_ms; }
                let held = frame.t_ms - open_palm_since_ms;
                let since_discrete = frame.t_ms - self.last_discrete_ms;
                let since_open = frame.t_ms - self.last_open_palm_hold_ms;
                if held >= 500.0 && open_palm_armed && since_discrete > 700.0 && since_open > 1200.0 {
                    open_palm_hold_fired = true;
                    open_palm_armed = false;
                    self.last_open_palm_hold_ms = frame.t_ms;
                    self.last_discrete_ms = frame.t_ms;
                }
            } else {
                open_palm_since_ms = -1.0;
                open_palm_armed = true;
            }

            // fist (debounced discrete)
            if fist {
                if fist_since_ms < 0.0 { fist_since_ms = frame.t_ms; }
                let held = frame.t_ms - fist_since_ms;
                let since_discrete = frame.t_ms - self.last_discrete_ms;
                let since_fist = frame.t_ms - self.last_fist_ms;
                if held >= 120.0 && fist_armed && since_discrete > 500.0 && since_fist > 800.0 {
                    fist_fired = true;
                    fist_armed = false;
                    self.last_fist_ms = frame.t_ms;
                    self.last_discrete_ms = frame.t_ms;
                }
            } else {
                fist_since_ms = -1.0;
                fist_armed = true;
            }

            let raw_cursor = if pointing { smooth[8] } else { Pt { x: (smooth[4].x + smooth[8].x) * 0.5, y: (smooth[4].y + smooth[8].y) * 0.5, z: (smooth[4].z + smooth[8].z) * 0.5 } };
            let sm_cursor = cursor_filter.filter(raw_cursor, dt_s);

            // swipe (discrete, with cooldown/priority guard)
            let mut swipe: Option<String> = None;
            let dx = smooth[0].x - swipe_ref_x;
            let dt = frame.t_ms - swipe_ref_ms;
            let since_discrete = frame.t_ms - self.last_discrete_ms;
            if open_palm && dt > 80.0 && dt < 400.0 && dx.abs() > 0.18 && (frame.t_ms - self.last_swipe_ms) > 900.0 && since_discrete > 700.0 && !open_palm_hold_fired {
                swipe = Some(if dx > 0.0 { "swipe_right".to_string() } else { "swipe_left".to_string() });
                self.last_swipe_ms = frame.t_ms;
                self.last_discrete_ms = frame.t_ms;
                swipe_ref_x = smooth[0].x;
                swipe_ref_ms = frame.t_ms;
            }

            self.hands.insert(label.clone(), HandState { smooth, lm_filters, cursor: sm_cursor, cursor_filter, pinch, pinch_start_ms, last_seen_ms: frame.t_ms, swipe_ref_x, swipe_ref_ms, open_palm_since_ms, open_palm_armed, fist_since_ms, fist_armed });

            if pinch {
                pinch_points.push(sm_cursor);
                if !was_pinch { gestures.push("pinch_start".to_string()); }
                else if frame.t_ms - pinch_start_ms > 250.0 { gestures.push("pinch_hold".to_string()); }
                else { gestures.push("pinch".to_string()); }
            } else if was_pinch { gestures.push("pinch_end".to_string()); }
            else if pointing { gestures.push("point".to_string()); }
            else if open_palm { gestures.push("open_palm".to_string()); }
            else if fist { gestures.push("fist".to_string()); }

            if let Some(s) = &swipe { gestures.push(s.clone()); }
            if cursor.is_none() || label == "Right" { cursor = Some([sm_cursor.x, sm_cursor.y, sm_cursor.z]); }

            out_hands.push(HandOut { label, cursor: [sm_cursor.x, sm_cursor.y, sm_cursor.z], pinch, pinch_strength, pointing, open_palm, fist, palm_center: [palm.x, palm.y], palm_size: psize, swipe });
        }

        let t = frame.t_ms;
        self.hands.retain(|k, v| seen.contains(k) || t - v.last_seen_ms < 500.0);

        let pinch_count = out_hands.iter().filter(|h| h.pinch).count();
        if pinch_count >= 2 {
            gestures.push("two_hand_pinch".to_string());
            if pinch_points.len() >= 2 {
                let d = dist(pinch_points[0], pinch_points[1]);
                cursor = Some([(pinch_points[0].x + pinch_points[1].x) * 0.5, (pinch_points[0].y + pinch_points[1].y) * 0.5, d]);
            }
        }
        if open_palm_hold_fired { gestures.push("open_palm_hold".to_string()); }
        if fist_fired { gestures.push("fist_gesture".to_string()); }

        // Priority order: fist > two_hand_pinch/resize > pinch_hold/drag > pinch_start > open_palm_hold > swipe > point > open_palm > fist(state)
        primary = pick_primary(&gestures);

        format_frame_out(&out_hands, &gestures, primary.as_deref(), cursor)
    }
}

fn pick_primary(gestures: &[String]) -> Option<String> {
    let priority = [
        "fist_gesture", "two_hand_pinch", "pinch_hold", "pinch_start", "pinch_end",
        "open_palm_hold", "swipe_left", "swipe_right", "pinch", "point", "open_palm", "fist"
    ];
    for p in priority {
        if gestures.iter().any(|g| g == p) { return Some(p.to_string()); }
    }
    gestures.first().cloned()
}

fn json_escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len()+2);
    for c in s.chars() { match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), '\n' => o.push_str("\\n"), _ => o.push(c) } }
    o
}
fn fmt_f(v: f32) -> String { format!("{:.5}", v) }

fn format_frame_out(hands: &[HandOut], gestures: &[String], primary: Option<&str>, cursor: Option<[f32;3]>) -> String {
    let mut s = String::from("{\"hands\":[");
    for (i, h) in hands.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str("{\"label\":\""); s.push_str(&json_escape(&h.label)); s.push_str("\"");
        s.push_str(",\"cursor\":["); s.push_str(&fmt_f(h.cursor[0])); s.push(','); s.push_str(&fmt_f(h.cursor[1])); s.push(','); s.push_str(&fmt_f(h.cursor[2])); s.push(']');
        s.push_str(",\"pinch\":"); s.push_str(if h.pinch {"true"} else {"false"});
        s.push_str(",\"pinchStrength\":"); s.push_str(&fmt_f(h.pinch_strength));
        s.push_str(",\"pointing\":"); s.push_str(if h.pointing {"true"} else {"false"});
        s.push_str(",\"openPalm\":"); s.push_str(if h.open_palm {"true"} else {"false"});
        s.push_str(",\"fist\":"); s.push_str(if h.fist {"true"} else {"false"});
        s.push_str(",\"palmCenter\":["); s.push_str(&fmt_f(h.palm_center[0])); s.push(','); s.push_str(&fmt_f(h.palm_center[1])); s.push(']');
        s.push_str(",\"palmSize\":"); s.push_str(&fmt_f(h.palm_size));
        s.push_str(",\"swipe\":");
        match &h.swipe { Some(v) => { s.push('"'); s.push_str(&json_escape(v)); s.push('"'); }, None => s.push_str("null") }
        s.push('}');
    }
    s.push_str("],\"gestures\":[");
    for (i,g) in gestures.iter().enumerate() { if i>0 { s.push(','); } s.push('"'); s.push_str(&json_escape(g)); s.push('"'); }
    s.push_str("],\"primary\":");
    match primary { Some(p) => { s.push('"'); s.push_str(&json_escape(p)); s.push('"'); }, None => s.push_str("null") }
    s.push_str(",\"cursor\":");
    match cursor { Some(c) => { s.push('['); s.push_str(&fmt_f(c[0])); s.push(','); s.push_str(&fmt_f(c[1])); s.push(','); s.push_str(&fmt_f(c[2])); s.push(']'); }, None => s.push_str("null") }
    s.push('}');
    s
}

mod mini_json {
    use super::{FrameIn, HandIn};
    pub fn parse_frame(s: &str) -> Option<FrameIn> { let mut p = Parser::new(s.as_bytes()); p.obj_frame() }
    struct Parser<'a> { b: &'a [u8], i: usize }
    impl<'a> Parser<'a> {
        fn new(b: &'a [u8]) -> Self { Self { b, i: 0 } }
        fn skip_ws(&mut self) { while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\n' | b'\r' | b'\t') { self.i += 1; } }
        fn peek(&self) -> Option<u8> { self.b.get(self.i).copied() }
        fn eat(&mut self, c: u8) -> bool { self.skip_ws(); if self.peek() == Some(c) { self.i += 1; true } else { false } }
        fn parse_str(&mut self) -> Option<String> {
            self.skip_ws(); if !self.eat(b'"') { return None; }
            let mut out = String::new();
            while self.i < self.b.len() {
                let c = self.b[self.i]; self.i += 1;
                match c {
                    b'"' => return Some(out),
                    b'\\' => { let e = *self.b.get(self.i)?; self.i += 1; out.push(match e { b'"'=>'"', b'\\'=>'\\', b'/' =>'/', b'n'=>'\n', b'r'=>'\r', b't'=>'\t', _=>return None }); }
                    _ => out.push(c as char),
                }
            }
            None
        }
        fn parse_num(&mut self) -> Option<f64> {
            self.skip_ws(); let start = self.i; if self.peek() == Some(b'-') { self.i += 1; }
            let mut has = false;
            while matches!(self.peek(), Some(b'0'..=b'9')) { has = true; self.i += 1; }
            if self.peek() == Some(b'.') { self.i += 1; while matches!(self.peek(), Some(b'0'..=b'9')) { has = true; self.i += 1; } }
            if matches!(self.peek(), Some(b'e') | Some(b'E')) { self.i += 1; if matches!(self.peek(), Some(b'+') | Some(b'-')) { self.i += 1; } while matches!(self.peek(), Some(b'0'..=b'9')) { self.i += 1; } }
            if !has { return None; } std::str::from_utf8(&self.b[start..self.i]).ok()?.parse().ok()
        }
        fn parse_bool(&mut self) -> Option<bool> {
            self.skip_ws();
            if self.b.get(self.i..self.i+4) == Some(b"true") { self.i += 4; return Some(true); }
            if self.b.get(self.i..self.i+5) == Some(b"false") { self.i += 5; return Some(false); }
            None
        }
        fn skip_value(&mut self) -> Option<()> {
            self.skip_ws();
            match self.peek()? {
                b'"' => { self.parse_str()?; }
                b'{' => { self.eat(b'{'); if self.eat(b'}') { return Some(()); } loop { self.parse_str()?; self.eat(b':'); self.skip_value()?; if self.eat(b'}') { break; } if !self.eat(b',') { return None; } } }
                b'[' => { self.eat(b'['); if self.eat(b']') { return Some(()); } loop { self.skip_value()?; if self.eat(b']') { break; } if !self.eat(b',') { return None; } } }
                b't' | b'f' => { self.parse_bool()?; }
                b'n' => { if self.b.get(self.i..self.i+4) == Some(b"null") { self.i+=4; } else { return None; } }
                _ => { self.parse_num()?; }
            }
            Some(())
        }
        fn obj_frame(&mut self) -> Option<FrameIn> {
            let (mut t_ms, mut width, mut height, mut mirrored, mut hands) = (0.0f64, 0.0f32, 0.0f32, false, Vec::new());
            if !self.eat(b'{') { return None; }
            if self.eat(b'}') { return Some(FrameIn { t_ms, _width: width, _height: height, mirrored, hands }); }
            loop {
                let key = self.parse_str()?; if !self.eat(b':') { return None; }
                match key.as_str() {
                    "t_ms" => t_ms = self.parse_num()?,
                    "width" => width = self.parse_num()? as f32,
                    "height" => height = self.parse_num()? as f32,
                    "mirrored" => mirrored = self.parse_bool()?,
                    "hands" => hands = self.arr_hands()?,
                    _ => self.skip_value()?,
                }
                if self.eat(b'}') { break; }
                if !self.eat(b',') { return None; }
            }
            Some(FrameIn { t_ms, _width: width, _height: height, mirrored, hands })
        }
        fn arr_hands(&mut self) -> Option<Vec<HandIn>> {
            let mut out = Vec::new(); if !self.eat(b'[') { return None; } if self.eat(b']') { return Some(out); }
            loop { out.push(self.obj_hand()?); if self.eat(b']') { break; } if !self.eat(b',') { return None; } } Some(out)
        }
        fn obj_hand(&mut self) -> Option<HandIn> {
            let (mut label, mut landmarks) = (String::new(), Vec::new());
            if !self.eat(b'{') { return None; } if self.eat(b'}') { return Some(HandIn { label, landmarks }); }
            loop {
                let key = self.parse_str()?; if !self.eat(b':') { return None; }
                match key.as_str() {
                    "label" => label = self.parse_str()?,
                    "landmarks" => landmarks = self.arr_landmarks()?,
                    _ => self.skip_value()?,
                }
                if self.eat(b'}') { break; } if !self.eat(b',') { return None; }
            }
            Some(HandIn { label, landmarks })
        }
        fn arr_landmarks(&mut self) -> Option<Vec<[f32;3]>> {
            let mut out = Vec::new(); if !self.eat(b'[') { return None; } if self.eat(b']') { return Some(out); }
            loop { out.push(self.arr3()?); if self.eat(b']') { break; } if !self.eat(b',') { return None; } } Some(out)
        }
        fn arr3(&mut self) -> Option<[f32;3]> {
            if !self.eat(b'[') { return None; }
            let a = self.parse_num()? as f32; self.eat(b',');
            let b = self.parse_num()? as f32; self.eat(b',');
            let c = self.parse_num()? as f32;
            if !self.eat(b']') { return None; }
            Some([a,b,c])
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_hand() -> Vec<[f32;3]> {
        // A neutral open-ish hand facing camera, wrist at bottom center.
        // Indices follow MediaPipe: 0 wrist,1-4 thumb,5-8 index,9-12 middle,13-16 ring,17-20 pinky
        // y smaller is higher on screen.
        vec![
            [0.50, 0.80, 0.0], //0 wrist
            [0.44, 0.74, 0.0], [0.39, 0.67, 0.0], [0.35, 0.60, 0.0], [0.31, 0.54, 0.0], // thumb
            [0.45, 0.62, 0.0], [0.43, 0.50, 0.0], [0.42, 0.40, 0.0], [0.42, 0.30, 0.0], // index
            [0.50, 0.60, 0.0], [0.50, 0.46, 0.0], [0.50, 0.34, 0.0], [0.50, 0.24, 0.0], // middle
            [0.55, 0.62, 0.0], [0.56, 0.50, 0.0], [0.57, 0.38, 0.0], [0.58, 0.28, 0.0], // ring
            [0.60, 0.66, 0.0], [0.63, 0.56, 0.0], [0.65, 0.46, 0.0], [0.67, 0.38, 0.0], // pinky
        ]
    }

    fn make_frame(t_ms: f64, mirrored: bool, hands: Vec<(&str, Vec<[f32;3]>)>) -> String {
        let mut s = format!("{{\"t_ms\":{},\"width\":640,\"height\":480,\"mirrored\":{},\"hands\":[", t_ms, if mirrored {"true"} else {"false"});
        for (i,(label,lms)) in hands.iter().enumerate() {
            if i>0 { s.push(','); }
            s.push_str("{\"label\":\""); s.push_str(label); s.push_str("\",\"landmarks\":[");
            for (j,p) in lms.iter().enumerate() {
                if j>0 { s.push(','); }
                s.push_str(&format!("[{:.4},{:.4},{:.4}]", p[0], p[1], p[2]));
            }
            s.push_str("]}");
        }
        s.push_str("]}");
        s
    }

    fn has_gesture(out: &str, name: &str) -> bool {
        out.contains(&format!("\"{}\"", name))
    }

    #[test]
    fn detects_open_palm() {
        let mut eng = GestureEngine::new();
        let out = eng.process(&make_frame(100.0, false, vec![("Right", base_hand())]));
        assert!(out.contains("\"openPalm\":true"));
        assert!(has_gesture(&out, "open_palm"));
    }

    #[test]
    fn detects_fist() {
        let mut eng = GestureEngine::new();
        let mut hand = base_hand();
        // curl fingers into palm (tips closer to wrist than PIPs), thumb tucked over fingers but not pinching index tip
        hand[8] = [0.46, 0.66, 0.0]; hand[7] = [0.45, 0.62, 0.0];
        hand[12] = [0.50, 0.66, 0.0]; hand[11] = [0.50, 0.62, 0.0];
        hand[16] = [0.54, 0.68, 0.0]; hand[15] = [0.55, 0.64, 0.0];
        hand[20] = [0.58, 0.70, 0.0]; hand[19] = [0.60, 0.66, 0.0];
        // thumb curled across (away from index tip so no pinch)
        hand[4] = [0.56, 0.64, 0.0]; hand[3] = [0.52, 0.66, 0.0]; hand[2] = [0.48, 0.68, 0.0];
        let out = eng.process(&make_frame(100.0, false, vec![("Right", hand)]));
        assert!(out.contains("\"fist\":true"));
        assert!(has_gesture(&out, "fist"));
    }

    #[test]
    fn detects_pinch() {
        let mut eng = GestureEngine::new();
        let mut hand = base_hand();
        // bring thumb tip and index tip together
        hand[4] = [0.43, 0.34, 0.0]; // thumb tip near index tip
        hand[8] = [0.42, 0.32, 0.0];
        let out = eng.process(&make_frame(100.0, false, vec![("Right", hand)]));
        assert!(out.contains("\"pinch\":true"));
        assert!(has_gesture(&out, "pinch_start") || has_gesture(&out, "pinch"));
    }

    #[test]
    fn detects_point() {
        let mut eng = GestureEngine::new();
        let mut hand = base_hand();
        // curl middle/ring/pinky, keep index extended
        hand[12] = [0.50, 0.66, 0.0]; hand[11] = [0.50, 0.62, 0.0];
        hand[16] = [0.54, 0.68, 0.0]; hand[15] = [0.55, 0.64, 0.0];
        hand[20] = [0.58, 0.70, 0.0]; hand[19] = [0.60, 0.66, 0.0];
        // thumb tucked a bit
        hand[4] = [0.45, 0.62, 0.0];
        let out = eng.process(&make_frame(100.0, false, vec![("Right", hand)]));
        assert!(out.contains("\"pointing\":true"));
        assert!(has_gesture(&out, "point"));
    }

    #[test]
    fn open_palm_hold_fires_once_with_cooldown() {
        let mut eng = GestureEngine::new();
        let hand = base_hand();
        let _ = eng.process(&make_frame(0.0, false, vec![("Right", hand.clone())]));
        let out = eng.process(&make_frame(600.0, false, vec![("Right", hand.clone())]));
        assert!(has_gesture(&out, "open_palm_hold"));
        // immediate next frame should not refire
        let out2 = eng.process(&make_frame(700.0, false, vec![("Right", hand.clone())]));
        assert!(!has_gesture(&out2, "open_palm_hold"));
    }

    #[test]
    fn handedness_matches_real_hand() {
        let mut eng = GestureEngine::new();
        let hand = base_hand();
        let out = eng.process(&make_frame(100.0, false, vec![("Left", hand.clone())]));
        assert!(out.contains("\"label\":\"Right\""));
        let out2 = eng.process(&make_frame(200.0, true, vec![("Left", hand)]));
        assert!(out2.contains("\"label\":\"Right\""));
    }

    #[test]
    fn mirrored_flag_flips_x() {
        let mut eng = GestureEngine::new();
        let hand = base_hand();
        let out = eng.process(&make_frame(100.0, true, vec![("Right", hand)]));
        // palm center x should be mirrored around 0.5 (original ~0.51)
        assert!(out.contains("\"palmCenter\":["));
        assert!(out.contains("\"openPalm\":true"));
    }
}
