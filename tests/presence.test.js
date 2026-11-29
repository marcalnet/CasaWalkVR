// Strict presence (js/presence.js, step P1): the table and its one step, pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESENCE, PRESENCE_BY_ID, LIVE_LINE, POP_LINE, newPresence, newSnapshot, stepPresence } from '../js/presence.js';
import { ease } from '../js/tween.js';
import { TOOLS_POP } from '../js/zones.js';

const DT = 1 / 72;
/** A lit place: the scale model (or inside), no move, the tools and keys arrived, both hands there. */
const litAt = (place = 'model', more = {}) => Object.assign(newSnapshot(), { session: true, place, fanGone: false, mainGone: false }, more);
/** Steps st n frames at snapshot s. */
const run = (st, s, n = 1) => { for (let i = 0; i < n; i++) stepPresence(st, s, DT); return st; };

test('presence: one entry per id; every owner exists and comes first; every layer and kind known', () => {
	const ids = PRESENCE.map((e) => e.id);
	assert.equal(new Set(ids).size, ids.length, 'ids unique');
	PRESENCE.forEach((e, i) => {
		assert.ok(['place', 'pause', 'yours', 'system', 'dev'].includes(e.layer), `${e.id}: layer ${e.layer}`);
		assert.ok(['live', 'display', 'surface', 'feedback'].includes(e.kind), `${e.id}: kind ${e.kind}`);
		if (e.owner) assert.ok(ids.indexOf(e.owner) >= 0 && ids.indexOf(e.owner) < i, `${e.id}: its owner ${e.owner} comes first`);
		if (e.kind !== 'feedback' && e.watch !== false) assert.equal(typeof e.rule, 'function', `${e.id}: a rule`);
	});
	assert.equal(PRESENCE_BY_ID.keys.layer, 'place');
});

test('presence: live ⇒ seen, every frame, over long random runs (the hard half of visible ⇔ interactive)', () => {
	let seed = 7;
	const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const st = newPresence(), s = newSnapshot();
	const flags = Object.keys(s).filter((k) => typeof s[k] === 'boolean');
	let live = 0;
	for (let i = 0; i < 20000; i++) {
		if (rnd() < 0.05) for (const k of flags) s[k] = rnd() < (k === 'session' ? 0.9 : 0.3);
		s.place = rnd() < 0.02 ? ['model', 'inside', null][Math.floor(rnd() * 3)] : s.place;
		s.pauseT = s.pause ? s.pauseT + DT : 0;
		stepPresence(st, s, rnd() < 0.02 ? 0.1 : DT);
		for (const e of PRESENCE) {
			const r = st[e.id];
			if (r.live) { live++; assert.ok(r.seen && r.on && (e.pop ? ease.spring(r.p) >= POP_LINE : r.p >= LIVE_LINE), `${e.id} live but not seen (frame ${i}: ${JSON.stringify(r)})`); }
			if (e.kind === 'display' || e.kind === 'feedback') assert.ok(!r.live, `${e.id} is never live`);
			assert.ok(r.p >= 0 && r.p <= 1, `${e.id}: p in 0..1`);
		}
	}
	assert.ok(live > 1000, `the run had live elements to check (${live})`);
});

test('presence: coming in, live from the first frame at the live line (half a fade, or a pop at 0.8 scale); going out, inert from the first frame its rule turns off (Q1), while it still fades', () => {
	assert.equal(TOOLS_POP.POP, PRESENCE_BY_ID.tools.fadeIn, 'the pop\'s length is js/zones.js\'s');
	assert.equal(TOOLS_POP.LIVE, POP_LINE, 'and its live line');
	const st = newPresence(), s = litAt('model', { card: true });
	run(st, s, 30);
	assert.ok(!st.doors.on && st.doors.p === 0, 'under the card: the doors gone');
	s.card = false;
	let n = 0;
	while (!st.doors.live && n < 100) { run(st, s); n++; }
	assert.ok(Math.abs(n * DT - 0.15 * LIVE_LINE) < 2 * DT, `the doors live at half of their 0.15 s fade (F14) (${(n * DT).toFixed(3)} s)`);
	assert.ok(st.doors.p >= LIVE_LINE && st.doors.p < LIVE_LINE + 2 * DT / 0.15, 'not a frame later than the line');
	s.keysArriving = true; run(st, s, 30);
	assert.ok(!st.keys.on && st.keys.p === 0 && !st.keys.live, 'arriving: absent');
	s.keysArriving = false; s.keysPop = true; n = 0; // (after a move: they pop in with the tools)
	while (!st.keys.live && n < 100) { run(st, s); n++; }
	assert.ok(ease.spring(st.keys.p) >= POP_LINE && ease.spring(st.keys.p - DT / TOOLS_POP.POP) < POP_LINE, `the keys pop in: live the first frame their scale reaches 0.8 (${(n * DT).toFixed(3)} s)`);
	run(st, s, 30);
	s.keysPop = false;
	s.mainGone = true; run(st, s);
	assert.ok(!st.keys.live && st.keys.seen && st.keys.p > 0.9, `the first frame of the fade out: still seen, already inert (${st.keys.why})`);
	run(st, s, 30); s.mainGone = false; n = 0;
	while (!st.keys.live && n < 100) { run(st, s); n++; }
	assert.ok(Math.abs(n * DT - 0.2 * LIVE_LINE) < 2 * DT, `back without a move (P5): live at half of their 0.2 s fade (${(n * DT).toFixed(3)} s)`);
	s.mainGone = true; run(st, s, 30); s.mainGone = false; s.keysBack = true; n = 0; // (over the new main hand after the switch: their 0.3 s fade)
	while (!st.keys.live && n < 100) { run(st, s); n++; }
	assert.ok(Math.abs(n * DT - 0.3 * LIVE_LINE) < 2 * DT, `after the switch: live at half of their 0.3 s fade (${(n * DT).toFixed(3)} s)`);
});

test('presence: the place layer is covered by the full veil; the pause layer and yours are not', () => {
	const st = newPresence(), s = litAt('model');
	run(st, s, 30);
	assert.ok(st.doors.live && st.tools.live && st.plate.seen, 'lit: live');
	Object.assign(s, { moving: true }); run(st, s);
	assert.ok(st.doors.seen && !st.doors.live && st.doors.why === 'a move', 'a move\'s first frame: the doors seen (the veil not yet full), inert');
	Object.assign(s, { moving: false, pause: true, veilFull: true, tip: true, toolsArriving: true, keysArriving: true }); run(st, s, 10);
	assert.ok(!st.doors.seen && !st.doors.live && !st.plate.seen, 'the pause\'s dark: the place unseen');
	assert.ok(st.pause.seen, 'the pause\'s own layer seen');
	assert.ok(!st.model.live, 'the model not live in the dark');
	s.pauseT = 2.0; run(st, s);
	assert.ok(st.skip.on && !st.skip.live, 'Skip from 2.0 s: appearing, not yet live');
	let n = 1;
	while (!st.skip.live && n < 100) { s.pauseT += DT; run(st, s); n++; }
	assert.ok(Math.abs(n * DT - 0.15) < 2 * DT, `Skip live at 50% of its 0.3 s fade, 0.15 s in (F12) (${(n * DT).toFixed(3)} s)`);
	Object.assign(s, { pause: false, moving: true, reveal: true, veilFull: false, tip: false }); run(st, s);
	assert.ok(!st.skip.live && st.doors.seen && !st.doors.live, 'the reveal: Skip inert at once; the doors seen, inert till the move ends');
	s.moving = s.reveal = false; run(st, s);
	assert.ok(st.doors.live, 'the move over: the doors live (the place\'s: they never wait for the tools)');
	assert.ok(!st.tools.live && !st.keys.live, 'the tools and the keys still arriving');
});

test('presence: under the open card the tools are seen and inert; a held tool, the card and Close live; the doors go; the model\'s feedback goes with the model', () => {
	const st = newPresence(), s = litAt('model', { held: true, heldUse: true });
	run(st, s, 30);
	assert.ok(st['room-aim'].on && st.model.live, 'before: the room aim may show');
	s.card = true; run(st, s);
	assert.ok(st.tools.seen && !st.tools.live && st.tools.why === 'under the card', 'tools: U');
	assert.ok(st.held.live && st.card.live && st.close.live, 'held, card, Close: live');
	assert.ok(!st.doors.live && st.doors.seen, 'the doors going (their 0.15 s fade), inert from the first frame (F14)');
	assert.ok(!st.model.live && !st['room-aim'].on, 'no "stand here" marker under the card (F9)');
	s.covered = true; run(st, s);
	assert.ok(!st.card.live && !st.close.live && !st.held.live && !st.model.live && st.card.seen, 'under Meta\'s menu: nothing live, the card still drawn behind it (M; the Tester\'s review)');
	s.covered = false; run(st, s);
	s.flight = true; run(st, s);
	assert.ok(st.card.seen && !st.card.live && !st.close.live && st.card.why === 'in flight', 'the switch\'s flight: the card and Close in flight, inert');
});

test('presence: a held tool is hidden in a move and comes back live at half its 0.3 s fade; its feedback only while it is live', () => {
	const st = newPresence(), s = litAt('inside', { held: true, heldUse: true });
	run(st, s, 30);
	assert.ok(st.held.live && st['meter-beam'].on, 'held, in use');
	s.moving = true; run(st, s);
	assert.ok(!st.held.live && !st['meter-beam'].on, 'the move\'s first frame: inert, no beam');
	run(st, s, 20);
	assert.ok(st.held.p === 0 && !st.held.seen, 'hidden in the move');
	s.moving = false;
	let n = 0;
	while (!st.held.live && n < 100) { run(st, s); n++; }
	assert.ok(Math.abs(n * DT - 0.15) < 2 * DT, `back live 0.15 s in (${(n * DT).toFixed(3)} s)`);
});

test('presence: each step works in place (nothing allocated per frame: the Quest 2 budget)', () => {
	const st = newPresence(), s = litAt('model'), before = { ...st };
	assert.equal(stepPresence(st, s, DT), st);
	for (const k of Object.keys(st)) assert.equal(st[k], before[k], `${k}: the same record`);
});
