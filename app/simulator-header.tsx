const robots = { biped: 'Biped', quad: 'Quadruped', spot: 'Spot', arms: 'Twin arms' }

export default function SimulatorHeader({ unitree = false }) {
  return (
    <>
      <a className="workspace-skip" href={unitree ? '#sport' : '#commands'}>
        {unitree ? 'Skip to sport' : 'Skip to command'}
      </a>
      <header id="bar">
        <a
          className="brand"
          id="nav-simulator"
          href="/"
          aria-current={unitree ? undefined : 'page'}
          aria-label="Robot simulator home"
        >
          robot
        </a>
        <nav className="body-switcher" aria-label="Choose a robot">
          {Object.entries(robots).map(([robot, label]) =>
            unitree ? (
              <a key={robot} href={'/?robot=' + robot}>
                {label}
              </a>
            ) : (
              <button key={robot} type="button" data-robot={robot} aria-pressed={robot === 'biped'}>
                {label}
              </button>
            ),
          )}
          <a
            href="/arena"
            aria-current={unitree ? 'location' : undefined}
            aria-label="Unitree G1 sports"
            title="Unitree G1 sports"
          >
            Unitree<span> G1</span>
          </a>
        </nav>
        <nav className="site-nav" aria-label="Main pages">
          <a href="/learn">Learn</a>
          <a href="/research" id="nav-research">
            Experiments
          </a>
          <a href="/about">About</a>
        </nav>
        <div className="header-tools">
          <button type="button" className="icon theme" id="theme" aria-label="Switch to dark mode" />
          {!unitree && (
            <button
              type="button"
              className="icon"
              data-panel="guide"
              aria-label="Open the guide"
              title="Guide"
            >
              <i data-icon="circleHelp" />
            </button>
          )}
        </div>
      </header>
    </>
  )
}
