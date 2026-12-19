// Prompt-collection helpers for activated abilities (`activateLandAbilityRequest`).
// Extracted from activated-ability-controller.ts to keep each module focused and concise.

import type { ColoredMana, SeatSnapshot, TurnState } from '../models.ts'
import { MANA_COLOR_BY_SYMBOL } from '../../shared/mana-cost.ts'
import type { ActivationDialog } from '../ui/prompt-dialog.ts'
import {
  type ActivationSource,
  type CostCandidate,
  activationCostCandidates,
  costPartStep,
  costPartZoneCards,
} from './activation-cost-parts.ts'
import { costPartNeedsChoice } from './spell-cast-choices.ts'
import { removesXCounters, type LandActivatedAbility } from './ability-labels.ts'
import { LAND_MANA_COLORS } from './land-controller.ts'
import {
  getCardCounterAmount,
  getCardCounterTypes,
  type SeatDisplayNameFn,
} from './action-declaration-pipeline.ts'

export type LandAbilityPromptContext = {
  activationDialog: ActivationDialog
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  getSeatDisplayName: SeatDisplayNameFn
  showTableNotice: (message: string, state?: 'error' | 'success') => void
}

function matchesGraveyardFilter(
  graveyardCard: {
    name: string
    type_line?: string
    isToken?: boolean
    oracle_text?: string
    card_faces?: Array<{ type_line?: string }>
  },
  filter: string | undefined,
  subtypeFilter?: string,
): boolean {
  const typeLine = graveyardCard.type_line ?? ''
  const [types = '', subtypes = ''] = typeLine.split('—', 2)
  if (filter === 'any') return graveyardCard.isToken !== true
  if (filter === 'artifact') return /\bArtifact\b/i.test(types)
  if (filter === 'subtype') {
    return subtypes.split(/\s+/).some((subtype) => subtype.toLocaleLowerCase('en') === subtypeFilter?.toLocaleLowerCase('en'))
  }
  if (filter === 'creature') return /\bCreature\b/i.test(types)
  if (filter === 'enchantment') return /\bEnchantment\b/i.test(types)
  if (filter === 'land') return /\bLand\b/i.test(types)
  if (filter === 'permanent') return /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(types)
  if (filter === 'historic') return /\b(?:Artifact|Saga)\b/i.test(`${types} ${subtypes}`) || /\bLegendary\b/i.test(types)
  if (filter === 'dragonOrUgin') {
    return (/\bCreature\b/i.test(types) && /\bDragon\b/i.test(subtypes))
      || (/\bPlaneswalker\b/i.test(types) && /^Ugin\b/i.test(graveyardCard.name))
  }
  if (filter === 'myr') return /\bMyr\b/i.test(subtypes)
  if (filter === 'adventure') {
    return /Adventure/i.test(graveyardCard.oracle_text ?? '')
      || graveyardCard.card_faces?.some((face) => /Adventure/i.test(face.type_line ?? '')) === true
  }
  if (filter === 'batLizardRatSquirrel') return /\b(?:Bat|Lizard|Rat|Squirrel)\b/i.test(subtypes)
  if (filter === 'zombie') return /\bZombie\b/i.test(subtypes)
  return false
}

export async function collectActivationModeChoice(
  ctx: LandAbilityPromptContext,
  ability: LandActivatedAbility | undefined,
): Promise<{ ok: true; ability: LandActivatedAbility | undefined; modeChoiceId?: string } | { ok: false }> {
  if (ability?.chooseModeOnActivation !== true) {
    return { ok: true, ability }
  }
  const modes = ability.activationModes
  if (!modes?.length) {
    ctx.showTableNotice('This ability is missing its activation mode choices.')
    return { ok: false }
  }
  const modeIndex = await ctx.activationDialog.ask({
    kind: 'one',
    question: 'Choose a mode:',
    options: modes.map((choice) => choice.label),
  })
  if (modeIndex === null) return { ok: false }
  const selectedMode = modes[modeIndex]
  const targetedInstruction = selectedMode.instructions.find((instruction) =>
    'targetCardId' in instruction && instruction.targetCardId === 'targetCard')
  const requestedTargetFilter: string | undefined = targetedInstruction && 'targetFilter' in targetedInstruction
    ? targetedInstruction.targetFilter
    : undefined
  const targetFilter = requestedTargetFilter === 'artifact' || requestedTargetFilter === 'creature'
    ? requestedTargetFilter
    : undefined
  const requestedTargetController: string | undefined = targetedInstruction && 'targetController' in targetedInstruction
    ? targetedInstruction.targetController as string | undefined
    : undefined
  const targetController = requestedTargetController === 'controller' || requestedTargetController === 'opponent'
    ? requestedTargetController
    : undefined
  return {
    ok: true,
    modeChoiceId: selectedMode.id,
    ability: {
      ...ability,
      instructions: selectedMode.instructions,
      targetKind: targetedInstruction ? (targetFilter === 'creature' ? 'creature' : 'permanent') : undefined,
      targetFilter,
      targetController,
    },
  }
}

export async function collectSecondTargetChoice(
  ctx: LandAbilityPromptContext,
  ability: LandActivatedAbility | undefined,
  targetCardId: string | undefined,
): Promise<{ ok: true; secondTargetCardId?: string } | { ok: false }> {
  if (!ability?.secondTargetFilter) return { ok: true }
  const candidates = ctx.getSeats().flatMap((seat) => {
    const cards = ability.secondTargetFilter === 'exileCreatureWithMemory' ? seat.exileCards : seat.battlefieldCards
    return cards
      .filter((permanent) => (ability.secondTargetCanMatchTarget === true || permanent.id !== targetCardId)
        && (ability.secondTargetFilter === 'exileCreatureWithMemory'
          ? /\bCreature\b/i.test(permanent.type_line ?? '') && 'counters' in permanent && (permanent.counters?.memory ?? 0) > 0
          : ability.secondTargetFilter === 'creature' ? /\bCreature\b/i.test(permanent.type_line ?? '')
            : ability.secondTargetFilter === 'artifactOrCreature'
              ? /\bArtifact\b/i.test(permanent.type_line ?? '') || /\bCreature\b/i.test(permanent.type_line ?? '')
              : /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(permanent.type_line ?? ''))
        && (!ability.secondTargetMustBeBlocking || (ctx.getTurnState().blockers ?? []).some((b) => b.cardId === permanent.id))
        && (!ability.targetMustBeBlocking
          || ctx.getSeats().find((targetSeat) => targetSeat.battlefieldCards.some((t) => t.id === targetCardId))?.id === seat.id)
        && (ability.secondTargetController !== 'opponent' || !seat.isMine)
        && (ability.secondTargetController !== 'controller' || seat.isMine))
      .map((permanent) => ({ seat, permanent }))
  })
  if (candidates.length === 0 && ability.secondTargetOptional !== true) {
    ctx.showTableNotice(`There are no legal second ${ability.secondTargetFilter === 'exileCreatureWithMemory'
      ? 'creature cards with memory counters in exile'
      : `${ability.secondTargetFilter} targets`} for that ability.`)
    return { ok: false }
  }
  if (candidates.length === 0) return { ok: true }
  const index = await ctx.activationDialog.ask({
    kind: 'one',
    question: `Choose ${ability.secondTargetIsCost
      ? 'a permanent to pay the counter-removal cost from'
      : ability.secondTargetOptional ? 'a second target'
        : ability.secondTargetFilter === 'exileCreatureWithMemory' ? 'a creature card with a memory counter in exile'
          : `the second ${ability.secondTargetFilter} to target`}:`,
    options: candidates.map(({ seat, permanent }) => `${permanent.name} — ${ctx.getSeatDisplayName(seat)}`),
    ...(ability.secondTargetOptional ? { noneLabel: 'No second target' } : {}),
  })
  if (index === null) return { ok: false }
  return { ok: true, secondTargetCardId: index === -1 ? undefined : candidates[index].permanent.id }
}

export async function collectOpponentTargetChoice(
  ctx: LandAbilityPromptContext,
  ability: LandActivatedAbility | undefined,
  targetSeatId: number | undefined,
): Promise<{ ok: true; targetSeatId?: number } | { ok: false }> {
  if (ability?.opponentChoosesTarget !== true || targetSeatId !== undefined) {
    return { ok: true, targetSeatId }
  }
  const opponents = ctx.getSeats().filter((seat) => !seat.isMine && !seat.isEliminated
    && seat.battlefieldCards.some((permanent) => /\bCreature\b/i.test(permanent.type_line ?? '')))
  if (opponents.length === 0) {
    ctx.showTableNotice('No opponent controls a creature to choose for the fight.')
    return { ok: false }
  }
  const index = await ctx.activationDialog.ask({
    kind: 'one',
    question: 'Choose an opponent to select a creature:',
    options: opponents.map((seat) => ctx.getSeatDisplayName(seat)),
  })
  if (index === null) return { ok: false }
  return { ok: true, targetSeatId: opponents[index].id }
}

export async function collectGraveyardChoices(
  ctx: LandAbilityPromptContext,
  ability: LandActivatedAbility | undefined,
): Promise<{ ok: true; graveyardCardId?: string; graveyardCostCardIds?: string[] } | { ok: false }> {
  let graveyardCardId: string | undefined
  let graveyardCostCardIds: string[] | undefined

  if (ability?.graveyardTargetFilter) {
    const graveyardOwners = ability.graveyardTargetController === 'any'
      ? ctx.getSeats()
      : ctx.getSeats().filter((seat) => seat.isMine)
    const candidates = graveyardOwners.flatMap((seat) => (seat.graveyardCards ?? [])
      .filter((graveyardCard) => matchesGraveyardFilter(graveyardCard, ability.graveyardTargetFilter, ability.additionalPermanentCost?.subtype))
      .map((graveyardCard) => ({ graveyardCard, seat })))
    if (candidates.length === 0) {
      ctx.showTableNotice(ability.graveyardTargetController === 'any'
        ? 'There are no legal cards in any graveyard for that artifact ability.'
        : 'There are no legal cards in your graveyard for that land ability.')
      return { ok: false }
    }
    const index = await ctx.activationDialog.ask({
      kind: 'one',
      question: `Choose a card ${ability.graveyardTargetController === 'any' ? 'in a graveyard' : 'in your graveyard'}:`,
      options: candidates.map(({ graveyardCard, seat }) => `${graveyardCard.name}${ability.graveyardTargetController === 'any' ? ` — ${ctx.getSeatDisplayName(seat)}` : ''}`),
      ...(ability.optionalGraveyardTarget ? { noneLabel: 'No target' } : {}),
    })
    if (index === null) return { ok: false }
    graveyardCardId = index === -1 ? undefined : candidates[index].graveyardCard.id
  }

  if (ability?.graveyardCostCount !== undefined) {
    const graveyardCards = (ctx.getSeats().find((seat) => seat.isMine)?.graveyardCards ?? [])
      .filter((candidate) => candidate.id !== graveyardCardId
        && matchesGraveyardFilter(candidate, ability.graveyardCostFilter, ability.additionalPermanentCost?.subtype))
    if (graveyardCards.length < ability.graveyardCostCount) {
      ctx.showTableNotice('You do not have enough eligible graveyard cards to pay that cost.')
      return { ok: false }
    }
    const indexes = await ctx.activationDialog.ask({
      kind: 'many',
      question: `Choose ${ability.graveyardCostCount} cards in your graveyard to exile:`,
      options: graveyardCards.map((candidate) => candidate.name),
      min: ability.graveyardCostCount,
      max: ability.graveyardCostCount,
    })
    if (indexes === null) return { ok: false }
    graveyardCostCardIds = indexes.map((index) => graveyardCards[index].id)
  } else if (ability?.graveyardCostTotalManaValue !== undefined) {
    const graveyardCards = (ctx.getSeats().find((seat) => seat.isMine)?.graveyardCards ?? []).filter((c) => !c.isToken)
    if (!graveyardCards.some((candidate) => Number.isFinite(candidate.cmc))) {
      ctx.showTableNotice('You do not have cards in your graveyard to collect evidence.')
      return { ok: false }
    }
    const required = ability.graveyardCostTotalManaValue
    const indexes = await ctx.activationDialog.ask({
      kind: 'many',
      question: `Collect Evidence ${required}: choose cards in your graveyard with total mana value ${required} or more:`,
      options: graveyardCards.map((candidate) => `${candidate.name} (${candidate.cmc ?? 0})`),
      min: 1,
      max: graveyardCards.length,
      check: (chosen) => {
        const total = chosen.reduce((sum, index) => sum + (graveyardCards[index].cmc ?? 0), 0)
        return total >= required ? null : `Total mana value ${total}; at least ${required} is needed.`
      },
    })
    if (indexes === null) return { ok: false }
    graveyardCostCardIds = indexes.map((index) => graveyardCards[index].id)
  }

  return { ok: true, graveyardCardId, graveyardCostCardIds }
}

export type PermanentCostChoices = {
  sacrificeCreatureCardId?: string
  sacrificeLandCardId?: string
  additionalPermanentCostCardIds?: string[]
  costPartPayments?: { cardIds: string[] }[]
  discardCardId?: string
  discardCardIds?: string[]
  xValue?: number
}

export async function collectPermanentCostChoices(
  ctx: LandAbilityPromptContext,
  cardId: string,
  ability: LandActivatedAbility | undefined,
  initialXValue: number | undefined,
): Promise<({ ok: true } & PermanentCostChoices) | { ok: false }> {
  let xValue = initialXValue
  let sacrificeCreatureCardId: string | undefined
  let sacrificeLandCardId: string | undefined
  let additionalPermanentCostCardIds: string[] | undefined
  let costPartPayments: { cardIds: string[] }[] | undefined
  let discardCardId: string | undefined
  let discardCardIds: string[] | undefined

  if (ability?.sacrificeCreaturePowerDraw === true) {
    const creatures = ctx.getSeats().find((seat) => seat.isMine)?.battlefieldCards
      .filter((permanent) => /\bCreature\b/i.test(permanent.type_line ?? '')) ?? []
    if (creatures.length === 0) {
      ctx.showTableNotice('You have no creature to sacrifice for that land ability.')
      return { ok: false }
    }
    const index = await ctx.activationDialog.ask({
      kind: 'one',
      question: 'Choose a creature to sacrifice:',
      options: creatures.map((creature) => creature.name),
    })
    if (index === null) return { ok: false }
    sacrificeCreatureCardId = creatures[index].id
  }

  if (ability?.additionalPermanentCost) {
    const { action, filter, count, cardName, snow, differentNames } = ability.additionalPermanentCost
    const battlefield = ctx.getSeats().find((seat) => seat.isMine)?.battlefieldCards ?? []
    const candidates = battlefield.filter((permanent) => {
      if ((permanent.id === cardId && ability.allowSourceAdditionalCost !== true)
        || (action === 'tap' && (permanent.rotation ?? 0) !== 0)
        || (action === 'untap' && (permanent.rotation ?? 0) !== 90)
        || (ability.additionalPermanentCost?.requireTapped === true && (permanent.rotation ?? 0) !== 90)
        || (action === 'removeCounters' && getCardCounterAmount(permanent, ability.additionalPermanentCost?.counterType ?? '') <= 0)) {
        return false
      }
      if (cardName !== undefined && permanent.name !== cardName) return false
      const [types = '', subtypes = ''] = (permanent.type_line ?? '').split('—', 2)
      if (ability.additionalPermanentCost?.legendary === true && !/\bLegendary\b/i.test(types)) return false
      if (filter === 'artifact') return /\bArtifact\b/i.test(types)
      if (filter === 'artifactToken') {
        return permanent.isToken === true && /\bArtifact\b/i.test(types)
          && (ability.additionalPermanentCost?.subtype === undefined
            || subtypes.split(/\s+/).some((s) => s.toLocaleLowerCase('en') === ability.additionalPermanentCost?.subtype?.toLocaleLowerCase('en')))
      }
      if (filter === 'subtype') {
        return subtypes.split(/\s+/).some((s) => s.toLocaleLowerCase('en') === ability.additionalPermanentCost?.subtype?.toLocaleLowerCase('en'))
      }
      if (filter === 'land') return /\bLand\b/i.test(types) && (snow !== true || /\bSnow\b/i.test(types))
      if (filter === 'token') return permanent.isToken === true
      if (filter === 'bird') return /\bCreature\b/i.test(types) && /\bBird\b/i.test(subtypes)
      if (filter === 'cleric') return /\bCreature\b/i.test(types) && /\bCleric\b/i.test(subtypes)
      if (filter === 'gate') return /\bLand\b/i.test(types) && /\bGate\b/i.test(subtypes)
      return /\bCreature\b/i.test(types)
    })
    let requiredCount: number
    if (count === 'x') {
      const maximum = Math.min(candidates.length, 10)
      const value = await ctx.activationDialog.ask({ kind: 'number', question: 'Choose X.', min: 0, max: maximum, initial: maximum })
      if (value === null) return { ok: false }
      requiredCount = value
      xValue = requiredCount
    } else if (count === 'allUntapped') {
      requiredCount = candidates.length
    } else {
      requiredCount = count
    }
    if (candidates.length < requiredCount) {
      ctx.showTableNotice('You do not control enough eligible permanents to pay that land ability cost.')
      return { ok: false }
    }
    const actionLabel = action === 'returnToHand' ? 'return to its owner’s hand'
      : action === 'removeCounters'
        ? `remove ${ability.additionalPermanentCost.amount === 1 ? 'a' : ability.additionalPermanentCost.amount} ${ability.additionalPermanentCost.counterType} counter${ability.additionalPermanentCost.amount === 1 ? '' : 's'} from`
        : action === 'untap' ? 'untap' : action
    let indexes: number[]
    if (count === 'allUntapped') {
      const confirmed = await ctx.activationDialog.ask({
        kind: 'one',
        question: 'This cost taps every untapped land you control.',
        options: [`Tap all ${requiredCount} untapped land${requiredCount === 1 ? '' : 's'}`],
      })
      if (confirmed === null) return { ok: false }
      indexes = candidates.map((_, index) => index)
    } else if (requiredCount === 0) {
      indexes = []
    } else {
      const chosen = await ctx.activationDialog.ask({
        kind: 'many',
        question: `Choose ${requiredCount} permanent${requiredCount === 1 ? '' : 's'} to ${actionLabel}:`,
        options: candidates.map((permanent) => permanent.name),
        min: requiredCount,
        max: requiredCount,
        check: (picked) => (differentNames === true && new Set(picked.map((i) => candidates[i].name)).size !== picked.length
          ? 'Choose permanents with different names.'
          : null),
      })
      if (chosen === null) return { ok: false }
      indexes = chosen
    }
    additionalPermanentCostCardIds = indexes.map((index) => candidates[index].id)
  }

  if (ability?.costPartDescriptions?.length) {
    const seat = ctx.getSeats().find((item) => item.isMine)
    const source: ActivationSource = {
      id: cardId,
      zone: ability.activationZone ?? 'battlefield',
      tapCost: ability.tapCost === true,
      untapCost: ability.untapSource === true,
      attachedToCardId: seat?.battlefieldCards.find((permanent) => permanent.id === cardId)?.attachedToCardId,
      leavesByOtherCost: ability.sacrificeSource === true || ability.exileSource === true || ability.discardSource === true,
    }
    const taken = new Set<string>(additionalPermanentCostCardIds ?? [])
    costPartPayments = []
    for (const part of ability.costPartDescriptions) {
      if (!costPartNeedsChoice(part)) {
        costPartPayments.push({ cardIds: [] })
        continue
      }
      const zoneCards: CostCandidate[] = costPartZoneCards(part, seat, ctx.getSeats(), cardId)
      const candidates = activationCostCandidates(part, zoneCards, source, taken)
      if (!part.anyNumber && candidates.length < (part.count ?? 1)) {
        ctx.showTableNotice(`You do not have enough eligible cards to pay "${part.label}".`)
        return { ok: false }
      }
      if (candidates.length === 0) {
        costPartPayments.push({ cardIds: [] })
        continue
      }
      const picked = await ctx.activationDialog.ask(costPartStep(part, candidates))
      if (picked === null) return { ok: false }
      const chosen = picked.map((index) => candidates[index].id)
      for (const id of chosen) taken.add(id)
      costPartPayments.push({ cardIds: chosen })
    }
  }

  if (ability?.sacrificeLandCost === true || ability?.sacrificeDesertCost === true) {
    const lands = ctx.getSeats().find((seat) => seat.isMine)?.battlefieldCards
      .filter((permanent) => /\bLand\b/i.test(permanent.type_line ?? '')
        && (ability.sacrificeDesertCost !== true || /\bDesert\b/i.test(permanent.type_line ?? ''))) ?? []
    if (lands.length === 0) {
      ctx.showTableNotice('You have no land to sacrifice for that land ability.')
      return { ok: false }
    }
    const index = await ctx.activationDialog.ask({
      kind: 'one',
      question: `Choose ${ability.sacrificeDesertCost === true ? 'a Desert' : 'a land'} to sacrifice:`,
      options: lands.map((land) => land.name),
    })
    if (index === null) return { ok: false }
    sacrificeLandCardId = lands[index].id
  }

  if (ability?.discardCostCount && ability.discardCostCount > 0) {
    const handCards = ctx.getSeats().find((seat) => seat.isMine)?.handCards ?? []
    const requiredCount = ability.discardCostCount
    if (handCards.length < requiredCount) {
      ctx.showTableNotice('You have no card in hand to discard for that land ability.')
      return { ok: false }
    }
    const handIndexes = await ctx.activationDialog.ask({
      kind: 'many',
      question: `Choose ${requiredCount === 1 ? 'a card' : `${requiredCount} cards`} to discard:`,
      options: handCards.map((card) => card.name),
      min: requiredCount,
      max: requiredCount,
    })
    if (handIndexes === null) return { ok: false }
    if (requiredCount === 1) discardCardId = handCards[handIndexes[0]].id
    else discardCardIds = handIndexes.map((handIndex) => handCards[handIndex].id)
  }

  return {
    ok: true,
    sacrificeCreatureCardId,
    sacrificeLandCardId,
    additionalPermanentCostCardIds,
    costPartPayments,
    discardCardId,
    discardCardIds,
    xValue,
  }
}

export async function collectXAndCounterChoices(
  ctx: LandAbilityPromptContext,
  cardId: string,
  ability: LandActivatedAbility | undefined,
  secondTargetCardId: string | undefined,
  initialXValue: number | undefined,
): Promise<{
  ok: true
  xValue?: number
  sourceCounterRemovals?: Record<string, number>
  secondTargetCounterRemovals?: Record<string, number>
} | { ok: false }> {
  let xValue = initialXValue

  if ((ability?.manaCostX || ability?.energyCostX || ability?.loyaltyCostX || ability?.removeAnyCountersCost
    || (ability && removesXCounters(ability))
    || ability?.removeCountersFromSecondTargetCost?.amount === 'x')
    && xValue === undefined) {
    const minimum = ability.removeAnyCountersCost ? 0 : ability.minimumX ?? 0
    const source = ctx.getSeats().flatMap((seat) => seat.battlefieldCards).find((permanent) => permanent.id === cardId)
    const secondTarget = ctx.getSeats().flatMap((seat) => seat.battlefieldCards).find((permanent) => permanent.id === secondTargetCardId)
    const maximum = ability.loyaltyCostX ? Number(source?.numberCounter ?? 0)
      : removesXCounters(ability) && ability.removeCounterCost ? getCardCounterAmount(source ?? {}, ability.removeCounterCost.counterType)
      : ability.removeCountersFromSecondTargetCost?.amount === 'x'
        ? getCardCounterTypes(secondTarget ?? {}).reduce((total, ct) => total + getCardCounterAmount(secondTarget ?? {}, ct), 0)
      : ability.removeAnyCountersCost ? source?.chargeCounters ?? 0
      : ability.tokenCountX ? Math.floor(999 / (ability.manaCostXMultiplier ?? 1))
      : 999
    const value = await ctx.activationDialog.ask({
      kind: 'number',
      question: ability.removeCountersFromSecondTargetCost?.amount === 'x'
        ? `Choose how many counters to remove from ${secondTarget?.name ?? 'the selected permanent'}.`
        : ability.removeAnyCountersCost ? 'Choose how many charge counters to remove.' : 'Choose X.',
      min: minimum,
      max: maximum,
      initial: Math.min(maximum, Math.max(1, minimum)),
    })
    if (value === null) return { ok: false }
    xValue = value
  }

  let sourceCounterRemovals: Record<string, number> | undefined
  if (ability?.removeCounterCost?.counterType === 'any') {
    const source = ctx.getSeats().flatMap((seat) => seat.battlefieldCards).find((permanent) => permanent.id === cardId)
    const availableCounterTypes = source ? getCardCounterTypes(source) : []
    const requiredAmount = Number(ability.removeCounterCost.amount)
    if (!source || availableCounterTypes.reduce((total, ct) => total + getCardCounterAmount(source, ct), 0) < requiredAmount) {
      ctx.showTableNotice('This permanent does not have enough counters to pay that cost.')
      return { ok: false }
    }
    if (availableCounterTypes.length > 1) {
      const amounts = await ctx.activationDialog.ask({
        kind: 'counters',
        question: `Choose ${requiredAmount} counter${requiredAmount === 1 ? '' : 's'} to remove from ${source.name}:`,
        types: availableCounterTypes.map((ct) => ({ label: ct, max: getCardCounterAmount(source, ct) })),
        total: requiredAmount,
      })
      if (amounts === null) return { ok: false }
      sourceCounterRemovals = Object.fromEntries(availableCounterTypes.flatMap((ct, index) => (amounts[index] > 0 ? [[ct, amounts[index]]] : [])))
    }
  }

  let secondTargetCounterRemovals: Record<string, number> | undefined
  if ((ability?.removeCounterFromSecondTargetCost === true || ability?.removeCountersFromSecondTargetCost !== undefined) && secondTargetCardId) {
    const secondTarget = ctx.getSeats().flatMap((seat) => seat.battlefieldCards).find((permanent) => permanent.id === secondTargetCardId)
    const availableCounterTypes = secondTarget ? getCardCounterTypes(secondTarget) : []
    const requiredAmount = ability.removeCountersFromSecondTargetCost?.amount === 'x'
      ? xValue ?? 0
      : ability.removeCountersFromSecondTargetCost?.amount ?? 1
    if (!secondTarget || availableCounterTypes.reduce((total, ct) => total + getCardCounterAmount(secondTarget, ct), 0) < requiredAmount) {
      ctx.showTableNotice('The selected permanent no longer has enough counters to pay that cost.')
      return { ok: false }
    }
    if (requiredAmount > 0) {
      const amounts = await ctx.activationDialog.ask({
        kind: 'counters',
        question: `Choose ${requiredAmount} counter${requiredAmount === 1 ? '' : 's'} to remove from ${secondTarget.name}:`,
        types: availableCounterTypes.map((ct) => ({ label: ct, max: getCardCounterAmount(secondTarget, ct) })),
        total: requiredAmount,
      })
      if (amounts === null) return { ok: false }
      secondTargetCounterRemovals = Object.fromEntries(availableCounterTypes.flatMap((ct, index) => (amounts[index] > 0 ? [[ct, amounts[index]]] : [])))
    } else {
      secondTargetCounterRemovals = {}
    }
  }

  return { ok: true, xValue, sourceCounterRemovals, secondTargetCounterRemovals }
}

export async function collectManaAndNameChoices(
  ctx: LandAbilityPromptContext,
  cardId: string,
  ability: LandActivatedAbility | undefined,
  xValue: number | undefined,
): Promise<{
  ok: true
  selectedManaColor?: ColoredMana
  selectedManaColors?: ColoredMana[]
  selectedHybridManaPayments?: ColoredMana[]
  selectedCardName?: string
} | { ok: false }> {
  let selectedManaColor: ColoredMana | undefined
  let selectedManaColors: ColoredMana[] | undefined
  let selectedHybridManaPayments: ColoredMana[] | undefined
  let selectedCardName: string | undefined

  const allManaColors = LAND_MANA_COLORS.filter((entry): entry is typeof entry & { id: ColoredMana } => entry.id !== 'colorless')
  if (['color', 'colors', 'commanderColor', 'targetPlayerColor', 'basicLandColor'].includes(ability?.manaChoice ?? '')) {
    const controller = ctx.getSeats().find((seat) => seat.battlefieldCards.some((permanent) => permanent.id === cardId))
    const commanderColors: ColoredMana[] = []
    const basicLandColors: ColoredMana[] = []
    if (ability?.manaChoice === 'commanderColor') {
      for (const commander of [controller?.commanderCard, controller?.partnerCommanderCard]) {
        if (!commander) continue
        const symbols = Array.isArray(commander.color_identity)
          ? commander.color_identity
          : (commander.mana_cost?.match(/\{([^}]+)\}/g) ?? []).flatMap((s) => s.slice(1, -1).toUpperCase().match(/[WUBRG]/g) ?? [])
        for (const symbol of symbols) {
          const color = MANA_COLOR_BY_SYMBOL[symbol.toUpperCase()]
          if (color && color !== 'colorless' && !commanderColors.includes(color)) commanderColors.push(color)
        }
      }
    }
    if (ability?.manaChoice === 'basicLandColor') {
      const colorsByBasicType: Record<string, ColoredMana> = {
        plains: 'white', island: 'blue', swamp: 'black', mountain: 'red', forest: 'green',
      }
      for (const land of controller?.battlefieldCards ?? []) {
        const [cardTypes = '', subtypes = ''] = (land.type_line ?? '').split(/\s+[—-]\s+/, 2)
        if (!/\bBasic\b/i.test(cardTypes) || !/\bLand\b/i.test(cardTypes)) continue
        for (const subtype of subtypes.split(/\s+/)) {
          const color = colorsByBasicType[subtype.toLocaleLowerCase('en')]
          if (color && !basicLandColors.includes(color)) basicLandColors.push(color)
        }
      }
    }
    const allowedColors = ability?.manaChoice === 'colors' ? (ability.manaChoiceColors ?? [])
      : ability?.manaChoice === 'commanderColor' ? commanderColors
      : ability?.manaChoice === 'basicLandColor' ? basicLandColors
      : allManaColors.map((entry) => entry.id)
    const colors = allManaColors.filter((entry) => allowedColors.includes(entry.id))
    if (colors.length === 0) {
      ctx.showTableNotice(ability?.manaChoice === 'basicLandColor'
        ? 'You control no basic land that can produce colored mana.'
        : 'Your commander’s color identity does not include a color this ability can produce.')
      return { ok: false }
    }
    const index = await ctx.activationDialog.ask({ kind: 'one', question: 'Choose a mana color:', options: colors.map((entry) => entry.label) })
    if (index === null) return { ok: false }
    selectedManaColor = colors[index].id
  } else if (['colorPair', 'anyColorPair'].includes(ability?.manaChoice ?? '')) {
    const distinct = ability?.manaChoice === 'colorPair'
    const pair = await ctx.activationDialog.ask({
      kind: 'colors',
      question: distinct ? 'Choose two different colors:' : 'Choose two colors (they may be the same):',
      colors: allManaColors.map((entry) => ({ id: entry.id, label: entry.label })),
      count: 2,
      distinct,
    })
    if (pair === null) return { ok: false }
    selectedManaColors = pair as ColoredMana[]
  } else if (ability?.manaChoice === 'manaBundle') {
    const count = ability.manaChoiceCount === 'x' ? xValue ?? 0 : ability.manaChoiceCount ?? 0
    if (count === 0) {
      selectedManaColors = []
    } else {
      const bundle = await ctx.activationDialog.ask({
        kind: 'colors',
        question: `Choose ${count} mana colors:`,
        colors: allManaColors.map((entry) => ({ id: entry.id, label: entry.label })),
        count,
      })
      if (bundle === null) return { ok: false }
      selectedManaColors = bundle as ColoredMana[]
    }
  } else if (ability?.manaChoice === 'colorBundle') {
    const controller = ctx.getSeats().find((seat) => seat.battlefieldCards.some((permanent) => permanent.id === cardId))
    const basicTypes = new Set<string>()
    for (const permanent of controller?.battlefieldCards ?? []) {
      if (!/\bLand\b/i.test(permanent.type_line?.split(/\s+[—-]\s+/, 1)[0] ?? '')) continue
      const subtypes = permanent.type_line?.split(/\s+[—-]\s+/, 2)[1] ?? ''
      for (const type of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) {
        if (subtypes.split(/\s+/).some((s) => s.toLocaleLowerCase('en') === type.toLocaleLowerCase('en'))) basicTypes.add(type)
      }
    }
    const count = basicTypes.size
    if (count === 0) {
      selectedManaColors = []
    } else {
      const bundle = await ctx.activationDialog.ask({
        kind: 'colors',
        question: `Choose ${count} mana colors:`,
        colors: allManaColors.map((entry) => ({ id: entry.id, label: entry.label })),
        count,
      })
      if (bundle === null) return { ok: false }
      selectedManaColors = bundle as ColoredMana[]
    }
  }

  if (ability?.hybridManaSymbols) {
    selectedHybridManaPayments = []
    for (const [index, symbol] of ability.hybridManaSymbols.entries()) {
      const choice = await ctx.activationDialog.ask({
        kind: 'one',
        question: `Pay hybrid symbol ${index + 1} of ${ability.hybridManaSymbols.length} with:`,
        options: symbol.map((color) => allManaColors.find((entry) => entry.id === color)?.label ?? color),
      })
      if (choice === null) return { ok: false }
      selectedHybridManaPayments.push(symbol[choice])
    }
  }
  if (ability?.choiceCardName === true) {
    const name = await ctx.activationDialog.ask({ kind: 'text', question: 'Choose a card name:' })
    if (name === null) return { ok: false }
    selectedCardName = name
  }

  return {
    ok: true,
    selectedManaColor,
    selectedManaColors,
    selectedHybridManaPayments,
    selectedCardName,
  }
}
