import './shell'
import './research.css'

function revealArchive() {
  if (location.hash === '#sports') {
    const archive = document.querySelector<HTMLDetailsElement>('#sports')
    if (archive) archive.open = true
  }
}
revealArchive()
addEventListener('hashchange', revealArchive)
