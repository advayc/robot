import { sports, type Sport } from '../src/arena/instructions'
import Court from './arena/court'
import SimulatorHeader from './simulator-header'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Metadata } from 'next'
import Runtime, { type Page } from './runtime'
import SiteHeader from './site-header'
import SiteFooter from './site-footer'

function template(page: Page) {
  // These are first-party, version-controlled DOM templates; never interpolate
  // user input here. Keeping them intact avoids rewriting the simulator's
  // hundreds of existing accessible controls or changing their event contracts.
  const html = readFileSync(join(process.cwd(), page + '.html'), 'utf8')
  const body = html.match(/<body>([\s\S]*?)<\/body>/i)?.[1]
  if (!body || /<script\b/i.test(body)) throw new Error('Invalid body in ' + page + '.html')
  return { html, body }
}

export function pageMetadata(page: Page): Metadata {
  const { html } = template(page)
  const title = html.match(/<title>([^<]+)<\/title>/i)?.[1]
  const description = html.match(/<meta\s+name="description"\s+content="([^"]+)"/i)?.[1]
  if (!title || !description) throw new Error('Missing metadata in ' + page + '.html')
  const path =
    page === 'index'
      ? '/'
      : page === 'dodgeball'
        ? '/arena/dodgeball/footwork'
        : page in sports
          ? sports[page as Sport].url
          : ['carry', 'reciprocal', 'humanoid-badminton', 'soccer'].includes(page)
            ? '/arena/' + page
            : '/' + page

  const image = 'https://robots.advay.ca/brand/share.png'
  return {
    title,
    description,
    alternates: { canonical: path },
    authors: [{ name: 'Advay Chandorkar' }],
    openGraph: {
      type: 'website',
      title,
      description,
      siteName: 'Robot',
      url: path,
      images: [
        {
          url: image,
          width: 1200,
          height: 630,
          alt: 'The Robot simulator with the Arduino biped beside the headline Robot control in plain language',
        },
      ],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  }
}

/** React server component: Next renders each route to plain portable HTML. */
export default function TemplatePage({ page }: { page: Page }) {
  const { body } = template(page)
  const content = <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: body }} />
  const court = page === 'arena' || page === 'table-tennis' || page === 'side-on-badminton'
  return (
    <>
      <Runtime page={page} />
      {page === 'index' ? <SimulatorHeader /> : !court && <SiteHeader page={page} />}
      {court ? <Court sport={page}>{content}</Court> : content}
      {(page === 'learn' || page === 'about') && <SiteFooter />}
    </>
  )
}
