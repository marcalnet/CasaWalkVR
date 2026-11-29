// The laser meter (SPEC.md phase 17, milestone E): a hand-held tool that
// looks like a roll tape (the designer's model) and measures by laser. While
// held, a red beam runs from its laser window to a dot where it hits (the
// model's BVH raycasts), and its screen reads the distance to the dot.
// Trigger (or a bare hand's pinch, in use mode: js/hold.js) on one point, then
// on another: a line between them with a label of its real length, turned
// towards you; lines within 3° of vertical or level snap straight
// (js/measure.js), with a small mark at the end. Several at once. Between the
// two, a dashed line runs from the first point to the dot. Undo: the second
// button (A, or Y mirrored); hold it a second: clear all. Bare hands: no
// undo (the user's simpler tools, 27 Nov 2026).
//
// Build 215's C4 (the user's decisions): the labels about 5x bigger (20 cm at
// 1:1), each 10 cm over its line's middle; the screen shows the value on one
// line and its unit on the next (no hint line: the dashed line shows the next
// step). Build 247's C1: the screen is a lit 3.1 x 1.9 cm in a light bezel on
// the flat of the top (C4's 3.2 x 6 cm overhung the rounded back).
//
// Lines and labels live in the tools' annotations, in model space: they move
// with the scale model and stay put while walking; their thickness and the
// labels' size are kept the same to the eye whatever the zoom. Photos keep them.
//
// Build 247's A2 (the user's decision): walls and floors hide the labels, like
// real objects (depth tested, as the lines always were: living-room labels
// showed from upstairs, the terrace, the pool). Each line remembers its
// storey (the higher of its two points'); at the scale model, a line and its
// label on a storey the level keys hide are hidden with it.

import * as THREE from 'three';
import { HOLD } from './hold.js';
import { canvasTexture } from './canvas-card.js';
import { buildMeter } from './tool-models.js';
import { Measurements, readingParts, formatLength, defaultUnits, screenReading, snapLine } from './measure.js';
import { readSetting, writeSetting } from './settings.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { COLOURS, FONT } from './theme.js';
import { RAMP, CAP, pxFor } from './type-ramp.js';
import { storeyOf } from './optimise.js';
import { isOff } from './dev.js';
import { FADE } from './marker-tool.js';

const REACH = 20; // metres: the laser's reach (in the world)
/**
 * Build 345's E1: the beam and its dot are never drawn within EYE_CLEAR (m) of the eyes (a sphere about the head's middle: the
 * eyes are 3.2 cm either side). The suspected cause of a white patch over half of one eye's view (not confirmed: the Tester's
 * probe drew the beam 0.2-5 cm before the left eye with nothing seen; ?off=beam, screen and fade are there to name it): a beam
 * passing a few centimetres before one eye, cut by the near plane in that eye only. Starting near the face, the beam begins
 * where it leaves that sphere; crossing it further on, it is drawn from where it leaves it to the dot, so you still see what
 * you measure; ending inside it, it stops where it enters and its dot isn't drawn. The measuring itself is unchanged.
 */
export const EYE_CLEAR = 0.15;

/**
 * Where the drawn beam runs along a ray from o (unit direction d) of length len, kept outside a sphere of radius r about c:
 * { from, to } (distances along the ray), or null if none of it is outside. Pure.
 */
export function beamOutside(o, d, len, c, r) {
	const ox = c.x - o.x, oy = c.y - o.y, oz = c.z - o.z, tca = ox * d.x + oy * d.y + oz * d.z, d2 = ox * ox + oy * oy + oz * oz - tca * tca;
	if (d2 >= r * r) return { from: 0, to: len }; // (the line never comes within r)
	const thc = Math.sqrt(r * r - d2), t0 = tca - thc, t1 = tca + thc;
	if (t1 <= 0 || t0 >= len) return { from: 0, to: len }; // (the sphere behind the start, or past the end)
	if (t0 <= 0) return t1 >= len ? null : { from: t1, to: len }; // (it starts inside: from where it leaves)
	return t1 < len ? { from: t1, to: len } : { from: 0, to: t0 }; // (it crosses further on: from where it leaves, to the dot; it ends inside: up to where it enters)
}
export const LINE_R = 0.004; // metres, to the eye: a measured line's radius (build 247's B5: twice as wide, 2 mm before; its end dots and the first point's mark with it)
// The screen (build 247's C1, the Designer; C4's 3.2 x 6 cm overhung the rounded back like a card lying on it): lit,
// 3.1 x 1.9 cm in the meter's bezel, 320 x 196 px (about 10 px a mm), read from about 0.45 m. The value bold, as large as
// fits 2.9 cm, its capitals 8 mm at most (1.0°); the unit at 60%, never under 4.7 mm capitals (the label's 0.6°, C5).
// From the top: 1.5 mm, the value's 8 mm, 2.5 mm, the unit's 4.8 mm (19 mm).
export const SCREEN = { W: 320, H: 196, size: [0.031, 0.019], readAt: 0.45, valueW: 0.029, valueCap: 0.008, pad: 0.0015, gap: 0.0025, unitCap: 0.0048 };
SCREEN.pxPerM = SCREEN.W / SCREEN.size[0];
SCREEN.valuePx = Math.round(SCREEN.valueCap * SCREEN.pxPerM / CAP.ui);
SCREEN.room = Math.round(SCREEN.valueW * SCREEN.pxPerM);
SCREEN.unitMin = pxFor(RAMP.label, 'ui', 1 / SCREEN.pxPerM, SCREEN.readAt);

/**
 * The screen's two sizes (canvas px) for a value: measure(text, px) its
 * width at px. The value at SCREEN.valuePx, smaller only to fit SCREEN.room;
 * the unit 60% of it, never under SCREEN.unitMin.
 */
export function screenSizes(value, measure) {
	let px = SCREEN.valuePx;
	while (measure(value, px) > SCREEN.room && px > 20) px--;
	return { px, unitPx: Math.max(Math.round(px * 0.6), SCREEN.unitMin) };
}
export const LABEL_H = 0.20; // metres, to the eye, at 1:1 (a label's height: 5x, build 215's C4)
const LABEL_LIFT = 0.10; // metres, to the eye: a label's lower edge over its line's middle, never on it
// A label off the surface its line was measured on (build 247's A2, the Tester's finding: a label in the plane of a wall's
// face was half hidden by that wall). Both ends on one surface (their normals within 45°): the label stands out from it,
// on the side measured from, just far enough that no corner of it enters that surface's plane as you see it now, plus
// LABEL_CLEAR; it never comes towards you through a wall between. Ends on different surfaces (across a room): it comes
// LABEL_PULL towards the eyes (at most half way).
const LABEL_CLEAR = 0.01, LABEL_PULL = 0.05; // metres, to the eye
// What stands further out than the measured surface (a thicker wall on the storey above, eaves, a cabinet on the wall: the
// Tester's A2 retest, the top corners behind the upper storey's face) is found by a short probe back along the normal from
// each corner and the middle, at most LABEL_PROBE (model metres) out; the label clears it too. One label is probed a frame
// (at most 5 rays): a new one first (until then it stands at its surface's offset alone), else each in turn. What a probe
// found is kept on its measurement, so a redraw (a zoom) probes nothing again. A canopy or balcony over the line can push its
// label up to LABEL_PROBE out in front of it: accepted, the label belongs to its line.
const LABEL_PROBE = 0.5;
const SAME_SURFACE = 0.7; // the two ends' normals' dot product: one surface
// A label's text, as seen (the Designer's angular cap, after the Tester's C4 review: at the scale model a 20 cm label covered the
// floor you measured): the user's 20 cm at 1:1, its capitals never under 0.8° from the eyes, and at the scale model never over
// 2.0°. At the scale model a label starts from its 1:1 size at the model's scale (as its line does), so it stays the size of
// what it measures and only a floor lifts it (build 326's B4: at the full 2.0°, a line measured inside came back to the model
// with a card a third of the house wide). At the scale model that floor is LABEL_FLOOR_MODEL, 1.0° (the Designer and the Lead,
// fix round 326: 0.8° read too small over the model); inside it stays 0.8°. Inside there is no cap: the user's 5x holds at any
// distance (about 7 cm of capitals, 4° at 1 m). The lift scales with it. Each frame.
export const LABEL_DEG = [0.8, 2.0];
export const LABEL_FLOOR_MODEL = 1.0;
const LABEL_TEXT_PX = 40; // the text's size in its slot (canvas px of SLOT[1])
export const DASH = { r: 0.002, on: 0.02, off: 0.02, opacity: 0.5, MAX: 400 }; // the dashed line to the dot (to the eye): 2 mm thick, 2 cm on, 2 cm off (build 247's B5: wider gaps, 1 cm before), half strength
const BEAM = 0xe5484d, LINE = 0xe07a1f; // red laser; the measured lines in the orange accent
export const LABEL_SLOTS = 32, SLOT = [256, 80], ATLAS = [1024, 640]; // the labels' shared picture: 4 x 8 slots

export class LaserMeter {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.name = 'meter';
		this.live = true;
		this.object = buildMeter();
		this.tip = this.object.getObjectByName('tip');
		this.screenPoint = this.object.getObjectByName('screen');
		this.m = new Measurements();
		this.m.units = readSetting('meterUnits') ?? defaultUnits(globalThis.navigator?.languages?.[0] ?? ''); // (remembered; at first from the browser's region)
		this.held = null;
		this.hitDistance = null;
		this.marks = []; // per line: { a, b, text, snap, storey, place ('inside' | 'scale'), age } (model space; parallel to this.m.lines)
		this.practiceMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true }); // (the scale model's practice lines: each fades by its vertices' alpha, one draw call: D12)
		this.lineMat = new THREE.MeshBasicMaterial({ color: LINE });
		this.labels = new LabelLayer();
		xr.tagPresence?.('measure-labels', this.labels.mesh); // (presence: inside only, D2; in photos, as the lines)
		this._hits = [];
		// The beam and its dot (world space, never in photos).
		this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0008, 0.0008, 1, 6, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2),
			new THREE.MeshBasicMaterial({ color: BEAM, transparent: true, opacity: 0.75, depthWrite: false }));
		this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 6), new THREE.MeshBasicMaterial({ color: BEAM }));
		this.beam.visible = this.dot.visible = false;
		this.beam.name = 'meter-beam'; this.dot.name = 'meter-dot';
		xr.scene.add(this.beam, this.dot);
		xr.hideFromPhotos('meter-beam', this.beam, this.dot);
		// The waiting first point.
		this.pendingMark = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), new THREE.MeshBasicMaterial({ color: LINE }));
		this.pendingMark.visible = false;
		// The screen on its top: the live reading and what the trigger does next.
		this.screen = makeScreen();
		// (In its bezel on the flat top: js/tool-models.js's 'screen' point.)
		this.screen.mesh.position.copy(this.screenPoint.position);
		this.screen.mesh.rotation.x = -Math.PI / 2;
		this.object.add(this.screen.mesh);
		// The dashed line from the first point to the dot (world space, never in photos: a step in progress).
		this.dashes = new THREE.InstancedMesh(new THREE.CylinderGeometry(DASH.r, DASH.r, 1, 6, 1, true).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: LINE, transparent: true, opacity: DASH.opacity, depthWrite: false }), DASH.MAX);
		this.dashes.name = 'meter-dashes';
		this.dashes.count = 0;
		this.dashes.frustumCulled = false;
		this.dashes.visible = false;
		xr.scene.add(this.dashes);
		xr.hideFromPhotos('meter-beam', this.dashes);
		this.ray = new THREE.Raycaster();
		this.ray.firstHitOnly = true;
		this.ray.layers.enableAll(); // (it names what it may hit)
		this._o = new THREE.Vector3(); this._d = new THREE.Vector3(); this._q = new THREE.Quaternion();
	}

	take(c) { this.held = c; }
	putBack() { this.held = null; this.beam.visible = this.dot.visible = this.dashes.visible = false; this.reading = null; } // (the screen's held length goes with the take: D2)

	/**
	 * Trigger: a point where the dot is. A bare hand's pinch: where the dot was
	 * HOLD.PINCH_BACK before the pinch closed (pinching moves the hand: build
	 * 215's C2).
	 */
	trigger(c, phase) {
		if (phase !== 'down') return;
		const xr = this.xr;
		const was = c?.isHand ? this.hitBefore(HOLD.PINCH_BACK) : { hit: this.hit, storey: this.hitStorey, normal: this.hitNormal };
		const at = was.hit;
		if (!at) { if (xr.soundLevel !== 'off') xr.sound.play('deny'); return; }
		const p = xr.centerer.worldToLocal(at.clone());
		xr.centerer.updateMatrixWorld(true);
		const n = was.normal ? was.normal.clone().transformDirection((this._inv ??= new THREE.Matrix4()).copy(xr.centerer.matrixWorld).invert()) : null; // (model space)
		const r = this.m.point(p);
		if (xr.soundLevel !== 'off') xr.sound.play('beep');
		if (c?.isController) xr.haptics.play(c, 'tick'); // (an answer: the point placed, D4)
		if (r.kind === 'line') { this.pendingMark.visible = false; this.addLine(r.line, Math.max(this.pendingStorey ?? 0, was.storey ?? 0), surfaceOf(this.pendingNormal, n)); this.reading = r.line.length; } // (the screen holds it till the next first point: D2)
		else { this.pendingStorey = was.storey ?? 0; this.pendingNormal = n; this.showPending(p); this.reading = null; }
	}

	/** Where the dot was `back` seconds ago, the storey it was on and the surface's normal: { hit, storey, normal } (its oldest kept, at most 0.15 s; hit null if it had none then). */
	hitBefore(back) {
		const h = this.history ?? [];
		let best = null;
		for (const e of h) if (this.clock - e.t <= back + 1e-6) { best = e; break; }
		best ??= h[h.length - 1];
		return best?.hit ? best : { hit: this.hit, storey: this.hitStorey, normal: this.hitNormal };
	}

	/** Second button: press = undo, hold = clear all. */
	secondary(c, phase) {
		const xr = this.xr;
		const went = phase === 'hold' ? (this.clear() ? 'all' : null) : this.undo();
		if (went) this.reading = null; // (undo: back to "nothing measured" on the screen, D2)
		if (went === 'point') this.pendingMark.visible = false;
		if (xr.soundLevel !== 'off') xr.sound.play(went ? 'release' : 'deny');
	}

	/** The meter's units ('cm' | 'ftin'), from Settings, General, Units (build-215 asks C10): remembered; every line's label and the live reading in them. */
	setUnits(units) {
		this.m.units = units;
		writeSetting('meterUnits', units);
		this.m.lines.forEach((line, i) => { line.label = formatLength(line.length, units); if (this.marks[i]) this.marks[i].text = line.label; });
		this.redraw();
	}

	showPending(p) {
		const a = this.xr.tools.annotations;
		if (this.pendingMark.parent !== a) a.add(this.pendingMark);
		this.pendingMark.position.copy(p);
		this.pendingMark.visible = true;
	}

	/** A measured line on `storey`: drawn with the others in one mesh, its label with the others in one mesh. n: the surface it lies on (its normal, model space), or null. */
	addLine(line, storey = 0, n = null) {
		this.marks.push({ a: new THREE.Vector3(line.a.x, line.a.y, line.a.z), b: new THREE.Vector3(line.b.x, line.b.y, line.b.z), text: line.label, snap: !!line.snap, storey, n, place: this.placeNow(), age: 0, alpha: 1 });
		this.redraw();
	}

	/** True if a line on `storey` shows: always inside; at the scale model, unless the level keys hide its storey. */
	storeyShown(storey) {
		const xr = this.xr, max = xr.maxStorey;
		return xr.mode !== 'dollhouse' || max === null || max === undefined || storey <= max;
	}

	/**
	 * Undo (D12): the waiting point; else the last line made in this place that still shows (at the scale model the newest
	 * practice line, inside the newest of the visit's lines). Returns what went: 'point', 'line' or null.
	 */
	undo() {
		if (this.m.pending) { this.m.pending = null; return 'point'; }
		const place = this.placeNow();
		for (let i = this.marks.length - 1; i >= 0; i--) {
			const k = this.marks[i];
			if ((k.place ?? 'inside') !== place || !this.markShown(k)) continue;
			this.marks.splice(i, 1); this.m.lines.splice(i, 1);
			this.redraw();
			return 'line';
		}
		return null;
	}

	/** Where a line measured now belongs: 'inside', or 'scale' (the scale model's practice lines: D12). */
	placeNow() { return this.xr.mode === 'dollhouse' ? 'scale' : 'inside'; }

	/** True if mark k shows now: the visit's lines in both places (not on a storey the level keys hide); practice lines only at the scale model (D12). */
	markShown(k) { return (k.place !== 'scale' || this.xr.mode === 'dollhouse') && this.storeyShown(k.storey ?? 0); }

	/** Forgets every measurement (the clear-all hold, leaving VR, another model). */
	clear() {
		const had = this.m.clear();
		this.reading = null;
		this.marks.length = 0;
		this.pendingMark.visible = false;
		this.redraw();
		return had;
	}

	/**
	 * Rebuilds the one mesh of all the lines (rods and end dots, at today's
	 * thickness to the eye) and the labels' picture. Called when a line comes
	 * or goes and when the zoom changes; never per frame otherwise (the
	 * tester's review: each line was 4 draw calls).
	 */
	redraw() {
		const xr = this.xr, a = xr.tools.annotations, s = 1 / Math.max(1e-6, xr.anchor.scale.x);
		this.drawnScale = xr.anchor.scale.x;
		this.drawnStoreys = this.storeysKey();
		for (const key of ['linesMesh', 'practiceMesh']) if (this[key]) { this[key].removeFromParent(); this[key].geometry.dispose(); this[key] = null; }
		const shown = this.marks.filter((k) => this.markShown(k)), visit = shown.filter((k) => k.place !== 'scale'), practice = shown.filter((k) => k.place === 'scale');
		const build = (marks, colour) => {
			if (!marks.length) return null;
			const parts = [], up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), m = new THREE.Matrix4(), q = new THREE.Quaternion();
			for (const k of marks) {
				const len = k.a.distanceTo(k.b), from = parts.length;
				q.setFromUnitVectors(up, dir.subVectors(k.b, k.a).normalize());
				parts.push(new THREE.CylinderGeometry(LINE_R * s, LINE_R * s, len, 8, 1, true).applyMatrix4(m.compose(k.a.clone().add(k.b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1))));
				for (const [p, big] of [[k.a, false], [k.b, k.snap]]) parts.push(new THREE.SphereGeometry(LINE_R * s * (big ? 3 : 2), 10, 6).translate(p.x, p.y, p.z));
				k.parts = [from, parts.length]; // (its pieces in the merged mesh: its vertices' alpha, D12)
			}
			const flat = parts.map((g) => { const n = g.toNonIndexed(); g.dispose(); n.deleteAttribute('uv'); return n; });
			if (colour) { // (RGBA per vertex: each practice line fades on its own, one draw call)
				const c = new THREE.Color(LINE);
				for (const k of marks) {
					let at = 0;
					for (let i = 0; i < k.parts[0]; i++) at += flat[i].attributes.position.count;
					let n = 0;
					for (let i = k.parts[0]; i < k.parts[1]; i++) n += flat[i].attributes.position.count;
					k.range = [at, n];
				}
				for (const g of flat) { const n = g.attributes.position.count, col = new Float32Array(n * 4); for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b, 1], i * 4); g.setAttribute('color', new THREE.BufferAttribute(col, 4)); }
			}
			return mergeGeometries(flat, false);
		};
		const geo = build(visit, false);
		if (geo) { this.linesMesh = new THREE.Mesh(geo, this.lineMat); this.linesMesh.name = 'measurements'; a.add(this.linesMesh); }
		const pgeo = build(practice, true);
		if (pgeo) {
			this.practiceMesh = new THREE.Mesh(pgeo, this.practiceMat); this.practiceMesh.name = 'practice-measurements';
			for (const k of practice) this.fadeMark(k, k.alpha ?? 1, true);
			a.add(this.practiceMesh);
		}
		this.labels.set(xr.mode === 'dollhouse' ? [] : visit.map((k) => ({ text: k.text, at: k.a.clone().add(k.b).multiplyScalar(0.5), n: k.n ?? null, mark: k }))); // (mark: keeps its probe's finding, LABEL_PROBE. At the scale model no labels, only the lines: build 345's D2, the user's)
		this.labels.mesh.visible = xr.mode !== 'dollhouse';
		if (this.labels.mesh.parent !== a) a.add(this.labels.mesh);
	}

	/** The place and the levels shown, as a key: a change redraws (lines on a hidden storey go with it). */
	storeysKey() { return `${this.xr.mode}|${this.xr.maxStorey ?? ''}`; }

	/** Practice line k's alpha in the practice mesh (its vertices); force: write even if unchanged. */
	fadeMark(k, alpha, force = false) {
		if (!force && alpha === k.alpha) return;
		k.alpha = alpha;
		const m = this.practiceMesh;
		if (!m || !k.range) return;
		const col = m.geometry.attributes.color;
		for (let i = k.range[0], end = k.range[0] + k.range[1]; i < end; i++) col.array[i * 4 + 3] = alpha;
		col.needsUpdate = true;
	}

	/**
	 * Each frame: the scale model's practice lines stay FADE.KEEP after they were made, then fade over FADE.OUT, the oldest
	 * first, with the doodles' timing (D12: one meaning, one timing); gone, each leaves its measurement too (the screen
	 * keeps its length, as a real meter keeps its last reading). Rebuilt if the zoom or the levels shown changed; the
	 * labels turned to you, the same size to the eye.
	 */
	fit(dt = 0) {
		const xr = this.xr;
		let gone = false;
		for (const k of this.marks) {
			if (k.place !== 'scale') continue;
			k.age += dt;
			const alpha = 1 - THREE.MathUtils.clamp((k.age - FADE.KEEP) / FADE.OUT, 0, 1);
			if (alpha <= 0) { k.gone = gone = true; continue; }
			this.fadeMark(k, alpha);
		}
		if (gone) {
			for (let i = this.marks.length - 1; i >= 0; i--) if (this.marks[i].gone) { this.marks.splice(i, 1); this.m.lines.splice(i, 1); }
			this.redraw();
		}
		if (this.marks.length && (Math.abs(xr.anchor.scale.x - this.drawnScale) > this.drawnScale * 0.01 || this.storeysKey() !== this.drawnStoreys)) this.redraw();
		if (this.m.pending && this.pendingMark.visible !== this.storeyShown(this.pendingStorey ?? 0)) this.pendingMark.visible = !this.pendingMark.visible;
		this.labels.face(xr, 1 / Math.max(1e-6, xr.anchor.scale.x));
		this.pendingMark.scale.setScalar(LINE_R * 2.5 / Math.max(1e-6, xr.anchor.scale.x));
	}

	/**
	 * Once a frame while held: the beam, the dot, the screen (reused vectors:
	 * nothing allocated). It switches on with use mode (build-215 asks C10 §5):
	 * in the dock, no beam, no dot, and "—" on the screen.
	 */
	update(dt, c) {
		const xr = this.xr;
		if (!this.held) return;
		const h = xr.tools?.held;
		if (h?.tool === this && h.mode !== 'use') {
			this.beam.visible = this.dot.visible = false;
			this.hit = null; this.history = []; // (a pinch just after it switches on never takes a point from before)
			this.screen.set({ value: '', unit: '' }); // (off: dark, nothing drawn)
			this.drawDashes(null);
			return;
		}
		this.object.updateMatrixWorld(true);
		const o = this.tip.getWorldPosition(this._o), d = this._d.set(0, 0, 1).applyQuaternion(this.tip.getWorldQuaternion(this._q));
		this.ray.set(o, d);
		this.ray.far = REACH;
		this._hits.length = 0;
		this.ray.intersectObjects(xr.targets().pointable, false, this._hits);
		let hit = this._hits[0];
		const block = xr.mode === 'dollhouse' ? this.blockedAt() : Infinity; // (D12: the model's surfaces only)
		if (hit && block < hit.distance - BLOCK_SLACK) hit = null;
		this.hit = hit ? (this._hit ??= new THREE.Vector3()).copy(hit.point) : null;
		this.hitStorey = hit ? storeyOf(hit.object) : null;
		this.hitNormal = hit?.face ? (this._hn ??= new THREE.Vector3()).copy(hit.face.normal).transformDirection(hit.object.matrixWorld) : null; // (world; the side the beam came from)
		if (this.hitNormal && this.hitNormal.dot(d) > 0) this.hitNormal.negate();
		// The last 0.15 s of the dot (oldest first), for a pinch's point (trigger).
		this.clock = (this.clock ?? 0) + dt;
		const hist = this.history ??= [];
		hist.push({ t: this.clock, hit: this.hit?.clone() ?? null, storey: this.hitStorey, normal: this.hitNormal?.clone() ?? null });
		while (hist.length > 1 && this.clock - hist[0].t > 0.15) hist.shift();
		const dist = hit ? hit.distance / Math.max(1e-6, xr.anchor.scale.x) : null; // (real metres, in the scale model too)
		// Never within EYE_CLEAR of the eyes (E1): the drawn beam kept outside that sphere, its dot only if the beam reaches it (not inside the sphere).
		const len = hit ? hit.distance : Math.min(REACH, block), run = beamOutside(o, d, len, xr.headWorld(this._eye ??= new THREE.Vector3()), EYE_CLEAR);
		this.beam.visible = !!run && run.to - run.from > 1e-3 && !isOff('beam'); // (?off=beam: neither drawn, build 345's E1 isolation)
		if (run) {
			this.beam.position.copy(o).addScaledVector(d, run.from);
			this.beam.quaternion.setFromUnitVectors(Z, d);
			this.beam.scale.set(1, 1, Math.max(1e-3, run.to - run.from));
		}
		this.dot.visible = !!hit && !!run && run.to >= len - 1e-6 && !isOff('beam');
		if (hit) this.dot.position.copy(hit.point);
		let toPending = null;
		if (this.m.pending && hit) { // (the length from the first point to the dot as it would be measured, snapping included: D2)
			const p = xr.centerer.worldToLocal((this._pm ??= new THREE.Vector3()).copy(hit.point));
			const a = this.m.pending, b = snapLine(a, p).point;
			toPending = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z); // (model space: real metres at any scale)
		}
		this.screen.set(readingParts(screenReading({ pending: !!this.m.pending, toPending, held: this.reading ?? null, place: xr.mode === 'dollhouse' ? 'model' : 'inside', live: dist }), this.m.units));
		this.drawDashes(hit ? hit.point : null);
	}
}

const Z = new THREE.Vector3(0, 0, 1);
/** Whether o is drawn: it and every parent visible. */
const drawnNow = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
const BLOCK_SLACK = 0.005; // (m, in the world) a model surface this close behind the plinth's top still counts: the model stands on it

/**
 * At the scale model, how far along the beam the first thing it may not measure is (the plinth, the doors and level keys,
 * the scale plate, an open card; D12): the beam stops there, with no dot. Infinity if none.
 */
LaserMeter.prototype.blockedAt = function blockedAt() {
	const xr = this.xr, doll = xr.modes?.dollhouse, list = this._blockers ??= [], hits = this._bhits ??= [];
	list.length = 0; hits.length = 0;
	if (xr.pedestal?.visible) list.push(xr.pedestal);
	if (doll?.doorGroup?.visible) list.push(doll.doorGroup);
	for (const p of xr.ui?.openPanels?.() ?? []) list.push(p.mesh);
	if (!list.length) return Infinity;
	this.ray.intersectObjects(list, true, hits); // (the plate is on the plinth: under it)
	for (const h of hits) if (drawnNow(h.object)) return h.distance; // (a key hidden by its group, left over from a taller home, stops nothing: the Tester's review)
	return Infinity;
};

/**
 * (LaserMeter) The dashed line while a measurement is half made: from the
 * first point to the dot, DASH.on drawn and DASH.off empty to the eye, the
 * measured lines' width at half strength; none without a first point or a dot.
 */
LaserMeter.prototype.drawDashes = function (dot) {
	const xr = this.xr, p = this.m.pending;
	if (!p || !dot) { this.dashes.visible = false; return; }
	const a = xr.centerer.localToWorld((this._da ??= new THREE.Vector3()).set(p.x, p.y, p.z)); // (the first point, model space to world)
	const len = a.distanceTo(dot), dir = (this._dd ??= new THREE.Vector3()).subVectors(dot, a).normalize(), step = DASH.on + DASH.off;
	const n = Math.min(DASH.MAX, Math.ceil(len / step)), q = (this._dq ??= new THREE.Quaternion()).setFromUnitVectors(Z, dir), m = this._dm ??= new THREE.Matrix4(), c = this._dc ??= new THREE.Vector3(), sc = this._ds ??= new THREE.Vector3();
	for (let i = 0; i < n; i++) {
		const from = i * step, to = Math.min(len, from + DASH.on);
		c.copy(a).addScaledVector(dir, (from + to) / 2);
		this.dashes.setMatrixAt(i, m.compose(c, q, sc.set(1, 1, Math.max(1e-4, to - from))));
	}
	this.dashes.count = n;
	this.dashes.instanceMatrix.needsUpdate = true;
	this.dashes.visible = n > 0;
};

/**
 * All the labels in one mesh: their words drawn into one shared picture (an
 * atlas of LABEL_SLOTS slots), each a quad turned to you every frame.
 */
class LabelLayer {
	constructor() {
		({ canvas: this.canvas, texture: this.texture } = canvasTexture(ATLAS[0], ATLAS[1]));
		const n = LABEL_SLOTS;
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage));
		geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 4 * 2), 2));
		const idx = new Uint16Array(n * 6);
		for (let i = 0; i < n; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
		geo.setIndex(new THREE.BufferAttribute(idx, 1));
		geo.setDrawRange(0, 0);
		this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false, depthWrite: false })); // (depth tested: walls and floors hide it, build 247's A2)
		this.mesh.name = 'measurement-labels';
		this.mesh.renderOrder = 12;
		this.mesh.frustumCulled = false;
		this.items = [];
		this._r = new THREE.Vector3(); this._u = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._e = new THREE.Vector3();
	}

	/** The labels: [{ text, at (model space), n (the surface's normal, or null), mark (its measurement, which keeps the probe's finding) }] (the oldest give way past LABEL_SLOTS). */
	set(items) {
		this.items = items.slice(-LABEL_SLOTS);
		const ctx = this.canvas?.getContext('2d');
		const [sw, sh] = SLOT, cols = ATLAS[0] / sw;
		if (ctx) ctx.clearRect(0, 0, ATLAS[0], ATLAS[1]);
		const uv = this.mesh.geometry.attributes.uv.array;
		this.items.forEach((it, i) => {
			const x = (i % cols) * sw, y = Math.floor(i / cols) * sh;
			if (ctx) {
				ctx.fillStyle = '#ffffff'; // (opaque: build 215's C4)
				ctx.beginPath(); ctx.roundRect(x + 4, y + 4, sw - 8, sh - 8, 24); ctx.fill();
				ctx.strokeStyle = COLOURS.edge; ctx.lineWidth = 4; ctx.stroke(); // (a neutral edge, as every label's: build 326's B6)
				ctx.fillStyle = COLOURS.text; ctx.font = `700 ${LABEL_TEXT_PX}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
				ctx.fillText(it.text, x + sw / 2, y + sh / 2 + 2);
			}
			const u0 = x / ATLAS[0], u1 = (x + sw) / ATLAS[0], v1 = 1 - y / ATLAS[1], v0 = 1 - (y + sh) / ATLAS[1];
			uv.set([u0, v0, u1, v0, u1, v1, u0, v1], i * 8);
		});
		this.mesh.geometry.attributes.uv.needsUpdate = true;
		this.mesh.geometry.setDrawRange(0, this.items.length * 6);
		if (this.texture) this.texture.needsUpdate = true;
	}

	/** Turns every label to you, LABEL_H tall to the eye, its capitals clamped as seen (labelScale) (k: model units per metre). */
	face(xr, k) {
		if (!this.items.length) return;
		const parent = this.mesh.parent;
		if (!parent) return;
		parent.updateMatrixWorld(true);
		const inv = this._m.copy(parent.matrixWorld).invert();
		const cam = xr.camera.matrixWorld;
		const r = this._r.setFromMatrixColumn(cam, 0).transformDirection(inv), u = this._u.setFromMatrixColumn(cam, 1).transformDirection(inv);
		const eye = this._eye ??= new THREE.Vector3(), at = this._at ??= new THREE.Vector3();
		eye.setFromMatrixPosition(cam);
		const eyeIn = (this._eyeIn ??= new THREE.Vector3()).copy(eye).applyMatrix4(inv), off = this._off ??= new THREE.Vector3();
		const pos = this.mesh.geometry.attributes.position.array, e = this._e;
		const targets = xr.targets?.().pointable;
		const fresh = this.items.findIndex((it) => it.n && it.mark?.clear === undefined); // (a new label first; else each in turn)
		const probe = fresh >= 0 ? fresh : (this.probeAt = ((this.probeAt ?? -1) + 1) % this.items.length);
		this.items.forEach((it, i) => {
			const c = it.at, s = labelScale(at.copy(c).applyMatrix4(parent.matrixWorld).distanceTo(eye), xr.mode, 1 / k);
			const h = LABEL_H * s * k, w = h * SLOT[0] / SLOT[1], lift = LABEL_LIFT * s * k;
			if (it.n) {
				off.copy(it.n).multiplyScalar(labelOffset(it.n, r, u, w, h, lift)); // (no corner behind its own surface's plane)
				const mark = it.mark ?? it;
				if (targets && i === probe) mark.clear = this.standOut(it, c, off, w, h, lift, k, parent, targets);
				off.addScaledVector(it.n, (mark.clear ?? 0) + LABEL_CLEAR * s * k); // (and clear of what stands out further: see LABEL_CLEAR, LABEL_PROBE)
			} else off.subVectors(eyeIn, c).setLength(Math.min(LABEL_PULL * s * k, eyeIn.distanceTo(c) / 2)); // (towards the eyes)
			for (const [j, sx, sy] of [[0, -1, -1], [1, 1, -1], [2, 1, 1], [3, -1, 1]]) {
				e.copy(c).add(off).addScaledVector(r, sx * w / 2).addScaledVector(u, sy * h / 2 + h / 2 + lift); // (its lower edge LABEL_LIFT over the line's middle, scaled with it)
				pos.set([e.x, e.y, e.z], (i * 4 + j) * 3);
			}
		});
		this.mesh.geometry.attributes.position.needsUpdate = true;
	}

	/**
	 * How far (model units) the model stands out in front of a label's corners
	 * and middle along its surface's normal, placed at `off` from its line's
	 * middle c (uses this._r / this._u, the view's right and up): 0 when nothing
	 * does, at most LABEL_PROBE. Only faces turned towards the probe count.
	 */
	standOut(it, c, off, w, h, lift, k, parent, targets) {
		const ray = this._ray ??= new THREE.Raycaster(), p = this._p ??= new THREE.Vector3(), nw = this._nw ??= new THREE.Vector3(), back = this._back ??= new THREE.Vector3(), fn = this._fn ??= new THREE.Vector3();
		const hits = this._hits ??= [];
		nw.copy(it.n).transformDirection(parent.matrixWorld);
		back.copy(nw).negate();
		const L = LABEL_PROBE / k; // (world metres)
		let most = 0;
		for (const [sx, v] of [[0, 0.5], [-1, 0], [1, 0], [1, 1], [-1, 1]]) {
			p.copy(c).add(off).addScaledVector(this._r, sx * w / 2).addScaledVector(this._u, lift + v * h).applyMatrix4(parent.matrixWorld).addScaledVector(nw, L);
			ray.set(p, back); ray.far = L;
			hits.length = 0;
			ray.intersectObjects(targets, false, hits);
			const hit = hits.find((x) => !x.face || fn.copy(x.face.normal).transformDirection(x.object.matrixWorld).dot(back) < 0);
			if (hit) most = Math.max(most, (L - hit.distance) * k);
		}
		return most;
	}
}

/**
 * How far a label must stand out from the surface its line lies on (along
 * the surface's normal n, unit) so that none of its corners goes behind that
 * surface's plane: its corners reach w/2 along the view's right r and from
 * lift to lift + h along its up u, from the line's middle (model units).
 */
export function labelOffset(n, r, u, w, h, lift) {
	const rn = r.dot(n), un = u.dot(n);
	return Math.max(0, (w / 2) * Math.abs(rn) - Math.min(lift * un, (lift + h) * un));
}

/** The surface a line lies on: the mean of its two ends' normals when they agree (one surface), else null. */
export function surfaceOf(na, nb) {
	if (!na || !nb || na.dot(nb) < SAME_SURFACE) return null;
	return na.clone().add(nb).normalize();
}

/**
 * A label's scale (1: the user's LABEL_H) for a label d metres from the eyes
 * in mode ('dollhouse' | 'walk'): its capitals (LABEL_TEXT_PX of SLOT[1],
 * times the font's cap ratio) never under LABEL_DEG[0] as seen inside, nor
 * under LABEL_FLOOR_MODEL at the scale model, where they are never over
 * LABEL_DEG[1] either. At the scale model it starts from its
 * 1:1 size times the model's scale (`scale`: world metres per model metre),
 * as its line does (build 326's B4).
 */
export function labelScale(d, mode = 'walk', scale = 1) {
	const cap = CAP.ui * LABEL_TEXT_PX / SLOT[1] * LABEL_H, t = (deg) => Math.tan(THREE.MathUtils.degToRad(deg)) * Math.max(d, 1e-3);
	const doll = mode === 'dollhouse';
	return THREE.MathUtils.clamp(cap * (doll ? scale : 1), t(doll ? LABEL_FLOOR_MODEL : LABEL_DEG[0]), doll ? t(LABEL_DEG[1]) : Infinity) / cap;
}

/**
 * The meter's screen (build 247's C1): 3.1 x 1.9 cm in its bezel, upright
 * as you look down at the top from behind (the letters' tops towards the
 * meter's front): the value on one line, as large as fits 2.9 cm, and its
 * unit on the next at 60%, in the screen's soft colour; off (in the dock), dark
 * with nothing drawn. 320 x 196 px, mipmapped.
 */
function makeScreen() {
	const { W, H } = SCREEN;
	const { canvas, texture } = canvasTexture(W, H);
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...SCREEN.size), new THREE.MeshBasicMaterial({ map: texture, color: texture ? 0xffffff : 0x5d6873, toneMapped: false }));
	mesh.name = 'meter-screen';
	let last = '';
	return {
		mesh,
		set({ value, unit }) {
			this.lit = !!value; // (off in the dock: dark, nothing drawn)
			const key = value + '|' + unit;
			if (!canvas || key === last || (last && isOff('screen'))) return; // (?off=screen: drawn once, never again: build 345's E1 isolation)
			last = key;
			const ctx = canvas.getContext('2d');
			ctx.fillStyle = '#20262c'; ctx.fillRect(0, 0, W, H);
			texture.needsUpdate = true;
			if (!value) { this.px = this.unitPx = 0; return; } // (off)
			ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
			const { px, unitPx } = screenSizes(value, (t, p) => { ctx.font = `700 ${p}px ${FONT}`; return ctx.measureText(t).width; }); // (a long "12' 4½\"" shrinks to fit 2.9 cm; its unit never under 0.6°)
			const k = SCREEN.pxPerM, base = (SCREEN.pad + SCREEN.valueCap) * k; // (the baselines stay put whatever the size)
			ctx.font = `700 ${px}px ${FONT}`; ctx.fillStyle = '#e8f4e8'; ctx.fillText(value, W / 2, base);
			ctx.fillStyle = '#9fb3a5'; ctx.font = `600 ${unitPx}px ${FONT}`; ctx.fillText(unit, W / 2, base + (SCREEN.gap + SCREEN.unitCap) * k);
			this.px = px; this.unitPx = unitPx; // (the sizes drawn: the tests read them)
		},
	};
}
