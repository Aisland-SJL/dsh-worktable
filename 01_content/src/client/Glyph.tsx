import type { ReactNode } from 'react'
import { GLYPHS } from './glyphs'

/** A project's icon is stored as `name` or `name:colour`. Without a colour it takes the colour of the text around it. */
export const COLORS: Record<string, string> = { gray: '#8e8e93', red: '#e5605e', orange: '#f0733a', yellow: '#cf9410', green: '#3fae49', teal: '#12b095', blue: '#4f97ea', purple: '#9b87f0', pink: '#ec6299' }
export const ICON_DEFAULT = 'box'
/** The emoji 0.6 offered. Shown as their single-colour counterpart; the stored value is only changed by the person. */
const EMOJI: Record<string, string> = {
  '🧱': 'box', '🏠': 'house', '🎓': 'graduation-cap', '🚗': 'car', '✈️': 'plane', '🌍': 'globe', '🏥': 'heart-pulse', '📚': 'library', '✏️': 'pencil', '⚙️': 'settings', '🎨': 'palette', '🎮': 'gamepad-2',
  '🌏': 'globe', '📐': 'ruler', '🧪': 'flask-conical', '🤖': 'bot', '📦': 'package', '💬': 'message-circle', '📈': 'chart-line', '🎬': 'clapperboard', '🛒': 'shopping-cart', '🍳': 'cooking-pot', '💡': 'lightbulb', '🔗': 'link', '📋': 'clipboard',
}
export const iconText = (name: string, color?: string): string => color ? name + ':' + color : name
export function iconOf(value: string): { name?: string; color?: string } {
  const [name = '', color] = (EMOJI[value] ?? value).split(':')
  return Object.hasOwn(GLYPHS, name) ? { name, ...(color && Object.hasOwn(COLORS, color) ? { color } : {}) } : {}
}
/** An icon this version does not know, such as an emoji typed in 0.6, is shown as it is. */
export function Glyph({ icon, size = 16 }: { icon: string; size?: number }): ReactNode {
  const { name, color } = iconOf(icon)
  if (!name) return <span className="wt-emoji" style={{ fontSize: size - 2 }}>{/^[a-z0-9-]+(:[a-z]+)?$/.test(icon) ? '' : icon}</span>
  return <svg className="wt-glyph" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ? COLORS[color] : 'currentColor'} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: GLYPHS[name]![1] }} />
}
