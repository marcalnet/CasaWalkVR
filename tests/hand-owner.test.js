// Who owns a hand (js/hand-owner.js): the ladder, in order, on one snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { aimOwner, LADDER, OWNER, fistGuard, GUARD, handGuard } from '../js/hand-owner.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const L = { handedness: 'left' }, R = { handedness: 'right' };
const none = { held: null, board: false, keys: null, doors: null, tools: [], model: null };

test('the ladder: a hand holding a tool, an options row, an open wing, the main hand\'s keys, a key, the tools, the model, in that order; else nobody', () => {
	assert.deepEqual(LADDER, ['tool', 'board', 'hand keys', 'key', 'fan', 'model']);
	const p = V(0, 1.2, -0.4);
	assert.equal(aimOwner(R, p, none), null, 'nothing near: free to aim');
	assert.equal(aimOwner(R, p, { ...none, held: { c: R, at: V(0, 1, 0) } }), 'tool', 'holding a tool');
	assert.equal(aimOwner(L, p, { ...none, held: { c: R, at: p.clone().add(V(0.15, 0, 0)) } }), 'tool', 'within reach of the held tool (15 + 5 cm)');
	assert.equal(aimOwner(R, p, { ...none, board: true }), 'board');
	assert.equal(aimOwner(R, p, none, true), 'key', 'a fingertip on a key');
	const keysAt = (wearer) => ({ near: (q, m) => q.distanceTo(p.clone().add(V(0.1, 0, 0))) < m, wearer });
	assert.equal(aimOwner(R, p, { ...none, keys: keysAt(L) }), 'hand keys', 'at the other hand\'s keys (build 215, C8)');
	assert.equal(aimOwner(R, p, { ...none, keys: keysAt(R) }), null, 'never its own keys');
	assert.equal(aimOwner(R, p, { ...none, doors: { near: () => true } }), 'key', 'at a live door');
	assert.equal(aimOwner(R, p, { ...none, tools: [p.clone().add(V(0.14, 0, 0))] }), null, 'within 15 cm of a tool: a pinch or pull is still an aim (rule 5 claims grips and closed hands only; the fist guard holds the pinch)');
	assert.equal(aimOwner(R, p, { ...none, tools: [p.clone()] }), null, 'even on a tool');
	assert.equal(aimOwner(R, p, { ...none, model: new THREE.Box3(V(-0.5, 0, -1), V(0.5, 1.25, -0.3)) }), 'model', 'at the model');
	assert.equal(aimOwner(R, p, { ...none, board: true, tools: [p] }), 'board', 'the first rung wins');
	assert.equal(OWNER.NEAR, 0.15);
});

test('the fist guard (rule 5, the Designer, 28 Nov): a pinch beside a waiting tool aims after 0.25 s held in all, never on the way to a closed hand; elsewhere at once', () => {
	const run = (frames, near = true) => { const rec = { wait: null }, out = []; for (const [events, closing = false] of frames) { const ev = [...events]; out.push([fistGuard(rec, ev, near, closing, 1 / 72), ev.map((e) => e.type)]); } return out; };
	const P = { type: 'pinch' }, quiet = Array.from({ length: Math.ceil(GUARD.HOLD * 72) }, () => [[]]);
	assert.deepEqual(run([[[P]]], false), [[null, ['pinch']]], 'not near a tool: the pinch aims at once');
	const held = run([[[P]], ...quiet]);
	assert.deepEqual(held[0], ['held', []], 'near a tool: held back');
	assert.ok(held.slice(1, -1).every(([r, ev]) => r === 'held' && ev.length === 0), 'nothing aims while it waits');
	assert.deepEqual(held.at(-1), ['released', ['pinch']], `let through after ${GUARD.HOLD} s more (0.25 s held in all)`);
	assert.deepEqual(run([[[P]], [[], true]])[1], ['closed', []], 'the hand starts closing: dropped, no arc');
	assert.deepEqual(run([[[P]], [[{ type: 'fist' }]]])[1], ['closed', ['fist']], 'a closed hand comes: dropped, the fist goes on to take the tool');
	assert.deepEqual(run([[[P, { type: 'fist' }]]])[0], ['closed', ['fist']], 'pinch and fist in one frame: dropped');
	assert.deepEqual(run([[[P]], [[{ type: 'pinchEnd' }]]])[1], ['opened', ['pinchEnd']], 'let go first: dropped');
	assert.deepEqual(run([[[P]], [[{ type: 'lost' }]]])[1], ['opened', ['lost']], 'lost first: dropped');
	assert.equal(GUARD.HOLD, 0.15);
});

test('edge 6 (the Designer, 28 Nov): a hand that really aims and closes into a fist drops its aim and takes nothing until seen open; a pinch that started no aim never withholds the fist (the model grab); a frame\'s curl never drops an aim; the guard\'s short wait still drops on one closing frame; a block or a move ends a wait', () => {
	const rec = () => ({ wait: null, noTake: false });
	const step = (r, types, opts = {}) => { const ev = types.map((type) => ({ type })); const out = handGuard(r, ev, { near: false, closing: false, ...opts }, 1 / 72); return { ...out, ev: ev.map((e) => e.type) }; };
	// A pinch that started no aim (at the model: the model owns it; at your side; on a key): the fist that follows passes (the
	// scale model's bare-hand grab: the hand passes through a pinch as it closes, the Tester's finding).
	let r = rec();
	assert.deepEqual(step(r, ['pinch']).ev, ['pinch'], 'the pinch passes (far from the tools)');
	assert.ok(step(r, ['fist']).ev.includes('fist') && !r.noTake, 'no aim began: the fist passes, the model is grabbed');
	// An ordinary aim (the place reports it as this hand's): one frame of three fingertips under FIST_ON never drops it.
	r = rec();
	step(r, ['pinch']);
	const curl = step(r, [], { closing: true, aiming: true });
	assert.ok(!curl.dropped && !curl.ev.includes('open'), 'a frame\'s curl: the aim goes on');
	// The fist itself (the gesture reader's 'fist', held FIST_HOLD): the aim drops, with no jump, and the fist takes nothing.
	const fist = step(r, ['fist'], { aiming: true });
	assert.ok(fist.dropped && fist.ev.includes('open') && !fist.ev.includes('fist'), `the fist drops the aim ('open' added) and is withheld (${fist.ev})`);
	assert.deepEqual(step(r, ['pinchEnd']).ev, ['pinchEnd'], 'letting the pinch go: nothing more (no aim to jump)');
	assert.ok(!step(r, ['fist']).ev.includes('fist'), 'not yet seen open: a fist is still withheld');
	step(r, ['fistEnd']);
	assert.ok(step(r, ['fist']).ev.includes('fist'), 'seen open (fistEnd), the next fist takes');
	// The guard's own short wait (a pinch within 15 cm of a waiting tool): one closing frame drops it.
	r = rec();
	assert.equal(step(r, ['pinch'], { near: true }).guard, 'held');
	const closed = step(r, [], { near: true, closing: true });
	assert.ok(closed.guard === 'closed' && !closed.ev.includes('pinch'), 'one frame of closing during the guard\'s wait: dropped, no arc');
	assert.ok(step(r, ['fist'], { near: true }).ev.includes('fist'), 'that pinch never aimed: the closing hand takes the tool');
	// A block (Meta's menu, a loss) or a move ends a wait: the pinch from before never aims after it.
	for (const opt of [{ blocked: true }, { moving: true }]) {
		r = rec();
		step(r, ['pinch'], { near: true });
		assert.equal(step(r, [], { near: true, ...opt }).guard, 'opened', `${Object.keys(opt)[0]}: the wait ends, as let go`);
		const after = Array.from({ length: Math.ceil(GUARD.HOLD * 72) + 2 }, () => step(r, [], { near: true }));
		assert.ok(after.every((o) => !o.ev.includes('pinch')) && r.wait === null, 'nothing aims after it');
	}
	// The Tester's review of 95c971a: a hand withheld (noTake) that opens during a move is seen open; the first fist after takes.
	r = rec();
	step(r, ['pinch']); step(r, ['fist'], { aiming: true });
	assert.ok(!step(r, ['fist'], { moving: true }).ev.includes('fist') && r.noTake, 'in a move: still withheld until seen open');
	step(r, ['fistEnd'], { moving: true });
	assert.ok(!r.noTake && step(r, ['fist']).ev.includes('fist'), 'seen open during the move: the first fist after it takes');
	// An open and a fist in the same frame while aiming: the aim drops (by the open) and the fist is withheld all the same.
	r = rec();
	step(r, ['pinch']);
	const both = step(r, ['open', 'fist'], { aiming: true });
	assert.ok(both.dropped && r.noTake && !both.ev.includes('fist') && both.ev.filter((t) => t === 'open').length === 1, `one gesture, never an aim and a take (${both.ev})`);
});
