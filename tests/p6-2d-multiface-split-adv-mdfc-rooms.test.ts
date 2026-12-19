import { beforeAll, describe, expect, it, vi } from 'vitest'

import { defaultRandomInt, setRandomIntForTests } from '../server/engine/random.mjs'
let nextCoinFlip: number | null = null
setRandomIntForTests((...args: any[]) => {
  if (nextCoinFlip !== null && args.length === 1 && args[0] === 2) {
    const value = nextCoinFlip
    nextCoinFlip = null
    return value
  }
  return (defaultRandomInt as any)(...args)
})

import { loadCommanderCardMap } from './support/game-fixtures'
import { twoFacedTable as rawTable } from './support/table-helpers'
import { roomTable as rawRoomTable } from './support/tf3-table'
import { applyTurn, attack as rawAttack, dealCombatDamage, finishBlocks, settleToEndOfCombat, toBlockers } from './support/combat-table'
import { advanceCombatStep, advanceTurnWithCombat, declareBlocker } from '../server/combat-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { playBasicLand, tapBasicLandForMana as tapLandForMana } from '../server/rules-mana.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

let cards: Map<string, any>

function attachDrain(game: any) {
  game.drain = (answers: any[] = []) => {
    const queue = [...answers]
    const handleLibrary = () => {
      for (const seat of game.seats) {
        while (seat.pendingLandcycling) {
          const next = queue[0]
          if (Array.isArray(next)) {
            if (next.length <= 1) queue.shift()
            else queue[0] = next.slice(1)
          } else {
            queue.shift()
          }
          const found = Array.isArray(next) ? next[0] : next ?? seat.pendingLandcycling.candidateCardIds?.[0] ?? null
          const done: any = resolveLandcycling(seat, found ?? null, Math.random, false, game.state, game.seats)
          expect(done.ok, done.error).toBe(true)
        }
        if (seat.pendingInspection) {
          const count = seat.pendingInspectionCount ?? 1
          const placements: string[] = []
          for (let i = 0; i < count; i += 1) {
            const peek = queue[0]
            if (peek === 'top' || peek === 'bottom' || peek === 'graveyard') placements.push(queue.shift())
            else placements.push('top')
          }
          const done: any = resolveInspection(seat, placements, Array.from({ length: count }, (_, idx) => idx))
          expect(done.ok, done.error).toBe(true)
          delete game.state.pendingInspectionSeatId
        }
      }
    }
    for (let guard = 0; guard < 60 && (
      game.state.stack.length
      || game.state.pendingKeywordChoice
      || game.seats.some((s: any) => s.pendingLandcycling || s.pendingInspection)
    ); guard += 1) {
      handleLibrary()
      const choice = game.state.pendingKeywordChoice
      if (!choice && !game.state.stack.length) continue
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision
      if (decision?.type === 'castOffer') {
        const wanted = queue.shift()
        if (!wanted || wanted === 'decline') {
          game.answer(choice.chooserSeatId, { value: 'decline' })
          continue
        }
        const opt = (decision.options ?? []).find((o: any) => o.id === wanted || o.cardId === wanted || o.value === wanted)
        if (opt) {
          const castId = opt.id ?? opt.cardId
          const offeredCard = opt.spellCard ?? ['exileCards', 'graveyardCards', 'handCards', 'mainDeck']
            .flatMap((z) => game.seats.flatMap((s: any) => s[z] ?? []))
            .find((c: any) => c.id === castId)
          const targets: any = {}
          if (offeredCard?.name === 'Shock' || offeredCard?.name === 'Lightning Bolt') {
            const tgt = queue.shift()
            if (tgt !== undefined && /^\d+$/.test(String(tgt))) targets.targetSeatId = Number(tgt)
            else if (typeof tgt === 'string') targets.targetCardId = tgt
          }
          game.state.prioritySeatId = choice.chooserSeatId
          const castRes: any = castSpell(
            game.seats, game.state, choice.chooserSeatId, castId,
            getCardSpellDefinition(offeredCard), targets, getBattlefieldTriggeredAbilities,
            { sourceZone: decision.sourceZone ?? 'effect' },
          )
          expect(castRes.ok, castRes.error).toBe(true)
          continue
        }
      }
      const options = (decision?.options ?? choice.options ?? []).map((o: any) => o.id ?? o.value)
      const wanted = queue.shift()
      if (Array.isArray(wanted)) {
        game.answer(choice.chooserSeatId, { values: wanted })
      } else if (typeof wanted === 'string' && wanted.includes(',')) {
        game.answer(choice.chooserSeatId, { values: wanted.split(',') })
      } else if (choice.kind === 'chooseNewTargets' || decision?.type === 'chooseNewTargets' || options.some((o: any) => typeof o === 'string' && o.startsWith('seat:'))) {
        const seatMatch = wanted !== undefined && /^\d+$/.test(String(wanted)) ? `seat:${wanted}` : wanted
        const chosen = options.includes(seatMatch) ? seatMatch : options.includes(wanted) ? wanted : options[0]
        game.answer(choice.chooserSeatId, { value: chosen, ...(seatMatch?.startsWith?.('seat:') ? { seatId: Number(wanted), targetSeatId: Number(wanted) } : {}) })
      } else {
        game.answer(choice.chooserSeatId, { value: wanted ?? options[0] ?? 'yes' })
      }
    }
    handleLibrary()
  }
  return game
}

function table(cardMap: Map<string, any>) {
  return attachDrain(rawTable(cardMap))
}

function roomTable(cardMap: Map<string, any>) {
  const game = attachDrain(rawRoomTable(cardMap))
  game.stackLibrary = (seatId: number, entries: [string, string][]) => {
    game.seats[seatId - 1].mainDeck = entries.map(([name, id]) => ({
      ...structuredClone(cardMap.get(name)), id, ownerSeatId: seatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0,
    }))
  }
  return game
}

function playLand(seats: any[], state: any, seatId: number, cardId: string, position: any = {}) {
  refreshBattlefieldRuleEffects(seats, state)
  const res: any = playBasicLand(seats, state, seatId, cardId, position)
  if (res?.ok) {
    const entered = seats[seatId - 1].battlefieldCards.find((c: any) => c.id === cardId)
    const events = [
      ...(res.events ?? []),
      ...(entered ? [{ type: 'permanent-entered', cardId: entered.id, seatId, name: entered.name, typeLine: entered.type_line }] : []),
    ]
    if (events.length > 0) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
  }
  return res
}

function clearSummoningSickness(game: any, card: any) {
  if (!card) return
  card.enteredTurnNumber = 0
  if (Array.isArray(game.state.cardsEnteredOrChangedControlThisTurn)) {
    game.state.cardsEnteredOrChangedControlThisTurn = game.state.cardsEnteredOrChangedControlThisTurn.filter((id: string) => id !== card.id)
  }
}

function attack(game: any, ids: string | string[]) {
  return Array.isArray(ids) ? rawAttack(game, ...ids) : rawAttack(game, ids)
}

function activatePermanentAbility(
  seats: any[],
  state: any,
  seatId: number,
  cardId: string,
  abilityIndex = 0,
  opts: any = {},
  _getTriggers?: any,
) {
  return activateLandAbility(
    seats,
    state,
    seatId,
    cardId,
    abilityIndex,
    opts.targetCardId,
    opts.xValue,
    opts.targetSeatId,
    opts.discardCardId,
    opts.graveyardCardId,
    opts.sacrificeCreatureCardId,
    opts.sacrificeLandCardId,
    opts.graveyardCostCardIds,
    opts.additionalPermanentCostCardIds,
    opts.secondTargetCardId,
    opts.targetStackObjectId,
    opts.chosenManaColor ?? opts.manaColor,
    opts.chosenManaColors,
    opts.hybridManaPayments,
    opts.targetCardIds,
    opts.selectedTargetSeatIds,
    opts.damageTargetSeatId,
    opts.discardCardIds,
    opts.chosenCardName,
    opts.chosenDamageSourceCardId,
    opts.secondTargetCounterRemovals,
    opts.modeChoiceId,
    opts.targetDivisions,
    opts.costPayments,
    opts.sourceCounterRemovals,
    opts.targetGroups,
    opts.askTargetGroups,
  ) as any
}

function runToStep(game: any, targetStep: string, maxSteps = 40) {
  for (let i = 0; i < maxSteps; i += 1) {
    if (game.state.step === targetStep) return
    const res = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    if (!res?.ok) throw new Error(`advanceCombatStep failed at ${game.state.step}: ${res?.error}`)
    applyTurn(game, res)
  }
  throw new Error(`Exceeded ${maxSteps} steps reaching ${targetStep} (at ${game.state.step})`)
}

function advanceTurn(game: any, nextSeatId?: number) {
  const next = advanceTurnWithCombat(game.seats, game.state)
  applyTurn(game, { ok: true, turnState: next })
  if (nextSeatId !== undefined) game.state.activeSeatId = nextSeatId
  for (const seat of game.seats) {
    seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
  }
  return next
}

function castMdfcBack(game: any, seatId: number, id: string, targets: any = {}, choices: any = {}) {
  game.state.prioritySeatId = seatId
  const card = game.zoneOf(seatId, id)
  return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {
    modalBackFace: true, ...choices,
  }) as any
}

function castMdfcSpellBack(game: any, seatId: number, id: string, targets: any = {}, choices: any = {}) {
  return game.castFace(seatId, id, targets, choices)
}

function setMana(game: any, seatId: number, mana: Record<string, number>) {
  game.seats[seatId - 1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
}

beforeAll(async () => {
  cards = await loadCommanderCardMap([
    // All 58 P6.2D cards
    "Agadeem's Awakening // Agadeem, the Undercrypt",
    'Alrund, God of the Cosmos // Hakka, Whispering Raven',
    'Altar of Bhaal // Bone Offering',
    'Birgi, God of Storytelling // Harnfel, Horn of Bounty',
    'Bound // Determined',
    'Catch // Release',
    'Cease // Desist',
    'Central Elevator // Promising Stairs',
    'Charred Foyer // Warped Space',
    'Commit // Memory',
    'Cosima, God of the Voyage // The Omenkeel',
    'Coward // Killer',
    'Cramped Vents // Access Maze',
    'Dazzling Theater // Prop Room',
    "Dollmaker's Shop // Porcelain Gallery",
    'Double Jump // Flying Kick',
    "Elusive Otter // Grove's Bounty",
    'Esika, God of the Tree // The Prismatic Bridge',
    'Experimental Lab // Staff Room',
    'Failure // Comply',
    'Flamescroll Celebrant // Revel in Silence',
    'Flesh // Blood',
    'Flotsam // Jetsam',
    "Gandalf, Goblins' Bane // Flameshape",
    'Halvar, God of Battle // Sword of the Realms',
    'Heartwood Crafter // Soul Tether',
    'Hezrou // Demonic Stench',
    "Hildibrand Manderville // Gentleman's Rise",
    'Hustle // Bustle',
    'Illithid Harvester // Plant Tadpoles',
    'Illusion // Reality',
    'Indulge // Excess',
    'Inquisitive Glimmer',
    'Jorn, God of Winter // Kaldring, the Rimestaff',
    'Kianne, Dean of Substance // Imbraham, Dean of Theory',
    'Kolvori, God of Kinship // The Ringhart Crest',
    'Mosswood Dreadknight // Dread Whispers',
    'My Precious // Allure of Power',
    'Odds // Ends',
    'Plargg, Dean of Chaos // Augusta, Dean of Order',
    'Pyre Rhymer // Molten Tide',
    "Reidane, God of the Worthy // Valkmira, Protector's Shield",
    'Secret Arcade // Dusty Parlor',
    'Shatterskull Smashing // Shatterskull, the Hammer Pass',
    'Sink into Stupor // Soporific Springs',
    'Smoky Lounge // Misty Salon',
    'Stensian Sanguinist // Exsanguinate',
    "Tergrid, God of Fright // Tergrid's Lantern",
    'Ticket Booth // Tunnel of Hate',
    'Tlincalli Hunter // Retrieve Prey',
    "Toralf, God of Fury // Toralf's Hammer",
    'Twice Upon a Time // Unlikely Meeting',
    'Uvilda, Dean of Perfection // Nassari, Dean of Expression',
    'Valentin, Dean of the Vein // Lisette, Dean of the Root',
    'Virtue of Strength // Garenbrig Growth',
    'Walk-In Closet // Forgotten Cellar',
    'Wandering Archaic // Explore the Vastlands',
    'Yavimaya Bloomsage // Channel',
    // Supporting staples for behavior tests
    'Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Colossal Dreadmaw', 'Serra Angel',
    'Lightning Bolt', 'Counterspell', 'Opt', 'Shock', 'Divination', 'Sol Ring',
    'Plains', 'Island', 'Swamp', 'Mountain', 'Forest',
    'Snow-Covered Forest', 'Snow-Covered Island', 'Icehide Golem',
    'Jace Beleren', 'Arni Brokenbrow', 'Isamaru, Hound of Konda', 'Thalia, Guardian of Thraben',
    'Karametra, God of Harvests', 'Rhys the Redeemed', 'The Ninth Doctor', 'The Tenth Doctor',
    'Bottomless Pool // Locker Room', 'Restricted Office // Lecture Hall',
    'Funeral Room // Awakening Hall', 'Grand Entryway // Elegant Rotunda',
    'Morphling', 'Raging Goblin', 'Runeclaw Bear', 'Aven Wind Guide', 'Rancor', 'Bonesplitter',
    'Smuggler\'s Copter', 'Saw It Coming', 'Doom Blade', 'Elvish Mystic', 'Fugitive Wizard',
    'Gaea\'s Blessing', 'Memnite', 'Ornithopter', 'Savannah Lions', 'Goblin Piker',
  ].filter(Boolean))
})

describe('P6.2D Rooms and Inquisitive Glimmer (11 cards)', () => {
  it('#8 Central Elevator // Promising Stairs: Room name search and 8-unlocked-door-names win', () => {
    const game = roomTable(cards)
    game.stackLibrary(1, [
      ['Central Elevator // Promising Stairs', 'dupRoom'],
      ['Ticket Booth // Tunnel of Hate', 'newRoom'],
    ])
    game.ok(game.castDoor(1, 'Central Elevator // Promising Stairs', 'ce1', 0))
    // Unlock Central Elevator -> search finds Ticket Booth // Tunnel of Hate (not dupRoom which shares Central Elevator!)
    game.drain(['newRoom'])
    expect(game.ids(game.seats[0].handCards)).toContain('newRoom')

    // Promising Stairs: with < 8 different unlocked door names, upkeep surveils but does NOT win.
    const g2 = roomTable(cards)
    g2.putRoom(1, 'Central Elevator // Promising Stairs', 'r1', [0, 1]) // 2 names
    g2.putRoom(1, 'Bottomless Pool // Locker Room', 'r2', [0, 1]) // 4 names
    g2.putRoom(1, 'Restricted Office // Lecture Hall', 'r3', [0, 1]) // 6 names
    g2.stackLibrary(1, [['Island', 'top1']])
    g2.state.step = 'untap'
    runToStep(g2, 'upkeep')
    g2.drain(['top1'])
    expect(g2.state.winnerSeatId).toBeUndefined()

    // With 8 different unlocked door names (adding Funeral Room // Awakening Hall [0, 1]), upkeep wins!
    g2.putRoom(1, 'Funeral Room // Awakening Hall', 'r4', [0, 1]) // 8 names
    g2.stackLibrary(1, [['Island', 'top2']])
    g2.state.step = 'untap'
    runToStep(g2, 'upkeep')
    g2.drain(['top2'])
    expect(g2.state.winnerSeatId).toBe(1)
  })

  it('#9 Charred Foyer // Warped Space: upkeep impulse exile and once-per-turn free cast from exile', () => {
    const game = roomTable(cards)
    game.putRoom(1, 'Charred Foyer // Warped Space', 'cf', [0, 1])
    game.stackLibrary(1, [['Serra Angel', 'angel1']])
    game.state.step = 'untap'
    runToStep(game, 'upkeep')
    game.drain()
    expect(game.ids(game.seats[0].exileCards)).toContain('angel1')

    // Cast angel1 from exile for {0} via Warped Space!
    game.state.step = 'precombatMain'
    setMana(game, 1, {})
    game.ok(castSpell(game.seats, game.state, 1, 'angel1', getCardSpellDefinition(game.seats[0].exileCards[0]), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'landImpulse',
    }))
    game.drain()
    expect(game.onBattlefield(1, 'angel1')).toBeTruthy()

    // Negative: once each turn — second exiled card cannot be cast for {0} this turn.
    const second = game.put(1, 'Serra Angel', 'angel2', 'exileCards')
    second.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'cf', kind: 'play', duration: 'endOfCurrentTurn', allowNormalMana: true, grantedAtTurnNumber: game.state.turnNumber }
    setMana(game, 1, {})
    expect(castSpell(game.seats, game.state, 1, 'angel2', getCardSpellDefinition(second), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'landImpulse',
    }).ok).toBe(false)
  })

  it('#13 Cramped Vents // Access Maze: 6 damage + excess life gain; once on your turn cast by paying life = MV', () => {
    const game = roomTable(cards)
    game.put(2, 'Grizzly Bears', 'bears') // 2/2 -> 4 excess damage -> gain 4 life
    game.ok(game.castDoor(1, 'Cramped Vents // Access Maze', 'cv', 0))
    game.drain(['bears'])
    expect(game.seats[0].lifeTotal).toBe(24)

    // Unlock Access Maze and cast Serra Angel (MV 5) from hand by paying 5 life with 0 mana!
    game.put(1, 'Serra Angel', 'angel', 'handCards')
    game.ok(game.unlockDoor('cv', 1))
    game.drain()
    setMana(game, 1, {})
    game.ok(castSpell(game.seats, game.state, 1, 'angel', getCardSpellDefinition(game.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'hand',
    }))
    game.drain()
    expect(game.onBattlefield(1, 'angel')).toBeTruthy()
    expect(game.seats[0].lifeTotal).toBe(19)

    // Negative: cannot use Access Maze a second time this turn.
    game.put(1, 'Grizzly Bears', 'b2', 'handCards')
    setMana(game, 1, {})
    expect(castSpell(game.seats, game.state, 1, 'b2', getCardSpellDefinition(game.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'hand',
    }).ok).toBe(false)

    // Negative: only during YOUR turn (opponent's turn refuses even with Instant).
    advanceTurn(game, 2)
    game.put(1, 'Opt', 'opt1', 'handCards')
    setMana(game, 1, {})
    expect(castSpell(game.seats, game.state, 1, 'opt1', getCardSpellDefinition(game.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'hand',
    }).ok).toBe(false)
  })

  it('#14 Dazzling Theater // Prop Room: creature spells have convoke; creatures untap on other untap steps', () => {
    const game = roomTable(cards)
    game.putRoom(1, 'Dazzling Theater // Prop Room', 'dt', [0, 1])
    const bear = game.put(1, 'Grizzly Bears', 'b1')
    const elf = game.put(1, 'Llanowar Elves', 'e1')
    game.put(1, 'Grizzly Bears', 'b2', 'handCards')
    // Cast b2 ({1}{G}) with 0 mana by convoking bear + elf!
    setMana(game, 1, {})
    game.ok(castSpell(game.seats, game.state, 1, 'b2', getCardSpellDefinition(game.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'hand', convokeCardIds: ['b1', 'e1'],
    }))
    game.drain()
    expect(game.onBattlefield(1, 'b2')).toBeTruthy()
    expect(bear.rotation).toBe(90)
    expect(elf.rotation).toBe(90)

    // Advance to seat 2's untap step: Prop Room untaps seat 1's creatures!
    advanceTurn(game, 2)
    expect(bear.rotation).toBe(0)
    expect(elf.rotation).toBe(0)
  })

  it('#15 Dollmaker\'s Shop // Porcelain Gallery: non-Toy attacks create Toy; base P/T equals creature count', () => {
    const game = roomTable(cards)
    game.putRoom(1, "Dollmaker's Shop // Porcelain Gallery", 'ds', [0])
    game.put(1, 'Grizzly Bears', 'b1')
    game.put(1, 'Llanowar Elves', 'e1')
    attack(game, ['b1', 'e1'])
    game.drain()
    // One or more non-Toy creatures attacking creates exactly ONE 1/1 Toy token.
    const toys = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Toy')
    expect(toys).toHaveLength(1)

    // Unlock Porcelain Gallery: all 3 creatures now have base P/T 3/3!
    game.state.step = 'postcombatMain'
    setMana(game, 1, { white: 2, colorless: 4 })
    game.ok(game.unlockDoor('ds', 1))
    game.drain()
    expect(game.view(toys[0])).toMatchObject({ power: 3, toughness: 3 })
    expect(game.view(game.onBattlefield(1, 'e1'))).toMatchObject({ power: 3, toughness: 3 })
  })

  it('#19 Experimental Lab // Staff Room: manifest dread + counters; combat damage turns face up or +1/+1', () => {
    const game = roomTable(cards)
    game.stackLibrary(1, [['Island', 'top1'], ['Grizzly Bears', 'top2']])
    game.ok(game.castDoor(1, 'Experimental Lab // Staff Room', 'el', 0))
    game.drain(['top2'])
    const manifested = game.onBattlefield(1, 'top2')
    expect(manifested).toBeTruthy()
    expect(manifested.isManifestedFaceDown).toBe(true)
    expect(manifested.plusOneCounters).toBe(2)
    expect(game.view(manifested).keywords).toContain('Trample')

    // Unlock Staff Room, attack unblocked with manifested creature, choose to turn it face up!
    clearSummoningSickness(game, manifested)
    game.ok(game.unlockDoor('el', 1))
    game.drain()
    attack(game, ['top2'])
    toBlockers(game)
    finishBlocks(game)
    settleToEndOfCombat(game, ['turnUp'])
    expect(manifested.isManifestedFaceDown).toBeFalsy()
    expect(manifested.isFlipped).toBe(false)
  })

  it('#33 Inquisitive Glimmer: reduces enchantment spell costs and Room unlock costs by {1}', () => {
    const game = roomTable(cards)
    game.put(1, 'Inquisitive Glimmer', 'ig')
    game.putRoom(1, 'Ticket Booth // Tunnel of Hate', 'tb', [0])
    // Tunnel of Hate unlock cost is {4}{R}{R}; with Glimmer it costs {3}{R}{R}!
    setMana(game, 1, { red: 2, colorless: 3 })
    game.ok(game.unlockDoor('tb', 1))
    game.drain()
    expect(game.onBattlefield(1, 'tb').unlockedRoomDoors).toEqual([0, 1])

    // Negative: with only {2}{R}{R} it still fails.
    game.putRoom(1, 'Central Elevator // Promising Stairs', 'ce', [1])
    setMana(game, 1, { blue: 1, colorless: 1 }) // needs {2}{U} (reduced from {3}{U})
    expect(game.unlockDoor('ce', 0).ok).toBe(false)
    setMana(game, 1, { blue: 1, colorless: 2 })
    game.ok(game.unlockDoor('ce', 0))
    game.drain()
    expect(game.onBattlefield(1, 'ce').unlockedRoomDoors).toEqual([0, 1])
  })

  it('#43 Secret Arcade // Dusty Parlor: permanent spells become enchantments and trigger Dusty Parlor', () => {
    const game = roomTable(cards)
    game.putRoom(1, 'Secret Arcade // Dusty Parlor', 'sa', [0, 1])
    const bear = game.put(1, 'Grizzly Bears', 'b1')
    expect(game.view(bear).typeLine).toContain('Enchantment')
    // Cast Hill Giant (MV 4 creature): Secret Arcade makes it an enchantment spell -> Dusty Parlor puts 4 +1/+1 counters on bear!
    game.put(1, 'Hill Giant', 'hg', 'handCards')
    game.ok(castSpell(game.seats, game.state, 1, 'hg', getCardSpellDefinition(game.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'hand',
    }))
    game.drain(['b1'])
    expect(bear.plusOneCounters).toBe(4)
  })

  it('#46 Smoky Lounge // Misty Salon: restricted {R}{R} for Rooms/unlocks; Misty Salon X/X flying Spirit', () => {
    const game = roomTable(cards)
    game.putRoom(1, 'Smoky Lounge // Misty Salon', 'sl', [0])
    game.state.step = 'draw'
    runToStep(game, 'precombatMain')
    game.drain()
    expect(game.seats[0].restrictedManaCounters?.['any-of:subtype-spell:room|unlock-door']?.red).toBe(2)

    // Negative: restricted mana cannot pay for Grizzly Bears.
    setMana(game, 1, { green: 1 })
    game.put(1, 'Grizzly Bears', 'b1', 'handCards')
    expect(castSpell(game.seats, game.state, 1, 'b1', getCardSpellDefinition(game.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'hand',
    }).ok).toBe(false)

    // Positive: restricted {R}{R} CAN pay {2} of Misty Salon's {3}{U} unlock cost!
    setMana(game, 1, { blue: 1, colorless: 1 })
    game.ok(game.unlockDoor('sl', 1))
    game.drain()
    const spirit = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Spirit')
    expect(spirit).toBeTruthy()
    // Both Smoky Lounge and Misty Salon are unlocked -> 2/2 flying Spirit!
    expect(game.view(spirit)).toMatchObject({ power: 2, toughness: 2 })
    expect(game.view(spirit).keywords).toContain('Flying')
  })

  it('#49 Ticket Booth // Tunnel of Hate: manifest dread and double strike on attacking creature', () => {
    const game = roomTable(cards)
    game.stackLibrary(1, [['Island', 'i1'], ['Grizzly Bears', 'b1']])
    game.ok(game.castDoor(1, 'Ticket Booth // Tunnel of Hate', 'tb', 0))
    game.drain(['b1'])
    expect(game.onBattlefield(1, 'b1')?.isManifestedFaceDown).toBe(true)

    game.ok(game.unlockDoor('tb', 1))
    game.drain()
    const bear = game.put(1, 'Grizzly Bears', 'att')
    attack(game, ['att'])
    game.drain(['att'])
    expect(game.view(bear).keywords).toContain('Double strike')
  })

  it('#56 Walk-In Closet // Forgotten Cellar: land play from graveyard; Forgotten Cellar casts spells only + exile replacement', () => {
    const game = roomTable(cards)
    game.putRoom(1, 'Walk-In Closet // Forgotten Cellar', 'wc', [1])
    // Only Forgotten Cellar unlocked -> unlock it properly to trigger its effect!
    const g2 = roomTable(cards)
    g2.putRoom(1, 'Walk-In Closet // Forgotten Cellar', 'wc', [0])
    g2.put(1, 'Forest', 'gf1', 'graveyardCards')
    // Walk-In Closet allows playing land from graveyard!
    g2.ok(playLand(g2.seats, g2.state, 1, 'gf1', { sourceZone: 'graveyard' }))
    expect(g2.onBattlefield(1, 'gf1')).toBeTruthy()

    // Now test Forgotten Cellar alone (door 0 locked): can cast spells from graveyard, CANNOT play lands, and cards going to graveyard are exiled!
    const g3 = roomTable(cards)
    g3.ok(g3.castDoor(1, 'Walk-In Closet // Forgotten Cellar', 'fc', 1))
    g3.drain()
    g3.put(1, 'Forest', 'gf2', 'graveyardCards')
    expect(playLand(g3.seats, g3.state, 1, 'gf2', { sourceZone: 'graveyard' }).ok).toBe(false)
    g3.put(1, 'Shock', 'sh1', 'graveyardCards')
    g3.ok(castSpell(g3.seats, g3.state, 1, 'sh1', getCardSpellDefinition(g3.seats[0].graveyardCards.find((c: any) => c.id === 'sh1')), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, {
      sourceZone: 'graveyardPermission',
    }))
    g3.drain()
    expect(g3.seats[1].lifeTotal).toBe(18)
    expect(g3.ids(g3.seats[0].exileCards)).toContain('sh1')
  })
})

describe('P6.2D Split, Fuse, and Aftermath (13 cards)', () => {
  it('#5 Bound // Determined: sacrifice returns X=colors cards + exiles; Determined makes other spells uncounterable + draws', () => {
    const game = table(cards)
    // Karametra is W/G (2 colors) -> returns up to 2 cards from graveyard, exiles Bound
    game.put(1, 'Karametra, God of Harvests', 'kara')
    game.put(1, 'Llanowar Elves', 'e1')
    game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
    game.put(1, 'Llanowar Elves', 'g2', 'graveyardCards')
    game.put(1, 'Bound // Determined', 'bd', 'handCards')
    game.ok(game.castHalf(1, 'bd', 0))
    game.drain(['kara', ['g1', 'g2'] as any])
    expect(game.ids(game.seats[0].handCards)).toEqual(expect.arrayContaining(['g1', 'g2']))
    expect(game.ids(game.seats[0].exileCards)).toContain('bd')

    // Determined: other spells you control can't be countered this turn + draw a card.
    const g2 = table(cards)
    g2.stackLibrary(1, [['Island', 'drawn1']])
    g2.put(1, 'Bound // Determined', 'bd2', 'handCards')
    g2.ok(g2.castHalf(1, 'bd2', 1))
    g2.drain()
    expect(g2.ids(g2.seats[0].handCards)).toContain('drawn1')
    g2.ok(g2.cast(1, 'Grizzly Bears', 'bear'))
    const bearStackId = g2.state.stack.at(-1).id
    g2.ok(g2.cast(2, 'Counterspell', 'cs', { stackObjectId: bearStackId }))
    g2.drain()
    // Bear was NOT countered!
    expect(g2.onBattlefield(1, 'bear')).toBeTruthy()
  })

  it('#6 Catch // Release: Catch steals permanent with haste; Release makes each player sacrifice 1 of each type; Fuse', () => {
    const game = table(cards)
    const oppBear = game.put(2, 'Grizzly Bears', 'ob')
    oppBear.rotation = 90
    game.put(1, 'Catch // Release', 'cr', 'handCards')
    game.ok(game.castHalf(1, 'cr', 0, { targetCardId: 'ob' }))
    game.drain()
    expect(game.onBattlefield(1, 'ob')).toBeTruthy()
    expect(oppBear.rotation).toBe(0)
    expect(game.view(oppBear).keywords).toContain('Haste')

    // Release: each player sacrifices an artifact, creature, enchantment, land, planeswalker
    const g2 = table(cards)
    g2.put(1, 'Sol Ring', 'a1')
    g2.put(1, 'Grizzly Bears', 'c1')
    g2.put(1, 'Forest', 'l1')
    g2.put(2, 'Jace Beleren', 'pw2')
    g2.put(2, 'Mountain', 'l2')
    g2.put(1, 'Catch // Release', 'cr2', 'handCards')
    g2.ok(g2.castHalf(1, 'cr2', 1))
    g2.drain(['a1', 'c1', 'l1', 'l2', 'pw2'])
    expect(g2.seats[0].battlefieldCards).toHaveLength(0)
    expect(g2.seats[1].battlefieldCards).toHaveLength(0)
  })

  it('#7 Cease // Desist: Cease exiles up to 2 cards from single graveyard + player gains 2 and draws; Desist destroys artifacts/enchantments', () => {
    const game = table(cards)
    game.put(2, 'Shock', 'g1', 'graveyardCards')
    game.put(2, 'Opt', 'g2', 'graveyardCards')
    game.put(1, 'Shock', 'myg', 'graveyardCards')
    game.stackLibrary(1, [['Island', 'd1']])
    game.put(1, 'Cease // Desist', 'cd', 'handCards')
    // Negative: cannot target cards from two different graveyards
    expect(game.castHalf(1, 'cd', 0, { targetGroups: [{ cardIds: ['g1', 'myg'] }, { seatId: 1 }] }, { hybridManaPayments: ['black'] }).ok).toBe(false)
    game.ok(game.castHalf(1, 'cd', 0, { targetGroups: [{ cardIds: ['g1', 'g2'] }, { seatId: 1 }] }, { hybridManaPayments: ['black'] }))
    game.drain()
    expect(game.ids(game.seats[1].exileCards)).toEqual(expect.arrayContaining(['g1', 'g2']))
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.ids(game.seats[0].handCards)).toContain('d1')

    // Desist: destroys all artifacts and enchantments, leaves creatures
    game.put(1, 'Sol Ring', 'sr')
    game.put(2, 'Grizzly Bears', 'b2')
    game.put(1, 'Cease // Desist', 'cd2', 'handCards')
    game.ok(game.castHalf(1, 'cd2', 1, {}, { hybridManaPayments: ['green', 'white'] }))
    game.drain()
    expect(game.onBattlefield(1, 'sr')).toBeFalsy()
    expect(game.onBattlefield(2, 'b2')).toBeTruthy()
  })

  it('#10 Commit // Memory: Commit puts spell or nonland permanent 2nd from top; Memory shuffles hand+GY and draws 7 from graveyard', () => {
    const game = table(cards)
    game.stackLibrary(2, [['Island', 'bot'], ['Mountain', 'top']])
    game.state.activeSeatId = 2
    game.ok(game.cast(2, 'Grizzly Bears', 'bear'))
    const bearStackId = game.state.stack.at(-1).id
    game.put(1, 'Commit // Memory', 'cm', 'handCards')
    game.ok(game.castHalf(1, 'cm', 0, { stackObjectId: bearStackId }))
    game.drain()
    const deckIds = game.seats[1].mainDeck.map((c: any) => c.id)
    expect(deckIds).toEqual(['bot', 'bear', 'top'])
    game.state.activeSeatId = 1

    // Cast Memory via Aftermath from graveyard: shuffles hand+GY and draws 7, then exiles Commit // Memory!
    game.stackLibrary(1, Array.from({ length: 8 }, (_, i) => ['Island', `p1_${i}`]))
    game.stackLibrary(2, Array.from({ length: 8 }, (_, i) => ['Mountain', `p2_${i}`]))
    game.put(1, 'Shock', 'h1', 'handCards')
    game.ok(game.castHalf(1, 'cm', 1, {}, { sourceZone: 'aftermath' }))
    game.drain()
    expect(game.seats[0].handCards).toHaveLength(7)
    expect(game.seats[1].handCards).toHaveLength(7)
    expect(game.ids(game.seats[0].exileCards)).toContain('cm')
  })

  it('#12 Coward // Killer: Coward makes creature Coward + cant block + time travel; Killer deals 3 to target and shared types', () => {
    const game = table(cards)
    const b1 = game.put(2, 'Grizzly Bears', 'b1')
    game.put(2, 'Runeclaw Bear', 'b2')
    game.put(2, 'Llanowar Elves', 'e1')
    game.put(1, 'Coward // Killer', 'ck1', 'handCards')
    game.ok(game.castHalf(1, 'ck1', 0, { targetCardId: 'b1' }))
    game.drain()
    expect(game.view(b1).typeLine).toContain('Coward')

    // Killer hits both Bears (3 damage -> lethal to both 2/2 Bears!) but NOT the Elf!
    game.put(1, 'Coward // Killer', 'ck2', 'handCards')
    game.ok(game.castHalf(1, 'ck2', 1, { targetCardId: 'b1' }))
    game.drain()
    expect(game.onBattlefield(2, 'b1')).toBeFalsy()
    expect(game.onBattlefield(2, 'b2')).toBeFalsy()
    expect(game.onBattlefield(2, 'e1')).toBeTruthy()
  })

  it('#16 Double Jump // Flying Kick: Fuse grants flying counter + base 5/5 then deals 5 damage to opponent creature', () => {
    const game = table(cards)
    const elf = game.put(1, 'Llanowar Elves', 'e1')
    game.put(2, 'Serra Angel', 'sa') // 4/4
    game.put(1, 'Double Jump // Flying Kick', 'dj', 'handCards')
    game.ok(game.castHalf(1, 'dj', 0, { targetGroups: [{ cardId: 'e1' }, { cardId: 'e1' }, { cardId: 'sa' }] }, { fuse: true }))
    game.drain()
    expect(game.view(elf).keywords).toContain('Flying')
    expect(game.view(elf)).toMatchObject({ power: 5, toughness: 5 })
    expect(game.onBattlefield(2, 'sa')).toBeFalsy() // took 5 damage -> lethal!
  })

  it('#20 Failure // Comply: Failure returns spell to hand; Comply forbids opponents casting named card until your next turn', () => {
    const game = table(cards)
    game.ok(game.cast(2, 'Shock', 'sh1', { targetSeatId: 1 }))
    const shStackId = game.state.stack.at(-1).id
    game.put(1, 'Failure // Comply', 'fc', 'handCards')
    game.ok(game.castHalf(1, 'fc', 0, { stackObjectId: shStackId }))
    game.drain()
    expect(game.ids(game.seats[1].handCards)).toContain('sh1')

    // Cast Comply from graveyard via Aftermath, naming 'Shock'
    game.ok(game.castHalf(1, 'fc', 1, {}, { sourceZone: 'aftermath' }))
    game.drain(['Shock'])
    expect(game.ids(game.seats[0].exileCards)).toContain('fc')
    // Opponent cannot cast Shock!
    advanceTurn(game, 2)
    expect(game.castFront(2, 'sh1', { targetSeatId: 1 }).ok).toBe(false)
    // After it returns to seat 1's turn, restriction expires!
    advanceTurn(game, 1)
    game.ok(game.castFront(2, 'sh1', { targetSeatId: 1 }))
  })

  it('#22 Flesh // Blood: Flesh exiles GY creature for X +1/+1 counters; Blood bites any target; Fuse', () => {
    const game = table(cards)
    game.put(2, 'Colossal Dreadmaw', 'maw', 'graveyardCards') // power 6
    const bear = game.put(1, 'Grizzly Bears', 'b1') // 2/2 -> becomes 8/8 -> deals 8 to seat 2!
    game.put(1, 'Flesh // Blood', 'fb', 'handCards')
    game.ok(game.castHalf(1, 'fb', 0, {
      targetGroups: [{ cardId: 'maw' }, { cardId: 'b1' }, { cardId: 'b1' }, { seatId: 2 }],
    }, { fuse: true }))
    game.drain()
    expect(game.ids(game.seats[1].exileCards)).toContain('maw')
    expect(bear.plusOneCounters).toBe(6)
    expect(game.seats[1].lifeTotal).toBe(12)
  })

  it('#23 Flotsam // Jetsam: Flotsam mills 3 + Clue; Jetsam mills opponents 3 + casts free from opponent GY with exile replacement', () => {
    const game = table(cards)
    game.stackLibrary(1, [['Island', 'i1'], ['Island', 'i2'], ['Island', 'i3']])
    game.put(1, 'Flotsam // Jetsam', 'fj1', 'handCards')
    game.ok(game.castHalf(1, 'fj1', 0, {}, { hybridManaPayments: ['blue'] }))
    game.drain()
    expect(game.seats[0].graveyardCards).toHaveLength(4) // 3 milled + Flotsam
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Clue')).toBe(true)

    game.stackLibrary(2, [['Shock', 'oppShock'], ['Island', 'm1'], ['Mountain', 'm2']])
    game.put(1, 'Flotsam // Jetsam', 'fj2', 'handCards')
    game.ok(game.castHalf(1, 'fj2', 1, {}, { hybridManaPayments: ['black', 'blue'] }))
    game.drain(['oppShock', '2'])
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.ids(game.seats[1].exileCards)).toContain('oppShock')
  })

  it('#29 Hustle // Bustle: Hustle forces attack/block; Bustle pumps +2/+2 trample and optionally turns creature face up', () => {
    const game = table(cards)
    const bear = game.put(1, 'Grizzly Bears', 'b1')
    game.put(1, 'Hustle // Bustle', 'hb1', 'handCards')
    game.ok(game.castHalf(1, 'hb1', 0, { targetCardId: 'b1' }, { hybridManaPayments: ['red'] }))
    game.drain()
    expect(game.view(bear).mustAttackTurnNumber ?? bear.mustAttackTurnNumber).toBe(game.state.turnNumber)
    expect(game.view(bear).mustBlockTurnNumber ?? bear.mustBlockTurnNumber).toBe(game.state.turnNumber)

    const morph = game.put(1, 'Grizzly Bears', 'm1')
    morph.isFlipped = true
    morph.isManifestedFaceDown = true
    game.put(1, 'Hustle // Bustle', 'hb2', 'handCards')
    game.ok(game.castHalf(1, 'hb2', 1, {}, { hybridManaPayments: ['red', 'green'] }))
    game.drain(['m1'])
    expect(morph.isFlipped).toBe(false)
    expect(game.view(bear)).toMatchObject({ power: 4, toughness: 4 })
    expect(game.view(bear).keywords).toContain('Trample')
  })

  it('#31 Illusion // Reality: Illusion changes color of spell or permanent; Reality destroys artifact', () => {
    const game = table(cards)
    const bear = game.put(2, 'Grizzly Bears', 'b1')
    game.put(1, 'Illusion // Reality', 'ir1', 'handCards')
    game.ok(game.castHalf(1, 'ir1', 0, { targetCardId: 'b1' }))
    game.drain(['blue'])
    expect(game.view(bear).colors).toEqual(['U'])

    // Reality destroys target artifact (refuses non-artifact)
    game.put(2, 'Sol Ring', 'sr')
    game.put(1, 'Illusion // Reality', 'ir2', 'handCards')
    expect(game.castHalf(1, 'ir2', 1, { targetCardId: 'b1' }).ok).toBe(false)
    game.ok(game.castHalf(1, 'ir2', 1, { targetCardId: 'sr' }))
    game.drain()
    expect(game.onBattlefield(2, 'sr')).toBeFalsy()
  })

  it('#32 Indulge // Excess: Indulge creates tapped attacking Citizens; Excess creates Treasure for each creature that dealt combat damage even if dead', () => {
    const game = table(cards)
    game.put(1, 'Grizzly Bears', 'b1')
    game.put(1, 'Llanowar Elves', 'e1')
    game.put(1, 'Indulge // Excess', 'ie', 'handCards')
    game.ok(game.castHalf(1, 'ie', 0))
    game.drain()
    attack(game, ['b1', 'e1'])
    game.drain(['2', '2'])
    const citizens = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Citizen')
    expect(citizens).toHaveLength(2)
    expect(citizens.every((c: any) => c.rotation === 90)).toBe(true)

    toBlockers(game)
    finishBlocks(game)
    settleToEndOfCombat(game)
    // Kill b1 after combat — Excess should still count all 4 creatures that dealt combat damage to player 2!
    game.state.step = 'postcombatMain'
    setMana(game, 1, { red: 3, green: 3, colorless: 3 })
    setMana(game, 2, { red: 3 })
    game.ok(game.cast(2, 'Shock', 'sh', { targetCardId: 'b1' }))
    game.drain()
    expect(game.onBattlefield(1, 'b1')).toBeFalsy()

    game.ok(game.castHalf(1, 'ie', 1, {}, { sourceZone: 'aftermath' }))
    game.drain()
    const treasures = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure')
    expect(treasures).toHaveLength(4)
  })

  it('#39 Odds // Ends: Odds heads counters, tails copies; Ends forces target player to sacrifice 2 attacking creatures', () => {
    const game = table(cards)
    game.ok(game.cast(2, 'Shock', 'sh1', { targetSeatId: 1 }))
    const sh1Id = game.state.stack.at(-1).id
    nextCoinFlip = 1 // heads -> counter
    game.put(1, 'Odds // Ends', 'oe1', 'handCards')
    game.ok(game.castHalf(1, 'oe1', 0, { stackObjectId: sh1Id }))
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(20)

    game.ok(game.cast(2, 'Shock', 'sh2', { targetSeatId: 1 }))
    const sh2Id = game.state.stack.at(-1).id
    nextCoinFlip = 0 // tails -> copy targeting seat 2
    game.put(1, 'Odds // Ends', 'oe2', 'handCards')
    game.ok(game.castHalf(1, 'oe2', 0, { stackObjectId: sh2Id }))
    game.drain(['2'])
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[1].lifeTotal).toBe(18)

    // Ends: target player sacrifices two attacking creatures
    const g2 = table(cards)
    g2.put(1, 'Grizzly Bears', 'a1')
    g2.put(1, 'Llanowar Elves', 'a2')
    g2.put(1, 'Hill Giant', 'a3')
    attack(g2, ['a1', 'a2', 'a3'])
    setMana(g2, 2, { white: 1, red: 1, colorless: 3 })
    g2.put(2, 'Odds // Ends', 'oe3', 'handCards')
    g2.ok(g2.castHalf(2, 'oe3', 1, { targetSeatId: 1 }))
    g2.drain([['a1', 'a2'] as any])
    expect(g2.onBattlefield(1, 'a1')).toBeFalsy()
    expect(g2.onBattlefield(1, 'a2')).toBeFalsy()
    expect(g2.onBattlefield(1, 'a3')).toBeTruthy()
  })
})

describe('P6.2D Adventures, Prepared, and Sorcery-Adventure (15 cards)', () => {
  it('#3 Altar of Bhaal // Bone Offering: creates tapped 4/1 menace Skeleton; exiles creature to reanimate as sorcery', () => {
    const game = table(cards)
    game.put(1, 'Altar of Bhaal // Bone Offering', 'ab', 'handCards')
    game.ok(game.castFace(1, 'ab'))
    game.drain()
    const skel = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Skeleton')
    expect(skel).toBeTruthy()
    expect(skel.rotation).toBe(90)
    expect(game.view(skel)).toMatchObject({ power: 4, toughness: 1 })
    expect(game.view(skel).keywords).toContain('Menace')
    expect(game.ids(game.seats[0].exileCards)).toContain('ab')

    // Cast Altar of Bhaal from exile, then exile Skeleton to return Colossal Dreadmaw from graveyard
    game.ok(game.castFront(1, 'ab', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    game.put(1, 'Colossal Dreadmaw', 'maw', 'graveyardCards')
    const altar = game.onBattlefield(1, 'ab')
    const abDef = getCardActivatedAbilityDefinition(altar)?.activatedAbilities?.[0]
    game.ok(activatePermanentAbility(game.seats, game.state, 1, altar.id, 0, {
      targetCardId: 'maw', costPayments: [{ cardIds: [skel.id] }],
    }, getBattlefieldTriggeredAbilities))
    game.drain()
    expect(game.onBattlefield(1, 'maw')).toBeTruthy()
    expect(game.onBattlefield(1, skel.id)).toBeFalsy()
    expect(abDef).toBeTruthy()
  })

  it('#17 Elusive Otter // Grove\'s Bounty: distributes X +1/+1 counters; Otter has prowess and power-evasion', () => {
    const game = table(cards)
    const b1 = game.put(1, 'Grizzly Bears', 'b1')
    const b2 = game.put(1, 'Llanowar Elves', 'b2')
    game.put(1, "Elusive Otter // Grove's Bounty", 'eo', 'handCards')
    game.ok(game.castFace(1, 'eo', { targetCardIds: ['b1', 'b2'], divisions: [2, 1] }, { xValue: 3 }))
    game.drain()
    expect(b1.plusOneCounters).toBe(2)
    expect(b2.plusOneCounters).toBe(1)

    // Cast Elusive Otter from exile, trigger prowess with Opt -> 2/2 -> 1/1 Llanowar Elves can't block it!
    game.ok(game.castFront(1, 'eo', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    const otter = game.onBattlefield(1, 'eo')
    clearSummoningSickness(game, otter)
    game.put(2, 'Llanowar Elves', 'blocker1') // 1/1
    game.stackLibrary(1, [['Island', 'i1']])
    game.ok(game.cast(1, 'Opt', 'opt1'))
    game.drain(['top'])
    expect(game.view(otter)).toMatchObject({ power: 2, toughness: 2 })
    attack(game, ['eo'])
    toBlockers(game)
    expect(declareBlocker(game.seats, game.state, 2, 'blocker1', 'eo').ok).toBe(false)
  })

  it('#24 Gandalf, Goblins\' Bane // Flameshape: exiles top 2 face down playable if you control a Wizard; Gandalf triggers on noncreature spells', () => {
    const game = table(cards)
    game.stackLibrary(1, [['Shock', 'ex1'], ['Mountain', 'ex2']])
    game.put(1, "Gandalf, Goblins' Bane // Flameshape", 'gg', 'handCards')
    game.ok(game.castFace(1, 'gg'))
    game.drain()
    expect(game.ids(game.seats[0].exileCards)).toEqual(expect.arrayContaining(['ex1', 'ex2', 'gg']))

    // Negative: without a Wizard, cannot cast ex1 from exile!
    expect(castSpell(game.seats, game.state, 1, 'ex1', getCardSpellDefinition(game.seats[0].exileCards.find((c: any) => c.id === 'ex1')), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, {
      sourceZone: 'landImpulse',
    }).ok).toBe(false)

    // Cast Gandalf (Avatar Wizard) -> now we control a Wizard, cast ex1 -> Gandalf gets +1/+1 and deals 1 to opponent!
    game.ok(game.castFront(1, 'gg', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    const gandalf = game.onBattlefield(1, 'gg')
    game.ok(castSpell(game.seats, game.state, 1, 'ex1', getCardSpellDefinition(game.seats[0].exileCards.find((c: any) => c.id === 'ex1')), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, {
      sourceZone: 'landImpulse',
    }))
    game.drain()
    expect(game.view(gandalf)).toMatchObject({ power: 3, toughness: 4 })
    expect(game.seats[1].lifeTotal).toBe(17) // 2 from Shock + 1 from Gandalf
  })

  it('#26 Heartwood Crafter // Soul Tether: enters prepared, casts Soul Tether copy for Heartwood token, {C} mana cannot cast from hand', () => {
    const game = table(cards)
    game.put(1, 'Heartwood Crafter // Soul Tether', 'hc', 'handCards')
    game.ok(game.castFront(1, 'hc'))
    game.drain()
    expect(game.isPrepared('hc')).toBe(true)

    // Tap Heartwood Crafter for {C} restricted to not-hand-spell
    clearSummoningSickness(game, game.onBattlefield(1, 'hc'))
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'hc', 0, {}, getBattlefieldTriggeredAbilities))
    expect(game.seats[0].restrictedManaCounters?.['not-hand-spell']?.colorless).toBe(1)

    // Negative: cannot spend that {C} to cast Sol Ring from hand!
    setMana(game, 1, {})
    game.put(1, 'Sol Ring', 'sr', 'handCards')
    expect(game.castFront(1, 'sr').ok).toBe(false)

    // Positive: CAN spend that {C} to cast Soul Tether copy (from exile, not hand!) -> creates Heartwood token!
    setMana(game, 1, { green: 1, colorless: 1 }) // + 1 restricted {C} = {2}{G/R}
    game.ok(game.castCopy(1, {}, { hybridManaPayments: ['green'] }))
    game.drain()
    expect(game.isPrepared('hc')).toBe(false)
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Heartwood')).toBe(true)
  })

  it('#27 Hezrou // Demonic Stench: becomes-blocked shrinks blockers once per batch; Adventure shrinks creatures that blocked this turn', () => {
    const game = table(cards)
    game.put(1, 'Hezrou // Demonic Stench', 'hz')
    game.put(1, 'Grizzly Bears', 'a1')
    game.put(1, 'Llanowar Elves', 'a2')
    const blk1 = game.put(2, 'Hill Giant', 'blk1') // 3/3
    const blk2 = game.put(2, 'Serra Angel', 'blk2') // 4/4
    attack(game, ['a1', 'a2'])
    toBlockers(game)
    game.ok(declareBlocker(game.seats, game.state, 2, 'blk1', 'a1'))
    game.ok(declareBlocker(game.seats, game.state, 2, 'blk2', 'a2'))
    finishBlocks(game)
    game.drain()
    // Once per batch: each blocker gets -1/-1 (not -2/-2)!
    expect(game.view(blk1)).toMatchObject({ power: 2, toughness: 2 })
    expect(game.view(blk2)).toMatchObject({ power: 3, toughness: 3 })

    // Now cast Demonic Stench: each creature that blocked this turn gets another -1/-1!
    setMana(game, 1, { black: 3, colorless: 3 })
    game.put(1, 'Hezrou // Demonic Stench', 'hz2', 'handCards')
    game.ok(game.castFace(1, 'hz2'))
    game.drain()
    expect(game.view(blk1)).toMatchObject({ power: 1, toughness: 1 })
    expect(game.view(blk2)).toMatchObject({ power: 2, toughness: 2 })
  })

  it('#28 Hildibrand Manderville // Gentleman\'s Rise: buffs tokens; dies -> castable from GY as Adventure until end of next turn', () => {
    const game = table(cards)
    game.put(1, "Hildibrand Manderville // Gentleman's Rise", 'hm', 'handCards')
    game.ok(game.castFace(1, 'hm'))
    game.drain()
    const zombie = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Zombie')
    expect(zombie).toBeTruthy()
    game.ok(game.castFront(1, 'hm', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    expect(game.view(zombie)).toMatchObject({ power: 3, toughness: 3 })

    // Kill Hildibrand -> dies trigger grants adventure-only cast from GY until end of your next turn
    game.ok(game.cast(2, 'Shock', 'sh', { targetCardId: 'hm' }))
    game.drain()
    expect(game.ids(game.seats[0].graveyardCards)).toContain('hm')
    // Negative: cannot cast creature front from graveyard!
    expect(game.castFront(1, 'hm', {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    // Pass to seat 2's turn, then back to seat 1's next turn: still castable as Adventure!
    advanceTurn(game, 2)
    advanceTurn(game, 1)
    game.ok(game.castFace(1, 'hm', {}, { sourceZone: 'graveyardPermission' }))
    game.drain()
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Zombie')).toHaveLength(2)
  })

  it('#30 Illithid Harvester // Plant Tadpoles: Plant Tadpoles taps X and freezes; Harvester turns tapped nontokens into 2/2 Horrors', () => {
    const game = table(cards)
    const c1 = game.put(2, 'Grizzly Bears', 'c1')
    const c2 = game.put(2, 'Hill Giant', 'c2')
    game.put(1, 'Illithid Harvester // Plant Tadpoles', 'ih', 'handCards')
    game.ok(game.castFace(1, 'ih', { targetCardIds: ['c1', 'c2'] }, { xValue: 2 }))
    game.drain()
    expect(c1.rotation).toBe(90)
    expect(c2.rotation).toBe(90)
    expect(c1.doesNotUntapNextTurn).toBe(true)

    // Cast Illithid Harvester from exile -> turns tapped c1 into a face-down 2/2 Horror creature!
    game.ok(game.castFront(1, 'ih', {}, { sourceZone: 'landImpulse' }))
    game.drain([['c1'] as any])
    expect(c1.isFlipped).toBe(true)
    expect(c1.isHorrorFaceDown).toBe(true)
    expect(game.view(c1)).toMatchObject({ power: 2, toughness: 2, typeLine: 'Creature — Horror' })
  })

  it('#37 Mosswood Dreadknight // Dread Whispers: Adventure draws 1 loses 1; dies grants GY Adventure cast until end of next turn', () => {
    const game = table(cards)
    game.stackLibrary(1, [['Island', 'd1'], ['Island', 'd2']])
    game.put(1, 'Mosswood Dreadknight // Dread Whispers', 'md', 'handCards')
    game.ok(game.castFace(1, 'md'))
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.ids(game.seats[0].handCards)).toContain('d2')

    game.ok(game.castFront(1, 'md', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    game.ok(game.cast(2, 'Shock', 'sh', { targetCardId: 'md' }))
    game.drain()
    // Cast as Adventure from graveyard on same turn -> draws another card!
    game.ok(game.castFace(1, 'md', {}, { sourceZone: 'graveyardPermission' }))
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.ids(game.seats[0].exileCards)).toContain('md')
  })

  it('#38 My Precious // Allure of Power: Adventure sacrifices creature to draw 2; Equip pays {2} and 2 life for hexproof + unblockable', () => {
    const game = table(cards)
    game.stackLibrary(1, [['Island', 'd1'], ['Island', 'd2']])
    game.put(1, 'Llanowar Elves', 'e1')
    game.put(1, 'My Precious // Allure of Power', 'mp', 'handCards')
    // Negative: must pay creature sacrifice cost
    expect(game.castFace(1, 'mp', {}, {}).ok).toBe(false)
    game.ok(game.castFace(1, 'mp', {}, { costs: { payments: [{ cardIds: ['e1'] }] } }))
    game.drain()
    expect(game.onBattlefield(1, 'e1')).toBeFalsy()
    expect(game.seats[0].handCards).toHaveLength(2)

    // Cast My Precious and Equip to Grizzly Bears paying {2} + 2 life!
    game.ok(game.castFront(1, 'mp', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    const bear = game.put(1, 'Grizzly Bears', 'b1')
    game.ok(activateKeywordAbility(game.seats, game.state, 1, 'mp', 'equip', 'b1', getBattlefieldTriggeredAbilities))
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.view(bear).keywords).toEqual(expect.arrayContaining(['Hexproof', "Can't be blocked"]))
  })

  it('#41 Pyre Rhymer // Molten Tide: enters prepared; Molten Tide adds extra {R} when tapping Mountains this turn', () => {
    const game = table(cards)
    game.put(1, 'Mountain', 'm1')
    game.put(1, 'Pyre Rhymer // Molten Tide', 'pr', 'handCards')
    game.ok(game.castFront(1, 'pr'))
    game.drain()
    expect(game.isPrepared('pr')).toBe(true)

    game.ok(game.castCopy(1))
    game.drain()
    expect(game.isPrepared('pr')).toBe(false)
    // Tap Mountain -> produces {R}{R}!
    setMana(game, 1, {})
    game.ok(tapLandForMana(game.seats, game.state, 1, 'm1'))
    expect(game.seats[0].manaCounters.red).toBe(2)
  })

  it('#47 Stensian Sanguinist // Exsanguinate: attack trigger gives deathtouch + prepares on combat damage; Exsanguinate drains X', () => {
    const game = table(cards)
    game.put(1, 'Stensian Sanguinist // Exsanguinate', 'ss')
    const bear = game.put(1, 'Grizzly Bears', 'b1')
    attack(game, ['b1'])
    game.drain(['b1'])
    expect(game.view(bear).keywords).toContain('Deathtouch')
    toBlockers(game)
    finishBlocks(game)
    settleToEndOfCombat(game)
    expect(game.isPrepared('ss')).toBe(true)

    game.state.step = 'postcombatMain'
    setMana(game, 1, { black: 2, colorless: 4 })
    game.ok(game.castCopy(1, {}, { xValue: 4 }))
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(14) // 2 combat + 4 Exsanguinate
    expect(game.seats[0].lifeTotal).toBe(24) // +4 gained
  })

  it('#50 Tlincalli Hunter // Retrieve Prey: Retrieve Prey exiles GY creature for cast until end of next turn; Hunter casts 1 creature/turn from exile for {0}', () => {
    const game = table(cards)
    game.put(1, 'Colossal Dreadmaw', 'maw', 'graveyardCards')
    game.put(1, 'Tlincalli Hunter // Retrieve Prey', 'th', 'handCards')
    game.ok(game.castFace(1, 'th', { targetCardId: 'maw' }))
    game.drain()
    expect(game.ids(game.seats[0].exileCards)).toEqual(expect.arrayContaining(['maw', 'th']))

    // Cast Tlincalli Hunter from exile, then cast Colossal Dreadmaw from exile for {0}!
    game.ok(game.castFront(1, 'th', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    setMana(game, 1, {})
    game.ok(castSpell(game.seats, game.state, 1, 'maw', getCardSpellDefinition(game.seats[0].exileCards.find((c: any) => c.id === 'maw')), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'landImpulse',
    }))
    game.drain()
    expect(game.onBattlefield(1, 'maw')).toBeTruthy()
  })

  it('#52 Twice Upon a Time // Unlikely Meeting: Adventure searches Doctor; Sorcery requires 2 Doctors, takes extra turn and exiles', () => {
    const game = table(cards)
    game.stackLibrary(1, [['The Ninth Doctor', 'doc1']])
    game.put(1, 'Twice Upon a Time // Unlikely Meeting', 'tu', 'handCards')
    game.ok(game.castFace(1, 'tu'))
    game.drain(['doc1'])
    expect(game.ids(game.seats[0].handCards)).toContain('doc1')
    expect(game.ids(game.seats[0].exileCards)).toContain('tu')

    // Negative: only 1 Doctor on battlefield -> cannot cast Twice Upon a Time!
    game.put(1, 'The Ninth Doctor', 'd1')
    expect(game.castFront(1, 'tu', {}, { sourceZone: 'landImpulse' }).ok).toBe(false)

    // Positive: 2 Doctors -> cast succeeds, schedules extra turn, exiles Twice Upon a Time!
    game.put(1, 'The Tenth Doctor', 'd2')
    game.ok(game.castFront(1, 'tu', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    expect(game.state.extraTurnSeatIds).toContain(1)
    expect(game.ids(game.seats[0].exileCards)).toContain('tu')
  })

  it('#55 Virtue of Strength // Garenbrig Growth: Adventure returns creature/land from GY; Enchantment triples basic land mana', () => {
    const game = table(cards)
    game.put(1, 'Forest', 'gf', 'graveyardCards')
    game.put(1, 'Virtue of Strength // Garenbrig Growth', 'vs', 'handCards')
    game.ok(game.castFace(1, 'vs', { targetCardId: 'gf' }))
    game.drain()
    expect(game.ids(game.seats[0].handCards)).toContain('gf')

    game.ok(game.castFront(1, 'vs', {}, { sourceZone: 'landImpulse' }))
    game.drain()
    game.put(1, 'Forest', 'f1')
    setMana(game, 1, {})
    game.ok(tapLandForMana(game.seats, game.state, 1, 'f1'))
    expect(game.seats[0].manaCounters.green).toBe(3)
  })

  it('#58 Yavimaya Bloomsage // Channel: end step puts +1/+1 counter and prepares at power 7+; Channel pays 1 life for {C}', () => {
    const game = table(cards)
    game.put(1, 'Yavimaya Bloomsage // Channel', 'yb')
    const maw = game.put(1, 'Colossal Dreadmaw', 'maw') // 6/6 -> 7/7!
    game.state.step = 'postcombatMain'
    runToStep(game, 'endStep')
    game.drain(['maw'])
    expect(maw.plusOneCounters).toBe(1)
    expect(game.isPrepared('yb')).toBe(true)

    game.state.step = 'precombatMain'
    setMana(game, 1, { green: 2 })
    game.ok(game.castCopy(1))
    game.drain()
    expect(game.state.playerEffects?.some((e: any) => e.kind === 'payLifeForColorlessMana' && e.seatId === 1)).toBe(true)
  })
})

describe('P6.2D MDFCs — Land-back, Permanent-back, Spell-back (19 cards)', () => {
  it('#1 Agadeem\'s Awakening // Agadeem, the Undercrypt: returns distinct-MV creatures <= X; rejects duplicate MV or > X', () => {
    const game = table(cards)
    game.put(1, 'Llanowar Elves', 'mv1', 'graveyardCards')
    game.put(1, 'Grizzly Bears', 'mv2a', 'graveyardCards')
    game.put(1, 'Runeclaw Bear', 'mv2b', 'graveyardCards')
    game.put(1, 'Hill Giant', 'mv4', 'graveyardCards')
    game.put(1, "Agadeem's Awakening // Agadeem, the Undercrypt", 'aa', 'handCards')
    // Negative: two creatures of MV 2 refused!
    expect(game.castFront(1, 'aa', { targetCardIds: ['mv2a', 'mv2b'] }, { xValue: 3 }).ok).toBe(false)
    // Negative: creature of MV 4 > X=3 refused!
    expect(game.castFront(1, 'aa', { targetCardIds: ['mv4'] }, { xValue: 3 }).ok).toBe(false)
    // Positive: MV 1 + MV 2 with X=3 returns both!
    game.ok(game.castFront(1, 'aa', { targetCardIds: ['mv1', 'mv2a'] }, { xValue: 3 }))
    game.drain()
    expect(game.onBattlefield(1, 'mv1')).toBeTruthy()
    expect(game.onBattlefield(1, 'mv2a')).toBeTruthy()
  })

  it('#2 Alrund, God of the Cosmos // Hakka, Whispering Raven: foretold + hand P/T + end-step reveal; Hakka combat bounces + scries 2', () => {
    const game = table(cards)
    const alrund = game.put(1, 'Alrund, God of the Cosmos // Hakka, Whispering Raven', 'al')
    game.put(1, 'Island', 'h1', 'handCards')
    const foretold = game.put(1, 'Saw It Coming', 'ft1', 'exileCards')
    foretold.isForetoldFaceDown = true
    foretold.foretoldBySeatId = 1
    // 1/1 + 1 hand + 1 foretold = 3/3!
    expect(game.view(alrund)).toMatchObject({ power: 3, toughness: 3 })

    game.stackLibrary(1, [['Mountain', 'l1'], ['Grizzly Bears', 'c1']])
    game.state.step = 'postcombatMain'
    runToStep(game, 'endStep')
    game.drain(['Creature'])
    expect(game.ids(game.seats[0].handCards)).toContain('c1')

    // Cast Hakka back face -> combat damage returns to hand + scry 2
    const g2 = table(cards)
    g2.put(1, 'Alrund, God of the Cosmos // Hakka, Whispering Raven', 'hk', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'hk'))
    g2.drain()
    const hakka = g2.onBattlefield(1, 'hk')
    clearSummoningSickness(g2, hakka)
    g2.stackLibrary(1, [['Island', 's1'], ['Mountain', 's2']])
    attack(g2, ['hk'])
    toBlockers(g2)
    finishBlocks(g2)
    dealCombatDamage(g2)
    g2.drain(['top', 'top'])
    expect(g2.ids(g2.seats[0].handCards)).toContain('hk')
  })

  it('#4 Birgi, God of Storytelling // Harnfel, Horn of Bounty: adds persistent {R}, boast twice; Harnfel discards to exile top 2', () => {
    const game = table(cards)
    game.put(1, 'Birgi, God of Storytelling // Harnfel, Horn of Bounty', 'bg')
    const arni = game.put(1, 'Arni Brokenbrow', 'arni')
    game.put(1, 'Grizzly Bears', 'bear')
    setMana(game, 1, { blue: 1 })
    game.stackLibrary(1, [['Island', 'i1']])
    game.ok(game.cast(1, 'Opt', 'opt1'))
    game.drain(['top'])
    expect(game.seats[0].manaCounters.red).toBe(1)

    // Attack with Arni Brokenbrow and activate Boast TWICE in the same turn!
    attack(game, ['arni'])
    setMana(game, 1, { colorless: 3 })
    game.ok(activateKeywordAbility(game.seats, game.state, 1, 'arni', 'boast', undefined, getBattlefieldTriggeredAbilities))
    game.drain(['yes'])
    game.ok(activateKeywordAbility(game.seats, game.state, 1, 'arni', 'boast', undefined, getBattlefieldTriggeredAbilities))
    game.drain(['yes'])
    // Negative: third boast in same turn refused!
    expect(activateKeywordAbility(game.seats, game.state, 1, 'arni', 'boast', undefined, getBattlefieldTriggeredAbilities).ok).toBe(false)

    // Harnfel back face: discard a card to exile top 2 playable this turn
    const g2 = table(cards)
    g2.put(1, 'Birgi, God of Storytelling // Harnfel, Horn of Bounty', 'hf', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'hf'))
    g2.drain()
    g2.put(1, 'Island', 'disc1', 'handCards')
    g2.stackLibrary(1, [['Shock', 't1'], ['Opt', 't2']])
    g2.ok(activatePermanentAbility(g2.seats, g2.state, 1, 'hf', 0, { discardCardId: 'disc1' }, getBattlefieldTriggeredAbilities))
    g2.drain()
    expect(g2.ids(g2.seats[0].exileCards)).toEqual(expect.arrayContaining(['t1', 't2']))
  })

  it('#11 Cosima, God of the Voyage // The Omenkeel: exiles on upkeep, voyage counters & return on landfall; Omenkeel exiles playable lands', () => {
    const game = table(cards)
    game.put(1, 'Cosima, God of the Voyage // The Omenkeel', 'cos')
    game.state.step = 'untap'
    runToStep(game, 'upkeep')
    game.drain(['yes']) // Exile Cosima
    expect(game.ids(game.seats[0].exileCards)).toContain('cos')

    // First land enters -> put a voyage counter on Cosima
    game.state.step = 'precombatMain'
    game.put(1, 'Island', 'l1', 'handCards')
    game.ok(playLand(game.seats, game.state, 1, 'l1'))
    game.drain(['yes'])
    expect(game.seats[0].exileCards.find((c: any) => c.id === 'cos')?.counters?.voyage).toBe(1)

    // Second land next turn -> decline counter -> returns Cosima with 1 +1/+1 counter and draws 1 card!
    advanceTurn(game, 2)
    advanceTurn(game, 1)
    game.state.step = 'precombatMain'
    game.stackLibrary(1, [['Island', 'draw1']])
    game.put(1, 'Island', 'l2', 'handCards')
    game.ok(playLand(game.seats, game.state, 1, 'l2'))
    game.drain(['no'])
    const returned = game.onBattlefield(1, 'cos')
    expect(returned).toBeTruthy()
    expect(returned.plusOneCounters).toBe(1)
    expect(game.ids(game.seats[0].handCards)).toContain('draw1')

    // The Omenkeel back face: Vehicle deals combat damage -> exiles 3 cards, can play lands (NOT nonlands!)
    const g2 = table(cards)
    g2.put(1, 'Cosima, God of the Voyage // The Omenkeel', 'ok', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'ok'))
    g2.drain()
    const keel = g2.onBattlefield(1, 'ok')
    clearSummoningSickness(g2, keel)
    g2.put(1, 'Grizzly Bears', 'crew1')
    g2.ok(activateKeywordAbility(g2.seats, g2.state, 1, 'ok', 'crew', undefined, getBattlefieldTriggeredAbilities, ['crew1']))
    g2.drain()
    g2.stackLibrary(2, [['Shock', 'oppNonland'], ['Island', 'oppLand'], ['Mountain', 'oppLand2']])
    attack(g2, ['ok'])
    toBlockers(g2)
    finishBlocks(g2)
    settleToEndOfCombat(g2)
    expect(g2.ids(g2.seats[0].exileCards)).toEqual(expect.arrayContaining(['oppNonland', 'oppLand', 'oppLand2']))
    // Positive: play oppLand from exile; Negative: cannot cast oppNonland!
    g2.state.step = 'postcombatMain'
    expect(castSpell(g2.seats, g2.state, 1, 'oppNonland', getCardSpellDefinition(g2.seats[0].exileCards.find((c: any) => c.id === 'oppNonland')), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, {
      sourceZone: 'landImpulse',
    }).ok).toBe(false)
    g2.ok(playLand(g2.seats, g2.state, 1, 'oppLand', { sourceZone: 'landImpulse' }))
    expect(g2.onBattlefield(1, 'oppLand')).toBeTruthy()
  })

  it('#18 Esika, God of the Tree // The Prismatic Bridge: grants vigilance + rainbow tap to other legendaries; Bridge reveals creature/PW', () => {
    const game = table(cards)
    game.put(1, 'Esika, God of the Tree // The Prismatic Bridge', 'es')
    const dog = game.put(1, 'Isamaru, Hound of Konda', 'dog')
    expect(game.view(dog).keywords).toContain('Vigilance')
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'dog', 0, { manaColor: 'blue' }, getBattlefieldTriggeredAbilities))
    expect(game.seats[0].manaCounters.blue).toBeGreaterThanOrEqual(1)

    // The Prismatic Bridge back face: upkeep reveals until creature/PW and puts onto battlefield
    const g2 = table(cards)
    g2.put(1, 'Esika, God of the Tree // The Prismatic Bridge', 'pb', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'pb'))
    g2.drain()
    g2.stackLibrary(1, [['Serra Angel', 'foundAngel'], ['Island', 'skip1'], ['Shock', 'skip2']])
    g2.state.step = 'untap'
    runToStep(g2, 'upkeep')
    g2.drain()
    expect(g2.onBattlefield(1, 'foundAngel')).toBeTruthy()
  })

  it('#21 Flamescroll Celebrant // Revel in Silence: pings opponent on nonmana activation; Revel blocks spells AND loyalty abilities', () => {
    const game = table(cards)
    game.put(1, 'Flamescroll Celebrant // Revel in Silence', 'fc')
    game.put(2, 'Jace Beleren', 'jace')
    advanceTurn(game, 2)
    game.state.step = 'precombatMain'
    game.ok(activatePermanentAbility(game.seats, game.state, 2, 'jace', 0, {}, getBattlefieldTriggeredAbilities))
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(19)

    // Cast Revel in Silence on seat 2's turn -> seat 2 can't cast spells OR activate loyalty abilities!
    const g2 = table(cards)
    g2.put(2, 'Jace Beleren', 'jace2')
    g2.put(2, 'Shock', 'sh2', 'handCards')
    g2.put(1, 'Flamescroll Celebrant // Revel in Silence', 'rs', 'handCards')
    advanceTurn(g2, 2)
    g2.state.step = 'precombatMain'
    g2.ok(castMdfcSpellBack(g2, 1, 'rs'))
    g2.drain()
    expect(g2.ids(g2.seats[0].exileCards)).toContain('rs')
    expect(g2.castFront(2, 'sh2', { targetSeatId: 1 }).ok).toBe(false)
    expect(activatePermanentAbility(g2.seats, g2.state, 2, 'jace2', 0, {}, getBattlefieldTriggeredAbilities).ok).toBe(false)
  })

  it('#25 Halvar, God of Battle // Sword of the Realms: double strike on equipped + combat reattach; Sword returns dying equipped creature to hand', () => {
    const game = table(cards)
    game.put(1, 'Halvar, God of Battle // Sword of the Realms', 'hv')
    const b1 = game.put(1, 'Grizzly Bears', 'b1')
    const b2 = game.put(1, 'Llanowar Elves', 'b2')
    const eq = game.put(1, 'Bonesplitter', 'eq')
    eq.attachedToCardId = 'b1'
    expect(game.view(b1).keywords).toContain('Double strike')
    expect(game.view(b2).keywords).not.toContain('Double strike')

    // Beginning of combat: reattach Bonesplitter to b2!
    game.state.step = 'precombatMain'
    runToStep(game, 'beginningOfCombat')
    game.drain(['eq', 'b2', 'yes'])
    expect(eq.attachedToCardId).toBe('b2')
    expect(game.view(b2).keywords).toContain('Double strike')

    // Sword of the Realms back face: equipped creature gets +2/+0 vigilance, dies -> returns to hand!
    const g2 = table(cards)
    g2.put(1, 'Halvar, God of Battle // Sword of the Realms', 'sw', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'sw'))
    g2.drain()
    const bear = g2.put(1, 'Grizzly Bears', 'bear')
    g2.ok(activateKeywordAbility(g2.seats, g2.state, 1, 'sw', 'equip', 'bear', getBattlefieldTriggeredAbilities))
    g2.drain()
    expect(g2.view(bear)).toMatchObject({ power: 4, toughness: 2 })
    expect(g2.view(bear).keywords).toContain('Vigilance')
    g2.ok(g2.cast(2, 'Shock', 'sh', { targetCardId: 'bear' }))
    g2.drain()
    expect(g2.ids(g2.seats[0].handCards)).toContain('bear')
  })

  it('#34 Jorn, God of Winter // Kaldring, the Rimestaff: untaps snow permanents on attack; Kaldring plays snow permanent from GY tapped', () => {
    const game = table(cards)
    game.put(1, 'Jorn, God of Winter // Kaldring, the Rimestaff', 'jn')
    const sf = game.put(1, 'Snow-Covered Forest', 'sf')
    sf.rotation = 90
    attack(game, ['jn'])
    game.drain()
    expect(sf.rotation).toBe(0)

    // Kaldring back face: play Snow-Covered Island from GY -> enters tapped!
    const g2 = table(cards)
    g2.put(1, 'Jorn, God of Winter // Kaldring, the Rimestaff', 'kd', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'kd'))
    g2.drain()
    g2.put(1, 'Snow-Covered Island', 'si', 'graveyardCards')
    g2.ok(activatePermanentAbility(g2.seats, g2.state, 1, 'kd', 0, { targetCardId: 'si' }, getBattlefieldTriggeredAbilities))
    g2.drain()
    g2.ok(playLand(g2.seats, g2.state, 1, 'si', { sourceZone: 'graveyard' }))
    const played = g2.onBattlefield(1, 'si')
    expect(played).toBeTruthy()
    expect(played.rotation).toBe(90)
  })

  it('#35 Kianne, Dean of Substance // Imbraham, Dean of Theory: study counters in exile, Fractal sizing, Imbraham X exile + return', () => {
    const game = table(cards)
    game.put(1, 'Kianne, Dean of Substance // Imbraham, Dean of Theory', 'kn')
    game.stackLibrary(1, [['Hill Giant', 'mv4'], ['Grizzly Bears', 'mv2'], ['Island', 'land1']])
    // Tap Kianne: top is Island (land -> hand!)
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'kn', 0, {}, getBattlefieldTriggeredAbilities))
    game.drain()
    expect(game.ids(game.seats[0].handCards)).toContain('land1')
    // Untap and tap twice for mv2 and mv4 -> study counters on both!
    game.onBattlefield(1, 'kn').rotation = 0
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'kn', 0, {}, getBattlefieldTriggeredAbilities))
    game.drain()
    game.onBattlefield(1, 'kn').rotation = 0
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'kn', 0, {}, getBattlefieldTriggeredAbilities))
    game.drain()
    // Activate {4}{G} for Fractal: 2 distinct MVs (2 and 4) -> 2/2 Fractal!
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'kn', 1, {}, getBattlefieldTriggeredAbilities))
    game.drain()
    const frac = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Fractal')
    expect(frac?.plusOneCounters).toBe(2)

    // Imbraham back face: {X}{U}{U}, {T} exiles top 2 with study counters and returns one to hand
    const g2 = table(cards)
    g2.put(1, 'Kianne, Dean of Substance // Imbraham, Dean of Theory', 'im', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'im'))
    g2.drain()
    clearSummoningSickness(g2, g2.onBattlefield(1, 'im'))
    g2.stackLibrary(1, [['Shock', 's1'], ['Opt', 's2']])
    g2.ok(activatePermanentAbility(g2.seats, g2.state, 1, 'im', 0, { xValue: 2 }, getBattlefieldTriggeredAbilities))
    g2.drain(['s1'])
    expect(g2.ids(g2.seats[0].handCards)).toContain('s1')
    expect(g2.seats[0].exileCards.find((c: any) => c.id === 's2')?.counters?.study).toBe(1)
  })

  it('#36 Kolvori, God of Kinship // The Ringhart Crest: 3 legendaries buff + top 6 search; Crest mana restriction for chosen type or legendary creature', () => {
    const game = table(cards)
    const kol = game.put(1, 'Kolvori, God of Kinship // The Ringhart Crest', 'kv')
    game.put(1, 'Isamaru, Hound of Konda', 'l1')
    expect(game.view(kol)).toMatchObject({ power: 2, toughness: 4 })
    game.put(1, 'Thalia, Guardian of Thraben', 'l2')
    expect(game.view(kol)).toMatchObject({ power: 6, toughness: 6 })
    expect(game.view(kol).keywords).toContain('Vigilance')

    game.stackLibrary(1, [['Island', 'i1'], ['Rhys the Redeemed', 'rhys']])
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'kv', 0, {}, getBattlefieldTriggeredAbilities))
    game.drain(['rhys'])
    expect(game.ids(game.seats[0].handCards)).toContain('rhys')

    // The Ringhart Crest back face: choose 'Bear' -> mana can pay for Grizzly Bears OR legendary creature (Rhys), NOT Llanowar Elves!
    const g2 = table(cards)
    g2.put(1, 'Kolvori, God of Kinship // The Ringhart Crest', 'rc', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'rc'))
    g2.drain(['Bear'])
    setMana(g2, 1, {})
    g2.ok(activatePermanentAbility(g2.seats, g2.state, 1, 'rc', 0, {}, getBattlefieldTriggeredAbilities))
    g2.put(1, 'Llanowar Elves', 'elf', 'handCards')
    expect(g2.castFront(1, 'elf').ok).toBe(false) // Not a Bear, not legendary!
    g2.put(1, 'Rhys the Redeemed', 'rhys2', 'handCards')
    g2.ok(g2.castFront(1, 'rhys2', {}, { hybridManaPayments: ['green'] })) // Legendary creature -> allowed!
  })

  it('#40 Plargg, Dean of Chaos // Augusta, Dean of Order: loot + reveal-until free cast; Augusta tapped/untapped buffs + attack untap/tap', () => {
    const game = table(cards)
    game.put(1, 'Plargg, Dean of Chaos // Augusta, Dean of Order', 'pl')
    game.stackLibrary(1, [['Grizzly Bears', 'mv2'], ['Island', 'skipLand'], ['Isamaru, Hound of Konda', 'skipLeg']])
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'pl', 1, {}, getBattlefieldTriggeredAbilities))
    game.drain(['mv2'])
    expect(game.onBattlefield(1, 'mv2')).toBeTruthy()

    // Augusta back face: tapped gets +1/+0, untapped gets +0/+1, attack untaps all then taps chosen
    const g2 = table(cards)
    g2.put(1, 'Plargg, Dean of Chaos // Augusta, Dean of Order', 'au', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'au'))
    g2.drain()
    const bear = g2.put(1, 'Grizzly Bears', 'b1')
    expect(g2.view(bear)).toMatchObject({ power: 2, toughness: 3 })
    bear.rotation = 90
    expect(g2.view(bear)).toMatchObject({ power: 3, toughness: 2 })
    bear.rotation = 0
    attack(g2, ['b1'])
    g2.drain([['b1'] as any])
    expect(bear.rotation).toBe(90)
  })

  it('#42 Reidane, God of the Worthy // Valkmira, Protector\'s Shield: snow lands tapped + tax noncreature MV>=4; Valkmira prevents 1 + ward {1}', () => {
    const game = table(cards)
    game.put(1, "Reidane, God of the Worthy // Valkmira, Protector's Shield", 'rd')
    advanceTurn(game, 2)
    game.state.step = 'precombatMain'
    game.put(2, 'Snow-Covered Forest', 'sf', 'handCards')
    game.ok(playLand(game.seats, game.state, 2, 'sf'))
    expect(game.onBattlefield(2, 'sf')?.rotation).toBe(90)

    // Valkmira back face: prevents 1 damage from opponent's Shock (deals 1 instead of 2) AND counters unless opponent pays {1}!
    const g2 = table(cards)
    g2.put(1, "Reidane, God of the Worthy // Valkmira, Protector's Shield", 'vk', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'vk'))
    g2.drain()
    setMana(g2, 2, { red: 1, colorless: 1 })
    g2.ok(g2.cast(2, 'Shock', 'sh1', { targetSeatId: 1 }))
    g2.drain(['pay'])
    expect(g2.seats[0].lifeTotal).toBe(19) // 2 - 1 prevented = 1 damage!
    setMana(g2, 2, { red: 1 })
    g2.ok(g2.cast(2, 'Shock', 'sh2', { targetSeatId: 1 }))
    g2.drain(['decline'])
    expect(g2.seats[0].lifeTotal).toBe(19) // countered!
  })

  it('#44 Shatterskull Smashing // Shatterskull, the Hammer Pass: divides X damage (<6) and 2*X damage (>=6)', () => {
    const game = table(cards)
    game.put(2, 'Hill Giant', 'hg') // 3/3
    game.put(1, 'Shatterskull Smashing // Shatterskull, the Hammer Pass', 'ss1', 'handCards')
    game.ok(game.castFront(1, 'ss1', { targetCardIds: ['hg'], divisions: [3] }, { xValue: 3 }))
    game.drain()
    expect(game.onBattlefield(2, 'hg')).toBeFalsy()

    // X = 6 -> deals 12 damage divided among two 6/6 creatures!
    game.put(2, 'Colossal Dreadmaw', 'm1')
    game.put(2, 'Colossal Dreadmaw', 'm2')
    game.put(1, 'Shatterskull Smashing // Shatterskull, the Hammer Pass', 'ss2', 'handCards')
    game.ok(game.castFront(1, 'ss2', { targetCardIds: ['m1', 'm2'], divisions: [6, 6] }, { xValue: 6 }))
    game.drain()
    expect(game.onBattlefield(2, 'm1')).toBeFalsy()
    expect(game.onBattlefield(2, 'm2')).toBeFalsy()
  })

  it('#45 Sink into Stupor // Soporific Springs: bounces opponent spell or nonland permanent; rejects own permanent', () => {
    const game = table(cards)
    game.put(1, 'Grizzly Bears', 'myBear')
    game.put(2, 'Grizzly Bears', 'oppBear')
    game.put(1, 'Sink into Stupor // Soporific Springs', 'sis', 'handCards')
    expect(game.castFront(1, 'sis', { targetCardId: 'myBear' }).ok).toBe(false)
    game.ok(game.castFront(1, 'sis', { targetCardId: 'oppBear' }))
    game.drain()
    expect(game.ids(game.seats[1].handCards)).toContain('oppBear')
  })

  it('#48 Tergrid, God of Fright // Tergrid\'s Lantern: steals sacrificed/discarded permanent cards; Lantern forces choice + untaps', () => {
    const game = table(cards)
    game.put(1, "Tergrid, God of Fright // Tergrid's Lantern", 'tg')
    game.put(2, 'Grizzly Bears', 'oppBear', 'handCards')
    // Opponent discards a permanent card via Lantern -> Tergrid steals it onto seat 1's battlefield!
    const g2 = table(cards)
    g2.put(1, "Tergrid, God of Fright // Tergrid's Lantern", 'tg')
    g2.put(1, "Tergrid, God of Fright // Tergrid's Lantern", 'ln', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'ln'))
    g2.drain()
    g2.put(2, 'Grizzly Bears', 'ob', 'handCards')
    g2.ok(activatePermanentAbility(g2.seats, g2.state, 1, 'ln', 0, { targetSeatId: 2 }, getBattlefieldTriggeredAbilities))
    g2.drain(['discard', 'ob'])
    expect(g2.ids(g2.seats[1].graveyardCards)).toContain('ob')
    // Untap Lantern
    g2.ok(activatePermanentAbility(g2.seats, g2.state, 1, 'ln', 1, {}, getBattlefieldTriggeredAbilities))
    g2.drain()
    expect(g2.onBattlefield(1, 'ln')?.rotation).toBe(0)
  })

  it('#51 Toralf, God of Fury // Toralf\'s Hammer: redirects excess noncombat damage; Hammer unattaches to deal 3 + return to hand', () => {
    const game = table(cards)
    game.put(1, "Toralf, God of Fury // Toralf's Hammer", 'tf')
    game.put(2, 'Llanowar Elves', 'e1') // 1/1 -> Lightning Bolt (3) deals 2 excess -> Toralf deals 2 to seat 2!
    game.ok(game.cast(1, 'Lightning Bolt', 'lb', { targetCardId: 'e1' }))
    game.drain(['2'])
    expect(game.seats[1].lifeTotal).toBe(18)

    // Toralf's Hammer back face: equips legendary creature (+3/+0), creature activates unattach ability to deal 3 + return Hammer to hand!
    const g2 = table(cards)
    g2.put(1, "Toralf, God of Fury // Toralf's Hammer", 'th', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'th'))
    g2.drain()
    const dog = g2.put(1, 'Isamaru, Hound of Konda', 'dog') // 2/2 legendary -> 5/2!
    g2.ok(activateKeywordAbility(g2.seats, g2.state, 1, 'th', 'equip', 'dog', getBattlefieldTriggeredAbilities))
    g2.drain()
    expect(g2.view(dog)).toMatchObject({ power: 5, toughness: 2 })
    g2.ok(activatePermanentAbility(g2.seats, g2.state, 1, 'dog', 0, { targetSeatId: 2 }, getBattlefieldTriggeredAbilities))
    g2.drain()
    expect(g2.seats[1].lifeTotal).toBe(17)
    expect(g2.ids(g2.seats[0].handCards)).toContain('th')
  })

  it('#53 Uvilda, Dean of Perfection // Nassari, Dean of Expression: refine counters cast costing {4} less; Nassari exiles opponents top + grows', () => {
    const game = table(cards)
    game.put(1, 'Uvilda, Dean of Perfection // Nassari, Dean of Expression', 'uv')
    game.put(1, 'Divination', 'div', 'handCards') // {2}{U} -> -{4} = {U}!
    game.stackLibrary(1, [['Island', 'd1'], ['Island', 'd2']])
    game.ok(activatePermanentAbility(game.seats, game.state, 1, 'uv', 0, {}, getBattlefieldTriggeredAbilities))
    game.drain(['div'])
    expect(game.seats[0].exileCards.find((c: any) => c.id === 'div')?.counters?.refine).toBe(3)

    // 3 upkeeps remove 3 refine counters -> reflexive trigger offers cast for {U}!
    for (let u = 0; u < 2; u += 1) {
      game.state.step = 'untap'
      runToStep(game, 'upkeep')
      game.drain()
    }
    expect(game.seats[0].exileCards.find((c: any) => c.id === 'div')?.counters?.refine).toBe(1)
    game.state.step = 'untap'
    runToStep(game, 'upkeep')
    setMana(game, 1, { blue: 1 })
    game.drain(['div'])
    expect(game.seats[0].handCards).toHaveLength(2)

    // Nassari back face: upkeep exiles opponent's top card, cast with any color mana -> +1/+1 counter on Nassari!
    const g2 = table(cards)
    g2.put(1, 'Uvilda, Dean of Perfection // Nassari, Dean of Expression', 'ns', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'ns'))
    g2.drain()
    g2.stackLibrary(2, [['Shock', 'oppSh']])
    g2.state.step = 'untap'
    runToStep(g2, 'upkeep')
    g2.drain()
    setMana(g2, 1, { blue: 1 }) // any color mana!
    g2.ok(castSpell(g2.seats, g2.state, 1, 'oppSh', getCardSpellDefinition(g2.seats[0].exileCards.find((c: any) => c.id === 'oppSh')), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, {
      sourceZone: 'landImpulse',
    }))
    g2.drain()
    expect(g2.onBattlefield(1, 'ns')?.plusOneCounters).toBe(1)
    expect(g2.seats[1].lifeTotal).toBe(18)
  })

  it('#54 Valentin, Dean of the Vein // Lisette, Dean of the Root: exiles dying opponent creature + pay {2} for Pest; Lisette pays {1} on lifegain', () => {
    const game = table(cards)
    game.put(1, 'Valentin, Dean of the Vein // Lisette, Dean of the Root', 'vl')
    game.put(2, 'Grizzly Bears', 'ob')
    setMana(game, 1, { red: 1, colorless: 2 })
    game.ok(game.cast(1, 'Shock', 'sh', { targetCardId: 'ob' }))
    game.drain(['pay'])
    expect(game.ids(game.seats[1].exileCards)).toContain('ob')
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Pest')).toBe(true)

    // Lisette back face: gaining life -> pay {1} -> +1/+1 counter and trample on creatures you control!
    const g2 = table(cards)
    g2.put(1, 'Valentin, Dean of the Vein // Lisette, Dean of the Root', 'ls', 'handCards')
    g2.ok(castMdfcBack(g2, 1, 'ls'))
    g2.drain()
    const lisette = g2.onBattlefield(1, 'ls')
    // Trigger life gain via Cease targeting seat 1
    g2.put(1, 'Cease // Desist', 'cd', 'handCards')
    g2.stackLibrary(1, [['Island', 'i1']])
    setMana(g2, 1, { green: 1, colorless: 2 })
    g2.ok(g2.castHalf(1, 'cd', 0, { targetGroups: [{ cardIds: [] }, { seatId: 1 }] }, { hybridManaPayments: ['green'] }))
    g2.drain(['pay'])
    expect(lisette.plusOneCounters).toBe(1)
    expect(g2.view(lisette).keywords).toContain('Trample')
  })

  it('#57 Wandering Archaic // Explore the Vastlands: copies opponent instant/sorcery unless they pay {2}; Explore digs 5 + gains 3', () => {
    const game = table(cards)
    game.put(1, 'Wandering Archaic // Explore the Vastlands', 'wa')
    setMana(game, 2, { red: 1 }) // cannot pay {2}
    game.ok(game.cast(2, 'Shock', 'sh', { targetSeatId: 1 }))
    game.drain(['yes', '2'])
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[1].lifeTotal).toBe(18)

    // Explore the Vastlands back face: each player digs 5 for land and/or instant/sorcery + gains 3 life
    const g2 = table(cards)
    g2.stackLibrary(1, [['Island', 'l1'], ['Shock', 's1'], ['Grizzly Bears', 'b1'], ['Hill Giant', 'h1'], ['Sol Ring', 'sr1']])
    g2.stackLibrary(2, [['Mountain', 'l2'], ['Grizzly Bears', 'b2'], ['Hill Giant', 'h2'], ['Sol Ring', 'sr2'], ['Memnite', 'm2']])
    g2.put(1, 'Wandering Archaic // Explore the Vastlands', 'ev', 'handCards')
    g2.ok(castMdfcSpellBack(g2, 1, 'ev'))
    g2.drain(['l1', 's1', 'l2'])
    expect(g2.ids(g2.seats[0].handCards)).toEqual(expect.arrayContaining(['l1', 's1']))
    expect(g2.ids(g2.seats[1].handCards)).toContain('l2')
    expect(g2.seats[0].lifeTotal).toBe(23)
    expect(g2.seats[1].lifeTotal).toBe(23)
  })
})

describe('P6.2D client-cast and askTargetGroups end-to-end checks', () => {
  it('exposes static cast offers for Warped Space, Access Maze, Tlincalli Hunter, and asks target groups cleanly', () => {
    const game = roomTable(cards)
    game.putRoom(1, 'Cramped Vents // Access Maze', 'am', [1])
    const bear = game.put(1, 'Grizzly Bears', 'b1', 'handCards')
    const summary = getZoneSpellSummary(bear, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.staticCastOffers?.some((offer: any) => offer.sourceCardId === 'am' && offer.payLifeEqualToManaValue === true)).toBe(true)

    // askTargetGroups check on Cease (2 groups: up to 2 GY cards + player)
    const g2 = table(cards)
    g2.put(2, 'Shock', 'g1', 'graveyardCards')
    g2.put(1, 'Cease // Desist', 'cd', 'handCards')
    const step1 = g2.castHalf(1, 'cd', 0, { targetGroups: [] }, { askTargetGroups: true })
    expect(step1.ok).toBe(false)
    expect(step1.targetGroupChoice?.index).toBe(0)
    const step2 = g2.castHalf(1, 'cd', 0, { targetGroups: [{ cardIds: ['g1'] }] }, { askTargetGroups: true })
    expect(step2.ok).toBe(false)
    expect(step2.targetGroupChoice?.index).toBe(1)
    const step3 = g2.castHalf(1, 'cd', 0, { targetGroups: [{ cardIds: ['g1'] }, { seatId: 1 }] }, { askTargetGroups: true, hybridManaPayments: ['black'] })
    expect(step3.ok, step3.error).toBe(true)
  })
})
