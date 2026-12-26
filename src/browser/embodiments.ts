// The embodiment details page and the primary workbench share one controller.
import '../site/shell'
import '../embodiments/embodiment.css'
import { mountGo2, showGo2Error } from '../embodiments/main'
mountGo2()
  .then((session) => session.activate())
  .catch(showGo2Error)
