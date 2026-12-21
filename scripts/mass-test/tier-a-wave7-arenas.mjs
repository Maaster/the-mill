// Wave 7 Tier A Adversarial CR Arenas (A20–A22).
//   - A20: Destruction / Lethal-Damage Replacement Shields — Regeneration (CR 701.15a) × Umbra/Totem Armor (CR 702.89a)
//          × Indestructible × "can't be regenerated" (`Wrath of God`) × 0-toughness SBA (CR 704.5f) × `Rest in Peace` / `Teysa Karlov`
//   - A21: Spell Target Legality on Resolution (CR 608.2b) — Partial target legality (1 of 2 targets illegal -> still resolves & draws!)
//          vs All-targets-illegal complete fizzle (untargeted "Draw a card" rider suppressed!) × Uncounterable spells (`Abrupt Decay`, `Banefire` X>=5)
//   - A22: Commander Zone-Change Return, Cumulative `{2}` Commander Tax, Per-Partner Tax Isolation (CR 903.8),
//          & `Omniscience` Free-Cast Still Paying Additional Commander Tax (CR 118.9d)

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpellDefinition,
} from '../../server/card-rules.mjs'
import { declareAttacker } from '../../server/combat-rules.mjs'
import { castSpell } from '../../server/rules-engine.mjs'
import { moveCardToCommandZone } from '../../server/table/card-movement.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { settlePendingWithRng } from './tier-c-fuzzer.mjs'

function drainArena(game, seed = 707, maxSteps = 80) {
  const rng = createRng(seed)
  for (let g = 0; g < maxSteps; g += 1) {
    if (game.state.gameOver) break
    settlePendingWithRng(game, rng)
    if (game.state.gameOver) break
    if (game.state.stack.length === 0) break
    if (game.state.pendingKeywordChoice) break
    game.resolve()
    game.sba()
  }
  if (!game.state.gameOver) {
    settlePendingWithRng(game, rng)
  }
}

export function buildWave7TierAArenas(catalog) {
  const { cardMap } = catalog
  const hasAll = (...names) => names.every((n) => cardMap.has(n))
  const tasks = []

  // ============================================================================
  // Arena A20: Regeneration (CR 701.15a) × Umbra Armor (CR 702.89a) × Indestructible × 0-Toughness SBA
  // ============================================================================
  const regenCreatures = [
    { name: 'River Boa', mana: { green: 1 } },
    { name: 'Drudge Skeletons', mana: { black: 1 } },
    { name: 'Cudgel Troll', mana: { green: 1 } },
  ].filter((c) => hasAll(c.name))

  const umbraAuras = ['Hyena Umbra', 'Spider Umbra'].filter((u) => hasAll(u))
  const removalKillModes = [
    ...(hasAll('Murder') ? [{ id: 'murder', spell: 'Murder', targeted: true, cantRegen: false, zeroToughness: false }] : []),
    ...(hasAll('Blasphemous Act') ? [{ id: 'blasphemous', spell: 'Blasphemous Act', targeted: false, cantRegen: false, zeroToughness: false }] : []),
    ...(hasAll('Wrath of God') ? [{ id: 'wrath-no-regen', spell: 'Wrath of God', targeted: false, cantRegen: true, zeroToughness: false }] : []),
    ...(hasAll('Languish') ? [{ id: 'languish-0t', spell: 'Languish', targeted: false, cantRegen: false, zeroToughness: true }] : []),
  ]
  const gyWatchers = [
    { id: 'normal-gy', rip: false, teysa: false },
    ...(hasAll('Rest in Peace') ? [{ id: 'rip', rip: true, teysa: false }] : []),
    ...(hasAll('Teysa Karlov', 'Blood Artist') ? [{ id: 'teysa-bloodartist', rip: false, teysa: true }] : []),
  ]

  // A20a: Self-regenerating creatures × removal modes × graveyard/death watchers
  for (const rc of regenCreatures) {
    for (const rm of removalKillModes) {
      for (const gw of gyWatchers) {
        const title = `A20a Regen [${rc.name}] vs ${rm.spell} [${gw.id}]`
        tasks.push({
          id: `A20a:${rc.name}:${rm.id}:${gw.id}`,
          tier: 'A',
          suite: 'A20-Replacement-Shields-Regen-Totem-Indestructible',
          title,
          run: () => {
            const spec = {
              seats: [
                {
                  id: 1,
                  life: 25,
                  battlefield: [
                    { name: rc.name, id: 'regen-crea' },
                    ...(gw.teysa ? [{ name: 'Teysa Karlov', id: 'teysa' }, { name: 'Blood Artist', id: 'artist' }] : []),
                  ],
                },
                {
                  id: 2,
                  life: 25,
                  battlefield: gw.rip ? [{ name: 'Rest in Peace', id: 'rip' }] : [],
                  hand: [{ name: rm.spell, id: 'kill-spell' }],
                },
              ],
              turnState: { turnNumber: 4, step: 'precombatMain', activeSeatId: 2, prioritySeatId: 1 },
            }
            const game = createMassBoardstate(cardMap, spec)
            game.refillMana()

            // Activate creature's regeneration ability to put a regeneration shield on it
            const creaObj = game.find('regen-crea')
            const acts = getCardActivatedAbilities(creaObj, game.seats, { turnState: game.state })
            assert.equal(acts.length >= 1, true, `${rc.name} missing regeneration activated ability`)
            const actRes = game.activate('regen-crea', { seatId: 1, index: 0 })
            assert.equal(actRes.ok, true, actRes.error)
            drainArena(game, 2001)

            // Now Seat 2 casts the removal spell
            game.state.prioritySeatId = 2
            game.refillMana()
            const castRes = rm.targeted
              ? game.castFromHand(2, 'kill-spell', { targetCardId: 'regen-crea' })
              : game.castFromHand(2, 'kill-spell')
            assert.equal(castRes.ok, true, castRes.error)
            drainArena(game, 2002)
            game.sba()
            drainArena(game, 2003)

            const stillOnBf = game.find('regen-crea')
            if (rm.zeroToughness || rm.cantRegen) {
              // CR 704.5f (-4/-4 -> <=0 toughness) and "can't be regenerated" (Wrath of God) both kill through regeneration!
              assert.equal(Boolean(stillOnBf), false, `${title}: expected ${rc.name} to leave battlefield`)
              if (gw.rip) {
                assert.equal(game.seat(1).exileCards.some((c) => c.id === 'regen-crea'), true)
              } else {
                assert.equal(game.seat(1).graveyardCards.some((c) => c.id === 'regen-crea'), true)
              }
            } else {
              // CR 701.15a: Regeneration replaces destruction: creature stays on battlefield, becomes tapped, and has 0 damageMarked!
              assert.equal(Boolean(stillOnBf), true, `${title}: expected ${rc.name} to regenerate on battlefield`)
              assert.equal(stillOnBf.rotation, 90, `${title}: regenerated creature must be tapped (CR 701.15a)`)
              assert.equal(stillOnBf.damageMarked ?? 0, 0, `${title}: regenerated creature must have 0 marked damage (CR 701.15a)`)
              // No creature died, so Blood Artist must NOT have drained Seat 2!
              if (gw.teysa && rm.targeted) {
                assert.equal(game.seat(2).lifeTotal, 25, `${title}: regenerated creature did not die, Blood Artist must not trigger`)
              }
            }
            assertBoardInvariants(game, title)
            return [rc.name, rm.spell, ...(gw.rip ? ['Rest in Peace'] : []), ...(gw.teysa ? ['Teysa Karlov', 'Blood Artist'] : [])]
          },
        })
      }
    }
  }

  // A20b: Umbra / Totem Armor (CR 702.89a) vs Wrath of God ("can't be regenerated"), Murder, Blasphemous Act, and Languish (-4/-4)
  if (hasAll('Grizzly Bears')) {
    for (const umbra of umbraAuras) {
      for (const rm of removalKillModes) {
        const title = `A20b Umbra Armor [${umbra} on Grizzly Bears] vs ${rm.spell}`
        tasks.push({
          id: `A20b:${umbra}:${rm.id}`,
          tier: 'A',
          suite: 'A20-Replacement-Shields-Regen-Totem-Indestructible',
          title,
          run: () => {
            const spec = {
              seats: [
                {
                  id: 1,
                  life: 25,
                  battlefield: [{ name: 'Grizzly Bears', id: 'umbra-bear' }],
                  hand: [{ name: umbra, id: 'umbra-aura' }],
                },
                {
                  id: 2,
                  life: 25,
                  hand: [{ name: rm.spell, id: 'kill-spell' }],
                },
              ],
              turnState: { turnNumber: 4, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
            }
            const game = createMassBoardstate(cardMap, spec)
            game.refillMana()
            assert.equal(game.castFromHand(1, 'umbra-aura', { targetCardId: 'umbra-bear' }).ok, true)
            drainArena(game, 2010)
            assert.equal(game.find('umbra-aura')?.attachedToCardId, 'umbra-bear')

            // Advance/hand priority to Seat 2 (or cast Murder at instant / main phase on Seat 2's turn)
            game.state.activeSeatId = 2
            game.state.prioritySeatId = 2
            game.refillMana()
            const castRes = rm.targeted
              ? game.castFromHand(2, 'kill-spell', { targetCardId: 'umbra-bear' })
              : game.castFromHand(2, 'kill-spell')
            assert.equal(castRes.ok, true, castRes.error)
            drainArena(game, 2011)
            game.sba()
            drainArena(game, 2012)

            const bear = game.find('umbra-bear')
            const aura = game.find('umbra-aura')
            if (rm.zeroToughness) {
              // Grizzly Bears (2/2) + Hyena/Spider Umbra (+1/+1) = 3/3; Languish (-4/-4) -> -1/-1 -> 0-toughness SBA (not destruction!), so Umbra armor cannot save it!
              assert.equal(Boolean(bear), false, `${title}: -4/-4 0-toughness SBA must bypass Umbra armor`)
              assert.equal(Boolean(aura), false)
            } else {
              // CR 702.89a: Umbra armor replaces destruction EVEN against Wrath of God ("can't be regenerated")!
              // The Aura is destroyed instead, marked damage is removed, and the creature stays UNTAPPED!
              assert.equal(Boolean(bear), true, `${title}: Umbra armor must save Grizzly Bears from ${rm.spell}`)
              assert.equal(Boolean(aura), false, `${title}: ${umbra} must be destroyed instead (CR 702.89a)`)
              assert.equal(bear.damageMarked ?? 0, 0)
            }
            assertBoardInvariants(game, title)
            return ['Grizzly Bears', umbra, rm.spell]
          },
        })
      }
    }
  }

  // A20c: Regeneration removes attacking/blocking creature from combat (CR 701.15a)
  if (hasAll('River Boa', 'Murder')) {
    tasks.push({
      id: 'A20c:regen-removes-from-combat',
      tier: 'A',
      suite: 'A20-Replacement-Shields-Regen-Totem-Indestructible',
      title: 'A20c CR 701.15a: Regenerating an attacking River Boa against mid-combat Murder taps it and removes it from combat',
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, life: 20, battlefield: [{ name: 'River Boa', id: 'boa' }] },
            { id: 2, life: 20, hand: [{ name: 'Murder', id: 'murder' }] },
          ],
          turnState: { turnNumber: 4, step: 'declareAttackers', activeSeatId: 1, prioritySeatId: 1, attackers: [], blockers: [] },
        })
        assert.equal(declareAttacker(game.seats, game.state, 1, 'boa', 2).ok, true)
        assert.equal(game.state.attackers.length, 1)

        // Activate River Boa regeneration shield, then Seat 2 casts Murder on it
        game.refillMana()
        assert.equal(game.activate('boa', { seatId: 1, index: 0 }).ok, true)
        drainArena(game, 2020)

        game.state.prioritySeatId = 2
        game.refillMana()
        assert.equal(game.castFromHand(2, 'murder', { targetCardId: 'boa' }).ok, true)
        drainArena(game, 2021)

        assert.equal(Boolean(game.find('boa')), true)
        assert.equal(game.find('boa').rotation, 90)
        assert.equal(game.state.attackers.some((a) => a.cardId === 'boa'), false, 'Regenerated attacker must be removed from combat (CR 701.15a)')
        assertBoardInvariants(game, 'A20c')
        return ['River Boa', 'Murder']
      },
    })
  }

  // ============================================================================
  // Arena A21: Spell Target Legality on Resolution (CR 608.2b) — Partial vs Full Fizzle & Uncounterable Spells
  // ============================================================================
  // A21a: Single-target cantrips where sole target leaves battlefield in response -> complete fizzle (NO card draw!)
  const targetedCantrips = ['Repulse', 'Shelter', 'Zap', 'Crimson Wisps'].filter((n) => hasAll(n))
  if (hasAll('Grizzly Bears', 'Unsummon')) {
    for (const cantrip of targetedCantrips) {
      for (const vanishes of [false, true]) {
        const title = `A21a Cantrip [${cantrip}] sole-target-${vanishes ? 'illegal-FIZZLE-no-draw' : 'legal-resolves-and-draws'}`
        tasks.push({
          id: `A21a:${cantrip}:vanish-${vanishes}`,
          tier: 'A',
          suite: 'A21-Spell-Fizzle-Partial-Legality-And-Ward',
          title,
          run: () => {
            const game = createMassBoardstate(cardMap, {
              seats: [
                {
                  id: 1,
                  life: 20,
                  battlefield: [{ name: 'Grizzly Bears', id: 's1-bear' }],
                  hand: [{ name: cantrip, id: 'cantrip' }],
                  library: [
                    { name: 'Island', id: 'lib-1' },
                    { name: 'Island', id: 'lib-2' },
                  ],
                },
                {
                  id: 2,
                  life: 20,
                  battlefield: [{ name: 'Grizzly Bears', id: 's2-bear' }],
                  hand: [{ name: 'Unsummon', id: 'bounce' }],
                },
              ],
              turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
            })
            const targetId = cantrip === 'Shelter' || cantrip === 'Crimson Wisps' ? 's1-bear' : 's2-bear'
            game.refillMana()
            assert.equal(game.castFromHand(1, 'cantrip', { targetCardId: targetId }).ok, true)
            const libBefore = game.seat(1).mainDeck.length

            if (vanishes) {
              // Bounce the target in response so all targets of `cantrip` are illegal on resolution!
              game.state.prioritySeatId = 2
              game.refillMana()
              assert.equal(game.castFromHand(2, 'bounce', { targetCardId: targetId }).ok, true)
              game.resolve() // resolves Unsummon first (LIFO)
              assert.equal(Boolean(game.find(targetId)), false)
            }

            drainArena(game, 2101)
            if (vanishes) {
              // CR 608.2b: All targets illegal -> spell fails to resolve, does NOT draw a card, goes to graveyard!
              assert.equal(game.seat(1).mainDeck.length, libBefore, `${title}: fizzled cantrip must NOT draw a card (CR 608.2b)`)
              assert.equal(game.seat(1).graveyardCards.some((c) => c.id === 'cantrip'), true)
            } else {
              assert.equal(game.seat(1).mainDeck.length, libBefore - 1, `${title}: legal cantrip must draw 1 card`)
            }
            assertBoardInvariants(game, title)
            return [cantrip, 'Grizzly Bears', 'Unsummon']
          },
        })
      }
    }
  }

  // A21b: Multi-target spell (`Dual Shot` / `Twin Bolt` / `Electrolyze` / `Seeds of Strength`) where 1 of 2 targets vanishes -> STILL resolves on remaining legal target (CR 608.2b)!
  if (hasAll('Dual Shot', 'Grizzly Bears', 'Llanowar Elves', 'Unsummon')) {
    for (const whichRemoved of ['none', 'first-removed', 'both-removed']) {
      const title = `A21b Multi-target Dual Shot [${whichRemoved}] (CR 608.2b)`
      tasks.push({
        id: `A21b:DualShot:${whichRemoved}`,
        tier: 'A',
        suite: 'A21-Spell-Fizzle-Partial-Legality-And-Ward',
        title,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              {
                id: 1,
                life: 20,
                hand: [{ name: 'Dual Shot', id: 'dual-shot' }],
              },
              {
                id: 2,
                life: 20,
                battlefield: [
                  { name: 'Llanowar Elves', id: 'elf-1' },
                  { name: 'Llanowar Elves', id: 'elf-2' },
                ],
                hand: [
                  { name: 'Unsummon', id: 'u1' },
                  { name: 'Unsummon', id: 'u2' },
                ],
              },
            ],
            turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
          })
          game.refillMana()
          const def = getCardSpellDefinition(game.seat(1).handCards[0])
          const res = castSpell(
            game.seats,
            game.state,
            1,
            'dual-shot',
            def,
            { targetCardIds: ['elf-1', 'elf-2'] },
            getBattlefieldTriggeredAbilities,
          )
          assert.equal(res.ok, true, res.error)

          if (whichRemoved === 'first-removed' || whichRemoved === 'both-removed') {
            game.state.prioritySeatId = 2
            game.refillMana()
            assert.equal(game.castFromHand(2, 'u1', { targetCardId: 'elf-1' }).ok, true)
            game.resolve()
          }
          if (whichRemoved === 'both-removed') {
            game.state.prioritySeatId = 2
            game.refillMana()
            assert.equal(game.castFromHand(2, 'u2', { targetCardId: 'elf-2' }).ok, true)
            game.resolve()
          }

          drainArena(game, 2110)
          game.sba()

          if (whichRemoved === 'none') {
            assert.equal(Boolean(game.find('elf-1')), false)
            assert.equal(Boolean(game.find('elf-2')), false)
          } else if (whichRemoved === 'first-removed') {
            // CR 608.2b: elf-1 was bounced, elf-2 is still legal -> Dual Shot resolves and deals 1 lethal damage to elf-2!
            assert.equal(Boolean(game.find('elf-2')), false, `${title}: remaining legal target elf-2 must still take 1 damage`)
            assert.equal(game.seat(2).graveyardCards.some((c) => c.id === 'elf-2'), true)
          } else {
            assert.equal(game.seat(2).handCards.filter((c) => c.name === 'Llanowar Elves').length, 2)
          }
          assertBoardInvariants(game, title)
          return ['Dual Shot', 'Llanowar Elves', 'Unsummon']
        },
      })
    }
  }

  // A21c: "Can't be countered" (`Abrupt Decay`, `Banefire` at X=5) resists `Counterspell`, YET `Abrupt Decay` still fizzles if its target leaves!
  if (hasAll('Abrupt Decay', 'Counterspell', 'Grizzly Bears', 'Unsummon')) {
    for (const responseMode of ['counterspell-fails', 'target-bounced-fizzles']) {
      const title = `A21c Abrupt Decay vs [${responseMode}]`
      tasks.push({
        id: `A21c:AbruptDecay:${responseMode}`,
        tier: 'A',
        suite: 'A21-Spell-Fizzle-Partial-Legality-And-Ward',
        title,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              { id: 1, life: 20, hand: [{ name: 'Abrupt Decay', id: 'decay' }] },
              {
                id: 2,
                life: 20,
                battlefield: [{ name: 'Grizzly Bears', id: 'bear' }],
                hand: [
                  { name: 'Counterspell', id: 'cs' },
                  { name: 'Unsummon', id: 'bounce' },
                ],
              },
            ],
            turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
          })
          game.refillMana()
          assert.equal(game.castFromHand(1, 'decay', { targetCardId: 'bear' }).ok, true)
          const decayStackId = game.state.stack[0].id

          game.state.prioritySeatId = 2
          game.refillMana()
          if (responseMode === 'counterspell-fails') {
            assert.equal(game.castFromHand(2, 'cs', { stackObjectId: decayStackId }).ok, true)
            drainArena(game, 2120)
            game.sba()
            // Abrupt Decay can't be countered -> Grizzly Bears is STILL destroyed!
            assert.equal(Boolean(game.find('bear')), false)
            assert.equal(game.seat(2).graveyardCards.some((c) => c.id === 'bear'), true)
          } else {
            assert.equal(game.castFromHand(2, 'bounce', { targetCardId: 'bear' }).ok, true)
            drainArena(game, 2121)
            assert.equal(game.seat(2).handCards.some((c) => c.id === 'bear'), true)
            assert.equal(game.seat(1).graveyardCards.some((c) => c.id === 'decay'), true)
          }
          assertBoardInvariants(game, title)
          return ['Abrupt Decay', 'Counterspell', 'Grizzly Bears', 'Unsummon']
        },
      })
    }
  }

  // ============================================================================
  // Arena A22: Commander Zone Return, Cumulative `{2}` Tax, Partner Tax Isolation (CR 903.8),
  //            `Rooftop Storm` Free-Cast + Tax (CR 118.9d), & `Omniscience` Hand-Only Enforcement
  // ============================================================================
  const soloCommanders = [
    { name: 'Isamaru, Hound of Konda', baseColored: { white: 1 }, baseGeneric: 0, isZombie: false },
    { name: 'Talrand, Sky Summoner', baseColored: { blue: 2 }, baseGeneric: 2, isZombie: false },
    { name: 'Krenko, Mob Boss', baseColored: { red: 2 }, baseGeneric: 2, isZombie: false },
    { name: 'Wilhelt, the Rotcleaver', baseColored: { blue: 1, black: 1 }, baseGeneric: 2, isZombie: true },
    { name: 'Mikaeus, the Unhallowed', baseColored: { black: 3 }, baseGeneric: 3, isZombie: true },
  ].filter((c) => hasAll(c.name))

  // A22a: 1st, 2nd, 3rd Command-Zone casts (+{0}, +{2}, +{4}) + Rooftop Storm ({0} alt cost still pays +{2}*N tax per CR 118.9d!)
  if (hasAll('Murder', 'Rooftop Storm')) {
    for (const cmd of soloCommanders) {
      const freeModes = cmd.isZombie ? [false, true] : [false]
      for (const withRooftopStorm of freeModes) {
        const title = `A22a Commander Tax 1st/2nd/3rd Casts [${cmd.name}] [RooftopStorm=${withRooftopStorm}]`
        tasks.push({
          id: `A22a:${cmd.name}:rooftop-${withRooftopStorm}`,
          tier: 'A',
          suite: 'A22-Commander-Zone-Replacement-Tax-And-Partner',
          title,
          run: () => {
            const game = createMassBoardstate(cardMap, {
              seats: [
                {
                  id: 1,
                  life: 40,
                  commander: { name: cmd.name, id: 'cmd-1' },
                  battlefield: withRooftopStorm ? [{ name: 'Rooftop Storm', id: 'rooftop' }] : [],
                },
                {
                  id: 2,
                  life: 40,
                  hand: [
                    { name: 'Murder', id: 'm1' },
                    { name: 'Murder', id: 'm2' },
                  ],
                },
              ],
              turnState: { turnNumber: 4, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
            })

            for (let castNum = 0; castNum < 3; castNum += 1) {
              const taxGeneric = castNum * 2
              const expectedColored = withRooftopStorm ? {} : cmd.baseColored
              const expectedGeneric = (withRooftopStorm ? 0 : cmd.baseGeneric) + taxGeneric

              const cmdCard = game.seat(1).commanderCard
              assert.ok(cmdCard, `${title}: commander missing from command zone before cast #${castNum + 1}`)
              const def = getCardSpellDefinition(cmdCard)

              if (expectedGeneric > 0) {
                game.seat(1).manaCounters = {
                  white: 0, blue: 0, black: 0, red: 0, green: 0,
                  ...expectedColored,
                  colorless: expectedGeneric - 1,
                }
                game.state.prioritySeatId = 1
                const shortRes = castSpell(
                  game.seats,
                  game.state,
                  1,
                  'cmd-1',
                  def,
                  {},
                  getBattlefieldTriggeredAbilities,
                  { sourceZone: 'commander', ...(withRooftopStorm ? { useFreeCastStatic: true } : {}) },
                )
                assert.equal(shortRes.ok, false, `${title}: cast #${castNum + 1} should reject ${expectedGeneric - 1} generic mana when tax=${taxGeneric}`)
              }

              game.seat(1).manaCounters = {
                white: 0, blue: 0, black: 0, red: 0, green: 0,
                ...expectedColored,
                colorless: expectedGeneric,
              }
              game.state.prioritySeatId = 1
              const okRes = castSpell(
                game.seats,
                game.state,
                1,
                'cmd-1',
                def,
                {},
                getBattlefieldTriggeredAbilities,
                { sourceZone: 'commander', ...(withRooftopStorm ? { useFreeCastStatic: true } : {}) },
              )
              assert.equal(okRes.ok, true, `${title} cast #${castNum + 1}: ${okRes.error}`)
              drainArena(game, 2200 + castNum)
              assert.ok(game.find('cmd-1'), `${title}: commander should be on battlefield after cast #${castNum + 1}`)
              assert.equal(game.seat(1).commanderCastCounts?.['cmd-1'], castNum + 1)

              if (castNum < 2) {
                game.state.prioritySeatId = 2
                game.refillMana()
                assert.equal(game.castFromHand(2, `m${castNum + 1}`, { targetCardId: 'cmd-1' }).ok, true)
                drainArena(game, 2210 + castNum)
                if (!game.seat(1).commanderCard) {
                  assert.equal(moveCardToCommandZone(game.seats, { id: 'cmd-1', targetSeatId: 1, zone: 'commander' }).ok, true)
                }
                game.state.prioritySeatId = 1
              }
            }
            assertBoardInvariants(game, title)
            return [cmd.name, 'Murder', ...(withRooftopStorm ? ['Rooftop Storm'] : [])]
          },
        })
      }
    }
  }

  // A22c: Omniscience ("from your hand") rejects Command-Zone free-casts, but allows 0-mana cast after Commander is bounced to hand (CR 903.8: hand casts pay 0 tax!)
  if (hasAll('Talrand, Sky Summoner', 'Omniscience', 'Unsummon')) {
    tasks.push({
      id: 'A22c:omniscience-hand-vs-command-zone',
      tier: 'A',
      suite: 'A22-Commander-Zone-Replacement-Tax-And-Partner',
      title: 'A22c Omniscience rejects 0-mana Command-Zone cast ("from your hand") and casts bounced Commander from hand for 0 mana with 0 tax',
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 40,
              commander: { name: 'Talrand, Sky Summoner', id: 'talrand-cmd' },
              battlefield: [{ name: 'Omniscience', id: 'omni' }],
            },
            {
              id: 2,
              life: 40,
              hand: [{ name: 'Unsummon', id: 'bounce' }],
            },
          ],
          turnState: { turnNumber: 4, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
        })
        // 1. 0 mana from Command Zone with Omniscience MUST fail ("from your hand")!
        game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
        const def = getCardSpellDefinition(game.seat(1).commanderCard)
        const rejectCmd = castSpell(game.seats, game.state, 1, 'talrand-cmd', def, {}, getBattlefieldTriggeredAbilities, {
          sourceZone: 'commander',
          useFreeCastStatic: true,
        })
        assert.equal(rejectCmd.ok, false)

        // 2. Cast normally from Command Zone (sets commanderCastCounts = 1), bounce to hand, then cast from HAND for 0 mana (0 tax from hand per CR 903.8!)
        game.seat(1).manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 2 }
        assert.equal(
          castSpell(game.seats, game.state, 1, 'talrand-cmd', def, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'commander' }).ok,
          true,
        )
        drainArena(game, 2260)
        game.state.prioritySeatId = 2
        game.refillMana()
        assert.equal(game.castFromHand(2, 'bounce', { targetCardId: 'talrand-cmd' }).ok, true)
        drainArena(game, 2261)
        assert.equal(game.seat(1).handCards.some((c) => c.id === 'talrand-cmd'), true)

        game.state.prioritySeatId = 1
        game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
        const handFree = game.castFromHand(1, 'talrand-cmd', {}, { useFreeCastStatic: true })
        assert.equal(handFree.ok, true, handFree.error)
        drainArena(game, 2262)
        assert.ok(game.find('talrand-cmd'))
        assert.equal(game.seat(1).commanderCastCounts?.['talrand-cmd'], 1)
        assertBoardInvariants(game, 'A22c')
        return ['Talrand, Sky Summoner', 'Omniscience', 'Unsummon']
      },
    })
  }

  // A22b: Partner Commanders track `{2}` Commander Tax independently per partner (CR 903.8)!
  if (hasAll('Thrasios, Triton Hero', 'Vial Smasher the Fierce', 'Murder')) {
    tasks.push({
      id: 'A22b:partner-tax-isolation',
      tier: 'A',
      suite: 'A22-Commander-Zone-Replacement-Tax-And-Partner',
      title: 'A22b CR 903.8: Casting Thrasios twice (+{4} tax) leaves Partner Vial Smasher at +{0} tax on its first cast',
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 40,
              commander: { name: 'Thrasios, Triton Hero', id: 'partner-a' },
            },
            {
              id: 2,
              life: 40,
              hand: [{ name: 'Murder', id: 'm1' }],
            },
          ],
          turnState: { turnNumber: 4, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
        })
        // Attach Vial Smasher as Seat 1's partnerCommanderCard
        const vialBase = structuredClone(cardMap.get('Vial Smasher the Fierce'))
        game.seat(1).partnerCommanderCard = {
          ...vialBase,
          id: 'partner-b',
          ownerSeatId: 1,
          isCommander: true,
        }
        game.seat(1).commanderIds = ['partner-a', 'partner-b']

        // 1. Cast Thrasios ({G}{U} = 2 mana)
        game.seat(1).manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 1, colorless: 0 }
        assert.equal(
          castSpell(
            game.seats,
            game.state,
            1,
            'partner-a',
            getCardSpellDefinition(game.seat(1).commanderCard),
            {},
            getBattlefieldTriggeredAbilities,
            { sourceZone: 'commander' },
          ).ok,
          true,
        )
        drainArena(game, 2250)

        // Kill Thrasios and return to commanderCard slot
        game.state.prioritySeatId = 2
        game.refillMana()
        assert.equal(game.castFromHand(2, 'm1', { targetCardId: 'partner-a' }).ok, true)
        drainArena(game, 2251)
        if (!game.seat(1).commanderCard) {
          assert.equal(moveCardToCommandZone(game.seats, { id: 'partner-a', targetSeatId: 1, zone: 'commander' }).ok, true)
        }

        // 2. Cast Thrasios a 2nd time (requires {G}{U} + {2} tax = 4 mana)
        game.state.prioritySeatId = 1
        game.seat(1).manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 1, colorless: 2 }
        assert.equal(
          castSpell(
            game.seats,
            game.state,
            1,
            'partner-a',
            getCardSpellDefinition(game.seat(1).commanderCard),
            {},
            getBattlefieldTriggeredAbilities,
            { sourceZone: 'commander' },
          ).ok,
          true,
        )
        drainArena(game, 2252)
        assert.equal(game.seat(1).commanderCastCounts?.['partner-a'], 2)

        // 3. Cast Partner B (Vial Smasher: {1}{B}{R} = 3 mana, ZERO commander tax because Vial Smasher has 0 prior casts!)
        game.state.prioritySeatId = 1
        game.seat(1).manaCounters = { white: 0, blue: 0, black: 1, red: 1, green: 0, colorless: 1 }
        const vialRes = castSpell(
          game.seats,
          game.state,
          1,
          'partner-b',
          getCardSpellDefinition(game.seat(1).partnerCommanderCard),
          {},
          getBattlefieldTriggeredAbilities,
          { sourceZone: 'commander' },
        )
        assert.equal(vialRes.ok, true, `Vial Smasher 1st cast must pay 0 tax: ${vialRes.error}`)
        drainArena(game, 2253)
        assert.equal(game.seat(1).commanderCastCounts?.['partner-b'], 1)
        assert.ok(game.find('partner-a'))
        assert.ok(game.find('partner-b'))
        assertBoardInvariants(game, 'A22b')
        return ['Thrasios, Triton Hero', 'Vial Smasher the Fierce', 'Murder']
      },
    })
  }

  return tasks
}
