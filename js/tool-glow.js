// The glow of a tool ready to use (build-215 asks C10 §5; the user: "a
// glowing effect when the tool is ready to use, like in a video game"),
// second round (build 247's C2, the Designer: the 3 mm additive rim shimmered
// like a glitch and vanished on white). Three layers, coming on with the tool
// itself switching on (the camera's screen, the meter's beam, the marker's
// aim dot):
//
//   Halo      one quad behind the tool, turned to you: a soft radial
//             gradient, alpha (1 - r)² x 0.55 x strength, 1.6 x the tool's
//             longest side across; normal blending (it shows on white and on
//             dark), depth tested (the tool and its screens cover it).
//   Rim       the fresnel shell round its silhouette: the body (never its
//             screens, meshes of their own) pushed out along smoothed normals
//             by WIDTH (6 mm; the marker 4 mm), back faces only, exponent 1.5,
//             normal blending, alpha 0.8 x strength.
//   Tint      the tool's own surface: an orange emissive, 0.18 x strength (its
//             own copy of the tools' shared material; no draw call).
//   Colour    the theme's accent (BADGE.orb.fill): the colour of "this acts".
//   Strength  entering use mode, 0 to 1 in 0.15 s, the halo popping from 0.85
//             to its size; then a clear pulse between 0.55 and 0.85, a sine
//             over 1.6 s; back in the dock it fades to 0 in 0.3 s; it fades
//             with the tool when tracking is lost.
//   Never in photos, nor in the camera's viewfinder (the interface layer).
//   Two draw calls per held tool in use (halo, rim). If it still reads as a
//   glitch on the headset, all three go (the Designer: one round, not two).
// Pure enough: glowAt() (the strength over time) runs in Node tests.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { BADGE } from './theme.js';

const TINT = new THREE.Color(BADGE.orb.fill);

export const GLOW = {
	WIDTH: { camera: 0.006, meter: 0.006, marker: 0.004 }, // the rim's width out from the surface (m)
	PULSE: [0.55, 0.85], PERIOD: 1.6, // in use: a sine between these, over this (s)
	SWELL: 0.15, FADE: 0.3, // seconds: up to 100% entering use mode, out in the dock
	POWER: 1.5, RIM: 0.8, // the fresnel's exponent; the rim's alpha at full strength
	HALO: { size: 1.6, alpha: 0.55, pop: 0.85 }, // the halo: across, x the tool's longest side; its peak alpha; its scale as it pops in
	TINT: 0.18, // the tool's emissive tint at full strength
};

/**
 * The glow's strength (0..1), s seconds into use mode (s < 0: not in use; out
 * the seconds since it left use mode, from the strength it had then, from).
 */
export function glowAt(s, { out = null, from = GLOW.PULSE[1] } = {}) {
	if (out !== null) return Math.max(0, from * (1 - out / GLOW.FADE));
	if (s < 0) return 0;
	if (s < GLOW.SWELL) return s / GLOW.SWELL;
	const [lo, hi] = GLOW.PULSE, t = s - GLOW.SWELL;
	return (lo + hi) / 2 + (hi - lo) / 2 * Math.cos((t / GLOW.PERIOD) * Math.PI * 2); // (the pulse from its top, 0.85, just after the swell's 1)
}

const VERTEX = `
varying vec3 vN;
varying vec3 vV;
void main() {
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	vN = normalize(normalMatrix * normal);
	vV = normalize(-mv.xyz);
	gl_Position = projectionMatrix * mv;
}`;
const FRAGMENT = `
uniform vec3 colour;
uniform float strength;
uniform float power;
uniform float rim;
varying vec3 vN;
varying vec3 vV;
void main() {
	float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), power);
	gl_FragColor = vec4(colour, f * strength * rim);
}`;
const HALO_VERTEX = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const HALO_FRAGMENT = `
uniform vec3 colour;
uniform float strength;
uniform float peak;
varying vec2 vUv;
void main() {
	float r = min(1.0, length(vUv * 2.0 - 1.0));
	gl_FragColor = vec4(colour, (1.0 - r) * (1.0 - r) * peak * strength);
}`;

/** The halo: a unit quad (scaled to its size each frame), turned to you, never hit by a ray. */
export function haloOf() {
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
		uniforms: { colour: { value: new THREE.Color(BADGE.orb.fill) }, strength: { value: 0 }, peak: { value: GLOW.HALO.alpha } },
		vertexShader: HALO_VERTEX, fragmentShader: HALO_FRAGMENT,
		transparent: true, depthWrite: false, depthTest: true, blending: THREE.NormalBlending,
	}));
	mesh.name = 'tool-halo';
	mesh.raycast = () => {};
	mesh.visible = false;
	return mesh;
}

/** The shell of a tool's body (its meshes named "<tool>:..."), pushed out by width (m, in the tool's own space). */
export function shellOf(object, width) {
	object.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(object.matrixWorld).invert(), parts = [];
	object.traverse((m) => {
		if (!m.isMesh || !m.name.startsWith(`${object.name}:`)) return; // (the body: the screens, the viewfinder, cues and prints are meshes of their own)
		const g = new THREE.BufferGeometry().setAttribute('position', m.geometry.attributes.position.clone());
		if (m.geometry.index) g.setIndex(m.geometry.index.clone());
		parts.push(g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)));
	});
	if (!parts.length) return null;
	const geo = mergeVertices(mergeGeometries(parts, false), 1e-5); // (shared vertices: smooth normals, so the shell closes at the edges)
	geo.computeVertexNormals();
	const pos = geo.attributes.position, nor = geo.attributes.normal;
	for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) + nor.getX(i) * width, pos.getY(i) + nor.getY(i) * width, pos.getZ(i) + nor.getZ(i) * width);
	const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
		uniforms: { colour: { value: new THREE.Color(BADGE.orb.fill) }, strength: { value: 0 }, power: { value: GLOW.POWER }, rim: { value: GLOW.RIM } },
		vertexShader: VERTEX, fragmentShader: FRAGMENT,
		side: THREE.BackSide, blending: THREE.NormalBlending, transparent: true, depthWrite: false, depthTest: true,
	}));
	mesh.name = 'tool-glow';
	mesh.raycast = () => {};
	mesh.visible = false;
	return mesh;
}

export class ToolGlow {
	/** xr: the XRExperience. */
	constructor(xr) {
		this.xr = xr;
		this.glows = new Map(); // tool -> { mesh, s (seconds in use, or -1), out (seconds since it left use, or null), from }
	}

	glowOf(tool) {
		let g = this.glows.get(tool);
		if (g) return g;
		const o = tool.object, mesh = shellOf(o, GLOW.WIDTH[tool.name] ?? 0.006);
		if (mesh) { o.add(mesh); this.xr.hideFromPhotos(mesh); }
		// The halo's size and middle, from the tool's body (its own space).
		o.updateMatrixWorld(true);
		const inv = new THREE.Matrix4().copy(o.matrixWorld).invert(), box = new THREE.Box3(), b = new THREE.Box3();
		o.traverse((m) => { if (m.isMesh && m.name.startsWith(`${o.name}:`)) { m.geometry.computeBoundingBox(); box.union(b.copy(m.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld))); } });
		const size = box.isEmpty() ? new THREE.Vector3(0.1, 0.1, 0.1) : box.getSize(new THREE.Vector3());
		const halo = this.xr.scene ? haloOf() : null;
		if (halo) { this.xr.scene.add(halo); this.xr.hideFromPhotos(halo); }
		// The tint: the body's own copy of the tools' shared material (the other tools never tint with it).
		const tinted = [];
		o.traverse((m) => { if (m.isMesh && m.name.startsWith(`${o.name}:`) && m.material?.emissive) { m.material = m.material.clone(); tinted.push(m.material); } });
		g = { mesh, halo, centre: box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3()), across: Math.max(size.x, size.y, size.z) * GLOW.HALO.size, tinted, s: -1, out: null, from: 0 };
		this.glows.set(tool, g);
		return g;
	}

	/** Once a frame (after the tools): each tool's glow from its mode. */
	update(dt) {
		const xr = this.xr, held = xr.tools?.held, eye = xr.headWorld?.(), at = this._at ??= new THREE.Vector3(), away = this._aw ??= new THREE.Vector3(), sc = this._sc ??= new THREE.Vector3();
		for (const tool of xr.tools?.tools ?? []) {
			const g = this.glowOf(tool), use = held?.tool === tool && held.mode === 'use';
			if (use) { if (g.s < 0) { g.s = 0; g.out = null; } else g.s += dt; }
			else if (g.s >= 0) { g.from = glowAt(g.s); g.s = -1; g.out = 0; }
			else if (g.out !== null) g.out += dt;
			const k = g.out !== null ? glowAt(-1, { out: g.out, from: g.from }) : glowAt(g.s);
			if (g.out !== null && k <= 0) g.out = null;
			const shown = k > 0.002 && tool.object.visible;
			for (const m of g.tinted) m.emissive.copy(TINT).multiplyScalar(GLOW.TINT * k);
			if (g.mesh) { g.mesh.material.uniforms.strength.value = k; g.mesh.visible = shown; }
			if (g.halo) {
				g.halo.visible = shown && !!eye;
				if (!g.halo.visible) continue;
				// Behind the tool, turned to you: at its middle, pushed away from the eyes by half its size; popping in from 0.85.
				const scale = tool.object.getWorldScale(sc).x, pop = g.s >= 0 && g.s < GLOW.SWELL ? GLOW.HALO.pop + (1 - GLOW.HALO.pop) * (g.s / GLOW.SWELL) : 1;
				tool.object.localToWorld(at.copy(g.centre));
				away.copy(at).sub(eye).normalize();
				g.halo.position.copy(at).addScaledVector(away, g.across * scale / 2);
				g.halo.lookAt(eye);
				g.halo.scale.setScalar(g.across * scale * pop);
				g.halo.material.uniforms.strength.value = k;
			}
		}
	}

	/** The session ends: every glow out at once. */
	end() { for (const g of this.glows.values()) { g.s = -1; g.out = null; if (g.mesh) g.mesh.visible = false; if (g.halo) g.halo.visible = false; for (const m of g.tinted) m.emissive.setScalar(0); } }
}
