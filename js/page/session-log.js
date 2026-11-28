// The session's log on the page (docs/INTERACTION_RULES.md §16.1; the user's
// decision of 27 Nov: development only, with ?rules): after leaving VR, the
// headset's log of that session (js/dev-log.js: warnings, ownership and state
// changes, the rulebook's disagreements and breaches) shows under the files
// card, with Copy and Save, so a report can quote it. With ?record, the
// session's input (js/record.js) is offered beside it as a file to replay in
// the emulator (scripts/xr-replay.js). Built from text only (textContent),
// never from HTML.

import { saveFile } from '../photo.js';

/** Shows `lines` (the session's log) under the files card, replacing the last one; nothing when empty. */
export function showSessionLog(lines) {
	document.getElementById('session-log')?.remove();
	if (!lines?.length) return;
	const text = lines.join('\n');
	const section = document.createElement('section');
	section.id = 'session-log';
	const title = document.createElement('h2');
	title.textContent = 'Session log (development)';
	const pre = document.createElement('pre');
	pre.className = 'hint';
	Object.assign(pre.style, { maxHeight: '12em', overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: '0.75em' }); // (set through the style object: the page's policy forbids inline style text)
	pre.textContent = text;
	const copy = document.createElement('button');
	copy.textContent = 'Copy';
	copy.addEventListener('click', () => navigator.clipboard?.writeText(text).then(() => { copy.textContent = 'Copied'; }, () => { copy.textContent = 'Copy failed'; }));
	const save = document.createElement('button');
	save.textContent = 'Save';
	save.addEventListener('click', () => saveFile(new Blob([text], { type: 'text/plain' }), `casawalk-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`));
	section.append(title, pre, copy, save);
	(document.getElementById('photos-section') ?? document.getElementById('panel')).after(section);
}

/** ?record: the last session's recording (js/record.js Recorder, after end()) offered as a file under the files card, replacing the last one; written frame by frame, never as one string. */
export function showRecording(recorder) {
	document.getElementById('session-recording')?.remove();
	const file = recorder?.kept;
	if (!file?.frames?.length) return;
	const section = document.createElement('section');
	section.id = 'session-recording';
	const title = document.createElement('h2');
	title.textContent = 'Recording (development)';
	const line = document.createElement('p');
	line.className = 'hint';
	line.textContent = `${file.frames.length} frames, ${Math.round(file.seconds)} s of input (poses and buttons only). Replay it with: node scripts/xr-replay.js <file>`;
	const save = document.createElement('button');
	save.textContent = 'Save';
	save.addEventListener('click', () => saveFile(new Blob(recorder.parts(), { type: 'application/json' }), `casawalk-recording-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`));
	section.append(title, line, save);
	(document.getElementById('session-log') ?? document.getElementById('photos-section') ?? document.getElementById('panel')).after(section);
}
