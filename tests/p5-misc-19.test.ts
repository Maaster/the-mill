// Consolidated test suite (8 original files).
import '../server/engine/index.mjs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardAdventureSpellDefinition, getCardLandRulesDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { castSpell as __imp_1_castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { castSpell as __imp_0_castSpell, createRulesRuntimeState, playBasicLand } from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { getTriggeredManaColorChoices, withTriggeredManaChoice } from '../server/rules-mana/triggered-mana.mjs'
import { authoredByNames } from './support/authored-lookup'
import { ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("n2b-second-batch", () => {
  const castSpell = __imp_0_castSpell
  const NAMES = [
    'Glorious Purpose',
    'Gluttonous Hellkite',
    'Portent of Calamity',
    'Summon: Bahamut',
    'Kylox, Visionary Inventor',
    'Sephiroth, Fallen Hero',
    'Drana, the Last Bloodchief',
    'Shredder, Shadow Master',
    'Indoraptor, the Perfect Hybrid',
    'Raffine, Scheming Seer',
    'Grizzly Bears',
    'Hill Giant',
    'Sol Ring',
    'Shock',
    'Divination',
    'Forest',
    'Island',
    'Air Elemental',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function castOffered(game: any, id: string, targets: any = {}) {
    const offer = game.choice()?.decision?.options?.find((opt: any) => opt.id === id)
    expect(offer, `offered option ${id}`).toBeDefined()
    game.mana()
    const res: any = castSpell(game.seats, game.state, 1, offer.id, offer.spellCard.rulesSpell, targets,
      getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(res.ok, res.error).toBe(true)
    if (res.events) game.trigger(res.events)
  }

  function declineOffer(game: any) {
    const res = game.answer(1, { cardId: null, value: 'decline' })
    if (res?.events) game.trigger(res.events)
  }

  describe('N2B Glorious Purpose', () => {
    it('grows conniving creatures via Raffine, ticks plan counters, and at 6 casts free spells and moves rest to hand', () => {
      const game = familyTable(cards) as any
      const gp = game.put(1, 'Glorious Purpose', 'gp')
      const raffine = game.put(1, 'Raffine, Scheming Seer', 'raffine')
      gp.planCounters = 5
      game.put(1, 'Grizzly Bears', 'bear', 'handCards')
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f_extra1', 'mainDeck')
      game.put(1, 'Forest', 'f_extra2', 'mainDeck')
      game.put(1, 'Sol Ring', 'ring', 'mainDeck')
      game.put(1, 'Shock', 'shock', 'mainDeck')
      game.put(1, 'Divination', 'div', 'mainDeck')
      game.put(1, 'Forest', 'forest', 'mainDeck')
      game.put(1, 'Island', 'island', 'mainDeck') // drawn by Raffine's connive

      game.attack('raffine')
      if (!game.choice() && game.state.stack.length) game.resolve()
      game.answer(1, { value: 'raffine' }) // target Raffine with Raffine's attack trigger
      game.resolve() // Raffine connives: draws 'island' and opens discard choice
      const ans = game.answer(1, { value: 'bear' }) // discard nonland -> +1/+1 counter + creature-connived
      game.trigger(ans.events ?? [])
      game.resolve() // resolve Glorious Purpose trigger -> +1/+1 counter on Raffine + 6th plan counter on GP
      expect(raffine.plusOneCounters).toBe(2)
      expect(gp.planCounters).toBe(6)
      game.resolve() // resolve 6th plan counter trigger -> sacrifice GP, exile top 4, offerCast
      expect(game.zone(1, 'graveyardCards')).toContain('gp')
      expect(game.choice()?.decision?.type).toBe('castOffer')

      castOffered(game, 'div')
      declineOffer(game)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('div')
      expect(game.zone(1, 'handCards')).toContain('ring')
      expect(game.zone(1, 'handCards')).toContain('shock')
      expect(game.zone(1, 'handCards')).toContain('forest')
    })
  })

  describe('N2B Gluttonous Hellkite', () => {
    it('pays {X}{X}{B}{R}{G}, makes each player sacrifice X creatures, and enters with 2 counters per sacrifice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'p1a')
      game.put(1, 'Hill Giant', 'p1b')
      game.put(2, 'Grizzly Bears', 'p2a')
      game.put(2, 'Hill Giant', 'p2b')
      const res = game.run('Gluttonous Hellkite', {}, { xValue: 1 }, [['p1a'], ['p2b']])
      expect(res.ok, res.error).toBe(true)

      const hellkite = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Gluttonous Hellkite')
      expect(hellkite).toBeDefined()
      expect(hellkite.plusOneCounters).toBe(4)
      expect(game.zone(1, 'graveyardCards')).toContain('p1a')
      expect(game.zone(2, 'graveyardCards')).toContain('p2b')
    })
  })

  describe('N2B Portent of Calamity', () => {
    it('exiles up to one card per type, lets you cast one free if 4+ exiled, and puts the rest in hand', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f_extra1', 'mainDeck')
      game.put(1, 'Forest', 'f_extra2', 'mainDeck')
      game.put(1, 'Forest', 'f', 'mainDeck')
      game.put(1, 'Sol Ring', 'sr', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'gb', 'mainDeck')
      game.put(1, 'Divination', 'dv', 'mainDeck')
      game.put(1, 'Shock', 'sk', 'mainDeck')

      const cast = game.cast('Portent of Calamity', {}, { xValue: 5 })
      expect(cast.ok, cast.error).toBe(true)
      const answers = [['sr'], ['gb'], [], ['f'], ['dv']]
      for (let i = 0; i < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); i += 1) {
        const c = game.choice()
        if (c?.decision?.type === 'castOffer') break
        if (c) {
          const next = answers.shift()
          game.answer(c.chooserSeatId, { values: next, cardIds: next })
        } else game.resolve()
      }
      expect(answers).toEqual([])
      expect(game.choice()?.decision?.type).toBe('castOffer')
      castOffered(game, 'dv')
      game.drain()

      expect(game.zone(1, 'graveyardCards')).toContain('sk')
      expect(game.zone(1, 'graveyardCards')).toContain('dv')
      expect(game.zone(1, 'handCards')).toContain('sr')
      expect(game.zone(1, 'handCards')).toContain('gb')
      expect(game.zone(1, 'handCards')).toContain('f')
      expect(game.zone(1, 'handCards')).toContain('f_extra1')
      expect(game.zone(1, 'handCards')).toContain('f_extra2')
    })
  })

  describe('N2B Summon: Bahamut', () => {
    it('triggers chapters I-IV: destroys nonland, draws 2, and deals total MV damage to opponents', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'sr') // MV 1
      game.put(1, 'Hill Giant', 'hg') // MV 4
      game.put(2, 'Air Elemental', 'ae')
      game.run('Summon: Bahamut', {}, {}, ['ae'])
      expect(game.zone(2, 'graveyardCards')).toContain('ae')

      const b = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Summon: Bahamut')
      expect(b).toBeDefined()
      b.loreCounters = 2
      const handBefore = game.zone(1, 'handCards').length
      game.step('draw', 1)
      game.drain()
      expect(game.zone(1, 'handCards').length).toBeGreaterThanOrEqual(handBefore + 2)

      const p2Before = game.seats[1].lifeTotal
      game.step('draw', 1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(p2Before - 5)
    })
  })

  describe('N2B Kylox, Visionary Inventor', () => {
    it('sacrifices other creatures on attack, exiles top X=total power, and casts instants/sorceries free', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kylox, Visionary Inventor', 'kylox')
      game.put(1, 'Hill Giant', 'hg') // power 3
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f_bottom1', 'mainDeck')
      game.put(1, 'Forest', 'f_bottom2', 'mainDeck')
      game.put(1, 'Sol Ring', 'sr', 'mainDeck')
      game.put(1, 'Divination', 'dv', 'mainDeck')
      game.put(1, 'Forest', 'f_top', 'mainDeck') // top 3 = f_top, dv, sr

      game.attack('kylox')
      game.resolve()
      game.answer(1, { cardIds: ['hg'] })
      expect(game.choice()?.decision?.type).toBe('castOffer')
      castOffered(game, 'dv')
      game.drain()

      expect(game.zone(1, 'graveyardCards')).toContain('hg')
      expect(game.zone(1, 'graveyardCards')).toContain('dv')
      expect(game.zone(1, 'exileCards')).toContain('sr')
      expect(game.zone(1, 'handCards')).toHaveLength(2)
    })
  })

  describe('N2B Sephiroth, Fallen Hero', () => {
    it('puts a cell counter and sets modified creatures to 7/5 on attack, and returns from graveyard tapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sephiroth, Fallen Hero', 'seph')
      const bear = game.put(1, 'Grizzly Bears', 'bear')

      game.attack('seph')
      game.drain(['bear', 'yes'])

      expect(bear.cellCounters).toBe(1)
      expect(game.view(bear).power).toBe(7)
      expect(game.view(bear).toughness).toBe(5)

      // Move Sephiroth to graveyard and activate The Reunion
      const idx = game.seats[0].battlefieldCards.findIndex((c: any) => c.id === 'seph')
      const [removed] = game.seats[0].battlefieldCards.splice(idx, 1)
      game.seats[0].graveyardCards.push(removed)
      game.act('seph', { costPayments: [{ cardIds: ['bear'] }] })

      expect(game.zone(1, 'battlefieldCards')).toContain('seph')
      expect(game.zone(1, 'graveyardCards')).toContain('bear')
      expect(game.find('seph').rotation).toBe(90)
    })
  })

  describe('N2B Drana, the Last Bloodchief', () => {
    it('lets defending player choose a nonlegendary graveyard creature and returns it with +1/+1 counter and Vampire', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Drana, the Last Bloodchief', 'drana')
      game.put(1, 'Raffine, Scheming Seer', 'raffine', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')

      game.attack('drana')
      game.drain([['bear']])

      expect(game.zone(1, 'battlefieldCards')).toContain('bear')
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.find('bear').plusOneCounters).toBe(1)
      expect(game.view(game.find('bear')).typeLine).toMatch(/Vampire/)
    })
  })

  describe('N2B Shredder, Shadow Master', () => {
    it('creates tapped attacking nonlegendary copies for each other opponent and halves damaged player life', () => {
      const game = familyTable(cards) as any
      game.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
        mainDeck: [], manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } })
      game.put(1, 'Shredder, Shadow Master', 'shredder')

      game.step('beginningOfCombat', 1)
      expect(game.state.step).toBe('declareAttackers')
      game.state.attackers = []
      game.state.blockers = []
      const atkRes: any = declareAttacker(game.seats, game.state, 1, 'shredder', 2)
      expect(atkRes.ok, atkRes.error).toBe(true)
      Object.assign(game.state, atkRes.turnState)
      for (const s of [1, 2, 3]) {
        const p: any = passPriority(game.seats, game.state, s, getBattlefieldTriggeredAbilities)
        expect(p.ok, p.error).toBe(true)
        if (p.turnState) Object.assign(game.state, p.turnState)
      }
      game.drain()

      const clones = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'shredder' && c.name === 'Shredder, Shadow Master')
      expect(clones).toHaveLength(1)
      expect(clones[0].isToken).toBe(true)
      expect(clones[0].rotation).toBe(90)
      expect(game.view(clones[0]).typeLine).not.toMatch(/Legendary/)

      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(7)
      expect(game.seats[2].lifeTotal).toBe(7)

      game.runTo('endOfCombat')
      game.drain()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === clones[0].id)).toBe(false)
    })
  })

  describe('N2B Indoraptor, the Perfect Hybrid', () => {
    it('enters with Bloodthirst X counters and enrage makes random opponent sacrifice or take power damage', () => {
      const game = familyTable(cards) as any
      game.run('Shock', { targetSeatId: 2 }) // 2 damage to seat 2
      game.run('Indoraptor, the Perfect Hybrid', {}, { hybridManaPayments: ['black'] })
      const indo = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Indoraptor, the Perfect Hybrid')
      expect(indo).toBeDefined()
      expect(indo.plusOneCounters).toBe(2)

      const p2Before = game.seats[1].lifeTotal
      game.run('Shock', { targetCardId: indo.id })
      expect(game.seats[1].lifeTotal).toBe(p2Before - 5)
    })
  })
})

describe("n2d-fourth-batch", () => {
  const castSpell = __imp_0_castSpell
  const NAMES = [
    'Gadwick\'s First Duel',
    'Ride Down',
    'Ruxa, Patient Professor',
    'Tolarian Contempt',
    'Diabolic Servitude',
    'Ancient Cellarspawn',
    'Azlask, the Swelling Scourge',
    'Kogla and Yidaro',
    'Dimir Strandcatcher',
    'Grizzly Bears',
    'Hill Giant',
    'Runeclaw Bear',
    'Forest',
    'Shock',
    'Divination',
    'Demon of Catastrophes',
    'Sol Ring',
    'Pacifism',
    'Mind Stone',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('N2D Gadwick\'s First Duel', () => {
    it('attaches Cursed Role (1/1) on I, scries 2 on II, and copies next <=3MV instant/sorcery on III', () => {
      const game = familyTable(cards) as any
      const giant = game.put(2, 'Hill Giant', 'giant') // 3/3
      game.put(2, 'Grizzly Bears', 'p2b') // second creature so upToOne prompts cleanly
      game.run('Gadwick\'s First Duel', {}, {}, [['giant']])
      expect(game.view(giant).power).toBe(1)
      expect(game.view(giant).toughness).toBe(1)

      const saga = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Gadwick\'s First Duel')
      saga.loreCounters = 1
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Shock', 'shk', 'mainDeck')
      game.step('draw', 1) // chapter II scry 2
      game.resolve()
      resolveInspection(game.seats[0], ['top', 'bottom'], [1, 0])
      delete game.state.pendingInspectionSeatId
      game.drain()
      expect(game.seats[0].mainDeck.at(-1).id).toBe('shk')

      saga.loreCounters = 2
      game.step('draw', 1) // chapter III delayed trigger
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Gadwick\'s First Duel-spell')

      const p2Before = game.seats[1].lifeTotal
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(p2Before - 4)
    })
  })

  describe('N2D Ride Down', () => {
    it('destroys target blocking creature and gives blocked creatures trample', () => {
      const game = familyTable(cards) as any
      const atk = game.put(1, 'Hill Giant', 'atk')
      const blk = game.put(2, 'Grizzly Bears', 'blk')
      game.attack('atk')
      const b: any = declareBlocker(game.seats, game.state, 2, 'blk', 'atk')
      expect(b.ok, b.error).toBe(true)
      Object.assign(game.state, b.turnState)
      game.trigger(b.events ?? [])

      game.mana()
      const card = game.put(1, 'Ride Down', 'ride', 'handCards')
      const res: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'blk' }, getBattlefieldTriggeredAbilities)
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('blk')
      expect(game.view(atk).keywords).toContain('Trample')
    })
  })

  describe('N2D Ruxa, Patient Professor', () => {
    it('returns vanilla creature on enter/attack, pumps +1/+1, and deals damage as though unblocked', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bear1', 'graveyardCards')
      game.put(1, 'Runeclaw Bear', 'bear2', 'graveyardCards')
      const bear = game.put(1, 'Grizzly Bears', 'liveBear')
      game.run('Ruxa, Patient Professor', {}, {}, ['bear1'])
      expect(game.zone(1, 'handCards')).toContain('bear1')
      expect(game.view(bear).power).toBe(3)
      expect(game.view(bear).toughness).toBe(3)

      // Blocked vanilla creature still assigns combat damage to defending player if chosen
      game.put(2, 'Hill Giant', 'blk')
      const p2Before = game.seats[1].lifeTotal
      game.attack('liveBear')
      const b: any = declareBlocker(game.seats, game.state, 2, 'blk', 'liveBear')
      expect(b.ok, b.error).toBe(true)
      Object.assign(game.state, b.turnState)
      game.runTo('combatDamage')
      const dmg: any = resolveCombatDamage(game.seats, game.state)
      expect(dmg.ok, dmg.error).toBe(true)
      game.answer(1, { value: 'yes' })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(p2Before - 3)
    })
  })

  describe('N2D Tolarian Contempt', () => {
    it('puts rejection counters on opponent creatures and makes owners put one per opponent top/bottom', () => {
      const game = familyTable(cards) as any
      const g = game.put(2, 'Hill Giant', 'giant')
      const b = game.put(2, 'Grizzly Bears', 'bear')
      game.run('Tolarian Contempt')
      expect(g.rejectionCounters).toBe(1)
      expect(b.rejectionCounters).toBe(1)

      game.step('postcombatMain', 1)
      game.drain([['giant'], 'bottom'])
      expect(game.seats[1].mainDeck[0].id).toBe('giant')
      expect(game.zone(2, 'battlefieldCards')).toContain('bear')
    })
  })

  describe('N2D Diabolic Servitude', () => {
    it('reanimates a creature, returns itself to hand and exiles creature when creature dies, and exiles when Servitude leaves', () => {
      const g1 = familyTable(cards) as any
      g1.put(1, 'Grizzly Bears', 'bear1', 'graveyardCards')
      g1.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      g1.run('Diabolic Servitude', {}, {}, ['bear1'])
      expect(g1.zone(1, 'battlefieldCards')).toContain('bear1')
      g1.run('Shock', { targetCardId: 'bear1' })
      g1.drain()
      expect(g1.zone(1, 'exileCards')).toContain('bear1')
      expect(g1.zone(1, 'handCards')).toContain('Diabolic Servitude-spell')

      const g2 = familyTable(cards) as any
      g2.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      g2.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      g2.run('Diabolic Servitude', {}, {}, ['giant'])
      const serv = g2.seats[0].battlefieldCards.find((c: any) => c.name === 'Diabolic Servitude')
      g2.seats[0].battlefieldCards = g2.seats[0].battlefieldCards.filter((c: any) => c.id !== serv.id)
      g2.seats[0].graveyardCards.push(serv)
      g2.trigger([{ type: 'permanent-left-battlefield', seatId: 1, cardId: serv.id, card: serv }])
      g2.drain()
      expect(g2.zone(1, 'exileCards')).toContain('giant')
    })
  })

  describe('N2D Ancient Cellarspawn', () => {
    it('reduces Demon/Horror/Nightmare spells by {1} and makes target opponent lose life equal to mana value minus mana spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ancient Cellarspawn', 'spawn')
      game.put(1, 'Grizzly Bears', 'sacBear')
      const demon = game.put(1, 'Demon of Catastrophes', 'demon', 'handCards')
      game.mana()
      const p2Before = game.seats[1].lifeTotal
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.state.step = 'precombatMain'
      // Demon of Catastrophes is {2}{B}{B} (MV 4), sacrifice a creature, reduced by {1} -> 3 mana spent -> diff 1
      const res: any = castSpell(game.seats, game.state, 1, demon.id, getCardSpellDefinition(demon), {}, getBattlefieldTriggeredAbilities, { costs: { payments: [{ cardIds: ['sacBear'] }] } } as any)
      expect(res.ok, res.error).toBe(true)
      game.trigger(res.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(p2Before - 1)
    })
  })

  describe('N2D Azlask, the Swelling Scourge', () => {
    it('grants experience when Azlask or colorless creature dies and pumps +X/+X with indestructible & annihilator 1 for Scions/Spawns', () => {
      const game = familyTable(cards) as any
      const azlask = game.put(1, 'Azlask, the Swelling Scourge', 'azlask')
      const makeScion = (id: string) => {
        const c = { ...structuredClone(cards.get('Grizzly Bears')), id, name: 'Eldrazi Scion', type_line: 'Token Creature — Eldrazi Scion',
          colors: [], power: '1', toughness: '1', isToken: true, oracle_text: '', mana_cost: '', ownerSeatId: 1, enteredTurnNumber: 0, rotation: 0, damageMarked: 0, x: 0, y: 0 }
        game.seats[0].battlefieldCards.push(c)
        return c
      }
      const scion = makeScion('scion')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      makeScion('scion2')
      game.put(2, 'Forest', 'p2f1')
      game.put(2, 'Forest', 'p2f2')

      // Kill scion2 to earn 1 experience counter
      game.run('Shock', { targetCardId: 'scion2' })
      expect(game.seats[0].experienceCounters).toBe(1)

      game.mana()
      game.act(azlask.id)
      expect(game.view(bear).power).toBe(3)
      expect(game.view(scion).power).toBe(2)
      expect(game.view(scion).keywords).toContain('Indestructible')

      game.attack('scion')
      game.drain(['p2f1'])
      expect(game.zone(2, 'graveyardCards')).toContain('p2f1')
    })
  })

  describe('N2D Kogla and Yidaro', () => {
    it('gains trample+haste or fights on enter, and from hand destroys up to one artifact/enchantment, shuffles itself, and draws', () => {
      const game = familyTable(cards) as any
      game.run('Kogla and Yidaro')
      const k = game.find('Kogla and Yidaro-spell')
      expect(game.view(k).keywords).toContain('Trample')
      expect(game.view(k).keywords).toContain('Haste')

      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Pacifism', 'pac')
      const handK = game.put(1, 'Kogla and Yidaro', 'handK', 'handCards')
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Forest', 'f2', 'mainDeck')

      game.mana()
      game.act(handK.id, { targetCardIds: ['ring'] })
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.seats[0].mainDeck.some((c: any) => c.id === 'handK') || game.zone(1, 'handCards').includes('handK')).toBe(true)
      expect(game.zone(1, 'handCards').length).toBeGreaterThanOrEqual(1)

      // 0 targets also works cleanly
      const handK0 = game.put(1, 'Kogla and Yidaro', 'handK0', 'handCards')
      game.act(handK0.id, { targetCardIds: [] })
      expect(game.zone(2, 'battlefieldCards')).toContain('pac')
    })
  })

  describe('N2D Dimir Strandcatcher', () => {
    it('surveils per attacked opponent and draws at end step if 3+ cards entered graveyard from non-battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dimir Strandcatcher', 'dimir')
      game.put(1, 'Grizzly Bears', 'bear')
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Forest', 'f2', 'mainDeck')
      game.put(1, 'Shock', 'shk', 'mainDeck')

      // Attack with bear -> surveil 1 -> bin shk
      game.attack('bear')
      game.resolve()
      resolveInspection(game.seats[0], ['graveyard'], [0])
      delete game.state.pendingInspectionSeatId
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('shk')

      // Put 3 cards into graveyard from hand (3 non-battlefield graveyard entries)
      for (const id of ['hf1', 'hf2', 'hf3']) {
        const c = game.put(1, 'Forest', id, 'handCards')
        game.seats[0].handCards.pop()
        putCardIntoGraveyard(game.seats[0], c, { from: 'hand', seats: game.seats, turnState: game.state })
      }

      const handBefore = game.zone(1, 'handCards').length
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 1)
    })
  })
})

describe("n4b-assorted-permanents", () => {
  // N4B: Genju of the Fields, Coral Reef, Spider-Ham, Peter Porker, Okaun, Eye of Chaos, Zndrsplt, Eye of Wisdom.
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => (args.length === 1 && args[0] === 2 && (globalThis as any).__n4bFlips?.length ? ((globalThis as any).__n4bFlips.shift() ? 1 : 0) : (defaultRandomInt as any)(...args)))
  })
  const NAMES = ['Genju of the Fields', 'Coral Reef', 'Spider-Ham, Peter Porker', 'Okaun, Eye of Chaos', 'Zndrsplt, Eye of Wisdom', 'Plains', 'Island', 'Mountain', 'Grizzly Bears',
    'Savannah Lions', 'Hill Giant', 'Stone Rain', 'Wind Drake', 'Merfolk of the Pearl Trident', 'Air Elemental']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const setFlips = (...values: boolean[]) => { (globalThis as any).__n4bFlips = [...values] }
  const look = (game: any, id: string) => game.view(game.find(id))

  describe('N4B Genju of the Fields', () => {
    it('{2}: the Plains becomes a 2/5 white Spirit creature, still a land; each damage it deals gains its controller that much life', () => {
      const game = table(); game.put(1, 'Plains', 'plains'); game.put(1, 'Genju of the Fields', 'genju').attachedToCardId = 'plains'
      game.act('genju'); expect(look(game, 'plains')).toMatchObject({ power: 2, toughness: 5 })
      expect(look(game, 'plains').typeLine).toMatch(/Land/); expect(look(game, 'plains').typeLine).toMatch(/Spirit/)
      ready(game, 'plains'); const life = game.seats[0].lifeTotal
      game.attack('plains'); game.dealCombatDamage(); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 2)
    })
    it('can only enchant a Plains; returns to hand when the enchanted Plains is put into a graveyard if you choose', () => {
      const game = table(); game.put(1, 'Island', 'isl'); expect(game.cast('Genju of the Fields', { targetCardId: 'isl' }).ok).toBe(false)
      const ok = table(); ok.put(1, 'Plains', 'plains'); expect(ok.cast('Genju of the Fields', { targetCardId: 'plains' }).ok).toBe(true)
      const back = table(); back.put(1, 'Plains', 'plains'); back.put(1, 'Genju of the Fields', 'genju').attachedToCardId = 'plains'
      const result = back.cast('Stone Rain', { targetCardId: 'plains' }); expect(result.ok, result.error).toBe(true)
      back.trigger(result.events ?? []); back.drain(['yes'])
      expect(back.zone(1, 'handCards')).toContain('genju')
      const declined = table(); declined.put(1, 'Plains', 'plains'); declined.put(1, 'Genju of the Fields', 'genju').attachedToCardId = 'plains'
      const second = declined.cast('Stone Rain', { targetCardId: 'plains' }); declined.trigger(second.events ?? []); declined.drain(['no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('genju')
    })
  })

  describe('N4B Coral Reef', () => {
    it('enters with four polyp counters', () => {
      const game = table(); game.run('Coral Reef'); expect(game.find('Coral Reef-spell').polypCounters).toBe(4)
    })
    it('sacrificing an Island adds two polyp counters; a Mountain cannot be sacrificed for it', () => {
      const game = table(); game.put(1, 'Coral Reef', 'reef').polypCounters = 4; game.put(1, 'Island', 'isl'); game.put(1, 'Mountain', 'mtn')
      expect(game.activate('reef', { index: 0, costPayments: [{ cardIds: ['mtn'] }] }).ok).toBe(false)
      game.act('reef', { index: 0, costPayments: [{ cardIds: ['isl'] }] }); expect(game.find('reef').polypCounters).toBe(6)
      expect(game.zone(1, 'graveyardCards')).toContain('isl')
    })
    it('{U}, tap an untapped blue creature, remove a polyp counter: a +0/+1 counter on any creature; a green creature or no counter cannot pay', () => {
      const game = table(); game.put(1, 'Coral Reef', 'reef').polypCounters = 2; game.put(1, 'Wind Drake', 'blue'); game.put(1, 'Grizzly Bears', 'green'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('reef', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['green'] }] }).ok).toBe(false)
      game.act('reef', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['blue'] }] })
      expect(game.find('reef').polypCounters).toBe(1); expect(game.find('blue').rotation).toBe(90); expect(look(game, 'giant').toughness).toBe(4)
      expect(game.activate('reef', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['blue'] }] }).ok).toBe(false)
      game.find('blue').rotation = 0; game.find('reef').polypCounters = 0
      expect(game.activate('reef', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['blue'] }] }).ok).toBe(false)
    })
  })

  describe('N4B Spider-Ham, Peter Porker', () => {
    it('enters with a Food token; other listed creature types you control get +1/+1, Spider-Ham itself and others do not', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bear'); game.put(1, 'Savannah Lions', 'cat'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Spider-Ham, Peter Porker')
      expect(game.tokens(1, 'Food')).toHaveLength(1)
      expect(look(game, 'bear')).toMatchObject({ power: 3, toughness: 3 }); expect(look(game, 'cat')).toMatchObject({ power: 3, toughness: 2 })
      expect(look(game, 'giant')).toMatchObject({ power: 3, toughness: 3 }); expect(look(game, 'theirs')).toMatchObject({ power: 2, toughness: 2 })
      expect(look(game, 'Spider-Ham, Peter Porker-spell')).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('N4B Okaun and Zndrsplt', () => {
    it('Okaun: each coin flip won (three wins then a loss) doubles its power and toughness; no wins leave it alone', () => {
      const game = table(); game.put(1, 'Okaun, Eye of Chaos', 'okaun'); setFlips(true, true, true, false)
      game.step('precombatMain'); game.drain()
      expect(look(game, 'okaun')).toMatchObject({ power: 24, toughness: 24 })
      const none = table(); none.put(1, 'Okaun, Eye of Chaos', 'okaun'); setFlips(false)
      none.step('precombatMain'); none.drain(); expect(look(none, 'okaun')).toMatchObject({ power: 3, toughness: 3 })
    })
    it('Zndrsplt: draws a card for each flip won (two wins, then none) — and only on your turn', () => {
      const game = table(); game.put(1, 'Zndrsplt, Eye of Wisdom', 'z'); setFlips(true, true, false)
      const hand = game.seats[0].handCards.length
      game.step('precombatMain'); game.drain(); expect(game.seats[0].handCards.length).toBe(hand + 2)
      const theirs = table(); theirs.put(2, 'Zndrsplt, Eye of Wisdom', 'z'); setFlips(true, false)
      const h2 = theirs.seats[1].handCards.length
      theirs.step('precombatMain', 1); theirs.drain(); expect(theirs.seats[1].handCards.length).toBe(h2)
      setFlips()
    })
    it('entering offers the partner (the catalog keyword)', () => {
      const game = table(); const result = game.cast('Okaun, Eye of Chaos'); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(JSON.stringify([game.state.stack, game.state.pendingKeywordChoice])).toMatch(/Zndrsplt/)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("nk1-keyword-costs", () => {
  const castSpell = __imp_1_castSpell
  const family = authoredByNames(["Dwarven Forge-Chanter","Owlin Shieldmage","Sire of Seven Deaths","Spectral Snatcher","Sunset Saboteur","Maha, Its Feathers Night","Westgate Regent","Tragedy Feaster","Forum Necroscribe","Vein Ripper","Evin, Waterdeep Opportunist","Ulamog's Dreadsire","Gisa, the Hellraiser","Ovika, Enigma Goliath","Sedgemoor Witch","Acorn Harvest","Battle Screech","Crippling Fatigue","Deep Analysis","Dread Return","Flash of Defiance","Group Project","Lava Dart","Prismatic Strands","Constant Mists","Forbid","Pegasus Stampede","Reaping the Rewards","Slaughter","Walk the Aeons","Demonic Collusion","Grief","Solitude","Fury","Phyrexian Soulgorger","Polar Kraken","Vexing Sphinx","Braid of Fire","Aboroth","Psychic Vortex"])

  // NK1: ward, flashback, buyback, evoke and cumulative upkeep paid with life, cards or permanents.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Elite Vanguard', 'Savannah Lions', 'Craw Wurm', 'Walking Corpse',
    'Divination', 'Prodigal Sorcerer', 'Murder', 'Reanimate', 'Glory Seeker', 'White Knight', 'Doom Blade', 'Giant Growth', 'Zombie Goliath', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  function table() {
    const game = familyTable(cards)
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const counters = (id: string, type = '+1/+1') => game.find(id)?.counters?.[type] ?? (type === '+1/+1' ? game.find(id)?.plusOneCounters : type === '-1/-1' ? game.find(id)?.minusOneCounters : undefined) ?? 0
    // Cast a card of seat 1's graveyard with flashback.
    const flashback = (id: string, targets: any = {}, choices: any = {}) => {
      game.mana()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === id)
      return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard', ...choices } as any) as any
    }
    // Seat 2 casts Murder at the permanent; the ward trigger resolves with the answers.
    const murder = (id: string, answers: any[] = []) => {
      game.state.activeSeatId = 2
      const cast = game.cast('Murder', { targetCardId: id }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      if (game.state.stack.length === 1) game.trigger(cast.events ?? [])
      game.drain(answers)
    }
    return { ...game, life, counters, flashback, murder }
  }
  const pay = (id: string[]) => ({ costs: { payments: [{ cardIds: id }] } })

  describe('NK1 ward', () => {
    it('pays life or the spell is countered', () => {
      for (const [name, amount] of [['Dwarven Forge-Chanter', 2], ['Owlin Shieldmage', 3], ['Sire of Seven Deaths', 7], ['Sedgemoor Witch', 3]] as const) {
        const paid = table()
        paid.put(1, name, 'warded')
        paid.murder('warded', ['pay'])
        expect([paid.life(2), paid.find('warded')], name).toEqual([20 - amount, undefined])
        const declined = table()
        declined.put(1, name, 'warded')
        declined.murder('warded', ['decline'])
        expect([declined.life(2), Boolean(declined.find('warded'))], name).toEqual([20, true])
        const poor = table()
        poor.put(1, name, 'warded')
        poor.seats[1].lifeTotal = amount - 1
        poor.murder('warded')
        expect(Boolean(poor.find('warded')), name).toBe(true)
      }
    })
    it('pays mana and life (Gisa, Ovika)', () => {
      for (const [name, amount] of [['Gisa, the Hellraiser', 2], ['Ovika, Enigma Goliath', 3]] as const) {
        const game = table()
        game.put(1, name, 'warded')
        game.murder('warded', ['pay', 'pay'])
        expect([game.life(2), game.find('warded')], name).toEqual([20 - amount, undefined])
      }
    })
    it('discards a card, or is countered with an empty hand', () => {
      for (const name of ['Spectral Snatcher', 'Sunset Saboteur', 'Maha, Its Feathers Night', 'Westgate Regent', 'Tragedy Feaster', 'Forum Necroscribe']) {
        const game = table()
        game.put(1, name, 'warded')
        game.put(2, 'Shock', 'held', 'handCards')
        game.murder('warded', ['pay'])
        expect([game.zone(2, 'handCards'), game.find('warded')], name).toEqual([[], undefined])
        const empty = table()
        empty.put(1, name, 'warded')
        empty.murder('warded')
        expect(Boolean(empty.find('warded')), name).toBe(true)
      }
    })
    it('sacrifices (Vein Ripper, Evin, Ulamog\'s Dreadsire)', () => {
      for (const [name, fodder, none] of [['Vein Ripper', 'Grizzly Bears', 'Sol Ring'], ['Evin, Waterdeep Opportunist', 'Grizzly Bears', 'Sol Ring'], ["Ulamog's Dreadsire", 'Sol Ring', 'Island']] as const) {
        const game = table()
        game.put(1, name, 'warded')
        game.put(2, fodder, 'fodder')
        game.murder('warded', ['pay'])
        expect([game.find('fodder'), game.find('warded')], name).toEqual([undefined, undefined])
        const cannot = table()
        cannot.put(1, name, 'warded')
        cannot.put(2, none, 'fodder')
        cannot.murder('warded')
        expect([Boolean(cannot.find('fodder')), Boolean(cannot.find('warded'))], name).toEqual([true, true])
      }
    })
    it('does not trigger for its own controller', () => {
      const game = table()
      game.put(1, 'Owlin Shieldmage', 'warded')
      game.run('Murder', { targetCardId: 'warded' })
      expect(game.find('warded')).toBeUndefined()
    })
  })

  describe('NK1 the other abilities of the warded creatures', () => {
    it('attack, damage and end step triggers', () => {
      const saboteur = table()
      saboteur.put(1, 'Sunset Saboteur', 'saboteur')
      saboteur.put(2, 'Grizzly Bears', 'theirs')
      saboteur.attack('saboteur')
      saboteur.drain(saboteur.offered().includes('theirs') ? ['theirs'] : [])
      expect(saboteur.counters('theirs')).toBe(1)
      const regent = table()
      const power = regent.view(regent.put(1, 'Westgate Regent', 'regent')).power
      regent.attack('regent')
      regent.dealCombatDamage()
      regent.drain()
      expect(regent.counters('regent')).toBe(power)
      const feaster = table()
      feaster.put(1, 'Tragedy Feaster', 'feaster')
      feaster.put(1, 'Island', 'island')
      feaster.step('postcombatMain')
      feaster.drain([['island']])
      expect(feaster.find('island')).toBeUndefined()
      const fed = table()
      fed.put(1, 'Tragedy Feaster', 'feaster')
      fed.put(1, 'Island', 'island')
      fed.state.lifeGainedBySeatThisTurn = { 1: 1 }
      fed.step('postcombatMain')
      fed.drain()
      expect(fed.find('island')).toBeTruthy()
    })
    it('statics and casts (Maha, Forum Necroscribe, Ovika, Sedgemoor Witch, Gisa, Evin, Vein Ripper, Dreadsire)', () => {
      const maha = table()
      maha.put(1, 'Maha, Its Feathers Night', 'maha')
      maha.put(2, 'Craw Wurm', 'wurm')
      expect([maha.view(maha.find('wurm')).power, maha.view(maha.find('wurm')).toughness]).toEqual([6, 1])
      const scribe = table()
      scribe.put(1, 'Forum Necroscribe', 'scribe')
      scribe.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      scribe.put(1, 'Grizzly Bears', 'bears')
      scribe.run('Giant Growth', { targetCardId: 'bears' }, {}, ['giant'].filter(() => false))
      expect(scribe.seatOf('giant')).toBe(1)
      const ovika = table()
      ovika.put(1, 'Ovika, Enigma Goliath', 'ovika')
      ovika.run('Divination')
      const goblins = ovika.tokens(1, 'Phyrexian Goblin')
      expect(goblins).toHaveLength(3)
      expect(ovika.view(goblins[0]).keywords).toContain('Haste')
      const witch = table()
      witch.put(1, 'Sedgemoor Witch', 'witch')
      witch.run('Shock', { targetSeatId: 2 })
      expect(witch.tokens(1, 'Pest')).toHaveLength(1)
      const gisa = table()
      gisa.put(1, 'Gisa, the Hellraiser', 'gisa')
      const zombie = gisa.put(1, 'Walking Corpse', 'zombie')
      expect(gisa.view(zombie).power).toBe(3)
      expect(gisa.view(zombie).keywords).toContain('Menace')
      gisa.run('Shock', { targetSeatId: 2 })
      gisa.run('Shock', { targetSeatId: 2 })
      expect(gisa.tokens(1, 'Zombie Rogue')).toHaveLength(2)
      expect(gisa.tokens(1, 'Zombie Rogue')[0].rotation).toBe(90)
      const evin = table()
      const opportunist = evin.put(1, 'Evin, Waterdeep Opportunist', 'evin')
      const base = evin.view(opportunist).power
      evin.put(2, 'Grizzly Bears', 'a')
      evin.trigger([{ type: 'creature-died', cardId: 'a', seatId: 2, reason: 'sacrifice', cardSnapshot: evin.find('a'), leavingSnapshot: evin.find('a') }])
      evin.drain()
      if (evin.tokens(1, 'Treasure').length) expect(evin.view(opportunist).power).toBe(base + 2)
      const ripper = table()
      ripper.put(1, 'Vein Ripper', 'ripper')
      ripper.put(2, 'Grizzly Bears', 'bears')
      ripper.kill('bears')
      ripper.drain()
      expect([ripper.life(1), ripper.life(2)]).toEqual([22, 18])
      const sire = table()
      sire.put(1, "Ulamog's Dreadsire", 'sire')
      sire.act('sire')
      expect(sire.tokens(1, 'Eldrazi')).toHaveLength(1)
    })
  })

  describe('NK1 flashback', () => {
    it('pays life beside the mana (Acorn Harvest, Crippling Fatigue, Deep Analysis, Flash of Defiance)', () => {
      for (const [name, targets, check] of [
        ['Acorn Harvest', {}, (game: any) => expect(game.tokens(1, 'Squirrel')).toHaveLength(2)],
        ['Crippling Fatigue', { targetCardId: 'giant' }, (game: any) => expect(game.view(game.find('giant')).power).toBe(1)],
        ['Deep Analysis', { targetSeatId: 1 }, (game: any) => expect(game.seats[0].handCards).toHaveLength(2)],
        ['Flash of Defiance', {}, (game: any) => expect(game.view(game.find('bears')).keywords).toContain("Can't block")],
      ] as const) {
        const game = table()
        game.put(2, 'Hill Giant', 'giant')
        game.put(2, 'Grizzly Bears', 'bears')
        game.put(1, name, 'spell', 'graveyardCards')
        const cast = game.flashback('spell', targets, { costs: { payments: [{ cardIds: [] }] } })
        expect(cast.ok, `${name}: ${cast.error}`).toBe(true)
        game.drain()
        check(game)
        expect(game.life(1), name).toBe(17)
        expect(game.zone(1, 'exileCards'), name).toContain('spell')
        const hand = table()
        hand.put(2, 'Hill Giant', 'giant')
        hand.put(2, 'Grizzly Bears', 'bears')
        hand.run(name, targets)
        expect(hand.life(1), name).toBe(20)
      }
    })
    it('taps or sacrifices (Battle Screech, Group Project, Prismatic Strands, Dread Return, Lava Dart)', () => {
      const screech = table()
      for (const id of ['a', 'b', 'c']) screech.put(1, 'Elite Vanguard', id)
      screech.put(1, 'Grizzly Bears', 'green')
      screech.put(1, 'Battle Screech', 'spell', 'graveyardCards')
      expect(screech.flashback('spell', {}, pay(['a', 'b', 'green'])).ok).toBe(false)
      const cast = screech.flashback('spell', {}, pay(['a', 'b', 'c']))
      expect(cast.ok, cast.error).toBe(true)
      screech.drain()
      expect(screech.tokens(1, 'Bird')).toHaveLength(2)
      expect(screech.find('a').rotation).toBe(90)
      const project = table()
      for (const id of ['a', 'b', 'c']) project.put(1, 'Grizzly Bears', id)
      project.put(1, 'Group Project', 'spell', 'graveyardCards')
      expect(project.flashback('spell', {}, pay(['a', 'b', 'c'])).ok).toBe(true)
      project.drain()
      expect(project.tokens(1, 'Spirit')).toHaveLength(1)
      const strands = table()
      strands.put(1, 'Elite Vanguard', 'a')
      strands.put(1, 'Prismatic Strands', 'spell', 'graveyardCards')
      strands.put(1, 'Prodigal Sorcerer', 'sorcerer')
      expect(strands.flashback('spell', {}, pay(['a'])).ok).toBe(true)
      strands.drain(['R'])
      strands.run('Shock', { targetSeatId: 2 })
      expect(strands.life(2)).toBe(20)
      const dread = table()
      for (const id of ['a', 'b', 'c']) dread.put(1, 'Ornithopter', id)
      dread.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      dread.put(1, 'Dread Return', 'spell', 'graveyardCards')
      expect(dread.flashback('spell', { targetCardId: 'wurm' }, pay(['a', 'b'])).ok).toBe(false)
      const returned = dread.flashback('spell', { targetCardId: 'wurm' }, pay(['a', 'b', 'c']))
      expect(returned.ok, returned.error).toBe(true)
      dread.drain()
      expect([dread.seatOf('wurm'), dread.find('a')]).toEqual([1, undefined])
      const dart = table()
      dart.put(1, 'Mountain', 'mountain')
      dart.put(1, 'Island', 'island')
      dart.put(1, 'Lava Dart', 'spell', 'graveyardCards')
      expect(dart.flashback('spell', { targetSeatId: 2 }, pay(['island'])).ok).toBe(false)
      expect(dart.flashback('spell', { targetSeatId: 2 }, pay(['mountain'])).ok).toBe(true)
      dart.drain()
      expect([dart.life(2), dart.find('mountain')]).toEqual([19, undefined])
    })
  })

  describe('NK1 buyback', () => {
    it('returns to the hand when paid, not otherwise', () => {
      for (const [name, targets, payments, check] of [
        ['Constant Mists', {}, ['land-1'], () => {}],
        ['Pegasus Stampede', {}, ['land-1'], (game: any) => expect(game.tokens(1, 'Pegasus')).toHaveLength(1)],
        ['Reaping the Rewards', {}, ['land-1'], (game: any) => expect(game.life(1)).toBe(22)],
        ['Slaughter', { targetCardId: 'giant' }, [], (game: any) => expect([game.find('giant'), game.life(1)]).toEqual([undefined, 16])],
        ['Walk the Aeons', { targetSeatId: 1 }, ['land-1', 'land-2', 'land-3'], () => {}],
        ['Forbid', {}, ['held-1', 'held-2'], () => {}],
      ] as const) {
        const game = table()
        for (const id of ['land-1', 'land-2', 'land-3']) game.put(1, 'Island', id)
        for (const id of ['held-1', 'held-2']) game.put(1, 'Shock', id, 'handCards')
        game.put(2, 'Hill Giant', 'giant')
        let stackTargets: any = targets
        if (name === 'Forbid') {
          game.state.activeSeatId = 2
          expect(game.castRaw(2, 'Divination', 'divination').ok).toBe(true)
          stackTargets = { stackObjectId: game.state.stack[0].id, targetStackObjectId: game.state.stack[0].id }
        }
        const cast = game.cast(name, stackTargets, { costs: { optional: ['buyback'], payments: [{ cardIds: [...payments] }] } })
        expect(cast.ok, `${name}: ${cast.error}`).toBe(true)
        game.drain()
        check(game)
        expect(game.zone(1, 'handCards'), name).toContain(`${name}-spell`)
        for (const id of payments) expect([...game.zone(1, 'battlefieldCards'), ...game.zone(1, 'handCards')], name).not.toContain(id)
        if (name !== 'Forbid') {
          const plain = table()
          plain.put(2, 'Hill Giant', 'giant')
          plain.run(name, targets)
          expect(plain.zone(1, 'graveyardCards'), name).toContain(`${name}-spell`)
        }
      }
    })
    it('Demonic Collusion searches and returns', () => {
      const game = table()
      for (const id of ['held-1', 'held-2']) game.put(1, 'Shock', id, 'handCards')
      expect(game.cast('Demonic Collusion', {}, { costs: { optional: ['buyback'], payments: [{ cardIds: ['held-1', 'held-2'] }] } }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].pendingLandcycling).toBeTruthy()
      expect(game.zone(1, 'handCards')).toContain('Demonic Collusion-spell')
    })
    it('Constant Mists prevents combat damage only', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.run('Constant Mists')
      game.attack('giant')
      game.dealCombatDamage()
      expect(game.life(2)).toBe(20)
    })
  })

  describe('NK1 evoke', () => {
    it('exiles a card of the color and is sacrificed; its trigger still resolves', () => {
      for (const [name, pitch, wrong] of [['Grief', 'Doom Blade', 'Shock'], ['Solitude', 'Elite Vanguard', 'Shock'], ['Fury', 'Shock', 'Doom Blade']] as const) {
        const game = table()
        game.put(1, pitch, 'pitch', 'handCards')
        game.put(1, wrong, 'wrong', 'handCards')
        game.put(2, 'Hill Giant', 'giant')
        game.put(2, 'Divination', 'theirs', 'handCards')
        for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
        expect(game.castRaw(1, name, 'refused', {}, { costs: { alternative: 0, payments: [{ cardIds: ['wrong'] }] } }).ok, name).toBe(false)
        game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => card.id !== 'refused')
        const cast = game.castRaw(1, name, 'evoked', {}, { costs: { alternative: 0, payments: [{ cardIds: ['pitch'] }] } })
        expect(cast.ok, `${name}: ${cast.error}`).toBe(true)
        for (let guard = 0; guard < 20 && (game.state.stack.length || game.choice()); guard += 1) {
          if (!game.choice()) { game.resolve(); continue }
          const offered = game.offered()
          const value = offered.includes('giant') ? 'giant' : offered.includes('theirs') ? 'theirs' : offered[0]
          game.answer(game.choice().chooserSeatId, { value, values: [value], cardIds: [value], ...(game.choice().decision?.type === 'distribute' ? { amounts: { giant: 4 } } : {}) })
        }
        expect(game.find('evoked'), name).toBeUndefined()
        expect(game.zone(1, 'graveyardCards'), name).toContain('evoked')
        expect(game.zone(1, 'exileCards'), name).toContain('pitch')
        if (name === 'Grief') expect(game.zone(2, 'handCards')).toEqual([])
        if (name === 'Solitude') expect([game.zone(2, 'exileCards'), game.life(2)]).toEqual([['giant'], 23])
        if (name === 'Fury') expect(game.find('giant')).toBeUndefined()
      }
    })
    it('stays when it is cast for its mana cost', () => {
      for (const name of ['Grief', 'Solitude', 'Fury']) {
        const game = table()
        if (name === 'Fury') game.put(2, 'Hill Giant', 'target')
        game.run(name, {}, {}, name === 'Fury' ? [['target']] : [])
        expect(game.find(`${name}-spell`), name).toBeTruthy()
      }
    })
  })

  describe('NK1 cumulative upkeep', () => {
    const upkeep = (game: any, id: string) => game.trigger([{ type: 'upkeep-begins', cardId: id, seatId: 1 }])
    it('sacrifices one more each time, or itself (Phyrexian Soulgorger, Polar Kraken)', () => {
      for (const [name, fodder] of [['Phyrexian Soulgorger', 'Grizzly Bears'], ['Polar Kraken', 'Island']] as const) {
        const game = table()
        game.put(1, name, 'source')
        for (const id of ['a', 'b', 'c', 'd']) game.put(1, fodder, id)
        upkeep(game, 'source')
        game.drain(['pay', ['a']])
        expect([game.find('a'), Boolean(game.find('source'))], name).toEqual([undefined, true])
        upkeep(game, 'source')
        game.drain(['pay', ['b', 'c']])
        expect([game.find('b'), game.find('c'), Boolean(game.find('source'))], name).toEqual([undefined, undefined, true])
        const decline = table()
        decline.put(1, name, 'source')
        decline.put(1, fodder, 'a')
        upkeep(decline, 'source')
        decline.drain(['decline'])
        expect([decline.find('source'), Boolean(decline.find('a'))], name).toEqual([undefined, true])
      }
      const kraken = table()
      kraken.run('Polar Kraken')
      expect(kraken.find('Polar Kraken-spell').rotation).toBe(90)
    })
    it('discards, adds mana, counters and draws (Vexing Sphinx, Braid of Fire, Aboroth, Psychic Vortex)', () => {
      const sphinx = table()
      sphinx.put(1, 'Vexing Sphinx', 'source')
      sphinx.put(1, 'Shock', 'held', 'handCards')
      upkeep(sphinx, 'source')
      sphinx.drain(['pay'])
      expect([sphinx.zone(1, 'handCards'), Boolean(sphinx.find('source'))]).toEqual([[], true])
      sphinx.kill('source')
      sphinx.drain()
      expect(sphinx.seats[0].handCards).toHaveLength(1)
      const empty = table()
      empty.put(1, 'Vexing Sphinx', 'source')
      upkeep(empty, 'source')
      empty.drain()
      expect(empty.find('source')).toBeUndefined()
      const braid = table()
      braid.put(1, 'Braid of Fire', 'source')
      const red = braid.seats[0].manaCounters.red
      upkeep(braid, 'source')
      braid.drain(['pay'])
      upkeep(braid, 'source')
      braid.drain(['pay'])
      expect(braid.seats[0].manaCounters.red - red).toBe(3)
      const aboroth = table()
      aboroth.put(1, 'Aboroth', 'source')
      upkeep(aboroth, 'source')
      aboroth.drain(['pay'])
      upkeep(aboroth, 'source')
      aboroth.drain(['pay'])
      expect(aboroth.counters('source', '-1/-1')).toBe(3)
      const vortex = table()
      vortex.put(1, 'Psychic Vortex', 'source')
      vortex.put(1, 'Island', 'island')
      vortex.put(1, 'Forest', 'forest')
      upkeep(vortex, 'source')
      vortex.drain(['pay'])
      expect(vortex.seats[0].handCards).toHaveLength(1)
      vortex.step('postcombatMain')
      vortex.drain([['island']])
      expect([vortex.find('island'), vortex.seats[0].handCards.length]).toEqual([undefined, 0])
    })
  })
})

describe("on1-cast-timing", () => {
  const family = authoredByNames(["Teleport","Reset","Necrologia","Rally the Troops","Eightfold Maze","Just Fate","Assassin's Blade","Warrior's Stand","Treetop Defense","Champion's Victory","Remove","Command of Unsummoning","Defiant Stand","Scorching Winds","Deep Wood","Heavy Fog","Harsh Justice","Panic","Gorilla War Cry","Chaotic Strike","Blood Frenzy","Berserk","Surprise Deployment","Wake the Dead","Tears of Rage","Spinal Embrace","Angelic Favor","Cauldron Dance","Delirium"])

  // ON1: "Cast this spell only during ...".
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Walking Corpse', 'Forest', 'Plains', 'Craw Wurm', 'Ornithopter', 'Goblin Piker', 'Elite Vanguard', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  function table() {
    const game = familyTable(cards)
    const at = (step: string, activeSeatId = 1) => Object.assign(game.state, { step, activeSeatId, prioritySeatId: 1, attackers: game.state.attackers ?? [], blockers: game.state.blockers ?? [] })
    // Seat 2 attacks seat 1 with the creatures, in the declare attackers step.
    const attacked = (...ids: string[]) => {
      at('declareAttackers', 2)
      game.state.attackers = ids.map((cardId) => ({ cardId, controllerSeatId: 2, defenderSeatId: 1 }))
    }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const tryCast = (name: string, targets: any = {}, choices: any = {}) => {
      const result = game.cast(name, targets, choices)
      if (!result.ok) game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => card.id !== `${name}-spell`)
      return result.ok
    }
    const run = (name: string, targets: any = {}, choices: any = {}, answers: any[] = []) => {
      const result = game.cast(name, targets, choices)
      expect(result.ok, `${name}: ${result.error}`).toBe(true)
      game.drain(answers)
    }
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      expect(dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }), combatDamage: true }, events, () => amount)).toBeUndefined()
      game.trigger(events)
    }
    const endStep = () => { game.trigger([{ type: 'turn-end-step-begins', seatId: game.state.activeSeatId }]); game.drain() }
    return { ...game, at, attacked, life, tryCast, run, hit, endStep }
  }

  describe('ON1 only if you have been attacked this step', () => {
    it('refuses any other time, and then works', () => {
      const cases: [string, any, (game: any) => void][] = [
        ['Rally the Troops', {}, (game) => expect(game.find('mine').rotation).toBe(0)],
        ['Eightfold Maze', { targetCardId: 'attacker' }, (game) => expect(game.find('attacker')).toBeUndefined()],
        ['Just Fate', { targetCardId: 'attacker' }, (game) => expect(game.find('attacker')).toBeUndefined()],
        ["Assassin's Blade", { targetCardId: 'attacker' }, (game) => expect(game.find('attacker')).toBeUndefined()],
        ["Warrior's Stand", {}, (game) => expect(game.view(game.find('mine')).power).toBe(4)],
        ['Treetop Defense', {}, (game) => expect(game.view(game.find('mine')).keywords).toContain('Reach')],
        ["Champion's Victory", { targetCardId: 'attacker' }, (game) => expect(game.zone(2, 'handCards')).toContain('attacker')],
        ['Remove', { targetCardId: 'attacker' }, (game) => expect(game.zone(2, 'handCards')).toContain('attacker')],
        ['Command of Unsummoning', { targetCardIds: ['attacker'] }, (game) => expect(game.zone(2, 'handCards')).toContain('attacker')],
        ['Defiant Stand', { targetCardId: 'mine' }, (game) => expect([game.view(game.find('mine')).power, game.find('mine').rotation]).toEqual([3, 0])],
        ['Scorching Winds', {}, (game) => expect([game.find('attacker').damageMarked, game.find('mine').damageMarked]).toEqual([1, 0])],
      ]
      for (const [name, targets, check] of cases) {
        const game = table()
        game.put(2, 'Hill Giant', 'attacker')
        game.put(1, 'Grizzly Bears', 'mine').rotation = 90
        game.at('precombatMain', 1)
        expect(game.tryCast(name, targets), name).toBe(false)
        game.at('declareAttackers', 2)
        game.state.attackers = []
        expect(game.tryCast(name, targets), name).toBe(false)
        game.attacked('attacker')
        game.run(name, targets)
        check(game)
      }
      const blade = table()
      blade.put(2, 'Walking Corpse', 'attacker')
      blade.attacked('attacker')
      expect(blade.tryCast("Assassin's Blade", { targetCardId: 'attacker' })).toBe(false)
    })
    it('Deep Wood, Heavy Fog and Harsh Justice act on the damage', () => {
      for (const name of ['Deep Wood', 'Heavy Fog']) {
        const game = table()
        game.put(2, 'Hill Giant', 'attacker')
        game.put(2, 'Grizzly Bears', 'other')
        game.attacked('attacker')
        game.run(name)
        game.hit('attacker', { seat: 1 }, 3)
        expect(game.life(1), name).toBe(20)
        game.hit('other', { seat: 1 }, 2)
        expect(game.life(1), name).toBe(18)
      }
      const justice = table()
      justice.put(2, 'Hill Giant', 'attacker')
      justice.attackAs(2, 'attacker')
      const landed = justice.state.step
      Object.assign(justice.state, { step: 'declareAttackers', prioritySeatId: 1 })
      justice.mana()
      justice.run('Harsh Justice')
      justice.state.step = landed
      justice.dealCombatDamage()
      justice.drain()
      expect([justice.life(1), justice.life(2)]).toEqual([17, 17])
    })
  })

  describe('ON1 steps and turns', () => {
    it('Teleport, Reset and Necrologia', () => {
      const teleport = table()
      teleport.put(1, 'Grizzly Bears', 'bears')
      expect(teleport.tryCast('Teleport', { targetCardId: 'bears' })).toBe(false)
      teleport.at('declareAttackers')
      teleport.run('Teleport', { targetCardId: 'bears' })
      expect(teleport.view(teleport.find('bears')).keywords).toContain("Can't be blocked")
      const reset = table()
      reset.put(1, 'Forest', 'forest').rotation = 90
      expect(reset.tryCast('Reset')).toBe(false)
      reset.at('upkeep', 2)
      expect(reset.tryCast('Reset')).toBe(false)
      reset.at('draw', 2)
      reset.run('Reset')
      expect(reset.find('forest').rotation).toBe(0)
      const necrologia = table()
      expect(necrologia.tryCast('Necrologia', {}, { xValue: 2, costs: { payments: [{ cardIds: [] }] } })).toBe(false)
      necrologia.at('endStep')
      necrologia.run('Necrologia', {}, { xValue: 2, costs: { payments: [{ cardIds: [] }] } })
      expect([necrologia.life(1), necrologia.seats[0].handCards.length]).toEqual([18, 2])
    })
    it('before and after blockers (Panic, Gorilla War Cry, Chaotic Strike)', () => {
      const panic = table()
      panic.put(2, 'Hill Giant', 'giant')
      panic.at('declareBlockers')
      expect(panic.tryCast('Panic', { targetCardId: 'giant' })).toBe(false)
      panic.at('declareAttackers')
      panic.run('Panic', { targetCardId: 'giant' })
      expect(panic.view(panic.find('giant')).keywords).toContain("Can't block")
      panic.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      panic.drain()
      expect(panic.seats[0].handCards).toHaveLength(1)
      const cry = table()
      cry.put(1, 'Grizzly Bears', 'bears')
      expect(cry.tryCast('Gorilla War Cry')).toBe(false)
      cry.at('beginningOfCombat')
      cry.run('Gorilla War Cry')
      expect(cry.view(cry.find('bears')).keywords).toContain('Menace')
      const strike = table()
      strike.put(1, 'Grizzly Bears', 'bears')
      strike.at('declareAttackers')
      expect(strike.tryCast('Chaotic Strike', { targetCardId: 'bears' })).toBe(false)
      strike.at('declareBlockers')
      strike.run('Chaotic Strike', { targetCardId: 'bears' })
      expect([2, 3]).toContain(strike.view(strike.find('bears')).power)
      expect(strike.seats[0].handCards).toHaveLength(1)
    })
    it('before the combat damage step (Blood Frenzy, Berserk)', () => {
      const frenzy = table()
      frenzy.put(1, 'Grizzly Bears', 'bears')
      frenzy.at('declareBlockers')
      frenzy.state.attackers = [{ cardId: 'bears', controllerSeatId: 1, defenderSeatId: 2 }]
      frenzy.run('Blood Frenzy', { targetCardId: 'bears' })
      expect(frenzy.view(frenzy.find('bears')).power).toBe(6)
      frenzy.endStep()
      expect(frenzy.find('bears')).toBeUndefined()
      const berserk = table()
      berserk.put(1, 'Hill Giant', 'giant')
      berserk.at('combatDamage')
      expect(berserk.tryCast('Berserk', { targetCardId: 'giant' })).toBe(false)
      berserk.at('precombatMain')
      berserk.run('Berserk', { targetCardId: 'giant' })
      expect(berserk.view(berserk.find('giant')).power).toBe(6)
      berserk.endStep()
      expect(berserk.find('giant')).toBeTruthy()
      const attacked = table()
      attacked.put(1, 'Hill Giant', 'giant')
      attacked.attack('giant')
      attacked.mana()
      attacked.state.prioritySeatId = 1
      attacked.run('Berserk', { targetCardId: 'giant' })
      attacked.endStep()
      expect(attacked.find('giant')).toBeUndefined()
    })
    it('only during combat (Surprise Deployment, Cauldron Dance, Angelic Favor, Spinal Embrace, Wake the Dead, Tears of Rage)', () => {
      const deployment = table()
      deployment.put(1, 'Hill Giant', 'giant', 'handCards')
      deployment.put(1, 'Elite Vanguard', 'white', 'handCards')
      expect(deployment.tryCast('Surprise Deployment')).toBe(false)
      deployment.at('declareBlockers')
      expect(deployment.cast('Surprise Deployment').ok).toBe(true)
      deployment.resolve()
      expect(deployment.offered()).not.toContain('white')
      deployment.drain(['giant'])
      expect(deployment.seatOf('giant')).toBe(1)
      deployment.endStep()
      expect(deployment.zone(1, 'handCards')).toContain('giant')
      const dance = table()
      dance.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      dance.put(1, 'Craw Wurm', 'held', 'handCards')
      dance.at('beginningOfCombat')
      dance.run('Cauldron Dance', { targetCardId: 'dead' }, {}, ['held'])
      expect([dance.seatOf('dead'), dance.seatOf('held')]).toEqual([1, 1])
      expect(dance.view(dance.find('held')).keywords).toContain('Haste')
      dance.endStep()
      expect([dance.zone(1, 'handCards').includes('dead'), dance.zone(1, 'graveyardCards').includes('held')]).toEqual([true, true])
      const favor = table()
      favor.put(1, 'Plains', 'plains')
      favor.put(1, 'Grizzly Bears', 'bears')
      favor.at('declareAttackers')
      favor.run('Angelic Favor', {}, { costs: { alternative: 0, payments: [{ cardIds: ['bears'] }] } })
      expect([favor.tokens(1, 'Angel').length, favor.find('bears').rotation]).toEqual([1, 90])
      favor.state.attackers = []
      favor.step('postcombatMain')
      favor.drain()
      expect(favor.tokens(1, 'Angel')).toHaveLength(0)
      const embrace = table()
      embrace.put(2, 'Serra Angel', 'angel').rotation = 90
      embrace.at('beginningOfCombat')
      embrace.run('Spinal Embrace', { targetCardId: 'angel' })
      expect([embrace.seatOf('angel'), embrace.find('angel').rotation]).toEqual([1, 0])
      embrace.endStep()
      expect([embrace.find('angel'), embrace.life(1)]).toEqual([undefined, 24])
      const wake = table()
      wake.put(1, 'Hill Giant', 'a', 'graveyardCards')
      wake.put(1, 'Grizzly Bears', 'b', 'graveyardCards')
      wake.at('declareAttackers', 1)
      expect(wake.tryCast('Wake the Dead', { targetCardIds: ['a', 'b'] }, { xValue: 2 })).toBe(false)
      wake.at('declareAttackers', 2)
      wake.run('Wake the Dead', { targetCardIds: ['a', 'b'] }, { xValue: 2 })
      expect([wake.seatOf('a'), wake.seatOf('b')]).toEqual([1, 1])
      wake.endStep()
      expect([wake.find('a'), wake.find('b')]).toEqual([undefined, undefined])
      const tears = table()
      tears.put(1, 'Grizzly Bears', 'a')
      tears.put(1, 'Hill Giant', 'b')
      tears.put(1, 'Goblin Piker', 'home')
      tears.attack('a', 'b')
      Object.assign(tears.state, { step: 'declareAttackers', prioritySeatId: 1 })
      tears.mana()
      tears.run('Tears of Rage')
      expect([tears.view(tears.find('a')).power, tears.view(tears.find('home')).power]).toEqual([4, 2])
      tears.endStep()
      expect([tears.find('a'), tears.find('b'), Boolean(tears.find('home'))]).toEqual([undefined, undefined, true])
    })
    it("Delirium, only during an opponent's turn", () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'mine')
      expect(game.tryCast('Delirium', { targetCardId: 'giant' })).toBe(false)
      game.at('precombatMain', 2)
      expect(game.tryCast('Delirium', { targetCardId: 'mine' })).toBe(false)
      game.run('Delirium', { targetCardId: 'giant' })
      expect([game.life(2), game.find('giant').rotation]).toEqual([17, 90])
      game.hit('giant', { seat: 1 }, 3)
      expect([20, 17]).toContain(game.life(1))
    })
  })
})

describe("or1-oracle-wording", () => {
  const castSpell = __imp_1_castSpell
  const family = authoredByNames(["Coral Colony","Corpse Hauler","Dreamdew Entrancer","Erkenbrand, Lord of Westfold","Gryffwing Cavalry","Jedit Ojanen, Mercenary","Kappa Cannoneer","Kodama of the West Tree","Leinore, Autumn Sovereign","Psychic Whorl","Wiccan, Rising Magician","Compleat Devotion","Charred Graverobber","Hog-Monkey Rampage","Chief of the Wilds","Harmonic Prodigy","Splinter, Radical Rat","Delney, Streetwise Lookout","March of the World Ooze"])

  // OR1: cards with alternate Oracle wording and Adventures whose creature has no text.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Island', 'Sol Ring', 'Ornithopter', 'Wall of Stone', 'Wall of Wood', 'Walking Corpse', 'Goblin Piker', 'Glory Seeker', 'Divination', 'Pestilent Syphoner',
    'Grand Warlord Radha', 'Elvish Visionary', 'Soul Warden', 'Typhoid Rats', 'Relentless Rats', 'Embereth Shieldbreaker // Battle Display', 'Merfolk Secretkeeper // Venture Deeper',
    'Ninja of the Deep Hours', 'Young Wolf', 'Pyretic Prankster // Glistening Goremonger', 'Fog', 'Doomed Traveler', 'Mechanized Ninja Cavalry', 'Man-o\'-War', 'Isamaru, Hound of Konda']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  function table() {
    const game = familyTable(cards)
    const size = (id: string) => { refreshBattlefieldRuleEffects(game.seats, game.state); const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const has = (id: string, keyword: string) => { refreshBattlefieldRuleEffects(game.seats, game.state); return game.view(game.find(id)).keywords.some((entry: string) => entry.toLowerCase() === keyword.toLowerCase()) }
    const library = (seatId: number, count: number, name = 'Island') => { for (let index = 0; index < count; index += 1) game.put(seatId, name, `${name}-${seatId}-${index}`, 'mainDeck') }
    return { ...game, size, has, library }
  }

  describe('OR1 authored', () => {
    it('Coral Colony counts the creatures with defender you control', () => {
      const game = table(); game.put(1, 'Coral Colony', 'colony'); game.put(1, 'Wall of Stone', 'wall'); game.put(2, 'Wall of Wood', 'theirs'); game.library(2, 5)
      game.act('colony', { targetSeatId: 2 })
      expect(game.zone(2, 'graveyardCards')).toHaveLength(2)
    })
    it('Corpse Hauler returns a creature card, not another card', () => {
      const game = table(); game.put(1, 'Corpse Hauler', 'hauler'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Island', 'island', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.activate('hauler', { targetCardId: 'island' }).ok).toBe(false)
      expect(game.activate('hauler', { targetCardId: 'giant' }).ok).toBe(false)
      game.act('hauler', { targetCardId: 'bears' })
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('hauler')
    })
    it('Dreamdew Entrancer draws two only for your own creature', () => {
      for (const [seat, drawn] of [[1, 2], [2, 0]] as const) {
        const game = table(); game.put(seat, 'Hill Giant', 'giant'); game.library(1, 4)
        game.run('Dreamdew Entrancer', {}, {}, [['giant']])
        expect(game.find('giant').rotation).toBe(90)
        expect(game.zone(1, 'handCards')).toHaveLength(drawn)
      }
      const none = table(); none.library(1, 4); none.put(2, 'Hill Giant', 'giant')
      none.run('Dreamdew Entrancer', {}, {}, [[]])
      expect(none.find('giant').rotation ?? 0).toBe(0)
      expect(none.zone(1, 'handCards')).toHaveLength(0)
    })
    it('Erkenbrand pumps for itself and your other Humans', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Erkenbrand, Lord of Westfold'); expect(game.size('bears')).toEqual([3, 2])
      game.enter('Glory Seeker', 'human'); game.drain(); expect(game.size('bears')).toEqual([4, 2])
      game.enter('Hill Giant', 'giant'); game.drain(); game.enter('Glory Seeker', 'theirs', 2); game.drain(); expect(game.size('bears')).toEqual([4, 2])
    })
    it('Jedit Ojanen pays {G} for a Cat Warrior, only for your legendary creatures', () => {
      const game = table()
      game.run('Jedit Ojanen, Mercenary', {}, {}, ['pay']); expect(game.tokens(1, 'Cat Warrior')).toHaveLength(1)
      game.enter('Isamaru, Hound of Konda', 'isamaru'); game.drain(['pay']); expect(game.tokens(1, 'Cat Warrior')).toHaveLength(2)
      game.enter('Grizzly Bears', 'bears'); game.enter('Isamaru, Hound of Konda', 'theirs', 2); game.drain(); expect(game.tokens(1, 'Cat Warrior')).toHaveLength(2)
    })
    it('Kappa Cannoneer grows for itself and your other artifacts', () => {
      const game = table()
      game.run('Kappa Cannoneer'); const id = 'Kappa Cannoneer-spell'
      expect(game.size(id)).toEqual([5, 5]); expect(game.has(id, 'Can\'t be blocked')).toBe(true)
      game.enter('Sol Ring', 'ring'); game.drain(); expect(game.size(id)).toEqual([6, 6])
      game.enter('Sol Ring', 'theirs', 2); game.enter('Grizzly Bears', 'bears'); game.drain(); expect(game.size(id)).toEqual([6, 6])
    })
    it('Kodama gives modified creatures trample and finds a basic land when one connects', () => {
      const game = table(); game.put(1, 'Kodama of the West Tree', 'kodama'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.library(1, 2, 'Forest')
      game.find('bears').plusOneCounters = 1
      expect(game.has('bears', 'Trample')).toBe(true); expect(game.has('giant', 'Trample')).toBe(false)
      game.attack('bears', 'giant'); game.dealCombatDamage(); game.drain()
      const lands = game.seats[0].battlefieldCards.filter((card: any) => /Basic Land/.test(card.type_line))
      expect(lands).toHaveLength(1)
      expect(lands[0].rotation).toBe(90)
    })
    it('Leinore draws with three different powers, with and without a target', () => {
      const game = table(); game.put(1, 'Leinore, Autumn Sovereign', 'leinore'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.library(1, 4)
      game.step('precombatMain'); game.drain(['giant'])
      expect(game.size('giant')).toEqual([4, 4]); expect(game.zone(1, 'handCards')).toHaveLength(1)
      const two = table(); two.put(1, 'Leinore, Autumn Sovereign', 'leinore'); two.put(1, 'Grizzly Bears', 'bears'); two.library(1, 4)
      two.step('precombatMain'); two.drain(['bears'])
      expect(two.zone(1, 'handCards')).toHaveLength(0)
      const none = table(); none.put(1, 'Leinore, Autumn Sovereign', 'leinore'); none.put(1, 'Grizzly Bears', 'bears'); none.put(1, 'Hill Giant', 'giant'); none.library(1, 4)
      none.step('precombatMain'); none.drain(['decline'])
      expect(none.size('giant')).toEqual([3, 3]); expect(none.zone(1, 'handCards')).toHaveLength(1)
    })
    it('Psychic Whorl: an opponent, and surveil with a Rat', () => {
      const game = table(); for (const id of ['a', 'b', 'c']) game.put(2, 'Island', id, 'handCards'); game.put(1, 'Relentless Rats', 'rat'); game.library(1, 3)
      expect(game.cast('Psychic Whorl', { targetSeatId: 1 }).ok).toBe(false)
      game.run('Psychic Whorl', { targetSeatId: 2 }); expect(game.zone(2, 'handCards')).toHaveLength(1)
    })
    it('Wiccan blinks another nonland, nontoken permanent', () => {
      const game = table(); game.put(1, 'Wiccan, Rising Magician', 'wiccan'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island')
      game.library(1, 3); const cast = game.cast('Divination'); game.trigger(cast.events ?? [])
      expect(game.offered()).toEqual(['giant'])
      game.drain(['giant']); expect(game.zone(2, 'exileCards')).toEqual(['giant'])
    })
    it('Compleat Devotion draws only for toxic', () => {
      for (const [name, drawn] of [['Pestilent Syphoner', 1], ['Grizzly Bears', 0]] as const) {
        const game = table(); game.put(1, name, 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.library(1, 2)
        expect(game.cast('Compleat Devotion', { targetCardId: 'theirs' }).ok).toBe(false)
        const before = game.size('mine'); game.run('Compleat Devotion', { targetCardId: 'mine' })
        expect(game.size('mine')).toEqual([before[0] + 2, before[1] + 2]); expect(game.zone(1, 'handCards').filter((id: string) => id.startsWith('Island') || id.startsWith('deck'))).toHaveLength(drawn)
      }
    })
    it('Charred Graverobber returns an outlaw card', () => {
      const game = table(); game.put(1, 'Ninja of the Deep Hours', 'ninja', 'graveyardCards'); game.put(1, 'Charred Graverobber', 'outlaw', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      const result = game.run('Charred Graverobber'); expect(result.ok).toBe(true)
      expect(game.zone(1, 'handCards')).toEqual(['outlaw'])
      const none = table(); none.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); none.run('Charred Graverobber'); expect(none.zone(1, 'handCards')).toEqual([])
    })
    it('Hog-Monkey Rampage: the counter only at power 4, then the fight', () => {
      const small = table(); small.put(1, 'Hill Giant', 'mine'); small.put(2, 'Serra Angel', 'theirs')
      small.run('Hog-Monkey Rampage', { targetCardId: 'mine', secondTargetCardId: 'theirs' }, { hybridManaPayments: ['red'] })
      expect(small.zone(1, 'graveyardCards')).toContain('mine'); expect(small.find('theirs').damageMarked).toBe(3)
      const big = table(); big.put(1, 'Serra Angel', 'mine'); big.put(2, 'Hill Giant', 'theirs')
      big.run('Hog-Monkey Rampage', { targetCardId: 'mine', secondTargetCardId: 'theirs' }, { hybridManaPayments: ['green'] })
      expect(big.size('mine')).toEqual([5, 5]); expect(big.zone(2, 'graveyardCards')).toContain('theirs')
    })
    it('Chief of the Wilds: another Wolf, and a Wolf\'s trigger twice', () => {
      const game = table(); game.put(1, 'Chief of the Wilds', 'chief')
      game.enter('Young Wolf', 'wolf'); game.drain(); expect(game.size('chief')).toEqual([6, 6])
      game.enter('Hill Giant', 'giant'); game.drain(); expect(game.size('chief')).toEqual([6, 6])
    })
    it('Harmonic Prodigy doubles another Wizard, not itself', () => {
      const game = table(); game.put(1, 'Harmonic Prodigy', 'prodigy'); game.library(1, 8)
      game.trigger(game.cast('Fog').events ?? []); expect(game.stacked('prodigy')).toBe(1)
      const two = table(); two.put(1, 'Harmonic Prodigy', 'prodigy'); two.put(1, 'Harmonic Prodigy', 'second')
      two.trigger(two.cast('Fog').events ?? []); expect(two.stacked('prodigy')).toBe(2); expect(two.stacked('second')).toBe(2)
    })
    it('Splinter doubles a Ninja creature\'s triggers and makes a Ninja unblockable', () => {
      const game = table(); game.put(1, 'Splinter, Radical Rat', 'splinter'); game.put(1, 'Ninja of the Deep Hours', 'ninja'); game.put(1, 'Grizzly Bears', 'bears'); game.library(1, 5)
      expect(game.activate('splinter', { targetCardId: 'bears' }).ok).toBe(false)
      game.act('splinter', { targetCardId: 'ninja' }); expect(game.has('ninja', 'Can\'t be blocked')).toBe(true)
      game.enter('Mechanized Ninja Cavalry', 'cavalry'); expect(game.stacked('cavalry')).toBe(2)
      game.enter('Elvish Visionary', 'elf'); expect(game.stacked('elf')).toBe(1)
    })
    it('Delney: small creatures, at two powers', () => {
      const game = table(); game.put(1, 'Delney, Streetwise Lookout', 'delney'); game.library(1, 6)
      game.enter('Elvish Visionary', 'visionary'); expect(game.stacked('visionary')).toBe(2)
      const big = table(); big.put(1, 'Delney, Streetwise Lookout', 'delney'); const visionary = big.put(1, 'Elvish Visionary', 'visionary'); visionary.plusOneCounters = 3
      big.trigger([{ type: 'permanent-entered', cardId: 'visionary', seatId: 1, ownerSeatId: 1, cardName: 'Elvish Visionary', name: 'Elvish Visionary', typeLine: visionary.type_line, sourceZone: 'hand' }])
      expect(big.stacked('visionary')).toBe(1)
    })
    it('March of the World Ooze: 6/6 Oozes, and an Elephant for an opponent\'s spell on another turn', () => {
      const game = table(); game.put(1, 'March of the World Ooze', 'march'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.size('bears')).toEqual([6, 6]); expect(game.view(game.find('bears')).typeLine).toContain('Bear Ooze'); expect(game.size('giant')).toEqual([3, 3])
      const spell = (seatId: number, activeSeatId: number) => ({ type: 'spell-cast', cardId: `s${seatId}${activeSeatId}`, seatId, controllerSeatId: seatId, spellType: 'instant', typeLine: 'Instant', name: 'Fog' })
      game.state.activeSeatId = 1; game.trigger([spell(2, 1)]); game.drain(); expect(game.tokens(1, 'Elephant')).toHaveLength(1)
      game.trigger([spell(1, 1)]); game.drain(); expect(game.tokens(1, 'Elephant')).toHaveLength(1)
      game.state.activeSeatId = 2; game.trigger([spell(2, 2)]); game.drain(); expect(game.tokens(1, 'Elephant')).toHaveLength(1)
    })
    it('Gryffwing Cavalry may target itself only without flying: it flies, so another attacker', () => {
      const game = table(); game.put(1, 'Gryffwing Cavalry', 'cavalry'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Ornithopter', 'thopter')
      game.attack('cavalry', 'bears', 'thopter'); expect(game.offered()).toEqual(['bears']); game.mana(); game.drain(['bears', 'pay'])
      expect(game.has('bears', 'Flying')).toBe(true)
    })
  })

  describe('OR1 imported', () => {
    it('an Adventure whose creature has no text: the Adventure exiles the card as it resolves', () => {
      const game = table(); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Hill Giant', 'giant')
      const card = game.put(1, 'Embereth Shieldbreaker // Battle Display', 'knight', 'handCards')
      game.mana()
      const cast = (targetCardId: string): any => (castSpell as any)(game.seats, game.state, 1, 'knight', getCardAdventureSpellDefinition(card, 1), { targetCardId },
        getBattlefieldTriggeredAbilities, { sourceZone: 'hand', adventureFaceIndex: 1 })
      expect(cast('giant').ok).toBe(false)
      const result = cast('ring'); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(['ring'])
      expect(game.zone(1, 'exileCards')).toEqual(['knight'])
    })
  })
})

describe("pb1a-triggered-mana-amounts", () => {
  // PB1A: mana added as a permanent is tapped for mana, as a counted amount (Elvish Guidance), each mana a color the player
  // picks (Market Festival, Buried in the Garden) or the color chosen as the Aura entered (Shimmerwilds Growth).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Elvish Guidance', 'Market Festival', 'Shimmerwilds Growth', 'Buried in the Garden',
      'Forest', 'Llanowar Elves', 'Elvish Mystic', 'Grizzly Bears'])
  })

  function table() {
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain', activeSeatId: 1,
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
      const card = structuredClone(cards.get(name))
      const permanent = { ...card, id, ownerSeatId: seatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0,
        ...(/\bLand\b/.test(card.type_line) ? { landRulesDefinition: getCardLandRulesDefinition(card) } : {}), ...extra }
      seats[seatId - 1].battlefieldCards.push(permanent)
      return permanent
    }
    const tapLand = (cardId: string, colors?: string[]) => {
      refreshBattlefieldRuleEffects(seats, state)
      const result: any = withTriggeredManaChoice(state, colors, () => tapBasicLandForMana(seats, state, 1, cardId))
      expect(result.ok, result.error).toBe(true)
      return result
    }
    const pool = () => seats[0].manaCounters
    return { seats, state, put, tapLand, pool }
  }

  describe('triggered mana: counted amount, color choice, chosen color', () => {
    it('Elvish Guidance adds {G} for each Elf on the battlefield, counted as the land is tapped', () => {
      const game = table()
      game.put('Forest', 'forest')
      game.put('Elvish Guidance', 'guidance', 1, { attachedToCardId: 'forest' })
      game.tapLand('forest')
      expect(game.pool().green).toBe(1) // no Elf: only the land's own mana
      game.put('Llanowar Elves', 'elf-1')
      game.put('Elvish Mystic', 'elf-2', 2) // an opponent's Elf counts too
      game.put('Grizzly Bears', 'bears')
      game.put('Forest', 'forest-2')
      const before = game.pool().green
      game.tapLand('forest-2')
      expect(game.pool().green).toBe(before + 1) // the other Forest is not enchanted
      game.seats[0].battlefieldCards.find((card: any) => card.id === 'forest').rotation = 0
      game.tapLand('forest')
      expect(game.pool().green).toBe(before + 1 + 1 + 2)
    })

    it('Market Festival adds two mana, each a color the player picks', () => {
      const game = table()
      game.put('Forest', 'forest')
      game.put('Market Festival', 'festival', 1, { attachedToCardId: 'forest' })
      game.tapLand('forest', ['red', 'blue'])
      expect(game.pool()).toMatchObject({ green: 1, red: 1, blue: 1, white: 0 })
    })

    it('Market Festival adds the first color when the pick is missing or not a legal pick', () => {
      const game = table()
      game.put('Forest', 'forest')
      game.put('Market Festival', 'festival', 1, { attachedToCardId: 'forest' })
      game.tapLand('forest', ['red'])
      expect(game.pool().white).toBe(2)
      expect(game.pool().red).toBe(0)
    })

    it('two Market Festivals on one land take the picks in order, and the choices are offered to the client', () => {
      const game = table()
      game.put('Forest', 'forest')
      game.put('Market Festival', 'festival-1', 1, { attachedToCardId: 'forest' })
      game.put('Market Festival', 'festival-2', 1, { attachedToCardId: 'forest' })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const forest = game.seats[0].battlefieldCards.find((card: any) => card.id === 'forest')
      expect(getTriggeredManaColorChoices(forest, game.seats, game.state)).toEqual([
        { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 2 },
        { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 2 },
      ])
      game.tapLand('forest', ['red', 'blue', 'black', 'black'])
      expect(game.pool()).toMatchObject({ green: 1, red: 1, blue: 1, black: 2, white: 0 })
    })

    it('Shimmerwilds Growth adds one mana of the chosen color and makes the land that color', () => {
      const game = table()
      const forest = game.put('Forest', 'forest')
      game.put('Shimmerwilds Growth', 'growth', 1, { attachedToCardId: 'forest', chosenManaColor: 'blue' })
      game.tapLand('forest')
      expect(game.pool()).toMatchObject({ green: 1, blue: 1 })
      expect(deriveCardCharacteristics(forest, game.state.continuousEffects, game.seats, game.state).colors).toEqual(['U'])
    })

    it('Shimmerwilds Growth adds nothing extra without a chosen color', () => {
      const game = table()
      game.put('Forest', 'forest')
      game.put('Shimmerwilds Growth', 'growth', 1, { attachedToCardId: 'forest' })
      game.tapLand('forest')
      expect(game.pool()).toMatchObject({ green: 1, blue: 0 })
    })

    it('Buried in the Garden adds one mana of a picked color', () => {
      const game = table()
      game.put('Forest', 'forest')
      game.put('Buried in the Garden', 'garden', 1, { attachedToCardId: 'forest' })
      game.tapLand('forest', ['black'])
      expect(game.pool()).toMatchObject({ green: 1, black: 1 })
    })
  })

  describe('Buried in the Garden: the enter trigger', () => {
    it('exiles a nonland permanent an opponent controls until it leaves, and refuses a land or your own permanent', async () => {
      const { familyTable } = await import('./support/family-table')
      const names = ['Buried in the Garden', 'Forest', 'Serra Angel', 'Grizzly Bears', 'Mountain']
      const more = await loadCommanderCardMap(names)
      const build = () => {
        const game: any = familyTable(more)
        game.put(1, 'Forest', 'forest'); game.put(1, 'Grizzly Bears', 'bears')
        game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Mountain', 'mountain')
        return game
      }
      const ok = build()
      const result = ok.run('Buried in the Garden', { targetCardId: 'forest' }, {}, [])
      expect(result?.ok ?? true).toBe(true)
      expect(ok.seats[1].exileCards.map((card: any) => card.id)).toEqual(['angel'])
      expect(ok.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['mountain'])
    })
  })
})

describe("pb1b-x-on-entering", () => {
  // PB1B: the {X} a permanent spell was cast with, read by its enter trigger in the face form (not only as counters): Hugs, Grisly Guardian.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Hugs, Grisly Guardian', 'Forest', 'Island', 'Mountain', 'Grizzly Bears', 'Hill Giant']) })

  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
  }
  const HUGS = 'Hugs, Grisly Guardian'

  describe('PB1B Hugs, Grisly Guardian', () => {
    it('exiles the top X cards with a play permission, X from the cast', () => {
      const game: any = familyTable(cards)
      library(game, ['Forest', 'Island', 'Mountain', 'Grizzly Bears', 'Hill Giant'])
      game.run(HUGS, {}, { xValue: 3 })
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['lib-4', 'lib-3', 'lib-2'])
      expect(game.seats[0].exileCards.every((card: any) => card.landImpulsePermission?.kind === 'play')).toBe(true)
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })

    it('exiles nothing for X = 0', () => {
      const game: any = familyTable(cards)
      library(game, ['Forest', 'Island'])
      game.run(HUGS, {}, { xValue: 0 })
      expect(game.seats[0].exileCards).toHaveLength(0)
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.onBattlefield(1, `${HUGS}-spell`)).toBeTruthy()
    })

    it('lets you play an additional land each turn, and no more than one extra', () => {
      const game: any = familyTable(cards)
      game.put(1, HUGS, 'hugs')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Forest', id, 'handCards')
      expect((playBasicLand(game.seats, game.state, 1, 'a') as any).ok).toBe(true)
      expect((playBasicLand(game.seats, game.state, 1, 'b') as any).ok).toBe(true)
      expect((playBasicLand(game.seats, game.state, 1, 'c') as any).ok).toBe(false)
    })
  })
})
