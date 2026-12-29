# dsh-worktable（工作台）

DeepSeek Harness（DSH）插件。每个项目是对话旁边的一组窗口，控制室集中查看所有项目。纯增量，不替换、不禁用官方插件。

## 能做什么

- **直接说想要什么**：在窗口里输入「终端」「文件」、网址或文件路径，马上打开。其他需求发给项目的对话，AI 做好后只会放进你指定的那个窗口。
- **做错了看得见**：网页出错会自动告诉 AI 去改；没放进窗口时会提示并可以再要一次；AI 在等你回答时，窗口、侧栏和控制室都会显示它的问题。
- **新建项目**：只填名称、选一个文件夹或已有对话。图标是单色 SVG，可以换颜色。
- **布局**：不用先选。说出需求，AI 会排好窗口，也可以自己改。最多 9 个窗口，可拆分、拖动、互换、套用预设。换布局不会重新加载内容。
- **终端、文件列表、预览**：直接使用 DSH 自带的。切换标签和刷新页面不会中断终端；DSH 重启后自动开新的终端。
- **标注**：在窗口里点一下，写一句话，填入聊天输入框，不会自动发送。
- **控制室**：等你决定的项目排在最前。只读取 DSH 已有的状态，不调用模型。
- **删除**：删除项目时可以连对话和文件夹一起删掉，删之前先列清楚。DSH 0.3 只能归档对话；DSH 0.4 上打开过的对话会立即收起，下次启动 DSH 时删净。
- **数据**：项目存在电脑上的文件里，网页端和桌面端共用，每天自动备份。

## 1.0.0-beta.6

从头重写。**这是测试版。**

- 0.6 的项目、对话绑定、布局和控制室外观第一次打开时自动导入。旧数据原样保留，可以退回 0.6。
- 去掉的功能：源代码管理窗口、任务窗口、Markdown 编辑、收纳条自由摆放、DSH 0.3 以下的支持。
- 窗口需求默认发到项目自己的对话，不再每次新建。

实测范围（Linux 隔离网页端，模型为本地模拟服务）：DSH 0.4.0-rc.1 和 0.3.0-rc.4 上完整流程各 17 步通过，包括 0.6 数据导入、AI 放入网页并改错、终端、重启恢复。**还没有验收**：Windows、macOS、桌面端、真实 DeepSeek 模型、外部网站窗口、其他插件加入的卡片。声明支持 0.3.0-rc.1 到 0.5.0 之前，其余版本允许加载但没有逐个测试。

## 安装

网页端：

    dsh plugin --profile web add "https://github.com/Aisland-SJL/dsh-worktable/releases/latest/download/dsh-worktable.tgz"

装完重启 DSH 并刷新页面。

Windows 桌面端：先保存任务，从菜单或托盘完整退出，在 PowerShell 执行，再手动打开应用：

    & "<桌面端安装目录>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "https://github.com/Aisland-SJL/dsh-worktable/releases/latest/download/dsh-worktable.tgz"

## 退回 0.6

退出 DSH，用同样的命令安装 `https://github.com/Aisland-SJL/dsh-worktable/releases/download/v0.6.6/dsh-worktable-0.6.6.tgz`，再打开 DSH。0.6 会读取它原来的数据；在 1.0 里新做的改动不会带回去。

## 权限与外部服务

- **文件**：读写 `<DSH_HOME>/worktable/`；按你的操作新建项目文件夹；只有你在删除窗口里勾选后，才永久删除那个项目的对话或文件夹（不进回收站）；只读你或 AI 放进窗口的网页及其所在文件夹。文件列表、预览和终端由 DSH 自己提供。
- **命令**：插件自己不执行命令。你打开的终端是 DSH 的终端，里面的命令等同你本人操作。
- **网络**：检查更新时访问 `api.github.com`，不含项目或账号信息，可在设置里关闭。窗口里的网页可以自行联网。
- **凭据**：不读取、不保存、不上传任何 Key、Token 或 Cookie。
- **网页隔离**：窗口里的 HTML 运行在 sandbox 里，读不到 DSH 的页面和登录状态。不要把不可信的网页放进含敏感文件的文件夹。

接口和安全细节见源码仓库的 `docs/compatibility-and-security.md`。

## 从源码构建

    cd 01_content
    npm install
    npm run build
    npm test

必须在 `01_content` 下构建。开发规则见 [AGENTS.md](https://github.com/Aisland-SJL/dsh-worktable/blob/main/AGENTS.md)，设计见 [PRD](https://github.com/Aisland-SJL/dsh-worktable/blob/main/02_process/PRD.md)。

## License

MIT
