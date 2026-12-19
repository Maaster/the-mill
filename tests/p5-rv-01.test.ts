// Consolidated test suite (6 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardSpell, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { setClassLevel } from '../shared/class-level.ts'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { setTransformed } from '../server/faces/transform.mjs'
import { addPlayerEffect } from '../server/rules-state/player-effects.mjs'
import { castSpell as __imp_0_castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, hasCreatureSubtype } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { destroyForRules } from '../server/rules-state/rules-destruction.mjs'
import { castSpell as __imp_1_castSpell, activateKeywordAbility, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { playBasicLand, tapBasicLandForMana } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { cycleCard, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions, recordLastKnownInformation } from '../server/rules-state.mjs'
import { moveCardToHand } from '../server/table/card-movement.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { attackPlaneswalkerAs, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

describe("rv34-keyword-costs", () => {
  const castSpell = __imp_0_castSpell
  // RV34: cards marked full whose keyword cost (Ninjutsu, Warp, Plot, Morph) the definition did not give the engine.
  type Cost = Record<string, number>
  const NINJUTSU: [string, Cost][] = [
    ['Biting-Palm Ninja', { generic: 2, black: 1 }], ['Covert Technician', { generic: 1, blue: 1 }],
    ['Dokuchi Silencer', { generic: 1, black: 1 }], ['Fallen Shinobi', { generic: 2, blue: 1, black: 1 }],
    ['Kappa Tech-Wrecker', { generic: 1, green: 1 }], ['Mistblade Shinobi', { blue: 1 }], ['Moon-Circuit Hacker', { blue: 1 }],
    ['Orochi Soul-Reaver', { generic: 3, black: 1 }], ["Sakashima's Student", { generic: 1, blue: 1 }],
    ['Silent-Blade Oni', { generic: 4, blue: 1, black: 1 }], ['Skullsnatcher', { black: 1 }],
    ['Throat Slitter', { generic: 2, black: 1 }], ['Walker of Secret Ways', { generic: 1, blue: 1 }]]
  const WARP: [string, Cost][] = [
    ['Anticausal Vestige', { generic: 4 }], ['Astelli Reclaimer', { generic: 2, white: 1 }], ['Drix Fatemaker', { generic: 1, green: 1 }],
    ['Germinating Wurm', { generic: 1, green: 1 }], ['Knight Luminary', { generic: 1, white: 1 }], ['Perigee Beckoner', { generic: 1, black: 1 }],
    ['Quantum Riddler', { generic: 1, blue: 1 }], ['Rayblade Trooper', { generic: 1, white: 1 }], ['Sinister Cryologist', { blue: 1 }],
    ['Starbreach Whale', { generic: 1, blue: 1 }]]
  const PLOT: [string, Cost][] = [['Dust Animus', { generic: 1, white: 1 }], ['Outlaw Stitcher', { generic: 4, blue: 1 }]]
  const MORPH: [string, Cost][] = [['Maelstrom Djinn', { generic: 2, blue: 1 }], ['Whetwheel', { generic: 3 }]]
  const EMBALM_ETERNALIZE: [string, string, Cost][] = [['Tah-Crop Skirmisher', 'Embalm', { generic: 3, blue: 1 }],
    ['Proven Combatant', 'Eternalize', { generic: 4, blue: 2 }]]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...NINJUTSU, ...WARP, ...PLOT, ...MORPH].map(([name]) => name))
  })

  describe('keyword costs reach the engine', () => {
    it.each(NINJUTSU)('Ninjutsu: %s', (name, cost) => {
      expect(getCardKeywordAbilitySummary({ ...cards.get(name), id: 'x' }, [])?.ninjutsu).toMatchObject({ keyword: 'Ninjutsu', sourceZone: 'hand', manaCost: cost })
    })
    it.each(WARP)('Warp: %s', (name, cost) => {
      expect((getCardSpellDefinition({ ...cards.get(name), id: 'x' }) as any)?.warpCost).toEqual(cost)
    })
    it.each(PLOT)('Plot: %s', (name, cost) => {
      expect(getCardKeywordAbilitySummary({ ...cards.get(name), id: 'x' }, [])?.plot).toMatchObject({ keyword: 'Plot', manaCost: cost })
    })
    it.each(MORPH)('Morph: %s', (name, cost) => {
      expect((getCardSpellDefinition({ ...cards.get(name), id: 'x' }) as any)?.morphCost).toEqual(cost)
    })
    // Embalm and Eternalize are read from the catalog's keyword costs (card-rules); the catalog printing of the card has them.
    it.each(EMBALM_ETERNALIZE)('%s: the catalog has its %s cost', async (name, keyword, cost) => {
      const profiles = await loadCommanderCardProfiles([name])
      expect(profiles.some((card: any) => card.name === name && card.keywordCosts?.[keyword] && Object.entries(cost).every(([key, value]) => card.keywordCosts[keyword][key] === value))).toBe(true)
    })
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      attackersFinalized: true, blockersFinalized: true, attackers: [{ cardId: 'bears', defenderSeatId: 2 }], blockers: [] }
    return { seats, state, copy }
  }

  describe('keyword cost behavior', () => {
    it('activates an authored Ninja for its ninjutsu cost (Mistblade Shinobi, {U})', () => {
      const game = table()
      const bears = { ...game.copy('Throat Slitter', 'bears'), rotation: 90 }  // any unblocked attacker
      game.seats[0].battlefieldCards.push(bears)
      game.seats[0].handCards.push(game.copy('Mistblade Shinobi', 'ninja'))
      game.seats[0].manaCounters.blue = 1
      const response: any = activateKeywordAbility(game.seats, game.state, 1, 'ninja', 'ninjutsu', 'bears')
      expect(response.ok, response.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(0)
      expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['bears', 'ninja'])
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      expect(game.state.attackers).toEqual([{ cardId: 'ninja', defenderSeatId: 2 }])
    })

    it('casts a Warp card for its warp cost (Drix Fatemaker, {1}{G} instead of {3}{G})', () => {
      const game = table()
      const drix = game.copy('Drix Fatemaker', 'drix')
      game.seats[0].handCards.push(drix)
      Object.assign(game.state, { step: 'precombatMain', attackers: [], attackersFinalized: false, blockersFinalized: false })
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
      const cast: any = castSpell(game.seats, game.state, 1, 'drix', getCardSpellDefinition(drix), {}, getBattlefieldTriggeredAbilities, { warp: true })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
    })
  })
})

describe("rv34-round-34-merge-review", () => {
  const castSpell = __imp_0_castSpell
  // RV34 (round 34 merge review): checks for the fixes found by the merge review.

  const NAMES = ["Pia's Revolution", 'Steel Wall', 'Evolving Adaptive', 'Hulkling, Burgeoning Bruiser', 'Deadly Designs', 'Mongrel Pack', 'The Kingpin of Crime',
    'Kor Skyfisher', 'Kenku Artificer', 'Seat of the Synod', 'Magus of the Arena', 'Vigorbloom Charm', 'Temur Charm', 'Kaalia of the Vast', 'Flamerush Rider',
    'Ragavan, Nimble Pilferer', 'Fall of the Thran', 'Imminent Doom', 'Obscura Ascendancy', 'Parallel Evolution', 'Grizzly Bears', 'Hill Giant', 'Serra Angel',
    'Opt', 'Scour All Possibilities', 'Asylum Visitor', 'Nightshade Assassin', 'Bloodhall Priest', 'Gorgon Recluse', 'Muck Drubb', 'Reveillark', 'Slithermuse', 'Vesperlark', 'Meadowboon', 'Mezzio Mugger', 'Star Athlete', 'Stinkdrinker Bandit', "Auntie's Snitch", 'Spell Burst', 'Forest', 'Island', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const mana = (value: any) => Object.fromEntries(Object.entries(value ?? {}).filter(([, amount]) => amount))

  describe('RV34 merge review', () => {
    it("1. Pia's Revolution triggers on an artifact you own that an opponent controls, not on one you control but do not own (old: controller 'you')", () => {
      const game = table()
      game.put(1, "Pia's Revolution", 'pia')
      game.put(2, 'Steel Wall', 'owned').ownerSeatId = 1
      game.kill('owned')
      expect(game.state.stack.length + (game.choice() ? 1 : 0)).toBeGreaterThan(0)
      game.drain(['2', 'damage'])
      expect(game.seats[1].lifeTotal).toBe(17)
      const other = table()
      other.put(1, "Pia's Revolution", 'pia')
      other.put(1, 'Steel Wall', 'borrowed').ownerSeatId = 2
      other.kill('borrowed')
      other.drain()
      expect(other.state.stack).toHaveLength(0)
      expect(other.seats[1].lifeTotal).toBe(20)
      expect(other.choice() ?? null).toBeNull()
    })

    it('2. Evolving Adaptive gets no oil counter when the entering creature is gone on resolution (old: no recheck)', () => {
      const game = table()
      game.run('Evolving Adaptive')
      const card = game.find('Evolving Adaptive-spell')
      game.enter('Hill Giant', 'giant')
      expect(game.state.stack.length).toBe(1)
      game.kill('giant')
      game.drain()
      expect(getCounterAmount(card, 'oil')).toBe(1)
    })

    it('3. Hulkling gets no +1/+1 counter when the entering creature is gone on resolution (old: no recheck)', () => {
      const game = table()
      game.put(1, 'Hulkling, Burgeoning Bruiser', 'hulk')
      game.enter('Hill Giant', 'giant')
      expect(game.state.stack.length).toBe(1)
      game.kill('giant')
      game.drain()
      expect(game.find('hulk').plusOneCounters ?? 0).toBe(0)
    })

    it('4. Deadly Designs still resolves when the plot counters drop below five after it triggered (old: condition rechecked)', () => {
      const game = table()
      game.put(1, 'Deadly Designs', 'designs'); game.put(2, 'Hill Giant', 'giant')
      for (let i = 0; i < 4; i += 1) { game.state.prioritySeatId = 2; game.act('designs', { seatId: 2 }) }
      game.state.prioritySeatId = 2
      const activated = game.activate('designs', { seatId: 2 })
      expect(activated.ok, activated.error).toBe(true)
      if (activated.events) game.trigger(activated.events)
      // Resolve the counter ability only; the state trigger is then on the stack.
      game.resolve()
      expect(game.state.stack.some((item: any) => item.sourceCardId === 'designs')).toBe(true)
      expect(getCounterAmount(game.find('designs'), 'plot')).toBe(5)
      game.find('designs').counters = { ...(game.find('designs').counters ?? {}), plot: 2 }
      for (const key of Object.keys(game.find('designs'))) if (/plot/i.test(key)) game.find('designs')[key] = 2
      game.drain([['giant']])
      expect(game.zone(1, 'graveyardCards')).toContain('designs')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })

    it('5. Mongrel Pack makes four Dogs even when combat has ended before the trigger resolves; none outside combat', () => {
      const game = table()
      game.put(1, 'Mongrel Pack', 'pack'); game.put(2, 'Hill Giant', 'giant')
      game.attack('pack')
      game.state.step = 'combatDamage'
      game.kill('pack')
      game.state.step = 'postcombatMain'
      game.drain()
      expect(game.tokens(1, 'Dog')).toHaveLength(4)
      const outside = table()
      outside.put(1, 'Mongrel Pack', 'pack')
      outside.state.step = 'precombatMain'
      outside.kill('pack')
      outside.drain()
      expect(outside.tokens(1, 'Dog')).toHaveLength(0)
    })

    it('6. The Kingpin of Crime does not offer the life payment at 1 life (old: paid to -1)', () => {
      const game = table()
      game.put(1, 'The Kingpin of Crime', 'kingpin'); game.put(1, 'Kor Skyfisher', 'sky')
      game.seats[0].lifeTotal = 1
      const theirs = game.seats[1].lifeTotal
      game.attack('sky')
      expect(game.choice() ?? null).toBeNull()
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(1)
      game.dealCombatDamage(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(theirs - 2) // not 3: no toughness damage
    })

    it('7. Kenku Artificer turns an artifact land into an Artifact Creature - Homunculus that is no longer a Land (old: Creature added, Land kept)', () => {
      const game = table()
      game.put(1, 'Seat of the Synod', 'seat')
      game.run('Kenku Artificer', {}, {}, ['seat'])
      const seat = game.find('seat')
      expect(seat.plusOneCounters).toBe(3)
      const view: any = deriveCardCharacteristics(seat, game.state.continuousEffects, game.seats, game.state)
      const line = view.typeLine ?? view.type_line
      expect(line).toMatch(/Artifact Creature/)
      expect(line).toMatch(/Homunculus/)
      expect(line).not.toMatch(/Land/)
      expect(view.keywords).toContain('Flying')
    })

    it('8. Magus of the Arena taps both creatures and they fight', () => {
      const game = table()
      game.put(1, 'Magus of the Arena', 'magus'); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'bears')
      ready(game, 'magus')
      game.act('magus', { targetCardId: 'mine', targetSeatId: 2 })
      expect(game.find('magus').rotation).toBe(90)
      expect(game.find('mine').rotation).toBe(90)
      expect(game.find('mine').damageMarked).toBe(2)
      expect(game.find('bears')).toBeUndefined()
    })

    it('9. Vigorbloom Charm still puts the counter when the opponent creature left before resolution; no fight (old: requireAllTargets fizzled it all)', () => {
      const game = table(); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast('Vigorbloom Charm', { targetCardId: 'mine', secondTargetCardId: 'bears' }, { modeIndexes: [2] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.kill('bears')
      game.drain()
      expect(game.view(game.find('mine')).power).toBe(4)
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
    })

    it('10. Temur Charm still pumps when the opponent creature left before resolution; no fight (old: requireAllTargets fizzled it all)', () => {
      const game = table(); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast('Temur Charm', { targetCardId: 'mine', secondTargetCardId: 'bears' }, { modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.kill('bears')
      game.drain()
      expect(game.view(game.find('mine')).power).toBe(4)
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
    })

    it('11. Kaalia does not trigger when attacking a planeswalker, but does when attacking a player (old: any attack)', () => {
      const game = table()
      game.put(1, 'Kaalia of the Vast', 'kaalia'); ready(game, 'kaalia')
      game.put(1, 'Serra Angel', 'angel', 'handCards')
      game.put(2, 'Jace Beleren', 'jace').counters = { loyalty: 3 }
      attackPlaneswalkerAs(game, 1, 'kaalia', 'jace')
      expect(game.state.stack).toHaveLength(0)
      expect(game.choice() ?? null).toBeNull()
      expect(game.zone(1, 'handCards')).toContain('angel')
      const player = table()
      player.put(1, 'Kaalia of the Vast', 'kaalia'); ready(player, 'kaalia')
      player.put(1, 'Serra Angel', 'angel', 'handCards')
      player.attack('kaalia')
      expect(player.state.stack.length).toBe(1)
    })

    it('12. Flamerush Rider and Ragavan have a Dash cast option; Flamerush casts for Dash (old: none)', () => {
      expect(mana(getCardSpell({ ...cards.get('Flamerush Rider'), id: 'r' }).castOptions?.dash)).toEqual({ generic: 2, red: 2 })
      expect(mana(getCardSpell({ ...cards.get('Ragavan, Nimble Pilferer'), id: 'g' }).castOptions?.dash)).toEqual({ generic: 1, red: 1 })
      const game = table()
      const spell = game.put(1, 'Flamerush Rider', 'rider', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 2 }
      const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, [], { dash: true }) as any
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.find('rider')).toBeTruthy()
      expect(game.find('rider').dashHasteUntilTurnEnd).toBe(true)
    })

    it('13. Ragavan can be cast for its Dash cost {1}{R} (old: no option)', () => {
      const game = table()
      const spell = game.put(1, 'Ragavan, Nimble Pilferer', 'ragavan', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, [], { dash: true }) as any
      expect(cast.ok, cast.error).toBe(true)
    })

    it('14. Fall of the Thran chapter II makes you return a land (old: min 0, could decline); 2+ lands return 2', () => {
      const game = table()
      game.put(1, 'Forest', 'f1-0'); game.put(1, 'Forest', 'f1-1'); game.put(1, 'Forest', 'f1-2')
      game.run('Fall of the Thran')
      game.step('draw'); game.resolve()
      const pending = game.choice()
      expect(pending).toBeTruthy()
      // Mandatory: no way to choose nothing.
      expect(() => game.answer(pending.chooserSeatId, { values: [], cardIds: [] })).toThrow()
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => /\bLand\b/.test(card.type_line)).length).toBe(2)
    })

    it('15. Imminent Doom deals the cast spell mana value, not the counters at resolution (old: current doom counters)', () => {
      const game = table()
      game.put(1, 'Imminent Doom', 'doom'); game.find('doom').doomCounters = 1
      const first = game.cast('Opt'); expect(first.ok, first.error).toBe(true); game.trigger(first.events ?? [])
      if (game.choice()) game.answer(game.choice().chooserSeatId, { value: game.offered()[0] })
      const second = game.cast('Opt'); expect(second.ok, second.error).toBe(true); game.trigger(second.events ?? [])
      if (game.choice()) game.answer(game.choice().chooserSeatId, { value: game.offered()[0] })
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'doom')).toHaveLength(2)
      // The later trigger resolves first and raises the counters to 2; the earlier one must still deal 1 (the spell's mana value), 2 in total (old: 3).
      game.drain()
      expect(40 - game.seats[0].lifeTotal - game.seats[1].lifeTotal).toBe(2)
      expect(game.find('doom').doomCounters).toBe(3)
    })

    it('16. Obscura Ascendancy: with two MV-1 spells cast at 0 soul counters, only one counter and one Spirit (old: both triggers resolved)', () => {
      const game = table()
      game.put(1, 'Obscura Ascendancy', 'asc')
      const first = game.cast('Opt'); expect(first.ok, first.error).toBe(true); game.trigger(first.events ?? [])
      const second = game.cast('Opt'); expect(second.ok, second.error).toBe(true); game.trigger(second.events ?? [])
      game.drain()
      expect(game.find('asc').soulCounters).toBe(1)
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
    })

    it('17. Parallel Evolution has a Flashback cast option {4}{G}{G}{G} and casts from the graveyard for it (old: none)', () => {
      expect(mana(getCardSpell({ ...cards.get('Parallel Evolution'), id: 'p' }).castOptions?.flashback)).toEqual({ generic: 4, green: 3 })
      const game = table()
      const spell = game.put(1, 'Parallel Evolution', 'pe', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 4 }
      const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, [], { sourceZone: 'graveyard' }) as any
      expect(cast.ok, cast.error).toBe(true)
    })
  })

  const KEYWORD_COSTS: Record<string, Record<string, Record<string, number>>> = {
    madness: { 'Asylum Visitor': { generic: 1, black: 1 }, 'Nightshade Assassin': { generic: 1, black: 1 }, 'Bloodhall Priest': { generic: 1, black: 1, red: 1 },
      'Gorgon Recluse': { black: 2 }, 'Muck Drubb': { generic: 2, black: 1 } },
    evoke: { Reveillark: { generic: 5, white: 1 }, Slithermuse: { generic: 3, blue: 1 }, Vesperlark: { generic: 1, white: 1 }, Meadowboon: { generic: 3, white: 1 } },
    blitz: { 'Mezzio Mugger': { generic: 2, red: 1 }, 'Star Athlete': { generic: 3, red: 1 } },
    prowl: { 'Stinkdrinker Bandit': { generic: 1, black: 1 }, "Auntie's Snitch": { generic: 1, black: 1 } },
    buyback: { 'Spell Burst': { generic: 3 } },
    flashback: { 'Scour All Possibilities': { generic: 4, blue: 1 }, 'Parallel Evolution': { generic: 4, green: 3 } },
  }
  describe('RV34 keyword cast options (the sweep of full cards with a printed cost and no option)', () => {
    for (const [key, entries] of Object.entries(KEYWORD_COSTS)) {
      it(`${key} cast option matches the printed cost`, () => {
        for (const [name, cost] of Object.entries(entries)) {
          expect(mana(getCardSpell({ ...cards.get(name), id: name }).castOptions?.[key]), `${name} ${key}`).toEqual(cost)
        }
      })
    }
    it('Scour All Possibilities scries 2 and draws a card, then stays in the graveyard (no Rebound)', () => {
      const game = table()
      const hand = game.seats[0].handCards.length
      game.run('Scour All Possibilities')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.zone(1, 'graveyardCards')).toContain('Scour All Possibilities-spell')
      expect(game.zone(1, 'exileCards')).not.toContain('Scour All Possibilities-spell')
    })
  })
})

describe("rv36-merge-review", () => {
  const castSpell = __imp_1_castSpell
  // RV36 merge review: fixes found when reviewing round 36's 234 names.
  const NAMES = ['Leyline Tyrant', "Mercadia's Downfall", 'Jace Beleren', 'Reflecting Pool', 'Ultimate Magic: Meteor', 'Grizzly Bears', 'Serra Angel', 'Sol Ring', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('RV36 item 1: Ultimate Magic: Meteor chooses one artifact or land per opponent', () => {
    it('asks for a mandatory choice for each of two opponents', () => {
      const game = familyTable(cards) as any
      const third = structuredClone(game.seats[1]); third.id = 3; third.resumeToken = 'seat-3'
      third.battlefieldCards = []; third.graveyardCards = []; third.handCards = []; third.exileCards = []
      game.seats.push(third)
      game.put(2, 'Sol Ring', 'ring2'); game.put(2, 'Island', 'land2'); game.put(3, 'Island', 'land3'); game.put(3, 'Sol Ring', 'ring3')
      const meteor = game.put(1, 'Ultimate Magic: Meteor', 'meteor', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const foretold: any = activateKeywordAbility(game.seats, game.state, 1, 'meteor', 'foretell')
      expect(foretold.ok, foretold.error).toBe(true)
      game.state.turnNumber += 1
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 5 }
      const cast: any = castSpell(game.seats, game.state, 1, 'meteor', getCardSpellDefinition(meteor), {}, [], { sourceZone: 'foretell' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice?.decision).toMatchObject({ type: 'chooseObjects', min: 1, max: 1 })
      game.drain(['ring2', 'land3'])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['ring2'])
      expect(game.seats[2].graveyardCards.map((card: any) => card.id)).toEqual(['land3'])
    })
  })

  describe("RV36 item 2: Mercadia's Downfall counts the defending player", () => {
    it('works for the defending player casting it, and for an attack on a planeswalker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'att'); ready(game, 'att')
      game.put(2, 'Reflecting Pool', 'nb1'); game.put(2, 'Reflecting Pool', 'nb2'); game.put(2, 'Jace Beleren', 'jace')
      attackPlaneswalkerAs(game, 1, 'att', 'jace'); game.drain()
      const cast = game.cast("Mercadia's Downfall", {}, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.view(game.find('att')).power).toBe(Number(cards.get('Grizzly Bears').power) + 2)
    })
  })

  describe('RV36 item 16: Leyline Tyrant costs {2}{R}{R}', () => {
    it('can be cast with exactly four mana', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Leyline Tyrant', 'tyrant', {}, {}); expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)).toBe(0)
    })
  })
})

describe("rv37-round-37-merge-review", () => {
  const castSpell = __imp_1_castSpell
  // RV37: regression tests for all 35 Round 37 merge-review fixes (+ 2 CR 601.2d minTargets catches).
  const NAMES = [
    'Ob Nixilis, Unshackled', 'Assault Suit', 'Grizzly Bears', 'Forest', 'Plains', 'Island', 'Mountain', 'Swamp',
    'Avalanche of Sector 7', 'Millstone',
    'Chandra, Dressed to Kill', 'Chandra, Flameshaper', 'Chandra, Spark Hunter', 'Daretti, Scrap Savant',
    'Kaito, Cunning Infiltrator', 'Koth, Fire of Resistance', 'Silver Knight', 'Mox Amber', 'Shock',
    'Black Cat, Cunning Thief', 'Matter Reshaper',
    'All-Out Assault', 'Overpowering Attack',
    'Expressive Iteration', 'Redemptor Dreadnought',
    'Slinza, the Spiked Stampede', 'Hill Giant', 'Serra Angel',
    'Mercurial Transformation', 'Bonesplitter',
    'The Lady of Otaria', 'Dwarven Warriors',
    "Acolyte's Reward", 'Embolden', 'Angel of Salvation', 'Veteran Bodyguard', 'Prodigal Pyromancer',
    'Everybody Lives!', 'Brotherhood Scribe', 'Ennis, Debate Moderator', 'Swords to Plowshares',
    "Artist's Talent", 'Queen Allenal of Ruadach', 'Divine Visitation', 'Raise the Alarm',
    'Stinging Study', 'Genesis of the Daleks',
    'Voracious Bibliophile', 'Seeds of Strength',
    'Colonel Autumn', 'Skull Skaab',
    'Interdict', 'Blasted Landscape', 'Suppress',
    'Veronica, Dissident Scribe', 'Inspired Tethermage', 'Bioessence Hydra',
    'Jace Beleren', 'Gideon Jura',
    'Trickbind', 'Oubliette',
  ]

  const PW_NAMES = [
    'Chandra, Dressed to Kill', 'Chandra, Flameshaper', 'Chandra, Spark Hunter',
    'Daretti, Scrap Savant', 'Kaito, Cunning Infiltrator', 'Koth, Fire of Resistance',
    'Jace Beleren', 'Gideon Jura',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const profiles = await loadCommanderCardProfiles(PW_NAMES)
    for (const profile of profiles) cards.set(profile.name, profile)
  })
  const table = () => familyTable(cards) as any
  const life = (game: any, seatId: number) => game.seats[seatId - 1].lifeTotal

  describe('RV37 Part 1A fixes', () => {
    it('Ob Nixilis, Unshackled excludes creatures that cannot be sacrificed', () => {
      const game = table()
      game.put(1, 'Ob Nixilis, Unshackled', 'ob')
      game.put(2, 'Grizzly Bears', 'bear')
      const suit = game.put(2, 'Assault Suit', 'suit')
      suit.attachedToCardId = 'bear'
      suit.attachedCantBeSacrificed = true
      game.trigger([{ type: 'library-searched', seatId: 2 }])
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bear')
      expect(life(game, 2)).toBe(10)
    })

    it('Avalanche of Sector 7 only triggers when the artifact is controlled by the activating opponent', () => {
      const game = table()
      game.put(1, 'Avalanche of Sector 7', 'avalanche')
      game.put(1, 'Millstone', 'my-mill')
      game.put(2, 'Millstone', 'opp-mill')
      expect(game.trigger([{ type: 'activated-ability-activated', seatId: 2, cardId: 'my-mill' }])).toBe(0)
      expect(game.trigger([{ type: 'activated-ability-activated', seatId: 2, cardId: 'opp-mill' }])).toBe(1)
    })

    it('Chandra, Dressed to Kill / Chandra, Spark Hunter / Koth, Fire of Resistance emblems are colorless sources', () => {
      for (const [pwName, abilityIndex, triggerSetup] of [
        ['Chandra, Dressed to Kill', 2, (g: any) => {
          const res = g.cast('Shock', { targetSeatId: 2 })
          expect(res.ok, res.error).toBe(true)
          g.trigger(res.events ?? [])
        }],
        ['Chandra, Spark Hunter', 2, (g: any) => {
          g.put(1, 'Mox Amber', 'mox')
          g.trigger([{ type: 'permanent-entered', cardId: 'mox', seatId: 1 }])
        }],
        ['Koth, Fire of Resistance', 2, (g: any) => {
          g.put(1, 'Mountain', 'mtn')
          g.trigger([{ type: 'permanent-entered', cardId: 'mtn', seatId: 1 }])
        }],
      ] as const) {
        const game = table()
        const pw = game.put(1, pwName, 'pw')
        pw.loyaltyCounters = 10
        game.put(2, 'Silver Knight', 'knight') // 2/2 with Protection from red
        const act = game.activate('pw', { index: abilityIndex })
        expect(act.ok, `${pwName}: ${act.error}`).toBe(true)
        game.drain()
        triggerSetup(game)
        // Emblem trigger opens a target choice -> choose Silver Knight (protection from red!)
        game.drain(['knight'])
        const knight = game.find('knight')
        // Colorless emblem damage bypasses Protection from red (>= 1 damage marked or lethal -> graveyard)
        expect(!knight || (knight.damageMarked ?? 0) >= 1).toBe(true)
      }
    })

    it('Chandra, Flameshaper -4 rejects choosing 0 targets (CR 601.2d)', () => {
      const game = table()
      const chandra = game.put(1, 'Chandra, Flameshaper', 'chandra')
      chandra.loyaltyCounters = 6
      const bad = game.activate('chandra', { index: 2, targetCardIds: [] })
      expect(bad.ok).toBe(false)
    })

    it('Daretti, Scrap Savant -10 emblem catches artifact put into graveyard by legend rule (permanent-left-battlefield)', () => {
      const game = table()
      const daretti = game.put(1, 'Daretti, Scrap Savant', 'daretti')
      daretti.loyaltyCounters = 10
      const act = game.activate('daretti', { index: 2 })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      // Two Mox Ambers on seat 1's battlefield -> legend rule opens a choice, then moves the unchosen copy via permanent-left-battlefield
      game.put(1, 'Mox Amber', 'mox-1')
      game.put(1, 'Mox Amber', 'mox-2')
      performStateBasedActions(game.seats, game.state)
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      const resolved: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['mox-1'], value: 'mox-1' }, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('mox-2')
      game.drain()
      // Remove mox-1 so returning mox-2 at end step doesn't re-trigger legend rule
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'mox-1')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('mox-2')
    })

    it('Kaito, Cunning Infiltrator +1 still draws and discards when 0 targets are chosen', () => {
      const game = table()
      const kaito = game.put(1, 'Kaito, Cunning Infiltrator', 'kaito')
      kaito.loyaltyCounters = 4
      game.put(1, 'Forest', 'hand-1', 'handCards')
      const deckBefore = game.seats[0].mainDeck.length
      const act = game.activate('kaito', { index: 0, targetCardIds: [] })
      expect(act.ok, act.error).toBe(true)
      game.drain(['hand-1'])
      expect(game.seats[0].mainDeck.length).toBe(deckBefore - 1)
      expect(game.zone(1, 'graveyardCards')).toContain('hand-1')
    })

    it('Black Cat, Cunning Thief allows spending mana of any type (including for {C} costs)', () => {
      const game = table()
      game.seats[1].mainDeck = []
      game.put(2, 'Matter Reshaper', 'reshaper', 'mainDeck')
      game.put(2, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bear')
      game.run('Black Cat, Cunning Thief', {}, {}, ['2'])
      // Cast Matter Reshaper ({2}{C}) from exile using ONLY red mana (anyTypeMana!)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }
      const reshaper = game.seats[1].exileCards.find((c: any) => c.id === 'reshaper')
      const cast: any = castSpell(game.seats, game.state, 1, 'reshaper', getCardSpellDefinition(reshaper), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
    })

    it('All-Out Assault and Overpowering Attack schedule an additional main phase after the additional combat phase', () => {
      for (const cardName of ['All-Out Assault', 'Overpowering Attack']) {
        const game = table()
        game.state.step = 'precombatMain'
        game.put(1, 'Grizzly Bears', 'bear')
        game.run(cardName)
        expect(game.state.additionalCombatPhasesPending).toBe(1)
        expect(game.state.additionalMainPhasesPending).toBe(1)
        // CR 500.8: precombatMain extra combat + main phase -> first combat ends into the additional main phase,
        // then enters the additional combat phase, then enters the normal postcombat main phase.
        game.step('endOfCombat')
        expect(game.state.step).toBe('postcombatMain')
        expect(game.state.additionalCombatReturnToMain).toBe(true)
        game.step('postcombatMain')
        expect(game.state.step).toBe('beginningOfCombat')
        game.step('endOfCombat')
        expect(game.state.step).toBe('postcombatMain')
      }
    })
  })

  describe('RV37 Part 1B fixes', () => {
    it('Expressive Iteration with 2 cards puts 1 into hand and 1 on bottom (0 in exile)', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'c1', 'mainDeck')
      game.put(1, 'Island', 'c2', 'mainDeck')
      game.run('Expressive Iteration', {}, {}, ['c1'])
      expect(game.zone(1, 'handCards')).toContain('c1')
      expect(game.zone(1, 'mainDeck')).toContain('c2')
      expect(game.zone(1, 'exileCards')).toEqual([])
    })

    it('Redemptor Dreadnought attack trigger does not trigger if no card is exiled with it (intervening-if)', () => {
      const game = table()
      game.put(1, 'Redemptor Dreadnought', 'dread')
      expect(game.trigger([{ type: 'creature-attacks', cardId: 'dread', seatId: 1, defenderSeatId: 2 }])).toBe(0)
    })

    it('Slinza, the Spiked Stampede triggers on self-entry even with power < 4 and on opponent power >= 4 entry', () => {
      const game = table()
      const slinza = game.put(1, 'Slinza, the Spiked Stampede', 'slinza')
      slinza.minusOneCounters = 3
      expect(game.trigger([{ type: 'permanent-entered', cardId: 'slinza', seatId: 1 }])).toBe(1)
      game.state.stack = []
      game.put(2, 'Serra Angel', 'angel')
      expect(game.trigger([{ type: 'permanent-entered', cardId: 'angel', seatId: 2 }])).toBe(1)
    })

    it('Mercurial Transformation strips Equipment subtype when turning an artifact into a Frog creature (CR 205.3d)', () => {
      const game = table()
      game.put(1, 'Bonesplitter', 'bone')
      game.run('Mercurial Transformation', { targetCardId: 'bone' }, {}, ['frog'])
      const chars = deriveCardCharacteristics(game.find('bone'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.typeLine).toContain('Creature')
      expect(chars.typeLine).toContain('Frog')
      expect(chars.typeLine).not.toContain('Artifact')
      expect(chars.typeLine).not.toContain('Equipment')
    })

    it('The Lady of Otaria reveals all top 4 cards (even when 0 Dwarves are among them)', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Island', 'i1', 'mainDeck')
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(1, 'Swamp', 's1', 'mainDeck')
      game.put(1, 'The Lady of Otaria', 'lady')
      game.put(1, 'Mountain', 'm1', 'graveyardCards')
      game.state.turnHistory = { turnNumber: game.state.turnNumber, entries: [{ event: 'putIntoGraveyardFromBattlefield', seatId: 1, cardId: 'm1', typeLine: 'Basic Land — Mountain', colors: [], isToken: false }] }
      expect(game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(1)
      // Spy on queued trigger events via a custom definition to observe the emitted cards-revealed event
      const seen: any[] = []
      const res: any = (resolveTopOfStack as any)(game.seats, game.state, (_s: any, evs: any[]) => { seen.push(...evs); return [] })
      expect(res.ok, res.error).toBe(true)
      expect(seen.some((e: any) => e.type === 'cards-revealed' && e.cardIds?.length === 4)).toBe(true)
    })

    it("Acolyte's Reward prevents damage to legal first target without damaging illegal second target (CR 608.2b)", () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel') // devotion to white = 2
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast("Acolyte's Reward", { targetCardId: 'bear', secondTargetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((c: any) => c.id !== 'giant')
      game.resolve()
      const events: any[] = []
      const err = dealDamageForRules(game.seats, game.state, { sourceCardId: 'angel', controllerSeatId: 1 }, { targetCardId: 'bear' }, events, () => 2)
      expect(err).toBeUndefined()
      expect(game.find('bear').damageMarked ?? 0).toBe(0)
      expect(events.filter((e) => e.type === 'damage-dealt')).toEqual([])
    })

    it('Embolden and Angel of Salvation reject 0 targets (CR 601.2d)', () => {
      const g1 = table()
      expect(g1.castRaw(1, 'Embolden', 'emb', { targetCardIds: [] }).ok).toBe(false)
      const g2 = table()
      expect(g2.castRaw(1, 'Angel of Salvation', 'aos', { targetCardIds: [] }).ok).toBe(false)
    })

    it('Veteran Bodyguard redirects noncombat damage from an unblocked attacking creature too', () => {
      const game = table()
      game.put(1, 'Veteran Bodyguard', 'vb')
      const pyro = game.put(2, 'Prodigal Pyromancer', 'pyro')
      pyro.enteredTurnNumber = 0
      game.state.activeSeatId = 2
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'pyro', controllerSeatId: 2, defenderSeatId: 1 }]
      game.state.blockers = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const err = dealDamageForRules(game.seats, game.state, { sourceCardId: 'pyro', controllerSeatId: 2, cardSnapshot: pyro }, { targetSeatId: 1 }, events, () => 1)
      expect(err).toBeUndefined()
      expect(life(game, 1)).toBe(20)
      expect(game.find('vb').damageMarked).toBe(1)
    })
  })

  describe('RV37 Part 2A fixes', () => {
    it('Everybody Lives! prevents life loss from combat damage', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      ready(game, 'bear')
      game.run('Everybody Lives!')
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'bear', 2).ok).toBe(true)
      game.state.step = 'combatDamage'
      const res = resolveCombatDamage(game.seats, game.state)
      expect(res.ok, res.error).toBe(true)
      expect(life(game, 2)).toBe(20)
    })

    it('Brotherhood Scribe does not trigger on 0 energy gained', () => {
      const game = table()
      game.put(1, 'Brotherhood Scribe', 'scribe')
      const events: any[] = []
      runContinuation({ seats: game.seats, turnState: game.state, stackObject: { controllerSeatId: 1, sourceCardId: 'scribe' }, events },
        createContinuation([{ op: 'addEnergy', players: 'you', amount: 0 }]))
      expect(events).toEqual([])
      expect(game.trigger([{ type: 'energy-counters-added', seatId: 1, amount: 0 }])).toBe(0)
    })

    it('Ennis, Debate Moderator ignores exiled tokens (CR 111.6)', () => {
      const game = table()
      game.put(1, 'Ennis, Debate Moderator', 'ennis')
      game.run('Raise the Alarm')
      const tokenId = game.tokens(1, 'Soldier')[0].id
      game.run('Swords to Plowshares', { targetCardId: tokenId })
      game.trigger([{ type: 'end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.find('ennis').plusOneCounters ?? 0).toBe(0)
    })

    it("Artist's Talent level 3 does not amplify 0 damage (CR 120.8)", () => {
      const game = table()
      const talent = game.put(1, "Artist's Talent", 'talent')
      setClassLevel(talent, 3)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.put(1, 'Shock', 'shock-src', 'handCards')
      const events: any[] = []
      dealDamageForRules(game.seats, game.state, { sourceCardId: 'shock-src', controllerSeatId: 1, cardSnapshot: cards.get('Shock') }, { targetSeatId: 2 }, events, () => 0)
      expect(life(game, 2)).toBe(20)
      expect(events.filter((e) => e.type === 'damage-dealt')).toEqual([])
    })

    it('Queen Allenal of Ruadach bonus Soldier chains through Divine Visitation (CR 616.1)', () => {
      const game = table()
      game.put(1, 'Queen Allenal of Ruadach', 'queen')
      game.put(1, 'Divine Visitation', 'dv')
      game.run('Raise the Alarm')
      const angels = game.tokens(1, 'Angel')
      expect(angels.length).toBe(3)
      expect(angels.every((t: any) => t.power === '4' && t.toughness === '4')).toBe(true)
    })

    it('Stinging Study finds commander in command zone OR on the battlefield (and lets you choose among partners)', () => {
      const gCmd = table()
      for (let i = 0; i < 6; i += 1) gCmd.put(1, 'Island', `d-${i}`, 'mainDeck')
      const cmd = { ...cards.get('Serra Angel'), id: 'cmd-1', ownerSeatId: 1, isCommander: true } // cmc 5
      gCmd.seats[0].commanderCard = cmd
      const handBefore = gCmd.seats[0].handCards.length
      gCmd.run('Stinging Study')
      expect(gCmd.seats[0].handCards.length).toBe(handBefore + 5)
      expect(life(gCmd, 1)).toBe(15)

      const gPartner = table()
      for (let i = 0; i < 6; i += 1) gPartner.put(1, 'Island', `p-${i}`, 'mainDeck')
      const p1 = { ...cards.get('Serra Angel'), id: 'cmd-zone', ownerSeatId: 1, isCommander: true } // cmc 5 in command zone
      const p2 = gPartner.put(1, 'Hill Giant', 'cmd-bf') // cmc 4 on battlefield
      p2.isCommander = true
      gPartner.seats[0].commanderCard = p1
      gPartner.seats[0].partnerCommanderCard = p2
      const handBefore2 = gPartner.seats[0].handCards.length
      gPartner.run('Stinging Study', {}, {}, [['cmd-bf']])
      expect(gPartner.seats[0].handCards.length).toBe(handBefore2 + 4)
      expect(life(gPartner, 1)).toBe(16)
    })

    it('Genesis of the Daleks chapter I-III creates Daleks using LKI if Genesis leaves battlefield before resolution', () => {
      const game = table()
      const genesis = game.put(1, 'Genesis of the Daleks', 'genesis')
      genesis.loreCounters = 2
      expect(game.trigger([{ type: 'saga-chapter', cardId: 'genesis', seatId: 1, chapterNumber: 2 }])).toBe(1)
      const events: any[] = []
      destroyForRules(game.seats, game.state, { card: genesis, seat: game.seats[0] }, {}, events)
      expect(game.find('genesis')).toBeUndefined()
      game.drain()
      expect(game.tokens(1, 'Dalek').length).toBe(2)
    })
  })

  describe('RV37 Part 2B fixes', () => {
    it('Voracious Bibliophile counts total target instances, not deduplicated objects (CR 115.3)', () => {
      const game = table()
      game.put(1, 'Voracious Bibliophile', 'biblio')
      game.put(1, 'Grizzly Bears', 'bear')
      const handBefore = game.seats[0].handCards.length
      const cast = game.cast('Seeds of Strength', { targetCardId: 'bear', secondTargetCardId: 'bear', thirdTargetCardId: 'bear' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 3)
    })

    it('Colonel Autumn and Skull Skaab Exploit can sacrifice themselves and trigger their exploit abilities (CR 702.110a/b)', () => {
      const drainWithTriggers = (game: any, answers: string[][]) => {
        const q = [...answers]
        for (let i = 0; i < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); i += 1) {
          const choice = game.state.pendingKeywordChoice
          if (choice) {
            const next = q.shift() ?? []
            const r: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { cardIds: next, values: next }, getBattlefieldTriggeredAbilities)
            expect(r.ok, r.error).toBe(true)
          } else {
            game.resolve()
          }
        }
      }
      const g1 = table()
      g1.put(1, 'Grizzly Bears', 'ally')
      g1.enter('Colonel Autumn', 'autumn')
      drainWithTriggers(g1, [['autumn']])
      expect(g1.zone(1, 'graveyardCards')).toContain('autumn')
      expect(g1.find('ally').plusOneCounters).toBe(1)

      const g2 = table()
      g2.enter('Skull Skaab', 'skaab')
      drainWithTriggers(g2, [['skaab']])
      expect(g2.zone(1, 'graveyardCards')).toContain('skaab')
      expect(g2.tokens(1, 'Zombie').length).toBe(1)
    })

    it('Interdict rejects Cycling abilities from hand and disables activated abilities even when countering fails', () => {
      const g1 = table()
      const landscape = g1.put(2, 'Blasted Landscape', 'landscape', 'handCards')
      landscape.keywordCosts = { Cycling: { generic: 2 } }
      g1.seats[1].manaCounters.colorless = 2
      g1.state.prioritySeatId = 2
      const cyc = cycleCard(g1.seats, g1.state, 2, 'landscape')
      expect(cyc.ok, cyc.error).toBe(true)
      g1.state.prioritySeatId = 1
      const bad = g1.castRaw(1, 'Interdict', 'interdict-1', { stackObjectId: cyc.stackObject.id })
      expect(bad.ok).toBe(false)

      const g2 = table()
      g2.put(2, 'Millstone', 'mill')
      g2.state.prioritySeatId = 2
      const act = g2.activate('mill', { seatId: 2, index: 0, targetSeatId: 1 })
      expect(act.ok, act.error).toBe(true)
      const stackObj = g2.state.stack.at(-1)
      expect(stackObj).toBeTruthy()
      stackObj.cantBeCountered = true
      g2.state.prioritySeatId = 1
      const handBefore = g2.seats[0].handCards.length
      const ok = g2.cast('Interdict', { stackObjectId: stackObj.id })
      expect(ok.ok, ok.error).toBe(true)
      g2.resolve()
      expect(g2.seats[0].handCards.length).toBe(handBefore + 1)
      g2.state.prioritySeatId = 2
      const secondAct = g2.activate('mill', { seatId: 2, index: 0, targetSeatId: 1 })
      expect(secondAct.ok).toBe(false)
    })

    it('Suppress clears faceDown when returning exiled cards to hand', () => {
      const game = table()
      const exiled = game.put(2, 'Forest', 'exiled-forest', 'exileCards')
      exiled.faceDown = true
      const moved = moveCardToHand(game.seats, { id: 'exiled-forest', targetSeatId: 2, sourceZone: 'exile', sourceSeatId: 2 })
      expect(moved.ok, moved.error).toBe(true)
      expect(game.seats[1].handCards.find((c: any) => c.id === 'exiled-forest')?.faceDown).toBeUndefined()
    })

    it('Veronica, Dissident Scribe checks prior nonland discards this turn before she entered', () => {
      const game = table()
      game.put(1, 'Forest', 'land-1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'nonland-1', 'graveyardCards')
      game.put(1, 'Hill Giant', 'nonland-2', 'graveyardCards')
      queueTriggeredAbilities(game.seats, game.state, [{ type: 'card-discarded', seatId: 1, cardId: 'land-1' }])
      game.put(1, 'Veronica, Dissident Scribe', 'veronica')
      expect(game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'nonland-1' }])).toBe(1)
      game.drain()
      expect(game.tokens(1, 'Junk').length).toBe(1)

      const g2 = table()
      g2.put(1, 'Grizzly Bears', 'nonland-before', 'graveyardCards')
      g2.put(1, 'Hill Giant', 'nonland-after', 'graveyardCards')
      queueTriggeredAbilities(g2.seats, g2.state, [{ type: 'card-discarded', seatId: 1, cardId: 'nonland-before' }])
      g2.put(1, 'Veronica, Dissident Scribe', 'veronica2')
      expect(g2.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'nonland-after' }])).toBe(0)
    })

    it('Inspired Tethermage triggers once per planeswalker when loyalty counters are put on multiple planeswalkers at once', () => {
      const game = table()
      game.put(1, 'Inspired Tethermage', 'tether')
      game.put(1, 'Jace Beleren', 'jace').loyaltyCounters = 3
      game.put(1, 'Gideon Jura', 'gideon').loyaltyCounters = 6
      const e1: any = { type: 'counter-added', cardId: 'jace', seatId: 1, counterType: 'loyalty', amount: 1 }
      const e2: any = { type: 'counter-added', cardId: 'gideon', seatId: 1, counterType: 'loyalty', amount: 1 }
      expect(game.trigger([e1, e2])).toBe(2)
      game.drain()
      expect(game.find('tether').plusOneCounters).toBe(2)
    })

    it('Bioessence Hydra sums loyalty counters across all planeswalkers you control in a batch', () => {
      const game = table()
      game.put(1, 'Bioessence Hydra', 'hydra')
      game.put(1, 'Jace Beleren', 'jace').loyaltyCounters = 3
      game.put(1, 'Gideon Jura', 'gideon').loyaltyCounters = 6
      game.put(2, 'Jace Beleren', 'opp-jace').loyaltyCounters = 3
      const e1: any = { type: 'counter-added', cardId: 'jace', seatId: 1, counterType: 'loyalty', amount: 2 }
      const e2: any = { type: 'counter-added', cardId: 'gideon', seatId: 1, counterType: 'loyalty', amount: 3 }
      const e3: any = { type: 'counter-added', cardId: 'opp-jace', seatId: 2, counterType: 'loyalty', amount: 4 }
      expect(game.trigger([e1, e2, e3])).toBe(1)
      game.drain()
      expect(game.find('hydra').plusOneCounters).toBe(5)
    })

    it('Trickbind blocks mana abilities of lands too', () => {
      const game = table()
      const forest = game.put(2, 'Forest', 'opp-forest')
      forest.activatedAbilitiesDisabledTurnNumber = game.state.turnNumber
      game.state.prioritySeatId = 2
      const res = tapBasicLandForMana(game.seats, game.state, 2, 'opp-forest')
      expect(res.ok).toBe(false)
    })

    it('Oubliette does not phase out target creature if Oubliette left the battlefield before its ETB resolves (CR 610.4)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      game.enter('Oubliette', 'oub')
      // Choose bear as target of Oubliette's ETB trigger while Oubliette is still on the battlefield
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      game.answer(1, { value: 'bear' })
      // Now remove Oubliette before its ETB trigger resolves
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'oub')
      game.drain()
      expect(game.find('bear').isPhasedOut).not.toBe(true)
    })
  })
})

describe("rv37s-round-36-second-review", () => {
  // RV37S: regression tests for every Round 36 second-review fix.
  const NAMES = [
    'Oreskos Explorer', 'Plains', 'Forest', 'Island', 'Mountain',
    'Gonti, Lord of Luxury', 'Thief of Sanity',
    'Deadly Cover-Up', 'Hill Giant', 'Grizzly Bears', 'Serra Angel',
    'Wave of Vitriol',
    'Dwarven Recruiter', 'Natural Balance', 'Dwarven Warriors',
    'Slimefoot and Squee',
    'Elspeth Conquers Death', 'The World Spell', 'Jace Beleren',
    'Rushing-Tide Zubera', 'Sickle Ripper', 'Murder', 'Regenerate',
    'Necravolver', 'Rakavolver',
    'Void Winnower', 'Blaze', 'Bonecrusher Giant // Stomp',
    'Pir, Imaginative Rascal', 'The Eldest Reborn',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const [jace] = await loadCommanderCardProfiles(['Jace Beleren'])
    cards.set('Jace Beleren', jace)
  })
  const table = () => familyTable(cards) as any

  describe('RV37S Oreskos Explorer', () => {
    it('shuffles the library even when no opponent controls more lands than you (X = 0)', () => {
      const game = table()
      game.put(1, 'Plains', 'my-plains')
      game.put(2, 'Forest', 'their-forest')
      game.seats[0].mainDeck = []
      for (let i = 0; i < 6; i += 1) game.put(1, 'Plains', `p-${i}`, 'mainDeck')
      const beforeOrder = game.seats[0].mainDeck.map((c: any) => c.id)
      const cast = game.cast('Oreskos Explorer')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // Resolve creature spell -> ETB trigger goes on stack -> resolve ETB trigger
      game.resolve()
      const resolved: any = (resolveTopOfStack as any)(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(game.seats[0].pendingLandcycling).toBeFalsy()
      expect(resolved.events?.some((e: any) => e.type === 'library-shuffled' && e.seatId === 1)).toBe(true)
      expect(game.seats[0].mainDeck.map((c: any) => c.id).sort()).toEqual(beforeOrder.sort())
    })

    it('allows declining the search when an opponent controls more lands (up to X)', () => {
      const game = table()
      game.put(2, 'Forest', 'f1'); game.put(2, 'Forest', 'f2')
      game.seats[0].mainDeck = []
      game.put(1, 'Plains', 'p1', 'mainDeck'); game.put(1, 'Island', 'i1', 'mainDeck')
      const cast = game.cast('Oreskos Explorer')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve() // creature enters -> ETB trigger
      game.resolve() // ETB opens optional search
      expect(game.seats[0].pendingLandcycling?.optionalSearch).toBe(true)
      const declined: any = resolveLandcycling(game.seats[0], null, Math.random, true, game.state, game.seats)
      expect(declined.ok, declined.error).toBe(true)
      expect(game.zone(1, 'handCards')).not.toContain('p1')
      expect(game.zone(1, 'mainDeck')).toContain('p1')
    })
  })

  describe('RV37S Gonti and Thief of Sanity face-down exile', () => {
    it('exiles the chosen card face down', () => {
      const game = table()
      game.seats[1].mainDeck = []
      game.put(2, 'Hill Giant', 'g1', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'g2', 'mainDeck')
      game.put(2, 'Serra Angel', 'g3', 'mainDeck')
      game.put(2, 'Forest', 'g4', 'mainDeck')
      game.run('Gonti, Lord of Luxury', {}, {}, ['2', 'g3'])
      const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'g3')
      expect(exiled).toBeDefined()
      expect(exiled.faceDown).toBe(true)
    })

    it('Thief of Sanity exiles the chosen card face down', () => {
      const game = table()
      game.put(1, 'Thief of Sanity', 'thief'); ready(game, 'thief')
      game.seats[1].mainDeck = []
      game.put(2, 'Hill Giant', 't1', 'mainDeck')
      game.put(2, 'Grizzly Bears', 't2', 'mainDeck')
      game.put(2, 'Serra Angel', 't3', 'mainDeck')
      game.attack('thief'); game.drain(); game.dealCombatDamage(); game.drain(['t2'])
      const exiled = game.seats[1].exileCards.find((c: any) => c.id === 't2')
      expect(exiled).toBeDefined()
      expect(exiled.faceDown).toBe(true)
    })
  })

  describe('RV37S Deadly Cover-Up', () => {
    it('lets you choose only a subset ("any number") of matching cards and draws only for those exiled from hand', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.put(2, 'Hill Giant', 'opp-gy', 'graveyardCards')
      game.put(2, 'Forest', 'opp-gy-2', 'graveyardCards')
      game.put(2, 'Hill Giant', 'opp-hand-1', 'handCards')
      game.put(2, 'Hill Giant', 'opp-hand-2', 'handCards')
      game.seats[1].mainDeck = []
      game.put(2, 'Forest', 'opp-draw-1', 'mainDeck')
      game.put(2, 'Island', 'opp-draw-2', 'mainDeck')
      game.mana()
      const cast = game.castRaw(1, 'Deadly Cover-Up', 'dc-1', {}, { costs: { optional: ['evidence'], payments: [{ cardIds: ['gy-angel', 'gy-giant'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      // Exile opp-gy, then choose ONLY opp-hand-1 (leaving opp-hand-2 in hand).
      game.drain([['opp-gy'], ['opp-hand-1']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['opp-gy', 'opp-hand-1']))
      expect(game.zone(2, 'exileCards')).not.toContain('opp-hand-2')
      expect(game.zone(2, 'handCards')).toContain('opp-hand-2')
      expect(game.zone(2, 'handCards').length).toBe(2) // opp-hand-2 + 1 drawn card
    })

    it('in a 3-seat game where opponent 2 has an empty graveyard, directly offers opponent 3\'s graveyard card', () => {
      const game = table()
      // Add seat 3 as a second opponent
      game.seats.push({
        ...structuredClone(game.seats[1]),
        id: 3,
        resumeToken: 'seat-3',
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
        exileCards: [],
        mainDeck: [],
      })
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.put(3, 'Grizzly Bears', 's3-gy', 'graveyardCards')
      game.put(3, 'Island', 's3-gy-2', 'graveyardCards')
      game.put(3, 'Grizzly Bears', 's3-hand', 'handCards')
      game.put(3, 'Forest', 's3-lib', 'mainDeck')
      game.mana()
      const cast = game.castRaw(1, 'Deadly Cover-Up', 'dc-3p', {}, { costs: { optional: ['evidence'], payments: [{ cardIds: ['gy-angel', 'gy-giant'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['s3-gy'], ['s3-hand']])
      expect(game.zone(3, 'exileCards')).toEqual(expect.arrayContaining(['s3-gy', 's3-hand']))
      expect(game.zone(3, 'handCards')).toEqual(['s3-lib'])
    })
  })

  describe('RV37S Wave of Vitriol', () => {
    it('sacrifices a basic land that is also an artifact and counts it toward the basic-land search', () => {
      const game = table()
      const artForest = game.put(1, 'Forest', 'art-forest')
      artForest.type_line = 'Basic Artifact Land — Forest'
      game.seats[0].mainDeck = []
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.run('Wave of Vitriol', {}, {}, ['p1'])
      expect(game.zone(1, 'graveyardCards')).toContain('art-forest')
      expect(game.zone(1, 'battlefieldCards')).toContain('p1')
    })
  })

  describe('RV37S library search decline preserves shuffle and libraryTopCards', () => {
    it('Dwarven Recruiter declining after finding one Dwarf still places it on top of the shuffled library', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Dwarven Warriors', 'dw1', 'mainDeck')
      game.put(1, 'Dwarven Warriors', 'dw2', 'mainDeck')
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Island', 'i1', 'mainDeck')
      const cast = game.cast('Dwarven Recruiter')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve() // creature enters -> ETB trigger
      game.resolve() // ETB opens search
      // Find first Dwarf
      const step1: any = resolveLandcycling(game.seats[0], 'dw1', Math.random, false, game.state, game.seats)
      expect(step1.ok, step1.error).toBe(true)
      expect(game.seats[0].pendingLandcycling).toBeDefined()
      // Decline remaining search
      const step2: any = resolveLandcycling(game.seats[0], null, Math.random, true, game.state, game.seats)
      expect(step2.ok, step2.error).toBe(true)
      expect(game.seats[0].pendingLandcycling).toBeFalsy()
      // dw1 must be on top of the library (last element of mainDeck)
      expect(game.seats[0].mainDeck.at(-1)?.id).toBe('dw1')
      expect(step2.declined).toBe(true)
    })
  })

  describe('RV37S Slimefoot and Squee', () => {
    it('can sacrifice a noncreature Saproling permanent to activate its graveyard ability', () => {
      const game = table()
      game.put(1, 'Slimefoot and Squee', 'squee', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      // Noncreature permanent with Saproling subtype (e.g. a Kindred Enchantment — Saproling)
      const sap = game.put(1, 'Plains', 'noncreature-sap')
      sap.type_line = 'Kindred Enchantment — Saproling'
      game.mana()
      const result = game.activate('squee', { index: 0, targetCardIds: ['bears'], costPayments: [{ cardIds: ['noncreature-sap'] }] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('noncreature-sap')
      expect(game.onBattlefield(1, 'squee')).toBeDefined()
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
    })
  })

  describe('RV37S uncast/graveyard planeswalker entry initializes loyalty', () => {
    it('Elspeth Conquers Death chapter III returns a planeswalker with its starting loyalty + 1', () => {
      const game = table()
      game.put(1, 'Jace Beleren', 'jace', 'graveyardCards')
      const ecd = game.put(1, 'Elspeth Conquers Death', 'ecd')
      ecd.loreCounters = 2
      game.state.activeSeatId = 1; game.state.phase = 'beginning'; game.state.step = 'draw'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(adv.ok, adv.error).toBe(true)
      Object.assign(game.state, adv.turnState)
      game.drain(['jace', 'loyalty'])
      const returned = game.onBattlefield(1, 'jace')
      expect(returned).toBeDefined()
      // Jace Beleren printed loyalty 3 + 1 extra loyalty counter from ECD III = 4
      expect(returned.numberCounter).toBe(4)
      performStateBasedActions(game.seats, game.state)
      expect(game.onBattlefield(1, 'jace')).toBeDefined()
    })

    it('The World Spell chapter III puts a planeswalker from hand onto the battlefield with starting loyalty', () => {
      const game = table()
      game.put(1, 'Jace Beleren', 'jace', 'handCards')
      game.put(1, 'Forest', 'f1', 'handCards')
      const spell = game.put(1, 'The World Spell', 'world')
      spell.loreCounters = 2
      game.state.activeSeatId = 1; game.state.phase = 'beginning'; game.state.step = 'draw'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(adv.ok, adv.error).toBe(true)
      Object.assign(game.state, adv.turnState)
      game.drain([['jace']])
      const entered = game.onBattlefield(1, 'jace')
      expect(entered).toBeDefined()
      expect(entered.numberCounter).toBe(3)
      performStateBasedActions(game.seats, game.state)
      expect(game.onBattlefield(1, 'jace')).toBeDefined()
    })
  })

  describe('RV37S Rushing-Tide Zubera damage tracking', () => {
    it('counts wither combat damage (-1/-1 counters) and remembers damage after regeneration', () => {
      // 1) Wither damage: Sickle Ripper (2/1 wither) deals 2 + 2 = 4 damage (or two Sickle Rippers deal 4 wither damage)
      const witherGame = table()
      const zub = witherGame.put(1, 'Rushing-Tide Zubera', 'zubera'); ready(witherGame, 'zubera')
      zub.plusOneCounters = 2 // 5/5 so it survives 2 wither damage, then 2 more kills it with 4 wither damage total
      witherGame.put(2, 'Sickle Ripper', 'rip1')
      witherGame.put(2, 'Sickle Ripper', 'rip2')
      const handBefore = witherGame.seats[0].handCards.length
      witherGame.attack('zubera'); witherGame.drain(); witherGame.runTo('declareBlockers')
      expect(declareBlocker(witherGame.seats, witherGame.state, 2, 'rip1', 'zubera').ok).toBe(true)
      expect(declareBlocker(witherGame.seats, witherGame.state, 2, 'rip2', 'zubera').ok).toBe(true)
      witherGame.runTo('combatDamage')
      const dmg = resolveCombatDamage(witherGame.seats, witherGame.state)
      expect(dmg.ok, dmg.error).toBe(true)
      witherGame.trigger(dmg.events ?? [])
      // Zubera took 4 wither damage (now 1/1), kill it with Murder -> draws 3 cards!
      witherGame.run('Murder', { targetCardId: 'zubera' })
      expect(witherGame.seats[0].handCards.length).toBe(handBefore + 3)

      // 2) Regeneration clears damageMarked, but damageMarkedThisTurn persists until cleanup!
      const regenGame = table()
      const z2 = regenGame.put(1, 'Rushing-Tide Zubera', 'zub2')
      z2.plusOneCounters = 3 // 6/6 so 4 damage won't kill it before regeneration
      regenGame.run('Regenerate', { targetCardId: 'zub2' })
      regenGame.run('Blaze', { targetCardId: 'zub2' }, { xValue: 4 })
      expect(regenGame.find('zub2').damageMarked).toBe(4)
      // Murder triggers regeneration shield (clears damageMarked to 0, preserves nonMarkedDamageThisTurn)
      regenGame.run('Murder', { targetCardId: 'zub2' })
      expect(regenGame.onBattlefield(1, 'zub2')).toBeDefined()
      expect(regenGame.find('zub2').damageMarked ?? 0).toBe(0)
      expect(regenGame.find('zub2').nonMarkedDamageThisTurn).toBe(4)
      // Second Murder actually kills it in the same turn -> still draws 3 cards!
      const hand2 = regenGame.seats[0].handCards.length
      regenGame.run('Murder', { targetCardId: 'zub2' })
      expect(regenGame.seats[0].handCards.length).toBe(hand2 + 3)
    })
  })

  describe('RV37S Necravolver and Rakavolver oncePerBatch combat damage trigger', () => {
    it('Necravolver triggers only once when dealing combat damage to two blockers simultaneously', () => {
      const game = table()
      game.run('Necravolver', {}, { costs: { optional: ['kickerA', 'kickerB'] } }) // 5/5 trample + lifegain trigger
      ready(game, 'Necravolver-spell')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')
      const lifeBefore = game.seats[0].lifeTotal
      game.attack('Necravolver-spell'); game.drain(); game.runTo('declareBlockers')
      expect(declareBlocker(game.seats, game.state, 2, 'b1', 'Necravolver-spell').ok).toBe(true)
      expect(declareBlocker(game.seats, game.state, 2, 'b2', 'Necravolver-spell').ok).toBe(true)
      game.dealCombatDamage()
      // Only ONE lifegain trigger on the stack, not two or three!
      expect(game.state.stack.length).toBe(1)
      game.drain()
      // Should gain 5 (total damage dealt in combat), or single trigger amount — crucially NOT double-triggered
      expect(game.seats[0].lifeTotal).toBeGreaterThan(lifeBefore)
      expect(game.seats[0].lifeTotal).toBeLessThanOrEqual(lifeBefore + 5)
    })
  })

  describe('RV37S Void Winnower X spells and Adventure faces', () => {
    it('counts announced X in mana value for cantCastFilters', () => {
      const game = table()
      game.put(1, 'Void Winnower', 'winnower')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      // Blaze ({X}{R}): X=1 -> MV 2 (even, blocked); X=2 -> MV 3 (odd, allowed)
      expect(game.castRaw(2, 'Blaze', 'blaze-even', { targetSeatId: 1 }, { xValue: 1 }).ok).toBe(false)
      expect(game.castRaw(2, 'Blaze', 'blaze-odd', { targetSeatId: 1 }, { xValue: 2 }).ok).toBe(true)
    })

    it('uses the Adventure face mana value when casting an Adventure spell', () => {
      const game = table()
      game.put(1, 'Void Winnower', 'winnower')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      // Bonecrusher Giant (MV 3, odd) // Stomp (MV 2, even): Stomp blocked, creature allowed
      expect(game.castRaw(2, 'Bonecrusher Giant // Stomp', 'stomp-1', { targetSeatId: 1 }, { castAsAdventure: true }).ok).toBe(false)
      expect(game.castRaw(2, 'Bonecrusher Giant // Stomp', 'giant-1', {}).ok).toBe(true)
    })
  })

  describe('RV37S Pir, Imaginative Rascal counter replacement paths', () => {
    it('adds +1 loyalty on planeswalker entry and on +N loyalty activation', () => {
      const game = table()
      game.put(1, 'Pir, Imaginative Rascal', 'pir')
      game.run('Jace Beleren')
      const jace = game.onBattlefield(1, 'Jace Beleren-spell')
      expect(jace.numberCounter).toBe(4) // 3 + 1
      // Activate +2 ability -> puts 3 loyalty counters (4 -> 7)
      const act = game.activate('Jace Beleren-spell', { index: 0 })
      expect(act.ok, act.error).toBe(true)
      expect(jace.numberCounter).toBe(7)
    })

    it('adds +1 lore counter on Saga entry and on precombat main lore counter', () => {
      const game = table()
      game.put(1, 'Pir, Imaginative Rascal', 'pir')
      game.run('The Eldest Reborn')
      const saga = game.onBattlefield(1, 'The Eldest Reborn-spell')
      expect(saga.loreCounters).toBe(2) // 1 + 1 on entry
      game.state.activeSeatId = 1; game.state.phase = 'beginning'; game.state.step = 'draw'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(adv.ok, adv.error).toBe(true)
      Object.assign(game.state, adv.turnState)
      expect(saga.loreCounters).toBe(4) // +2 instead of +1 on precombat main
    })

    it('adds +1 counter on graveyard return counters (Call of the Death-Dweller / Elspeth Conquers Death)', () => {
      const game = table()
      game.put(1, 'Pir, Imaginative Rascal', 'pir')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      const ecd = game.put(1, 'Elspeth Conquers Death', 'ecd')
      ecd.loreCounters = 2
      game.state.activeSeatId = 1; game.state.phase = 'beginning'; game.state.step = 'draw'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(adv.ok, adv.error).toBe(true)
      Object.assign(game.state, adv.turnState)
      game.drain(['bears'])
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(2) // 1 + 1
    })
  })
})

describe("rv38-round-38-merge-review", () => {
  const castSpell = __imp_0_castSpell
  // RV38: regression tests for all 19 verified Round 38 merge-review fixes.
  const NAMES = [
    "Joshua, Phoenix's Dominant // Phoenix, Warden of Fire",
    'Hidetsugu Consumes All // Vessel of the All-Consuming',
    'Sun-Blessed Guardian // Furnace-Blessed Conqueror',
    "Katilda, Dawnhart Martyr // Katilda's Rising Dawn",
    'Rise // Fall',
    'Response // Resurgence',
    'Invasion of Eldraine // Prickle Faeries',
    'Moorland Rescuer',
    'Soulfire Eruption',
    'Ancient Cellarspawn',
    "Archmage's Newt",
    'Cast Through Time',
    'Serra Paragon',
    'Extract Power',
    'Robber of the Rich',
    'Ride the Avalanche',
    'Roshan, Hidden Magister',
    'Raphael, Most Attitude',
    'Deathmist Raptor',
    'Break Open',
    'Ashcloud Phoenix',
    'Grizzly Bears',
    'Hill Giant',
    'Craw Wurm',
    'Serra Angel',
    'Crib Swap',
    'Nameless Inversion',
    'Lightning Bolt',
    'Opt',
    'Jace Beleren',
    'Holy Strength',
    'Plains',
    'Island',
    'Mountain',
    'Forest',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const profiles = await loadCommanderCardProfiles([
      "Joshua, Phoenix's Dominant // Phoenix, Warden of Fire",
      'Hidetsugu Consumes All // Vessel of the All-Consuming',
      'Sun-Blessed Guardian // Furnace-Blessed Conqueror',
      "Katilda, Dawnhart Martyr // Katilda's Rising Dawn",
      'Rise // Fall',
      'Response // Resurgence',
      'Invasion of Eldraine // Prickle Faeries',
      'Jace Beleren',
    ])
    for (const profile of profiles) cards.set(profile.name, { ...cards.get(profile.name), ...profile })
  })
  const table = () => familyTable(cards) as any

  describe('RV38 Round 38 merge-review fixes', () => {
    it('Joshua / Phoenix Chapter III enforces maxTotalManaValue <= 6 on triggered targets', () => {
      const game = table()
      const phoenix = game.put(1, "Joshua, Phoenix's Dominant // Phoenix, Warden of Fire", 'phoenix')
      setTransformed(phoenix, true)
      phoenix.loreCounters = 3
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards') // MV 4
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards') // MV 5 (total 9 > 6)
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards') // MV 2 (4 + 2 = 6)

      game.trigger([{ type: 'saga-chapter', cardId: 'phoenix', seatId: 1, chapterNumber: 3 }])
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      // Rejects total MV 9 > 6
      const bad = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['giant', 'angel'] }, getBattlefieldTriggeredAbilities)
      expect(bad.ok).toBe(false)

      // Accepts total MV 6 (4 + 2) on a clean choice
      const game2 = table()
      const phoenix2 = game2.put(1, "Joshua, Phoenix's Dominant // Phoenix, Warden of Fire", 'phoenix')
      setTransformed(phoenix2, true)
      phoenix2.loreCounters = 3
      game2.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game2.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game2.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game2.trigger([{ type: 'saga-chapter', cardId: 'phoenix', seatId: 1, chapterNumber: 3 }])
      const ok = resolvePendingKeywordChoice(game2.seats, game2.state, 1, { cardIds: ['giant', 'bear'] }, getBattlefieldTriggeredAbilities)
      expect(ok.ok, ok.error).toBe(true)
      game2.drain()
      expect(game2.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game2.zone(1, 'battlefieldCards')).toContain('bear')
      expect(game2.zone(1, 'graveyardCards')).toContain('angel')
    })

    it('Vessel of the All-Consuming triggers only once per simultaneous trample combat damage batch (CR 510.2)', () => {
      const game = table()
      const vessel = game.put(1, 'Hidetsugu Consumes All // Vessel of the All-Consuming', 'vessel')
      setTransformed(vessel, true)
      game.put(2, 'Grizzly Bears', 'blocker')
      const queued = game.trigger([
        { type: 'damage-dealt', sourceCardId: 'vessel', sourceControllerSeatId: 1, targetCardId: 'blocker', targetIsCreature: true, amount: 2, combatDamage: true },
        { type: 'damage-dealt', sourceCardId: 'vessel', sourceControllerSeatId: 1, targetSeatId: 2, amount: 1, combatDamage: true },
      ])
      expect(queued).toBe(1)
      game.drain()
      expect(vessel.plusOneCounters).toBe(1)
    })

    it('Furnace-Blessed Conqueror uses LKI +1/+1 counters and keeps sacrifice trigger across skipped end steps', () => {
      const game = table()
      const conq = game.put(1, 'Sun-Blessed Guardian // Furnace-Blessed Conqueror', 'conq')
      setTransformed(conq, true)
      conq.plusOneCounters = 3
      game.trigger([{ type: 'creature-attacks', cardId: 'conq', seatId: 1, defenderSeatId: 2 }])
      recordLastKnownInformation(game.state, 'conq', deriveCardCharacteristics(conq, [], game.seats, game.state), conq, 1)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'conq')
      game.drain()
      const copy = game.seats[0].battlefieldCards.find((c: any) => c.isToken)
      expect(copy?.plusOneCounters).toBe(3)
      const delayed = (game.state.delayedTriggers ?? []).find((t: any) => t.when?.events?.includes('turn-end-step-begins'))
      expect(delayed?.expires).toBeUndefined()
    })

    it('Katilda, Dawnhart Martyr front face has Flying, Lifelink, and Protection from Vampires at runtime', () => {
      const game = table()
      const katilda = game.put(1, "Katilda, Dawnhart Martyr // Katilda's Rising Dawn", 'katilda')
      const chars = deriveCardCharacteristics(katilda, game.state.continuousEffects ?? [], game.seats, game.state)
      const lower = chars.keywords.map((k: string) => k.toLowerCase())
      expect(lower).toContain('flying')
      expect(lower).toContain('lifelink')
      expect(lower).toContain('protection from vampires')
    })

    it('Rise // Fall (Rise) still returns remaining legal target when the other target becomes illegal (CR 608.2b)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      const bf = game.put(2, 'Hill Giant', 'bf-giant')
      const cast = game.cast('Rise // Fall', { targetCardId: 'gy-bear', secondTargetCardId: 'bf-giant' }, { splitFaceIndex: 0 })
      expect(cast.ok, cast.error).toBe(true)
      // Make bf-giant illegal (Hexproof) before resolution
      bf.keywords = [...(bf.keywords ?? []), 'Hexproof']
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('gy-bear')
      expect(game.zone(2, 'battlefieldCards')).toContain('bf-giant')
    })

    it('Response // Resurgence queues extraCombatAndMain when cast during an opponent main phase', () => {
      const game = table()
      const rr = game.put(1, 'Response // Resurgence', 'rr', 'handCards')
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      game.state.prioritySeatId = 1
      // Grant flash so Resurgence (sorcery) can be cast on opponent's main phase
      addPlayerEffect(game.state, { kind: 'castWithFlash', seatId: 1, expires: 'endOfTurn' })
      const cast: any = castSpell(game.seats, game.state, 1, 'rr', getCardSpellDefinition(rr, 1), {}, getBattlefieldTriggeredAbilities, { splitFaceIndex: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.state.additionalCombatPhasesPending ?? 0).toBeGreaterThanOrEqual(1)
      expect(game.state.additionalMainPhasesPending ?? 0).toBeGreaterThanOrEqual(1)
    })

    it('Prickle Faeries checks hand size <= 2 on resolution (CR 603.4 intervening-if)', () => {
      const game = table()
      const faeries = game.put(1, 'Invasion of Eldraine // Prickle Faeries', 'faeries')
      setTransformed(faeries, true)
      game.seats[1].handCards = []
      game.put(2, 'Island', 'h1', 'handCards')
      game.put(2, 'Island', 'h2', 'handCards')
      expect(game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])).toBe(1)
      // Opponent draws to 3 cards before resolution -> intervening-if fails
      game.put(2, 'Island', 'h3', 'handCards')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('Moorland Rescuer chooseObjects maxTotalPower reads graveyard creature power instead of 0', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'g1', 'graveyardCards') // 3/3
      game.put(1, 'Craw Wurm', 'w1', 'graveyardCards') // 6/4
      const cont = createContinuation([{
        do: 'chooseObjects', chooser: 'you', bind: 'picked', min: 0, max: 99, maxTotalPower: 4,
        prompt: 'Pick creatures total power <= 4.',
        from: { cards: { player: 'you', zones: [{ zone: 'graveyard', where: { types: ['Creature'] } }] } },
      }])
      const res = runContinuation({ seats: game.seats, turnState: game.state, stackObject: { controllerSeatId: 1 }, events: [] }, cont)
      expect(res.status).toBe('waiting')
      const g1Opt = res.decision.options.find((o: any) => o.id === 'g1')
      const w1Opt = res.decision.options.find((o: any) => o.id === 'w1')
      expect(g1Opt?.power).toBe(3)
      expect(w1Opt?.power).toBe(6)
    })

    it('Soulfire Eruption cast with 0 targets exiles no cards from library', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Hill Giant', 'top-card', 'mainDeck')
      const cast = game.cast('Soulfire Eruption', { targetCardIds: [], targetSeatIds: [] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'mainDeck')).toContain('top-card')
      expect(game.zone(1, 'exileCards')).toHaveLength(0)
    })

    it('Ancient Cellarspawn recognizes Kindred Changeling spells via hasCreatureSubtype', () => {
      const game = table()
      const crib = game.put(1, 'Crib Swap', 'crib', 'handCards')
      const inv = game.put(1, 'Nameless Inversion', 'inv', 'handCards')
      expect(hasCreatureSubtype(crib, 'Demon')).toBe(true)
      expect(hasCreatureSubtype(inv, 'Horror')).toBe(true)
      expect(hasCreatureSubtype(inv, 'Nightmare')).toBe(true)
    })

    it("Archmage's Newt grants flashback {0} using LKI saddled state if it leaves before resolution", () => {
      const game = table()
      const newt = game.put(1, "Archmage's Newt", 'newt')
      newt.saddledTurnNumber = game.state.turnNumber
      game.put(1, 'Opt', 'opt', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'newt', sourceControllerSeatId: 1, targetSeatId: 2, amount: 2, combatDamage: true }])
      if (game.state.pendingKeywordChoice) {
        expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['opt'], value: 'opt' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }
      recordLastKnownInformation(game.state, 'newt', deriveCardCharacteristics(newt, [], game.seats, game.state), newt, 1)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'newt')
      game.drain()
      const opt = game.seats[0].graveyardCards.find((c: any) => c.id === 'opt')
      expect(opt?.graveyardFlashbackGrant?.manaCost).toEqual({ generic: 0 })
    })

    it('Cast Through Time triggers rebound-upkeep-begins for granted Rebound spells without printed Rebound', () => {
      const game = table()
      game.put(1, 'Cast Through Time', 'ctt')
      const opt = game.put(1, 'Opt', 'opt', 'exileCards')
      opt.reboundDue = true
      opt.reboundControllerSeatId = 1
      const queued = game.trigger([{
        type: 'rebound-upkeep-begins', cardId: 'opt', seatId: 1,
        name: opt.name, typeLine: opt.type_line, scryfallUri: opt.scryfall_uri ?? 'https://scryfall.com/card/opt',
        keywords: [], reboundDue: true, reboundControllerSeatId: 1,
      }])
      expect(queued).toBe(1)
    })

    it('Serra Paragon diesExileAndGainLife triggers when a 0-loyalty planeswalker or unattached Aura goes to graveyard via SBA', () => {
      const game = table()
      const jace = game.put(1, 'Jace Beleren', 'jace')
      jace.loyaltyCounters = 0
      jace.numberCounter = 0
      jace.diesExileAndGainLife = 2
      const aura = game.put(1, 'Holy Strength', 'aura')
      aura.attachedToCardId = 'gone-creature'
      aura.diesExileAndGainLife = 2
      const sba = performStateBasedActions(game.seats, game.state)
      expect(game.trigger(sba.events)).toBe(2)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('jace')
      expect(game.zone(1, 'exileCards')).toContain('aura')
      expect(game.seats[0].lifeTotal).toBe(24)
    })

    it('Extract Power lets you play a land exiled with its free unbounded play permission', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.seats[1].mainDeck = []
      game.put(1, 'Plains', 'p1', 'mainDeck')
      game.put(2, 'Island', 'i2', 'mainDeck')
      game.run('Extract Power')
      expect(game.zone(1, 'exileCards')).toContain('p1')
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      game.state.prioritySeatId = 1
      const played: any = playBasicLand(game.seats, game.state, 1, 'p1', { sourceZone: 'landImpulse' })
      expect(played.ok, played.error).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toContain('p1')
    })

    it('Robber of the Rich triggers when attacking a planeswalker and enforces CR 603.4 intervening-if', () => {
      const game = table()
      const robber = game.put(1, 'Robber of the Rich', 'robber')
      robber.enteredTurnNumber = 0
      game.put(2, 'Jace Beleren', 'jace')
      game.seats[0].handCards = []
      game.seats[1].handCards = []
      game.seats[1].mainDeck = []
      game.put(2, 'Mountain', 'top-m', 'mainDeck')
      // Equal hands (0 vs 0): does NOT trigger (CR 603.4)
      expect(game.trigger([{ type: 'creature-attacks', cardId: 'robber', seatId: 1, defenderSeatId: 2, targetCardId: 'jace' }])).toBe(0)
      // Defending player has more cards (1 > 0) while attacking their planeswalker: triggers and exiles top
      game.put(2, 'Island', 'opp-h1', 'handCards')
      expect(game.trigger([{ type: 'creature-attacks', cardId: 'robber', seatId: 1, defenderSeatId: 2, targetCardId: 'jace' }])).toBe(1)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('top-m')
    })

    it('Ride the Avalanche delayed trigger targets on the stack and refuses Hexproof opponent creatures', () => {
      const game = table()
      const hex = game.put(2, 'Grizzly Bears', 'hex-bear')
      hex.keywords = ['Hexproof']
      const legal = game.put(1, 'Grizzly Bears', 'my-bear')
      game.run('Ride the Avalanche')
      const cast = game.cast('Hill Giant') // MV 4
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      // Rejects Hexproof opponent creature
      const bad = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['hex-bear'], value: 'hex-bear' }, getBattlefieldTriggeredAbilities)
      expect(bad.ok).toBe(false)
      // Accepts legal creature and puts 4 +1/+1 counters
      const ok = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['my-bear'], value: 'my-bear' }, getBattlefieldTriggeredAbilities)
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      expect(legal.plusOneCounters).toBe(4)
    })

    it('Roshan, Hidden Magister makes creature spells you control on the stack Assassins', () => {
      const game = table()
      game.put(1, 'Roshan, Hidden Magister', 'roshan')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const cast = game.cast('Grizzly Bears')
      expect(cast.ok, cast.error).toBe(true)
      const spellObj = game.state.stack.find((s: any) => s.cardSnapshot?.name === 'Grizzly Bears')
      const chars = deriveCardCharacteristics(spellObj.cardSnapshot, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.typeLine).toMatch(/Assassin/)
    })

    it('Raphael, Most Attitude grants a fresh maxCasts: 1 castGroup on a second attack trigger in the same turn', () => {
      const game = table()
      game.put(1, 'Raphael, Most Attitude', 'raph')
      const p1 = game.put(1, 'Plains', 'ex1', 'exileCards')
      const p2 = game.put(1, 'Mountain', 'ex2', 'exileCards')
      p1.exiledWithCardId = 'raph'
      p2.exiledWithCardId = 'raph'
      game.trigger([{ type: 'creature-attacks', cardId: 'raph', seatId: 1, defenderSeatId: 2 }])
      game.drain()
      const firstGroup = p1.landImpulsePermission?.castGroup
      expect(typeof firstGroup).toBe('string')
      // Second attack trigger in same turn creates a distinct stackObject.id -> distinct castGroup
      game.trigger([{ type: 'creature-attacks', cardId: 'raph', seatId: 1, defenderSeatId: 2 }])
      game.drain()
      const secondGroup = p2.landImpulsePermission?.castGroup
      expect(typeof secondGroup).toBe('string')
      expect(secondGroup).not.toBe(firstGroup)
    })

    it("turnFaceUp by an opponent's spell triggers the permanent's controller's Deathmist Raptor, not the opponent's", () => {
      const game = table()
      game.put(2, 'Deathmist Raptor', 'raptor', 'graveyardCards')
      const facedown = game.put(2, 'Grizzly Bears', 'fd')
      facedown.isFlipped = true
      facedown.isMorphedFaceDown = true
      game.run('Break Open', { targetCardId: 'fd' }, {}, ['0'])
      expect(game.zone(2, 'battlefieldCards')).toContain('raptor')
    })

    it('Ashcloud Phoenix dying while face down does NOT trigger its printed dies ability (CR 708.8)', () => {
      const game = table()
      const phx = game.put(1, 'Ashcloud Phoenix', 'phx')
      phx.isFlipped = true
      phx.isMorphedFaceDown = true
      game.kill('phx')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('phx')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('phx')
    })
  })
})
