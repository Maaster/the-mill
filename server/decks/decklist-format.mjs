export function formatDecklistLine(quantity, name, setCode, collectorNumber) {
  const trimmedName = name.trim()
  const set = typeof setCode === 'string' ? setCode.trim().toUpperCase() : ''
  const cn = typeof collectorNumber === 'string' || typeof collectorNumber === 'number'
    ? String(collectorNumber).trim()
    : ''
  const validSet = /^[A-Z0-9]{2,6}$/.test(set) && /[A-Z]/.test(set)
  if (validSet && cn && !/\s/.test(cn)) return `${quantity} ${trimmedName} (${set}) ${cn}`
  if (validSet) return `${quantity} ${trimmedName} (${set})`
  return `${quantity} ${trimmedName}`
}
