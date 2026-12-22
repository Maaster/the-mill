// Symbol-aware deep cloner so runtime Symbol-keyed buckets on turnState and cards
// (e.g. player stats, damage history, combat restrictions, layer histories) are preserved.

export function cloneWithSymbols(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return seen.get(value)

  if (value instanceof Date) return new Date(value.getTime())
  if (value instanceof RegExp) return new RegExp(value.source, value.flags)
  if (value instanceof ArrayBuffer) return value.slice(0)
  if (ArrayBuffer.isView(value)) return structuredClone(value)

  if (Array.isArray(value)) {
    const copy = new Array(value.length)
    seen.set(value, copy)
    for (let i = 0; i < value.length; i += 1) {
      if (Object.prototype.hasOwnProperty.call(value, i)) {
        copy[i] = cloneWithSymbols(value[i], seen)
      }
    }
    for (const sym of Object.getOwnPropertySymbols(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, sym)
      if (!desc) continue
      if ('value' in desc) {
        Object.defineProperty(copy, sym, { ...desc, value: cloneWithSymbols(desc.value, seen) })
      } else {
        Object.defineProperty(copy, sym, desc)
      }
    }
    return copy
  }

  if (value instanceof Map) {
    const copy = new Map()
    seen.set(value, copy)
    for (const [k, v] of value.entries()) {
      copy.set(cloneWithSymbols(k, seen), cloneWithSymbols(v, seen))
    }
    for (const sym of Object.getOwnPropertySymbols(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, sym)
      if (desc && 'value' in desc) {
        Object.defineProperty(copy, sym, { ...desc, value: cloneWithSymbols(desc.value, seen) })
      }
    }
    return copy
  }

  if (value instanceof Set) {
    const copy = new Set()
    seen.set(value, copy)
    for (const item of value.values()) {
      copy.add(cloneWithSymbols(item, seen))
    }
    for (const sym of Object.getOwnPropertySymbols(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, sym)
      if (desc && 'value' in desc) {
        Object.defineProperty(copy, sym, { ...desc, value: cloneWithSymbols(desc.value, seen) })
      }
    }
    return copy
  }

  const proto = Object.getPrototypeOf(value)
  const copy = Object.create(proto === null ? null : proto)
  seen.set(value, copy)
  for (const key of Reflect.ownKeys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key)
    if (!desc) continue
    if ('value' in desc) {
      Object.defineProperty(copy, key, {
        ...desc,
        value: cloneWithSymbols(desc.value, seen),
      })
    } else {
      Object.defineProperty(copy, key, desc)
    }
  }
  return copy
}
