// The interaction rulebook (docs/INTERACTION_RULES.md): the rules for what each
// hand (or controller) may do, as data and pure functions. Step 2 of its plan
// (§17): it watches only. Each frame it is told what each hand is doing in
// today's app (js/interaction-check.js reads it) and says where that breaks a
// rule; it decides nothing yet. Later steps move the decisions in.
//
//   STATES      the one state each hand is in (§3)
//   NEXT        the only states each state may go to (§12.1)
//   moveAllowed whether a change seen between two frames is allowed: directly,
//               or by letting go to Free and starting anew within the frame
//   stepHand    one frame of one hand: its new state, and every rule it broke
//   bandOf, shellOf  where a point is from the eyes: its band (above, the
//               interface band, below; §2.2) and its shell (face, touch,
//               laser, beyond; §2.3)
//   PHASES      the times when the rules change (§2.6, §12.2)
//
// Pure: no scene, no page. Node-testable (tests/interaction.test.js).

/** The states of a hand (§3). */
export const STATES = ['absent', 'arriving', 'free', 'selecting', 'holding', 'using', 'touching', 'pointing', 'aiming', 'grabbing', 'blocked'];

/**
 * §12.1: the only states each state may go to (every state may also go to
 * absent: tracking lost, the controller lost or put down). Arriving → holding:
 * a hand that held a tool when it was lost comes back holding it, never
 * through free (§12.1, "Holding through a loss").
 */
export const NEXT = {
	absent: ['arriving'],
	arriving: ['free', 'holding'],
	free: ['selecting', 'touching', 'pointing', 'aiming', 'grabbing', 'blocked'],
	selecting: ['holding', 'free', 'touching'],
	holding: ['holding', 'using', 'free'],
	using: ['holding'],
	touching: ['free', 'blocked'],
	pointing: ['free'],
	aiming: ['free'],
	grabbing: ['free'],
	blocked: ['free'],
};

/** States in which a hand acts on something (everything but absent, arriving, free and blocked). */
export const ACTIVE = new Set(['selecting', 'holding', 'using', 'touching', 'pointing', 'aiming', 'grabbing']);

/**
 * Whether a hand seen in state `from` last frame may be in `to` now: the
 * same state; absent (always); a change NEXT allows; or, within one frame, let
 * go to free and start anew (from a state NEXT lets go to free, to one free
 * may go to: §3, "to do something else, the hand first comes back to Free",
 * which it is within a frame of letting go).
 */
export function moveAllowed(from, to) {
	if (from === to || to === 'absent') return true;
	const next = NEXT[from] ?? [];
	if (next.includes(to)) return true;
	return from !== 'absent' && next.includes('free') && NEXT.free.includes(to);
}

/**
 * The phases (§2.6) and what each allows (§12.2): normal (everything), pause
 * (only the pause's own: aiming its practice jump), moving (nothing), covered
 * (Meta's menu: nothing), card (the Settings card open: only pointing at or
 * touching it), switch (the main-hand switch: as normal).
 */
export const PHASES = {
	normal: null, // (null: every state)
	pause: new Set(['aiming', 'pointing']),
	moving: new Set(),
	covered: new Set(),
	card: new Set(['pointing', 'touching']),
	switch: null,
};

/**
 * One frame of one hand (watching only). was: its state last frame (or
 * 'absent'); seen: what today's app shows it doing this frame ({ fresh: the
 * source is real now (§12.1's proof), present: the source reports a pose,
 * doing: [states it is in, most binding first], holdsTool: it owns a held
 * tool, main: it is the main hand }); phase: one of PHASES. Returns
 * { state, broke: [reasons] }: the state the rules put it in, and each rule
 * the app's picture broke (an empty list: it agrees).
 */
export function stepHand(was, seen, phase = 'normal') {
	const broke = [];
	const doing = seen.doing ?? [];
	let state;
	if (!seen.present) state = 'absent';
	else if (!seen.fresh) state = was === 'absent' || was === 'arriving' ? 'arriving' : 'absent'; // (a hand frozen while in use: absent; §16.5's S1)
	else state = doing[0] ?? 'free';
	// A hand not proved fresh acts on nothing (§12.1, Arriving; S1). It may still hold its tool: tracking loss never drops one (§12.1, holding through a loss).
	const acting = doing.find((d) => ACTIVE.has(d) && d !== 'holding');
	if (!seen.fresh && acting) broke.push(`${acting} while ${state}`);
	// One thing per hand (§3): holding, grabbing and aiming exclude each other; selecting is the free hand's.
	const excl = doing.filter((d) => d === 'holding' || d === 'using' || d === 'grabbing' || d === 'aiming');
	if (new Set(excl.map((d) => (d === 'using' ? 'holding' : d))).size > 1) broke.push(`${excl.join(' and ')} at once`);
	if (doing.includes('selecting') && (seen.holdsTool || !seen.main)) broke.push(seen.holdsTool ? 'selecting while holding a tool' : 'selecting by the tool hand');
	// The change since last frame (§12.1). Arriving goes free once proved, so a fresh hand seen last as arriving starts from free.
	const from = (was === 'arriving' || was === 'absent') && seen.fresh ? (state === 'holding' && seen.holdsTool ? 'arriving' : 'free') : was; // (absent → arriving → proved, all within one frame: freshness is checked above)
	if (!moveAllowed(from, state)) broke.push(`${was} → ${state}`);
	// The phase: a state it forbids may go on (it began before), but not begin (§12.2).
	const allow = PHASES[phase];
	if (allow && ACTIVE.has(state) && state !== was && !allow.has(state)) broke.push(`${state} began during ${phase}`);
	return { state, broke };
}

/** §2.2: the band of a direction `deg` degrees above (+) or below (-) eye level. */
export function bandOf(deg) { return deg > 10 ? 'above' : deg < -60 ? 'below' : 'interface'; }

/** §2.3: the shell at `d` metres from the eyes. */
export function shellOf(d) { return d < 0.30 ? 'face' : d < 0.70 ? 'touch' : d < 3 ? 'laser' : 'beyond'; }
