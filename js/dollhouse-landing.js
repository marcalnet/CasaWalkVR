// Where stepping inside from the scale model lands (js/xr-dollhouse.js): a
// room's clear middle facing along it, or where you point outside, clear of
// the walls, facing the house (js/rooms.js); a spot is clear when no furniture
// stands from knee to head height round a body's width. Also the helpers other
// parts borrow: headHeading (the wing, js/xr-ui.js) and houseBounds. Methods of
// the one Dollhouse (mixed in by js/xr-dollhouse.js; moved there unchanged,
// 27 Nov 2026).

import * as THREE from 'three';
import { DOWN } from './xr-targets.js';
import { yawOf } from './xr-input.js';
import { roomAt, roomLanding, alongAxis, clearOfWalls, headingOf } from './rooms.js';

// A landing spot must be free of furniture from this height above the floor
// (rugs and thresholds don't count) up to head height, around a body's width.
const CLEAR_FROM = 0.3, CLEAR_TO = 2.0;
const CLEAR_RING = [[0, 0], [0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]];

/**
 * Where a head faces, as a heading about the vertical, even looking straight
 * down or up: the forward direction flattened onto the floor, plus the head's
 * up direction flattened (looking down, the top of the head points forward;
 * looking up, backward). Like yawOf() otherwise.
 */
export function headHeading(m) {
	const e = m.elements;
	const f = new THREE.Vector3(-e[8], -e[9], -e[10]).normalize(), u = new THREE.Vector3(e[4], e[5], e[6]).normalize();
	const x = f.x - Math.sign(f.y) * u.x, z = f.z - Math.sign(f.y) * u.z;
	return Math.atan2(-x, -z);
}

/** Where stepping inside lands: methods of the Dollhouse. */
export const landingPart = {
	/** Where you are looking, as a heading in the model's own frame (it is turned on the plinth). */
	modelHeading() {
		return yawOf(this.xr.camera.matrixWorld) - this.xr.anchor.rotation.y;
	},

	/**
	 * Where stepping inside lands, for a floor point under the laser (world):
	 * { model (model-space point), yaw (heading in the model), name (the
	 * room's, or '') }. Rooms come from the Sweet Home 3D plan; a model
	 * without one (OBJ, GLB) lands where you point.
	 */
	landing(floorWorld) {
		const xr = this.xr, plan = xr.model.plan;
		const p = xr.centerer.worldToLocal(floorWorld.clone());
		const heading = this.modelHeading();
		if (!plan) return { model: p, yaw: heading, name: '' };
		const room = roomAt(plan, p.x, p.y, p.z);
		if (room) {
			// (Worked out once per room and model: its clear middle and long direction.)
			room.landing ??= roomLanding(room, (x, z) => this.isClear(x, room.floorY, z));
			const l = room.landing;
			if (l) return { model: new THREE.Vector3(l.x, room.floorY, l.z), yaw: alongAxis(l.axis, heading), name: room.name };
		}
		// Outside: clear of the walls, facing the middle of the house.
		const [x, z] = clearOfWalls(plan, p.x, p.y, p.z);
		const c = xr.model.bounds.getCenter(new THREE.Vector3());
		const towards = Math.hypot(c.x - x, c.z - z) > 0.5 ? headingOf([c.x - x, c.z - z]) : heading;
		return { model: new THREE.Vector3(x, p.y, z), yaw: towards, name: '' };
	},

	/** True if a body can stand at model point (x, z) on a floor at floorY: no furniture or wall from knee to head height. */
	isClear(x, floorY, z) {
		const xr = this.xr, ray = this.clearRay, obstacles = xr.targets().obstacles;
		const scale = xr.anchor.scale.x; // model metres -> world metres
		const o = new THREE.Vector3();
		for (const [dx, dz] of CLEAR_RING) {
			xr.centerer.localToWorld(o.set(x + dx, floorY + CLEAR_TO, z + dz));
			ray.set(o, DOWN);
			ray.far = (CLEAR_TO - CLEAR_FROM) * scale;
			if (ray.intersectObjects(obstacles, false).length) return false;
		}
		return true;
	},
};

/**
 * The house in a model (model space; the interaction harmony's conflict 13):
 * the footprint of its covered rooms (the ceilings layer: the deck, the drive
 * and the garden have none), from the bottom of the model up to the highest
 * wall, floor, ceiling or piece (a roof) standing on that footprint. Trees,
 * paving and lawn outside it don't count. A model without ceilings (OBJ, GLB,
 * or a plan with no covered room): its whole box.
 */
export function houseBounds(model) {
	const all = model?.bounds;
	const ceilings = model?.layers?.ceilings;
	if (!all || !model.plan || !ceilings?.children.length) return all?.clone() ?? null;
	const foot = new THREE.Box3();
	for (const m of ceilings.children) { m.geometry.computeBoundingBox(); foot.union(m.geometry.boundingBox); }
	if (foot.isEmpty()) return all.clone();
	const E = 0.01, out = new THREE.Box3(new THREE.Vector3(foot.min.x, all.min.y, foot.min.z), new THREE.Vector3(foot.max.x, foot.max.y, foot.max.z));
	for (const name of ['walls', 'floors', 'main']) for (const m of model.layers[name]?.children ?? []) {
		const pos = m.geometry?.attributes?.position;
		if (!pos) continue;
		for (let i = 0; i < pos.count; i++) {
			const x = pos.getX(i), z = pos.getZ(i);
			if (x >= foot.min.x - E && x <= foot.max.x + E && z >= foot.min.z - E && z <= foot.max.z + E) out.max.y = Math.max(out.max.y, pos.getY(i));
		}
	}
	return out;
}
