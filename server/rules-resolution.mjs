// Stack resolution facade and re-exports.

export { resolveTopOfStack } from './rules-resolution/stack-resolution.mjs'

export {
  executeRuleInstruction,
  resolveWardPayment,
} from './rules-resolution/ward-and-stack-counters.mjs'

export {
  activateManaAbility,
  resolvePendingKeywordChoice,
} from './rules-resolution/choice-dispatch.mjs'
