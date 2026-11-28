// The interaction rulebook (docs/INTERACTION_RULES.md): the rules for what each
// hand (or controller) may do, as data and pure functions. Step 2 of its plan
// (§17): it watches only; step 3 adds the invariants. Each frame it is told
// what each hand is doing in today's app (js/interaction-check.js reads it)
// and says where that breaks a rule; it decides nothing yet. Later steps move
// the decisions in.
//
//   STATES      the one state each hand is in (§3)
//   NEXT        the only states each state may go to (§12.1)
//   moveAllowed whether a change seen between two frames is allowed: directly,
//               or by letting go to Free and starting anew within the frame
//   stepHand    one frame of one hand: its new state, every change the table
//               refuses, and what the invariants read (two at once, who
//               selects, what began)
//   INVARIANTS  what must always be true (§14), each a pure function of one
//               frame's snapshot; breaches() lists the broken ones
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
 * { state, broke, atOnce, selectBreak, began }: the state the rules put it
 * in; each change the table refuses (broke: an empty list, it agrees); and
 * for the invariants (§14: I4, I13, I9), two things at once, a selection by
 * the wrong hand, and the state that began this frame during a phase that
 * forbids it (each null when none).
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
	const atOnce = new Set(excl.map((d) => (d === 'using' ? 'holding' : d))).size > 1 ? `${excl.join(' and ')} at once` : null;
	const selectBreak = doing.includes('selecting') && (seen.holdsTool || !seen.main) ? (seen.holdsTool ? 'selecting while holding a tool' : 'selecting by the tool hand') : null;
	// The change since last frame (§12.1). Arriving goes free once proved, so a fresh hand seen last as arriving starts from free.
	const from = (was === 'arriving' || was === 'absent') && seen.fresh ? (state === 'holding' && seen.holdsTool ? 'arriving' : 'free') : was; // (absent → arriving → proved, all within one frame: freshness is checked above)
	if (!moveAllowed(from, state)) broke.push(`${was} → ${state}`);
	// The phase: a state it forbids may go on (it began before), but not begin (§12.2).
	const allow = PHASES[phase];
	const began = allow && ACTIVE.has(state) && state !== was && !allow.has(state) ? state : null;
	return { state, broke, atOnce, selectBreak, began };
}

/** §2.2: the band of a direction `deg` degrees above (+) or below (-) eye level. */
export function bandOf(deg) { return deg > 10 ? 'above' : deg < -60 ? 'below' : 'interface'; }

/** §2.3: the shell at `d` metres from the eyes. */
export function shellOf(d) { return d < 0.30 ? 'face' : d < 0.70 ? 'touch' : d < 3 ? 'laser' : 'beyond'; }

// ---------------------------------------------------------------------------
// Invariants (§14, step 3): what must always be true, each a pure function of
// one frame's snapshot (built by js/interaction-check.js), returning why it
// is broken, or null. Checked every frame in development only.
//   snap = {
//     phase,                    one of PHASES
//     veiled,                   the view fully covered (the veil at full
//                               strength: nothing behind it can be seen)
//     hands: [{ side, state, drawnFor (s the hand model, laser or aim ray has
//              been drawn while the hand is absent or arriving), atOnce,
//              selectBreak, began (stepHand's), unblocked (a controller's
//              buttons held down since before it was absent that the app
//              reads as pressed) }],
//     tools: [{ name, slot (the fan says it rests), hand (the tools say a
//              hand holds it) }],
//     placed: [{ what, d (m from the eyes), deg (above eye level), held,
//              fixed (placed in the world, not carried by a hand), group
//              (the key group it belongs to: 'doors', or null) }],
//     pressed: [the key groups under a press this frame (I11's exception)],
//     fan: { shown, area, mainSide },
//     card: { moved (m since last frame), free (no switch or recentre) },
//     covered: { drawn: [what of ours is drawn while covered] } | null,
//     keyCover: { what (the tool and the key), for (s) }: a resting tool at
//              full size covering a live door or level key (or the Levels
//              title with them) as seen | null,
//     doubled: { side, for (s) }: a hand model and a controller both drawn
//              for the same side (S11) | null,
//   }
// I6, I7 and I8 are about one press or one jump: the emulator's scripted
// regressions check them (§16.2), not a frame's picture. I10 comes with the
// watchdogs (step 9). I15 holds by construction (photos render without the
// interface layer, js/photo.js); its test is the photo checks.
// ---------------------------------------------------------------------------

export const INV = { DRAWN_GRACE: 0.3, FACE: 0.30, FACE_SLACK: 0.002, ABOVE: 10, BELOW: -60, BAND_SLACK: 1, CARD_STILL: 0.002, COVER: 0.4 }; // (s a lost hand may fade out; the face shell, m; the bands and their measuring slack, °; how far the card may drift, m; how long a full-size resting tool may cover a live door or level key, s)

export const INVARIANTS = {
	/** I1: a drawn hand is a fresh hand (no hand model, laser or aim ray from a hand that is absent or arriving, past a short fade). */
	I1: (s) => { const h = s.hands.find((h) => h.drawnFor > INV.DRAWN_GRACE); return h ? `${h.side} drawn ${h.drawnFor.toFixed(1)} s while ${h.state}` : null; },
	/** I2: nothing within 0.30 m of the eyes but a held tool. */
	I2: (s) => { const p = s.placed.find((p) => !p.held && p.d < INV.FACE - INV.FACE_SLACK); return p ? `${p.what} ${(p.d * 100).toFixed(0)} cm from the eyes` : null; },
	/** I3: each tool in exactly one place (the fan and the tools agree on where it is). */
	I3: (s) => { const t = s.tools.find((t) => t.slot === t.hand); return t ? `${t.name} ${t.slot ? 'in its slot and in a hand' : 'nowhere'}` : null; },
	/** I4: each hand holds at most one thing, in exactly one state (the watch's "at once"). */
	I4: (s) => { const h = s.hands.find((h) => h.atOnce); return h ? `${h.side} ${h.atOnce}` : null; },
	/** I5: the resting tools never rest in the main hand's area. */
	I5: (s) => (s.fan?.shown && s.fan.area && s.fan.area === s.fan.mainSide ? `the tools rest in the ${s.fan.area} area` : null),
	/** I9: nothing begins that the phase forbids (§12.2: in a move or under Meta's menu, nothing; with the card open, only the card; in the pause, only its practice). */
	I9: (s) => { const h = s.hands.find((h) => h.began); return h ? `${h.side} ${h.began} began during ${s.phase}` : null; },
	/**
	 * I11: nothing placed above +10°, below −60° or inside 0.30 m (things that follow a hand go where the hand puts them).
	 * Not during a move between places: Walk in's zoom carries the whole plinth, its doors with it, and nothing takes a press then (§2.6).
	 * Not while the veil covers the view fully (the pause's dark): nothing behind it can be seen or pressed; from the first frame it
	 * lets anything through, I11 holds (the doors catch up under it: js/dollhouse-doors.js catchUpDoors).
	 * Not for a key group under a press, only while the press lasts (a key never moves under a finger: the person's own
	 * pose, build 247's C7d); the frame after, it holds again.
	 */
	I11: (s) => { if (s.phase === 'moving' || s.veiled) return null; const p = s.placed.find((p) => p.fixed && !(p.group && s.pressed?.includes(p.group)) && (p.deg > INV.ABOVE + INV.BAND_SLACK || p.deg < INV.BELOW - INV.BAND_SLACK)); return p ? `${p.what} at ${p.deg.toFixed(0)}°` : null; },
	/** I12: the Settings card at the scale model stays at its place (60°, beside the plinth), except during a switch or a recentre. */
	I12: (s) => (s.card && s.card.free && s.card.moved > INV.CARD_STILL ? `the card moved ${(s.card.moved * 100).toFixed(1)} cm` : null),
	/** I13: only the free, fresh main hand selects. */
	I13: (s) => { const h = s.hands.find((h) => h.selectBreak); return h ? `${h.side} ${h.selectBreak}` : null; },
	/** I14: a button held down through a hand's absence (lost, put down, under the menu) waits to be let go: the app never reads it as pressed. */
	I14: (s) => { const h = s.hands.find((h) => h.unblocked?.length); return h ? `${h.side} ${h.unblocked.join(', ')} held from before, read as pressed` : null; },
	/** I18: no live door or level key, or the Levels title while its keys are live, stays covered by a resting tool at full size (build 247's C7d: the tool makes room within a moment). */
	I18: (s) => (s.keyCover && s.keyCover.for > INV.COVER ? `${s.keyCover.what} at full size for ${s.keyCover.for.toFixed(1)} s` : null),
	/** I17: under Meta's menu nothing of ours that follows a hand is drawn. */
	I17: (s) => (s.covered?.drawn.length ? `drawn while covered: ${s.covered.drawn.join(', ')}` : null),
	/** I19: one hand, one input shown: never a hand model and a controller drawn for the same side (S11), past the moment a hand takes to fade out as its controller arrives. */
	I19: (s) => (s.doubled && s.doubled.for > INV.DRAWN_GRACE ? `a hand and a controller drawn for the ${s.doubled.side} side for ${s.doubled.for.toFixed(1)} s` : null),
};

/** Every invariant the snapshot breaks: [{ id, why }]. */
export function breaches(snap) {
	const out = [];
	for (const [id, f] of Object.entries(INVARIANTS)) { const why = f(snap); if (why) out.push({ id, why }); }
	return out;
}
