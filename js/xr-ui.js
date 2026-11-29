// The headset's floating interface (SPEC.md, "Experience and controls" and
// C0 "Hands and touch"):
//
//   Keys     the main hand's keys (js/wrist-menu.js): ← Back and Settings,
//            always showing over that hand (build 215's C8; the orb went).
//   Wing     Settings opens the one settings wing beside the model, on the
//            main hand's side (js/wings.js: 0.55 m, 40-50° out, never over
//            the model), pressed by touch (js/touch.js) or by a controller's
//            laser. What it says and does: js/xr-menus.js. Its tabs: How to
//            move (js/guide.js: how to move here, for controllers or bare
//            hands, the build at its foot), View and General. The first
//            opening at each place in a session shows How to move; after
//            that, the last other tab used there (View at first; the
//            next-build asks 3.3, kept in xr.store.tabs). It closes with the
//            Settings key again, B/Y, moving between layers, or a press at
//            empty space (build 120's M1: a trigger pull, or a quick pinch,
//            aimed at nothing you can use: emptyPress()); there is no Close key.
//   Photo    the flash and note of a photo (the street camera, milestone D).
//   Hands    without hand joints: "Pick up your controllers" (C0.1).
//
// Each frame the mode calls buttons() and point(); point() claims, at the
// gate (js/interaction.js), the trigger of every controller whose laser is
// on the menus ('card'), and every grip while the card is open, so the mode
// leaves those alone.

import * as THREE from 'three';
import { NoteCard, Label } from './panel.js';
import { BUILD } from './version.js';
import { buildLabel } from './build-label.js';
import { headHeading } from './dollhouse-landing.js';
import { TOUCH, touchState, stepTouch, reset as resetTouch, ringSize } from './touch.js';
import { KEY } from './theme.js';
import { WING, placeWing, plinthWing, zoneOf } from './wings.js';
import { guideSheet } from './guide.js';
import { WristMenu, BACK_HOLD } from './wrist-menu.js';
import { handAimRay, pinchGate } from './gestures.js';
import { CLAIM } from './xr-targets.js';
import { KeyPad } from './keys.js';
import { holdsTool, isFree, claim } from './interaction.js'; // (the gate: who owns a button this frame)

const KEEP_CLEAR = CLAIM.near; // a press with the hand this near a live key or a wing is never "empty" (m)

// After a photo: the flash. What became of it is on the camera's print (js/street-camera.js, build 247's C3: the head-locked
// "Nice shot!" note went; it sat low in the middle of the view, slid with the head, and came where you weren't looking).

/** The other notes in front of the eyes: width (m), where. */
export const NOTES = { hands: { width: 0.6, at: [0, -0.08, -0.85] }, error: { width: 0.6, at: [0, -0.05, -0.8] } };

// The note while the Quest reports bare hands (milestone C0.1): their pinches
// do nothing until hands are supported (C0), so it says what will work.
export const HANDS_TEXT = { title: 'Pick up your controllers', line: 'This headset gives no hand tracking to CasaWalk.' };

// The safety net's card (js/safety.js): calm, honest, and always a way out.
export const LABEL_PX_LASER = Math.round(32 * 1.15); // the controllers' wing: row labels 15% larger (it may sit up to 0.75 m away)
export const ERROR_TEXT = {
	title: 'Something went wrong',
	line: '\u2190 Back returns to the page. The Meta button always leaves VR.',
	ending: 'Returning to the page\u2026',
};


/**
 * The Settings card's Close key (build 326's D4, the Designer's, after the user's BRINK reference): the most prominent key, a
 * raised orange pill ('primary'), "Close", capitals 1.6° at 0.55 m, 18 x 7.5 cm, centred under the card 3 cm below its lower
 * edge (the tallest tab's: the card's plane is sized for it, so it never jumps), 1 cm nearer the eyes, in the card's plane and
 * tilt, moving with it (the main-hand switch included). The card and the key keep clear of the house as one rectangle (lift:
 * the card's middle over that rectangle's). Pressed by touch, a controller's laser and trigger, or a bare pinch aimed at it
 * (a pinch at empty space closes too: the key and the gap count as outside). The header's close line went.
 */
export const CLOSE_KEY = { size: [0.18, 0.075], below: 0.03, nearer: 0.01, type: { readAt: 0.55, label: [1.4, 1.6], fit: 0.7 } };
/** The card with its Close key as one rectangle: the height added under the card (m), and how far the card's middle sits over the rectangle's. */
export const CLOSE_EXT = CLOSE_KEY.below + CLOSE_KEY.size[1], CLOSE_LIFT = CLOSE_EXT / 2;

export class XRUI {
	/** xr: the XRExperience (rig, camera, input, menus, mode, model, stage, ...). */
	constructor(xr) {
		this.xr = xr;
		this.menu = null; // the open settings wing (a Panel), or null
		this.menuPlace = null; // the place it opened at ('dollhouse' or 'walk')
		this.wrist = new WristMenu(xr);
		guideSheet.onLoad = () => this.menu?.draw(); // (the How to move pictures, once loaded)
		this.touches = []; // per input entry: its touch on the open board (js/touch.js)
		this.spent = new Set(); // controllers whose trigger closed the wings: claimed until let go
		this.buildPhotoFeedback();
		this.buildHandsNote();
		this.buildErrorNote();
		// The Close key (D4): the card's own key, at the gate as 'card' (rung 2); hung under the open card.
		this.closePad = new KeyPad(xr, 'card-close', CLOSE_KEY.type, 'card');
		this.closeKey = this.closePad.add('close', ...CLOSE_KEY.size, { pill: true });
		this.closePad.setSpec('close', { id: 'close', look: 'primary', label: 'Close' });
		xr.hideFromPhotos('hands-note', this.handsNote.mesh); xr.hideFromPhotos('safety', this.errorNote.mesh); xr.hideFromPhotos('close', this.closeKey.group);
	}

	// -----------------------------------------------------------------------
	// Notes and photo feedback
	// -----------------------------------------------------------------------

	/** The "Pick up your controllers" note, a little below eye level, in front of you. */
	buildHandsNote() {
		this.handsNote = new NoteCard(HANDS_TEXT.title, [{ small: true, text: HANDS_TEXT.line }], { width: NOTES.hands.width });
		this.handsNote.mesh.name = 'hands-note';
		this.handsNote.mesh.position.fromArray(NOTES.hands.at);
		this.handsNote.mesh.visible = false;
		this.xr.camera.add(this.handsNote.mesh);
	}

	/** The safety net's card, in front of you at eye level, over everything (it must show even when the world is broken). */
	buildErrorNote() {
		this.errorNote = new NoteCard(ERROR_TEXT.title, [{ small: true, text: ERROR_TEXT.line }], { width: NOTES.error.width });
		this.errorNote.mesh.name = 'error-note';
		this.errorNote.mesh.position.fromArray(NOTES.error.at);
		this.errorNote.mesh.renderOrder = 1004; // (over the veil round the eyes, 1002, and the ?stats line, 1003)
		this.errorNote.mesh.visible = false;
		this.xr.camera.add(this.errorNote.mesh);
	}

	/** Shows the error card; ending: the session is about to end. */
	showError(ending = false) {
		this.errorNote.lines = [{ small: true, text: ending ? ERROR_TEXT.ending : ERROR_TEXT.line }];
		this.errorNote.draw();
		this.errorNote.mesh.visible = true;
	}

	hideError() { this.errorNote.mesh.visible = false; }

	/** Shows the hands note while only bare hands are reported (called every frame). */
	showHandsNote() {
		this.handsNote.mesh.visible = this.xr.input.handsOnly();
	}

	/** Photo feedback: a short white flash (the veil, js/veil.js); what became of the photo is on the camera's print (build 247's C3). */
	buildPhotoFeedback() {
		this.photoFx = null; // { t, error }
	}

	/** After a photo: the flash, if it worked. */
	showPhotoResult(error) {
		this.photoFx = { t: 0, error };
	}

	/** Advances the flash (0.3 s). */
	runPhotoFx(dt) {
		const f = this.photoFx;
		if (!f) return;
		f.t += dt;
		this.xr.veil.set('flash', f.error ? 0 : Math.max(0, 0.75 * (1 - f.t / 0.3)), 0xffffff);
		if (f.t >= 0.3) { this.photoFx = null; this.xr.veil.set('flash', 0); }
	}

	// -----------------------------------------------------------------------
	// The board
	// -----------------------------------------------------------------------

	/**
	 * Puts the wing (a Panel) beside the model: 45° to the main hand's side
	 * (wingSide()), 15° below eye level, 0.55 m from the eyes, leaned back
	 * 20°, and out of the way of the model (js/wings.js: moves outward, then
	 * up, if it would cover it). side: +1 left, -1 right. The heading is where
	 * the head faces even looking down at the wrist (headHeading: a bare
	 * forward direction flattened is unstable then, and put a wing in front: build 120).
	 */
	placeWing(panel, side, headMatrix = this.xr.camera.matrix) {
		const xr = this.xr, mesh = panel.mesh, g = mesh.geometry.parameters;
		if (xr.mode === 'dollhouse' && xr.model && xr.plinthSize) { this.placeByPlinth(panel, side, headMatrix); return; }
		const head = new THREE.Vector3().setFromMatrixPosition(headMatrix);
		const yaw = this.wingYaw = headHeading(headMatrix); // (kept: the tests check the wing against this front)
		let zone = null;
		if (xr.mode === 'dollhouse' && xr.model) {
			// The model's box in the rig's space (where the wings live), seen from the eyes.
			const box = xr.modes.dollhouse.houseBox(), pts = [], rigBox = new THREE.Box3(); // (the house, not its lawn: conflict 13)
			xr.rig.updateMatrixWorld(true);
			for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) pts.push(xr.rig.worldToLocal(new THREE.Vector3(x, y, z)));
			rigBox.setFromPoints(pts);
			zone = zoneOf(rigBox, head, yaw);
		}
		const { az, el, dist, margin, clear } = placeWing(side, g.width, g.height + CLOSE_EXT, zone, { laser: xr.input.active().length > 0 }); // (controllers: lower, never up: build 215's B5; the card and its Close key as one: D4)
		panel.placed = { az, el, dist, margin, clear }; // (for the tests: where it went, and whether the model stays uncovered)
		const heading = yaw + az; // (a positive angle turns left)
		mesh.position.set(-Math.sin(heading) * Math.cos(el), Math.sin(el), -Math.cos(heading) * Math.cos(el)).multiplyScalar(dist).add(head);
		xr.rig.updateMatrixWorld(true);
		mesh.lookAt(xr.rig.localToWorld(head.clone()));
		mesh.rotateX(-WING.tilt);
		mesh.translateY(CLOSE_LIFT); // (the card over its Close key: the rectangle placed is both)
	}

	/**
	 * At the scale model (build 247's B9; js/wings.js plinthWing): the card is
	 * fixed beside the plinth, at 60° from the standing spot towards the main
	 * hand's side, 0.55 m out (0.65 m with controllers), 15° below the eyes,
	 * facing the standing spot's eye point; never where the head or the body
	 * happens to face (it followed the head's heading: build 247's A5). Only
	 * the eyes' height at opening is read.
	 */
	placeByPlinth(panel, side, headMatrix) {
		const xr = this.xr, mesh = panel.mesh, g = mesh.geometry.parameters, stage = xr.stage;
		xr.rig.updateMatrixWorld(true); stage.updateMatrixWorld(true);
		const eyeY = stage.worldToLocal(xr.rig.localToWorld(new THREE.Vector3().setFromMatrixPosition(headMatrix))).y;
		const { W, D } = xr.plinthSize, plinth = { halfW: W / 2, front: -(xr.plinthDistance - D / 2), back: -(xr.plinthDistance + D / 2), top: xr.plinthH };
		const zone = this.plinthZone(eyeY);
		const laser = xr.input.active().length > 0;
		const p = plinthWing(side, g.width, g.height + CLOSE_EXT, { eyeY, plinth, zone, laser }); // (the card and its Close key as one: D4)
		panel.placed = { az: p.az, el: p.el, dist: p.dist, margin: WING.minMargin, clear: p.clear, bearing: p.bearing, reach: p.reach, plinth: true };
		this.wingYaw = null; // (no head heading: the plinth's frame)
		const c = stage.localToWorld(new THREE.Vector3(p.centre.x, p.centre.y, p.centre.z));
		mesh.position.copy(xr.rig.worldToLocal(c.clone()));
		mesh.lookAt(stage.localToWorld(new THREE.Vector3(0, eyeY, 0)));
		mesh.rotateX(-WING.tilt);
		mesh.translateY(CLOSE_LIFT); // (the card over its Close key: the rectangle placed is both)
	}

	/**
	 * The house as seen from the standing spot's eye point (eyes eyeY high,
	 * facing the plinth): the zone a card beside the plinth keeps clear of
	 * (js/wings.js). Shared with the main-hand switch's landing place.
	 */
	plinthZone(eyeY) {
		const xr = this.xr, stage = xr.stage, box = xr.modes.dollhouse.houseBox(), pts = [];
		stage.updateMatrixWorld(true);
		for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) pts.push(stage.worldToLocal(new THREE.Vector3(x, y, z)));
		return zoneOf(new THREE.Box3().setFromPoints(pts), { x: 0, y: eyeY, z: 0 }, 0);
	}

	/** Left (-1) to right (+1): where the open wing sits as heard, from the head (the open sound's pan: B9, found by ear). */
	wingPan() {
		const xr = this.xr, m = this.menu?.mesh;
		if (!m) return 0;
		const to = m.getWorldPosition(new THREE.Vector3()).sub(xr.headWorld());
		to.y = 0;
		return to.lengthSq() ? THREE.MathUtils.clamp(to.normalize().dot(xr.viewAxes().right), -1, 1) : 0;
	}

	/**
	 * Opens this layer's settings wing (on the main hand's side) on `tab` if
	 * given; else, the first time at this place this session, on How to move,
	 * and after that on the last other tab used here (View at first: the
	 * next-build asks 3.3; per session, xr.store.tabs).
	 */
	openMenu(headMatrix, tab = null) {
		const xr = this.xr;
		this.closeMenu();
		const panel = xr.menus[xr.mode];
		if (!panel) return;
		const tabs = xr.store.tabs, place = xr.mode, first = !(place in tabs);
		if (first) tabs[place] = 'view';
		this.placeWing(panel, this.wingSide(), headMatrix);
		panel.labelPx = xr.input.active().length ? LABEL_PX_LASER : 32; // (the controllers' wing sits further away: its row labels 15% larger, build 215's B5)
		panel.setTab(tab ?? (first ? 'move' : tabs[place]));
		this.prepareGuide(panel);
		panel.hint = null; // (no close line: the Close key says it, D4)
		const g = panel.mesh.geometry.parameters;
		panel.mesh.add(this.closeKey.group);
		this.closeKey.group.position.set(0, -g.height / 2 - CLOSE_KEY.below - CLOSE_KEY.size[1] / 2, CLOSE_KEY.nearer);
		panel.draw();
		panel.setHover(null);
		panel.mesh.visible = true;
		this.menu = panel;
		this.menuPlace = xr.mode;
		this.feel(null, 'open', null, 1, xr.mode === 'dollhouse' ? this.wingPan() : 0); // (beside the plinth it may open out of view: heard from its side)
	}

	/** Which side the wing opens on: the main hand's (+1 left, -1 right). */
	wingSide() { return this.xr.mainHand === 'left' ? 1 : -1; }

	/** Closes the settings wing; the tab it showed (unless How to move) is the one it opens on next time at this place. */
	closeMenu() {
		if (this.menu) {
			if (this.menu.tab !== 'move') this.xr.store.tabs[this.menuPlace] = this.menu.tab;
			this.menu.mesh.visible = false;
			this.feel(null, 'close');
		}
		this.menu = null;
	}

	/** How to move (js/guide.js): for the input in hand, at this layer, and which build is running at its foot. */
	prepareGuide(panel) {
		const xr = this.xr, cell = panel.cells.get('guide');
		if (!cell) return;
		cell.kind = `${xr.mode === 'walk' ? 'walk' : 'dollhouse'}-${xr.input.active().length ? 'controllers' : 'hands'}`;
		// (A newer build live on the site: one calm line, here only; reloading is yours to choose, after VR.)
		cell.foot = buildLabel(BUILD) + (xr.newerBuild > BUILD.number ? ' · Newer version: reload after VR' : '');
	}

	/**
	 * Whether a press (a trigger pull, or a quick pinch) along the raycaster's
	 * ray lands on nothing you can use, so it closes the wings (build 120, M1).
	 * Usable: a wing, a key (the main hand's keys too), the fan, a tool, the doors and levels
	 * keys, the model's box, the plinth. Never empty with a tool in that hand,
	 * the fan open, or the hand (points: its fingertip, its pinch) within
	 * KEEP_CLEAR of a key or a wing. Gallery walls, the floor, the sky,
	 * and inside the home its walls and floors are empty.
	 */
	emptyPress(c, points = []) { return this.notEmpty(c, points) === null; }

	/** Why a press is not at empty space ('tool', 'fan', 'near', 'wing', 'keys', 'doors', 'plinth', 'model'), or null: it is (emptyPress). */
	notEmpty(c, points = []) {
		const xr = this.xr, r = xr.raycaster;
		if (xr.tools?.held?.c === c) return 'tool';
		const tools = (xr.claims ?? xr.claimSnapshot()).tools; // (the tools always show: a press is theirs only within reach of one, ladder rule 5)
		for (const p of points) if (p && tools.some((t) => t.distanceTo(p) < KEEP_CLEAR)) return 'fan';
		for (const p of points) if (p && xr.nearKey(p, KEEP_CLEAR, { by: c })) return 'near';
		for (const panel of this.openPanels()) if (r.intersectObject(panel.mesh, false).length) return 'wing';
		if (this.wrist.wearer !== c && this.wrist.group.visible && r.intersectObject(this.wrist.group, true).length) return 'keys'; // (their own hand's: the ray starts beside them)
		if (xr.mode === 'dollhouse' && xr.model) {
			const doll = xr.modes.dollhouse;
			if (doll.doorsLive && r.intersectObject(doll.doorGroup, true).length) return 'doors'; // (only live keys: faded doors take no presses, so they guard nothing)
			if (xr.pedestal?.visible && r.intersectObject(xr.pedestal, true).length) return 'plinth';
			if (r.ray.intersectsBox(doll.modelBox(this._box ??= new THREE.Box3()))) return 'model';
		}
		return null;
	}

	/**
	 * Early in the frame, after the held tools and before the fan (the ladder:
	 * the card is rung 2, the resting tools rung 5): while the card is open it
	 * owns every controller's grip (both hands are its own, §12.2), and a grip
	 * closes it and is spent, counting only once let go (the Designer, 28 Nov:
	 * a grip that did nothing would be a gesture claimed and ignored). A bare
	 * hand's closing fist does nothing while it is open (a relaxed hand drifts
	 * into a fist while reading; the quick pinch closes it).
	 */
	claimGrips() {
		const xr = this.xr;
		if (!this.openPanels().length || !xr.live('card')) return; // (the card on its way in the main-hand switch: inert; presence, P4)
		for (const c of xr.input.active()) {
			if (!claim(c, 'grip', 'card', xr.live('card')) || !c.state.down.grip) continue; // (a held tool's grip stays its own: rung 1)
			xr.input.blockButton(c, 'grip');
			this.closeOnEmpty(c);
			return;
		}
	}

	/** A press at empty space: closes what is open, like the orb (sound close; a controller's vibration close). */
	closeOnEmpty(c) {
		const wings = !!this.menu;
		this.closeAll(); // (the wing makes its own close sound)
		this.feel(c, wings ? null : 'close', 'close');
	}

	/**
	 * Bare hands: a quick pinch (gestures' tap) in front of you, aimed (the
	 * hand's aim ray) at nothing you can use, closes what is open. Never a
	 * closed hand, never a fingertip touch.
	 */
	handTaps() {
		const xr = this.xr, raycaster = xr.raycaster;
		if (this.menu && !xr.live('card')) return false; // (the card in flight: no press closes it, P4)
		for (const c of xr.input.controllers) {
			if (!c.isHand || !c.gesture || c.gesture.fist || !xr.emptyHand(c) || !c.gestures.some((e) => e.type === 'tap')) continue; // (a hand holding a tool never closes the wing: harmony rule 2)
			const s = c.gesture.shape;
			if (!s) continue;
			const head = xr.headWorld(), axes = xr.viewAxes();
			if (!pinchGate(s, head, axes.forward)) continue;
			const { origin, dir } = handAimRay(head, axes.right, s.pinchAt, c.handedness);
			raycaster.set(origin, dir);
			raycaster.far = 20;
			// (Aimed at the card's Close key, the one key a pinch at a distance presses (build 326's D4): it closes, even with the hand
			// near the card, where a pinch at empty space would not.)
			// (Along the whole aim line, from the shoulder through the pinch: the key is within arm's reach, at its side about as far ahead
			// as a pinch the gate lets through, so a pinch at it sits almost on it and a ray from the pinch alone passes behind.)
			if (this.menu && this.closeKey.group.visible && xr.live('close')) {
				raycaster.ray.origin.addScaledVector(dir, -0.4); // (back to about the shoulder)
				raycaster.far = 1.2; // (within arm's reach of the shoulder: the key is never further, and nothing beyond is caught)
				const hit = raycaster.intersectObject(this.closeKey.group, true).length > 0;
				raycaster.set(origin, dir); raycaster.far = 20;
				if (hit) { this.closeMenu(); return true; }
			}
			if (this.emptyPress(c, [c.touch.tracked ? c.touch.tip : null, s.pinchAt])) { this.closeOnEmpty(c); return true; }
		}
		return false;
	}

	/** Closes everything: the wing (moving between layers). */
	closeAll() {
		this.closeMenu();
	}

	/** The wing, if open, as a list (what a press may land on). */
	openPanels() { return this.menu ? [this.menu] : []; }

	/** True while the wing is open. */
	get anyOpen() { return !!this.menu; }

	/** Settings (the main hand's key): opens the wing, or closes it. */
	toggleBoard() { if (this.menu) this.closeMenu(); else this.openMenu(); }

	/** A sound (if sound is on) and, on a controller, a vibration. */
	feel(c, sound, haptic = null, gain = 1, pan = 0) {
		const xr = this.xr;
		if (sound && xr.soundLevel !== 'off') xr.sound.play(sound, gain, pan);
		if (haptic && c?.isController) xr.haptics.play(c, haptic);
	}

	/**
	 * The main hand's keys, then lasers and touch on the board.
	 * Claims the trigger of every controller whose laser is on the menus this
	 * frame ('card', at the gate: js/interaction.js; its grips: claimGrips),
	 * and returns the action to run, if any: { action }. (A controller whose
	 * trigger someone else owns already is skipped.)
	 */
	point(dt = this.xr.frameDt ?? 1 / 72) {
		const xr = this.xr, input = xr.input, raycaster = xr.raycaster;
		let hover = null;
		let { action } = this.wrist.update(dt);
		if (action) xr.rules?.acted('keys', 'press'); // (strict presence's watch, I-vis: development only)
		if (this.menu) { // (the Close key first: its touch and its laser, D4; inert while the card travels in the main-hand switch)
			const { action: close } = this.closePad.update(dt, { active: xr.live('close') }); // (presence: not in the switch's flight)
			if (close?.id === 'close') { xr.rules?.acted('close', 'press'); this.closeMenu(); return { action }; }
		}
		const active = input.pointers(); // (proved real: a controller seen again points at nothing until it moves or a button changes, §12.1)
		let panels = this.menu && !xr.live('card') ? [] : this.openPanels(); // (presence: the card in the switch's flight is inert, build 247's B10) // (the card on its way in the main-hand switch: inert, build 247's B10)
		let closable = panels.length > 0;
		for (const c of active) {
			// (A pull that closed the wings is used up: never also an aim or a click, until let go.)
			// (A new pull means it was let go meanwhile, even unseen: frames between layers skip the menus.)
			if (this.spent.has(c)) { if (c.state.trigger && !c.state.down.trigger) { claim(c, 'trigger', 'card'); continue; } this.spent.delete(c); }
			if (!isFree(c, 'trigger')) continue;
			input.setRaycaster(c, raycaster);
			// The nearest wing the laser hits.
			let menuHit = null, panel = null;
			for (const p of panels) {
				const h = raycaster.intersectObject(p.mesh, false)[0];
				if (h && (!menuHit || h.distance < menuHit.distance)) { menuHit = h; panel = p; }
			}
			if (menuHit) {
				claim(c, 'trigger', 'card');
				input.showHit(c, menuHit.distance);
				const target = panel.hitTest(menuHit.uv);
				if (target && !hover) hover = { ...target, panel };
				if (c.state.down.trigger) {
					if (target) {
						xr.rules?.acted('card', 'laser');
						action = panel.press(target) ?? action;
						this.feel(c, 'press', 'click');
					} else if (panel.disabledAt(menuHit.uv)) this.feel(c, 'deny', 'deny');
				}
			} else if (closable && c.state.down.trigger) {
				// A pull elsewhere while the wing is open: at
				// empty space it closes them all (build 120, M1); at the model, the
				// plinth, a key, it does nothing. Either way it is used up.
				claim(c, 'trigger', 'card');
				this.spent.add(c);
				if (this.emptyPress(c, [c.touch.tracked ? c.touch.tip : null])) {
					this.closeOnEmpty(c);
					panels = []; closable = false;
				}
			}
		}
		if (closable && this.handTaps()) panels = [];
		// Touch keys: fingertips and controller tips press the open board.
		const touched = this.touchMenu();
		hover ||= touched.hover;
		if (touched.action) xr.rules?.acted('card', 'touch');
		action ||= touched.action;
		for (const p of panels) p.setHover(hover?.panel === p ? hover : null);
		return { action };
	}

	/**
	 * Every fingertip and controller tip against the open board: hover ring,
	 * contact, click, release (js/touch.js). Returns { hover, action }.
	 */
	touchMenu() {
		const xr = this.xr, now = performance.now() / 1000;
		let hover = null, action = null;
		const panels = xr.handSwitch?.moving ? [] : this.openPanels(); // (inert on its way: the main-hand switch)
		// (A wing that closed: its touches forget what was in progress.)
		for (const row of this.touches) {
			if (!row) continue;
			for (const [panel, st] of row) if (!panels.includes(panel)) { resetTouch(st.s); st.ring.visible = false; st.last = null; }
		}
		for (const c of xr.input.controllers) {
			const row = this.touches[c.index] ||= new Map();
			for (const panel of panels) {
				const st = row.get(panel) ?? row.set(panel, this.newTouch()).get(panel);
				const busy = holdsTool(c); // (the gate: js/interaction.js)
				if (!c.touch.tracked || busy || st.kind !== c.touch.kind) {
					// Gone, or switched: nothing in progress completes.
					resetTouch(st.s);
					st.kind = c.touch.kind; st.last = null;
					st.ring.visible = false;
					if (!c.touch.tracked || busy) continue;
				}
				const geo = panel.mesh.geometry.parameters;
				panel.mesh.updateMatrixWorld(true);
				const L = panel.mesh.worldToLocal(st.local.copy(c.touch.tip));
				const inside = Math.abs(L.x) <= geo.width / 2 + TOUCH.MARGIN && Math.abs(L.y) <= geo.height / 2 + TOUCH.MARGIN;
				const depth = L.z - TOUCH.RADIUS;
				const lateral = st.last ? Math.hypot(L.x - st.last.x, L.y - st.last.y) : 0;
				const dt = st.t ? Math.min(now - st.t, 0.1) : 1 / 72;
				st.t = now;
				st.last = (st.last ?? new THREE.Vector2()).set(L.x, L.y);
				const uv = { x: L.x / geo.width + 0.5, y: L.y / geo.height + 0.5 };
				const target = inside ? panel.hitTest(uv) : null;
				for (const e of stepTouch(st.s, { depth, inside, lateral, dt })) {
					if (e === 'contact') { st.noticed = xr.sound?.notice?.('touch') ?? true; if (st.noticed) this.feel(c, 'tick', 'tick', 0.5); } // (a notice, D4: its leaving sound with it)
					else if (e === 'click') {
						const key = target ? `${target.id}|${target.value ?? ''}` : null;
						if (now - st.lastClick < TOUCH.PANEL_GAP || (key && key === st.lastKey && now - st.lastClick < TOUCH.KEY_GAP)) continue;
						if (target) {
							st.lastClick = now; st.lastKey = key;
							action = panel.press(target) ?? action;
							this.feel(c, 'press', 'click');
						} else if (panel.disabledAt(uv)) this.feel(c, 'deny', 'deny');
					} else if (e === 'release' && st.noticed !== false) this.feel(c, 'release', null, 0.6);
				}
				const live = st.s.phase === 'hover' || st.s.phase === 'contact' || st.s.phase === 'pressed';
				if (live && target) hover ||= { ...target, panel };
				// The ring under the fingertip shows where it will land.
				if (live) {
					if (st.ring.parent !== panel.mesh) panel.mesh.add(st.ring);
					st.ring.position.set(L.x, L.y, 0.002);
					st.ring.scale.setScalar(ringSize(Math.max(depth, 0)));
				}
				st.ring.visible = live;
				if (live && xr.handViews?.[c.index]) xr.handViews[c.index].near = true; // (the wrist menu set it first this frame)
			}
		}
		return { hover, action };
	}

	newTouch() {
		const ring = new THREE.Mesh(RING_GEO, new THREE.MeshBasicMaterial({ color: KEY.ring, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false }));
		ring.renderOrder = 12;
		ring.visible = false;
		ring.name = 'touch-ring';
		this.xr.hideFromPhotos('key-ring', ring);
		return { s: touchState(), ring, kind: null, last: null, local: new THREE.Vector3(), t: 0, lastClick: -1, lastKey: null };
	}

	/**
	 * Controller buttons for the menus: B or Y closes the wing if it is open;
	 * with nothing open, held BACK_HOLD it is ← Back (the same rule as the
	 * key: its ring fills on ← Back; a short press does nothing). (A no longer
	 * opens anything: the keys always show, build 215's C8.) Returns true if
	 * a button was used.
	 */
	buttons() {
		const xr = this.xr, dt = xr.frameDt ?? 1 / 72;
		for (const c of xr.input.active()) {
			if (c.state.down.b && isFree(c, 'b') && this.anyOpen) { if (!xr.live('close')) continue; xr.rules?.acted('close', 'B'); this.closeMenu(); return true; } // (Close's shortcut: never while the card is in flight, F10; spent, silent)
			if (c.state.down.b && isFree(c, 'b') && this.wrist.live) { this.backHold = { c, t: 0 }; xr.haptics.play(c, 'tick'); } // (an answer: the hold begun, D4) // (a light tick on the press: the hold has begun; the UX review's S4. Only while ← Back is shown and live: hidden means no interaction, D11)
		}
		const h = this.backHold;
		if (h && (!h.c.state.b || !h.c.source || !this.wrist.live)) this.backHold = null; // (let go early, or ← Back hidden: it drains back)
		else if (h) {
			claim(h.c, 'b', 'hand keys', this.wrist.live); // (← Back held on B or Y: the main hand's keys, rung 3, at the gate)
			xr.rules?.acted('keys', 'B held'); // (every frame of the hold: strict presence's watch, I-vis)
			h.t += dt;
			if (h.t >= BACK_HOLD) {
				this.backHold = null;
				this.wrist.flashBack();
				this.wrist.setBackProgress(0);
				this.feel(h.c, 'press', 'click');
				xr.menuAction('back');
				return true;
			}
		}
		this.wrist.setBackProgress(this.backHold ? this.backHold.t / BACK_HOLD : 0);
		return false;
	}

	/** The session ends (js/xr.js handleEnd): the wing, the notes and the main hand's keys put away. */
	end() { this.reset(); }

	/** Leaving VR: everything closed and put away. */
	reset() {
		this.spent.clear();
		this.closeMenu();
		this.photoFx = null;
		this.xr.veil.set('flash', 0);
		this.handsNote.mesh.visible = false;
		this.errorNote.mesh.visible = false;
		this.wrist.reset();
		this.forgetTouches();
	}

	/** Every fingertip's touch on the wing and the main hand's keys forgotten: nothing in progress completes (a hold starts again from a fresh contact). */
	forgetTouches() {
		this.wrist.pad.reset();
		for (const row of this.touches) for (const st of row?.values() ?? []) { resetTouch(st.s); st.ring.visible = false; }
	}
}

// The hover ring under a fingertip: 1 m across, scaled to its size (ringSize()).
const RING_GEO = new THREE.RingGeometry(0.4, 0.5, 32);
