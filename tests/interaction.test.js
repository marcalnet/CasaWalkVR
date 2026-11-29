// The interaction rulebook (js/interaction.js; docs/INTERACTION_RULES.md):
// its transition table row by row, allowed and refused, the phases, bands and
// shells; step 3: every invariant, one snapshot that keeps it and one that
// breaks it. The rulebook watches only, so far.

import test from 'node:test';
import assert from 'node:assert/strict';
import { STATES, NEXT, ACTIVE, moveAllowed, stepHand, PHASES, bandOf, shellOf, INVARIANTS, breaches, OWNERS, ownerOf, isFree, claim, holdsTool, laserYields, pointsAtInterface, proofStep, isFresh, PROOF } from '../js/interaction.js';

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
	assert.deepEqual([r.state, r.broke], ['arriving', []]);
	r = stepHand('arriving', { present: true, fresh: false, doing: ['pointing'] });
	assert.equal(r.state, 'arriving');
	assert.deepEqual(r.broke, ['pointing while arriving']);
	r = stepHand('arriving', { present: true, fresh: true, doing: ['pointing'] });
	assert.deepEqual([r.state, r.broke], ['pointing', []], 'proved this frame: free, then pointing');
	r = stepHand('pointing', { present: true, fresh: false, doing: [] });
	assert.deepEqual([r.state, r.broke], ['absent', []], 'a hand frozen in use: absent (S1)');
	r = stepHand('absent', { present: false, doing: [] });
	assert.equal(r.state, 'absent');
	r = stepHand('absent', { present: false, doing: ['holding'] });
	assert.deepEqual(r.broke, [], 'a hand lost while holding keeps its tool: no breach');
	r = stepHand('absent', { present: true, fresh: false, doing: ['grabbing'] });
	assert.deepEqual(r.broke, ['grabbing while arriving'], 'never from absent straight into an action: the hand proves itself first');
});

test('stepHand: one thing per hand (§3, I4) and only the free main hand selects (I13)', () => {
	const step = (was, seen) => stepHand(was, { present: true, fresh: true, ...seen });
	assert.equal(step('holding', { doing: ['holding', 'grabbing'], holdsTool: true, main: true }).atOnce, 'holding and grabbing at once');
	assert.ok(step('free', { doing: ['aiming', 'grabbing'] }).atOnce);
	assert.equal(step('holding', { doing: ['holding', 'selecting'], holdsTool: true, main: true }).selectBreak, 'selecting while holding a tool');
	assert.equal(step('free', { doing: ['selecting'], main: false }).selectBreak, 'selecting by the tool hand');
	const ok = (r, state) => assert.deepEqual([r.state, r.broke, r.atOnce, r.selectBreak, r.began], [state, [], null, null, null]);
	ok(step('free', { doing: ['selecting'], main: true }), 'selecting');
	ok(step('holding', { doing: ['using'], holdsTool: true, main: true }), 'using'); // (using is holding with the trigger down)
	ok(step('arriving', { doing: ['holding'], holdsTool: true, main: true }), 'holding'); // (back from a loss, still holding)
});

test('stepHand: phases (§2.6, §12.2): nothing begins in a move; in the pause only its practice; with the card open only the card', () => {
	const began = (was, doing, phase) => stepHand(was, { present: true, fresh: true, doing }, phase).began;
	assert.equal(began('free', ['aiming'], 'moving'), 'aiming');
	assert.equal(began('aiming', ['aiming'], 'moving'), null, 'begun before: it may go on');
	assert.equal(began('free', ['aiming'], 'pause'), null, 'the practice jump');
	assert.equal(began('free', ['grabbing'], 'card'), 'grabbing');
	assert.equal(began('free', ['pointing'], 'card'), null);
	assert.equal(began('free', ['grabbing'], 'switch'), null);
	assert.ok(Object.keys(PHASES).includes('covered'));
});

test('bands (§2.2) and shells (§2.3)', () => {
	assert.deepEqual([bandOf(20), bandOf(10), bandOf(0), bandOf(-60), bandOf(-61)], ['above', 'interface', 'interface', 'interface', 'below']);
	assert.deepEqual([shellOf(0.2), shellOf(0.3), shellOf(0.69), shellOf(0.7), shellOf(2.9), shellOf(3)], ['face', 'touch', 'touch', 'laser', 'laser', 'beyond']);
});

test('every invariant (§14): a snapshot that keeps it, and one that breaks it', () => {
	const hand = (o = {}) => ({ side: 'R', state: 'free', drawnFor: 0, atOnce: null, selectBreak: null, began: null, unblocked: [], ...o });
	const good = { phase: 'normal', hands: [hand(), hand({ side: 'L' })], tools: [{ name: 'meter', slot: true, hand: false }, { name: 'camera', slot: false, hand: true }],
		placed: [{ what: 'the card', d: 0.55, deg: -20, held: false, fixed: true }, { what: 'the hand\'s keys', d: 0.45, deg: -70, held: false, fixed: false }],
		fan: { shown: true, resting: true, inside: 0.4 }, keys: { shown: true, resting: true, inside: -3 }, card: { moved: 0, free: true }, covered: null, keyCover: { what: 'the camera over the level1 key', for: 0.2 }, doubled: { side: 'left', for: 0.1 } };
	assert.deepEqual(breaches(good), [], 'the good snapshot keeps them all (keys carried low by the hand are where the hand put them; a tool over a key for a moment, making room; a hand fading out as its controller arrives)');
	const bad = {
		I1: { hands: [hand({ state: 'arriving', drawnFor: 0.5 })] },
		I2: { placed: [{ what: 'the card', d: 0.2, deg: 0, held: false, fixed: true }] },
		I3: { tools: [{ name: 'meter', slot: true, hand: true }] },
		I4: { hands: [hand({ atOnce: 'holding and grabbing at once' })] },
		I5: { fan: { shown: true, resting: true, inside: 2 } },
		I9: { phase: 'moving', hands: [hand({ state: 'aiming', began: 'aiming' })] },
		I11: { placed: [{ what: 'the card', d: 0.6, deg: 25, held: false, fixed: true }] },
		I12: { card: { moved: 0.05, free: true } },
		I13: { hands: [hand({ selectBreak: 'selecting by the tool hand' })] },
		I14: { hands: [hand({ unblocked: ['trigger'] })] },
		I17: { covered: { drawn: ['a laser'] } },
		I18: { keyCover: { what: 'the camera over the level1 key', for: 0.5 } },
		I19: { doubled: { side: 'left', for: 0.5 } },
		I20: { hands: [hand({ posedAt: 0.12 })] },
		I21: { fanStep: { step: 0.32, allowed: 0.052 } },
	};
	assert.deepEqual(Object.keys(bad).sort(), Object.keys(INVARIANTS).sort(), 'a breaking snapshot for every invariant');
	for (const [id, change] of Object.entries(bad)) assert.deepEqual(breaches({ ...good, ...change }).map((b) => b.id), [id], `${id} breaks alone`);
	assert.deepEqual(breaches({ ...good, card: { moved: 0.05, free: false } }), [], 'I12: the card follows a switch or a recentre');
	assert.deepEqual(breaches({ ...good, fan: { shown: true, resting: false, inside: 20 } }), [], 'I5: tools on their way (gliding or flying) are not resting');
	assert.deepEqual(breaches({ ...good, phase: 'switch', fan: { shown: true, resting: true, inside: 20 } }), [], 'I5: in the main-hand switch the main side changes at the press, the tools fly after it');
	assert.deepEqual(breaches({ ...good, fan: { shown: true, resting: true, carried: true, inside: 20 } }), [], 'I5: held still for the reaching main hand (the reach lock)');
	assert.deepEqual(breaches({ ...good, keys: { shown: true, resting: true, carried: true, inside: 20 } }), [], 'I5: the keys held still for a finger coming to press (K1)');
	assert.deepEqual(breaches({ ...good, keys: { shown: true, resting: true, inside: 1 } }).map((b) => b.id ?? b), ['I5'], 'I5: the main hand\'s keys resting 1° inside the centre (one line for both groups: presence.md §10.8)');
	assert.deepEqual(breaches({ ...good, hands: [hand({ state: 'absent', drawnFor: 0.2 })] }), [], 'I1: a lost hand may fade out');
	assert.deepEqual(breaches({ ...good, hands: [hand({ posedAt: 0.16 })] }), [], 'I20: a hand posed 16 cm from the eyes, out of the face shell');
	assert.deepEqual(breaches({ ...good, fanStep: { step: 0.04, allowed: 0.052 } }), [], 'I21: the tools carried 4 cm by their hand in a frame');
	assert.deepEqual(breaches({ ...good, fanStep: null }), [], 'I21: a place change (no step measured)');
	assert.deepEqual(breaches({ ...good, hands: [hand({ posedAt: null })] }), [], 'I20: not posed this frame (fading out where it was last posed)');
	assert.deepEqual(breaches({ ...good, placed: [{ what: 'the meter', d: 0.1, deg: 0, held: true, fixed: false }] }), [], 'I2: a held tool may come to the eye');
	assert.deepEqual(breaches({ ...good, phase: 'moving', placed: [{ what: 'the in key', d: 0.5, deg: -65, held: false, fixed: true }] }), [], 'I11: Walk in\'s zoom carries the doors with the plinth (nothing takes a press in a move)');
	// Under the veil at full strength (the pause's dark) nothing is seen: I11 waits; the first frame it lets anything through, I11 holds.
	assert.deepEqual(breaches({ ...good, phase: 'pause', veiled: true, placed: [{ what: 'the in key', d: 0.5, deg: -63, held: false, fixed: true, group: 'doors' }] }), [], 'I11: under the opaque veil, unseen');
	assert.deepEqual(breaches({ ...good, phase: 'pause', veiled: false, placed: [{ what: 'the in key', d: 0.5, deg: -63, held: false, fixed: true, group: 'doors' }] }).map((b) => b.id), ['I11'], 'I11: the veil fading (no longer fully opaque): it holds, still in the pause');
	// I11's press exception (build 247's C7d): only the pressed key's group, only while pressed.
	const low = { what: 'the in key', d: 0.6, deg: -68, held: false, fixed: true, group: 'doors' };
	assert.deepEqual(breaches({ ...good, placed: [low], pressed: ['doors'] }), [], 'I11: the door keys under a press stay where the finger is');
	assert.deepEqual(breaches({ ...good, placed: [low], pressed: [] }).map((b) => b.id), ['I11'], 'I11: let go, it holds again');
	assert.deepEqual(breaches({ ...good, placed: [low, { what: 'the card', d: 0.6, deg: 25, held: false, fixed: true, group: null }], pressed: ['doors'] }).map((b) => b.why), ['the card at 25°'], 'I11: a press spares its own group only');
});

// §17 step 6: freshness moved into the rulebook, unchanged. The put-down rule (S3): still for REST.AFTER while a
// bare hand is tracked, it rests; any stir (a move past REST.MOVE or REST.TURN, a button) wakes it at once.
test('freshness: a controller put down rests after REST.AFTER, only while a bare hand is tracked (S3)', async () => {
	const { REST, restStep, restStirred } = await import('../js/interaction.js');
	assert.equal(restStirred(REST.MOVE / 2, REST.TURN / 2), false, 'drift within 2 mm and 1.5°: still');
	assert.equal(restStirred(REST.MOVE * 1.5, 0), true, 'moved');
	assert.equal(restStirred(0, REST.TURN * 1.5), true, 'turned');
	const r = { since: 0 };
	assert.equal(restStep(r, false, true, REST.AFTER - 0.01), false, 'not yet');
	assert.equal(restStep(r, false, true, REST.AFTER + 0.01), true, `still ${REST.AFTER} s with a hand tracked: put down`);
	assert.equal(restStep(r, false, false, REST.AFTER + 0.02), false, 'no bare hand tracked: never put down (it is the only input)');
	assert.equal(restStep(r, true, true, 5), false, 'stirred: awake at once');
	assert.equal(restStep(r, false, true, 5 + REST.AFTER + 0.01), true, 'and the count starts again');
});

// S12 (build 326's B1, B2): a bare hand reported in the wrong place is Arriving again till consistent.
test('freshness: a wrist that jumps further than a hand can (20 cm a frame, or 5 m/s over a long one), or is inside the face shell (15 cm), is Arriving again until consistent for 0.15 s (S12)', async () => {
	const { HAND_JUMP, jumpStep, freshJump } = await import('../js/interaction.js');
	const THREE = await import('three'), V = (x, y, z) => new THREE.Vector3(x, y, z);
	assert.deepEqual(HAND_JUMP, { MOVE: 0.2, SPEED: 5, FACE: 0.15, AFTER: 0.15 });
	const r = freshJump(), f = 1 / 72;
	let t = 10;
	assert.equal(jumpStep(r, V(-0.3, 1.1, -0.3), 0.5, t), true, 'first seen: consistent at once (the frozen check has its own say)');
	t += f; assert.equal(jumpStep(r, V(-0.25, 1.1, -0.3), 0.5, t), true, 'a fast real move (5 cm in a frame): still consistent');
	t += f; assert.equal(jumpStep(r, V(0.15, 1.1, -0.3), 0.5, t), false, 'the left hand reported 40 cm away in one frame (where the right is): Arriving');
	for (let i = 0; i < 9; i++) { t += f; assert.equal(jumpStep(r, V(0.15 + i * 0.001, 1.1, -0.3), 0.5, t), false, `consistent for ${((i + 1) * f).toFixed(3)} s: still Arriving`); }
	t += 0.15; assert.equal(jumpStep(r, V(0.16, 1.1, -0.3), 0.5, t), true, 'consistent 0.15 s there: fresh again');
	t += f; assert.equal(jumpStep(r, V(-0.25, 1.1, -0.3), 0.5, t), false, 'back to its real place, another jump: Arriving again for 0.15 s');
	t += 0.16; assert.equal(jumpStep(r, V(-0.25, 1.1, -0.3), 0.5, t), true);
	// A long frame (a stall): 5 m/s allows more.
	t += 0.1; assert.equal(jumpStep(r, V(0.1, 1.1, -0.3), 0.5, t), true, 'a 0.1 s frame, 35 cm: within 5 m/s (50 cm), no jump');
	// The face shell.
	t += f; assert.equal(jumpStep(r, V(0.1, 1.15, -0.25), 0.14, t), false, '14 cm from the eyes: Arriving');
	t += 1; assert.equal(jumpStep(r, V(0.1, 1.15, -0.25), 0.14, t), false, 'still in the face shell 1 s later: never fresh there');
	t += f; assert.equal(jumpStep(r, V(0.1, 1.15, -0.27), 0.16, t), false, 'just out of the shell: Arriving till consistent');
	t += 0.15; assert.equal(jumpStep(r, V(0.1, 1.15, -0.27), 0.16, t), true, 'out of it 0.15 s: fresh');
	t += f; assert.equal(jumpStep(r, V(0.1, 1.15, -0.27), null, t), true, 'no head this frame: the shell isn\'t checked');
	// Not seen, then seen elsewhere: no jump (a hand coming back into view).
	r.at = null; t += 2; assert.equal(jumpStep(r, V(-0.5, 0.9, 0.1), 0.6, t), true, 'reappearing far away after not being seen: no jump');
});

test('C5.3: a tool selected and taken by a grip in one frame is free (or pointing) → selecting → holding; a take not of the selected tool is still refused', () => {
	const held = { present: true, fresh: true, doing: ['holding'], holdsTool: true, main: true };
	assert.deepEqual(stepHand('free', { ...held, tookSelected: true }).broke, [], 'free: the tip arrived and the grip closed together');
	assert.deepEqual(stepHand('pointing', { ...held, tookSelected: true }).broke, [], 'pointing: the laser stands aside for a selecting tip');
	assert.deepEqual(stepHand('free', held).broke, ['free → holding'], 'no selection this frame: refused');
	assert.deepEqual(stepHand('aiming', { ...held, tookSelected: true }).broke, ['aiming → holding'], 'an aim never becomes a take');
});

test('freshness lives in the rulebook only: no module but js/interaction.js defines its numbers or steps', async () => {
	const fs = await import('node:fs'), path = await import('node:path');
	const dir = path.resolve(import.meta.dirname, '../js'), found = [];
	for (const f of fs.readdirSync(dir, { recursive: true })) {
		if (!f.endsWith('.js') || f === 'interaction.js') continue;
		const src = fs.readFileSync(path.join(dir, f), 'utf8');
		if (/\b(?:const|let|var|function)\s+(?:STALE|LOST|REST|REST_\w+|HAND_JUMP|staleStep|lostStep|restStep|restStirred|freshStale|freshLost|jumpStep|freshJump)\b/.test(src)) found.push(f);
	}
	assert.deepEqual(found, [], 'a freshness rule defined outside the rulebook');
});

test('the gate (§17 step 7): the first claim of a button stands, a later owner is refused, an unknown owner throws', () => {
	const c = { claim: { trigger: null, grip: null, a: null, b: null, stickPress: null } };
	assert.equal(ownerOf(c, 'trigger'), null);
	assert.ok(isFree(c, 'trigger'));
	assert.equal(claim(c, 'trigger', 'tool'), true, 'free: taken');
	assert.equal(ownerOf(c, 'trigger'), 'tool');
	assert.ok(holdsTool(c), 'its trigger is the tool\'s: the hand holds a tool');
	assert.equal(claim(c, 'trigger', 'tool'), true, 'already its own: still its own');
	assert.equal(claim(c, 'trigger', 'pause'), false, 'another owner\'s: refused (the pause leaves a held tool\'s trigger its own)');
	assert.equal(ownerOf(c, 'trigger'), 'tool', 'the refusal changes nothing');
	assert.ok(!isFree(c, 'trigger') && isFree(c, 'trigger', 'tool'));
	assert.equal(claim(c, 'grip', 'model'), true, 'each button on its own');
	assert.ok(!holdsTool({ claim: { trigger: 'pause' } }) && !holdsTool({ claim: {} }));
	assert.throws(() => claim(c, 'a', 'nobody'), /unknown owner/);
	assert.equal(ownerOf(c, 'a'), null, 'an unknown owner takes nothing');
	assert.ok(OWNERS.includes('tool') && OWNERS.includes('pause') && !OWNERS.includes('ui'), 'every part has its own name since 7(h): no \'ui\'');
});

test('the gate: a held tool is asked of the rulebook, never read from a source (7(a))', async () => {
	const fs = await import('node:fs'), path = await import('node:path');
	const dir = path.resolve(import.meta.dirname, '../js'), found = [];
	for (const f of fs.readdirSync(dir, { recursive: true })) {
		if (!f.endsWith('.js') || f === 'interaction.js') continue;
		const src = fs.readFileSync(path.join(dir, f), 'utf8');
		if (/claim\.\w+\s*[!=]==?\s*'tool'/.test(src)) found.push(`${f}: reads 'tool'`);
		if (f === 'xr-tools.js' && /\.claim\b(?!\()/.test(src.replace(/^\s*\/\/.*$/gm, ''))) found.push(`${f}: writes a source's owners itself`);
	}
	assert.deepEqual(found, [], 'the held tools go through the gate (holdsTool, claim)');
});

test('the gate\'s questions (7(b), 7(c)): a laser stands aside for a held tool or the fan; it is on the interface for the main hand\'s keys or the parts not yet moved', () => {
	const c = (trigger) => ({ claim: { trigger } });
	assert.ok(laserYields(c('tool')) && laserYields(c('fan')) && !laserYields(c('hand keys')) && !laserYields(c(null)));
	assert.ok(pointsAtInterface(c('hand keys')) && pointsAtInterface(c('card')) && !pointsAtInterface(c('pause')) && !pointsAtInterface(c('tool')) && !pointsAtInterface(c('fan')) && !pointsAtInterface(c(null)));
	assert.ok(OWNERS.includes('hand keys'));
	assert.ok(pointsAtInterface(c('key')) && !laserYields(c('key')), 'the door and level keys are the interface a laser points at (7(e))');
	assert.deepEqual(OWNERS.slice(0, 6), ['tool', 'card', 'hand keys', 'key', 'fan', 'model'], 'the owners in the ladder\'s order (§4: rungs 1-6)');
	assert.ok(!pointsAtInterface(c('model')) && !laserYields(c('model')), 'the model\'s grab is no interface and leaves the laser (7(f))');
});

test('the gate: the parts moved to it no longer write a source\'s owners themselves (7(a)-(h))', async () => {
	const fs = await import('node:fs'), path = await import('node:path');
	const src = (f) => fs.readFileSync(path.resolve(import.meta.dirname, '../js', f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
	const writes = (f, b) => new RegExp(`\\.claim\\.${b}\\s*=(?!=)`).test(src(f));
	assert.ok(!writes('keys.js', 'trigger'), 'the key pads claim through the gate');
	assert.ok(!writes('xr-ui.js', 'b'), '← Back held on B or Y claims through the gate');
	assert.ok(!writes('xr-ui.js', 'trigger') && !writes('xr-ui.js', 'grip'), 'the card claims through the gate (7(d))');
	assert.ok(!writes('tool-fan.js', 'grip') && !writes('tool-fan.js', 'trigger'), 'the fan claims through the gate');
	// 7(e): every key pad names its owner at the gate (no default 'ui'), the doors as 'key'; the fan's reach lock asks the rulebook, never a name.
	for (const f of fs.readdirSync(path.resolve(import.meta.dirname, '../js')).filter((n) => n.endsWith('.js'))) {
		for (const m of src(f).matchAll(/new KeyPad\(([^)]*)\)/g)) assert.equal(m[1].split(',').length, 4, `${f}: a key pad names its owner (${m[0]})`);
	}
	assert.match(src('dollhouse-doors.js'), /new KeyPad\([^)]*'key'\)/, 'the doors pad is the ladder\'s rung 4');
	assert.ok(!/'ui'/.test(src('keys.js')) && !/'ui'/.test(src('tool-fan.js')), 'no key pad or fan reads the owner \'ui\'');
	// 7(f): the model's grab (a grip, or a bare hand's closing fist: its grip, §12.3) starts only through the gate, as 'model'.
	for (const f of ['xr-dollhouse.js', 'dollhouse-aim.js', 'dollhouse-hold.js']) assert.ok(!/\.claim\.grip/.test(src(f)) && !/claimsFist/.test(src(f)), `${f}: the grab reads no grip owner itself`);
	assert.match(src('xr-dollhouse.js'), /claim\(c, 'grip', 'model', modelLive\)\) this\.startGrab\(c\)/, 'a controller\'s grip grabs only if the gate gives it to the model');
	assert.match(src('dollhouse-aim.js'), /claim\(c, 'grip', 'model', !busy\)\) \{ this\.cancelHandAim\(\); this\.startGrab\(c\)/, 'a closing bare hand grabs only if the gate gives it to the model');
	assert.ok(!/claimsFist|fistTaken/.test(src('tool-fan.js')), 'the fan claims a closing bare hand at the gate, as its grip');
	// 7(g): the teleport and the room aim ask the gate (rung 7: a trigger no one owns), and only a proved controller points.
	for (const f of ['xr-dollhouse.js', 'xr-walk.js', 'dollhouse-aim.js']) assert.ok(!/\.claim\.(trigger|grip)/.test(src(f)), `${f}: no owner read past the gate`);
	assert.ok(!writes('pause.js', 'trigger') && /claim\(c, 'trigger', 'pause'\)/.test(src('pause.js')), 'the pause claims every trigger through the gate (7(h))');
	// Step 7 done: no module but the rulebook and js/xr-input.js (which clears them each frame) writes a source's owners.
	for (const f of fs.readdirSync(path.resolve(import.meta.dirname, '../js'), { recursive: true }).filter((n) => n.endsWith('.js') && n !== 'interaction.js' && n !== 'xr-input.js'))
		assert.ok(!/\.claim\.(trigger|grip|a|b|stickPress)\s*=(?!=)/.test(src(f)), `${f}: writes a source's owner past the gate`);
	for (const f of ['xr-dollhouse.js', 'xr-walk.js', 'keys.js']) assert.ok(!/for \(const c of input\.active\(\)\) \{\s*(input\.setLaser|const show|if \(c === exclude)/.test(src(f)), `${f}: lasers loop over proved controllers (pointers())`);
});

test('freshness: a controller seen again proves itself real before it acts (§12.1, Arriving → Free; 7(g))', () => {
	const r = { ok: false };
	assert.equal(proofStep(r, true, 0, false), false, 'seen, still, nothing pressed: arriving');
	assert.equal(proofStep(r, true, PROOF.MOVE / 2, false), false, 'a jitter under the bare hand\'s rule: still arriving');
	assert.equal(proofStep(r, true, PROOF.MOVE * 2, false), true, 'moved: proved');
	assert.equal(proofStep(r, true, 0, false), true, 'proved stays proved while seen');
	assert.equal(proofStep(r, false, 1, true), false, 'out of sight or put down: absent');
	assert.equal(proofStep(r, true, 0, false), false, 'seen again: it proves itself anew');
	assert.equal(proofStep(r, true, 0, true), true, 'a button down or changed, or a stick pushed: proved at once');
	assert.ok(isFresh({ isController: true, proved: true }) && !isFresh({ isController: true, proved: false }), 'a controller: its proof');
	assert.ok(isFresh({ isHand: true, touch: { tracked: true } }) && !isFresh({ isHand: true, touch: { tracked: false } }) && !isFresh({}), 'a bare hand: tracked and live; nothing: never');
});
