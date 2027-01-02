import Script from 'next/script'

// Shared style sheets keep their own URLs across page and sport changes.
// Load the base styles before the route's more specific rules.
const styles = {
  index: ['index'],
  about: ['site'],
  learn: ['site'],
  research: ['site', 'research'],
  embodiments: ['site', 'embodiments'],
  arena: ['site', 'gym', 'coach'],
  match: ['site', 'gym', 'coach'],
  'side-on-badminton': ['site', 'gym', 'side-on-badminton', 'coach'],
  'table-tennis': ['site', 'gym', 'table-tennis', 'coach'],
  carry: ['site', 'gym', 'carry'],
  reciprocal: ['site', 'gym', 'reciprocal'],
  'humanoid-badminton': ['site', 'gym'],
  flex: ['site', 'flex'],
  'humanoid-defense': ['site', 'court'],
  'humanoid-pass': ['site', 'court'],
  'g1-locomotion': ['site', 'learned'],
  dodgeball: ['site', 'learned'],
  soccer: ['site', 'learned', 'soccer'],
}

export type Page = Exclude<keyof typeof styles, 'match'>

export default function Runtime({ page }: { page: keyof typeof styles }) {
  return (
    <>
      {styles[page].map((sheet) => (
        <link key={sheet} rel="stylesheet" href={'/runtime/' + sheet + '.css'} precedence="high" />
      ))}
      <Script
        src={'/runtime/' + page + '.js'}
        strategy="afterInteractive"
        type="module"
        crossOrigin="anonymous"
      />
    </>
  )
}
