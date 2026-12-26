import TemplatePage, { pageMetadata } from '../template-page'

export const metadata = pageMetadata('about')

export default function AboutPage() {
  return <TemplatePage page="about" />
}
