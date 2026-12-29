# dsh-worktable 🖥️

<p align="center"><b>English</b> · <a href="README.zh.md">简体中文</a></p>

<p align="center">
  <a href="https://www.dsh.so/artifact/dsh-worktable"><img src="https://img.shields.io/badge/listed_on-dsh.so-0E7490?style=flat-square" alt="Listed on dsh.so"></a>
  <a href="https://www.dsh.so/artifact/dsh-worktable"><img src="https://www.dsh.so/badge/dsh-worktable.svg" alt="dsh.so security"></a>
</p>

**A workbench for DeepSeek Harness.** Every project is a set of windows beside your conversation, and a control room shows all projects at a glance.

> Version **1.0.0-beta.6**, a complete rewrite. It declares support for DSH 0.3.0-rc.1 up to, not including, 0.5. The full flow was tested on 0.3.0-rc.4 and 0.4.0-rc.1 in an isolated Web profile on Linux with a simulated model. Windows, macOS, Desktop and the real model have not been accepted yet. DSH below 0.3 stays on 0.6.6.

## What it does

- **Say what a window should be.** Type "terminal", "files", a web address or a file path and it opens at once. Anything else goes to the project's conversation, and the result can only land in the window you asked for.
- **See what went wrong.** Page errors go back to the agent to be fixed. If nothing arrived, the window says so and lets you ask again. If the agent is waiting for you, the window, the sidebar and the control room show its question.
- **No layout to choose first.** A project needs a name and a place to work. Say what you want and the agent arranges the windows.
- **Arrange freely.** Up to nine windows: split, resize, drag, swap, or apply a preset. A layout change never reloads content.
- **DSH's own terminal, files and preview**, inside your windows. Terminals survive tab switches and page reloads.
- **Point and annotate.** Click a spot in a window, write one line, and it goes into the chat input without being sent.
- **Control room.** Projects waiting for you come first. It only mirrors DSH's status and never calls a model. "Run ended" does not mean success.
- **Your data in one file** on your computer, shared by Web and Desktop, with daily backups.

## Install

Web:

```bash
dsh plugin --profile web add dsh-worktable
```

If npm is unreachable, use the release file: `dsh plugin --profile web add "https://github.com/Aisland-SJL/dsh-worktable/releases/latest/download/dsh-worktable.tgz"`. Restart DSH and refresh the page afterwards.

Windows Desktop: save your work, quit the app completely from its menu or tray, run this in PowerShell, then open the app again:

```powershell
& "<Desktop installation directory>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "https://github.com/Aisland-SJL/dsh-worktable/releases/latest/download/dsh-worktable.tgz"
```

## Coming from 0.6

Projects, linked conversations, layouts and the control-room look are imported the first time 1.0 opens. The 0.6 data is left untouched, so you can go back by installing 0.6.6 again; changes made in 1.0 do not go back with you.

Removed in 1.0: the source-control and task windows, Markdown editing, and support for DSH below 0.3.

## Questions

**The Worktable is gone after a DSH update.** Open Worktable settings and check for updates, or run the install command again. If DSH itself does not start, note the DSH version, the plugin version and the first complete error before changing anything.

**Where are my projects?** In `<DSH_HOME>/worktable/worktable.json`, with the previous version and daily backups beside it. A damaged file is restored from them automatically, and the Worktable tells you.

**Are pages in windows safe?** They run in a sandbox and cannot read DSH or your sign-in, but they can use the network and read files in their own folder. Do not put untrusted pages in a folder with sensitive files. See [compatibility and security](docs/compatibility-and-security.md).

## Develop

```bash
cd 01_content
npm install
npm run build
npm test
npm run pack      # the only way to make a release package
```

Rules are in [AGENTS.md](AGENTS.md), the design is in the [PRD](02_process/PRD.md).

## Privacy

No analytics. The update check sends one read-only request to the GitHub Releases API and can be switched off in settings.

## Related

- [dsh-reminder](https://github.com/Aisland-SJL/dsh-reminder): task and approval reminders across windows
- [dsh-usage](https://github.com/Aisland-SJL/dsh-usage): balance and usage panel

## License

MIT
