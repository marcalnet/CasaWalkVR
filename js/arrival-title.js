// The arrival title inside: the room's name, 1.5 m in front of you for 1.5 s just above eye level, then it fades (when no
// tip was left for the pause to show). The place's own content, drawn after the move (the presence design's P2: it was
// js/pause.js's, the pause's content is only the pause's now). Unchanged in look. Never in photos.

import * as THREE from 'three';
import { Label } from './panel.js';

export const ARRIVAL = { SHOW: 1.5, FADE: 0.3, AHEAD: 1.5, ABOVE: 0.05 }; // seconds shown, seconds of its fade (within them), metres ahead and over the eyes

export class ArrivalTitle {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.label = new Label({ height: 0.12 });
		this.mesh = this.label.mesh;
		this.mesh.name = 'arrival-title';
		this.mesh.visible = false;
		this.mesh.material.depthTest = false;
		xr.rig.add(this.mesh);
		xr.hideFromPhotos('arrival', this.mesh);
		this.t = 0;
		this.text = ''; // (its words: read by the emulator test)
		this._p = new THREE.Vector3(); this._f = new THREE.Vector3();
	}

	/** Shows `text` ahead of the eyes, in the rig (it stays where it was put). */
	show(text) {
		const head = this.xr.camera.matrix, p = this._p.setFromMatrixPosition(head);
		this._f.set(0, 0, -1).transformDirection(head);
		const yaw = Math.atan2(-this._f.x, -this._f.z);
		this.label.set(text);
		this.text = text;
		this.mesh.position.set(p.x - Math.sin(yaw) * ARRIVAL.AHEAD, p.y + ARRIVAL.ABOVE, p.z - Math.cos(yaw) * ARRIVAL.AHEAD);
		this.mesh.rotation.set(0, yaw, 0);
		this.mesh.visible = true;
		this.t = ARRIVAL.SHOW;
	}

	/** Once a frame: it fades over its last FADE seconds, then goes. */
	update(dt) {
		if (!this.mesh.visible) return;
		this.t -= dt;
		this.mesh.material.opacity = Math.min(1, Math.max(0, this.t / ARRIVAL.FADE));
		if (this.t <= 0) this.mesh.visible = false;
	}

	/** At once gone: a move between places, or the session's end. */
	end() { this.mesh.visible = false; this.t = 0; }
}
