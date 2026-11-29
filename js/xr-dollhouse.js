// Dollhouse mode (SPEC.md, "XR dollhouse mode"): the home on a plinth in a
// gallery room (VR view) or floating over passthrough (AR view), about
// 1.4 m across at most, at one round scale per visit (no zoom since 26 Nov
// 2026). Thumbstick left/right rotates it; a grip held
// while moving the controller moves it (upright, never into the plinth); the
// laser shows a person-height marker where you will land, and the trigger
// steps inside, at 1:1, there: pointing at a room, the marker hops to the
// room's clear middle with its name above it, and you land facing along the
// room; pointing outside, you land where you point, clear of the walls,
// facing the house (js/rooms.js). You look down at it as a 2 m tall person
// would, whatever your own height (the head's real height is measured on
// entry, on Recentre and when coming back from walking).
// (On screen this will be called the "scale model", milestone B; the code
// keeps the word dollhouse.)
//
// Holding the model (C0.4, both inputs): a grip held anywhere, or a bare hand
// closed on it (within 8 cm of its box). It stays level (the user's decision,
// 24 Nov): it moves with the hand and turns only about the vertical; a bare
// hand moves it by the palm's centre, ignores turns under 3° and is smoothed
// more. Let go near the plinth (its base within 15 cm of the top, over it):
// it settles. Let go anywhere else: it floats where it is, level, with a line
// down to the floor; once hands
// and controllers are 30 cm away for 4 s (a ring on the plinth fills), it
// glides home and settles. Bare hands step inside with the teleport gesture
// (js/gestures.js): pinch and hold, point at a room (a straight ray from the
// shoulder through the pinch, the marker hops to the room), and open the
// pinch once the marker has held still 0.3 s. The palm towards your eyes, or
// the hand dropped: cancel. A pinch within 15 cm of the model or a key never aims.
//
// Its jobs, one file each (split 27 Nov 2026, the code moved unchanged; their
// methods are mixed into the one Dollhouse below, so every part still reads
// dollhouse.doors, .grab, .floating, .handAim as before):
//   js/dollhouse-doors.js    Walk in → and the levels stack
//   js/dollhouse-landing.js  where stepping inside lands (and headHeading, houseBounds)
//   js/dollhouse-hold.js     holding the model, floating, the glide home
//   js/dollhouse-aim.js      a bare hand's aim and hover ray
// This file keeps the place itself: the model on the plinth, the view lift,
// recentring, the frame's update, the "stand here" markers.

import * as THREE from 'three';
import { UP } from './xr-targets.js';
import { EYE_BELOW_TOP, DOLLHOUSE_PERSON, buildMarkers } from './xr-scene.js';
import { DELIBERATE } from './touch.js';
import { Label } from './panel.js';
import { doorsPart } from './dollhouse-doors.js';
import { landingPart, houseBounds, headHeading } from './dollhouse-landing.js';
import { holdPart } from './dollhouse-hold.js';
import { aimPart } from './dollhouse-aim.js';
import { laserYields, claim, isFree, isFresh } from './interaction.js'; // (the gate: who owns a button this frame)

const DOLLHOUSE_LIFT_START = 0.25; // used for the first frames, before the head height is known
const DOLLHOUSE_LIFT_MAX = 1.4; // (lying on the floor is not a case to support)
const ABOVE_REAL_FLOOR = 0.05; // passthrough: the model never sinks below the real floor
// Round scales only (build 111's test: 1:23 and 1:8 showed). The scale model
// rests, and the plate reads, only on these (1:5, 1:10, 1:15, 1:20, ...): the
// fit scale at entry rounds up to one (js/xr.js setModel), so the model still
// fits the plinth, and keeps it for the visit.
export const ROUND_SCALES = [5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500, 1000];

/** The round scale (the 50 of 1:50) nearest a ratio (by proportion, not by difference). */
export function roundScale(ratio) {
	let best = ROUND_SCALES[0];
	for (const s of ROUND_SCALES) if (Math.abs(Math.log(s / ratio)) < Math.abs(Math.log(best / ratio))) best = s;
	return best;
}

/** The smallest round scale at or above a ratio (a smaller model than asked: it still fits), else the ratio rounded. */
export function roundScaleUp(ratio) {
	return ROUND_SCALES.find((s) => s >= ratio - 1e-9) ?? Math.round(ratio);
}
const ROTATE_SPEED = 1.6; // rad/s at full stick
const MARKER_HEIGHT = 1.7; // metres at the model's scale (the "stand here" figure)

export class Dollhouse {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.name = 'dollhouse';
		// The model on the plinth, in stage space: position, turn, and a growth factor (zoom: 1, except while a move between layers grows the model).
		// (Always level: only a turn about the vertical. The full free tilt of C0.4 went on 24 Nov 2026.)
		this.doll = { pos: new THREE.Vector3(0, xr.plinthH + 0.004, -xr.plinthDistance), yaw: 0, zoom: 1 };
		this.floating = null; // let go in the air: { wait (s with nothing near), going (the glide home) }
		this.handAim = null; // a bare hand stepping inside: { c, spot }
		this.dollLift = DOLLHOUSE_LIFT_START; // VR dollhouse lift, from the measured head height
		this.grab = null; // holding the model: { c, kind, p0, q0inv, turn, pos0, yaw0, pos, yaw }
		this.markers = buildMarkers(); // one "stand here" marker per controller
		// The room's name above each marker: in the world, so it stays readable at any zoom.
		this.labels = this.markers.map(() => new Label());
		for (const l of this.labels) xr.scene.add(l.mesh);
		xr.hideFromPhotos('room-aim', ...this.markers, ...this.labels.map((l) => l.mesh));
		this.initDoors(xr); // the doors and levels (js/dollhouse-doors.js)
		this.clearRay = new THREE.Raycaster();
		this.clearRay.firstHitOnly = true;
		this.clearRay.layers.enableAll();
		this.initAim(xr); // a bare hand's pointing ray (js/dollhouse-aim.js)
		this.initHold(xr); // floating: the line down, the ring home (js/dollhouse-hold.js)
	}

	/** A new model: the markers go into model space (they turn and zoom with it); the levels stack follows the home. */
	setModel() {
		this.xr.centerer.add(...this.markers);
		this.buildLevels();
		this.houseBounds = houseBounds(this.xr.model);
	}

	/** A new session: the model back in the middle, and the view lift for the first frames. */
	begin() {
		this.reset();
		this.showDoors();
		this.dollLift = DOLLHOUSE_LIFT_START;
	}

	reset() {
		if (this.settling) { this.xr.tweens.stop(this.settling); this.settling = null; }
		this.stopFloating();
		this.doll.pos.set(0, this.xr.plinthH + 0.004, -this.xr.plinthDistance);
		this.doll.yaw = 0;
		this.doll.zoom = 1;
		this.plinthYaw = 0; // (the heading a floating model goes home to: its own on the plinth)
	}

	/** measure: take the head height now (false at session start, when there is no pose yet). */
	enter({ measure = true } = {}) {
		const xr = this.xr;
		xr.rig.position.set(0, 0, 0);
		xr.rig.rotation.set(0, 0, 0);
		xr.lift = 0;
		if (measure) this.measureLift(xr.camera.matrix);
		xr.stage.visible = true;
		for (const c of xr.input.controllers) xr.input.setLaser(c, true);
		xr.applyView();
		xr.applyStoreys();
		this.apply();
	}

	/** Leaving the dollhouse (for walking, or the session ended). */
	exit() {
		this.grab = null;
		this.cancelHandAim();
		this.endHover();
		this.holdBox.visible = false;
		this.doors.reset();
		for (const m of this.markers) m.visible = false;
		for (const l of this.labels) l.mesh.visible = false;
		this.xr.stage.visible = false;
	}

	/**
	 * While the mode waits (a move between places: update() doesn't run), a
	 * hand that leaves (lost, put down, gone, frozen) takes what it pointed at
	 * with it: its room's marker and name, a bare hand's hover ray or aim. A
	 * fresh hand's stay as they were (the room you walk into, under the zoom).
	 */
	dropStale() {
		const input = this.xr.input;
		if (this.hover?.c && !isFresh(this.hover.c)) this.endHover();
		if (this.handAim && !isFresh(this.handAim.c)) this.cancelHandAim();
		this.markers.forEach((m, i) => { if (m.visible && !isFresh(input.controllers[i])) { m.visible = false; this.labels[i].mesh.visible = false; } });
	}

	/** Meta's menu covered the app: a held model is let go (it floats, then goes home), an aim is dropped, a touch on a door or level forgotten. */
	drop() {
		if (this.grab) this.release();
		this.cancelHandAim();
		this.doors.reset();
	}

	/** Places the model from this.doll: on the stage, turned and zoomed. */
	apply() {
		const xr = this.xr;
		const p = xr.stage.localToWorld(this.doll.pos.clone());
		xr.anchor.position.copy(p);
		xr.anchor.quaternion.setFromAxisAngle(UP, xr.stage.rotation.y + this.doll.yaw);
		xr.anchor.scale.setScalar(xr.baseScale * this.doll.zoom);
		xr.anchor.updateMatrixWorld(true);
		xr.plate.set(roundScale(1 / xr.baseScale)); // e.g. 1:40 on the plinth: the visit's one round scale
		xr.lighting?.fit(); // the sun follows the model; shadows re-render
	}

	/**
	 * Moves the room, plinth and doors in front of where the user now stands
	 * and looks, the model on the plinth, level. It keeps the model's turn
	 * on the plinth, so you find the home as you left it. Every
	 * arrival at the scale model does this, behind the fade (the first entry,
	 * Back from inside, the Meta button's re-centre).
	 */
	recentre(headMatrix = this.xr.camera.matrixWorld) {
		const xr = this.xr;
		const head = new THREE.Vector3().setFromMatrixPosition(headMatrix);
		const yaw = headHeading(headMatrix);
		xr.stage.position.set(head.x, 0, head.z);
		xr.stage.rotation.set(0, yaw, 0);
		xr.stage.updateMatrixWorld(true);
		const turn = this.doll.yaw;
		this.grab = null;
		this.reset();
		this.doll.yaw = turn;
		this.apply();
	}

	/**
	 * How much the view is raised: the measured lift, in passthrough too, so
	 * switching between VR and passthrough only changes the background and
	 * the model stays where it is. (Seated, the lift is large; in passthrough
	 * it is then capped so the model still floats above the real floor.)
	 */
	viewLift() {
		if (this.xr.vrView) return this.dollLift;
		return Math.min(this.dollLift, Math.max(0, this.doll.pos.y - ABOVE_REAL_FLOOR));
	}

	/**
	 * VR dollhouse: works out the lift that puts the eyes where a 2 m tall
	 * person's would be, from the head's real height above the floor.
	 * headLocal: the head pose in tracking space (camera.matrix, or the
	 * viewer pose).
	 */
	measureLift(headLocal) {
		const xr = this.xr;
		const y = new THREE.Vector3().setFromMatrixPosition(headLocal).y;
		// (Ignore nonsense heights: no pose yet, or the 2D camera's position.)
		if (y > 0.3 && y < 2.5) this.dollLift = THREE.MathUtils.clamp(DOLLHOUSE_PERSON - EYE_BELOW_TOP - y, 0, DOLLHOUSE_LIFT_MAX);
		if (xr.mode === 'dollhouse') xr.setLift(this.viewLift());
	}

	update(dt) {
		const xr = this.xr, ui = xr.ui, input = xr.input;
		this.sideDoors(); // (on the main hand's side: C7b)
		this.fadeDoors(dt);
		this.doorPress = false; // (this frame's keys.js `pressing`, set by followDoors: false when the doors don't run, never last frame's)
		if (ui.buttons()) return;
		const point = ui.point();
		// The doors (not while a menu is open in front of them). They sit where hands and
		// controllers rest (the tester's finding; the Lead's rules): by touch only a
		// deliberate push from the front (DELIBERATE); a laser only when the door is in
		// front of the model, pressed and let go over it.
		const door = this.doors.update(dt, { active: this.doorsLive, rules: DELIBERATE, blockers: xr.targets().pointable, laserOnRelease: true });
		if (door.action) xr.rules?.acted('doors', 'press'); // (strict presence's watch, I-vis: development only)
		this.followDoors(door, dt);
		let action = point.action ?? door.action;
		if (action?.id?.startsWith('level:')) { // a level key: show the home up to that level (the chosen one does nothing)
			const i = Number(action.id.slice(6));
			action = i === (xr.maxStorey ?? this.levelCount - 1) ? null : { id: 'levels', value: i };
		}
		const { pointable } = xr.targets();
		let jumpTo = null;
		const spots = [];
		for (const c of input.pointers()) { // (proved real: a controller seen again draws no laser, points, aims or grabs until it moves or a button changes, §12.1)
			input.setLaser(c, !laserYields(c)); // (a hand holding a tool has no laser, nor one whose tip selects a tool)
			if (isFree(c, 'trigger')) { // (the gate: no rung above owns it; rung 7, the room aim)
				input.setRaycaster(c, xr.raycaster);
				const modelHit = xr.raycaster.intersectObjects(pointable, false)[0];
				if (modelHit) {
					input.showHit(c, modelHit.distance);
					const floor = xr.findFloor(modelHit.point, 0.01);
					if (floor) {
						spots[c.index] = this.landing(floor);
						if (c.state.down.trigger) jumpTo = spots[c.index];
					}
				} else {
					input.showHit(c, null);
				}
			}

			// Grip: hold the model (anywhere; no aiming needed).
			if (c.state.down.grip && !this.grab && claim(c, 'grip', 'model')) this.startGrab(c); // (the gate: rung 6, only a grip no one above owns)
			if (this.grab?.c === c && c.state.up.grip) this.release();
		}
		// Bare hands: hold with a closed hand, step inside with the teleport gesture.
		const handJump = this.handMoves(dt, spots);
		if (handJump) jumpTo = handJump;

		// Actions that leave the dollhouse end this frame's dollhouse update.
		if (jumpTo) { xr.goLayer('in', () => xr.setMode('walk', jumpTo.model, jumpTo.yaw), jumpTo.model); return; }
		if (action) {
			xr.menuAction(action);
			if (xr.mode !== 'dollhouse' || !xr.session) return;
		}

		// One "stand here" marker per controller, turned the way you will
		// face, with the room's name above it.
		const top = new THREE.Vector3(), eye = xr.camera.getWorldPosition(new THREE.Vector3());
		this.markers.forEach((m, i) => {
			const s = spots[i], label = this.labels[i];
			m.visible = !!s;
			label.set(s?.name);
			if (!s) return;
			m.position.copy(s.model);
			m.rotation.y = s.yaw;
			if (label.mesh.visible) {
				xr.centerer.localToWorld(top.set(s.model.x, s.model.y + MARKER_HEIGHT, s.model.z));
				label.mesh.position.copy(top).y += 0.05;
				label.mesh.lookAt(eye);
			}
		});

		// A controller that drops out mid-grab (battery, tracking) lets go; the model stays where it is. So does a bare hand no
		// longer fresh (frozen, or reported in the wrong place: S12), never carrying the model with a jumped pose (§12.1, 7(g)).
		if (this.grab && (!this.grab.c.source || (this.grab.kind === 'controller' && !this.grab.c.state.grip) || (this.grab.kind === 'hand' && !this.grab.c.touch?.tracked))) this.release();
		if (this.grab) this.updateGrab(dt);
		this.updateFloating(dt);

		// Thumbsticks: left/right turns the model (either controller); up and down do nothing.
		let sx = 0;
		for (const c of input.active()) sx += c.state.stick.x;
		if (sx) this.doll.yaw -= sx * ROTATE_SPEED * dt;
		this.apply();
	}

	/** True while the model stands level (its up within 1° of vertical): always, since it only turns about the vertical (a check for the tests). */
	level() { return (this._up ??= new THREE.Vector3()).copy(UP).applyQuaternion(this.xr.anchor.quaternion).y > Math.cos(THREE.MathUtils.degToRad(1)); }

	/**
	 * The house's box in the world, as placed now (houseBounds): what the
	 * wings keep clear of
	 * (the interaction harmony's conflict 13: the home, not its lawn).
	 */
	houseBox(out = new THREE.Box3()) {
		const xr = this.xr;
		xr.centerer.updateMatrixWorld(true);
		return out.copy(this.houseBounds ?? xr.model.bounds).applyMatrix4(xr.centerer.matrixWorld);
	}

	/** The model's box in the world (its bounds, as placed now). */
	modelBox(out = new THREE.Box3()) {
		const xr = this.xr;
		xr.centerer.updateMatrixWorld(true);
		return out.copy(xr.model.bounds).applyMatrix4(xr.centerer.matrixWorld);
	}

	/**
	 * The points the centre area keeps clear, as seen (js/zones.js): the
	 * model's box corners and the plinth's top corners (the keys: keyPoints()).
	 * World space.
	 */
	clearPoints() {
		const xr = this.xr, pts = [], b = this.modelBox(this._cb ??= new THREE.Box3());
		for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) pts.push(new THREE.Vector3(x, y, z));
		const { W, D } = xr.plinthSize ?? { W: 0, D: 0 };
		for (const sx of [-1, 1]) for (const sz of [-1, 1]) pts.push(xr.stage.localToWorld(new THREE.Vector3(sx * W / 2, xr.plinthH, -xr.plinthDistance + sz * D / 2)));
		return pts;
	}

	/**
	 * What the scale model hands the one areas model as obstacles (presence.md §10.5; P9): Walk in →, the levels stack
	 * and its title, the scale plate, as world points. The model and its plinth are not obstacles (§10.5). A reused list.
	 */
	obstaclePoints() {
		const l = this._obst ??= { out: [], pool: [0, 1, 2, 3].map(() => new THREE.Vector3()) };
		l.out.length = 0;
		for (const p of this.keyPoints({ walkIn: true })) l.out.push(p);
		for (const p of this.stackPoints()) l.out.push(p);
		const plate = this.xr.plate?.mesh;
		let shown = !!plate?.parent;
		for (let o = plate; shown && o; o = o.parent) if (!o.visible) shown = false;
		if (shown) {
			const g = plate.geometry.parameters;
			let i = 0;
			for (const sx of [-1, 1]) for (const sy of [-1, 1]) l.out.push(plate.localToWorld(l.pool[i++].set(sx * g.width / 2, sy * g.height / 2, 0)));
		}
		return l.out;
	}
}

// The jobs in their own files (imported above), as methods of the Dollhouse.
for (const part of [doorsPart, landingPart, holdPart, aimPart]) Object.defineProperties(Dollhouse.prototype, Object.getOwnPropertyDescriptors(part));
