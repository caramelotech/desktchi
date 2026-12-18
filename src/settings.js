const T = window.__TAURI__;
const form = document.getElementById('form');
const saved = document.getElementById('saved');
const errorEl = document.getElementById('s-error');
const FIELDS = ['maxHours', 'breakMinutes', 'hatchMinutes', 'remindMinutes', 'icsUrl'];

let editing = false;
form.addEventListener('input', () => { editing = true; });

T.event.listen('settings-current', ({ payload }) => {
  if (!editing) for (const f of FIELDS) form.elements[f].value = payload.settings[f];
  document.getElementById('s-active').textContent = payload.status.active;
  document.getElementById('s-egg').textContent = payload.status.egg;
  document.getElementById('s-meeting').textContent = payload.status.nextMeeting;
  errorEl.hidden = !payload.status.calendarError;
  errorEl.textContent = payload.status.calendarError ? `Calendar: ${payload.status.calendarError}` : '';
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  editing = false;
  T.event.emit('settings-save', Object.fromEntries(FIELDS.map((f) => [f, form.elements[f].value])));
  saved.textContent = 'Saved.';
  setTimeout(() => { saved.textContent = ''; }, 2500);
});

document.querySelectorAll('[data-command]').forEach((b) => {
  b.addEventListener('click', () => T.event.emit('pet-command', b.dataset.command));
});
document.getElementById('quit').addEventListener('click', () => T.core.invoke('quit'));

const win = T.window.getCurrentWindow();
win.onCloseRequested((e) => { e.preventDefault(); win.hide(); });
win.onFocusChanged(({ payload: focused }) => { if (focused) T.event.emit('settings-request'); });
setInterval(() => T.event.emit('settings-request'), 5000);
T.event.emit('settings-request');
