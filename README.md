# Desktchi

A small pet that lives on your desktop. It starts as an egg, hatches after a while, sits quietly, walks around the screen asking for a break when you've used the computer for too long, and warns you before meetings.

Prototype. Built with [Tauri 2](https://tauri.app) for Windows and macOS. Created by [@derrihuizabelle](https://github.com/derrihuizabelle).

<p align="center">
  <img src="docs/demo.gif" alt="Demo: an egg on the desktop hatches into a green pet, which later walks around the screen asking for a break, is clicked to snooze, and then shows meeting alerts in a speech bubble" width="720">
</p>

<p align="center"><em>Simulated demo with the app's real art and animations, sped up. <a href="docs/demo.mp4">Watch the video (MP4)</a>.</em></p>

## Run it

Needs Node 22 and Rust (`rustup`).

```sh
npm install
npm run dev      # run the app
npm test         # calendar parser tests
npm run build    # installers in src-tauri/target/release/bundle/
```

Windows builds: push to GitHub and download the `desktchi-windows-latest` artifact from the `build` workflow, or run `npm run build` on a Windows machine.

## Use it

- **Right-click** the pet: settings, test buttons and Quit.
- **Drag** it anywhere.
- **Click** it while it walks: snooze the break reminder for 15 minutes.

## How it works

| Feature | How |
|---|---|
| Usage time | Every 15 s the app asks the OS how long since the last keyboard or mouse input. Away longer than the break setting (default 10 min) resets the counter. |
| Break reminder | Over the limit (default 5 h), the pet walks around the screen until you take a break or click it. |
| Meetings | Reads a secret `.ics` calendar link (kept in the system keychain) every 5 min and warns before and at the start of each event. |

Recurring events are expanded with [rrule](https://github.com/jkbrzt/rrule) 2.8.1, vendored in `src/vendor/` (the page loads it without a bundler). After updating the npm package, copy `node_modules/rrule/dist/es5/rrule.min.js` there again.

## Known limits

- Calendar: repeats follow the computer's local wall-clock time. Outlook time zone names fall back to the computer's local time.
- The `.ics` link is stored encrypted in the system credential store (macOS Keychain, Windows Credential Manager). On macOS, an unsigned rebuild of the app may ask once for keychain access.
- The transparent area around the pet still catches clicks.
- macOS builds use Tauri's private API for transparency, so they can't go to the Mac App Store as is. Unsigned builds need "Open Anyway" in System Settings → Privacy & Security.
- Linux is not supported: idle time always reads as active, and Wayland blocks moving windows.

## Branch rules

[`.github/rulesets/main.json`](.github/rulesets/main.json) protects `main`: pull request required, both builds green, review threads resolved, squash merge only, no force push or deletion. GitHub does not apply this file by itself: a repo admin imports it in Settings → Rules → Rulesets → New ruleset → Import a ruleset (rulesets need the repo to be public on the free plan). If the job names in `build.yml` change, update the required checks too.

## License

[MIT](LICENSE) © 2026 Caramelo Tech. The vendored [rrule](https://github.com/jkbrzt/rrule) keeps its own license in [`src/vendor/rrule.LICENCE`](src/vendor/rrule.LICENCE).
