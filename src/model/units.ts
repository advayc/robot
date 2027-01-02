export type Measurement = { raw: string; measure: number; unit: string }

export function measurements(text: string) {
  const matches = text.matchAll(
    /(\d*\.?\d+)\s*(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?|m|met(?:er|re)s?|feet|ft|foot|inches|inch|steps?|deg(?:ree)?s?|seconds?|secs?|s)\b|(\d+(?:\.\d+)?)\s*(°)/g,
  )
  if (/\d\s*(?:yards?|kilo(?:metres?|meters?)|km|miles?|mi|minutes?|mins?|hours?)\b/.test(text))
    throw new Error('Use millimeters, centimeters, meters, inches, feet, steps, seconds or degrees.')
  return Array.from(matches, ([raw, value, name, degrees, symbol]): Measurement => {
    const measure = Number(value ?? degrees),
      unit = name ?? symbol
    if (!(measure > 0) || !Number.isFinite(measure)) throw new Error('Use a positive amount.')
    if (unit.startsWith('step') && !Number.isInteger(measure))
      throw new Error('Use a whole number of steps.')
    return { raw, measure, unit }
  })
}

// A literal # in user text must never stand in for a parsed quantity.
export const measuredForm = (text: string, amount?: string) =>
  amount && !text.includes('#') ? text.replace(amount, '#') : text.replaceAll('#', '?')

export function meters(n: number, unit: string) {
  if (unit === 'mm' || unit.startsWith('milli')) return n / 1000
  if (unit.startsWith('c')) return n / 100
  if (unit.startsWith('f')) return n * 0.3048
  if (unit.startsWith('inch')) return n * 0.0254
  if (unit === 'm' || unit.startsWith('met')) return n
  throw Error('Use a distance in meters, centimeters, millimeters, feet or inches.')
}
