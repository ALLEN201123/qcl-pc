<div align="center">
    <img width="88" src="build/icon.png"></img>
</div>

<h1 align="center">QCL · Quanta Craft Launcher</h1>
<h3 align="center">量子方块启动器 — Windows 上的 Minecraft: Java Edition 启动器</h3>

<div align="center">

[![License](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D4)
![Version](https://img.shields.io/badge/Version-1.1.5-orange)
![Electron](https://img.shields.io/badge/Electron-33-47848F)

</div>

🌍 **语言**
简体中文 | [English](./README_EN.md)

---

> ✨ **项目简介**
> 「Quanta Craft Launcher（QCL，量子方块启动器）」是一个 Windows 平台的 Minecraft: Java Edition 启动器，基于 Electron。启动核心参照 [MultiMC](https://github.com/MultiMC/Launcher) 源码实现，界面沿用与[安卓版 QCL](https://github.com/ALLEN201123/Quanta-Craft-Launcher) 同源的版式（左侧图标导航 + 公告 / 3D 人物 / 账号启动栏）。重点是把**远古版本（pre-classic → beta → RC）能不能装、能不能启动**做透，同时一路支持到最新的 26.x。

---

## 🚀 核心特性

✅ **全版本支持**
- 从 **pre-classic / classic / indev / infdev / alpha / beta / RC** 到最新 **26.x** 都能装、能启动
- 内置 **258 条 Betacraft 考古归档**（含官方已删除的 74 个周快照），远古版本自动注入 Betacraft 兼容参数
- 支持加载器：Forge / NeoForge / Fabric / Quilt / ModLoader / Babric / **OptiFine**（按版本自动推荐：远古 → ModLoader、1.0~1.13.2 → Forge、1.14+ → Fabric）

⚙️ **功能亮点**
- **中文补丁**：安卓版 `LegacyChinesePack.java` 完整移植 —— 77 组规则、71 个补丁包、字模 256→4096、4359 字符表、223 张官方点阵
- **下载中心**：游戏 / 整合包 / 模组 / 资源包 / 光影 / 世界 / 数据包 / 收藏 八大分类；装模组时自动列出必需前置
- **存档管理**：详情、备份、备份列表、恢复、导出、删除到回收站、打开文件夹
- **整合包**：导出（可选模组/配置/存档/资源包）与导入（QCL `.zip` / Modrinth `.mrpack`）
- **Java 自动匹配**：≤1.16.5→8、1.17~1.20.4→17、1.20.5~1.21.11→21、26.x→25；本机没有 Java 时支持免登录一键下载
- **服务端**：一键开服（原版 / Paper / Purpur / Fabric / Forge / NeoForge），46 项 `server.properties`、RCON 控制台、插件/模组管理、自动备份、崩溃诊断、内网穿透
- **多人联机**：内置 Terracotta（陶瓦联机）P2P 内网穿透，创建 / 加入房间
- **百宝箱**：今日人品、内存优化、清理游戏垃圾、磁盘占用统计、回声洞、下载自定义文件
- **主题**：日间 / 夜间双模式、8 套主题色预设 + 自定义取色、10 张内置壁纸 + 自定义壁纸；无边框融合窗口
- **启动前检查**：按 SHA-1 校验客户端 jar 与库，缺失/损坏自动补全

---

## 🎮 使用截图

<div align="center">
  <img src=".github/images/qcl-pc-home.png" width="84%" alt="主界面">
  <br>
  <img src=".github/images/qcl-pc-versionlist.png" width="30%" alt="版本列表">
  <img src=".github/images/qcl-pc-download.png" width="30%" alt="下载中心">
  <img src=".github/images/qcl-pc-setting.png" width="30%" alt="设置">
  <br>
  <img src=".github/images/qcl-pc-server.png" width="30%" alt="服务端">
  <img src=".github/images/qcl-pc-toolbox.png" width="30%" alt="百宝箱">
  <img src=".github/images/qcl-pc-versionsetting.png" width="30%" alt="版本设置">
</div>

---

## 📥 下载

从 [GitHub Releases](https://github.com/ALLEN201123/qcl-pc/releases/latest) 下载安装包：

| 文件 | 说明 |
|---|---|
| **QCL-Setup-1.1.5.exe** | 中文自绘安装程序（约 130 MB），双击即可安装，**无需管理员权限**（仓库内另存为 `QCL-安装程序-1.1.5.exe`，同一文件） |

- 当前版本：**1.1.5**，Windows 10/11 x64
- 默认安装到 `%LOCALAPPDATA%\Programs\QCL`，**不依赖任何外部运行库**（.NET Framework 4.x 系统自带）
- 游戏数据默认在 `文档\QCL`（可在设置里改）
- 装之前请先关掉正在运行的旧版 QCL；装完在「设置 → 关于」里应显示 `QCL 1.1.5`

---

## 📝 更新说明

本版（1.1.5）修**卸载程序刚打开就崩溃/闪退**：`--uninstall` 的独立卸载窗口刚创建就被主进程的 `app.quit()` 关掉，现在窗口会一直保留，由用户点「取消」/ 关闭窗口 / 卸载完成才退出；同时 `--uninstall` 不再参与单实例锁，页面脚本在 preload 未就绪时也不再有未捕获异常。顺带修安装程序界面与注册表 `DisplayVersion` 一直写死 `1.0.0` 的问题。

> 逐版本更新日志统一发布在 [GitHub Releases](https://github.com/ALLEN201123/qcl-pc/releases)，本页不逐版罗列。

### 近期重要更新

- **1.1.5**：修卸载程序刚打开就闪退 + 安装程序版本号跟随
- **1.1.4**：修远古版本 ModLoader 安装失败（ZIP 本地头损坏）—— 客户端 jar 落盘后重读校验 + CRC32 自检
- **1.1.3**：修人物披风翻面与贴背
- **1.1.2**：点击人物的按压回弹反馈
- **1.1.1**：主界面人物重做（第二层皮肤体素化 + 11 个程序化动作）
- **1.1.0**：修微软账号假过期 + 补卸载程序
- **1.0.8**：服务端补齐（端口递增、插件/模组管理）
- **1.0.5**：新增「服务端」一键开服（多核心、RCON、备份、崩溃诊断）
- **1.0.4**：新增「百宝箱」

---

## ❓ 常见问题

**Q：需要正版账号吗？**
A：支持微软正版登录（设备码流程，需要联网）、离线账号，以及第三方外置登录（authlib-injector）。本项目不包含 Minecraft 游戏本体与资源。

**Q：远古版本能显示中文吗？**
A：支持。77 组中文补丁覆盖全远古版本；启动时自动注入 Betacraft 代理参数与 Java 7+ TimSort 兼容参数，不需要手动设置。

**Q：游戏数据存在哪里？**
A：默认 `文档\QCL`。`libraries` 与 `assets` 多实例共享，其余（`saves` / `mods` / `config`）按实例隔离；程序目录下有「QCL数据」入口。

**Q：为什么安装器是 .exe 自绘界面？**
A：安装器是 .NET Framework 4.x WinForms 自绘（`build/installer/Installer.cs`），无需额外运行库；NSIS 打包在本机内存不足时易失败，已弃用。

**Q：在哪里看每个版本改了什么？**
A：以 [GitHub Releases](https://github.com/ALLEN201123/qcl-pc/releases) 为准；release 说明里写有该版全部变更。

---

## 🛠 开发与构建

```powershell
cd qcl-pc
npm start            # 直接运行（开发）
npm run pack         # 打目录版：dist\win-unpacked\QCL.exe
# 出中文安装程序（.NET csc 自绘）
powershell -ExecutionPolicy Bypass -File build\make-installer.ps1 -Version 1.1.5
```

- 环境：Node.js + Electron 33；Windows PowerShell；系统自带 `csc.exe`
- `build/verify-*.js` 是各功能的真实验收脚本（70+ 个），`build/shot-readme.js` 负责 README 截图
- 接口契约见 [`docs/CONTRACT.md`](docs/CONTRACT.md)，中文补丁说明见 [`docs/CHINESE_PACK.md`](docs/CHINESE_PACK.md)

### 目录结构

```
qcl-pc/
  electron-builder.config.js   打包配置（afterPack 用 rcedit 写图标/版本信息）
  build/make-installer.ps1    生成中文安装程序
  build/installer/Installer.cs 安装程序源码（WinForms）
  build/verify-*.js            各功能真机验收脚本
  docs/CONTRACT.md             接口契约（IPC / 数据结构 / 核心模块签名）
  src/main/index.js            主进程入口
  src/main/window.js           无边框融合窗口
  src/main/ipc.js              IPC 路由
  src/main/core/               启动器核心（参照 MultiMC / HMCL）
  src/preload/index.js         contextBridge 桥（window.qcl）
  src/renderer/                界面（原生 HTML/CSS/JS，无构建步骤）
  vendor/                     MultiMC / HMCL 源码（只读参照，不进仓库）
```

---

## 📜 开源协议

本项目采用 **[GNU GPL-3.0](LICENSE)** 授权。分发安装包时须同时提供对应源码。

第三方组件（Electron / three.js 等）按各自许可使用，详见各组件随附的许可证。

---

## 🤝 贡献与致谢

### 相关项目

- [安卓版 QCL](https://github.com/ALLEN201123/Quanta-Craft-Launcher)：同源产品，远古版本清单、中文补丁、主题色与版式参考
- [HMCL](https://github.com/HMCL-dev/HMCL) / [HMCL-PE](https://github.com/Tungs-HMCL/HMCL-PE)：目录布局、加载器与联机参考
- [MultiMC](https://github.com/MultiMC/Launcher)：启动核心实现参照（库规则、natives、资源索引、Java 检测、命令行拼装）
- [Betacraft](https://betacraft.uk/)：远古版本归档（258 条）与老版本代理的实际运行依赖
- [FoldCraftLauncher (FCL)](https://github.com/FCL-Team/FoldCraftLauncher)：界面版式参照
- [Terracotta](https://github.com/burningtnt/Terracotta)：多人联机 P2P 内网穿透

---

## ⚠️ 免责声明

- 本项目**不包含 Minecraft 游戏本体与资源**，使用需自备正版账号（或自建离线账号）。
- QCL 是独立第三方项目，与 Mojang Studios、Microsoft 没有关联、背书或官方授权。
- 多人联机功能（Terracotta）仅限中国大陆地区使用。
