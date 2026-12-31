import './gym.css'
import '../../site/shell'
import { courtFailed } from '../coach'

const query = new URLSearchParams(location.search)
const mode = query.get('mode')
if (mode === 'shot' || mode === 'contact' || query.has('range')) {
  void import('./practice').catch(courtFailed)
} else {
  void import('../half-court/main').then(({ start }) => start()).catch(courtFailed)
}
