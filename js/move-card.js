// The move card (build 247's C4, the user's "tips that wait for the move";
// the Designer's numbers): a tip that teaches a move doesn't wait in the dark.
// The pause keeps its reading time (C9); if the move wasn't done there, the
// tip comes with you into the lit place as a card and stays until you do the
// move or skip it. The place is fully usable meanwhile: a waiting tip never
// blocks anything.
//
//   Look      the tip's pill (its words at the pause's size: capitals 1.2°)
//             with its looping demonstration hand beside it at 60%.
//   Plinth    (walk in, grab) world-locked over the plinth's front, centred,
//             1.0 m from the eyes, 25° below them, facing them; lower (to 30°)
//             while it would come within 2° of the house.
//   Inside    (teleport, turn, see through) 1.4 m ahead, 15° below the eyes;
//             looked more than 40° away from for 1 s, it glides back in front
//             of you in 0.5 s. Never head-locked.
//   Done      the move (js/pause.js note()): a tick, the card fades in 0.3 s.
//   Quiet     after 20 s it fades to 60% and its hand stops: present, never
//             nagging (the shared-headset principle).
//   Skip      a third key over the main hand, 8.2 cm on the inner side of
//             ← Back, shown only while a card waits (js/wrist-menu.js), held
//             0.5 s: the first skips this tip (seen, not learnt); a second in
//             the session turns the tips off till you leave VR, the card
//             saying so for 2 s. Its ring flashes once when a card appears.
//   Leaving   the place (a move between places, leaving VR): the card goes.
// Never in photos (the interface layer).

import * as THREE from 'three';
import { Label } from './panel.js';
import { TipDemo } from './tip-demo.js';
import { PAUSE } from './pause.js';
import { WING, wingRect, overlaps, zoneOf } from './wings.js';

export const CARD = {
	PLINTH: { dist: 1.0, below: 25, lowest: 30 }, // at the scale model: metres from the eyes, degrees below them (to `lowest` to clear the house)
	INSIDE: { dist: 1.4, below: 15 }, // inside
	AWAY: 40, AWAY_FOR: 1.0, FOLLOW: 0.5, // inside: looked this far away for this long, it glides back over FOLLOW (s)
	QUIET: 20, QUIET_OPACITY: 0.6, // after this many seconds, this strong, its hand stopped
	OUT: 0.3, IN: 0.3, // fades (s)
	DEMO: 0.6, DEMO_SIDE: 0.03, // its hand: 60% of the pause's, this far beside the pill's end (m, at 1.4 m)
	OFF_LINE: 'Tips off till you leave VR', OFF_FOR: 2, // after a second Skip: said for 2 s
	SKIP_HOLD: 0.5, // the Skip key is held this long (s)
};

export class MoveCard {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.group = new THREE.Group();
		this.group.name = 'move-card';
		this.group.visible = false;
		this.pill = new Label({ height: PAUSE.TIP_H, px: PAUSE.TIP_PX });
		this.pill.mesh.renderOrder = 45;
		this.pill.mesh.material.depthTest = false; // (over the place: never lost behind a wall or the plinth)
		this.group.add(this.pill.mesh);
		this.demo = new TipDemo(xr);
		xr.rig.add(this.group);
		xr.hideFromPhotos(this.group);
		this.card = null; // { tip, kind, place, t, alpha, out, quiet, away, follow, off }
		this._v = new THREE.Vector3(); this._w = new THREE.Vector3();
	}

	/** True while a card waits (the Skip key shows). */
	get waiting() { return !!this.card && !this.card.out; }

	/** A tip not done in the pause comes into the place just revealed: at the plinth or inside. */
	start(tip, kind) {
		const xr = this.xr;
		this.stop();
		const place = xr.mode === 'walk' ? 'inside' : 'plinth';
		this.card = { tip, kind, place, t: 0, alpha: 0, out: null, quiet: false, away: 0, follow: null, off: false };
		this.pill.set(tip[kind] ?? tip.hands);
		this.place();
		this.group.visible = true;
		this.playDemo();
		xr.ui.wrist.showSkip(true);
	}

	/** Its place: in the rig's space (the scale model's frame at the plinth, the head's heading inside). */
	place() {
		const xr = this.xr, c = this.card, D = THREE.MathUtils.degToRad;
		const head = this._v.setFromMatrixPosition(xr.camera.matrix);
		let yaw, dist, below;
		if (c.place === 'plinth') {
			// The plinth's axis (the stage's heading in the rig), 1.0 m from the eyes, 25° below, lower while near the house.
			xr.stage.updateMatrixWorld(true); xr.rig.updateMatrixWorld(true);
			const fwd = this._w.set(0, 0, -1).transformDirection(xr.stage.matrixWorld).transformDirection(new THREE.Matrix4().copy(xr.rig.matrixWorld).invert());
			yaw = Math.atan2(-fwd.x, -fwd.z);
			dist = CARD.PLINTH.dist;
			below = CARD.PLINTH.below;
			const zone = this.houseZone(head, yaw), g = this.size(dist);
			while (zone && below < CARD.PLINTH.lowest && overlaps(wingRect(0, -D(below), g.w, g.h, dist, 0), zone, WING.minMargin)) below += 1;
		} else {
			yaw = yawOf(xr.camera.matrix);
			dist = CARD.INSIDE.dist;
			below = CARD.INSIDE.below;
		}
		const b = D(below);
		this.group.position.set(head.x - Math.sin(yaw) * Math.cos(b) * dist, head.y - Math.sin(b) * dist, head.z - Math.cos(yaw) * Math.cos(b) * dist);
		this.group.rotation.set(-b, yaw, 0, 'YXZ'); // (its top leaned away: facing the eyes above it)
		this.group.scale.setScalar(dist / PAUSE.AHEAD); // (the pill's words at the pause's 1.2°, whatever the distance)
		c.yaw = yaw; c.dist = dist; c.below = below;
	}

	/** The pill's size (m) at distance dist. */
	size(dist) {
		const g = this.pill.mesh.geometry.parameters, k = dist / PAUSE.AHEAD;
		return { w: (g?.width ?? 0.4) * k, h: (g?.height ?? PAUSE.TIP_H) * k };
	}

	/** The house seen from the head (rig space), looking along yaw: for the 2° margin. */
	houseZone(head, yaw) {
		const xr = this.xr;
		if (!xr.model || xr.mode !== 'dollhouse') return null;
		const box = xr.modes.dollhouse.houseBox(), pts = [];
		for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) pts.push(xr.rig.worldToLocal(new THREE.Vector3(x, y, z)));
		return zoneOf(new THREE.Box3().setFromPoints(pts), head, yaw);
	}

	/** Its hand at 60%, beside the pill's right end, looping (in the world). */
	playDemo() {
		const xr = this.xr, c = this.card, tip = c.tip;
		if (!tip.demo) return;
		this.group.updateMatrixWorld(true);
		const g = this.pill.mesh.geometry.parameters;
		const at = this.group.localToWorld(new THREE.Vector3((g?.width ?? 0.4) / 2 + CARD.DEMO_SIDE + 0.06, 0, 0));
		const floorY = xr.rig.localToWorld(this._w.set(0, 0, 0)).y, head = xr.headWorld(), { forward } = xr.viewAxes();
		const target = c.place === 'plinth' && xr.model
			? xr.modes.dollhouse.houseBox().getCenter(new THREE.Vector3()) // (walk in: the arc lands on the model)
			: new THREE.Vector3(head.x + forward.x * 2, floorY + 0.01, head.z + forward.z * 2);
		this.demo.play(c.kind, target, { demo: tip.demo, at, scale: CARD.DEMO });
	}

	/** The tip's move was done (js/pause.js note()): a tick, and it fades. */
	done(event) {
		const c = this.card;
		if (!c || c.out || c.tip.id !== event) return;
		if (this.xr.soundLevel !== 'off') this.xr.sound.play('tick', 0.6);
		this.fade();
	}

	/** Skip (the key over the main hand): this tip only; a second Skip this session, the tips off till you leave VR. */
	skip() {
		const xr = this.xr, c = this.card;
		if (!c || c.out) return;
		const store = xr.store;
		store.skips = (store.skips ?? 0) + 1;
		if (store.skips >= 2) {
			store.tipsOff = true;
			c.off = true;
			this.pill.set(CARD.OFF_LINE);
			this.demo.fadeOut();
			c.out = { t: -CARD.OFF_FOR }; // (said for 2 s, then it fades)
			xr.ui.wrist.showSkip(false);
			return;
		}
		this.fade();
	}

	/** It fades out (0.3 s), then goes. */
	fade() {
		const c = this.card;
		if (!c || c.out) return;
		c.out = { t: 0 };
		this.demo.fadeOut();
		this.xr.ui.wrist.showSkip(false);
	}

	/** Gone at once (a move between places, leaving VR). */
	stop() {
		this.card = null;
		this.group.visible = false;
		this.demo.stop();
		this.xr.ui?.wrist?.showSkip(false);
	}

	end() { this.stop(); }

	/** Once a frame. */
	update(dt) {
		const c = this.card;
		if (!c) return;
		c.t += dt;
		this.demo.update(dt);
		if (c.out) {
			c.out.t += dt;
			const a = c.out.t < 0 ? 1 : Math.max(0, 1 - c.out.t / CARD.OUT);
			this.pill.mesh.material.opacity = a * (c.quiet && !c.off ? CARD.QUIET_OPACITY : 1);
			if (a <= 0) this.stop();
			return;
		}
		if (!c.quiet && c.t >= CARD.QUIET) { c.quiet = true; this.demo.fadeOut(); } // (present, never nagging: its hand stops)
		c.alpha = Math.min(1, c.alpha + dt / CARD.IN);
		this.pill.mesh.material.opacity = c.alpha * (c.quiet ? CARD.QUIET_OPACITY : 1);
		if (c.place === 'inside') this.follow(dt);
	}

	/** Inside: looked more than 40° away from for 1 s, it glides back in front of you (0.5 s). */
	follow(dt) {
		const xr = this.xr, c = this.card;
		if (c.follow) {
			c.follow.t += dt;
			const k = Math.min(1, c.follow.t / CARD.FOLLOW), e = k * k * (3 - 2 * k);
			this.group.position.lerpVectors(c.follow.from, c.follow.to, e);
			this.group.rotation.y = c.follow.yaw0 + angleDiff(c.follow.yaw0, c.follow.yaw1) * e;
			if (k >= 1) c.follow = null;
			return;
		}
		const yaw = yawOf(xr.camera.matrix), at = this.group.position, head = this._v.setFromMatrixPosition(xr.camera.matrix);
		const off = Math.abs(angleDiff(yaw, Math.atan2(-(at.x - head.x), -(at.z - head.z))));
		c.away = off > THREE.MathUtils.degToRad(CARD.AWAY) ? c.away + dt : 0;
		if (c.away > CARD.AWAY_FOR) {
			const from = this.group.position.clone(), yaw0 = this.group.rotation.y;
			this.place();
			c.follow = { t: 0, from, to: this.group.position.clone(), yaw0, yaw1: this.group.rotation.y };
			this.group.position.copy(from); this.group.rotation.y = yaw0;
			c.away = 0;
			if (c.tip.demo && !c.quiet) this.playDemo();
		}
	}
}

const _f = new THREE.Vector3();
/** The heading of a camera matrix (radians about the vertical; 0 looks along -Z). */
function yawOf(m) { _f.set(0, 0, -1).transformDirection(m); return Math.atan2(-_f.x, -_f.z); }
/** The shortest signed angle from a to b (radians). */
function angleDiff(a, b) { return Math.atan2(Math.sin(b - a), Math.cos(b - a)); }
