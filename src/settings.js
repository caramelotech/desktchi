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
  if (!editing) {
    for (const f of FIELDS) form.elements[f].value = payload.settings[f];
    form.elements.notes.checked = payload.settings.notes;
    form.elements.notesModel.value = payload.settings.notesModel;
    form.elements.keepAudio.checked = payload.settings.keepAudio;
    form.elements.summary.value = payload.settings.summary;
    form.elements.ollamaModel.value = payload.settings.ollamaModel;
    form.elements.help.value = payload.settings.help;
    form.elements.myName.value = payload.settings.myName;
    form.elements.workStart.value = payload.settings.workStart;
    form.elements.workEnd.value = payload.settings.workEnd;
    showSummary();
    showModel();
  }
  document.getElementById('s-active').textContent = payload.status.active;
  document.getElementById('s-egg').textContent = payload.status.egg;
  document.getElementById('s-meeting').textContent = payload.status.nextMeeting;
  icsInput.placeholder = payload.status.calendarLinked ? 'Saved ••••••  (paste a new link to replace it)' : 'Paste your secret .ics link';
  removeIcs.hidden = !payload.status.calendarLinked;
  errorEl.hidden = !payload.status.calendarError;
  errorEl.textContent = payload.status.calendarError ? `Calendar: ${payload.status.calendarError}` : '';
});

const saveSettings = () => T.event.emit('settings-save', {
  ...Object.fromEntries(FIELDS.map((f) => [f, form.elements[f].value])),
  notes: form.elements.notes.checked,
  notesModel: form.elements.notesModel.value,
  keepAudio: form.elements.keepAudio.checked,
  summary: form.elements.summary.value,
  ollamaModel: form.elements.ollamaModel.value.trim(),
  help: form.elements.help.value,
  myName: form.elements.myName.value.trim(),
  workStart: form.elements.workStart.value,
  workEnd: form.elements.workEnd.value,
});

// ---- Summary model ----
const claudeKeyStatus = document.getElementById('claude-key-status');
async function showSummary() {
  const choice = form.elements.summary.value;
  document.querySelectorAll('[data-summary]').forEach((el) => { el.hidden = el.dataset.summary !== choice; });
  if (choice === 'claude') {
    const saved = await T.core.invoke('has_claude_key').catch(() => false);
    claudeKeyStatus.textContent = saved ? 'Key saved in your system keychain.' : 'No key saved yet.';
  }
}
form.elements.summary.addEventListener('change', showSummary);

// ---- Transcription model: downloaded only when notes are turned on ----
const modelStatus = document.getElementById('model-status');
let modelTimer;
const mb = (bytes) => `${Math.round(bytes / 1e6)} MB`;

async function showModel() {
  clearTimeout(modelTimer);
  let s;
  try {
    s = await T.core.invoke('model_status', { size: form.elements.notesModel.value });
  } catch (err) {
    modelStatus.textContent = String(err);
    return s;
  }
  if (s.downloading) {
    modelStatus.textContent = s.total ? `Downloading… ${mb(s.done)} of ${mb(s.total)}` : 'Downloading…';
    modelTimer = setTimeout(showModel, 1000);
  } else {
    modelStatus.textContent = s.downloaded ? 'Model ready.' : 'Downloads when you turn notes on and save.';
  }
  return s;
}
form.elements.notesModel.addEventListener('change', showModel);

// ---- Notes folder: picked in a system dialog opened by Rust ----
const notesDir = document.getElementById('notes-dir');
const showNotesDir = (p) => p.then((dir) => { notesDir.textContent = dir; }).catch((err) => { notesDir.textContent = String(err); });
document.getElementById('choose-notes-dir').addEventListener('click', () => showNotesDir(T.core.invoke('choose_notes_dir')));
document.getElementById('reset-notes-dir').addEventListener('click', () => showNotesDir(T.core.invoke('reset_notes_dir')));
showNotesDir(T.core.invoke('get_notes_dir'));

async function downloadModel() {
  const size = form.elements.notesModel.value;
  const download = T.core.invoke('download_model', { size });
  setTimeout(showModel, 300); // after Rust marks the download as started
  try {
    await download;
  } catch (err) {
    modelStatus.textContent = String(err);
    return;
  }
  showModel();
}

function flash(text) {
  saved.textContent = text;
  setTimeout(() => { saved.textContent = ''; }, 2500);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const claudeKey = form.elements.claudeKey.value.trim();
  if (claudeKey) {
    try {
      await T.core.invoke('set_claude_key', { key: claudeKey });
    } catch (err) {
      claudeKeyStatus.textContent = String(err);
      form.elements.claudeKey.focus();
      return;
    }
    form.elements.claudeKey.value = '';
    showSummary();
  }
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
  saveSettings();
  flash('Saved.');
  if (form.elements.notes.checked && !(await showModel())?.downloaded) downloadModel();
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
  form.elements.claudeKey.value = '';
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
