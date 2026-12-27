<div align="center">
    <img width="88" src="build/icon.png"></img>
</div>

<h1 align="center">QCL · Quanta Craft Launcher</h1>
<h3 align="center">A Windows launcher for Minecraft: Java Edition</h3>

<div align="center">

[![License](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D4)
![Version](https://img.shields.io/badge/Version-1.1.5-orange)
![Electron](https://img.shields.io/badge/Electron-33-47848F)

</div>

🌍 **Language**
[简体中文](./README.md) | English

---

> ✨ **About**
> Quanta Craft Launcher (QCL) is a Windows launcher for Minecraft: Java Edition, built with Electron. Its launch core is implemented after the [MultiMC](https://github.com/MultiMC/Launcher) source, and its layout follows the [Android QCL](https://github.com/ALLEN201123/Quanta-Craft-Launcher) design (left icon navigation + announcement / 3D character / account & launch panel). It focuses on making **ancient versions (pre-classic → beta → RC)** installable and launchable, while supporting the latest 26.x versions as well.

---

## 🚀 Features

✅ **All versions**
- From **pre-classic / classic / indev / infdev / alpha / beta / RC** up to **26.x**
- Ships **258 archived builds from Betacraft** (including 74 weekly snapshots removed from official sources); ancient versions get the Betacraft compatibility arguments automatically
- Loaders: Forge / NeoForge / Fabric / Quilt / ModLoader / Babric / **OptiFine** (recommended by version: ancient → ModLoader, 1.0~1.13.2 → Forge, 1.14+ → Fabric)

⚙️ **Highlights**
- **Chinese patches**: a complete port of the Android `LegacyChinesePack.java` — 77 rule groups, 71 patch packages, 256→4096 glyph atlas, 4359-character table, 223 official bitmap glyphs
- **Download center**: game / modpack / mod / resource pack / shader / world / data pack / favorites; required dependencies are listed automatically
- **Save management**: details, backup, backup list, restore, export, recycle-bin delete, open folder
- **Modpacks**: export (optional mods/config/saves/resource packs) and import (QCL `.zip` / Modrinth `.mrpack`)
- **Java auto-selection**: ≤1.16.5→8, 1.17~1.20.4→17, 1.20.5~1.21.11→21, 26.x→25; one-click download when no local Java is found
- **Server hosting**: vanilla / Paper / Purpur / Fabric / Forge / NeoForge, 46 `server.properties` options, RCON console, plugin/mod management, auto backups, crash diagnosis, tunnel
- **Multiplayer**: built-in Terracotta P2P networking — create or join a room
- **Toolbox**: daily luck, memory optimization, junk cleanup, disk usage, echo wall, custom file download
- **Theming**: light / dark modes, 8 accent presets + custom colour, 10 built-in wallpapers + custom; frameless merged window
- **Pre-launch check**: validates client jar and libraries by SHA-1 and repairs missing/corrupt files

---

## 🎮 Screenshots

<div align="center">
  <img src=".github/images/qcl-pc-home.png" width="84%" alt="Home">
  <br>
  <img src=".github/images/qcl-pc-versionlist.png" width="30%" alt="Instances">
  <img src=".github/images/qcl-pc-download.png" width="30%" alt="Download center">
  <img src=".github/images/qcl-pc-setting.png" width="30%" alt="Settings">
  <br>
  <img src=".github/images/qcl-pc-server.png" width="30%" alt="Server">
  <img src=".github/images/qcl-pc-toolbox.png" width="30%" alt="Toolbox">
  <img src=".github/images/qcl-pc-versionsetting.png" width="30%" alt="Instance settings">
</div>

---

## 📥 Download

Get the installer from [GitHub Releases](https://github.com/ALLEN201123/qcl-pc/releases/latest):

| File | Notes |
|---|---|
| **QCL-Setup-1.1.5.exe** | Chinese self-drawn installer (~130 MB), double-click to install, **no admin rights required** (stored in-repo as `QCL-安装程序-1.1.5.exe`, same file) |

- Current version: **1.1.5**, Windows 10/11 x64
- Installs to `%LOCALAPPDATA%\Programs\QCL` by default; **no external runtime required** (.NET Framework 4.x ships with Windows)
- Game data defaults to `文档\QCL` (configurable in Settings)
- Close any running QCL before installing; after installing, "设置 → 关于" should show `QCL 1.1.5`

---

## 📝 Release notes

1.1.5 fixes **the uninstaller closing right after it opens**: the `--uninstall` window was killed by `app.quit()` right after creation. The window now stays until the user clicks Cancel / closes it / finishes uninstalling; `--uninstall` also no longer takes part in the single-instance lock, and the page script no longer throws when preload is not ready yet. Also fixed the installer UI and registry `DisplayVersion` being stuck at `1.0.0`.

> Per-version changelogs are published on [GitHub Releases](https://github.com/ALLEN201123/qcl-pc/releases); this page does not list every version.

### Recent highlights

- **1.1.5**: uninstaller no longer crashes on open; installer version follows the build
- **1.1.4**: fixed ancient-version ModLoader install failure (corrupt ZIP local header) — jar re-verified after download + CRC32 self-check
- **1.1.3**: fixed cape flipping / clipping into the back
- **1.1.2**: click-to-press squash feedback on the character
- **1.1.1**: character rework (voxel second skin layer + 11 procedural animations)
- **1.1.0**: fixed false "Microsoft account expired" + added the uninstaller
- **1.0.8**: server features completed (port auto-increment, plugin/mod management)
- **1.0.5**: new "Server" page — one-click hosting (multi-core, RCON, backups, crash diagnosis)
- **1.0.4**: new "Toolbox"

---

## ❓ FAQ

**Do I need a genuine account?**
Microsoft login is supported (device-code flow, requires network), as are offline accounts and third-party external login (authlib-injector). This project does not include Minecraft game files or assets.

**Do ancient versions show Chinese?**
Yes. 77 Chinese patch groups cover all ancient versions; the launcher injects the Betacraft proxy and Java 7+ TimSort compatibility arguments automatically.

**Where is the game data?**
By default `文档\QCL`. `libraries` and `assets` are shared between instances; the rest (`saves` / `mods` / `config`) is per-instance. The program folder has a "QCL数据" entry pointing at it.

**Why is the installer a self-drawn .exe?**
The installer is a .NET Framework 4.x WinForms app (`build/installer/Installer.cs`) with no extra runtime needed; NSIS packaging fails easily on low-memory machines and is no longer used.

**Where do I see what changed in each version?**
[GitHub Releases](https://github.com/ALLEN201123/qcl-pc/releases).

---

## 🛠 Development & build

```powershell
cd qcl-pc
npm start            # run in development
npm run pack         # unpacked build: dist\win-unpacked\QCL.exe
# build the Chinese installer (.NET csc self-drawn)
powershell -ExecutionPolicy Bypass -File build\make-installer.ps1 -Version 1.1.5
```

- Requirements: Node.js + Electron 33; Windows PowerShell; built-in `csc.exe`
- `build/verify-*.js` contains real verification scripts (70+ of them); `build/shot-readme.js` captures the README screenshots
- IPC contract: [`docs/CONTRACT.md`](docs/CONTRACT.md); Chinese patch notes: [`docs/CHINESE_PACK.md`](docs/CHINESE_PACK.md)

### Layout

```
qcl-pc/
  electron-builder.config.js   packaging config (afterPack uses rcedit for icon/version)
  build/make-installer.ps1    builds the Chinese installer
  build/installer/Installer.cs installer source (WinForms)
  build/verify-*.js           verification scripts
  docs/CONTRACT.md             IPC / data / core-module contract
  src/main/index.js            main-process entry
  src/main/window.js           frameless merged window
  src/main/ipc.js              IPC routes
  src/main/core/               launcher core (after MultiMC / HMCL)
  src/preload/index.js         contextBridge (window.qcl)
  src/renderer/                UI (plain HTML/CSS/JS, no build step)
  vendor/                     MultiMC / HMCL sources (read-only reference, not in repo)
```

---

## 📜 License

Licensed under **[GNU GPL-3.0](LICENSE)**. Distributing an installer requires providing the corresponding source.

Third-party components (Electron / three.js etc.) are used under their respective licenses.

---

## 🤝 Credits

- [Android QCL](https://github.com/ALLEN201123/Quanta-Craft-Launcher): same-family product; reference for ancient-version lists, Chinese patches, accent colour and layout
- [HMCL](https://github.com/HMCL-dev/HMCL) / [HMCL-PE](https://github.com/Tungs-HMCL/HMCL-PE): layout, loaders and multiplayer references
- [MultiMC](https://github.com/MultiMC/Launcher): launch-core reference (library rules, natives, asset index, Java detection, command line)
- [Betacraft](https://betacraft.uk/): actual runtime dependency for archived ancient builds (258) and legacy proxy
- [FoldCraftLauncher (FCL)](https://github.com/FCL-Team/FoldCraftLauncher): UI layout reference
- [Terracotta](https://github.com/burningtnt/Terracotta): P2P multiplayer tunneling

---

## ⚠️ Disclaimer

- This project **does not include Minecraft game files or assets**. A genuine account (or self-created offline account) is required.
- QCL is an independent third-party project, not affiliated with, endorsed by, or authorized by Mojang Studios or Microsoft.
- Multiplayer (Terracotta) is restricted to mainland China.
