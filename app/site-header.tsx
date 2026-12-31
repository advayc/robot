import type { Page } from './runtime'

export default function SiteHeader({ page }: { page: Page | 'training' }) {
  const experiment = !['learn', 'about', 'research'].includes(page)
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="wrap header">
        <a className="wordmark" href="/" aria-label="Robot simulator home">
          robot
        </a>
        <nav aria-label="Main pages">
          <a href="/">Simulator</a>
          <a href="/learn" aria-current={page === 'learn' ? 'page' : undefined}>
            Learn
          </a>
          <a
            href="/research"
            aria-current={page === 'research' ? 'page' : experiment ? 'location' : undefined}
          >
            Experiments
          </a>
        </nav>
        <button className="theme" type="button" aria-label="Switch to dark mode" />
      </header>
    </>
  )
}
