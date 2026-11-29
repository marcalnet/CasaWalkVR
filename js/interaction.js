// The interaction rulebook (docs/INTERACTION_RULES.md): the rules for what each
// hand (or controller) may do, as data and pure functions. Step 2 of its plan
// (§17): it watches only; step 3 adds the invariants. Each frame it is told
// what each hand is doing in today's app (js/interaction-check.js reads it)
// and says where that breaks a rule. Step 6 moved the first decisions in:
// freshness (which sources are real now). Later steps move the rest.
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
//   freshness   whether each source is real now (§10's step 1, §15; moved
//               here from js/xr-input.js unchanged, §17 step 6): a frozen bare
//               hand (staleStep), a controller out of sight (lostStep), a
//               controller put down (restStep). js/xr-input.js measures (the
//               wrist, the estimated pose, the grip's drift) and asks these
//   the gate    who owns each controller button this frame (§1's one gate,
//               §4's ladder; §17 step 7, one part at a time): ownerOf, isFree,
//               claim, holdsTool. The parts ask here, never the source itself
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
	let from = (was === 'arriving' || was === 'absent') && seen.fresh ? (state === 'holding' && seen.holdsTool ? 'arriving' : 'free') : was; // (absent → arriving → proved, all within one frame: freshness is checked above)
	// A tool selected and taken by a grip in one frame (the tip arrives and the grip closes together): free (or pointing: the
	// laser stands aside for a selecting tip) → selecting → holding, all within one frame. Only the selected tool (C5.3).
	if (state === 'holding' && seen.tookSelected && (from === 'free' || from === 'pointing')) from = 'selecting';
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
// Freshness (§10's step 1, §15, §16.5's S1, S3, S5): whether each source is
// real now. Moved here from js/xr-input.js unchanged (§17 step 6); that file
// measures (a bare hand's wrist, a controller's estimated pose, its grip's
// drift and buttons) and these say what the measurements mean. Times are the
// wall clock's seconds (real time: a frozen hand is frozen whatever the frames).
// Vectors are three.js's, used through their own methods only (no import).
// ---------------------------------------------------------------------------

/** A frozen bare hand: its wrist within MOVE (m) of where it was, in the room or relative to the head, for AFTER (s). */
export const STALE = { MOVE: 1e-5, AFTER: 0.3 };
/** A controller whose position the headset only estimates (out of its cameras' sight) this long (s) is lost. */
export const LOST = { AFTER: 0.25 };
/** A controller this still (MOVE m, TURN rad: 1.5°) this long (AFTER s) while a bare hand is tracked has been put down. */
export const REST = { MOVE: 0.002, TURN: 1.5 * Math.PI / 180, AFTER: 1.5 };

/** A frozen-hand record that has seen nothing yet (staleStep). */
export function freshStale() {
	return { room: null, head: null, since: 0, live: false };
}

/**
 * One frame of a bare hand's frozen check (build 215's A1 and A2: the Quest
 * can go on reporting a hand it does not see, its joints frozen; real tracking
 * never holds a joint still to the hundredth of a millimetre). s: the hand's
 * record (freshStale()); room: the wrist in rig space; head: the wrist
 * relative to the head (or null); now: seconds. Returns whether the hand is
 * live: it has moved since it was first reported, and not held perfectly
 * still, in the room or with the head, for STALE.AFTER since.
 */
export function staleStep(s, room, head, now) {
	const still = (a, b) => !!a && a.distanceTo(b) <= STALE.MOVE;
	if (!s.room) { s.room = room.clone(); s.head = head?.clone() ?? null; s.since = now; return s.live; }
	if (still(s.room, room) || (head && still(s.head, head))) {
		if (now - s.since >= STALE.AFTER) s.live = false;
	} else {
		s.room.copy(room);
		if (head) { if (s.head) s.head.copy(head); else s.head = head.clone(); }
		s.since = now;
		s.live = true;
	}
	return s.live;
}

/**
 * S12, a bare hand reported in the wrong place (build 326's B1 and B2: the Quest
 * can report one hand where the other is, or in front of the eyes, for a few
 * frames, typically while one hand covers the other from its cameras; all
 * three tools jumped to it, and a hand floated before the eyes). A wrist that
 * moves further in one frame than a hand can (MOVE m, or SPEED m/s over a long
 * frame), or that is inside the face shell (under FACE m from the eyes, where
 * the headset's cameras cannot see a hand), makes the hand Arriving again until
 * it has been consistent for AFTER s: not drawn, owning nothing, carrying
 * nothing (its held tool stays where it was).
 */
export const HAND_JUMP = { MOVE: 0.2, SPEED: 5, FACE: 0.15, AFTER: 0.15 };

/** A wrong-place record that has seen nothing yet (jumpStep); also after the hand was not seen (reappearing elsewhere is no jump). */
export function freshJump() { return { at: null, t: 0, since: -Infinity }; }

/**
 * One frame of a bare hand's wrong-place check (S12). r: its record
 * (freshJump()); room: the wrist in rig space (real metres); eyes: the wrist's
 * distance from the eyes (m), or null; now: seconds (the wall clock). Returns
 * whether the hand is consistent: no jump and not in the face shell for
 * HAND_JUMP.AFTER.
 */
export function jumpStep(r, room, eyes, now) {
	const dt = r.at ? Math.max(0, now - r.t) : 0;
	const jumped = !!r.at && r.at.distanceTo(room) > Math.max(HAND_JUMP.MOVE, HAND_JUMP.SPEED * dt);
	if (jumped || (eyes !== null && eyes < HAND_JUMP.FACE)) r.since = now;
	if (r.at) r.at.copy(room); else r.at = room.clone();
	r.t = now;
	return now - r.since >= HAND_JUMP.AFTER;
}

/** A lost-controller record that has seen nothing yet (lostStep). */
export function freshLost() { return { since: null, seen: false }; }

/**
 * One frame of a controller's out-of-sight check (S5: hidden behind the back
 * or under a table, the Quest goes on reporting it, its position only
 * estimated). rec: its record (freshLost()); estimated: its position only
 * estimated this frame; now: seconds. Returns whether it is lost: estimated
 * for LOST.AFTER without a break, after it has been seen really tracked (a
 * runtime that marks every pose estimated, as Meta's emulator does, never
 * loses one on that word). Seen again: found at once.
 */
export function lostStep(rec, estimated, now) {
	if (!estimated) { rec.seen = true; rec.since = null; return false; }
	if (!rec.seen) return false;
	rec.since ??= now;
	return now - rec.since >= LOST.AFTER;
}

/** Whether a controller moved (m, real metres) or turned (rad) since its put-down record's pose more than REST allows. */
export function restStirred(move, turn) { return move > REST.MOVE || turn > REST.TURN; }

/**
 * One frame of a controller's put-down check (build 120's B3, S3: the Quest
 * still reports a controller lying on a table). r: its record ({ since });
 * stirred: it moved or turned (restStirred), or a button is held or changed
 * this frame; handIn: a bare hand is tracked; now: seconds. Returns whether it
 * rests: still for more than REST.AFTER while a bare hand is tracked.
 */
export function restStep(r, stirred, handIn, now) {
	if (stirred) r.since = now;
	return handIn && now - r.since > REST.AFTER;
}

/** A controller seen again proves itself real once it moves this far (m: a bare hand's rule, STALE.MOVE), or a button is down or changes, or a stick is pushed (§12.1, Arriving → Free). */
export const PROOF = { MOVE: STALE.MOVE };

/**
 * One frame of a controller's proof (§12.1: Arriving → Free; 7(g), "pointing
 * while absent or arriving"). r: its record ({ ok }); seen: it is there and
 * in use this frame (a source, not lost, not put down: absent otherwise, and
 * seen again it proves itself anew); moved: how far (real metres) it is from
 * where it was first seen again; pressed: a button is down or changed, or a
 * stick pushed, this frame. Returns whether it is proved: until then it is drawn but points,
 * touches, aims and grabs nothing.
 */
export function proofStep(r, seen, moved, pressed) {
	if (!seen) { r.ok = false; return false; }
	if (!r.ok && (moved > PROOF.MOVE || pressed)) r.ok = true;
	return r.ok;
}

/**
 * Whether input entry c is fresh this frame (§3: neither Absent nor
 * Arriving): a bare hand tracked and live (staleStep), a controller there, in
 * use and proved (proofStep). Only a fresh hand points, aims or grabs (§12.1).
 */
export function isFresh(c) { return c.isController ? !!c.proved : !!(c.isHand && c.touch?.tracked); }

// ---------------------------------------------------------------------------
// The gate (§1's "one gate", §4's ladder, §17 step 7): who owns each of a
// controller's buttons this frame. A part that acts on a button asks here
// whether it may (isFree), takes it (claim), and other parts see whose it is
// (ownerOf, holdsTool); none reads or writes a source's owners itself. The
// owners are named by the ladder's rungs (§4), most binding first; the parts
// claim in that order each frame (js/xr.js), so the first claim stands and a
// later one is refused. Every part claims here since step 7 (a)-(h); rung 7
// (the teleport and the room aim) claims nothing: it acts on what is free.
// The owners are kept on the source's own record (c.claim: trigger, grip, a,
// b, stickPress), cleared by js/xr-input.js at the top of each frame; step 10
// makes this the only module that reads it. Sticks are never claimed.
// ---------------------------------------------------------------------------

/**
 * The owners a button can have: 'tool' (§4's rung 1, a held tool), 'card' (rung
 * 2, the open Settings card: a laser on it, a pull spent on closing it, and
 * every grip while it is open: it owns both hands, §12.2), 'hand keys'
 * (rung 3: the main hand's keys and Skip, by laser, and ← Back held on B or
 * Y), 'key' (rung 4: the door and level keys on the plinth, by laser), 'fan' (rung
 * 5, a resting tool within reach: a grip there takes it, or is spent; never a
 * pinch; and a controller's trigger while its tip selects a tool, so its laser
 * stands aside: laserYields), 'model' (rung 6: a grip or a closed hand that
 * starts the scale model's grab), and 'pause' (not a rung: the pause's phase
 * override, §2.6, §12.2: it claims every free trigger, so nothing else acts
 * behind the dark; a held tool's stays its own, rung 1).
 * A bare hand's grip is its closed hand (§12.3: grip ↔ fist): the fan and
 * the model claim a closing fist as the hand's 'grip'.
 */
export const OWNERS = ['tool', 'card', 'hand keys', 'key', 'fan', 'model', 'pause'];

/** Who owns button b of source c this frame ('trigger', 'grip', 'a', 'b', 'stickPress'), or null. */
export function ownerOf(c, b) { return c.claim?.[b] ?? null; }

/** Whether button b of source c is free this frame, or already owner `own`'s. */
export function isFree(c, b, own = null) { const o = ownerOf(c, b); return o === null || o === own; }

/**
 * Owner `who` takes button b of source c for this frame, if it is free (or
 * already who's) and its element is live (`live`, the presence answer, P4:
 * refused, it does nothing and is silent). Returns whether it is who's now. An owner not in OWNERS is
 * a bug (a part the gate doesn't know): it throws.
 */
export function claim(c, b, who, live = true) {
	if (!OWNERS.includes(who)) throw new Error(`the gate: unknown owner "${who}"`);
	if (!live) return false; // (strict presence, P4: a shortcut or action goes through its owner's element, which must be live: xr.live(id))
	if (!isFree(c, b, who)) return false;
	c.claim[b] = who;
	return true;
}

/** Whether source c holds a tool this frame (§4's rung 1: its trigger is the tool's). */
export function holdsTool(c) { return ownerOf(c, 'trigger') === 'tool'; }

/**
 * Whether source c's laser stands aside this frame (not drawn, nothing
 * hovered): its trigger is a held tool's (rung 1), or the fan's while the
 * controller's tip selects a tool (rung 5: selecting comes before pointing,
 * the Designer, 28 Nov).
 */
export function laserYields(c) { const o = ownerOf(c, 'trigger'); return o === 'tool' || o === 'fan'; }

/** The owners that are the interface a laser points at (rungs 2-4). */
export const POINTED = new Set(['card', 'hand keys', 'key']);
/** Whether source c's laser is on the interface this frame (a key or the card owns its trigger). */
export function pointsAtInterface(c) { return POINTED.has(ownerOf(c, 'trigger')); }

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
//     fan: { shown, resting, carried (the reach lock), inside (° its inner
//              edge reaches inside the centre; ≤ 0: outside) },
//     keys: { shown, resting, carried (K1's hold), inside } (the main hand's),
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

export const INV = { DRAWN_GRACE: 0.3, FACE: 0.30, FACE_SLACK: 0.002, ABOVE: 10, BELOW: -60, BAND_SLACK: 1, CARD_STILL: 0.002, COVER: 0.4, FAN_SPEED: 2, FAN_SLACK: 0.002, CENTRE_SLACK: 0.5 }; // (CENTRE_SLACK: °, I5; s a lost hand may fade out; the face shell, m; the bands and their measuring slack, °; how far the card may drift, m; how long a full-size resting tool may cover a live door or level key, s; how fast the tools may glide (m/s) and the measuring slack (m), I21)

export const INVARIANTS = {
	/** I1: a drawn hand is a fresh hand (no hand model, laser or aim ray from a hand that is absent or arriving, past a short fade). */
	I1: (s) => { const h = s.hands.find((h) => h.drawnFor > INV.DRAWN_GRACE); return h ? `${h.side} drawn ${h.drawnFor.toFixed(1)} s while ${h.state}` : null; },
	/** I2: nothing within 0.30 m of the eyes but a held tool. */
	I2: (s) => { const p = s.placed.find((p) => !p.held && p.d < INV.FACE - INV.FACE_SLACK); return p ? `${p.what} ${(p.d * 100).toFixed(0)} cm from the eyes` : null; },
	/** I3: each tool in exactly one place (the fan and the tools agree on where it is). */
	I3: (s) => { const t = s.tools.find((t) => t.slot === t.hand); return t ? `${t.name} ${t.slot ? 'in its slot and in a hand' : 'nowhere'}` : null; },
	/** I4: each hand holds at most one thing, in exactly one state (the watch's "at once"). */
	I4: (s) => { const h = s.hands.find((h) => h.atOnce); return h ? `${h.side} ${h.atOnce}` : null; },
	/**
	 * I5 (presence.md §10.8, one line for both groups and both places): nothing rests in the centre. A resting group's inner
	 * edge (as drawn: the tools with their tags, the keys' faces) is on or outside the centre's edge on its own side, within
	 * CENTRE_SLACK. Resting: arrived where it goes, not flying, not in the main-hand switch or a move, not left where its hand was lost;
	 * not while it holds still for a hand (carried: the tools' reach lock, the keys' K1).
	 */
	I5: (s) => {
		if (s.phase !== 'normal' && s.phase !== 'card') return null; // (not in the main-hand switch, whose main side changes at the press; nor in a move, the pause or under Meta's menu, where the groups wait unmoved, inert, while the place changes)
		for (const [g, what] of [[s.fan, 'the tools'], [s.keys, 'the main hand\'s keys']]) if (g?.shown && g.resting && !g.carried && g.inside > INV.CENTRE_SLACK) return `${what} rest ${g.inside.toFixed(1)}° inside the centre`;
		return null;
	},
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
	I18: (s) => (s.keyCover && s.keyCover.for > INV.COVER ? `${s.keyCover.what} at full size for ${s.keyCover.for.toFixed(1)} s${s.keyCover.where ? ` (${s.keyCover.where})` : ''}` : null),
	/** I17: under Meta's menu nothing of ours that follows a hand is drawn. */
	I17: (s) => (s.covered?.drawn.length ? `drawn while covered: ${s.covered.drawn.join(', ')}` : null),
	/** I20: no bare hand posed (drawn from this frame's joints) with its wrist inside the face shell, under 15 cm from the eyes (S12, build 326's B2: a mis-tracked hand floated before the eyes). */
	I20: (s) => { const h = s.hands.find((h) => h.posedAt !== null && h.posedAt !== undefined && h.posedAt < HAND_JUMP.FACE - INV.FACE_SLACK); return h ? `${h.side} posed ${(h.posedAt * 100).toFixed(1)} cm from the eyes` : null; },
	/** I21: the tools over a bare hand never snap: following their hand rigidly, they move at most as far as a hand may in a frame (5 cm, or 2 m/s over a long frame; further, they glide), but at a place change (S12, build 326's B1: all three jumped 30-50 cm to a hand reported in the wrong place). */
	I21: (s) => (s.fanStep && s.fanStep.step > s.fanStep.allowed ? `the tools jumped ${(s.fanStep.step * 100).toFixed(1)} cm in a frame${s.fanStep.how ? ` (${s.fanStep.how})` : ''}` : null),
	/** I19: one hand, one input shown: never a hand model and a controller drawn for the same side (S11), past the moment a hand takes to fade out as its controller arrives. */
	I19: (s) => (s.doubled && s.doubled.for > INV.DRAWN_GRACE ? `a hand and a controller drawn for the ${s.doubled.side} side for ${s.doubled.for.toFixed(1)} s` : null),
};

/** Every invariant the snapshot breaks: [{ id, why }]. */
export function breaches(snap) {
	const out = [];
	for (const [id, f] of Object.entries(INVARIANTS)) { const why = f(snap); if (why) out.push({ id, why }); }
	return out;
}
