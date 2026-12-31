import { all, button, byId, errorText, field, makeButton, message, mountIcons } from '../ui'
import { voiceInput } from '../voice'
import { instruction, sports, type Play, type Sport } from './instructions'

const picker = byId<HTMLSelectElement>('sport')
// Each route owns its own renderer and workers. A navigation tears them down
// and keeps direct links, the back button and the offline export working.
picker.onchange = () => location.assign(picker.value)
addEventListener('pageshow', () => {
  picker.value = sports[byId('main').dataset.sport as Sport].url
})
mountIcons()

export function courtFailed(error: unknown) {
  const status = document.querySelector<HTMLElement>('#match-state:not([hidden]), #bd-status, #tt-status')
  if (status) {
    status.dataset.state = 'error'
    status.textContent = 'Court unavailable'
  }
  const notice = document.querySelector<HTMLElement>('[data-load-error]')!
  notice.hidden = false
  notice.replaceChildren(
    error instanceof TypeError ? 'The court could not load. Check your connection.' : errorText(error),
    makeButton('Reload sport', 'button', () => location.reload()),
  )
  for (const control of all<HTMLButtonElement>('.coach section button')) control.disabled = true
}

type Controls = {
  running: () => boolean
  reviewing: () => boolean
  newSession?: () => void
  call: (play: Play) => string
}

/** Use the same controls for transcripts, examples, keyboard and the court toolbar. */
export function mountCoach(sport: Sport, { running, reviewing, call, newSession }: Controls) {
  const badminton = sport === 'side-on-badminton'
  const prompt = field('prompt')
  const play = button(badminton ? 'bd-start' : 'play')
  const pause = badminton ? button('bd-pause') : play
  const reset = button(badminton ? 'bd-reset' : 'new-game')
  const replay = badminton ? button('bd-replay') : (button('match-replay') ?? button('replay'))
  const slow = byId<HTMLInputElement>(badminton ? 'bd-slow' : 'slow')
  const run = button('run')
  const voice = voiceInput(submit)
  button('speak').disabled = false

  function pausePlayback() {
    const replaying = reviewing()
    pause.click()
    return replaying && !reviewing() ? 'Replay ended.' : 'Paused.'
  }

  function execute(text: string) {
    const command = instruction(sport, text)
    if (!command) throw Error('Try “' + sports[sport].examples[0] + '” or choose a command below.')
    if (reset.disabled) throw Error('The court is unavailable. Reload to try again.')
    if ('action' in command) {
      switch (command.action) {
        case 'new session':
          newSession?.()
          return 'New session.'
        case 'reset':
          reset.click()
          return 'Reset.'
        case 'pause':
          if (!running() || pause.disabled) throw Error('Nothing is playing.')
          return pausePlayback()
        case 'resume':
        case 'play':
          if (running()) return 'Already playing.'
          if (badminton && !pause.disabled) pause.click()
          else if (!play.disabled) play.click()
          else throw Error('Start a new game first.')
          return 'Playing.'
        case 'replay':
          if (reviewing()) throw Error('Already replaying.')
          if (replay.disabled) throw Error('Finish a play before replaying it.')
          replay.click()
          return 'Replaying at half speed.'
        case 'slow':
        case 'normal':
          if (slow.disabled) throw Error('Change speed between plays.')
          if (slow.checked !== (command.action === 'slow')) slow.click()
          return slow.checked ? 'Half speed.' : 'Normal speed.'
      }
    }
    if (reviewing()) throw Error('Exit the replay before calling a play.')
    const feedback = call(command)
    if (!running()) play.click()
    return feedback
  }
  function edit() {
    voice.cancel()
    run.disabled = !prompt.value.trim()
    message('problem', '')
    message('answer', '')
  }
  function submit(text: string) {
    prompt.value = text
    edit()
    try {
      message('answer', execute(text))
    } catch (error) {
      message('problem', errorText(error), true)
    }
  }
  byId('command-form').onsubmit = (event) => {
    event.preventDefault()
    submit(prompt.value)
  }
  prompt.oninput = edit
  prompt.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      if (!run.disabled && !event.repeat) submit(prompt.value)
    }
  }
  button('clear').onclick = () => {
    prompt.value = ''
    edit()
    prompt.focus()
  }
  reset.addEventListener('click', edit)
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    if (voice.listening) voice.cancel()
    else if (running() && !pause.disabled) {
      message('problem', '')
      message('answer', pausePlayback())
    }
  })
  for (const example of all<HTMLButtonElement>('.coach-examples button')) {
    example.disabled = false
    example.onclick = () => submit(example.textContent!)
  }
  edit()
}
