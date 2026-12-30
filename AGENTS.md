# dsh-worktable 项目规则

> 工作台容器插件：侧边栏里收纳 agent 级项目的「应用抽屉」。纯增量，不替换官方插件。

## 协作方式（用户定案，最高优先级）

- **设计先给最小版**：任何 UI/文案/方案先交「最少元素」版本给用户拍板，确认后再增量；
  默认克制——没有存在理由的元素不放；不一次搭「完整版」再返工。
- **长任务拆 checkpoint**：每个可验收阶段完成后停下汇报，等用户确认再进下一段；
  不一口气跑完长任务。
- **对外动作永远先审**：发布、评论、给观众的内容、任何公开操作，一律先给用户过目，
  用户不点头不执行。
- **改完必读回**：每次编辑后读回改动处的完整行/段落，确认无残留、无断尾
  （包含命令与 URL）。
- **验收用最终产物，不用中间信号**：任何交付物（tgz、命令、文档、UI）的验收动作必须是
  「解包 / 复制 / 实跑用户路径」；「构建成功」「bundle 里有字符串」「退出码 0」不算验收。
- **发布前自跑最终产物清单**：干净目录安装、最终包逐文件核对、双资产哈希、关键行逐字
  grep —— 先自查再报告，不等外部复审来抓。
- **发布包验收=结构检查 + 真实安装**：标准 package/ 前缀、白名单精确 7 文件（无 src/、.map），
  再独立目录 npm install + import() 断言；仅核对文件存在不能证明包可安装。
- **声明可证伪**：只写已验证范围；安装/导入不是端到端验收，版本比较正常不等于通知覆盖所有用户。
- **同 tag 资产不可覆盖（用户已拍板）**：坏包处理 = 发新版本号 + 旧 Release 正文标注问题，
  默认不替换旧资产；仅经用户明确批准的紧急补救例外，且须：不改名（保持原 URL 名）、
  用已验证包、不删不盖现有资产、上传后从完整 URL 下载核对、旧 Release 注明补救经过。

## 边界

- 插件包根目录 = `01_content/`；本仓库其余目录是项目文档与测试。
- **不替换、不禁用任何官方插件**。DSH 自带的功能（终端、文件、预览、对话、输入框）直接用，不重写。
- dsh-travelatlas 是入驻项目而非本仓库的一部分。
- 平台与版本的实测范围只写在 `01_content/README.md`，不外推。
- 0.x 的规则和发布记录在本文件的 git 历史、`02_process/drafts/PRD-0.x.md` 和 `docs/compatibility-and-security-0.6.md`。

## 代码地图（`01_content/src`）

| 位置 | 负责 |
| --- | --- |
| `shared/model.ts` | 项目、布局、标签的数据结构和全部纯函数；判断用户一句话要什么 |
| `shared/patch.ts`、`client/sync.ts`、`server/store.ts` | 改动的合并、同步、写盘、备份和恢复 |
| `shared/import06.ts` | 导入 0.6 的浏览器数据 |
| `server/tool.ts` | AI 工具 `worktable_show`，窗口归属的唯一判断处 |
| `server/pages.ts`、`server/previewFiles.ts` | 隔离网页：注入、错误回报、页面数据、只读文件 |
| `client/host.ts` | 与 DSH 的全部接触点；DSH 接口变化先改这里 |
| `client/official.tsx` | 官方终端、文件、预览放进窗口 |
| `client/app.ts` | 用户动作；界面组件只调用它 |
| `client/Workspace.tsx`、`Console.tsx`、`Drawer.tsx`、`dialogs.tsx` | 工作区、控制室、侧栏、弹窗 |

## 构建、测试与打包

在 `01_content` 下执行：

```powershell
npm install
npm run build
npm test
npm run test:e2e -- <DSH 安装目录> <tgz 路径>
npm run pack
```

- **构建必须在 `01_content` 下执行**，否则 lib 会写到仓库根，宿主仍加载旧文件。
- **合并前 CI 必须通过**（用户 2026-12-29 定）：`.github/workflows/ci.yml` 在 Ubuntu 和 Windows 上对 DSH 0.3 和 0.4 各跑一遍 `npm run pack`。合并本身仍要等用户点头。
- **`npm run pack` 是唯一的打包入口**，禁止裸 `npm pack` 或手工 tar。它依次做：身份与版本一致性、单元测试、构建、7 文件结构、独立目录安装并导入、客户端加载门禁、安装产物的路由测试、真实 DSH 端到端、双资产同一 SHA。脚本不推送、不打 tag、不发布。
- 端到端需要设置 `WT_DSH`（多个 DSH 目录用逗号分隔），没有设置时脚本会明确写「没有做」，不能当作通过。**发布前 0.3 和 0.4 都要跑。**
- 端到端只使用临时 DSH_HOME、随机端口和本地模拟模型，不碰正式 DSH，不花模型额度。它需要 PATH 上有 pnpm 和 Node 24；`WT_PLAYWRIGHT` 可以指定 Playwright 的位置。
- 上传后必须跑 `npm run verify:remote -- --expect-sha <SHA> [tag]`。
- 客户端 bundle 必须保持 `window.__ModuleLoader__.load`，外部依赖只有 react、react-dom、react/jsx-runtime、`@deepseek-ai/dsh-client-ui-primitives`。

## 必须遵守的约定

- **窗口归属只由服务端判断**：看哪个窗口在等这个对话，不从提示词、文件夹或项目名推断。猜不出来就报错，不要放进窗口 1。
- **失败要说出来**：窗口没有得到结果、页面报错、文件恢复，都要在原位置说明原因和下一步。
- **提示词零泄漏（硬约束）**：发给 AI 的内容不得写入用户的个人工作区分组名、其他项目名或无关的私人路径。
- **隔离不能放宽**：网页窗口禁止 `allow-same-origin`；预览放行只限匿名 GET/HEAD 的预览地址（`sandboxedPreviewAdmission`）。
- **私有接口**一律经过 `routeRejection`；公开的只有 health 和随机预览地址。
- **DSH 0.3 与 0.4 的差异**：嵌套服务名不同（`uiSession.sessionStatus` 与 `uiSession:sessionStatus`），每个名字单独注入，读取没有注入的会抛错；`ctx.on` 的提前执行必须写 `{ prepend: true }`。
- **样式**：重置样式只写在 `:where(.wt-root)` 里，否则会盖住放进来的官方组件。圆形要同时写 `corner-shape: round`。滚动容器内居中用 `safe center`。
- **布局**：预设只能追加到末尾；换布局不能重新加载内容（端到端有检查）。窗口编号按从上到下、从左到右。
- **控制室**：`wt-console` 固定首位、不可删除；隐藏项目不进网格；done 只写中性的「本轮已结束」，不代表成功；只读宿主状态，不调用模型。
- **侧栏状态灯**：空心未绑定、实心已绑定；灰平时、蓝色呼吸运行中、绿本轮结束、黄需要判断。
- **弹窗**由展开和收起两种侧栏共用一份。
- **路径**用 `joinPath` / `parentDir` / `baseName` 或 Node `path`，不手写分隔符。
- **数据结构变更**同步更新 PRD §3。
- **样式模板** `template/dshell.css` 与 `dshell.html` 是网页外观的唯一来源。

## 安装与重启

- 网页端：`dsh plugin --profile web add <包或地址>`；桌面端用安装目录里的 `resources/runtime/cli/bin/dsh.cmd plugin --profile desktop add <包或地址>`。不要混用。
- 桌面端安装前由用户完整退出，安装后由用户手动打开。不得自动关闭或重启用户的正式 DSH。
- 写入用户的 DSH 需要用户授权。
