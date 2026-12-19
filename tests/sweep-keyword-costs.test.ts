import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardKeywordAbilitySummary, getCardSpell } from '../server/card-rules.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Round 28 sweep (scripts/cards/sweeps.mjs, keywordCost): six older `full` cards had another
// keyword or alternative cost than printed; the merge now gives a frozen definition the printed one.
const NAMES = ['Mardu Scout', 'Battering Craghorn', 'Krovikan Rot', 'Doomskar', 'Kor Halberd', 'Ainok Bond-Kin']
let cards: Map<string, any>
beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
const card = (name: string) => ({ ...cards.get(name), id: name })
const mana = (value: any) => Object.fromEntries(Object.entries(value ?? {}).filter(([, amount]) => amount))

describe('printed keyword costs', () => {
  it('cast options as printed (dash, morph, recover, foretell)', () => {
    expect(mana(getCardSpell(card('Mardu Scout')).castOptions.dash)).toEqual({ generic: 1, red: 1 })
    expect(mana(getCardSpell(card('Battering Craghorn')).castOptions.morph)).toEqual({ generic: 1, red: 2 })
    expect(mana(getCardSpell(card('Krovikan Rot')).castOptions.recover)).toEqual({ generic: 1, black: 2 })
    expect(mana(getCardSpell(card('Doomskar')).castOptions.foretell)).toEqual({ generic: 1, white: 2 })
  })
  it('keyword abilities as printed (equip, outlast); foretelling still costs {2}', () => {
    expect(mana(getCardKeywordAbilitySummary(card('Kor Halberd'))?.equip?.manaCost)).toEqual({ generic: 1 })
    expect(mana(getCardKeywordAbilitySummary(card('Ainok Bond-Kin'))?.outlast?.manaCost)).toEqual({ generic: 1, white: 1 })
    expect(mana(getCardKeywordAbilitySummary(card('Doomskar'))?.foretell?.manaCost)).toEqual({ generic: 2 })
  })
})
