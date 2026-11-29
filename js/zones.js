// The areas (presence.md §10: one model for both places, the user's "one rule
// for the scale model and inside", 29 Nov; step P9): three horizontal areas
// round you, left, centre and right, so the tools, the hands and the main
// hand's keys never meet by accident.
//
//   left    belongs to the tools (with Main hand: Left everything mirrors).
//   centre  the view ahead: VIEW (50°) each side of ahead. Nothing rests in it.
//   right   belongs to the main hand's keys (← Back, Settings).
//
// Ahead: at the scale model, the direction from the eyes to the plinth's
// middle (it moves only as you move round the plinth); inside, the body's
// direction, following the head slowly (followBody: build 345's D7).
// Places add obstacles, never rules: at the scale model Walk in →, the levels
// stack and the scale plate move the centre's edge on their side to CLEAR
// beyond themselves, CAP at most. A hand is in an area by the horizontal angle
// from the eyes to its wrist (or grip), with HYST of hysteresis.
//
// A group (the three tools with their tags; ← Back and Settings) rests over
// its hand if that leaves the whole group outside the centre, else it waits
// at the centre's edge on its own side, its inner edge as drawn on that edge,
// 0.5 m from the eyes along the floor, at its place over the hand's height held to
// 10-35° below the eyes (restPlace).
// It glides between on a critically damped spring of 0.25 s, and glides too
// when its hand's place jumps (S12: never a snap). Never within 0.30 m of the
// eyes: pushed out along the line from the eyes, never hidden.
// Pure: angles in radians (positive turns left, as the rig's yaw), points in
// the world. Runs in Node tests.

import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;

export const ZONES = {
	HYST: deg(5), // a hand leaves the centre only this far outside its edge (AREAS.HYST: the same 5°)
	BODY_STILL: deg(25), BODY_TAU: 0.8, BODY_LAG: deg(90), BODY_WAIT: 2.0, // the body's direction follows the head's (D7: only after the head has stayed past BODY_STILL for BODY_WAIT s; never more than BODY_LAG behind)
};

export const TOOLS = {
	SPRING: 0.25, // the glide (s): critically damped
	EYES: 0.3, // never nearer the eyes than this (the clip distance): pushed out
	REACH: 0.25, REACH_CLEAR: 0.35, // the other hand's tip this close to a tool: within reach, until this far
	LOST_HOLD: 1, LOST_FADE: 0.2, // tracking lost: they stay 1 s, then fade
	JUMP: 0.05, // (m) at home, their anchor moving further than this in one frame (in the rig: a teleport moves the rig, not this) glides there, never snaps (build 326's B1, S12)
};

/**
 * K1's question, asked by both groups (presence.md §9.3 and §10.4: "is a hand coming to me?"): the tools' reach lock and the
 * main hand's keys hold still for a hand that is coming, not for one that is merely near. A sign that a press or a take is
 * coming: a tip within TOOLS.REACH_CLEAR on the group's front side that has come APPROACH (m) nearer in APPROACH_T (s), and
 * AFTER (s) more; a tip (or a laser, for the keys) at the group. Without a contact (a touch, a press, a trigger), one hold
 * lasts MAX (s) at most; a new approach starts a new one.
 */
export const HOLD = { APPROACH: 0.02, APPROACH_T: 0.3, AFTER: 0.5, MAX: 3 };

/** One tip's record for approachStep: its distances over the last APPROACH_T (a ring of 32, reused: nothing allocated per frame). */
export const approachTrack = () => ({ at: [], n: 0, until: -Infinity });

/**
 * One tip, one frame: d its distance to the group's nearest key or tool (m), front whether it is on the group's front side.
 * True while it is coming (APPROACH nearer within APPROACH_T, within TOOLS.REACH_CLEAR, in front), and AFTER s more.
 * (32 entries: APPROACH_T at 72-90 fps is 22-27 frames; 16 cut it to 0.22 s, the Tester's review.)
 */
export function approachStep(h, now, d, front) {
	const e = h.at[h.n % 32] ??= { t: 0, d: 0 };
	h.n++; e.t = now; e.d = d;
	let far = d;
	for (const p of h.at) if (now - p.t <= HOLD.APPROACH_T && p.d > far) far = p.d;
	if (d < TOOLS.REACH_CLEAR && front && far - d >= HOLD.APPROACH) h.until = now + HOLD.AFTER;
	return now <= h.until;
}

/**
 * The hold, one frame (K1, for both groups): s { on, age, spent, was } kept by the caller. approaching: a tip is coming
 * (approachStep); at: a tip or a laser at the group; contact: a touch, a press or a trigger (no time limit while it lasts);
 * settled: the group rests where it was going (a hold begins only then, never mid-glide: C8). Returns s.on.
 */
export function holdStep(s, approaching, at, contact, settled, dt) {
	const want = approaching || at;
	if (!want) { s.age = 0; s.spent = false; }
	else if (s.on && !contact) s.age += dt;
	if (s.on && !contact && s.age > HOLD.MAX) s.spent = true; // (MAX without a contact: the group goes where it belongs, the tip still near)
	if (approaching && !s.was && s.spent) { s.spent = false; s.age = 0; } // (a new approach starts a new hold)
	s.was = approaching;
	s.on = want && !s.spent && (s.on || settled);
	return s.on;
}

/** A fresh hold for holdStep. */
export const holdState = () => ({ on: false, age: 0, spent: false, was: false });

/**
 * The tools arrive after the place (build 326's D11, the user's rule): after a
 * move between places (Enter VR, Walk in, ← Back, a new home, leaving) they are
 * hidden and inert from the move's first frame; once the place is fully lit,
 * they wait DELAY (s; ?tools=<s> to try values, 0-3), then until they rest
 * where they go (at most EXTRA more), then fade in over FADE. A placement
 * glitch settles unseen. Not after a teleport or a snap turn: the tools ride
 * the rig there.
 */
export const TOOLS_ARRIVE = { DELAY: 1.5, EXTRA: 1.0, FADE: 0.3 };
/**
 * How they arrive (build 326's D11a, the user's "pop and settle"): each resting tool scales 0 → 1 about its own middle over
 * POP (s) on ease.spring, opacity 1 throughout (nothing slides, so nothing can hide or fake a place), the tools STAGGER (s)
 * apart from the one nearest the centre outward, the main hand's keys with the first; each is inert until its scale reaches LIVE.
 */
export const TOOLS_POP = { POP: 0.25, STAGGER: 0.04, LIVE: 0.8 };

/** The shortest signed angle from a to b. */
export const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** The yaw (positive turns left; 0 looks along -Z) from `from` to `to`, horizontally. */
export const yawTo = (from, to) => Math.atan2(-(to.x - from.x), -(to.z - from.z));

/**
 * The body's direction, following the head's yaw (build 345's D7, "ahead must not flee your eyes"): still while the head
 * is within BODY_STILL of it, and still for BODY_WAIT s after it goes past (a look at the tools or the keys, and a reach,
 * fit inside); then it turns towards the head (BODY_TAU) until it faces the same way again (within 1°). Never more than
 * BODY_LAG behind, wait or not. While `hold` (a tip within reach of a tool or a key, a laser resting on a key) it doesn't
 * move and the wait starts again. A teleport resets it (null: it starts where the head looks); a snap turn turns it.
 * body: { yaw, following, away } or null. Returns the new state.
 */
export function followBody(body, head, dt, hold = false) {
	if (!body) return { yaw: head, following: false, away: 0 };
	let { yaw, following, away = 0 } = body;
	let d = angleDiff(yaw, head);
	if (hold) { following = false; away = 0; } // (held: it doesn't follow, and the wait starts again; the lag limit below still holds, the Tester's review)
	else away = Math.abs(d) > ZONES.BODY_STILL ? away + dt : 0;
	if (away >= ZONES.BODY_WAIT) following = true;
	if (following) {
		yaw += d * (1 - Math.exp(-dt / ZONES.BODY_TAU));
		d = angleDiff(yaw, head);
		if (Math.abs(d) < THREE.MathUtils.degToRad(1)) { following = false; away = 0; }
	}
	if (Math.abs(d) > ZONES.BODY_LAG) yaw = head - Math.sign(d) * ZONES.BODY_LAG;
	return { yaw, following, away };
}

/**
 * Which area a hand is in ('left' | 'centre' | 'right') by its yaw from the
 * eyes, against a centre { left, right } (yaws); `was`: its area last frame
 * (the hysteresis: once in the centre it leaves only HYST outside the edge).
 */
export function areaOf(yaw, centre, was = null) {
	const l = angleDiff(centre.left, yaw), r = angleDiff(centre.right, yaw); // (> 0: left of that edge)
	const h = was === 'centre' ? ZONES.HYST : 0;
	if (l > h) return 'left';
	if (r < -h) return 'right';
	return 'centre';
}

/** A point kept at least TOOLS.EYES from the eyes: pushed out along the line from them. */
export function keepFromEyes(p, head) {
	const d = p.distanceTo(head);
	if (d < TOOLS.EYES && d > 1e-6) p.sub(head).multiplyScalar(TOOLS.EYES / d).add(head);
	return p;
}

/**
 * A critically damped spring towards `target` over `time` (s): moves `pos`
 * and its velocity `vel` (vectors, in place) one step of dt. No overshoot.
 */
export function dampTowards(pos, vel, target, dt, time = TOOLS.SPRING) {
	const w = 2 / Math.max(1e-3, time), x = w * dt, k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
	const cx = pos.x - target.x, cy = pos.y - target.y, cz = pos.z - target.z;
	const tx = (vel.x + w * cx) * dt, ty = (vel.y + w * cy) * dt, tz = (vel.z + w * cz) * dt;
	vel.set((vel.x - w * tx) * k, (vel.y - w * ty) * k, (vel.z - w * tz) * k);
	pos.set(target.x + (cx + tx) * k, target.y + (cy + ty) * k, target.z + (cz + tz) * k);
	return pos;
}

/**
 * A line of sight, for the rulebook's I18 check only since the keys stopped making room (K2, P9): from the eyes, a round
 * thing (centre at, radius r) covers a key when it is nearer than the key and the angle between their centres is under its
 * angular radius + the key's + IN (1°), or once covering, OUT (3°: the hysteresis). At full size.
 */
export const SIGHT = { IN: THREE.MathUtils.degToRad(1), OUT: THREE.MathUtils.degToRad(3), CLEAR_FOR: 0.4, TOOL_R: 0.06 }; // (TOOL_R: a tool in the fan as a round thing, its size at fan scale (m): for the main hand's keys' line of sight, and a resting tool's own, build 247's C7d)

const _o = new THREE.Vector3(), _k = new THREE.Vector3();
/** True if a round thing (centre at, radius r) covers a key (centre key, half-diagonal keyR) seen from eye; was: it covered last frame. */
export function covers(eye, at, r, key, keyR, was = false) {
	const dO = _o.subVectors(at, eye).length(), dK = _k.subVectors(key, eye).length();
	if (dO >= dK || dO < 1e-6) return false;
	const sum = Math.asin(Math.min(1, r / dO)) + Math.asin(Math.min(1, keyR / dK)) + (was ? SIGHT.OUT : SIGHT.IN);
	return _o.angleTo(_k) < sum;
}

// The one areas model's numbers and functions (presence.md §10; the header above says the rule).

export const AREAS = {
	VIEW: deg(50), // the centre's half-width, both sides, both places (the user's number)
	CLEAR: deg(3), // an obstacle moves the centre's edge to this far beyond itself
	CAP: deg(55), // ... to this at most
	HYST: deg(5), // a group starts riding only with its inner edge this far outside the edge (it stops at the edge)
	BELOW_MIN: deg(10), BELOW_MAX: deg(35), // waiting: between these below eye level (its place over the hand's, held to the band)
	FLAT: 0.5, // (m) waiting: this far from the eyes along the floor, both groups, at every height, so every bearing is the same at every height: ← Back 54°, the camera 66°, the marker 79° (the Designer's ruling, 29 Nov; 0.51-0.61 m from the eyes)
	NO_HAND: { below: deg(25) }, // waiting with no hand to read and none known before
	NEAR_EYES: 0.05, // (m) a point this near the eyes, seen from above, has no steady bearing: it moves no edge
	UNDER: 0.12, // (m) a hand's wrist this near the eyes, seen from above, has no steady angle: it keeps the area it had (D7)
	REACH: { tools: 0.146, keys: 0.037 }, // (m) each group's reach towards the centre until measured as drawn (drawnReach): the Quest 2 emulator's measure, 29 Nov
};

/**
 * A group's drawn reach towards the centre from its middle (m): its local box at the size it is drawn now, the side facing
 * the centre (side +1, a group on the left: the viewer's right, the group's +X as it faces the eyes). A label counts by its
 * drawn pill (userData.drawnWidth), not its plane. Callers measure it once at full size and keep it. Null if nothing shows.
 */
const _rm = new THREE.Matrix4(), _ri = new THREE.Matrix4(), _rb = new THREE.Box3(), _rp = new THREE.Box3(), _rs = new THREE.Vector3();
export function drawnReach(group, side) {
	group.updateWorldMatrix(true, true);
	_ri.copy(group.matrixWorld).invert();
	_rb.makeEmpty();
	group.traverseVisible((o) => {
		if (!o.geometry) return;
		if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
		_rp.copy(o.geometry.boundingBox);
		const dw = o.userData.drawnWidth;
		if (dw !== undefined) { _rp.min.x = Math.max(_rp.min.x, -dw / 2); _rp.max.x = Math.min(_rp.max.x, dw / 2); }
		_rb.union(_rp.applyMatrix4(_rm.multiplyMatrices(_ri, o.matrixWorld)));
	});
	if (_rb.isEmpty()) return null;
	return (side > 0 ? _rb.max.x : -_rb.min.x) * group.getWorldScale(_rs).x;
}

/** Ahead (a yaw): to the place's focus (the plinth's middle) if it has one, else the body's yaw. */
export const aheadOf = (eyes, focus, body) => (focus ? yawTo(eyes, focus) : body);

/**
 * The centre { ahead, left, right } (yaws, as areaOf takes it): `view` each side of ahead, or CLEAR beyond the outermost
 * obstacle point on that side as seen if that is further, never past CAP (but never under `view`). Obstacles: world points.
 */
export function centreOf(ahead, eyes, obstacles = [], view = AREAS.VIEW) {
	let left = view, right = view;
	for (const p of obstacles) {
		if (Math.hypot(p.x - eyes.x, p.z - eyes.z) < AREAS.NEAR_EYES) continue;
		const a = angleDiff(ahead, yawTo(eyes, p)); // (> 0: to the left)
		const reach = Math.min(AREAS.CAP, Math.abs(a) + AREAS.CLEAR);
		if (a > 0) left = Math.max(left, reach); else right = Math.max(right, reach);
	}
	return { ahead, left: ahead + left, right: ahead - right };
}

const _ie = new THREE.Vector3();
/**
 * The bearing (yaw) of a group's inner edge as seen from the eyes, its middle at `at`, facing the eyes, reaching `inner`
 * metres towards the centre (side +1: a group on the left, its inner side the viewer's right).
 */
export function innerYaw(eyes, at, inner, side) {
	const fx = at.x - eyes.x, fz = at.z - eyes.z, f = Math.hypot(fx, fz) || 1;
	// (the viewer's right, horizontal and across the line of sight: forward × up)
	return yawTo(eyes, _ie.set(at.x - (fz / f) * inner * side, at.y, at.z + (fx / f) * inner * side));
}

/** A point at yaw, `below` under eye level, `flat` from the eyes along the floor. */
export function spotAt(eyes, yaw, below, flat, out = new THREE.Vector3()) {
	return out.set(eyes.x - Math.sin(yaw) * flat, eyes.y - Math.tan(below) * flat, eyes.z - Math.cos(yaw) * flat);
}

/**
 * Where a group rests this frame (presence.md §10.4). One function for the tools and the keys, in both places. Pure.
 *   side     +1 the group's side is the left (the tools with the main hand on the right), -1 the right
 *   centre   centreOf's answer
 *   eyes     the eyes (world)
 *   hand     null (no hand to read), or { wrist, at, fresh }: its wrist (world), the group's place over it (world), and
 *            whether it may carry the group (fresh: tracked, proved)
 *   inner    the group's reach towards the centre from its middle, as drawn at full size (m)
 *   was      'ride' | 'wait' | null: its answer last frame (the hysteresis)
 *   last     { below }: its last known place over the hand's height (for no hand), or null
 * Waiting: FLAT from the eyes along the floor, at its place over the hand's angle below eye level (hand.at), held to
 * BELOW_MIN-BELOW_MAX; the hand's distance doesn't matter.
 * Fills and returns res: { mode: 'ride' | 'wait', at (world), below, inner (the inner edge's yaw) }.
 */
export function restPlace({ side, centre, eyes, hand = null, inner, was = null, last = null }, res = { at: new THREE.Vector3() }) {
	const edge = side > 0 ? centre.left : centre.right;
	const outside = (yaw) => side * angleDiff(edge, yaw); // (> 0: outside the centre, on the group's side)
	if (hand?.fresh && side * angleDiff(centre.ahead, yawTo(eyes, hand.wrist)) > 0) {
		const i = innerYaw(eyes, hand.at, inner, side);
		if (outside(i) >= (was === 'ride' ? 0 : AREAS.HYST)) {
			res.mode = 'ride'; res.at.copy(hand.at); res.inner = i;
			res.below = null;
			return res;
		}
	}
	let below;
	if (hand) {
		const w = hand.at;
		below = THREE.MathUtils.clamp(Math.atan2(eyes.y - w.y, Math.hypot(w.x - eyes.x, w.z - eyes.z)), AREAS.BELOW_MIN, AREAS.BELOW_MAX); // (its place over the hand, not the wrist: riding or waiting a group is 15 cm above its hand's level, so a change between them is a slide to the side only; the Designer, 29 Nov)
	} else ({ below } = last ?? AREAS.NO_HAND);
	// The bearing where the inner edge is on the centre's edge (at a fixed flat distance the inner reach as seen is the same at
	// every bearing and height; three rounds bring it within a hundredth of a degree whatever the eyes' height).
	let yaw = edge;
	for (let k = 0; k < 3; k++) yaw += angleDiff(innerYaw(eyes, spotAt(eyes, yaw, below, AREAS.FLAT, res.at), inner, side), edge);
	spotAt(eyes, yaw, below, AREAS.FLAT, res.at);
	res.mode = 'wait'; res.below = below; res.inner = innerYaw(eyes, res.at, inner, side);
	return res;
}
