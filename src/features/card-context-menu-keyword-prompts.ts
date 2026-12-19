// Inline keyword prompt flows (Exhaust, Morph, Cycling) extracted from card-context-menu-actions.ts.

import type { BattlefieldCard, HandCard, SeatSnapshot, ServerResponse } from '../models.ts'
import type { ActivationDialog, PromptDialog } from '../ui/prompt-dialog.ts'
import type { CardContextMenuDeps } from './card-context-menu.ts'
import {
  findSearchKeywordAbility,
  type ExhaustAbilityDefinition,
} from './card-context-menu-visibility.ts'

export type KeywordPromptContext = {
  activationDialog: ActivationDialog
  promptDialog: PromptDialog
  getSeats: () => SeatSnapshot[]
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: CardContextMenuDeps['getSeatDisplayName']
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  activateKeywordAbility: CardContextMenuDeps['activateKeywordAbility']
  emitWithNotice: (
    eventName: string,
    payload: unknown,
    fallbackError: string,
    successText: (response: ServerResponse) => string,
  ) => void
}

export async function promptAndRunExhaustAbility(
  ctx: KeywordPromptContext,
  cardId: string,
  ability: ExhaustAbilityDefinition,
): Promise<void> {
  const { promptDialog, getSeats, getSeatDisplayName, activateKeywordAbility } = ctx
  let xValue: number | undefined
  if (ability.manaCostX === true) {
    const entered = await promptDialog.promptNumber(
      'Exhaust',
      'Choose a whole-number value for X (0–999).',
      { min: 0, max: 999, initial: 1, label: 'X', eyebrow: 'EXHAUST X' },
    )
    if (entered === null) return
    xValue = entered
  }
  let targetCardId: string | undefined
  let targetSeatId: number | undefined
  let targetSeatIds: number[] | undefined
  if (ability.targetPlayerChoice === 'anyNumber' || ability.targetPlayerChoice === 'exactlyTwo') {
    const exactlyTwo = ability.targetPlayerChoice === 'exactlyTwo'
    const candidates = getSeats().filter((candidateSeat) => candidateSeat.occupied && !candidateSeat.isEliminated)
    const indexes = await promptDialog.chooseMany(
      'Exhaust',
      exactlyTwo ? 'Choose exactly two players to target:' : 'Choose any number of players to target:',
      candidates.map((candidateSeat) => getSeatDisplayName(candidateSeat)),
      { min: exactlyTwo ? 2 : 0, max: exactlyTwo ? 2 : candidates.length, eyebrow: 'TARGET PLAYERS' },
    )
    if (indexes === null) return
    targetSeatIds = indexes.map((index) => candidates[index].id)
  }
  if (ability.targetFilter === 'anyDamageTarget') {
    const choices: { label: string; cardId?: string; seatId?: number }[] = getSeats().flatMap((candidateSeat) => [
      ...(candidateSeat.isEliminated ? [] : [{
        label: `${getSeatDisplayName(candidateSeat)} (player)`,
        seatId: candidateSeat.id,
        cardId: undefined,
      }]),
      ...candidateSeat.battlefieldCards
        .filter((permanent) => /\b(?:Creature|Planeswalker|Battle)\b/i.test((permanent.type_line ?? '').split('—', 1)[0]))
        .map((permanent) => ({
          label: `${permanent.name} — ${getSeatDisplayName(candidateSeat)}`,
          cardId: permanent.id,
          seatId: undefined,
        })),
    ])
    const index = await promptDialog.chooseOne(
      'Exhaust',
      'Choose an any-target player or permanent:',
      choices.map((choice) => choice.label),
      { eyebrow: 'CHOOSE TARGET' },
    )
    if (index === null) return
    targetCardId = choices[index].cardId
    targetSeatId = choices[index].seatId
  }
  let costCardIds: string[] | undefined
  if (ability.additionalPermanentCost?.count === 'waterbend') {
    const candidates = (getSeats().find((candidateSeat) => candidateSeat.isMine)?.battlefieldCards ?? [])
      .filter((permanent) => {
        if ((permanent.rotation ?? 0) !== 0
          || permanent.id === cardId && ability.allowSourceAdditionalCost !== true) return false
        const types = (permanent.type_line ?? '').split('—', 1)[0]
        return /\bArtifact\b/i.test(types) || /\bCreature\b/i.test(types)
      })
    const maximum = ability.waterbendManaDiscount ?? 3
    const indexes = await promptDialog.chooseMany(
      'Waterbend',
      `Choose up to ${maximum} artifacts and/or creatures to tap (or 0 to pay fully with mana):`,
      candidates.map((permanent) => permanent.name),
      { min: 0, max: Math.min(maximum, candidates.length), eyebrow: 'WATERBEND' },
    )
    if (indexes === null) return
    costCardIds = indexes.map((index) => candidates[index].id)
  }
  activateKeywordAbility(cardId, 'exhaust', targetCardId, undefined,
    ability.abilityIndex, costCardIds, undefined, undefined, undefined, undefined,
    xValue, targetSeatId, targetSeatIds)
}

export async function promptAndRunMorph(
  ctx: KeywordPromptContext,
  cardId: string,
  morphCard: BattlefieldCard | undefined,
): Promise<void> {
  const { promptDialog, getSeats, activateKeywordAbility } = ctx
  const costParts = morphCard?.rulesKeywordAbilities?.morph?.costParts
  let costCardIds: string[] | undefined
  if (Array.isArray(costParts) && costParts.length > 0) {
    const mySeat = getSeats().find((candidateSeat) => candidateSeat.isMine)
    const [kind, part] = Object.entries(costParts[0])[0] ?? []
    const candidates = kind === 'reveal' ? mySeat?.handCards ?? []
      : (mySeat?.battlefieldCards ?? []).filter((permanent) => permanent.id !== cardId)
    const verb = kind === 'reveal' ? 'reveal' : kind === 'sacrifice' ? 'sacrifice' : 'return to hand'
    const count = part?.count ?? 1
    const indexes = await promptDialog.chooseMany(
      morphCard?.name ?? 'Morph',
      `Choose ${count} card${count === 1 ? '' : 's'} to ${verb} for the morph cost:`,
      candidates.map((candidate) => candidate.name),
      { min: 0, max: candidates.length, eyebrow: 'MORPH COST' },
    )
    if (indexes === null) return
    costCardIds = indexes.length > 0 ? indexes.map((index) => candidates[index].id) : undefined
  }
  activateKeywordAbility(cardId, 'morph', undefined, undefined, undefined, costCardIds)
}

export async function promptAndRunCycling(
  ctx: KeywordPromptContext,
  cardId: string,
  card: HandCard | undefined,
  ownCyclingLabel: string,
): Promise<void> {
  const { activationDialog, promptDialog, ownedSeat, showTableNotice, activateKeywordAbility, emitWithNotice } = ctx
  const hasCycling = card?.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'cycling') ?? false
  const cyclingAmount = card?.keywordValues?.Cycling
  const cyclingCost = card?.keywordCosts?.Cycling
    ?? (typeof cyclingAmount === 'number' && Number.isSafeInteger(cyclingAmount) ? { generic: cyclingAmount } : {})
  const hasCyclingCost = Object.keys(cyclingCost).length > 0
    && Object.values(cyclingCost).every((amount) =>
      typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0 && amount <= 999)
  const cyclingSearchAbilityName = findSearchKeywordAbility(card?.rulesKeywordAbilities)?.[0]
  const cyclingOffer = card?.rulesCycling
  let abilityName = cyclingOffer?.label ? cyclingOffer.ability : hasCycling && hasCyclingCost ? 'cycling' : cyclingSearchAbilityName
  if (abilityName === 'transmute') {
    activateKeywordAbility(cardId, 'transmute')
    return
  }
  // Its own cycling or the one a permanent grants it.
  if (cyclingOffer?.granted) {
    const pick = await activationDialog.ask({ kind: 'one', question: 'Which cycling ability?',
      options: [ownCyclingLabel, cyclingOffer.granted.label] })
    if (pick === null) return
    if (pick === 1) abilityName = cyclingOffer.granted.ability
  }
  let sacrificeCardId: string | undefined
  if (cyclingOffer?.sacrifice && abilityName !== 'granted-cycling') {
    const type = cyclingOffer.sacrifice
    const candidates = (ownedSeat()?.battlefieldCards ?? []).filter((permanent) =>
      new RegExp(`\\b${type}\\b`, 'i').test(permanent.type_line.split('//', 1)[0] ?? ''))
    if (candidates.length === 0) {
      showTableNotice(`You control no ${type.toLocaleLowerCase('en')} to sacrifice.`)
      return
    }
    const picks = await activationDialog.ask({ kind: 'many', question: `Choose a ${type.toLocaleLowerCase('en')} to sacrifice:`,
      options: candidates.map((permanent) => permanent.name), min: 1, max: 1 })
    if (picks === null) return
    sacrificeCardId = candidates[(picks as number[])[0] ?? 0]?.id
  }
  let xValue: number | undefined
  if (cyclingOffer?.x === true && abilityName === 'cycling') {
    const entered = await promptDialog.promptNumber(
      cyclingOffer.label ?? 'Cycling',
      `Choose X for ${cyclingOffer.label ?? 'Cycling'} (0–99):`,
      { min: 0, max: 99, initial: 0, label: 'X', eyebrow: 'CYCLING X' },
    )
    if (entered === null) return
    xValue = entered
  }
  emitWithNotice(
    'cycle-card',
    { cardId, ...(abilityName ? { abilityName } : {}), ...(xValue === undefined ? {} : { xValue }),
      ...(sacrificeCardId ? { sacrificeCardId } : {}) },
    'Unable to cycle that card.',
    (response) => `${response.cardName ?? 'Card'}'s ${response.ability ?? 'Cycling'} ability added to the stack.`,
  )
}
