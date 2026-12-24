# openplod-autobuild

**Unofficial personal builds of [OpenPlod](https://github.com/RemiPelloux/OpenPlod) for Windows x64. Not affiliated with the OpenPlod project.**

This repository holds only a GitHub Actions workflow, a few patch files and small check scripts. Once a day the workflow takes the newest official OpenPlod release, applies the patches, updates its building blocks, checks the result and, when something changed, publishes a signed installer here. OpenPlod's built-in updater (a banner at start-up and **Settings → Check for updates**) installs it in one click, after an automatic vault backup.

What each build changes compared with official OpenPlod:

- **Bun**: the newest release, checksum and Windows signature verified.
- **Rust**: the newest stable compiler.
- **ffmpeg**: the newest stable release line, bundled with the app (LGPL build from [FFmpeg-Builds/FFmpeg-Builds](https://github.com/FFmpeg-Builds/FFmpeg-Builds), checksum verified; licence text ships in the app's `ffmpeg` folder; source at [FFmpeg/FFmpeg](https://github.com/FFmpeg/FFmpeg)). OpenPlod uses it instead of any ffmpeg installed on the computer.
- **npm packages and Rust crates**: newest versions within OpenPlod's own version ranges, once they have been public for at least a day. Security fixes for npm packages are applied at once.
- **Patches** in `.github/patches/`:
  - Windows fix for Plaud Bluetooth imports (resume file opened without append mode)
  - "Delete from recorder" for recordings whose vault copy is verified (size and SHA-256 of the kept original), desktop app only
  - an update banner that backs up the vault before installing
  - the bundled ffmpeg put first on the path of OpenPlod's background service
  - "Move to Trash" in the recordings list's row menu and right-click menu
  - a system tray icon: close and minimize hide OpenPlod to the tray (it keeps importing and checking for updates); the tray menu opens OpenPlod, New recording, Plaud Device or Settings, or quits OpenPlod completely
  - "Show in folder" in the recordings list's menus: opens the vault folder with that recording's audio file selected (looked up by recording ID inside the vault only)
  - a **Local pipeline** transcription engine, the default for a new vault: faster-whisper `large-v3-turbo` speech to text plus Nemotron-3 speaker labels (NVIDIA NeMo-Speech.cpp), run on the computer at below-normal priority with downloads off; its paths and an **export folder** (one `YYYY-MM-DD_HHMM_meeting` folder per transcript, default `%LOCALAPPDATA%\OpenPlodExport`) are set in Settings → AI providers → Local pipeline. Install steps, settings and the local API: [docs/local-pipeline.md in the patch](.github/patches/)
  - the local pipeline looks for its Python in `%USERPROFILE%\plaud-asr\.venv` first (a venv made from a Store app such as the Claude desktop app under AppData is hidden from OpenPlod), and exports record the installed app version
  - transcription progress: a progress panel (step, percent, time elapsed and left, Cancel) on the recording and its preview, a status on each row (Not transcribed, Queued, Transcribing 42%, Failed with Retry), lists and counts that update on their own, a bell with a count and a list, progress on the taskbar button and in the tray tooltip, and a Windows notification when a transcription ends in the background (official Tauri notification plugin)
  - recordings list: Transcribe, Summarize and Create document in the row and right-click menus, Transcribe straight from the preview, several recordings selected at once (Select, Ctrl-click, Shift-click) to transcribe, summarize, collect or trash, the Delete key, Empty Trash, recordings named by their Plaud session number shown by recording time, speaker labels in the Transcripts preview, and one Recordings entry in a sidebar grouped into Library and Sources
  - **LM Studio** as a local text provider for summaries, documents and chat: no key, its default address filled in, a model list with context sizes, Test connection and a one-click switch; OpenPlod never starts LM Studio, and an answer from a transcript longer than the loaded context is refused rather than saved
  - Settings in sections (General, Recording & import, Transcription, AI models, Storage & backup, Advanced) that save as you change them, with Auto-transcribe and Auto-summarize in one place
  - Ask AI with a local model (LM Studio, Ollama): no consent box, questions from a recording's preview are sent at once, and up to 5 minutes per answer
  - Plaud imports in a background queue: leaving the Plaud Device page or closing the window does not stop an import, and "Import, then delete" deletes only after that recording imported; a bar at the top of each page (and the taskbar button and tray tooltip) shows the batch, the current recording's percent and time left, automatic-import checks and its last error
  - the installers that updates leave in the temp folder (`OpenPlod-<version>-updater-…`, about 100 MB each) are deleted at the next start once that version is installed, and after 7 days if the install did not finish
  - "Delete from recorder" also for a recording whose vault copy is in Trash: the same vault check runs, after a warning that emptying Trash then removes the last copy
  - one OpenPlod at a time: starting it again brings the open window to the front (official Tauri single-instance plugin)
  - the window opens at 1750 × 980, in the centre of the screen
  - the Plaud Bluetooth connection stays open for 3 minutes after the last task, so the next refresh, import or delete starts with no new connection. The Plaud Device page shows "Connected, closes in m:ss", a Disconnect button, and a note that the Plaud phone app cannot connect while OpenPlod holds the recorder
  - a new icon: a ring of blue sound bars around a dot (desktop, taskbar, tray, installer, sidebar)
  - fixed recording times in one upstream test ("recurring topics"), which failed at random (test change only)
  - React Router 7: the build upgrades react-router and react-router-dom to 7.18.3 or later (6.x has a high advisory, GHSA-x8j4-g9rr-8j87), and the patch removes the version 6 `future` prop
- **Updater**: points at this repository and trusts only this repository's signing key.

Before anything is published, every build must pass: the patches applying cleanly, OpenPlod's typecheck, web build and tests (five test files that also fail on Windows in the official release are allowed to fail), no high or critical advisory in a shipped npm package, no blocking Rust advisory (`.github/osv-ignore.txt` lists the accepted ones with reasons), and a scan of the built files for credentials. A failed run opens an issue and publishes nothing.

Builds are **unsigned for Windows** (SmartScreen may warn on a manual install). Updates are signed with this repository's updater key, and the app refuses any update not signed with it.
