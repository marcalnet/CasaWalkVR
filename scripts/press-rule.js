// The emulator's C7d press check, its release rule (build 247's C7d; the
// Tester and the Lead, 28 Nov): how the door and level keys may come back
// when a press held through a change of eye height ends. Pure, so a Node test
// (tests/press-rule.test.js) proves that a glide leaving the bands fails.
//
// e.release, recorded on the frame the press ends and every glide frame after:
// { snaps: the doors' snaps since then, gliding: a glide began on release,
//   done: that glide arrived, glideOutside: its frames with a key outside
//   +10°/−60° }.

/**
 * How the doors came back: 'snap' (one snap to the end place), 'glide' (a
 * glide that arrived with every frame inside the bands), 'still' (nothing to
 * do: no snap, no glide), or null (anything else: a breach).
 */
export function pressPath(e) {
	const r = e?.release;
	if (!r) return null;
	if (r.snaps === 1 && !r.gliding) return 'snap';
	if (r.snaps === 0 && r.gliding && r.done && r.glideOutside === 0) return 'glide';
	if (r.snaps === 0 && !r.gliding) return 'still';
	return null;
}

/**
 * The check's two cases: from 25 cm higher (up) the keys were outside, so
 * they must snap or glide inside; from 15 cm lower (down) they may glide
 * inside or stay. A glide with any frame outside the bands fails either way.
 */
export function releaseOk(up, down) {
	const inside = (e) => (e?.release?.glideOutside ?? 0) === 0;
	return ['snap', 'glide'].includes(pressPath(up)) && ['glide', 'still'].includes(pressPath(down)) && inside(up) && inside(down);
}
