// The report capture (docs/INTERACTION_RULES.md §16.3b, §17 step 4b), for
// development only (?record or ?rules, js/dev.js): a deliberate act in the
// headset keeps one report of this moment, for a bug report.
//
// The act, held REPORT.HOLD with a ring: the Report key over the main hand's
// keys (any input; js/wrist-menu.js, shown with the switch on), or both
// thumbsticks pressed in together (controllers: stick presses are never
// claimed by anything else). The confirmation: a short pulse on the hand
// that pressed and a quiet click; no flash and no card, so the report never
// changes what it records.
//
// One report holds:
// - picture: exactly what the left eye saw this frame, every layer included
//   (the home, hands, tools, keys, cards, lasers, the overlay: the opposite
//   of the photo's rule), at the eye's own resolution (Quest 2: about
//   1832 x 1920), as a PNG. One extra render: a brief hitch is accepted in
//   development. Passthrough and the Quest's own layers (the boundary, its
//   menu) can't be captured: a web page never sees them.
// - input: the last REPORT.INPUT seconds of the recording (js/record.js),
//   packed, its frames shared with the recorder (nothing copied).
// - rules: the rulebook's watch now (rulesState): each hand's state, area,
//   band, shell and owner, every tool's place, the phase, the last refusals
//   and invariant breaches.
// - log: the session's log so far.
// At most REPORT.KEEP are kept for the session (the oldest goes first, and a
// short note says so), and at most REPORT.BYTES of pictures and input (counted
// as the recorder counts its frames): past that a new report is refused, with
// a short, calm note to leave VR and download some first. None is ever
// dropped silently. After
// leaving VR the page lists them (js/page/session-log.js), each saved as one
// zip (reportZip): picture.png, input.json, rules.json, log.txt.
//
// Privacy: poses, buttons and our own rendered frame only: no camera image,
// no file content. The picture shows the home as drawn.

import * as THREE from 'three';
import { zipSync, strToU8 } from 'fflate';
import { renderView } from './photo.js';
import { fileParts, FRAME_OVER } from './record.js';
import { ownership } from './dev-log.js';
import { REPORT_HOLD, DEV } from './dev.js';
import { Label } from './panel.js';

export const REPORT = { HOLD: REPORT_HOLD, KEEP: 10, INPUT: 60, BYTES: 60 * 2 ** 20, NOTE: 3, NOTE_ON: 6, EYE: [1832, 1920] }; // (s held; reports kept; seconds of input; the most kept, pictures and input (a Quest 2's picture is a few MB, a minute of bare hands about 9 MB: five to ten reports); the note's seconds; the eye's size when the session gives none: a Quest 2's)
export const REPORT_NOTE = { full: 'Reports full: leave VR and download some first', oldest: 'Report kept: the oldest of 10 went', kept: (n) => `Report kept (${n})`, holding: (k) => `Report: keep holding ${'●'.repeat(Math.round(k * 5))}${'○'.repeat(5 - Math.round(k * 5))}`,
	on: (flags) => `${flags.record ? 'Recording on' : 'Rules on'} · hold both sticks in 1 s: a report` }; // (build 326's B7: the switch shows, and so does the hold)

/** The memory reports hold (bytes): their pictures, and their input's frames counted once each (reports share the recorder's frames). */
export function reportBytes(reports) {
	const frames = new Set();
	let bytes = 0;
	for (const r of reports) {
		bytes += r.picture?.size ?? 0;
		for (const f of r.input?.frames ?? []) frames.add(f);
	}
	for (const f of frames) bytes += f.data.byteLength + FRAME_OVER;
	return bytes;
}

export class Reporter {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.reports = []; // { at (Date), picture (PNG Blob), input (packed: js/record.js), rules, log, view }
		this.held = 0; // both thumbsticks held in (s)
		this.done = false; // (a held press made its report: nothing more until let go)
		this.pending = null; // the inputs that asked, for this frame's end: capture()
		this.busy = false;
		this.label = null; // (the short note: made on first use)
		this.noteFor = 0; // (its seconds left)
		this.speaks = DEV.record || DEV.rules; // (the switch, the hold and a kept report are said only to someone who set ?record or ?rules, never in the tests' ?test: build 326's B7)
	}

	/** Enter VR: a new session's reports. */
	begin() { this.reports = []; this.held = 0; this.done = false; this.pending = null; this.say(this.speaks ? REPORT_NOTE.on(DEV) : null, REPORT.NOTE_ON); } // (the switch is on: said at every Enter VR, build 326's B7)

	/** Leaving VR: the reports stay, for the page. */
	end() { this.held = 0; this.done = false; this.pending = null; this.say(null); }

	/** A short note low in the view for REPORT.NOTE seconds (null: hidden). Development only; never in photos. */
	say(text, seconds = REPORT.NOTE) {
		const xr = this.xr;
		if (text && !this.label && xr.camera?.add) {
			this.label = new Label({ height: 0.02 });
			this.label.mesh.name = 'report-note';
			this.label.mesh.position.set(0, -0.12, -0.6);
			xr.camera.add(this.label.mesh);
			xr.hideFromPhotos?.('dev', this.label.mesh);
		}
		this.note = text;
		this.noteFor = text ? seconds : 0;
		if (this.label) { if (text) this.label.set(text); this.label.mesh.visible = !!text; }
	}

	/** Once a frame: both thumbsticks pressed in together and held REPORT.HOLD ask for a report, once per press. */
	update(dt) {
		if (this.noteFor > 0 && (this.noteFor -= dt) <= 0) this.say(null);
		const pads = this.xr.input.controllers.filter((c) => c.isController && !c.lost && !c.resting);
		if (!(pads.length === 2 && pads.every((c) => c.state.stickPress))) { if (this.held > 0 && !this.done && this.note?.startsWith('Report: keep')) this.say(null); this.held = 0; this.done = false; return; }
		if (this.done) return;
		this.held += dt;
		if (this.held >= REPORT.HOLD) { this.done = true; this.request(pads); }
		else if (this.speaks) this.say(REPORT_NOTE.holding(this.progress)); // (the hold shows as it fills: build 326's B7)
	}

	/** The sticks' hold, 0..1 (the Report key's ring shows it). */
	get progress() { return this.done ? 0 : Math.min(1, this.held / REPORT.HOLD); }

	/** A report of this frame, asked by inputs `by` (a list): made at the frame's end (js/xr.js), never two at once. */
	request(by) { if (!this.busy) this.pending = by; }

	/** The report of this frame (js/xr.js, after everything this frame has moved). */
	async capture() {
		const xr = this.xr, by = this.pending ?? [];
		this.pending = null;
		if (this.busy) return null;
		if (reportBytes(this.reports) >= REPORT.BYTES) { this.say(REPORT_NOTE.full); return null; } // (refused, never one dropped to make room)
		this.busy = true;
		let report = null;
		try {
			const at = new Date(), eye = xr.renderer.xr.getCamera?.()?.cameras?.[0] ?? xr.camera, vp = eye.viewport;
			const width = Math.round(vp?.z || REPORT.EYE[0]), height = Math.round(vp?.w || REPORT.EYE[1]);
			const camera = eyeCamera(eye);
			const rules = rulesState(xr), log = [...(xr.devLog?.all ?? xr.rules?.log ?? [])], input = xr.recorder?.last(REPORT.INPUT) ?? null;
			for (const c of by) if (c?.isController) xr.haptics?.play(c, 'report');
			if (xr.soundLevel !== 'off') xr.sound?.play('report');
			if (this.label) this.label.mesh.visible = false; // (the report's own note is never in its picture: it records what was there before the act)
			const canvas = await renderView(xr.renderer, xr.scene, camera, width, height);
			const picture = await new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('The report\'s picture could not be encoded'))), 'image/png'));
			report = { at, picture, input, rules, log, view: { width, height, projection: [...camera.projectionMatrix.elements], world: [...camera.matrixWorld.elements], layers: camera.layers.mask } };
			this.reports.push(report);
			if (this.reports.length > REPORT.KEEP) { this.reports.shift(); this.say(REPORT_NOTE.oldest); }
			else if (this.speaks) this.say(REPORT_NOTE.kept(this.reports.length));
		} catch (e) {
			console.warn('Report failed', e);
		} finally {
			this.busy = false;
		}
		return report;
	}
}

/** A camera that sees exactly what `eye` (the headset's left eye, as three.js drew it) saw: its pose, projection and layers, kept as they are. */
export function eyeCamera(eye) {
	const c = new THREE.PerspectiveCamera();
	c.matrixAutoUpdate = false;
	c.matrixWorldAutoUpdate = false; // (three.js would otherwise rebuild the pose from position and rotation)
	c.matrixWorld.copy(eye.matrixWorld);
	c.matrixWorldInverse.copy(eye.matrixWorld).invert();
	c.projectionMatrix.copy(eye.projectionMatrix);
	c.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
	c.layers.mask = eye.layers.mask; // (the eye's own layer and the interface: everything the headset showed)
	return c;
}

/** The rulebook's watch now, as plain data (rules.json). */
export function rulesState(xr) {
	const r = xr.rules, fan = xr.fan, held = xr.tools?.held;
	const where = (s) => (s.held ? `in the ${held?.c?.handedness ?? '?'} hand (${held?.mode ?? '?'})` : fan.flight ? 'flying (the main-hand switch)' : fan.gliding ? 'gliding' : fan.mode === 'edge' ? 'waiting at the centre\'s edge' : 'at home over the fan hand');
	return {
		mode: xr.mode, phase: r?.phase?.() ?? null, frameTime: r?.t ?? null, mainHand: xr.mainHand,
		hands: (r?.hands ?? []).map((h) => ({ side: h.side, state: h.state, area: h.area, band: h.band, shell: h.shell, owner: h.owner })),
		ownership: ownership(xr),
		tools: fan ? fan.slots.map((s) => ({ tool: s.name, where: where(s), selected: fan.selected?.slot === s })) : [],
		refusals: (r?.broken ?? []).slice(-20),
		breaches: (r?.breaches ?? []).slice(-10).map((b) => ({ t: b.t, id: b.id, why: b.why, where: b.where ?? null })),
		watchdogs: [], // (§17 step 9)
	};
}

/** A report's file name: casawalk-report-2026-11-28-14-05-07.zip. */
export function reportName(date) {
	const p = (n) => String(n).padStart(2, '0');
	return `casawalk-report-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}.zip`;
}

/** A report as one zip (fflate, vendored): picture.png (stored as is), input.json, rules.json, log.txt. */
export async function reportZip(report) {
	const png = new Uint8Array(await report.picture.arrayBuffer());
	const input = report.input ? fileParts(report.input).join('') : 'null';
	const files = {
		'picture.png': [png, { level: 0 }],
		'input.json': strToU8(input),
		'rules.json': strToU8(JSON.stringify(report.rules, null, 1)),
		'log.txt': strToU8(report.log.join('\n')),
	};
	return new Blob([zipSync(files)], { type: 'application/zip' });
}
