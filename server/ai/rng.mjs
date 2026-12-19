// Deterministic seeded PRNG (Mulberry32) for reproducible AI self-play and tests.

function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (seed >>> 0) || 1
  }
  const text = String(seed ?? '1')
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) || 1
}

export function createRng(seed = 1) {
  let state = normalizeSeed(seed)

  function next() {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  function int(min, maxInclusive) {
    const lo = Math.ceil(min)
    const hi = Math.floor(maxInclusive)
    if (hi <= lo) return lo
    return lo + Math.floor(next() * (hi - lo + 1))
  }

  function pick(items) {
    if (!Array.isArray(items) || items.length === 0) return undefined
    return items[int(0, items.length - 1)]
  }

  function shuffle(items) {
    const copy = [...items]
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(0, i)
      const tmp = copy[i]
      copy[i] = copy[j]
      copy[j] = tmp
    }
    return copy
  }

  function weightedPick(items, weightFn) {
    if (!Array.isArray(items) || items.length === 0) return undefined
    const weights = items.map((item) => Math.max(0, Number(weightFn(item) ?? 0)))
    const total = weights.reduce((sum, w) => sum + w, 0)
    if (total <= 0) return pick(items)
    let target = next() * total
    for (let i = 0; i < items.length; i += 1) {
      target -= weights[i]
      if (target <= 0) return items[i]
    }
    return items[items.length - 1]
  }

  return {
    seed: normalizeSeed(seed),
    next,
    int,
    pick,
    shuffle,
    weightedPick,
  }
}
