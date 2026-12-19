// Consolidated test suite (20 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it, afterEach, vi } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects, getPlayerStatics } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { attachAuraToPlayer } from '../server/engine/auras.mjs'
import { declareAttacker, declareBlocker, advanceCombatStep } from '../server/combat-rules.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { advance, attack, ready, attackAs, dealCombatDamage, finishBlocks, block, drain as __imp_drain_2, offered } from './support/combat-table'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { castSpell as __imp_castSpell_1 } from '../server/rules-casting.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { table as makeTable } from './support/c3-table'
import { drainWithInspection as drain } from './support/table-helpers'

describe("o21j-artifact-taxes", () => {
  // O21J: Haunting Wind, Artifact Possession (`abilityActivated` `withoutTapCost`: the event's hasTapCost).
  const NAMES = ['Haunting Wind', 'Artifact Possession', 'Sol Ring', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const life = (game: any, seat: number) => game.seats[seat - 1].lifeTotal
  const use = (game: any, id: string) => {
    const result = game.activate(id, { index: 0 }); expect(result.ok, result.error).toBe(true)
    game.drain()
  }
  // The activation event the engine sends for an ability (rules-stack.mjs), with or without {T} in its cost.
  const activation = (game: any, id: string, hasTapCost: boolean, seatId = 1) => {
    game.trigger([{ type: 'activated-ability-activated', cardId: id, sourceCardId: id, seatId, sourceControllerSeatId: seatId, isManaAbility: false, isLoyaltyAbility: false, hasTapCost, stackObjectId: `act-${id}` }])
    game.drain()
  }

  describe('O21J Haunting Wind', () => {
    it('deals 1 damage to an artifact\'s controller when it becomes tapped, whoever controls the Wind', () => {
      const game = fresh(); game.put(2, 'Haunting Wind', 'wind'); game.put(1, 'Sol Ring', 'ring')
      use(game, 'ring')
      expect(life(game, 1)).toBe(19)
      expect(life(game, 2)).toBe(20)
    })
    it('deals 1 damage when an artifact\'s ability without {T} in its cost is activated, not with {T} and not for a creature', () => {
      const game = fresh(); game.put(2, 'Haunting Wind', 'wind'); game.put(1, 'Sol Ring', 'ring')
      activation(game, 'ring', false)
      expect(life(game, 1)).toBe(19)
      expect(life(game, 2)).toBe(20)
      const tapped = fresh(); tapped.put(2, 'Haunting Wind', 'wind'); tapped.put(1, 'Sol Ring', 'ring')
      activation(tapped, 'ring', true)
      expect(life(tapped, 1)).toBe(20)
      const none = fresh(); none.put(2, 'Haunting Wind', 'wind'); none.put(1, 'Grizzly Bears', 'bears')
      activation(none, 'bears', false)
      expect(life(none, 1)).toBe(20)
    })
    it('does not deal the activation damage for an ability with {T} in its cost on top of the tap damage', () => {
      const game = fresh(); game.put(1, 'Haunting Wind', 'wind'); game.put(1, 'Sol Ring', 'ring')
      use(game, 'ring')
      expect(life(game, 1)).toBe(19)
      expect(life(game, 2)).toBe(20)
    })
  })

  describe('O21J Artifact Possession', () => {
    it('only the enchanted artifact: 2 damage when it becomes tapped', () => {
      const game = fresh(); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Sol Ring', 'other')
      const cast = game.cast('Artifact Possession', { targetCardId: 'ring' }); expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain()
      expect(game.find('Artifact Possession-spell').attachedToCardId).toBe('ring')
      use(game, 'other')
      expect(life(game, 1)).toBe(20)
      use(game, 'ring')
      expect(life(game, 1)).toBe(18)
    })
    it('can only enchant an artifact', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Artifact Possession', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('2 damage when an ability of the enchanted artifact without {T} is activated, none for another artifact or with {T}', () => {
      const game = fresh(); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Sol Ring', 'other')
      const cast = game.cast('Artifact Possession', { targetCardId: 'ring' }); expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain()
      activation(game, 'other', false)
      expect(life(game, 1)).toBe(20)
      activation(game, 'ring', true)
      expect(life(game, 1)).toBe(20)
      activation(game, 'ring', false)
      expect(life(game, 1)).toBe(18)
    })
  })

  describe('RV36S: the damage goes to the artifact controller, not the player who activated', () => {
    const byOther = (game: any, id: string) => {
      game.trigger([{ type: 'activated-ability-activated', cardId: id, sourceCardId: id, seatId: 2, sourceControllerSeatId: 1, isManaAbility: false, isLoyaltyAbility: false, hasTapCost: false, stackObjectId: `act-${id}` }])
      game.drain()
    }
    it('Haunting Wind: an opponent activating the ability of your artifact damages you', () => {
      const game = fresh(); game.put(2, 'Haunting Wind', 'wind'); game.put(1, 'Sol Ring', 'ring')
      byOther(game, 'ring')
      expect(life(game, 1)).toBe(19)
      expect(life(game, 2)).toBe(20)
    })
    it('Artifact Possession: the same for the enchanted artifact', () => {
      const game = fresh(); game.put(1, 'Sol Ring', 'ring')
      const cast = game.cast('Artifact Possession', { targetCardId: 'ring' }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      byOther(game, 'ring')
      expect(life(game, 1)).toBe(18)
      expect(life(game, 2)).toBe(20)
    })
  })
})

describe("o21k-entering-comparisons", () => {
  // O21K: Sharp-Eyed Rookie.
  const NAMES = ['Sharp-Eyed Rookie', 'Grizzly Bears', 'Hill Giant', 'Wall of Stone', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const setup = () => { const game = fresh(); game.put(1, 'Sharp-Eyed Rookie', 'rookie'); return game }
  const counters = (game: any) => game.find('rookie').plusOneCounters ?? 0
  const clues = (game: any) => game.tokens(1, 'Clue').length

  describe('O21K Sharp-Eyed Rookie', () => {
    it('a creature with greater power puts a +1/+1 counter on it and investigates', () => {
      const game = setup(); game.enter('Hill Giant', 'giant'); game.drain()
      expect(counters(game)).toBe(1)
      expect(clues(game)).toBe(1)
    })
    it('a creature with greater toughness but lesser power counts too', () => {
      const game = setup(); game.enter('Wall of Stone', 'wall'); game.drain()
      expect(counters(game)).toBe(1)
      expect(clues(game)).toBe(1)
    })
    it('an equal creature, and an opponent\'s creature, do nothing; the bigger Rookie then needs more', () => {
      const game = setup(); game.enter('Grizzly Bears', 'bears'); game.drain()
      game.enter('Hill Giant', 'theirs', 2); game.drain()
      expect(counters(game)).toBe(0)
      expect(clues(game)).toBe(0)
      game.enter('Hill Giant', 'giant'); game.drain()
      expect(counters(game)).toBe(1)
      game.enter('Hill Giant', 'giant2'); game.drain() // the Rookie is a 3/3 now
      expect(counters(game)).toBe(1)
      expect(clues(game)).toBe(1)
    })
    it('checks again on resolution: the Rookie became bigger than the creature while the trigger was on the stack', () => {
      const game = setup(); game.enter('Hill Giant', 'giant')
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.find('rookie').plusOneCounters = 3 // a 5/5 now
      game.drain()
      expect(counters(game)).toBe(3)
      expect(clues(game)).toBe(0)
    })
    it('does not trigger when it is a bigger Rookie to begin with', () => {
      const game = setup(); game.find('rookie').plusOneCounters = 3
      game.enter('Hill Giant', 'giant')
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("o21l-destroy-spells", () => {
  // O21L: Come Back Wrong, Poison the Cup (foretell {1}{B}: foretold, scry 2).
  const NAMES = ['Come Back Wrong', 'Poison the Cup', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES); cards.get('Poison the Cup').keywordCosts = { Foretell: { generic: 1, black: 1 } } })
  const fresh = () => familyTable(cards) as any
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  describe('O21L Come Back Wrong', () => {
    it('destroys the creature and returns it under your control, to be sacrificed at your next end step', () => {
      const game = fresh(); game.put(2, 'Hill Giant', 'giant')
      game.run('Come Back Wrong', { targetCardId: 'giant' })
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('giant')
      game.step('postcombatMain'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('giant')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('a token is simply destroyed, and an indestructible creature stays where it is', () => {
      const token = fresh(); token.put(2, 'Grizzly Bears', 'tok').isToken = true
      token.run('Come Back Wrong', { targetCardId: 'tok' })
      expect(token.zone(1, 'battlefieldCards')).not.toContain('tok')
      expect(token.zone(2, 'battlefieldCards')).not.toContain('tok')
      const tough = fresh(); const giant = tough.put(2, 'Hill Giant', 'giant'); giant.keywords = [...(giant.keywords ?? []), 'Indestructible']
      tough.run('Come Back Wrong', { targetCardId: 'giant' })
      expect(tough.zone(2, 'battlefieldCards')).toContain('giant')
      expect(tough.zone(1, 'battlefieldCards')).not.toContain('giant')
    })
  })

  describe('O21L Poison the Cup', () => {
    const scrying = (game: any) => game.seats.some((seat: any) => seat.pendingInspection)
    it('destroys target creature; no scry when cast from the hand for {1}{B}{B}', () => {
      const game = fresh(); game.put(2, 'Hill Giant', 'giant')
      pool(game, { black: 1, colorless: 1 })
      expect(game.castRaw(1, 'Poison the Cup', 'cup-short', { targetCardId: 'giant' }, {}).ok).toBe(false)
      pool(game, { black: 2, colorless: 1 })
      const cast = game.castRaw(1, 'Poison the Cup', 'cup', { targetCardId: 'giant' }, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(scrying(game)).toBe(false)
    })
    it('is foretold for {2} and cast from exile for {1}{B}: destroys the creature and scries 2', () => {
      const game = fresh(); game.put(2, 'Hill Giant', 'giant')
      const card = game.put(1, 'Poison the Cup', 'cup', 'handCards')
      pool(game, { colorless: 1 })
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'foretell').ok).toBe(false)
      pool(game, { colorless: 2 })
      const foretold = activateKeywordAbility(game.seats, game.state, 1, card.id, 'foretell'); expect(foretold.ok, foretold.error).toBe(true)
      const exiled = game.seats[0].exileCards.find((item: any) => item.id === 'cup')
      expect(exiled).toBeTruthy()
      Object.assign(exiled, { foretoldTurnNumber: 1 })
      pool(game, { black: 1, colorless: 1 })
      game.state.prioritySeatId = 1
      const cast: any = castSpell(game.seats, game.state, 1, exiled.id, getCardSpellDefinition(exiled), { targetCardId: 'giant' }, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.resolve()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(scrying(game)).toBe(true)
    })
  })
})

describe("o21m-auras", () => {
  // O21M: Song of the Dryads.
  const NAMES = ['Song of the Dryads', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const typeLine = (game: any, id: string) => game.view(game.find(id)).typeLine ?? game.view(game.find(id)).type_line

  describe('O21M Song of the Dryads', () => {
    it('makes the enchanted permanent a colorless Forest land that has lost everything else', () => {
      const game = fresh(); game.put(2, 'Hill Giant', 'giant')
      game.run('Song of the Dryads', { targetCardId: 'giant' })
      expect(game.find('Song of the Dryads-spell').attachedToCardId).toBe('giant')
      const view = game.view(game.find('giant'))
      expect(typeLine(game, 'giant')).toMatch(/Land/)
      expect(typeLine(game, 'giant')).toMatch(/Forest/)
      expect(typeLine(game, 'giant')).not.toMatch(/Creature/)
      expect(view.colors).toEqual([])
      expect(game.seats[1].battlefieldCards.some((card: any) => card.id === 'giant')).toBe(true)
    })
    it('can enchant any permanent, and the land taps for {G}', () => {
      const game = fresh(); game.put(1, 'Island', 'island')
      game.run('Song of the Dryads', { targetCardId: 'island' })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(typeLine(game, 'island')).toMatch(/Forest/)
      expect(typeLine(game, 'island')).not.toMatch(/Island/)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const tapped: any = tapBasicLandForMana(game.seats, game.state, 1, 'island')
      expect(tapped.ok, tapped.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, blue: 0 })
    })
  })
})

describe("o22c-maddening-hex", () => {
  // O22C: Maddening Hex (a three-seat table: the Aura moves to the other opponent).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Maddening Hex', 'Grizzly Bears', 'Lightning Bolt', 'Island']) })
  const table = () => {
    const game = familyTable(cards) as any
    game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3' })
    game.put(1, 'Maddening Hex', 'hex')
    attachAuraToPlayer(game.find('hex'), 2)
    return game
  }
  const cast = (game: any, name: string, id: string, seatId: number) => {
    game.put(seatId, name, id, 'handCards')
    game.state.prioritySeatId = seatId
    game.state.activeSeatId = seatId
    const result = game.castRaw(seatId, name, id, name === 'Lightning Bolt' ? { targetSeatId: 1 } : {})
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain()
  }

  describe('O22C Maddening Hex', () => {
    it('a noncreature spell by the enchanted player: d6 damage to them, then the Aura goes to the other opponent', () => {
      const game = table()
      const before = game.seats[1].lifeTotal
      cast(game, 'Lightning Bolt', 'bolt', 2)
      const lost = before - game.seats[1].lifeTotal
      expect(lost).toBeGreaterThanOrEqual(1)
      expect(lost).toBeLessThanOrEqual(6)
      expect(game.find('hex').attachedToSeatId).toBe(3)
    })
    it('a creature spell does nothing', () => {
      const game = table()
      const before = game.seats[1].lifeTotal
      cast(game, 'Grizzly Bears', 'bears', 2)
      expect(game.seats[1].lifeTotal).toBe(before)
      expect(game.find('hex').attachedToSeatId).toBe(2)
    })
    it('with no other opponent it stays', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Maddening Hex', 'hex')
      attachAuraToPlayer(game.find('hex'), 2)
      cast(game, 'Lightning Bolt', 'bolt', 2)
      expect(game.find('hex').attachedToSeatId).toBe(2)
    })
  })
})

describe("o23a-unattach-equipment", () => {
  // O23A: Disarm, Fulgent Distraction.
  const NAMES = ['Disarm', 'Fulgent Distraction', 'Grizzly Bears', 'Short Sword', 'Island', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function attach(game: any, equipmentId: string, creatureId: string, seat: number) {
    const equipment = game.put(seat, 'Short Sword', equipmentId)
    equipment.attachedToCardId = creatureId
    return equipment
  }

  describe('O23A Disarm', () => {
    it('unattaches every Equipment of any player from the target creature, leaving other creatures equipped', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'other')
      attach(game, 'mine', 'bears', 1); attach(game, 'theirs', 'bears', 2); attach(game, 'elsewhere', 'other', 2)
      game.run('Disarm', { targetCardId: 'bears' })
      expect(game.find('mine').attachedToCardId).toBeUndefined()
      expect(game.find('theirs').attachedToCardId).toBeUndefined()
      expect(game.find('elsewhere').attachedToCardId).toBe('other')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
    it('cannot target a noncreature permanent', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'island')
      expect(game.cast('Disarm', { targetCardId: 'island' }).ok).toBe(false)
    })
  })

  describe('O23A Fulgent Distraction', () => {
    it('taps both creatures and unattaches Equipment from both', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Grizzly Bears', 'b'); game.put(2, 'Grizzly Bears', 'c')
      attach(game, 'e1', 'a', 2); attach(game, 'e2', 'b', 1); attach(game, 'e3', 'c', 2)
      game.run('Fulgent Distraction', { targetCardIds: ['a', 'b'] })
      expect(game.find('a').rotation).toBe(90)
      expect(game.find('b').rotation).toBe(90)
      expect(game.find('c').rotation).not.toBe(90)
      expect(game.find('e1').attachedToCardId).toBeUndefined()
      expect(game.find('e2').attachedToCardId).toBeUndefined()
      expect(game.find('e3').attachedToCardId).toBe('c')
    })
    it('still does what it can when one target became illegal (608.2b)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Grizzly Bears', 'b')
      attach(game, 'e1', 'a', 2); attach(game, 'e2', 'b', 2)
      const cast = game.cast('Fulgent Distraction', { targetCardIds: ['a', 'b'] })
      expect(cast.ok).toBe(true)
      game.trigger(cast.events ?? [])
      game.kill('b')
      game.drain()
      expect(game.find('a').rotation).toBe(90)
      expect(game.find('e1').attachedToCardId).toBeUndefined()
    })
  })
})

describe("o23b-total-power-sacrifice", () => {
  // O23B: Destined Confrontation, Slaughter the Strong (a choice limited by total power).
  const NAMES = ['Destined Confrontation', 'Slaughter the Strong', 'Grizzly Bears', 'Serra Angel', 'Llanowar Elves', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O23B Slaughter the Strong / Destined Confrontation', () => {
    it('each player keeps the creatures they chose; every other creature is sacrificed', () => {
      for (const name of ['Slaughter the Strong', 'Destined Confrontation']) {
        const game = familyTable(cards) as any
        game.put(1, 'Grizzly Bears', 'mineA'); game.put(1, 'Serra Angel', 'mineB'); game.put(1, 'Llanowar Elves', 'mineC')
        game.put(2, 'Grizzly Bears', 'theirsA'); game.put(2, 'Grizzly Bears', 'theirsB'); game.put(2, 'Island', 'land')
        // Seat 1 keeps the Bears and Elves (power 3), seat 2 keeps one Bears.
        game.run(name, {}, {}, [['mineA', 'mineC'], ['theirsA']])
        expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['mineA', 'mineC'])
        expect(game.zone(1, 'graveyardCards')).toContain('mineB')
        expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['land', 'theirsA'])
        expect(game.zone(2, 'graveyardCards')).toContain('theirsB')
      }
    })
    it('refuses a choice whose total power is over 4 (Bears 2 + Serra Angel 4)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel')
      game.cast('Slaughter the Strong')
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice.decision.maxTotalPower).toBe(4)
      const refused: any = (resolvePendingKeywordChoice as any)(game.seats, game.state, choice.chooserSeatId, { values: ['bears', 'angel'], cardIds: ['bears', 'angel'] })
      expect(refused.ok).toBe(false)
      const allowed = game.answer(choice.chooserSeatId, { values: ['angel'], cardIds: ['angel'] })
      expect(allowed.ok).toBe(true)
    })
    it('a player may keep none, and a board without creatures does nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'island'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Destined Confrontation', {}, {}, [[]])
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('island')
    })
  })
})

describe("o23c-enter-as-sized-creature", () => {
  // O23C: Primal Plasma, Corrupted Shapeshifter (an entry choice sets base size and a keyword).
  const NAMES = ['Primal Plasma', 'Corrupted Shapeshifter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const stats = (game: any, id = 'it') => { const view = game.view(game.find(id)); return [view.power, view.toughness, view.keywords.filter((k: string) => /^(Flying|Defender|Vigilance)$/.test(k)).sort().join(',')] }

  describe('O23C Primal Plasma', () => {
    for (const [choice, expected] of [['Three by three', [3, 3, '']], ['Two by two with flying', [2, 2, 'Flying']], ['One by six with defender', [1, 6, 'Defender']]] as const) {
      it(`becomes the choice "${choice}" as it enters`, () => {
        const game = familyTable(cards) as any
        game.run('Primal Plasma', {}, {}, [choice]);
        const id = game.zone(1, 'battlefieldCards')[0]
        expect(stats(game, id)).toEqual(expected)
      })
    }
  })

  describe('O23C Corrupted Shapeshifter', () => {
    for (const [choice, expected] of [['Three by three with flying', [3, 3, 'Flying']], ['Two by five with vigilance', [2, 5, 'Vigilance']], ['Zero by twelve with defender', [0, 12, 'Defender']]] as const) {
      it(`becomes ${choice} and stays colorless`, () => {
        const game = familyTable(cards) as any
        game.run('Corrupted Shapeshifter', {}, {}, [choice])
        const id = game.zone(1, 'battlefieldCards')[0]
        expect(stats(game, id)).toEqual(expected)
        expect(game.view(game.find(id)).colors).toEqual([])
      })
    }
  })
})

describe("o23d-restricted-targets", () => {
  // O23D: Wurmweaver Coil, Thraben Exorcism.
  const NAMES = ['Wurmweaver Coil', 'Thraben Exorcism', 'Llanowar Elves', 'Grizzly Bears', 'Dennick, Pious Apprentice // Dennick, Pious Apparition', 'Spectral Sailor', 'Pacifism', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O23D Wurmweaver Coil', () => {
    it('enchants a green creature (+6/+6) and can be sacrificed for a 6/6 green Wurm', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Llanowar Elves', 'elf')
      game.run('Wurmweaver Coil', { targetCardId: 'elf' })
      expect(game.view(game.find('elf')).power).toBe(7)
      const coil = game.zone(1, 'battlefieldCards').find((id: string) => id !== 'elf')
      game.act(coil)
      expect(game.zone(1, 'graveyardCards')).toContain(coil)
      expect(game.view(game.find('elf')).power).toBe(1)
      const wurm = game.zone(1, 'battlefieldCards').map((id: string) => game.find(id)).find((card: any) => card.name === 'Wurm')
      expect(game.view(wurm)).toMatchObject({ power: 6, toughness: 6, colors: ['G'] })
    })
    it('cannot enchant a creature that is not green', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Wurmweaver Coil', { targetCardId: 'bears' }).ok).toBe(true)
      // Grizzly Bears is green too: use a blue creature for the refusal.
      const other = familyTable(cards) as any
      other.put(2, 'Spectral Sailor', 'sailor')
      expect(other.cast('Wurmweaver Coil', { targetCardId: 'sailor' }).ok).toBe(false)
    })
  })

  describe('O23D Thraben Exorcism', () => {
    it('exiles a Spirit, a creature with disturb or an enchantment', () => {
      for (const [card, id] of [['Spectral Sailor', 'spirit'], ['Dennick, Pious Apprentice // Dennick, Pious Apparition', 'disturb'], ['Pacifism', 'ench']]) {
        const game = familyTable(cards) as any
        game.put(2, card, id)
        game.run('Thraben Exorcism', { targetCardId: id })
        expect(game.zone(2, 'exileCards'), card).toContain(id)
      }
    })
    it('cannot target another creature or a land', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Forest', 'forest')
      expect(game.cast('Thraben Exorcism', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Thraben Exorcism', { targetCardId: 'forest' }).ok).toBe(false)
    })
  })
})

describe("o23e-licids", () => {
  // O23E: the Licids.
  const LICIDS = [
    ['Calming Licid', 1, 1], ['Convulsing Licid', 1, 1], ['Corrupting Licid', 1, 1], ['Enraging Licid', 1, 1], ['Gliding Licid', 1, 1], ['Leeching Licid', 1, 1],
    ['Nurturing Licid', 1, 1], ['Tempting Licid', 1, 1], ['Transmogrifying Licid', 1, 1], ['Dominating Licid', 3, 1], ['Quickening Licid', 2, 1], ['Stinging Licid', 2, 1],
  ] as const
  const NAMES = [...LICIDS.map(([name]) => name), 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const poolTotal = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number
  const poolSize = (game: any) => Object.keys(game.seats[0].manaCounters).length * 20
  const typeLine = (game: any, id: string) => game.view(game.find(id)).type_line ?? game.view(game.find(id)).typeLine
  const canAttack = (game: any, id: string, seatId: number) => {
    advance(game, 'beginningOfCombat', seatId)
    game.state.attackers = []
    return (declareAttacker as any)(game.seats, game.state, seatId, id, seatId === 1 ? 2 : 1).ok
  }

  describe('O23E the Licid mechanism (Calming Licid)', () => {
    it('becomes an Aura attached to the target creature (its {W}, {T} paid) and gives its effect', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Calming Licid', 'licid'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('licid', { index: 0, targetCardId: 'bears' })
      expect(typeLine(game, 'licid')).toMatch(/Enchantment/)
      expect(typeLine(game, 'licid')).toMatch(/Aura/)
      expect(typeLine(game, 'licid')).not.toMatch(/Creature/)
      expect(game.find('licid').attachedToCardId).toBe('bears')
      expect(game.find('licid').rotation).toBe(90)
      expect(canAttack(game, 'bears', 2)).toBe(false)
    })
    it('can\'t use its first ability again while it is an Aura; paying {W} ends the effect', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Calming Licid', 'licid'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'mine')
      game.act('licid', { index: 0, targetCardId: 'bears' })
      game.find('licid').rotation = 0
      expect(game.activate('licid', { index: 0, targetCardId: 'mine' }).ok).toBe(false)
      game.act('licid', { index: 1 })
      expect(typeLine(game, 'licid')).toMatch(/Creature/)
      expect(typeLine(game, 'licid')).not.toMatch(/Aura/)
      expect(game.find('licid').attachedToCardId).toBeUndefined()
      expect(canAttack(game, 'bears', 2)).toBe(true)
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      // It can be used again as a creature.
      game.act('licid', { index: 0, targetCardId: 'mine' })
      expect(game.find('licid').attachedToCardId).toBe('mine')
    })
    it('can\'t end the effect while it is a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Calming Licid', 'licid')
      expect(game.activate('licid', { index: 1 }).ok).toBe(false)
    })
    it('goes to the graveyard as an Aura when the enchanted creature leaves the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Calming Licid', 'licid'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('licid', { index: 0, targetCardId: 'bears' })
      game.kill('bears'); game.drain(); (performStateBasedActions as any)(game.seats, game.state)
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('licid')
    })
  })

  const enchant = (game: any, name: string, host = 'bears', hostName = 'Grizzly Bears', hostSeat = 2) => {
    game.put(1, name, 'licid'); game.put(hostSeat, hostName, host)
    game.act('licid', { index: 0, targetCardId: host })
    return game.view(game.find(host))
  }

  describe('O23E what each Licid gives the enchanted creature', () => {
    it('Convulsing Licid: the enchanted creature can\'t block', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'atk'); game.put(2, 'Grizzly Bears', 'blocker'); game.put(2, 'Grizzly Bears', 'other')
      game.put(1, 'Convulsing Licid', 'licid')
      game.act('licid', { index: 0, targetCardId: 'blocker' })
      ready(game, 'atk')
      attack(game, 'atk')
      expect((declareBlocker as any)(game.seats, game.state, 2, 'blocker', 'atk').ok).toBe(false)
      expect((declareBlocker as any)(game.seats, game.state, 2, 'other', 'atk').ok).toBe(true)
    })
    for (const [name, keyword] of [['Corrupting Licid', 'Fear'], ['Enraging Licid', 'Haste'], ['Gliding Licid', 'Flying'], ['Quickening Licid', 'First Strike'],
      ['Tempting Licid', 'All creatures able to block it do so']] as const) {
      it(`${name}: the enchanted creature has ${keyword}, and loses it when the effect ends`, () => {
        const game = familyTable(cards) as any
        expect(enchant(game, name).keywords).toContain(keyword)
        game.act('licid', { index: 1 })
        expect(game.view(game.find('bears')).keywords).not.toContain(keyword)
      })
    }
    it('Transmogrifying Licid: +1/+1 and an artifact in addition', () => {
      const game = familyTable(cards) as any
      const view = enchant(game, 'Transmogrifying Licid')
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.type_line ?? view.typeLine).toMatch(/Artifact/)
    })
    it('Dominating Licid: you control the enchanted creature until the effect ends', () => {
      const game = familyTable(cards) as any
      enchant(game, 'Dominating Licid')
      expect(game.seatOf('bears')).toBe(1)
      game.act('licid', { index: 1 })
      expect(game.seatOf('bears')).toBe(2)
    })
    it('Leeching Licid: damages the enchanted creature\'s controller at their upkeep only', () => {
      const game = familyTable(cards) as any
      enchant(game, 'Leeching Licid')
      const life = game.seats[1].lifeTotal
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }]); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }]); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 1)
    })
    it('Stinging Licid: 2 damage to the controller whenever the enchanted creature becomes tapped', () => {
      const game = familyTable(cards) as any
      enchant(game, 'Stinging Licid')
      const life = game.seats[1].lifeTotal
      game.find('bears').rotation = 90
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'bears', seatId: 2 }]); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
    it('Nurturing Licid: {G} regenerates the enchanted creature', () => {
      const game = familyTable(cards) as any
      enchant(game, 'Nurturing Licid')
      game.act('licid', { index: 2 })
      game.kill('bears'); game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).not.toContain('bears')
    })
  })

  describe('O23E every Licid: the activation cost is paid, it becomes an Aura attached to the target, and ending the effect costs one mana', () => {
    for (const [name, becomeCost] of LICIDS) {
      it(name, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'licid'); game.put(2, 'Grizzly Bears', 'bears')
        game.act('licid', { index: 0, targetCardId: 'bears' })
        expect(poolTotal(game)).toBe(poolSize(game) - becomeCost)
        expect(game.find('licid').rotation).toBe(90)
        expect(game.find('licid').attachedToCardId).toBe('bears')
        expect(typeLine(game, 'licid')).toMatch(/^Enchantment — Aura$/)
        expect(game.activate('licid', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
        const before = poolSize(game)
        game.act('licid', { index: 1 })
        expect(game.find('licid').attachedToCardId).toBeUndefined()
        expect(typeLine(game, 'licid')).toMatch(/Creature/)
        // Ending the effect cost one mana ({U} for Dominating Licid).
        expect(poolTotal(game)).toBe(before - 1)
      })
    }
  })
})

describe("o23f-dice-replacement", () => {
  // O23F: Wyll, Blade of Frontiers and Pixie Guide: roll one more die per static and ignore the lowest.
  const NAMES = ['Wyll, Blade of Frontiers', 'Pixie Guide', 'Attempted Murder', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })

  // The d6 rolls the next dice get: 0 is a 1, 0.99 a 6.
  const dice = (...values: number[]) => {
    const queue = [...values]
    vi.spyOn(Math, 'random').mockImplementation(() => queue.shift() ?? 0)
  }
  // Two -1/-1 counters kill the 2/2 Bears.
  const died = (game: any) => game.zone(2, 'graveyardCards').includes('bears')
  const birds = (game: any) => game.tokens(1, 'Storm Crow').length

  describe('O23F rolling dice with Pixie Guide and Wyll', () => {
    it('Attempted Murder with X=1 and no replacement rolls one die (a 1 is odd: a Bird)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      dice(0)
      game.run('Attempted Murder', { targetCardId: 'bears' }, { xValue: 1 })
      expect(birds(game)).toBe(1)
      expect(died(game)).toBe(false)
    })
    it('Pixie Guide: one extra die, the lowest ignored (1 and 6: the 6 is kept, even: two -1/-1 counters kill the Bears, no Bird)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Pixie Guide', 'guide')
      dice(0, 0.99)
      game.run('Attempted Murder', { targetCardId: 'bears' }, { xValue: 1 })
      expect(birds(game)).toBe(0)
      expect(died(game)).toBe(true)
    })
    it('Pixie Guide: a roll of 6 then 1 keeps the 6 as well (the ignored die is the lowest, not the last)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Pixie Guide', 'guide')
      dice(0.99, 0)
      game.run('Attempted Murder', { targetCardId: 'bears' }, { xValue: 1 })
      expect(died(game)).toBe(true)
    })
    it('Wyll and Pixie Guide together roll two extra dice and ignore the two lowest; Wyll gets one counter for the roll', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Pixie Guide', 'guide'); game.put(1, 'Wyll, Blade of Frontiers', 'wyll')
      dice(0.2, 0.99, 0.5)
      game.run('Attempted Murder', { targetCardId: 'bears' }, { xValue: 1 })
      expect(birds(game)).toBe(0)
      expect(died(game)).toBe(true)
      expect(game.view(game.find('wyll')).power).toBe(2)
    })
    it('the static is the controller\'s own: an opponent\'s Pixie Guide changes nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Pixie Guide', 'guide')
      dice(0)
      game.run('Attempted Murder', { targetCardId: 'bears' }, { xValue: 1 })
      expect(birds(game)).toBe(1)
    })
  })
})

describe("o23g-damage-life-floor", () => {
  // O23G: Ali from Cairo, Worship.
  const NAMES = ['Ali from Cairo', 'Worship', 'Lightning Bolt', 'Sign in Blood', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const bolt = (game: any, seatId: number) => game.run('Lightning Bolt', { targetSeatId: seatId })

  describe('O23G Ali from Cairo', () => {
    it('damage that would reduce your life total below 1 leaves you at 1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ali from Cairo', 'ali'); game.seats[0].lifeTotal = 2
      bolt(game, 1)
      expect(game.seats[0].lifeTotal).toBe(1)
    })
    it('damage that leaves you at 1 or more is dealt as it is', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ali from Cairo', 'ali'); game.seats[0].lifeTotal = 10
      bolt(game, 1)
      expect(game.seats[0].lifeTotal).toBe(7)
    })
    it('does not stop life loss, only damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ali from Cairo', 'ali'); game.seats[0].lifeTotal = 2
      game.run('Sign in Blood', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(0)
    })
    it('is your own: an opponent\'s life total is not protected', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ali from Cairo', 'ali'); game.seats[1].lifeTotal = 2
      bolt(game, 2)
      expect(game.seats[1].lifeTotal).toBe(-1)
    })
  })

  describe('O23G combat damage', () => {
    it('Ali from Cairo: combat damage from an unblocked attacker leaves you at 1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ali from Cairo', 'ali'); game.put(2, 'Grizzly Bears', 'atk'); game.seats[0].lifeTotal = 2
      game.onBattlefield(2, 'atk').enteredTurnNumber = 0
      attackAs(game, 2, 'atk'); finishBlocks(game); dealCombatDamage(game)
      expect(game.seats[0].lifeTotal).toBe(1)
    })
  })

  describe('O23G Worship', () => {
    it('floors damage at 1 only while you control a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Worship', 'worship'); game.put(1, 'Grizzly Bears', 'bears'); game.seats[0].lifeTotal = 2
      bolt(game, 1)
      expect(game.seats[0].lifeTotal).toBe(1)
    })
    it('does nothing without a creature you control (checked as the damage is dealt)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Worship', 'worship'); game.seats[0].lifeTotal = 2
      bolt(game, 1)
      expect(game.seats[0].lifeTotal).toBeLessThanOrEqual(0)
    })
    it('a creature of another player does not count', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Worship', 'worship'); game.put(2, 'Grizzly Bears', 'theirs'); game.seats[0].lifeTotal = 2
      bolt(game, 1)
      expect(game.seats[0].lifeTotal).toBe(-1)
    })
  })
})

describe("o23h-life-toughness-trees", () => {
  // O23H: Tree of Redemption, Tree of Perdition.
  const NAMES = ['Tree of Redemption', 'Tree of Perdition', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const toughness = (game: any, id: string) => game.view(game.find(id)).toughness

  describe('O23H Tree of Redemption', () => {
    it('exchanges your life total with its toughness, and back again', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tree of Redemption', 'tree'); game.seats[0].lifeTotal = 20
      game.act('tree')
      expect(game.seats[0].lifeTotal).toBe(13)
      expect(toughness(game, 'tree')).toBe(20)
      game.find('tree').rotation = 0
      game.act('tree')
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(toughness(game, 'tree')).toBe(13)
    })
    it('a lower life total shrinks the tree and raises your life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tree of Redemption', 'tree'); game.seats[0].lifeTotal = 5
      game.act('tree')
      expect(game.seats[0].lifeTotal).toBe(13)
      expect(toughness(game, 'tree')).toBe(5)
    })
  })

  describe('O23H Tree of Perdition', () => {
    it('exchanges the target opponent\'s life total with its toughness; your own life is untouched', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tree of Perdition', 'tree'); game.seats[1].lifeTotal = 20
      game.act('tree', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(13)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(toughness(game, 'tree')).toBe(20)
    })
    it('can\'t target yourself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tree of Perdition', 'tree')
      expect(game.activate('tree', { targetSeatId: 1 }).ok).toBe(false)
    })
  })
})

describe("o23i-fight-to-the-death", () => {
  // O23I: Fight to the Death.
  const NAMES = ['Fight to the Death', 'Grizzly Bears', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O23I Fight to the Death', () => {
    it('destroys every blocking and every blocked creature, and no other creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'blocked'); game.put(1, 'Grizzly Bears', 'free'); game.put(1, 'Grizzly Bears', 'idleMine')
      game.put(2, 'Serra Angel', 'blocker'); game.put(2, 'Grizzly Bears', 'idleTheirs')
      ready(game, 'blocked'); ready(game, 'free')
      attack(game, 'blocked', 'free')
      block(game, 'blocker', 'blocked')
      finishBlocks(game)
      game.run('Fight to the Death')
      const dead = (seat: number, id: string) => game.zone(seat, 'graveyardCards').includes(id)
      expect(dead(1, 'blocked')).toBe(true)
      expect(dead(2, 'blocker')).toBe(true)
      expect(dead(1, 'free')).toBe(false)
      expect(dead(1, 'idleMine')).toBe(false)
      expect(dead(2, 'idleTheirs')).toBe(false)
    })
    it('a blocked attacker is destroyed even when its blocker is gone', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'blocked'); game.put(2, 'Grizzly Bears', 'blocker')
      ready(game, 'blocked')
      attack(game, 'blocked')
      block(game, 'blocker', 'blocked')
      finishBlocks(game)
      game.kill('blocker')
      game.run('Fight to the Death')
      expect(game.zone(1, 'graveyardCards')).toContain('blocked')
    })
    it('does nothing outside combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(2, 'Grizzly Bears', 'b')
      game.run('Fight to the Death')
      expect(game.zone(1, 'battlefieldCards')).toContain('a')
      expect(game.zone(2, 'battlefieldCards')).toContain('b')
    })
  })
})

describe("o2c-one-missing-line", () => {
  const castSpell = __imp_castSpell_1
  // O2C: Traumatic Revelation, Purphoros, Bronze-Blooded, Faith's Reward, Mornsong Aria, Territorial Bruntar, Cabal Therapy.
  let cards: Map<string, any>
  const NAMES = ['Traumatic Revelation', 'Purphoros, Bronze-Blooded', 'Hill Giant', 'Ornithopter', 'Goblin Piker', 'Faith\'s Reward', 'Mornsong Aria', 'Territorial Bruntar', 'Cabal Therapy',
    'Grizzly Bears', 'Sol Ring', 'Island', 'Forest', 'Mountain', 'Lightning Bolt', 'Shock', 'Divination', 'Revitalize', 'Llanowar Elves']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib${seatId}-${index}`, ownerSeatId: seatId }))
  }

  describe('O2C Faith\'s Reward', () => {
    it('returns the permanent cards put into your graveyard from the battlefield this turn, not others', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Llanowar Elves', 'old', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'oldBolt', 'graveyardCards')
      expect(game.cast(1, 'Shock', 'shock', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      expect(game.cast(1, 'Faith\'s Reward', 'reward').ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'old')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['old', 'oldBolt', 'shock', 'reward']))
    })
  })

  describe('O2C Mornsong Aria', () => {
    it('stops draws and life gain for every player', () => {
      const game = table()
      game.view(game.put(1, 'Mornsong Aria', 'aria'))
      library(game, 1, ['Island', 'Island', 'Island'])
      expect(game.cast(1, 'Divination', 'div').ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].mainDeck).toHaveLength(3)
      const revitalize: any = game.cast(1, 'Revitalize', 'revitalize')
      expect(revitalize.ok, revitalize.error).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[0].handCards).toHaveLength(0)
      const free = table()
      expect(free.cast(1, 'Revitalize', 'revitalize').ok).toBe(true)
      drain(free)
      expect(free.seats[0].lifeTotal).toBe(23)
    })
    it('each player\'s draw step: that player loses 3 life and searches for a card', () => {
      const game = table()
      game.view(game.put(1, 'Mornsong Aria', 'aria'))
      library(game, 2, ['Island', 'Forest'])
      game.state.step = 'upkeep'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, next.turnState)
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
      const found: any = resolveLandcycling(game.seats[1], 'lib2-0', undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
      expect(game.ids(game.seats[1].handCards)).toEqual(['lib2-0'])
    })
  })

  describe('O2C Territorial Bruntar', () => {
    const landfall = (yours: boolean) => {
      const game = table()
      game.put(1, 'Territorial Bruntar', 'bruntar')
      library(game, 1, ['Island', 'Shock', 'Forest', 'Mountain'])
      game.put(yours ? 1 : 2, 'Forest', 'land')
      game.trigger([{ type: 'permanent-entered', cardId: 'land', seatId: yours ? 1 : 2 }])
      return game
    }
    it('a land you control: exiles until a nonland card, which you may cast this turn', () => {
      const game = landfall(true)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['lib1-1', 'lib1-2', 'lib1-3'])
      const shock = game.seats[0].exileCards.find((card: any) => card.id === 'lib1-1')
      const cast: any = castSpell(game.seats, game.state, 1, 'lib1-1', getCardSpellDefinition(shock), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('the exiled lands can\'t be played, and an opponent\'s land does nothing', () => {
      const game = landfall(true)
      drain(game)
      const forest = game.seats[0].exileCards.find((card: any) => card.id === 'lib1-3')
      expect((castSpell(game.seats, game.state, 1, 'lib1-3', getCardSpellDefinition(forest), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any).ok).toBe(false)
      const theirs = landfall(false)
      expect(theirs.state.stack.length).toBe(0)
    })
  })

  describe('O2C Cabal Therapy', () => {
    it('names a card: the target player discards every card with that name', () => {
      const game = table()
      game.put(2, 'Lightning Bolt', 'b1', 'handCards')
      game.put(2, 'Lightning Bolt', 'b2', 'handCards')
      game.put(2, 'Shock', 's1', 'handCards')
      expect(game.cast(1, 'Cabal Therapy', 'therapy', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      drain(game, [{ value: 'Lightning Bolt' }])
      expect(game.ids(game.seats[1].handCards)).toEqual(['s1'])
      expect(game.ids(game.seats[1].graveyardCards).sort()).toEqual(['b1', 'b2'])
    })
    it('flashback: sacrifice a creature to cast it from the graveyard; not without a creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Shock', 's1', 'handCards')
      const therapy = game.put(1, 'Cabal Therapy', 'therapy', 'graveyardCards')
      const cast: any = castSpell(game.seats, game.state, 1, 'therapy', getCardSpellDefinition(therapy), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['bears'] }] } } as any)
      expect(cast.ok, cast.error).toBe(true)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      drain(game, [{ value: 'Shock' }])
      expect(game.ids(game.seats[1].handCards)).toEqual([])
      expect(game.ids(game.seats[0].exileCards)).toContain('therapy')
      const none = table()
      const again = none.put(1, 'Cabal Therapy', 'therapy', 'graveyardCards')
      expect((castSpell(none.seats, none.state, 1, 'therapy', getCardSpellDefinition(again), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'graveyard', costs: { payments: [{ cardIds: [] }] } } as any) as any).ok).toBe(false)
    })
  })

  describe('O2C Purphoros, Bronze-Blooded', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Purphoros, Bronze-Blooded', 'purphoros')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Goblin Piker', 'piker', 'handCards')
      game.put(1, 'Ornithopter', 'thopter', 'handCards')
      game.put(1, 'Grizzly Bears', 'green', 'handCards')
      return game
    }
    it('isn\'t a creature with devotion to red under five; other creatures have haste', () => {
      const game = setup()
      const view = game.view(game.onBattlefield(1, 'purphoros'))
      expect(view.typeLine).not.toMatch(/Creature/)
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Haste')
      expect(view.keywords).not.toContain('Haste')
    })
    it('puts a red creature card from the hand onto the battlefield, sacrificed at the next end step', () => {
      const game = setup()
      const activated: any = game.activate('purphoros')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const options = (game.state.pendingKeywordChoice.decision.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).toEqual(expect.arrayContaining(['piker', 'thopter']))
      expect(options).not.toContain('green')
      drain(game, [{ value: 'piker' }])
      expect(game.onBattlefield(1, 'piker')).toBeTruthy()
      // The next end step: the delayed sacrifice.
      game.state.step = 'postcombatMain'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, next.turnState)
      drain(game)
      expect(game.onBattlefield(1, 'piker')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('piker')
    })
  })

  describe('O2C Traumatic Revelation', () => {
    it('discards a chosen creature card from the opponent\'s hand', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      game.put(2, 'Shock', 'shock', 'handCards')
      expect(game.cast(1, 'Traumatic Revelation', 'rev', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      const options = (game.state.pendingKeywordChoice.decision.options ?? []).map((option: any) => option.id ?? option.value)
      expect(options).toEqual(['bears'])
      drain(game, [{ cardIds: ['bears'] }])
      expect(game.ids(game.seats[1].handCards)).toEqual(['shock'])
      expect(game.seats[0].battlefieldCards).toHaveLength(0)
    })
    it('incubates 3 when no card is chosen', () => {
      const game = table()
      game.put(2, 'Shock', 'shock', 'handCards')
      expect(game.cast(1, 'Traumatic Revelation', 'rev', { targetSeatId: 2 }).ok).toBe(true)
      drain(game, [{ cardIds: [] }])
      expect(game.ids(game.seats[1].handCards)).toEqual(['shock'])
      const token = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Incubator')
      expect(token).toBeTruthy()
      expect(token.counters?.['+1/+1'] ?? token.plusOneCounters).toBe(3)
    })
    it('can\'t target you', () => {
      const game = table()
      expect(game.cast(1, 'Traumatic Revelation', 'rev', { targetSeatId: 1 }).ok).toBe(false)
    })
  })
})

describe("o2d-one-missing-line", () => {
  // O2D: Kjeldoran Pride, Trumpeting Gnarr, Boneyard Lurker.
  let cards: Map<string, any>
  const NAMES = ['Kjeldoran Pride', 'Trumpeting Gnarr', 'Boneyard Lurker', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Shock']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('O2D Kjeldoran Pride', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Kjeldoran Pride', 'pride').attachedToCardId = 'bears'
      return game
    }
    it('gives +1/+2 and moves to another creature for {2}{U}', () => {
      const game = setup()
      expect([game.view(game.onBattlefield(1, 'bears')).power, game.view(game.onBattlefield(1, 'bears')).toughness]).toEqual([3, 4])
      const moved: any = game.activate('pride', { targetCardId: 'giant' })
      expect(moved.ok, moved.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'pride').attachedToCardId).toBe('giant')
      expect(game.view(game.onBattlefield(2, 'giant')).toughness).toBe(5)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
    })
    it('can\'t target the creature it enchants', () => {
      const game = setup()
      expect(game.activate('pride', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.onBattlefield(1, 'pride').attachedToCardId).toBe('bears')
    })
  })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  describe('O2D Trumpeting Gnarr and Boneyard Lurker', () => {
    const mutate = (name: string, mana: Record<string, number>, setup: (game: any) => void = () => {}) => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      setup(game)
      game.seats[0].manaCounters = { ...none, ...mana }
      return { game, result: game.cast(1, name, 'mutant', { targetCardId: 'giant' }, { mutate: true, mutateTop: true }) }
    }
    it('Trumpeting Gnarr mutates for {3}{G/U}{G/U} and creates a 3/3 green Beast', () => {
      const { game, result } = mutate('Trumpeting Gnarr', { green: 1, blue: 1, colorless: 3 })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      const beasts = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Beast')
      expect(beasts).toHaveLength(1)
      expect([game.view(beasts[0]).power, game.view(beasts[0]).toughness]).toEqual([3, 3])
    })
    it('Trumpeting Gnarr can\'t mutate with {5} (the hybrid symbols need green or blue)', () => {
      expect(mutate('Trumpeting Gnarr', { colorless: 5 }).result.ok).toBe(false)
      expect(mutate('Trumpeting Gnarr', { colorless: 3, red: 2 }).result.ok).toBe(false)
    })
    it('Trumpeting Gnarr cast normally makes no Beast', () => {
      const game = table()
      expect(game.cast(1, 'Trumpeting Gnarr', 'gnarr').ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Beast')).toHaveLength(0)
    })
    it('Boneyard Lurker mutates for {2}{B/G}{B/G} and returns a permanent card from your graveyard', () => {
      const { game, result } = mutate('Boneyard Lurker', { black: 1, green: 1, colorless: 2 }, (game) => {
        game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
        game.put(1, 'Shock', 'shock', 'graveyardCards')
      })
      expect(result.ok, result.error).toBe(true)
      drain(game, [{ value: 'ring' }, { cardIds: ['ring'] }])
      expect(game.ids(game.seats[0].handCards)).toEqual(['ring'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('shock')
    })
    it('Boneyard Lurker can\'t mutate with {4}', () => {
      expect(mutate('Boneyard Lurker', { colorless: 4 }).result.ok).toBe(false)
    })
  })
})

describe("o3a-one-missing-line", () => {
  const drain = __imp_drain_2
  // O3A (round 30): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['Witchstalker Frenzy', 'Rowdy Research', 'The Mary Janes', 'Gnoll War Band', 'Tyrant of Valakut', 'Realm Seekers',
    'Sheltered by Ghosts', 'Cadaverous Bloom', 'Hill Giant', 'Grizzly Bears', 'Shock', 'Island', 'Forest']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (game: any, seatId: number, mana: Record<string, number>) => { game.seats[seatId - 1].manaCounters = { ...none, ...mana } }
  // Seat `seatId` attacks with `count` Grizzly Bears (a real declare attackers step).
  const attackWith = (game: any, seatId: number, count: number) => {
    const ids = Array.from({ length: count }, (_, index) => `attacker-${seatId}-${index}`)
    for (const id of ids) game.put(seatId, 'Grizzly Bears', id)
    attackAs(game, seatId, ...ids)
    drain(game)
  }

  describe('O3A costs {1} less for each creature that attacked this turn', () => {
    it('Witchstalker Frenzy counts the creatures every player attacked with and deals 5 damage to target creature', () => {
      const game = table()
      const victim = game.put(1, 'Grizzly Bears', 'victim')
      attackWith(game, 2, 2)
      pool(game, 1, { red: 1, colorless: 1 })
      const result = game.cast(1, 'Witchstalker Frenzy', 'frenzy', { targetCardId: 'attacker-2-0' })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('attacker-2-0')
      expect(game.onBattlefield(1, 'victim')).toBe(victim)
      const quiet = table()
      quiet.put(2, 'Grizzly Bears', 'bears')
      pool(quiet, 1, { red: 1, colorless: 1 })
      expect(quiet.cast(1, 'Witchstalker Frenzy', 'frenzy', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('Rowdy Research costs three less after three of your creatures attacked and draws three cards', () => {
      const game = table()
      attackWith(game, 1, 3)
      pool(game, 1, { blue: 1, colorless: 3 })
      const library = game.seats[0].mainDeck.length
      const result = game.cast(1, 'Rowdy Research', 'research')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats[0].mainDeck).toHaveLength(library - 3)
      expect(game.seats[0].handCards).toHaveLength(3)
      const short = table()
      attackWith(short, 1, 2)
      pool(short, 1, { blue: 1, colorless: 3 })
      expect(short.cast(1, 'Rowdy Research', 'research').ok).toBe(false)
    })
    it('The Mary Janes costs one less per attacker this turn and has menace', () => {
      const game = table()
      attackWith(game, 1, 2)
      game.state.step = 'postcombatMain'
      game.state.stack = []
      pool(game, 1, { red: 1, colorless: 1 })
      const result = game.cast(1, 'The Mary Janes', 'janes')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'janes')).keywords).toContain('Menace')
      const quiet = table()
      quiet.state.step = 'precombatMain'
      pool(quiet, 1, { red: 1, colorless: 2 })
      expect(quiet.cast(1, 'The Mary Janes', 'janes').ok).toBe(false)
    })
  })

  describe('O3A Gnoll War Band', () => {
    it('costs {1} less for each opponent who was dealt damage this turn, not for you', () => {
      const game = table()
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      pool(game, 1, { red: 1, colorless: 4 })
      const result = game.cast(1, 'Gnoll War Band', 'gnolls')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      const band = game.view(game.onBattlefield(1, 'gnolls'))
      expect(band.keywords).toEqual(expect.arrayContaining(['Menace', 'Myriad']))
      const self = table()
      expect(self.cast(1, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(self)
      pool(self, 1, { red: 1, colorless: 4 })
      expect(self.cast(1, 'Gnoll War Band', 'gnolls').ok).toBe(false)
    })
  })

  describe('O3A Tyrant of Valakut', () => {
    it('surged, it deals 3 damage to any target as it enters; cast normally, nothing', () => {
      const game = table()
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      const life = game.seats[1].lifeTotal
      pool(game, 1, { red: 2, colorless: 3 })
      const result = game.cast(1, 'Tyrant of Valakut', 'tyrant', {}, { surge: true })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      expect(game.view(game.onBattlefield(1, 'tyrant')).keywords).toContain('Flying')
      const plain = table()
      expect(plain.cast(1, 'Tyrant of Valakut', 'tyrant').ok).toBe(true)
      plain.resolve()
      expect(plain.state.stack).toHaveLength(0)
      const early = table()
      pool(early, 1, { red: 2, colorless: 3 })
      expect(early.cast(1, 'Tyrant of Valakut', 'tyrant', {}, { surge: true }).ok).toBe(false)
    })
  })

  describe('O3A Realm Seekers', () => {
    it('enters with a counter for each card in all players\' hands and removes one to fetch a land card', () => {
      const game = table()
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      for (const id of ['o1', 'o2', 'o3']) game.put(2, 'Island', id, 'handCards')
      const result = game.cast(1, 'Realm Seekers', 'seekers')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      const seekers = game.onBattlefield(1, 'seekers')
      expect(seekers.plusOneCounters).toBe(5)
      game.put(1, 'Forest', 'land', 'mainDeck')
      pool(game, 1, { green: 1, colorless: 2 })
      const activated = game.activate('seekers')
      expect(activated.ok, activated.error).toBe(true)
      expect(seekers.plusOneCounters).toBe(4)
      game.resolve()
      const searching = game.seats[0].pendingLandcycling
      expect(searching.candidateCardIds).toContain('land')
      expect(resolveLandcycling(game.seats[0], 'land', undefined, false, game.state, game.seats).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('land')
    })
    it('cannot be activated without a +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Realm Seekers', 'seekers')
      expect(game.activate('seekers').ok).toBe(false)
    })
  })

  describe('O3A Sheltered by Ghosts', () => {
    it('exiles a nonland permanent an opponent controls and gives +1/+0, lifelink and ward {2}', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Island', 'their-land')
      game.put(2, 'Grizzly Bears', 'their-bears')
      expect(game.cast(1, 'Sheltered by Ghosts', 'aura', { targetCardId: 'their-bears' }).ok).toBe(false)
      const result = game.cast(1, 'Sheltered by Ghosts', 'aura2', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      const options = game.state.pendingKeywordChoice ? offered(game) : game.state.stack[0]?.targets
      if (game.state.pendingKeywordChoice) {
        expect(options).toContain('giant')
        expect(options).not.toContain('their-land')
        expect(options).not.toContain('bears')
      }
      drain(game, ['giant'])
      expect(game.ids(game.seats[1].exileCards)).toContain('giant')
      const view = game.view(bears)
      expect(view.power).toBe(3)
      expect(view.toughness).toBe(2)
      expect(view.keywords).toContain('Lifelink')
      expect(view.grantedWardAmounts).toEqual([2])
    })
  })

  describe('O3A Cadaverous Bloom', () => {
    it('exiles a card from your hand for {G}{G} or {B}{B}; without a card in hand it cannot be activated', () => {
      const game = table()
      game.put(1, 'Cadaverous Bloom', 'bloom')
      pool(game, 1, {})
      expect(game.activate('bloom', { color: 'green', costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      game.put(1, 'Island', 'fodder', 'handCards')
      game.put(1, 'Island', 'fodder2', 'handCards')
      const green = game.activate('bloom', { color: 'green', costPayments: [{ cardIds: ['fodder'] }] })
      expect(green.ok, green.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters).toEqual({ ...none, green: 2 })
      expect(game.ids(game.seats[0].exileCards)).toContain('fodder')
      const black = game.activate('bloom', { color: 'black', costPayments: [{ cardIds: ['fodder2'] }] })
      expect(black.ok, black.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters).toEqual({ ...none, green: 2, black: 2 })
      expect(game.activate('bloom', { color: 'red', costPayments: [{ cardIds: [] }] }).ok).toBe(false)
    })
  })
})

describe("o3b-one-missing-line", () => {
  const drain = __imp_drain_2
  // O3B (round 30): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['The Frightful Four', 'Shock', 'Divination', 'Extract from Darkness', 'Lurking Jackals', 'Cabal Conditioning', "Myojin of Life's Web", 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Jace Beleren', 'Lightning Bolt', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('O3B Lurking Jackals', () => {
    it('becomes a 3/2 Jackal creature once an opponent has 10 or less life; not for your own life', () => {
      const game = table()
      const jackals = game.put(1, 'Lurking Jackals', 'jackals')
      game.seats[0].lifeTotal = 5
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(game.view(jackals).typeLine).not.toMatch(/Creature/)
      game.seats[1].lifeTotal = 13
      expect(game.cast(1, 'Lightning Bolt', 'bolt2', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(10)
      const view = game.view(jackals)
      expect(view.typeLine).toMatch(/Creature — Jackal/)
      expect(view.typeLine).not.toMatch(/Enchantment/)
      expect([view.power, view.toughness]).toEqual([3, 2])
    })
  })

  describe("O3B Myojin of Life's Web", () => {
    it('cast from hand: a divinity counter and indestructible; removing it puts any number of creature cards from your hand onto the battlefield', () => {
      const game = table()
      const result = game.cast(1, "Myojin of Life's Web", 'myojin')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      const myojin = game.onBattlefield(1, 'myojin')
      expect(myojin.divinityCounters).toBe(1)
      expect(game.view(myojin).keywords).toContain('Indestructible')
      game.put(1, 'Craw Wurm', 'wurm', 'handCards')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      const activated = game.activate('myojin')
      expect(activated.ok, activated.error).toBe(true)
      expect(myojin.divinityCounters ?? 0).toBe(0)
      expect(game.view(myojin).keywords).not.toContain('Indestructible')
      drain(game, ['wurm,giant'])
      expect(game.onBattlefield(1, 'wurm')).toBeTruthy()
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.ids(game.seats[0].handCards)).toEqual(['bolt'])
      expect(game.activate('myojin').ok).toBe(false)
    })
    it('put onto the battlefield without being cast, it has no divinity counter', () => {
      const game = table()
      const myojin = game.put(1, "Myojin of Life's Web", 'myojin')
      expect(myojin.divinityCounters ?? 0).toBe(0)
      expect(game.view(myojin).keywords).not.toContain('Indestructible')
      expect(game.activate('myojin').ok).toBe(false)
    })
  })

  describe('O3B Cabal Conditioning', () => {
    it('each target player discards cards equal to the greatest mana value among permanents you control', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'their-wurm')
      for (const id of ['a1', 'a2', 'a3', 'a4', 'a5']) game.put(1, 'Island', id, 'handCards')
      for (const id of ['b1', 'b2', 'b3', 'b4', 'b5']) game.put(2, 'Island', id, 'handCards')
      const result = game.cast(1, 'Cabal Conditioning', 'cabal', { targetSeatIds: [1, 2] })
      expect(result.ok, result.error).toBe(true)
      drain(game, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4'])
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].handCards).toHaveLength(1)
    })
    it('a player who isn\'t targeted keeps their hand; zero targets is allowed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      for (const id of ['a1', 'a2', 'a3']) game.put(1, 'Island', id, 'handCards')
      for (const id of ['b1', 'b2', 'b3']) game.put(2, 'Island', id, 'handCards')
      expect(game.cast(1, 'Cabal Conditioning', 'cabal', { targetSeatIds: [2] }).ok).toBe(true)
      drain(game, ['b1', 'b2'])
      expect(game.seats[0].handCards).toHaveLength(3)
      expect(game.seats[1].handCards).toHaveLength(1)
      const none = table()
      const empty = none.cast(1, 'Cabal Conditioning', 'cabal', { targetSeatIds: [] })
      expect(empty.ok, empty.error).toBe(true)
    })
  })

  describe('O3B Extract from Darkness', () => {
    it('each player mills two, then you put a creature card from any graveyard onto the battlefield under your control', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'my-giant', 'mainDeck')
      game.put(1, 'Island', 'top-1', 'mainDeck')
      game.put(2, 'Craw Wurm', 'their-wurm', 'mainDeck')
      game.put(2, 'Island', 'top-2', 'mainDeck')
      const library = [game.seats[0].mainDeck.length, game.seats[1].mainDeck.length]
      const result = game.cast(1, 'Extract from Darkness', 'extract')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.seats[0].mainDeck).toHaveLength(library[0] - 2)
      expect(game.seats[1].mainDeck).toHaveLength(library[1] - 2)
      expect(offered(game).sort()).toEqual(['my-giant', 'their-wurm'])
      drain(game, ['their-wurm'])
      expect(game.onBattlefield(1, 'their-wurm')).toBeTruthy()
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('their-wurm')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('my-giant')
    })
    it('with no creature card in any graveyard it only mills', () => {
      const game = table()
      expect(game.cast(1, 'Extract from Darkness', 'extract').ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards).toHaveLength(0)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['extract']))
    })
  })

  describe('O3B The Frightful Four', () => {
    it("an opponent's first noncreature spell each turn costs them life equal to its mana value; not the second, not a creature, not yours", () => {
      const game = table()
      game.put(1, 'The Frightful Four', 'four')
      expect(game.view(game.onBattlefield(1, 'four')).keywords).toContain('Menace')
      const life = game.seats[1].lifeTotal
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      const bears = game.cast(2, 'Grizzly Bears', 'their-bears')
      expect(bears.ok, bears.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(life)
      expect(game.cast(2, 'Divination', 'div').ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      const mine = game.seats[0].lifeTotal
      game.state.activeSeatId = 1
      expect(game.cast(1, 'Divination', 'my-div').ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(mine)
    })
  })
})

describe("o4a-one-missing-line", () => {
  const drain = __imp_drain_2
  // O4A: names with one missing line (round 31, O4).
  const NAMES = ['Burning-Tree Shaman', 'Deathless Knight', 'Prodigal Sorcerer', 'Grizzly Bears', 'Punishing Fire', 'Centaur Vinecrasher', 'Summon the School', 'Recommission',
    'Forest', 'Island', 'Bonesplitter', 'Hill Giant', 'Merfolk of the Pearl Trident']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('O4A Burning-Tree Shaman', () => {
    it('deals 1 damage to a player who activates a non-mana ability, whoever controls the Shaman', () => {
      const game = table()
      game.put(2, 'Burning-Tree Shaman', 'shaman')
      game.put(1, 'Prodigal Sorcerer', 'sorcerer')
      const result = game.activate('sorcerer', { targetCardId: 'shaman' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('O4A Deathless Knight', () => {
    const gain = (game: any, seatId: number) => { game.trigger([{ type: 'life-changed', seatId, delta: 3 }]); drain(game) }
    it('returns from the graveyard to hand the first time its owner gains life each turn', () => {
      const game = table()
      game.put(1, 'Deathless Knight', 'knight', 'graveyardCards')
      gain(game, 1)
      expect(game.ids(game.seats[0].handCards)).toContain('knight')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('knight')
    })
    it('does not return for a later gain the same turn, nor for an opponent gaining life', () => {
      const game = table()
      gain(game, 1)
      game.put(1, 'Deathless Knight', 'knight', 'graveyardCards')
      gain(game, 1)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('knight')
      const other = table()
      other.put(1, 'Deathless Knight', 'knight', 'graveyardCards')
      gain(other, 2)
      expect(other.ids(other.seats[0].graveyardCards)).toContain('knight')
    })
  })

  describe('O4A Punishing Fire', () => {
    it('deals 2 damage to any target', () => {
      const game = table()
      const cast = game.cast(1, 'Punishing Fire', 'fire', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('returns from the graveyard for {R} when an opponent gains life, not when its owner does or when the payment is declined', () => {
      const game = table()
      game.put(1, 'Punishing Fire', 'fire', 'graveyardCards')
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'life-changed', seatId: 2, delta: 2 }])
      drain(game, ['decline'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('fire')
      game.trigger([{ type: 'life-changed', seatId: 2, delta: 2 }])
      drain(game, ['pay'])
      expect(game.ids(game.seats[0].handCards)).toContain('fire')
      expect(game.seats[0].manaCounters.red).toBe(8)
    })
  })

  describe('O4A Centaur Vinecrasher', () => {
    it('enters with a +1/+1 counter for each land card in all graveyards', () => {
      const game = table()
      game.put(1, 'Forest', 'f1', 'graveyardCards')
      game.put(2, 'Island', 'i1', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'b1', 'graveyardCards')
      const cast = game.cast(1, 'Centaur Vinecrasher', 'crasher')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'crasher')).power).toBe(3)
    })
    it('returns from the graveyard for {G}{G} when a land card is put into any graveyard, not a nonland card', () => {
      const game = table()
      game.put(1, 'Centaur Vinecrasher', 'crasher', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'b1', 'graveyardCards')
      game.trigger([{ type: 'card-put-into-graveyard', seatId: 2, cardIds: ['b1'], fromLibraryCardIds: [] }])
      expect(game.state.stack).toHaveLength(0)
      game.put(2, 'Island', 'i1', 'graveyardCards')
      game.trigger([{ type: 'card-put-into-graveyard', seatId: 2, cardIds: ['i1'], fromLibraryCardIds: [] }])
      drain(game, ['pay'])
      expect(game.ids(game.seats[0].handCards)).toContain('crasher')
      expect(game.seats[0].manaCounters.green).toBe(7)
    })
  })

  describe('O4A Summon the School', () => {
    it('creates two 1/1 blue Merfolk Wizard tokens', () => {
      const game = table()
      const cast = game.cast(1, 'Summon the School', 'school')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Merfolk Wizard')
      expect(tokens).toHaveLength(2)
      expect(game.view(tokens[0]).power).toBe(1)
    })
    it('returns to hand from the graveyard by tapping four untapped Merfolk, and not with three', () => {
      const game = table()
      game.put(1, 'Summon the School', 'school', 'graveyardCards')
      const merfolk = ['m1', 'm2', 'm3', 'm4'].map((id) => game.put(1, 'Merfolk of the Pearl Trident', id))
      const three = game.activate('school', { costPayments: [{ cardIds: ['m1', 'm2', 'm3'] }] })
      expect(three.ok).toBe(false)
      const four = game.activate('school', { costPayments: [{ cardIds: ['m1', 'm2', 'm3', 'm4'] }] })
      expect(four.ok, four.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('school')
      expect(merfolk.every((card: any) => card.rotation === 90)).toBe(true)
    })
  })

  describe('O4A Recommission', () => {
    const recommission = (name: string) => {
      const game = table()
      game.put(1, name, 'target', 'graveyardCards')
      const cast = game.cast(1, 'Recommission', 'rec', { targetCardId: 'target' })
      return { game, cast }
    }
    it('returns a creature with an additional +1/+1 counter', () => {
      const { game, cast } = recommission('Grizzly Bears')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'target')).power).toBe(3)
    })
    it('returns an artifact without a counter', () => {
      const { game, cast } = recommission('Bonesplitter')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'target')).toBeTruthy()
      expect(game.onBattlefield(1, 'target').plusOneCounters ?? 0).toBe(0)
    })
    it('cannot target a card with mana value 4 or more', () => {
      const { cast } = recommission('Hill Giant')
      expect(cast.ok).toBe(false)
    })
  })
})

describe("o4b-one-missing-line", () => {
  // O4B: names with one missing line (round 31, O4): devotion to two colors.
  const NAMES = ['Karametra, God of Harvests', 'Kruphix, God of Horizons', 'Armada Wurm', 'Kitchen Finks', 'Coiling Oracle', 'Gilder Bairn', 'Grizzly Bears',
    'Forest', 'Plains', 'Island', 'Bonesplitter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const isCreature = (game: any, id: string) => /\bCreature\b/.test(game.view(game.onBattlefield(1, id)).typeLine.split('—')[0])

  describe('O4B Karametra, God of Harvests', () => {
    it('is a creature only with devotion to green and white of seven or more', () => {
      const game = table()
      game.put(1, 'Karametra, God of Harvests', 'god')
      game.put(1, 'Armada Wurm', 'wurm')
      expect(isCreature(game, 'god')).toBe(false)
      game.put(1, 'Kitchen Finks', 'finks')
      expect(isCreature(game, 'god')).toBe(true)
    })
    const search = (answer: string) => {
      const game = table()
      game.put(1, 'Karametra, God of Harvests', 'god')
      game.seats[0].mainDeck = ['Island', 'Plains', 'Forest'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
      const cast = game.cast(1, 'Grizzly Bears', 'bears')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.answer(1, { value: answer })
      return game
    }
    it('searches for a Forest or Plains card onto the battlefield tapped when you cast a creature spell', () => {
      const game = search('yes')
      const pending = game.seats[0].pendingLandcycling
      expect(pending).toBeTruthy()
      expect([...pending.candidateCardIds].sort()).toEqual(['lib-1', 'lib-2'])
      expect(resolveLandcycling(game.seats[0], 'lib-1', () => 0, false, game.state, game.seats).destination).toBe('battlefieldTapped')
      expect(game.onBattlefield(1, 'lib-1').rotation).toBe(90)
    })
    it('searches nothing when declined, and not for a noncreature spell', () => {
      expect(search('no').seats[0].pendingLandcycling).toBeFalsy()
      const game = table()
      game.put(1, 'Karametra, God of Harvests', 'god')
      game.cast(1, 'Bonesplitter', 'x')
      expect(game.state.stack.some((item: any) => item.kind === 'triggeredAbility')).toBe(false)
    })
  })

  describe('O4B Kruphix, God of Horizons', () => {
    const board = (names: string[]) => {
      const game = table()
      game.put(1, 'Kruphix, God of Horizons', 'god')
      names.forEach((name, index) => game.put(1, name, `p${index}`))
      return game
    }
    it('counts a hybrid {G/U} symbol once: devotion 6 leaves it a non-creature, 7 makes it a creature', () => {
      // Kruphix {G}{U} 2 + Coiling Oracle 2 + Gilder Bairn's two {G/U} 2 = 6 (counting each hybrid symbol for both colors would give 8); a Grizzly Bears makes 7.
      expect(isCreature(board(['Coiling Oracle', 'Gilder Bairn']), 'god')).toBe(false)
      expect(isCreature(board(['Coiling Oracle', 'Gilder Bairn', 'Grizzly Bears']), 'god')).toBe(true)
    })
    it('gives you no maximum hand size, and not the opponent', () => {
      const game = board([])
      expect(getPlayerStatics(game.seats, game.state, 1).noMaximumHandSize).toBe(true)
      expect(getPlayerStatics(game.seats, game.state, 2).noMaximumHandSize).toBe(false)
    })
    it('turns unspent mana colorless instead of losing it', () => {
      const game = board([])
      Object.assign(game.seats[0].manaCounters, { white: 2, blue: 1, black: 0, red: 0, green: 0, colorless: 1 })
      advance(game, 'beginningOfCombat')
      expect(game.seats[0].manaCounters).toEqual({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 })
    })
  })
})
