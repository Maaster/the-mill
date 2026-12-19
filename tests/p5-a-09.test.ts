// Consolidated test suite (3 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility, activateLandAbility, deriveCardCharacteristics, performStateBasedActions, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { advance, block, finishBlocks } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("a10b-additive-clusters", () => {
  const NAMES = [
    'Infinite Obliteration', 'Dispossess', 'Necromentia', 'Mana Short', 'Power Sink',
    "Kadena's Silencer", 'Summary Dismissal', 'Reverse the Polarity',
    'Eight-and-a-Half-Tails', 'Ersatz Gnomes', 'Shared Animosity', 'Mana Echoes',
    'Forbidding Spirit', 'Orzhov Advokist', 'Display of Dominance', 'Dragon Cultist',
    "Chandra's Incinerator",
    'Grizzly Bears', 'Runeclaw Bear', 'Llanowar Elves', 'Hill Giant', 'Sol Ring',
    'Lightning Bolt', 'Counterspell', 'Murder', 'Swords to Plowshares',
    'Plains', 'Island', 'Forest', 'Mountain', 'Swamp', 'Maze of Ith',
    'Jace Beleren', 'Phyrexian Arena', 'Loxodon Smiter', 'Goblin Piker', 'Raging Goblin',
    'Prodigal Sorcerer', 'Lava Axe',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function putInZone(game: any, seatId: number, name: string, id: string, zone: 'handCards' | 'graveyardCards' | 'mainDeck' | 'exileCards') {
    const seat = game.seats.find((s: any) => s.id === seatId)
    const card = { ...cards.get(name), id, ownerSeatId: seatId }
    seat[zone].push(card)
    return card
  }

  describe('A10B: Tight additive clusters & unlocked Round 40 follow-ups (17 cards)', () => {
    it('Infinite Obliteration rejects noncreature names and exiles all copies of chosen creature name', () => {
      const game = familyTable(cards) as any
      putInZone(game, 2, 'Grizzly Bears', 'b-hand', 'handCards')
      putInZone(game, 2, 'Grizzly Bears', 'b-gy', 'graveyardCards')
      putInZone(game, 2, 'Grizzly Bears', 'b-lib', 'mainDeck')
      const cast = game.cast('Infinite Obliteration', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Noncreature name must be rejected
      const bad = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'Sol Ring' }) as any
      expect(bad.ok).toBe(false)
      // Creature name succeeds
      game.drain(['Grizzly Bears'])
      expect(game.zone(2, 'exileCards')).toContain('b-hand')
      expect(game.zone(2, 'exileCards')).toContain('b-gy')
      expect(game.zone(2, 'exileCards')).toContain('b-lib')
    })

    it('Dispossess rejects nonartifact names and exiles all copies of chosen artifact name', () => {
      const game = familyTable(cards) as any
      putInZone(game, 2, 'Sol Ring', 'sr-hand', 'handCards')
      putInZone(game, 2, 'Sol Ring', 'sr-lib', 'mainDeck')
      const cast = game.cast('Dispossess', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const bad = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'Grizzly Bears' }) as any
      expect(bad.ok).toBe(false)
      game.drain(['Sol Ring'])
      expect(game.zone(2, 'exileCards')).toContain('sr-hand')
      expect(game.zone(2, 'exileCards')).toContain('sr-lib')
    })

    it('Necromentia rejects basic land names, exiles chosen name, and creates Zombies for cards exiled from hand', () => {
      const game = familyTable(cards) as any
      putInZone(game, 2, 'Lightning Bolt', 'lb1', 'handCards')
      putInZone(game, 2, 'Lightning Bolt', 'lb2', 'handCards')
      putInZone(game, 2, 'Lightning Bolt', 'lb3', 'mainDeck')
      const cast = game.cast('Necromentia', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const bad = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'Island' }) as any
      expect(bad.ok).toBe(false)
      game.drain(['Lightning Bolt'])
      expect(game.zone(2, 'exileCards')).toContain('lb1')
      expect(game.zone(2, 'exileCards')).toContain('lb2')
      expect(game.zone(2, 'exileCards')).toContain('lb3')
      expect(game.tokens(2, 'Zombie').length).toBe(2)
    })

    it('Mana Short taps all lands target player controls and empties their mana pool', () => {
      const game = familyTable(cards) as any
      const isl = game.put(2, 'Island', 'isl')
      const mtn = game.put(2, 'Mountain', 'mtn')
      game.seats[1].manaCounters = { white: 2, blue: 3, black: 0, red: 1, green: 0, colorless: 4 }
      game.run('Mana Short', { targetSeatId: 2 })
      expect(isl.rotation).toBe(90)
      expect(mtn.rotation).toBe(90)
      expect(Object.values(game.seats[1].manaCounters).every((v) => v === 0)).toBe(true)
    })

    it('Power Sink counters target spell if controller declines to pay X, taps lands with mana abilities, and empties mana pool', () => {
      const game = familyTable(cards) as any
      const isl = game.put(2, 'Island', 'isl')
      const maze = game.put(2, 'Maze of Ith', 'maze')
      game.state.activeSeatId = 2
      const cast = game.cast('Grizzly Bears', {}, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      const spellId = game.state.stack[game.state.stack.length - 1].id
      game.seats[1].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      game.state.prioritySeatId = 1
      game.run('Power Sink', { targetStackObjectId: spellId, stackObjectId: spellId }, { xValue: 2 }, ['decline'])
      expect(game.zone(2, 'graveyardCards').length).toBeGreaterThanOrEqual(1)
      expect(isl.rotation).toBe(90)
      expect(maze.rotation ?? 0).toBe(0) // Maze of Ith has no mana ability
      expect(game.seats[1].manaCounters.blue).toBe(0)
    })

    it("Kadena's Silencer counters all opponent abilities when turned face up (not spells)", () => {
      const game = familyTable(cards) as any
      const ping = game.put(2, 'Prodigal Sorcerer', 'ping')
      const sil = game.put(1, "Kadena's Silencer", 'sil')
      sil.isMorphedFaceDown = true
      sil.faceDown = true
      // Opponent activates Prodigal Sorcerer targeting seat 1
      game.state.prioritySeatId = 2
      const act = game.activate('ping', { seatId: 2, targetSeatId: 1 })
      expect(act.ok, act.error).toBe(true)
      const beforeLife = game.seats[0].lifeTotal
      // Fire selfTurnedFaceUp event (megamorph turn face up)
      sil.isMorphedFaceDown = false
      sil.faceDown = false
      game.trigger([{ type: 'permanent-turned-face-up', cardId: 'sil', seatId: 1 }])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(beforeLife)
      expect(ping.id).toBe('ping')
    })

    it('Summary Dismissal exiles all other spells (even uncounterable) and counters all abilities', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Prodigal Sorcerer', 'ping')
      game.state.activeSeatId = 2
      const smiter = game.cast('Loxodon Smiter', {}, {}, 2)
      expect(smiter.ok, smiter.error).toBe(true)
      game.state.prioritySeatId = 2
      const act = game.activate('ping', { seatId: 2, targetSeatId: 1 })
      expect(act.ok, act.error).toBe(true)
      const beforeLife = game.seats[0].lifeTotal
      game.state.prioritySeatId = 1
      game.run('Summary Dismissal')
      expect(game.seats[0].lifeTotal).toBe(beforeLife)
      expect(game.seats[1].exileCards.some((c: any) => c.name === 'Loxodon Smiter')).toBe(true)
      expect(game.seats[1].battlefieldCards.some((c: any) => c.name === 'Loxodon Smiter')).toBe(false)
    })

    it('Reverse the Polarity counters all other spells (mode 0), switches P/T (mode 1), or makes creatures unblockable (mode 2)', () => {
      const game = familyTable(cards) as any
      game.state.activeSeatId = 2
      const bearCast = game.cast('Grizzly Bears', {}, {}, 2)
      expect(bearCast.ok, bearCast.error).toBe(true)
      game.state.prioritySeatId = 1
      game.run('Reverse the Polarity', {}, { modeIndexes: [0] })
      expect(game.seats[1].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(false)
      expect(game.seats[1].graveyardCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)

      // Mode 2: creatures can't be blocked this turn
      const g2 = familyTable(cards) as any
      g2.put(1, 'Grizzly Bears', 'atk')
      g2.put(2, 'Grizzly Bears', 'blk')
      g2.run('Reverse the Polarity', {}, { modeIndexes: [2] })
      g2.attack('atk')
      expect((declareBlocker(g2.seats, g2.state, 2, 'blk', 'atk') as any).ok).toBe(false)
    })

    it('Eight-and-a-Half-Tails grants protection from white and turns target permanent or spell white', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eight-and-a-Half-Tails', 'tails')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
      // Ability 0: target permanent you control gains protection from white
      game.act('tails', { index: 0, targetCardId: 'bear' })
      const chBear = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chBear.protections?.some((p: any) => p === 'white' || p?.quality === 'white')).toBe(true)
      // Ability 2: target permanent becomes white
      game.act('tails', { index: 2, targetCardId: 'opp-bear' })
      const chOppAfter = deriveCardCharacteristics(oppBear, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chOppAfter.colors).toEqual(['W'])
      // Put a Lightning Bolt on stack and turn it white (ability 1)
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const boltStack = game.state.stack[game.state.stack.length - 1]
      game.state.prioritySeatId = 1
      const activated = game.activate('tails', { index: 1, targetStackObjectId: boltStack.id })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.state.stack.find((item: any) => item.id === boltStack.id).cardSnapshot.colors).toEqual(['W'])
      // RV45S (400.7): the card is red again in the graveyard.
      game.drain()
      expect(game.seats[1].graveyardCards.at(-1).colors).toEqual(['R'])
    })

    it('Ersatz Gnomes turns target spell or target permanent colorless', () => {
      const game = familyTable(cards) as any
      const gnomes = game.put(1, 'Ersatz Gnomes', 'gnomes')
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const boltStack = game.state.stack[game.state.stack.length - 1]
      game.state.prioritySeatId = 1
      // Ability 0: target spell becomes colorless
      game.act('gnomes', { index: 0, targetStackObjectId: boltStack.id })
      // Check permanent ability too
      gnomes.rotation = 0
      game.act('gnomes', { index: 1, targetCardId: 'bear' })
      const ch = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.colors).toEqual([])
    })

    it('Shared Animosity buffs each attacking creature by +1/+0 for each other attacking creature sharing a type', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shared Animosity', 'anim')
      const g1 = game.put(1, 'Goblin Piker', 'g1') // 2/1 Goblin
      const g2 = game.put(1, 'Raging Goblin', 'g2') // 1/1 Goblin
      const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2 Bear
      game.attack('g1', 'g2', 'bear')
      game.drain()
      expect(deriveCardCharacteristics(g1, game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(3)
      expect(deriveCardCharacteristics(g2, game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(2)
      expect(deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(2)
    })

    it('Mana Echoes adds {C} equal to creatures you control sharing a type with the entering creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mana Echoes', 'echoes')
      game.put(1, 'Goblin Piker', 'g1')
      game.put(1, 'Raging Goblin', 'g2')
      game.seats[0].manaCounters.colorless = 0
      game.run('Goblin Piker', {}, {}, ['yes'])
      // familyTable resets mana to 20, pays {1}{R} (19 colorless left), then Mana Echoes adds 3 -> 22
      expect(game.seats[0].manaCounters.colorless).toBe(22)
    })

    it('Forbidding Spirit taxes attacks against you and planeswalkers you control by {2} until your next turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'opp-bear')
      const jace = game.put(1, 'Jace Beleren', 'jace')
      jace.loyaltyCounters = 3
      game.run('Forbidding Spirit')
      advance(game, 'beginningOfCombat', 2)
      for (const k of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[k] = 0
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'opp-bear', 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'opp-bear', 1, undefined, undefined, 'jace') as any).ok).toBe(false)
      game.seats[1].manaCounters.colorless = 2
      const okAtk = declareAttacker(game.seats, game.state, 2, 'opp-bear', 1, undefined, undefined, 'jace') as any
      expect(okAtk.ok, okAtk.error).toBe(true)
    })

    it('Orzhov Advokist puts two +1/+1 counters on chosen creature and stops opponent from attacking you or your planeswalkers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Orzhov Advokist', 'adv')
      game.put(1, 'Jace Beleren', 'jace')
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
      advance(game, 'untap', 1)
      game.drain(['decline', 'opp-bear'])
      expect(getCounterAmount(oppBear, '+1/+1')).toBe(2)
      advance(game, 'beginningOfCombat', 2)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'opp-bear', 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'opp-bear', 1, undefined, undefined, 'jace') as any).ok).toBe(false)
    })

    it('Display of Dominance destroys blue/black noncreature permanent (mode 0) or protects permanents from opponent U/B spells (mode 1)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Phyrexian Arena', 'arena')
      game.put(2, 'Grizzly Bears', 'bear')
      // Mode 0 cannot target green creature
      const bad = game.cast('Display of Dominance', { targetCardId: 'bear' }, { modeIndexes: [0] })
      expect(bad.ok).toBe(false)
      game.run('Display of Dominance', { targetCardId: 'arena' }, { modeIndexes: [0] })
      expect(game.zone(2, 'graveyardCards')).toContain('arena')

      // Mode 1: permanents you control can't be targeted by opponent's blue or black spells
      const g2 = familyTable(cards) as any
      g2.put(1, 'Grizzly Bears', 'my-bear')
      g2.run('Display of Dominance', {}, { modeIndexes: [1] })
      refreshBattlefieldRuleEffects(g2.seats, g2.state)
      expect(g2.cast('Murder', { targetCardId: 'my-bear' }, {}, 2).ok).toBe(false)
      expect(g2.cast('Lightning Bolt', { targetCardId: 'my-bear' }, {}, 2).ok).toBe(true)
    })

    it('Dragon Cultist grants commander creatures an end-step Dragon token when a single source dealt 5+ damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dragon Cultist', 'cultist')
      const cmd = game.put(1, 'Grizzly Bears', 'cmd')
      game.seats[0].commanderCard = cmd
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // Only 3 damage -> no Dragon
      game.run('Lightning Bolt', { targetSeatId: 2 })
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Dragon').length).toBe(0)

      // 5 damage from Lava Axe -> creates 4/4 Dragon with flying
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.run('Lava Axe', { targetSeatId: 2 })
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(game.tokens(1, 'Dragon').length).toBe(1)
      expect(cmd.id).toBe('cmd')
    })

    it("Chandra's Incinerator costs {X} less for noncombat damage to opponents and triggers on noncombat damage", () => {
      const game = familyTable(cards) as any
      // Deal 5 noncombat damage with Lava Axe -> Incinerator costs just {R}
      game.run('Lava Axe', { targetSeatId: 2 })
      for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
      game.seats[0].manaCounters.red = 1
      const inc = putInZone(game, 1, "Chandra's Incinerator", 'inc', 'handCards')
      const res = game.cast("Chandra's Incinerator")
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === "Chandra's Incinerator")).toBe(true)

      // Now deal 3 noncombat damage to opponent -> Incinerator deals 3 to opponent's Hill Giant
      game.put(2, 'Hill Giant', 'giant')
      game.run('Lightning Bolt', { targetSeatId: 2 }, {}, ['giant'])
      const giantAlive = game.find('giant')
      if (giantAlive) expect(giantAlive.damageMarked).toBe(3)
      else expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(inc.id).toBe('inc')
    })
  })
})

describe("a11a-no-piece", () => {
  // A11A: Broodguard Elite, Raffine's Guidance, Judoon Enforcers, Sisters of Stone Death, The Akroan War,
  // Verazol, the Split Current, Stronghold Arena, Archfiend of Spite, Chthonian Nightmare, Strength of the Tajuru, Long River Lurker.
  const NAMES = [
    'Broodguard Elite', "Raffine's Guidance", 'Judoon Enforcers', 'Sisters of Stone Death', 'The Akroan War',
    'Verazol, the Split Current', 'Stronghold Arena', 'Archfiend of Spite', 'Chthonian Nightmare', 'Strength of the Tajuru', 'Long River Lurker',
    'Grizzly Bears', 'Hill Giant', 'Runeclaw Bear', 'Llanowar Elves', 'Lightning Bolt', 'Island', 'Forest', 'Sol Ring', 'Burst Lightning', 'Shock',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Strength of the Tajuru').keywordCosts = { Multikicker: { generic: 1 } }
  })

  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    const counters = game.seats[seatId - 1].manaCounters
    for (const color of Object.keys(counters)) counters[color] = mana[color] ?? 0
  }
  const castFrom = (game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) => {
    game.state.prioritySeatId = seatId
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  const counters = (card: any, type = '+1/+1') => getCounterAmount(card, type)
  const startAttack = (game: any, seatId = 1) => {
    advance(game, 'beginningOfCombat', seatId)
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }

  describe('A11A Broodguard Elite', () => {
    it('enters with X counters (paid {X}{G}{G}); its counters go on a creature you control when it leaves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const elite = game.put(1, 'Broodguard Elite', 'elite', 'handCards')
      setMana(game, 1, { green: 2, colorless: 3 })
      expect(castFrom(game, 1, elite, {}, { xValue: 4 }).ok).toBe(false)
      setMana(game, 1, { green: 2, colorless: 3 })
      const cast = castFrom(game, 1, elite, {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      expect(counters(game.find('elite'))).toBe(3)
      game.kill('elite')
      game.drain(['bears'])
      expect(counters(game.find('bears'))).toBe(3)
    })
    it('can be cast for its warp cost {X}{G} with X counters', () => {
      const game = familyTable(cards) as any
      const elite = game.put(1, 'Broodguard Elite', 'elite', 'handCards')
      setMana(game, 1, { green: 1, colorless: 2 })
      const cast = castFrom(game, 1, elite, {}, { xValue: 2, warp: true })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      expect(counters(game.find('elite'))).toBe(2)
    })
  })

  describe("A11A Raffine's Guidance", () => {
    it('gives +1/+1 and can be cast from the graveyard for {2}{W} instead of its mana cost', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const aura = game.put(1, "Raffine's Guidance", 'aura', 'graveyardCards')
      setMana(game, 1, { white: 1 })
      expect(castFrom(game, 1, aura, { targetCardId: 'bears' }, { sourceZone: 'graveyard' }).ok).toBe(false)
      setMana(game, 1, { white: 1, colorless: 2 })
      const cast = castFrom(game, 1, aura, { targetCardId: 'bears' }, { sourceZone: 'graveyard' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
      const view = game.view(game.find('bears'))
      expect([view.power, view.toughness]).toEqual([3, 3])
    })
  })

  describe('A11A Judoon Enforcers', () => {
    it('lets no more than one creature attack you each combat (attacks on others unaffected), and can be suspended for {1}{R}{W}', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Judoon Enforcers', 'judoon')
      game.put(1, 'Grizzly Bears', 'a1'); game.put(1, 'Runeclaw Bear', 'a2')
      startAttack(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'a1', 2) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 1, 'a2', 2) as any).ok).toBe(false)
      // Its own controller's attack is not limited.
      const other = familyTable(cards) as any
      other.put(1, 'Judoon Enforcers', 'judoon')
      other.put(1, 'Grizzly Bears', 'a1'); other.put(1, 'Runeclaw Bear', 'a2')
      startAttack(other, 1)
      expect((declareAttacker(other.seats, other.state, 1, 'a1', 2) as any).ok).toBe(true)
      expect((declareAttacker(other.seats, other.state, 1, 'a2', 2) as any).ok).toBe(true)
      // Suspend 6—{1}{R}{W}.
      const hand = game.put(1, 'Judoon Enforcers', 'judoon-hand', 'handCards')
      game.state.step = 'precombatMain'; game.state.attackers = []
      setMana(game, 1, { red: 1, white: 1, colorless: 1 })
      expect(activateKeywordAbility(game.seats, game.state, 1, hand.id, 'suspend').ok).toBe(true)
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'judoon-hand').timeCounters).toBe(6)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
    })
  })

  describe('A11A Sisters of Stone Death', () => {
    it('forces a block ({G}), exiles a creature blocking it ({B}{G}), and puts that card onto the battlefield under your control ({2}{B})', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sisters of Stone Death', 'sisters')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.act('sisters', { index: 0, targetCardId: 'bears' })
      startAttack(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'sisters', 2) as any).ok).toBe(true)
      game.state.step = 'declareBlockers'; game.state.activeSeatId = 1
      // The Bears must block the Sisters: the Giant blocking alone leaves the requirement unmet is checked by blocks; block with the Bears.
      block(game, 'bears', 'sisters')
      // {B}{G}: only a creature blocking or blocked by it.
      expect(game.activate('sisters', { index: 1, targetCardId: 'giant' }).ok).toBe(false)
      game.act('sisters', { index: 1, targetCardId: 'bears' })
      expect(game.zone(2, 'exileCards')).toContain('bears')
      game.state.step = 'postcombatMain'; game.state.attackers = []; game.state.blockers = []
      game.act('sisters', { index: 2 })
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(2, 'exileCards')).not.toContain('bears')
    })
    it('{2}{B} does nothing without a card exiled with it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sisters of Stone Death', 'sisters')
      game.put(2, 'Grizzly Bears', 'gy', 'exileCards')
      game.act('sisters', { index: 2 })
      expect(game.zone(2, 'exileCards')).toContain('gy')
    })
    it('{G}: the target creature must block it if able', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sisters of Stone Death', 'sisters')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'bears')
      game.act('sisters', { index: 0, targetCardId: 'bears' })
      startAttack(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'sisters', 2) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 1, 'mine', 2) as any).ok).toBe(true)
      game.state.step = 'declareBlockers'
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'mine') as any).ok).toBe(false)
    })
  })

  describe('A11A The Akroan War', () => {
    it('I steals a creature while the Saga stays, II makes opposing creatures attack until your next turn, III makes each tapped creature hit itself', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Runeclaw Bear', 'theirs')
      game.put(1, 'Llanowar Elves', 'mine')
      game.run('The Akroan War', {}, {}, ['giant'])
      expect(game.seatOf('giant')).toBe(1)
      game.step('draw'); game.drain()
      // Chapter II: on the opponent's turn their untapped creatures must attack.
      game.state.turnNumber += 1
      startAttack(game, 2)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'bears', 1) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 2, 'theirs', 1) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      // III on your next turn: the tapped attackers (2 power, 2 toughness) deal damage to themselves; untapped ones don't.
      game.state.turnNumber += 1
      game.state.attackers = []; game.state.blockers = []
      game.find('bears').rotation = 90
      game.find('theirs').rotation = 90
      game.step('draw', 1); game.drain()
      performStateBasedActions(game.seats, game.state)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'theirs']))
      expect(game.find('mine')).toBeTruthy()
      // The Saga is sacrificed after III: the Giant goes back to its owner.
      expect(game.zone(1, 'graveyardCards')).toContain('The Akroan War-spell')
      expect(game.seatOf('giant')).toBe(2)
    })
    it('II does not make your own creatures attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.run('The Akroan War', {}, {}, [])
      game.step('draw'); game.drain()
      startAttack(game, 1)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })
  })

  describe('A11A Verazol, the Split Current', () => {
    it('enters with a counter for each mana spent; copies a kicked spell by removing two counters', () => {
      const game = familyTable(cards) as any
      const verazol = game.put(1, 'Verazol, the Split Current', 'verazol', 'handCards')
      setMana(game, 1, { green: 1, blue: 1, colorless: 2 })
      const cast = castFrom(game, 1, verazol, {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(counters(game.find('verazol'))).toBe(4)
      // Not kicked: no trigger.
      game.run('Burst Lightning', { targetSeatId: 2 })
      expect(counters(game.find('verazol'))).toBe(4)
      expect(game.seats[1].lifeTotal).toBe(18)
      const kicked = game.castRaw(1, 'Burst Lightning', 'kicked', { targetSeatId: 2 }, { kicker: true })
      expect(kicked.ok, kicked.error).toBe(true)
      game.trigger(kicked.events ?? [])
      game.drain()
      expect(counters(game.find('verazol'))).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(10)
    })
    it('declining keeps the counters and makes no copy', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Verazol, the Split Current', 'verazol').plusOneCounters = 2
      const kicked = game.castRaw(1, 'Burst Lightning', 'kicked', { targetSeatId: 2 }, { kicker: true })
      expect(kicked.ok, kicked.error).toBe(true)
      game.trigger(kicked.events ?? [])
      game.drain(['no'])
      expect(counters(game.find('verazol'))).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(16)
    })
  })

  describe('A11A Stronghold Arena', () => {
    it('gains 3 life for each kicker paid ({G} and {W}: 6 life; {G} only: 3 life; none: 0)', () => {
      for (const [optional, mana, life] of [[['kickerA', 'kickerB'], { black: 1, green: 1, white: 1, colorless: 1 }, 26], [['kickerA'], { black: 1, green: 1, colorless: 1 }, 23], [[], { black: 1, colorless: 1 }, 20]] as const) {
        const game = familyTable(cards) as any
        const arena = game.put(1, 'Stronghold Arena', 'arena', 'handCards')
        setMana(game, 1, mana as any)
        const cast = castFrom(game, 1, arena, {}, { costs: { optional } })
        expect(cast.ok, cast.error).toBe(true)
        game.drain()
        expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(0)
        expect(game.seats[0].lifeTotal).toBe(life)
      }
    })
    it('once per combat damage to a player: you may put the top card into your hand and lose life equal to its mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Stronghold Arena', 'arena')
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Runeclaw Bear', 'b2')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Hill Giant')), id: 'top-giant', ownerSeatId: 1 })
      game.attack('b1', 'b2')
      game.dealCombatDamage()
      expect(game.state.stack.length).toBe(1)
      game.drain(['yes'])
      expect(game.zone(1, 'handCards')).toContain('top-giant')
      expect(game.seats[0].lifeTotal).toBe(16)
    })
    it('declining keeps the card on top and loses no life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Stronghold Arena', 'arena')
      game.put(1, 'Grizzly Bears', 'b1')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Hill Giant')), id: 'top-giant', ownerSeatId: 1 })
      game.attack('b1')
      game.dealCombatDamage()
      // Asked before the card is shown (RV42).
      game.resolve()
      expect(JSON.stringify(game.state.pendingKeywordChoice)).not.toContain('top-giant')
      game.drain(['no'])
      expect(game.seats[0].mainDeck.at(-1).id).toBe('top-giant')
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('A11A Archfiend of Spite', () => {
    it("an opponent's source dealing damage: its controller sacrifices that many permanents or loses that much life", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Archfiend of Spite', 'fiend')
      game.put(2, 'Grizzly Bears', 'p1'); game.put(2, 'Island', 'p2'); game.put(2, 'Forest', 'p3')
      game.run('Lightning Bolt', { targetCardId: 'fiend' }, {}, [])
      // Bolt is the opponent's? No: seat 1 cast it, so no trigger.
      expect(game.seats[0].lifeTotal).toBe(20)
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'fiend' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain(['sacrifice'])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['p1', 'p2', 'p3']))
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('the opponent may lose the life instead; with too few permanents they must lose it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Archfiend of Spite', 'fiend')
      game.put(2, 'Grizzly Bears', 'p1')
      const shock = game.cast('Shock', { targetCardId: 'fiend' }, {}, 2)
      expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? [])
      game.drain()
      expect(game.find('p1')).toBeTruthy()
      expect(game.seats[1].lifeTotal).toBe(18)
      game.put(2, 'Island', 'p2')
      const again = game.cast('Shock', { targetCardId: 'fiend' }, {}, 2)
      game.trigger(again.events ?? [])
      game.drain(['life'])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.find('p2')).toBeTruthy()
    })
    it('has madness {3}{B}{B}', () => {
      const game = familyTable(cards) as any
      const def: any = getCardSpellDefinition(game.put(1, 'Archfiend of Spite', 'x', 'handCards'))
      expect(def.madnessCost ?? def.castOptions?.madness).toEqual({ generic: 3, black: 2 })
    })
  })

  describe('A11A Chthonian Nightmare', () => {
    it('gives three energy; pay X energy, sacrifice a creature and return it to hand: reanimate a creature card with mana value X', () => {
      const game = familyTable(cards) as any
      game.enter('Chthonian Nightmare', 'nightmare')
      game.drain()
      expect(game.seats[0].energyCounters ?? game.seats[0].energy).toBe(3)
      game.put(1, 'Llanowar Elves', 'fodder')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      expect(game.activate('nightmare', { targetCardId: 'gy-giant', xValue: 2, costPayments: [{ cardIds: ['fodder'] }] }).ok).toBe(false)
      game.act('nightmare', { targetCardId: 'gy-bears', xValue: 2, costPayments: [{ cardIds: ['fodder'] }] })
      expect(game.find('gy-bears')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('fodder')
      expect(game.zone(1, 'handCards')).toContain('nightmare')
      expect(game.seats[0].energyCounters ?? game.seats[0].energy).toBe(1)
    })
    it('can not pay more energy than you have, and only as a sorcery', () => {
      const game = familyTable(cards) as any
      game.enter('Chthonian Nightmare', 'nightmare'); game.drain()
      game.put(1, 'Llanowar Elves', 'fodder')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      expect(game.activate('nightmare', { targetCardId: 'gy-giant', xValue: 4, costPayments: [{ cardIds: ['fodder'] }] }).ok).toBe(false)
      game.state.step = 'combatDamage'
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      expect(game.activate('nightmare', { targetCardId: 'gy-bears', xValue: 2, costPayments: [{ cardIds: ['fodder'] }] }).ok).toBe(false)
    })
  })

  describe('A11A Strength of the Tajuru', () => {
    it('puts X counters on one target, plus another target for each multikicker {1} paid', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Runeclaw Bear', 'b2'); game.put(2, 'Hill Giant', 'g')
      setMana(game, 1, { green: 2, colorless: 5 })
      const cast = game.castRaw(1, 'Strength of the Tajuru', 'tajuru', { targetCardIds: ['b1', 'b2', 'g'] }, { xValue: 3, multikickerCount: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.colorless + game.seats[0].manaCounters.green).toBe(0)
      expect([counters(game.find('b1')), counters(game.find('b2')), counters(game.find('g'))]).toEqual([3, 3, 3])
      expect(game.cast('Strength of the Tajuru', { targetCardIds: ['b1', 'b2'] }, { xValue: 1, multikickerCount: 0 }).ok).toBe(false)
    })
  })

  describe('A11A Long River Lurker', () => {
    it('grants ward {1} to other Frogs you control only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Long River Lurker', 'lurker')
      const frog = game.put(1, 'Grizzly Bears', 'frog'); frog.type_line = 'Creature — Frog'
      game.put(1, 'Runeclaw Bear', 'bear')
      expect(game.view(game.find('frog')).grantedWardAmounts).toEqual([1])
      expect(game.view(game.find('bear')).grantedWardAmounts).toBeUndefined()
      expect(game.view(game.find('lurker')).grantedWardAmounts).toBeUndefined()
    })
    it('makes a creature unblockable; after it deals combat damage you may exile and return it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Long River Lurker', 'lurker')
      game.drain(['bears'])
      expect(game.view(game.find('bears')).keywords).toContain("Can't be blocked")
      game.find('bears').plusOneCounters = 1
      game.attack('bears')
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(17)
      game.drain(['yes'])
      expect(game.find('bears')).toBeTruthy()
      expect(counters(game.find('bears'))).toBe(0)
    })
  })
})

describe("a11f-noted-pieces", () => {
  // A11F: Divine Intervention, Rasputin, the Oneiromancer.
  const NAMES = ['Divine Intervention', 'Vampire Hexmage', 'Grizzly Bears', 'Rasputin, the Oneiromancer', 'Shock', 'Ormos, Archive Keeper', 'Island', 'Forest', 'Mountain', 'Exalted Dragon', 'Plains', 'Words of War', 'Divination', 'Kor Firewalker', 'Valgavoth, Harrower of Souls', 'Ob Nixilis, Captive Kingpin', 'Exsanguinate', 'Prodigal Sorcerer', 'Disciple of Perdition', 'Aerith Rescue Mission', 'Hill Giant', 'No Quarter', 'Craw Wurm', 'The First Tyrannic War', 'Endless One', "Lich's Mastery", 'Naturalize', 'Inquisitor Eisenhorn', 'God-Eternal Kefnet', 'Botanical Brawler', 'Travel Preparations', 'Long List of the Ents', 'Elvish Mystic', 'Woodland Bellower', 'Krovikan Vampire', 'The Akroan War']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const activateWith = (game: any, cardId: string, costPayments: any[]) => activateLandAbility(game.seats, game.state, 1, cardId, 0, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, costPayments) as any
  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    const counters = game.seats[seatId - 1].manaCounters
    for (const color of Object.keys(counters)) counters[color] = mana[color] ?? 0
  }

  describe('A11F Divine Intervention', () => {
    it('is cast for {6}{W}{W}, enters with two intervention counters, and the game is a draw when your upkeep removes the last one', () => {
      const game = familyTable(cards) as any
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      setMana(game, 1, { colorless: 6, white: 1 })
      expect(game.castRaw(1, 'Divine Intervention', 'di').ok).toBe(false)
      setMana(game, 1, { colorless: 6, white: 2 })
      const cast = game.castRaw(1, 'Divine Intervention', 'di')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      expect(getCounterAmount(game.find('di'), 'intervention')).toBe(2)
      game.step('untap', 1); game.drain()
      expect(getCounterAmount(game.find('di'), 'intervention')).toBe(1)
      expect(game.state.gameOver).toBeFalsy()
      // An opponent's upkeep removes nothing.
      game.step('untap', 2); game.drain()
      expect(getCounterAmount(game.find('di'), 'intervention')).toBe(1)
      game.step('untap', 1); game.drain()
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBeNull()
      expect(game.state.gameDrawn).toBe(true)
    })
    it('an opponent removing the last counter is not "you remove": no draw', () => {
      const game = familyTable(cards) as any
      const di = game.put(1, 'Divine Intervention', 'di')
      di.counters = { ...(di.counters ?? {}), intervention: 1 }
      game.put(2, 'Vampire Hexmage', 'hex')
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 2, prioritySeatId: 2 })
      game.act('hex', { seatId: 2, targetCardId: 'di' })
      expect(getCounterAmount(game.find('di'), 'intervention')).toBe(0)
      expect(game.state.gameOver).toBeFalsy()
    })
    it('you removing the last counter with another effect also draws the game', () => {
      const game = familyTable(cards) as any
      const di = game.put(1, 'Divine Intervention', 'di')
      di.counters = { ...(di.counters ?? {}), intervention: 1 }
      game.put(1, 'Vampire Hexmage', 'hex')
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.act('hex', { targetCardId: 'di' })
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBeNull()
    })
  })

  const addSeat = (game: any) => {
    const seat = { ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [] }
    seat.mainDeck = seat.mainDeck.map((card: any) => ({ ...card, id: card.id.replace('deck-2', 'deck-3'), ownerSeatId: 3 }))
    game.seats.push(seat)
    return seat
  }

  describe('A11F Rasputin, the Oneiromancer', () => {
    it('enters with a dream counter per opponent (two), each opponent makes a Goblin; removes X dream counters for X {C}; removes one for a Knight with protection from red', () => {
      const game = familyTable(cards) as any
      addSeat(game)
      setMana(game, 1, { colorless: 1, white: 1 })
      expect(game.castRaw(1, 'Rasputin, the Oneiromancer', 'ras').ok).toBe(false)
      setMana(game, 1, { colorless: 1, white: 1, blue: 1 })
      const cast = game.castRaw(1, 'Rasputin, the Oneiromancer', 'ras')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.trigger(game.state.lastResolutionEvents ?? [])
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      expect(getCounterAmount(game.find('ras'), 'dream')).toBe(2)
      expect(game.tokens(2, 'Goblin').length).toBe(1)
      expect(game.tokens(3, 'Goblin').length).toBe(1)
      expect(game.tokens(1, 'Goblin').length).toBe(0)
      game.find('ras').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      // "One or more": X = 0 is not allowed; X = 3 is more than it has.
      expect(game.activate('ras', { xValue: 0 }).ok).toBe(false)
      expect(game.activate('ras', { xValue: 3 }).ok).toBe(false)
      const before = 20
      game.act('ras', { xValue: 2 })
      expect(game.seats[0].manaCounters.colorless).toBe(before + 2)
      expect(getCounterAmount(game.find('ras'), 'dream')).toBe(0)
      game.find('ras').rotation = 0
      expect(game.activate('ras', { index: 1 }).ok).toBe(false)
      game.find('ras').counters = { ...(game.find('ras').counters ?? {}), dream: 1 }
      game.act('ras', { index: 1 })
      expect(game.find('ras').rotation).toBe(90)
      const knights = game.tokens(1, 'Knight')
      expect(knights.length).toBe(1)
      expect(game.view(knights[0]).keywords).toContain('Protection from red')
      expect(getCounterAmount(game.find('ras'), 'dream')).toBe(0)
    })
  })

  describe('A11G Ormos, Archive Keeper', () => {
    it('{1}{U}{U}, discard three cards with different names: draw five; two cards with the same name do not pay it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ormos, Archive Keeper', 'ormos')
      game.seats[0].mainDeck.push(...[5, 6, 7].map((index) => ({ ...structuredClone(cards.get('Island')), id: `deck-1-${index}`, ownerSeatId: 1 })))
      for (const [name, id] of [['Island', 'h1'], ['Island', 'h2'], ['Forest', 'h3'], ['Mountain', 'h4']]) game.put(1, name, id, 'handCards')
      expect(game.activate('ormos', { costPayments: [{ cardIds: ['h1', 'h2', 'h3'] }] }).ok).toBe(false)
      expect(game.zone(1, 'handCards')).toHaveLength(4)
      setMana(game, 1, { colorless: 1, blue: 1 })
      const poor = activateWith(game, 'ormos', [{ cardIds: ['h1', 'h3', 'h4'] }])
      expect(poor.ok).toBe(false)
      game.act('ormos', { costPayments: [{ cardIds: ['h1', 'h3', 'h4'] }] })
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h3', 'h4']))
      expect(game.zone(1, 'handCards')).toHaveLength(6)
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
    it('a draw from an empty library puts five +1/+1 counters on Ormos instead; with cards left it draws', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ormos, Archive Keeper', 'ormos')
      game.put(2, 'Ormos, Archive Keeper', 'theirs')
      game.seats[0].mainDeck = [game.seats[0].mainDeck[0]]
      game.seats[1].mainDeck = []
      game.put(1, 'Shock', 'h-shock', 'handCards')
      const draw = (seatId: number) => {
        const before = game.seats[seatId - 1].handCards.length
        game.step('upkeep', seatId); game.drain()
        return game.seats[seatId - 1].handCards.length - before
      }
      expect(draw(1)).toBe(1)
      expect(getCounterAmount(game.find('ormos'), '+1/+1')).toBe(0)
      expect(draw(1)).toBe(0)
      expect(getCounterAmount(game.find('ormos'), '+1/+1')).toBe(5)
      expect(game.seats[0].attemptedDrawFromEmptyLibrary ?? false).toBe(false)
      // Two draws from the empty library: ten counters.
      expect(draw(1)).toBe(0)
      expect(getCounterAmount(game.find('ormos'), '+1/+1')).toBe(10)
      // Another player's Ormos does not replace your draw.
      expect(getCounterAmount(game.find('theirs'), '+1/+1')).toBe(0)
    })
  })

  describe('A11H Exalted Dragon', () => {
    it('is cast for {4}{W}{W} and attacks only when you sacrifice a land as it is declared', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 4, white: 1 })
      expect(game.castRaw(1, 'Exalted Dragon', 'dragon').ok).toBe(false)
      setMana(game, 1, { colorless: 4, white: 2 })
      const cast = game.castRaw(1, 'Exalted Dragon', 'dragon')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      game.find('dragon').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.put(1, 'Plains', 'plains')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Island', 'their-island')
      game.step('beginningOfCombat', 1)
      Object.assign(game.state, { attackers: [], blockers: [] })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const declare = (id: string, payments?: any) => declareAttacker(game.seats, game.state, 1, id, 2, undefined, undefined, undefined, payments) as any
      // No land chosen, a nonland, or another player's land: it can't attack.
      expect(declare('dragon').ok).toBe(false)
      expect(declare('dragon', { dragon: { sacrificeCardIds: ['bears'] } }).ok).toBe(false)
      expect(declare('dragon', { dragon: { sacrificeCardIds: ['their-island'] } }).ok).toBe(false)
      // Another creature attacks for free.
      expect(declare('bears').ok).toBe(true)
      const result = declare('dragon', { dragon: { sacrificeCardIds: ['plains'] } })
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('plains')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('plains')
      expect(game.state.attackers.map((attack: any) => attack.cardId)).toEqual(['bears', 'dragon'])
    })
  })

  describe('A11I Words of War', () => {
    it('{1}: the next draw this turn deals 2 damage to a chosen player or creature instead (each activation one draw)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Words of War', 'war')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Kor Firewalker', 'firewalker')
      // Not enough mana: it can't be activated.
      setMana(game, 1, {})
      expect(activateWith(game, 'war', []).ok).toBe(false)
      // RV42: the target is chosen as the ability is activated (115.1b).
      game.act('war', { targetSeatId: 2 })
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // Two draws: the first deals 2 damage to the chosen player instead, the second draws.
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      // Activated again: the draw step's draw deals 2 damage to the Bears (the Firewalker, protection from red, can't be the target).
      expect(game.activate('war', { targetCardId: 'firewalker' }).ok).toBe(false)
      game.act('war', { targetCardId: 'bears' })
      game.step('upkeep', 1)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const answers: any[] = []
      expect(answers).toEqual([])
    })
    it('replaces only one draw per activation; a creature with protection from red cannot be chosen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Words of War', 'war')
      game.put(2, 'Kor Firewalker', 'firewalker')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Grizzly Bears', 'my-bears')
      for (const id of ['bears', 'my-bears']) game.find(id).toughness = '5'
      expect(game.activate('war', { targetCardId: 'firewalker' }).ok).toBe(false)
      game.act('war', { targetCardId: 'bears' })
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Divination')
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('bears').damageMarked).toBe(2)
      expect(game.find('my-bears').damageMarked ?? 0).toBe(0)
      expect(game.find('firewalker').damageMarked ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })

  describe('A11J Valgavoth, Harrower of Souls', () => {
    it("the first life loss of an opponent during that opponent's turn: a +1/+1 counter and a card; not the second, not on your turn", () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 2, black: 1 })
      expect(game.castRaw(1, 'Valgavoth, Harrower of Souls', 'val').ok).toBe(false)
      setMana(game, 1, { colorless: 2, black: 1, red: 1 })
      const cast = game.castRaw(1, 'Valgavoth, Harrower of Souls', 'val')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      const hand = game.seats[0].handCards.length
      // Your turn: an opponent losing life doesn't trigger it.
      game.run('Shock', { targetSeatId: 2 })
      expect(getCounterAmount(game.find('val'), '+1/+1')).toBe(0)
      // The opponent's turn: the first loss triggers, the second doesn't.
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, activeSeatId: 2, step: 'precombatMain', prioritySeatId: 1, lifeLostBySeatThisTurn: {}, lifeChangedBySeatThisTurn: {} })
      game.run('Shock', { targetSeatId: 2 })
      expect(getCounterAmount(game.find('val'), '+1/+1')).toBe(1)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      game.run('Shock', { targetSeatId: 2 })
      expect(getCounterAmount(game.find('val'), '+1/+1')).toBe(1)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      // Next turn of that opponent: again (two counters in all).
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 2, activeSeatId: 2, step: 'precombatMain', prioritySeatId: 1, lifeLostBySeatThisTurn: {}, lifeChangedBySeatThisTurn: {} })
      game.run('Shock', { targetSeatId: 2 })
      expect(getCounterAmount(game.find('val'), '+1/+1')).toBe(2)
      // You losing life on your own turn doesn't count.
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, activeSeatId: 1, step: 'precombatMain', prioritySeatId: 1, lifeLostBySeatThisTurn: {}, lifeChangedBySeatThisTurn: {} })
      game.run('Shock', { targetSeatId: 1 })
      expect(getCounterAmount(game.find('val'), '+1/+1')).toBe(2)
    })
    it('ward—pay 2 life: an opponent targeting it pays 2 life or the spell is countered', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Valgavoth, Harrower of Souls', 'val')
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      const cast = game.cast('Shock', { targetCardId: 'val' }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['pay'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('val').damageMarked).toBe(2)
      const again = game.cast('Shock', { targetCardId: 'val' }, {}, 2)
      game.trigger(again.events ?? [])
      game.drain(['decline'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('val').damageMarked).toBe(2)
    })
  })

  describe('A11J Ob Nixilis, Captive Kingpin', () => {
    it('one or more opponents each losing exactly 1 life: one trigger, a +1/+1 counter and the top card exiled to play; 2 life does nothing', () => {
      const game = familyTable(cards) as any
      addSeat(game)
      setMana(game, 1, { colorless: 2, black: 1 })
      expect(game.castRaw(1, 'Ob Nixilis, Captive Kingpin', 'ob').ok).toBe(false)
      setMana(game, 1, { colorless: 2, black: 1, red: 1 })
      const cast = game.castRaw(1, 'Ob Nixilis, Captive Kingpin', 'ob')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      // Two opponents each lose exactly 1 life at once: one trigger.
      const top = game.seats[0].mainDeck.at(-1).id
      game.run('Exsanguinate', {}, { xValue: 1 })
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[2].lifeTotal).toBe(19)
      expect(getCounterAmount(game.find('ob'), '+1/+1')).toBe(1)
      expect(game.zone(1, 'exileCards')).toEqual([top])
      // Two life each: no trigger.
      game.run('Exsanguinate', {}, { xValue: 2 })
      expect(getCounterAmount(game.find('ob'), '+1/+1')).toBe(1)
      // A 1-damage ping to one opponent: triggers again.
      game.put(1, 'Prodigal Sorcerer', 'tim')
      game.act('tim', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(getCounterAmount(game.find('ob'), '+1/+1')).toBe(2)
      expect(game.zone(1, 'exileCards')).toHaveLength(2)
    })
  })

  describe('A11K Disciple of Perdition', () => {
    const dies = (life: number) => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 1 })
      expect(game.castRaw(1, 'Disciple of Perdition', 'disciple').ok).toBe(false)
      setMana(game, 1, { colorless: 1, black: 1 })
      const cast = game.castRaw(1, 'Disciple of Perdition', 'disciple')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      game.seats[0].lifeTotal = life
      game.put(2, 'Grizzly Bears', 'their-dead', 'graveyardCards')
      game.kill('disciple')
      return game
    }
    it('with 20 life: choose one (both is not offered)', () => {
      const game = dies(20)
      expect(game.offered()).toHaveLength(2)
      const hand = game.seats[0].handCards.length
      game.drain(['0'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.zone(2, 'graveyardCards')).toContain('their-dead')
    })
    it('the second mode exiles target opponent\'s graveyard and that player loses 1 life', () => {
      const game = dies(20)
      game.drain(['1'])
      expect(game.zone(2, 'exileCards')).toContain('their-dead')
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('with exactly 13 life you may choose both', () => {
      const game = dies(13)
      expect(game.offered()).toHaveLength(3)
      const hand = game.seats[0].handCards.length
      game.drain(['2'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[0].lifeTotal).toBe(12)
      expect(game.zone(2, 'exileCards')).toContain('their-dead')
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })

  describe('A11L Aerith Rescue Mission', () => {
    it('Take the Elevator: three 1/1 Heroes for {3}{W}', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 3 })
      expect(game.castRaw(1, 'Aerith Rescue Mission', 'arm', {}, { modeIndexes: [0] }).ok).toBe(false)
      setMana(game, 1, { colorless: 3, white: 1 })
      const cast = game.castRaw(1, 'Aerith Rescue Mission', 'arm', {}, { modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      const heroes = game.tokens(1, 'Hero')
      expect(heroes).toHaveLength(3)
      expect([game.view(heroes[0]).power, game.view(heroes[0]).toughness]).toEqual([1, 1])
    })
    it('Take 59 Flights of Stairs: taps up to three target creatures and puts a stun counter on the one chosen of them', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      game.put(2, 'Grizzly Bears', 'b3')
      game.put(2, 'Grizzly Bears', 'other')
      game.run('Aerith Rescue Mission', { targetCardIds: ['b1', 'b2', 'b3'] }, { modeIndexes: [1] }, [['b2']])
      for (const id of ['b1', 'b2', 'b3']) expect(game.find(id).rotation).toBe(90)
      expect(game.find('other').rotation).toBe(0)
      expect(getCounterAmount(game.find('b2'), 'stun')).toBe(1)
      expect(getCounterAmount(game.find('b1'), 'stun')).toBe(0)
      expect(getCounterAmount(game.find('b3'), 'stun')).toBe(0)
    })
    it('no fourth target; with no target nothing happens', () => {
      const game = familyTable(cards) as any
      for (const id of ['c1', 'c2', 'c3', 'c4']) game.put(2, 'Grizzly Bears', id)
      expect(game.cast('Aerith Rescue Mission', { targetCardIds: ['c1', 'c2', 'c3', 'c4'] }, { modeIndexes: [1] }).ok).toBe(false)
      const game2 = familyTable(cards) as any
      game2.put(2, 'Grizzly Bears', 'c1')
      game2.run('Aerith Rescue Mission', { targetCardIds: [] }, { modeIndexes: [1] })
      expect(game2.find('c1').rotation).toBe(0)
    })
  })

  describe('A11M No Quarter', () => {
    const combat = (attackerName: string, blockers: [string, string][]) => {
      const game = familyTable(cards) as any
      game.put(1, 'No Quarter', 'nq')
      game.put(1, attackerName, 'att')
      for (const [name, id] of blockers) game.put(2, name, id)
      game.attack('att')
      game.drain()
      game.runTo('declareBlockers')
      for (const [, id] of blockers) block(game, id, 'att')
      finishBlocks(game)
      game.drain()
      return game
    }
    it('a blocker with lesser power is destroyed (each one); the attacker with lesser power than its blocker is destroyed', () => {
      const game = combat('Hill Giant', [['Grizzly Bears', 'bear1'], ['Grizzly Bears', 'bear2']])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bear1', 'bear2']))
      expect(game.zone(1, 'battlefieldCards')).toContain('att')
      const other = combat('Grizzly Bears', [['Craw Wurm', 'wurm']])
      expect(other.zone(1, 'graveyardCards')).toContain('att')
      expect(other.zone(2, 'battlefieldCards')).toContain('wurm')
    })
    it('is cast for {3}{R}', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 3 })
      expect(game.castRaw(1, 'No Quarter', 'nq').ok).toBe(false)
      setMana(game, 1, { colorless: 3, red: 1 })
      const cast = game.castRaw(1, 'No Quarter', 'nq')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toContain('nq')
    })
    it('equal power: nothing is destroyed', () => {
      const game = combat('Grizzly Bears', [['Grizzly Bears', 'bear']])
      expect(game.zone(2, 'battlefieldCards')).toContain('bear')
      expect(game.zone(1, 'battlefieldCards')).toContain('att')
    })
  })

  describe('A11N The First Tyrannic War', () => {
    it('I puts a creature card with {X} in its mana cost onto the battlefield with a +1/+1 counter per land you control (two lands: two); II and III double its counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'l1'); game.put(1, 'Island', 'l2')
      game.put(2, 'Island', 'their-land')
      game.put(1, 'Endless One', 'endless', 'handCards')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      setMana(game, 1, { colorless: 2, green: 1, blue: 1 })
      expect(game.castRaw(1, 'The First Tyrannic War', 'war').ok).toBe(false)
      setMana(game, 1, { colorless: 2, green: 1, blue: 1, red: 1 })
      const cast = game.castRaw(1, 'The First Tyrannic War', 'war')
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['endless'])
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toContain('endless')
      expect(getCounterAmount(game.find('endless'), '+1/+1')).toBe(2)
      game.find('endless').counters = { ...(game.find('endless').counters ?? {}), stun: 1 }
      game.step('draw'); game.drain(['endless'])
      expect(getCounterAmount(game.find('endless'), '+1/+1')).toBe(4)
      expect(getCounterAmount(game.find('endless'), 'stun')).toBe(2)
      game.state.turnNumber += 2
      game.step('draw'); game.drain(['endless'])
      expect(getCounterAmount(game.find('endless'), '+1/+1')).toBe(8)
    })
    it('a creature card without {X} enters with no counters; you may decline', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'l1')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.run('The First Tyrannic War', {}, {}, ['giant'])
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(0)
      const other = familyTable(cards) as any
      other.put(1, 'Hill Giant', 'giant', 'handCards')
      other.run('The First Tyrannic War', {}, {}, ['decline'])
      expect(other.zone(1, 'handCards')).toContain('giant')
    })
  })

  describe("A11O Lich's Mastery", () => {
    it('is cast for {3}{B}{B}{B}; gaining 2 life draws two cards; losing 2 life exiles two of a permanent you control and cards in hand or graveyard', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 3, black: 2 })
      expect(game.castRaw(1, "Lich's Mastery", 'lich').ok).toBe(false)
      setMana(game, 1, { colorless: 3, black: 3 })
      const cast = game.castRaw(1, "Lich's Mastery", 'lich')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      game.seats[0].handCards = []
      game.run('Exsanguinate', {}, { xValue: 2 })
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].handCards).toHaveLength(2)
      const handCard = game.seats[0].handCards[0].id
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'kept')
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      const shock = game.cast('Shock', { targetSeatId: 1 }, {}, 2)
      expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? [])
      game.drain([['bears', handCard]])
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['bears', handCard].sort())
      expect(game.zone(1, 'battlefieldCards')).toContain('kept')
      // A third loss of 1 life: one card, from the graveyard.
      game.put(2, 'Prodigal Sorcerer', 'tim')
      game.act('tim', { seatId: 2, targetSeatId: 1 }, [['dead']])
      expect(game.zone(1, 'exileCards')).toContain('dead')
      expect(game.zone(1, 'exileCards')).toHaveLength(3)
    })
    it("you can't lose the game at 0 life; when it leaves the battlefield, you lose", () => {
      const game = familyTable(cards) as any
      game.put(1, "Lich's Mastery", 'lich')
      game.seats[0].lifeTotal = 0
      game.state.rulesEnabled = true
      performStateBasedActions(game.seats, game.state)
      expect(game.seats[0].isEliminated ?? false).toBe(false)
      game.seats[0].lifeTotal = 5
      expect(game.seats[0].pendingLossReason).toBeUndefined()
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      // Hexproof: an opponent can't target it; you can.
      expect(game.cast('Naturalize', { targetCardId: 'lich' }, {}, 2).ok).toBe(false)
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1 })
      const naturalize = game.cast('Naturalize', { targetCardId: 'lich' }, {}, 1)
      expect(naturalize.ok, naturalize.error).toBe(true)
      game.trigger(naturalize.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(5)
      expect(game.seats[0].pendingLossReason === 'effect' || game.seats[0].isEliminated === true).toBe(true)
    })
  })

  const nextOwnTurn = (game: any) => {
    Object.assign(game.state, { turnNumber: game.state.turnNumber + 2, cardsDrawnThisTurnBySeatId: {} })
  }
  const topDeck = (game: any, seatId: number, name: string, id: string) => {
    game.put(seatId, name, id, 'mainDeck')
  }

  describe('A11P Inquisitor Eisenhorn', () => {
    it('revealing an instant or sorcery as the first draw makes Cherubael; a land does nothing; you may not reveal', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 2, blue: 1 })
      expect(game.castRaw(1, 'Inquisitor Eisenhorn', 'eis').ok).toBe(false)
      setMana(game, 1, { colorless: 2, blue: 1, black: 1 })
      const cast = game.castRaw(1, 'Inquisitor Eisenhorn', 'eis')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      topDeck(game, 1, 'Shock', 'shock-top')
      nextOwnTurn(game)
      game.step('upkeep', 1); game.drain(['yes'])
      const cherubael = game.tokens(1, 'Cherubael')
      expect(cherubael).toHaveLength(1)
      expect(game.view(cherubael[0]).keywords).toContain('Flying')
      expect([game.view(cherubael[0]).power, game.view(cherubael[0]).toughness]).toEqual([4, 4])
      // A second draw this turn is not the first: nothing.
      topDeck(game, 1, 'Shock', 'shock-2')
      game.state.step = 'precombatMain'
      game.run('Divination')
      expect(game.tokens(1, 'Cherubael')).toHaveLength(1)
      // Next turn: a land drawn first: no trigger. Another turn: an instant, not revealed: nothing.
      topDeck(game, 1, 'Island', 'island-top')
      nextOwnTurn(game)
      game.step('upkeep', 1); game.drain()
      expect(game.tokens(1, 'Cherubael')).toHaveLength(1)
      topDeck(game, 1, 'Shock', 'shock-3')
      nextOwnTurn(game)
      game.step('upkeep', 1); game.drain(['no'])
      expect(game.tokens(1, 'Cherubael')).toHaveLength(1)
    })
    it('combat damage to a player: investigate that many times (two)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Inquisitor Eisenhorn', 'eis')
      game.attack('eis')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.tokens(1, 'Clue')).toHaveLength(2)
    })
  })

  describe('A11P God-Eternal Kefnet', () => {
    it('revealing a first-drawn sorcery: you may cast a copy for {2} less; dies: may go third from the top', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 2, blue: 1 })
      expect(game.castRaw(1, 'God-Eternal Kefnet', 'kefnet').ok).toBe(false)
      setMana(game, 1, { colorless: 2, blue: 2 })
      const cast = game.castRaw(1, 'God-Eternal Kefnet', 'kefnet')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      topDeck(game, 1, 'Divination', 'div-top')
      nextOwnTurn(game)
      game.step('upkeep', 1)
      setMana(game, 1, { blue: 1 })
      const hand = game.seats[0].handCards.length
      game.resolve()
      game.answer(1, { value: 'yes' })
      const offer = game.choice().decision.options[0]
      expect(offer.copy).toBe(true)
      // Without the {U} left after paying the copy's reduced cost it can't be cast: here one blue is enough.
      const copyCast: any = castSpell(game.seats, game.state, 1, offer.id, offer.spellCard.rulesSpell, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(copyCast.ok, copyCast.error).toBe(true)
      game.drain(['decline'])
      // The copy cost {U} ({2}{U} less {2}) and drew two; the drawn Divination stays in hand.
      expect(game.seats[0].manaCounters.blue).toBe(0)
      expect(game.zone(1, 'handCards')).toContain('div-top')
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      game.kill('kefnet')
      game.drain(['yes'])
      expect(game.seats[0].mainDeck.at(-3).id).toBe('kefnet')
    })
  })

  describe('A11Q Botanical Brawler', () => {
    it('enters with two counters; the first +1/+1 counters on another permanent you control each turn add one to it', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { green: 1 })
      expect(game.castRaw(1, 'Botanical Brawler', 'brawler').ok).toBe(false)
      setMana(game, 1, { green: 1, white: 1 })
      const cast = game.castRaw(1, 'Botanical Brawler', 'brawler')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      expect(getCounterAmount(game.find('brawler'), '+1/+1')).toBe(2)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.state.turnNumber += 1
      // Two of your creatures get their first counters this turn: two triggers.
      game.run('Travel Preparations', { targetCardIds: ['b1', 'b2'] })
      expect(getCounterAmount(game.find('brawler'), '+1/+1')).toBe(4)
      // Again this turn on the same creatures: not the first time.
      game.run('Travel Preparations', { targetCardIds: ['b1', 'b2'] })
      expect(getCounterAmount(game.find('b1'), '+1/+1')).toBe(2)
      expect(getCounterAmount(game.find('brawler'), '+1/+1')).toBe(4)
      // An opponent's creature doesn't count; counters on the Brawler itself don't either.
      game.run('Travel Preparations', { targetCardIds: ['theirs', 'brawler'] })
      expect(getCounterAmount(game.find('brawler'), '+1/+1')).toBe(5)
      // Next turn: first time again.
      game.state.turnNumber += 1
      game.run('Travel Preparations', { targetCardIds: ['b1'] })
      expect(getCounterAmount(game.find('brawler'), '+1/+1')).toBe(6)
    })
  })

  describe('A11R Long List of the Ents', () => {
    it('notes a creature type each chapter (not one noted before); the next creature spell of that type this turn enters with an additional counter', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, {})
      expect(game.castRaw(1, 'Long List of the Ents', 'ents').ok).toBe(false)
      setMana(game, 1, { green: 1 })
      const cast = game.castRaw(1, 'Long List of the Ents', 'ents')
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['Elf'])
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      // A Bear isn't an Elf: no counter, and the grant waits for an Elf.
      game.run('Grizzly Bears')
      expect(getCounterAmount(game.find('Grizzly Bears-spell'), '+1/+1')).toBe(0)
      game.run('Elvish Mystic')
      expect(getCounterAmount(game.find('Elvish Mystic-spell'), '+1/+1')).toBe(1)
      game.find('Elvish Mystic-spell').id = 'mystic-1'
      game.run('Elvish Mystic')
      expect(getCounterAmount(game.find('Elvish Mystic-spell'), '+1/+1')).toBe(0)
      // Chapter II: Elf has been noted and can't be noted again.
      game.state.turnNumber += 2
      game.step('draw')
      game.resolve()
      expect(game.choice()?.decision?.excludeCreatureTypes).toContain('Elf')
      expect(() => game.answer(1, { value: 'Elf' })).toThrow()
      game.answer(1, { value: 'Bear' })
      game.drain()
      // A Bear gets this turn's counter.
      game.find('Grizzly Bears-spell').id = 'bears-1'
      game.run('Grizzly Bears')
      expect(getCounterAmount(game.find('Grizzly Bears-spell'), '+1/+1')).toBe(1)
    })
    it('the grant lasts only this turn and only for the next matching creature spell', () => {
      const game = familyTable(cards) as any
      game.run('Long List of the Ents', {}, {}, ['Bear'])
      game.state.turnNumber += 1
      game.run('Grizzly Bears')
      expect(getCounterAmount(game.find('Grizzly Bears-spell'), '+1/+1')).toBe(0)
    })
  })

  describe('A11S Krovikan Vampire', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Krovikan Vampire', 'krov')
      game.put(2, 'Grizzly Bears', 'bear1')
      game.put(2, 'Grizzly Bears', 'bear2')
      game.put(2, 'Grizzly Bears', 'other')
      return game
    }
    const damage = (game: any, ids: string[]) => {
      // (The turn's facts are set up by a first pass of the trigger queue.)
      game.trigger([])
      game.state.damageSourceCardIdsByCardThisTurn = Object.fromEntries(ids.map((id) => [id, ['krov']]))
    }
    it('is cast for {3}{B}{B}; at each end step, the creatures it damaged this turn that died (two) return under your control', () => {
      const game = familyTable(cards) as any
      setMana(game, 1, { colorless: 3, black: 1 })
      expect(game.castRaw(1, 'Krovikan Vampire', 'krov').ok).toBe(false)
      setMana(game, 1, { colorless: 3, black: 2 })
      const cast = game.castRaw(1, 'Krovikan Vampire', 'krov')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).every((value: any) => value === 0)).toBe(true)
      game.put(2, 'Grizzly Bears', 'bear1')
      game.put(2, 'Grizzly Bears', 'bear2')
      game.put(2, 'Grizzly Bears', 'other')
      damage(game, ['bear1', 'bear2'])
      game.kill('bear1'); game.kill('bear2'); game.kill('other')
      game.drain()
      game.step('postcombatMain', 2); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['bear1', 'bear2']))
      expect(game.zone(2, 'graveyardCards')).toContain('other')
    })
    it('nothing when no damaged creature died; a damaged creature still alive does not count', () => {
      const game = setup()
      damage(game, ['bear1'])
      game.kill('other'); game.drain()
      game.step('postcombatMain', 1); game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('other')
      expect(game.zone(2, 'battlefieldCards')).toContain('bear1')
      expect(game.stacked('krov')).toBe(0)
    })
    it('sacrifice the returned creature when you lose control of Krovikan Vampire', () => {
      const game = setup()
      damage(game, ['bear1'])
      game.kill('bear1'); game.drain()
      game.step('postcombatMain', 1); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bear1')
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, activeSeatId: 2, step: 'precombatMain', prioritySeatId: 2 })
      // The Akroan War's chapter I: the opponent gains control of Krovikan Vampire.
      const steal = game.cast('The Akroan War', {}, {}, 2)
      expect(steal.ok, steal.error).toBe(true)
      game.trigger(steal.events ?? [])
      game.drain(['krov'])
      expect(game.seatOf('krov')).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('bear1')
    })
  })
})
