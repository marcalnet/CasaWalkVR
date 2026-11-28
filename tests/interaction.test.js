// The interaction rulebook (js/interaction.js; docs/INTERACTION_RULES.md):
// its transition table row by row, allowed and refused, the phases, bands and
// shells. Step 2 of the plan: the rulebook watches only.

import test from 'node:test';
import assert from 'node:assert/strict';
import { STATES, NEXT, ACTIVE, moveAllowed, stepHand, PHASES, bandOf, shellOf } from '../js/interaction.js';

test('the table names every state, and only states (§3, §12.1)', () => {
	assert.deepEqual(Object.keys(NEXT).sort(), [...STATES].sort(), 'a row per state');
	for (const [from, to] of Object.entries(NEXT)) for (const s of to) assert.ok(STATES.includes(s), `${from} → ${s}`);
	for (const s of ACTIVE) assert.ok(STATES.includes(s));
});

test('every row of §12.1 is allowed', () => {
	const rows = [
		['absent', 'arriving'], ['arriving', 'free'], ['arriving', 'absent'],
		['free', 'selecting'], ['free', 'touching'], ['free', 'pointing'], ['free', 'aiming'], ['free', 'grabbing'], ['free', 'blocked'],
		['selecting', 'holding'], ['selecting', 'free'], ['selecting', 'touching'],
		['holding', 'using'], ['using', 'holding'], ['holding', 'free'], ['holding', 'holding'],
		['touching', 'free'], ['touching', 'blocked'], ['pointing', 'free'], ['aiming', 'free'], ['grabbing', 'free'], ['blocked', 'free'],
		['arriving', 'holding'], // (holding through a loss)
	];
	for (const [a, b] of rows) assert.ok(moveAllowed(a, b), `${a} → ${b}`);
	for (const s of STATES) assert.ok(moveAllowed(s, 'absent'), `${s} → absent (any → absent)`);
});

test('what §12.1 refuses is refused', () => {
	for (const s of STATES) if (s !== 'absent' && s !== 'arriving') assert.ok(!moveAllowed('absent', s), `absent → ${s}: only arriving`);
	assert.ok(!moveAllowed('using', 'grabbing') && !moveAllowed('using', 'free') && !moveAllowed('using', 'touching'), 'using ends in holding: the stroke or measurement ends cleanly');
	// Within one frame a hand may let go to free and start anew (§3): allowed only from states that let go to free.
	assert.ok(moveAllowed('pointing', 'touching') && moveAllowed('aiming', 'grabbing') && moveAllowed('blocked', 'pointing'));
});

test('stepHand: a hand not yet proved fresh is arriving and acts on nothing (S1)', () => {
	let r = stepHand('absent', { present: true, fresh: false, doing: [] });
	assert.deepEqual(r, { state: 'arriving', broke: [] });
	r = stepHand('arriving', { present: true, fresh: false, doing: ['pointing'] });
	assert.equal(r.state, 'arriving');
	assert.deepEqual(r.broke, ['pointing while arriving']);
	r = stepHand('arriving', { present: true, fresh: true, doing: ['pointing'] });
	assert.deepEqual(r, { state: 'pointing', broke: [] }, 'proved this frame: free, then pointing');
	r = stepHand('pointing', { present: true, fresh: false, doing: [] });
	assert.deepEqual(r, { state: 'absent', broke: [] }, 'a hand frozen in use: absent (S1)');
	r = stepHand('absent', { present: false, doing: [] });
	assert.equal(r.state, 'absent');
	r = stepHand('absent', { present: false, doing: ['holding'] });
	assert.deepEqual(r.broke, [], 'a hand lost while holding keeps its tool: no breach');
	r = stepHand('absent', { present: true, fresh: false, doing: ['grabbing'] });
	assert.deepEqual(r.broke, ['grabbing while arriving'], 'never from absent straight into an action: the hand proves itself first');
});

test('stepHand: one thing per hand (§3, I4) and only the free main hand selects (I13)', () => {
	assert.deepEqual(stepHand('holding', { present: true, fresh: true, doing: ['holding', 'grabbing'], holdsTool: true, main: true }).broke, ['holding and grabbing at once']);
	assert.deepEqual(stepHand('free', { present: true, fresh: true, doing: ['aiming', 'grabbing'] }).broke.length, 1);
	assert.deepEqual(stepHand('holding', { present: true, fresh: true, doing: ['holding', 'selecting'], holdsTool: true, main: true }).broke, ['selecting while holding a tool']);
	assert.deepEqual(stepHand('free', { present: true, fresh: true, doing: ['selecting'], main: false }).broke, ['selecting by the tool hand']);
	assert.deepEqual(stepHand('free', { present: true, fresh: true, doing: ['selecting'], main: true }), { state: 'selecting', broke: [] });
	assert.deepEqual(stepHand('holding', { present: true, fresh: true, doing: ['using'], holdsTool: true, main: true }), { state: 'using', broke: [] }, 'using is holding with the trigger down');
	assert.deepEqual(stepHand('arriving', { present: true, fresh: true, doing: ['holding'], holdsTool: true, main: true }), { state: 'holding', broke: [] }, 'back from a loss, still holding');
});

test('stepHand: phases (§2.6, §12.2): nothing begins in a move; in the pause only its practice; with the card open only the card', () => {
	assert.deepEqual(stepHand('free', { present: true, fresh: true, doing: ['aiming'] }, 'moving').broke, ['aiming began during moving']);
	assert.deepEqual(stepHand('aiming', { present: true, fresh: true, doing: ['aiming'] }, 'moving').broke, [], 'begun before: it may go on');
	assert.deepEqual(stepHand('free', { present: true, fresh: true, doing: ['aiming'] }, 'pause').broke, [], 'the practice jump');
	assert.deepEqual(stepHand('free', { present: true, fresh: true, doing: ['grabbing'] }, 'card').broke, ['grabbing began during card']);
	assert.deepEqual(stepHand('free', { present: true, fresh: true, doing: ['pointing'] }, 'card').broke, []);
	assert.deepEqual(stepHand('free', { present: true, fresh: true, doing: ['grabbing'] }, 'switch').broke, []);
	assert.ok(Object.keys(PHASES).includes('covered'));
});

test('bands (§2.2) and shells (§2.3)', () => {
	assert.deepEqual([bandOf(20), bandOf(10), bandOf(0), bandOf(-60), bandOf(-61)], ['above', 'interface', 'interface', 'interface', 'below']);
	assert.deepEqual([shellOf(0.2), shellOf(0.3), shellOf(0.69), shellOf(0.7), shellOf(2.9), shellOf(3)], ['face', 'touch', 'touch', 'laser', 'laser', 'beyond']);
});
