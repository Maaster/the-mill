// Card context menu action handlers: battlefield, hand, graveyard, exile,
// command-zone, and keyword/ability actions invoked by declarative MenuItemDescriptor.onSelect.

import type {
  ClientToServerEvents,
  KeywordManaCosts,
  SeatSnapshot,
  ServerResponse,
} from '../models.ts'
import type { SpellSourceZone } from './spell-cast-types.ts'
import { findCardAcrossSeats } from '../domain/card-lookup.ts'
import {
  promptAndRunCycling,
  promptAndRunExhaustAbility,
  promptAndRunMorph,
  type CardContextMenuDeps,
  type ExhaustAbilityDefinition,
  type KeywordPromptContext,
  type NoticeSocketEvent,
} from './card-context-menu-keyword-prompts.ts'

export type SimpleCardToggleEvent =
  | 'toggle-card-counters'
  | 'toggle-card-number-counter'
  | 'denote-token'
  | 'make-token-copy'

export type SimpleKeywordAbility = Parameters<CardContextMenuDeps['activateKeywordAbility']>[1]
export type TargetedKeywordAbility = Parameters<CardContextMenuDeps['openKeywordAbilityTargetDialog']>[1]
type CardZoneKey = 'battlefieldCards' | 'handCards' | 'graveyardCards' | 'exileCards'

export function createCardContextMenuActions(
  deps: CardContextMenuDeps,
  closeCardContextMenu: (restoreFocus?: boolean) => void,
) {
  const {
    socket, activationDialog, promptDialog, getSeats, getTurnState, ownedSeat,
    getSelectedBattlefieldCardIds, getSeatDisplayName, showTableNotice, getCardActionIds,
    getActionBattlefieldCards, emitCardAction, openRulesCastDialog, playLand,
    requestLandManaChoice, getLandManaAbilityChoices, openRegenerateCostDialog,
    openEquipCostDialog, activateKeywordAbility, openKeywordAbilityTargetDialog,
    openSpecializeAbilityDialog, openCrewAbilityDialog, openCraftAbilityDialog,
    runLandActivation, getKeywordAbilityManaCost, openCombatChoice, moveCardToLibrary,
    sortOwnedHandByManaValue, openCardInspect, openAskJudge, openChangePrinting,
  } = deps

  const findInZone = <K extends CardZoneKey>(zone: K, cardId: string | undefined): SeatSnapshot[K][number] | undefined => {
    for (const seat of getSeats()) {
      const match = (seat[zone] as SeatSnapshot[K][number][]).find((item) => item.id === cardId)
      if (match) return match
    }
    return undefined
  }

  const emitWithNotice = <Ev extends NoticeSocketEvent>(
    eventName: Ev,
    payload: Parameters<ClientToServerEvents[Ev]>[0],
    fallbackError: string,
    successText: (response: ServerResponse) => string,
  ): void => {
    const ack = (error: Error | null, response: ServerResponse): void => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? fallbackError)
      else showTableNotice(successText(response), 'success')
    }
    const ev: NoticeSocketEvent = eventName
    switch (ev) {
      case 'take-special-action':
        socket.timeout(5000).emit('take-special-action', payload as Parameters<ClientToServerEvents['take-special-action']>[0], ack)
        break
      case 'set-conspiracy-agenda':
        socket.timeout(5000).emit('set-conspiracy-agenda', payload as Parameters<ClientToServerEvents['set-conspiracy-agenda']>[0], ack)
        break
      case 'reveal-conspiracy-agenda':
      case 'cast-companion':
      case 'discard-card':
      case 'unassign-blocker':
      case 'cycle-card':
        socket.timeout(5000).emit(ev, payload as Record<string, unknown>, ack)
        break
    }
  }

  const keywordPromptCtx: KeywordPromptContext = {
    activationDialog,
    promptDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    activateKeywordAbility,
    emitWithNotice,
  }

  return {
    activateSimpleKeyword(cardId: string | undefined, abilityName: SimpleKeywordAbility): void {
      closeCardContextMenu(true)
      if (socket.connected && cardId) activateKeywordAbility(cardId, abilityName)
    },

    activateTargetedKeyword(
      cardId: string | undefined,
      zone: 'battlefieldCards' | 'handCards' | 'graveyardCards',
      abilityName: TargetedKeywordAbility,
    ): void {
      const card = findInZone(zone, cardId)
      closeCardContextMenu(true)
      if (card && socket.connected) openKeywordAbilityTargetDialog(card.id, abilityName, card.name)
    },

    castFromZone(
      cardId: string | undefined,
      zone: 'graveyardCards' | 'exileCards',
      sourceZone: SpellSourceZone,
    ): void {
      const card = findInZone(zone, cardId)
      closeCardContextMenu(true)
      if (card && socket.connected) openRulesCastDialog(card, sourceZone)
    },

    runExhaustAbility(cardId: string | undefined, ability: ExhaustAbilityDefinition): void {
      closeCardContextMenu(true)
      if (!socket.connected || !cardId) return
      void promptAndRunExhaustAbility(keywordPromptCtx, cardId, ability)
    },

    specialize(cardId: string | undefined): void {
      const card = findInZone('battlefieldCards', cardId)
      closeCardContextMenu(true)
      if (card && socket.connected) openSpecializeAbilityDialog(card.id, card.name)
    },

    craft(cardId: string | undefined): void {
      const card = findInZone('battlefieldCards', cardId)
      closeCardContextMenu(true)
      if (card && socket.connected) openCraftAbilityDialog(card.id, card.name, card.rulesKeywordAbilities?.craft)
    },

    setAgenda(cardId: string | undefined): void {
      const card = findInZone('battlefieldCards', cardId)
      closeCardContextMenu(true)
      if (!card || !socket.connected) return
      void (async () => {
        const type = /\bDouble agenda\b/i.test(card.oracle_text ?? '') ? 'double' : 'hidden'
        const firstName = await promptDialog.promptText(
          card.name,
          type === 'double' ? 'Choose the first card name for Double agenda.' : 'Choose a card name for Hidden agenda.',
          { label: 'Card name', eyebrow: 'DECISION' },
        )
        if (firstName === null) return
        const chosenNames = [firstName.trim()]
        if (type === 'double') {
          const secondName = await promptDialog.promptText(
            card.name,
            'Choose the second distinct card name for Double agenda.',
            { label: 'Second card name', eyebrow: 'DECISION' },
          )
          if (secondName === null) return
          chosenNames.push(secondName.trim())
        }
        emitWithNotice('set-conspiracy-agenda', { cardId, type, chosenNames },
          'Unable to set that agenda.', () => 'Agenda chosen privately.')
      })()
    },

    revealAgenda(cardId: string | undefined): void {
      closeCardContextMenu(true)
      if (socket.connected && cardId) {
        emitWithNotice('reveal-conspiracy-agenda', { cardId }, 'Unable to reveal that agenda.', () => 'Agenda revealed.')
      }
    },

    ninjutsu(cardId: string | undefined): void {
      const located = findCardAcrossSeats(getSeats(), cardId)
      const card = located && (located.zone === 'hand' || located.zone === 'commander' || located.zone === 'partnerCommander')
        ? located.card : undefined
      const abilityName = card?.rulesKeywordAbilities?.commanderNinjutsu ? 'commanderNinjutsu' : 'ninjutsu'
      closeCardContextMenu(true)
      if (card && socket.connected) openKeywordAbilityTargetDialog(card.id, abilityName, card.name)
    },

    castCommander(cardId: string | undefined): void {
      const located = findCardAcrossSeats(getSeats(), cardId)
      const card = located && (located.zone === 'commander' || located.zone === 'partnerCommander')
        ? located.card : undefined
      closeCardContextMenu(true)
      if (card && socket.connected) openRulesCastDialog(card, 'commander')
    },

    castCompanion(cardId: string | undefined): void {
      const seat = getSeats().find((item) => item.isMine && item.companionCard?.id === cardId)
      closeCardContextMenu(true)
      if (seat && socket.connected) {
        emitWithNotice('cast-companion', {}, 'Unable to cast your Companion.',
          (response) => `${response.cardName ?? 'Companion'} moved to your hand.`)
      }
    },

    regenerate(cardId: string | undefined): void {
      const card = findInZone('battlefieldCards', cardId)
      const costs = card?.rulesKeywordAbilities?.regenerate?.manaCosts
        ?.map(getKeywordAbilityManaCost)
        .filter((cost): cost is KeywordManaCosts => Boolean(cost))
      closeCardContextMenu(true)
      if (!socket.connected || !cardId) return
      if (Array.isArray(costs) && costs.length > 1) openRegenerateCostDialog(cardId, card?.name ?? 'permanent', costs)
      else activateKeywordAbility(cardId, 'regenerate')
    },

    morph(cardId: string | undefined): void {
      const morphCard = findInZone('battlefieldCards', cardId)
      closeCardContextMenu(true)
      if (!socket.connected || !cardId) return
      void promptAndRunMorph(keywordPromptCtx, cardId, morphCard)
    },

    async suspend(cardId: string | undefined): Promise<void> {
      closeCardContextMenu(true)
      if (!socket.connected || !cardId) return
      // SU1: "Suspend X—{X}...": X time counters, and X can't be 0.
      const card = getSeats().flatMap((seat) => seat.handCards ?? []).find((item) => item.id === cardId)
      if (card?.rulesKeywordAbilities?.suspend?.amountX === true) {
        activationDialog.open(card.name, 'DECISION')
        const value = await activationDialog.ask({ kind: 'number', eyebrow: 'DECISION', question: 'Choose X (time counters, at least 1).', min: 1, max: 20, initial: 1 })
        if (value === null) return
        activateKeywordAbility(cardId, 'suspend', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, value)
      } else activateKeywordAbility(cardId, 'suspend')
    },

    castLandImpulse(cardId: string | undefined): void {
      const card = findInZone('exileCards', cardId)
      closeCardContextMenu(true)
      if (card && socket.connected) {
        openRulesCastDialog(card,
          card.ubaMaskPermissionTurnNumber === getTurnState().turnNumber ? 'ubaMask'
            : card.rulesSpell?.selfCastZone === 'exile' && !card.landImpulsePermission && !card.exilePlaySeatIds ? 'exile' : 'landImpulse')
      }
    },

    playLandImpulse(cardId: string | undefined): void {
      const card = findInZone('exileCards', cardId)
      closeCardContextMenu(true)
      if (cardId && card && socket.connected) {
        playLand(cardId, {}, card.ubaMaskPermissionTurnNumber === getTurnState().turnNumber ? 'ubaMask' : 'landImpulse')
      }
    },

    equip(cardId: string | undefined): void {
      const card = findInZone('battlefieldCards', cardId)
      closeCardContextMenu(true)
      if (!card || !socket.connected) return
      const equipAbility = card.rulesKeywordAbilities?.equip
      const costs = equipAbility?.manaCosts
      if (Array.isArray(costs) && costs.length > 1) {
        openEquipCostDialog(card.id, card.name, costs)
      } else if (equipAbility && (
        equipAbility.discardCardAsCost === true
        || equipAbility.sacrificeCreatureAsCost === true
        || equipAbility.sacrificeNonlandPermanentAsCost === true
        || typeof equipAbility.lifeCost === 'number'
          && Number.isSafeInteger(equipAbility.lifeCost) && equipAbility.lifeCost > 0
      )) {
        openEquipCostDialog(card.id, card.name, [equipAbility])
      } else {
        openKeywordAbilityTargetDialog(card.id, 'equip', card.name)
      }
    },

    reconfigure(cardId: string | undefined): void {
      const card = findInZone('battlefieldCards', cardId)
      closeCardContextMenu(true)
      if (!card || !socket.connected) return
      if (card.attachedToCardId) activateKeywordAbility(card.id, 'reconfigure')
      else openKeywordAbilityTargetDialog(card.id, 'reconfigure', card.name)
    },

    channel(cardId: string | undefined): void {
      const card = findInZone('handCards', cardId)
      closeCardContextMenu(true)
      if (!card || !socket.connected) return
      if (card.rulesKeywordAbilities?.channel?.targetFilter) openKeywordAbilityTargetDialog(card.id, 'channel', card.name)
      else activateKeywordAbility(card.id, 'channel')
    },

    crewOrSaddle(cardId: string | undefined, kind: 'crew' | 'saddle'): void {
      const card = findInZone('battlefieldCards', cardId)
      closeCardContextMenu(true)
      const amount = card?.rulesKeywordAbilities?.[kind]?.amount
      if (card && socket.connected && typeof amount === 'number' && Number.isSafeInteger(amount)) {
        if (kind === 'saddle') openCrewAbilityDialog(card.id, amount, card.name, 'saddle')
        else openCrewAbilityDialog(card.id, amount, card.name)
      }
    },

    blood(cardId: string | undefined): void {
      const handCards = getSeats().find((seat) => seat.isMine)?.handCards ?? []
      closeCardContextMenu(true)
      if (!socket.connected || !cardId || handCards.length === 0) return
      void (async () => {
        const handIndex = await promptDialog.chooseOne(
          'Blood token',
          'Choose a card to discard:',
          handCards.map((card) => card.name),
          { eyebrow: 'DECISION', optionCardIds: handCards.map((card) => card.id) },
        )
        if (handIndex === null) return
        activateKeywordAbility(cardId, 'blood', undefined, undefined, undefined, undefined, handCards[handIndex].id)
      })()
    },

    async cycle(cardId: string | undefined, ownCyclingLabel: string): Promise<void> {
      const card = findInZone('handCards', cardId)
      closeCardContextMenu(true)
      if (!socket.connected || !cardId) return
      await promptAndRunCycling(keywordPromptCtx, cardId, card, ownCyclingLabel)
    },

    forecast(cardId: string | undefined): void {
      const card = findInZone('handCards', cardId)
      closeCardContextMenu(true)
      if (!card || !socket.connected) return
      if (card.rulesKeywordAbilities?.forecast?.targetKind === 'creature') openKeywordAbilityTargetDialog(card.id, 'forecast', card.name)
      else activateKeywordAbility(card.id, 'forecast')
    },

    mayhem(cardId: string | undefined): void {
      const card = findInZone('graveyardCards', cardId)
      const owner = getSeats().find((seat) => seat.graveyardCards.some((item) => item.id === cardId))
      closeCardContextMenu(true)
      if (!card || !socket.connected) return
      if (card.mayhemLandPlay && /\bLand\b/i.test(card.type_line)) {
        if (!owner?.isMine) return
        playLand(card.id, {}, 'mayhem')
        return
      }
      openRulesCastDialog(card, 'mayhem')
    },

    graveyardPermissionCast(cardId: string | undefined): void {
      const card = ownedSeat()?.graveyardCards.find((item) => item.id === cardId)
      closeCardContextMenu(true)
      if (card && socket.connected) openRulesCastDialog(card, 'graveyardPermission')
    },

    tabletPlay(cardId: string | undefined): void {
      const card = findInZone('graveyardCards', cardId)
      const owner = getSeats().find((seat) => seat.graveyardCards.some((item) => item.id === cardId))
      closeCardContextMenu(true)
      if (!card || !owner?.isMine || !socket.connected) return
      if (/\bLand\b/i.test(card.type_line)) playLand(card.id, {}, 'tabletDiscovery')
      else openRulesCastDialog(card, 'tabletDiscovery')
    },

    playGraveyardLand(cardId: string | undefined): void {
      const owner = getSeats().find((seat) => seat.graveyardCards.some((item) => item.id === cardId))
      closeCardContextMenu(true)
      if (cardId && owner?.isMine && socket.connected) playLand(cardId, {}, 'graveyard')
    },

    discard(cardId: string | undefined): void {
      closeCardContextMenu(true)
      if (socket.connected && cardId) {
        emitWithNotice('discard-card', { cardId }, 'Unable to discard that card.',
          (response) => `${response.cardName ?? 'Card'} discarded${response.pendingMadness
            ? ' — choose whether to cast it with Madness.' : '.'}`)
      }
    },

    inspectCard(cardId: string | undefined): void {
      closeCardContextMenu(false)
      if (cardId) openCardInspect?.(cardId)
    },

    askJudge(cardId: string | undefined): void {
      closeCardContextMenu(false)
      if (cardId) openAskJudge?.(cardId)
    },

    changePrinting(cardId: string | undefined): void {
      closeCardContextMenu(false)
      if (cardId && socket.connected) openChangePrinting?.(cardId)
    },

    transform(cardId: string | undefined): void {
      const selectedGroup = Boolean(cardId && getSelectedBattlefieldCardIds().has(cardId))
      const cardIds = selectedGroup
        ? getActionBattlefieldCards(cardId).filter((card) => card.backImageUrl && !card.isFlipped).map((card) => card.id)
        : cardId ? [cardId] : []
      closeCardContextMenu(true)
      emitCardAction(cardIds, 'Unable to transform that card.', (targetCardId, acknowledge) => {
        socket.timeout(5000).emit('transform-card', targetCardId, acknowledge)
      })
    },

    sortHand(): void {
      const seatId = ownedSeat()?.id
      closeCardContextMenu(true)
      if (socket.connected && seatId !== undefined) void sortOwnedHandByManaValue(seatId)
    },

    moveToLibrary(cardId: string | undefined, position: 'top' | 'bottom'): void {
      const seatId = ownedSeat()?.id
      closeCardContextMenu(true)
      if (socket.connected && cardId && seatId !== undefined) void moveCardToLibrary(cardId, seatId, position)
    },

    combatChoice(cardId: string | undefined, kind: 'attacker' | 'blocker'): void {
      closeCardContextMenu(true)
      if (socket.connected && cardId) openCombatChoice(kind, cardId)
    },

    unassignBlocker(cardId: string | undefined): void {
      closeCardContextMenu(true)
      if (socket.connected && cardId) {
        emitWithNotice('unassign-blocker', { cardId }, 'Unable to unassign that blocker.', () => 'Blocker unassigned.')
      }
    },

    paySearchLockExemption(cardId: string | undefined, cardName?: string): void {
      closeCardContextMenu(true)
      if (!socket.connected || !cardId) return
      if (deps.paySearchLockExemption) {
        deps.paySearchLockExemption(cardId, cardName)
      } else {
        emitWithNotice(
          'take-special-action',
          { kind: 'leonin-arbiter', cardId },
          'Unable to pay {2} to ignore the search lock.',
          (response) => `Paid {2} to ignore ${response.cardName ?? cardName ?? 'Leonin Arbiter'}'s search lock.`,
        )
      }
    },

    discardCirclingVultures(cardId: string | undefined): void {
      closeCardContextMenu(true)
      if (!socket.connected || !cardId) return
      if (deps.discardCirclingVultures) {
        deps.discardCirclingVultures(cardId)
      } else {
        emitWithNotice(
          'take-special-action',
          { kind: 'circling-vultures', cardId },
          'Unable to discard as a special action.',
          (response) => `Discarded ${response.cardName ?? 'Circling Vultures'} as a special action.`,
        )
      }
    },

    tapLand(cardId: string | undefined): void {
      const options = getLandManaAbilityChoices(findInZone('battlefieldCards', cardId))
      closeCardContextMenu(true)
      if (socket.connected && cardId && options.length > 0) requestLandManaChoice(cardId, options)
    },

    activateLand(cardId: string | undefined, abilityIndex?: number): void {
      const mySeat = ownedSeat()
      const name = mySeat?.battlefieldCards.find((item) => item.id === cardId)?.name
        ?? mySeat?.handCards.find((item) => item.id === cardId)?.name
        ?? mySeat?.graveyardCards.find((item) => item.id === cardId)?.name
      closeCardContextMenu(false)
      // The whole activation runs in the activation dialog, closed whatever happens.
      void (async () => {
        activationDialog.open(`${name ?? 'Card'}'s ability`)
        try {
          await runLandActivation(cardId, abilityIndex)
        } finally {
          activationDialog.close()
        }
      })()
    },

    emitSimpleCardAction(
      cardId: string | undefined,
      eventName: SimpleCardToggleEvent,
      fallbackError: string,
      successMessage?: string,
    ): void {
      const cardIds = getCardActionIds(cardId)
      closeCardContextMenu(true)
      emitCardAction(cardIds, fallbackError, (targetCardId, acknowledge) => {
        socket.timeout(5000).emit(eventName, targetCardId, acknowledge)
      }, successMessage)
    },

    togglePowerToughness(cardId: string | undefined): void {
      const cardIds = getActionBattlefieldCards(cardId).map((card) => card.id)
      closeCardContextMenu(true)
      emitCardAction(cardIds, 'Unable to toggle P/T display.', (targetCardId, acknowledge) => {
        socket.timeout(5000).emit('toggle-card-power-toughness', targetCardId, acknowledge)
      })
    },

    createToken(cardId: string | undefined): void {
      const tokenIdsByCardId = new Map(getActionBattlefieldCards(cardId)
        .flatMap((card) => card.tokens?.length ? [[card.id, card.tokens.map((token) => token.id)] as const] : []))
      closeCardContextMenu(true)
      emitCardAction([...tokenIdsByCardId.keys()], 'Unable to create that token.', (targetCardId, acknowledge) => {
        socket.timeout(5000).emit('create-token', { cardId: targetCardId, tokenIds: tokenIdsByCardId.get(targetCardId)! }, acknowledge)
      }, 'Related tokens created.')
    },
  }
}

export type CardContextMenuActions = ReturnType<typeof createCardContextMenuActions>
