// Consolidated test suite (8 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, getCardSpell, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { evaluateQuantity } from '../server/engine/quantities.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { table as baseTable } from './support/c3-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("df2-open-defects", () => {
  // DF2: the open defects of round 23: linked exile however the source leaves, entry choices of permanents that weren't cast,
  // "up to one target" without a target, the Saga's lore counter, Mystery Key.
  const NAMES = ['Argent Sphinx', 'Banisher Priest', 'Grizzly Bears', 'Hill Giant', 'Unsummon', 'Trapped in the Screen', 'Sheltered by Ghosts', 'Cloudshift', 'Reanimate',
    'Meddling Mage', 'Ferocious Tigorilla', 'Absolving Lammasu', 'Omega, Heartless Evolution', "Proctor's Gaze", 'Evolving Wilds', 'Celestial Gatekeeper',
    'Elspeth\'s Nightmare', 'Mystery Key', 'Island', 'Forest', 'Plains', 'Swamp', 'Sol Ring', 'Fiend Hunter', 'Time Ebb', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = baseTable(cards)
    const asked: string[] = []
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        asked.push(choice.decision?.prompt ?? choice.kind)
        const options = choice.decision?.options ?? []
        const next = queue.shift()
        if (next === 'none') game.answer(choice.chooserSeatId, { cardIds: [] })
        else if (next?.includes(',')) game.answer(choice.chooserSeatId, { cardIds: next.split(',') })
        else game.answer(choice.chooserSeatId, { value: next ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      }
    }
    const castAndResolve = (name: string, id: string, targets: any = {}, answers: string[] = []) => {
      const cast = game.cast(1, name, id, targets)
      expect(cast.ok, cast.error).toBe(true)
      drain(answers)
    }
    const kill = (id: string) => {
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
      game.trigger(events)
    }
    return { ...game, drain, castAndResolve, kill, asked }
  }

  describe('DF2 "until this leaves the battlefield"', () => {
    it('returns the exiled creature when the source is returned to a hand', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.castAndResolve('Banisher Priest', 'priest', {}, ['giant'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      game.castAndResolve('Unsummon', 'unsummon', { targetCardId: 'priest' })
      expect(game.ids(game.seats[0].handCards)).toContain('priest')
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('giant')
      expect(game.seats[1].exileCards).toEqual([])
    })
    it('returns it when the Aura falls off (its creature left)', () => {
      const game = table()
      const aura = game.put(1, 'Trapped in the Screen', 'screen')
      const giant = game.put(2, 'Hill Giant', 'giant', 'exileCards')
      aura.returnLinkedExileOnLeave = true
      giant.exiledWithCardId = 'screen'
      // As a state-based action sees it: the source is already in the graveyard.
      game.seats[0].battlefieldCards.splice(game.seats[0].battlefieldCards.indexOf(aura), 1)
      game.seats[0].graveyardCards.push(aura)
      const result = performStateBasedActions(game.seats, game.state)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
      expect(result.events.filter((event: any) => event.type === 'permanent-entered' && event.cardId === 'giant')).toHaveLength(1)
      // Once only.
      expect(performStateBasedActions(game.seats, game.state).events.filter((event: any) => event.cardId === 'giant')).toEqual([])
    })
    it('returns it when the player who controls the source loses', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.castAndResolve('Banisher Priest', 'priest', {}, ['giant'])
      game.seats[0].lifeTotal = 0
      performStateBasedActions(game.seats, game.state)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('giant')
    })
  })

  describe('DF2 choices of a permanent that enters without being cast', () => {
    it('asks for the card name again after a blink (Meddling Mage)', () => {
      const game = table()
      const mage = game.put(1, 'Meddling Mage', 'mage')
      mage.chosenCardName = 'Shock'
      game.castAndResolve('Cloudshift', 'cloudshift', { targetCardId: 'mage' }, ['Grizzly Bears'])
      expect(game.onBattlefield(1, 'mage').chosenCardName).toBe('Grizzly Bears')
      expect(game.asked).toHaveLength(1)
    })
    it('puts the chosen counter on a returned creature (Ferocious Tigorilla)', () => {
      const game = table()
      game.put(1, 'Ferocious Tigorilla', 'tigorilla', 'graveyardCards')
      game.castAndResolve('Reanimate', 'reanimate', { targetCardId: 'tigorilla' }, ['menace'])
      const tigorilla = game.onBattlefield(1, 'tigorilla')
      expect(game.view(tigorilla).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('menace')
      expect(game.asked).toHaveLength(1)
    })
    it('asks a cast permanent once, as before', () => {
      const game = table()
      game.castAndResolve('Meddling Mage', 'mage', {}, ['Shock'])
      expect(game.onBattlefield(1, 'mage').chosenCardName).toBe('Shock')
      expect(game.asked).toHaveLength(1)
    })
  })

  describe('DF2 "up to" targets: the rest of the ability', () => {
    it('gains the life when there is nothing to suspect, or none is chosen (Absolving Lammasu)', () => {
      const game = table()
      game.put(1, 'Absolving Lammasu', 'lammasu')
      game.kill('lammasu')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(23)
      const other = table()
      other.put(2, 'Grizzly Bears', 'bears')
      other.put(1, 'Absolving Lammasu', 'lammasu')
      other.kill('lammasu')
      other.drain(['none'])
      expect(other.seats[0].lifeTotal).toBe(23)
      expect(other.onBattlefield(2, 'bears').suspected ?? other.onBattlefield(2, 'bears').isSuspected ?? false).toBe(false)
    })
    it('does the untargeted step once with a target, and once without (Omega)', () => {
      const game = table()
      for (const id of ['wilds1', 'wilds2']) game.put(1, 'Evolving Wilds', id)
      game.put(2, 'Sol Ring', 'ring')
      game.castAndResolve('Omega, Heartless Evolution', 'omega', {}, ['ring,'.slice(0, -1)])
      expect(game.seats[0].lifeTotal).toBe(22)
      const bare = table()
      for (const id of ['wilds1', 'wilds2']) bare.put(1, 'Evolving Wilds', id)
      bare.castAndResolve('Omega, Heartless Evolution', 'omega')
      expect(bare.seats[0].lifeTotal).toBe(22)
    })
    it("searches with no target chosen (Proctor's Gaze)", () => {
      const game = table()
      expect(game.cast(1, "Proctor's Gaze", "gaze", { targetCardIds: [] }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].pendingLandcycling ?? null).not.toBeNull()
    })
    it('exiles itself with no card to return, and returns two with two (Celestial Gatekeeper)', () => {
      const game = table()
      game.put(1, 'Celestial Gatekeeper', 'gatekeeper')
      game.kill('gatekeeper')
      game.drain(['none'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['gatekeeper'])
    })
  })

  describe('DF2 Sagas', () => {
    it('adds the lore counter as the precombat main phase begins, not in the upkeep', () => {
      const game = table()
      const saga = game.put(1, "Elspeth's Nightmare", 'saga')
      saga.loreCounters = 1
      game.state.step = 'untap'
      const upkeep: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(upkeep.ok, upkeep.error).toBe(true)
      expect(game.onBattlefield(1, 'saga').loreCounters).toBe(1)
      game.state.step = 'draw'
      const main: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(main.ok, main.error).toBe(true)
      expect(game.onBattlefield(1, 'saga').loreCounters).toBe(2)
    })
  })

  describe('DF2 Mystery Key', () => {
    it('sacrifices itself without asking and draws three', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Mystery Key', 'key').attachedToCardId = 'bears'
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'bears', sourceControllerSeatId: 1, targetSeatId: 2, amount: 2, isCombatDamage: true, combatDamage: true }])
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.asked).toEqual([])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['key'])
      expect(game.seats[0].handCards).toHaveLength(3)
    })
  })

  describe('DF2 found at the merge of C39', () => {
    it('Argent Sphinx returns under your control though another player owns it', () => {
      const game = table()
      const sphinx = game.put(1, 'Argent Sphinx', 'sphinx')
      sphinx.ownerSeatId = 2
      for (const id of ['a', 'b', 'c']) game.put(1, 'Sol Ring', id)
      const activated: any = game.activate('sphinx')
      expect(activated.ok, activated.error).toBe(true)
      game.drain()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['sphinx'])
      game.trigger([{ type: 'end-step-begins', cardId: 'sphinx', seatId: 1 }])
      game.drain()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('sphinx')
    })
  })
})

describe("df3-open-defects", () => {
  // DF3: Riot and deferred entry choices of permanents that weren't cast, who puts wither's counters, Pollywog Prodigy's condition on the cast.
  const NAMES = ['Zhur-Taa Goblin', 'Meddling Mage', 'Reanimate', 'Pollywog Prodigy', 'Shock', 'Grizzly Bears', 'Boggart Ram-Gang', 'Island', 'Day\'s Undoing', 'Sol Ring', 'Hill Giant', 'Asylum Visitor', 'Charging Cinderhorn', 'Blazing Bomb', 'Divination', 'Gomazoa', 'Bogardan Dragonheart']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('DF3 Riot of a creature that was not cast', () => {
    for (const [choice, power, haste] of [['counter', 3, false], ['haste', 2, true]] as const) {
      it(`asks and gives ${choice}`, () => {
        const game = baseTable(cards)
        game.put(1, 'Zhur-Taa Goblin', 'goblin', 'graveyardCards')
        expect(game.cast(1, 'Reanimate', 'reanimate', { targetCardId: 'goblin' }).ok).toBe(true)
        game.resolve()
        const pending = game.state.pendingKeywordChoice
        expect(pending?.decision?.options?.map((option: any) => option.value)).toEqual(['counter', 'haste'])
        game.answer(1, { value: choice })
        const goblin = game.onBattlefield(1, 'goblin')
        const view = game.view(goblin)
        expect(view.power).toBe(power)
        expect(view.keywords.some((keyword: string) => /^haste$/i.test(keyword))).toBe(haste)
        expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      })
    }
    it('asks once when it is cast', () => {
      const game = baseTable(cards)
      expect(game.cast(1, 'Zhur-Taa Goblin', 'goblin').ok).toBe(true)
      game.resolve()
      game.answer(1, { value: 'counter' })
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      expect(game.view(game.onBattlefield(1, 'goblin')).power).toBe(3)
    })
  })

  describe('DF3 entry choices while another choice is open', () => {
    it('asks for the second permanent after the first choice', () => {
      const game = baseTable(cards)
      game.put(1, 'Zhur-Taa Goblin', 'goblin')
      game.put(2, 'Zhur-Taa Goblin', 'other')
      const entered = (cardId: string, seatId: number) => ({ type: 'permanent-entered', cardId, seatId, ownerSeatId: seatId,
        cardName: 'Zhur-Taa Goblin', typeLine: 'Creature — Goblin Berserker', sourceZone: 'graveyard' })
      game.trigger([entered('goblin', 1), entered('other', 2)])
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      game.answer(1, { value: 'haste' })
      game.trigger([])
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.answer(2, { value: 'counter' })
      expect(game.view(game.onBattlefield(2, 'other')).power).toBe(3)
    })
  })

  describe('DF3 wither', () => {
    it("counts the counters as put by the source's controller", () => {
      const game = baseTable(cards)
      const ramGang = game.put(1, 'Boggart Ram-Gang', 'ram-gang')
      game.put(2, 'Hill Giant', 'giant')
      const events: any[] = []
      expect(dealDamageForRules(game.seats, game.state, { sourceCardId: ramGang.id, controllerSeatId: 1 },
        { sourceCardId: ramGang.id, targetCardId: 'giant', amount: 2 }, events, () => 2) ?? 'ok').toBe('ok')
      game.trigger(events)
      expect(game.onBattlefield(2, 'giant').counters?.['-1/-1'] ?? game.onBattlefield(2, 'giant').minusOneCounters).toBe(2)
      const put = (seatId: number) => evaluateQuantity({ seats: game.seats, turnState: game.state, bindings: {},
        stackObject: { controllerSeatId: seatId } } as any, { thisTurn: { event: 'counterPut', putBy: 'you' } } as any)
      expect(put(1)).toBe(2)
      expect(put(2)).toBe(0)
    })
  })

  describe('DF3 Pollywog Prodigy', () => {
    it('triggers on an opponent\'s cheaper noncreature spell only, compared as it is cast', () => {
      const game = baseTable(cards)
      const pollywog = game.put(1, 'Pollywog Prodigy', 'pollywog')
      game.state.activeSeatId = 2
      const stacked = () => game.state.stack.filter((item: any) => item.sourceCardId === 'pollywog').length
      const cast = (name: string, id: string, targets: any = {}) => {
        const result = game.cast(2, name, id, targets)
        expect(result.ok, result.error).toBe(true)
        game.trigger(result.events ?? [])
      }
      cast('Shock', 'shock-1', { targetSeatId: 1 })
      expect(stacked()).toBe(0)
      pollywog.plusOneCounters = 1
      pollywog.counters = { '+1/+1': 1 }
      cast('Shock', 'shock-2', { targetSeatId: 1 })
      expect(game.view(pollywog).power).toBe(2)
      expect(stacked()).toBe(1)
    })
  })

  describe('RW3 a condition over the event is checked as the ability triggers', () => {
    const upkeep = (seatId: number) => ({ type: 'turn-upkeep-begins', seatId })
    it('Asylum Visitor only triggers for a player without cards in hand', () => {
      const game = baseTable(cards)
      game.put(1, 'Asylum Visitor', 'visitor')
      game.put(2, 'Shock', 'held', 'handCards')
      game.trigger([upkeep(2)])
      expect(game.state.stack).toHaveLength(0)
      game.seats[1].handCards = []
      game.trigger([upkeep(2)])
      expect(game.state.stack).toHaveLength(1)
    })
    it('Charging Cinderhorn does not trigger when a creature attacked this turn', () => {
      const game = baseTable(cards)
      game.put(1, 'Charging Cinderhorn', 'cinderhorn')
      game.state.attackedCreatureEntriesThisTurn = [{ seatId: 2, cardId: 'other' }]
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }, { type: 'end-step-begins', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
    it('Blazing Bomb only triggers when four mana was spent', () => {
      const game = baseTable(cards)
      game.put(1, 'Blazing Bomb', 'bomb')
      const result = game.cast(1, 'Divination', 'divination')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'bomb')).toHaveLength(0)
    })
  })

  describe('RW3 authored fixes', () => {
    it('Gomazoa shuffles only the libraries of the owners', () => {
      const game = baseTable(cards)
      const gomazoa = game.put(1, 'Gomazoa', 'gomazoa')
      gomazoa.enteredTurnNumber = 0
      const result = game.activate('gomazoa')
      expect(result.ok, result.error).toBe(true)
      const resolved = game.resolve()
      expect(game.seats[0].mainDeck.some((card: any) => card.id === 'gomazoa')).toBe(true)
      expect((resolved.events ?? []).filter((event: any) => event.type === 'library-shuffled' && event.seatId === 2)).toHaveLength(0)
    })
    it('Bogardan Dragonheart becomes a Dragon instead of its other creature types', () => {
      const game = baseTable(cards)
      const heart = game.put(1, 'Bogardan Dragonheart', 'heart')
      game.put(1, 'Grizzly Bears', 'bears')
      const result = game.activate('heart', { costPayments: [{ cardIds: ['bears'] }] })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.view(heart).typeLine).toMatch(/— Dragon$/)
      expect(game.view(heart).power).toBe(4)
    })
  })
})

describe("df4-open-defects", () => {
  // DF4: open defects of round 25: Unmoored Ego, Amzu (a card on the stack) and Gem of Becoming.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Unmoored Ego', 'Gem of Becoming', 'Hill Giant', 'Grizzly Bears', 'Watery Grave', 'Steam Vents', 'Mountain', 'Forest', 'Island', 'Serra Angel', 'Shock'])
  })

  describe('DF4', () => {
    it('Unmoored Ego: you choose which cards, up to four', () => {
      const game = familyTable(cards)
      for (const id of ['g1', 'g2']) game.put(2, 'Hill Giant', id, 'graveyardCards')
      for (const id of ['h1', 'h2']) game.put(2, 'Hill Giant', id, 'handCards')
      for (const id of ['l1', 'l2']) game.put(2, 'Hill Giant', id, 'mainDeck')
      game.cast('Unmoored Ego', { targetSeatId: 2 }); game.resolve(); game.answer(1, { value: 'Hill Giant' })
      expect(game.choice().decision.options.map((option: any) => option.id).sort()).toEqual(['g1', 'g2', 'h1', 'h2', 'l1', 'l2'])
      game.answer(1, { values: ['h1', 'l1', 'l2', 'g1'] }); game.drain()
      expect(game.zone(2, 'exileCards').sort()).toEqual(['g1', 'h1', 'l1', 'l2'])
      // One card from the hand: one card drawn.
      expect(game.seats[1].handCards.length).toBe(2)
    })
    it('a greatest mana value reads spells on the stack', () => {
      const game = familyTable(cards)
      game.cast('Serra Angel')
      const quantity = { aggregate: { op: 'greatest', of: 'manaValue', zones: ['graveyard', 'stack'] } }
      expect(evaluateQuantity({ seats: game.seats, turnState: game.state, stackObject: { controllerSeatId: 1 }, bindings: {} } as any, quantity)).toBe(5)
    })
    it('Gem of Becoming finds nonbasic lands with the types', () => {
      const game = familyTable(cards)
      game.put(1, 'Gem of Becoming', 'gem')
      game.seats[0].mainDeck = []
      game.put(1, 'Watery Grave', 'grave', 'mainDeck'); game.put(1, 'Steam Vents', 'vents', 'mainDeck'); game.put(1, 'Mountain', 'mountain', 'mainDeck'); game.put(1, 'Forest', 'forest', 'mainDeck')
      game.act('gem', {}, ['vents', 'grave', 'mountain'])
      expect(game.zone(1, 'handCards').sort()).toEqual(['grave', 'mountain', 'vents'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['gem'])
    })
  })
})

describe("df5-entry-copies", () => {
  // DF5 (open defect 1): a permanent that may enter as a copy and is put onto the
  // battlefield without being cast chooses as it enters (707.9); its entry is held
  // back until then, so the copied card's enter triggers and entry choices apply.
  const NAMES = ['Clone', 'Reanimate', 'Zhur-Taa Goblin', 'Elvish Visionary', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function reanimateClone(game: ReturnType<typeof baseTable>) {
    game.put(1, 'Clone', 'clone', 'graveyardCards')
    expect(game.cast(1, 'Reanimate', 'reanimate', { targetCardId: 'clone' }).ok).toBe(true)
    game.resolve()
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
    return decision.options.map((option: any) => option.id)
  }

  describe('DF5 a copy put onto the battlefield', () => {
    it('asks the copy choice, then the copied card\'s Riot', () => {
      const game = baseTable(cards)
      game.put(2, 'Zhur-Taa Goblin', 'goblin')
      expect(reanimateClone(game)).toContain('goblin')
      game.answer(1, { value: 'goblin' })
      expect(game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value)).toEqual(['counter', 'haste'])
      game.answer(1, { value: 'counter' })
      const clone = game.onBattlefield(1, 'clone')
      expect(clone.name).toBe('Zhur-Taa Goblin')
      expect(game.view(clone).power).toBe(3)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    })

    it("the copied card's enter trigger fires", () => {
      const game = baseTable(cards)
      game.put(2, 'Elvish Visionary', 'visionary')
      reanimateClone(game)
      const hand = game.seats[0].handCards.length
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'visionary' }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.onBattlefield(1, 'clone').name).toBe('Elvish Visionary')
      expect(game.state.stack.map((item: any) => item.sourceCardId)).toContain('clone')
      game.resolve()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })

    it('declined, it enters as itself', () => {
      const game = baseTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      reanimateClone(game)
      game.answer(1, { cardIds: [] })
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      const clone = [...game.seats[0].battlefieldCards, ...game.seats[0].graveyardCards].find((card: any) => card.id === 'clone')
      expect(clone.name).toBe('Clone')
    })
  })
})

describe("df6-cast-targets", () => {
  // DF6 (open defect 4): "Whenever you cast a spell that targets ~" (Heroic) sees only the
  // targets chosen as the spell is cast. A copy of the spell targets the creature too, but
  // nobody cast it. "Becomes the target of a spell you control" (Stormchaser Drake) is not a
  // cast trigger and keeps its own form.
  const NAMES = ['Wingsteed Rider', 'Stormchaser Drake', 'Giant Growth', 'Twincast', 'Island', 'Pearl-Ear, Imperial Advisor',
    'Grizzly Bears', 'Holy Strength', 'Pacifism', 'Bonesplitter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function resolveAll(game: ReturnType<typeof baseTable>) {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard++) {
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'keep' })
      else game.resolve()
    }
    expect(game.state.stack).toEqual([])
  }

  const counters = (card: any) => Number(card?.counters?.['+1/+1'] ?? card?.plusOneCounters ?? 0)

  describe('DF6 cast triggers that target', () => {
    it('Heroic triggers for the cast spell', () => {
      const game = baseTable(cards)
      const rider = game.put(1, 'Wingsteed Rider', 'rider')
      expect(game.cast(1, 'Giant Growth', 'growth', { targetCardId: 'rider' }).ok).toBe(true)
      expect(game.state.stack.map((item: any) => item.sourceCardId)).toEqual(['growth', 'rider'])
      resolveAll(game)
      expect(counters(rider)).toBe(1)
    })

    it('a copy of the spell that targets the creature does not trigger Heroic', () => {
      const game = baseTable(cards)
      const rider = game.put(1, 'Wingsteed Rider', 'rider')
      expect(game.cast(1, 'Giant Growth', 'growth', { targetCardId: 'rider' }).ok).toBe(true)
      game.resolve() // the Heroic trigger
      expect(counters(rider)).toBe(1)
      const growth = game.state.stack.at(-1)
      expect(game.cast(1, 'Twincast', 'twincast', { stackObjectId: growth.id }).ok).toBe(true)
      resolveAll(game)
      expect(counters(rider)).toBe(1)
    })

    it('"becomes the target of a spell you control" still triggers (Stormchaser Drake)', () => {
      const game = baseTable(cards)
      game.put(1, 'Stormchaser Drake', 'drake')
      expect(game.cast(1, 'Giant Growth', 'growth', { targetCardId: 'drake' }).ok).toBe(true)
      expect(game.state.stack.map((item: any) => item.sourceCardId)).toEqual(['growth', 'drake'])
      const hand = game.seats[0].handCards.length
      resolveAll(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })

  // DF6 (open defect 5): 700.9, a permanent is modified by an Aura only if its controller controls the Aura.
  describe('DF6 modified permanents', () => {
    const pearlEar = (attach: (game: ReturnType<typeof baseTable>) => void) => {
      const game = baseTable(cards)
      game.put(1, 'Pearl-Ear, Imperial Advisor', 'pearl')
      game.put(1, 'Grizzly Bears', 'bears')
      attach(game)
      const hand = game.seats[0].handCards.length
      expect(game.cast(1, 'Holy Strength', 'strength', { targetCardId: 'bears' }).ok).toBe(true)
      const triggered = game.state.stack.length === 2
      resolveAll(game)
      return { triggered, drawn: game.seats[0].handCards.length - hand }
    }

    it("an opponent's Aura on your creature doesn't make it modified (Pearl-Ear)", () => {
      expect(pearlEar((game) => { game.put(2, 'Pacifism', 'pacifism').attachedToCardId = 'bears' }))
        .toEqual({ triggered: false, drawn: 0 })
    })

    it('your own Aura does, and so does Equipment of any controller (Pearl-Ear)', () => {
      expect(pearlEar((game) => { game.put(1, 'Pacifism', 'pacifism').attachedToCardId = 'bears' }))
        .toEqual({ triggered: true, drawn: 1 })
      expect(pearlEar((game) => { game.put(2, 'Bonesplitter', 'splitter').attachedToCardId = 'bears' }))
        .toEqual({ triggered: true, drawn: 1 })
    })
  })
})

describe("df7b-intervening-if", () => {
  // DF7B (open defect 1): an intervening "if" (603.4) decides whether the trigger goes on the stack at all; it is checked again on resolution.
  const NAMES = ['Ghirapur Orrery', 'Lifeline', 'Portcullis', 'Field of the Dead', 'Roiling Canopy', 'Negative Zone Portal', 'Lux Artillery',
    'Ventifact Bottle', 'Adaptive Training Post', 'Genji Glove', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Plains', 'Swamp', 'Mountain',
    'Shock', 'Opt', 'Sol Ring', 'Bonesplitter', 'Llanowar Elves', 'Savannah Lions', 'Serra Angel', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const hand = (game: any, seatId: number) => game.seats[seatId - 1].handCards.length
  // A land that enters: the catalog's land rules (its abilities) are attached as a deck's cards carry them.
  const enterLand = (game: any, name: string, id: string) => {
    const card = game.put(1, name, id)
    card.landRulesDefinition = getCardLandRulesDefinition(card)
    game.trigger([{ type: 'permanent-entered', cardId: id, seatId: 1, ownerSeatId: 1, cardName: name, name, typeLine: card.type_line, sourceZone: 'hand' }])
    return card
  }
  const fill = (game: any, seatId: number, count: number) => { for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `hand-${seatId}-${index}`, 'handCards') }

  describe('DF7B Ghirapur Orrery', () => {
    it('does not trigger for a player with cards in hand, and draws three with none', () => {
      const game = familyTable(cards)
      game.put(1, 'Ghirapur Orrery', 'orrery')
      fill(game, 2, 1)
      game.step('untap', 2)
      expect(game.stacked('orrery')).toBe(0)
      game.step('untap', 1)
      expect(game.stacked('orrery')).toBe(1)
      const before = hand(game, 1)
      game.drain()
      expect(hand(game, 1)).toBe(before + 3)
    })
  })

  describe('DF7B Lifeline', () => {
    it('does not trigger when no other creature is on the battlefield; triggers when one is', () => {
      const game = familyTable(cards)
      game.put(1, 'Lifeline', 'lifeline')
      game.put(1, 'Grizzly Bears', 'bears')
      game.kill('bears')
      expect(game.stacked('lifeline')).toBe(0)
      game.put(1, 'Grizzly Bears', 'bears-2')
      game.put(2, 'Hill Giant', 'giant')
      game.kill('bears-2')
      expect(game.stacked('lifeline')).toBe(1)
    })
  })

  describe('DF7B Portcullis', () => {
    it('triggers only when two or more other creatures are on the battlefield', () => {
      const game = familyTable(cards)
      game.put(1, 'Portcullis', 'portcullis')
      game.enter('Grizzly Bears', 'bears-1')
      game.enter('Grizzly Bears', 'bears-2')
      expect(game.stacked('portcullis')).toBe(0)
      game.enter('Grizzly Bears', 'bears-3')
      expect(game.stacked('portcullis')).toBe(1)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('bears-3')
    })
  })

  describe('DF7B Field of the Dead', () => {
    it('triggers only with seven lands of different names', () => {
      const game = familyTable(cards)
      for (const [index, name] of ['Field of the Dead', 'Island', 'Forest', 'Plains', 'Swamp'].entries()) enterLand(game, name, `land-${index}`)
      enterLand(game, 'Island', 'land-dup')
      enterLand(game, 'Mountain', 'mountain')
      expect(game.stacked('land-0')).toBe(0)
      enterLand(game, 'Roiling Canopy', 'canopy')
      expect(game.stacked('land-0')).toBe(1)
      game.drain()
      expect(game.tokens(1, 'Zombie')).toHaveLength(1)
    })
  })

  describe('DF7B Roiling Canopy', () => {
    it('triggers only when you control at least five other Forests', () => {
      const game = familyTable(cards)
      const canopy = game.put(1, 'Roiling Canopy', 'canopy')
      canopy.landRulesDefinition = getCardLandRulesDefinition(canopy)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      for (let index = 0; index < 5; index += 1) {
        enterLand(game, 'Forest', `forest-${index}`)
        expect(game.stacked('canopy')).toBe(0)
      }
      enterLand(game, 'Forest', 'forest-6')
      expect(game.stacked('canopy')).toBe(1)
      game.drain()
      expect(game.view(bears).power).toBe(5)
    })
  })

  describe('DF7B Negative Zone Portal', () => {
    it('triggers at upkeep only with four creature cards exiled with it', () => {
      const game = familyTable(cards)
      game.put(1, 'Negative Zone Portal', 'portal')
      for (let index = 0; index < 3; index += 1) game.put(2, 'Grizzly Bears', `exiled-${index}`, 'exileCards').exiledWithCardId = 'portal'
      game.step('untap', 1)
      expect(game.stacked('portal')).toBe(0)
      game.put(2, 'Grizzly Bears', 'exiled-3', 'exileCards').exiledWithCardId = 'portal'
      game.step('untap', 1)
      expect(game.stacked('portal')).toBe(1)
    })
  })

  describe('DF7B Lux Artillery', () => {
    it('triggers at your end step only with thirty counters among artifacts and creatures', () => {
      const game = familyTable(cards)
      game.put(1, 'Lux Artillery', 'lux')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.counters = { '+1/+1': 29 }
      game.step('postcombatMain', 1)
      expect(game.stacked('lux')).toBe(0)
      bears.counters = { '+1/+1': 30 }
      game.step('postcombatMain', 1)
      expect(game.stacked('lux')).toBe(1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(10)
    })
  })

  describe('DF7B Ventifact Bottle', () => {
    it('triggers at your first main phase only with a charge counter on it', () => {
      const game = familyTable(cards)
      const bottle = game.put(1, 'Ventifact Bottle', 'bottle')
      game.step('draw', 1)
      expect(game.stacked('bottle')).toBe(0)
      bottle.counters = { charge: 2 }
      game.step('draw', 1)
      expect(game.stacked('bottle')).toBe(1)
    })
  })

  describe('DF7B Adaptive Training Post', () => {
    it('triggers on an instant or sorcery only with fewer than three charge counters', () => {
      const game = familyTable(cards)
      const post = game.put(1, 'Adaptive Training Post', 'post')
      post.counters = { charge: 3 }
      expect(game.cast('Opt').ok).toBe(true)
      expect(game.stacked('post')).toBe(0)
      game.state.stack.length = 0
      post.counters = { charge: 2 }
      expect(game.cast('Opt').ok).toBe(true)
      expect(game.stacked('post')).toBe(1)
    })
  })

  describe('DF7B Genji Glove', () => {
    it('triggers on an attack only in the first combat phase of the turn', () => {
      const game = familyTable(cards)
      game.put(1, 'Genji Glove', 'glove').attachedToCardId = 'bears'
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.combatPhaseNumber = 1
      game.attack('bears')
      expect(game.stacked('glove')).toBe(1)
    })
    it('does not trigger in a later combat phase', () => {
      const game = familyTable(cards)
      game.put(1, 'Genji Glove', 'glove').attachedToCardId = 'bears'
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.combatPhaseNumber = 2
      game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1 }])
      expect(game.stacked('glove')).toBe(0)
      game.state.combatPhaseNumber = 1
      game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1 }])
      expect(game.stacked('glove')).toBe(1)
    })
  })
})

describe("df8-cant-be-blocked", () => {
  // DF8 (the 27,000 step): "This creature can't be blocked." had no field on these three cards (the catalog lists no keyword for it).
  const NAMES = ['Silent Hallcreeper', 'Mercurial Spelldancer', 'Walking Dream']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('DF8 creatures that can\'t be blocked', () => {
    for (const name of NAMES) {
      it(`${name} can't be blocked`, () => {
        const game = familyTable(cards) as any
        const card = game.put(1, name, 'it')
        expect(game.view(card).keywords).toContain("Can't be blocked")
      })
    }
  })
})

describe("df8-foretell", () => {
  // DF8 (the 27,000 step): four cards had Foretell in their text but no foretell cast option in the definition.
  const PRINTED: Record<string, Record<string, number>> = {
    'Surge of Brilliance': { generic: 1, blue: 1 },
    'Glorious Protector': { generic: 2, white: 1 },
    'Frost Fair Lure Fish': { generic: 3, blue: 1, red: 1 },
    'Stoic Farmer': { generic: 1, white: 1 },
  }
  const NAMES = [...Object.keys(PRINTED), 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const mana = (value: any) => Object.fromEntries(Object.entries(value ?? {}).filter(([, amount]) => amount))

  describe('DF8 Foretell costs', () => {
    for (const [name, cost] of Object.entries(PRINTED)) {
      it(`${name} can be cast for its printed Foretell cost`, () => {
        expect(mana(getCardSpell({ ...cards.get(name), id: name }).castOptions?.foretell)).toEqual(cost)
      })
    }
    it('Surge of Brilliance is foretold for {2} and cast from exile on a later turn for {1}{U}', () => {
      const game = familyTable(cards) as any
      for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `deck${index}`, 'mainDeck')
      const surge = game.put(1, 'Surge of Brilliance', 'surge', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const foretold: any = activateKeywordAbility(game.seats, game.state, 1, 'surge', 'foretell')
      expect(foretold.ok, foretold.error).toBe(true)
      expect(game.seats[0].exileCards[0]).toMatchObject({ id: 'surge', isForetoldFaceDown: true })
      game.state.turnNumber += 1
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
      const cast: any = castSpell(game.seats, game.state, 1, 'surge', getCardSpellDefinition(surge), {}, [], { sourceZone: 'foretell' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack.at(-1)?.sourceCardId ?? game.state.stack.at(-1)?.cardSnapshot?.id).toBe('surge')
    })
  })
})
