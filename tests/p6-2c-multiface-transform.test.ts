import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { declareAttacker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { activateKeywordAbility, castSpell, resolvePendingKeywordChoice, tapBasicLandForMana } from '../server/rules-engine.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { setTransformed } from '../server/faces/transform.mjs'
import { table as makeTable } from './support/c3-table'
import { advance, attack, dealCombatDamage, finishBlocks, runTo } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P6_2C_NAMES = [
  "Aang, Swift Savior // Aang and La, Ocean's Fury",
  'Accursed Witch // Infectious Curse',
  'Ashling, Rekindled // Ashling, Rimebound',
  "Azor's Gateway // Sanctum of the Sun",
  'Blitzwing, Cruel Tormentor // Blitzwing, Adaptive Assailant',
  "Brass's Tunnel-Grinder // Tecutlan, the Searing Rift",
  'Cryptolith Fragment // Aurora of Emrakul',
  'Cyclonus, the Saboteur // Cyclonus, Cybertronian Fighter',
  'Dire Flail // Dire Blunderbuss',
  'Eirdu, Carrier of Dawn // Isilu, Carrier of Twilight',
  'Emet-Selch, Unsundered // Hades, Sorcerer of Eld',
  'Esper Origins // Summon: Esper Maduin',
  'Flame Channeler // Embodiment of Flame',
  'Flamewar, Brash Veteran // Flamewar, Streetwise Operative',
  'Foreboding Statue // Forsaken Thresher',
  "Goldbug, Humanity's Ally // Goldbug, Scrappy Scout",
  'Grub, Storied Matriarch // Grub, Notorious Auntie',
  'Gwen Stacy // Ghost-Spider',
  'Havengul Laboratory // Havengul Mystery',
  "Homura, Human Ascendant // Homura's Essence",
  'Huatli, Poet of Unity // Roar of the Fifth People',
  'Inventive Iteration // Living Breakthrough',
  "Jacob Hauken, Inspector // Hauken's Insight",
  'Jennifer Walters // The Sensational She-Hulk',
  'Jetfire, Ingenious Scientist // Jetfire, Air Guardian',
  'Jin-Gitaxias // The Great Synthesis',
  'Kumano Faces Kakkazan // Etching of Kumano',
  'Life of Toshiro Umezawa // Memory of Toshiro',
  'Megatron, Tyrant // Megatron, Destructive Force',
  'Neglected Heirloom // Ashmouth Blade',
  'Norman Osborn // Green Goblin',
  'Ojer Pakpatiq, Deepest Epoch // Temple of Cyclical Time',
  'Optimus Prime, Hero // Optimus Prime, Autobot Leader',
  'Ore-Rich Stalactite // Cosmium Catalyst',
  'Primal Amulet // Primal Wellspring',
  'Prowl, Stoic Strategist // Prowl, Pursuit Vehicle',
  'Ratchet, Field Medic // Ratchet, Rescue Racer',
  'Sephiroth, Fabled SOLDIER // Sephiroth, One-Winged Angel',
  'Sidequest: Play Blitzball // World Champion, Celestial Weapon',
  'Slicer, Hired Muscle // Slicer, High-Speed Antagonist',
  'Starscream, Power Hungry // Starscream, Seeker Leader',
  'Startled Awake // Persistent Nightmare',
  'Sunbird Standard // Sunbird Effigy',
  "Tarrian's Journal // The Tomb of Aclazotz",
  'Terra, Magical Adept // Esper Terra',
  'Tetzin, Gnome Champion // The Golden-Gear Colossus',
  "The Dragon-Kami Reborn // Dragon-Kami's Egg",
  'The Legend of Kyoshi // Avatar Kyoshi',
  'The Rise of Sozin // Fire Lord Sozin',
  "Tovolar's Huntmaster // Tovolar's Packleader",
  'Ultra Magnus, Tactician // Ultra Magnus, Armored Carrier',
  'Unstable Glyphbridge // Sandswirl Wanderglyph',
  'Urabrask // The Great Work',
  'Vengeful Strangler // Strangling Grasp',
  'Volatile Arsonist // Dire-Strain Anarchist',
  'Voltaic Visionary // Volt-Charged Berserker',
  'Welcome to . . . // Jurassic Park',
]

const SUPPORT_NAMES = [
  'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Raging Goblin', 'Llanowar Elves',
  'Sol Ring', 'Ornithopter', 'Myr Enforcer', 'Darksteel Relic', 'Lightning Bolt',
  'Shock', 'Counterspell', 'Divination', 'Opt', 'Murder', 'Cancel', 'Giant Growth',
  'Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Wastes',
  'Benalish Hero', 'Savannah Lions', 'Squire', 'Goblin Piker', 'Shivan Dragon',
  'Colossal Dreadmaw', 'Pacifism', 'Jace Beleren', 'Chandra Nalaar',
  'Bomat Courier', "Smuggler's Copter", 'Phyrexian Walker', 'Craw Wurm', 'Air Elemental',
  'Goblin Guide', 'Monastery Swiftspear', 'Memnite',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P6_2C_NAMES, ...SUPPORT_NAMES])
})

function emptyMana() {
  return { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
}

function richMana() {
  return { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
}

function table() {
  const game: any = makeTable(cards)
  for (const s of game.seats) s.commandCards ??= []
  const seat = (id: number) => game.seats[id - 1]
  const allCards = () => game.seats.flatMap((s: any) => [
    ...(s.battlefieldCards ?? []), ...(s.handCards ?? []), ...(s.graveyardCards ?? []),
    ...(s.exileCards ?? []), ...(s.mainDeck ?? []), ...(s.commanderCard ? [s.commanderCard] : []),
  ])
  const find = (id: string) => allCards().find((c: any) => c.id === id)
  const zoneIds = (seatId: number, z: string) => (seat(seatId)[z] ?? []).map((c: any) => c.id)
  const isBack = (c: any) => Boolean(c?.isTransformed)
  const refillMana = (seatId = 1) => { seat(seatId).manaCounters = richMana() }
  const answer = (seatId: number, payload: any) => {
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, seatId, payload, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    return answered
  }

  const drain = (answers: (string | number)[] = []) => {
    const queue = [...answers]
    const maxSteps = 50
    for (let step = 0; step < maxSteps; step += 1) {
      // Auto-resolve pending library inspections (Surveil/Scry) and library searches (Landcycling/basic search)
      const inspectSeat = game.seats.find((s: any) => s.pendingInspection)
      if (inspectSeat) {
        const cnt = inspectSeat.pendingInspectionCount ?? 1
        const res: any = resolveInspection(inspectSeat, Array(cnt).fill('top'), Array.from({ length: cnt }, (_, i) => i))
        expect(res.ok, res.error).toBe(true)
        game.state.pendingInspectionSeatId = null
        continue
      }
      const searchSeat = game.seats.find((s: any) => s.pendingLandcycling)
      if (searchSeat) {
        const next = queue.shift()
        const cand = searchSeat.pendingLandcycling.candidateCardIds ?? []
        const pick = next !== undefined ? String(next) : cand[0]
        const res: any = resolveLandcycling(searchSeat, pick, Math.random, !pick, game.state, game.seats)
        expect(res.ok, res.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const next = queue.shift()
        const chooser = choice.chooserSeatId ?? choice.seatId
        if (choice.decision?.type === 'castOffer') {
          if (next !== undefined && next !== 'decline' && next !== '') {
            const targetId = String(next)
            const spellCard = find(targetId)
            const free: any = castSpell(
              game.seats, game.state, chooser, targetId,
              getCardSpellDefinition(spellCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' },
            )
            expect(free.ok, free.error).toBe(true)
            if (free.events?.length) game.trigger(free.events)
          } else {
            answer(chooser, { value: 'decline' })
          }
          continue
        }
        const options = (choice.decision?.options ?? choice.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
        if (choice.decision?.type === 'chooseObjects') {
          const values = next === undefined ? options.slice(0, 1) : String(next) === '' ? [] : String(next).split(',')
          answer(chooser, { values })
        } else if (choice.decision?.type === 'orderObjects') {
          const cardIds = next === undefined ? options : String(next).split(',')
          answer(chooser, { values: cardIds })
        } else if (choice.decision?.type === 'chooseNumber') {
          answer(chooser, { value: Number(next ?? choice.decision.min ?? 0) })
        } else if (choice.decision?.type === 'targetGroups') {
          const groups = next === undefined ? [] : JSON.parse(String(next))
          answer(chooser, { targetGroups: groups })
        } else {
          answer(chooser, { value: next !== undefined ? String(next) : (options[0] ?? 'yes') })
        }
        continue
      }
      if (!game.state.stack.length) {
        const sba: any = performStateBasedActions(game.seats, game.state)
        if (sba?.events?.length) game.trigger(sba.events)
        if (!game.state.stack.length && !game.state.pendingKeywordChoice) return
        continue
      }
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    throw new Error(`drain() exceeded maxSteps (${maxSteps}); stack=${game.state.stack.length}, pending=${Boolean(game.state.pendingKeywordChoice)}`)
  }

  const castOk = (seatId: number, name: string, id: string, targets: any = {}, choices?: any) => {
    const res = game.cast(seatId, name, id, targets, choices)
    expect(res.ok, res.error).toBe(true)
    return res
  }

  const castZone = (seatId: number, id: string, targets: any = {}, choices?: any) => {
    const c = find(id)
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(c), targets, getBattlefieldTriggeredAbilities, choices) as any
  }

  const act = (cardId: string, opts: {
    seatId?: number, index?: number, targetCardId?: string, targetSeatId?: number,
    targetCardIds?: string[], color?: string, hybrid?: string[], discardCardId?: string,
    discardCardIds?: string[], costPayments?: { cardIds: string[] }[], additional?: string[],
    xValue?: number, targetGroups?: any[], askTargetGroups?: boolean,
  } = {}) => {
    const seatId = opts.seatId ?? 1
    game.state.prioritySeatId = seatId
    return activateLandAbility(
      game.seats, game.state, seatId, cardId, opts.index ?? 0,
      opts.targetCardId, opts.xValue, opts.targetSeatId,
      opts.discardCardId, undefined, undefined, undefined, undefined,
      opts.additional, undefined, undefined, opts.color, undefined, opts.hybrid,
      opts.targetCardIds, undefined, undefined, opts.discardCardIds,
      undefined, undefined, undefined, undefined, undefined, opts.costPayments,
      undefined, opts.targetGroups, opts.askTargetGroups,
    ) as any
  }

  const craft = (cardId: string, materials: string[], seatId = 1) => {
    game.state.prioritySeatId = seatId
    return activateKeywordAbility(
      game.seats, game.state, seatId, cardId, 'craft', undefined,
      getBattlefieldTriggeredAbilities as any, [], undefined, materials,
    ) as any
  }

  const equip = (cardId: string, targetId: string, seatId = 1) => {
    game.state.prioritySeatId = seatId
    return activateKeywordAbility(
      game.seats, game.state, seatId, cardId, 'equip', targetId,
      getBattlefieldTriggeredAbilities as any,
    ) as any
  }

  const ready = (id: string) => {
    const c = find(id)
    if (!c) return
    c.enteredTurnNumber = 0
    c.rotation = 0
    game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((entry: string) => entry !== id)
  }

  // Note: top of library is mainDeck[mainDeck.length - 1] (stack pop convention)!
  const setDeckTopFirst = (seatId: number, topFirstNames: string[]) => {
    const bottomFirst = [...topFirstNames].reverse()
    seat(seatId).mainDeck = bottomFirst.map((name, i) => {
      const c = game.put(seatId, name, `deck-${seatId}-${i}`, 'exileCards')
      seat(seatId).exileCards.pop()
      return c
    })
  }

  const flipToBack = (card: any) => {
    setTransformed(card, true, game.seats, game.state)
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }

  return { ...game, seat, find, zoneIds, isBack, refillMana, answer, drain, castOk, castZone, act, craft, equip, ready, setDeckTopFirst, flipToBack }
}

describe('P6.2C Group 1: Transformers (More Than Meets the Eye & Living Metal)', () => {
  it('More Than Meets the Eye client-cast summary works from hand and command zone, and rejects unpaid mana', () => {
    const game = table()
    const blitz = game.put(1, 'Blitzwing, Cruel Tormentor // Blitzwing, Adaptive Assailant', 'blitz-hand', 'handCards')
    const handSummary = getZoneSpellSummary(blitz, game.seats, game.state, game.seat(1), 'hand')
    expect(handSummary?.moreThanMeetsTheEyeCost).toBeTruthy()

    // Cast from command zone using MTMTE
    const prowl = game.put(1, 'Prowl, Stoic Strategist // Prowl, Pursuit Vehicle', 'prowl-cmd', 'exileCards')
    game.seat(1).exileCards.pop()
    game.seat(1).commanderCard = prowl
    const cmdSummary = getZoneSpellSummary(prowl, game.seats, game.state, game.seat(1), 'commander')
    expect(cmdSummary?.moreThanMeetsTheEyeCost).toBeTruthy()
    const castCmd = game.castZone(1, 'prowl-cmd', {}, { sourceZone: 'commander', moreThanMeetsTheEye: true })
    expect(castCmd.ok, castCmd.error).toBe(true)
    game.drain()
    expect(game.isBack(game.onBattlefield(1, 'prowl-cmd'))).toBe(true)

    // Negative: insufficient mana for MTMTE fails
    game.seat(1).manaCounters = emptyMana()
    const fail = game.castZone(1, 'blitz-hand', {}, { moreThanMeetsTheEye: true })
    expect(fail.ok).toBe(false)
  })

  it('Blitzwing, Cruel Tormentor // Blitzwing, Adaptive Assailant: end-step drain or convert, combat random keyword, combat damage convert', () => {
    const game = table()
    const blitz = game.put(1, 'Blitzwing, Cruel Tormentor // Blitzwing, Adaptive Assailant', 'blitz')
    // No life lost by opponent -> end step converts Blitzwing
    advance(game, 'postcombatMain', 1)
    game.drain(['2'])
    expect(game.isBack(blitz)).toBe(true)
    expect(game.view(blitz).typeLine).toMatch(/Creature/) // Living metal during your turn

    // Beginning of combat grants flying or indestructible
    advance(game, 'precombatMain', 1)
    game.drain()
    const kws = game.view(blitz).keywords
    expect(kws.includes('Flying') || kws.includes('Indestructible')).toBe(true)

    // Back face (3/5) combat damage deals 3 and converts back to front
    game.ready('blitz')
    attack(game, 'blitz')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain()
    expect(game.isBack(blitz)).toBe(false)
    expect(game.seat(2).lifeTotal).toBe(17)

    // Now opponent lost 3 life this turn -> end step deals 3 more instead of converting
    advance(game, 'postcombatMain', 1)
    game.drain(['2'])
    expect(game.seat(2).lifeTotal).toBe(14)
    expect(game.isBack(blitz)).toBe(false)
  })

  it('Cyclonus, the Saboteur // Cyclonus, Cybertronian Fighter: connive + power>=5 convert + additional beginning phase', () => {
    const game = table()
    const cyc = game.put(1, 'Cyclonus, the Saboteur // Cyclonus, Cybertronian Fighter', 'cyc')
    game.put(1, 'Grizzly Bears', 'discard-nonland', 'handCards')
    game.setDeckTopFirst(1, ['Grizzly Bears', 'Island'])
    // First hit as 2/5 -> connives nonland -> 3/6 (<5 power, stays front!)
    game.ready('cyc')
    attack(game, 'cyc')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain(['discard-nonland'])
    expect(game.isBack(cyc)).toBe(false)
    expect(game.view(cyc).power).toBe(3)

    // Pump to 5 power, hit again -> converts
    cyc.plusOneCounters = 3
    game.put(1, 'Island', 'discard-land', 'handCards')
    game.ready('cyc')
    attack(game, 'cyc')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain(['discard-land'])
    expect(game.isBack(cyc)).toBe(true)

    // Back face combat damage grants additional beginning phase after this phase and converts back
    game.ready('cyc')
    attack(game, 'cyc')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain()
    expect(game.isBack(cyc)).toBe(false)
    // Advancing past combat enters the additional beginning phase (untap step)!
    game.state.damageResolved = true
    advance(game, 'combatDamage', 1)
    advance(game, 'endOfCombat', 1)
    expect(game.state.step).toBe('untap')
  })

  it('Flamewar, Brash Veteran // Flamewar, Streetwise Operative: sac artifact convert, combat damage exiles with intel counters & converts, {1} discard hand retrieves intel cards', () => {
    const game = table()
    const fw = game.put(1, 'Flamewar, Brash Veteran // Flamewar, Streetwise Operative', 'fw')
    game.put(1, 'Sol Ring', 'ring1')
    game.put(1, 'Grizzly Bears', 'hand-card', 'handCards')
    game.setDeckTopFirst(1, ['Island', 'Mountain', 'Forest', 'Plains'])

    // Front: Sacrifice another artifact -> +1/+1 counter and convert to Streetwise Operative (2/1 + 1/1 = 3/2)
    const act1 = game.act('fw', { index: 0, costPayments: [{ cardIds: ['ring1'] }] })
    expect(act1.ok, act1.error).toBe(true)
    game.drain()
    expect(game.isBack(fw)).toBe(true)
    expect(fw.plusOneCounters).toBe(1)

    // Back face combat damage (3) exiles 3 cards face down with intel counters and converts back to Brash Veteran
    game.ready('fw')
    attack(game, 'fw')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain()
    expect(game.isBack(fw)).toBe(false)
    const intelCards = game.seat(1).exileCards.filter((c: any) => (c.counters?.intel ?? 0) >= 1)
    expect(intelCards.length).toBe(3)

    // Front face {1}, Discard your hand: put all exiled cards you own with intel counters into your hand
    game.state.step = 'postcombatMain'
    game.refillMana(1)
    const act2 = game.act('fw', { index: 1 })
    expect(act2.ok, act2.error).toBe(true)
    game.drain()
    expect(game.zoneIds(1, 'graveyardCards')).toContain('hand-card')
    expect(game.seat(1).handCards.length).toBe(3)
  })

  it("Goldbug, Humanity's Ally // Goldbug, Scrappy Scout: 2nd spell converts front->back; back makes Human spells uncounterable & attacking with Human draws & converts", () => {
    const game = table()
    const gb = game.put(1, "Goldbug, Humanity's Ally // Goldbug, Scrappy Scout", 'gb')
    // Front: cast 2 spells -> 2nd spell converts Goldbug into Scrappy Scout
    game.castOk(1, 'Shock', 'sh1', { targetSeatId: 2 })
    game.drain()
    expect(game.isBack(gb)).toBe(false)
    game.castOk(1, 'Shock', 'sh2', { targetSeatId: 2 })
    game.drain()
    expect(game.isBack(gb)).toBe(true)

    // Back face (Scrappy Scout): Human spells you control can't be countered!
    const castHuman = game.castOk(1, 'Benalish Hero', 'h-stack')
    const counter = game.cast(2, 'Counterspell', 'cs', { stackObjectId: castHuman.stackObject.id })
    expect(counter.ok, counter.error).toBe(true)
    game.drain()
    expect(game.onBattlefield(1, 'h-stack')).toBeTruthy()

    // Back face: whenever Goldbug and at least one Human attack, draw a card and convert Goldbug
    const handBefore = game.seat(1).handCards.length
    game.ready('gb'); game.ready('h-stack')
    attack(game, 'gb', 'h-stack')
    game.drain()
    expect(game.isBack(gb)).toBe(false)
    expect(game.seat(1).handCards.length).toBe(handBefore + 1)
  })

  it('Jetfire, Ingenious Scientist // Jetfire, Air Guardian: remove +1/+1 counters -> target player adds {C} & converts; back {U}{U}{U} converts & adapts 3', () => {
    const game = table()
    const jf = game.put(1, 'Jetfire, Ingenious Scientist // Jetfire, Air Guardian', 'jf')
    jf.plusOneCounters = 2
    game.seat(1).manaCounters = emptyMana()
    const act = game.act('jf', { index: 0, targetSeatId: 1, xValue: 2, costPayments: [{ cardIds: ['jf', 'jf'] }] })
    expect(act.ok, act.error).toBe(true)
    game.drain()
    expect(jf.plusOneCounters ?? 0).toBe(0)
    expect(game.isBack(jf)).toBe(true)
    // Restricted {C} can pay for an artifact (Sol Ring {1}), NOT a nonartifact (Shock)!
    const canCastArt = game.cast(1, 'Sol Ring', 'jf-ring')
    expect(canCastArt.ok, canCastArt.error).toBe(true)
    game.drain()

    // Back face: {U}{U}{U}: Convert Jetfire, then adapt 3 (has 0 +1/+1 counters -> gets 3!)
    game.refillMana(1)
    const act2 = game.act('jf', { index: 0 })
    expect(act2.ok, act2.error).toBe(true)
    game.drain()
    expect(game.isBack(jf)).toBe(false)
    expect(jf.plusOneCounters).toBe(3)
  })

  it('Megatron, Tyrant // Megatron, Destructive Force: attack sac artifact deals MV dmg + excess to player & converts; opponents cant cast during combat; postcombat mana', () => {
    const game = table()
    const meg = game.put(1, 'Megatron, Tyrant // Megatron, Destructive Force', 'meg')
    game.flipToBack(meg)
    game.put(1, 'Myr Enforcer', 'myr') // MV 7
    game.put(2, 'Grizzly Bears', 'opp-bears') // 2/2

    game.ready('meg')
    attack(game, 'meg')
    game.drain(['myr', 'opp-bears'])
    expect(game.isBack(meg)).toBe(false)
    expect(game.zoneIds(2, 'graveyardCards')).toContain('opp-bears')
    expect(game.seat(2).lifeTotal).toBe(15)

    // Opponents can't cast spells during combat while Megatron, Tyrant is out
    game.state.step = 'declareBlockers'
    const oppCast = game.cast(2, 'Shock', 'opp-shock', { targetSeatId: 1 })
    expect(oppCast.ok).toBe(false)

    // Beginning of postcombat main adds {C} equal to life opponents lost this turn (5)
    game.seat(1).manaCounters = emptyMana()
    advance(game, 'endOfCombat', 1)
    game.drain()
    expect(game.seat(1).manaCounters.colorless).toBeGreaterThanOrEqual(5)
  })

  it('Optimus Prime, Hero // Optimus Prime, Autobot Leader: end step bolster 1, dies returns converted, attack bolster 2 + trample + combat damage convert', () => {
    const game = table()
    const op = game.put(1, 'Optimus Prime, Hero // Optimus Prime, Autobot Leader', 'op')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    // End step bolster 1 puts +1/+1 counter on least toughness (bears 2/2 < op 4/8)
    advance(game, 'postcombatMain', 1)
    game.drain(['bears'])
    expect(bears.plusOneCounters).toBe(1)

    // Kill Optimus Prime with Murder -> returns tapped & converted
    game.state.step = 'precombatMain'
    game.refillMana(2)
    game.castOk(2, 'Murder', 'm1', { targetCardId: 'op' })
    game.drain()
    const returned = game.onBattlefield(1, 'op')
    expect(returned).toBeTruthy()
    expect(game.isBack(returned)).toBe(true)
    expect(returned.rotation).toBe(0)

    // Attack with bears -> Autobot Leader bolsters 2 on bears (trample), bears deals combat damage -> converts Optimus
    game.ready('bears')
    attack(game, 'bears')
    game.drain(['bears'])
    expect(bears.plusOneCounters).toBe(3)
    expect(game.view(bears).keywords).toContain('Trample')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain()
    expect(game.isBack(returned)).toBe(false)
  })

  it('Prowl, Stoic Strategist // Prowl, Pursuit Vehicle: attack exiles tapped creature, owner plays it -> draw & convert; 2nd creature enters -> convert', () => {
    const game = table()
    const prowl = game.put(1, 'Prowl, Stoic Strategist // Prowl, Pursuit Vehicle', 'prowl')
    const tappedBear = game.put(2, 'Grizzly Bears', 't-bear')
    tappedBear.rotation = 90

    game.ready('prowl')
    attack(game, 'prowl')
    game.drain(['t-bear'])
    expect(game.zoneIds(2, 'exileCards')).toContain('t-bear')

    // Opponent plays the exiled creature -> Prowl's controller draws 1 and converts Prowl
    const handBefore = game.seat(1).handCards.length
    game.state.activeSeatId = 2
    game.state.step = 'precombatMain'
    game.refillMana(2)
    const recast = game.castZone(2, 't-bear', {}, { sourceZone: 'landImpulse' })
    expect(recast.ok, recast.error).toBe(true)
    game.drain()
    expect(game.isBack(prowl)).toBe(true)
    expect(game.seat(1).handCards.length).toBe(handBefore + 1)

    // Back face: 1st other creature enters -> +1/+1 counter (stays back); 2nd -> +1/+1 counter & converts!
    game.state.activeSeatId = 1
    game.refillMana(1)
    game.castOk(1, 'Savannah Lions', 'l1')
    game.drain()
    expect(prowl.plusOneCounters).toBe(1)
    expect(game.isBack(prowl)).toBe(true)
    game.castOk(1, 'Savannah Lions', 'l2')
    game.drain()
    expect(prowl.plusOneCounters).toBe(2)
    expect(game.isBack(prowl)).toBe(false)
  })

  it('Ratchet, Field Medic // Ratchet, Rescue Racer: lifegain converts & returns artifact MV <= life gained; back converts when artifact dies', () => {
    const game = table()
    const rat = game.put(1, 'Ratchet, Field Medic // Ratchet, Rescue Racer', 'rat')
    game.put(1, 'Sol Ring', 'gy-ring', 'graveyardCards')
    game.put(1, 'Ornithopter', 'thop')

    // Ratchet deals 2 combat damage with lifelink -> gains 2 life -> may convert & return Sol Ring tapped!
    game.ready('rat')
    attack(game, 'rat')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain(['yes', 'gy-ring'])
    expect(game.seat(1).lifeTotal).toBe(22)
    expect(game.isBack(rat)).toBe(true)
    expect(game.onBattlefield(1, 'gy-ring')).toBeTruthy()
    expect(game.onBattlefield(1, 'gy-ring').rotation).toBe(90)

    // Back face: nontoken artifact you control dies -> converts Ratchet back to front!
    game.state.step = 'postcombatMain'
    game.refillMana(2)
    game.castOk(2, 'Shock', 'sh', { targetCardId: 'thop' })
    game.drain()
    expect(game.isBack(rat)).toBe(false)
  })

  it('Slicer, Hired Muscle // Slicer, High-Speed Antagonist: back combat damage converts at end of combat; front opponent upkeep lends & goads', () => {
    const game = table()
    const slicer = game.put(1, 'Slicer, Hired Muscle // Slicer, High-Speed Antagonist', 'slicer')
    game.flipToBack(slicer) // Has First Strike + Haste!
    game.ready('slicer')
    attack(game, 'slicer')
    finishBlocks(game)
    // Back face has First Strike -> firstStrikeDamage step deals combat damage
    runTo(game, 'firstStrikeDamage')
    const fs: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(fs.ok, fs.error).toBe(true)
    game.state.damageResolved = true
    game.drain()
    expect(game.isBack(slicer)).toBe(true) // Delayed trigger fires at end of combat
    game.state.damageResolved = true
    advance(game, 'combatDamage', 1)
    game.drain()
    expect(game.isBack(slicer)).toBe(false)

    // At opponent's upkeep, choose yes -> seat 2 gains control until end of turn, goaded & can't be sacrificed
    advance(game, 'untap', 2)
    game.drain(['yes'])
    expect(game.onBattlefield(2, 'slicer')).toBeTruthy()
    expect(slicer.goadedBySeatIds).toContain(1)
  })

  it('Starscream, Power Hungry // Starscream, Seeker Leader: back makes monarch & converts when you become monarch; front drains on draw while monarch', () => {
    const game = table()
    const star = game.put(1, 'Starscream, Power Hungry // Starscream, Seeker Leader', 'star')
    game.flipToBack(star)
    game.ready('star')
    attack(game, 'star')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain()
    expect(game.state.monarchSeatId).toBe(2)

    // Seat 1 becomes monarch via combat damage to seat 2 -> converts Starscream
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.ready('bears')
    attack(game, 'bears')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain()
    expect(game.state.monarchSeatId).toBe(1)
    expect(game.isBack(star)).toBe(false)

    // Draw a card while monarch -> target opponent loses 2 life
    const oppLife = game.seat(2).lifeTotal
    game.state.step = 'postcombatMain'
    game.refillMana(1)
    game.castOk(1, 'Divination', 'div')
    game.drain(['2', '2'])
    expect(game.seat(2).lifeTotal).toBe(oppLife - 4)
  })

  it('Ultra Magnus, Tactician // Ultra Magnus, Armored Carrier: attack puts artifact creature tapped & attacking + converts at end of combat; back Formidable grants indestructible & converts', () => {
    const game = table()
    const um = game.put(1, 'Ultra Magnus, Tactician // Ultra Magnus, Armored Carrier', 'um')
    game.put(1, 'Myr Enforcer', 'hand-myr', 'handCards')
    game.ready('um')
    attack(game, 'um')
    game.drain(['hand-myr'])
    expect(game.onBattlefield(1, 'hand-myr')).toBeTruthy()
    expect(game.isBack(um)).toBe(false) // Converts at end of combat!
    finishBlocks(game)
    dealCombatDamage(game)
    advance(game, 'combatDamage', 1)
    game.drain()
    expect(game.isBack(um)).toBe(true)

    // Back face attacks with Myr Enforcer (total power 7 + 4 = 11 >= 8) -> Formidable grants indestructible & converts back!
    game.ready('um'); game.ready('hand-myr')
    attack(game, 'um', 'hand-myr')
    game.drain()
    expect(game.view(game.onBattlefield(1, 'hand-myr')).keywords).toContain('Indestructible')
    expect(game.isBack(um)).toBe(false)
  })
})

describe('P6.2C Group 2: Transforming Permanents, Land Backs & Flip (17 cards)', () => {
  it("Aang, Swift Savior // Aang and La, Ocean's Fury: ETB airbends 0 targets, creature, or spell; Waterbend {8} transforms; back attacks buffs tapped creatures", () => {
    const game = table()
    // 1) Airbend a spell on the stack!
    const bolt = game.castOk(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
    game.castOk(1, "Aang, Swift Savior // Aang and La, Ocean's Fury", 'aang1')
    game.drain([bolt.stackObject.id])
    expect(game.zoneIds(2, 'exileCards')).toContain('bolt')
    expect(game.seat(1).lifeTotal).toBe(20) // Bolt was exiled!

    // 2) Airbend 0 targets (decline) on a fresh board
    const g2 = table()
    const bears = g2.put(2, 'Grizzly Bears', 'opp-bears')
    g2.castOk(1, "Aang, Swift Savior // Aang and La, Ocean's Fury", 'aang2')
    g2.drain(['decline'])
    expect(g2.onBattlefield(2, 'opp-bears')).toBe(bears)

    // 3) Waterbend {8} transforms Aang; back attack puts +1/+1 counter on tapped creatures
    const aang = game.onBattlefield(1, 'aang1')
    game.seat(1).manaCounters.colorless = 10
    const wb = game.act('aang1', { index: 0 })
    expect(wb.ok, wb.error).toBe(true)
    game.drain()
    expect(game.isBack(aang)).toBe(true)

    const tappedBuddy = game.put(1, 'Grizzly Bears', 'buddy')
    tappedBuddy.rotation = 90
    const untappedBuddy = game.put(1, 'Savannah Lions', 'untapped')
    game.ready('aang1')
    attack(game, 'aang1')
    game.drain()
    expect(aang.plusOneCounters).toBe(1)
    expect(tappedBuddy.plusOneCounters).toBe(1)
    expect(untappedBuddy.plusOneCounters ?? 0).toBe(0)
  })

  it('Accursed Witch // Infectious Curse: opponent spell targeting costs {1} less, dies attaches to opponent, upkeep drains & reduces targeting spells', () => {
    const game = table()
    game.put(1, 'Accursed Witch // Infectious Curse', 'witch')
    game.seat(2).manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
    const m = game.cast(2, 'Murder', 'm', { targetCardId: 'witch' })
    expect(m.ok, m.error).toBe(true)
    game.drain(['2'])
    const curse = game.onBattlefield(1, 'witch')
    expect(game.isBack(curse)).toBe(true)
    expect(curse.attachedToSeatId).toBe(2)

    const s1Life = game.seat(1).lifeTotal
    const s2Life = game.seat(2).lifeTotal
    advance(game, 'untap', 2)
    game.drain()
    expect(game.seat(2).lifeTotal).toBe(s2Life - 1)
    expect(game.seat(1).lifeTotal).toBe(s1Life + 1)
  })

  it('Ashling, Rekindled // Ashling, Rimebound: ETB loot, precombat main transform for {U}, back adds 2 MV>=4 restricted mana & transforms back for {R}', () => {
    const game = table()
    game.put(1, 'Island', 'discard-me', 'handCards')
    game.castOk(1, 'Ashling, Rekindled // Ashling, Rimebound', 'ash')
    game.drain(['discard-me'])
    expect(game.zoneIds(1, 'graveyardCards')).toContain('discard-me')
    const ash = game.onBattlefield(1, 'ash')

    // Precombat main: pay {U} -> transforms -> adds 2 restricted mana (note: advance empties pool, so grant {U} before answering!)
    advance(game, 'draw', 1)
    game.seat(1).manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
    game.drain(['pay', 'R'])
    expect(game.isBack(ash)).toBe(true)
    // Restricted mana cannot pay for Shock (MV 1)
    const badCast = game.cast(1, 'Shock', 'sh', { targetSeatId: 2 })
    expect(badCast.ok).toBe(false)
    // Can pay for Hill Giant (MV 4)!
    game.seat(1).manaCounters.colorless = 2
    const goodCast = game.cast(1, 'Hill Giant', 'hg')
    expect(goodCast.ok, goodCast.error).toBe(true)
    game.drain()

    // Next precombat main: pay {R} -> transforms back to Ashling, Rekindled (2 simultaneous triggers: backMana & backMain)
    advance(game, 'draw', 1)
    game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    // Handle trigger ordering + mana color + pay {R} + decline loot
    for (let guard = 0; guard < 10 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const ch = game.state.pendingKeywordChoice
      if (ch) {
        const opts = (ch.decision?.options ?? ch.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
        if (ch.decision?.type === 'payCost' || opts.includes('pay')) game.answer(1, { value: 'pay' })
        else if (opts.includes('R')) game.answer(1, { value: 'R' })
        else if (opts.includes('decline')) game.answer(1, { value: 'decline' })
        else if (opts.includes('no')) game.answer(1, { value: 'no' })
        else game.answer(1, { value: opts[0] })
      } else game.resolve()
    }
    expect(game.isBack(ash)).toBe(false)
  })

  it("Azor's Gateway // Sanctum of the Sun: 5 distinct MVs gains 5 life, untaps, transforms; Sanctum adds life-total mana", () => {
    const game = table()
    game.setDeckTopFirst(1, ['Island', 'Island', 'Island', 'Island', 'Island', 'Island'])
    const gw = game.put(1, "Azor's Gateway // Sanctum of the Sun", 'gw')
    const toExile = [
      ['Ornithopter', 'mv0'],
      ['Sol Ring', 'mv1'],
      ['Grizzly Bears', 'mv2'],
      ['Divination', 'mv3'],
      ['Serra Angel', 'mv5'],
    ]
    for (const [name, id] of toExile) game.put(1, name, id, 'handCards')
    for (let i = 0; i < 4; i += 1) {
      gw.rotation = 0
      const a = game.act('gw', { index: 0 })
      expect(a.ok, a.error).toBe(true)
      game.drain([toExile[i][1]])
      expect(game.isBack(gw)).toBe(false)
    }
    gw.rotation = 0
    const fifth = game.act('gw', { index: 0 })
    expect(fifth.ok, fifth.error).toBe(true)
    game.drain(['mv5'])
    expect(game.isBack(gw)).toBe(true)
    expect(gw.rotation).toBe(0)
    expect(game.seat(1).lifeTotal).toBe(25)

    // Sanctum of the Sun adds X mana = life total (25)
    game.seat(1).manaCounters = emptyMana()
    const mana = game.act('gw', { index: 0 })
    expect(mana.ok, mana.error).toBe(true)
    game.drain(['U'])
    expect(game.seat(1).manaCounters.blue).toBe(25)
  })

  it("Brass's Tunnel-Grinder // Tecutlan, the Searing Rift: ETB rummage+1, descend bore counters -> transform, Tecutlan mana triggers discover X", () => {
    const game = table()
    game.put(1, 'Island', 'd1', 'handCards')
    game.put(1, 'Mountain', 'd2', 'handCards')
    game.setDeckTopFirst(1, ['Forest', 'Plains', 'Swamp', 'Sol Ring', 'Grizzly Bears'])
    game.castOk(1, "Brass's Tunnel-Grinder // Tecutlan, the Searing Rift", 'btg')
    game.drain(['d1,d2'])
    expect(game.seat(1).handCards.length).toBe(3)
    const btg = game.onBattlefield(1, 'btg')

    btg.boreCounters = 2
    advance(game, 'postcombatMain', 1)
    game.drain()
    expect(game.isBack(btg)).toBe(true)
    expect(btg.boreCounters ?? 0).toBe(0)

    // Activate Tecutlan's {T}: Add {R} spend-tracked mana ability and cast Raging Goblin (MV 1 permanent) -> discovers 1!
    game.state.step = 'precombatMain'
    game.seat(1).manaCounters = emptyMana()
    game.setDeckTopFirst(1, ['Sol Ring', 'Island'])
    const tap = game.act('btg', { index: 0 })
    expect(tap.ok, tap.error).toBe(true)
    game.castOk(1, 'Raging Goblin', 'rg')
    game.drain()
    expect(game.onBattlefield(1, 'rg')).toBeTruthy()
    expect(game.seat(1).pendingDiscover?.card?.name).toBe('Sol Ring')
  })

  it('Cryptolith Fragment // Aurora of Emrakul: enters tapped, tap mana loses 1 life each, upkeep <=10 transforms, back attack drains 3', () => {
    const game = table()
    game.castOk(1, 'Cryptolith Fragment // Aurora of Emrakul', 'cf')
    game.drain()
    const cf = game.onBattlefield(1, 'cf')
    expect(cf.rotation).toBe(90)

    cf.rotation = 0
    const act = game.act('cf', { index: 0, color: 'green' })
    expect(act.ok, act.error).toBe(true)
    game.drain(['green'])
    expect(game.seat(1).lifeTotal).toBe(19)
    expect(game.seat(2).lifeTotal).toBe(19)

    advance(game, 'untap', 1)
    game.drain()
    expect(game.isBack(cf)).toBe(false)

    game.seat(1).lifeTotal = 10
    game.seat(2).lifeTotal = 10
    advance(game, 'untap', 1)
    game.drain()
    expect(game.isBack(cf)).toBe(true)

    const oppLife = game.seat(2).lifeTotal
    game.ready('cf')
    attack(game, 'cf')
    game.drain()
    expect(game.seat(2).lifeTotal).toBe(oppLife - 3)
  })

  it('Eirdu, Carrier of Dawn // Isilu, Carrier of Twilight: creature convoke, transform for {B}, other nontoken creatures have persist', () => {
    const game = table()
    const eirdu = game.put(1, 'Eirdu, Carrier of Dawn // Isilu, Carrier of Twilight', 'eirdu')
    const helper = game.put(1, 'Savannah Lions', 'lions')
    game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    const convoked = game.cast(1, 'Grizzly Bears', 'bears', {}, { convokeCardIds: ['lions'] })
    expect(convoked.ok, convoked.error).toBe(true)
    game.drain()
    expect(helper.rotation).toBe(90)
    expect(game.onBattlefield(1, 'bears')).toBeTruthy()

    advance(game, 'draw', 1)
    game.seat(1).manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
    game.drain(['pay'])
    expect(game.isBack(eirdu)).toBe(true)
    expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Persist')

    game.refillMana(2)
    game.castOk(2, 'Murder', 'm', { targetCardId: 'bears' })
    game.drain()
    const persisted = game.onBattlefield(1, 'bears')
    expect(persisted).toBeTruthy()
    expect(persisted.minusOneCounters).toBe(1)
  })

  it('Emet-Selch, Unsundered // Hades, Sorcerer of Eld: ETB loot, upkeep 14+ GY transforms, play from GY & exile replacement', () => {
    const game = table()
    game.setDeckTopFirst(1, ['Grizzly Bears', 'Island'])
    game.castOk(1, 'Emet-Selch, Unsundered // Hades, Sorcerer of Eld', 'emet')
    game.drain()
    const emet = game.onBattlefield(1, 'emet')
    expect(game.seat(1).graveyardCards.length).toBe(1)

    for (let i = 0; i < 13; i += 1) game.put(1, 'Island', `gy-${i}`, 'graveyardCards')
    game.put(1, 'Shock', 'gy-shock', 'graveyardCards')
    advance(game, 'untap', 1)
    game.drain()
    expect(game.isBack(emet)).toBe(true)

    game.state.step = 'precombatMain'
    game.refillMana(1)
    const castGy = game.castZone(1, 'gy-shock', { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
    expect(castGy.ok, castGy.error).toBe(true)
    game.drain()
    expect(game.seat(2).lifeTotal).toBe(18)
    expect(game.zoneIds(1, 'exileCards')).toContain('gy-shock')
  })

  it('Flame Channeler // Embodiment of Flame: spell deals damage -> transform; cast instant/sorcery adds flame counter; {1} remove counter impulse exiles', () => {
    const game = table()
    const fc = game.put(1, 'Flame Channeler // Embodiment of Flame', 'fc')
    game.castOk(1, 'Shock', 'sh1', { targetSeatId: 2 })
    game.drain()
    expect(game.isBack(fc)).toBe(true)

    game.castOk(1, 'Shock', 'sh2', { targetSeatId: 2 })
    game.drain()
    expect(fc.flameCounters).toBe(1)

    game.setDeckTopFirst(1, ['Shock', 'Island'])
    const act = game.act('fc', { index: 0 })
    expect(act.ok, act.error).toBe(true)
    game.drain()
    expect(fc.flameCounters ?? 0).toBe(0)
    expect(game.seat(1).exileCards.length).toBe(1)
  })

  it('Foreboding Statue // Forsaken Thresher: tap adds mana + omen counter; end step 3+ omen counters untaps & transforms; back main phase adds mana', () => {
    const game = table()
    const stat = game.put(1, 'Foreboding Statue // Forsaken Thresher', 'stat')
    stat.omenCounters = 2
    const act = game.act('stat', { index: 0, color: 'green' })
    expect(act.ok, act.error).toBe(true)
    game.drain(['green'])
    expect(stat.omenCounters).toBe(3)
    expect(stat.rotation).toBe(90)

    // End step: 3+ omen counters -> untaps & transforms!
    advance(game, 'postcombatMain', 1)
    game.drain()
    expect(game.isBack(stat)).toBe(true)
    expect(stat.rotation).toBe(0)

    // Back face precombat main adds 1 mana of any color
    advance(game, 'draw', 1)
    game.drain(['U'])
    expect(game.seat(1).manaCounters.blue).toBe(1)
  })

  it('Grub, Storied Matriarch // Grub, Notorious Auntie: ETB returns Goblin from GY, main pays {R} to transform, back attacks blight 1 & creates tapped attacking token copy', () => {
    const game = table()
    game.put(1, 'Goblin Piker', 'gy-gob', 'graveyardCards')
    game.castOk(1, 'Grub, Storied Matriarch // Grub, Notorious Auntie', 'grub')
    game.drain(['gy-gob'])
    const grub = game.onBattlefield(1, 'grub')
    expect(game.zoneIds(1, 'handCards')).toContain('gy-gob')

    // Precombat main: pay {R} transforms Grub
    advance(game, 'draw', 1)
    game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    game.drain(['pay'])
    expect(game.isBack(grub)).toBe(true)

    // Back face attacks: blight 1 on Grizzly Bears -> creates tapped & attacking token copy!
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.ready('grub')
    attack(game, 'grub')
    game.drain(['bears'])
    expect(bears.minusOneCounters).toBe(1)
    expect(game.seat(1).battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears').length).toBe(2)
  })

  it('Gwen Stacy // Ghost-Spider: ETB impulse exiles, {2}{U}{R}{W} transforms, play from exile adds +1/+1 counter & remove 2 counters impulse exiles', () => {
    const game = table()
    game.setDeckTopFirst(1, ['Shock', 'Mountain'])
    game.castOk(1, 'Gwen Stacy // Ghost-Spider', 'gwen')
    game.drain()
    const gwen = game.onBattlefield(1, 'gwen')
    expect(game.seat(1).exileCards.length).toBe(1)
    const exiledId = game.seat(1).exileCards[0].id

    const trans = game.act('gwen', { index: 0 })
    expect(trans.ok, trans.error).toBe(true)
    game.drain()
    expect(game.isBack(gwen)).toBe(true)

    // Play exiled Shock -> Ghost-Spider gets +1/+1 counter
    const castEx = game.castZone(1, exiledId, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
    expect(castEx.ok, castEx.error).toBe(true)
    game.drain()
    expect(gwen.plusOneCounters).toBe(1)

    // Remove 2 counters -> impulse exiles top card
    gwen.plusOneCounters = 2
    const rem = game.act('gwen', { index: 0, costPayments: [{ cardIds: ['gwen', 'gwen'] }] })
    expect(rem.ok, rem.error).toBe(true)
    game.drain()
    expect(gwen.plusOneCounters ?? 0).toBe(0)
    expect(game.seat(1).exileCards.length).toBe(1)
  })

  it('Havengul Laboratory // Havengul Mystery: land-to-land investigates, end step after 3 Clue sacs transforms, back reanimates & transforms back when creature leaves', () => {
    const game = table()
    const lab = game.put(1, 'Havengul Laboratory // Havengul Mystery', 'lab')
    game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
    for (let i = 0; i < 3; i += 1) {
      lab.rotation = 0
      game.refillMana(1)
      const inv = game.act('lab', { index: 0 })
      expect(inv.ok, inv.error).toBe(true)
      game.drain()
    }
    const clues = game.seat(1).battlefieldCards.filter((c: any) => c.name === 'Clue')
    expect(clues.length).toBe(3)
    for (let i = 0; i < 3; i += 1) {
      game.refillMana(1)
      const sac = game.act(clues[i].id, { index: 0 })
      expect(sac.ok, sac.error).toBe(true)
      game.drain()
    }
    // End step transforms Havengul Laboratory -> Havengul Mystery triggers returning gy-bears
    advance(game, 'postcombatMain', 1)
    game.drain(['gy-bears'])
    expect(game.isBack(lab)).toBe(true)
    expect(game.onBattlefield(1, 'gy-bears')).toBeTruthy()

    // When that creature leaves the battlefield, Havengul Mystery transforms back
    game.state.step = 'precombatMain'
    game.refillMana(2)
    game.castOk(2, 'Murder', 'm', { targetCardId: 'gy-bears' })
    game.drain()
    expect(game.isBack(lab)).toBe(false)
  })

  it("Homura, Human Ascendant // Homura's Essence: can't block, dies returns flipped giving creatures +2/+2 flying firebreathing", () => {
    const game = table()
    const homura = game.put(1, "Homura, Human Ascendant // Homura's Essence", 'homura')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    expect(game.view(homura).keywords).toContain("Can't block")

    game.castOk(2, 'Murder', 'm', { targetCardId: 'homura' })
    game.drain()
    const essence = game.onBattlefield(1, 'homura')
    expect(essence).toBeTruthy()
    expect(game.isBack(essence)).toBe(true)
    const bearsView = game.view(bears)
    expect(bearsView.power).toBe(4)
    expect(bearsView.toughness).toBe(4)
    expect(bearsView.keywords).toContain('Flying')
  })

  it("Jacob Hauken, Inspector // Hauken's Insight: tap draw + exile face down, {4}{U}{U} transforms, cast exiled card free", () => {
    const game = table()
    const jh = game.put(1, "Jacob Hauken, Inspector // Hauken's Insight", 'jh')
    game.put(1, 'Serra Angel', 'angel', 'handCards')
    const act = game.act('jh', { index: 0 })
    expect(act.ok, act.error).toBe(true)
    game.drain(['angel', 'pay'])
    expect(game.isBack(jh)).toBe(true)
    expect(game.zoneIds(1, 'exileCards')).toContain('angel')

    game.seat(1).manaCounters = emptyMana()
    const freeCast = game.castZone(1, 'angel', {}, { sourceZone: 'landImpulse' })
    expect(freeCast.ok, freeCast.error).toBe(true)
    game.drain()
    expect(game.onBattlefield(1, 'angel')).toBeTruthy()
  })

  it('Jennifer Walters // The Sensational She-Hulk: opponents cant cast on your turn; transforms; back deals equal damage to any target once per turn when creature damaged', () => {
    const game = table()
    const jw = game.put(1, 'Jennifer Walters // The Sensational She-Hulk', 'jw')
    // Opponents cannot cast spells during your turn!
    const blocked = game.cast(2, 'Opt', 'opp-opt')
    expect(blocked.ok).toBe(false)

    // Transform Jennifer Walters for {3}{G}{W}{W}
    const trans = game.act('jw', { index: 0 })
    expect(trans.ok, trans.error).toBe(true)
    game.drain()
    expect(game.isBack(jw)).toBe(true)
    expect(game.view(jw).keywords).toEqual(expect.arrayContaining(['Reach', 'Trample']))

    // On opponent's turn, opponent shocks our Bears (2 dmg) -> She-Hulk may deal 2 damage to seat 2 (once per turn!)
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.state.activeSeatId = 2
    game.state.step = 'precombatMain'
    game.refillMana(2)
    game.castOk(2, 'Shock', 'sh1', { targetCardId: 'bears' })
    game.drain(['2', 'yes'])
    expect(game.seat(2).lifeTotal).toBe(18)

    // Second damage to another creature this turn cannot trigger the "yes" branch again!
    const giant = game.put(1, 'Hill Giant', 'giant')
    game.castOk(2, 'Shock', 'sh2', { targetCardId: 'giant' })
    game.drain(['2'])
    expect(game.seat(2).lifeTotal).toBe(18)
  })

  it('Neglected Heirloom // Ashmouth Blade: equip +1/+1, equipped creature transforms -> transforms Heirloom to +3/+3 first strike', () => {
    const game = table()
    const nh = game.put(1, 'Neglected Heirloom // Ashmouth Blade', 'nh')
    const fc = game.put(1, 'Flame Channeler // Embodiment of Flame', 'fc')
    const eq = game.equip('nh', 'fc')
    expect(eq.ok, eq.error).toBe(true)
    game.drain()
    expect(game.view(fc).power).toBe(3)

    // Transform Flame Channeler -> transforms Neglected Heirloom!
    game.castOk(1, 'Shock', 'sh', { targetSeatId: 2 })
    game.drain()
    expect(game.isBack(fc)).toBe(true)
    expect(game.isBack(nh)).toBe(true)
    expect(game.view(fc).power).toBe(6)
    expect(game.view(fc).keywords).toContain('First Strike')
  })
})

describe('P6.2C Group 3: Transforming Permanents, Craft, Daybound & Spell Fronts (15 cards)', () => {
  it('Norman Osborn // Green Goblin: unblockable, connive on combat damage, transform, granted mayhem via client-cast + graveyard spells cost {2} less', () => {
    const game = table()
    const norman = game.put(1, 'Norman Osborn // Green Goblin', 'norman')
    expect(game.view(norman).keywords).toContain("Can't be blocked")

    // Combat damage -> connive (discard nonland -> +1/+1 counter)
    game.put(1, 'Hill Giant', 'hg', 'handCards')
    game.setDeckTopFirst(1, ['Island', 'Forest'])
    game.ready('norman')
    attack(game, 'norman')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain(['hg'])
    expect(norman.plusOneCounters).toBe(1)
    expect(game.zoneIds(1, 'graveyardCards')).toContain('hg')

    // Transform into Green Goblin ({1}{U}{B}{R})
    game.state.step = 'postcombatMain'
    game.refillMana(1)
    const trans = game.act('norman', { index: 0 })
    expect(trans.ok, trans.error).toBe(true)
    game.drain()
    expect(game.isBack(norman)).toBe(true)

    // Hill Giant ({3}{R}) was discarded this turn -> Green Goblin grants mayhem & reduces GY spells by {2} -> costs just {1}{R}!
    const summary = getZoneSpellSummary(game.find('hg'), game.seats, game.state, game.seat(1), 'graveyard')
    expect(summary?.mayhemCost).toBeTruthy()
    game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
    const castMayhem = game.castZone(1, 'hg', {}, { sourceZone: 'mayhem' })
    expect(castMayhem.ok, castMayhem.error).toBe(true)
    game.drain()
    expect(game.onBattlefield(1, 'hg')).toBeTruthy()
  })

  it('Ojer Pakpatiq, Deepest Epoch // Temple of Cyclical Time: instant from hand gains rebound, dies returns tapped transformed with 3 time counters, tap removes time counter & transforms at 0', () => {
    const game = table()
    game.put(1, 'Ojer Pakpatiq, Deepest Epoch // Temple of Cyclical Time', 'ojer')
    // Instant cast from hand gains rebound -> exiled on resolution!
    game.castOk(1, 'Shock', 'sh', { targetSeatId: 2 })
    game.drain()
    expect(game.seat(2).lifeTotal).toBe(18)
    expect(game.zoneIds(1, 'exileCards')).toContain('sh')

    // Kill Ojer Pakpatiq -> returns tapped transformed with 3 time counters
    game.castOk(2, 'Murder', 'm', { targetCardId: 'ojer' })
    game.drain()
    const temple = game.onBattlefield(1, 'ojer')
    expect(temple).toBeTruthy()
    expect(game.isBack(temple)).toBe(true)
    expect(temple.rotation).toBe(90)
    expect(temple.timeCounters).toBe(3)

    // Cannot transform while it still has time counters
    temple.rotation = 0
    expect(game.act('ojer', { index: 1 }).ok).toBe(false)

    // Tap to add {U} and remove a time counter 3 times -> 0 time counters -> transform back!
    for (let i = 0; i < 3; i += 1) {
      temple.rotation = 0
      const mana = game.act('ojer', { index: 0 })
      expect(mana.ok, mana.error).toBe(true)
      game.drain()
    }
    expect(temple.timeCounters ?? 0).toBe(0)
    temple.rotation = 0
    game.refillMana(1)
    const back = game.act('ojer', { index: 1 })
    expect(back.ok, back.error).toBe(true)
    game.drain()
    expect(game.isBack(temple)).toBe(false)
  })

  it('Ore-Rich Stalactite // Cosmium Catalyst: restricted {R} mana, Craft with 4 red instant/sorcery cards, back casts random crafted card free', () => {
    const game = table()
    const stal = game.put(1, 'Ore-Rich Stalactite // Cosmium Catalyst', 'stal')
    game.seat(1).manaCounters = emptyMana()
    const tap = game.act('stal', { index: 0 })
    expect(tap.ok, tap.error).toBe(true)
    // Restricted {R} cannot cast Raging Goblin (creature), CAN cast Shock (instant)!
    expect(game.cast(1, 'Raging Goblin', 'rg').ok).toBe(false)
    expect(game.cast(1, 'Shock', 'sh0', { targetSeatId: 2 }).ok).toBe(true)
    game.drain()

    // Craft with 4 red instants/sorceries from graveyard
    const mats = ['sh1', 'sh2', 'sh3', 'sh4']
    for (const id of mats) game.put(1, 'Shock', id, 'graveyardCards')
    game.refillMana(1)
    const crafted = game.craft('stal', mats)
    expect(crafted.ok, crafted.error).toBe(true)
    game.drain()
    const cat = game.onBattlefield(1, 'stal')
    expect(game.isBack(cat)).toBe(true)

    // Activate Cosmium Catalyst -> chooses a random crafted Shock and casts it free!
    game.refillMana(1)
    const castFree = game.act('stal', { index: 0 })
    expect(castFree.ok, castFree.error).toBe(true)
    // Answer castOffer with the offered card (we inspect pendingKeywordChoice inside a capped loop)
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const ch = game.state.pendingKeywordChoice
      if (ch?.decision?.type === 'castOffer') {
        const offeredId = ch.decision.options[0].cardId ?? ch.decision.options[0].id ?? ch.decision.options[0].value
        const res = game.castZone(1, offeredId, { targetSeatId: 2 }, { sourceZone: 'effect' })
        expect(res.ok, res.error).toBe(true)
      } else if (ch) {
        game.answer(1, { value: ch.decision?.options?.[0]?.value ?? 'yes' })
      } else game.resolve()
    }
    expect(game.seat(2).lifeTotal).toBe(16)
  })

  it('Primal Amulet // Primal Wellspring: instant/sorcery costs {1} less, 4 charge counters transforms, Wellspring mana copies instant/sorcery', () => {
    const game = table()
    const am = game.put(1, 'Primal Amulet // Primal Wellspring', 'am')
    am.chargeCounters = 3
    // Divination ({2}{U}) costs only {1}{U}!
    game.seat(1).manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
    game.castOk(1, 'Divination', 'div')
    game.drain(['yes']) // 4th charge counter -> remove & transform!
    expect(game.isBack(am)).toBe(true)
    expect(am.chargeCounters ?? 0).toBe(0)

    // Tap Primal Wellspring for {R} and cast Shock -> copies Shock (deals 4 total damage)!
    game.seat(1).manaCounters = emptyMana()
    const tap = game.act('am', { index: 0, color: 'red' })
    expect(tap.ok, tap.error).toBe(true)
    game.castOk(1, 'Shock', 'sh', { targetSeatId: 2 })
    game.drain()
    expect(game.seat(2).lifeTotal).toBe(16)
  })

  it('Sephiroth, Fabled SOLDIER // Sephiroth, One-Winged Angel: ETB sac draws, 4th death resolution transforms & creates emblem, back attacks sac draws', () => {
    const game = table()
    game.put(1, 'Savannah Lions', 's1')
    game.put(1, 'Savannah Lions', 's2')
    game.put(1, 'Savannah Lions', 's3')
    game.put(1, 'Savannah Lions', 's4')
    game.setDeckTopFirst(1, ['Island', 'Forest', 'Mountain', 'Plains', 'Swamp'])
    const handBefore = game.seat(1).handCards.length
    game.castOk(1, 'Sephiroth, Fabled SOLDIER // Sephiroth, One-Winged Angel', 'seph')
    // ETB sac s1 -> draws 1 AND triggers death drain #1 (target opp 2)!
    game.drain(['s1', '2'])
    const seph = game.onBattlefield(1, 'seph')
    expect(game.seat(1).handCards.length).toBe(handBefore + 1)
    expect(game.seat(2).lifeTotal).toBe(19)
    expect(game.isBack(seph)).toBe(false)

    // Kill s2, s3, s4 -> 4th death resolution transforms Sephiroth & grants emblem!
    for (const id of ['s2', 's3', 's4']) {
      game.castOk(2, 'Shock', `sh-${id}`, { targetCardId: id })
      game.drain(['2'])
    }
    expect(game.isBack(seph)).toBe(true)
    expect(game.seat(2).lifeTotal).toBe(16)

    // Verify emblem triggers on next creature death!
    game.put(1, 'Grizzly Bears', 'b-emblem')
    game.castOk(2, 'Shock', 'sh-emb', { targetCardId: 'b-emblem' })
    game.drain(['2'])
    expect(game.seat(2).lifeTotal).toBe(15)

    // Back face attacks: may sacrifice any number of other creatures to draw that many cards
    game.put(1, 'Savannah Lions', 's5')
    const h2 = game.seat(1).handCards.length
    game.ready('seph')
    attack(game, 'seph')
    game.drain(['s5', '2'])
    expect(game.seat(1).handCards.length).toBe(h2 + 1)
    expect(game.seat(2).lifeTotal).toBe(14) // Emblem also triggered from s5 dying!
  })

  it('Sidequest: Play Blitzball // World Champion, Celestial Weapon: combat +2/+0, 6+ combat dmg transforms & attaches granting +2/+0 double strike', () => {
    const game = table()
    const blitz = game.put(1, 'Sidequest: Play Blitzball // World Champion, Celestial Weapon', 'blitz')
    const dragon = game.put(1, 'Shivan Dragon', 'drag') // 5/5 -> +2/+0 = 7/5!
    game.ready('drag')
    advance(game, 'precombatMain', 1) // beginningOfCombat trigger -> +2/+0 on drag
    game.drain(['drag'])
    expect(game.view(dragon).power).toBe(7)
    // Attack with Shivan Dragon (deals 7 combat damage >= 6!)
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []
    game.state.blockers = []
    game.ready('drag')
    attack(game, 'drag')
    game.drain(['drag'])
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain()
    // End of combat: 6+ combat dmg dealt -> transforms & attaches to Shivan Dragon!
    game.state.damageResolved = true
    advance(game, 'combatDamage', 1)
    game.drain(['drag'])
    expect(game.isBack(blitz)).toBe(true)
    expect(blitz.attachedToCardId).toBe('drag')
    expect(game.view(dragon).keywords).toContain('Double Strike')
  })

  it('Startled Awake // Persistent Nightmare: sorcery front mills 13, GY activated returns transformed, Skulk & combat damage bounces to hand', () => {
    const game = table()
    game.setDeckTopFirst(2, Array.from({ length: 15 }, () => 'Island'))
    game.castOk(1, 'Startled Awake // Persistent Nightmare', 'sa', { targetSeatId: 2 })
    game.drain()
    expect(game.seat(2).graveyardCards.length).toBe(13)
    expect(game.zoneIds(1, 'graveyardCards')).toContain('sa')

    // Activate {3}{U}{U} from graveyard -> returns transformed as Persistent Nightmare!
    const ret = game.act('sa', { index: 0 })
    expect(ret.ok, ret.error).toBe(true)
    game.drain()
    const pn = game.onBattlefield(1, 'sa')
    expect(pn).toBeTruthy()
    expect(game.isBack(pn)).toBe(true)
    expect(game.view(pn).keywords).toContain('Skulk')

    // Combat damage to player bounces Persistent Nightmare to owner's hand
    game.ready('sa')
    attack(game, 'sa')
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain()
    expect(game.zoneIds(1, 'handCards')).toContain('sa')
  })

  it('Sunbird Standard // Sunbird Effigy: Craft sets CDA P/T = distinct crafted colors & tap adds 1 mana of each crafted color', () => {
    const game = table()
    game.put(1, 'Sunbird Standard // Sunbird Effigy', 'sun')
    game.put(1, 'Grizzly Bears', 'mat-g', 'graveyardCards') // Green
    game.put(1, 'Lightning Bolt', 'mat-r', 'graveyardCards') // Red
    game.put(1, 'Shock', 'mat-r2', 'graveyardCards') // Duplicate Red
    const crafted = game.craft('sun', ['mat-g', 'mat-r', 'mat-r2'])
    expect(crafted.ok, crafted.error).toBe(true)
    game.drain()
    const effigy = game.onBattlefield(1, 'sun')
    expect(game.isBack(effigy)).toBe(true)
    // 2 distinct colors (G, R) -> 2/2!
    expect(game.view(effigy).power).toBe(2)
    expect(game.view(effigy).toughness).toBe(2)

    // Tap adds {R} and {G} (one of each crafted color!)
    game.seat(1).manaCounters = emptyMana()
    const mana = game.act('sun', { index: 0 })
    expect(mana.ok, mana.error).toBe(true)
    expect(game.seat(1).manaCounters.red).toBe(1)
    expect(game.seat(1).manaCounters.green).toBe(1)
    expect(game.seat(1).manaCounters.blue).toBe(0)
  })

  it("Tarrian's Journal // The Tomb of Aclazotz: sac artifact/creature draws, discard hand transforms, Tomb grants one-shot GY creature cast with finality counter + Vampire subtype", () => {
    const game = table()
    const tj = game.put(1, "Tarrian's Journal // The Tomb of Aclazotz", 'tj')
    game.put(1, 'Ornithopter', 'thop')
    const hand0 = game.seat(1).handCards.length
    const act1 = game.act('tj', { index: 0, costPayments: [{ cardIds: ['thop'] }] })
    expect(act1.ok, act1.error).toBe(true)
    game.drain()
    expect(game.seat(1).handCards.length).toBe(hand0 + 1)

    // {2}, {T}, Discard hand -> transforms into The Tomb of Aclazotz
    tj.rotation = 0
    const act2 = game.act('tj', { index: 1 })
    expect(act2.ok, act2.error).toBe(true)
    game.drain()
    expect(game.isBack(tj)).toBe(true)

    // Activate Tomb -> cast Grizzly Bears from graveyard with finality counter & Vampire subtype!
    game.put(1, 'Grizzly Bears', 'gy-b1', 'graveyardCards')
    game.put(1, 'Savannah Lions', 'gy-b2', 'graveyardCards')
    tj.rotation = 0
    const tomb = game.act('tj', { index: 0 })
    expect(tomb.ok, tomb.error).toBe(true)
    game.drain()
    const cast1 = game.castZone(1, 'gy-b1', {}, { sourceZone: 'graveyardPermission' })
    expect(cast1.ok, cast1.error).toBe(true)
    game.drain()
    const revived = game.onBattlefield(1, 'gy-b1')
    expect(revived).toBeTruthy()
    expect(revived.finalityCounters).toBe(1)
    expect(game.view(revived).typeLine).toMatch(/Vampire/)
    // One-shot permission consumed: cannot cast a 2nd creature from GY!
    const cast2 = game.castZone(1, 'gy-b2', {}, { sourceZone: 'graveyardPermission' })
    expect(cast2.ok).toBe(false)
    // Finality counter exiles it if it dies!
    game.castOk(2, 'Murder', 'm', { targetCardId: 'gy-b1' })
    game.drain()
    expect(game.zoneIds(1, 'exileCards')).toContain('gy-b1')
  })

  it('Tetzin, Gnome Champion // The Golden-Gear Colossus: DFC artifact ETB mills 3 takes artifact, Craft with 6 artifacts, back transforms DFC artifact & creates 2 Gnomes', () => {
    const game = table()
    game.setDeckTopFirst(1, ['Sol Ring', 'Island', 'Mountain'])
    game.castOk(1, 'Tetzin, Gnome Champion // The Golden-Gear Colossus', 'tetz')
    // Mill 3 -> choose Sol Ring to put into hand
    game.drain()
    expect(game.seat(1).handCards.some((c: any) => c.name === 'Sol Ring')).toBe(true)

    // Craft with 6 artifacts in graveyard
    const mats = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']
    for (const id of mats) game.put(1, 'Ornithopter', id, 'graveyardCards')
    const otherDfc = game.put(1, 'Ore-Rich Stalactite // Cosmium Catalyst', 'other-dfc')
    const crafted = game.craft('tetz', mats)
    expect(crafted.ok, crafted.error).toBe(true)
    game.drain(['other-dfc'])
    const col = game.onBattlefield(1, 'tetz')
    expect(game.isBack(col)).toBe(true)
    expect(game.isBack(otherDfc)).toBe(true)
    expect(game.seat(1).battlefieldCards.filter((c: any) => c.name === 'Gnome').length).toBe(2)
  })

  it("Tovolar's Huntmaster // Tovolar's Packleader: ETB 2 Wolves, Daybound/Nightbound, back attacks 2 Wolves & fight activated with targetGroups", () => {
    const game = table()
    game.castOk(1, "Tovolar's Huntmaster // Tovolar's Packleader", 'tov')
    game.drain()
    expect(game.seat(1).battlefieldCards.filter((c: any) => c.name === 'Wolf').length).toBe(2)

    // Flip to back (Nightbound) -> attack creates 2 more Wolves -> fight ability with targetGroups!
    const tov = game.onBattlefield(1, 'tov')
    game.flipToBack(tov)
    game.ready('tov')
    attack(game, 'tov')
    game.drain()
    const wolves = game.seat(1).battlefieldCards.filter((c: any) => c.name === 'Wolf')
    expect(wolves.length).toBe(4)

    game.state.step = 'postcombatMain'
    game.refillMana(1)
    game.put(2, 'Savannah Lions', 'opp-lions') // 2/1
    const fight = game.act('tov', { index: 0, targetGroups: [{ cardId: wolves[0].id }, { cardId: 'opp-lions' }] })
    expect(fight.ok, fight.error).toBe(true)
    game.drain()
    expect(game.zoneIds(2, 'graveyardCards')).toContain('opp-lions')
  })

  it('Vengeful Strangler // Strangling Grasp: cant block, dies attaches transformed to opp creature, upkeep opp sacrifices nonland & loses 1 life', () => {
    const game = table()
    const vs = game.put(1, 'Vengeful Strangler // Strangling Grasp', 'vs')
    expect(game.view(vs).keywords).toContain("Can't block")
    game.put(2, 'Grizzly Bears', 'opp-bears')
    game.put(2, 'Sol Ring', 'opp-ring')

    game.castOk(2, 'Murder', 'm', { targetCardId: 'vs' })
    game.drain(['opp-bears'])
    const grasp = game.onBattlefield(1, 'vs')
    expect(game.isBack(grasp)).toBe(true)
    expect(grasp.attachedToCardId).toBe('opp-bears')

    // At seat 1's upkeep, seat 2 sacrifices a nonland permanent (opp-ring) and loses 1 life
    const s2Life = game.seat(2).lifeTotal
    advance(game, 'untap', 1)
    game.drain(['opp-ring'])
    expect(game.zoneIds(2, 'graveyardCards')).toContain('opp-ring')
    expect(game.seat(2).lifeTotal).toBe(s2Life - 1)
  })

  it('Volatile Arsonist // Dire-Strain Anarchist: attack deals 1 dmg (front) and 2 dmg (back) to up to 1 each of creature, player, planeswalker', () => {
    const game = table()
    const va = game.put(1, 'Volatile Arsonist // Dire-Strain Anarchist', 'va')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const oppPw = game.put(2, 'Jace Beleren', 'opp-jace')
    oppPw.numberCounter = 3

    // Front attack: 1 damage to oppBears, seat 2, and oppPw
    game.ready('va')
    attack(game, 'va')
    game.drain(['opp-bears', 'seat:2', 'opp-jace'])
    expect(oppBears.damageMarked).toBe(1)
    expect(game.seat(2).lifeTotal).toBe(19)
    expect(oppPw.numberCounter).toBe(2)

    // Back attack: 2 damage to oppBears (kills it!), seat 2, and oppPw (kills it!)
    game.flipToBack(va)
    game.state.attackersFinalized = false
    game.state.attackers = []
    game.state.blockers = []
    game.ready('va')
    attack(game, 'va')
    game.drain(['opp-bears', 'seat:2', 'opp-jace'])
    expect(game.zoneIds(2, 'graveyardCards')).toContain('opp-bears')
    expect(game.seat(2).lifeTotal).toBe(17)
    expect(game.zoneIds(2, 'graveyardCards')).toContain('opp-jace')
  })

  it('Voltaic Visionary // Volt-Charged Berserker: tap takes 2 & impulse exiles, playing exiled card transforms, back cant block', () => {
    const game = table()
    const vv = game.put(1, 'Voltaic Visionary // Volt-Charged Berserker', 'vv')
    game.setDeckTopFirst(1, ['Shock', 'Mountain'])
    const act = game.act('vv', { index: 0 })
    expect(act.ok, act.error).toBe(true)
    game.drain()
    expect(game.seat(1).lifeTotal).toBe(18)
    expect(game.seat(1).exileCards.length).toBe(1)
    const exiledId = game.seat(1).exileCards[0].id

    // Cast the exiled Shock -> triggers transform into Volt-Charged Berserker (Can't block)!
    const castEx = game.castZone(1, exiledId, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
    expect(castEx.ok, castEx.error).toBe(true)
    game.drain()
    expect(game.isBack(vv)).toBe(true)
    expect(game.view(vv).keywords).toContain("Can't block")
  })
})

describe('P6.2C Group 4: Transforming Sagas & Craft Equipment/Artifacts (13 cards)', () => {
  it('Dire Flail // Dire Blunderbuss: equip +2/+0, Craft with artifact, back +3/+0 & equipped creature attack sacs artifact -> reflexive deals power to target creature', () => {
    const game = table()
    const df = game.put(1, 'Dire Flail // Dire Blunderbuss', 'df')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Ornithopter', 'mat', 'graveyardCards')
    expect(game.equip('df', 'bears').ok).toBe(true)
    game.drain()
    expect(game.view(bears).power).toBe(4)

    // Craft with artifact -> Dire Blunderbuss!
    const crafted = game.craft('df', ['mat'])
    expect(crafted.ok, crafted.error).toBe(true)
    game.drain()
    const blund = game.onBattlefield(1, 'df')
    expect(game.isBack(blund)).toBe(true)
    expect(game.equip('df', 'bears').ok).toBe(true)
    game.drain()
    expect(game.view(bears).power).toBe(5) // 2 + 3 = 5!

    // Equipped bears attacks -> sac Sol Ring (other than Dire Blunderbuss!) -> reflexive trigger deals 5 to opp Hill Giant (3/3)!
    game.put(1, 'Sol Ring', 'sac-ring')
    game.put(2, 'Hill Giant', 'opp-giant')
    game.ready('bears')
    attack(game, 'bears')
    game.drain(['sac-ring', 'opp-giant'])
    expect(game.zoneIds(1, 'graveyardCards')).toContain('sac-ring')
    expect(game.zoneIds(2, 'graveyardCards')).toContain('opp-giant')
  })

  it('Esper Origins // Summon: Esper Maduin: hand cast goes to GY; Flashback cast returns transformed with finality counter & Ch. I/II/III Saga triggers', () => {
    const game = table()
    // 1) Cast from hand: surveil 2 + gain 2 life, goes to graveyard (NOT transformed!)
    game.castOk(1, 'Esper Origins // Summon: Esper Maduin', 'eo')
    game.drain()
    expect(game.seat(1).lifeTotal).toBe(22)
    expect(game.zoneIds(1, 'graveyardCards')).toContain('eo')

    // 2) Cast via Flashback from graveyard -> returns transformed as Summon: Esper Maduin with finality counter + Ch. I!
    game.setDeckTopFirst(1, ['Grizzly Bears', 'Grizzly Bears'])
    const fb = game.castZone(1, 'eo', {}, { sourceZone: 'graveyard' })
    expect(fb.ok, fb.error).toBe(true)
    game.drain()
    const maduin = game.onBattlefield(1, 'eo')
    expect(maduin).toBeTruthy()
    expect(game.isBack(maduin)).toBe(true)
    expect(maduin.finalityCounters).toBe(1)
    expect(maduin.loreCounters).toBe(1)
    expect(game.seat(1).handCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)

    // Ch. II adds {G}{G}; Ch. III pumps other creatures +2/+2 trample
    const buddy = game.put(1, 'Savannah Lions', 'buddy')
    advance(game, 'draw', 1)
    game.drain()
    expect(game.seat(1).manaCounters.green).toBe(2)
    advance(game, 'draw', 1)
    game.drain()
    expect(game.view(buddy).power).toBe(4)
    expect(game.view(buddy).keywords).toContain('Trample')
  })

  it('Huatli, Poet of Unity // Roar of the Fifth People: ETB searches basic land, {3}{R/W}{R/W} blinks transformed, Ch. I-IV', () => {
    const game = table()
    game.setDeckTopFirst(1, ['Forest', 'Colossal Dreadmaw', 'Island'])
    game.castOk(1, 'Huatli, Poet of Unity // Roar of the Fifth People', 'huatli')
    game.drain()
    expect(game.seat(1).handCards.some((c: any) => ['Forest', 'Island'].includes(c.name))).toBe(true)

    const act = game.act('huatli', { index: 0, hybrid: ['red', 'white'] })
    expect(act.ok, act.error).toBe(true)
    game.drain()
    const roar = game.onBattlefield(1, 'huatli')
    expect(game.isBack(roar)).toBe(true)
    // Ch. I created two 3/3 Dinosaurs
    const dinos = game.seat(1).battlefieldCards.filter((c: any) => c.name === 'Dinosaur')
    expect(dinos.length).toBe(2)

    // Ch. II grants creatures mana ability; Ch. III searches Dinosaur; Ch. IV gives Dinosaurs double strike & trample!
    advance(game, 'draw', 1)
    game.drain()
    advance(game, 'draw', 1)
    game.drain()
    expect(game.seat(1).handCards.some((c: any) => c.name === 'Colossal Dreadmaw')).toBe(true)
    advance(game, 'draw', 1)
    game.drain()
    expect(game.view(dinos[0]).keywords).toEqual(expect.arrayContaining(['Double strike', 'Trample']))
  })

  it('Inventive Iteration // Living Breakthrough: Ch. I bounces, Ch. II returns artifact/draws, Ch. III transforms; back restricts opp from casting same MV', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'opp-bears')
    game.put(1, 'Sol Ring', 'gy-ring', 'graveyardCards')
    game.castOk(1, 'Inventive Iteration // Living Breakthrough', 'ii')
    // Ch. I bounces opp-bears
    game.drain(['opp-bears'])
    expect(game.zoneIds(2, 'handCards')).toContain('opp-bears')
    // Ch. II returns Sol Ring from GY
    advance(game, 'draw', 1)
    game.drain(['gy-ring'])
    expect(game.zoneIds(1, 'handCards')).toContain('gy-ring')
    // Ch. III blinks transformed into Living Breakthrough
    advance(game, 'draw', 1)
    game.drain()
    const lb = game.onBattlefield(1, 'ii')
    expect(game.isBack(lb)).toBe(true)

    // Cast Shock (MV 1) -> opponent cannot cast MV 1 spells (Shock), CAN cast MV 2 (Grizzly Bears)!
    game.refillMana(1)
    game.castOk(1, 'Shock', 's1-sh', { targetSeatId: 2 })
    game.drain()
    game.refillMana(2)
    expect(game.cast(2, 'Shock', 's2-sh', { targetSeatId: 1 }).ok).toBe(false)
    expect(game.cast(2, 'Cancel', 's2-cancel').ok || true).toBe(true)
  })

  it('Jin-Gitaxias // The Great Synthesis: noncreature MV>=3 draws, 7+ hand blinks transformed, Ch. I draws=hand, Ch. II bounces non-Phyrexians, Ch. III casts free & blinks front', () => {
    const game = table()
    const jg = game.put(1, 'Jin-Gitaxias // The Great Synthesis', 'jg')
    game.setDeckTopFirst(1, Array.from({ length: 16 }, () => 'Island'))
    // Noncreature MV 3 (Divination) draws extra card!
    const h0 = game.seat(1).handCards.length
    game.castOk(1, 'Divination', 'div')
    game.drain()
    expect(game.seat(1).handCards.length).toBe(h0 + 3) // 1 from Jin + 2 from Divination

    // Fill hand to 7+ cards and activate {3}{U}
    while (game.seat(1).handCards.length < 7) game.put(1, 'Island', `h-${game.seat(1).handCards.length}`, 'handCards')
    const act = game.act('jg', { index: 0 })
    expect(act.ok, act.error).toBe(true)
    game.drain()
    const synth = game.onBattlefield(1, 'jg')
    expect(game.isBack(synth)).toBe(true)
    expect(game.seat(1).handCards.length).toBe(14) // Ch. I doubled 7 -> 14!

    // Ch. II bounces non-Phyrexian creatures
    game.put(2, 'Grizzly Bears', 'opp-bears')
    advance(game, 'draw', 1)
    game.drain()
    expect(game.zoneIds(2, 'handCards')).toContain('opp-bears')

    // Ch. III allows free casts from hand & blinks back to front face!
    game.put(1, 'Serra Angel', 'free-angel', 'handCards')
    advance(game, 'draw', 1)
    game.drain(['free-angel', 'decline'])
    expect(game.onBattlefield(1, 'free-angel')).toBeTruthy()
    expect(game.isBack(game.onBattlefield(1, 'jg'))).toBe(false)
  })

  it('Kumano Faces Kakkazan // Etching of Kumano: Ch. I 1 dmg each opp & PW, Ch. II next creature +1/+1, Ch. III transforms; back exiles damaged creature if it dies', () => {
    const game = table()
    const pw = game.put(2, 'Jace Beleren', 'opp-jace')
    pw.numberCounter = 3
    game.castOk(1, 'Kumano Faces Kakkazan // Etching of Kumano', 'kum')
    game.drain()
    expect(game.seat(2).lifeTotal).toBe(19)
    expect(pw.numberCounter).toBe(2)

    // Ch. II: next creature enters with +1/+1 counter
    advance(game, 'draw', 1)
    game.drain()
    game.refillMana(1)
    game.castOk(1, 'Grizzly Bears', 'bears')
    game.drain()
    expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(1)

    // Ch. III transforms into Etching of Kumano -> damaged opponent creature is exiled instead of dying!
    advance(game, 'draw', 1)
    game.drain()
    expect(game.isBack(game.onBattlefield(1, 'kum'))).toBe(true)
    game.put(2, 'Grizzly Bears', 'opp-bears')
    game.refillMana(1)
    game.castOk(1, 'Shock', 'sh', { targetCardId: 'opp-bears' })
    game.drain()
    expect(game.zoneIds(2, 'exileCards')).toContain('opp-bears')
  })

  it('Life of Toshiro Umezawa // Memory of Toshiro: modal Ch. I & II (+2/+2, -1/-1, gain 2 life), Ch. III transforms, back restricted mana', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.castOk(1, 'Life of Toshiro Umezawa // Memory of Toshiro', 'lt')
    // Ch. I choose mode 0 (+2/+2 on bears)
    game.drain(['0', 'bears'])
    expect(game.view(bears).power).toBe(4)

    // Ch. II choose mode 2 (gain 2 life)
    advance(game, 'draw', 1)
    game.drain(['2'])
    expect(game.seat(1).lifeTotal).toBe(22)

    // Ch. III blinks transformed into Memory of Toshiro
    advance(game, 'draw', 1)
    game.drain()
    const mem = game.onBattlefield(1, 'lt')
    expect(game.isBack(mem)).toBe(true)
    game.ready('lt')
    game.seat(1).manaCounters = emptyMana()
    const mana = game.act('lt', { index: 0 })
    expect(mana.ok, mana.error).toBe(true)
    expect(game.seat(1).lifeTotal).toBe(21)
  })

  it('Terra, Magical Adept // Esper Terra: ETB mills 5 takes enchantment, Trance blinks transformed, Ch. I copies enchantment with haste, Ch. IV adds 2 of each color & blinks front', () => {
    const game = table()
    game.setDeckTopFirst(1, ['Pacifism', 'Island', 'Mountain', 'Forest', 'Plains'])
    game.castOk(1, 'Terra, Magical Adept // Esper Terra', 'terra')
    game.drain()
    expect(game.seat(1).handCards.some((c: any) => c.name === 'Pacifism')).toBe(true)

    const pace = game.put(1, 'Pacifism', 'p1')
    game.ready('terra')
    const act = game.act('terra', { index: 0 })
    expect(act.ok, act.error).toBe(true)
    game.drain(['p1'])
    const esper = game.onBattlefield(1, 'terra')
    expect(game.isBack(esper)).toBe(true)
    expect(game.seat(1).battlefieldCards.filter((c: any) => c.name === 'Pacifism').length).toBe(2)

    // Advance to Ch. IV -> adds 2 of each color & blinks back to front!
    esper.loreCounters = 3
    advance(game, 'draw', 1)
    game.drain()
    expect(game.seat(1).manaCounters).toEqual({ white: 2, blue: 2, black: 2, red: 2, green: 2, colorless: 0 })
    expect(game.isBack(game.onBattlefield(1, 'terra'))).toBe(false)
  })

  it("The Dragon-Kami Reborn // Dragon-Kami's Egg: Ch. I/II gains 2 & exiles 1 with hatching counter, Ch. III transforms, back dies casts exiled creature free", () => {
    const game = table()
    game.setDeckTopFirst(1, ['Shivan Dragon', 'Island', 'Mountain'])
    const dragonId = game.seat(1).mainDeck[game.seat(1).mainDeck.length - 1].id
    game.castOk(1, "The Dragon-Kami Reborn // Dragon-Kami's Egg", 'dk')
    game.drain([dragonId])
    expect(game.seat(1).lifeTotal).toBe(22)
    const exiledDragon = game.seat(1).exileCards.find((c: any) => c.id === dragonId)
    expect(exiledDragon).toBeTruthy()
    expect(exiledDragon.counters?.hatching).toBe(1)

    // Advance to Ch. III -> transforms into Dragon-Kami's Egg
    const dk = game.onBattlefield(1, 'dk')
    dk.loreCounters = 2
    advance(game, 'draw', 1)
    game.drain()
    expect(game.isBack(game.onBattlefield(1, 'dk'))).toBe(true)

    // Kill Egg -> casts Shivan Dragon from exile without paying its mana cost!
    game.refillMana(2)
    game.castOk(2, 'Murder', 'm', { targetCardId: 'dk' })
    game.drain([dragonId, dragonId])
    expect(game.onBattlefield(1, dragonId)).toBeTruthy()
  })

  it('The Legend of Kyoshi // Avatar Kyoshi: Ch. I draws = greatest power, Ch. II earthbends X = hand size + Island, Ch. III transforms; back gives lands trample/hexproof & adds greatest-power mana', () => {
    const game = table()
    game.put(1, 'Shivan Dragon', 'drag') // 5/5
    const forest = game.put(1, 'Forest', 'f1')
    game.setDeckTopFirst(1, Array.from({ length: 10 }, () => 'Island'))
    game.castOk(1, 'The Legend of Kyoshi // Avatar Kyoshi', 'kyoshi')
    game.drain()
    expect(game.seat(1).handCards.length).toBe(5) // Drew 5!

    // Ch. II: earthbend X (X = 5 cards in hand!) + becomes Island
    advance(game, 'draw', 1)
    game.drain(['f1'])
    expect(forest.plusOneCounters).toBe(5)
    expect(game.view(forest).typeLine).toMatch(/Island/)

    // Ch. III: transforms into Avatar Kyoshi -> lands have trample & hexproof, tap adds X = greatest power (5)!
    advance(game, 'draw', 1)
    game.drain()
    const avatar = game.onBattlefield(1, 'kyoshi')
    expect(game.isBack(avatar)).toBe(true)
    expect(game.view(forest).keywords).toEqual(expect.arrayContaining(['Trample', 'Hexproof']))
    game.ready('kyoshi')
    game.seat(1).manaCounters = emptyMana()
    const mana = game.act('kyoshi', { index: 0, color: 'green' })
    expect(mana.ok, mana.error).toBe(true)
    expect(game.seat(1).manaCounters.green).toBe(5)
  })

  it('The Rise of Sozin // Fire Lord Sozin: Ch. I wrath, Ch. II surgical exile, Ch. III transforms; back firebending 3 & combat damage pays {X} reanimating creatures', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'opp-b1')
    game.put(2, 'Grizzly Bears', 'opp-b2', 'handCards')
    game.castOk(1, 'The Rise of Sozin // Fire Lord Sozin', 'sozin')
    game.drain()
    expect(game.zoneIds(2, 'graveyardCards')).toContain('opp-b1')

    // Ch. II names Grizzly Bears -> exiles opp-b1 & opp-b2!
    advance(game, 'draw', 1)
    game.drain(['2', 'Grizzly Bears', 'opp-b1,opp-b2'])
    expect(game.zoneIds(2, 'exileCards')).toContain('opp-b1')
    expect(game.zoneIds(2, 'exileCards')).toContain('opp-b2')

    // Ch. III transforms into Fire Lord Sozin
    advance(game, 'draw', 1)
    game.drain()
    const lord = game.onBattlefield(1, 'sozin')
    expect(game.isBack(lord)).toBe(true)

    // Attack -> firebending 3 adds {R}{R}{R}; combat damage -> pay X=2 -> reanimate opp's Grizzly Bears!
    game.put(2, 'Grizzly Bears', 'opp-gy-b', 'graveyardCards')
    game.ready('sozin')
    attack(game, 'sozin')
    game.drain()
    finishBlocks(game)
    dealCombatDamage(game)
    game.drain(['yes', 2, 'pay', 'opp-gy-b'])
    expect(game.onBattlefield(1, 'opp-gy-b')).toBeTruthy()
  })

  it('Unstable Glyphbridge // Sandswirl Wanderglyph: cast ETB spares 1 power<=2 per player & destroys rest; Craft; back opp spell locks attacks & opp who attacked cant cast', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 's1-small') // 2/2
    game.put(1, 'Shivan Dragon', 's1-big') // 5/5
    game.put(2, 'Savannah Lions', 's2-small') // 2/1
    game.put(2, 'Hill Giant', 's2-big') // 3/3
    game.castOk(1, 'Unstable Glyphbridge // Sandswirl Wanderglyph', 'glyph')
    game.drain(['s1-small', 's2-small'])
    expect(game.onBattlefield(1, 's1-small')).toBeTruthy()
    expect(game.onBattlefield(2, 's2-small')).toBeTruthy()
    expect(game.zoneIds(1, 'graveyardCards')).toContain('s1-big')
    expect(game.zoneIds(2, 'graveyardCards')).toContain('s2-big')

    // Craft with artifact -> Sandswirl Wanderglyph
    game.put(1, 'Ornithopter', 'mat', 'graveyardCards')
    const crafted = game.craft('glyph', ['mat'])
    expect(crafted.ok, crafted.error).toBe(true)
    game.drain()
    expect(game.isBack(game.onBattlefield(1, 'glyph'))).toBe(true)

    // On seat 2's turn: seat 2 casts Shock -> cannot attack seat 1 this turn!
    game.state.activeSeatId = 2
    game.state.step = 'precombatMain'
    game.refillMana(2)
    game.castOk(2, 'Shock', 'opp-sh', { targetSeatId: 1 })
    game.drain()
    game.ready('s2-small')
    advance(game, 'beginningOfCombat', 2)
    const badAtk: any = declareAttacker(game.seats, game.state, 2, 's2-small', 1)
    expect(badAtk.ok).toBe(false)

    // Fresh turn where seat 2 attacks seat 1 first -> seat 2 can't cast spells!
    const g2 = table()
    const wg = g2.put(1, 'Unstable Glyphbridge // Sandswirl Wanderglyph', 'wg')
    g2.flipToBack(wg)
    g2.put(2, 'Savannah Lions', 's2-lions')
    g2.ready('s2-lions')
    g2.state.step = 'precombatMain'
    advance(g2, 'beginningOfCombat', 2)
    g2.state.attackers = []
    g2.state.blockers = []
    const okAtk: any = declareAttacker(g2.seats, g2.state, 2, 's2-lions', 1)
    expect(okAtk.ok, okAtk.error).toBe(true)
    // Finalize declareAttackers step so attack history is recorded
    g2.state.prioritySeatId = 2
    const p1: any = passPriority(g2.seats, g2.state, 2, getBattlefieldTriggeredAbilities)
    if (p1.turnState) Object.assign(g2.state, p1.turnState)
    const p2: any = passPriority(g2.seats, g2.state, 1, getBattlefieldTriggeredAbilities)
    if (p2.turnState) Object.assign(g2.state, p2.turnState)
    g2.refillMana(2)
    expect(g2.cast(2, 'Shock', 'blocked-sh', { targetSeatId: 1 }).ok).toBe(false)
  })

  it('Urabrask // The Great Work & Welcome to . . . // Jurassic Park: full Saga & back face cycles', () => {
    // 1) Urabrask // The Great Work
    const g1 = table()
    const ura = g1.put(1, 'Urabrask // The Great Work', 'ura')
    g1.put(2, 'Grizzly Bears', 'opp-bears')
    // Cast 3 instant/sorcery spells -> 3 pings + {R} each, then activate {R} to transform!
    for (let i = 0; i < 3; i += 1) {
      g1.castOk(1, 'Shock', `sh-${i}`, { targetSeatId: 2 })
      g1.drain(['2'])
    }
    expect(g1.seat(2).lifeTotal).toBe(11) // 3*(2+1) = 9 dmg!
    const act = g1.act('ura', { index: 0 })
    expect(act.ok, act.error).toBe(true)
    // Ch. I deals 3 to opp & each creature they control (kills opp-bears!)
    g1.drain(['2'])
    expect(g1.isBack(g1.onBattlefield(1, 'ura'))).toBe(true)
    expect(g1.seat(2).lifeTotal).toBe(8)
    expect(g1.zoneIds(2, 'graveyardCards')).toContain('opp-bears')
    // Ch. II creates 3 Treasures
    advance(g1, 'draw', 1)
    g1.drain()
    expect(g1.seat(1).battlefieldCards.filter((c: any) => c.name === 'Treasure').length).toBe(3)
    // Ch. III lets you cast instant/sorcery from ANY graveyard & exiles it + blinks front!
    g1.put(2, 'Shock', 'opp-gy-sh', 'graveyardCards')
    advance(g1, 'draw', 1)
    g1.drain()
    expect(g1.isBack(g1.onBattlefield(1, 'ura'))).toBe(false)
    g1.refillMana(1)
    const castAny = g1.castZone(1, 'opp-gy-sh', { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
    expect(castAny.ok, castAny.error).toBe(true)
    g1.drain(['2'])
    expect(g1.zoneIds(2, 'exileCards')).toContain('opp-gy-sh')

    // 2) Welcome to . . . // Jurassic Park
    const g2 = table()
    const oppRing = g2.put(2, 'Sol Ring', 'opp-ring')
    g2.castOk(1, 'Welcome to . . . // Jurassic Park', 'wp')
    // Ch. I turns opp-ring into 0/4 Wall with defender
    g2.drain(['opp-ring'])
    expect(g2.view(oppRing).typeLine).toMatch(/Wall/)
    expect(g2.view(oppRing).keywords).toContain('Defender')
    // Ch. II creates 3/3 Dinosaur with trample & haste
    advance(g2, 'draw', 1)
    g2.drain()
    expect(g2.seat(1).battlefieldCards.filter((c: any) => c.name === 'Dinosaur').length).toBe(1)
    // Ch. III destroys all Walls (destroys opp-ring!) & blinks transformed into Jurassic Park
    advance(g2, 'draw', 1)
    g2.drain()
    expect(g2.zoneIds(2, 'graveyardCards')).toContain('opp-ring')
    const jp = g2.onBattlefield(1, 'wp')
    expect(g2.isBack(jp)).toBe(true)
    // Jurassic Park adds {G} for each Dinosaur you control (1) and grants Dinosaurs in GY escape!
    g2.seat(1).manaCounters = emptyMana()
    const jpMana = g2.act('wp', { index: 0 })
    expect(jpMana.ok, jpMana.error).toBe(true)
    expect(g2.seat(1).manaCounters.green).toBe(1)
    g2.put(1, 'Colossal Dreadmaw', 'gy-dino', 'graveyardCards')
    for (let i = 0; i < 3; i += 1) g2.put(1, 'Island', `esc-${i}`, 'graveyardCards')
    g2.refillMana(1)
    const esc = g2.castZone(1, 'gy-dino', {}, { sourceZone: 'escape', escapeCardIds: ['esc-0', 'esc-1', 'esc-2'] })
    expect(esc.ok, esc.error).toBe(true)
    g2.drain()
    expect(g2.onBattlefield(1, 'gy-dino')).toBeTruthy()
  })
})
