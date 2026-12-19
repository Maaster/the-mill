import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { putCardIntoGraveyard, putCardsIntoGraveyard, returnCardToGraveyardUnmoved } from '../server/rules-state/graveyard-moves.mjs'

// GE1: one entry point for rules moves into a graveyard (docs/effect-engine-design.md,
// "Moves into a graveyard"). The table's manual moves and game setup stay outside.
const OUTSIDE_RULES = new Set([
  'server/table/card-movement.mjs',
  'server/table/seat-session.mjs',
  'server/rules-state/graveyard-moves.mjs',
  'server/app/sockets/manual-sandbox-handlers.mjs',
])

function serverModules(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) return name === 'card-scripts' ? [] : serverModules(path)
    return name.endsWith('.mjs') ? [path] : []
  })
}

describe('moves into a graveyard (GE1)', () => {
  it('has no rules code adding to a graveyard outside the entry point', () => {
    const offenders = serverModules('server').flatMap((path) => {
      const file = relative('.', path).replaceAll('\\', '/')
      if (OUTSIDE_RULES.has(file)) return []
      return readFileSync(path, 'utf8').split('\n').flatMap((line, index) =>
        /\.graveyardCards\.(?:push|unshift)\(|\.graveyardCards\.splice\([^,]+,\s*0\s*,/.test(line) ? [`${file}:${index + 1}`] : [])
    })
    expect(offenders).toEqual([])
  })

  it('passes the rules context when rules code uses the table\'s graveyard move', () => {
    // moveCardToGraveyard(seats, payload) is a table move; rules code passes a third argument.
    const offenders = serverModules('server').flatMap((path) => {
      const file = relative('.', path).replaceAll('\\', '/')
      if (file === 'server/table/card-movement.mjs' || file === 'server/app/sockets/manual-sandbox-handlers.mjs') return []
      const text = readFileSync(path, 'utf8')
      const calls: string[] = []
      for (let start = text.indexOf('moveCardToGraveyard('); start >= 0; start = text.indexOf('moveCardToGraveyard(', start + 1)) {
        if (/function\s+$/.test(text.slice(Math.max(0, start - 9), start))) continue
        let depth = 0
        let commas = 0
        for (let index = start + 'moveCardToGraveyard'.length; index < text.length; index += 1) {
          const char = text[index]
          if ('({['.includes(char)) depth += 1
          else if (')}]'.includes(char)) { depth -= 1; if (depth === 0) break }
          else if (char === ',' && depth === 1) commas += 1
        }
        if (commas < 2) calls.push(`${file}:${text.slice(0, start).split('\n').length}`)
      }
      return calls
    })
    expect(offenders).toEqual([])
  })

  it('puts the cards on top in order, updates the count and reports each destination', () => {
    const seat: any = { id: 1, graveyardCards: [{ id: 'old' }], graveyardCount: 1 }
    const placed = putCardsIntoGraveyard(seat, [{ id: 'a' }, { id: 'b' }], { from: 'library' })
    expect(seat.graveyardCards.map((card: any) => card.id)).toEqual(['old', 'a', 'b'])
    expect(seat.graveyardCount).toBe(3)
    expect(placed.map((entry: any) => [entry.card.id, entry.destination])).toEqual([['a', 'graveyard'], ['b', 'graveyard']])
    expect(putCardIntoGraveyard(seat, { id: 'c' }, { from: 'hand' }).destination).toBe('graveyard')
    returnCardToGraveyardUnmoved(seat, { id: 'd' })
    expect(seat.graveyardCount).toBe(5)
    expect(() => putCardIntoGraveyard(seat, { id: 'e' }, { from: 'nowhere' as any })).toThrow(/unknown origin/)
  })
})
