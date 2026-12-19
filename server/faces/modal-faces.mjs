// B2 (round 39): modal double-faced cards with two permanent faces (712.12): the
// back face may be cast instead of the front, with its own mana cost and
// characteristics, and the permanent enters with that face up. It isn't a
// transforming card (it can't transform, 712.10 / 701.27c), so the face up is
// kept as `isTransformed` with the front's fields in `transformFront` — its
// mana cost and mana value too (712.8c: a modal card's face up has its own) —
// and the card is its front face again in every other zone (transform.mjs
// syncTransformedFaces restores them).

import { isFlipCard, isTransformingCard } from './face-facts.mjs'
import { manaValueOf } from './spell-faces.mjs'
import { setTransformed } from './transform.mjs'

const SPELL_OR_LAND = /\b(?:Instant|Sorcery|Land)\b/
const COLORS = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }

// A card whose back face is a permanent that can be cast on its own (CR 712.3:
// modal DFCs may also have an ability that transforms them; nonmodal DFC back
// faces have no mana cost).
export function isModalPermanentBack(card) {
  const faces = card?.card_faces
  return Array.isArray(faces) && faces.length === 2
    && faces.every((face) => typeof face?.type_line === 'string' && face.type_line && !SPELL_OR_LAND.test(face.type_line))
    && typeof faces[1].mana_cost === 'string' && faces[1].mana_cost.length > 0
    && !isFlipCard(card)
}

// The back face's mana cost as a cost object, or null for one the engine can't read.
export function modalBackCost(card) {
  const cost = { generic: 0 }
  for (const [, symbol] of String(card?.card_faces?.[1]?.mana_cost ?? '').matchAll(/\{([^}]+)\}/g)) {
    if (/^\d+$/.test(symbol)) cost.generic += Number(symbol)
    else if (COLORS[symbol]) cost[COLORS[symbol]] = (cost[COLORS[symbol]] ?? 0) + 1
    else return null
  }
  return cost
}

// Turn the card's back face up as a modal face: its characteristics, mana cost and mana value.
export function setModalBackFace(card) {
  const back = card?.card_faces?.[1]
  if (!back || card.isTransformed === true) return card
  const front = { cmc: card.cmc, mana_cost: card.mana_cost }
  setTransformed(card, true)
  card.transformFront = { ...card.transformFront, ...front }
  card.mana_cost = back.mana_cost
  card.cmc = manaValueOf(back.mana_cost)
  return card
}

// A copy of the card with its back face up (the spell cast as its back face).
export function modalBackView(card) {
  return setModalBackFace(structuredClone(card))
}
