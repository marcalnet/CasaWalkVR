// Bare-hand gestures read from the WebXR hand joints (SPEC.md, C0.4, "Moving";
// a web page gets no gesture events, so they are detected here). Pure: joint
// positions in, events out, so it runs in Node tests. Never reads the Quest's
// "select" (a pinch never clicks a key).
//
//   pinch    thumb and index pinched and held PINCH_HOLD, with any palm but
//            one facing your eyes (that pinch is Meta's own menu gesture):
//            aim. Eager on purpose (the user, 25 Nov 2026: "I prefer to
//            invoke the arc accidentally rather than pinch several times";
//            a stray arc moves nothing unless let go on a steady blue ring)
//   pinchEnd the pinch opens (over PINCH_OFF): go, if the landing is steady
//   open     the palm turns towards your eyes while the pinch is held: cancel
//            (the pinch must open before it can aim again)
//   turn     while the pinch is held: a quick sideways flick of the wrist (the
//            hand turns over FLICK about the vertical within FLICK_TIME; dir +1
//            is to the right as you see it)
//   tap      a quick pinch: closed and opened again within TAP, the palm never
//            towards your eyes (it closes the wings when aimed at nothing:
//            js/xr-ui.js; the pinch and pinchEnd events come as usual)
//   fist     a closed hand (three fingertips near their knuckles), and fistEnd
//   lost     the hand stopped being tracked (cancels everything)
//
// (Meta's thumb tap and swipes, the first bare-hand teleport, missed when meant
// and fired when not on the Quest 2: the user replaced them with the pinch on
// 24 Nov 2026, and the code audit's clean-up (A4) removed them. They are in the
// history (last in b9857de; SPEC.md, C0, lists the files), to retry on a Quest 3.)
//
// The thresholds are tuned on the headset (Quest 2; ?hands shows what they
// read: js/hand-readout.js). All in metres and seconds.

import * as THREE from 'three';

export const GESTURE = {
	TO_EYES: 0.5, // a palm whose normal is within 60° of the direction to the eyes (cos 60°) faces you: never aims, and cancels
	FLICK: THREE.MathUtils.degToRad(25), FLICK_TIME: 0.25, // a wrist flick: the hand turns this much about the vertical, this fast
	FIST_ON: 0.045, // three fingertips this close to their knuckles: a closed hand
	FIST_OFF: 0.06, // two over this: open again
	FIST_HOLD: 0.15,
	PINCH_ON: 0.025, PINCH_OFF: 0.04, PINCH_HOLD: 0.1, // pinched under 2.5 cm, held 0.1 s; open over 4 cm (was 1.5 / 3 cm, 0.25 s: missed too often)
	TAP: 0.4, // a quick pinch: closed and opened again within this (s); closes the wings when aimed at nothing (build 120, M1)
	TAP_FRONT: 0.2, TAP_BELOW: 0.8, // the quick pinch's gate: at least this far in front of the eyes, at most this far below them (the waist) (m)
	TRACKED: 3, // frames a hand must have been tracked before it counts
	SMOOTH: 0.03, // seconds: joint smoothing (light: a flick is quick)
};

const FINGERS = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
/** The joints read here (WebXR names). */
export const JOINTS = ['wrist', 'thumb-tip', ...FINGERS.flatMap((f) => [`${f}-phalanx-proximal`, `${f}-tip`])];

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

/**
 * What a hand is doing this frame, from its joints ({ name: Vector3 }, world
 * positions). handedness 'left' | 'right'. Returns null when a joint is missing.
 *   normal   palm normal (out of the palm)
 *   along    the hand's length (wrist to the middle knuckle), unit
 *   tips     each finger's tip-to-knuckle distance (index, middle, ring, little)
 *   pinch    thumb tip to index tip
 *   pinchAt  the point between them (the aim passes through it)
 * out: an object to fill (reused each frame: nothing allocated).
 */
export function handShape(j, handedness, out = { normal: new THREE.Vector3(), along: new THREE.Vector3(), pinchAt: new THREE.Vector3(), tips: [0, 0, 0, 0] }) {
	for (const n of JOINTS) if (!j[n]) return null;
	const w = j.wrist, ip = j['index-finger-phalanx-proximal'], lp = j['pinky-finger-phalanx-proximal'];
	out.normal.crossVectors(_a.subVectors(ip, w), _b.subVectors(lp, w)).normalize();
	if (handedness === 'left') out.normal.negate();
	out.along.subVectors(j['middle-finger-phalanx-proximal'], w).normalize();
	FINGERS.forEach((f, i) => { out.tips[i] = j[`${f}-tip`].distanceTo(j[`${f}-phalanx-proximal`]); });
	out.pinch = j['thumb-tip'].distanceTo(j['index-finger-tip']);
	out.pinchAt.addVectors(j['thumb-tip'], j['index-finger-tip']).multiplyScalar(0.5);
	return out;
}

/**
 * One hand's gesture reader. step() once per frame with the hand's joints (or
 * null when it is not tracked) and the frame time. Returns this frame's
 * events (see the top of the file). After block() (the session back from
 * Meta's menu: XRInput.block()), a pinch or a closed hand made then gives no
 * event until the hand has been seen open: it was made under the menu (the
 * stale-input checks, S6, S8).
 */
export class HandGestures {
	constructor(handedness) {
		this.handedness = handedness;
		this.reset();
		this.blocked = false;
	}

	/** What the hand holds from now is from before: no event until it is seen open (see above). */
	block() {
		this.blocked = true;
		this.pinchHeld = false; // (an aim from before the menu is over: the modes dropped it)
		this.smooth = null; // (the joints smoothed before the menu are old: start from the next frame's)
	}

	reset() {
		this.smooth = null; // smoothed joints
		this.tracked = 0;
		this.pool ??= Array.from({ length: 64 }, () => ({ x: 0, t: 0 }));
		this.poolAt = 0;
		this._shape ??= undefined;
		this.fist = false; this.fistTime = 0;
		this.pinch = false; this.pinchTime = 0; this.pinchHeld = false; this.pinchSpent = false;
		this.tapStart = 0; this.tapFaced = false; // (the quick pinch: when it closed, and whether the palm faced you meanwhile)
		this.flick = []; // the hand's heading while the pinch is held: [{ yaw, t }], from a pool
		this.clock = 0;
		this.shape = null;
	}

	/** head: the eyes' world position (a palm facing them never aims), or null; headYaw: where the head looks (radians, + = left), so a flick is the hand turning against the head. */
	step(joints, dt, head = null, headYaw = 0) {
		this.head = head;
		this.headYaw = headYaw;
		const G = GESTURE, out = [];
		this.clock += dt;
		if (!joints) {
			if (this.tracked >= G.TRACKED || this.fist || this.pinchHeld) out.push({ type: 'lost' });
			this.reset();
			return out;
		}
		// Light smoothing (an exponential filter per joint).
		const k = this.smooth ? 1 - Math.exp(-dt / G.SMOOTH) : 1;
		if (!this.smooth) this.smooth = {};
		for (const n of JOINTS) {
			if (!joints[n]) return out; // (a partial frame: wait)
			if (!this.smooth[n]) this.smooth[n] = joints[n].clone();
			else this.smooth[n].lerp(joints[n], k);
		}
		const s = this.shape = this._shape ? handShape(this.smooth, this.handedness, this._shape) : (this._shape = handShape(this.smooth, this.handedness));
		this.tracked++;
		if (this.tracked < G.TRACKED) return out;
		let clenched = 0, loose = 0;
		for (const d of s.tips) { if (d < G.FIST_ON) clenched++; if (d > G.FIST_OFF) loose++; }

		// A closed hand (holding the model).
		const closed = clenched >= 3;
		if (this.blocked) {
			// Held from before: taken as already made, so only letting go and making it again counts.
			this.fist = closed;
			if (s.pinch < G.PINCH_ON) { this.pinch = true; this.pinchSpent = true; this.tapStart = -Infinity; }
			if (!closed && s.pinch > G.PINCH_OFF) this.blocked = false; // (seen open: what it does next counts)
			return out;
		}
		if (!this.fist) {
			this.fistTime = closed ? this.fistTime + dt : 0;
			if (this.fistTime >= G.FIST_HOLD) { this.fist = true; out.push({ type: 'fist' }); }
		} else if (loose >= 2) {
			this.fist = false; this.fistTime = 0; out.push({ type: 'fistEnd' });
		}

		this.pinchGesture(s, dt, out);
		return out;
	}

	/**
	 * Pinch and hold (any palm but one facing your eyes): aim; open the pinch:
	 * go. Turning the palm towards your eyes cancels (open), and the pinch must
	 * open before it can aim again. While held, a quick wrist flick turns (turn).
	 */
	pinchGesture(s, dt, out) {
		const G = GESTURE;
		// How much the palm faces the eyes (1: straight at them), for the gate and the ?hands card.
		s.toEyes = this.head ? s.normal.dot(_a.subVectors(this.head, s.pinchAt).normalize()) : -1;
		const facing = s.toEyes > G.TO_EYES;
		if (!this.pinch) {
			if (s.pinch < G.PINCH_ON) { this.pinch = true; this.pinchTime = 0; this.tapStart = this.clock; this.tapFaced = facing; }
		} else if (s.pinch > G.PINCH_OFF) {
			this.pinch = false; this.pinchSpent = false;
			// A quick pinch (never with the palm towards you: Meta's menu gesture).
			if (this.clock - this.tapStart <= G.TAP && !this.tapFaced && !facing) out.push({ type: 'tap' });
			if (this.pinchHeld) { this.pinchHeld = false; out.push({ type: 'pinchEnd' }); }
			return;
		}
		if (this.pinch && facing) this.tapFaced = true;
		if (!this.pinch || this.pinchSpent) return;
		if (!this.pinchHeld) {
			this.pinchTime += dt;
			// (A palm facing your eyes is Meta's menu gesture: it never aims.)
			if (facing) this.pinchTime = 0;
			if (this.pinchTime >= G.PINCH_HOLD) { this.pinchHeld = true; this.flick.length = 0; out.push({ type: 'pinch' }); }
			return;
		}
		if (facing) { this.pinchHeld = false; this.pinchSpent = true; out.push({ type: 'open' }); return; }
		// A wrist flick: the hand's heading (its length, seen from above) turns over FLICK within FLICK_TIME.
		if (Math.hypot(s.along.x, s.along.z) < 0.3) return; // (pointing up or down: no heading)
		// (Relative to the head: turning your body briskly with the pinch held turns the hand's heading too; that is not a flick.)
		const yaw = Math.atan2(-s.along.x, -s.along.z) - (this.headYaw ?? 0);
		const e = this.pool[this.poolAt++ % this.pool.length];
		e.x = yaw; e.t = this.clock;
		this.flick.push(e);
		while (this.flick.length && this.clock - this.flick[0].t > G.FLICK_TIME) this.flick.shift();
		const d = THREE.MathUtils.euclideanModulo(yaw - this.flick[0].x + Math.PI, 2 * Math.PI) - Math.PI;
		if (Math.abs(d) >= G.FLICK) {
			out.push({ type: 'turn', dir: d > 0 ? -1 : 1 }); // (yaw grows turning left)
			this.flick.length = 0;
		}
	}
}

/**
 * The pinch gate (the build-101 gate; the interaction harmony's conflict 4):
 * a hand `shape` (handShape) whose palm is not towards the eyes, at least
 * TAP_FRONT ahead of them along `forward` (the view's horizontal forward),
 * between the waist (TAP_BELOW under the eyes) and the eyes. Used by the quick
 * pinch that closes the wings (M1) and the hover ray; never by the teleport
 * pinch, which keeps its own checks (the user's wish).
 */
/**
 * Looking back at an aim (build 120, B6): letting go of a pinch flicks the hand,
 * so the landing taken is the one shown `back` seconds before. `past` holds
 * the aim's recent moments ({ age, ... }, oldest first); returns the latest one
 * at least `back` old, else the oldest (a young aim), else null.
 */
export function momentBefore(past, age, back) {
	const want = age - back;
	let best = null;
	for (const e of past) if (e.age <= want + 1e-6) best = e;
	return best ?? past[0] ?? null;
}

export function pinchGate(shape, head, forward) {
	const G = GESTURE, at = shape.pinchAt;
	if (shape.toEyes > G.TO_EYES) return false;
	const ahead = (at.x - head.x) * forward.x + (at.z - head.z) * forward.z;
	return ahead >= G.TAP_FRONT && at.y <= head.y && at.y >= head.y - G.TAP_BELOW;
}

/**
 * The aim ray for a bare hand (Meta's hand guidance): from an estimated
 * shoulder (15 cm below the head, 18 cm to the hand's side) through a point
 * of the hand (the pinch point). head: world position; right: the viewer's
 * horizontal right axis. Returns { origin, dir } (origin at that point).
 */
export function handAimRay(head, right, through, handedness) {
	const shoulder = head.clone().addScaledVector(right, handedness === 'left' ? -0.18 : 0.18);
	shoulder.y -= 0.15;
	const dir = through.clone().sub(shoulder);
	if (dir.lengthSq() < 1e-8) dir.set(0, 0, -1);
	return { origin: through.clone(), dir: dir.normalize() };
}
