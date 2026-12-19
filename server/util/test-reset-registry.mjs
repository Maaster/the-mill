// Zero-dependency leaf registry for module-level test reset hooks.
// Modules with process-wide mutable state register their reset callback here
// upon import so shared-worker test setup (`isolate: false`) can reset all
// loaded modules without eagerly importing heavy server graphs into UI tests.

const resetHooks = new Set()

export function registerTestResetHook(fn) {
  if (typeof fn === 'function') {
    resetHooks.add(fn)
  }
}

export function runTestResetHooks() {
  for (const fn of resetHooks) {
    fn()
  }
}
