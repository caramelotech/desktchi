//! Meeting notes (RFC 001, phase 1): microphone capture, local transcription, model download.
//!
//! Three threads per recording:
//! - **capture** owns the cpal stream (it can't move between threads on every system) and only
//!   copies samples into a channel, so the audio callback never waits;
//! - **chunker** turns them into 16 kHz mono, cuts ~30 s pieces at the quietest moment (a hard
//!   cut in the middle of a word made Whisper invent text in the spike) and queues them;
//! - **transcriber** runs Whisper on each piece with 2 threads at low priority, so the call
//!   keeps its CPU.
//!
//! The queue has a limit. When the transcription falls too far behind, new pieces are dropped
//! and the note says which stretch is missing, instead of the audio piling up in memory.
//!
//! The audio is never written to disk unless the person asked to keep it. Nothing here goes to
//! the network except the model download, which is checked against a known SHA-256.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

use crate::notes::{self, Meeting, Segment, Summarized};
use crate::summary;

const RATE: usize = 16_000;
const PIECE: usize = 30 * RATE;
/// Where to look for a quiet moment before the end of a piece.
const LOOKBACK: usize = 5 * RATE;
const WINDOW: usize = RATE / 5;
/// Pieces quieter than this are skipped: Whisper tends to invent words in silence.
const SILENCE_RMS: f32 = 0.002;
const THREADS: i32 = 2;
/// Pieces waiting for Whisper: 20 minutes of audio, about 77 MB.
const MAX_QUEUE: usize = 40;
/// Input made only of exact zeros for this long means the system is not giving us the
/// microphone (macOS and Windows both do that when access is denied).
const DENIED_AFTER: usize = 5;

/// Model sizes offered to the person (RFC 001, section 7.1, and docs/spikes/001): `tiny` makes
/// too many mistakes in Portuguese, and `large` is too heavy to run during a call.
/// SHA-256 and size from Hugging Face (`/api/models/ggerganov/whisper.cpp/tree/main`).
pub const MODELS: [(&str, &str, u64); 3] = [
    ("base", "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe", 147_951_465),
    ("small", "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b", 487_601_967),
    ("medium", "6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208", 1_533_763_059),
];

fn model(size: &str) -> Result<(&'static str, u64), String> {
    MODELS.iter().find(|m| m.0 == size).map(|m| (m.1, m.2)).ok_or_else(|| format!("Unknown model: {size}"))
}

fn model_file(app: &AppHandle, size: &str) -> Result<PathBuf, String> {
    model(size)?;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    Ok(dir.join(format!("ggml-{size}.bin")))
}

// ---- Notes folder ----
// Chosen in a system dialog opened from Rust and kept in the app's config folder, so the
// webview never hands Rust a path to write to.

fn notes_dir_setting(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("notes-dir.txt"))
}

fn default_notes_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().document_dir().map_err(|e| e.to_string())?.join("Desktchi").join("reunioes"))
}

fn notes_dir(app: &AppHandle) -> Result<PathBuf, String> {
    match std::fs::read_to_string(notes_dir_setting(app)?) {
        Ok(saved) if Path::new(saved.trim()).is_absolute() => Ok(PathBuf::from(saved.trim())),
        _ => default_notes_dir(app),
    }
}

/// Where notes go, to show in the settings.
#[tauri::command]
pub fn get_notes_dir(app: AppHandle) -> Result<String, String> {
    Ok(notes_dir(&app)?.to_string_lossy().into_owned())
}

/// Opens the system folder picker. Returns the folder in use afterwards.
#[tauri::command]
pub async fn choose_notes_dir(app: AppHandle) -> Result<String, String> {
    let start = notes_dir(&app)?;
    let picked = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || app.dialog().file().set_title("Folder for meeting notes").set_directory(start).blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(folder) = picked {
        let folder = folder.into_path().map_err(|e| e.to_string())?;
        let setting = notes_dir_setting(&app)?;
        std::fs::create_dir_all(setting.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(setting, folder.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
    }
    get_notes_dir(app)
}

#[tauri::command]
pub fn reset_notes_dir(app: AppHandle) -> Result<String, String> {
    match std::fs::remove_file(notes_dir_setting(&app)?) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.to_string()),
    }
    get_notes_dir(app)
}

// ---- Model download ----

#[derive(Default)]
pub struct Download {
    size: Mutex<Option<String>>,
    done: AtomicU64,
    total: AtomicU64,
}

#[derive(Serialize)]
pub struct ModelStatus {
    downloaded: bool,
    downloading: bool,
    done: u64,
    total: u64,
}

#[tauri::command]
pub fn model_status(app: AppHandle, size: String, dl: tauri::State<Arc<Download>>) -> Result<ModelStatus, String> {
    let downloading = dl.size.lock().unwrap().as_deref() == Some(size.as_str());
    Ok(ModelStatus {
        downloaded: model_file(&app, &size)?.exists(),
        downloading,
        done: if downloading { dl.done.load(Ordering::Relaxed) } else { 0 },
        total: if downloading { dl.total.load(Ordering::Relaxed) } else { 0 },
    })
}

/// Downloads a Whisper model once, only when the person turns notes on.
#[tauri::command]
pub async fn download_model(app: AppHandle, size: String, dl: tauri::State<'_, Arc<Download>>) -> Result<(), String> {
    let path = model_file(&app, &size)?;
    if path.exists() {
        return Ok(());
    }
    {
        let mut current = dl.size.lock().unwrap();
        if current.is_some() {
            return Err("A model is already downloading.".into());
        }
        *current = Some(size.clone());
    }
    let dl = Arc::clone(&dl);
    let result = tauri::async_runtime::spawn_blocking({
        let dl = Arc::clone(&dl);
        move || fetch_model(&size, &path, &dl)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    *dl.size.lock().unwrap() = None;
    result
}

fn fetch_model(size: &str, path: &Path, dl: &Download) -> Result<(), String> {
    let (sha256, total) = model(size)?;
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let url = format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{size}.bin");
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(20)).build();
    let response = agent.get(&url).call().map_err(|e| format!("Could not download the model: {e}"))?;
    dl.total.store(total, Ordering::Relaxed);
    dl.done.store(0, Ordering::Relaxed);
    // A partial file never looks like a model: it gets its real name only when complete and checked.
    let part = path.with_extension("part");
    let result = (|| {
        let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
        let mut hash = Sha256::new();
        // Never more than the expected size, whatever the server sends.
        let mut reader = response.into_reader().take(total + 1);
        let mut buf = vec![0u8; 1 << 16];
        loop {
            let n = reader.read(&mut buf).map_err(|e| format!("The download stopped: {e}"))?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
            out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            dl.done.fetch_add(n as u64, Ordering::Relaxed);
        }
        out.sync_all().map_err(|e| e.to_string())?;
        check_download(dl.done.load(Ordering::Relaxed), &hex(&hash.finalize()), total, sha256)
    })();
    match result {
        Ok(()) => std::fs::rename(&part, path).map_err(|e| e.to_string()),
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            Err(e)
        }
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn check_download(got_size: u64, got_sha256: &str, size: u64, sha256: &str) -> Result<(), String> {
    if got_size != size {
        return Err("The download was incomplete. Try again.".into());
    }
    if got_sha256 != sha256 {
        return Err("The downloaded model is not the expected file, so it was deleted.".into());
    }
    Ok(())
}

// ---- Recording ----

#[derive(Deserialize, Clone)]
pub struct MeetingInfo {
    title: String,
    /// Local date and time, from the webview, which knows the person's time zone.
    date: String,
    start: String,
    attendees: Vec<String>,
}

struct Active {
    meeting: MeetingInfo,
    started: Instant,
    dir: PathBuf,
    /// Only when the person asked to keep the audio.
    wav: Option<PathBuf>,
    stop: Arc<AtomicBool>,
    capture: JoinHandle<Result<(), String>>,
    chunker: JoinHandle<Chunked>,
    transcriber: JoinHandle<Transcript>,
}

#[derive(Default)]
pub struct Recorder {
    active: Mutex<Option<Active>>,
    last: Mutex<Option<LastNote>>,
}

/// What the summary needs from the last note, kept until the next recording.
#[derive(Clone)]
struct LastNote {
    path: PathBuf,
    meeting: MeetingInfo,
    lines: Vec<(u32, String)>,
}

impl LastNote {
    fn meeting(&self) -> Meeting<'_> {
        let m = &self.meeting;
        Meeting { title: &m.title, date: &m.date, start: &m.start, attendees: &m.attendees, warned_attendees: true }
    }

    fn segments(&self) -> Vec<Segment<'_>> {
        self.lines.iter().map(|(at, text)| Segment { at: *at, text }).collect()
    }
}

#[derive(Serialize)]
pub struct RecordingStatus {
    recording: bool,
    seconds: u64,
    title: Option<String>,
}

#[tauri::command]
pub fn recording_status(rec: tauri::State<Arc<Recorder>>) -> RecordingStatus {
    let active = rec.active.lock().unwrap();
    RecordingStatus {
        recording: active.is_some(),
        seconds: active.as_ref().map_or(0, |a| a.started.elapsed().as_secs()),
        title: active.as_ref().map(|a| a.meeting.title.clone()),
    }
}

#[tauri::command]
pub fn start_recording(
    app: AppHandle,
    meeting: MeetingInfo,
    model: String,
    keep_audio: bool,
    rec: tauri::State<Arc<Recorder>>,
) -> Result<(), String> {
    let mut active = rec.active.lock().unwrap();
    if active.is_some() {
        return Err("Already taking notes.".into());
    }
    let model_path = model_file(&app, &model)?;
    if !model_path.exists() {
        return Err("The transcription model is not downloaded yet.".into());
    }
    let dir = notes_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Can't use the notes folder: {e}"))?;

    let stop = Arc::new(AtomicBool::new(false));
    let (raw_tx, raw_rx) = mpsc::channel();
    let (ready_tx, ready_rx) = mpsc::channel();
    let capture = std::thread::spawn({
        let stop = Arc::clone(&stop);
        move || capture(raw_tx, stop, ready_tx)
    });
    // Fail now, while the person is looking, if there is no microphone.
    let rate_channels = match ready_rx.recv_timeout(Duration::from_secs(10)) {
        Ok(Ok(rc)) => rc,
        Ok(Err(e)) => return Err(e),
        Err(_) => {
            stop.store(true, Ordering::Relaxed);
            return Err("The microphone did not answer.".into());
        }
    };
    let wav = keep_audio.then(|| dir.join(".desktchi-recording.wav"));
    let wav_writer = match &wav {
        Some(path) => match hound::WavWriter::create(path, wav_spec()) {
            Ok(w) => Some(w),
            Err(e) => {
                stop.store(true, Ordering::Relaxed);
                return Err(format!("Can't save the audio: {e}"));
            }
        },
        None => None,
    };
    let (piece_tx, piece_rx) = mpsc::sync_channel(MAX_QUEUE);
    let chunker = std::thread::spawn({
        let app = app.clone();
        move || {
            chunk(raw_rx, rate_channels, piece_tx, wav_writer, || {
                let _ = app.emit("recording-silent", ());
            })
        }
    });
    let transcriber = std::thread::spawn(move || transcribe(&model_path, piece_rx));
    *active = Some(Active { meeting, started: Instant::now(), dir, wav, stop, capture, chunker, transcriber });
    drop(active);
    set_tray(&app, true);
    Ok(())
}

/// Stops, finishes the transcription and saves the note. Returns the note's file name.
#[tauri::command]
pub async fn stop_recording(app: AppHandle, rec: tauri::State<'_, Arc<Recorder>>) -> Result<String, String> {
    let Some(active) = rec.active.lock().unwrap().take() else {
        return Err("Not taking notes.".into());
    };
    set_tray(&app, false);
    let rec = Arc::clone(&rec);
    tauri::async_runtime::spawn_blocking(move || {
        active.stop.store(true, Ordering::Relaxed);
        let capture_error = active.capture.join().map_err(|_| "The recording crashed.".to_string())?.err();
        let chunked = active.chunker.join().map_err(|_| "The recording crashed.".to_string())?;
        let transcript = active.transcriber.join().map_err(|_| "The transcription crashed.".to_string())?;

        let m = &active.meeting;
        let path = notes::note_path(&active.dir, &m.date, &m.title);
        let mut lines = transcript.segments;
        lines.extend(chunked.gaps.iter().map(|&(from, to)| {
            (from, format!("[{} a {} não transcrito: a transcrição ficou para trás]", clock(from), clock(to)))
        }));
        lines.sort_by_key(|l| l.0);
        let last = LastNote { path: path.clone(), meeting: m.clone(), lines };
        std::fs::write(&path, notes::render(&last.meeting(), &last.segments(), None)).map_err(|e| e.to_string())?;
        let _ = app.emit("notes-changed", ());
        if let Some(wav) = &active.wav {
            std::fs::rename(wav, path.with_extension("wav")).map_err(|e| e.to_string())?;
        }
        *rec.last.lock().unwrap() = Some(last);

        if !chunked.heard {
            return Err(DENIED.into());
        }
        if let Some(e) = transcript.error.or(chunked.error).or(capture_error) {
            return Err(format!("The note was saved, but something went wrong: {e}"));
        }
        Ok(path.file_name().unwrap().to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(target_os = "macos")]
const DENIED: &str = "The note was saved, but the microphone gave only silence. Allow Desktchi in System Settings → Privacy & Security → Microphone.";
#[cfg(not(target_os = "macos"))]
const DENIED: &str = "The note was saved, but the microphone gave only silence. Allow microphone access in Settings → Privacy & security → Microphone.";

fn clock(seconds: u32) -> String {
    format!("{:02}:{:02}:{:02}", seconds / 3600, seconds / 60 % 60, seconds % 60)
}

/// Opens the last saved note in the app chosen in the settings, and says which one opened it.
/// Takes no path from the webview: only the choice.
#[tauri::command]
pub fn open_last_note(rec: tauri::State<Arc<Recorder>>, with: Option<crate::open::OpenWith>) -> Result<crate::open::OpenWith, String> {
    let path = rec.last.lock().unwrap().as_ref().map(|l| l.path.clone()).ok_or("No note saved yet.")?;
    crate::open::open_note(&path, with.unwrap_or(crate::open::OpenWith::Default))
}

/// Titles, dates and open tasks of the newest notes, for the pet's help during the day.
#[tauri::command]
pub async fn notes_digest(app: AppHandle) -> Result<Vec<crate::digest::NoteDigest>, String> {
    let dir = notes_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::digest::read_dir(&dir)).await.map_err(|e| e.to_string())
}

// ---- Summary (RFC 001, phase 2) ----

// The Claude API key is a secret, like the calendar link: only in the system credential store,
// never in the webview, logs or messages.
fn claude_key_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("io.github.caramelotech.desktchi", "claude-api-key").map_err(|e| e.to_string())
}

/// Saves the Claude API key. An empty key removes it.
#[tauri::command]
pub fn set_claude_key(key: String) -> Result<(), String> {
    let entry = claude_key_entry()?;
    let key = key.trim();
    if key.is_empty() {
        return match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        };
    }
    if !key.starts_with("sk-ant-") || key.chars().any(char::is_whitespace) {
        return Err("That does not look like a Claude API key (it starts with sk-ant-).".into());
    }
    entry.set_password(key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn has_claude_key() -> bool {
    claude_key_entry().is_ok_and(|e| e.get_password().is_ok())
}

/// One summary at a time: a local model uses most of the computer while it writes.
static SUMMARIZING: Mutex<()> = Mutex::new(());

/// What Improve adds to a note's own transcript: other meetings, links read with a saved
/// token, and a folder. Read before the model runs, never by the model itself.
#[derive(Default)]
struct Extra {
    context: String,
    /// Links no token could read: an agent reads them with its own connectors.
    links_for_agent: Vec<String>,
    folder: Option<PathBuf>,
    agent: Option<crate::agents::Agent>,
}

/// Summarizes one note file with the chosen model and puts the summary in it: summary,
/// sections of the format, decisions with their moment, tasks and diagram, plus an
/// `.excalidraw` copy of the diagram next to it. What the person wrote stays.
fn summarize_file(path: &Path, provider: &str, ollama_model: &str, ask: &summary::Ask, extra: &Extra) -> Result<(), String> {
    let _busy = SUMMARIZING.try_lock().map_err(|_| "Another summary is being written. Wait for it to finish.".to_string())?;
    let p = crate::library::parse(&std::fs::read_to_string(path).map_err(|e| e.to_string())?);
    if p.lines.is_empty() {
        return Err("Nothing was transcribed, so there is nothing to summarize.".into());
    }
    let prompt = summary::prompt(&p.title, &p.date, &p.attendees, &p.lines) + &extra.context;
    let (mut sum, by) = if let Some(agent) = extra.agent {
        let mut full = format!("{}\n\n{prompt}", summary::system(ask));
        if !extra.links_for_agent.is_empty() {
            full.push_str("\n\nLinks para consultar com as ferramentas de leitura que você tem (Jira, Azure DevOps, GitHub, GitLab, Figma). Só leia; não mude nada:\n");
            for l in &extra.links_for_agent {
                full.push_str(&format!("- {}\n", notes::one_line(l)));
            }
        }
        full.push_str("\n\nResponda só com o objeto JSON do resumo, sem texto antes ou depois.");
        let dir = match &extra.folder {
            Some(f) => f.clone(),
            None => std::env::temp_dir(),
        };
        let json = crate::agents::run(agent, &dir, &full, &summary::schema(ask.format))?;
        (summary::parse_summary(&json)?, format!("agente/{}", agent.id()))
    } else {
        match provider {
            "ollama" => (summary::ollama(ollama_model, ask, &prompt)?, format!("ollama/{ollama_model}")),
            "claude" => {
                let key = claude_key_entry()?.get_password().map_err(|_| "Paste a Claude API key in the settings first.".to_string())?;
                (summary::claude(&key, ask, &prompt)?, "claude/claude-opus-5-5".to_string())
            }
            _ => return Err("Choose a summary model in the settings.".into()),
        }
    };
    summary::order_sections(&mut sum, ask.format);
    summary::keep_moments(&mut sum, &p.lines.iter().map(|l| l.0).collect::<Vec<_>>());
    let drawing = summary::excalidraw(&sum.diagrama).map(|file| (format!("{}.excalidraw", stem(path)), file));
    if let Some((name, file)) = &drawing {
        std::fs::write(path.with_file_name(name), file).map_err(|e| e.to_string())?;
    }
    let block = notes::summary_block(&Summarized { summary: &sum, by: &by, drawing: drawing.as_ref().map(|d| d.0.as_str()) });
    // Read the note again: the person may have edited it while the model was writing.
    let current = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    std::fs::write(path, crate::library::replace_summary(&current, &block, &by, ask.format.id())).map_err(|e| e.to_string())
}

/// Summarizes the note just recorded, in the general format.
#[tauri::command]
pub async fn summarize_last_note(
    app: AppHandle,
    provider: String,
    ollama_model: String,
    rec: tauri::State<'_, Arc<Recorder>>,
) -> Result<(), String> {
    let path = rec.last.lock().unwrap().as_ref().map(|l| l.path.clone()).ok_or("No note to summarize.")?;
    tauri::async_runtime::spawn_blocking(move || summarize_file(&path, &provider, &ollama_model, &summary::Ask::default(), &Extra::default()))
        .await
        .map_err(|e| e.to_string())??;
    let _ = app.emit("notes-changed", ());
    Ok(())
}

// ---- Notes window ----

/// The notes Desktchi wrote in the notes folder, newest first.
#[tauri::command]
pub async fn list_notes(app: AppHandle) -> Result<Vec<crate::library::NoteItem>, String> {
    let dir = notes_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::library::list(&dir)).await.map_err(|e| e.to_string())
}

/// One note's Markdown, by file name. The webview shows it with textContent only.
#[tauri::command]
pub fn read_note(app: AppHandle, file: String) -> Result<String, String> {
    std::fs::read_to_string(crate::library::resolve(&notes_dir(&app)?, &file)?).map_err(|e| e.to_string())
}

/// Opens one note in the app chosen in the settings.
#[tauri::command]
pub fn open_note(app: AppHandle, file: String, with: crate::open::OpenWith) -> Result<crate::open::OpenWith, String> {
    crate::open::open_note(&crate::library::resolve(&notes_dir(&app)?, &file)?, with)
}

/// What the person added in Improve. Folders come as the number `choose_context_folder` gave.
#[derive(Deserialize, Default)]
pub struct ContextAsk {
    #[serde(default)]
    related: Vec<String>,
    #[serde(default)]
    links: Vec<String>,
    #[serde(default)]
    folder: Option<usize>,
    #[serde(default)]
    agent: Option<String>,
}

/// Folders the person picked in a system dialog for Improve; the webview only knows their number.
#[derive(Default)]
pub struct ContextFolders(Mutex<Vec<PathBuf>>);

#[derive(Serialize)]
pub struct PickedFolder {
    id: usize,
    name: String,
}

#[tauri::command]
pub async fn choose_context_folder(app: AppHandle, folders: tauri::State<'_, Arc<ContextFolders>>) -> Result<Option<PickedFolder>, String> {
    let picked = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || app.dialog().file().set_title("Folder or repository to read").blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(folder) = picked else { return Ok(None) };
    let folder = folder.into_path().map_err(|e| e.to_string())?;
    let name = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut list = folders.0.lock().unwrap();
    list.push(folder);
    Ok(Some(PickedFolder { id: list.len() - 1, name }))
}

/// The coding agents installed on this computer that can write a summary.
#[tauri::command]
pub fn list_agents() -> Vec<crate::agents::Found> {
    crate::agents::detect()
}

/// Which services have a token saved (never the tokens).
#[tauri::command]
pub fn token_status() -> Vec<String> {
    crate::refs::Service::ALL.into_iter().filter(|s| crate::refs::token(*s).is_some()).map(|s| s.id().to_string()).collect()
}

/// Saves or, when empty, removes a service token in the keychain.
#[tauri::command]
pub fn set_token(service: String, token: String) -> Result<(), String> {
    crate::refs::set_token(crate::refs::Service::from_id(&service).ok_or("Unknown service.")?, &token)
}

/// Search in all notes: by meaning when an embeddings model is set, by words otherwise.
#[tauri::command]
pub async fn search_notes(app: AppHandle, query: String, embed_model: String) -> Result<Vec<crate::context::Hit>, String> {
    let dir = notes_dir(&app)?;
    let index = app.path().app_data_dir().map_err(|e| e.to_string())?.join("busca.json");
    let query: String = notes::one_line(&query).chars().take(300).collect();
    tauri::async_runtime::spawn_blocking(move || {
        if embed_model.is_empty() {
            Ok(crate::context::search_words(&dir, &query))
        } else {
            crate::context::search_meaning(&dir, &index, &embed_model, &query)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Writes the summary of one note again, in a format, a length or with the person's request,
/// with other meetings, links and a folder as context. Returns notes about what was left out.
#[tauri::command]
pub async fn summarize_note(
    app: AppHandle,
    file: String,
    provider: String,
    ollama_model: String,
    ask: summary::Ask,
    context: Option<ContextAsk>,
    folders: tauri::State<'_, Arc<ContextFolders>>,
) -> Result<Vec<String>, String> {
    let dir = notes_dir(&app)?;
    let path = crate::library::resolve(&dir, &file)?;
    let context = context.unwrap_or_default();
    let folder = context.folder.and_then(|i| folders.0.lock().unwrap().get(i).cloned());
    let agent = match context.agent.as_deref() {
        Some(id) if !id.is_empty() => Some(crate::agents::Agent::from_id(id).ok_or("Unknown agent.")?),
        _ => None,
    };
    let (extra, skipped) = tauri::async_runtime::spawn_blocking(move || {
        let mut skipped = Vec::new();
        let related = crate::context::related(&dir, &context.related, &file);
        let mut references = Vec::new();
        let mut for_agent = Vec::new();
        for link in context.links.iter().map(|l| l.trim()).filter(|l| !l.is_empty()).take(crate::refs::MAX_REFS) {
            let parsed = crate::refs::parse(link);
            let token = parsed.as_ref().and_then(|p| crate::refs::token(p.service()));
            match (parsed, token) {
                (Some(p), Some(t)) => match crate::refs::fetch(&p, &t) {
                    Ok(text) => references.push((link.to_string(), text)),
                    Err(e) if agent.is_some() => {
                        skipped.push(e);
                        for_agent.push(link.to_string());
                    }
                    Err(e) => skipped.push(e),
                },
                _ if agent.is_some() => for_agent.push(link.to_string()),
                (Some(p), None) => skipped.push(format!("{}: no token saved, link left out.", p.service().id())),
                (None, _) => skipped.push(format!("Not a link Desktchi can read: {}", notes::one_line(link))),
            }
        }
        // Without an agent, a folder adds its README.
        if let (Some(f), None) = (&folder, agent) {
            match ["README.md", "readme.md", "README"].iter().find_map(|n| std::fs::read_to_string(f.join(n)).ok()) {
                Some(readme) => references.push((format!("{} (README)", f.file_name().unwrap_or_default().to_string_lossy()), readme.chars().take(8000).collect())),
                None => skipped.push("The folder has no README to read; choose an agent to read the whole folder.".into()),
            }
        }
        (Extra { context: crate::context::block(&related, &references), links_for_agent: for_agent, folder, agent }, skipped)
    })
    .await
    .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || summarize_file(&path, &provider, &ollama_model, &ask, &extra))
        .await
        .map_err(|e| e.to_string())??;
    let _ = app.emit("notes-changed", ());
    Ok(skipped)
}

/// Shows the notes window, on one note when given.
#[tauri::command]
pub fn show_notes(app: AppHandle, file: Option<String>) -> Result<(), String> {
    let win = app.get_webview_window("notes").ok_or("The notes window is missing.")?;
    let _ = win.unminimize();
    win.show().map_err(|e| e.to_string())?;
    let _ = win.set_focus();
    let _ = app.emit_to("notes", "notes-show", file.filter(|f| crate::library::safe_name(f)));
    Ok(())
}

fn stem(path: &Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

fn set_tray(app: &AppHandle, recording: bool) {
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(if recording { "Desktchi · taking notes" } else { "Desktchi" }));
        #[cfg(target_os = "macos")]
        let _ = tray.set_title(if recording { Some("● REC") } else { None });
    }
    let _ = app.emit("recording-changed", recording);
}

// ---- Threads ----

fn capture(tx: Sender<Vec<f32>>, stop: Arc<AtomicBool>, ready: Sender<Result<(usize, usize), String>>) -> Result<(), String> {
    let fail = |e: String| {
        let _ = ready.send(Err(e.clone()));
        Err(e)
    };
    let host = cpal::default_host();
    let Some(device) = host.default_input_device() else { return fail("No microphone found.".into()) };
    let config = match device.default_input_config() {
        Ok(c) => c,
        Err(e) => return fail(format!("The microphone can't be used: {e}")),
    };
    let rate_channels = (config.sample_rate() as usize, config.channels() as usize);
    let failed = Arc::new(Mutex::new(None::<String>));
    let on_error = {
        let failed = Arc::clone(&failed);
        move |e: cpal::Error| *failed.lock().unwrap() = Some(e.to_string())
    };
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => {
            let tx = tx.clone();
            device.build_input_stream(config.into(), move |d: &[f32], _: &_| { let _ = tx.send(d.to_vec()); }, on_error, None)
        }
        cpal::SampleFormat::I16 => {
            let tx = tx.clone();
            device.build_input_stream(
                config.into(),
                move |d: &[i16], _: &_| { let _ = tx.send(d.iter().map(|&s| s as f32 / 32768.0).collect()); },
                on_error,
                None,
            )
        }
        cpal::SampleFormat::U16 => {
            let tx = tx.clone();
            device.build_input_stream(
                config.into(),
                move |d: &[u16], _: &_| { let _ = tx.send(d.iter().map(|&s| (s as f32 - 32768.0) / 32768.0).collect()); },
                on_error,
                None,
            )
        }
        // Some USB microphones on Windows give 24-bit audio in 32-bit integers.
        cpal::SampleFormat::I32 => {
            let tx = tx.clone();
            device.build_input_stream(
                config.into(),
                move |d: &[i32], _: &_| { let _ = tx.send(d.iter().map(|&s| s as f32 / 2_147_483_648.0).collect()); },
                on_error,
                None,
            )
        }
        f => return fail(format!("Unsupported microphone format: {f:?}")),
    };
    let stream = match stream {
        Ok(s) => s,
        Err(e) => return fail(format!("The microphone can't be used: {e}")),
    };
    if let Err(e) = stream.play() {
        return fail(format!("The microphone can't be used: {e}"));
    }
    let _ = ready.send(Ok(rate_channels));
    while !stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(100));
    }
    drop(stream);
    drop(tx); // ends the chunker loop
    let error = failed.lock().unwrap().take();
    error.map_or(Ok(()), Err)
}

/// Mono by averaging channels, 16 kHz by linear interpolation: enough for Whisper.
struct Resampler {
    rate: usize,
    channels: usize,
    pos: f64,
    prev: f32,
}

impl Resampler {
    fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        let mono: Vec<f32> = input.chunks(self.channels).map(|f| f.iter().sum::<f32>() / f.len() as f32).collect();
        let step = self.rate as f64 / RATE as f64;
        // `pos` is relative to `prev`, the last sample of the previous call (index -1 here).
        while self.pos < mono.len() as f64 {
            let i = self.pos.floor() as isize;
            let frac = (self.pos - i as f64) as f32;
            let a = if i < 0 { self.prev } else { mono[i as usize] };
            let b = mono.get((i + 1) as usize).copied().unwrap_or(a);
            out.push(a + (b - a) * frac);
            self.pos += step;
        }
        self.pos -= mono.len() as f64;
        if let Some(&last) = mono.last() {
            self.prev = last;
        }
    }
}

fn rms(s: &[f32]) -> f32 {
    if s.is_empty() {
        return 0.0;
    }
    (s.iter().map(|x| x * x).sum::<f32>() / s.len() as f32).sqrt()
}

/// Where to end a piece: the quietest 0.2 s in its last 5 s.
fn cut_point(audio: &[f32]) -> usize {
    if audio.len() < PIECE {
        return audio.len();
    }
    let from = PIECE - LOOKBACK;
    (from..PIECE - WINDOW)
        .step_by(WINDOW / 2)
        .min_by(|&a, &b| rms(&audio[a..a + WINDOW]).total_cmp(&rms(&audio[b..b + WINDOW])))
        .map_or(PIECE, |i| i + WINDOW / 2)
}

struct Piece {
    /// Seconds since the recording started.
    at: u32,
    samples: Vec<f32>,
}

#[derive(Default)]
struct Chunked {
    /// Stretches dropped because the queue was full, in seconds: (from, to).
    gaps: Vec<(u32, u32)>,
    /// Any sample that was not exactly zero.
    heard: bool,
    error: Option<String>,
}

fn wav_spec() -> hound::WavSpec {
    hound::WavSpec { channels: 1, sample_rate: RATE as u32, bits_per_sample: 16, sample_format: hound::SampleFormat::Int }
}

/// Queues a piece for Whisper, or records it as a gap when Whisper is too far behind.
fn offer(tx: &SyncSender<Piece>, piece: Piece, gaps: &mut Vec<(u32, u32)>) {
    let to = piece.at + (piece.samples.len() / RATE) as u32;
    match tx.try_send(piece) {
        Ok(()) | Err(TrySendError::Disconnected(_)) => {}
        Err(TrySendError::Full(p)) => match gaps.last_mut() {
            // Back-to-back drops make one gap.
            Some(last) if last.1 + 1 >= p.at => last.1 = to,
            _ => gaps.push((p.at, to)),
        },
    }
}

fn chunk(
    rx: Receiver<Vec<f32>>,
    (rate, channels): (usize, usize),
    tx: SyncSender<Piece>,
    mut wav: Option<hound::WavWriter<std::io::BufWriter<std::fs::File>>>,
    mut on_silent: impl FnMut(),
) -> Chunked {
    let mut out = Chunked::default();
    let mut resampler = Resampler { rate, channels, pos: 0.0, prev: 0.0 };
    let mut pending = Vec::new();
    let mut offset = 0usize; // samples already queued
    let mut input = 0usize; // input frames seen
    let mut warned = false;
    for samples in rx {
        input += samples.len() / channels.max(1);
        out.heard |= samples.iter().any(|&s| s != 0.0);
        if !out.heard && !warned && input >= DENIED_AFTER * rate {
            warned = true;
            on_silent();
        }
        let before = pending.len();
        resampler.push(&samples, &mut pending);
        if let Some(w) = &mut wav {
            for &s in &pending[before..] {
                if let Err(e) = w.write_sample((s.clamp(-1.0, 1.0) * 32767.0) as i16) {
                    out.error.get_or_insert(format!("the audio file stopped: {e}"));
                    wav = None;
                    break;
                }
            }
        }
        while pending.len() >= PIECE {
            let cut = cut_point(&pending);
            offer(&tx, Piece { at: (offset / RATE) as u32, samples: pending[..cut].to_vec() }, &mut out.gaps);
            offset += cut;
            pending.drain(..cut);
        }
    }
    if pending.len() > RATE / 2 {
        offer(&tx, Piece { at: (offset / RATE) as u32, samples: pending }, &mut out.gaps);
    }
    if let Some(w) = wav {
        if let Err(e) = w.finalize() {
            out.error.get_or_insert(format!("the audio file stopped: {e}"));
        }
    }
    out
}

#[derive(Default)]
struct Transcript {
    segments: Vec<(u32, String)>,
    error: Option<String>,
}

/// The transcription gives way to the call: the system runs it when there is CPU to spare.
#[cfg(target_os = "macos")]
fn lower_priority() {
    extern "C" {
        fn pthread_set_qos_class_self_np(qos_class: u32, relative_priority: i32) -> i32;
    }
    const QOS_CLASS_UTILITY: u32 = 0x11;
    unsafe { pthread_set_qos_class_self_np(QOS_CLASS_UTILITY, 0) };
}

#[cfg(target_os = "windows")]
fn lower_priority() {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThread() -> isize;
        fn SetThreadPriority(thread: isize, priority: i32) -> i32;
    }
    const THREAD_PRIORITY_BELOW_NORMAL: i32 = -1;
    unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL) };
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn lower_priority() {}

fn transcribe(model: &Path, rx: Receiver<Piece>) -> Transcript {
    lower_priority();
    let mut out = Transcript::default();
    let ctx = match WhisperContext::new_with_params(model, WhisperContextParameters::default()) {
        Ok(c) => c,
        Err(e) => {
            out.error = Some(format!("could not load the model ({e})"));
            for _ in rx {} // keep draining, so the chunker never blocks
            return out;
        }
    };
    let mut state = match ctx.create_state() {
        Ok(s) => s,
        Err(e) => {
            out.error = Some(format!("could not start the transcription ({e})"));
            for _ in rx {}
            return out;
        }
    };
    for piece in rx {
        if rms(&piece.samples) < SILENCE_RMS {
            continue;
        }
        let mut p = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        p.set_language(Some("pt"));
        p.set_n_threads(THREADS);
        p.set_no_context(true);
        p.set_suppress_blank(true);
        p.set_suppress_nst(true); // "[MÚSICA DE FUNDO]" and similar
        p.set_print_progress(false);
        p.set_print_realtime(false);
        p.set_print_special(false);
        p.set_print_timestamps(false);
        if let Err(e) = state.full(p, &piece.samples) {
            out.error.get_or_insert(e.to_string());
            continue;
        }
        for seg in state.as_iter() {
            let text = seg.to_str_lossy().map(|t| t.trim().to_string()).unwrap_or_default();
            if text.is_empty() || seg.no_speech_probability() > 0.8 {
                continue;
            }
            out.segments.push((piece.at + (seg.start_timestamp().max(0) / 100) as u32, text));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resampler_turns_48k_stereo_into_16k_mono() {
        let mut r = Resampler { rate: 48_000, channels: 2, pos: 0.0, prev: 0.0 };
        let mut out = Vec::new();
        // One second, sent in uneven pieces like a real audio callback.
        let second: Vec<f32> = (0..48_000).flat_map(|i| [i as f32, i as f32 + 2.0]).collect();
        for piece in second.chunks(1_000) {
            r.push(piece, &mut out);
        }
        assert_eq!(out.len(), 16_000);
        // Channels averaged, every third frame kept.
        assert_eq!(&out[..3], &[1.0, 4.0, 7.0]);
        assert_eq!(out[15_999], 47_998.0);
    }

    #[test]
    fn resampler_keeps_odd_rates_in_step() {
        let mut r = Resampler { rate: 44_100, channels: 1, pos: 0.0, prev: 0.0 };
        let mut out = Vec::new();
        for piece in vec![0.5f32; 44_100 * 3].chunks(441) {
            r.push(piece, &mut out);
        }
        assert!((out.len() as i64 - 48_000).abs() <= 1, "{}", out.len());
    }

    #[test]
    fn cuts_at_the_quietest_moment_near_the_end() {
        let mut audio = vec![0.3f32; PIECE + RATE];
        let quiet = PIECE - 3 * RATE;
        audio[quiet..quiet + RATE / 2].fill(0.0);
        let cut = cut_point(&audio);
        assert!(cut > quiet && cut < quiet + RATE / 2, "cut at {cut}, quiet at {quiet}");
    }

    #[test]
    fn short_audio_is_one_piece() {
        assert_eq!(cut_point(&vec![0.1; RATE]), RATE);
    }

    #[test]
    fn only_known_models() {
        assert!(model("small").is_ok());
        assert!(model("tiny").is_err());
        assert!(model("../../x").is_err());
    }

    #[test]
    fn a_download_must_match_size_and_hash() {
        let sha = hex(&Sha256::digest(b"model"));
        assert_eq!(sha.len(), 64);
        assert!(check_download(5, &sha, 5, &sha).is_ok());
        assert!(check_download(4, &sha, 5, &sha).unwrap_err().contains("incomplete"));
        assert!(check_download(5, "00", 5, &sha).unwrap_err().contains("not the expected"));
    }

    /// Feeds the chunker like a microphone, with a queue nobody reads.
    fn run_chunker(seconds: usize, sample: f32, queue: usize) -> (Chunked, Vec<Piece>, usize) {
        let (raw_tx, raw_rx) = mpsc::channel();
        let (tx, rx) = mpsc::sync_channel(queue);
        for _ in 0..seconds {
            raw_tx.send(vec![sample; RATE]).unwrap();
        }
        drop(raw_tx);
        let mut silent = 0;
        let chunked = chunk(raw_rx, (RATE, 1), tx, None, || silent += 1);
        (chunked, rx.into_iter().collect(), silent)
    }

    #[test]
    fn a_full_queue_becomes_a_gap_instead_of_memory() {
        // Steady sound has no quiet moment, so pieces end 25 s in (the start of the lookback):
        // 5 pieces, the queue holds 2, the last three become one gap.
        let (chunked, pieces, _) = run_chunker(121, 0.3, 2);
        assert_eq!(pieces.len(), 2);
        assert_eq!(pieces[0].at, 0);
        assert_eq!(chunked.gaps.len(), 1, "{:?}", chunked.gaps);
        let (from, to) = chunked.gaps[0];
        assert!((50..=60).contains(&from) && to >= 119, "{from}..{to}");
    }

    #[test]
    fn digital_silence_warns_once_and_counts_as_not_heard() {
        let (chunked, _, silent) = run_chunker(12, 0.0, 10);
        assert!(!chunked.heard);
        assert_eq!(silent, 1);
        let (chunked, _, silent) = run_chunker(12, 0.001, 10);
        assert!(chunked.heard);
        assert_eq!(silent, 0);
    }

    /// The whole transcription path with a real model. Not run by default: it needs a model and
    /// a WAV on disk, e.g. from the spike in docs/spikes/001-transcricao-local.md:
    /// DESKTCHI_MODEL=ggml-small.bin DESKTCHI_WAV=reuniao.wav cargo test -- --ignored transcribes
    #[test]
    #[ignore]
    fn transcribes_a_wav_with_a_real_model() {
        let model = std::env::var("DESKTCHI_MODEL").expect("DESKTCHI_MODEL");
        let mut wav = hound::WavReader::open(std::env::var("DESKTCHI_WAV").expect("DESKTCHI_WAV")).unwrap();
        let spec = wav.spec();
        let samples: Vec<f32> = wav.samples::<i16>().map(|s| s.unwrap() as f32 / 32768.0).collect();
        let (raw_tx, raw_rx) = mpsc::channel();
        // Like a microphone: small blocks at the file's own rate.
        for block in samples.chunks(1024) {
            raw_tx.send(block.to_vec()).unwrap();
        }
        drop(raw_tx);
        let (tx, rx) = mpsc::sync_channel(MAX_QUEUE);
        let chunked = chunk(raw_rx, (spec.sample_rate as usize, spec.channels as usize), tx, None, || {});
        assert!(chunked.heard && chunked.gaps.is_empty());
        let t = transcribe(Path::new(&model), rx);
        assert!(t.error.is_none(), "{:?}", t.error);
        let times: Vec<u32> = t.segments.iter().map(|s| s.0).collect();
        assert!(times.windows(2).all(|w| w[0] <= w[1]), "{times:?}");
        let text: String = t.segments.iter().map(|s| format!("[{}] {}\n", s.0, s.1)).collect();
        println!("{text}");
        assert!(!text.contains("MÚSICA"), "{text}");
        let seconds = samples.len() / spec.channels as usize / spec.sample_rate as usize;
        assert!(*times.last().unwrap() as usize >= seconds - 40);
    }
}
