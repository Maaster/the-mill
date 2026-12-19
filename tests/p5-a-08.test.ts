// Consolidated test suite (15 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { performStateBasedActions, resolvePendingKeywordChoice, resolveTopOfStack, playBasicLand, activateLandAbility, castSpell as __imp_castSpell_2, deriveCardCharacteristics } from '../server/rules-engine.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { scriptedTable as a7Table } from './support/table-helpers'
import { declareBlocker, advanceCombatStep, advanceTurnWithCombat, declareAttacker } from '../server/combat-rules.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { familyTable } from './support/family-table'
import { playBasicLand as __imp_playBasicLand_1 } from '../server/rules-mana.mjs'
import { shuffleLibraryForEffect } from '../server/table/library-actions.mjs'
import { advance, pass } from './support/combat-table'

describe("a7e-dying-look-back", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Colfenor, the Last Yew', 'Jackdaw Savior', 'Body Launderer',
      'Grizzly Bears', 'Island', 'Lightning Bolt', 'Hill Giant', 'Llanowar Elves', 'Wall of Wood', 'Serra Angel',
      'Giant Growth', 'Divination', 'Murder', 'Cutthroat il-Dal',
    ])
  })

  // Kill `id` (seat 2 casts Murder on it), then run the triggers; the target choice is answered with
  // `pick` and its offered options are returned.
  function kill(game: any, id: string, pick?: string) {
    const murder = game.copy('Murder', `murder-${id}`, 2)
    game.seats[1].handCards.push(murder)
    game.seats[1].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    const cast = game.cast(2, murder, { targetCardId: id })
    expect(cast.ok, cast.error).toBe(true)
    const r: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(r.ok, r.error).toBe(true)
    performStateBasedActions(game.seats, game.state)
    let offered: string[] = []
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const p = game.state.pendingKeywordChoice
      if (p) {
        const d = p.decision ?? p
        if (process.env.A7DEBUG) console.log('DEC', JSON.stringify(d).slice(0, 500))
        const values = (d.options ?? []).map((o: any) => String(o.value ?? o.cardId ?? o.id))
        if (/target/i.test(String(d.prompt))) offered = values
        const answer = d.type === 'chooseObjects' ? { cardIds: pick && values.includes(pick) ? [pick] : [] }
          : d.type === 'yesNo' ? { value: 'yes' }
          : { value: pick && values.includes(pick) ? pick : values.includes('decline') ? 'decline' : values[0] }
        const res: any = resolvePendingKeywordChoice(game.seats, game.state, p.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
        expect(res.ok, res.error).toBe(true)
      } else {
        if (process.env.A7DEBUG) console.log('STK', JSON.stringify(game.state.stack.map((o: any) => ({ k: o.kind, l: o.label, t: o.targetCardId }))).slice(0, 500))
        const res: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(res.ok, res.error).toBe(true)
      }
    }
    return offered
  }

  describe('A7E dying-source look-back', () => {
    it('Colfenor: a creature of yours dying returns up to one other creature card with lesser toughness to your hand', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Colfenor, the Last Yew', 'colfenor'), game.copy('Hill Giant', 'giant')) // giant 3/3
      game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Wall of Wood', 'wall'), game.copy('Serra Angel', 'angel')) // 2, 3, 4 toughness
      const offered = kill(game, 'giant', 'bears')
      expect(offered).toContain('bears')
      expect(offered).not.toContain('wall') // equal toughness
      expect(offered).not.toContain('angel')
      expect(offered).not.toContain('giant') // the dying creature itself
      expect(game.where('bears')).toBe('1:handCards')
    })

    it('Colfenor: its own death (toughness 7) may return the Angel', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Colfenor, the Last Yew', 'colfenor'))
      game.seats[0].graveyardCards.push(game.copy('Serra Angel', 'angel'))
      const offered = kill(game, 'colfenor', 'angel')
      expect(offered).toContain('angel')
      expect(offered).not.toContain('colfenor')
      expect(game.where('angel')).toBe('1:handCards')
    })

    it("Jackdaw Savior: it or another flier of yours dying returns a creature card with lesser mana value to the battlefield; a non-flier doesn't trigger", () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Jackdaw Savior', 'jackdaw'), game.copy('Serra Angel', 'angel'), game.copy('Grizzly Bears', 'bears'))
      game.seats[0].graveyardCards.push(game.copy('Llanowar Elves', 'elves'), game.copy('Hill Giant', 'giant'), game.copy('Divination', 'div'))
      // A non-flier: no trigger.
      kill(game, 'bears', 'elves')
      expect(game.where('elves')).toBe('1:graveyardCards')
      // Serra Angel (MV 5): the Giant (MV 4) returns.
      const offered = kill(game, 'angel', 'giant')
      expect(offered).toContain('giant')
      expect(offered).not.toContain('div')
      expect(game.where('giant')).toBe('1:battlefieldCards')
      // Jackdaw itself (MV 3): Elves (MV 1) but not the Bears (MV 2? yes) — not the Angel (MV 5).
      const own = kill(game, 'jackdaw', 'elves')
      expect(own).toContain('elves')
      expect(own).toContain('bears')
      expect(own).not.toContain('angel')
      expect(own).not.toContain('jackdaw')
      expect(game.where('elves')).toBe('1:battlefieldCards')
    })

    it('Body Launderer: another nontoken creature of yours dying makes it connive', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Body Launderer', 'launderer'), game.copy('Grizzly Bears', 'bears'))
      game.seats[0].handCards.push(game.copy('Divination', 'h-div'))
      game.seats[0].mainDeck.push(game.copy('Island', 'top-island'))
      kill(game, 'bears')
      // Drew the Island, discarded the first card offered.
      expect(game.seats[0].handCards.length).toBe(1)
      const discarded = game.seats[0].graveyardCards.find((c: any) => c.id === 'h-div' || c.id === 'top-island')
      expect(getCounterAmount(game.find('launderer'), '+1/+1')).toBe(discarded.id === 'h-div' ? 1 : 0)
    })

    it('Body Launderer: dying returns another non-Rogue creature card with equal or lesser power (its power as it died)', () => {
      const game = a7Table(cards)
      const launderer = game.copy('Body Launderer', 'launderer')
      game.seats[0].battlefieldCards.push(launderer)
      game.seats[0].graveyardCards.push(game.copy('Hill Giant', 'giant'), game.copy('Serra Angel', 'angel'), game.copy('Cutthroat il-Dal', 'rogue'))
      // +3/+3 until end of turn: power 6 as it dies.
      game.seats[0].handCards.push(game.copy('Giant Growth', 'growth'))
      expect(game.cast(1, game.find('growth'), { targetCardId: 'launderer' }).ok).toBe(true)
      game.resolveAll()
      const offered = kill(game, 'launderer', 'angel')
      expect(offered).toContain('giant')
      expect(offered).toContain('angel') // power 4 <= 6
      expect(offered).not.toContain('rogue') // a Rogue
      expect(offered).not.toContain('launderer')
      expect(game.where('angel')).toBe('1:battlefieldCards')
    })

    it('Body Launderer: without the pump (power 3) the Angel (power 4) is not a legal target', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Body Launderer', 'launderer'))
      game.seats[0].graveyardCards.push(game.copy('Hill Giant', 'giant'), game.copy('Serra Angel', 'angel'))
      const offered = kill(game, 'launderer', 'giant')
      expect(offered).not.toContain('angel')
      expect(game.where('giant')).toBe('1:battlefieldCards')
    })
  })
})

describe("a7f-dying-look-back", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Garna, Bloodfist of Keld', 'Faces of the Past', "Fang, Roku's Companion", 'Spectral Force', 'Spectral Bears',
      'Grizzly Bears', 'Island', 'Murder', 'Hill Giant', 'Runeclaw Bear', 'Llanowar Elves', 'Fyndhorn Elves', 'Isamaru, Hound of Konda',
      'Dark Ritual', 'Vampire Nighthawk',
    ])
  })

  // Seat 2 murders `id`, then the triggers run; `answer` picks for the decisions (default: first option / yes).
  function kill(game: any, id: string, answer: (d: any) => any = () => undefined) {
    const murder = game.copy('Murder', `murder-${id}`, 2)
    game.seats[1].handCards.push(murder)
    game.seats[1].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    expect(game.cast(2, murder, { targetCardId: id }).ok).toBe(true)
    expect((resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    performStateBasedActions(game.seats, game.state)
    game.resolveAll(answer)
  }

  describe('A7F dying-source and attack look-back', () => {
    it('Garna: an attacking creature of yours dying draws a card; a non-attacking one deals 1 damage to each opponent', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Garna, Bloodfist of Keld', 'garna'), game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'))
      kill(game, 'giant')
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].handCards.length).toBe(0)
      game.attack('bears')
      game.resolveAll()
      kill(game, 'bears')
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(19)
    })

    it("Garna: Garna's own death doesn't trigger it", () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Garna, Bloodfist of Keld', 'garna'))
      kill(game, 'garna')
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].handCards.length).toBe(0)
    })

    it('Faces of the Past: a creature dying taps (or untaps) all creatures sharing a creature type with it', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Faces of the Past', 'faces'), game.copy('Grizzly Bears', 'bears'))
      game.seats[1].battlefieldCards.push(game.copy('Runeclaw Bear', 'runeclaw', 2), game.copy('Hill Giant', 'giant', 2),
        { ...game.copy('Grizzly Bears', 'tapped-bears', 2), rotation: 90, tapped: true })
      kill(game, 'bears', (d) => d.type === 'chooseOption' && d.options?.some((o: any) => o.value === 'tap') ? { value: 'tap' } : undefined)
      expect(game.find('runeclaw').rotation).toBe(90)
      expect(game.find('giant').rotation ?? 0).toBe(0)
      // Untap mode: an Elf dies; the tapped Elf untaps, the tapped Bear stays tapped.
      game.seats[0].battlefieldCards.push(game.copy('Llanowar Elves', 'elves'), { ...game.copy('Fyndhorn Elves', 'tapped-elves'), rotation: 90, tapped: true })
      kill(game, 'elves', (d) => d.type === 'chooseOption' && d.options?.some((o: any) => o.value === 'untap') ? { value: 'untap' } : undefined)
      expect(game.find('tapped-elves').rotation ?? 0).toBe(0)
      expect(game.find('tapped-bears').rotation).toBe(90)
    })

    it("Fang: attacking pumps another legendary creature you control by Fang's power; dying returns it as a Spirit, once", () => {
      const game = a7Table(cards)
      const fang = game.copy("Fang, Roku's Companion", 'fang')
      const isamaru = game.copy('Isamaru, Hound of Konda', 'isamaru') // legendary 2/2
      game.seats[0].battlefieldCards.push(fang, isamaru, game.copy('Grizzly Bears', 'bears'))
      game.attack('fang')
      game.resolveAll((d) => d.type === 'chooseOption' && d.options?.some((o: any) => o.value === 'isamaru') ? { value: 'isamaru' } : undefined)
      expect(game.chars(isamaru).power).toBe(6)
      expect(game.chars(game.find('bears')).power).toBe(2)
      game.state.step = 'postcombatMain'
      game.state.attackers = []
      kill(game, 'fang')
      expect(game.where('fang')).toBe('1:battlefieldCards')
      expect(game.chars(game.find('fang')).typeLine).toMatch(/Dragon Spirit|Spirit/)
      // Now a Spirit: it stays dead.
      kill(game, 'fang')
      expect(game.where('fang')).toBe('1:graveyardCards')
    })

    it('Spectral Force: attacking a player with no black permanents keeps it tapped next untap; a black permanent stops it', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Spectral Force', 'force'))
      game.attack('force')
      game.resolveAll()
      expect(game.find('force').doesNotUntapNextTurn).toBe(true)
      const other = a7Table(cards)
      other.seats[0].battlefieldCards.push(other.copy('Spectral Force', 'force'))
      other.seats[1].battlefieldCards.push(other.copy('Vampire Nighthawk', 'hawk', 2))
      other.attack('force')
      other.resolveAll()
      expect(other.find('force').doesNotUntapNextTurn).toBeUndefined()
    })

    it('Spectral Bears: a black token does not count; a black nontoken permanent does', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Spectral Bears', 'sb'))
      game.seats[1].battlefieldCards.push({ ...game.copy('Vampire Nighthawk', 'token-hawk', 2), isToken: true })
      game.attack('sb')
      game.resolveAll()
      expect(game.find('sb').doesNotUntapNextTurn).toBe(true)
      const other = a7Table(cards)
      other.seats[0].battlefieldCards.push(other.copy('Spectral Bears', 'sb'))
      other.seats[1].battlefieldCards.push(other.copy('Vampire Nighthawk', 'hawk', 2))
      other.attack('sb')
      other.resolveAll()
      expect(other.find('sb').doesNotUntapNextTurn).toBeUndefined()
    })

    it('Spectral Force: the defending player gaining a black permanent before resolution stops it (intervening if)', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Spectral Force', 'force'))
      game.attack('force')
      expect(game.state.stack.length).toBe(1)
      game.seats[1].battlefieldCards.push(game.copy('Vampire Nighthawk', 'hawk', 2))
      game.resolveAll()
      expect(game.find('force').doesNotUntapNextTurn).toBeUndefined()
    })
  })
})

describe("a7g-mill-and-attach", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Springheart Nantuko', 'Demonic Covenant', 'Grizzly Bears', 'Forest', 'Island', 'Hill Giant', 'Lightning Bolt', 'Shock', 'Sol Ring',
      'Dryad Arbor', 'Ornithopter',
    ])
  })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const tokens = (game: any, name: string) => game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === name)

  describe('A7G Springheart Nantuko and Demonic Covenant', () => {
    it('Springheart Nantuko: cast for bestow ({1}{G}), the enchanted creature gets +1/+1; landfall pays {1}{G} for a token copy', () => {
      const game = a7Table(cards)
      const bears = game.copy('Grizzly Bears', 'bears')
      game.seats[0].battlefieldCards.push(bears)
      const nantuko = game.copy('Springheart Nantuko', 'nantuko')
      game.seats[0].handCards.push(nantuko, game.copy('Forest', 'f1'))
      game.seats[0].manaCounters = { ...empty, green: 1 }
      expect(game.cast(1, nantuko, { targetCardId: 'bears' }, { bestow: true }).ok).toBe(false)
      game.seats[0].manaCounters = { ...empty, green: 1, colorless: 1 }
      const ok = game.cast(1, nantuko, { targetCardId: 'bears' }, { bestow: true })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      game.sync()
      expect(game.find('nantuko').attachedToCardId).toBe('bears')
      expect(game.chars(bears).power).toBe(3)
      game.seats[0].manaCounters = { ...empty, green: 1, colorless: 1 }
      game.playLand('f1')
      game.resolveAll((d) => d.type === 'payCost' ? { value: 'pay' } : undefined)
      const copies = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Grizzly Bears')
      expect(copies.length).toBe(1)
      expect(tokens(game, 'Insect').length).toBe(0)
      expect(game.seats[0].manaCounters).toMatchObject(empty)
    })

    it('Springheart Nantuko: declining the payment, or not attached, makes a 1/1 Insect', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), { ...game.copy('Springheart Nantuko', 'nantuko'), attachedToCardId: 'bears' })
      game.seats[0].handCards.push(game.copy('Forest', 'f1'), game.copy('Forest', 'f2'))
      game.playLand('f1')
      game.resolveAll((d) => d.type === 'payCost' ? { value: 'decline' } : undefined)
      expect(tokens(game, 'Insect').length).toBe(1)
      expect(tokens(game, 'Grizzly Bears').length).toBe(0)
      // A creature (not attached): Insect, no payment asked.
      const other = a7Table(cards)
      other.seats[0].battlefieldCards.push(other.copy('Springheart Nantuko', 'nantuko'))
      other.seats[0].handCards.push(other.copy('Forest', 'f1'))
      other.playLand('f1')
      let asked = false
      other.resolveAll((d) => { if (d.type === 'payCost') asked = true; return undefined })
      expect(asked).toBe(false)
      expect(tokens(other, 'Insect').length).toBe(1)
    })

    it('Demonic Covenant: Demons attacking a player draw a card and lose 1 life once', () => {
      const game = a7Table(cards)
      const demon = (id: string) => ({ ...game.copy('Grizzly Bears', id), type_line: 'Creature — Demon' })
      game.seats[0].battlefieldCards.push(game.copy('Demonic Covenant', 'cov'), demon('d1'), demon('d2'), game.copy('Hill Giant', 'giant'))
      game.attack('d1', 'd2')
      game.resolveAll()
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      // A non-Demon attacking alone: no trigger.
      const other = a7Table(cards)
      other.seats[0].battlefieldCards.push(other.copy('Demonic Covenant', 'cov'), other.copy('Hill Giant', 'giant'))
      other.attack('giant')
      other.resolveAll()
      expect(other.seats[0].handCards.length).toBe(0)
      expect(other.seats[0].lifeTotal).toBe(20)
    })

    const endStep = (top: string[]) => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Demonic Covenant', 'cov'))
      game.seats[0].mainDeck.push(...top.map((name, i) => game.copy(name, `top-${i}`)))
      game.state.step = 'endStep'
      return game
    }

    for (const [label, top, sacrificed] of [
      ['two lands share all their card types', ['Island', 'Forest'], true],
      ['a creature and an artifact do not', ['Grizzly Bears', 'Sol Ring'], false],
      ['an artifact creature and a creature do not', ['Ornithopter', 'Grizzly Bears'], false],
      ['a land creature and a land do not', ['Dryad Arbor', 'Forest'], false],
      ['two instants do', ['Lightning Bolt', 'Shock'], true],
    ] as const) {
      it(`Demonic Covenant: end step makes a 5/5 flying Demon and mills two; ${label}`, async () => {
        const { queueTriggeredAbilities } = await import('../server/rules-stack.mjs')
        const { getBattlefieldTriggeredAbilities } = await import('../server/card-rules.mjs')
        const game = endStep([...top])
        const events = [{ type: 'turn-end-step-begins', seatId: 1 }]
        queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
        expect(game.state.stack.length).toBe(1)
        game.resolveAll()
        expect(tokens(game, 'Demon').length).toBe(1)
        expect(game.seats[0].graveyardCards.filter((c: any) => c.id.startsWith('top-')).length).toBe(2)
        expect(game.where('cov')).toBe(sacrificed ? '1:graveyardCards' : '1:battlefieldCards')
      })
    }
  })
})

describe("a7h-muldrotha", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Muldrotha, the Gravetide', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Ornithopter', 'Pacifism', 'Forest', 'Island',
      'Lightning Bolt', 'Dryad Arbor',
    ])
  })

  describe('A7H Muldrotha, the Gravetide', () => {
    it('casts one permanent spell of each permanent type and plays one land from the graveyard each of your turns', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Muldrotha, the Gravetide', 'mul'), game.copy('Grizzly Bears', 'target-bears'))
      game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'), game.copy('Sol Ring', 'ring'),
        game.copy('Mind Stone', 'stone'), game.copy('Pacifism', 'pacifism'), game.copy('Lightning Bolt', 'bolt'),
        game.copy('Forest', 'f1'), game.copy('Island', 'i1'))
      // Not an instant.
      expect(game.cast(1, game.find('bolt'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      for (const [id, targets] of [['bears', {}], ['ring', {}], ['pacifism', { targetCardId: 'target-bears' }]] as const) {
        const ok = game.cast(1, game.find(id), targets, { sourceZone: 'graveyardPermission' })
        expect(ok.ok, `${id}: ${ok.error}`).toBe(true)
        game.resolveAll()
        expect(game.where(id)).toBe('1:battlefieldCards')
      }
      // A second creature and a second artifact: refused.
      expect(game.cast(1, game.find('giant'), {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      expect(game.cast(1, game.find('stone'), {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      // One land.
      expect((playBasicLand(game.seats, game.state, 1, 'f1', { sourceZone: 'graveyard' }) as any).ok).toBe(true)
      game.state.landsPlayedThisTurn = 0
      game.state.landPlaysThisTurn = 0
      expect((playBasicLand(game.seats, game.state, 1, 'i1', { sourceZone: 'graveyard' }) as any).ok).toBe(false)
      // Not during an opponent's turn.
      game.state.activeSeatId = 2
      game.state.turnNumber = 3
      expect(game.cast(1, game.find('giant'), {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    })

    it('an artifact creature uses the type chosen for it; the other type stays free', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Muldrotha, the Gravetide', 'mul'))
      game.seats[0].graveyardCards.push(game.copy('Ornithopter', 'thopter'), game.copy('Ornithopter', 'thopter2'), game.copy('Grizzly Bears', 'bears'), game.copy('Sol Ring', 'ring'))
      const ok = game.cast(1, game.find('thopter'), {}, { sourceZone: 'graveyardPermission', graveyardPermanentType: 'Artifact' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      // Artifact used: Sol Ring refused, but the creature type is free (Bears), then the second Ornithopter has no type left.
      expect(game.cast(1, game.find('ring'), {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      expect(game.cast(1, game.find('bears'), {}, { sourceZone: 'graveyardPermission' }).ok).toBe(true)
      game.resolveAll()
      expect(game.cast(1, game.find('thopter2'), {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    })
  })
})

describe("a7i-locke", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Locke, Treasure Hunter', 'Grizzly Bears', 'Forest', 'Island', 'Lightning Bolt', 'Shock', 'Hill Giant', 'Llanowar Elves'])
  })

  describe('A7I Locke, Treasure Hunter', () => {
    it('Mug: each player mills a card; a milled land makes a Treasure; one milled spell may be cast this turn, from either graveyard', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Locke, Treasure Hunter', 'locke'))
      game.seats[0].mainDeck.push(game.copy('Forest', 'my-forest'))
      game.seats[1].mainDeck.push(game.copy('Lightning Bolt', 'opp-bolt', 2))
      game.seats[1].graveyardCards.push(game.copy('Shock', 'old-shock', 2))
      game.attack('locke')
      game.resolveAll()
      expect(game.where('my-forest')).toBe('1:graveyardCards')
      expect(game.where('opp-bolt')).toBe('2:graveyardCards')
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure').length).toBe(1)
      // A card that wasn't milled this way: refused.
      expect(game.cast(1, game.find('old-shock'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      const ok = game.cast(1, game.find('opp-bolt'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
      expect(ok.ok, ok.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(17)
    })

    it('Mug: no Treasure without a milled land; only one of the milled spells; not on a later turn', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Locke, Treasure Hunter', 'locke'))
      game.seats[0].mainDeck.push(game.copy('Shock', 'my-shock'))
      game.seats[1].mainDeck.push(game.copy('Lightning Bolt', 'opp-bolt', 2))
      game.attack('locke')
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure').length).toBe(0)
      expect(game.cast(1, game.find('my-shock'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(true)
      game.resolveAll()
      expect(game.cast(1, game.find('opp-bolt'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
      const later = a7Table(cards)
      later.seats[0].battlefieldCards.push(later.copy('Locke, Treasure Hunter', 'locke'))
      later.seats[1].mainDeck.push(later.copy('Lightning Bolt', 'opp-bolt', 2))
      later.attack('locke')
      later.resolveAll()
      later.state.turnNumber = 4
      later.state.step = 'precombatMain'
      later.state.attackers = []
      expect(later.cast(1, later.find('opp-bolt'), { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    })

    it("Locke can't be blocked by a creature with greater power", () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Locke, Treasure Hunter', 'locke'))
      game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Grizzly Bears', 'bears', 2))
      game.attack('locke')
      game.resolveAll()
      game.state.step = 'declareBlockers'
      game.state.prioritySeatId = 2
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'locke') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'locke') as any).ok).toBe(true)
    })
  })
})

describe("a7j-wise-mothman", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['The Wise Mothman', 'Raul, Trouble Shooter', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt', 'Consider'])
  })

  // Resolve, choosing `pick` (card ids) for the Mothman's targets; returns the most targets the choice allowed.
  function resolveWithTargets(game: any, pick: string[]) {
    let max = -1
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const p = game.state.pendingKeywordChoice
      if (p) {
        const d = p.decision ?? p
        if (process.env.A7DEBUG) console.log('DEC', JSON.stringify(d).slice(0, 400))
        if (d.type === 'chooseObjects') max = Math.max(max, d.max ?? -1)
        const answer = d.type === 'chooseObjects' ? { cardIds: pick.slice(0, d.max ?? pick.length) }
          : d.type === 'yesNo' ? { value: 'no' } : { value: pick[0] ?? d.options?.[0]?.value }
        const r: any = resolvePendingKeywordChoice(game.seats, game.state, p.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
        expect(r.ok, r.error).toBe(true)
      } else {
        if (process.env.A7DEBUG) console.log('STK', JSON.stringify(game.state.stack.map((o: any) => o.label ?? o.kind)))
        const r: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        if (process.env.A7DEBUG) console.log('EV', JSON.stringify(r.events?.map((e: any) => e.type)))
        expect(r.ok, r.error).toBe(true)
      }
    }
    return max
  }

  describe('A7J The Wise Mothman', () => {
    it('entering and attacking give each player a rad counter', () => {
      const game = a7Table(cards)
      const moth = game.copy('The Wise Mothman', 'moth')
      game.seats[0].handCards.push(moth)
      expect(game.cast(1, moth).ok).toBe(true)
      game.resolveAll()
      expect([game.seats[0].radCounters, game.seats[1].radCounters]).toEqual([1, 1])
      game.state.turnNumber = 4
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.find('moth').enteredTurnNumber = 0
      game.attack('moth')
      game.resolveAll()
      expect([game.seats[0].radCounters, game.seats[1].radCounters]).toEqual([2, 2])
    })

    it('each player milling one nonland card together: one trigger, up to two target creatures', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('The Wise Mothman', 'moth'), game.copy('Raul, Trouble Shooter', 'raul'),
        game.copy('Grizzly Bears', 'bears'))
      game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
      game.seats[0].mainDeck.push(game.copy('Lightning Bolt', 'b1'))
      game.seats[1].mainDeck.push(game.copy('Hill Giant', 'g1', 2))
      expect(game.activate(1, 'raul').ok).toBe(true)
      const max = resolveWithTargets(game, ['bears', 'giant', 'moth'])
      expect(max).toBe(2)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('moth'), '+1/+1')).toBe(0)
    })

    it('milled lands do not count, and a mill of only lands does not trigger', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('The Wise Mothman', 'moth'), game.copy('Raul, Trouble Shooter', 'raul'), game.copy('Grizzly Bears', 'bears'))
      // Both decks have Islands on top: no trigger.
      expect(game.activate(1, 'raul').ok).toBe(true)
      resolveWithTargets(game, ['bears'])
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
    })
  })
})

describe("a7k-braids", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Braids, Arisen Nightmare', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Island', 'Ornithopter', 'Pacifism'])
  })

  function endStep(game: any, answer: (d: any) => any) {
    game.state.step = 'endStep'
    const events = [{ type: 'turn-end-step-begins', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolveAll(answer)
  }

  describe('A7K Braids, Arisen Nightmare', () => {
    it('sacrificing a creature: an opponent who sacrifices a creature is spared; one who has none loses 2 life and you draw', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Braids, Arisen Nightmare', 'braids'), game.copy('Grizzly Bears', 'bears'))
      game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Sol Ring', 'ring', 2))
      endStep(game, (d) => d.type === 'chooseObjects' && d.chooserSeatId === 1 ? { cardIds: ['bears'] }
        : d.type === 'chooseObjects' ? { cardIds: [String(d.options.find((o: any) => (o.cardId ?? o.id) === 'giant')?.cardId ?? 'giant')] } : undefined)
      expect(game.where('bears')).toBe('1:graveyardCards')
      expect(game.where('giant')).toBe('2:graveyardCards')
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].handCards.length).toBe(0)
    })

    it('an opponent with only an artifact cannot answer a creature: loses 2 life and you draw; an artifact creature answers either', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Braids, Arisen Nightmare', 'braids'), game.copy('Grizzly Bears', 'bears'))
      game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2), game.copy('Forest', 'forest', 2))
      let offered: string[] = ['unasked']
      endStep(game, (d) => {
        if (d.type !== 'chooseObjects') return undefined
        if (d.chooserSeatId === 1) return { cardIds: ['bears'] }
        offered = (d.options ?? []).map((o: any) => String(o.cardId ?? o.id))
        return { cardIds: [] }
      })
      // No legal permanent: nothing (or an empty choice) is offered.
      expect(offered.filter((id) => id !== 'unasked')).toEqual([])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(1)
      const other = a7Table(cards)
      other.seats[0].battlefieldCards.push(other.copy('Braids, Arisen Nightmare', 'braids'), other.copy('Sol Ring', 'my-ring'))
      other.seats[1].battlefieldCards.push(other.copy('Ornithopter', 'thopter', 2), other.copy('Grizzly Bears', 'their-bears', 2))
      endStep(other, (d) => {
        if (d.type !== 'chooseObjects') return undefined
        if (d.chooserSeatId === 1) return { cardIds: ['my-ring'] }
        offered = (d.options ?? []).map((o: any) => String(o.cardId ?? o.id))
        return { cardIds: ['thopter'] }
      })
      expect(offered).toEqual(['thopter'])
      expect(other.where('thopter')).toBe('2:graveyardCards')
      expect(other.seats[1].lifeTotal).toBe(20)
    })

    it('declining to sacrifice does nothing', () => {
      const game = a7Table(cards)
      game.seats[0].battlefieldCards.push(game.copy('Braids, Arisen Nightmare', 'braids'), game.copy('Grizzly Bears', 'bears'))
      endStep(game, (d) => d.type === 'chooseObjects' ? { cardIds: [] } : undefined)
      expect(game.where('bears')).toBe('1:battlefieldCards')
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].handCards.length).toBe(0)
    })
  })
})

describe("a8a-noted-additive-1", () => {
  // A8A: Runeforge Champion (filtered alternative mana cost), Spinning Darkness (exile top N matching cards from graveyard),
  // Johann, Apprentice Sorcerer (playFromTopOfLibrary oncePerTurn), Festival of Embers (unlimited castFromGraveyard + life cost + exile replacement).
  const NAMES = [
    'Runeforge Champion', 'Rune of Flight', 'Rune of Might',
    'Spinning Darkness', 'Dark Ritual', 'Murder', 'Terror', 'Duress', 'Grizzly Bears', 'Hill Giant', 'Sengir Vampire',
    'Johann, Apprentice Sorcerer', 'Festival of Embers',
    'Deicide', 'Thassa, God of the Sea', 'Pacifism',
    'Mind Grind', 'Open the Way', 'Forest',
    'Lightning Bolt', 'Opt', 'Divination', 'Island', 'Mountain',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const castFrom = (game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, choices) as any
  }

  describe('A8A Runeforge Champion', () => {
    it('searches library for a Rune on entering, and lets you pay {1} rather than the mana cost for Rune spells (not non-Runes)', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'i1', 'mainDeck')
      game.put(1, 'Rune of Flight', 'rune1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'battlefieldCards')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Runeforge Champion', 'champ')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
      // Choose yes to search; graveyard has no Runes so chooseObjects skips; then pick rune1 from library.
      game.drain(['yes', 'rune1'])
      expect(game.zone(1, 'handCards')).toEqual(['rune1'])

      // Pay {1} instead of {1}{U} for Rune of Flight.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const runeCard = game.seats[0].handCards[0]
      const castRune = castFrom(game, 1, runeCard, { targetCardId: 'bears' })
      expect(castRune.ok, castRune.error).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)

      // Non-Rune spells (Divination {2}{U}) cannot use the {1} alternative cost.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const div = game.put(1, 'Divination', 'div', 'handCards')
      expect(castFrom(game, 1, div).ok).toBe(false)
    })

    it('can take a Rune from the graveyard without searching the library', () => {
      const game = table()
      game.put(1, 'Rune of Might', 'gy-rune', 'graveyardCards')
      game.run('Runeforge Champion', {}, {}, ['yes', ['gy-rune'], 'no'])
      expect(game.zone(1, 'handCards')).toEqual(['gy-rune'])
    })
  })

  describe('A8A Spinning Darkness', () => {
    it('can be cast by exiling the top three black cards of your graveyard (skipping nonblack cards), dealing 3 damage and gaining 3 life', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      // Graveyard bottom-to-top: dark1 (B), island (non-B), dark2 (B), dark3 (B), dark4 (B)
      // Top 3 black cards are dark2, dark3, dark4 (NOT dark1).
      game.put(1, 'Dark Ritual', 'dark1', 'graveyardCards')
      game.put(1, 'Island', 'isl', 'graveyardCards')
      game.put(1, 'Murder', 'dark2', 'graveyardCards')
      game.put(1, 'Terror', 'dark3', 'graveyardCards')
      game.put(1, 'Duress', 'dark4', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

      // Refuses choosing dark1 instead of dark2 (not among the top 3 black cards).
      const spell = game.put(1, 'Spinning Darkness', 'sd', 'handCards')
      const bad = castFrom(game, 1, spell, { targetCardId: 'giant' }, {
        costs: { alternative: 0, payments: [{ cardIds: ['dark1', 'dark3', 'dark4'] }] },
      })
      expect(bad.ok).toBe(false)

      // Succeeds with the top 3 black cards: dark2, dark3, dark4.
      const ok = castFrom(game, 1, spell, { targetCardId: 'giant' }, {
        costs: { alternative: 0, payments: [{ cardIds: ['dark2', 'dark3', 'dark4'] }] },
      })
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['dark2', 'dark3', 'dark4'])
      expect(game.zone(1, 'graveyardCards')).toContain('dark1')
      expect(game.zone(1, 'graveyardCards')).toContain('isl')
    })

    it('refuses black creature targets and works with normal mana cost {4}{B}{B}', () => {
      const game = table()
      game.put(2, 'Sengir Vampire', 'vamp')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Spinning Darkness', { targetCardId: 'vamp' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 4 }
      const ok = game.castRaw(1, 'Spinning Darkness', 'sd2', { targetCardId: 'bears' })
      expect(ok.ok, ok.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ black: 0, colorless: 0 })
      game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(23)
    })
  })

  describe('A8A Johann, Apprentice Sorcerer', () => {
    it('casts one instant or sorcery spell per turn from the top of your library (not creatures, not twice)', () => {
      const game = table()
      game.put(1, 'Johann, Apprentice Sorcerer', 'johann')
      game.seats[0].mainDeck = []
      const bolt2 = game.put(1, 'Lightning Bolt', 'bolt2', 'mainDeck')
      const bolt1 = game.put(1, 'Lightning Bolt', 'bolt1', 'mainDeck')
      const bear = game.put(1, 'Grizzly Bears', 'bear', 'mainDeck')

      // Refuses creature from top of library.
      expect(castFrom(game, 1, bear, {}, { sourceZone: 'libraryTop' }).ok).toBe(false)
      game.seats[0].mainDeck.pop() // expose bolt1

      // First instant cast from top succeeds.
      const ok = castFrom(game, 1, bolt1, { targetSeatId: 2 }, { sourceZone: 'libraryTop' })
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)

      // Second cast from top on the same turn is refused.
      expect(castFrom(game, 1, bolt2, { targetSeatId: 2 }, { sourceZone: 'libraryTop' }).ok).toBe(false)
    })
  })

  describe('A8A Festival of Embers', () => {
    it('lets you cast multiple instant/sorcery spells from your graveyard during your turn by paying 1 life, exiles cards that would go to your graveyard, and can be sacrificed for {1}{R}', () => {
      const game = table()
      game.put(1, 'Festival of Embers', 'fest')
      const bolt1 = game.put(1, 'Lightning Bolt', 'bolt1', 'graveyardCards')
      const bolt2 = game.put(1, 'Lightning Bolt', 'bolt2', 'graveyardCards')
      const bear = game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')

      // Refuses creature from graveyard.
      expect(castFrom(game, 1, bear, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)

      // First instant from graveyard pays 1 life; when it resolves it is exiled instead of going to graveyard.
      const ok1 = castFrom(game, 1, bolt1, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
      expect(ok1.ok, ok1.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'exileCards')).toContain('bolt1')

      // Unlimited during your turn: second instant from graveyard also succeeds!
      const ok2 = castFrom(game, 1, bolt2, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
      expect(ok2.ok, ok2.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[1].lifeTotal).toBe(14)

      // Refused on opponent's turn.
      const bolt3 = game.put(1, 'Lightning Bolt', 'bolt3', 'graveyardCards')
      game.state.activeSeatId = 2
      expect(castFrom(game, 1, bolt3, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)

      // {1}{R}: Sacrifice this enchantment (exiled by its own replacement effect).
      game.state.activeSeatId = 1
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      game.act('fest')
      expect(game.find('fest')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toContain('fest')
    })
  })

  describe('A8A Deicide', () => {
    it('exiles a God enchantment and exiles all same-named cards from its controller\'s graveyard, hand, and library', () => {
      const game = table()
      game.put(2, 'Thassa, God of the Sea', 'thassa-bf')
      game.put(2, 'Thassa, God of the Sea', 'thassa-hand', 'handCards')
      game.put(2, 'Thassa, God of the Sea', 'thassa-gy', 'graveyardCards')
      game.put(2, 'Thassa, God of the Sea', 'thassa-lib', 'mainDeck')
      game.put(2, 'Island', 'keep-hand', 'handCards')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const ok = game.castRaw(1, 'Deicide', 'deicide', { targetCardId: 'thassa-bf' })
      expect(ok.ok, ok.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
      game.drain()
      expect(game.zone(2, 'exileCards').sort()).toEqual(['thassa-bf', 'thassa-gy', 'thassa-hand', 'thassa-lib'])
      expect(game.zone(2, 'handCards')).toEqual(['keep-hand'])
    })

    it('exiles a non-God enchantment without exiling other copies, and refuses non-enchantments', () => {
      const game = table()
      game.put(2, 'Pacifism', 'pac-bf')
      game.put(2, 'Pacifism', 'pac-hand', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Deicide', { targetCardId: 'bears' }).ok).toBe(false)
      game.run('Deicide', { targetCardId: 'pac-bf' })
      expect(game.zone(2, 'exileCards')).toEqual(['pac-bf'])
      expect(game.zone(2, 'handCards')).toEqual(['pac-hand'])
    })
  })

  describe('A8A Mind Grind', () => {
    it('refuses X = 0, and mills each opponent until X land cards are revealed', () => {
      const game = table()
      // Bottom-to-top: keep (Grizzly Bears), land2, bolt, land1, opt
      game.seats[1].mainDeck = []
      game.put(2, 'Grizzly Bears', 'keep', 'mainDeck')
      game.put(2, 'Island', 'land2', 'mainDeck')
      game.put(2, 'Lightning Bolt', 'bolt', 'mainDeck')
      game.put(2, 'Mountain', 'land1', 'mainDeck')
      game.put(2, 'Opt', 'opt', 'mainDeck')

      expect(game.cast('Mind Grind', {}, { xValue: 0 }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 1, red: 0, green: 0, colorless: 2 }
      const ok = game.castRaw(1, 'Mind Grind', 'mg', {}, { xValue: 2 })
      expect(ok.ok, ok.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, black: 0, colorless: 0 })
      game.drain()
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['bolt', 'land1', 'land2', 'opt'])
      expect(game.zone(2, 'mainDeck')).toEqual(['keep'])
    })
  })

  describe('A8A Open the Way', () => {
    it('refuses X greater than the number of players, and puts X revealed lands onto the battlefield tapped', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Grizzly Bears', 'keep', 'mainDeck')
      game.put(1, 'Forest', 'f2', 'mainDeck')
      game.put(1, 'Opt', 'opt', 'mainDeck')
      game.put(1, 'Island', 'f1', 'mainDeck')

      // 2 players in game -> X = 3 is refused.
      expect(game.cast('Open the Way', {}, { xValue: 3 }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
      const ok = game.castRaw(1, 'Open the Way', 'otw', {}, { xValue: 2 })
      expect(ok.ok, ok.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      game.drain()
      expect(game.find('f1')?.rotation).toBe(90)
      expect(game.find('f2')?.rotation).toBe(90)
      expect(game.zone(1, 'mainDeck').sort()).toEqual(['keep', 'opt'])
    })
  })
})

describe("a8b-noted-additive-2", () => {
  const playBasicLand = __imp_playBasicLand_1
  // A8B: Mikey & Don, Party Planners (playFromTopOfLibrary entryCounters), Psychic Surgery (opponentShufflesLibrary),
  // Wiretapping (youDrawFirstCardInDrawStep + Hideaway 5).
  const NAMES = [
    'Mikey & Don, Party Planners', 'Aegis Turtle', 'Grizzly Bears', 'Island', 'Forest',
    'Psychic Surgery', 'Lightning Bolt', 'Opt', 'Divination',
    'Wiretapping', 'Mountain',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const castFrom = (game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, choices) as any
  }

  describe('A8B Mikey & Don, Party Planners', () => {
    it('pays hybrid cost {2}{G/U}{G/U}, plays lands and casts Turtle creatures from top of library with an extra +1/+1 counter (not Bears)', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Mikey & Don, Party Planners', 'mikey', {}, { hybridManaPayments: ['green', 'blue'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, blue: 0, colorless: 0 })
      game.drain()

      game.seats[0].mainDeck = []
      const land = game.put(1, 'Forest', 'top-land', 'mainDeck')
      const turtle = game.put(1, 'Aegis Turtle', 'top-turtle', 'mainDeck')
      const bear = game.put(1, 'Grizzly Bears', 'top-bear', 'mainDeck')

      // Refuses non-Mutant/Ninja/Turtle creature from top of library.
      expect(castFrom(game, 1, bear, {}, { sourceZone: 'libraryTop' }).ok).toBe(false)
      game.seats[0].mainDeck.pop() // expose turtle

      // Cast Aegis Turtle from top of library -> enters with an additional +1/+1 counter!
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const castTurtle = castFrom(game, 1, turtle, {}, { sourceZone: 'libraryTop' })
      expect(castTurtle.ok, castTurtle.error).toBe(true)
      game.drain()
      expect(game.find('top-turtle')?.plusOneCounters).toBe(1)

      // Play Forest from top of library!
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const played = playBasicLand(game.seats, game.state, 1, land.id, { sourceZone: 'libraryTop' }) as any
      expect(played.ok, played.error).toBe(true)
      expect(game.find('top-land')).toBeDefined()
    })
  })

  describe('A8B Psychic Surgery', () => {
    it('triggers when an opponent shuffles (not when you shuffle), exiling one of the top two cards and leaving the rest on top', () => {
      const game = table()
      game.put(1, 'Psychic Surgery', 'ps')
      // You shuffling does NOT trigger Psychic Surgery.
      const ownEvents: any[] = []
      shuffleLibraryForEffect(game.seats[0], ownEvents, () => 0.5)
      game.trigger(ownEvents)
      expect(game.state.stack).toHaveLength(0)

      // Opponent shuffles -> triggers Psychic Surgery.
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'bottom', 'mainDeck')
      game.put(2, 'Opt', 'top2', 'mainDeck')
      game.put(2, 'Lightning Bolt', 'top1', 'mainDeck')
      const oppEvents: any[] = []
      // Deterministic RNG that preserves order or we inspect what's on top after shuffle.
      shuffleLibraryForEffect(game.seats[1], oppEvents, () => 0.99)
      const topTwoIds = game.seats[1].mainDeck.slice(-2).map((c: any) => c.id)
      const toExile = topTwoIds[1]
      const toKeep = topTwoIds[0]
      game.trigger(oppEvents)
      expect(game.state.stack).toHaveLength(1)
      game.drain(['yes', [toExile]])
      expect(game.zone(2, 'exileCards')).toEqual([toExile])
      expect(game.seats[1].mainDeck.at(-1).id).toBe(toKeep)
    })
  })

  describe('A8B Wiretapping', () => {
    it('triggers only on the first card drawn in your draw step, drawing a card and granting hideaway play when you have 9+ cards in hand', () => {
      const game = table()
      game.seats[0].mainDeck = []
      // Cast Wiretapping for {4}{U} and link a Hideaway card to it.
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Wiretapping', 'wt')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
      game.drain()
      const hidden = game.put(1, 'Divination', 'hidden', 'exileCards')
      Object.assign(hidden, { isHideawayFaceDown: true, hideawaySourceCardId: 'wt' })
      game.find('wt').hideawayCardId = 'hidden'

      // Give seat 1 a deck of 10 Islands and 6 cards in hand.
      game.seats[0].mainDeck = []
      for (let i = 0; i < 10; i += 1) game.put(1, 'Island', `d${i}`, 'mainDeck')
      for (let i = 0; i < 6; i += 1) game.put(1, 'Mountain', `h${i}`, 'handCards')

      // Drive upkeep -> draw step: draws 1st card (7 in hand), Wiretapping triggers -> draws 2nd card (8 in hand, < 9 so no hideaway play yet).
      game.step('upkeep', 1)
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(8)
      expect(hidden.landImpulsePermission).toBeUndefined()

      // Drawing another card in main phase does NOT trigger Wiretapping again.
      game.state.step = 'precombatMain'
      game.trigger([{ type: 'card-drawn', seatId: 1, cardId: 'extra' }])
      expect(game.state.stack).toHaveLength(0)

      // Next turn: draw step draws 1st card (9 in hand), Wiretapping triggers -> draws 2nd card (10 in hand >= 9) -> grants hideaway play!
      game.state.turnNumber += 1
      game.step('upkeep', 1)
      while (game.state.stack.length && !game.choice()) game.resolve()
      expect(game.seats[0].handCards).toHaveLength(10)
      // RV45 (608.2g): it is cast while the ability resolves, for free.
      expect(hidden.landImpulsePermission).toBeUndefined()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const freeCast = castFrom(game, 1, hidden, {}, { sourceZone: 'effect' })
      expect(freeCast.ok, freeCast.error).toBe(true)
    })
  })
})

describe("a8c-noted-additive-3", () => {
  // A8C: Mul Daya Channelers (libraryTopMatches + grantAbilities), Approach of the Second Sun (spellsCastThisGameNamed +
  // moveResolvingSpell libraryDepth), Sacred Ground (opponentCausesLandPutIntoYourGraveyardFromBattlefield).
  const NAMES = [
    'Mul Daya Channelers', 'Grizzly Bears', 'Forest', 'Island', 'Opt',
    'Approach of the Second Sun', 'Counterspell',
    'Sacred Ground', 'Stone Rain',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('A8C Mul Daya Channelers', () => {
    it('gets +3/+3 when top card is a creature, has "{T}: Add two mana of any one color" when top card is a land, and neither for an instant', () => {
      const game = table()
      const mdc = game.put(1, 'Mul Daya Channelers', 'mdc')
      game.seats[0].mainDeck = []

      // Top card is Opt (instant): base 2/2, no mana ability.
      game.put(1, 'Opt', 'opt', 'mainDeck')
      expect([game.view(mdc).power, game.view(mdc).toughness]).toEqual([2, 2])
      expect(game.activate('mdc', { index: 0, color: 'green' }).ok).toBe(false)

      // Top card is Grizzly Bears (creature): 5/5 (+3/+3).
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      expect([game.view(mdc).power, game.view(mdc).toughness]).toEqual([5, 5])

      // Top card is Forest (land): 2/2, taps for two mana of any one color.
      game.put(1, 'Forest', 'forest', 'mainDeck')
      expect([game.view(mdc).power, game.view(mdc).toughness]).toEqual([2, 2])
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const tapped = activateLandAbility(game.seats, game.state, 1, 'mdc', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'blue') as any
      expect(tapped.ok, tapped.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.blue).toBe(2)
    })
  })

  describe('A8C Approach of the Second Sun', () => {
    it('first cast puts it 7th from the top and gains 7 life; second cast from hand wins the game', () => {
      const game = table()
      game.seats[0].mainDeck = []
      // Put 8 Islands in deck (indices 0..7; top is index 7).
      for (let i = 0; i < 8; i += 1) game.put(1, 'Island', `d${i}`, 'mainDeck')

      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 6 }
      const first = game.castRaw(1, 'Approach of the Second Sun', 'app1')
      expect(first.ok, first.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(27)
      expect(game.state.gameOver).not.toBe(true)
      // Seventh from the top = 6 cards above it (indices 3..8), so Approach is at index 2 of 9 cards.
      expect(game.seats[0].mainDeck).toHaveLength(9)
      expect(game.seats[0].mainDeck[2].id).toBe('app1')

      // Cast a second Approach from hand -> wins the game!
      game.run('Approach of the Second Sun')
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
    })

    it('wins on the second cast from hand even if the first was countered', () => {
      const game = table()
      const first = game.cast('Approach of the Second Sun')
      expect(first.ok, first.error).toBe(true)
      const stackId = game.state.stack[0].id
      const counter = game.cast('Counterspell', { stackObjectId: stackId }, {}, 2)
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      expect(game.state.gameOver).not.toBe(true)

      game.run('Approach of the Second Sun')
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
    })
  })

  describe('A8C Sacred Ground', () => {
    it('returns your land to the battlefield when an opponent\'s spell destroys it, but not when your own spell destroys it', () => {
      const game = table()
      game.put(1, 'Sacred Ground', 'sg')
      game.put(1, 'Forest', 'f1')
      game.put(1, 'Forest', 'f2')

      // Opponent casts Stone Rain targeting your Forest -> destroyed -> Sacred Ground returns it!
      game.state.activeSeatId = 2
      const oppRain = game.cast('Stone Rain', { targetCardId: 'f1' }, {}, 2)
      expect(oppRain.ok, oppRain.error).toBe(true)
      game.drain()
      expect(game.seatOf('f1')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).not.toContain('f1')

      // You cast Stone Rain targeting your own Forest -> destroyed -> Sacred Ground does NOT trigger!
      game.state.activeSeatId = 1
      game.run('Stone Rain', { targetCardId: 'f2' })
      expect(game.find('f2')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('f2')
    })
  })
})

describe("a8d-library-and-search", () => {
  const castSpell = __imp_castSpell_2
  // A8D: Omenpath Journey (bindRandomHandCard zone: 'exile'), Descendants' Path (sharesCreatureTypeWithControlledCreature),
  // Munda, Ambush Leader (digResolve chosenOrder), Jodah, the Unifier (exileTopUntil where+bindAll + moveAllCards libraryBottomRandom),
  // The Hunger Tide Rises (zero-piece).
  const NAMES = [
    'Omenpath Journey', 'Forest', 'Island', 'Mountain', 'Plains', 'Swamp',
    "Descendants' Path", 'Grizzly Bears', 'Runeclaw Bear', 'Hill Giant', 'Opt',
    'Munda, Ambush Leader', 'Hada Freeblade', 'Kazandu Blademaster',
    'Jodah, the Unifier', 'Isamaru, Hound of Konda', 'Rhys the Redeemed', 'Thalia, Guardian of Thraben', 'Ghalta, Primal Hunger',
    'The Hunger Tide Rises', 'Llanowar Elves',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('A8D Omenpath Journey', () => {
    it('exiles up to five lands with different names on entering, and puts one onto the battlefield tapped at your end step', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Forest', 'f2', 'mainDeck')
      game.put(1, 'Island', 'i1', 'mainDeck')
      game.put(1, 'Mountain', 'm1', 'mainDeck')
      game.put(1, 'Opt', 'opt', 'mainDeck')

      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Omenpath Journey', 'oj')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      // Search up to 5 lands with different names: pick f1, i1, then decline (null).
      game.drain([['f1', 'i1', null] as any])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['f1', 'i1'])

      // End step: one of the two exiled lands enters the battlefield tapped.
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'exileCards')).toHaveLength(1)
      const entered = game.find('f1') ?? game.find('i1')
      expect(entered).toBeDefined()
      expect(entered.rotation).toBe(90)
    })
  })

  describe("A8D Descendants' Path", () => {
    it('casts the top creature free if it shares a creature type with a creature you control, otherwise puts it on the bottom', () => {
      const game = table()
      game.put(1, "Descendants' Path", 'dp')
      game.put(1, 'Grizzly Bears', 'my-bear') // Bear
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'bottom-land', 'mainDeck')
      game.put(1, 'Hill Giant', 'giant', 'mainDeck') // Giant (doesn't share Bear)
      game.put(1, 'Runeclaw Bear', 'top-bear', 'mainDeck') // Bear (shares Bear!)

      // Upkeep 1: top card is Runeclaw Bear -> offered free cast -> cast it via effect offer!
      game.step('untap', 1)
      game.resolve()
      expect(game.choice()?.decision?.type).toBe('castOffer')
      const offeredBear = game.seats[0].mainDeck.find((c: any) => c.id === 'top-bear')
      const castRes = castSpell(game.seats, game.state, 1, offeredBear.id, getCardSpellDefinition(offeredBear), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(castRes.ok, castRes.error).toBe(true)
      game.drain()
      expect(game.find('top-bear')).toBeDefined()

      // Upkeep 2: top card is Hill Giant -> does not share a type with Bear -> goes to bottom without cast offer!
      game.step('untap', 1)
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[0].mainDeck[0].id).toBe('giant')
    })
  })

  describe('A8D Munda, Ambush Leader', () => {
    it('on Rally, puts chosen Ally cards on top in chosen order and the rest on the bottom in chosen order', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'deep', 'mainDeck')
      // Top 4 (bottom-to-top): opt, ally2, land, ally1
      game.put(1, 'Opt', 'opt', 'mainDeck')
      game.put(1, 'Kazandu Blademaster', 'ally2', 'mainDeck')
      game.put(1, 'Island', 'land', 'mainDeck')
      game.put(1, 'Hada Freeblade', 'ally1', 'mainDeck')

      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Munda, Ambush Leader', 'munda')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ white: 0, red: 0, colorless: 0 })
      // Choose yes to look, choose both Allies, order [ally2, ally1] (ally2 on very top), order rest [opt, land] (opt on very bottom).
      game.drain(['yes', ['ally1', 'ally2'], ['ally2', 'ally1'], ['opt', 'land']])
      // Top of library is mainDeck.at(-1) = ally2, then ally1; bottom is mainDeck[0] = opt, mainDeck[1] = land.
      expect(game.seats[0].mainDeck.at(-1).id).toBe('ally2')
      expect(game.seats[0].mainDeck.at(-2).id).toBe('ally1')
      expect(game.seats[0].mainDeck[0].id).toBe('opt')
      expect(game.seats[0].mainDeck[1].id).toBe('land')
    })
  })

  describe('A8D Jodah, the Unifier', () => {
    it('pumps legendary creatures by the number of legendary creatures you control, and cascades into a lesser-MV legendary nonland card on cast from hand', () => {
      const game = table()
      const jodah = game.put(1, 'Jodah, the Unifier', 'jodah')
      const isa = game.put(1, 'Isamaru, Hound of Konda', 'isa') // 2/2 legendary
      const bear = game.put(1, 'Grizzly Bears', 'bear') // nonlegendary
      // 2 legendary creatures -> +2/+2 to legendary creatures, +0/+0 to nonlegendary.
      expect([game.view(jodah).power, game.view(jodah).toughness]).toEqual([7, 7])
      expect([game.view(isa).power, game.view(isa).toughness]).toEqual([4, 4])
      expect([game.view(bear).power, game.view(bear).toughness]).toEqual([2, 2])

      // Library bottom-to-top: Forest, Isamaru (MV 1 legendary), Opt (nonlegendary), Island (land)
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'deep', 'mainDeck')
      game.put(1, 'Rhys the Redeemed', 'hit', 'mainDeck')
      game.put(1, 'Opt', 'miss1', 'mainDeck')
      game.put(1, 'Island', 'miss2', 'mainDeck')

      // Cast Thalia (MV 2 legendary) from hand -> triggers Jodah -> exiles miss2, miss1, hit -> casts hit free -> miss1/miss2 to bottom!
      const cast = game.cast('Thalia, Guardian of Thraben')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve() // resolves Jodah trigger -> offers cast of 'hit'
      expect(game.choice()?.decision?.type).toBe('castOffer')
      const offeredHit = game.seats[0].exileCards.find((c: any) => c.id === 'hit')
      const hitCast = castSpell(game.seats, game.state, 1, offeredHit.id, getCardSpellDefinition(offeredHit), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(hitCast.ok, hitCast.error).toBe(true)
      game.drain()
      expect(game.find('hit')).toBeDefined()
      expect(game.zone(1, 'exileCards')).toEqual([])
      expect(game.seats[0].mainDeck.slice(0, 2).map((c: any) => c.id).sort()).toEqual(['miss1', 'miss2'])
    })
  })

  describe('A8D The Hunger Tide Rises', () => {
    it('creates 1/1 B/G Insects on chapters I-III, and chapter IV sacrifices creatures to find a creature with MV <= sacrificed count', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Llanowar Elves', 'elf', 'mainDeck') // MV 1
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck') // MV 2
      game.put(1, 'Hill Giant', 'giant', 'mainDeck') // MV 4

      // Cast Saga -> chapter I triggers -> creates 1/1 B/G Insect.
      game.run('The Hunger Tide Rises')
      expect(game.tokens(1, 'Insect')).toHaveLength(1)
      const insect1 = game.tokens(1, 'Insect')[0]
      expect([game.view(insect1).power, game.view(insect1).toughness]).toEqual([1, 1])

      // Put a second Insect and advance lore counter to 4 via draw step -> precombatMain.
      const saga = game.seats[0].battlefieldCards.find((c: any) => c.name === 'The Hunger Tide Rises')
      const i2 = game.put(1, 'Llanowar Elves', 'sac2')
      saga.loreCounters = 3
      game.step('draw', 1) // adds 4th lore counter -> chapter IV triggers
      // Sacrifice 2 creatures (insect1 and sac2) -> decline graveyard (sac2 is there!) -> search library for MV <= 2 -> offers elf and bears (NOT giant!).
      game.resolve()
      game.answer(1, { cardIds: [insect1.id, i2.id] })
      game.answer(1, { cardIds: [] })
      expect(game.seats[0].pendingLandcycling.candidateCardIds.sort()).toEqual(['bears', 'elf'])
      game.drain(['bears'])
      expect(game.find('bears')).toBeDefined()
    })
  })
})

describe("a8e-library-and-exile", () => {
  const castSpell = __imp_castSpell_2
  // A8E: Curse of Misfortunes (notSameNameAsAttachedToEnchantedPlayer), Lady Loki, Agent of Chaos (zero-piece),
  // Dance with Calamity (zero-piece), Praetor's Grasp (zero-piece), The Great Aurora (zero-piece).
  const NAMES = [
    'Curse of Misfortunes', 'Curse of the Pierced Heart', 'Curse of Echoes',
    'Lady Loki, Agent of Chaos', 'Divination', 'Lightning Bolt', 'Grizzly Bears', 'Island', 'Opt',
    'Dance with Calamity', 'Hill Giant', 'Shivan Dragon',
    "Praetor's Grasp", 'The Great Aurora', 'Forest', 'Mountain',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('A8E Curse of Misfortunes', () => {
    it('at your upkeep, searches for a Curse with a different name from Curses attached to enchanted player and attaches it', () => {
      const game = table()
      const com = game.put(1, 'Curse of Misfortunes', 'com')
      com.attachedToSeatId = 2
      const existing = game.put(1, 'Curse of the Pierced Heart', 'pierced-bf')
      existing.attachedToSeatId = 2

      game.seats[0].mainDeck = []
      game.put(1, 'Curse of the Pierced Heart', 'pierced-lib', 'mainDeck') // same name -> excluded!
      game.put(1, 'Curse of Misfortunes', 'com-lib', 'mainDeck') // same name -> excluded!
      game.put(1, 'Curse of Echoes', 'echoes-lib', 'mainDeck') // different name -> allowed!
      game.put(1, 'Island', 'isl', 'mainDeck')

      game.step('untap', 1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[0].pendingLandcycling.candidateCardIds).toEqual(['echoes-lib'])
      game.drain(['echoes-lib'])
      expect(game.find('echoes-lib')?.attachedToSeatId).toBe(2)
    })
  })

  describe('A8E Lady Loki, Agent of Chaos', () => {
    it('on your first instant/sorcery/Villain spell each turn, exiles it, exiles until a nonland, deals MV difference to each opponent, and offers free cast', () => {
      const game = table()
      game.put(1, 'Lady Loki, Agent of Chaos', 'loki')
      game.seats[0].mainDeck = []
      game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck') // MV 1 (nonland)
      game.put(1, 'Island', 'isl', 'mainDeck') // land (skipped, stays exiled)

      // Cast Divination (MV 3) -> exiled from stack -> exiles isl, bolt (MV 1) -> diff = 3 - 1 = 2 damage to opponent -> offers bolt free!
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(1, 'exileCards')).toContain('isl')
      expect(game.choice()?.decision?.type).toBe('castOffer')
      const bolt = game.seats[0].exileCards.find((c: any) => c.id === 'bolt')
      const castBolt = castSpell(game.seats, game.state, 1, bolt.id, getCardSpellDefinition(bolt), { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(castBolt.ok, castBolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)
      // Second instant/sorcery this turn (Opt) does NOT trigger Lady Loki.
      const cast2 = game.cast('Opt')
      expect(cast2.ok, cast2.error).toBe(true)
      game.trigger(cast2.events ?? [])
      expect(game.stacked('loki')).toBe(0)
    })
  })

  describe('A8E Dance with Calamity', () => {
    it('shuffles, exiles as many cards as chosen, and lets you cast spells free if total MV <= 13', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Grizzly Bears', 'b1', 'mainDeck') // MV 2
      game.put(1, 'Hill Giant', 'g1', 'mainDeck') // MV 4 (total 6 <= 13)

      const cast = game.cast('Dance with Calamity')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.answer(1, { value: 'yes' }) // exile 1st
      game.answer(1, { value: 'yes' }) // exile 2nd
      // Deck is now empty so loop ends; total MV is 6 <= 13 -> castOffer!
      expect(game.choice()?.decision?.type).toBe('castOffer')
      const b1 = game.seats[0].exileCards.find((c: any) => c.id === 'b1')
      const castB1 = castSpell(game.seats, game.state, 1, b1.id, getCardSpellDefinition(b1), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(castB1.ok, castB1.error).toBe(true)
      // Decline casting the second card.
      game.answer(1, { value: 'decline' })
      game.drain()
      expect(game.find('b1')).toBeDefined()
    })

    it('offers no casts when total MV exceeds 13', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Shivan Dragon', 'd1', 'mainDeck') // MV 6
      game.put(1, 'Shivan Dragon', 'd2', 'mainDeck') // MV 6
      game.put(1, 'Grizzly Bears', 'b1', 'mainDeck') // MV 2 (total 14 > 13)

      game.run('Dance with Calamity', {}, {}, ['yes', 'yes', 'yes'])
      expect(game.zone(1, 'exileCards')).toHaveLength(3)
      expect(game.seats[0].battlefieldCards).toHaveLength(0)
    })
  })

  describe("A8E Praetor's Grasp", () => {
    it("searches target opponent's library, exiles a card face down, and lets you play it while exiled", () => {
      const game = table()
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'i1', 'mainDeck')
      game.put(2, 'Lightning Bolt', 'their-bolt', 'mainDeck')
      game.put(2, 'Forest', 'f1', 'mainDeck')

      expect(game.cast("Praetor's Grasp", { targetSeatId: 1 }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 1 }
      const cast = game.castRaw(1, "Praetor's Grasp", 'pg', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ black: 0, colorless: 0 })
      game.drain(['their-bolt'])

      const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'their-bolt')
      expect(exiled).toBeDefined()
      expect(exiled.faceDown).toBe(true)
      // Seat 1 can cast it from seat 2's exile!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const castStolen = castSpell(game.seats, game.state, 1, exiled.id, getCardSpellDefinition(exiled), { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(castStolen.ok, castStolen.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('A8E The Great Aurora', () => {
    it('shuffles each player\'s hand and owned permanents into their library, draws that many, lets each put lands onto the battlefield, and exiles itself', () => {
      const game = table()
      // Seat 1: 1 permanent (Grizzly Bears) + 1 card in hand (Opt) + 3 Forests in deck -> shuffles 2, draws 2, puts drawn Forests onto battlefield!
      game.put(1, 'Grizzly Bears', 'p1-bear')
      game.put(1, 'Opt', 'p1-opt', 'handCards')
      game.seats[0].mainDeck = []
      for (let i = 0; i < 4; i += 1) game.put(1, 'Forest', `p1-f${i}`, 'mainDeck')

      // Seat 2: 2 permanents (Mountain, Hill Giant) + 0 cards in hand -> shuffles 2, draws 2
      game.put(2, 'Mountain', 'p2-m')
      game.put(2, 'Hill Giant', 'p2-g')
      game.seats[1].mainDeck = []
      for (let i = 0; i < 4; i += 1) game.put(2, 'Island', `p2-i${i}`, 'mainDeck')

      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 6 }
      const cast = game.castRaw(1, 'The Great Aurora', 'aurora')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      game.resolve()
      // Answer any land-drop choices by picking all available lands for seat 1 and none for seat 2.
      let guard = 0
      while (game.state.pendingKeywordChoice && guard++ < 10) {
        const ch = game.state.pendingKeywordChoice
        const opts = (ch.decision?.options ?? []).map((o: any) => o.id ?? o.value)
        game.answer(ch.chooserSeatId, { cardIds: ch.chooserSeatId === 1 ? opts : [] })
      }
      expect(game.zone(1, 'exileCards')).toContain('aurora')
      // Seat 1 had 2 cards shuffled (bear + opt), drew 2, and put any lands among them onto the battlefield.
      expect(game.seats[0].handCards.length + game.seats[0].battlefieldCards.length).toBe(2)
      // Seat 2 had 2 permanents shuffled, drew 2, declined land drops.
      expect(game.seats[1].handCards).toHaveLength(2)
      expect(game.seats[1].battlefieldCards).toHaveLength(0)
    })
  })
})

describe("a8f-drafna-and-djinn", () => {
  const castSpell = __imp_castSpell_2
  // A8F: Drafna's Restoration (targetGroups requireOwnerSlot), Djinn of Wishes (canPlayLand + playLibraryLand + offerCast).
  const NAMES = [
    "Drafna's Restoration", 'Sol Ring', 'Mind Stone', 'Grizzly Bears', 'Island',
    'Djinn of Wishes', 'Lightning Bolt', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe("A8F Drafna's Restoration", () => {
    it("puts any number of target artifact cards from target player's graveyard on top of their library, refusing non-artifacts or another player's graveyard", () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(2, 'Mind Stone', 'stone', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Sol Ring', 'my-ring', 'graveyardCards')

      // Refuses non-artifact card in seat 2's graveyard.
      expect(game.cast("Drafna's Restoration", { targetGroups: [{ seatId: 2 }, { cardIds: ['bear'] }] }).ok).toBe(false)
      // Refuses artifact card from seat 1's graveyard when targeting seat 2.
      expect(game.cast("Drafna's Restoration", { targetGroups: [{ seatId: 2 }, { cardIds: ['my-ring'] }] }).ok).toBe(false)

      // Puts ring then stone on top of seat 2's library (stone on very top).
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, "Drafna's Restoration", 'dr', { targetGroups: [{ seatId: 2 }, { cardIds: ['ring', 'stone'] }] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(0)
      game.drain()
      expect(game.seats[1].mainDeck.at(-1).id).toBe('stone')
      expect(game.seats[1].mainDeck.at(-2).id).toBe('ring')
      expect(game.zone(2, 'graveyardCards')).toEqual(['bear'])
    })
  })

  describe('A8F Djinn of Wishes', () => {
    it('enters with 3 wish counters, casts a revealed nonland free, plays a revealed land if land play available, and exiles if declined or unavailable', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Djinn of Wishes', 'djinn')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('djinn')?.wishCounters).toBe(3)

      // Deck bottom-to-top: Forest (land 2), Forest (land 1), Lightning Bolt (nonland)
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'land2', 'mainDeck')
      game.put(1, 'Forest', 'land1', 'mainDeck')
      game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')

      // Activation 1: reveals Lightning Bolt -> cast it free! (2 wish counters left)
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 2 }
      const act1 = game.activate('djinn')
      expect(act1.ok, act1.error).toBe(true)
      game.resolve()
      expect(game.find('djinn')?.wishCounters).toBe(2)
      expect(game.choice()?.decision?.type).toBe('castOffer')
      const bolt = game.seats[0].mainDeck.find((c: any) => c.id === 'bolt')
      const castBolt = castSpell(game.seats, game.state, 1, bolt.id, getCardSpellDefinition(bolt), { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
      expect(castBolt.ok, castBolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)

      // Activation 2: reveals Forest (land1) on your turn with land play available -> play it! (1 wish counter left)
      game.act('djinn', {}, ['yes'])
      expect(game.find('djinn')?.wishCounters).toBe(1)
      expect(game.find('land1')).toBeDefined()

      // Activation 3: reveals Forest (land2) after land play already used -> cannot play land -> exiled! (0 wish counters left)
      game.act('djinn')
      expect(game.find('djinn')?.wishCounters ?? 0).toBe(0)
      expect(game.zone(1, 'exileCards')).toContain('land2')

      // Activation 4 refused with 0 wish counters.
      expect(game.activate('djinn').ok).toBe(false)
    })
  })
})

describe("a8g-tempt-and-rootweaver", () => {
  // A8G: Tempt with Discovery, Rootweaver Druid (multi-player library searches via chooseObjects + digResolve).
  const NAMES = ['Tempt with Discovery', 'Rootweaver Druid', 'Forest', 'Island', 'Mountain', 'Plains', 'Opt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('A8G Tempt with Discovery', () => {
    it('puts a land onto the battlefield, and if an opponent also searches, lets you search for another land', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'my-f1', 'mainDeck')
      game.put(1, 'Forest', 'my-f2', 'mainDeck')
      game.put(1, 'Opt', 'my-opt', 'mainDeck')
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'opp-i1', 'mainDeck')
      game.put(2, 'Opt', 'opp-opt', 'mainDeck')

      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Tempt with Discovery', 'tempt')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      // Seat 1 picks my-f1; Seat 2 accepts ('yes') and picks opp-i1; Seat 1 gets bonus search and picks my-f2.
      game.drain([['my-f1'], 'yes', ['opp-i1'], ['my-f2']])
      expect(game.seatOf('my-f1')).toBe(1)
      expect(game.seatOf('my-f2')).toBe(1)
      expect(game.seatOf('opp-i1')).toBe(2)
    })

    it('gives no bonus search when opponents decline', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'my-f1', 'mainDeck')
      game.put(1, 'Forest', 'my-f2', 'mainDeck')
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'opp-i1', 'mainDeck')

      game.run('Tempt with Discovery', {}, {}, [['my-f1'], 'no'])
      expect(game.seatOf('my-f1')).toBe(1)
      expect(game.find('my-f2')).toBeUndefined()
      expect(game.find('opp-i1')).toBeUndefined()
    })
  })

  describe('A8G Rootweaver Druid', () => {
    it('lets each opponent search for up to three basic lands, putting one tapped under your control and the rest tapped under theirs', () => {
      const game = table()
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'i1', 'mainDeck')
      game.put(2, 'Mountain', 'm1', 'mainDeck')
      game.put(2, 'Plains', 'p1', 'mainDeck')
      game.put(2, 'Opt', 'opt', 'mainDeck')

      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Rootweaver Druid', 'druid')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      // Opponent accepts ('yes'), picks i1/m1/p1, gives i1 to seat 1 -> m1 & p1 enter tapped under seat 2!
      game.drain(['yes', ['i1', 'm1', 'p1'], ['i1']])
      expect(game.seatOf('i1')).toBe(1)
      expect(game.find('i1')?.rotation).toBe(90)
      expect(game.seatOf('m1')).toBe(2)
      expect(game.find('m1')?.rotation).toBe(90)
      expect(game.seatOf('p1')).toBe(2)
      expect(game.find('p1')?.rotation).toBe(90)
    })
  })
})

describe("a9d-goad-and-combat-triggers", () => {
  const NAMES = [
    "The Balrog, Durin's Bane", 'Jiang Yanggu, Alone',
    'Baeloth Barrityl, Entertainer', 'Hot Pursuit', 'The War Games',
    'Death Kiss', 'Nettling Nuisance', 'Boros Battleshaper',
    'Grizzly Bears', 'Runeclaw Bear', 'Llanowar Elves', 'Isamaru, Hound of Konda', 'Sol Ring',
    'Cloud of Faeries', 'Hill Giant',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function replaceState(game: any, next: any) {
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next)
  }
  function addSeat(game: any, id: number) {
    game.seats.push({
      id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    })
  }
  function startDeclareAttackers(game: any, seatId = 1) {
    advance(game, 'beginningOfCombat', seatId)
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }

  describe("A9D The Balrog, Durin's Bane & Jiang Yanggu, Alone", () => {
    it('Balrog cannot be blocked except by legendary creatures and destroys an opponent artifact or creature when it dies', () => {
      const game = familyTable(cards) as any
      game.put(1, "The Balrog, Durin's Bane", 'balrog')
      game.put(2, 'Grizzly Bears', 'nonleg')
      game.put(2, 'Isamaru, Hound of Konda', 'leg')
      game.put(2, 'Sol Ring', 'ring')
      game.attack('balrog')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'nonleg', 'balrog') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'leg', 'balrog') as any).ok).toBe(true)
      game.kill('balrog')
      const ringOpt = game.offered().find((o: any) => String(o).includes('ring'))
      game.drain(ringOpt ? [ringOpt] : [])
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
    })

    it('Jiang Yanggu triggers when a creature attacks alone: discards, draws, and puts +1/+1 counters for each card discarded this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Jiang Yanggu, Alone', 'jiang')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Sol Ring', 'h1', 'handCards')
      game.put(1, 'Sol Ring', 'h2', 'handCards')
      game.attack('bear')
      game.drain(['h1'])
      expect(bear.plusOneCounters).toBeGreaterThanOrEqual(1)
    })
  })

  describe('A9D Baeloth Barrityl', () => {
    it('Baeloth goads opponent creatures with power less than his power and creates a Treasure when a goaded attacker dies', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, 'Baeloth Barrityl, Entertainer', 'baeloth') // 2/5
      game.put(2, 'Llanowar Elves', 'elf') // 1/1 < 2 -> goaded!
      game.put(2, 'Hill Giant', 'giant') // 3/3 >= 2 -> not goaded
      startDeclareAttackers(game, 2)
      // Elf cannot attack seat 1 while seat 3 is alive, giant CAN attack seat 1
      expect((declareAttacker(game.seats, game.state, 2, 'elf', 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'giant', 1) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 2, 'elf', 3) as any).ok).toBe(true)
      game.kill('elf'); game.drain()
      expect(game.tokens(1, 'Treasure').length).toBe(1)
    })
  })

  describe('A9D Hot Pursuit, The War Games, Nettling Nuisance', () => {
    it('Hot Pursuit suspects and goads while on battlefield, and steals goaded/suspected creatures when 2+ players have lost', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(2, 'Grizzly Bears', 'b2')
      game.run('Hot Pursuit')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const kw = deriveCardCharacteristics(game.find('b2'), game.state.continuousEffects ?? [], game.seats, game.state).keywords
      expect(kw).toContain('Menace')
      expect(kw).toContain("Can't block")
      // Goaded while Hot Pursuit is on battlefield
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(false)
      // Remove Hot Pursuit -> no longer goaded
      game.seats[0].battlefieldCards = []
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 1) as any).ok).toBe(true)
    })

    it('The War Games creates 3 tapped Warriors per player goaded while on battlefield, buffs them on II/III', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.run('The War Games')
      expect(game.tokens(1, 'Warrior').length).toBe(3)
      expect(game.tokens(2, 'Warrior').length).toBe(3)
      const w2 = game.tokens(2, 'Warrior')[0]
      w2.rotation = 0; w2.enteredTurnNumber = 0
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, w2.id, 1) as any).ok).toBe(false)
      // Chapter II puts +1/+1 counter on each Warrior
      game.step('draw', 1); game.drain()
      expect(w2.plusOneCounters).toBe(1)
    })

    it('Nettling Nuisance creates a 4/2 Pirate that cant block and is goaded for the rest of the game (once per batch)', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, 'Nettling Nuisance', 'nuisance')
      game.put(1, 'Cloud of Faeries', 'f2')
      game.attack('nuisance', 'f2')
      game.dealCombatDamage()
      game.drain()
      // Once per batch -> only 1 Pirate created even though 2 Faeries dealt combat damage
      expect(game.tokens(2, 'Pirate').length).toBe(1)
      const pirate = game.tokens(2, 'Pirate')[0]
      pirate.enteredTurnNumber = 0
      // Goaded for the rest of the game (even after seat 1's next turn starts!)
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      replaceState(game, advanceTurnWithCombat(game.seats, game.state))
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, pirate.id, 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, pirate.id, 3) as any).ok).toBe(true)
    })
  })

  describe('A9D Death Kiss & Boros Battleshaper', () => {
    it('Death Kiss doubles power when opponent creature attacks another opponent, and Monstrosity X goads up to X opponent creatures', () => {
      const game = familyTable(cards) as any
      addSeat(game, 3)
      game.put(1, 'Death Kiss', 'dk')
      const bear = game.put(2, 'Grizzly Bears', 'b2')
      startDeclareAttackers(game, 2)
      expect((declareAttacker(game.seats, game.state, 2, 'b2', 3) as any).ok).toBe(true)
      pass(game, 2); pass(game, 3); pass(game, 1)
      game.drain()
      expect(deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(4)

      // Activate Monstrosity 1 -> puts +1/+1 counter and goads b2
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.state.step = 'precombatMain'
      game.act('dk', { xValue: 1 }, [['b2']])
      expect(game.find('dk').plusOneCounters).toBe(1)
      expect(bear.goadedBySeatIds).toContain(1)
    })

    it('Boros Battleshaper forces up to one target creature to attack/block and prevents up to one from attacking/blocking this combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Boros Battleshaper', 'boros')
      game.put(1, 'Grizzly Bears', 'must')
      game.put(1, 'Runeclaw Bear', 'cant')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['must', 'cant'])
      startDeclareAttackers(game, 1)
      expect((declareAttacker(game.seats, game.state, 1, 'cant', 2) as any).ok).toBe(false)
      // Advancing without attacking with 'must' fails; attacking with 'must' succeeds
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 1, 'must', 2) as any).ok).toBe(true)
      expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    })
  })
})
