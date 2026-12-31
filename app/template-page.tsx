import { sports, type Sport } from '../src/arena/instructions'
import Court from './arena/court'
import SimulatorHeader from './simulator-header'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Metadata } from 'next'
import Script from 'next/script'

type Page =
  | 'index'
  | 'about'
  | 'learn'
  | 'research'
  | 'embodiments'
  | 'arena'
  | 'flex'
  | 'humanoid-defense'
  | 'humanoid-pass'
  | 'carry'
  | 'reciprocal'
  | 'humanoid-badminton'
  | 'g1-locomotion'
  | 'dodgeball'
  | 'side-on-badminton'
  | 'table-tennis'
  | 'soccer'

function template(page: Page) {
  // These are first-party, version-controlled DOM templates; never interpolate
  // user input here. Keeping them intact avoids rewriting the simulator's
  // hundreds of existing accessible controls or changing their event contracts.
  const html = readFileSync(join(process.cwd(), page + '.html'), 'utf8')
  const body = html.match(/<body>([\s\S]*?)<\/body>/i)?.[1]
  if (!body) throw new Error('Missing body in ' + page + '.html')
  return { html, body }
}

function attribute(tag: string, name: string) {
  return tag.match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(["\'])(.*?)\\1', 'i'))?.[2]
}

export function pageMetadata(page: Page): Metadata {
  const { html } = template(page)
  const tags = html.match(/<meta\b[^>]*>/gi) ?? []
  const meta = (name: string) => {
    const tag = tags.find((tag) => [attribute(tag, 'name'), attribute(tag, 'property')].includes(name))
    return tag ? attribute(tag, 'content') : undefined
  }
  const title = html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? 'Robot'
  const description = meta('description')
  const path =
    page === 'index'
      ? '/'
      : page === 'dodgeball'
        ? '/arena/dodgeball/footwork'
        : page in sports
          ? sports[page as Sport][1]
          : ['carry', 'reciprocal', 'humanoid-badminton', 'soccer'].includes(page)
            ? '/arena/' + page
            : '/' + page

  const image = meta('og:image') ?? 'https://robots.advay.ca/brand/share.png'
  return {
    title,
    description,
    alternates: { canonical: path },
    authors: meta('author') ? [{ name: meta('author')! }] : undefined,
    openGraph: {
      type: 'website',
      title: meta('og:title') ?? title,
      description: meta('og:description') ?? description,
      siteName: 'Robot',
      url: path,
      images: [
        {
          url: image,
          width: 1200,
          height: 630,
          alt: meta('og:image:alt'),
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: meta('twitter:title') ?? title,
      description: meta('twitter:description') ?? description,
      images: [meta('twitter:image') ?? image],
    },
  }
}

/** React server component: Next renders each route to plain portable HTML. */
export default function TemplatePage({ page }: { page: Page }) {
  const { body } = template(page)
  const content = <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: body }} />
  const court = page === 'arena' || page === 'table-tennis' || page === 'side-on-badminton'
  return (
    <>
      <link rel="stylesheet" href={'/runtime/' + page + '.css'} precedence="high" />
      {page === 'index' && <SimulatorHeader />}
      {court ? <Court sport={page}>{content}</Court> : content}
      <Script src={'/runtime/' + page + '.js'} strategy="afterInteractive" type="module" />
    </>
  )
}
