// Prepare a static Pages upload without changing the checked-in 1080p60 master.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { rename, writeFile, stat, rm } from 'node:fs/promises'
import { MAX_ASSET_BYTES, checkCloudflare } from './check-cloudflare.mjs'

const tour = 'dist/media/robot-tour.mp4'
const compressed = 'dist/media/robot-tour.pages.mp4'
const headers = `/*
  X-Content-Type-Options: nosniff
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
/runtime/assets/*
  Cache-Control: public, max-age=31536000, immutable
/runtime/chunks/*
  Cache-Control: public, max-age=31536000, immutable
`

function run(name, args, capture = false) {
  const result = spawnSync(name, args, {
    encoding: capture ? 'utf8' : undefined,
    stdio: capture ? 'pipe' : 'inherit',
  })
  if (result.error)
    throw new Error(
      'Could not run ' + name + '. Install FFmpeg and FFprobe or set FFMPEG_PATH and FFPROBE_PATH.',
      { cause: result.error },
    )
  if (result.status !== 0)
    throw new Error(name + ' exited with ' + result.status + (capture ? ': ' + result.stderr : ''))
  return result.stdout
}
function inspect(file) {
  const { streams } = JSON.parse(
    run(
      process.env.FFPROBE_PATH || 'ffprobe',
      ['-v', 'error', '-show_streams', '-of', 'json', file],
      true,
    ),
  )
  assert.equal(streams.length, 1, 'Expected the silent tour master with one video stream')
  const stream = streams[0]
  assert.equal(stream.codec_type, 'video')
  assert.equal(stream.codec_name, 'h264')
  assert.equal(stream.width, 1920)
  assert.equal(stream.height, 1080)
  assert.equal(stream.avg_frame_rate, '60/1')
  return {
    width: stream.width,
    height: stream.height,
    frameRate: stream.avg_frame_rate,
    frames: stream.nb_frames,
    duration: stream.duration,
  }
}

const sourceSize = (await stat(tour)).size
if (sourceSize > MAX_ASSET_BYTES) {
  const source = inspect(tour)
  try {
    run(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      tour,
      '-map',
      '0:v:0',
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-threads',
      '2',
      '-crf',
      '20',
      '-maxrate',
      '4200k',
      '-bufsize',
      '4200k',
      '-g',
      '120',
      '-pix_fmt',
      'yuv420p',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-colorspace',
      'bt709',
      '-movflags',
      '+faststart',
      compressed,
    ])
    assert.deepEqual(inspect(compressed), source, 'Tour frame count, duration, dimensions or fps changed')
    const compressedSize = (await stat(compressed)).size
    assert.ok(compressedSize <= MAX_ASSET_BYTES, 'Tour still exceeds Pages asset limit')
    await rename(compressed, tour)
    console.log('Tour:', sourceSize, '->', compressedSize, 'bytes; 1080p60, exact duration and frames')
  } finally {
    await rm(compressed, { force: true })
  }
}
await writeFile('dist/_headers', headers)
await checkCloudflare()
