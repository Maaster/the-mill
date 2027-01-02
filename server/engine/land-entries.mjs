// RV45 (614.1c, 614.12): how a land that isn't played enters: put onto the battlefield by an effect (from a hand, library, graveyard
// or exile, or as a token copy). playLand applies the same replacement effects itself, with the choices the player sent.
//
// `applyLandEntries` handles the entry events of one simultaneous entry (one operation of a program; a legacy effect's events as
// they are queued): whether the land enters tapped, and its counters. What the land's controller decides as it enters (pay life,
// reveal a card, a color, a type, the lands it costs) is asked by `landEntrySteps`, with the other entry choices (rules-stack
// startEntryChoices); until then the land is tapped if it would be without the payment.
import { deriveCardCharacteristics, getLandRulesDefinition } from '../rules-characteristics.mjs'
import { doesOrbOfDreamsApply, entersTappedByStatic, getCardLandRulesDefinition } from '../card-rules.mjs'
import { getLandEntryTapped, hasSubtype, isLand } from '../rules-mana.mjs'
import { findPlayerEffects } from '../rules-state/player-effects.mjs'
import { getCounterProperty } from '../rules-state/rules-counters.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { startSeatEngines } from '../rules-state.mjs'
import { normalizeLand } from './card-definition.mjs'
import { counterAddedEvent } from './counter-helpers.mjs'
import { enteringPermanentLostEntryAbilities } from './entering-characteristics.mjs'
import { matchesObject } from './filters.mjs'
import { payableLife } from './spell-cast-helpers.mjs'
import { isPlayedLand } from './damage-history.mjs'

function controllerSeatOf(seats, card, controllerSeatId = null) {
  if (Number.isSafeInteger(controllerSeatId)) {
    return seats.find((seat) => seat.id === controllerSeatId) ?? null
  }
  return seats.find((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card?.id)) ?? null
}

// B9 (CR 614.12, 616.1): Whether a turn-scoped or until-your-next-turn `permanentsEnterTapped` player effect makes `card` enter tapped.
export function entersTappedByPlayerEffect(seats, turnState, card, controllerSeatId = null) {
  if (!turnState || !card) return false
  const controller = controllerSeatOf(seats, card, controllerSeatId)
  if (!controller) return false
  const effects = findPlayerEffects(turnState, 'permanentsEnterTapped', controller.id)
  if (effects.length === 0) return false
  return effects.some((effect) => {
    if (!effect.spells) return true
    return matchesObject(
      {
        seats,
        turnState,
        bindings: {},
        subject: null,
        stackObject: {
          controllerSeatId: effect.controllerSeatId ?? controller.id,
          sourceCardId: effect.sourceCardId,
        },
      },
      card,
      controller,
      effect.spells,
    )
  })
}

// Whether an active `entersUntapped` static ability makes `card` enter untapped (Spelunking, Archelos, etc., CR 614.12).
export function entersUntappedByStatic(seats, turnState, card, enteringIds = new Set([card?.id]), controllerSeatId = null) {
  if (!turnState || !card) return false
  const effects = (turnState.continuousEffects ?? []).filter((effect) =>
    effect.operation?.type !== 'entersUntapped'
    || !enteringIds.has(effect.sourceCardId))
  if (!effects.some((effect) => effect.operation?.type === 'entersUntapped')) return false
  const alreadyOnBattlefield = seats.some((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card.id))
  if (alreadyOnBattlefield) {
    return deriveCardCharacteristics(card, effects, seats, turnState).entersUntapped === true
  }
  if (!Number.isSafeInteger(controllerSeatId)) return false
  const virtualSeats = seats.map((seat) => (seat.id === controllerSeatId
    ? { ...seat, battlefieldCards: [...(seat.battlefieldCards ?? []), card] }
    : seat))
  return deriveCardCharacteristics(card, effects, virtualSeats, turnState).entersUntapped === true
}

// The entry events already handled, with the choice about entering untapped that is still open ('payLife', 'reveal' or 'rad').
const handledEntries = new WeakMap()
const askedLandEntries = new WeakSet()

const isFaceDown = (card) => card.isMorphedFaceDown === true || card.isDisguisedFaceDown === true
  || card.isCloakedFaceDown === true || card.isManifestedFaceDown === true

const OPEN_CHOICES = { payLifeOrTapped: 'payLife', revealOrTapped: 'reveal', mayEnterTappedForRadCounters: 'rad' }
const COUNTER_FIELDS = { chargeCounters: 'charge', depletionCounters: 'depletion', miningCounters: 'mining', shieldCounters: 'shield' }

export function placeLandCounters(seats, turnState, seat, card, entry, events) {
  const counters = [...Object.entries(COUNTER_FIELDS).map(([field, type]) => [type, entry?.[field]]), ...Object.entries(entry?.counters ?? {})]
  for (const [type, amount] of counters) {
    const property = getCounterProperty(type)
    if (!property || !Number.isSafeInteger(amount) || amount < 1) continue
    const placed = replacedCounterAmount(seats, turnState, seat, card, type, amount).amount
    if (placed <= 0) continue
    card[property] = Math.min(999, placed)
    events.push(counterAddedEvent({ cardId: card.id, seatId: seat.id, counterType: type, amount: placed }, seat.id))
  }
}

export function applyLandEntries(seats, turnState, events) {
  if (!turnState) return
  const entries = events.filter((event) => event?.type === 'permanent-entered' && typeof event.cardId === 'string'
    && event.wasCast !== true && !handledEntries.has(event))
  if (entries.length === 0) return
  const together = new Set(entries.map((event) => event.cardId))
  // Lands that enter together don't see each other (614.12): the conditions are read without them.
  let before
  for (const event of entries) {
    handledEntries.set(event, null)
    const seat = seats.find((item) => (item.battlefieldCards ?? []).some((card) => card.id === event.cardId))
    const card = seat?.battlefieldCards.find((item) => item.id === event.cardId)
    if (!card || isFaceDown(card) || !isLand(card) || isPlayedLand(card)
      || events.some((item) => item?.type === 'land-played' && item.playedByEffect !== true && item.cardId === card.id)) continue
    const definition = getLandRulesDefinition(card)
    if (!definition) continue
    before ??= seats.map((item) => ({ ...item, battlefieldCards: (item.battlefieldCards ?? []).filter((other) => !together.has(other.id)) }))
    // CR 614.12 & CR 305.7: pre-existing Blood Moon / Harbinger / Magus / Blood Sun / Alpine Moon suppresses printed land ETB replacements.
    if (enteringPermanentLostEntryAbilities(before, turnState, card, seat.id, { enteringIds: together })) continue
    if (card.rotation !== 90) {
      const tapped = getLandEntryTapped(before, seat.id, card, undefined, undefined, undefined, undefined, undefined, turnState)
      const choice = tapped === null ? OPEN_CHOICES[definition.entry?.kind] : undefined
      if (choice) handledEntries.set(event, choice)
      if (tapped === true || choice && choice !== 'rad') {
        card.rotation = 90
        event.enteredTapped = true
      }
    }
    placeLandCounters(seats, turnState, seat, card, definition.entry, events)
    if (normalizeLand(definition).onEntry?.startsEngines === true) startSeatEngines(seat)
  }
}

const COLORS = ['white', 'blue', 'black', 'red', 'green']
const BASIC_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
const option = (value) => ({ value, label: value[0].toUpperCase() + value.slice(1) })

// The lands a land costs as it would enter: how many, and which ones.
const SACRIFICES = {
  sacrificeTwoUntappedLands: { count: 2, where: { types: ['Land'], tapped: false }, label: 'two untapped lands' },
  sacrificeUntappedMountain: { count: 1, where: { subtype: 'Mountain', tapped: false }, label: 'an untapped Mountain' },
  sacrificeUntappedIsland: { count: 1, where: { subtype: 'Island', tapped: false }, label: 'an untapped Island' },
  sacrificeForest: { count: 1, where: { subtype: 'Forest' }, label: 'a Forest' },
  sacrificePlains: { count: 1, where: { subtype: 'Plains' }, label: 'a Plains' },
  sacrificeSwamp: { count: 1, where: { subtype: 'Swamp' }, label: 'a Swamp' },
}

// T2-B2: Vesuva (`copyLandFromBattlefield`) and Echoing Deeps (`copyLandFromGraveyard`) entering without being played (614.1c, 707.9).
export function landCopyChoiceSteps(seats, turnState, found, event, bind) {
  const { card, seat } = found
  if (!isLand(card) || isFaceDown(card) || isPlayedLand(card)) return null
  if (turnState && enteringPermanentLostEntryAbilities(seats, turnState, card, seat?.id, { enteringIds: new Set([card.id, ...(event.enteredWith ?? [])]) })) {
    return null
  }
  const kind = (getLandRulesDefinition(card) ?? getCardLandRulesDefinition(card))?.entry?.kind
  if (kind !== 'copyLandFromBattlefield' && kind !== 'copyLandFromGraveyard') return null
  const name = String(card.name ?? 'This land').slice(0, 120)
  if (kind === 'copyLandFromBattlefield') {
    const exclude = [card.id, ...(event.enteredWith ?? [])]
    const candidates = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .filter((item) => !exclude.includes(item.id) && isLand(item))
    if (candidates.length === 0) return null
    return [
      { do: 'chooseObjects', chooser: 'you', bind, min: 0, max: 1,
        prompt: `${name}: you may have it enter tapped as a copy of any land on the battlefield.`,
        from: { types: ['Land'], excludeCard: exclude } },
      { do: 'if', condition: { bound: bind }, then: [
        { op: 'mark', mark: 'landEntersAsCopy', data: { enteringCardId: card.id, binding: bind, zone: 'battlefield' } },
      ] },
    ]
  }
  const candidates = seats.flatMap((seat) => seat.graveyardCards ?? [])
    .filter((item) => item.id !== card.id && isLand(item))
  if (candidates.length === 0) return null
  return [
    { do: 'chooseObjects', chooser: 'you', bind, min: 0, max: 1,
      prompt: `${name}: you may have it enter tapped as a copy of any land card in a graveyard.`,
      from: { cards: { zones: [{ zone: 'graveyard', where: { types: ['Land'] } }] } } },
    { do: 'if', condition: { bound: bind }, then: [
      { op: 'mark', mark: 'landEntersAsCopy', data: { enteringCardId: card.id, binding: bind, zone: 'graveyard' } },
    ] },
  ]
}

export function markLandEntryAsked(event) {
  if (event && typeof event === 'object') askedLandEntries.add(event)
}

// The program steps that ask what the controller (`found.seat`) of a land that entered decides. `bind` is the prefix of the bindings.
export function landEntrySteps(seats, turnState, found, event, bind) {
  const { card, seat } = found
  if (askedLandEntries.has(event) || !handledEntries.has(event) || !isLand(card) || isFaceDown(card) || isPlayedLand(card)) return []
  const coEnteringIds = [card.id, ...(event.enteredWith ?? [])]
  if (turnState && enteringPermanentLostEntryAbilities(seats, turnState, card, seat.id, { enteringIds: new Set(coEnteringIds) })) return []
  const definition = getLandRulesDefinition(card)
  if (!definition) return []
  const { onEntry = {} } = normalizeLand(definition)
  const name = String(card.name ?? 'This land').slice(0, 120)
  const steps = []
  for (const [field, { count, where, label }] of Object.entries(SACRIFICES)) {
    if (onEntry[field] !== true) continue
    const filter = { ...where, controller: 'you', canBeSacrificed: true, excludeCard: coEnteringIds }
    const eligibleCount = (seat.battlefieldCards ?? []).filter((perm) =>
      matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: seat.id, sourceCardId: card.id } }, perm, seat, filter)).length
    // CR 614.1a & CR 609.3: mandatory sacrifice-replacement lands must sacrifice `count` eligible lands when enough exist,
    // and cannot sacrifice co-entering lands (CR 614.12).
    if (eligibleCount < count) {
      steps.push({ op: 'mark', mark: 'landEntryNotPaid', card: card.id })
    } else {
      steps.push({ do: 'chooseObjects', chooser: 'you', bind: `${bind}cost`, min: count, max: count,
        prompt: `${name}: sacrifice ${label}.`, from: filter },
      { op: 'sacrifice', objects: { binding: `${bind}cost` } })
    }
  }
  // Another effect that has it enter tapped makes paying pointless.
  const choice = card.rotation === 90 && (doesOrbOfDreamsApply(seats, card.id) || entersTappedByStatic(seats, turnState, card)
    || entersTappedByPlayerEffect(seats, turnState, card)) ? null : handledEntries.get(event)
  const untap = { op: 'mark', mark: 'landEntersUntapped', card: card.id }
  if (choice === 'payLife' && card.rotation === 90 && payableLife(seats, turnState, seat) >= definition.entry.amount) {
    steps.push({ do: 'may', chooser: 'you', prompt: `${name}: pay ${definition.entry.amount} life? If you don't, it enters tapped.`,
      yesLabel: `Pay ${definition.entry.amount} life`, noLabel: 'It enters tapped',
      then: [{ op: 'loseLife', players: 'you', amount: definition.entry.amount }, untap] })
  }
  if (choice === 'reveal' && card.rotation === 90) {
    const eligible = (seat.handCards ?? []).filter((item) => definition.entry.subtypes.some((subtype) => hasSubtype(item, subtype, seats, turnState)))
    // "You may behold a Dragon": a permanent that could be chosen instead needs no reveal.
    const beheld = definition.entry.optionalBehold === true && definition.entry.controlSubtype !== undefined && seat.battlefieldCards.some((item) =>
      item.id !== card.id && !item.isFlipped && hasSubtype(item, definition.entry.controlSubtype, seats, turnState))
    if (beheld) steps.push(untap)
    else if (eligible.length > 0) {
      steps.push({ do: 'chooseObjects', chooser: 'you', bind: `${bind}shown`, min: 0, max: 1,
        prompt: `${name}: you may reveal one of these cards from your hand. If you don't, it enters tapped.`,
        from: { cards: { player: 'you', zones: [{ zone: 'hand', where: { cardIds: eligible.map((item) => item.id) } }] } } },
      { do: 'if', condition: { bound: `${bind}shown` }, then: [{ op: 'recordCardsRevealed', player: 'you', cardsFrom: `${bind}shown` }, untap] })
    }
  }
  if (choice === 'rad') {
    steps.push({ do: 'may', chooser: 'you', prompt: `${name}: have it enter tapped and get ${definition.entry.amount} rad counters?`,
      yesLabel: 'Enter tapped', noLabel: 'Enter untapped', then: [{ op: 'mark', mark: 'landEntersTappedForRad', card: card.id, data: { amount: definition.entry.amount } }] })
  }
  if (onEntry.chooseColor === true) {
    steps.push({ do: 'chooseOption', chooser: 'you', bind: `${bind}color`, alwaysAsk: true, prompt: `${name}: choose a color.`,
      from: { values: COLORS.filter((color) => color !== onEntry.chooseColorExcluding).map(option) } },
    { op: 'recordEntryChoice', field: 'chosenManaColor', from: `${bind}color`, card: card.id })
  }
  if (onEntry.chooseCreatureType === true) {
    steps.push(Array.isArray(onEntry.chooseCreatureTypeOptions)
      ? { do: 'chooseOption', chooser: 'you', bind: `${bind}type`, alwaysAsk: true, prompt: `${name}: choose a creature type.`,
        from: { values: onEntry.chooseCreatureTypeOptions.map((value) => ({ value, label: value })) } }
      : { do: 'chooseName', chooser: 'you', nameKind: 'creatureType', bind: `${bind}type`, prompt: `${name}: choose a creature type.` },
    { op: 'recordEntryChoice', field: 'chosenCreatureType', from: `${bind}type`, card: card.id })
  }
  if (onEntry.chooseBasicLandType === true) {
    steps.push({ do: 'chooseOption', chooser: 'you', bind: `${bind}basic`, alwaysAsk: true, prompt: `${name}: choose a basic land type.`,
      from: { values: BASIC_TYPES.map(option) } },
    { op: 'mark', mark: 'landBasicTypeChosen', card: card.id, data: { binding: `${bind}basic` } })
  }
  return steps
}
