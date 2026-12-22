// Consolidated test suite (8 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { queueTriggeredAbilities as __imp_1_queueTriggeredAbilities, resolvePendingKeywordChoice as __imp_2_resolvePendingKeywordChoice, activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice as __imp_3_resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities as __imp_0_queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { expireEndOfTurnEffects, performStateBasedActions } from '../server/rules-state.mjs'
import { moveCardToHand } from '../server/table/card-movement.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { authoredByNames } from './support/compiled'
import { table as baseTable } from './support/c3-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("au1-enchant-lines", () => {
  const family = authoredByNames(["Confiscate","Lay Claim","Volition Reins","Indestructibility","Faith's Fetters","Frenzied Fugue","Suppression Bonds","Nahiri's Binding","Mists of Littjara","Flood the Engine","Aether Meltdown","Silken Strength","Song of Stupefaction","Aerial Modification","Siege Modification","Steal Enchantment","Betrayal","Controlled Instincts","Encase in Ice","Mind Harness","Call to Serve","Entangling Vines","Glimmerdust Nap","Roots","Trapped in the Tower","Domineer","Threads of Disloyalty","Lion Umbra","Animate Wall","Awaken the Ancient","Spreading Algae","Brink of Disaster","Dimensional Exile","Ossification","Hardlight Containment","Caribou Range","Mystic Might","Twisted Embrace","Quiet Disrepair"])

  // AU1: Auras that enchant something other than "creature", "land" or "artifact": what they may target, and that they stay only there.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Mountain', 'Swamp', 'Island', 'Sol Ring', 'Ornithopter', 'Glorious Anthem', 'Jace Beleren', 'Smuggler\'s Copter', 'Walking Corpse', 'Wall of Wood',
    'Wall of Stone', 'Prodigal Sorcerer', 'Goblin Piker', 'Wastes', 'Steam Vents']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  // Seat 1: bears, ring, forest. Seat 2: angel, giant (red), corpse (black), thopter (artifact), anthem, copter, mountain, swamp, island, vents, jace.
  function table() {
    const game = familyTable(cards)
    for (const [seat, name, id] of [[1, 'Grizzly Bears', 'bears'], [1, 'Sol Ring', 'ring'], [1, 'Forest', 'forest'], [2, 'Serra Angel', 'angel'], [2, 'Hill Giant', 'giant'], [2, 'Walking Corpse', 'corpse'], [2, 'Ornithopter', 'thopter'],
      [2, 'Glorious Anthem', 'anthem'], [2, 'Smuggler\'s Copter', 'copter'], [2, 'Mountain', 'mountain'], [2, 'Swamp', 'swamp'], [2, 'Steam Vents', 'vents'], [2, 'Jace Beleren', 'jace']] as const) game.put(seat, name, id)
    game.find('jace').loyaltyCounters = 3
    // Without the other player's pump, for plain sizes.
    game.seats[1].battlefieldCards.splice(game.seats[1].battlefieldCards.findIndex((card: any) => card.id === 'anthem'), 1)
    const size = (id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const has = (id: string, keyword: string) => game.view(game.find(id)).keywords.some((entry: string) => entry.toLowerCase() === keyword.toLowerCase())
    const sba = () => { refreshBattlefieldRuleEffects(game.seats, game.state); performStateBasedActions(game.seats, game.state) }
    const aura = (name: string, targetCardId: string, answers: any[] = []) => { game.run(name, { targetCardId }, {}, answers); sba(); return `${name}-spell` }
    const refuses = (name: string, ...ids: string[]) => { for (const id of ids) expect(game.cast(name, { targetCardId: id }).ok, `${name} on ${id}`).toBe(false) }
    const view = (id: string) => game.view(game.find(id))
    return { ...game, size, has, sba, aura, refuses, look: view }
  }
  type Game = ReturnType<typeof table>

  describe('AU1 what they may enchant', () => {
    const lines: [string, string[], string[]][] = [
      ['Suppression Bonds', ['angel', 'ring', 'jace'], ['forest', 'mountain']], ['Nahiri\'s Binding', ['angel', 'jace'], ['ring', 'forest']], ['Mists of Littjara', ['angel', 'copter'], ['ring', 'forest']], ['Betrayal', ['angel'], ['bears', 'ring']],
      ['Controlled Instincts', ['giant', 'bears'], ['angel', 'corpse']], ['Call to Serve', ['angel', 'bears'], ['corpse', 'ring']], ['Roots', ['giant'], ['angel', 'thopter']], ['Trapped in the Tower', ['giant'], ['angel']],
      ['Domineer', ['thopter'], ['angel', 'ring']], ['Awaken the Ancient', ['mountain', 'vents'], ['forest', 'angel']], ['Brink of Disaster', ['angel', 'forest'], ['ring']], ['Dimensional Exile', ['forest'], ['mountain', 'vents', 'ring']],
      ['Hardlight Containment', ['ring'], ['thopter', 'bears']], ['Caribou Range', ['forest'], ['mountain']], ['Twisted Embrace', ['ring', 'bears'], ['thopter', 'forest']], ['Quiet Disrepair', ['ring'], ['bears']], ['Steal Enchantment', [], ['ring', 'angel']],
      ['Threads of Disloyalty', ['corpse'], ['angel', 'ring']], ['Animate Wall', ['wall'], ['bears']], ['Lion Umbra', ['modified'], ['bears']], ['Entangling Vines', ['tapped'], ['bears']], ['Confiscate', ['angel', 'ring', 'forest', 'jace'], []],
    ]
    for (const [name, legal, illegal] of lines) it(name, () => {
      const board = () => { const game = table(); game.put(2, 'Wall of Stone', 'wall'); game.put(1, 'Hill Giant', 'modified').plusOneCounters = 1; game.put(2, 'Goblin Piker', 'tapped').rotation = 90; return game }
      board().refuses(name, ...illegal)
      for (const id of legal) { const game = board(); const cast = game.cast(name, { targetCardId: id }); expect(cast.ok, `${name} on ${id}: ${cast.error}`).toBe(true) }
    })
    it('go to the graveyard when it stops being that', () => {
      const vines = table(); vines.find('giant').rotation = 90
      const id = vines.aura('Entangling Vines', 'giant')
      expect(vines.find(id).attachedToCardId).toBe('giant')
      vines.find('giant').rotation = 0; vines.sba()
      expect(vines.zone(1, 'graveyardCards')).toContain(id)
      const ring = table(); const bonds = ring.aura('Suppression Bonds', 'ring')
      expect(ring.find(bonds).attachedToCardId).toBe('ring')
      const own = table(); const exile = own.aura('Dimensional Exile', 'forest', ['giant'])
      expect(own.zone(2, 'exileCards')).toEqual(['giant'])
      own.seats[1].battlefieldCards.push(...own.seats[0].battlefieldCards.splice(own.seats[0].battlefieldCards.findIndex((card: any) => card.id === 'forest'), 1)); own.sba()
      expect(own.zone(1, 'graveyardCards')).toContain(exile)
    })
  })

  describe('AU1 what they do', () => {
    it('control: Confiscate, Lay Claim, Volition Reins, Steal Enchantment, Domineer, Mind Harness, Threads of Disloyalty', () => {
      for (const [name, id] of [['Confiscate', 'mountain'], ['Lay Claim', 'copter'], ['Volition Reins', 'angel'], ['Domineer', 'thopter'], ['Mind Harness', 'giant'], ['Threads of Disloyalty', 'corpse']] as const) {
        const game = table(); game.find(id).rotation = 90
        game.aura(name, id)
        expect(game.seatOf(id), name).toBe(1)
        expect(game.find(id).rotation, name).toBe(name === 'Volition Reins' ? 0 : 90)
      }
      const steal = table(); steal.put(2, 'Glorious Anthem', 'theirs'); steal.aura('Steal Enchantment', 'theirs')
      expect(steal.seatOf('theirs')).toBe(1)
    })
    it('arrests', () => {
      for (const name of ['Suppression Bonds', 'Nahiri\'s Binding', 'Faith\'s Fetters']) {
        const game = table(); game.put(1, 'Prodigal Sorcerer', 'tim'); game.aura(name, 'tim')
        expect(game.look('tim').cantAttack, name).toBe(true); expect(game.has('tim', 'Can\'t block'), name).toBe(true)
        expect(game.activate('tim', { targetSeatId: 2 }).ok, name).toBe(false)
      }
      const fetters = table(); fetters.aura('Faith\'s Fetters', 'ring')
      expect(fetters.seats[0].lifeTotal).toBe(24); expect(fetters.activate('ring').ok).toBe(true)
      const bonds = table(); bonds.aura('Suppression Bonds', 'ring')
      expect(bonds.activate('ring').ok).toBe(false)
      const tower = table(); tower.aura('Trapped in the Tower', 'giant')
      expect(tower.look('giant').cantAttack).toBe(true)
    })
    it('bonuses and keywords', () => {
      const check = (name: string, id: string, size: number[] | null, list: string[] = []) => { const game = table(); game.aura(name, id); if (size) expect(game.size(id), name).toEqual(size); for (const keyword of list) expect(game.has(id, keyword), `${name} ${keyword}`).toBe(true); return game }
      check('Indestructibility', 'forest', null, ['Indestructible'])
      check('Mists of Littjara', 'giant', [0, 3]); check('Silken Strength', 'bears', [3, 4], ['Reach']); check('Call to Serve', 'bears', [3, 4], ['Flying'])
      expect(check('Call to Serve', 'bears', null).look('bears').typeLine).toContain('Angel')
      const meltdown = check('Aether Meltdown', 'angel', [0, 4])
      expect(meltdown.seats[0].energyCounters ?? meltdown.seats[0].energy).toBe(2)
      const song = table(); song.put(1, 'Grizzly Bears', 'dead', 'graveyardCards'); song.put(1, 'Forest', 'dead2', 'graveyardCards'); song.aura('Song of Stupefaction', 'giant', ['no'])
      expect(song.size('giant')).toEqual([1, 3])
      const umbra = table(); umbra.find('bears').plusOneCounters = 1; umbra.aura('Lion Umbra', 'bears')
      expect(umbra.size('bears')).toEqual([6, 6]); expect(umbra.has('bears', 'Vigilance')).toBe(true)
      const embrace = check('Twisted Embrace', 'bears', [3, 3])
      expect(embrace.zone(2, 'graveyardCards').length).toBe(1)
      const onRing = table(); onRing.aura('Twisted Embrace', 'ring', ['jace'])
      expect(onRing.zone(2, 'graveyardCards')).toEqual(['jace'])
    })
    it('Vehicles: Aerial and Siege Modification animate, Flood the Engine stops', () => {
      for (const [name, power, toughness, keyword] of [['Aerial Modification', 5, 5, 'Flying'], ['Siege Modification', 6, 3, 'First strike']] as const) {
        const game = table(); game.aura(name, 'copter')
        expect(game.look('copter').typeLine).toContain('Creature'); expect(game.size('copter')).toEqual([power, toughness]); expect(game.has('copter', keyword)).toBe(true)
      }
      const flood = table(); flood.aura('Flood the Engine', 'angel')
      expect(flood.find('angel').rotation).toBe(90); expect(flood.look('angel').keywords).toEqual([]); expect(flood.look('angel').doesNotUntap).toBe(true)
    })
    it('untap locks', () => {
      for (const [name, id, taps] of [['Controlled Instincts', 'giant', 0], ['Encase in Ice', 'giant', 90], ['Roots', 'giant', 90], ['Glimmerdust Nap', 'tapped', 90]] as const) {
        const game = table(); game.put(2, 'Goblin Piker', 'tapped').rotation = 90
        game.aura(name, id)
        expect(game.look(id).doesNotUntap, name).toBe(true); expect(game.find(id).rotation, name).toBe(taps)
      }
    })
    it('triggers: Betrayal, Brink of Disaster, Spreading Algae, Frenzied Fugue, Quiet Disrepair', () => {
      const tap = (game: Game, id: string) => { game.find(id).rotation = 90; game.trigger([{ type: 'permanent-became-tapped', cardId: id, seatId: game.seatOf(id) }]); game.drain() }
      const betrayal = table(); betrayal.aura('Betrayal', 'giant'); tap(betrayal, 'giant')
      expect(betrayal.seats[0].handCards.length).toBe(1)
      const brink = table(); brink.aura('Brink of Disaster', 'mountain'); tap(brink, 'mountain')
      expect(brink.zone(2, 'graveyardCards')).toContain('mountain')
      const algae = table(); const id = algae.aura('Spreading Algae', 'swamp'); tap(algae, 'swamp'); algae.sba()
      expect(algae.zone(2, 'graveyardCards')).toContain('swamp')
      expect([...algae.zone(1, 'handCards'), ...algae.zone(1, 'graveyardCards')]).toContain(id)
      const fugue = table(); fugue.find('giant').rotation = 90; fugue.aura('Frenzied Fugue', 'giant')
      expect(fugue.seatOf('giant')).toBe(1); expect(fugue.find('giant').rotation).toBe(0); expect(fugue.has('giant', 'Haste')).toBe(true)
      const disrepair = table(); disrepair.aura('Quiet Disrepair', 'ring'); disrepair.step('untap'); disrepair.drain(['1'])
      expect(disrepair.seats[0].lifeTotal === 22 || !disrepair.find('ring')).toBe(true)
    })
    it('lands: Awaken the Ancient, Caribou Range, Mystic Might; exiles: Ossification, Hardlight Containment', () => {
      const ancient = table(); ancient.aura('Awaken the Ancient', 'mountain')
      expect(ancient.size('mountain')).toEqual([7, 7]); expect(ancient.look('mountain').typeLine).toMatch(/Land.*Creature|Creature.*Land/); expect(ancient.has('mountain', 'Haste')).toBe(true); expect(ancient.look('mountain').colors).toEqual(['R'])
      const range = table(); const id = range.aura('Caribou Range', 'forest')
      const index = [0, 1, 2].find((entry) => { const copy = range.activate('forest', { index: entry }); return copy.ok && range.state.stack.length })
      expect(index).toBeDefined(); range.drain()
      expect(range.tokens(1, 'Caribou').length).toBe(1)
      range.act(id, { costPayments: [{ cardIds: [range.tokens(1, 'Caribou')[0].id] }] })
      expect(range.seats[0].lifeTotal).toBe(21)
      const might = table(); might.aura('Mystic Might', 'forest')
      const ok = [0, 1, 2].some((entry) => { const result = might.activate('forest', { index: entry, targetCardId: 'bears' }); return result.ok && might.state.stack.length > 0 })
      expect(ok).toBe(true); might.drain()
      expect(might.size('bears')).toEqual([4, 4])
      const ossify = table(); ossify.aura('Ossification', 'forest', ['jace'])
      expect(ossify.zone(2, 'exileCards')).toEqual(['jace'])
      const hard = table(); hard.aura('Hardlight Containment', 'ring', ['angel'])
      expect(hard.zone(2, 'exileCards')).toEqual(['angel']); expect(hard.look('ring').grantedWardAmounts).toEqual([1])
    })
    it('Animate Wall', () => {
      const game = table(); game.put(1, 'Wall of Stone', 'wall'); game.aura('Animate Wall', 'wall')
      game.attack('wall')
      expect(game.state.attackers?.some((attacker: any) => attacker.cardId === 'wall')).toBe(true)
    })
  })
})

describe("bc1-copies", () => {
  // BC1: copies with a duration and exceptions, other permanents becoming copies, entering as a copy with added abilities.
  const NAMES = ['Renegade Doppelganger', 'Sarkhan, Soul Aflame', 'Unstable Shapeshifter', 'Cemetery Puca', "The Ever-Changing 'Dane", 'Cytoshape',
    'Irma, Part-Time Mutant', 'Loki, Lord of Misrule', 'Mirrorweave', 'Muddle, the Ever-Changing', 'Nanogene Conversion', 'Sunfrill Imitator',
    'Volrath, the Shapestealer', 'Dimir Doppelganger', 'Cephalid Facetaker', 'Hulkling, Young Avenger', 'Masterful Replication',
    'Crystalline Resonance', 'Impossible Man', 'Mirrorform', "Tilonalli's Skinshifter", 'Lazav, Dimir Mastermind', 'Permeating Mass',
    'Brudiclad, Telchor Engineer', 'Naga Fleshcrafter', 'Copycrook', 'Phantasmal Image', 'Mercurial Pretender', 'Body Double',
    'Sakashima the Impostor', 'Protean Raider', 'Undercover Operative', 'Altered Ego', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Shivan Dragon',
    'Prodigal Pyromancer', 'Colossal Dreadmaw', 'Isamaru, Hound of Konda', 'Sol Ring', 'Pacifism', 'Shock', 'Divination', 'Raise the Alarm', 'Island', 'Glory Seeker',
    'Mind Stone', 'Giant Growth', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = baseTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? []
        const next = queue.shift()
        if (next === 'none') game.answer(choice.chooserSeatId, { cardIds: [] })
        else game.answer(choice.chooserSeatId, { value: next ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      }
      expect(queue).toEqual([])
    }
    const run = (name: string, id: string, targets: any = {}, answers: string[] = [], choices?: any) => {
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 9
      const cast = game.cast(1, name, id, targets, choices)
      expect(cast.ok, cast.error).toBe(true)
      drain(answers)
    }
    const find = (id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
    const stats = (id: string) => { const view = game.view(find(id)); return [find(id).name, Number(view.power), Number(view.toughness)] }
    const act = (id: string, options: any = {}, answers: string[] = []) => {
      const activated = game.activate(id, options)
      expect(activated.ok, activated.error).toBe(true)
      drain(answers)
    }
    const beginCombat = (answers: string[] = []) => { game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); drain(answers) }
    const endTurn = () => { expireEndOfTurnEffects(game.state, game.seats) }
    const kill = (id: string) => {
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
      game.trigger(events)
    }
    const enters = (seatId: number, name: string, id: string) => {
      const card = game.put(seatId, name, id)
      game.trigger([{ type: 'permanent-entered', cardId: id, seatId, typeLine: card.type_line, sourceZone: 'hand' }])
    }
    const attackWith = (...ids: string[]) => {
      game.state.step = 'declareAttackers'
      game.state.attackers = ids.map((id) => ({ cardId: id, defenderSeatId: 2, seatId: 1 }))
      game.trigger(ids.map((id) => ({ type: 'creature-attacks', cardId: id, seatId: 1, defenderSeatId: 2 })))
    }
    const keywords = (id: string) => game.view(find(id)).keywords.map((word: string) => word.toLowerCase())
    return { ...game, drain, run, find, stats, act, beginCombat, endTurn, kill, enters, attackWith, keywords }
  }

  describe('BC1 a copy with a duration', () => {
    it('becomes a copy until end of turn and has its own values again (Renegade Doppelganger)', () => {
      const game = table()
      game.put(1, 'Renegade Doppelganger', 'doppel')
      game.enters(1, 'Serra Angel', 'angel')
      game.drain(['yes'])
      expect(game.stats('doppel')).toEqual(['Serra Angel', 4, 4])
      expect(game.keywords('doppel')).toContain('flying')
      // It lost the ability for the turn.
      game.enters(1, 'Hill Giant', 'giant')
      expect(game.state.stack).toEqual([])
      game.endTurn()
      expect(game.stats('doppel')).toEqual(['Renegade Doppelganger', 0, 1])
      expect(game.keywords('doppel')).not.toContain('flying')
      game.enters(1, 'Grizzly Bears', 'bears')
      game.drain(['no'])
      expect(game.stats('doppel')[0]).toBe('Renegade Doppelganger')
      game.enters(2, 'Grizzly Bears', 'theirs')
      expect(game.state.stack).toEqual([])
    })
    it('keeps its counters and returns as itself when it leaves as a copy', () => {
      const game = table()
      game.put(1, 'Renegade Doppelganger', 'doppel')
      game.enters(1, 'Serra Angel', 'angel')
      game.drain(['yes'])
      game.run('Giant Growth', 'growth', { targetCardId: 'doppel' })
      expect(game.stats('doppel')).toEqual(['Serra Angel', 7, 7])
      expect(moveCardToHand(game.seats, { id: 'doppel', targetSeatId: 1 }).ok).toBe(true)
      const card = game.seats[0].handCards.find((item: any) => item.id === 'doppel')
      expect([card.name, card.copyLayers, card.sculptingSteelCopied]).toEqual(['Renegade Doppelganger', undefined, undefined])
    })
    it('keeps its name and is legendary (Sarkhan, Soul Aflame)', () => {
      const game = table()
      game.put(1, 'Sarkhan, Soul Aflame', 'sarkhan')
      game.enters(1, 'Shivan Dragon', 'dragon')
      game.drain(['yes'])
      expect(game.stats('sarkhan')).toEqual(['Sarkhan, Soul Aflame', 5, 5])
      expect(game.view(game.find('sarkhan')).typeLine).toMatch(/Legendary .*Dragon/)
      // The copied card's abilities work though the name differs ({R}: +1/+0).
      game.act('sarkhan')
      expect(game.stats('sarkhan')[1]).toBe(6)
      game.endTurn()
      expect(game.stats('sarkhan')).toEqual(['Sarkhan, Soul Aflame', 2, 4])
      game.enters(1, 'Grizzly Bears', 'bears')
      expect(game.state.stack).toEqual([])
    })
    it("until your next turn, except it's 7/5 with this ability (Volrath)", () => {
      const game = table()
      game.put(1, 'Volrath, the Shapestealer', 'volrath')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.activate('volrath', { targetCardId: 'angel' }).ok).toBe(false)
      game.beginCombat(['angel'])
      expect(getCounterAmount(game.find('angel'), '-1/-1')).toBe(1)
      game.act('volrath', { targetCardId: 'angel' })
      expect(game.stats('volrath')).toEqual(['Serra Angel', 7, 5])
      game.endTurn()
      expect(game.stats('volrath')[0]).toBe('Serra Angel')
      expect((getCardActivatedAbilities(game.find('volrath'), game.seats) as any[]).length).toBe(1)
      // Seat 2's turn begins: still a copy; then seat 1's.
      const pass = (seatId: number, next: number) => {
        Object.assign(game.state, { step: 'cleanup', activeSeatId: seatId, prioritySeatId: seatId, attackers: [], blockers: [] })
        const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(advanced.ok, advanced.error).toBe(true)
        Object.assign(game.state, advanced.turnState)
        expect(game.state.activeSeatId).toBe(next)
      }
      pass(1, 2)
      expect(game.stats('volrath')[0]).toBe('Serra Angel')
      pass(2, 1)
      expect(game.stats('volrath')[0]).toBe('Volrath, the Shapestealer')
    })
    it('two copy effects: the later one ends first, the earlier stays (Impossible Man)', () => {
      const game = table()
      game.put(1, 'Impossible Man', 'man')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Sol Ring', 'ring')
      game.act('man', { targetCardId: 'giant' })
      expect(game.stats('man')).toEqual(['Impossible Man', 3, 3])
      expect(game.keywords('man')).not.toContain('flying')
      game.endTurn()
      expect(game.keywords('man')).toContain('flying')
      game.act('man', { targetCardId: 'ring' })
      expect(game.view(game.find('man')).typeLine).toBe('Artifact')
      game.endTurn()
      expect(game.view(game.find('man')).typeLine).toMatch(/Creature/)
    })
    it('an unblockable 1/4 copy (Cephalid Facetaker)', () => {
      const game = table()
      game.put(1, 'Cephalid Facetaker', 'cephalid')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.keywords('cephalid')).toContain("can't be blocked")
      game.beginCombat(['angel', 'yes'])
      expect(game.stats('cephalid')).toEqual(['Serra Angel', 1, 4])
      expect(game.keywords('cephalid')).toEqual(expect.arrayContaining(['flying', "can't be blocked"]))
      game.endTurn()
      expect(game.stats('cephalid')).toEqual(['Cephalid Facetaker', 1, 4])
    })
    it('becomes a copy of up to one target (Muddle, Hulkling)', () => {
      const game = table()
      game.put(1, 'Muddle, the Ever-Changing', 'muddle')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      game.run('Divination', 'divination', {}, ['giant'])
      expect(game.stats('muddle')).toEqual(['Hill Giant', 3, 3])
      expect(game.keywords('muddle')).toContain('myriad')
      game.endTurn()
      game.run('Divination', 'second', {}, ['none'])
      expect(game.stats('muddle')[0]).toBe('Muddle, the Ever-Changing')
      const hulk = table()
      hulk.put(1, 'Hulkling, Young Avenger', 'hulkling')
      hulk.put(2, 'Grizzly Bears', 'bears')
      hulk.put(2, 'Hill Giant', 'giant')
      hulk.run('Divination', 'divination', {}, ['bears'])
      expect(hulk.stats('hulkling')).toEqual(['Hulkling, Young Avenger', 4, 4])
      expect(hulk.view(hulk.find('hulkling')).typeLine).toMatch(/Bear/)
      expect(hulk.keywords('hulkling')).toContain('flying')
      // It kept the ability.
      hulk.run('Divination', 'second', {}, ['giant'])
      expect(hulk.view(hulk.find('hulkling')).typeLine).toMatch(/Giant/)
      hulk.endTurn()
      expect(hulk.view(hulk.find('hulkling')).typeLine).toMatch(/Kree/)
    })
    it("copies another attacking creature (Tilonalli's Skinshifter)", () => {
      const game = table()
      game.put(1, "Tilonalli's Skinshifter", 'shifter')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Hill Giant', 'home')
      game.attackWith('shifter', 'angel')
      game.drain(['angel'])
      expect(game.stats('shifter')).toEqual(['Serra Angel', 4, 4])
      expect(game.state.attackers.map((attack: any) => attack.cardId)).toContain('shifter')
      game.endTurn()
      expect(game.stats('shifter')[0]).toBe("Tilonalli's Skinshifter")
    })
  })

  describe('BC1 a copy with no duration', () => {
    it('copies each creature that enters, keeping the ability (Unstable Shapeshifter)', () => {
      const game = table()
      game.put(1, 'Unstable Shapeshifter', 'shifter')
      game.enters(2, 'Hill Giant', 'giant')
      game.drain()
      expect(game.stats('shifter')).toEqual(['Hill Giant', 3, 3])
      game.enters(1, 'Serra Angel', 'angel')
      game.drain()
      expect(game.stats('shifter')).toEqual(['Serra Angel', 4, 4])
      game.endTurn()
      expect(game.stats('shifter')[0]).toBe('Serra Angel')
    })
    it('copies a creature that died, if {1} is paid (Cemetery Puca)', () => {
      const game = table()
      game.put(1, 'Cemetery Puca', 'puca')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.kill('giant')
      game.drain(['decline'])
      expect(game.stats('puca')[0]).toBe('Cemetery Puca')
      game.kill('angel')
      game.drain(['pay'])
      expect(game.stats('puca')).toEqual(['Serra Angel', 4, 4])
      game.put(2, 'Grizzly Bears', 'bears')
      game.kill('bears')
      game.drain(['pay'])
      expect(game.stats('puca')).toEqual(['Grizzly Bears', 2, 2])
    })
    it('copies the sacrificed creature as it last existed (The Ever-Changing \'Dane)', () => {
      const game = table()
      game.put(1, "The Ever-Changing 'Dane", 'dane')
      game.put(1, 'Serra Angel', 'angel')
      expect(game.activate('dane', { costPayments: [{ cardIds: ['dane'] }] }).ok).toBe(false)
      game.act('dane', { costPayments: [{ cardIds: ['angel'] }] })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['angel'])
      expect(game.stats('dane')).toEqual(['Serra Angel', 4, 4])
      game.put(1, 'Grizzly Bears', 'bears')
      game.act('dane', { costPayments: [{ cardIds: ['bears'] }] })
      expect(game.stats('dane')).toEqual(['Grizzly Bears', 2, 2])
    })
    it('copies a card it exiled from a graveyard, again and again (Dimir Doppelganger)', () => {
      const game = table()
      game.put(1, 'Dimir Doppelganger', 'doppel')
      game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Divination', 'divination', 'graveyardCards')
      expect(game.activate('doppel', { targetCardId: 'divination' }).ok).toBe(false)
      game.act('doppel', { targetCardId: 'angel' })
      expect(game.ids(game.seats[1].exileCards)).toEqual(['angel'])
      expect(game.stats('doppel')).toEqual(['Serra Angel', 4, 4])
      game.act('doppel', { targetCardId: 'giant' })
      expect(game.stats('doppel')).toEqual(['Hill Giant', 3, 3])
    })
    it("copies a creature card put into an opponent's graveyard (Lazav, Dimir Mastermind)", () => {
      const game = table()
      game.put(1, 'Lazav, Dimir Mastermind', 'lazav')
      game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Hill Giant', 'mine')
      game.kill('mine')
      expect(game.state.stack).toEqual([])
      game.kill('angel')
      game.drain(['yes'])
      expect(game.stats('lazav')).toEqual(['Lazav, Dimir Mastermind', 4, 4])
      expect(game.view(game.find('lazav')).typeLine).toMatch(/Legendary Creature — Angel/)
      expect(game.keywords('lazav')).toEqual(expect.arrayContaining(['flying', 'hexproof']))
      game.put(2, 'Grizzly Bears', 'bears')
      game.kill('bears')
      game.drain(['yes'])
      expect(game.stats('lazav')).toEqual(['Lazav, Dimir Mastermind', 2, 2])
    })
    it('a copied name and a counter each combat (Irma, Part-Time Mutant)', () => {
      const game = table()
      game.put(1, 'Irma, Part-Time Mutant', 'irma')
      game.beginCombat()
      expect(getCounterAmount(game.find('irma'), '+1/+1')).toBe(1)
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'theirs')
      game.beginCombat(['angel'])
      expect(game.stats('irma')).toEqual(['Irma, Part-Time Mutant', 6, 6])
      game.beginCombat(['none'])
      expect(game.stats('irma')).toEqual(['Irma, Part-Time Mutant', 7, 7])
    })
    it('may copy another Dinosaur as it attacks (Sunfrill Imitator)', () => {
      const game = table()
      game.put(1, 'Sunfrill Imitator', 'imitator')
      game.put(1, 'Colossal Dreadmaw', 'dreadmaw')
      game.put(1, 'Hill Giant', 'giant')
      game.attackWith('imitator')
      game.drain(['dreadmaw', 'yes'])
      expect(game.stats('imitator')).toEqual(['Sunfrill Imitator', 6, 6])
      expect(game.keywords('imitator')).toContain('trample')
    })
    it('copies a permanent until your next turn when you cycle (Crystalline Resonance)', () => {
      const game = table()
      game.put(1, 'Crystalline Resonance', 'resonance')
      game.put(2, 'Serra Angel', 'angel')
      game.trigger([{ type: 'card-cycled', cardId: 'deck-1-1', seatId: 1 }])
      game.drain(['angel', 'yes'])
      expect(game.stats('resonance')).toEqual(['Serra Angel', 4, 4])
      game.endTurn()
      expect(game.stats('resonance')[0]).toBe('Serra Angel')
    })
  })

  describe('BC1 other permanents become copies', () => {
    it('the target becomes a copy of a chosen creature (Cytoshape)', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Isamaru, Hound of Konda', 'isamaru')
      game.run('Cytoshape', 'cytoshape', { targetCardId: 'isamaru' }, ['bears'])
      expect(game.stats('isamaru')).toEqual(['Grizzly Bears', 2, 2])
      game.endTurn()
      expect(game.stats('isamaru')[0]).toBe('Isamaru, Hound of Konda')
    })
    it('each other creature (Mirrorweave), only yours (Loki), never legendary (Nanogene Conversion)', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Isamaru, Hound of Konda', 'isamaru')
      expect(game.cast(1, 'Mirrorweave', 'bad', { targetCardId: 'isamaru' }).ok).toBe(false)
      game.run('Mirrorweave', 'weave', { targetCardId: 'bears' }, [], { hybridManaPayments: ['white', 'blue'] })
      expect(game.stats('angel')).toEqual(['Grizzly Bears', 2, 2])
      expect(game.stats('isamaru')[0]).toBe('Grizzly Bears')
      game.endTurn()
      expect([game.stats('angel')[0], game.stats('isamaru')[0]]).toEqual(['Serra Angel', 'Isamaru, Hound of Konda'])
      const loki = table()
      loki.put(1, 'Loki, Lord of Misrule', 'loki')
      loki.put(1, 'Serra Angel', 'angel')
      loki.put(2, 'Grizzly Bears', 'bears')
      expect(loki.activate('loki', { targetCardId: 'bears' }).ok).toBe(false)
      loki.act('loki', { targetCardId: 'angel' })
      expect([loki.stats('loki')[0], loki.stats('bears')[0]]).toEqual(['Serra Angel', 'Grizzly Bears'])
      const nano = table()
      nano.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      nano.put(1, 'Serra Angel', 'angel')
      nano.put(2, 'Hill Giant', 'giant')
      nano.run('Nanogene Conversion', 'nano', { targetCardId: 'isamaru' })
      expect(nano.stats('giant')).toEqual(['Isamaru, Hound of Konda', 2, 2])
      expect(nano.view(nano.find('angel')).typeLine).not.toMatch(/Legendary/)
      expect(nano.view(nano.find('isamaru')).typeLine).toMatch(/Legendary/)
    })
    it('each nonland permanent for good (Mirrorform), each artifact for a turn (Masterful Replication)', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Island', 'island')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Sol Ring', 'ring')
      game.run('Mirrorform', 'mirrorform', { targetCardId: 'ring' })
      expect([game.find('angel').name, game.find('island').name, game.find('giant').name]).toEqual(['Sol Ring', 'Island', 'Hill Giant'])
      game.endTurn()
      expect(game.find('angel').name).toBe('Sol Ring')
      const replication = table()
      replication.put(1, 'Sol Ring', 'ring')
      replication.put(1, 'Mind Stone', 'stone')
      replication.run('Masterful Replication', 'replication', { targetCardId: 'ring', modeIndex: 1 }, [], { modeIndex: 1, modeIndexes: [1] })
      expect(replication.find('stone').name).toBe('Sol Ring')
      replication.endTurn()
      expect(replication.find('stone').name).toBe('Mind Stone')
    })
    it('the damaged creature becomes a copy of it (Permeating Mass)', () => {
      const game = table()
      game.put(1, 'Permeating Mass', 'mass')
      game.put(2, 'Serra Angel', 'angel')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'mass', sourceControllerSeatId: 1, targetCardId: 'angel', targetControllerSeatId: 2,
        amount: 1, isCombatDamage: true, combatDamage: true, sourceIsCreature: true, targetIsCreature: true }])
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.stats('angel')).toEqual(['Permeating Mass', 1, 3])
    })
    it('other tokens become copies of a chosen token (Brudiclad)', () => {
      const game = table()
      game.put(1, 'Brudiclad, Telchor Engineer', 'brudiclad')
      game.run('Raise the Alarm', 'alarm')
      const soldiers = game.seats[0].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.id)
      expect(game.keywords(soldiers[0])).toContain('haste')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.resolve()
      const myr = game.seats[0].battlefieldCards.find((card: any) => card.isToken && !soldiers.includes(card.id))
      game.drain([myr.id])
      expect(soldiers.map((id: string) => game.stats(id).slice(1))).toEqual([[2, 1], [2, 1]])
    })
  })

  describe('BC1 entering as a copy', () => {
    it('with a triggered ability (Phantasmal Image, Copycrook)', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.run('Phantasmal Image', 'image', {}, ['angel'])
      expect(game.stats('image')).toEqual(['Serra Angel', 4, 4])
      expect(game.view(game.find('image')).typeLine).toMatch(/Illusion/)
      game.run('Giant Growth', 'growth', { targetCardId: 'image' })
      expect(game.find('image')).toBeUndefined()
      expect(game.seats[0].graveyardCards.find((card: any) => card.id === 'image').name).toBe('Phantasmal Image')
      const crook = table()
      crook.put(2, 'Serra Angel', 'angel')
      crook.run('Copycrook', 'crook', {}, ['angel'])
      crook.put(1, 'Shock', 'shock', 'handCards')
      crook.attackWith('crook')
      crook.drain(['shock'])
      expect(crook.ids(crook.seats[0].graveyardCards)).toEqual(['shock'])
      expect(getCounterAmount(crook.find('crook'), '+1/+1')).toBe(1)
    })
    it('a copy of the copy has the added ability too (Phantasmal Image, 707.9b)', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.run('Phantasmal Image', 'image', {}, ['angel'])
      game.run('Phantasmal Image', 'second', {}, ['image'])
      game.run('Giant Growth', 'growth', { targetCardId: 'second' })
      expect(game.find('second')).toBeUndefined()
      expect(game.find('image')).toBeTruthy()
    })
    it('with an activated ability (Mercurial Pretender, Sakashima the Impostor)', () => {
      const game = table()
      game.put(1, 'Prodigal Pyromancer', 'pyromancer')
      game.put(2, 'Serra Angel', 'angel')
      game.run('Mercurial Pretender', 'pretender', {}, ['pyromancer'])
      const abilities = getCardActivatedAbilities(game.find('pretender'), game.seats) as any[]
      expect(abilities).toHaveLength(2)
      game.act('pretender', { index: 1 })
      expect(game.seats[0].handCards.map((card: any) => card.name)).toContain('Mercurial Pretender')
      const impostor = table()
      impostor.put(2, 'Serra Angel', 'angel')
      impostor.run('Sakashima the Impostor', 'impostor', {}, ['angel'])
      expect(impostor.stats('impostor')).toEqual(['Sakashima the Impostor', 4, 4])
      expect(impostor.view(impostor.find('impostor')).typeLine).toMatch(/Legendary/)
      impostor.act('impostor')
      expect(impostor.find('impostor')).toBeTruthy()
      impostor.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      impostor.drain()
      expect(impostor.seats[0].handCards.map((card: any) => card.name)).toContain('Sakashima the Impostor')
    })
    it('of a card in a graveyard (Body Double)', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(1, 'Divination', 'divination', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant')
      game.run('Body Double', 'double', {}, ['angel'])
      expect(game.stats('double')).toEqual(['Serra Angel', 4, 4])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['angel'])
    })
    it('only after you attacked (Protean Raider)', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.run('Protean Raider', 'raider')
      expect(game.find('raider')?.name ?? 'Protean Raider').toBe('Protean Raider')
      const raid = table()
      raid.put(2, 'Serra Angel', 'angel')
      raid.state.attackedCreatureEntriesThisTurn = [{ seatId: 1, cardId: 'x' }]
      raid.run('Protean Raider', 'raider', {}, ['angel'])
      expect(raid.stats('raider')[0]).toBe('Serra Angel')
    })
    it('with counters (Undercover Operative, Altered Ego)', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Hill Giant', 'giant')
      game.run('Undercover Operative', 'theirs', {}, ['angel'])
      expect(getCounterAmount(game.find('theirs'), 'shield')).toBe(0)
      game.run('Undercover Operative', 'mine', {}, ['giant'])
      expect(getCounterAmount(game.find('mine'), 'shield')).toBe(1)
      game.run('Altered Ego', 'ego', {}, ['angel'], { xValue: 3 })
      expect(game.stats('ego')).toEqual(['Serra Angel', 7, 7])
    })
    it('Naga Fleshcrafter: a copy, and its Renew ability', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.run('Naga Fleshcrafter', 'naga', {}, ['angel'])
      expect(game.stats('naga')[0]).toBe('Serra Angel')
      game.put(1, 'Naga Fleshcrafter', 'renew', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.act('renew', { targetCardId: 'giant' })
      expect(game.stats('bears')).toEqual(['Hill Giant', 3, 3])
      expect(game.stats('giant')).toEqual(['Hill Giant', 4, 4])
      expect(game.stats('angel')[0]).toBe('Serra Angel')
      game.endTurn()
      expect(game.stats('bears')[0]).toBe('Grizzly Bears')
      performStateBasedActions(game.seats, game.state)
    })
  })
})

describe("be1-bestow", () => {
  const family = authoredByNames(["Baleful Eidolon","Boon Satyr","Cavern Lampad","Celestial Archon","Chromanticore","Eidolon of Countless Battles","Erebos's Emissary","Everflame Eidolon","Flitterstep Eidolon","Ghostblade Eidolon","Glyph Elemental","Gnarled Scarhide","Heliod's Emissary","Herald of Torment","Hopeful Eidolon","Hypnotic Siren","Leafcrown Dryad","Mogis's Warhound","Nighthowler","Nimbus Naiad","Noble Quarry","Nylea's Emissary","Nyxborn Eidolon","Nyxborn Rollicker","Nyxborn Shieldmate","Nyxborn Triton","Nyxborn Wolf","Observant Alseid","Purphoros's Emissary","Sightless Brawler","Spearpoint Oread","Spirespine","Spiteful Returned","Thassa's Emissary","Trickster's Elk"])

  // BE1: Bestow (702.103): cast as an Aura with enchant creature, a creature again when it isn't attached.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Island', 'Murder', 'Divination', 'Pacifism', 'Lightning Bolt', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  function table() {
    const game = familyTable(cards)
    const size = (id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const has = (id: string, keyword: string) => game.view(game.find(id)).keywords.some((entry: string) => entry.toLowerCase() === keyword.toLowerCase())
    // Cast bestowed on the creature.
    const bestow = (name: string, targetCardId = 'bears') => {
      if (!game.find('bears')) game.put(1, 'Grizzly Bears', 'bears')
      game.run(name, { targetCardId }, { bestow: true })
      return `${name}-spell`
    }
    // On the battlefield as a creature.
    const own = (name: string) => { game.put(1, name, 'own'); return 'own' }
    return { ...game, size, has, bestow, own }
  }
  type Game = ReturnType<typeof table>

  describe('BE1 enchanted creature gets a bonus and keywords', () => {
    const cases: [string, number, number, string[]][] = [['Baleful Eidolon', 1, 1, ['Deathtouch']], ['Boon Satyr', 4, 2, []], ['Cavern Lampad', 2, 2, ['Intimidate']], ['Celestial Archon', 4, 4, ['Flying', 'First strike']],
      ['Chromanticore', 4, 4, ['Flying', 'First strike', 'Vigilance', 'Trample', 'Lifelink']], ['Erebos\'s Emissary', 3, 3, []], ['Everflame Eidolon', 1, 1, []], ['Flitterstep Eidolon', 1, 1, ['Can\'t be blocked']],
      ['Ghostblade Eidolon', 1, 1, ['Double strike']], ['Gnarled Scarhide', 2, 1, ['Can\'t block']], ['Heliod\'s Emissary', 3, 3, []], ['Herald of Torment', 3, 3, ['Flying']], ['Hopeful Eidolon', 1, 1, ['Lifelink']],
      ['Leafcrown Dryad', 2, 2, ['Reach']], ['Mogis\'s Warhound', 2, 2, []], ['Nimbus Naiad', 2, 2, ['Flying']], ['Noble Quarry', 1, 1, ['All creatures able to block it do so']], ['Nylea\'s Emissary', 3, 3, ['Trample']],
      ['Nyxborn Eidolon', 2, 1, []], ['Nyxborn Rollicker', 1, 1, []], ['Nyxborn Shieldmate', 1, 2, []], ['Nyxborn Triton', 2, 3, []], ['Nyxborn Wolf', 3, 1, []], ['Observant Alseid', 2, 2, ['Vigilance']],
      ['Purphoros\'s Emissary', 3, 3, ['Menace']], ['Sightless Brawler', 3, 2, ['Can\'t attack alone']], ['Spearpoint Oread', 2, 2, ['First strike']], ['Spirespine', 4, 1, ['Blocks each combat if able']], ['Spiteful Returned', 1, 1, []],
      ['Thassa\'s Emissary', 3, 3, []]]
    for (const [name, power, toughness, keywords] of cases) it(name, () => {
      const game = table()
      const aura = game.bestow(name)
      expect(game.size('bears')).toEqual([2 + power, 2 + toughness])
      for (const keyword of keywords) expect(game.has('bears', keyword), keyword).toBe(true)
      expect(game.view(game.find(aura)).typeLine).toBe('Enchantment — Aura')
      // As a creature it gives nothing, and keeps its own size.
      const plain = table(); plain.put(1, 'Grizzly Bears', 'bears'); plain.run(name)
      expect(plain.size('bears')).toEqual([2, 2])
      expect(plain.view(plain.find(`${name}-spell`)).typeLine).toContain('Creature')
    })
  })

  describe('BE1 the Aura', () => {
    it('becomes a creature when the enchanted creature leaves', () => {
      const game = table()
      const aura = game.bestow('Nyxborn Wolf')
      game.kill('bears'); performStateBasedActions(game.seats, game.state); game.drain()
      expect(game.find(aura)).toBeTruthy()
      expect(game.view(game.find(aura)).typeLine).toContain('Creature')
      expect(game.size(aura)).toEqual([Number(cards.get('Nyxborn Wolf').power), Number(cards.get('Nyxborn Wolf').toughness)])
      // It can attack then, and a later Aura spell on it doesn't make it an Aura again.
      expect(game.find(aura).isBestowed ?? false).toBe(false)
    })
    it('enchants a creature of an opponent and stays there', () => {
      const game = table(); game.put(2, 'Hill Giant', 'giant')
      const aura = game.bestow('Gnarled Scarhide', 'giant')
      performStateBasedActions(game.seats, game.state)
      expect(game.find(aura).attachedToCardId).toBe('giant')
      expect(game.has('giant', 'Can\'t block')).toBe(true)
    })
    it('enters as a creature when its target is illegal', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Nyxborn Wolf', { targetCardId: 'bears' }, { bestow: true }).ok).toBe(true)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'bears')
      game.drain()
      expect(game.view(game.find('Nyxborn Wolf-spell')).typeLine).toContain('Creature')
    })
    it('needs a creature to be cast for its bestow cost', () => {
      const game = table(); game.put(1, 'Forest', 'forest')
      expect(game.cast('Nyxborn Wolf', { targetCardId: 'forest' }, { bestow: true }).ok).toBe(false)
    })
  })

  describe('BE1 other abilities', () => {
    it('both attack triggers: Heliod\'s Emissary, Spiteful Returned, Thassa\'s Emissary', () => {
      for (const on of [false, true]) {
        const start = (name: string) => { const game = table(); if (on) { game.bestow(name); return [game, 'bears'] as [Game, string] } return [game, game.own(name)] as [Game, string] }
        const [heliod, a] = start('Heliod\'s Emissary'); heliod.put(2, 'Hill Giant', 'foe'); heliod.attack(a); heliod.drain(['foe'])
        expect(heliod.find('foe').rotation).toBe(90)
        const [returned, b] = start('Spiteful Returned'); returned.attack(b); returned.drain()
        expect(returned.seats[1].lifeTotal).toBe(18)
        const [thassa, c] = start('Thassa\'s Emissary'); thassa.attack(c); thassa.runTo('combatDamage'); thassa.dealCombatDamage(); thassa.drain()
        expect(thassa.seats[0].handCards.length).toBe(1)
      }
    })
    it('counts: Eidolon of Countless Battles, Nighthowler, Glyph Elemental', () => {
      const eidolon = table(); eidolon.put(1, 'Ornithopter', 'thopter'); eidolon.bestow('Eidolon of Countless Battles')
      // Two creatures and one Aura.
      expect(eidolon.size('bears')).toEqual([5, 5])
      const alone = table(); alone.own('Eidolon of Countless Battles')
      expect(alone.size('own')).toEqual([1, 1])
      const howler = table(); howler.put(2, 'Grizzly Bears', 'dead', 'graveyardCards'); howler.put(1, 'Hill Giant', 'dead2', 'graveyardCards'); howler.put(1, 'Divination', 'spell', 'graveyardCards'); howler.bestow('Nighthowler')
      expect(howler.size('bears')).toEqual([4, 4])
      howler.own('Nighthowler')
      expect(howler.size('own')).toEqual([2, 2])
      const glyph = table(); const aura = glyph.bestow('Glyph Elemental')
      glyph.trigger([{ type: 'permanent-entered', cardId: 'forest', seatId: 1, name: 'Forest', typeLine: 'Basic Land — Forest', sourceZone: 'hand' }]); glyph.drain()
      expect(glyph.find(aura).plusOneCounters ?? glyph.find(aura).counters?.['+1/+1']).toBe(1)
      expect(glyph.size('bears')).toEqual([3, 3])
    })
    it('"this creature, or enchanted creature if it is an Aura"', () => {
      const own = table(); own.own('Everflame Eidolon'); own.act('own')
      expect(own.size('own')).toEqual([2, 1])
      const on = table(); const aura = on.bestow('Everflame Eidolon'); on.act(aura)
      expect(on.size('bears')).toEqual([4, 3])
      const emissary = table(); emissary.own('Erebos\'s Emissary'); emissary.put(1, 'Hill Giant', 'discard', 'handCards')
      emissary.act('own', { costPayments: [{ cardIds: ['discard'] }] })
      expect(emissary.size('own')).toEqual([5, 5]); expect(emissary.zone(1, 'graveyardCards')).toContain('discard')
    })
    it('Hypnotic Siren controls the enchanted creature', () => {
      const game = table(); game.put(2, 'Hill Giant', 'giant'); game.bestow('Hypnotic Siren', 'giant')
      performStateBasedActions(game.seats, game.state)
      expect(game.seatOf('giant')).toBe(1)
      expect(game.size('giant')).toEqual([4, 4]); expect(game.has('giant', 'Flying')).toBe(true)
    })
    it('Trickster\'s Elk: a green 3/3 Elk without abilities', () => {
      const game = table(); game.put(2, 'Serra Angel', 'angel'); game.bestow('Trickster\'s Elk', 'angel')
      const view = game.view(game.find('angel'))
      expect([view.power, view.toughness]).toEqual([3, 3]); expect(view.keywords).toEqual([]); expect(view.colors).toEqual(['G'])
      expect(view.typeLine).toContain('Elk'); expect(view.typeLine).not.toContain('Angel')
    })
    it('own restrictions and upkeep: Mogis\'s Warhound, Gnarled Scarhide, Flitterstep Eidolon, Herald of Torment, Spirespine, Noble Quarry', () => {
      const game = table(); game.own('Mogis\'s Warhound')
      expect(game.view(game.find('own')).mustAttack).toBe(true)
      const on = table(); on.bestow('Mogis\'s Warhound')
      expect(on.view(on.find('bears')).mustAttack).toBe(true)
      for (const [name, keyword] of [['Gnarled Scarhide', 'Can\'t block'], ['Flitterstep Eidolon', 'Can\'t be blocked'], ['Spirespine', 'Blocks each combat if able'], ['Noble Quarry', 'All creatures able to block it do so'], ['Sightless Brawler', 'Can\'t attack alone']] as const) {
        const own = table(); own.own(name)
        expect(own.has('own', keyword), name).toBe(true)
      }
      const herald = table(); herald.own('Herald of Torment'); herald.step('untap'); herald.drain()
      expect(herald.seats[0].lifeTotal).toBe(19)
    })
  })
})

describe("bf1-reported-engine-fixes", () => {
  const queueTriggeredAbilities = __imp_0_queueTriggeredAbilities
  // BF1: engine bugs the C14-C20 reports named.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Grizzly Bears', 'Island', 'Annex', "Wolfcaller's Howl"])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id)], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const run = (program: any[], targetCardId = 'bears-1') => {
      state.stack.push({ id: 'ability', kind: 'activatedAbility', controllerSeatId: 1, sourceCardId: 'bears-1', ownerSeatId: 1,
        label: 'test', targets: [], cardSnapshot: null,
        instructions: [{ type: 'effectProgram', label: 'test', targetCardId, program }] })
      const result = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any
      expect(result.ok, result.error).toBe(true)
      return result
    }
    return { seats, state, copy, run }
  }

  describe('reported engine fixes (BF1)', () => {
    it('a blinked permanent has none of its counters (122.2, 400.7)', () => {
      const game = table()
      Object.assign(game.seats[0].battlefieldCards[0], { plusOneCounters: 2, stunCounters: 1, counters: { fate: 1 } })
      game.run([{ op: 'blink', objects: { card: { slot: 'targetCardId' } }, underOwner: true }])
      const [bears] = game.seats[0].battlefieldCards
      expect(bears).toMatchObject({ id: 'bears-1', plusOneCounters: 0 })
      expect(bears.stunCounters ?? 0).toBe(0)
      expect(bears.counters?.fate ?? 0).toBe(0)
    })

    it('a scry inside a branch keeps the steps after it, in the branch and after it', () => {
      const game = table()
      game.run([
        { do: 'if', condition: { exists: { types: ['Creature'] } }, then: [
          { op: 'inspectLibrary', player: 'you', mode: 'scry', count: 1 },
          { op: 'gainLife', players: 'you', amount: 1 }] },
        { op: 'gainLife', players: 'you', amount: 10 }])
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(resolveInspection(game.seats[0], ['top'], [0]).ok).toBe(true)
      delete game.state.pendingInspectionSeatId
      delete game.state.pendingInspectionStackObjectId
      while (game.state.stack.length) expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(31)
    })

    it('a scry inside a loop keeps the rounds and steps after it (BF2)', () => {
      const game = table()
      game.run([
        { do: 'forEach', players: 'all', bind: 'player', body: [
          { op: 'inspectLibrary', player: { binding: 'player' }, mode: 'scry', count: 1 },
          { op: 'gainLife', players: { binding: 'player' }, amount: 1 }] },
        { op: 'gainLife', players: 'you', amount: 10 }])
      for (const seat of game.seats) {
        expect(resolveInspection(seat, ['top'], [0]).ok).toBe(true)
        delete game.state.pendingInspectionSeatId
        delete game.state.pendingInspectionStackObjectId
        expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }
      expect(game.state.stack).toEqual([])
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([31, 21])
    })

    it("your-upkeep triggers are per source (Wolfcaller's Howl)", () => {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy("Wolfcaller's Howl", "howl", 1), game.copy("Wolfcaller's Howl", "howl-2", 1))
      queueTriggeredAbilities(game.seats, game.state, [{ type: 'upkeep-begins', cardId: 'howl', seatId: 1 },
        { type: 'upkeep-begins', cardId: 'howl-2', seatId: 1 }], getBattlefieldTriggeredAbilities)
      expect(game.state.stack.map((item: any) => item.sourceCardId).sort()).toEqual(['howl', 'howl-2'])
    })

    it('an Aura whose "Enchant land" line has reminder text stays on its land (Annex)', () => {
      const game = table()
      game.seats[1].battlefieldCards.push(game.copy('Island', 'island', 2))
      game.seats[0].battlefieldCards.push(game.copy('Annex', 'annex', 1, { attachedToCardId: 'island' }))
      performStateBasedActions(game.seats, game.state)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('annex')
      game.seats[0].battlefieldCards.find((card: any) => card.id === 'annex').attachedToCardId = 'bears-1'
      performStateBasedActions(game.seats, game.state)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('annex')
    })
  })
})

describe("bf2-known-limits", () => {
  const queueTriggeredAbilities = __imp_1_queueTriggeredAbilities
  const resolvePendingKeywordChoice = __imp_2_resolvePendingKeywordChoice
  // BF2: the known limits of the 22,000 review.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Razortip Whip', 'Cinder Hellion', 'Depala, Pilot Exemplar', 'Jace Beleren', 'Grizzly Bears', 'Island'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: [copy('Jace Beleren', `jace-${id}`, id, { numberCounter: 5 })], graveyardCards: [], exileCards: [],
      mainDeck: [copy('Island', `island-${id}`, id), copy('Grizzly Bears', `bears-${id}`, id)],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    return { seats, state, copy }
  }
  const loyalty = (seats: any[], seat: number) => seats[seat - 1].battlefieldCards.find((card: any) => card.id === `jace-${seat}`)?.numberCounter

  describe('"target opponent or planeswalker" is any planeswalker (BF2)', () => {
    it('an activated artifact ability (Razortip Whip)', () => {
      const { seats, state, copy } = table()
      seats[0].battlefieldCards.push(copy('Razortip Whip', 'whip', 1))
      expect((activateLandAbility(seats, state, 1, 'whip', 0, undefined, undefined, 1) as any).ok).toBe(false)
      const own = activateLandAbility(seats, state, 1, 'whip', 0, 'jace-1') as any
      expect(own.ok, own.error).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(loyalty(seats, 1)).toBe(4)
    })

    it('a triggered ability offers your planeswalker and not you (Cinder Hellion)', () => {
      const { seats, state, copy } = table()
      const hellion = copy('Cinder Hellion', 'hellion', 1)
      seats[0].handCards.push(hellion)
      const cast = castSpell(seats, state, 1, 'hellion', getCardSpellDefinition(hellion), {}, getBattlefieldTriggeredAbilities, {}) as any
      expect(cast.ok, cast.error).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.value)).toEqual(['2', 'jace-1', 'jace-2'])
      const answered = resolvePendingKeywordChoice(seats, state, 1, { value: 'jace-1' }) as any
      expect(answered.ok, answered.error).toBe(true)
      while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(loyalty(seats, 1)).toBe(3)
      expect(seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Depala reveals every card it looks at (BF2)', () => {
    it('reveals the top X cards, also those that go to the bottom', () => {
      const { seats, state, copy } = table()
      seats[0].battlefieldCards.push(copy('Depala, Pilot Exemplar', 'depala', 1))
      queueTriggeredAbilities(seats, state, [{ type: 'permanent-became-tapped', cardId: 'depala', seatId: 1 }], getBattlefieldTriggeredAbilities)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect((resolvePendingKeywordChoice(seats, state, 1, { value: '2' }) as any).ok).toBe(true)
      while (state.stack.length && !state.pendingKeywordChoice) resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      const paid = resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }) as any
      expect(paid.ok, paid.error).toBe(true)
      let events = [...(paid.events ?? [])]
      while (state.stack.length) events = [...events, ...((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).events ?? [])]
      expect(events.filter((event: any) => event.type === 'card-revealed').map((event: any) => event.cardId)).toEqual(['bears-1', 'island-1'])
      expect(seats[0].handCards).toEqual([])
    })
  })
})

describe("cc1-cost-targets", () => {
  const family = authoredByNames(["Path of Peril","Parasitic Grasp","Dig Up","Dread Fugue","Lunar Rejection","Alchemist's Retrieval","Winged Portent","Fierce Retribution","Into the Flood Maw","Peerless Recycling","Wear Down","Dewdrop Cure","Consumed by Greed","Sazacap's Brew","Mind Spiral","Valley Rally","Voltage Surge","Diminisher Witch","Divine Resilience","Thornscape Battlemage","Sunscape Battlemage","Thunderscape Battlemage","Stormscape Battlemage","Nightscape Battlemage","Ana Battlemage","Wastescape Battlemage","Archangel of Wrath","Inscription of Ruin"])

  // CC1: Cleave, targets that depend on a cost paid while casting, and "Kicker {A} and/or {B}".
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Island', 'Sol Ring', 'Glorious Anthem', 'Glory Seeker', 'Young Wolf', 'Walking Corpse', 'Divination', 'Shock', 'Goblin Piker', 'Colossal Dreadmaw', 'Raging Goblin', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const CLEAVE = { costs: { alternative: 0 } }
  const GIFT = { giftPromised: true, giftTargetSeatId: 2 }
  const kicked = (...ids: string[]) => ({ costs: { optional: ids } })
  function table() {
    const game = familyTable(cards)
    const size = (id: string) => { refreshBattlefieldRuleEffects(game.seats, game.state); const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const has = (id: string, keyword: string) => { refreshBattlefieldRuleEffects(game.seats, game.state); return game.view(game.find(id)).keywords.some((entry: string) => entry.toLowerCase() === keyword.toLowerCase()) }
    const hand = (seatId: number) => game.zone(seatId, 'handCards').length
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const refuses = (name: string, targets: any, choices: any = {}) => expect(game.cast(name, targets, choices).ok, `${name} ${JSON.stringify(targets)}`).toBe(false)
    return { ...game, size, has, hand, life, refuses }
  }
  const board = () => {
    const game = table()
    for (const [seat, name, id] of [[1, 'Grizzly Bears', 'bears'], [1, 'Forest', 'forest'], [2, 'Hill Giant', 'giant'], [2, 'Glory Seeker', 'human'], [2, 'Sol Ring', 'ring'], [2, 'Island', 'island'], [2, 'Glorious Anthem', 'anthem'], [2, 'Young Wolf', 'wolf']] as const) game.put(seat, name, id)
    game.seats[1].battlefieldCards.splice(game.seats[1].battlefieldCards.findIndex((card: any) => card.id === 'anthem'), 1)
    return game
  }

  describe('CC1 Cleave', () => {
    it('Path of Peril', () => {
      const plain = board(); plain.run('Path of Peril'); expect(plain.find('giant')).toBeTruthy(); expect(plain.find('bears')).toBeFalsy()
      const cleaved = board(); cleaved.run('Path of Peril', {}, CLEAVE); expect(cleaved.find('giant')).toBeFalsy(); expect(cleaved.find('bears')).toBeFalsy()
    })
    it('Parasitic Grasp', () => {
      const game = board(); const before = game.life(1)
      game.refuses('Parasitic Grasp', { targetCardId: 'giant' }); game.refuses('Parasitic Grasp', { targetCardId: 'human' }, CLEAVE)
      game.run('Parasitic Grasp', { targetCardId: 'human' }); expect(game.find('human')).toBeFalsy(); expect(game.life(1)).toBe(before + 3)
      const cleaved = board(); cleaved.run('Parasitic Grasp', { secondTargetCardId: 'giant' }, CLEAVE); expect(cleaved.find('giant')).toBeFalsy(); expect(cleaved.life(1)).toBe(before + 3)
    })
    it('Dig Up', () => {
      const game = board(); game.put(1, 'Serra Angel', 'angel', 'mainDeck'); game.put(1, 'Forest', 'basic', 'mainDeck')
      game.run('Dig Up', {}, {}, [['basic']]); expect(game.zone(1, 'handCards')).toContain('basic')
      const refused = board(); refused.put(1, 'Serra Angel', 'angel', 'mainDeck'); const cast = refused.cast('Dig Up'); expect(cast.ok).toBe(true); refused.resolve()
      expect(refused.seats[0].pendingLandcycling.candidateCardIds).not.toContain('angel')
      const cleaved = board(); cleaved.put(1, 'Serra Angel', 'angel', 'mainDeck'); cleaved.run('Dig Up', {}, CLEAVE, [['angel']]); expect(cleaved.zone(1, 'handCards')).toContain('angel')
    })
    it('Dread Fugue', () => {
      const hands = () => { const game = board(); for (const [name, id] of [['Serra Angel', 'angel'], ['Raging Goblin', 'goblin'], ['Island', 'land']] as const) game.put(2, name, id, 'handCards'); return game }
      const game = hands(); game.cast('Dread Fugue', { targetSeatId: 2 }); game.drain(); expect(game.zone(2, 'graveyardCards')).toEqual(['goblin'])
      const cleaved = hands(); cleaved.cast('Dread Fugue', { targetSeatId: 2 }, CLEAVE); cleaved.resolve(); expect(cleaved.offered().sort()).toEqual(['angel', 'goblin']); cleaved.drain([['angel']]); expect(cleaved.zone(2, 'graveyardCards')).toEqual(['angel'])
    })
    it('Lunar Rejection', () => {
      const game = board(); game.refuses('Lunar Rejection', { targetCardId: 'giant' })
      game.run('Lunar Rejection', { targetCardId: 'wolf' }); expect(game.zone(2, 'handCards')).toContain('wolf'); expect(game.zone(1, 'handCards').some((id: string) => id.startsWith('deck'))).toBe(true)
      const cleaved = board(); cleaved.run('Lunar Rejection', { secondTargetCardId: 'giant' }, CLEAVE); expect(cleaved.zone(2, 'handCards')).toContain('giant')
    })
    it('Alchemist\'s Retrieval', () => {
      const game = board(); game.refuses('Alchemist\'s Retrieval', { targetCardId: 'ring' }); game.refuses('Alchemist\'s Retrieval', { secondTargetCardId: 'island' }, CLEAVE)
      game.run('Alchemist\'s Retrieval', { targetCardId: 'bears' }); expect(game.zone(1, 'handCards')).toContain('bears')
      const cleaved = board(); cleaved.run('Alchemist\'s Retrieval', { secondTargetCardId: 'ring' }, CLEAVE); expect(cleaved.zone(2, 'handCards')).toContain('ring')
    })
    it('Winged Portent', () => {
      const flying = () => { const game = board(); game.put(1, 'Serra Angel', 'angel'); return game }
      const drawn = (game: any) => game.zone(1, 'handCards').filter((id: string) => id.startsWith('deck')).length
      const game = flying(); game.run('Winged Portent'); expect(drawn(game)).toBe(1)
      const cleaved = flying(); cleaved.run('Winged Portent', {}, CLEAVE); expect(drawn(cleaved)).toBe(2)
    })
    it('Fierce Retribution', () => {
      const game = board(); game.refuses('Fierce Retribution', { targetCardId: 'giant' })
      const cleaved = board(); cleaved.run('Fierce Retribution', { secondTargetCardId: 'giant' }, CLEAVE); expect(cleaved.find('giant')).toBeFalsy()
      const attacking = board(); attacking.attack('bears'); attacking.run('Fierce Retribution', { targetCardId: 'bears' }); expect(attacking.find('bears')).toBeFalsy()
    })
  })

  describe('CC1 Gift, bargain and additional costs', () => {
    it('Into the Flood Maw', () => {
      const game = board(); game.refuses('Into the Flood Maw', { targetCardId: 'ring' }); game.refuses('Into the Flood Maw', { targetCardId: 'bears' })
      game.run('Into the Flood Maw', { targetCardId: 'giant' }); expect(game.zone(2, 'handCards')).toContain('giant'); expect(game.tokens(2, 'Fish')).toHaveLength(0)
      const gift = board(); gift.refuses('Into the Flood Maw', { targetCardId: 'giant' }, GIFT); gift.run('Into the Flood Maw', { secondTargetCardId: 'ring' }, GIFT); expect(gift.zone(2, 'handCards')).toContain('ring'); expect(gift.tokens(2, 'Fish')).toHaveLength(1)
    })
    it('Peerless Recycling', () => {
      const graves = () => { const game = board(); game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Sol Ring', 'mine', 'graveyardCards'); game.put(1, 'Divination', 'sorcery', 'graveyardCards'); return game }
      const game = graves(); game.refuses('Peerless Recycling', { targetCardIds: ['angel', 'mine'] }); game.refuses('Peerless Recycling', { targetCardIds: ['sorcery'] })
      game.run('Peerless Recycling', { targetCardIds: ['mine'] }); expect(game.zone(1, 'handCards')).toContain('mine')
      const gift = graves(); gift.refuses('Peerless Recycling', { targetCardIds: ['angel'] }, GIFT); gift.run('Peerless Recycling', { targetCardIds: ['angel', 'mine'] }, GIFT)
      expect(gift.zone(1, 'handCards')).toEqual(expect.arrayContaining(['angel', 'mine'])); expect(gift.hand(2)).toBe(1)
    })
    it('Wear Down', () => {
      const anthem = () => { const game = board(); game.put(2, 'Glorious Anthem', 'anthem'); return game }
      const game = anthem(); game.refuses('Wear Down', { targetCardIds: ['giant'] }); game.run('Wear Down', { targetCardIds: ['ring'] }); expect(game.find('ring')).toBeFalsy(); expect(game.find('anthem')).toBeTruthy()
      const gift = anthem(); gift.run('Wear Down', { targetCardIds: ['ring', 'anthem'] }, GIFT); expect(gift.find('ring')).toBeFalsy(); expect(gift.find('anthem')).toBeFalsy()
    })
    it('Dewdrop Cure', () => {
      const graves = () => { const game = table(); for (const id of ['a', 'b', 'c']) game.put(1, 'Grizzly Bears', id, 'graveyardCards'); game.put(1, 'Hill Giant', 'big', 'graveyardCards'); return game }
      const game = graves(); game.refuses('Dewdrop Cure', { targetCardIds: ['a', 'b', 'c'] }); game.refuses('Dewdrop Cure', { targetCardIds: ['big'] }); game.run('Dewdrop Cure', { targetCardIds: ['a', 'b'] }); expect(game.find('a') && game.find('b')).toBeTruthy()
      const gift = graves(); gift.run('Dewdrop Cure', { targetCardIds: ['a', 'b', 'c'] }, GIFT); expect(gift.find('c')).toBeTruthy()
      const fewer = graves(); fewer.run('Dewdrop Cure', { targetCardIds: ['a'] }, GIFT); expect(fewer.find('a')).toBeTruthy(); expect(fewer.find('b')).toBeFalsy()
    })
    it('Consumed by Greed', () => {
      const game = board(); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.refuses('Consumed by Greed', { targetSeatId: 1 }); game.refuses('Consumed by Greed', { targetSeatId: 2, secondTargetCardId: 'angel' })
      game.run('Consumed by Greed', { targetSeatId: 2 }); expect(game.find('giant')).toBeFalsy(); expect(game.find('human')).toBeTruthy(); expect(game.zone(1, 'graveyardCards')).toContain('angel')
      const gift = board(); gift.put(1, 'Serra Angel', 'angel', 'graveyardCards'); gift.run('Consumed by Greed', { targetSeatId: 2, secondTargetCardId: 'angel' }, GIFT)
      expect(gift.find('giant')).toBeFalsy(); expect(gift.zone(1, 'handCards')).toContain('angel')
    })
    it('Sazacap\'s Brew and Mind Spiral', () => {
      const game = board(); game.put(1, 'Island', 'fodder', 'handCards')
      game.refuses('Sazacap\'s Brew', { targetSeatId: 1 })
      game.run('Sazacap\'s Brew', { targetSeatId: 1, secondTargetCardId: 'bears' }, { ...GIFT, costs: { payments: [{ cardIds: ['fodder'] }] } }); expect(game.size('bears')).toEqual([4, 2]); expect(game.zone(1, 'graveyardCards')).toContain('fodder'); expect(game.tokens(2, 'Fish')).toHaveLength(1)
      const spiral = board(); spiral.refuses('Mind Spiral', { targetSeatId: 1, secondTargetCardId: 'giant' })
      spiral.run('Mind Spiral', { targetSeatId: 1 }); expect(spiral.zone(1, 'handCards').filter((id: string) => id.startsWith('deck'))).toHaveLength(3)
      const gift = board(); gift.refuses('Mind Spiral', { targetSeatId: 1, secondTargetCardId: 'bears' }, GIFT); gift.run('Mind Spiral', { targetSeatId: 1, secondTargetCardId: 'giant' }, GIFT); expect(gift.find('giant').rotation).toBe(90)
    })
    it('Valley Rally', () => {
      const game = board(); game.refuses('Valley Rally', { targetCardIds: ['bears'] }); game.run('Valley Rally'); expect(game.size('bears')).toEqual([4, 2]); expect(game.has('bears', 'First strike')).toBe(false)
      const gift = board(); gift.put(1, 'Goblin Piker', 'piker'); gift.run('Valley Rally', { targetCardIds: ['bears'] }, GIFT); expect(gift.size('bears')).toEqual([4, 2]); expect(gift.size('piker')).toEqual([4, 1]); expect(gift.has('bears', 'First strike')).toBe(true); expect(gift.has('piker', 'First strike')).toBe(false)
    })
    it('Voltage Surge', () => {
      const game = board(); game.put(2, 'Serra Angel', 'angel'); game.run('Voltage Surge', { targetCardId: 'angel' }); expect(game.find('angel').damageMarked).toBe(2)
      const paid = board(); paid.put(2, 'Serra Angel', 'angel'); paid.put(1, 'Ornithopter', 'thopter'); paid.run('Voltage Surge', { targetCardId: 'angel' }, { costs: { optional: ['additional'], payments: [{ cardIds: ['thopter'] }] } }); expect(paid.find('angel')).toBeFalsy(); expect(paid.find('thopter')).toBeFalsy()
    })
    it('Diminisher Witch', () => {
      const game = board(); game.run('Diminisher Witch'); expect(game.size('giant')).toEqual([3, 3])
      const paid = board(); paid.put(1, 'Sol Ring', 'fodder'); paid.run('Diminisher Witch', {}, { bargainSacrificeCardId: 'fodder' }, ['giant']); expect(paid.size('giant')).toEqual([1, 1])
    })
  })

  describe('CC1 Kicker', () => {
    it('Divine Resilience', () => {
      const game = board(); game.put(1, 'Goblin Piker', 'piker'); game.refuses('Divine Resilience', { targetCardIds: ['bears', 'piker'] }); game.refuses('Divine Resilience', { targetCardIds: ['giant'] }); game.run('Divine Resilience', { targetCardIds: ['bears'] }); expect(game.has('bears', 'Indestructible')).toBe(true)
      const paid = board(); paid.put(1, 'Goblin Piker', 'piker'); paid.run('Divine Resilience', { targetCardIds: ['bears', 'piker'] }, kicked('kicker')); expect(paid.has('bears', 'Indestructible') && paid.has('piker', 'Indestructible')).toBe(true)
    })
    const lines: [string, (game: any) => any, (game: any) => void, (game: any) => any, (game: any) => void][] = [
      ['Thornscape Battlemage', () => ['giant'], (game) => expect(game.find('giant').damageMarked).toBe(2), () => ['ring'], (game) => expect(game.find('ring')).toBeFalsy()],
      ['Sunscape Battlemage', () => ['angel'], (game) => expect(game.find('angel')).toBeFalsy(), () => [], (game) => expect(game.zone(1, 'handCards').filter((id: string) => id.startsWith('deck'))).toHaveLength(2)],
      ['Thunderscape Battlemage', () => ['2'], (game) => expect(game.hand(2)).toBe(1), () => ['anthem'], (game) => expect(game.find('anthem')).toBeFalsy()],
      ['Stormscape Battlemage', () => [], (game) => expect(game.gained()).toBe(3), () => ['giant'], (game) => expect(game.find('giant')).toBeFalsy()],
      ['Nightscape Battlemage', () => [['giant', 'human']], (game) => expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['giant', 'human'])), () => ['island'], (game) => expect(game.find('island')).toBeFalsy()],
      ['Ana Battlemage', () => ['2'], (game) => expect(game.hand(2)).toBe(0), () => ['giant'], (game) => { expect(game.find('giant').rotation).toBe(90); expect(game.life(2)).toBe(game.startLife - 4) }],
    ]
    for (const [name, answersA, checkA, answersB, checkB] of lines) it(name, () => {
      const make = () => {
        const game: any = board(); for (const id of ['h1', 'h2', 'h3']) game.put(2, 'Island', id, 'handCards'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Glorious Anthem', 'anthem')
        const start = game.life(1); return { ...game, startLife: game.life(2), gained: () => game.life(1) - start }
      }
      const none = make(); none.run(name); expect(none.choice() ?? null).toBe(null); expect(none.hand(2)).toBe(3); expect(none.gained()).toBe(0)
      const a = make(); a.run(name, {}, kicked('kickerA'), answersA(a)); checkA(a)
      const b = make(); b.run(name, {}, kicked('kickerB'), answersB(b)); checkB(b)
    })
    it('Wastescape Battlemage: as it is cast', () => {
      const game = board(); game.trigger(game.cast('Wastescape Battlemage', {}, kicked('kickerA', 'kickerB')).events ?? []); game.drain(['giant', 'ring'])
      expect(game.zone(2, 'exileCards')).toEqual(['ring']); expect(game.zone(2, 'handCards')).toContain('giant')
      const none = board(); none.run('Wastescape Battlemage'); expect(none.zone(2, 'exileCards')).toEqual([])
    })
    it('Archangel of Wrath: kicked, and kicked twice', () => {
      const game = board(); game.run('Archangel of Wrath'); expect(game.find('giant').damageMarked ?? 0).toBe(0)
      const once = board(); once.run('Archangel of Wrath', {}, kicked('kickerB'), ['giant']); expect(once.find('giant').damageMarked).toBe(2)
      const twice = board(); twice.run('Archangel of Wrath', {}, kicked('kickerA', 'kickerB'), ['giant', 'human']); expect(twice.find('giant').damageMarked).toBe(2); expect(twice.find('human')).toBeFalsy()
    })
    it('Inscription of Ruin', () => {
      const make = () => { const game = board(); game.put(2, 'Island', 'h1', 'handCards'); game.put(2, 'Island', 'h2', 'handCards'); game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards'); return game }
      const game = make(); game.refuses('Inscription of Ruin', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetSeatId: 2 }, 2: { targetCardId: 'human' } } })
      game.refuses('Inscription of Ruin', {}, { ...kicked('kicker'), modeIndexes: [0, 1, 2], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'dead' }, 2: { targetCardId: 'giant' } } })
      const paid = make(); paid.run('Inscription of Ruin', {}, { ...kicked('kicker'), modeIndexes: [0, 1, 2], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'dead' }, 2: { targetCardId: 'human' } } })
      expect(paid.hand(2)).toBe(0); expect(paid.find('dead')).toBeTruthy(); expect(paid.find('human')).toBeFalsy()
    })
  })
})

describe("cd2-defined-sizes", () => {
  const family = authoredByNames(["Master of Etherium","Tarmogoyf","Polygoyf","Nighthawk Scavenger","Consuming Aberration","Crackling Drake","Malignus","Multani, Maro-Sorcerer","Mwonvuli Ooze","Primalcrux","Angry Mob","Souls of the Lost","Scourge of the Skyclaves","Toph, the Blind Bandit","Majestic Myriarch"])

  // CD2: creature cards whose power and toughness their own ability defines (604.3, 613.4a), in every zone.
  const OTHERS = ['Maro', 'Nightmare', 'Lhurgoyf', 'Cosmogoyf', 'Crusader of Odric', 'An-Havva Constable', 'Pestilence Rats', 'Rusting Golem', 'Serra Avatar', 'Boneyard Mycodrax', 'Master of Etherium',
    'Duelist of the Mind', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Swamp', 'Forest', 'Island', 'Giant Growth', 'Shock', 'Fling', 'Clone', 'Humility', 'Sol Ring',
    'Divination', 'Elvish Mystic', 'Daxos, Blessed by the Sun', 'Adamaro, First to Desire', 'Swampbenders', 'Spider-Man No More', 'Selfless Police Captain',
    'Hanweir Militia Captain // Westvale Cult Leader', 'Beanstalk Giant // Fertile Footsteps', 'Glorious Anthem', 'Turn to Frog', 'Overwhelming Stampede']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  function table(...mine: string[]) {
    const game = familyTable(cards)
    mine.forEach((name, index) => game.put(1, name, index ? `${name}-${index}` : 'source'))
    const anywhere = (id: string) => game.seats.flatMap((seat: any) => ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck'].flatMap((zone) => seat[zone])).find((card: any) => card.id === id)
    const size = (id = 'source') => { const view = game.view(anywhere(id)); return [view.power, view.toughness] }
    const many = (seatId: number, name: string, count: number, zone = 'battlefieldCards') => { for (let n = 0; n < count; n += 1) game.put(seatId, name, `${name}-${zone}-${seatId}-${n}`, zone) }
    return { ...game, size, many, anywhere }
  }

  describe('CD2 imported definitions', () => {
    it('follow the game: hands, lands, graveyards, exile, creatures', () => {
      const maro = table('Maro'); maro.many(1, 'Forest', 4, 'handCards')
      expect(maro.size()).toEqual([4, 4])
      const nightmare = table('Nightmare'); nightmare.many(1, 'Swamp', 3); nightmare.many(2, 'Swamp', 2)
      expect(nightmare.size()).toEqual([3, 3])
      const goyf = table('Lhurgoyf'); goyf.many(1, 'Grizzly Bears', 1, 'graveyardCards'); goyf.many(2, 'Grizzly Bears', 2, 'graveyardCards'); goyf.many(2, 'Shock', 2, 'graveyardCards')
      expect(goyf.size()).toEqual([3, 4])
      const cosmo = table('Cosmogoyf'); cosmo.many(1, 'Shock', 2, 'exileCards')
      expect(cosmo.size()).toEqual([2, 3])
      const avatar = table('Serra Avatar'); avatar.seats[0].lifeTotal = 13
      expect(avatar.size()).toEqual([13, 13])
      const adamaro = table('Adamaro, First to Desire'); adamaro.many(2, 'Island', 5, 'handCards'); adamaro.many(1, 'Island', 7, 'handCards')
      expect(adamaro.size()).toEqual([5, 5])
    })
    it('define one part only, with the printed other part', () => {
      const constable = table('An-Havva Constable'); constable.many(2, 'Grizzly Bears', 2)
      expect(constable.size()).toEqual([2, 4])
      const rats = table('Pestilence Rats', 'Pestilence Rats')
      expect(rats.size()).toEqual([1, 3])
      const daxos = table('Daxos, Blessed by the Sun')
      expect(daxos.size()).toEqual([2, 2])
    })
    it('count fade counters and the cards drawn this turn', () => {
      const golem = table('Rusting Golem')
      Object.assign(golem.find('source'), { fadeCounters: 5, counters: { fade: 5 } })
      expect(golem.size()).toEqual([5, 5])
      const duelist = table('Duelist of the Mind')
      expect(duelist.size()).toEqual([0, 3])
      duelist.run('Divination')
      expect(duelist.size()).toEqual([2, 3])
    })
    it('count lands another effect makes Swamps', () => {
      const game = table('Swampbenders'); game.many(1, 'Forest', 2); game.many(2, 'Swamp', 1)
      expect(game.size()).toEqual([3, 3])
    })
    it('apply below counters, pumps, anthems and the own changes of the player', () => {
      const game = table('Crusader of Odric', 'Grizzly Bears')
      expect(game.size()).toEqual([2, 2])
      game.find('source').plusOneCounters = 1
      expect(game.size()).toEqual([3, 3])
      game.run('Giant Growth', { targetCardId: 'source' })
      expect(game.size()).toEqual([6, 6])
      game.put(1, 'Glorious Anthem', 'anthem')
      expect(game.size()).toEqual([7, 7])
      game.find('source').powerModifier = 2
      expect(game.size()).toEqual([9, 7])
    })
    it('die to damage equal to their toughness', () => {
      const game = table('Maro'); game.many(1, 'Forest', 2, 'handCards')
      game.run('Shock', { targetCardId: 'source' })
      expect(game.zone(1, 'graveyardCards')).toContain('source')
      const bigger = table('Maro'); bigger.many(1, 'Forest', 3, 'handCards')
      bigger.run('Shock', { targetCardId: 'source' })
      expect(bigger.find('source')).toBeTruthy()
    })
    it('have the size another effect sets', () => {
      const frog = table('Crusader of Odric', 'Grizzly Bears')
      frog.run('Turn to Frog', { targetCardId: 'source' })
      expect(frog.size()).toEqual([1, 1])
      const humility = table('Crusader of Odric', 'Grizzly Bears'); humility.put(2, 'Humility', 'humility')
      expect(humility.size()).toEqual([1, 1])
    })
    it('work off the battlefield, for their owner', () => {
      const game = table(); game.put(1, 'Maro', 'grave', 'graveyardCards'); game.many(1, 'Forest', 3, 'handCards'); game.put(2, 'Maro', 'theirs', 'handCards')
      expect(game.size('grave')).toEqual([3, 3])
      expect(game.size('theirs')).toEqual([1, 1])
      const worm = table(); worm.put(1, 'Boneyard Mycodrax', 'grave', 'graveyardCards'); worm.many(1, 'Grizzly Bears', 2, 'graveyardCards'); worm.put(1, 'Hill Giant', 'giant')
      expect(worm.size('grave')).toEqual([2, 2])
    })
    it('keep the size they last had: Fling', () => {
      const game = table('Crusader of Odric', 'Grizzly Bears', 'Hill Giant')
      const result = game.cast('Fling', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: ['source'] }] } })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('are copied', () => {
      const game = table('Crusader of Odric', 'Grizzly Bears')
      game.run('Clone', {}, {}, ['source'])
      expect(game.size('Clone-spell')).toEqual([3, 3])
      expect(game.size()).toEqual([3, 3])
    })
    it('are read by other cards that count power', () => {
      const game = table('Crusader of Odric', 'Grizzly Bears', 'Elvish Mystic', 'Hill Giant')
      game.run('Overwhelming Stampede')
      expect(game.size('Elvish Mystic-2')).toEqual([5, 5])
      expect(game.size()).toEqual([8, 8])
    })
    it('keep their own lords and back faces', () => {
      const game = table('Master of Etherium', 'Sol Ring')
      expect(game.size()).toEqual([2, 2])
      const cult = table('Hanweir Militia Captain // Westvale Cult Leader', 'Grizzly Bears', 'Hill Giant')
      expect(cult.size()).toEqual([2, 2])
      cult.find('source').isTransformed = true
      expect(cult.size()).toEqual([3, 3])
      const bean = table('Beanstalk Giant // Fertile Footsteps'); bean.many(1, 'Forest', 4)
      expect(bean.size()).toEqual([4, 4])
    })
  })

  describe('CD2 authored definitions', () => {
    it('count card types in graveyards: Tarmogoyf, Polygoyf, Nighthawk Scavenger', () => {
      for (const [name, size] of [['Tarmogoyf', [3, 4]], ['Polygoyf', [3, 4]], ['Nighthawk Scavenger', [3, 3]]] as const) {
        const game = table(name); game.many(1, 'Sol Ring', 1, 'graveyardCards'); game.many(2, 'Shock', 2, 'graveyardCards'); game.many(2, 'Grizzly Bears', 1, 'graveyardCards')
        expect(game.size(), name).toEqual(size)
      }
    })
    it('Consuming Aberration counts the graveyards of opponents and mills on your casts', () => {
      const game = table('Consuming Aberration'); game.many(2, 'Shock', 2, 'graveyardCards')
      expect(game.size()).toEqual([2, 2])
      const deck = game.seats[1].mainDeck.length
      game.run('Giant Growth', { targetCardId: 'source' })
      expect(game.seats[1].mainDeck.length).toBe(deck - 1)
      expect(game.size()).toEqual([6, 6])
    })
    it('Crackling Drake counts instants and sorceries you own in exile and your graveyard', () => {
      const game = table('Crackling Drake'); game.many(1, 'Shock', 2, 'graveyardCards'); game.many(1, 'Divination', 1, 'exileCards'); game.many(1, 'Grizzly Bears', 1, 'exileCards'); game.many(2, 'Shock', 1, 'graveyardCards')
      expect(game.size()).toEqual([3, 4])
      const entered = table(); entered.enter('Crackling Drake', 'drake'); entered.drain()
      expect(entered.seats[0].handCards.length).toBe(1)
    })
    it('Malignus is half the highest life total of an opponent, rounded up', () => {
      const game = table('Malignus'); game.seats[1].lifeTotal = 17; game.seats[0].lifeTotal = 40
      expect(game.size()).toEqual([9, 9])
    })
    it('Multani counts all hands', () => {
      const game = table('Multani, Maro-Sorcerer'); game.many(1, 'Forest', 2, 'handCards'); game.many(2, 'Forest', 3, 'handCards')
      expect(game.size()).toEqual([5, 5])
    })
    it('Mwonvuli Ooze is 1 plus twice its age counters', () => {
      const game = table('Mwonvuli Ooze')
      expect(game.size()).toEqual([1, 1])
      Object.assign(game.find('source'), { ageCounters: 3, counters: { age: 3 } })
      expect(game.size()).toEqual([7, 7])
    })
    it('Primalcrux counts green mana symbols', () => {
      expect(table('Primalcrux', 'Grizzly Bears').size()).toEqual([7, 7])
    })
    it('Angry Mob counts the Swamps of opponents on your turn only', () => {
      const game = table('Angry Mob'); game.many(2, 'Swamp', 3); game.many(1, 'Swamp', 1)
      expect(game.size()).toEqual([5, 5])
      game.state.activeSeatId = 2
      expect(game.size()).toEqual([2, 2])
    })
    it('Souls of the Lost needs its cost and counts permanent cards', () => {
      const game = table('Souls of the Lost'); game.many(1, 'Grizzly Bears', 2, 'graveyardCards'); game.many(1, 'Swamp', 1, 'graveyardCards'); game.many(1, 'Shock', 1, 'graveyardCards')
      expect(game.size()).toEqual([3, 4])
      expect(table().cast('Souls of the Lost').ok).toBe(false)
    })
    it('Scourge of the Skyclaves is 20 minus the highest life total', () => {
      const game = table('Scourge of the Skyclaves'); game.seats[0].lifeTotal = 9; game.seats[1].lifeTotal = 14
      expect(game.size()).toEqual([6, 6])
      game.seats[0].lifeTotal = 15
      expect(game.size()).toEqual([5, 5])
      const kicked = table(); kicked.seats[0].lifeTotal = 15; kicked.seats[1].lifeTotal = 12
      kicked.run('Scourge of the Skyclaves', {}, { costs: { optional: ['kicker'] } })
      expect([kicked.seats[0].lifeTotal, kicked.seats[1].lifeTotal]).toEqual([7, 6])
      const plain = table(); plain.seats[0].lifeTotal = 15; plain.seats[1].lifeTotal = 12
      plain.run('Scourge of the Skyclaves')
      expect([plain.seats[0].lifeTotal, plain.seats[1].lifeTotal]).toEqual([15, 12])
    })
    it('Toph counts +1/+1 counters on your lands and earthbends', () => {
      const game = table('Forest'); game.enter('Toph, the Blind Bandit', 'toph'); game.drain(['source'])
      expect(game.size('toph')).toEqual([2, 3])
      game.many(1, 'Grizzly Bears', 1); game.find('Grizzly Bears-battlefieldCards-1-0').plusOneCounters = 4
      expect(game.size('toph')).toEqual([2, 3])
    })
    it('Majestic Myriarch gains what your creatures have', () => {
      const game = table('Majestic Myriarch', 'Serra Angel')
      expect(game.size()).toEqual([4, 4])
      game.step('precombatMain'); game.drain()
      const keywords = game.view(game.find('source')).keywords.map((entry: string) => entry.toLowerCase())
      expect(keywords).toEqual(expect.arrayContaining(['flying', 'vigilance']))
      expect(keywords).not.toContain('trample')
    })
  })

  describe('VR1 scripts with a flavor-name line', () => {
    it('Spider-Man No More: a 1/1 Citizen with defender and no other abilities', () => {
      const game = table('Serra Angel')
      game.put(2, 'Spider-Man No More', 'aura').attachedToCardId = 'source'
      const view = game.view(game.find('source'))
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(view.keywords.map((entry: string) => entry.toLowerCase())).toEqual(['defender'])
      expect(view.typeLine).toContain('Citizen')
      expect(view.typeLine).not.toContain('Angel')
    })
    it('Selfless Police Captain passes its counters on', () => {
      const game = table('Grizzly Bears')
      game.run('Selfless Police Captain')
      expect(game.size('Selfless Police Captain-spell')).toEqual([2, 2])
      game.kill('Selfless Police Captain-spell'); game.drain(['source'])
      expect(game.size()).toEqual([3, 3])
    })
  })
})

describe("cl2-enters-as-copy", () => {
  const resolvePendingKeywordChoice = __imp_3_resolvePendingKeywordChoice
  // CL2: "You may have this creature enter as a copy of ..." (imported
  // entersAsCopy): the choice as the spell resolves, the permanents it may
  // copy, and the copy's exceptions (707.9b), which are copiable values (707.9c).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Clone', 'Quicksilver Gargantuan', 'Phyrexian Metamorph', 'Malleable Impostor',
      'Auton Soldier', 'Mirror Image', 'Deceptive Frostkite', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring',
      'Isamaru, Hound of Konda', 'Forest', 'Island'])
  })

  // You (seat 1) control a Hill Giant (3/3), a Craw Wurm (6/4), a Sol Ring and a
  // Forest; the opponent (seat 2) a Grizzly Bears and Isamaru, Hound of Konda.
  function table() {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const mine = [copy('Hill Giant', 'giant', 1), copy('Craw Wurm', 'wurm', 1), copy('Sol Ring', 'ring', 1), copy('Forest', 'forest', 1)]
    const theirs = [copy('Grizzly Bears', 'bears', 2), copy('Isamaru, Hound of Konda', 'isamaru', 2)]
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: id === 1 ? mine : theirs, graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    // Casts the card, resolves it, and returns the ids it may copy.
    const castAndOffer = (name: string, id = `${name}-card`) => {
      const card = copy(name, id, 1)
      seats[0].handCards.push(card)
      const cast = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, {}) as any
      expect(cast.ok, cast.error).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      const decision = state.pendingKeywordChoice?.decision
      expect(decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
      return decision.options.map((option: any) => option.id).sort()
    }
    const choose = (id: string) => {
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: id }).ok).toBe(true)
      while (state.stack.length && !state.pendingKeywordChoice) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    }
    const permanent = (id: string) => seats[0].battlefieldCards.find((card: any) => card.id === id)
    return { castAndOffer, choose, permanent }
  }

  describe('enter as a copy (CL2)', () => {
    it('copies any creature (Clone)', () => {
      const game = table()
      expect(game.castAndOffer('Clone')).toEqual(['bears', 'giant', 'isamaru', 'wurm'])
      game.choose('bears')
      expect(game.permanent('Clone-card')).toMatchObject({ name: 'Grizzly Bears', type_line: 'Creature — Bear' })
      expect(String(game.permanent('Clone-card').power)).toBe('2')
    })

    it('is 7/7, and a copy of it is too (Quicksilver Gargantuan, 707.9c)', () => {
      const game = table()
      game.castAndOffer('Quicksilver Gargantuan')
      game.choose('bears')
      const gargantuan = game.permanent('Quicksilver Gargantuan-card')
      expect(gargantuan.name).toBe('Grizzly Bears')
      expect([String(gargantuan.power), String(gargantuan.toughness)]).toEqual(['7', '7'])
      expect(game.castAndOffer('Clone')).toContain('Quicksilver Gargantuan-card')
      game.choose('Quicksilver Gargantuan-card')
      expect([String(game.permanent('Clone-card').power), String(game.permanent('Clone-card').toughness)]).toEqual(['7', '7'])
    })

    it('copies an artifact or a creature and is an artifact (Phyrexian Metamorph)', () => {
      const game = table()
      expect(game.castAndOffer('Phyrexian Metamorph')).toEqual(['bears', 'giant', 'isamaru', 'ring', 'wurm'])
      game.choose('giant')
      expect(game.permanent('Phyrexian Metamorph-card')).toMatchObject({ name: 'Hill Giant', type_line: 'Artifact Creature — Giant' })
    })

    it('copies only an opponent\'s creature, as a flying Faerie Shapeshifter (Malleable Impostor)', () => {
      const game = table()
      expect(game.castAndOffer('Malleable Impostor')).toEqual(['bears', 'isamaru'])
      game.choose('bears')
      const impostor = game.permanent('Malleable Impostor-card')
      expect(impostor.type_line).toBe('Creature — Bear Faerie Shapeshifter')
      expect(impostor.keywords).toContain('Flying')
    })

    it('copies a legendary creature as a nonlegendary artifact with myriad (Auton Soldier)', () => {
      const game = table()
      game.castAndOffer('Auton Soldier')
      game.choose('isamaru')
      const soldier = game.permanent('Auton Soldier-card')
      expect(soldier.name).toBe('Isamaru, Hound of Konda')
      expect(soldier.type_line).toBe('Artifact Creature — Dog')
      expect(soldier.keywords).toContain('Myriad')
    })

    it('copies only a creature you control (Mirror Image), with power 4 or greater (Deceptive Frostkite)', () => {
      expect(table().castAndOffer('Mirror Image')).toEqual(['giant', 'wurm'])
      const game = table()
      expect(game.castAndOffer('Deceptive Frostkite')).toEqual(['wurm'])
      game.choose('wurm')
      const frostkite = game.permanent('Deceptive Frostkite-card')
      expect(frostkite.type_line).toBe('Creature — Wurm Dragon')
      expect(frostkite.keywords).toContain('Flying')
    })
  })
})
