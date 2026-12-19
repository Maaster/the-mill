import { isExiledWithEarlierObject } from '../engine/exile-and-escape-helpers.mjs'
import { getP65cInheritedActivatedAbilities } from '../engine/domains/layers-and-text.mjs'
import { seatHasTazriManaGrant } from '../engine/domains/choices-and-players.mjs'
import { getP65eInheritedActivatedAbilities } from '../engine/domains/zone-statics-and-locks.mjs'
import { getP63dInheritedActivatedAbilities } from '../engine/domains/ability-grants-and-emblems.mjs'
import { getP65aInheritedActivatedAbilities } from '../engine/domains/trigger-and-counter-statics.mjs'
import { getTopGraveyardCreatureForShapeshifter } from '../engine/domains/zone-and-target-rules.mjs'
import { deriveCardCharacteristics, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { normalizeCreatureType } from '../rules-mana/mana-restrictions.mjs'
import { collectInheritedLoyaltyAbilities } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { getAbilityStickerSpecsForCard } from '../engine/stickers.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { hasTappedAbilitySuppressor } from './card-rule-battlefield.mjs'
import { withManaAbility } from '../engine/mana-ability-helpers.mjs'
import { normalizeActivated, normalizeLand } from '../engine/card-definition.mjs'
import { createTokensProgram } from '../engine/common-programs.mjs'
import {
  addManaInstruction,
  cardHasRule,
  getCardEquipAbility,
  getCardLandRulesDefinition,
  getCardRuleDefinition,
  isPermanentActiveFaceUp,
  programInstruction,
  storedCopy,
  storedSurfaces,
  textFactsOf,
  withoutDuplicateActivatedAbilities,
} from './surfaces.mjs'
import { grantedAbilitiesOf } from './statics.mjs'

const END_TURN_PROGRAM = programInstruction([{ op: 'turnStructure', change: 'endTurn' }])
// Proliferate: choose any number of permanents and players with counters;
// each gets another counter of each kind it already has.
const PROLIFERATE_PROGRAM = programInstruction([
  { do: 'chooseObjects', chooser: 'you', from: { hasCounters: true }, min: 0, max: 100, bind: 'permanents',
    prompt: 'Proliferate: choose any number of permanents with counters.' },
  { op: 'proliferate', objects: { binding: 'permanents' } },
  { do: 'forEach', players: { set: 'all', where: { hasCounters: true } }, bind: 'counterPlayer', body: [
    { do: 'may', chooser: 'you', prompt: 'Proliferate: give {player} another counter of each kind they have?',
      promptPlayer: 'counterPlayer', yesLabel: 'Add the counters', noLabel: 'Skip',
      then: [{ op: 'proliferate', players: { binding: 'counterPlayer' } }] }] },
])

// The activated abilities the battlefield adds to a card's own (`printed`):
// a Mirran Safehouse's or Manascape Refractor's mirrored land abilities, and
// the abilities granted by Equipment, Bootleggers' Stash, Ichormoon,
// Agatha's Soul Cauldron and Resonating Lute.
function withBattlefieldActivatedAbilities(card, seats, printed, turnState) {
  const mirrorsGraveyardLands = cardHasRule(card, 'hasActivatedAbilitiesOfGraveyardLands', seats, turnState) === true
  const mirrorsBattlefieldLands = cardHasRule(card, 'hasActivatedAbilitiesOfBattlefieldLands', seats, turnState) === true
  const mirroredLandAbilities = mirrorsGraveyardLands || mirrorsBattlefieldLands
    ? seats.flatMap((seat) => [
      ...(mirrorsGraveyardLands ? seat.graveyardCards ?? [] : []),
      ...(mirrorsBattlefieldLands ? seat.battlefieldCards ?? [] : []),
    ].flatMap((landCard) => {
      if (!/\bLand\b/i.test(landCard.type_line ?? '')) return []
      const landDefinition = normalizeLand(getCardLandRulesDefinition(landCard))
      const abilities = [...(landDefinition?.activatedAbilities ?? [])]
      for (const manaProduction of landDefinition?.productions ?? []) {
        const production = manaProduction.produces
        if (!Array.isArray(production) || production.length === 0
          || manaProduction.cost
          || manaProduction.requiresSubtypes
          || manaProduction.requiresLandCount
          || manaProduction.activationCondition
          || manaProduction.sacrificeSource
          || manaProduction.lifeCost
          || manaProduction.spellRestriction
          || production.some((symbol) => !['W', 'U', 'B', 'R', 'G', 'C'].includes(symbol))) continue
        const colorNames = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
        const amounts = Object.fromEntries([...new Set(production)].map((symbol) =>
          [colorNames[symbol], production.filter((item) => item === symbol).length]))
        abilities.push({ kind: 'ruleSequence', manaCost: { generic: 0 },
          tapCost: manaProduction.tapCost !== false,
          manaAbility: true, sacrificeSource: false,
          instructions: Object.entries(amounts).map(([color, amount]) =>
            addManaInstruction({ seatId: 'controller', color, amount })) })
      }
      return abilities.map((ability) => mirrorsBattlefieldLands
        ? { ...ability, manaAsAnyColor: true }
        : ability)
    }))
    : []
  const definition = mirroredLandAbilities.length > 0
    ? { ...printed, activatedAbilities: withoutDuplicateActivatedAbilities([...(printed?.activatedAbilities ?? []), ...mirroredLandAbilities]) }
    : printed
  // P6.3C: Mairsil, the Pretender — has all activated abilities of cards you own in exile with cage counters (each once per turn).
  const mairsilOwner = cardHasRule(card, 'mairsilExileCageAbilities', seats, turnState) === true
    ? seats.find((seat) => (seat.battlefieldCards ?? []).some((permanent) => permanent.id === card?.id))
    : null
  // P6.5B: Robaran Mercenaries — has all activated abilities of all legendary creatures you control.
  const robaranController = cardHasRule(card, 'hasActivatedAbilitiesOfControlledLegendaryCreatures', seats, turnState) === true
    && card?.id
    ? seats.find((seat) => (seat.battlefieldCards ?? []).some((permanent) => permanent.id === card.id))
    : null
  const robaranAbilities = robaranController
    ? (robaranController.battlefieldCards ?? [])
      .filter((perm) => perm.id !== card.id)
      .flatMap((perm) => {
        const ch = deriveCardCharacteristics(perm, turnState?.continuousEffects ?? [], seats, turnState)
        if (!/\bCreature\b/i.test(String(ch?.typeLine ?? '')) || !/\bLegendary\b/i.test(String(ch?.typeLine ?? ''))) return []
        const storedPerm = storedSurfaces(perm)
        return structuredClone(storedPerm?.activated?.activatedAbilities ?? [])
      })
    : []
  // P6.4E: Myr Welder — has all activated abilities of all cards exiled with it.
  const myrWelderAbilities = cardHasRule(card, 'hasActivatedAbilitiesOfLinkedExiledCards', seats, turnState) === true
    && card?.id
    ? seats.flatMap((seat) => (seat.exileCards ?? [])
      .filter((exiled) => exiled.exiledWithCardId === card.id
        && !isExiledWithEarlierObject(exiled, card.id, card.battlefieldExits ?? 0))
      .flatMap((exiled) => structuredClone(storedSurfaces(exiled)?.activated?.activatedAbilities ?? [])))
    : []
  const mairsilCageAbilities = mairsilOwner
    ? (mairsilOwner.exileCards ?? [])
      .filter((exiled) => getCounterAmount(exiled, 'cage') > 0)
      .flatMap((exiled) => {
        const storedExiled = storedSurfaces(exiled)
        const list = storedExiled?.activated?.activatedAbilities ?? []
        return list.map((ability, idx) => ({
          ...structuredClone(ability),
          oncePerTurn: true,
          oncePerTurnKey: `mairsil:${exiled.id}:${idx}`,
          grantedByCageCardId: exiled.id,
        }))
      })
    : []
  const grantedActivatedAbilities = typeof card?.id === 'string'
    ? seats.flatMap((seat) => (seat.battlefieldCards ?? [])
      .filter((equipment) => equipment.attachedToCardId === card.id)
      .flatMap((equipment) => {
        const equipmentDefinition = getCardRuleDefinition(equipment)
        const attachmentProfile = equipmentDefinition?.attachmentProfile
          ?? getCardEquipAbility(equipment)?.attached
        return Array.isArray(attachmentProfile?.grantedActivatedAbilities)
          ? attachmentProfile.grantedActivatedAbilities.map((ability) => ({
            ...structuredClone(ability),
            grantedByEquipmentCardId: equipment.id,
          }))
          : []
      }))
    : []
  const landController = seats.find((seat) =>
    (seat.battlefieldCards ?? []).some((permanent) => permanent.id === card?.id))
  const bootleggersStashGrantsTreasure = /\bLand\b/i.test((card?.type_line ?? '').split('—', 1)[0])
    && landController?.battlefieldCards?.some((source) =>
      source.id !== card.id
        && textFactsOf(source).grantsLandsTreasure === true) === true
  // GA1: activated abilities statics grant this permanent.
  const staticGrantedActivatedAbilities = grantedAbilitiesOf(card, seats, turnState).flatMap((grant) =>
    grant.activatedAbilities.map((ability) => ({ ...structuredClone(ability), grantedByStaticCardId: grant.sourceCardId })))
  // P6.3D: dynamic ability inheritance (Hazel's Brewmaster, Marvin, Rex, Scheming Fence,
  // Sharkey, Idris, Koh, Skill Borrower, Havengul Lich, Necrotic Ooze, Grell Philosopher,
  // Locus of Enlightenment) + Torrent of Lava stack-granted ability.
  const p63dInheritedAbilities = getP63dInheritedActivatedAbilities(card, seats, turnState, {
    cardHasRule,
    hasLostAllAbilities,
    deriveCharacteristics: deriveCardCharacteristics,
    getStoredActivated: (sourceCard) => storedSurfaces(sourceCard)?.activated?.activatedAbilities ?? [],
    getLandRules: (landCard) => getCardLandRulesDefinition(landCard),
    normalizeLand,
    addManaInstruction,
  })
  const p65InheritedOpts = {
    cardHasRule,
    hasLostAllAbilities,
    deriveCharacteristics: deriveCardCharacteristics,
    getStoredActivated: (sourceCard) => storedSurfaces(sourceCard)?.activated?.activatedAbilities ?? [],
  }
  const p65cInheritedAbilities = getP65cInheritedActivatedAbilities(card, seats, turnState, p65InheritedOpts)
  const p65aInheritedAbilities = getP65aInheritedActivatedAbilities(card, seats, turnState, p65InheritedOpts)
  const p65eInheritedAbilities = getP65eInheritedActivatedAbilities(card, seats, turnState, {
    ...p65InheritedOpts,
    getLandRules: (landCard) => getCardLandRulesDefinition(landCard),
    normalizeLand,
    addManaInstruction,
  })
  // P6.5D (Tazri, Stalwart Survivor): each creature you control with another activated ability gets
  // "{T}: Add one mana of any of this creature's colors. Spend this mana only to activate an ability of a creature."
  const tazriGrantedAbilities = (() => {
    if (!landController || !seatHasTazriManaGrant(landController, seats, turnState, cardHasRule, hasLostAllAbilities)) return []
    const ch = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
    if (!/\bCreature\b/i.test(String(ch?.typeLine ?? card?.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0])) return []
    const existingOwn = storedSurfaces(card)?.activated?.activatedAbilities ?? []
    const hasAnotherActivated = existingOwn.length > 0
      || grantedActivatedAbilities.length > 0
      || staticGrantedActivatedAbilities.length > 0
      || robaranAbilities.length > 0
      || myrWelderAbilities.length > 0
      || mairsilCageAbilities.length > 0
      || p63dInheritedAbilities.length > 0
      || p65cInheritedAbilities.length > 0
      || p65aInheritedAbilities.length > 0
      || p65eInheritedAbilities.length > 0
    if (!hasAnotherActivated) return []
    const colorMap = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }
    const colorLabels = { white: 'White', blue: 'Blue', black: 'Black', red: 'Red', green: 'Green' }
    const cols = [...new Set((ch?.colors ?? card?.colors ?? []).map((c) => colorMap[String(c).toUpperCase()]).filter(Boolean))]
    if (cols.length === 0) return []
    const program = cols.length === 1
      ? [{ op: 'addMana', player: 'you', color: cols[0], amount: 1, spellRestriction: 'creature-ability' }]
      : [
          { do: 'chooseOption', chooser: 'you', bind: 'tazriManaColor', prompt: "Choose one of this creature's colors.",
            from: { values: cols.map((c) => ({ value: c, label: colorLabels[c] })) } },
          { op: 'addMana', player: 'you', colorFrom: 'tazriManaColor', amount: 1, spellRestriction: 'creature-ability' },
        ]
    return [{
      kind: 'ruleSequence',
      manaAbility: true,
      tapCost: true,
      manaCost: { generic: 0 },
      sacrificeSource: false,
      instructions: [{
        type: 'effectProgram',
        label: "Add one mana of any of this creature's colors. Spend this mana only to activate an ability of a creature.",
        program,
      }],
    }]
  })()
  const grantedAbilities = [
    ...robaranAbilities,
    ...myrWelderAbilities,
    ...grantedActivatedAbilities,
    ...staticGrantedActivatedAbilities,
    ...mairsilCageAbilities,
    ...p63dInheritedAbilities,
    ...p65cInheritedAbilities,
    ...p65aInheritedAbilities,
    ...p65eInheritedAbilities,
    ...tazriGrantedAbilities,
    ...(cardHasRule(card, 'copiesTopGraveyardCreatureText', seats, turnState) === true ? (() => {
      const top = getTopGraveyardCreatureForShapeshifter(card, seats)
      return top ? (storedSurfaces(top)?.activated?.activatedAbilities ?? []).map((ability) => structuredClone(ability)) : []
    })() : []),
    ...(bootleggersStashGrantsTreasure ? [{
      kind: 'ruleSequence',
      manaCost: { generic: 0 },
      tapCost: true,
      sacrificeSource: false,
      instructions: [createTokensProgram({ tokenName: 'Treasure', count: 1 })],
    }] : []),
  ]
  const planeswalkerController = seats.find((seat) =>
    (seat.battlefieldCards ?? []).some((permanent) => permanent.id === card?.id))
  if (/\bPlaneswalker\b/i.test(card?.type_line ?? '')
    && planeswalkerController?.battlefieldCards?.some((source) =>
      source.id !== card.id
      && cardHasRule(source, 'grantsIchormoonPlaneswalkerAbilities') === true)) {
    grantedAbilities.push({
      kind: 'ruleSequence',
      manaCost: { generic: 0 },
      tapCost: false,
      sacrificeSource: false,
      loyaltyCost: 0,
      sorcerySpeed: true,
      instructions: [structuredClone(PROLIFERATE_PROGRAM)],
    }, {
      kind: 'ruleSequence',
      manaCost: { generic: 0 },
      tapCost: false,
      sacrificeSource: false,
      loyaltyCost: -12,
      sorcerySpeed: true,
      instructions: [structuredClone(END_TURN_PROGRAM)],
    })
  }
  if (/\bPlaneswalker\b/i.test(card?.type_line ?? '')) {
    grantedAbilities.push(...collectInheritedLoyaltyAbilities(card, seats, turnState, getCardRuleDefinition, (other) =>
      storedCopy(storedSurfaces(other).activated)?.activatedAbilities ?? []))
  }
  const isCauldron = (permanent) => cardHasRule(permanent, 'grantsActivatedAbilitiesFromExiledCreatureCards', seats, turnState) === true
  const cauldronController = seats.find((seat) =>
    (seat.battlefieldCards ?? []).some((permanent) =>
      isCauldron(permanent)
      && permanent.id !== card?.id))
  const cauldronGrantsActivatedAbilities = cauldronController
    && cauldronController.battlefieldCards.some((permanent) =>
      permanent.id === card?.id && getCounterAmount(permanent, '+1/+1') > 0)
  if (cauldronGrantsActivatedAbilities) {
    const cauldronIds = cauldronController.battlefieldCards
      .filter(isCauldron)
      .map((permanent) => permanent.id)
    for (const exiledCard of cauldronController.exileCards ?? []) {
      if (!cauldronIds.includes(exiledCard.exiledWithCardId)
        || !/\bCreature\b/i.test(exiledCard.type_line ?? '')) continue
      const abilities = getCardActivatedAbilityDefinition(exiledCard, [], { includeSuppressed: true })?.activatedAbilities ?? []
      for (const ability of abilities) {
        grantedAbilities.push({
          ...structuredClone(ability),
          manaAsAnyColor: true,
          grantedByCauldronCardId: exiledCard.exiledWithCardId,
        })
      }
    }
  }
  // Resonating Lute: lands you control have "{T}: Add two mana of any one
  // color. Spend this mana only to cast instant and sorcery spells."
  const isLand = /\bLand\b/i.test((card?.type_line ?? '').split('—', 1)[0])
  if (isLand && landController && seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
    textFactsOf(permanent).grantsLandsLuteMana === true))) {
    grantedAbilities.push({
      kind: 'ruleSequence',
      manaCost: { generic: 0 },
      tapCost: true,
      sacrificeSource: false,
      manaAbility: true,
      manaChoice: 'color',
      instructions: [addManaInstruction({ seatId: 'controller', color: 'white', amount: 2,
        spellRestriction: 'instant-or-sorcery' })],
    })
  }
  // Stickers (#383): ability stickers on this permanent (or shared via Pin Collection / Clandestine Chameleon).
  for (const entry of getAbilityStickerSpecsForCard(card, seats, {
    includeSharedSources: true,
    cardHasRule: (perm, rule) => cardHasRule(perm, rule, seats, turnState),
  })) {
    if (Array.isArray(entry.spec?.activated)) {
      grantedAbilities.push(...entry.spec.activated)
    }
  }
  if (grantedAbilities.length === 0) return definition
  const mergedActivated = [
    ...(definition?.activatedAbilities ?? []),
    ...structuredClone(grantedAbilities),
  ]
  return {
    ...(definition ?? {}),
    activatedAbilities: robaranAbilities.length > 0 || myrWelderAbilities.length > 0
      ? withoutDuplicateActivatedAbilities(mergedActivated)
      : mergedActivated,
  }
}

// The stored printed abilities, plus what the battlefield adds or suppresses.
export function getCardActivatedAbilityDefinition(card, seats = [], { includeSuppressed = false, turnState } = {}) {
  if (!includeSuppressed && hasTappedAbilitySuppressor(card, seats)) return null
  if (card?.isPhasedOut === true) return null
  const isFaceDown = !isPermanentActiveFaceUp(card)
  const stored = isFaceDown ? null : storedSurfaces(card)
  const activated = isFaceDown ? null : storedCopy(stored.activated)
  return withBattlefieldActivatedAbilities(card, seats,
    !isFaceDown && hasReferences(stored.activated) ? fillInstanceReferences(card, activated) : activated, turnState)
}

// A card's activated abilities in schema form, with what the battlefield adds.
export function getCardActivatedAbilities(card, seats = [], options = {}) {
  const abilities = getCardActivatedAbilityDefinition(card, seats, options)?.activatedAbilities
  return Array.isArray(abilities) ? abilities.map((ability) => withManaAbility(normalizeActivated(ability))) : []
}

// References in an activated ability to a value the card instance holds,
// filled in as the definition is read (step C.2b.3): `{chosenCreatureType}`
// (also `:normalized`, for a mana restriction), `{chosenManaColor}`, and
// `{imprintedColors}` (the colors of the card it imprinted, as a list). An
// ability with a reference the card has no value for is absent ("no choice
// made yet").
const INSTANCE_REFERENCE = /\{(chosenCreatureType(?::normalized)?|chosenManaColor)\}/g
const IMPRINT_COLOR_NAMES = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', white: 'white',
  blue: 'blue', black: 'black', red: 'red', green: 'green' }
const UNFILLED = Symbol('unfilled')
const hasInstanceReferences = new WeakMap()

function instanceReference(card, name) {
  if (name === 'chosenCreatureType') {
    return typeof card?.chosenCreatureType === 'string' && card.chosenCreatureType ? card.chosenCreatureType : null
  }
  if (name === 'chosenCreatureType:normalized') return normalizeCreatureType(card?.chosenCreatureType)
  return ['white', 'blue', 'black', 'red', 'green'].includes(card?.chosenManaColor) ? card.chosenManaColor : null
}

function fillReferences(card, value) {
  if (value === '{imprintedColors}') {
    return [...new Set((card?.imprintedCardColors ?? []).map((color) => IMPRINT_COLOR_NAMES[color]).filter(Boolean))]
  }
  if (typeof value === 'string') {
    if (!value.includes('{')) return value
    let unfilled = false
    const filled = value.replace(INSTANCE_REFERENCE, (_, name) => {
      const reference = instanceReference(card, name)
      if (reference === null) unfilled = true
      return reference ?? ''
    })
    return unfilled ? UNFILLED : filled
  }
  if (Array.isArray(value)) {
    const filled = value.map((entry) => fillReferences(card, entry))
    return filled.includes(UNFILLED) ? UNFILLED : filled
  }
  if (value && typeof value === 'object') {
    const filled = Object.entries(value).map(([key, entry]) => [key, fillReferences(card, entry)])
    return filled.some(([, entry]) => entry === UNFILLED) ? UNFILLED : Object.fromEntries(filled)
  }
  return value
}

// Whether a (shared, stored) activated surface holds references; remembered.
function hasReferences(activated) {
  if (!activated || typeof activated !== 'object') return false
  let referenced = hasInstanceReferences.get(activated)
  if (referenced === undefined) {
    const text = JSON.stringify(activated)
    referenced = text.includes('{chosen') || text.includes('{imprintedColors}')
    hasInstanceReferences.set(activated, referenced)
  }
  return referenced
}

function fillInstanceReferences(card, activated) {
  const abilities = activated?.activatedAbilities
  if (!Array.isArray(abilities)) return activated
  return { ...activated, activatedAbilities: abilities.map((ability) => fillReferences(card, ability))
    .filter((ability) => ability !== UNFILLED) }
}
