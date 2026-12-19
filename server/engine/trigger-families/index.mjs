// Card-script trigger families: a trigger kind with its own data field (an
// object filter and options), compiled to trigger events here rather than to a
// fixed entry of the named-trigger table. Domain modules export arrays of:
//   { trigger, field, events(value) -> trigger event definitions,
//     valid(value) -> boolean, invalid: message }
// Both `server/engine/card-script-validator.mjs` and `server/engine/ability-builders.mjs` read this list.
import zoneChangeTriggers from './zone-change-triggers.mjs'
import combatTriggers from './combat-triggers.mjs'
import counterTriggers from './counter-triggers.mjs'
import spellAndPermanentTriggers from './spell-and-permanent-triggers.mjs'
import keywordAndMiscTriggers from './keyword-and-misc-triggers.mjs'

export const TRIGGER_FAMILIES = Object.freeze([
  // TX6: victimOfSourceDies stays before permanentLeaves inside zone-change-triggers.mjs.
  ...zoneChangeTriggers,
  ...combatTriggers,
  ...counterTriggers,
  ...spellAndPermanentTriggers,
  ...keywordAndMiscTriggers,
])

export const triggerFamily = (trigger) => TRIGGER_FAMILIES.find((family) => family.trigger === trigger)
