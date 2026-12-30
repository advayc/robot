import MatchPage, { matchMetadata } from '../match-page'
export const metadata = matchMetadata('penalties')
export default function Page() {
  return <MatchPage sport="penalties" />
}
