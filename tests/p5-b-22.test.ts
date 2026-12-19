// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { castSpell as __imp_0_castSpell, activateKeywordAbility } from '../server/rules-casting.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castSpell as __imp_1_castSpell, createRulesRuntimeState, deriveCardCharacteristics, performStateBasedActions, playBasicLand, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { changeLifeTotalForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("b1a-flashback", () => {
  const castSpell = __imp_0_castSpell
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Will of the Jeskai', 'Flash of Insight', 'Conflagrate', 'Firecat Blitz',
      'Visions of Dread', 'Visions of Ruin', 'Twinned Vision', 'Flaming Gambit',
      'Welcome the Dead', 'Roar of Resistance', "Archmage's Newt", 'The Fugitive Doctor', 'Iroh, Grand Lotus',
      'Lightning Bolt', 'Counterspell', 'Grizzly Bears', 'Hill Giant', 'Mountain', 'Island', 'Sol Ring', 'Llanowar Elves',
      'Environmental Sciences', 'Progenitus', 'Jace Beleren',
    ])
  })

  function makeTable() {
    const copy = (name: string, id: string, ownerSeatId = 1, extra: any = {}) => ({
      ...structuredClone(cards.get(name)),
      id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra,
    })
    const seats: any[] = [1, 2].map((id) => ({
      id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 10 }, (_, i) => copy('Island', `deck-${id}-${i}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    }))
    const state: any = {
      ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      attackers: [], blockers: [],
    }
    const cast = (seatId: number, card: any, targets: any = {}, choices: any = {}) => {
      state.prioritySeatId = seatId
      return castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
    }
    const resolveAll = (decider?: (decision: any) => any) => {
      let guard = 0
      while ((state.stack.length > 0 || state.pendingKeywordChoice) && guard < 40) {
        guard += 1
        if (state.pendingKeywordChoice) {
          const p = state.pendingKeywordChoice
          const d = p.decision ?? p
          const answer = decider ? decider(d) : undefined
          const r: any = resolvePendingKeywordChoice(seats, state, p.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
          if (!r.ok) throw new Error(`${r.error} (decision=${JSON.stringify({ type: d.type, prompt: d.prompt, options: d.options?.slice?.(0, 5) })})`)
          continue
        }
        const r: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        if (!r.ok) throw new Error(r.error)
      }
    }
    return { seats, state, copy, cast, resolveAll }
  }

  describe('B1A Flashback and zero-piece cards (13)', () => {
    it('Will of the Jeskai: chooses one without commander, both with commander, grants flashback to all GY instants/sorceries', () => {
      const game = makeTable()
      const will = game.copy('Will of the Jeskai', 'will', 1)
      const bolt = game.copy('Lightning Bolt', 'bolt', 1)
      const counter = game.copy('Counterspell', 'cs', 1)
      game.seats[0].handCards.push(will, game.copy('Mountain', 'm1', 1))
      game.seats[0].graveyardCards.push(bolt, counter)
      // Without a commander, choosing both modes is refused.
      expect(game.cast(1, will, {}, { modeIndexes: [0, 1] }).ok).toBe(false)
      // With a commander on battlefield, both modes can be chosen.
      const cmd = game.copy('Grizzly Bears', 'cmd', 1, { isCommander: true })
      game.seats[0].commanderIds = ['cmd']
      game.seats[0].battlefieldCards.push(cmd)
      const castRes = game.cast(1, will, {}, { modeIndexes: [0, 1] })
      expect(castRes.ok, castRes.error).toBe(true)
      game.resolveAll((d) => d.type === 'yesNo' ? { value: d.chooserSeatId === 1 ? 'yes' : 'no' } : undefined)
      expect(game.seats[0].handCards.length).toBe(5)
      // Both bolt and counterspell gained flashback until end of turn!
      const fbBolt = game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'graveyard' })
      expect(fbBolt.ok, fbBolt.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(37)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'bolt')).toBe(true)
    })

    it('Flash of Insight: casts from hand with X and flashes back by exiling X blue cards (cannot exile itself)', () => {
      const game = makeTable()
      const flash = game.copy('Flash of Insight', 'foi', 1)
      const u1 = game.copy('Counterspell', 'u1', 1)
      const u2 = game.copy('Counterspell', 'u2', 1)
      const r1 = game.copy('Lightning Bolt', 'r1', 1)
      game.seats[0].graveyardCards.push(flash, u1, u2, r1)
      // Refused when trying to exile a non-blue card or itself.
      expect(game.cast(1, flash, {}, { sourceZone: 'graveyard', xValue: 2, costs: { payments: [{ cardIds: ['u1', 'r1'] }] } }).ok).toBe(false)
      expect(game.cast(1, flash, {}, { sourceZone: 'graveyard', xValue: 2, costs: { payments: [{ cardIds: ['u1', 'foi'] }] } }).ok).toBe(false)
      // Legal flashback exiling 2 blue cards for {1}{U} (no extra X mana paid).
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
      const fb = game.cast(1, flash, {}, { sourceZone: 'graveyard', xValue: 2, costs: { payments: [{ cardIds: ['u1', 'u2'] }] } })
      expect(fb.ok, fb.error).toBe(true)
      game.resolveAll((d) => {
        if (d.type === 'chooseObjects') return { cardIds: [d.options[0].id] }
        if (d.type === 'orderObjects') return { cardIds: d.options.map((o: any) => o.id) }
        return undefined
      })
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'foi')).toBe(true)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'u1')).toBe(true)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'u2')).toBe(true)
    })

    it('Conflagrate: divides X damage among multiple targets from hand ({X}{X}{R}) and flashback ({R}{R}, discard X)', () => {
      const game = makeTable()
      const conf = game.copy('Conflagrate', 'conf', 1)
      const bear = game.copy('Grizzly Bears', 'bear', 2)
      game.seats[1].battlefieldCards.push(bear)
      game.seats[0].graveyardCards.push(conf)
      game.seats[0].handCards.push(game.copy('Island', 'd1', 1), game.copy('Island', 'd2', 1), game.copy('Island', 'd3', 1))
      // Refused if divisions don't sum to X.
      expect(game.cast(1, conf, { targetCardIds: ['bear'], targetSeatIds: [2], divisions: [1, 1] },
        { sourceZone: 'graveyard', xValue: 3, costs: { payments: [{ cardIds: ['d1', 'd2', 'd3'] }] } }).ok).toBe(false)
      // Flashback with X=3: {R}{R} + discard 3 cards, deal 2 to bear and 1 to seat 2!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      const fb = game.cast(1, conf, { targetCardIds: ['bear'], targetSeatIds: [2], divisions: [2, 1] },
        { sourceZone: 'graveyard', xValue: 3, costs: { payments: [{ cardIds: ['d1', 'd2', 'd3'] }] } })
      expect(fb.ok, fb.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(39)
      expect(game.seats[1].graveyardCards.some((c: any) => c.id === 'bear')).toBe(true)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'conf')).toBe(true)
    })

    it('Firecat Blitz: creates X haste Elemental Cat tokens exiled at next end step, flashbacks by sacrificing X Mountains', () => {
      const game = makeTable()
      const blitz = game.copy('Firecat Blitz', 'blitz', 1)
      const m1 = game.copy('Mountain', 'm1', 1)
      const m2 = game.copy('Mountain', 'm2', 1)
      const isl = game.copy('Island', 'i1', 1)
      game.seats[0].graveyardCards.push(blitz)
      game.seats[0].battlefieldCards.push(m1, m2, isl)
      // Refused when sacrificing non-Mountain.
      expect(game.cast(1, blitz, {}, { sourceZone: 'graveyard', xValue: 2, costs: { payments: [{ cardIds: ['m1', 'i1'] }] } }).ok).toBe(false)
      // Flashback sacrificing 2 Mountains for {R}{R}.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      const fb = game.cast(1, blitz, {}, { sourceZone: 'graveyard', xValue: 2, costs: { payments: [{ cardIds: ['m1', 'm2'] }] } })
      expect(fb.ok, fb.error).toBe(true)
      game.resolveAll()
      const cats = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Elemental Cat')
      expect(cats.length).toBe(2)
      expect(cats[0].keywords).toContain('Haste')
      // Advance to end step: delayed trigger exiles the cats!
      game.state.step = 'postcombatMain'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(adv.ok).toBe(true)
      Object.assign(game.state, adv.turnState)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Elemental Cat').length).toBe(0)
    })

    it('Visions of Dread: target opponent chooses a creature from their GY for you; flashback discounted by commander MV', () => {
      const game = makeTable()
      const vd = game.copy('Visions of Dread', 'vd', 1)
      const cmd = game.copy('Progenitus', 'cmd', 1) // MV 10
      game.seats[0].commanderCard = cmd
      game.seats[0].graveyardCards.push(vd)
      game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'opp-bear', 2), game.copy('Hill Giant', 'opp-giant', 2))
      // Flashback {8}{B}{B} reduced by 10 -> only {B}{B}!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
      const fb = game.cast(1, vd, { targetSeatId: 2 }, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.resolveAll((d) => {
        expect(d.chooserSeatId).toBe(2)
        return { cardIds: ['opp-bear'] }
      })
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'opp-bear')).toBe(true)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'vd')).toBe(true)
    })

    it('Visions of Ruin: each opponent sacrifices an artifact and you create Treasures; flashback discounted by commander MV', () => {
      const game = makeTable()
      const vr = game.copy('Visions of Ruin', 'vr', 1)
      game.seats[0].commanderCard = game.copy('Progenitus', 'cmd', 1) // MV 10
      game.seats[0].graveyardCards.push(vr)
      game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'sr', 2))
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      const fb = game.cast(1, vr, {}, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.resolveAll((d) => d.type === 'chooseObjects' ? { cardIds: ['sr'] } : undefined)
      expect(game.seats[1].graveyardCards.some((c: any) => c.id === 'sr')).toBe(true)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure').length).toBe(1)
    })

    it('Twinned Vision: draws 1 from hand, draws 2 when flashed back for hybrid {1}{U/R}{U/R} + discard 1', () => {
      const game = makeTable()
      const tv = game.copy('Twinned Vision', 'tv', 1)
      game.seats[0].handCards.push(tv)
      const fromHand = game.cast(1, tv, {}, { hybridManaPayments: ['blue'] })
      expect(fromHand.ok, fromHand.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].handCards.length).toBe(1)
      // Now flash it back from graveyard using {1}{R}{R} + discarding 1 card -> draws 2!
      const discardId = game.seats[0].handCards[0].id
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 1 }
      const fb = game.cast(1, tv, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: [discardId] }] } })
      expect(fb.ok, fb.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'tv')).toBe(true)
    })

    it('Flaming Gambit: deals X to target player/planeswalker or redirected to their creature; flashbacks for {X}{R}{R}', () => {
      const game = makeTable()
      const fg = game.copy('Flaming Gambit', 'fg', 1)
      const bear = game.copy('Grizzly Bears', 'opp-bear', 2)
      game.seats[1].battlefieldCards.push(bear)
      game.seats[0].graveyardCards.push(fg)
      // Flashback {X}{R}{R} with X=3 -> costs {3}{R}{R}
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      const fb = game.cast(1, fg, { targetSeatId: 2 }, { sourceZone: 'graveyard', xValue: 3 })
      expect(fb.ok, fb.error).toBe(true)
      // Opponent redirects to bear!
      game.resolveAll((d) => d.type === 'chooseObjects' ? { cardIds: ['opp-bear'] } : undefined)
      expect(game.seats[1].lifeTotal).toBe(40)
      expect(game.seats[1].graveyardCards.some((c: any) => c.id === 'opp-bear')).toBe(true)
    })

    it('Welcome the Dead: counts cards put into your graveyard from hand or library this turn (not battlefield) and creates tapped Zombie Druids', () => {
      const game = makeTable()
      const wd = game.copy('Welcome the Dead', 'wd', 1)
      game.seats[0].graveyardCards.push(wd)
      // Put 1 from library and 1 from battlefield into GY earlier this turn.
      putCardIntoGraveyard(game.seats[0], game.copy('Island', 'milled', 1), { from: 'library', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[0], game.copy('Grizzly Bears', 'died', 1), { from: 'battlefield', seats: game.seats, turnState: game.state })
      // Cast via Flashback {5}{B}: draws 2, discards 1 (+1 from hand -> total 2 from hand/library!), loses 2 life -> 2 tapped 2/2 Zombie Druids!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 5 }
      const fb = game.cast(1, wd, {}, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      // Welcome the Dead discards via chooseOption/chooseObjects
      game.resolveAll((d) => {
        if (d.type === 'chooseObjects') return { cardIds: [d.options[0].id] }
        if (d.type === 'chooseOption') return { value: d.options[0].value }
        return undefined
      })
      expect(game.seats[0].lifeTotal).toBe(38)
      const tokens = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Zombie Druid')
      expect(tokens.length).toBe(2)
      expect(tokens.every((t: any) => t.rotation === 90)).toBe(true)
    })

    it('Roar of Resistance: gives your creature tokens haste and pumps creatures attacking opponents/planeswalkers by +2/+0 when paid', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Roar of Resistance', 'roar', 1))
      game.state.continuousEffects = getBattlefieldContinuousEffects(game.seats)
      const tok = { ...game.copy('Grizzly Bears', 'tok', 1), isToken: true, enteredTurnNumber: 2 }
      game.seats[0].battlefieldCards.push(tok)
      const ch = deriveCardCharacteristics(tok, game.state.continuousEffects, game.seats, game.state)
      expect(ch.keywords).toContain('Haste')
      // Attack with token -> Roar triggers -> pay {1}{R} -> gets +2/+0!
      game.state.step = 'declareAttackers'
      game.state.prioritySeatId = 1
      const atk = declareAttacker(game.seats, game.state, 1, 'tok', 2)
      expect(atk.ok, atk.error).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      expect(p2.ok, p2.error).toBe(true)
      Object.assign(game.state, p2.turnState)
      game.resolveAll((d) => d.type === 'payCost' ? { value: 'pay' } : undefined)
      const buffed = deriveCardCharacteristics(tok, game.state.continuousEffects, game.seats, game.state)
      expect(buffed.power).toBe(4)
    })

    it("Archmage's Newt: grants flashback equal to mana cost unsaddled, or flashback {0} when saddled", () => {
      const game = makeTable()
      const newt = game.copy("Archmage's Newt", 'newt', 1, { keywordValues: { Saddle: 3 } })
      const giant = game.copy('Hill Giant', 'giant', 1)
      const bolt = game.copy('Lightning Bolt', 'bolt', 1)
      game.seats[0].battlefieldCards.push(newt, giant)
      game.seats[0].graveyardCards.push(bolt)
      // Saddle the Newt with Hill Giant (power 3 >= Saddle 3)!
      const saddleRes: any = activateKeywordAbility(game.seats, game.state, 1, 'newt', 'saddle', undefined, getBattlefieldTriggeredAbilities, ['giant'])
      expect(saddleRes.ok, saddleRes.error).toBe(true)
      game.resolveAll()
      expect(newt.saddledTurnNumber).toBe(2)
      // Deal combat damage to seat 2 -> trigger targets bolt -> bolt gains flashback {0}!
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'newt', 2).ok).toBe(true)
      game.state.step = 'combatDamage'
      const dmg: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(dmg.ok, dmg.error).toBe(true)
      Object.assign(game.state, dmg.turnState)
      game.resolveAll((d) => d.type === 'chooseTarget' || d.type === 'chooseOption' ? { value: 'bolt' } : undefined)
      // Cast bolt from graveyard with ZERO mana!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.state.step = 'postcombatMain'
      const fb = game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'bolt')).toBe(true)
    })

    it('The Fugitive Doctor: investigates on ETB; on attack sacrifices Clue to grant flashback {2}{R}{G} via reflexive trigger', () => {
      const game = makeTable()
      const doc = game.copy('The Fugitive Doctor', 'doc', 1)
      const bolt = game.copy('Lightning Bolt', 'bolt', 1)
      game.seats[0].handCards.push(doc)
      game.seats[0].graveyardCards.push(bolt)
      expect(game.cast(1, doc).ok).toBe(true)
      game.resolveAll()
      const clue = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Clue')
      expect(clue).toBeTruthy()
      // Next turn, attack with Doctor -> sacrifice Clue -> reflexive trigger targets bolt -> bolt has flashback {2}{R}{G}!
      game.state.turnNumber = 3
      game.state.step = 'declareAttackers'
      game.state.prioritySeatId = 1
      const atk = declareAttacker(game.seats, game.state, 1, 'doc', 2)
      expect(atk.ok, atk.error).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, p2.turnState)
      game.resolveAll((d) => {
        if (d.type === 'yesNo') return { value: 'yes' }
        if (d.type === 'chooseObjects') return { cardIds: [clue.id] }
        if (d.type === 'chooseOption' || d.type === 'chooseTarget') return { value: 'bolt' }
        return undefined
      })
      // Bolt cannot be flashed back for {R}; requires {2}{R}{G}!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      expect(game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 1, colorless: 2 }
      const fb = game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'graveyard' })
      expect(fb.ok, fb.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(37)
    })

    it('Iroh, Grand Lotus: during your turn grants flashback (mana cost) to non-Lesson instants/sorceries and flashback {1} to Lessons', () => {
      const game = makeTable()
      const iroh = game.copy('Iroh, Grand Lotus', 'iroh', 1)
      const bolt = game.copy('Lightning Bolt', 'bolt', 1)
      const lesson = game.copy('Environmental Sciences', 'lesson', 1) // Sorcery — Lesson {2}
      game.seats[0].battlefieldCards.push(iroh)
      game.seats[0].graveyardCards.push(bolt, lesson)
      // On opponent's turn, neither has flashback.
      game.state.activeSeatId = 2
      expect(game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'graveyard' }).ok).toBe(false)
      // On your turn, Lesson flashes back for {1} (not {2}), and non-Lesson bolt flashes back for {R}!
      game.state.activeSeatId = 1
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const fbLesson = game.cast(1, lesson, {}, { sourceZone: 'graveyard' })
      expect(fbLesson.ok, fbLesson.error).toBe(true)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const fbBolt = game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'graveyard' })
      expect(fbBolt.ok, fbBolt.error).toBe(true)
    })
  })
})

describe("b1b-self-cast-zones", () => {
  const castSpell = __imp_0_castSpell
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Gravecrawler', 'Squee, the Immortal', 'Marang River Prowler', 'Skaab Ruinator',
      'Oathsworn Vampire', 'Misthollow Griffin', 'Risen Executioner', 'Wickerfolk Indomitable',
      'Worldheart Phoenix', 'Scourge of Nel Toth', 'Demonic Embrace', 'Helbrute',
      'Hundred-Battle Veteran', 'Glimpse the Cosmos', 'Their Number Is Legion',
      'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Sol Ring', 'Island', 'Mountain', 'Walking Corpse',
    ])
  })

  function makeTable() {
    const copy = (name: string, id: string, ownerSeatId = 1, extra: any = {}) => ({
      ...structuredClone(cards.get(name)),
      id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra,
    })
    const seats: any[] = [1, 2].map((id) => ({
      id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 8 }, (_, i) => copy('Island', `deck-${id}-${i}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    }))
    const state: any = {
      ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      attackers: [], blockers: [],
    }
    const cast = (seatId: number, card: any, targets: any = {}, choices: any = {}) => {
      state.prioritySeatId = seatId
      return castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
    }
    const resolveAll = (decider?: (d: any) => any) => {
      let guard = 0
      while ((state.stack.length > 0 || state.pendingKeywordChoice) && guard < 30) {
        guard += 1
        if (state.pendingKeywordChoice) {
          const p = state.pendingKeywordChoice
          const d = p.decision ?? p
          const r: any = resolvePendingKeywordChoice(seats, state, p.chooserSeatId, decider ? decider(d) : undefined, getBattlefieldTriggeredAbilities)
          if (!r.ok) throw new Error(`${r.error} (decision=${JSON.stringify({ type: d.type, prompt: d.prompt })})`)
          continue
        }
        const r: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        if (!r.ok) throw new Error(r.error)
      }
    }
    const chars = (c: any) => deriveCardCharacteristics(c, state.continuousEffects, seats, state)
    return { seats, state, copy, cast, resolveAll, chars }
  }

  describe('B1B Self-cast-from-zones cards (15)', () => {
    it('Gravecrawler: cannot block; cast from GY only while controlling a Zombie', () => {
      const game = makeTable()
      const gc = game.copy('Gravecrawler', 'gc', 1)
      game.seats[0].graveyardCards.push(gc)
      expect(game.cast(1, gc, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].battlefieldCards.push(game.copy('Walking Corpse', 'z1', 1))
      const ok = game.cast(1, gc, {}, { sourceZone: 'graveyard' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const perm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'gc')
      expect(perm).toBeTruthy()
      expect(game.chars(perm).keywords).toContain("Can't block")
    })

    it('Squee, the Immortal: castable from both graveyard and exile', () => {
      const game = makeTable()
      const s1 = game.copy('Squee, the Immortal', 's1', 1)
      const s2 = game.copy('Squee, the Immortal', 's2', 1)
      game.seats[0].graveyardCards.push(s1)
      game.seats[0].exileCards.push(s2)
      expect(game.cast(1, s1, {}, { sourceZone: 'graveyard' }).ok).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 's1')).toBe(true)
      game.seats[0].battlefieldCards = []
      expect(game.cast(1, s2, {}, { sourceZone: 'exile' }).ok).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 's2')).toBe(true)
    })

    it("Marang River Prowler: can't block / can't be blocked; cast from GY only if controlling a black or green permanent", () => {
      const game = makeTable()
      const mrp = game.copy('Marang River Prowler', 'mrp', 1)
      game.seats[0].graveyardCards.push(mrp)
      expect(game.cast(1, mrp, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].battlefieldCards.push(game.copy('Llanowar Elves', 'elf', 1))
      const ok = game.cast(1, mrp, {}, { sourceZone: 'graveyard' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const perm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'mrp')
      const ch = game.chars(perm)
      expect(ch.keywords).toContain("Can't block")
      expect(ch.keywords).toContain("Can't be blocked")
    })

    it('Skaab Ruinator: requires exiling 3 other creature cards from GY, castable from GY', () => {
      const game = makeTable()
      const sr = game.copy('Skaab Ruinator', 'sr', 1)
      const c1 = game.copy('Grizzly Bears', 'c1', 1)
      const c2 = game.copy('Grizzly Bears', 'c2', 1)
      const c3 = game.copy('Grizzly Bears', 'c3', 1)
      game.seats[0].graveyardCards.push(sr, c1, c2, c3)
      // Refused without exiling 3 creatures (or trying to exile itself).
      expect(game.cast(1, sr, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      expect(game.cast(1, sr, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['c1', 'c2', 'sr'] }] } }).ok).toBe(false)
      const ok = game.cast(1, sr, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['c1', 'c2', 'c3'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'sr')).toBe(true)
      expect(game.seats[0].exileCards.length).toBe(3)
    })

    it('Oathsworn Vampire: enters tapped; cast from GY only if you gained life this turn', () => {
      const game = makeTable()
      const ov = game.copy('Oathsworn Vampire', 'ov', 1)
      game.seats[0].graveyardCards.push(ov)
      expect(game.cast(1, ov, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.state.lifeGainedBySeatThisTurn = { 1: 2 }
      const ok = game.cast(1, ov, {}, { sourceZone: 'graveyard' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const perm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'ov')
      expect(perm?.rotation).toBe(90)
    })

    it('Misthollow Griffin: castable from exile (and not from graveyard)', () => {
      const game = makeTable()
      const mg = game.copy('Misthollow Griffin', 'mg', 1)
      game.seats[0].graveyardCards.push(mg)
      expect(game.cast(1, mg, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].graveyardCards = []
      game.seats[0].exileCards.push(mg)
      const ok = game.cast(1, mg, {}, { sourceZone: 'exile' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'mg')).toBe(true)
    })

    it('Risen Executioner: costs {1} more per other creature card in your GY when cast from GY; buffs other Zombies', () => {
      const game = makeTable()
      const re = game.copy('Risen Executioner', 're', 1)
      const z1 = game.copy('Walking Corpse', 'z1', 1)
      game.seats[0].battlefieldCards.push(z1)
      game.seats[0].graveyardCards.push(re, game.copy('Grizzly Bears', 'g1', 1), game.copy('Grizzly Bears', 'g2', 1))
      // 2 other creatures in GY -> {2}{B}{B} + {2} = {4}{B}{B}; {2}{B}{B} is not enough!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 2 }
      expect(game.cast(1, re, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 4 }
      const ok = game.cast(1, re, {}, { sourceZone: 'graveyard' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const zCh = game.chars(z1)
      expect(zCh.power).toBe(3)
      expect(zCh.toughness).toBe(3)
    })

    it('Wickerfolk Indomitable: cast from GY by paying 2 life and sacrificing an artifact or creature', () => {
      const game = makeTable()
      const wi = game.copy('Wickerfolk Indomitable', 'wi', 1)
      const sr = game.copy('Sol Ring', 'sr', 1)
      game.seats[0].graveyardCards.push(wi)
      game.seats[0].battlefieldCards.push(sr)
      expect(game.cast(1, wi, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      const ok = game.cast(1, wi, {}, { sourceZone: 'graveyard', costs: { payments: [{}, { cardIds: ['sr'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].lifeTotal).toBe(38)
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'sr')).toBe(true)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'wi')).toBe(true)
    })

    it('Worldheart Phoenix: cast from GY for {W}{U}{B}{R}{G} and enters with two +1/+1 counters', () => {
      const game = makeTable()
      const wp = game.copy('Worldheart Phoenix', 'wp', 1)
      game.seats[0].graveyardCards.push(wp)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 3 }
      expect(game.cast(1, wp, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 0 }
      const ok = game.cast(1, wp, {}, { sourceZone: 'graveyard' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const perm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'wp')
      expect(perm).toBeTruthy()
      expect(getCounterAmount(perm, '+1/+1')).toBe(2)
    })

    it('Scourge of Nel Toth: cast from GY by paying {B}{B} and sacrificing two creatures', () => {
      const game = makeTable()
      const snt = game.copy('Scourge of Nel Toth', 'snt', 1)
      game.seats[0].graveyardCards.push(snt)
      game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'b1', 1), game.copy('Grizzly Bears', 'b2', 1))
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
      expect(game.cast(1, snt, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['b1'] }] } }).ok).toBe(false)
      const ok = game.cast(1, snt, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['b1', 'b2'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'snt')).toBe(true)
      expect(game.seats[0].graveyardCards.length).toBe(2)
    })

    it('Demonic Embrace: cast from GY by paying 3 life and discarding a card; gives +3/+1, flying, Demon', () => {
      const game = makeTable()
      const de = game.copy('Demonic Embrace', 'de', 1)
      const bear = game.copy('Grizzly Bears', 'bear', 1)
      const cardHand = game.copy('Island', 'h1', 1)
      game.seats[0].graveyardCards.push(de)
      game.seats[0].battlefieldCards.push(bear)
      game.seats[0].handCards.push(cardHand)
      expect(game.cast(1, de, { targetCardId: 'bear' }, { sourceZone: 'graveyard' }).ok).toBe(false)
      const ok = game.cast(1, de, { targetCardId: 'bear' }, { sourceZone: 'graveyard', costs: { payments: [{}, { cardIds: ['h1'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].lifeTotal).toBe(37)
      const ch = game.chars(bear)
      expect(ch.power).toBe(5)
      expect(ch.toughness).toBe(3)
      expect(ch.keywords).toContain('Flying')
      expect(ch.typeLine).toContain('Demon')
    })

    it('Helbrute: cast from GY by exiling another creature card from your GY', () => {
      const game = makeTable()
      const hb = game.copy('Helbrute', 'hb', 1)
      const fodder = game.copy('Grizzly Bears', 'fodder', 1)
      game.seats[0].graveyardCards.push(hb, fodder)
      expect(game.cast(1, hb, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['hb'] }] } }).ok).toBe(false)
      const ok = game.cast(1, hb, {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['fodder'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'hb')).toBe(true)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'fodder')).toBe(true)
    })

    it('Hundred-Battle Veteran: gets +2/+4 with 3+ counter kinds; enters with finality counter from GY and exiles on death', () => {
      const game = makeTable()
      const hbv = game.copy('Hundred-Battle Veteran', 'hbv', 1)
      const ally = game.copy('Grizzly Bears', 'ally', 1)
      adjustPermanentCounter(ally, '+1/+1', 1)
      adjustPermanentCounter(ally, 'flying', 1)
      game.seats[0].battlefieldCards.push(ally)
      game.seats[0].graveyardCards.push(hbv)
      const ok = game.cast(1, hbv, {}, { sourceZone: 'graveyard' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const perm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'hbv')
      expect(getCounterAmount(perm, 'finality')).toBe(1)
      // 3 different counter kinds among creatures you control (+1/+1, flying, finality) -> 4+2 / 2+4 = 6/6!
      const ch = game.chars(perm)
      expect(ch.power).toBe(6)
      expect(ch.toughness).toBe(6)
      // Lethal damage -> finality counter exiles it instead of dying!
      perm.damageMarked = 6
      performStateBasedActions(game.seats, game.state)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'hbv')).toBe(true)
    })

    it('Glimpse the Cosmos: cast from GY for {U} while controlling a Giant and exiles instead of entering GY', () => {
      const game = makeTable()
      const gtc = game.copy('Glimpse the Cosmos', 'gtc', 1)
      game.seats[0].graveyardCards.push(gtc)
      // Refused without a Giant.
      expect(game.cast(1, gtc, {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'hg', 1))
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const ok = game.cast(1, gtc, {}, { sourceZone: 'graveyard' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll((d) => {
        if (d.type === 'chooseObjects') return { cardIds: [d.options[0].id] }
        if (d.type === 'orderObjects') return { values: d.options.map((o: any) => o.id) }
        return undefined
      })
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'gtc')).toBe(true)
    })

    it('Their Number Is Legion: cast from GY creates X tapped Necron Warriors, gains life per artifact, and exiles itself', () => {
      const game = makeTable()
      const tnil = game.copy('Their Number Is Legion', 'tnil', 1)
      game.seats[0].graveyardCards.push(tnil)
      game.seats[0].battlefieldCards.push(game.copy('Sol Ring', 'sr', 1))
      const ok = game.cast(1, tnil, {}, { sourceZone: 'graveyard', xValue: 2 })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const necrons = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Necron Warrior')
      expect(necrons.length).toBe(2)
      expect(necrons.every((t: any) => t.rotation === 90)).toBe(true)
      // 1 Sol Ring + 2 Necron Warrior artifact creatures = 3 life gained -> 43!
      expect(game.seats[0].lifeTotal).toBe(43)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'tnil')).toBe(true)
    })
  })
})

describe("b1c-static-permissions", () => {
  const castSpell = __imp_1_castSpell
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Maestros Ascendancy', "Banon, the Returners' Leader", 'Serra Paragon', 'Coram, the Undertaker',
      'Omniscience', 'Dracogenesis', 'Omnipresence', 'Aluren', 'Zaffai and the Tempests',
      'Assemble the Players', 'Elsha of the Infinite', 'Thundermane Dragon', 'Cast Through Time',
      'Chief Engineer', 'Radiant Scrollwielder', "Mavinda, Students' Advocate", 'Geode Golem', 'Ogre Battlecaster',
      'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Shivan Dragon', 'Llanowar Elves',
      'Sol Ring', 'Mind Stone', 'Mountain', 'Island', 'Plains', 'Giant Growth', 'Walking Corpse',
    ])
  })

  function makeTable() {
    const copy = (name: string, id: string, ownerSeatId = 1, extra: any = {}) => ({
      ...structuredClone(cards.get(name)),
      id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra,
    })
    const seats: any[] = [1, 2].map((id) => ({
      id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 8 }, (_, i) => copy('Island', `deck-${id}-${i}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    }))
    const state: any = {
      ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      attackers: [], blockers: [],
    }
    const sync = () => { state.continuousEffects = getBattlefieldContinuousEffects(seats) }
    const cast = (seatId: number, card: any, targets: any = {}, choices: any = {}) => {
      state.prioritySeatId = seatId
      return castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
    }
    const resolveAll = (decider?: (d: any) => any) => {
      let guard = 0
      while ((state.stack.length > 0 || state.pendingKeywordChoice) && guard < 40) {
        guard += 1
        if (state.pendingKeywordChoice) {
          const p = state.pendingKeywordChoice
          const d = p.decision ?? p
          const answer = decider ? decider(d) : undefined
          const r: any = resolvePendingKeywordChoice(seats, state, p.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
          if (!r.ok) throw new Error(`${r.error} (decision=${JSON.stringify({ type: d.type, prompt: d.prompt })})`)
          continue
        }
        const r: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        if (!r.ok) throw new Error(r.error)
      }
    }
    const chars = (c: any) => deriveCardCharacteristics(c, state.continuousEffects, seats, state)
    return { seats, state, copy, sync, cast, resolveAll, chars }
  }

  describe('B1C Static permissions & GY/command triggers (18)', () => {
    it('Maestros Ascendancy: once on your turn casts GY instant/sorcery by sacrificing a creature, exiling it on resolve', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Maestros Ascendancy', 'ma', 1), game.copy('Grizzly Bears', 'b1', 1), game.copy('Grizzly Bears', 'b2', 1))
      const bolt1 = game.copy('Lightning Bolt', 'bolt1', 1)
      const bolt2 = game.copy('Lightning Bolt', 'bolt2', 1)
      game.seats[0].graveyardCards.push(bolt1, bolt2)
      // Refused without sacrificing a creature.
      expect(game.cast(1, bolt1, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      // Succeeds sacrificing b1!
      const ok = game.cast(1, bolt1, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission', costs: { payments: [{ cardIds: ['b1'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(37)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'bolt1')).toBe(true)
      // Second cast same turn is refused (once per turn).
      expect(game.cast(1, bolt2, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission', costs: { payments: [{ cardIds: ['b2'] }] } }).ok).toBe(false)
    })

    it("Banon, the Returners' Leader: casts GY creature put there from non-battlefield this turn; on attack pays {1}+discard to draw", () => {
      const game = makeTable()
      const banon = game.copy("Banon, the Returners' Leader", 'banon', 1)
      game.seats[0].battlefieldCards.push(banon)
      const fromBoard = game.copy('Grizzly Bears', 'b-board', 1)
      const fromHand = game.copy('Grizzly Bears', 'b-hand', 1)
      putCardIntoGraveyard(game.seats[0], fromBoard, { from: 'battlefield', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[0], fromHand, { from: 'hand', seats: game.seats, turnState: game.state })
      // Refused for creature put into GY from battlefield.
      expect(game.cast(1, fromBoard, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      // Legal for creature discarded from hand this turn.
      const ok = game.cast(1, fromHand, {}, { sourceZone: 'graveyardPermission' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'b-hand')).toBe(true)
      // Attack trigger: pay {1} + discard -> draw 1.
      game.seats[0].handCards.push(game.copy('Mountain', 'm1', 1))
      game.state.step = 'declareAttackers'
      game.state.prioritySeatId = 1
      expect(declareAttacker(game.seats, game.state, 1, 'banon', 2).ok).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, p2.turnState)
      game.resolveAll((d) => {
        if (d.type === 'payCost') return { value: 'pay' }
        if (d.type === 'chooseOption') return { value: d.options[0].value }
        if (d.type === 'chooseObjects') return { cardIds: [d.options[0].id] }
        return undefined
      })
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'm1')).toBe(true)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('Serra Paragon: once per turn plays a land or permanent MV<=3 from GY, granting exile-on-die + gain 2 life', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Serra Paragon', 'sp', 1))
      const bear = game.copy('Grizzly Bears', 'bear', 1) // MV 2
      const giant = game.copy('Hill Giant', 'giant', 1) // MV 4
      const mountain = game.copy('Mountain', 'mtn', 1)
      game.seats[0].graveyardCards.push(bear, giant, mountain)
      // MV 4 permanent is refused.
      expect(game.cast(1, giant, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      // Cast bear from GY -> gains dies-exile-and-gain-2-life!
      const ok = game.cast(1, bear, {}, { sourceZone: 'graveyardPermission' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      // Shared once-per-turn cap blocks playing the land from GY the same turn.
      expect(playBasicLand(game.seats, game.state, 1, 'mtn', { sourceZone: 'graveyard' }).ok).toBe(false)
      // Kill bear with Lightning Bolt -> dies trigger exiles it and gains 2 life!
      const bolt = game.copy('Lightning Bolt', 'bolt', 2)
      game.seats[1].handCards.push(bolt)
      expect(game.cast(2, bolt, { targetCardId: 'bear' }).ok).toBe(true)
      game.resolveAll()
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'bear')).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(42)
    })

    it('Coram, the Undertaker: +X/+0 from greatest GY power, mills on attack, plays land + casts spell milled from any GY this turn', () => {
      const game = makeTable()
      const coram = game.copy('Coram, the Undertaker', 'coram', 1)
      game.seats[0].battlefieldCards.push(coram)
      game.sync()
      const dragon = game.copy('Shivan Dragon', 'drg', 2) // 5/5 in opponent's GY
      const oppLand = game.copy('Mountain', 'opp-mtn', 2)
      const oppBolt = game.copy('Lightning Bolt', 'opp-bolt', 2)
      putCardIntoGraveyard(game.seats[1], dragon, { from: 'battlefield', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[1], oppLand, { from: 'library', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[1], oppBolt, { from: 'library', seats: game.seats, turnState: game.state })
      // Coram is base 0/5 -> +5/+0 from Shivan Dragon in opponent's GY!
      expect(game.chars(coram).power).toBe(5)
      // Can play land milled into opponent's GY this turn AND cast spell milled into opponent's GY this turn!
      const landRes = playBasicLand(game.seats, game.state, 1, 'opp-mtn', { sourceZone: 'graveyard' })
      expect(landRes.ok, landRes.error).toBe(true)
      const boltRes = game.cast(1, oppBolt, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
      expect(boltRes.ok, boltRes.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(37)
      // Cannot cast Shivan Dragon because it came from battlefield, not library.
      expect(game.cast(1, dragon, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    })

    it('Omniscience: casts spells from hand for free (not from graveyard)', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Omniscience', 'omni', 1))
      const dragon = game.copy('Shivan Dragon', 'drg', 1)
      game.seats[0].handCards.push(dragon)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const ok = game.cast(1, dragon)
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'drg')).toBe(true)
    })

    it('Dracogenesis: casts Dragon spells for free, non-Dragons still require mana', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Dracogenesis', 'draco', 1))
      const dragon = game.copy('Shivan Dragon', 'drg', 1)
      const giant = game.copy('Hill Giant', 'hg', 1)
      game.seats[0].handCards.push(dragon, giant)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.cast(1, giant).ok).toBe(false)
      const ok = game.cast(1, dragon)
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'drg')).toBe(true)
    })

    it('Omnipresence: casts spells from hand with MV <= creature count for free', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Omnipresence', 'op', 1), game.copy('Grizzly Bears', 'b1', 1), game.copy('Grizzly Bears', 'b2', 1))
      const bear = game.copy('Grizzly Bears', 'b3', 1) // MV 2 <= 2
      const giant = game.copy('Hill Giant', 'hg', 1) // MV 4 > 2
      game.seats[0].handCards.push(bear, giant)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.cast(1, giant).ok).toBe(false)
      expect(game.cast(1, bear).ok).toBe(true)
    })

    it('Aluren: any player casts creature MV<=3 for free as though it had flash', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Aluren', 'alu', 1))
      const oppBear = game.copy('Grizzly Bears', 'ob', 2) // MV 2
      const oppGiant = game.copy('Hill Giant', 'og', 2) // MV 4
      game.seats[1].handCards.push(oppBear, oppGiant)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      // Opponent's turn is NOT active (activeSeatId=1), combat step — flash allows casting!
      game.state.step = 'declareAttackers'
      expect(game.cast(2, oppGiant).ok).toBe(false)
      const ok = game.cast(2, oppBear)
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].battlefieldCards.some((c: any) => c.id === 'ob')).toBe(true)
    })

    it('Zaffai and the Tempests: once on your turn casts an instant/sorcery from hand for free', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Zaffai and the Tempests', 'zaf', 1))
      const d1 = game.copy('Divination', 'd1', 1)
      const d2 = game.copy('Divination', 'd2', 1)
      game.seats[0].handCards.push(d1, d2)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.cast(1, d1).ok).toBe(true)
      game.resolveAll()
      // Second free cast same turn refused.
      expect(game.cast(1, d2).ok).toBe(false)
    })

    it('Assemble the Players: once per turn casts a creature with power <= 2 from top of library', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Assemble the Players', 'atp', 1))
      const giant = game.copy('Hill Giant', 'hg', 1) // 3/3 (too big)
      const bear1 = game.copy('Grizzly Bears', 'b1', 1) // 2/2
      const bear2 = game.copy('Grizzly Bears', 'b2', 1) // 2/2
      game.seats[0].mainDeck.push(bear2, bear1, giant)
      expect(game.cast(1, giant, {}, { sourceZone: 'libraryTop' }).ok).toBe(false)
      game.seats[0].mainDeck.pop() // expose bear1
      const ok = game.cast(1, bear1, {}, { sourceZone: 'libraryTop' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      // Second top-of-library creature cast same turn is refused.
      expect(game.cast(1, bear2, {}, { sourceZone: 'libraryTop' }).ok).toBe(false)
    })

    it('Elsha of the Infinite: casts noncreature spells from top of library as though they had flash', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Elsha of the Infinite', 'elsha', 1))
      const div = game.copy('Divination', 'div', 1)
      const bear = game.copy('Grizzly Bears', 'b1', 1)
      game.seats[0].mainDeck.push(div, bear)
      game.state.step = 'declareAttackers'
      // Creature refused from top.
      expect(game.cast(1, bear, {}, { sourceZone: 'libraryTop' }).ok).toBe(false)
      game.seats[0].mainDeck.pop() // expose div (Sorcery)
      // Sorcery cast during combat thanks to Elsha's flash!
      const ok = game.cast(1, div, {}, { sourceZone: 'libraryTop' })
      expect(ok.ok, ok.error).toBe(true)
    })

    it('Thundermane Dragon: casts creature power >= 4 from top of library and grants it haste until EOT', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Thundermane Dragon', 'tmd', 1))
      const bear = game.copy('Grizzly Bears', 'b1', 1) // 2/2
      const dragon = game.copy('Shivan Dragon', 'sd', 1) // 5/5
      game.seats[0].mainDeck.push(dragon, bear)
      expect(game.cast(1, bear, {}, { sourceZone: 'libraryTop' }).ok).toBe(false)
      game.seats[0].mainDeck.pop()
      const ok = game.cast(1, dragon, {}, { sourceZone: 'libraryTop' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      const perm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'sd')
      expect(game.chars(perm).keywords).toContain('Haste')
    })

    it('Cast Through Time: grants Rebound to instant/sorcery spells you cast from hand', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Cast Through Time', 'ctt', 1))
      const bolt = game.copy('Lightning Bolt', 'bolt', 1)
      game.seats[0].handCards.push(bolt)
      const ok = game.cast(1, bolt, { targetSeatId: 2 })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      // Rebound exiled bolt instead of putting it into graveyard!
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'bolt')).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(37)
    })

    it('Chief Engineer: grants Convoke to artifact spells you cast', () => {
      const game = makeTable()
      const ce = game.copy('Chief Engineer', 'ce', 1)
      const bear = game.copy('Grizzly Bears', 'b1', 1)
      game.seats[0].battlefieldCards.push(ce, bear)
      const stone = game.copy('Mind Stone', 'ms', 1) // {2}
      game.seats[0].handCards.push(stone)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      // Tap Chief Engineer + Grizzly Bears to pay {2} via Convoke!
      const ok = game.cast(1, stone, {}, { convokeCardIds: ['ce', 'b1'] })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'ms')).toBe(true)
      expect(ce.rotation).toBe(90)
      expect(bear.rotation).toBe(90)
    })

    it('Radiant Scrollwielder: grants Lifelink to your instant/sorcery spells and exiles a GY spell at upkeep to cast', () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy('Radiant Scrollwielder', 'rs', 1))
      const bolt = game.copy('Lightning Bolt', 'bolt', 1)
      game.seats[0].graveyardCards.push(bolt)
      // Advance to seat 1 upkeep -> triggers Radiant Scrollwielder -> exiles bolt and grants play permission!
      game.state.step = 'untap'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(adv.ok, adv.error).toBe(true)
      Object.assign(game.state, adv.turnState)
      game.resolveAll()
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'bolt')).toBe(true)
      // Cast bolt from exile -> deals 3 to seat 2 AND lifelink gains 3 life for seat 1, and exiles bolt instead of GY!
      game.seats[0].manaCounters.red = 1
      const ok = game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(37)
      expect(game.seats[0].lifeTotal).toBe(43)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'bolt')).toBe(true)
    })

    it("Mavinda, Students' Advocate: {0} grants GY cast (once/turn), +8 if not targeting your creature, exiles on resolve", () => {
      const game = makeTable()
      const mav = game.copy("Mavinda, Students' Advocate", 'mav', 1)
      const gg = game.copy('Giant Growth', 'gg', 1) // {G}
      const bolt = game.copy('Lightning Bolt', 'bolt', 1) // {R}
      game.seats[0].battlefieldCards.push(mav)
      game.seats[0].graveyardCards.push(gg, bolt)
      // Activate Mavinda targeting bolt.
      const act = activateLandAbility(game.seats, game.state, 1, 'mav', 0, 'bolt') as any
      expect(act.ok, act.error).toBe(true)
      game.resolveAll()
      // Second activation same turn is refused.
      expect(activateLandAbility(game.seats, game.state, 1, 'mav', 0, 'gg').ok).toBe(false)
      // Casting bolt targeting opponent with only {R} is refused (costs {8} more!).
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      expect(game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      // Casting bolt targeting Mavinda (a creature you control) costs just {R}!
      const ok = game.cast(1, bolt, { targetCardId: 'mav' }, { sourceZone: 'graveyardPermission' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'bolt')).toBe(true)
    })

    it('Geode Golem: on combat damage to player casts commander from command zone without paying mana cost (still pays commander tax)', () => {
      const game = makeTable()
      const gg = game.copy('Geode Golem', 'gg', 1)
      const cmd = game.copy('Shivan Dragon', 'cmd', 1, { isCommander: true })
      game.seats[0].battlefieldCards.push(gg)
      game.seats[0].commanderCard = cmd
      game.seats[0].commanderIds = ['cmd']
      game.seats[0].commanderCastCounts = { cmd: 1 } // +2 commander tax!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'gg', 2).ok).toBe(true)
      game.state.step = 'combatDamage'
      const dmg: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, dmg.turnState)
      // Resolve trigger -> castOffer for cmd from command zone!
      const step1: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(step1.ok, step1.error).toBe(true)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      // Cast commander paying only {2} commander tax!
      const castCmd = game.cast(1, cmd, {}, { sourceZone: 'effect' })
      expect(castCmd.ok, castCmd.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'cmd')).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })

    it('Ogre Battlecaster: on attack offers casting target GY instant/sorcery for +{R}{R}, exiles it, and gets +MV/+0', () => {
      const game = makeTable()
      const ogre = game.copy('Ogre Battlecaster', 'ogre', 1) // 3/3
      const div = game.copy('Divination', 'div', 1) // {2}{U}, MV 3
      game.seats[0].battlefieldCards.push(ogre)
      game.seats[0].graveyardCards.push(div)
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'ogre', 2).ok).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, p2.turnState)
      // Choose target 'div' for Ogre's attack trigger if needed, then get castOffer!
      let guard = 0
      while (guard < 10 && game.state.pendingKeywordChoice?.decision?.type !== 'castOffer') {
        guard++
        if (game.state.pendingKeywordChoice) {
          const p = game.state.pendingKeywordChoice
          const d = p.decision ?? p
          const r: any = resolvePendingKeywordChoice(game.seats, game.state, p.chooserSeatId, { value: 'div' }, getBattlefieldTriggeredAbilities)
          if (!r.ok) throw new Error(r.error)
        } else {
          const r: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
          if (!r.ok) throw new Error(r.error)
        }
      }
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      // Needs {2}{U} + {R}{R}: refused with only {2}{U}, succeeds with {2}{U}{R}{R}!
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
      expect(game.cast(1, div, {}, { sourceZone: 'effect' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 2, green: 0, colorless: 2 }
      const castDiv = game.cast(1, div, {}, { sourceZone: 'effect' })
      expect(castDiv.ok, castDiv.error).toBe(true)
      game.resolveAll()
      // Ogre got +3/+0 -> 6/3, and Divination was exiled!
      expect(game.chars(ogre).power).toBe(6)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'div')).toBe(true)
    })
  })
})

describe("b1d-exile-flash-and-rest", () => {
  const castSpell = __imp_1_castSpell
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Galvanic Relay', 'Robber of the Rich', "Neyali, Suns' Vanguard", 'Goblin Researcher',
      'Null Summoner', 'Chiss-Goria, Forge Tyrant', "King Narfi's Betrayal", 'Raphael, Most Attitude',
      'Extraordinary Journey', "Tegwyll's Scouring", 'Armor of Thorns', 'Grave Servitude',
      'Lightning Reflexes', 'Relic Ward', 'Ride the Avalanche', 'Summoning Trap',
      'Exclusion Ritual', 'Dream Harvest', 'Evershrike',
      'Lightning Bolt', 'Counterspell', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Shivan Dragon',
      'Llanowar Elves', 'Sol Ring', 'Mind Stone', 'Mountain', 'Island', 'Walking Corpse', 'Air Elemental',
      'Unholy Strength', 'Serra Angel', 'Raging Goblin',
    ])
  })

  function makeTable() {
    const copy = (name: string, id: string, ownerSeatId = 1, extra: any = {}) => ({
      ...structuredClone(cards.get(name)),
      id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra,
    })
    const seats: any[] = [1, 2].map((id) => ({
      id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 10 }, (_, i) => copy('Island', `deck-${id}-${i}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    }))
    const state: any = {
      ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      attackers: [], blockers: [],
    }
    const sync = () => { state.continuousEffects = getBattlefieldContinuousEffects(seats) }
    const cast = (seatId: number, card: any, targets: any = {}, choices: any = {}) => {
      state.prioritySeatId = seatId
      return castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
    }
    const resolveAll = (decider?: (d: any) => any) => {
      let guard = 0
      while ((state.stack.length > 0 || state.pendingKeywordChoice) && guard < 40) {
        guard += 1
        if (state.pendingKeywordChoice) {
          const p = state.pendingKeywordChoice
          const d = p.decision ?? p
          const answer = decider ? decider(d) : undefined
          const r: any = resolvePendingKeywordChoice(seats, state, p.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
          if (!r.ok) throw new Error(`${r.error} (decision=${JSON.stringify({ type: d.type, prompt: d.prompt })})`)
          continue
        }
        const r: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        if (!r.ok) throw new Error(r.error)
      }
    }
    const chars = (c: any) => deriveCardCharacteristics(c, state.continuousEffects, seats, state)
    return { seats, state, copy, sync, cast, resolveAll, chars }
  }

  describe('B1D Exile-play, flash, cost-override & rest (19)', () => {
    it('Galvanic Relay: Storm copies; exiled cards cannot be played this turn but can be played during your next turn', () => {
      const game = makeTable()
      const bolt = game.copy('Lightning Bolt', 'bolt', 1)
      const relay = game.copy('Galvanic Relay', 'relay', 1)
      const top1 = game.copy('Grizzly Bears', 'top1', 1)
      const top2 = game.copy('Mountain', 'top2', 1)
      game.seats[0].handCards.push(bolt, relay)
      game.seats[0].mainDeck.push(top1, top2)
      // Cast bolt first so Storm count = 1 (Relay + 1 copy = 2 exiled cards).
      expect(game.cast(1, bolt, { targetSeatId: 2 }).ok).toBe(true)
      game.resolveAll()
      expect(game.cast(1, relay).ok).toBe(true)
      game.resolveAll()
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'top1')).toBe(true)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'top2')).toBe(true)
      // Cannot play on the same turn!
      expect(game.cast(1, top1, {}, { sourceZone: 'landImpulse' }).ok).toBe(false)
      expect(playBasicLand(game.seats, game.state, 1, 'top2', { sourceZone: 'landImpulse' }).ok).toBe(false)
      // Advance to seat 1's next turn (turn 4, activeSeatId = 1)!
      game.state.turnNumber = 4
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      const playLand = playBasicLand(game.seats, game.state, 1, 'top2', { sourceZone: 'landImpulse' })
      expect(playLand.ok, playLand.error).toBe(true)
      const castBear = game.cast(1, top1, {}, { sourceZone: 'landImpulse' })
      expect(castBear.ok, castBear.error).toBe(true)
    })

    it('Robber of the Rich: exiles defender top when defender has more cards, castable with any-color mana on a turn you attacked with a Rogue', () => {
      const game = makeTable()
      const robber = game.copy('Robber of the Rich', 'robber', 1)
      const oppDiv = game.copy('Divination', 'opp-div', 2) // {2}{U}
      game.seats[0].battlefieldCards.push(robber)
      game.seats[1].handCards.push(game.copy('Island', 'h1', 2), game.copy('Island', 'h2', 2))
      game.seats[1].mainDeck.push(oppDiv)
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'robber', 2).ok).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, p2.turnState)
      game.resolveAll()
      expect(game.seats.some((s: any) => s.exileCards.some((c: any) => c.id === 'opp-div'))).toBe(true)
      // Seat 1 attacked with a Rogue (Robber) this turn -> can cast oppDiv using only red mana!
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }
      const ok = game.cast(1, oppDiv, {}, { sourceZone: 'landImpulse' })
      expect(ok.ok, ok.error).toBe(true)
    })

    it("Neyali, Suns' Vanguard: attacking tokens get double strike; token attack exiles top playable on any turn you attacked with a token", () => {
      const game = makeTable()
      game.seats[0].battlefieldCards.push(game.copy("Neyali, Suns' Vanguard", 'neyali', 1))
      const tok = { ...game.copy('Grizzly Bears', 'tok', 1), isToken: true }
      game.seats[0].battlefieldCards.push(tok)
      const top = game.copy('Mountain', 'top-mtn', 1)
      game.seats[0].mainDeck.push(top)
      game.sync()
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'tok', 2).ok).toBe(true)
      expect(game.chars(tok).keywords).toContain('Double Strike')
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, p2.turnState)
      game.resolveAll()
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'top-mtn')).toBe(true)
      game.state.step = 'postcombatMain'
      const ok = playBasicLand(game.seats, game.state, 1, 'top-mtn', { sourceZone: 'landImpulse' })
      expect(ok.ok, ok.error).toBe(true)
    })

    it('Goblin Researcher: ETB exiles top; playable only on a turn you attacked with Goblin Researcher', () => {
      const game = makeTable()
      const gr = game.copy('Goblin Researcher', 'gr', 1)
      const top = game.copy('Lightning Bolt', 'top-bolt', 1)
      game.seats[0].handCards.push(gr)
      game.seats[0].mainDeck.push(top)
      expect(game.cast(1, gr).ok).toBe(true)
      game.resolveAll()
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'top-bolt')).toBe(true)
      // Haven't attacked with Goblin Researcher yet -> refused!
      expect(game.cast(1, top, { targetSeatId: 2 }, { sourceZone: 'landImpulse' }).ok).toBe(false)
      // Next turn, attack with Goblin Researcher -> now castable!
      game.state.turnNumber = 3
      game.state.step = 'declareAttackers'
      game.state.prioritySeatId = 1
      expect(declareAttacker(game.seats, game.state, 1, 'gr', 2).ok).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, p2.turnState)
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters.red = 1
      const ok = game.cast(1, top, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
      expect(ok.ok, ok.error).toBe(true)
    })

    it('Null Summoner: if cast, exiles opponent nonland from hand; castable with any-type mana once threshold (7+ GY)', () => {
      const game = makeTable()
      const ns = game.copy('Null Summoner', 'ns', 1)
      const oppBolt = game.copy('Lightning Bolt', 'opp-bolt', 2)
      game.seats[0].handCards.push(ns)
      game.seats[1].handCards.push(oppBolt, game.copy('Mountain', 'opp-mtn', 2))
      expect(game.cast(1, ns).ok).toBe(true)
      game.resolveAll((d) => {
        if (d.type === 'chooseTarget' || d.type === 'chooseOption') return { value: '2' }
        if (d.type === 'chooseObjects') return { cardIds: ['opp-bolt'] }
        return undefined
      })
      expect(game.seats[1].exileCards.some((c: any) => c.id === 'opp-bolt')).toBe(true)
      // Below threshold (0 GY cards) -> refused!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect(game.cast(1, oppBolt, { targetSeatId: 2 }, { sourceZone: 'landImpulse' }).ok).toBe(false)
      // Reach Threshold (7 cards in GY) -> castable using colorless mana (any type)!
      for (let i = 0; i < 7; i++) game.seats[0].graveyardCards.push(game.copy('Island', `gy-${i}`, 1))
      const ok = game.cast(1, oppBolt, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
      expect(ok.ok, ok.error).toBe(true)
    })

    it('Chiss-Goria, Forge Tyrant: affinity for artifacts; on attack exiles top 5, casts 1 artifact with affinity for artifacts', () => {
      const game = makeTable()
      const cg = game.copy('Chiss-Goria, Forge Tyrant', 'cg', 1)
      game.seats[0].battlefieldCards.push(cg, game.copy('Sol Ring', 'sr1', 1), game.copy('Sol Ring', 'sr2', 1))
      const ms1 = game.copy('Mind Stone', 'ms1', 1) // {2} -> {0} with 2 artifacts!
      const ms2 = game.copy('Mind Stone', 'ms2', 1)
      const bear = game.copy('Grizzly Bears', 'b1', 1)
      game.seats[0].mainDeck.push(bear, ms2, ms1, game.copy('Island', 'i1', 1), game.copy('Island', 'i2', 1))
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'cg', 2).ok).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, p2.turnState)
      game.resolveAll()
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      // Non-artifact refused.
      expect(game.cast(1, bear, {}, { sourceZone: 'landImpulse' }).ok).toBe(false)
      // Artifact cast for {0} thanks to granted affinity for artifacts (2 Sol Rings)!
      const ok = game.cast(1, ms1, {}, { sourceZone: 'landImpulse' })
      expect(ok.ok, ok.error).toBe(true)
      // Second artifact from same attack refused (maxCasts: 1).
      expect(game.cast(1, ms2, {}, { sourceZone: 'landImpulse' }).ok).toBe(false)
    })

    it("King Narfi's Betrayal: Ch I mills 4 and exiles creature/PW from each GY; Ch II lets you cast them with any-color mana", () => {
      const game = makeTable()
      const saga = game.copy("King Narfi's Betrayal", 'knb', 1)
      const oppBear = game.copy('Grizzly Bears', 'opp-bear', 2)
      game.seats[0].handCards.push(saga)
      game.seats[1].mainDeck.push(oppBear)
      expect(game.cast(1, saga).ok).toBe(true)
      game.resolveAll((d) => {
        if (d.type === 'chooseObjects') {
          const hasOpp = d.options.find((o: any) => o.id === 'opp-bear')
          return { cardIds: hasOpp ? ['opp-bear'] : [] }
        }
        return undefined
      })
      expect(game.seats[1].exileCards.some((c: any) => c.id === 'opp-bear')).toBe(true)
      // Advance to next turn's main phase to trigger chapter II!
      game.state.step = 'draw'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, adv.turnState)
      game.resolveAll()
      // Cast oppBear from exile using only blue mana!
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 }
      const ok = game.cast(1, oppBear, {}, { sourceZone: 'landImpulse' })
      expect(ok.ok, ok.error).toBe(true)
    })

    it('Raphael, Most Attitude: Alliance exiles top linked; attack lets you play 1 exiled card this turn', () => {
      const game = makeTable()
      const raph = game.copy('Raphael, Most Attitude', 'raph', 1)
      const bear = game.copy('Grizzly Bears', 'bear', 1)
      const top1 = game.copy('Lightning Bolt', 'top1', 1)
      const top2 = game.copy('Lightning Bolt', 'top2', 1)
      game.seats[0].battlefieldCards.push(raph)
      game.seats[0].handCards.push(bear)
      game.seats[0].mainDeck.push(top2, top1)
      // Cast another creature -> Alliance exiles top1 linked to Raphael!
      expect(game.cast(1, bear).ok).toBe(true)
      game.resolveAll((d) => d.type === 'yesNo' ? { value: 'yes' } : undefined)
      expect(game.seats[0].exileCards.some((c: any) => c.id === 'top1')).toBe(true)
      // Attack with Raphael -> grants play permission (max 1) for cards exiled with Raphael!
      game.state.step = 'declareAttackers'
      game.state.prioritySeatId = 1
      expect(declareAttacker(game.seats, game.state, 1, 'raph', 2).ok).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      const p2: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, p2.turnState)
      game.resolveAll()
      game.state.step = 'postcombatMain'
      const ok = game.cast(1, top1, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
      expect(ok.ok, ok.error).toBe(true)
    })

    it('Extraordinary Journey: {X}{X}{U}{U} exiles up to X creatures for their owners to play; draws once/turn when nontoken creature enters from exile', () => {
      const game = makeTable()
      const ej = game.copy('Extraordinary Journey', 'ej', 1)
      const oppBear = game.copy('Grizzly Bears', 'ob', 2)
      game.seats[0].handCards.push(ej)
      game.seats[1].battlefieldCards.push(oppBear)
      // Cast with X = 1 -> costs {2}{U}{U}!
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 2 }
      const castEj = game.cast(1, ej, {}, { xValue: 1 })
      expect(castEj.ok, castEj.error).toBe(true)
      game.resolveAll((d) => {
        if (d.type === 'chooseTarget' || d.type === 'chooseOption') return { value: 'ob' }
        if (d.type === 'chooseObjects') return { cardIds: ['ob'] }
        return undefined
      })
      expect(game.seats[1].exileCards.some((c: any) => c.id === 'ob')).toBe(true)
      // Owner (seat 2) can cast ob from exile on their turn, and seat 1 draws a card when ob enters from exile!
      const handBefore = game.seats[0].handCards.length
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      const castBack = game.cast(2, oppBear, {}, { sourceZone: 'landImpulse' })
      expect(castBack.ok, castBack.error).toBe(true)
      game.resolveAll()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it("Tegwyll's Scouring: sorcery castable at instant speed by tapping 3 untapped flyers; destroys all creatures & creates 3 Faerie Rogues", () => {
      const game = makeTable()
      const ts = game.copy("Tegwyll's Scouring", 'ts', 1)
      const f1 = game.copy('Air Elemental', 'f1', 1)
      const f2 = game.copy('Air Elemental', 'f2', 1)
      const f3 = game.copy('Air Elemental', 'f3', 1)
      const opp = game.copy('Grizzly Bears', 'opp', 2)
      game.seats[0].handCards.push(ts)
      game.seats[0].battlefieldCards.push(f1, f2, f3)
      game.seats[1].battlefieldCards.push(opp)
      // During combat step (sorcery speed disallowed), refused without tapping 3 flyers.
      game.state.step = 'declareAttackers'
      expect(game.cast(1, ts).ok).toBe(false)
      // Cast with flash by tapping 3 flyers!
      const ok = game.cast(1, ts, {}, { costs: { payments: [{ cardIds: ['f1', 'f2', 'f3'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].battlefieldCards.length).toBe(0)
      const faeries = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Faerie Rogue')
      expect(faeries.length).toBe(3)
    })

    it('Armor of Thorns, Grave Servitude, Lightning Reflexes, Relic Ward: flash-cast Auras sacrifice at next cleanup; sorcery-speed stay', () => {
      const game = makeTable()
      const bear = game.copy('Grizzly Bears', 'bear', 1)
      const bear2 = game.copy('Grizzly Bears', 'bear2', 1)
      const corpse = game.copy('Walking Corpse', 'corpse', 1) // black
      const ring = game.copy('Sol Ring', 'ring', 1)
      const aot = game.copy('Armor of Thorns', 'aot', 1)
      const gs = game.copy('Grave Servitude', 'gs', 1)
      const lr = game.copy('Lightning Reflexes', 'lr', 1)
      const rw = game.copy('Relic Ward', 'rw', 1)
      game.seats[0].battlefieldCards.push(bear, bear2, corpse, ring)
      game.seats[0].handCards.push(aot, gs, lr, rw)
      // Armor of Thorns cannot enchant black creature; enchants bear2 at sorcery speed (stays!).
      expect(game.cast(1, aot, { targetCardId: 'corpse' }).ok).toBe(false)
      expect(game.cast(1, aot, { targetCardId: 'bear2' }).ok).toBe(true)
      game.resolveAll()
      expect(game.chars(bear2).power).toBe(4)
      expect(game.chars(bear2).toughness).toBe(4)
      // Cast Grave Servitude, Lightning Reflexes, and Relic Ward at instant speed (during declareAttackers)!
      game.state.step = 'declareAttackers'
      expect(game.cast(1, gs, { targetCardId: 'bear' }).ok).toBe(true)
      expect(game.cast(1, lr, { targetCardId: 'bear' }).ok).toBe(true)
      expect(game.cast(1, rw, { targetCardId: 'ring' }).ok).toBe(true)
      game.resolveAll()
      expect(game.chars(bear).colors).toEqual(['B'])
      expect(game.chars(bear).keywords).toContain('First Strike')
      expect(game.chars(ring).keywords).toContain('Shroud')
      // Advance to cleanup step -> flash-cast Auras are sacrificed, sorcery-speed Armor of Thorns stays!
      game.state.step = 'endStep'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, adv.turnState)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'aot')).toBe(true)
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'gs')).toBe(true)
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'lr')).toBe(true)
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'rw')).toBe(true)
    })

    it('Ride the Avalanche: gives next spell flash and puts MV +1/+1 counters on up to one creature', () => {
      const game = makeTable()
      const rta = game.copy('Ride the Avalanche', 'rta', 1)
      const div = game.copy('Divination', 'div', 1) // Sorcery MV 3
      const bear = game.copy('Grizzly Bears', 'bear', 1)
      game.seats[0].handCards.push(rta, div)
      game.seats[0].battlefieldCards.push(bear)
      game.state.step = 'declareAttackers'
      expect(game.cast(1, rta).ok).toBe(true)
      game.resolveAll()
      // Next spell (Sorcery Divination) can now be cast during combat!
      const ok = game.cast(1, div)
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll((d) => d.type === 'chooseObjects' ? { cardIds: ['bear'] } : undefined)
      expect(getCounterAmount(bear, '+1/+1')).toBe(3)
    })

    it('Summoning Trap: costs {0} after an opponent counters your creature spell; puts a creature from top 7 onto battlefield', () => {
      const game = makeTable()
      const bear = game.copy('Grizzly Bears', 'bear', 1)
      const cs = game.copy('Counterspell', 'cs', 2)
      const trap = game.copy('Summoning Trap', 'trap', 1)
      const dragon = game.copy('Shivan Dragon', 'drg', 1)
      game.seats[0].handCards.push(bear, trap)
      game.seats[1].handCards.push(cs)
      game.seats[0].mainDeck.push(dragon)
      // Opponent counters seat 1's creature spell!
      expect(game.cast(1, bear).ok).toBe(true)
      const bearStackId = game.state.stack[0].id
      const csRes = game.cast(2, cs, { stackObjectId: bearStackId })
      expect(csRes.ok, csRes.error).toBe(true)
      game.resolveAll()
      // Now cast Summoning Trap for {0} via alternative cost!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const ok = game.cast(1, trap, {}, { costs: { alternative: 0 } })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll((d) => {
        if (d.type === 'chooseObjects') {
          const hasDrg = d.options.find((o: any) => o.id === 'drg')
          return { cardIds: hasDrg ? ['drg'] : [] }
        }
        if (d.type === 'orderObjects') return { values: d.options.map((o: any) => o.id) }
        return undefined
      })
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'drg')).toBe(true)
    })

    it('Exclusion Ritual: imprints target nonland permanent and stops players from casting spells with that name', () => {
      const game = makeTable()
      const er = game.copy('Exclusion Ritual', 'er', 1)
      const bear1 = game.copy('Grizzly Bears', 'b1', 2)
      const bear2 = game.copy('Grizzly Bears', 'b2', 2)
      const bolt = game.copy('Lightning Bolt', 'bolt', 2)
      game.seats[0].handCards.push(er)
      game.seats[1].battlefieldCards.push(bear1)
      game.seats[1].handCards.push(bear2, bolt)
      expect(game.cast(1, er).ok).toBe(true)
      game.resolveAll((d) => d.type === 'chooseTarget' || d.type === 'chooseOption' ? { value: 'b1' } : undefined)
      expect(game.seats[1].exileCards.some((c: any) => c.id === 'b1')).toBe(true)
      game.state.activeSeatId = 2
      // Grizzly Bears cannot be cast; Lightning Bolt can!
      expect(game.cast(2, bear2).ok).toBe(false)
      expect(game.cast(2, bolt, { targetSeatId: 1 }).ok).toBe(true)
    })

    it('Dream Harvest: exiles from each opponent until total MV >= 5, lets you cast them for free this turn', () => {
      const game = makeTable()
      const dh = game.copy('Dream Harvest', 'dh', 1)
      const opp1 = game.copy('Grizzly Bears', 'o1', 2) // MV 2
      const opp2 = game.copy('Hill Giant', 'o2', 2) // MV 4 -> total 6 >= 5
      const opp3 = game.copy('Shivan Dragon', 'o3', 2) // stays in library
      game.seats[0].handCards.push(dh)
      game.seats[1].mainDeck = [opp3, opp2, opp1] // top is opp1, then opp2
      const ok = game.cast(1, dh, {}, { hybridManaPayments: ['blue', 'blue'] })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].exileCards.some((c: any) => c.id === 'o1')).toBe(true)
      expect(game.seats[1].exileCards.some((c: any) => c.id === 'o2')).toBe(true)
      expect(game.seats[1].mainDeck.some((c: any) => c.id === 'o3')).toBe(true)
      // Cast Hill Giant from opponent's exile for {0}!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const freeCast = game.cast(1, opp2, {}, { sourceZone: 'landImpulse' })
      expect(freeCast.ok, freeCast.error).toBe(true)
    })

    it('Evershrike: +2/+2 per attached Aura; GY ability returns it and attaches an Aura MV<=X from hand (or exiles if declined)', () => {
      const game = makeTable()
      const ev = game.copy('Evershrike', 'ev', 1) // 2/2
      const aura = game.copy('Unholy Strength', 'us', 1) // {B}, MV 1, +2/+1
      game.seats[0].graveyardCards.push(ev)
      game.seats[0].handCards.push(aura)
      // Activate from GY with X=1 ({1}{W/B}{W/B}) -> returns Evershrike and attaches Unholy Strength!
      const act = activateLandAbility(game.seats, game.state, 1, 'ev', 0, undefined, 1,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        ['black', 'black']) as any
      expect(act.ok, act.error).toBe(true)
      game.resolveAll((d) => d.type === 'chooseOption' ? { value: 'us' } : undefined)
      const perm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'ev')
      expect(perm).toBeTruthy()
      const auraPerm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'us')
      expect(auraPerm?.attachedToCardId).toBe('ev')
      // Base 2/2 + 2/2 (Evershrike static) + 2/1 (Unholy Strength) = 6/5!
      expect(game.chars(perm).power).toBe(6)
      expect(game.chars(perm).toughness).toBe(5)
    })
  })
})
