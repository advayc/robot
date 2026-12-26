// Visible, reproducible interaction choreography. This script only operates ordinary
// controls; the app's worker, model, scene, and physics run without injected values.
export default async function captureActions(steps) {
  const el = (selector) => {
    const node = document.querySelector(selector)
    if (!node) throw Error('Missing demo control: ' + selector)
    return node
  }
  const clock = () => performance.now()
  const start = clock()
  const log = []
  const mark = (step) => log.push({ ...step, atSeconds: +((clock() - start) / 1000).toFixed(4) })
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const state = () => el('#status').dataset.state
  const awaitUntil = async (test, label, allowError = false) => {
    const began = clock()
    while (!test()) {
      if (!allowError && state() === 'error') throw Error(el('#problem').textContent)
      if (clock() - began > 40000) throw Error('Timed out: ' + label)
      await nextFrame()
    }
  }
  const cursor = document.createElement('div')
  cursor.setAttribute('aria-hidden', 'true')
  cursor.style.cssText =
    'position:fixed;z-index:10000;pointer-events:none;left:0;top:0;filter:drop-shadow(0 1px 3px #1118)'
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('width', '23')
  svg.setAttribute('height', '29')
  svg.setAttribute('viewBox', '0 0 19 25')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', 'M1.5 1.5 L1.5 20 L6.4 15.6 L10.2 23.3 L13.8 21.6 L10.1 14.1 L17.2 13.9 Z')
  path.setAttribute('fill', '#10171d')
  path.setAttribute('stroke', '#fff')
  path.setAttribute('stroke-width', '1.6')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  cursor.append(svg)
  let px = innerWidth * 0.7,
    py = innerHeight * 0.65
  const draw = () => {
    cursor.style.transform = `translate3d(${px}px,${py}px,0)`
  }
  draw()
  document.body.append(cursor)
  const glide = async (x, y, ms = 330) => {
    const ox = px,
      oy = py,
      t0 = clock()
    for (;;) {
      const u = Math.min(1, (clock() - t0) / ms)
      const e = u * u * u * (10 + u * (-15 + 6 * u))
      px = ox + (x - ox) * e
      py = oy + (y - oy) * e - Math.sin(e * Math.PI) * Math.min(28, Math.hypot(x - ox, y - oy) * 0.06)
      draw()
      if (u === 1) break
      await nextFrame()
    }
  }
  const click = async (selector) => {
    const node = el(selector)
    if (node.disabled) throw Error('Disabled control: ' + selector)
    let rect = node.getBoundingClientRect()
    if (rect.top < 0 || rect.bottom > innerHeight) {
      const rail = document.querySelector('#rail')
      if (rail && rail.contains(node)) {
        const prior = rail.scrollTop,
          rb = rail.getBoundingClientRect()
        const next = Math.max(
          0,
          Math.min(
            rail.scrollHeight - rail.clientHeight,
            prior + rect.y + rect.height / 2 - rb.y - rb.height / 2,
          ),
        )
        const t0 = clock()
        for (;;) {
          const t = Math.min(1, (clock() - t0) / 480)
          rail.scrollTop = prior + ((next - prior) * (1 - Math.cos(t * Math.PI))) / 2
          if (t === 1) break
          await nextFrame()
        }
      } else node.scrollIntoView({ block: 'center', behavior: 'instant' })
      await nextFrame()
      rect = node.getBoundingClientRect()
    }
    if (!rect.width || !rect.height) throw Error('Hidden control: ' + selector)
    await glide(rect.x + rect.width * 0.55, rect.y + rect.height * 0.5)
    svg.style.transform = 'scale(.8)'
    await sleep(64)
    svg.style.transform = ''
    if (node.matches('textarea,input')) node.focus({ preventScroll: true })
    else document.activeElement?.blur()
    node.click()
  }
  try {
    await sleep(350)
    for (const step of steps) {
      if (step.op === 'click') await click(step.selector)
      else if (step.op === 'type') {
        await click(step.selector)
        const input = el(step.selector)
        input.select()
        for (const chunk of step.text.match(/.{1,3}/gu) ?? []) {
          input.setRangeText(chunk, input.selectionStart, input.selectionEnd, 'end')
          input.dispatchEvent(
            new InputEvent('input', { bubbles: true, data: chunk, inputType: 'insertText' }),
          )
          await sleep(44)
        }
      } else if (step.op === 'select') {
        const input = el(step.selector)
        if (input.disabled) throw Error('Disabled selection: ' + step.selector)
        const box = input.getBoundingClientRect()
        await glide(box.x + box.width * 0.5, box.y + box.height * 0.5)
        input.value = step.value
        if (input.value !== step.value) throw Error('Unavailable option: ' + step.value)
        input.dispatchEvent(new Event('change', { bubbles: true }))
      } else if (step.op === 'wait') await sleep(step.ms)
      else if (step.op === 'waitState')
        await awaitUntil(() => state() === step.state, step.state, step.state === 'error')
      else if (step.op === 'waitSeconds')
        await awaitUntil(
          () => parseFloat(el('#time').textContent) >= step.min,
          `simulation time ${step.min}`,
        )
      else if (step.op === 'waitText')
        await awaitUntil(() => el(step.selector).textContent.includes(step.text), step.text, true)
      else if (step.op === 'assertText') {
        if (!el(step.selector).textContent.includes(step.text))
          throw Error(`Expected ${step.selector}: ${step.text}`)
      } else throw Error('Unknown recording action: ' + step.op)
      mark(step)
    }
    await sleep(650)
    return log
  } finally {
    cursor.remove()
  }
}
