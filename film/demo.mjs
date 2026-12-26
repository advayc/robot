// The UI choreography for the screen recording. Run in a fresh, disposable
// browser profile on the built app. Every action goes through a visible control.
// The temporary pointer is included because tab capture omits the OS cursor.
export default async function captureLab(take) {
  const query = (selector) => {
    const item = document.querySelector(selector)
    if (!item) throw Error('Missing control ' + selector)
    return item
  }
  const clock = () => performance.now()
  const start = clock()
  const log = []
  const mark = (action) => log.push({ action, time: +((clock() - start) / 1000).toFixed(3) })
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const repaint = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const until = async (fn) => {
    const start = clock()
    while (!fn()) {
      if (query('#status').dataset.state === 'error') throw Error(query('#problem').textContent)
      if (clock() - start > 55000) throw Error('Timed out at ' + JSON.stringify(log.at(-1)))
      await repaint()
    }
  }
  const state = (name) => until(() => query('#status').dataset.state === name)
  const cursor = document.createElement('div')
  cursor.setAttribute('aria-hidden', 'true')
  cursor.style.cssText =
    'position:fixed;z-index:500;left:0;top:0;pointer-events:none;filter:drop-shadow(0 1px 2px #07111f66)'
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('width', '19')
  svg.setAttribute('height', '25')
  svg.setAttribute('viewBox', '0 0 19 25')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', 'M1.5 1.5 L1.5 20 L6.4 15.6 L10.2 23.3 L13.8 21.6 L10.1 14.1 L17.2 13.9 Z')
  path.setAttribute('fill', '#12202c')
  path.setAttribute('stroke', '#fff')
  path.setAttribute('stroke-linejoin', 'round')
  path.setAttribute('stroke-width', '1.55')
  svg.append(path)
  cursor.append(svg)
  let x = innerWidth * 0.67,
    y = innerHeight * 0.27
  const draw = () => (cursor.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)')
  draw()
  document.body.append(cursor)
  const glide = async (a, b, ms = 435) => {
    const ox = x,
      oy = y,
      t0 = clock()
    for (;;) {
      const z = Math.min(1, (clock() - t0) / ms)
      const t = z * z * z * (10 + z * (-15 + 6 * z))
      x = ox + (a - ox) * t
      y = oy + (b - oy) * t - Math.sin(t * Math.PI) * Math.min(34, Math.hypot(a - ox, b - oy) * 0.07)
      draw()
      if (z === 1) break
      await repaint()
    }
  }
  const click = async (selector, ms = 415) => {
    const el = query(selector)
    if (el.disabled) throw Error('Disabled control ' + selector)
    const bounds = el.getBoundingClientRect()
    if (bounds.bottom > innerHeight - 10 || bounds.top < 0) {
      const rail = query('#rail')
      const before = rail.scrollTop
      const distance = Math.min(
        rail.scrollHeight - rail.clientHeight - before,
        bounds.bottom - innerHeight + 118,
      )
      const from = clock()
      while (clock() - from < 460) {
        const f = (clock() - from) / 460
        rail.scrollTop = before + distance * (0.5 - 0.5 * Math.cos(f * Math.PI))
        await repaint()
      }
      rail.scrollTop = before + distance
      await wait(120)
    }
    const { x, y, width, height } = el.getBoundingClientRect()
    if (!width || !height) throw Error('Invisible control ' + selector)
    await glide(x + width * 0.54, y + height * 0.52, ms)
    svg.style.transform = 'scale(.83)'
    await wait(83)
    svg.style.transform = ''
    mark('Click ' + selector)
    if (el.matches('input, textarea')) el.focus({ preventScroll: true })
    else document.activeElement?.blur()
    el.click()
  }
  const type = async (selector, value) => {
    await click(selector, 320)
    const input = query(selector)
    input.select()
    for (const chunk of value.match(/.{1,2}/gu)) {
      input.setRangeText(chunk, input.selectionStart, input.selectionEnd, 'end')
      input.dispatchEvent(
        new InputEvent('input', { bubbles: true, data: chunk, inputType: 'insertText' }),
      )
      await wait(60)
    }
    mark('Enter ' + value)
    await wait(320)
  }
  const run = async () => {
    await click('#run')
    await glide(innerWidth * 0.7, innerHeight * 0.46)
    await state('done')
    mark(query('#activity').innerText)
    await wait(740)
  }
  const change = async (robot) => {
    await click('[data-robot="' + robot + '"]', 570)
    await state('ready')
    await wait(390)
  }
  try {
    await wait(550)
    if (take.startsWith('launch-')) {
      const robot = take.slice('launch-'.length)
      const prompts = {
        arms: 'Make a tower of blocks',
        spot: 'Bow twice',
        biped: 'Face red, then tap your foot twice',
      }
      if (document.documentElement.dataset.theme !== 'dark') throw Error('Start in dark mode')
      await change(robot)
      const speed = query('#speed')
      speed.value = robot === 'arms' ? '4' : '1'
      speed.dispatchEvent(new Event('change', { bubbles: true }))
      mark('Launch in')
      await type('#prompt', prompts[robot])
      await run()
      await wait(450)
    } else if (take === 'teach') {
      if (document.documentElement.dataset.theme !== 'light') throw Error('Start in light mode')
      await click('#theme')
      await wait(770)
      await click('#train')
      await type('#cue', 'Greet the room')
      await type('#routine', 'Walk forward 10 cm, then wave both hands')
      await click('#learn')
      await until(() => !!document.querySelector('.saved-run'))
      await wait(440)
      await click('.saved-run')
      await glide(innerWidth * 0.68, innerHeight * 0.49)
      await state('done')
      mark(query('#activity').innerText)
      await wait(800)
    } else if (take === 'walk') {
      const speed = query('#speed')
      await glide(speed.getBoundingClientRect().x + 31, speed.getBoundingClientRect().y + 18)
      speed.value = '2'
      speed.dispatchEvent(new Event('change', { bubbles: true }))
      mark('Playback at 2×')
      await wait(330)
      await change('quad')
      await click('#variant')
      await state('ready')
      await wait(410)
      await run()
      await change('spot')
      await type('#prompt', 'Trot forward 1 m, then give me your left paw.')
      await run()
    } else if (take === 'arms') {
      await change('arms')
      await click('#suggestions .example')
      await state('running')
      await glide(innerWidth * 0.65, innerHeight * 0.44)
      await until(() => parseFloat(query('#time').innerText) > 4.7)
      await click('[data-view="follow"]', 485)
      await glide(innerWidth * 0.67, innerHeight * 0.74)
      await until(() => parseFloat(query('#time').innerText) > 13.3)
      await click('[data-view="orbit"]')
      await glide(innerWidth * 0.68, innerHeight * 0.59)
      await state('done')
      mark(query('#activity').innerText)
      await wait(1250)
    } else if (take === 'proof') {
      await click('#theme')
      await click('#suggestions .example')
      await state('done')
      mark(query('#activity').innerText)
      await wait(750)
    } else throw Error('Choose teach, walk, arms or proof')
    mark('Cut')
    return log
  } finally {
    cursor.remove()
  }
}
