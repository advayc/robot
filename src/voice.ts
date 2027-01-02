import { button, message, pressed, setIcon } from './ui'

interface Recognizer {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: (event: { results: SpeechRecognitionResultList }) => void
  onerror: (event: { error: string }) => void
  onend: () => void
  start(): void
  abort(): void
}
type Recognition = new () => Recognizer

// A session belongs to one robot and one draft. Discard late callbacks when
// the user starts typing, switches bodies or leaves the command panel.
export function voiceInput(submit: (instruction: string) => void) {
  const speech = window as Window & {
    SpeechRecognition?: Recognition
    webkitSpeechRecognition?: Recognition
  }
  const mic = button('speak')
  const API = speech.SpeechRecognition ?? speech.webkitSpeechRecognition
  let current: Recognizer | undefined
  let timeout: number | undefined

  function cancel(hint = '') {
    const old = current
    current = undefined
    clearTimeout(timeout)
    if (old) {
      old.abort()
      pressed(mic, false)
      setIcon('speak', 'mic', 'Speak a command')
    }
    message('speech-status', hint)
  }
  if (API && window.isSecureContext) {
    mic.hidden = false
    mic.onclick = () => {
      if (current) return cancel()
      try {
        const session = new API()
        current = session
        session.lang = 'en-US'
        session.continuous = false
        session.interimResults = true
        session.onresult = ({ results }) => {
          if (session !== current) return
          const words = Array.from(results, (result) => result[0].transcript.trim())
            .join(' ')
            .trim()
          if (!words) return
          if (!Array.from(results).every((r) => r.isFinal)) return message('speech-status', words)
          if (words.length > 600) return cancel('Try a shorter command.')
          cancel()
          submit(words)
        }
        session.onerror = ({ error }) => {
          if (session !== current) return
          if (error === 'not-allowed' || error === 'service-not-allowed')
            cancel('Allow microphone access in your browser or type a command.')
          else if (error === 'no-speech') cancel('No speech detected. Try again or type a command.')
          else cancel('Voice input is unavailable. You can still type a command.')
        }
        session.onend = () => {
          if (session === current) cancel('No command heard. Try again or type a command.')
        }
        pressed(mic, true)
        setIcon('speak', 'micOff', 'Cancel listening')
        message('speech-status', 'Listening… Your browser may process speech online.')
        timeout = window.setTimeout(
          () => cancel('Listening stopped. Try again or type a command.'),
          30000,
        )
        session.start()
      } catch {
        cancel('Voice input is unavailable. You can still type a command.')
      }
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancel()
    })
    window.addEventListener('pagehide', () => cancel())
  }
  return {
    cancel,
    get listening() {
      return !!current
    },
  }
}
