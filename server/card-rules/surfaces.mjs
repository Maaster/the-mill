import {
  activeTextChangeEffects,
  applyTextChangesToDefinition,
} from '../engine/domains/layers-and-text.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getKeywordValue,
  hasLostAllAbilities,
} from '../rules-characteristics.mjs'
import { isPermanentActiveFaceUp } from '../faces/face-down-identity.mjs'
import { getUnlockedRoomDoors } from '../faces/room-rules.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { getStoredCardSurfaces, getStoredTokenSurfaces } from '../card-scripts/generated/index.mjs'
import { normalizeKeyword, normalizeSpell, normalizeTrigger } from '../engine/card-definition.mjs'
import { regenerateProgram } from '../engine/common-programs.mjs'
import { grantsLeftAfterLoss } from '../engine/object-characteristics.mjs'

// Common effect programs written at their producers.
export function programInstruction(steps) {
  return { type: 'effectProgram', program: steps }
}

export function addManaInstruction(mana) {
  return { type: 'effectProgram', mana, program: [{ op: 'addMana', fromMana: true }] }
}

// A draw for the controller; `count` a number or an event amount the trigger fills.
export function controllerDrawInstruction(count) {
  return {
    type: 'effectProgram',
    label: 'Draw cards.',
    ...(Number.isSafeInteger(count) ? {} : { count }),
    program: [{ op: 'draw', players: 'you', amount: Number.isSafeInteger(count) ? count : { slot: 'count' } }],
  }
}

export function loseLifeInstruction(amount) {
  return {
    seatId: 'controller',
    amount,
    type: 'effectProgram',
    program: [{
      op: 'loseLife',
      players: 'you',
      amount: Number.isSafeInteger(amount) ? amount : { slot: 'amount' },
      failSilently: true,
    }],
  }
}

// Program builders for single-permanent effects. `targetCardId`: 'targetCard'
// (a declared target), 'eventCard', 'sourceCard', or a card id.
export function permanentRef(target, where) {
  return {
    ...(target === 'sourceCard' ? { source: true }
      : target === 'targetCard' || target === 'eventCard' ? { card: { slot: 'targetCardId' } } : { card: String(target ?? '') }),
    ...(where ? { where } : {}),
  }
}

export function permanentFields(target, requirement = {}) {
  return target === 'targetCard'
    ? { targetCardId: 'targetCard', targets: [{ cardId: 'targetCard', ...requirement }] }
    : target === 'eventCard' ? { targetCardId: 'eventCard' } : {}
}

// Whether two activated abilities are the same.
// The comparison ignores what doesn't change the ability: the order of its
// fields, zero mana in the cost and false flags (`tapCost: false` is no tap
// cost), so a parsed copy and a rule-definition copy of the same ability count
// once (#336).
function activatedAbilityIdentity(ability) {
  const compiled = ability
  if (!compiled || typeof compiled !== 'object') return JSON.stringify(compiled)
  const normalized = Object.fromEntries(Object.entries(compiled).filter(([, value]) => value !== false && value !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : 1)))
  if (normalized.manaCost && typeof normalized.manaCost === 'object') {
    normalized.manaCost = Object.fromEntries(Object.entries(normalized.manaCost).filter(([, amount]) => amount !== 0))
    if (Object.keys(normalized.manaCost).length === 0) delete normalized.manaCost
  }
  return JSON.stringify(normalized)
}
// Each group of equal abilities keeps one copy, in the first copy's place: the
// one with the shortest description (no zero-mana padding).
export function withoutDuplicateActivatedAbilities(abilities) {
  const identities = abilities.map(activatedAbilityIdentity)
  const size = (ability) => JSON.stringify(ability)?.length ?? 0
  return abilities.flatMap((ability, index) => {
    if (identities.indexOf(identities[index]) !== index) return []
    const copies = abilities.filter((_, other) => identities[other] === identities[index])
    return [copies.reduce((best, copy) => (size(copy) < size(best) ? copy : best))]
  })
}

export function hasKeyword(card, keyword) {
  return Array.isArray(card?.keywords) && card.keywords.some((value) =>
    typeof value === 'string' && value.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en')) === true
}

export function hasPrintedKeyword(card, keyword) {
  return Array.isArray(card?.keywords) && card.keywords.some((value) =>
    typeof value === 'string' && value.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en')) === true
}

export function extractFinalSagaChapter(card) {
  if (Number.isSafeInteger(card?.sagaFinalChapter) && card.sagaFinalChapter > 0) {
    return card.sagaFinalChapter
  }
  return storedSurfaces(card).textFacts?.sagaFinalChapter ?? null
}

// The card's rules definition: the legacy definition, with the ability kinds
// an authored definition lists replaced by the authored abilities.
export function getCardRuleDefinition(card) {
  return storedCopy(storedSurfaces(card).rule)
}

// Fast read-only access to a card's stored rule definition without cloning.
// Callers MUST NOT mutate the returned object.
export function getCardRuleDefinitionRaw(card) {
  if (!isPermanentActiveFaceUp(card) || typeof card?.name !== 'string') return null
  if (!card.isToken && !card.isTransformed && !card.mutateStack && !card.sculptingSteelCopied
    && !card.textBoxExchange && !card.monumentToPerfectionAnimated && !card.copiedDefinitionName
    && !card.machineGodEffigyCopied && !card.imposterMechCopied && !card.irencragTransformed) {
    return getStoredCardSurfaces(card)?.rule ?? null
  }
  return storedSurfaces(card).rule ?? null
}

// A card's own triggered abilities, in schema form.
export function getCardTriggers(card) {
  const triggers = storedSurfaces(card).rule?.triggeredAbilities
  return Array.isArray(triggers) ? storedCopy(triggers).map((trigger) => normalizeTrigger(trigger)) : []
}

// The triggered abilities a permanent copied or was given, in schema form.
// With `seats`, a trigger an effect granted (GT2: `granted`) counts only
// for its duration and for the object it was granted to: while that permanent
// stays on the battlefield, and for the event in which it leaves (look-back);
// a card that returns is a new object (400.7). Without `seats`, granted
// triggers are left out (they aren't copiable values, 707.2).
export function getCopiedTriggers(card, seats = null, turnState = {}) {
  if (!Array.isArray(card?.copiedTriggeredAbilities)) return []
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  const onBattlefield = seats ? Boolean(findBattlefieldCard(seats, card.id)) : false
  return grantsLeftAfterLoss(card, card.copiedTriggeredAbilities, turnState, onBattlefield,
    (permanent) => deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)).filter((trigger) => trigger.granted !== true || seats
    && (trigger.untilTurnNumber === undefined || trigger.untilTurnNumber === turnState.turnNumber)
    // Off the battlefield: the leave event's snapshot may predate the count.
    && (onBattlefield ? exits === trigger.exitsAtGrant : exits <= trigger.exitsAtGrant + 1))
    .map(({ granted: _granted, untilTurnNumber: _until, exitsAtGrant: _exits, grantedAtTimestamp: _at, ...trigger }) => normalizeTrigger(trigger))
}

export { isPermanentActiveFaceUp }

// Fast read-only access to a card's ruleStatics array (or null) without copying.
export function getCardRuleStaticsRaw(card) {
  if (!isPermanentActiveFaceUp(card) || typeof card.name !== 'string') return null
  if (!card.isToken && !card.isTransformed && !card.mutateStack && !card.sculptingSteelCopied
    && !card.textBoxExchange && !card.monumentToPerfectionAnimated && !card.copiedDefinitionName
    && !card.machineGodEffigyCopied && !card.imposterMechCopied && !card.irencragTransformed) {
    return getStoredCardSurfaces(card)?.ruleStatics ?? null
  }
  return storedSurfaces(card).ruleStatics ?? null
}

// A rule-modifying static ability of the card, by name
// ({ kind: 'static', rule } in its definition).
// T2-B3 (CR 613.1f): when `seats` and `turnState` are provided, ignore rules on a permanent that has lost all abilities.
export function cardHasRule(card, rule, seats, turnState) {
  if (!isPermanentActiveFaceUp(card)) return false
  const ruleStatics = getCardRuleStaticsRaw(card)
  if (!ruleStatics || !ruleStatics.includes(rule)) return false
  if (seats && turnState && hasLostAllAbilities(card, seats, turnState)) return false
  return true
}

export function getCardRuleStatics(card) {
  if (!isPermanentActiveFaceUp(card)) return []
  return [...(storedSurfaces(card).ruleStatics ?? [])]
}

// A card doesn't print the same triggered ability or continuous effect twice:
// an identical second one comes from two producers matching the same Oracle
// text (#335), and is dropped.
export function withoutDuplicateAbilities(definition) {
  if (!definition || typeof definition !== 'object') return definition
  let result = definition
  for (const key of ['triggeredAbilities', 'continuousEffects']) {
    const list = definition[key]
    if (!Array.isArray(list) || list.length < 2) continue
    const seen = new Set()
    const unique = list.filter((entry) => {
      const text = JSON.stringify(entry)
      if (seen.has(text)) return false
      seen.add(text)
      return true
    })
    if (unique.length !== list.length) result = { ...result, [key]: unique }
  }
  return result
}

// "Fabricate 2", "Devour 1", "Amplify 3" (KV1): N from the catalog's keyword
// values when the card has the keyword; 0 otherwise (a face-down permanent has
// no abilities).
export function keywordEntryAmount(card, keyword) {
  if (!isPermanentActiveFaceUp(card)) return 0
  if (!(card.keywords ?? []).some((item) => typeof item === 'string'
    && item.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) return 0
  const value = getKeywordValue(card, keyword)
  return Number.isSafeInteger(value) && value > 0 && value <= 99 ? value : 0
}

export function getCardKeywordAbilityCount(card, keyword) {
  const normalizedKeyword = keyword.toLocaleLowerCase('en')
  if (!card?.keywords?.some((item) =>
    typeof item === 'string' && item.toLocaleLowerCase('en') === normalizedKeyword)) return 0
  return storedSurfaces(card).textFacts?.keywordCounts?.[normalizedKeyword] ?? 1
}

export function getSpecializeFaceIndex(card, color) {
  const definitionIndex = storedSurfaces(card).rule?.specializeFaceIndexes?.[color]
  if (Number.isSafeInteger(definitionIndex)
    && definitionIndex > 0 && definitionIndex < (card?.card_faces?.length ?? 0)) {
    return definitionIndex
  }
  const colorOrder = ['white', 'blue', 'black', 'red', 'green']
  const colorIndex = colorOrder.indexOf(color)
  if (card?.card_faces?.length === 6 && colorIndex >= 0) return colorIndex + 1
  return null
}

export function parseFixedManaCost(manaCostText) {
  if (typeof manaCostText !== 'string') return null
  const symbols = manaCostText.match(/\{([^}]+)\}/g)
  if (!symbols || symbols.join('') !== manaCostText.replace(/\s+/g, '')) return null
  const manaCost = { generic: 0 }
  const colors = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
  for (const symbol of symbols) {
    const value = symbol.slice(1, -1)
    if (/^\d+$/.test(value)) manaCost.generic += Number(value)
    else if (colors[value]) manaCost[colors[value]] = (manaCost[colors[value]] ?? 0) + 1
    else if (value === 'S') manaCost.snow = (manaCost.snow ?? 0) + 1
    else if (/^([WUBRG])\/P$/.test(value)) {
      const color = colors[value[0]]
      manaCost[color] = (manaCost[color] ?? 0) + 1
    } else return null
  }
  return manaCost
}

export function getCardHexproofFromQualities(card) {
  const qualities = card?.hexproofFromQualities ?? storedSurfaces(card).rule?.hexproofFromQualities
  return [
    ...(Array.isArray(qualities)
      ? qualities.filter((quality) => typeof quality === 'string')
      : []),
    ...Object.values(card?.attachedEquipmentModifiersBySourceId ?? {})
      .flatMap((modifier) => Array.isArray(modifier?.hexproofFromQualities)
        ? modifier.hexproofFromQualities.filter((quality) => typeof quality === 'string')
        : []),
  ]
}

export function getCaseRule(card) {
  const caseRule = storedSurfaces(card).rule?.caseRule
  return caseRule && typeof caseRule === 'object' ? storedCopy(caseRule) : null
}

// Phase 5, step C: a card's definition is its stored one
// (server/card-scripts/generated/, keyed by name and Oracle profile), with
// what its instance state changes (INSTANCE_OVERLAYS). A card without a stored
// definition has none.
function isUnset(value) {
  return value === undefined || value === null || value === false || value === 0 || value === ''
    || (typeof value === 'object' && Object.keys(value).length === 0)
}

const EMPTY_SURFACES = Object.freeze({ rule: null, spell: null, activated: null, land: Object.freeze([null]), empty: true })

// The card whose definition an instance reads: a Machine God's Effigy or
// Imposter Mech copy reads the copied card's (its text without the added line).
function definitionIdentity(card) {
  // BC1: a copy with another name ("except its name is ...") has the copied card's definitions.
  if (typeof card.copiedDefinitionName === 'string') card = { ...card, name: card.copiedDefinitionName }
  if (typeof card.oracle_text !== 'string') return card
  if (card.machineGodEffigyCopied === true) {
    return { ...card, oracle_text: card.oracle_text.replace(/\n?\{T\}: Add \{U\}\.$/, '') }
  }
  return card.imposterMechCopied === true ? { ...card, oracle_text: card.oracle_text.replace(/\n?Crew 3$/, '') } : card
}

function lookupSurfaces(card, token) {
  if (!token) return getStoredCardSurfaces(card)
  // A token: a stored token, else a token copy of a card (the card's own
  // surfaces: a copy has the copied card's abilities, rule 707.2; #339), else
  // its test definition.
  return getStoredTokenSurfaces(card)
    ?? getStoredCardSurfaces({ name: card.name, oracle_text: card.oracle_text, card_faces: card.card_faces })
}

// The surfaces with more activated abilities after the printed ones, each
// listed once (as getActivatedAbilityDefinition merges them).
function withExtraActivatedAbilities(surfaces, extra) {
  if (extra.length === 0) return surfaces
  const activated = surfaces.activated ?? {}
  const activatedAbilities = withoutDuplicateActivatedAbilities([...(activated.activatedAbilities ?? []), ...extra])
  return { ...surfaces, activated: { ...activated, activatedAbilities } }
}

// A creature with a matrix counter has "Remove a matrix counter: Regenerate
// this creature."
function withMatrixCounterAbility(card, surfaces) {
  return getCounterAmount(card, 'matrix') > 0
    && /\bCreature\b/i.test(card?.type_line ?? '')
    ? withExtraActivatedAbilities(surfaces, [{
      kind: 'ruleSequence',
      sacrificeSource: false,
      manaCost: { generic: 0 },
      removeCounterCost: { counterType: 'matrix', amount: 1 },
      instructions: [regenerateProgram('sourceCard')],
    }]) : surfaces
}

// The spell surface changed by `change` (a card without one keeps none).
function withSpell(surfaces, change) {
  return surfaces.spell ? { ...surfaces, spell: change({ ...surfaces.spell }) } : surfaces
}

// Step C.2b: what a card's instance state changes in its stored surfaces, in
// this order. `null`: the field doesn't change them (it is read elsewhere,
// or by the getters).
// MU1: a merged permanent has the abilities of every component (702.140e): the
// other components' stored abilities beside the top component's.
function withMergedComponents(card, surfaces) {
  const components = [...card.mutateStack]
  const top = components.findIndex((component) => component.name === card.name && component.oracle_text === card.oracle_text)
  if (top >= 0) components.splice(top, 1)
  let merged = surfaces
  for (const component of components) {
    const own = lookupSurfaces(definitionIdentity(component), component.isToken === true)
    if (!own) continue
    const rule = { ...(merged.rule ?? {}) }
    for (const key of ['triggeredAbilities', 'continuousEffects', 'replacementEffects', 'playerEffects']) {
      if (Array.isArray(own.rule?.[key])) rule[key] = [...(rule[key] ?? []), ...own.rule[key]]
    }
    merged = { ...merged, rule, ruleStatics: [...new Set([...(merged.ruleStatics ?? []), ...(own.ruleStatics ?? [])])] }
    merged = withExtraActivatedAbilities(merged, own.activated?.activatedAbilities ?? [])
  }
  return merged
}

const INSTANCE_OVERLAYS = new Map([
  ['mutateStack', withMergedComponents],
  ['isToken', null], // a token looks up its own surfaces (lookupSurfaces)
  ['isTransformed', null], // storedSurfaces and getCardLandRulesDefinition pick the face
  ['isDisguisedFaceDown', null], // face-down state is read by characteristics
  ['isCloakedFaceDown', null],
  ['attachedEquipmentModifiersBySourceId', null], // read by hexproof qualities
  ['landGrantedFirebendingUntilEndOfTurn', null],
  ['abilitiesSuppressedWhileSourceTappedCardIds', null],
  ['temporaryActivatedAbilities', (card, surfaces) => withExtraActivatedAbilities(surfaces,
    card.temporaryActivatedAbilities
      // AG1: a card that left and returned is a new object (400.7).
      .filter((entry) => entry?.exitsAtGrant === undefined || entry.exitsAtGrant === (card.battlefieldExits ?? 0))
      .map((entry) => entry?.ability).filter(Boolean))],
  ['grantedExileActivatedAbilities', (card, surfaces) => withExtraActivatedAbilities(surfaces,
    card.grantedExileActivatedAbilities.filter(Boolean))],
  // RV44: the static abilities a copy's exception adds (707.9b).
  ['copiedStaticEffects', (card, surfaces) => ({ ...surfaces,
    rule: { ...(surfaces.rule ?? {}), continuousEffects: [...(surfaces.rule?.continuousEffects ?? []), ...card.copiedStaticEffects] } })],
  ['copiedActivatedAbilities', (card, surfaces) => withExtraActivatedAbilities(surfaces, card.copiedActivatedAbilities)],
  // Counters: definitions that depend on them check them as they apply
  // (Station thresholds, Instrument of the Bards); matrix counters add an ability.
  ['counters', withMatrixCounterAbility],
  ['matrixCounters', withMatrixCounterAbility],
  ['chargeCounters', null],
  ['harmonyCounters', null],
  ['acidicDaggerTargetCreatureTurnNumber', null], // checked with each event
  // A Room has no unlock ability for a door that is already unlocked.
  ['unlockedRoomDoors', (card, surfaces) => {
    const unlocked = new Set(getUnlockedRoomDoors(card))
    const abilities = surfaces.activated?.activatedAbilities
    if (!Array.isArray(abilities) || unlocked.size === 0) return surfaces
    return { ...surfaces, activated: { ...surfaces.activated, activatedAbilities: abilities.filter((ability) =>
      !(ability.instructions ?? []).some((instruction) => (instruction.program ?? []).some((step) =>
        step.op === 'unlockDoor' && unlocked.has(step.door)))) } }
  }],
  // A Saga's final chapter as the card records it (unless its definition names one).
  ['sagaFinalChapter', (card, surfaces) => surfaces.rule?.sagaFinalChapter
    || !/\bSaga\b/i.test(card.type_line ?? '') ? surfaces
    : withSpell(surfaces, (spell) => ({ ...spell, sagaFinalChapter: card.sagaFinalChapter,
      ...(spell.readAheadFinalChapter ? { readAheadFinalChapter: card.sagaFinalChapter } : {}) }))],
  // Sculpting Steel: the copy carries the copied card's definitions.
  ['sculptingSteelCopied', (card, surfaces) => ({
    ...surfaces,
    ...(card.copiedCardRuleDefinition ? { rule: structuredClone(card.copiedCardRuleDefinition) } : {}),
    ...(card.copiedCardRuleStatics ? { ruleStatics: card.copiedCardRuleStatics } : {}),
    ...(Array.isArray(card.copiedCardLandRulesDefinitions)
      ? { land: structuredClone(card.copiedCardLandRulesDefinitions) } : {}),
  })],
  // P6.3C (CR 612.5): Exchange of Words — text box swapped while the enchantment remains on the battlefield.
  ['textBoxExchange', (card, surfaces) => {
    const snap = card.textBoxExchange?.snapshot
    if (!snap || typeof snap !== 'object') return surfaces
    const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
    if (card.textBoxExchange.targetExits !== undefined && card.textBoxExchange.targetExits !== exits) return surfaces
    return {
      ...surfaces,
      rule: structuredClone(snap.rule ?? {}),
      ruleStatics: [...(snap.ruleStatics ?? [])],
      activated: snap.activated ? structuredClone(snap.activated) : null,
      land: Array.isArray(snap.land) ? structuredClone(snap.land) : [null],
    }
  }],
  // P6.3C (CR 612.1-612.4): Text-changing effects (color word, basic land type, creature type).
  ['textChangeEffects', (card, surfaces) => {
    const changes = activeTextChangeEffects(card)
    if (changes.length === 0) return surfaces
    return {
      ...surfaces,
      rule: surfaces.rule ? applyTextChangesToDefinition(surfaces.rule, changes) : surfaces.rule,
      activated: surfaces.activated ? applyTextChangesToDefinition(surfaces.activated, changes) : surfaces.activated,
      land: Array.isArray(surfaces.land) ? applyTextChangesToDefinition(surfaces.land, changes) : surfaces.land,
      spell: surfaces.spell ? applyTextChangesToDefinition(surfaces.spell, changes) : surfaces.spell,
    }
  }],
  // Monument to Perfection, animated, loses all abilities.
  ['monumentToPerfectionAnimated', (card, surfaces) => ({ ...surfaces, rule: {}, ruleStatics: [], activated: null, land: [null] })],
  // The Irencrag transformed into Everflame, Heroes' Legacy: loses all other abilities and gains Equip {3} / +3/+3.
  ['irencragTransformed', (_card, surfaces) => ({
    ...surfaces,
    rule: {
      cardName: "Everflame, Heroes' Legacy",
      keywordAbilities: {
        equip: {
          keyword: 'Equip',
          sourceZone: 'battlefield',
          sorcerySpeed: true,
          manaCost: { generic: 3 },
          powerBonus: 3,
          toughnessBonus: 3,
        },
      },
    },
    ruleStatics: [],
    activated: null,
    land: [null],
  })],
  // Machine God's Effigy: the copy (looked up without its added line) has
  // "{T}: Add {U}." too.
  ['machineGodEffigyCopied', (card, surfaces) => withExtraActivatedAbilities(surfaces, [{
    kind: 'ruleSequence', manaCost: { generic: 0 }, tapCost: true, manaAbility: true, sacrificeSource: false,
    instructions: [addManaInstruction({ seatId: 'controller', color: 'blue', amount: 1 })],
  }])],
  // Imposter Mech: the copy (looked up without its added line) has Crew 3.
  ['imposterMechCopied', (card, surfaces) => ({ ...surfaces,
    textFacts: { ...(surfaces.textFacts ?? {}), crew: { amount: 3 } } })],
  // Chosen values: the activated getter fills the references to them.
  ['chosenCreatureType', null],
  ['chosenManaColor', null],
  ['imprintedCardColors', null],
  ['bestowPaid', (card, surfaces) => withSpell(surfaces, (spell) => ({ ...spell, aura: true }))],
  // Confession Dial and The Grim Captain's Locker let the card escape.
  ['confessionDialEscapePermission', (card, surfaces) => withSpell(surfaces, (spell) => ({
    ...spell,
    escapeCost: spell.escapeCost ?? parseFixedManaCost(card.mana_cost) ?? { generic: 0 },
    escapeExileCount: spell.escapeExileCount ?? 3,
    confessionDialEscapeCost: parseFixedManaCost(card.mana_cost) ?? { generic: 0 },
    confessionDialEscapeExileCount: 3,
  }))],
  ['grimCaptainEscapePermission', (card, surfaces) => withSpell(surfaces, (spell) => ({
    ...spell,
    escapeCost: spell.escapeCost ?? { generic: 3, black: 1 },
    escapeExileCount: spell.escapeExileCount ?? 4,
    grimCaptainEscapeCost: { generic: 3, black: 1 },
    grimCaptainEscapeExileCount: 4,
  }))],
])

// TF3 (round 29): the surfaces with the rule and activated abilities of the
// unlocked doors (`roomDoors`, generated/merge.mjs) added, lists concatenated.
function withUnlockedRoomDoors(surfaces, roomDoors, unlocked) {
  const doors = unlocked.map((door) => roomDoors[door]).filter(Boolean)
  if (doors.length === 0) return surfaces
  const joined = (parts) => parts.filter(Boolean).reduce((all, part) => {
    const next = { ...(all ?? {}) }
    for (const [key, value] of Object.entries(part)) next[key] = Array.isArray(value) && Array.isArray(next[key]) ? [...next[key], ...value] : value
    return next
  }, null)
  return { ...surfaces, rule: joined([surfaces.rule, ...doors.map((door) => door.rule)]),
    activated: joined([surfaces.activated, ...doors.map((door) => door.activated)]) }
}

const ACTIVE_INSTANCE_OVERLAYS = [...INSTANCE_OVERLAYS].filter(([, overlay]) => overlay !== null)

export function storedSurfaces(card) {
  if (!card || typeof card !== 'object' || typeof card.name !== 'string') return EMPTY_SURFACES
  const identity = definitionIdentity(card)
  // A card without stored surfaces has empty ones (its instance state can
  // still add to them).
  const whole = lookupSurfaces(identity, card.isToken === true) ?? EMPTY_SURFACES
  // TD1: a transformed permanent has its back face's abilities.
  const transformed = card.isTransformed === true && whole.back ? { ...whole.back, land: whole.land ?? [null] } : whole
  // TF3 (round 29): an authored Room has the abilities of its unlocked doors (709.5).
  let surfaces = Array.isArray(whole.roomDoors) ? withUnlockedRoomDoors(transformed, whole.roomDoors, getUnlockedRoomDoors(card)) : transformed
  for (let i = 0; i < ACTIVE_INSTANCE_OVERLAYS.length; i += 1) {
    const [field, overlay] = ACTIVE_INSTANCE_OVERLAYS[i]
    const value = card[field]
    if (!value) continue
    if (Array.isArray(value)) {
      if (value.length === 0) continue
    } else if (typeof value === 'object' && field !== 'counters' && field !== 'textBoxExchange') {
      if (Object.keys(value).length === 0) continue
    }
    surfaces = overlay(card, surfaces)
  }
  return surfaces
}

// The triggers of a card's printed text that aren't rule abilities (its stored
// `triggers` surface): `enter` and `artifactEnter` ({ instructions, targetKind? }),
// `movement` (the kinds of "put into a graveyard" trigger), `roomDoors` and
// `dungeonRooms` (by index), and `sacrificeFoodTreasure`.
export function textTriggersOf(card) {
  return storedCopy(storedSurfaces(card).triggers) ?? {}
}

// What keyword handling reads from a card's printed text (the stored
// `textFacts` surface): `championSubtype`, `partnerWith`, `gift`,
// `sagaFinalChapter`, `keywordCounts` (keywords printed more than once), `crew`,
// `suspend`, `craft`, and the abilities `grantsLandsTreasure` and
// `grantsLandsLuteMana` give lands.
export function textFactsOf(card) {
  return storedCopy(storedSurfaces(card).textFacts) ?? {}
}

export function extractChampionSubtype(card) {
  return storedSurfaces(card).textFacts?.championSubtype ?? null
}

export function extractPartnerWithName(card) {
  return storedSurfaces(card).textFacts?.partnerWith ?? null
}

export function extractGiftDefinition(card) {
  return hasKeyword(card, 'Gift') ? storedCopy(storedSurfaces(card).textFacts?.gift) ?? null : null
}

// A caller's copy of a stored surface (undefined stays undefined).
export function storedCopy(value) {
  return value === undefined ? undefined : structuredClone(value)
}

export function getCardLandRulesDefinitions(card) {
  return storedCopy(storedSurfaces(card).land)
}

// A transformed card's land rules are its back face's.
export function getCardLandRulesDefinition(card) {
  return storedCopy(storedSurfaces(card).land?.[card?.isTransformed === true ? 1 : 0] ?? null)
}

export function getCardSpellDefinition(card, roomDoorIndex = 0) {
  const stored = storedSurfaces(card)
  if (roomDoorIndex === 0) return storedCopy(stored.spell)
  return roomDoorIndex === 1 ? storedCopy(stored.spellDoor1 ?? null) : null
}

// A card's Equip ability in schema form.
export function getCardEquipAbility(card) {
  const equip = storedSurfaces(card).rule?.keywordAbilities?.equip
  return equip ? normalizeKeyword('equip', storedCopy(equip)) : null
}

// A card's spell in schema form.
export function getCardSpell(card, roomDoorIndex = 0) {
  return normalizeSpell(getCardSpellDefinition(card, roomDoorIndex))
}

export function getCardAdventureSpellDefinition(card, faceIndex) {
  return storedCopy(storedSurfaces(card).adventure?.[faceIndex] ?? null)
}
