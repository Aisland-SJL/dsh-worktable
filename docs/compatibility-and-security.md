# 兼容、权限与安全（1.0）

0.6 及更早版本的说明见 [compatibility-and-security-0.6.md](compatibility-and-security-0.6.md)。

## 兼容范围

声明支持 DSH `0.3.0-rc.1` 到 `0.5.0` 之前。已在 Linux 隔离网页端实测 `0.3.0-rc.4` 和 `0.4.0-rc.1`（模型为本地模拟服务）；其他版本允许加载，但没有逐个测试。Windows、桌面端和真实模型的验收结果见 [包内 README](../01_content/README.md)。

## 接口

| 地址 | 方法 | 身份 | 用途 |
| --- | --- | --- | --- |
| `/api/worktable/health` | GET/HEAD | 公开 | 版本与是否运行 |
| `/api/worktable/state` | GET/POST | 登录用户 | 读取、等待和提交项目数据 |
| `/api/worktable/page` | POST | 登录用户 | 为一个 HTML 文件生成临时只读地址；保存页面自己的数据 |
| 预览地址 | GET/HEAD | 随机地址 | 读取该 HTML 及同目录资源 |
| `/api/worktable/template` | GET | 登录用户 | 界面样式和模板 |
| `/api/worktable/asset/sea.jpg` | GET/HEAD | 登录用户 | 控制室默认背景 |
| `/api/worktable/folder` | POST | 登录用户 | 在已存在的文件夹里新建一个文件夹 |
| `/api/worktable/remove-info` | POST | 登录用户 | 列出删除一个项目会涉及的文件夹、文件数和大小，只读 |
| `/api/worktable/remove` | POST | 登录用户 | 永久删除用户勾选的对话和文件夹；只接受这个项目自己的，系统、DSH 和共用的文件夹会拒绝 |

终端、文件列表和文件预览走 DSH 自己的接口和权限，工作台不再提供终端、Git 或写文件接口。AI 的工具不能删除项目、对话或文件夹。

## 网页隔离

- 窗口里的 HTML 运行在没有 `allow-same-origin` 的 sandbox 中，读不到 DSH 页面、登录状态和私有接口。
- 预览地址随机，只读，只覆盖该 HTML 所在文件夹（含子文件夹），不返回隐藏文件；长时间不用自动失效。不要把不可信的网页放进含敏感文件的文件夹。
- 隔离不等于断网：页面仍可以访问网络。
- 页面的 `localStorage` 由工作台代存，按页面文件区分。
- DSH 默认拒绝一切跨站请求，隔离页面的请求也算。工作台只对预览地址的 GET/HEAD 放行，主机校验仍由 DSH 完成；其他接口不受影响。

## AI 工具

`worktable_show` 只能把内容放进与当前对话相关的窗口，不能写文件，也不能执行命令。

## 网络

除用户打开的网页外，工作台只访问 `api.github.com` 检查更新，可以在设置里关闭。请求不含项目、对话或账号信息。

## 数据位置与恢复

项目保存在 `<DSH_HOME>/worktable/worktable.json`，旁边是上一份和每日备份。文件损坏时会自动恢复并提示。需要手动恢复时，先退出 DSH，再用备份替换该文件。
