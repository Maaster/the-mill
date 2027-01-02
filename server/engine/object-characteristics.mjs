import { hasLostAllAbilities, findBattlefieldCard, deriveCardCharacteristics, isCreature } from '../rules-characteristics.mjs'
import { getExileGen, getGraveyardGen } from './zone-generation.mjs'
import { lastKnownEntry, leftSourceEntry, liveSourceEntry } from './source-object.mjs'
import { isRoomCard, getUnlockedRoomDoors } from '../faces/room-rules.mjs'
import { costColors } from '../faces/face-facts.mjs'
import { spellFaceKind } from '../faces/spell-faces.mjs'

// --- Merged from attached-controller.mjs ---
// RV46 (608.2h): "enchanted creature's controller" (`attachedController`): the controller of the permanent the ability's source is
// attached to; once that permanent has left (or the source fell off as it left), the player who last controlled it, also when its
// card is back on the battlefield as another object (400.7).
export function attachedControllerSeatId(ctx) {
  const { stackObject } = ctx
  const live = liveSourceEntry(ctx)?.card
  const snapshot = stackObject?.cardSnapshot
  // A source that left: its card in a graveyard still knows the permanent that left it unattached (rules-state clearCardAttachments).
  const source = live ?? ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((card) => card.id === stackObject?.sourceCardId)
  const unattached = typeof live?.attachedToCardId === 'string' ? undefined : source?.unattachedFromCardId
  const hostId = live?.attachedToCardId ?? unattached?.cardId
    ?? (live ? undefined : leftSourceEntry(ctx)?.attachedToCardId ?? snapshot?.attachedToCardId)
  if (typeof hostId !== 'string') return undefined
  const host = findBattlefieldCard(ctx.seats, hostId)
  if (host && (!unattached || unattached.exits === (host.card.battlefieldExits ?? 0))) return host.seat.id
  return lastKnownEntry(ctx, hostId)?.controllerSeatId
}

// --- Merged from built-tokens.mjs ---
// Tokens the rules code builds itself (not from a card's token list or a
// definition's token spec), by name. Shared by the builders and the stored
// token definitions (scripts/generate-card-definitions.mjs, Phase 5 step C),
// so every token the game can create has a stored definition.

export const BUILT_TOKENS = Object.freeze({
  Treasure: Object.freeze({
    typeLine: 'Token Artifact — Treasure',
    colors: [],
    keywords: [],
    oracleText: '{T}, Sacrifice this token: Add one mana of any color.',
  }),
  Map: Object.freeze({
    typeLine: 'Token Artifact — Map',
    colors: [],
    keywords: [],
    oracleText: '{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.',
  }),
  'Deep Dish Pizza': Object.freeze({
    typeLine: 'Token Artifact — Food',
    colors: [],
    keywords: [],
    oracleText: '{3}, {T}, Sacrifice this token: You gain 3 life and draw a card.',
  }),
})

// A built token's spec as a fresh, changeable object.
export function builtTokenSpec(name) {
  const spec = BUILT_TOKENS[name]
  return spec ? { ...spec, colors: [...spec.colors], keywords: [...spec.keywords] } : null
}

// --- Merged from graveyard-object.mjs ---
// RV46 (400.7): which object in a graveyard an ability's source is. A card that left the graveyard and came back is another one:
// "return this card from your graveyard" then does nothing (read by `sameGraveyardObject`, source-object.mjs).
const cardInGraveyard = (seats, cardId) => seats.flatMap((seat) => seat.graveyardCards ?? []).find((card) => card.id === cardId)

// RV43: the mark of a triggered ability as it triggers, or of an activated ability as its costs are paid (a source that was
// sacrificed or discarded to pay them is found in the graveyard, 400.7j). A source that isn't in a graveyard then has none.
export function graveyardObjectField(seats, ability) {
  if (Number.isSafeInteger(ability.sourceGraveyardExits)) {
    return {
      sourceGraveyardExits: ability.sourceGraveyardExits,
      ...(Number.isSafeInteger(ability.sourceGraveyardGen) ? { sourceGraveyardGen: ability.sourceGraveyardGen } : {}),
    }
  }
  const card = typeof ability.sourceCardId === 'string' ? cardInGraveyard(seats, ability.sourceCardId) : undefined
  if (!card) return {}
  const gyGen = getGraveyardGen(card)
  return {
    sourceGraveyardExits: card.battlefieldExits ?? 0,
    ...(gyGen > 0 ? { sourceGraveyardGen: gyGen } : {}),
  }
}

// An ability was activated (its costs are paid). `sourceZone`: where its source was.
export function markActivatedSource(seats, stackObject, sourceZone) {
  Object.assign(stackObject, graveyardObjectField(seats, stackObject))
  if (sourceZone === 'graveyard') stackObject.activatedFromGraveyard = true
}

// Cards were put into a graveyard: one whose ability was activated from there earlier had left it since (a card that was on the
// battlefield meanwhile shows that itself; this is for one that was in a hand, a library, exile or on the stack).
export function noteGraveyardReentries(turnState, cardIds) {
  for (const object of turnState.stack ?? []) {
    if (object.activatedFromGraveyard === true && cardIds.includes(object.sourceCardId)) object.sourceLeftGraveyard = true
  }
}

// --- Merged from lost-abilities.mjs ---
// RV46R (613.1f, 613.7, 603.10a): what "loses all abilities" leaves of a permanent's triggered abilities. Its own abilities (printed or
// copied) are lost whatever came first; an ability an effect gave it is lost only if the loss came later. A triggered ability granted by a
// resolved effect (`grantTriggers`) notes `grantedAtTimestamp`, the timestamp the next effect will have: the loss came later unless its
// timestamp (`abilitiesRemovedAt`, rules-characteristics) is lower. A permanent that left is judged by its last known information.

const lastKnownCharacteristics = (turnState, cardId) =>
  (turnState?.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === cardId)?.characteristics ?? null

export const grantSurvivesLoss = (trigger, characteristics) => characteristics?.abilitiesRemoved !== true
  || Number.isSafeInteger(trigger.grantedAtTimestamp) && (
    trigger.grantedAtTimestamp > (characteristics.abilitiesRemovedAt ?? 0)
    || trigger.grantedAtTimestamp === (characteristics.abilitiesRemovedAt ?? 0)
      && typeof trigger.sourceCardId === 'string' && characteristics.abilitiesRemovedBySourceId === trigger.sourceCardId
  )

// RV47: the same for an ability the static of a permanent grants (`source`; its effects have the timestamp of its entry, 613.7d).
export const staticGrantSurvivesLoss = (characteristics, source) => characteristics?.abilitiesRemoved !== true
  || (source?.battlefieldTimestamp ?? 0) > (characteristics.abilitiesRemovedAt ?? 0)
  || (source?.battlefieldTimestamp ?? 0) === (characteristics.abilitiesRemovedAt ?? 0)
    && typeof source?.id === 'string' && characteristics.abilitiesRemovedBySourceId === source.id

// The granted triggers among `triggers` that the permanent still has, or had as it left. `derive(card)` gives its characteristics now;
// it is called only for a permanent that has such triggers while something removes abilities.
export function grantsLeftAfterLoss(card, triggers, turnState, onBattlefield, derive) {
  if (!triggers.some((trigger) => trigger.granted === true)) return triggers
  const characteristics = !onBattlefield ? lastKnownCharacteristics(turnState, card.id) : derive(card)
  return triggers.filter((trigger) => trigger.granted !== true || grantSurvivesLoss(trigger, characteristics))
}

// Whether a permanent that left in this batch of events had lost its own abilities (a basic land type replacing its text included, 305.7).
export function leftWithoutOwnAbilities(card, events, turnState) {
  if (!events.some((event) => event?.cardId === card.id && (event.type === 'creature-died' || event.leftBattlefield === true))) return false
  const characteristics = lastKnownCharacteristics(turnState, card.id)
  return characteristics?.abilitiesRemoved === true || characteristics?.rulesTextAbilitiesRemoved === true
}

// An ability of the card in the zone it went to ("put into a graveyard from anywhere", "if this card is in your graveyard") isn't one the
// permanent had on the battlefield.
export const worksFromNewZone = (ability) => ability.event?.type === 'card-put-into-graveyard'
  || ability.requires?.sourceInGraveyard === true || ability.requires?.sourceInExile === true

// --- Merged from noncreature-subtypes.mjs ---
// Subtypes that are not creature types (205.3g-205.3k, 205.3q): artifact,
// enchantment, land, planeswalker, battle and spell types. An effect that
// makes a permanent lose its creature types ("is a Treefolk", Lignify;
// 205.1b) keeps these. The planeswalker types are the local catalog's.
const ARTIFACT_SUBTYPES = new Set([
  'Attraction', 'Blood', 'Bobblehead', 'Clue', 'Contraption', 'Equipment', 'Food', 'Fortification', 'Gold',
  'Incubator', 'Infinity', 'Junk', 'Lander', 'Map', 'Mutagen', 'Powerstone', 'Spacecraft', 'Stone', 'Treasure',
  'Vehicle', 'Communicator', 'Key', 'Vibranium', 'Luxior', 'Heartwood',
])
const ENCHANTMENT_SUBTYPES = new Set([
  'Aura', 'Background', 'Cartouche', 'Case', 'Class', 'Curse', 'Plan', 'Quest', 'Realm', 'Role', 'Room', 'Rune',
  'Saga', 'Shard', 'Shrine',
])
const LAND_SUBTYPES = new Set([
  'Barnyard', 'Cave', 'Cloud', 'Desert', 'Forest', 'Gate', 'Island', 'Lair', 'Locus', 'Mine', 'Mountain',
  'Omenpath', 'Planet', 'Plains', 'Power-Plant', 'Sphere', 'Swamp', 'Tower', 'Town', "Ulamog's", "Urza's",
])
const BATTLE_SUBTYPES = new Set(['Siege', 'Control', 'Point'])
const SPELL_SUBTYPES = new Set(['Adventure', 'Arcane', 'Chorus', 'Fire', 'Lesson', 'Omen', 'Trap', 'Vengeance'])
export const PLANESWALKER_SUBTYPES = new Set([
  'Abian', 'Ajani', 'Aminatou', 'Angrath', 'Arlinn', 'Arzakon', 'Ashiok', 'B.O.B.', 'Bahamut', 'Basri', 'Bolas',
  'Calix', 'Chandra', 'Comet', 'Dack', 'Dakkon', 'Daretti', 'Davriel', 'Deb', 'Dellian', 'Dihada', 'Domri',
  'Dovin', 'Duck', 'Dungeon', 'Dyfed', 'Ellywick', 'Elminster', 'Elspeth', 'Ersta', 'Estrid', 'Feroz',
  'Freyalise', 'Garruk', 'Gideon', 'Greensleeves', 'Grist', 'Guff', 'Huatli', 'Inzerva', 'Jace', 'Jared',
  'Jaya', 'Jeska', 'Kaito', 'Karn', 'Kasmina', 'Kaya', 'Kiora', 'Koth', 'Liliana', 'Lolth', 'Lukka', 'Master',
  'Minsc', 'Monopoly', 'Mordenkainen', 'Nahiri', 'Narset', 'Niko', 'Nissa', 'Nixilis', 'Oko', 'Quintorius',
  'Ral', 'Rowan', 'Saheeli', 'Samut', 'Sarkhan', 'Serra', 'Sifa', 'Sivitri', 'Sorin', 'Svega', 'Szat', 'Tamiyo',
  'Tasha', 'Teferi', 'Teyo', 'Tezzeret', 'Thomil', 'Tibalt', 'Tyvar', 'Ugin', 'Urza', 'Venser', 'Vivien',
  'Vraska', 'Vronos', 'Wanderer', 'Will', 'Windgrace', 'Worzel', 'Wrenn', 'Xenagos', 'Yanggu', 'Yanling',
  'You', 'Zariel',
])

export const NONCREATURE_SUBTYPES = new Set([
  ...ARTIFACT_SUBTYPES, ...ENCHANTMENT_SUBTYPES, ...LAND_SUBTYPES,
  ...BATTLE_SUBTYPES, ...SPELL_SUBTYPES, ...PLANESWALKER_SUBTYPES,
])

// RV37 (CR 205.3d): a noncreature subtype stays only if its corresponding card type is still present.
export function noncreatureSubtypeFitsCardTypes(subtype, cardTypes) {
  if (ARTIFACT_SUBTYPES.has(subtype)) return cardTypes.includes('Artifact')
  if (ENCHANTMENT_SUBTYPES.has(subtype)) return cardTypes.includes('Enchantment')
  if (LAND_SUBTYPES.has(subtype)) return cardTypes.includes('Land')
  if (BATTLE_SUBTYPES.has(subtype)) return cardTypes.includes('Battle')
  if (SPELL_SUBTYPES.has(subtype)) return cardTypes.includes('Instant') || cardTypes.includes('Sorcery')
  if (PLANESWALKER_SUBTYPES.has(subtype)) return cardTypes.includes('Planeswalker')
  return false
}

// CR 205.1a: which subtype family a subtype belongs to, so setting subtypes in one family only replaces that family.
export function subtypeFamilyOf(subtype) {
  if (ARTIFACT_SUBTYPES.has(subtype)) return 'artifact'
  if (ENCHANTMENT_SUBTYPES.has(subtype)) return 'enchantment'
  if (LAND_SUBTYPES.has(subtype)) return 'land'
  if (BATTLE_SUBTYPES.has(subtype)) return 'battle'
  if (SPELL_SUBTYPES.has(subtype)) return 'spell'
  if (PLANESWALKER_SUBTYPES.has(subtype)) return 'planeswalker'
  return 'creature'
}

// --- Merged from object-bindings.mjs ---
// RV47 (400.7, 603.7c): the objects a delayed triggered ability was created about. A bound permanent (`{ cardId }`) that is on the
// battlefield as the ability is created is noted with its exit count, so that the ability doesn't find the card again once it left and
// came back. A card bound in another zone, and an entry that already names its object, stay as they are; an ability that follows the
// card to where it went ("when it dies, return it") still finds the card there, by its id.
export function bindingsOfObjects(seats, bindings) {
  const findInExile = (id) => seats.flatMap((s) => s.exileCards ?? []).find((c) => c.id === id)
  const findInGy = (id) => seats.flatMap((s) => s.graveyardCards ?? []).find((c) => c.id === id)
  const noted = (entry) => {
    if (!entry || typeof entry !== 'object' || typeof entry.cardId !== 'string') return entry
    if (entry.exits === undefined && entry.leftExits === undefined) {
      const found = findBattlefieldCard(seats, entry.cardId)
      if (found) return { ...entry, exits: found.card.battlefieldExits ?? 0 }
    }
    const exCard = entry.exileGen === undefined ? findInExile(entry.cardId) : null
    if (exCard && getExileGen(exCard) > 0) return { ...entry, exileGen: getExileGen(exCard) }
    const gyCard = entry.gyGen === undefined ? findInGy(entry.cardId) : null
    if (gyCard && getGraveyardGen(gyCard) > 0) return { ...entry, gyGen: getGraveyardGen(gyCard) }
    return entry
  }
  return Object.fromEntries(Object.entries(structuredClone(bindings ?? {}))
    .map(([name, bound]) => [name, Array.isArray(bound) ? bound.map(noted) : noted(bound)]))
}

// --- Merged from printed-abilities.mjs ---
// RV46S: whether a card has abilities of its own ("creature card with no abilities", "creatures you control with no abilities"):
// rules text on the face that is up (the front face anywhere but on the battlefield, 712.8a), without reminder text, or the mana
// ability a basic land type gives (305.6).
const BASIC_LAND_TYPE = /\b(?:Plains|Island|Swamp|Mountain|Forest)\b/

const printedText = (card) => {
  if (String(card?.oracle_text ?? '').trim() !== '') return String(card.oracle_text)
  return String(card?.card_faces?.[card.isTransformed === true ? 1 : 0]?.oracle_text ?? '')
}

export function hasPrintedAbilities(card, characteristics) {
  // A face-down permanent has no text (708.2a).
  if (characteristics?.abilitiesRemoved === true || card?.isFaceDown === true || card?.faceDown === true) return false
  const typeLine = (characteristics?.typeLine ?? card?.type_line ?? '').split('//', 1)[0]
  if (/\bLand\b/.test(typeLine) && BASIC_LAND_TYPE.test(typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')) return true
  return printedText(card).replace(/\([^)]*\)/g, '').trim().length > 0
}

// --- Merged from printed-colors.mjs ---
// RV47: the colors an object has before continuous effects (105.2, 202.2).
// `face`: the face that is up; `keywords`: the object's printed keywords; `seats`: to tell a Room on the battlefield.
export function printedColors(card, face, { faceDown = false, keywords = [], seats = [] } = {}) {
  const own = Array.isArray(card.colors) ? card.colors : null
  if (faceDown) return []
  // A spell an effect made another color (a Lace), and the half of a split card or Room being cast: the card has the spell's colors.
  if (card.printedSpellColors !== undefined || card.printedCardColors !== undefined) return own ? [...own] : []
  if (keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'devoid')) return []
  if (!Array.isArray(face?.colors)) {
    if (own) return [...own]
    // Fallback for cards whose `colors` array was omitted (e.g. older saved decks): derive from mana cost (CR 202.2).
    return costColors(face?.mana_cost ?? card.mana_cost)
  }
  // A Room permanent has the characteristics of its unlocked halves only (709.5).
  if (isRoomCard(card) && (card.unlockedRoomDoors !== undefined || seats.some((seat) => seat.battlefieldCards?.includes(card)))) {
    return [...new Set(getUnlockedRoomDoors(card).flatMap((door) => costColors(card.card_faces[door].mana_cost)))]
  }
  // The catalog gives the halves of a split card or Room no colors: the card has both halves' (709.4b).
  return card.card_faces.some((half) => half?.colors?.length > 0) ? [...face.colors] : (own ? [...own] : costColors(card.mana_cost))
}

// --- Merged from printed-mana-cost.mjs ---
// RV46R: the mana cost and mana value an object has now, read from the card's data.
const FACE_DOWN_PERMANENT_FIELDS = [
  'isMorphedFaceDown', 'isDisguisedFaceDown', 'isCloakedFaceDown', 'isManifestedFaceDown',
  'isMegamorphFaceDown', 'isIllusionaryMaskFaceDown', 'isArtifactCreature55FaceDown', 'isFaceDown',
]
export const isFaceDownPermanent = (card) => FACE_DOWN_PERMANENT_FIELDS.some((field) => card?.[field] === true)

// The mana cost ('' for none) of a permanent, or of a card in a hidden zone, a graveyard or exile:
// - a face-down permanent has none (708.2a);
// - an Adventurer or Omen card has only its own, not the other spell's (715.4; the catalog's cost is "own // other's");
// - a split card has the costs of both halves (709.4);
// - a double-faced card has its front face's (712.8a), or the cost of the face that is up (712.8d), which a transformed back lacks.
export function printedManaCost(card) {
  if (!card || isFaceDownPermanent(card)) return ''
  const faces = Array.isArray(card.card_faces) ? card.card_faces : []
  if (card.isTransformed === true && faces[1]) return String(faces[1].mana_cost ?? '')
  if (typeof card.mana_cost !== 'string') return String(faces[0]?.mana_cost ?? '')
  if (!card.mana_cost.includes('//')) return card.mana_cost
  const kind = spellFaceKind(card, 1)
  return kind === 'adventure' || kind === 'omen' ? String(faces[0]?.mana_cost ?? card.mana_cost.split('//', 1)[0].trim()) : card.mana_cost
}

// The card's mana value, without an announced {X}: 0 for a face-down permanent, which has no mana cost (202.3b, 708.2a).
export const currentManaValue = (card) => !isFaceDownPermanent(card) && Number.isFinite(card?.cmc) ? Number(card.cmc) : 0

// --- Merged from zero-loyalty.mjs ---
// RV46R (704.5i): a planeswalker with loyalty 0 is put into its owner's graveyard. It leaves as every other permanent does
// (`move`: rules-state's way off the battlefield), so "dies" and "is put into a graveyard from the battlefield" abilities see it,
// with its last known information, and "exile it instead" replacements apply.

// The loyalty of a planeswalker on the battlefield: its counters, or what is printed while nothing has set them.
export function hasZeroLoyalty(card, typeLine) {
  if (!/\bPlaneswalker\b/i.test(typeLine ?? '')) return false
  const printed = typeof card.loyalty === 'string' && /^\d+$/.test(card.loyalty) ? Number(card.loyalty) : undefined
  const loyalty = Number.isSafeInteger(card.numberCounter) ? card.numberCounter : printed
  return Number.isSafeInteger(loyalty) && loyalty <= 0
}

// The planeswalkers one check of the state found at 0: each leaves once, and its event goes to `events`.
export function leaveForZeroLoyalty(planeswalkers, move, events) {
  for (const card of planeswalkers) {
    const moved = move(card.id)
    if (!moved?.event) continue
    card.numberCounter = 0
    card.showNumberCounter = false
    events.push({ ...moved.event, reason: 'zero-loyalty' })
  }
}

// --- Merged from paid-costs.mjs ---
// B19 (round 43): reading the objects that paid a spell's or ability's cost parts (the stack object's `paidCosts`, each
// card as it last existed). No imports, so filters and quantities can both use it.

// The card types on a paid object's type line ("three or more card types among the sacrificed permanents", "shares a
// card type with the sacrificed permanent").
const PAID_CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']
export function paidCardTypes(card) {
  const types = cardTypeLineInZone(card).split(/\s+[—-]\s+/, 1)[0].split(/\s+/)
  return PAID_CARD_TYPES.filter((type) => types.includes(type))
}

// RV45: the type line of a card that is neither on the battlefield nor on the stack: a split card has the card types of both
// halves there (709.4, Response // Resurgence is an instant and a sorcery card); every other card has those of its front face.
// Split cards are the only ones whose two faces both are instants or sorceries and neither is an Adventure or Omen.
export function cardTypeLineInZone(card) {
  const lines = card?.card_faces?.length === 2 ? card.card_faces.map((face) => String(face?.type_line ?? '')) : []
  if (lines.length === 2 && lines.every((line) => /\b(?:Instant|Sorcery)\b/.test(line) && !/\b(?:Adventure|Omen)\b/.test(line))) {
    const [types, subtypes] = [0, 1].map((part) => [...new Set(lines.flatMap((line) => (line.split(/\s+[—-]\s+/)[part] ?? '').split(/\s+/)).filter(Boolean))])
    return `${types.join(' ')}${subtypes.length ? ` — ${subtypes.join(' ')}` : ''}`
  }
  return String(lines[0] || card?.type_line || '').split('//', 1)[0]
}
