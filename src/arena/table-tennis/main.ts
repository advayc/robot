import './table-tennis.css'
import '../../site/shell'
import { courtFailed } from '../coach'

if (new URLSearchParams(location.search).get('mode') === 'lab') {
  const template = document.querySelector<HTMLTemplateElement>('#tt-lab')!
  document.querySelector('#tt-singles')!.replaceWith(template.content)
  document.querySelector('#main')!.classList.replace('showcase', 'practice-lab')
  void import('./lab').catch(courtFailed)
} else {
  void import('./singles').then(({ start }) => start()).catch(courtFailed)
}
