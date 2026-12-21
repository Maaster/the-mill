// Declarative multi-seat boardstate builder for complex rules interaction tests (issue #3).
import { expect } from 'vitest'
import '../../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../../server/card-rules.mjs'
import { castSpell } from '../../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../../server/rules-characteristics.mjs'
import { performStateBasedActions } from '../../server/rules-state.mjs'
import { attachEquipmentToTarget } from '../../server/rules-permanents/attachments-and-mutations.mjs'
import { familyTable, type Answer } from './family-table'
import { advance, block, settleBlocks, settleToEndOfCombat, toBlockers } from './combat-table'

export type BoardCardSpec = string | {
  name: string
  id?: string
  tapped?: boolean
  plusOneCounters?: number
  minusOneCounters?: number
  counters?: Record<string, number>
  loyalty?: number
  attachedTo?: string
  namedCard?: string
  enteredTurnNumber?: number
  enteredTimestamp?: number
  extra?: Record<string, unknown>
}

export type SeatSpec = {
  id: number
  life?: number
  mana?: Partial<{ white: number; blue: number; black: number; red: number; green: number; colorless: number }>
  battlefield?: BoardCardSpec[]
  hand?: BoardCardSpec[]
  graveyard?: BoardCardSpec[]
  exile?: BoardCardSpec[]
  library?: BoardCardSpec[]
  commander?: BoardCardSpec
}

export type BoardstateSpec = {
  seats: SeatSpec[]
  turnState?: Record<string, unknown>
}

const DEFAULT_MANA = { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 }

function normalizeCardSpec(entry: BoardCardSpec, fallbackId: string) {
  return typeof entry === 'string' ? { name: entry, id: fallbackId } : { id: fallbackId, ...entry }
}

/**
 * Constructs a multi-seat (2-4+ player) boardstate on top of `familyTable` with
 * declarative zones, counters, attachments, timestamps, mana pools, and turn state.
 */
export function createBoardstate(cards: Map<string, any>, spec: BoardstateSpec) {
  const game = familyTable(cards) as any

  const makeCopy = (name: string, id: string, ownerSeatId: number) => {
    const profile = cards.get(name)
    if (!profile) throw new Error(`Card "${name}" was not loaded into the test card map.`)
    return {
      ...structuredClone(profile),
      id,
      ownerSeatId,
      rotation: 0,
      damageMarked: 0,
      x: 0,
      y: 0,
      enteredTurnNumber: 0,
    }
  }

  // Rebuild seats to match the requested seat specs (supports 2, 3, 4+ seats).
  game.seats.length = 0
  let autoId = 0
  const nextId = (prefix: string) => `${prefix}-${++autoId}`

  for (const seatSpec of spec.seats) {
    const seatId = seatSpec.id
    const seat: any = {
      id: seatId,
      resumeToken: `seat-${seatId}`,
      lifeTotal: seatSpec.life ?? 20,
      occupied: true,
      handCards: [],
      battlefieldCards: [],
      graveyardCards: [],
      exileCards: [],
      mainDeck: [],
      manaCounters: seatSpec.mana
        ? { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...seatSpec.mana }
        : { ...DEFAULT_MANA },
    }

    const populateZone = (
      entries: BoardCardSpec[] | undefined,
      zoneName: 'battlefieldCards' | 'handCards' | 'graveyardCards' | 'exileCards' | 'mainDeck',
      prefix: string,
    ) => {
      for (const entry of entries ?? []) {
        const s = normalizeCardSpec(entry, nextId(`${prefix}-s${seatId}`))
        const card = makeCopy(s.name, s.id!, seatId)
        if (s.tapped) card.rotation = 90
        if (typeof s.plusOneCounters === 'number') card.plusOneCounters = s.plusOneCounters
        if (typeof s.minusOneCounters === 'number') card.minusOneCounters = s.minusOneCounters
        if (s.counters) card.counters = { ...(card.counters ?? {}), ...s.counters }
        if (typeof s.loyalty === 'number') card.loyalty = s.loyalty
        if (s.attachedTo) card.attachedToCardId = s.attachedTo
        if (s.namedCard) card.namedCard = s.namedCard
        if (typeof s.enteredTurnNumber === 'number') card.enteredTurnNumber = s.enteredTurnNumber
        if (typeof s.enteredTimestamp === 'number') card.enteredTimestamp = s.enteredTimestamp
        if (s.extra) Object.assign(card, s.extra)
        seat[zoneName].push(card)
      }
    }

    populateZone(seatSpec.battlefield, 'battlefieldCards', 'bf')
    populateZone(seatSpec.hand, 'handCards', 'hand')
    populateZone(seatSpec.graveyard, 'graveyardCards', 'gy')
    populateZone(seatSpec.exile, 'exileCards', 'ex')

    if (seatSpec.library) {
      populateZone(seatSpec.library, 'mainDeck', 'lib')
    } else {
      const filler = cards.has('Island') ? 'Island' : Array.from(cards.keys())[0]
      for (let i = 1; i <= 6; i += 1) {
        seat.mainDeck.push(makeCopy(filler, `deck-${seatId}-${i}`, seatId))
      }
    }

    if (seatSpec.commander) {
      const s = normalizeCardSpec(seatSpec.commander, nextId(`cmd-s${seatId}`))
      seat.commanderCard = { ...makeCopy(s.name, s.id!, seatId), isCommander: true, ...(s.extra ?? {}) }
    }

    game.seats.push(seat)
  }

  if (spec.turnState) {
    Object.assign(game.state, spec.turnState)
  }

  // Apply full attachment profiles for any pre-attached Equipment/Auras on the battlefield.
  for (const s of game.seats) {
    for (const card of s.battlefieldCards) {
      if (typeof card.attachedToCardId === 'string') {
        const target = game.find(card.attachedToCardId)
        if (target) {
          attachEquipmentToTarget(game.seats, card, target, [], game.state)
        }
      }
    }
  }

  refreshBattlefieldRuleEffects(game.seats, game.state)

  const seat = (seatId: number) => game.seats.find((s: any) => s.id === seatId)
  const lifeOf = (seatId: number) => seat(seatId)?.lifeTotal
  const viewById = (cardOrId: string | any) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const card = typeof cardOrId === 'string' ? game.find(cardOrId) : cardOrId
    if (!card) throw new Error(`Card "${String(cardOrId)}" not found on battlefield.`)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state) as any
  }
  const sba = () => {
    const events: any[] = []
    performStateBasedActions(game.seats, game.state, events)
    if (events.length) game.trigger(events)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return events
  }

  // Cast a card that is already in a seat's hand without refilling mana (for exact cost-reduction tests).
  const castFromHand = (seatId: number, cardId: string, targets: any = {}, choices?: any) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = seatId
    const s = seat(seatId)
    const card = s.handCards.find((c: any) => c.id === cardId)
    if (!card) throw new Error(`Card "${cardId}" not found in seat ${seatId} hand.`)
    return castSpell(
      game.seats,
      game.state,
      seatId,
      cardId,
      getCardSpellDefinition(card),
      targets,
      getBattlefieldTriggeredAbilities,
      choices,
    ) as any
  }

  return {
    ...game,
    seat,
    lifeOf,
    view: viewById,
    sba,
    castFromHand,
    advance: (fromStep: string, activeSeatId = 1) => advance(game, fromStep, activeSeatId),
    toBlockers: () => toBlockers(game),
    block: (blockerId: string, attackerId: string, seatId = 2) => block(game, blockerId, attackerId, seatId),
    settleBlocks: (answers: string[] = []) => settleBlocks(game, answers),
    settleToEndOfCombat: (answers: string[] = []) => settleToEndOfCombat(game, answers),
    refresh: () => refreshBattlefieldRuleEffects(game.seats, game.state),
    getTriggers: () => getBattlefieldTriggeredAbilities(game.seats, game.state),
  }
}
