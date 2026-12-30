# Desktchi

A small pet that lives on your desktop. It starts as an egg, hatches after a while, sits quietly, walks around the screen asking for a break when you've used the computer for too long, and warns you before meetings.

Prototype. Built with [Tauri 2](https://tauri.app) for Windows and macOS. Created by [@derrihuizabelle](https://github.com/derrihuizabelle).

**[Try it in your browser](https://caramelotech.com.br/desktchi/)** (page in Portuguese, app in English).

<p align="center">
  <img src="docs/demo.gif" alt="Demo: an egg on the desktop hatches into a green pet, which later walks around the screen asking for a break, is clicked to snooze, and then shows meeting alerts in a speech bubble" width="720">
</p>

<p align="center"><em>Simulated demo with the app's real art and animations, sped up. <a href="docs/demo.mp4">Watch the video (MP4)</a>.</em></p>

## Download

Get the installer for Windows or macOS from the [latest release](https://github.com/caramelotech/desktchi/releases/latest).

The installers are not signed yet, so the system shows a warning the first time. On Windows, choose **More info → Run anyway**. On macOS, choose **Open Anyway** in System Settings → Privacy & Security.

## Use it

- **Drag** the pet anywhere.
- **Click** the pet or its speech bubble while it asks for a break to snooze the reminder for 15 minutes.
- **Right-click** the pet to open the settings. The **tray icon** (menu bar on macOS) also opens them and has Quit.

The top of the settings shows your pet, the active time, the next meeting and **Record now**. Below, each section shows its current values while closed; open it to change them. Changes are saved right away, except the calendar link and the Claude API key, which have their own **Save** buttons.

In the settings you can change:

| Setting | Starts at |
| --- | --- |
| Hours of use before a break reminder | 5 hours |
| Time away that counts as a break | 10 minutes |
| Time until the egg hatches | 2 minutes |
| Warning before a meeting | 5 minutes |

When it is time for a break, the pet walks around the screen until you take one or click it. If the system asks for reduced motion, it stays still and only shows the message.

The end of the settings shows the version you have. Compare it with the [releases](https://github.com/caramelotech/desktchi/releases) to see if there is a new one.

## Connect your calendar

Desktchi reads any calendar that gives you a private `.ics` link. In Google Calendar:

1. Open **Settings** and choose your calendar in the side list.
2. Copy the **Secret address in iCal format**.
3. Paste it in **Calendar → Calendar link (.ics)** in the Desktchi settings and click **Save link**.

The pet then warns you before each meeting and when it starts. It checks the calendar every 5 minutes.

Anyone with this link can read your calendar, so don't share it.

## Pet and language

In **Settings → Pet and language**:

- **Pet:** the Desktchi, which hatches from an egg, or the **Caramelo**, the Caramelo Tech mascot as a puppy that sleeps in a bed, wakes up and wags its tail, with the brand's headphones.
- **Language:** English or Portuguese. By default it follows the system.

## Help during the day

In **Settings → Help during the day**, choose how much the pet speaks up:

- **Only breaks and meeting alerts.**
- **Also what is still open before a meeting** (default): with the meeting alert, the open tasks from the last note of a meeting with the same title, like "Still open from Dec 22: Carlos: roteiro".
- **Also the day**:
  - a summary, once, at the start of your working day: meetings left, the first free hour and, with your name filled in, your open tasks in meeting notes;
  - a short break when a meeting ends and the next one starts in 3 to 15 minutes;
  - once a day, the oldest task with your name that has been open for a week or more;
  - in the last hour of your working day, how many meetings, notes, decisions and tasks the day had.

Set your working hours there too (8 am to 6 pm by default). Summaries and reminders come at most once an hour, and each message has **Don't show this again**. Nothing leaves your computer: it reads your calendar and your meeting notes.

## Meeting notes

Desktchi can take notes of a meeting from your microphone. It is off until you turn it on in **Settings → Meeting notes**.

1. Turn on **Offer to take notes before meetings** and choose a transcription model. The model downloads once (142 MB to 1.5 GB). **Small** is the default.
2. When a meeting alert comes, the pet asks whether to take notes. For a repeating meeting you can answer **Always for this one**; it then records that meeting without asking, until you turn notes off.
3. While it records, the pet shows a red dot. Click the pet to stop.
4. The note goes to `Documents/Desktchi/reunioes/` (or the folder you choose in the settings), as Markdown with the date, start time, attendees and the transcript with times. Attendees are `[[links]]` and the note links to the day's note, so in [Obsidian](https://obsidian.md) meetings show up next to people in the graph; choose a folder inside your vault to use it.

When the pet asks **Open?**, the note opens where you chose in **Open notes in**: Obsidian (the default; the notes folder must be inside a vault, or it opens in the default app), VS Code, or the default app for `.md` files.

To record without a meeting, use **Record now** at the top of the settings; while it records, the button turns into **Stop and save** and shows the time. The note is called "Quick note".

Tell everyone in the meeting before you record.

### Summary and diagram

In **Summary, decisions, tasks and diagram**, choose who writes them after the meeting:

- **Off** (default): the note has only the transcript.
- **Ollama, on this computer**: needs the [Ollama](https://ollama.com) app and a model (`ollama pull llama3.1:8b`). Nothing leaves your computer.
- **Claude API**: paste an API key, saved in your system keychain. The transcript is sent to Anthropic, which bills your account.

The note then starts with the summary, decisions, tasks as checkboxes with `[[owner]]`, and a Mermaid diagram. An editable `.excalidraw` copy of the diagram goes next to the note; it opens in excalidraw.com and in the Excalidraw plugin for Obsidian. Decisions end with the moment they were said, like `(00:04:12)`, when the model points to a line of the transcript. The model's part sits between two invisible marks, so a new summary replaces only that part: what you write elsewhere in the note stays.

### Notes window

**See notes** in the settings, **See** after a recording, or **Meeting notes** in the tray icon menu open a window with your notes: the newest first, grouped by day, with search and **Record now**. For each note you can:

- switch between the **Summary** and the full **Transcript**; click a decision's time to jump to that line;
- **Improve** the summary in a format: General, 1:1, Daily, Client, Minutes or **PRD** (problem, goal, users, requirements, out of scope, success metrics, open questions), shorter or with more detail, or with a request in your words ("in English", "only Bruno's tasks");
- **Copy summary** as Markdown, or open the note in the app you chose.

**Context for Improve.** Open **Context** to give the model more than this meeting:

- **Other meetings:** the window suggests the ones with the same title or the same people; check the ones to include.
- **Links:** Jira, Azure DevOps, GitHub, GitLab (gitlab.com) or Figma, one per line. Desktchi reads them with the read-only tokens you save in **Settings → Connections and search**, in your system keychain. A token only goes to its own service's address.
- **Folder or repository:** its README goes in.
- **Who writes it:** the model from the settings, or a coding agent installed on this computer (Claude Code, Codex or Gemini CLI). The agent reads the links and the whole folder with the connectors you already set up, always read-only, with a 10-minute limit, and must answer in the summary format. If the agent uses a cloud model, the transcript goes to that service.

**Search.** Press Enter in the search box to look inside every note. With an Ollama embeddings model in **Settings → Connections and search** (`ollama pull nomic-embed-text`), it finds things by meaning, on this computer; otherwise by words.

The window shows the notes Desktchi wrote in the notes folder (`origem: desktchi`); other files there are left alone. Tasks are checked in the note itself, in Obsidian.

## Privacy

- Desktchi asks the system how long ago you last used the keyboard or mouse. It does not read what you type.
- The calendar link is stored encrypted in the system credential store (macOS Keychain or Windows Credential Manager) and is only used to download your calendar.
- Meeting notes are transcribed on your computer. Audio is not saved unless you choose to keep it. Only the model download uses the internet, from Hugging Face, and the file is checked against its known SHA-256.
- Notes keep attendee names from the calendar, never their e-mail addresses.
- The meeting summary is off by default. With Ollama it stays on your computer; with the Claude API the transcript goes to Anthropic. The API key is stored in the system credential store.

## Known limits

- Repeating meetings follow the computer's local time. Outlook time zone names also fall back to it.
- The transparent area around the pet still catches clicks.
- On macOS, a new version may ask once for keychain access, because the app is not signed.
- macOS builds use Tauri's private API for transparency, so they can't go to the Mac App Store as is.
- Meeting notes record only your microphone: in a call, the note has only your side. Nobody is told apart.
- Notes are in Portuguese.
- If the computer can't keep up with the transcription for more than about 20 minutes, the note marks the stretch it skipped.
- macOS 10.15 (Catalina) or newer: the transcription library needs it.
- Linux is not supported: idle time always reads as active, and Wayland blocks moving windows.

## Development

Needs Node 24 and Rust ([rustup](https://rustup.rs)). On Windows, Rust also needs the [Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/).

```sh
make run         # install the npm packages if missing and run the app
make test        # JavaScript and Rust tests
make build       # installers in src-tauri/target/release/bundle/
make site        # demo page at http://localhost:8080
```

On Windows, install `make` with `winget install ezwinports.make`. Without it, use `npm install` and then `npm run dev`, `npm test` or `npm run build`.

The code is explained in [AGENTS.md](AGENTS.md).

### Releases

Every merge to `main` that changes `src/` or `src-tauri/` publishes a release with the installers and notes. The version comes from the [Conventional Commits](https://www.conventionalcommits.org) since the last one:

| Commit | Version |
| --- | --- |
| Breaking change | 1.2.3 → 2.0.0 (before 1.0: 0.1.2 → 0.2.0) |
| `feat` | 0.1.2 → 0.2.0 |
| Anything else | 0.1.2 → 0.1.3 |

Preview the next one with `node scripts/release.js`.

### Contributing

The Caramelo Tech [contributing guide](https://github.com/caramelotech/.github/blob/main/.github/CONTRIBUTING.md), in Portuguese, covers the path from fork to pull request. Run `make test` before opening yours.

## License

[MIT](LICENSE) © 2026 Caramelo Tech. The vendored [rrule](https://github.com/jkbrzt/rrule) keeps its own license in [`src/vendor/rrule.LICENCE`](src/vendor/rrule.LICENCE).

A [Caramelo Tech](https://caramelotech.com.br) project.
