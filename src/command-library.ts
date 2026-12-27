import { commandGroups, suggestions } from './catalog'
import { names } from './model/types'
import type { Director } from './sim/director'
import type { Robot } from './sim/physics'
import { byId, icon, makeButton } from './ui'

const search = byId<HTMLInputElement>('command-search')
const results = byId('command-results')

/** Commands are scoped to the loaded scene. Keep recent instructions in memory
 * only. The library and the three quick actions share the normal run path. */
export class CommandLibrary {
  private robot: Robot = 'biped'
  private servos: 4 | 6 = 4
  private recent: string[] = []
  private run: (command: string) => void

  constructor(run: (command: string) => void) {
    this.run = run
    search.oninput = () => this.render()
    search.onkeydown = (event) => {
      if (event.key !== 'Enter' || event.isComposing) return
      event.preventDefault()
      results.querySelector<HTMLButtonElement>('.example')?.focus()
    }
  }

  reset(robot: Robot, servos: 4 | 6) {
    this.robot = robot
    this.servos = servos
    this.recent = []
    search.value = ''
    results.replaceChildren()
    this.suggest()
    if (!byId('library').hidden) this.render()
  }

  open() {
    this.render()
    if (matchMedia('(pointer: fine)').matches) search.focus({ preventScroll: true })
  }

  completed(command: string, director: Director, answered: boolean) {
    this.recent = [command, ...this.recent.filter((item) => item !== command)].slice(0, 5)
    const { subject, other } = director.focus
    if (director.arms.held) {
      this.suggest(['Which pads are empty?', 'Place it on an empty pad', 'What are you holding?'])
    } else if (answered && subject && this.robot !== 'arms') {
      this.suggest([
        'Go there',
        'Watch it for 10 seconds',
        other ? 'Face the other one' : 'How far is it?',
      ])
    } else if (director.leg.resting) {
      this.suggest(['Stand up', 'Stretch', 'Walk to the nearest marker'])
    } else if (
      this.robot !== 'arms' &&
      /^(?:tap|wave|offer|give|punch)\b[^,.]*\b(?:left|right)\b/i.test(command) &&
      !/\b(?:and|then)\b|[,;\n]/i.test(command)
    ) {
      this.suggest(['Do that on the other side', 'Do that again', 'Go home'])
    } else this.suggest()
  }

  private item(command: string) {
    const item = makeButton(command, 'example', () => this.run(command))
    item.append(icon('arrowRight'))
    return item
  }

  private suggest(next?: string[]) {
    const picks = next ?? [...suggestions[this.robot]]
    if (!next && this.robot === 'quad' && this.servos === 6) picks[0] = 'Take a bow, then wag your tail'
    byId('suggestion-title').textContent = next ? 'Try next' : 'Try a command'
    byId('suggestions').replaceChildren(...picks.map((command) => this.item(command)))
  }

  private render() {
    byId('library-title').textContent = names[this.robot] + ' commands'
    const words = search.value.toLowerCase().match(/[a-z0-9]+/g) ?? []
    const groups = commandGroups(this.robot, this.servos)
    const all =
      this.recent.length && !words.length
        ? [{ title: 'Recent', commands: this.recent }, ...groups]
        : groups
    const fragment = document.createDocumentFragment()
    let count = 0
    for (const { title, commands } of all) {
      const matches = commands.filter((command) => {
        const text = (title + ' ' + command).toLowerCase()
        return words.every((word) => text.includes(word))
      })
      if (!matches.length) continue
      const heading = document.createElement('h3')
      heading.textContent = title
      const list = document.createElement('div')
      list.className = 'command-list'
      list.append(...matches.map((command) => this.item(command)))
      fragment.append(heading, list)
      count += matches.length
    }
    results.replaceChildren(fragment)
    byId('command-count').textContent = !count
      ? 'No matches. Try a color or action, like “blue” or “wave”.'
      : words.length
        ? count + (count === 1 ? ' match' : ' matches') + ' · Select a command to run it.'
        : 'Select a command to run it in the current scene.'
  }
}
