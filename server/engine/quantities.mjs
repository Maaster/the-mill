// Quantity expressions and O(1) keyed handler dispatch.

import { dilemmasFacedThisTurn, countSpellsCastThisGame, countSpellsCastThisGameNamed, countPlayersDealtDamageBySpecThisTurn, damageDealtToCardBySpecThisTurn, getDamageEventsThisTurn } from './damage-history.mjs'
import { countTurnHistory } from './turn-history.mjs'
import { payableLife } from './spell-cast-helpers.mjs'

import { paidCardTypes, currentManaValue, printedManaCost } from './object-characteristics.mjs'
import { countCreaturesExiledUnderOpponentsControlThisTurn } from './domains/layers-and-text.mjs'
import {
  abilityResolutionCountThisTurn,
  countCreaturesDealtCombatDamageToPlayerThisTurn,
  countDistinctUnlockedRoomDoorNames,
  countUnlockedRoomDoors,
} from './domains/multiface-and-rooms.mjs'
import { permanentNamed, sourceCardOrLast } from './source-object.mjs'
import { cardsCycledNamed, cardsCycledThisTurn } from './cycling-and-designations.mjs'
import { getCounterAmount, getCounterProperty, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { OBJECT_FILTER, matchesObject, registerQuantities } from './filters.mjs'
import { cardsDrawnThisTurn } from './draw-replacements.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCardIntensity,
  isCreature,
} from '../rules-characteristics.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, SOURCE_REF, resolvePlayer, resolvePlayers, resolveSource } from './refs.mjs'
import { timesRegeneratedThisTurn } from './counter-helpers.mjs'
import { getBushidoTotal } from './domains/tokens-and-counters.mjs'
import {
  getArtifactDamageToSeatThisTurn,
  getMaxSingleDamageEventThisTurn,
  getPlayersWhoDiscardedThisTurnCount,
  getUntappedLandsAtTurnStart,
} from './domains/trigger-and-counter-statics.mjs'
import { arrayOf, integer, json, lazy, literal, object, optional, string, union } from './schema.mjs'
import { countSpellsCastThisTurn, manaSpentOnCard } from './cast-history.mjs'
import { manaSpentAmount, manaSpentOnSource, wasCastAsAnEarlierObject } from '../rules-mana/mana-spent.mjs'
import { guessOrPileCountThisTurn } from './domains/zone-and-target-rules.mjs'
import { countZoneMovesThisTurn } from './zone-move-history.mjs'
import { countDamageSourcesDealtDamageThisTurn } from './domains/choices-and-players.mjs'
import { creatureAttackCountThisTurn, getImprintedCardStat, getTotalToxicValue } from './domains/combat-runtime.mjs'
import {
  AGGREGATE_QUANTITY_HANDLERS,
  UNMATCHED,
  aggregateObjects,
  aggregateValue,
  cardAnywhere,
  characteristicsOf,
  evaluateAggregate,
  lastKnownInformation,
  leftSource,
  opponentContexts,
  powerNow,
  sourceObjectExits,
} from './aggregates.mjs'
import { CONDITION, CONDITION_SHAPE, evaluateCondition } from './conditions.mjs'
import { createBoardAndHistoryQuantityHandlers } from './quantity-board-and-history.mjs'

export { CONDITION, CONDITION_SHAPE, evaluateCondition }
export { AGGREGATE_QUANTITY_HANDLERS, aggregateObjects, aggregateValue, evaluateAggregate }

const COUNTER_TYPE = {
  kind: 'counterType',
  check(value, path) {
    return typeof value === 'string' && getCounterProperty(value) !== null
      ? null
      : `${path}: unsupported counter type`
  },
}

export const QUANTITY = lazy(() => QUANTITY_SHAPE)

registerQuantities({ shape: QUANTITY, evaluate: (ctx, quantity) => evaluateQuantity(ctx, quantity) })

const QUANTITY_SHAPE = union(
  integer({ min: -1000000, max: 1000000 }),
  object({ count: OBJECT_FILTER }),
  object({ distinctNames: OBJECT_FILTER }),
  object({ distinctTwoColorPairs: literal(true) }),
  object({ distinctCardTypes: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  object({ distinctColors: OBJECT_FILTER, includeSpellsCastBy: optional(PLAYER_REF) }),
  object({ distinctCreatureTypes: OBJECT_FILTER }),
  object({ notedCreatureTypes: object({ card: union(literal('source'), string({ maxLength: 64 })) }) }),
  object({ greatestCommanderManaValue: PLAYER_REF }),
  object({ linkedExileCount: literal(true) }),
  object({ linkedExileCount: object({ typeLineHas: string({ maxLength: 40 }) }) }),
  object({ linkedExileDistinctManaValues: literal(true) }),
  object({ craftedDistinctColors: literal(true) }),
  object({ abilityResolutionsThisTurn: literal(true) }),
  object({ colorCountOf: object({ card: literal('subject') }) }),
  object({ linkedExileWithKeyword: string({ maxLength: 40 }) }),
  object({ countPlayers: PLAYER_SET }),
  object({ playersWhoHaveLost: literal(true) }),
  object({ spellsCastThisGameNamed: object({ player: PLAYER_REF, name: string({ maxLength: 100 }) }) }),
  object({ spellsCastThisGame: object({ player: PLAYER_REF }) }),
  object({ handSize: PLAYER_REF }),
  object({ graveyardSize: PLAYER_REF }),
  object({ graveyardCardTypes: PLAYER_REF }),
  object({ graveyardCount: object({ players: PLAYER_SET, where: lazy(() => OBJECT_FILTER) }) }),
  object({ exileCount: object({ owners: PLAYER_SET, where: optional(lazy(() => OBJECT_FILTER)) }) }),
  object({ greatestPower: lazy(() => OBJECT_FILTER) }),
  object({ greatestGraveyardPower: object({ players: PLAYER_SET, where: optional(lazy(() => OBJECT_FILTER)) }) }),
  object({ totalPower: lazy(() => OBJECT_FILTER) }),
  object({ leastManaValue: lazy(() => OBJECT_FILTER) }),
  object({ leastToughness: lazy(() => OBJECT_FILTER) }),
  object({ aggregate: object({
    op: literal('greatest', 'least', 'total', 'distinct', 'count'),
    of: optional(literal('power', 'toughness', 'manaValue', 'counters', 'cardTypes', 'counterKinds', 'colors', 'permanentTypes')),
    counterType: optional(COUNTER_TYPE),
    zones: arrayOf(literal('battlefield', 'graveyard', 'library', 'hand', 'exile', 'stack'), { min: 1, max: 6 }),
    players: optional(PLAYER_SET),
    where: optional(lazy(() => OBJECT_FILTER)),
  }) }),
  object({ thisTurn: object({
    event: literal('entered', 'leftBattlefield', 'putIntoGraveyardFromBattlefield', 'putIntoGraveyard', 'exiled', 'sacrificed', 'drew', 'discarded', 'counterPut', 'castSpellFromHand', 'attacked', 'spellCounteredByOpponent', 'turnedFaceUp', 'librarySearched',
      'tappedLandForMana'),
    players: optional(PLAYER_SET),
    where: optional(lazy(() => OBJECT_FILTER)),
    counterType: optional(COUNTER_TYPE),
    from: optional(union(
      literal('battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside'),
      arrayOf(literal('battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside'), { min: 1, max: 6 }),
    )),
    notFrom: optional(literal('battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside')),
    putBy: optional(PLAYER_SET),
    mostByAPlayer: optional(literal(true)),
    sumPower: optional(literal(true)),
    created: optional(literal(true)),
    distinctCardTypes: optional(literal(true)),
  }) }),
  object({ zoneMovesThisTurn: object({
    event: literal('putIntoHandFromBattlefield', 'leftGraveyard', 'putIntoExile', 'putIntoLibrary'),
    players: optional(PLAYER_SET),
    where: optional(lazy(() => OBJECT_FILTER)),
    from: optional(union(
      literal('battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside'),
      arrayOf(literal('battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside'), { min: 1, max: 6 }),
    )),
  }) }),
  object({ divide: QUANTITY, by: integer({ min: 2, max: 100 }), round: literal('up', 'down') }),
  object({ diceResults: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }), parity: optional(literal('odd', 'even')), equals: optional(integer({ min: 1, max: 1000 })) }),
  object({ boundManaSymbols: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }), color: literal('W', 'U', 'B', 'R', 'G') }),
  object({ energy: PLAYER_REF }),
  object({ poison: PLAYER_REF }),
  object({ experience: PLAYER_REF }),
  object({ radCounters: PLAYER_SET }),
  object({ ringTempted: PLAYER_REF }),
  object({ unspentMana: PLAYER_REF, color: optional(literal('white', 'blue', 'black', 'red', 'green', 'colorless')) }),
  object({ amongOpponents: literal('most', 'least', 'sum'), of: QUANTITY }),
  object({ opponentsWhere: lazy(() => CONDITION) }),
  object({ resolvedThisTurn: literal(true) }),
  object({ payableGenericMana: object({ player: PLAYER_REF, max: QUANTITY }) }),
  object({ lastDieRoll: literal(true) }),
  object({ boundCardManaValue: string({ maxLength: 40 }) }),
  object({ cardsUntilType: object({ player: PLAYER_REF, type: string({ maxLength: 40 }) }) }),
  object({ recordedOnSource: literal('processorLifePaid', 'entryLifePaid', 'entryPower', 'entryToughness', 'entrySacrificedPower', 'entrySacrificedToughness') }),
  object({ totalCounters: lazy(() => OBJECT_FILTER) }),
  object({ countersAmongPlayersAndPermanents: literal(true) }),
  object({ powerOfTwo: lazy(() => QUANTITY) }),
  object({ boundCardsManaSymbols: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }), color: literal('W', 'U', 'B', 'R', 'G') }),
  object({ totalCountersOf: object({ type: string({ maxLength: 40 }), among: lazy(() => OBJECT_FILTER) }) }),
  object({ librarySize: PLAYER_REF }),
  object({ lifeTotal: PLAYER_REF }),
  object({ payableLife: PLAYER_REF }),
  object({ turnsTaken: PLAYER_REF }),
  object({ dilemmasFacedThisTurn: PLAYER_REF }),
  object({ diceRolledThisTurn: PLAYER_REF }),
  object({ lowestLifeTotal: literal(true) }),
  object({ smallestLibrarySize: literal(true) }),
  object({ highestLifeTotal: literal(true) }),
  object({ cardsDrawnThisTurn: PLAYER_REF }),
  object({ fewestControlledCount: lazy(() => OBJECT_FILTER) }),
  object({ fewestCardsInHand: literal(true) }),
  object({ mostCardsInHand: literal(true) }),
  object({ startingLifeTotal: PLAYER_REF }),
  object({ startingDeckSize: PLAYER_REF }),
  object({ playerCounters: object({ player: PLAYER_REF, counterType: string({ minLength: 1, maxLength: 40 }) }) }),
  object({ damageSourcesDealtDamageThisTurn: PLAYER_REF }),
  object({ damageDealtThisTurnTo: PLAYER_SET }),
  object({ damageDealtBySourceThisTurn: union(literal('any'), object({ to: PLAYER_SET })) }),
  object({ playersDealtDamageThisTurn: object({
    players: PLAYER_SET,
    combatOnly: optional(literal(true)),
    sourceIsSelf: optional(literal(true)),
    sourceSubtypes: optional(arrayOf(string({ maxLength: 40 }), { min: 1, max: 8 })),
    sourceOrSelf: optional(literal(true)),
  }) }),
  object({ noncombatDamageDealtToOpponentsThisTurn: literal(true) }),
  object({ noncombatDamageDealtByColorYouControlledThisTurn: literal('W', 'U', 'B', 'R', 'G') }),
  object({ unlockedRoomDoors: PLAYER_REF }),
  object({ unlockedRoomDoorNames: PLAYER_REF }),
  object({ creaturesDealtCombatDamageToPlayerThisTurn: PLAYER_REF }),
  object({ distinctManaValuesInExile: object({ owners: PLAYER_REF, counterType: optional(string({ maxLength: 40 })), nonland: optional(literal(true)) }) }),
  object({ boundColorsCount: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  object({ countersInExile: object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }), counterType: string({ maxLength: 40 }) }) }),
  object({ sourceRegeneratedThisTurn: literal(true) }),
  object({ damageDealtToSourceThisTurn: object({
    otherNamed: optional(string({ maxLength: 120 })),
    controlledBy: optional(PLAYER_SET),
    sameObject: optional(literal(true)),
  }) }),
  object({ votes: object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }),
    choice: string({ maxLength: 80 }) }) }),
  object({ speed: PLAYER_REF }),
  // Stickers (#383): unique vowels on a bound name sticker, sticker counts, and P&T sticker totals.
  object({ boundStickerUniqueVowels: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  object({ stickerCount: object({
    of: optional(literal('source', 'attached')),
    kind: optional(literal('any', 'name', 'ability', 'pt', 'art')),
    letter: optional(string({ maxLength: 1 })),
    startsWithBoundLetter: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    minLetters: optional(integer({ min: 0, max: 100 })),
    maxLetters: optional(integer({ min: 0, max: 100 })),
  }) }),
  object({ totalStickerPower: PLAYER_REF }),
  object({ totalStickerToughness: PLAYER_REF }),
  object({ artStickeredOwnedCount: PLAYER_REF }),
  // Attractions (#385): count of Attractions visited by a player this turn.
  object({ attractionsVisitedThisTurn: PLAYER_REF }),
  // #408: word, letter, and rules-text capital-letter quantities.
  object({ maxWordsInPermanentName: PLAYER_REF }),
  object({ wordsInNameOf: OBJECT_SET }),
  object({ wordsInEventSpellName: literal(true) }),
  object({ letterOccurrencesInName: object({
    objects: OBJECT_SET,
    boundLetter: optional(BINDING_NAME),
    sourceChosenLetter: optional(literal(true)),
    negate: optional(literal(true)),
  }) }),
  object({ letterOccurrencesInEventSpellName: object({
    sourceChosenLetter: literal(true),
  }) }),
  object({ capitalLettersInRulesText: object({
    objects: OBJECT_SET,
    negate: optional(literal(true)),
  }) }),
  object({ counters: COUNTER_TYPE, of: SOURCE_REF }),
  object({ cycledCardsNamed: string({ maxLength: 120 }) }),
  object({ powerOfSource: SOURCE_REF }),
  object({ toughnessOfSource: SOURCE_REF }),
  object({ damageMarkedOnSource: SOURCE_REF }),
  object({
    watcher: literal('spellsCastThisTurn', 'lifeLostThisTurn', 'playersWhoLostLifeThisTurn', 'creaturesDiedThisTurn',
      'lifeGainedThisTurn', 'attackersDeclaredThisTurn', 'playersAttackedThisCombat', 'playersDealtDamageThisTurn',
      'opponentsAttackedThisTurn', 'cardsCycledThisTurn', 'landPlaysThisTurn', 'untappedLandsAtTurnStart',
      'playersWhoDiscardedThisTurn', 'maxSingleDamageEventThisTurn', 'artifactDamageToSeatThisTurn',
      'creaturesYouControlNotOwned'),
    player: optional(PLAYER_REF),
    players: optional(PLAYER_SET),
    highest: optional(literal(true)),
    combat: optional(literal(true)),
  }),
  object({ activationsThisTurn: integer({ min: 0, max: 20 }) }),
  object({ spellsCastThisTurn: object({ players: optional(PLAYER_SET), where: optional(OBJECT_FILTER), fromHand: optional(literal(true)),
    from: optional(literal('hand', 'notHand')),
    otherThanSource: optional(literal(true)),
    totalManaValue: optional(literal(true)),
    greatestManaValue: optional(literal(true)),
    beforeCard: optional(union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) }))) }) }),
  object({ manaSpent: literal('total', 'colors', 'mostOfAColor', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'snow', 'treasure', 'cave', 'desert'),
    card: optional(union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) }))),
    stackObject: optional(string({ maxLength: 64 })) }),
  object({ spellColors: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })) }) }),
  object({ creatorCounters: string({ maxLength: 40 }) }),
  object({ greatestPowerAtCast: literal(true) }),
  object({ guessOrPileThisTurn: literal(true) }),
  object({ spellCastOrdinal: literal(true) }),
  object({ spellsCastLastTurn: literal('all', 'mostByAPlayer') }),
  object({ commanderCasts: PLAYER_REF }),
  object({ completedDungeons: PLAYER_REF }),
  object({ devoured: object({ subtype: optional(string({ maxLength: 40 })) }) }),
  object({ paidCostObjectCount: literal(true) }),
  object({ timesKicked: literal(true) }),
  object({ timesKickedOf: optional(json({ maxLength: 200000 })) }),
  object({ timesMutated: literal(true) }),
  object({ convokedCount: literal(true) }),
  object({ emergeSacrificedToughness: literal(true) }),
  object({ madnessXOr: integer({ min: 0, max: 99 }) }),
  object({ stackX: object({ max: integer({ min: 0, max: 1000000 }) }) }),
  object({ costTappedCreaturePower: literal(true) }),
  object({ sourceChosenNumber: literal(true) }),
  object({ sacrificed: literal('power', 'toughness', 'manaValue', 'redSymbols') }),
  object({ exiledForCost: literal('power', 'toughness', 'manaValue') }),
  object({ discardedForCost: literal('manaValue') }),
  object({ revealedForCost: literal('manaValue') }),
  object({ paidCostTotal: object({ kind: literal('sacrifice', 'discard', 'exilePermanent', 'exileFromGraveyard', 'exileFromHand',
    'tapUntapped', 'reveal', 'unattachEquipmentFromSource', 'returnToHand'),
    stat: literal('power', 'manaValue', 'count', 'cardTypes'), where: optional(OBJECT_FILTER) }) }),
  object({ chosenCostNumber: literal(true) }),
  object({ eventManaPaidColors: arrayOf(literal('white', 'blue', 'black', 'red', 'green', 'colorless'), { min: 1, max: 6 }) }),
  object({ repeatableCostCount: string({ maxLength: 24 }) }),
  object({ activationManaColorCount: literal(true) }),
  object({ activationTreasureManaSpent: literal(true) }),
  object({ eventDieResult: literal(true) }),
  object({ distinctManaCostsInGraveyard: object({ player: PLAYER_REF, where: optional(OBJECT_FILTER) }) }),
  object({ times: arrayOf(QUANTITY, { min: 2, max: 4 }) }),
  object({ sum: arrayOf(QUANTITY, { min: 2, max: 8 }) }),
  object({ minus: arrayOf(QUANTITY, { min: 2, max: 2 }) }),
  object({ min: arrayOf(QUANTITY, { min: 2, max: 4 }) }),
  object({ half: QUANTITY, round: literal('up', 'down') }),
  object({ atLeast: integer(), of: QUANTITY }),
  object({ if: lazy(() => CONDITION), then: QUANTITY, else: QUANTITY }),
  object({ damageSourcePower: object({ lastKnown: optional(integer({ min: 0, max: 10000 })) }) }),
  object({ damageSourceIntensity: literal(true) }),
  object({ damageSourceCounters: COUNTER_TYPE }),
  object({ powerOf: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })),
    lastKnown: optional(integer({ min: -1000, max: 10000 })) }) }),
  object({ toughnessOf: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })),
    lastKnown: optional(integer({ min: -1000, max: 10000 })) }) }),
  object({ totalToxicValueOf: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })) }) }),
  object({ imprintedCardStat: literal('power', 'toughness') }),
  object({ timesSubjectAttackedThisTurn: literal(true) }),
  object({ creaturesExiledUnderOpponentsThisTurn: literal(true) }),
  object({ subjectBushidoTotal: literal(true) }),
  object({ distinctPlaneswalkerTypes: PLAYER_REF }),
  object({ countersOf: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })),
    counters: optional(union(COUNTER_TYPE, literal('all'))),
    counterTypeFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })) }) }),
  object({ powerAboveBaseOf: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })) }) }),
  object({ spellsCastNamed: string({ maxLength: 120 }) }),
  object({ typeCountOf: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })) }) }),
  object({ attachedCreaturePower: literal(true) }),
  object({ crewedBy: string({ maxLength: 64 }) }),
  object({ boundNumber: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  object({ handCardsOfColor: object({ player: PLAYER_REF, colorFrom: string({ maxLength: 40,
    pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }) }),
  object({ devotion: literal('white', 'blue', 'black', 'red', 'green'), andColor: optional(literal('white', 'blue', 'black', 'red', 'green')), player: PLAYER_REF, symbolsOnly: optional(literal(true)), zone: optional(literal('graveyard')) }),
  object({ domain: PLAYER_REF }),
  object({ party: PLAYER_REF }),
  object({ largestCreatureTypeGroup: PLAYER_REF }),
  object({ boundAmount: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  object({
    boundCards: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }),
    where: optional(lazy(() => OBJECT_FILTER)),
    player: optional(PLAYER_REF),
    aggregate: optional(literal('greatestPower', 'sumPower', 'sumToughness', 'distinctOpponentControllers', 'sharingManaValue')),
  }),
  object({ manaValueOf: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })) }),
  object({ manaValueOfStackObject: string({ maxLength: 64 }) }),
  object({ manaSymbolsOfStackObject: string({ maxLength: 64 }), color: literal('W', 'U', 'B', 'R', 'G') }),
  object({ powerOfStackObject: string({ maxLength: 64 }) }),
  object({ cardCharacteristic: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })), characteristic: literal('power', 'toughness', 'manaValue', 'basePower') }) }),
  object({ boundManaValue: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }), greatest: optional(literal(true)) }),
  object({ listSize: arrayOf(string({ maxLength: 64 }), { max: 100 }) }),
)

function resolveCardSpecId(ctx, cardRef) {
  const bound = typeof cardRef === 'object' ? ctx.bindings?.[cardRef.binding] : undefined
  return cardRef === 'source' ? ctx.stackObject.sourceCardId
    : cardRef === 'subject' ? ctx.subject?.card?.id
    : typeof cardRef === 'object' ? (Array.isArray(bound) ? bound[0] : bound)?.cardId : cardRef
}

function evaluateSourceStat(ctx, ref, field) {
  const left = leftSource(ctx, ref, 'power')
  if (left !== undefined) return Math.max(0, left[field] ?? 0)
  const source = resolveSource(ctx, ref)
  const value = source ? Number(characteristicsOf(ctx, source)[field]) : 0
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

function evaluateCardStat(ctx, spec, field) {
  const cardId = resolveCardSpecId(ctx, spec.card)
  const permanent = permanentNamed(ctx, spec.card, cardId)
  // O6E: a card in a hand, graveyard or exile has its printed power or toughness ("gain life equal to that card's toughness").
  const offBattlefield = permanent ? undefined : ctx.seats.flatMap((seat) => [...(seat.handCards ?? []), ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])])
    .find((card) => card.id === cardId)
  const lastKnown = permanent ? undefined : spec.lastKnown ?? lastKnownInformation(ctx, cardId)?.[field]
  const value = permanent ? characteristicsOf(ctx, permanent)[field]
    : lastKnown !== undefined ? lastKnown : offBattlefield ? Number(offBattlefield[field]) : undefined
  return Number.isSafeInteger(value) ? value : 0
}

const WATCHER_HANDLERS = Object.freeze(Object.assign(Object.create(null), {
  cardsCycledThisTurn(ctx, quantity) {
    const seat = resolvePlayer(ctx, quantity.player ?? 'you')
    return seat ? cardsCycledThisTurn(ctx.turnState, seat.id) : 0
  },
  landPlaysThisTurn(ctx) {
    return Number.isSafeInteger(ctx.turnState?.landPlaysThisTurn) ? ctx.turnState.landPlaysThisTurn : 0
  },
  spellsCastThisTurn(ctx, quantity) {
    const seat = resolvePlayer(ctx, quantity.player ?? 'you')
    return seat ? ctx.turnState.spellCastCountsBySeatThisTurn?.[seat.id] ?? 0 : 0
  },
  lifeLostThisTurn(ctx, quantity) {
    // Without a player: the life all players lost this turn.
    const lost = ctx.turnState.lifeLostBySeatThisTurn ?? {}
    if (quantity.players !== undefined) {
      if (quantity.highest === true) return Math.max(0, ...resolvePlayers(ctx, quantity.players).map((seat) => lost[seat.id] ?? 0))
      return resolvePlayers(ctx, quantity.players).reduce((sum, seat) => sum + Math.max(0, lost[seat.id] ?? 0), 0)
    }
    if (quantity.player !== undefined) {
      const seat = resolvePlayer(ctx, quantity.player)
      return seat ? Math.max(0, lost[seat.id] ?? 0) : 0
    }
    return ctx.turnState.lifeLostTotalThisTurn ?? 0
  },
  lifeGainedThisTurn(ctx, quantity) {
    const seat = resolvePlayer(ctx, quantity.player ?? 'you')
    return seat ? Math.max(0, ctx.turnState.lifeGainedBySeatThisTurn?.[seat.id] ?? 0) : 0
  },
  untappedLandsAtTurnStart(ctx, quantity) {
    const seat = resolvePlayer(ctx, quantity.player ?? 'you')
    return seat ? getUntappedLandsAtTurnStart(ctx.seats, ctx.turnState, seat.id) : 0
  },
  playersWhoDiscardedThisTurn(ctx) {
    return getPlayersWhoDiscardedThisTurnCount(ctx.turnState)
  },
  maxSingleDamageEventThisTurn(ctx) {
    return getMaxSingleDamageEventThisTurn(ctx.turnState)
  },
  artifactDamageToSeatThisTurn(ctx, quantity) {
    const seat = resolvePlayer(ctx, quantity.player ?? 'you')
    return seat ? getArtifactDamageToSeatThisTurn(ctx.turnState, seat.id) : 0
  },
  creaturesYouControlNotOwned(ctx, quantity) {
    const seat = resolvePlayer(ctx, quantity.player ?? 'you')
    if (!seat) return 0
    return (seat.battlefieldCards ?? []).filter((p) => {
      if ((p.ownerSeatId ?? seat.id) === seat.id) return false
      const chars = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return isCreature(p, chars)
    }).length
  },
  attackersDeclaredThisTurn(ctx, quantity) {
    if (quantity.players !== undefined) {
      const seatIds = new Set(resolvePlayers(ctx, quantity.players).map((seat) => seat.id))
      return (ctx.turnState.attackedCreatureEntriesThisTurn ?? []).filter((entry) => seatIds.has(entry.seatId)).length
    }
    const seat = resolvePlayer(ctx, quantity.player ?? 'you')
    return seat ? (ctx.turnState.attackedCreatureEntriesThisTurn ?? []).filter((entry) => entry.seatId === seat.id).length : 0
  },
  playersAttackedThisCombat(ctx, quantity) {
    const seats = quantity.players !== undefined ? resolvePlayers(ctx, quantity.players) : [resolvePlayer(ctx, quantity.player ?? 'you')]
    const own = new Set(seats.flatMap((seat) => seat?.battlefieldCards ?? []).map((card) => card.id))
    return new Set((ctx.turnState.attackers ?? []).filter((attack) => own.has(attack.cardId) && !attack.defenderCardId
      && Number.isSafeInteger(attack.defenderSeatId)).map((attack) => attack.defenderSeatId)).size
  },
  creaturesDiedThisTurn(ctx, quantity) {
    const inFlight = (ctx.events ?? []).filter((e) =>
      e?.type === 'creature-died'
      || (e?.type === 'permanent-sacrificed' && /\bCreature\b/i.test(String(e.typeLine ?? e.cardSnapshot?.type_line ?? ''))
        && (e.destination === undefined || e.destination === 'graveyard' || (e.destination === 'ceases to exist' && e.isToken === true))))
    if (quantity.player !== undefined) {
      const seat = resolvePlayer(ctx, quantity.player)
      if (!seat) return 0
      const hist = (ctx.turnState.turnHistory?.entries ?? []).filter((entry) =>
        entry?.event === 'putIntoGraveyardFromBattlefield'
        && entry.seatId === seat.id
        && (entry.types ?? []).includes('Creature')).length
      return hist + inFlight.filter((e) => e.seatId === seat.id).length
    }
    return (Number.isSafeInteger(ctx.turnState.creaturesDiedThisTurn) ? ctx.turnState.creaturesDiedThisTurn : 0) + inFlight.length
  },
  playersDealtDamageThisTurn(ctx, quantity) {
    const damagedSeats = new Set((quantity.combat === true ? ctx.turnState.combatDamagedSeatIdsThisTurn : ctx.turnState.damagedSeatIdsThisTurn) ?? [])
    if (quantity.players !== undefined) return resolvePlayers(ctx, quantity.players).filter((seat) => damagedSeats.has(seat?.id)).length
    return damagedSeats.size
  },
  opponentsAttackedThisTurn(ctx, quantity) {
    const seat = resolvePlayer(ctx, quantity.player ?? 'you')
    const rec = ctx.turnState.attackedOpponentsThisTurn
    if (!seat || rec?.turnNumber !== ctx.turnState.turnNumber) return 0
    return Array.isArray(rec.bySeat?.[seat.id]) ? rec.bySeat[seat.id].length : 0
  },
  playersWhoLostLifeThisTurn(ctx, quantity) {
    const lostSeats = new Set(ctx.turnState.lifeLostSeatIdsThisTurn ?? [])
    if (quantity.players !== undefined) return resolvePlayers(ctx, quantity.players).filter((seat) => lostSeats.has(seat?.id)).length
    return lostSeats.size
  },
}))

export const QUANTITY_HANDLERS = Object.freeze(Object.assign(Object.create(null), AGGREGATE_QUANTITY_HANDLERS, {
  abilityResolutionsThisTurn(ctx, quantity) {
    return quantity.abilityResolutionsThisTurn === true ? abilityResolutionCountThisTurn(ctx.turnState, ctx.stackObject) : UNMATCHED
  },
  spellsCastThisGame(ctx, quantity) {
    if (!quantity.spellsCastThisGame) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.spellsCastThisGame.player)
    return seat ? countSpellsCastThisGame(ctx.turnState, seat.id) : 0
  },
  spellsCastThisGameNamed(ctx, quantity) {
    if (!quantity.spellsCastThisGameNamed) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.spellsCastThisGameNamed.player)
    return seat ? countSpellsCastThisGameNamed(ctx.turnState, seat.id, quantity.spellsCastThisGameNamed.name) : 0
  },
  diceResults(ctx, quantity) {
    if (quantity.diceResults === undefined) return UNMATCHED
    const results = ctx.bindings?.[quantity.diceResults]?.results
    return (Array.isArray(results) ? results : []).filter((value) => Number.isSafeInteger(value)
      && (quantity.parity === undefined || (value % 2 === 1) === (quantity.parity === 'odd'))
      && (quantity.equals === undefined || value === quantity.equals)).length
  },
  unspentMana(ctx, quantity) {
    if (quantity.unspentMana === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.unspentMana)
    const sum = (pool) => Object.entries(pool ?? {}).filter(([color]) => quantity.color === undefined || color === quantity.color)
      .reduce((total, [, amount]) => total + (Number.isSafeInteger(amount) && amount > 0 ? amount : 0), 0)
    // B29: mana with a spending restriction is unspent mana too (its own pools, engine/restricted-mana-pool.mjs).
    return sum(seat?.manaCounters) + Object.values(seat?.restrictedManaCounters ?? {}).reduce((total, pool) => total + sum(pool), 0)
  },
  radCounters(ctx, quantity) {
    if (quantity.radCounters === undefined) return UNMATCHED
    return resolvePlayers(ctx, quantity.radCounters).reduce((total, seat) => total + (Number.isSafeInteger(seat.radCounters) ? Math.max(0, seat.radCounters) : 0), 0)
  },
  ringTempted(ctx, quantity) {
    if (quantity.ringTempted === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.ringTempted)
    const level = Number.isSafeInteger(seat?.id) ? ctx.turnState?.ringLevelsBySeatId?.[seat.id] : 0
    return Number.isSafeInteger(level) ? Math.max(0, level) : 0
  },
  experience(ctx, quantity) {
    if (quantity.experience === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.experience)
    return Number.isSafeInteger(seat?.experienceCounters) ? Math.max(0, seat.experienceCounters) : 0
  },
  poison(ctx, quantity) {
    if (quantity.poison === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.poison)
    return Number.isSafeInteger(seat?.poisonCounters) ? Math.max(0, seat.poisonCounters) : 0
  },
  amongOpponents(ctx, quantity) {
    if (quantity.amongOpponents === undefined) return UNMATCHED
    const values = opponentContexts(ctx).map((opponentCtx) => evaluateQuantity(opponentCtx, quantity.of))
    return values.length === 0 ? 0 : quantity.amongOpponents === 'most' ? Math.max(...values)
      : quantity.amongOpponents === 'sum' ? values.reduce((total, value) => total + value, 0) : Math.min(...values)
  },
  opponentsWhere(ctx, quantity) {
    if (quantity.opponentsWhere === undefined) return UNMATCHED
    return opponentContexts(ctx).filter((opponentCtx) => evaluateCondition(opponentCtx, quantity.opponentsWhere)).length
  },
  resolvedThisTurn(ctx, quantity) {
    return quantity.resolvedThisTurn !== undefined ? (ctx.stackObject?.resolutionNumberThisTurn ?? 0) : UNMATCHED
  },
  energy(ctx, quantity) {
    if (quantity.energy === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.energy)
    return Number.isSafeInteger(seat?.energyCounters) ? Math.max(0, seat.energyCounters) : 0
  },
  payableGenericMana(ctx, quantity) {
    if (quantity.payableGenericMana === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.payableGenericMana.player)
    const max = Math.min(999, evaluateQuantity(ctx, quantity.payableGenericMana.max))
    let available = 0
    while (seat && available < max && getManaPayment(seat, { generic: available + 1 }, undefined, false, false, ctx.seats)) available += 1
    return available
  },
  lastDieRoll(ctx, quantity) {
    if (quantity.lastDieRoll !== true) return UNMATCHED
    const result = [...(ctx.events ?? [])].reverse().find((event) => event.type === 'dice-rolled')?.result
    return Number.isSafeInteger(result) ? result : 0
  },
  recordedOnSource(ctx, quantity) {
    if (quantity.recordedOnSource === undefined) return UNMATCHED
    const value = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card?.[quantity.recordedOnSource]
    return Number.isSafeInteger(value) ? value : 0
  },
  powerOfTwo(ctx, quantity) {
    if (quantity.powerOfTwo === undefined) return UNMATCHED
    const exponent = evaluateQuantity(ctx, quantity.powerOfTwo)
    return Number.isSafeInteger(exponent) && exponent > 0 ? 2 ** Math.min(30, exponent) : 1
  },
  payableLife(ctx, quantity) {
    return quantity.payableLife ? payableLife(ctx.seats, ctx.turnState, resolvePlayer(ctx, quantity.payableLife)) : UNMATCHED
  },
  lifeTotal(ctx, quantity) {
    return quantity.lifeTotal ? (resolvePlayer(ctx, quantity.lifeTotal)?.lifeTotal ?? 0) : UNMATCHED
  },
  turnsTaken(ctx, quantity) {
    if (quantity.turnsTaken === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.turnsTaken)
    if (!seat) return 0
    const recorded = ctx.turnState.turnsTakenBySeatId?.[seat.id]
    if (Number.isSafeInteger(recorded) && recorded >= 0) return recorded
    const liveCount = Math.max(1, ctx.seats.filter((candidate) => !candidate.isEliminated && candidate.resumeToken).length)
    const turnNumber = Number.isSafeInteger(ctx.turnState.turnNumber) && ctx.turnState.turnNumber >= 1 ? ctx.turnState.turnNumber : 1
    return Math.ceil(turnNumber / liveCount)
  },
  dilemmasFacedThisTurn(ctx, quantity) {
    if (quantity.dilemmasFacedThisTurn === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.dilemmasFacedThisTurn)
    return seat ? dilemmasFacedThisTurn(ctx.turnState, seat.id) : 0
  },
  diceRolledThisTurn(ctx, quantity) {
    if (quantity.diceRolledThisTurn === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.diceRolledThisTurn)
    return seat ? (ctx.turnState.diceRolledThisTurnBySeatId?.[seat.id] ?? 0) : 0
  },
  cardsDrawnThisTurn(ctx, quantity) {
    if (!quantity.cardsDrawnThisTurn) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.cardsDrawnThisTurn)
    return seat ? cardsDrawnThisTurn(ctx.turnState, seat.id) : 0
  },
  votes(ctx, quantity) {
    if (!quantity.votes) return UNMATCHED
    const votes = ctx.bindings?.[quantity.votes.binding]?.votes
    return Array.isArray(votes) ? votes.filter((vote) => vote?.choice === quantity.votes.choice).length : 0
  },
  damageDealtThisTurnTo(ctx, quantity) {
    if (quantity.damageDealtThisTurnTo === undefined) return UNMATCHED
    return resolvePlayers(ctx, quantity.damageDealtThisTurnTo).reduce((sum, seat) =>
      sum + Math.max(0, Number(ctx.turnState?.damageDealtToSeatsThisTurn?.[seat.id]) || 0), 0)
  },
  damageDealtBySourceThisTurn(ctx, quantity) {
    if (quantity.damageDealtBySourceThisTurn === undefined) return UNMATCHED
    const sourceId = ctx.stackObject?.sourceCardId
    if (typeof sourceId !== 'string' || ctx.turnState?.sourceDamageTrackingTurnNumber !== ctx.turnState?.turnNumber) return 0
    if (quantity.damageDealtBySourceThisTurn === 'any') {
      return Math.max(0, Number(ctx.turnState?.damageDealtBySourceThisTurn?.[sourceId]) || 0)
    }
    const perSeat = ctx.turnState?.damageDealtBySourceToSeatThisTurn?.[sourceId] ?? {}
    return resolvePlayers(ctx, quantity.damageDealtBySourceThisTurn.to)
      .reduce((sum, seat) => sum + Math.max(0, Number(perSeat[seat.id]) || 0), 0)
  },
  playersDealtDamageThisTurn(ctx, quantity) {
    if (quantity.playersDealtDamageThisTurn === undefined) return UNMATCHED
    const q = quantity.playersDealtDamageThisTurn
    const seatIds = resolvePlayers(ctx, q.players).map((seat) => seat.id)
    const sourceId = ctx.stackObject?.sourceCardId
    const spec = {
      ...(q.combatOnly ? { combatOnly: true } : {}),
      ...(q.sourceOrSelf && q.sourceSubtypes
        ? { sourceAnyOf: [{ sourceCardId: sourceId }, { sourceSubtypes: q.sourceSubtypes }] }
        : {
          ...(q.sourceIsSelf ? { sourceCardId: sourceId } : {}),
          ...(q.sourceSubtypes ? { sourceSubtypes: q.sourceSubtypes } : {}),
        }),
    }
    return countPlayersDealtDamageBySpecThisTurn(ctx.turnState, seatIds, spec)
  },
  noncombatDamageDealtToOpponentsThisTurn(ctx, quantity) {
    if (quantity.noncombatDamageDealtToOpponentsThisTurn !== true) return UNMATCHED
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const oppIds = new Set(ctx.seats.filter((s) => s.id !== controllerSeatId && !s.isEliminated).map((s) => s.id))
    let total = 0
    for (const entry of getDamageEventsThisTurn(ctx.turnState)) {
      if (!entry.combatDamage && Number.isSafeInteger(entry.targetSeatId) && oppIds.has(entry.targetSeatId)) {
        total += entry.amount
      }
    }
    return total
  },
  noncombatDamageDealtByColorYouControlledThisTurn(ctx, quantity) {
    if (quantity.noncombatDamageDealtByColorYouControlledThisTurn === undefined) return UNMATCHED
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const color = quantity.noncombatDamageDealtByColorYouControlledThisTurn
    let total = 0
    for (const entry of getDamageEventsThisTurn(ctx.turnState)) {
      if (!entry.combatDamage && entry.sourceControllerSeatId === controllerSeatId
        && Array.isArray(entry.sourceColors) && entry.sourceColors.includes(color)) {
        total += entry.amount
      }
    }
    return total
  },
  unlockedRoomDoors(ctx, quantity) {
    if (quantity.unlockedRoomDoors === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.unlockedRoomDoors)
    return seat ? countUnlockedRoomDoors(ctx.seats, seat.id) : 0
  },
  unlockedRoomDoorNames(ctx, quantity) {
    if (quantity.unlockedRoomDoorNames === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.unlockedRoomDoorNames)
    return seat ? countDistinctUnlockedRoomDoorNames(ctx.seats, seat.id) : 0
  },
  creaturesDealtCombatDamageToPlayerThisTurn(ctx, quantity) {
    if (quantity.creaturesDealtCombatDamageToPlayerThisTurn === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.creaturesDealtCombatDamageToPlayerThisTurn)
    return seat ? countCreaturesDealtCombatDamageToPlayerThisTurn(ctx.turnState, seat.id) : 0
  },
  sourceRegeneratedThisTurn(ctx, quantity) {
    // RV46: a source that left is read as it last existed (608.2h), not as the object its card became.
    return quantity.sourceRegeneratedThisTurn === true ? timesRegeneratedThisTurn(ctx.turnState, sourceCardOrLast(ctx)) : UNMATCHED
  },
  damageDealtToSourceThisTurn(ctx, quantity) {
    if (quantity.damageDealtToSourceThisTurn === undefined) return UNMATCHED
    const q = quantity.damageDealtToSourceThisTurn
    const sourceId = ctx.stackObject?.sourceCardId
    if (typeof sourceId !== 'string') return 0
    if (q.controlledBy !== undefined) {
      return resolvePlayers(ctx, q.controlledBy).reduce((sum, seat) =>
        sum + damageDealtToCardBySpecThisTurn(ctx.turnState, sourceId, { sourceControllerSeatId: seat.id }), 0)
    }
    return damageDealtToCardBySpecThisTurn(ctx.turnState, sourceId, {
      ...(q.otherNamed ? { sourceName: q.otherNamed, excludeCardId: sourceId } : {}),
      ...(q.sameObject === true ? { targetExits: sourceObjectExits(ctx, sourceId) } : {}),
    })
  },
  startingLifeTotal(ctx, quantity) {
    if (!quantity.startingLifeTotal) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.startingLifeTotal)
    return seat ? seat.startingLifeTotal ?? 40 : 0
  },
  playerCounters(ctx, quantity) {
    if (!quantity.playerCounters) return UNMATCHED
    const ref = quantity.playerCounters.player
    let seat = resolvePlayer(ctx, ref)
    if (!seat && ref && typeof ref === 'object') {
      const seatId = Number.isSafeInteger(ref.seat) ? ref.seat
        : (typeof ref.binding === 'string' ? ctx.bindings?.[ref.binding]?.seatId : undefined)
      if (Number.isSafeInteger(seatId)) seat = (ctx.seats ?? []).find((s) => s.id === seatId) ?? null
    }
    return seat ? getCounterAmount(seat, quantity.playerCounters.counterType) : 0
  },
  damageSourcesDealtDamageThisTurn(ctx, quantity) {
    if (!quantity.damageSourcesDealtDamageThisTurn) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.damageSourcesDealtDamageThisTurn)
    return seat ? countDamageSourcesDealtDamageThisTurn(ctx.turnState, seat.id) : 0
  },
  speed(ctx, quantity) {
    if (!quantity.speed) return UNMATCHED
    const speed = resolvePlayer(ctx, quantity.speed)?.speed
    return Number.isSafeInteger(speed) ? speed : 0
  },
  counters(ctx, quantity) {
    return quantity.counters
      ? getCounterAmount(leftSource(ctx, quantity.of, 'counters') ?? resolveSource(ctx, quantity.of), quantity.counters)
      : UNMATCHED
  },
  powerOfSource(ctx, quantity) {
    return quantity.powerOfSource ? evaluateSourceStat(ctx, quantity.powerOfSource, 'power') : UNMATCHED
  },
  toughnessOfSource(ctx, quantity) {
    return quantity.toughnessOfSource ? evaluateSourceStat(ctx, quantity.toughnessOfSource, 'toughness') : UNMATCHED
  },
  damageMarkedOnSource(ctx, quantity) {
    if (!quantity.damageMarkedOnSource) return UNMATCHED
    // O19 / RV37S: a creature that has left the battlefield reads both marked damage and wither/infect/regenerated/umbra-cleared damage dealt this turn.
    const card = resolveSource(ctx, quantity.damageMarkedOnSource)
      ?? (quantity.damageMarkedOnSource.lookup === 'battlefieldOrSnapshot'
        ? lastKnownInformation(ctx, quantity.damageMarkedOnSource.card ?? ctx.stackObject?.sourceCardId)?.card : undefined)
    const marked = Number.isFinite(Number(card?.damageMarked)) ? Math.max(0, Number(card.damageMarked)) : 0
    const nonMarked = card?.nonMarkedDamageTurnNumber === ctx.turnState?.turnNumber && Number.isFinite(Number(card?.nonMarkedDamageThisTurn))
      ? Math.max(0, Number(card.nonMarkedDamageThisTurn)) : 0
    return marked + nonMarked
  },
  timesMutated(ctx, quantity) {
    if (!quantity.timesMutated) return UNMATCHED
    const mutated = (findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
      ?? lastKnownInformation(ctx, ctx.stackObject?.sourceCardId)?.card)?.mutatedCount
    return Number.isSafeInteger(mutated) ? mutated : 0
  },
  convokedCount(ctx, quantity) {
    if (!quantity.convokedCount) return UNMATCHED
    const source = ctx.stackObject?.cardSnapshot ?? ctx.stackObject?.sourceCard ?? findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
    if (Array.isArray(ctx.stackObject?.convokeTappedSnapshots)) return ctx.stackObject.convokeTappedSnapshots.length
    return Number.isSafeInteger(source?.castConvokeCount) ? source.castConvokeCount
      : (Array.isArray(ctx.stackObject?.convokeTappedCardIds) ? ctx.stackObject.convokeTappedCardIds.length : 0)
  },
  emergeSacrificedToughness(ctx, quantity) {
    if (!quantity.emergeSacrificedToughness) return UNMATCHED
    return Number.isSafeInteger(ctx.stackObject?.emergeSacrificedToughness) ? ctx.stackObject.emergeSacrificedToughness : 0
  },
  madnessXOr(ctx, quantity) {
    if (quantity.madnessXOr === undefined) return UNMATCHED
    const paid = ctx.stackObject?.paidOptionalCosts ?? ctx.stackObject?.cardSnapshot?.paidOptionalCosts
    const isMadness = ctx.stackObject?.sourceZone === 'madness' || (Array.isArray(paid) && paid.includes('madness'))
    if (isMadness) {
      const x = ctx.stackObject?.xValue ?? ctx.stackObject?.cardSnapshot?.spellXValue
      return Number.isSafeInteger(x) && x >= 0 ? x : 0
    }
    return quantity.madnessXOr
  },
  timesKickedOf(ctx, quantity) {
    if (quantity.timesKicked) return UNMATCHED
    const snapshot = quantity.timesKickedOf
    const card = snapshot?.cardSnapshot
    const paid = new Set([...(Array.isArray(snapshot?.paidOptionalCosts) ? snapshot.paidOptionalCosts : []),
      ...(Array.isArray(card?.paidOptionalCosts) ? card.paidOptionalCosts : [])].filter((id) => typeof id === 'string' && /^kicker/i.test(id)))
    // The casting rules also record a plain 'kicker' beside the named kicker costs of a card with two ('kickerA', 'kickerB').
    if (paid.size > 1) paid.delete('kicker')
    const multikicks = Number.isSafeInteger(card?.multikickerCount) && card.multikickerCount > 0 ? card.multikickerCount : 0
    return paid.size + multikicks + (card?.kickerPaid === true && paid.size === 0 ? 1 : 0)
  },
  timesKicked(ctx, quantity) {
    if (!quantity.timesKicked) return UNMATCHED
    const { stackObject } = ctx
    const kicked = (stackObject?.kind === 'spell' ? stackObject.cardSnapshot : findBattlefieldCard(ctx.seats, stackObject?.sourceCardId)?.card
      ?? stackObject?.cardSnapshot)?.multikickerCount
      ?? lastKnownInformation(ctx, stackObject?.sourceCardId)?.card?.multikickerCount
    return Number.isSafeInteger(kicked) ? kicked : 0
  },
  activationsThisTurn(ctx, quantity) {
    if (quantity.activationsThisTurn === undefined) return UNMATCHED
    // The count engine/activation-restrictions.mjs keeps (`activationCountsByIndex`).
    const record = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card?.activationCountsByIndex?.[quantity.activationsThisTurn]
    return record?.turnNumber === ctx.turnState.turnNumber && Number.isSafeInteger(record.count) ? record.count : 0
  },
  creatorCounters(ctx, quantity) {
    if (quantity.creatorCounters === undefined) return UNMATCHED
    const sourceId = ctx.subject?.card?.id ?? ctx.stackObject?.sourceCardId
    const source = ctx.subject?.card ?? (typeof sourceId === 'string' ? findBattlefieldCard(ctx.seats, sourceId)?.card : null)
    if (!source || typeof source.createdByCardId !== 'string') return 0
    const creator = findBattlefieldCard(ctx.seats, source.createdByCardId)?.card
    if (!creator) return 0
    if (Number.isSafeInteger(source.createdByExits) && (creator.battlefieldExits ?? 0) !== source.createdByExits) return 0
    return getCounterAmount(creator, quantity.creatorCounters)
  },
  greatestPowerAtCast(ctx, quantity) {
    if (quantity.greatestPowerAtCast !== true) return UNMATCHED
    const val = ctx.stackObject?.greatestPowerAtCast ?? ctx.stackObject?.cardSnapshot?.greatestPowerAtCast
    return Number.isSafeInteger(val) ? val : 0
  },
  guessOrPileThisTurn(ctx, quantity) {
    return quantity.guessOrPileThisTurn === true ? guessOrPileCountThisTurn(ctx.turnState) : UNMATCHED
  },
  creaturesExiledUnderOpponentsThisTurn(ctx, quantity) {
    if (quantity.creaturesExiledUnderOpponentsThisTurn !== true) return UNMATCHED
    return countCreaturesExiledUnderOpponentsControlThisTurn(ctx.seats, ctx.turnState, ctx.stackObject?.controllerSeatId, ctx.events)
  },
  spellsCastThisTurn(ctx, quantity) {
    return quantity.spellsCastThisTurn ? countSpellsCastThisTurn(ctx, quantity.spellsCastThisTurn) : UNMATCHED
  },
  manaSpent(ctx, quantity) {
    if (!quantity.manaSpent) return UNMATCHED
    const spellItem = quantity.stackObject === undefined ? null : (ctx.turnState.stack ?? []).find((entry) => entry.id === quantity.stackObject)
    if (quantity.stackObject !== undefined) return manaSpentAmount(spellItem ? manaSpentOnCard(ctx.turnState, spellItem.sourceCardId) : null, quantity.manaSpent)
    const record = quantity.card === undefined ? manaSpentOnSource(ctx.stackObject, resolveSource(ctx, {}))
        // "When you cast this spell": the source is the spell itself.
        // RV46S: a permanent that was cast, left and came back wasn't cast (400.7), also once it left again.
        ?? (findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId) || ctx.stackObject?.kind !== 'triggeredAbility'
          || wasCastAsAnEarlierObject(resolveSource(ctx, { lookup: 'battlefieldOrSnapshot' })) ? null
          : manaSpentOnCard(ctx.turnState, ctx.stackObject.sourceCardId))
      : manaSpentOnCard(ctx.turnState, typeof quantity.card === 'string' ? quantity.card : [ctx.bindings?.[quantity.card.binding]].flat()[0]?.cardId)
    return manaSpentAmount(record, quantity.manaSpent)
  },
  spellColors(ctx, quantity) {
    if (!quantity.spellColors) return UNMATCHED
    const reference = quantity.spellColors.card
    const cardId = typeof reference === 'string' ? reference : [ctx.bindings?.[reference.binding]].flat()[0]?.cardId
    const entry = (ctx.turnState?.spellsCastThisTurn ?? []).findLast((item) => item.cardId === cardId)
    return new Set(entry?.colors ?? []).size
  },
}, createBoardAndHistoryQuantityHandlers({ WATCHER_HANDLERS, evaluateCardStat, evaluateQuantity, resolveCardSpecId })))

export function evaluateQuantity(ctx, quantity) {
  if (typeof quantity === 'number') return quantity
  if (quantity && typeof quantity === 'object') {
    for (const key in quantity) {
      if (!Object.hasOwn(quantity, key)) continue
      const handler = QUANTITY_HANDLERS[key]
      if (handler === undefined) continue
      const result = handler(ctx, quantity)
      if (result !== UNMATCHED) return result
    }
  }
  throw new Error('Unsupported quantity expression.')
}

// --- Merged from counted-targets.mjs ---
// UX1: a counted number of targets, "up to X target ..." where X is a quantity:
// a target declaration's `maxTargetsCount` (beside `maxTargets`, the most it can
// ever be). X is fixed when the targets are chosen (601.2c, 603.3d, 602.2b): as
// a spell is cast (its announced X is known), as a triggered ability is put on
// the stack (the event's amounts are filled in the instruction's fields, read
// with { slot }, and its bindings with { boundNumber }), as an ability is
// activated (before its costs are paid, so "the number of verse counters on this
// enchantment" counts them before it is sacrificed). Then the program runs once
// for each target chosen; steps that must happen once stay outside it.
export const COUNTED_TARGETS = QUANTITY

// The instruction's slot fields ({ slot: 'amount', else: 0 }) filled in.
function withCountedTargetSlots(quantity, instruction) {
  if (Array.isArray(quantity)) return quantity.map((entry) => withCountedTargetSlots(entry, instruction))
  if (!quantity || typeof quantity !== 'object') return quantity
  if (typeof quantity.slot === 'string' && Object.keys(quantity).every((key) => key === 'slot' || key === 'else')) {
    const value = instruction?.[quantity.slot]
    return Number.isSafeInteger(value) ? value : Number.isSafeInteger(quantity.else) ? quantity.else : 0
  }
  return Object.fromEntries(Object.entries(quantity).map(([key, value]) => [key, withCountedTargetSlots(value, instruction)]))
}

// The number of targets the declaration allows now, at most its `maxTargets`.
export function countedTargetLimit(seats, turnState, stackObject, instruction, declaration) {
  const max = Number.isSafeInteger(declaration?.maxTargets) ? declaration.maxTargets : 0
  if (declaration?.maxTargetsCount === undefined) return max
  const bindings = instruction?.bindings && typeof instruction.bindings === 'object' && !Array.isArray(instruction.bindings)
    ? structuredClone(instruction.bindings) : {}
  const value = evaluateQuantity({ seats, turnState, stackObject, bindings, subject: null },
    withCountedTargetSlots(declaration.maxTargetsCount, instruction))
  return Number.isSafeInteger(value) ? Math.max(0, Math.min(max, value)) : 0
}

// A6C: the total amount to divide among targets when `divideAmount` is either a
// fixed integer or a quantity evaluated as targets are chosen (CR 601.2d).
export function resolveDivideAmount(seats, turnState, stackObject, instruction, declaration) {
  const spec = declaration?.divideAmount
  if (spec === undefined) return undefined
  if (spec === 'X') return Number.isSafeInteger(stackObject?.xValue) && stackObject.xValue >= 0 ? stackObject.xValue : 0
  if (Number.isSafeInteger(spec)) return Math.max(0, spec)
  if (!spec || typeof spec !== 'object') return 0
  const bindings = instruction?.bindings && typeof instruction.bindings === 'object' && !Array.isArray(instruction.bindings)
    ? structuredClone(instruction.bindings) : {}
  const value = evaluateQuantity({ seats, turnState, stackObject, bindings, subject: null },
    withCountedTargetSlots(spec, instruction))
  return Number.isSafeInteger(value) ? Math.max(0, Math.min(999, value)) : 0
}

// --- Merged from mana-bundle.mjs ---
// B4: "Add X mana in any combination of colors, where X is <a quantity>": the
// count of a mana ability's `manaBundle` choice (rules-stack checks the chosen
// colors against it). `choiceCount` is a number, 'x' (the announced X), or
// { quantity } read for the activating player and the ability's source as it is activated.
export function manaBundleCount(seats, turnState, seatId, card, choiceCount, xValue) {
  if (choiceCount === 'x') return xValue
  if (choiceCount && typeof choiceCount === 'object' && choiceCount.quantity !== undefined) {
    return evaluateQuantity({ seats, turnState, events: [], bindings: {}, subject: null,
      stackObject: { controllerSeatId: seatId, sourceCardId: card?.id, ...(Number.isSafeInteger(xValue) ? { xValue } : {}) } }, choiceCount.quantity)
  }
  return choiceCount
}
