import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

test('every archived sports breadcrumb is balanced and contains only its archive link', () => {
  const checked: string[] = []
  for (const file of readdirSync('.').filter((path) => path.endsWith('.html'))) {
    const source = readFileSync(file, 'utf8')
    const breadcrumb = source.match(
      /<nav class="(?:arena-sports )?research-breadcrumb"[^>]*>[\s\S]*?<\/nav>/,
    )?.[0]
    if (!breadcrumb) continue
    checked.push(file)
    const stack: string[] = []
    let anchors = 0
    for (const [, closing, tag, attributes] of breadcrumb.matchAll(/<(\/?)(nav|span|a)\b([^>]*)>/g)) {
      if (closing) assert.equal(stack.pop(), tag, file + ': mismatched closing tag')
      else {
        if (tag === 'a') {
          anchors++
          assert.match(attributes, /href="\/research#sports"/, file)
        }
        stack.push(tag)
      }
    }
    assert.deepEqual(stack, [], file + ': unclosed navigation tags')
    assert.equal(anchors, 1, file + ': archive is the only route link in the breadcrumb')
  }
  assert.deepEqual(checked.sort(), [
    'arena.html',
    'carry.html',
    'dodgeball.html',
    'humanoid-badminton.html',
    'reciprocal.html',
    'side-on-badminton.html',
    'soccer.html',
    'table-tennis.html',
  ])
})
