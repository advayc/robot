import './table-tennis.css'
import '../../site/shell'
import '../coach'

if (new URLSearchParams(location.search).get('mode') === 'lab') {
  const template = document.querySelector<HTMLTemplateElement>('#tt-lab')!
  document.querySelector('#tt-singles')!.replaceWith(template.content)
  document.querySelector('#main')!.classList.replace('showcase', 'practice-lab')
  void import('./lab')
} else {
  void import('./singles')
    .then(({ start }) => start())
    .catch((error) => {
      const alert = document.getElementById('gym-error')!
      alert.hidden = false
      alert.textContent = error instanceof Error ? error.message : String(error)
      const status = document.getElementById('match-state')!
      status.dataset.state = 'error'
      status.textContent = 'Court unavailable'
    })
}
