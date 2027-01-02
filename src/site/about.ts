import './shell'

const tour = document.querySelector('video')!
const source = tour.querySelector('source')!

// WebKit can reject a chunked 200 response to its initial two-byte range
// request. Only download the full file if the native player rejects the stream.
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
    tour.addEventListener('loadeddata', () => download.remove(), { once: true })
    tour.src = URL.createObjectURL(file)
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
