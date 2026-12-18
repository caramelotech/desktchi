const T = window.__TAURI__;
const form = document.getElementById('form');
const saved = document.getElementById('saved');
const errorEl = document.getElementById('s-error');
const FIELDS = ['maxHours', 'breakMinutes', 'hatchMinutes', 'remindMinutes'];
const icsInput = form.elements.icsUrl;
const removeIcs = document.getElementById('remove-ics');

let editing = false;
form.addEventListener('input', () => { editing = true; });

T.event.listen('settings-current', ({ payload }) => {
  if (!editing) for (const f of FIELDS) form.elements[f].value = payload.settings[f];
  document.getElementById('s-active').textContent = payload.status.active;
  document.getElementById('s-egg').textContent = payload.status.egg;
  document.getElementById('s-meeting').textContent = payload.status.nextMeeting;
  icsInput.placeholder = payload.status.calendarLinked ? 'Saved ••••••  (paste a new link to replace it)' : 'Paste your secret .ics link';
  removeIcs.hidden = !payload.status.calendarLinked;
  errorEl.hidden = !payload.status.calendarError;
  errorEl.textContent = payload.status.calendarError ? `Calendar: ${payload.status.calendarError}` : '';
});

const saveNumbers = () => T.event.emit('settings-save', Object.fromEntries(FIELDS.map((f) => [f, form.elements[f].value])));

function flash(text) {
  saved.textContent = text;
  setTimeout(() => { saved.textContent = ''; }, 2500);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = icsInput.value.trim();
  if (url) {
    try {
      await T.core.invoke('set_ics_url', { url });
    } catch (err) {
      errorEl.hidden = false;
      errorEl.textContent = `Calendar: ${err}`;
      return;
    }
    icsInput.value = '';
  }
  editing = false;
  saveNumbers();
  flash('Saved.');
});

removeIcs.addEventListener('click', async () => {
  await T.core.invoke('set_ics_url', { url: '' });
  saveNumbers();
  flash('Calendar link removed.');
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
