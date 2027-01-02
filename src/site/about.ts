import './shell'

const tour = document.querySelector('video')!
const source = tour.querySelector('source')!

// WebKit can reject a chunked 200 response to its initial two-byte range
// request. Keep native playback unless it fails or the viewer requests seeking.
async function recoverTour() {
  source.removeEventListener('error', recoverTour)
  const download = document.createElement('a')
  download.className = 'text-link'
  download.href = source.src
  download.download = 'robot-tour.mp4'
  download.textContent = 'Download the tour (MP4)'
  tour.after(download)
  try {
    const response = await fetch(source.src)
    if (!response.ok || !response.headers.get('content-type')?.startsWith('video/mp4')) return
    const file = await response.blob()
    const resume = !tour.paused
    const position = tour.ended ? 0 : tour.currentTime
    tour.addEventListener('loadeddata', () => download.remove(), { once: true })
    tour.src = URL.createObjectURL(file)
    if (position) tour.currentTime = position
    if (resume) {
      tour.muted = true
      await tour.play()
    }
  } catch {
    // The download link remains available if the connection or decoder fails.
  }
}

if (tour.networkState === tour.NETWORK_NO_SOURCE) void recoverTour()
else source.addEventListener('error', recoverTour)

// Some static servers can stream the film but never accept a seek. Avoid
// automatically downloading it a second time on a metered connection.
function offerSeeking() {
  if (tour.src || (tour.seekable.length && tour.seekable.end(0) > 0)) return
  const button = document.createElement('button')
  button.className = 'button'
  button.textContent = 'Load full video to enable seeking'
  button.onclick = () => {
    button.remove()
    void recoverTour()
  }
  tour.after(button)
}

if (tour.readyState >= tour.HAVE_FUTURE_DATA) offerSeeking()
else tour.addEventListener('playing', offerSeeking, { once: true })
