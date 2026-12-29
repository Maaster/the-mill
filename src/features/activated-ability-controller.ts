// Activated ability controller: mode/target/graveyard activation prompts, cost/X/mana prompt orchestration
// (land-ability-activation.ts), and 'activate-land-ability' socket submission with auto-tap retry.

import type { BattlefieldCard, LandManaAbilityOption, SeatSnapshot, TurnState } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { ActivationDialog, PromptDialog } from '../ui/prompt-dialog.ts'
import type { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import type { TargetGroupValue } from './target-group-prompt.ts'
import {
  canTargetBattlefieldPermanent,
  canTargetGraveyardCard,
  emitWithTargetGroupLoop,
  isPermanentCurrentlyCreature,
  tryAutoTapForManaCost,
  type SeatDisplayNameFn,
} from './action-declaration-pipeline.ts'
import type { LandActivatedAbility } from './ability-labels.ts'
import {
  collectManaAndNameChoices,
  collectPermanentCostChoices,
  collectXAndCounterChoices,
  type LandAbilityPromptContext,
} from './land-ability-activation.ts'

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
    eyebrow: 'DECISION',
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
  sourceCardId?: string,
): Promise<{ ok: true; secondTargetCardId?: string } | { ok: false }> {
  if (!ability?.secondTargetFilter) return { ok: true }
  const seats = ctx.getSeats()
  const turnState = ctx.getTurnState()
  const actorSeat = seats.find((s) => s.isMine)
  const sourceCard = sourceCardId
    ? seats.flatMap((s) => [...s.battlefieldCards, ...s.handCards, ...s.graveyardCards]).find((c) => c.id === sourceCardId)
    : undefined
  const candidates = seats.flatMap((seat) => {
    const cards = ability.secondTargetFilter === 'exileCreatureWithMemory' ? seat.exileCards : seat.battlefieldCards
    return cards
      .filter((permanent) => (ability.secondTargetCanMatchTarget === true || permanent.id !== targetCardId)
        && (ability.secondTargetFilter === 'exileCreatureWithMemory'
          ? /\bCreature\b/i.test(permanent.type_line ?? '') && 'counters' in permanent && (permanent.counters?.memory ?? 0) > 0
          : ability.secondTargetFilter === 'creature' ? isPermanentCurrentlyCreature(permanent as BattlefieldCard)
            : ability.secondTargetFilter === 'artifactOrCreature'
              ? /\bArtifact\b/i.test(permanent.type_line ?? '') || isPermanentCurrentlyCreature(permanent as BattlefieldCard)
              : /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(permanent.type_line ?? ''))
        && (!ability.secondTargetMustBeBlocking || (turnState.blockers ?? []).some((b) => b.cardId === permanent.id))
        && (!ability.targetMustBeBlocking
          || seats.find((targetSeat) => targetSeat.battlefieldCards.some((t) => t.id === targetCardId))?.id === seat.id)
        && (ability.secondTargetController !== 'opponent' || !seat.isMine)
        && (ability.secondTargetController !== 'controller' || seat.isMine)
        && (ability.secondTargetIsCost === true
          || ability.secondTargetFilter === 'exileCreatureWithMemory'
          || canTargetBattlefieldPermanent(permanent as BattlefieldCard, seat, actorSeat, turnState, false, sourceCard, 'activatedAbility', seats)))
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
    eyebrow: ability.secondTargetIsCost ? 'DECISION' : 'TARGETING',
    question: `Choose ${ability.secondTargetIsCost
      ? 'a permanent to pay the counter-removal cost from'
      : ability.secondTargetOptional ? 'a second target'
        : ability.secondTargetFilter === 'exileCreatureWithMemory' ? 'a creature card with a memory counter in exile'
          : `the second ${ability.secondTargetFilter} to target`}:`,
    options: candidates.map(({ seat, permanent }) => `${permanent.name} — ${ctx.getSeatDisplayName(seat)}`),
    optionCardIds: candidates.map(({ permanent }) => permanent.id),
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
    && seat.battlefieldCards.some((permanent) => isPermanentCurrentlyCreature(permanent)))
  if (opponents.length === 0) {
    ctx.showTableNotice('No opponent controls a creature to choose for the fight.')
    return { ok: false }
  }
  const index = await ctx.activationDialog.ask({
    kind: 'one',
    eyebrow: 'DECISION',
    question: 'Choose an opponent to select a creature:',
    options: opponents.map((seat) => ctx.getSeatDisplayName(seat)),
    optionSeatIds: opponents.map((seat) => seat.id),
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
  const seats = ctx.getSeats()
  const actorSeat = seats.find((s) => s.isMine)

  if (ability?.graveyardTargetFilter) {
    const graveyardOwners = ability.graveyardTargetController === 'any'
      ? seats
      : seats.filter((seat) => seat.isMine)
    const candidates = graveyardOwners.flatMap((seat) => (seat.graveyardCards ?? [])
      .filter((graveyardCard) => matchesGraveyardFilter(graveyardCard, ability.graveyardTargetFilter, ability.additionalPermanentCost?.subtype)
        && canTargetGraveyardCard(graveyardCard, actorSeat, seats))
      .map((graveyardCard) => ({ graveyardCard, seat })))
    if (candidates.length === 0) {
      ctx.showTableNotice(ability.graveyardTargetController === 'any'
        ? 'There are no legal cards in any graveyard for that artifact ability.'
        : 'There are no legal cards in your graveyard for that land ability.')
      return { ok: false }
    }
    const index = await ctx.activationDialog.ask({
      kind: 'one',
      eyebrow: 'TARGETING',
      question: `Choose a card ${ability.graveyardTargetController === 'any' ? 'in a graveyard' : 'in your graveyard'}:`,
      options: candidates.map(({ graveyardCard, seat }) => `${graveyardCard.name}${ability.graveyardTargetController === 'any' ? ` — ${ctx.getSeatDisplayName(seat)}` : ''}`),
      optionCardIds: candidates.map(({ graveyardCard }) => graveyardCard.id),
      ...(ability.optionalGraveyardTarget ? { noneLabel: 'No target' } : {}),
    })
    if (index === null) return { ok: false }
    graveyardCardId = index === -1 ? undefined : candidates[index].graveyardCard.id
  }

  if (ability?.graveyardCostCount !== undefined) {
    const graveyardCards = (seats.find((seat) => seat.isMine)?.graveyardCards ?? [])
      .filter((candidate) => candidate.id !== graveyardCardId
        && matchesGraveyardFilter(candidate, ability.graveyardCostFilter, ability.additionalPermanentCost?.subtype))
    if (graveyardCards.length < ability.graveyardCostCount) {
      ctx.showTableNotice('You do not have enough eligible graveyard cards to pay that cost.')
      return { ok: false }
    }
    const indexes = await ctx.activationDialog.ask({
      kind: 'many',
      eyebrow: 'DECISION',
      question: `Choose ${ability.graveyardCostCount} cards in your graveyard to exile:`,
      options: graveyardCards.map((candidate) => candidate.name),
      optionCardIds: graveyardCards.map((candidate) => candidate.id),
      min: ability.graveyardCostCount,
      max: ability.graveyardCostCount,
    })
    if (indexes === null) return { ok: false }
    graveyardCostCardIds = indexes.map((index) => graveyardCards[index].id)
  } else if (ability?.graveyardCostTotalManaValue !== undefined) {
    const graveyardCards = (seats.find((seat) => seat.isMine)?.graveyardCards ?? []).filter((c) => !c.isToken)
    if (!graveyardCards.some((candidate) => Number.isFinite(candidate.cmc))) {
      ctx.showTableNotice('You do not have cards in your graveyard to collect evidence.')
      return { ok: false }
    }
    const required = ability.graveyardCostTotalManaValue
    const indexes = await ctx.activationDialog.ask({
      kind: 'many',
      eyebrow: 'DECISION',
      question: `Collect Evidence ${required}: choose cards in your graveyard with total mana value ${required} or more:`,
      options: graveyardCards.map((candidate) => `${candidate.name} (${candidate.cmc ?? 0})`),
      optionCardIds: graveyardCards.map((candidate) => candidate.id),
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

type ActivatedAbilityControllerDeps = {
  socket: TableSocket
  activationDialog: ActivationDialog
  promptDialog: PromptDialog
  autoTapDialog?: ReturnType<typeof createAutoTapDialogController>
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat?: () => SeatSnapshot | undefined
  getSeatDisplayName: SeatDisplayNameFn
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  getLandManaAbilityChoices?: (card: BattlefieldCard) => LandManaAbilityOption[]
  isLandManaOptionAvailable?: (cardId: string, option: LandManaAbilityOption) => boolean
}

export function createActivatedAbilityController(deps: ActivatedAbilityControllerDeps) {
  const {
    socket,
    activationDialog,
    promptDialog,
    autoTapDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    getLandManaAbilityChoices,
    isLandManaOptionAvailable,
  } = deps

  const promptCtx: LandAbilityPromptContext = {
    activationDialog,
    getSeats,
    getTurnState,
    getSeatDisplayName,
    showTableNotice,
  }

  async function activateLandAbilityRequest(
    cardId: string,
    abilityIndex: number,
    targetCardId?: string,
    initialAbility?: LandActivatedAbility,
    initialTargetSeatId?: number,
    targetStackObjectId?: string,
    selectedXValue?: number,
    selectedTargetSeatIds?: number[],
    damageTargetSeatId?: number,
    selectedDamageSourceCardId?: string,
    selectedTargetCardIds?: string[],
    targetDivisions?: number[],
  ): Promise<void> {
    const modeRes = await collectActivationModeChoice(promptCtx, initialAbility)
    if (!modeRes.ok) return
    const ability = modeRes.ability

    const secondTargetRes = await collectSecondTargetChoice(promptCtx, ability, targetCardId, cardId)
    if (!secondTargetRes.ok) return

    const opponentRes = await collectOpponentTargetChoice(promptCtx, ability, initialTargetSeatId)
    if (!opponentRes.ok) return

    const graveyardRes = await collectGraveyardChoices(promptCtx, ability)
    if (!graveyardRes.ok) return

    const permCostRes = await collectPermanentCostChoices(promptCtx, cardId, ability, selectedXValue)
    if (!permCostRes.ok) return

    const xCounterRes = await collectXAndCounterChoices(
      promptCtx,
      cardId,
      ability,
      secondTargetRes.secondTargetCardId,
      permCostRes.xValue,
    )
    if (!xCounterRes.ok) return

    const manaNameRes = await collectManaAndNameChoices(promptCtx, cardId, ability, xCounterRes.xValue)
    if (!manaNameRes.ok) return

    activationDialog.close()
    const sourceName = getSeats().flatMap((seat) => [...seat.battlefieldCards, ...(seat.graveyardCards ?? [])])
      .find((candidate) => candidate.id === cardId)?.name ?? 'this ability'

    emitWithTargetGroupLoop<TargetGroupValue[]>({
      socket,
      event: 'activate-land-ability',
      initialState: [],
      buildPayload: (targetGroups) => ({
        cardId,
        abilityIndex,
        ...(targetCardId ? { targetCardId } : {}),
        ...(opponentRes.targetSeatId !== undefined ? { targetSeatId: opponentRes.targetSeatId } : {}),
        ...(targetStackObjectId ? { targetStackObjectId } : {}),
        ...(secondTargetRes.secondTargetCardId ? { secondTargetCardId: secondTargetRes.secondTargetCardId } : {}),
        ...(xCounterRes.xValue !== undefined ? { xValue: xCounterRes.xValue } : {}),
        ...(permCostRes.discardCardId ? { discardCardId: permCostRes.discardCardId } : {}),
        ...(permCostRes.discardCardIds ? { discardCardIds: permCostRes.discardCardIds } : {}),
        ...(graveyardRes.graveyardCardId ? { graveyardCardId: graveyardRes.graveyardCardId } : {}),
        ...(graveyardRes.graveyardCostCardIds ? { graveyardCostCardIds: graveyardRes.graveyardCostCardIds } : {}),
        ...(permCostRes.sacrificeCreatureCardId ? { sacrificeCreatureCardId: permCostRes.sacrificeCreatureCardId } : {}),
        ...(permCostRes.sacrificeLandCardId ? { sacrificeLandCardId: permCostRes.sacrificeLandCardId } : {}),
        ...(permCostRes.additionalPermanentCostCardIds ? { additionalPermanentCostCardIds: permCostRes.additionalPermanentCostCardIds } : {}),
        ...(permCostRes.costPartPayments ? { costPayments: permCostRes.costPartPayments } : {}),
        ...(selectedTargetSeatIds ? { selectedTargetSeatIds } : {}),
        ...(selectedTargetCardIds ? { targetCardIds: selectedTargetCardIds } : {}),
        ...(targetDivisions ? { targetDivisions } : {}),
        ...(damageTargetSeatId !== undefined ? { damageTargetSeatId } : {}),
        ...(manaNameRes.selectedManaColor ? { manaColor: manaNameRes.selectedManaColor } : {}),
        ...(manaNameRes.selectedManaColors ? { manaColors: manaNameRes.selectedManaColors } : {}),
        ...(manaNameRes.selectedHybridManaPayments ? { hybridManaPayments: manaNameRes.selectedHybridManaPayments } : {}),
        ...(manaNameRes.selectedCardName ? { chosenCardName: manaNameRes.selectedCardName } : {}),
        ...(xCounterRes.secondTargetCounterRemovals ? { secondTargetCounterRemovals: xCounterRes.secondTargetCounterRemovals } : {}),
        ...(xCounterRes.sourceCounterRemovals ? { sourceCounterRemovals: xCounterRes.sourceCounterRemovals } : {}),
        ...(modeRes.modeChoiceId ? { modeChoiceId: modeRes.modeChoiceId } : {}),
        ...(selectedDamageSourceCardId ? { chosenDamageSourceCardId: selectedDamageSourceCardId } : {}),
        ...(ability?.targetGroups ? { askTargetGroups: true, targetGroups } : {}),
      }),
      applyTargetGroup: (targetGroups, _choice, value) => [...targetGroups, value],
      sourceName,
      getSeats,
      getSeatDisplayName,
      promptDialog,
      onNeededManaCost: (state, response, retry) => {
        if (!autoTapDialog || !getLandManaAbilityChoices || !isLandManaOptionAvailable) return false
        const excludedIds = new Set<string>()
        if (ability?.tapCost === true || ability?.sacrificeSource === true || ability?.exileSource === true) {
          excludedIds.add(cardId)
        }
        if (permCostRes.sacrificeCreatureCardId) excludedIds.add(permCostRes.sacrificeCreatureCardId)
        if (permCostRes.sacrificeLandCardId) excludedIds.add(permCostRes.sacrificeLandCardId)
        for (const id of permCostRes.additionalPermanentCostCardIds ?? []) excludedIds.add(id)
        for (const payment of permCostRes.costPartPayments ?? []) {
          for (const id of payment.cardIds ?? []) excludedIds.add(id)
        }
        return tryAutoTapForManaCost({
          socket,
          currentSeat: ownedSeat ? ownedSeat() : getSeats().find((seat) => seat.isMine),
          response,
          actionName: sourceName,
          autoTapDialog,
          getLandManaAbilityChoices,
          isLandManaOptionAvailable: (candidateId, option) =>
            !excludedIds.has(candidateId) && isLandManaOptionAvailable(candidateId, option),
          onError: (message) => showTableNotice(message),
          onPausedForChoice: () => {
            showTableNotice('Resolve the replacement effect choice before activating this ability.', 'success')
          },
          onTapped: () => retry(state),
        })
      },
      onResult: (error, response) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to activate that land ability.')
        else {
          showTableNotice(`${response.cardName ?? 'Land'} activated its ability.`, 'success')
        }
      },
    })
  }

  return { activateLandAbilityRequest }
}
