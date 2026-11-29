// Holding the scale model (js/xr-dollhouse.js; C0.4, both inputs): a grip
// held anywhere, or a bare hand closed on it. It stays level, moves with the
// hand and turns only about the vertical, smoothed. Let go near the plinth it
// settles; anywhere else it floats, with a line down to the floor, and once
// nothing is near for 4 s (a ring on the plinth fills) it glides home to the
// heading it had there. Methods of the one Dollhouse (mixed in by
// js/xr-dollhouse.js; moved there unchanged, 27 Nov 2026).

import * as THREE from 'three';
import { UP } from './xr-targets.js';
import { ease } from './tween.js';

/**
 * The heading a floating model glides home to, from `yaw` (where it floats): the one it had on the plinth when it
 * was picked up (`home`), reached the short way round (build 215's A6, the user's decision: it always comes back
 * to its own heading, about the vertical only; before, it kept the turn given in the air, rounded to a quarter turn).
 */
export function homeYaw(yaw, home) { return yaw + Math.atan2(Math.sin(home - yaw), Math.cos(home - yaw)); }

export const HOLD_REACH = 0.08; // a closed hand within this of the model's box holds it
const DROP_NEAR = 0.15; // let go this close to the plinth top (over it): it settles
const DROP_NEAR_HAND = 0.3, DROP_OVER_HAND = 0.15; // bare hands, with no depth cues and a shaky hold: twice as far above it, and 15 cm beyond its edge
const RETURN_AWAY_HAND = 0.15; // a bare hand counts as "at the model" only this close, and only above the waist (a hand hanging at your side, or one tracking lost in the model's box, never keeps it from going home)
const RETURN_GLIDE = 1.6, RETURN_LOOK = THREE.MathUtils.degToRad(60); // the glide home (s; build 111's 1.6 s, which build 120 cut to 0.3 s: see long below; the Lead offers the user 3.2 s); the plinth must be within this of where you look
const HOME_RING = { across: 1 / 3, line: 0.03, colour: 0x1d2329, opacity: 0.9, track: 0.25 }; // the countdown ring: a third of the plinth's width across, a 3 cm graphite line (the theme's text colour), fill 90%, track 25% (build 120's design, item 6)
const RETURN_ARC = 0.2; // the glide home rises this much at its middle (m)
const RETURN_AWAY = 0.3, RETURN_WAIT = 4; // a floating model goes home once nothing is within 0.3 m for 4 s
const GRAB_SMOOTH = 0.06, GRAB_SMOOTH_HAND = 0.1; // seconds: a held model follows a controller / a bare hand smoothed this much
const HAND_TURN_DEAD = THREE.MathUtils.degToRad(3); // a bare hand's turn: changes under 3° are tremor, ignored
const MAX_FRAME_TURN = THREE.MathUtils.degToRad(20); // a held model turns at most this much in one frame
export const WAIST = 0.8; // a pinching hand this far below the eyes is at your side: it never aims, and an aim cancels (m)

/** Holding, floating and the glide home: methods of the Dollhouse. */
export const holdPart = {
	/** Floating: the line down, the ring home, the faint box (from the constructor). */
	initHold(xr) {
		// Floating: a line down to the floor, and the ring on the plinth that fills before it goes home.
		this.dropLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]),
			new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.03, gapSize: 0.03, transparent: true, opacity: 0.6 }));
		this.dropLine.visible = false; this.dropLine.frustumCulled = false; this.dropLine.name = 'drop-line';
		this.homeRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64, 1).rotateX(-Math.PI / 2),
			new THREE.MeshBasicMaterial({ color: HOME_RING.colour, transparent: true, opacity: HOME_RING.opacity, depthWrite: false, side: THREE.DoubleSide }));
		this.homeRing.visible = false; this.homeRing.name = 'home-ring';
		this.homeOutline = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64, 1).rotateX(-Math.PI / 2),
			new THREE.MeshBasicMaterial({ color: HOME_RING.colour, transparent: true, opacity: HOME_RING.track, depthWrite: false, side: THREE.DoubleSide }));
		this.homeOutline.visible = false;
		this.holdBox = new THREE.Box3Helper(new THREE.Box3(), 0xffffff);
		this.holdBox.material.transparent = true; this.holdBox.material.opacity = 0.35;
		this.holdBox.visible = false;
		xr.stage.add(this.homeRing, this.homeOutline);
		xr.scene.add(this.dropLine, this.holdBox);
		xr.hideFromPhotos('model-hold', this.dropLine, this.homeRing, this.homeOutline, this.holdBox);
	},

	/** Where a hand holds (world): a bare hand's palm centre (between the wrist and the middle knuckle), a controller's grip. Null when not tracked. */
	holdPoint(c, out = new THREE.Vector3()) {
		if (c.isHand) {
			const input = this.xr.input, knuckle = input.joint(c, 'middle-finger-phalanx-proximal', out);
			const wrist = knuckle && input.joint(c, 'wrist', this._wrist ??= new THREE.Vector3());
			return wrist ? knuckle.add(wrist).multiplyScalar(0.5) : null;
		}
		c.grip.updateMatrixWorld(true);
		return out.setFromMatrixPosition(c.grip.matrixWorld);
	},

	/** A hand's turn in the world (the wrist joint, or the controller's grip). */
	holdTurn(c, out = new THREE.Quaternion()) {
		const o = c.isHand ? c.hand.joints?.wrist : c.grip;
		if (!o) return null;
		o.updateMatrixWorld(true);
		return o.getWorldQuaternion(out);
	},

	/** Takes hold of the model with c (a controller's grip or a closed bare hand). */
	startGrab(c) {
		const xr = this.xr, p = this.holdPoint(c), q = this.holdTurn(c);
		if (!p || !q) return;
		xr.pause?.note('grab'); // (the grab tip is learnt: js/pause.js)
		if (!this.floating) this.plinthYaw = this.doll.yaw; // (taken from the plinth: the heading it goes home to)
		if (this.settling) { xr.tweens.stop(this.settling); this.settling = null; }
		this.stopFloating();
		this.cancelHandAim();
		xr.anchor.updateMatrixWorld(true);
		const hand = c.isHand;
		this.grab = { c, kind: hand ? 'hand' : 'controller', p0: p, qPrev: q.clone(), raw: 0, turn: 0,
			pos0: xr.stage.worldToLocal(xr.anchor.position.clone()), yaw0: this.doll.yaw,
			pos: this.doll.pos.clone(), yaw: this.doll.yaw };
		xr.sound.play('grab');
		if (!c.isHand) xr.haptics.play(c, 'click');
	},

	/**
	 * The held model follows the hand, level: it moves with the hold point
	 * and turns only with the hand's turn about the vertical (a bare hand's
	 * turns under 3° are ignored), smoothed, never into the plinth or the floor.
	 */
	updateGrab(dt) {
		const xr = this.xr, g = this.grab, p = this.holdPoint(g.c), q = this.holdTurn(g.c);
		if (!p || !q) return; // (tracking lost for a moment: the model stays where it is)
		// The hand's turn about the vertical since it took hold, added up frame by frame:
		// each frame's small turn, its twist about the vertical. (The twist of the whole turn
		// since taking hold flips sign once the hand has rolled or pitched about 180°: the
		// tester's finding, a 36° jump.) A frame's turn is never more than 20° (a tracking glitch).
		const dq = q.clone().multiply(g.qPrev.invert());
		g.qPrev.copy(q);
		if (dq.w < 0) { dq.x = -dq.x; dq.y = -dq.y; dq.z = -dq.z; dq.w = -dq.w; } // (the short way round)
		g.raw += THREE.MathUtils.clamp(2 * Math.atan2(dq.y, dq.w), -MAX_FRAME_TURN, MAX_FRAME_TURN);
		const raw = g.raw;
		// A bare hand: the turn trails the hand's by up to 3° (a dead zone, so tremor never turns it).
		if (g.kind === 'hand') {
			const d = THREE.MathUtils.euclideanModulo(raw - g.turn + Math.PI, 2 * Math.PI) - Math.PI;
			if (Math.abs(d) > HAND_TURN_DEAD) g.turn += d - Math.sign(d) * HAND_TURN_DEAD;
		} else {
			g.turn = raw;
		}
		// Where the model goes, in stage space: its offset from the hold point, turned with the hand.
		const st = xr.stage, p0 = st.worldToLocal(g.p0.clone()), now = st.worldToLocal(p.clone());
		const pos = g.pos0.clone().sub(p0).applyAxisAngle(UP, g.turn).add(now);
		const k = 1 - Math.exp(-dt / (g.kind === 'hand' ? GRAB_SMOOTH_HAND : GRAB_SMOOTH));
		g.pos.lerp(pos, k);
		g.yaw += (g.yaw0 + g.turn - g.yaw) * k;
		// (doll.pos is the anchor's place: the model's offset in it stays, so the anchor moves and turns as above)
		this.doll.pos.copy(g.pos);
		this.doll.yaw = g.yaw;
		this.apply();
		this.keepAbove();
	},

	/** Never into the plinth or the floor: the model's lowest point stays 4 mm above them. */
	keepAbove(margin = 0) {
		const xr = this.xr, box = this.modelBox();
		const c = xr.stage.worldToLocal(box.getCenter(new THREE.Vector3()));
		const { W, D } = xr.plinthSize;
		const over = xr.vrView && Math.abs(c.x) < W / 2 + margin && Math.abs(c.z + xr.plinthDistance) < D / 2 + margin;
		const limit = (over ? xr.plinthH : xr.vrView ? 0 : xr.lift) + 0.004;
		if (box.min.y < limit) { this.doll.pos.y += limit - box.min.y; this.apply(); }
		return { box, over };
	},

	/**
	 * Lets go. Near the plinth (its base close to the top, over it, nearly
	 * level) it settles there, level; anywhere else it floats (and goes home by
	 * itself: updateFloating).
	 */
	release(quiet = false) {
		const xr = this.xr, g = this.grab;
		this.grab = null;
		if (!g) return;
		const hand = g.kind === 'hand';
		const { box, over } = this.keepAbove(hand ? DROP_OVER_HAND : 0);
		if (over && box.min.y - xr.plinthH < (hand ? DROP_NEAR_HAND : DROP_NEAR)) this.settleDown(0.35, hand, quiet);
		else this.floating = { wait: 0, going: null };
	},

	/** Glides down onto the plinth (keeping its place over it), levelling itself; sound settle. */
	settleDown(duration, centre = false, quiet = false) {
		const xr = this.xr, from = this.doll.pos.clone();
		this.settling = xr.tweens.start({
			duration, ease: ease.inOut, long: true, // (0.35 s: just over the 0.3 s cap)
			step: (k) => {
				this.doll.pos.y = from.y + (xr.plinthH + 0.004 - from.y) * k;
				// (Let go a hand's breadth beyond its edge: it also slides onto the plinth, never half off it.)
				if (centre) { this.doll.pos.x = from.x * (1 - k); this.doll.pos.z = from.z + (-xr.plinthDistance - from.z) * k; }
				this.apply();
			},
			done: () => { this.settling = null; this.apply(); if (!quiet) xr.sound.play('settle'); }, // (quiet: a cancel, R1, makes no sound)
		});
	},

	/** No longer floating: the ring and the drop line go. */
	stopFloating() {
		if (this.floating?.going) this.xr.tweens.stop(this.floating.going);
		this.floating = null;
		this.dropLine.visible = this.homeRing.visible = this.homeOutline.visible = false;
	},

	/**
	 * A floating model: the line down to the floor, and the countdown home.
	 * It waits while a hand or a controller is within RETURN_AWAY of it, then
	 * after RETURN_WAIT seconds glides home along a gentle arc and settles.
	 */
	updateFloating(dt) {
		const xr = this.xr, f = this.floating;
		// The faint box when a bare hand is close enough to hold the model.
		const box = this.modelBox(this._box ??= new THREE.Box3()), p = this._p ??= new THREE.Vector3();
		let canHold = false, near = false;
		for (const c of xr.input.controllers) {
			if (!c.touch.tracked || !this.holdPoint(c, p)) continue; // (a hand, or a controller in hand: not one put down)
			const d = box.distanceToPoint(p);
			if (c.isHand && d < HOLD_REACH && !this.grab) canHold = true;
			if (c.isHand) { if (d < RETURN_AWAY_HAND && p.y >= xr.headWorld().y - WAIST) near = true; } else if (d < RETURN_AWAY) near = true;
		}
		this.holdBox.box.copy(box);
		this.holdBox.visible = canHold;
		if (!f) return;
		if (f.going) return; // (the glide home runs on its tween)
		f.wait = near || this.grab ? 0 : f.wait + dt;
		// The line down to the floor, from under the model's middle.
		const c = box.getCenter(new THREE.Vector3());
		const pos = this.dropLine.geometry.attributes.position;
		pos.setXYZ(0, c.x, box.min.y, c.z); pos.setXYZ(1, c.x, xr.vrView ? 0 : xr.lift, c.z);
		pos.needsUpdate = true;
		this.dropLine.computeLineDistances();
		this.dropLine.visible = true;
		// Its place on the plinth: an outline, and a ring that fills over the wait.
		const r = Math.max(0.08, xr.plinthSize.W * HOME_RING.across / 2); // (a third of the plinth's width across, in its middle)
		if (this.homeRingR !== r) { // (the line stays 3 cm wide whatever the radius)
			this.homeRingR = r;
			for (const m of [this.homeRing, this.homeOutline]) { m.geometry.dispose(); m.geometry = new THREE.RingGeometry(Math.max(0.01, 1 - HOME_RING.line / r), 1, 64, 1).rotateX(-Math.PI / 2); }
		}
		for (const m of [this.homeRing, this.homeOutline]) {
			m.position.set(0, xr.plinthH + 0.003, -xr.plinthDistance);
			m.scale.setScalar(r);
			m.visible = xr.vrView;
		}
		const n = this.homeRing.geometry.index.count;
		this.homeRing.geometry.setDrawRange(0, Math.floor((n / 6) * Math.min(1, f.wait / RETURN_WAIT)) * 6);
		// The plinth more than 60° from where you look: it waits for you to look (the ring, full, breathes slowly).
		if (f.wait >= RETURN_WAIT) {
			const head = xr.headWorld(), look = this._look3 ??= new THREE.Vector3(), to = this._to3 ??= new THREE.Vector3();
			look.setFromMatrixColumn(xr.camera.matrixWorld, 2).negate();
			xr.stage.localToWorld(to.set(0, xr.plinthH, -xr.plinthDistance)).sub(head).normalize();
			if (look.angleTo(to) > RETURN_LOOK) {
				this.homeRing.material.opacity = HOME_RING.opacity * (0.7 + 0.3 * Math.sin(this.clockT = (this.clockT ?? 0) + dt * 2.2));
				return;
			}
			this.homeRing.material.opacity = HOME_RING.opacity;
			this.goHome();
		}
	},

	/**
	 * The glide home: 1.6 s (smooth ease: no jolt as it starts or stops) along a gentle arc rising 20 cm at its
	 * middle, turning back to the heading it had on the plinth when it was picked up (homeYaw), then it
	 * settles (sound settle).
	 */
	goHome() {
		const xr = this.xr, f = this.floating;
		const from = this.doll.pos.clone(), to = new THREE.Vector3(0, xr.plinthH + 0.004, -xr.plinthDistance);
		const yaw0 = this.doll.yaw, yaw1 = homeYaw(yaw0, this.plinthYaw ?? 0);
		this.dropLine.visible = false;
		f.going = xr.tweens.start({
			duration: RETURN_GLIDE, ease: ease.smooth, long: true, // (long: tweens are capped at 0.3 s otherwise; build 120's glide ran 0.3 s)
			step: (k) => {
				this.doll.pos.lerpVectors(from, to, k);
				this.doll.pos.y += Math.sin(Math.PI * k) * RETURN_ARC;
				this.doll.yaw = yaw0 + (yaw1 - yaw0) * k;
				this.apply();
			},
			done: () => { this.apply(); this.floating = null; this.stopFloating(); xr.sound.play('settle'); },
		});
	},
};
