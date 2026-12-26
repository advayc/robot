import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Metadata } from 'next'
import Script from 'next/script'
export const metadata: Metadata = {
  title: 'Robot · G1 Table Tennis',
  description:
    'Actual articulated G1 physical table-tennis return practice with a free paddle and independent native/WASM proof.',
  alternates: { canonical: '/arena/table-tennis' },
}
export default function TableTennisPage() {
  const html = readFileSync(join(process.cwd(), 'table-tennis.html'), 'utf8')
  const body = html.match(/<body>([\s\S]*?)<\/body>/i)?.[1]
  if (!body) throw new Error('Missing table-tennis template')
  return (
    <>
      <link rel="stylesheet" href="/runtime/table-tennis.css" precedence="high" />
      <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: body }} />
      <Script src="/runtime/table-tennis.js" strategy="afterInteractive" type="module" />
    </>
  )
}
