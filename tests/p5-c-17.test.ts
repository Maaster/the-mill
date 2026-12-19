// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c13b-authored-quantities", () => {
  // C13B: authored spells and permanents whose blocker was a quantity or a condition on a count.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Galvanic Blast', 'Mirran Mettle', 'Tragic Fall', 'Roiling Terrain', 'Cerebral Vortex',
      'Jaddi Lifestrider', 'Jaws of Defeat', 'Book Devourer', 'Radioactive Man', 'Viseling', "Wolfcaller's Howl", 'Johtull Wurm',
      'Freelance Muscle', 'Cephalid Vandal', 'Dreamborn Muse', 'Dark Suspicions', 'Bulwark', 'Priest of the Blessed Graf', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island',
      'Bonesplitter', 'Pacifism', 'Sol Ring', 'Craw Wurm', 'Wall of Wood', 'Serra Angel'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const view = (game: any, id: string, seat = 1) => {
    const card = game.seats[seat - 1].battlefieldCards.find((item: any) => item.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state) as any
  }
  const addArtifacts = (count: number) => (copy: any, seats: any[]) => {
    for (let index = 0; index < count; index += 1) seats[0].battlefieldCards.push(copy('Sol Ring', `extra-ring-${index}`, 1))
  }

  describe('C13B spells', () => {
    it('Galvanic Blast deals 2 damage, or 4 with metalcraft', () => {
      // The table gives each seat one Sol Ring; two more artifacts make three.
      for (const [extra, damage] of [[0, 2], [1, 2], [2, 4]] as const) {
        const game = table(addArtifacts(extra))
        expect(game.cast('Galvanic Blast', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal, `artifacts ${extra + 1}`).toBe(20 - damage)
      }
    })

    it('Mirran Mettle gives +2/+2, or +4/+4 with metalcraft', () => {
      for (const [extra, bonus] of [[0, 2], [2, 4]] as const) {
        const game = table(addArtifacts(extra))
        expect(game.cast('Mirran Mettle', { targetCardId: 'bears-1' }).ok).toBe(true)
        game.resolve()
        expect(Number(view(game, 'bears-1').power)).toBe(2 + bonus)
        expect(Number(view(game, 'bears-1').toughness)).toBe(2 + bonus)
      }
    })

    it('Tragic Fall gives -3/-3, or -13/-13 with no cards in hand', () => {
      for (const [hand, survives] of [[1, true], [0, false]] as const) {
        const game = table((copy, seats) => {
          seats[1].battlefieldCards.push(copy('Craw Wurm', 'wurm-2', 2))
          for (let index = 0; index < hand; index += 1) seats[0].handCards.push(copy('Island', `hand-${index}`, 1))
        })
        expect(game.cast('Tragic Fall', { targetCardId: 'wurm-2' }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2).includes('wurm-2'), `hand ${hand}`).toBe(survives)
        if (survives) expect(Number(view(game, 'wurm-2', 2).power)).toBe(3)
      }
    })

    it('Roiling Terrain destroys a land and deals damage equal to the land cards in that player\'s graveyard', () => {
      for (const extra of [0, 2]) {
        const game = table((copy, seats) => { for (let index = 0; index < extra; index += 1) seats[1].graveyardCards.push(copy('Forest', `dead-land-${index}`, 2)) })
        // The graveyard holds an Island already; the destroyed Forest joins it.
        expect(game.cast('Roiling Terrain', { targetCardId: 'forest-2' }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2)).not.toContain('forest-2')
        expect(game.seats[1].lifeTotal).toBe(20 - (2 + extra))
      }
      expect(table().cast('Roiling Terrain', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Cerebral Vortex deals damage equal to the cards the player has drawn this turn', () => {
      const game = table()
      game.seats[1].mainDeck.push(...Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `more-${index}` })))
      expect(game.cast('Cerebral Vortex', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[1].handCards.length).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(18)
      // A second one in the same turn: four cards drawn this turn.
      expect(game.cast('Cerebral Vortex', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[1].handCards.length).toBe(4)
      expect(game.seats[1].lifeTotal).toBe(14)
    })
  })

  describe('C13B permanents', () => {
    const settle = (game: any, answers: any[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const next = queue.shift()
          const first = (choice.decision?.options ?? [])[0]
          game.answer(choice.chooserSeatId, next ?? (choice.decision?.type === 'chooseObjects' ? { cardIds: [] } : { value: String(first?.value) }))
        } else game.resolve()
      }
    }
    const load = (extra: string[]) => loadCommanderCardMap([...extra, 'Grizzly Bears', 'Island', 'Craw Wurm', 'Wall of Wood', 'Serra Angel'])

    it('Jaddi Lifestrider gains 2 life for each untapped creature tapped this way', async () => {
      const map = await load(['Jaddi Lifestrider'])
      for (const [tapIds, gain] of [[['a', 'b'], 4], [['a'], 2], [[], 0]] as const) {
        const game = makeTable(map)
        game.put(1, 'Grizzly Bears', 'a')
        game.put(1, 'Grizzly Bears', 'b')
        game.put(1, 'Grizzly Bears', 'c').rotation = 90
        expect(game.cast(1, 'Jaddi Lifestrider', 'strider').ok).toBe(true)
        settle(game, [{ cardIds: [...tapIds] }])
        expect(game.seats[0].lifeTotal).toBe(20 + gain)
        for (const id of tapIds) expect(game.onBattlefield(1, id).rotation).toBe(90)
      }
    })

    it('Jaws of Defeat drains the difference between the creature\'s power and toughness', async () => {
      const map = await load(['Jaws of Defeat'])
      for (const [name, loss] of [['Craw Wurm', 2], ['Wall of Wood', 3], ['Grizzly Bears', 0], ['Serra Angel', 0]] as const) {
        const game = makeTable(map)
        game.put(1, 'Jaws of Defeat', 'jaws')
        expect(game.cast(1, name, 'creature').ok).toBe(true)
        game.resolve()
        if (loss > 0) {
          expect(game.state.stack.length).toBe(1)
          settle(game, [{ value: '2' }])
        }
        expect(game.seats[1].lifeTotal, name).toBe(20 - loss)
      }
    })

    it('Book Devourer may discard its controller hand and draw that many on combat damage to a player', async () => {
      const map = await load(['Book Devourer'])
      const game = makeTable(map)
      game.put(1, 'Book Devourer', 'devourer')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `hand-${index}`, 'handCards')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'devourer', sourceSeatId: 1, targetSeatId: 2, amount: 4, combatDamage: true }])
      settle(game, [{ value: 'yes' }])
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.ids(game.seats[0].handCards)).not.toContain('hand-0')
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['hand-0', 'hand-1', 'hand-2']))
      // Declining keeps the hand; damage to a creature doesn't trigger it.
      const other = makeTable(map)
      other.put(1, 'Book Devourer', 'devourer')
      other.put(1, 'Island', 'hand-0', 'handCards')
      other.trigger([{ type: 'damage-dealt', sourceCardId: 'devourer', sourceSeatId: 1, targetCardId: 'x', amount: 4, combatDamage: true }])
      expect(other.state.stack.length).toBe(0)
      other.trigger([{ type: 'damage-dealt', sourceCardId: 'devourer', sourceSeatId: 1, targetSeatId: 2, amount: 4, combatDamage: true }])
      settle(other, [{ value: 'no' }])
      expect(other.ids(other.seats[0].handCards)).toEqual(['hand-0'])
    })

    it('Radioactive Man makes the damaged player lose half their life, rounded up', async () => {
      const map = await load(['Radioactive Man'])
      for (const [life, after] of [[20, 10], [9, 4], [1, 0]] as const) {
        const game = makeTable(map)
        game.put(1, 'Radioactive Man', 'man')
        game.seats[1].lifeTotal = life
        game.trigger([{ type: 'damage-dealt', sourceCardId: 'man', sourceSeatId: 1, targetSeatId: 2, amount: 5, combatDamage: true }])
        settle(game)
        expect(game.seats[1].lifeTotal, `life ${life}`).toBe(after)
      }
    })

    it('Viseling deals damage equal to the cards in an opponent hand minus 4 at their upkeep only', async () => {
      const map = await load(['Viseling'])
      for (const [hand, damage] of [[6, 2], [4, 0], [2, 0]] as const) {
        const game = makeTable(map)
        game.put(1, 'Viseling', 'viseling')
        for (let index = 0; index < hand; index += 1) game.put(2, 'Island', `hand-${index}`, 'handCards')
        game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
        settle(game)
        expect(game.seats[1].lifeTotal, `hand ${hand}`).toBe(20 - damage)
      }
      const own = makeTable(map)
      own.put(1, 'Viseling', 'viseling')
      for (let index = 0; index < 6; index += 1) own.put(1, 'Island', `hand-${index}`, 'handCards')
      own.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      expect(own.state.stack.length).toBe(0)
    })

    it("Wolfcaller's Howl makes a Wolf for each opponent with four or more cards in hand", async () => {
      const map = await load(["Wolfcaller's Howl"])
      for (const [hand, wolves] of [[4, 1], [3, 0], [7, 1]] as const) {
        const game = makeTable(map)
        game.put(1, "Wolfcaller's Howl", 'howl')
        for (let index = 0; index < hand; index += 1) game.put(2, 'Island', `hand-${index}`, 'handCards')
        game.trigger([{ type: 'upkeep-begins', cardId: 'howl', seatId: 1 }])
        settle(game)
        expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).length, `hand ${hand}`).toBe(wolves)
      }
    })

    it('Johtull Wurm gets -2/-1 for each blocker beyond the first', async () => {
      const map = await load(['Johtull Wurm'])
      for (const [blockers, shrink] of [[1, 0], [2, 1], [3, 2]] as const) {
        const game = makeTable(map)
        game.put(1, 'Johtull Wurm', 'wurm')
        const ids = Array.from({ length: blockers }, (_, index) => `blocker-${index}`)
        for (const id of ids) game.put(2, 'Grizzly Bears', id)
        game.state.blockers = ids.map((id) => ({ cardId: id, attackerId: 'wurm' }))
        game.trigger([{ type: 'creature-becomes-blocked', cardId: 'wurm', seatId: 1, defenderSeatId: 2, targetSeatId: 2, blockerCount: blockers }])
        settle(game)
        expect(Number(game.view(game.onBattlefield(1, 'wurm')).power), `blockers ${blockers}`).toBe(6 - 2 * shrink)
        expect(Number(game.view(game.onBattlefield(1, 'wurm')).toughness), `blockers ${blockers}`).toBe(6 - shrink)
      }
    })

    it('Freelance Muscle gets +X/+X for the greatest power or toughness among your other creatures', async () => {
      const map = await load(['Freelance Muscle'])
      for (const [others, bonus] of [[[], 0], [['Grizzly Bears'], 2], [['Wall of Wood', 'Grizzly Bears'], 3], [['Craw Wurm'], 6]] as const) {
        for (const type of ['creature-attacks', 'creature-blocks']) {
          const game = makeTable(map)
          game.put(1, 'Freelance Muscle', 'muscle')
          others.forEach((name, index) => game.put(1, name, `other-${index}`))
          game.put(2, 'Serra Angel', 'their-angel')
          game.trigger([{ type, cardId: 'muscle', seatId: 1, defenderSeatId: 2, targetSeatId: 2, targetCardId: 'their-angel' }])
          settle(game)
          expect(Number(game.view(game.onBattlefield(1, 'muscle')).power), `${type} ${others}`).toBe(4 + bonus)
        }
      }
    })

    it('Cephalid Vandal adds a shred counter at your upkeep and mills that many cards', async () => {
      const map = await load(['Cephalid Vandal'])
      const game = makeTable(map)
      game.put(1, 'Cephalid Vandal', 'vandal')
      game.seats[0].mainDeck.push(...Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(map.get('Island')), id: `more-${index}` })))
      const before = game.seats[0].mainDeck.length
      for (const total of [1, 2, 3]) {
        game.trigger([{ type: 'upkeep-begins', cardId: 'vandal', seatId: 1 }])
        settle(game)
        expect(game.onBattlefield(1, 'vandal').shredCounters).toBe(total)
      }
      // 1 + 2 + 3 cards milled over the three upkeeps.
      expect(game.seats[0].mainDeck.length).toBe(before - 6)
      game.trigger([{ type: 'upkeep-begins', cardId: 'vandal', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Dreamborn Muse has each player mill cards equal to the cards in their hand at their upkeep', async () => {
      const map = await load(['Dreamborn Muse'])
      for (const seatId of [1, 2]) {
        for (const hand of [0, 2, 3]) {
          const game = makeTable(map)
          game.put(1, 'Dreamborn Muse', 'muse')
          for (let index = 0; index < hand; index += 1) game.put(seatId, 'Island', `hand-${index}`, 'handCards')
          game.trigger([{ type: 'turn-upkeep-begins', seatId }])
          settle(game)
          expect(game.seats[seatId - 1].mainDeck.length, `seat ${seatId} hand ${hand}`).toBe(Math.max(0, 4 - hand))
          expect(game.seats[seatId - 1].graveyardCards.length).toBe(Math.min(4, hand))
          expect(game.seats[2 - seatId].mainDeck.length).toBe(4)
        }
      }
    })
  })

  describe('C13C permanents', () => {
    const settle = (game: any, answers: any[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) game.answer(choice.chooserSeatId, queue.shift() ?? { value: String((choice.decision?.options ?? [])[0]?.value) })
        else game.resolve()
      }
    }
    const load = (name: string) => loadCommanderCardMap([name, 'Grizzly Bears', 'Island', 'Forest'])
    const hands = (game: any, mine: number, theirs: number) => {
      for (let index = 0; index < mine; index += 1) game.put(1, 'Island', `my-hand-${index}`, 'handCards')
      for (let index = 0; index < theirs; index += 1) game.put(2, 'Island', `their-hand-${index}`, 'handCards')
    }

    it('Dark Suspicions makes an opponent lose life equal to their hand minus yours at their upkeep', async () => {
      const map = await load('Dark Suspicions')
      for (const [mine, theirs, loss] of [[1, 5, 4], [3, 4, 1], [4, 2, 0]] as const) {
        const game = makeTable(map)
        game.put(1, 'Dark Suspicions', 'suspicions')
        hands(game, mine, theirs)
        game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
        settle(game)
        expect(game.seats[1].lifeTotal, `${mine} vs ${theirs}`).toBe(20 - loss)
      }
      const own = makeTable(map)
      own.put(1, 'Dark Suspicions', 'suspicions')
      hands(own, 5, 0)
      own.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      expect(own.state.stack.length).toBe(0)
    })

    it('Bulwark deals damage equal to your hand minus the target opponent hand at your upkeep', async () => {
      const map = await load('Bulwark')
      for (const [mine, theirs, damage] of [[5, 1, 4], [3, 2, 1], [2, 4, 0]] as const) {
        const game = makeTable(map)
        game.put(1, 'Bulwark', 'bulwark')
        hands(game, mine, theirs)
        game.trigger([{ type: 'upkeep-begins', cardId: 'bulwark', seatId: 1 }])
        settle(game, [{ value: '2' }])
        expect(game.seats[1].lifeTotal, `${mine} vs ${theirs}`).toBe(20 - damage)
      }
      const theirUpkeep = makeTable(map)
      theirUpkeep.put(1, 'Bulwark', 'bulwark')
      theirUpkeep.trigger([{ type: 'upkeep-begins', cardId: 'bulwark', seatId: 2 }])
      expect(theirUpkeep.state.stack.length).toBe(0)
    })

    it('Priest of the Blessed Graf makes a Spirit if an opponent controls more lands than you, at your end step', async () => {
      const map = await load('Priest of the Blessed Graf')
      for (const [mine, theirs, spirits] of [[1, 2, 1], [2, 2, 0], [3, 1, 0]] as const) {
        const game = makeTable(map)
        game.put(1, 'Priest of the Blessed Graf', 'priest')
        for (let index = 0; index < mine; index += 1) game.put(1, 'Forest', `my-land-${index}`)
        for (let index = 0; index < theirs; index += 1) game.put(2, 'Forest', `their-land-${index}`)
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        settle(game)
        expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).length, `${mine} vs ${theirs}`).toBe(spirits)
      }
      const theirEnd = makeTable(map)
      theirEnd.put(1, 'Priest of the Blessed Graf', 'priest')
      theirEnd.put(2, 'Forest', 'their-land')
      theirEnd.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(theirEnd.state.stack.length).toBe(0)
    })
  })
})

describe("c15a-authored-quantities", () => {
  // C15A: authored cards whose blocker was a quantity or counter kind.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Sunset Revelry', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Hoofprints of the Stag', 'Ominous Seas', 'Descent into Avernus', "Azor's Elocutors", 'Great Unclean One', 'Lunar Convocation', 'March of the Canonized'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)

  describe('C15A Sunset Revelry', () => {
    it('does each part only when an opponent has more', () => {
      // Even table: nothing happens.
      let game = table()
      expect(game.cast('Sunset Revelry').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[0].battlefieldCards.length).toBe(5)
      expect(game.seats[0].handCards.length).toBe(0)
      // The opponent leads in life, creatures and cards in hand.
      game = table((copy, seats) => {
        seats[1].lifeTotal = 25
        seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears-2b', 2))
        seats[1].handCards.push(copy('Island', 'h1', 2), copy('Island', 'h2', 2))
        seats[0].mainDeck = [copy('Island', 'top-1', 1)]
      })
      expect(game.cast('Sunset Revelry').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human' || card.isToken).length).toBe(2)
      expect(game.seats[0].handCards.length).toBe(1)
    })
  })

  describe('C15A permanents with counters', () => {
    const make = async (names: string[]) => {
      const { table: makeTable } = await import('./support/c3-table')
      return makeTable(await loadCommanderCardMap([...names, 'Grizzly Bears', 'Island']))
    }
    const drain = (game: any, answer = 'yes') => {
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) game.answer(choice.chooserSeatId, { value: answer })
        else game.resolve()
      }
    }

    it('Hoofprints of the Stag gets a counter when you draw (optional) and pays four for a 4/4 flier on your turn', async () => {
      const game = await make(['Hoofprints of the Stag'])
      const stag = game.put(1, 'Hoofprints of the Stag', 'stag')
      game.trigger([{ type: 'card-drawn', seatId: 1 }])
      expect(game.state.stack.length).toBe(1)
      drain(game, 'no')
      expect(stag.hoofprintCounters ?? 0).toBe(0)
      game.trigger([{ type: 'card-drawn', seatId: 1 }])
      drain(game, 'yes')
      expect(stag.hoofprintCounters).toBe(1)
      // An opponent's draw does not count.
      game.trigger([{ type: 'card-drawn', seatId: 2 }])
      drain(game)
      expect(stag.hoofprintCounters).toBe(1)
      // Three counters: cannot activate; four: can.
      stag.hoofprintCounters = 3
      expect(game.activate('stag').ok).toBe(false)
      stag.hoofprintCounters = 4
      const activated = game.activate('stag')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(stag.hoofprintCounters ?? 0).toBe(0)
      const token = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Elemental')
      expect(token).toBeTruthy()
      // Only during your turn.
      stag.hoofprintCounters = 4
      game.state.activeSeatId = 2
      expect(game.activate('stag').ok).toBe(false)
    })

    it('Ominous Seas counts your draws and makes an 8/8 Kraken for eight counters', async () => {
      const game = await make(['Ominous Seas'])
      const seas = game.put(1, 'Ominous Seas', 'seas')
      for (let count = 0; count < 3; count += 1) { game.trigger([{ type: 'card-drawn', seatId: 1 }]); drain(game) }
      game.trigger([{ type: 'card-drawn', seatId: 2 }]); drain(game)
      expect(seas.foreshadowCounters).toBe(3)
      expect(game.activate('seas').ok).toBe(false)
      seas.foreshadowCounters = 8
      const activated = game.activate('seas')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(seas.foreshadowCounters ?? 0).toBe(0)
      const kraken = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Kraken')
      expect(game.view(kraken).power).toBe(8)
    })

    it('Descent into Avernus gives each player X Treasures and X damage, X = its counters', async () => {
      const game = await make(['Descent into Avernus'])
      const avernus = game.put(1, 'Descent into Avernus', 'descent')
      for (const [turn, expected] of [[1, 2], [2, 4]] as const) {
        game.trigger([{ type: 'upkeep-begins', cardId: 'descent', seatId: 1 }])
        drain(game)
        expect(avernus.descentCounters).toBe(expected)
        expect(game.seats[0].lifeTotal).toBe(20 - (turn === 1 ? 2 : 6))
        expect(game.seats[1].lifeTotal).toBe(20 - (turn === 1 ? 2 : 6))
        expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(turn === 1 ? 2 : 6)
      }
    })

    it("Azor's Elocutors wins the game on the fifth counter and loses one when you are dealt damage", async () => {
      const game = await make(["Azor's Elocutors"])
      const talker = game.put(1, "Azor's Elocutors", 'talker')
      talker.filibusterCounters = 3
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'x', sourceSeatId: 2, targetSeatId: 1, amount: 2 }])
      drain(game)
      expect(talker.filibusterCounters).toBe(2)
      // Damage to the opponent does not remove one.
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'x', sourceSeatId: 2, targetSeatId: 2, amount: 2 }])
      drain(game)
      expect(talker.filibusterCounters).toBe(2)
      talker.filibusterCounters = 3
      game.trigger([{ type: 'upkeep-begins', cardId: 'talker', seatId: 1 }])
      drain(game)
      expect(talker.filibusterCounters).toBe(4)
      expect(game.state.gameOver).toBeFalsy()
      game.trigger([{ type: 'upkeep-begins', cardId: 'talker', seatId: 1 }])
      drain(game)
      expect(talker.filibusterCounters).toBe(5)
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
    })

    it('Great Unclean One makes a Plaguebearer for each opponent with less life than you', async () => {
      for (const [mine, theirs, tokens, left] of [[20, 20, 1, 18], [20, 2, 1, 0], [5, 20, 0, 18], [18, 20, 0, 18]] as const) {
        const game = await make(['Great Unclean One', 'Lunar Convocation', 'March of the Canonized'])
        game.put(1, 'Great Unclean One', 'one')
        game.seats[0].lifeTotal = mine
        game.seats[1].lifeTotal = theirs
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        drain(game)
        const made = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Plaguebearer of Nurgle')
        expect(made.length).toBe(tokens)
        if (theirs > 2) expect(game.seats[1].lifeTotal).toBe(left)
      }
      // The opponent's end step does nothing.
      const other = await make(['Great Unclean One', 'Lunar Convocation', 'March of the Canonized'])
      other.put(1, 'Great Unclean One', 'one')
      other.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(other.state.stack.length).toBe(0)
    })
  })

  describe('C15A counters and watchers', () => {
    const make = async (names: string[]) => {
      const { table: makeTable } = await import('./support/c3-table')
      return makeTable(await loadCommanderCardMap([...names, 'Grizzly Bears', 'Island', 'Hill Giant']))
    }
    const drain = (game: any, answer = 'yes') => {
      for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) game.answer(choice.chooserSeatId, { value: answer })
        else game.resolve()
      }
    }
    const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

    it('Lunar Convocation drains when you gained life and makes a Bat when you also lost life', async () => {
      for (const [gained, lost, drained, bats] of [[0, 0, 0, 0], [3, 0, 1, 0], [0, 2, 0, 0], [3, 2, 1, 1]] as const) {
        const game = await make(['Lunar Convocation'])
        game.put(1, 'Lunar Convocation', 'convocation')
        game.state.lifeGainedBySeatThisTurn = { 1: gained }
        game.state.lifeLostBySeatThisTurn = { 1: lost }
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        drain(game)
        expect(game.seats[1].lifeTotal).toBe(20 - drained)
        expect(named(game, 1, 'Bat').length).toBe(bats)
      }
    })

    it('Lunar Convocation draws a card for {1}{B} and 2 life', async () => {
      const game = await make(['Lunar Convocation'])
      game.put(1, 'Lunar Convocation', 'convocation')
      const activated = game.activate('convocation')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('March of the Canonized makes X lifelink Vampires and a Vampire Demon at devotion seven', async () => {
      for (const x of [0, 2, 3]) {
        const game = await make(['March of the Canonized'])
        const spell = game.cast(1, 'March of the Canonized', 'march', {}, { xValue: x })
        expect(spell.ok, spell.error).toBe(true)
        drain(game)
        expect(named(game, 1, 'Vampire').length).toBe(x)
      }
      // Devotion to white and black: March itself is WW (2); Grizzly-like permanents with W/B symbols add more.
      const game = await make(['March of the Canonized'])
      game.put(1, 'March of the Canonized', 'march')
      const makeCard = (id: string, manaCost: string) => { const card = game.put(1, 'Hill Giant', id); card.mana_cost = manaCost }
      makeCard('w1', '{W}{W}{W}')
      game.trigger([{ type: 'upkeep-begins', cardId: 'march', seatId: 1 }])
      drain(game)
      expect(named(game, 1, 'Vampire Demon').length).toBe(0)
      makeCard('b1', '{B}{B}{B}{B}{B}')
      game.trigger([{ type: 'upkeep-begins', cardId: 'march', seatId: 1 }])
      drain(game)
      expect(named(game, 1, 'Vampire Demon').length).toBe(1)
    })

    it('Alien Invasion makes bigger Aliens each combat', async () => {
      const game = await make(['Alien Invasion'])
      const invasion = game.put(1, 'Alien Invasion', 'invasion')
      for (const [turn, counters] of [[1, 0], [2, 1], [3, 2]] as const) {
        game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
        drain(game)
        const aliens = named(game, 1, 'Alien')
        expect(aliens.length).toBe(turn)
        expect(aliens[aliens.length - 1].plusOneCounters ?? 0).toBe(counters)
        expect(invasion.invasionCounters).toBe(turn)
      }
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Aligned Heart makes a Monk for each rally counter on your second spell each turn', async () => {
      const game = await make(['Aligned Heart'])
      const heart = game.put(1, 'Aligned Heart', 'heart')
      game.trigger([{ type: 'spell-cast', seatId: 1, spellNumberThisTurn: 1 }])
      expect(game.state.stack.length).toBe(0)
      for (const [round, monks] of [[1, 1], [2, 3]] as const) {
        game.trigger([{ type: 'spell-cast', seatId: 1, spellNumberThisTurn: 2 }])
        drain(game)
        expect(heart.rallyCounters).toBe(round)
        expect(named(game, 1, 'Monk').length).toBe(monks)
      }
    })

    it('Goblin Bomb flips for a counter and deals 20 damage for five', async () => {
      const game = await make(['Goblin Bomb'])
      const bomb = game.put(1, 'Goblin Bomb', 'bomb')
      bomb.fuseCounters = 4
      game.trigger([{ type: 'upkeep-begins', cardId: 'bomb', seatId: 1 }])
      drain(game, 'no')
      expect(bomb.fuseCounters).toBe(4)
      game.trigger([{ type: 'upkeep-begins', cardId: 'bomb', seatId: 1 }])
      drain(game, 'yes')
      expect([3, 5]).toContain(bomb.fuseCounters)
      bomb.fuseCounters = 4
      expect(activateLandAbility(game.seats, game.state, 1, 'bomb', 0, undefined, undefined, 2).ok).toBe(false)
      bomb.fuseCounters = 5
      const activated = activateLandAbility(game.seats, game.state, 1, 'bomb', 0, undefined, undefined, 2) as any
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(0)
      expect(named(game, 1, 'Goblin Bomb').length).toBe(0)
    })

    it("Hoarder's Overflow gets stash counters and draws one card per counter when sacrificed", async () => {
      const game = await make(["Hoarder's Overflow"])
      const overflow = game.put(1, "Hoarder's Overflow", 'overflow')
      game.trigger([{ type: 'permanent-entered', cardId: 'overflow', seatId: 1 }])
      drain(game)
      game.trigger([{ type: 'mana-expended', seatId: 1, amount: 4 }])
      drain(game)
      game.trigger([{ type: 'mana-expended', seatId: 2, amount: 4 }])
      drain(game)
      expect(overflow.stashCounters).toBe(2)
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      game.put(1, 'Island', 'h3', 'handCards')
      const activated = game.activate('overflow')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('h1')
    })

    it('Pious Kitsune counts devotion counters and gains life only with Eight-and-a-Half-Tails out', async () => {
      const game = await make(['Pious Kitsune'])
      const kitsune = game.put(1, 'Pious Kitsune', 'kitsune')
      for (let count = 0; count < 2; count += 1) { game.trigger([{ type: 'upkeep-begins', cardId: 'kitsune', seatId: 1 }]); drain(game) }
      expect(kitsune.devotionCounters).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(20)
      const tails = game.put(1, 'Grizzly Bears', 'tails')
      tails.name = 'Eight-and-a-Half-Tails'
      game.trigger([{ type: 'upkeep-begins', cardId: 'kitsune', seatId: 1 }])
      drain(game)
      expect(kitsune.devotionCounters).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(23)
      const activated = game.activate('kitsune')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(kitsune.devotionCounters).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(24)
    })
  })
})

describe("c15b-authored-quantities", () => {
  // C15B: authored cards whose blocker was a quantity or counter kind (second group).
  let cards: Map<string, any>
  const NAMES = ['Liliana, Death Mage', 'Prize Pig', 'The Goose Mother', 'Halana, Kessig Ranger', 'Incendiary', 'Festering Wound', "Rona's Vortex", 'Cut Your Losses', 'Wojek Investigator', 'Willowdusk, Essence Seer', 'Jace Beleren', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Triad of Fates',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  // Settles the stack; a value choice gets `answer` (yes/no/pay/decline), an object choice the listed `pick` ids or the first option.
  const drain = (game: any, answer = 'yes', pick?: string[]) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') {
        game.answer(choice.chooserSeatId, { cardIds: pick ?? options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      } else if (decision.type === 'payCost') {
        game.answer(choice.chooserSeatId, { value: ['yes', 'pay'].includes(answer) ? 'pay' : 'decline' })
      } else if (decision.type === 'yesNo') {
        game.answer(choice.chooserSeatId, { value: ['yes', 'pay'].includes(answer) ? 'yes' : 'no' })
      } else {
        const wanted = options.find((option: any) => pick?.includes(String(option.cardId ?? option.id ?? option.value)))
        game.answer(choice.chooserSeatId, { value: String((wanted ?? options[0])?.value ?? answer) })
      }
    }
  }
  const walker = (game: any, name: string, id: string, loyalty: number) => {
    const card = game.put(1, name, id)
    card.numberCounter = loyalty
    return card
  }
  const activateWith = (game: any, cardId: string, index: number, targetCardId?: string, targetSeatId?: number) =>
    activateLandAbility(game.seats, game.state, 1, cardId, index, targetCardId, undefined, targetSeatId) as any

  describe('Liliana, Death Mage', () => {
    it('+1 returns a creature card from your graveyard to your hand', () => {
      const game = table()
      const lili = walker(game, 'Liliana, Death Mage', 'lili', 5)
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      const activated = game.activate('lili', { index: 0, targetCardIds: ['dead'] })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(lili.numberCounter).toBe(6)
      expect(game.ids(game.seats[0].handCards)).toEqual(['dead'])
    })
    it('-3 destroys a creature and its controller loses 2 life', () => {
      const game = table()
      const lili = walker(game, 'Liliana, Death Mage', 'lili', 5)
      game.put(2, 'Hill Giant', 'theirs')
      const activated = activateWith(game, 'lili', 1, 'theirs')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(lili.numberCounter).toBe(2)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('-7 costs the opponent 2 life for each creature card in their graveyard', () => {
      for (const creatures of [1, 3]) {
        const game = table()
        walker(game, 'Liliana, Death Mage', 'lili', 7)
        for (let index = 0; index < creatures; index += 1) game.put(2, 'Grizzly Bears', `dead-${index}`, 'graveyardCards')
        game.put(2, 'Island', 'land-dead', 'graveyardCards')
        // Their own graveyard only: yours does not count.
        game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
        const activated = activateWith(game, 'lili', 2, undefined, 2)
        expect(activated.ok, activated.error).toBe(true)
        drain(game)
        expect(game.seats[1].lifeTotal).toBe(20 - 2 * creatures)
      }
    })
    it('cannot -7 with too little loyalty', () => {
      const game = table()
      walker(game, 'Liliana, Death Mage', 'lili', 6)
      expect(activateWith(game, 'lili', 2, undefined, 2).ok).toBe(false)
    })
  })

  describe('Prize Pig', () => {
    it('puts that many ribbon counters on it, and at three or more removes them and untaps', () => {
      const game = table()
      const pig = game.put(1, 'Prize Pig', 'pig')
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 2 }])
      drain(game)
      expect(pig.ribbonCounters).toBe(2)
      // Life loss and an opponent's gain do nothing.
      game.trigger([{ type: 'life-changed', seatId: 1, delta: -2 }])
      game.trigger([{ type: 'life-changed', seatId: 2, delta: 4 }])
      expect(game.state.stack.length).toBe(0)
      pig.rotation = 90
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 4 }])
      drain(game)
      expect(pig.ribbonCounters ?? 0).toBe(0)
      expect(pig.rotation).toBe(0)
    })
  })

  describe('The Goose Mother', () => {
    it('enters with X +1/+1 counters and makes half X Food, rounded up', () => {
      for (const [x, food] of [[0, 0], [2, 1], [3, 2], [4, 2]] as const) {
        const game = table()
        const casted = game.cast(1, 'The Goose Mother', 'goose', {}, { xValue: x })
        expect(casted.ok, casted.error).toBe(true)
        drain(game)
        const goose = game.seats[0].battlefieldCards.find((card: any) => card.id === 'goose')
        expect(goose.plusOneCounters ?? 0).toBe(x)
        expect(named(game, 1, 'Food').length).toBe(food)
      }
    })
    it('may sacrifice a Food when it attacks to draw a card', () => {
      const game = table()
      game.put(1, 'The Goose Mother', 'goose')
      const food = game.put(1, 'Island', 'food')
      food.type_line = 'Token Artifact — Food'
      food.name = 'Food'
      game.trigger([{ type: 'creature-attacks', cardId: 'goose', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      drain(game, 'no', [])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'food')).toBe(true)
      game.trigger([{ type: 'creature-attacks', cardId: 'goose', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      drain(game, 'yes', ['food'])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'food')).toBe(false)
      expect(game.seats[0].handCards.length).toBe(1)
    })
  })

  describe('Halana, Kessig Ranger', () => {
    it('lets you pay {2} when another creature you control enters so it deals damage equal to its power', () => {
      const game = table()
      game.put(1, 'Halana, Kessig Ranger', 'halana')
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'victim')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      game.trigger([{ type: 'permanent-entered', cardId: giant.id, seatId: 1 }])
      drain(game, 'pay', ['victim'])
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      // Hill Giant has power 3 and the victim toughness 3.
      expect(game.ids(game.seats[1].graveyardCards)).toContain('victim')
    })
    it('does nothing when you decline, or for its own entering', () => {
      const game = table()
      game.put(1, 'Halana, Kessig Ranger', 'halana')
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'victim')
      game.trigger([{ type: 'permanent-entered', cardId: giant.id, seatId: 1 }])
      drain(game, 'decline')
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('victim')
      game.trigger([{ type: 'permanent-entered', cardId: 'halana', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('Incendiary and Festering Wound', () => {
    it('Incendiary deals damage equal to its fuse counters when the enchanted creature dies', () => {
      for (const fuse of [1, 3]) {
        const game = table()
        const bear = game.put(1, 'Grizzly Bears', 'bear')
        const aura = game.put(1, 'Incendiary', 'aura')
        game.put(2, 'Hill Giant', 'giant')
        aura.attachedToCardId = bear.id
        for (let count = 0; count < fuse; count += 1) { game.trigger([{ type: 'upkeep-begins', cardId: 'aura', seatId: 1 }]); drain(game, 'yes') }
        expect(aura.fuseCounters).toBe(fuse)
        // Declining adds nothing.
        game.trigger([{ type: 'upkeep-begins', cardId: 'aura', seatId: 1 }])
        drain(game, 'no')
        expect(aura.fuseCounters).toBe(fuse)
        // The enchanted creature dies; the Aura is put into the graveyard before the trigger resolves.
        game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'bear')
        game.seats[0].graveyardCards.push(bear)
        game.trigger([{ type: 'creature-died', cardId: 'bear', seatId: 1, attachedAuraCardIds: ['aura'], leftBattlefield: true }])
        expect(game.state.stack.length).toBe(1)
        game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'aura')
        game.seats[0].graveyardCards.push(aura)
        drain(game, 'yes', ['giant'])
        const giantDead = game.seats[1].graveyardCards.some((card: any) => card.id === 'giant')
        expect(giantDead).toBe(fuse === 3)
        if (fuse === 1) expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'giant').damageMarked).toBe(1)
      }
    })
    it('Incendiary does nothing for a creature it does not enchant', () => {
      const game = table()
      game.put(1, 'Incendiary', 'aura')
      game.trigger([{ type: 'creature-died', cardId: 'bear', seatId: 1, attachedAuraCardIds: [], leftBattlefield: true }])
      expect(game.state.stack.length).toBe(0)
    })
    it('Festering Wound damages the enchanted creature\'s controller in their upkeep', () => {
      const game = table()
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      const aura = game.put(1, 'Festering Wound', 'wound')
      aura.attachedToCardId = bear.id
      aura.infectionCounters = 2
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(18)
      game.trigger([{ type: 'upkeep-begins', cardId: 'wound', seatId: 1 }])
      drain(game, 'yes')
      expect(aura.infectionCounters).toBe(3)
    })
  })

  describe("Rona's Vortex and Cut Your Losses", () => {
    const spells = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)

    it("Rona's Vortex bounces a creature or planeswalker you don't control, or bottoms it when kicked", () => {
      const plain = spells()
      expect(plain.cast("Rona's Vortex", { targetCardId: 'giant-2' }).ok).toBe(true)
      plain.resolve()
      expect(plain.ids(2, 'handCards')).toEqual(['giant-2'])
      expect(plain.ids(2)).not.toContain('giant-2')
      const kicked = spells()
      const cast = kicked.cast("Rona's Vortex", { targetCardId: 'jace-2' }, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.resolve()
      expect(kicked.ids(2, 'handCards')).toEqual([])
      const library = kicked.seats[1].mainDeck
      // The library's top is its last card, so the bottom is its first.
      expect(library[0].id).toBe('jace-2')
      expect(library.length).toBe(4)
      // Your own permanent and a non-creature, non-planeswalker are not legal targets.
      expect(spells().cast("Rona's Vortex", { targetCardId: 'giant-1' }).ok).toBe(false)
      expect(spells().cast("Rona's Vortex", { targetCardId: 'ring-2' }).ok).toBe(false)
    })

    it('Cut Your Losses mills half the library rounded down, and casualty 2 copies it', () => {
      for (const [size, milled] of [[7, 3], [2, 1], [1, 0]] as const) {
        const game = spells((copy, seats) => { seats[1].mainDeck = Array.from({ length: size }, (_, index) => copy('Island', `lib-${index}`, 2)) })
        expect(game.cast('Cut Your Losses', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].mainDeck.length).toBe(size - milled)
      }
      const copied = spells((copy, seats) => { seats[1].mainDeck = Array.from({ length: 8 }, (_, index) => copy('Island', `lib-${index}`, 2)) })
      const cast = copied.cast('Cut Your Losses', { targetSeatId: 2 }, { casualtySacrificeCardId: 'giant-1' })
      expect(cast.ok, cast.error).toBe(true)
      copied.resolve()
      expect(copied.ids(1)).not.toContain('giant-1')
      // 8 -> 4 (original) -> 2 (copy, same target).
      expect(copied.seats[1].mainDeck.length).toBe(2)
      expect(spells().cast('Cut Your Losses', { targetSeatId: 2 }, { casualtySacrificeCardId: 'jace-1' }).ok).toBe(false)
    })
  })

  describe('Wojek Investigator and Willowdusk', () => {
    it('Wojek Investigator makes a Clue for each opponent with more cards in hand', () => {
      for (const [mine, theirs, clues] of [[0, 0, 0], [1, 1, 0], [1, 3, 1], [4, 2, 0]] as const) {
        const game = table()
        game.put(1, 'Wojek Investigator', 'wojek')
        for (let index = 0; index < mine; index += 1) game.put(1, 'Island', `m${index}`, 'handCards')
        for (let index = 0; index < theirs; index += 1) game.put(2, 'Island', `t${index}`, 'handCards')
        game.trigger([{ type: 'upkeep-begins', cardId: 'wojek', seatId: 1 }])
        drain(game)
        expect(named(game, 1, 'Clue').length).toBe(clues)
      }
    })

    it('Willowdusk puts counters equal to the greater of life gained and life lost this turn, on another creature', () => {
      for (const [gained, lost, counters] of [[0, 0, 0], [3, 1, 3], [1, 4, 4], [2, 2, 2]] as const) {
        const game = table()
        const dusk = game.put(1, 'Willowdusk, Essence Seer', 'dusk')
        const bear = game.put(1, 'Grizzly Bears', 'bear')
        game.state.lifeGainedBySeatThisTurn = { 1: gained }
        game.state.lifeLostBySeatThisTurn = { 1: lost }
        expect(game.activate('dusk', { index: 0, targetCardId: 'dusk' }).ok).toBe(false)
        const activated = game.activate('dusk', { index: 0, targetCardId: 'bear' })
        expect(activated.ok, activated.error).toBe(true)
        drain(game)
        expect(bear.plusOneCounters ?? 0).toBe(counters)
        expect(dusk.rotation).toBe(90)
      }
    })
  })
})

describe("c15c-authored-quantities", () => {
  // C15C: authored cards whose blocker was a quantity or counter kind (third group).
  let cards: Map<string, any>
  const NAMES = ['Phthisis', 'Path to the Festival', 'Drake Hatcher', 'Heidegger, Shinra Executive', 'Terisian Mindbreaker', 'Heart-Piercer Manticore',
    'Zimone, All-Questioning', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Bonesplitter', 'Pacifism', 'Sol Ring',
    'Goblin Guide', 'Soldier of the Pantheon', "Proft's Eidetic Memory", 'Aloy, Savior of Meridian', 'Witch-king, Sky Scourge']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const drain = (game: any, answer = 'yes', pick?: string[]) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') {
        game.answer(choice.chooserSeatId, { cardIds: pick ?? options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      } else if (decision.type === 'payCost') {
        game.answer(choice.chooserSeatId, { value: ['yes', 'pay'].includes(answer) ? 'pay' : 'decline' })
      } else if (decision.type === 'yesNo') {
        game.answer(choice.chooserSeatId, { value: ['yes', 'pay'].includes(answer) ? 'yes' : 'no' })
      } else {
        const wanted = options.find((option: any) => pick?.includes(String(option.cardId ?? option.id ?? option.value)))
        game.answer(choice.chooserSeatId, { value: String((wanted ?? options[0])?.value ?? answer) })
      }
    }
  }

  describe('Phthisis', () => {
    it('destroys the creature and its controller loses life equal to its power plus toughness', () => {
      // Hill Giant is 3/3 (6), Grizzly Bears 2/2 (4), a Hill Giant with two +1/+1 counters 5/5 (10).
      for (const [target, counters, lost] of [['giant-2', 0, 6], ['bears-2', 0, 4], ['giant-2', 2, 10]] as const) {
        const game = c7Table(cards, (_copy, seats) => {
          if (counters) seats[1].battlefieldCards.find((card: any) => card.id === target).plusOneCounters = counters
        })
        expect(game.cast('Phthisis', { targetCardId: target }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2, 'graveyardCards')).toContain(target)
        expect(game.seats[1].lifeTotal).toBe(20 - lost)
        expect(game.seats[0].lifeTotal).toBe(20)
      }
      // Your own creature costs you the life.
      const own = c7Table(cards)
      expect(own.cast('Phthisis', { targetCardId: 'bears-1' }).ok).toBe(true)
      own.resolve()
      expect(own.seats[0].lifeTotal).toBe(16)
    })
  })

  describe('Path to the Festival', () => {
    // Resolve step by step to see whether a scry is offered.
    const run = (extra: (copy: any, seats: any[]) => void) => {
      const game = c7Table(cards, (copy, seats) => { seats[0].mainDeck.push(copy('Plains', 'plains-deck', 1)); extra(copy, seats) })
      const cast = game.cast('Path to the Festival')
      expect(cast.ok, cast.error).toBe(true)
      let scried = false
      for (let guard = 0; guard < 10 && (game.state.stack.length || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
        const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
        if (searching) { resolveLandcycling(searching, 'plains-deck', undefined, false, game.state, game.seats); continue }
        resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        if (Number.isSafeInteger(game.state.pendingInspectionSeatId)) { scried = true; game.state.pendingInspectionSeatId = null }
      }
      return { game, scried }
    }
    it('puts a basic land onto the battlefield tapped and scries only with three basic land types', () => {
      // Forest on the table plus the fetched Plains: two types, no scry.
      const two = run(() => {})
      const plains = two.game.seats[0].battlefieldCards.find((card: any) => card.id === 'plains-deck')
      expect(plains).toBeTruthy()
      expect(plains.rotation).toBe(90)
      expect(two.scried).toBe(false)
      // An Island and a Swamp on the table too: four types, scry 1.
      const four = run((copy, seats) => seats[0].battlefieldCards.push(copy('Island', 'island-1', 1), copy('Swamp', 'swamp-1', 1)))
      expect(four.scried).toBe(true)
    })
  })

  describe('Drake Hatcher', () => {
    it('puts incubation counters equal to combat damage dealt to a player, and three make a Drake', () => {
      const game = table()
      const hatcher = game.put(1, 'Drake Hatcher', 'hatcher')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'hatcher', sourceSeatId: 1, targetSeatId: 2, amount: 2, combatDamage: true }])
      drain(game)
      expect(hatcher.incubationCounters).toBe(2)
      // Damage to a creature or noncombat damage does nothing.
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'hatcher', sourceSeatId: 1, targetCardId: 'x', amount: 2, combatDamage: true }])
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'hatcher', sourceSeatId: 1, targetSeatId: 2, amount: 2 }])
      expect(game.state.stack.length).toBe(0)
      expect(game.activate('hatcher').ok).toBe(false)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'hatcher', sourceSeatId: 1, targetSeatId: 2, amount: 2, combatDamage: true }])
      drain(game)
      expect(hatcher.incubationCounters).toBe(4)
      const activated = game.activate('hatcher')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(hatcher.incubationCounters).toBe(1)
      expect(named(game, 1, 'Drake').length).toBe(1)
    })
  })

  describe('Heidegger, Shinra Executive', () => {
    it('gives +X/+0 for the Soldiers you control at the beginning of combat', () => {
      for (const soldiers of [1, 3]) {
        const game = table()
        game.put(1, 'Heidegger, Shinra Executive', 'heidegger').type_line = 'Legendary Creature — Human Soldier'
        for (let index = 1; index < soldiers; index += 1) game.put(1, 'Soldier of the Pantheon', `soldier-${index}`)
        const bear = game.put(1, 'Grizzly Bears', 'bear')
        game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
        drain(game, 'yes', ['bear'])
        expect(game.view(bear).power).toBe(2 + soldiers)
        expect(game.view(bear).toughness).toBe(2)
      }
    })
    it('makes a Soldier for each opponent with more creatures at your end step', () => {
      for (const [mine, theirs, tokens] of [[1, 1, 0], [1, 3, 1], [3, 2, 0]] as const) {
        const game = table()
        game.put(1, 'Heidegger, Shinra Executive', 'heidegger')
        for (let index = 1; index < mine; index += 1) game.put(1, 'Grizzly Bears', `mine-${index}`)
        for (let index = 0; index < theirs; index += 1) game.put(2, 'Grizzly Bears', `theirs-${index}`)
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        drain(game)
        expect(named(game, 1, 'Soldier').length).toBe(tokens)
      }
    })
  })

  describe('Terisian Mindbreaker', () => {
    it('makes the defending player mill half their library, rounded up', () => {
      for (const [size, milled] of [[4, 2], [5, 3], [1, 1]] as const) {
        const game = table()
        game.put(1, 'Terisian Mindbreaker', 'breaker')
        game.seats[1].mainDeck = Array.from({ length: size }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 2 }))
        game.trigger([{ type: 'creature-attacks', cardId: 'breaker', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
        drain(game)
        expect(game.seats[1].mainDeck.length).toBe(size - milled)
        expect(game.seats[1].graveyardCards.length).toBe(milled)
      }
    })
  })

  describe('Heart-Piercer Manticore', () => {
    it('may sacrifice another creature; when you do it deals damage equal to that power to any target', () => {
      const game = table()
      game.put(1, 'Heart-Piercer Manticore', 'manticore')
      game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'permanent-entered', cardId: 'manticore', seatId: 1 }])
      drain(game, 'yes', ['giant'])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'giant')).toBe(false)
      // The only legal target of the reflexive trigger the helper picks first is a player or creature: 3 damage went somewhere.
      const dealt = (20 - game.seats[0].lifeTotal) + (20 - game.seats[1].lifeTotal)
      const marked = game.seats.flatMap((seat: any) => seat.battlefieldCards).reduce((sum: number, card: any) => sum + (card.damageMarked ?? 0), 0)
      expect(dealt + marked).toBe(3)
    })
    it('does nothing when no creature is sacrificed', () => {
      const game = table()
      game.put(1, 'Heart-Piercer Manticore', 'manticore')
      game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'permanent-entered', cardId: 'manticore', seatId: 1 }])
      drain(game, 'no', [])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'giant')).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Zimone, All-Questioning', () => {
    const run = (lands: number, landEntered: boolean) => {
      const game = table()
      game.put(1, 'Zimone, All-Questioning', 'zimone')
      for (let index = 0; index < lands; index += 1) game.put(1, 'Forest', `forest-${index}`)
      // The turn's history records a land entering from its event.
      if (landEntered && lands > 0) game.trigger([{ type: 'permanent-entered', cardId: 'forest-0', seatId: 1 }])
      drain(game)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game)
      return named(game, 1, 'Primo, the Indivisible')
    }
    it('makes Primo with a counter for each land only with a prime number of lands and a land that entered', () => {
      for (const [lands, primo] of [[2, 2], [3, 3], [4, 0], [5, 5], [6, 0], [7, 7], [1, 0]] as const) {
        const tokens = run(lands, true)
        expect(tokens.length, `${lands} lands`).toBe(primo ? 1 : 0)
        if (primo) expect(tokens[0].plusOneCounters).toBe(primo)
      }
    })
    it('does nothing when no land entered this turn', () => {
      expect(run(5, false).length).toBe(0)
    })
  })

  describe("Proft's Eidetic Memory", () => {
    it('draws on entering and puts X counters when you drew X+1 cards this turn', () => {
      for (const [draws, counters] of [[0, 0], [1, 0], [2, 1], [4, 3]] as const) {
        const game = table()
        game.put(1, "Proft's Eidetic Memory", 'memory')
        const bear = game.put(1, 'Grizzly Bears', 'bear')
        for (let index = 0; index < draws; index += 1) game.trigger([{ type: 'card-drawn', seatId: 1 }])
        drain(game)
        game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
        drain(game, 'yes', ['bear'])
        expect(bear.plusOneCounters ?? 0, `${draws} draws`).toBe(counters)
      }
      const enter = table()
      enter.put(1, "Proft's Eidetic Memory", 'memory')
      enter.trigger([{ type: 'permanent-entered', cardId: 'memory', seatId: 1 }])
      drain(enter)
      expect(enter.seats[0].handCards.length).toBe(1)
    })
  })

  describe('Aloy, Savior of Meridian and Witch-king, Sky Scourge', () => {
    it('Aloy discovers X for the greatest power among the artifact creatures that attacked', () => {
      // The library's top is its last card: Jace Beleren (mana value 3) above Grizzly Bears (2).
      for (const [attackers, found] of [[['golem-a', 'golem-b'], 'Jace Beleren'], [['golem-a'], 'Grizzly Bears']] as const) {
        const game = table()
        game.put(1, 'Aloy, Savior of Meridian', 'aloy')
        const first = game.put(1, 'Grizzly Bears', 'golem-a')
        first.type_line = 'Artifact Creature — Golem'
        const second = game.put(1, 'Hill Giant', 'golem-b')
        second.type_line = 'Artifact Creature — Golem'
        game.seats[0].mainDeck = ['Grizzly Bears', 'Jace Beleren'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
        game.state.attackers = attackers.map((cardId) => ({ cardId, defenderSeatId: 2 }))
        game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: [...attackers], defenderSeatId: 2 }])
        expect(game.state.stack.length).toBe(1)
        game.resolve()
        // Hill Giant has power 3, Grizzly Bears 2: discover 3 finds Jace, discover 2 skips it.
        expect(game.seats[0].pendingDiscover?.card.name).toBe(found)
      }
      // Nonartifact attackers do not trigger it.
      const plain = table()
      plain.put(1, 'Aloy, Savior of Meridian', 'aloy')
      plain.put(1, 'Grizzly Bears', 'bear')
      plain.state.attackers = [{ cardId: 'bear', defenderSeatId: 2 }]
      plain.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['bear'], defenderSeatId: 2 }])
      expect(plain.state.stack.length).toBe(0)
    })
    it('Witch-king exiles cards equal to the attacking Wraiths\' total power', () => {
      for (const wraiths of [1, 2]) {
        const game = table()
        game.put(1, 'Witch-king, Sky Scourge', 'king')
        const ids = ['wraith-a', 'wraith-b'].slice(0, wraiths)
        for (const id of ids) { const card = game.put(1, 'Hill Giant', id); card.type_line = 'Creature — Wraith' }
        game.put(1, 'Grizzly Bears', 'bear')
        game.state.attackers = [...ids, 'bear'].map((cardId) => ({ cardId, defenderSeatId: 2 }))
        game.seats[0].mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
        game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: [...ids, 'bear'], defenderSeatId: 2 }])
        drain(game)
        // Each Hill Giant has power 3; the Grizzly Bears (not a Wraith) adds nothing.
        expect(game.seats[0].exileCards.length).toBe(3 * wraiths)
      }
      const none = table()
      none.put(1, 'Witch-king, Sky Scourge', 'king')
      none.put(1, 'Grizzly Bears', 'bear')
      none.state.attackers = [{ cardId: 'bear', defenderSeatId: 2 }]
      none.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['bear'], defenderSeatId: 2 }])
      expect(none.state.stack.length).toBe(0)
    })
  })
})

describe("c15d-authored-quantities", () => {
  // C15D: authored cards whose blocker was a quantity or counter kind (last group).
  let cards: Map<string, any>
  const NAMES = ['Mr. Foxglove', 'Advice from the Fae', 'Multiple Choice', 'Palliation Accord', 'Cyclone', 'Rotisserie Elemental', 'Blood Tribute', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const drain = (game: any, answer = 'yes', pick?: string[]) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice && game.seats.some((seat: any) => seat.pendingInspection)) {
        // A scry: keep the card on top; the program resumes with the rest of its steps.
        const seat = game.seats.find((candidate: any) => candidate.pendingInspection)
        expect(resolveInspection(seat, Array(seat.pendingInspectionCount ?? 1).fill('top'), [0]).ok).toBe(true)
        delete game.state.pendingInspectionSeatId
        delete game.state.pendingInspectionStackObjectId
        game.resolve()
        continue
      }
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') {
        // The listed picks that are on offer; otherwise the first options (a choice of "all" takes every card offered).
        const offered = options.map((option: any) => option.id)
        const wanted = (pick ?? []).filter((id) => offered.includes(id)).slice(0, decision.max ?? 1)
        game.answer(choice.chooserSeatId, { cardIds: wanted.length >= (decision.min ?? 0) && wanted.length > 0 ? wanted : offered.slice(0, decision.max ?? 1) })
      } else if (decision.type === 'choosePlayer') {
        game.answer(choice.chooserSeatId, { seatId: Number(pick?.[0] ?? 1) })
      } else if (decision.type === 'orderObjects') {
        game.answer(choice.chooserSeatId, { values: options.map((option: any) => option.id) })
      } else if (decision.type === 'payCost') {
        game.answer(choice.chooserSeatId, { value: ['yes', 'pay'].includes(answer) ? 'pay' : 'decline' })
      } else if (decision.type === 'yesNo') {
        game.answer(choice.chooserSeatId, { value: ['yes', 'pay'].includes(answer) ? 'yes' : 'no' })
      } else {
        const wanted = options.find((option: any) => pick?.includes(String(option.cardId ?? option.id ?? option.value)))
        game.answer(choice.chooserSeatId, { value: String((wanted ?? options[0])?.value ?? answer) })
      }
    }
  }

  describe('Mr. Foxglove', () => {
    it('draws the difference in hand sizes when it attacks, and otherwise may put a creature card from your hand onto the battlefield', () => {
      for (const [mine, theirs, drawn] of [[0, 3, 3], [1, 3, 2], [3, 3, 0], [4, 1, 0]] as const) {
        const game = table()
        game.put(1, 'Mr. Foxglove', 'fox')
        for (let index = 0; index < mine; index += 1) game.put(1, 'Island', `m${index}`, 'handCards')
        for (let index = 0; index < theirs; index += 1) game.put(2, 'Island', `t${index}`, 'handCards')
        game.trigger([{ type: 'creature-attacks', cardId: 'fox', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
        drain(game, 'no')
        expect(game.seats[0].handCards.length, `${mine} v ${theirs}`).toBe(mine + drawn)
      }
      const put = table()
      put.put(1, 'Mr. Foxglove', 'fox')
      put.put(1, 'Hill Giant', 'giant', 'handCards')
      put.trigger([{ type: 'creature-attacks', cardId: 'fox', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      drain(put, 'yes', ['giant'])
      expect(put.seats[0].battlefieldCards.some((card: any) => card.id === 'giant')).toBe(true)
      // When it drew a card it does not offer the creature.
      const drew = table()
      drew.put(1, 'Mr. Foxglove', 'fox')
      drew.put(1, 'Hill Giant', 'giant', 'handCards')
      drew.put(2, 'Island', 't0', 'handCards')
      drew.put(2, 'Island', 't1', 'handCards')
      drew.trigger([{ type: 'creature-attacks', cardId: 'fox', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
      drain(drew, 'yes', ['giant'])
      expect(drew.seats[0].battlefieldCards.some((card: any) => card.id === 'giant')).toBe(false)
      expect(drew.seats[0].handCards.length).toBe(2)
    })
  })

  describe('Advice from the Fae', () => {
    const run = (mine: number, theirs: number) => {
      const game = table()
      game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
      for (let index = 0; index < mine; index += 1) game.put(1, 'Grizzly Bears', `mine-${index}`)
      for (let index = 0; index < theirs; index += 1) game.put(2, 'Grizzly Bears', `theirs-${index}`)
      const cast = game.cast(1, 'Advice from the Fae', 'advice', {}, { hybridManaPayments: ['blue', 'blue', 'blue'] })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, 'yes', ['lib-5', 'lib-4'])
      return game
    }
    it('puts two cards into your hand with more creatures than each other player, otherwise one', () => {
      const ahead = run(2, 1)
      expect(ahead.seats[0].handCards.length).toBe(2)
      expect(ahead.seats[0].mainDeck.length).toBe(4)
      const level = run(1, 1)
      expect(level.seats[0].handCards.length).toBe(1)
      expect(level.seats[0].mainDeck.length).toBe(5)
      const behind = run(0, 2)
      expect(behind.seats[0].handCards.length).toBe(1)
      const none = run(0, 0)
      expect(none.seats[0].handCards.length).toBe(1)
    })
  })

  describe('Multiple Choice', () => {
    const play = (x: number, pick: string[] = []) => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant-2')
      game.put(1, 'Grizzly Bears', 'bears-1')
      const cast = game.cast(1, 'Multiple Choice', 'mc', {}, { xValue: x })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, 'yes', pick)
      return game
    }
    it('does nothing for X = 0', () => {
      const game = play(0)
      expect(game.seats[0].handCards.length).toBe(0)
      expect(named(game, 1, 'Elemental').length).toBe(0)
    })
    it('scries and draws at X = 1', () => {
      const game = play(1)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(named(game, 1, 'Elemental').length).toBe(0)
    })
    it('lets the chosen player return a creature they control at X = 2', () => {
      const game = play(2, ['2', 'giant-2'])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(named(game, 1, 'Elemental').length).toBe(0)
      expect(game.ids(game.seats[1].handCards)).toEqual(['giant-2'])
      // Choosing yourself returns your own creature.
      const own = play(2, ['1', 'bears-1'])
      expect(own.ids(own.seats[0].handCards)).toEqual(['bears-1'])
    })
    it('makes the chosen player return a creature: the pick is not optional', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant-2')
      game.put(2, 'Grizzly Bears', 'bears-2')
      expect(game.cast(1, 'Multiple Choice', 'mc', {}, { xValue: 2 }).ok).toBe(true)
      for (let guard = 0; guard < 10 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('choosePlayer')
      game.answer(1, { seatId: 2 })
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 1, max: 1 })
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    })
    it('makes a 4/4 Elemental at X = 3, and does all of it at X = 4', () => {
      const three = play(3)
      expect(named(three, 1, 'Elemental').length).toBe(1)
      expect(three.seats[0].handCards.length).toBe(0)
      const four = play(4, ['1', 'bears-1'])
      expect(named(four, 1, 'Elemental').length).toBe(1)
      expect(four.seats[0].handCards.length).toBe(2)
      expect(four.ids(four.seats[0].handCards)).toContain('bears-1')
    })
  })

  describe('Palliation Accord', () => {
    it('gets a counter when an opponent\'s creature becomes tapped, and removes one to prevent 1 damage to you', () => {
      const game = table()
      const accord = game.put(1, 'Palliation Accord', 'accord')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Grizzly Bears', 'mine')
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'theirs', seatId: 2 }])
      drain(game)
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'theirs', seatId: 2 }])
      drain(game)
      // Your own creature does not count.
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'mine', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
      expect(accord.palliationCounters).toBe(2)
      const activated = game.activate('accord')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(accord.palliationCounters).toBe(1)
      const fresh = table()
      fresh.put(1, 'Palliation Accord', 'accord')
      expect(fresh.activate('accord').ok).toBe(false)
    })
  })

  describe('Cyclone', () => {
    const upkeep = (counters: number, green: number, answer: string) => {
      const game = table()
      const cyclone = game.put(1, 'Cyclone', 'cyclone')
      cyclone.windCounters = counters
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green, colorless: 0 }
      game.trigger([{ type: 'upkeep-begins', cardId: 'cyclone', seatId: 1 }])
      drain(game, answer)
      return { game, cyclone }
    }
    it('asks for {G} for each wind counter; paying deals that damage to each creature and player', () => {
      const { game, cyclone } = upkeep(1, 3, 'pay')
      // Two wind counters now: {G}{G} paid, one green left, 2 damage to everything.
      expect(cyclone.windCounters).toBe(2)
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'mine')).toBeUndefined()
      expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'theirs').damageMarked).toBe(2)
    })
    it('is sacrificed when you decline or cannot pay', () => {
      const declined = upkeep(0, 5, 'decline')
      expect(declined.game.seats[0].battlefieldCards.some((card: any) => card.id === 'cyclone')).toBe(false)
      expect(declined.game.seats[0].lifeTotal).toBe(20)
      // Three counters need {G}{G}{G}: with only two green the payment is not on offer, so it can only be declined.
      const broke = table()
      const cyclone = broke.put(1, 'Cyclone', 'cyclone')
      cyclone.windCounters = 2
      broke.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 }
      broke.trigger([{ type: 'upkeep-begins', cardId: 'cyclone', seatId: 1 }])
      broke.resolve()
      expect(broke.state.pendingKeywordChoice.decision.canPay).toBe(false)
      expect(broke.state.pendingKeywordChoice.decision.mana).toMatchObject({ green: 3 })
      broke.answer(1, { value: 'decline' })
      drain(broke)
      expect(broke.seats[0].battlefieldCards.some((card: any) => card.id === 'cyclone')).toBe(false)
      expect(broke.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('Rotisserie Elemental', () => {
    it('gets a skewer counter on combat damage to a player and may be sacrificed to exile that many cards to play', () => {
      for (const [counters, exiled] of [[0, 1], [2, 3]] as const) {
        const game = table()
        const elemental = game.put(1, 'Rotisserie Elemental', 'skewer')
        elemental.skewerCounters = counters
        game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
        game.trigger([{ type: 'damage-dealt', sourceCardId: 'skewer', sourceSeatId: 1, targetSeatId: 2, amount: 1, combatDamage: true }])
        drain(game, 'yes')
        expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'skewer')).toBe(false)
        expect(game.seats[0].exileCards.length).toBe(exiled)
      }
      const declined = table()
      const keep = declined.put(1, 'Rotisserie Elemental', 'skewer')
      declined.trigger([{ type: 'damage-dealt', sourceCardId: 'skewer', sourceSeatId: 1, targetSeatId: 2, amount: 1, combatDamage: true }])
      drain(declined, 'no')
      expect(keep.skewerCounters).toBe(1)
      expect(declined.seats[0].exileCards.length).toBe(0)
    })
  })

  describe('Blood Tribute', () => {
    const spells = (lives: number) => c7Table(cards, (_copy, seats) => { seats[1].lifeTotal = lives })
    it('makes the target opponent lose half their life rounded up, and kicked gains you that life', () => {
      for (const [life, lost] of [[20, 10], [9, 5], [1, 1]] as const) {
        const game = spells(life)
        expect(game.cast('Blood Tribute', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(life - lost)
        expect(game.seats[0].lifeTotal).toBe(20)
      }
      const kicked = c7Table(cards, (_copy, seats) => {
        seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').type_line = 'Creature — Vampire Bear'
        seats[1].lifeTotal = 15
      })
      const cast = kicked.cast('Blood Tribute', { targetSeatId: 2 }, { costs: { optional: ['kicker'], payments: [{ cardIds: ['bears-1'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.resolve()
      expect(kicked.seats[1].lifeTotal).toBe(7)
      expect(kicked.seats[0].lifeTotal).toBe(28)
      expect(kicked.seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').rotation).toBe(90)
      // Kicker needs an untapped Vampire.
      const none = spells(20)
      expect(none.cast('Blood Tribute', { targetSeatId: 2 }, { costs: { optional: ['kicker'], payments: [{ cardIds: ['bears-1'] }] } }).ok).toBe(false)
    })
  })
})
