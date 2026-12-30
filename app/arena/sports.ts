// One set of links for the static export, including the offline edition.
export const sports = {
  arena: ['Basketball', '/arena', 'M4 7l16 10M7 20 17 4M3 14c5.5 0 9-6 7-11M14 21c-2-5 1.5-11 7-11'],
  'side-on-badminton': [
    'Badminton',
    '/arena/badminton-return',
    'M5 13 9 3l4 1 2 3 3 1 1 3 2 3-10 5zM5 13a4.25 4.25 0 0 0 6 6M7 15l8-8M9 17l10-6M6 11l7 7',
  ],
  'table-tennis': [
    'Table tennis',
    '/arena/table-tennis',
    'M6 8c-4 4-4 9 0 10l3-3 5 5 3-3-5-5 3-3c2-6-5-7-9-1Z M4 11l8 2 M20 8a2.2 2.2 0 1 1 0-4.4A2.2 2.2 0 0 1 20 8Z',
  ],
  volleyball: [
    'Volleyball',
    '/arena/volleyball',
    'M12 12Q10 6 14 3M12 12Q7 17 3 14M12 12Q18 12 20 17M8 4Q6 10 9 14M7 20Q13 18 15 13M21 11Q17 7 12 7',
  ],
  dodgeball: [
    'Dodgeball',
    '/arena/dodgeball',
    'M7 16a7.5 7.5 0 1 0 0-8M2 8h8M5 12h8M1 16h9M17 6q-5 6 0 12',
  ],
  penalties: [
    'Penalties',
    '/arena/penalties',
    'M12 8l4.2 3-1.6 5H9.4l-1.6-5Z M12 8V3M16 11l5-1M15 16l3 3M9 16l-3 3M8 11l-5-1',
  ],
  baseball: [
    'Baseball',
    '/arena/baseball',
    'M6 5q7 7 0 14M18 5q-7 7 0 14M7.5 10l3-1M7.5 14l3 1M16.5 10l-3-1M16.5 14l-3 1',
  ],
} as const

export type Sport = keyof typeof sports

export function sportLinks(current: Sport) {
  return Object.entries(sports)
    .map(([key, [label, url, path]]) => {
      const round = ['arena', 'volleyball', 'penalties', 'baseball'].includes(key)
      return `<a href="${url}"${current === key ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${round ? '<circle cx="12" cy="12" r="9.5" />' : ''}<path d="${path}"/></svg>${label}</a>`
    })
    .join('')
}
