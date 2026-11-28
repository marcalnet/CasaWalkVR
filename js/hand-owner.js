// Who owns a hand (the code audit's step 3: one hand arbiter; the interaction
// harmony's ladder). A pinch, a pull or a press belongs to the first thing in
// LADDER that claims the hand at that point; only a hand nothing claims may
// aim a teleport or step inside. Its rules are data (LADDER, OWNER); what can
// claim a hand is read once a frame into a snapshot (XRExperience.claims), so
// every place asks the same question of the same picture instead of measuring
// each other.
//
//   tool        a hand holding a tool never aims; nor does a point within
//               reach of the held tool (the other hand working with it)
//   board       a wing is open: its hands are its
//   hand keys   the point at the main hand's keys, ← Back and Settings (the
//               other hand's: they float over their own hand; build 215's C8,
//               where the orb and its arc were)
//   key         a fingertip on a key (its touch ring shows), or the point at
//               a live door or level key
//   fan         a grip or a closed hand within reach of a tool in the fan
//               (ladder rule 5, the Designer, 28 Nov: "the fan beats grips and
//               closed hands within 15 cm of a tool; a pinch there is an aim,
//               held 0.25 s (the fist guard)"). It never claims a pinch or a
//               pull here: grips reach the fan through the gate
//               (js/interaction.js claim(c, 'grip', 'fan')), a closing hand's
//               too (its grip, §12.3); fistGuard() below holds a pinch
//               beside a tool
//   model       at the scale model, the point at the model
// Pure: runs in Node tests.

import { CLAIM } from './xr-targets.js';

export const OWNER = {
	NEAR: CLAIM.near, // a point this close to something is that thing's (m)
	HELD_SPREAD: 0.05, // ... plus this round a held tool (it reaches past the hand that holds it)
};

/** The ladder, in order: the first that claims a hand owns it. */
export const LADDER = ['tool', 'board', 'hand keys', 'key', 'fan', 'model'];

/**
 * Why hand c's pinch (or pull) at point p may not aim, or null: the first
 * owner in LADDER that claims it. s: the frame's snapshot
 * ({ held: { c, at } | null, board, keys: { near(p, m), wearer } | null,
 * doors: { near(p, m) } | null, tools: [points] (for fistGuard's caller: never claimed here), model: Box3 | null });
 * touching: c's fingertip is on a key (its touch ring shows).
 */
export function aimOwner(c, p, s, touching = false) {
	const NEAR = OWNER.NEAR;
	if (s.held?.c === c) return 'tool';
	if (s.board) return 'board';
	if (!p) return null;
	if (s.held?.at && s.held.at.distanceTo(p) < NEAR + OWNER.HELD_SPREAD) return 'tool';
	if (touching) return 'key';
	if (s.keys && s.keys.wearer !== c && s.keys.near(p, NEAR)) return 'hand keys';
	if (s.doors?.near(p, NEAR)) return 'key';
	if (s.model && s.model.distanceToPoint(p) < NEAR) return 'model';
	return null;
}

/**
 * The fist guard (ladder rule 5, the Designer, 28 Nov): a bare hand closing on
 * a tool passes through a pinch, so a pinch within OWNER.NEAR of a waiting
 * tool starts an aim only after GUARD.HOLD more (0.25 s held in all: the
 * pinch's own 0.1 s plus the closed hand's 0.15 s), and is dropped, with no
 * arc, if the hand starts closing meanwhile. Elsewhere a pinch aims at once.
 *
 * rec: this hand's record ({ wait: null | seconds waited }); events: this
 * frame's gesture events (an array, edited in place: a guarded 'pinch' leaves,
 * and comes back once due); near: the pinch is within NEAR of a waiting tool;
 * closing: three fingertips under GESTURE.FIST_ON. Returns what happened this
 * frame: 'held', 'released' (the pinch let through, late), 'closed' (dropped:
 * the hand closed), 'opened' (dropped: let go, turned to the eyes or lost
 * first), or null (no pinch waiting). Pure.
 */
export const GUARD = { HOLD: 0.15 };
export function fistGuard(rec, events, near, closing, dt) {
	if (rec.wait === null) {
		const at = events.findIndex((e) => e.type === 'pinch');
		if (at < 0 || !near) return null;
		events.splice(at, 1);
		rec.wait = 0;
		if (!events.some((e) => e.type === 'fist') && !closing) return 'held';
	}
	if (events.some((e) => e.type === 'pinchEnd' || e.type === 'open' || e.type === 'lost')) { rec.wait = null; return 'opened'; }
	if (closing || events.some((e) => e.type === 'fist')) { rec.wait = null; return 'closed'; }
	rec.wait += dt;
	if (rec.wait < GUARD.HOLD - 1e-9) return 'held';
	rec.wait = null;
	events.push({ type: 'pinch' });
	return 'released';
}

/**
 * One bare hand's events this frame through ladder rule 5's guards (the
 * Designer, 28 Nov), before anything reads them. Pure.
 * - The fist guard (fistGuard above), whose wait ends, as 'opened', while
 *   the hand's gestures are blocked (Meta's menu, a loss: S6, S8) or a move
 *   between places runs: a pinch from before never aims after it.
 * - Edge 6: a hand that really aims (`aiming`: a teleport arc, a room aim or
 *   the pause's practice aim is its own, as of last frame; a pinch the model,
 *   a key or the waist line took started none) and then closes into a fist
 *   (the 'fist' event, held FIST_HOLD: a frame's curl of the fingers never
 *   drops an ordinary teleport; only the fist guard's short wait reads the
 *   fingertips) drops its aim with no jump (an 'open' is added, which every aim treats as
 *   cancel), and the hand takes or grabs nothing until seen open (its 'fist'
 *   events are withheld until a 'fistEnd'). Everywhere: one gesture is never
 *   both an aim and a take or grab.
 * rec: { wait, noTake } for this hand; events: edited in place; near,
 * closing: as fistGuard's; aiming: as above; blocked, moving: nothing carries
 * over (a wait ends).
 * Returns { guard: fistGuard's outcome, or 'opened' when a block or a move
 * ended a wait, or null; dropped: an aim dropped this frame }.
 */
export function handGuard(rec, events, { near, closing, aiming = false, blocked = false, moving = false }, dt) {
	const has = (t) => events.some((e) => e.type === t);
	// Withheld until the hand is seen open: its fists are dropped; a fistEnd or a loss ends it. Also during a move (the
	// Tester's review of 95c971a: a fistEnd in a move went unseen, and the first fist after it was withheld once).
	const withhold = () => {
		if (!rec.noTake) return;
		for (let i = events.length - 1; i >= 0; i--) if (events[i].type === 'fist') events.splice(i, 1);
		if (has('fistEnd') || has('lost')) rec.noTake = false;
	};
	if (blocked || moving) {
		const guard = rec.wait !== null ? 'opened' : null;
		rec.wait = null;
		if (blocked) rec.noTake = false; // (a block lasts until the hand is seen open)
		else withhold();
		return { guard, dropped: false };
	}
	const guard = fistGuard(rec, events, near, closing, dt);
	let dropped = false;
	if (aiming && has('fist')) { // (a pinch that started no aim never withholds the fist that follows: the model grab, a key, the waist)
		rec.noTake = true; dropped = true;
		if (!has('open')) events.push({ type: 'open' }); // (an open in the same frame drops the aim already; its fist is withheld all the same: the Tester's review)
	}
	withhold();
	return { guard, dropped };
}
