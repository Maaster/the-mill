// Cost, X, counter, mana-color, and card-name prompt collection helpers for activated abilities.

import type { ColoredMana, SeatSnapshot, TurnState } from '../models.ts'
import { COLORED_MANA, MANA_COLOR_BY_SYMBOL, MANA_COLOR_LABELS } from '../../shared/mana-cost.ts'
import type { ActivationDialog } from '../ui/prompt-dialog.ts'
import {
  activationCostCandidates,
  costPartNeedsChoice,
  costPartStep,
  costPartZoneCards,
  type ActivationSource,
  type CostCandidate,
} from './spell-cast-choices.ts'
import { removesXCounters, type LandActivatedAbility } from './ability-labels.ts'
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

const COLORED_MANA_ENTRIES: readonly { id: ColoredMana; label: string }[] = COLORED_MANA.map((id) => ({
  id,
  label: MANA_COLOR_LABELS[id],
}))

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
      optionCardIds: creatures.map((creature) => creature.id),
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
        optionCardIds: candidates.map((permanent) => permanent.id),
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
      const candidates = activationCostCandidates(part, zoneCards, source, taken, seat?.id)
      if (!part.anyNumber && candidates.length < (part.count ?? 1)) {
        ctx.showTableNotice(`You do not have enough eligible cards to pay "${part.label}".`)
        return { ok: false }
      }
      if (candidates.length === 0) {
        costPartPayments.push({ cardIds: [] })
        continue
      }
      const picked = await ctx.activationDialog.ask({
        ...costPartStep(part, candidates),
        optionCardIds: candidates.map((candidate) => candidate.id),
      })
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
      optionCardIds: lands.map((land) => land.id),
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
      optionCardIds: handCards.map((card) => card.id),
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

  const allManaColors = COLORED_MANA_ENTRIES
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
    const opponentLandColors: ColoredMana[] = []
    if (ability?.manaChoice === 'opponentLandColor') {
      const colorsByBasicType: Record<string, ColoredMana> = {
        plains: 'white', island: 'blue', swamp: 'black', mountain: 'red', forest: 'green',
      }
      for (const opponent of ctx.getSeats()) {
        if (opponent.id === controller?.id || opponent.isEliminated) continue
        for (const land of opponent.battlefieldCards ?? []) {
          const [cardTypes = '', subtypes = ''] = (land.type_line ?? '').split(/\s+[—-]\s+/, 2)
          if (!/\bLand\b/i.test(cardTypes)) continue
          for (const subtype of subtypes.split(/\s+/)) {
            const color = colorsByBasicType[subtype.toLocaleLowerCase('en')]
            if (color && !opponentLandColors.includes(color)) opponentLandColors.push(color)
          }
          for (const symbol of land.produced_mana ?? []) {
            const color = MANA_COLOR_BY_SYMBOL[symbol.toUpperCase()]
            if (color && color !== 'colorless' && !opponentLandColors.includes(color)) opponentLandColors.push(color)
          }
          for (const opt of land.landManaOptions ?? []) {
            if (opt !== 'colorless' && !opponentLandColors.includes(opt as ColoredMana)) {
              opponentLandColors.push(opt as ColoredMana)
            }
          }
        }
      }
    }
    const legendaryPermanentColors: ColoredMana[] = []
    if (ability?.manaChoice === 'legendaryPermanentColor') {
      for (const perm of controller?.battlefieldCards ?? []) {
        const [cardTypes = ''] = (perm.type_line ?? '').split(/\s+[—-]\s+/, 2)
        if (!/\bLegendary\b/i.test(cardTypes) || !/\bCreature\b|\bPlaneswalker\b/i.test(cardTypes)) continue
        for (const sym of perm.colors ?? []) {
          const color = MANA_COLOR_BY_SYMBOL[sym.toUpperCase()]
          if (color && color !== 'colorless' && !legendaryPermanentColors.includes(color)) legendaryPermanentColors.push(color)
        }
      }
    }
    const graveyardColors: ColoredMana[] = []
    if (ability?.manaChoice === 'graveyardColor') {
      for (const gCard of controller?.graveyardCards ?? []) {
        for (const sym of gCard.colors ?? []) {
          const color = MANA_COLOR_BY_SYMBOL[sym.toUpperCase()]
          if (color && color !== 'colorless' && !graveyardColors.includes(color)) graveyardColors.push(color)
        }
      }
    }
    const controlledLandColors: ColoredMana[] = []
    if (ability?.manaChoice === 'controlledLandColor' || ability?.manaChoice === 'controlledLandType') {
      const colorsByBasicType: Record<string, ColoredMana> = {
        plains: 'white', island: 'blue', swamp: 'black', mountain: 'red', forest: 'green',
      }
      for (const land of controller?.battlefieldCards ?? []) {
        const [cardTypes = '', subtypes = ''] = (land.type_line ?? '').split(/\s+[—-]\s+/, 2)
        if (!/\bLand\b/i.test(cardTypes)) continue
        for (const subtype of subtypes.split(/\s+/)) {
          const color = colorsByBasicType[subtype.toLocaleLowerCase('en')]
          if (color && !controlledLandColors.includes(color)) controlledLandColors.push(color)
        }
        for (const symbol of land.produced_mana ?? []) {
          const color = MANA_COLOR_BY_SYMBOL[symbol.toUpperCase()]
          if (color && color !== 'colorless' && !controlledLandColors.includes(color)) controlledLandColors.push(color)
        }
        for (const opt of land.landManaOptions ?? []) {
          if (opt !== 'colorless' && !controlledLandColors.includes(opt as ColoredMana)) {
            controlledLandColors.push(opt as ColoredMana)
          }
        }
      }
    }
    const allowedColors = ability?.manaChoice === 'colors' ? (ability.manaChoiceColors ?? [])
      : ability?.manaChoice === 'commanderColor' ? commanderColors
      : ability?.manaChoice === 'basicLandColor' ? basicLandColors
      : ability?.manaChoice === 'opponentLandColor' ? opponentLandColors
      : ability?.manaChoice === 'legendaryPermanentColor' ? legendaryPermanentColors
      : ability?.manaChoice === 'graveyardColor' ? graveyardColors
      : (ability?.manaChoice === 'controlledLandColor' || ability?.manaChoice === 'controlledLandType') ? controlledLandColors
      : allManaColors.map((entry) => entry.id)
    const colors = allManaColors.filter((entry) => allowedColors.includes(entry.id))
    if (colors.length === 0) {
      ctx.showTableNotice(ability?.manaChoice === 'basicLandColor'
        ? 'You control no basic land that can produce colored mana.'
        : ability?.manaChoice === 'opponentLandColor'
          ? 'No opponent controls a land that can produce colored mana.'
          : ability?.manaChoice === 'legendaryPermanentColor'
            ? 'You control no legendary creature or planeswalker with a color.'
            : ability?.manaChoice === 'graveyardColor'
              ? 'No colored cards in your graveyard.'
              : (ability?.manaChoice === 'controlledLandColor' || ability?.manaChoice === 'controlledLandType')
                ? 'You control no land that can produce colored mana.'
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
  // CR 608.2d: card-name choices (e.g. The Stone Brain) are chosen on resolution via the chooseName Search Card picker, not at activation time.

  return {
    ok: true,
    selectedManaColor,
    selectedManaColors,
    selectedHybridManaPayments,
    selectedCardName,
  }
}
