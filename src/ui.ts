import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleHelp,
  Clapperboard,
  Download,
  Focus,
  GraduationCap,
  Grid2X2,
  Maximize,
  Minimize,
  Mic,
  MicOff,
  Moon,
  Orbit,
  Pause,
  Play,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Route,
  Scan,
  Shuffle,
  Square,
  Sun,
  Trash2,
  Upload,
  X,
  createElement,
} from 'lucide'

const icons = {
  arrowRight: ArrowRight,
  arrowUpRight: ArrowUpRight,
  check: Check,
  chevronDown: ChevronDown,
  chevronLeft: ChevronLeft,
  circleHelp: CircleHelp,
  clapperboard: Clapperboard,
  download: Download,
  focus: Focus,
  graduationCap: GraduationCap,
  grid2X2: Grid2X2,
  maximize: Maximize,
  minimize: Minimize,
  mic: Mic,
  micOff: MicOff,
  moon: Moon,
  orbit: Orbit,
  pause: Pause,
  play: Play,
  refreshCw: RefreshCw,
  repeat2: Repeat2,
  rotateCcw: RotateCcw,
  route: Route,
  scan: Scan,
  shuffle: Shuffle,
  square: Square,
  sun: Sun,
  trash2: Trash2,
  upload: Upload,
  x: X,
}
export type Icon = keyof typeof icons
export const byId = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
export const button = (id: string) => byId<HTMLButtonElement>(id)
export const field = (id: string) => byId<HTMLTextAreaElement>(id)
export const all = <E extends HTMLElement = HTMLElement>(q: string) =>
  Array.from(document.querySelectorAll<E>(q))
export function icon(name: Icon) {
  const element = createElement(icons[name])
  element.setAttribute('aria-hidden', 'true')
  return element
}
export function setIcon(id: string, name: Icon, label: string) {
  const el = button(id)
  el.replaceChildren(icon(name))
  el.title = label
  el.setAttribute('aria-label', label)
}
export function mountIcons() {
  all('i[data-icon]').forEach((el) => el.replaceWith(icon(el.dataset.icon as Icon)))
}
export function message(id: string, text: string, error = false) {
  const el = byId(id)
  el.hidden = !text
  el.textContent = text
  el.classList.toggle('error', error)
}
export function pressed(el: HTMLElement, on: boolean) {
  el.setAttribute('aria-pressed', String(on))
}
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
export function makeButton(name: string, className: string, callback: () => void) {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = name
  btn.className = className
  btn.addEventListener('click', callback)
  return btn
}
