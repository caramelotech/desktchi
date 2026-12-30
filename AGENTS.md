# AGENTS.md

Guidance for AI coding agents working in this repository.

## Overview

**Desktchi** is a small desktop pet for Windows and macOS. It hatches from an egg, asks for a break after long computer use and warns before meetings. It is a prototype built with Tauri 2: plain HTML, CSS and JavaScript in `src/`, Rust in `src-tauri/`. Linux is not supported.

User-facing behavior and known limits are in `README.md`. Update it when they change.

## Commands

```sh
npm install
npm run dev      # compile and open the app (slow the first time)
npm test         # all JavaScript tests, in tests/ (node --test)
npm run build    # installers in src-tauri/target/release/bundle/
npm run site     # copy src/ to site/app/, then serve site/ with any static server
cargo test --manifest-path src-tauri/Cargo.toml   # Rust tests
```

The `Makefile` wraps these: `make run`, `make build`, `make test` and `make site`.

- Requires Node 24 and Rust (`rustup`); on Windows, also the Visual Studio C++ Build Tools. `cargo metadata ... program not found` means Rust is missing or not in the PATH.
- The ignored Rust test `keychain_roundtrip` changes the real system credential store. Do not run it unless asked.
- CI runs `npm test`, the Rust tests and `npx tauri build` on Windows and macOS: `release.yml` on `main` when `src/` or `src-tauri/` changes, `build.yml` on pull requests and every other push to `main`.

## Architecture

There is no bundler and no framework: the files in `src/` are served as they are.

| File | Role |
| --- | --- |
| `src/pet.js` | Pet window (`main`): state, 15 s tick, walking, speech bubble, pointer, tested in `tests/pet.test.js` with a fake window and clock |
| `src/settings.js` | Settings window (`settings`): the pet's drawing (copied from `index.html`), Record now, and sections that show their values and save on every change; the calendar link and the Claude key only with their own buttons |
| `src/notes.js` | Notes window (`notes`): list, summary or transcript of one note, Improve in a format; asks the pet window for the settings |
| `src/notedoc.js` | Reads a note's Markdown into properties, sections, tasks, moments and transcript, with no DOM, tested in `tests/notedoc.test.js` |
| `src/ics.js` | `.ics` parser and recurrence, with no DOM or Tauri, tested in `tests/ics.test.js` |
| `src/i18n.js` | All app text in English and Portuguese, with a variant per pet (`key@caramelo`); `t(lang, key, vars, pet)` |
| `src/proactive.js` | Help during the day: open tasks before a meeting, summary of the day, with no DOM or Tauri, tested in `tests/proactive.test.js` |
| `src/reminders.js` | Break and meeting alert rules, with no DOM or Tauri, tested in `tests/reminders.test.js` |
| `src-tauri/src/main.rs` | Commands: `idle_seconds`, `set_ics_url`, `fetch_ics`, `quit`; tray icon menu |
| `src-tauri/src/recording.rs` | Meeting notes: microphone (cpal), local transcription (whisper-rs), model download; commands `model_status`, `download_model`, `start_recording`, `stop_recording`, `recording_status`, `open_last_note`, `get_notes_dir`, `choose_notes_dir`, `reset_notes_dir` |
| `src-tauri/src/summary.rs` | Meeting summary by Ollama or the Claude API: fixed JSON schema, limits, Mermaid and `.excalidraw` built from the JSON; commands live in `recording.rs` (`summarize_last_note`, `set_claude_key`, `has_claude_key`) |
| `src-tauri/src/digest.rs` | Reads titles, dates and open `- [ ]` tasks of the notes for `proactive.js` (command `notes_digest`) |
| `src-tauri/src/open.rs` | Opens a note in Obsidian (`obsidian://`, only inside a vault), VS Code (`vscode://`) or the default app; the webview sends only the choice |
| `src-tauri/src/library.rs` | Notes window: lists Desktchi's notes, reads one by plain file name (`resolve`), puts a new summary between the marks (`replace_summary`); commands live in `recording.rs` (`list_notes`, `read_note`, `open_note`, `summarize_note`, `show_notes`) |
| `src-tauri/src/context.rs` | Context tier 1: other meetings for Improve, search by words or by meaning (Ollama embeddings, index cached in `busca.json` in the app data folder) |
| `src-tauri/src/refs.rs` | Context tier 3: reads Jira, Azure DevOps, GitHub, GitLab and Figma links with keychain tokens |
| `src-tauri/src/agents.rs` | Context tier 2: finds Claude Code, Codex and Gemini CLI and runs one read-only to write the summary |
| `src-tauri/src/notes.rs` | Note file name and Markdown text, with no I/O beyond checking the name is free |
| `src-tauri/tauri.conf.json` | Windows, CSP and bundle |
| `scripts/release.js` | Next version and release notes, tested in `tests/release.test.js` |

- **The pet window owns the state.** It keeps `settings` and `state` in `localStorage`. The settings window only talks to it through the events `settings-request`, `settings-current`, `settings-save` and `pet-command`.
- **Only one copy runs.** Opening the app again shows the settings of the one already running.
- **The settings window is never closed, only hidden**, so the pet can show it again.
- **Rust does only what the webview cannot:** system idle time, credential store, calendar download (blocked by CORS in the webview), the tray icon and quitting.
- **New break or meeting rules go in `reminders.js`, with a test.** `pet.js` only shows the result.
- **A new number setting** goes in `DEFAULTS` (`pet.js`), `FIELDS` (`settings.js`) and the form in `settings.html`.
- **Two pets** (Settings → Pet): the Desktchi and the Caramelo, both drawn in `index.html` and switched by `data-pet` on `#pet`. A new mode needs art and CSS for both. The Caramelo's colors come from the Caramelo Tech mascot in `caramelotech/.github/brand/mascote`.
- **Window positions are physical pixels.** Multiply by the monitor `scaleFactor` when a distance must look the same on every screen.
- **Releases are automatic.** `.github/workflows/release.yml` runs on merges to `main` that change `src/` or `src-tauri/`; `scripts/release.js` picks the version and writes the notes from the commits, so commit types matter. The version in `tauri.conf.json` is only used for the first release and local builds.
- **`site/` is the demo page**, in Portuguese, published to GitHub Pages by `.github/workflows/pages.yml`. It runs the real `src/` files in iframes, and `site/demo.js` stands in for Tauri. If `src/` starts to use a new Tauri API or command, add it there too, or the demo breaks.

## Rules

- **The calendar link is a secret.** It lives only in the system credential store. Never write it to `localStorage`, logs or error messages, and never send it back to the webview. `ureq` errors include the URL, so keep the mapping in `fetch_ics`.
- **Calendar text is untrusted.** Show it with `textContent`, never `innerHTML`.
- **Meeting audio never leaves the computer** and is not written to disk unless the person chose to keep it. Meeting titles, names and speech are untrusted: `notes.rs` keeps them on one line, and the webview shows them with `textContent`. `open_last_note` and the notes folder take no path from the webview: the folder is picked in a dialog opened by Rust. A new model needs its SHA-256 and size in `MODELS`.
- **The Claude API key is a secret, like the calendar link:** only in the credential store, never sent back to the webview or put in error messages.
- **Notes are asked for by file name**, never by path: `library::resolve` takes a plain `.md` name in the notes folder. A new summary replaces only what is between `<!-- desktchi:resumo -->` and `<!-- /desktchi:resumo -->`.
- **A summary format is a list of section titles** in `summary::Format::sections`; the answer's schema requires one field per title, which small local models need.
- **Service tokens are secrets, like the calendar link:** one keychain entry per service (`token-github`…), never sent back to the webview. A token goes only to the API host `refs::request` builds from the parsed link; a new service needs a `parse` test with links that must be refused.
- **Coding agents run read-only, always:** Claude Code in plan mode with the write tools denied, Codex with `--sandbox read-only`, Gemini without automatic approval. The transcript is someone else's speech; never add a flag that lets an agent change files, run commands or approve its own tools. Their answer is used only as the summary JSON.
- **Folders for context are picked in a Rust dialog** (`choose_context_folder`); the webview only knows their number.
- **Models answer only JSON.** Never let a model write Markdown, Mermaid or Excalidraw directly: `summary.rs` builds them from the parsed, limited JSON, and the transcript is untrusted text in the prompt.
- **The CSP allows only local files.** No CDN, inline scripts or inline styles.
- **A new Tauri window API** may need a permission in `src-tauri/capabilities/`: `pet.json` or `settings.json`, by window.
- **System-specific Rust code** needs a version for Windows and one for macOS, behind `#[cfg(target_os)]`.
- **`src/vendor/rrule.min.js` is a copy.** Do not edit it. After updating the npm package, copy `node_modules/rrule/dist/es5/rrule.min.js` there again.
- **Recurring events follow the local wall clock** and use rrule's floating time (`toFloating` and `fromFloating`). Add a test in `tests/ics.test.js` when you change dates or recurrence.
- **`site/tokens.css` and `site/familia.css` are copies** from `caramelotech/.github/brand`. Do not edit them. `src/settings.css` repeats their colors.
- App text is in English and Brazilian Portuguese, in `src/i18n.js` (Settings → Language, "auto" follows the system). Add every new text to both languages; `tests/i18n.test.js` checks. Texts in Rust error messages and the tray menu are still English only. `site/` is in Brazilian Portuguese and follows the brand voice. Code and comments are in English; comments explain why, not what.

## Git

- Branches: `feature/`, `fix/`, `docs/`, `refactor/`
- Conventional Commits, for example `fix(calendar): keep weekly meetings at the same time across DST`
- [Contributing guide](https://github.com/caramelotech/.github/blob/main/.github/CONTRIBUTING.md) and [pull request template](https://github.com/caramelotech/.github/blob/main/.github/PULL_REQUEST_TEMPLATE.md) are shared by the organization
