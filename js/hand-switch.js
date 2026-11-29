// The main-hand switch at the scale model (build 247's B10, the user's ask; the
// Designer's numbers, C6): pressing Main hand: Left (or Right) on the
// Settings card beside the plinth starts a slow move, so you see what changed
// and where everything went:
//
//   Card    0.3 s after the press, it circles in front of you from its place
//           (B9: 60° to the old main hand's side) to the mirrored place, 4.0 s,
//           its bearing sine-eased, at a constant height (where it opened),
//           always facing the standing spot's eye point, leaned back 20°. Its
//           radius shrinks towards the front so it never enters the plinth:
//           r(b) = r_end - (r_end - r_front) cos²(90° b / b_end), r_front 0.40 m
//           (less, down to 0.35 m, never nearer the eyes than 0.30 m, while its
//           lower edge would come within 5 cm of the plinth's top: low eyes).
//           Inert on the way; the Main hand cell shows its new value at once,
//           dimmed to 50% and inert until the card lands.
//   Tools   from their place over the old other hand to the new one, on a
//           curve through a point 0.30 m ahead of the chest at eye height
//           - 0.40 m (inner and lower than the card: they never cross), from
//           0.2 s to 3.8 s, eased; the end followed live (the hand moves).
//           Their order mirrors on the way (they pass each other, stacked).
//   Keys    ← Back and Settings fade out over the old main hand (0.2 s) and
//           fade in over the new one (0.3 s) when the card lands.
//   Sound   the whoosh at the start, from the card's side; a tick on landing.
//
// Inside (or with the card not beside the plinth) the switch is at once, as before.
// Pure parts (sineEase, pathRadius, frontRadius, bezierThrough) run in Node tests.

import * as THREE from 'three';
import { WING, plinthWing, wingPoints } from './wings.js';
import { CLOSE_EXT, CLOSE_LIFT } from './xr-ui.js';

export const SWITCH = {
	DELAY: 0.3, // seconds after the press before anything moves (the finger off the card)
	LENGTH: 4.0, // the card's trip (s)
	TOOLS: [0.2, 3.8], // the tools' flight, in the trip's time (s): they land before the card
	FRONT_R: 0.40, MIN_FRONT_R: 0.35, MIN_EYES: 0.30, // the card's radius straight ahead (m), and how near it may come
	CLEAR: 0.05, // its lower edge at least this over the plinth's top (m)
	CHEST: { ahead: 0.30, below: 0.40 }, // the tools' path passes here: ahead of the standing spot, under the eyes (m)
	KEYS_OUT: 0.2, KEYS_IN: 0.3, // the main hand's keys fade out, then in (s)
	STACK: 0.06, // the tools passing each other: this far apart, up and down, at the crossing (m)
};

/** Sine ease in and out: 0..1 to 0..1. */
export const sineEase = (k) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, k)));

/** The card's radius at bearing b (rad), r_end at ±bEnd and rFront straight ahead (the Designer's cos² law). */
export function pathRadius(b, rEnd, bEnd, rFront = SWITCH.FRONT_R) {
	return rEnd - (rEnd - rFront) * Math.cos((Math.PI / 2) * (b / bEnd)) ** 2;
}

/**
 * The card's radius straight ahead: 0.40 m, shrinking (to 0.35 m, never
 * nearer the eyes than 0.30 m) until its lower edge clears the plinth's top
 * by 5 cm. w, h: the card (m); y its centre's height and eyeY the eyes'
 * (standing spot frame); top the plinth's top.
 */
export function frontRadius(w, h, y, eyeY, top) {
	for (let r = SWITCH.FRONT_R; r >= SWITCH.MIN_FRONT_R - 1e-9; r -= 0.01) {
		const dy = y - eyeY, dist = Math.hypot(r, dy);
		if (dist < SWITCH.MIN_EYES) break;
		const low = Math.min(...wingPoints(0, Math.atan2(dy, r), w, h, dist, WING.tilt, 2).map((p) => p.y)) + eyeY;
		if (low >= top + SWITCH.CLEAR - 1e-9) return r;
	}
	return Math.max(SWITCH.MIN_FRONT_R, Math.sqrt(Math.max(0, SWITCH.MIN_EYES ** 2 - (y - eyeY) ** 2)));
}

/** A point k (0..1) along the curve from a to c passing through b at k = 0.5 (a quadratic Bézier). out: a Vector3. */
export function bezierThrough(a, b, c, k, out) {
	const cx = 2 * b.x - (a.x + c.x) / 2, cy = 2 * b.y - (a.y + c.y) / 2, cz = 2 * b.z - (a.z + c.z) / 2, u = 1 - k;
	return out.set(u * u * a.x + 2 * u * k * cx + k * k * c.x, u * u * a.y + 2 * u * k * cy + k * k * c.y, u * u * a.z + 2 * u * k * cz + k * k * c.z);
}

export class HandSwitch {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.run = null; // the switch in progress
	}

	/** True from the press until the card lands: no second switch. */
	get busy() { return !!this.run; }

	/** True while the card travels: it takes no hover, touch or laser. */
	get moving() { return !!this.run; }

	/**
	 * Main hand set to `main` ('left' | 'right'). At the scale model with the
	 * card beside the plinth: the slow switch; else, at once. Returns false if
	 * a switch is still on its way (the press is ignored).
	 */
	start(main) {
		const xr = this.xr, ui = xr.ui, panel = ui.menu;
		if (this.run) return false;
		const was = xr.mainHand;
		xr.toolFan = main === 'left' ? 'right' : 'left'; // (the cell shows its new value at once)
		if (main === was) return true;
		if (xr.mode !== 'dollhouse' || !panel?.placed?.plinth || !xr.fan) { ui.wrist.setSide(); return true; }
		const stage = xr.stage, mesh = panel.mesh, g = mesh.geometry.parameters;
		stage.updateMatrixWorld(true);
		mesh.updateWorldMatrix(true, false);
		const at = stage.worldToLocal(mesh.localToWorld(new THREE.Vector3(0, -CLOSE_LIFT, 0))); // (the middle of the card with its Close key: the rectangle that travels, D4)
		const eyeY = this.eyeY(), laser = xr.input.active().length > 0;
		const side = main === 'left' ? 1 : -1; // (wings.js: +1 left)
		const { W, D } = xr.plinthSize, plinth = { halfW: W / 2, front: -(xr.plinthDistance - D / 2), back: -(xr.plinthDistance + D / 2), top: xr.plinthH };
		const end = plinthWing(side, g.width, g.height + CLOSE_EXT, { eyeY, plinth, zone: ui.plinthZone(eyeY), laser }); // (B9's place, mirrored, clear of the house as B9's is: the Tester's finding)
		const b0 = Math.atan2(at.x, -at.z), b1 = Math.atan2(end.centre.x, -end.centre.z); // (bearings: + to the right)
		const rEnd = Math.hypot(at.x, at.z);
		this.run = {
			t: 0, panel, eyeY, y: at.y, b0, b1, rEnd, bEnd: Math.max(Math.abs(b0), Math.abs(b1)),
			rFront: frontRadius(g.width, g.height + CLOSE_EXT, at.y, eyeY, xr.plinthH), endAt: end.centre, endPlaced: end,
			mirror: [was === 'right' ? 1 : -1, main === 'right' ? 1 : -1], // (the fan's order: +1 over the left hand)
			tools: null, keysSide: false, started: false,
		};
		this.dim(true);
		xr.fan.flight = { k: 0, from: xr.fan.pos?.clone() ?? null, through: new THREE.Vector3(), mirror: this.run.mirror[0] };
		ui.wrist.away = true; // (fading out over the old main hand)
		return true;
	}

	/** The eyes' height in the standing spot's frame, now. */
	eyeY() { return this.xr.stage.worldToLocal(this.xr.headWorld()).y; }

	/** The Main hand cell dimmed and inert (on), or live again. */
	dim(on) {
		const panel = this.run?.panel ?? this.xr.ui.menu;
		const cell = panel?.cells?.get('mainHand');
		if (!cell) return;
		cell.dim = on;
		panel.draw();
	}

	/** Once a frame, before the fan: the card, the tools' flight, the keys. */
	update(dt) {
		const r = this.run, xr = this.xr;
		if (!r) return;
		if (xr.ui.menu !== r.panel || xr.mode !== 'dollhouse') { this.finish(); return; } // (the card closed, or you left: everything where it ends)
		r.t += dt;
		const T = r.t - SWITCH.DELAY;
		if (T < 0) return;
		if (!r.started) {
			r.started = true;
			xr.ui.feel(null, 'drift', null, 1, xr.ui.wingPan()); // (a soft breath of wind: build 326's D8)
		}
		if (!r.keysSide && T >= SWITCH.KEYS_OUT) { r.keysSide = true; xr.ui.wrist.setSide(); } // (faded out: over the new main hand from now, still hidden)
		// The tools: from where they were, through the point ahead of the chest, to the new hand (followed live by the fan).
		const f = xr.fan.flight;
		if (f) {
			const k = sineEase((T - SWITCH.TOOLS[0]) / (SWITCH.TOOLS[1] - SWITCH.TOOLS[0]));
			f.k = k;
			f.mirror = r.mirror[0] + (r.mirror[1] - r.mirror[0]) * k;
			xr.stage.localToWorld(f.through.set(0, r.eyeY - SWITCH.CHEST.below, -SWITCH.CHEST.ahead));
			if (T >= SWITCH.TOOLS[1]) xr.fan.flight = null;
		}
		// The card.
		const k = sineEase(T / SWITCH.LENGTH), b = r.b0 + (r.b1 - r.b0) * k;
		this.placeCard(r, b, pathRadius(b, r.rEnd, r.bEnd, r.rFront));
		if (T >= SWITCH.LENGTH) this.land();
	}

	/** Switch r's card at bearing b (rad, + to the right) and radius rad from the standing spot, at the trip's height, facing the eye point. */
	placeCard(r, b, rad) {
		const xr = this.xr, mesh = r.panel.mesh, stage = xr.stage;
		const c = stage.localToWorld(new THREE.Vector3(rad * Math.sin(b), r.y, -rad * Math.cos(b)));
		xr.rig.updateMatrixWorld(true);
		mesh.position.copy(xr.rig.worldToLocal(c));
		mesh.lookAt(stage.localToWorld(new THREE.Vector3(0, r.eyeY, 0)));
		mesh.rotateX(-WING.tilt);
		mesh.translateY(CLOSE_LIFT); // (the card over its Close key, as Settings opens: js/xr-ui.js)
	}

	/** The card lands at B9's mirrored place: live again, a tick, the keys fade in over the new main hand. */
	land() {
		const xr = this.xr, r = this.run;
		this.run = null;
		const p = r.endPlaced;
		r.panel.placed = { az: p.az, el: p.el, dist: p.dist, margin: WING.minMargin, clear: p.clear, bearing: p.bearing, reach: p.reach, plinth: true };
		this.placeCard(r, Math.atan2(r.endAt.x, -r.endAt.z), Math.hypot(r.endAt.x, r.endAt.z));
		const cell = r.panel.cells?.get('mainHand');
		if (cell) { cell.dim = false; r.panel.draw(); }
		xr.fan.flight = null;
		if (!r.keysSide) xr.ui.wrist.setSide();
		xr.ui.wrist.away = false;
		xr.ui.feel(null, 'tick', null, 0.6, xr.ui.wingPan()); // (an answer: the switch landed, D4)
	}

	/** Ends a switch in progress at once (the card closed, a move between places, leaving VR): everything where it ends. */
	finish() {
		const xr = this.xr, r = this.run;
		if (!r) return;
		this.run = null;
		const cell = r.panel.cells?.get('mainHand');
		if (cell) cell.dim = false;
		if (xr.fan) xr.fan.flight = null;
		if (!r.keysSide) xr.ui.wrist.setSide();
		xr.ui.wrist.away = false;
	}

	/** Leaving VR. */
	end() { this.finish(); }
}
