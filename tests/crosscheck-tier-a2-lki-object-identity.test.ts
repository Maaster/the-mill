import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpell,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
} from '../server/rules-characteristics.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { cycleCard, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { returnExiledCardToBattlefield } from '../server/rules-state/rules-linked-exile.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { withCardFaceFacts } from '../server/faces/face-facts.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

const NAMES = [
  'Academy Rector',
  "Ajani's Pridemate",
  'All Will Be One',
  'Altar of the Brood',
  'Animate Dead',
  'Athreos, Shroud-Veiled',
  'Beacon of Immortality',
  'Blaster, Combat DJ // Blaster, Morale Booster',
  'Body Count',
  'Boon Reflection',
  'Brain Maggot',
  'Brainstealer Dragon',
  'Burnished Hart',
  'Captain Kathryn Janeway',
  'Clockspinning',
  'Cloudshift',
  'Collected Company',
  'Containment Priest',
  'Crazed Firecat',
  'Currency Converter',
  'Dack Fayden, Helping Hand',
  'Detention Sphere',
  'Divination',
  'Dread Slaver',
  'Drover Grizzly',
  'Drudge Skeletons',
  'Earthbending Lesson',
  'Elesh Norn // The Argent Etchings',
  'Elvish Mystic',
  'Elvish Visionary',
  'Essence of Orthodoxy',
  'Essence Pulse',
  'Femeref Enchantress',
  'Flicker of Fate',
  'Flickerwisp',
  'Forest',
  'Gargadon',
  'Ghostly Flicker',
  "Gideon's Avenger",
  'Glorious Anthem',
  'Glowing One',
  'Grizzly Bears',
  'Gruul Ragebeast',
  'Heartstone',
  'Heron of Hope',
  'Hill Giant',
  'Hullbreaker Horror',
  'Hylda of the Icy Crown',
  'Indominus Rex, Alpha',
  'Inspirit, Flagship Vessel',
  'Isamaru, Hound of Konda',
  'Island',
  'Jungle Weaver',
  'Kathril, Aspect Warper',
  'Knight of Malice',
  "Kylox's Voltstrider",
  "Laquatus's Champion",
  "Lich's Mirror",
  'Lightning Bolt',
  'Living Death',
  'Lord of Atlantis',
  'Lucy MacLean, Positively Armed',
  'Mechtitan Core',
  'Memnite',
  'Murder',
  'Mutavault',
  'Mycosynth Lattice',
  'Naturalize',
  'Novel Nunchaku',
  'Noxious Revival',
  'Odric, Blood-Cursed',
  'Ojer Axonil, Deepest Might // Temple of Power',
  'One with Nothing',
  'Opposition Agent',
  'Opt',
  'Ornithopter',
  'Pacifism',
  "Painter's Servant",
  'Path of the Schemer',
  'Peace Talks',
  'Plains',
  'Pressure Point',
  'Prodigal Pyromancer',
  'Pull from Eternity',
  'Raise Dead',
  'Reanimate',
  'Reckless Fireweaver',
  'River Boa',
  'Rubinia Soulsinger',
  'Sanguine Bond',
  'Savannah Lions',
  'Scholarship Sponsor',
  'Serra Paragon',
  'Shock',
  'Simic Guildmage',
  "Smuggler's Copter",
  'Spark Double',
  'Squandered Resources',
  'Stocking the Pantry',
  'Strike It Rich',
  'Swamp',
  'Swarming Goblins',
  'Swords to Plowshares',
  'Syr Konrad, the Grim',
  'Tainted Remedy',
  'Tale of Katara and Toph',
  'Tangle Wire',
  'Tannuk, Steadfast Second',
  "Tawnos's Coffin",
  'Tezzeret, Betrayer of Flesh',
  'The Beamtown Bullies',
  'The Five Doctors',
  'The Fourth Doctor',
  'The Master, Transcendent',
  'The Ozolith',
  'Thought Scour',
  'Thunder-Thrash Elder',
  'Thundermaw Hellkite',
  'Torrent Elemental',
  'Trusty Boomerang',
  'Unsummon',
  'Vampire Nighthawk',
  'Vampiric Tutor',
  'Venerated Loxodon',
  'Voice of All',
  'Winding Constrictor',
  'Worldgorger Dragon',
] as const

describe('External Cross-Check Tier A Package A2: LKI, CR 400.7 Object Identity & CR 104.4b Loops', () => {
  let cards: Map<string, Record<string, unknown>>

  beforeAll(async () => {
    cards = await loadCommanderCardMap([...NAMES])
  })

  function mkCard(name: string, id: string, ownerSeatId = 1, extra: Record<string, unknown> = {}) {
    const row = cards.get(name)
    if (!row) throw new Error(`Missing fixture card: ${name}`)
    return withCardFaceFacts({
      ...structuredClone(row),
      id,
      ownerSeatId,
      rotation: 0,
      damageMarked: 0,
      enteredTurnNumber: 0,
      ...extra,
    }) as any
  }

  function makeTable(seatCount = 2, manaEach = 20) {
    const seats: any[] = Array.from({ length: seatCount }, (_, idx) => ({
      id: idx + 1,
      resumeToken: `seat-${idx + 1}`,
      occupied: true,
      isEliminated: false,
      lifeTotal: 20,
      handCards: [],
      battlefieldCards: [],
      graveyardCards: [],
      exileCards: [],
      mainDeck: [],
      sideboard: [],
      manaCounters: { white: manaEach, blue: manaEach, black: manaEach, red: manaEach, green: manaEach, colorless: manaEach },
      restrictedManaCounters: {},
      landManaProvenance: [],
    }))
    const state: any = {
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      turnNumber: 2,
      step: 'precombatMain',
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      attackers: [],
      blockers: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    let seq = 0
    const put = (seatId: number, name: string, id?: string, zone = 'battlefieldCards', extra: Record<string, unknown> = {}) => {
      const c = mkCard(name, id ?? `${name}-${(seq += 1)}`, seatId, extra)
      seats[seatId - 1][zone].push(c)
      return c
    }
    const trigger = (events: any[] = []) => {
      if (!events.length) return
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
    const resolveOne = () => {
      refreshBattlefieldRuleEffects(seats, state)
      return resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    }
    const answer = (payload: any, chooserSeatId = state.pendingKeywordChoice?.chooserSeatId ?? 1) =>
      resolvePendingKeywordChoice(seats, state, chooserSeatId, payload, getBattlefieldTriggeredAbilities)
    const drain = (answers: any[] = [], maxSteps = 80) => {
      const q = [...answers]
      for (let guard = 0; guard < maxSteps && !state.gameOver && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
        if (!state.pendingKeywordChoice) {
          const r = resolveOne()
          if (!r.ok) return r
          continue
        }
        const ch = state.pendingKeywordChoice
        const dec = ch.decision ?? {}
        if (dec.type === 'castOffer' && q.length === 0) break
        const opts = dec.options ?? ch.options ?? []
        const next = q.shift()
        const first = opts[0]?.value ?? opts[0]?.id
        let payload: any
        if (next && typeof next === 'object' && !Array.isArray(next)) payload = next
        else if (Array.isArray(next)) payload = { values: next, cardIds: next, value: next[0] }
        else if (dec.type === 'chooseObjects' && next !== undefined) payload = { values: [next], cardIds: [next], value: next }
        else if (next === undefined && dec.type === 'orderObjects') {
          const all = opts.map((o: any) => o.value ?? o.id)
          payload = { values: all, cardIds: all }
        } else {
          const val = next ?? first ?? 'yes'
          payload = { value: val, ...(dec.type === 'chooseNumber' ? { number: Number(val) } : {}) }
        }
        const r = answer(payload, ch.chooserSeatId)
        if (!r.ok) return r
      }
      return { ok: true }
    }
    const cast = (seatId: number, cardOrName: any, targets: any = {}, choices: any = {}) => {
      state.prioritySeatId = seatId
      const card = typeof cardOrName === 'string' ? put(seatId, cardOrName, undefined, 'handCards') : cardOrName
      refreshBattlefieldRuleEffects(seats, state)
      return castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
    }
    const activate = (seatId: number, cardId: string, options: any = {}) => {
      state.prioritySeatId = seatId
      return activateLandAbility(
        seats, state, seatId, cardId, options.index ?? 0, options.targetCardId, options.xValue, options.targetSeatId,
        options.discardCardId, options.graveyardCardId, undefined, undefined, options.graveyardCostCardIds,
        options.additionalPermanentCostCardIds, undefined, options.targetStackObjectId, options.color, options.colors,
        options.hybrid, options.targetCardIds, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, options.costPayments,
      )
    }
    const chars = (cardId: string) => {
      const c = findBattlefieldCard(seats, cardId)?.card
      refreshBattlefieldRuleEffects(seats, state)
      return deriveCardCharacteristics(c, state.continuousEffects ?? [], seats, state)
    }
    const kill = (cardId: string) => {
      const found = findBattlefieldCard(seats, cardId)
      const events: any[] = []
      destroyCreatureForRules(seats, state, found, {}, events)
      trigger(events)
      return events
    }
    return { seats, state, put, trigger, resolveOne, answer, drain, cast, activate, chars, kill }
  }

  it('detects CR 104.4b mandatory-loop draws across Worldgorger + Animate Dead boards and Lich\'s Mirror while letting Syr Konrad win', () => {
    // Plain Worldgorger + Animate Dead + Swarming Goblins / Painter's Servant / Thundermaw / Crazed Firecat / Scholarship Sponsor
    for (const companion of ['Swarming Goblins', "Painter's Servant", 'Thundermaw Hellkite', 'Crazed Firecat', 'Scholarship Sponsor']) {
      const g = makeTable(2, 20)
      g.put(1, 'Worldgorger Dragon', 'wgd', 'graveyardCards')
      g.put(1, companion, 'comp', 'battlefieldCards')
      if (companion === 'Scholarship Sponsor') {
        g.put(1, 'Plains', 'p1-land', 'battlefieldCards')
        g.put(2, 'Island', 'p2-i1', 'battlefieldCards')
        g.put(2, 'Island', 'p2-i2', 'battlefieldCards')
      }
      expect(g.cast(1, 'Animate Dead', { targetCardId: 'wgd' }).ok).toBe(true)
      g.drain([], 120)
      expect(g.state.gameOver, companion).toBe(true)
      expect(g.state.gameDrawn, companion).toBe(true)
      expect(g.state.winnerSeatId, companion).toBeNull()
    }

    // Worldgorger + Animate Dead + Brain Maggot (growing stack)
    const gBm = makeTable(2, 20)
    gBm.put(1, 'Worldgorger Dragon', 'wgd', 'graveyardCards')
    gBm.put(1, 'Brain Maggot', 'bm', 'battlefieldCards')
    gBm.put(2, 'Lightning Bolt', 'p2-bolt', 'handCards')
    expect(gBm.cast(1, 'Animate Dead', { targetCardId: 'wgd' }).ok).toBe(true)
    gBm.drain([], 150)
    expect(gBm.state.gameOver).toBe(true)
    expect(gBm.state.gameDrawn).toBe(true)

    // Worldgorger + Animate Dead + Altar of the Brood + Glowing One + Ajani's Pridemate (mills noncreature library then draws)
    const gAltar = makeTable(2, 20)
    gAltar.put(1, 'Worldgorger Dragon', 'wgd', 'graveyardCards')
    gAltar.put(1, 'Altar of the Brood', 'altar', 'battlefieldCards')
    gAltar.put(2, 'Glowing One', 'glow', 'battlefieldCards')
    gAltar.put(2, "Ajani's Pridemate", 'pride', 'battlefieldCards')
    for (let i = 0; i < 6; i += 1) {
      gAltar.put(2, i % 2 === 0 ? 'Lightning Bolt' : 'Swamp', `p2-lib-${i}`, 'mainDeck')
    }
    expect(gAltar.cast(1, 'Animate Dead', { targetCardId: 'wgd' }).ok).toBe(true)
    gAltar.drain([], 200)
    expect(gAltar.state.gameOver).toBe(true)
    expect(gAltar.state.gameDrawn).toBe(true)

    // Positive win control: Worldgorger + Animate Dead + Syr Konrad deals lethal damage before drawing
    const gWin = makeTable(2, 20)
    gWin.seats[1].lifeTotal = 3
    gWin.put(1, 'Worldgorger Dragon', 'wgd', 'graveyardCards')
    gWin.put(1, 'Syr Konrad, the Grim', 'konrad', 'battlefieldCards')
    expect(gWin.cast(1, 'Animate Dead', { targetCardId: 'wgd' }).ok).toBe(true)
    gWin.drain([], 100)
    expect(gWin.state.gameOver).toBe(true)
    expect(Boolean(gWin.state.gameDrawn)).toBe(false)
    expect(gWin.state.winnerSeatId).toBe(1)

    // Lich's Mirror controlled-not-owned with 10 poison counters ends in a draw (CR 104.4b)
    const gMirror = makeTable(2, 20)
    gMirror.seats[0].battlefieldCards.push(mkCard("Lich's Mirror", 'mirror', 2))
    for (let i = 0; i < 10; i += 1) gMirror.put(1, 'Forest', `f-${i}`, 'mainDeck')
    gMirror.seats[0].poisonCounters = 10
    const sba = performStateBasedActions(gMirror.seats, gMirror.state)
    expect(sba.gameOver).toBe(true)
    expect(gMirror.state.gameDrawn).toBe(true)
    expect(sba.winnerSeatId).toBeNull()
  })

  it('enforces CR 400.7 object identity across graveyard/exile/flicker transitions (Currency Converter, Academy Rector, Flickerwisp, Torrent Elemental, Detention Sphere, Milled-this-turn)', () => {
    // Currency Converter ignores discarded card that left graveyard and returned
    const gCc = makeTable(2, 20)
    gCc.put(1, 'Currency Converter', 'cc', 'battlefieldCards')
    gCc.put(1, 'Grizzly Bears', 'bear', 'handCards')
    gCc.put(1, 'Forest', 'pad1', 'mainDeck')
    gCc.put(1, 'Forest', 'pad2', 'mainDeck')
    expect(gCc.cast(1, 'One with Nothing').ok).toBe(true)
    gCc.resolveOne()
    expect(gCc.cast(1, 'Noxious Revival', { targetCardId: 'bear' }).ok).toBe(true)
    gCc.resolveOne()
    expect(gCc.cast(1, 'Thought Scour', { targetSeatId: 1 }).ok).toBe(true)
    gCc.resolveOne()
    gCc.drain(['yes'])
    expect(gCc.seats[0].graveyardCards.some((c: any) => c.id === 'bear')).toBe(true)
    expect(gCc.seats[0].exileCards.some((c: any) => c.id === 'bear')).toBe(false)

    // Academy Rector ignores new graveyard incarnation after zone trip
    const gAr = makeTable(2, 20)
    gAr.put(1, 'Academy Rector', 'ar', 'battlefieldCards')
    gAr.put(1, 'Glorious Anthem', 'ga', 'mainDeck')
    gAr.put(1, 'Forest', 'pad1', 'mainDeck')
    gAr.put(1, 'Forest', 'pad2', 'mainDeck')
    gAr.kill('ar')
    expect(gAr.cast(1, 'Noxious Revival', { targetCardId: 'ar' }).ok).toBe(true)
    gAr.resolveOne()
    expect(gAr.cast(1, 'Thought Scour', { targetSeatId: 1 }).ok).toBe(true)
    gAr.resolveOne()
    gAr.drain(['yes'])
    expect(gAr.seats[0].graveyardCards.some((c: any) => c.id === 'ar')).toBe(true)
    expect(gAr.seats[0].exileCards.some((c: any) => c.id === 'ar')).toBe(false)

    // Flickerwisp delayed return ignores card that left exile and re-entered exile
    const gFw = makeTable(2, 20)
    gFw.put(2, 'Grizzly Bears', 'b2', 'battlefieldCards')
    expect(gFw.cast(1, 'Flickerwisp').ok).toBe(true)
    gFw.resolveOne()
    expect(gFw.answer({ value: 'b2', cardId: 'b2' }, 1).ok).toBe(true)
    gFw.resolveOne()
    expect(gFw.cast(1, 'Pull from Eternity', { targetCardId: 'b2' }).ok).toBe(true)
    gFw.resolveOne()
    expect(gFw.cast(1, 'Reanimate', { targetCardId: 'b2' }).ok).toBe(true)
    gFw.resolveOne()
    expect(gFw.cast(1, 'Swords to Plowshares', { targetCardId: 'b2' }).ok).toBe(true)
    gFw.resolveOne()
    gFw.state.step = 'endStep'
    gFw.trigger([{ type: 'end-step-begins', cardId: 'b2', seatId: 1 }])
    gFw.drain()
    expect(Boolean(findBattlefieldCard(gFw.seats, 'b2'))).toBe(false)
    expect(gFw.seats[1].exileCards.some((c: any) => c.id === 'b2')).toBe(true)

    // Torrent Elemental + Containment Priest: exiled instead of entering -> stays exiled
    const gTe = makeTable(2, 20)
    gTe.put(2, 'Containment Priest', 'cp', 'battlefieldCards')
    gTe.put(1, 'Torrent Elemental', 'te', 'exileCards')
    expect(gTe.activate(1, 'te', { index: 0, hybrid: ['black', 'green'] }).ok).toBe(true)
    gTe.drain()
    expect(Boolean(findBattlefieldCard(gTe.seats, 'te'))).toBe(false)
    expect(gTe.seats[0].exileCards.some((c: any) => c.id === 'te')).toBe(true)

    // Detention Sphere blinked with new ETB above old LTB keeps newly exiled permanent in exile
    const gDs = makeTable(2, 20)
    gDs.put(1, 'Detention Sphere', 'ds', 'battlefieldCards')
    gDs.put(2, 'Grizzly Bears', 'old-exiled', 'exileCards', {
      exiledWithCardId: 'ds',
      exiledWithLink: { cardId: 'ds', exits: 0 },
    })
    findBattlefieldCard(gDs.seats, 'ds').card.returnLinkedExileOnLeave = true
    gDs.put(2, 'Hill Giant', 'new-target', 'battlefieldCards')
    expect(gDs.cast(1, 'Flicker of Fate', { targetCardId: 'ds' }).ok).toBe(true)
    gDs.resolveOne()
    const etbIdx = gDs.state.stack.findIndex((s: any) => !/return/i.test(s.label ?? ''))
    if (etbIdx >= 0 && etbIdx !== gDs.state.stack.length - 1) {
      const [etb] = gDs.state.stack.splice(etbIdx, 1)
      gDs.state.stack.push(etb)
    }
    gDs.drain(['new-target'])
    expect(Boolean(findBattlefieldCard(gDs.seats, 'new-target'))).toBe(false)
    expect(gDs.seats[1].exileCards.some((c: any) => c.id === 'new-target')).toBe(true)
    expect(Boolean(findBattlefieldCard(gDs.seats, 'old-exiled'))).toBe(true)

    // Milled-this-turn evicts card that left graveyard and returned the same turn
    const gMill = makeTable(2, 20)
    gMill.put(1, 'The Master, Transcendent', 'master', 'battlefieldCards', { enteredTurnNumber: 0 })
    gMill.put(1, 'Forest', 'draw-pad', 'mainDeck')
    gMill.put(1, 'Forest', 'mill-pad', 'mainDeck')
    gMill.put(1, 'Grizzly Bears', 'milled-bear', 'mainDeck')
    expect(gMill.cast(1, 'Thought Scour', { targetSeatId: 1 }).ok).toBe(true)
    gMill.drain()
    expect(gMill.cast(1, 'Raise Dead', { targetCardId: 'milled-bear' }).ok).toBe(true)
    gMill.drain()
    expect(gMill.cast(1, 'One with Nothing').ok).toBe(true)
    gMill.drain()
    expect(gMill.activate(1, 'master', { index: 0, targetCardId: 'milled-bear' }).ok).toBe(false)
  })

  it('enforces CR 400.7 across battlefield flickers on Crew, Saddle, Station, Venerated Loxodon, Gruul Ragebeast, Trusty Boomerang, Novel Nunchaku & Athreos', () => {
    const g = makeTable(2, 20)
    g.put(1, "Smuggler's Copter", 'copter', 'battlefieldCards')
    g.put(1, 'Forest', 'f-pad', 'battlefieldCards')
    g.put(1, 'Drover Grizzly', 'mount', 'battlefieldCards')
    g.put(1, 'Inspirit, Flagship Vessel', 'station-ship', 'battlefieldCards')
    g.put(1, 'Grizzly Bears', 'b1', 'battlefieldCards')
    g.put(1, 'Hill Giant', 'b2', 'battlefieldCards')
    g.put(1, 'Grizzly Bears', 'b3', 'battlefieldCards')

    expect(activateKeywordAbility(g.seats, g.state, 1, 'copter', 'crew', undefined, undefined, ['b1']).ok).toBe(true)
    expect(g.cast(1, 'Ghostly Flicker', { targetCardIds: ['copter', 'f-pad'] }).ok).toBe(true)
    g.drain()
    expect(/\bCreature\b/.test(g.chars('copter').typeLine)).toBe(false)

    expect(activateKeywordAbility(g.seats, g.state, 1, 'mount', 'saddle', undefined, undefined, ['b2']).ok).toBe(true)
    expect(g.cast(1, 'Cloudshift', { targetCardId: 'mount' }).ok).toBe(true)
    g.drain()
    expect(findBattlefieldCard(g.seats, 'mount').card.saddledTurnNumber).not.toBe(g.state.turnNumber)

    expect(activateKeywordAbility(g.seats, g.state, 1, 'station-ship', 'station', 'b3').ok).toBe(true)
    expect(g.cast(1, 'Ghostly Flicker', { targetCardIds: ['station-ship', 'f-pad'] }).ok).toBe(true)
    g.drain()
    expect(getCounterAmount(findBattlefieldCard(g.seats, 'station-ship').card, 'charge')).toBe(0)

    // Venerated Loxodon skips flickered convoker while buffing surviving convokers
    const gLox = makeTable(2, 20)
    for (let i = 0; i < 5; i += 1) gLox.put(1, 'Savannah Lions', `c-${i}`, 'battlefieldCards')
    expect(gLox.cast(1, 'Venerated Loxodon', {}, { convokeCardIds: ['c-0', 'c-1', 'c-2', 'c-3', 'c-4'] }).ok).toBe(true)
    gLox.resolveOne()
    expect(gLox.cast(1, 'Cloudshift', { targetCardId: 'c-0' }).ok).toBe(true)
    gLox.resolveOne()
    gLox.drain()
    expect(findBattlefieldCard(gLox.seats, 'c-0').card.plusOneCounters ?? 0).toBe(0)
    expect(findBattlefieldCard(gLox.seats, 'c-1').card.plusOneCounters).toBe(1)

    // Gruul Ragebeast fight trigger fizzles fight when entrant flickers
    const gGr = makeTable(2, 20)
    gGr.put(1, 'Gruul Ragebeast', 'gr', 'battlefieldCards')
    gGr.put(2, 'Hill Giant', 'opp-hg', 'battlefieldCards')
    expect(gGr.cast(1, 'Hill Giant').ok).toBe(true)
    gGr.resolveOne()
    const myHg = gGr.seats[0].battlefieldCards.find((c: any) => c.name === 'Hill Giant')
    expect(gGr.answer({ value: 'opp-hg', cardId: 'opp-hg' }, 1).ok).toBe(true)
    expect(gGr.cast(1, 'Cloudshift', { targetCardId: myHg.id }).ok).toBe(true)
    gGr.resolveOne()
    expect(gGr.answer({ value: 'opp-hg', cardId: 'opp-hg' }, 1).ok).toBe(true)
    gGr.state.stack.pop()
    gGr.drain()
    expect(findBattlefieldCard(gGr.seats, 'opp-hg').card.damageMarked ?? 0).toBe(0)

    // Trusty Boomerang flickered in response stays on battlefield
    const gTb = makeTable(2, 20)
    gTb.put(1, 'Grizzly Bears', 'host', 'battlefieldCards', { enteredTurnNumber: 0 })
    gTb.put(1, 'Trusty Boomerang', 'boom', 'battlefieldCards')
    gTb.put(1, 'Forest', 'f-pad', 'battlefieldCards')
    gTb.put(2, 'Hill Giant', 'opp', 'battlefieldCards')
    expect(activateKeywordAbility(gTb.seats, gTb.state, 1, 'boom', 'equip', 'host').ok).toBe(true)
    gTb.drain()
    expect(gTb.activate(1, 'host', { index: 0, targetCardId: 'opp' }).ok).toBe(true)
    expect(gTb.cast(1, 'Ghostly Flicker', { targetCardIds: ['boom', 'f-pad'] }).ok).toBe(true)
    gTb.drain()
    expect(Boolean(findBattlefieldCard(gTb.seats, 'boom'))).toBe(true)
    expect(gTb.seats[0].handCards.some((c: any) => c.id === 'boom')).toBe(false)

    // Novel Nunchaku flickered onto new host does not fight via new host
    const gNn = makeTable(2, 20)
    gNn.put(1, 'Grizzly Bears', 'h1', 'battlefieldCards')
    gNn.put(1, 'Hill Giant', 'h2', 'battlefieldCards')
    gNn.put(1, 'Forest', 'f-pad', 'battlefieldCards')
    gNn.put(2, 'Grizzly Bears', 'opp', 'battlefieldCards')
    expect(gNn.cast(1, 'Novel Nunchaku').ok).toBe(true)
    gNn.resolveOne()
    while (gNn.state.pendingKeywordChoice) {
      const ch = gNn.state.pendingKeywordChoice
      const opts = ch.decision?.options ?? ch.options ?? []
      gNn.answer({ value: opts[0]?.value ?? opts[0]?.id, cardId: opts[0]?.value ?? opts[0]?.id }, ch.chooserSeatId)
    }
    const nun = gNn.seats[0].battlefieldCards.find((c: any) => c.name === 'Novel Nunchaku')
    expect(gNn.cast(1, 'Ghostly Flicker', { targetCardIds: [nun.id, 'f-pad'] }).ok).toBe(true)
    gNn.resolveOne()
    while (gNn.state.pendingKeywordChoice) {
      const ch = gNn.state.pendingKeywordChoice
      const opts = ch.decision?.options ?? ch.options ?? []
      gNn.answer({ value: opts[0]?.value ?? opts[0]?.id, cardId: opts[0]?.value ?? opts[0]?.id }, ch.chooserSeatId)
    }
    if (gNn.state.stack.length > 1) gNn.state.stack.pop()
    gNn.drain(['h1', 'yes', 'opp'])
    expect(Boolean(findBattlefieldCard(gNn.seats, 'opp'))).toBe(true)

    // Athreos, Shroud-Veiled strips coin counter when returning creature
    const gAth = makeTable(2, 20)
    gAth.put(1, 'Athreos, Shroud-Veiled', 'ath', 'battlefieldCards')
    gAth.put(2, 'Grizzly Bears', 'b2', 'battlefieldCards')
    gAth.state.step = 'endStep'
    gAth.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    gAth.drain(['b2'])
    expect(getCounterAmount(findBattlefieldCard(gAth.seats, 'b2').card, 'coin')).toBe(1)
    gAth.state.step = 'precombatMain'
    expect(gAth.cast(1, 'Murder', { targetCardId: 'b2' }).ok).toBe(true)
    gAth.drain()
    expect(getCounterAmount(findBattlefieldCard(gAth.seats, 'b2').card, 'coin')).toBe(0)
  })

  it('handles LKI & zone-departure events (Blaster Modular, Regeneration tap, Earthbend, Serra Paragon, Warp, Femeref SBA pass, Ojer Axonil, Body Count, Laquatus, Janeway, Dack)', () => {
    // Blaster, Combat DJ granted Modular dies trigger
    const gBl = makeTable(2, 20)
    gBl.put(1, 'Blaster, Combat DJ // Blaster, Morale Booster', 'blaster', 'battlefieldCards')
    gBl.put(1, 'Memnite', 'mem', 'battlefieldCards')
    expect(gBl.cast(1, 'Ornithopter').ok).toBe(true)
    gBl.drain()
    const orni = gBl.seats[0].battlefieldCards.find((c: any) => c.name === 'Ornithopter')
    expect(orni.plusOneCounters).toBe(1)
    gBl.kill(orni.id)
    gBl.drain(['mem'])
    expect(findBattlefieldCard(gBl.seats, 'mem').card.plusOneCounters).toBe(1)

    // Regeneration tap triggers Gideon's Avenger & Tale of Katara and Toph when untapped, not when already tapped
    const gReg = makeTable(2, 20)
    gReg.state.activeSeatId = 2
    gReg.put(1, "Gideon's Avenger", 'ga', 'battlefieldCards')
    gReg.put(2, 'Tale of Katara and Toph', 'tale', 'battlefieldCards')
    gReg.put(2, 'River Boa', 'boa', 'battlefieldCards', { regenerationShields: 1, rotation: 0 })
    gReg.put(2, 'Drudge Skeletons', 'tapped-sk', 'battlefieldCards', { regenerationShields: 1, rotation: 90 })
    gReg.kill('boa')
    gReg.drain()
    expect(findBattlefieldCard(gReg.seats, 'ga').card.plusOneCounters).toBe(1)
    expect(findBattlefieldCard(gReg.seats, 'boa').card.plusOneCounters).toBe(1)
    gReg.kill('tapped-sk')
    gReg.drain()
    expect(findBattlefieldCard(gReg.seats, 'ga').card.plusOneCounters).toBe(1)

    // Earthbent land returns tapped on Murder & SBA lethal damage
    const gEb = makeTable(2, 20)
    gEb.put(1, 'Forest', 'f1', 'battlefieldCards')
    expect(gEb.cast(1, 'Earthbending Lesson', { targetCardId: 'f1' }).ok).toBe(true)
    gEb.drain()
    expect(gEb.cast(2, 'Murder', { targetCardId: 'f1' }).ok).toBe(true)
    gEb.drain()
    expect(findBattlefieldCard(gEb.seats, 'f1').card.rotation).toBe(90)

    // Serra Paragon + Murder exiles and gains 2 life
    const gSp = makeTable(2, 20)
    gSp.put(1, 'Serra Paragon', 'sp', 'battlefieldCards')
    const gyBear = gSp.put(1, 'Grizzly Bears', 'gy-b', 'graveyardCards')
    expect(gSp.cast(1, gyBear, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(true)
    gSp.drain()
    expect(gSp.cast(2, 'Murder', { targetCardId: 'gy-b' }).ok).toBe(true)
    gSp.drain()
    expect(gSp.seats[0].exileCards.some((c: any) => c.id === 'gy-b')).toBe(true)
    expect(gSp.seats[0].lifeTotal).toBe(22)

    // Tannuk Warp end-step exile fires Worldgorger Dragon LTB trigger
    const gWarp = makeTable(2, 20)
    gWarp.put(1, 'Tannuk, Steadfast Second', 'tannuk', 'battlefieldCards')
    gWarp.put(1, 'Grizzly Bears', 'bear', 'battlefieldCards')
    const wgd = gWarp.put(1, 'Worldgorger Dragon', 'wgd', 'handCards')
    expect(gWarp.cast(1, wgd, {}, { warp: true }).ok).toBe(true)
    gWarp.drain()
    gWarp.state.step = 'endStep'
    gWarp.trigger([{ type: 'warp-expires', cardId: 'wgd', seatId: 1 }])
    gWarp.drain()
    expect(Boolean(findBattlefieldCard(gWarp.seats, 'bear'))).toBe(true)

    // Femeref Enchantress dying in SBA pass 1 ignores Aura falling off in pass 2 (CR 704.3)
    const gFe = makeTable(2, 20)
    gFe.put(1, 'Femeref Enchantress', 'fe', 'battlefieldCards')
    gFe.put(1, 'Pacifism', 'pac', 'battlefieldCards', { attachedToCardId: 'fe' })
    gFe.put(1, 'Forest', 'd1', 'mainDeck')
    expect(gFe.cast(2, 'Shock', { targetCardId: 'fe' }).ok).toBe(true)
    gFe.drain()
    expect(gFe.seats[0].handCards).toHaveLength(0)

    // Ojer Axonil dies trigger returns tapped and transformed
    const gAx = makeTable(2, 20)
    gAx.put(1, 'Ojer Axonil, Deepest Might // Temple of Power', 'axonil', 'battlefieldCards')
    gAx.kill('axonil')
    gAx.drain()
    expect(findBattlefieldCard(gAx.seats, 'axonil')?.card.isTransformed).toBe(true)
    expect(findBattlefieldCard(gAx.seats, 'axonil')?.card.rotation).toBe(90)

    // Body Count draws for creatures that died under your control this turn
    const gBc = makeTable(2, 20)
    gBc.put(1, 'Grizzly Bears', 'b1', 'battlefieldCards')
    gBc.put(1, 'Grizzly Bears', 'b2', 'battlefieldCards')
    gBc.put(1, 'Forest', 'd1', 'mainDeck')
    gBc.put(1, 'Forest', 'd2', 'mainDeck')
    expect(gBc.cast(2, 'Murder', { targetCardId: 'b1' }).ok).toBe(true)
    gBc.drain()
    expect(gBc.cast(2, 'Murder', { targetCardId: 'b2' }).ok).toBe(true)
    gBc.drain()
    expect(gBc.cast(1, 'Body Count').ok).toBe(true)
    gBc.drain()
    expect(gBc.seats[0].handCards).toHaveLength(2)

    // Laquatus's Champion killed with ETB on stack still gains 6 life for targeted opponent
    const gLaq = makeTable(2, 20)
    expect(gLaq.cast(1, "Laquatus's Champion").ok).toBe(true)
    gLaq.resolveOne()
    expect(gLaq.answer({ value: '2', seatId: 2 }, 1).ok).toBe(true)
    const champ = gLaq.seats[0].battlefieldCards.find((c: any) => c.name === "Laquatus's Champion")
    expect(gLaq.cast(2, 'Murder', { targetCardId: champ.id }).ok).toBe(true)
    gLaq.drain()
    expect(gLaq.seats[1].lifeTotal).toBe(20)

    // Captain Kathryn Janeway explores with stolen/bounced creature's LKI controller
    const gJan = makeTable(2, 20)
    gJan.put(1, 'Captain Kathryn Janeway', 'janeway', 'battlefieldCards')
    gJan.put(1, 'Forest', 'p1-top', 'mainDeck')
    gJan.put(2, 'Forest', 'p2-top', 'mainDeck')
    gJan.put(2, 'Rubinia Soulsinger', 'rubinia', 'battlefieldCards', { enteredTurnNumber: 0 })
    expect(gJan.cast(1, 'Grizzly Bears').ok).toBe(true)
    gJan.resolveOne()
    const bear = gJan.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(gJan.activate(2, 'rubinia', { index: 0, targetCardId: bear.id }).ok).toBe(true)
    gJan.resolveOne()
    expect(gJan.cast(2, 'Unsummon', { targetCardId: bear.id }).ok).toBe(true)
    gJan.resolveOne()
    expect(gJan.resolveOne().ok).toBe(true)
    expect(gJan.seats[1].handCards.some((c: any) => c.id === 'p2-top')).toBe(true)
    expect(gJan.seats[0].mainDeck.some((c: any) => c.id === 'p1-top')).toBe(true)

    // Dack Fayden, Helping Hand queues ETB triggers under Dack's controller
    const gDack = makeTable(2, 20)
    gDack.put(1, 'Island', 'draw-1', 'mainDeck')
    gDack.put(1, 'Elvish Visionary', 'ev-top', 'mainDeck')
    gDack.put(2, 'Island', 'p2-draw', 'mainDeck')
    expect(gDack.cast(1, 'Dack Fayden, Helping Hand').ok).toBe(true)
    gDack.drain()
    expect(gDack.seats[0].handCards.some((c: any) => c.id === 'draw-1')).toBe(true)
    expect(gDack.seats[1].handCards).toHaveLength(0)
  })

  it('verifies ETB/LTB counter, entry, & linked-exile seams (Indominus Rex, All Will Be One, Stocking the Pantry, Argent Etchings, Path of the Schemer, Living Death APNAP, Devour, Mechtitan Core, Tawnos\'s Coffin, Kylox, Brainstealer)', () => {
    // Indominus Rex + Winding Constrictor + The Ozolith (cast + Spark Double clone)
    const gRex = makeTable(2, 20)
    gRex.put(1, 'Winding Constrictor', 'wc', 'battlefieldCards')
    gRex.put(1, 'The Ozolith', 'ozo', 'battlefieldCards')
    gRex.put(1, 'Vampire Nighthawk', 'vn', 'handCards')
    for (let i = 0; i < 10; i += 1) gRex.put(1, 'Forest', `lib-${i}`, 'mainDeck')
    const rexCard = gRex.put(1, 'Indominus Rex, Alpha', 'rex', 'handCards')
    const hybrids = (getCardSpell(rexCard)?.cost?.hybridMana ?? []).map((sym: any) => sym.options[0])
    expect(gRex.cast(1, rexCard, {}, { hybridManaPayments: hybrids }).ok).toBe(true)
    gRex.drain([['vn']])
    expect(getCounterAmount(findBattlefieldCard(gRex.seats, 'rex').card, 'flying')).toBe(2)
    expect(gRex.seats[0].handCards).toHaveLength(6)
    gRex.kill('rex')
    gRex.drain()
    expect(getCounterAmount(findBattlefieldCard(gRex.seats, 'ozo').card, 'flying')).toBe(3)

    // All Will Be One ignores counters added to exiled suspended card
    const gAwbo = makeTable(2, 20)
    gAwbo.put(1, 'All Will Be One', 'awbo', 'battlefieldCards')
    gAwbo.put(1, 'Gargadon', 'garg', 'exileCards', { timeCounters: 3, suspendInExile: true, suspendControllerSeatId: 1 })
    expect(gAwbo.cast(1, 'Clockspinning', { targetCardId: 'garg' }).ok).toBe(true)
    gAwbo.drain(['add'])
    expect(gAwbo.seats[1].lifeTotal).toBe(20)

    // Stocking the Pantry triggers on returnExiledCardToBattlefield with +1/+1 counter
    const gStp = makeTable(2, 20)
    gStp.put(1, 'Stocking the Pantry', 'stp', 'battlefieldCards')
    const exBear = gStp.put(1, 'Grizzly Bears', 'ex-bear', 'exileCards')
    const evts: any[] = []
    returnExiledCardToBattlefield(gStp.seats, gStp.state, gStp.seats[0], exBear, gStp.seats[0], false, evts, 1)
    gStp.trigger(evts)
    gStp.drain()
    expect(getCounterAmount(findBattlefieldCard(gStp.seats, 'stp').card, 'supply')).toBe(1)

    // The Argent Etchings Chapter I does not trigger Essence of Orthodoxy on Incubator entry
    const gNorn = makeTable(2, 20)
    gNorn.put(1, 'Essence of Orthodoxy', 'eo', 'battlefieldCards')
    gNorn.put(1, 'Elesh Norn // The Argent Etchings', 'norn', 'battlefieldCards', { enteredTurnNumber: 0 })
    for (let i = 0; i < 3; i += 1) gNorn.put(1, 'Grizzly Bears', `sac-${i}`, 'battlefieldCards')
    expect(gNorn.activate(1, 'norn', { index: 0, costPayments: [{ cardIds: ['sac-0', 'sac-1', 'sac-2'] }] }).ok).toBe(true)
    gNorn.drain()
    expect(gNorn.seats[0].battlefieldCards.filter((c: any) => c.isToken === true)).toHaveLength(5)

    // Path of the Schemer & Mycosynth Lattice + Reanimate trigger Reckless Fireweaver
    const gPs = makeTable(2, 20)
    gPs.put(1, 'Reckless Fireweaver', 'rf', 'battlefieldCards')
    gPs.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
    expect(gPs.cast(1, 'Path of the Schemer').ok).toBe(true)
    gPs.drain(['1', ['gy-bear'], 'chaos', 'chaos'])
    expect(gPs.seats[1].lifeTotal).toBe(19)

    // Living Death prompts simultaneous entry choices in APNAP order
    const gLd = makeTable(3, 20)
    gLd.state.activeSeatId = 2
    gLd.put(1, 'Voice of All', 'v1', 'graveyardCards')
    gLd.put(2, 'Voice of All', 'v2', 'graveyardCards')
    gLd.put(3, 'Voice of All', 'v3', 'graveyardCards')
    expect(gLd.cast(2, 'Living Death').ok).toBe(true)
    gLd.resolveOne()
    const choosers: number[] = []
    for (let i = 0; i < 6 && gLd.state.pendingKeywordChoice; i += 1) {
      const ch = gLd.state.pendingKeywordChoice
      choosers.push(ch.chooserSeatId)
      const firstOpt = (ch.decision?.options ?? ch.options ?? [])[0]
      expect(gLd.answer({ value: firstOpt?.value ?? firstOpt?.id }, ch.chooserSeatId).ok).toBe(true)
    }
    expect(choosers).toEqual([2, 3, 1])

    // Collected Company + Thunder-Thrash Elder Devour excludes co-entering Elvish Mystic
    const gCoco = makeTable(2, 20)
    gCoco.put(1, 'Elvish Mystic', 'em', 'mainDeck')
    gCoco.put(1, 'Thunder-Thrash Elder', 'tte', 'mainDeck')
    expect(gCoco.cast(1, 'Collected Company').ok).toBe(true)
    gCoco.resolveOne()
    expect(gCoco.answer({ cardIds: ['em', 'tte'], values: ['em', 'tte'] }, 1).ok).toBe(true)
    expect(Boolean(findBattlefieldCard(gCoco.seats, 'em'))).toBe(true)
    expect(findBattlefieldCard(gCoco.seats, 'tte').card.plusOneCounters ?? 0).toBe(0)

    // Mechtitan Core with 4 Servo tokens stays exiled when Mechtitan leaves
    const gMc = makeTable(2, 20)
    gMc.put(1, 'Mechtitan Core', 'core', 'battlefieldCards', { enteredTurnNumber: 0 })
    for (let i = 0; i < 4; i += 1) {
      gMc.seats[0].battlefieldCards.push({
        id: `servo-${i}`, name: 'Servo', type_line: 'Token Artifact Creature — Servo',
        power: '1', toughness: '1', isToken: true, ownerSeatId: 1, rotation: 0, keywords: [], colors: [],
      })
    }
    expect(gMc.activate(1, 'core', { index: 0, additionalPermanentCostCardIds: ['servo-0', 'servo-1', 'servo-2', 'servo-3'] }).ok).toBe(true)
    gMc.drain()
    const mechtitan = gMc.seats[0].battlefieldCards.find((c: any) => c.name === 'Mechtitan')
    expect(gMc.cast(2, 'Unsummon', { targetCardId: mechtitan.id }).ok).toBe(true)
    gMc.drain()
    expect(Boolean(findBattlefieldCard(gMc.seats, 'core'))).toBe(false)
    expect(gMc.seats[0].exileCards.some((c: any) => c.id === 'core')).toBe(true)

    // Tawnos's Coffin returns all exiled creatures on LTB
    const gTc = makeTable(2, 20)
    gTc.put(1, "Tawnos's Coffin", 'coffin', 'battlefieldCards')
    gTc.put(1, 'Grizzly Bears', 'x1', 'exileCards', { exiledWithCardId: 'coffin', tawnosCoffinCounters: { '+1/+1': 1 } })
    gTc.put(1, 'Hill Giant', 'x2', 'exileCards', { exiledWithCardId: 'coffin', tawnosCoffinCounters: { '+1/+1': 2 } })
    expect(gTc.cast(2, 'Naturalize', { targetCardId: 'coffin' }).ok).toBe(true)
    gTc.drain()
    expect(Boolean(findBattlefieldCard(gTc.seats, 'x1'))).toBe(true)
    expect(Boolean(findBattlefieldCard(gTc.seats, 'x2'))).toBe(true)

    // Kylox's Voltstrider Collect Evidence 6 links exiled graveyard cost cards
    const gKv = makeTable(2, 20)
    gKv.put(1, "Kylox's Voltstrider", 'kv', 'battlefieldCards', { enteredTurnNumber: 0 })
    gKv.put(1, 'Lightning Bolt', 'bolt1', 'graveyardCards')
    gKv.put(1, 'Divination', 'div1', 'graveyardCards')
    gKv.put(1, 'Hill Giant', 'hg1', 'graveyardCards')
    expect(gKv.activate(1, 'kv', { index: 0, graveyardCostCardIds: ['bolt1', 'div1', 'hg1'] }).ok).toBe(true)
    expect(gKv.seats[0].exileCards.every((c: any) => c.exiledWithCardId === 'kv')).toBe(true)

    // Brainstealer Dragon deals MV life loss on stack-resolved opponent-owned permanent
    const gBsd = makeTable(2, 20)
    gBsd.put(1, 'Brainstealer Dragon', 'bsd', 'battlefieldCards')
    gBsd.put(2, 'Grizzly Bears', 'p2-bear', 'mainDeck')
    gBsd.state.step = 'endStep'
    gBsd.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    gBsd.drain()
    const exiledBear = gBsd.seats[0].exileCards.find((c: any) => c.id === 'p2-bear')
    gBsd.state.step = 'precombatMain'
    expect(gBsd.cast(1, exiledBear, {}, { sourceZone: 'landImpulse' }).ok).toBe(true)
    gBsd.drain()
    expect(gBsd.seats[1].lifeTotal).toBe(18)
  })

  it('verifies targeting, cost, layer & life-tracking seams (Tangle Wire, Mutavault, Heartstone/Tezzeret, Peace Talks, Beamtown Bullies, Lucy MacLean, Hullbreaker, Simic Guildmage, Hexproof from, Essence Pulse, Boon Reflection, Five Doctors, Squandered, Opposition Agent)', () => {
    // Tangle Wire opponent tap does not trigger Hylda of the Icy Crown, whereas Pressure Point does
    const gTw = makeTable(2, 20)
    gTw.put(1, 'Hylda of the Icy Crown', 'hylda', 'battlefieldCards')
    gTw.put(1, 'Tangle Wire', 'wire', 'battlefieldCards', { fadeCounters: 1 })
    gTw.put(1, 'Forest', 'p1-draw-pad', 'mainDeck')
    gTw.put(2, 'Grizzly Bears', 'p2-bear', 'battlefieldCards')
    gTw.put(2, 'Hill Giant', 'p2-hg', 'battlefieldCards')
    gTw.state.activeSeatId = 2
    gTw.state.step = 'upkeep'
    gTw.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
    gTw.drain(['p2-bear'])
    expect(gTw.state.stack).toHaveLength(0)
    expect(gTw.cast(1, 'Pressure Point', { targetCardId: 'p2-hg' }).ok).toBe(true)
    gTw.resolveOne()
    expect(gTw.state.stack.some((s: any) => s.sourceCardId === 'hylda')).toBe(true)

    // Mutavault animated after Lord of Atlantis gains Islandwalk (Layer 4 addAllCreatureTypes)
    const gMv = makeTable(2, 20)
    gMv.put(1, 'Lord of Atlantis', 'lord', 'battlefieldCards')
    gMv.put(1, 'Mutavault', 'mv', 'battlefieldCards')
    expect(gMv.activate(1, 'mv', { index: 0 }).ok).toBe(true)
    gMv.drain()
    expect(gMv.chars('mv').keywords).toContain('Islandwalk')

    // Heartstone excludes off-battlefield Cycling & stacks cleanly with Tezzeret to {0}
    const gHs = makeTable(2, 0)
    gHs.put(1, 'Heartstone', 'hs', 'battlefieldCards')
    const weaver = gHs.put(1, 'Jungle Weaver', 'jw', 'handCards')
    gHs.seats[0].manaCounters.colorless = 1
    expect(cycleCard(gHs.seats, gHs.state, 1, weaver.id).ok).toBe(false)

    const gTez = makeTable(2, 0)
    gTez.put(1, 'Heartstone', 'hs', 'battlefieldCards')
    gTez.put(1, 'Tezzeret, Betrayer of Flesh', 'tez', 'battlefieldCards')
    gTez.put(1, 'Burnished Hart', 'hart', 'battlefieldCards', { enteredTurnNumber: 0 })
    expect(gTez.activate(1, 'hart', { index: 0 }).ok).toBe(true)

    // Peace Talks blocks activated abilities, allows triggered abilities
    const gPt = makeTable(2, 20)
    gPt.put(1, 'Prodigal Pyromancer', 'pyro', 'battlefieldCards', { enteredTurnNumber: 0 })
    const b2 = gPt.put(2, 'Grizzly Bears', 'bear2', 'battlefieldCards')
    expect(gPt.cast(1, 'Peace Talks').ok).toBe(true)
    gPt.drain()
    expect(gPt.activate(1, 'pyro', { index: 0, targetSeatId: 2 }).ok).toBe(false)
    expect(gPt.activate(1, 'pyro', { index: 0, targetCardId: 'bear2' }).ok).toBe(false)
    expect(isLegalTarget(gPt.seats, gPt.state, { cardId: 'bear2', requireCreature: true }, 1, b2, 'triggeredAbility')).toBe(true)

    // The Beamtown Bullies rejects legendary graveyard card and goads cleanly
    const gBb = makeTable(2, 20)
    gBb.put(1, 'The Beamtown Bullies', 'bb', 'battlefieldCards', { enteredTurnNumber: 0 })
    gBb.put(1, 'Isamaru, Hound of Konda', 'isa', 'graveyardCards')
    gBb.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
    gBb.state.activeSeatId = 2
    expect(gBb.activate(1, 'bb', { index: 0, targetCardId: 'isa', targetSeatId: 2 }).ok).toBe(false)
    expect(gBb.activate(1, 'bb', { index: 0, targetCardId: 'bear', targetSeatId: 2 }).ok).toBe(true)
    gBb.drain()
    gBb.state.step = 'declareAttackers'
    gBb.state.prioritySeatId = 2
    expect(() => declareAttacker(gBb.seats, gBb.state, 2, 'bear', 1)).not.toThrow()

    // Lucy MacLean excludes entering token's controller
    const gLucy = makeTable(3, 20)
    gLucy.put(1, 'Lucy MacLean, Positively Armed', 'lucy', 'battlefieldCards')
    expect(gLucy.cast(1, 'Strike It Rich').ok).toBe(true)
    gLucy.resolveOne()
    expect((gLucy.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => Number(o.value))).toEqual([2, 3])

    // Hullbreaker Horror Choose no mode removes trigger from stack
    const gHh = makeTable(2, 20)
    gHh.put(1, 'Hullbreaker Horror', 'hh', 'battlefieldCards')
    expect(gHh.cast(1, 'Opt').ok).toBe(true)
    const hhOpts = gHh.state.pendingKeywordChoice?.decision?.options ?? gHh.state.pendingKeywordChoice?.options ?? []
    const noMode = hhOpts.find((o: any) => /choose no mode/i.test(o.label ?? o.name ?? ''))
    expect(gHh.answer({ value: noMode.value ?? noMode.id }, 1).ok).toBe(true)
    expect(gHh.state.stack.some((s: any) => s.sourceCardId === 'hh')).toBe(false)

    // Simic Guildmage moves Pacifism to another creature with same controller
    const gSg = makeTable(2, 20)
    gSg.put(1, 'Simic Guildmage', 'sg', 'battlefieldCards', { enteredTurnNumber: 0 })
    gSg.put(2, 'Grizzly Bears', 'b1', 'battlefieldCards')
    gSg.put(2, 'Hill Giant', 'b2', 'battlefieldCards')
    gSg.put(1, 'Pacifism', 'pac', 'battlefieldCards', { attachedToCardId: 'b1' })
    expect(gSg.activate(1, 'sg', { index: 1, targetCardId: 'pac' }).ok).toBe(true)
    gSg.drain(['b2'])
    expect(findBattlefieldCard(gSg.seats, 'pac').card.attachedToCardId).toBe('b2')

    // CR 702.11e: Odric & Kathril count Hexproof from white as Hexproof
    const gHex = makeTable(2, 20)
    gHex.put(1, 'Knight of Malice', 'kom', 'battlefieldCards')
    expect(gHex.cast(1, 'Odric, Blood-Cursed').ok).toBe(true)
    gHex.drain()
    expect(gHex.seats[0].battlefieldCards.filter((c: any) => c.name === 'Blood')).toHaveLength(2)

    const gKath = makeTable(2, 20)
    gKath.put(1, 'Knight of Malice', 'kom-gy', 'graveyardCards')
    expect(gKath.cast(1, 'Kathril, Aspect Warper').ok).toBe(true)
    gKath.drain()
    const kath = gKath.seats[0].battlefieldCards.find((c: any) => c.name === 'Kathril, Aspect Warper')
    expect(getCounterAmount(kath, 'hexproof')).toBe(1)

    // Essence Pulse includes its own 2 life gain in -X/-X
    const gEp = makeTable(2, 20)
    gEp.put(2, 'Grizzly Bears', 'bear2', 'battlefieldCards')
    expect(gEp.cast(1, 'Essence Pulse').ok).toBe(true)
    gEp.drain()
    expect(Boolean(findBattlefieldCard(gEp.seats, 'bear2'))).toBe(false)

    // Boon Reflection + Sanguine Bond unclamped > 100,000 life gain/loss (phase#11443)
    const gLife = makeTable(2, 20)
    gLife.put(1, 'Boon Reflection', 'br', 'battlefieldCards')
    gLife.put(1, 'Sanguine Bond', 'sb', 'battlefieldCards')
    gLife.seats[0].lifeTotal = 150000
    expect(gLife.cast(1, 'Beacon of Immortality', { targetSeatId: 1 }).ok).toBe(true)
    gLife.drain()
    expect(gLife.seats[0].lifeTotal).toBe(450000)
    expect(gLife.seats[1].lifeTotal).toBe(-299980)

    // Dread Slaver: if damaged creature already returned to battlefield before Dread Slaver's trigger resolves, it does not gain Zombie (phase#11034)
    const gDs2 = makeTable(2, 20)
    gDs2.put(1, 'Dread Slaver', 'dslaver', 'battlefieldCards')
    gDs2.put(2, 'Grizzly Bears', 'victim', 'graveyardCards')
    gDs2.trigger([{ type: 'creature-died', cardId: 'victim', seatId: 2, ownerSeatId: 2, leftBattlefield: true, damagedByCardIds: ['dslaver'] }])
    // Before Dread Slaver's trigger resolves, return victim to Seat 2's battlefield so it's no longer in the graveyard
    const [reanim] = gDs2.seats[1].graveyardCards.splice(0, 1)
    gDs2.seats[1].battlefieldCards.push(reanim)
    gDs2.drain()
    expect(/\bZombie\b/i.test(gDs2.chars('victim').typeLine)).toBe(false)

    // Five Doctors shuffles library when library searched
    const g5d = makeTable(2, 20)
    g5d.put(1, 'The Fourth Doctor', 'd4', 'mainDeck')
    for (let i = 0; i < 15; i += 1) g5d.put(1, 'Forest', `f-${i}`, 'mainDeck')
    expect(g5d.cast(1, 'The Five Doctors').ok).toBe(true)
    const res5d = g5d.resolveOne()
    expect(res5d.ok).toBe(true)
    g5d.drain(['yes', ['d4']])
    expect(g5d.seats[0].handCards.some((c: any) => c.id === 'd4')).toBe(true)

    // Squandered Resources is classified as a mana ability
    const gSr = makeTable(2, 0)
    const sr = gSr.put(1, 'Squandered Resources', 'sr', 'battlefieldCards')
    expect(getCardActivatedAbilities(sr, gSr.seats)[0]?.mana?.ability).toBe(true)

    // Opposition Agent + Vampiric Tutor does not duplicate exiled card onto library
    const gOa = makeTable(2, 20)
    gOa.put(2, 'Opposition Agent', 'agent', 'battlefieldCards')
    gOa.put(1, 'Lightning Bolt', 'tutor-bolt', 'mainDeck')
    gOa.put(1, 'Forest', 'f-base', 'mainDeck')
    expect(gOa.cast(1, 'Vampiric Tutor').ok).toBe(true)
    gOa.resolveOne()
    expect(gOa.seats[0].mainDeck.filter((c: any) => c.id === 'tutor-bolt').length).toBeLessThanOrEqual(1)
  })
})
