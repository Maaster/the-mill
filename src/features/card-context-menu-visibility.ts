// Declarative card context menu item builders: computes only the visible
// MenuItemDescriptor[] for the opened card, including labels, disabled states,
// tooltips, datasets, separators, and action callbacks.

import type {
  BattlefieldCard,
  CardContextMenuOptions,
  HandCard,
  KeywordManaCosts,
  RulesKeywordAbilitySummary,
  SeatSnapshot,
  TurnState,
} from '../models.ts'
import {
  findSearchKeywordAbility,
  type CardContextMenuDeps,
  type ExhaustAbilityDefinition,
} from './card-context-menu-keyword-prompts.ts'
import type { CardContextMenuActions } from './card-context-menu-actions.ts'
import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { isValidManaCost, manaCostText } from '../../shared/mana-cost.ts'
import { findCardAcrossSeats } from '../domain/card-lookup.ts'
import { getActivatedAbilityContextMenuLabel } from './ability-labels.ts'

export { findSearchKeywordAbility, isValidManaCost, type ExhaustAbilityDefinition }

export type MenuItemDescriptor = {
  action: string
  label: string
  disabled?: boolean
  danger?: boolean
  title?: string
  separatorBefore?: boolean
  separatorDataset?: Record<string, string>
  dataset?: Record<string, string>
  onSelect: () => void | Promise<void>
}

const manaLabel = (label: string, ability: { manaCost?: KeywordManaCosts } | undefined): string =>
  ability ? `${label} (${manaCostText(ability.manaCost)})` : label

const amountManaLabel = (label: string, ability: { amount?: number; manaCost?: KeywordManaCosts } | undefined): string =>
  ability ? `${label} ${ability.amount ?? '?'} (${manaCostText(ability.manaCost)})` : label

const BF_DATASET = { cardMenuGroup: 'battlefield' } as const

function addItem(
  items: MenuItemDescriptor[],
  visible: unknown,
  item: MenuItemDescriptor,
): void {
  if (visible) items.push(item)
}

type MenuBuildContext = {
  deps: CardContextMenuDeps
  actions: CardContextMenuActions
  cardId: string | undefined
  options: Required<Pick<CardContextMenuOptions, 'isTransformed' | 'showTransform' | 'showSort' | 'showBattlefield'>> & {
    tokenId?: string
  }
  seats: SeatSnapshot[]
  turnState: TurnState
  playerSeat: SeatSnapshot | undefined
  card: BattlefieldCard | undefined
  cardOwner: SeatSnapshot | undefined
  handCard: HandCard | undefined
  handOwner: SeatSnapshot | undefined
  graveyardCard: HandCard | undefined
  graveyardOwner: SeatSnapshot | undefined
  exileCard: HandCard | undefined
  exileOwner: SeatSnapshot | undefined
  commanderCard: HandCard | undefined
  commanderOwner: SeatSnapshot | undefined
  companionCard: HandCard | undefined
  companionOwner: SeatSnapshot | undefined
  kw: RulesKeywordAbilitySummary | undefined
  splitSecondOnStack: boolean
  isManualTabletopAllowed: boolean
  canActivateAtSorcerySpeed: (seatId: number | undefined) => boolean
  canActivateInZone: (owner: SeatSnapshot | undefined) => boolean
  canSpecialActionInZone: (owner: SeatSnapshot | undefined) => boolean
}

function buildCombatAndLandItems(ctx: MenuBuildContext): MenuItemDescriptor[] {
  const { deps, actions, cardId, options, seats, turnState, playerSeat, card, cardOwner, handCard, handOwner, graveyardCard, graveyardOwner, canActivateAtSorcerySpeed } = ctx
  const { socket, getLandManaAbilityChoices, getLandManaAbilityLabel } = deps
  const { showBattlefield } = options
  const items: MenuItemDescriptor[] = []
  const blockerAssignment = turnState.blockers?.find((item) => item.cardId === cardId)
  const combatDisabled = !socket.connected || !cardOwner?.isMine

  addItem(items, showBattlefield && turnState.rulesEnabled && turnState.step === 'declareAttackers' && turnState.activeSeatId === cardOwner?.id,
    { action: 'declare-attacker', label: 'Declare attacker', disabled: combatDisabled, dataset: BF_DATASET, onSelect: () => actions.combatChoice(cardId, 'attacker') })
  addItem(items, showBattlefield && turnState.rulesEnabled && turnState.step === 'declareBlockers' && cardOwner?.isMine,
    { action: 'assign-blocker', label: 'Assign blocker', disabled: combatDisabled, dataset: BF_DATASET, onSelect: () => actions.combatChoice(cardId, 'blocker') })
  addItem(items, showBattlefield && turnState.rulesEnabled && turnState.step === 'declareBlockers' && turnState.blockerCorrectionRequired === true && blockerAssignment && cardOwner?.isMine,
    { action: 'unassign-blocker', label: 'Unassign blocker', disabled: combatDisabled, dataset: BF_DATASET, onSelect: () => actions.unassignBlocker(cardId) })

  const hasPendingChoice = Boolean(
    turnState.pendingWardPayment
    || seats.some((seat) =>
      seat.pendingRulesChoice
      || seat.pendingDiscover
      || seat.pendingCascade
      || seat.pendingMadness
      || seat.pendingLandcycling
      || seat.pendingInspection,
    ),
  )
  const searchLockExemption = showBattlefield && turnState.rulesEnabled && cardId
    ? turnState.searchLockExemptions?.find((entry) => entry.cardId === cardId)
    : undefined
  addItem(items, searchLockExemption && playerSeat, {
    action: 'pay-search-lock-exemption',
    label: 'Pay {2}: Ignore Search Lock',
    disabled: !socket.connected
      || turnState.gameOver === true
      || turnState.prioritySeatId !== playerSeat?.id
      || hasPendingChoice,
    dataset: BF_DATASET,
    onSelect: () => actions.paySearchLockExemption(cardId, searchLockExemption?.cardName ?? card?.name),
  })

  const landManaAbilityChoices = getLandManaAbilityChoices(card)
  if (showBattlefield && turnState.rulesEnabled && landManaAbilityChoices.length > 0) {
    const landManaLabel = landManaAbilityChoices.length === 1 ? getLandManaAbilityLabel(landManaAbilityChoices[0]) : null
    const canTapOpponentLandWithPiracy = playerSeat?.canTapOpponentLandsForMana === true && !cardOwner?.isMine && /\bLand\b/i.test(card?.type_line ?? '')
    const manaTapActorSeatId = cardOwner?.isMine ? cardOwner.id : canTapOpponentLandWithPiracy ? playerSeat?.id : undefined
    items.push({
      action: 'tap-land', label: landManaLabel ?? 'Choose mana ability...', dataset: BF_DATASET,
      disabled: !socket.connected || manaTapActorSeatId === undefined || turnState.prioritySeatId !== manaTapActorSeatId || (card?.rotation ?? 0) !== 0 || turnState.gameOver === true,
      onSelect: () => actions.tapLand(cardId),
    })
  }

  const rawSourceCard = showBattlefield ? card : handOwner?.isMine ? handCard : graveyardCard
  const indexedLandActivatedAbilities = (rawSourceCard?.landActivatedAbilities ?? [])
    .map((ability, index) => ({ ability, index }))
    .filter(({ ability }) => showBattlefield
      // RV47: a mana ability whose raised cost the pool can't pay (Gloom) isn't offered.
      ? ability.activationZone !== 'graveyard' && ability.activationZone !== 'hand' && ability.unpayable !== true
      : handOwner?.isMine
        ? ability.activationZone === 'hand'
        : ability.activationZone === 'graveyard')
  const hasHandLandAbilities = (handCard?.landActivatedAbilities ?? []).some((ability) => ability.activationZone === 'hand')
  const hasGraveyardLandAbilities = (graveyardCard?.landActivatedAbilities ?? []).some((ability) => ability.activationZone === 'graveyard')
  const activateLandOwner = showBattlefield ? cardOwner : hasHandLandAbilities ? handOwner : graveyardOwner

  if ((showBattlefield || hasHandLandAbilities || hasGraveyardLandAbilities) && turnState.rulesEnabled && indexedLandActivatedAbilities.length > 0) {
    const activateCard = showBattlefield ? card : hasHandLandAbilities ? handCard : graveyardCard
    for (const { ability, index } of indexedLandActivatedAbilities) {
      const requiresUntapped = showBattlefield
        && ability.untapSource !== true
        && ability.tapCost !== false
        && (ability as { loyaltyCost?: number }).loyaltyCost === undefined
        && ability.loyaltyCostX !== true
      const requiresTapped = showBattlefield && ability.untapSource === true
      items.push({
        action: 'activate-land',
        dataset: { ...BF_DATASET, abilityIndex: String(index) },
        label: getActivatedAbilityContextMenuLabel(ability, activateCard?.name),
        disabled: !socket.connected || !activateLandOwner?.isMine || turnState.prioritySeatId !== activateLandOwner.id
          || (requiresUntapped && (card?.rotation ?? 0) !== 0)
          || (requiresTapped && (card?.rotation ?? 0) === 0)
          || (ability.sorcerySpeed === true && !canActivateAtSorcerySpeed(activateLandOwner.id))
          || turnState.gameOver === true,
        onSelect: () => actions.activateLand(cardId, index),
      })
    }
  }

  return items
}

function buildKeywordAbilityItems(ctx: MenuBuildContext): MenuItemDescriptor[] {
  const {
    deps, actions, cardId, options, seats, turnState, card, cardOwner, handCard, handOwner,
    graveyardOwner, commanderCard, commanderOwner, companionCard, companionOwner, kw, splitSecondOnStack,
    canActivateAtSorcerySpeed, canActivateInZone,
  } = ctx
  const { socket } = deps
  const { showBattlefield } = options
  const items: MenuItemDescriptor[] = []
  const canBF = canActivateInZone(cardOwner)
  const canGY = canActivateInZone(graveyardOwner)
  const canHand = canActivateInZone(handOwner)
  const canCmd = canActivateInZone(commanderOwner)
  const bfSorcery = canActivateAtSorcerySpeed(cardOwner?.id)
  const gySorcery = canActivateAtSorcerySpeed(graveyardOwner?.id)
  const handSorcery = canActivateAtSorcerySpeed(handOwner?.id)
  const ninjutsuCombatStep = ['declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step ?? '')

  addItem(items, showBattlefield && kw?.adapt,
    { action: 'adapt', label: amountManaLabel('Adapt', kw?.adapt), disabled: !canBF || !Number.isSafeInteger(kw?.adapt?.amount), onSelect: () => actions.activateSimpleKeyword(cardId, 'adapt') })
  addItem(items, showBattlefield && kw?.monstrosity,
    { action: 'monstrosity', label: amountManaLabel('Monstrosity', kw?.monstrosity), disabled: !canBF || !Number.isSafeInteger(kw?.monstrosity?.amount), onSelect: () => actions.activateSimpleKeyword(cardId, 'monstrosity') })
  addItem(items, showBattlefield && kw?.outlast,
    { action: 'outlast', label: manaLabel('Outlast', kw?.outlast), disabled: !canBF || !bfSorcery || (card?.rotation ?? 0) !== 0 || !Number.isSafeInteger(kw?.outlast?.amount), onSelect: () => actions.activateSimpleKeyword(cardId, 'outlast') })
  addItem(items, showBattlefield && kw?.levelUp,
    { action: 'level-up', label: manaLabel('Level Up', kw?.levelUp), disabled: !canBF || !bfSorcery || !kw?.levelUp?.manaCost, onSelect: () => actions.activateSimpleKeyword(cardId, 'levelUp') })
  addItem(items, showBattlefield && kw?.craft,
    { action: 'craft', label: manaLabel('Craft', kw?.craft), disabled: !canBF || !bfSorcery || card?.isTransformed === true || !kw?.craft?.manaCost, onSelect: () => actions.craft(cardId) })
  addItem(items, showBattlefield && kw?.transfigure,
    { action: 'transfigure', label: manaLabel('Transfigure', kw?.transfigure), disabled: !canBF || !bfSorcery || !kw?.transfigure?.manaCost, onSelect: () => actions.activateSimpleKeyword(cardId, 'transfigure') })
  addItem(items, handOwner?.isMine && kw?.transmute, {
    action: 'transmute', label: manaLabel('Transmute', kw?.transmute),
    disabled: !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== handOwner?.id
      || !kw?.transmute?.manaCost || !isValidManaCost(kw.transmute.manaCost) || !handSorcery || turnState.gameOver === true,
    onSelect: () => actions.activateSimpleKeyword(cardId, 'transmute'),
  })
  addItem(items, handOwner?.isMine && kw?.channel,
    { action: 'channel', label: manaLabel('Channel', kw?.channel), disabled: !canHand || !kw?.channel?.manaCost || !isValidManaCost(kw.channel.manaCost), onSelect: () => actions.channel(cardId) })
  addItem(items, graveyardOwner?.isMine && kw?.scavenge,
    { action: 'scavenge', label: amountManaLabel('Scavenge', kw?.scavenge), disabled: !canGY || !gySorcery || !Number.isSafeInteger(kw?.scavenge?.amount), onSelect: () => actions.activateTargetedKeyword(cardId, 'graveyardCards', 'scavenge') })
  addItem(items, handOwner?.isMine && kw?.reinforce,
    { action: 'reinforce', label: amountManaLabel('Reinforce', kw?.reinforce), disabled: !canHand || !Number.isSafeInteger(kw?.reinforce?.amount) || splitSecondOnStack, onSelect: () => actions.activateTargetedKeyword(cardId, 'handCards', 'reinforce') })
  addItem(items, handOwner?.isMine && kw?.augment,
    { action: 'augment', label: manaLabel('Augment', kw?.augment), disabled: !canHand || !handSorcery || !kw?.augment?.manaCost, onSelect: () => actions.activateTargetedKeyword(cardId, 'handCards', 'augment') })

  const hasHandNinjutsu = handOwner?.isMine === true && Boolean(kw?.ninjutsu)
  const hasCommanderNinjutsu = commanderOwner?.isMine === true && Boolean(kw?.commanderNinjutsu)
  addItem(items, hasHandNinjutsu || hasCommanderNinjutsu, {
    action: 'ninjutsu',
    label: hasCommanderNinjutsu ? manaLabel('Commander ninjutsu', kw?.commanderNinjutsu) : manaLabel('Ninjutsu', kw?.ninjutsu),
    disabled: !(hasHandNinjutsu && canHand) && !(hasCommanderNinjutsu && canCmd)
      || !turnState.attackersFinalized || !ninjutsuCombatStep
      || (turnState.step === 'declareBlockers' && turnState.blockersFinalized !== true)
      || !(turnState.attackers ?? []).some((attack) =>
        seats.some((seat) => seat.isMine && seat.battlefieldCards.some((permanent) => permanent.id === attack.cardId))
        && !(turnState.blockers ?? []).some((blocker) => blocker.attackerId === attack.cardId)),
    onSelect: () => actions.ninjutsu(cardId),
  })
  addItem(items, turnState.rulesEnabled && commanderOwner?.isMine && Boolean(commanderCard?.rulesSpell), {
    action: 'cast-commander', label: 'Cast Commander',
    disabled: !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== commanderOwner?.id
      || turnState.pendingWardPayment != null || turnState.gameOver === true,
    onSelect: () => actions.castCommander(cardId),
  })
  addItem(items, companionOwner?.isMine && companionCard, {
    action: 'cast-companion', label: 'Cast Companion',
    disabled: !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== companionOwner?.id
      || turnState.activeSeatId !== companionOwner?.id || !['precombatMain', 'postcombatMain'].includes(turnState.step ?? '')
      || (turnState.stack ?? []).length > 0 || companionOwner?.companionHasBeenCast === true
      || turnState.pendingWardPayment != null || turnState.gameOver === true,
    onSelect: () => actions.castCompanion(cardId),
  })

  for (const [action, key, label] of [
    ['unearth', 'unearth', 'Unearth'],
    ['embalm', 'embalm', 'Embalm'],
    ['eternalize', 'eternalize', 'Eternalize'],
    ['encore', 'encore', 'Encore'],
  ] as const) {
    const ab = kw?.[key]
    addItem(items, graveyardOwner?.isMine && ab,
      { action, label: manaLabel(label, ab), disabled: !canGY || !gySorcery || !ab?.manaCost, onSelect: () => actions.activateSimpleKeyword(cardId, key) })
  }

  addItem(items, showBattlefield && kw?.regenerate, {
    action: 'regenerate',
    label: Array.isArray(kw?.regenerate?.manaCosts) ? 'Regenerate (choose a cost)' : manaLabel('Regenerate', kw?.regenerate),
    disabled: !canBF || (!kw?.regenerate?.manaCost && !kw?.regenerate?.manaCosts?.length),
    onSelect: () => actions.regenerate(cardId),
  })
  const canSpecialBF = ctx.canSpecialActionInZone(cardOwner)
  addItem(items, showBattlefield && kw?.morph,
    { action: 'morph', label: manaLabel(kw?.turnFaceUp || kw?.disguise ? 'Turn face up (Morph)' : 'Turn face up', kw?.morph), disabled: !canSpecialBF || !kw?.morph?.manaCost, onSelect: () => actions.morph(cardId) })
  addItem(items, showBattlefield && kw?.disguise,
    { action: 'disguise', label: manaLabel(kw?.turnFaceUp || kw?.morph ? 'Turn face up (Disguise)' : 'Turn face up', kw?.disguise), disabled: !canSpecialBF || !kw?.disguise?.manaCost, onSelect: () => actions.activateSimpleKeyword(cardId, 'disguise') })
  addItem(items, showBattlefield && kw?.turnFaceUp,
    { action: 'turn-face-up', label: manaLabel('Turn face up', kw?.turnFaceUp), disabled: !canSpecialBF || !kw?.turnFaceUp?.manaCost, onSelect: () => actions.activateSimpleKeyword(cardId, 'turnFaceUp') })

  if (showBattlefield && kw?.exhaust?.length) {
    for (const [index, ability] of kw.exhaust.entries()) {
      items.push({
        action: 'exhaust', label: `Exhaust (${manaCostText(ability.manaCost)})`,
        disabled: !canBF || Boolean(ability.used) || !ability.manaCost,
        dataset: { exhaustIndex: String(ability.abilityIndex ?? index) },
        onSelect: () => actions.runExhaustAbility(cardId, ability),
      })
    }
  }

  addItem(items, handOwner?.isMine && kw?.foretell,
    { action: 'foretell', label: manaLabel('Foretell', kw?.foretell), disabled: !ctx.canSpecialActionInZone(handOwner) || turnState.activeSeatId !== handOwner?.id && kw?.foretell?.anyTurn !== true || !kw?.foretell?.manaCost, onSelect: () => actions.activateSimpleKeyword(cardId, 'foretell') })
  addItem(items, handOwner?.isMine && kw?.plot,
    { action: 'plot', label: manaLabel('Plot', kw?.plot), disabled: !canHand || !handSorcery, onSelect: () => actions.activateSimpleKeyword(cardId, 'plot') })
  addItem(items, handOwner?.isMine && kw?.suspend, {
    action: 'suspend',
    label: `Suspend ${kw?.suspend?.amountX ? 'X' : kw?.suspend?.amount ?? '?'} (${kw?.suspend?.amountX ? '{X}' : ''}${manaCostText(kw?.suspend?.manaCost)})`,
    // SU1: an instant or a card with flash is suspended whenever it could be cast.
    disabled: !canHand || kw?.suspend?.sorcerySpeed !== false && !handSorcery || !Number.isSafeInteger(kw?.suspend?.amount) && kw?.suspend?.amountX !== true,
    onSelect: () => actions.suspend(cardId),
  })
  addItem(items, handOwner?.isMine && kw?.forecast, {
    action: 'forecast', label: manaLabel('Forecast', kw?.forecast),
    disabled: !socket.connected || !turnState.rulesEnabled || !kw?.forecast?.manaCost || !isValidManaCost(kw.forecast.manaCost)
      || turnState.activeSeatId !== handOwner?.id || turnState.step !== 'upkeep' || turnState.prioritySeatId !== handOwner?.id
      || handCard?.forecastUsedTurnNumber === turnState.turnNumber || turnState.pendingWardPayment != null || turnState.gameOver === true,
    onSelect: () => actions.forecast(cardId),
  })

  addItem(items, showBattlefield && kw?.equip, {
    action: 'equip',
    label: kw?.equip?.keyword === 'Attach'
      ? `Attach to opponent's creature (${manaCostText(kw.equip.manaCost)})`
      : kw?.equip?.manaCosts?.length ? 'Equip (choose a cost)' : manaLabel('Equip', kw?.equip),
    disabled: !canBF || !bfSorcery || (!kw?.equip?.manaCost && !kw?.equip?.manaCosts?.length),
    onSelect: () => actions.equip(cardId),
  })
  addItem(items, showBattlefield && kw?.auraSwap,
    { action: 'aura-swap', label: manaLabel('Aura Swap', kw?.auraSwap), disabled: !canBF || (kw?.auraSwap?.sorcerySpeed === true && !bfSorcery) || !kw?.auraSwap?.manaCost, onSelect: () => actions.activateTargetedKeyword(cardId, 'battlefieldCards', 'auraSwap') })
  addItem(items, showBattlefield && kw?.reconfigure,
    { action: 'reconfigure', label: `${card?.attachedToCardId ? 'Unattach' : 'Reconfigure'} (${manaCostText(kw?.reconfigure?.manaCost)})`, disabled: !canBF || !bfSorcery || !kw?.reconfigure?.manaCost, onSelect: () => actions.reconfigure(cardId) })
  addItem(items, showBattlefield && kw?.fortify,
    { action: 'fortify', label: manaLabel('Fortify', kw?.fortify), disabled: !canBF || !bfSorcery || !kw?.fortify?.manaCost, onSelect: () => actions.activateTargetedKeyword(cardId, 'battlefieldCards', 'fortify') })
  addItem(items, showBattlefield && kw?.crew,
    { action: 'crew', label: `Crew ${kw?.crew?.amount ?? '?'}`, disabled: !canBF || !bfSorcery || !Number.isSafeInteger(kw?.crew?.amount), onSelect: () => actions.crewOrSaddle(cardId, 'crew') })
  addItem(items, showBattlefield && kw?.saddle,
    { action: 'saddle', label: `Saddle ${kw?.saddle?.amount ?? '?'}`, disabled: !canBF || !bfSorcery || !Number.isSafeInteger(kw?.saddle?.amount), onSelect: () => actions.crewOrSaddle(cardId, 'saddle') })

  const stationAmount = kw?.station?.amount
  addItem(items, showBattlefield && kw?.station, {
    action: 'station',
    label: stationAmount != null && Number.isSafeInteger(stationAmount) ? `Station ${stationAmount}` : 'Station',
    disabled: !canBF || !bfSorcery || (stationAmount != null && (!Number.isSafeInteger(stationAmount) || stationAmount < 1)),
    onSelect: () => actions.activateTargetedKeyword(cardId, 'battlefieldCards', 'station'),
  })
  addItem(items, showBattlefield && kw?.powerUp,
    { action: 'power-up', label: manaLabel('Power-up', kw?.powerUp), disabled: !canBF || !kw?.powerUp?.manaCost || kw.powerUp.used === true, onSelect: () => actions.activateSimpleKeyword(cardId, 'powerUp') })
  addItem(items, showBattlefield && kw?.specialize,
    { action: 'specialize', label: manaLabel('Specialize', kw?.specialize), disabled: !canBF || !bfSorcery || !kw?.specialize?.manaCost || kw.specialize.used === true, onSelect: () => actions.specialize(cardId) })
  addItem(items, showBattlefield && kw?.clue,
    { action: 'clue', label: `Sacrifice Clue (${manaCostText(kw?.clue?.manaCost)})`, disabled: !canBF || !kw?.clue?.manaCost, onSelect: () => actions.activateSimpleKeyword(cardId, 'clue') })
  addItem(items, showBattlefield && kw?.blood,
    { action: 'blood', label: `Activate Blood (${manaCostText(kw?.blood?.manaCost)})`, disabled: !canBF || !kw?.blood?.manaCost || !(seats.find((seat) => seat.isMine)?.handCards.length), onSelect: () => actions.blood(cardId) })
  addItem(items, showBattlefield && kw?.boast, {
    action: 'boast', label: manaLabel('Boast', kw?.boast),
    disabled: !canBF || turnState.activeSeatId !== cardOwner?.id || !attackedThisTurn(turnState, card)
      || Boolean(turnState.boastedCardIdsThisTurn?.includes(card?.id ?? '')) || !kw?.boast?.manaCost,
    onSelect: () => actions.activateSimpleKeyword(cardId, 'boast'),
  })

  const agendaType = /\bDouble agenda\b/i.test(card?.oracle_text ?? '') ? 'double'
    : /\bHidden agenda\b/i.test(card?.oracle_text ?? '') ? 'hidden' : null
  addItem(items, showBattlefield && cardOwner?.isMine && agendaType && !card?.conspiracyAgenda,
    { action: 'set-agenda', label: 'Choose agenda', disabled: !socket.connected, onSelect: () => actions.setAgenda(cardId) })
  const agendaRevealed = card?.conspiracyAgenda?.revealed === true
  addItem(items, showBattlefield && card?.conspiracyAgenda && (cardOwner?.isMine || agendaRevealed), {
    action: 'reveal-agenda', disabled: !socket.connected || agendaRevealed,
    label: agendaRevealed ? `Agenda: ${card?.conspiracyAgenda?.chosenNames?.join(' / ') ?? ''}`
      : card?.conspiracyAgenda?.chosenNames?.length ? `Reveal agenda: ${card.conspiracyAgenda.chosenNames.join(' / ')}` : 'Reveal agenda',
    onSelect: () => actions.revealAgenda(cardId),
  })

  return items
}

function buildTabletopItems(ctx: MenuBuildContext): MenuItemDescriptor[] {
  const { deps, actions, cardId, options, playerSeat, card, isManualTabletopAllowed } = ctx
  const { showBattlefield, tokenId } = options
  const items: MenuItemDescriptor[] = []

  if (showBattlefield && card && isManualTabletopAllowed) {
    items.push(
      { action: 'toggle-counters', label: 'Toggle 1/1 Counter', dataset: BF_DATASET, onSelect: () => actions.emitSimpleCardAction(cardId, 'toggle-card-counters', 'Unable to toggle creature counters.') },
      { action: 'toggle-number-counter', label: 'Toggle Counter', dataset: BF_DATASET, onSelect: () => actions.emitSimpleCardAction(cardId, 'toggle-card-number-counter', 'Unable to toggle that counter.') },
      { action: 'denote-token', label: 'Denote Token', dataset: BF_DATASET, onSelect: () => actions.emitSimpleCardAction(cardId, 'denote-token', 'Unable to denote that card as a token.', 'Token badge added.') },
      { action: 'make-token-copy', label: 'Make Token Copy', dataset: BF_DATASET, onSelect: () => actions.emitSimpleCardAction(cardId, 'make-token-copy', 'Unable to create a token copy.', 'Token copies created.') },
    )
  }
  addItem(items, showBattlefield && card && playerSeat,
    { action: 'toggle-power-toughness', label: 'Toggle P/T', dataset: BF_DATASET, onSelect: () => actions.togglePowerToughness(cardId) })
  addItem(items, showBattlefield && tokenId && isManualTabletopAllowed,
    { action: 'create-token', label: 'Create Token', disabled: !deps.socket.connected || !isManualTabletopAllowed, dataset: BF_DATASET, onSelect: () => actions.createToken(cardId) })
  return items
}

function buildZoneCastAndHandItems(ctx: MenuBuildContext): MenuItemDescriptor[] {
  const { deps, actions, cardId, turnState, playerSeat, handCard, handOwner, graveyardCard, graveyardOwner, exileCard, exileOwner, canActivateAtSorcerySpeed } = ctx
  const { socket } = deps
  const items: MenuItemDescriptor[] = []

  const cycling = handCard?.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'cycling') ?? false
  const cyclingAmount = handCard?.keywordValues?.Cycling
  const cyclingCost = handCard?.keywordCosts?.Cycling ?? (typeof cyclingAmount === 'number' ? { generic: cyclingAmount } : {})
  const hasGenericCyclingCost = isValidManaCost(cyclingCost)
  const cyclingSearchAbility = findSearchKeywordAbility(handCard?.rulesKeywordAbilities)
  const cycleAbilityName = cycling && hasGenericCyclingCost ? 'cycling' : cyclingSearchAbility?.[0]
  const cycleAbility = cycleAbilityName === cyclingSearchAbility?.[0] ? cyclingSearchAbility?.[1] : undefined
  const cycleCost = cycleAbility?.manaCost ?? cyclingCost
  const hasCyclingCost = cycleAbility ? isValidManaCost(cycleCost) : hasGenericCyclingCost
  const cycleCostLabel = manaCostText(cycleCost)
  const cycleSearchDescription = cycleAbility?.searchLabel?.startsWith('card ')
    ? cycleAbility.searchLabel : `${cycleAbility?.searchLabel ?? 'matching'} card`
  const cyclingOffer = handCard?.rulesCycling

  if (handOwner?.isMine && handCard && (cycling || cyclingSearchAbility || cyclingOffer)) {
    const cycleLabel = cyclingOffer?.label ? cyclingOffer.label : hasCyclingCost
      ? cycleAbility ? `${cycleAbility.keyword} (${cycleCostLabel})` : `Cycle (${cyclingAmount} generic mana)`
      : 'Cycle (unsupported cost)'
    const cycleTitle = cyclingOffer?.label ? 'Pay this cost and discard this card.' : hasCyclingCost
      ? cycleAbility ? `Pay ${cycleCostLabel}, discard this card, then search your library for a ${cycleSearchDescription}.`
        : `Pay ${cyclingAmount} generic mana, discard this card, then draw a card.`
      : 'Only Cycling costs stored as a generic mana value are supported.'
    items.push({
      action: 'cycle', label: cycleLabel, title: cycleTitle,
      disabled: !socket.connected || !turnState.rulesEnabled || (!hasCyclingCost && !cyclingOffer)
        || Boolean(cycleAbility?.sorcerySpeed && !canActivateAtSorcerySpeed(handOwner.id))
        || turnState.prioritySeatId !== handOwner.id || turnState.pendingWardPayment != null || turnState.gameOver === true,
      onSelect: () => actions.cycle(cardId, cycleLabel),
    })
  }

  const gyCastDisabled = !socket.connected || !turnState.rulesEnabled
    || !graveyardOwner?.isMine || turnState.prioritySeatId !== graveyardOwner?.id
    || turnState.pendingWardPayment != null || turnState.gameOver === true
  const selfCastFromGraveyard = graveyardCard?.rulesSpell?.selfCastZone === 'graveyard'

  addItem(items, graveyardOwner?.isMine && (graveyardCard?.rulesSpell?.flashback || selfCastFromGraveyard),
    { action: 'flashback', label: selfCastFromGraveyard ? 'Cast from graveyard' : 'Cast with Flashback', disabled: gyCastDisabled, onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'graveyard') })

  const whispersteelActive = turnState.spellCastingPermissions?.some((permission) =>
    permission.controllerSeatId === playerSeat?.id && permission.graveyardSeatId === graveyardOwner?.id
    && (permission.duration === 'game' || permission.duration === 'endOfCurrentTurn' && permission.grantedAtTurnNumber === turnState.turnNumber)) === true
  addItem(items, whispersteelActive && /\bCreature\b/i.test(graveyardCard?.type_line ?? '') && graveyardCard?.rulesSpell !== undefined, {
    action: 'whispersteel', label: 'Cast with Whispersteel Dagger',
    disabled: !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== playerSeat?.id
      || turnState.activeSeatId !== playerSeat?.id || (turnState.step !== 'precombatMain' && turnState.step !== 'postcombatMain')
      || (turnState.stack ?? []).length > 0 || turnState.pendingWardPayment != null
      || turnState.gameOver === true,
    onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'whispersteelDagger'),
  })

  const mayhemLandPlay = Boolean(graveyardCard?.mayhemLandPlay && /\bLand\b/i.test(graveyardCard.type_line))
  addItem(items, graveyardOwner?.isMine && (graveyardCard?.rulesSpell?.mayhemCost || mayhemLandPlay) && turnState.discardedCardIdsThisTurn?.includes(graveyardCard?.id ?? ''),
    { action: 'mayhem', label: mayhemLandPlay ? 'Play land with Mayhem' : 'Cast with Mayhem', disabled: gyCastDisabled, onSelect: () => actions.mayhem(cardId) })

  const tabletCanPlay = Boolean(graveyardCard?.tabletPlayPermission?.controllerSeatId === graveyardOwner?.id
    && graveyardCard?.tabletPlayPermission?.grantedAtTurnNumber === turnState.turnNumber
    && (graveyardCard?.rulesSpell || /\bLand\b/i.test(graveyardCard?.type_line ?? '')))
  addItem(items, graveyardOwner?.isMine && tabletCanPlay,
    { action: 'tablet-play', label: 'Play with Tablet of Discovery', disabled: gyCastDisabled, onSelect: () => actions.tabletPlay(cardId) })

  const graveyardCastPermitted = Boolean(graveyardCard?.rulesSpell)
    && (graveyardCard?.graveyardCastPermission?.controllerSeatId === playerSeat?.id
      && graveyardCard?.graveyardCastPermission?.grantedAtTurnNumber === turnState.turnNumber
      || graveyardOwner?.isMine === true && graveyardCard?.rulesSpell?.graveyardCastPermitted === true)
  addItem(items, graveyardOwner?.isMine && graveyardCastPermitted, {
    action: 'graveyard-permission-cast', label: 'Cast from graveyard',
    disabled: !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== playerSeat?.id || turnState.pendingWardPayment != null || turnState.gameOver === true,
    onSelect: () => actions.graveyardPermissionCast(cardId),
  })

  const graveyardLandCanBePlayed = Boolean(graveyardCard && /\bLand\b/i.test(graveyardCard.type_line)
    && (graveyardCard.landRulesSupported || (graveyardCard.landManaOptions?.length ?? 0) > 0))
  if (graveyardOwner?.isMine && graveyardOwner.canPlayLandsFromGraveyard === true && graveyardLandCanBePlayed) {
    const landPlaysUsed = turnState.landPlaysThisTurn ?? (turnState.landPlayUsedThisTurn === true ? 1 : 0)
    const landPlayLimit = graveyardOwner.unlimitedLandPlays === true ? Number.POSITIVE_INFINITY
      : 1 + (turnState.additionalLandPlaysThisTurn ?? 0) + (graveyardOwner.additionalLandPlays ?? 0)
    items.push({
      action: 'play-graveyard-land', label: 'Play land from graveyard',
      disabled: gyCastDisabled || turnState.activeSeatId !== graveyardOwner.id
        || (turnState.step !== 'precombatMain' && turnState.step !== 'postcombatMain')
        || (turnState.stack ?? []).length > 0 || landPlaysUsed >= landPlayLimit,
      onSelect: () => actions.playGraveyardLand(cardId),
    })
  }

  addItem(items, graveyardOwner?.isMine && graveyardCard?.rulesSpell?.harmonizeCost,
    { action: 'harmonize', label: 'Cast with Harmonize', disabled: gyCastDisabled, onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'harmonize') })
  addItem(items, graveyardOwner?.isMine && graveyardCard?.rulesSpell?.beamMeUpCost,
    { action: 'beam-me-up', label: 'Cast with Beam me up', disabled: gyCastDisabled, onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'beamMeUp') })
  addItem(items, graveyardOwner?.isMine && graveyardCard?.rulesSpell?.disturbCost,
    { action: 'disturb', label: 'Cast with Disturb', disabled: gyCastDisabled, onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'disturb') })
  addItem(items, graveyardOwner?.isMine && (graveyardCard?.rulesSpell?.aftermathCost || graveyardCard?.rulesSpell?.vengeanceCost),
    { action: 'aftermath', label: graveyardCard?.rulesSpell?.vengeanceCost ? 'Cast Vengeance' : 'Cast with Aftermath', disabled: gyCastDisabled, onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'aftermath') })

  addItem(items, exileOwner?.isMine && exileCard?.isForetoldFaceDown === true, {
    action: 'cast-foretell', label: 'Cast with Foretell',
    disabled: !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== exileOwner?.id
      || !Number.isSafeInteger(exileCard?.foretoldTurnNumber)
      || turnState.turnNumber <= (exileCard?.foretoldTurnNumber ?? turnState.turnNumber)
      || turnState.pendingWardPayment != null || turnState.gameOver === true,
    onSelect: () => actions.castFromZone(cardId, 'exileCards', 'foretell'),
  })
  addItem(items, exileOwner?.isMine && Number.isSafeInteger(exileCard?.warpReadyTurnNumber), {
    action: 'cast-warp', label: 'Cast after Warp',
    disabled: !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== exileOwner?.id
      || turnState.turnNumber < (exileCard?.warpReadyTurnNumber ?? turnState.turnNumber)
      || turnState.pendingWardPayment != null || turnState.gameOver === true,
    onSelect: () => actions.castFromZone(cardId, 'exileCards', 'warp'),
  })

  // RV44 / PO1 / RV44S: exile play/cast permissions
  const impulsePermission = exileCard?.landImpulsePermission
  const staticExilePlay = playerSeat !== undefined && !impulsePermission && exileCard?.exilePlaySeatIds?.includes(playerSeat.id) === true
  const selfCastFromExile = exileOwner?.isMine === true && exileCard?.rulesSpell?.selfCastZone === 'exile'
  const isImpulsePermissionActive = Boolean(impulsePermission
    && impulsePermission.controllerSeatId === playerSeat?.id && impulsePermission.grantedAtTurnNumber <= turnState.turnNumber
    && (impulsePermission.plotted !== true || impulsePermission.grantedAtTurnNumber < turnState.turnNumber && canActivateAtSorcerySpeed(playerSeat?.id))
    && !(impulsePermission.duration === 'beginningOfNextTurn' && turnState.activeSeatId === playerSeat?.id && turnState.turnNumber > impulsePermission.grantedAtTurnNumber)
    && !(impulsePermission.duration === 'endOfCurrentTurn' && turnState.turnNumber > impulsePermission.grantedAtTurnNumber))
  const impulseCardTypeLine = exileCard?.card_faces?.[0]?.type_line ?? exileCard?.type_line ?? ''
  const impulseCanPlayLand = (staticExilePlay || isImpulsePermissionActive && impulsePermission?.kind === 'play')
    && (/\bLand\b/i.test(impulseCardTypeLine) || exileCard?.landFaceIndex === 1)
  const ubaMaskCanPlayLand = exileCard?.ubaMaskPermissionTurnNumber === turnState.turnNumber && turnState.activeSeatId === exileOwner?.id && /\bLand\b/i.test(impulseCardTypeLine)
  const impulseCanCastSpell = (staticExilePlay || selfCastFromExile || isImpulsePermissionActive)
    && Boolean(exileCard?.rulesSpell) && !/\bLand\b/i.test(impulseCardTypeLine)
    && (staticExilePlay || selfCastFromExile || impulsePermission?.kind === 'play' || impulsePermission?.kind === 'castNonland'
      || impulsePermission?.kind === 'castInstantSorcery' && /\b(?:Instant|Sorcery)\b/i.test(impulseCardTypeLine))
  const ubaMaskCanCastSpell = exileCard?.ubaMaskPermissionTurnNumber === turnState.turnNumber && turnState.activeSeatId === exileOwner?.id && Boolean(exileCard?.rulesSpell) && !/\bLand\b/i.test(impulseCardTypeLine)
  const exilePlayBlocked = !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== playerSeat?.id || turnState.pendingWardPayment != null || turnState.gameOver === true

  addItem(items, impulseCanCastSpell || exileOwner?.isMine && ubaMaskCanCastSpell,
    { action: 'cast-land-impulse', label: staticExilePlay || selfCastFromExile ? 'Cast from exile' : 'Cast with permission', disabled: exilePlayBlocked, onSelect: () => actions.castLandImpulse(cardId) })
  const airbendCanCast = exileCard?.airbendCastPermission?.ownerSeatId === exileOwner?.id && Boolean(exileCard?.rulesSpell) && !/\bLand\b/i.test(impulseCardTypeLine)
  addItem(items, exileOwner?.isMine && airbendCanCast, {
    action: 'cast-airbend', label: 'Cast with Airbend',
    disabled: !socket.connected || !turnState.rulesEnabled || turnState.prioritySeatId !== exileOwner?.id || turnState.pendingWardPayment != null || turnState.gameOver === true,
    onSelect: () => actions.castFromZone(cardId, 'exileCards', 'airbend'),
  })
  addItem(items, impulseCanPlayLand || exileOwner?.isMine && ubaMaskCanPlayLand,
    { action: 'play-land-impulse', label: 'Play land from exile', disabled: exilePlayBlocked, onSelect: () => actions.playLandImpulse(cardId) })

  addItem(items, graveyardOwner?.isMine && graveyardCard?.rulesSpell?.escapeCost,
    { action: 'escape', label: 'Cast with Escape', disabled: gyCastDisabled, onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'escape') })
  addItem(items, graveyardOwner?.isMine && (graveyardCard?.rulesSpell?.jumpStart || graveyardCard?.jumpStartUntilTurnNumber === turnState.turnNumber),
    { action: 'jump-start', label: 'Cast with Jump-start', disabled: gyCastDisabled, onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'jumpStart') })
  addItem(items, graveyardOwner?.isMine && graveyardCard?.rulesSpell?.retrace,
    { action: 'retrace', label: 'Cast with Retrace', disabled: gyCastDisabled, onSelect: () => actions.castFromZone(cardId, 'graveyardCards', 'retrace') })

  const canDiscardForRules = handCard?.keywords?.some((keyword) => ['madness', 'mayhem'].includes(keyword.toLocaleLowerCase('en'))) ?? false
  addItem(items, handOwner?.isMine && handCard && canDiscardForRules,
    { action: 'discard', label: 'Discard (effect)', disabled: !socket.connected || turnState.gameOver === true, onSelect: () => actions.discard(cardId) })

  const canDiscardCirclingVultures = Boolean(
    handOwner?.isMine && handCard?.circlingVulturesDiscardSpecialAction === true
    && turnState.rulesEnabled && turnState.prioritySeatId === handOwner.id,
  )
  addItem(items, canDiscardCirclingVultures, {
    action: 'discard-circling-vultures',
    label: 'Discard (Special Action)',
    disabled: !socket.connected || turnState.gameOver === true,
    onSelect: () => actions.discardCirclingVultures(cardId),
  })

  return items
}

function buildUtilityAndLibraryItems(ctx: MenuBuildContext): MenuItemDescriptor[] {
  const { deps, actions, cardId, options, playerSeat, card, cardOwner, exileCard, isManualTabletopAllowed } = ctx
  const { socket, openCardInspect, openAskJudge, openChangePrinting } = deps
  const { isTransformed, showTransform, showSort, showBattlefield } = options
  const items: MenuItemDescriptor[] = []
  const isFaceDownHidden = Boolean(card?.isFlipped && card.faceDownIdentityVisible !== true)
    || exileCard?.isHidden === true || exileCard?.name === 'Face-down card'

  addItem(items, openCardInspect && cardId && !isFaceDownHidden,
    { action: 'inspect-card', label: 'Inspect card & Oracle text', dataset: { testid: 'menu-inspect-card' }, onSelect: () => actions.inspectCard(cardId) })
  addItem(items, openAskJudge && cardId && !isFaceDownHidden,
    { action: 'ask-judge', label: 'Ask Judge…', dataset: { testid: 'menu-ask-judge' }, onSelect: () => actions.askJudge(cardId) })
  addItem(items, openChangePrinting && showBattlefield && card && cardOwner?.isMine && !card.isFlipped,
    { action: 'change-printing', label: 'Change printing…', disabled: !socket.connected, dataset: { testid: 'menu-change-printing' }, onSelect: () => actions.changePrinting(cardId) })

  const canShowTransform = showTransform && isManualTabletopAllowed && !Number.isSafeInteger(card?.specializeFaceIndex)
    && card?.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'specialize') !== true
  addItem(items, canShowTransform,
    { action: 'transform', label: isTransformed ? 'Transform back' : 'Transform face', disabled: !socket.connected || !isManualTabletopAllowed, onSelect: () => actions.transform(cardId) })
  addItem(items, showSort,
    { action: 'sort-hand', label: 'Sort hand by mana value', disabled: !socket.connected || !playerSeat || (playerSeat.handCards.length ?? 0) < 2, onSelect: () => actions.sortHand() })

  if (cardId && isManualTabletopAllowed) {
    const libraryMoveDisabled = !socket.connected || !playerSeat || !isManualTabletopAllowed
    items.push(
      { action: 'library-top', label: 'Put on top of library', disabled: libraryMoveDisabled, separatorBefore: true, separatorDataset: { cardMenuLibrarySeparator: '' }, onSelect: () => actions.moveToLibrary(cardId, 'top') },
      { action: 'library-bottom', label: 'Put on bottom of library', disabled: libraryMoveDisabled, onSelect: () => actions.moveToLibrary(cardId, 'bottom') },
    )
  }

  return items
}

export function buildCardContextMenuItems(
  deps: CardContextMenuDeps,
  actions: CardContextMenuActions,
  cardId: string | undefined,
  options: CardContextMenuOptions = {},
): MenuItemDescriptor[] {
  const seats = deps.getSeats()
  const turnState = deps.getTurnState()
  const playerSeat = deps.ownedSeat()
  const located = findCardAcrossSeats(seats, cardId)
  const card = located?.zone === 'battlefield' ? located.card : undefined
  const cardOwner = located?.zone === 'battlefield' ? located.seat : undefined
  const handCard = located?.zone === 'hand' ? located.card : undefined
  const handOwner = located?.zone === 'hand' ? located.seat : undefined
  const graveyardCard = located?.zone === 'graveyard' ? located.card : undefined
  const graveyardOwner = located?.zone === 'graveyard' ? located.seat : undefined
  const exileCard = located?.zone === 'exile' ? located.card : undefined
  const exileOwner = located?.zone === 'exile' ? located.seat : undefined
  const isCommanderZone = located?.zone === 'commander' || located?.zone === 'partnerCommander'
  const commanderCard = isCommanderZone ? located.card : undefined
  const commanderOwner = isCommanderZone ? located.seat : undefined
  const companionCard = located?.zone === 'companion' ? located.card : undefined
  const companionOwner = located?.zone === 'companion' ? located.seat : undefined
  const splitSecondOnStack = (turnState.stack ?? []).some((item) =>
    item.kind === 'spell' && item.cardSnapshot?.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'split second'))

  const isReadOnly = deps.isTableReadOnly?.() === true
  const ctx: MenuBuildContext = {
    deps, actions, cardId, seats, turnState, playerSeat: isReadOnly ? undefined : playerSeat,
    options: {
      isTransformed: options.isTransformed ?? false,
      showTransform: options.showTransform ?? false,
      showSort: (options.showSort ?? false) && !isReadOnly,
      showBattlefield: options.showBattlefield ?? false,
      tokenId: options.tokenId,
    },
    card, cardOwner, handCard, handOwner, graveyardCard, graveyardOwner,
    exileCard, exileOwner, commanderCard, commanderOwner, companionCard, companionOwner,
    kw: card?.rulesKeywordAbilities ?? handCard?.rulesKeywordAbilities ?? graveyardCard?.rulesKeywordAbilities ?? commanderCard?.rulesKeywordAbilities,
    splitSecondOnStack,
    isManualTabletopAllowed: !isReadOnly && Boolean(playerSeat) && turnState.rulesEnabled !== true,
    canActivateAtSorcerySpeed: (seatId) =>
      !isReadOnly
      && seatId !== undefined && turnState.activeSeatId === seatId
      && (turnState.step === 'precombatMain' || turnState.step === 'postcombatMain')
      && (turnState.stack ?? []).length === 0,
    canActivateInZone: (owner) =>
      !isReadOnly
      && deps.socket.connected && Boolean(turnState.rulesEnabled)
      && owner?.isMine === true && turnState.prioritySeatId === owner.id
      && turnState.pendingWardPayment == null && turnState.gameOver !== true && !splitSecondOnStack,
    // CR 702.61b / 116.2: special actions (turning a face-down Morph/Disguise creature face up) are allowed while Split Second is on the stack.
    canSpecialActionInZone: (owner) =>
      !isReadOnly
      && deps.socket.connected && Boolean(turnState.rulesEnabled)
      && owner?.isMine === true && turnState.prioritySeatId === owner.id
      && turnState.pendingWardPayment == null && turnState.gameOver !== true,
  }

  const upperItems = [
    ...buildCombatAndLandItems(ctx),
    ...buildKeywordAbilityItems(ctx),
    ...buildTabletopItems(ctx),
  ]
  const lowerItems = [
    ...buildZoneCastAndHandItems(ctx),
    ...buildUtilityAndLibraryItems(ctx),
  ]

  if (ctx.options.showBattlefield && ctx.options.showTransform && ctx.isManualTabletopAllowed && lowerItems.length > 0) {
    lowerItems[0] = {
      ...lowerItems[0],
      separatorBefore: true,
      separatorDataset: lowerItems[0].separatorDataset ?? { cardMenuSeparator: '' },
    }
  }

  return [...upperItems, ...lowerItems]
}
