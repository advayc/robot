// The embodiment details page and the primary workbench share one controller.
import '../site/shell'
import '../embodiments/embodiment.css'
import { mountPoseLab, showGo2Error } from '../embodiments/main'
mountPoseLab('go2')
  .then((session) => session.activate())
  .catch(showGo2Error)
