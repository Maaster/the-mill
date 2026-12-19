// Consolidated test suite (6 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardLandRulesDefinition, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { clientCastOptions, clientCastTargets, findCastCard, findKeywordAbilityCard } from '../server/rules-casting/client-cast.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { removePermanentFromCombat } from '../server/engine/combat-restrictions.mjs'
import { cappedDrawCount } from '../server/engine/draw-replacements.mjs'
import { hasPrintedAbilities } from '../server/engine/object-characteristics.mjs'
import { resolvePlayers, setInTurnOrder } from '../server/engine/refs.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { tapBasicLandForMana as __imp_0_tapBasicLandForMana, activateKeywordAbility, activateLandAbility, castSpell, cycleCard, performStateBasedActions } from '../server/rules-engine.mjs'
import { tapBasicLandForMana as __imp_1_tapBasicLandForMana, getLandManaAbilityOptionsForGame } from '../server/rules-mana.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { divideAmountText, dividedX } from '../src/features/spell-cast-choices'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { blinkPermanentForTest, browserCast } from './support/table-helpers'
import { castOfferTable as b24Table } from './support/family-table'
import { block, finishBlocks, runTo } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { chooseTargetGroup } from './support/target-group-sync'
import { readdirSync, readFileSync } from 'node:fs'

describe("rv45s-p2-review", () => {
  // RV45S packet 2: the findings of the second review of round 45, each with controls where a fix could go too far.

  const SMASHING = 'Shatterskull Smashing // Shatterskull, the Hammer Pass'
  const HAZARD = 'Spikefield Hazard // Spikefield Cave'
  const NAMES = ['The Ring Goes South', 'Stumpsquall Hydra', 'Ravenous Gigantotherium', 'Living Inferno', 'Phantom Steed', 'Mardu Siegebreaker', 'Sarkhan the Mad', 'Grindstone', 'Hydra Broodmaster', 'Counterspell', 'Sol Ring', 'Torpor Orb', 'Murder', 'Iname, Life Aspect', "Gollum's Bite", "Sphinx's Tutelage",
    'Relic Bind', 'Haunting Wind', "Wayfarer's Bauble", 'Pandemonium', 'Soul Warden', 'Elesh Norn, Grand Cenobite', 'Panharmonicon', 'Kami of Ancient Law',
    'Cloudshift', 'Reanimate', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Ball Lightning', 'Forest', 'Island', SMASHING, HAZARD]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    expect(NAMES.filter((name) => !cards.get(name))).toEqual([])
  })
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const answer = (g: any, value: any) => ok(resolvePendingKeywordChoice(g.seats, g.state, g.choice().chooserSeatId,
    Array.isArray(value) ? { values: value, cardIds: value } : { value }, getBattlefieldTriggeredAbilities))
  const respond = (g: any, name: string, targets: any) => { g.state.prioritySeatId = 1; ok(g.cast(name, targets)); g.resolve() }
  const library = (g: any, seat: number, names: string[]) => {
    g.seats[seat - 1].mainDeck = []
    names.forEach((name, index) => g.put(seat, name, `o${index}`, 'mainDeck'))
    g.seats[seat - 1].mainDeck.reverse()
  }
  const ready = (g: any, id: string) => { g.find(id).enteredTurnNumber = -1; g.state.cardsEnteredOrChangedControlThisTurn = [] }

  describe('RV45S packet 2', () => {
    it('The Ring Goes South: a Ring-bearer is chosen, is legendary and counts for X (701.54a, 701.54c)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Grizzly Bears', 'bear'); g.put(1, 'Hill Giant', 'giant')
      library(g, 1, ['Forest', 'Island'])
      ok(g.cast('The Ring Goes South')); g.resolve()
      expect(g.choice()).toBeTruthy()
      answer(g, ['giant']); g.drain()
      expect(g.state.ringBearerCardIdsBySeatId?.[1]).toBe('giant')
      expect(g.zone(1, 'battlefieldCards')).toContain('o0')
    })

    it('The Ring Goes South: the only creature becomes the Ring-bearer without a question; without one, nobody does (701.54a)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Grizzly Bears', 'bear'); g.put(2, 'Hill Giant', 'theirs')
      library(g, 1, ['Forest', 'Island'])
      ok(g.cast('The Ring Goes South')); g.resolve()
      expect(g.choice()).toBeFalsy()
      expect(g.state.ringBearerCardIdsBySeatId?.[1]).toBe('bear')
      const none = b24Table(cards) as any
      none.put(2, 'Hill Giant', 'theirs'); library(none, 1, ['Forest', 'Island'])
      ok(none.cast('The Ring Goes South')); none.resolve(); none.drain()
      expect(none.state.ringBearerCardIdsBySeatId?.[1]).toBeFalsy()
      expect(none.zone(1, 'battlefieldCards')).toEqual([])
    })
    it("Gollum's Bite: its graveyard ability asks for the Ring-bearer too", () => {
      const g = b24Table(cards) as any
      g.put(1, 'Grizzly Bears', 'bear'); g.put(1, 'Hill Giant', 'giant'); g.put(1, "Gollum's Bite", 'bite', 'graveyardCards')
      ok(g.activate('bite')); g.resolve()
      expect(g.offered().sort()).toEqual(['bear', 'giant'])
      answer(g, ['bear'])
      expect(g.state.ringBearerCardIdsBySeatId?.[1]).toBe('bear')
    })
    it('no stored definition tempts by the Ring without a Ring-bearer (701.54a)', () => {
      const folder = 'server/card-scripts/generated/data/'
      let tempts = 0
      const missing = new Set<string>()
      const walk = (value: any, name: string, siblings: string) => {
        if (Array.isArray(value)) { const all = JSON.stringify(value); for (const item of value) walk(item, name, all); return }
        if (!value || typeof value !== 'object') return
        // The engine asks by default (ops/ring.mjs). The older mark alone does not choose: it needs its choice next to it.
        if (value.op === 'ringTempts') tempts += 1
        if (value.mark === 'ringTempted') { tempts += 1; if (!siblings.includes('ringBearerChosen')) missing.add(name) }
        for (const item of Object.values(value)) walk(item, name, siblings)
      }
      for (const file of readdirSync(folder).filter((name) => name.endsWith('.json'))) {
        for (const [key, definition] of Object.entries(JSON.parse(readFileSync(`${folder}${file}`, 'utf8')))) {
          if (JSON.stringify(definition).includes('ringTempt')) walk(definition, key.split('\0')[0]!, '')
        }
      }
      expect(tempts).toBeGreaterThan(20)
      expect([...missing]).toEqual([])
    })

    it('Stumpsquall Hydra: X is 0 for a Hydra that was not cast, also one cast earlier (107.3m, 400.7)', () => {
      const g = b24Table(cards) as any
      const id = 'Stumpsquall Hydra-spell'
      ok(g.cast('Stumpsquall Hydra', {}, { xValue: 3 })); g.resolve(); g.drain()
      expect(g.find(id).plusOneCounters).toBe(3)
      g.kill(id); g.drain()
      ok(g.cast('Reanimate', { targetCardId: id })); g.resolve(); g.drain()
      expect(g.find(id).plusOneCounters ?? 0).toBe(0)
    })

    it('Stumpsquall Hydra: X is 0 after a blink, and after it was countered and reanimated (107.3m)', () => {
      const g = b24Table(cards) as any
      const id = 'Stumpsquall Hydra-spell'
      ok(g.cast('Stumpsquall Hydra', {}, { xValue: 3 })); g.resolve(); g.drain()
      respond(g, 'Cloudshift', { targetCardId: id }); g.drain()
      expect(g.find(id).plusOneCounters ?? 0).toBe(0)
      const h = b24Table(cards) as any
      ok(h.cast('Stumpsquall Hydra', {}, { xValue: 3 }))
      ok(h.cast('Counterspell', { stackObjectId: h.state.stack[0].id })); h.resolve(); h.drain()
      expect(h.zone(1, 'graveyardCards')).toContain(id)
      ok(h.cast('Reanimate', { targetCardId: id })); h.resolve(); h.drain()
      expect(h.find(id).plusOneCounters ?? 0).toBe(0)
    })
    it('Hydra Broodmaster: its monstrous trigger keeps X as it dies in response (608.2h)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Hydra Broodmaster', 'brood')
      ok(g.activate('brood', { xValue: 2 })); g.resolve()
      expect(g.stacked('brood')).toBe(1)
      g.kill('brood'); g.drain()
      expect(g.tokens(1, 'Hydra')).toHaveLength(2)
    })

    it('Ravenous Gigantotherium: the creatures deal no damage to the new object after a blink (400.7)', () => {
      const g = b24Table(cards) as any
      g.put(2, 'Serra Angel', 'angel')
      g.enter('Ravenous Gigantotherium', 'giga')
      answer(g, ['angel'])
      respond(g, 'Cloudshift', { targetCardId: 'giga' })
      answer(g, []) // the new one's own trigger: no targets
      while (g.state.stack.length) g.resolve()
      expect(g.find('angel').damageMarked).toBe(3)
      expect(g.zone(1, 'battlefieldCards')).toContain('giga')
    })
    it('Ravenous Gigantotherium: without a blink they deal it', () => {
      const g = b24Table(cards) as any
      g.put(2, 'Serra Angel', 'angel')
      g.enter('Ravenous Gigantotherium', 'giga'); g.drain([['angel']])
      expect(g.find('angel')?.damageMarked).toBe(3)
      expect(g.zone(1, 'graveyardCards')).toContain('giga') // the Angel's 4 damage
    })
    it('Sarkhan the Mad: deals no damage to the new Sarkhan after a blink (400.7)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Sarkhan the Mad', 'sarkhan').numberCounter = 7
      library(g, 1, ['Hill Giant', 'Island'])
      ok(g.activate('sarkhan', { index: 0 }))
      // (As if it was exiled and returned with the ability on the stack.)
      g.find('sarkhan').battlefieldExits = 1
      g.drain()
      expect(g.zone(1, 'handCards')).toEqual(['o0'])
      expect(g.find('sarkhan').numberCounter).toBe(7)
    })
    it('Living Inferno: the same for its ability (400.7)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Living Inferno', 'inferno'); g.put(2, 'Serra Angel', 'angel'); ready(g, 'inferno')
      ok(activateLandAbility(g.seats, g.state, 1, 'inferno', 0, ...Array(14).fill(undefined), ['angel'], ...Array(7).fill(undefined), [8]) as any)
      respond(g, 'Cloudshift', { targetCardId: 'inferno' })
      g.drain()
      expect(g.zone(2, 'graveyardCards')).toContain('angel')
      expect(g.find('inferno').damageMarked ?? 0).toBe(0)
    })

    it('Phantom Steed: an old attack trigger does not copy the card a new Steed exiled (400.7, 607.2a)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Hill Giant', 'giant'); g.put(1, 'Grizzly Bears', 'bear')
      g.enter('Phantom Steed', 'steed'); g.drain(['giant']); ready(g, 'steed')
      g.attack('steed')
      respond(g, 'Cloudshift', { targetCardId: 'steed' })
      answer(g, 'bear'); g.drain()
      expect(g.zone(1, 'exileCards')).toEqual(['bear'])
      expect(g.tokens(1, 'Grizzly Bears')).toHaveLength(0)
    })
    it('Phantom Steed: with two exiled cards, a token for each of them (607.3)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Panharmonicon', 'pan'); g.put(1, 'Hill Giant', 'giant'); g.put(1, 'Grizzly Bears', 'bear')
      g.enter('Phantom Steed', 'steed'); answer(g, 'giant'); answer(g, 'bear'); g.drain(); ready(g, 'steed')
      expect(g.zone(1, 'exileCards').sort()).toEqual(['bear', 'giant'])
      g.attack('steed'); g.drain()
      expect([g.tokens(1, 'Hill Giant').length, g.tokens(1, 'Grizzly Bears').length]).toEqual([1, 1])
    })

    it('Phantom Steed: each of those tokens is sacrificed at end of combat', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Panharmonicon', 'pan'); g.put(1, 'Hill Giant', 'giant'); g.put(1, 'Grizzly Bears', 'bear')
      g.enter('Phantom Steed', 'steed'); answer(g, 'giant'); answer(g, 'bear'); g.drain(); ready(g, 'steed')
      g.attack('steed'); g.drain()
      expect(g.state.attackers).toHaveLength(3)
      g.runTo('endOfCombat'); g.drain()
      expect(g.tokens(1, 'Hill Giant').length + g.tokens(1, 'Grizzly Bears').length).toBe(0)
    })
    it('Mardu Siegebreaker: with two exiled cards, a token of each for each opponent (607.3)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Panharmonicon', 'pan'); g.put(1, 'Hill Giant', 'giant'); g.put(1, 'Grizzly Bears', 'bear')
      g.enter('Mardu Siegebreaker', 'breaker'); answer(g, ['giant']); answer(g, ['bear']); g.drain(); ready(g, 'breaker')
      expect(g.zone(1, 'exileCards').sort()).toEqual(['bear', 'giant'])
      g.attack('breaker'); g.drain()
      expect([g.tokens(1, 'Hill Giant').length, g.tokens(1, 'Grizzly Bears').length]).toEqual([1, 1])
      g.step('postcombatMain', 1); g.drain()
      expect([g.tokens(1, 'Hill Giant').length, g.tokens(1, 'Grizzly Bears').length]).toEqual([0, 0])
    })

    it("Sphinx's Tutelage: a modal double-faced card with a land on its back is a nonland card of its front's color (712.8a)", () => {
      const g = b24Table(cards) as any
      g.put(1, "Sphinx's Tutelage", 'tutelage')
      library(g, 2, [SMASHING, HAZARD, 'Island', 'Island', 'Island', 'Island', 'Island', 'Island'])
      g.run('Divination')
      // Two draws: two triggers, the first of which repeats once.
      expect(g.zone(2, 'graveyardCards')).toHaveLength(6)
    })

    it('Grindstone: a land and a nonland card share no color, two of the same color do', () => {
      const milled = (names: string[]) => {
        const g = b24Table(cards) as any
        g.put(1, 'Grindstone', 'stone'); library(g, 2, names)
        ok(g.activate('stone', { targetSeatId: 2 })); g.drain()
        return g.zone(2, 'graveyardCards').length
      }
      expect(milled([SMASHING, 'Island', 'Island', 'Island'])).toBe(2)
      expect(milled([SMASHING, HAZARD, 'Island', 'Island', 'Island'])).toBe(4)
    })

    it.each(['Relic Bind', 'Haunting Wind'])('%s: triggers as an artifact is tapped and sacrificed for one cost (603.2, 603.10)', (name) => {
      const g = b24Table(cards) as any
      g.put(2, "Wayfarer's Bauble", 'bauble')
      const source = g.put(1, name, 'source'); if (name === 'Relic Bind') source.attachedToCardId = 'bauble'
      Object.assign(g.state, { activeSeatId: 2, prioritySeatId: 2 })
      ok(g.activate('bauble', { seatId: 2 }))
      expect(g.choice() ? g.choice().decision.prompt : g.state.stack.map((item: any) => item.sourceCardId).join()).toContain(name === 'Relic Bind' ? name : 'source')
    })

    it('Relic Bind: another artifact tapped, or one that only once wore it, does not trigger it', () => {
      const g = b24Table(cards) as any
      g.put(2, "Wayfarer's Bauble", 'bauble'); g.put(2, "Wayfarer's Bauble", 'other'); g.put(1, 'Relic Bind', 'bind').attachedToCardId = 'bauble'
      Object.assign(g.state, { activeSeatId: 2, prioritySeatId: 2 })
      ok(g.activate('other', { seatId: 2 }))
      expect(g.choice()).toBeFalsy()
      expect(g.stacked('bind')).toBe(0)
    })
    it('Haunting Wind: a permanent that left and was no artifact does not trigger it', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Haunting Wind', 'wind'); g.put(2, 'Grizzly Bears', 'bear')
      g.kill('bear')
      g.trigger([{ type: 'permanent-became-tapped', cardId: 'bear', seatId: 2 }])
      expect(g.stacked('wind')).toBe(0)
    })

    it.each(['Pandemonium', 'Soul Warden'])('%s: a creature that enters and dies at once to state-based actions still triggers it (603.6a, 704.3)', (name) => {
      const g = b24Table(cards) as any
      g.put(2, 'Elesh Norn, Grand Cenobite', 'norn'); g.put(1, name, 'source').plusOneCounters = 3
      ok(g.cast('Grizzly Bears')); g.resolve()
      expect(g.zone(1, 'graveyardCards')).toContain('Grizzly Bears-spell')
      expect(Boolean(g.choice()) || g.state.stack.some((item: any) => item.sourceCardId === 'source')).toBe(true)
    })
    it('Pandemonium: the creature that died at once deals damage equal to the power it had (608.2h)', () => {
      const g = b24Table(cards) as any
      g.put(2, 'Elesh Norn, Grand Cenobite', 'norn'); g.put(1, 'Pandemonium', 'source')
      ok(g.cast('Ball Lightning')); g.resolve()
      expect(g.zone(1, 'graveyardCards')).toContain('Ball Lightning-spell')
      const before = g.find('norn').damageMarked ?? 0
      answer(g, 'norn'); g.drain()
      expect(g.find('norn').damageMarked - before).toBe(4)
    })
    it('Soul Warden: its own entry does not trigger it, and a noncreature that left does not (603.6a)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Soul Warden', 'warden')
      g.enter('Soul Warden', 'second'); expect([g.stacked('warden'), g.stacked('second')]).toEqual([1, 0])
      g.drain()
      g.put(1, "Wayfarer's Bauble", 'bauble')
      g.trigger([{ type: 'permanent-entered', cardId: 'bauble', seatId: 1, ownerSeatId: 1, typeLine: 'Artifact' }])
      expect(g.stacked('warden')).toBe(0)
    })
    it('Panharmonicon and Torpor Orb: a creature that enters and dies at once is doubled, or causes nothing (603.2g)', () => {
      const g = b24Table(cards) as any
      g.put(2, 'Elesh Norn, Grand Cenobite', 'norn'); g.put(1, 'Panharmonicon', 'pan'); g.put(1, 'Soul Warden', 'warden').plusOneCounters = 3
      ok(g.cast('Grizzly Bears')); g.resolve()
      expect(g.stacked('warden')).toBe(2)
      const orb = b24Table(cards) as any
      orb.put(2, 'Elesh Norn, Grand Cenobite', 'norn'); orb.put(2, 'Torpor Orb', 'orb'); orb.put(1, 'Soul Warden', 'warden').plusOneCounters = 3
      ok(orb.cast('Grizzly Bears')); orb.resolve()
      expect(orb.zone(1, 'graveyardCards')).toContain('Grizzly Bears-spell')
      expect(orb.stacked('warden')).toBe(0)
    })

    it('Iname, Life Aspect: the question of its dies trigger names the card', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Iname, Life Aspect', 'iname'); g.put(1, 'Kami of Ancient Law', 'kami', 'graveyardCards')
      g.kill('iname')
      expect(JSON.stringify(g.choice())).toContain('Iname, Life Aspect')
    })
  })
})

describe("rv45s-p3-review", () => {
  // RV45S packet 3: round 45's second review: one test for each confirmed finding (its number in the title), with controls.

  const NAMES = ["Elkin Lair", "Paladin of Prahv", "Mountain", "Colossal Dreadmaw", "Volcanic Eruption", "Lathiel, the Bounteous Dawn", "Grizzly Bears", "As Foretold", "Divination", "Flicker", "Omniscience", "Ancestral Vision", "Hill Giant", "Lava Dart", "Bilbo's Gambit", "Kess, Dissident Mage", "Ingenious Mastery", "Once Upon a Time", "Lamplight Phoenix", "Writ of Passage", "Turn to Frog", "Satoru Umezawa", "Ninja of the Deep Hours", "Seedborn Muse", "Sol Ring", "Blinding Beam", "Serra Angel", "Thousand-Faced Shadow", "Murder", "Lightning Bolt", "Whirlwind Denial", "Betrayal of Flesh", "Island", "Rest in Peace", "Lunarch Veteran // Luminous Phantom", "Counterspell", "Phantom Warrior", "Surge Engine", "Armadillo Cloak", "Spirit Link", "Spiritualize", "Vigorous Charge", "Tezzeret, Agent of Bolas"]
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
  const block = (g: any, blocker: string, attacker: string) => ok(declareBlocker(g.seats, g.state, 2, blocker, attacker))
  // Cast a card exiled with Elkin Lair ("may play that card this turn").
  const lairCard = (name: string) => {
    const g = T(); g.old(1, 'Elkin Lair', 'lair'); g.seats[0].handCards = []; g.put(1, name, 'card', 'handCards'); g.step('untap', 1); g.drain()
    expect(g.zone(1, 'exileCards')).toEqual(['card']); Object.assign(g.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
    return g
  }
  const castFrom = (g: any, zone: string, sourceZone: string, id: string, targets: any = {}, choices: any = {}) => { g.state.prioritySeatId = 1; refreshBattlefieldRuleEffects(g.seats, g.state)
    return castSpell(g.seats, g.state, 1, id, getCardSpellDefinition(g.seats[0][zone].find((card: any) => card.id === id)) as any, targets, getBattlefieldTriggeredAbilities, { sourceZone, ...choices } as any) as any }
  const paladinUpkeep = () => { const g = T(); g.put(1, 'Paladin of Prahv', 'paladin', 'handCards'); Object.assign(g.state, { step: 'upkeep', activeSeatId: 1 }); g.mana(); return g }

  describe('RV45S packet 3', () => {
    it('1 Volcanic Eruption counts a token Mountain (111.7, 704.5d)', () => {
      const g = T(); g.old(2, 'Mountain', 'm1').isToken = true; g.old(2, 'Mountain', 'm2'); g.old(2, 'Colossal Dreadmaw', 'maw')
      g.run('Volcanic Eruption', { targetCardIds: ['m1', 'm2'] }, { xValue: 2 }); expect(g.find('maw').damageMarked).toBe(2)
    })
    it('1 control: Mountains exiled by Rest in Peace are not put into a graveyard, a token either', () => {
      const g = T(); g.old(1, 'Rest in Peace', 'rip'); g.old(2, 'Mountain', 'm1').isToken = true; g.old(2, 'Mountain', 'm2'); g.old(2, 'Colossal Dreadmaw', 'maw')
      g.run('Volcanic Eruption', { targetCardIds: ['m1', 'm2'] }, { xValue: 2 }); expect([g.find('m1'), g.find('m2'), g.find('maw').damageMarked ?? 0]).toEqual([undefined, undefined, 0])
    })
    it('2 Lathiel: "any number of" targets may be none (115.6)', () => {
      const g = T(); g.old(1, 'Lathiel, the Bounteous Dawn', 'lathiel'); g.old(2, 'Grizzly Bears', 'theirs'); g.state.lifeGainedBySeatThisTurn = { 1: 1 }
      g.step('postcombatMain', 1); if (g.choice()) g.answer(1, { values: [], cardIds: [] }); g.drain(); expect(g.find('theirs').plusOneCounters ?? 0).toBe(0)
    })
    it('3 As Foretold that left and came back may be used again this turn (400.7)', () => {
      const g = T(); g.old(1, 'As Foretold', 'foretold').timeCounters = 3; ok(g.request('Divination', { useFreeCastStatic: 'foretold' })); g.drain()
      g.respond('Flicker', { targetCardId: 'foretold' }); g.find('foretold').timeCounters = 3; ok(g.request('Grizzly Bears', { useFreeCastStatic: 'foretold' }))
    })
    it('3 control: the same As Foretold only once each turn', () => {
      const g = T(); g.old(1, 'As Foretold', 'foretold').timeCounters = 3; ok(g.request('Divination', { useFreeCastStatic: 'foretold' })); g.drain()
      expect(g.request('Grizzly Bears', { useFreeCastStatic: 'foretold' }).ok).toBe(false)
    })
    it.each([['As Foretold'], ['Omniscience']])('4 a spell without a mana cost may be cast for an alternative cost (118.6a): Ancestral Vision with %s', (name) => {
      const g = T(); g.old(1, name, 'static'); g.find('static').timeCounters = 1; g.pool({})
      ok(g.request('Ancestral Vision', { useFreeCastStatic: 'static', targetSeatId: 1 })); g.drain(); expect(g.seats[0].handCards).toHaveLength(3)
    })
    it('4 control: without such a permanent, or when it is not used, it has no cost to pay', () => {
      const g = T(); expect(g.request('Ancestral Vision', {}).ok).toBe(false); g.seats[0].handCards = []
      g.old(1, 'Omniscience', 'static'); expect(g.request('Ancestral Vision', { useFreeCastStatic: false }).ok).toBe(false)
    })
    it("5 a spell cast with flashback is exiled when Bilbo's Gambit returns it (702.34a)", () => {
      const g = T(); g.old(2, 'Hill Giant', 'giant'); g.put(1, 'Lava Dart', 'dart', 'graveyardCards'); g.old(1, 'Mountain', 'mountain'); g.mana()
      ok(castFrom(g, 'graveyardCards', 'graveyard', 'dart', { targetCardId: 'giant' }, { costs: { payments: [{ cardIds: ['mountain'] }] } }))
      g.respond("Bilbo's Gambit", { stackObjectId: g.state.stack.at(-1).id }, 2); expect([g.zone(1, 'handCards'), g.zone(1, 'exileCards')]).toEqual([[], ['dart']])
    })
    it('6 "if it would be put into your graveyard, exile it instead" says nothing about the hand (614.1a): Kess and Bilbo\'s Gambit', () => {
      const g = T(); g.old(1, 'Kess, Dissident Mage', 'kess'); g.put(1, 'Divination', 'div', 'graveyardCards'); g.mana()
      const cast = castFrom(g, 'graveyardCards', 'graveyardPermission', 'div'); ok(cast.ok ? cast : castFrom(g, 'graveyardCards', 'graveyard', 'div'))
      g.respond("Bilbo's Gambit", { stackObjectId: g.state.stack.at(-1).id }, 2); expect([g.zone(1, 'handCards'), g.zone(1, 'exileCards')]).toEqual([['div'], []])
    })
    it('6 control: disturb exiles only instead of the graveyard (702.146a)', () => {
      for (const [answer, args] of [['Counterspell', [[], ['veteran']]], ["Bilbo's Gambit", [['veteran'], []]]] as const) {
        const g = T(); g.put(1, 'Lunarch Veteran // Luminous Phantom', 'veteran', 'graveyardCards'); g.mana(); ok(castFrom(g, 'graveyardCards', 'disturb', 'veteran'))
        g.respond(answer, { stackObjectId: g.state.stack.at(-1).id }, 2); expect([g.zone(1, 'handCards'), g.zone(1, 'exileCards')]).toEqual(args)
      }
    })
    it('7 the spell\'s own alternative cost works outside the hand too (118.9): Ingenious Mastery for {2}{U} from exile', () => {
      const g = lairCard('Ingenious Mastery'); g.pool({ blue: 3 }); ok(castFrom(g, 'exileCards', 'landImpulse', 'card', {}, { costs: { alternative: 0 }, xValue: 0 }))
    })
    it('7b Once Upon a Time, the first spell of the game, for free from exile', () => {
      const g = lairCard('Once Upon a Time'); g.pool({}); ok(castFrom(g, 'exileCards', 'landImpulse', 'card', {}, { costs: { alternative: 0 } }))
    })
    it('7 control: not together with another alternative cost (118.9a)', () => {
      const g = T(); g.old(1, 'Omniscience', 'static'); expect(g.request('Ingenious Mastery', { useFreeCastStatic: 'static', costs: { alternative: 0 }, xValue: 0 }).ok).toBe(false)
    })
    it('8 Lamplight Phoenix no longer in the graveyard can\'t be exiled, so no evidence is collected (608.2d)', () => {
      const g = T(); g.old(1, 'Lamplight Phoenix', 'phoenix'); g.put(1, 'Colossal Dreadmaw', 'evidence', 'graveyardCards'); g.kill('phoenix')
      const { graveyardCards, exileCards } = g.seats[0]; exileCards.push(graveyardCards.splice(graveyardCards.findIndex((card: any) => card.id === 'phoenix'), 1)[0])
      g.resolve(); if (g.choice()) g.answer(1, { value: 'yes' }); if (g.choice()) g.answer(1, { values: ['evidence'], cardIds: ['evidence'] })
      expect(g.zone(1, 'graveyardCards')).toEqual(['evidence'])
    })
    it('8 control: still there, it is exiled with the evidence and comes back tapped', () => {
      const g = T(); g.old(1, 'Lamplight Phoenix', 'phoenix'); g.put(1, 'Colossal Dreadmaw', 'evidence', 'graveyardCards'); g.kill('phoenix')
      g.resolve(); g.answer(1, { value: 'yes' }); expect(g.offered()).toEqual(['evidence']); g.answer(1, { values: ['evidence'], cardIds: ['evidence'] }); g.drain()
      expect([g.zone(1, 'exileCards'), g.find('phoenix').rotation]).toEqual([['evidence'], 90])
    })
    it('9 Writ of Passage: "can\'t be blocked this turn" isn\'t an ability the creature can lose (613.11)', () => {
      const g = T(); g.old(1, 'Grizzly Bears', 'bear'); g.old(2, 'Hill Giant', 'giant'); g.put(1, 'Writ of Passage', 'writ', 'handCards'); Object.assign(g.state, { step: 'upkeep', activeSeatId: 1 }); g.mana()
      ok(g.use('forecast', 'writ', [['bear']])); g.drain(); g.respond('Turn to Frog', { targetCardId: 'bear' }, 2)
      g.attack('bear'); g.runTo('declareBlockers'); expect((declareBlocker(g.seats, g.state, 2, 'giant', 'bear') as any).ok).toBe(false)
    })
    it('9 control: a printed "can\'t be blocked" and one granted as an ability (Surge Engine) are lost', () => {
      const g = T(); g.old(1, 'Phantom Warrior', 'warrior'); g.old(1, 'Surge Engine', 'engine'); g.old(2, 'Hill Giant', 'giant'); g.old(2, 'Grizzly Bears', 'bear')
      ok(g.activate('engine', 0)); g.drain(); for (const id of ['warrior', 'engine']) g.respond('Turn to Frog', { targetCardId: id }, 2)
      g.attack('warrior', 'engine'); g.runTo('declareBlockers'); block(g, 'giant', 'warrior'); block(g, 'bear', 'engine')
    })
    it('10 Paladin of Prahv deals damage to two blockers at once: one trigger (603.2c, as Exalted Angel)', () => {
      const g = T(); g.old(1, 'Paladin of Prahv', 'paladin'); g.old(2, 'Grizzly Bears', 'b1'); g.old(2, 'Grizzly Bears', 'b2')
      g.attack('paladin'); g.runTo('declareBlockers'); block(g, 'b1', 'paladin'); block(g, 'b2', 'paladin'); g.dealCombatDamage(); expect(g.stacked('paladin')).toBe(1)
      g.drain(); expect(g.seats[0].lifeTotal).toBe(23)
    })
    it('10b the Forecast of Paladin of Prahv: one trigger for trample damage to a blocker and the player', () => {
      const g = paladinUpkeep(); g.old(1, 'Colossal Dreadmaw', 'maw'); g.old(2, 'Grizzly Bears', 'b1'); ok(g.use('forecast', 'paladin', [], 'maw')); g.drain()
      g.attack('maw'); g.runTo('declareBlockers'); block(g, 'b1', 'maw'); g.dealCombatDamage(); expect(g.state.stack).toHaveLength(1); g.drain(); expect(g.seats[0].lifeTotal).toBe(26)
    })
    it.each([['Armadillo Cloak', 26], ['Spirit Link', 26], ['Spiritualize', 26]])('10c %s: one trigger for all the damage', (name, life) => {
      const g = T(); g.old(1, 'Colossal Dreadmaw', 'maw'); g.old(2, 'Grizzly Bears', 'b1'); g.old(2, 'Grizzly Bears', 'b2')
      g.run(name, { targetCardId: 'maw' }); g.attack('maw'); g.runTo('declareBlockers'); block(g, 'b1', 'maw'); block(g, 'b2', 'maw'); g.dealCombatDamage()
      expect(g.state.stack).toHaveLength(1); g.drain(); expect(g.seats[0].lifeTotal).toBe(name === 'Armadillo Cloak' ? life + 2 : life)
    })
    it('11 Satoru Umezawa: the rest go on the bottom in any order, so the player orders them', () => {
      const g = T(); g.old(1, 'Satoru Umezawa', 'satoru'); g.old(1, 'Grizzly Bears', 'bear'); g.put(1, 'Ninja of the Deep Hours', 'ninja', 'handCards'); g.combat([{ cardId: 'bear', defenderSeatId: 2 }])
      ok(g.use('ninjutsu', 'ninja', [], 'bear')); g.resolve(); const first = g.offered()[0] ?? g.choice().decision.options[0].id; g.answer(1, { value: first, values: [first], cardIds: [first] })
      expect(g.offered()).toHaveLength(2)
      const [top, under] = g.offered(); g.answer(1, { values: [top, under], cardIds: [top, under] }); expect(g.zone(1, 'mainDeck').slice(0, 2)).toEqual([top, under])
    })
    it("12 Blinding Beam: no creature untaps in that player's untap step, also not by Seedborn Muse", () => {
      const g = T(); g.old(1, 'Seedborn Muse', 'muse'); g.old(1, 'Grizzly Bears', 'bear').rotation = 90; g.old(1, 'Sol Ring', 'ring').rotation = 90; ok(g.request('Blinding Beam', { modeIndexes: [1] }, [['2']])); g.drain()
      g.step('cleanup', 1)
      expect([g.state.activeSeatId, g.find('ring').rotation, g.find('bear').rotation]).toEqual([2, 0, 90])
    })
    it('14 Thousand-Faced Shadow killed in response was attacking as it left: the token is made (603.4, 608.2h)', () => {
      const g = T(); g.old(1, 'Grizzly Bears', 'bear'); g.old(1, 'Serra Angel', 'angel'); g.put(1, 'Thousand-Faced Shadow', 'shadow', 'handCards')
      g.combat([{ cardId: 'bear', defenderSeatId: 2 }, { cardId: 'angel', defenderSeatId: 2 }]); ok(g.use('ninjutsu', 'shadow', [], 'bear')); g.resolve(); g.answer(1, { value: 'angel' })
      g.respond('Murder', { targetCardId: 'shadow' }, 2); g.drain(); expect(g.tokens(1, 'Serra Angel')).toHaveLength(1)
    })
    it('14 control: no longer attacking as the ability resolves: no token', () => {
      const g = T(); g.old(1, 'Grizzly Bears', 'bear'); g.old(1, 'Serra Angel', 'angel'); g.put(1, 'Thousand-Faced Shadow', 'shadow', 'handCards')
      g.combat([{ cardId: 'bear', defenderSeatId: 2 }, { cardId: 'angel', defenderSeatId: 2 }]); ok(g.use('ninjutsu', 'shadow', [], 'bear')); g.resolve(); g.answer(1, { value: 'angel' })
      removePermanentFromCombat(g.state, 'shadow'); g.drain(); expect(g.tokens(1, 'Serra Angel')).toHaveLength(0)
    })
    it('15 Whirlwind Denial: the opponents choose in turn order, not in stack order (101.4)', () => {
      const g = T(3); g.old(1, 'Colossal Dreadmaw', 'maw'); g.mana()
      for (const seatId of [2, 3]) { g.put(seatId, 'Lightning Bolt', `bolt${seatId}`, 'handCards'); g.state.prioritySeatId = seatId
        ok(castSpell(g.seats, g.state, seatId, `bolt${seatId}`, getCardSpellDefinition(g.seats[seatId - 1].handCards.at(-1)) as any, { targetCardId: 'maw' }, getBattlefieldTriggeredAbilities)) }
      ok(g.cast('Whirlwind Denial')); g.resolve(); expect(g.choice().chooserSeatId).toBe(2)
      // What isn't paid for is countered only after everybody has chosen.
      g.answer(2, { value: 'decline' }); expect([g.choice().chooserSeatId, g.zone(2, 'graveyardCards')]).toEqual([3, []])
      g.answer(3, { value: 'pay' }); expect([g.zone(2, 'graveyardCards'), g.state.stack.map((item: any) => item.sourceCardId)]).toEqual([['bolt2'], ['bolt3']])
    })
    it('13 Lamplight Phoenix reanimated in response and killed again: the first trigger does not find the new card (400.7)', () => {
      const g = T(); g.old(1, 'Lamplight Phoenix', 'phoenix'); g.put(1, 'Colossal Dreadmaw', 'ev', 'graveyardCards'); g.kill('phoenix'); g.mana(); g.put(1, 'Betrayal of Flesh', 'bf', 'handCards'); g.state.prioritySeatId = 1
      ok(castSpell(g.seats, g.state, 1, 'bf', getCardSpellDefinition(cards.get('Betrayal of Flesh')) as any, { targetCardId: 'phoenix' }, getBattlefieldTriggeredAbilities, { modeIndexes: [1] } as any)); g.resolve(); expect(g.seatOf('phoenix')).toBe(1)
      g.kill('phoenix'); g.resolve(); g.answer(1, { value: 'no' }); g.resolve(); if (g.choice()) g.answer(1, { value: 'yes' }); if (g.choice()) g.answer(1, { values: ['ev', 'bf'], cardIds: ['ev', 'bf'] }); g.drain(); expect(g.seatOf('phoenix')).toBeUndefined()
    })
  })
})

describe("rv46-p1-review", () => {
  const tapBasicLandForMana = __imp_0_tapBasicLandForMana
  // RV46-P1: review of packet 1 of round 46 (docs/batches/2026-12-13-rv46-p1-review.md).

  const NAMES = ['Fortune, Loyal Steed', 'Calamity, Galloping Inferno', 'The Gitrog, Ravenous Ride', 'Spiny Starfish', 'Power Artifact', 'Celestial Prism', 'Arcanum Wings', 'Pacifism', 'Wild Growth',
    'Widespread Brutality', 'Hardened Scales', 'Parallel Lives', 'Woodland Changeling', 'Inalla, Archmage Ritualist', "Diviner's Wand", 'Goblin Game', 'Dr. Eggman', 'Restore Balance',
    'Training Grounds', 'Zirda, the Dawnwaker', 'Nomadic Elf', 'Blossoming Tortoise', 'Shadowblood Ridge', 'Surrounded by Orcs', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Colossal Dreadmaw', 'Swiftfoot Boots']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const card of cards.values()) {
      const saddle = /^Saddle (\d+)/m.exec(card.oracle_text ?? '')
      if (saddle) card.keywordValues = { Saddle: Number(saddle[1]) }
    }
    cards.get('Arcanum Wings').keywordCosts = { 'Aura Swap': { generic: 2, blue: 1 } }
  })
  const table = (third = false) => {
    const game = familyTable(cards) as any
    if (third) game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] })
    for (const seat of game.seats) for (let n = 0; n < 10; n += 1) game.put(seat.id, 'Forest', `lib${seat.id}-${n}`, 'mainDeck')
    const keyword = (id: string, ability: string, target?: string, riders?: string[], seatId = 1) => {
      game.mana()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const result: any = (activateKeywordAbility as any)(game.seats, game.state, seatId, id, ability, target, getBattlefieldTriggeredAbilities, riders)
      expect(result.ok, result.error).toBe(true)
    }
    const saddle = (mount: string, ...riders: string[]) => { keyword(mount, 'saddle', undefined, riders); game.drain() }
    const armies = () => game.seats[0].battlefieldCards.filter((card: any) => /Army/.test(card.type_line ?? ''))
    return { ...game, keyword, saddle, armies }
  }

  describe('1. a Mount that left: the creatures that saddled it are last known information (608.2h)', () => {
    it('Calamity destroyed in response: both copies are still made', () => {
      const game = table()
      game.put(1, 'Calamity, Galloping Inferno', 'calamity'); game.put(1, 'Grizzly Bears', 'bears')
      game.saddle('calamity', 'bears')
      game.attack('calamity')
      expect(game.stacked('calamity')).toBe(1)
      game.kill('calamity')
      game.drain()
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(2)
    })
    it('The Gitrog dies in the combat it tramples over in: the sacrifice is still offered', () => {
      const game = table()
      game.put(1, 'The Gitrog, Ravenous Ride', 'gitrog'); game.put(1, 'Hill Giant', 'rider')
      game.put(2, 'Colossal Dreadmaw', 'wall').damageMarked = 4
      game.saddle('gitrog', 'rider')
      game.attack('gitrog'); game.drain()
      runTo(game, 'declareBlockers'); block(game, 'wall', 'gitrog'); finishBlocks(game)
      game.dealCombatDamage()
      expect(game.seatOf('gitrog')).toBeUndefined()
      expect(game.stacked('gitrog')).toBe(1)
      game.resolve()
      expect(game.offered()).toContain('rider')
    })
    it('Fortune died before end of combat: the saddler is still exiled and returned', () => {
      const game = table()
      game.put(1, 'Fortune, Loyal Steed', 'fortune'); game.put(1, 'Grizzly Bears', 'rider')
      game.saddle('fortune', 'rider')
      game.attack('fortune'); game.drain()
      game.kill('fortune'); game.drain()
      game.runTo('endCombat')
      if (game.state.stack.length && !game.choice()) game.resolve()
      expect(game.offered()).toContain('rider')
    })
  })

  it('2. a creature that left and came back did not saddle the Mount (400.7): Calamity copies nothing', () => {
    const game = table()
    game.put(1, 'Calamity, Galloping Inferno', 'calamity'); game.put(1, 'Grizzly Bears', 'bears')
    game.saddle('calamity', 'bears')
    blinkPermanentForTest(game, 'bears'); game.drain()
    game.attack('calamity'); game.drain()
    expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(0)
  })

  it('3. Spiny Starfish killed with its end step trigger on the stack: the tokens are still created (603.4, 608.2h)', () => {
    const game = table()
    game.put(1, 'Spiny Starfish', 'starfish')
    game.act('starfish'); game.kill('starfish')
    game.runTo('endStep')
    expect(game.stacked('starfish')).toBe(1)
    game.kill('starfish')
    expect(game.seatOf('starfish')).toBeUndefined()
    game.drain()
    expect(game.tokens(1, 'Starfish')).toHaveLength(1)
  })

  describe('4. cost reductions of activated abilities count for mana abilities (605.1a)', () => {
    const prism = (others: string[], colorless: number) => {
      const game = table()
      game.put(1, 'Celestial Prism', 'prism')
      for (const [index, name] of others.entries()) game.put(1, name, `other-${index}`).attachedToCardId = name === 'Power Artifact' ? 'prism' : undefined
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless }
      const tap = () => (activateLandAbility as any)(game.seats, game.state, 1, 'prism', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'red')
      return { tap }
    }
    it('Power Artifact: Celestial Prism for one mana (its minimum)', () => {
      const result = prism(['Power Artifact'], 1).tap()
      expect(result.ok, result.error).toBe(true)
      expect(prism(['Power Artifact'], 0).tap().ok).toBe(false)
    })
    it('Zirda ("abilities you activate that aren\'t mana abilities"): the full {2}', () => {
      expect(prism(['Zirda, the Dawnwaker'], 1).tap().ok).toBe(false)
      expect(prism(['Zirda, the Dawnwaker'], 2).tap().ok).toBe(true)
    })
    it('a filter land: the option the player is offered has the reduced cost, and is paid so (Blossoming Tortoise; not Zirda)', () => {
      const ridge = (other: string) => {
        const game = table()
        const land = game.put(1, 'Shadowblood Ridge', 'ridge'); land.landRulesDefinition = getCardLandRulesDefinition(land); game.put(1, other, 'other')
        refreshBattlefieldRuleEffects(game.seats, game.state)
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
        return { option: (getLandManaAbilityOptionsForGame(game.find('ridge'), game.seats, game.state) as any[])[0],
          tapped: (tapBasicLandForMana as any)(game.seats, game.state, 1, 'ridge') }
      }
      const reduced = ridge('Blossoming Tortoise')
      expect(reduced.option.manaCost).toBeUndefined()
      expect(reduced.tapped.ok, reduced.tapped.error).toBe(true)
      const full = ridge('Zirda, the Dawnwaker')
      expect(full.option.manaCost).toEqual({ generic: 1 })
      expect(full.tapped.ok).toBe(false)
    })
    it('Training Grounds: the mana ability of a creature, {1}{G} for {G}', () => {
      const game = table()
      game.put(1, 'Nomadic Elf', 'elf'); game.put(1, 'Training Grounds', 'tg')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const result = (activateLandAbility as any)(game.seats, game.state, 1, 'elf', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'red')
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, red: 1 })
    })
  })

  describe('5. Aura swap (702.65)', () => {
    const swap = (held: string) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Arcanum Wings', 'wings').attachedToCardId = 'bears'; game.put(1, held, 'held', 'handCards')
      game.keyword('wings', 'auraSwap', 'held')
      return game
    }
    it('an Aura that can enchant it: exchanged', () => {
      const game = swap('Pacifism')
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('wings')
      expect(game.find('held').attachedToCardId).toBe('bears')
    })
    it('an Aura that cannot enchant that creature: no exchange (702.65b)', () => {
      const game = swap('Wild Growth')
      game.drain(); performStateBasedActions(game.seats, game.state)
      expect(game.zone(1, 'handCards')).toContain('held')
      expect(game.seatOf('wings')).toBe(1)
    })
    it('the Aura left and came back in response: another object, no exchange (400.7)', () => {
      const game = swap('Pacifism')
      const wings = game.find('wings'); wings.battlefieldExits = (wings.battlefieldExits ?? 0) + 1
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('held')
      expect(game.seatOf('wings')).toBe(1)
    })
  })

  describe('6. amass', () => {
    it('the counters go through counter replacements (614.1a): Hardened Scales, three', () => {
      const game = table()
      game.put(1, 'Hardened Scales', 'scales')
      game.run('Widespread Brutality')
      expect(game.armies()[0]?.plusOneCounters).toBe(3)
    })
    it('two Armies created (Parallel Lives): the one that got the counters deals the damage', () => {
      const game = table()
      game.put(1, 'Parallel Lives', 'lives'); game.put(2, 'Colossal Dreadmaw', 'dreadmaw')
      game.run('Widespread Brutality')
      expect(game.find('dreadmaw').damageMarked).toBe(2)
    })
    it('"the amassed Army\'s power" is that of the Army the counters went on: Surrounded by Orcs with Hardened Scales mills four', () => {
      const game = table()
      game.put(1, 'Hardened Scales', 'scales')
      game.run('Surrounded by Orcs', { targetSeatId: 2 })
      expect(game.zone(2, 'graveyardCards')).toHaveLength(4)
    })
    it('a changeling you control is an Army (702.73a): it gets the counters, no token is created', () => {
      const game = table()
      game.put(1, 'Woodland Changeling', 'changeling')
      game.run('Widespread Brutality')
      expect(game.armies()).toHaveLength(0)
      expect(game.find('changeling')?.plusOneCounters).toBe(2)
    })
  })

  it('7. Inalla: a nontoken Kindred Wizard permanent that is not a creature triggers eminence', () => {
    const game = table()
    game.seats[0].commanderCard = { ...cards.get('Inalla, Archmage Ritualist'), id: 'inalla', ownerSeatId: 1 }
    game.enter('Swiftfoot Boots', 'boots')
    expect(game.stacked('inalla')).toBe(0)
    game.enter("Diviner's Wand", 'wand')
    expect(game.stacked('inalla')).toBe(1)
    game.drain(['pay'])
    expect(game.tokens(1, "Diviner's Wand")).toHaveLength(1)
  })

  it('8. Goblin Game: half of a negative life total is no life loss (107.1b), and the spell resolves', () => {
    const game = table()
    game.seats[1].lifeTotal = 3
    game.run('Goblin Game', {}, {}, ['10', '6'])
    expect(game.seats[1].lifeTotal).toBe(-3)
  })

  describe('9. choices in turn order from the active player (101.4)', () => {
    it('Dr. Eggman of seat 2, three players: seat 3 faces the villainous choice first', () => {
      const game = table(true)
      game.put(2, 'Dr. Eggman', 'eggman')
      game.step('postcombatMain', 2); game.resolve()
      expect(game.choice()?.chooserSeatId).toBe(3)
    })
    it('Restore Balance cast by seat 2 on its turn: seat 2 chooses its lands first', () => {
      const game = table(true)
      for (const id of ['a', 'b']) { game.put(1, 'Forest', `1${id}`); game.put(2, 'Forest', `2${id}`) }
      game.put(3, 'Forest', '3a')
      game.put(2, 'Restore Balance', 'rb', 'handCards')
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      game.keyword('rb', 'suspend', undefined, undefined, 2)
      const suspended = game.seats[1].exileCards.find((card: any) => card.id === 'rb'); suspended.timeCounters = 1
      const settle = () => { for (let guard = 0; guard < 9 && game.state.stack.length && !game.choice(); guard += 1) game.resolve() }
      game.state.turnNumber += 1; game.step('untap', 2); settle()
      const cast: any = castSpell(game.seats, game.state, 2, 'rb', getCardSpellDefinition(suspended), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      settle()
      expect(game.choice()?.chooserSeatId).toBe(2)
    })
    it('a set that names its own start keeps it ("starting with you")', () => {
      const game = table(true)
      const ctx = { seats: game.seats, turnState: { ...game.state, activeSeatId: 2 }, bindings: {}, stackObject: { controllerSeatId: 3 } }
      const order = (players: any) => resolvePlayers(ctx, setInTurnOrder(players)).map((seat: any) => seat.id)
      expect(order('all')).toEqual([2, 3, 1])
      expect(order('opponents')).toEqual([2, 1])
      expect(order({ set: 'all', startingWith: 'you' })).toEqual([3, 1, 2])
    })
  })
})

describe("rv46-p2-review", () => {
  const tapBasicLandForMana = __imp_1_tapBasicLandForMana
  // RV46, packet 2: the causes found in the review of round 46's second packet, each with controls where a fix could go too far.

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Vincent's Limit Break", 'Supernatural Stamina', 'Hill Giant', 'Grizzly Bears', 'Murder', 'Lightning Bolt', 'Reanimate', "Virtus's Maneuver", 'Quarum Trench Gnomes', 'Plains', 'Island', 'Godless Shrine',
    'Infernal Darkness', 'Contamination', 'Deep Water', 'Reality Twist', 'Ritual of Subdual', 'Temple of the False God', 'Taigam, Ojutai Master', 'Shock', 'Swords to Plowshares', 'Cloudshift', 'Plague of Vermin', 'Phyrexian Unlife', 'Platinum Emperion',
    'Patron of the Orochi', 'Sakura-Tribe Elder', 'Cackling Counterpart', 'Observed Stasis', 'Serra Angel', 'Frogify', 'Tetsuo Umezawa', 'Hopeful Eidolon',
    'Rest in Peace', 'Reassembling Skeleton', "Pain's Reward", 'Elder Deep-Fiend', 'Essence Scatter', 'Murderous Betrayal']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => familyTable(cards) as any
  const cast = (game: any, seat: number, name: string, id: string, targets: any = {}, choices: any = {}) => {
    game.mana(); const result = game.castRaw(seat, name, id, targets, choices); expect(result.ok, result.error).toBe(true); game.trigger(result.events ?? [])
  }
  const where = (game: any, id: string) => game.seats.flatMap((seat: any) => ['handCards', 'battlefieldCards', 'graveyardCards', 'exileCards', 'mainDeck']
    .filter((zone) => (seat[zone] ?? []).some((card: any) => card.id === id)).map((zone) => `${seat.id}:${zone}`)).join()
  const land = (game: any, seatId: number, name: string, id: string) => { const card = game.put(seatId, name, id); card.landRulesDefinition = getCardLandRulesDefinition(card) }
  const tap = (game: any, seatId: number, id: string, color?: string) => {
    const seat = game.seats[seatId - 1]; seat.manaCounters = { ...EMPTY }; game.state.prioritySeatId = seatId
    const result: any = tapBasicLandForMana(game.seats, game.state, seatId, id, color); expect(result.ok, result.error).toBe(true)
    return Object.fromEntries(Object.entries(seat.manaCounters).filter(([, amount]) => (amount as number) > 0))
  }
  const temple = (game: any, seatId: number) => { land(game, seatId, 'Temple of the False God', 'temple'); for (const index of [1, 2, 3, 4]) land(game, seatId, 'Island', `island-${index}`) }
  const vincent = (game: any, id: string) => game.run("Vincent's Limit Break", {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: id } } })
  const offer = (game: any, sourceZone: string, offeringSacrificeCardId: string) => castSpell(game.seats, game.state, 1, 'patron', getCardSpellDefinition(cards.get('Patron of the Orochi')), {},
    getBattlefieldTriggeredAbilities, { sourceZone, offeringSacrificeCardId } as any) as any

  describe('RV46 packet 2', () => {
    it("Vincent's Limit Break: the creature destroyed by Murder returns", () => {
      const game = table(); game.put(1, 'Hill Giant', 'giant'); vincent(game, 'giant')
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'giant' }); game.drain()
      expect(where(game, 'giant')).toBe('1:battlefieldCards')
    })
    it('Supernatural Stamina and Murder', () => {
      const game = table(); game.put(1, 'Hill Giant', 'giant'); game.run('Supernatural Stamina', { targetCardId: 'giant' })
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'giant' }); game.drain()
      expect(where(game, 'giant')).toBe('1:battlefieldCards')
    })
    it("Virtus's Maneuver: an opponent chosen as a friend returns their creature card", () => {
      const game = table(); game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      cast(game, 1, "Virtus's Maneuver", 'maneuver'); game.drain(['no', 'yes'])
      expect(where(game, 'giant')).toBe('2:handCards')
    })
    it("Vincent's Limit Break: a card reanimated and dead again before the trigger resolves is a new object (400.7)", () => {
      const game = table(); game.put(1, 'Hill Giant', 'giant'); vincent(game, 'giant')
      cast(game, 2, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }); game.resolve(); expect(game.state.stack).toHaveLength(1)
      cast(game, 1, 'Reanimate', 'reanimate', { targetCardId: 'giant' }, { ignoreTiming: true }); game.resolve(); expect(where(game, 'giant')).toBe('1:battlefieldCards')
      cast(game, 2, 'Lightning Bolt', 'bolt2', { targetCardId: 'giant' }); game.resolve(); expect(where(game, 'giant')).toBe('1:graveyardCards')
      game.drain()
      expect(where(game, 'giant')).toBe('1:graveyardCards')
    })
    it('a Plains marked by Quarum Trench Gnomes under Infernal Darkness makes {B}', () => {
      const game = table(); land(game, 2, 'Plains', 'plains'); game.put(1, 'Quarum Trench Gnomes', 'gnomes'); game.act('gnomes', { targetCardId: 'plains' }); game.put(1, 'Infernal Darkness', 'dark')
      expect(tap(game, 2, 'plains')).toEqual({ black: 1 })
    })
    it('a marked Godless Shrine tapped for {B} under Ritual of Subdual makes {C}', () => {
      const game = table(); land(game, 2, 'Godless Shrine', 'shrine'); game.put(1, 'Quarum Trench Gnomes', 'gnomes'); game.act('gnomes', { targetCardId: 'shrine' }); game.put(1, 'Ritual of Subdual', 'ritual')
      expect(tap(game, 2, 'shrine', 'colorless')).toEqual({ colorless: 1 })
    })
    it('Contamination with Infernal Darkness: one {B}, in either order', () => {
      const game = table(); temple(game, 2); game.put(1, 'Contamination', 'contamination'); game.put(1, 'Infernal Darkness', 'dark')
      expect(tap(game, 2, 'temple')).toEqual({ black: 1 })
    })
    it("an opponent's Contamination with your Deep Water: one mana, in either order", () => {
      const game = table(); temple(game, 1); game.put(2, 'Contamination', 'contamination'); game.put(1, 'Deep Water', 'deep'); game.act('deep')
      const temple2 = game.find('temple'); const made = ['blue', 'black'].map((color) => { temple2.rotation = 0; return tap(game, 1, 'temple', color) })
      expect(made).toEqual([{ blue: 1 }, { black: 1 }])
    })
    it('Reality Twist: a Plains Swamp can make {G} (the Swamp part) as well as {R}', () => {
      const game = table(); land(game, 1, 'Godless Shrine', 'shrine'); game.put(1, 'Reality Twist', 'twist')
      expect(tap(game, 1, 'shrine', 'green')).toEqual({ green: 1 })
    })
    it('Taigam has left when its trigger resolves: it attacked (last known information), the spell gains rebound', () => {
      const game = table(); game.put(1, 'Taigam, Ojutai Master', 'taigam'); game.attack('taigam')
      cast(game, 1, 'Shock', 'shock', { targetSeatId: 2 }); expect(game.stacked('taigam')).toBe(1)
      cast(game, 2, 'Swords to Plowshares', 'swords', { targetCardId: 'taigam' }); game.drain()
      expect(where(game, 'shock')).toBe('1:exileCards')
    })
    it('Taigam flickered after it attacked is a new object that did not attack: no rebound', () => {
      const game = table(); game.put(1, 'Taigam, Ojutai Master', 'taigam'); game.attack('taigam')
      cast(game, 1, 'Cloudshift', 'cloudshift', { targetCardId: 'taigam' }); game.drain(); expect(game.find('taigam')).toBeTruthy()
      cast(game, 1, 'Shock', 'shock', { targetSeatId: 2 }); game.drain()
      expect(where(game, 'shock')).toBe('1:graveyardCards')
    })
    it('Plague of Vermin with a player at negative life (Phyrexian Unlife) resolves: that player pays nothing', () => {
      const game = table(); game.put(1, 'Phyrexian Unlife', 'unlife'); game.seats[0].lifeTotal = -2
      cast(game, 1, 'Plague of Vermin', 'vermin'); game.drain(['0'])
      expect([game.state.stack.length, game.seats[0].lifeTotal]).toEqual([0, -2])
    })
    it("Plague of Vermin: a player whose life total can't change can't pay life: no Rats", () => {
      const game = table(); game.put(2, 'Platinum Emperion', 'emperion')
      cast(game, 1, 'Plague of Vermin', 'vermin'); game.resolve(); game.answer(1, { value: '0', number: 0 })
      if (game.choice()?.chooserSeatId === 2) game.answer(2, { value: '5', number: 5 })
      for (let guard = 0; guard < 4 && game.choice(); guard += 1) game.answer(game.choice().chooserSeatId, { value: '0', number: 0 })
      expect([game.seats[1].lifeTotal, game.tokens(2, 'Rat').length]).toEqual([20, 0])
    })
    it("Infernal Darkness: its controller can't pay life (Platinum Emperion): it is sacrificed", () => {
      const game = table(); game.put(1, 'Infernal Darkness', 'dark'); game.put(1, 'Platinum Emperion', 'emperion')
      game.trigger([{ type: 'upkeep-begins', cardId: 'dark', seatId: 1 }]); game.resolve()
      if (game.choice()) game.answer(1, { value: 'pay' })
      expect(game.find('dark')).toBeUndefined()
    })
    it('a Patron is cast with Offering from the command zone', () => {
      const game = table(); game.put(1, 'Sakura-Tribe Elder', 'elder'); game.state.activeSeatId = 2
      const card = game.put(1, 'Patron of the Orochi', 'patron', 'handCards'); game.seats[0].handCards = []; game.seats[0].commanderCard = card
      game.mana(); game.state.prioritySeatId = 1
      const result = offer(game, 'commander', 'elder'); expect([result.ok, result.error]).toEqual([true, undefined])
    })
    it('a sacrificed token copy has the copied mana cost for Offering ({1}{G} off {6}{G}{G})', () => {
      const game = table(); game.put(1, 'Sakura-Tribe Elder', 'elder'); game.run('Cackling Counterpart', { targetCardId: 'elder' })
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken); expect(token.mana_cost).toBe('{1}{G}')
      game.put(1, 'Patron of the Orochi', 'patron', 'handCards'); game.state.prioritySeatId = 1; game.seats[0].manaCounters = { ...EMPTY, green: 1, colorless: 5 }
      const result = offer(game, 'hand', token.id); expect([result.ok, result.error]).toEqual([true, undefined])
    })
    it("Observed Stasis: a later 'loses all abilities' (Frogify) doesn't end its can't block", () => {
      const game = table(); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'giant')
      cast(game, 1, 'Observed Stasis', 'stasis', { targetCardId: 'angel' }); game.drain(); cast(game, 1, 'Frogify', 'frogify', { targetCardId: 'angel' }); game.drain()
      game.attack('giant'); game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'angel', 'giant') as any).ok).toBe(false)
    })
    it('Observed Stasis: the enchanted creature dies in response to the trigger: its last controller is still counted', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      game.attackAs(2, 'bears', 'giant'); cast(game, 1, 'Observed Stasis', 'stasis', { targetCardId: 'giant' }); game.resolve()
      const hand = game.zone(1, 'handCards').length
      cast(game, 2, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }); game.drain(); expect(game.find('giant')).toBeUndefined()
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
    })
    it('Tetsuo Umezawa: a creature spell cast bestowed is an Aura spell and can not target it', () => {
      const game = table(); game.put(2, 'Tetsuo Umezawa', 'tetsuo'); game.mana()
      expect(game.cast('Hopeful Eidolon', { targetCardId: 'tetsuo' }, { bestow: true }).ok).toBe(false)
      // Cast as a creature spell it has no target, and another creature can be enchanted.
      game.put(2, 'Hill Giant', 'giant'); expect(game.cast('Hopeful Eidolon', { targetCardId: 'giant' }, { bestow: true }).ok).toBe(true)
    })
    it('a bestowed spell is no creature spell for "counter target creature spell"; cast normally it is one', () => {
      for (const bestow of [true, false]) {
        const game = table(); game.put(2, 'Hill Giant', 'giant')
        cast(game, 1, 'Hopeful Eidolon', 'eidolon', bestow ? { targetCardId: 'giant' } : {}, bestow ? { bestow } : {}); game.mana(); game.state.prioritySeatId = 2
        expect(game.castRaw(2, 'Essence Scatter', 'scatter', { stackObjectId: game.state.stack[0].id }).ok).toBe(!bestow)
      }
    })
    it('a commander with bestow is cast bestowed from the command zone', () => {
      const game = table(); game.put(1, 'Hill Giant', 'giant'); const card = game.put(1, 'Hopeful Eidolon', 'eidolon', 'handCards'); game.seats[0].handCards = []; game.seats[0].commanderCard = card
      game.mana(); const result: any = castSpell(game.seats, game.state, 1, 'eidolon', getCardSpellDefinition(cards.get('Hopeful Eidolon')), { targetCardId: 'giant' },
        getBattlefieldTriggeredAbilities, { sourceZone: 'commander', bestow: true } as any)
      expect([result.ok, result.error]).toEqual([true, undefined]); game.drain(); expect(game.find('eidolon')?.attachedToCardId).toBe('giant')
    })
    it('a creature exiled instead of dying is not returned', () => {
      const game = table(); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Rest in Peace', 'peace'); vincent(game, 'giant')
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'giant' }); game.drain()
      expect(where(game, 'giant')).toBe('1:exileCards')
    })
    it('an ability activated from the graveyard returns its card, but not one that left the graveyard and came back (400.7)', () => {
      for (const left of [false, true]) {
        const game = table(); const card = game.put(1, 'Reassembling Skeleton', 'skeleton', 'graveyardCards'); game.mana()
        const result = game.activate('skeleton'); expect(result.ok, result.error).toBe(true)
        if (left) {
          game.seats[0].graveyardCards = []; game.seats[0].handCards.push(card); game.trigger([])
          game.seats[0].handCards = []; game.seats[0].graveyardCards.push(card); game.trigger([{ type: 'card-discarded', cardId: 'skeleton', seatId: 1 }])
        }
        game.drain(); expect(where(game, 'skeleton')).toBe(left ? '1:graveyardCards' : '1:battlefieldCards')
      }
    })
    it('the mana options of a land list each outcome of several replacements once; one replacement keeps the options', () => {
      const game = table(); temple(game, 1); game.put(2, 'Contamination', 'contamination')
      const options = () => getLandManaAbilityOptionsForGame(game.find('temple'), game.seats, game.state).map((option: any) => option.colors)
      expect(options()).toEqual([['black']]); game.put(1, 'Deep Water', 'deep'); game.act('deep'); expect(options()).toEqual([['black'], ['blue']])
    })
    it('a bid of 999 stands: nobody is asked to top it', () => {
      const game = table(); for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      game.seats[0].lifeTotal = 2000; const hand = game.zone(1, 'handCards').length
      cast(game, 1, "Pain's Reward", 'reward'); game.resolve(); game.answer(1, { value: '999', number: 999 })
      expect([game.choice() ?? null, game.state.stack.length, game.seats[0].lifeTotal, game.zone(1, 'handCards').length - hand]).toEqual([null, 0, 1001, 4])
    })
    it("a 'pay life' activation cost can't be paid by a player whose life total can't change", () => {
      for (const locked of [false, true]) {
        const game = table(); game.put(1, 'Murderous Betrayal', 'betrayal'); game.put(2, 'Hill Giant', 'giant'); if (locked) game.put(1, 'Platinum Emperion', 'emperion')
        game.mana(); expect(game.activate('betrayal', { targetCardId: 'giant' }).ok).toBe(!locked)
      }
    })
    it('Emerge: a sacrificed token copy has its mana value', () => {
      const game = table(); game.put(1, 'Sakura-Tribe Elder', 'elder'); game.run('Cackling Counterpart', { targetCardId: 'elder' })
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken); game.put(1, 'Elder Deep-Fiend', 'fiend', 'handCards'); game.state.prioritySeatId = 1
      // Emerge {5}{U}{U} less 2.
      game.seats[0].manaCounters = { ...EMPTY, blue: 2, colorless: 3 }
      const result: any = castSpell(game.seats, game.state, 1, 'fiend', getCardSpellDefinition(cards.get('Elder Deep-Fiend')), {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'hand', emerge: true, emergeSacrificeCardId: token.id, ignoreTiming: true } as any)
      expect([result.ok, result.error]).toEqual([true, undefined])
    })
  })
})

describe("rv46-p3-review", () => {
  const tapBasicLandForMana = __imp_1_tapBasicLandForMana
  // RV46S, packet 3: the review's findings on round 46's second half, each with a control where the fix could go too far.

  const NAMES = ['Mathemagics', 'Meteor Shower', 'Blazing Shoal', 'Dual Strike', 'Shivan Dragon', 'Dream Thief', 'Fang-Druid Summoner', 'Dryad Arbor', 'Delver of Secrets // Insectile Aberration',
    'Hill Giant', 'Grizzly Bears', 'Overabundance', 'Crystal Vein', 'Resurgent Belief', 'Courser of Kruphix', 'Pacifism', 'Copy Enchantment', 'Glorious Anthem', 'Talent of the Telepath',
    'Bonecrusher Giant // Stomp', 'Ellyn Harbreeze, Busybody', 'Double Major', 'Island',
    'Pollen Remedy', 'Lightning Bolt', 'Basal Thrull', 'Badgermole Cub', 'Eerie Interlude', 'Semester\'s End', 'Clone', 'Berg Strider', 'Raise the Alarm', 'Muse Vortex']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const handSize = (game: any) => game.seats[0].handCards.length

  // Suspend Resurgent Belief, take off its two counters and cast it free.
  const castBelief = (game: any) => {
    game.put(1, 'Resurgent Belief', 'belief', 'handCards')
    game.state.prioritySeatId = 1
    expect(activateKeywordAbility(game.seats, game.state, 1, 'belief', 'suspend').ok).toBe(true)
    for (let index = 0; index < 2; index += 1) {
      game.state.turnNumber += 1
      game.step('untap')
      for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
    }
    const card = game.seats[0].exileCards.find((entry: any) => entry.id === 'belief')
    const cast: any = castSpell(game.seats, game.state, 1, 'belief', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
  }

  describe('RV46S packet 3', () => {
    it('1 Mathemagics with X = 7 (128 cards) resolves', () => {
      const game: any = familyTable(cards)
      expect(game.cast('Mathemagics', { targetSeatId: 2 }, { xValue: 7 }).ok).toBe(true)
      const resolved: any = resolveTopOfStack(game.seats, game.state)
      expect(resolved.ok, resolved.error).toBe(true)
    })
    it('1 a draw of more cards than the library holds draws them all and loses the game; a smaller one draws its number', () => {
      const game: any = familyTable(cards)
      game.seats[1].mainDeck = game.seats[1].mainDeck.slice(0, 1)
      game.put(2, 'Island', 'one', 'mainDeck'); game.put(2, 'Island', 'two', 'mainDeck')
      const library = game.seats[1].mainDeck.length
      const before = game.seats[1].handCards.length
      const resolvedHand = () => game.seats[1].handCards.length - before
      expect(game.cast('Mathemagics', { targetSeatId: 2 }, { xValue: 7 }).ok).toBe(true)
      resolveTopOfStack(game.seats, game.state)
      expect(game.seats[1].isEliminated === true || resolvedHand() === library).toBe(true)
      expect(game.seats[1].isEliminated === true || game.seats[1].pendingLossReason === 'draw').toBe(true)
      expect(cappedDrawCount({ mainDeck: Array(150) }, 128)).toBe(128)
      expect(cappedDrawCount({ mainDeck: Array(99) }, 2 ** 20)).toBe(100)
      expect(cappedDrawCount({ mainDeck: Array(150) }, 2 ** 20)).toBe(151)
      expect(cappedDrawCount({ mainDeck: [] }, -3)).toBe(0)
      expect(cappedDrawCount({ mainDeck: [] }, 1.5)).toBeNull()
    })

    it('2 Meteor Shower from the browser with two targets: the X the client fills in from the shares is accepted', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      const card = game.put(1, 'Meteor Shower', 'meteor', 'handCards')
      const amount = (getCardSpellSummary(card, game.seats, game.state, 1) as any).targetDivideAmount
      expect(amount).toEqual({ x: true, plus: 1 })
      expect(divideAmountText(amount)).toBe('X plus 1')
      const divisions = [2, 1]
      const xValue = dividedX(amount, divisions)
      expect(xValue).toBe(2)
      const cast = browserCast(game, 1, 'meteor', 'hand', { targetCardIds: ['bears'], targetSeatIds: [2], divisions, xValue })
      expect(cast.ok, cast.error).toBe(true)
    })
    it('2 Pollen Remedy from the browser: 3 in all, or 6 when it was kicked, not a total of the player\'s own', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island')
      const card = game.put(1, 'Pollen Remedy', 'pollen', 'handCards')
      const amount = (getCardSpellSummary(card, game.seats, game.state, 1) as any).targetDivideAmount
      expect([...amount.oneOf].sort()).toEqual([3, 6])
      expect(divideAmountText(amount)).toContain('6')
      expect(dividedX(amount, [3, 3])).toBeUndefined()
      const targets = { targetCardIds: ['bears'], targetSeatIds: [1] }
      expect(browserCast(game, 1, 'pollen', 'hand', { ...targets, divisions: [3, 3] }).ok).toBe(false)
      const kicked = browserCast(game, 1, 'pollen', 'hand', { ...targets, divisions: [3, 3], costs: { optional: ['kicker'], payments: [{ cardIds: ['island'] }] } })
      expect(kicked.ok, kicked.error).toBe(true)
    })

    it('3 Blazing Shoal cast for its alternative cost has X (mana value 8 with Shivan Dragon exiled): Dual Strike does not copy it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.run('Dual Strike')
      game.run('Blazing Shoal', { targetCardId: 'bears' }, { costs: { alternative: 0, payments: [{ cardIds: ['dragon'] }] } })
      expect(game.view(game.find('bears')).power).toBe(8)
    })
    it('3 Blazing Shoal for its alternative cost: X on the stack, no mana; for mana, X is paid', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.put(1, 'Blazing Shoal', 'shoal', 'handCards')
      const shoal = (choices: any) => castSpell(game.seats, game.state, 1, 'shoal', getCardSpellDefinition(cards.get('Blazing Shoal')), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, choices) as any
      game.seats[0].manaCounters = { ...none }
      game.state.prioritySeatId = 1
      const cast = shoal({ costs: { alternative: 0, payments: [{ cardIds: ['dragon'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(cast.stackObject.cardSnapshot.spellXValue).toBe(6)
      expect(game.seats[0].manaCounters).toEqual(none)
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(8)
      // For mana: a Shoal with X = 2 costs {X}{R}{R}.
      const paid: any = familyTable(cards)
      paid.put(1, 'Grizzly Bears', 'bears')
      paid.seats[0].manaCounters = { ...none }

      const result = paid.cast('Blazing Shoal', { targetCardId: 'bears' }, { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      expect(Object.values(paid.seats[0].manaCounters as Record<string, number>).reduce((sum, amount) => sum + amount, 0)).toBe(6 * 20 - 4)
      paid.drain()
      expect(paid.view(paid.find('bears')).power).toBe(4)
    })

    it('4a Dream Thief returned to hand and cast again the same turn: its first cast is another blue spell', () => {
      const game: any = familyTable(cards)
      game.run('Dream Thief')
      const card = game.find('Dream Thief-spell')
      game.seats[0].battlefieldCards = []
      card.battlefieldExits = (card.battlefieldExits ?? 0) + 1
      game.seats[0].handCards.push(card)
      game.mana(); game.state.prioritySeatId = 1
      const again: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities)
      expect(again.ok, again.error).toBe(true)
      const before = handSize(game)
      game.drain()
      expect(handSize(game)).toBe(before + 1)
    })
    it('4b Dream Thief flickered: the spell it was is not this object (400.7)', () => {
      const game: any = familyTable(cards)
      game.run('Dream Thief')
      const before = handSize(game)
      blinkPermanentForTest(game, 'Dream Thief-spell')
      game.drain()
      expect(handSize(game)).toBe(before + 1)
    })

    it('4 Dream Thief: its own cast is not another blue spell, also when it died before the trigger resolved', () => {
      const game: any = familyTable(cards)
      const before = handSize(game)
      game.run('Dream Thief')
      expect(handSize(game)).toBe(before)
      const died: any = familyTable(cards)
      const cast = died.cast('Dream Thief')
      died.trigger(cast.events ?? [])
      died.resolve()
      died.kill('Dream Thief-spell')
      const hand = handSize(died)
      died.drain()
      expect(handSize(died)).toBe(hand)
    })

    it('5 the abilities of the face that is up count; reminder text and lost abilities do not', () => {
      const delver = cards.get('Delver of Secrets // Insectile Aberration')
      const faces = { oracle_text: '', card_faces: [{ oracle_text: 'Flip it.' }, { oracle_text: '' }] }
      expect(hasPrintedAbilities(delver, { typeLine: delver.type_line })).toBe(true)
      expect([hasPrintedAbilities(faces, {}), hasPrintedAbilities({ ...faces, isTransformed: true }, {}), hasPrintedAbilities(faces, { abilitiesRemoved: true })]).toEqual([true, false, false])
      expect(hasPrintedAbilities({ oracle_text: '(Reminder.)', type_line: 'Creature — Bear' }, {})).toBe(false)
      expect(hasPrintedAbilities({ oracle_text: '', type_line: 'Creature — Forest Bear' }, {})).toBe(false)
    })
    it('5a Fang-Druid Summoner: a double-faced card with abilities is not a card with no abilities (graveyard)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Delver of Secrets // Insectile Aberration', 'delver', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.enter('Fang-Druid Summoner', 'druid'); game.resolve(); game.answer(1, { value: 'yes' })
      expect(game.offered()).toEqual(['giant'])
    })
    it('5b Fang-Druid Summoner: nor in the library; Dryad Arbor has its intrinsic mana ability (305.6)', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = []
      game.put(1, 'Delver of Secrets // Insectile Aberration', 'delver', 'mainDeck')
      game.put(1, 'Dryad Arbor', 'arbor', 'mainDeck')
      game.put(1, 'Hill Giant', 'giant', 'mainDeck')
      game.enter('Fang-Druid Summoner', 'druid'); game.resolve(); game.answer(1, { value: 'yes' })
      expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['giant'])
    })

    it('6 Overabundance: a land tapped and sacrificed for mana (Crystal Vein) adds one more and deals 1 damage', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Overabundance', 'over')
      const vein = game.put(1, 'Crystal Vein', 'vein')
      vein.landRulesDefinition = getCardLandRulesDefinition(vein)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[0].manaCounters = { ...none }
      const tapped: any = tapBasicLandForMana(game.seats, game.state, 1, 'vein', undefined, 1)
      expect(tapped.ok, tapped.error).toBe(true)
      expect(game.find('vein')).toBeUndefined()
      expect([game.seats[0].manaCounters.colorless, game.seats[0].lifeTotal]).toEqual([3, 19])
    })

    it('6 a creature sacrificed for its mana was tapped for mana: Badgermole Cub adds {G} (Basal Thrull)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Badgermole Cub', 'cub')
      game.put(1, 'Basal Thrull', 'thrull')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const result = game.activate('thrull')
      expect(result.ok, result.error).toBe(true)
      expect(game.find('thrull')).toBeUndefined()
      expect([game.seats[0].manaCounters.black, game.seats[0].manaCounters.green]).toEqual([22, 21])
    })

    it('7a Resurgent Belief: an Aura can\'t enchant a creature entering at the same time, it stays in the graveyard', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Courser of Kruphix', 'courser', 'graveyardCards')
      game.put(1, 'Pacifism', 'pacifism', 'graveyardCards')
      castBelief(game)
      expect(game.find('courser')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('pacifism')
    })
    it('7b Resurgent Belief: Copy Enchantment can\'t copy an enchantment entering at the same time (614.12)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Glorious Anthem', 'anthem', 'graveyardCards')
      game.put(1, 'Copy Enchantment', 'copy', 'graveyardCards')
      castBelief(game)
      expect(game.find('copy')?.name).toBe('Copy Enchantment')
    })
    it('7 Resurgent Belief: an Aura enchants a creature, and Copy Enchantment copies an enchantment, that was there before', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Overabundance', 'over')
      game.put(1, 'Courser of Kruphix', 'courser', 'graveyardCards')
      game.put(1, 'Pacifism', 'pacifism', 'graveyardCards')
      game.put(1, 'Copy Enchantment', 'copy', 'graveyardCards')
      castBelief(game)
      expect(game.find('pacifism')?.attachedToCardId).toBe('bears')
      expect(game.find('copy')?.name).toBe('Overabundance')
    })
    it('7 Eerie Interlude: the creatures it returns enter together, so Clone can\'t copy one of them', () => {
      const play = (spell: string, names: string[], other?: string) => {
        const game: any = familyTable(cards)
        for (const name of names) game.put(1, name, name).plusOneCounters = 1
        if (other) game.put(2, other, 'other')
        game.run(spell, { targetCardIds: names })
        expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(names))
        game.runTo('end'); game.drain()
        expect(game.find('Hill Giant')).toBeTruthy()
        return game.find('Clone')?.name ?? 'gone'
      }
      // One delayed trigger each for "exile until the next end step" and for the returns of a `forEach` (Semester's End).
      for (const spell of ['Eerie Interlude', 'Semester\'s End']) for (const names of [['Hill Giant', 'Clone'], ['Clone', 'Hill Giant']]) {
        expect([spell, play(spell, names)]).not.toEqual([spell, 'Hill Giant'])
        expect([spell, play(spell, names, 'Grizzly Bears')]).toEqual([spell, 'Grizzly Bears'])
      }
    })

    it('8 Talent of the Telepath offers an Adventure card whose Adventure is an instant (715.3)', () => {
      const game: any = familyTable(cards)
      game.seats[1].mainDeck = []
      game.put(2, 'Bonecrusher Giant // Stomp', 'giant', 'mainDeck')
      game.cast('Talent of the Telepath', { targetSeatId: 2 })
      game.resolve()
      expect(game.choice()?.decision?.options?.map((option: any) => option.id)).toEqual(['giant'])
    })
    it('8 Muse Vortex offers Stomp (mana value 2) with X = 2, neither the Giant nor a creature card', () => {
      const play = (xValue: number) => {
        const game: any = familyTable(cards)
        game.seats[0].mainDeck = []
        for (const [name, id] of [['Bonecrusher Giant // Stomp', 'giant'], ['Grizzly Bears', 'bears']]) game.put(1, name, id, 'mainDeck')
        expect(game.cast('Muse Vortex', {}, { xValue }).ok).toBe(true)
        game.resolve()
        return game
      }
      const game = play(2)
      expect(game.choice()?.decision?.options?.map((option: any) => option.id)).toEqual(['giant'])
      const offer = game.choice().decision.options[0]
      expect([offer.castTypes, offer.castMaxManaValue]).toEqual([['instant', 'sorcery'], 2])
      expect(play(1).choice() ?? null).toBeNull()
    })

    it('9 Ellyn Harbreeze: a token a copy of a permanent spell became was not created (608.3f)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Ellyn Harbreeze, Busybody', 'ellyn')
      expect(game.cast('Grizzly Bears').ok).toBe(true)
      game.run('Double Major', { stackObjectId: game.state.stack.at(-1).id })
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(1)
      const before = handSize(game)
      game.act('ellyn')
      expect(handSize(game)).toBe(before)
      // Two Soldiers it did create: one of the top two cards.
      game.run('Raise the Alarm')
      game.find('ellyn').rotation = 0
      const then = handSize(game)
      game.act('ellyn')
      expect(handSize(game)).toBe(then + 1)
    })

    it('Berg Strider cast with snow mana, then put onto the battlefield uncast and killed in response: no snow was spent on it (400.7)', () => {
      const play = (again: boolean) => {
        const game: any = familyTable(cards)
        if (!again) game.put(2, 'Hill Giant', 'giant')
        const cast = game.cast('Berg Strider')
        game.state.spellsCastThisTurn.at(-1).manaSpent.snow = 1
        game.state.stack.at(-1).castManaSpent.snow = 1
        game.trigger(cast.events ?? [])
        game.resolve()
        // The first trigger has no target; the giant comes before the second one.
        if (again) { game.drain(); game.put(2, 'Hill Giant', 'giant'); blinkPermanentForTest(game, 'Berg Strider-spell') }
        if (game.choice()) game.answer(1, { value: game.offered()[0] })
        game.kill('Berg Strider-spell')
        game.drain()
        const giant = game.find('giant')
        return giant
      }
      expect(play(false)).toMatchObject({ rotation: 90, doesNotUntapNextTurn: true })
      const again = play(true)
      expect(again.rotation).toBe(90)
      expect(again.doesNotUntapNextTurn).toBeUndefined()
    })
  })
})

describe("rv46s-p1-review", () => {
  const tapBasicLandForMana = __imp_0_tapBasicLandForMana
  // RV46R-P1: the findings of the second review of round 46, packet 1 (docs/batches/2026-12-13-rv46r-p1-second-review.md).

  const NAMES = ['Grudge Keeper', 'Mob Verdict', 'Trap the Trespassers', 'Círdan the Shipwright', "Council's Judgment", 'Hill Giant', 'Grizzly Bears', 'Forest', 'Malik, Grim Manipulator',
    'Rest in Peace', 'Boom Scholar', 'Elvish Refueler', "Kenrith's Transformation", 'Sabotage Strategist', 'Boommobile', 'Raft Security Officer', 'Zirda, the Dawnwaker', 'Colossal Dreadmaw',
    'Thalia, Guardian of Thraben', 'Goblin Electromancer', 'Divination', 'Shock', 'Kefka, Dancing Mad', 'Fire // Ice', 'Tainted Remedy', 'Erebos, God of the Dead', 'Grove of the Burnwillows', 'Magus of the Mirror',
    'Inside Information', 'Everybody Lives!', 'Catalyst Stone', 'Think Twice', 'Fluctuator', 'Striped Riverwinder', 'Kunoros, Hound of Athreos', 'Kopala, Warden of Waves', 'Tocatli Honor Guard', 'Soul Warden',
    'Drivnod, Carnage Dominus', 'Blood Artist', "K'rrik, Son of Yawgmoth", 'Diabolic Edict', 'Satoru Umezawa',
    'Smothering Abomination', 'Barter in Blood', 'Viscera Seer', 'Village Rites', 'Zuran Orb', 'Darksteel Colossus', 'Carrot Cake', 'Esoteric Duplicator', 'Hearthhull, the Worldseed', 'Sanguine Statuette',
    'Nazgûl Battle-Mace', 'It That Betrays', 'Nuka-Cola Vending Machine', 'Bag of Devouring', 'Disturbing Mirth', 'Gingerbrute', "Vault 11: Voter's Dilemma", 'Custodi Squire', 'Call to the Void',
    'Turn // Burn', 'Kulrath Mystic', 'Spell Snare', 'Disdainful Stroke', 'Remand', 'Eternity Vessel', 'Gitaxian Probe', 'Street Wraith', 'Exquisite Blood', 'Torgaar, Famine Incarnate']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) for (let n = 0; n < 10; n += 1) game.put(seat.id, 'Forest', `lib${seat.id}-${n}`, 'mainDeck')
    return game
  }
  const life = (game: any) => game.seats.map((seat: any) => seat.lifeTotal)
  const pool = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const refresh = (game: any) => refreshBattlefieldRuleEffects(game.seats, game.state)
  // Resolve everything; the events of an answered decision queue their triggers (as the table server does).
  const settle = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.choice()); guard += 1) {
      const choice = game.choice()
      if (!choice) { game.resolve(); continue }
      const next = queue.length ? queue.shift() : game.offered()[0]
      const answered = game.answer(choice.chooserSeatId, Array.isArray(next) ? { values: next, cardIds: next } : { value: next })
      if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
    }
  }
  const castAndSettle = (game: any, name: string, answers: any[] = []) => {
    const cast = game.cast(name)
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    settle(game, answers)
  }
  const loseAbilities = (game: any, id: string) => { game.put(1, "Kenrith's Transformation", `kenrith-${id}`).attachedToCardId = id; refresh(game) }

  describe('1. "Whenever players finish voting" (701.38): votes cast with choosePlayer / chooseObjects', () => {
    it('Mob Verdict: Grudge Keeper, the opponent voted for another player', () => {
      const game = table(); game.put(1, 'Grudge Keeper', 'keeper')
      castAndSettle(game, 'Mob Verdict')
      expect(life(game)).toEqual([20, 16]) // 2 damage for the vote, 2 life for Grudge Keeper
    })
    it('Trap the Trespassers: two different creatures voted for', () => {
      const game = table(); game.put(1, 'Grudge Keeper', 'keeper'); game.put(2, 'Hill Giant', 'a'); game.put(2, 'Grizzly Bears', 'b')
      castAndSettle(game, 'Trap the Trespassers', [['a'], ['b']])
      expect(life(game)).toEqual([20, 18])
    })
    it('Círdan the Shipwright: two different players voted for', () => {
      const game = table(); game.put(1, 'Grudge Keeper', 'keeper'); game.enter('Círdan the Shipwright', 'cirdan')
      settle(game, ['1', '2'])
      expect(life(game)).toEqual([20, 18])
    })
    it("Council's Judgment (older, same cause)", () => {
      const game = table(); game.put(1, 'Grudge Keeper', 'keeper'); game.put(2, 'Hill Giant', 'a'); game.put(2, 'Grizzly Bears', 'b')
      castAndSettle(game, "Council's Judgment", [['a'], ['b']])
      expect(life(game)).toEqual([20, 18])
    })
  })

  it('2. Malik with Rest in Peace: a sacrificed creature that is exiled instead was still sacrificed (701.21a)', () => {
    const game = table()
    game.put(1, 'Rest in Peace', 'rip'); game.put(2, 'Hill Giant', 'a'); game.put(2, 'Grizzly Bears', 'b'); refresh(game)
    game.enter('Malik, Grim Manipulator', 'malik')
    settle(game, ['2', ['a'], ['b']])
    expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['a', 'b']))
    expect(game.tokens(1, 'Treasure')).toHaveLength(2)
  })

  describe('1. other votes, and secret choices that are no votes', () => {
    const voted = (run: (game: any) => void) => { const game = table(); game.put(1, 'Grudge Keeper', 'keeper'); run(game); return { game } }
    it("Vault 11: Voter's Dilemma: a player who votes for nothing cast no vote", () => {
      const { game } = voted((probe) => {
        probe.put(2, 'Hill Giant', 'a'); probe.put(2, 'Grizzly Bears', 'b'); probe.run("Vault 11: Voter's Dilemma")
        probe.step('cleanup', 2); probe.step('draw', 1); settle(probe, [[], ['b']])
      })
      expect(game.zone(2, 'graveyardCards')).toContain('b')
      expect(life(game)).toEqual([20, 18])
    })
    it('Custodi Squire', () => {
      const { game } = voted((probe) => {
        probe.put(1, 'Hill Giant', 'a', 'graveyardCards'); probe.put(1, 'Grizzly Bears', 'b', 'graveyardCards')
        probe.enter('Custodi Squire', 'squire'); settle(probe, [['a'], ['b']])
      })
      expect(game.zone(1, 'handCards')).toEqual(['a', 'b'])
      expect(life(game)).toEqual([20, 18])
    })
    it('secret choices that are no votes: Call to the Void', () => {
      const { game } = voted((probe) => { probe.put(1, 'Hill Giant', 'a'); probe.put(2, 'Grizzly Bears', 'b'); castAndSettle(probe, 'Call to the Void', []) })
      expect(life(game)).toEqual([20, 20])
    })
    it('the same vote: nobody loses life', () => {
      const { game } = voted((probe) => { probe.put(2, 'Hill Giant', 'a'); probe.put(2, 'Grizzly Bears', 'b'); castAndSettle(probe, 'Trap the Trespassers', [['a'], ['a']]) })
      expect(life(game)).toEqual([20, 20])
    })
  })

  describe('2. sacrificed permanents that are exiled, or put into a library, instead (701.21a)', () => {
    const withRest = (rest: boolean) => { const game = table(); if (rest) { game.put(1, 'Rest in Peace', 'rip'); refresh(game) } return game }
    const hand = (game: any) => game.zone(1, 'handCards').length
    it.each([[true, 20], [false, 24]])('two creatures sacrificed together: one trigger each; "dies" triggers only without Rest in Peace (%s)', (rest, lifeAfter) => {
      const game = withRest(rest); game.put(1, 'Smothering Abomination', 'abomination'); game.put(1, 'Blood Artist', 'artist')
      for (const [seat, id] of [[1, 'a'], [1, 'b'], [2, 'c'], [2, 'd']] as const) game.put(seat, 'Grizzly Bears', id)
      refresh(game)
      castAndSettle(game, 'Barter in Blood', [['a', 'b'], ...(rest ? [] : ['2', '2', '2', '2'])])
      expect(hand(game)).toBe(2)
      expect(life(game)[0]).toBe(lifeAfter)
      expect(new Set(game.state.turnHistory.entries.filter((entry: any) => entry.event === 'sacrificed').map((entry: any) => entry.cardId))).toEqual(new Set(['a', 'b', 'c', 'd']))
      expect(game.state.permanentsSacrificedThisTurnBySeatId[2]).toBe(game.state.turnNumber)
    })
    it.each([true, false])('sacrificed to pay a cost: once for an activated ability, once for a spell (Rest in Peace: %s)', (rest) => {
      const game = withRest(rest); game.put(1, 'Smothering Abomination', 'abomination'); game.put(1, 'Viscera Seer', 'seer'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Grizzly Bears', 'b'); refresh(game)
      game.act('seer', { additionalPermanentCostCardIds: ['a'] })
      expect(hand(game)).toBe(1)
      const cast = game.cast('Village Rites', {}, { costs: { payments: [{ cardIds: ['b'] }] } })
      expect(cast.ok, cast.error).toBe(true); game.trigger(cast.events ?? []); game.drain()
      expect(hand(game)).toBe(4)
    })
    it('a creature shuffled into its library instead (Darksteel Colossus)', () => {
      const game = table(); game.put(1, 'Malik, Grim Manipulator', 'malik'); game.put(2, 'Darksteel Colossus', 'colossus'); refresh(game)
      game.run('Diabolic Edict', { targetSeatId: 2 })
      expect(game.zone(2, 'mainDeck')).toContain('colossus')
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    })
    it.each([true, false])('"when you sacrifice it": Carrot Cake (Rest in Peace: %s)', (rest) => {
      const game = withRest(rest); game.put(1, 'Carrot Cake', 'cake')
      game.act('cake')
      expect(game.tokens(1, 'Rabbit')).toHaveLength(1)
      expect(life(game)[0]).toBe(23)
    })
    it.each([true, false])('Hearthhull, the Worldseed: a land (Rest in Peace: %s)', (rest) => {
      const game = withRest(rest); game.put(1, 'Hearthhull, the Worldseed', 'hull'); game.put(1, 'Zuran Orb', 'orb'); game.put(1, 'Forest', 'forest')
      game.act('orb', { additionalPermanentCostCardIds: ['forest'] })
      expect(life(game)).toEqual([22, 18])
    })
    it.each([true, false])('Esoteric Duplicator: "this artifact or another artifact" (Rest in Peace: %s)', (rest) => {
      const game = withRest(rest); game.put(1, 'Esoteric Duplicator', 'duplicator')
      game.act('duplicator', {}, ['pay'])
      expect(game.state.delayedTriggers ?? game.state.delayedTriggeredAbilities).toHaveLength(1)
    })
    it.each([true, false])('It That Betrays and Nazgûl Battle-Mace put the card onto the battlefield, from exile too (Rest in Peace: %s)', (rest) => {
      const game = withRest(rest); game.put(1, 'It That Betrays', 'betrays'); game.put(2, 'Grizzly Bears', 'bears'); refresh(game)
      game.run('Diabolic Edict', { targetSeatId: 2 })
      expect(game.seatOf('bears')).toBe(1)
      const other = withRest(rest); other.put(1, 'Hill Giant', 'host'); other.put(1, 'Nazgûl Battle-Mace', 'mace').attachedToCardId = 'host'; other.put(2, 'Grizzly Bears', 'bears'); refresh(other)
      other.run('Diabolic Edict', { targetSeatId: 2 }, {}, ['no'])
      expect(other.seatOf('bears')).toBe(1)
    })
    it.each([true, false])('Nuka-Cola Vending Machine: a Food that is a card; Bag of Devouring exiles it (Rest in Peace: %s)', (rest) => {
      const game = withRest(rest); game.put(1, 'Nuka-Cola Vending Machine', 'machine'); game.put(1, 'Gingerbrute', 'food'); game.put(1, 'Bag of Devouring', 'bag'); refresh(game)
      game.act('bag', { additionalPermanentCostCardIds: ['food'] })
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      expect(game.zone(1, 'exileCards')).toContain('food')
    })
    it('Sanguine Statuette makes a Blood token as it enters, and becomes a Vampire as one is sacrificed', () => {
      const game = withRest(true); game.enter('Sanguine Statuette', 'statuette'); game.drain()
      const [blood] = game.tokens(1, 'Blood')
      game.put(1, 'Forest', 'discarded', 'handCards')
      game.act(blood.id, { discardCardId: 'discarded' }, ['become-vampire'])
      refresh(game)
      expect(deriveCardCharacteristics(game.find('statuette'), game.state.continuousEffects ?? [], game.seats, game.state)).toMatchObject({ power: 3, toughness: 3 })
    })
  })

  describe('3. a permanent that lost all its abilities changes no costs (613.1f)', () => {
    const activationPaid = (game: any, id: string, targetCardId?: string) => {
      refresh(game); game.mana()
      const before = pool(game); const result = game.activate(id, { targetCardId })
      return { ok: result.ok, paid: before - pool(game) }
    }
    it('Boom Scholar', () => {
      const game = table(); game.put(1, 'Boom Scholar', 'scholar'); game.put(1, 'Sabotage Strategist', 'strategist')
      loseAbilities(game, 'scholar')
      expect(activationPaid(game, 'strategist')).toEqual({ ok: true, paid: 7 })
    })
    it('Elvish Refueler: no second use of an exhaust ability', () => {
      const game = table(); game.put(1, 'Elvish Refueler', 'refueler'); game.put(1, 'Sabotage Strategist', 'strategist')
      loseAbilities(game, 'refueler')
      expect(activationPaid(game, 'strategist').ok).toBe(true)
      game.drain()
      game.state.turnNumber += 1; Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      expect(activationPaid(game, 'strategist').ok).toBe(false)
    })
    it('Zirda, the Dawnwaker with Raft Security Officer (activationCostReductions)', () => {
      const game = table(); game.put(1, 'Zirda, the Dawnwaker', 'zirda'); game.put(1, 'Raft Security Officer', 'raft'); game.put(2, 'Colossal Dreadmaw', 'dreadmaw')
      loseAbilities(game, 'zirda')
      expect(activationPaid(game, 'raft', 'dreadmaw')).toEqual({ ok: true, paid: 2 })
    })
    it('Thalia, Guardian of Thraben (spellCostIncreases)', () => {
      const game = table(); game.put(2, 'Thalia, Guardian of Thraben', 'thalia')
      loseAbilities(game, 'thalia')
      game.mana(); const before = pool(game)
      expect(game.cast('Shock', { targetSeatId: 2 }).ok).toBe(true)
      expect(before - pool(game)).toBe(1)
    })
    it('Goblin Electromancer (spell cost reductions)', () => {
      const game = table(); game.put(1, 'Goblin Electromancer', 'mancer')
      loseAbilities(game, 'mancer')
      game.mana(); const before = pool(game)
      expect(game.cast('Divination').ok).toBe(true)
      expect(before - pool(game)).toBe(3)
    })
  })

  describe('3. other rule lists of a permanent that lost all its abilities (613.1f)', () => {
    // [with its abilities, after losing them]
    const both = (run: (lost: (game: any, id: string) => void) => unknown) => [run((game) => refresh(game)), run((game, id) => loseAbilities(game, id))]
    const manaPaid = (game: any, pay: () => any) => { game.mana(); const before = pool(game); const result = pay(); expect(result.ok, result.error).toBe(true); return before - pool(game) }
    it('alternateCostReductions: flashback (Catalyst Stone) and cycling (Fluctuator)', () => {
      expect(both((change) => {
        const game = table(); game.put(1, 'Catalyst Stone', 'stone'); game.put(1, 'Think Twice', 'twice', 'graveyardCards'); change(game, 'stone')
        return manaPaid(game, () => browserCast(game, 1, 'twice', 'graveyard'))
      })).toEqual([1, 3])
      expect(both((change) => {
        const game = table(); game.put(1, 'Fluctuator', 'fluctuator'); game.put(1, 'Hill Giant', 'giant', 'handCards')
        const card = game.put(1, 'Striped Riverwinder', 'serpent', 'handCards'); card.keywordCosts = { Cycling: { generic: 3 } }; change(game, 'fluctuator')
        return manaPaid(game, () => cycleCard(game.seats, game.state, 1, 'serpent', getBattlefieldTriggeredAbilities, 'cycling'))
      })).toEqual([1, 3])
    })
    it('cantCastFromZones (Kunoros, Hound of Athreos)', () => {
      expect(both((change) => {
        const game = table(); game.put(2, 'Kunoros, Hound of Athreos', 'kunoros'); game.put(1, 'Think Twice', 'twice', 'graveyardCards'); change(game, 'kunoros'); game.mana()
        return browserCast(game, 1, 'twice', 'graveyard').ok
      })).toEqual([false, true])
    })
    it('activationCostIncreases (Kopala, Warden of Waves)', () => {
      expect(both((change) => {
        const game = table(); game.put(2, 'Kopala, Warden of Waves', 'kopala'); game.put(1, 'Raft Security Officer', 'raft'); change(game, 'kopala')
        return manaPaid(game, () => game.activate('raft', { targetCardId: 'kopala' }))
      })).toEqual([3, 1])
    })
    it('disabledTriggers (Tocatli Honor Guard)', () => {
      expect(both((change) => {
        const game = table(); game.put(2, 'Tocatli Honor Guard', 'guard'); game.put(1, 'Soul Warden', 'warden'); change(game, 'guard')
        game.enter('Hill Giant', 'giant'); game.drain()
        return life(game)[0]
      })).toEqual([20, 21])
    })
    it('additionalTriggers (Drivnod, Carnage Dominus)', () => {
      expect(both((change) => {
        const game = table(); game.put(1, 'Drivnod, Carnage Dominus', 'drivnod'); game.put(1, 'Blood Artist', 'artist'); game.put(2, 'Hill Giant', 'giant'); change(game, 'drivnod')
        game.kill('giant'); game.drain(['2', '2'].slice(0, game.state.stack.length))
        return life(game)[0]
      })).toEqual([22, 21])
    })
    it("payLifeForColors (K'rrik, Son of Yawgmoth) and a granted ninjutsu (Satoru Umezawa)", () => {
      expect(both((change) => {
        const game = table(); game.put(1, "K'rrik, Son of Yawgmoth", 'krrik'); change(game, 'krrik')
        return game.cast('Diabolic Edict', { targetSeatId: 2 }, { phyrexianLifePayments: { black: 1 } }).ok
      })).toEqual([true, false])
      expect(both((change) => {
        const game = table(); game.put(1, 'Satoru Umezawa', 'satoru'); const bears = game.put(1, 'Grizzly Bears', 'bears', 'handCards'); change(game, 'satoru')
        return Boolean((getCardKeywordAbilitySummary as any)(bears, game.seats, game.state)?.ninjutsu)
      })).toEqual([true, false])
    })
  })

  it('4. Kefka: the mana value of a split spell is that of the half that was cast (709.3b, 202.3d): Ice, 2', () => {
    const game = table()
    game.put(1, 'Kefka, Dancing Mad', 'kefka'); game.put(2, 'Fire // Ice', 'split', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant')
    game.step('postcombatMain'); game.resolve()
    const payload = { cardId: 'split', splitFaceIndex: 1, targetCardId: 'giant' }
    game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'effect', 'split')
    const cast: any = castSpell(game.seats, game.state, 1, 'split', getCardSpellDefinition(card, 1), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'effect' } as any)
    expect(cast.ok, cast.error).toBe(true)
    settle(game)
    expect(life(game)).toEqual([20, 18])
  })

  describe('4. Turn // Burn (3 and 2, together 5): the mana value on the stack and in the other zones (202.3d, 709.3b, 709.4)', () => {
    const castHalf = (game: any, face: number, choices: any = {}) => {
      const split = game.put(1, 'Turn // Burn', 'split', 'handCards'); game.put(2, 'Hill Giant', 'giant'); game.mana(); refresh(game)
      game.state.prioritySeatId = 1
      const cast: any = castSpell(game.seats, game.state, 1, 'split', getCardSpellDefinition(split, face, choices.fuse === true),
        { targetCardId: 'giant', ...(choices.fuse ? { secondTargetCardId: 'giant' } : {}) } as any, getBattlefieldTriggeredAbilities, { ...choices, splitFaceIndex: face })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      return game.state.stack.find((item: any) => item.cardSnapshot?.id === 'split')
    }
    const triggersOf = (game: any) => game.state.stack.filter((item: any) => item.sourceCardId === 'mystic').length
    const cmcIn = (game: any, zone: string) => game.seats[0][zone].find((card: any) => card.id === 'split')?.cmc
    it('one half: its own mana value for cast triggers, the cast history and counterspells; the sum again in the graveyard', () => {
      const game = table(); game.put(1, 'Kulrath Mystic', 'mystic')
      const item = castHalf(game, 1)
      expect(item.cardSnapshot.cmc).toBe(2)
      expect(triggersOf(game)).toBe(0)
      expect(game.state.spellsCastThisTurn.at(-1).manaValue).toBe(2)
      expect(game.cast('Disdainful Stroke', { stackObjectId: item.id }, {}, 2).ok).toBe(false)
      const snare = game.cast('Spell Snare', { stackObjectId: item.id }, {}, 2)
      expect(snare.ok, snare.error).toBe(true)
      settle(game)
      expect(cmcIn(game, 'graveyardCards')).toBe(5)
      expect(game.find('giant')).toBeTruthy()
    })
    it('resolved, and returned to the hand (Remand): the sum again', () => {
      const resolved = table(); castHalf(resolved, 1); settle(resolved)
      expect([cmcIn(resolved, 'graveyardCards'), resolved.find('giant').damageMarked]).toEqual([5, 2])
      const returned = table(); const item = castHalf(returned, 1)
      expect(returned.cast('Remand', { stackObjectId: item.id }, {}, 2).ok).toBe(true)
      settle(returned)
      expect(cmcIn(returned, 'handCards')).toBe(5)
    })
    it('fused: the sum, 5', () => {
      const game = table(); game.put(1, 'Kulrath Mystic', 'mystic')
      const item = castHalf(game, 0, { fuse: true })
      expect(item.cardSnapshot.cmc).toBe(5)
      expect(triggersOf(game)).toBe(1)
      expect(game.cast('Disdainful Stroke', { stackObjectId: item.id }, {}, 2).ok).toBe(true)
    })
  })

  describe('5. life gained without the life-gain event', () => {
    const grove = (other: string) => {
      const game = table(); game.put(1, other, 'other')
      const land = game.put(1, 'Grove of the Burnwillows', 'grove'); land.landRulesDefinition = getCardLandRulesDefinition(land)
      refresh(game)
      const tapped: any = (tapBasicLandForMana as any)(game.seats, game.state, 1, 'grove', 'red')
      expect(tapped.ok, tapped.error).toBe(true)
      return life(game)
    }
    it('Grove of the Burnwillows with Tainted Remedy: the opponent loses 1 (614.1a)', () => expect(grove('Tainted Remedy')).toEqual([20, 19]))
    it("Grove of the Burnwillows with Erebos: the opponent can't gain life (119.7)", () => expect(grove('Erebos, God of the Dead')).toEqual([20, 20]))
    const exchange = (other: string) => {
      const game = table(); game.put(1, other, 'other'); game.put(1, 'Magus of the Mirror', 'magus')
      game.seats[1].lifeTotal = 10; game.state.step = 'upkeep'; refresh(game)
      game.act('magus', { targetSeatId: 2 })
      return life(game)
    }
    it('Magus of the Mirror (20 and 10) with Tainted Remedy: the opponent loses 10 instead of gaining it (701.12c)', () => expect(exchange('Tainted Remedy')).toEqual([10, 0]))
    it("Magus of the Mirror with Erebos: no exchange, the opponent can't gain life (119.7)", () => expect(exchange('Erebos, God of the Dead')).toEqual([20, 10]))
    it('an exchange of equal life totals: nobody gains or loses life', () => {
      const game = table(); game.put(1, 'Magus of the Mirror', 'magus'); game.state.step = 'upkeep'; refresh(game)
      const before = game.state.stack.length
      expect(game.activate('magus', { targetSeatId: 2 }).ok).toBe(true)
      expect(before).toBe(0)
      const events = game.resolve().events ?? []
      expect(events.filter((event: any) => /^life/.test(event.type))).toEqual([])
      expect(life(game)).toEqual([20, 20])
    })
    // "Your life total becomes" (119.5): the player gains or loses the difference.
    const vessel = (counters: number, own: string | null, theirs: string | null = null) => {
      const game = table(); game.put(1, 'Eternity Vessel', 'vessel').counters = { charge: counters }
      if (own) game.put(1, own, 'own')
      if (theirs) game.put(2, theirs, 'theirs')
      refresh(game)
      game.enter('Forest', 'land'); settle(game, ['yes'])
      return life(game)
    }
    it('Eternity Vessel with 25 counters: 25; with Tainted Remedy against its controller 15; with Erebos against them 20', () => {
      expect([vessel(25, null), vessel(25, null, 'Tainted Remedy'), vessel(25, null, 'Erebos, God of the Dead')]).toEqual([[25, 20], [15, 20], [20, 20]])
    })
    it("Eternity Vessel with 15 counters: its controller loses 5, the opponent's Exquisite Blood gains 5", () => {
      expect(vessel(15, null, 'Exquisite Blood')).toEqual([15, 25])
    })
    it("Torgaar (half the starting life total): the target loses the difference, its caster's Exquisite Blood gains as much", () => {
      const game = table(); game.put(1, 'Exquisite Blood', 'blood')
      game.seats[1].startingLifeTotal = 40; game.seats[1].lifeTotal = 33; refresh(game)
      game.run('Torgaar, Famine Incarnate'); settle(game)
      const choice = life(game)
      expect(choice[0] - 20).toBe(33 - choice[1])
    })
  })

  it("6. Inside Information: a player who can't lose life can't pay it (119.8)", () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears', 'mainDeck')
    game.run('Inside Information', { targetSeatId: 2 }, { xValue: 1 })
    game.run('Everybody Lives!'); game.mana()
    expect(browserCast(game, 1, 'bears', 'landImpulse').ok).toBe(false)
    expect(life(game)).toEqual([20, 20])
  })
  it("6. Phyrexian mana and cycling for life under Everybody Lives! (119.8): can't be paid with life, mana still works", () => {
    for (const locked of [false, true]) {
      const game = table(); if (locked) game.run('Everybody Lives!')
      const probe = game.cast('Gitaxian Probe', { targetSeatId: 2 }, { phyrexianLifePayments: { blue: 1 } })
      expect(probe.ok, probe.error).toBe(!locked)
      const other = table(); if (locked) other.run('Everybody Lives!')
      other.put(1, 'Street Wraith', 'wraith', 'handCards'); other.state.prioritySeatId = 1
      expect((cycleCard as any)(other.seats, other.state, 1, 'wraith', getBattlefieldTriggeredAbilities).ok).toBe(!locked)
      expect(other.seats[0].lifeTotal).toBe(locked ? 20 : 18)
    }
  })

  it('7. Elvish Refueler in the browser: the Exhaust button of a used keyword exhaust ability (`used`) is offered again', () => {
    const game = table()
    game.put(1, 'Elvish Refueler', 'refueler'); game.put(1, 'Boommobile', 'mobile').exhaustUsedAbilityIndexes = [0]
    Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 }); refresh(game)
    const summary: any = (getCardKeywordAbilitySummary as any)(game.find('mobile'), game.seats, game.state)
    expect(summary.exhaust[0].used).toBe(false)
    const used = () => (getCardKeywordAbilitySummary as any)(game.find('mobile'), game.seats, game.state).exhaust[0].used
    // The second use really happens through the client's path; after it the once-a-turn permission is spent.
    game.mana()
    const again: any = (activateKeywordAbility as any)(game.seats, game.state, 1, 'mobile', 'exhaust', undefined, [], [], 0, [], undefined, undefined, undefined, undefined, 0, 2)
    expect(again.ok, again.error).toBe(true)
    expect(used()).toBe(true)
  })
})
