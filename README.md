# Desktchi

A small pet that lives on your desktop. It starts as an egg, hatches after a while, sits quietly, walks around the screen asking for a break when you've used the computer for too long, and warns you before meetings.

Prototype. Built with [Tauri 2](https://tauri.app) for Windows and macOS. Created by [@derrihuizabelle](https://github.com/derrihuizabelle).

**[Try it in your browser](https://caramelotech.com.br/desktchi/)** (page in Portuguese, app in English).

<p align="center">
  <img src="docs/demo.gif" alt="Demo: an egg on the desktop hatches into a green pet, which later walks around the screen asking for a break, is clicked to snooze, and then shows meeting alerts in a speech bubble" width="720">
</p>

<p align="center"><em>Simulated demo with the app's real art and animations, sped up. <a href="docs/demo.mp4">Watch the video (MP4)</a>.</em></p>

## Download

Get the installer for Windows or macOS from the [latest release](https://github.com/caramelotech/desktchi/releases/latest). It is not signed yet, so the system shows a warning the first time: on Windows, choose **More info → Run anyway**; on macOS, choose **Open Anyway** in System Settings → Privacy & Security.

## Run it

Needs Node 22 and Rust (`rustup`).

```sh
npm install
npm run dev      # run the app
npm test         # calendar and reminder tests
npm run build    # installers in src-tauri/target/release/bundle/
```

With `make`, the same commands work on Windows and macOS (on Windows, install it with `winget install ezwinports.make`):

```sh
make run         # install what is missing and run the app
make build       # installers for the current system
make test        # JavaScript and Rust tests
make site        # demo page at http://localhost:8080
```

## Releases

Every merge to `main` that changes `src/` or `src-tauri/` publishes a release with the installers and notes. The version comes from the [Conventional Commits](https://www.conventionalcommits.org) since the last one: `feat` raises the middle number, a breaking change raises the first (the middle one before 1.0), and anything else raises the last. Preview it with `node scripts/release.js`.

## Use it

- **Right-click** the pet, or use the **tray icon** (menu bar on macOS): settings and Quit. The tray also works with the keyboard.
- **Drag** it anywhere.
- **Click** it, or its speech bubble, while it asks for a break: snooze the reminder for 15 minutes.

## How it works

| Feature | How |
|---|---|
| Usage time | Every 15 s the app asks the OS how long since the last keyboard or mouse input. Away longer than the break setting (default 10 min) resets the counter. |
| Break reminder | Over the limit (default 5 h), the pet walks around the screen until you take a break or click it. If the system asks for reduced motion, it stays still and only shows the message. |
| Meetings | Reads a secret `.ics` calendar link (kept in the system keychain) every 5 min and warns before and at the start of each event. |

Recurring events are expanded with [rrule](https://github.com/jkbrzt/rrule) 2.8.1, vendored in `src/vendor/` (the page loads it without a bundler). After updating the npm package, copy `node_modules/rrule/dist/es5/rrule.min.js` there again.

## Known limits

- Calendar: repeats follow the computer's local wall-clock time. Outlook time zone names fall back to the computer's local time.
- The `.ics` link is stored encrypted in the system credential store (macOS Keychain, Windows Credential Manager). On macOS, an unsigned rebuild of the app may ask once for keychain access.
- The transparent area around the pet still catches clicks.
- macOS builds use Tauri's private API for transparency, so they can't go to the Mac App Store as is. Unsigned builds need "Open Anyway" in System Settings → Privacy & Security.
- Linux is not supported: idle time always reads as active, and Wayland blocks moving windows.

## Contributing

The Caramelo Tech [contributing guide](https://github.com/caramelotech/.github/blob/main/.github/CONTRIBUTING.md), in Portuguese, covers the path from fork to pull request. Run `npm test` before opening yours.

## License

[MIT](LICENSE) © 2026 Caramelo Tech. The vendored [rrule](https://github.com/jkbrzt/rrule) keeps its own license in [`src/vendor/rrule.LICENCE`](src/vendor/rrule.LICENCE).

A [Caramelo Tech](https://caramelotech.com.br) project.
