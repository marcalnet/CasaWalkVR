// Strict presence (planning's presence design, step P1): one function decides, each frame, whether every element of the
// headset's interface is seen and whether it is live, and visible ⇔ interactive: live ⇒ seen, always. Pure: no three.js,
// no page, so it runs in Node tests. Each frame js/xr.js fills one snapshot of the frame (presenceSnapshot) and steps
// this table (stepPresence) into xr.present: for every element id { on, p, seen, live, why }.
//
// Step P1 watches only: nothing reads xr.present yet but the rulebook's watch (js/interaction-check.js, ?rules), which
// compares it with what today's code draws and lets take input, and counts the disagreements (I-drawn, I-sync, I-vis,
// I-honest). Later steps make every part read it, for drawing and for input, instead of deciding for itself.
//
// Words (docs/INTERACTION_RULES.md, the presence section once it is built in):
//   on    the element's rule says it is present this frame
//   p     how far it is drawn, 0..1, moving towards `on` at its fade rates
//   seen  p > 0, and its layer not covered (the place layer is covered while a move's veil is fully opaque)
//   live  on, not inert (under the open card, in flight, a move), past its live line, seen, and not under Meta's menu
//         (there everything is inert: what is fixed in the room stays drawn behind it). Going out it is inert from
//         the first frame its rule turns off, even while it still fades (the user's decision, 29 Nov)
//   why   the reason in words, for the dev overlay (static strings: nothing allocated per frame)
//
// The snapshot (s), filled once a frame by js/xr.js:
//   session   a session with a model         covered   Meta's menu over the app (xr.hidden)
//   moving    a move's fades (out or reveal), not the pause      reveal   the reveal part of a move
//   pause     the pause's dark (with or without a tip)            veilFull the veil fully opaque
//   pauseT    seconds into the pause          tip, ending  the pause has a tip; it is ending (fading out)
//   place     'model' (the scale model), 'inside', or null
//   card      the Settings card open          flight    the main-hand switch on its way      away  the keys fading out over the old main hand
//   toolsArriving, keysArriving   build 326's D11: hidden after a move until they arrive (js/tool-fan.js arriveStep)
//   fanGone, mainGone   that hand absent past its lost hold (the tools, the main hand's keys)
//   held      a tool in a hand    heldGone  its hand gone past the lost hold (faded)   heldUse  in use mode   heldBare  held by a bare hand
//   plateAway the scale plate fading out to change sides (the main-hand switch)
//   keysPop   the main hand's keys waiting to pop in, or popping in, with the tools after a move (D11a)
//   keysBack  the keys coming back over the new main hand after the switch (their 0.3 s fade)

import { ease } from './tween.js';

/**
 * The live line coming in (D11's numbers, one everywhere): live from the first frame its fade reaches LIVE_LINE, or, for
 * what pops in (D11a: the tools and the main hand's keys, 0 → 1 over POP on the spring), its scale reaches POP_LINE.
 */
export const LIVE_LINE = 0.5, POP_LINE = 0.8;
/** The pop's length (s): js/zones.js TOOLS_POP.POP (a test keeps them equal). */
const POP = 0.25;
/** Seconds the pause waits before Skip can show (js/pause.js PAUSE.SKIP_AFTER, build 326's D2; a test keeps them equal). */
const SKIP_AFTER = 2.0;

const lit = (s) => s.session && !s.moving && !s.pause;
const offPlace = (s) => !s.session ? 'no session' : null;

/**
 * Every element, in an order where an owner comes before what follows it. Fields:
 *   id       the element's id, carried by its drawn roots (userData.presence: XRExperience.hideFromPhotos('id', ...))
 *   layer    'place' (covered by the move's veil), 'pause' (only in the pause), 'yours' (hands, controllers, what they hold),
 *            'system' (the safety card, the hands note, the veil), 'dev' (the development overlays)
 *   kind     'live' (takes input), 'display' (never), 'surface' (the place itself: no drawn root), 'feedback' (follows its owner)
 *   rule     (s, st) → true when present, else a reason (a string)
 *   inert    (s) → false, or why it is seen but not live (under the card, in flight, a move)
 *   fadeIn, fadeOut   seconds (0: at once)
 *   pop      it pops in (scale on the spring, D11a): live once its scale reaches POP_LINE, not its fade LIVE_LINE
 *   owner    for feedback: the element it follows (live only while that one is)
 *   watch    false: no check in P1 (its own rule, or another check covers it: I1 for hands)
 */
export const PRESENCE = [
	// The place's own surfaces (no drawn root): owners of the feedback below.
	{ id: 'model', layer: 'place', kind: 'surface', rule: (s) => offPlace(s) ?? (s.place !== 'model' ? 'not at the model' : true), inert: (s) => !lit(s) ? 'a move' : s.card ? 'under the card' : s.flight ? 'in flight' : false },
	{ id: 'floor', layer: 'place', kind: 'surface', rule: (s) => offPlace(s) ?? (s.place !== 'inside' ? 'not inside' : true), inert: (s) => !lit(s) ? 'a move' : s.card ? 'under the card' : false },
	{ id: 'walls', layer: 'place', kind: 'surface', rule: (s) => offPlace(s) ?? (s.place !== 'inside' ? 'not inside' : true), inert: (s) => !lit(s) ? 'a move' : false }, // (the portal never owns a hand: not under the card)

	// Interactive.
	{ id: 'tools', layer: 'place', kind: 'live', fadeIn: POP, pop: true, fadeOut: 0.2,
		rule: (s) => offPlace(s) ?? (s.toolsArriving ? 'arriving' : s.fanGone ? 'their hand gone' : true),
		inert: (s) => !lit(s) ? 'a move' : s.card ? 'under the card' : s.flight ? 'in flight' : false },
	{ id: 'held', layer: 'yours', kind: 'live', fadeIn: 0.3, fadeOut: 0.15,
		rule: (s) => !s.held ? 'none held' : !lit(s) ? 'hidden in a move' : s.heldGone ? 'its hand gone' : true },
	{ id: 'keys', layer: 'place', kind: 'live', fadeIn: (s) => s.keysBack ? 0.3 : 0.2, fadeOut: 0.2, pop: (s) => s.keysPop, // (0.3 s over the new main hand after the switch) // (their fades, 0.2 s, live from half (P5: presence alone decides); after a move they pop in with the tools, live at 0.8 of their scale)
		rule: (s) => offPlace(s) ?? (s.keysArriving ? 'arriving' : s.held ? 'a tool held (D1)' : s.card ? 'the card open (P9)' : s.mainGone ? 'their hand gone' : s.away ? 'the switch' : true),
		inert: (s) => !lit(s) ? 'a move' : false },
	{ id: 'card', layer: 'place', kind: 'live', fadeIn: 0, fadeOut: 0, rule: (s) => s.card ? true : 'closed', inert: (s) => s.flight ? 'in flight' : false },
	{ id: 'close', layer: 'place', kind: 'live', fadeIn: 0, fadeOut: 0, rule: (s) => s.card ? true : 'closed', inert: (s) => s.flight ? 'in flight' : false },
	{ id: 'doors', layer: 'place', kind: 'live', fadeIn: 0.15, fadeOut: 0.15, // (the door and level keys, the Levels title: DOORS_FADE, js/dollhouse-doors.js)
		rule: (s) => offPlace(s) ?? (s.place !== 'model' ? 'not at the model' : s.card ? 'under the card' : s.flight ? 'the switch' : true),
		inert: (s) => !lit(s) ? 'a move' : false }, // (the place's: live as soon as the move ends, never waiting for the tools)
	{ id: 'skip', layer: 'pause', kind: 'live', fadeIn: 0.3, fadeOut: 0.3,
		rule: (s) => !s.pause ? 'no pause' : !s.tip ? 'no tip' : s.ending ? 'the tip ends' : s.pauseT < SKIP_AFTER ? 'not yet' : true },

	// Shown, never interactive.
	{ id: 'pause', layer: 'pause', kind: 'display', fadeIn: 0.3, fadeOut: 0.3, rule: (s) => s.pause ? true : 'no pause' }, // (the tip, the place's name, the demo hand)
	{ id: 'pause-floor', layer: 'pause', kind: 'display', fadeIn: 0.3, fadeOut: 0.3, rule: (s) => s.pause ? true : 'no pause' }, // (the floor rings)
	{ id: 'practice', layer: 'pause', kind: 'display', fadeIn: 0, fadeOut: 0.3, rule: (s) => s.pause ? true : 'no pause' }, // (the practice arc)
	{ id: 'arrival', layer: 'place', kind: 'display', fadeIn: 0, fadeOut: 0.3, rule: (s) => offPlace(s) ?? (s.place === 'inside' && !s.pause ? true : 'not inside, or the pause') }, // (the room's name on arrival: the place's, seen through the reveal, js/arrival-title.js)
	{ id: 'plate', layer: 'place', kind: 'display', fadeIn: 0.15, fadeOut: 0.15, rule: (s) => offPlace(s) ?? (s.place !== 'model' ? 'not at the model' : s.plateAway ? 'changing sides' : true) }, // (at the main-hand switch it fades out, moves unseen, fades in: §8)
	{ id: 'measure-labels', layer: 'place', kind: 'display', fadeIn: 0, fadeOut: 0, rule: (s) => offPlace(s) ?? (s.place === 'inside' ? true : 'not inside (D2: lines only at the model)') }, // (the measured lines' labels)
	{ id: 'hint', layer: 'place', kind: 'display', fadeIn: 0.3, fadeOut: 0.3,
		rule: (s) => !s.held || !s.heldUse || !s.heldBare ? 'no bare hand using a tool' : !lit(s) ? 'a move' : s.toolsArriving ? 'the tools arriving' : true },

	// Transient feedback: drawn only while its owner is live.
	{ id: 'room-aim', layer: 'place', kind: 'feedback', owner: 'model' }, // (the "stand here" marker, its room name, a bare hand's aim ray)
	{ id: 'model-hold', layer: 'place', kind: 'feedback', owner: 'model' }, // (the line down, the home ring, the box)
	{ id: 'teleport', layer: 'place', kind: 'feedback', owner: 'floor' }, // (the arc, its ring, the hotspot discs and their name)
	{ id: 'meter-beam', layer: 'yours', kind: 'feedback', owner: 'held' }, // (the meter's beam, dot and dashes)
	{ id: 'framing', layer: 'yours', kind: 'feedback', owner: 'held' }, // (the camera's red frame)
	{ id: 'marker-dot', layer: 'yours', kind: 'feedback', owner: 'held' }, // (the marker's aim dot)

	// Not checked in P1: their own rules (the system and dev layers), or covered by other checks (I1 for hands, I17).
	{ id: 'hand', layer: 'yours', kind: 'display', watch: false },
	{ id: 'controller', layer: 'yours', kind: 'display', watch: false }, // (its laser, grip and wrist, and what they carry)
	{ id: 'tool', layer: 'yours', kind: 'display', watch: false }, // (a tool's own object: in the fan or a hand, 'tools' or 'held')
	{ id: 'print', layer: 'yours', kind: 'display', watch: false }, // (the camera's print)
	{ id: 'key-ring', layer: 'place', kind: 'display', watch: false }, // (a key's hover and hold ring, with its key)
	{ id: 'safety', layer: 'system', kind: 'display', watch: false },
	{ id: 'hands-note', layer: 'system', kind: 'display', watch: false },
	{ id: 'veil', layer: 'system', kind: 'display', watch: false },
	{ id: 'dev', layer: 'dev', kind: 'display', watch: false }, // (the log card, frame stats, the hand readout, the rules labels, the report's note)
];

/** The table by id. */
export const PRESENCE_BY_ID = Object.fromEntries(PRESENCE.map((e) => [e.id, e]));

/** A fresh presence state: every element absent (each Enter VR starts fresh: the shared headset). */
export function newPresence() {
	const st = {};
	for (const e of PRESENCE) st[e.id] = { on: false, p: 0, seen: false, live: false, why: 'not yet' };
	return st;
}

/** A fresh snapshot: no session (js/xr.js fills the same object each frame). */
export function newSnapshot() {
	return { session: false, covered: false, moving: false, reveal: false, pause: false, veilFull: false, pauseT: 0, tip: false, ending: false,
		place: null, card: false, flight: false, away: false, toolsArriving: false, keysArriving: false, fanGone: true, mainGone: true,
		held: false, heldGone: false, heldUse: false, heldBare: false, plateAway: false, keysPop: false, keysBack: false };
}

/**
 * One frame: steps every element of state st (newPresence) from snapshot s over dt seconds, in place (nothing allocated).
 * Returns st.
 */
export function stepPresence(st, s, dt) {
	for (const e of PRESENCE) {
		const r = st[e.id];
		if (e.watch === false && e.kind === 'display') { r.on = r.seen = true; r.p = 1; r.live = false; r.why = 'its own rule'; continue; }
		const pops = typeof e.pop === 'function' ? !!e.pop(s) : !!e.pop; // (pop: always, or a function of the snapshot: the keys pop only after a move)
		const owner = e.owner ? st[e.owner] : null;
		const rule = owner ? (owner.live ? true : 'its owner not live') : e.rule(s, st);
		const on = rule === true;
		const inert = on && e.inert ? e.inert(s) : false;
		if (e.kind === 'surface' || owner) r.p = on ? 1 : 0;
		else {
			const fade = on ? (pops ? POP : typeof e.fadeIn === 'function' ? e.fadeIn(s) : e.fadeIn) : e.fadeOut;
			r.p = fade > 0 ? Math.min(1, Math.max(0, r.p + (on ? dt : -dt) / fade)) : on ? 1 : 0;
		}
		r.on = on;
		r.seen = r.p > 0 && !(e.layer === 'place' && s.veilFull) && !(s.covered && (e.layer === 'yours' || e.id === 'tools' || e.id === 'keys'));
		r.live = (e.kind === 'live' || e.kind === 'surface') && on && !inert && r.seen && !s.covered && (pops ? ease.spring(r.p) >= POP_LINE : r.p >= LIVE_LINE);
		r.why = !on ? rule : inert ? inert : r.live || e.kind === 'display' || e.kind === 'feedback' ? 'present' : 'appearing';
	}
	return st;
}
