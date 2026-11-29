// The marker (SPEC.md phase 17, milestone F): a thick felt-tip. Hold the
// trigger to draw a stroke in the air from its nib; the stroke is a tube
// about 8 mm thick (to the eye, as drawn), one draw call per stroke, grown in
// place as you draw (a preallocated buffer: nothing rebuilt). One ink, dark
// grey (the user's simpler tools, 27 Nov 2026: no colour to choose). A = undo
// the last stroke; hold A = clear all (Y when mirrored). Bare hands: no undo.
// In use mode (away from the other tools) it switches on: an aim dot, 8 mm,
// the ink at 60%, on the surface its nib points at (build-215 asks C10 §5).
// Bare hands: not yet (the marker held like a pen, drawing where its nib
// touches, comes with item 11 of the Quest 2 fixes).
//
// Strokes live in the tools' annotations, in model space: they move with the
// scale model and stay put while walking. Photos keep them. Each remembers
// where it was drawn (build 247's A1): strokes drawn at the scale model show
// there only, never inside (at 1:1 they floated over the house like a cloud);
// strokes drawn inside show in both places.
// Strokes at the scale model are passing (build 247's B6, the user's
// decision): each fades away, by transparency, FADE.KEEP after it was drawn,
// over FADE.OUT, so the oldest go first; a photo keeps them only if taken
// before. They share one mesh, each fading by its own vertices' alpha (one
// draw call however many: 20 strokes in 10 s were 20 draw calls as meshes of
// their own). Strokes inside stay, as before: one mesh for them all.

import * as THREE from 'three';
import { HOLD } from './hold.js';
import { buildMarker, MARKER_INK } from './tool-models.js';

const RADIUS = 0.004; // metres, to the eye when drawn
const STEP = 0.004; // metres, to the eye: a new point every this much movement
const SIDES = 6; // the tube's sides
const MAX_POINTS = 1500; // per stroke (a long stroke ends and a new one begins)
const START_POINTS = 64; // a stroke's buffers start this big and double when full
const JUMP = 0.3; // metres: the nib moving more than this in a frame ends the stroke
const AIM_DOT = 0.008, AIM_REACH = 20; // the aim dot: never under 8 mm across in the world; found within this (m)
/**
 * The aim dot as seen (build 345's D8, the Designer's): 1.0° across at every distance, never under AIM_DOT in the world; the
 * ink at 85% with a white rim, the outer 12% of its radius at 70% (a dark dot on a dark floor shows by it).
 */
export const DOT = { DEG: 1.0, INK: 0.85, RIM: 0.12, RIM_OPACITY: 0.7 };
/** The aim dot's radius (m) at d metres from the eyes: 0.5° each side, never under half of AIM_DOT. Pure. */
export function aimDotRadius(d) { return Math.max(AIM_DOT / 2, d * Math.tan(THREE.MathUtils.degToRad(DOT.DEG / 2))); }
const RIG_JUMP = 0.1; // metres: the rig moving more than this in a frame (a teleport, a step) ends it
export const FADE = { KEEP: 10, OUT: 1 }; // seconds: a stroke drawn at the scale model stays, then fades out (build 247's B6)

export class MarkerTool {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.name = 'marker';
		this.live = true;
		this.object = buildMarker();
		this.tip = this.object.getObjectByName('tip');
		this.strokes = [];
		this.drawing = null; // the stroke being drawn
		this.held = null;
		this.material = new THREE.MeshLambertMaterial({ color: MARKER_INK, name: 'ink' });
		this._p = new THREE.Vector3(); this._q = new THREE.Vector3(); this._d = new THREE.Vector3(); this._u = new THREE.Vector3(); this._v = new THREE.Vector3(); this._up = new THREE.Vector3();
		this.merged = { scale: null, inside: null }; // the finished strokes, one mesh per place they were drawn in (the scale model's fading by vertex alpha)
		this.fadeMaterial = new THREE.MeshLambertMaterial({ color: MARKER_INK, name: 'ink-fading', vertexColors: true, transparent: true }); // (the vertex colour: white, its alpha the stroke's fade)
		this.seq = 0; // (strokes in the order drawn, whatever their place: undo takes the last one you can see)
	}

	/** Where a stroke drawn now belongs: 'inside' (walk mode) or 'scale' (the scale model). */
	place() { return this.xr.mode === 'walk' ? 'inside' : 'scale'; }

	/**
	 * Each frame (the fan's update): the scale model's strokes show only at the
	 * scale model, and fade away FADE.KEEP after they were drawn (dt: the frame's seconds).
	 */
	fit(dt = 0) {
		const show = this.xr.mode !== 'walk', m = this.merged.scale;
		let gone = false, faded = false;
		for (const t of this.strokes) {
			if (t.place !== 'scale') continue;
			t.age += dt;
			const k = 1 - THREE.MathUtils.clamp((t.age - FADE.KEEP) / FADE.OUT, 0, 1);
			if (k <= 0) { t.gone = gone = true; continue; }
			if (k === t.alpha || !m) continue;
			t.alpha = k; faded = true; // (its rings' alpha in the shared mesh)
			const a = m.geometry.attributes.color;
			for (let i = t.at * SIDES, end = (t.at + t.n) * SIDES; i < end; i++) a.array[i * 4 + 3] = k;
		}
		if (faded) m.geometry.attributes.color.needsUpdate = true;
		if (gone) { this.strokes = this.strokes.filter((t) => !t.gone); this.rebuild('scale'); }
		if (this.merged.scale) this.merged.scale.visible = show;
		if (this.drawing?.place === 'scale') this.drawing.mesh.visible = show;
	}

	take(c) { this.held = c; }
	putBack() { this.endStroke(); this.held = null; if (this.aimDot) this.aimDot.visible = false; }

	/** Controllers: down starts a stroke, up ends it. */
	trigger(c, phase) {
		if (phase === 'down') this.startStroke();
		else this.endStroke();
	}

	/** A: undo the last stroke; hold A: clear all. */
	secondary(c, phase) {
		const xr = this.xr;
		const went = phase === 'hold' ? this.clear() : this.undo();
		if (xr.soundLevel !== 'off') xr.sound.play(went ? 'release' : 'deny');
	}

	/** The holding hand lost: a stroke in progress ends (nothing keeps drawing). */
	gesture(c, e) {
		if (e.type === 'lost') this.endStroke();
	}

	/**
	 * The aim dot (in use mode only): where the nib points, on the first surface
	 * within AIM_REACH; 1.0° across as seen, the ink at 85% with a white rim
	 * (DOT, build 345's D8), facing you; never in photos.
	 */
	aim() {
		const xr = this.xr, h = xr.tools?.held, on = !!this.held && h?.tool === this && h.mode === 'use';
		if (!this.aimDot) {
			if (!on || !xr.scene) return;
			// (A unit disc, scaled each frame to its size as seen; its rim one more mesh, drawn only while it shows.)
			this.aimDot = new THREE.Mesh(new THREE.CircleGeometry(1 - DOT.RIM, 24), new THREE.MeshBasicMaterial({ color: MARKER_INK, transparent: true, opacity: DOT.INK, depthWrite: false, toneMapped: false }));
			this.aimDot.name = 'marker-aim';
			this.aimDot.raycast = () => {};
			const rim = new THREE.Mesh(new THREE.RingGeometry(1 - DOT.RIM, 1, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: DOT.RIM_OPACITY, depthWrite: false, toneMapped: false }));
			rim.name = 'marker-aim-rim';
			rim.raycast = () => {};
			this.aimDot.add(rim);
			xr.scene.add(this.aimDot);
			xr.hideFromPhotos('marker-dot', this.aimDot);
			this._ray = new THREE.Raycaster(); this._hits = [];
		}
		let hit = null;
		if (on && xr.targets) {
			this.object.updateMatrixWorld(true);
			const o = this.tip.getWorldPosition(this._u), d = this._v.set(0, 0, 1).applyQuaternion(this.tip.getWorldQuaternion(this._aq ??= new THREE.Quaternion()));
			this._ray.set(o, d); this._ray.far = AIM_REACH;
			this._hits.length = 0;
			this._ray.intersectObjects(xr.targets().pointable, false, this._hits);
			hit = this._hits[0] ?? null;
		}
		this.aimDot.visible = !!hit;
		if (!hit) return;
		const eye = xr.headWorld();
		this.aimDot.position.copy(hit.point).addScaledVector(this._d.copy(eye).sub(hit.point).normalize(), 0.001); // (a millimetre towards you: never inside the surface)
		this.aimDot.lookAt(eye);
		this.aimDot.scale.setScalar(aimDotRadius(this.aimDot.position.distanceTo(eye))); // (1.0° across as seen: D8)
	}

	/** Model-space radius for a stroke drawn now (8 mm thick to the eye). */
	radius() { return RADIUS / Math.max(1e-6, this.xr.anchor.scale.x); }

	startStroke() {
		this.endStroke();
		this._nib = null; // (where the last stroke's nib was is no jump: an old one ended every stroke drawn after moving, on its first frame)
		const geo = new THREE.BufferGeometry();
		const mesh = new THREE.Mesh(geo, this.material);
		mesh.name = 'stroke';
		mesh.frustumCulled = false;
		this.xr.tools.annotations.add(mesh);
		this.drawing = { mesh, geo, n: 0, cap: 0, last: null, r: this.radius(), age: 0, place: this.place() };
		this.grow(this.drawing, START_POINTS);
		if (this.xr.soundLevel !== 'off') this.xr.sound.play('squeak', 0.6);
	}

	/**
	 * The stroke being drawn grows in place: its buffers start small and double
	 * when full (no large preallocation; the tester's measurement: 430 KB a
	 * stroke), and each new ring uploads only itself.
	 */
	grow(s, cap) {
		const pos = new Float32Array(cap * SIDES * 3), nor = new Float32Array(cap * SIDES * 3);
		if (s.cap) { pos.set(s.geo.attributes.position.array.subarray(0, s.n * SIDES * 3)); nor.set(s.geo.attributes.normal.array.subarray(0, s.n * SIDES * 3)); }
		s.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
		s.geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
		s.geo.setIndex(new THREE.BufferAttribute(tubeIndex(cap), 1));
		s.geo.setDrawRange(0, Math.max(0, s.n - 1) * SIDES * 6);
		s.cap = cap;
	}

	/** The stroke being drawn is finished: it joins the one mesh of finished strokes (a dot too small to see is dropped). */
	endStroke() {
		const s = this.drawing;
		this.drawing = null;
		if (!s) return;
		s.mesh.removeFromParent();
		if (s.n >= 2) {
			const n = s.n * SIDES * 3;
			const t = { n: s.n, pos: s.geo.attributes.position.array.slice(0, n), nor: s.geo.attributes.normal.array.slice(0, n), place: s.place, seq: this.seq++, age: 0, alpha: 1 };
			this.strokes.push(t);
			this.rebuild(t.place);
		}
		s.geo.dispose();
	}

	/** Rebuilds the mesh of one place's finished strokes ('scale' | 'inside'; both if none given): one draw call for them all. */
	rebuild(place) {
		if (!place) { this.rebuild('scale'); this.rebuild('inside'); return; }
		const mine = this.strokes.filter((t) => t.place === place), scale = place === 'scale';
		const old = this.merged[place];
		if (old) { old.removeFromParent(); old.geometry.dispose(); this.merged[place] = null; }
		if (!mine.length) return;
		const mesh = new THREE.Mesh(strokesGeometry(mine, scale), scale ? this.fadeMaterial : this.material);
		mesh.name = scale ? 'strokes-scale' : 'strokes';
		this.xr.tools.annotations.add(mesh);
		this.merged[place] = mesh;
		if (scale) mesh.visible = this.xr.mode !== 'walk';
	}

	/** Adds a ring of the tube at model point p (reused vectors: nothing allocated). */
	addPoint(s, p) {
		if (s.n >= MAX_POINTS) { this.endStroke(); this.startStroke(); return; }
		if (s.n >= s.cap) this.grow(s, Math.min(MAX_POINTS, s.cap * 2));
		const dir = this._d.copy(p).sub(s.last).normalize();
		if (s.n === 1) this.ring(s, 0, s.last, dir); // (the first ring, now its direction is known)
		this.ring(s, s.n, p, dir);
		const from = (s.n === 1 ? 0 : s.n) * SIDES * 3, count = (s.n === 1 ? 2 : 1) * SIDES * 3;
		s.n++;
		s.last.copy(p);
		s.geo.setDrawRange(0, (s.n - 1) * SIDES * 6);
		for (const a of [s.geo.attributes.position, s.geo.attributes.normal]) { a.clearUpdateRanges?.(); a.addUpdateRange?.(from, count); a.needsUpdate = true; }
	}

	ring(s, i, p, dir) {
		const pos = s.geo.attributes.position.array, nor = s.geo.attributes.normal.array;
		const up = Math.abs(dir.y) < 0.9 ? this._up.set(0, 1, 0) : this._up.set(1, 0, 0);
		const u = this._u.crossVectors(dir, up).normalize(), v = this._v.crossVectors(dir, u);
		for (let k = 0; k < SIDES; k++) {
			const a = (k / SIDES) * Math.PI * 2, cx = Math.cos(a), cy = Math.sin(a);
			const nx = u.x * cx + v.x * cy, ny = u.y * cx + v.y * cy, nz = u.z * cx + v.z * cy;
			const o = (i * SIDES + k) * 3;
			pos[o] = p.x + nx * s.r; pos[o + 1] = p.y + ny * s.r; pos[o + 2] = p.z + nz * s.r;
			nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
		}
	}

	/** Undo: the stroke being drawn, else the last finished one you can see (inside, the scale model's are hidden). */
	undo() {
		if (this.drawing) { const s = this.drawing; this.drawing = null; s.mesh.removeFromParent(); s.geo.dispose(); return true; }
		const seen = this.xr.mode === 'walk' ? this.strokes.filter((t) => t.place === 'inside') : this.strokes;
		const t = seen[seen.length - 1];
		if (!t) return false;
		this.strokes.splice(this.strokes.indexOf(t), 1);
		this.rebuild(t.place);
		return true;
	}

	clear() {
		if (this.drawing) { this.drawing.mesh.removeFromParent(); this.drawing.geo.dispose(); this.drawing = null; }
		const had = this.strokes.length > 0;
		this.strokes.length = 0;
		this.rebuild();
		return had;
	}

	/** Once a frame while held: the nib draws. */
	update(dt) {
		const s = this.drawing, xr = this.xr;
		// A jump ends the stroke, so it never draws a line across it (the tester's review): a
		// teleport's fade, stepping inside or back, a snap turn or a thumb step (the rig turns or
		// moves at once), the nib jumping more than JUMP in a frame, or a bare hand no longer tracked.
		const rig = xr.rig;
		const moved = rig && this._rig && (Math.abs(rig.rotation.y - this._rig.yaw) > 0.01 || rig.position.distanceTo(this._rig.pos) > RIG_JUMP);
		if (rig) { this._rig ??= { yaw: 0, pos: new THREE.Vector3() }; this._rig.yaw = rig.rotation.y; this._rig.pos.copy(rig.position); }
		this.aim();
		if (!s || !this.held) return;
		if (xr.layerFx || xr.modes?.walk?.fade || moved || (this.held.isHand && !this.held.touch?.tracked)) { this.endStroke(); return; }
		s.age += dt;
		if (this.held.isHand && s.age < HOLD.STROKE_SKIP) return; // (a pinched stroke: its first 30 ms not drawn, the pinch moved the hand: build 215's C2)
		this.object.updateMatrixWorld(true);
		const world = this.tip.getWorldPosition(this._p);
		if (this._nib && world.distanceTo(this._nib) > JUMP) { this._nib.copy(world); this.endStroke(); return; }
		(this._nib ??= new THREE.Vector3()).copy(world);
		const p = xr.centerer.worldToLocal(this._q.copy(world));
		const step = STEP / Math.max(1e-6, xr.anchor.scale.x);
		if (!s.last) { s.last = p.clone(); s.n = 1; return; }
		if (p.distanceTo(s.last) >= step) {
			this.addPoint(s, p);
			if (this.held?.isController && s.n % 6 === 0) xr.haptics.play(this.held, 'tick'); // (a state: the stroke being drawn, felt as it grows: D4)
		}
	}
}

/**
 * One geometry for finished strokes ({ n, pos, nor } each): their tubes, side
 * by side; each stroke's first ring is noted (t.at). alpha: a white vertex
 * colour with each stroke's alpha (t.alpha), for the scale model's fading.
 */
function strokesGeometry(list, alpha = false) {
	const points = list.reduce((a, t) => a + t.n, 0);
	const pos = new Float32Array(points * SIDES * 3), nor = new Float32Array(points * SIDES * 3);
	const idx = [];
	let at = 0;
	for (const t of list) {
		pos.set(t.pos, at * SIDES * 3); nor.set(t.nor, at * SIDES * 3);
		t.at = at;
		const base = at * SIDES;
		for (let i = 0; i < t.n - 1; i++) for (let k = 0; k < SIDES; k++) {
			const a = base + i * SIDES + k, b = base + i * SIDES + (k + 1) % SIDES, c = a + SIDES, d = b + SIDES;
			idx.push(a, c, b, b, c, d);
		}
		at += t.n;
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
	if (alpha) {
		const col = new Float32Array(points * SIDES * 4).fill(1);
		for (const t of list) for (let i = t.at * SIDES, end = (t.at + t.n) * SIDES; i < end; i++) col[i * 4 + 3] = t.alpha ?? 1;
		geo.setAttribute('color', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
	}
	geo.setIndex(points * SIDES > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
	geo.computeBoundingSphere();
	return geo;
}

/** The triangle list of a tube of `points` rings (SIDES each). */
function tubeIndex(points) {
	const idx = new Uint32Array(Math.max(0, points - 1) * SIDES * 6);
	let k = 0;
	for (let i = 0; i < points - 1; i++) for (let s = 0; s < SIDES; s++) {
		const a = i * SIDES + s, b = i * SIDES + (s + 1) % SIDES, c = a + SIDES, d = b + SIDES;
		idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
	}
	return idx;
}
