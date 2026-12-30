// Runs the real app (src/, copied to app/ by `npm run site`) inside iframes,
// with a small stand-in for the Tauri APIs that src/ uses.
const $ = (id) => document.getElementById(id);
const desk = $('mesa');
const petFrame = $('pet');
const settingsBox = $('ajustes');
const settingsFrame = settingsBox.querySelector('iframe');
const eggButton = $('ovo');
const TASKBAR = 44;

let listeners = [];
let onSettingsFocus = () => {};
let pos = { x: 0, y: 0 };

const emit = async (event, payload) => {
  listeners.filter((l) => l.event === event).forEach((l) => l.handler({ payload }));
};
const listen = async (event, handler) => { listeners.push({ event, handler }); };

// ---- Windows ----
const area = () => ({ width: desk.clientWidth, height: desk.clientHeight - TASKBAR });

function movePet({ x, y }) {
  const { width, height } = area();
  pos = {
    x: Math.max(0, Math.min(x, width - petFrame.offsetWidth)),
    y: Math.max(0, Math.min(y, height - petFrame.offsetHeight)),
  };
  petFrame.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
}

function dragPet() {
  const win = petFrame.contentWindow;
  const from = pos;
  let start = null;
  const stop = new AbortController();
  // Browsers keep sending the mouse to the iframe where the press began.
  win.addEventListener('mousemove', (e) => {
    if (!(e.buttons & 1)) return stop.abort();
    start ??= { x: e.screenX, y: e.screenY };
    movePet({ x: from.x + e.screenX - start.x, y: from.y + e.screenY - start.y });
  }, { signal: stop.signal });
  win.addEventListener('mouseup', () => stop.abort(), { signal: stop.signal });
}

const petWindow = {
  outerSize: async () => ({ width: petFrame.offsetWidth, height: petFrame.offsetHeight }),
  outerPosition: async () => pos,
  setPosition: async (p) => movePet(p),
  startDragging: async () => dragPet(),
};

const settingsWindow = {
  show: async () => { settingsBox.hidden = false; },
  hide: async () => { settingsBox.hidden = true; },
  unminimize: async () => {},
  setFocus: async () => {
    settingsFrame.contentWindow.focus();
    onSettingsFocus({ payload: true });
  },
  onCloseRequested: async () => {},
  onFocusChanged: async (handler) => { onSettingsFocus = handler; },
};

async function openSettings() {
  await settingsWindow.show();
  await settingsWindow.setFocus();
}

// ---- Commands from src-tauri/src/main.rs ----
const commands = {
  idle_seconds: () => 0,
  fetch_ics: () => null,
  // The real link is a secret: never accept one on a web page.
  set_ics_url: () => { throw 'the demo does not take calendar links, use the app'; },
  // Meeting notes need the microphone and a model on disk: only the app does that.
  model_status: () => ({ downloaded: false, downloading: false, done: 0, total: 0 }),
  download_model: () => { throw 'the demo does not take notes, use the app'; },
  recording_status: () => ({ recording: false, seconds: 0, title: null }),
  start_recording: () => { throw 'the demo does not take notes, use the app'; },
  stop_recording: () => { throw 'the demo is not taking notes'; },
  open_last_note: () => { throw 'the demo has no notes'; },
  get_notes_dir: () => 'Documents/Desktchi/reunioes',
  choose_notes_dir: () => { throw 'the demo does not take notes, use the app'; },
  reset_notes_dir: () => 'Documents/Desktchi/reunioes',
  set_claude_key: () => { throw 'the demo does not take API keys, use the app'; },
  has_claude_key: () => false,
  summarize_last_note: () => { throw 'the demo has no notes'; },
  notes_digest: () => [],
  // The notes window is only in the app.
  list_notes: () => [],
  read_note: () => { throw 'the demo has no notes'; },
  open_note: () => { throw 'the demo has no notes'; },
  summarize_note: () => { throw 'the demo has no notes'; },
  show_notes: () => { throw 'the notes window is only in the app'; },
  list_agents: () => [],
  token_status: () => [],
  set_token: () => { throw 'the demo does not take tokens, use the app'; },
  search_notes: () => [],
  choose_context_folder: () => null,
  quit: () => {
    petFrame.hidden = settingsBox.hidden = true;
    petFrame.srcdoc = settingsFrame.srcdoc = '';
    document.querySelectorAll('.controles button').forEach((b) => { b.disabled = true; });
    $('reabrir').hidden = false;
    $('reabrir').focus();
  },
};

// Called by the script that boot() puts in each iframe, before the app's own scripts.
window.attachTauri = (win, label) => {
  // Pages of the same domain share localStorage: keep the demo's state in memory.
  const memory = new Map();
  Object.defineProperty(win, 'localStorage', {
    value: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) },
  });
  win.__TAURI__ = {
    core: { invoke: async (name, args) => commands[name](args) },
    event: { emit, listen },
    app: { getVersion: async () => 'demo' },
    window: {
      getCurrentWindow: () => (label === 'main' ? petWindow : settingsWindow),
      Window: { getByLabel: async () => settingsWindow },
      currentMonitor: async () => ({ workArea: { position: { x: 0, y: 0 }, size: area() }, scaleFactor: 1 }),
    },
    dpi: { PhysicalPosition: class { constructor(x, y) { this.x = x; this.y = y; } } },
  };
};

async function page(file, label) {
  const res = await fetch(`app/${file}`);
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  // Rewrites the paths instead of using <base>, which the browser's preloader ignores.
  return (await res.text())
    .replace(/ (href|src)="/g, ' $1="app/')
    .replace('<head>', `<head><script>parent.attachTauri(window, '${label}')</script>`);
}

async function boot() {
  try {
    const [pet, settings] = await Promise.all([page('index.html', 'main'), page('settings.html', 'settings')]);
    listeners = [];
    listen('settings-current', ({ payload }) => {
      const { hatched } = payload.status;
      eggButton.textContent = hatched ? 'Começar com outro ovo' : 'Chocar o ovo';
      eggButton.dataset.comando = hatched ? 'reset-egg' : 'hatch-now';
    });
    settingsFrame.onload = () => {
      const link = settingsFrame.contentDocument.querySelector('[name=icsUrl]');
      if (link) link.disabled = true;
    };
    $('reabrir').hidden = true;
    petFrame.hidden = false;
    petFrame.srcdoc = pet;
    settingsFrame.srcdoc = settings;
    document.querySelectorAll('.controles button').forEach((b) => { b.disabled = false; });
  } catch (e) {
    console.error(e);
    $('aviso').textContent = 'Não conseguimos abrir a demonstração. Confira a conexão e recarregue a página.';
    $('aviso').hidden = false;
  }
}

// ---- Page ----
document.querySelectorAll('[data-comando]').forEach((b) => b.addEventListener('click', () => {
  emit('pet-command', b.dataset.comando);
  // Hatching takes 2.5 s: ask for the new state right after it.
  setTimeout(() => emit('settings-request'), 2700);
}));
$('abrir-ajustes').addEventListener('click', openSettings);
$('fechar-ajustes').addEventListener('click', () => { settingsWindow.hide(); $('abrir-ajustes').focus(); });
$('reabrir').addEventListener('click', boot);
new ResizeObserver(() => movePet(pos)).observe(desk);

// The settings page only asks for news while it is open, and the egg button needs them too.
setInterval(() => emit('settings-request'), 5000);

const clock = () => { $('relogio').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
clock();
setInterval(clock, 10_000);

$('tema').addEventListener('click', () => {
  const root = document.documentElement;
  const dark = root.dataset.tema ? root.dataset.tema === 'escuro' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.tema = dark ? 'claro' : 'escuro';
  try { localStorage.setItem('ct-tema', root.dataset.tema); } catch {}
});

boot();
