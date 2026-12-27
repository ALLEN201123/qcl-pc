# QCL 电脑版 1.1.5

Windows 上的 Minecraft Java 版启动器，全中文界面，基于 Electron。**双击安装包即装，无需管理员权限，不依赖任何外部运行库。**

## 下载

- **`QCL-安装程序-1.1.5.exe`**（约 130 MB，中文自解压安装程序）← 本 Release 的 Assets（附件名为 `QCL-Setup-1.1.5.exe`，同一文件）
- 仓库：<https://github.com/ALLEN201123/qcl-pc>
- 许可：GNU GPL-3.0

装完在「设置 → 关于」里应显示 `QCL 1.1.5`。装之前请先关掉正在运行的旧版 QCL。

---

## 本版修复：卸载程序刚打开就崩溃 / 闪退

### 现象

点卸载（或控制面板 / 设置 → 应用 → 卸载）后，卸载窗口刚出现一下就消失，看起来像「刚打开卸载程序就崩溃了」。

### 根因（已复现）

`src/main/index.js` 的 `--uninstall` 分支原来是：

```js
await runUninstaller();   // 里面只 await 了 win.loadURL(...) —— 窗口一加载完就返回
app.quit();               // ← 紧跟着就退出整个应用
```

`runUninstaller()` 返回的时刻 ≠ 用户关闭窗口的时刻。`loadURL` 一 resolve，`app.quit()` 立刻被调用，整个卸载窗口刚创建出来就被关掉，进程约 2 秒内以退出码 0 结束 —— 复现结果：`exit=0 at 1889ms`，DevTools 也连不上，页面根本没机会显示。

另外两个同类隐患一并修了：

- **单实例锁**：主程序开着时再启动 `--uninstall`，第二个进程拿不到单实例锁直接 `app.quit()` 静默退出（同样表现为「刚打开就没了」）。现在 `--uninstall` 不参与单实例锁。
- **页面脚本未防护**：内联页面的 `window.qclUninstall.onProgress(...)` 在 preload 未加载时会抛 `TypeError: Cannot read properties of undefined (reading 'onProgress')`，页面白屏/像崩溃；现在加存在性判断，`run()` 失败也会把中文错误显示在状态栏而不是抛未捕获 rejection。

### 修法

- `--uninstall` 分支 `await runUninstaller()` 之后**不再 `app.quit()`**；窗口一直保留，退出只由这三处触发：点「取消」、关闭窗口、卸载完成对话框点确定（都是 `app.exit(0)`）。
- `runUninstaller()` 返回 `win` 供检查。
- 启动出错时 `dialog.showErrorBox` 后 `app.exit(1)`（原来是 quit 掉、错误码 0）。
- 内联脚本：`onProgress` 前判空，`run()` 用 `try/catch` + `.catch()` 兜底。

### 验证

- 新增 `build/verify-uninstall-crash.js`（真实 `electron . --uninstall` 启动 + CDP 读 DOM）：
  - **修前**：0/9 PASS（`exit=0 at 1889ms`，devtools 连不上，页面不存在）
  - **修后**：10/10 PASS —— 3.5 秒/5 秒后进程都存活；窗口标题 `卸载 QCL`；三项「程序文件/游戏数据/本地缓存」齐全；程序文件默认勾选且锁定；游戏数据默认不勾（保留）；preload `window.qclUninstall` 是对象；有取消/卸载按钮；点「取消」后进程以退出码 0 正常退出。
- 打包版验证（`dist/win-unpacked/QCL.exe --uninstall`）：3.5 秒存活，标题「卸载 QCL」，三项清单 + `window.qclUninstall` 正常，5.5 秒仍存活，点「取消」exit=0（5682ms）。
- 回归：`build/verify-uninstall.js` 54/54 PASS、`build/verify-uninstall-ui.js` 17/17 PASS。
  - 其中 `verify-uninstall.js` 里旧的「`runUninstaller` 后紧跟 `app.quit()`」断言正是 bug 本身，已改为断言「不再立刻 quit」+「closed/取消/完成三处都有 `app.exit(0)`」。

### 顺带修

安装程序界面和注册表 `HKCU\...\Uninstall\QCL` 的 `DisplayVersion` 一直写死 `1.0.0`（`Installer.cs` 常量没跟着版本走），导致「应用和功能」里列出的是 1.0.0。现在 `make-installer.ps1 -Version` 会在编译前把 `Installer.cs` 的版本常量替换成实际版本号 —— 本版起显示 `1.1.5`。

---

## 如何更新

1. 关闭正在运行的旧版 QCL。
2. 运行 `QCL-安装程序-1.1.5.exe`，覆盖安装到原目录；**账号、实例、存档等游戏数据默认不动**。
3. 打开后在「设置 → 关于」确认显示 `QCL 1.1.5`。

## 校验

- 安装包大小：136,524,288 字节（130.2 MB）
- SHA256：见本页底部
- 附件名 `QCL-Setup-1.1.5.exe` 与本地 `QCL-安装程序-1.1.5.exe` 为同一文件（GitHub 附件名过滤中文，故用 ASCII 名）。
