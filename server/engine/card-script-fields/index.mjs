// Domain field extensions for the card-script validator
// (`server/engine/card-script-validator.mjs`); see `README.md`.
import castKeywordFields from './cast-keyword-fields.mjs'
import combatFields from './combat-fields.mjs'
import costAndManaFields from './cost-and-mana-fields.mjs'
import entryAndCopyFields from './entry-and-copy-fields.mjs'
import layerAndStaticFields from './layer-and-static-fields.mjs'
import pregameFields from './pregame-fields.mjs'
import stackAndSpellFields from './stack-and-spell-fields.mjs'
import triggerFields from './trigger-fields.mjs'

export const DEFINITION_FIELD_EXTENSIONS = Object.freeze([
  castKeywordFields,
  combatFields,
  costAndManaFields,
  entryAndCopyFields,
  layerAndStaticFields,
  pregameFields,
  stackAndSpellFields,
  triggerFields,
])
