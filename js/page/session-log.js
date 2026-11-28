// The session's log on the page (docs/INTERACTION_RULES.md §16.1; the user's
// decision of 27 Nov: development only, with ?rules): after leaving VR, the
// headset's log of that session (js/dev-log.js: warnings, ownership and state
// changes, the rulebook's disagreements and breaches) shows under the files
// card, with Copy and Save, so a report can quote it. With ?record, the
// session's input (js/record.js) is offered beside it as a file to replay in
// the emulator (scripts/xr-replay.js). With ?record or ?rules, the reports kept
// in the headset (js/report.js: §16.3b) are listed too, each saved as one zip.
// Built from text only (textContent), never from HTML.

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

/** ?record or ?rules: the session's reports (js/report.js Reporter.reports) under the files card, replacing the last list; each Download saves one zip, then lets its picture and input go (the rest go at the next Enter VR). */
export function showReports(reports) {
	document.getElementById('session-reports')?.remove();
	if (!reports?.length) return;
	const section = document.createElement('section');
	section.id = 'session-reports';
	const title = document.createElement('h2');
	title.textContent = 'Reports (development)';
	const line = document.createElement('p');
	line.className = 'hint';
	line.textContent = 'Each holds the picture as you saw it (hands, keys and tools included), the last minute of input, the rules\' state and the log. To send one, attach the file.';
	const caution = document.createElement('p');
	caution.className = 'hint';
	caution.textContent = 'The picture shows the home as drawn: use a sample home, or one you\'re happy to share, when it goes to someone else.'; // (docs/INTERACTION_RULES.md §16.3b)
	section.append(title, line, caution);
	for (const r of reports) {
		const row = document.createElement('p');
		const what = document.createElement('span');
		what.textContent = `${r.at.toLocaleTimeString()} · ${r.view.width} x ${r.view.height} `;
		const save = document.createElement('button');
		save.textContent = 'Download';
		save.addEventListener('click', async () => {
			save.disabled = true;
			try {
				const { reportZip, reportName } = await import('../report.js'); // (development only: report.js and fflate load on the first Download)
				saveFile(await reportZip(r), reportName(r.at));
				r.picture = r.input = null; // (saved: its picture and input let go, the memory back; one download each)
				save.textContent = 'Saved';
			} catch (e) {
				console.warn('The report could not be saved', e);
				save.disabled = false;
			}
		});
		row.append(what, save);
		section.append(row);
	}
	(document.getElementById('session-recording') ?? document.getElementById('session-log') ?? document.getElementById('photos-section') ?? document.getElementById('panel')).after(section);
}
