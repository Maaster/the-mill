import { applyStaticControlEffects, removePlayersObjects } from './control-effects.mjs'
import { isSliverCard } from '../engine/domains/ability-grants-and-emblems.mjs'
import { isExemptFromLegendRule } from '../engine/domains/layers-and-text.mjs'
import { drainRegenerationEvents } from '../engine/regeneration-and-cost-rules.mjs'
import { designationHeirSeatId, noteMonarchChange } from '../engine/cycling-and-designations.mjs'
import { isPermanentActiveFaceUp } from '../faces/face-down-identity.mjs'
import { isModalPermanentBack, isTransformingCard } from '../faces/transform.mjs'
import { randomInt } from '../engine/random.mjs'
import { checkPhenomenonSba, handlePlayerLeavesPlanechase } from '../engine/planechase.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, withDerivationCache } from '../rules-characteristics.mjs'
import { cardHasRule, hasCardGameLossReplacement, hasCardLifeTotalLossPrevention, getPlayerStatics } from '../card-rules.mjs'
import { engineSchemas, startProcedure } from './effect-schemas.mjs'
import { startSeatEngines } from './turn-tracking.mjs'
import { changeLifeTotalForRules } from './replacements.mjs'
import { performDrawEvent } from './damage-and-draw.mjs'
import { separateMergedCards, returnCardsLinkedToLeavingSource } from './lki-and-attachments.mjs'
import { exilePermanentForRules } from './battlefield-leaves.mjs'

function eliminateSeat(seats, seat, turnState = null) {
  seat.isEliminated = true
  removePlayersObjects(seats, seat, turnState)
  seat.mainDeck = []
  seat.handCards = []
  seat.handCount = 0
  seat.battlefieldCards = []
  seat.graveyardCards = []
  seat.graveyardCount = 0
  seat.exileCards = []
  seat.exileCount = 0
  seat.attractionPile = []
  seat.contraptionPile = []
  seat.commanderCard = null
  seat.companionCard = null
  seat.pendingInspection = null
  seat.pendingInspectionCount = 0
  seat.pendingDiscover = null
  seat.pendingCascade = null
  seat.pendingLandcycling = null
  delete seat.pendingLossReason
}

function buildDrawProcedureStep(seatId, drawResult) {
  if (drawResult?.pendingReplacementOrder) {
    return { op: 'draw', players: { seat: seatId }, amount: 0, replacementOrder: drawResult.pendingReplacementOrder }
  }
  if (drawResult?.pendingDredgeChoice) {
    return { op: 'draw', players: { seat: seatId }, amount: 0, replacement: drawResult.pendingDredgeChoice }
  }
  if (drawResult?.pendingDrawProgram) {
    return { op: 'draw', players: { seat: seatId }, amount: 0, drawProgram: drawResult.pendingDrawProgram }
  }
  return null
}

function startSbaGameLossProcedure(seats, turnState, seatId, sourceCardId, label, program, events) {
  return startProcedure(seats, turnState, {
    kind: 'sbaGameLossReplacement',
    controllerSeatId: seatId,
    ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
    label,
    program,
  }, events)
}


export function checkPlayerLossStateBasedActions({
  seats,
  turnState,
  events,
  eliminatedSeatIds,
}) {
  let changed = false
    // RL2: the players who can't lose the game, read once before anyone loses
    // in this check (704.3: the losses happen at the same time), and nobody
    // loses once one player is left: that player has won (104.2a).
    let cantLoseSeatIds = null
    const gameJustEnded = eliminatedSeatIds.length > 0
      && seats.filter((seat) => seat.resumeToken && !seat.isEliminated).length === 1
    for (const seat of gameJustEnded ? [] : seats) {
      if (seat.isEliminated) continue
      const hasPoisonLoss = Number.isSafeInteger(seat.poisonCounters) && seat.poisonCounters >= 10
      // CR 704.6c / CR 903.10a: A player dealt 21 or more combat damage by the same commander loses the game.
      const hasCommanderDamageLoss = Object.values(seat.commanderDamage ?? {}).some((entry) =>
        (Number.isSafeInteger(entry?.commander) && entry.commander >= 21)
        || (Number.isSafeInteger(entry?.partner) && entry.partner >= 21))
        || Object.values(seat.commanderDamageByCardId ?? {}).some((amount) =>
          Number.isSafeInteger(amount) && amount >= 21)
      const hasOtherGameLoss = hasPoisonLoss
        || hasCommanderDamageLoss
        || ['draw', 'effect'].includes(seat.pendingLossReason)
      if (seat.lifeTotal <= 0 && !hasOtherGameLoss
        && (seat.battlefieldCards.some(hasCardLifeTotalLossPrevention)
          || getPlayerStatics(seats, turnState, seat.id).noLossForZeroLife)) continue
      if (seat.lifeTotal > 0 && !hasPoisonLoss && !hasCommanderDamageLoss
        && !['draw', 'effect'].includes(seat.pendingLossReason)) continue
      // RL2: "You can't lose the game" (104.3, 704.5a-c): the loss doesn't
      // happen. A draw from an empty library or a "loses the game" effect is
      // over; a life total of 0 or ten poison counters is checked again.
      cantLoseSeatIds ??= new Set(seats.filter((candidate) => !candidate.isEliminated
        && getPlayerStatics(seats, turnState, candidate.id).cantLoseGame).map((candidate) => candidate.id))
      if (cantLoseSeatIds.has(seat.id)) {
        delete seat.pendingLossReason
        continue
      }
      // P6.4F (Stunning Reversal): one-shot this-turn game-loss replacement: draw 7, life becomes 1.
      const stunningIdx = (turnState.playerEffects ?? []).findIndex((e) =>
        e?.kind === 'stunningReversalNextLoss' && e.seatId === seat.id)
      if (stunningIdx !== -1) {
        const [stunning] = turnState.playerEffects.splice(stunningIdx, 1)
        const lifeDelta = 1 - seat.lifeTotal
        delete seat.pendingLossReason
        events.push({ type: 'game-loss-replaced', seatId: seat.id, sourceCardId: stunning.sourceCardId, replacement: 'stunning-reversal' })
        const canDecideDraw = Boolean(engineSchemas.startProcedure) && !turnState.pendingKeywordChoice
        const drawResult = performDrawEvent(seats, turnState, seat.id, 7, stunning.sourceCardId, false, false, { resumable: canDecideDraw })
        if (drawResult?.ok) {
          events.push(...drawResult.events)
          const drawStep = canDecideDraw ? buildDrawProcedureStep(seat.id, drawResult) : null
          if (drawStep) {
            const program = [drawStep]
            if (lifeDelta > 0) program.push({ op: 'gainLife', players: { seat: seat.id }, amount: lifeDelta })
            else if (lifeDelta < 0) program.push({ op: 'loseLife', players: { seat: seat.id }, amount: -lifeDelta })
            startSbaGameLossProcedure(seats, turnState, seat.id, stunning.sourceCardId, 'Stunning Reversal', program, events)
            if (turnState.pendingKeywordChoice) return { changed, breakLoop: true }
            changed = true
            continue
          }
        } else {
          seat.pendingLossReason = 'draw'
        }
        if (lifeDelta !== 0) {
          const canDecideLife = lifeDelta > 0 && Boolean(engineSchemas.startProcedure) && !turnState.pendingKeywordChoice
          const lifeRes = changeLifeTotalForRules(seats, turnState, seat.id, lifeDelta, events, { sourceCardId: stunning.sourceCardId }, { allowDecision: canDecideLife })
          if (lifeRes?.pendingReplacementOrder && engineSchemas.startProcedure && !turnState.pendingKeywordChoice) {
            startSbaGameLossProcedure(seats, turnState, seat.id, stunning.sourceCardId, 'Stunning Reversal', [
              { op: 'gainLife', players: { seat: seat.id }, amount: lifeDelta, replacementOrder: lifeRes.pendingReplacementOrder },
            ], events)
            if (turnState.pendingKeywordChoice) return { changed, breakLoop: true }
          }
        }
        changed = true
        continue
      }
      // P6.4F (Exquisite Archangel): exile this creature and your life total becomes your starting life total.
      const archangelSource = seat.battlefieldCards.find((card) =>
        cardHasRule(card, 'exquisiteArchangelGameLoss', seats, turnState) === true)
      if (archangelSource) {
        const replacedLoss = exilePermanentForRules(seats, turnState, archangelSource.id)
        if (replacedLoss) {
          const startingLife = Number.isSafeInteger(seat.startingLifeTotal) ? seat.startingLifeTotal : 40
          const lifeDelta = startingLife - seat.lifeTotal
          delete seat.pendingLossReason
          events.push(replacedLoss.event, {
            type: 'game-loss-replaced',
            seatId: seat.id,
            sourceCardId: archangelSource.id,
            replacement: 'exquisite-archangel',
          })
          if (lifeDelta !== 0) {
            const canDecideLife = lifeDelta > 0 && Boolean(engineSchemas.startProcedure) && !turnState.pendingKeywordChoice
            const lifeRes = changeLifeTotalForRules(seats, turnState, seat.id, lifeDelta, events, { sourceCardId: archangelSource.id }, { allowDecision: canDecideLife })
            if (lifeRes?.pendingReplacementOrder && engineSchemas.startProcedure && !turnState.pendingKeywordChoice) {
              startSbaGameLossProcedure(seats, turnState, seat.id, archangelSource.id, archangelSource.name ?? 'Exquisite Archangel', [
                { op: 'gainLife', players: { seat: seat.id }, amount: lifeDelta, replacementOrder: lifeRes.pendingReplacementOrder },
              ], events)
              if (turnState.pendingKeywordChoice) return { changed, breakLoop: true }
            }
          }
          changed = true
          continue
        }
      }
      const replacementSource = seat.battlefieldCards.find(hasCardGameLossReplacement)
      if (replacementSource) {
        if (cardHasRule(replacementSource, 'lichsMirrorGameLossReplacement', seats, turnState) === true) {
          const library = seat.mainDeck ??= []
          const moveOwnedCards = (cards, ownerSeatId) => {
            for (const moved of cards ?? []) {
              if (moved.isToken === true) continue
              moved.ownerSeatId ??= ownerSeatId
              library.push(moved)
            }
            if (Array.isArray(cards)) cards.splice(0, cards.length)
          }
          moveOwnedCards(seat.handCards, seat.id)
          moveOwnedCards(seat.graveyardCards, seat.id)
          for (const battlefieldSeat of seats) {
            for (const permanent of [...(battlefieldSeat.battlefieldCards ?? [])]) {
              if ((permanent.ownerSeatId ?? battlefieldSeat.id) !== seat.id) continue
              battlefieldSeat.battlefieldCards.splice(
                battlefieldSeat.battlefieldCards.indexOf(permanent), 1,
              )
              if (permanent.isToken !== true) {
                permanent.ownerSeatId ??= seat.id
                library.push(permanent)
              }
            }
            battlefieldSeat.battlefieldCount = battlefieldSeat.battlefieldCards.length
          }
          for (let index = library.length - 1; index > 0; index -= 1) {
            const swapIndex = randomInt(index + 1)
            ;[library[index], library[swapIndex]] = [library[swapIndex], library[index]]
          }
          seat.handCards ??= []
          seat.graveyardCards ??= []
          seat.handCount = seat.handCards.length
          seat.graveyardCount = seat.graveyardCards.length
          seat.deckCount = library.length
          const lifeDelta = 20 - seat.lifeTotal
          delete seat.pendingLossReason
          events.push({ type: 'game-loss-replaced', seatId: seat.id,
            sourceCardId: replacementSource.id, replacement: 'lichs-mirror' })
          // RV46R (119.5): the player gains or loses the difference.
          if (lifeDelta !== 0) {
            const canDecideLife = lifeDelta > 0 && Boolean(engineSchemas.startProcedure) && !turnState.pendingKeywordChoice
            const lifeRes = changeLifeTotalForRules(seats, turnState, seat.id, lifeDelta, events, { sourceCardId: replacementSource.id }, { allowDecision: canDecideLife })
            if (lifeRes?.pendingReplacementOrder && engineSchemas.startProcedure && !turnState.pendingKeywordChoice) {
              startSbaGameLossProcedure(seats, turnState, seat.id, replacementSource.id, "Lich's Mirror", [
                { op: 'gainLife', players: { seat: seat.id }, amount: lifeDelta, replacementOrder: lifeRes.pendingReplacementOrder },
                { op: 'draw', players: { seat: seat.id }, amount: 7 },
              ], events)
              if (turnState.pendingKeywordChoice) return { changed, breakLoop: true }
              changed = true
              continue
            }
          }
          const canDecideDraw = Boolean(engineSchemas.startProcedure) && !turnState.pendingKeywordChoice
          const drawResult = performDrawEvent(seats, turnState, seat.id, 7, replacementSource.id, false, false, { resumable: canDecideDraw })
          if (drawResult.ok) {
            events.push(...drawResult.events)
            const drawStep = canDecideDraw ? buildDrawProcedureStep(seat.id, drawResult) : null
            if (drawStep) {
              startSbaGameLossProcedure(seats, turnState, seat.id, replacementSource.id, "Lich's Mirror", [drawStep], events)
              if (turnState.pendingKeywordChoice) return { changed, breakLoop: true }
            }
          } else {
            seat.pendingLossReason = 'draw'
          }
          changed = true
          continue
        }
        const replacedLoss = exilePermanentForRules(seats, turnState, replacementSource.id)
        if (replacedLoss) {
          const lifeDelta = 1 - seat.lifeTotal
          delete seat.pendingLossReason
          events.push(replacedLoss.event, {
            type: 'game-loss-replaced',
            seatId: seat.id,
            sourceCardId: replacementSource.id,
          })
          if (lifeDelta !== 0) {
            const canDecideLife = lifeDelta > 0 && Boolean(engineSchemas.startProcedure) && !turnState.pendingKeywordChoice
            const lifeRes = changeLifeTotalForRules(seats, turnState, seat.id, lifeDelta, events, { sourceCardId: replacementSource.id }, { allowDecision: canDecideLife })
            if (lifeRes?.pendingReplacementOrder && engineSchemas.startProcedure && !turnState.pendingKeywordChoice) {
              startSbaGameLossProcedure(seats, turnState, seat.id, replacementSource.id, replacementSource.name ?? 'Game loss replacement', [
                { op: 'gainLife', players: { seat: seat.id }, amount: lifeDelta, replacementOrder: lifeRes.pendingReplacementOrder },
              ], events)
              if (turnState.pendingKeywordChoice) return { changed, breakLoop: true }
            }
          }
          changed = true
          continue
        }
      }
      const reason = seat.pendingLossReason === 'effect'
        ? 'effect'
        : seat.pendingLossReason === 'draw'
          ? 'draw'
          : hasPoisonLoss
            ? 'poison'
            : hasCommanderDamageLoss
              ? 'commander-damage'
              : 'life-total'
      const leavingWithPlayer = seat.battlefieldCards.filter((card) => card.returnLinkedExileOnLeave === true)
      const lostPermanents = seat.battlefieldCards.map((perm) => ({
        card: structuredClone(perm),
        characteristics: deriveCardCharacteristics(perm, turnState.continuousEffects ?? [], seats, turnState),
      }))
      eliminateSeat(seats, seat, turnState)
      eliminatedSeatIds.push(seat.id)
      const lossEvent = { type: 'player-lost', seatId: seat.id, reason }
      Object.defineProperty(lossEvent, 'lostPermanents', {
        value: lostPermanents,
        enumerable: false,
        configurable: true,
      })
      events.push(lossEvent)
      // DF2: the sources that left with the player return what they exiled (610.3).
      for (const card of leavingWithPlayer) {
        // RV44: a permanent another player controls again didn't leave.
        if (findBattlefieldCard(seats, card.id)) continue
        events.push(...returnCardsLinkedToLeavingSource(seats.filter((other) => !other.isEliminated), card, turnState))
      }
      changed = true
    }
  return { changed, breakLoop: false }
}

export function checkPostLoopDesignationsAndLegendRule({
  seats,
  turnState,
  events,
  eliminatedSeatIds,
}) {
  if (Number.isSafeInteger(turnState.monarchSeatId)
    && eliminatedSeatIds.includes(turnState.monarchSeatId)) {
    // RV43: that player becomes the monarch ("whenever you become the monarch").
    noteMonarchChange(turnState)
    const previousSeatId = turnState.monarchSeatId
    turnState.monarchSeatId = designationHeirSeatId(seats, turnState.activeSeatId)
    if (turnState.monarchSeatId !== null) events.push({ type: 'monarch-changed', seatId: turnState.monarchSeatId, previousSeatId })
  }
  if (Number.isSafeInteger(turnState.initiativeSeatId) && eliminatedSeatIds.includes(turnState.initiativeSeatId)) {
    turnState.initiativeSeatId = designationHeirSeatId(seats, turnState.activeSeatId)
    if (turnState.initiativeSeatId !== null) events.push({ type: 'initiative-taken', seatId: turnState.initiativeSeatId })
  }

  separateMergedCards(seats)
  withDerivationCache(seats, turnState, () => {
  const hasActiveDerivedKeyword = (card, keywordName) => {
    if (!isPermanentActiveFaceUp(card)) return false
    const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    if (characteristics.rulesTextAbilitiesRemoved === true) return false
    return Array.isArray(characteristics.keywords) && characteristics.keywords.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === keywordName)
  }
  // KW1: a player with no speed who controls a permanent with "Start your engines!" has speed 1 (702.179b, 704.5z).
  for (const seat of seats) {
    if (seat.isEliminated || Number.isSafeInteger(seat.speed) && seat.speed >= 1) continue
    if ((seat.battlefieldCards ?? []).some((card) => hasActiveDerivedKeyword(card, 'start your engines!'))) {
      startSeatEngines(seat)
    }
  }
  const activePlanes = turnState?.planechaseEnabled === true ? (turnState.activePlanes ?? []) : []
  const activePlaneHasAscend = activePlanes.some((plane) => plane?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'ascend')
    || /\bAscend\b/i.test(String(plane?.oracle_text ?? '')))
  for (const seat of seats) {
    const activeBattlefieldCards = (seat.battlefieldCards ?? []).filter((card) => card && card.isPhasedOut !== true)
    if (seat.hasCityBlessing === true || seat.isEliminated
      || activeBattlefieldCards.length < 10
      || (!activeBattlefieldCards.some((card) => hasActiveDerivedKeyword(card, 'ascend'))
        && !(activePlaneHasAscend && turnState.activeSeatId === seat.id))) {
      continue
    }
    seat.hasCityBlessing = true
    events.push({ type: 'city-blessing-gained', seatId: seat.id })
  }

  if (!turnState.pendingKeywordChoice) {
    const ignoresLegendRuleForAllPlayers = seats.some((seat) =>
      (seat.battlefieldCards ?? []).some((source) =>
        cardHasRule(source, 'ignoresLegendRuleForAllPlayers', seats, turnState) === true))
    const activeSeatIndex = seats.findIndex((seat) => seat.id === turnState.activeSeatId)
    const orderedSeats = activeSeatIndex < 0
      ? seats
      : [...seats.slice(activeSeatIndex), ...seats.slice(0, activeSeatIndex)]
    for (const seat of orderedSeats) {
      if (seat.isEliminated || ignoresLegendRuleForAllPlayers
        || seat.battlefieldCards.some((source) =>
          cardHasRule(source, 'ignoresLegendRuleForController', seats, turnState) === true)) continue
      const legendaryByName = new Map()
      for (const card of seat.battlefieldCards) {
        const characteristics = deriveCardCharacteristics(
          card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        )
        if (!/\bLegendary\b/i.test(characteristics.typeLine)) continue
        if (isExemptFromLegendRule(seats, turnState, seat, card, characteristics, cardHasRule, deriveCardCharacteristics)) continue
        // P6.3D: Sliver Gravemother — "The 'legend rule' doesn't apply to Slivers you control."
        if ((characteristics.allCreatureTypes === true || isSliverCard({ ...card, type_line: characteristics.typeLine }))
          && seat.battlefieldCards.some((src) => cardHasRule(src, 'ignoresLegendRuleForControllerSlivers', seats, turnState) === true)) {
          continue
        }
        // P6.5F: Spider-Verse — "The 'legend rule' doesn't apply to Spiders you control."
        if ((characteristics.allCreatureTypes === true || /\bSpider\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''))
          && seat.battlefieldCards.some((src) => cardHasRule(src, 'ignoresLegendRuleForControllerSpiders', seats, turnState) === true)) {
          continue
        }
        // TD1 / CR 712.8c: a transforming or modal double-faced permanent's name is its active face's.
        const name = (characteristics.name ?? card.name) === card.name && (isTransformingCard(card) || isModalPermanentBack(card))
          ? card.card_faces[card.isTransformed === true ? 1 : 0].name : characteristics.name ?? card.name
        if (typeof name !== 'string' || name.length === 0) continue
        const key = name.toLocaleLowerCase('en')
        const duplicates = legendaryByName.get(key) ?? []
        duplicates.push(card)
        legendaryByName.set(key, duplicates)
      }
      const duplicates = [...legendaryByName.values()].find((cards) => cards.length > 1)
      if (!duplicates) continue
      // The player chooses one to keep; the rest go to the graveyard.
      const cardIds = duplicates.map((card) => card.id).slice(0, 100)
      startProcedure(seats, turnState, { kind: 'legendRule', controllerSeatId: seat.id, label: 'Legend rule',
        program: [
          { do: 'chooseObjects', chooser: { seat: seat.id }, from: { cardIds }, min: 1, max: 1, bind: 'kept',
            prompt: 'Legend rule: choose the legendary permanent to keep.' },
          { op: 'mark', mark: 'legendRuleApplied', data: { cardIds }, cardsFrom: 'kept' },
        ] }, events)
      break
    }
  }
  })

  // Clear CR 903.9a zone-visit decline markers once a commander leaves graveyard/exile.
  for (const seat of seats) {
    for (const card of [...(seat.battlefieldCards ?? []), ...(seat.handCards ?? []), ...(seat.mainDeck ?? [])]) {
      if (card?.commanderZoneChoiceZone !== undefined) delete card.commanderZoneChoiceZone
    }
  }
  for (const item of turnState.stack ?? []) {
    if (item?.cardSnapshot?.commanderZoneChoiceZone !== undefined) delete item.cardSnapshot.commanderZoneChoiceZone
  }

  // CR 903.9a: If a commander is in a graveyard or in exile and was put there since
  // the last time state-based actions were checked, its owner may put it into the command zone.
  if (!turnState.pendingKeywordChoice && engineSchemas.startProcedure) {
    const activeSeatIndex = seats.findIndex((seat) => seat.id === turnState.activeSeatId)
    const orderedSeats = activeSeatIndex < 0
      ? seats
      : [...seats.slice(activeSeatIndex), ...seats.slice(0, activeSeatIndex)]
    let promptedCommander = false
    for (const seat of orderedSeats) {
      if (seat.isEliminated || promptedCommander) continue
      for (const [zone, cards] of [['graveyard', seat.graveyardCards ?? []], ['exile', seat.exileCards ?? []]]) {
        const commander = cards.find((card) =>
          card && card.isCommander === true
          && (card.ownerSeatId === undefined || card.ownerSeatId === null || card.ownerSeatId === seat.id)
          && card.commanderZoneChoiceZone !== zone)
        if (!commander) continue
        startProcedure(seats, turnState, {
          kind: 'commanderZoneReturn',
          controllerSeatId: seat.id,
          sourceCardId: commander.id,
          label: `Return ${commander.name} to command zone?`,
          program: [
            {
              do: 'chooseOption',
              chooser: { seat: seat.id },
              bind: 'commanderZoneDecision',
              prompt: `Your commander ${commander.name} is in ${zone}. Put it into your command zone?`,
              from: {
                values: [
                  { value: 'return', label: 'Put in command zone' },
                  { value: 'leave', label: `Leave in ${zone}` },
                ],
              },
            },
            {
              op: 'mark',
              mark: 'commanderZoneReturnApplied',
              card: commander.id,
              data: { ownerSeatId: seat.id, zone, binding: 'commanderZoneDecision' },
            },
          ],
        }, events)
        promptedCommander = true
        break
      }
    }
  }

  // SC2: again, after an Aura left or fell off.
  events.push(...applyStaticControlEffects(seats, turnState))
  // A16: the regeneration shields used since the last check ("when it regenerates this way").
  drainRegenerationEvents(turnState, events)
  // CR 312.7 / 901.10: Handle eliminated planar controllers and face-up phenomena whose trigger left the stack.
  for (const leavingSeatId of eliminatedSeatIds) {
    handlePlayerLeavesPlanechase(seats, turnState, leavingSeatId, events)
  }
  checkPhenomenonSba(seats, turnState, events)
}
