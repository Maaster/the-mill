// Consolidated test suite (1 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("o9d-verdant-succession", () => {
  // O9D: Verdant Succession.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Verdant Succession', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Serra Angel', 'Island']) })
  const table = () => familyTable(cards) as any

  describe('O9D Verdant Succession', () => {
    it("lets a dead green nontoken creature's controller search for a card with the same name, whoever controls the enchantment", () => {
      const game = table()
      game.put(2, 'Verdant Succession', 'succession'); game.put(1, 'Llanowar Elves', 'elves')
      game.put(1, 'Llanowar Elves', 'spare', 'mainDeck'); game.put(1, 'Island', 'island', 'mainDeck')
      game.kill('elves')
      expect(game.stacked('succession')).toBe(1)
      game.drain(['yes', 'spare'])
      expect(game.zone(1, 'battlefieldCards')).toContain('spare')
      expect(game.zone(1, 'graveyardCards')).toContain('elves')
    })
    it('does nothing for a creature that is not green, and may be declined', () => {
      const game = table()
      game.put(1, 'Verdant Succession', 'succession'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Hill Giant', 'spareGiant', 'mainDeck')
      game.kill('giant')
      expect(game.stacked('succession')).toBe(0)
      const decline = table()
      decline.put(1, 'Verdant Succession', 'succession'); decline.put(1, 'Llanowar Elves', 'elves'); decline.put(1, 'Llanowar Elves', 'spare', 'mainDeck')
      decline.kill('elves')
      decline.drain(['no'])
      expect(decline.zone(1, 'battlefieldCards')).not.toContain('spare')
    })
  })
})
