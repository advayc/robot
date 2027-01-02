'use client'

import { useEffect, useState, type ReactNode } from 'react'

// Navigation must work even if the current game's module never arrives.
// A full navigation releases its workers and keeps the portable export usable.
export default function SportPicker({ url, children }: { url: string; children: ReactNode }) {
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return (
    <select
      id="sport"
      aria-label="Choose sport"
      disabled={!ready}
      value={url}
      onChange={(event) => location.assign(event.currentTarget.value)}
    >
      {children}
    </select>
  )
}
