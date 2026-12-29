// Shared card-context-menu types, search-keyword lookup, and inline keyword prompt flows (Exhaust, Morph, Cycling).

import type {
  BattlefieldCard,
  ClientToServerEvents,
  ContextSearchZone,
  HandCard,
  LandManaAbilityOption,
  RulesKeywordAbilityDefinition,
  RulesKeywordAbilitySummary,
  SeatSnapshot,
  ServerResponse,
  TurnState,
} from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { ActivationDialog, PromptDialog } from '../ui/prompt-dialog.ts'
import { isValidManaCost } from '../../shared/mana-cost.ts'
import {
  canTargetBattlefieldPermanent,
  canTargetPlayer,
  isPermanentCurrentlyCreature,
} from './action-declaration-pipeline.ts'
import type { createAbilityActivationController } from './ability-activation-controller.ts'
import type { LandSourceZone, PlayLandChoices } from './land-controller.ts'
import type { initializeLibraryActions } from './library-actions.ts'
import type { SpellSourceZone } from './spell-cast-types.ts'

export type ExhaustAbilityDefinition = NonNullable<RulesKeywordAbilitySummary['exhaust']>[number]

export type NoticeSocketEvent =
  | 'set-conspiracy-agenda'
  | 'reveal-conspiracy-agenda'
  | 'cast-companion'
  | 'discard-card'
  | 'unassign-blocker'
  | 'take-special-action'
  | 'cycle-card'

export type CardContextMenuDeps = {
  socket: TableSocket
  activationDialog: ActivationDialog
  promptDialog: PromptDialog
  libraryActions: ReturnType<typeof initializeLibraryActions>
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  isTableReadOnly?: () => boolean
  getSelectedBattlefieldCardIds: () => Set<string>
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  getCardActionIds: (cardId: string | undefined) => string[]
  getActionBattlefieldCards: (cardId: string | undefined) => BattlefieldCard[]
  emitCardAction: (
    cardIds: string[],
    fallbackError: string,
    emitOne: (cardId: string, acknowledge: (error: Error | null, response: ServerResponse) => void) => void,
    successMessage?: string,
  ) => void
  openRulesCastDialog: (card: SeatSnapshot['handCards'][number], sourceZone?: SpellSourceZone) => void
  playLand: (cardId: string, choices?: PlayLandChoices, sourceZone?: LandSourceZone) => void
  requestLandManaChoice: (cardId: string, options: LandManaAbilityOption[]) => void
  getLandManaAbilityChoices: (card: BattlefieldCard | undefined) => LandManaAbilityOption[]
  getLandManaAbilityLabel: (option: LandManaAbilityOption) => string
  openRegenerateCostDialog: ReturnType<typeof createAbilityActivationController>['openRegenerateCostDialog']
  openEquipCostDialog: ReturnType<typeof createAbilityActivationController>['openEquipCostDialog']
  activateKeywordAbility: ReturnType<typeof createAbilityActivationController>['activateKeywordAbility']
  openKeywordAbilityTargetDialog: ReturnType<typeof createAbilityActivationController>['openKeywordAbilityTargetDialog']
  openSpecializeAbilityDialog: ReturnType<typeof createAbilityActivationController>['openSpecializeAbilityDialog']
  openCrewAbilityDialog: ReturnType<typeof createAbilityActivationController>['openCrewAbilityDialog']
  openCraftAbilityDialog: ReturnType<typeof createAbilityActivationController>['openCraftAbilityDialog']
  runLandActivation: ReturnType<typeof createAbilityActivationController>['runLandActivation']
  getLandActivatedAbilityLabel: ReturnType<typeof createAbilityActivationController>['getLandActivatedAbilityLabel']
  getKeywordAbilityManaCost: ReturnType<typeof createAbilityActivationController>['getKeywordAbilityManaCost']
  openCombatChoice: (kind: 'attacker' | 'blocker', cardId: string) => void
  openLibrarySearch: (seatId: number, zone?: ContextSearchZone) => void
  moveCardToLibrary: (id: string, targetSeatId: number, position?: 'top' | 'bottom') => Promise<void>
  sortOwnedHandByManaValue: (seatId: number) => Promise<void>
  openCardInspect?: (cardId: string) => void
  openAskJudge?: (cardId: string) => void
  openChangePrinting?: (cardId: string) => void
  paySearchLockExemption?: (cardId: string, cardName?: string) => void
  discardCirclingVultures?: (cardId: string) => void
}

export function findSearchKeywordAbility(
  abilities: RulesKeywordAbilitySummary | undefined,
): [string, RulesKeywordAbilityDefinition] | undefined {
  for (const [name, ability] of Object.entries(abilities ?? {})) {
    if (Array.isArray(ability)) continue
    if (ability?.searchKind !== undefined) return [name, ability]
  }
}

export type KeywordPromptContext = {
  activationDialog: ActivationDialog
  promptDialog: PromptDialog
  getSeats: () => SeatSnapshot[]
  getTurnState?: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: CardContextMenuDeps['getSeatDisplayName']
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  activateKeywordAbility: CardContextMenuDeps['activateKeywordAbility']
  emitWithNotice: <Ev extends NoticeSocketEvent>(
    eventName: Ev,
    payload: Parameters<ClientToServerEvents[Ev]>[0],
    fallbackError: string,
    successText: (response: ServerResponse) => string,
  ) => void
}

export async function promptAndRunExhaustAbility(
  ctx: KeywordPromptContext,
  cardId: string,
  ability: ExhaustAbilityDefinition,
): Promise<void> {
  const { promptDialog, getSeats, getTurnState, ownedSeat, getSeatDisplayName, showTableNotice, activateKeywordAbility } = ctx
  const seats = getSeats()
  const turnState = getTurnState?.() ?? ({ stack: [], attackers: [], blockers: [] } as unknown as TurnState)
  const actorSeat = ownedSeat() ?? seats.find((s) => s.isMine)
  const sourceCard = seats.flatMap((s) => s.battlefieldCards).find((c) => c.id === cardId)
  let xValue: number | undefined
  if (ability.manaCostX === true) {
    const entered = await promptDialog.promptNumber(
      sourceCard?.name ?? 'Exhaust',
      'Choose a whole-number value for X (0–999).',
      { min: 0, max: 999, initial: 1, label: 'X', eyebrow: 'DECISION' },
    )
    if (entered === null) return
    xValue = entered
  }
  let targetCardId: string | undefined
  let targetSeatId: number | undefined
  let targetSeatIds: number[] | undefined
  if (ability.targetPlayerChoice === 'anyNumber' || ability.targetPlayerChoice === 'exactlyTwo') {
    const exactlyTwo = ability.targetPlayerChoice === 'exactlyTwo'
    const candidates = seats.filter((candidateSeat) =>
      canTargetPlayer(candidateSeat, actorSeat, turnState, sourceCard, 'activatedAbility'))
    if (exactlyTwo && candidates.length < 2) {
      showTableNotice('There are not enough legal player targets for that Exhaust ability.')
      return
    }
    const indexes = await promptDialog.chooseMany(
      sourceCard?.name ?? 'Exhaust',
      exactlyTwo ? 'Choose exactly two players to target:' : 'Choose any number of players to target:',
      candidates.map((candidateSeat) => getSeatDisplayName(candidateSeat)),
      {
        min: exactlyTwo ? 2 : 0,
        max: exactlyTwo ? 2 : candidates.length,
        eyebrow: 'TARGETING',
        optionSeatIds: candidates.map((candidateSeat) => candidateSeat.id),
      },
    )
    if (indexes === null) return
    targetSeatIds = indexes.map((index) => candidates[index].id)
  }
  if (ability.targetFilter === 'anyDamageTarget') {
    const choices: { label: string; cardId?: string; seatId?: number }[] = seats.flatMap((candidateSeat) => [
      ...(canTargetPlayer(candidateSeat, actorSeat, turnState, sourceCard, 'activatedAbility')
        ? [{
          label: `${getSeatDisplayName(candidateSeat)} (player)`,
          seatId: candidateSeat.id,
          cardId: undefined,
        }]
        : []),
      ...candidateSeat.battlefieldCards
        .filter((permanent) => (isPermanentCurrentlyCreature(permanent) || /\b(?:Planeswalker|Battle)\b/i.test((permanent.type_line ?? '').split('—', 1)[0]))
          && canTargetBattlefieldPermanent(permanent, candidateSeat, actorSeat, turnState, false, sourceCard, 'activatedAbility', seats))
        .map((permanent) => ({
          label: `${permanent.name} — ${getSeatDisplayName(candidateSeat)}`,
          cardId: permanent.id,
          seatId: undefined,
        })),
    ])
    if (choices.length === 0) {
      showTableNotice('There are no legal targets for that Exhaust ability.')
      return
    }
    const index = await promptDialog.chooseOne(
      sourceCard?.name ?? 'Exhaust',
      'Choose a target player or permanent:',
      choices.map((choice) => choice.label),
      {
        eyebrow: 'TARGETING',
        optionCardIds: choices.map((choice) => choice.cardId),
        optionSeatIds: choices.map((choice) => choice.seatId),
      },
    )
    if (index === null) return
    targetCardId = choices[index].cardId
    targetSeatId = choices[index].seatId
  }
  let costCardIds: string[] | undefined
  if (ability.additionalPermanentCost?.count === 'waterbend') {
    const candidates = (seats.find((candidateSeat) => candidateSeat.isMine)?.battlefieldCards ?? [])
      .filter((permanent) => {
        if ((permanent.rotation ?? 0) !== 0
          || permanent.id === cardId && ability.allowSourceAdditionalCost !== true) return false
        const types = (permanent.type_line ?? '').split('—', 1)[0]
        return /\bArtifact\b/i.test(types) || isPermanentCurrentlyCreature(permanent)
      })
    const maximum = ability.waterbendManaDiscount ?? 3
    const indexes = await promptDialog.chooseMany(
      sourceCard?.name ?? 'Waterbend',
      `Choose up to ${maximum} artifacts and/or creatures to tap (or 0 to pay fully with mana):`,
      candidates.map((permanent) => permanent.name),
      {
        min: 0,
        max: Math.min(maximum, candidates.length),
        eyebrow: 'DECISION',
        optionCardIds: candidates.map((permanent) => permanent.id),
      },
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
      {
        min: 0,
        max: candidates.length,
        eyebrow: 'DECISION',
        optionCardIds: candidates.map((candidate) => candidate.id),
      },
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
  const hasCyclingCost = isValidManaCost(cyclingCost)
  const cyclingSearchAbilityName = findSearchKeywordAbility(card?.rulesKeywordAbilities)?.[0]
  const cyclingOffer = card?.rulesCycling
  let abilityName = cyclingOffer?.label ? cyclingOffer.ability : hasCycling && hasCyclingCost ? 'cycling' : cyclingSearchAbilityName
  if (abilityName === 'transmute') {
    activateKeywordAbility(cardId, 'transmute')
    return
  }
  if (cyclingOffer?.granted) {
    if (card) activationDialog.open(card.name, 'DECISION')
    const pick = await activationDialog.ask({ kind: 'one', eyebrow: 'DECISION', question: 'Which cycling ability?',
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
    if (card) activationDialog.open(card.name, 'DECISION')
    const picks = await activationDialog.ask({
      kind: 'many',
      eyebrow: 'DECISION',
      question: `Choose a ${type.toLocaleLowerCase('en')} to sacrifice:`,
      options: candidates.map((permanent) => permanent.name),
      optionCardIds: candidates.map((permanent) => permanent.id),
      min: 1,
      max: 1,
    })
    if (picks === null) return
    sacrificeCardId = candidates[(picks as number[])[0] ?? 0]?.id
  }
  let xValue: number | undefined
  if (cyclingOffer?.x === true && abilityName === 'cycling') {
    const entered = await promptDialog.promptNumber(
      cyclingOffer.label ?? 'Cycling',
      `Choose X for ${cyclingOffer.label ?? 'Cycling'} (0–99):`,
      { min: 0, max: 99, initial: 0, label: 'X', eyebrow: 'DECISION' },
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
