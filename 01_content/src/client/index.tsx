import css from './styles.css'
import { connectHost } from './host'
import { connectOfficial, seatChildren } from './official'
import { Drawer, GUEST_SEAT } from './Drawer'
import { followHost } from './app'
import { sync } from './sync'
import { Workspace } from './Workspace'

export const name = 'dsh-worktable'
export const inject = ['slots', 'locale', 'sessions', 'conversation']

export function apply(ctx: any): void {
  ctx.effect(() => {
    const style = document.createElement('style'); style.dataset.dshPlugin = name; style.textContent = css
    document.head.append(style); return () => style.remove()
  }, 'dsh-worktable: styles')
  connectHost(ctx)
  connectOfficial(ctx)
  ctx.effect(() => sync.start(), 'dsh-worktable: data')
  ctx.effect(() => followHost(), 'dsh-worktable: navigation')
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'dsh-worktable-space', order: 100, children: seatChildren }, Workspace), 'dsh-worktable: workspace')
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: name, order: 20, children: { [GUEST_SEAT]: { kind: 'list', scope: 'root' } } }, Drawer), 'dsh-worktable: drawer')
}
