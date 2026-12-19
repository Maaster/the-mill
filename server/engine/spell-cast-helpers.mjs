import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../rules-characteristics.mjs'
import { getCardRuleDefinition, hasBolasCitadelLibraryPermission, hasCrystalSkullHistoricPermission, hasLunarWhaleTopOfLibraryPermission, hasMysticForgeLibraryPermission, isHistoricCard, getCardSpellDefinition, getPlayerStatics } from '../card-rules.mjs'
import { matchingTopOfLibraryPlayPermissions } from '../rules-casting/library-top-permissions.mjs'
import { manaValueOf, spellFaceKind } from '../faces/spell-faces.mjs'
import { costColors } from '../faces/face-facts.mjs'

// --- Merged from bestowed-spell.mjs ---
// RV46 (702.103b): a spell cast bestowed is an Aura enchantment spell, not a creature spell, as it targets ("can't be the target of
// Aura spells", protection from creatures) and as it is targeted ("counter target creature spell"). Its supertypes stay.
export function bestowedSpellCard(card) {
  if (card?.bestowPaid !== true) return card
  const supertypes = String(card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0].split(/\s+/).filter((type) => ['Legendary', 'Snow'].includes(type))
  return { ...card, type_line: [...supertypes, 'Enchantment — Aura'].join(' ') }
}

export const bestowedStackObject = (stackObject) => (stackObject?.cardSnapshot?.bestowPaid === true
  ? { ...stackObject, cardSnapshot: bestowedSpellCard(stackObject.cardSnapshot) } : stackObject)

// --- Merged from cast-origin.mjs ---
// R1A: the zone a spell is cast from (601.2a: the card moves from it to the
// stack), and that zone's owner, for "whenever you cast a spell from exile"
// and "... from your library" (the `spell-cast` event's castOriginZone and
// castOriginSeatId). A copy isn't cast from a zone. Madness, cascade and
// discover hold the card aside while it is cast; each casts it from exile
// (702.35a, 702.85a, 701.57a).
const ZONE_FIELDS = Object.freeze([['handCards', 'hand'], ['graveyardCards', 'graveyard'], ['exileCards', 'exile'],
  ['mainDeck', 'library']])
const HELD_IN_EXILE = new Set(['madness', 'cascade', 'discover'])

export function castOrigin(seats, card, sourceZone, castZone) {
  if (castZone === 'copy' || typeof card?.id !== 'string') return null
  if (sourceZone === 'commander' || castZone === 'command') return { zone: 'command' }
  if (sourceZone === 'sideboard' || castZone === 'sideboard') return { zone: 'outside' }
  for (const seat of seats) {
    for (const [field, zone] of ZONE_FIELDS) {
      if ((seat[field] ?? []).some((candidate) => candidate?.id === card.id)) return { zone, seatId: seat.id }
    }
  }
  return HELD_IN_EXILE.has(sourceZone) ? { zone: 'exile' } : null
}

// --- Merged from cast-permission-choice.mjs ---
// RV47: the permission a spell is cast under: what lets a player cast the top card of their library, and whether the player pays for a
// permission with an additional cost (permission-preference.mjs chooses among several).
// Whether the player sent more cost payments than the spell's own costs take (`choices.costs.payments` has one entry for each part, the
// spell's own first, then those of an alternative cost a permanent offers, `freeCastStatics`): the rest is for the permission.
export function paysForPermission(definition, choices, freeCastStatics = []) {
  const costs = choices?.costs
  if (!Array.isArray(costs?.payments)) return false
  const cost = definition?.cost ?? {}
  const own = [...(cost.additional ?? []),
    ...(Array.isArray(cost.additionalChoice) ? cost.additionalChoice[costs.additionalChoice] ?? [] : []),
    ...(cost.alternatives?.[costs.alternative]?.parts ?? []).filter((part) => part.mana === undefined),
    ...(cost.optional ?? []).filter(({ id }) => Array.isArray(costs.optional) && costs.optional.includes(id)).flatMap(({ parts }) => parts),
    ...(typeof choices.useFreeCastStatic === 'string' ? freeCastStatics.find((entry) => entry.sourceCardId === choices.useFreeCastStatic)?.costParts ?? [] : [])]
  return costs.payments.length > own.length
}

// What lets this player cast the top card of their library: `unconditional` when a permission without an additional cost, a limit or
// flash that the statics' list doesn't hold applies (Mystic Forge, Crystal Skull, Lunar Whale, Bolas's Citadel, a permission on the
// card itself), and the matching statics (library-top-permissions.mjs).
export function libraryTopCastPermissions(seats, turnState, seat, card) {
  const characteristicsOf = (object) => deriveCardCharacteristics(object, turnState.continuousEffects ?? [], seats, turnState)
  const onCard = [seat.planetariumTopCardPermission, seat.temporalAperturePermission].some((permission) =>
    permission !== undefined && permission !== null && permission.turnNumber === turnState.turnNumber && permission.cardId === card.id)
  const characteristics = characteristicsOf(card)
  const isLand = /\bLand\b/i.test(characteristics.typeLine ?? '')
  const creatureFromEquipment = () => isCreature(card, characteristics) && (seat.battlefieldCards ?? []).some((equipment) => {
    if (getCardRuleDefinition(equipment)?.attachmentProfile?.castCreatureSpellsFromLibraryTop !== true
      || typeof equipment.attachedToCardId !== 'string') return false
    const attached = findBattlefieldCard(seats, equipment.attachedToCardId)
    return Boolean(attached && isCreature(attached.card, characteristicsOf(attached.card)))
  })
  return {
    unconditional: onCard || creatureFromEquipment()
      || !isLand && (hasCrystalSkullHistoricPermission(seat) && isHistoricCard(card) || hasMysticForgeLibraryPermission(seat, card)
        || hasBolasCitadelLibraryPermission(seat, turnState))
      || hasLunarWhaleTopOfLibraryPermission(seat, turnState),
    grants: isLand ? [] : matchingTopOfLibraryPlayPermissions(seats, turnState, seat.id, card),
  }
}

// The static the top card is cast or played under, or null when that happens under another permission: none of the statics is used up then.
export function libraryTopGrant({ unconditional, grants }, { paid = false, needsFlash = false } = {}) {
  const grant = preferredPermission(grants, { paid, needsFlash })
  if (!grant || !unconditional || paid && hasPermissionCosts(grant) || needsFlash && grant.asThoughFlash === true) return grant
  return hasPermissionCosts(grant) || grant.oncePerTurn === true ? null : grant
}

// --- Merged from free-cast-statics.mjs ---
// "Once each turn, you may cast a spell ... without paying its mana cost" (As Foretold): which of these static permissions were used
// this turn. RV45S (400.7): a permanent that left and came back is a new object, with its own use.
const useKey = (entry) => `${entry.sourceCardId}\0${entry.sourceExits ?? 0}`

export function freeCastStaticUsed(turnState, entry) {
  return (turnState?.freeCastStaticUses ?? [])
    .some((use) => use?.turnNumber === turnState.turnNumber && useKey(use) === useKey(entry))
}

export function noteFreeCastStaticUse(turnState, entry) {
  turnState.freeCastStaticUses = [
    ...(turnState.freeCastStaticUses ?? []).filter((use) => use?.turnNumber === turnState.turnNumber),
    { sourceCardId: entry.sourceCardId, sourceExits: entry.sourceExits ?? 0, turnNumber: turnState.turnNumber },
  ].slice(-100)
}

// --- Merged from gift.mjs ---
// Gift (702.174): the promised player gets a card, an extra turn, or a token. If they have left the game nobody gets it, and the
// spell's other effects still happen (608.2). A copy of the spell promises the gift to the same player (707.10), who may then be the
// copy's controller.

export function giftInstruction(kind, seat, tokenName, tapped) {
  if (!Number.isSafeInteger(seat)) {
    return { type: 'effectProgram', gift: true, program: [{ do: 'fail', error: 'The chosen Gift recipient is no longer a valid opponent.' }] }
  }
  const player = { seat }
  const gift = kind === 'card' ? [{ op: 'draw', players: player, amount: 1 }]
    : kind === 'extraTurn' ? [{ op: 'extraTurn', players: player }]
      : [{ op: 'mark', mark: 'giftTokenCreated', player,
        data: { tokenName, ...(tapped === true ? { tapped: true } : {}) } }]
  // B27: the gift given is reported ("whenever you give a gift", the `gift-given` event of the giver).
  return { type: 'effectProgram', gift: true, program: [{ do: 'if',
    condition: { playerExists: { set: 'all', seatedOnly: true, where: { seats: [seat] } } },
    then: [...gift, { op: 'mark', mark: 'giftGiven', player }] }] }
}

export function isGiftInstruction(instruction) {
  return instruction?.type === 'effectProgram' && instruction.gift === true
}

// Awaken N: put N +1/+1 counters on the target land you control; it becomes
// a 0/0 Elemental creature with haste (the existing mark).
export function awakenInstruction(targetCardId, amount) {
  return { type: 'effectProgram', awaken: true, program: [{ op: 'mark', mark: 'landAnimatedWithCounters',
    card: String(targetCardId ?? ''), data: { kind: 'awaken', amount } }] }
}

export function isAwakenInstruction(instruction) {
  return instruction?.type === 'effectProgram' && instruction.awaken === true
}

// --- Merged from payable-life.mjs ---
// RV46 (119.4, 119.8): how much life a player can pay. At 0 or less life, or when they can't lose life or their life total can't change,
// only 0. Read by the `payableLife` quantity ("you may pay 2 life": offered when it is at least that much; "pay any amount of life":
// the most they may choose) and by a `payLife` cost part.
export function payableLife(seats, turnState, seat) {
  if (!seat || !Number.isSafeInteger(seat.lifeTotal) || seat.lifeTotal <= 0) return 0
  const statics = getPlayerStatics(seats, turnState ?? {}, seat.id)
  return statics.cantLoseLife || statics.lifeTotalCantChange ? 0 : seat.lifeTotal
}

// --- Merged from permission-preference.mjs ---
// RV47: which permission a spell or land is played under when several let its player play it from that zone ("you may cast spells from
// the top of your library by sacrificing a nonland permanent in addition to paying their other costs" beside "you may play lands and
// cast spells from the top of your library"). In order:
//   1. one that gives flash, when the spell can't be cast now without it;
//   2. one with an additional cost only when the player sent a payment for it, otherwise one without;
//   3. one that also lets the player cast it without paying its mana cost;
//   4. one without a limit, so that a once-per-turn permission isn't used up (a spell is cast under one permission, 601.2a, 601.3).
export const hasPermissionCosts = (grant) => (grant.additionalCostParts?.length ?? 0) > 0

export function preferredPermission(grants, { paid = false, needsFlash = false, isLimited = (grant) => grant.oncePerTurn === true } = {}) {
  const rank = (grant) => [needsFlash && grant.asThoughFlash !== true, hasPermissionCosts(grant) !== paid, grant.free !== true, isLimited(grant)]
    .reduce((total, worse) => total * 2 + (worse ? 1 : 0), 0)
  return (grants ?? []).reduce((best, grant) => best === null || rank(grant) < rank(best) ? grant : best, null)
}

// --- Merged from spell-as-cast.mjs ---
// RV46R: the spell as it is cast (601.2, 709.3, 715.3, 708.4, 702.103b): the card with the characteristics of the spell it is being cast
// as, for everything that asks what is being cast: which mana may pay for it ("only to cast creature spells", "mana of any type to cast
// creature spells") and what that mana does for it ("if that mana is spent on a multicolored creature spell").
//   bestowed   an Aura enchantment spell (engine/bestowed-spell.mjs)
//   faceDown   a 2/2 creature spell without name, colors, subtypes and mana cost (Morph, Megamorph, Disguise)
//   half       the index of the half of a split card or the door of a Room; not for a fused spell, which has both halves
//   prototype  { power, toughness, colors, cmc } of a spell cast prototyped (702.160)
//   extraManaValue  what the announced X adds to its mana value (202.3e)
// The caller passes the face already chosen for an Adventure, Omen, modal or transformed spell.
const faceDownSpell = (card) => {
  const { card_faces: _faces, name: _name, ...rest } = card
  return { ...rest, faceDown: true, name: '', type_line: 'Creature', oracle_text: '', mana_cost: '', cmc: 0, colors: [], keywords: [],
    keywordValues: {}, power: '2', toughness: '2' }
}

function halfSpell(card, index) {
  const face = card.card_faces?.[index]
  if (!face) return card
  const { card_faces: _faces, ...rest } = card
  return { ...rest, name: face.name ?? card.name, type_line: face.type_line ?? card.type_line, oracle_text: face.oracle_text ?? '',
    mana_cost: face.mana_cost ?? '', cmc: manaValueOf(face.mana_cost),
    colors: halfColors(face) }
}

// A half's colors: the catalog gives the halves of split cards and Rooms none, so they come from its mana cost (105.2).
function halfColors(face) {
  if ((face.keywords ?? []).some((keyword) => String(keyword).toLowerCase() === 'devoid') || /^devoid\b/im.test(face.oracle_text ?? '')) return []
  return Array.isArray(face.colors) && face.colors.length > 0 ? [...face.colors] : costColors(face.mana_cost)
}

// RV47 (709.3b, 709.5): the card while this half of it is cast and on the stack: it has only that half's colors. The card's own colors
// are kept (`printedCardColors`, null for none) for when it leaves the stack (spell-faces.mjs restoreSplitCardColors).
export function halfColoredCard(card, index) {
  const face = card?.card_faces?.[index]
  return face ? { ...card, colors: halfColors(face), printedCardColors: Array.isArray(card.colors) ? [...card.colors] : null } : card
}

export function spellAsCast(card, { bestowed = false, faceDown = false, half, prototype, extraManaValue = 0 } = {}) {
  if (faceDown) return faceDownSpell(card)
  let spell = bestowed ? bestowedSpellCard({ ...card, bestowPaid: true }) : Number.isSafeInteger(half) ? halfSpell(card, half) : card
  if (prototype) spell = { ...spell, ...prototype }
  if (extraManaValue > 0) spell = { ...spell, cmc: Math.min(999, (Number.isSafeInteger(spell.cmc) ? spell.cmc : 0) + extraManaValue) }
  return spell
}

// --- Merged from x-from-cost.mjs ---
// RV46S: "You may exile a red card with mana value X from your hand rather than pay this spell's mana cost" (the Shoals): X is the mana
// value of the card chosen for that cost (an alternative cost's part with `setsX`). It is the X of the spell everywhere (its mana
// value on the stack, 202.3e; cast triggers; copies), and no mana is paid for it.

// The X announced by the chosen alternative cost, or null when it sets none (`costs`: the cast's cost choices).
export function xSetByAlternativeCost(seat, cost, costs) {
  const alternative = costs?.alternative === undefined ? undefined : cost?.alternatives?.[costs.alternative]
  const parts = (alternative?.parts ?? []).filter((part) => part.mana === undefined)
  const index = parts.findIndex((part) => part.exileFromHand?.setsX === true)
  if (index < 0) return null
  // The payments are in the order of the cost parts: the additional costs come first.
  const before = (cost.additional ?? []).length + (cost.additionalChoice?.[costs.additionalChoice] ?? []).length
  const cardId = costs.payments?.[before + index]?.cardIds?.[0]
  const card = (seat?.handCards ?? []).find((entry) => entry.id === cardId)
  return Number.isSafeInteger(card?.cmc) ? Math.max(0, card.cmc) : 0
}

// --- Merged from keyword-action-programs.mjs ---
// Effect programs for keyword actions activated from the battlefield or a
// graveyard (Unearth, Level up, Adapt, Monstrosity, Reconfigure, Aura swap,
// Crew, Encore, Embalm/Eternalize, Craft). Each was a legacy instruction
// whose lowering wrote these steps.

const programInstruction = (steps) => ({ type: 'effectProgram', program: steps })
const markCard = (mark, cardId, data) => ({ op: 'mark', mark, card: String(cardId ?? ''), ...(data ? { data } : {}) })
const CREATURE = { types: ['Creature'] }
const NO_PLUS_ONE_COUNTERS = { counters: { type: '+1/+1', count: { eq: 0 } } }

export const unearthProgram = (cardId) => programInstruction([markCard('unearthed', cardId)])

export const levelUpProgram = (cardId) => programInstruction([{ op: 'addCounters',
  objects: { card: String(cardId ?? ''), where: { hasKeyword: 'Level up' } }, counterType: 'Level', amount: 1 }])

// Adapt N: if it has no +1/+1 counters, put N +1/+1 counters on it.
export const adaptProgram = (cardId, amount) => programInstruction([{ op: 'addCounters',
  objects: { card: String(cardId ?? ''), where: { allOf: [NO_PLUS_ONE_COUNTERS, CREATURE] } },
  counterType: '+1/+1', amount }])

// Monstrosity N: if it isn't monstrous, it becomes monstrous (even if it is
// no longer a creature) and gets N +1/+1 counters.
export function monstrosityProgram(cardId, amount) {
  const card = String(cardId ?? '')
  return programInstruction([{ do: 'if', condition: { objects: { card }, match: { monstrous: false } }, then: [
    { op: 'designate', objects: { card }, designation: 'monstrous' },
    { op: 'addCounters', objects: { card, where: CREATURE }, counterType: '+1/+1', amount },
  ] }])
}

export const detachProgram = (cardId) => programInstruction([{ op: 'mark', mark: 'detached',
  objects: { card: String(cardId ?? '') } }])

export const auraSwapProgram = (sourceCardId, handCardId) =>
  programInstruction([markCard('auraSwapped', sourceCardId, { handCardId })])

export const crewProgram = (sourceCardId, crewCardIds, crewedByAssassin) =>
  programInstruction([markCard('vehicleCrewed', sourceCardId, { crewCount: crewCardIds.length, crewCardIds,
    ...(crewedByAssassin ? { crewedByAssassin: true } : {}) })])

export const ENCORE_PROGRAM = programInstruction([{ op: 'createKeywordCopyToken', encore: true,
  error: 'Encore requires a creature card in the graveyard.' }])

export const embalmProgram = (eternalize) => programInstruction([
  { do: 'require', condition: { playerExists: 'you' },
    error: 'The ability controller cannot create an Embalm or Eternalize token right now.' },
  { op: 'createKeywordCopyToken', addSubtype: 'Zombie', colors: [eternalize ? 'B' : 'W'],
    ...(eternalize ? { power: '4', toughness: '4' } : {}),
    error: 'Embalm and Eternalize require a creature-card copy.' },
])

export const craftProgram = (sourceCardId) => programInstruction([markCard('crafted', sourceCardId)])
// B2: Craft as printed: the exiled card returns transformed, linked to the exiled materials.
export const craftReturnProgram = (sourceCardId, materialIds) =>
  programInstruction([markCard('craftReturned', sourceCardId, { materialIds })])
