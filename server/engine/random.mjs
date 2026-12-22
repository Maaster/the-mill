// Centralized randomInt wrapper so rules code uses node:crypto by default
// while deterministic tests can override randomness in shared-worker mode
// without vi.mock('node:crypto') module-graph isolation.
import { randomInt as cryptoRandomInt } from 'node:crypto'
import { registerTestResetHook } from '../util/test-reset-registry.mjs'

const INITIAL_MATH_RANDOM = Math.random
let randomIntOverride = null

export const defaultRandomInt = cryptoRandomInt

export function randomInt(...args) {
  if (randomIntOverride !== null) {
    return randomIntOverride(...args)
  }
  if (Math.random !== INITIAL_MATH_RANDOM) {
    const [min, max] = args.length === 1 ? [0, args[0]] : [args[0], args[1]]
    const span = max - min
    if (span <= 0) return min
    return min + Math.min(span - 1, Math.max(0, Math.floor(Math.random() * span)))
  }
  return cryptoRandomInt(...args)
}

export function setRandomIntForTests(fn) {
  randomIntOverride = typeof fn === 'function' ? fn : null
}

export function resetRandomIntForTests() {
  randomIntOverride = null
}

registerTestResetHook(resetRandomIntForTests)
