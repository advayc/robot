import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Metadata } from 'next'
import Script from 'next/script'
export const metadata: Metadata = {
  title: 'Robot · G1 Badminton Return',
  description:
    'Actual articulated G1 physical side-on badminton return practice with a free racket and independent native/WASM proof.',
  alternates: { canonical: '/arena/badminton-return' },
}
export default function SideOnBadmintonPage() {
  const html = readFileSync(join(process.cwd(), 'side-on-badminton.html'), 'utf8')
  const body = html.match(/<body>([\s\S]*?)<\/body>/i)?.[1]
  if (!body) throw new Error('Missing side-on-badminton template')
  return (
    <>
      <link rel="stylesheet" href="/runtime/side-on-badminton.css" precedence="high" />
      <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: body }} />
      <Script src="/runtime/side-on-badminton.js" strategy="afterInteractive" type="module" />
    </>
  )
}
