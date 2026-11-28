// The emulator's C7d press check, its release rule (scripts/press-rule.js):
// a glide that leaves the bands fails, in either case (the Lead, 28 Nov).

import test from 'node:test';
import assert from 'node:assert/strict';
import { pressPath, releaseOk } from '../scripts/press-rule.js';

const at = (release) => ({ release });
const snap = at({ snaps: 1, gliding: false, glideOutside: 0 });
const glide = at({ snaps: 0, gliding: true, done: true, glideOutside: 0 });
const still = at({ snaps: 0, gliding: false, glideOutside: 0 });
const out = at({ snaps: 0, gliding: true, done: true, glideOutside: 1 });
const unfinished = at({ snaps: 0, gliding: true, done: false, glideOutside: 0 });

test('the release paths: one snap, a glide inside every frame, or nothing to do', () => {
	assert.equal(pressPath(snap), 'snap');
	assert.equal(pressPath(glide), 'glide');
	assert.equal(pressPath(still), 'still');
	assert.equal(pressPath(out), null, 'a glide with a frame outside the bands is no path');
	assert.equal(pressPath(unfinished), null, 'a glide that never arrived');
	assert.equal(pressPath(at({ snaps: 2, gliding: false })), null, 'two snaps');
	assert.equal(pressPath(at(null)), null, 'no release seen');
});

test('the check: up snaps or glides inside; down glides inside or stays; a glide outside the bands fails either way', () => {
	assert.ok(releaseOk(snap, glide) && releaseOk(glide, still) && releaseOk(snap, still));
	assert.ok(!releaseOk(snap, out), 'down: a glide leaving the bands fails');
	assert.ok(!releaseOk(out, still), 'up: a glide leaving the bands fails');
	assert.ok(!releaseOk(still, still), 'up must move: from 25 cm higher a key was outside');
	assert.ok(!releaseOk(snap, snap), 'down: a snap is not expected from 15 cm lower');
});
