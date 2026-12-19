// Most test files share their worker's modules (vitest.config.ts,
// isolate: false), so module state one file sets would reach the next. Reset
// the state that outlives a single call before each file, so every file starts
// as it would in a fresh module graph.
//
// Only import the zero-dependency leaf registry here so pure UI/isolated tests
// never load heavy server rules modules. Each stateful server module registers
// its own reset hook when (and only when) it is actually imported.
import { runTestResetHooks } from '../../server/util/test-reset-registry.mjs'

runTestResetHooks()
