// Consolidated test suite (7 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { applyPermanentsEnterTapped, getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardAdventureSpellDefinition, getCardKeywordAbilitySummary, getCardLandRulesDefinition, getCardLandRulesDefinitions, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { clientCastOptions, clientCastTargets, findCastCard, findKeywordAbilityCard } from '../server/rules-casting/client-cast.mjs'
import { withClientDivideAmounts } from '../server/rules-targeting/target-inference.mjs'
import { removePlayersObjects } from '../server/rules-state/control-effects.mjs'
import { divisionCount, placeEntryCounters } from '../server/engine/divided-and-entry-counters.mjs'
import { noteEnteredTogether } from '../server/engine/entry-counters.mjs'
import { resolvePlayers } from '../server/engine/refs.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, playBasicLand, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { abilityHasTargetGroups } from '../server/rules-stack.mjs'
import { expireEndOfTurnEffects, performStateBasedActions } from '../server/rules-state.mjs'
import { getPendingRulesChoiceForSeat } from '../server/table-view.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { describedEffect, removesXCounters } from '../src/features/ability-labels'
import { countedTargetOf } from '../src/features/ability-targets.ts'
import { manaCostText } from '../shared/mana-cost'
import { divideAmountText, dividedX, entwineIsOptionalCost } from '../src/features/spell-cast-choices'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { addSeat } from './support/table-helpers'
import { castOfferTable as b24Table } from './support/family-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { chooseTargetGroup } from './support/table-helpers'

describe("rv45-b25-review", () => {
  // RV45 review of B25 (round 45): each test failed on the reviewed code.

  const LACES = ['Purelace', 'Moonlace', 'Thoughtlace', 'Chaoslace', 'Deathlace', 'Lifelace']
  const NAMES = [...LACES, 'Unsubstantiate', 'Blind Seer', 'Fatehold Charm', 'Brutal Expulsion', 'Press the Enemy', 'Aether Gust', 'Homesickness',
    'Whirlwind Technique', 'Blue Dragon', 'Cemetery Desecrator', 'Press into Service', "All Suns' Dawn", 'Searing Blaze', 'Trial of Agony', 'Terastodon',
    'Immard, the Stormcleaver', 'Rankle, Master of Pranks', 'Command the Dreadhorde', 'Venser, Shaper Savant', 'Waxmane Baku', 'Disciple of the Ring', 'Kargan Intimidator',
    'Dreamshackle Geist', 'Reverberate', 'Deflecting Swat', 'Cloudshift', 'Murder', 'Exalted Angel', 'White Knight', 'Rest in Peace', 'Doubling Season', 'Act of Treason', 'Aegis of the Gods',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Divination', 'Opt', 'Lightning Bolt', 'Shock', 'Giant Growth', 'Forest', 'Island', 'Glorious Anthem',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    expect(NAMES.filter((name) => !cards.get(name))).toEqual([])
  })
  const table = (seats = 2) => { const g = b24Table(cards) as any; if (seats === 3) addSeat(g, cards); return g }
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const top = (g: any) => g.state.stack.at(-1)
  const theirs = (g: any, name: string, targets: any = {}, choices: any = {}) => {
    g.state.activeSeatId = 2; g.state.prioritySeatId = 2
    ok(g.cast(name, targets, choices, 2))
    g.state.prioritySeatId = 1
    return top(g)
  }
  const respond = (g: any, name: string, targets: any, seatId = 1) => { g.state.prioritySeatId = seatId; ok(g.cast(name, targets, {}, seatId)); g.resolve(); g.state.prioritySeatId = 1 }
  const options = (g: any) => (g.choice()?.decision?.options ?? []).map((option: any) => option.value ?? option.id)
  const labels = (g: any) => (g.choice()?.decision?.options ?? []).map((option: any) => String(option.label ?? option.name))
  const answer = (g: any, value: any) => g.answer(g.choice().chooserSeatId, Array.isArray(value) ? { values: value, cardIds: value } : { value })
  // Resolve until a prompt waits (or the stack is empty).
  const toChoice = (g: any) => { for (let guard = 0; guard < 20 && !g.choice() && g.state.stack.length; guard += 1) g.resolve() }
  const counters = (g: any, id: string, type: string) => getCounterAmount(g.find(id), type)
  const steal = (g: any, id: string, seatId: number) => {
    for (const seat of g.seats) {
      const index = seat.battlefieldCards.findIndex((card: any) => card.id === id)
      if (index < 0) continue
      const [card] = seat.battlefieldCards.splice(index, 1)
      g.seats.find((entry: any) => entry.id === seatId).battlefieldCards.push(card)
      return
    }
  }

  // The client's cast: each prompt is answered with the candidate `pick` names.
  function clientCast(g: any, name: string, pick: string, extra: any = {}) {
    const id = `${name}-cast`
    if (!g.seats[0].handCards.some((card: any) => card.id === id)) g.put(1, name, id, 'handCards')
    let targets: any = {}; let choices: any = extra
    const offered: any[] = []
    for (let guard = 0; guard < 6; guard += 1) {
      const payload = { cardId: id, ...targets, ...choices, askTargetGroups: true }
      g.state.prioritySeatId = 1
      const card = findCastCard(g.seats, g.state, g.seats[0], 'hand', id)
      const response: any = castSpell(g.seats, g.state, 1, id, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone: 'hand' } as any)
      if (!response.targetGroupChoice) return { response, offered }
      const ids = response.targetGroupChoice.candidates.map((candidate: any) => Object.values(candidate.value)[0])
      offered.push(ids)
      const value: any = chooseTargetGroup(response.targetGroupChoice, name, (seatId) => `Player ${seatId}`, () => String(ids.indexOf(pick) + 1))
      ;[targets, choices] = addTargetGroup(targets, choices, response.targetGroupChoice, value)
    }
    throw new Error('The cast never finished.')
  }

  describe('a spell-or-permanent target from the client (601.2c, 115.1)', () => {
    const summaryOf = (g: any, name: string) => { g.put(1, name, `${name}-cast`, 'handCards'); return getCardSpellSummary(g.seats[0].handCards.at(-1), g.seats, g.state, 1) as any }
    it.each([...LACES, 'Unsubstantiate', 'Press the Enemy', 'Aether Gust'])('%s offers permanents and spells', (name) => {
      for (const side of ['bears', 'spell']) {
        const g = table()
        g.put(2, 'Grizzly Bears', 'bears')
        // Aether Gust: a red or green spell.
        const spell = theirs(g, 'Shock', { targetSeatId: 1 })
        const summary = summaryOf(g, name)
        expect([summary.targetGroups, summary.targetKind]).toEqual([true, undefined])
        const pick = side === 'bears' ? 'bears' : spell.id
        const { response, offered } = clientCast(g, name, pick)
        ok(response)
        expect(offered).toEqual([expect.arrayContaining(['bears', spell.id])])
        expect(top(g).targets[0]).toMatchObject(side === 'bears' ? { cardId: 'bears' } : { stackObjectId: spell.id })
      }
    })
    it('Brutal Expulsion (a mode of "choose one or both") and Fatehold Charm ("choose one")', () => {
      for (const [name, choices] of [['Brutal Expulsion', { modeIndexes: [0] }], ['Fatehold Charm', { modeIndexes: [1] }]] as const) {
        const g = table()
        g.put(2, 'Grizzly Bears', 'bears')
        theirs(g, 'Divination')
        const summary = summaryOf(g, name)
        expect(summary.modes[choices.modeIndexes[0]]).toMatchObject({ targetGroups: true })
        expect(summary.modes[choices.modeIndexes[0]].targetKind).toBeUndefined()
        ok(clientCast(g, name, 'bears', choices).response)
        g.resolve()
        expect(g.zone(2, 'handCards')).toEqual(['bears'])
      }
      // The charm's other modes are cast as before.
      const g = table(); g.put(1, 'Grizzly Bears', 'mine')
      const { response, offered } = clientCast(g, 'Fatehold Charm', '', { modeIndexes: [2] })
      ok(response); expect(offered).toEqual([]); g.drain()
      expect(g.view(g.find('mine'))).toMatchObject({ power: 3, toughness: 4 })
    })
    it('Blind Seer\'s ability', () => {
      const g = table()
      g.put(1, 'Blind Seer', 'seer'); g.put(2, 'Grizzly Bears', 'bears')
      const spell = theirs(g, 'Divination')
      const ability = (getCardActivatedAbilityDefinition(g.find('seer'), g.seats, { turnState: g.state }) as any).activatedAbilities[0]
      expect(abilityHasTargetGroups(ability)).toBe(true)
      const activate = (targetGroups: any[]) => activateLandAbility(g.seats, g.state, 1, 'seer', 0, ...Array(25).fill(undefined), targetGroups, true) as any
      const asked = activate([])
      expect(asked.targetGroupChoice.candidates.map((candidate: any) => Object.values(candidate.value)[0])).toEqual(expect.arrayContaining(['bears', spell.id]))
      ok(activate([{ cardId: 'bears' }]))
      g.drain(['black'])
    })
  })

  describe('the activation prompts of the client', () => {
    const abilitiesOf = (g: any, id: string) => (getCardActivatedAbilityDefinition(g.find(id), g.seats, { turnState: g.state }) as any).activatedAbilities
    it('Waxmane Baku: X is asked for "Remove X ki counters"', () => {
      const g = table(); g.put(1, 'Waxmane Baku', 'baku')
      expect(abilitiesOf(g, 'baku').map(removesXCounters)).toEqual([true])
    })
    it('Disciple of the Ring, Kargan Intimidator: the modes are told apart', () => {
      const g = table(); g.put(1, 'Disciple of the Ring', 'disciple'); g.put(1, 'Kargan Intimidator', 'kargan')
      expect(abilitiesOf(g, 'disciple').map(describedEffect)).toEqual(['Counter target noncreature spell unless its controller pays {2}.',
        'This creature gets +1/+1 until end of turn.', 'Tap target creature.', 'Untap target creature.'])
      expect(new Set(abilitiesOf(g, 'kargan').map(describedEffect)).size).toBe(3)
    })
  })

  describe('targets that are illegal or not chosen (608.2b, 601.2c)', () => {
    it('Homesickness: the player became illegal, the creatures are still tapped', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'bears')
      ok(g.cast('Homesickness', { targetGroups: [{ seatId: 2 }, { cardIds: ['bears'] }] }))
      g.put(2, 'Aegis of the Gods', 'aegis')
      const hand = g.zone(2, 'handCards').length
      ok(g.resolve())
      expect([g.state.stack.length, g.zone(2, 'handCards').length - hand, counters(g, 'bears', 'stun')]).toEqual([0, 0, 1])
    })
    it('Blue Dragon: fewer than three targets', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'bears')
      g.enter('Blue Dragon', 'dragon')
      g.drain(['bears'])
      expect(g.state.stack).toEqual([])
      expect(g.view(g.find('bears')).power).toBe(-1)
    })
    it('Trial of Agony: with one target gone the other is the one chosen, and one that changed controller makes both illegal', () => {
      for (const gone of ['bears', 'giant']) {
        const g = table()
        g.put(2, 'Grizzly Bears', 'bears'); g.put(2, 'Hill Giant', 'giant')
        const left = gone === 'bears' ? 'giant' : 'bears'
        ok(g.cast('Trial of Agony', { targetGroups: [{ cardId: 'bears' }, { cardId: 'giant' }] }))
        respond(g, 'Murder', { targetCardId: gone }, 2)
        g.drain()
        expect([gone, g.find(left)]).toEqual([gone, undefined])
        const other = table(3)
        other.put(2, 'Grizzly Bears', 'bears'); other.put(2, 'Hill Giant', 'giant')
        ok(other.cast('Trial of Agony', { targetGroups: [{ cardId: 'bears' }, { cardId: 'giant' }] }))
        steal(other, gone, 3)
        other.drain()
        expect([gone, Boolean(other.find('bears')), Boolean(other.find('giant'))]).toEqual([gone, true, true])
        expect(other.view(other.find(left)).keywords).not.toContain("Can't block")
      }
    })
    it('Command the Dreadhorde: a target card that was put onto the battlefield and died is another card (400.7)', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'bears', 'graveyardCards'); g.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      ok(g.cast('Command the Dreadhorde', { targetGroups: [{ cardIds: ['bears', 'giant'] }] }))
      // (As after an instant that returned it to the battlefield, where it died.)
      const bears = g.seats[1].graveyardCards.find((card: any) => card.id === 'bears'); bears.battlefieldExits = (bears.battlefieldExits ?? 0) + 1
      g.drain()
      expect(g.zone(2, 'graveyardCards')).toContain('bears')
      expect(g.zone(1, 'battlefieldCards')).toContain('giant')
    })
  })

  describe('new targets for a copy (707.10c) or a changed object (115.7)', () => {
    const copy = (g: any) => { const id = top(g).id; g.state.prioritySeatId = 1; ok(g.cast('Reverberate', { stackObjectId: id })); toChoice(g) }
    const pick = (g: any, wanted: Record<string, string>) => {
      for (let guard = 0; guard < 12 && (g.choice() || top(g)?.spellCopy); guard += 1) {
        if (!g.choice()) { g.resolve(); continue }
        const value = options(g).find((option: string) => wanted[option]) ?? options(g)[0]
        delete wanted[value]
        answer(g, value)
      }
    }
    it('a counted list: Homesickness\'s copy stuns the new creature', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'a'); g.put(2, 'Hill Giant', 'b')
      ok(g.cast('Homesickness', { targetGroups: [{ seatId: 2 }, { cardIds: ['a'] }] }))
      copy(g); pick(g, { b: 'x' })
      expect([counters(g, 'a', 'stun'), counters(g, 'b', 'stun')]).toEqual([0, 1])
    })
    it('a slot beyond the first: All Suns\' Dawn\'s red card', () => {
      const g = table()
      g.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); g.put(1, 'Shock', 'shock', 'graveyardCards')
      ok(g.cast("All Suns' Dawn", { targetGroups: [null, null, null, { cardId: 'bolt' }, null] }))
      copy(g); pick(g, { shock: 'x' })
      expect(g.zone(1, 'handCards')).toContain('shock')
      expect(g.zone(1, 'graveyardCards')).toContain('bolt')
    })
    it('a spell-or-permanent target: from the permanent to a spell and back (Unsubstantiate)', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'bears')
      const spell = theirs(g, 'Divination')
      ok(g.cast('Unsubstantiate', { targetCardId: 'bears' }))
      copy(g)
      const option = options(g).find((value: string) => value.includes(spell.id))
      expect(option).toBeDefined()
      answer(g, option); g.resolve()
      expect(g.zone(2, 'handCards')).toEqual(['Divination-spell'])
      expect(g.find('bears')).toBeTruthy()
    })
    it('a target tied to the player: Searing Blaze\'s creature is one the new player controls', () => {
      const g = table(3)
      g.put(2, 'Serra Angel', 'two'); g.put(3, 'Serra Angel', 'three')
      ok(g.cast('Searing Blaze', { targetGroups: [{ seatId: 2 }, { cardId: 'two' }] }))
      copy(g); answer(g, '3'); toChoice(g)
      if (g.choice()) { expect(options(g)).toEqual(['three']); answer(g, 'three') }
      g.drain()
      expect([g.seats[1].lifeTotal, g.seats[2].lifeTotal, g.find('two').damageMarked ?? 0, g.find('three').damageMarked]).toEqual([19, 19, 1, 1])
    })
    it('the player isn\'t offered when no creature of that player could be the other target', () => {
      const g = table(3)
      g.put(2, 'Serra Angel', 'two'); g.put(2, 'Grizzly Bears', 'bears')
      ok(g.cast('Searing Blaze', { targetGroups: [{ seatId: 2 }, { cardId: 'two' }] }))
      copy(g)
      expect(options(g)).not.toContain('3')
    })
    it('Deflecting Swat: the target tied to the changed player must change too (115.7d)', () => {
      const g = table(3)
      g.put(1, 'Serra Angel', 'mine'); g.put(3, 'Serra Angel', 'three')
      theirs(g, 'Searing Blaze', { targetGroups: [{ seatId: 1 }, { cardId: 'mine' }] })
      ok(g.cast('Deflecting Swat', { stackObjectId: top(g).id })); toChoice(g)
      answer(g, 'seat:3')
      expect(options(g)).toEqual(['card:three'])
      answer(g, 'card:three'); g.drain()
      expect([g.seats[0].lifeTotal, g.seats[2].lifeTotal, g.find('mine').damageMarked ?? 0, g.find('three').damageMarked]).toEqual([20, 19, 0, 1])
    })
    it('a copy\'s target that left and came back is illegal (400.7)', () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      ok(g.cast('Shock', { targetCardId: 'giant' }))
      copy(g)
      if (g.choice()) answer(g, 'keep')
      respond(g, 'Cloudshift', { targetCardId: 'giant' }, 2)
      g.drain()
      expect(g.find('giant').damageMarked ?? 0).toBe(0)
    })
  })

  describe('what happens to the objects', () => {
    it('Brutal Expulsion: a creature destroyed later this turn is exiled instead (614.1a, 700.4)', () => {
      const g = table()
      g.put(2, 'Serra Angel', 'angel')
      ok(g.cast('Brutal Expulsion', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'angel' } } })); g.drain()
      g.run('Murder', { targetCardId: 'angel' })
      expect([g.zone(2, 'exileCards'), g.zone(2, 'graveyardCards')]).toEqual([['angel'], []])
    })
    it('Cemetery Desecrator: the reflexive trigger can\'t target a creature with protection from black (702.16b)', () => {
      const g = table()
      g.put(2, 'Serra Angel', 'exiled', 'graveyardCards'); g.put(2, 'White Knight', 'knight'); g.put(2, 'Hill Giant', 'giant'); g.put(2, 'Grizzly Bears', 'bears')
      g.enter('Cemetery Desecrator', 'desecrator'); toChoice(g)
      answer(g, ['1'])
      expect(options(g)).toEqual(expect.arrayContaining(['giant', 'bears']))
      expect(options(g)).not.toContain('knight')
    })
    it('Terastodon destroys the permanents together (Rest in Peace, Doubling Season)', () => {
      const peace = table()
      peace.put(2, 'Rest in Peace', 'peace'); peace.put(2, 'Forest', 'forest')
      peace.enter('Terastodon', 'tera'); toChoice(peace); answer(peace, ['peace', 'forest']); peace.drain()
      expect([peace.tokens(2, 'Elephant').length, peace.zone(2, 'exileCards').sort()]).toEqual([0, ['forest', 'peace']])
      const season = table()
      season.put(2, 'Doubling Season', 'season'); season.put(2, 'Forest', 'forest')
      season.enter('Terastodon', 'tera'); toChoice(season); answer(season, ['forest', 'season']); season.drain()
      expect(season.tokens(2, 'Elephant')).toHaveLength(2)
    })
    it('Immard: without a charge counter there is none to remove, so one is put on it (608.2d)', () => {
      const g = table()
      g.enter('Immard, the Stormcleaver', 'immard')
      g.drain()
      expect(g.state.stack).toEqual([])
      const none = table()
      none.enter('Immard, the Stormcleaver', 'immard'); none.resolve()
      expect(none.choice()).toBeFalsy()
      expect(counters(none, 'immard', 'charge')).toBe(1)
    })
    it('Rankle: the creatures are chosen in turn order and sacrificed together (101.4)', () => {
      const g = table()
      const rankle = g.put(1, 'Rankle, Master of Pranks', 'rankle'); rankle.enteredTurnNumber = 0
      g.put(1, 'Grizzly Bears', 'mine'); g.put(2, 'Grizzly Bears', 'theirs'); g.put(2, 'Hill Giant', 'other')
      g.attack('rankle'); g.drain(); g.dealCombatDamage()
      const index = labels(g).findIndex((label: string) => label === 'Each player sacrifices a creature of their choice.')
      answer(g, [String(options(g)[index])]); toChoice(g)
      answer(g, ['mine'])
      expect(g.choice().chooserSeatId).toBe(2)
      expect(g.find('mine')).toBeTruthy()
      answer(g, ['theirs']); g.drain()
      expect([g.find('mine'), g.find('theirs')]).toEqual([undefined, undefined])
    })
  })

  describe('a face-down object\'s name stays hidden in prompts (708.5)', () => {
    it('Venser\'s trigger: a face-down spell and permanent; the prompt says "spell or permanent"', () => {
      const g = table()
      theirs(g, 'Exalted Angel', {}, { morph: true }); g.drain()
      g.enter('Venser, Shaper Savant', 'venser')
      expect(labels(g).join()).not.toContain('Exalted Angel')
      expect(labels(g).join()).toContain('Face-down card')
      expect(g.choice().decision.prompt).toContain('target spell or permanent')
      const stacked = table()
      theirs(stacked, 'Exalted Angel', {}, { morph: true })
      stacked.enter('Venser, Shaper Savant', 'venser')
      expect(labels(stacked).join()).not.toContain('Exalted Angel')
    })
    it('Dreamshackle Geist\'s trigger, a copy\'s new target, and a spell target from the client', () => {
      const g = table()
      theirs(g, 'Exalted Angel', {}, { morph: true }); g.drain()
      g.state.activeSeatId = 1
      g.put(1, 'Dreamshackle Geist', 'geist'); g.put(2, 'Grizzly Bears', 'bears')
      g.step('precombatMain'); answer(g, '0')
      expect(labels(g).join()).not.toContain('Exalted Angel')
      g.drain()
      g.put(2, 'Hill Giant', 'giant')
      ok(g.cast('Shock', { targetCardId: 'giant' })); ok(g.cast('Reverberate', { stackObjectId: top(g).id })); toChoice(g)
      expect(labels(g).join()).toContain('Face-down card')
      expect(labels(g).join()).not.toContain('Exalted Angel')
    })
  })
})

describe("rv45-b26-review", () => {
  // RV45: the review of package B26 (round 45). Each test fails on the code before its fix.

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Rolling Thunder', 'Fire Covenant', 'Infernal Harvest', 'Jaws of Stone', 'Volcanic Wind', 'Monstrous Onslaught',
      'Living Inferno', 'Orca, Siege Demon', 'Lathiel, the Bounteous Dawn', 'Court of Garenbrig', 'Ravenous Gigantotherium', 'Storm the Seedcore',
      'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Mountain', 'Plains', 'Primal Surge', 'Eureka', 'Wild Growth', 'Elkin Lair',
      'Swords to Plowshares', 'Brotherhood Outcast', 'Curse of Opulence', 'Aetherspouts', 'Collected Conjuring', "Lovestruck Beast // Heart's Desire",
      'Assault // Battery', 'Wrath of God', 'Divination', 'Boneyard Parley'])
  })
  const T = () => familyTable(cards) as any
  const summary = (game: any, name: string) => getCardSpellSummary(cards.get(name), game.seats, game.state, 1) as any

  describe('RV45 divided amounts in the client (601.2d, 602.2b)', () => {
    it('tells the client the counted amount to divide, as it is now', () => {
      const game = T()
      game.put(1, 'Mountain', 'm1'); game.put(1, 'Mountain', 'm2'); game.put(2, 'Mountain', 'm3')
      expect(summary(game, 'Jaws of Stone').targetDivideAmount).toBe(2)
      expect(summary(game, 'Volcanic Wind')).toMatchObject({ targetDivideAmount: 0, targetCount: { min: 0, max: 0 } })
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      expect(summary(game, 'Volcanic Wind')).toMatchObject({ targetDivideAmount: 2, targetCount: { min: 1 } })
      expect(summary(game, 'Monstrous Onslaught').targetDivideAmount).toBe(4)
    })
    it('asks the shares of an announced X: their total is X', () => {
      const game = T()
      for (const name of ['Rolling Thunder', 'Fire Covenant', 'Infernal Harvest']) {
        expect(summary(game, name)).toMatchObject({ targetDivideAmount: 'X', variableManaCost: true, targetCount: { min: 0 } })
      }
      expect(divideAmountText('X')).toBe('X')
      expect(dividedX('X', [2, 3])).toBe(5)
    })
    it('gives an activated ability its live amount (Living Inferno)', () => {
      const game = T()
      const inferno = game.put(1, 'Living Inferno', 'inferno'); inferno.plusOneCounters = 2
      const abilities = (getCardActivatedAbilityDefinition(inferno, game.seats) as any).activatedAbilities
      const [ability] = withClientDivideAmounts(abilities, game.seats, game.state, inferno)
      expect(countedTargetOf(ability as any)).toMatchObject({ divideAmount: 10, count: { min: 1 } })
    })
  })

  describe('RV45 "among up to N targets" may have no target (115.6)', () => {
    const upkeep = (answers: any[]) => {
      const game = T()
      game.enter('Court of Garenbrig', 'court'); game.drain()
      const mine = game.put(1, 'Hill Giant', 'mine'); mine.plusOneCounters = 1
      game.put(2, 'Grizzly Bears', 'theirs')
      game.step('untap', 1)
      game.drain(answers)
      return game
    }
    it('Court of Garenbrig: no target, and the monarch still doubles', () => {
      const game = upkeep([[]])
      expect(game.find('theirs').plusOneCounters ?? 0).toBe(0)
      expect(game.find('mine').plusOneCounters).toBe(2)
    })
    it('Ravenous Gigantotherium alone need not target itself', () => {
      const game = T()
      game.enter('Ravenous Gigantotherium', 'giga')
      expect(game.choice().decision.min).toBe(0)
      game.drain([[]])
      expect(game.find('giga').damageMarked ?? 0).toBe(0)
    })
    it('Storm the Seedcore without a target still gives vigilance and trample', () => {
      const game = T()
      game.put(1, 'Grizzly Bears', 'bear')
      expect(summary(game, 'Storm the Seedcore').targetCount).toEqual({ min: 0, max: 4 })
      game.run('Storm the Seedcore', { targetCardIds: [] })
      expect(game.find('bear').plusOneCounters ?? 0).toBe(0)
      expect((deriveCardCharacteristics(game.find('bear'), game.state.continuousEffects ?? [], game.seats, game.state) as any).keywords).toEqual(expect.arrayContaining(['Vigilance', 'Trample']))
    })
    it('Storm the Seedcore distributes its four counters as announced', () => {
      const game = T()
      game.put(1, 'Grizzly Bears', 'bear'); game.put(1, 'Hill Giant', 'giant')
      game.run('Storm the Seedcore', { targetCardIds: ['bear', 'giant'], divisions: [3, 1] })
      expect([game.find('bear').plusOneCounters, game.find('giant').plusOneCounters]).toEqual([3, 1])
    })
  })

  describe('RV45 a trigger with more splits than can be listed (601.2d)', () => {
    it('counts the splits without building them', () => {
      expect([divisionCount(4, 2), divisionCount(4, 1), divisionCount(3, 4), divisionCount(3, 2, true)]).toEqual([3, 1, 0, 3])
      expect(divisionCount(999, 30)).toBe(1000)
    })
    it('Lathiel: every share can be entered, and the total may be less than the life gained', () => {
      const game = T()
      game.put(1, 'Lathiel, the Bounteous Dawn', 'lathiel')
      for (const id of ['a', 'b', 'c', 'd']) game.put(1, 'Grizzly Bears', id)
      game.state.lifeGainedBySeatThisTurn = { 1: 40 }
      game.step('postcombatMain', 1)
      game.answer(1, { values: ['a', 'b', 'c', 'd'], cardIds: ['a', 'b', 'c', 'd'] })
      expect(game.choice().decision).toMatchObject({ type: 'distribute', total: 40, minEach: 1, upTo: true })
      const distribution = { 'card:a': 1, 'card:b': 2, 'card:c': 3, 'card:d': 20 }
      game.answer(1, { distribution })
      game.drain()
      expect(['a', 'b', 'c', 'd'].map((id) => game.find(id).plusOneCounters)).toEqual([1, 2, 3, 20])
    })
    it('Orca, Siege Demon: 14 damage among six targets with any shares', () => {
      const game = T()
      const orca = game.put(1, 'Orca, Siege Demon', 'orca'); orca.plusOneCounters = 10
      for (const id of ['a', 'b', 'c', 'd', 'e']) game.put(2, 'Serra Angel', id)
      game.kill('orca')
      game.answer(1, { values: ['a', 'b', 'c', 'd', 'e', 'seat:2'], cardIds: ['a', 'b', 'c', 'd', 'e', 'seat:2'] })
      expect(game.choice().decision).toMatchObject({ type: 'distribute' })
      const total = game.choice().decision.total
      game.answer(1, { distribution: { 'card:a': 1, 'card:b': 1, 'card:c': 1, 'card:d': 1, 'card:e': 1, 'seat:2': total - 5 } })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20 - (total - 5))
    })
  })

  describe('RV45 card fixes', () => {
    const pick = (game: any, seatId: number, ...ids: string[]) => game.answer(seatId, { values: ids, cardIds: ids })
    const library = (game: any, names: string[]) => {
      game.seats[0].mainDeck = []
      names.forEach((name, index) => game.put(1, name, `l${index}`, 'mainDeck'))
      game.seats[0].mainDeck.reverse()
    }

    it('Primal Surge stops when the Aura has nothing to enchant (303.4g, "if you do")', () => {
      const game = T()
      library(game, ['Grizzly Bears', 'Wild Growth', 'Hill Giant'])
      game.cast('Primal Surge'); game.resolve()
      pick(game, 1, 'l0'); pick(game, 1, 'l1')
      expect(game.choice()).toBeFalsy()
      expect(game.zone(1, 'exileCards')).toEqual(['l1'])
      expect(game.zone(1, 'battlefieldCards')).toEqual(['l0'])
      expect(game.zone(1, 'mainDeck')).toEqual(['l2'])
    })
    it('Eureka ends when the only card chosen is such an Aura', () => {
      const game = T()
      game.put(1, 'Wild Growth', 'growth', 'handCards')
      game.cast('Eureka'); game.resolve()
      pick(game, 1, 'growth')
      expect(game.choice()).toBeFalsy()
      expect(game.zone(1, 'handCards')).toContain('growth')
    })

    it('Elkin Lair: a card that was played and then exiled by something else stays exiled (400.7)', () => {
      const lair = (leave: boolean) => {
        const game = T()
        game.put(1, 'Elkin Lair', 'lair'); game.seats[1].handCards = []
        game.put(2, 'Grizzly Bears', 'bear', 'handCards')
        game.step('untap', 2); game.drain()
        expect(game.zone(2, 'exileCards')).toEqual(['bear'])
        if (leave) {
          Object.assign(game.state, { step: 'precombatMain', activeSeatId: 2, prioritySeatId: 2 }); game.mana()
          const played: any = castSpell(game.seats, game.state, 2, 'bear', getCardSpellDefinition(game.seats[1].exileCards[0]), {},
            getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
          expect(played.ok, played.error).toBe(true)
          game.resolve()
          const swords = game.cast('Swords to Plowshares', { targetCardId: 'bear' }, {}, 1)
          expect(swords.ok, swords.error).toBe(true)
          game.resolve()
          expect(game.zone(2, 'exileCards')).toEqual(['bear'])
        }
        game.step('postcombatMain', 2); game.drain()
        return game
      }
      expect(lair(false).zone(2, 'graveyardCards')).toEqual(['bear'])
      const played = lair(true)
      expect(played.zone(2, 'exileCards')).toEqual(['bear'])
      expect(played.zone(2, 'graveyardCards')).toEqual([])
    })

    it('Brotherhood Outcast returns an Aura that enchants a player (303.4f)', () => {
      const game = T()
      game.put(1, 'Curse of Opulence', 'curse', 'graveyardCards')
      game.enter('Brotherhood Outcast', 'outcast')
      game.answer(1, { value: game.offered()[0] })
      game.answer(1, { value: 'curse' })
      game.resolve()
      expect(game.choice().decision).toMatchObject({ type: 'choosePlayer', options: expect.arrayContaining([expect.objectContaining({ seatId: 2 })]) })
      game.answer(1, { seatId: 2 })
      game.drain()
      expect(game.seatOf('curse')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toEqual([])
    })

    it('Aetherspouts asks the active player first (101.4)', () => {
      const game = T()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Hill Giant', 'giant').ownerSeatId = 2
      game.attack('mine', 'giant')
      expect(game.cast('Aetherspouts', {}, {}, 2).ok).toBe(true)
      game.resolve()
      expect(game.choice().chooserSeatId).toBe(1)
    })

    it('Collected Conjuring offers a half or an Adventure that is a sorcery with mana value 3 or less (709.3b, 715.3b)', () => {
      const game = b24Table(cards) as any
      library(game, ["Lovestruck Beast // Heart's Desire", 'Assault // Battery', 'Wrath of God', 'Divination', 'Plains', 'Plains'])
      game.put(2, 'Hill Giant', 'giant')
      game.cast('Collected Conjuring'); game.resolve()
      expect(game.choice().decision.options.map((option: any) => option.id).sort()).toEqual(['l0', 'l1', 'l3'])
      const cast = (cardId: string, face: number, targets: any, choices: any) => {
        const card = game.seats[0].exileCards.find((item: any) => item.id === cardId)
        const definition = choices.adventureFaceIndex ? getCardAdventureSpellDefinition(card, 1) : getCardSpellDefinition(card, face)
        return castSpell(game.seats, game.state, 1, cardId, definition, targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect', ...choices }) as any
      }
      // Lovestruck Beast itself (a creature) and Battery (mana value 4) can't be cast this way.
      expect(cast('l0', 0, {}, {}).ok).toBe(false)
      expect(cast('l1', 1, {}, { splitFaceIndex: 1 }).error).toContain('mana value is more than 3')
      const desire = cast('l0', 0, {}, { adventureFaceIndex: 1 })
      expect(desire.ok, desire.error).toBe(true)
      const assault = cast('l1', 0, { targetCardId: 'giant' }, { splitFaceIndex: 0 })
      expect(assault.ok, assault.error).toBe(true)
    })

    it('Boneyard Parley names the cards of the piles to choose from', () => {
      const game = T()
      game.put(2, 'Grizzly Bears', 'bear', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.cast('Boneyard Parley', { targetCardIds: ['bear', 'giant'] }).ok).toBe(true)
      game.resolve()
      pick(game, 2, 'bear')
      expect(game.choice().decision.options).toEqual([{ value: 'pile-one', label: 'The first pile: Grizzly Bears' },
        { value: 'pile-two', label: 'The second pile: Hill Giant' }])
    })
  })
})

describe("rv45-b27-review", () => {
  // RV45 (B27): the review of round 45's package B27. Each test failed before the fix it names.

  const NAMES = ["Dream's Grip", 'Barbed Lightning', 'Blinding Beam', 'Betrayal of Flesh', 'Gravedig', "Kaya's Guile", 'Rain of Rust', 'Coiling Rebirth',
    "Dromoka's Command", 'Extremis Elite', 'Unliving Legionnaire', 'Abomination, Terrifying Titan', 'Hulk, Gamma Goliath', 'Wonder Man, Hollywood Hero', 'Brawn, Amadeus Cho',
    'Piercing Rays', 'Proclamation of Rebirth', 'Lamplight Phoenix', 'Wildfire Howl', 'Jolly Gerbils', 'Satoru Umezawa', 'Yuffie, Materia Hunter',
    'Ninja of the Deep Hours', 'Past in Flames', 'Cloudshift', 'Cackling Counterpart', 'Twincast', 'Murder', 'Act of Aggression', 'Hill Giant', 'Grizzly Bears', 'Serra Angel',
    'Savannah Lions', 'Blood Artist', 'Colossal Dreadmaw', 'Sol Ring', 'Island', 'Aven Riftwatcher']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // The table with the client's part: casts and activations go out as the browser sends them, and the server's target questions
  // (`targetGroupChoice`) are answered through the client's prompt with the listed ids.
  function T(players = 2) {
    const g = familyTable(cards) as any
    if (players === 3) g.seats.push({ ...structuredClone(g.seats[1]), id: 3, resumeToken: 'seat-3', handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] })
    for (const seat of g.seats) seat.mainDeck = ['a', 'b', 'c', 'd'].map((id) => ({ ...structuredClone(cards.get('Island')), id: `${seat.id}-${id}`, ownerSeatId: seat.id }))
    const old = (seatId: number, name: string, id: string) => Object.assign(g.put(seatId, name, id), { enteredTurnNumber: -5 })
    const prompted = (picks: string[][], asked: string[], choice: any) => chooseTargetGroup(choice, 'Spell', (id) => `Player ${id}`, (text) => {
      asked.push(text)
      return picks.shift()!.map((id) => choice.candidates.findIndex(({ value }: any) => String(value.cardId ?? value.seatId ?? value.stackObjectId) === id) + 1).join(',')
    }) as any
    const pool = (mana: any, seatId = 1) => { for (const key of Object.keys(g.seats[seatId - 1].manaCounters)) g.seats[seatId - 1].manaCounters[key] = mana[key] ?? 0 }
    const request = (name: string, payload: any, picks: string[][] = [], { seatId = 1, zone = 'handCards', sourceZone = 'hand' } = {}) => {
      const id = `${name}-cast`
      g.put(seatId, name, id, zone); g.mana(); g.state.prioritySeatId = seatId; refreshBattlefieldRuleEffects(g.seats, g.state)
      let targets: any = {}; let choices: any = payload
      const asked: string[] = []
      for (let round = 0; round < 6; round += 1) {
        const sent = { ...choices, ...targets, askTargetGroups: true }
        const result = castSpell(g.seats, g.state, seatId, id, getCardSpellDefinition(findCastCard(g.seats, g.state, g.seats[seatId - 1], sourceZone, id) as any) as any,
          clientCastTargets(sent), getBattlefieldTriggeredAbilities, { ...clientCastOptions(sent), sourceZone } as any) as any
        if (!result.targetGroupChoice) { if (result.ok) g.trigger(result.events ?? []); return { ...result, asked } }
        ;[targets, choices] = addTargetGroup(targets, choices, result.targetGroupChoice, prompted(picks, asked, result.targetGroupChoice)) as any
      }
      throw new Error('The server kept asking.')
    }
    const use = (ability: string, id: string, picks: string[][] = [], target?: string) => {
      g.state.prioritySeatId = 1; refreshBattlefieldRuleEffects(g.seats, g.state)
      expect(findKeywordAbilityCard(g.seats, g.state, g.seats[0], ability, id).card?.id).toBe(id)
      const groups: any[] = []; const asked: string[] = []
      for (let round = 0; round < 4; round += 1) {
        const result = (activateKeywordAbility as any)(g.seats, g.state, 1, id, ability, target, getBattlefieldTriggeredAbilities, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined, groups.length ? groups : undefined, true)
        if (!result.targetGroupChoice) return { ...result, asked }
        groups.push(prompted(picks, asked, result.targetGroupChoice))
      }
      throw new Error('The server kept asking.')
    }
    // Cast in response and resolve just that.
    const respond = (name: string, targets: any, seatId = 1) => {
      const depth = g.state.stack.length; const id = `${name}-response-${depth}-${g.seats[seatId - 1].graveyardCards.length}`
      g.put(seatId, name, id, 'handCards'); g.mana(); g.state.prioritySeatId = seatId
      const result = castSpell(g.seats, g.state, seatId, id, getCardSpellDefinition(g.seats[seatId - 1].handCards.at(-1)) as any, targets, getBattlefieldTriggeredAbilities) as any
      expect(result.ok, result.error).toBe(true); g.trigger(result.events ?? [])
      while (g.state.stack.length > depth && !g.state.pendingKeywordChoice) g.resolve()
    }
    const combat = (attackers: any[]) => Object.assign(g.state, { step: 'declareBlockers', activeSeatId: 1, prioritySeatId: 1, attackersFinalized: true, blockersFinalized: true, attackers, blockers: [] })
    return { ...g, old, pool, request, use, respond, combat, names: (seatId: number) => g.seats[seatId - 1].battlefieldCards.map((card: any) => card.name) }
  }
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }

  describe('RV45 client: spells with a target in each mode', () => {
    it("Dream's Grip entwined asks one target for each mode (601.2c, 702.42b)", () => {
      const g = T(); g.old(1, 'Grizzly Bears', 'bear').rotation = 90; g.old(2, 'Hill Giant', 'giant')
      expect((getCardSpellSummary(cards.get("Dream's Grip")) as any).modes.every((mode: any) => mode.targetGroups === true)
        || (getCardSpellSummary(cards.get("Dream's Grip")) as any).targetGroups).toBe(true)
      const result = ok(g.request("Dream's Grip", { entwine: true }, [['giant'], ['bear']]))
      expect(result.asked).toHaveLength(2); expect(result.asked[0]).toContain('Tap target permanent.')
      g.drain(); expect(g.find('giant').rotation).toBe(90); expect(g.find('bear').rotation).toBe(0)
    })
    it('modes of different kinds: Barbed Lightning, Gravedig, Blinding Beam (two creatures, a player)', () => {
      const g = T(); g.old(2, 'Serra Angel', 'angel'); ok(g.request('Barbed Lightning', { entwine: true }, [['angel'], ['2']])); g.drain()
      expect(g.find('angel').damageMarked).toBe(3); expect(g.seats[1].lifeTotal).toBe(17)
      g.put(1, 'Grizzly Bears', 'dead', 'graveyardCards'); ok(g.request('Gravedig', { modeIndexes: [1] }, [['dead']])); g.drain(); expect(g.zone(1, 'handCards')).toContain('dead')
      g.old(2, 'Hill Giant', 'giant'); ok(g.request('Blinding Beam', { modeIndexes: [0] }, [['angel', 'giant']])); g.drain()
      expect([g.find('angel').rotation, g.find('giant').rotation]).toEqual([90, 90])
    })
    it("a mode of two targets on a \"choose two\" spell (Dromoka's Command: fight)", () => {
      const g = T(); g.old(1, 'Serra Angel', 'angel'); g.old(2, 'Grizzly Bears', 'bear')
      const summary = getCardSpellSummary(cards.get("Dromoka's Command")) as any
      const fight = summary.modes.findIndex((mode: any) => /fights/.test(mode.label)); const counter = summary.modes.findIndex((mode: any) => /counter on target creature/.test(mode.label))
      const picks: Record<number, string[][]> = { [fight]: [['angel'], ['bear']], [counter]: [['angel']] }
      const result = g.request("Dromoka's Command", { modeIndexes: [counter, fight].sort() }, [counter, fight].sort().flatMap((index) => picks[index]))
      ok(result); g.drain(); expect(g.seatOf('bear')).toBeUndefined()
    })
    it('Entwine—Sacrifice three lands is one cost: the plain Entwine box is hidden, its lands are paid (Betrayal of Flesh)', () => {
      const summary = getCardSpellSummary(cards.get('Betrayal of Flesh')) as any
      expect(entwineIsOptionalCost(summary)).toBe(true); expect(entwineIsOptionalCost(getCardSpellSummary(cards.get("Dream's Grip")) as any)).toBe(false)
      const g = T(); g.old(2, 'Hill Giant', 'giant'); g.put(1, 'Grizzly Bears', 'dead', 'graveyardCards'); for (const id of ['i1', 'i2', 'i3']) g.old(1, 'Island', id)
      ok(g.request('Betrayal of Flesh', { entwine: true, costs: { optional: ['entwine'], payments: [{ cardIds: ['i1', 'i2', 'i3'] }] } }, [['giant'], ['dead']])); g.drain()
      expect(g.seatOf('giant')).toBeUndefined(); expect(g.names(1)).toEqual(['Grizzly Bears'])
    })
    it('a single target in a graveyard is asked too (Coiling Rebirth)', () => {
      const g = T(); g.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      expect((getCardSpellSummary(cards.get('Coiling Rebirth')) as any).targetGroups).toBe(true)
      ok(g.request('Coiling Rebirth', { giftPromised: true, giftTargetSeatId: 2 }, [['dead']])); g.drain(); expect(g.names(1)).toEqual(['Hill Giant', 'Hill Giant'])
    })
    it('Entwine is an additional cost, paid from any zone (702.42a): Rain of Rust flashed back', () => {
      const g = T(); g.old(2, 'Sol Ring', 'ring'); g.old(2, 'Island', 'land'); g.put(1, 'Rain of Rust', 'rust', 'graveyardCards'); ok(g.request('Past in Flames', {})); g.drain()
      g.mana(); g.state.prioritySeatId = 1
      const result = castSpell(g.seats, g.state, 1, 'rust', getCardSpellDefinition(findCastCard(g.seats, g.state, g.seats[0], 'graveyard', 'rust') as any) as any, {},
        getBattlefieldTriggeredAbilities, { entwine: true, modeTargets: { 0: { targetCardId: 'ring' }, 1: { targetCardId: 'land' } }, sourceZone: 'graveyard' } as any) as any
      ok(result); g.drain(); expect(g.names(2)).toEqual([])
    })
  })

  describe('RV45 client: Power-up and Forecast', () => {
    it('a declared target is asked: any target, up to one graveyard card, an untapped creature', () => {
      const g = T(); g.old(1, 'Extremis Elite', 'elite'); const hit = ok(g.use('powerUp', 'elite', [['2']])); expect(hit.asked[0]).toContain('Player 2'); g.drain(); expect(g.seats[1].lifeTotal).toBe(19)
      g.old(1, 'Unliving Legionnaire', 'legion'); g.put(1, 'Grizzly Bears', 'dead', 'graveyardCards'); ok(g.use('powerUp', 'legion', [['dead']])); g.drain(); expect(g.zone(1, 'handCards')).toContain('dead')
      g.put(1, 'Piercing Rays', 'rays', 'handCards'); g.old(2, 'Hill Giant', 'giant'); g.old(2, 'Hill Giant', 'tapped').rotation = 90
      Object.assign(g.state, { step: 'upkeep', activeSeatId: 1 }); g.mana()
      const rays = ok(g.use('forecast', 'rays', [['giant']])); expect(rays.asked[0].match(/Hill Giant/g)).toHaveLength(1); g.drain(); expect(g.find('giant').rotation).toBe(90)
    })
    it('a hybrid cost is shown, and is paid after its reductions (601.2f): Abomination next to Hulk', () => {
      const g = T(); g.old(1, 'Hulk, Gamma Goliath', 'hulk'); const abomination = g.old(1, 'Abomination, Terrifying Titan', 'abom')
      expect(manaCostText((getCardKeywordAbilitySummary(abomination, g.seats) as any).powerUp.manaCost)).toContain('{R/G}')
      g.pool({ green: 4 }); ok(g.use('powerUp', 'abom')); expect(g.seats[0].manaCounters.green).toBe(0)
    })
    it("Wonder Man's additional time: `used` only when no activation is left", () => {
      const g = T(); g.old(1, 'Wonder Man, Hollywood Hero', 'wonder'); const elite = g.old(1, 'Extremis Elite', 'elite')
      const used = () => (getCardKeywordAbilitySummary(elite, g.seats) as any).powerUp.used
      ok(g.use('powerUp', 'elite', [['2']])); g.drain(); expect(used()).toBe(false)
      g.mana(); ok(g.use('powerUp', 'elite', [['2']])); g.drain(); expect(used()).toBe(true); g.mana(); expect(g.use('powerUp', 'elite', [['2']]).ok).toBe(false)
    })
    it('a permanent that left and came back, and a token copy, have their own activation (400.7, 707.2)', () => {
      const g = T(); g.old(1, 'Extremis Elite', 'elite'); ok(g.use('powerUp', 'elite', [['2']])); g.drain()
      g.respond('Cackling Counterpart', { targetCardId: 'elite' }); const token = g.tokens(1, 'Extremis Elite')[0]; g.mana(); ok(g.use('powerUp', token.id, [['2']])); g.drain()
      g.respond('Cloudshift', { targetCardId: 'elite' }); g.mana(); ok(g.use('powerUp', 'elite', [['2']]))
    })
  })

  describe('RV45 copies and gifts', () => {
    it('a copy of a spell with a promised gift promises it to the same opponent (707.10, 702.174)', () => {
      const g = T(); g.old(1, 'Jolly Gerbils', 'gerbils').plusOneCounters = 9
      ok(g.request('Wildfire Howl', { giftPromised: true, giftTargetSeatId: 2, targetSeatIds: [2] }))
      g.respond('Twincast', { stackObjectId: g.state.stack.at(-1).id }); g.drain()
      expect(g.zone(2, 'handCards')).toHaveLength(2); expect(g.zone(1, 'handCards')).toHaveLength(2); expect(g.seats[1].lifeTotal).toBe(18)
    })
    it('a gift promised to a player who left: nobody gets it, the rest of the spell happens (608.2, 800.4)', () => {
      const g = T(3); g.old(1, 'Jolly Gerbils', 'gerbils').plusOneCounters = 9
      ok(g.request('Wildfire Howl', { giftPromised: true, giftTargetSeatId: 3, targetSeatIds: [2] })); g.seats[2].isEliminated = true; g.drain()
      expect(g.seats[1].lifeTotal).toBe(19); expect(g.find('gerbils').damageMarked).toBe(2); expect(g.zone(1, 'handCards')).toHaveLength(0)
    })
    it('a copy of a spell that targets a land keeps that target (707.10): Rain of Rust', () => {
      const g = T(); g.old(2, 'Island', 'land'); ok(g.request('Rain of Rust', { modeIndexes: [1] }, [['land']]))
      g.respond('Twincast', { stackObjectId: g.state.stack.at(-1).id }); if (g.state.pendingKeywordChoice) g.answer(1, { value: 'keep' })
      expect(g.state.stack.at(-1).targets.map((target: any) => target.cardId)).toEqual(['land'])
    })
  })

  describe('RV45 B27 rules', () => {
    it("\"each opponent sacrifices a creature\": all choose, then all are sacrificed at once (101.4): Kaya's Guile with two Blood Artists", () => {
      const g = T(3); for (const seatId of [2, 3]) { g.old(seatId, 'Blood Artist', `artist${seatId}`); g.old(seatId, 'Hill Giant', `giant${seatId}`) }
      ok(g.request("Kaya's Guile", { modeIndexes: [0, 3] })); g.resolve()
      const asked: any[] = []; const deaths: string[] = []
      while (g.state.pendingKeywordChoice?.decision?.type === 'chooseObjects') {
        const { chooserSeatId } = g.state.pendingKeywordChoice; asked.push([chooserSeatId, g.names(2).length, g.names(3).length])
        const answered = g.answer(chooserSeatId, { cardIds: [`artist${chooserSeatId}`], values: [`artist${chooserSeatId}`] })
        deaths.push(...(answered.events ?? []).filter((event: any) => event.type === 'creature-died').map((event: any) => event.cardId))
      }
      expect(asked).toEqual([[2, 2, 2], [3, 2, 2]])
      expect(deaths, 'one event, after both choices').toEqual(['artist2', 'artist3'])
    })
    it("Lamplight Phoenix dies under another player's control: it returns under that player's control (110.2a)", () => {
      const g = T(); g.old(1, 'Lamplight Phoenix', 'phoenix'); g.put(2, 'Colossal Dreadmaw', 'evidence', 'graveyardCards')
      g.respond('Act of Aggression', { targetCardId: 'phoenix' }, 2); g.respond('Murder', { targetCardId: 'phoenix' }); g.drain(['yes', ['evidence']])
      expect(g.seatOf('phoenix')).toBe(2)
    })
    it('its own and a granted ninjutsu: either cost pays (Yuffie next to Satoru Umezawa)', () => {
      const g = T(); g.old(1, 'Satoru Umezawa', 'satoru'); g.old(1, 'Grizzly Bears', 'bear'); g.put(1, 'Yuffie, Materia Hunter', 'yuffie', 'handCards')
      g.combat([{ cardId: 'bear', defenderSeatId: 2 }]); g.pool({ colorless: 2, blue: 1, black: 1 }); ok(g.use('ninjutsu', 'yuffie', [], 'bear'))
    })
    it('ninjutsu: the Ninja attacks the same planeswalker (702.49c); gone, it enters without attacking (508.4a)', () => {
      for (const gone of [false, true]) {
        const g = T(); g.old(1, 'Grizzly Bears', 'bear'); g.old(2, 'Hill Giant', 'walker'); g.put(1, 'Ninja of the Deep Hours', 'ninja', 'handCards')
        g.combat([{ cardId: 'bear', defenderSeatId: 2, defenderCardId: 'walker' }]); ok(g.use('ninjutsu', 'ninja', [], 'bear'))
        if (gone) g.seats[1].battlefieldCards = []
        g.drain(); expect(g.seatOf('ninja')).toBe(1)
        expect(g.state.attackers).toEqual(gone ? [] : [{ cardId: 'ninja', defenderSeatId: 2, defenderCardId: 'walker' }])
      }
    })
    it('ninjutsu: the returned creature leaves the battlefield (its leaves trigger, 603.6c), a token does not stay in the hand', () => {
      const g = T(); g.old(1, 'Aven Riftwatcher', 'aven').timeCounters = 2; g.put(1, 'Ninja of the Deep Hours', 'ninja', 'handCards')
      g.combat([{ cardId: 'aven', defenderSeatId: 2 }]); ok(g.use('ninjutsu', 'ninja', [], 'aven')); g.drain(); expect(g.seats[0].lifeTotal).toBe(22)
      const k = T(); k.old(1, 'Hill Giant', 'token').isToken = true; k.put(1, 'Ninja of the Deep Hours', 'ninja', 'handCards')
      k.combat([{ cardId: 'token', defenderSeatId: 2 }]); ok(k.use('ninjutsu', 'ninja', [], 'token')); expect(k.zone(1, 'handCards')).toEqual(['ninja'])
    })
    it('the upkeep tick of Vanishing reports the time counter it removes (702.63a)', () => {
      const g = T(); g.old(1, 'Aven Riftwatcher', 'aven').timeCounters = 2
      g.state.turnNumber += 2; Object.assign(g.state, { step: 'untap', activeSeatId: 1 }); g.step('untap')
      const events: any[] = []
      for (let guard = 0; guard < 10 && g.state.stack.length; guard += 1) events.push(...(g.resolve().events ?? []))
      expect(g.find('aven').timeCounters).toBe(1)
      expect(events).toContainEqual(expect.objectContaining({ type: 'counter-removed', cardId: 'aven', counterType: 'time', remaining: 1 }))
    })
  })
})

describe("rv45-hideaway", () => {
  // RV45: "you may play the exiled card without paying its mana cost" (Hideaway) is done while the ability resolves (608.2g), with no
  // permission left afterwards.
  const NAMES = ['Windbrisk Heights', 'Mosswort Bridge', 'Shelldock Isle', 'Spinerock Knoll', 'Howltooth Hollow', "Clive's Hideaway",
    "Collector's Cage", 'Rabble Rousing', "Smuggler's Buggy", 'Widespread Thieving', 'Wiretapping', 'Watcher for Tomorrow',
    'Divination', 'Hill Giant', 'Grizzly Bears', 'Island', 'Temple of Mystery', 'Breeding Pool', 'Lightning Helix', 'Colossal Dreadmaw',
    'Kazandu Mammoth // Kazandu Valley', 'Shock', 'Murder', 'Serra Angel', 'Captain Sisay', 'Giant Growth', 'Cloudshift']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => familyTable(cards) as any
  const withLand = (card: any) => Object.assign(card, card.card_faces?.length ? { landRulesDefinitions: getCardLandRulesDefinitions(card) }
    : { landRulesDefinition: getCardLandRulesDefinition(card) })
  // The card `name` exiled face down with the permanent `sourceId`.
  const hide = (game: any, sourceId: string, name: string, id = 'hidden', seatId = 1) => {
    const card = game.put(seatId, name, id, 'exileCards')
    if (/Land/.test(card.type_line)) withLand(card)
    Object.assign(card, { isHideawayFaceDown: true, hideawaySourceCardId: sourceId })
    const source = game.find(sourceId)
    if (source) source.hideawayCardId = id
    return card
  }
  const heights = (hidden: string) => {
    const game = table()
    withLand(game.put(1, 'Windbrisk Heights', 'heights'))
    const card = hide(game, 'heights', hidden)
    game.state.attackedCreatureEntriesThisTurn = ['a', 'b', 'c'].map((cardId) => ({ cardId, seatId: 1 }))
    return { game, card }
  }
  const activate = (game: any, cardId: string, options: any = {}) => {
    const result = game.activate(cardId, options)
    expect(result.ok, result.error).toBe(true)
    game.resolve()
  }
  const castOffered = (game: any, id = 'hidden', targets: any = {}, seatId = 1) => {
    const card = game.seats.flatMap((seat: any) => seat.exileCards).find((item: any) => item.id === id)
    for (const color of Object.keys(game.seats[seatId - 1].manaCounters)) game.seats[seatId - 1].manaCounters[color] = 0
    return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), clientCastTargets(targets), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions({}), sourceZone: 'effect' } as any) as any
  }
  const decline = (game: any) => game.answer(1, { value: 'decline' })

  describe('RV45: the hidden card is played while the ability resolves (608.2g)', () => {
    it('a sorcery is cast during combat, for free', () => {
      const { game } = heights('Divination')
      game.state.step = 'endOfCombat'
      activate(game, 'heights')
      expect(game.choice()?.decision).toMatchObject({ type: 'castOffer', chooserSeatId: 1 })
      const cast = castOffered(game)
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack.map((item: any) => item.cardSnapshot?.name)).toEqual(['Divination'])
      expect(game.state.stack[0].cardSnapshot.isHideawayFaceDown).toBeUndefined()
      const before = game.seats[0].handCards.length
      game.drain()
      expect(game.seats[0].handCards.length).toBe(before + 2)
      expect(game.zone(1, 'graveyardCards')).toContain('hidden')
    })

    it('a declined card stays exiled face down and cannot be cast later', () => {
      const { game, card } = heights('Divination')
      activate(game, 'heights')
      decline(game)
      expect(game.state.stack).toHaveLength(0)
      expect(card).toMatchObject({ isHideawayFaceDown: true, hideawaySourceCardId: 'heights' })
      expect(card.landImpulsePermission).toBeUndefined()
      const later = castSpell(game.seats, game.state, 1, 'hidden', getCardSpellDefinition(card), {}, [], { sourceZone: 'landImpulse' } as any) as any
      expect(later.ok).toBe(false)
    })

    it('a land is played then, as a land play of the turn, and enters as it says', () => {
      const { game, card } = heights('Temple of Mystery')
      activate(game, 'heights')
      expect(game.choice()?.decision?.type).toBe('yesNo')
      game.answer(1, { value: 'yes' })
      expect(game.seatOf('hidden')).toBe(1)
      expect(card.rotation).toBe(90)
      expect(card.isHideawayFaceDown).toBeUndefined()
      expect(game.state.landPlaysThisTurn).toBe(1)
      expect(game.state.landPlayedSeatIdsThisTurn).toEqual([1])
      game.drain()
      withLand(game.put(1, 'Island', 'second', 'handCards'))
      Object.assign(game.state, { step: 'precombatMain', prioritySeatId: 1 })
      expect((playBasicLand(game.seats, game.state, 1, 'second', { sourceZone: 'hand', x: 1, y: 1 }) as any).ok).toBe(false)
    })

    it.each([['with no land play left', { landPlaysThisTurn: 1, landPlayUsedThisTurn: true }], ["on another player's turn", { activeSeatId: 2 }]])(
      'a land is not offered %s (305.2, 305.3)', (_label, state) => {
        const { game, card } = heights('Island')
        Object.assign(game.state, state)
        activate(game, 'heights')
        expect(game.choice()).toBeFalsy()
        expect(game.zone(1, 'exileCards')).toEqual(['hidden'])
        expect(card.landImpulsePermission).toBeUndefined()
      })

    it('a modal double-faced card is played as its land face or cast as its spell face', () => {
      const { game, card } = heights('Kazandu Mammoth // Kazandu Valley')
      activate(game, 'heights')
      game.answer(1, { value: 'yes' })
      expect(game.seatOf('hidden')).toBe(1)
      expect(card.isTransformed).toBe(true)
      expect(card.rotation).toBe(90)
      const other = heights('Kazandu Mammoth // Kazandu Valley').game
      activate(other, 'heights')
      other.answer(1, { value: 'no' })
      expect(other.choice()?.decision?.type).toBe('castOffer')
      expect(castOffered(other).ok).toBe(true)
    })

    it('the condition is checked as the ability resolves (608.2c)', () => {
      const game = table()
      withLand(game.put(1, 'Mosswort Bridge', 'bridge'))
      const card = hide(game, 'bridge', 'Divination')
      for (const id of ['d1', 'd2']) game.put(1, 'Colossal Dreadmaw', id)
      const result = game.activate('bridge')
      expect(result.ok, result.error).toBe(true)
      game.kill('d1')
      game.resolve()
      expect(game.choice()).toBeFalsy()
      expect(card.isHideawayFaceDown).toBe(true)
      expect(card.landImpulsePermission).toBeUndefined()
    })

    it('a player who stole the permanent plays the card from its owner\'s exile', () => {
      const game = table()
      withLand(game.put(2, 'Shelldock Isle', 'isle'))
      hide(game, 'isle', 'Grizzly Bears', 'hidden', 1)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const result = game.activate('isle', { seatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.choice()?.decision).toMatchObject({ type: 'castOffer', chooserSeatId: 2 })
      const cast = castOffered(game, 'hidden', {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seatOf('hidden')).toBe(2)
      expect(game.seats[0].exileCards).toHaveLength(0)
    })

    it('a later object of the same permanent does not find the card the first one exiled (400.7, 607.2a)', () => {
      const game = table()
      game.seats[0].mainDeck = []
      for (const [index, name] of ['Hill Giant', 'Grizzly Bears', 'Divination', 'Shock'].entries()) game.put(1, name, `l${index}`, 'mainDeck')
      const isle = withLand(game.put(1, 'Shelldock Isle', 'isle'))
      const card = hide(game, 'isle', 'Divination')
      isle.battlefieldExits = 1
      activate(game, 'isle')
      expect(game.choice()).toBeFalsy()
      expect(card.landImpulsePermission).toBeUndefined()
    })

    it('every card hidden by the permanent is offered (607.3)', () => {
      const { game } = heights('Divination')
      hide(game, 'heights', 'Grizzly Bears', 'hidden2')
      activate(game, 'heights')
      decline(game)
      expect(game.choice()?.decision?.options.map((option: any) => option.id)).toEqual(['hidden2'])
      expect(castOffered(game, 'hidden2').ok).toBe(true)
    })
  })

  describe('RV45: the other hideaway permanents', () => {
    it("Collector's Cage: three different powers after the counter", () => {
      for (const [third, offered] of [['Grizzly Bears', true], ['Hill Giant', false]] as const) {
        const game = table()
        game.put(1, "Collector's Cage", 'cage')
        hide(game, 'cage', 'Divination')
        game.put(1, 'Colossal Dreadmaw', 'c6'); game.put(1, 'Hill Giant', 'c3'); game.put(1, third, 'third')
        // Bears 2 -> 3 would leave two powers, so the counter goes on the Dreadmaw.
        activate(game, 'cage', { targetCardId: 'c6' })
        expect(game.find('c6').plusOneCounters).toBe(1)
        expect(game.choice()?.decision?.type === 'castOffer').toBe(offered)
      }
    })

    it("Smuggler's Buggy: casts only, and returns to its owner's hand only if the card was cast", () => {
      const start = (name: string) => {
        const game = table()
        const buggy = game.put(1, "Smuggler's Buggy", 'buggy')
        hide(game, 'buggy', name)
        game.trigger([{ type: 'damage-dealt', sourceCardId: 'buggy', sourceSeatId: 1, targetSeatId: 2, damage: 5, combatDamage: true, combat: true,
          sourceSnapshot: structuredClone(buggy) }])
        expect(game.state.stack).toHaveLength(1)
        game.resolve()
        return game
      }
      const cast = start('Grizzly Bears')
      expect(castOffered(cast).ok).toBe(true)
      cast.drain()
      expect(cast.zone(1, 'handCards')).toContain('buggy')
      expect(cast.seatOf('hidden')).toBe(1)
      const declined = start('Grizzly Bears')
      decline(declined)
      expect(declined.seatOf('buggy')).toBe(1)
      const land = start('Island')
      expect(land.choice()).toBeFalsy()
      expect(land.zone(1, 'exileCards')).toEqual(['hidden'])
    })

    it('a card hidden by the hideaway ability itself is linked to its permanent and can be played', () => {
      const game = table()
      game.seats[0].mainDeck = []
      for (const name of ['Grizzly Bears', 'Hill Giant', 'Shock', 'Divination']) game.put(1, name, name, 'mainDeck')
      cards.get('Shelldock Isle').keywordValues = { Hideaway: 4 }
      withLand(game.enter('Shelldock Isle', 'isle'))
      expect(game.state.stack).toHaveLength(1)
      game.drain(['Divination'])
      expect(game.zone(1, 'exileCards')).toEqual(['Divination'])
      game.find('isle').rotation = 0
      activate(game, 'isle')
      expect(game.choice()?.decision?.options.map((option: any) => option.id)).toEqual(['Divination'])
    })
  })
})

describe("rv45-land-entries", () => {
  // RV45 (614.1c, 614.12): a land put onto the battlefield by an effect enters as it says (tapped, with counters, with its choices), not only
  // one that is played. Each test fails on the code before the fix, but for the played land.

  const NAMES = ['Eureka', 'Primal Surge', 'Wakanda Forever!', 'Invoke Justice', 'Ghostly Flicker', 'Temple of Mystery', 'Breeding Pool', 'Glacial Fortress',
    'Choked Estuary', 'Thriving Bluff', 'Cavern of Souls', 'Lotus Vale', 'Dark Depths', 'Doubling Season', 'Forest', 'Island', 'Plains', 'Hill Giant',
    'Grizzly Bears', 'Crop Rotation', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const card of cards.values()) if (/\bLand\b/.test(card.type_line)) card.landRulesDefinition = getCardLandRulesDefinition(card)
  })
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  // Eureka puts the land `name` ('x') onto the battlefield.
  const eureka = (name: string, setup?: (game: any) => void) => {
    const game = familyTable(cards) as any
    setup?.(game)
    game.put(1, name, 'x', 'handCards')
    ok(game.cast('Eureka'))
    game.resolve()
    game.answer(1, { values: ['x'], cardIds: ['x'], value: 'x' })
    while (game.choice() && !game.choice().decision?.prompt?.startsWith(name) && game.offered().length === 0) game.answer(game.choice().chooserSeatId, { values: [], cardIds: [] })
    return game
  }

  describe('RV45: lands put onto the battlefield by an effect', () => {
    it('enters tapped', () => { expect(eureka('Temple of Mystery').find('x').rotation).toBe(90) })

    it('a shock land asks for 2 life and enters tapped without it', () => {
      const paid = eureka('Breeding Pool')
      expect(paid.find('x').rotation).toBe(90)
      expect(paid.choice()?.decision?.prompt).toContain('2 life')
      const life = paid.seats[0].lifeTotal
      paid.answer(1, { value: 'yes' })
      expect(paid.find('x').rotation).toBe(0)
      expect(paid.seats[0].lifeTotal).toBe(life - 2)
      const declined = eureka('Breeding Pool')
      declined.answer(1, { value: 'no' })
      expect(declined.find('x').rotation).toBe(90)
      expect(declined.seats[0].lifeTotal).toBe(life)
    })

    it('a check land looks at the lands already there', () => {
      expect(eureka('Glacial Fortress').find('x').rotation).toBe(90)
      expect(eureka('Glacial Fortress', (game) => game.put(1, 'Island', 'i')).find('x').rotation).toBe(0)
    })

    it('a reveal land asks for the card to reveal', () => {
      const game = eureka('Choked Estuary', (setup) => setup.put(1, 'Island', 'shown', 'handCards'))
      while (game.choice() && !game.choice().decision?.prompt?.startsWith('Choked Estuary')) game.answer(game.choice().chooserSeatId, { values: [], cardIds: [] })
      expect(game.offered()).toEqual(['shown'])
      game.answer(1, { values: ['shown'], cardIds: ['shown'] })
      expect(game.find('x').rotation).toBe(0)
    })

    it('a color or creature type is chosen as it enters', () => {
      const bluff = eureka('Thriving Bluff')
      expect(bluff.find('x').rotation).toBe(90)
      expect(bluff.offered()).not.toContain('red')
      bluff.answer(1, { value: 'green' })
      expect(bluff.find('x').chosenManaColor).toBe('green')
      const cavern = eureka('Cavern of Souls')
      expect(cavern.choice()?.decision).toMatchObject({ type: 'chooseName', chooserSeatId: 1 })
    })

    it('Lotus Vale costs two untapped lands, or goes to the graveyard when fewer exist', () => {
      const twoLands = (game: any) => { game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2') }
      const autoPaid = eureka('Lotus Vale', twoLands)
      expect(autoPaid.zone(1, 'battlefieldCards')).toEqual(['x'])
      expect(autoPaid.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'f2']))
      const threeLands = (game: any) => { game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2'); game.put(1, 'Forest', 'f3') }
      const prompted = eureka('Lotus Vale', threeLands)
      expect(resolvePendingKeywordChoice(prompted.seats, prompted.state, 1, { values: [], cardIds: [] }, getBattlefieldTriggeredAbilities).ok).toBe(false)
      prompted.answer(1, { values: ['f1', 'f2'], cardIds: ['f1', 'f2'] })
      expect(prompted.zone(1, 'battlefieldCards')).toEqual(['f3', 'x'])
      const insufficient = eureka('Lotus Vale', (game: any) => { game.put(1, 'Forest', 'f1') })
      expect(insufficient.zone(1, 'battlefieldCards')).toEqual(['f1'])
      expect(insufficient.zone(1, 'graveyardCards')).toContain('x')
    })

    it('enters with its counters, doubled by Doubling Season (614.1c, 616.1)', () => {
      const ice = (game: any) => game.find('x').iceCounters ?? game.find('x').counters?.ice
      expect(ice(eureka('Dark Depths'))).toBe(10)
      expect(ice(eureka('Dark Depths', (game) => game.put(1, 'Doubling Season', 'ds')))).toBe(20)
    })

    it('also for Primal Surge, Wakanda Forever!, Invoke Justice and a flicker', () => {
      const library = (...names: string[]) => {
        const game = familyTable(cards) as any
        game.seats[0].mainDeck = []
        for (const [index, name] of names.entries()) game.put(1, name, index === names.length - 1 ? 'x' : `l${index}`, 'mainDeck')
        return game
      }
      const surge = library('Temple of Mystery')
      ok(surge.cast('Primal Surge')); surge.resolve(); surge.answer(1, { values: ['x'], cardIds: ['x'], value: 'x' })
      expect(surge.find('x').rotation).toBe(90)
      const wakanda = library('Shock', 'Shock', 'Shock', 'Shock', 'Shock', 'Temple of Mystery')
      ok(wakanda.cast('Wakanda Forever!')); wakanda.resolve(); wakanda.answer(1, { values: ['x'], cardIds: ['x'], value: 'x' })
      expect(wakanda.find('x').rotation).toBe(90)
      const invoke = familyTable(cards) as any
      invoke.put(1, 'Temple of Mystery', 'x', 'graveyardCards')
      ok(invoke.cast('Invoke Justice', { targetCardId: 'x', secondTargetSeatId: 2 })); invoke.resolve()
      expect(invoke.find('x').rotation).toBe(90)
      const flicker = familyTable(cards) as any
      flicker.put(1, 'Temple of Mystery', 'x'); flicker.put(1, 'Hill Giant', 'h')
      ok(flicker.cast('Ghostly Flicker', { targetCardIds: ['x', 'h'] })); flicker.resolve()
      expect(flicker.find('x').rotation).toBe(90)
    })

    it('a land found by a search enters as it says', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f'); game.put(1, 'Temple of Mystery', 'x', 'mainDeck')
      ok(game.cast('Crop Rotation', {}, { costs: { payments: [{ cardIds: ['f'] }] } })); game.resolve()
      const found: any = ok(resolveLandcycling(game.seats[0], 'x', Math.random, false, game.state, game.seats))
      // The server queues the search's entry events.
      game.trigger(found.events)
      expect(game.find('x').rotation).toBe(90)
    })

    it('a land that is played is not asked again', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Breeding Pool', 'x', 'handCards')
      Object.assign(game.state, { step: 'precombatMain', prioritySeatId: 1, activeSeatId: 1 })
      const life = game.seats[0].lifeTotal
      ok(playBasicLand(game.seats, game.state, 1, 'x', { sourceZone: 'hand', x: 1, y: 1, payLifeForUntapped: true } as any))
      const played = game.seats[0].battlefieldCards.find((card: any) => card.id === 'x')
      game.trigger([{ type: 'permanent-entered', cardId: 'x', seatId: 1, ownerSeatId: 1, name: 'Breeding Pool', typeLine: played.type_line },
        { type: 'land-played', cardId: 'x', seatId: 1, ownerSeatId: 1, name: 'Breeding Pool', typeLine: played.type_line }])
      expect(game.choice()).toBeFalsy()
      expect(played.rotation).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(life - 2)
    })
  })

  describe('RV45: counters put on a permanent as it enters', () => {
    it('are reported with the permanent, the kind and the number (122.6)', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'b')
      const events: any[] = []
      placeEntryCounters(game.seats, game.state, game.seats[0], bears, [{ type: 'flying', amount: 1 }], events)
      expect(events).toEqual([expect.objectContaining({ type: 'counter-added', cardId: 'b', seatId: 1, counterType: 'flying', amount: 1 })])
    })
  })
})

describe("rv45s-lead-fixes", () => {
  // RV45S (lead): Ancestral Vision's target, and choices in turn order when the active player makes none.

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Ancestral Vision', 'Omniscience', 'Island']) })

  describe('RV45S lead fixes', () => {
    it('Ancestral Vision: the target player draws', () => {
      const g = familyTable(cards) as any
      g.put(1, 'Omniscience', 'all')
      for (const id of ['x', 'y', 'z', 'w']) g.put(2, 'Island', id, 'mainDeck')
      const hand = g.zone(2, 'handCards').length
      g.run('Ancestral Vision', { targetSeatId: 2 }, { useFreeCastStatic: 'all' })
      expect(g.zone(2, 'handCards')).toHaveLength(hand + 3)
    })
    it('"each opponent" in turn order begins with the player after the active one (101.4)', () => {
      const seats = [1, 2, 3, 4].map((id) => ({ id, resumeToken: `s${id}`, battlefieldCards: [] }))
      const order = (activeSeatId: number, controllerSeatId: number, reversed = false) => resolvePlayers({ seats, turnState: { activeSeatId, turnOrderReversed: reversed },
        stackObject: { controllerSeatId }, bindings: {} } as any, { set: 'opponents', turnOrder: true }).map((seat: any) => seat.id)
      expect(order(3, 3)).toEqual([4, 1, 2])
      expect(order(2, 1)).toEqual([2, 3, 4])
      expect(order(3, 3, true)).toEqual([2, 1, 4])
    })
  })
})

describe("rv45s-p1-review", () => {
  // RV45S packet 1 (round 45, second review): the findings fixed in docs/batches/2026-12-13-rv45s-p1-review.md.

  const NAMES = ['Impelled Giant', 'Goblin Piker', 'Giant Growth', 'Crackleburr', 'Coral Merfolk', 'Hill Giant', 'Grizzly Bears', 'Chaoslace', 'Double Major',
    'Unsubstantiate', 'Counterspell', 'Press the Enemy', 'Bonecrusher Giant // Stomp', 'Fire // Ice', 'Stangg, Echo Warrior', 'Bonesplitter', 'Holy Strength',
    'Murder', 'Doubling Season', 'Dual Nature', 'Clone', 'Old Man of the Sea', 'Burst of Energy', 'Éomer, King of Rohan', 'Elite Vanguard',
    'Rise of the Dark Realms', 'Splinter & Leo, Father & Son', 'Cloudshift', 'Aladdin', 'Keldon Battlewagon', 'Omnispell Adept', 'Purelace', 'Red Elemental Blast', 'Act of Treason', 'Control Magic']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const g = b24Table(cards) as any
    g.ok = (result: any) => { expect(result.ok, result.error).toBe(true); if (result.events) g.trigger(result.events); return result }
    // Cast in response and resolve only that.
    g.respond = (name: string, targets: any, seatId = 1) => { g.state.prioritySeatId = seatId; g.ok(g.cast(name, targets, {}, seatId)); g.resolve(); g.state.prioritySeatId = 1 }
    g.holder = (id: string) => g.seatOf(id)
    return g
  }

  describe('RV45S packet 1', () => {
    it('Impelled Giant: X is the tapped creature\'s power as the ability resolves (608.2h)', () => {
      const g = table()
      g.put(1, 'Impelled Giant', 'giant'); g.put(1, 'Goblin Piker', 'piker')
      g.ok(g.activate('giant', { costPayments: [{ cardIds: ['piker'] }] }))
      g.respond('Giant Growth', { targetCardId: 'piker' })
      g.drain()
      expect(g.view(g.find('giant')).power).toBe(3 + 2 + 3)
    })

    it('Impelled Giant: the tapped creature died in response: its power as it last existed; Keldon Battlewagon reads it the same way', () => {
      const g = table()
      g.put(1, 'Impelled Giant', 'giant'); g.put(1, 'Goblin Piker', 'piker')
      g.ok(g.activate('giant', { costPayments: [{ cardIds: ['piker'] }] }))
      g.respond('Giant Growth', { targetCardId: 'piker' })
      g.respond('Murder', { targetCardId: 'piker' }, 2)
      g.drain()
      expect(g.view(g.find('giant')).power).toBe(3 + 2 + 3)
      const h = table()
      h.put(1, 'Keldon Battlewagon', 'wagon'); h.put(1, 'Hill Giant', 'hill')
      h.ok(h.activate('wagon', { additionalPermanentCostCardIds: ['hill'] }))
      h.respond('Giant Growth', { targetCardId: 'hill' })
      h.drain()
      expect(Number(h.view(h.find('wagon')).power)).toBe(6)
    })

    it('Crackleburr: a {Q} ability can\'t be activated by a creature that came under your control this turn (302.6)', () => {
      const g = table()
      const burr = g.put(1, 'Crackleburr', 'burr'); Object.assign(burr, { rotation: 90, enteredTurnNumber: g.state.turnNumber })
      g.state.cardsEnteredOrChangedControlThisTurn = ['burr']
      for (const id of ['m1', 'm2']) g.put(1, 'Coral Merfolk', id).rotation = 90
      g.put(2, 'Hill Giant', 'hill')
      expect(g.activate('burr', { index: 1, targetCardId: 'hill', hybrid: ['blue', 'blue'], costPayments: [{ cardIds: ['m1', 'm2'] }] }).ok).toBe(false)
      // With haste it can.
      burr.keywords = [...(burr.keywords ?? []), 'Haste']
      g.ok(g.activate('burr', { index: 1, targetCardId: 'hill', hybrid: ['blue', 'blue'], costPayments: [{ cardIds: ['m1', 'm2'] }] }))
    })

    it('a copy of a spell that a Lace or Blind Seer colored has the printed color (707.2)', () => {
      const g = table()
      g.ok(g.cast('Grizzly Bears'))
      const spell = g.state.stack[0].id
      g.respond('Chaoslace', { stackObjectId: spell })
      g.respond('Double Major', { stackObjectId: spell })
      g.drain()
      expect(g.view(g.find('Grizzly Bears-spell')).colors).toEqual(['R'])
      expect(g.view(g.tokens(1, 'Grizzly Bears')[0]).colors).toEqual(['G'])
    })

    it('a colored spell that is countered or returned to hand is a new object with its printed color (400.7)', () => {
      const colors = (name: string, zone: string) => {
        const g = table()
        g.ok(g.cast('Grizzly Bears'))
        const spell = g.state.stack[0].id
        g.respond('Chaoslace', { stackObjectId: spell })
        g.respond(name, { stackObjectId: spell })
        return g.seats[0][zone].find((card: any) => card.id === 'Grizzly Bears-spell').colors
      }
      expect([colors('Counterspell', 'graveyardCards'), colors('Unsubstantiate', 'handCards')]).toEqual([['G'], ['G']])
    })

    it('a colored spell is that color on the stack, also for what reads it there; one that was never colored keeps its colors', () => {
      const g = table()
      g.ok(g.cast('Grizzly Bears'))
      const spell = g.state.stack[0].id
      g.respond('Chaoslace', { stackObjectId: spell })
      g.respond('Purelace', { stackObjectId: spell })
      expect(g.cast('Red Elemental Blast', { stackObjectId: spell }, {}, 1).ok).toBe(false)
      expect(g.state.stack.find((item: any) => item.id === spell).cardSnapshot.colors).toEqual(['W'])
      g.respond('Counterspell', { stackObjectId: spell })
      const card = g.seats[0].graveyardCards.find((item: any) => item.id === 'Grizzly Bears-spell')
      expect([card.colors, 'printedSpellColors' in card]).toEqual([['G'], false])
      expect(g.seats[0].graveyardCards.find((item: any) => item.name === 'Chaoslace').colors).toEqual(['R'])
    })

    it('Press the Enemy: an Adventure or a split half that is an instant of small enough mana value may be cast (715.3a, 709.3a)', () => {
      const offered = (name: string) => {
        const g = table()
        g.put(2, 'Hill Giant', 'hill'); g.put(1, name, 'card', 'handCards')
        if (name === 'Fire // Ice') g.seats[1].battlefieldCards = [g.put(2, 'Grizzly Bears', 'hill')]
        g.ok(g.cast('Press the Enemy', { targetCardId: 'hill' }))
        g.drain()
        return g.choice()?.decision?.type
      }
      expect([offered('Bonecrusher Giant // Stomp'), offered('Fire // Ice')]).toEqual(['castOffer', 'castOffer'])
    })

    it('the face is chosen as the offered card is cast, and only one that fits may be (Press the Enemy, Founding the Third Path)', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'bears'); g.put(2, 'Hill Giant', 'hill')
      g.put(1, 'Bonecrusher Giant // Stomp', 'giant', 'handCards'); g.put(1, 'Fire // Ice', 'fire', 'handCards'); g.put(1, 'Murder', 'murder', 'handCards')
      g.ok(g.cast('Press the Enemy', { targetCardId: 'bears' })); g.drain()
      const view = getPendingRulesChoiceForSeat(g.seats[0], g.choice(), () => true) as any
      expect(view.decision.options.map((option: any) => option.id)).toEqual(['giant', 'fire'])
      // The client gets the faces' own summaries to ask which one is cast.
      expect(view.decision.options[0].spellCard.rulesSpell.spellFaces[1].name).toBe('Stomp')
      expect(view.decision.options[1].spellCard.rulesSpell.splitFaces.map((face: any) => face.name)).toEqual(['Fire', 'Ice'])
      const cast = (id: string, definition: any, targets: any, choices: any = {}) => castSpell(g.seats, g.state, 1, id, definition, targets, getBattlefieldTriggeredAbilities,
        { sourceZone: 'effect', ...choices } as any)
      const giant = g.seats[0].handCards.find((card: any) => card.id === 'giant')
      expect(cast('giant', getCardSpellDefinition(giant), {}).ok).toBe(false)
      expect(cast('giant', getCardAdventureSpellDefinition(giant, 1), { targetCardId: 'hill' }, { adventureFaceIndex: 1 }).ok).toBe(true)
      const h = table()
      h.put(2, 'Hill Giant', 'hill'); h.put(1, 'Fire // Ice', 'fire', 'handCards'); h.put(1, 'Grizzly Bears', 'no', 'handCards')
      h.put(1, 'Omnispell Adept', 'adept')
      h.ok(h.activate('adept', {})); h.drain()
      expect(h.choice().decision.options.map((option: any) => option.id)).toEqual(['fire'])
      h.ok(castSpell(h.seats, h.state, 1, 'fire', getCardSpellDefinition(h.seats[0].handCards.find((card: any) => card.id === 'fire'), 1), { targetCardId: 'hill' }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'effect', splitFaceIndex: 1 } as any))
    })

    it('Stangg, Echo Warrior died in response: the copies are of what was attached to it (608.2h)', () => {
      const g = table()
      g.put(1, 'Stangg, Echo Warrior', 'stangg')
      g.put(1, 'Bonesplitter', 'axe').attachedToCardId = 'stangg'; g.put(1, 'Holy Strength', 'aura').attachedToCardId = 'stangg'
      g.attack('stangg')
      g.respond('Murder', { targetCardId: 'stangg' }, 2)
      g.drain()
      expect([g.tokens(1, 'Stangg Twin').length, g.tokens(1, 'Bonesplitter').length, g.tokens(1, 'Holy Strength').length]).toEqual([1, 1, 1])
    })

    it('Stangg with Doubling Season: every copied Equipment is attached to a Stangg Twin, none to Stangg', () => {
      const g = table()
      g.put(1, 'Doubling Season', 'season'); g.put(1, 'Stangg, Echo Warrior', 'stangg')
      g.put(1, 'Bonesplitter', 'axe').attachedToCardId = 'stangg'
      g.attack('stangg')
      g.resolve()
      const twins = g.tokens(1, 'Stangg Twin').map((card: any) => card.id)
      const hosts = g.tokens(1, 'Bonesplitter').map((card: any) => card.attachedToCardId)
      expect(hosts).toHaveLength(2)
      expect(hosts.filter((id: string) => id === 'stangg')).toEqual([])
      expect(hosts.every((id: string) => twins.includes(id))).toBe(true)
    })

    it('Dual Nature: a Clone that left as a Hill Giant had that name (603.10a, 608.2h)', () => {
      const g = table()
      g.put(1, 'Dual Nature', 'dual')
      g.enter('Hill Giant', 'hill', 1); g.drain()
      g.ok(g.cast('Clone')); g.drain(['hill'])
      expect(g.find('Clone-spell').name).toBe('Hill Giant')
      expect(g.tokens(1, 'Hill Giant')).toHaveLength(2)
      g.kill('Clone-spell'); g.drain()
      expect(g.tokens(1, 'Hill Giant')).toHaveLength(0)
    })

    const steal = (g: any, seatId: number, id: string) => { g.state.activeSeatId = seatId; g.state.prioritySeatId = seatId; g.ok(g.activate(id, { targetCardId: 'bears', seatId })); g.drain() }
    const untap = (g: any, id: string) => { g.state.activeSeatId = 1; g.respond('Burst of Energy', { targetCardId: id }) }
    it('Old Man of the Sea over another one: the creature goes back to its controller before both (611.2b, 613.7)', () => {
      const g = table(); addSeat(g, cards)
      g.put(1, 'Grizzly Bears', 'bears'); g.put(2, 'Old Man of the Sea', 'old2'); g.put(3, 'Old Man of the Sea', 'old3')
      steal(g, 2, 'old2'); steal(g, 3, 'old3')
      untap(g, 'old2'); expect(g.holder('bears')).toBe(3)
      untap(g, 'old3'); expect(g.holder('bears')).toBe(1)
    })
    it('two Old Men of the Sea of one player on one creature: it stays while the second remains tapped (611.2b)', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'bears'); g.put(1, 'Old Man of the Sea', 'old1'); g.put(1, 'Old Man of the Sea', 'old2')
      steal(g, 1, 'old1'); steal(g, 1, 'old2')
      untap(g, 'old1')
      expect(g.holder('bears')).toBe(1)
    })
    it('Old Man of the Sea untapped as a cost (Crackleburr) loses the creature (611.2b)', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'bears'); g.put(2, 'Hill Giant', 'hill'); g.put(1, 'Old Man of the Sea', 'old')
      g.put(1, 'Coral Merfolk', 'merfolk').rotation = 90; g.put(1, 'Crackleburr', 'burr').rotation = 90
      steal(g, 1, 'old')
      g.ok(g.activate('burr', { index: 1, targetCardId: 'hill', hybrid: ['blue', 'blue'], costPayments: [{ cardIds: ['old', 'merfolk'] }] }))
      g.drain(); performStateBasedActions(g.seats, g.state)
      expect([g.find('old').rotation, g.holder('bears')]).toEqual([0, 2])
    })

    it('linked control, control until end of turn and an Aura on one creature: each ends on its own (613.7)', () => {
      const g = table(); addSeat(g, cards)
      g.put(1, 'Grizzly Bears', 'bears'); g.put(2, 'Old Man of the Sea', 'old2'); g.put(3, 'Old Man of the Sea', 'old3')
      steal(g, 2, 'old2')
      g.state.activeSeatId = 1; g.respond('Act of Treason', { targetCardId: 'bears' }, 1)
      expect(g.holder('bears')).toBe(1)
      g.find('bears').rotation = 0
      steal(g, 3, 'old3')
      untap(g, 'old2'); expect(g.holder('bears')).toBe(3)
      expireEndOfTurnEffects(g.state, g.seats, []); expect(g.holder('bears')).toBe(3)
      g.put(2, 'Control Magic', 'aura').attachedToCardId = 'bears'; performStateBasedActions(g.seats, g.state)
      expect(g.holder('bears')).toBe(2)
      untap(g, 'old3'); expect(g.holder('bears')).toBe(2)
      g.seats[1].battlefieldCards = g.seats[1].battlefieldCards.filter((card: any) => card.id !== 'aura'); performStateBasedActions(g.seats, g.state)
      expect(g.holder('bears')).toBe(1)
      expect(Object.keys(g.find('bears')).filter((key) => /^(control|temporaryControl|staticControl)/.test(key))).toEqual([])
    })
    it('an Aura that gives control goes away under a newer Old Man of the Sea: the creature stays, then goes to its owner', () => {
      const g = table(); addSeat(g, cards)
      g.put(1, 'Grizzly Bears', 'bears'); g.put(3, 'Old Man of the Sea', 'old3')
      g.put(2, 'Control Magic', 'aura').attachedToCardId = 'bears'; performStateBasedActions(g.seats, g.state)
      steal(g, 3, 'old3')
      g.seats[1].battlefieldCards = g.seats[1].battlefieldCards.filter((card: any) => card.id !== 'aura'); performStateBasedActions(g.seats, g.state)
      expect(g.holder('bears')).toBe(3)
      untap(g, 'old3'); expect(g.holder('bears')).toBe(1)
    })
    it('a player who leaves the game: the next older control effect decides (800.4a)', () => {
      const g = table(); addSeat(g, cards)
      g.put(1, 'Grizzly Bears', 'bears'); g.put(2, 'Old Man of the Sea', 'old2'); g.put(3, 'Old Man of the Sea', 'old3')
      steal(g, 2, 'old2'); steal(g, 3, 'old3')
      removePlayersObjects(g.seats, g.seats[2])
      expect(g.holder('bears')).toBe(2)
      untap(g, 'old2'); expect(g.holder('bears')).toBe(1)
    })
    it('Aladdin keeps its artifact when it untaps (no "remains tapped")', () => {
      const g = table()
      g.put(2, 'Bonesplitter', 'axe'); g.put(1, 'Aladdin', 'aladdin')
      g.ok(g.activate('aladdin', { targetCardId: 'axe' })); g.drain()
      expect(g.holder('axe')).toBe(1)
      untap(g, 'aladdin'); expect(g.holder('axe')).toBe(1)
      g.kill('aladdin'); expect(g.holder('axe')).toBe(2)
    })

    it('Éomer does not count Humans that enter at the same time as it (614.12)', () => {
      const g = table()
      g.put(1, 'Elite Vanguard', 'v1', 'graveyardCards'); g.put(1, 'Éomer, King of Rohan', 'eomer', 'graveyardCards'); g.put(1, 'Elite Vanguard', 'v2', 'graveyardCards')
      g.ok(g.cast('Rise of the Dark Realms')); g.resolve()
      expect(g.holder('v1')).toBe(1)
      expect(g.find('eomer').plusOneCounters ?? 0).toBe(0)
    })
    it('Éomer counts the Humans that were there before it, also from an earlier step of the same effect, not those of a later one', () => {
      const g = table()
      for (const id of ['before', 'first', 'later']) g.put(1, 'Elite Vanguard', id)
      g.put(1, 'Éomer, King of Rohan', 'eomer')
      const entries = ['first', 'eomer', 'later'].map((cardId) => ({ type: 'permanent-entered', cardId, seatId: 1 }))
      for (const entry of entries) noteEnteredTogether([entry])
      applyPermanentsEnterTapped(g.seats, entries, g.state)
      expect(g.find('eomer').plusOneCounters).toBe(2)
    })

    it('Splinter & Leo flickered in response: the new one is an "other creature" for the old trigger (400.7)', () => {
      const g = table()
      g.put(1, 'Grizzly Bears', 'bears')
      g.enter('Splinter & Leo, Father & Son', 'splinter')
      g.answer(1, { value: '1' }); g.answer(1, { value: '1' })
      g.respond('Cloudshift', { targetCardId: 'splinter' })
      // The new trigger: a Mutant for seat 2; then the old one.
      g.answer(1, { value: '0' }); g.answer(1, { value: '2' })
      g.drain()
      expect([g.find('bears').plusOneCounters, g.find('splinter').plusOneCounters ?? 0]).toEqual([1, 1])
    })
  })
})
