// TD1: transforming permanents (701.27, 712). A transforming double-faced card
// has its front face's characteristics everywhere but on the battlefield and,
// cast "transformed", on the stack; a permanent that transforms gets its other
// face's (its mana value stays its front face's, 712.8e).
//
// `isTransformed` says which face is up: the stored definition
// (card-rules.mjs, the `back` surfaces) and `deriveCardCharacteristics` read it.
// The card's own printed fields follow the face as well, for the rules code
// that reads them directly; `transformFront` keeps the front face's values.
// The name and Oracle text stay the whole card's: its definition is stored
// under them.

import { getCardAdventureSpellDefinition, getCardSpell } from '../card-rules.mjs'
import { normalizeSpell } from '../engine/card-definition.mjs'
import { isFaceDownPermanent } from './face-down-identity.mjs'
import { isFlipCard, isTransformingCard } from './face-facts.mjs'
import { manaValueOf } from './spell-faces.mjs'
import { deriveCardCharacteristics, hasDayboundOrNightbound } from '../rules-characteristics.mjs'
import { unmeldNonBattlefieldZones } from '../engine/domains/layers-and-text.mjs'

export { isFlipCard, isTransformingCard }

const FACE_FIELDS = ['type_line', 'keywords', 'keywordValues', 'keywordCosts', 'colors', 'power', 'toughness', 'loyalty']
// Turn a transforming card's face up: its back, or its front again.
export function setTransformed(card, transformed) {
  const back = card?.card_faces?.[1]
  if (transformed && !card.transformFront && back) {
    card.transformFront = Object.fromEntries(FACE_FIELDS.filter((field) => card[field] !== undefined)
      .map((field) => [field, structuredClone(card[field])]))
    for (const field of FACE_FIELDS) {
      if (back[field] === undefined) delete card[field]
      else card[field] = structuredClone(back[field])
    }
  } else if (!transformed && card.transformFront) {
    // B2: a modal back face also kept its front's mana cost and mana value (modal-faces.mjs).
    for (const field of new Set([...FACE_FIELDS, ...Object.keys(card.transformFront)])) {
      if (card.transformFront[field] === undefined) delete card[field]
      else card[field] = card.transformFront[field]
    }
    delete card.transformFront
  }
  card.isTransformed = transformed
  delete card.sourceFlags
}

// A copy of the card with its back face up: a spell cast "transformed".
export function transformedView(card) {
  const view = structuredClone(card)
  setTransformed(view, true)
  return view
}

// Transform a permanent (701.27a). False when it can't: it isn't a transforming
// double-faced card (701.27c), it is face down or a copy of something else, or
// it has daybound or nightbound (702.145d).
export function transformPermanent(card, seats = null, turnState = null) {
  if (!isTransformingCard(card) || isFaceDownPermanent(card)
    || card.sculptingSteelCopied === true || hasDayboundOrNightbound(card)) return false
  if (Array.isArray(seats) && turnState
    && deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).cantTransform === true) {
    return false
  }
  setTransformed(card, card.isTransformed !== true)
  card.timesTransformed = (card.timesTransformed ?? 0) + 1
  return true
}

// Day and night (731): permanents with daybound show their front face by day,
// those with nightbound their back face by night (702.145). The permanents that
// transformed are reported; one that just entered (`enteredCardId`) entered
// with that face up instead, without transforming.
export function applyDayNightToPermanents(seats, dayNight, enteredCardId, turnState = null) {
  const events = []
  if (dayNight !== 'day' && dayNight !== 'night') return events
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      if (!hasDayboundOrNightbound(card) || card.sculptingSteelCopied === true || isFaceDownPermanent(card)) continue
      const transformed = dayNight === 'night'
      const changes = (card.isTransformed === true) !== transformed
      if (changes && card.id !== enteredCardId && turnState
        && deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).cantTransform === true) {
        continue
      }
      setTransformed(card, transformed)
      if (!changes || card.id === enteredCardId) continue
      card.timesTransformed = (card.timesTransformed ?? 0) + 1
      events.push({ type: 'permanent-transformed', cardId: card.id, seatId: seat.id, cardName: card.name })
    }
  }
  return events
}

// A transforming card that left the battlefield is its front face again, and a
// permanent's fields follow its face. Checked with the state-based actions.
export function syncTransformedFaces(seats) {
  unmeldNonBattlefieldZones(seats)
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      if (card.transformFront && card.isTransformed !== true) setTransformed(card, false)
      else if (card.isTransformed === true && !card.transformFront && isTransformingCard(card)) setTransformed(card, true)
    }
    const nonBattlefieldCards = [
      ...(Array.isArray(seat.handCards) ? seat.handCards : []),
      ...(Array.isArray(seat.graveyardCards) ? seat.graveyardCards : []),
      ...(Array.isArray(seat.exileCards) ? seat.exileCards : []),
      ...(Array.isArray(seat.mainDeck) ? seat.mainDeck : []),
      ...(Array.isArray(seat.junkyardCards) ? seat.junkyardCards : []),
      ...(Array.isArray(seat.scrapyardCards) ? seat.scrapyardCards : []),
      ...[seat.commanderCard, seat.partnerCommanderCard, seat.companionCard].filter(Boolean),
    ]
    for (const card of nonBattlefieldCards) {
      if (!card.transformFront && card.isTransformed !== true) continue
      setTransformed(card, false)
      delete card.timesTransformed
    }
  }
}

// TF2C: flip cards (710). Flip a permanent. False when it can't: it isn't a flip card,
// it is face down or a copy of something else, or it is flipped already.
export function flipPermanent(card) {
  if (!isFlipCard(card) || card.isTransformed === true || isFaceDownPermanent(card)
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

// B2 (round 39): modal double-faced cards with two permanent faces (712.12).
const SPELL_OR_LAND = /\b(?:Instant|Sorcery|Land)\b/
const MODAL_COLORS = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }

export function isModalPermanentBack(card) {
  const faces = card?.card_faces
  return Array.isArray(faces) && faces.length === 2
    && faces.every((face) => typeof face?.type_line === 'string' && face.type_line && !SPELL_OR_LAND.test(face.type_line))
    && typeof faces[1].mana_cost === 'string' && faces[1].mana_cost.length > 0
    && !isFlipCard(card)
}

export function modalBackCost(card) {
  const cost = { generic: 0 }
  for (const [, symbol] of String(card?.card_faces?.[1]?.mana_cost ?? '').matchAll(/\{([^}]+)\}/g)) {
    if (/^\d+$/.test(symbol)) cost.generic += Number(symbol)
    else if (MODAL_COLORS[symbol]) cost[MODAL_COLORS[symbol]] = (cost[MODAL_COLORS[symbol]] ?? 0) + 1
    else return null
  }
  return cost
}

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

export function modalBackView(card) {
  return setModalBackFace(structuredClone(card))
}
