# dsh-worktable 🖥️

<p align="center"><a href="README.md"><b>English</b></a> · 简体中文</p>

<p align="center">
  <a href="https://www.dsh.so/zh/artifact/dsh-worktable"><img src="https://img.shields.io/badge/%E5%B7%B2%E6%94%B6%E5%BD%95-dsh.so%20%E6%8F%92%E4%BB%B6%E5%B8%82%E5%9C%BA-0E7490?style=flat-square" alt="已收录 dsh.so 插件市场"></a>
  <a href="https://www.dsh.so/zh/artifact/dsh-worktable"><img src="https://www.dsh.so/badge/dsh-worktable.svg" alt="dsh.so 安全扫描"></a>
</p>

**DeepSeek Harness 的项目工作台。** 每个项目是对话旁边的一组窗口，控制室集中查看所有项目。

> 当前版本 **1.0.0-beta.7**，从头重写。声明支持 DSH 0.3.0-rc.1 到 0.5 之前。完整流程在 0.3.0-rc.4 和 0.4.0-rc.1 上测过，环境是 Linux 隔离网页端和模拟模型；Windows、macOS、桌面端和真实模型还没有验收。DSH 0.3 以下请继续用 0.6.6。

## 能做什么

- **直接说窗口要什么。** 输入「终端」「文件」、网址或文件路径，马上打开。其他需求发给项目的对话，做好后只会放进你指定的那个窗口。
- **出了问题看得见。** 网页报错会自动交给 AI 修改；没放进窗口时会提示，可以再要一次；AI 在等你回答时，窗口、侧栏和控制室都会显示它的问题。
- **不用先选排版。** 新建项目只要名称和一个工作位置，说出需求后由 AI 排好窗口。
- **随意摆放。** 最多 9 个窗口，可拆分、调整、拖动、互换或套用预设，换布局不会重新加载内容。
- **DSH 自带的终端、文件列表和预览**，就在你的窗口里。切换标签和刷新页面不会中断终端。
- **指哪打哪。** 在窗口里点一下，写一句话，填入聊天输入框，不会自动发送。
- **控制室。** 等你决定的项目排在最前。只读取 DSH 的状态，不调用模型。「本轮已结束」不代表成功。
- **数据是电脑上的一个文件**，网页端和桌面端共用，每天自动备份。

## 安装

网页端：

```bash
dsh plugin --profile web add dsh-worktable
```

连不上 npm 时改用安装包：`dsh plugin --profile web add "https://github.com/Aisland-SJL/dsh-worktable/releases/latest/download/dsh-worktable.tgz"`。装完重启 DSH 并刷新页面。

Windows 桌面端：先保存任务，从菜单或托盘完整退出，在 PowerShell 执行，再手动打开应用：

```powershell
& "<桌面端安装目录>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "https://github.com/Aisland-SJL/dsh-worktable/releases/latest/download/dsh-worktable.tgz"
```

## 从 0.6 升级

项目、对话绑定、布局和控制室外观在第一次打开 1.0 时自动导入。0.6 的数据原样保留，重新安装 0.6.6 就能退回；在 1.0 里做的改动不会带回去。

1.0 去掉了：源代码管理窗口、任务窗口、Markdown 编辑、DSH 0.3 以下的支持。

## 常见问题

**DSH 更新后工作台不见了。** 打开工作台设置检查更新，或重新执行安装命令。如果 DSH 自己打不开，先记下 DSH 版本、插件版本和第一条完整错误，再做改动。

**项目存在哪里？** `<DSH_HOME>/worktable/worktable.json`，旁边有上一份和每日备份。文件损坏时会自动恢复并提示你。

**窗口里的网页安全吗？** 它们运行在隔离环境里，读不到 DSH 和登录状态，但可以联网，也可以读自己所在文件夹里的文件。不要把不可信的网页放进含敏感文件的文件夹。详见[兼容与安全](docs/compatibility-and-security.md)。

## 开发

```bash
cd 01_content
npm install
npm run build
npm test
npm run pack      # 唯一的打包入口
```

规则见 [AGENTS.md](AGENTS.md)，设计见 [PRD](02_process/PRD.md)。

## 隐私

没有统计服务。检查更新时向 GitHub Releases 发一次只读请求，可以在设置里关闭。

## 相关项目

- [dsh-reminder](https://github.com/Aisland-SJL/dsh-reminder)：跨窗口的任务完成与审批提醒
- [dsh-usage](https://github.com/Aisland-SJL/dsh-usage)：余额与用量面板

## License

MIT
