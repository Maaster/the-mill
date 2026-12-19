// Consolidated test suite (28 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { attack, advance, drain, runTo, block } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { declareBlocker } from '../server/combat-rules.mjs'
import { activateLandAbility, activateKeywordAbility } from '../server/rules-engine.mjs'
import { drainStack as drainStrings, kill } from './support/table-helpers'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'

describe("v1k-triggers-batch", () => {
  // V1K: Wrathful Red Dragon, Sahagin, Boneyard Scourge, Three Tree Scribe, Dreadhorde Arcanist, Sevinne, the Chronoclasm.
  const NAMES = ['Wrathful Red Dragon', 'Sahagin', 'Boneyard Scourge', 'Three Tree Scribe', 'Dreadhorde Arcanist', 'Sevinne, the Chronoclasm', 'Shivan Dragon', 'Grizzly Bears', 'Hill Giant',
    'Serra Angel', 'Shock', 'Divination', 'Concentrate', 'Firebolt', 'Unsummon', 'Lightning Bolt', 'Fireball', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The map leaves out the catalog's keyword costs: Firebolt's Flashback {4}{R}.
    cards.get('Firebolt').keywordCosts = { Flashback: { generic: 4, white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 } }
  })
  const table = () => familyTable(cards) as any
  const hit = (game: any, sourceCardId: string, targetCardId: string, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const events: any[] = []
    expect(dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) ?? 2 }, { sourceCardId, targetCardId }, events, () => amount)).toBeUndefined()
    game.trigger(events)
  }

  describe('V1K Wrathful Red Dragon', () => {
    it('a Dragon you control dealt damage deals that much damage to a target that is not a Dragon', () => {
      const game = table()
      game.put(1, 'Wrathful Red Dragon', 'wrathful'); game.put(1, 'Shivan Dragon', 'shivan'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      hit(game, 'giant', 'shivan', 3)
      expect(game.stacked('wrathful')).toBe(1)
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? [])
      expect(options).not.toContain('"wrathful"'); expect(options).not.toContain('"shivan"')
      game.drain(['bears'])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.onBattlefield(1, 'shivan').damageMarked).toBe(3)
    })
    it('does not trigger for a non-Dragon, or a Dragon an opponent controls', () => {
      const game = table()
      game.put(1, 'Wrathful Red Dragon', 'wrathful'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Shivan Dragon', 'theirs'); game.put(2, 'Hill Giant', 'giant')
      hit(game, 'giant', 'mine', 1); expect(game.stacked('wrathful')).toBe(0)
      hit(game, 'wrathful', 'theirs', 1); expect(game.stacked('wrathful')).toBe(0)
    })
  })

  describe('V1K Sahagin', () => {
    it('a noncreature spell with four or more mana spent: a +1/+1 counter and unblockable this turn; with three, nothing', () => {
      const four = table(); four.put(1, 'Sahagin', 'sahagin')
      for (let i = 0; i < 4; i += 1) four.put(1, 'Island', `l${i}`, 'mainDeck')
      const first = four.cast('Concentrate', {}, {}); expect(first.ok, first.error).toBe(true)
      four.trigger(first.events ?? []); four.drain()
      expect(four.find('sahagin').plusOneCounters ?? four.find('sahagin').counters?.['+1/+1']).toBe(1)
      expect(four.view(four.find('sahagin')).keywords).toContain("Can't be blocked")
      const three = table(); three.put(1, 'Sahagin', 'sahagin'); three.put(1, 'Island', 'lib', 'mainDeck'); three.put(1, 'Island', 'lib2', 'mainDeck'); three.put(1, 'Island', 'lib3', 'mainDeck')
      const second = three.cast('Divination', {}, {}); expect(second.ok, second.error).toBe(true)
      three.trigger(second.events ?? []); three.drain()
      expect(three.find('sahagin').plusOneCounters ?? three.find('sahagin').counters?.['+1/+1'] ?? 0).toBe(0)
      expect(three.view(three.find('sahagin')).keywords).not.toContain("Can't be blocked")
    })
  })

  describe('V1K Boneyard Scourge', () => {
    it('a Dragon you control dies while it is in your graveyard: you may pay {1}{B} to return it to the battlefield', () => {
      const game = table(); game.put(1, 'Boneyard Scourge', 'scourge', 'graveyardCards'); game.put(1, 'Shivan Dragon', 'shivan')
      game.kill('shivan')
      expect(game.stacked('scourge')).toBe(1)
      game.drain(['pay'])
      expect(game.onBattlefield(1, 'scourge')).toBeTruthy()
    })
    it('declined, it stays; a non-Dragon or an opponent\'s Dragon does not trigger it', () => {
      const declined = table(); declined.put(1, 'Boneyard Scourge', 'scourge', 'graveyardCards'); declined.put(1, 'Shivan Dragon', 'shivan')
      declined.kill('shivan'); declined.drain(['decline'])
      expect(declined.onBattlefield(1, 'scourge')).toBeUndefined()
      const other = table(); other.put(1, 'Boneyard Scourge', 'scourge', 'graveyardCards'); other.put(1, 'Grizzly Bears', 'bears'); other.put(2, 'Shivan Dragon', 'theirs')
      other.kill('bears'); other.kill('theirs')
      expect(other.stacked('scourge')).toBe(0)
    })
  })

  describe('V1K Three Tree Scribe', () => {
    it('a creature you control returned to its owner\'s hand: a +1/+1 counter on a target creature you control; a death does not trigger it', () => {
      const game = table(); game.put(1, 'Three Tree Scribe', 'scribe'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Unsummon', 'unsummon', 'handCards')
      const cast = game.cast('Unsummon', { targetCardId: 'bears' }, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      // Bouncing the Bears goes through the stack, then the trigger asks for a target.
      expect(game.find('bears')).toBeUndefined()
      const counters = (id: string) => game.onBattlefield(1, id).plusOneCounters ?? game.onBattlefield(1, id).counters?.['+1/+1'] ?? 0
      expect(counters('scribe') + counters('giant')).toBe(1)
      const dies = table(); dies.put(1, 'Three Tree Scribe', 'scribe'); dies.put(1, 'Grizzly Bears', 'bears')
      dies.kill('bears'); expect(dies.stacked('scribe')).toBe(0)
    })
  })

  describe('V1K Sevinne, the Chronoclasm', () => {
    it('prevents all damage that would be dealt to it', () => {
      const game = table(); game.put(1, 'Sevinne, the Chronoclasm', 'sevinne'); game.put(2, 'Hill Giant', 'giant')
      hit(game, 'giant', 'sevinne', 5)
      expect(game.onBattlefield(1, 'sevinne').damageMarked ?? 0).toBe(0)
    })
    const fromGraveyard = (game: any, id: string) => {
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === id)
      game.state.prioritySeatId = 1
      const cast: any = (castSpell as any)(game.seats, game.state, 1, id, getCardSpellDefinition(card), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      return cast
    }
    it('copies the first instant or sorcery spell you cast from your graveyard each turn, and no other', () => {
      const game = table(); game.put(1, 'Sevinne, the Chronoclasm', 'sevinne')
      game.put(1, 'Firebolt', 'shock1', 'graveyardCards'); game.put(1, 'Firebolt', 'shock2', 'graveyardCards')
      fromGraveyard(game, 'shock1')
      expect(game.stacked('sevinne')).toBe(1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      fromGraveyard(game, 'shock2')
      expect(game.stacked('sevinne')).toBe(0)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('a spell cast from your hand is not copied', () => {
      const game = table(); game.put(1, 'Sevinne, the Chronoclasm', 'sevinne')
      const cast = game.cast('Firebolt', { targetSeatId: 2 }, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      expect(game.stacked('sevinne')).toBe(0)
    })
  })

  describe('V1K Dreadhorde Arcanist', () => {
    const setup = () => {
      const game = table(); game.put(1, 'Dreadhorde Arcanist', 'arcanist')
      game.put(1, 'Shock', 'shock', 'graveyardCards'); game.put(1, 'Divination', 'divination', 'graveyardCards')
      attack(game, 'arcanist')
      return game
    }
    it('attacking, you may cast an instant or sorcery with mana value at most its power from your graveyard for free; it is exiled instead of going to the graveyard', () => {
      const game = setup()
      expect(game.stacked('arcanist')).toBe(1)
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(options).toContain('"shock"'); expect(options).not.toContain('"divination"')
      game.answer(1, { value: 'shock' })
      if (!game.state.pendingKeywordChoice) game.resolve()
      if (game.state.pendingKeywordChoice?.decision?.type === 'yesNo') game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      const shock = game.seats[0].graveyardCards.find((card: any) => card.id === 'shock')
      const manaBefore = JSON.stringify(game.seats[0].manaCounters)
      const cast: any = (castSpell as any)(game.seats, game.state, 1, 'shock', getCardSpellDefinition(shock), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      expect(JSON.stringify(game.seats[0].manaCounters)).toBe(manaBefore)
      game.drain(['decline'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(1, 'exileCards')).toContain('shock'); expect(game.zone(1, 'graveyardCards')).not.toContain('shock')
    })
    it('a growing power offers a bigger spell; with no legal card there is no target', () => {
      const none = table(); none.put(1, 'Dreadhorde Arcanist', 'arcanist'); none.put(1, 'Divination', 'divination', 'graveyardCards')
      attack(none, 'arcanist')
      expect(JSON.stringify(none.state.pendingKeywordChoice?.decision?.options ?? [])).not.toContain('divination')
    })
  })
})

describe("v1l-rocco-and-temur-charm", () => {
  // V1L: Rocco, Cabaretti Caterer; Temur Charm.
  const NAMES = ['Rocco, Cabaretti Caterer', 'Temur Charm', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Dark Ritual', 'Shivan Dragon', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V1L Rocco, Cabaretti Caterer', () => {
    const setup = () => {
      const game = table()
      for (const [id, name] of [['elves', 'Llanowar Elves'], ['bears', 'Grizzly Bears'], ['giant', 'Hill Giant'], ['forest', 'Forest']] as const) game.put(1, name, id, 'mainDeck')
      return game
    }
    it('cast with X = 2, it fetches a creature card with mana value 2 or less onto the battlefield (not a bigger creature, not a land)', () => {
      const game = setup()
      const cast = game.cast('Rocco, Cabaretti Caterer', {}, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['yes', 'bears'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'giant')).toBeUndefined(); expect(game.onBattlefield(1, 'elves')).toBeUndefined()
    })
    it('declined, nothing is fetched; put onto the battlefield other than by casting, nothing happens', () => {
      const declined = setup()
      const cast = declined.cast('Rocco, Cabaretti Caterer', {}, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      declined.trigger(cast.events ?? []); declined.drain(['no'])
      expect(declined.onBattlefield(1, 'bears')).toBeUndefined()
      const notCast = setup()
      notCast.enter('Rocco, Cabaretti Caterer', 'rocco', 1)
      expect(notCast.state.stack).toHaveLength(0); expect(notCast.state.pendingKeywordChoice ?? null).toBeNull()
    })
  })

  describe('V1L Temur Charm', () => {
    it('mode 1: +1/+1 and it fights a creature you do not control', () => {
      const game = table(); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Temur Charm', { targetCardId: 'mine', secondTargetCardId: 'bears' }, { modeIndexes: [0] })
      expect(game.find('bears')).toBeUndefined(); expect(game.find('mine').damageMarked).toBe(2); expect(game.view(game.find('mine')).power).toBe(4)
      const own = table(); own.put(1, 'Hill Giant', 'mine'); own.put(1, 'Grizzly Bears', 'also')
      expect(own.cast('Temur Charm', { targetCardId: 'mine', secondTargetCardId: 'also' }, { modeIndexes: [0] }).ok).toBe(false)
    })
    it('mode 2: counters a spell unless its controller pays {3}', () => {
      const game = table(); expect(game.castRaw(2, 'Dark Ritual', 'ritual').ok).toBe(true)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const reply = game.cast('Temur Charm', { stackObjectId: game.state.stack[0].id }, { modeIndexes: [1] }); expect(reply.ok, reply.error).toBe(true)
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('ritual')
    })
    it('mode 3: creatures with power 3 or less can not block this turn; creatures with power 4 or more can', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'attacker'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Shivan Dragon', 'dragon'); game.put(2, 'Serra Angel', 'angel')
      game.run('Temur Charm', {}, { modeIndexes: [2] })
      attack(game, 'attacker')
      expect((declareBlocker as any)(game.seats, game.state, 2, 'giant', 'attacker').ok).toBe(false)
      expect((declareBlocker as any)(game.seats, game.state, 2, 'angel', 'attacker').ok).toBe(true)
      expect((declareBlocker as any)(game.seats, game.state, 2, 'dragon', 'attacker').ok).toBe(true)
    })
  })
})

describe("v1m-storm-copies-and-daredevil", () => {
  // V1M: Hatut Zeraze Strike Force, Empyrial Storm, Dire Fleet Daredevil.
  const NAMES = ['Hatut Zeraze Strike Force', 'Empyrial Storm', 'Dire Fleet Daredevil', 'Sol Ring', 'Pacifism', 'Grizzly Bears', 'Lightning Bolt', 'Giant Growth', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('V1M Empyrial Storm', () => {
    it('creates a 4/4 flying Angel; cast after your commander was cast twice, it is copied twice', () => {
      const none = table(); none.run('Empyrial Storm')
      expect(none.tokens(1, 'Angel')).toHaveLength(1)
      const angel = none.view(none.tokens(1, 'Angel')[0])
      expect([angel.power, angel.toughness]).toEqual([4, 4]); expect(angel.keywords).toContain('Flying')
      const two = table(); two.seats[0].commanderCastCounts = { commander: 2 }
      two.run('Empyrial Storm')
      expect(two.tokens(1, 'Angel')).toHaveLength(3)
    })
    it("another player's commander casts do not count", () => {
      const game = table(); game.seats[1].commanderCastCounts = { commander: 3 }
      game.run('Empyrial Storm')
      expect(game.tokens(1, 'Angel')).toHaveLength(1)
    })
  })

  describe('V1M Hatut Zeraze Strike Force', () => {
    it('enters: destroy up to one target artifact or enchantment (not a creature)', () => {
      const game = table(); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Pacifism', 'pacifism')
      const cast = game.cast('Hatut Zeraze Strike Force'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 6 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(options).toContain('"ring"'); expect(options).toContain('"pacifism"'); expect(options).not.toContain('"bears"')
      game.answer(1, { value: 'ring' })
      game.drain()
      expect(game.find('ring')).toBeUndefined(); expect(game.find('pacifism')).toBeTruthy(); expect(game.find('bears')).toBeTruthy()
    })
    it('cast after your commander was cast once, the copy also enters: two Hatuts and two enter triggers', () => {
      const game = table(); game.seats[0].commanderCastCounts = { commander: 1 }; game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Pacifism', 'pacifism')
      const cast = game.cast('Hatut Zeraze Strike Force'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['ring', 'pacifism'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hatut Zeraze Strike Force')).toHaveLength(2)
      expect(game.find('ring')).toBeUndefined(); expect(game.find('pacifism')).toBeUndefined()
    })
  })

  describe('V1M Dire Fleet Daredevil', () => {
    it("enters: exiles an instant or sorcery card from an opponent's graveyard and lets you cast it this turn with mana of any type", () => {
      const game = table(); game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Giant Growth', 'growth', 'graveyardCards')
      game.enter('Dire Fleet Daredevil', 'daredevil', 1)
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(options).toContain('"bolt"'); expect(options).not.toContain('"bears"'); expect(options).not.toContain('"growth"')
      game.drain(['bolt'])
      const exiled = game.seats[1].exileCards.find((card: any) => card.id === 'bolt') ?? game.seats[0].exileCards.find((card: any) => card.id === 'bolt')
      expect(exiled?.landImpulsePermission).toMatchObject({ controllerSeatId: 1, duration: 'endOfCurrentTurn', kind: 'castNonland', anyTypeMana: true })
      expect(game.zone(2, 'graveyardCards')).not.toContain('bolt')
    })
  })
})

describe("v1n-tragic-trajectory", () => {
  // V1N: Tragic Trajectory.
  const NAMES = ['Tragic Trajectory', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Pacifism', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('V1N Tragic Trajectory', () => {
    it('-2/-2, or -10/-10 with void', () => {
      const plain = table(); plain.put(2, 'Serra Angel', 'angel')
      plain.run('Tragic Trajectory', { targetCardId: 'angel' })
      expect(size(plain, 'angel')).toEqual([2, 2])
      const voided = table(); voided.put(2, 'Serra Angel', 'angel'); voided.state.nonlandPermanentLeftBattlefieldThisTurn = true
      voided.run('Tragic Trajectory', { targetCardId: 'angel' })
      expect(voided.find('angel')).toBeUndefined()
    })
    it('a spell warped this turn is void too', () => {
      const warped = table(); warped.put(2, 'Serra Angel', 'angel'); warped.state.spellWarpedThisTurn = true
      const cast = warped.cast('Tragic Trajectory', { targetCardId: 'angel' }); expect(cast.ok, cast.error).toBe(true)
      warped.drain()
      expect(warped.find('angel')).toBeUndefined()
    })
  })
})

describe("v1q-necropanther", () => {
  // V1Q Necropanther.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Necropanther', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Serra Angel'])
  })

  describe('V1Q Necropanther', () => {
    it('cast for its mutate cost over a non-Human creature you own, it returns a creature card with mana value 3 or less from your graveyard to the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'host'); game.put(1, 'Llanowar Elves', 'elves', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Serra Angel', 'theirs', 'graveyardCards')
      const cast = game.cast('Necropanther', { targetCardId: 'host' }, { mutate: true, mutateTop: true }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 6 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      const options = JSON.stringify(game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(options).toContain('"elves"'); expect(options).not.toContain('"giant"'); expect(options).not.toContain('"theirs"')
      game.drain(['elves'])
      expect(game.onBattlefield(1, 'elves')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
    })
    it('cast normally (not mutating), nothing is returned', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Llanowar Elves', 'elves', 'graveyardCards')
      const cast = game.cast('Necropanther', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.onBattlefield(1, 'elves')).toBeUndefined()
    })
  })
})

describe("v1r-two-target-modes-with-mode-count", () => {
  // V1R: HULK SMASH!, Go Nuts!, Markov Retribution: a mode with two targets in a spell with a mode count.
  const NAMES = ['HULK SMASH!', 'Go Nuts!', 'Markov Retribution', 'Grizzly Bears', 'Hill Giant', 'Colossal Dreadmaw', 'Sol Ring', 'Captivating Vampire', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const card of cards.values()) { const teamwork = /^Teamwork (\d+)/m.exec(card.oracle_text ?? ''); if (teamwork) card.keywordValues = { Teamwork: Number(teamwork[1]) } }
  })
  const table = () => familyTable(cards) as any
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('V1R HULK SMASH!', () => {
    const setup = () => { const game = table(); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Colossal Dreadmaw', 'mate'); return game }
    it('one mode: your creature deals damage equal to its power to a creature an opponent controls', () => {
      const game = setup()
      game.run('HULK SMASH!', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'mine', secondTargetCardId: 'theirs' } } })
      expect(game.find('theirs')).toBeUndefined(); expect(game.find('mine').damageMarked ?? 0).toBe(0); expect(game.find('ring')).toBeTruthy()
    })
    it('both modes only with teamwork; the creatures are tapped as the cost', () => {
      const refused = setup()
      expect(refused.cast('HULK SMASH!', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'ring' }, 1: { targetCardId: 'mine', secondTargetCardId: 'theirs' } } }).ok).toBe(false)
      const game = setup()
      const cast = game.cast('HULK SMASH!', {}, { modeIndexes: [0, 1], teamworkCardIds: ['mate'], modeTargets: { 0: { targetCardId: 'ring' }, 1: { targetCardId: 'mine', secondTargetCardId: 'theirs' } } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('ring')).toBeUndefined(); expect(game.find('theirs')).toBeUndefined(); expect(game.find('mate').rotation).toBe(90)
    })
    it('the second target must be a different creature an opponent controls', () => {
      const game = setup(); game.put(1, 'Grizzly Bears', 'own')
      for (const second of ['own', 'mine', undefined]) {
        expect(game.cast('HULK SMASH!', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'mine', ...(second ? { secondTargetCardId: second } : {}) } } }).ok, String(second)).toBe(false)
      }
    })
    it('the second target is checked again as it resolves: if it is gone, no damage is dealt', () => {
      const game = setup()
      const cast = game.cast('HULK SMASH!', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'mine', secondTargetCardId: 'theirs' } } }); expect(cast.ok, cast.error).toBe(true)
      game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'theirs')
      game.drain()
      expect(game.find('mine')).toBeTruthy(); expect(game.find('ring')).toBeTruthy()
    })
  })

  describe('V1R Go Nuts!', () => {
    it('a +1/+1 counter, or with teamwork both: the counter and a fight', () => {
      const one = table(); one.put(1, 'Grizzly Bears', 'bears')
      one.run('Go Nuts!', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bears' } } })
      expect(size(one, 'bears')).toEqual([3, 3])
      const both = table(); both.put(1, 'Serra Angel', 'angel'); both.put(1, 'Colossal Dreadmaw', 'mate'); both.put(2, 'Hill Giant', 'giant')
      both.run('Go Nuts!', {}, { modeIndexes: [0, 1], teamworkCardIds: ['mate'], modeTargets: { 0: { targetCardId: 'angel' }, 1: { targetCardId: 'angel', secondTargetCardId: 'giant' } } })
      expect(size(both, 'angel')).toEqual([5, 5]); expect(both.find('giant')).toBeUndefined(); expect(both.find('angel').damageMarked).toBe(3)
    })
  })

  describe('V1R Markov Retribution', () => {
    const setup = () => { const game = table(); game.put(1, 'Captivating Vampire', 'vamp'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel'); return game }
    it('mode 1: creatures you control get +1/+0 until end of turn', () => {
      const game = setup()
      game.run('Markov Retribution', {}, { modeIndexes: [0] })
      expect(size(game, 'bears')).toEqual([3, 2]); expect(size(game, 'angel')).toEqual([4, 4])
    })
    it('both modes: the Vampire deals damage equal to its (new) power to another target creature', () => {
      const game = setup()
      game.run('Markov Retribution', {}, { modeIndexes: [0, 1], modeTargets: { 1: { targetCardId: 'vamp', secondTargetCardId: 'angel' } } })
      expect(game.find('angel').damageMarked).toBe(3)
    })
    it('mode 2 needs a Vampire you control and a different creature', () => {
      const game = setup()
      expect(game.cast('Markov Retribution', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'bears', secondTargetCardId: 'angel' } } }).ok).toBe(false)
      expect(game.cast('Markov Retribution', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'vamp', secondTargetCardId: 'vamp' } } }).ok).toBe(false)
      expect(game.cast('Markov Retribution', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'vamp', secondTargetCardId: 'bears' } } }).ok).toBe(true)
    })
  })
})

describe("v1s-gravegouger", () => {
  // V1S Gravegouger.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Gravegouger', 'Grizzly Bears', 'Hill Giant', 'Island']) })

  describe('V1S Gravegouger', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'a', 'graveyardCards'); game.put(2, 'Hill Giant', 'b', 'graveyardCards'); game.put(2, 'Island', 'c', 'graveyardCards'); game.put(1, 'Island', 'mine', 'graveyardCards')
      return game
    }
    it('enters: exiles up to two cards from a single graveyard; when it leaves they go back to their owners\' graveyards', () => {
      const game = setup()
      game.enter('Gravegouger', 'gouger', 1)
      game.drain([['a', 'b']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['a', 'b'])); expect(game.zone(2, 'graveyardCards')).toEqual(['c'])
      game.kill('gouger'); game.drain()
      expect(game.zone(2, 'exileCards')).toHaveLength(0)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b', 'c']))
      expect(game.zone(1, 'graveyardCards')).toContain('gouger')
    })
    it('the cards of two graveyards cannot both be chosen; none is allowed', () => {
      const game = setup()
      game.enter('Gravegouger', 'gouger', 1)
      expect(() => game.answer(1, { values: ['a', 'mine'], cardIds: ['a', 'mine'] })).toThrow()
      game.answer(1, { values: [] })
      game.drain()
      expect(game.zone(2, 'exileCards')).toHaveLength(0)
    })
  })
})

describe("v1t-razia-boros-archangel", () => {
  // V1T Razia, Boros Archangel.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Razia, Boros Archangel', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt']) })
  const activate = (game: any, first: string, second: string) => {
    game.mana()
    return (activateLandAbility as any)(game.seats, game.state, 1, 'razia', 0, first, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, second)
  }

  describe('V1T Razia, Boros Archangel', () => {
    const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Razia, Boros Archangel', 'razia'); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'theirs'); return game }
    const bolt = (game: any, targetCardId: string) => { const cast = game.castRaw(2, 'Lightning Bolt', `bolt-${targetCardId}`, { targetCardId }); expect(cast.ok, cast.error).toBe(true); game.drain() }
    it('{T}: the next 3 damage that would be dealt to your creature this turn is dealt to another target creature instead', () => {
      const game = setup()
      const result = activate(game, 'mine', 'angel'); expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.find('razia').rotation).toBe(90)
      bolt(game, 'mine')
      expect(game.find('mine').damageMarked ?? 0).toBe(0); expect(game.find('angel').damageMarked).toBe(3)
      // The shield was used up: a second Lightning Bolt kills the Hill Giant.
      bolt(game, 'mine')
      expect(game.find('mine')).toBeUndefined()
    })
    it('the first target must be a creature you control, and the second a different creature', () => {
      const game = setup()
      expect(activate(game, 'theirs', 'angel').ok).toBe(false)
      expect(activate(game, 'mine', 'mine').ok).toBe(false)
    })
  })
})

describe("v2a-first-names", () => {
  // V2A: Knickknack Ouphe, Tar Fiend, Marrow Chomper, Flourishing Bloom-Kin.
  const NAMES = ['Knickknack Ouphe', 'Tar Fiend', 'Marrow Chomper', 'Flourishing Bloom-Kin', 'Grizzly Bears', 'Island', 'Forest', 'Hill Giant', 'Pacifism', 'Rancor', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The catalog's keyword values are left out of the test card map.
    for (const name of ['Tar Fiend', 'Marrow Chomper']) cards.get(name).keywordValues = { Devour: 2 }
    for (const profile of await loadCommanderCardProfiles(['Flourishing Bloom-Kin']) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const fresh = () => familyTable(cards) as any
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = []
    // `put` adds to the top: the first name ends up on top.
    names.map((name, index) => [name, index] as const).reverse().forEach(([name, index]) => game.put(1, name, `lib${index}`, 'mainDeck'))
  }

  describe('V2A Knickknack Ouphe', () => {
    it('enters with X counters and puts Auras of mana value X or less from the top X onto the battlefield, the rest on the bottom', () => {
      const game = fresh()
      library(game, ['Pacifism', 'Rancor', 'Island', 'Island', 'Island', 'Island'])
      const cast = game.cast('Knickknack Ouphe', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['lib0']])
      expect(game.zone(1, 'battlefieldCards')).toContain('lib0')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('lib1')
      const rest = game.zone(1, 'mainDeck')
      expect(rest).not.toContain('lib0')
      expect(rest[0]).toBe('lib1')
    })
    it('puts no Aura with a mana value above X', () => {
      const game = fresh()
      library(game, ['Rancor', 'Island', 'Island'])
      const cast = game.cast('Knickknack Ouphe', {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('lib0')
    })
  })

  describe('V2A devour', () => {
    const devoured = (name: string, sacrifice: string[], answers: string[] = []) => {
      const game = fresh()
      for (const id of sacrifice) game.put(1, 'Grizzly Bears', id)
      for (let index = 0; index < 4; index += 1) game.put(2, 'Island', `hand${index}`, 'handCards')
      const cast = game.cast(name)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // With no creature to sacrifice the devour choice is not offered.
      drainStrings(game, [...(sacrifice.length ? [sacrifice.join(',')] : []), ...answers])
      return game
    }
    it('Tar Fiend: the target player discards a card for each creature devoured', () => {
      const game = devoured('Tar Fiend', ['b1', 'b2'], ['2'])
      expect(game.zone(2, 'graveyardCards')).toHaveLength(2)
      expect(game.zone(2, 'handCards')).toHaveLength(2)
    })
    it('Tar Fiend with no creature devoured makes nobody discard', () => {
      const game = devoured('Tar Fiend', [], ['2'])
      expect(game.zone(2, 'graveyardCards')).toHaveLength(0)
    })
    it('Marrow Chomper gains 2 life for each creature devoured', () => {
      expect(devoured('Marrow Chomper', ['b1', 'b2', 'b3']).seats[0].lifeTotal).toBe(26)
      expect(devoured('Marrow Chomper', []).seats[0].lifeTotal).toBe(20)
    })
  })

  describe('V2A Flourishing Bloom-Kin', () => {
    it('gets +1/+1 for each Forest you control, none for an opponent\'s Forest', () => {
      const game = fresh()
      game.put(1, 'Flourishing Bloom-Kin', 'kin')
      expect(game.view(game.find('kin')).power).toBe(0)
      game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2'); game.put(2, 'Forest', 'theirs')
      expect([game.view(game.find('kin')).power, game.view(game.find('kin')).toughness]).toEqual([2, 2])
    })
    it('turning it face up searches for up to two Forests: one onto the battlefield tapped, the other into your hand', () => {
      const game = fresh()
      library(game, ['Forest', 'Island', 'Forest', 'Island'])
      game.mana()
      const cast: any = game.castRaw(1, 'Flourishing Bloom-Kin', 'kin', {}, { disguise: true })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('kin').isFlipped).toBe(true)
      game.state.prioritySeatId = 1
      const turned: any = activateKeywordAbility(game.seats, game.state, 1, 'kin', 'disguise', undefined, getBattlefieldTriggeredAbilities)
      expect(turned.ok, turned.error).toBe(true)
      game.trigger(turned.events ?? [])
      game.drain([['lib0', 'lib2']])
      const fields = game.zone(1, 'battlefieldCards').filter((id: string) => id.startsWith('lib'))
      expect(fields).toHaveLength(1)
      expect(game.find(fields[0]).rotation).toBe(90)
      expect(game.zone(1, 'handCards').filter((id: string) => id.startsWith('lib'))).toHaveLength(1)
    })
  })
})

describe("v2b-bargain-overload-hideaway", () => {
  // V2B/V2C: Watcher for Tomorrow (hideaway), Realm-Scorcher Hellkite (bargained mana), Dina's Guidance (hand or graveyard).
  const NAMES = ['Watcher for Tomorrow', 'Realm-Scorcher Hellkite', "Dina's Guidance", 'Grizzly Bears', 'Serra Angel', 'Hill Giant', 'Island', 'Sol Ring', 'Shock', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(['Watcher for Tomorrow', 'Realm-Scorcher Hellkite']) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const fresh = () => familyTable(cards) as any
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = []
    names.map((name, index) => [name, index] as const).reverse().forEach(([name, index]) => game.put(1, name, `lib${index}`, 'mainDeck'))
  }

  describe('V2B Watcher for Tomorrow', () => {
    it('hides a card on entering and puts it into its owner\'s hand when it leaves the battlefield', () => {
      const game = fresh()
      library(game, ['Grizzly Bears', 'Serra Angel', 'Hill Giant', 'Island', 'Island'])
      game.run('Watcher for Tomorrow', {}, {}, ['lib1'])
      expect(game.find('Watcher for Tomorrow-spell').rotation).toBe(90)
      expect(game.zone(1, 'exileCards')).toEqual(['lib1'])
      game.kill('Watcher for Tomorrow-spell')
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('lib1')
      expect(game.zone(1, 'exileCards')).not.toContain('lib1')
    })
  })

  describe('V2B Realm-Scorcher Hellkite', () => {
    it('bargained: adds four mana of the colors chosen', () => {
      const game = fresh()
      game.put(1, 'Sol Ring', 'ring')
      game.mana()
      const cast = game.castRaw(1, 'Realm-Scorcher Hellkite', 'dragon', {}, { bargainSacrificeCardId: 'ring' })
      expect(cast.ok, cast.error).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.resolve(); game.resolve()
      game.drain(['W', 'W', 'G', 'U'])
      expect(game.seats[0].manaCounters.white).toBe(2)
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(game.seats[0].manaCounters.blue).toBe(1)
      expect(game.zone(1, 'battlefieldCards')).not.toContain('ring')
    })
    it('not bargained: adds nothing, and its ability pings for {1}{R}', () => {
      const game = fresh()
      game.mana()
      const cast = game.castRaw(1, 'Realm-Scorcher Hellkite', 'dragon', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.drain()
      expect(Object.values(game.seats[0].manaCounters).reduce((total: number, value: any) => total + value, 0)).toBe(0)
      game.act('dragon', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })

  describe("V2C Dina's Guidance", () => {
    const guide = (destination: string) => {
      const game = fresh()
      library(game, ['Island', 'Grizzly Bears', 'Serra Angel'])
      game.run("Dina's Guidance", {}, {}, [destination, ['lib2']])
      return game
    }
    it('puts the creature card into your hand or your graveyard, as chosen', () => {
      expect(guide('hand').zone(1, 'handCards')).toContain('lib2')
      const yard = guide('graveyard')
      expect(yard.zone(1, 'graveyardCards')).toContain('lib2')
      expect(yard.zone(1, 'handCards')).not.toContain('lib2')
    })
  })
})

describe("v2d-spells-and-triggers", () => {
  // V2D: Noble Benefactor (each player may search).
  const NAMES = ['Noble Benefactor', 'Hill Giant', 'Shock', 'Grizzly Bears', 'Serra Angel', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('V2D Noble Benefactor', () => {
    it('when it dies each player may search for a card; both who searched put it into hand', () => {
      const game = fresh()
      game.put(1, 'Noble Benefactor', 'noble')
      game.seats[0].mainDeck = []; game.seats[1].mainDeck = []
      game.put(1, 'Serra Angel', 'mine', 'mainDeck'); game.put(2, 'Forest', 'theirs', 'mainDeck')
      game.kill('noble')
      game.drain([['mine'], ['theirs']])
      expect(game.zone(1, 'handCards')).toContain('mine')
      expect(game.zone(2, 'handCards')).toContain('theirs')
    })
    it('a player may decline to search', () => {
      const game = fresh()
      game.put(1, 'Noble Benefactor', 'noble')
      game.seats[0].mainDeck = []; game.seats[1].mainDeck = []
      game.put(1, 'Serra Angel', 'mine', 'mainDeck'); game.put(2, 'Forest', 'theirs', 'mainDeck')
      game.kill('noble')
      game.resolve()
      // Seat 1 takes a card; seat 2 declines (no card).
      for (let guard = 0; guard < 8; guard += 1) {
        const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
        if (!searching) { if (game.state.stack.length) { game.resolve(); continue } break }
        const result: any = resolveLandcycling(searching, searching.id === 1 ? 'mine' : null, Math.random, false, game.state, game.seats)
        expect(result.ok, result.error).toBe(true)
      }
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('mine')
      expect(game.zone(2, 'handCards')).not.toContain('theirs')
    })
  })
})

describe("v2e-upkeep-triggers", () => {
  // V2E: Paladin of Atonement (each upkeep, if you lost life last turn).
  let cards: Map<string, any>
  const NAMES = ['Paladin of Atonement', 'Shock', 'Grizzly Bears', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  // Ends this turn and runs to the next turn's upkeep (the opponent's), its triggers on the stack.
  const nextUpkeep = (game: any, seatId = 2) => {
    advance(game, 'postcombatMain')
    drain(game)
    runTo(game, 'upkeep')
    expect(game.state.step).toBe('upkeep')
    expect(game.state.activeSeatId).toBe(seatId)
  }
  const counters = (game: any) => game.onBattlefield(1, 'paladin').plusOneCounters ?? 0

  describe('V2E Paladin of Atonement', () => {
    it('gets a +1/+1 counter at the next upkeep when you lost life last turn, and none when only an opponent did', () => {
      const lost = table()
      lost.put(1, 'Paladin of Atonement', 'paladin')
      expect(lost.cast(1, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(lost)
      nextUpkeep(lost)
      drain(lost)
      expect(counters(lost)).toBe(1)
      const other = table()
      other.put(1, 'Paladin of Atonement', 'paladin')
      expect(other.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(other)
      nextUpkeep(other)
      drain(other)
      expect(counters(other)).toBe(0)
    })
    it('when it dies you gain life equal to its toughness (counters included)', () => {
      const game = table()
      const paladin = game.put(1, 'Paladin of Atonement', 'paladin')
      paladin.plusOneCounters = 2
      expect(game.view(game.onBattlefield(1, 'paladin')).toughness).toBe(3)
      kill(game, 'paladin')
      drain(game)
      expect(game.onBattlefield(1, 'paladin')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(23)
    })
  })
})

describe("v2f-damage-redirect-auras", () => {
  // V2F: Pariah and With Great Power . . . (damage to you is dealt to the enchanted creature instead).
  const NAMES = ['Pariah', 'With Great Power . . .', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Rancor', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('V2F Pariah', () => {
    const setup = () => {
      const game = fresh()
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Pariah', { targetCardId: 'giant' })
      return game
    }
    it('damage that would be dealt to you is dealt to the enchanted creature instead', () => {
      const game = setup()
      game.run('Shock', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.find('giant').damageMarked).toBe(2)
    })
    it('does not change damage to other players or to your creatures', () => {
      const game = setup()
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
    })
    it('an opponent controlling the enchanted creature redirects the damage to it, not the Aura\'s owner', () => {
      const game = fresh()
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Pariah', { targetCardId: 'theirs' })
      game.run('Shock', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.find('theirs')).toBeUndefined()
    })
    it('without the Aura attached the damage is dealt to you', () => {
      const game = setup()
      game.kill('giant')
      game.run('Shock', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(18)
    })
  })

  describe('V2F With Great Power . . .', () => {
    it('gives +2/+2 for each Aura and Equipment attached to the enchanted creature (itself included) and redirects damage', () => {
      const game = fresh()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('With Great Power . . .', { targetCardId: 'bears' })
      expect([game.view(game.find('bears')).power, game.view(game.find('bears')).toughness]).toEqual([4, 4])
      game.run('Rancor', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).power).toBe(2 + 2 * 2 + 2)
      game.run('Shock', { targetSeatId: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.find('bears').damageMarked).toBe(2)
    })
    it('can enchant only a creature you control', () => {
      const game = fresh()
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('With Great Power . . .', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })
})

describe("v2g-energy-returns-and-denizen", () => {
  // V2G: Annie Flash, the Veteran, Aetherstorm Roc, Deepwood Denizen.
  const NAMES = ['Annie Flash, the Veteran', 'Aetherstorm Roc', 'Deepwood Denizen', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('V2G Annie Flash, the Veteran', () => {
    const setup = () => {
      const game = fresh()
      game.put(1, 'Grizzly Bears', 'cheap', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Sol Ring', 'ring', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      return game
    }
    it('cast: returns a permanent card with mana value 3 or less from your graveyard tapped', () => {
      const game = setup()
      game.run('Annie Flash, the Veteran', {}, {}, ['ring'])
      expect(game.find('ring')).toBeDefined()
      expect(game.find('ring').rotation).toBe(90)
      expect(game.zone(1, 'graveyardCards')).not.toContain('ring')
    })
    it('only your own graveyard\'s permanent cards of mana value 3 or less are offered', () => {
      const game = setup()
      const cast = game.cast('Annie Flash, the Veteran')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.offered().sort()).toEqual(['cheap', 'ring'])
    })
    it('it does not return a card when it enters without being cast', () => {
      const game = setup()
      game.put(1, 'Annie Flash, the Veteran', 'annie', 'handCards')
      game.enter('Annie Flash, the Veteran', 'annie2')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['cheap', 'angel', 'ring']))
    })
    it('whenever it becomes tapped, exile the top two cards and you may play them this turn', () => {
      const game = setup()
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'top1', 'mainDeck'); game.put(1, 'Forest', 'top2', 'mainDeck'); game.put(1, 'Island', 'deep', 'mainDeck')
      game.put(1, 'Annie Flash, the Veteran', 'annie')
      game.attack('annie')
      game.drain()
      // `put` adds to the top: the last two put are the top two cards.
      expect(game.zone(1, 'exileCards').sort()).toEqual(['deep', 'top2'])
      expect(game.seats[0].exileCards.every((card: any) => card.landImpulsePermission)).toBe(true)
      expect(game.zone(1, 'mainDeck')).toContain('top1')
    })
  })

  describe('V2G Aetherstorm Roc', () => {
    it('you get {E} when it or another creature you control enters; an opponent\'s creature gives none', () => {
      const game = fresh()
      game.enter('Aetherstorm Roc', 'roc')
      game.drain()
      expect(game.seats[0].energyCounters).toBe(1)
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      expect(game.seats[0].energyCounters).toBe(2)
      game.enter('Hill Giant', 'theirs', 2)
      game.drain()
      expect(game.seats[0].energyCounters).toBe(2)
    })
    it('attacking: pay {E}{E} for a +1/+1 counter and to tap up to one defending creature', () => {
      const game = fresh()
      game.put(1, 'Aetherstorm Roc', 'roc'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Hill Giant', 'mine')
      game.seats[0].energyCounters = 3
      game.attack('roc')
      game.drain(['giant'])
      expect(game.seats[0].energyCounters).toBe(1)
      expect(game.find('roc').plusOneCounters).toBe(1)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.find('mine').rotation ?? 0).not.toBe(90)
    })
    it('with less than {E}{E} nothing happens', () => {
      const game = fresh()
      game.put(1, 'Aetherstorm Roc', 'roc'); game.put(2, 'Hill Giant', 'giant')
      game.seats[0].energyCounters = 1
      game.attack('roc')
      game.drain()
      expect(game.seats[0].energyCounters).toBe(1)
      expect(game.find('giant').rotation ?? 0).not.toBe(90)
    })
  })

  describe('V2G Deepwood Denizen', () => {
    // The mana a use of the ability spends: the pools start at 20 of each color (120 in all).
    const spent = (game: any) => {
      game.find('denizen').rotation = 0
      const result = game.activate('denizen', {})
      expect(result.ok, result.error).toBe(true)
      return 120 - (Object.values(game.seats[0].manaCounters) as number[]).reduce((total, value) => total + value, 0)
    }
    it('costs {1} less for each +1/+1 counter on creatures you control, never less than {G}', () => {
      const game = fresh()
      game.put(1, 'Deepwood Denizen', 'denizen')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(spent(game)).toBe(6)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      bears.plusOneCounters = 2
      expect(spent(game)).toBe(4)
      game.drain()
      // An opponent's counters don't count; with many counters the {G} remains.
      game.put(2, 'Hill Giant', 'theirs').plusOneCounters = 3
      expect(spent(game)).toBe(4)
      game.drain()
      bears.plusOneCounters = 9
      expect(spent(game)).toBe(1)
    })
  })
})

describe("v2h-meathook-massacre", () => {
  // V2H: The Meathook Massacre.
  const NAMES = ['The Meathook Massacre', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('V2H The Meathook Massacre', () => {
    it('each creature gets -X/-X until end of turn: yours and theirs; the creatures that die drain both ways', () => {
      const game = fresh()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('The Meathook Massacre', {}, { xValue: 2 })
      expect(game.find('mine')).toBeUndefined()
      expect(game.find('bears')).toBeUndefined()
      expect(game.find('giant')).toBeDefined()
      expect([game.view(game.find('giant')).power, game.view(game.find('giant')).toughness]).toEqual([1, 1])
      expect([game.view(game.find('angel')).power, game.view(game.find('angel')).toughness]).toEqual([2, 2])
      // The Massacre was on the battlefield as its own creatures died: one of yours (opponents lose 1) and one of theirs (you gain 1).
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
    it('later: your creature dying drains each opponent, an opponent\'s creature dying gains you life', () => {
      const game = fresh()
      game.put(1, 'The Meathook Massacre', 'massacre'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      game.kill('mine'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.kill('theirs'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('X = 0 does nothing', () => {
      const game = fresh()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('The Meathook Massacre', {}, { xValue: 0 })
      expect(game.find('bears')).toBeDefined()
    })
  })
})

describe("v2i-aura-energy-and-exile", () => {
  // V2I: Tractor Beam, Consulate Surveillance.
  const NAMES = ['Tractor Beam', 'Consulate Surveillance', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('V2I Tractor Beam', () => {
    it('taps the enchanted creature, gives you control of it and keeps it from untapping', () => {
      const game = fresh()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Tractor Beam', { targetCardId: 'giant' })
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(90)
      // It does not untap during its (new) controller's untap step; another tapped creature does.
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      advance(game, 'cleanup', 2)
      expect(game.find('bears').rotation).toBe(0)
      expect(game.find('giant').rotation).toBe(90)
    })
    it('can enchant any creature, but not a land', () => {
      const game = fresh()
      game.put(1, 'Island', 'island')
      expect(game.cast('Tractor Beam', { targetCardId: 'island' }).ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Tractor Beam', { targetCardId: 'bears' }).ok).toBe(true)
    })
  })

  describe('V2I Consulate Surveillance', () => {
    it('you get four energy; paying {E}{E} prevents all damage to you this turn from the source you chose only', () => {
      const game = fresh()
      game.run('Consulate Surveillance')
      expect(game.seats[0].energyCounters).toBe(4)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('Consulate Surveillance-spell', {}, ['giant'])
      expect(game.seats[0].energyCounters).toBe(2)
      game.attackAs(2, 'giant', 'bears')
      game.dealCombatDamage()
      game.drain()
      // The Hill Giant's 3 damage is prevented; the Grizzly Bears' 2 damage is not.
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('cannot be paid without two energy', () => {
      const game = fresh()
      game.put(1, 'Consulate Surveillance', 'surveillance')
      game.seats[0].energyCounters = 1
      expect(game.activate('surveillance', {}).ok).toBe(false)
    })
  })
})

describe("v2j-dread-slaver", () => {
  // V2J: Dread Slaver.
  const NAMES = ['Dread Slaver', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('V2J Dread Slaver', () => {
    it('a creature it damaged this turn that dies returns under your control as a black Zombie', () => {
      const game = fresh()
      game.put(1, 'Dread Slaver', 'slaver'); game.put(2, 'Hill Giant', 'giant')
      game.attack('slaver')
      game.drain()
      game.runTo('declareBlockers')
      block(game, 'giant', 'slaver')
      game.pass(1); game.pass(2)
      game.dealCombatDamage()
      game.drain()
      // The blocking Hill Giant took lethal damage from Dread Slaver and came back on your side.
      expect(game.seatOf('giant')).toBe(1)
      expect(game.zone(2, 'graveyardCards')).not.toContain('giant')
      const view = game.view(game.find('giant'))
      expect(view.colors).toContain('B')
      expect(view.typeLine).toMatch(/Zombie/)
    })
    it('a creature it did not damage dies for good', () => {
      const game = fresh()
      game.put(1, 'Dread Slaver', 'slaver'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.kill('bears')
      game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
  })
})

describe("v2k-alms", () => {
  // V2K: Alms.
  const NAMES = ['Alms', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('V2K Alms', () => {
    const setup = () => {
      const game = fresh()
      game.put(1, 'Alms', 'alms'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'older', 'graveyardCards'); game.put(1, 'Hill Giant', 'top', 'graveyardCards')
      return game
    }
    it('exiles the top card of your graveyard as a cost and prevents the next 1 damage to the target creature', () => {
      const game = setup()
      game.act('alms', { targetCardId: 'bears', costPayments: [{ cardIds: ['top'] }] })
      expect(game.zone(1, 'exileCards')).toEqual(['top'])
      expect(game.zone(1, 'graveyardCards')).toContain('older')
      game.run('Shock', { targetCardId: 'bears' })
      // Shock deals 2, 1 is prevented: the 2/2 Bears survive with 1 damage.
      expect(game.find('bears')).toBeDefined()
      expect(game.find('bears').damageMarked).toBe(1)
    })
    it('the prevention is used up by the first damage; a second source deals its damage', () => {
      const game = setup()
      game.act('alms', { targetCardId: 'bears', costPayments: [{ cardIds: ['top'] }] })
      game.run('Shock', { targetCardId: 'bears' })
      game.state.stack.length = 0
      game.run('Lightning Bolt', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeUndefined()
    })
    it('only the top card of the graveyard can be exiled', () => {
      const game = setup()
      expect(game.activate('alms', { targetCardId: 'bears', costPayments: [{ cardIds: ['older'] }] }).ok).toBe(false)
    })
    it('cannot be activated with an empty graveyard', () => {
      const game = fresh()
      game.put(1, 'Alms', 'alms'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('alms', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("v2l-day-night-triggers", () => {
  // V2L: the trigger family "whenever day becomes night or night becomes day" on Firmament Sage, Component Collector, Sunstreak Phoenix and Gavony Dawnguard.
  const NAMES = ['Firmament Sage', 'Component Collector', 'Sunstreak Phoenix', 'Gavony Dawnguard', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  // The turn ends and the next one's upkeep begins: day becomes night when the active player cast no spell in the turn (731.2a), night becomes day after two or more.
  const toNextUpkeep = (game: any) => {
    game.step('postcombatMain')
    game.drain()
    game.runTo('upkeep')
  }
  const castSpells = (game: any, count: number) => {
    for (let index = 0; index < count; index += 1) {
      game.mana()
      const cast = game.castRaw(1, 'Grizzly Bears', `spell${index}`, {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
    }
  }
  const hand = (game: any) => game.zone(1, 'handCards').length
  const withDay = (name: string, id: string, state: 'day' | 'night' = 'day') => {
    const game = fresh()
    game.put(1, name, id)
    game.state.dayNight = state
    return game
  }

  describe('V2L enters: it becomes day if it is neither', () => {
    it('sets day when neither, and changes nothing when it is already night', () => {
      const game = fresh()
      game.run('Firmament Sage')
      expect(game.state.dayNight).toBe('day')
      const night = fresh()
      night.state.dayNight = 'night'
      night.run('Firmament Sage')
      expect(night.state.dayNight).toBe('night')
      expect(hand(night)).toBe(0)
    })
  })

  describe('V2L Firmament Sage', () => {
    it('draws a card whenever day becomes night, and whenever night becomes day', () => {
      const game = withDay('Firmament Sage', 'sage')
      toNextUpkeep(game)
      expect(game.state.dayNight).toBe('night')
      game.drain()
      expect(hand(game)).toBe(1)
      const back = withDay('Firmament Sage', 'sage', 'night')
      castSpells(back, 2)
      toNextUpkeep(back)
      expect(back.state.dayNight).toBe('day')
      back.drain()
      expect(hand(back)).toBe(1)
    })
    it('does not draw when day stays day', () => {
      const game = withDay('Firmament Sage', 'sage')
      castSpells(game, 1)
      toNextUpkeep(game)
      game.drain()
      expect(game.state.dayNight).toBe('day')
      expect(hand(game)).toBe(0)
    })
  })

  describe('V2L Component Collector', () => {
    it('you may tap or untap target nonland permanent', () => {
      const game = withDay('Component Collector', 'collector')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'land')
      toNextUpkeep(game)
      game.drain(['giant', 'yes', 'tap'])
      expect(game.find('giant').rotation).toBe(90)
      expect(game.find('land').rotation ?? 0).not.toBe(90)
    })
    it('untaps when asked, and declining does nothing', () => {
      const game = withDay('Component Collector', 'collector')
      game.put(2, 'Hill Giant', 'giant').rotation = 90
      toNextUpkeep(game)
      game.drain(['giant', 'yes', 'untap'])
      expect(game.find('giant').rotation).toBe(0)
      const decline = withDay('Component Collector', 'collector')
      decline.put(2, 'Hill Giant', 'giant')
      toNextUpkeep(decline)
      decline.drain(['giant', 'no'])
      expect(decline.find('giant').rotation ?? 0).toBe(0)
    })
  })

  describe('V2L Sunstreak Phoenix', () => {
    it('from the graveyard: pay {1}{R} to return it to the battlefield tapped', () => {
      const game = fresh()
      game.state.dayNight = 'day'
      game.put(1, 'Sunstreak Phoenix', 'phoenix', 'graveyardCards')
      toNextUpkeep(game)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }
      game.drain(['pay'])
      expect(game.find('phoenix')).toBeDefined()
      expect(game.find('phoenix').rotation).toBe(90)
    })
    it('declining to pay leaves it in the graveyard', () => {
      const game = fresh()
      game.state.dayNight = 'day'
      game.put(1, 'Sunstreak Phoenix', 'phoenix', 'graveyardCards')
      toNextUpkeep(game)
      game.drain(['decline'])
      expect(game.find('phoenix')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('phoenix')
    })
  })

  describe('V2L Gavony Dawnguard', () => {
    it('looks at the top four, may take a creature card with mana value 3 or less, the rest on the bottom', () => {
      const game = withDay('Gavony Dawnguard', 'guard')
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'a', 'mainDeck'); game.put(1, 'Island', 'b', 'mainDeck'); game.put(1, 'Serra Angel', 'big', 'mainDeck'); game.put(1, 'Grizzly Bears', 'small', 'mainDeck')
      game.put(1, 'Forest', 'deep', 'mainDeck')
      toNextUpkeep(game)
      // The top four are Forest, Grizzly Bears, Serra Angel and Island; the rest go to the bottom in the order chosen.
      game.drain([['small'], ['deep', 'big', 'b']])
      expect(game.zone(1, 'handCards')).toContain('small')
      expect(game.zone(1, 'mainDeck')).toHaveLength(4)
      expect(game.zone(1, 'mainDeck')).toContain('big')
    })
    it('a creature card with mana value above 3 is not offered', () => {
      const game = withDay('Gavony Dawnguard', 'guard')
      game.seats[0].mainDeck = []
      game.put(1, 'Serra Angel', 'big', 'mainDeck'); game.put(1, 'Island', 'a', 'mainDeck')
      toNextUpkeep(game)
      // Nothing can be chosen (the Angel's mana value is 5): only the order of the two cards is asked.
      game.drain([['a', 'big']])
      expect(hand(game)).toBe(0)
      expect(game.zone(1, 'mainDeck')).toContain('big')
    })
  })
})

describe("v2m-x-targets", () => {
  // V2M: Aether Tide (X targets).
  const NAMES = ['Aether Tide', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any

  describe('V2M Aether Tide', () => {
    const setup = () => {
      const game = fresh()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'c1', 'handCards'); game.put(1, 'Hill Giant', 'c2', 'handCards'); game.put(1, 'Island', 'land', 'handCards')
      return game
    }
    it('discard X creature cards as a cost; return X target creatures to their owners\' hands', () => {
      const game = setup()
      const cast = game.cast('Aether Tide', { targetCardIds: ['giant', 'theirs'] }, { xValue: 2, costs: { payments: [{ cardIds: ['c1', 'c2'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards').sort()).toEqual(['giant', 'theirs'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['c1', 'c2']))
    })
    it('cannot pay with a land card, and X creatures means exactly X targets', () => {
      const game = setup()
      expect(game.cast('Aether Tide', { targetCardIds: ['giant'] }, { xValue: 1, costs: { payments: [{ cardIds: ['land'] }] } }).ok).toBe(false)
      const few = setup()
      expect(few.cast('Aether Tide', { targetCardIds: ['giant'] }, { xValue: 2, costs: { payments: [{ cardIds: ['c1', 'c2'] }] } }).ok).toBe(false)
    })
  })
})

describe("v2n-jeskas-will", () => {
  // V2N: Jeska's Will.
  const NAMES = ["Jeska's Will", 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => {
    const game = fresh0()
    for (let index = 0; index < 4; index += 1) game.put(2, 'Island', `hand${index}`, 'handCards')
    game.seats[0].mainDeck = []
    for (let index = 0; index < 5; index += 1) game.put(1, 'Mountain', `lib${index}`, 'mainDeck')
    return game
  }
  const fresh0 = () => familyTable(cards) as any
  const red = (game: any) => game.seats[0].manaCounters.red
  const withCommander = (game: any) => { const card = game.put(1, 'Grizzly Bears', 'commander'); game.seats[0].commanderCard = { id: card.id }; return game }

  describe("V2N Jeska's Will", () => {
    it('mode one: adds {R} for each card in the target opponent\'s hand', () => {
      const game = fresh()
      const cast = game.cast("Jeska's Will", {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.drain()
      expect(red(game)).toBe(4)
    })
    it('mode two: exiles the top three cards and lets you play them this turn', () => {
      const game = fresh()
      game.run("Jeska's Will", {}, { modeIndexes: [1] })
      expect(game.zone(1, 'exileCards')).toHaveLength(3)
    })
    it('without a commander only one mode may be chosen; with one both may', () => {
      const none = fresh()
      expect(none.cast("Jeska's Will", {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 } } }).ok).toBe(false)
      const game = withCommander(fresh())
      const cast = game.cast("Jeska's Will", {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.drain()
      expect(red(game)).toBe(4)
      expect(game.zone(1, 'exileCards')).toHaveLength(3)
    })
  })
})

describe("v2o-guide-bot-and-omenreader", () => {
  // V2O: Towashi Guide-Bot, Centaur Omenreader.
  const NAMES = ['Towashi Guide-Bot', 'Centaur Omenreader', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Rancor', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const spent = (game: any, before: number) => before - (Object.values(game.seats[0].manaCounters) as number[]).reduce((total, value) => total + value, 0)

  describe('V2O Towashi Guide-Bot', () => {
    it('enters: a +1/+1 counter on target creature you control', () => {
      const game = fresh()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Towashi Guide-Bot', {}, {}, ['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('its draw ability costs {1} less for each modified creature you control', () => {
      const game = fresh()
      game.put(1, 'Towashi Guide-Bot', 'bot')
      game.find('bot').enteredTurnNumber = -3
      const cost = () => { game.find('bot').rotation = 0; const result = game.activate('bot', {}); expect(result.ok, result.error).toBe(true); const used = spent(game, 120); game.drain(); return used }
      expect(cost()).toBe(4)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.plusOneCounters = 1
      expect(cost()).toBe(3)
      game.put(1, 'Hill Giant', 'giant').plusOneCounters = 2
      game.put(2, 'Hill Giant', 'theirs').plusOneCounters = 2
      expect(cost()).toBe(2)
    })
  })

  describe('V2O Centaur Omenreader', () => {
    const costOf = (game: any, name: string, id: string, targets: any = {}) => {
      game.mana()
      const hand = game.put(1, name, id, 'handCards')
      expect(hand).toBeTruthy()
      const result = game.castRaw(1, name, id, targets, {})
      expect(result.ok, result.error).toBe(true)
      return spent(game, 120)
    }
    it('while it is tapped creature spells cost {2} less; untapped, they cost full price; other spells are not cheaper', () => {
      const tapped = fresh()
      tapped.put(1, 'Centaur Omenreader', 'reader').rotation = 90
      expect(costOf(tapped, 'Serra Angel', 'angel')).toBe(3)
      const untapped = fresh()
      untapped.put(1, 'Centaur Omenreader', 'reader')
      expect(costOf(untapped, 'Serra Angel', 'angel')).toBe(5)
      const other = fresh()
      other.put(1, 'Centaur Omenreader', 'reader').rotation = 90
      other.put(2, 'Grizzly Bears', 'bears')
      expect(costOf(other, 'Shock', 'shock', { targetSeatId: 2 })).toBe(1)
    })
  })
})

describe("v2p-waterbend-abilities", () => {
  // V2P: Giant Koi, Geyser Leaper, Yue, the Moon Spirit (waterbend).
  const NAMES = ['Giant Koi', 'Geyser Leaper', 'Yue, the Moon Spirit', 'Grizzly Bears', 'Hill Giant', 'Island', 'Shock', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(['Giant Koi', 'Geyser Leaper', 'Yue, the Moon Spirit']) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const fresh = () => familyTable(cards) as any
  const spent = (game: any) => 120 - (Object.values(game.seats[0].manaCounters) as number[]).reduce((total, value) => total + value, 0)
  const ready = (game: any, name: string, id: string) => { const card = game.put(1, name, id); card.enteredTurnNumber = -3; return card }

  describe('V2P Giant Koi', () => {
    it('waterbend {3}: it can\'t be blocked this turn; tapped artifacts and creatures each pay for {1}', () => {
      const game = fresh()
      ready(game, 'Giant Koi', 'koi'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2')
      const result = game.activate('koi', { additionalPermanentCostCardIds: ['b1', 'b2'] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(1)
      expect(game.find('b1').rotation).toBe(90)
      game.drain()
      expect(game.view(game.find('koi')).keywords).toContain("Can't be blocked")
    })
    it('without helpers it costs {3}, and a creature an opponent controls can\'t help pay', () => {
      const game = fresh()
      ready(game, 'Giant Koi', 'koi'); game.put(2, 'Hill Giant', 'theirs')
      expect(game.activate('koi', { additionalPermanentCostCardIds: ['theirs'] }).ok).toBe(false)
      const result = game.activate('koi', {})
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(3)
    })
  })

  describe('V2P Geyser Leaper', () => {
    it('waterbend {4}: draw a card, then discard a card', () => {
      const game = fresh()
      ready(game, 'Geyser Leaper', 'leaper'); game.put(1, 'Island', 'inHand', 'handCards')
      const result = game.activate('leaper', {})
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(4)
      game.drain(['inHand'])
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(game.zone(1, 'graveyardCards')).toContain('inHand')
    })
  })

  describe('V2P Yue, the Moon Spirit', () => {
    it('waterbend {5}, {T}: cast a noncreature spell from your hand without paying its mana cost', () => {
      const game = fresh()
      ready(game, 'Yue, the Moon Spirit', 'yue'); game.put(1, 'Shock', 'shock', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const result = game.activate('yue', {})
      expect(result.ok, result.error).toBe(true)
      expect(game.find('yue').rotation).toBe(90)
      game.resolve()
      const decision = game.state.pendingKeywordChoice?.decision
      expect(decision?.type).toBe('castOffer')
      // Only the noncreature spell can be cast; the Grizzly Bears (a creature spell) is not offered.
      expect(decision.options.map((option: any) => option.id)).toEqual(['shock'])
    })
  })
})

describe("v2r-spell-copies", () => {
  // V2R: Storm King's Thunder (copy the next instant or sorcery X times), Thousand-Year Storm.
  const NAMES = ["Storm King's Thunder", 'Thousand-Year Storm', 'Shock', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const shock = (game: any, id: string) => {
    game.mana()
    const cast = game.castRaw(1, 'Shock', id, { targetSeatId: 2 }, {})
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    game.drain()
  }

  describe("V2R Storm King's Thunder", () => {
    it('copies your next instant or sorcery spell X times, and only that one', () => {
      const game = fresh()
      game.run("Storm King's Thunder", {}, { xValue: 2 })
      shock(game, 's1')
      expect(game.seats[1].lifeTotal).toBe(20 - 3 * 2)
      shock(game, 's2')
      expect(game.seats[1].lifeTotal).toBe(20 - 4 * 2)
    })
    it('X = 1 makes one copy; X = 0 makes none', () => {
      const one = fresh()
      one.run("Storm King's Thunder", {}, { xValue: 1 })
      shock(one, 's1')
      expect(one.seats[1].lifeTotal).toBe(16)
      const none = fresh()
      none.run("Storm King's Thunder", {}, { xValue: 0 })
      shock(none, 's1')
      expect(none.seats[1].lifeTotal).toBe(18)
    })
  })

  describe('V2R Thousand-Year Storm', () => {
    it('copies each instant or sorcery you cast for each other one you cast before it this turn', () => {
      const game = fresh()
      game.put(1, 'Thousand-Year Storm', 'storm')
      shock(game, 's1')
      expect(game.seats[1].lifeTotal).toBe(18)
      shock(game, 's2')
      expect(game.seats[1].lifeTotal).toBe(18 - 2 * 2)
      shock(game, 's3')
      // The third Shock has two others before it: three Shocks in all.
      expect(game.seats[1].lifeTotal).toBe(18 - 4 - 3 * 2)
    })
    it('a creature spell cast before does not count, nor an opponent\'s spell', () => {
      const game = fresh()
      game.put(1, 'Thousand-Year Storm', 'storm')
      game.mana()
      expect(game.castRaw(1, 'Grizzly Bears', 'bears', {}, {}).ok).toBe(true)
      game.drain()
      shock(game, 's1')
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })
})

describe("v5a-loyalty-triggers-and-shroud", () => {
  // V5A: Way of the Paradox, Keral Keep Disciples (loyalty abilities), Hisoka's Guard (shroud while it stays tapped).
  const NAMES = ['Way of the Paradox', 'Keral Keep Disciples', "Hisoka's Guard", 'Jace Beleren', 'Chandra Nalaar', 'Grizzly Bears', 'Llanowar Elves', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const activateLoyalty = (game: any, id: string, index: number, targetSeatId?: number) => {
    game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
    const result = game.activate(id, { seatId: 1, index, targetSeatId })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain()
  }

  describe('V5A Way of the Paradox', () => {
    it('gains 1 life and grants an additional land play when you activate a loyalty ability, not for another ability', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Way of the Paradox', 'way'); game.put(1, 'Jace Beleren', 'jace'); game.put(1, 'Llanowar Elves', 'elves')
      game.find('jace').numberCounter = 3
      const life = game.seats[0].lifeTotal
      const plays = game.state.additionalLandPlaysThisTurn ?? 0
      activateLoyalty(game, 'jace', 0)
      expect(game.seats[0].lifeTotal).toBe(life + 1)
      expect(game.state.additionalLandPlaysThisTurn).toBe(plays + 1)
      const elves = game.activate('elves', { seatId: 1, index: 0 })
      game.trigger(elves.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 1)
    })
    it('does not trigger for an opponent\'s loyalty ability', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Way of the Paradox', 'way'); game.put(2, 'Jace Beleren', 'jace')
      game.find('jace').numberCounter = 3
      game.state.step = 'precombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const life = game.seats[0].lifeTotal
      const result = game.activate('jace', { seatId: 2, index: 0 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
    })
    it('empowers a Jace token when it enters', () => {
      const game = familyTable(cards) as any
      game.enter('Way of the Paradox', 'way'); game.drain()
      const jace = game.seats[0].battlefieldCards.find((c: any) => c.name?.includes('Jace') || c.tokenName === 'Jace')
      expect(jace).toBeTruthy()
    })
  })

  describe('V5A Keral Keep Disciples', () => {
    it('deals 1 damage to each opponent when you activate a Chandra loyalty ability, not a Jace one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Keral Keep Disciples', 'disciples'); game.put(1, 'Chandra Nalaar', 'chandra'); game.put(1, 'Jace Beleren', 'jace')
      game.find('chandra').numberCounter = 4; game.find('jace').numberCounter = 3
      const life = game.seats[1].lifeTotal
      activateLoyalty(game, 'jace', 0)
      expect(game.seats[1].lifeTotal).toBe(life)
      game.state.activatedLoyaltyThisTurn = undefined
      activateLoyalty(game, 'chandra', 0, 2)
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
  })

  describe("V5A Hisoka's Guard", () => {
    it('gives another creature you control shroud while it stays tapped; a creature of yours that is the Guard itself is not a legal target', () => {
      const game = familyTable(cards) as any
      game.put(1, "Hisoka's Guard", 'guard'); game.put(1, 'Grizzly Bears', 'bears')
      const self = game.activate('guard', { seatId: 1, index: 0, targetCardId: 'guard' })
      expect(self.ok).toBe(false)
      const result = game.activate('guard', { seatId: 1, index: 0, targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(JSON.stringify(game.view(game.find('bears')))).toContain('Shroud')
      game.find('guard').rotation = 0
      game.refresh?.()
      expect(JSON.stringify(game.view(game.find('bears')))).not.toContain('Shroud')
    })
  })
})

describe("v5aa-nev-the-practical-dean", () => {
  // V5AA: Nev, the Practical Dean.
  const NAMES = ['Nev, the Practical Dean', 'Blaze', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const trample = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? []).includes('Trample')

  describe('V5AA Nev, the Practical Dean', () => {
    it('creatures you control with counters on them have trample, not creatures without counters or an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nev, the Practical Dean', 'nev'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.find('bears').plusOneCounters = 1; game.find('theirs').plusOneCounters = 1
      expect(trample(game, 'bears')).toBe(true)
      expect(trample(game, 'giant')).toBe(false)
      expect(trample(game, 'theirs')).toBe(false)
      expect(trample(game, 'nev')).toBe(false)
    })
    it('your first spell with {X} in its mana cost each turn puts X +1/+1 counters on it; the second does not; a spell without {X} does not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nev, the Practical Dean', 'nev'); game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Hill Giant', 'g1', 'handCards')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 2 }, {}); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain()
      expect(game.find('nev').plusOneCounters ?? 0).toBe(0)
      const first = game.cast('Blaze', { targetSeatId: 2 }, { xValue: 3 }); expect(first.ok, first.error).toBe(true)
      game.trigger(first.events ?? []); game.drain()
      expect(game.find('nev').plusOneCounters).toBe(3)
      const second = game.cast('Blaze', { targetSeatId: 2 }, { xValue: 2 }); expect(second.ok, second.error).toBe(true)
      game.trigger(second.events ?? []); game.drain()
      expect(game.find('nev').plusOneCounters).toBe(3)
    })
    it('an opponent\'s spell with {X} does not trigger it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nev, the Practical Dean', 'nev')
      game.state.activeSeatId = 2; game.state.step = 'precombatMain'; game.state.prioritySeatId = 2
      const cast = game.cast('Blaze', { targetSeatId: 1 }, { xValue: 2 }, 2); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.find('nev').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("v5ab-selective-memory", () => {
  // V5AB: Selective Memory.
  const NAMES = ['Selective Memory', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('V5AB Selective Memory', () => {
    it('searches for any number of nonland cards and exiles them; lands cannot be chosen', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Grizzly Bears', 'bears'], ['Hill Giant', 'giant'], ['Lightning Bolt', 'bolt'], ['Island', 'island']]) game.put(1, name, id, 'mainDeck')
      const cast = game.cast('Selective Memory', {}, {}); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      const candidates = () => JSON.stringify(game.seats[0].pendingLandcycling?.candidateCardIds ?? [])
      game.resolve()
      const offered = candidates()
      expect(offered).toContain('bears'); expect(offered).toContain('giant'); expect(offered).toContain('bolt'); expect(offered).not.toContain('island')
      // Take two of the three, then stop: they are exiled, the third stays in the library.
      for (const found of ['bears', 'giant', null]) {
        const done: any = (resolveLandcycling as any)(game.seats[0], found, Math.random, false, game.state, game.seats)
        expect(done.ok, done.error).toBe(true)
      }
      expect(game.seats[0].pendingLandcycling ?? null).toBe(null)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['bears', 'giant'])
      expect(game.seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual(['bolt', 'island'])
    })
  })
})

describe("v5ac-inscription-of-abundance", () => {
  // V5AC: Inscription of Abundance.
  const NAMES = ['Inscription of Abundance', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const kicked = { costs: { optional: ['kicker'] } }
  const spent = (game: any) => Object.keys(game.seats[0].manaCounters).length * 20 - (Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number)
  const board = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
    return game
  }

  describe('V5AC Inscription of Abundance', () => {
    it('unkicked: choose one mode; two modes are refused', () => {
      const refused = board()
      expect(refused.cast('Inscription of Abundance', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'mine' }, 1: { targetSeatId: 1 } } }).ok).toBe(false)
      const game = board()
      const cast = game.cast('Inscription of Abundance', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'mine' } } }); expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.find('mine').plusOneCounters).toBe(2)
    })
    it('the life mode: the target player gains life equal to the greatest power among creatures they control (not yours when an opponent is chosen)', () => {
      const game = board()
      const life = game.seats[0].lifeTotal; const theirs = game.seats[1].lifeTotal
      const cast = game.cast('Inscription of Abundance', {}, { modeIndexes: [1], modeTargets: { 1: { targetSeatId: 2 } } }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(theirs + 3)
      expect(game.seats[0].lifeTotal).toBe(life)
    })
    it('kicked ({2}{G} more): any number of modes, the fight mode takes two targets', () => {
      const game = board()
      const life = game.seats[0].lifeTotal
      const cast = game.cast('Inscription of Abundance', {}, { ...kicked, modeIndexes: [0, 1, 2], modeTargets: { 0: { targetCardId: 'mine' }, 1: { targetSeatId: 1 }, 2: { targetCardId: 'angel', secondTargetCardId: 'giant' } } })
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.find('mine').plusOneCounters).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(life + 4)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })
})
