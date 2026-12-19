// Consolidated test suite (8 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinitions, grantedAbilitiesOf } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { flipPermanent } from '../server/faces/face-transitions.mjs'
import { transformPermanent } from '../server/faces/transform.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { activateLandAbility as __imp_1_activateLandAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility as __imp_0_activateLandAbility } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { drainWithInspection as drainInspecting } from './support/table-helpers'
import { advance, attack, block, drain, finishBlocks, settleToEndOfCombat, toBlockers } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { roomTable, siegeTable } from './support/tf3-table'

describe("tf2c-flip-cards", () => {
  const activateLandAbility = __imp_0_activateLandAbility
  // TF2C: flip cards (710): the `flip` op shows the lower half, with its abilities, until the permanent leaves.
  const KI = ['Budoka Pupil // Ichiga, Who Topples Oaks', 'Callow Jushi // Jaraku the Interloper', 'Cunning Bandit // Azamuki, Treachery Incarnate',
    'Faithful Squire // Kaiso, Memory of Loyalty', 'Hired Muscle // Scarmaker']
  const NAMES = [...KI, 'Akki Lavarunner // Tok-Tok, Volcano Born', 'Budoka Gardener // Dokai, Weaver of Life', 'Bushi Tenderfoot // Kenzo the Hardhearted',
    'Initiate of Blood // Goka the Unjust', 'Jushi Apprentice // Tomoya the Revealer', 'Nezumi Shortfang // Stabwhisker the Odious',
    'Orochi Eggwatcher // Shidako, Broodmistress', 'Student of Elements // Tobita, Master of Winds', 'Kami of Ancient Law', 'Grizzly Bears', 'Hill Giant',
    'Serra Angel', 'Birds of Paradise', 'Lightning Bolt', 'Unsummon', 'Arcane Flight', 'Divination', 'Island', 'Forest', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    const settle = () => { const result: any = performStateBasedActions(game.seats, game.state); game.trigger(result?.events ?? []) }
    const endStep = (answers: string[] = []) => { advance(game, 'postcombatMain', 1); expect(game.state.step).toBe('endStep'); drain(game, answers) }
    const withKi = (name: string, id: string, ki: number) => { const card = game.put(1, name, id); card.kiCounters = ki; return card }
    // An activation with a player or a stack object as its target.
    const activateAt = (cardId: string, target: { targetSeatId?: number, targetStackObjectId?: string }) => activateLandAbility(game.seats, game.state, 1,
      cardId, 0, undefined, undefined, target.targetSeatId, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      target.targetStackObjectId) as any
    // Mana empties between steps: fill the pools again.
    const refill = () => { for (const seat of game.seats) seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }
    return { ...game, settle, endStep, withKi, activateAt, refill }
  }

  describe('ki flip cards (TF2C)', () => {
    it('Budoka Pupil gets a ki counter from a Spirit spell if you choose, flips at an end step with two, and Ichiga spends them', () => {
      const game = table()
      const pupil = game.put(1, 'Budoka Pupil // Ichiga, Who Topples Oaks', 'pupil')
      expect(game.cast(1, 'Kami of Ancient Law', 'kami').ok).toBe(true)
      drain(game, ['yes'])
      expect(pupil.kiCounters).toBe(1)
      expect(game.cast(1, 'Kami of Ancient Law', 'kami-2').ok).toBe(true)
      drain(game, ['no'])
      expect(pupil.kiCounters).toBe(1)
      // One counter: the end step trigger doesn't go on the stack.
      game.endStep()
      expect(game.view(pupil)).toMatchObject({ power: 2, toughness: 2, typeLine: 'Creature — Human Monk', colors: ['G'] })
      pupil.kiCounters = 2
      game.endStep(['yes'])
      const ichiga = game.view(pupil)
      expect(ichiga).toMatchObject({ power: 4, toughness: 3, typeLine: 'Legendary Creature — Spirit' })
      expect(ichiga.keywords).toContain('Trample')
      // Both halves have the card's color (710.2a; the catalog gives the halves none).
      expect(ichiga.colors).toEqual(['G'])
      // Flipping isn't transforming: it can't be transformed, and it doesn't flip again.
      expect(transformPermanent(pupil)).toBe(false)
      expect(flipPermanent(pupil)).toBe(false)
      game.put(1, 'Grizzly Bears', 'bears')
      const pumped = game.activate('pupil', { targetCardId: 'bears' })
      expect(pumped.ok, pumped.error).toBe(true)
      drain(game)
      expect(pupil.kiCounters).toBe(1)
      expect(game.view(game.onBattlefield(1, 'bears'))).toMatchObject({ power: 4, toughness: 4 })
      // It leaves the battlefield: face up as Budoka Pupil again.
      game.refill()
      expect(game.cast(1, 'Unsummon', 'unsummon', { targetCardId: 'pupil' }).ok).toBe(true)
      drain(game); game.settle()
      const inHand = game.seats[0].handCards.find((card: any) => card.id === 'pupil')
      expect(inHand.isTransformed).not.toBe(true)
      expect(inHand.type_line).not.toBe('Legendary Creature — Spirit')
    })

    it('declining the flip keeps the upper half', () => {
      const game = table()
      const squire = game.withKi('Faithful Squire // Kaiso, Memory of Loyalty', 'squire', 2)
      game.endStep(['no'])
      expect(game.view(squire)).toMatchObject({ power: 2, toughness: 2 })
    })

    it('the lower halves\' ki abilities: Jaraku, Azamuki, Kaiso, Scarmaker', () => {
      // Jaraku counters a spell unless its controller pays {2}.
      const jaraku = table()
      jaraku.withKi('Callow Jushi // Jaraku the Interloper', 'jushi', 2)
      jaraku.endStep(['yes'])
      expect(jaraku.view(jaraku.onBattlefield(1, 'jushi'))).toMatchObject({ power: 3, toughness: 4 })
      jaraku.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      expect(jaraku.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      const bolt = jaraku.state.stack.at(-1).id
      jaraku.state.prioritySeatId = 1
      const countered = jaraku.activateAt('jushi', { targetStackObjectId: bolt })
      if (!countered.ok) throw new Error(countered.error)
      drain(jaraku, ['decline'])
      expect(jaraku.seats[0].lifeTotal).toBe(20)
      expect(jaraku.ids(jaraku.seats[1].graveyardCards)).toContain('bolt')

      // Azamuki gains control of a creature until end of turn.
      const azamuki = table()
      azamuki.withKi('Cunning Bandit // Azamuki, Treachery Incarnate', 'bandit', 2)
      azamuki.endStep(['yes'])
      expect(azamuki.view(azamuki.onBattlefield(1, 'bandit'))).toMatchObject({ power: 5, toughness: 2 })
      azamuki.put(2, 'Hill Giant', 'giant')
      expect(azamuki.activate('bandit', { targetCardId: 'giant' }).ok).toBe(true)
      drain(azamuki)
      expect(azamuki.onBattlefield(1, 'giant')).toBeTruthy()

      // Kaiso has flying and prevents the damage to a creature this turn.
      const kaiso = table()
      kaiso.withKi('Faithful Squire // Kaiso, Memory of Loyalty', 'squire', 2)
      kaiso.endStep(['yes'])
      expect(kaiso.view(kaiso.onBattlefield(1, 'squire')).keywords).toContain('Flying')
      kaiso.put(1, 'Grizzly Bears', 'bears')
      expect(kaiso.activate('squire', { targetCardId: 'bears' }).ok).toBe(true)
      drain(kaiso)
      kaiso.refill()
      expect(kaiso.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      drain(kaiso); kaiso.settle()
      expect(kaiso.onBattlefield(1, 'bears')?.damageMarked ?? 0).toBe(0)

      // Scarmaker gives a creature fear; with no ki counter left it can't.
      const scar = table()
      scar.withKi('Hired Muscle // Scarmaker', 'muscle', 2)
      scar.endStep(['yes'])
      scar.onBattlefield(1, 'muscle').kiCounters = 1
      scar.put(1, 'Grizzly Bears', 'bears')
      expect(scar.activate('muscle', { targetCardId: 'bears' }).ok).toBe(true)
      drain(scar)
      expect(scar.view(scar.onBattlefield(1, 'bears')).keywords).toContain('Fear')
      expect(scar.activate('muscle', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('other flip cards (TF2C)', () => {
    it('Akki Lavarunner flips when it deals damage to an opponent; Tok-Tok adds 1 to red damage to players', () => {
      const game = table()
      const akki = game.put(1, 'Akki Lavarunner // Tok-Tok, Volcano Born', 'akki')
      attack(game, 'akki')
      finishBlocks(game)
      settleToEndOfCombat(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      const tok = game.view(akki)
      expect(tok).toMatchObject({ power: 2, toughness: 2, typeLine: 'Legendary Creature — Goblin Shaman' })
      expect(tok.keywords).toContain('Protection from red')
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      const bolt = game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(15)
      // Not to a creature.
      game.put(2, 'Serra Angel', 'angel')
      expect(game.cast(1, 'Lightning Bolt', 'bolt-2', { targetCardId: 'angel' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'angel').damageMarked).toBe(3)
    })

    it('Budoka Gardener puts a land and flips with ten lands; Dokai makes an X/X Elemental', () => {
      const game = table()
      game.put(1, 'Budoka Gardener // Dokai, Weaver of Life', 'gardener')
      for (let index = 0; index < 8; index += 1) game.put(1, 'Forest', `forest-${index}`)
      game.put(1, 'Forest', 'in-hand', 'handCards')
      expect(game.activate('gardener').ok).toBe(true)
      drain(game, ['in-hand'])
      expect(game.onBattlefield(1, 'in-hand')).toBeTruthy()
      // Nine lands: not flipped.
      expect(game.view(game.onBattlefield(1, 'gardener'))).toMatchObject({ power: 2, toughness: 1 })
      const ten = table()
      ten.put(1, 'Budoka Gardener // Dokai, Weaver of Life', 'gardener')
      for (let index = 0; index < 9; index += 1) ten.put(1, 'Forest', `forest-${index}`)
      ten.put(1, 'Forest', 'in-hand', 'handCards')
      expect(ten.activate('gardener').ok).toBe(true)
      drain(ten, ['in-hand'])
      expect(ten.view(ten.onBattlefield(1, 'gardener'))).toMatchObject({ power: 3, toughness: 3 })
      ten.onBattlefield(1, 'gardener').rotation = 0
      expect(ten.activate('gardener').ok).toBe(true)
      drain(ten)
      const elemental = ten.seats[0].battlefieldCards.find((card: any) => card.name === 'Elemental')
      expect(ten.view(elemental)).toMatchObject({ power: 10, toughness: 10 })
    })

    it('Bushi Tenderfoot flips when a creature it damaged dies; Kenzo has double strike and bushido 2', () => {
      const game = table()
      const bushi = game.put(1, 'Bushi Tenderfoot // Kenzo the Hardhearted', 'bushi')
      game.put(2, 'Birds of Paradise', 'birds')
      attack(game, 'bushi')
      toBlockers(game)
      block(game, 'birds', 'bushi')
      finishBlocks(game)
      settleToEndOfCombat(game)
      game.settle(); drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('birds')
      const kenzo = game.view(bushi)
      expect(kenzo).toMatchObject({ power: 3, toughness: 4, typeLine: 'Legendary Creature — Human Samurai' })
      expect(kenzo.keywords.map((keyword: string) => keyword.toLowerCase())).toEqual(expect.arrayContaining(['double strike', 'bushido']))
    })

    it('Initiate of Blood flips when the damaged creature it pinged dies this turn; Goka deals 4', () => {
      const game = table()
      const initiate = game.put(1, 'Initiate of Blood // Goka the Unjust', 'initiate')
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      // Not a creature that wasn't dealt damage this turn.
      expect(game.activate('initiate', { targetCardId: 'angel' }).ok).toBe(false)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'angel' }).ok).toBe(true)
      drain(game)
      expect(game.activate('initiate', { targetCardId: 'angel' }).ok).toBe(true)
      drain(game); game.settle(); drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('angel')
      expect(game.view(initiate)).toMatchObject({ power: 4, toughness: 4, typeLine: 'Legendary Creature — Ogre Shaman' })
      initiate.rotation = 0
      // Goka: not a creature that wasn't dealt damage this turn; 4 damage to one that was.
      game.put(2, 'Serra Angel', 'angel-2')
      expect(game.activate('initiate', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.cast(1, 'Lightning Bolt', 'bolt-2', { targetCardId: 'angel-2' }).ok).toBe(true)
      drain(game)
      expect(game.activate('initiate', { targetCardId: 'angel-2' }).ok).toBe(true)
      drain(game); game.settle()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('angel-2')
    })

    it('Jushi Apprentice flips with nine or more cards in hand; Tomoya makes a player draw X', () => {
      const game = table()
      const jushi = game.put(1, 'Jushi Apprentice // Tomoya the Revealer', 'jushi')
      for (let index = 0; index < 7; index += 1) game.put(1, 'Island', `hand-${index}`, 'handCards')
      expect(game.activate('jushi').ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(8)
      expect(game.view(jushi)).toMatchObject({ power: 1, toughness: 2 })
      jushi.rotation = 0
      expect(game.activate('jushi').ok).toBe(true)
      drain(game)
      expect(game.view(jushi)).toMatchObject({ power: 2, toughness: 3, typeLine: 'Legendary Creature — Human Wizard' })
      jushi.rotation = 0
      game.seats[1].mainDeck = Array.from({ length: 12 }, (_, index) => game.put(2, 'Island', `opp-deck-${index}`, 'exileCards'))
      game.seats[1].exileCards = []
      expect(game.activateAt('jushi', { targetSeatId: 2 }).ok).toBe(true)
      drain(game, ['2'])
      expect(game.seats[1].handCards).toHaveLength(9)
    })

    it('Nezumi Shortfang flips when the opponent has no cards left; Stabwhisker drains at their upkeep', () => {
      const game = table()
      const rat = game.put(1, 'Nezumi Shortfang // Stabwhisker the Odious', 'rat')
      game.put(2, 'Island', 'a', 'handCards'); game.put(2, 'Island', 'b', 'handCards')
      expect(game.activateAt('rat', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.view(rat)).toMatchObject({ power: 1, toughness: 1 })
      rat.rotation = 0
      expect(game.activateAt('rat', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.view(rat)).toMatchObject({ power: 3, toughness: 3, typeLine: 'Legendary Creature — Rat Shaman' })
      advance(game, 'untap', 2)
      drain(game)
      // The opponent drew in neither step: no cards in hand, three fewer than three.
      expect(game.seats[1].lifeTotal).toBe(20 - (3 - game.seats[1].handCards.length))
      expect(game.seats[1].lifeTotal).toBeLessThan(20)
      advance(game, 'untap', 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Orochi Eggwatcher flips with ten creatures; Shidako sacrifices a creature for +3/+3', () => {
      const game = table()
      const egg = game.put(1, 'Orochi Eggwatcher // Shidako, Broodmistress', 'egg')
      for (let index = 0; index < 8; index += 1) game.put(1, 'Grizzly Bears', `bears-${index}`)
      expect(game.activate('egg').ok).toBe(true)
      drain(game)
      expect(game.view(egg)).toMatchObject({ power: 3, toughness: 3, typeLine: 'Legendary Creature — Snake Shaman' })
      const nine = table()
      const small = nine.put(1, 'Orochi Eggwatcher // Shidako, Broodmistress', 'egg')
      for (let index = 0; index < 7; index += 1) nine.put(1, 'Grizzly Bears', `bears-${index}`)
      expect(nine.activate('egg').ok).toBe(true)
      drain(nine)
      expect(nine.view(small)).toMatchObject({ power: 1, toughness: 1 })
      const pumped = game.activate('egg', { targetCardId: 'bears-0', additional: ['bears-1'] })
      expect(pumped.ok, pumped.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears-1')
      expect(game.view(game.onBattlefield(1, 'bears-0'))).toMatchObject({ power: 5, toughness: 5 })
    })

    it('Student of Elements flips when it has flying; Tobita gives your creatures flying', () => {
      const game = table()
      const student = game.put(1, 'Student of Elements // Tobita, Master of Winds', 'student')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.view(student).keywords).not.toContain('Flying')
      expect(game.cast(1, 'Arcane Flight', 'flight', { targetCardId: 'student' }).ok).toBe(true)
      drain(game); game.settle(); drain(game)
      expect(game.view(student)).toMatchObject({ typeLine: 'Legendary Creature — Human Wizard' })
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Flying')
      expect(game.view(game.onBattlefield(2, 'giant')).keywords).not.toContain('Flying')
    })
  })
})

describe("tf2d-transforming-land-backs", () => {
  // TF2D: transforming cards with a land on the back: the authored front and back abilities, the stored land mana.
  const NAMES = ['Growing Rites of Itlimoc // Itlimoc, Cradle of the Sun', 'Search for Azcanta // Azcanta, the Sunken Ruin',
    'Storm the Vault // Vault of Catlacan', 'Thaumatic Compass // Spires of Orazca', 'Treasure Map // Treasure Cove',
    'Hadana\'s Climb // Winged Temple of Orazca', 'Legion\'s Landing // Adanto, the First Fort', 'Arguel\'s Blood Fast // Temple of Aclazotz',
    'Vance\'s Blasting Cannons // Spitfire Bastion', 'Grasping Shadows // Shadows\' Lair', 'Dowsing Dagger // Lost Vale',
    'Sidequest: Catch a Fish // Cooking Campsite', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Divination', 'Opt', 'Sol Ring', 'Island',
    'Forest', 'Plains', 'Swamp', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    // Resolves the stack: `answers` in order (a value, "a,b" for several, '' for none), else the first option; inspections keep the
    // cards on top, orders keep the listed order, searches take the first candidate.
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 80; guard += 1) {
        const inspecting = game.seats.find((seat: any) => seat.pendingInspection)
        if (inspecting) {
          const count = inspecting.pendingInspectionCount ?? 1
          const kept: any = resolveInspection(inspecting, Array(count).fill('top'), [...Array(count).keys()].reverse())
          expect(kept.ok, kept.error).toBe(true)
          game.state.pendingInspectionSeatId = null
          continue
        }
        const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
        if (searching && !game.state.pendingKeywordChoice) {
          const found: any = resolveLandcycling(searching, searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
          expect(found.ok, found.error).toBe(true)
          continue
        }
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => String(option.value ?? option.id ?? option.cardId))
          const type = choice.decision?.type
          if (type === 'orderObjects') { game.answer(choice.chooserSeatId, { values: options }); continue }
          const next = queue.shift()
          if (type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
          else game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
          continue
        }
        if (!game.state.stack.length) break
        const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
    }
    const land = (name: string, id: string) => {
      const card = game.put(1, name, id)
      card.landRulesDefinitions = getCardLandRulesDefinitions(card)
      return card
    }
    const refill = () => { for (const seat of game.seats) seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }
    const library = (names: string[]) => { game.seats[0].mainDeck = names.map((name, index) => game.put(1, name, `lib-${index}`, 'exileCards')).reverse(); game.seats[0].exileCards = [] }
    const upkeep = (answers: string[] = []) => { advance(game, 'untap', 1); drain(answers) }
    const endStep = (answers: string[] = []) => { advance(game, 'postcombatMain', 1); expect(game.state.step).toBe('endStep'); drain(answers) }
    const isLand = (card: any) => card.isTransformed === true && /\bLand\b/.test(game.view(card).typeLine)
    return { ...game, drain, land, refill, library, upkeep, endStep, isLand }
  }

  describe('transforming cards with a land on the back (TF2D)', () => {
    it('Growing Rites of Itlimoc finds a creature, transforms at your end step with four creatures, and Itlimoc adds {G} per creature', () => {
      const game = table()
      game.library(['Island', 'Grizzly Bears', 'Island', 'Island', 'Forest'])
      const rites = game.put(1, 'Growing Rites of Itlimoc // Itlimoc, Cradle of the Sun', 'rites', 'handCards')
      rites.landRulesDefinitions = getCardLandRulesDefinitions(rites)
      game.seats[0].handCards = []
      expect(game.cast(1, 'Growing Rites of Itlimoc // Itlimoc, Cradle of the Sun', 'rites').ok).toBe(true)
      game.drain(['lib-1'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['lib-1'])
      const permanent = game.onBattlefield(1, 'rites')
      permanent.landRulesDefinitions = getCardLandRulesDefinitions(permanent)
      for (let index = 0; index < 3; index += 1) game.put(1, 'Grizzly Bears', `bears-${index}`)
      game.endStep()
      expect(permanent.isTransformed).not.toBe(true)
      game.put(1, 'Grizzly Bears', 'bears-3')
      game.endStep()
      expect(game.isLand(permanent)).toBe(true)
      expect(getLandManaAbilityOptions(permanent, game.seats, game.state)).toEqual([{ colors: ['green'] }])
      game.refill(); game.seats[0].manaCounters.green = 0
      expect(game.activate('rites').ok).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.green).toBe(4)
    })

    it('Search for Azcanta surveils each upkeep and may transform with seven cards in your graveyard; Azcanta finds a noncreature, nonland card', () => {
      const game = table()
      const search = game.put(1, 'Search for Azcanta // Azcanta, the Sunken Ruin', 'search')
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `grave-${index}`, 'graveyardCards')
      game.upkeep()
      expect(search.isTransformed).not.toBe(true)
      game.put(1, 'Island', 'grave-6', 'graveyardCards')
      game.upkeep(['no'])
      expect(search.isTransformed).not.toBe(true)
      game.upkeep(['yes'])
      expect(game.isLand(search)).toBe(true)
      game.library(['Island', 'Grizzly Bears', 'Divination', 'Forest', 'Hill Giant'])
      game.refill()
      expect(game.activate('search').ok).toBe(true)
      game.drain(['lib-2'])
      expect(game.ids(game.seats[0].handCards)).toContain('lib-2')
    })

    it('Storm the Vault makes a Treasure on combat damage, transforms with five artifacts, and the Vault adds {U} per artifact', () => {
      const game = table()
      const storm = game.put(1, 'Storm the Vault // Vault of Catlacan', 'storm')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      finishBlocks(game)
      settleToEndOfCombat(game)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
      for (let index = 0; index < 3; index += 1) game.put(1, 'Sol Ring', `ring-${index}`)
      game.endStep()
      expect(storm.isTransformed).not.toBe(true)
      game.put(1, 'Sol Ring', 'ring-3')
      game.endStep()
      expect(game.isLand(storm)).toBe(true)
      game.refill(); game.seats[0].manaCounters.blue = 0
      expect(game.activate('storm').ok).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.blue).toBe(5)
    })

    it('Thaumatic Compass fetches a basic land, transforms with seven lands, and Spires of Orazca removes an attacker', () => {
      const game = table()
      const compass = game.put(1, 'Thaumatic Compass // Spires of Orazca', 'compass')
      game.library(['Hill Giant', 'Forest'])
      expect(game.activate('compass').ok).toBe(true)
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toContain('lib-1')
      for (let index = 0; index < 6; index += 1) game.land('Island', `island-${index}`)
      game.endStep()
      expect(compass.isTransformed).not.toBe(true)
      game.land('Island', 'island-6')
      game.endStep()
      expect(game.isLand(compass)).toBe(true)
      compass.rotation = 0
      game.put(2, 'Hill Giant', 'giant')
      advance(game, 'beginningOfCombat', 2)
      game.state.attackers = []
      expect(declareAttacker(game.seats, game.state, 2, 'giant', 1).ok).toBe(true)
      game.state.prioritySeatId = 1
      expect(game.activate('compass', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      expect(game.onBattlefield(2, 'giant').rotation).toBe(0)
      expect(JSON.stringify(game.state.attackers)).not.toContain('giant')
    })

    it('Treasure Map transforms on its third landmark counter and makes three Treasures; Treasure Cove sacrifices a Treasure to draw', () => {
      const game = table()
      const map = game.put(1, 'Treasure Map // Treasure Cove', 'map')
      for (let use = 0; use < 2; use += 1) { map.rotation = 0; game.refill(); expect(game.activate('map').ok).toBe(true); game.drain() }
      expect(map.landmarkCounters).toBe(2)
      expect(map.isTransformed).not.toBe(true)
      map.rotation = 0; game.refill()
      expect(game.activate('map').ok).toBe(true)
      game.drain()
      expect(game.isLand(map)).toBe(true)
      expect(map.landmarkCounters ?? 0).toBe(0)
      const treasures = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')
      expect(treasures).toHaveLength(3)
      map.rotation = 0
      const hand = game.seats[0].handCards.length
      const drew = game.activate('map', { costPayments: [{ cardIds: [treasures[0].id] }] })
      expect(drew.ok, drew.error).toBe(true)
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(hand + 1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(2)
    })

    it('Hadana\'s Climb counts +1/+1 counters on the target and transforms at three; the Temple gives flying and +X/+X', () => {
      const game = table()
      const climb = game.put(1, 'Hadana\'s Climb // Winged Temple of Orazca', 'climb')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 1
      advance(game, 'precombatMain', 1)
      game.drain(['bears'])
      expect(bears.plusOneCounters).toBe(2)
      expect(climb.isTransformed).not.toBe(true)
      advance(game, 'precombatMain', 1)
      game.drain(['bears'])
      expect(game.isLand(climb)).toBe(true)
      climb.rotation = 0; game.refill()
      expect(game.activate('climb', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      const view = game.view(bears)
      expect(view).toMatchObject({ power: 10, toughness: 10 })
      expect(view.keywords).toContain('Flying')
    })

    it('Legion\'s Landing makes a Vampire, transforms when you attack with three creatures, and Adanto makes Vampires', () => {
      const game = table()
      expect(game.cast(1, 'Legion\'s Landing // Adanto, the First Fort', 'landing').ok).toBe(true)
      game.drain()
      const vampires = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Vampire')
      expect(vampires()).toHaveLength(1)
      const landing = game.onBattlefield(1, 'landing')
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Grizzly Bears', 'b')
      attack(game, 'a', 'b')
      game.drain()
      expect(landing.isTransformed).not.toBe(true)
      const three = table()
      const other = three.put(1, 'Legion\'s Landing // Adanto, the First Fort', 'landing')
      for (const id of ['a', 'b', 'c']) three.put(1, 'Grizzly Bears', id)
      attack(three, 'a', 'b', 'c')
      three.drain()
      expect(three.isLand(other)).toBe(true)
      other.rotation = 0; three.refill()
      expect(three.activate('landing').ok).toBe(true)
      three.drain()
      expect(three.seats[0].battlefieldCards.filter((card: any) => card.name === 'Vampire')).toHaveLength(1)
    })

    it('Arguel\'s Blood Fast draws for 2 life, may transform at 5 or less life, and the Temple turns a creature into life', () => {
      const game = table()
      const fast = game.put(1, 'Arguel\'s Blood Fast // Temple of Aclazotz', 'fast')
      expect(game.activate('fast').ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[0].handCards).toHaveLength(1)
      game.seats[0].lifeTotal = 6
      game.upkeep()
      expect(fast.isTransformed).not.toBe(true)
      game.seats[0].lifeTotal = 5
      game.upkeep(['yes'])
      expect(game.isLand(fast)).toBe(true)
      game.put(1, 'Hill Giant', 'giant')
      expect(game.activate('fast', { additional: ['giant'] }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(8)
    })

    it('Vance\'s Blasting Cannons exiles a castable nonland card each upkeep; the third spell may transform it; the Bastion deals 3', () => {
      const game = table()
      const cannons = game.put(1, 'Vance\'s Blasting Cannons // Spitfire Bastion', 'cannons')
      // The library's top card is the first listed.
      game.library(['Lightning Bolt', 'Island'])
      game.upkeep()
      const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'lib-0')
      expect(exiled?.landImpulsePermission).toMatchObject({ kind: 'castNonland', duration: 'endOfCurrentTurn' })
      advance(game, 'untap', 2)
      game.drain()
      game.state.activeSeatId = 1; game.state.step = 'precombatMain'; game.state.prioritySeatId = 1
      game.refill()
      game.library(Array(8).fill('Island'))
      for (const id of ['opt-1', 'opt-2']) { expect(game.cast(1, 'Opt', id).ok).toBe(true); game.drain() }
      expect(cannons.isTransformed).not.toBe(true)
      expect(game.cast(1, 'Opt', 'opt-3').ok).toBe(true)
      expect(game.state.stack.map((item: any) => item.kind)).toEqual(['spell', 'triggeredAbility'])
      game.drain(['yes'])
      expect(game.isLand(cannons)).toBe(true)
      cannons.rotation = 0; game.refill()
      expect(game.activate('cannons', { targetCardId: undefined }).ok).toBe(false)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('cannons', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
    })

    it('Grasping Shadows grows dread counters on lone attacks and transforms at three; the Lair draws for a counter and 1 life', () => {
      const game = table()
      const shadows = game.put(1, 'Grasping Shadows // Shadows\' Lair', 'shadows')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      for (let turn = 0; turn < 3; turn += 1) {
        // A new combat each time.
        game.state.attackersFinalized = false
        bears.rotation = 0
        attack(game, 'bears')
        game.drain()
        if (turn === 0) expect(game.view(bears).keywords).toEqual(expect.arrayContaining(['Deathtouch', 'Lifelink']))
        if (turn < 2) expect(shadows.isTransformed).not.toBe(true)
      }
      expect(game.isLand(shadows)).toBe(true)
      expect(shadows.dreadCounters).toBe(3)
      shadows.rotation = 0; game.refill()
      expect(game.activate('shadows').ok).toBe(true)
      game.drain()
      expect(shadows.dreadCounters).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(19)
      // Two attackers: not alone.
      const pair = table()
      const other = pair.put(1, 'Grasping Shadows // Shadows\' Lair', 'shadows')
      pair.put(1, 'Grizzly Bears', 'a'); pair.put(1, 'Grizzly Bears', 'b')
      attack(pair, 'a', 'b')
      pair.drain()
      expect(other.dreadCounters ?? 0).toBe(0)
    })

    it('Dowsing Dagger gives the opponent two Plants, +2/+1 to the equipped creature, and may transform on combat damage', () => {
      const game = table()
      expect(game.cast(1, 'Dowsing Dagger // Lost Vale', 'dagger').ok).toBe(true)
      game.drain(['2'])
      const plants = game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Plant')
      expect(plants).toHaveLength(2)
      expect(game.view(plants[0])).toMatchObject({ power: 0, toughness: 2 })
      expect(game.view(plants[0]).keywords).toContain('Defender')
      const dagger = game.onBattlefield(1, 'dagger')
      dagger.landRulesDefinitions = getCardLandRulesDefinitions(dagger)
      game.put(1, 'Grizzly Bears', 'bears')
      dagger.attachedToCardId = 'bears'
      expect(game.view(game.onBattlefield(1, 'bears'))).toMatchObject({ power: 4, toughness: 3 })
      for (const plant of plants) plant.rotation = 90
      attack(game, 'bears')
      finishBlocks(game)
      settleToEndOfCombat(game, ['yes'])
      game.drain(['yes'])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.isLand(dagger)).toBe(true)
      expect(getLandManaAbilityOptions(dagger, game.seats, game.state).length).toBeGreaterThan(0)
    })

    it('Sidequest: Catch a Fish takes an artifact or creature card, makes a Food and transforms; a land stays on top', () => {
      const game = table()
      const quest = game.put(1, 'Sidequest: Catch a Fish // Cooking Campsite', 'quest')
      game.library(['Island', 'Forest'])
      game.upkeep()
      expect(quest.isTransformed).not.toBe(true)
      expect(game.seats[0].handCards.map((card: any) => card.id)).not.toContain('lib-1')
      game.library(['Hill Giant', 'Island'])
      game.upkeep([''])
      expect(quest.isTransformed).not.toBe(true)
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-0')
      game.upkeep(['lib-0'])
      expect(game.ids(game.seats[0].handCards)).toContain('lib-0')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food')).toHaveLength(1)
      expect(game.isLand(quest)).toBe(true)
    })
  })
})

describe("tf2e-dowsing-device", () => {
  // TF2E: Dowsing Device, a transforming artifact with a land on the back (the TF2D form).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Dowsing Device // Geode Grotto', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Island']) })

  function table() {
    const game = makeTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? []).map((option: any) => String(option.value ?? option.id))
          const next = queue.shift()
          if (choice.decision?.type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
          else game.answer(choice.chooserSeatId, { value: next ?? options[0] })
          continue
        }
        const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
    }
    return { ...game, drain }
  }

  describe('Dowsing Device (TF2E)', () => {
    it('pumps up to one of your creatures when an artifact you control enters, and transforms with four artifacts; Geode Grotto pumps by your artifacts', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Dowsing Device // Geode Grotto', 'device').ok).toBe(true)
      game.drain(['bears'])
      // Its own entering triggers it: +1/+0 and haste; one artifact, no transform.
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 2 })
      expect(game.view(bears).keywords).toContain('Haste')
      const device = game.onBattlefield(1, 'device')
      device.landRulesDefinitions = getCardLandRulesDefinitions(device)
      expect(device.isTransformed).not.toBe(true)
      // Up to one: no target; an opponent's artifact doesn't trigger it.
      game.put(2, 'Sol Ring', 'their-ring')
      game.trigger([{ type: 'permanent-entered', cardId: 'their-ring', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      for (const id of ['ring-1', 'ring-2']) { expect(game.cast(1, 'Sol Ring', id).ok).toBe(true); game.drain(['']) }
      expect(device.isTransformed).not.toBe(true)
      expect(game.cast(1, 'Sol Ring', 'ring-3').ok).toBe(true)
      game.drain([''])
      expect(device.isTransformed).toBe(true)
      expect(game.view(device).typeLine).toBe('Land — Cave')
      expect(getLandManaAbilityOptions(device, game.seats, game.state)).toEqual([{ colors: ['red'] }])
      // Geode Grotto: sorcery speed, +X/+0 and haste, X the artifacts you control (three Sol Rings).
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      game.state.stack = [{ id: 'blocker', kind: 'spell', controllerSeatId: 2, sourceCardId: 'x', targets: [], instructions: [] }]
      expect(game.activate('device', { targetCardId: 'giant' }).ok).toBe(false)
      game.state.stack = []
      expect(game.activate('device', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      expect(game.view(giant)).toMatchObject({ power: 6, toughness: 3 })
      expect(game.view(giant).keywords).toContain('Haste')
    })
  })
})

describe("tf3a-rooms", () => {
  // TF3A (round 29): authored Rooms; each door's abilities only while it is unlocked (709.5), "when you unlock this door".
  let cards: Map<string, any>
  const NAMES = ['Island', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Bottomless Pool // Locker Room', 'Restricted Office // Lecture Hall',
    'Funeral Room // Awakening Hall', 'Surgical Suite // Hospital Room', 'Grand Entryway // Elegant Rotunda', 'Derelict Attic // Widow\'s Walk',
    'Meat Locker // Drowned Diner', 'Painter\'s Studio // Defaced Gallery', 'Unholy Annex // Ritual Chamber', 'Defiled Crypt // Cadaver Lab',
    'Spiked Corridor // Torture Pit', 'Mirror Room // Fractured Realm', 'Shock', 'Llanowar Elves']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('TF3A authored Rooms', () => {
    it('Bottomless Pool: casting the door unlocks it and returns up to one target creature; Locker Room stays locked', () => {
      const game = roomTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.ok(game.castDoor(1, 'Bottomless Pool // Locker Room', 'pool', 0))
      game.drain(['bears'])
      expect(game.seats[1].handCards.map((card: any) => card.id)).toContain('bears')
      expect(game.onBattlefield(1, 'pool').unlockedRoomDoors).toEqual([0])
      // Locker Room locked: combat damage draws nothing.
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'x', combatDamage: true, targetSeatId: 2, amount: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('Bottomless Pool: "up to one" may return nothing', () => {
      const game = roomTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.ok(game.castDoor(1, 'Bottomless Pool // Locker Room', 'pool', 0))
      game.drain([''])
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
    })

    it('Locker Room: unlocking it later does not trigger Bottomless Pool; its combat damage trigger draws once', () => {
      const game = roomTable(cards)
      game.put(2, 'Grizzly Bears', 'theirs')
      game.putRoom(1, 'Bottomless Pool // Locker Room', 'pool', [0])
      game.ok(game.unlockDoor('pool', 1))
      game.drain()
      expect(game.onBattlefield(2, 'theirs')).toBeTruthy()
      expect(game.onBattlefield(1, 'pool').unlockedRoomDoors).toEqual([0, 1])
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Hill Giant', 'b2')
      const hand = game.seats[0].handCards.length
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'b1', sourceSeatId: 1, combatDamage: true, targetSeatId: 2, amount: 2 },
        { type: 'damage-dealt', sourceCardId: 'b2', sourceSeatId: 1, combatDamage: true, targetSeatId: 2, amount: 3 }])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })

    it('Restricted Office destroys each creature with power 3 or greater; Lecture Hall grants hexproof only while unlocked', () => {
      const game = roomTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Craw Wurm', 'wurm')
      game.ok(game.castDoor(1, 'Restricted Office // Lecture Hall', 'office', 0))
      game.drain()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'wurm')).toBeUndefined()
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).not.toContain('Hexproof')
      game.ok(game.unlockDoor('office', 1))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Hexproof')
      expect(game.view(game.onBattlefield(1, 'office')).keywords).not.toContain('Hexproof')
    })

    it('Funeral Room drains on your creature dying; Awakening Hall returns all creature cards from your graveyard', () => {
      const game = roomTable(cards)
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.put(1, 'Hill Giant', 'g2', 'graveyardCards')
      game.put(2, 'Craw Wurm', 'theirs', 'graveyardCards')
      game.putRoom(1, 'Funeral Room // Awakening Hall', 'hall', [0])
      game.trigger([{ type: 'creature-died', cardId: 'g1', seatId: 1, controllerSeatId: 1, name: 'Grizzly Bears', typeLine: 'Creature — Bear' }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
      game.ok(game.unlockDoor('hall', 1))
      game.drain()
      expect(game.onBattlefield(1, 'g1')).toBeTruthy()
      expect(game.onBattlefield(1, 'g2')).toBeTruthy()
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('theirs')
    })

    it('Funeral Room locked: a creature dying does nothing', () => {
      const game = roomTable(cards)
      game.putRoom(1, 'Funeral Room // Awakening Hall', 'hall', [1])
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.trigger([{ type: 'creature-died', cardId: 'g1', seatId: 1, controllerSeatId: 1, name: 'Grizzly Bears', typeLine: 'Creature — Bear' }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('Surgical Suite returns a creature card with mana value 3 or less from your graveyard, not a bigger one', () => {
      const game = roomTable(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      game.ok(game.castDoor(1, 'Surgical Suite // Hospital Room', 'suite', 0))
      game.drain(['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'wurm')).toBeUndefined()
      const big = roomTable(cards)
      big.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      big.ok(big.castDoor(1, 'Surgical Suite // Hospital Room', 'suite', 0))
      big.drain(['wurm'])
      expect(big.onBattlefield(1, 'wurm')).toBeUndefined()
    })

    it('Hospital Room puts a +1/+1 counter on target attacking creature when you attack; not while locked', () => {
      const game = roomTable(cards)
      game.putRoom(1, 'Surgical Suite // Hospital Room', 'suite', [1])
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }]
      game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['bears'], defenderSeatId: 2 }])
      game.drain(['bears'])
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
      const locked = roomTable(cards)
      locked.putRoom(1, 'Surgical Suite // Hospital Room', 'suite', [0])
      locked.put(1, 'Grizzly Bears', 'bears')
      locked.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }]
      locked.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['bears'], defenderSeatId: 2 }])
      expect(locked.state.stack).toHaveLength(0)
    })

    it('Grand Entryway makes a 1/1 white Glimmer enchantment creature; Elegant Rotunda counters up to two creatures', () => {
      const game = roomTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.ok(game.castDoor(1, 'Grand Entryway // Elegant Rotunda', 'entry', 0))
      game.drain()
      const glimmer = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(glimmer?.type_line).toMatch(/Enchantment Creature — Glimmer/)
      expect(game.view(glimmer).power).toBe(1)
      game.ok(game.unlockDoor('entry', 1))
      game.drain(['bears,giant'])
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
      expect(game.view(game.onBattlefield(2, 'giant')).power).toBe(4)
      // Unlocking the Rotunda doesn't make another Glimmer.
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(1)
    })

    it('Derelict Attic draws two and loses 2; Widow\'s Walk pumps a lone attacker', () => {
      const game = roomTable(cards)
      const hand = game.seats[0].handCards.length
      game.ok(game.castDoor(1, 'Derelict Attic // Widow\'s Walk', 'attic', 0))
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'creature-attacks-alone', cardId: 'bears', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      game.ok(game.unlockDoor('attic', 1))
      game.drain()
      game.trigger([{ type: 'creature-attacks-alone', cardId: 'bears', seatId: 1 }])
      game.drain()
      const view = game.view(game.onBattlefield(1, 'bears'))
      expect(view.power).toBe(3)
      expect(view.toughness).toBe(2)
      expect(view.keywords).toContain('Deathtouch')
    })

    it('Meat Locker taps up to one target creature with two stun counters; Drowned Diner draws three and discards one', () => {
      const game = roomTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.ok(game.castDoor(1, 'Meat Locker // Drowned Diner', 'locker', 0))
      game.drain(['giant'])
      const giant = game.onBattlefield(2, 'giant')
      expect(giant.rotation).toBe(90)
      expect(giant.counters?.stun ?? giant.stunCounters).toBe(2)
      const hand = game.seats[0].handCards.length
      game.ok(game.unlockDoor('locker', 1))
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.seats[0].graveyardCards).toHaveLength(1)
    })

    it('Painter\'s Studio exiles the top two cards to play until the end of your next turn; Defaced Gallery pumps attackers', () => {
      const game = roomTable(cards)
      game.ok(game.castDoor(1, 'Painter\'s Studio // Defaced Gallery', 'studio', 0))
      game.drain()
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['deck-1-3', 'deck-1-4']))
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'home')
      game.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }]
      game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['bears'], defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.ok(game.unlockDoor('studio', 1))
      game.drain()
      game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['bears'], defenderSeatId: 2 }])
      game.drain()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
      expect(game.view(game.onBattlefield(1, 'home')).power).toBe(3)
    })

    it('Unholy Annex: without a Demon you lose 2; with Ritual Chamber\'s 6/6 flying Demon, each opponent loses 2 and you gain 2', () => {
      const game = roomTable(cards)
      game.putRoom(1, 'Unholy Annex // Ritual Chamber', 'annex', [0])
      const hand = game.seats[0].handCards.length
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.ok(game.unlockDoor('annex', 1))
      game.drain()
      const demon = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(game.view(demon)).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(demon).keywords).toContain('Flying')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(18)
      // An opponent's end step doesn't trigger it.
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('Cadaver Lab returns target creature card to your hand; Defiled Crypt makes one Horror once each turn', () => {
      const game = roomTable(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.ok(game.castDoor(1, 'Defiled Crypt // Cadaver Lab', 'crypt', 1))
      game.drain(['bears'])
      expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('bears')
      // The Crypt is locked: the card leaving the graveyard made no Horror.
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
      game.ok(game.unlockDoor('crypt', 0))
      game.drain()
      game.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['giant'] }])
      game.drain()
      game.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['giant'] }])
      game.drain()
      const horrors = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
      expect(horrors).toHaveLength(1)
      expect(horrors[0].type_line).toMatch(/Enchantment Creature — Horror/)
    })

    it('Spiked Corridor makes three Devils; Torture Pit adds 2 to noncombat damage to an opponent only', () => {
      const game = roomTable(cards)
      game.ok(game.castDoor(1, 'Spiked Corridor // Torture Pit', 'corridor', 1))
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
      game.ok(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      game.put(2, 'Hill Giant', 'giant')
      game.ok(game.cast(1, 'Shock', 'shock2', { targetCardId: 'giant' }))
      game.drain()
      expect(game.onBattlefield(2, 'giant')?.damageMarked).toBe(2)
      game.ok(game.unlockDoor('corridor', 0))
      game.drain()
      const devils = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
      expect(devils).toHaveLength(3)
      expect(devils[0].type_line).toMatch(/Devil/)
    })

    it('Mirror Room copies target creature you control as a Reflection; Fractured Realm doubles your permanents\' triggers', () => {
      const game = roomTable(cards)
      game.put(1, 'Hill Giant', 'giant')
      game.ok(game.castDoor(1, 'Mirror Room // Fractured Realm', 'mirror', 0))
      game.drain(['giant'])
      const copy = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(copy?.name).toBe('Hill Giant')
      expect(copy?.type_line).toMatch(/Giant Reflection/)
      // Fractured Realm: Funeral Room's death trigger triggers twice.
      const realm = roomTable(cards)
      realm.putRoom(1, 'Mirror Room // Fractured Realm', 'mirror', [1])
      realm.putRoom(1, 'Funeral Room // Awakening Hall', 'hall', [0])
      realm.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      realm.trigger([{ type: 'creature-died', cardId: 'g1', seatId: 1, controllerSeatId: 1, name: 'Grizzly Bears', typeLine: 'Creature — Bear' }])
      realm.drain()
      expect(realm.seats[1].lifeTotal).toBe(18)
      // Locked, it doubles nothing.
      const plain = roomTable(cards)
      plain.putRoom(1, 'Mirror Room // Fractured Realm', 'mirror', [0])
      plain.putRoom(1, 'Funeral Room // Awakening Hall', 'hall', [0])
      plain.trigger([{ type: 'creature-died', cardId: 'g1', seatId: 1, controllerSeatId: 1, name: 'Grizzly Bears', typeLine: 'Creature — Bear' }])
      plain.drain()
      expect(plain.seats[1].lifeTotal).toBe(19)
    })
  })
})

describe("tf3b-rooms", () => {
  // TF3B (round 29): more authored Rooms (TF3A's door surfaces): damage, surveil, manifest dread with counters, a basic land, hand size, granted mana.
  let cards: Map<string, any>
  const NAMES = ['Island', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Glassworks // Shattered Yard', 'Underwater Tunnel // Slimy Aquarium',
    'Moldering Gym // Weight Room', 'Roaring Furnace // Steaming Sauna', 'Greenhouse // Rickety Gazebo', 'Sol Ring', 'Shock']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1,
      rotation: 0, damageMarked: 0 }))
  }

  describe('TF3B authored Rooms', () => {
    it('Glassworks deals 4 damage to target creature an opponent controls, not your own', () => {
      const game = roomTable(cards)
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(1, 'Hill Giant', 'mine')
      game.ok(game.castDoor(1, 'Glassworks // Shattered Yard', 'glass', 0))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).toContain('wurm')
      expect(offered).not.toContain('"mine"')
      game.drain(['wurm'])
      expect(game.onBattlefield(1, 'mine')?.damageMarked ?? 0).toBe(0)
      // Craw Wurm (6/4) is dealt 4 damage and dies.
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('wurm')
    })

    it('Shattered Yard deals 1 damage to each opponent at your end step only while unlocked', () => {
      const game = roomTable(cards)
      game.putRoom(1, 'Glassworks // Shattered Yard', 'glass', [0])
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      game.ok(game.unlockDoor('glass', 1))
      game.drain()
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Underwater Tunnel surveils 2; Slimy Aquarium manifests dread with a +1/+1 counter', () => {
      const game = roomTable(cards)
      library(game, ['Island', 'Forest', 'Grizzly Bears', 'Hill Giant'])
      game.ok(game.castDoor(1, 'Underwater Tunnel // Slimy Aquarium', 'tunnel', 0))
      game.resolve()
      game.resolve()
      expect(game.state.pendingInspectionSeatId, 'surveil 2 asks the controller').toBe(1)
      expect(game.seats[0].pendingInspectionCount).toBe(2)
      drainInspecting(game, [], [], 'graveyard')
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.seats[0].graveyardCards).toHaveLength(2)
      library(game, ['Island', 'Forest', 'Grizzly Bears', 'Hill Giant'])
      game.ok(game.unlockDoor('tunnel', 1))
      game.drain(['lib-3'])
      const dread = game.onBattlefield(1, 'lib-3')
      expect(dread?.isManifestedFaceDown).toBe(true)
      expect(game.view(dread)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('lib-2')
    })

    it('Moldering Gym puts a basic land onto the battlefield tapped; Weight Room manifests dread with three +1/+1 counters', () => {
      const game = roomTable(cards)
      library(game, ['Forest', 'Grizzly Bears', 'Hill Giant'])
      game.ok(game.castDoor(1, 'Moldering Gym // Weight Room', 'gym', 0))
      game.drain(['lib-0'])
      expect(game.onBattlefield(1, 'lib-0')?.rotation).toBe(90)
      game.ok(game.unlockDoor('gym', 1))
      game.drain(['lib-1'])
      expect(game.view(game.onBattlefield(1, 'lib-1'))).toMatchObject({ power: 5, toughness: 5 })
    })

    it('Roaring Furnace deals damage equal to your hand size; Steaming Sauna draws at your end step and removes the maximum hand size', () => {
      const game = roomTable(cards)
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      game.ok(game.castDoor(1, 'Roaring Furnace // Steaming Sauna', 'furnace', 0))
      game.drain(['wurm'])
      expect(game.onBattlefield(2, 'wurm')?.damageMarked).toBe(2)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
      game.ok(game.unlockDoor('furnace', 1))
      game.drain()
      const hand = game.seats[0].handCards.length
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })

    it('Greenhouse gives your lands "{T}: Add one mana of any color" only while unlocked; Rickety Gazebo returns up to two permanent cards', () => {
      const game = roomTable(cards)
      game.put(1, 'Island', 'land')
      game.put(2, 'Forest', 'theirs')
      const room = game.putRoom(1, 'Greenhouse // Rickety Gazebo', 'house', [1])
      game.view(game.onBattlefield(1, 'land'))
      expect(grantedAbilitiesOf(game.onBattlefield(1, 'land'), game.seats, game.state)).toHaveLength(0)
      room.unlockedRoomDoors = [0, 1]
      game.view(game.onBattlefield(1, 'land'))
      expect(grantedAbilitiesOf(game.onBattlefield(1, 'land'), game.seats, game.state)).toHaveLength(1)
      expect(grantedAbilitiesOf(game.onBattlefield(2, 'theirs'), game.seats, game.state)).toHaveLength(0)
      const gazebo = roomTable(cards)
      library(gazebo, ['Island', 'Shock', 'Sol Ring', 'Grizzly Bears', 'Forest'])
      gazebo.ok(gazebo.castDoor(1, 'Greenhouse // Rickety Gazebo', 'house', 1))
      gazebo.drain(['lib-4,lib-2'])
      expect(gazebo.seats[0].handCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['lib-4', 'lib-2']))
      // Shock is milled but isn't a permanent card.
      expect(gazebo.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['lib-1', 'lib-3']))
    })
  })
})

describe("tf3c-sieges", () => {
  // TF3C (round 29): Sieges (310.11): protector chosen as it enters, defense counters, defeated → exiled and cast transformed for free.
  let cards: Map<string, any>
  const NAMES = ['Lightning Bolt', 'Island', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Shock', 'Ornithopter', 'Invasion of Belenon // Belenon War Anthem',
    'Invasion of Dominaria // Serra Faithkeeper', 'Invasion of Kamigawa // Rooftop Saboteurs', 'Invasion of Ixalan // Belligerent Regisaur',
    'Invasion of Xerex // Vertex Paladin', 'Invasion of Moag // Bloomwielder Dryads', 'Invasion of Karsus // Refraction Elemental']
  // A Siege's back face on the battlefield (it was cast transformed).
  const putBack = (game: any, name: string, id: string) => { const card = game.put(1, name, id); card.isTransformed = true; return card }
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('TF3C Sieges', () => {
    it('Invasion of Belenon: an opponent protects it, it makes a Knight; defeated, it is cast transformed for free', () => {
      const game = siegeTable(cards)
      const battle = game.castSiege('Invasion of Belenon // Belenon War Anthem', 'belenon')
      expect(battle.battleProtectorSeatId).toBe(2)
      const knight = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(game.view(knight)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(knight).keywords).toContain('Vigilance')
      // Not defeated with defense counters left.
      expect(game.state.stack).toHaveLength(0)
      game.defeat('belenon')
      expect(game.state.stack).toHaveLength(1)
      // It stays while its trigger is on the stack (704.5v).
      expect(game.onBattlefield(1, 'belenon')).toBeTruthy()
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const mana = { ...game.seats[0].manaCounters }
      game.ok(game.castOffered('belenon'))
      expect(game.seats[0].manaCounters).toEqual(mana)
      game.drain()
      const anthem = game.onBattlefield(1, 'belenon')
      expect(anthem.isTransformed).toBe(true)
      expect(game.view(knight)).toMatchObject({ power: 3, toughness: 3 })
    })

    it('RV36S: a battle is a legal "any target" (115.4): Lightning Bolt can target it', () => {
      const game = siegeTable(cards)
      game.castSiege('Invasion of Belenon // Belenon War Anthem', 'belenon')
      const shock = game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'belenon' })
      expect(shock.ok, shock.error).toBe(true)
      game.resolve()
      // Its damage removes defense counters (120.3h): printed defense 5.
      expect(game.onBattlefield(1, 'belenon').defenseCounters).toBe(2)
    })

    it('Invasion of Dominaria gains 4 and draws; declining the cast leaves it in exile', () => {
      const game = siegeTable(cards)
      const hand = game.seats[0].handCards.length
      game.castSiege('Invasion of Dominaria // Serra Faithkeeper', 'dominaria')
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      game.defeat('dominaria')
      game.resolve()
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'decline' })
      expect(answered.ok, answered.error).toBe(true)
      game.drain()
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('dominaria')
      expect(game.onBattlefield(1, 'dominaria')).toBeUndefined()
    })

    it('Serra Faithkeeper, cast transformed, is a 4/4 flying, vigilance Angel', () => {
      const game = siegeTable(cards)
      game.castSiege('Invasion of Dominaria // Serra Faithkeeper', 'dominaria')
      game.defeat('dominaria')
      game.resolve()
      game.ok(game.castOffered('dominaria'))
      game.drain()
      const angel = game.view(game.onBattlefield(1, 'dominaria'))
      expect(angel).toMatchObject({ power: 4, toughness: 4 })
      expect(angel.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
      // Cast transformed, it is no battle: no protector is chosen.
      expect(game.onBattlefield(1, 'dominaria').battleProtectorSeatId).toBeUndefined()
    })

    it('a Siege keeps its printed defense until its counters are gone; its protector can\'t attack it, you can', () => {
      const game = siegeTable(cards)
      game.castSiege('Invasion of Belenon // Belenon War Anthem', 'belenon')
      game.put(1, 'Craw Wurm', 'wurm')
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'wurm', 1, undefined, undefined, 'belenon').ok).toBe(false)
      expect(declareAttacker(game.seats, game.state, 1, 'wurm', 2, undefined, undefined, 'belenon')).toEqual({ ok: true })
      // Printed defense 5 (the front face's), no counters removed yet: not defeated.
      const result: any = performStateBasedActions(game.seats, game.state)
      expect(result.events.some((event: any) => event.type === 'battle-defeated')).toBe(false)
      game.onBattlefield(1, 'belenon').defenseCounters = 1
      expect((performStateBasedActions(game.seats, game.state) as any).events.some((event: any) => event.type === 'battle-defeated')).toBe(false)
      expect(game.onBattlefield(1, 'belenon')).toBeTruthy()
    })

    it('Invasion of Kamigawa taps and stuns an opponent\'s artifact or creature; Rooftop Saboteurs draws on combat damage to a player or battle', () => {
      const game = siegeTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'mine')
      game.ok(game.cast(1, 'Invasion of Kamigawa // Rooftop Saboteurs', 'kamigawa'))
      game.drain(['protector', 'giant'].slice(1))
      const giant = game.onBattlefield(2, 'giant')
      expect(giant.rotation).toBe(90)
      expect(giant.counters?.stun ?? giant.stunCounters).toBe(1)
      expect(game.onBattlefield(1, 'mine').rotation).toBe(0)
      const back = putBack(game, 'Invasion of Kamigawa // Rooftop Saboteurs', 'saboteurs')
      expect(game.view(back).keywords).toContain('Flying')
      const hand = game.seats[0].handCards.length
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'saboteurs', sourceSeatId: 1, combatDamage: true, targetSeatId: 2, amount: 1 }])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'saboteurs', sourceSeatId: 1, combatDamage: false, targetSeatId: 2, amount: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('Invasion of Ixalan takes a revealed permanent card from the top five; Belligerent Regisaur gains indestructible when you cast a spell', () => {
      const game = siegeTable(cards)
      game.seats[0].mainDeck = ['Island', 'Shock', 'Grizzly Bears', 'Shock', 'Shock', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)),
        id: `lib-${index}`, ownerSeatId: 1, rotation: 0 }))
      game.castSiege('Invasion of Ixalan // Belligerent Regisaur', 'ixalan', ['lib-2'])
      expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('lib-2')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-0')
      const back = putBack(game, 'Invasion of Ixalan // Belligerent Regisaur', 'regisaur')
      expect(game.view(back).keywords).toContain('Trample')
      expect(game.view(back).keywords).not.toContain('Indestructible')
      game.ok(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'regisaur')).keywords).toContain('Indestructible')
    })

    it('Invasion of Xerex returns up to one target creature; Vertex Paladin counts your creatures', () => {
      const game = siegeTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.castSiege('Invasion of Xerex // Vertex Paladin', 'xerex', ['giant'])
      expect(game.seats[1].handCards.map((card: any) => card.id)).toContain('giant')
      const back = putBack(game, 'Invasion of Xerex // Vertex Paladin', 'paladin')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')
      expect(game.view(back)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(back).keywords).toContain('Flying')
      const none = siegeTable(cards)
      none.put(2, 'Hill Giant', 'giant')
      none.castSiege('Invasion of Xerex // Vertex Paladin', 'xerex', [''])
      expect(none.onBattlefield(2, 'giant')).toBeTruthy()
    })

    it('Invasion of Moag counters each creature you control; Bloomwielder Dryads counters target creature you control at your end step', () => {
      const game = siegeTable(cards)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')
      game.castSiege('Invasion of Moag // Bloomwielder Dryads', 'moag')
      expect(game.view(game.onBattlefield(1, 'b1')).power).toBe(3)
      expect(game.view(game.onBattlefield(2, 'b2')).power).toBe(2)
      const back = putBack(game, 'Invasion of Moag // Bloomwielder Dryads', 'dryads')
      expect(game.view(back).keywords).toEqual(expect.arrayContaining(['Ward']))
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).not.toContain('"b2"')
      game.drain(['b1'])
      expect(game.view(game.onBattlefield(1, 'b1')).power).toBe(4)
    })

    it('Invasion of Karsus deals 3 damage to each creature; Refraction Elemental deals 2 to each opponent when you cast a spell and has ward—pay 2 life', () => {
      const game = siegeTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'wurm')
      game.castSiege('Invasion of Karsus // Refraction Elemental', 'karsus')
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.onBattlefield(2, 'wurm')?.damageMarked).toBe(3)
      const back = putBack(game, 'Invasion of Karsus // Refraction Elemental', 'elemental')
      expect(game.view(back)).toMatchObject({ power: 4, toughness: 4 })
      game.ok(game.cast(1, 'Shock', 'shock', { targetCardId: 'wurm' }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      // Ward: the opponent's Shock is countered unless they pay 2 life.
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Shock', 'theirs', { targetCardId: 'elemental' }))
      game.drain(['decline'])
      expect(game.onBattlefield(1, 'elemental')?.damageMarked ?? 0).toBe(0)
    })
  })
})

describe("tf3d-sieges", () => {
  const activateLandAbility = __imp_1_activateLandAbility
  // TF3D (round 29): one more authored Siege (TF3C's form).
  let cards: Map<string, any>
  const NAMES = ['Island', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Shock', 'Divination', 'Invasion of Mercadia // Kyren Flamewright', 'Invasion of Vryn // Overloaded Mage-Ring',
    'Invasion of Tolvada // The Broken Sky', 'Invasion of Shandalar // Leyline Surge', 'Invasion of Belenon // Belenon War Anthem', 'Forest', 'Invasion of Zendikar // Awakened Skyclave', 'Invasion of Ulgrotha // Grandmother Ravi Sengir']
  const putBack = (game: any, name: string, id: string) => { const card = game.put(1, name, id); card.isTransformed = true; return card }
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('TF3D Sieges', () => {
    it('Invasion of Mercadia: discarding draws two; declining draws nothing', () => {
      const game = siegeTable(cards)
      game.put(1, 'Island', 'h1', 'handCards')
      const hand = game.seats[0].handCards.length
      game.ok(game.cast(1, 'Invasion of Mercadia // Kyren Flamewright', 'mercadia'))
      game.resolve()
      game.resolve()
      game.drain(['h1'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('h1')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const declined = siegeTable(cards)
      declined.put(1, 'Island', 'h1', 'handCards')
      declined.castSiege('Invasion of Mercadia // Kyren Flamewright', 'mercadia', ['decline'])
      expect(declined.seats[0].handCards.map((card: any) => card.id)).toEqual(['h1'])
    })

    it('Kyren Flamewright: {2}{R}, {T}, discard: two 1/1 Elementals, your creatures +1/+0 and haste; not without a card to discard', () => {
      const game = siegeTable(cards)
      const kyren = game.put(1, 'Invasion of Mercadia // Kyren Flamewright', 'kyren')
      kyren.isTransformed = true
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('kyren', { index: 0 }).ok).toBe(false)
      game.put(1, 'Island', 'h1', 'handCards')
      game.ok(game.activate('kyren', { index: 0, discardCard: 'h1' }))
      game.drain()
      const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
      expect(tokens).toHaveLength(2)
      expect(game.view(tokens[0])).toMatchObject({ power: 2, toughness: 1 })
      const bears = game.view(game.onBattlefield(1, 'bears'))
      expect(bears.power).toBe(3)
      expect(bears.keywords).toContain('Haste')
      expect(game.onBattlefield(1, 'kyren').rotation).toBe(90)
    })

    it('Invasion of Vryn draws three and discards one; Overloaded Mage-Ring copies a spell you control', () => {
      const game = siegeTable(cards)
      const hand = game.seats[0].handCards.length
      game.castSiege('Invasion of Vryn // Overloaded Mage-Ring', 'vryn')
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.seats[0].graveyardCards).toHaveLength(1)
      putBack(game, 'Invasion of Vryn // Overloaded Mage-Ring', 'ring')
      game.ok(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }))
      const shock = game.state.stack.at(-1)
      game.ok(activateLandAbility(game.seats, game.state, 1, 'ring', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, shock.id))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('ring')
      // An opponent's spell isn't a spell you control.
      const theirs = siegeTable(cards)
      putBack(theirs, 'Invasion of Vryn // Overloaded Mage-Ring', 'ring')
      theirs.state.activeSeatId = 2
      theirs.ok(theirs.cast(2, 'Shock', 'shock', { targetSeatId: 1 }))
      expect(activateLandAbility(theirs.seats, theirs.state, 1, 'ring', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, theirs.state.stack.at(-1).id).ok).toBe(false)
    })

    it('Invasion of Tolvada returns a nonbattle permanent card, not a battle; The Broken Sky pumps tokens and makes a Spirit', () => {
      const game = siegeTable(cards)
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Invasion of Belenon // Belenon War Anthem', 'battle', 'graveyardCards')
      game.ok(game.cast(1, 'Invasion of Tolvada // The Broken Sky', 'tolvada'))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? game.state.stack.at(-1) ?? {})
      expect(offered).not.toContain('"battle"')
      game.drain(['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      putBack(game, 'Invasion of Tolvada // The Broken Sky', 'sky')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      const spirit = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(game.view(spirit)).toMatchObject({ power: 2, toughness: 1 })
      expect(game.view(spirit).keywords).toEqual(expect.arrayContaining(['Flying', 'Lifelink']))
      expect(game.view(game.onBattlefield(1, 'giant')).power).toBe(3)
    })

    it('Invasion of Shandalar returns up to three permanent cards; Leyline Surge may put a permanent card from your hand onto the battlefield', () => {
      const game = siegeTable(cards)
      game.put(1, 'Hill Giant', 'g1', 'graveyardCards')
      game.put(1, 'Sol Ring', 'g2', 'graveyardCards')
      game.put(1, 'Shock', 'g3', 'graveyardCards')
      game.castSiege('Invasion of Shandalar // Leyline Surge', 'shandalar', ['g1,g2'])
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('g3')
      putBack(game, 'Invasion of Shandalar // Leyline Surge', 'surge')
      game.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'surge' }, { type: 'turn-upkeep-begins', seatId: 1 }])
      game.drain(['g1'])
      expect(game.onBattlefield(1, 'g1')).toBeTruthy()
    })

    it('Invasion of Zendikar puts up to two basic lands onto the battlefield tapped; Awakened Skyclave is also a land with any-color mana', () => {
      const game = siegeTable(cards)
      game.seats[0].mainDeck = ['Forest', 'Island', 'Grizzly Bears'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1, rotation: 0 }))
      game.castSiege('Invasion of Zendikar // Awakened Skyclave', 'zendikar', ['lib-0', 'lib-1'])
      for (const id of ['lib-0', 'lib-1']) expect(game.onBattlefield(1, id)?.rotation).toBe(90)
      expect(game.onBattlefield(1, 'lib-2')).toBeUndefined()
      const back = putBack(game, 'Invasion of Zendikar // Awakened Skyclave', 'skyclave')
      const view = game.view(back)
      expect(view.typeLine).toMatch(/Land/)
      expect(view.keywords).toEqual(expect.arrayContaining(['Vigilance', 'Haste']))
      expect(view).toMatchObject({ power: 4, toughness: 4 })
    })

    it('Invasion of Ulgrotha deals 3 damage to any other target and gains 3; Grandmother Ravi Sengir grows when an opponent\'s creature dies', () => {
      const game = siegeTable(cards)
      game.ok(game.cast(1, 'Invasion of Ulgrotha // Grandmother Ravi Sengir', 'ulgrotha'))
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
      expect(offered).not.toContain('"ulgrotha"')
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(23)
      const back = putBack(game, 'Invasion of Ulgrotha // Grandmother Ravi Sengir', 'ravi')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      game.trigger([{ type: 'creature-died', cardId: 'theirs', seatId: 2, controllerSeatId: 2, name: 'Grizzly Bears', typeLine: 'Creature — Bear' }])
      game.drain()
      expect(game.view(back).power).toBe(game.view({ ...back, plusOneCounters: 0 }).power + 1)
      expect(game.seats[0].lifeTotal).toBe(24)
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      game.trigger([{ type: 'creature-died', cardId: 'mine', seatId: 1, controllerSeatId: 1, name: 'Grizzly Bears', typeLine: 'Creature — Bear' }])
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("tf4a-transforming", () => {
  const activateLandAbility = __imp_0_activateLandAbility
  // TF4A: authored transforming double-faced cards (`faces`): each front and back face played on real cards.
  const NAMES = ['Sage of Ancient Lore // Werewolf of Ancient Hunger', 'Ulvenwald Captive // Ulvenwald Abomination',
    'Kessig Naturalist // Lord of the Ulvenwald', 'Ballista Watcher // Ballista Wielder', 'Chalice of Life // Chalice of Death',
    'Afflicted Deserter // Werewolf Ransacker', 'Skyclave Aerialist // Skyclave Invader', 'Concealing Curtains // Revealing Eye',
    'Ill-Tempered Loner // Howlpack Avenger', 'Brutal Cathar // Moonrage Brute', 'Ulrich of the Krallenhorde // Ulrich, Uncontested Alpha', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Lightning Bolt', 'Divination',
    'Breakneck Rider // Neck Breaker']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = makeTable(cards)
    // Resolves the stack; `answers` in order (a value, "a,b" for several, '' for none), else the first option.
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 60; guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => String(option.value ?? option.id ?? option.cardId))
          const next = queue.shift()
          if (choice.decision?.type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
          else game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
          continue
        }
        if (!game.state.stack.length) break
        game.resolve()
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length) drain(queue)
    }
    // An activated ability by index, with card, seat and second targets.
    const act = (cardId: string, index: number, targets: { card?: string, seat?: number, second?: string, hybrid?: string[] } = {}, seatId = 1) => {
      game.state.prioritySeatId = seatId
      return activateLandAbility(game.seats, game.state, seatId, cardId, index, targets.card, undefined, targets.seat,
        undefined, undefined, undefined, undefined, undefined, undefined, targets.second, undefined, undefined, undefined, targets.hybrid) as any
    }
    // The upkeep of a turn after one in which these players cast this many spells.
    const upkeep = (counts: Record<number, number>, answers: string[] = []) => {
      game.state.previousTurnSpellCastCountsBySeatId = counts
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      drain(answers)
    }
    const refill = () => { for (const seat of game.seats) seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }
    const hand = (seatId: number, names: string[]) => names.forEach((name, index) => game.put(seatId, name, `hand-${seatId}-${index}`, 'handCards'))
    const enters = (card: any) => { game.trigger([{ type: 'permanent-entered', cardId: card.id, seatId: 1, cardName: card.name, typeLine: card.type_line }]) }
    return { ...game, drain, act, upkeep, refill, hand, enters }
  }

  describe('authored transforming cards (TF4A)', () => {
    it('Sage of Ancient Lore counts your hand, draws on entering, and its back counts all hands', () => {
      const game = table()
      const sage = game.put(1, 'Sage of Ancient Lore // Werewolf of Ancient Hunger', 'sage')
      game.hand(1, ['Island', 'Island']); game.hand(2, ['Island', 'Island', 'Island'])
      expect(game.view(sage)).toMatchObject({ power: 2, toughness: 2 })
      game.enters(sage); game.drain()
      expect(game.view(sage)).toMatchObject({ power: 3, toughness: 3 })
      game.upkeep({ 1: 1 })
      expect(sage.isTransformed === true).toBe(false)
      game.upkeep({})
      expect(sage.isTransformed).toBe(true)
      expect(game.view(sage)).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(sage).keywords).toEqual(expect.arrayContaining(['Vigilance', 'Trample']))
      game.upkeep({ 2: 1, 1: 1 })
      expect(sage.isTransformed).toBe(true)
      game.upkeep({ 2: 2 })
      expect(sage.isTransformed).toBe(false)
    })

    it('Ulvenwald Captive taps for {G}, transforms for {5}{G}{G}, and Ulvenwald Abomination taps for {C}{C}', () => {
      const game = table()
      const captive = game.put(1, 'Ulvenwald Captive // Ulvenwald Abomination', 'captive')
      expect(game.view(captive).keywords).toContain('Defender')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.act('captive', 0).ok).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.green).toBe(1)
      // {5}{G}{G} can't be paid with one {G}.
      expect(game.act('captive', 1).ok).toBe(false)
      game.refill(); captive.rotation = 0
      expect(game.act('captive', 1).ok).toBe(true)
      game.drain()
      expect(captive.isTransformed).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.act('captive', 0).ok).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters).toMatchObject({ colorless: 2, green: 0 })
    })

    it('Kessig Naturalist adds {R} or {G} that persists when it attacks; Lord of the Ulvenwald pumps other Wolves and Werewolves', () => {
      const game = table()
      const naturalist = game.put(1, 'Kessig Naturalist // Lord of the Ulvenwald', 'naturalist')
      const rider = game.put(1, 'Breakneck Rider // Neck Breaker', 'rider')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      attack(game, 'naturalist')
      game.drain(['G'])
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.view(rider)).toMatchObject({ power: 3, toughness: 3 })
      naturalist.isTransformed = true
      expect(game.view(rider)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(bears)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(naturalist)).toMatchObject({ power: 3, toughness: 3 })
    })

    it('Ballista Watcher pings for {2}{R},{T}; Ballista Wielder pings without tapping and the creature can\'t block', () => {
      const game = table()
      const watcher = game.put(1, 'Ballista Watcher // Ballista Wielder', 'watcher')
      const giant = game.put(2, 'Hill Giant', 'giant')
      expect(game.act('watcher', 0, { seat: 2 }).ok).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      // Tapped: the front face's ability needs {T}.
      expect(game.act('watcher', 0, { seat: 2 }).ok).toBe(false)
      watcher.isTransformed = true
      expect(game.act('watcher', 0, { card: 'giant' }).ok).toBe(true)
      game.drain()
      expect(giant.damageMarked).toBe(1)
      expect(game.view(giant).keywords).toContain("Can't block")
      expect(game.act('watcher', 0, { seat: 2 }).ok).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('Chalice of Life gains 1 life and transforms only at 10 more than your starting life; Chalice of Death drains 5', () => {
      const game = table()
      const chalice = game.put(1, 'Chalice of Life // Chalice of Death', 'chalice')
      game.seats[0].startingLifeTotal = 20
      game.seats[0].lifeTotal = 28
      expect(game.act('chalice', 0).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(29)
      expect(chalice.isTransformed === true).toBe(false)
      chalice.rotation = 0
      expect(game.act('chalice', 0).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(30)
      expect(chalice.isTransformed).toBe(true)
      chalice.rotation = 0
      expect(game.act('chalice', 0, { seat: 2 }).ok).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)
    })

    it('Werewolf Ransacker may destroy an artifact as it transforms and deals 3 damage to its controller', () => {
      const game = table()
      const deserter = game.put(1, 'Afflicted Deserter // Werewolf Ransacker', 'deserter')
      game.put(2, 'Sol Ring', 'ring')
      game.upkeep({ 1: 1 })
      expect(deserter.isTransformed === true).toBe(false)
      game.upkeep({}, ['ring', 'no'])
      expect(deserter.isTransformed).toBe(true)
      expect(game.onBattlefield(2, 'ring')).toBeDefined()
      expect(game.seats[1].lifeTotal).toBe(20)
      game.upkeep({ 2: 2 })
      expect(deserter.isTransformed).toBe(false)
      game.upkeep({}, ['ring', 'yes'])
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(17)
    })

    it('Skyclave Aerialist transforms as a sorcery; Skyclave Invader puts a land onto the battlefield or the card into your hand', () => {
      const game = table()
      const aerialist = game.put(1, 'Skyclave Aerialist // Skyclave Invader', 'aerialist')
      game.seats[0].mainDeck = [game.put(1, 'Forest', 'top', 'exileCards')]; game.seats[0].exileCards = []
      game.state.stack.push({ id: 'busy', kind: 'spell', controllerSeatId: 2, sourceCardId: 'x' })
      expect(game.act('aerialist', 0, { hybrid: ['green'] }).ok).toBe(false)
      game.state.stack = []
      const done = game.act('aerialist', 0, { hybrid: ['life'] })
      expect(done.ok, done.error).toBe(true)
      game.drain(['top'])
      expect(aerialist.isTransformed).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.onBattlefield(1, 'top')).toBeDefined()
      aerialist.isTransformed = false
      game.seats[0].mainDeck = [game.put(1, 'Lightning Bolt', 'bolt', 'exileCards')]; game.seats[0].exileCards = []
      game.refill()
      expect(game.act('aerialist', 0, { hybrid: ['green'] }).ok).toBe(true)
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toContain('bolt')
    })

    it('Revealing Eye makes the opponent discard the chosen nonland card and draw, or nothing if none is chosen', () => {
      const game = table()
      const curtains = game.put(1, 'Concealing Curtains // Revealing Eye', 'curtains')
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards'); game.put(2, 'Island', 'land', 'handCards')
      expect(game.act('curtains', 0).ok).toBe(true)
      game.drain(['2', ''])
      expect(curtains.isTransformed).toBe(true)
      expect(game.view(curtains).keywords).toContain('Menace')
      expect(game.ids(game.seats[1].handCards)).toEqual(['bolt', 'land'])
      curtains.isTransformed = false
      expect(game.act('curtains', 0, {}).ok).toBe(true)
      game.drain(['2', 'bolt'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bolt'])
      expect(game.seats[1].handCards).toHaveLength(2)
    })

    it('Ill-Tempered Loner redirects damage it is dealt; Howlpack Avenger, damage to any permanent you control', () => {
      const game = table()
      const loner = game.put(1, 'Ill-Tempered Loner // Howlpack Avenger', 'loner')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      // The Loner doesn't trigger on another creature's damage.
      expect(game.state.stack).toHaveLength(0)
      expect(game.act('loner', 0).ok).toBe(true)
      game.drain()
      expect(game.view(loner)).toMatchObject({ power: 5 })
      loner.plusOneCounters = 1
      expect(game.cast(2, 'Lightning Bolt', 'bolt2', { targetCardId: 'loner' }).ok).toBe(true)
      game.resolve()
      expect(game.state.stack.map((item: any) => item.sourceCardId)).toEqual(['loner'])
      game.state.stack = []; game.state.pendingKeywordChoice = null
      loner.isTransformed = true; loner.damageMarked = 0
      game.put(1, 'Hill Giant', 'giant')
      expect(game.cast(2, 'Lightning Bolt', 'bolt3', { targetCardId: 'giant' }).ok).toBe(true)
      game.resolve()
      expect(game.state.stack.map((item: any) => item.sourceCardId)).toEqual(['loner'])
      game.state.stack = []; game.state.pendingKeywordChoice = null
      // An opponent's permanent being dealt damage doesn't trigger it.
      game.put(2, 'Hill Giant', 'their-giant')
      expect(game.cast(2, 'Lightning Bolt', 'bolt4', { targetCardId: 'their-giant' }).ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
    })

    it('Brutal Cathar exiles an opponent\'s creature as it enters or transforms into it, until it leaves; Moonrage Brute has first strike', () => {
      const game = table()
      const cathar = game.put(1, 'Brutal Cathar // Moonrage Brute', 'cathar')
      game.put(2, 'Hill Giant', 'giant')
      game.enters(cathar); game.drain(['giant'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      cathar.isTransformed = true
      expect(game.view(cathar).keywords).toEqual(expect.arrayContaining(['First strike']))
      // Transforming into Moonrage Brute doesn't trigger; the exile lasts.
      game.trigger([{ type: 'permanent-transformed', cardId: 'cathar', seatId: 1, cardName: cathar.name }])
      expect(game.state.stack).toHaveLength(0)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      game.put(2, 'Grizzly Bears', 'bears')
      cathar.isTransformed = false
      game.trigger([{ type: 'permanent-transformed', cardId: 'cathar', seatId: 1, cardName: cathar.name }])
      game.drain(['bears'])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
    })

    it('Ulrich pumps a target as it enters; Ulrich, Uncontested Alpha may fight a non-Werewolf creature you don\'t control', () => {
      const game = table()
      const ulrich = game.put(1, 'Ulrich of the Krallenhorde // Ulrich, Uncontested Alpha', 'ulrich')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.enters(ulrich); game.drain(['bears'])
      expect(game.view(bears)).toMatchObject({ power: 6, toughness: 6 })
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.upkeep({}, ['giant', 'yes'])
      expect(ulrich.isTransformed).toBe(true)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
      expect(giant).toBeDefined()
      // A Werewolf isn't a legal target of the fight.
      game.put(2, 'Breakneck Rider // Neck Breaker', 'rider')
      game.upkeep({ 1: 2 })
      expect(ulrich.isTransformed).toBe(false)
      game.state.stack = []
      game.upkeep({})
      expect(ulrich.isTransformed).toBe(true)
      expect(game.onBattlefield(2, 'rider')).toBeDefined()
    })
  })
})
