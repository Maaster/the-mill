// Targeting legality and target-inference facade.
export { canIgnoreOpponentHexproofForTargeting } from './rules-characteristics.mjs'
export {
  clientDivideAmount,
  dividedShares,
  inferTargetsFromInstructions,
  instructionTargetIdentity,
  sourceWithAnnouncedX,
  targetIdentity,
  targetsAreCrime,
  targetsPlayerList,
  withClientDivideAmounts,
} from './rules-targeting/target-inference.mjs'
export {
  isHexproofFromSource,
  isLegalTarget,
  restrictedTargetingSource,
} from './rules-targeting/target-legality-battlefield-and-players.mjs'
export {
  isLegalStackObjectTarget,
  isLegalZoneCardTarget,
} from './rules-targeting/target-legality-zones.mjs'
