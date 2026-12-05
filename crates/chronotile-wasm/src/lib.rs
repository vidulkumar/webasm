//! C-ABI WebAssembly entrypoint for the ChronoTile infinite-time engine.

mod bigtime;
mod calendar;
mod engine;

use engine::{BreadcrumbItem, Engine, HudState, LandmarkItem, TileRecord};

static mut ENGINE: Engine = Engine::new();

#[inline]
#[allow(static_mut_refs)]
fn eng() -> &'static mut Engine {
    // WebAssembly is single-threaded here; all access goes through exported C ABI functions.
    unsafe { &mut ENGINE }
}

#[no_mangle]
pub extern "C" fn init(now_ms: f64, initial_log10_span: f64) {
    eng().init(now_ms, initial_log10_span);
}

#[no_mangle]
pub extern "C" fn tick(dt_sec: f64, now_ms: f64, vw: f64, vh: f64) -> u32 {
    eng().tick(dt_sec, now_ms, vw, vh)
}

#[no_mangle]
pub extern "C" fn pan_pixels(dy_pixels: f64) {
    eng().pan_pixels(dy_pixels);
}

#[no_mangle]
pub extern "C" fn pan_pixels_2d(dx_pixels: f64, dy_pixels: f64) {
    eng().pan_pixels_2d(dx_pixels, dy_pixels);
}

#[no_mangle]
pub extern "C" fn set_fling(vy_px_per_sec: f64) {
    eng().set_fling(vy_px_per_sec);
}

#[no_mangle]
pub extern "C" fn set_fling_2d(vx_px_per_sec: f64, vy_px_per_sec: f64) {
    eng().set_fling_2d(vx_px_per_sec, vy_px_per_sec);
}

#[no_mangle]
pub extern "C" fn zoom_at(delta_log10: f64, anchor_y: f64) {
    eng().zoom_at(delta_log10, anchor_y);
}

#[no_mangle]
pub extern "C" fn zoom_at_2d(delta_log10: f64, anchor_x: f64, anchor_y: f64) {
    eng().zoom_at_2d(delta_log10, anchor_x, anchor_y);
}

#[no_mangle]
pub extern "C" fn set_log10_span(new_log10_span: f64) {
    eng().set_log10_span(new_log10_span);
}

#[no_mangle]
pub extern "C" fn zoom_to_tile(tile_index: u32) {
    eng().zoom_to_tile(tile_index);
}

#[no_mangle]
pub extern "C" fn zoom_to_level(level_id: i32) {
    eng().zoom_to_level(level_id);
}

#[no_mangle]
pub extern "C" fn jump_to_now() {
    eng().jump_to_now();
}

#[no_mangle]
pub extern "C" fn jump_to_landmark(index: u32) {
    eng().jump_to_landmark(index);
}

#[no_mangle]
pub extern "C" fn set_autopilot(mode: i32) {
    eng().set_autopilot(mode);
}

#[no_mangle]
pub extern "C" fn get_tiles_ptr() -> *const TileRecord {
    eng().tiles.as_ptr()
}

#[no_mangle]
pub extern "C" fn get_tile_stride() -> u32 {
    core::mem::size_of::<TileRecord>() as u32
}

#[no_mangle]
pub extern "C" fn get_strings_ptr() -> *const u8 {
    eng().strings.buf.as_ptr()
}

#[no_mangle]
pub extern "C" fn get_hud_ptr() -> *const HudState {
    &eng().hud as *const HudState
}

#[no_mangle]
pub extern "C" fn get_breadcrumbs_ptr() -> *const BreadcrumbItem {
    eng().breadcrumbs.as_ptr()
}

#[no_mangle]
pub extern "C" fn get_breadcrumb_count() -> u32 {
    eng().breadcrumb_count as u32
}

#[no_mangle]
pub extern "C" fn get_landmarks_ptr() -> *const LandmarkItem {
    eng().landmarks.as_ptr()
}

#[no_mangle]
pub extern "C" fn get_landmark_count() -> u32 {
    eng().landmarks.len() as u32
}
