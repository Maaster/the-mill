// Extended quantity handlers for server/engine/quantities.mjs.

import { deriveCardCharacteristics, findBattlefieldCard, getCardIntensity, isCreature } from '../rules-characteristics.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { cardAnywhere, characteristicsOf, lastKnownInformation, powerNow, UNMATCHED } from './aggregates.mjs'
import { evaluateCondition } from './conditions.mjs'
import { cardsCycledNamed } from './cycling-and-designations.mjs'
import { creatureAttackCountThisTurn, getImprintedCardStat, getTotalToxicValue } from './domains/combat-runtime.mjs'
import { getBushidoTotal } from './domains/tokens-and-counters.mjs'
import { matchesObject } from './filters.mjs'
import { currentManaValue, paidCardTypes, printedManaCost } from './object-characteristics.mjs'
import { resolveObjects, resolvePlayer } from './refs.mjs'
import { permanentNamed, sourceCardOrLast } from './source-object.mjs'
import { countLetterOccurrences, countStickerLetters, getCardStickers, isCardStickered } from './stickers.mjs'
import { countAttractionsVisitedThisTurn } from './attractions.mjs'
import { countTurnHistory } from './turn-history.mjs'
import { countZoneMovesThisTurn } from './zone-move-history.mjs'

export function createBoardAndHistoryQuantityHandlers({ WATCHER_HANDLERS, evaluateCardStat, evaluateQuantity, resolveCardSpecId }) {
  return {
  spellCastOrdinal(ctx, quantity) {
    if (!quantity.spellCastOrdinal) return UNMATCHED
    const sourceId = ctx.stackObject?.sourceCardId
    const entries = ctx.turnState?.spellsCastThisTurn ?? []
    const own = entries.findLast((item) => item.cardId === sourceId)
    return own ? entries.filter((item) => item.seatId === own.seatId).indexOf(own) + 1 : 0
  },
  spellsCastLastTurn(ctx, quantity) {
    if (!quantity.spellsCastLastTurn) return UNMATCHED
    const counts = Object.values(ctx.turnState.previousTurnSpellCastCountsBySeatId ?? {})
    return quantity.spellsCastLastTurn === 'all' ? counts.reduce((sum, count) => sum + count, 0) : Math.max(0, ...counts)
  },
  devoured(ctx, quantity) {
    if (!quantity.devoured) return UNMATCHED
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card ?? ctx.stackObject?.cardSnapshot
    const lines = Array.isArray(source?.devouredTypeLines) ? source.devouredTypeLines : []
    const subtype = quantity.devoured.subtype
    return subtype === undefined ? lines.length
      : lines.filter((line) => new RegExp(`(?:^|[\\s—])${subtype}(?:$|[\\s,])`).test(String(line).split('—')[1] ?? '')).length
  },
  completedDungeons(ctx, quantity) {
    if (!quantity.completedDungeons) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.completedDungeons)
    return Array.isArray(seat?.completedDungeonNames) ? seat.completedDungeonNames.length : 0
  },
  commanderCasts(ctx, quantity) {
    if (!quantity.commanderCasts) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.commanderCasts)
    return seat ? Object.values(seat.commanderCastCounts ?? {}).reduce((sum, count) => sum + (Number.isSafeInteger(count) ? count : 0), 0) : 0
  },
  paidCostObjectCount(ctx, quantity) {
    if (quantity.paidCostObjectCount !== true) return UNMATCHED
    const count = Number.isSafeInteger(ctx.stackObject?.paidCostObjectCount)
      ? ctx.stackObject.paidCostObjectCount
      : ctx.turnState?.stack?.find((s) => s.id === ctx.stackObject?.eventStackObjectId)?.paidCostObjectCount
    return Number.isSafeInteger(count) ? Math.max(0, count) : 0
  },
  cycledCardsNamed(ctx, quantity) {
    if (quantity.cycledCardsNamed === undefined) return UNMATCHED
    return cardsCycledNamed(ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId), quantity.cycledCardsNamed)
  },
  watcher(ctx, quantity) {
    const handler = WATCHER_HANDLERS[quantity.watcher]
    return handler !== undefined ? handler(ctx, quantity) : UNMATCHED
  },
  stackX(ctx, quantity) {
    if (!quantity.stackX) return UNMATCHED
    // A spell's X lives on its card snapshot; an ability's X on the stack object.
    const value = Number.isSafeInteger(ctx.stackObject.eventXValue)
      ? ctx.stackObject.eventXValue
      : ctx.stackObject.xValue ?? ctx.stackObject.cardSnapshot?.spellXValue
    return Number.isSafeInteger(value) ? Math.max(0, Math.min(quantity.stackX.max, value)) : 0
  },
  sourceChosenNumber(ctx, quantity) {
    if (!quantity.sourceChosenNumber) return UNMATCHED
    const source = sourceCardOrLast(ctx)
    return Number.isSafeInteger(source?.chosenNumber) ? source.chosenNumber : 0
  },
  costTappedCreaturePower(ctx, quantity) {
    if (!quantity.costTappedCreaturePower) return UNMATCHED
    const value = powerNow(ctx, { id: ctx.stackObject.costTappedCreatureCardId, battlefieldExits: ctx.stackObject.costTappedCreatureExits },
      ctx.stackObject.costTappedCreaturePower)
    return Number.isSafeInteger(value) ? Math.max(0, Math.min(10000, value)) : 0
  },
  sacrificed(ctx, quantity) {
    if (quantity.sacrificed === undefined) return UNMATCHED
    const paid = (ctx.stackObject?.paidCosts ?? []).find((entry) => entry?.kind === 'sacrifice' && entry.cards?.length)
    if (paid) {
      if (quantity.sacrificed === 'redSymbols') {
        const manaCost = paid.cards[0].mana_cost ?? printedManaCost(lastKnownInformation(ctx, paid.cards[0].id)?.card)
        return [...String(manaCost).matchAll(/\{([^}]+)\}/g)]
          .reduce((total, [, symbol]) => total + (symbol.toUpperCase().match(/[WUBRG]/g) ?? []).filter((color) => color === 'R').length, 0)
      }
      const value = paid.cards[0][quantity.sacrificed]
      return Number.isSafeInteger(value) ? Math.max(0, value) : 0
    }
    // The source sacrificed itself: its last known information, with the effects that applied to it (QN5).
    const sourceCardId = ctx.stackObject?.sourceCardId
    const onBattlefield = ctx.seats.some((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === sourceCardId))
    const lastKnown = !onBattlefield && typeof sourceCardId === 'string'
      ? lastKnownInformation(ctx, sourceCardId)?.[quantity.sacrificed] : undefined
    if (Number.isSafeInteger(lastKnown)) return Math.max(0, lastKnown)
    return evaluateQuantity(ctx, quantity.sacrificed === 'power'
      ? { powerOfSource: { lookup: 'battlefieldOrSnapshot' } } : { toughnessOfSource: { lookup: 'battlefieldOrSnapshot' } })
  },
  discardedForCost(ctx, quantity) {
    if (quantity.discardedForCost === undefined) return UNMATCHED
    const paid = (ctx.stackObject?.paidCosts ?? []).find((entry) => entry?.kind === 'discard' && entry.cards?.length)
    return Number.isSafeInteger(paid?.cards[0].manaValue) ? Math.max(0, paid.cards[0].manaValue) : 0
  },
  paidCostTotal(ctx, quantity) {
    if (quantity.paidCostTotal === undefined) return UNMATCHED
    const { kind, stat, where } = quantity.paidCostTotal
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject?.controllerSeatId)
    const cards = (ctx.stackObject?.paidCosts ?? []).filter((entry) => entry?.kind === kind).flatMap((entry) => entry.cards ?? [])
      .filter((card) => card && (!where || controller && matchesObject(ctx, card, controller, where)))
    if (stat === 'count') return cards.length
    if (stat === 'cardTypes') return new Set(cards.flatMap((card) => paidCardTypes(card))).size
    // RV43: a negative power counts; only the total is at least 0 (107.1b).
    return Math.max(0, cards.reduce((total, card) => {
      const value = Number(stat !== 'power' ? card.cmc ?? card.manaValue : kind === 'tapUntapped' ? powerNow(ctx, card, card.power) : card.power)
      return total + (Number.isFinite(value) ? Math.trunc(value) : 0)
    }, 0))
  },
  revealedForCost(ctx, quantity) {
    if (quantity.revealedForCost === undefined) return UNMATCHED
    const paid = (ctx.stackObject?.paidCosts ?? []).find((entry) => entry?.kind === 'reveal' && entry.cards?.length)
    return Number.isSafeInteger(paid?.cards[0].manaValue) ? Math.max(0, paid.cards[0].manaValue) : 0
  },
  exiledForCost(ctx, quantity) {
    if (quantity.exiledForCost === undefined) return UNMATCHED
    const paid = (ctx.stackObject?.paidCosts ?? []).find((entry) => ['exileFromGraveyard', 'exileFromHand'].includes(entry?.kind) && entry.cards?.length)
    const value = Number.parseInt(String(paid?.cards[0][quantity.exiledForCost] ?? ''), 10)
    return Number.isSafeInteger(value) ? Math.max(0, value) : 0
  },
  eventManaPaidColors(ctx, quantity) {
    if (!Array.isArray(quantity.eventManaPaidColors)) return UNMATCHED
    const paid = ctx.stackObject?.eventManaPaid ?? {}
    return quantity.eventManaPaidColors.reduce((sum, color) => sum + (Number.isSafeInteger(paid[color]) ? paid[color] : 0), 0)
  },
  repeatableCostCount(ctx, quantity) {
    if (typeof quantity.repeatableCostCount !== 'string') return UNMATCHED
    const n = ctx.stackObject?.repeatableCostCounts?.[quantity.repeatableCostCount]
    return Number.isSafeInteger(n) ? Math.max(0, n) : 0
  },
  activationManaColorCount(ctx, quantity) {
    if (quantity.activationManaColorCount !== true) return UNMATCHED
    return Array.isArray(ctx.stackObject?.activationManaColorsSpent) ? ctx.stackObject.activationManaColorsSpent.length : 0
  },
  chosenCostNumber(ctx, quantity) {
    if (quantity.chosenCostNumber !== true) return UNMATCHED
    return Number.isSafeInteger(ctx.stackObject?.chosenCostNumber) ? Math.max(0, ctx.stackObject.chosenCostNumber) : 0
  },
  activationTreasureManaSpent(ctx, quantity) {
    if (quantity.activationTreasureManaSpent !== true) return UNMATCHED
    return Number.isSafeInteger(ctx.stackObject?.activationTreasureManaSpent) ? Math.max(0, ctx.stackObject.activationTreasureManaSpent) : 0
  },
  eventDieResult(ctx, quantity) {
    if (quantity.eventDieResult !== true) return UNMATCHED
    return Number.isSafeInteger(ctx.stackObject?.eventDieResult) ? ctx.stackObject.eventDieResult : 0
  },
  times(ctx, quantity) {
    return quantity.times ? quantity.times.reduce((product, entry) => product * evaluateQuantity(ctx, entry), 1) : UNMATCHED
  },
  sum(ctx, quantity) {
    return quantity.sum ? quantity.sum.reduce((total, entry) => total + evaluateQuantity(ctx, entry), 0) : UNMATCHED
  },
  minus(ctx, quantity) {
    return quantity.minus ? evaluateQuantity(ctx, quantity.minus[0]) - evaluateQuantity(ctx, quantity.minus[1]) : UNMATCHED
  },
  min(ctx, quantity) {
    return quantity.min ? Math.min(...quantity.min.map((term) => evaluateQuantity(ctx, term))) : UNMATCHED
  },
  half(ctx, quantity) {
    if (quantity.half === undefined) return UNMATCHED
    // RV46 (107.1b): half of a negative number (a life total below 0) counts as 0.
    const value = Math.max(0, evaluateQuantity(ctx, quantity.half)) / 2
    return quantity.round === 'up' ? Math.ceil(value) : Math.floor(value)
  },
  divide(ctx, quantity) {
    if (quantity.divide === undefined) return UNMATCHED
    const value = evaluateQuantity(ctx, quantity.divide) / quantity.by
    return quantity.round === 'up' ? Math.ceil(value) : Math.floor(value)
  },
  thisTurn(ctx, quantity) {
    return quantity.thisTurn !== undefined ? countTurnHistory(ctx, quantity.thisTurn) : UNMATCHED
  },
  notedCreatureTypes(ctx, quantity) {
    if (quantity.notedCreatureTypes === undefined) return UNMATCHED
    const targetId = quantity.notedCreatureTypes.card === 'source'
      ? ctx.stackObject?.sourceCardId
      : quantity.notedCreatureTypes.card
    const target = findBattlefieldCard(ctx.seats ?? [], targetId)?.card
    return Array.isArray(target?.notedCreatureTypes) ? target.notedCreatureTypes.length : 0
  },
  zoneMovesThisTurn(ctx, quantity) {
    return quantity.zoneMovesThisTurn !== undefined ? countZoneMovesThisTurn(ctx, quantity.zoneMovesThisTurn) : UNMATCHED
  },
  if(ctx, quantity) {
    return quantity.if !== undefined
      ? evaluateQuantity(ctx, evaluateCondition(ctx, quantity.if) ? quantity.then : quantity.else)
      : UNMATCHED
  },
  timesSubjectAttackedThisTurn(ctx, quantity) {
    return quantity.timesSubjectAttackedThisTurn === true ? creatureAttackCountThisTurn(ctx.turnState, ctx.subject?.card?.id) : UNMATCHED
  },
  subjectBushidoTotal(ctx, quantity) {
    if (quantity.subjectBushidoTotal !== true) return UNMATCHED
    const subj = ctx.subject?.card
    if (!subj) return 0
    const derived = deriveCardCharacteristics(subj, ctx.turnState?.continuousEffects ?? [], ctx.seats ?? [], ctx.turnState, { skipDynamicPowerToughness: true })
    return getBushidoTotal(subj, derived)
  },
  imprintedCardStat(ctx, quantity) {
    return quantity.imprintedCardStat !== undefined ? getImprintedCardStat(ctx, quantity.imprintedCardStat) : UNMATCHED
  },
  totalToxicValueOf(ctx, quantity) {
    if (!quantity.totalToxicValueOf) return UNMATCHED
    const spec = quantity.totalToxicValueOf
    const permanent = permanentNamed(ctx, spec.card, resolveCardSpecId(ctx, spec.card))
    return permanent ? getTotalToxicValue(permanent, ctx.seats, ctx.turnState) : 0
  },
  powerOf(ctx, quantity) {
    return quantity.powerOf ? evaluateCardStat(ctx, quantity.powerOf, 'power') : UNMATCHED
  },
  toughnessOf(ctx, quantity) {
    return quantity.toughnessOf ? evaluateCardStat(ctx, quantity.toughnessOf, 'toughness') : UNMATCHED
  },
  spellsCastNamed(ctx, quantity) {
    if (quantity.spellsCastNamed === undefined) return UNMATCHED
    const wanted = quantity.spellsCastNamed.toLocaleLowerCase('en')
    return (ctx.turnState.spellCastNamesBySeatThisTurn?.[ctx.stackObject.controllerSeatId] ?? [])
      .filter((name) => String(name).toLocaleLowerCase('en') === wanted).length
  },
  typeCountOf(ctx, quantity) {
    if (!quantity.typeCountOf) return UNMATCHED
    const spec = quantity.typeCountOf
    const permanent = permanentNamed(ctx, spec.card, resolveCardSpecId(ctx, spec.card))
    if (!permanent) return 0
    const [types, subtypeLine = ''] = String(characteristicsOf(ctx, permanent).typeLine ?? '').split(/\s+[—-]\s+/, 2)
    const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
    // 'Time Lord' is one creature type of two words.
    const multiWord = subtypes.filter((subtype, index) => subtype.toLocaleLowerCase('en') === 'time' && subtypes[index + 1]?.toLocaleLowerCase('en') === 'lord').length
    // RV39: a token's type line starts with "Token", which is not a type (111.1).
    return types.trim().replace(/^Token\s+/i, '').split(/\s+/).filter(Boolean).length + subtypes.length - multiWord
  },
  countersOf(ctx, quantity) {
    if (!quantity.countersOf) return UNMATCHED
    const spec = quantity.countersOf
    const cardId = resolveCardSpecId(ctx, spec.card)
    const card = permanentNamed(ctx, spec.card, cardId) ?? lastKnownInformation(ctx, cardId)?.card
    if (!card) return 0
    if (spec.counters === 'all') {
      return getPermanentCounterTypes(card).reduce((sum, type) => sum + getCounterAmount(card, type), 0)
    }
    const counterType = spec.counterTypeFrom !== undefined ? ctx.bindings?.[spec.counterTypeFrom]?.value : spec.counters
    return typeof counterType === 'string' ? getCounterAmount(card, counterType) : 0
  },
  powerAboveBaseOf(ctx, quantity) {
    if (!quantity.powerAboveBaseOf) return UNMATCHED
    const spec = quantity.powerAboveBaseOf
    const permanent = permanentNamed(ctx, spec.card, resolveCardSpecId(ctx, spec.card))
    if (!permanent) return 0
    const derived = characteristicsOf(ctx, permanent)
    const power = Number.isSafeInteger(derived?.power) ? derived.power : Number.parseInt(String(derived?.power ?? ''), 10)
    const basePower = Number.isSafeInteger(derived?.basePower) ? derived.basePower : Number.parseInt(String(permanent.power ?? ''), 10)
    return Number.isSafeInteger(power) && Number.isSafeInteger(basePower) ? Math.max(0, power - basePower) : 0
  },
  damageSourcePower(ctx, quantity) {
    if (!quantity.damageSourcePower) return UNMATCHED
    const source = ctx.damageSource
    return source?.permanent && Number.isSafeInteger(source.characteristics?.power)
      ? Math.max(0, source.characteristics.power)
      : quantity.damageSourcePower.lastKnown ?? 0
  },
  damageSourceIntensity(ctx, quantity) {
    return quantity.damageSourceIntensity ? getCardIntensity(ctx.damageSource?.card) : UNMATCHED
  },
  damageSourceCounters(ctx, quantity) {
    return quantity.damageSourceCounters ? getCounterAmount(ctx.damageSource?.card, quantity.damageSourceCounters) : UNMATCHED
  },
  boundNumber(ctx, quantity) {
    if (quantity.boundNumber === undefined) return UNMATCHED
    const bound = ctx.bindings?.[quantity.boundNumber]
    const value = bound?.value ?? bound?.amount
    return Number.isSafeInteger(value) ? value : 0
  },
  listSize(ctx, quantity) {
    return quantity.listSize !== undefined ? new Set(quantity.listSize).size : UNMATCHED
  },
  manaValueOfStackObject(ctx, quantity) {
    if (quantity.manaValueOfStackObject === undefined) return UNMATCHED
    const item = (ctx.turnState.stack ?? []).find((entry) => entry.id === quantity.manaValueOfStackObject)
    const spell = item ? item.kind === 'spell' ? item.cardSnapshot : null
      : lastKnownInformation(ctx, quantity.manaValueOfStackObject)?.spell
    if (!spell) return 0
    const xSymbols = String(spell.mana_cost ?? '').match(/\{X\}/g)?.length ?? 0
    const announced = item?.xValue ?? spell.spellXValue
    const x = Number.isSafeInteger(announced) ? announced : 0
    return (Number.isSafeInteger(spell.cmc) ? spell.cmc : 0) + x * xSymbols
  },
  manaSymbolsOfStackObject(ctx, quantity) {
    if (quantity.manaSymbolsOfStackObject === undefined) return UNMATCHED
    const item = (ctx.turnState.stack ?? []).find((entry) => entry.id === quantity.manaSymbolsOfStackObject)
    const spell = item ? item.kind === 'spell' ? item.cardSnapshot : null
      : lastKnownInformation(ctx, quantity.manaSymbolsOfStackObject)?.spell
    return [...String(spell?.mana_cost ?? '').matchAll(/\{([^}]+)\}/g)]
      .reduce((total, [, symbol]) => total + (symbol.toUpperCase().match(/[WUBRG]/g) ?? []).filter((color) => color === quantity.color).length, 0)
  },
  powerOfStackObject(ctx, quantity) {
    if (quantity.powerOfStackObject === undefined) return UNMATCHED
    const item = (ctx.turnState.stack ?? []).find((entry) => entry.id === quantity.powerOfStackObject)
    const spell = item ? item.kind === 'spell' ? item.cardSnapshot : null
      : lastKnownInformation(ctx, quantity.powerOfStackObject)?.spell
    const power = Number(spell?.power)
    return Number.isSafeInteger(power) ? power : 0
  },
  cardCharacteristic(ctx, quantity) {
    if (quantity.cardCharacteristic === undefined) return UNMATCHED
    const { card: cardRef, characteristic } = quantity.cardCharacteristic
    const boundCard = typeof cardRef === 'object' ? [ctx.bindings?.[cardRef.binding]].flat()[0] : undefined
    // B22: 'source', the ability's source; `basePower`, its base power (613.4b).
    const cardId = typeof cardRef === 'object' ? boundCard?.cardId ?? boundCard?.value : cardRef === 'source' ? ctx.stackObject?.sourceCardId : cardRef
    const permanent = permanentNamed(ctx, cardRef, cardId)
    if (permanent) {
      if (characteristic === 'manaValue') return currentManaValue(permanent)
      const raw = characteristicsOf(ctx, permanent)[characteristic]
      const value = characteristic === 'basePower' && raw !== null && raw !== undefined ? Number(raw) : raw
      return Number.isSafeInteger(value) ? value : 0
    }
    // RV44: the ability's source, or a permanent bound as one object, that has left: as it last existed on the battlefield (608.2h).
    const known = cardRef === 'source' || Number.isSafeInteger(boundCard?.leftExits ?? boundCard?.exits) ? lastKnownInformation(ctx, cardId) : undefined
    const knownValue = characteristic === 'manaValue' ? known?.manaValue : known?.characteristics?.[characteristic]
      ?? known?.characteristics?.[{ basePower: 'power', baseToughness: 'toughness' }[characteristic]]
    if (knownValue !== undefined && knownValue !== null && Number.isSafeInteger(Number(knownValue))) return Number(knownValue)
    const card = cardAnywhere(ctx, cardId)
    if (characteristic === 'manaValue') return Number.isSafeInteger(card?.cmc) ? card.cmc : 0
    // A card whose power or toughness is defined by an ability has it in every zone (604.3).
    const printed = Number(card?.[characteristic])
    const value = card && !Number.isSafeInteger(printed) && characteristic !== 'basePower' ? Number(characteristicsOf(ctx, card)?.[characteristic]) : printed
    return Number.isSafeInteger(value) ? value : 0
  },
  manaValueOf(ctx, quantity) {
    if (quantity.manaValueOf === undefined) return UNMATCHED
    // T6: a card in a hand, graveyard or exile has its printed mana value.
    const manaValueCardId = typeof quantity.manaValueOf === 'object'
      ? [ctx.bindings?.[quantity.manaValueOf.binding]].flat()[0]?.cardId : quantity.manaValueOf
    const permanent = findBattlefieldCard(ctx.seats, manaValueCardId)?.card
    const cmc = (permanent && currentManaValue(permanent))
      ?? lastKnownInformation(ctx, manaValueCardId)?.manaValue
      ?? ctx.seats.flatMap((seat) => [...(seat.handCards ?? []), ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])])
        .find((card) => card.id === manaValueCardId)?.cmc
    return Number.isSafeInteger(cmc) ? cmc : 0
  },
  crewedBy(ctx, quantity) {
    if (quantity.crewedBy === undefined) return UNMATCHED
    return findBattlefieldCard(ctx.seats, quantity.crewedBy)?.card.crewedByCardIdsThisTurn?.length ?? 0
  },
  attachedCreaturePower(ctx, quantity) {
    if (!quantity.attachedCreaturePower) return UNMATCHED
    const attached = findBattlefieldCard(ctx.seats,
      findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card.attachedToCardId)
    const characteristics = attached
      ? deriveCardCharacteristics(attached.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      : null
    return attached && isCreature(attached.card, characteristics) && Number.isSafeInteger(characteristics.power)
      ? Math.max(0, characteristics.power)
      : 0
  },
  atLeast(ctx, quantity) {
    return quantity.atLeast !== undefined ? Math.max(quantity.atLeast, evaluateQuantity(ctx, quantity.of)) : UNMATCHED
  },
  boundStickerUniqueVowels(ctx, quantity) {
    if (quantity.boundStickerUniqueVowels === undefined) return UNMATCHED
    const bound = ctx.bindings?.[quantity.boundStickerUniqueVowels]
    return Number.isSafeInteger(bound?.uniqueVowels) ? bound.uniqueVowels : 0
  },
  stickerCount(ctx, quantity) {
    if (!quantity.stickerCount) return UNMATCHED
    const spec = quantity.stickerCount
    const source = sourceCardOrLast(ctx)
    const card = spec.of === 'attached' && typeof source?.attachedToCardId === 'string'
      ? findBattlefieldCard(ctx.seats, source.attachedToCardId)?.card
      : source
    if (!card) return 0
    const stickers = getCardStickers(card, spec.kind ?? 'any')
    if (typeof spec.letter === 'string' && spec.letter.length > 0) {
      return stickers.reduce((sum, s) => sum + countLetterOccurrences(s.text, spec.letter), 0)
    }
    if (typeof spec.startsWithBoundLetter === 'string') {
      const chosen = String(ctx.bindings?.[spec.startsWithBoundLetter]?.value ?? '').trim().toUpperCase()
      if (!chosen) return 0
      return stickers.filter((s) => String(s.text ?? '').trim().toUpperCase().startsWith(chosen[0])).length
    }
    if (spec.minLetters !== undefined || spec.maxLetters !== undefined) {
      return stickers.filter((s) => {
        const len = countStickerLetters(s.text)
        if (spec.minLetters !== undefined && len < spec.minLetters) return false
        if (spec.maxLetters !== undefined && len > spec.maxLetters) return false
        return true
      }).length
    }
    return stickers.length
  },
  totalStickerPower(ctx, quantity) {
    if (quantity.totalStickerPower === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.totalStickerPower)
    if (!seat) return 0
    let total = 0
    for (const perm of seat.battlefieldCards ?? []) {
      for (const s of getCardStickers(perm, 'pt')) {
        if (Number.isSafeInteger(s.power)) total += s.power
      }
    }
    return total
  },
  totalStickerToughness(ctx, quantity) {
    if (quantity.totalStickerToughness === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.totalStickerToughness)
    if (!seat) return 0
    let total = 0
    for (const perm of seat.battlefieldCards ?? []) {
      for (const s of getCardStickers(perm, 'pt')) {
        if (Number.isSafeInteger(s.toughness)) total += s.toughness
      }
    }
    return total
  },
  artStickeredOwnedCount(ctx, quantity) {
    if (quantity.artStickeredOwnedCount === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.artStickeredOwnedCount)
    if (!seat) return 0
    const bfCount = (seat.battlefieldCards ?? []).filter((c) => isCardStickered(c, 'art')).length
    const gyCount = (seat.graveyardCards ?? []).filter((c) => isCardStickered(c, 'art')).length
    return bfCount + gyCount
  },
  attractionsVisitedThisTurn(ctx, quantity) {
    if (quantity.attractionsVisitedThisTurn === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.attractionsVisitedThisTurn)
    return seat ? countAttractionsVisitedThisTurn(ctx.turnState, seat.id) : 0
  },
  maxWordsInPermanentName(ctx, quantity) {
    if (quantity.maxWordsInPermanentName === undefined) return UNMATCHED
    const seat = resolvePlayer(ctx, quantity.maxWordsInPermanentName)
    if (!seat) return 0
    let best = 0
    for (const perm of seat.battlefieldCards ?? []) {
      const ch = deriveCardCharacteristics(perm, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const name = String(ch?.name ?? perm?.name ?? '').trim()
      const words = name ? name.split(/\s+/).filter(Boolean).length : 0
      if (words > best) best = words
    }
    return best
  },
  wordsInNameOf(ctx, quantity) {
    if (quantity.wordsInNameOf === undefined) return UNMATCHED
    const resolved = resolveObjects(ctx, quantity.wordsInNameOf)
    if (resolved.length === 0) return 0
    let total = 0
    for (const { card } of resolved) {
      const ch = deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const name = String(ch?.name ?? card?.name ?? '').trim()
      total += name ? name.split(/\s+/).filter(Boolean).length : 0
    }
    return total
  },
  wordsInEventSpellName(ctx, quantity) {
    if (quantity.wordsInEventSpellName !== true) return UNMATCHED
    const stackObj = (ctx.turnState?.stack ?? []).find((s) => s.id === ctx.stackObject?.eventStackObjectId)
    const name = String(
      stackObj?.cardSnapshot?.name
      ?? stackObj?.label
      ?? ctx.stackObject?.eventCardName
      ?? '',
    ).trim()
    return name ? name.split(/\s+/).filter(Boolean).length : 0
  },
  letterOccurrencesInName(ctx, quantity) {
    if (quantity.letterOccurrencesInName === undefined) return UNMATCHED
    const spec = quantity.letterOccurrencesInName
    let letter = ''
    if (spec.sourceChosenLetter === true) {
      const src = sourceCardOrLast(ctx, ctx.stackObject?.sourceCardId)
      letter = String(src?.chosenOption ?? '')
    } else if (typeof spec.boundLetter === 'string') {
      letter = String(ctx.bindings?.[spec.boundLetter]?.value ?? '')
    }
    const targetCh = letter.trim().toLocaleLowerCase('en')[0]
    if (!targetCh) return 0
    let count = 0
    for (const { card } of resolveObjects(ctx, spec.objects)) {
      const ch = deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const name = String(ch?.name ?? card?.name ?? '').toLocaleLowerCase('en')
      for (const c of name) if (c === targetCh) count += 1
    }
    return spec.negate === true ? -count : count
  },
  letterOccurrencesInEventSpellName(ctx, quantity) {
    if (quantity.letterOccurrencesInEventSpellName === undefined) return UNMATCHED
    const src = sourceCardOrLast(ctx, ctx.stackObject?.sourceCardId)
    const targetCh = String(src?.chosenOption ?? '').trim().toLocaleLowerCase('en')[0]
    if (!targetCh) return 0
    const stackObj = (ctx.turnState?.stack ?? []).find((s) => s.id === ctx.stackObject?.eventStackObjectId)
    const name = String(
      stackObj?.cardSnapshot?.name
      ?? stackObj?.label
      ?? ctx.stackObject?.eventCardName
      ?? '',
    ).toLocaleLowerCase('en')
    let count = 0
    for (const c of name) if (c === targetCh) count += 1
    return count
  },
  capitalLettersInRulesText(ctx, quantity) {
    if (quantity.capitalLettersInRulesText === undefined) return UNMATCHED
    const spec = quantity.capitalLettersInRulesText
    let count = 0
    for (const { card } of resolveObjects(ctx, spec.objects)) {
      const ch = deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const rawOracle = String(ch?.oracleText ?? card?.oracle_text ?? '')
      const rulesOnly = rawOracle.replace(/\([^)]*\)/g, '')
      for (const c of rulesOnly) {
        if (c >= 'A' && c <= 'Z') count += 1
      }
    }
    return spec.negate === true ? -count : count
  },
  }
}
