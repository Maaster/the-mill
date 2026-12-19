// Hand-written card definitions (docs/effect-engine-design.md, "Card identity
// and precedence"). An authored definition replaces the legacy definition of
// the abilities it lists. It applies only to the card with that name whose
// Oracle text matches, so a reprint with different text keeps the legacy
// rules (or none).
//
// TF1A: `faces` ([face, face], each as `face` is) gives a two-faced card whole;
// its `oracleText` is the faces' texts joined by a line "//".
// Shape: { name, oracleText, activatedAbilities?, triggeredAbilities?,
// replacementAbilities?, permanentSpell?, spellAbility? }. `permanentSpell` is
// the spell surface of a permanent card that has neither a frozen nor an
// imported one; `spellAbility` is an instant's or sorcery's spell in the
// imported form (an imported `kind: 'spell'` ability without `kind`; AS2),
// which replaces its frozen and imported spell (generated/merge.mjs). `face`
// ({ abilities, permanentSpell? }, AS3) is the whole card in the imported form
// instead of those fields: static abilities, player statics, cost changes,
// chapters, equip and a spell's own triggers are possible there. `faces` (TF2A)
// is a two-faced card in the imported form, one entry per face (a modal card
// with a land on its back, a transforming card). Replacement abilities use the native form from
// `server/engine/abilities.mjs`; effect programs use engine primitives.
//
// All authored card definitions live in alphabetical shards under cards/
// (`a-01.mjs`..`z-01.mjs`, `other.mjs`); scripts/authored-cards-index.mjs
// (part of `npm run integrate`) indexes them.

import { AUTHORED_CARD_FILE_DEFINITIONS } from './cards/index.mjs'

export const AUTHORED_CARD_DEFINITIONS = AUTHORED_CARD_FILE_DEFINITIONS

const BY_NAME = new Map()
for (const definition of AUTHORED_CARD_DEFINITIONS) {
  if (BY_NAME.has(definition.name)) throw new Error(`Duplicate authored definition: ${definition.name}`)
  BY_NAME.set(definition.name, definition)
}

export function normalizeOracleText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

// TF1A: a two-faced card has no Oracle text of its own in the catalog; its
// authored definition gives the faces' texts, joined by a line "//".
export function authoredOracleText(card) {
  if (card?.oracle_text || !Array.isArray(card?.card_faces) || card.card_faces.length < 2) return card?.oracle_text
  return card.card_faces.map((face) => face?.oracle_text ?? '').join('\n//\n')
}

// The authored definition for this card, or null. Returns a copy.
export function getAuthoredCardDefinition(card) {
  const definition = typeof card?.name === 'string' ? BY_NAME.get(card.name) : undefined
  if (!definition || normalizeOracleText(authoredOracleText(card)) !== normalizeOracleText(definition.oracleText)) return null
  return structuredClone(definition)
}
