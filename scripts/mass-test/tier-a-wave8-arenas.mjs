// Wave 8 Tier A Deep Comprehensive Rules Arenas (A23–A25).
//   - A23: Phasing (CR 702.26) — Direct & indirect phasing of attached Auras/Equipment (CR 702.26g),
//          counter & token retention across phase-out/phase-in (CR 702.26d), ETB/LTB trigger suppression,
//          boardwipe immunity while phased out, `Teferi's Protection` life-lock, and untap-step phase-in.
//   - A24: Modal, Kicker & Stack-Copy / Target-Redirection Chains (CR 700.2g, CR 707.10, CR 115.7) —
//          Modal charms/commands × `Twincast`/`Reverberate` mode preservation, Kicked vs Unkicked spells
//          × stack copies preserving `kicked` status, and mid-stack target redirection (`Deflection`, `Shunt`, `Deflecting Swat`).
//   - A25: Delayed & Reflexive/Copy Triggers + Cleanup Re-Entry (CR 603.7, CR 603.12, CR 514.2, CR 514.3a) —
//          Non-targeting delayed end-step/cleanup triggers through `Shroud`/`Protection`, Conspire/Casualty
//          copy-retargeting chains, and cleanup-step discard triggers (`Liliana's Caress`, `Megrim`) receiving priority.

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
} from '../../server/card-rules.mjs'
import { castSpell, queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../../server/rules-engine.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { settlePendingWithRng } from './tier-c-fuzzer.mjs'

function drainWave8(game, seed = 808, maxSteps = 80) {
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

export function buildWave8TierAArenas(catalog) {
  const { cardMap } = catalog
  const hasAll = (...names) => names.every((n) => cardMap.has(n))
  const tasks = []

  // ============================================================================
  // Arena A23: Phasing, Indirect Attachments, Tokens & Untap Phase-In (CR 702.26)
  // ============================================================================
  const phaseSpells = ['Reality Ripple', 'Slip Out the Back'].filter((s) => hasAll(s))
  const attachmentConfigs = [
    { id: 'unattached', equip: false, aura: false },
    ...(hasAll('Bonesplitter') ? [{ id: 'equipped', equip: true, aura: false }] : []),
    ...(hasAll('Pacifism') ? [{ id: 'enchanted', equip: false, aura: true }] : []),
    ...(hasAll('Bonesplitter', 'Pacifism') ? [{ id: 'equipped+enchanted', equip: true, aura: true }] : []),
  ]
  const tokenFlags = [
    { id: 'nontoken', isToken: false },
    { id: 'token-702-26d', isToken: true },
  ]

  for (const pSpell of phaseSpells) {
    for (const att of attachmentConfigs) {
      for (const tf of tokenFlags) {
        if (!hasAll('Grizzly Bears', 'Soul Warden', 'Blood Artist', 'Wrath of God')) continue
        const title = `A23a Phasing [${pSpell}] × ${att.id} × ${tf.id}`
        tasks.push({
          id: `A23a:${pSpell}:${att.id}:${tf.id}`,
          tier: 'A',
          suite: 'A23-Phasing-Attachments-Tokens-And-SBAs',
          title,
          run: () => {
            const spec = {
              seats: [
                {
                  id: 1,
                  life: 25,
                  battlefield: [
                    {
                      name: 'Grizzly Bears',
                      id: 'subject',
                      plusOneCounters: 2,
                      ...(tf.isToken ? { extra: { isToken: true } } : {}),
                    },
                    ...(att.equip ? [{ name: 'Bonesplitter', id: 'equip-1', attachedTo: 'subject' }] : []),
                    ...(att.aura ? [{ name: 'Pacifism', id: 'aura-1', attachedTo: 'subject' }] : []),
                  ],
                  hand: [{ name: pSpell, id: 'phase-spell' }],
                },
                {
                  id: 2,
                  life: 25,
                  battlefield: [
                    { name: 'Soul Warden', id: 'warden' },
                    { name: 'Blood Artist', id: 'artist' },
                  ],
                  hand: [{ name: 'Wrath of God', id: 'wrath' }],
                },
              ],
              turnState: { turnNumber: 4, step: 'precombatMain', activeSeatId: 2, prioritySeatId: 1 },
            }
            const game = createMassBoardstate(cardMap, spec)
            game.refillMana()

            const expectedCounters = pSpell === 'Slip Out the Back' ? 3 : 2
            const expectedGroupSize = 1 + (att.equip ? 1 : 0) + (att.aura ? 1 : 0)

            // Seat 1 phases out `subject` (Slip Out the Back puts +1/+1 counter first, then phases out)
            const castRes = game.castFromHand(1, 'phase-spell', { targetCardId: 'subject' })
            assert.equal(castRes.ok, true, castRes.error)
            drainWave8(game, 2301)

            // Verify subject + indirect attachments phased out together (CR 702.26g) without triggering Blood Artist!
            assert.equal(game.find('subject'), undefined, `${title}: subject should be phased out`)
            if (att.equip) assert.equal(game.find('equip-1'), undefined, `${title}: Bonesplitter must phase out indirectly`)
            if (att.aura) assert.equal(game.find('aura-1'), undefined, `${title}: Pacifism must phase out indirectly`)
            assert.equal(game.seat(1).phasedOutPermanentGroups?.length, 1)
            assert.equal(game.seat(1).phasedOutPermanentGroups[0].cards.length, expectedGroupSize)
            assert.equal(game.lifeOf(2), 25, `${title}: phasing out must NOT trigger dies/LTB lifegain`)

            // Seat 2 casts Wrath of God: kills Warden & Artist, but leaves Seat 1's phased-out group untouched!
            game.state.prioritySeatId = 2
            game.refillMana()
            assert.equal(game.castFromHand(2, 'wrath').ok, true)
            drainWave8(game, 2302)
            assert.equal(game.seat(2).battlefieldCards.length, 0)
            assert.equal(game.seat(1).phasedOutPermanentGroups.length, 1, `${title}: Wrath must not affect phased-out group`)

            // Advance from Seat 2's postcombatMain -> endStep -> cleanup into Seat 1's next turn untap step -> phased-out group phases back in!
            game.state.step = 'postcombatMain'
            for (let guard = 0; guard < 8 && !(game.state.activeSeatId === 1 && game.state.turnNumber >= 5); guard += 1) {
              game.advance(game.state.step, game.state.activeSeatId)
              drainWave8(game, 2303 + guard)
            }
            if (game.state.step === 'untap') {
              game.advance('untap', 1)
            }
            game.sba()

            assert.equal(game.seat(1).phasedOutPermanentGroups.length, 0, `${title}: group must phase back in on Seat 1 untap`)
            const restored = game.find('subject')
            assert.ok(restored, `${title}: subject (token=${tf.isToken}) must return on phase-in (CR 702.26d)`)
            assert.equal(restored.plusOneCounters, expectedCounters, `${title}: +1/+1 counters must be preserved across phasing`)
            if (att.equip) {
              assert.equal(game.find('equip-1')?.attachedToCardId, 'subject', `${title}: indirect Equipment attachment must remain attached`)
              assert.equal(game.view('subject').power, 2 + expectedCounters + 2)
            } else {
              assert.equal(game.view('subject').power, 2 + expectedCounters)
            }
            if (att.aura) {
              assert.equal(game.find('aura-1')?.attachedToCardId, 'subject', `${title}: indirect Aura attachment must remain attached`)
            }
            assertBoardInvariants(game, title)
            return [pSpell, 'Grizzly Bears', 'Soul Warden', 'Blood Artist', 'Wrath of God', ...(att.equip ? ['Bonesplitter'] : []), ...(att.aura ? ['Pacifism'] : [])]
          },
        })
      }
    }
  }

  // A23b: Teferi's Protection — all permanents phase out, life total can't change, protection from everything until next turn
  if (hasAll("Teferi's Protection", 'Grizzly Bears', 'Glorious Anthem', 'Lightning Bolt', 'Blasphemous Act')) {
    tasks.push({
      id: 'A23b:TeferisProtection:BoardPhasingAndLifeLock',
      tier: 'A',
      suite: 'A23-Phasing-Attachments-Tokens-And-SBAs',
      title: "A23b Teferi's Protection phases out board, locks life total, and phases back in on next untap",
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [
                { name: 'Grizzly Bears', id: 'bear-s1', plusOneCounters: 1 },
                { name: 'Glorious Anthem', id: 'anthem-s1' },
              ],
              hand: [{ name: "Teferi's Protection", id: 'tprot' }],
            },
            {
              id: 2,
              life: 20,
              battlefield: [{ name: 'Hill Giant', id: 'giant-s2' }],
              hand: [{ name: 'Blasphemous Act', id: 'bact' }],
            },
          ],
          turnState: { turnNumber: 4, step: 'precombatMain', activeSeatId: 2, prioritySeatId: 1 },
        })
        game.refillMana()
        assert.equal(game.castFromHand(1, 'tprot').ok, true)
        drainWave8(game, 2310)

        assert.equal(game.seat(1).battlefieldCards.length, 0, "Teferi's Protection must phase out all Seat 1 permanents")
        assert.equal((game.seat(1).phasedOutPermanentGroups?.length ?? 0) >= 1, true)
        assert.equal(game.seat(1).exileCards.some((c) => c.id === 'tprot'), true, "Teferi's Protection must exile itself on resolution")

        // Seat 2 casts Blasphemous Act -> wipes Seat 2's Hill Giant; Seat 1's phased-out permanents survive!
        game.state.prioritySeatId = 2
        game.refillMana()
        assert.equal(game.castFromHand(2, 'bact').ok, true)
        drainWave8(game, 2311)
        assert.equal(game.lifeOf(1), 20)

        // Advance from Seat 2's postcombatMain -> endStep -> cleanup to Seat 1's next turn -> Seat 1's permanents phase back in!
        game.state.step = 'postcombatMain'
        for (let guard = 0; guard < 8 && !(game.state.activeSeatId === 1 && game.state.turnNumber >= 5); guard += 1) {
          game.advance(game.state.step, game.state.activeSeatId)
          drainWave8(game, 2312 + guard)
        }
        if (game.state.step === 'untap') game.advance('untap', 1)
        game.sba()

        assert.ok(game.find('bear-s1'), 'Grizzly Bears must phase back in on Seat 1 untap')
        assert.ok(game.find('anthem-s1'), 'Glorious Anthem must phase back in on Seat 1 untap')
        assert.equal(game.view('bear-s1').power, 4)
        assertBoardInvariants(game, 'A23b:TeferisProtection')
        return ["Teferi's Protection", 'Grizzly Bears', 'Glorious Anthem', 'Blasphemous Act', 'Hill Giant']
      },
    })
  }

  // ============================================================================
  // Arena A24: Modal, Kicker, Stack Copies & Target Redirection (CR 700.2g, 707.10, 115.7)
  // ============================================================================
  const stackCopiers = ['Twincast', 'Reverberate'].filter((c) => hasAll(c))

  // A24a: Modal charms × stack copiers preserving chosen mode (CR 700.2g)
  for (const copier of stackCopiers) {
    if (hasAll('Boros Charm', 'Grizzly Bears')) {
      // Mode 0: 4 damage to target player -> copied = 8 total damage!
      tasks.push({
        id: `A24a:BorosCharm:mode0:${copier}`,
        tier: 'A',
        suite: 'A24-Modal-Kicker-Copy-And-Target-Redirection',
        title: `A24a Boros Charm (Mode 0: 4 dmg) × ${copier} preserves chosen mode -> 8 damage`,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              {
                id: 1,
                life: 20,
                hand: [
                  { name: 'Boros Charm', id: 'charm' },
                  { name: copier, id: 'copier' },
                ],
              },
              { id: 2, life: 20 },
            ],
            turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
          })
          game.refillMana()
          const c1 = castSpell(
            game.seats,
            game.state,
            1,
            'charm',
            getCardSpellDefinition(game.seat(1).handCards[0]),
            { targetSeatId: 2 },
            getBattlefieldTriggeredAbilities,
            { modeIndexes: [0] },
          )
          assert.equal(c1.ok, true, c1.error)
          const charmStackId = game.state.stack[0].id
          const c2 = game.castFromHand(1, 'copier', { stackObjectId: charmStackId })
          assert.equal(c2.ok, true, c2.error)
          // 1st resolve: copier puts `Boros Charm copy` onto stack; 2nd resolve: opens `copyTargets` choice -> keep Seat 2!
          game.resolve()
          game.resolve()
          if (game.state.pendingKeywordChoice) {
            const r = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'keep' }, getBattlefieldTriggeredAbilities)
            assert.equal(r.ok, true, r.error)
          }
          drainWave8(game, 2401)
          assert.equal(game.lifeOf(2), 12, `Expected 20 - 4 - 4 = 12 life with ${copier}, got ${game.lifeOf(2)}`)
          assertBoardInvariants(game, `A24a:BorosCharm:mode0:${copier}`)
          return ['Boros Charm', copier]
        },
      })

      // Mode 1: Permanents you control gain indestructible UEOT -> survives Wrath of God!
      if (hasAll('Wrath of God')) {
        tasks.push({
          id: `A24a:BorosCharm:mode1:${copier}`,
          tier: 'A',
          suite: 'A24-Modal-Kicker-Copy-And-Target-Redirection',
          title: `A24a Boros Charm (Mode 1: Indestructible) × ${copier} protects board from Wrath of God`,
          run: () => {
            const game = createMassBoardstate(cardMap, {
              seats: [
                {
                  id: 1,
                  life: 20,
                  battlefield: [{ name: 'Grizzly Bears', id: 'bear-1' }],
                  hand: [
                    { name: 'Boros Charm', id: 'charm' },
                    { name: copier, id: 'copier' },
                    { name: 'Wrath of God', id: 'wrath' },
                  ],
                },
                { id: 2, life: 20, battlefield: [{ name: 'Hill Giant', id: 'giant-2' }] },
              ],
              turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
            })
            game.refillMana()
            const c1 = castSpell(
              game.seats,
              game.state,
              1,
              'charm',
              getCardSpellDefinition(game.seat(1).handCards[0]),
              {},
              getBattlefieldTriggeredAbilities,
              { modeIndexes: [1] },
            )
            assert.equal(c1.ok, true, c1.error)
            const c2 = game.castFromHand(1, 'copier', { stackObjectId: game.state.stack[0].id })
            assert.equal(c2.ok, true, c2.error)
            drainWave8(game, 2402)

            assert.equal(game.view('bear-1').keywords.includes('Indestructible'), true)
            game.refillMana()
            assert.equal(game.castFromHand(1, 'wrath').ok, true)
            drainWave8(game, 2403)
            assert.ok(game.find('bear-1'), 'Indestructible Grizzly Bears must survive Wrath of God')
            assert.equal(game.find('giant-2'), undefined, 'Opponent Hill Giant must die to Wrath of God')
            assertBoardInvariants(game, `A24a:BorosCharm:mode1:${copier}`)
            return ['Boros Charm', copier, 'Wrath of God', 'Grizzly Bears', 'Hill Giant']
          },
        })
      }
    }
  }

  // A24b: Kicked vs Unkicked permanent & spell casts + stack copy preserving `kicked` (CR 707.10)
  const kickerCreatures = [
    { name: 'Academy Drake', counters: 2, lifeCost: 0 },
    { name: 'Phyrexian Scuta', counters: 2, lifeCost: 3 },
    { name: 'Pincer Spider', counters: 1, lifeCost: 0 },
  ].filter((k) => hasAll(k.name))

  for (const kc of kickerCreatures) {
    for (const kicked of [false, true]) {
      const title = `A24b Kicker [${kc.name}] kicked=${kicked}`
      tasks.push({
        id: `A24b:${kc.name}:kicked-${kicked}`,
        tier: 'A',
        suite: 'A24-Modal-Kicker-Copy-And-Target-Redirection',
        title,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              { id: 1, life: 20, hand: [{ name: kc.name, id: 'k-crea' }] },
              { id: 2, life: 20 },
            ],
            turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
          })
          game.refillMana()
          const def = getCardSpellDefinition(game.seat(1).handCards[0])
          const res = castSpell(
            game.seats,
            game.state,
            1,
            'k-crea',
            def,
            {},
            getBattlefieldTriggeredAbilities,
            kicked ? { costs: { optional: ['kicker'] } } : {},
          )
          assert.equal(res.ok, true, res.error)
          drainWave8(game, 2410)
          const perm = game.find('k-crea')
          assert.ok(perm)
          assert.equal(perm.plusOneCounters ?? 0, kicked ? kc.counters : 0)
          assert.equal(game.lifeOf(1), kicked ? 20 - kc.lifeCost : 20)
          assertBoardInvariants(game, title)
          return [kc.name]
        },
      })
    }
  }

  // Into the Roil kicked vs unkicked × Twincast / Reverberate (copy preserves kicked draw!)
  if (hasAll('Into the Roil', 'Grizzly Bears', 'Hill Giant')) {
    for (const copier of stackCopiers) {
      for (const kicked of [false, true]) {
        const title = `A24b Into the Roil (kicked=${kicked}) × ${copier} stack copy preserves kicked status`
        tasks.push({
          id: `A24b:IntoTheRoil:kicked-${kicked}:${copier}`,
          tier: 'A',
          suite: 'A24-Modal-Kicker-Copy-And-Target-Redirection',
          title,
          run: () => {
            const game = createMassBoardstate(cardMap, {
              seats: [
                {
                  id: 1,
                  life: 20,
                  hand: [
                    { name: 'Into the Roil', id: 'roil' },
                    { name: copier, id: 'copier' },
                  ],
                },
                {
                  id: 2,
                  life: 20,
                  battlefield: [
                    { name: 'Grizzly Bears', id: 'bear-a' },
                    { name: 'Hill Giant', id: 'giant-b' },
                  ],
                },
              ],
              turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
            })
            game.refillMana()
            const c1 = castSpell(
              game.seats,
              game.state,
              1,
              'roil',
              getCardSpellDefinition(game.seat(1).handCards[0]),
              { targetCardId: 'bear-a' },
              getBattlefieldTriggeredAbilities,
              kicked ? { costs: { optional: ['kicker'] } } : {},
            )
            assert.equal(c1.ok, true, c1.error)
            const c2 = game.castFromHand(1, 'copier', { stackObjectId: game.state.stack[0].id })
            assert.equal(c2.ok, true, c2.error)
            // 1st resolve: copier puts `Into the Roil copy` onto stack; 2nd resolve: opens `copyTargets` -> retarget copy to giant-b!
            game.resolve()
            game.resolve()
            if (game.state.pendingKeywordChoice) {
              const r = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'giant-b' }, getBattlefieldTriggeredAbilities)
              assert.equal(r.ok, true, r.error)
            }
            drainWave8(game, 2415)
            assert.equal(game.seat(2).battlefieldCards.length, 0, 'Both bear-a and giant-b must be bounced')
            assert.equal(game.seat(1).handCards.length, kicked ? 2 : 0, `${title}: expected ${kicked ? 2 : 0} cards drawn`)
            assertBoardInvariants(game, title)
            return ['Into the Roil', copier, 'Grizzly Bears', 'Hill Giant']
          },
        })
      }
    }
  }

  // A24c: Mid-stack target redirection (CR 115.7a / 115.7d)
  const redirectors = ['Deflection', 'Shunt', 'Bolt Bend'].filter((r) => hasAll(r))
  for (const redir of redirectors) {
    if (!hasAll('Murder', 'Grizzly Bears', 'Hill Giant', 'Prey Upon')) continue
    tasks.push({
      id: `A24c:Redirect:${redir}:Murder`,
      tier: 'A',
      suite: 'A24-Modal-Kicker-Copy-And-Target-Redirection',
      title: `A24c [${redir}] redirects opponent's Murder onto opponent's own creature & rejects 2-target Prey Upon`,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [{ name: 'Hill Giant', id: 'my-giant', plusOneCounters: 1 }], // Power 4 unlocks Bolt Bend {R} reduction too!
              hand: [
                { name: redir, id: 'redir' },
                { name: 'Prey Upon', id: 'prey' },
              ],
            },
            {
              id: 2,
              life: 20,
              battlefield: [{ name: 'Grizzly Bears', id: 'opp-bear' }],
              hand: [{ name: 'Murder', id: 'murder' }],
            },
          ],
          turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
        })
        game.refillMana()

        // Verify single-target redirector refuses 2-target Prey Upon (CR 115.7a)
        const preyCast = game.castFromHand(1, 'prey', { targetCardId: 'my-giant', secondTargetCardId: 'opp-bear' })
        assert.equal(preyCast.ok, true, preyCast.error)
        const illegalRedir = game.castFromHand(1, 'redir', { stackObjectId: game.state.stack[0].id })
        assert.equal(illegalRedir.ok, false, `${redir} must reject a spell with two targets`)
        drainWave8(game, 2420)
        // opp-bear died to 4/4 my-giant fighting 2/2 opp-bear; restore fresh opp-bear for Murder redirection test
        const game2 = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [{ name: 'Hill Giant', id: 'my-giant', plusOneCounters: 1 }],
              hand: [{ name: redir, id: 'redir' }],
            },
            {
              id: 2,
              life: 20,
              battlefield: [{ name: 'Grizzly Bears', id: 'opp-bear' }],
              hand: [{ name: 'Murder', id: 'murder' }],
            },
          ],
          turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 2, prioritySeatId: 2 },
        })
        game2.refillMana()
        const mCast = game2.castFromHand(2, 'murder', { targetCardId: 'my-giant' })
        assert.equal(mCast.ok, true, mCast.error)
        game2.state.prioritySeatId = 1
        game2.refillMana()
        const rCast = game2.castFromHand(1, 'redir', { stackObjectId: game2.state.stack[0].id })
        assert.equal(rCast.ok, true, rCast.error)
        // Resolve redirector (opp-bear is the only other creature, or choose opp-bear if prompted)
        game2.resolve()
        if (game2.state.pendingKeywordChoice) {
          resolvePendingKeywordChoice(game2.seats, game2.state, 1, { value: 'opp-bear' }, getBattlefieldTriggeredAbilities)
        }
        drainWave8(game2, 2421)
        assert.ok(game2.find('my-giant'), `${redir} must save my-giant from Murder`)
        assert.equal(game2.find('opp-bear'), undefined, `${redir} must redirect Murder to destroy opp-bear`)
        assertBoardInvariants(game2, `A24c:${redir}`)
        return [redir, 'Murder', 'Prey Upon', 'Hill Giant', 'Grizzly Bears']
      },
    })
  }

  // ============================================================================
  // Arena A25: Delayed Triggers, Conspire/Casualty Copy Chains & Cleanup Loops
  // ============================================================================
  // A25a: Act of Treason temporary control + untap + haste -> returns to owner at cleanup even through Shroud/Hexproof (CR 514.2)
  if (hasAll('Act of Treason', 'Hill Giant', 'Lightning Greaves')) {
    tasks.push({
      id: 'A25a:ActOfTreason:CleanupControlReturnThroughShroud',
      tier: 'A',
      suite: 'A25-Delayed-Reflexive-Triggers-And-Cleanup-Loops',
      title: 'A25a Act of Treason steals tapped creature, equips Lightning Greaves (Shroud), and still returns control at cleanup (CR 514.2)',
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [{ name: 'Lightning Greaves', id: 'greaves' }],
              hand: [{ name: 'Act of Treason', id: 'treason' }],
            },
            {
              id: 2,
              life: 20,
              battlefield: [{ name: 'Hill Giant', id: 'stolen-giant', tapped: true }],
            },
          ],
          turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
        })
        game.refillMana()
        assert.equal(game.castFromHand(1, 'treason', { targetCardId: 'stolen-giant' }).ok, true)
        drainWave8(game, 2501)

        // stolen-giant is now on Seat 1's battlefield, untapped, with Haste!
        assert.equal(game.seat(1).battlefieldCards.some((c) => c.id === 'stolen-giant'), true)
        assert.equal(game.find('stolen-giant')?.rotation, 0)
        assert.equal(game.view('stolen-giant').keywords.includes('Haste'), true)

        // Equip Lightning Greaves onto stolen-giant (grants Shroud!)
        const eqRes = game.activateKeyword(1, 'greaves', 'equip', { targetCardId: 'stolen-giant' })
        assert.equal(eqRes.ok, true, eqRes.error)
        drainWave8(game, 2502)
        assert.equal(game.view('stolen-giant').keywords.includes('Shroud'), true)

        // Advance from postcombatMain through endStep & cleanup into Seat 2's turn -> control of stolen-giant ends at cleanup despite Shroud!
        game.state.step = 'postcombatMain'
        for (let guard = 0; guard < 8 && game.state.activeSeatId === 1; guard += 1) {
          game.advance(game.state.step, 1)
          drainWave8(game, 2503 + guard)
        }
        assert.equal(game.seat(2).battlefieldCards.some((c) => c.id === 'stolen-giant'), true, 'stolen-giant must return to Seat 2 at cleanup')
        assertBoardInvariants(game, 'A25a:ActOfTreason')
        return ['Act of Treason', 'Lightning Greaves', 'Hill Giant']
      },
    })
  }

  // A25b: Conspire (`Burn Trail`) & Casualty (`Light 'Em Up`, `Cut of the Profits` X=2) copy & retarget chains
  if (hasAll('Burn Trail', 'Raging Goblin', 'Goblin Piker')) {
    for (const retarget of [false, true]) {
      tasks.push({
        id: `A25b:Conspire:BurnTrail:retarget-${retarget}`,
        tier: 'A',
        suite: 'A25-Delayed-Reflexive-Triggers-And-Cleanup-Loops',
        title: `A25b Conspire [Burn Trail] taps 2 red creatures & copies spell (retarget=${retarget})`,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              {
                id: 1,
                life: 20,
                battlefield: [
                  { name: 'Raging Goblin', id: 'gob-1' },
                  { name: 'Goblin Piker', id: 'gob-2' },
                ],
                hand: [{ name: 'Burn Trail', id: 'btrail' }],
              },
              { id: 2, life: 20 },
              { id: 3, life: 20 },
            ],
            turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
          })
          game.refillMana()
          const cRes = castSpell(
            game.seats,
            game.state,
            1,
            'btrail',
            getCardSpellDefinition(game.seat(1).handCards[0]),
            { targetSeatId: 2 },
            getBattlefieldTriggeredAbilities,
            { conspireCardIds: ['gob-1', 'gob-2'] },
          )
          assert.equal(cRes.ok, true, cRes.error)
          assert.equal(game.find('gob-1').rotation, 90)
          assert.equal(game.find('gob-2').rotation, 90)

          for (let guard = 0; guard < 16 && (game.state.stack.length > 0 || game.state.pendingKeywordChoice); guard += 1) {
            if (game.state.pendingKeywordChoice) {
              const r = resolvePendingKeywordChoice(
                game.seats,
                game.state,
                1,
                { value: retarget ? '3' : 'keep' },
                getBattlefieldTriggeredAbilities,
              )
              assert.equal(r.ok, true, r.error)
            } else {
              assert.equal(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok, true)
            }
          }
          if (retarget) {
            assert.equal(game.lifeOf(2), 17)
            assert.equal(game.lifeOf(3), 17)
          } else {
            assert.equal(game.lifeOf(2), 14)
            assert.equal(game.lifeOf(3), 20)
          }
          assertBoardInvariants(game, `A25b:Conspire:${retarget}`)
          return ['Burn Trail', 'Raging Goblin', 'Goblin Piker']
        },
      })
    }
  }

  if (hasAll('Cut of the Profits', 'Hill Giant')) {
    tasks.push({
      id: 'A25b:Casualty:CutOfTheProfits:X2',
      tier: 'A',
      suite: 'A25-Delayed-Reflexive-Triggers-And-Cleanup-Loops',
      title: 'A25b Casualty 3 [Cut of the Profits, X=2] sacrifices power-3 creature & copies X=2 -> 4 cards drawn, 4 life lost',
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [{ name: 'Hill Giant', id: 'sac-giant' }],
              hand: [{ name: 'Cut of the Profits', id: 'cut' }],
            },
            { id: 2, life: 20 },
          ],
          turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
        })
        game.refillMana()
        const cRes = castSpell(
          game.seats,
          game.state,
          1,
          'cut',
          getCardSpellDefinition(game.seat(1).handCards[0]),
          {},
          getBattlefieldTriggeredAbilities,
          { xValue: 2, casualtySacrificeCardId: 'sac-giant' },
        )
        assert.equal(cRes.ok, true, cRes.error)
        drainWave8(game, 2510)
        assert.equal(game.seat(1).handCards.length, 4)
        assert.equal(game.lifeOf(1), 16)
        assert.equal(game.seat(1).graveyardCards.some((c) => c.id === 'sac-giant'), true)
        assertBoardInvariants(game, 'A25b:Casualty:CutOfTheProfits')
        return ['Cut of the Profits', 'Hill Giant']
      },
    })
  }

  // A25c: Cleanup-step maximum-hand-size discard triggering discard watcher (`Liliana's Caress` / `Megrim`, CR 514.3a)
  for (const punisher of ["Liliana's Caress", 'Megrim'].filter((p) => hasAll(p))) {
    if (!hasAll('Island')) continue
    tasks.push({
      id: `A25c:CleanupDiscardTrigger:${punisher}`,
      tier: 'A',
      suite: 'A25-Delayed-Reflexive-Triggers-And-Cleanup-Loops',
      title: `A25c Cleanup 8->7 hand-size discard triggers [${punisher}] during cleanup (CR 514.3a)`,
      run: () => {
        const eightCards = Array.from({ length: 8 }, (_, idx) => ({ name: 'Island', id: `extra-h-${idx + 1}` }))
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, life: 20, hand: eightCards },
            { id: 2, life: 20, battlefield: [{ name: punisher, id: 'punisher' }] },
          ],
          turnState: { turnNumber: 3, step: 'endStep', activeSeatId: 1, prioritySeatId: 1 },
        })
        // Advance from endStep into cleanup -> Seat 1 must discard 1 card to reach max hand size 7
        game.advance('endStep', 1)
        drainWave8(game, 2520)
        if (game.state.step === 'cleanup') {
          // Pass through cleanup after discard trigger resolves -> advances to Seat 2's turn
          for (let g = 0; g < 6 && game.state.activeSeatId === 1; g += 1) {
            try {
              game.pass(game.state.prioritySeatId ?? 1)
            } catch {
              game.advance('cleanup', 1)
            }
            drainWave8(game, 2521 + g)
          }
        }
        assert.equal(game.seat(1).handCards.length, 7, 'Seat 1 must discard down to 7 cards in cleanup')
        assert.equal(game.lifeOf(1), 18, `${punisher} must deal 2 / cause 2 life loss from cleanup discard`)
        assertBoardInvariants(game, `A25c:${punisher}`)
        return [punisher, 'Island']
      },
    })
  }

  // A25d: Delayed end-step exile/return non-targeting resolution through Shroud & CR 400.7 zone-change no-op
  if (hasAll('Grizzly Bears', 'Lightning Greaves')) {
    tasks.push({
      id: 'A25d:DelayedEndStep:ShroudAndZoneChangeNoOp',
      tier: 'A',
      suite: 'A25-Delayed-Reflexive-Triggers-And-Cleanup-Loops',
      title: 'A25d Delayed end-step exile acts through Shroud (CR 603.7) and no-ops if permanent already left battlefield',
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [
                { name: 'Grizzly Bears', id: 'bear-shroud', extra: { exileAtNextEndStepTurnNumber: 3 } },
                { name: 'Lightning Greaves', id: 'greaves', attachedTo: 'bear-shroud' },
              ],
            },
            { id: 2, life: 20 },
          ],
          turnState: { turnNumber: 3, step: 'endStep', activeSeatId: 1, prioritySeatId: 1 },
        })
        assert.equal(game.view('bear-shroud').keywords.includes('Shroud'), true)
        const queued = queueTriggeredAbilities(game.seats, game.state, [{ type: 'end-step-begins', seatId: 1 }], getBattlefieldTriggeredAbilities)
        assert.equal(queued >= 1, true)
        drainWave8(game, 2530)
        assert.equal(game.find('bear-shroud'), undefined, 'Delayed end-step exile must exile Shroud permanent without targeting')
        assert.equal(game.seat(1).exileCards.some((c) => c.id === 'bear-shroud'), true)
        assertBoardInvariants(game, 'A25d:DelayedEndStep')
        return ['Grizzly Bears', 'Lightning Greaves']
      },
    })
  }

  return tasks
}
