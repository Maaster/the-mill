// Flip cards (CR 710) and transforming cards cast transformed (CR 712.11).

import { getCardAdventureSpellDefinition, getCardSpell } from '../card-rules.mjs'
import { normalizeSpell } from '../engine/card-definition.mjs'
import { isFlipCard } from './face-facts.mjs'
import { isTransformingCard, setTransformed, transformedView } from './transform.mjs'

export { isFlipCard }

const FACE_DOWN_FIELDS = ['isMorphedFaceDown', 'isDisguisedFaceDown', 'isCloakedFaceDown', 'isManifestedFaceDown']

// TF2C: flip cards (710). Flip a permanent. False when it can't: it isn't a flip card,
// it is face down or a copy of something else, or it is flipped already.
export function flipPermanent(card) {
  if (!isFlipCard(card) || card.isTransformed === true || FACE_DOWN_FIELDS.some((field) => card[field] === true)
    || card.sculptingSteelCopied === true) return false
  setTransformed(card, true)
  return true
}

// TF2B: a transforming card cast transformed (Disturb, 702.146a; More Than
// Meets the Eye) is a spell with its back face's characteristics (712.11).
export function transformedFaceSpell(card, definition) {
  // Transforming Siege with an instant or sorcery back face (CR 712.11, 310.11b).
  if (/\bBattle\b/.test(card?.card_faces?.[0]?.type_line ?? '')
    && /\b(?:Instant|Sorcery)\b/i.test(card?.card_faces?.[1]?.type_line ?? '')) {
    const backSpellRaw = getCardAdventureSpellDefinition(card, 1)
    if (backSpellRaw) {
      const backSpell = normalizeSpell(backSpellRaw)
      const { adventure: _adv, ...faceRest } = backSpell.face ?? {}
      return { ...backSpell, face: faceRest, castOptions: { ...backSpell.castOptions, ...definition.castOptions } }
    }
  }
  if (!isTransformingCard(card)) return definition
  const back = getCardSpell(transformedView(card))
  // TF3 (round 29): a Siege cast transformed is its back face's permanent spell (no protector to choose).
  if (back && /\bBattle\b/.test(card.card_faces?.[0]?.type_line ?? '')) return { ...back, castOptions: { ...back.castOptions, ...definition.castOptions } }
  if (back?.permanent?.aura !== true) return definition
  return { ...back, castOptions: { ...back.castOptions, ...definition.castOptions } }
}
