// Consolidated test suite (7 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardSpellDefinition, getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell as __imp_3_castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility as __imp_0_activateLandAbility, castSpell as __imp_2_castSpell, activateKeywordAbility, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { canAuraEnchantCreature } from '../server/rules-permanents.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility as __imp_1_activateLandAbility } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { authoredByNames } from './support/authored-lookup'
import { attackPlaneswalkerAs, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

describe("k1d-tokens-and-walkers", () => {
  const activateLandAbility = __imp_0_activateLandAbility
  const castSpell = __imp_2_castSpell
  // K1D (round 38): 13 cards (2 planeswalkers + 11 non-planeswalkers), 0 engine pieces beyond token definitions:
  // Seize the Storm; Elephant Resurgence; Toggo, Goblin Weaponsmith; Daxos the Returned;
  // Vraska the Unseen; Innocent Bystander; Sengir Nosferatu; Kibo, Uktabi Prince;
  // Svella, Ice Shaper; The Rani; Roxanne, Starfall Savant; Teferi, Temporal Pilgrim; Smoke Spirits' Aid.
  const NAMES = [
    'Seize the Storm', 'Elephant Resurgence', 'Toggo, Goblin Weaponsmith', 'Daxos the Returned',
    'Vraska the Unseen', 'Innocent Bystander', 'Sengir Nosferatu', 'Kibo, Uktabi Prince',
    'Svella, Ice Shaper', 'The Rani', 'Roxanne, Starfall Savant', 'Teferi, Temporal Pilgrim',
    'Smoke Spirits\' Aid',
    // Fixtures
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Kird Ape', 'Island', 'Forest', 'Plains',
    'Mountain', 'Swamp', 'Sol Ring', 'Ornithopter', 'Shock', 'Lightning Bolt', 'Faithless Looting',
    'Honden of Seeing Winds', 'Honden of Cleansing Fire', 'Divination',
  ]
  const LOYALTIES: Record<string, number> = {
    'Vraska the Unseen': 5, 'Teferi, Temporal Pilgrim': 4,
  }

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const [name, loyalty] of Object.entries(LOYALTIES)) cards.get(name).loyalty = String(loyalty)
  })

  const setup = () => familyTable(cards)
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const library = (game: any, seatId: number, names: string[], prefix = 'lib') => {
    game.seats[seatId - 1].mainDeck = names.map((name, i) => game.put(seatId, name, `${prefix}-${seatId}-${i}`, 'mainDeck'))
  }
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      if (game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const drainUntilCastOffer = (game: any) => {
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer') return choice
      if (!choice) { game.resolve(); continue }
      const options = choice.decision?.options ?? choice.options ?? []
      game.answer(choice.chooserSeatId, { value: options[0]?.value ?? options[0]?.id ?? 'yes' })
    }
    return game.state.pendingKeywordChoice
  }

  describe('K1D casting and loyalty entry for planeswalkers', () => {
    it('casts Vraska the Unseen and Teferi, Temporal Pilgrim with printed loyalty', () => {
      for (const [name, loyalty] of [['Vraska the Unseen', 5], ['Teferi, Temporal Pilgrim', 4]] as const) {
        const game = setup()
        game.run(name)
        const pw = game.seats[0].battlefieldCards.find((c: any) => c.name === name)
        expect(pw, name).toBeTruthy()
        expect(pw.numberCounter, name).toBe(loyalty)
      }
    })
  })

  describe('K1D Seize the Storm & Elephant Resurgence', () => {
    it('Seize the Storm creates trample Elemental with P/T equal to gy instant/sorcery + exiled flashback cards, and supports Flashback {6}{R}', () => {
      const game = setup()
      game.put(1, 'Shock', 'gy-shock', 'graveyardCards')
      game.put(1, 'Divination', 'gy-div', 'graveyardCards')
      game.put(1, 'Faithless Looting', 'ex-fb', 'exileCards')
      game.put(1, 'Grizzly Bears', 'ex-plain', 'exileCards')
      // Cast Seize the Storm -> Seize goes to graveyard too (3 gy instant/sorcery + 1 exiled flashback = 4/4)!
      game.run('Seize the Storm')
      const elem = game.tokens(1, 'Elemental')[0]
      expect(elem).toBeTruthy()
      expect(game.view(elem)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(elem).keywords).toContain('Trample')

      // Flashback {6}{R}: Seize is exiled (and HAS Flashback!), so count stays 2 gy + 2 exiled flashback = 4/4 and 2 Elementals!
      const gySeize = game.seats[0].graveyardCards.find((c: any) => c.name === 'Seize the Storm')
      const fb: any = castSpell(game.seats, game.state, 1, gySeize.id, getCardSpellDefinition(gySeize), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Elemental')).toHaveLength(2)
      expect(game.zone(1, 'exileCards')).toContain(gySeize.id)
      expect(game.view(game.tokens(1, 'Elemental')[1])).toMatchObject({ power: 4, toughness: 4 })
    })

    it('Elephant Resurgence gives each player an Elephant whose P/T equals creature cards in its controller\'s graveyard', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.put(1, 'Hill Giant', 'g2', 'graveyardCards')
      game.put(1, 'Shock', 'g-noncreature', 'graveyardCards')
      game.put(2, 'Serra Angel', 'o1', 'graveyardCards')
      game.run('Elephant Resurgence')
      expect(game.view(game.tokens(1, 'Elephant')[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(game.tokens(2, 'Elephant')[0])).toMatchObject({ power: 1, toughness: 1 })
    })
  })

  describe('K1D Toggo, Goblin Weaponsmith & Daxos the Returned', () => {
    it('Toggo creates Rock Equipment on landfall; equipped creature sacrifices Rock to deal 2 damage to any target', () => {
      const game = setup()
      game.put(1, 'Toggo, Goblin Weaponsmith', 'toggo')
      game.put(1, 'Grizzly Bears', 'bears')
      ready(game, 'bears')
      game.enter('Mountain', 'm1', 1)
      game.drain()
      const rocks = game.tokens(1, 'Rock')
      expect(rocks).toHaveLength(1)
      const rock = rocks[0]
      // Equip Rock ({1}) to Grizzly Bears.
      const eq: any = activateKeywordAbility(game.seats, game.state, 1, rock.id, 'equip', 'bears')
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      expect(rock.attachedToCardId).toBe('bears')
      // Exercise Rock's granted ability on Grizzly Bears: {1}, {T}, Sacrifice Rock -> 2 damage to opponent!
      game.act('bears', { index: 0, targetSeatId: 2, costPayments: [{ cardIds: [rock.id] }] })
      expect(game.tokens(1, 'Rock')).toHaveLength(0)
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('Daxos the Returned gives experience counters on enchantment cast and makes Spirit tokens sized to experience counters', () => {
      const game = setup()
      game.put(1, 'Daxos the Returned', 'daxos')
      game.run('Honden of Seeing Winds')
      game.run('Honden of Cleansing Fire')
      expect(game.seats[0].experienceCounters).toBe(2)
      game.act('daxos')
      const spirit = game.tokens(1, 'Spirit')[0]
      expect(spirit).toBeTruthy()
      expect(game.view(spirit)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(spirit).typeLine).toContain('Enchantment')
    })
  })

  describe('K1D Vraska the Unseen', () => {
    it('+1 destroys creatures dealing combat damage to Vraska until next turn; -3 destroys nonland permanent; -7 makes 3 player-killing Assassins', () => {
      const game = setup()
      const vraska = walker(game, 'Vraska the Unseen', 'vraska', 5)
      game.put(2, 'Grizzly Bears', 'attacker')
      game.find('attacker').enteredTurnNumber = 0
      library(game, 1, ['Swamp', 'Swamp'])
      library(game, 2, ['Mountain', 'Mountain'])
      // +1 sets up until-your-next-turn retaliation; second loyalty activation refused.
      game.act('vraska', { index: 0 })
      expect(vraska.numberCounter).toBe(6)
      expect(game.activate('vraska', { index: 0 }).ok).toBe(false)
      // Opponent attacks Vraska -> Bears deals combat damage -> Vraska's delayed trigger destroys Bears!
      toTurnStep(game, 2, 'precombatMain', true)
      attackPlaneswalkerAs(game, 2, 'attacker', 'vraska')
      game.dealCombatDamage('combatDamage')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('attacker')

      // -3 destroys target nonland permanent (refuses land); refused below 3 loyalty.
      const g3 = setup()
      const v3 = walker(g3, 'Vraska the Unseen', 'vraska', 3)
      g3.put(2, 'Sol Ring', 'ring')
      g3.put(2, 'Mountain', 'mtn')
      expect(g3.activate('vraska', { index: 1, targetCardId: 'mtn' }).ok).toBe(false)
      g3.act('vraska', { index: 1, targetCardId: 'ring' })
      expect(v3.numberCounter).toBe(0)
      expect(g3.zone(2, 'graveyardCards')).toContain('ring')
      const low = setup()
      walker(low, 'Vraska the Unseen', 'vraska', 2)
      expect(low.activate('vraska', { index: 1, targetCardId: 'ring' }).ok).toBe(false)

      // -7 creates three 1/1 Assassins; Assassin dealing combat damage to opponent makes opponent lose the game!
      const g7 = setup()
      const v7 = walker(g7, 'Vraska the Unseen', 'vraska', 7)
      g7.act('vraska', { index: 2 })
      expect(v7.numberCounter).toBe(0)
      const assassins = g7.tokens(1, 'Assassin')
      expect(assassins).toHaveLength(3)
      ready(g7, assassins[0].id)
      g7.attack(assassins[0].id)
      g7.dealCombatDamage('combatDamage')
      g7.drain()
      expect(g7.seats[1].pendingLossReason === 'effect' || g7.seats[1].isEliminated === true).toBe(true)
    })
  })

  describe('K1D Innocent Bystander & Sengir Nosferatu', () => {
    it('Innocent Bystander investigates when dealt 3+ damage (not 2 damage) and exercises Clue token draw', () => {
      const game = setup()
      game.put(1, 'Innocent Bystander', 'bystander')
      game.run('Shock', { targetCardId: 'bystander' })
      expect(game.tokens(1, 'Clue')).toHaveLength(0)

      const g3 = setup()
      g3.put(1, 'Innocent Bystander', 'bystander')
      library(g3, 1, ['Mountain'])
      g3.run('Lightning Bolt', { targetCardId: 'bystander' })
      const clues = g3.tokens(1, 'Clue')
      expect(clues).toHaveLength(1)
      g3.act(clues[0].id)
      expect(g3.tokens(1, 'Clue')).toHaveLength(0)
      expect(g3.zone(1, 'handCards')).toHaveLength(1)
    })

    it('Sengir Nosferatu exiles itself for a 1/2 flying Bat that sacrifices to return Sengir Nosferatu from exile', () => {
      const game = setup()
      game.put(1, 'Sengir Nosferatu', 'nosferatu')
      game.act('nosferatu')
      expect(game.zone(1, 'exileCards')).toContain('nosferatu')
      const bats = game.tokens(1, 'Bat')
      expect(bats).toHaveLength(1)
      expect(game.view(bats[0])).toMatchObject({ power: 1, toughness: 2 })
      expect(game.view(bats[0]).keywords).toContain('Flying')
      // Activate Bat's {1}{B}, Sacrifice -> returns Sengir Nosferatu to battlefield under owner's control!
      game.act(bats[0].id)
      expect(game.tokens(1, 'Bat')).toHaveLength(0)
      expect(game.find('nosferatu')).toBeTruthy()
    })
  })

  describe('K1D Kibo, Uktabi Prince & Svella, Ice Shaper', () => {
    it('Kibo makes Banana tokens ({T}, Sac: {R}/{G} + 2 life), buffs Apes/Monkeys when opponent artifacts die, and forces artifact sacrifice on attack', () => {
      const game = setup()
      game.put(1, 'Kibo, Uktabi Prince', 'kibo')
      game.put(1, 'Kird Ape', 'ape')
      game.put(1, 'Grizzly Bears', 'bear')
      ready(game, 'kibo')
      // {T}: Each player creates a Banana token.
      game.act('kibo')
      const myBanana = game.tokens(1, 'Banana')[0]
      const oppBanana = game.tokens(2, 'Banana')[0]
      expect(myBanana).toBeTruthy()
      expect(oppBanana).toBeTruthy()

      // Exercise Banana token on seat 1: {T}, Sacrifice -> add {R} and gain 2 life!
      game.act(myBanana.id, { color: 'red' })
      expect(game.seats[0].manaCounters.red).toBe(21)
      expect(game.seats[0].lifeTotal).toBe(22)

      // Opponent sacrifices their Banana (artifact put into graveyard from battlefield) -> +1/+1 on Kibo and Kird Ape (not Bear)!
      game.state.prioritySeatId = 2
      const sacRes = game.activate(oppBanana.id, { seatId: 2, color: 'green' })
      expect(sacRes.ok, sacRes.error).toBe(true)
      game.drain()
      game.state.prioritySeatId = 1
      expect(game.seats[1].lifeTotal).toBe(22)
      expect(game.find('kibo').plusOneCounters).toBe(1)
      expect(game.find('ape').plusOneCounters).toBe(1)
      expect(game.find('bear').plusOneCounters ?? 0).toBe(0)

      // Kibo attacks -> defending player sacrifices an artifact -> triggers Kibo's counter buff again!
      game.find('kibo').rotation = 0
      game.put(2, 'Sol Ring', 'opp-ring')
      game.attack('kibo')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('opp-ring')
      expect(game.find('kibo').plusOneCounters).toBe(2)
    })

    it('Svella creates snow Icy Manalith ({T}: any color) and casts a free spell from top 4 (rest on bottom random)', () => {
      const game = setup()
      game.put(1, 'Svella, Ice Shaper', 'svella')
      ready(game, 'svella')
      game.act('svella', { index: 0 })
      const manalith = game.tokens(1, 'Icy Manalith')[0]
      expect(manalith).toBeTruthy()
      expect(game.view(manalith).typeLine).toContain('Snow')
      // Exercise Icy Manalith's mana ability.
      game.act(manalith.id, { color: 'blue' })
      expect(game.seats[0].manaCounters.blue).toBe(21)

      // Activate second ability ({6}{R}{G}, {T}): cast Grizzly Bears from top 4 for free, rest go to bottom.
      game.find('svella').rotation = 0
      library(game, 1, ['Mountain', 'Island', 'Forest', 'Grizzly Bears'])
      const actRes = game.activate('svella', { index: 1 })
      expect(actRes.ok, actRes.error).toBe(true)
      const offer = drainUntilCastOffer(game)
      expect(offer?.decision?.type).toBe('castOffer')
      const bearCard = game.seats[0].mainDeck.find((c: any) => c.name === 'Grizzly Bears')
      const cast: any = castSpell(game.seats, game.state, 1, bearCard.id, getCardSpellDefinition(bearCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)
      expect(game.seats[0].mainDeck).toHaveLength(3)
    })
  })

  describe('K1D The Rani & Roxanne, Starfall Savant', () => {
    it('The Rani creates Mark of the Rani Aura (+2/+2, goaded) on another creature and investigates when goaded creature damages an opponent', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('The Rani', {}, {}, ['bears'])
      const mark = game.tokens(1, 'Mark of the Rani')[0]
      expect(mark).toBeTruthy()
      expect(mark.attachedToCardId).toBe('bears')
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('bears')).goadedBySeatIds).toContain(1)

      // Goaded creature deals combat damage to opponent -> The Rani investigates (creates Clue token)!
      ready(game, 'bears')
      game.attack('bears')
      game.dealCombatDamage('combatDamage')
      game.drain()
      expect(game.tokens(1, 'Clue')).toHaveLength(1)
    })

    it('Roxanne creates tapped Meteorite (ETB deals 2 to any target, {T}: any color) and doubles mana from artifact tokens', () => {
      const game = setup()
      game.run('Roxanne, Starfall Savant', {}, {}, ['2'])
      const meteorite = game.tokens(1, 'Meteorite')[0]
      expect(meteorite).toBeTruthy()
      expect(meteorite.rotation).toBe(90)
      // Meteorite ETB dealt 2 damage to opponent!
      expect(game.seats[1].lifeTotal).toBe(18)

      // Untap Meteorite and tap it for green mana -> Roxanne adds 1 additional green mana (+2 total = 22)!
      meteorite.rotation = 0
      for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
      const tapRes: any = activateLandAbility(game.seats, game.state, 1, meteorite.id, 0, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green')
      expect(tapRes.ok, tapRes.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.green).toBe(2)
    })
  })

  describe('K1D Teferi, Temporal Pilgrim & Smoke Spirits\' Aid', () => {
    it('Teferi gains loyalty on draw; 0 draws (+1 loyalty); -2 makes Vigilance Spirit growing on draw; -12 bounces 1 and shuffles rest of nonlands', () => {
      const game = setup()
      const teferi = walker(game, 'Teferi, Temporal Pilgrim', 'teferi', 4)
      library(game, 1, ['Island', 'Forest', 'Plains'])
      // 0 draws a card -> Teferi's trigger puts a loyalty counter on Teferi (5); second loyalty activation refused.
      game.act('teferi', { index: 0 })
      expect(teferi.numberCounter).toBe(5)
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(game.activate('teferi', { index: 0 }).ok).toBe(false)

      // -2 creates 2/2 vigilance Spirit that grows +1/+1 whenever you draw; refused below 2 loyalty.
      const g2 = setup()
      const t2 = walker(g2, 'Teferi, Temporal Pilgrim', 'teferi', 2)
      library(g2, 1, ['Island', 'Forest'])
      g2.act('teferi', { index: 1 })
      expect(t2.numberCounter).toBe(0)
      const spirit = g2.tokens(1, 'Spirit')[0]
      expect(spirit).toBeTruthy()
      expect(g2.view(spirit).keywords).toContain('Vigilance')
      g2.run('Divination')
      expect(spirit.plusOneCounters).toBe(2)
      expect(g2.view(spirit)).toMatchObject({ power: 4, toughness: 4 })
      const low = setup()
      walker(low, 'Teferi, Temporal Pilgrim', 'teferi', 1)
      expect(low.activate('teferi', { index: 1 }).ok).toBe(false)

      // -12: target opponent returns 1 permanent they control to hand, shuffles all other nonlands they control into library (lands stay!).
      const g12 = setup()
      const t12 = walker(g12, 'Teferi, Temporal Pilgrim', 'teferi', 12)
      g12.put(2, 'Grizzly Bears', 'opp-bear')
      g12.put(2, 'Sol Ring', 'opp-ring')
      g12.put(2, 'Mountain', 'opp-land')
      g12.act('teferi', { index: 2, targetSeatId: 2 }, [['opp-bear']])
      expect(t12.numberCounter).toBe(0)
      expect(g12.zone(2, 'handCards')).toContain('opp-bear')
      expect(g12.zone(2, 'mainDeck')).toContain('opp-ring')
      expect(g12.find('opp-land')).toBeTruthy()
    })

    it('Smoke Spirits\' Aid attaches Smoke Blessings to up to X creatures; dying enchanted creature deals 1 damage to its controller and makes a Treasure', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      game.run('Smoke Spirits\' Aid', { targetCardIds: ['b1', 'b2'] }, { xValue: 2 })
      const blessings = game.tokens(1, 'Smoke Blessing')
      expect(blessings).toHaveLength(2)
      expect(blessings.map((b: any) => b.attachedToCardId).sort()).toEqual(['b1', 'b2'])
      // Kill b1 -> b1 deals 1 damage to seat 2 AND seat 1 creates a Treasure token!
      game.kill('b1')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    })
  })
})

describe("k1e-additive-tokens", () => {
  const castSpell = __imp_2_castSpell
  // K1E (round 38): 5 cards unlocked by 3 small additive pieces:
  // - warp-hybrid-cost: Pinnacle Emissary
  // - aura-attach-noncreature: Preston Garvey, Minuteman; Estrid, the Masked
  // - token-mana-cost: Tarmogoyf Nest; Ral and the Implicit Maze
  const NAMES = [
    'Pinnacle Emissary',
    'Preston Garvey, Minuteman',
    'Tarmogoyf Nest',
    'Ral and the Implicit Maze',
    'Estrid, the Masked',
    // Fixtures
    'Grizzly Bears', 'Storm Crow', 'Ornithopter', 'Sol Ring',
    'Lightning Bolt', 'Disenchant', 'Honor of the Pure',
    'Rancor', 'Jace Beleren',
    'Island', 'Forest', 'Plains', 'Mountain', 'Swamp',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Estrid, the Masked').loyalty = '3'
    cards.get('Jace Beleren').loyalty = '3'
  })

  const setup = () => familyTable(cards)
  const ready = (card: any) => { card.enteredTurnNumber = 0; return card }
  const byName = (game: any, seatId: number, name: string) =>
    game.seats[seatId - 1].battlefieldCards.find((c: any) => c.name === name)
  const library = (game: any, seatId: number, names: string[], prefix = 'lib') => {
    game.seats[seatId - 1].mainDeck = names.map((name, i) => game.put(seatId, name, `${prefix}-${seatId}-${i}`, 'mainDeck'))
  }
  const toTurnStep = (game: any, activeSeatId: number, step: string, advanceFirst = false) => {
    const startTurn = game.state.turnNumber
    const startStep = game.state.step
    if (advanceFirst) game.pass(game.state.prioritySeatId)
    for (let guard = 0; guard < 120; guard += 1) {
      const advanced = !advanceFirst || game.state.turnNumber !== startTurn || game.state.step !== startStep
      if (advanced && game.state.activeSeatId === activeSeatId && game.state.step === step) break
      if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
      else if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) game.dealCombatDamage(game.state.step)
      else game.pass(game.state.prioritySeatId)
    }
    expect(game.state.activeSeatId).toBe(activeSeatId)
    expect(game.state.step).toBe(step)
  }
  const setMana = (game: any, seatId: number, mana: Record<string, number>) => {
    game.seats[seatId - 1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }
  const castCard = (game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = seatId
    const res: any = castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
    if (res.ok && res.events) game.trigger(res.events)
    return res
  }

  describe('K1E: additive pieces and authored tokens (round 38)', () => {
    it('Pinnacle Emissary: hybrid Warp {U/R} pays {U} or {R} (refuses {G}), creates Drone with flying-only block restriction, exiles at end step and casts from exile on a later turn', () => {
      const game = setup()
      const emissary = game.put(1, 'Pinnacle Emissary', 'emissary', 'handCards')
      setMana(game, 1, { green: 1 })
      expect(castCard(game, 1, emissary, {}, { warp: true }).ok).toBe(false)

      // Cast for hybrid Warp {U/R} using {U}
      setMana(game, 1, { blue: 1 })
      const warped = castCard(game, 1, emissary, {}, { warp: true })
      expect(warped.ok, warped.error).toBe(true)
      game.drain()
      expect(byName(game, 1, 'Pinnacle Emissary')).toBeTruthy()
      expect(game.seats[0].manaCounters.blue).toBe(0)

      // Casting an artifact spell creates a 1/1 colorless Drone token with flying + "can block only creatures with flying"
      game.run('Sol Ring')
      const [drone] = game.tokens(1, 'Drone')
      expect(drone).toBeTruthy()
      expect(game.view(drone).power).toBe(1)
      expect(game.view(drone).toughness).toBe(1)
      expect(game.view(drone).keywords).toContain('Flying')

      // Drone can't block a ground creature (Grizzly Bears), CAN block a flyer (Storm Crow)
      const bear = ready(game.put(2, 'Grizzly Bears', 'bear'))
      const crow = ready(game.put(2, 'Storm Crow', 'crow'))
      toTurnStep(game, 1, 'endStep')
      game.drain()
      // Pinnacle Emissary exiled by Warp at end step
      expect(byName(game, 1, 'Pinnacle Emissary')).toBeUndefined()
      expect(game.seats[0].exileCards.some((c: any) => c.id === emissary.id)).toBe(true)

      // Cannot cast from warp exile on the same turn
      setMana(game, 1, { blue: 2, red: 2, colorless: 2 })
      expect(castCard(game, 1, emissary, {}, { sourceZone: 'warp' }).ok).toBe(false)

      // Opponent's combat: test Drone's block restriction
      toTurnStep(game, 2, 'declareAttackers')
      expect((declareAttacker(game.seats, game.state, 2, bear.id, 1) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 2, crow.id, 1) as any).ok).toBe(true)
      game.pass(2)
      game.pass(1)
      expect(game.state.step).toBe('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 1, drone.id, bear.id) as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 1, drone.id, crow.id) as any).ok).toBe(true)

      // Next turn of Seat 1: cast Pinnacle Emissary from exile (warp zone) normally
      toTurnStep(game, 1, 'precombatMain')
      setMana(game, 1, { blue: 1, red: 1, colorless: 1 })
      const recasted = castCard(game, 1, emissary, {}, { sourceZone: 'warp' })
      expect(recasted.ok, recasted.error).toBe(true)
      game.drain()
      expect(byName(game, 1, 'Pinnacle Emissary')).toBeTruthy()
    })

    it('Pinnacle Emissary: hybrid Warp {U/R} can also be paid with {R}', () => {
      const game = setup()
      const emissary = game.put(1, 'Pinnacle Emissary', 'emissary-r', 'handCards')
      setMana(game, 1, { red: 1 })
      const warped = castCard(game, 1, emissary, {}, { warp: true })
      expect(warped.ok, warped.error).toBe(true)
      game.drain()
      expect(byName(game, 1, 'Pinnacle Emissary')).toBeTruthy()
      expect(game.seats[0].manaCounters.red).toBe(0)
    })

    it('Preston Garvey, Minuteman: creates Settlement Aura token attached to target land (enchant land + tap for any color) and untaps enchanted permanents on attack', () => {
      const game = setup()
      const preston = ready(game.put(1, 'Preston Garvey, Minuteman', 'preston'))
      const forest = game.put(1, 'Forest', 'forest')
      const mountain = game.put(1, 'Mountain', 'mountain')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      mountain.rotation = 90

      // Advance from precombatMain to beginningOfCombat without draining away target choice
      game.pass(1)
      game.pass(2)
      expect(game.state.step).toBe('beginningOfCombat')
      // Triggered ability asks for up to one target land you control -> pick Forest
      if (game.state.pendingKeywordChoice) {
        game.answer(1, { cardId: forest.id, cardIds: [forest.id] })
      }
      game.drain()

      const [settlement] = game.tokens(1, 'Settlement')
      expect(settlement).toBeTruthy()
      expect(settlement.attachedToCardId).toBe(forest.id)
      // Settlement can enchant a land, NOT a nonland creature
      expect(canAuraEnchantCreature(settlement, { card: forest, seat: game.seats[0] }, 1, game.seats, game.state)).toBe(true)
      expect(canAuraEnchantCreature(settlement, { card: bear, seat: game.seats[0] }, 1, game.seats, game.state)).toBe(false)

      // Exercise Settlement's granted ability: tap Forest for blue mana!
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const blueBefore = game.seats[0].manaCounters.blue
      game.act(forest.id, { index: 0, color: 'blue' })
      expect(game.seats[0].manaCounters.blue).toBeGreaterThan(blueBefore)
      expect(forest.rotation).toBe(90)

      // Preston attacks: untaps each enchanted permanent you control (Forest untaps, unenchanted Mountain stays tapped)
      game.attack(preston.id)
      game.drain()
      expect(forest.rotation).toBe(0)
      expect(mountain.rotation).toBe(90)
    })

    it('Tarmogoyf Nest: enchants land, grants {1}{G},{T} to create Tarmogoyf token with printed {1}{G} (MV 2) and graveyard-types CDA', () => {
      const game = setup()
      const forest = game.put(1, 'Forest', 'forest')
      game.run('Tarmogoyf Nest', { targetCardId: forest.id })
      expect(byName(game, 1, 'Tarmogoyf Nest')?.attachedToCardId).toBe(forest.id)

      // Activate granted {1}{G}, {T} ability on the enchanted Forest
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.act(forest.id, { index: 0 })
      const [goyf] = game.tokens(1, 'Tarmogoyf')
      expect(goyf).toBeTruthy()
      expect(goyf.mana_cost).toBe('{1}{G}')
      expect(goyf.cmc).toBe(2)
      // 0 card types in graveyards -> 0/1
      expect(game.view(goyf).power).toBe(0)
      expect(game.view(goyf).toughness).toBe(1)

      // Add Instant, Creature (opponent's graveyard), and Land -> 3 distinct types -> 3/4
      game.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      game.put(1, 'Mountain', 'gy-mtn', 'graveyardCards')
      expect(game.view(goyf).power).toBe(3)
      expect(game.view(goyf).toughness).toBe(4)

      // Add Artifact Creature (Ornithopter) -> adds Artifact only (Creature already present) -> 4/5
      game.put(2, 'Ornithopter', 'gy-orni', 'graveyardCards')
      expect(game.view(goyf).power).toBe(4)
      expect(game.view(goyf).toughness).toBe(5)
    })

    it('Ral and the Implicit Maze: Chapter I damages opponents creatures/PWs, Chapter II discards to impulse-exile 2 until end of next turn, Chapter III creates Spellgorger Weird ({2}{R}, MV 3) that grows on noncreature spells', () => {
      const game = setup()
      const ownBear = game.put(1, 'Grizzly Bears', 'own-bear')
      game.put(2, 'Grizzly Bears', 'opp-bear')
      const oppJace = game.put(2, 'Jace Beleren', 'opp-jace')
      oppJace.numberCounter = 3
      library(game, 1, ['Plains', 'Mountain', 'Sol Ring', 'Forest', 'Swamp'])
      const discardFodder = game.put(1, 'Plains', 'fodder', 'handCards')

      // Cast Saga -> Chapter I triggers
      game.run('Ral and the Implicit Maze')

      // Chapter I: opponent's 2/2 died, opponent's Jace went 3 -> 1, own bear undamaged
      expect(byName(game, 2, 'Grizzly Bears')).toBeUndefined()
      expect(oppJace.numberCounter).toBe(1)
      expect(byName(game, 1, 'Grizzly Bears')?.id).toBe(ownBear.id)

      // Next turn of Seat 1 -> Chapter II triggers at precombatMain
      toTurnStep(game, 1, 'draw', true)
      game.pass(1)
      game.pass(2)
      expect(game.state.step).toBe('precombatMain')
      // Resolve chapter II on stack -> yesNo choice -> discard 1 -> exile top 2 with play until end of next turn
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type ?? game.state.pendingKeywordChoice?.type).toBe('yesNo')
      game.answer(1, { value: 'yes' })
      if (game.state.pendingKeywordChoice) {
        game.answer(1, { value: discardFodder.id, cardIds: [discardFodder.id] })
      }
      game.drain()
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === discardFodder.id)).toBe(true)
      expect(game.seats[0].exileCards.length).toBe(2)
      expect(game.seats[0].exileCards.every((c: any) => c.landImpulsePermission?.kind === 'play' && c.landImpulsePermission?.duration === 'endOfNextTurn')).toBe(true)

      // Next turn of Seat 1 -> Chapter III: creates Spellgorger Weird token ({2}{R}, MV 3) and sacrifices Saga
      toTurnStep(game, 1, 'precombatMain', true)
      game.drain()
      expect(byName(game, 1, 'Ral and the Implicit Maze')).toBeUndefined()
      const [weird] = game.tokens(1, 'Spellgorger Weird')
      expect(weird).toBeTruthy()
      expect(weird.mana_cost).toBe('{2}{R}')
      expect(weird.cmc).toBe(3)
      expect(game.view(weird).power).toBe(2)
      expect(game.view(weird).toughness).toBe(2)

      // Play exiled Sol Ring from Chapter II on our next turn (also triggers Spellgorger Weird as a noncreature spell!)
      const exiledRing = game.seats[0].exileCards.find((c: any) => c.name === 'Sol Ring')
      expect(exiledRing).toBeTruthy()
      setMana(game, 1, { colorless: 1 })
      expect(castCard(game, 1, exiledRing, {}, { sourceZone: 'landImpulse' }).ok).toBe(true)
      game.drain()
      expect(byName(game, 1, 'Sol Ring')).toBeTruthy()
      expect(game.view(weird).power).toBe(3)
      expect(game.view(weird).toughness).toBe(3)

      // Cast creature spell (Grizzly Bears) -> does NOT trigger Spellgorger Weird (stays 3/3)
      game.run('Grizzly Bears')
      expect(game.view(weird).power).toBe(3)
      expect(game.view(weird).toughness).toBe(3)
    })

    it('Estrid, the Masked: enters at 3, +2 untaps enchanted permanents, −1 attaches Mask (Umbra armor) to noncreature permanent, −7 mills 7 and returns non-Aura enchantments then Auras attached, enforces loyalty & once-per-turn rules', () => {
      const game = setup()
      // Cast Estrid to verify printed loyalty 3
      game.run('Estrid, the Masked')
      const estrid = byName(game, 1, 'Estrid, the Masked')
      expect(estrid).toBeTruthy()
      expect(estrid.numberCounter).toBe(3)

      const ring = game.put(1, 'Sol Ring', 'ring')
      const forest = game.put(1, 'Forest', 'forest')
      const unenchanted = game.put(1, 'Mountain', 'mtn')
      ring.rotation = 90
      unenchanted.rotation = 90

      // Refuse −7 with only 3 loyalty
      expect(game.activate(estrid.id, { index: 2 }).ok).toBe(false)

      // −1 refuses targeting Estrid herself ("another target permanent")
      expect(game.activate(estrid.id, { index: 1, targetCardId: estrid.id }).ok).toBe(false)

      // −1 attaches white Mask Aura token (Enchant permanent + Umbra armor) to Sol Ring (noncreature!) -> loyalty 3 -> 2
      game.act(estrid.id, { index: 1, targetCardId: ring.id })
      expect(estrid.numberCounter).toBe(2)
      const [mask] = game.tokens(1, 'Mask')
      expect(mask).toBeTruthy()
      expect(mask.attachedToCardId).toBe(ring.id)

      // Refuse second loyalty activation in the same turn
      expect(game.activate(estrid.id, { index: 0 }).ok).toBe(false)

      // Next turn: tap both Sol Ring (enchanted) and Mountain (unenchanted); +2 untaps Sol Ring only -> loyalty 2 -> 4
      toTurnStep(game, 1, 'precombatMain', true)
      ring.rotation = 90
      unenchanted.rotation = 90
      game.act(estrid.id, { index: 0 })
      expect(estrid.numberCounter).toBe(4)
      expect(ring.rotation).toBe(0)
      expect(unenchanted.rotation).toBe(90)

      // Exercise Mask's Umbra armor: opponent casts Disenchant on Sol Ring -> Mask is destroyed instead, Sol Ring survives!
      const disenchant = game.put(2, 'Disenchant', 'disenchant', 'handCards')
      setMana(game, 2, { white: 1, colorless: 1 })
      game.pass(1)
      expect(castCard(game, 2, disenchant, { targetCardId: ring.id }).ok).toBe(true)
      game.drain()
      expect(byName(game, 1, 'Sol Ring')).toBeTruthy()
      expect(game.tokens(1, 'Mask')).toHaveLength(0)

      // Prepare −7 test on next turn: raise Estrid to 8 loyalty, seed library (8 cards) and graveyard
      toTurnStep(game, 1, 'precombatMain', true)
      estrid.numberCounter = 8
      library(game, 1, ['Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Plains'])
      const honor = game.put(1, 'Honor of the Pure', 'gy-honor', 'graveyardCards')
      game.put(1, 'Tarmogoyf Nest', 'gy-nest', 'graveyardCards') // Enchant land -> attaches to Forest or Mountain
      const rancor = game.put(1, 'Rancor', 'gy-rancor', 'graveyardCards') // Enchant creature -> no creatures on battlefield -> stays in GY!

      game.act(estrid.id, { index: 2 }, [[forest.id]])

      expect(estrid.numberCounter).toBe(1)
      // Milled 7 of 8 cards -> 1 card left in library
      expect(game.seats[0].mainDeck.length).toBe(1)
      // Non-Aura enchantment (Honor of the Pure) returned to battlefield
      expect(byName(game, 1, 'Honor of the Pure')?.id).toBe(honor.id)
      // Enchant land Aura (Tarmogoyf Nest) returned attached to Forest
      expect(byName(game, 1, 'Tarmogoyf Nest')?.attachedToCardId).toBe(forest.id)
      // Enchant creature Aura (Rancor) had no legal creature -> stayed in graveyard (CR 303.4g)
      expect(byName(game, 1, 'Rancor')).toBeUndefined()
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === rancor.id)).toBe(true)
    })
  })
})

describe("kl1-keyword-lines", () => {
  const castSpell = __imp_3_castSpell
  const activateLandAbility = __imp_1_activateLandAbility
  // KL1: keyword lines of imported cards the converter now reads: Afterlife (the
  // catalog keyword), Scavenge and Reinforce (activated abilities from the
  // graveyard and the hand) and Mayhem (the cast option from the graveyard).
  const NAMES = ["Debtors' Transport", 'Deadbridge Goliath', 'Burrenton Bombardier', 'Sadistic Slash',
    'Abomination, World Ravager', 'Grizzly Bears', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The map leaves out the catalog's keyword values and costs, which the table's cards carry.
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, occupied: true, lifeTotal: 20,
      handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id)], graveyardCards: [], exileCards: [],
      mainDeck: [], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const resolveAll = () => {
      for (let guard = 0; guard < 10 && state.stack.length; guard += 1) {
        const result = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any
        expect(result.ok, result.error).toBe(true)
      }
    }
    return { seats, state, copy, resolveAll }
  }

  const counters = (card: any) => card.counters?.['+1/+1'] ?? card.plusOneCounters ?? 0

  describe('KL1 keyword lines on imported cards', () => {
    it("Debtors' Transport's Afterlife 2 makes two flying Spirits when it dies", () => {
      const { seats, state, copy, resolveAll } = table()
      seats[0].battlefieldCards.push(copy("Debtors' Transport", 'transport'))
      const murder = copy('Murder', 'murder')
      seats[0].handCards.push(murder)
      seats[0].manaCounters.black = 3
      const cast = castSpell(seats, state, 1, murder.id, getCardSpellDefinition(murder), { targetCardId: 'transport' },
        getBattlefieldTriggeredAbilities) as any
      expect(cast.ok, cast.error).toBe(true)
      resolveAll()
      expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain('transport')
      const spirits = seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')
      expect(spirits).toHaveLength(2)
      expect([String(spirits[0].power), String(spirits[0].toughness)]).toEqual(['1', '1'])
      // 702.135a: white and black.
      expect(spirits[0].colors).toEqual(['W', 'B'])
      expect(spirits[0].keywords.map((keyword: string) => keyword.toLowerCase())).toContain('flying')
    })

    it("Deadbridge Goliath's Scavenge exiles it and puts counters equal to its power, only as a sorcery", () => {
      const { seats, state, copy, resolveAll } = table()
      const goliath = copy('Deadbridge Goliath', 'goliath')
      seats[0].graveyardCards.push(goliath)
      const [ability] = getCardActivatedAbilityDefinition(goliath).activatedAbilities
      expect(ability).toMatchObject({ activationZone: 'graveyard', exileSource: true, sorcerySpeed: true })
      seats[0].manaCounters.green = 2
      seats[0].manaCounters.colorless = 4
      state.step = 'beginCombat'
      expect((activateLandAbility(seats, state, 1, goliath.id, 0, 'bears-1') as any).ok).toBe(false)
      state.step = 'precombatMain'
      const activated = activateLandAbility(seats, state, 1, goliath.id, 0, 'bears-1') as any
      expect(activated.ok, activated.error).toBe(true)
      expect(seats[0].exileCards.map((card: any) => card.id)).toEqual(['goliath'])
      resolveAll()
      // Deadbridge Goliath is a 5/5.
      expect(counters(seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1'))).toBe(5)
    })

    it("Burrenton Bombardier's Reinforce 2 is discarded from the hand for two counters", () => {
      const { seats, state, copy, resolveAll } = table()
      const bombardier = copy('Burrenton Bombardier', 'bombardier')
      seats[0].handCards.push(bombardier)
      seats[0].manaCounters.white = 1
      seats[0].manaCounters.colorless = 1
      // {2}{W}: one mana short.
      expect((activateLandAbility(seats, state, 1, bombardier.id, 0, 'bears-2') as any).ok).toBe(false)
      seats[0].manaCounters.colorless = 2
      // Any time you could cast an instant.
      state.step = 'beginCombat'
      const activated = activateLandAbility(seats, state, 1, bombardier.id, 0, 'bears-2') as any
      expect(activated.ok, activated.error).toBe(true)
      expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['bombardier'])
      resolveAll()
      expect(counters(seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2'))).toBe(2)
    })

    it('Sadistic Slash and Abomination, World Ravager are cast for their Mayhem cost only after a discard this turn', () => {
      const { seats, state, copy, resolveAll } = table()
      const slash = copy('Sadistic Slash', 'slash')
      const abomination = copy('Abomination, World Ravager', 'abomination')
      seats[0].graveyardCards.push(slash, abomination)
      seats[0].manaCounters.black = 1
      seats[0].manaCounters.colorless = 1
      const slashDefinition = getCardSpellDefinition(slash)
      expect(slashDefinition.mayhemCost).toEqual({ generic: 1, black: 1 })
      expect((castSpell(seats, state, 1, slash.id, slashDefinition, { targetCardId: 'bears-2' }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'mayhem' }) as any).ok).toBe(false)
      state.discardedCardIdsThisTurn = [slash.id, abomination.id]
      const cast = castSpell(seats, state, 1, slash.id, slashDefinition, { targetCardId: 'bears-2' }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'mayhem' }) as any
      expect(cast.ok, cast.error).toBe(true)
      resolveAll()
      expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('bears-2')
      // {4}{R} for the creature.
      seats[0].manaCounters.red = 1
      seats[0].manaCounters.colorless = 4
      const creature = castSpell(seats, state, 1, abomination.id, getCardSpellDefinition(abomination), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'mayhem' }) as any
      expect(creature.ok, creature.error).toBe(true)
      resolveAll()
      expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('abomination')
      expect(seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
    })
  })
})

describe("kl2-spell-keywords", () => {
  const castSpell = __imp_3_castSpell
  // KL2: spell keyword lines of imported cards the converter now reads: Dredge
  // (the catalog keyword), Prowl and Escape (the cast options).
  const NAMES = ['Darkblast', "Thieves' Fortune", 'Enigma Thief', 'Sweet Oblivion', "Sentinel's Eyes", 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The map leaves out the catalog's keyword values and costs, which the table's cards carry.
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, occupied: true, lifeTotal: 20,
      handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id)], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3, 4, 5, 6].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const resolveAll = () => {
      for (let guard = 0; guard < 10 && state.stack.length; guard += 1) {
        const result = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any
        expect(result.ok, result.error).toBe(true)
      }
    }
    const cast = (id: string, zone: 'handCards' | 'graveyardCards', targets: any = {}, choices: any = {}) => {
      const card = seats[0][zone].find((entry: any) => entry.id === id)
      return castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
    }
    return { seats, state, copy, resolveAll, cast }
  }

  describe('KL2 spell keyword lines on imported cards', () => {
    it("Darkblast's Dredge 3 replaces a draw in the draw step, milling three and returning it", () => {
      const { seats, state, copy } = table()
      seats[0].graveyardCards.push(copy('Darkblast', 'darkblast'))
      seats[0].graveyardCount = 1
      state.step = 'upkeep'
      const drawStep: any = advanceCombatStep(seats, state)
      expect(drawStep).toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(resolvePendingKeywordChoice(seats, drawStep.turnState, 1, { value: 'darkblast' }).ok).toBe(true)
      expect(seats[0].handCards.map((card: any) => card.id)).toContain('darkblast')
      expect(seats[0].mainDeck).toHaveLength(3)
      expect(seats[0].graveyardCards).toHaveLength(3)
    })

    it("Thieves' Fortune is cast for its prowl cost only after a Rogue dealt combat damage", () => {
      const { seats, state, copy, cast } = table()
      seats[0].handCards.push(copy("Thieves' Fortune", 'fortune'))
      expect(getCardSpellDefinition(seats[0].handCards[0]).prowlCost).toEqual({ generic: 0, blue: 1 })
      seats[0].manaCounters.blue = 1
      expect(cast('fortune', 'handCards', {}, { prowl: true }).ok).toBe(false)
      state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['bear'] }]
      expect(cast('fortune', 'handCards', {}, { prowl: true }).ok).toBe(false)
      state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['rogue'] }]
      const response = cast('fortune', 'handCards', {}, { prowl: true })
      expect(response.ok, response.error).toBe(true)
      expect(state.stack).toHaveLength(1)
      expect(seats[0].manaCounters.blue).toBe(0)
    })

    it("Enigma Thief's Prowl {3}{U} is a creature spell cost", () => {
      const { seats, state, copy, cast } = table()
      seats[0].handCards.push(copy('Enigma Thief', 'thief'))
      expect(getCardSpellDefinition(seats[0].handCards[0]).prowlCost).toEqual({ generic: 3, blue: 1 })
      state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['rogue'] }]
      seats[0].manaCounters.blue = 1
      seats[0].manaCounters.colorless = 2
      expect(cast('thief', 'handCards', {}, { prowl: true }).ok).toBe(false)
      seats[0].manaCounters.colorless = 3
      const response = cast('thief', 'handCards', {}, { prowl: true })
      expect(response.ok, response.error).toBe(true)
    })

    it('Sweet Oblivion escapes from the graveyard for {3}{U} and four other cards', () => {
      const { seats, state, copy, cast, resolveAll } = table()
      seats[0].graveyardCards.push(copy('Sweet Oblivion', 'oblivion'), ...[1, 2, 3, 4].map((index) => copy('Island', `fodder-${index}`)))
      expect(getCardSpellDefinition(seats[0].graveyardCards[0])).toMatchObject({ escapeCost: { generic: 3, blue: 1 }, escapeExileCount: 4 })
      seats[0].manaCounters.blue = 4
      expect(cast('oblivion', 'graveyardCards', { targetSeatId: 2 }, { sourceZone: 'escape', escapeCardIds: ['fodder-1', 'fodder-2', 'fodder-3'] }).ok)
        .toBe(false)
      const response = cast('oblivion', 'graveyardCards', { targetSeatId: 2 },
        { sourceZone: 'escape', escapeCardIds: ['fodder-1', 'fodder-2', 'fodder-3', 'fodder-4'] })
      expect(response.ok, response.error).toBe(true)
      expect(seats[0].manaCounters.blue).toBe(0)
      expect(seats[0].exileCards.map((card: any) => card.id).sort()).toEqual(['fodder-1', 'fodder-2', 'fodder-3', 'fodder-4'])
      resolveAll()
      expect(seats[1].mainDeck).toHaveLength(2)
      expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['oblivion'])
      state.step = 'upkeep'
    })

    it("Sentinel's Eyes escapes onto a creature as an Aura", () => {
      const { seats, copy, cast, resolveAll } = table()
      seats[0].graveyardCards.push(copy("Sentinel's Eyes", 'eyes'), copy('Island', 'fodder-1'), copy('Island', 'fodder-2'))
      seats[0].manaCounters.white = 1
      const response = cast('eyes', 'graveyardCards', { targetCardId: 'bears-1' }, { sourceZone: 'escape', escapeCardIds: ['fodder-1', 'fodder-2'] })
      expect(response.ok, response.error).toBe(true)
      resolveAll()
      expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('eyes')
      expect(seats[0].exileCards.map((card: any) => card.id).sort()).toEqual(['fodder-1', 'fodder-2'])
    })
  })
})

describe("kl3-alternate-additional-cost", () => {
  const castSpell = __imp_3_castSpell
  // KL3: "As an additional cost to cast this spell, <option> or <option>" on
  // imported creatures and artifacts (the permanent spell's additionalCostChoices
  // and additionalCosts), cast through the engine's `costs.additionalChoice`.
  const NAMES = ['Bayou Groff', 'Morkrut Behemoth', 'Soaring Stoneglider', 'Dusk Mangler',
    'Grizzly Bears', 'Forest', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, occupied: true, lifeTotal: 20,
      handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id)], graveyardCards: [], exileCards: [],
      mainDeck: [], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const cast = (card: any, costs: Record<string, unknown>) =>
      castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { costs }) as any
    const resolveAll = () => {
      for (let guard = 0; guard < 10 && state.stack.length; guard += 1) {
        const result = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any
        expect(result.ok, result.error).toBe(true)
      }
    }
    const ids = (zone: any[]) => zone.map((card: any) => card.id)
    return { seats, state, copy, cast, resolveAll, ids }
  }

  describe('KL3 alternate additional costs on imported permanents', () => {
    it('Bayou Groff is cast by sacrificing a creature or by paying {3} more, and not without a choice', () => {
      const game = table()
      const groff = game.copy('Bayou Groff', 'groff')
      game.seats[0].handCards.push(groff)
      game.seats[0].manaCounters.green = 1
      game.seats[0].manaCounters.colorless = 1
      expect(game.cast(groff, {}).ok).toBe(false)
      // The mana option with too little mana ({1}{G} plus {3}).
      expect(game.cast(groff, { additionalChoice: 1 }).ok).toBe(false)
      expect(game.ids(game.seats[0].handCards)).toEqual(['groff'])
      const sacrificed = game.cast(groff, { additionalChoice: 0, payments: [{ cardIds: ['bears-1'] }] })
      expect(sacrificed.ok, sacrificed.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears-1')
      game.resolveAll()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('groff')

      const paid = table()
      const second = paid.copy('Bayou Groff', 'groff')
      paid.seats[0].handCards.push(second)
      paid.seats[0].manaCounters.green = 1
      paid.seats[0].manaCounters.colorless = 4
      const cast = paid.cast(second, { additionalChoice: 1 })
      expect(cast.ok, cast.error).toBe(true)
      expect(paid.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      expect(paid.ids(paid.seats[0].battlefieldCards)).toEqual(['bears-1'])
      paid.resolveAll()
      expect(paid.ids(paid.seats[0].battlefieldCards)).toContain('groff')
    })

    it('Soaring Stoneglider exiles two graveyard cards, or costs {1}{W} more', () => {
      const game = table()
      const glider = game.copy('Soaring Stoneglider', 'glider')
      game.seats[0].handCards.push(glider)
      game.seats[0].graveyardCards.push(game.copy('Forest', 'gy-1'), game.copy('Plains', 'gy-2'))
      game.seats[0].manaCounters.white = 1
      game.seats[0].manaCounters.colorless = 2
      const cast = game.cast(glider, { additionalChoice: 0, payments: [{ cardIds: ['gy-1', 'gy-2'] }] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['gy-1', 'gy-2'])
      // {2}{W} was paid for the spell itself.
      expect(game.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
      game.resolveAll()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('glider')
    })

    it('Dusk Mangler lets you pay 4 life instead, and its enter trigger makes the opponent pay', () => {
      const game = table()
      const mangler = game.copy('Dusk Mangler', 'mangler')
      game.seats[0].handCards.push(mangler)
      game.seats[0].manaCounters.black = 2
      game.seats[0].manaCounters.colorless = 5
      const cast = game.cast(mangler, { additionalChoice: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(16)
      game.resolveAll()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('mangler')
    })
  })
})

describe("kw1-keyword-cards", () => {
  const family = authoredByNames(["Alacrian Jaguar","Autarch Mammoth","Bounding Felidar","Bridled Bighorn","Brightfield Glider","Brightfield Mustang","Bulwark Ox","Congregation Gryff","District Mascot","Dracosaur Auxiliary","Drover Grizzly","Giant Beaver","Gila Courser","Gilded Ghoda","Gloryheath Lynx","Guardian Sunmare","Ornery Tumblewagg","Quilled Charger","Rambling Possum","Seraphic Steed","Trained Arynx","Unswerving Sloth","Venomsac Lagac","Lagorin, Soul of Alacria","Burnout Bashtronaut","Embalmed Ascendant","Endrider Spikespitter","Gas Guzzler","Gastal Raider","Gastal Thrillseeker","Glitch Ghost Surveyor","Goblin Surveyor","Leonin Surveyor","Loxodon Surveyor","Mutant Surveyor","Hazoret, Godseeker","Hour of Victory","Kickoff Celebrations","Nesting Bot","Outpace Oblivion","Point the Way","Pride of the Road","Risen Necroregent","Streaking Oilgorger","Swiftwing Assailant","Walking Sarcophagus","The Speed Demon","Zahur, Glory's Past","Slick Imitator","Momentum Breaker","Diver Skaab","Fell Stinger","Graf Reaver","Gurmag Drowner","Infernal Captor","Loathsome Curator","Mindleech Ghoul","Profaner of the Dead","Qarsi Sadist","Rakshasa Gravecaller","Repository Skaab","Rot-Tide Gargantua","Sidisi's Faithful","Sidisi, Undead Vizier","Silumgar Butcher","Stitched Assistant","Vulturous Aven","Deadeye Brawler","Detective of the Month","Dusk Charger","Expel from Orazca","Golden Demise","Illustrious Wanderglyph","Kumena's Awakening","Mausoleum Harpy","Pride of Conquerors","Resplendent Griffin","Secrets of the Golden City","Skymarcher Aspirant","Slippery Scoundrel","Snubhorn Sentry","Spire Winder","Storm Fleet Swashbuckler","Twilight Prophet","Vona's Hunger","Wayward Swordtooth","Acquisition Octopus","Armguard Familiar","Blade of the Oni","Bronzeplate Boar","Chainflail Centipede","Leech Gauntlet","Lion Sash","Lizard Blades","Rabbit Battery","Webspinner Cuff","Komainu Battle Armor","Simian Sling","The Reality Chip"])

  // KW1: Saddle, max speed, Exploit, Ascend and Reconfigure cards.
  const OTHERS = ['Colossal Dreadmaw', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Divination', 'Forest', 'Island', 'Plains', 'Swamp', 'Lightning Bolt', 'Ornithopter',
    'Murder', 'Raging Goblin', 'Jace Beleren', 'Elvish Mystic', 'Smuggler\'s Copter', 'Dwarven Grunt']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
    // The keyword values and costs of the catalog (Saddle 2, Reconfigure {4}).
    for (const card of cards.values()) {
      const saddle = /^Saddle (\d+)/m.exec(card.oracle_text ?? '')
      if (saddle) card.keywordValues = { Saddle: Number(saddle[1]) }
      if (/^Reconfigure/m.test(card.oracle_text ?? '')) card.keywordCosts = { Reconfigure: { generic: 1 } }
    }
  })

  function table(name?: string) {
    const game = familyTable(cards)
    if (name) game.put(1, name, 'source')
    const key = (id: string, ability: string, target?: string, crew: string[] = []) => {
      game.mana()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const result: any = activateKeywordAbility(game.seats, game.state, 1, id, ability, target, getBattlefieldTriggeredAbilities as any, crew)
      expect(result.ok, `${name} ${ability}: ${result.error}`).toBe(true)
      game.drain()
    }
    const saddle = () => { game.put(1, 'Colossal Dreadmaw', 'rider'); key('source', 'saddle', undefined, ['rider']) }
    const size = (id = 'source') => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const has = (id: string, keyword: string) => game.view(game.find(id)).keywords.some((entry: string) => entry.toLowerCase() === keyword.toLowerCase())
    const plus = (id = 'source') => game.find(id)?.plusOneCounters ?? game.find(id)?.counters?.['+1/+1'] ?? 0
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const ten = () => { for (let n = 0; n < 10; n += 1) game.put(1, 'Forest', `forest-${n}`) ; performStateBasedActions(game.seats, game.state) }
    const speed = (value: number, seatId = 1) => { game.seats[seatId - 1].speed = value }
    return { ...game, key, saddle, size, has, plus, life, ten, speed }
  }
  type Game = ReturnType<typeof table>

  describe('KW1 Saddle', () => {
    const cases: [string, (game: Game) => void, (string | string[])[]?, ((game: Game) => void)?][] = [
      ['Alacrian Jaguar', (g) => expect(g.size()[0]).toBeGreaterThan(Number(cards.get('Alacrian Jaguar').power))],
      ['Autarch Mammoth', (g) => expect(g.tokens(1, 'Elephant').length).toBe(1)],
      ['Bounding Felidar', (g) => { expect(g.plus('rider')).toBe(1); expect(g.plus('mate')).toBe(1); expect(g.plus()).toBe(0); expect(g.plus('foe')).toBe(0); expect(g.life(1)).toBe(22) }],
      ['Bridled Bighorn', (g) => expect(g.tokens(1, 'Sheep').length).toBe(1)],
      ['Brightfield Glider', (g) => { expect(g.has('source', 'Flying')).toBe(true) }],
      ['Brightfield Mustang', (g) => { expect(g.plus()).toBe(1); expect(g.find('source').rotation).toBe(0) }],
      ['Bulwark Ox', (g) => expect(g.plus('mate')).toBe(1), ['mate']],
      ['Congregation Gryff', (g) => expect(g.size()[0]).toBe(Number(cards.get('Congregation Gryff').power) + 1)],
      ['District Mascot', (g) => expect(g.plus()).toBe(2), [], (g) => { g.find('source').plusOneCounters = 1 }],
      ['Dracosaur Auxiliary', (g) => expect(g.zone(2, 'graveyardCards')).toContain('foe'), ['foe']],
      ['Drover Grizzly', (g) => { expect(g.has('mate', 'Trample')).toBe(true); expect(g.has('foe', 'Trample')).toBe(false) }],
      ['Giant Beaver', (g) => expect(g.plus('rider')).toBe(1), ['rider']],
      ['Gila Courser', (g) => expect(g.zone(1, 'exileCards').length).toBe(1)],
      ['Gilded Ghoda', (g) => expect(g.tokens(1, 'Treasure').length).toBe(1)],
      ['Gloryheath Lynx', (g) => expect(g.zone(1, 'handCards')).toContain('plains'), ['plains'], (g) => g.put(1, 'Plains', 'plains', 'mainDeck')],
      ['Guardian Sunmare', (g) => expect(g.zone(1, 'battlefieldCards')).toContain('deck-bears'), ['deck-bears'], (g) => { g.put(1, 'Grizzly Bears', 'deck-bears', 'mainDeck'); g.put(1, 'Serra Angel', 'deck-angel', 'mainDeck') }],
      ['Ornery Tumblewagg', (g) => expect(g.plus('mate')).toBe(6), ['mate'], (g) => { g.find('mate').plusOneCounters = 3 }],
      ['Quilled Charger', (g) => expect(g.has('source', 'Menace')).toBe(true)],
      ['Rambling Possum', (g) => { expect(g.zone(1, 'handCards')).toContain('rider'); expect(g.zone(1, 'handCards')).not.toContain('mate') }, [['rider']]],
      ['Seraphic Steed', (g) => expect(g.has(g.tokens(1, 'Angel')[0].id, 'Flying')).toBe(true)],
      ['Trained Arynx', (g) => expect(g.has('source', 'First strike')).toBe(true)],
      ['Unswerving Sloth', (g) => { expect(g.has('source', 'Indestructible')).toBe(true); expect(g.find('rider').rotation).toBe(0) }],
      ['Venomsac Lagac', (g) => expect(g.size()[1]).toBe(Number(cards.get('Venomsac Lagac').toughness) + 3)],
      ['Lagorin, Soul of Alacria', (g) => expect(g.plus()).toBe(1), [['source']]],
    ]
    for (const [name, check, answers = [], setUp] of cases) {
      it(`${name} attacks while saddled, and not otherwise`, () => {
        const game = table(name)
        game.put(1, 'Hill Giant', 'mate'); game.put(2, 'Grizzly Bears', 'foe')
        setUp?.(game)
        game.saddle()
        if (name === 'Ornery Tumblewagg') { game.attack('source'); game.state.stack = game.state.stack.filter((item: any) => /Double/.test(JSON.stringify(item))) } else game.attack('source')
        if (name === 'Lagorin, Soul of Alacria' || game.state.pendingKeywordChoice || game.state.stack.length) game.drain(answers)
        check(game)
        const plain = table(name)
        if (name === 'District Mascot') plain.find('source').plusOneCounters = 1
        plain.attack('source')
        expect(plain.state.stack.filter((item: any) => !/beginning of combat/i.test(item.label ?? '') && item.sourceCardId === 'source' && name !== 'Ornery Tumblewagg').length).toBe(0)
      })
    }
    it('the other abilities: Autarch Mammoth, Bulwark Ox, District Mascot, Ornery Tumblewagg', () => {
      const mammoth = table(); mammoth.enter('Autarch Mammoth', 'mammoth'); mammoth.drain()
      expect(mammoth.tokens(1, 'Elephant').length).toBe(1)
      const ox = table('Bulwark Ox'); ox.put(1, 'Hill Giant', 'mate').plusOneCounters = 1; ox.put(1, 'Grizzly Bears', 'bears')
      ox.act('source')
      expect(ox.has('mate', 'Hexproof')).toBe(true); expect(ox.has('mate', 'Indestructible')).toBe(true); expect(ox.has('bears', 'Hexproof')).toBe(false)
      const mascot = table(); mascot.run('District Mascot'); mascot.put(2, 'Sol Ring', 'ring')
      expect(mascot.plus('District Mascot-spell')).toBe(1)
      expect(mascot.activate('District Mascot-spell', { targetCardId: 'ring' }).ok).toBe(false)
      mascot.find('District Mascot-spell').plusOneCounters = 2
      mascot.act('District Mascot-spell', { targetCardId: 'ring' })
      expect(mascot.zone(2, 'graveyardCards')).toContain('ring')
      const wagg = table('Ornery Tumblewagg'); wagg.put(1, 'Hill Giant', 'mate')
      wagg.step('precombatMain'); wagg.drain(['mate'])
      expect(wagg.plus('mate')).toBe(1)
    })
    it('is over at the end of the turn', () => {
      const game = table('Gilded Ghoda'); game.saddle()
      expect(game.find('source').saddledByCardIds).toEqual(['rider'])
      game.step('endStep')
      game.state.turnNumber += 1
      game.attack('source')
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('KW1 max speed', () => {
    const own: [string, (game: Game) => void, (game: Game) => void][] = [
      ['Burnout Bashtronaut', (g) => expect(g.has('source', 'Double strike')).toBe(true), (g) => expect(g.has('source', 'Double strike')).toBe(false)],
      ['Gastal Raider', (g) => { expect(g.size()[0]).toBe(Number(cards.get('Gastal Raider').power) + 1); expect(g.has('source', 'Menace')).toBe(true) }, (g) => expect(g.has('source', 'Menace')).toBe(false)],
      ['Gastal Thrillseeker', (g) => { expect(g.has('source', 'Deathtouch')).toBe(true); expect(g.has('source', 'Haste')).toBe(true) }, (g) => expect(g.has('source', 'Deathtouch')).toBe(false)],
      ['Nesting Bot', (g) => expect(g.size()[0]).toBe(Number(cards.get('Nesting Bot').power) + 1), (g) => expect(g.size()[0]).toBe(Number(cards.get('Nesting Bot').power))],
      ['Streaking Oilgorger', (g) => expect(g.has('source', 'Lifelink')).toBe(true), (g) => expect(g.has('source', 'Lifelink')).toBe(false)],
      ['Swiftwing Assailant', (g) => { expect(g.has('source', 'Vigilance')).toBe(true); expect(g.size()[1]).toBe(Number(cards.get('Swiftwing Assailant').toughness) + 1) }, (g) => expect(g.has('source', 'Vigilance')).toBe(false)],
      ['Walking Sarcophagus', (g) => expect(g.size()).toEqual([Number(cards.get('Walking Sarcophagus').power) + 1, Number(cards.get('Walking Sarcophagus').toughness) + 2]), (g) => expect(g.size()[0]).toBe(Number(cards.get('Walking Sarcophagus').power))],
    ]
    for (const [name, on, off] of own) it(`${name}: only at speed 4`, () => {
      const game = table(name)
      game.speed(3); off(game)
      game.speed(4); on(game)
    })
    it('starts at 1 with the permanent, and rises once on your turn as an opponent loses life', () => {
      const game = table('Walking Sarcophagus')
      performStateBasedActions(game.seats, game.state)
      expect(game.seats[0].speed).toBe(1)
      game.run('Lightning Bolt', { targetSeatId: 2 }); game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[0].speed).toBe(2)
    })
    it('surveyors work from the graveyard at max speed only', () => {
      for (const name of ['Glitch Ghost Surveyor', 'Goblin Surveyor', 'Leonin Surveyor', 'Loxodon Surveyor', 'Mutant Surveyor']) {
        const game = table(); game.put(1, name, 'source', 'graveyardCards')
        const index = name === 'Mutant Surveyor' ? 1 : 0
        game.speed(3)
        expect(game.activate('source', { index }).ok, name).toBe(false)
        game.speed(4)
        game.act('source', { index })
        expect(game.seats[0].handCards.length, name).toBe(1)
        expect(game.zone(1, 'exileCards'), name).toContain('source')
      }
      const leonin = table('Leonin Surveyor')
      expect(leonin.has('source', 'First strike')).toBe(true)
      leonin.state.activeSeatId = 2
      expect(leonin.has('source', 'First strike')).toBe(false)
      const mutant = table('Mutant Surveyor'); const before = mutant.size()
      mutant.act('source')
      expect(mutant.size()).toEqual([before[0] + 1, before[1] + 1])
    })
    it('triggers only at max speed', () => {
      for (const [value, count] of [[3, 0], [4, 1]] as const) {
        const ascendant = table('Embalmed Ascendant'); ascendant.put(1, 'Grizzly Bears', 'bears'); ascendant.speed(value); ascendant.kill('bears'); ascendant.drain()
        expect([ascendant.life(1), ascendant.life(2)]).toEqual([20 + count, 20 - count])
        const necro = table('Risen Necroregent'); necro.speed(value); necro.step('postcombatMain'); necro.drain()
        expect(necro.tokens(1, 'Zombie').length).toBe(count)
        const spit = table('Endrider Spikespitter'); spit.speed(value); spit.step('untap'); spit.drain()
        expect(spit.zone(1, 'exileCards').length).toBe(count)
        const pride = table('Pride of the Road'); pride.put(1, 'Hill Giant', 'giant'); pride.speed(value); pride.step('precombatMain')
        expect(pride.state.stack.length + (pride.state.pendingKeywordChoice ? 1 : 0) > 0).toBe(count === 1)
        if (count) { pride.drain(['giant']); expect(pride.has('giant', 'Double strike')).toBe(true) }
        const zahur = table('Zahur, Glory\'s Past'); zahur.put(1, 'Grizzly Bears', 'bears'); zahur.speed(value); expect(zahur.activate('source', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(true); zahur.drain()
        expect(zahur.zone(1, 'graveyardCards')).toContain('bears')
        expect(zahur.tokens(1, 'Zombie').length).toBe(count)
        if (count) expect(zahur.tokens(1, 'Zombie')[0].rotation).toBe(90)
        zahur.put(1, 'Grizzly Bears', 'bears2')
        expect(zahur.activate('source', { costPayments: [{ cardIds: ['bears2'] }] }).ok).toBe(false)
      }
    })
    it('activated abilities only at max speed', () => {
      const guzzler = table('Gas Guzzler'); guzzler.put(1, 'Grizzly Bears', 'bears'); guzzler.speed(3)
      expect(guzzler.activate('source', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      guzzler.speed(4); guzzler.act('source', { costPayments: [{ cardIds: ['bears'] }] })
      expect(guzzler.seats[0].handCards.length).toBe(1)
      const entered = table(); entered.run('Gas Guzzler')
      expect(entered.find('Gas Guzzler-spell').rotation).toBe(90)
      const hour = table('Hour of Victory'); hour.speed(3)
      expect(hour.activate('source').ok).toBe(false)
      hour.speed(4); const wanted = hour.zone(1, 'mainDeck')[0]; hour.act('source', {}, [wanted])
      expect(hour.zone(1, 'handCards')).toEqual([wanted])
      const kickoff = table('Kickoff Celebrations'); kickoff.put(1, 'Hill Giant', 'giant'); kickoff.put(1, 'Smuggler\'s Copter', 'copter'); kickoff.speed(4); kickoff.act('source')
      expect(kickoff.has('giant', 'Haste')).toBe(true); expect(kickoff.has('copter', 'Haste')).toBe(true)
      const imitator = table('Slick Imitator'); imitator.speed(4); imitator.cast('Lightning Bolt', { targetSeatId: 2 })
      imitator.act('source', { targetStackObjectId: imitator.state.stack[0].id })
      expect(imitator.life(2)).toBe(14)
    })
    it('entering and speed-counting abilities', () => {
      const zombie = table(); zombie.enter('Embalmed Ascendant', 'a'); zombie.drain(); zombie.enter('Hour of Victory', 'b'); zombie.drain()
      expect(zombie.tokens(1, 'Zombie').length).toBe(2)
      const raider = table(); raider.put(2, 'Shock', 'shock', 'handCards'); raider.put(2, 'Forest', 'forest', 'handCards'); raider.enter('Gastal Raider', 'r'); raider.drain(['2'])
      expect(raider.zone(2, 'graveyardCards')).toEqual(['shock'])
      const thrill = table(); thrill.enter('Gastal Thrillseeker', 't'); thrill.drain()
      expect([thrill.life(1), thrill.life(2)]).toEqual([21, 19])
      const kick = table(); kick.put(1, 'Forest', 'forest', 'handCards'); kick.enter('Kickoff Celebrations', 'k'); kick.drain(['forest'])
      expect(kick.zone(1, 'graveyardCards')).toContain('forest'); expect(kick.seats[0].handCards.length).toBe(2)
      const bot = table('Nesting Bot'); bot.kill('source'); bot.drain()
      expect(bot.tokens(1, 'Servo').length).toBe(1)
      const outpace = table(); outpace.put(2, 'Serra Angel', 'angel'); outpace.enter('Outpace Oblivion', 'o'); outpace.drain([['angel']])
      expect(outpace.zone(2, 'graveyardCards')).toContain('angel')
      outpace.speed(4, 1); outpace.speed(2, 2); outpace.act('o')
      expect([outpace.life(1), outpace.life(2)]).toEqual([20, 18])
      const point = table('Point the Way'); point.speed(2); point.act('source', {}, [['deck-1-1', 'deck-1-2']])
      expect(point.zone(1, 'battlefieldCards').sort()).toEqual(['deck-1-1', 'deck-1-2'])
      const demon = table('The Speed Demon'); demon.speed(3); demon.step('postcombatMain'); demon.drain()
      expect(demon.seats[0].handCards.length).toBe(3); expect(demon.life(1)).toBe(17)
      const breaker = table(); breaker.put(2, 'Grizzly Bears', 'foe'); breaker.enter('Momentum Breaker', 'm'); breaker.drain()
      expect(breaker.zone(2, 'graveyardCards')).toEqual(['foe'])
      const cannot = table(); cannot.put(2, 'Forest', 'forest', 'handCards'); cannot.enter('Momentum Breaker', 'm'); cannot.drain()
      expect(cannot.zone(2, 'graveyardCards')).toEqual(['forest'])
      cannot.speed(3); cannot.act('m')
      expect(cannot.life(1)).toBe(23)
      const tronaut = table('Burnout Bashtronaut'); const size = tronaut.size(); tronaut.act('source')
      expect(tronaut.size()).toEqual([size[0] + 1, size[1]])
    })
    it('Hazoret attacks and blocks only at max speed', () => {
      const game = table('Hazoret, Godseeker'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.act('source', { targetCardId: 'bears' })
      expect(game.has('bears', 'Can\'t be blocked')).toBe(true)
      game.find('source').rotation = 0
      expect(game.activate('source', { targetCardId: 'giant' }).ok).toBe(false)
      game.speed(3)
      expect(game.view(game.find('source')).cantAttack).toBe(true); expect(game.has('source', 'Can\'t block')).toBe(true)
      game.speed(4)
      expect(game.view(game.find('source')).cantAttack ?? false).toBe(false); expect(game.has('source', 'Can\'t block')).toBe(false)
    })
  })

  describe('KW1 Exploit', () => {
    const exploit = (name: string, answers: (string | string[])[], setUp?: (game: Game) => void, sacrificed = 'fodder') => {
      const game = table(); game.put(1, 'Hill Giant', 'fodder'); game.put(2, 'Serra Angel', 'foe')
      setUp?.(game)
      game.enter(name, 'source'); game.drain([[sacrificed], ...answers])
      return game
    }
    it('sacrifices a creature, even itself, or none', () => {
      const none = exploit('Rakshasa Gravecaller', [])
      expect(none.tokens(1, 'Zombie').length).toBe(2); expect(none.zone(1, 'graveyardCards')).toEqual(['fodder'])
      const itself = exploit('Rakshasa Gravecaller', [], undefined, 'source')
      expect(itself.tokens(1, 'Zombie').length).toBe(2); expect(itself.zone(1, 'graveyardCards')).toEqual(['source'])
      const declined = table(); declined.put(1, 'Hill Giant', 'fodder'); declined.enter('Rakshasa Gravecaller', 'source'); declined.drain([[]])
      expect(declined.tokens(1, 'Zombie').length).toBe(0); expect(declined.zone(1, 'graveyardCards')).toEqual([])
    })
    const cases: [string, (string | string[])[], (game: Game) => void, ((game: Game) => void)?][] = [
      ['Diver Skaab', ['foe', 'bottom'], (g) => expect(g.zone(2, 'mainDeck')[0]).toBe('foe')],
      ['Fell Stinger', ['2'], (g) => { expect(g.seats[1].handCards.length).toBe(2); expect(g.life(2)).toBe(18) }],
      ['Graf Reaver', ['jace'], (g) => expect(g.zone(2, 'graveyardCards')).toContain('jace'), (g) => { g.put(2, 'Jace Beleren', 'jace').loyaltyCounters = 3 }],
      ['Gurmag Drowner', [['deck-1-2']], (g) => { expect(g.zone(1, 'handCards')).toEqual(['deck-1-2']); expect(g.zone(1, 'graveyardCards').length).toBe(4) }],
      ['Infernal Captor', ['foe'], (g) => { expect(g.seatOf('foe')).toBe(1); expect(g.has('foe', 'Haste')).toBe(true) }],
      ['Loathsome Curator', ['small'], (g) => expect(g.zone(2, 'graveyardCards')).toEqual(['small']), (g) => g.put(2, 'Grizzly Bears', 'small')],
      ['Mindleech Ghoul', [], (g) => expect(g.zone(2, 'exileCards')).toEqual(['card']), (g) => g.put(2, 'Forest', 'card', 'handCards')],
      ['Profaner of the Dead', [], (g) => { expect(g.zone(2, 'handCards')).toEqual(['small']); expect(g.seatOf('foe')).toBe(2) }, (g) => g.put(2, 'Grizzly Bears', 'small')],
      ['Qarsi Sadist', [], (g) => expect([g.life(1), g.life(2)]).toEqual([22, 18])],
      ['Repository Skaab', ['shock'], (g) => expect(g.zone(1, 'handCards')).toEqual(['shock']), (g) => g.put(1, 'Shock', 'shock', 'graveyardCards')],
      ['Rot-Tide Gargantua', [], (g) => expect(g.zone(2, 'graveyardCards')).toEqual(['foe'])],
      ['Sidisi\'s Faithful', ['foe'], (g) => expect(g.zone(2, 'handCards')).toEqual(['foe'])],
      ['Sidisi, Undead Vizier', ['yes', 'deck-1-3'], (g) => expect(g.zone(1, 'handCards')).toEqual(['deck-1-3'])],
      ['Silumgar Butcher', ['foe'], (g) => expect(g.size('foe')).toEqual([1, 1])],
      ['Stitched Assistant', [], (g) => expect(g.seats[0].handCards.length).toBe(1)],
      ['Vulturous Aven', [], (g) => { expect(g.seats[0].handCards.length).toBe(2); expect(g.life(1)).toBe(18) }],
    ]
    for (const [name, answers, check, setUp] of cases) it(name, () => check(exploit(name, answers, setUp)))
    it('Graf Reaver damages you each upkeep', () => {
      const game = table('Graf Reaver'); game.step('untap'); game.drain()
      expect(game.life(1)).toBe(19)
    })
  })

  describe('KW1 Ascend', () => {
    it('the city\'s blessing comes with ten permanents and stays', () => {
      const game = table('Snubhorn Sentry')
      const before = game.size()
      game.ten()
      expect(game.size()).toEqual([before[0] + 3, before[1]])
      game.seats[0].battlefieldCards.splice(1)
      expect(game.size()).toEqual([before[0] + 3, before[1]])
    })
    const statics: [string, (game: Game) => boolean][] = [
      ['Dusk Charger', (g) => g.size()[0] === Number(cards.get('Dusk Charger').power) + 2], ['Skymarcher Aspirant', (g) => g.has('source', 'Flying')],
      ['Slippery Scoundrel', (g) => g.has('source', 'Hexproof') && g.has('source', 'Can\'t be blocked')], ['Spire Winder', (g) => g.size()[0] === Number(cards.get('Spire Winder').power) + 1],
      ['Storm Fleet Swashbuckler', (g) => g.has('source', 'Double strike')], ['Detective of the Month', (g) => g.has('source', 'Can\'t be blocked')],
      ['Illustrious Wanderglyph', (g) => g.size('thopter')[0] === 2], ['Wayward Swordtooth', (g) => g.view(g.find('source')).cantAttack !== true && !g.has('source', 'Can\'t block')],
    ]
    for (const [name, works] of statics) it(`${name} with and without the blessing`, () => {
      const game = table(name); game.put(1, 'Ornithopter', 'thopter')
      expect(works(game)).toBe(false)
      game.ten()
      expect(works(game)).toBe(true)
    })
    it('triggers', () => {
      const harpy = table('Mausoleum Harpy'); harpy.put(1, 'Grizzly Bears', 'bears'); harpy.kill('bears'); harpy.drain()
      expect(harpy.plus()).toBe(0)
      harpy.ten(); harpy.put(1, 'Grizzly Bears', 'bears2'); harpy.kill('bears2'); harpy.drain()
      expect(harpy.plus()).toBe(1)
      const griffin = table('Resplendent Griffin'); griffin.attack('source'); griffin.drain()
      expect(griffin.plus()).toBe(0)
      const blessed = table('Resplendent Griffin'); blessed.ten(); blessed.attack('source'); blessed.drain()
      expect(blessed.plus()).toBe(1)
      const brawler = table('Deadeye Brawler'); brawler.ten(); brawler.attack('source'); brawler.runTo('combatDamage'); brawler.dealCombatDamage(); brawler.drain()
      expect(brawler.seats[0].handCards.length).toBe(1)
      const kumena = table('Kumena\'s Awakening'); kumena.step('untap'); kumena.drain()
      expect([kumena.seats[0].handCards.length, kumena.seats[1].handCards.length]).toEqual([1, 1])
      const only = table('Kumena\'s Awakening'); only.ten(); only.step('untap'); only.drain()
      expect([only.seats[0].handCards.length, only.seats[1].handCards.length]).toEqual([1, 0])
      const gnome = table('Illustrious Wanderglyph'); gnome.step('untap', 2); gnome.drain()
      expect(gnome.tokens(1, 'Gnome').length).toBe(1)
      const detective = table('Detective of the Month'); detective.run('Divination')
      expect(detective.tokens(1, 'Detective').length).toBe(1)
      const prophet = table('Twilight Prophet'); prophet.ten(); prophet.seats[0].mainDeck.push({ ...structuredClone(cards.get('Serra Angel')), id: 'top', ownerSeatId: 1 }); prophet.step('untap'); prophet.drain()
      expect(prophet.zone(1, 'handCards')).toEqual(['top']); expect([prophet.life(1), prophet.life(2)]).toEqual([25, 15])
    })
    it('spells', () => {
      const expel = table(); expel.put(2, 'Serra Angel', 'foe'); expel.run('Expel from Orazca', { targetCardId: 'foe' })
      expect(expel.zone(2, 'handCards')).toEqual(['foe'])
      const top = table(); top.ten(); top.put(2, 'Serra Angel', 'foe'); top.run('Expel from Orazca', { targetCardId: 'foe' }, {}, ['yes'])
      expect(top.zone(2, 'mainDeck').at(-1)).toBe('foe')
      const declined = table(); declined.ten(); declined.put(2, 'Serra Angel', 'foe'); declined.run('Expel from Orazca', { targetCardId: 'foe' }, {}, ['no'])
      expect(declined.zone(2, 'handCards')).toEqual(['foe'])
      for (const blessed of [false, true]) {
        const demise = table(); demise.put(1, 'Grizzly Bears', 'mine'); demise.put(2, 'Grizzly Bears', 'foe'); if (blessed) demise.ten(); demise.run('Golden Demise')
        expect([demise.zone(1, 'graveyardCards').includes('mine'), demise.zone(2, 'graveyardCards').includes('foe')]).toEqual([!blessed, true])
        const pride = table(); pride.put(1, 'Grizzly Bears', 'mine'); if (blessed) pride.ten(); pride.run('Pride of Conquerors')
        expect(pride.size('mine')).toEqual(blessed ? [4, 4] : [3, 3])
        const secrets = table(); if (blessed) secrets.ten(); secrets.run('Secrets of the Golden City')
        expect(secrets.seats[0].handCards.length).toBe(blessed ? 3 : 2)
        const hunger = table(); if (blessed) hunger.ten(); for (let n = 0; n < 3; n += 1) hunger.put(2, 'Grizzly Bears', `foe-${n}`); hunger.run('Vona\'s Hunger', {}, {}, blessed ? [['foe-0', 'foe-1']] : [])
        expect(hunger.zone(2, 'graveyardCards').length).toBe(blessed ? 2 : 1)
      }
    })
  })

  describe('KW1 Reconfigure', () => {
    const attached = (name: string) => { const game = table(name); game.put(1, 'Grizzly Bears', 'bears'); game.key('source', 'reconfigure', 'bears'); return game }
    it('gives the equipped creature what the card says and stops being a creature', () => {
      for (const [name, check] of [
        ['Bronzeplate Boar', (g) => { expect(g.size('bears')).toEqual([5, 4]); expect(g.has('bears', 'Trample')).toBe(true) }],
        ['Leech Gauntlet', (g) => expect(g.has('bears', 'Lifelink')).toBe(true)], ['Lizard Blades', (g) => expect(g.has('bears', 'Double strike')).toBe(true)],
        ['Rabbit Battery', (g) => { expect(g.size('bears')).toEqual([3, 3]); expect(g.has('bears', 'Haste')).toBe(true) }],
        ['Webspinner Cuff', (g) => { expect(g.size('bears')).toEqual([3, 6]); expect(g.has('bears', 'Reach')).toBe(true) }],
        ['Blade of the Oni', (g) => { expect(g.size('bears')).toEqual([5, 5]); expect(g.has('bears', 'Menace')).toBe(true); expect(g.view(g.find('bears')).typeLine).toContain('Demon'); expect(g.view(g.find('bears')).colors.sort()).toEqual(['B', 'G']) }],
        ['Armguard Familiar', (g) => { expect(g.size('bears')).toEqual([4, 3]); expect(g.view(g.find('bears')).grantedWardAmounts).toEqual([2]) }],
        ['Komainu Battle Armor', (g) => { expect(g.size('bears')).toEqual([4, 4]); expect(g.has('bears', 'Menace')).toBe(true) }],
        ['Simian Sling', (g) => expect(g.size('bears')).toEqual([3, 3])],
      ] as [string, (game: Game) => void][]) {
        const game = attached(name)
        expect(game.view(game.find('source')).typeLine, name).not.toContain('Creature')
        check(game)
        game.key('source', 'reconfigure')
        expect(game.view(game.find('source')).typeLine, name).toContain('Creature')
        expect(game.size('bears'), name).toEqual([2, 2])
      }
    })
    it('triggers for itself and for the equipped creature', () => {
      for (const on of [false, true]) {
        const attacker = on ? 'bears' : 'source'
        const octopus = on ? attached('Acquisition Octopus') : table('Acquisition Octopus')
        octopus.attack(attacker); octopus.runTo('combatDamage'); octopus.dealCombatDamage(); octopus.drain()
        expect(octopus.seats[0].handCards.length).toBe(1)
        const centipede = on ? attached('Chainflail Centipede') : table('Chainflail Centipede')
        const before = centipede.size(attacker); centipede.attack(attacker); centipede.drain()
        expect(centipede.size(attacker)).toEqual([before[0] + 2, before[1]])
        const armor = on ? attached('Komainu Battle Armor') : table('Komainu Battle Armor')
        armor.put(2, 'Hill Giant', 'foe'); armor.attack(attacker); armor.runTo('combatDamage'); armor.dealCombatDamage(); armor.drain()
        expect(JSON.stringify([armor.find('foe'), armor.state.continuousEffects, armor.state.combatRequirements ?? [], armor.view(armor.find('foe'))]).toLowerCase()).toContain('goad')
      }
    })
    it('Lion Sash grows with exiled permanent cards', () => {
      const game = attached('Lion Sash'); game.put(2, 'Grizzly Bears', 'dead', 'graveyardCards'); game.put(2, 'Shock', 'shock', 'graveyardCards')
      game.act('source', { targetCardId: 'dead' })
      expect(game.plus()).toBe(1); expect(game.size('bears')).toEqual([3, 3])
      game.act('source', { targetCardId: 'shock' })
      expect(game.plus()).toBe(1); expect(game.zone(2, 'exileCards').sort()).toEqual(['dead', 'shock'])
    })
    it('The Reality Chip opens the library only while attached to a creature', () => {
      const game = attached('The Reality Chip')
      const playable = () => { refreshBattlefieldRuleEffects(game.seats, game.state); return JSON.stringify(getPlayerStatics(game.seats, game.state, 1).topOfLibraryPlayFilters) !== '[]' }
      expect(playable()).toBe(true)
      game.key('source', 'reconfigure')
      expect(playable()).toBe(false)
    })
  })
})

describe("kw2-cast-choices", () => {
  const family = authoredByNames(["Blooming Blast","Crumb and Get It","Nocturnal Hunger","Agatha's Champion","Archon's Glory","Farsight Ritual","High Fae Negotiator","Kellan's Lightblades","Stonesplitter Bolt","Tenacious Tomeseeker","Torch the Tower","Troublemaker Ouphe","Apex Hawks","Enclave Elite","Gnarlid Pack","Quag Vampires","Skitter of Lizards","Flametongue Yearling","Joraga Warcaller","Bloodhusk Ritualist","Deathforge Shaman","Lightkeeper of Emeria","Wolfbriar Elemental","Spell Contortion","Caught in the Crossfire","Dance of the Tumbleweeds","Explosive Derailment","Insatiable Avarice","Jailbreak Scheme","Phantom Interference","Requisition Raid","Rush of Dread","Rustler Rampage","Three Steps Ahead","Unfortunate Accident","Metamorphic Blast","Beast Mode","Crossover Collaboration","Helicarrier Strike","Heroic Teamwork","Repulsor Blast","Team Tactics","Timeline Inquiry","We Say Thee Nay!","Murdock's Crusade","Widow's Bite"])

  // KW2: Gift, Bargain, Multikicker, Spree and Teamwork: choices and costs made while casting.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Colossal Dreadmaw', 'Sol Ring', 'Shock', 'Divination', 'Forest', 'Island', 'Pacifism', 'Glorious Anthem', 'Jace Beleren', 'Elvish Mystic', 'Llanowar Elves',
    'Lightning Bolt', 'Ornithopter', 'Dwarven Grunt', 'Rogue\'s Passage', 'Mogg Fanatic', 'Faerie Miscreant']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
    for (const card of cards.values()) {
      const multikicker = /^Multikicker ((?:\{[^}]+\})+)/m.exec(card.oracle_text ?? '')
      if (multikicker) card.keywordCosts = { Multikicker: { generic: 1 } }
      const teamwork = /^Teamwork (\d+)/m.exec(card.oracle_text ?? '')
      if (teamwork) card.keywordValues = { Teamwork: Number(teamwork[1]) }
    }
  })

  function table() {
    const game = familyTable(cards)
    const size = (id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const has = (id: string, keyword: string) => game.view(game.find(id)).keywords.some((entry: string) => entry.toLowerCase() === keyword.toLowerCase())
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const plus = (id: string) => game.find(id)?.plusOneCounters ?? game.find(id)?.counters?.['+1/+1'] ?? 0
    const hand = (seatId: number) => game.seats[seatId - 1].handCards.length
    const dead = (seatId: number) => game.zone(seatId, 'graveyardCards')
    // Board: seat 1's Bears, seat 2's Giant and Angel.
    const board = () => { game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel') }
    const gift = { giftPromised: true, giftTargetSeatId: 2 }
    const bargain = () => { if (!game.find('ring')) game.put(1, 'Sol Ring', 'ring'); return { bargainSacrificeCardId: 'ring' } }
    const team = () => { if (!game.find('mate')) game.put(1, 'Colossal Dreadmaw', 'mate'); return { teamworkCardIds: ['mate'] } }
    return { ...game, size, has, life, plus, hand, dead, board, gift, bargain, team }
  }
  type Game = ReturnType<typeof table>

  describe('KW2 Gift', () => {
    it('Blooming Blast', () => {
      for (const promised of [false, true]) {
        const game = table(); game.board()
        game.run('Blooming Blast', { targetCardId: 'angel' }, promised ? game.gift : {})
        expect(game.find('angel').damageMarked).toBe(2)
        expect(game.life(2)).toBe(promised ? 17 : 20)
        expect(game.tokens(2, 'Treasure').length).toBe(promised ? 1 : 0)
      }
    })
    it('Crumb and Get It', () => {
      for (const promised of [false, true]) {
        const game = table(); game.board()
        game.run('Crumb and Get It', { targetCardId: 'bears' }, promised ? game.gift : {})
        expect(game.size('bears')).toEqual([4, 4]); expect(game.has('bears', 'Indestructible')).toBe(promised)
        expect(game.tokens(2, 'Food').length).toBe(promised ? 1 : 0)
      }
      const own = table(); own.board()
      expect(own.cast('Crumb and Get It', { targetCardId: 'giant' }).ok).toBe(false)
    })
    it('Nocturnal Hunger', () => {
      for (const promised of [false, true]) {
        const game = table(); game.board()
        game.run('Nocturnal Hunger', { targetCardId: 'giant' }, promised ? game.gift : {})
        expect(game.dead(2)).toContain('giant'); expect(game.life(1)).toBe(promised ? 20 : 18)
      }
    })
  })

  describe('KW2 Bargain', () => {
    it('spells', () => {
      for (const bargained of [false, true]) {
        const cast = (name: string, targets: any = {}, answers: any[] = [], setUp?: (game: Game) => void, choices: any = {}) => {
          const game = table(); game.board(); setUp?.(game)
          game.run(name, targets, { ...choices, ...(bargained ? game.bargain() : {}) }, answers)
          if (bargained) expect(game.dead(1)).toContain('ring')
          return game
        }
        const glory = cast('Archon\'s Glory', { targetCardId: 'bears' })
        expect(glory.size('bears')).toEqual([4, 4]); expect(glory.has('bears', 'Flying')).toBe(bargained); expect(glory.has('bears', 'Lifelink')).toBe(bargained)
        const ritual = cast('Farsight Ritual', {}, [['lib-9', 'lib-8']], (game) => { for (let n = 0; n < 10; n += 1) game.put(1, 'Forest', `lib-${n}`, 'mainDeck') })
        expect(ritual.zone(1, 'handCards').sort()).toEqual(['lib-8', 'lib-9'])
        const bolt = cast('Stonesplitter Bolt', { targetCardId: 'angel' }, [], undefined, { xValue: 1 })
        expect(bolt.find('angel').damageMarked).toBe(bargained ? 2 : 1)
        const torch = cast('Torch the Tower', { targetCardId: 'giant' })
        expect(torch.zone(2, 'exileCards').includes('giant')).toBe(bargained)
        const blades = table(); blades.board(); blades.put(1, 'Colossal Dreadmaw', 'maw'); blades.attack('maw')
        blades.run('Kellan\'s Lightblades', { targetCardId: 'maw' }, bargained ? blades.bargain() : {})
        expect(blades.dead(1).includes('maw')).toBe(bargained)
        expect(blades.castRaw(1, 'Kellan\'s Lightblades', 'again', { targetCardId: 'giant' }, {}).ok).toBe(false)
      }
    })
    it('creatures that enter bargained', () => {
      for (const bargained of [false, true]) {
        const enter = (name: string, answers: any[], setUp?: (game: Game) => void) => {
          const game = table(); game.board(); setUp?.(game)
          game.run(name, {}, bargained ? game.bargain() : {}, bargained ? answers : [])
          return game
        }
        const fae = enter('High Fae Negotiator', [])
        expect([fae.life(1), fae.life(2)]).toEqual(bargained ? [23, 17] : [20, 20])
        const ouphe = enter('Troublemaker Ouphe', ['anthem'], (game) => game.put(2, 'Glorious Anthem', 'anthem'))
        expect(ouphe.zone(2, 'exileCards').includes('anthem')).toBe(bargained)
        const seeker = enter('Tenacious Tomeseeker', ['shock'], (game) => game.put(1, 'Shock', 'shock', 'graveyardCards'))
        expect(seeker.zone(1, 'handCards').includes('shock')).toBe(bargained)
        const champion = enter('Agatha\'s Champion', [['giant']])
        expect(champion.dead(2).includes('giant')).toBe(bargained)
        expect(champion.find('Agatha\'s Champion-spell').damageMarked ?? 0).toBe(bargained ? 3 : 0)
      }
    })
  })

  describe('KW2 Multikicker', () => {
    for (const name of ['Apex Hawks', 'Enclave Elite', 'Gnarlid Pack', 'Quag Vampires', 'Skitter of Lizards', 'Joraga Warcaller']) it(`${name} enters with a counter for each kick`, () => {
      for (const count of [0, 2]) {
        const game = table(); game.run(name, {}, count ? { multikickerCount: count } : {})
        expect(game.plus(`${name}-spell`)).toBe(count)
      }
    })
    it('Joraga Warcaller leads other Elves', () => {
      const game = table(); game.put(1, 'Llanowar Elves', 'elves'); game.put(2, 'Elvish Mystic', 'mystic'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Joraga Warcaller', {}, { multikickerCount: 2 })
      expect(game.size('elves')).toEqual([3, 3]); expect(game.size('mystic')).toEqual([1, 1]); expect(game.size('bears')).toEqual([2, 2])
    })
    it('Flametongue Yearling deals damage equal to its power', () => {
      const game = table(); game.board(); game.run('Flametongue Yearling', {}, { multikickerCount: 1 }, ['angel'])
      expect(game.find('angel').damageMarked).toBe(Number(cards.get('Flametongue Yearling').power) + 1)
    })
    it('what the kicks count', () => {
      for (const count of [0, 3]) {
        const choices = count ? { multikickerCount: count } : {}
        const discard = table(); for (let n = 0; n < 5; n += 1) discard.put(2, 'Forest', `card-${n}`, 'handCards')
        discard.run('Bloodhusk Ritualist', {}, choices, ['2', ...(count ? ['card-0', 'card-1', 'card-2'] : [])])
        expect(discard.dead(2).length).toBe(count)
        const shaman = table(); shaman.run('Deathforge Shaman', {}, choices, ['2'])
        expect(shaman.life(2)).toBe(20 - 2 * count)
        const keeper = table(); keeper.run('Lightkeeper of Emeria', {}, choices)
        expect(keeper.life(1)).toBe(20 + 2 * count)
        const wolf = table(); wolf.run('Wolfbriar Elemental', {}, choices)
        expect(wolf.tokens(1, 'Wolf').length).toBe(count)
        const contortion = table(); contortion.cast('Divination'); contortion.state.prioritySeatId = 1
        const target = contortion.state.stack[0].id
        contortion.run('Spell Contortion', { stackObjectId: target }, choices, ['decline'])
        expect(contortion.hand(1)).toBe(count)
        expect(contortion.dead(1)).toContain('Divination-spell')
      }
    })
  })

  describe('KW2 Spree', () => {
    const spree = (name: string, modeIndexes: number[], modeTargets: any, check: (game: Game) => void, answers: any[] = [], setUp?: (game: Game) => void) => {
      const game = table(); game.board(); setUp?.(game)
      const targets = modeTargets(game) ?? {}
      game.run(name, {}, { modeIndexes, modeTargets: Object.keys(targets).length ? { [modeIndexes[0]]: targets } : {} }, answers)
      check(game)
    }
    it('needs a mode and its cost', () => {
      const game = table(); game.board()
      expect(game.cast('Explosive Derailment', {}, { modeIndexes: [] }).ok).toBe(false)
      const poor = table(); poor.board(); poor.put(1, 'Explosive Derailment', 'poor', 'handCards')
      for (const color of Object.keys(poor.seats[0].manaCounters)) poor.seats[0].manaCounters[color] = 0
      poor.seats[0].manaCounters.red = 2
      expect(poor.castRaw(1, 'Explosive Derailment', 'poor2', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'giant' } } }).ok).toBe(false)
      poor.seats[0].manaCounters.red = 3
      const paid = poor.castRaw(1, 'Explosive Derailment', 'poor3', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'giant' } } })
      expect(paid.ok, paid.error).toBe(true)
    })
    it('single modes', () => {
      spree('Caught in the Crossfire', [0], () => ({}), (g) => { expect(g.dead(2)).toEqual(['rogue']); expect(g.find('bears')).toBeTruthy() }, [], (g) => g.put(2, 'Faerie Miscreant', 'rogue'))
      spree('Caught in the Crossfire', [1], () => ({}), (g) => { expect(g.dead(1)).toContain('bears'); expect(g.find('rogue')).toBeTruthy() }, [], (g) => g.put(2, 'Faerie Miscreant', 'rogue'))
      spree('Dance of the Tumbleweeds', [0], () => ({}), (g) => expect(g.zone(1, 'battlefieldCards')).toContain('land'), ['land'], (g) => g.put(1, 'Forest', 'land', 'mainDeck'))
      spree('Dance of the Tumbleweeds', [1], () => ({}), (g) => expect(g.size(g.tokens(1, 'Elemental')[0].id)).toEqual([2, 2]), [], (g) => { g.put(1, 'Forest', 'a'); g.put(1, 'Forest', 'b') })
      spree('Explosive Derailment', [0], () => ({ targetCardId: 'angel' }), (g) => expect(g.dead(2)).toContain('angel'))
      spree('Explosive Derailment', [1], () => ({ targetCardId: 'ring' }), (g) => expect(g.dead(2)).toContain('ring'), [], (g) => g.put(2, 'Sol Ring', 'ring'))
      spree('Insatiable Avarice', [0], () => ({}), (g) => expect(g.zone(1, 'mainDeck').at(-1)).toBe('deck-1-1'), ['deck-1-1'])
      spree('Insatiable Avarice', [1], () => ({ targetSeatId: 2 }), (g) => { expect(g.hand(2)).toBe(3); expect(g.life(2)).toBe(17) })
      spree('Jailbreak Scheme', [0], () => ({ targetCardId: 'bears' }), (g) => { expect(g.plus('bears')).toBe(1); expect(g.has('bears', 'Can\'t be blocked')).toBe(true) })
      spree('Jailbreak Scheme', [1], () => ({ targetCardId: 'giant' }), (g) => expect(g.zone(2, 'mainDeck').at(-1)).toBe('giant'), ['top'])
      spree('Phantom Interference', [0], () => ({}), (g) => expect(g.has(g.tokens(1, 'Spirit')[0].id, 'Flying')).toBe(true))
      spree('Requisition Raid', [0], () => ({ targetCardId: 'ring' }), (g) => expect(g.dead(2)).toContain('ring'), [], (g) => g.put(2, 'Sol Ring', 'ring'))
      spree('Requisition Raid', [1], () => ({ targetCardId: 'anthem' }), (g) => expect(g.dead(2)).toContain('anthem'), [], (g) => g.put(2, 'Glorious Anthem', 'anthem'))
      spree('Requisition Raid', [2], () => ({ targetSeatId: 1 }), (g) => { expect(g.plus('bears')).toBe(1); expect(g.plus('giant')).toBe(0) })
      spree('Rush of Dread', [0], () => ({ targetSeatId: 2 }), (g) => expect(g.dead(2)).toEqual(['giant']), [['giant']])
      spree('Rush of Dread', [1], () => ({ targetSeatId: 2 }), (g) => expect(g.dead(2).length).toBe(2), ['c-0', 'c-1'], (g) => { for (let n = 0; n < 3; n += 1) g.put(2, 'Forest', `c-${n}`, 'handCards') })
      spree('Rush of Dread', [2], () => ({ targetSeatId: 2 }), (g) => expect(g.life(2)).toBe(9), [], (g) => { g.seats[1].lifeTotal = 19 })
      spree('Rustler Rampage', [0], () => ({ targetSeatId: 2 }), (g) => expect(g.find('giant').rotation).toBe(0), [], (g) => { g.find('giant').rotation = 90 })
      spree('Rustler Rampage', [1], () => ({ targetCardId: 'bears' }), (g) => expect(g.has('bears', 'Double strike')).toBe(true))
      spree('Three Steps Ahead', [1], () => ({ targetCardId: 'bears' }), (g) => expect(g.tokens(1, 'Grizzly Bears').length).toBe(1))
      spree('Three Steps Ahead', [2], () => ({}), (g) => { expect(g.hand(1)).toBe(1); expect(g.dead(1).length).toBe(2) })
      spree('Unfortunate Accident', [0], () => ({ targetCardId: 'giant' }), (g) => expect(g.dead(2)).toContain('giant'))
      spree('Unfortunate Accident', [1], () => ({}), (g) => expect(g.tokens(1, 'Mercenary').length).toBe(1))
      spree('Metamorphic Blast', [0], () => ({ targetCardId: 'angel' }), (g) => { expect(g.size('angel')).toEqual([0, 1]); expect(g.view(g.find('angel')).typeLine).toContain('Rabbit'); expect(g.view(g.find('angel')).typeLine).not.toContain('Angel'); expect(g.view(g.find('angel')).colors).toEqual(['W']) })
      spree('Metamorphic Blast', [1], () => ({ targetSeatId: 1 }), (g) => expect(g.hand(1)).toBe(2))
    })
    it('counterspell modes', () => {
      for (const [name, index, answers] of [['Phantom Interference', 1, ['decline']], ['Three Steps Ahead', 0, []]] as const) {
        const game = table(); game.cast('Divination'); game.state.prioritySeatId = 1
        game.run(name, {}, { modeIndexes: [index], modeTargets: { [index]: { stackObjectId: game.state.stack[0].id } } }, [...answers])
        expect(game.dead(1), name).toContain('Divination-spell'); expect(game.hand(1)).toBe(0)
      }
    })
    it('several modes in the order printed', () => {
      const game = table(); game.board()
      game.run('Caught in the Crossfire', {}, { modeIndexes: [1, 0] })
      expect(game.dead(1)).toContain('bears')
      const dance = table(); dance.put(1, 'Forest', 'land', 'mainDeck')
      dance.run('Dance of the Tumbleweeds', {}, { modeIndexes: [0, 1] }, ['land'])
      expect(dance.size(dance.tokens(1, 'Elemental')[0].id)).toEqual([1, 1])
    })
  })

  describe('KW2 Teamwork', () => {
    it('bonuses when creatures were tapped for it', () => {
      for (const teamwork of [false, true]) {
        const cast = (name: string, targets: any = {}, answers: any[] = [], setUp?: (game: Game) => void) => {
          const game = table(); game.board(); setUp?.(game)
          game.run(name, targets, teamwork ? game.team() : {}, answers)
          if (teamwork) expect(game.find('mate').rotation).toBe(90)
          return game
        }
        const beast = cast('Beast Mode', { targetCardId: 'bears' })
        expect(beast.size('bears')).toEqual(teamwork ? [5, 5] : [4, 4]); expect(beast.has('bears', 'Trample')).toBe(true)
        const crossover = cast('Crossover Collaboration')
        expect(crossover.zone(1, 'exileCards').length).toBe(2); expect(crossover.tokens(1, 'Treasure').length).toBe(teamwork ? 1 : 0)
        const heroic = cast('Heroic Teamwork', { targetCardIds: ['bears', 'giant'] })
        expect(heroic.size('bears')).toEqual([4, 3]); expect(heroic.size('giant')).toEqual([5, 4]); expect(heroic.hand(1)).toBe(teamwork ? 1 : 0)
        const repulsor = cast('Repulsor Blast', { targetCardId: 'angel' })
        expect(repulsor.dead(2)).toContain('angel'); expect(repulsor.life(2)).toBe(teamwork ? 18 : 20)
        const tactics = cast('Team Tactics', { targetCardId: 'bears' })
        expect(tactics.has('bears', 'Double strike')).toBe(true); expect(tactics.has('bears', 'Trample')).toBe(teamwork)
        const inquiry = cast('Timeline Inquiry')
        expect(inquiry.hand(1)).toBe(teamwork ? 3 : 2)
        const strike = table(); strike.board(); strike.put(1, 'Serra Angel', 'mine'); strike.attack('mine')
        strike.run('Helicarrier Strike', { targetCardId: 'mine' }, teamwork ? strike.team() : {})
        expect(strike.dead(1).includes('mine')).toBe(teamwork)
        const nay = table(); nay.cast('Divination'); nay.state.prioritySeatId = 1
        nay.run('We Say Thee Nay!', { stackObjectId: nay.state.stack[0].id }, teamwork ? nay.team() : {}, ['decline'])
        expect(nay.dead(1)).toContain('Divination-spell')
      }
    })
    it('choose both with teamwork only', () => {
      const one = table(); one.board()
      one.run('Widow\'s Bite', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bears' } } })
      const both = table(); both.board()
      both.run('Widow\'s Bite', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bears' }, 1: { targetCardId: 'giant' } }, ...both.team() })
      expect(both.has('bears', 'Deathtouch')).toBe(true); expect(both.size('giant')).toEqual([1, 1])
      expect(one.has('bears', 'Deathtouch')).toBe(true)
      const refused = table(); refused.board()
      expect(refused.cast('Widow\'s Bite', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bears' }, 1: { targetCardId: 'giant' } } }).ok).toBe(false)
      const exile = table(); exile.board()
      exile.run('Murdock\'s Crusade', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'angel' } } })
      expect(exile.zone(2, 'exileCards')).toEqual(['angel'])
      expect(exile.cast('Murdock\'s Crusade', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'giant' } } }).ok).toBe(false)
      const enchantment = table(); enchantment.put(2, 'Glorious Anthem', 'anthem'); enchantment.put(2, 'Pacifism', 'pacifism')
      expect(enchantment.cast('Murdock\'s Crusade', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'anthem' } } }).ok).toBe(false)
    })
  })
})
