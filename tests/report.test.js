// The report capture (js/report.js; docs/INTERACTION_RULES.md §16.3b, §17 step 4b): what Node can check without a GPU.
// (The picture itself, rendered from the headset's eye with every layer: the emulator, scripts/xr-test.js.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { Reporter, REPORT, REPORT_NOTE, reportZip, reportName, rulesState, reportBytes } from '../js/report.js';
import { logText } from '../js/dev-log.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Recorder } from '../js/record.js';

/** A pretend headset with two controllers (only what the reporter and the recorder read). */
function fakeXR() {
	const pad = () => ({ isController: true, lost: false, resting: false, state: { stickPress: false }, handedness: null, claim: {} });
	const L = Object.assign(pad(), { handedness: 'left' }), R = Object.assign(pad(), { handedness: 'right' });
	const felt = [], played = [];
	return { input: { controllers: [L, R] }, haptics: { play: (c, n) => felt.push([c.handedness, n]) }, sound: { play: (n) => played.push(n) }, soundLevel: 'all', felt, played, L, R,
		rules: null, devLog: null, areas: null, mode: 'dollhouse', mainHand: 'right', fan: null, tools: null, ui: null };
}

test('the thumbsticks: both pressed in together and held 1 s ask for one report, once per press; one stick, or a shorter hold, never does', () => {
	const xr = fakeXR(), r = new Reporter(xr), dt = 1 / 72;
	r.begin();
	xr.L.state.stickPress = true;
	for (let i = 0; i < 100; i++) r.update(dt);
	assert.ok(!r.pending && r.progress === 0, 'one stick pressed: nothing');
	xr.R.state.stickPress = true;
	for (let i = 0; i < 60; i++) r.update(dt);
	assert.ok(!r.pending && r.progress > 0.8 && r.progress < 1, `both, held 0.83 s: the ring fills (${r.progress.toFixed(2)}), no report yet`);
	xr.R.state.stickPress = false; r.update(dt);
	assert.ok(r.progress === 0, 'let go early: the ring empties');
	xr.R.state.stickPress = true;
	for (let i = 0; i < 73; i++) r.update(dt);
	assert.deepEqual(r.pending?.map((c) => c.handedness), ['left', 'right'], 'held 1 s: a report, asked by both hands');
	r.pending = null;
	for (let i = 0; i < 200; i++) r.update(dt);
	assert.ok(!r.pending, 'held on: still the one report (let go first)');
	xr.L.state.stickPress = false; r.update(dt); xr.L.state.stickPress = true;
	for (let i = 0; i < 73; i++) r.update(dt);
	assert.ok(r.pending, 'pressed again: another');
	xr.L.lost = true; r.pending = null; xr.L.state.stickPress = xr.R.state.stickPress = false; r.update(dt); xr.L.state.stickPress = xr.R.state.stickPress = true;
	for (let i = 0; i < 100; i++) r.update(dt);
	assert.ok(!r.pending, 'a controller out of sight never presses');
	assert.equal(REPORT.HOLD, 1);
});

test('a report\'s zip: picture.png, input.json (the last 60 s of the recording, packed until saved), rules.json, log.txt; named casawalk-report-<date-time>.zip; at most 10 kept', async () => {
	const xr = fakeXR();
	// A recording of 90 s of a pretend headset: the report takes its last 60 s.
	xr.camera = { matrix: { elements: Array.from({ length: 16 }, (_, i) => (i % 5 ? 0 : 1)) } };
	xr.viewerMatrix = () => null; xr.input = { controllers: [] }; xr.renderer = { xr: {} }; xr.pendingRecentre = false; xr.hidden = false;
	const rec = new Recorder(xr);
	rec.begin();
	for (let i = 0; i < 90 * 10; i++) rec.capture(0.1);
	const input = rec.last(REPORT.INPUT);
	assert.ok(input.frames.length === 601 && input.frames[0].at >= 30 - 1e-6 && input.frames[0] === rec.frames.at(-601), 'the last 60 s, its frames the recorder\'s own (nothing copied)');
	const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
	const report = { at: new Date(2026, 10, 28, 14, 5, 7), picture: new Blob([png], { type: 'image/png' }), input, rules: { mode: 'dollhouse', hands: [{ side: 'R', state: 'free' }] }, log: ['0.1 s  R absent → arriving', '0.2 s  R arriving → free'] };
	const files = unzipSync(new Uint8Array(await (await reportZip(report)).arrayBuffer()));
	assert.deepEqual(Object.keys(files).sort(), ['input.json', 'log.txt', 'picture.png', 'rules.json']);
	assert.deepEqual([...files['picture.png']], [...png], 'the picture as it was');
	const back = JSON.parse(strFromU8(files['input.json']));
	assert.ok(back.version === 1 && back.frames.length === 601 && back.seconds === 60, 'the input: a recording the replay reads (scripts/xr-replay.js)');
	assert.deepEqual(JSON.parse(strFromU8(files['rules.json'])), report.rules);
	assert.equal(strFromU8(files['log.txt']), report.log.join('\n'));
	assert.equal(reportName(report.at), 'casawalk-report-2026-11-28-14-05-07.zip');
	assert.equal(REPORT.KEEP, 10);
});

test('the rules\' state in a report: each hand\'s state, area and owner, every tool\'s place, the phase, the last refusals and breaches', () => {
	const xr = fakeXR();
	xr.rules = { t: 12.5, phase: () => 'normal', hands: [{ side: 'L', state: 'free', area: 'left', band: 'body', shell: 'touch', owner: null }, { side: 'R', state: 'holding', area: 'right', band: 'body', shell: 'touch', owner: 'tool' }],
		broken: Array.from({ length: 30 }, (_, i) => `${i} s  something`), breaches: [{ t: 3, id: 'I2', why: 'the marker 21 cm from the eyes', where: { step: 'a step' } }] };
	const slot = (name, held) => ({ name, held });
	xr.fan = { slots: [slot('marker', false), slot('camera', true), slot('meter', false)], mode: 'home', gliding: false, flight: null, selected: null };
	xr.tools = { held: { c: { handedness: 'right' }, mode: 'use' } };
	xr.ui = { wrist: { group: { visible: true }, mode: 'home', yielded: false, reach: false } };
	const s = rulesState(xr);
	assert.equal(s.phase, 'normal');
	assert.deepEqual(s.hands.map((h) => [h.side, h.state, h.area, h.owner]), [['L', 'free', 'left', null], ['R', 'holding', 'right', 'tool']]);
	assert.deepEqual(s.tools.map((t) => t.where), ['at home over the fan hand', 'in the right hand (use)', 'at home over the fan hand']);
	assert.ok(s.refusals.length === 20 && s.refusals[0] === '10 s  something', 'the last 20 refusals');
	assert.deepEqual(s.breaches, [{ t: 3, id: 'I2', why: 'the marker 21 cm from the eyes', where: { step: 'a step' } }]);
	assert.ok('keys' in s.ownership, 'who owns what (js/dev-log.js ownership)');
});

test('a report\'s memory: pictures and input counted (shared frames once); past 60 MB a new report is refused with a calm note, never one dropped', async () => {
	const frame = (n) => ({ data: new Float32Array(n), at: 0 });
	const shared = [frame(1000), frame(1000)];
	const a = { picture: new Blob([new Uint8Array(5000)]), input: { frames: shared } }, b = { picture: new Blob([new Uint8Array(3000)]), input: { frames: [shared[1], frame(500)] } };
	assert.equal(reportBytes([a, b]), 5000 + 3000 + 4000 + 4000 + 2000 + 3 * 120, 'the pictures, and each frame once');
	assert.equal(reportBytes([{ picture: null, input: null }]), 0, 'a downloaded report holds nothing');
	assert.ok(REPORT.BYTES === 60 * 2 ** 20 && REPORT.KEEP === 10);
	const xr = fakeXR(), r = new Reporter(xr);
	r.begin();
	r.reports = [{ picture: { size: REPORT.BYTES }, input: null }];
	r.pending = [xr.R];
	assert.equal(await r.capture(), null, 'full: refused');
	assert.ok(r.reports.length === 1 && r.note === REPORT_NOTE.full && xr.felt.length === 0, 'the one kept stays; the note asks to download some first; no pulse, no click');
	for (let i = 0; i < 73 * 3; i++) r.update(1 / 72);
	assert.equal(r.note, null, 'the note goes after 3 s');
});

test('the log keeps a warning\'s own words and an Error\'s message, never its other arguments (no file name can reach a report)', () => {
	assert.equal(logText(['Model failed', new Error('could not read')]), 'Model failed: could not read');
	assert.equal(logText(['Model failed', 'chair.obj', { name: 'kitchen.sh3d' }]), 'Model failed');
	assert.equal(logText([new Error('boom'), 'extra']), 'boom');
	assert.equal(logText([{ file: 'home.sh3d' }]), '(not text)');
	// Vendored code quotes what it names, which can be text from inside a model (the Tester, on d685a4d): the quoted run goes.
	assert.equal(logText(['Model failed', new Error('Failed to load buffer "Private folder/kitchen.bin"')]), 'Model failed: Failed to load buffer "…"');
	assert.equal(logText([new Error('THREE.GLTFLoader: Failed to load buffer “kitchen.bin” (and "more.bin")')]), 'THREE.GLTFLoader: Failed to load buffer "…" (and "…")');
	const src = fs.readFileSync(new URL('../js/sh3d.js', import.meta.url), 'utf8');
	assert.ok(!/console\.warn\('Model failed', piece\.model/.test(src), 'the failed model\'s warning names no entry');
});

test('no error message carries a path or a file\'s name (an Error\'s message reaches the log): every Error built in js/, and a missing zip entry', async () => {
	// Every `new Error(…)` / `new UserError(…)` / `new LinkError(…)` built from a template: none interpolates a path, name, file, entry, folder or link.
	const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []);
	const bad = [];
	for (const f of files(fileURLToPath(new URL('../js', import.meta.url)))) {
		for (const m of fs.readFileSync(f, 'utf8').matchAll(/new (?:\w*Error)\(`([^`]*)`/g)) {
			for (const [, expr] of m[1].matchAll(/\$\{([^}]*)\}/g)) if (/path|name|file|entry|folder|dir\b|url|href|label/i.test(expr)) bad.push(`${path.basename(f)}: ${m[0].slice(0, 80)}`);
		}
	}
	assert.deepEqual(bad, []);
	// formats.js's own: an entry the archive lacks names nothing.
	const { loadModelEntry } = await import('../js/formats.js');
	await assert.rejects(loadModelEntry({ get: () => undefined }, 'Private folder/kitchen.obj'), (e) => !/Private|kitchen/.test(e.message));
	// End to end, the way it reaches the log: the example home built with every furniture entry missing (under a
	// private-looking folder), sh3d.js's "Model failed" warning, through the log's own text (logText).
	const { parseHome, buildHome } = await import('../js/sh3d.js');
	const entries = unzipSync(new Uint8Array(fs.readFileSync(fileURLToPath(new URL('../examples/example-home.sh3d', import.meta.url)))));
	const home = parseHome(new TextDecoder().decode(entries['Home.xml']));
	const warned = [], warn = console.warn;
	console.warn = (...args) => warned.push(logText(args));
	try { await buildHome(home, { loadModel: (ref) => loadModelEntry({ get: () => undefined }, `Private folder/${ref}`) }); } finally { console.warn = warn; }
	assert.ok(warned.some((l) => /^Model failed: /.test(l)), `the failure is logged: ${warned[0]}`);
	assert.ok(warned.every((l) => !/Private/.test(l) && !home.pieces.some((p) => p.model && l.includes(p.model))), `no path or entry name in the log: ${[...new Set(warned)].join(' | ')}`);
});

test('a normal session never loads report.js: nothing the page imports statically reaches it (it loads only with ?record, ?rules or ?test, or on a Download)', () => {
	const root = path.resolve(import.meta.dirname, '..'), seen = new Set();
	const walk = (file) => {
		if (seen.has(file)) return;
		seen.add(file);
		const src = fs.readFileSync(file, 'utf8');
		for (const m of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'(\.{1,2}\/[^']+)'|^\s*import\s+'(\.{1,2}\/[^']+)'/gm)) walk(path.resolve(path.dirname(file), m[1] ?? m[2]));
	};
	walk(path.join(root, 'js/main.js'));
	assert.ok(seen.size > 30, `the walk reached the page's modules (${seen.size})`);
	assert.ok(!seen.has(path.join(root, 'js/report.js')), 'report.js is not in the static import graph');
});

test('build 326\'s B7: the switch shows (on the page and at Enter VR), the hold shows as it fills, and a report says it was kept', async () => {
	const { devNote } = await import('../js/dev.js');
	assert.deepEqual(devNote({}), [], 'no switch: nothing on the page');
	const rec = devNote({ record: true });
	assert.ok(rec[0] === 'Recording on (?record)' && rec.some((l) => /both thumbsticks/.test(l)) && rec.some((l) => /files card/.test(l)), rec.join(' | '));
	assert.ok(devNote({ rules: true })[0] === 'Rules on (?rules)' && devNote({ log: true }).length === 1, 'the log alone: no report to make');
	assert.ok(/^Recording on/.test(REPORT_NOTE.on({ record: true })) && /^Rules on/.test(REPORT_NOTE.on({ rules: true })));
	const { DEV } = await import('../js/dev.js');
	const xr = fakeXR(), quiet = new Reporter(xr), dt = 1 / 72;
	quiet.begin();
	assert.ok(!quiet.speaks && quiet.note === null, 'no switch the person set (the tests\' ?test): nothing said');
	DEV.record = true;
	let r;
	try { r = new Reporter(xr); r.begin(); } finally { DEV.record = false; }
	assert.ok(r.speaks && /^Recording on/.test(r.note) && r.noteFor === REPORT.NOTE_ON, 'Enter VR with ?record: the switch is said');
	xr.L.state.stickPress = xr.R.state.stickPress = true;
	for (let i = 0; i < 36; i++) r.update(dt);
	assert.match(r.note, /^Report: keep holding ●+○+$/, 'half held: the hold shows');
	xr.R.state.stickPress = false; r.update(dt);
	assert.equal(r.note, null, 'let go early: the note goes');
	assert.equal(REPORT_NOTE.kept(3), 'Report kept (3)');
});
