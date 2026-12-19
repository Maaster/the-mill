// Centralized randomInt wrapper so rules code uses node:crypto by default
// while deterministic tests can override randomness in shared-worker mode
// without vi.mock('node:crypto') module-graph isolation.
import { randomInt as cryptoRandomInt } from 'node:crypto'
import { registerTestResetHook } from '../util/test-reset-registry.mjs'

let randomIntOverride = null

export const defaultRandomInt = cryptoRandomInt

export function randomInt(...args) {
  if (randomIntOverride !== null) {
    return randomIntOverride(...args)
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
