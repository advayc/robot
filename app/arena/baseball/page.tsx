import MatchPage, { matchMetadata } from '../match-page'
export const metadata = matchMetadata('baseball')
export default function Page() {
  return <MatchPage sport="baseball" />
}
