# Desk Pet

A small pet that lives on your desktop. It starts as an egg, hatches after a while, sits quietly, walks around the screen asking for a break when you've used the computer for too long, and warns you before meetings.

Prototype. Built with [Tauri 2](https://tauri.app) for Windows and macOS.

## Run it

Needs Node 22 and Rust (`rustup`).

```sh
npm install
npm run dev      # run the app
npm test         # calendar parser tests
npm run build    # installers in src-tauri/target/release/bundle/
```

Windows builds: push to GitHub and download the `desk-pet-windows-latest` artifact from the `build` workflow, or run `npm run build` on a Windows machine.

## Use it

- **Right-click** the pet: settings, test buttons and Quit.
- **Drag** it anywhere.
- **Click** it while it walks: snooze the break reminder for 15 minutes.

## How it works

| Feature | How |
|---|---|
| Usage time | Every 15 s the app asks the OS how long since the last keyboard or mouse input. Away longer than the break setting (default 10 min) resets the counter. |
| Break reminder | Over the limit (default 5 h), the pet walks around the screen until you take a break or click it. |
| Meetings | Reads a secret `.ics` calendar link every 5 min and warns before and at the start of each event. |

## Known limits

- Calendar: one-off, daily and weekly events only. Monthly and yearly repeats are skipped. Outlook time zone names fall back to the computer's local time.
- The `.ics` link is stored unencrypted in the app's local storage.
- The transparent area around the pet still catches clicks.
- macOS builds use Tauri's private API for transparency, so they can't go to the Mac App Store as is. Unsigned builds need "Open Anyway" in System Settings → Privacy & Security.
- Linux is not supported: idle time always reads as active, and Wayland blocks moving windows.
