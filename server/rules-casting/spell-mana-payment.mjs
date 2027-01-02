import { computeManaShortfall, mergeUsableRestrictedMana } from '../../shared/auto-tap.ts'
import { cardHasRule } from '../card-rules.mjs'
import { hasPrintedAbilities } from '../engine/object-characteristics.mjs'
import { getTreasureOnlyManaPayment } from '../engine/domains/casting-and-spells.mjs'
import {
  controlsRuleFlag,
  getBasicLandManaPayment,
  getCreatureOnlyManaPayment,
  getSoulBurnManaPayment,
} from '../engine/domains/mana-rules.mjs'
import { canPayDistinctColoredKickerX } from '../engine/domains/zone-and-target-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { spendsManaOfAnyType } from '../engine/mana-and-layer-rules.mjs'
import { spellSpendKinds } from '../engine/mana-ability-helpers.mjs'
import { spellAsCast } from '../engine/spell-cast-helpers.mjs'
import { anyOfRestrictionParts, parseChosenTypeManaRestriction, typeLineHasSubtype } from '../rules-mana/mana-restrictions.mjs'
import { modalBackView } from '../faces/transform.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isCreature,
  isSeatCommanderCard,
} from '../rules-characteristics.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { isTransformingCard, transformedView } from '../faces/transform.mjs'

function getConvokePayment(
  seats,
  turnState,
  seat,
  convokeCardIds,
  improviseCardIds,
  manaCost,
  assistPayments = [],
  spellRestriction,
  allowAnyColor = false,
  allowAnyType = false,
  allowSnowAsAnyColor = false,
  extraSubstitutions = null,
) {
  if (!Array.isArray(convokeCardIds) || convokeCardIds.length > 200
    || !Array.isArray(improviseCardIds) || improviseCardIds.length > 200
    || !Array.isArray(assistPayments) || assistPayments.length > 8) {
    return { ok: false, error: 'The Convoke or Improvise selection is invalid.' }
  }
  const seenAssistSeats = new Set()
  const assistContributions = []
  let assistedGeneric = 0
  for (const contribution of assistPayments) {
    const contributor = seats.find((item) => item.id === contribution?.seatId)
    if (!Number.isSafeInteger(contribution?.seatId) || !Number.isSafeInteger(contribution?.amount)
      || contribution.amount <= 0 || seenAssistSeats.has(contribution.seatId)
      || !contributor || contributor.id === seat.id || !contributor.resumeToken || contributor.isEliminated) {
      return { ok: false, error: 'Choose valid, distinct opponents to help pay with Assist.' }
    }
    const assistRestrictions = Array.isArray(spellRestriction)
      ? spellRestriction.filter((restriction) => restriction !== 'second-spell')
      : spellRestriction === 'second-spell' ? undefined : spellRestriction
    const payment = getManaPayment(contributor, { generic: contribution.amount }, assistRestrictions)
    if (!payment) return { ok: false, error: 'An opponent cannot pay the selected Assist contribution.' }
    seenAssistSeats.add(contributor.id)
    assistContributions.push({ seat: contributor, payment })
    assistedGeneric += contribution.amount
  }
  if (assistedGeneric > (manaCost.generic ?? 0)) {
    return { ok: false, error: 'Assist contributions cannot exceed the spell generic cost.' }
  }
  const selectedIds = [...convokeCardIds, ...improviseCardIds]
  if (new Set(selectedIds).size !== selectedIds.length) {
    return { ok: false, error: 'A permanent can only be used once to pay a spell cost.' }
  }
  const remaining = { ...manaCost, generic: (manaCost.generic ?? 0) - assistedGeneric }
  const convokeTappedCards = []
  const improviseTappedCards = []
  const costColors = [
    ['white', 'W'],
    ['blue', 'U'],
    ['black', 'B'],
    ['red', 'R'],
    ['green', 'G'],
  ]
  const totalCost = costColors.reduce((total, [color]) => total + (remaining[color] ?? 0), remaining.generic ?? 0)
    + (remaining.colorless ?? 0)
  if (selectedIds.length > totalCost) {
    return { ok: false, error: 'Too many permanents were selected for Convoke or Improvise.' }
  }
  for (const cardId of convokeCardIds) {
    const found = findBattlefieldCard(seats, cardId)
    const characteristics = found
      ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!found || found.seat.id !== seat.id || !isCreature(found.card, characteristics)
      || found.card.isFlipped || (found.card.rotation ?? 0) !== 0) {
      return { ok: false, error: 'Convoke can only tap your untapped creatures.' }
    }
    const matchingColor = costColors.find(([color, symbol]) =>
      (remaining[color] ?? 0) > 0 && characteristics.colors.includes(symbol))
    if (matchingColor) {
      remaining[matchingColor[0]] -= 1
    } else if ((remaining.generic ?? 0) > 0) {
      remaining.generic -= 1
    } else {
      return { ok: false, error: 'The selected Convoke creatures cannot pay this spell cost.' }
    }
    convokeTappedCards.push(found.card)
  }
  if (improviseCardIds.length > (remaining.generic ?? 0)) {
    return { ok: false, error: 'Improvise can only pay generic mana in this spell cost.' }
  }
  for (const cardId of improviseCardIds) {
    const found = findBattlefieldCard(seats, cardId)
    const characteristics = found
      ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!found || found.seat.id !== seat.id
      || !/\bArtifact\b/i.test(characteristics?.typeLine ?? '')
      || found.card.isFlipped || (found.card.rotation ?? 0) !== 0) {
      return { ok: false, error: 'Improvise can only tap your untapped artifacts.' }
    }
    remaining.generic -= 1
    improviseTappedCards.push(found.card)
  }

  const payment = getManaPayment(
    seat,
    remaining,
    spellRestriction,
    allowAnyColor,
    allowAnyType,
    seats,
    extraSubstitutions,
    allowSnowAsAnyColor,
  )
  if (!payment) {
    const usableRestrictedMana = mergeUsableRestrictedMana({}, seat.restrictedManaCounters, spellRestriction)
    const hasUsableRestricted = Object.values(usableRestrictedMana).some((amount) => amount > 0)
    const shortfall = computeManaShortfall(seat.manaCounters, remaining, {
      allowAnyColor,
      allowAnyType,
      snowManaCounters: seat.snowManaCounters,
      ...(hasUsableRestricted ? { usableRestrictedMana } : {}),
    })
    return {
      ok: false,
      error: 'You do not have enough mana to cast this spell.',
      neededManaCost: { ...remaining },
      manaShortfall: shortfall,
      ...(hasUsableRestricted ? { usableRestrictedMana } : {}),
      ...(allowAnyColor ? { allowAnyColor: true } : {}),
      ...(allowAnyType ? { allowAnyType: true } : {}),
    }
  }
  return {
    ok: true,
    payment,
    tappedCards: [...convokeTappedCards, ...improviseTappedCards],
    convokeTappedCards,
    assistContributions,
  }
}

export function planSpellManaPayment(ctx) {
  const { actorSeatId, assistPayments, bestowing, card, castTransformedFace, castZone, castingStatics,
    choices, convokeCardIds, definition, disguised, effectCastOffer, fused, graveyardCastZones,
    improviseCardIds, kicked, kickerXValue, landImpulsePermission, manaCost, modalBackFace, morphed,
    nextSpellAnyTypeManaPermission, opponentLibraryTopOwner, paidOptionalCosts, prototyped, seat, seats,
    sourceZone, spellXValue, staticExilePlay, treasureOnlyAlt, turnState, whispersteelPermission } = ctx
  const spellCast = spellAsCast(modalBackFace ? modalBackView(card) : castTransformedFace && isTransformingCard(card) ? transformedView(card) : card, {
    bestowed: bestowing, faceDown: morphed || disguised,
    half: fused ? undefined : definition.face.split === true ? definition.face.splitIndex
      : definition.face.room === true ? definition.face.roomDoor : undefined,
    ...(prototyped ? { prototype: { power: String(definition.permanent.prototypePower), toughness: String(definition.permanent.prototypeToughness),
      colors: definition.permanent.prototypeColors ?? card.colors,
      cmc: Object.values(definition.castOptions.prototype).reduce((total, amount) => total + amount, 0) } } : {}),
    extraManaValue: definition.cost.x === true && Number.isSafeInteger(choices.xValue) ? choices.xValue * (definition.cost.xMultiplier ?? 1) : 0,
  })
  const spellCastCharacteristics = deriveCardCharacteristics(spellCast, turnState.continuousEffects ?? [], seats, turnState)
  const spellManaKinds = ((c, ch, spellTypeLine = ch.typeLine ?? '', subtypeLine = spellTypeLine.split(/\s+[—-]\s+/, 2)[1] ?? '') => {
    const allCreatureSubtypes = ch.allCreatureTypes === true && /\b(?:Creature|Kindred|Tribal)\b/i.test(spellTypeLine)
    const hasCtype = (re) => allCreatureSubtypes || re.test(subtypeLine)
    return [
      ...(['airbend', 'cascade', 'discover', 'foretell', 'landImpulse', 'madness', 'warp']
        .includes(sourceZone) || castZone === 'exile' ? ['exile'] : []),
      ...(sourceZone === 'graveyard' && definition.castOptions.flashback ? ['flashback-from-graveyard'] : []),
      ...(/\b(?:Instant|Sorcery)\b/i.test(spellTypeLine.split(/\s+[—-]\s+/, 1)[0]) ? ['instant-or-sorcery'] : []),
      ...(definition.cost.x === true && definition.cost.xMultiplier !== 0 ? ['x-cost'] : []),
      ...((turnState.spellCastCountsBySeatThisTurn?.[actorSeatId] ?? 0) === 1 ? ['second-spell'] : []),
      ...(kicked ? ['kicked'] : []),
      ...(hasCtype(/\bDragon\b/i) ? ['dragon-spell-or-ability'] : []),
      ...(hasCtype(/\bDragon\b/i) && /\bCreature\b/i.test(spellTypeLine) ? ['dragon-creature'] : []),
      ...(/\bCreature\b/i.test(spellTypeLine) ? ['creature', 'creature-spell'] : []),
      ...(hasCtype(/\bNinja\b|\bTurtle\b/i) ? ['ninja-or-turtle'] : []),
      ...(ch.colors.length > 1 ? ['multicolored'] : []),
      ...(/\bArtifact\b/i.test(spellTypeLine) ? ['artifact', 'powerstone', 'artifact-spell'] : []),
      ...(/\bLegendary\b/i.test(spellTypeLine) ? ['legendary'] : []),
      ...(/\bLegendary\b/i.test(spellTypeLine) && /\bCreature\b/i.test(spellTypeLine) ? ['legendary-creature'] : []),
      ...(hasCtype(/\bHero\b/i) ? ['hero'] : []),
      ...(hasCtype(/\bMount\b/i) ? ['mount'] : []),
      ...(hasCtype(/\bMyr\b/i) ? ['myr'] : []),
      ...(hasCtype(/\bVillain\b/i) ? ['villain'] : []),
      ...(hasCtype(/\bPilot\b/i) || /\bVehicle\b/i.test(subtypeLine) ? ['pilot-or-vehicle'] : []),
      ...(hasCtype(/\bDragon\b/i) || /\bOmen\b/i.test(spellTypeLine) ? ['dragon-or-omen'] : []),
      ...(hasCtype(/\bKnight\b/i) || /\bEquipment\b/i.test(spellTypeLine) ? ['knight-or-equipment'] : []),
      ...(hasCtype(/\bAssassin\b/i)
        || ch.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'freerunning')
        ? ['assassin-or-freerunning']
        : []),
      ...(ch.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'devoid') ? ['devoid'] : []),
      ...(hasCtype(/\bEldrazi\b/i) && ch.colors.length === 0 ? ['colorless-eldrazi'] : []),
      ...(hasCtype(/\bTime\s+Lord\b|\bAlien\b/i) ? ['time-lord-or-alien'] : []),
      ...(ch.colors.length === 0 ? ['colorless'] : []),
      ...((manaCost?.colorless ?? 0) > 0 ? ['cost-with-colorless-mana'] : []),
      ...(/\bCreature\b/i.test(spellTypeLine) && hasCtype(/\bPhyrexian\b/i) ? ['phyrexian-creature'] : []),
      ...(/\bLesson\b|\bShrine\b/i.test(subtypeLine) ? ['lesson-or-shrine'] : []),
      ...(/\bPlaneswalker\b/i.test(spellTypeLine) ? ['planeswalker'] : []),
      ...(/\b(?:Instant|Sorcery)\b/i.test(spellTypeLine) || hasCtype(/\b(?:Demon|Spirit)\b/i)
        ? ['instant-sorcery-demon-spirit']
        : []),
      ...(allCreatureSubtypes || ['Cleric', 'Rogue', 'Warrior', 'Wizard'].some((subtype) => typeLineHasSubtype(spellTypeLine, subtype))
        ? ['cleric-rogue-warrior-wizard']
        : []),
      ...(/\bCreature\b/i.test(spellTypeLine) ? [] : ['noncreature-spell']),
      ...((castZone === 'graveyard' || graveyardCastZones.has(castZone))
        && (!Number.isSafeInteger(c.ownerSeatId) || c.ownerSeatId === actorSeatId) ? ['graveyard-cast'] : []),
      ...(Number.isSafeInteger(c.ownerSeatId) && c.ownerSeatId !== actorSeatId ? ['not-owned-spell'] : []),
      ...(/\bCreature\b/i.test(spellTypeLine) && (definition.cost.x === true && definition.cost.xMultiplier !== 0 || (c.cmc ?? 0) >= 4)
        ? ['creature-4-or-x'] : []),
      ...(morphed || disguised ? ['face-down-spell', 'face-down-creature-spell'] : []),
      ...(/\bEnchantment\b/i.test(spellTypeLine) ? ['enchantment-spell'] : []),
      ...spellSpendKinds({ castZone, manaValue: c.cmc, hasX: definition.cost.x === true && definition.cost.xMultiplier !== 0,
        typeLine: spellTypeLine, isCommander: isSeatCommanderCard(seat, c), keywords: ch.keywords ?? c.keywords ?? [],
        hasNoAbilities: !hasPrintedAbilities(c) && (ch.keywords ?? c.keywords ?? []).length === 0,
        colorCount: (ch.colors ?? c.colors ?? []).length }),
      ...(typeof c.id === 'string' && c.id ? [`linkedCard:${c.id}`] : []),
      ...(/\bCreature\b/i.test(spellTypeLine) ? ['creature-or-creature-ability'] : []),
    ]
  })(spellCast, spellCastCharacteristics)
  const matchesTypedRestriction = (restriction, c = spellCast, ch = spellCastCharacteristics,
    spellTypeLine = ch.typeLine ?? '') => {
    if (restriction === 'spells') return true
    if (restriction === 'colored-without-x') {
      const hasColor = (ch.colors ?? c?.colors ?? []).length >= 1
      const hasX = /\{X\}/i.test(String(c?.mana_cost ?? ''))
      return hasColor && !hasX
    }
    const chosenColorRestriction = /^monocolored-chosen-color:(white|blue|black|red|green)$/.exec(restriction)
    if (chosenColorRestriction) {
      const colorNames = {
        W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
        white: 'white', blue: 'blue', black: 'black', red: 'red', green: 'green',
      }
      return ch.colors.length === 1 && colorNames[ch.colors[0]] === chosenColorRestriction[1]
    }
    const chosenTypeRestriction = parseChosenTypeManaRestriction(restriction)
    if (!chosenTypeRestriction) return false
    const { kind, creatureType } = chosenTypeRestriction
    const isCreatureSpell = isCreature(c, ch)
    const matchesChosenType = typeLineHasSubtype(spellTypeLine, creatureType)
      || (isCreatureSpell && hasCreatureSubtype(c, creatureType, ch))
    return matchesChosenType
      && (kind === 'chosen-type'
        || kind === 'subtype-spell'
        || isCreatureSpell
        && (kind === 'creature-type'
          || kind === 'creature-spell-type'
          || kind === 'creature-spell-type-uncounterable'))
  }
  const applicableSpellRestrictions = [...spellManaKinds,
    ...Object.keys(seat.restrictedManaCounters ?? {}).filter((restriction) =>
      (anyOfRestrictionParts(restriction) ?? [restriction]).some((part) =>
        part !== restriction && spellManaKinds.includes(part) || matchesTypedRestriction(part))),
  ]
  let soulBurnBlackSpentOnX = null
  const convokePayment = treasureOnlyAlt
    ? (() => {
      const tp = getTreasureOnlyManaPayment(seat, manaCost)
      return tp ? { ok: true, payment: tp, tappedCards: [], convokeTappedCards: [], assistContributions: [] }
        : { ok: false, error: 'You must spend only mana produced by Treasures to cast this spell this way.' }
    })()
    : definition.traits?.spendOnlyCreatureMana === true
    ? (() => {
      const cp = getCreatureOnlyManaPayment(seat, manaCost)
      return cp ? { ok: true, payment: cp, tappedCards: [], convokeTappedCards: [], assistContributions: [] }
        : { ok: false, error: 'Spend only mana produced by creatures to cast this spell.' }
    })()
    : definition.traits?.spendOnlyBasicLandMana === true
    ? (() => {
      const bp = getBasicLandManaPayment(seat, manaCost)
      return bp ? { ok: true, payment: bp, tappedCards: [], convokeTappedCards: [], assistContributions: [] }
        : { ok: false, error: 'Spend only mana produced by basic lands to cast this spell.' }
    })()
    : definition.traits?.xSpendOnlyBlackOrRed === true
    ? (() => {
      const sb = getSoulBurnManaPayment(seat, manaCost, spellXValue ?? 0, choices.blackSpentOnX)
      if (!sb) return { ok: false, error: 'Spend only black and/or red mana on X for Soul Burn.' }
      soulBurnBlackSpentOnX = sb.blackSpentOnX
      return { ok: true, payment: sb.payment, tappedCards: [], convokeTappedCards: [], assistContributions: [] }
    })()
    : getConvokePayment(
      seats,
      turnState,
      seat,
      convokeCardIds,
      improviseCardIds,
      manaCost,
      assistPayments,
      applicableSpellRestrictions.length === 0 ? undefined
        : applicableSpellRestrictions.length === 1
          ? applicableSpellRestrictions[0]
          : applicableSpellRestrictions,
      whispersteelPermission?.anyColorMana === true
        || opponentLibraryTopOwner !== null
        || landImpulsePermission?.anyColorMana === true || staticExilePlay?.anyColorMana === true
        || effectCastOffer?.anyColorMana === true
        || (card.ownerSeatId !== undefined && card.ownerSeatId !== actorSeatId
          && controlsRuleFlag(seats, turnState, actorSeatId, 'anyColorManaForUnowned', cardHasRule, hasLostAllAbilities))
        || (castingStatics.spendAnyColorSpellFilters ?? []).some(({ filter, controllerSeatId, sourceCardId }) =>
          matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } }, spellCast, seat, filter)),
      Boolean(nextSpellAnyTypeManaPermission) || landImpulsePermission?.anyTypeMana === true || staticExilePlay?.anyTypeMana === true
        || effectCastOffer?.anyTypeMana === true
        || spendsManaOfAnyType(seats, turnState, actorSeatId, spellCast),
      staticExilePlay?.snowManaAsAnyColor === true,
      landImpulsePermission?.colorlessAsAnyColor === true
        ? { white: ['colorless'], blue: ['colorless'], black: ['colorless'], red: ['colorless'], green: ['colorless'] }
        : null,
    )
  if (!convokePayment.ok) return convokePayment
  const { payment, tappedCards, convokeTappedCards, assistContributions } = convokePayment
  if (definition.cantSpendMana === true && Object.values(payment).some((amount) => Number.isSafeInteger(amount) && amount > 0)) {
    return { ok: false, error: "You can't spend mana to cast this spell." }
  }
  const anyKickerPaid = kicked || paidOptionalCosts.some((cost) => /^kicker/i.test(cost.id))
  const emblazonedKickerX = Number.isSafeInteger(kickerXValue) && kickerXValue > 0
    ? kickerXValue
    : (Number.isSafeInteger(choices.xValue) && choices.xValue > 0 ? choices.xValue : 0)
  if (definition.permanent?.kickerXDistinctColoredMana === true && anyKickerPaid && emblazonedKickerX > 0) {
    const baseMana = definition.cost?.mana ?? definition.manaCost
    if (!canPayDistinctColoredKickerX(payment, emblazonedKickerX, baseMana)) {
      const COLORS = ['white', 'blue', 'black', 'red', 'green']
      const availColors = COLORS.filter((c) => Number(seat.manaCounters?.[c] ?? 0) >= 1)
      let reshaped = null
      if (emblazonedKickerX <= 5 && availColors.length >= emblazonedKickerX) {
        const chosenXColors = availColors.slice(0, emblazonedKickerX)
        const tempPool = { ...(seat.manaCounters ?? {}) }
        for (const c of chosenXColors) tempPool[c] = (tempPool[c] ?? 0) - 1
        const remainingCost = { ...manaCost, generic: Math.max(0, (manaCost.generic ?? 0) - emblazonedKickerX) }
        const restPay = getManaPayment({ ...seat, manaCounters: tempPool }, remainingCost)
        if (restPay) {
          reshaped = { ...restPay }
          for (const c of chosenXColors) reshaped[c] = (reshaped[c] ?? 0) + 1
        }
      }
      if (!reshaped) {
        return { ok: false, error: 'Spend only colored mana on X, with no more than one mana of each color.' }
      }
      for (const k of Object.keys(payment)) payment[k] = reshaped[k] ?? 0
      for (const [k, v] of Object.entries(reshaped)) payment[k] = v
    }
  }
  return {
    ok: true,
    anyKickerPaid,
    assistContributions,
    convokeTappedCards,
    payment,
    soulBurnBlackSpentOnX,
    spellCast,
    spellCastCharacteristics,
    tappedCards,
  }
}
