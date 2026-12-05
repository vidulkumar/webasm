//! Core infinite-timeline layout, physics, scale hierarchy, and telemetry engine.

use crate::bigtime::{pow10_f64, BigTime};
use crate::calendar::{civil_from_days, days_from_civil, days_in_month, month_short, weekday_short};
use core::fmt::{self, Write};

pub const MAX_TILES: usize = 4096;
pub const MAX_STRINGS: usize = 131072;
pub const MAX_BREADCRUMBS: usize = 6;
pub const LANDMARK_COUNT: usize = 11;

/// Exact mean Gregorian year in seconds (`365.2425 * 86400`), exact over every 400-year cycle.
const GREGORIAN_YEAR_SECS: f64 = 31_556_952.0;
const GREGORIAN_YEAR_SECS_I128: i128 = 31_556_952;
/// Seconds from astronomical year `0000-01-01T00:00:00Z` to Unix epoch `1970-01-01T00:00:00Z`.
const YEAR_ZERO_EPOCH_SECS: i128 = -62_167_219_200;
/// `log10(31_556_952.0)` = `7.499095096643628`
const LOG10_GREGORIAN_YEAR: f64 = 7.499095096643628;

const FLAG_PRIMARY: u32 = 1 << 0;
const FLAG_CONTAINS_NOW: u32 = 1 << 1;
const FLAG_SOLO: u32 = 1 << 2;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct TileRecord {
    pub y_top: f32,
    pub y_bottom: f32,
    pub x_left: f32,
    pub width: f32,
    pub border_radius: f32,
    pub morph_t: f32,
    pub opacity: f32,
    pub label_alpha: f32,
    pub hue: f32,
    pub sat: f32,
    pub light: f32,
    pub level_id: i32,
    pub label_off: u32,
    pub label_len: u32,
    pub sub_off: u32,
    pub sub_len: u32,
    pub flags: u32,
    pub tile_id_lo: u32,
    pub tile_id_hi: u32,
    pub _pad: u32,
}

impl TileRecord {
    const fn zeroed() -> Self {
        Self {
            y_top: 0.0,
            y_bottom: 0.0,
            x_left: 0.0,
            width: 0.0,
            border_radius: 0.0,
            morph_t: 0.0,
            opacity: 0.0,
            label_alpha: 0.0,
            hue: 0.0,
            sat: 0.0,
            light: 0.0,
            level_id: 0,
            label_off: 0,
            label_len: 0,
            sub_off: 0,
            sub_len: 0,
            flags: 0,
            tile_id_lo: 0,
            tile_id_hi: 0,
            _pad: 0,
        }
    }
}

#[derive(Clone, Copy)]
enum TargetAnchor {
    Big {
        start: BigTime,
        x_big: BigTime,
        target_log10: f64,
    },
    UltraMicro {
        exp10: i32,
        index: i64,
        col_index: i64,
        target_log10: f64,
    },
    UltraMacro {
        y_exp: i32,
        index: i64,
        col_index: i64,
        target_log10: f64,
    },
}

impl TargetAnchor {
    const fn empty() -> Self {
        Self::Big {
            start: BigTime::zero(),
            x_big: BigTime::zero(),
            target_log10: 0.0,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct HudState {
    pub log10_span: f64,
    pub now_screen_y: f32,
    pub primary_level: i32,
    pub tile_count: u32,
    pub dot_count: u32,
    pub solo_tile_active: u32,
    pub now_visible: u32,
    pub autopilot_mode: i32,
    pub center_label_off: u32,
    pub center_label_len: u32,
    pub scale_label_off: u32,
    pub scale_label_len: u32,
    pub solo_label_off: u32,
    pub solo_label_len: u32,
    pub span_exp_i32: i32,
    pub now_screen_x: f32,
    pub _pad_hud: u32,
}

impl HudState {
    const fn zeroed() -> Self {
        Self {
            log10_span: 0.0,
            now_screen_y: 0.0,
            primary_level: 0,
            tile_count: 0,
            dot_count: 0,
            solo_tile_active: 0,
            now_visible: 0,
            autopilot_mode: 0,
            center_label_off: 0,
            center_label_len: 0,
            scale_label_off: 0,
            scale_label_len: 0,
            solo_label_off: 0,
            solo_label_len: 0,
            span_exp_i32: 0,
            now_screen_x: 0.0,
            _pad_hud: 0,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct BreadcrumbItem {
    pub level_id: i32,
    pub label_off: u32,
    pub label_len: u32,
    pub _pad: u32,
}

impl BreadcrumbItem {
    const fn zeroed() -> Self {
        Self {
            level_id: 0,
            label_off: 0,
            label_len: 0,
            _pad: 0,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct LandmarkItem {
    pub screen_y: f32,
    pub visible: u32,
    pub is_now: u32,
    pub name_off: u32,
    pub name_len: u32,
    pub era_off: u32,
    pub era_len: u32,
    pub _pad: u32,
}

impl LandmarkItem {
    const fn zeroed() -> Self {
        Self {
            screen_y: 0.0,
            visible: 0,
            is_now: 0,
            name_off: 0,
            name_len: 0,
            era_off: 0,
            era_len: 0,
            _pad: 0,
        }
    }
}

struct LandmarkSpec {
    name: &'static str,
    era: &'static str,
    /// Seconds relative to Unix epoch (`0.0` indicates dynamic NOW).
    secs: f64,
    default_log10_span: f64,
    is_now: bool,
}

const LANDMARKS: [LandmarkSpec; LANDMARK_COUNT] = [
    LandmarkSpec {
        name: "Big Bang",
        era: "-13.8 Ga",
        secs: -13.8e9 * GREGORIAN_YEAR_SECS,
        default_log10_span: 17.5,
        is_now: false,
    },
    LandmarkSpec {
        name: "Earth Forms",
        era: "-4.54 Ga",
        secs: -4.54e9 * GREGORIAN_YEAR_SECS,
        default_log10_span: 17.0,
        is_now: false,
    },
    LandmarkSpec {
        name: "Dinosaurs Extinct",
        era: "-66 Ma",
        secs: -66.0e6 * GREGORIAN_YEAR_SECS,
        default_log10_span: 15.2,
        is_now: false,
    },
    LandmarkSpec {
        name: "Homo Sapiens",
        era: "-300 ka",
        secs: -300_000.0 * GREGORIAN_YEAR_SECS,
        default_log10_span: 12.8,
        is_now: false,
    },
    LandmarkSpec {
        name: "Great Pyramid",
        era: "2560 BCE",
        secs: -4530.0 * GREGORIAN_YEAR_SECS,
        default_log10_span: 10.6,
        is_now: false,
    },
    LandmarkSpec {
        name: "Year 1 CE",
        era: "0001-01-01",
        secs: -62_135_596_800.0,
        default_log10_span: 9.0,
        is_now: false,
    },
    LandmarkSpec {
        name: "Apollo 11",
        era: "1969-07-20",
        secs: -14_184_000.0, // approx 1969-07-20 20:17 UTC
        default_log10_span: 5.5,
        is_now: false,
    },
    LandmarkSpec {
        name: "World Wide Web",
        era: "1989-03-12",
        secs: 605_664_000.0,
        default_log10_span: 6.5,
        is_now: false,
    },
    LandmarkSpec {
        name: "NOW",
        era: "Live UTC",
        secs: 0.0,
        default_log10_span: 5.4,
        is_now: true,
    },
    LandmarkSpec {
        name: "Year 3000",
        era: "3000-01-01",
        secs: 32_503_680_000.0,
        default_log10_span: 9.2,
        is_now: false,
    },
    LandmarkSpec {
        name: "Sun Red Giant",
        era: "+5.0 Ga",
        secs: 5.0e9 * GREGORIAN_YEAR_SECS,
        default_log10_span: 17.2,
        is_now: false,
    },
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum CursorMode {
    BigTime,
    UltraMicro,
    UltraMacro,
}

struct TimelineCursor {
    mode: CursorMode,
    big: BigTime,
    /// Used in `UltraMicro`: time is `big + micro_val * 10^micro_exp` (with `micro_exp <= -140`).
    micro_exp: i32,
    micro_val: f64,
    /// Used in `UltraMacro`: time is `macro_val * 10^macro_exp` seconds (with `macro_exp >= 130`).
    macro_exp: i32,
    macro_val: f64,
}

impl TimelineCursor {
    const fn new() -> Self {
        Self {
            mode: CursorMode::BigTime,
            big: BigTime::zero(),
            micro_exp: 0,
            micro_val: 0.0,
            macro_exp: 0,
            macro_val: 0.0,
        }
    }

    fn sync_for_span(&mut self, log10_span: f64) {
        if log10_span < -134.0 {
            if self.mode == CursorMode::BigTime {
                let floored = self.big.floor_pow10(-134);
                let rem = self.big.sub_to_f64(&floored);
                let target_exp = (log10_span.floor() as i32) - 4;
                self.big = floored;
                self.micro_exp = target_exp;
                // Preserve exact digits down to -144 while initializing
                self.micro_val = if -134 - target_exp <= 18 {
                    rem * pow10_f64(-target_exp)
                } else {
                    0.0
                };
                self.mode = CursorMode::UltraMicro;
            } else if self.mode == CursorMode::UltraMacro {
                self.big = BigTime::zero();
                self.micro_exp = (log10_span.floor() as i32) - 4;
                self.micro_val = 0.0;
                self.mode = CursorMode::UltraMicro;
            } else {
                // Keep micro_exp aligned cleanly with log10_span
                let target_exp = (log10_span.floor() as i32) - 4;
                let diff = self.micro_exp - target_exp;
                if diff != 0 {
                    if diff.abs() <= 14 {
                        self.micro_val *= pow10_f64(diff);
                    } else {
                        self.micro_val = 0.0;
                    }
                    // Keep sub-offset well-conditioned for infinite dive
                    if self.micro_val.abs() >= 1e12 || !self.micro_val.is_finite() {
                        self.micro_val = self.micro_val.rem_euclid(1e12);
                    }
                    self.micro_exp = target_exp;
                }
            }
        } else if log10_span > 134.0 {
            if self.mode == CursorMode::BigTime {
                let target_exp = (log10_span.floor() as i32) - 4;
                let big_f = self.big.to_f64();
                self.macro_exp = target_exp;
                self.macro_val = if target_exp <= 300 {
                    big_f * pow10_f64(-target_exp)
                } else {
                    0.0
                };
                self.mode = CursorMode::UltraMacro;
            } else if self.mode == CursorMode::UltraMicro {
                self.big = self.big.floor_pow10(-134);
                self.macro_exp = (log10_span.floor() as i32) - 4;
                self.macro_val = self.big.to_f64() * pow10_f64(-self.macro_exp);
                self.mode = CursorMode::UltraMacro;
            } else {
                let target_exp = (log10_span.floor() as i32) - 4;
                let diff = self.macro_exp - target_exp;
                if diff != 0 {
                    if diff > 0 && diff <= 14 && (self.macro_val.abs() * pow10_f64(diff)) < 1e14 {
                        self.macro_val *= pow10_f64(diff);
                        self.macro_exp = target_exp;
                    } else if diff < 0 && diff >= -18 {
                        self.macro_val *= pow10_f64(diff);
                        self.macro_exp = target_exp;
                    } else if diff > 14 {
                        // Rescale smoothly into local window if zooming way back in from far past 10^150
                        self.macro_val = self.macro_val.rem_euclid(1e10);
                        self.macro_exp = target_exp;
                    } else {
                        self.macro_val = 0.0;
                        self.macro_exp = target_exp;
                    }
                }
            }
        } else {
            // Standard exact BigTime range [-134, 134]
            match self.mode {
                CursorMode::BigTime => {}
                CursorMode::UltraMicro => {
                    if self.micro_exp >= -144 {
                        let delta = self.micro_val * pow10_f64(self.micro_exp);
                        self.big = self.big.add_f64(delta);
                    }
                    self.mode = CursorMode::BigTime;
                }
                CursorMode::UltraMacro => {
                    if self.macro_exp <= 136 {
                        let approx = self.macro_val * pow10_f64(self.macro_exp);
                        if approx.is_finite() && approx.abs() < 1e140 {
                            self.big = BigTime::zero().add_f64(approx);
                        } else {
                            self.big = BigTime::zero();
                        }
                    } else {
                        self.big = BigTime::zero();
                    }
                    self.mode = CursorMode::BigTime;
                }
            }
        }
    }

    /// Pans cursor by `dy_pixels` (positive = dragging timeline downward = toward past).
    fn pan_pixels(&mut self, dy_pixels: f64, vh: f64, log10_span: f64) {
        if !dy_pixels.is_finite() || dy_pixels == 0.0 || vh <= 1.0 {
            return;
        }
        self.sync_for_span(log10_span);
        // dt in units of 10^span_exp seconds
        let dt_norm = -(dy_pixels / vh); // moving content down decreases time at center
        match self.mode {
            CursorMode::BigTime => {
                // dt_secs = dt_norm * 10^log10_span
                let dt_secs = dt_norm * 10.0_f64.powf(log10_span);
                self.big = self.big.add_f64(dt_secs);
            }
            CursorMode::UltraMicro => {
                let exp_diff = log10_span - (self.micro_exp as f64);
                let delta_units = dt_norm * 10.0_f64.powf(exp_diff);
                self.micro_val += delta_units;
                if self.micro_val.abs() >= 1e12 {
                    self.micro_val = self.micro_val.rem_euclid(1e12);
                }
            }
            CursorMode::UltraMacro => {
                let exp_diff = log10_span - (self.macro_exp as f64);
                let delta_units = dt_norm * 10.0_f64.powf(exp_diff);
                self.macro_val += delta_units;
                if self.macro_val.abs() >= 1e13 {
                    self.macro_val *= 1e-6;
                    self.macro_exp += 6;
                }
            }
        }
    }

    /// Zooms around axis coordinate `anchor_px` relative to `center_px` with scale reference `scale_ref_px`.
    fn zoom_at_axis(
        &mut self,
        old_span: f64,
        new_span: f64,
        anchor_px: f64,
        center_px: f64,
        scale_ref_px: f64,
    ) {
        let actual_d = new_span - old_span;
        if actual_d == 0.0 || scale_ref_px <= 1.0 {
            self.sync_for_span(new_span);
            return;
        }
        let frac = (anchor_px - center_px) / scale_ref_px;
        let shift_factor = frac * (1.0 - 10.0_f64.powf(actual_d));
        self.sync_for_span(old_span);
        match self.mode {
            CursorMode::BigTime => {
                let delta_s = shift_factor * 10.0_f64.powf(old_span);
                self.big = self.big.add_f64(delta_s);
            }
            CursorMode::UltraMicro => {
                let exp_diff = old_span - (self.micro_exp as f64);
                self.micro_val += shift_factor * 10.0_f64.powf(exp_diff);
            }
            CursorMode::UltraMacro => {
                let exp_diff = old_span - (self.macro_exp as f64);
                self.macro_val += shift_factor * 10.0_f64.powf(exp_diff);
            }
        }
        self.sync_for_span(new_span);
    }
}

pub struct StrArena {
    pub buf: [u8; MAX_STRINGS],
    len: usize,
}

impl StrArena {
    const fn new() -> Self {
        Self {
            buf: [0; MAX_STRINGS],
            len: 0,
        }
    }

    #[inline]
    fn reset(&mut self) {
        self.len = 0;
    }

    fn push_str(&mut self, s: &str) -> (u32, u32) {
        let bytes = s.as_bytes();
        let avail = MAX_STRINGS.saturating_sub(self.len);
        let take = bytes.len().min(avail);
        let off = self.len as u32;
        if take > 0 {
            self.buf[self.len..(self.len + take)].copy_from_slice(&bytes[..take]);
            self.len += take;
        }
        (off, take as u32)
    }

    fn write_fmt<F: FnOnce(&mut ArenaWriter<'_>) -> fmt::Result>(&mut self, f: F) -> (u32, u32) {
        let start = self.len;
        let mut w = ArenaWriter {
            arena: self,
        };
        let _ = f(&mut w);
        let written = self.len.saturating_sub(start);
        (start as u32, written as u32)
    }
}

struct ArenaWriter<'a> {
    arena: &'a mut StrArena,
}

impl<'a> Write for ArenaWriter<'a> {
    fn write_str(&mut self, s: &str) -> fmt::Result {
        self.arena.push_str(s);
        Ok(())
    }
}

pub struct Engine {
    cursor: TimelineCursor,
    cursor_x: TimelineCursor,
    log10_span: f64,
    vel_x_px: f64,
    vel_y_px: f64,
    zoom_vel: f64,
    zoom_anchor_x: f64,
    zoom_anchor_y: f64,
    autopilot_mode: i32,
    vw: f64,
    vh: f64,
    now_big: BigTime,
    now_ms: f64,

    // Smooth animated fly-to state
    fly_active: bool,
    fly_progress: f64,
    fly_duration: f64,
    fly_start_span: f64,
    fly_target_span: f64,
    fly_start_big: BigTime,
    fly_target_big: BigTime,
    fly_start_x: BigTime,
    fly_target_x: BigTime,
    fly_has_pos: bool,
    fly_has_x: bool,

    // Output arenas read directly by JS
    pub tiles: [TileRecord; MAX_TILES],
    tile_anchors: [TargetAnchor; MAX_TILES],
    pub strings: StrArena,
    pub hud: HudState,
    pub breadcrumbs: [BreadcrumbItem; MAX_BREADCRUMBS],
    pub breadcrumb_count: usize,
    pub landmarks: [LandmarkItem; LANDMARK_COUNT],
}

impl Engine {
    pub const fn new() -> Self {
        Self {
            cursor: TimelineCursor::new(),
            cursor_x: TimelineCursor::new(),
            log10_span: 0.0,
            vel_x_px: 0.0,
            vel_y_px: 0.0,
            zoom_vel: 0.0,
            zoom_anchor_x: 0.0,
            zoom_anchor_y: 0.0,
            autopilot_mode: 0,
            vw: 0.0,
            vh: 0.0,
            now_big: BigTime::zero(),
            now_ms: 0.0,
            fly_active: false,
            fly_progress: 0.0,
            fly_duration: 0.0,
            fly_start_span: 0.0,
            fly_target_span: 0.0,
            fly_start_big: BigTime::zero(),
            fly_target_big: BigTime::zero(),
            fly_start_x: BigTime::zero(),
            fly_target_x: BigTime::zero(),
            fly_has_pos: false,
            fly_has_x: false,
            tiles: [TileRecord::zeroed(); MAX_TILES],
            tile_anchors: [TargetAnchor::empty(); MAX_TILES],
            strings: StrArena::new(),
            hud: HudState::zeroed(),
            breadcrumbs: [BreadcrumbItem::zeroed(); MAX_BREADCRUMBS],
            breadcrumb_count: 0,
            landmarks: [LandmarkItem::zeroed(); LANDMARK_COUNT],
        }
    }

    pub fn init(&mut self, now_ms: f64, initial_log10_span: f64) {
        self.now_ms = now_ms;
        self.now_big = BigTime::from_unix_ms(now_ms);
        self.cursor = TimelineCursor::new();
        self.cursor.big = self.now_big;
        self.cursor_x = TimelineCursor::new();
        self.cursor_x.big = BigTime::zero();
        self.log10_span = initial_log10_span.clamp(-900_000.0, 900_000.0);
        self.cursor.sync_for_span(self.log10_span);
        self.cursor_x.sync_for_span(self.log10_span);
        self.vel_x_px = 0.0;
        self.vel_y_px = 0.0;
        self.zoom_vel = 0.0;
        self.autopilot_mode = 0;
        self.fly_active = false;
    }

    pub fn pan_pixels(&mut self, dy_pixels: f64) {
        self.pan_pixels_2d(0.0, dy_pixels);
    }

    pub fn pan_pixels_2d(&mut self, dx_pixels: f64, dy_pixels: f64) {
        self.fly_active = false;
        self.cursor.pan_pixels(dy_pixels, self.vh, self.log10_span);
        self.cursor_x.pan_pixels(dx_pixels, self.vh, self.log10_span);
    }

    pub fn set_fling(&mut self, vy_px_per_sec: f64) {
        self.set_fling_2d(0.0, vy_px_per_sec);
    }

    pub fn set_fling_2d(&mut self, vx_px_per_sec: f64, vy_px_per_sec: f64) {
        self.fly_active = false;
        self.vel_x_px = vx_px_per_sec.clamp(-12_000.0, 12_000.0);
        self.vel_y_px = vy_px_per_sec.clamp(-12_000.0, 12_000.0);
    }

    pub fn zoom_at(&mut self, delta_log10: f64, anchor_y: f64) {
        self.zoom_at_2d(delta_log10, self.vw * 0.5, anchor_y);
    }

    pub fn zoom_at_2d(&mut self, delta_log10: f64, anchor_x: f64, anchor_y: f64) {
        self.fly_active = false;
        if !delta_log10.is_finite() || self.vh <= 1.0 {
            return;
        }
        let x = anchor_x.clamp(0.0, self.vw.max(1.0));
        let y = anchor_y.clamp(0.0, self.vh.max(1.0));
        self.zoom_anchor_x = x;
        self.zoom_anchor_y = y;
        let clamped_d = delta_log10.clamp(-12.0, 12.0);
        let old_span = self.log10_span;
        let new_span = (old_span + clamped_d).clamp(-900_000.0, 900_000.0);
        self.cursor
            .zoom_at_axis(old_span, new_span, y, self.vh * 0.5, self.vh);
        self.cursor_x
            .zoom_at_axis(old_span, new_span, x, self.vw * 0.5, self.vh);
        self.log10_span = new_span;
    }

    pub fn set_log10_span(&mut self, new_log10_span: f64) {
        self.fly_active = false;
        let target = new_log10_span.clamp(-900_000.0, 900_000.0);
        let d = target - self.log10_span;
        self.zoom_at_2d(d, self.vw * 0.5, self.vh * 0.5);
    }

    pub fn set_autopilot(&mut self, mode: i32) {
        self.autopilot_mode = mode.clamp(-1, 1);
        if self.autopilot_mode != 0 {
            self.fly_active = false;
            self.zoom_vel = 0.0;
            self.vel_x_px = 0.0;
            self.vel_y_px = 0.0;
        }
    }

    pub fn jump_to_now(&mut self) {
        self.autopilot_mode = 0;
        self.vel_x_px = 0.0;
        self.vel_y_px = 0.0;
        self.zoom_vel = 0.0;
        if self.cursor.mode == CursorMode::BigTime
            && self.cursor_x.mode == CursorMode::BigTime
            && (self.log10_span - 5.4).abs() < 35.0
        {
            self.fly_active = true;
            self.fly_progress = 0.0;
            self.fly_duration = 0.55;
            self.fly_start_span = self.log10_span;
            self.fly_target_span = 5.4;
            self.fly_start_big = self.cursor.big;
            self.fly_target_big = self.now_big;
            self.fly_start_x = self.cursor_x.big;
            self.fly_target_x = BigTime::zero();
            self.fly_has_pos = true;
            self.fly_has_x = true;
        } else {
            self.fly_active = false;
            self.cursor.mode = CursorMode::BigTime;
            self.cursor.big = self.now_big;
            self.cursor_x.mode = CursorMode::BigTime;
            self.cursor_x.big = BigTime::zero();
            self.log10_span = 5.4;
            self.cursor.sync_for_span(self.log10_span);
            self.cursor_x.sync_for_span(self.log10_span);
        }
    }

    pub fn jump_to_landmark(&mut self, idx: u32) {
        let i = idx as usize;
        if i >= LANDMARK_COUNT {
            return;
        }
        let spec = &LANDMARKS[i];
        if spec.is_now {
            self.jump_to_now();
            return;
        }
        let target_big = BigTime::zero().add_f64(spec.secs);
        self.autopilot_mode = 0;
        self.vel_x_px = 0.0;
        self.vel_y_px = 0.0;
        self.zoom_vel = 0.0;

        if self.cursor.mode == CursorMode::BigTime
            && self.cursor_x.mode == CursorMode::BigTime
            && (self.log10_span - spec.default_log10_span).abs() < 30.0
        {
            self.fly_active = true;
            self.fly_progress = 0.0;
            self.fly_duration = 0.65;
            self.fly_start_span = self.log10_span;
            self.fly_target_span = spec.default_log10_span;
            self.fly_start_big = self.cursor.big;
            self.fly_target_big = target_big;
            self.fly_start_x = self.cursor_x.big;
            self.fly_target_x = BigTime::zero();
            self.fly_has_pos = true;
            self.fly_has_x = true;
        } else {
            self.fly_active = false;
            self.cursor.mode = CursorMode::BigTime;
            self.cursor.big = target_big;
            self.cursor_x.mode = CursorMode::BigTime;
            self.cursor_x.big = BigTime::zero();
            self.log10_span = spec.default_log10_span;
            self.cursor.sync_for_span(self.log10_span);
            self.cursor_x.sync_for_span(self.log10_span);
        }
    }

    pub fn zoom_to_level(&mut self, level_id: i32) {
        self.autopilot_mode = 0;
        self.vel_x_px = 0.0;
        self.vel_y_px = 0.0;
        self.zoom_vel = 0.0;
        let target_span = level_nominal_log10(level_id) + 0.08;
        if self.cursor.mode == CursorMode::BigTime {
            self.fly_active = true;
            self.fly_progress = 0.0;
            self.fly_duration = 0.50;
            self.fly_start_span = self.log10_span;
            self.fly_target_span = target_span;
            self.fly_has_pos = false;
            self.fly_has_x = false;
        } else {
            self.set_log10_span(target_span);
        }
    }

    pub fn zoom_to_tile(&mut self, tile_index: u32) {
        let idx = tile_index as usize;
        if idx >= self.hud.tile_count as usize || idx >= MAX_TILES {
            return;
        }
        self.autopilot_mode = 0;
        self.vel_x_px = 0.0;
        self.vel_y_px = 0.0;
        self.zoom_vel = 0.0;

        match self.tile_anchors[idx] {
            TargetAnchor::Big {
                start,
                x_big,
                target_log10,
            } => {
                if self.cursor.mode == CursorMode::BigTime
                    && self.cursor_x.mode == CursorMode::BigTime
                    && (self.log10_span - target_log10).abs() < 25.0
                {
                    self.fly_active = true;
                    self.fly_progress = 0.0;
                    self.fly_duration = 0.48;
                    self.fly_start_span = self.log10_span;
                    self.fly_target_span = target_log10;
                    self.fly_start_big = self.cursor.big;
                    self.fly_target_big = start;
                    self.fly_start_x = self.cursor_x.big;
                    self.fly_target_x = x_big;
                    self.fly_has_pos = true;
                    self.fly_has_x = true;
                } else {
                    self.fly_active = false;
                    self.cursor.mode = CursorMode::BigTime;
                    self.cursor.big = start;
                    self.cursor_x.mode = CursorMode::BigTime;
                    self.cursor_x.big = x_big;
                    self.log10_span = target_log10;
                    self.cursor.sync_for_span(self.log10_span);
                    self.cursor_x.sync_for_span(self.log10_span);
                }
            }
            TargetAnchor::UltraMicro {
                exp10,
                index,
                col_index,
                target_log10,
            } => {
                self.fly_active = false;
                self.cursor.mode = CursorMode::UltraMicro;
                self.cursor_x.mode = CursorMode::UltraMicro;
                let diff = exp10 - self.cursor.micro_exp;
                if diff.abs() <= 14 {
                    self.cursor.micro_val = (index as f64 + 0.5) * pow10_f64(diff);
                    self.cursor_x.micro_val = (col_index as f64) * pow10_f64(diff);
                }
                self.log10_span = target_log10;
                self.cursor.sync_for_span(self.log10_span);
                self.cursor_x.sync_for_span(self.log10_span);
            }
            TargetAnchor::UltraMacro {
                y_exp,
                index,
                col_index,
                target_log10,
            } => {
                self.fly_active = false;
                self.cursor.mode = CursorMode::UltraMacro;
                self.cursor_x.mode = CursorMode::UltraMacro;
                let years_as_secs_exp = y_exp + 7;
                let diff = years_as_secs_exp - self.cursor.macro_exp;
                if diff.abs() <= 14 {
                    self.cursor.macro_val =
                        (index as f64 + 0.5) * 3.155_695_2 * pow10_f64(diff);
                    self.cursor_x.macro_val =
                        (col_index as f64) * 3.155_695_2 * pow10_f64(diff);
                }
                self.log10_span = target_log10;
                self.cursor.sync_for_span(self.log10_span);
                self.cursor_x.sync_for_span(self.log10_span);
            }
        }
    }

    pub fn tick(&mut self, dt_sec: f64, now_ms: f64, vw: f64, vh: f64) -> u32 {
        self.vw = vw.max(120.0);
        self.vh = vh.max(120.0);
        self.now_ms = now_ms;
        self.now_big = BigTime::from_unix_ms(now_ms);

        let dt = dt_sec.clamp(0.0, 0.08);

        // 1. Update physics / autopilot / fly-to animation
        if self.fly_active && dt > 0.0 {
            self.fly_progress += dt / self.fly_duration.max(0.1);
            let t = self.fly_progress.min(1.0);
            let ease = 1.0 - (1.0 - t) * (1.0 - t) * (1.0 - t); // cubic ease-out

            let next_span = self.fly_start_span + (self.fly_target_span - self.fly_start_span) * ease;
            self.log10_span = next_span;

            if self.fly_has_pos {
                let diff = self.fly_target_big.sub_to_f64(&self.fly_start_big);
                self.cursor.mode = CursorMode::BigTime;
                self.cursor.big = self.fly_start_big.add_f64(diff * ease);
            }
            if self.fly_has_x {
                let diff_x = self.fly_target_x.sub_to_f64(&self.fly_start_x);
                self.cursor_x.mode = CursorMode::BigTime;
                self.cursor_x.big = self.fly_start_x.add_f64(diff_x * ease);
            }
            self.cursor.sync_for_span(self.log10_span);
            self.cursor_x.sync_for_span(self.log10_span);
            if t >= 1.0 {
                self.fly_active = false;
            }
        } else {
            if self.autopilot_mode != 0 && dt > 0.0 {
                let rate = if self.autopilot_mode < 0 { -0.72 } else { 0.72 };
                self.zoom_at_2d(rate * dt, self.vw * 0.5, self.vh * 0.5);
            }
            if (self.vel_y_px.abs() > 1.5 || self.vel_x_px.abs() > 1.5) && dt > 0.0 {
                self.cursor
                    .pan_pixels(self.vel_y_px * dt, self.vh, self.log10_span);
                self.cursor_x
                    .pan_pixels(self.vel_x_px * dt, self.vh, self.log10_span);
                let decay = (-6.2 * dt).exp();
                self.vel_x_px *= decay;
                self.vel_y_px *= decay;
            } else if dt > 0.0 {
                self.vel_x_px = 0.0;
                self.vel_y_px = 0.0;
            }
            if self.zoom_vel.abs() > 0.002 && dt > 0.0 {
                let z = self.zoom_vel * dt;
                self.zoom_at_2d(z, self.zoom_anchor_x, self.zoom_anchor_y);
                let decay = (-8.0 * dt).exp();
                self.zoom_vel *= decay;
            } else if dt > 0.0 {
                self.zoom_vel = 0.0;
            }
        }

        self.cursor.sync_for_span(self.log10_span);
        self.cursor_x.sync_for_span(self.log10_span);

        // 2. Reset per-frame arenas
        self.strings.reset();
        self.hud = HudState::zeroed();
        self.hud.log10_span = self.log10_span;
        self.hud.autopilot_mode = self.autopilot_mode;
        self.hud.span_exp_i32 = self.log10_span.floor() as i32;
        self.breadcrumb_count = 0;

        // 3. Emit visible 2D square tiles across active temporal hierarchy
        let mut tile_count: usize = 0;
        let mut dot_count: u32 = 0;
        let mut solo_active = false;
        let mut solo_label = (0u32, 0u32);

        // Find primary level (the level whose typical screen height is closest to ~0.35 * vh, i.e., ~3 tiles per screen)
        let target_h_log10 = self.log10_span - 0.55;
        let primary_level = find_closest_level(target_h_log10);
        self.hud.primary_level = primary_level;

        // Emit levels from largest (macro) to smallest (micro) so outer frames render behind child tiles/dots
        let mut lvl = primary_level + 2;
        let min_lvl = primary_level - 2;

        while lvl >= min_lvl {
            let nom_log10 = level_nominal_log10(lvl);
            let typical_h = 10.0_f64.powf(nom_log10 - self.log10_span) * self.vh;
            if typical_h >= 2.2 && typical_h <= self.vw.max(self.vh) * 14.0 {
                self.emit_level_tiles(
                    lvl,
                    lvl == primary_level,
                    &mut tile_count,
                    &mut dot_count,
                    &mut solo_active,
                    &mut solo_label,
                );
            }
            lvl -= 1;
        }

        // 4. Populate breadcrumbs for ancestor levels above primary_level
        let mut bc_idx = 0usize;
        let mut ancestor_step = 4i32;
        while ancestor_step >= 0 && bc_idx < MAX_BREADCRUMBS {
            let bc_lvl = primary_level + ancestor_step;
            let (off, len) = self.write_level_badge(bc_lvl);
            self.breadcrumbs[bc_idx] = BreadcrumbItem {
                level_id: bc_lvl,
                label_off: off,
                label_len: len,
                _pad: 0,
            };
            bc_idx += 1;
            ancestor_step -= 1;
        }
        self.breadcrumb_count = bc_idx;

        // 5. Write HUD center readout, scale readout, and project NOW + Landmarks
        self.hud.tile_count = tile_count as u32;
        self.hud.dot_count = dot_count;
        self.hud.solo_tile_active = if solo_active { 1 } else { 0 };
        self.hud.solo_label_off = solo_label.0;
        self.hud.solo_label_len = solo_label.1;

        let (c_off, c_len) = self.format_center_readout();
        self.hud.center_label_off = c_off;
        self.hud.center_label_len = c_len;

        let (s_off, s_len) = self.write_scale_readout(self.log10_span);
        self.hud.scale_label_off = s_off;
        self.hud.scale_label_len = s_len;

        self.update_now_and_landmarks();

        tile_count as u32
    }

    fn project_big_to_y(&self, t: &BigTime) -> f64 {
        let dt_secs = t.sub_to_f64(&self.cursor.big);
        let px_per_sec = self.vh * 10.0_f64.powf(-self.log10_span);
        self.vh * 0.5 + dt_secs * px_per_sec
    }

    fn update_now_and_landmarks(&mut self) {
        if self.cursor.mode == CursorMode::BigTime {
            let now_y = self.project_big_to_y(&self.now_big);
            let px_per_sec = self.vh * 10.0_f64.powf(-self.log10_span);
            let now_x = self.vw * 0.5 - self.cursor_x.big.to_f64() * px_per_sec;
            self.hud.now_screen_y = if now_y.is_finite() { now_y as f32 } else { -9999.0 };
            self.hud.now_screen_x = if now_x.is_finite() { now_x as f32 } else { -9999.0 };
            self.hud.now_visible = if now_y.is_finite() && now_y >= -40.0 && now_y <= self.vh + 40.0 {
                1
            } else {
                0
            };

            let big_f = self.cursor.big.to_f64();
            for (i, spec) in LANDMARKS.iter().enumerate() {
                let y = if spec.is_now {
                    now_y
                } else if big_f.abs() < 1e22 {
                    // Use exact BigTime difference near human era, direct f64 difference for cosmic eras
                    let lm_big = BigTime::zero().add_f64(spec.secs);
                    self.project_big_to_y(&lm_big)
                } else {
                    self.vh * 0.5 + (spec.secs - big_f) * px_per_sec
                };
                let vis = if y.is_finite() && y >= -60.0 && y <= self.vh + 60.0 {
                    1
                } else {
                    0
                };
                let (n_off, n_len) = self.strings.push_str(spec.name);
                let (e_off, e_len) = self.strings.push_str(spec.era);
                self.landmarks[i] = LandmarkItem {
                    screen_y: if y.is_finite() { y as f32 } else { -9999.0 },
                    visible: vis,
                    is_now: if spec.is_now { 1 } else { 0 },
                    name_off: n_off,
                    name_len: n_len,
                    era_off: e_off,
                    era_len: e_len,
                    _pad: 0,
                };
            }
        } else {
            self.hud.now_visible = 0;
            self.hud.now_screen_y = -9999.0;
            self.hud.now_screen_x = -9999.0;
            for (i, spec) in LANDMARKS.iter().enumerate() {
                let (n_off, n_len) = self.strings.push_str(spec.name);
                let (e_off, e_len) = self.strings.push_str(spec.era);
                self.landmarks[i] = LandmarkItem {
                    screen_y: -9999.0,
                    visible: 0,
                    is_now: if spec.is_now { 1 } else { 0 },
                    name_off: n_off,
                    name_len: n_len,
                    era_off: e_off,
                    era_len: e_len,
                    _pad: 0,
                };
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_level_tiles(
        &mut self,
        level_id: i32,
        is_primary: bool,
        tile_count: &mut usize,
        dot_count: &mut u32,
        solo_active: &mut bool,
        solo_label: &mut (u32, u32),
    ) {
        if *tile_count >= MAX_TILES {
            return;
        }
        match self.cursor.mode {
            CursorMode::UltraMicro => {
                self.emit_ultra_micro_level(
                    level_id,
                    is_primary,
                    tile_count,
                    dot_count,
                    solo_active,
                    solo_label,
                );
            }
            CursorMode::UltraMacro => {
                self.emit_ultra_macro_level(
                    level_id,
                    is_primary,
                    tile_count,
                    dot_count,
                    solo_active,
                    solo_label,
                );
            }
            CursorMode::BigTime => {
                self.emit_bigtime_level(
                    level_id,
                    is_primary,
                    tile_count,
                    dot_count,
                    solo_active,
                    solo_label,
                );
            }
        }
    }

    #[inline]
    fn solo_target_log10(&self, level_id: i32) -> f64 {
        let aspect_pad = (self.vw.max(self.vh) / self.vh).max(1.0).log10() + 0.06;
        level_nominal_log10(level_id) - aspect_pad
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_ultra_micro_level(
        &mut self,
        level_id: i32,
        is_primary: bool,
        tile_count: &mut usize,
        dot_count: &mut u32,
        solo_active: &mut bool,
        solo_label: &mut (u32, u32),
    ) {
        let px_per_unit = self.vh * 10.0_f64.powf((self.cursor.micro_exp as f64) - self.log10_span);
        let step_exp = level_id;
        let diff = step_exp - self.cursor.micro_exp;
        if diff.abs() > 14 {
            return;
        }
        let step_units = pow10_f64(diff);
        let half_units = (self.vh * 0.6) / px_per_unit.max(1e-30);
        let k_start = ((self.cursor.micro_val - half_units) / step_units).floor() as i64;
        let k_end = ((self.cursor.micro_val + half_units) / step_units).ceil() as i64;
        let clamped_end = k_end.min(k_start + 450);
        let target_log10 = self.solo_target_log10(level_id);

        let sub_str = self.format_pow10_duration(step_exp);
        let mut k = k_start;
        while k <= clamped_end && *tile_count < MAX_TILES {
            let start_u = (k as f64) * step_units;
            let end_u = ((k + 1) as f64) * step_units;
            let y_top = self.vh * 0.5 + (start_u - self.cursor.micro_val) * px_per_unit;
            let y_bottom = self.vh * 0.5 + (end_u - self.cursor.micro_val) * px_per_unit;

            let mut lbl_buf = [0u8; 40];
            let lbl_str = fmt_micro_index(k, step_exp, &mut lbl_buf);
            let lbl = self.strings.push_str(lbl_str);

            self.emit_square_row(
                y_top,
                y_bottom,
                level_id,
                is_primary,
                false,
                k,
                k as u64,
                lbl,
                sub_str,
                RowAnchorKind::UltraMicro {
                    exp10: step_exp,
                    row_index: k,
                    target_log10,
                },
                tile_count,
                dot_count,
                solo_active,
                solo_label,
            );
            k += 1;
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_ultra_macro_level(
        &mut self,
        level_id: i32,
        is_primary: bool,
        tile_count: &mut usize,
        dot_count: &mut u32,
        solo_active: &mut bool,
        solo_label: &mut (u32, u32),
    ) {
        if level_id < 11 {
            return;
        }
        let y_exp = level_id - 7;
        // 1 tile = 10^y_exp * 3.1556952e7 s = 3.1556952 * 10^(y_exp + 7) s
        let secs_exp = y_exp + 7;
        let diff = secs_exp - self.cursor.macro_exp;
        if diff.abs() > 14 {
            return;
        }
        let px_per_unit = self.vh * 10.0_f64.powf((self.cursor.macro_exp as f64) - self.log10_span);
        let step_units = 3.155_695_2 * pow10_f64(diff);
        let half_units = (self.vh * 0.6) / px_per_unit.max(1e-30);
        let k_start = ((self.cursor.macro_val - half_units) / step_units).floor() as i64;
        let k_end = ((self.cursor.macro_val + half_units) / step_units).ceil() as i64;
        let clamped_end = k_end.min(k_start + 450);
        let target_log10 = self.solo_target_log10(level_id);

        let sub = self.format_year_power_duration(y_exp);
        let mut k = k_start;
        while k <= clamped_end && *tile_count < MAX_TILES {
            let start_u = (k as f64) * step_units;
            let end_u = ((k + 1) as f64) * step_units;
            let y_top = self.vh * 0.5 + (start_u - self.cursor.macro_val) * px_per_unit;
            let y_bottom = self.vh * 0.5 + (end_u - self.cursor.macro_val) * px_per_unit;

            let lbl = self.strings.write_fmt(|w| {
                if k == 0 {
                    write!(w, "0..10^{} yr", y_exp)
                } else if k < 0 {
                    write!(w, "{} × 10^{} yr", k, y_exp)
                } else {
                    write!(w, "+{} × 10^{} yr", k, y_exp)
                }
            });

            self.emit_square_row(
                y_top,
                y_bottom,
                level_id,
                is_primary,
                false,
                k,
                k as u64,
                lbl,
                sub,
                RowAnchorKind::UltraMacro {
                    y_exp,
                    row_index: k,
                    target_log10,
                },
                tile_count,
                dot_count,
                solo_active,
                solo_label,
            );
            k += 1;
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_bigtime_level(
        &mut self,
        level_id: i32,
        is_primary: bool,
        tile_count: &mut usize,
        dot_count: &mut u32,
        solo_active: &mut bool,
        solo_label: &mut (u32, u32),
    ) {
        let px_per_sec = self.vh * 10.0_f64.powf(-self.log10_span);
        let half_span_secs = 0.65 * 10.0_f64.powf(self.log10_span);
        let target_log10 = self.solo_target_log10(level_id);

        // 1) Pure decimal power-of-10 sub-second levels (< 0)
        if level_id < 0 {
            if level_id < -144 {
                return;
            }
            let exp10 = level_id;
            let step_s = pow10_f64(exp10);
            let t_min = self.cursor.big.add_f64(-half_span_secs);
            let mut cur = t_min.floor_pow10(exp10);
            let mut iter = 0i64;
            let sub = self.format_pow10_duration(exp10);

            while iter < 450 && *tile_count < MAX_TILES {
                let next = cur.add_pow10(exp10, 1);
                let y_top = self.project_big_to_y(&cur);
                let y_bottom = self.project_big_to_y(&next);
                if y_top > self.vh + 80.0 {
                    break;
                }
                if y_bottom >= -80.0 {
                    let lbl = self.format_subsecond_label(&cur, exp10);
                    let contains_now =
                        self.now_big.cmp(&cur) != core::cmp::Ordering::Less
                            && self.now_big.cmp(&next) == core::cmp::Ordering::Less;
                    let mid = cur.add_f64(step_s * 0.5);
                    let row_hash = cur.digits[15] as u64 ^ ((cur.digits[16] as u64) << 32);

                    self.emit_square_row(
                        y_top,
                        y_bottom,
                        level_id,
                        is_primary,
                        contains_now,
                        iter,
                        row_hash,
                        lbl,
                        sub,
                        RowAnchorKind::Big {
                            start: mid,
                            row_secs: step_s,
                            target_log10,
                        },
                        tile_count,
                        dot_count,
                        solo_active,
                        solo_label,
                    );
                }
                cur = next;
                iter += 1;
            }
            return;
        }

        // 2) Second through Millennium (0..=10) + Deep Cosmic Years (>= 11)
        if level_id <= 4 {
            // Fixed integer seconds steps: 1, 10, 60, 600, 3600
            let step_secs: i128 = match level_id {
                0 => 1,
                1 => 10,
                2 => 60,
                3 => 600,
                _ => 3600,
            };
            let Some(center_s) = self.cursor.big.to_i128_secs_floor() else {
                return;
            };
            let span_i = (half_span_secs.ceil() as i128).saturating_add(step_secs * 2);
            let min_s = center_s.saturating_sub(span_i);
            let max_s = center_s.saturating_add(span_i);
            let mut k = min_s.div_euclid(step_secs);
            let k_end = max_s.div_euclid(step_secs).min(k + 450);

            let sub = match level_id {
                0 => self.strings.push_str("1 s"),
                1 => self.strings.push_str("10 s"),
                2 => self.strings.push_str("1 min"),
                3 => self.strings.push_str("10 min"),
                _ => self.strings.push_str("1 hr"),
            };

            while k <= k_end && *tile_count < MAX_TILES {
                let s0 = k.saturating_mul(step_secs);
                let s1 = s0.saturating_add(step_secs);
                let cur = BigTime::from_i128_secs(s0);
                let next = BigTime::from_i128_secs(s1);
                let y_top = self.project_big_to_y(&cur);
                let y_bottom = self.project_big_to_y(&next);
                if y_bottom >= -80.0 && y_top <= self.vh + 80.0 {
                    let lbl = self.format_hms_label(level_id, s0);
                    let contains_now =
                        self.now_big.cmp(&cur) != core::cmp::Ordering::Less
                            && self.now_big.cmp(&next) == core::cmp::Ordering::Less;
                    let mid = BigTime::from_i128_secs(s0).add_f64((step_secs as f64) * 0.5);
                    self.emit_square_row(
                        y_top,
                        y_bottom,
                        level_id,
                        is_primary,
                        contains_now,
                        k as i64,
                        k as u64,
                        lbl,
                        sub,
                        RowAnchorKind::Big {
                            start: mid,
                            row_secs: step_secs as f64,
                            target_log10,
                        },
                        tile_count,
                        dot_count,
                        solo_active,
                        solo_label,
                    );
                }
                k += 1;
            }
            return;
        }

        if level_id == 5 {
            // Exact UTC Days
            let Some(center_s) = self.cursor.big.to_i128_secs_floor() else {
                return;
            };
            let span_days = (half_span_secs / 86400.0).ceil() as i128 + 2;
            let center_day = center_s.div_euclid(86_400);
            let mut d = center_day - span_days;
            let d_end = (center_day + span_days).min(d + 450);
            let sub = self.strings.push_str("24 h");

            while d <= d_end && *tile_count < MAX_TILES {
                let s0 = d * 86_400;
                let s1 = s0 + 86_400;
                let cur = BigTime::from_i128_secs(s0);
                let next = BigTime::from_i128_secs(s1);
                let y_top = self.project_big_to_y(&cur);
                let y_bottom = self.project_big_to_y(&next);
                if y_bottom >= -80.0 && y_top <= self.vh + 80.0 {
                    let (yr, mo, day) = civil_from_days(d as i64);
                    let wd = weekday_short(d as i64);
                    let ms = month_short(mo);
                    let lbl = self.strings.write_fmt(|w| {
                        if yr >= 1 && yr <= 9999 {
                            write!(w, "{}, {} {}", wd, ms, day)
                        } else {
                            write!(w, "{} {} ", ms, day)?;
                            write_year_human(w, yr)
                        }
                    });
                    let contains_now =
                        self.now_big.cmp(&cur) != core::cmp::Ordering::Less
                            && self.now_big.cmp(&next) == core::cmp::Ordering::Less;
                    let mid = BigTime::from_i128_secs(s0 + 43_200);
                    self.emit_square_row(
                        y_top,
                        y_bottom,
                        level_id,
                        is_primary,
                        contains_now,
                        d as i64,
                        d as u64,
                        lbl,
                        sub,
                        RowAnchorKind::Big {
                            start: mid,
                            row_secs: 86_400.0,
                            target_log10,
                        },
                        tile_count,
                        dot_count,
                        solo_active,
                        solo_label,
                    );
                }
                d += 1;
            }
            return;
        }

        if level_id == 6 {
            // Exact Proleptic Gregorian Months (handles 28/29/30/31 days!)
            let Some(center_s) = self.cursor.big.to_i128_secs_floor() else {
                return;
            };
            let center_day = center_s.div_euclid(86_400) as i64;
            let min_day = center_day.saturating_sub((half_span_secs / 86400.0).ceil() as i64 + 35);
            let max_day = center_day.saturating_add((half_span_secs / 86400.0).ceil() as i64 + 35);
            let (mut yr, mut mo, _) = civil_from_days(min_day);

            let mut iter = 0;
            while iter < 450 && *tile_count < MAX_TILES {
                let d0 = days_from_civil(yr, mo, 1);
                if d0 > max_day {
                    break;
                }
                let dim = days_in_month(yr, mo);
                let (nyr, nmo) = if mo == 12 { (yr + 1, 1) } else { (yr, mo + 1) };
                let d1 = days_from_civil(nyr, nmo, 1);

                let cur = BigTime::from_i128_secs((d0 as i128) * 86_400);
                let next = BigTime::from_i128_secs((d1 as i128) * 86_400);
                let y_top = self.project_big_to_y(&cur);
                let y_bottom = self.project_big_to_y(&next);

                if y_bottom >= -80.0 && y_top <= self.vh + 80.0 {
                    let lbl = self.strings.write_fmt(|w| {
                        write!(w, "{} ", month_short(mo))?;
                        write_year_human(w, yr)
                    });
                    let sub = self.strings.write_fmt(|w| write!(w, "{} d", dim));
                    let contains_now =
                        self.now_big.cmp(&cur) != core::cmp::Ordering::Less
                            && self.now_big.cmp(&next) == core::cmp::Ordering::Less;
                    let mid_s = ((d0 + d1) as i128) * 43_200;
                    let month_idx = yr * 12 + mo as i64;
                    self.emit_square_row(
                        y_top,
                        y_bottom,
                        level_id,
                        is_primary,
                        contains_now,
                        month_idx,
                        month_idx as u64,
                        lbl,
                        sub,
                        RowAnchorKind::Big {
                            start: BigTime::from_i128_secs(mid_s),
                            row_secs: ((d1 - d0) as f64) * 86_400.0,
                            target_log10,
                        },
                        tile_count,
                        dot_count,
                        solo_active,
                        solo_label,
                    );
                }
                yr = nyr;
                mo = nmo;
                iter += 1;
            }
            return;
        }

        if (7..=10).contains(&level_id) {
            // Year (1), Decade (10), Century (100), Millennium (1000) exact Gregorian calendar bounds
            let Some(center_s) = self.cursor.big.to_i128_secs_floor() else {
                return;
            };
            let span_yrs = (half_span_secs / GREGORIAN_YEAR_SECS).ceil() as i64 + 2;
            let step_yrs: i64 = match level_id {
                7 => 1,
                8 => 10,
                9 => 100,
                _ => 1000,
            };
            let center_day = center_s.div_euclid(86_400) as i64;
            let (approx_yr, _, _) = civil_from_days(center_day);
            let min_yr = approx_yr.saturating_sub(span_yrs + step_yrs);
            let max_yr = approx_yr.saturating_add(span_yrs + step_yrs);
            let mut y = min_yr.div_euclid(step_yrs) * step_yrs;
            let mut iter = 0;

            let sub = match level_id {
                7 => self.strings.push_str("1 yr"),
                8 => self.strings.push_str("10 yr"),
                9 => self.strings.push_str("100 yr"),
                _ => self.strings.push_str("1 kyr"),
            };

            while y <= max_yr && iter < 450 && *tile_count < MAX_TILES {
                let y_next = y + step_yrs;
                let d0 = days_from_civil(y, 1, 1);
                let d1 = days_from_civil(y_next, 1, 1);
                let cur = BigTime::from_i128_secs((d0 as i128) * 86_400);
                let next = BigTime::from_i128_secs((d1 as i128) * 86_400);
                let y_top = self.project_big_to_y(&cur);
                let y_bottom = self.project_big_to_y(&next);

                if y_bottom >= -80.0 && y_top <= self.vh + 80.0 {
                    let lbl = self.strings.write_fmt(|w| {
                        match level_id {
                            7 => write_year_human(w, y),
                            8 => {
                                write_year_human(w, y)?;
                                write!(w, "s")
                            }
                            _ => {
                                write_year_human(w, y)?;
                                write!(w, "–")?;
                                write_year_human(w, y_next - 1)
                            }
                        }
                    });
                    let tile_sub = if level_id == 7 {
                        let days = (d1 - d0) as i32;
                        self.strings.write_fmt(|w| write!(w, "{} d", days))
                    } else {
                        sub
                    };
                    let contains_now =
                        self.now_big.cmp(&cur) != core::cmp::Ordering::Less
                            && self.now_big.cmp(&next) == core::cmp::Ordering::Less;
                    let mid_s = ((d0 + d1) as i128) * 43_200;
                    self.emit_square_row(
                        y_top,
                        y_bottom,
                        level_id,
                        is_primary,
                        contains_now,
                        y.div_euclid(step_yrs),
                        y as u64,
                        lbl,
                        tile_sub,
                        RowAnchorKind::Big {
                            start: BigTime::from_i128_secs(mid_s),
                            row_secs: ((d1 - d0) as f64) * 86_400.0,
                            target_log10,
                        },
                        tile_count,
                        dot_count,
                        solo_active,
                        solo_label,
                    );
                }
                y = y_next;
                iter += 1;
            }
            return;
        }

        // 3) Deep Cosmic Years (level_id >= 11 -> 10^y_exp years, anchored to year 0000)
        let y_exp = level_id - 7;
        if y_exp > 130 {
            return;
        }
        // Step in seconds = 10^y_exp * 31_556_952
        // Use exact i128 math whenever both step and center fit in i128 (up to ~10^28 yr)
        if y_exp <= 26 {
            if let Some(center_s) = self.cursor.big.to_i128_secs_floor() {
                let mut step_years_i: i128 = 1;
                for _ in 0..y_exp {
                    step_years_i *= 10;
                }
                let step_secs_i = step_years_i.saturating_mul(GREGORIAN_YEAR_SECS_I128);
                let rel_center = center_s.saturating_sub(YEAR_ZERO_EPOCH_SECS);
                let span_i = (half_span_secs.ceil() as i128).saturating_add(step_secs_i * 2);
                let min_rel = rel_center.saturating_sub(span_i);
                let max_rel = rel_center.saturating_add(span_i);
                let mut k = min_rel.div_euclid(step_secs_i);
                let k_end = max_rel.div_euclid(step_secs_i).min(k + 450);
                let sub = self.format_year_power_duration(y_exp);

                while k <= k_end && *tile_count < MAX_TILES {
                    let s0 = YEAR_ZERO_EPOCH_SECS.saturating_add(k.saturating_mul(step_secs_i));
                    let s1 = s0.saturating_add(step_secs_i);
                    let cur = BigTime::from_i128_secs(s0);
                    let next = BigTime::from_i128_secs(s1);
                    let y_top = self.project_big_to_y(&cur);
                    let y_bottom = self.project_big_to_y(&next);
                    if y_bottom >= -80.0 && y_top <= self.vh + 80.0 {
                        let lbl = self.format_cosmic_year_label(k, y_exp);
                        let contains_now =
                            self.now_big.cmp(&cur) != core::cmp::Ordering::Less
                                && self.now_big.cmp(&next) == core::cmp::Ordering::Less;
                        let mid_s = s0.saturating_add(step_secs_i / 2);
                        self.emit_square_row(
                            y_top,
                            y_bottom,
                            level_id,
                            is_primary,
                            contains_now,
                            k as i64,
                            k as u64,
                            lbl,
                            sub,
                            RowAnchorKind::Big {
                                start: BigTime::from_i128_secs(mid_s),
                                row_secs: step_secs_i as f64,
                                target_log10,
                            },
                            tile_count,
                            dot_count,
                            solo_active,
                            solo_label,
                        );
                    }
                    k += 1;
                }
                return;
            }
        }
        // Very large BigTime cosmic scales (10^27 .. 10^130 yr)
        {
            let step_s = GREGORIAN_YEAR_SECS * pow10_f64(y_exp);
            let center_f = self.cursor.big.to_f64() - (YEAR_ZERO_EPOCH_SECS as f64);
            let k_start = ((center_f - half_span_secs) / step_s).floor() as i64;
            let k_end = ((center_f + half_span_secs) / step_s).ceil() as i64;
            let clamped_end = k_end.min(k_start + 450);
            let sub = self.format_year_power_duration(y_exp);
            let mut k = k_start;

            while k <= clamped_end && *tile_count < MAX_TILES {
                let s0 = (YEAR_ZERO_EPOCH_SECS as f64) + (k as f64) * step_s;
                let s1 = (YEAR_ZERO_EPOCH_SECS as f64) + ((k + 1) as f64) * step_s;
                let cur = BigTime::zero().add_f64(s0);
                let next = BigTime::zero().add_f64(s1);
                let y_top = self.vh * 0.5 + (s0 - self.cursor.big.to_f64()) * px_per_sec;
                let y_bottom = self.vh * 0.5 + (s1 - self.cursor.big.to_f64()) * px_per_sec;
                if y_bottom >= -80.0 && y_top <= self.vh + 80.0 {
                    let lbl = self.format_cosmic_year_label(k as i128, y_exp);
                    let contains_now =
                        self.now_big.cmp(&cur) != core::cmp::Ordering::Less
                            && self.now_big.cmp(&next) == core::cmp::Ordering::Less;
                    let mid = BigTime::zero().add_f64((s0 + s1) * 0.5);
                    self.emit_square_row(
                        y_top,
                        y_bottom,
                        level_id,
                        is_primary,
                        contains_now,
                        k,
                        k as u64,
                        lbl,
                        sub,
                        RowAnchorKind::Big {
                            start: mid,
                            row_secs: step_s,
                            target_log10,
                        },
                        tile_count,
                        dot_count,
                        solo_active,
                        solo_label,
                    );
                }
                k += 1;
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_square_row(
        &mut self,
        y_top: f64,
        y_bottom: f64,
        level_id: i32,
        is_primary: bool,
        row_contains_now: bool,
        row_index: i64,
        row_hash: u64,
        lbl: (u32, u32),
        base_sub: (u32, u32),
        anchor_kind: RowAnchorKind,
        tile_count: &mut usize,
        dot_count: &mut u32,
        solo_active: &mut bool,
        solo_label: &mut (u32, u32),
    ) {
        let h = (y_bottom - y_top).max(0.0);
        if h < 2.2 || y_bottom < -40.0 || y_top > self.vh + 40.0 {
            return;
        }

        // Stride very small dot-phase grids so dots remain evenly spaced and well within MAX_TILES
        let stride: i64 = if h < 22.0 {
            ((36.0 / h).ceil() as i64).max(1)
        } else {
            1
        };
        if stride > 1 && row_index.rem_euclid(stride) != 0 {
            return;
        }

        let center_col = match anchor_kind {
            RowAnchorKind::Big { .. } => {
                let px_per_sec = self.vh * 10.0_f64.powf(-self.log10_span);
                let step_secs = (h / px_per_sec.max(1e-300)).max(1e-300);
                self.cursor_x.big.to_f64() / step_secs
            }
            RowAnchorKind::UltraMicro { .. } => {
                let px_per_unit =
                    self.vh * 10.0_f64.powf((self.cursor_x.micro_exp as f64) - self.log10_span);
                let step_units = (h / px_per_unit.max(1e-30)).max(1e-30);
                self.cursor_x.micro_val / step_units
            }
            RowAnchorKind::UltraMacro { .. } => {
                let px_per_unit =
                    self.vh * 10.0_f64.powf((self.cursor_x.macro_exp as f64) - self.log10_span);
                let step_units = (h / px_per_unit.max(1e-30)).max(1e-30);
                self.cursor_x.macro_val / step_units
            }
        };

        // Cache base_sub bytes on stack so we can format column-qualified sub-labels without aliasing
        let mut base_buf = [0u8; 32];
        let base_len = (base_sub.1 as usize).min(32);
        if base_len > 0 {
            let start = base_sub.0 as usize;
            if start + base_len <= self.strings.buf.len() {
                base_buf[..base_len].copy_from_slice(&self.strings.buf[start..start + base_len]);
            }
        }

        let margin = h.min(4.0);
        let raw_min = (center_col + 0.5 - (self.vw * 0.5 + margin) / h).floor() as i64 - stride;
        let raw_max = (center_col + 0.5 + (self.vw * 0.5 + margin) / h).ceil() as i64 + stride;
        let mut col_k = raw_min.div_euclid(stride) * stride;
        let col_end = raw_max.min(col_k + 450 * stride);

        while col_k <= col_end && *tile_count < MAX_TILES {
            let cell_x_left = self.vw * 0.5 + ((col_k as f64) - 0.5 - center_col) * h;
            if cell_x_left + h <= -4.0 || cell_x_left >= self.vw + 4.0 {
                col_k += stride;
                continue;
            }

            let sub = if col_k == 0 || h < 24.0 {
                base_sub
            } else {
                self.strings.write_fmt(|w| {
                    if base_len > 0 {
                        if let Ok(s) = core::str::from_utf8(&base_buf[..base_len]) {
                            write!(w, "{} · ", s)?;
                        }
                    }
                    if col_k > 0 {
                        write!(w, "X+{}", col_k)
                    } else {
                        write!(w, "X{}", col_k)
                    }
                })
            };

            let anchor = match anchor_kind {
                RowAnchorKind::Big {
                    start,
                    row_secs,
                    target_log10,
                } => TargetAnchor::Big {
                    start,
                    x_big: BigTime::zero().add_f64((col_k as f64) * row_secs),
                    target_log10,
                },
                RowAnchorKind::UltraMicro {
                    exp10,
                    row_index,
                    target_log10,
                } => TargetAnchor::UltraMicro {
                    exp10,
                    index: row_index,
                    col_index: col_k,
                    target_log10,
                },
                RowAnchorKind::UltraMacro {
                    y_exp,
                    row_index,
                    target_log10,
                } => TargetAnchor::UltraMacro {
                    y_exp,
                    index: row_index,
                    col_index: col_k,
                    target_log10,
                },
            };

            let tile_id = hash_tile_id_2d(level_id, row_hash, col_k as u64);
            let contains_now = row_contains_now && col_k == 0;

            self.push_rendered_tile(
                *tile_count,
                y_top,
                y_bottom,
                cell_x_left,
                col_k,
                level_id,
                is_primary,
                contains_now,
                lbl,
                sub,
                tile_id,
                anchor,
                dot_count,
                solo_active,
                solo_label,
            );
            *tile_count += 1;
            col_k += stride;
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn push_rendered_tile(
        &mut self,
        idx: usize,
        y_top: f64,
        y_bottom: f64,
        cell_x_left: f64,
        col_k: i64,
        level_id: i32,
        is_primary: bool,
        contains_now: bool,
        lbl: (u32, u32),
        sub: (u32, u32),
        tile_id: u64,
        anchor: TargetAnchor,
        dot_count: &mut u32,
        solo_active: &mut bool,
        solo_label: &mut (u32, u32),
    ) {
        let h = (y_bottom - y_top).max(0.0);

        // Morph curve:
        // h <= 4px -> pure circular dot (morph_t = 0.0)
        // 4px..32px -> smoothstep dot -> rounded square tile (morph_t = 0.0..1.0)
        // 32px..0.88*vh -> crisp nested square tile (morph_t = 1.0)
        // >0.88*vh -> solo expanding square framing the viewport (morph_t = 1.0..2.0)
        let vh = self.vh;
        let vw = self.vw;
        let morph_t = if h <= 4.0 {
            0.0
        } else if h < 32.0 {
            smoothstep((h - 4.0) / 28.0)
        } else if h <= vh * 0.88 {
            1.0
        } else {
            1.0 + ((h / vh - 0.88) / 2.2).clamp(0.0, 1.0)
        };

        if morph_t < 0.28 {
            *dot_count += 1;
        }

        // Check if this square covers the entire viewport (solo container!)
        let is_solo =
            y_top <= 2.0 && y_bottom >= vh - 2.0 && cell_x_left <= 2.0 && (cell_x_left + h) >= vw - 2.0;
        if is_solo && !*solo_active {
            *solo_active = true;
            *solo_label = lbl;
        }

        // Dot diameter scales nicely from 2.4px to 5.6px while in dot phase;
        // Full tile width equals height (h) -> exact square!
        let dot_size = (h * 0.55).clamp(2.4, 5.6);
        let draw_w = if morph_t < 1.0 {
            dot_size + (h - dot_size) * morph_t
        } else {
            h
        };
        let x_left = cell_x_left + (h - draw_w) * 0.5;

        // Corner radius transitions seamlessly from perfect circle (dot_size/2) to crisp square corner
        let gap = if h > 16.0 { 3.0 } else { (h * 0.15).max(0.5) };
        let eff_h = if morph_t < 0.05 {
            dot_size
        } else {
            (h - gap).max(dot_size)
        };
        let pill_r = (draw_w.min(eff_h)) * 0.5;
        let target_r = if h > vh * 0.9 { 16.0 } else { 11.0 };
        let border_radius = if morph_t < 1.0 {
            pill_r + (target_r - pill_r) * morph_t
        } else {
            target_r.min(draw_w * 0.5)
        };

        // Opacity: dots gleam cleanly; huge ancestors gracefully fade as they expand past 4.5*max(vw, vh)
        let max_dim = vw.max(vh);
        let fade_out = if h > max_dim * 4.5 {
            (1.0 - (h / max_dim - 4.5) / 9.5).clamp(0.08, 1.0)
        } else {
            1.0
        };
        let fade_in = ((h - 2.2) / 2.2).clamp(0.25, 1.0);
        let opacity = fade_in * fade_out;

        let label_alpha = if h < 18.0 {
            0.0
        } else {
            smoothstep((h - 18.0) / 14.0) * fade_out
        };

        let (base_hue, sat, light) = scale_color(level_id);
        let hue = (base_hue + (col_k.rem_euclid(12) as f32) * 4.0) % 360.0;
        let mut flags = 0u32;
        if is_primary {
            flags |= FLAG_PRIMARY;
        }
        if contains_now {
            flags |= FLAG_CONTAINS_NOW;
        }
        if is_solo {
            flags |= FLAG_SOLO;
        }

        self.tiles[idx] = TileRecord {
            y_top: y_top as f32,
            y_bottom: y_bottom as f32,
            x_left: x_left as f32,
            width: draw_w as f32,
            border_radius: border_radius as f32,
            morph_t: morph_t as f32,
            opacity: opacity as f32,
            label_alpha: label_alpha as f32,
            hue,
            sat,
            light,
            level_id,
            label_off: lbl.0,
            label_len: lbl.1,
            sub_off: sub.0,
            sub_len: sub.1,
            flags,
            tile_id_lo: tile_id as u32,
            tile_id_hi: (tile_id >> 32) as u32,
            _pad: 0,
        };
        self.tile_anchors[idx] = anchor;
    }

    fn format_subsecond_label(&mut self, cur: &BigTime, exp10: i32) -> (u32, u32) {
        if exp10 >= -3 {
            // Milliseconds within the enclosing second (e.g. "420 ms" or "15:26:36.4")
            let ms = cur.subsec_nanos() / 1_000_000;
            if exp10 == -1 {
                return self.strings.write_fmt(|w| write!(w, ".{}00 s", ms / 100));
            } else if exp10 == -2 {
                return self.strings.write_fmt(|w| write!(w, ".{:02}0 s", ms / 10));
            } else {
                return self.strings.write_fmt(|w| write!(w, "{:03} ms", ms));
            }
        }
        if exp10 >= -30 {
            let group_exp = exp10.div_euclid(3) * 3;
            let triplet = cur.decimal_triplet_at(group_exp);
            let unit = si_subsec_unit(group_exp);
            return self.strings.write_fmt(|w| write!(w, "{:03} {}", triplet, unit));
        }
        // Deep scientific sub-quectosecond (e.g., Planck 10^-44 s and beyond!)
        let triplet = cur.decimal_triplet_at(exp10);
        let d = cur.decimal_digit_at(exp10);
        self.strings.write_fmt(|w| write!(w, "{} ({:03}) · 10^{} s", d, triplet, exp10))
    }

    fn format_hms_label(&mut self, level_id: i32, secs: i128) -> (u32, u32) {
        let day = secs.div_euclid(86_400) as i64;
        let sod = secs.rem_euclid(86_400) as u32;
        let h = sod / 3600;
        let m = (sod % 3600) / 60;
        let s = sod % 60;
        let (yr, mo, dy) = civil_from_days(day);
        self.strings.write_fmt(|w| match level_id {
            0 => write!(w, "{:02}:{:02}:{:02}", h, m, s),
            1 => write!(w, "{:02}:{:02}:{:02}–{:02}", h, m, s, s + 9),
            2 => write!(w, "{:02}:{:02}", h, m),
            3 => write!(w, "{:02}:{:02}–{:02}", h, m, m + 9),
            _ => {
                if h == 0 {
                    write!(w, "00:00 · {} {}", month_short(mo), dy)
                } else if yr >= 1 && yr <= 9999 {
                    write!(w, "{:02}:00", h)
                } else {
                    write!(w, "{:02}:00 ({} {})", h, month_short(mo), dy)
                }
            }
        })
    }

    fn format_cosmic_year_label(&mut self, k: i128, y_exp: i32) -> (u32, u32) {
        self.strings.write_fmt(|w| {
            // Friendly SI prefixes for Ga, Ma, ka when near cosmic/geologic epochs
            if y_exp == 9 {
                if k == 0 {
                    write!(w, "0 – +1 Ga")
                } else if k < 0 {
                    write!(w, "{} Ga BCE", -k)
                } else {
                    write!(w, "+{} Ga", k)
                }
            } else if y_exp == 8 {
                let abs_tenth = k.abs();
                if k < 0 {
                    write!(w, "-{}.{} Ga", abs_tenth / 10, abs_tenth % 10)
                } else {
                    write!(w, "+{}.{} Ga", abs_tenth / 10, abs_tenth % 10)
                }
            } else if y_exp == 6 {
                if k < 0 {
                    write!(w, "{} Ma BCE", -k)
                } else {
                    write!(w, "+{} Ma", k)
                }
            } else if y_exp == 5 {
                if k < 0 {
                    write!(w, "{} ka BCE", (-k) * 100)
                } else {
                    write!(w, "+{} ka", k * 100)
                }
            } else if y_exp == 4 {
                if k < 0 {
                    write!(w, "{} ka BCE", (-k) * 10)
                } else {
                    write!(w, "+{} ka", k * 10)
                }
            } else if k == 0 {
                write!(w, "0..10^{} yr", y_exp)
            } else if k < 0 {
                write!(w, "{} × 10^{} yr", k, y_exp)
            } else {
                write!(w, "+{} × 10^{} yr", k, y_exp)
            }
        })
    }

    fn format_pow10_duration(&mut self, exp10: i32) -> (u32, u32) {
        self.strings.write_fmt(|w| {
            if exp10 >= -30 && exp10 < 0 {
                let group = exp10.div_euclid(3) * 3;
                let rem = exp10.rem_euclid(3);
                let mult = match rem {
                    0 => 1,
                    1 => 10,
                    _ => 100,
                };
                write!(w, "{} {}", mult, si_subsec_unit(group))
            } else {
                write!(w, "10^{} s", exp10)
            }
        })
    }

    fn format_year_power_duration(&mut self, y_exp: i32) -> (u32, u32) {
        self.strings.write_fmt(|w| match y_exp {
            4 => write!(w, "10 kyr"),
            5 => write!(w, "100 kyr"),
            6 => write!(w, "1 Ma"),
            7 => write!(w, "10 Ma"),
            8 => write!(w, "100 Ma"),
            9 => write!(w, "1 Ga"),
            10 => write!(w, "10 Ga"),
            11 => write!(w, "100 Ga"),
            12 => write!(w, "1 Ta"),
            _ => write!(w, "10^{} yr", y_exp),
        })
    }

    fn write_level_badge(&mut self, level_id: i32) -> (u32, u32) {
        if level_id < 0 {
            self.format_pow10_duration(level_id)
        } else if level_id <= 10 {
            let label = match level_id {
                0 => "1 s",
                1 => "10 s",
                2 => "1 min",
                3 => "10 min",
                4 => "1 hr",
                5 => "1 day",
                6 => "1 mo",
                7 => "1 yr",
                8 => "10 yr",
                9 => "100 yr",
                _ => "1 kyr",
            };
            self.strings.push_str(label)
        } else {
            self.format_year_power_duration(level_id - 7)
        }
    }

    fn format_center_readout(&mut self) -> (u32, u32) {
        match self.cursor.mode {
            CursorMode::UltraMicro => {
                let exp = self.cursor.micro_exp;
                let val = self.cursor.micro_val;
                self.strings
                    .write_fmt(|w| write!(w, "Δ {:.2} · 10^{} s", val, exp))
            }
            CursorMode::UltraMacro => {
                let exp = self.cursor.macro_exp;
                let val = self.cursor.macro_val;
                self.strings
                    .write_fmt(|w| write!(w, "{:.3} · 10^{} s", val, exp))
            }
            CursorMode::BigTime => {
                if let Some(secs) = self.cursor.big.to_i128_secs_floor() {
                    let day = secs.div_euclid(86_400) as i64;
                    let sod = secs.rem_euclid(86_400) as u32;
                    let (yr, mo, dy) = civil_from_days(day);
                    if yr >= -999_999 && yr <= 999_999 {
                        let h = sod / 3600;
                        let m = (sod % 3600) / 60;
                        let s = sod % 60;
                        if self.log10_span < 0.0 {
                            let ms = self.cursor.big.subsec_nanos() / 1_000_000;
                            let us = (self.cursor.big.subsec_nanos() / 1_000) % 1_000;
                            if self.log10_span >= -3.5 {
                                return self.strings.write_fmt(|w| {
                                    write_year_human(w, yr)?;
                                    write!(w, "-{:02}-{:02} {:02}:{:02}:{:02}.{:03}", mo, dy, h, m, s, ms)
                                });
                            } else {
                                return self.strings.write_fmt(|w| {
                                    write_year_human(w, yr)?;
                                    write!(
                                        w,
                                        "-{:02}-{:02} {:02}:{:02}:{:02}.{:03}{:03}",
                                        mo, dy, h, m, s, ms, us
                                    )
                                });
                            }
                        } else if self.log10_span < 7.0 {
                            return self.strings.write_fmt(|w| {
                                write!(w, "{} {:02}, ", month_short(mo), dy)?;
                                write_year_human(w, yr)?;
                                write!(w, " · {:02}:{:02}:{:02} UTC", h, m, s)
                            });
                        } else {
                            return self.strings.write_fmt(|w| {
                                write!(w, "{} ", month_short(mo))?;
                                write_year_human(w, yr)
                            });
                        }
                    }
                }
                // Cosmic / Deep time formatted nicely in Ga / Ma / 10^N yr
                let s = self.cursor.big.to_f64();
                let yr_approx = s / GREGORIAN_YEAR_SECS;
                let abs_yr = yr_approx.abs();
                self.strings.write_fmt(|w| {
                    if abs_yr >= 1e12 {
                        let e = abs_yr.log10().floor() as i32;
                        let m = yr_approx / pow10_f64(e);
                        write!(w, "{:+.2} × 10^{} yr", m, e)
                    } else if abs_yr >= 1e9 {
                        write!(w, "{:+.2} Ga", yr_approx * 1e-9)
                    } else if abs_yr >= 1e6 {
                        write!(w, "{:+.2} Ma", yr_approx * 1e-6)
                    } else {
                        write!(w, "{:+.0} kyr", yr_approx * 1e-3)
                    }
                })
            }
        }
    }

    fn write_scale_readout(&mut self, log10_span: f64) -> (u32, u32) {
        self.strings.write_fmt(|w| {
            if log10_span < -30.0 || log10_span > 22.0 {
                return write!(w, "10^{:.1} s / screen", log10_span);
            }
            let span_s = 10.0_f64.powf(log10_span);
            if span_s < 1e-24 {
                write!(w, "{:.1} rs / screen", span_s * 1e27)
            } else if span_s < 1e-21 {
                write!(w, "{:.1} ys / screen", span_s * 1e24)
            } else if span_s < 1e-18 {
                write!(w, "{:.1} zs / screen", span_s * 1e21)
            } else if span_s < 1e-15 {
                write!(w, "{:.1} as / screen", span_s * 1e18)
            } else if span_s < 1e-12 {
                write!(w, "{:.1} fs / screen", span_s * 1e15)
            } else if span_s < 1e-9 {
                write!(w, "{:.1} ps / screen", span_s * 1e12)
            } else if span_s < 1e-6 {
                write!(w, "{:.1} ns / screen", span_s * 1e9)
            } else if span_s < 1e-3 {
                write!(w, "{:.1} µs / screen", span_s * 1e6)
            } else if span_s < 1.0 {
                write!(w, "{:.1} ms / screen", span_s * 1e3)
            } else if span_s < 60.0 {
                write!(w, "{:.1} sec / screen", span_s)
            } else if span_s < 3600.0 {
                write!(w, "{:.1} min / screen", span_s / 60.0)
            } else if span_s < 86400.0 {
                write!(w, "{:.1} hr / screen", span_s / 3600.0)
            } else if span_s < GREGORIAN_YEAR_SECS {
                write!(w, "{:.1} days / screen", span_s / 86400.0)
            } else {
                let yr = span_s / GREGORIAN_YEAR_SECS;
                if yr < 1000.0 {
                    write!(w, "{:.1} yr / screen", yr)
                } else if yr < 1e6 {
                    write!(w, "{:.1} kyr / screen", yr * 1e-3)
                } else if yr < 1e9 {
                    write!(w, "{:.1} Ma / screen", yr * 1e-6)
                } else if yr < 1e12 {
                    write!(w, "{:.2} Ga / screen", yr * 1e-9)
                } else {
                    write!(w, "10^{:.1} yr / screen", yr.log10())
                }
            }
        })
    }
}

#[inline]
fn level_nominal_log10(level_id: i32) -> f64 {
    if level_id < 0 {
        level_id as f64
    } else if level_id <= 10 {
        match level_id {
            0 => 0.0,                 // 1 s
            1 => 1.0,                 // 10 s
            2 => 1.7781512503836436,  // 60 s
            3 => 2.7781512503836436,  // 600 s
            4 => 3.5563025007672873,  // 3600 s
            5 => 4.936513742478892,   // 86400 s
            6 => 6.419909,            // ~30.436875 d
            7 => LOG10_GREGORIAN_YEAR,
            8 => LOG10_GREGORIAN_YEAR + 1.0,
            9 => LOG10_GREGORIAN_YEAR + 2.0,
            _ => LOG10_GREGORIAN_YEAR + 3.0,
        }
    } else {
        LOG10_GREGORIAN_YEAR + (level_id - 7) as f64
    }
}

fn find_closest_level(target_log10: f64) -> i32 {
    if target_log10 < -0.5 {
        return target_log10.round() as i32;
    }
    if target_log10 > LOG10_GREGORIAN_YEAR + 3.5 {
        return ((target_log10 - LOG10_GREGORIAN_YEAR).round() as i32) + 7;
    }
    let mut best_lvl = 0;
    let mut best_dist = f64::INFINITY;
    for lvl in 0..=11 {
        let d = (level_nominal_log10(lvl) - target_log10).abs();
        if d < best_dist {
            best_dist = d;
            best_lvl = lvl;
        }
    }
    best_lvl
}

#[inline]
fn smoothstep(t: f64) -> f64 {
    let x = t.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

#[inline]
fn si_subsec_unit(group_exp: i32) -> &'static str {
    match group_exp {
        -3 => "ms",
        -6 => "µs",
        -9 => "ns",
        -12 => "ps",
        -15 => "fs",
        -18 => "as",
        -21 => "zs",
        -24 => "ys",
        -27 => "rs",
        _ => "qs",
    }
}

#[inline]
fn write_year_human(w: &mut ArenaWriter<'_>, year: i64) -> fmt::Result {
    if year >= 1 {
        write!(w, "{:04}", year)
    } else {
        write!(w, "{} BCE", 1 - year)
    }
}

#[derive(Clone, Copy)]
enum RowAnchorKind {
    Big {
        start: BigTime,
        row_secs: f64,
        target_log10: f64,
    },
    UltraMicro {
        exp10: i32,
        row_index: i64,
        target_log10: f64,
    },
    UltraMacro {
        y_exp: i32,
        row_index: i64,
        target_log10: f64,
    },
}

#[inline]
fn hash_tile_id_2d(level_id: i32, row: u64, col: u64) -> u64 {
    let mut x = row ^ ((level_id as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
    x ^= col.wrapping_mul(0xD6E8_FEB8_6659_FD93);
    x ^= x >> 30;
    x = x.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x ^= x >> 27;
    x
}

#[inline]
fn scale_color(level_id: i32) -> (f32, f32, f32) {
    // Smooth scale-mapped HSL palette:
    // Deep quantum (<-20) -> magenta/rose 315..290
    // Subsecond (-20..-1) -> electric violet/cyan 270..195
    // Human (0..6) -> cyan/sky/emerald 195..155
    // Historical (7..10) -> emerald/gold 150..42
    // Cosmic (>10) -> amber/indigo/violet cycling gracefully
    if level_id < -20 {
        let h = 290.0 + (((-level_id - 20) % 12) as f32) * 4.5;
        (h % 360.0, 78.0, 66.0)
    } else if level_id < 0 {
        let t = (level_id + 20) as f32 / 20.0;
        let h = 275.0 - t * 80.0; // 275 -> 195
        (h, 80.0, 62.0)
    } else if level_id <= 6 {
        let t = level_id as f32 / 6.0;
        let h = 195.0 - t * 40.0; // 195 -> 155
        (h, 76.0, 58.0)
    } else if level_id <= 10 {
        let t = (level_id - 6) as f32 / 4.0;
        let h = 155.0 - t * 112.0; // 155 -> 43
        (h, 78.0, 58.0)
    } else {
        let offset = ((level_id - 11) % 12) as f32;
        let h = (38.0 + offset * 22.0) % 360.0;
        (h, 75.0, 62.0)
    }
}

fn fmt_micro_index<'a>(k: i64, exp10: i32, buf: &'a mut [u8; 40]) -> &'a str {
    struct BufWriter<'b> {
        buf: &'b mut [u8; 40],
        pos: usize,
    }
    impl<'b> Write for BufWriter<'b> {
        fn write_str(&mut self, s: &str) -> fmt::Result {
            let b = s.as_bytes();
            let take = b.len().min(40 - self.pos);
            self.buf[self.pos..self.pos + take].copy_from_slice(&b[..take]);
            self.pos += take;
            Ok(())
        }
    }
    let mut w = BufWriter { buf, pos: 0 };
    let _ = write!(w, "{:+} · 10^{} s", k, exp10);
    let len = w.pos;
    core::str::from_utf8(&buf[..len]).unwrap_or("")
}
