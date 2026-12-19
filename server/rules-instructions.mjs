// Compatibility barrel for rule-instruction validation and execution.
// Execution now lives in rules-resolution.mjs and permanent entry in rules-permanents.mjs.

import {
  PROGRAM_INSTRUCTION_TYPE,
  validInstructionContinuation,
  validProgramInstruction,
} from './engine/index.mjs'

export { moveResolvedSpellToGraveyard } from './rules-casting/rules-spell-zones.mjs'
export {
  canAuraEnchantCreature,
  moveResolvedCreatureToBattlefield,
  returnAugmentCardToHand,
} from './rules-permanents.mjs'
export { executeRuleInstruction } from './rules-resolution.mjs'

const INSTRUCTION_TYPES = new Set([
  PROGRAM_INSTRUCTION_TYPE,
])

// Registered instruction types (`effectProgram`), for tooling.
export function getRegisteredInstructionTypes() {
  return [...INSTRUCTION_TYPES]
}

// A legacy instruction shape is not valid here: card definitions compile
// their instructions into effect programs as they load, and rules code that
// builds an effect writes the program (#326).
export function isValidRuleInstruction(instruction) {
  if (!instruction || typeof instruction !== 'object' || !INSTRUCTION_TYPES.has(instruction.type)) return false
  if (!validInstructionContinuation(instruction)) return false
  return instruction.type === PROGRAM_INSTRUCTION_TYPE && validProgramInstruction(instruction)
}
