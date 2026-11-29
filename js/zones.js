// The areas (the next-build asks, section 5; the code audit's step 3): three
// horizontal areas round you, left, centre and right, so the tools, the
// hands and the main hand's keys never meet by accident.
//
//   left    belongs to the tools: in it they float full size over the left
//           hand; nothing hides them.
//   centre  belongs to the model (inside, to the view ahead).
//   right   belongs to the main hand's keys (← Back, Settings) and the Settings wing.
// (Written for the main hand on the right; with Main hand: Left everything
// mirrors: "left" is the fan hand's side, `side` below.)
//
// Ahead: at the scale model, the direction from the head to the plinth's
// centre (it moves only as you move round the plinth); inside, the body's
// direction: the head's yaw followed slowly (still within ±25°, beyond that
// turning towards the head with a 0.8 s time constant, never lagging more
// than 60°; a snap turn or teleport turns it at once with the rig).
// The centre: at the scale model, the span as seen of the model, the plinth
// and its keys, plus 5° each side, at least ±20° and at most ±40° about
// ahead; inside, ±20° (where the waiting tools go); on the tools' side 25%
// wider (WIDER, the user's decision after build 326). At the scale model a hand
// is in an area by the horizontal angle from the eyes to its wrist (or grip),
// with 5° of hysteresis: it enters the centre at its edge and leaves only 5°
// outside it (what matters there is not covering the model). Inside, by the
// body, in metres (build 215's C7): the body's centre line runs forward from
// the base of the neck (15 cm below and 8 cm behind the eyes); a hand more
// than 12 cm to its right is in the right area (the tools' side: 15 cm), and
// it leaves a side only once back within 8 cm (10 cm). By the hip, out
// to the side or at the shoulder: the same area. Height doesn't matter.
//
// The tools (TOOLS): home over the left hand while it is in the left area;
// else they wait at the left edge of the centre, 3° inside the left area, at
// the left hand's height and distance clamped to 10-35° below eye level and
// 0.40-0.60 m from the eyes; they glide between on a critically damped spring
// of 0.25 s, and glide too when their hand's place jumps (S12: never a snap). Never within 0.30 m of the eyes: pushed out along the line from
// the eyes, never hidden.
// Pure: angles in radians (positive turns left, as the rig's yaw), points in
// the world. Runs in Node tests.

import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;

/**
 * The centre 25% wider on the tools' side than build 326's (the user, 29 Nov:
 * "the central area about 25% wider, so the tools stay on the left"): its
 * least and most half-width at the scale model, its half-width inside, and
 * inside the body's side distances, on the fan hand's side only (`fanSide`:
 * +1 the left; the main hand's side keeps its width, so its keys stay over a
 * hand resting ready). The tools wait at its edge, so they wait further out,
 * and a hand circling near the edge crosses it less often (build 326's B3:
 * the tools switching between over the hand and the edge felt like a pull
 * towards the front).
 */
export const WIDER = 1.25;

export const ZONES = {
	MARGIN: deg(5), MIN: deg(20), MAX: deg(40), // the scale model's centre: its span plus 5°, within ±20-40° (x WIDER on the tools' side: 25-50°)
	KEYS_MAX: deg(47), // ... the levels stack widens it on its side, never past this (build 247's C7b, check 4: past it, the keys' sight yield keeps it in sight)
	HYST: deg(5), // a hand leaves the centre only this far outside its edge
	WALK_HALF: deg(20), // inside: the centre is ±20° about the body's direction (x WIDER on the tools' side: 25°)
	BODY_STILL: deg(25), BODY_TAU: 0.8, BODY_LAG: deg(90), BODY_WAIT: 2.0, // the body's direction follows the head's (D7: only after the head has stayed past BODY_STILL for BODY_WAIT s; never more than BODY_LAG behind)
	// Inside (build 215's C7): the body's centre line from the base of the neck (this far below and behind the eyes, m);
	// a hand more than SIDE from it is to that side, and leaves the side only within SIDE_OUT (4 cm of hysteresis).
	NECK_DOWN: 0.15, NECK_BACK: 0.08, SIDE: 0.12, SIDE_OUT: 0.08, // (x WIDER on the tools' side: 15 cm, leaving within 10 cm)
};

export const TOOLS = {
	EDGE_IN: deg(3), // waiting: this far inside the left area
	BELOW_MIN: deg(10), BELOW_MAX: deg(35), // waiting: between these below eye level
	NEAR: 0.4, FAR: 0.6, // waiting: this far from the eyes
	SPRING: 0.25, // the glide (s): critically damped
	EYES: 0.3, // never nearer the eyes than this (the clip distance): pushed out
	REACH: 0.25, REACH_CLEAR: 0.35, // the other hand's tip this close to a tool: within reach, until this far
	LOST_HOLD: 1, LOST_FADE: 0.2, // tracking lost: they stay 1 s, then fade
	JUMP: 0.05, // (m) at home, their anchor moving further than this in one frame (in the rig: a teleport moves the rig, not this) glides there, never snaps (build 326's B1, S12)
};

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
 * The scale model's centre: ahead (yaw from the head to the plinth's centre)
 * and its two edges (yaws), from the points that must stay clear (the model's
 * box corners, the plinth's corners), plus MARGIN each side, at least MIN and
 * at most MAX each side of ahead. On the tools' side (fanSide) the keys (the
 * doors and the levels stack: `keys`, their edges) count too, plus MARGIN, past
 * MAX if need be but never past KEYS_MAX: the waiting tools never park on a key
 * (the UX review's S1). On the main hand's side only Walk in → counts
 * (`mainKeys`, its edges; build 326's B9 addendum): not the levels stack or its
 * title, so the main side's edge stays where the model puts it and a main hand
 * reaching a level is in its own area, its keys riding over it. Rule 1, amended
 * (the Designer, 29 Nov): while the stack is shown (`stack`: its keys' and
 * title's corners), that edge also stops MARGIN short of the stack's nearest
 * edge as seen, never under MIN: a hand pressing a level never changes area
 * mid-press (a wide home's model reached the 40° cap, inside the stack).
 */
export function scaleCentre(head, plinthCentre, points, keys = [], fanSide = 1, mainKeys = [], stack = []) {
	const ahead = yawTo(head, plinthCentre);
	const span = (list) => {
		let left = 0, right = 0;
		for (const p of list) {
			const a = angleDiff(ahead, yawTo(head, p));
			left = Math.max(left, a); right = Math.min(right, a);
		}
		return { left, right: -right };
	};
	const clamp = (v, wide) => THREE.MathUtils.clamp(v + ZONES.MARGIN, ZONES.MIN, ZONES.MAX) * (wide ? WIDER : 1);
	const m = span(points), k = span(fanSide > 0 ? keys : mainKeys), j = span(fanSide > 0 ? mainKeys : keys); // (k: the left side's keys, j: the right's)
	const key = (v, list) => (list.length ? Math.min(v + ZONES.MARGIN, ZONES.KEYS_MAX) : 0);
	// (All the keys widen the tools' side: that is what keeps a waiting tool off a key. Since build 326's B9 the levels sit on
	// the main hand's side, and widening that side for them would only keep a main hand resting ready, or reaching a level, out
	// of its own area: there only Walk in → counts, which sits in the middle.)
	const left = Math.max(clamp(m.left, fanSide > 0), key(k.left, fanSide > 0 ? keys : mainKeys)), right = Math.max(clamp(m.right, fanSide < 0), key(j.right, fanSide > 0 ? mainKeys : keys));
	// (The main side's edge short of the stack: its nearest edge as seen, less MARGIN, never under MIN.)
	let near = Infinity;
	for (const p of stack) { const a = -fanSide * angleDiff(ahead, yawTo(head, p)); if (a > 0) near = Math.min(near, a); } // (a: towards the main side)
	const cap = near === Infinity ? Infinity : Math.max(ZONES.MIN, near - ZONES.MARGIN);
	return fanSide > 0 ? { ahead, left: ahead + left, right: ahead - Math.min(right, cap) } : { ahead, left: ahead + Math.min(left, cap), right: ahead - right };
}

/** Inside: the centre WALK_HALF each side of the body's direction, WIDER on the tools' side (fanSide: +1 the left). */
export const walkCentre = (body, fanSide = 1) => ({ ahead: body, left: body + ZONES.WALK_HALF * (fanSide > 0 ? WIDER : 1), right: body - ZONES.WALK_HALF * (fanSide < 0 ? WIDER : 1) });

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

/**
 * Inside: how far point p is to the left of the body's centre line (m;
 * negative: to its right), the body facing yaw, its neck NECK_DOWN below and
 * NECK_BACK behind the eyes at head. Only the horizontal offset counts.
 */
export function sideOf(head, yaw, p) {
	const fx = -Math.sin(yaw), fz = -Math.cos(yaw); // (forward; left is (fz, -fx))
	const nx = head.x - fx * ZONES.NECK_BACK, nz = head.z - fz * ZONES.NECK_BACK;
	return (p.x - nx) * fz - (p.z - nz) * fx;
}

/** Inside: the area of a hand `side` metres left of the body's centre line (sideOf); `was` its area last frame; the tools' side (fanSide: +1 the left) WIDER. */
export function bodyAreaOf(side, was = null, fanSide = 1) {
	const L = fanSide > 0 ? WIDER : 1, R = fanSide < 0 ? WIDER : 1;
	if (side > ZONES.SIDE * L || (was === 'left' && side > ZONES.SIDE_OUT * L)) return 'left';
	if (side < -ZONES.SIDE * R || (was === 'right' && side < -ZONES.SIDE_OUT * R)) return 'right';
	return 'centre';
}

/**
 * Where the waiting tools go: on the fan hand's side of the centre (side +1:
 * the left area; -1: the right, with Main hand: Left), EDGE_IN inside that
 * area, at the hand's height and distance clamped (BELOW_MIN-BELOW_MAX below
 * eye level, NEAR-FAR from the eyes). Returns a world point.
 */
export function edgeSpot(head, centre, side, hand, out = new THREE.Vector3()) {
	const yaw = (side > 0 ? centre.left : centre.right) + side * TOOLS.EDGE_IN;
	const d = Math.hypot(hand.x - head.x, hand.y - head.y, hand.z - head.z);
	const flat = Math.hypot(hand.x - head.x, hand.z - head.z);
	const below = THREE.MathUtils.clamp(Math.atan2(head.y - hand.y, flat), TOOLS.BELOW_MIN, TOOLS.BELOW_MAX);
	const dist = THREE.MathUtils.clamp(d, TOOLS.NEAR, TOOLS.FAR);
	return out.set(head.x - Math.sin(yaw) * Math.cos(below) * dist, head.y - Math.sin(below) * dist, head.z - Math.cos(yaw) * Math.cos(below) * dist);
}

/**
 * Build 326's B9 addendum (the Designer): the main hand's keys at the plinth,
 * waiting at the main side's edge or over their hand (the ruling before A2: at
 * rest they covered a level key and shrank), stay above the levels stack.
 * Whenever the keys overlap the stack horizontally as seen, their place
 * `target` (world, changed in place) is raised along the view, at
 * the same distance from the eyes, so their lowest point is DOORS_CLEAR above
 * the stack's highest point (its title included) as seen. `box`: the keys'
 * extent about target as seen, in metres: { left, right } to the viewer's left
 * and right, `below` down to their lowest point. `stack`: the stack's and its
 * title's corners (world); empty, nothing changes. (A home of three or more
 * levels has a stack reaching about 32° below the eyes, inside the 10-35° band
 * where the keys wait.) Never raised above that band's top (BELOW_MIN, 10° below
 * eye level). The caller's spring glides the rise. Pure.
 */
export const DOORS_CLEAR = deg(3);
const _s = new THREE.Vector3();
export function aboveStack(head, target, box, stack) {
	if (!stack.length) return target;
	const d = _s.subVectors(target, head).length();
	if (d < 1e-6) return target;
	const yaw = yawTo(head, target), flat = (p) => Math.hypot(p.x - head.x, p.z - head.z);
	const below = (p) => Math.atan2(head.y - p.y, flat(p));
	let lo = Infinity, hi = -Infinity, top = Infinity; // (the stack's yaws about the keys' (positive: to the left), its highest point as an angle below eye level)
	for (const p of stack) {
		const a = angleDiff(yaw, yawTo(head, p));
		lo = Math.min(lo, a); hi = Math.max(hi, a); top = Math.min(top, below(p));
	}
	// The gap sideways between the keys and the stack as seen (≤ 0: they overlap): the full lift when they overlap, none 3° or
	// more apart, a smoothstep between, so the lift never steps (the Designer's ruling before A2).
	const right = -Math.atan2(box.right, d), left = Math.atan2(box.left, d);
	const gap = hi < right ? right - hi : lo > left ? lo - left : 0, k = gap <= 0 ? 1 : 1 - THREE.MathUtils.smoothstep(gap, 0, DOORS_CLEAR);
	if (k <= 0) return target;
	// (the keys' middle, as an angle below eye level; never higher than the waiting band's top, BELOW_MIN: past it their own
	// make-room rule handles an overlap, the Tester's review)
	const want = Math.max(TOOLS.BELOW_MIN, top - DOORS_CLEAR - Math.atan2(box.below, d)), now = below(target);
	if (now <= want) return target;
	const b = now + (want - now) * k;
	return target.set(head.x - Math.sin(yaw) * Math.cos(b) * d, head.y - Math.sin(b) * d, head.z - Math.cos(yaw) * Math.cos(b) * d);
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
 * The right hand's keys never hide a live key (the next-build asks 5.8, the
 * Lead's decision; the orb's rule until build 215's C8): from the eyes, a
 * round thing (centre at, radius r) covers a key when it is nearer than the
 * key and the angle between their centres is under its angular radius + the
 * key's + IN (1°), or once covering, OUT (2° of hysteresis). Both at full
 * size, so making room never makes it "clear". A live key behind always wins.
 */
export const SIGHT = { IN: THREE.MathUtils.degToRad(1), OUT: THREE.MathUtils.degToRad(3), CLEAR_FOR: 0.4, TOOL_R: 0.06 }; // (TOOL_R: a tool in the fan as a round thing, its size at fan scale (m): for the main hand's keys' line of sight, and a resting tool's own, build 247's C7d)
/** Making room (the main hand's keys, and the resting tools: build 247's C7d): this small, this faint, eased in this long (s). */
export const YIELD = { scale: 0.5, opacity: 0.3, ease: 0.15 };

const _o = new THREE.Vector3(), _k = new THREE.Vector3();
/** True if a round thing (centre at, radius r) covers a key (centre key, half-diagonal keyR) seen from eye; was: it covered last frame. */
export function covers(eye, at, r, key, keyR, was = false) {
	const dO = _o.subVectors(at, eye).length(), dK = _k.subVectors(key, eye).length();
	if (dO >= dK || dO < 1e-6) return false;
	const sum = Math.asin(Math.min(1, r / dO)) + Math.asin(Math.min(1, keyR / dK)) + (was ? SIGHT.OUT : SIGHT.IN);
	return _o.angleTo(_k) < sum;
}

// ---------------------------------------------------------------------------
// One areas model for both places (presence.md §10, the user's "one rule for
// the scale model and inside", 29 Nov; step P9). Step 1: computed every frame
// beside the two models above and watched (js/interaction-check.js
// watchAreas), not yet used; step 2 switches over and deletes the old ones.
//
//   1. The centre is the view ahead: VIEW (50°) each side of ahead. Nothing
//      rests in it.
//   2. A group (the three tools with their tags; ← Back and Settings) rides
//      over its hand if that leaves the whole group outside the centre, else
//      it waits just outside the centre's edge on its own side, placed by its
//      inner edge as seen, at its place over the hand's height and distance
//      held to bands.
//   3. Places add obstacles, never rules: a thing that must stay clear moves
//      the centre's edge on its side to CLEAR beyond itself, CAP at most.
//   4. Ahead: the direction to what the place is about (the plinth's middle),
//      or, with nothing (inside), the body's direction.
// ---------------------------------------------------------------------------

export const AREAS = {
	VIEW: deg(50), // the centre's half-width, both sides, both places (the user's number)
	CLEAR: deg(3), // an obstacle moves the centre's edge to this far beyond itself
	CAP: deg(55), // ... to this at most
	HYST: deg(5), // a group starts riding only with its inner edge this far outside the edge (it stops at the edge)
	BELOW_MIN: deg(10), BELOW_MAX: deg(35), // waiting: between these below eye level (the hand's own, held to the band)
	WAIT: { tools: { near: 0.55, far: 0.6 }, keys: { near: 0.5, far: 0.6 } }, // waiting: this far from the eyes (the hand's own, held to the band)
	NO_HAND: { below: deg(25), dist: 0.55 }, // waiting with no hand to read and none known before
	NEAR_EYES: 0.05, // (m) a point this near the eyes, seen from above, has no steady bearing: it moves no edge
};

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

/** A point at yaw, `below` under eye level, `dist` from the eyes. */
export function spotAt(eyes, yaw, below, dist, out = new THREE.Vector3()) {
	return out.set(eyes.x - Math.sin(yaw) * Math.cos(below) * dist, eyes.y - Math.sin(below) * dist, eyes.z - Math.cos(yaw) * Math.cos(below) * dist);
}

/**
 * Where a group rests this frame (presence.md §10.4). One function for the tools and the keys, in both places. Pure.
 *   side     +1 the group's side is the left (the tools with the main hand on the right), -1 the right
 *   centre   centreOf's answer
 *   eyes     the eyes (world)
 *   hand     null (no hand to read), or { wrist, at, fresh }: its wrist (world), the group's place over it (world), and
 *            whether it may carry the group (fresh: tracked, proved)
 *   inner    the group's reach towards the centre from its middle, as drawn at full size (m)
 *   band     { near, far }: AREAS.WAIT.tools or .keys
 *   was      'ride' | 'wait' | null: its answer last frame (the hysteresis)
 *   last     { below, dist }: its last known place over the hand, as height and distance (for no hand), or null
 * Waiting, its height and distance are its place over the hand's (hand.at), held to BELOW_MIN-BELOW_MAX and the band.
 * Fills and returns res: { mode: 'ride' | 'wait', at (world), below, dist, inner (the inner edge's yaw) }.
 */
export function restPlace({ side, centre, eyes, hand = null, inner, band, was = null, last = null }, res = { at: new THREE.Vector3() }) {
	const edge = side > 0 ? centre.left : centre.right;
	const outside = (yaw) => side * angleDiff(edge, yaw); // (> 0: outside the centre, on the group's side)
	if (hand?.fresh && side * angleDiff(centre.ahead, yawTo(eyes, hand.wrist)) > 0) {
		const i = innerYaw(eyes, hand.at, inner, side);
		if (outside(i) >= (was === 'ride' ? 0 : AREAS.HYST)) {
			res.mode = 'ride'; res.at.copy(hand.at); res.inner = i;
			res.below = res.dist = null;
			return res;
		}
	}
	let below, dist;
	if (hand) {
		const w = hand.at, flat = Math.hypot(w.x - eyes.x, w.z - eyes.z); // (its place over the hand, not the wrist: riding or waiting, a group is 15 cm above its hand's level, so a change between them is a slide to the side only; the Designer, 29 Nov)
		below = THREE.MathUtils.clamp(Math.atan2(eyes.y - w.y, flat), AREAS.BELOW_MIN, AREAS.BELOW_MAX);
		dist = THREE.MathUtils.clamp(Math.hypot(w.x - eyes.x, w.y - eyes.y, w.z - eyes.z), band.near, band.far);
	} else ({ below, dist } = last ?? AREAS.NO_HAND);
	// The bearing where the inner edge is on the centre's edge (the inner reach as seen depends a little on the bearing:
	// three rounds bring it within a hundredth of a degree).
	let yaw = edge;
	for (let k = 0; k < 3; k++) yaw += angleDiff(innerYaw(eyes, spotAt(eyes, yaw, below, dist, res.at), inner, side), edge);
	spotAt(eyes, yaw, below, dist, res.at);
	res.mode = 'wait'; res.below = below; res.dist = dist; res.inner = innerYaw(eyes, res.at, inner, side);
	return res;
}
