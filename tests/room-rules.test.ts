import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy } from './support/compiled'
import {
  activateLandAbility,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { createUndercityDungeonCard } from '../shared/dungeon-rooms.ts'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'seat-one',
    lifeTotal: 40,
    mainDeck: [{ id: 'draw-card', name: 'Draw card', type_line: 'Sorcery' }],
    handCards: [],
    battlefieldCards: [] as Array<Record<string, any>>,
    graveyardCards: [] as Array<Record<string, any>>,
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 10, green: 0, colorless: 10 },
    pendingLandcycling: null as Record<string, any> | null,
  }
}

function createState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    pendingKeywordChoice: null as Record<string, any> | null,
    continuousEffects: [],
    replacementEffects: [],
  }
}

function createRoom(): any {
  return {
    id: 'room-card',
    ownerSeatId: 1,
    name: 'Ticket Booth // Tunnel of Hate',
    type_line: 'Enchantment — Room // Enchantment — Room',
    mana_cost: '{2}{R} // {1}{R}',
    scryfall_uri: 'local:Ticket Booth',
    card_faces: [
      {
        name: 'Ticket Booth',
        type_line: 'Enchantment — Room',
        mana_cost: '{2}{R}',
        oracle_text: 'When you unlock this door, you gain 2 life.\n'
          + '(You may cast either half. That door unlocks on the battlefield.)',
      },
      {
        name: 'Tunnel of Hate',
        type_line: 'Enchantment — Room',
        mana_cost: '{1}{R}',
        oracle_text: 'When you unlock this door, you lose 1 life.\n'
          + '(You may cast either half. That door unlocks on the battlefield.)',
      },
    ],
    keywords: [],
    rotation: 0,
  }
}

function createKeys() {
  return {
    id: 'keys-card',
    ownerSeatId: 1,
    name: 'Keys to the House',
    type_line: 'Artifact',
    mana_cost: '{1}',
    scryfall_uri: 'local:Keys to the House',
    oracle_text: '{1}, {T}, Sacrifice this artifact: Search your library for a basic land card, '
      + 'reveal it, put it into your hand, then shuffle.\n'
      + '{3}, {T}, Sacrifice this artifact: Lock or unlock a door of target Room you control. '
      + 'Activate only as a sorcery.',
    keywords: [],
    rotation: 0,
  }
}

function queueUndercityRoom(seats: ReturnType<typeof createSeat>[], state: ReturnType<typeof createState>,
  seat: ReturnType<typeof createSeat>, roomIndex: number) {
  const dungeon: any = createUndercityDungeonCard(seat.id)
  seat.battlefieldCards.push(dungeon)
  const event = {
    type: 'dungeon-room-entered',
    cardId: dungeon.id,
    seatId: seat.id,
    roomIndex,
  }
  const abilities = flatBattlefieldTriggers(seats, [event], state)
  expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
  return { dungeon, abilities }
}

describe('Room rules', () => {
  it('casts through the selected door and triggers that door when it enters unlocked', () => {
    const seat = createSeat()
    const state = createState()
    const room = createRoom()
    seat.handCards.push(room)

    expect(getCardSpellDefinition(room, 0)?.manaCost).toEqual({ generic: 2, red: 1 })
    expect(getCardSpellDefinition(room, 1)?.manaCost).toEqual({ generic: 1, red: 1 })
    expect(getCardSpellDefinition(room, 2)).toBeNull()

    expect(castSpell(
      [seat],
      state,
      seat.id,
      room.id,
      getCardSpellDefinition(room, 1)!,
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'hand', roomDoorIndex: 1 },
    ).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.battlefieldCards[0].unlockedRoomDoors).toEqual([1])
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.lifeTotal).toBe(39)
  })

  it('unlocks a locked door by paying its cost as a sorcery', () => {
    const seat = createSeat()
    const state = createState()
    const room = { ...createRoom(), unlockedRoomDoors: [0] }
    seat.battlefieldCards.push(room)

    const ability = getCardActivatedAbilityDefinition(room)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({
      kind: 'ruleSequence',
      label: 'Unlock Tunnel of Hate',
      manaCost: { generic: 1, red: 1 },
      sorcerySpeed: true,
      instructions: [expect.objectContaining({ type: 'effectProgram',
        program: [expect.objectContaining({ op: 'unlockDoor', door: 1 })] })],
    })
    expect(activateLandAbility([seat], state, seat.id, room.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(room.unlockedRoomDoors).toEqual([0, 1])
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.lifeTotal).toBe(39)
  })

  it('unlocks a door of a catalog Room whose game id differs from its catalog id', async () => {
    // The stored definition is shared by every copy of the card: its unlock
    // ability names its source, not the catalog card's id.
    const catalog = await loadCommanderCardMap(['Ticket Booth // Tunnel of Hate'])
    const seat = createSeat()
    const state = createState()
    const room = { ...structuredClone(catalog.get('Ticket Booth // Tunnel of Hate')), id: 'game-room-7', ownerSeatId: 1,
      rotation: 0, unlockedRoomDoors: [0] }
    seat.battlefieldCards.push(room)
    expect(activateLandAbility([seat], state, seat.id, room.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(room.unlockedRoomDoors).toEqual([0, 1])
  })

  it('lets Keys to the House choose a door to toggle and triggers the unlocked door', () => {
    const seat = createSeat()
    const state = createState()
    const room = { ...createRoom(), unlockedRoomDoors: [0] }
    const keys = createKeys()
    seat.battlefieldCards.push(room, keys)

    const abilities = getCardActivatedAbilityDefinition(keys)?.activatedAbilities ?? []
    expect(abilities.map((ability) => ability.label)).toEqual([
      'Search for basic land',
      'Lock or unlock a Room door',
    ])
    expect(activateLandAbility([seat], state, seat.id, keys.id, 1, room.id).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', options: [
        { value: '0', label: 'Lock Ticket Booth' },
        { value: '1', label: 'Unlock Tunnel of Hate' },
      ] },
    })
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: '1' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(room.unlockedRoomDoors).toEqual([0, 1])
    expect(seat.graveyardCards.some((card) => card.id === keys.id)).toBe(true)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.lifeTotal).toBe(39)
  })

  it('triggers parsed room effects as Dungeon rooms are entered', () => {
    const seat = createSeat()
    const state = createState()
    const dungeonMap = {
      id: 'dungeon-map',
      ownerSeatId: 1,
      name: 'Dungeon Map',
      type_line: 'Artifact',
      mana_cost: '{3}',
      scryfall_uri: 'local:Dungeon Map',
      oracle_text: '{T}: Add {C}.\n'
        + '{3}, {T}: Venture into the dungeon. Activate only as a sorcery. '
        + '(Enter the first room or advance to the next room.)',
      keywords: [],
      rotation: 0,
    }
    const dungeon: any = {
      id: 'test-dungeon',
      name: 'Test Dungeon',
      type_line: 'Dungeon',
      scryfall_uri: 'local:Test Dungeon',
      oracle_text: 'Entrance — Draw a card. (Leads to: Vault)\nVault — Scry 1.',
      rotation: 0,
    }
    Object.assign(dungeonMap, getCardActivatedAbilityDefinition(dungeonMap))
    seat.battlefieldCards.push(dungeonMap, dungeon)

    expect(activateLandAbility([seat], state, seat.id, dungeonMap.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(dungeon.dungeonRoom).toBe(0)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.handCards.some((card) => card.id === 'draw-card')).toBe(true)
  })

  it('searches, reveals, and shuffles for a basic land on Undercity Secret Entrance', () => {
    const seat = createSeat()
    const state = createState()
    const forest = {
      id: 'secret-entrance-forest',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      colors: ['G'],
    }
    seat.mainDeck = [
      { id: 'secret-entrance-spell', name: 'Spell', type_line: 'Sorcery' },
      forest,
    ]
    queueUndercityRoom([seat], state, seat, 0)

    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.pendingLandcycling).toMatchObject({
      searchKind: 'basic-land',
      reveal: true,
      candidateCardIds: [forest.id],
    })
    expect(seat.pendingLandcycling?.optionalSearch).not.toBe(true)
    expect(resolveLandcycling(seat, forest.id, Math.random, false, state, [seat]).ok).toBe(true)
    expect(seat.handCards).toContain(forest)
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['secret-entrance-spell'])
  })

  it('requires a target and goads it on Undercity Arena', () => {
    const controller = createSeat()
    const opponent = { ...createSeat(), id: 2 }
    const state = createState()
    const creature: Record<string, any> = {
      id: 'arena-creature',
      name: 'Goblin',
      type_line: 'Creature — Goblin',
      power: '1',
      toughness: '1',
    }
    opponent.battlefieldCards.push(creature)
    const seats = [controller, opponent]
    const { abilities } = queueUndercityRoom(seats, state, controller, 4)
    expect(abilities).toContainEqual(expect.objectContaining({
      filterDungeonRoomIndex: 4,
      targetKind: 'creature',
      instructions: [legacy({ type: 'goadTargetCreature' })],
    }))

    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
      candidateCards: [expect.objectContaining({ id: creature.id })],
    })
    expect(resolvePendingKeywordChoice(seats, state, controller.id, { value: creature.id }).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.goadedBySeatIds).toContain(controller.id)
  })

  it('reveals ten cards and puts a creature onto the battlefield with counters and temporary hexproof', () => {
    const seat = createSeat()
    const state = createState()
    const creature: Record<string, any> = {
      id: 'throne-creature',
      name: 'Elf',
      type_line: 'Creature — Elf',
      power: '2',
      toughness: '2',
    }
    seat.mainDeck = [
      ...Array.from({ length: 9 }, (_, index) => ({
        id: `throne-spell-${index}`,
        name: `Spell ${index}`,
        type_line: 'Sorcery',
      })),
      creature,
    ]
    queueUndercityRoom([seat], state, seat, 8)

    // The only creature card among the ten must be chosen, so it is chosen
    // without a prompt; the ten cards are revealed once.
    const result = resolveTopOfStack([seat], state)
    expect(result.ok).toBe(true)
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(result.events.filter((event: Record<string, unknown>) => event.type === 'card-revealed'))
      .toHaveLength(10)
    expect(seat.battlefieldCards).toContain(creature)
    expect(creature.plusOneCounters).toBe(3)
    expect(state.continuousEffects).toContainEqual(expect.objectContaining({
      targetCardId: creature.id,
      duration: 'untilControllerNextTurn',
      expiresForSeatId: seat.id,
      grantedAtTurnNumber: state.turnNumber,
      operation: { type: 'addKeywords', keywords: ['Hexproof'] },
    }))
    expect(seat.mainDeck).toHaveLength(9)
    expect(result.events.some((event: Record<string, unknown>) => event.type === 'library-shuffled'))
      .toBe(true)
  })
})
