// The "feel" kit: tweens, vibration patterns and synthesised sounds
// (js/tween.js, js/haptics.js, js/sound.js). The parts that need a browser
// (playing sound, real vibration) are checked in scripts/xr-test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ease, arcPoint, Tweens, FEEDBACK_MAX } from '../js/tween.js';
import { PATTERNS, BUZZ, Haptics } from '../js/haptics.js';
import { RECIPES, LEVELS, envelopeAt, recipeLength, Sound, NOTICE_GAP } from '../js/sound.js';

test('easing curves start at 0 and end exactly at 1', () => {
	for (const [name, f] of Object.entries(ease)) {
		assert.equal(f(0), 0, name);
		assert.equal(f(1), 1, name);
	}
	assert.ok(ease.out(0.5) > 0.5 && Math.abs(ease.inOut(0.5) - 0.5) < 1e-12);
});

test('the smooth ease starts and stops without a jolt (the glide home, build 120)', () => {
	const h = 1e-4, slope = (t) => (ease.smooth(t + h) - ease.smooth(t)) / h;
	assert.ok(slope(0) < 1e-6 && slope(1 - h) < 1e-6, 'no speed at either end');
	assert.ok(Math.abs(ease.smooth(0.5) - 0.5) < 1e-12 && slope(0.5) > 1.8, 'fastest in the middle');
});

test('motion longer than the feedback cap is marked long (the 1.6 s glide home ran 0.3 s in build 120)', async () => {
	const fs = await import('node:fs');
	const src = fs.readFileSync(new URL('../js/dollhouse-hold.js', import.meta.url), 'utf8');
	for (const name of ['RETURN_GLIDE']) { // (PLINTH_MOVE went with the second plinth height, 26 Nov 2026)
		const value = Number(src.match(new RegExp(`${name} = ([0-9.]+)`))[1]);
		assert.ok(value > FEEDBACK_MAX, name);
		assert.match(src, new RegExp(`duration: ${name},[^\\n]*long: true`), `${name} is long`);
	}
});

test('the spring overshoots a little, then settles', () => {
	let peak = 0;
	for (let t = 0; t <= 1; t += 0.001) peak = Math.max(peak, ease.spring(t));
	assert.ok(peak > 1.03 && peak < 1.12, `overshoot ${((peak - 1) * 100).toFixed(1)}%`);
	assert.ok(Math.abs(ease.spring(0.95) - 1) < 0.01, 'settled before the end');
});

test('an arc rises by its lift in the middle and ends where it should', () => {
	const a = new THREE.Vector3(0, 1, 0), b = new THREE.Vector3(1, 1, 0), out = new THREE.Vector3();
	assert.deepEqual(arcPoint(a, b, 0.1, 0, out).toArray(), [0, 1, 0]);
	assert.ok(arcPoint(a, b, 0.1, 1, out).distanceTo(b) < 1e-12);
	const mid = arcPoint(a, b, 0.1, 0.5, out);
	assert.ok(Math.abs(mid.y - 1.1) < 1e-12 && Math.abs(mid.x - 0.5) < 1e-12);
});

test('tweens run on the frame clock, are capped short, and end once', () => {
	const tw = new Tweens();
	const seen = [];
	let done = 0;
	tw.start({ duration: 2, step: (k) => seen.push(k), done: () => done++ });
	assert.deepEqual(seen, [0], 'the first step is at once');
	let t = 0;
	while (tw.running && t < 5) { tw.update(1 / 72); t += 1 / 72; }
	assert.ok(Math.abs(t - FEEDBACK_MAX) < 1 / 72 + 1e-9, `feedback motion is capped at ${FEEDBACK_MAX} s (took ${t.toFixed(3)} s)`);
	assert.equal(done, 1);
	assert.equal(seen.at(-1), 1);
	for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], 'ease.out never goes back');
	// A long one (the first-time introduction) keeps its length.
	tw.start({ duration: 2, long: true });
	for (let i = 0; i < 72; i++) tw.update(1 / 72);
	assert.equal(tw.running, 1);
	// Stopped: no done (unless finished on purpose); a tween started from done runs next frame.
	tw.clear();
	let chained = 0;
	const a = tw.start({ duration: 0.1, done: () => tw.start({ duration: 0.1, done: () => chained++ }) });
	const b = tw.start({ duration: 0.2, done: () => { throw new Error('stopped tweens never finish'); } });
	tw.stop(b);
	for (let i = 0; i < 30; i++) tw.update(0.02);
	assert.equal(chained, 1);
	assert.equal(tw.running, 0);
	let finished = 0;
	const c = tw.start({ duration: 0.2, step: (k) => { if (k === 1) finished++; }, done: () => finished++ });
	tw.stop(c, { finish: true });
	assert.equal(finished, 2);
	assert.ok(a);
	// A callback may stop another tween, or clear them all, mid-frame.
	const steps = { x: 0, y: 0 };
	const y = tw.start({ duration: 0.2, step: () => steps.y++ });
	tw.start({ duration: 0.2, step: (k) => { steps.x++; if (k > 0) tw.stop(y); } });
	tw.start({ duration: 0.2, step: (k) => { if (k > 0.5) tw.clear(); } });
	assert.doesNotThrow(() => { for (let i = 0; i < 20; i++) tw.update(0.02); });
	assert.equal(steps.y, 2, 'stepped once at the start and once in the first frame, never twice in a frame');
	assert.equal(tw.running, 0);
});

test('vibration patterns are short and gentle, one per meaning', () => {
	assert.deepEqual(Object.keys(PATTERNS).sort(), ['click', 'close', 'deny', 'putBack', 'report', 'shutter', 'take', 'tick']); // (report: development, js/report.js; take, putBack: build 326's D10)
	// Build 326's D10: the take is the strongest pattern and one squeeze (its second pulse starts inside the first); putting back, a soft falling pair.
	const peak = (n) => Math.max(...PATTERNS[n].map((p) => p.strength));
	assert.ok(Object.keys(PATTERNS).every((n) => n === 'take' || peak(n) < peak('take')), 'the take: the strongest');
	assert.ok(PATTERNS.take[1].at * 1000 < PATTERNS.take[0].ms, 'one squeeze: the second pulse starts inside the first');
	assert.ok(PATTERNS.putBack[1].strength < PATTERNS.putBack[0].strength && peak('putBack') < peak('click'), 'put back: falling, softer than a click');
	for (const [name, pulses] of Object.entries(PATTERNS)) {
		for (const p of pulses) {
			assert.ok(p.strength > 0 && p.strength <= 1 && p.ms > 0 && p.ms <= 60 && p.at >= 0 && p.at < 0.3, name);
		}
	}
	assert.ok(PATTERNS.tick[0].strength < PATTERNS.click[0].strength, 'a tick is lighter than a click');
	assert.ok(BUZZ.strength < PATTERNS.tick[0].strength && BUZZ.every * 1000 < BUZZ.ms, 'the drawing buzz is faint and continuous');
});

test('Haptics plays patterns on the frame clock, and only on controllers that can vibrate', () => {
	const pulses = [];
	const c = { source: { gamepad: { hapticActuators: [{ pulse: (s, ms) => { pulses.push([s, ms]); return Promise.resolve(true); } }] } } };
	const h = new Haptics();
	h.play(c, 'shutter');
	assert.deepEqual(pulses, [[0.6, 18]]);
	h.update(0.02); // (the frame it was played in: its time doesn't count)
	h.update(0.03);
	assert.equal(pulses.length, 1);
	h.update(0.04);
	assert.deepEqual(pulses, [[0.6, 18], [0.35, 25]], 'the second knock 60 ms after the first');
	pulses.length = 0;
	h.buzz(c, true);
	for (let i = 0; i < 10; i++) h.update(0.02); // 0.2 s
	assert.ok(pulses.length >= 4 && pulses.length <= 6 && pulses.every(([s]) => s === BUZZ.strength), `${pulses.length} buzz pulses`);
	h.buzz(c, false);
	pulses.length = 0;
	h.update(0.1);
	assert.equal(pulses.length, 0);
	// No motor, a dropped controller, a motor that throws: silently nothing.
	assert.doesNotThrow(() => { h.play({}, 'click'); h.play({ source: null }, 'tick'); h.play({ source: { gamepad: { hapticActuators: [{ pulse() { throw new Error('gone'); } }] } } }, 'click'); });
	h.play(c, 'shutter');
	h.stop();
	h.update(1);
	assert.equal(pulses.length, 1, 'stop() drops the rest of a pattern');
});

test('sound recipes: short, never clipping, envelopes that start and end silent', () => {
	assert.deepEqual(Object.keys(RECIPES).sort(), ['aim', 'arrive', 'beep', 'close', 'deny', 'dive', 'drift', 'grab', 'open', 'portal', 'press', 'release', 'report', 'settle', 'shutter', 'squeak', 'step', 'surface', 'tick', 'whoosh']);
	// Build 326's D8: the main-hand switch's drift is a soft, long breath (about 8 dB under the whoosh, no sharp start); the meter's beep 0.22.
	const top = (n) => Math.max(...RECIPES[n].layers.flatMap((l) => l.env.map((e) => e[1])));
	assert.ok(top('arrive') <= 0.07 + 1e-9 && top('arrive') < top('press') / 2, `the tools arriving (D11a): the quietest event sound (${top('arrive')})`);
	assert.ok(top('drift') <= 0.13 + 1e-9 && top('drift') < top('whoosh') / 2.5 && RECIPES.drift.layers[0].env[1][0] >= 0.5, 'the drift: quiet, slow to rise');
	assert.equal(top('beep'), 0.22, 'the beep: slightly quieter (0.32 before)');
	for (const [name, r] of Object.entries(RECIPES)) {
		const len = recipeLength(r);
		const max = name === 'dive' ? 1.7 : name === 'drift' ? 1.8 : FEEDBACK_MAX; // (the dive is as long as the slow growth stepping inside, 1.3 s and the fade; the drift, the main-hand switch's breath of wind, 1.8 s: build 326's D8)
		assert.ok(len > 0.01 && len <= max + 0.01, `${name}: ${len} s`);
		let peaks = 0;
		for (const l of r.layers) {
			const e = l.env;
			assert.deepEqual([e[0][0], e[0][1], e.at(-1)[1]], [0, 0, 0], `${name}: starts at 0 and ends silent`);
			for (let i = 1; i < e.length; i++) assert.ok(e[i][0] > e[i - 1][0], `${name}: times increase`);
			for (const [, v] of e) assert.ok(v >= 0 && v <= 1, name);
			peaks += Math.max(...e.map(([, v]) => v));
			const hz = [].concat(l.noise ? (l.band ?? []) : l.hz);
			for (const f of hz) assert.ok(f >= 40 && f <= 12000, `${name}: ${f} Hz`);
			assert.ok(l.noise || ['sine', 'triangle', 'square', 'sawtooth'].includes(l.tone), name);
		}
		assert.ok(peaks <= 1, `${name}: layers together stay below full scale (${peaks})`);
	}
	assert.equal(envelopeAt([[0, 0], [0.1, 1], [0.2, 0]], 0.05), 0.5);
	assert.equal(envelopeAt([[0, 0], [0.1, 1], [0.2, 0]], 0.3), 0);
	assert.deepEqual(LEVELS, ['off', 'effects', 'all']);
});

test('Sound can be made without a browser and does nothing until unlocked', () => {
	const s = new Sound();
	assert.doesNotThrow(() => { s.play('tick'); s.update(1); s.suspend(); s.setLevel('effects'); s.unlock(); });
	assert.equal(s.ctx, null, 'no audio context in Node');
	assert.equal(s.level, 'effects');
	s.setLevel('loud');
	assert.equal(s.level, 'all', 'an unknown level is the default');
});

test('the user\'s D4 (build 345): a notice at most once per meaning every NOTICE_GAP (1.5 s), the first at once, the others dropped; other meanings unaffected', () => {
	const s = new Sound();
	assert.ok(NOTICE_GAP >= 1 && NOTICE_GAP <= 2, 'the user said 1-2 s');
	let n = 0;
	for (let i = 0; i < 4 * 72; i++) { if (s.notice('arc-place')) n++; s.update(1 / 72); } // (asked every frame for 4 s)
	assert.equal(n, 3, 'at 0, 1.5 and 3.0 s');
	assert.ok(s.notice('touch'), 'another meaning sounds at once');
});

test('build 345\'s D8: the marker\'s dot on surfaces is 1.0° across as seen at every distance, never under 8 mm in the world; ink at 85%, a white rim (its outer 12%) at 70%', async () => {
	const { aimDotRadius, DOT } = await import('../js/marker-tool.js');
	assert.deepEqual(DOT, { DEG: 1.0, INK: 0.85, RIM: 0.12, RIM_OPACITY: 0.7 });
	for (const d of [0.5, 1, 2, 4, 8]) {
		const deg = THREE.MathUtils.radToDeg(2 * Math.atan(aimDotRadius(d) / d));
		assert.ok(Math.abs(deg - 1.0) < 0.1, `${d} m: ${deg.toFixed(2)}° across`);
	}
	assert.equal(aimDotRadius(0.3) * 2, 0.008, 'at 0.3 m: 8 mm, its least');
});

test('build 345\'s D4, the scan: every tick (a sound or a vibration) in the app goes through notice(meaning) or is marked as an answer or a state; notice() knows only its five meanings', async () => {
	const fs = await import('node:fs'), path = await import('node:path');
	const { NOTICES } = await import('../js/sound.js');
	assert.deepEqual(NOTICES, ['arc-place', 'touch', 'touch-off', 'tool-touch', 'tool-on']);
	assert.throws(() => new Sound().notice('a press'), /not a notice/, 'an answer is never a notice');
	const dir = path.resolve(import.meta.dirname, '../js'), bad = [];
	const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith('.js') && !['sound.js', 'haptics.js'].includes(f.name)) scan(p); } };
	const scan = (p) => {
		const lines = fs.readFileSync(p, 'utf8').split('\n');
		lines.forEach((l, i) => {
			if (!/(play|feel)\([^)]*'tick'/.test(l)) return;
			const near = lines.slice(Math.max(0, i - 2), i + 1).join('\n');
			if (/\bnotice\b/.test(near) || /\/\/.*\b(an answer|a state)\b/.test(l)) return;
			bad.push(`${path.relative(dir, p)}:${i + 1}`);
		});
	};
	walk(dir);
	assert.deepEqual(bad, [], 'each tick: a notice, or marked "(an answer" or "(a state"');
});

test('build 345\'s E1: the meter\'s beam is never drawn within 15 cm of the eyes: starting by the face it begins where it leaves that sphere; crossing it further on, it is drawn from where it leaves to the dot; ending inside, it stops where it enters (and its dot is not drawn)', async () => {
	const { beamOutside, EYE_CLEAR } = await import('../js/laser-meter.js');
	assert.equal(EYE_CLEAR, 0.15);
	const V = THREE.Vector3, head = new V(0, 1.6, 0), r = EYE_CLEAR;
	assert.deepEqual(beamOutside(new V(0.4, 1.2, -0.4), new V(0, 0, -1), 5, head, r), { from: 0, to: 5 }, 'pointing away from the face: all of it');
	const a = beamOutside(new V(-0.1, 1.6, -0.05), new V(1, 0, 0), 3, head, r);
	assert.ok(a && a.from > 0.2 && a.to === 3, `the meter by the face, pointing across it: from where it leaves the sphere (${a?.from.toFixed(3)} m)`);
	const b = beamOutside(new V(0, 1.6, -0.5), new V(0, 0, 1), 0.55, head, r);
	assert.ok(b && b.from === 0 && Math.abs(b.to - (0.5 - r)) < 1e-9, `pointed back at the face, its dot within 15 cm: it stops ${r * 100} cm short of it (${b?.to.toFixed(3)} m)`);
	const across = beamOutside(new V(-0.3, 1.6, -0.1), new V(1, 0, 0), 4, head, r);
	assert.ok(across && Math.abs(across.from - (0.3 + Math.sqrt(r * r - 0.01))) < 1e-9 && across.to === 4, `pointed across in front of the face at a far wall: drawn from where it leaves the sphere to the dot (${across?.from.toFixed(3)}-${across?.to} m; the Tester's review)`);
	assert.equal(beamOutside(new V(0, 1.6, -0.05), new V(0, 0, 1), 0.1, head, r), null, 'all of it inside: none');
});
