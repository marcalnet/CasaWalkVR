// The headset's log card, for development only (?log or ?rules on the page URL, js/dev.js;
// the architecture re-score's debugging aids, 27 Nov 2026): a small card low
// on the left of your view, the last LINES things that happened, newest at the
// bottom, so a voice note can say "it said ...":
//   - every warning and error the page writes (console.warn and console.error,
//     passed on as before);
//   - every change of who owns a controller's button (its per-frame claims:
//     "R trigger: — → ui"), of a hand's area ("L area: left → centre") and of
//     the main hand's keys ("keys: over the hand → waiting at the edge",
//     "keys making room: — → a live key behind").
// Each line starts with the seconds since Enter VR. Never in photos, never
// shown to users. The snapshot and its comparison are pure (Node-testable).

import * as THREE from 'three';
import { canvasTexture } from './canvas-card.js';
import { FONT } from './theme.js';

export const LOG = { ALL: 5000, LINES: 8, W: 1024, LINE_PX: 30, WIDTH: 0.26, AT: [-0.17, -0.17, -0.7] }; // (the card: lines kept; canvas px; metres wide; where, from the eyes)

const BUTTONS = ['trigger', 'grip', 'a', 'b', 'stickPress'];

/** What the log watches, this frame: { 'R trigger': 'ui', 'L area': 'left', keys: 'over the hand', ... } (null: no one, or not tracked). */
export function ownership(xr) {
	const out = {};
	xr.input.controllers.forEach((c, i) => {
		const side = c.handedness === 'left' ? 'L' : c.handedness === 'right' ? 'R' : `#${i}`;
		if (c.isController) for (const b of BUTTONS) out[`${side} ${b}`] = c.claim[b] ?? null;
		out[`${side} area`] = xr.areas?.hands?.[i] ?? null;
	});
	const k = xr.ui?.wrist;
	if (k) {
		out.keys = !k.group.visible ? null : k.mode === 'edge' ? 'waiting at the edge' : 'over the hand';
		out['keys making room'] = k.yielded ? 'a live key behind' : null; // (yielded: what they really do, ?off=keysyield included)
		out['keys held'] = k.reach ? 'a tip within reach' : null;
	}
	return out;
}

/**
 * A warning's or error's words for the log: only its first argument, when that
 * is our own text (or an Error's message), plus the message of an Error passed
 * after it; never its other arguments. So no warning can carry a file's name
 * or content into the log, and from there into a report (js/report.js; the
 * Lead's privacy check of step 4b).
 */
export function logText(args) {
	const [first, ...rest] = args, err = rest.find((x) => x instanceof Error);
	const text = typeof first === 'string' ? first : first instanceof Error ? unquoted(first.message) : '(not text)';
	return err ? `${text}: ${unquoted(err.message)}` : text;
}

/**
 * An Error's message without its quoted runs ("…", “…”): messages built by
 * vendored code quote what they name, and that can be text from inside a
 * model file, such as a file name (GLTFLoader's 'Failed to load buffer
 * "<uri>"'). Our own messages name no path or file (tests/report.test.js).
 */
export function unquoted(message) {
	return String(message ?? '').replace(/"[^"]*"|“[^”]*”/g, '"…"');
}

/** The changes from snapshot `was` to `now`, as log lines ("R trigger: — → ui"). */
export function changes(was, now) {
	const lines = [], v = (x) => x ?? '—';
	for (const [key, val] of Object.entries(now)) if ((was[key] ?? null) !== val) lines.push(`${key}: ${v(was[key])} → ${v(val)}`);
	return lines;
}

export class DevLog {
	/** xr: the XRExperience. Wraps console.warn and console.error (they still print) for the page's lifetime, never unwrapped: make only one (XRExperience is made once, js/main.js). */
	constructor(xr) {
		this.xr = xr;
		this.lines = [];
		this.all = []; // (the whole session's log, for the page after leaving VR: ?rules, js/page/session-log.js)
		this.was = {};
		this.t0 = null;
		const h = LOG.LINES * LOG.LINE_PX + 16;
		({ canvas: this.canvas, texture: this.texture } = canvasTexture(LOG.W, h));
		this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(LOG.WIDTH, LOG.WIDTH * h / LOG.W), new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false, depthTest: false }));
		this.mesh.name = 'dev-log';
		this.mesh.position.fromArray(LOG.AT);
		this.mesh.renderOrder = 1003;
		this.mesh.visible = false;
		xr.camera.add(this.mesh);
		xr.hideFromPhotos('dev', this.mesh);
		for (const level of ['warn', 'error']) {
			const own = console[level].bind(console);
			console[level] = (...a) => { own(...a); try { this.add(`${level === 'warn' ? 'warning' : 'error'}: ${logText(a)}`); } catch { /* (the call itself has completed, and the log never throws in an error path) */ } };
		}
	}

	/** A line in the log (now). */
	add(text) {
		const line = this.keep(text);
		this.lines.push(line);
		if (this.lines.length > LOG.LINES) this.lines.shift();
		this.dirty = true;
	}

	/** A line in the session's whole log only (not on the card): returned, stamped. */
	keep(text) {
		if (this.t0 === null && this.xr.session) this.begin(); // (the session's first line starts its log, whichever part writes it first: the rulebook's watch runs before update(), and its Enter VR frame is S1's moment)
		const t = this.t0 === null ? 0 : performance.now() / 1000 - this.t0;
		const line = `${t.toFixed(1)} s  ${text}`;
		this.all.push(line);
		if (this.all.length > LOG.ALL) this.all.shift();
		return line;
	}

	/** Once a frame, last: what changed, then the card redrawn if it did. */
	update() {
		if (!this.xr.session) return;
		if (this.t0 === null) this.begin(); // (a new session with no line yet)
		const now = ownership(this.xr);
		for (const line of changes(this.was, now)) this.add(line);
		this.was = now;
		this.mesh.visible = true;
		if (this.dirty) this.draw();
	}

	/** A new session's log: its clock starts, the last session's lines go (the page has shown them). */
	begin() { this.t0 = performance.now() / 1000; this.all = []; }

	draw() {
		this.dirty = false;
		if (!this.canvas) return;
		const ctx = this.canvas.getContext('2d'), w = this.canvas.width, h = this.canvas.height;
		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = 'rgba(20,24,28,0.72)';
		ctx.fillRect(0, 0, w, h);
		ctx.fillStyle = '#e8eef2';
		ctx.font = `500 ${LOG.LINE_PX - 6}px ${FONT}`;
		ctx.textBaseline = 'middle';
		this.lines.forEach((l, i) => ctx.fillText(l, 12, 8 + (i + 0.5) * LOG.LINE_PX, w - 24));
		this.texture.needsUpdate = true;
	}

	/** The session ends (js/xr.js handleEnd): the card hidden, its lines emptied (the whole log stays for the page until the next session). */
	end() { this.mesh.visible = false; this.lines = []; this.was = {}; this.t0 = null; this.dirty = true; }
}
