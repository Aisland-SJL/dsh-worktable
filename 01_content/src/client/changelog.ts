import { t } from './i18n'
export const CHANGELOG_VERSION = 'v1.0.0'
export const NOTES = (): string => t(`更新公告 · v1.0.0

工作台整个重写了一遍。

【窗口】直接说想要什么。终端、文件、网址马上打开；其他需求交给 AI，结果只会放进你指定的那个窗口。页面出错时能看到原因，并一键让 AI 修复。
【新建】只需要名称和一个工作位置，不用先选窗口排版。说出你想要的，AI 会排好窗口。
【布局】窗口可以随意拆分、拖动、互换，换布局时内容不会重新加载。
【终端和预览】改用 DSH 自带的终端、文件列表和预览，切换标签不会中断终端。
【控制室】等你决定的项目排在最前，并直接显示 AI 在问什么。
【数据】项目保存在电脑上的文件里，每天自动备份。0.6 的项目会自动搬过来，旧数据原样保留。
【取消】源代码管理和任务窗口已移除；Markdown 只预览，不再编辑。
`, `What's new · v1.0.0

The Worktable has been rewritten.

[Windows] Say what you want. Terminals, files and web addresses open at once; anything else goes to the agent, and the result can only land in the window you asked for. Page errors are shown, with one click to have them fixed.
[New project] Only a name and a place to work. No layout to choose first: say what you want and the agent arranges the windows.
[Layout] Split, resize, drag and swap windows freely. Content is never reloaded by a layout change.
[Terminal and preview] Now DSH's own. Switching tabs no longer ends a terminal.
[Control room] Projects waiting for you come first, with the actual question.
[Data] Projects live in a file on your computer with daily backups. 0.6 projects move over by themselves; the old data is left as it was.
[Removed] Source control and task windows. Markdown is preview only.
`)
