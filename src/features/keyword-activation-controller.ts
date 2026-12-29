// Keyword ability activation dialogs & socket submission (Equip, Crew, Saddle, Craft,
// Specialize, Station, Ninjutsu, Regenerate, Channel, Forecast, Augment, Aura Swap, etc.).
// Extracted from ability-activation-controller.ts.

import type { TableSocket } from '../services/socket.ts'
import type {
  BattlefieldCard,
  KeywordAbilityCostOption,
  KeywordManaCosts,
  LandManaAbilityOption,
  SeatSnapshot,
  TurnState,
} from '../models.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import type { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import { hasCardSubtype, type collectAutoTapSources } from '../../shared/auto-tap.ts'
import type { TargetGroupValue } from './target-group-prompt.ts'
import { manaCostText } from '../../shared/mana-cost.ts'
import {
  canTargetBattlefieldPermanent,
  emitWithTargetGroupLoop,
  getCardCounterTypes,
  isPermanentCurrentlyCreature,
  tryAutoTapForManaCost,
  type SeatDisplayNameFn,
} from './action-declaration-pipeline.ts'
import {
  getEquipCostLabel,
  getKeywordCostAbilityLabel,
  getKeywordCostTargetKind,
  getKeywordCostTargetRestriction,
  getKeywordCostTargetSubtype,
  getKeywordCostTargetToughness,
  isDiscardKeywordCost,
  isSacrificeCreatureEquipCost,
  isSacrificeNonlandPermanentEquipCost,
  isStructuredEquipCost,
} from './ability-labels.ts'

export type KeywordAbilityName =
  | 'adapt' | 'monstrosity' | 'outlast' | 'levelUp' | 'powerUp' | 'augment'
  | 'specialize' | 'craft' | 'equip' | 'auraSwap' | 'reconfigure' | 'crew'
  | 'saddle' | 'station' | 'clue' | 'blood' | 'scavenge' | 'reinforce'
  | 'ninjutsu' | 'commanderNinjutsu' | 'foretell' | 'plot' | 'forecast'
  | 'suspend' | 'unearth' | 'regenerate' | 'boast' | 'fortify' | 'transfigure'
  | 'transmute' | 'channel' | 'embalm' | 'eternalize' | 'encore' | 'morph'
  | 'disguise' | 'turnFaceUp' | 'exhaust'

type KeywordActivationDeps = {
  socket: TableSocket
  promptDialog: PromptDialog
  autoTapDialog?: ReturnType<typeof createAutoTapDialogController>
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: SeatDisplayNameFn
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  getLandManaAbilityChoices?: (card: Parameters<typeof collectAutoTapSources>[1] extends (c: infer C) => unknown ? C : never) => LandManaAbilityOption[]
  isLandManaOptionAvailable?: (cardId: string, option: LandManaAbilityOption) => boolean
  resetCastContext: () => void
}

export function createKeywordActivationController(deps: KeywordActivationDeps) {
  const {
    socket,
    promptDialog,
    autoTapDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    getLandManaAbilityChoices,
    isLandManaOptionAvailable,
    resetCastContext,
  } = deps

  function activateKeywordAbility(
    cardId: string,
    abilityName: KeywordAbilityName,
    targetCardId?: string,
    crewCardIds?: string[],
    exhaustAbilityIndex?: number,
    costCardIds?: string[],
    discardCardId?: string,
    specializeColor?: 'white' | 'blue' | 'black' | 'red' | 'green',
    keywordCostIndex?: number,
    equipCounterType?: string,
    exhaustXValue?: number,
    targetSeatId?: number,
    targetSeatIds?: number[],
  ): void {
    const sourceName = getSeats()
      .flatMap((seat) => [...seat.battlefieldCards, ...seat.handCards])
      .find((item) => item.id === cardId)?.name ?? 'the ability'
    emitWithTargetGroupLoop<TargetGroupValue[]>({
      socket,
      event: 'activate-keyword-ability',
      initialState: [],
      buildPayload: (targetGroups) => ({
        cardId,
        abilityName,
        askTargetGroups: true,
        ...(targetGroups.length > 0 ? { targetGroups } : {}),
        ...(targetCardId ? { targetCardId } : {}),
        ...(crewCardIds ? { crewCardIds } : {}),
        ...(exhaustAbilityIndex === undefined ? {} : { exhaustAbilityIndex }),
        ...(costCardIds ? { costCardIds } : {}),
        ...(discardCardId ? { discardCardId } : {}),
        ...(specializeColor ? { specializeColor } : {}),
        ...(keywordCostIndex === undefined ? {} : { keywordCostIndex }),
        ...(equipCounterType ? { equipCounterType } : {}),
        ...(exhaustXValue === undefined ? {} : { exhaustXValue }),
        ...(targetSeatId === undefined ? {} : { targetSeatId }),
        ...(targetSeatIds === undefined ? {} : { targetSeatIds }),
      }),
      applyTargetGroup: (targetGroups, _choice, value) => [...targetGroups, value],
      sourceName,
      getSeats,
      getSeatDisplayName,
      promptDialog,
      onNeededManaCost: (state, response, retry) => {
        if (!autoTapDialog || !getLandManaAbilityChoices || !isLandManaOptionAvailable) return false
        const excludedIds = new Set<string>()
        if (abilityName === 'outlast') excludedIds.add(cardId)
        for (const id of crewCardIds ?? []) excludedIds.add(id)
        for (const id of costCardIds ?? []) excludedIds.add(id)
        return tryAutoTapForManaCost({
          socket,
          currentSeat: ownedSeat(),
          response,
          actionName: `${sourceName} (${abilityName})`,
          autoTapDialog,
          getLandManaAbilityChoices,
          isLandManaOptionAvailable: (candidateId, option) =>
            !excludedIds.has(candidateId) && isLandManaOptionAvailable(candidateId, option),
          onError: (message) => {
            showTableNotice(message)
          },
          onPausedForChoice: () => {
            showTableNotice('Resolve the replacement effect choice before activating this ability.', 'success')
          },
          onTapped: () => retry(state),
        })
      },
      onResult: (error, response) => {
        if (error) {
          showTableNotice('The table server did not respond.')
        } else if (!response.ok) {
          showTableNotice(response.error ?? `Unable to activate ${abilityName}.`)
        } else {
          resetCastContext()
          if (abilityName === 'ninjutsu') {
            showTableNotice(`${response.cardName ?? 'Ninja'}'s Ninjutsu ability was added to the stack.`, 'success')
          } else if (abilityName === 'foretell') {
            showTableNotice('A card was exiled face down with Foretell.', 'success')
          } else if (abilityName === 'plot') {
            showTableNotice(`${response.cardName ?? 'Card'} was plotted. You may cast it for free on a later turn.`, 'success')
          } else if (abilityName === 'suspend') {
            showTableNotice(`${response.cardName ?? 'Card'} was suspended.`, 'success')
          } else if (response.faceUp) {
            showTableNotice(`${response.cardName ?? 'Creature'} turned face up.`, 'success')
          } else {
            showTableNotice(
              `${response.cardName ?? 'Card'}'s ${response.ability ?? abilityName} ability added to the stack.`,
              'success',
            )
          }
        }
      },
    })
  }

  function openRegenerateCostDialog(cardId: string, cardName: string, costs: KeywordManaCosts[]): void {
    resetCastContext()
    void promptDialog.chooseOne(
      `Regenerate ${cardName}`,
      'Choose which Regenerate cost to pay.',
      costs.map((cost) => manaCostText(cost)),
      { eyebrow: 'DECISION' },
    ).then((keywordCostIndex) => {
      if (keywordCostIndex !== null) {
        activateKeywordAbility(cardId, 'regenerate', undefined, undefined, undefined, undefined, undefined, undefined, keywordCostIndex)
      }
    })
  }

  function openEquipCounterChoiceDialog(
    cardId: string,
    cardName: string,
    keywordCostIndex: number | undefined,
    amount: number,
  ): void {
    const source = getSeats().flatMap((seat) => seat.battlefieldCards).find((card) => card.id === cardId)
    const counterTypes = source ? getCardCounterTypes(source) : []
    if (counterTypes.length === 0) {
      showTableNotice(`There are no counters on ${cardName} to remove for this Equip cost.`)
      return
    }
    resetCastContext()
    void promptDialog.chooseOne(
      `Equip ${cardName}`,
      'Choose a counter type to remove.',
      counterTypes.map((counterType) => `Remove ${amount === 1 ? 'a' : amount} ${counterType} counter${amount === 1 ? '' : 's'}`),
      { eyebrow: 'DECISION' },
    ).then((picked) => {
      if (picked !== null) {
        openKeywordAbilityTargetDialog(cardId, 'equip', cardName, keywordCostIndex, undefined, undefined, counterTypes[picked])
      }
    })
  }

  function openEquipSacrificeCreatureChoiceDialog(
    cardId: string,
    cardName: string,
    keywordCostIndex?: number,
  ): void {
    const creatures = getSeats().filter((seat) => seat.isMine)
      .flatMap((seat) => seat.battlefieldCards
        .filter((permanent) => /\bCreature\b/i.test(permanent.type_line ?? '')
          && permanent.isMorphedFaceDown !== true
          && permanent.isDisguisedFaceDown !== true)
        .map((card) => ({ seatName: getSeatDisplayName(seat), card })))
    if (creatures.length === 0) {
      showTableNotice('You need a creature on the battlefield to pay this Equip cost.')
      return
    }
    resetCastContext()
    void promptDialog.chooseOne(
      `Equip ${cardName}`,
      'Choose a creature you control to sacrifice as the Equip cost.',
      creatures.map(({ seatName, card }) => `${card.name} — ${seatName}`),
      { eyebrow: 'DECISION', optionCardIds: creatures.map(({ card }) => card.id) },
    ).then((picked) => {
      if (picked !== null) {
        openKeywordAbilityTargetDialog(cardId, 'equip', cardName, keywordCostIndex, undefined, [creatures[picked].card.id])
      }
    })
  }

  function openEquipSacrificeNonlandPermanentChoiceDialog(
    cardId: string,
    cardName: string,
    keywordCostIndex?: number,
  ): void {
    const permanents = getSeats().filter((seat) => seat.isMine)
      .flatMap((seat) => seat.battlefieldCards
        .filter((permanent) => permanent.id !== cardId
          && !/\bLand\b/i.test(permanent.type_line ?? '')
          && permanent.isMorphedFaceDown !== true
          && permanent.isDisguisedFaceDown !== true)
        .map((card) => ({ seatName: getSeatDisplayName(seat), card })))
    if (permanents.length === 0) {
      showTableNotice('You need another nonland permanent to pay this Equip cost.')
      return
    }
    resetCastContext()
    void promptDialog.chooseOne(
      `Equip ${cardName}`,
      'Choose another nonland permanent you control to sacrifice.',
      permanents.map(({ seatName, card }) => `${card.name} — ${seatName}`),
      { eyebrow: 'DECISION', optionCardIds: permanents.map(({ card }) => card.id) },
    ).then((picked) => {
      if (picked !== null) {
        openKeywordAbilityTargetDialog(cardId, 'equip', cardName, keywordCostIndex, undefined, [permanents[picked].card.id])
      }
    })
  }

  function openEquipDiscardChoiceDialog(
    cardId: string,
    cardName: string,
    keywordCostIndex?: number,
  ): void {
    const hand = getSeats().find((seat) => seat.isMine)?.handCards ?? []
    if (hand.length === 0) {
      showTableNotice('You need a card in hand to pay this Equip cost.')
      return
    }
    resetCastContext()
    void promptDialog.chooseOne(
      `Equip ${cardName}`,
      'Choose a card to discard as the Equip cost.',
      hand.map((handCard) => handCard.name),
      { eyebrow: 'DECISION', optionCardIds: hand.map((handCard) => handCard.id) },
    ).then((picked) => {
      if (picked !== null) {
        openKeywordAbilityTargetDialog(cardId, 'equip', cardName, keywordCostIndex, hand[picked].id)
      }
    })
  }

  function openEquipCostDialog(cardId: string, cardName: string, costs: KeywordAbilityCostOption[]): void {
    resetCastContext()
    const labels = costs.map((option) => {
      const restriction = getKeywordCostTargetSubtype(option)
        ? `${getKeywordCostTargetSubtype(option)} creature`
        : getKeywordCostTargetKind(option) === 'planeswalker' ? 'Planeswalker'
          : getKeywordCostTargetRestriction(option) === 'legendaryCreature' ? 'Legendary creature'
            : getKeywordCostTargetRestriction(option) === 'commander' ? 'Commander'
              : getKeywordCostTargetToughness(option) !== undefined
                ? `Creature with toughness ${getKeywordCostTargetToughness(option)} or greater`
                : 'Any creature'
      const cost = getEquipCostLabel(option)
      const abilityLabel = getKeywordCostAbilityLabel(option)
      const timing = isStructuredEquipCost(option) && option.sorcerySpeed === false ? ' (any time)' : ''
      return `${abilityLabel ? `${abilityLabel} — ` : ''}${restriction} — ${cost}${timing}`
    })
    void promptDialog.chooseOne(`Attach ${cardName}`, 'Choose which attachment cost to pay.', labels, { eyebrow: 'DECISION' })
      .then((keywordCostIndex) => {
        if (keywordCostIndex === null) return
        const option = costs[keywordCostIndex]
        const costIndex = costs.length > 1 ? keywordCostIndex : undefined
        if (isDiscardKeywordCost(option)) openEquipDiscardChoiceDialog(cardId, cardName, costIndex)
        else if (isSacrificeCreatureEquipCost(option)) openEquipSacrificeCreatureChoiceDialog(cardId, cardName, costIndex)
        else if (isSacrificeNonlandPermanentEquipCost(option)) openEquipSacrificeNonlandPermanentChoiceDialog(cardId, cardName, costIndex)
        else if (isStructuredEquipCost(option) && option.removeCounterCost?.counterType === 'any') {
          openEquipCounterChoiceDialog(cardId, cardName, costIndex, option.removeCounterCost.amount)
        } else {
          openKeywordAbilityTargetDialog(cardId, 'equip', cardName, costIndex)
        }
      })
  }

  function openKeywordAbilityTargetDialog(
    cardId: string,
    abilityName: 'scavenge' | 'reinforce' | 'augment' | 'equip' | 'auraSwap' | 'reconfigure' | 'fortify' | 'ninjutsu' | 'commanderNinjutsu' | 'station' | 'forecast' | 'channel',
    cardName: string,
    keywordCostIndex?: number,
    discardCardId?: string,
    costCardIds?: string[],
    equipCounterType?: string,
  ): void {
    const seats = getSeats()
    const turnState = getTurnState()
    const equipAbility = abilityName === 'equip'
      ? seats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === cardId)?.rulesKeywordAbilities?.equip
      : undefined
    const equipCost = keywordCostIndex === undefined ? undefined : equipAbility?.manaCosts?.[keywordCostIndex]
    const equipTargetRestriction = getKeywordCostTargetRestriction(equipCost) ?? equipAbility?.targetRestriction
    const equipTargetSubtype = getKeywordCostTargetSubtype(equipCost) ?? equipAbility?.targetSubtype
    const equipTargetToughnessAtLeast = getKeywordCostTargetToughness(equipCost) ?? equipAbility?.targetToughnessAtLeast
    const equipTargetKind = getKeywordCostTargetKind(equipCost) ?? equipAbility?.targetKind
    const channelSourceCard = abilityName === 'channel'
      ? seats.flatMap((seat) => seat.handCards).find((card) => card.id === cardId)
      : undefined
    const channelAbility = channelSourceCard?.rulesKeywordAbilities?.channel
    const channelTargetFilter = channelAbility?.targetFilter
    const targetType = abilityName === 'fortify' ? 'Land'
      : abilityName === 'auraSwap' ? 'Aura in your hand'
        : abilityName === 'augment' ? 'Host creature'
          : abilityName === 'channel'
            ? channelTargetFilter === 'attackingOrBlockingCreature' ? 'Attacking or blocking creature'
              : channelTargetFilter === 'artifactCreatureEnchantmentPlaneswalker' ? 'Artifact, creature, enchantment, or planeswalker'
                : 'Artifact, enchantment, or nonbasic land'
            : abilityName === 'equip' && equipTargetKind === 'planeswalker' ? 'Planeswalker'
              : 'Creature'
    const ninjutsuCombatStep = ['declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step ?? '')
    const forecastRequiresUntappedTarget = abilityName === 'forecast'
      && seats.flatMap((seat) => seat.handCards).find((card) => card.id === cardId)?.rulesKeywordAbilities?.forecast?.requiresUntappedTarget === true

    const actorSeat = ownedSeat() ?? seats.find((s) => s.isMine)
    const sourceCard = seats.flatMap((seat) => [...seat.battlefieldCards, ...seat.handCards, ...seat.graveyardCards])
      .find((card) => card.id === cardId)
    const targets = abilityName === 'channel'
      ? seats.filter((seat) => channelAbility?.targetController !== 'opponent' || !seat.isMine)
        .flatMap((seat) => seat.battlefieldCards
          .filter((permanent) => {
            if (!canTargetBattlefieldPermanent(permanent, seat, actorSeat, turnState, false, channelSourceCard, 'activatedAbility', seats)) {
              return false
            }
            const typeLine = permanent.type_line ?? ''
            if (channelTargetFilter === 'attackingOrBlockingCreature') {
              return isPermanentCurrentlyCreature(permanent)
                && ((turnState.attackers ?? []).some((attack) => attack.cardId === permanent.id)
                  || (turnState.blockers ?? []).some((blocker) => blocker.cardId === permanent.id))
            }
            if (channelTargetFilter === 'artifactCreatureEnchantmentPlaneswalker') {
              return isPermanentCurrentlyCreature(permanent) || /\b(?:Artifact|Enchantment|Planeswalker)\b/i.test(typeLine)
            }
            return /\b(?:Artifact|Enchantment)\b/i.test(typeLine)
              || (/\bLand\b/i.test(typeLine) && !/\bBasic\b/i.test(typeLine.split('—', 1)[0]))
          })
          .map((card) => ({ seatName: getSeatDisplayName(seat), card })))
      : abilityName === 'auraSwap'
        ? seats.filter((seat) => seat.isMine)
          .flatMap((seat) => seat.handCards
            .filter((handCard) => /\bAura\b/i.test(handCard.type_line))
            .map((card) => ({ seatName: getSeatDisplayName(seat), card })))
        : ['ninjutsu', 'commanderNinjutsu'].includes(abilityName)
          ? turnState.attackersFinalized && ninjutsuCombatStep
            && (turnState.step !== 'declareBlockers' || turnState.blockersFinalized)
            ? (turnState.attackers ?? [])
              .filter((attack) => !(turnState.blockers ?? []).some((blocker) => blocker.attackerId === attack.cardId))
              .flatMap((attack) => {
                const seat = seats.find((item) => item.battlefieldCards.some((card) => card.id === attack.cardId))
                const card = seat?.battlefieldCards.find((item) => item.id === attack.cardId)
                return seat?.isMine && card ? [{ seatName: getSeatDisplayName(seat), card }] : []
              })
            : []
          : seats.filter((seat) => seat.occupied && !seat.isEliminated).flatMap((seat) => seat.battlefieldCards
            .filter((permanent) => (targetType === 'Creature' ? isPermanentCurrentlyCreature(permanent) : new RegExp(`\\b${targetType}\\b`, 'i').test(permanent.type_line))
              && (!forecastRequiresUntappedTarget || (permanent.rotation ?? 0) === 0)
              && (abilityName !== 'station' || (seat.isMine && permanent.id !== cardId && (permanent.rotation ?? 0) === 0))
              && (abilityName !== 'reconfigure' || permanent.id !== cardId)
              && (abilityName !== 'equip' || (permanent.cantBeEquipped !== true
                && (equipAbility?.targetController === 'opponent' ? !seat.isMine : seat.isMine)))
              && (abilityName !== 'equip' || equipTargetRestriction !== 'legendaryCreature'
                || /\bLegendary\b/i.test((permanent.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]))
              && (abilityName !== 'equip' || equipTargetRestriction !== 'commander'
                || permanent.isCommander === true
                || seats.some((candidateSeat) => candidateSeat.isMine
                  && [candidateSeat.commanderCard, candidateSeat.partnerCommanderCard].some((commander) => commander?.id === permanent.id)))
              && (abilityName !== 'equip' || !equipTargetSubtype || hasCardSubtype(permanent, equipTargetSubtype))
              && (!['augment', 'reconfigure', 'fortify', 'station'].includes(abilityName) || seat.isMine)
              && (abilityName === 'station' || canTargetBattlefieldPermanent(permanent, seat, actorSeat, turnState, false, sourceCard, 'activatedAbility', seats)))
            .filter((permanent) => {
              if (abilityName !== 'equip' || equipTargetToughnessAtLeast === undefined) return true
              const toughness = permanent.derivedToughness
                ?? (permanent.toughness !== undefined ? Number(permanent.toughness) : null)
              return toughness !== null && Number.isFinite(toughness) && toughness >= equipTargetToughnessAtLeast
            })
            .map((permanent) => ({ seatName: getSeatDisplayName(seat), card: permanent })))

    if (targets.length === 0) {
      showTableNotice(['ninjutsu', 'commanderNinjutsu'].includes(abilityName)
        ? 'There are no unblocked attacking creatures you control.'
        : abilityName === 'channel'
          ? channelTargetFilter === 'attackingOrBlockingCreature' ? 'There are no attacking or blocking creatures to target.'
            : channelTargetFilter === 'artifactCreatureEnchantmentPlaneswalker' ? 'There are no artifacts, creatures, enchantments, or planeswalkers to target.'
              : 'There are no legal Channel targets controlled by an opponent.'
          : abilityName === 'augment' ? 'There are no Host creatures you control to target with Augment.'
            : abilityName === 'equip' && equipTargetKind === 'planeswalker' ? 'There are no planeswalkers you control to target with this ability.'
              : abilityName === 'equip' && equipAbility?.targetController === 'opponent' ? "There are no creatures an opponent controls to target with this ability."
                : `There are no creatures to target with ${abilityName}.`)
      return
    }

    const promptText = ['ninjutsu', 'commanderNinjutsu'].includes(abilityName)
      ? `Choose an unblocked attacker to return to its owner's hand.`
      : abilityName === 'auraSwap' ? 'Choose an Aura card in your hand to exchange with this Aura.'
        : abilityName === 'station' ? `Choose another untapped creature you control to tap for ${cardName}'s Station ability.`
          : abilityName === 'channel'
            ? channelTargetFilter === 'attackingOrBlockingCreature' ? `Choose an attacking or blocking creature to target with ${cardName}'s Channel ability.`
              : channelTargetFilter === 'artifactCreatureEnchantmentPlaneswalker' ? `Choose an artifact, creature, enchantment, or planeswalker to target with ${cardName}'s Channel ability.`
                : `Choose an artifact, enchantment, or nonbasic land an opponent controls to target with ${cardName}'s Channel ability.`
            : abilityName === 'augment' ? `Choose a Host creature you control to target with ${cardName}'s Augment ability.`
              : abilityName === 'forecast' && forecastRequiresUntappedTarget ? `Choose an untapped creature to target with ${cardName}'s Forecast ability.`
                : `Choose a ${targetType.toLocaleLowerCase('en')} to target with ${cardName}'s ${abilityName} ability.`

    const isUntargetedCostOrExchange = ['ninjutsu', 'commanderNinjutsu', 'auraSwap', 'station'].includes(abilityName)
    resetCastContext()
    void promptDialog.chooseOne(
      `${abilityName[0].toLocaleUpperCase('en')}${abilityName.slice(1)} ${cardName}`,
      promptText,
      targets.map(({ seatName, card }) => `${card.name} — ${seatName}`),
      { eyebrow: isUntargetedCostOrExchange ? 'DECISION' : 'TARGETING', optionCardIds: targets.map(({ card }) => card.id) },
    ).then((picked) => {
      if (picked === null) return
      activateKeywordAbility(
        cardId, abilityName, targets[picked].card.id, undefined, undefined, costCardIds, discardCardId, undefined, keywordCostIndex, equipCounterType,
      )
    })
  }

  function openSpecializeAbilityDialog(cardId: string, cardName: string): void {
    const seats = getSeats()
    const source = seats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === cardId)
    const owner = seats.find((seat) => seat.battlefieldCards.some((card) => card.id === cardId))
    if (!source || !owner?.isMine) return
    const colorNames: Record<string, 'white' | 'blue' | 'black' | 'red' | 'green'> = {
      W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
      white: 'white', blue: 'blue', black: 'black', red: 'red', green: 'green',
    }
    const faceIndexes = source.rulesKeywordAbilities?.specialize?.specializeFaceIndexes
    const options = owner.handCards.flatMap((discardCard) => {
      const colors = new Set((discardCard.colors ?? []).flatMap((color) => (colorNames[color] ? [colorNames[color]] : [])))
      if (discardCard.basicLandManaColor && discardCard.basicLandManaColor !== 'colorless') colors.add(discardCard.basicLandManaColor)
      const subtypeLine = discardCard.type_line.split(/\s+[—-]\s+/, 2)[1] ?? ''
      for (const [landType, color] of [
        ['Plains', 'white'], ['Island', 'blue'], ['Swamp', 'black'], ['Mountain', 'red'], ['Forest', 'green'],
      ] as const) {
        if (new RegExp(`\\b${landType}\\b`, 'i').test(subtypeLine)) colors.add(color)
      }
      return [...colors].filter((color) => {
        const faceIndex = faceIndexes?.[color]
        return (Number.isSafeInteger(faceIndex) && (faceIndex ?? 0) > 0 && (faceIndex ?? 0) < (source.card_faces?.length ?? 0))
          || source.card_faces?.length === 6
      }).map((color) => ({ discardCard, color }))
    })
    if (options.length === 0) {
      showTableNotice('Choose a card in your hand with a color or basic land type and a matching specialize face.')
      return
    }
    resetCastContext()
    void promptDialog.chooseOne(
      `Specialize ${cardName}`,
      'Choose a card to discard and one of its colors or basic land types.',
      options.map(({ discardCard, color }) => `${discardCard.name} — ${color}`),
      { eyebrow: 'DECISION', optionCardIds: options.map(({ discardCard }) => discardCard.id) },
    ).then((picked) => {
      if (picked === null) return
      const chosen = options[picked]
      activateKeywordAbility(cardId, 'specialize', undefined, undefined, undefined, undefined, chosen.discardCard.id, chosen.color)
    })
  }

  function openCrewAbilityDialog(
    cardId: string,
    amount: number,
    cardName: string,
    abilityName: 'crew' | 'saddle' = 'crew',
  ): void {
    const candidates = ownedSeat()?.battlefieldCards.filter((permanent) => {
      if (permanent.id === cardId || !/\bCreature\b/i.test(permanent.type_line) || (permanent.rotation ?? 0) !== 0) {
        return false
      }
      if (abilityName === 'crew') {
        if (permanent.cantCrew === true) return false
        const hasDerivedStats = typeof permanent.derivedPower === 'number' || permanent.abilitiesRemoved === true
        if (!hasDerivedStats && /\bcan't crew Vehicles\b/i.test(permanent.oracle_text ?? '')) return false
      }
      return true
    }) ?? []
    if (candidates.length === 0) {
      showTableNotice(`There are no untapped creatures to ${abilityName} ${cardName}.`)
      return
    }
    const label = abilityName === 'crew' ? 'Crew' : 'Saddle'
    const creaturePowerFor = (permanent: BattlefieldCard): { power: number; exact: boolean } => {
      const explicitTapPower = abilityName === 'crew' ? permanent.derivedCrewPower : permanent.derivedSaddlePower
      if (typeof explicitTapPower === 'number' && Number.isFinite(explicitTapPower)) {
        return { power: Math.max(0, explicitTapPower), exact: true }
      }
      if (typeof permanent.derivedPower === 'number' && Number.isFinite(permanent.derivedPower)) {
        return { power: Math.max(0, permanent.derivedPower), exact: true }
      }
      const hasSpecialCrewValue = permanent.abilitiesRemoved !== true
        && /\b(?:crew|saddle)s?\b[\s\S]*\b(?:as though its power|toughness rather than its power)\b/i.test(permanent.oracle_text ?? '')
      if (hasSpecialCrewValue) {
        const t = Number(permanent.toughness)
        const p = Number(permanent.power)
        return { power: Math.max(Number.isFinite(p) ? p : 0, Number.isFinite(t) ? t : 0, amount), exact: false }
      }
      const p = permanent.power !== undefined ? Number(permanent.power) : NaN
      if (!Number.isFinite(p)) return { power: amount, exact: false }
      return { power: Math.max(0, p), exact: true }
    }
    resetCastContext()
    void promptDialog.chooseMany(
      `${label} ${cardName}`,
      `Tap any number of untapped creatures you control with total power ${amount} or greater.`,
      candidates.map((candidate) => {
        const p = typeof candidate.derivedPower === 'number' ? candidate.derivedPower : candidate.power
        const t = typeof candidate.derivedToughness === 'number' ? candidate.derivedToughness : candidate.toughness
        return p !== undefined && t !== undefined ? `${candidate.name} (${p}/${t})` : candidate.name
      }),
      {
        min: 1,
        max: candidates.length,
        eyebrow: 'DECISION',
        optionCardIds: candidates.map((candidate) => candidate.id),
        check: (picked) => {
          if (picked.length === 0) {
            return `Select one or more creatures with total power ${amount} or greater (0 / ${amount}).`
          }
          let sum = 0
          let allExact = true
          for (const idx of picked) {
            const info = creaturePowerFor(candidates[idx])
            sum += info.power
            if (!info.exact) allExact = false
          }
          if (allExact && sum < amount) {
            return `Selected creatures have total power ${sum}; at least ${amount} is required.`
          }
          return null
        },
      },
    ).then((picked) => {
      if (picked !== null) {
        activateKeywordAbility(cardId, abilityName, undefined, picked.map((idx) => candidates[idx].id))
      }
    })
  }

  function openCraftAbilityDialog(
    cardId: string,
    cardName: string,
    ability: NonNullable<BattlefieldCard['rulesKeywordAbilities']>['craft'],
  ): void {
    if (!ability) return
    const seat = ownedSeat()
    const matchesMaterial = (candidate: { type_line: string }) =>
      ability.materialTypes?.some((type) => new RegExp(`\\b${type}\\b`, 'i').test(candidate.type_line))
    const candidates = [
      ...(seat?.battlefieldCards ?? []).filter((candidate) => candidate.id !== cardId && matchesMaterial(candidate)),
      ...(ability.materialsMayBeExiledFromGraveyard
        ? (seat?.graveyardCards ?? []).filter((candidate) => matchesMaterial(candidate))
        : []),
    ]
    const required = ability.materialCount ?? 1
    if (candidates.length < required) {
      showTableNotice(`There are not enough eligible cards to Craft ${cardName}.`)
      return
    }
    resetCastContext()
    void promptDialog.chooseMany(
      `Craft ${cardName}`,
      `Choose ${ability.anyNumber ? 'at least ' : ''}${required} eligible card${required === 1 ? '' : 's'} to exile.`,
      candidates.map((candidate) => candidate.name),
      {
        min: required,
        max: ability.anyNumber ? candidates.length : required,
        eyebrow: 'DECISION',
        optionCardIds: candidates.map((candidate) => candidate.id),
      },
    ).then((picked) => {
      if (picked !== null) {
        activateKeywordAbility(cardId, 'craft', undefined, undefined, undefined, picked.map((idx) => candidates[idx].id))
      }
    })
  }

  return {
    openRegenerateCostDialog,
    openEquipCostDialog,
    activateKeywordAbility,
    openKeywordAbilityTargetDialog,
    openSpecializeAbilityDialog,
    openCrewAbilityDialog,
    openCraftAbilityDialog,
  }
}
