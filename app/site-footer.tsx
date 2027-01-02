export default function SiteFooter() {
  return (
    <footer className="footer">
      <div className="wrap sitemap">
        <div>
          <a className="wordmark" href="/about" aria-label="Robot home">
            robot
          </a>
          <p>
            Built by <a href="https://www.advay.ca/">Advay Chandorkar</a>.
          </p>
        </div>
        <nav aria-label="Site">
          <h2>Site</h2>
          <a href="/">Simulator</a>
          <a href="/learn">How it works</a>
          <a href="/learn#learned-control">Learned control</a>
        </nav>
        <nav aria-label="Project">
          <h2>Project</h2>
          <a href="https://github.com/advayc/vla-sim">Source code</a>
          <a href="https://github.com/advayc/vla-sim/blob/main/docs/validation.md">Validation</a>
          <a href="https://github.com/advayc/vla-sim/blob/main/notebooks/Fine_tune.ipynb">Notebook</a>
        </nav>
        <nav aria-label="Original builds">
          <h2>Original builds</h2>
          <a href="https://github.com/advayc/humanoid-robot">Biped sketches</a>
          <a href="https://github.com/advayc/Quadruped">Quadruped sketches</a>
        </nav>
      </div>
    </footer>
  )
}
