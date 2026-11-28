// Who owns a hand (js/hand-owner.js): the ladder, in order, on one snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { aimOwner, LADDER, OWNER, fistGuard, GUARD } from '../js/hand-owner.js';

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
