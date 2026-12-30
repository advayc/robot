import MatchPage, { matchMetadata } from '../match-page'
export const metadata = matchMetadata('volleyball')
export default function Page() {
  return <MatchPage sport="volleyball" />
}
