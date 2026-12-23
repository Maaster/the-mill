import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { lookupKeywordExplanation } from '../shared/keyword-glossary.ts'
import { buildCardInspectData } from '../src/domain/card-inspect-model.ts'

describe('keyword glossary', () => {
  it('covers every CR 702 keyword ability in MagicCompRules.txt', () => {
    const crPath = path.resolve(process.cwd(), 'docs/reference/MagicCompRules.txt')
    const lines = fs.readFileSync(crPath, 'utf8').split(/\r?\n/)
    const crKeywords = lines
      .filter((l) => /^702\.\d+\.\s+[A-Z]/.test(l) && !l.includes('Reserved') && !l.startsWith('702.1.'))
      .map((l) => l.replace(/^702\.\d+\.\s+/, '').trim())

    const missing: string[] = []
    for (const kw of crKeywords) {
      if (kw === 'Daybound and Nightbound') {
        if (!lookupKeywordExplanation('Daybound')) missing.push('Daybound')
        if (!lookupKeywordExplanation('Nightbound')) missing.push('Nightbound')
        continue
      }
      if (!lookupKeywordExplanation(kw)) missing.push(kw)
    }

    expect(missing).toEqual([])
  })

  it('resolves parameterized keyword variants', () => {
    expect(lookupKeywordExplanation('Toxic 2')).toMatch(/poison counters/i)
    expect(lookupKeywordExplanation('Annihilator 4')).toMatch(/sacrifices/i)
    expect(lookupKeywordExplanation('Ward {2}')).toMatch(/counter it unless/i)
    expect(lookupKeywordExplanation('Ward — Discard a card')).toMatch(/counter it unless/i)
    expect(lookupKeywordExplanation('Protection from red')).toMatch(/damaged/i)
    expect(lookupKeywordExplanation('Hexproof from blue')).toMatch(/target/i)
    expect(lookupKeywordExplanation('Affinity for artifacts')).toMatch(/costs \{1\} less/i)
    expect(lookupKeywordExplanation('Partner with Pir, Imaginative Rascal')).toMatch(/both named commanders/i)
    expect(lookupKeywordExplanation('Plainscycling')).toMatch(/search your library/i)
    expect(lookupKeywordExplanation('Nonbasic landwalk')).toMatch(/can’t be blocked/i)
    expect(lookupKeywordExplanation('Goblin offering')).toMatch(/flash/i)
  })

  it('surfaces keyword explanations in Ctrl-view inspect data', () => {
    const card = {
      id: 'colossus-1',
      name: 'Blightsteel Colossus',
      type_line: 'Artifact Creature — Phyrexian Golem',
      imageUrl: '',
      keywords: ['Trample', 'Infect', 'Indestructible', 'Ward {2}', 'Affinity for artifacts'],
    }
    const data = buildCardInspectData(
      card,
      [{ id: 1, playerName: 'Alice', battlefieldCards: [card], handCards: [], graveyardCards: [], exileCards: [] } as never],
      { turnNumber: 1, activeSeatId: 1 } as never,
      (s) => s.playerName ?? `Seat ${s.id}`,
      'Battlefield · Alice',
    )
    const labels = data.affectingThis.map((r) => r.label)
    expect(labels).toContain('Trample')
    expect(labels).toContain('Infect')
    expect(labels).toContain('Indestructible')
    expect(labels).toContain('Ward {2}')
    expect(labels).toContain('Affinity for artifacts')
  })
})
