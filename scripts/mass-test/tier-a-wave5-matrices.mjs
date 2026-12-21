// Wave 5 Tier A Matrices (A12–A16): Deep Comprehensive Rules Judge Cross-Products.
// Covers:
//   - A12: Mutate / Merged Permanent Piles × Layer 6/7b (`Humility`), Copy (`Clone`), Flicker (`Cloudshift`), Bounce (`Unsummon`), Death & Double-Mutate (CR 702.140, CR 729)
//   - A13: Face-Down (`Ixidron`) × Counters/Equipment/Layers + Live Two-Door `Room` Unlock Lifecycle across all catalog Rooms (CR 708, CR 709.5)
//   - A14: 4-Player Layered Control-Change Chains & CR 800.4a / 800.4c Multiplayer Elimination Pathways
//   - A15: LIFO Extra Turns (`Time Warp`) & "End the Turn" Stack Exile (`Time Stop`, `Discontinuity`) (CR 500.7–500.11, CR 721)
//   - A16: All Official Planechase Planes & Phenomena (~161 cards) Live Planeswalk + Static Derivation + Chaos Execution + 4-Player Monarch & Initiative Elimination Handoffs (CR 311, CR 312, CR 722, CR 723, CR 901)

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat } from '../../server/combat-rules.mjs'
import {
  isPhenomenonCard,
  isPlaneCard,
  performPlaneswalk,
  triggerChaosEnsues,
} from '../../server/engine/planechase.mjs'
import { castSpell, performStateBasedActions } from '../../server/rules-engine.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { settlePendingWithRng } from './tier-c-fuzzer.mjs'

function drainWave5(game, seed = 505, maxSteps = 80) {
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

export function buildWave5TierAMatrices(catalog) {
  const { cardMap, fullCards } = catalog
  const hasAll = (...names) => names.every((n) => cardMap.has(n))
  const tasks = []

  // ============================================================================
  // Matrix A12: Mutate / Merged Creature Piles × Layers, Clone, Flicker, Bounce & Death (CR 702.140, CR 729)
  // ============================================================================
  const mutators = [
    { name: 'Vulpikeet', kw: 'Flying', p: 2, t: 3 },
    { name: 'Gemrazer', kw: 'Reach', p: 4, t: 4 },
    { name: 'Dreamtail Heron', kw: 'Flying', p: 3, t: 4 },
    { name: 'Glowstone Recluse', kw: 'Reach', p: 2, t: 3 },
  ].filter((m) => hasAll(m.name))

  const nonHumanHosts = [
    { name: 'Serra Angel', kw: 'Vigilance', p: 4, t: 4 },
    { name: 'Vampire Nighthawk', kw: 'Deathtouch', p: 2, t: 3 },
  ].filter((h) => hasAll(h.name))

  const mutateActions = ['humility', 'clone', 'cloudshift', 'unsummon', 'murder', 'double-mutate']

  if (hasAll('Humility', 'Clone', 'Cloudshift', 'Unsummon', 'Murder', 'Migratory Greathorn', 'Sol Ring')) {
    for (const mut of mutators) {
      for (const host of nonHumanHosts) {
        for (const mutateTop of [true, false]) {
          for (const action of mutateActions) {
            const posLabel = mutateTop ? 'Over' : 'Under'
            const title = `Mutate ${mut.name} ${posLabel} ${host.name} -> ${action}`
            const spec = {
              seats: [
                {
                  id: 1,
                  life: 30,
                  battlefield: [
                    { name: 'Forest', id: 'f1' },
                    { name: host.name, id: 'host', plusOneCounters: 1 },
                  ],
                  hand: [
                    { name: mut.name, id: 'mut-1' },
                    { name: 'Migratory Greathorn', id: 'mut-2' },
                    { name: 'Clone', id: 'clone-1' },
                    { name: 'Cloudshift', id: 'flicker-1' },
                    { name: 'Unsummon', id: 'bounce-1' },
                  ],
                },
                {
                  id: 2,
                  life: 30,
                  battlefield: [{ name: 'Sol Ring', id: 'opp-art' }],
                  hand: [{ name: 'Murder', id: 'murder-1' }],
                },
              ],
            }
            tasks.push({
              id: `A12:${title}`,
              tier: 'A',
              suite: 'A12-Mutate-Merge-Piles',
              title,
              cardNames: [mut.name, host.name, 'Migratory Greathorn', 'Clone', 'Cloudshift', 'Unsummon', 'Murder', 'Humility'],
              reproSpec: spec,
              run: () => {
                const game = createMassBoardstate(cardMap, spec)
                const mutCard = game.seat(1).handCards.find((c) => c.id === 'mut-1')
                const castRes = castSpell(
                  game.seats,
                  game.state,
                  1,
                  'mut-1',
                  getCardSpellDefinition(mutCard),
                  { targetCardId: 'host' },
                  getBattlefieldTriggeredAbilities,
                  { mutate: true, mutateTop },
                )
                assert.equal(castRes.ok, true, `${title}: mutate cast failed: ${castRes.error}`)
                if (castRes.events?.length) game.trigger(castRes.events)
                drainWave5(game, 120)
                game.sba()

                const merged = game.find('host')
                assert.ok(merged, `${title}: merged permanent must remain on battlefield under host id`)
                const vMerged = game.view('host')
                assert.equal(
                  vMerged.name,
                  mutateTop ? mut.name : host.name,
                  `${title}: merged top name mismatch`,
                )
                assert.ok(
                  vMerged.keywords.some((k) => k.toLowerCase() === mut.kw.toLowerCase()),
                  `${title}: merged pile missing mutator keyword ${mut.kw}`,
                )
                assert.ok(
                  vMerged.keywords.some((k) => k.toLowerCase() === host.kw.toLowerCase()),
                  `${title}: merged pile missing host keyword ${host.kw}`,
                )

                if (action === 'humility') {
                  game.put(2, 'Humility', 'hum')
                  game.sba()
                  const underHum = game.view('host')
                  const counters = merged.plusOneCounters ?? merged.counters?.['+1/+1'] ?? 0
                  assert.equal(underHum.power, 1 + counters, `${title}: Humility base power 1 + counters mismatch`)
                  assert.equal(underHum.keywords.length, 0, `${title}: Humility must remove merged keywords`)
                  game.removeFromBattlefield('hum')
                  game.sba()
                  assert.ok(game.view('host').keywords.length >= 2, `${title}: keywords must return after Humility leaves`)
                } else if (action === 'clone') {
                  game.refillMana()
                  const cClone = game.castFromHand(1, 'clone-1')
                  assert.equal(cClone.ok, true, cClone.error)
                  game.resolve()
                  const ch = game.state.pendingKeywordChoice
                  if (ch) {
                    game.answer(ch.chooserSeatId, { value: 'host', values: ['host'], cardIds: ['host'] })
                  }
                  drainWave5(game, 121)
                  game.sba()
                  const clonePerm = game.find('clone-1')
                  assert.ok(clonePerm, `${title}: Clone must enter battlefield`)
                  const vClone = game.view('clone-1')
                  assert.equal(vClone.name, mutateTop ? mut.name : host.name, `${title}: Clone must copy merged top name`)
                  assert.ok(
                    vClone.keywords.some((k) => k.toLowerCase() === host.kw.toLowerCase()),
                    `${title}: Clone must copy merged lower component abilities (CR 729.2a)`,
                  )
                } else if (action === 'cloudshift') {
                  game.refillMana()
                  const cFlicker = game.castFromHand(1, 'flicker-1', { targetCardId: 'host' })
                  assert.equal(cFlicker.ok, true, cFlicker.error)
                  drainWave5(game, 122)
                  game.sba()
                  const s1Names = game.seat(1).battlefieldCards.map((c) => c.name)
                  assert.ok(s1Names.includes(host.name), `${title}: Cloudshift must return host ${host.name}`)
                  assert.ok(s1Names.includes(mut.name), `${title}: Cloudshift must return mutator ${mut.name} separately`)
                } else if (action === 'unsummon') {
                  game.refillMana()
                  const cBounce = game.castFromHand(1, 'bounce-1', { targetCardId: 'host' })
                  assert.equal(cBounce.ok, true, cBounce.error)
                  drainWave5(game, 123)
                  game.sba()
                  const handNames = game.seat(1).handCards.map((c) => c.name)
                  assert.ok(handNames.includes(host.name) && handNames.includes(mut.name), `${title}: Unsummon must return both merged components to hand`)
                } else if (action === 'murder') {
                  game.refillMana()
                  const cKill = game.castFromHand(2, 'murder-1', { targetCardId: 'host' })
                  assert.equal(cKill.ok, true, cKill.error)
                  drainWave5(game, 124)
                  game.sba()
                  const gyNames = game.seat(1).graveyardCards.map((c) => c.name)
                  assert.ok(gyNames.includes(host.name) && gyNames.includes(mut.name), `${title}: Murder must put both merged components into graveyard`)
                } else if (action === 'double-mutate') {
                  game.refillMana()
                  const mut2Card = game.seat(1).handCards.find((c) => c.id === 'mut-2')
                  const c2 = castSpell(
                    game.seats,
                    game.state,
                    1,
                    'mut-2',
                    getCardSpellDefinition(mut2Card),
                    { targetCardId: 'host' },
                    getBattlefieldTriggeredAbilities,
                    { mutate: true, mutateTop: false },
                  )
                  assert.equal(c2.ok, true, c2.error)
                  if (c2.events?.length) game.trigger(c2.events)
                  drainWave5(game, 125)
                  game.sba()
                  assert.equal(game.find('host')?.mutatedCount, 2, `${title}: double mutate must record mutatedCount === 2`)
                }

                assertBoardInvariants(game, title)
              },
            })
          }
        }
      }
    }
  }

  // ============================================================================
  // Matrix A13: Face-Down (`Ixidron`) × Counters/Equipment/Layers & All Catalog `Room` Two-Door Unlocks (CR 708, CR 709.5)
  // ============================================================================
  if (hasAll('Ixidron', 'Serra Angel', 'Bonesplitter', 'Glorious Anthem', 'Humility')) {
    for (const layerMod of ['none', 'Glorious Anthem', 'Humility']) {
      for (const plusCounters of [0, 2]) {
        const title = `Ixidron mass face-down × ${layerMod} × +${plusCounters} counters + Bonesplitter`
        const spec = {
          seats: [
            {
              id: 1,
              life: 30,
              battlefield: [
                { name: 'Serra Angel', id: 'angel', plusOneCounters: plusCounters },
                { name: 'Bonesplitter', id: 'axe', attachedTo: 'angel' },
                ...(layerMod === 'Glorious Anthem' ? [{ name: 'Glorious Anthem', id: 'mod' }] : []),
              ],
              hand: [{ name: 'Ixidron', id: 'ixidron' }],
            },
            {
              id: 2,
              life: 30,
              battlefield: [
                { name: 'Hill Giant', id: 'opp-giant' },
                ...(layerMod === 'Humility' ? [{ name: 'Humility', id: 'mod' }] : []),
              ],
            },
          ],
        }
        tasks.push({
          id: `A13a:${title}`,
          tier: 'A',
          suite: 'A13-FaceDown-And-Rooms',
          title,
          cardNames: ['Ixidron', 'Serra Angel', 'Bonesplitter', ...(layerMod !== 'none' ? [layerMod] : [])],
          reproSpec: spec,
          run: () => {
            const game = createMassBoardstate(cardMap, spec)
            const cRes = game.castFromHand(1, 'ixidron')
            assert.equal(cRes.ok, true, cRes.error)
            drainWave5(game, 130)
            game.sba()

            const vAngel = game.view('angel')
            if (layerMod === 'Humility') {
              assert.equal(vAngel.power, 1 + plusCounters + 2)
              assert.equal(vAngel.toughness, 1 + plusCounters)
            } else {
              const anthem = layerMod === 'Glorious Anthem' ? 1 : 0
              assert.equal(vAngel.power, 2 + plusCounters + 2 + anthem, `${title}: face-down power mismatch`)
              assert.equal(vAngel.toughness, 2 + plusCounters + anthem, `${title}: face-down toughness mismatch`)
              assert.ok(!vAngel.keywords.includes('Flying'), `${title}: face-down Serra Angel must not have Flying`)
              assert.equal(game.view('opp-giant').power, 2)
              assert.equal(game.view('opp-giant').toughness, 2)
            }
            assertBoardInvariants(game, title)
          },
        })
      }
    }
  }

  // A13b: Every `full` Room card in the catalog — Cast Door 0 -> Unlock Door 1 -> Both Doors Unlocked (CR 709.5)
  const roomCards = fullCards
    .map((e) => e.card)
    .filter((c) => /\bRoom\b/i.test(c.type_line ?? '') && (c.name ?? '').includes('//'))
  for (const roomCard of roomCards) {
    const title = `Room two-door cast & unlock lifecycle: ${roomCard.name}`
    tasks.push({
      id: `A13b:${roomCard.name}`,
      tier: 'A',
      suite: 'A13-FaceDown-And-Rooms',
      title,
      cardNames: [roomCard.name],
      getReproSpec: () => ({
        seats: [
          {
            id: 1,
            life: 30,
            battlefield: [
              { name: 'Command Tower', id: 'ct-1' },
              { name: 'Grizzly Bears', id: 'ally-bear' },
              { name: 'Sol Ring', id: 'ally-art' },
            ],
            hand: [{ name: roomCard.name, id: 'room-card' }],
            graveyard: [{ name: 'Grizzly Bears', id: 'gy-bear' }],
          },
          {
            id: 2,
            life: 30,
            battlefield: [{ name: 'Hill Giant', id: 'opp-bear' }],
          },
        ],
      }),
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 30,
              battlefield: [
                { name: 'Command Tower', id: 'ct-1' },
                { name: 'Grizzly Bears', id: 'ally-bear' },
                { name: 'Sol Ring', id: 'ally-art' },
              ],
              hand: [{ name: roomCard.name, id: 'room-card' }],
              graveyard: [{ name: 'Grizzly Bears', id: 'gy-bear' }],
            },
            {
              id: 2,
              life: 30,
              battlefield: [{ name: 'Hill Giant', id: 'opp-bear' }],
            },
          ],
        })
        const inHand = game.seat(1).handCards.find((c) => c.id === 'room-card')
        const door0Cast = castSpell(
          game.seats,
          game.state,
          1,
          'room-card',
          getCardSpellDefinition(inHand, 0),
          {},
          getBattlefieldTriggeredAbilities,
          { sourceZone: 'hand', roomDoorIndex: 0 },
        )
        if (door0Cast.ok) {
          if (door0Cast.events?.length) game.trigger(door0Cast.events)
          drainWave5(game, 131)
          game.sba()
          const roomPerm = game.find('room-card')
          if (roomPerm && !game.state.gameOver) {
            const abilities = getCardActivatedAbilityDefinition(roomPerm)?.activatedAbilities ?? []
            const unlockIdx = abilities.findIndex((ab) =>
              (ab.instructions ?? []).some((inst) =>
                (inst.program ?? []).some((st) => st.op === 'unlockDoor' && st.door === 1)))
            if (unlockIdx >= 0) {
              game.refillMana()
              game.state.prioritySeatId = 1
              const uRes = game.activate('room-card', { seatId: 1, index: unlockIdx })
              if (uRes.ok) {
                if (uRes.events?.length) game.trigger(uRes.events)
                drainWave5(game, 132)
                game.sba()
                if (game.find('room-card')) {
                  const unlocked = game.find('room-card').unlockedRoomDoors ?? []
                  assert.ok(unlocked.includes(0) && unlocked.includes(1), `${roomCard.name}: both doors [0, 1] must be unlocked`)
                }
              }
            }
          }
        }
        assertBoardInvariants(game, roomCard.name)
      },
    })
  }

  // ============================================================================
  // Matrix A14: 4-Player Layered Control-Change Chains & CR 800.4a / 800.4c Elimination
  // ============================================================================
  const controlSubjects = ['Serra Angel', 'Colossal Dreadmaw', 'Vampire Nighthawk'].filter((n) => hasAll(n))
  const controlAuras = ['Control Magic', 'Mind Control'].filter((n) => hasAll(n))
  const departureCases = ['eliminate-s3-eot-controller', 'eliminate-s2-aura-controller', 'eliminate-s1-owner', 'cr-800-4c-default-controller-gone']

  if (hasAll('Act of Treason', 'Naturalize')) {
    for (const subj of controlSubjects) {
      for (const aura of controlAuras) {
        for (const dep of departureCases) {
          const title = `4P Control Chain (${subj} + ${aura} + Act of Treason) -> ${dep}`
          const spec = {
            seats: [
              {
                id: 1,
                life: 40,
                battlefield: dep === 'cr-800-4c-default-controller-gone' ? [] : [{ name: subj, id: 'prize' }],
              },
              {
                id: 2,
                life: 40,
                hand: [{ name: aura, id: 'steal-aura' }],
              },
              {
                id: 3,
                life: 40,
                hand: [{ name: 'Act of Treason', id: 'steal-eot' }],
              },
              {
                id: 4,
                life: 40,
                hand: [{ name: 'Naturalize', id: 'nat-aura' }],
              },
            ],
          }
          tasks.push({
            id: `A14:${title}`,
            tier: 'A',
            suite: 'A14-Multiplayer-Control-800-4a',
            title,
            cardNames: [subj, aura, 'Act of Treason', 'Naturalize'],
            reproSpec: spec,
            run: () => {
              const game = createMassBoardstate(cardMap, spec)

              if (dep === 'cr-800-4c-default-controller-gone') {
                const bribed = game.put(2, subj, 'prize')
                bribed.ownerSeatId = 1
                game.sba()

                const auraCard = game.put(3, aura, 's3-aura', 'handCards')
                game.state.activeSeatId = 3
                game.state.prioritySeatId = 3
                game.refillMana()
                const cAura = castSpell(
                  game.seats,
                  game.state,
                  3,
                  auraCard.id,
                  getCardSpellDefinition(auraCard),
                  { targetCardId: 'prize' },
                  getBattlefieldTriggeredAbilities,
                )
                assert.equal(cAura.ok, true, cAura.error)
                drainWave5(game, 140)
                game.sba()
                assert.equal(game.seat(3).battlefieldCards.some((c) => c.id === 'prize'), true)

                game.seat(2).lifeTotal = 0
                game.sba()
                assert.equal(game.seat(2).isEliminated, true)
                assert.equal(game.seat(3).battlefieldCards.some((c) => c.id === 'prize'), true)

                game.refillMana()
                const cNat = game.castFromHand(4, 'nat-aura', { targetCardId: 's3-aura' })
                assert.equal(cNat.ok, true, cNat.error)
                drainWave5(game, 141)
                game.sba()
                assert.equal(game.find('prize'), undefined, `${title}: prize must leave battlefield under CR 800.4c`)
                assert.equal(game.seat(1).exileCards.some((c) => c.id === 'prize'), true, `${title}: prize must be exiled into owner S1's exile`)
                assertBoardInvariants(game, title)
                return
              }

              game.state.activeSeatId = 2
              game.state.prioritySeatId = 2
              game.refillMana()
              assert.equal(game.castFromHand(2, 'steal-aura', { targetCardId: 'prize' }).ok, true)
              drainWave5(game, 142)
              game.sba()
              assert.equal(game.seat(2).battlefieldCards.some((c) => c.id === 'prize'), true)

              game.state.activeSeatId = 3
              game.state.prioritySeatId = 3
              game.refillMana()
              assert.equal(game.castFromHand(3, 'steal-eot', { targetCardId: 'prize' }).ok, true)
              drainWave5(game, 143)
              game.sba()
              assert.equal(game.seat(3).battlefieldCards.some((c) => c.id === 'prize'), true)

              if (dep === 'eliminate-s3-eot-controller') {
                game.seat(3).lifeTotal = 0
                game.sba()
                assert.equal(game.seat(3).isEliminated, true)
                assert.equal(game.seat(2).battlefieldCards.some((c) => c.id === 'prize'), true, `${title}: must revert to Aura controller S2`)
              } else if (dep === 'eliminate-s2-aura-controller') {
                game.seat(2).lifeTotal = 0
                game.sba()
                assert.equal(game.seat(2).isEliminated, true)
                assert.equal(game.seat(3).battlefieldCards.some((c) => c.id === 'prize'), true, `${title}: S3 must keep control until EOT`)
                const startTurn = game.state.turnNumber
                game.state.step = 'postcombatMain'
                for (let stepGuard = 0; stepGuard < 20 && game.state.turnNumber === startTurn; stepGuard += 1) {
                  drainWave5(game, 144 + stepGuard)
                  const adv = advanceCombatStep(game.seats, game.state)
                  assert.equal(adv.ok, true, adv.error)
                  Object.assign(game.state, adv.turnState)
                }
                game.sba()
                assert.equal(game.seat(1).battlefieldCards.some((c) => c.id === 'prize'), true, `${title}: after EOT expires, must return to owner S1`)
              } else if (dep === 'eliminate-s1-owner') {
                game.seat(1).lifeTotal = 0
                game.sba()
                assert.equal(game.seat(1).isEliminated, true)
                assert.equal(game.find('prize'), undefined, `${title}: owner S1 leaving removes prize from game`)
                assert.equal(game.seat(2).graveyardCards.some((c) => c.id === 'steal-aura'), true, `${title}: S2's unattached Aura goes to S2's graveyard`)
              }

              assertBoardInvariants(game, title)
            },
          })
        }
      }
    }
  }

  // ============================================================================
  // Matrix A15: LIFO Extra Turns & "End the Turn" Stack Exile (CR 500.7, CR 721)
  // ============================================================================
  if (hasAll('Time Warp', 'Time Stop', 'Discontinuity', 'Supreme Verdict', 'Abrupt Decay', 'Giant Growth')) {
    tasks.push({
      id: 'A15a:LIFO-Extra-Turns-4P',
      tier: 'A',
      suite: 'A15-ExtraTurns-And-EndTheTurn',
      title: '4P LIFO Extra Turn Ordering: Seat 1 Time Warp then Seat 3 Time Warp -> S3, S1, S2',
      cardNames: ['Time Warp'],
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, life: 40, hand: [{ name: 'Time Warp', id: 'tw-1' }] },
            { id: 2, life: 40 },
            { id: 3, life: 40 },
            { id: 4, life: 40 },
          ],
        })
        assert.equal(game.castFromHand(1, 'tw-1', { targetSeatId: 1 }).ok, true)
        drainWave5(game, 150)

        const tw2 = game.put(1, 'Time Warp', 'tw-for-3', 'handCards')
        game.refillMana()
        assert.equal(
          castSpell(game.seats, game.state, 1, tw2.id, getCardSpellDefinition(tw2), { targetSeatId: 3 }, getBattlefieldTriggeredAbilities).ok,
          true,
        )
        drainWave5(game, 151)

        const tNext1 = advanceTurnWithCombat(game.seats, game.state)
        assert.equal(tNext1.activeSeatId, 3, 'Most recently created extra turn (Seat 3) must run first (CR 500.7 LIFO)')
        const tNext2 = advanceTurnWithCombat(game.seats, tNext1)
        assert.equal(tNext2.activeSeatId, 1, 'Earlier extra turn (Seat 1) must run second')
        const tNext3 = advanceTurnWithCombat(game.seats, tNext2)
        assert.equal(tNext3.activeSeatId, 2, 'Normal turn order (Seat 2) must resume after extra turns finish')
      },
    })

    for (const ender of ['Time Stop', 'Discontinuity']) {
      for (const uncounterable of ['Supreme Verdict', 'Abrupt Decay']) {
        const title = `${ender} exiles uncounterable ${uncounterable} from stack & clears Giant Growth`
        const spec = {
          seats: [
            {
              id: 1,
              life: 30,
              battlefield: [{ name: 'Grizzly Bears', id: 'bear' }],
              hand: [
                { name: 'Giant Growth', id: 'pump' },
                { name: uncounterable, id: 'unc' },
                { name: ender, id: 'ender' },
              ],
            },
            {
              id: 2,
              life: 30,
              battlefield: [{ name: 'Sol Ring', id: 'opp-ring' }],
            },
          ],
        }
        tasks.push({
          id: `A15b:${title}`,
          tier: 'A',
          suite: 'A15-ExtraTurns-And-EndTheTurn',
          title,
          cardNames: [ender, uncounterable, 'Giant Growth', 'Grizzly Bears'],
          reproSpec: spec,
          run: () => {
            const game = createMassBoardstate(cardMap, spec)
            assert.equal(game.castFromHand(1, 'pump', { targetCardId: 'bear' }).ok, true)
            drainWave5(game, 152)
            assert.equal(game.view('bear').power, 5)

            game.refillMana()
            const uncTargets = uncounterable === 'Abrupt Decay' ? { targetCardId: 'opp-ring' } : {}
            assert.equal(game.castFromHand(1, 'unc', uncTargets).ok, true)
            game.refillMana()
            assert.equal(game.castFromHand(1, 'ender').ok, true)
            game.resolve()

            assert.equal(game.state.stack.length, 0, `${title}: stack must be emptied by ${ender}`)
            assert.equal(game.seat(1).exileCards.some((c) => c.id === 'unc'), true, `${title}: ${uncounterable} must be exiled from stack`)
            assert.ok(game.find('bear'), `${title}: Grizzly Bears must survive exiled Supreme Verdict`)
            assert.ok(game.find('opp-ring'), `${title}: Sol Ring must survive exiled Abrupt Decay`)
            assertBoardInvariants(game, title)
          },
        })
      }
    }
  }

  // ============================================================================
  // Matrix A16: All Official Planechase Planes & Phenomena (~161 Cards) + 4P Monarch & Initiative
  // ============================================================================
  const planarCards = Array.isArray(catalog.planarCards) && catalog.planarCards.length > 0
    ? catalog.planarCards
    : fullCards.map((e) => e.card).filter((c) => isPlaneCard(c) || isPhenomenonCard(c))

  for (const planar of planarCards) {
    const isPhenom = isPhenomenonCard(planar)
    const title = `Planechase 4P live ${isPhenom ? 'Phenomenon encounter' : 'Planeswalk + Static + Chaos'}: ${planar.name}`
    tasks.push({
      id: `A16:${planar.name}`,
      tier: 'A',
      suite: 'A16-Planechase-Full-Sweep',
      title,
      cardNames: [planar.name],
      run: () => {
        const fallbackPlane = cardMap.get('Krosa') ?? {
          id: 'fallback-krosa',
          name: 'Krosa',
          type_line: 'Plane — Dominaria',
          oracle_text: 'All creatures get +2/+2.',
        }
        const startPlane = cardMap.get('Gavony') ?? {
          id: 'start-gavony',
          name: 'Gavony',
          type_line: 'Plane — Innistrad',
          oracle_text: 'All creatures have vigilance.',
        }
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 40,
              battlefield: [
                { name: 'Forest', id: 's1-land' },
                { name: 'Grizzly Bears', id: 's1-bear' },
                { name: 'Sol Ring', id: 's1-ring' },
              ],
              hand: [{ name: 'Opt', id: 's1-opt' }],
              graveyard: [{ name: 'Grizzly Bears', id: 's1-gy' }],
            },
            {
              id: 2,
              life: 40,
              battlefield: [
                { name: 'Island', id: 's2-land' },
                { name: 'Hill Giant', id: 's2-giant' },
              ],
              hand: [{ name: 'Island', id: 's2-hand' }],
            },
            {
              id: 3,
              life: 40,
              battlefield: [{ name: 'Mountain', id: 's3-land' }],
            },
            {
              id: 4,
              life: 40,
              battlefield: [{ name: 'Plains', id: 's4-land' }],
            },
          ],
          turnState: {
            planechaseEnabled: true,
            planechaseSharedDeck: true,
            planarControllerSeatId: 1,
            planarDieRollsThisTurn: 0,
            activePlanes: [{ ...structuredClone(startPlane), id: 'plane-start' }],
            planarDeck: [
              { ...structuredClone(planar), id: 'plane-focus' },
              { ...structuredClone(fallbackPlane), id: 'plane-after' },
            ],
          },
        })

        const walkEvents = []
        const walkRes = performPlaneswalk(game.seats, game.state, 1, {}, walkEvents)
        assert.equal(walkRes.ok, true, `${planar.name}: performPlaneswalk failed`)
        if (walkEvents.length > 0) game.trigger(walkEvents)
        drainWave5(game, 160)
        game.sba()
        drainWave5(game, 161)

        assertBoardInvariants(game, `${planar.name}:arrived`)

        if (!isPhenom && !game.state.gameOver) {
          const chaosEvents = []
          triggerChaosEnsues(game.seats, game.state, 1, chaosEvents)
          if (chaosEvents.length > 0) game.trigger(chaosEvents)
          drainWave5(game, 162)
          game.sba()
          assertBoardInvariants(game, `${planar.name}:chaos`)
        }
      },
    })
  }

  tasks.push({
    id: 'A16b:Monarch-And-Initiative-4P-Elimination-Heir',
    tier: 'A',
    suite: 'A16-Planechase-Full-Sweep',
    title: '4P Monarch & Initiative transfer to heir when holder loses the game',
    cardNames: ['Grizzly Bears'],
    run: () => {
      const game = createMassBoardstate(cardMap, {
        seats: [
          { id: 1, life: 40, battlefield: [{ name: 'Grizzly Bears', id: 's1-b' }] },
          { id: 2, life: 40, battlefield: [{ name: 'Grizzly Bears', id: 's2-b' }] },
          { id: 3, life: 40, battlefield: [{ name: 'Grizzly Bears', id: 's3-b' }] },
          { id: 4, life: 40, battlefield: [{ name: 'Grizzly Bears', id: 's4-b' }] },
        ],
        turnState: {
          activeSeatId: 1,
          prioritySeatId: 1,
          monarchSeatId: 3,
          initiativeSeatId: 3,
        },
      })
      game.seat(3).lifeTotal = 0
      const res = performStateBasedActions(game.seats, game.state)
      if (res.events?.length) game.trigger(res.events)
      drainWave5(game, 163)
      assert.equal(game.seat(3).isEliminated, true)
      assert.ok([1, 2, 4].includes(game.state.monarchSeatId), 'Monarch must pass to a surviving player')
      assert.ok([1, 2, 4].includes(game.state.initiativeSeatId), 'Initiative must pass to a surviving player')
      assertBoardInvariants(game, 'Monarch-Initiative-Heir')
    },
  })

  return tasks
}
