import { afterEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  revealConspiracyAgenda,
  sanitizeConspiracyAgenda,
  serializeConspiracyAgenda,
  setConspiracyAgenda,
} from '../server/rules-state/conspiracy-agenda.mjs'
import { loadTableState, saveTableState } from '../server/table/table-store.mjs'

const files: string[] = []

afterEach(() => {
  for (const file of files.splice(0)) rmSync(file, { force: true })
})

function createPath() {
  const path = join(process.cwd(), `.conspiracy-agenda-test-${process.pid}-${randomUUID()}.json`)
  files.push(path)
  return path
}

function createSeat(): any {
  return {
    id: 1,
    battlefieldCards: [
      {
        id: 'hidden',
        name: 'Secret Salvage',
        type_line: 'Conspiracy',
        oracle_text: 'Hidden agenda (You may secretly choose a card name.)',
      },
      {
        id: 'double',
        name: 'Double Deal',
        type_line: 'Conspiracy',
        oracle_text: 'Double agenda (You may secretly choose two card names.)',
      },
    ],
  }
}

describe('Conspiracy agendas', () => {
  it('keeps Hidden Agenda name private until reveal', () => {
    const seat = createSeat()
    const [card] = seat.battlefieldCards

    expect(setConspiracyAgenda(seat, card.id, 'hidden', ['  Wrath of God  '])).toEqual({ ok: true })
    expect(card.conspiracyAgenda).toEqual({
      type: 'hidden',
      chosenNames: ['Wrath of God'],
      revealed: false,
    })
    expect(serializeConspiracyAgenda(card.conspiracyAgenda, card, true)).toEqual({
      type: 'hidden',
      chosenNames: ['Wrath of God'],
      revealed: false,
    })
    const opponentAgenda = serializeConspiracyAgenda(card.conspiracyAgenda, card, false)
    expect(opponentAgenda).toEqual({ type: 'hidden', revealed: false })
    expect(JSON.stringify(opponentAgenda)).not.toContain('Wrath of God')

    expect(revealConspiracyAgenda(seat, card.id)).toEqual({ ok: true })
    expect(serializeConspiracyAgenda(card.conspiracyAgenda, card, false)).toEqual({
      type: 'hidden',
      chosenNames: ['Wrath of God'],
      revealed: true,
    })
  })

  it('requires two distinct names for Double Agenda and rejects mismatched abilities', () => {
    const seat = createSeat()
    const [hidden, double] = seat.battlefieldCards

    expect(setConspiracyAgenda(seat, double.id, 'double', ['Brainstorm', ' brainstorm ']).ok).toBe(false)
    expect(setConspiracyAgenda(seat, double.id, 'double', ['Brainstorm', 'Counterspell'])).toEqual({ ok: true })
    expect(serializeConspiracyAgenda(double.conspiracyAgenda, double, false)).toEqual({
      type: 'double',
      revealed: false,
    })
    expect(setConspiracyAgenda(seat, hidden.id, 'double', ['A', 'B']).ok).toBe(false)
    expect(setConspiracyAgenda(seat, hidden.id, 'hidden', ['Another name'])).toEqual({ ok: true })
  })

  it('sanitizes agenda persistence and drops malformed choices', () => {
    const filePath = createPath()
    const seat = createSeat()
    const [hidden, double] = seat.battlefieldCards
    hidden.conspiracyAgenda = { type: 'hidden', chosenNames: ['Swords to Plowshares'], revealed: false }
    double.conspiracyAgenda = { type: 'double', chosenNames: ['Doom Blade', 'doom blade'], revealed: false }

    saveTableState(filePath, [seat])
    const savedCards = JSON.parse(readFileSync(filePath, 'utf8')).seats[0].battlefieldCards
    expect(savedCards[0].conspiracyAgenda).toEqual(hidden.conspiracyAgenda)
    expect(savedCards[1]).not.toHaveProperty('conspiracyAgenda')

    const defaultSeat = { id: 1, battlefieldCards: [], handCards: [] }
    const restored = loadTableState(filePath, [defaultSeat])
    expect(restored[0].battlefieldCards[0].conspiracyAgenda).toEqual(hidden.conspiracyAgenda)
    expect(restored[0].battlefieldCards[1]).not.toHaveProperty('conspiracyAgenda')

    writeFileSync(filePath, JSON.stringify({
      seats: [{
        id: 1,
        battlefieldCards: [{
          ...hidden,
          conspiracyAgenda: { type: 'hidden', chosenNames: ['  '], revealed: false },
        }],
      }],
    }))
    expect(loadTableState(filePath, [defaultSeat])[0].battlefieldCards[0])
      .not.toHaveProperty('conspiracyAgenda')
    expect(sanitizeConspiracyAgenda({ type: 'hidden', chosenNames: ['Name'], revealed: 'false' }, hidden))
      .toBeNull()
  })
})
