const key = 'robot.theme'
const root = document.documentElement
const system = matchMedia('(prefers-color-scheme: dark)')
const toggle = document.querySelector<HTMLButtonElement>('.theme')
const sun =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
const moon =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>'

export function setupTheme(onChange?: (dark: boolean) => void) {
  let explicit = false
  try {
    explicit = ['dark', 'light'].includes(localStorage.getItem(key) ?? '')
  } catch {
    // Keep the theme usable here even if storage is blocked.
  }
  function apply(dark: boolean) {
    root.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content = dark
      ? '#12171d'
      : '#fdfdfc'
    onChange?.(dark)
    if (toggle) {
      toggle.innerHTML = dark ? sun : moon
      const label = dark ? 'Switch to light mode' : 'Switch to dark mode'
      toggle.setAttribute('aria-label', label)
      toggle.title = label
    }
  }
  apply(root.dataset.theme === 'dark')
  system.addEventListener('change', (e) => {
    if (!explicit) apply(e.matches)
  })
  addEventListener('storage', (e) => {
    if (e.key !== key && e.key !== null) return
    explicit = e.newValue === 'dark' || e.newValue === 'light'
    apply(explicit ? e.newValue === 'dark' : system.matches)
  })
  toggle?.addEventListener('click', () => {
    explicit = true
    const dark = root.dataset.theme !== 'dark'
    apply(dark)
    try {
      localStorage.setItem(key, dark ? 'dark' : 'light')
    } catch {
      // Storage can be blocked. The choice still applies to this page.
    }
  })
}
