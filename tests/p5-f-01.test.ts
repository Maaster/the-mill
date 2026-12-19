// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinitions, getCardSpellDefinition } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { activateLandAbility as __imp_1_activateLandAbility, activateKeywordAbility } from '../server/rules-engine.mjs'
import { activateLandAbility as __imp_0_activateLandAbility } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { advance, attack, attackAs, finishBlocks, settleToEndOfCombat } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("f1a-transform", () => {
  const activateLandAbility = __imp_0_activateLandAbility
  // F1A: transforming and disturb two-faced cards (8 names).
  const NAMES = [
    'Gutter Skulker // Gutter Shortcut',
    'Bereaved Survivor // Dauntless Avenger',
    'Graveyard Trespasser // Graveyard Glutton',
    'Sygg, Wanderwine Wisdom // Sygg, Wanderbrine Shield',
    'Sun-Blessed Guardian // Furnace-Blessed Conqueror',
    'Conduit of Storms // Conduit of Emrakul',
    'Soul Seizer // Ghastly Haunting',
    'Matzalantli, the Great Door // The Core',
    'Grizzly Bears',
    'Hill Giant',
    'Savannah Lions',
    'Lightning Bolt',
    'Divination',
    'Sol Ring',
    'Pacifism',
    'Island',
    'Plains',
    'Mountain',
    'Jace Beleren',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 80; guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
          const next = queue.shift()
          const ans = choice.decision?.type === 'chooseObjects'
            ? game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
            : game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
          if (ans?.events?.length) game.trigger(ans.events)
          continue
        }
        if (!game.state.stack.length) break
        game.resolve()
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length) drain(queue)
    }
    const act = (cardId: string, index: number, targets: { card?: string, seat?: number, hybrid?: string[], manaChoice?: string } = {}, seatId = 1) => {
      game.state.prioritySeatId = seatId
      return activateLandAbility(game.seats, game.state, seatId, cardId, index, targets.card, targets.manaChoice, targets.seat,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targets.hybrid) as any
    }
    const disturb = (name: string, id: string, targets: any = {}, seatId = 1) => {
      const card = game.put(seatId, name, id, 'graveyardCards')
      game.state.prioritySeatId = seatId
      return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card)!, targets, getBattlefieldTriggeredAbilities,
        { sourceZone: 'disturb' }) as any
    }
    const refill = () => {
      for (const seat of game.seats) seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    }
    const enters = (card: any, seatId = 1) => {
      game.trigger([{ type: 'permanent-entered', cardId: card.id, seatId, cardName: card.name, typeLine: card.type_line }])
    }
    return { ...game, drain, act, disturb, refill, enters }
  }

  describe('F1A: transforming and disturb two-faced cards', () => {
    it('Gutter Skulker cannot be blocked attacking alone; Disturb attaches Gutter Shortcut with the same evasion and exiles on graveyard entry', () => {
      const game = table()
      const skulker = game.put(1, 'Gutter Skulker // Gutter Shortcut', 'skulker')
      game.put(2, 'Hill Giant', 'blocker')
      // Attacking alone: cannot be blocked.
      attack(game, 'skulker')
      expect(game.view(skulker).keywords).toContain("Can't be blocked")
      expect(declareBlocker(game.seats, game.state, 2, 'blocker', 'skulker').ok).toBe(false)

      // Attacking with another creature: can be blocked.
      const game2 = table()
      game2.put(1, 'Gutter Skulker // Gutter Shortcut', 'skulker')
      game2.put(1, 'Grizzly Bears', 'bears')
      game2.put(2, 'Hill Giant', 'blocker')
      attack(game2, 'skulker', 'bears')
      expect(declareBlocker(game2.seats, game2.state, 2, 'blocker', 'skulker').ok).toBe(true)

      // Disturb back face: Gutter Shortcut.
      const game3 = table()
      game3.put(1, 'Grizzly Bears', 'bears')
      game3.put(2, 'Hill Giant', 'blocker')
      const cast = game3.disturb('Gutter Skulker // Gutter Shortcut', 'shortcut', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game3.drain()
      const aura = game3.onBattlefield(1, 'shortcut')
      expect(aura).toMatchObject({ isTransformed: true, attachedToCardId: 'bears' })
      attack(game3, 'bears')
      expect(game3.view(game3.onBattlefield(1, 'bears')).keywords).toContain("Can't be blocked")
      expect(declareBlocker(game3.seats, game3.state, 2, 'blocker', 'bears').ok).toBe(false)

      // When enchanted creature dies, Gutter Shortcut is exiled instead of going to graveyard.
      game3.refill()
      expect(game3.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game3.drain()
      expect(game3.ids(game3.seats[0].graveyardCards)).not.toContain('shortcut')
      expect(game3.ids(game3.seats[0].exileCards)).toContain('shortcut')
    })

    it('Bereaved Survivor transforms when another creature you control dies; Dauntless Avenger reanimates MV<=2 creature tapped and attacking', () => {
      const game = table()
      const survivor = game.put(1, 'Bereaved Survivor // Dauntless Avenger', 'survivor')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Savannah Lions', 'opp-lions')
      // Opponent's creature dying does not transform Bereaved Survivor.
      expect(game.cast(1, 'Lightning Bolt', 'bolt-opp', { targetCardId: 'opp-lions' }).ok).toBe(true)
      game.drain()
      expect(survivor.isTransformed).not.toBe(true)

      // Another creature you control dies -> transforms into Dauntless Avenger.
      expect(game.cast(1, 'Lightning Bolt', 'bolt-mine', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(survivor.isTransformed).toBe(true)
      expect(game.view(survivor)).toMatchObject({ power: 3, toughness: 2 })

      // Put MV 4 creature and MV 2 creature in graveyard; only MV <= 2 is legal target.
      game.put(1, 'Hill Giant', 'giant-gy', 'graveyardCards')
      attack(game, 'survivor')
      const choice = game.state.pendingKeywordChoice
      const optionIds = (choice?.decision?.options ?? choice?.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
      expect(optionIds).toContain('bears')
      expect(optionIds).not.toContain('giant-gy')
      game.drain(['bears'])
      const returned = game.onBattlefield(1, 'bears')
      expect(returned).toBeTruthy()
      expect(returned.rotation).toBe(90)
      expect(game.state.attackers.some((a: any) => a.cardId === 'bears')).toBe(true)
    })

    it('Graveyard Trespasser / Graveyard Glutton wards by discard, exiles 1 or 2 cards on ETB/attack, and drains per creature exiled', () => {
      const game = table()
      const trespasser = game.put(1, 'Graveyard Trespasser // Graveyard Glutton', 'tresp')
      game.put(2, 'Grizzly Bears', 'gy-creature', 'graveyardCards')
      game.put(2, 'Island', 'gy-land', 'graveyardCards')
      // Front ETB: exile creature -> opponent loses 1, you gain 1.
      const startLife1 = game.seats[0].lifeTotal
      const startLife2 = game.seats[1].lifeTotal
      game.enters(trespasser)
      game.drain(['gy-creature'])
      expect(game.ids(game.seats[1].exileCards)).toContain('gy-creature')
      expect(game.seats[0].lifeTotal).toBe(startLife1 + 1)
      expect(game.seats[1].lifeTotal).toBe(startLife2 - 1)

      // Front attack: exile noncreature -> no life drain.
      game.state.turnNumber = 3
      attack(game, 'tresp')
      game.drain(['gy-land'])
      expect(game.ids(game.seats[1].exileCards)).toContain('gy-land')
      expect(game.seats[0].lifeTotal).toBe(startLife1 + 1)
      expect(game.seats[1].lifeTotal).toBe(startLife2 - 1)

      // Ward—Discard a card: opponent without cards gets spell countered.
      game.seats[1].handCards = []
      game.refill()
      expect(game.cast(2, 'Lightning Bolt', 'ward-bolt', { targetCardId: 'tresp' }).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'tresp')).toBeTruthy()

      // Back face (Nightbound): when it is night, Graveyard Glutton exiles up to 2 cards and drains 2 for 2 creatures.
      game.state.dayNight = 'night'
      trespasser.isTransformed = true
      expect(game.view(trespasser)).toMatchObject({ power: 4, toughness: 4 })
      game.put(2, 'Grizzly Bears', 'gy-c1', 'graveyardCards')
      game.put(2, 'Savannah Lions', 'gy-c2', 'graveyardCards')
      game.enters(trespasser)
      game.drain(['gy-c1,gy-c2'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(expect.arrayContaining(['gy-c1', 'gy-c2']))
      expect(game.seats[0].lifeTotal).toBe(startLife1 + 3)
      expect(game.seats[1].lifeTotal).toBe(startLife2 - 3)
    })

    it('Sygg grants combat-damage draw on front, pays {W} at first main to transform, and grants protection from each color until next turn on back', () => {
      const game = table()
      const sygg = game.put(1, 'Sygg, Wanderwine Wisdom // Sygg, Wanderbrine Shield', 'sygg')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'top-card', 'mainDeck')
      expect(game.view(sygg).keywords).toContain("Can't be blocked")

      // ETB grants combat damage draw trigger to Bears.
      game.enters(sygg)
      game.drain(['bears'])
      const handBefore = game.seats[0].handCards.length
      attack(game, 'bears')
      finishBlocks(game)
      settleToEndOfCombat(game)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)

      // First main phase: decline {W} -> stays front; pay {W} -> transforms to Wanderbrine Shield.
      game.refill()
      game.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
      game.drain(['decline'])
      expect(sygg.isTransformed).not.toBe(true)

      game.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
      game.drain(['pay', 'bears'])
      expect(sygg.isTransformed).toBe(true)
      expect(game.view(sygg).keywords).toContain("Can't be blocked")
      expect(game.view(bears).keywords).toEqual(expect.arrayContaining([
        'Protection from white', 'Protection from blue', 'Protection from black', 'Protection from red', 'Protection from green',
      ]))
      // Red spell cannot target protected Bears.
      expect(game.cast(2, 'Lightning Bolt', 'bolt-prot', { targetCardId: 'bears' }).ok).toBe(false)

      // First main phase on back: pay {U} -> transforms back to front and re-triggers grant (bears has protection from blue, target sygg).
      game.refill()
      game.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
      game.drain(['pay', 'sygg'])
      expect(sygg.isTransformed).toBe(false)
    })

    it('Sun-Blessed Guardian transforms with Phyrexian mana; Furnace-Blessed Conqueror makes a tapped attacking copy with matching +1/+1 counters and sacrifices it at end step', () => {
      const game = table()
      const guard = game.put(1, 'Sun-Blessed Guardian // Furnace-Blessed Conqueror', 'guard')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      const lifeBefore = game.seats[0].lifeTotal
      // Pay {5} + 2 life for {R/P} at sorcery speed.
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 1
      expect(game.act('guard', 0, { hybrid: ['life'] }).ok).toBe(true)
      game.drain()
      expect(guard.isTransformed).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 2)
      expect(game.view(guard)).toMatchObject({ power: 3, toughness: 3 })

      // Put two +1/+1 counters on Conqueror and attack.
      guard.plusOneCounters = 2
      attack(game, 'guard')
      game.drain()
      const copies = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.id !== 'guard')
      expect(copies).toHaveLength(1)
      expect(copies[0].isTransformed).toBe(true)
      expect(copies[0].rotation).toBe(90)
      expect(copies[0].plusOneCounters).toBe(2)
      expect(game.view(copies[0])).toMatchObject({ power: 5, toughness: 5 })
      expect(game.state.attackers.some((a: any) => a.cardId === copies[0].id)).toBe(true)

      // At next end step, the token copy is sacrificed.
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === copies[0].id)).toBe(false)
    })

    it('Conduit of Storms adds {R} at next main phase, transforms for {3}{R}{R}, and Conduit of Emrakul adds {C}{C} at next main phase', () => {
      const game = table()
      const conduit = game.put(1, 'Conduit of Storms // Conduit of Emrakul', 'conduit')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      attack(game, 'conduit')
      game.drain()
      expect(game.seats[0].manaCounters.red).toBe(0)
      game.trigger([{ type: 'second-main-phase-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[0].manaCounters.red).toBe(1)

      // Transform for {3}{R}{R}.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      expect(game.act('conduit', 0).ok).toBe(true)
      game.drain()
      expect(conduit.isTransformed).toBe(true)
      expect(game.view(conduit)).toMatchObject({ power: 5, toughness: 4 })

      // Back attacks -> adds {C}{C} at next main phase.
      conduit.rotation = 0
      game.state.attackersFinalized = false
      game.state.attackers = []
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      attack(game, 'conduit')
      game.drain()
      game.trigger([{ type: 'second-main-phase-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[0].manaCounters.colorless).toBe(2)
    })

    it('Soul Seizer may transform on combat damage to attach as Ghastly Haunting and take control of that player\'s creature', () => {
      const game = table()
      const seizer = game.put(1, 'Soul Seizer // Ghastly Haunting', 'seizer')
      const giant = game.put(2, 'Hill Giant', 'giant')
      expect(game.view(seizer).keywords).toContain('Flying')
      // Deal combat damage to seat 2, choose Transform -> attaches to giant, seat 1 controls giant.
      attack(game, 'seizer')
      finishBlocks(game)
      settleToEndOfCombat(game)
      game.drain(['giant', 'yes'])
      expect(seizer.isTransformed).toBe(true)
      expect(seizer.attachedToCardId).toBe('giant')
      expect(game.view(giant)).toBeTruthy()
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
    })

    it('Matzalantli loots, requires 4 permanent types in graveyard (ignoring instant/sorcery) to transform, and The Core adds X mana of one color', () => {
      const game = table()
      const matz = game.put(1, 'Matzalantli, the Great Door // The Core', 'matz')
      game.put(1, 'Island', 'top1', 'mainDeck')
      game.put(1, 'Plains', 'hand1', 'handCards')
      // Loot: draw 1, discard 1.
      expect(game.act('matz', 0).ok).toBe(true)
      game.drain(['hand1'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('hand1')

      // Put Creature + Artifact + Instant + Sorcery in graveyard (only 3 permanent types: Land, Creature, Artifact) -> cannot transform!
      matz.rotation = 0
      game.put(1, 'Grizzly Bears', 'gy-cre', 'graveyardCards')
      game.put(1, 'Sol Ring', 'gy-art', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'gy-ins', 'graveyardCards')
      game.put(1, 'Divination', 'gy-sor', 'graveyardCards')
      game.refill()
      expect(game.act('matz', 1).ok).toBe(false)

      // Add Enchantment (4th permanent type; 4 permanent cards total in graveyard) -> can transform!
      game.put(1, 'Pacifism', 'gy-enc', 'graveyardCards')
      expect(game.act('matz', 1).ok).toBe(true)
      game.drain()
      expect(matz.isTransformed).toBe(true)
      expect(game.view(matz).typeLine).toContain('Land')

      // Back face The Core: {T} adds 4 mana of chosen color (4 permanent cards in graveyard, ignoring Bolt & Divination).
      matz.rotation = 0
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('matz', { index: 0, color: 'blue' }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.blue).toBe(4)
    })
  })
})

describe("f1b-transform", () => {
  const activateLandAbility = __imp_1_activateLandAbility
  // F1B: transforming cards (9 names), including graveyard-to-battlefield transformed returns.
  const NAMES = [
    'Harvest Hand // Scrounged Scythe',
    'Loyal Cathar // Unhallowed Cathar',
    'Journey to Eternity // Atzal, Cave of Eternity',
    'Skin Invasion // Skin Shedder',
    'Radiant Grace // Radiant Restraints',
    'Eddie Brock // Venom, Lethal Protector',
    'Ojer Taq, Deepest Foundation // Temple of Civilization',
    'Garland, Knight of Cornelia // Chaos, the Endless',
    'Profane Procession // Tomb of the Dusk Rose',
    'Grizzly Bears',
    'Hill Giant',
    'Savannah Lions',
    'Benalish Hero',
    'Lightning Bolt',
    'Raise the Alarm',
    'Sol Ring',
    'Island',
    'Forest',
    'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 80; guard += 1) {
        const inspecting = game.seats.find((seat: any) => seat.pendingInspection)
        if (inspecting) {
          const count = inspecting.pendingInspectionCount ?? 1
          const next = queue.shift()
          const kept: any = resolveInspection(inspecting, Array(count).fill(next ?? 'graveyard'), [...Array(count).keys()])
          expect(kept.ok, kept.error).toBe(true)
          game.state.pendingInspectionSeatId = null
          continue
        }
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
          const next = queue.shift()
          const ans = choice.decision?.type === 'chooseObjects'
            ? game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
            : game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
          if (ans?.events?.length) game.trigger(ans.events)
          continue
        }
        if (!game.state.stack.length) break
        game.resolve()
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length || game.state.pendingKeywordChoice) drain(queue)
    }
    const act = (cardId: string, index: number, targets: { card?: string, seat?: number, second?: string } = {}, seatId = 1) => {
      game.state.prioritySeatId = seatId
      return activateLandAbility(game.seats, game.state, seatId, cardId, index, targets.card, undefined, targets.seat,
        undefined, undefined, undefined, undefined, undefined, undefined, targets.second) as any
    }
    const refill = () => {
      for (const seat of game.seats) seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    }
    const enters = (card: any, seatId = 1) => {
      game.trigger([{ type: 'permanent-entered', cardId: card.id, seatId, cardName: card.name, typeLine: card.type_line }])
    }
    return { ...game, drain, act, refill, enters }
  }

  describe('F1B: transforming cards & graveyard-to-battlefield transformed returns', () => {
    it('Harvest Hand returns transformed as Scrounged Scythe when it dies; equips for {2} and grants +1/+1 (plus menace to Humans)', () => {
      const game = table()
      game.put(1, 'Harvest Hand // Scrounged Scythe', 'hand')
      const hero = game.put(1, 'Benalish Hero', 'hero') // Human 1/1
      const bears = game.put(1, 'Grizzly Bears', 'bears') // Bear 2/2
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'hand' }).ok).toBe(true)
      game.drain()
      const scythe = game.onBattlefield(1, 'hand')
      expect(scythe).toBeTruthy()
      expect(scythe.isTransformed).toBe(true)
      expect(game.view(scythe).typeLine).toContain('Equipment')

      // Equip to non-Human Bear: +1/+1, no Menace.
      game.refill()
      expect((activateKeywordAbility as any)(game.seats, game.state, 1, 'hand', 'equip', 'bears').ok).toBe(true)
      game.drain()
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(bears).keywords).not.toContain('Menace')

      // Equip to Human: +1/+1 AND Menace.
      game.refill()
      expect((activateKeywordAbility as any)(game.seats, game.state, 1, 'hand', 'equip', 'hero').ok).toBe(true)
      game.drain()
      expect(game.view(hero)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(hero).keywords).toContain('Menace')
    })

    it('Loyal Cathar returns transformed as Unhallowed Cathar at next end step, and Unhallowed Cathar cannot block', () => {
      const game = table()
      const cathar = game.put(1, 'Loyal Cathar // Unhallowed Cathar', 'cathar')
      expect(game.view(cathar).keywords).toContain('Vigilance')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'cathar' }).ok).toBe(true)
      game.drain()
      // Still in graveyard before end step.
      expect(game.onBattlefield(1, 'cathar')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('cathar')

      // Next end step: returns transformed as 2/1 Unhallowed Cathar that can't block.
      advance(game, 'postcombatMain', 1)
      game.drain()
      const unhallowed = game.onBattlefield(1, 'cathar')
      expect(unhallowed).toBeTruthy()
      expect(unhallowed.isTransformed).toBe(true)
      expect(game.view(unhallowed)).toMatchObject({ power: 2, toughness: 1 })
      expect(game.view(unhallowed).keywords).toContain("Can't block")
    })

    it('Journey to Eternity returns dying enchanted creature and returns itself transformed as Atzal, which taps for any color and reanimates', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'opp-giant')
      // Cannot enchant opponent's creature ("Enchant creature you control").
      expect(game.cast(1, 'Journey to Eternity // Atzal, Cave of Eternity', 'j-bad', { targetCardId: 'opp-giant' }).ok).toBe(false)
      expect(game.cast(1, 'Journey to Eternity // Atzal, Cave of Eternity', 'journey', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'journey').attachedToCardId).toBe('bears')

      // Enchanted creature dies -> both Bears and transformed Atzal return to battlefield.
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      const atzal = game.onBattlefield(1, 'journey')
      expect(atzal).toBeTruthy()
      expect(atzal.isTransformed).toBe(true)
      expect(game.view(atzal).typeLine).toContain('Land')
      atzal.landRulesDefinitions = getCardLandRulesDefinitions(atzal)
      expect(getLandManaAbilityOptions(atzal, game.seats, game.state).length).toBeGreaterThan(0)

      // Back ability: {3}{B}{G}, {T} returns target creature card from graveyard to battlefield.
      game.put(1, 'Savannah Lions', 'gy-lions', 'graveyardCards')
      game.refill()
      expect(game.act('journey', 0, { card: 'gy-lions' }).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'gy-lions')).toBeTruthy()
    })

    it('Skin Invasion forces enchanted creature to attack and returns transformed as 3/4 Skin Shedder when it dies', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Skin Invasion // Skin Shedder', 'skin', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.view(bears).mustAttack).toBe(true)

      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      const shedder = game.onBattlefield(1, 'skin')
      expect(shedder).toBeTruthy()
      expect(shedder.isTransformed).toBe(true)
      expect(game.view(shedder)).toMatchObject({ power: 3, toughness: 4 })
    })

    it('Radiant Grace gives +1/+0 and vigilance; on enchanted creature dying returns transformed as Radiant Restraints attached to opponent so their creatures enter tapped', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Radiant Grace // Radiant Restraints', 'grace', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 2 })
      expect(game.view(bears).keywords).toContain('Vigilance')

      // Enchanted creature dies -> returns transformed attached to opponent (seat 2).
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain(['2'])
      const restraints = game.onBattlefield(1, 'grace')
      expect(restraints).toBeTruthy()
      expect(restraints.isTransformed).toBe(true)
      expect(restraints.attachedToSeatId).toBe(2)

      // Opponent casts a creature -> enters tapped!
      game.refill()
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Savannah Lions', 'opp-lions').ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(2, 'opp-lions').rotation).toBe(90)
    })

    it('Eddie Brock reanimates MV<=1 creature on ETB, transforms for {3}{B}{R}{G}, and Venom sacrifices another creature to draw X and drop permanent with MV<=X', () => {
      const game = table()
      game.put(1, 'Savannah Lions', 'gy-lions', 'graveyardCards') // MV 1
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards') // MV 2 (illegal)
      const eddie = game.put(1, 'Eddie Brock // Venom, Lethal Protector', 'eddie')
      game.enters(eddie)
      const choice = game.state.pendingKeywordChoice
      const optionIds = (choice?.decision?.options ?? choice?.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
      expect(optionIds).toContain('gy-lions')
      expect(optionIds).not.toContain('gy-bears')
      game.drain(['gy-lions'])
      expect(game.onBattlefield(1, 'gy-lions')).toBeTruthy()

      // Transform Eddie Brock into Venom.
      game.refill()
      expect(game.act('eddie', 0).ok).toBe(true)
      game.drain()
      expect(eddie.isTransformed).toBe(true)
      expect(game.view(eddie)).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(eddie).keywords).toEqual(expect.arrayContaining(['Menace', 'Trample', 'Haste']))

      // Venom attacks: sacrifice Hill Giant (MV 4) -> draw 4, put Sol Ring (MV 1) from hand onto battlefield.
      game.put(1, 'Hill Giant', 'sac-giant')
      game.put(1, 'Sol Ring', 'hand-ring', 'handCards')
      for (let i = 0; i < 5; i += 1) game.put(1, 'Island', `lib-${i}`, 'mainDeck')
      const handBefore = game.seats[0].handCards.length
      attack(game, 'eddie')
      game.drain(['sac-giant', 'hand-ring'])
      expect(game.onBattlefield(1, 'sac-giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'hand-ring')).toBeTruthy()
      // Drew 4, put 1 onto battlefield => +3 net cards in hand.
      expect(game.seats[0].handCards.length).toBe(handBefore + 3)
    })

    it('Ojer Taq triples creature tokens, returns tapped and transformed as Temple of Civilization on death, and transforms back only after attacking with 3+ creatures', () => {
      const game = table()
      const taq = game.put(1, 'Ojer Taq, Deepest Foundation // Temple of Civilization', 'taq')
      expect(game.view(taq).keywords).toContain('Vigilance')
      // Raise the Alarm makes 2 Soldier tokens -> tripled to 6!
      expect(game.cast(1, 'Raise the Alarm', 'alarm').ok).toBe(true)
      game.drain()
      const soldiers = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Soldier')
      expect(soldiers).toHaveLength(6)

      // Ojer Taq dies (two Lightning Bolts = 6 damage) -> returns tapped and transformed as Temple of Civilization.
      expect(game.cast(1, 'Lightning Bolt', 'b1', { targetCardId: 'taq' }).ok).toBe(true)
      game.drain()
      expect(game.cast(1, 'Lightning Bolt', 'b2', { targetCardId: 'taq' }).ok).toBe(true)
      game.drain()
      const temple = game.onBattlefield(1, 'taq')
      expect(temple).toBeTruthy()
      expect(temple.isTransformed).toBe(true)
      expect(temple.rotation).toBe(90)
      expect(game.view(temple).typeLine).toContain('Land')

      // Untap Temple: cannot transform with fewer than 3 attackers this turn.
      temple.rotation = 0
      game.refill()
      game.state.attackedCreatureEntriesThisTurn = [{ seatId: 1, cardId: 'a1' }, { seatId: 1, cardId: 'a2' }]
      expect(game.act('taq', 0).ok).toBe(false)

      // With 3 attackers this turn: transforms back to Ojer Taq!
      game.state.attackedCreatureEntriesThisTurn.push({ seatId: 1, cardId: 'a3' })
      expect(game.act('taq', 0).ok).toBe(true)
      game.drain()
      expect(temple.isTransformed).toBe(false)
      expect(game.view(temple)).toMatchObject({ power: 6, toughness: 6 })
    })

    it('Garland surveils on noncreature cast, returns from graveyard transformed as Chaos, and Chaos goes to library bottom when it dies', () => {
      const game = table()
      game.put(1, 'Garland, Knight of Cornelia // Chaos, the Endless', 'garland')
      game.put(1, 'Forest', 'top-forest', 'mainDeck')
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      game.drain(['graveyard'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('top-forest')

      // Garland dies -> activate graveyard ability {3}{B}{B}{R}{R} to return transformed as Chaos.
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'garland' }).ok).toBe(true)
      game.drain()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('garland')
      game.refill()
      expect(game.act('garland', 0).ok).toBe(true)
      game.drain()
      const chaos = game.onBattlefield(1, 'garland')
      expect(chaos).toBeTruthy()
      expect(chaos.isTransformed).toBe(true)
      expect(game.view(chaos)).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(chaos).keywords).toContain('Flying')

      // Chaos dies (5 damage) -> goes to bottom of owner's library.
      expect(game.cast(1, 'Lightning Bolt', 'b1', { targetCardId: 'garland' }).ok).toBe(true)
      game.drain()
      expect(game.cast(1, 'Lightning Bolt', 'b2', { targetCardId: 'garland' }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].mainDeck[0].id).toBe('garland')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('garland')
    })

    it('Profane Procession exiles 3 creatures to transform into Tomb of the Dusk Rose, which puts an exiled creature onto the battlefield under your control', () => {
      const game = table()
      const proc = game.put(1, 'Profane Procession // Tomb of the Dusk Rose', 'proc')
      game.put(2, 'Grizzly Bears', 'c1')
      game.put(2, 'Savannah Lions', 'c2')
      game.put(2, 'Hill Giant', 'c3')
      game.refill()
      expect(game.act('proc', 0, { card: 'c1' }).ok).toBe(true)
      game.drain()
      expect(proc.isTransformed).not.toBe(true)
      game.refill()
      expect(game.act('proc', 0, { card: 'c2' }).ok).toBe(true)
      game.drain()
      expect(proc.isTransformed).not.toBe(true)
      game.refill()
      expect(game.act('proc', 0, { card: 'c3' }).ok).toBe(true)
      game.drain()
      expect(proc.isTransformed).toBe(true)
      expect(game.view(proc).typeLine).toContain('Land')

      // Back ability: {2}{W}{B}, {T} puts an exiled creature onto the battlefield under your control.
      game.refill()
      expect(game.act('proc', 0).ok).toBe(true)
      game.drain(['c3'])
      expect(game.onBattlefield(1, 'c3')).toBeTruthy()
    })
  })
})

describe("f1c-transform", () => {
  const activateLandAbility = __imp_1_activateLandAbility
  // F1C: transforming and disturb cards (10 names).
  const NAMES = [
    'Ojer Kaslem, Deepest Growth // Temple of Cultivation',
    'Aclazotz, Deepest Betrayal // Temple of the Dead',
    'Heliod, the Radiant Dawn // Heliod, the Warped Eclipse',
    "Conqueror's Galleon // Conqueror's Foothold",
    'Dennick, Pious Apprentice // Dennick, Pious Apparition',
    'Golden Guardian // Gold-Forge Garrison',
    'Biolume Egg // Biolume Serpent',
    'Brine Comber // Brinebound Gift',
    'Ultimecia, Time Sorceress // Ultimecia, Omnipotent',
    'Sidequest: Card Collection // Magicked Card',
    'Grizzly Bears',
    'Hill Giant',
    'Craw Wurm',
    'Serra Angel',
    'Lightning Bolt',
    'Divination',
    'Pacifism',
    'Heliod, Sun-Crowned',
    'Unearth',
    "Ashnod's Altar",
    'Island',
    'Forest',
    'Swamp',
    'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 80; guard += 1) {
        const inspecting = game.seats.find((seat: any) => seat.pendingInspection)
        if (inspecting) {
          const count = inspecting.pendingInspectionCount ?? 1
          const next = queue.shift()
          const kept: any = resolveInspection(inspecting, Array(count).fill(next ?? 'graveyard'), [...Array(count).keys()])
          expect(kept.ok, kept.error).toBe(true)
          game.state.pendingInspectionSeatId = null
          continue
        }
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
          const next = queue.shift()
          const ans = choice.decision?.type === 'chooseObjects'
            ? game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
            : game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
          if (ans?.events?.length) game.trigger(ans.events)
          continue
        }
        if (!game.state.stack.length) break
        game.resolve()
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length || game.state.pendingKeywordChoice) drain(queue)
    }
    const act = (cardId: string, index: number, targets: { card?: string, seat?: number, hybrid?: string[], costPayments?: any[] } = {}, seatId = 1) => {
      game.state.prioritySeatId = seatId
      return activateLandAbility(game.seats, game.state, seatId, cardId, index, targets.card, undefined, targets.seat,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targets.hybrid,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targets.costPayments) as any
    }
    const disturb = (name: string, id: string, targets: any = {}, seatId = 1) => {
      const card = game.put(seatId, name, id, 'graveyardCards')
      game.state.prioritySeatId = seatId
      return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card)!, targets, getBattlefieldTriggeredAbilities,
        { sourceZone: 'disturb' }) as any
    }
    const refill = () => {
      for (const seat of game.seats) seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    }
    const enters = (card: any, seatId = 1) => {
      game.trigger([{ type: 'permanent-entered', cardId: card.id, seatId, cardName: card.name, typeLine: card.type_line }])
    }
    const setLibraryTop = (seatId: number, names: string[]) => {
      game.seats[seatId - 1].mainDeck = names.map((name, i) => ({
        ...structuredClone(cards.get(name)), id: `lib-${seatId}-${i}`, ownerSeatId: seatId,
      })).reverse()
    }
    return { ...game, drain, act, disturb, refill, enters, setLibraryTop }
  }

  describe('F1C: transforming and disturb cards', () => {
    it('Ojer Kaslem cheats a creature and land on combat damage, returns transformed as Temple of Cultivation on death, and transforms back at 10 permanents', () => {
      const game = table()
      const kaslem = game.put(1, 'Ojer Kaslem, Deepest Growth // Temple of Cultivation', 'kaslem')
      expect(game.view(kaslem).keywords).toContain('Trample')
      // Top 6 of library: Grizzly Bears, Forest, Island, Divination, Lightning Bolt, Plains.
      game.setLibraryTop(1, ['Grizzly Bears', 'Forest', 'Island', 'Divination', 'Lightning Bolt', 'Plains'])
      attack(game, 'kaslem')
      finishBlocks(game)
      settleToEndOfCombat(game)
      game.drain(['lib-1-0', 'lib-1-1'])
      expect(game.onBattlefield(1, 'lib-1-0')).toBeTruthy()
      expect(game.onBattlefield(1, 'lib-1-1')).toBeTruthy()

      // Kill Kaslem (5 toughness: 2 Bolts) -> returns tapped and transformed as Temple of Cultivation.
      game.refill()
      expect(game.cast(1, 'Lightning Bolt', 'b1', { targetCardId: 'kaslem' }).ok).toBe(true)
      game.drain()
      expect(game.cast(1, 'Lightning Bolt', 'b2', { targetCardId: 'kaslem' }).ok).toBe(true)
      game.drain()
      const temple = game.onBattlefield(1, 'kaslem')
      expect(temple).toBeTruthy()
      expect(temple.isTransformed).toBe(true)
      expect(temple.rotation).toBe(90)

      // Untap: fewer than 10 permanents -> cannot transform.
      temple.rotation = 0
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 1
      game.refill()
      expect(game.act('kaslem', 0).ok).toBe(false)

      // Reach 10 permanents -> transforms back to Ojer Kaslem.
      for (let i = 0; i < 7; i += 1) game.put(1, 'Forest', `f-${i}`)
      expect(game.act('kaslem', 0).ok).toBe(true)
      game.drain()
      expect(temple.isTransformed).toBe(false)
    })

    it('Aclazotz makes opponents discard (or draws if empty), makes Bat on land discard, returns as Temple of the Dead, and transforms back when a player has <=1 card', () => {
      const game = table()
      const acl = game.put(1, 'Aclazotz, Deepest Betrayal // Temple of the Dead', 'acl')
      expect(game.view(acl).keywords).toEqual(expect.arrayContaining(['Flying', 'Lifelink']))
      // Opponent has a Swamp in hand -> discards it -> creates 1/1 flying Bat!
      game.put(2, 'Swamp', 'opp-swamp', 'handCards')
      attack(game, 'acl')
      game.drain(['opp-swamp'])
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Bat')).toHaveLength(1)

      // Opponent now has 0 cards -> attacking draws you a card instead.
      const handBefore = game.seats[0].handCards.length
      acl.rotation = 0
      game.state.attackersFinalized = false
      game.state.attackers = []
      attack(game, 'acl')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)

      // Kill Aclazotz (4 toughness: 2 Bolts) -> returns tapped and transformed as Temple of the Dead.
      game.refill()
      expect(game.cast(1, 'Lightning Bolt', 'b1', { targetCardId: 'acl' }).ok).toBe(true)
      game.drain()
      expect(game.cast(1, 'Lightning Bolt', 'b2', { targetCardId: 'acl' }).ok).toBe(true)
      game.drain()
      const temple = game.onBattlefield(1, 'acl')
      expect(temple.isTransformed).toBe(true)
      expect(temple.rotation).toBe(90)

      // Give both players 2+ cards -> cannot transform.
      temple.rotation = 0
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 1
      game.put(1, 'Island', 'h1-a', 'handCards'); game.put(1, 'Island', 'h1-b', 'handCards')
      game.put(2, 'Island', 'h2-a', 'handCards'); game.put(2, 'Island', 'h2-b', 'handCards')
      game.refill()
      expect(game.act('acl', 0).ok).toBe(false)

      // Reduce seat 2 hand to 1 -> can transform!
      game.seats[1].handCards.pop()
      expect(game.act('acl', 0).ok).toBe(true)
      game.drain()
      expect(temple.isTransformed).toBe(false)
    })

    it('Heliod returns non-God enchantment on ETB, transforms with {3}{U/P}, and Warped Eclipse grants flash + reduces cost by cards opponents drew', () => {
      const game = table()
      game.put(1, 'Pacifism', 'gy-pac', 'graveyardCards')
      game.put(1, 'Heliod, Sun-Crowned', 'gy-god', 'graveyardCards')
      const heliod = game.put(1, 'Heliod, the Radiant Dawn // Heliod, the Warped Eclipse', 'heliod')
      game.enters(heliod)
      const choice = game.state.pendingKeywordChoice
      const optionIds = (choice?.decision?.options ?? choice?.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
      expect(optionIds).toContain('gy-pac')
      expect(optionIds).not.toContain('gy-god')
      game.drain(['gy-pac'])
      expect(game.ids(game.seats[0].handCards)).toContain('gy-pac')

      // Transform with {3} + 2 life.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const lifeBefore = game.seats[0].lifeTotal
      expect(game.act('heliod', 0, { hybrid: ['life'] }).ok).toBe(true)
      game.drain()
      expect(heliod.isTransformed).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 2)

      // Back face: opponents drew 2 cards this turn -> Hill Giant ({3}{R}) costs {1}{R} and can be cast on opponent's turn (flash)!
      game.refill()
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      expect(game.cast(2, 'Divination', 'opp-div').ok).toBe(true)
      game.drain()
      game.state.step = 'combatDamage'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      expect(game.cast(1, 'Hill Giant', 'flash-giant').ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'flash-giant')).toBeTruthy()
    })

    it("Conqueror's Galleon crews 4, flickers transformed into Conqueror's Foothold at end of combat, and Foothold loots, draws, and regrows", () => {
      const game = table()
      const galleon = game.put(1, "Conqueror's Galleon // Conqueror's Foothold", 'galleon')
      game.put(1, 'Serra Angel', 'angel') // power 4
      expect((activateKeywordAbility as any)(game.seats, game.state, 1, 'galleon', 'crew', undefined, [], ['angel']).ok).toBe(true)
      game.drain()
      expect(game.view(galleon).typeLine).toContain('Creature')

      attack(game, 'galleon')
      game.drain()
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      game.drain()
      const foothold = game.onBattlefield(1, 'galleon')
      expect(foothold.isTransformed).toBe(true)
      expect(game.view(foothold).typeLine).toContain('Land')

      // Foothold is a noncreature Land (CR 400.7: blinking cleared Crew), so all 3 tap abilities work immediately!
      foothold.rotation = 0
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.refill()
      const lootAct = game.act('galleon', 0)
      expect(lootAct.ok, lootAct.error).toBe(true) // {2},{T}: Draw, then discard.
      game.drain()
      foothold.rotation = 0
      game.refill()
      const handBefore = game.seats[0].handCards.length
      const drawAct = game.act('galleon', 1)
      expect(drawAct.ok, drawAct.error).toBe(true) // {4},{T}: Draw a card.
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)

      foothold.rotation = 0
      game.refill()
      expect(game.act('galleon', 2, { card: 'gy-bears' }).ok).toBe(true) // {6},{T}: Return card from GY.
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toContain('gy-bears')
    })

    it('Dennick stops graveyard targeting on front; Disturb brings back Pious Apparition which investigates once per turn when creatures hit graveyards and exiles instead of dying', () => {
      const game = table()
      game.put(1, 'Dennick, Pious Apprentice // Dennick, Pious Apparition', 'dennick')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      // Unearth targets a creature card in your graveyard -> blocked by Dennick!
      expect(game.cast(1, 'Unearth', 'unearth-blocked', { targetCardId: 'gy-bears' }).ok).toBe(false)

      // Disturb Dennick from graveyard -> Pious Apparition (3/2 Flying).
      const game2 = table()
      const cast = game2.disturb('Dennick, Pious Apprentice // Dennick, Pious Apparition', 'app')
      expect(cast.ok, cast.error).toBe(true)
      game2.drain()
      const app = game2.onBattlefield(1, 'app')
      expect(app.isTransformed).toBe(true)
      expect(game2.view(app)).toMatchObject({ power: 3, toughness: 2 })
      expect(game2.view(app).keywords).toContain('Flying')

      // Creature card put into a graveyard -> investigates once per turn.
      game2.put(2, 'Grizzly Bears', 'opp-b1')
      game2.put(2, 'Grizzly Bears', 'opp-b2')
      expect(game2.cast(1, 'Lightning Bolt', 'bolt1', { targetCardId: 'opp-b1' }).ok).toBe(true)
      game2.drain()
      expect(game2.seats[0].battlefieldCards.filter((c: any) => c.name === 'Clue')).toHaveLength(1)
      // Second creature dies same turn -> still only 1 Clue (once per turn).
      expect(game2.cast(1, 'Lightning Bolt', 'bolt2', { targetCardId: 'opp-b2' }).ok).toBe(true)
      game2.drain()
      expect(game2.seats[0].battlefieldCards.filter((c: any) => c.name === 'Clue')).toHaveLength(1)

      // Kill Apparition -> exiled instead of going to graveyard.
      expect(game2.cast(1, 'Lightning Bolt', 'bolt-app', { targetCardId: 'app' }).ok).toBe(true)
      game2.drain()
      expect(game2.ids(game2.seats[0].exileCards)).toContain('app')
      expect(game2.ids(game2.seats[0].graveyardCards)).not.toContain('app')
    })

    it('Golden Guardian fights another friendly creature and returns transformed as Gold-Forge Garrison on death, which adds 2 mana and creates 4/4 Golems', () => {
      const game = table()
      game.put(1, 'Golden Guardian // Gold-Forge Garrison', 'gg')
      game.put(1, 'Craw Wurm', 'wurm') // 6/4 -> kills 4/4 Golden Guardian in fight!
      game.refill()
      expect(game.act('gg', 0, { card: 'wurm' }).ok).toBe(true)
      game.drain()
      const garrison = game.onBattlefield(1, 'gg')
      expect(garrison).toBeTruthy()
      expect(garrison.isTransformed).toBe(true)
      expect(game.view(garrison).typeLine).toContain('Land')
      garrison.landRulesDefinitions = getCardLandRulesDefinitions(garrison)
      expect(getLandManaAbilityOptions(garrison, game.seats, game.state).length).toBeGreaterThan(0)

      // Back ability: {4},{T} creates a 4/4 Golem token.
      game.refill()
      expect(game.act('gg', 0).ok).toBe(true)
      game.drain()
      const golems = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Golem')
      expect(golems).toHaveLength(1)
      expect(game.view(golems[0])).toMatchObject({ power: 4, toughness: 4 })
    })

    it('Biolume Egg scries 2 on ETB, returns transformed at end step when sacrificed, and Biolume Serpent sacrifices 2 Islands to be unblockable', () => {
      const game = table()
      const egg = game.put(1, 'Biolume Egg // Biolume Serpent', 'egg')
      game.enters(egg)
      game.drain(['top'])
      // Sacrifice the egg via Ashnod's Altar -> returns transformed as 4/4 Biolume Serpent at next end step.
      game.put(1, "Ashnod's Altar", 'altar')
      expect(game.activate('altar', { index: 0, additional: ['egg'] }).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'egg')).toBeUndefined()
      advance(game, 'postcombatMain', 1)
      game.drain()
      const serpent = game.onBattlefield(1, 'egg')
      expect(serpent).toBeTruthy()
      expect(serpent.isTransformed).toBe(true)
      expect(game.view(serpent)).toMatchObject({ power: 4, toughness: 4 })

      // Sacrifice two Islands -> unblockable this turn.
      game.put(1, 'Island', 'isl1')
      game.put(1, 'Island', 'isl2')
      expect(game.act('egg', 0, { costPayments: [{ cardIds: ['isl1', 'isl2'] }] }).ok).toBe(true)
      game.drain()
      expect(game.view(serpent).keywords).toContain("Can't be blocked")
      expect(game.onBattlefield(1, 'isl1')).toBeUndefined()
      expect(game.onBattlefield(1, 'isl2')).toBeUndefined()
    })

    it('Brine Comber makes a Spirit on ETB and Aura target; Disturb Brinebound Gift makes a Spirit on ETB and when enchanted creature is targeted by an Aura', () => {
      const game = table()
      const comber = game.put(1, 'Brine Comber // Brinebound Gift', 'comber')
      const spirits = () => game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Spirit')
      game.enters(comber)
      game.drain()
      expect(spirits()).toHaveLength(1)
      expect(game.cast(1, 'Pacifism', 'pac1', { targetCardId: 'comber' }).ok).toBe(true)
      game.drain()
      expect(spirits()).toHaveLength(2)

      // Disturb Brinebound Gift onto Grizzly Bears.
      const game2 = table()
      game2.put(1, 'Grizzly Bears', 'bears')
      const spirits2 = () => game2.seats[0].battlefieldCards.filter((c: any) => c.name === 'Spirit')
      const cast = game2.disturb('Brine Comber // Brinebound Gift', 'gift', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game2.drain()
      expect(spirits2()).toHaveLength(1)
      expect(game2.cast(1, 'Pacifism', 'pac2', { targetCardId: 'bears' }).ok).toBe(true)
      game2.drain()
      expect(spirits2()).toHaveLength(2)
    })

    it('Ultimecia surveils 2 on ETB/attack, transforms at end step by paying {4}{U}{U}{B}{B} and exiling 8 graveyard cards, and Omnipotent grants an extra turn', () => {
      const game = table()
      const ult = game.put(1, 'Ultimecia, Time Sorceress // Ultimecia, Omnipotent', 'ult')
      game.enters(ult)
      game.drain(['graveyard'])
      expect(game.seats[0].graveyardCards.length).toBe(2)

      // Fewer than 8 cards in graveyard -> end step does not transform.
      game.refill()
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(ult.isTransformed).not.toBe(true)

      // Fill graveyard to 8 cards -> pay and exile 8 -> transforms and queues extra turn!
      const gyIds = game.ids(game.seats[0].graveyardCards)
      for (let i = 0; i < 6; i += 1) {
        game.put(1, 'Island', `gy-${i}`, 'graveyardCards')
        gyIds.push(`gy-${i}`)
      }
      advance(game, 'postcombatMain', 1)
      game.refill()
      game.drain(['pay', gyIds.join(',')])
      expect(ult.isTransformed).toBe(true)
      expect(game.seats[0].exileCards.length).toBe(8)
      expect(game.state.extraTurnSeatIds ?? []).toContain(1)
    })

    it('Sidequest: Card Collection draws 3 discards 2 on ETB, transforms at end step with 8+ GY cards into Magicked Card, which crews 1', () => {
      const game = table()
      const sq = game.put(1, 'Sidequest: Card Collection // Magicked Card', 'sq')
      game.setLibraryTop(1, ['Island', 'Forest', 'Plains', 'Swamp'])
      game.enters(sq)
      game.drain(['lib-1-0', 'lib-1-1'])
      expect(game.seats[0].graveyardCards.length).toBe(2)

      // Fewer than 8 in GY -> does not transform.
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(sq.isTransformed).not.toBe(true)

      // Reach 8 in GY -> transforms into 4/4 Flying Vehicle Magicked Card.
      for (let i = 0; i < 6; i += 1) game.put(1, 'Island', `gy-${i}`, 'graveyardCards')
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(sq.isTransformed).toBe(true)
      expect(game.view(sq).typeLine).toContain('Vehicle')
      expect(game.view(sq).keywords).toContain('Flying')

      // Crew 1 with a 2/2 Bear -> becomes 4/4 Artifact Creature!
      game.put(1, 'Grizzly Bears', 'bears')
      const crewed = (activateKeywordAbility as any)(game.seats, game.state, 1, 'sq', 'crew', undefined, [], ['bears'])
      expect(crewed.ok, crewed.error).toBe(true)
      game.drain()
      expect(game.view(sq)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(sq).typeLine).toContain('Creature')
    })
  })
})

describe("f1d-transform", () => {
  const activateLandAbility = __imp_1_activateLandAbility
  // F1D: transforming double-faced cards (10 names).
  const NAMES = [
    'Tony Stark // The Invincible Iron Man',
    'Serah Farron // Crystallized Serah',
    "Edgar, Charmed Groom // Edgar Markov's Coffin",
    'Voldaren Bloodcaster // Bloodbat Summoner',
    'Catapult Fodder // Catapult Captain',
    'Tovolar, Dire Overlord // Tovolar, the Midnight Scourge',
    'Ayara, Widow of the Realm // Ayara, Furnace Queen',
    'Bruce Banner // The Incredible Hulk',
    'Archangel Avacyn // Avacyn, the Purifier',
    'Baneblade Scoundrel // Baneclaw Marauder',
    'Grizzly Bears',
    'Hill Giant',
    'Savannah Lions',
    'Wall of Omens',
    'Wall of Roots',
    'Serra Angel',
    'Lightning Bolt',
    'Sol Ring',
    'Short Sword',
    'Isamaru, Hound of Konda',
    'Thalia, Guardian of Thraben',
    'Krenko, Mob Boss',
    'Timber Wolves',
    'Island',
    'Forest',
    'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 80; guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((o: any) => String(o.value ?? o.id ?? o.cardId))
          const next = queue.shift()
          const ans = choice.decision?.type === 'chooseObjects'
            ? game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
            : game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
          if (ans?.events?.length) game.trigger(ans.events)
          continue
        }
        if (!game.state.stack.length) break
        game.resolve()
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length || game.state.pendingKeywordChoice) drain(queue)
    }
    const act = (cardId: string, index: number, targets: { card?: string, seat?: number, x?: number, hybrid?: string[], costPayments?: any[] } = {}, seatId = 1) => {
      game.state.prioritySeatId = seatId
      return activateLandAbility(game.seats, game.state, seatId, cardId, index, targets.card, targets.x, targets.seat,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targets.hybrid,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targets.costPayments) as any
    }
    const refill = () => {
      for (const seat of game.seats) seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    }
    const enters = (card: any, seatId = 1) => {
      game.trigger([{ type: 'permanent-entered', cardId: card.id, seatId, cardName: card.name, typeLine: card.type_line }])
    }
    const setLibraryTop = (seatId: number, names: string[]) => {
      game.seats[seatId - 1].mainDeck = names.map((name, i) => ({
        ...structuredClone(cards.get(name)), id: `lib-${seatId}-${i}`, ownerSeatId: seatId,
      })).reverse()
    }
    return { ...game, drain, act, refill, enters, setLibraryTop }
  }

  describe('F1D: transforming double-faced cards', () => {
    it('Tony Stark digs top 4 for an artifact, transforms into Iron Man, and puts an Equipment from hand onto the battlefield attached to Iron Man', () => {
      const game = table()
      const tony = game.put(1, 'Tony Stark // The Invincible Iron Man', 'tony')
      game.setLibraryTop(1, ['Island', 'Sol Ring', 'Grizzly Bears', 'Forest'])
      game.refill()
      expect(game.act('tony', 0).ok).toBe(true)
      game.drain(['lib-1-1'])
      expect(game.ids(game.seats[0].handCards)).toContain('lib-1-1')

      // Transform into The Invincible Iron Man.
      tony.rotation = 0
      game.refill()
      expect(game.act('tony', 1).ok).toBe(true)
      game.drain()
      expect(tony.isTransformed).toBe(true)
      expect(game.view(tony)).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(tony).keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))

      // Beginning of combat: put Short Sword from hand onto battlefield -> attaches to Iron Man (+1/+1)!
      game.put(1, 'Short Sword', 'sword', 'handCards')
      advance(game, 'precombatMain', 1)
      game.drain(['sword'])
      const sword = game.onBattlefield(1, 'sword')
      expect(sword).toBeTruthy()
      expect(sword.attachedToCardId).toBe('tony')
      expect(game.view(tony)).toMatchObject({ power: 6, toughness: 6 })
    })

    it('Serah Farron reduces first legendary creature by {2}, transforms with 2+ other legendary creatures, and Crystallized Serah buffs legendary creatures +2/+2', () => {
      const game = table()
      const serah = game.put(1, 'Serah Farron // Crystallized Serah', 'serah')
      // Cast Krenko, Mob Boss ({2}{R}{R}) for just {R}{R} (first legendary creature this turn)!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      expect(game.cast(1, 'Krenko, Mob Boss', 'krenko').ok).toBe(true)
      game.drain()
      // Second legendary creature (Thalia, {1}{W}) is NOT reduced -> {W} alone fails!
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.cast(1, 'Thalia, Guardian of Thraben', 'thalia-fail').ok).toBe(false)
      // Only 1 other legendary creature -> beginning of combat does not transform.
      advance(game, 'precombatMain', 1)
      game.drain()
      expect(serah.isTransformed).not.toBe(true)

      // Add 2nd other legendary creature -> transforms into Crystallized Serah -> Krenko gets +2/+2 (5/5)!
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      advance(game, 'precombatMain', 1)
      game.drain(['yes'])
      expect(serah.isTransformed).toBe(true)
      expect(game.view(game.onBattlefield(1, 'krenko'))).toMatchObject({ power: 5, toughness: 5 })
    })

    it("Edgar buffs other Vampires, returns transformed as Edgar Markov's Coffin on death, makes 3 Vampires over 3 upkeeps, and transforms back", () => {
      const game = table()
      const edgar = game.put(1, "Edgar, Charmed Groom // Edgar Markov's Coffin", 'edgar')
      const caster = game.put(1, 'Voldaren Bloodcaster // Bloodbat Summoner', 'vamp') // 2/1 Vampire
      expect(game.view(caster)).toMatchObject({ power: 3, toughness: 2 })
      expect(game.view(edgar)).toMatchObject({ power: 4, toughness: 4 })

      // Kill Edgar (2 Bolts) -> returns transformed as Edgar Markov's Coffin.
      expect(game.cast(1, 'Lightning Bolt', 'b1', { targetCardId: 'edgar' }).ok).toBe(true)
      game.drain()
      expect(game.cast(1, 'Lightning Bolt', 'b2', { targetCardId: 'edgar' }).ok).toBe(true)
      game.drain()
      const coffin = game.onBattlefield(1, 'edgar')
      expect(coffin.isTransformed).toBe(true)
      expect(game.view(coffin).typeLine).toContain('Artifact')

      // 3 upkeeps -> 3 Vampire tokens and transforms back to Edgar with 0 bloodline counters!
      for (let u = 0; u < 3; u += 1) {
        advance(game, 'untap', 1)
        game.drain()
      }
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Vampire')).toHaveLength(3)
      expect(coffin.isTransformed).toBe(false)
      expect(coffin.bloodlineCounters ?? 0).toBe(0)
    })

    it('Voldaren Bloodcaster creates Blood on nontoken creature deaths, transforms at 5 Blood tokens, and Bloodbat Summoner animates a Blood token into a 2/2 black Bat', () => {
      const game = table()
      const vc = game.put(1, 'Voldaren Bloodcaster // Bloodbat Summoner', 'vc')
      // Kill 5 nontoken creatures you control -> creates 5 Blood tokens and transforms on the 5th!
      for (let i = 0; i < 5; i += 1) {
        game.put(1, 'Grizzly Bears', `b-${i}`)
        game.refill()
        expect(game.cast(1, 'Lightning Bolt', `bolt-${i}`, { targetCardId: `b-${i}` }).ok).toBe(true)
        game.drain()
      }
      const bloods = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Blood')
      expect(bloods).toHaveLength(5)
      expect(vc.isTransformed).toBe(true)

      // Beginning of combat: animate one Blood token into a 2/2 black Bat creature with flying and haste.
      advance(game, 'precombatMain', 1)
      game.drain([bloods[0].id])
      const bat = game.view(bloods[0])
      expect(bat).toMatchObject({ power: 2, toughness: 2 })
      expect(bat.typeLine).toContain('Creature')
      expect(bat.typeLine).toContain('Bat')
      expect(bat.colors).toEqual(['B'])
      expect(bat.keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
    })

    it('Catapult Fodder transforms with 3 creatures with toughness > power, and Catapult Captain sacrifices a creature to drain target opponent for its toughness', () => {
      const game = table()
      const fodder = game.put(1, 'Catapult Fodder // Catapult Captain', 'fodder') // 1/5
      game.put(1, 'Wall of Omens', 'w1') // 0/4
      game.put(1, 'Grizzly Bears', 'bears') // 2/2 (does NOT count)
      advance(game, 'precombatMain', 1)
      game.drain()
      expect(fodder.isTransformed).not.toBe(true)

      // Add 3rd creature with toughness > power -> transforms into Catapult Captain!
      game.put(1, 'Wall of Roots', 'w2') // 0/5
      advance(game, 'precombatMain', 1)
      game.drain()
      expect(fodder.isTransformed).toBe(true)

      // Activate Captain sacrificing Wall of Omens (toughness 4) -> opponent loses 4 life!
      const lifeBefore = game.seats[1].lifeTotal
      game.refill()
      expect(game.act('fodder', 0, { seat: 2, costPayments: [{ cardIds: ['w1'] }] }).ok).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 4)
    })

    it('Tovolar draws on Wolf/Werewolf combat damage, turns it to night at upkeep with 3 Wolves/Werewolves, and pumps +X/+0 trample on back', () => {
      const game = table()
      const tov = game.put(1, 'Tovolar, Dire Overlord // Tovolar, the Midnight Scourge', 'tov')
      game.put(1, 'Timber Wolves', 'w1')
      game.put(1, 'Timber Wolves', 'w2')
      // Upkeep with 3 Wolves/Werewolves -> becomes night -> Tovolar transforms into Midnight Scourge!
      advance(game, 'untap', 1)
      game.drain([''])
      expect(game.state.dayNight).toBe('night')
      expect(tov.isTransformed).toBe(true)

      // Back activated ability: {X}{R}{G} with X=3 pumps w1 by +3/+0 and trample!
      game.refill()
      expect(game.act('tov', 0, { card: 'w1', x: 3 }).ok).toBe(true)
      game.drain()
      expect(game.view(game.onBattlefield(1, 'w1'))).toMatchObject({ power: 4, toughness: 1 })
      expect(game.view(game.onBattlefield(1, 'w1')).keywords).toContain('Trample')

      // Wolf deals combat damage to player -> draw a card!
      game.state.turnNumber = 3
      const handBefore = game.seats[0].handCards.length
      attack(game, 'w1')
      finishBlocks(game)
      settleToEndOfCombat(game)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Ayara sacrifices another creature/artifact to drain for its MV, transforms with {5}{R/P}, and Furnace Queen reanimates with haste and exiles at end step', () => {
      const game = table()
      const ayara = game.put(1, 'Ayara, Widow of the Realm // Ayara, Furnace Queen', 'ayara')
      game.put(1, 'Hill Giant', 'giant') // MV 4
      const life1 = game.seats[0].lifeTotal
      const life2 = game.seats[1].lifeTotal
      expect(game.act('ayara', 0, { seat: 2, costPayments: [{ cardIds: ['giant'] }] }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life1 + 4)
      expect(game.seats[1].lifeTotal).toBe(life2 - 4)

      // Transform with {5} + 2 life.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      expect(game.act('ayara', 1, { hybrid: ['life'] }).ok).toBe(true)
      game.drain()
      expect(ayara.isTransformed).toBe(true)

      // Beginning of combat: return Hill Giant from graveyard with haste; exiled at next end step!
      advance(game, 'precombatMain', 1)
      game.drain(['giant'])
      const returned = game.onBattlefield(1, 'giant')
      expect(returned).toBeTruthy()
      expect(game.view(returned).keywords).toContain('Haste')
      advance(game, 'postcombatMain', 1)
      game.drain()
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toContain('giant')
    })

    it('Bruce Banner draws X for {X}{X},{T}, transforms into Hulk, and Enrage adds +1/+1 counter plus untap and extra combat when attacking', () => {
      const game = table()
      const bruce = game.put(1, 'Bruce Banner // The Incredible Hulk', 'bruce')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      const handBefore = game.seats[0].handCards.length
      expect(game.act('bruce', 0, { x: 2 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)

      // Transform into The Incredible Hulk (8/8 Reach, Trample).
      bruce.rotation = 0
      game.refill()
      expect(game.act('bruce', 1).ok).toBe(true)
      game.drain()
      expect(bruce.isTransformed).toBe(true)
      expect(game.view(bruce)).toMatchObject({ power: 8, toughness: 8 })

      // Attack with Hulk and Bolt it -> +1/+1 counter, untapped, and 1 additional combat phase (no extra main)!
      attack(game, 'bruce')
      expect(bruce.rotation).toBe(90)
      game.refill()
      expect(game.cast(1, 'Lightning Bolt', 'bolt-hulk', { targetCardId: 'bruce' }).ok).toBe(true)
      game.drain()
      expect(bruce.plusOneCounters).toBe(1)
      expect(bruce.rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      expect(game.state.additionalMainPhasesPending ?? 0).toBe(0)
    })

    it('Archangel Avacyn grants indestructible on ETB, transforms at next upkeep after non-Angel dies, and Purifier deals 3 to each other creature and opponent', () => {
      const game = table()
      const avacyn = game.put(1, 'Archangel Avacyn // Avacyn, the Purifier', 'avacyn')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.enters(avacyn)
      game.drain()
      expect(game.view(bears).keywords).toContain('Indestructible')

      // Next turn (indestructible wore off): non-Angel dies -> delayed transform at next upkeep!
      game.state.turnNumber += 1
      game.state.continuousEffects = []
      game.put(2, 'Hill Giant', 'opp-giant')
      const oppLife = game.seats[1].lifeTotal
      expect(game.cast(1, 'Lightning Bolt', 'bolt-bears', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(avacyn.isTransformed).not.toBe(true)

      // Next upkeep -> transforms into Avacyn, the Purifier -> deals 3 to opp-giant (dies) and opponent!
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      game.drain()
      expect(avacyn.isTransformed).toBe(true)
      expect(game.onBattlefield(2, 'opp-giant')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(oppLife - 3)
    })

    it('Baneblade Scoundrel shrinks blockers -1/-1; Nightbound Baneclaw Marauder also makes opponent lose 1 life when a blocking creature dies', () => {
      const game = table()
      const scoundrel = game.put(1, 'Baneblade Scoundrel // Baneclaw Marauder', 'scoundrel')
      const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
      attack(game, 'scoundrel')
      expect(declareBlocker(game.seats, game.state, 2, 'opp-bears', 'scoundrel').ok).toBe(true)
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'scoundrel', seatId: 1 }])
      game.drain()
      expect(game.view(oppBears)).toMatchObject({ power: 1, toughness: 1 })

      // Back face Baneclaw Marauder: blocking creature (Savannah Lions, 2/1 -> becomes 1/0 and dies!) causes opponent to lose 1 life!
      const game2 = table()
      game2.state.dayNight = 'night'
      const marauder = game2.put(1, 'Baneblade Scoundrel // Baneclaw Marauder', 'marauder')
      marauder.isTransformed = true
      game2.put(2, 'Savannah Lions', 'opp-lions') // 2/1
      const lifeBefore = game2.seats[1].lifeTotal
      attack(game2, 'marauder')
      expect(declareBlocker(game2.seats, game2.state, 2, 'opp-lions', 'marauder').ok).toBe(true)
      game2.trigger([{ type: 'creature-becomes-blocked', cardId: 'marauder', seatId: 1 }])
      game2.drain()
      expect(game2.onBattlefield(2, 'opp-lions')).toBeUndefined()
      expect(game2.seats[1].lifeTotal).toBe(lifeBefore - 1)
    })
  })
})
