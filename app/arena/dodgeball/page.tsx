import MatchPage, { matchMetadata } from '../match-page'
export const metadata = matchMetadata('dodgeball')
export default function Page() {
  return <MatchPage sport="dodgeball" />
}
