import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

const names = ['Bag of Holding', 'Blood Fountain', 'Bloodsoaked Altar', 'Implement of Malice',
  'Knowledge Vault', 'Kyren Archive', 'Melded Moxite', 'Memory Jar', 'Metrognome',
  'Mnemonic Sphere', 'Necrogen Spellbomb', 'Sanguine Statuette', 'Scroll of Griselbrand',
  'Shrine of Limitless Power']
const card = (id: string, name: string, type_line: string, oracle_text: string, extra = {}): any => ({
  id, ownerSeatId: 1, name, type_line, oracle_text, rotation: 0, tokens: [], ...extra,
})
const seat = (id = 1): any => ({ id, resumeToken: `seat-${id}`, lifeTotal: 30,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  mainDeck: [] as any[], handCards: [] as any[], battlefieldCards: [] as any[],
  graveyardCards: [] as any[], exileCards: [] as any[] })
const state = (): any => ({ turnNumber: 1, activeSeatId: 1, rulesEnabled: true,
  step: 'precombatMain', prioritySeatId: 1, passedPrioritySeatIds: [], stack: [],
  continuousEffects: [], replacementEffects: [] })

describe('Blood and discard artifact slice', () => {
  it('compiles every Commander-legal local activated profile in the slice', async () => {
    const SQL = await initSqlJs()
    const db = new SQL.Database()
    const rows = db.exec(`SELECT name,type_line,oracle_text,legalities FROM cards WHERE name IN (${names
      .map((name) => `'${name.replaceAll("'", "''")}'`).join(',')})`)
    const seen = new Set<string>()
    try {
      for (const [name, typeLine, oracleText, legalities] of rows[0]?.values ?? []) {
        if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
        const cardName = String(name)
        seen.add(cardName)
        if (cardName === 'Sanguine Statuette') continue // Trigger-only card.
        const abilities = getCardActivatedAbilityDefinition({ id: 'audit', name: cardName,
          type_line: String(typeLine), oracle_text: String(oracleText) })?.activatedAbilities
        if (!abilities?.length) throw new Error(`Missing activated profile: ${cardName}`)
        expect(abilities?.length, `${cardName}: ${String(oracleText)}`).toBeGreaterThan(0)
      }
    } finally { db.close() }
    expect([...seen].sort()).toEqual([...names].sort())
  })

  it('activates a Blood token by paying its mana, tap, and discard costs', () => {
    const s = seat(), game = state()
    const blood = card('blood', 'Blood', 'Token Artifact — Blood',
      '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.', { isToken: true })
    const discard = card('discard', 'Discard Me', 'Sorcery', '')
    s.battlefieldCards.push(blood)
    s.handCards.push(discard)
    s.mainDeck.push(card('draw', 'Draw Me', 'Creature', ''))
    s.manaCounters.colorless = 1
    expect(activateLandAbility([s], game, 1, blood.id, 0, undefined, undefined, undefined,
      discard.id).ok).toBe(true)
    const resolved = resolveTopOfStack([s], game)
    expect(resolved, JSON.stringify({ resolved, hand: s.handCards, graveyard: s.graveyardCards,
      stack: game.stack, pending: game.pendingKeywordChoice })).toMatchObject({ ok: true })
    expect(s.graveyardCards).toContain(discard)
    expect(s.handCards.some((item) => item.id === 'draw')).toBe(true)
    expect(s.battlefieldCards).not.toContain(blood)
  })

  it('resolves Memory Jar’s delayed discard and returns each player’s exiled hand', () => {
    const a = seat(), b = seat(2), game = state()
    const jar = card('jar', 'Memory Jar', 'Artifact', 'fixture text')
    a.battlefieldCards.push(jar)
    const first = card('first', 'First', 'Sorcery', '')
    const second = card('second', 'Second', 'Creature', '', { ownerSeatId: 2 })
    a.handCards.push(first)
    b.handCards.push(second)
    for (let index = 0; index < 7; index += 1) {
      a.mainDeck.push(card(`a-${index}`, `A${index}`, 'Sorcery', ''))
      b.mainDeck.push(card(`b-${index}`, `B${index}`, 'Sorcery', ''))
    }
    expect(activateLandAbility([a, b], game, 1, jar.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([a, b], game).ok).toBe(true)
    expect(a.handCards).toHaveLength(7)
    expect(b.handCards).toHaveLength(7)
    expect(a.exileCards).toContain(first)
    expect(b.exileCards).toContain(second)
    const definitions = getBattlefieldTriggeredAbilities([a, b])
    expect(queueTriggeredAbilities([a, b], game, [{ type: 'end-step-begins', seatId: 1 }], definitions)).toBe(1)
    expect(resolveTopOfStack([a, b], game, definitions).ok).toBe(true)
    expect(a.handCards).toContain(first)
    expect(b.handCards).toContain(second)
    expect(a.exileCards).toHaveLength(0)
    expect(b.exileCards).toHaveLength(0)
    expect(a.graveyardCards).toHaveLength(8)
    expect(b.graveyardCards).toHaveLength(7)
    expect(a.handCount).toBe(a.handCards.length)
    expect(a.exileCount).toBe(a.exileCards.length)
    expect(b.handCount).toBe(b.handCards.length)
    expect(b.exileCount).toBe(b.exileCards.length)
  })

  it('exiles a discarded card with Bag of Holding', () => {
    const s = seat(), game = state()
    const bag = card('bag', 'Bag of Holding', 'Artifact',
      'Whenever you discard a card, exile that card from your graveyard.')
    const discarded = card('discarded', 'Discarded', 'Sorcery', '')
    s.battlefieldCards.push(bag)
    s.graveyardCards.push(discarded)
    const definitions = getBattlefieldTriggeredAbilities([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'card-discarded', seatId: 1,
      cardId: discarded.id, cardName: discarded.name, typeLine: discarded.type_line }], definitions)).toBe(1)
    const resolution = resolveTopOfStack([s], game, definitions)
    expect(resolution, JSON.stringify({ resolution, stack: game.stack, effects: game.continuousEffects })).toMatchObject({ ok: true })
    expect(s.graveyardCards).not.toContain(discarded)
    expect(s.exileCards).toContain(discarded)
    expect(discarded.exiledWithCardId).toBe(bag.id)
  })

  it('creates Blood on entry and returns up to two creatures with Blood Fountain', () => {
    const s = seat(), game = state()
    const fountain = card('fountain', 'Blood Fountain', 'Artifact',
      'When this artifact enters, create a Blood token. {3}{B}, {T}, Sacrifice this artifact: Return up to two target creature cards from your graveyard to your hand.')
    const first = card('first', 'First Creature', 'Creature — Human', '')
    const second = card('second', 'Second Creature', 'Creature — Elf', '')
    s.battlefieldCards.push(fountain)
    s.graveyardCards.push(first, second)
    s.manaCounters.black = 1
    s.manaCounters.colorless = 3
    const triggers = getBattlefieldTriggeredAbilities([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'permanent-entered', seatId: 1,
      cardId: fountain.id }], triggers)).toBe(1)
    expect(resolveTopOfStack([s], game, triggers).ok).toBe(true)
    expect(s.battlefieldCards.some((item) => item.name === 'Blood'
      && item.type_line.includes('Blood'))).toBe(true)
    const activation = activateLandAbility([s], game, 1, fountain.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(game.stack.at(-1)).toMatchObject({ targetKind: 'graveyardCard', multipleTargets: true })
    expect(triggerTargetView(game)).toMatchObject({ kind: 'triggerTargets' })
    const selected = resolvePendingKeywordChoice([s], game, 1, { cardIds: [first.id, second.id] })
    expect(selected, JSON.stringify({ selected, stack: game.stack })).toMatchObject({ ok: true })
    expect(game.stack[0]?.instructions).toHaveLength(2)
    const resolved = resolveTopOfStack([s], game)
    expect(resolved, JSON.stringify({ resolved, hand: s.handCards, graveyard: s.graveyardCards,
      stack: game.stack, pending: game.pendingKeywordChoice })).toMatchObject({ ok: true })
    expect(s.handCards.map((item) => item.id), JSON.stringify({ resolved, hand: s.handCards,
      graveyard: s.graveyardCards, stack: game.stack })).toContain(first.id)
    expect(s.handCards.map((item) => item.id)).toContain(second.id)
  })

  it('draws when Implement of Malice is put into a graveyard from the battlefield', () => {
    const s = seat(), game = state()
    const implement = card('implement', 'Implement of Malice', 'Artifact',
      '{B}, Sacrifice this artifact: Target player discards a card. When this artifact is put into a graveyard from the battlefield, draw a card.')
    const drawn = card('drawn', 'Drawn', 'Creature', '')
    s.battlefieldCards.push(implement)
    s.mainDeck.push(drawn)
    s.manaCounters.black = 1
    const triggers = getBattlefieldTriggeredAbilities([s])
    const activation = activateLandAbility([s], game, 1, implement.id, 0, undefined, undefined, 1)
    expect(activation, JSON.stringify({ activation, stack: game.stack })).toMatchObject({ ok: true })
    expect(resolveTopOfStack([s], game, triggers), JSON.stringify({ activation, stack: game.stack,
      graveyard: s.graveyardCards, hand: s.handCards })).toMatchObject({ ok: true })
    expect(s.handCards.map((item) => item.id)).toContain(drawn.id)
    expect(s.graveyardCards).toContain(implement)
  })

  it('creates Metrognome tokens and triggers when an opponent causes it to be discarded', () => {
    const s = seat(), game = state()
    const metro = card('metro', 'Metrognome', 'Artifact Creature — Gnome',
      'When a spell or ability an opponent controls causes you to discard this card, create four 1/1 colorless Gnome artifact creature tokens. {4}, {T}: Create a 1/1 colorless Gnome artifact creature token.')
    s.battlefieldCards.push(metro)
    s.manaCounters.colorless = 4
    expect(activateLandAbility([s], game, 1, metro.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([s], game).ok).toBe(true)
    expect(s.battlefieldCards.some((token) => token.name === 'Gnome')).toBe(true)
    const initialGnomeCount = s.battlefieldCards.filter((item) => item.name === 'Gnome'
      && item.isToken === true).length

    const inGraveyard = card('metro-discarded', 'Metrognome', 'Artifact Creature — Gnome',
      'When a spell or ability an opponent controls causes you to discard this card, create four 1/1 colorless Gnome artifact creature tokens.')
    s.graveyardCards.push(inGraveyard)
    const definitions = getBattlefieldTriggeredAbilities([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'card-discarded', seatId: 1,
      cardId: inGraveyard.id, cardName: inGraveyard.name, typeLine: inGraveyard.type_line,
      causedByOpponent: true }], definitions)).toBe(1)
    expect(resolveTopOfStack([s], game, definitions).ok).toBe(true)
    expect(s.battlefieldCards.filter((item) => item.name === 'Gnome' && item.isToken === true))
      .toHaveLength(initialGnomeCount + 4)
  })

  it('resolves both Mnemonic Sphere modes, including Channel from hand', () => {
    const s = seat(), game = state()
    const sphere = card('sphere', 'Mnemonic Sphere', 'Artifact',
      '{1}{U}, Sacrifice this artifact: Draw two cards. Channel — {U}, Discard this card: Draw a card.')
    s.battlefieldCards.push(sphere)
    s.mainDeck.push(card('one', 'One', 'Sorcery', ''), card('two', 'Two', 'Creature', ''))
    s.manaCounters.blue = 1
    s.manaCounters.colorless = 1
    expect(activateLandAbility([s], game, 1, sphere.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([s], game).ok).toBe(true)
    expect(s.handCards.map((item) => item.id)).toEqual(['two', 'one'])

    const channelGame = state()
    channelGame.prioritySeatId = 1
    const channelSphere = card('channel', 'Mnemonic Sphere', 'Artifact', sphere.oracle_text)
    const drawn = card('channel-draw', 'Channel Draw', 'Creature', '')
    s.handCards.push(channelSphere)
    s.mainDeck.push(drawn)
    s.manaCounters.blue = 1
    const channelActivation = activateLandAbility([s], channelGame, 1, channelSphere.id, 1)
    expect(channelActivation, JSON.stringify(channelActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([s], channelGame).ok).toBe(true)
    expect(s.handCards.map((item) => item.id)).toContain(drawn.id)
    expect(s.graveyardCards.map((item) => item.id)).toContain(channelSphere.id)
  })

  it('lets Necrogen Spellbomb make an opponent discard or draws a card', () => {
    const s = seat(), opponent = seat(2), game = state()
    const spellbomb = card('spellbomb', 'Necrogen Spellbomb', 'Artifact',
      '{B}, Sacrifice this artifact: Target player discards a card. {1}, Sacrifice this artifact: Draw a card.')
    const discarded = card('opponent-card', 'Opponent Card', 'Sorcery', '', { ownerSeatId: 2 })
    opponent.handCards.push(discarded)
    s.battlefieldCards.push(spellbomb)
    s.manaCounters.black = 1
    expect(activateLandAbility([s, opponent], game, 1, spellbomb.id, 0,
      undefined, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack([s, opponent], game).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([s, opponent], game, 2, { value: discarded.id }).ok).toBe(true)
    expect(opponent.graveyardCards.map((item) => item.id)).toContain(discarded.id)

    const secondGame = state()
    const secondBomb = card('second-bomb', 'Necrogen Spellbomb', 'Artifact', spellbomb.oracle_text)
    const drawn = card('spellbomb-draw', 'Drawn', 'Creature', '')
    s.battlefieldCards.push(secondBomb)
    s.mainDeck.push(drawn)
    s.manaCounters.colorless = 1
    expect(activateLandAbility([s, opponent], secondGame, 1, secondBomb.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([s, opponent], secondGame).ok).toBe(true)
    expect(s.handCards.map((item) => item.id)).toContain(drawn.id)
  })

  it('resolves Scroll of Griselbrand’s discard and Demon life loss', () => {
    const s = seat(), opponent = seat(2), game = state()
    const scroll = card('scroll', 'Scroll of Griselbrand', 'Artifact',
      '{1}, Sacrifice this artifact: Target opponent discards a card. If you control a Demon, that player loses 3 life.')
    const demon = card('demon', 'Demon', 'Creature — Demon', '')
    const discarded = card('discard-opponent', 'Opponent Card', 'Sorcery', '', { ownerSeatId: 2 })
    s.battlefieldCards.push(scroll, demon)
    opponent.handCards.push(discarded)
    s.manaCounters.colorless = 1
    expect(activateLandAbility([s, opponent], game, 1, scroll.id, 0,
      undefined, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack([s, opponent], game).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([s, opponent], game, 2, { value: discarded.id }).ok).toBe(true)
    expect(opponent.graveyardCards.map((item) => item.id)).toContain(discarded.id)
    expect(opponent.lifeTotal).toBe(27)
  })

  it('makes Sanguine Statuette a hasty 3/3 Vampire after a Blood sacrifice', () => {
    const s = seat(), game = state()
    const statuette = card('statuette', 'Sanguine Statuette', 'Artifact',
      'Whenever you sacrifice a Blood token, you may have this artifact become a 3/3 Vampire artifact creature with haste until end of turn.')
    s.battlefieldCards.push(statuette)
    const definitions = getBattlefieldTriggeredAbilities([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'permanent-sacrificed', seatId: 1,
      cardId: 'blood', cardName: 'Blood', typeLine: 'Token Artifact — Blood', isToken: true }], definitions)).toBe(1)
    const choice = resolveTopOfStack([s], game, definitions)
    expect(choice.pendingKeywordChoice).toBe(true)
    expect(game.pendingKeywordChoice?.decision?.options.map((option: { value: string }) => option.value))
      .toEqual(['become-vampire', 'decline'])
    const resolution = resolvePendingKeywordChoice([s], game, 1, { value: 'become-vampire' })
    expect(resolution, JSON.stringify({ resolution, stack: game.stack })).toMatchObject({ ok: true })
    expect(game.stack, JSON.stringify(resolution)).toHaveLength(0)
    expect(game.continuousEffects, JSON.stringify(resolution)).toHaveLength(3)
    const characteristics = deriveCardCharacteristics(statuette, game.continuousEffects, [s], game)
    expect(characteristics.typeLine, JSON.stringify({ effects: game.continuousEffects }))
      .toMatch(/Creature/)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
    expect(characteristics.keywords).toContain('Haste')
  })

  it('lets you decline Sanguine Statuette’s optional animation', () => {
    const s = seat(), game = state()
    const statuette = card('statuette', 'Sanguine Statuette', 'Artifact',
      'Whenever you sacrifice a Blood token, you may have this artifact become a 3/3 Vampire artifact creature with haste until end of turn.')
    s.battlefieldCards.push(statuette)
    const definitions = getBattlefieldTriggeredAbilities([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'permanent-sacrificed', seatId: 1,
      cardId: 'blood', cardName: 'Blood', typeLine: 'Token Artifact — Blood', isToken: true }], definitions)).toBe(1)
    expect(resolveTopOfStack([s], game, definitions).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([s], game, 1, { value: 'decline' }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    const characteristics = deriveCardCharacteristics(statuette, game.continuousEffects, [s], game)
    expect(characteristics.typeLine).not.toMatch(/Creature/)
    expect(characteristics.power).toBeNull()
  })

  it('lets Kyren Archive decline or exile the top card face down during upkeep', () => {
    const s = seat(), game = state()
    const archive = card('archive', 'Kyren Archive', 'Artifact',
      'At the beginning of your upkeep, you may exile the top card of your library face down.')
    const top = card('top', 'Top Card', 'Instant', '')
    s.battlefieldCards.push(archive)
    s.mainDeck.push(top)
    const definitions = getBattlefieldTriggeredAbilities([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'upkeep-begins', seatId: 1 }], definitions)).toBe(1)
    const pending = resolveTopOfStack([s], game, definitions)
    expect(pending.pendingKeywordChoice, JSON.stringify({ pending, choice: game.pendingKeywordChoice, stack: game.stack }))
      .toBe(true)
    const choice = resolvePendingKeywordChoice([s], game, 1, { value: 'yes' })
    expect(choice, JSON.stringify({ choice, pending: game.pendingKeywordChoice, stack: game.stack }))
      .toMatchObject({ ok: true })
    expect(s.exileCards).toContain(top)
    expect(top.faceDown).toBe(true)
    expect(top.exiledWithCardId).toBe(archive.id)
    expect(s.deckCount).toBe(s.mainDeck.length)
    expect(s.exileCount).toBe(s.exileCards.length)
  })

  it('pays Bloodsoaked Altar costs and creates the Demon token', () => {
    const s = seat(), game = state()
    const altar = card('altar', 'Bloodsoaked Altar', 'Artifact',
      '{T}, Pay 2 life, Discard a card, Sacrifice a creature: Create a 5/5 black Demon creature token with flying. Activate only as a sorcery.')
    const discard = card('discard', 'Discard', 'Sorcery', '')
    const creature = card('creature', 'Sacrifice', 'Creature — Human', '')
    s.battlefieldCards.push(altar, creature)
    s.handCards.push(discard)
    const activation = activateLandAbility([s], game, 1, altar.id, 0, undefined, undefined, undefined,
      discard.id, undefined, undefined, undefined, undefined, [creature.id])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([s], game).ok).toBe(true)
    expect(s.lifeTotal).toBe(28)
    expect(s.graveyardCards).toContain(discard)
    expect(s.graveyardCards).toContain(creature)
    expect(s.battlefieldCards.some((item) => item.name === 'Demon' && item.power === 5
      && item.toughness === 5 && item.keywords?.includes('Flying'))).toBe(true)
  })

  it('exiles linked library cards for Knowledge Vault and returns all when its ability resolves', () => {
    const s = seat(), game = state()
    const vault = card('vault', 'Knowledge Vault', 'Artifact',
      '{2}, {T}: Exile the top card of your library face down.\n{0}: Sacrifice this artifact. If you do, discard your hand, then put all cards exiled with this artifact into their owner’s hand.\nWhen this artifact leaves the battlefield, put all cards exiled with it into their owner’s graveyard.')
    const top = card('top', 'Exiled Card', 'Creature', '')
    const discard = card('discard', 'Discarded Card', 'Sorcery', '')
    s.battlefieldCards.push(vault)
    s.mainDeck.push(top)
    s.handCards.push(discard)
    s.manaCounters.colorless = 2
    expect(getCardActivatedAbilityDefinition(vault)?.activatedAbilities?.map((ability: any) => ({
      cost: ability.manaCost, tap: ability.tapCost, sacrifice: ability.sacrificeSource,
      instructions: ability.instructions,
    }))).toMatchObject([
      { cost: { generic: 2 }, tap: true, sacrifice: false },
      // Its effect sacrifices it ("Sacrifice this artifact. If you do"); the cost does not.
      { cost: {}, tap: false, sacrifice: false },
    ])
    expect(activateLandAbility([s], game, 1, vault.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([s], game).ok).toBe(true)
    expect(s.exileCards).toContain(top)
    expect(top.faceDown).toBe(true)
    expect(top.exiledWithCardId).toBe(vault.id)
    expect(s.battlefieldCards, JSON.stringify({ battlefield: s.battlefieldCards,
      graveyard: s.graveyardCards, exile: s.exileCards })).toContain(vault)
    const activation = activateLandAbility([s], game, 1, vault.id, 1)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    const definitions = getBattlefieldTriggeredAbilities([s])
    expect(resolveTopOfStack([s], game, definitions).ok).toBe(true)
    expect(s.handCards).toContain(top)
    expect(s.graveyardCards).toContain(discard)
    expect(s.exileCards).not.toContain(top)
    if (game.stack.length) expect(resolveTopOfStack([s], game, definitions).ok).toBe(true)
    expect(s.graveyardCards).not.toContain(top)
  })

  it('uses Shrine of Limitless Power charge counters as its discard count', () => {
    const s = seat(), opponent = seat(2), game = state()
    const shrine = card('shrine', 'Shrine of Limitless Power', 'Artifact',
      '{4}, {T}, Sacrifice this artifact: Target player discards a card for each charge counter on this artifact.',
      { chargeCounters: 2 })
    const first = card('first', 'First', 'Sorcery', '')
    const second = card('second', 'Second', 'Creature', '', { ownerSeatId: 2 })
    s.battlefieldCards.push(shrine)
    opponent.handCards.push(first, second)
    s.manaCounters.colorless = 4
    const activation = activateLandAbility([s, opponent], game, 1, shrine.id, 0,
      undefined, undefined, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([s, opponent], game).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([s, opponent], game, 2, { value: first.id }).ok).toBe(true)
    expect(resolvePendingKeywordChoice([s, opponent], game, 2, { value: second.id }).ok).toBe(true)
    expect(opponent.handCards).toHaveLength(0)
    expect(opponent.graveyardCards).toContain(first)
    expect(opponent.graveyardCards).toContain(second)
  })

  it('resolves Shrine of Limitless Power with no charge counters without a discard', () => {
    const s = seat(), opponent = seat(2), game = state()
    const shrine = card('shrine', 'Shrine of Limitless Power', 'Artifact',
      '{4}, {T}, Sacrifice this artifact: Target player discards a card for each charge counter on this artifact.',
      { chargeCounters: 0 })
    const kept = card('kept', 'Kept', 'Sorcery', '', { ownerSeatId: 2 })
    s.battlefieldCards.push(shrine)
    opponent.handCards.push(kept)
    s.manaCounters.colorless = 4
    const activation = activateLandAbility([s, opponent], game, 1, shrine.id, 0,
      undefined, undefined, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([s, opponent], game)).toMatchObject({ ok: true })
    expect(game.pendingKeywordChoice).toBeFalsy()
    expect(opponent.handCards).toEqual([kept])
  })

  it('may discard and draw two cards when Melded Moxite enters', () => {
    const s = seat(), game = state()
    const moxite = card('moxite', 'Melded Moxite', 'Artifact',
      'When this artifact enters, you may discard a card. If you do, draw two cards.')
    const discard = card('discard', 'Discard', 'Sorcery', '')
    s.battlefieldCards.push(moxite)
    s.handCards.push(discard)
    s.mainDeck.push(card('draw-1', 'One', 'Creature', ''), card('draw-2', 'Two', 'Creature', ''))
    const definitions = getBattlefieldTriggeredAbilities([s])
    expect(queueTriggeredAbilities([s], game, [{ type: 'permanent-entered', seatId: 1,
      cardId: moxite.id }], definitions)).toBe(1)
    expect(resolveTopOfStack([s], game, definitions).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([s], game, 1, { value: discard.id }).ok).toBe(true)
    expect(s.graveyardCards).toContain(discard)
    expect(s.handCards.map((item) => item.id)).toEqual(['draw-2', 'draw-1'])
  })
})
