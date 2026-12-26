const T = window.__TAURI__;
const form = document.getElementById('form');
const saved = document.getElementById('saved');
const errorEl = document.getElementById('s-error');
const FIELDS = ['maxHours', 'breakMinutes', 'hatchMinutes', 'remindMinutes'];
const icsError = document.getElementById('ics-error');
const icsInput = form.elements.icsUrl;
const removeIcs = document.getElementById('remove-ics');

let editing = false;
form.addEventListener('input', () => { editing = true; });

// The pet's status messages must not erase this one: it is about what was just typed.
function showIcsError(text) {
  icsError.textContent = text;
  icsError.hidden = !text;
  icsInput.setAttribute('aria-invalid', String(!!text));
}
icsInput.addEventListener('input', () => showIcsError(''));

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
      showIcsError(String(err));
      icsInput.focus();
      return;
    }
    icsInput.value = '';
  }
  showIcsError('');
  editing = false;
  saveNumbers();
  flash('Saved.');
});

removeIcs.addEventListener('click', async () => {
  try {
    await T.core.invoke('set_ics_url', { url: '' });
  } catch (err) {
    showIcsError(String(err));
    return;
  }
  showIcsError('');
  T.event.emit('pet-command', 'refresh-calendar');
  flash('Calendar link removed.');
});

document.querySelectorAll('[data-command]').forEach((b) => {
  b.addEventListener('click', () => T.event.emit('pet-command', b.dataset.command));
});
document.getElementById('new-egg').addEventListener('click', () => document.getElementById('new-egg-dialog').showModal());
document.getElementById('quit').addEventListener('click', () => T.core.invoke('quit'));

T.app.getVersion().then((v) => { document.getElementById('version').textContent = `Desktchi ${v}`; });

const win = T.window.getCurrentWindow();
let open = false;
win.onCloseRequested((e) => {
  e.preventDefault();
  open = false;
  // Drop unsaved edits, so the form shows the real settings next time.
  editing = false;
  icsInput.value = '';
  showIcsError('');
  win.hide();
});
win.onFocusChanged(({ payload: focused }) => {
  if (!focused) return;
  open = true;
  T.event.emit('settings-request');
});
setInterval(() => { if (open) T.event.emit('settings-request'); }, 5000);
T.event.emit('settings-request');
