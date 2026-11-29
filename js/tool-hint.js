// A bare hand's hint for the tool it holds (build 326's D7, the Designer's
// spec; Marketing's house rule, action: result): "Pinch: measure", "Pinch:
// draw". Shown when the held tool switches to use mode (more than 25 cm from
// the others, js/hold.js), which is when a pinch works: showing it at the
// take would be dishonest, by the tools a pinch does nothing. It goes when
// the tool goes back to dock mode or is put back.
//
//   Until that tool's first use this session (a measure, a stroke): it fades
//   in over 0.3 s and stays until the first pinch, or 4 s, then fades out
//   over 0.3 s; again on each use-mode entry until the tool has been used.
//   After that, quiet: 60% for 1.5 s on each entry (the shared-headset
//   principle: helpers stay present but quiet, so the next person on the same
//   session still sees it). Each Enter VR starts fresh (js/session-store.js).
//
//   Look: the pill label, capitals 1.0° at the tool's 0.45 m; 3 cm above the
//   held tool's top, facing the eyes (turning about the vertical only),
//   following it with a 0.1 s damping. Never in photos or the viewfinder.
//   Controllers: none (How to move, and the trigger is the obvious key).
//
// The camera's "Pinch: take a photo" waits for build 326's B5 (a bare-hand
// pinch must first really take a photo, show the print and the saved words).

import * as THREE from 'three';
import { Label } from './panel.js';

export const HINT = {
	words: { meter: 'Pinch: measure', marker: 'Pinch: draw' }, // (camera: 'Pinch: take a photo', once B5 is fixed)
	in: 0.3, out: 0.3, full: 4, quiet: 1.5, quietOpacity: 0.6, // seconds; the quiet hint's strength
	above: 0.03, // its lower edge over the held tool's top (m)
	height: 0.0212, px: 58, // the label's plane (m) and type (canvas px): capitals 1.0° at 0.45 m (js/type-ramp.js)
	follow: 0.1, // the damping's time constant (s)
};

/** The hint's strength (0..1) t seconds into a showing that lasts `hold` s before its fade out (ending: seconds since it was told to end early, or null). */
export function hintAlpha(t, hold, ending = null) {
	const up = Math.min(1, t / HINT.in);
	const end = ending !== null ? ending : Math.max(0, t - hold);
	return Math.max(0, Math.min(up, 1 - end / HINT.out));
}

export class ToolHint {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.label = new Label({ height: HINT.height, px: HINT.px });
		this.label.mesh.name = 'tool-hint';
		this.label.mesh.visible = false;
		this.label.mesh.renderOrder = 1003;
		xr.scene?.add(this.label.mesh);
		xr.hideFromPhotos?.('hint', this.label.mesh);
		this.show = null; // { tool, t, hold, quiet, ending }
		this.wasUse = false;
		this.at = new THREE.Vector3(); this._box = new THREE.Box3(); this._eye = new THREE.Vector3();
	}

	/** Once a frame, after the tools. */
	update(dt) {
		const xr = this.xr, h = xr.tools?.held, store = xr.store;
		const name = h?.tool?.name, words = HINT.words[name];
		const use = !!(h && h.c?.isHand && h.mode === 'use' && words && !xr.layerFx && !xr.hidden && !xr.fan?.arriving); // (one clock for the tools: the hint waits for the fan to arrive, D11)
		if (use && !this.wasUse) { // (a use-mode entry: a new showing, full until the first use, else quiet)
			const quiet = !!store?.toolsUsed?.has(name);
			this.show = { tool: h.tool, t: 0, hold: quiet ? HINT.quiet : HINT.full, quiet, ending: null };
			this.label.set(words);
		}
		this.wasUse = use;
		const s = this.show;
		if (!s) return;
		if (!use || h.tool !== s.tool) s.ending ??= 0; // (back to the dock, put back, or another tool)
		if (use && h.pressed) { store?.toolsUsed?.add(name); s.ending ??= 0; } // (its first pinch: it has said what it had to)
		s.t += dt;
		if (s.ending !== null) s.ending += dt;
		const a = hintAlpha(s.t, s.hold, s.ending) * (s.quiet ? HINT.quietOpacity : 1);
		if (a <= 0 && (s.ending !== null || s.t > s.hold)) { this.show = null; this.label.mesh.visible = false; return; }
		this.label.mesh.material.opacity = a;
		this.label.mesh.visible = a > 0.01;
		// Over the tool's top, facing the eyes about the vertical, following it gently.
		const o = s.tool.object;
		if (!o) return;
		const top = this._box.setFromObject(o, false);
		const want = top.getCenter(this._eye).setY(top.max.y + HINT.above + HINT.height / 2);
		if (s.t <= dt) this.at.copy(want); else this.at.lerp(want, 1 - Math.exp(-dt / HINT.follow));
		const m = this.label.mesh, eye = xr.headWorld?.(this._head ??= new THREE.Vector3()); // (a reused vector: the Tester's review)
		m.position.copy(this.at);
		if (eye) m.rotation.set(0, Math.atan2(eye.x - this.at.x, eye.z - this.at.z), 0);
	}

	/** Leaving VR: hidden. */
	end() { this.show = null; this.wasUse = false; this.label.mesh.visible = false; }
}
