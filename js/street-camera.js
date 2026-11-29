// The street camera (SPEC.md phase 17, milestone D): a hand-held tool. Its
// trigger is the shutter: the photo is taken from the camera's own position
// and lens, 3:2 (1920 x 1280), level when the camera is held within a few
// degrees of level, and kept in the page's photo roll like any photo taken
// in VR (saved from the page after VR). Photos keep measurements and
// drawings, never the fan, the held tools, menus, lasers or controllers.
//
// The back carries a small viewfinder screen: the view through the lens,
// about 192 x 128, refreshed a few times a second (fewer on Quest 2), and not
// at all when it faces away from you; nothing is written on the back (build 215's C5).
// It switches on with use mode (build-215 asks C10 §5): in the dock its screen
// is dark and there is no red frame; away from the other tools the screen
// shows the view and the frame is out. A camera whose screen is dark plainly
// won't shoot.
// No instruction on it for now (build 247's B1: the tag under its strap end
// clashed with the fan's "Camera" tag; its place is for the final design;
// 0ea704d has it). Its back holds the screen alone.
// After a shot its print rises out of the camera's top (build 247's C3, the
// user's thumbnail idea, the Designer's numbers): a small instant photo, 12 x
// 10.4 cm, the picture in its top 11 x 7.33 cm, and on its white border what
// became of it ("On the page / when you leave VR", "Only the last 50 / are
// kept", or on a grey picture "Didn't work: / try again"), 7 mm capitals (0.9°
// at 0.45 m). It rises in 0.3 s, stands 1 cm over the camera, facing you with
// no roll, 4.0 s, then sinks back in 0.5 s (0.15 s when a new shot comes).
// It is the confirmation: no note in front of the eyes. Never in photos. One lens, 24 mm, fixed: no choice to make (the
// user's simpler tools, 27 Nov 2026, three lenses and a dial before; 24 mm
// from build 247's B2, 28 mm before).

import * as THREE from 'three';
import { DEVICE } from './device.js';
import { COLOURS, FONT } from './theme.js';
import { canvasTexture } from './canvas-card.js';
import { CAP } from './type-ramp.js';
import { buildCamera, TOOL_COLOURS } from './tool-models.js';
import { FramingGuide } from './framing-guide.js';

const SCREEN = [192, 128]; // viewfinder pixels
const SCREEN_OFF = COLOURS.text; // the screen while off (in the dock): dark graphite
// Viewfinder frames: 4 a second, 2 on Quest 2 (a phone GPU); a frame after a slow one is skipped;
// it draws only out to VIEW_FAR (the tester's measurement: the whole home every 18th frame was a hitch).
const SLOW_GPU = DEVICE.quest2;
const SCREEN_EVERY = SLOW_GPU ? 0.5 : 0.25;
const VIEW_FAR = 15; // metres
const SLOW_FRAME = 1 / 60; // seconds: the last frame took longer, skip this viewfinder frame
// The print (build 247's C3): its card and picture (m), border, canvas and picture pixels (about 280 Quest 2 pixels see 11 cm at
// 0.45 m: 384 has headroom), the words' capitals, and its times (s).
export const PRINT = { size: [0.12, 0.104], photo: [0.11, 0.0733], border: 0.005, canvas: [420, 364], photoPx: [384, 256], cap: 0.007, gap: 0.004, above: 0.01, rise: 0.3, stay: 4.0, sink: 0.5, quick: 0.15 };
PRINT.px = Math.round(PRINT.cap * PRINT.canvas[0] / PRINT.size[0] / CAP.ui);
/** Its words: two short lines, the photo's fate. */
export const PRINT_TEXT = { kept: ['On the page', 'when you leave VR'], full: ['Only the last 50', 'are kept'], failed: ['Didn\'t work:', 'try again'] };
const LEVEL = THREE.MathUtils.degToRad(4); // held within this of level: the photo is levelled
const PHOTO = [1920, 1280]; // 3:2
const FILM_H = 24; // 35 mm film height (mm): vertical field of view from the focal length

/** The lens: its focal length (mm, 35 mm film). */
export const LENS = 24;

/** Eased in and out (0..1). */
const smooth = (k) => k * k * (3 - 2 * k);

/** Vertical field of view (degrees) of a focal length on 35 mm film (36 x 24). */
export const lensFov = (mm) => THREE.MathUtils.radToDeg(2 * Math.atan(FILM_H / 2 / mm));

export class StreetCamera {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.object = buildCamera();
		this.name = 'camera';
		this.live = true;
		this.lensPoint = this.object.getObjectByName('lens');
		this.screenPoint = this.object.getObjectByName('screen');
		// The viewfinder: a render target on a plane over the back screen.
		this.target = typeof document !== 'undefined' ? new THREE.WebGLRenderTarget(...SCREEN) : null;
		this.view = new THREE.PerspectiveCamera(lensFov(LENS), SCREEN[0] / SCREEN[1], 0.05, VIEW_FAR);
		this.screen = new THREE.Mesh(new THREE.PlaneGeometry(0.048, 0.032),
			new THREE.MeshBasicMaterial({ map: null, color: SCREEN_OFF, toneMapped: false })); // (dark until it is on: update)
		this.screen.position.copy(this.screenPoint.position).z += 0.0006;
		this.screen.name = 'viewfinder';
		this.object.add(this.screen);
		// (Nothing written on its back: the viewfinder alone.)
		this.held = null; // the hand holding it
		this.t = 0;
		this.prints = [];
		this.topY = new THREE.Box3().setFromObject(this.object).max.y; // (the body's top, in its own space: the print stands 1 cm over it)
		this.guide = new FramingGuide(xr); // the red frame where the photo's edges fall (js/framing-guide.js)
		this._lens = new THREE.Matrix4(); this._turn = new THREE.Matrix4().makeRotationY(Math.PI);
	}

	take(c) { this.held = c; } // (bare hands: the holding hand's pinch is the shutter, in use mode: build 215's C2, js/xr-tools.js)
	putBack() { this.held = null; this.guide.reset(); }

	/** The shutter. */
	trigger(c, phase) {
		if (phase !== 'down') return;
		this.shoot();
	}

	/** Takes the photo from the lens (as the menu's Photo did from the head). */
	shoot() {
		const xr = this.xr;
		if (xr.soundLevel !== 'off') xr.sound.play('shutter');
		if (this.held?.isController) xr.haptics.play(this.held, 'click');
		this.flash = 0.12;
		this.guide.shutter(); // (hidden while the shutter fires and the print pops)
		this.object.updateMatrixWorld(true);
		// From the same smoothed pose the red frame is drawn from, so the photo matches it (the UX review's C5);
		// before the frame's first pose, the lens (its empty's +Z looks out: turned round, as a photo camera looks along -Z).
		const eye = this.guide.poseMatrix() ?? this.lensPoint.matrixWorld.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI));
		for (const p of this.prints) p.sinking ??= { from: p.t, length: PRINT.quick }; // (a new shot: the old print sinks quickly)
		const pr = this.newPrint();
		xr.capturePhoto({ eye, width: PHOTO[0], height: PHOTO[1], fov: lensFov(LENS), level: LEVEL, onBlob: (blob) => this.print(blob, pr), onResult: (error, kept) => this.printResult(pr, error, kept) });
	}

	/** A print card, rising at once: its picture comes when the photo is read back, its words when it is kept (or not). */
	newPrint() {
		const [W, H] = PRINT.canvas, { canvas, texture } = canvasTexture(W, H);
		const m = new THREE.Mesh(new THREE.PlaneGeometry(...PRINT.size), new THREE.MeshBasicMaterial({ map: texture, color: texture ? 0xffffff : TOOL_COLOURS.paper, toneMapped: false, side: THREE.DoubleSide }));
		m.name = 'print';
		m.raycast = () => {};
		this.xr.hideFromPhotos('print', m);
		this.object.add(m);
		const p = { m, t: 0, canvas, texture, bmp: null, words: null, error: false };
		this.prints.push(p);
		this.drawPrint(p);
		this.placePrint(p);
		return p;
	}

	/** The print's picture: its card, the photo (or plain grey), its words. */
	drawPrint(p) {
		if (!p.canvas) return;
		const ctx = p.canvas.getContext('2d'), [W, H] = PRINT.canvas, k = W / PRINT.size[0];
		const b = PRINT.border * k, pw = PRINT.photo[0] * k, ph = PRINT.photo[1] * k;
		ctx.fillStyle = TOOL_COLOURS.paper; ctx.fillRect(0, 0, W, H);
		if (p.bmp && !p.error) ctx.drawImage(p.bmp, b, b, pw, ph);
		else { ctx.fillStyle = TOOL_COLOURS.soft; ctx.fillRect(b, b, pw, ph); }
		if (p.words) {
			ctx.fillStyle = COLOURS.text; ctx.font = `600 ${PRINT.px}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
			const band = H - (b + ph), pad = (band - (2 * PRINT.cap + PRINT.gap) * k) / 2, first = b + ph + pad + PRINT.cap * k;
			p.words.forEach((line, i) => ctx.fillText(line, W / 2, first + i * (PRINT.cap + PRINT.gap) * k));
		}
		p.texture.needsUpdate = true;
	}

	/** The photo's fate, from capturePhoto: kept, the roll full, or failed (a grey picture). */
	printResult(p, error, kept) {
		p.error = !!error;
		p.words = error ? PRINT_TEXT.failed : kept?.dropped ? PRINT_TEXT.full : PRINT_TEXT.kept;
		this.drawPrint(p);
	}

	/** Where a print is, t seconds after the shot: rising out of the camera's top, standing 1 cm over it, sinking back; turned to you. */
	placePrint(p) {
		const h = PRINT.size[1], top = this.topY, low = top - h / 2, high = top + PRINT.above + h / 2;
		const up = Math.min(1, p.t / PRINT.rise), s = p.sinking, down = s ? Math.min(1, (p.t - s.from) / s.length) : 0;
		const k = smooth(up) * (1 - smooth(down));
		p.m.position.set(0, low + (high - low) * k, 0);
		p.m.scale.setScalar(Math.max(0.01, 0.6 + 0.4 * k));
		p.m.visible = k > 0.02;
		if (this.xr.headWorld) p.m.lookAt(this.xr.headWorld()); // (no roll: three's lookAt keeps the world's up)
		return down >= 1;
	}

	/** The print's picture, from the photo just read back (resized off the main thread). p: its print (the newest, if none given). */
	print(blob, p = this.prints[this.prints.length - 1]) {
		if (typeof createImageBitmap === 'undefined' || !p) return;
		createImageBitmap(blob, { resizeWidth: PRINT.photoPx[0], resizeHeight: PRINT.photoPx[1], resizeQuality: 'medium' }).then((bmp) => {
			if (!this.prints.includes(p)) { bmp.close?.(); return; } // (gone meanwhile)
			p.bmp = bmp;
			this.drawPrint(p);
		}).catch(() => {});
	}

	/** True while held in use mode (away from the other tools: js/hold.js): the camera is on. */
	get on() { const h = this.xr.tools?.held; return !!this.held && h?.tool === this && h.mode === 'use'; }

	/** Once a frame (while held, and in the fan): the viewfinder, the flash, the prints. */
	update(dt) {
		const xr = this.xr, on = this.on;
		this.t += dt;
		// The screen: the view while on, dark (graphite) while off.
		if (on !== this.wasOn) {
			this.wasOn = on;
			this.screen.material.map = on ? this.target?.texture ?? null : null;
			this.screen.material.color.set(on && this.target ? 0xffffff : SCREEN_OFF);
			this.screen.material.needsUpdate = true;
			if (on) this.t = SCREEN_EVERY; // (the view at once)
		}
		// The framing guide: only while on (the lens empty's +Z looks out: turned round, as a camera).
		if (on || this.guide.group.visible) {
			this.object.updateMatrixWorld(true);
			this.guide.update(dt, on, this._lens.copy(this.lensPoint.matrixWorld).multiply(this._turn), lensFov(LENS));
		}
		// The viewfinder: only while held and facing you, a few times a second.
		// (After a slow frame, wait one more frame; never more than once in a row, or a slow device would never see it.)
		const slow = (xr.frameDt ?? 0) > SLOW_FRAME && !this.skipped;
		if (this.target && on && this.t >= SCREEN_EVERY && slow) this.skipped = true;
		else if (this.target && on && this.t >= SCREEN_EVERY) {
			this.skipped = false;
			this.t = 0;
			this.object.updateMatrixWorld(true);
			const back = new THREE.Vector3(0, 0, 1).transformDirection(this.screenPoint.matrixWorld);
			const toEye = xr.headWorld().sub(this.screenPoint.getWorldPosition(new THREE.Vector3())).normalize();
			if (back.dot(toEye) > 0.2) this.renderView();
		}
		if (this.flash > 0) { this.flash = Math.max(0, this.flash - dt); if (on) this.screen.material.color.setScalar(this.flash > 0 ? 3 : 1); }
		for (const p of [...this.prints]) {
			p.t += dt;
			if (!p.sinking && p.t >= PRINT.rise + PRINT.stay) p.sinking = { from: p.t, length: PRINT.sink };
			if (this.placePrint(p)) { this.dropPrint(p); this.prints.splice(this.prints.indexOf(p), 1); }
		}
	}

	/** A print freed. */
	dropPrint(p) { p.m.removeFromParent(); p.m.geometry.dispose(); p.m.material.dispose(); p.texture?.dispose(); p.bmp?.close?.(); }

	/** Removes the prints (the camera went back to the fan: they never stay floating there). */
	clearPrints() {
		for (const p of this.prints) this.dropPrint(p);
		this.prints.length = 0;
	}

	/**
	 * Builds the drawing programs the viewfinder and the photo need, once, behind
	 * the fade when VR starts: drawing into an image uses other program variants
	 * than the headset's view, and building them on the first shot froze for
	 * about 0.2 s (the tester's measurement).
	 */
	warm() {
		const r = this.xr.renderer;
		if (!this.target || !r.compile || this.warmed) return;
		this.warmed = true;
		const halfFloat = r.extensions?.has?.('EXT_color_buffer_half_float') || r.extensions?.has?.('EXT_color_buffer_float');
		const photo = new THREE.WebGLRenderTarget(4, 4, { type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType, samples: 4 });
		const previous = r.getRenderTarget();
		try {
			for (const t of [this.target, photo]) { r.setRenderTarget(t); r.compile(this.xr.scene, this.view); }
		} catch (e) { console.warn('Camera warm-up skipped', e); } finally {
			r.setRenderTarget(previous);
			photo.dispose();
		}
	}

	/** Draws the view through the lens into the viewfinder (the interface hidden, as in photos). */
	renderView() {
		const xr = this.xr, r = xr.renderer;
		this.frames = (this.frames ?? 0) + 1; // (counted for the tests)
		this.lensPoint.updateMatrixWorld(true);
		this.view.matrixWorld.copy(this.lensPoint.matrixWorld).multiply(new THREE.Matrix4().makeRotationY(Math.PI));
		this.view.matrixWorld.decompose(this.view.position, this.view.quaternion, this.view.scale);
		this.view.updateMatrixWorld(true);
		xr.markInterface(); // (the viewfinder's camera shows the default layer only: no interface, the camera itself included)
		const xrOn = r.xr.enabled, previous = r.getRenderTarget();
		try {
			r.xr.enabled = false;
			xr.portals?.hide(); // (the viewfinder shows the walls whole)
			r.setRenderTarget(this.target);
			r.clear();
			r.render(xr.scene, this.view);
		} finally {
			xr.portals?.show();
			r.setRenderTarget(previous);
			r.xr.enabled = xrOn;
		}
	}
}
