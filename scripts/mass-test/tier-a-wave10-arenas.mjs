// Capstone Wave 10 Tier A Deep Comprehensive Rules Arenas (A29–A30).
//   - A29: Level Up, Class, Case, Read-Ahead Sagas & Prototype Progression Seams (CR 702.87, 716, 719, 702.155, 718) —
//          Sorcery-speed Level Up multi-band counter progression + Humility suppression; Class Level 1 -> 2 -> 3
//          sequential sorcery-speed unlocking & flicker reset; Case end-step To-Solve gating & Solved unlocks;
//          Read-Ahead Saga chapter entry selection skipping earlier chapters + Chapter III sacrifice SBA;
//          and Prototype colored/compact characteristics vs full colorless stats + flicker reset to default values.
//   - A30: Face-Down Lifecycle (Morph, Disguise, Manifest, Cloak) & CR 103.6 Pregame Actions —
//          Morph & Disguise (Ward {2}) face-down casting, +1/+1 counter retention & zero ETB trigger on special-action
//          turn-face-up; Manifest & Cloak creature turn-face-up vs Instant/Sorcery noncreature turn-face-up prohibition
//          (CR 701.40g / 701.58f); and CR 103.6 Pregame Leylines + Chancellors in clockwise starting-seat order
//          with hidden-information hygiene and CR 103.6b reveal-once enforcement.

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardRuleDefinition,
  getCardSpellDefinition,
  getPlayerStatics,
  refreshBattlefieldRuleEffects,
} from '../../server/card-rules.mjs'
import { answerKeywordChoice } from '../../server/combat-rules.mjs'
import { createContinuation, runContinuation } from '../../server/engine/interpreter.mjs'
import { lockInOpeningHand } from '../../server/engine/pregame.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  resolveTopOfStack,
} from '../../server/rules-engine.mjs'
import { getPublicTurnState } from '../../server/table-view.mjs'
import { getClassLevel } from '../../shared/class-level.ts'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { settlePendingWithRng } from './tier-c-fuzzer.mjs'

function drainWave10(game, seed = 1010, maxSteps = 80) {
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

export function buildWave10TierAArenas(catalog) {
  const { cardMap } = catalog
  const hasAll = (...names) => names.every((n) => cardMap.has(n))
  const tasks = []

  // ============================================================================
  // Arena A29: Level Up, Class, Case, Read-Ahead Sagas & Prototype (CR 702.87 / 716 / 719 / 702.155 / 718)
  // ============================================================================

  // A29a: Level Up multi-band progression & sorcery-speed gating (CR 702.87)
  for (const lvlSpec of [
    {
      name: 'Student of Warfare',
      baseP: 1,
      baseT: 1,
      midLevel: 2,
      midP: 3,
      midT: 3,
      midKw: 'First strike',
      maxLevel: 7,
      maxP: 4,
      maxT: 4,
      maxKw: 'Double strike',
    },
    {
      name: 'Caravan Escort',
      baseP: 1,
      baseT: 1,
      midLevel: 1,
      midP: 2,
      midT: 2,
      midKw: null,
      maxLevel: 5,
      maxP: 5,
      maxT: 5,
      maxKw: 'First strike',
    },
    {
      name: 'Halimar Wavewatch',
      baseP: 0,
      baseT: 3,
      midLevel: 1,
      midP: 0,
      midT: 6,
      midKw: null,
      maxLevel: 5,
      maxP: 6,
      maxT: 6,
      maxKw: 'Islandwalk',
    },
  ]) {
    if (!hasAll(lvlSpec.name, 'Humility')) continue
    const title = `CR 702.87 Level Up bands & Humility suppression: ${lvlSpec.name} (L0 -> L${lvlSpec.midLevel} -> L${lvlSpec.maxLevel})`
    tasks.push({
      id: `A29a:levelup-${lvlSpec.name}`,
      tier: 'A',
      suite: 'A29-Leveler-Class-Case-ReadAhead-And-Prototype',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, battlefield: [{ name: lvlSpec.name, id: 'lvl-c' }] },
            { id: 2 },
          ],
          turnState: { turnNumber: 2, step: 'upkeep', activeSeatId: 1, prioritySeatId: 1 },
        })
        // Level up is sorcery speed only (CR 702.87a): rejected during upkeep!
        const illegalUpkeep = activateKeywordAbility(
          game.seats,
          game.state,
          1,
          'lvl-c',
          'levelUp',
          undefined,
          [],
          [],
          undefined,
          getBattlefieldTriggeredAbilities,
        )
        assert.equal(illegalUpkeep.ok, false, `${title}: Level up must reject instant-speed upkeep activation`)

        game.state.step = 'precombatMain'
        assert.equal(game.view('lvl-c').power, lvlSpec.baseP)
        assert.equal(game.view('lvl-c').toughness, lvlSpec.baseT)

        for (let lv = 1; lv <= lvlSpec.maxLevel; lv += 1) {
          game.refillMana()
          const act = activateKeywordAbility(
            game.seats,
            game.state,
            1,
            'lvl-c',
            'levelUp',
            undefined,
            [],
            [],
            undefined,
            getBattlefieldTriggeredAbilities,
          )
          assert.equal(act.ok, true, `${title}: level ${lv} activation failed: ${act.error}`)
          game.resolve()
          assert.equal(game.find('lvl-c').levelCounters, lv)
          if (lv === lvlSpec.midLevel) {
            const midView = game.view('lvl-c')
            assert.equal(midView.power, lvlSpec.midP)
            assert.equal(midView.toughness, lvlSpec.midT)
            if (lvlSpec.midKw) assert.ok(midView.keywords.includes(lvlSpec.midKw))
          }
        }
        const topView = game.view('lvl-c')
        assert.equal(topView.power, lvlSpec.maxP)
        assert.equal(topView.toughness, lvlSpec.maxT)
        assert.ok(topView.keywords.some((k) => k.toLowerCase() === lvlSpec.maxKw.toLowerCase()))

        // Humility suppresses level abilities and sets base 1/1 while keeping levelCounters intact:
        const humTemplate = cardMap.get('Humility')
        game.seat(2).battlefieldCards.push({ ...structuredClone(humTemplate), id: 'hum', ownerSeatId: 2 })
        game.sba()
        assert.equal(game.view('lvl-c').power, 1)
        assert.equal(game.view('lvl-c').toughness, 1)
        assert.equal(
          game.view('lvl-c').keywords.some((k) => k.toLowerCase() === lvlSpec.maxKw.toLowerCase()),
          false,
        )
        assert.equal(game.find('lvl-c').levelCounters, lvlSpec.maxLevel)
        assertBoardInvariants(game, title)
        return [lvlSpec.name, 'Humility']
      },
    })
  }

  // A29b: Class Level 1 -> Level 2 -> Level 3 progression & Cloudshift reset (CR 716)
  if (hasAll('Wizard Class', 'Grizzly Bears', 'Island', 'Flicker of Fate')) {
    const title = 'CR 716 Class progression: Wizard Class L1 -> L2 (draw 2) -> L3 (+1/+1 counter on draw), sequential/sorcery gating & flicker reset to L1'
    tasks.push({
      id: 'A29b:wizard-class-lifecycle',
      tier: 'A',
      suite: 'A29-Leveler-Class-Case-ReadAhead-And-Prototype',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              battlefield: [{ name: 'Grizzly Bears', id: 'bear-1' }],
              hand: [
                { name: 'Wizard Class', id: 'wc' },
                { name: 'Flicker of Fate', id: 'flicker' },
              ],
              library: Array.from({ length: 10 }, () => 'Island'),
            },
            { id: 2 },
          ],
        })
        assert.equal(game.castFromHand(1, 'wc').ok, true)
        drainWave10(game, 10291)
        assert.equal(getClassLevel(game.find('wc')), 1)

        // Cannot skip directly to Level 3 (ability index 1) or level up during combat:
        assert.equal(activateLandAbility(game.seats, game.state, 1, 'wc', 1).ok, false)
        game.state.step = 'declareAttackers'
        assert.equal(activateLandAbility(game.seats, game.state, 1, 'wc', 0).ok, false)

        // Level 2 at sorcery speed draws 2 cards when triggered ability resolves:
        game.state.step = 'precombatMain'
        const handBeforeL2 = game.seat(1).handCards.length
        const l2 = activateLandAbility(game.seats, game.state, 1, 'wc', 0)
        assert.equal(l2.ok, true, l2.error)
        if (l2.events?.length) game.trigger(l2.events)
        drainWave10(game, 10292)
        assert.equal(getClassLevel(game.find('wc')), 2)
        assert.equal(game.seat(1).handCards.length, handBeforeL2 + 2)
        // Cannot activate Level 2 a second time:
        assert.equal(activateLandAbility(game.seats, game.state, 1, 'wc', 0).ok, false)

        // Level 3 unlocks "+1/+1 counter on target creature you control whenever you draw":
        game.refillMana()
        const l3 = activateLandAbility(game.seats, game.state, 1, 'wc', 1)
        assert.equal(l3.ok, true, l3.error)
        drainWave10(game, 10293)
        assert.equal(getClassLevel(game.find('wc')), 3)
        game.seat(1).handCards.push(game.seat(1).mainDeck.pop())
        game.trigger([{ type: 'card-drawn', seatId: 1, count: 1 }])
        if (game.state.pendingKeywordChoice) {
          game.answer(1, { value: 'bear-1', values: ['bear-1'], cardIds: ['bear-1'] })
        }
        drainWave10(game, 10294)
        assert.equal(game.find('bear-1').plusOneCounters, 1)

        // Flickering Wizard Class returns it as a new object at Level 1 (CR 400.7 / 716.2a):
        game.refillMana()
        assert.equal(game.castFromHand(1, 'flicker', { targetCardId: 'wc' }).ok, true)
        drainWave10(game, 10295)
        const flickeredWc = game.seat(1).battlefieldCards.find((c) => c.name === 'Wizard Class')
        assert.ok(flickeredWc)
        assert.equal(getClassLevel(flickeredWc), 1)
        assertBoardInvariants(game, title)
        return ['Wizard Class', 'Grizzly Bears', 'Flicker of Fate']
      },
    })
  }

  if (hasAll('Ranger Class')) {
    const title = 'CR 716 Class ETB & Level 2: Ranger Class creates 2/2 Wolf on entry and levels to L2'
    tasks.push({
      id: 'A29b:ranger-class-lifecycle',
      tier: 'A',
      suite: 'A29-Leveler-Class-Case-ReadAhead-And-Prototype',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, hand: [{ name: 'Ranger Class', id: 'rc' }] },
            { id: 2 },
          ],
        })
        assert.equal(game.castFromHand(1, 'rc').ok, true)
        drainWave10(game, 10296)
        assert.ok(game.seat(1).battlefieldCards.some((c) => c.name === 'Wolf' && c.isToken))
        assert.equal(getClassLevel(game.find('rc')), 1)
        game.refillMana()
        assert.equal(activateLandAbility(game.seats, game.state, 1, 'rc', 0).ok, true)
        drainWave10(game, 10297)
        assert.equal(getClassLevel(game.find('rc')), 2)
        assertBoardInvariants(game, title)
        return ['Ranger Class']
      },
    })
  }

  // A29c: Case To-Solve End-Step Gating & Solved Ability Unlocks (CR 719)
  if (hasAll('Case of the Locked Hothouse', 'Forest', 'Island')) {
    const title = 'CR 719 Case solving: Case of the Locked Hothouse stays unsolved at 6 lands, solves at 7 lands on end step & unlocks top-of-library play'
    tasks.push({
      id: 'A29c:case-locked-hothouse',
      tier: 'A',
      suite: 'A29-Leveler-Class-Case-ReadAhead-And-Prototype',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              hand: [{ name: 'Case of the Locked Hothouse', id: 'hothouse' }],
              library: Array.from({ length: 8 }, () => 'Island'),
            },
            { id: 2 },
          ],
        })
        assert.equal(game.castFromHand(1, 'hothouse').ok, true)
        drainWave10(game, 10298)
        assert.equal(Boolean(game.find('hothouse').isCaseSolved), false)

        const forestTemplate = cardMap.get('Forest')
        for (let i = 0; i < 6; i += 1) {
          game.seat(1).battlefieldCards.push({ ...structuredClone(forestTemplate), id: `f-${i}`, ownerSeatId: 1 })
        }
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        drainWave10(game, 10299)
        assert.equal(Boolean(game.find('hothouse').isCaseSolved), false, `${title}: 6 lands must not solve Case`)

        // Add 7th land -> end step solves Case and unlocks top-of-library look & play statics!
        game.seat(1).battlefieldCards.push({ ...structuredClone(forestTemplate), id: 'f-6', ownerSeatId: 1 })
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        drainWave10(game, 10300)
        assert.equal(game.find('hothouse').isCaseSolved, true)
        refreshBattlefieldRuleEffects(game.seats, game.state)
        const pStatics = getPlayerStatics(game.seats, game.state, 1)
        assert.equal(pStatics.additionalLandPlays, 1)
        assert.equal(pStatics.lookAtTopOfLibrary, true)
        assert.ok(pStatics.topOfLibraryPlayFilters.length >= 1)
        assertBoardInvariants(game, title)
        return ['Case of the Locked Hothouse', 'Forest']
      },
    })
  }

  if (hasAll('Case of the Stashed Skeleton', 'Murder', 'Island')) {
    const title = 'CR 719 Case Solved activation: Case of the Stashed Skeleton blocks activation while Skeleton lives, solves at end step after Skeleton dies, and tutors on sacrifice'
    tasks.push({
      id: 'A29c:case-stashed-skeleton',
      tier: 'A',
      suite: 'A29-Leveler-Class-Case-ReadAhead-And-Prototype',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              hand: [
                { name: 'Case of the Stashed Skeleton', id: 'skel-case' },
                { name: 'Murder', id: 'kill-skel' },
              ],
              library: Array.from({ length: 8 }, () => 'Island'),
            },
            { id: 2 },
          ],
        })
        assert.equal(game.castFromHand(1, 'skel-case').ok, true)
        drainWave10(game, 10301)
        const skelToken = game.seat(1).battlefieldCards.find((c) => c.name === 'Skeleton' && c.isToken)
        assert.ok(skelToken, `${title}: ETB must create suspected 2/1 Skeleton token`)
        // Solved activated ability cannot be activated before Case is solved:
        assert.equal(activateLandAbility(game.seats, game.state, 1, 'skel-case', 0).ok, false)
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        drainWave10(game, 10302)
        assert.equal(Boolean(game.find('skel-case').isCaseSolved), false)

        // Destroy the Skeleton -> end step solves Case -> Solved ability sacrifices Case & tutors a card to hand!
        game.refillMana()
        assert.equal(game.castFromHand(1, 'kill-skel', { targetCardId: skelToken.id }).ok, true)
        drainWave10(game, 10303)
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        drainWave10(game, 10304)
        assert.equal(game.find('skel-case').isCaseSolved, true)

        game.state.step = 'precombatMain'
        game.refillMana()
        const handBeforeTutor = game.seat(1).handCards.length
        const act = activateLandAbility(game.seats, game.state, 1, 'skel-case', 0)
        assert.equal(act.ok, true, act.error)
        drainWave10(game, 10305)
        assert.equal(game.find('skel-case'), undefined)
        assert.ok(game.seat(1).graveyardCards.some((c) => c.id === 'skel-case'))
        assert.equal(game.seat(1).handCards.length, handBeforeTutor + 1)
        assertBoardInvariants(game, title)
        return ['Case of the Stashed Skeleton', 'Murder']
      },
    })
  }

  // A29d: Read Ahead Sagas choosing Chapter I vs II vs III (CR 702.155 + CR 714.4)
  if (hasAll('Founding the Third Path', 'Shock', 'Island')) {
    for (const startChapter of [1, 2, 3]) {
      const title = `CR 702.155 Read Ahead Saga: Founding the Third Path entering at Chapter ${startChapter} skips earlier chapters`
      tasks.push({
        id: `A29d:read-ahead-founding-ch${startChapter}`,
        tier: 'A',
        suite: 'A29-Leveler-Class-Case-ReadAhead-And-Prototype',
        title,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              {
                id: 1,
                hand: [
                  { name: 'Founding the Third Path', id: 'founding' },
                  { name: 'Shock', id: 'hand-shock' },
                ],
                graveyard: [{ name: 'Shock', id: 'gy-shock' }],
                library: Array.from({ length: 10 }, () => 'Island'),
              },
              {
                id: 2,
                life: 20,
                library: Array.from({ length: 10 }, () => 'Island'),
              },
            ],
          })
          const res = castSpell(
            game.seats,
            game.state,
            1,
            'founding',
            getCardSpellDefinition(game.seat(1).handCards.find((c) => c.id === 'founding')),
            {},
            getBattlefieldTriggeredAbilities,
            { readAheadChapter: startChapter },
          )
          assert.equal(res.ok, true, res.error)
          if (res.events?.length) game.trigger(res.events)
          game.resolve() // Founding enters with `startChapter` lore counters

          if (startChapter === 1) {
            // Chapter I offers free cast of MV 1–2 instant/sorcery from hand (`hand-shock`):
            game.resolve()
            const offer = game.state.pendingKeywordChoice
            assert.equal(offer?.decision?.type, 'castOffer')
            drainWave10(game, 10311)
            assert.ok(game.find('founding'), `${title}: Saga stays on battlefield at Chapter I`)
          } else if (startChapter === 2) {
            // Chapter I was skipped! Only Chapter II (target player mills 4) triggered:
            if (game.state.pendingKeywordChoice) {
              game.answer(1, { value: '1', seatId: 1 })
            }
            drainWave10(game, 10312)
            assert.ok(game.seat(1).handCards.some((c) => c.id === 'hand-shock'), `${title}: Chapter I free cast must be skipped`)
            const totalMilled = game.seat(1).graveyardCards.length - 1 + game.seat(2).graveyardCards.length
            assert.equal(totalMilled, 4, `${title}: Chapter II must mill 4 cards`)
            assert.ok(game.find('founding'))
          } else {
            // Chapter III triggers & after resolution Saga has >= final chapter lore counters and is sacrificed (CR 714.4)!
            drainWave10(game, 10313)
            game.sba()
            assert.equal(game.find('founding'), undefined, `${title}: Chapter III Read Ahead must sacrifice Saga after resolving`)
            assert.ok(game.seat(1).graveyardCards.some((c) => c.id === 'founding'))
          }
          assertBoardInvariants(game, title)
          return ['Founding the Third Path', 'Shock']
        },
      })
    }
  }

  // A29e: Prototype compact colored stats vs full colorless stats & flicker reset (CR 718)
  for (const protoSpec of [
    { name: 'Autonomous Assembler', protoP: 2, protoT: 2, protoColor: 'W', fullP: 4, fullT: 5 },
    { name: 'Rootwire Amalgam', protoP: 2, protoT: 3, protoColor: 'G', fullP: 5, fullT: 5 },
    { name: 'Combat Thresher', protoP: 1, protoT: 1, protoColor: 'W', fullP: 3, fullT: 3 },
  ]) {
    if (!hasAll(protoSpec.name, 'Cloudshift', 'Island')) continue
    const title = `CR 718 Prototype & flicker reset: ${protoSpec.name} (${protoSpec.protoP}/${protoSpec.protoT} ${protoSpec.protoColor} -> Cloudshift -> ${protoSpec.fullP}/${protoSpec.fullT} colorless)`
    tasks.push({
      id: `A29e:prototype-${protoSpec.name}`,
      tier: 'A',
      suite: 'A29-Leveler-Class-Case-ReadAhead-And-Prototype',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              hand: [
                { name: protoSpec.name, id: 'proto-card' },
                { name: 'Cloudshift', id: 'blink' },
              ],
              library: Array.from({ length: 6 }, () => 'Island'),
            },
            { id: 2 },
          ],
        })
        const card = game.seat(1).handCards.find((c) => c.id === 'proto-card')
        const castRes = castSpell(
          game.seats,
          game.state,
          1,
          'proto-card',
          getCardSpellDefinition(card),
          {},
          getBattlefieldTriggeredAbilities,
          { prototype: true },
        )
        assert.equal(castRes.ok, true, castRes.error)
        if (castRes.events?.length) game.trigger(castRes.events)
        drainWave10(game, 10320)

        const protoDerived = game.view('proto-card')
        assert.equal(protoDerived.power, protoSpec.protoP)
        assert.equal(protoDerived.toughness, protoSpec.protoT)
        assert.deepEqual(protoDerived.colors, [protoSpec.protoColor])

        // Cloudshift flickers it -> returns as a non-prototyped full-size colorless artifact creature (CR 718.4)!
        game.refillMana()
        assert.equal(game.castFromHand(1, 'blink', { targetCardId: 'proto-card' }).ok, true)
        drainWave10(game, 10321)
        const returned = game.seat(1).battlefieldCards.find((c) => c.name === protoSpec.name)
        assert.ok(returned)
        const fullDerived = game.view(returned.id)
        assert.equal(fullDerived.power, protoSpec.fullP)
        assert.equal(fullDerived.toughness, protoSpec.fullT)
        assert.deepEqual(fullDerived.colors, [])
        assertBoardInvariants(game, title)
        return [protoSpec.name, 'Cloudshift']
      },
    })
  }

  // ============================================================================
  // Arena A30: Face-Down Lifecycle (Morph, Disguise, Manifest, Cloak) & CR 103.6 Pregame Actions
  // ============================================================================

  // A30a: Morph & Disguise Face-Down Cast, Ward {2}, Counter Retention & No-ETB Special Action Turn-Face-Up
  if (hasAll('Weathered Bodyguards', 'Soul Warden')) {
    const title = 'CR 708 / 702.37 Morph lifecycle: face-down 2/2 colorless cast, +1/+1 counter retention & zero Soul Warden ETB on turn-face-up'
    tasks.push({
      id: 'A30a:morph-weathered-bodyguards',
      tier: 'A',
      suite: 'A30-FaceDown-MorphDisguiseManifestCloak-And-PregameActions',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [{ name: 'Soul Warden', id: 'warden' }],
              hand: [{ name: 'Weathered Bodyguards', id: 'wb' }],
            },
            { id: 2, life: 20 },
          ],
        })
        const wbCard = game.seat(1).handCards[0]
        const castRes = castSpell(
          game.seats,
          game.state,
          1,
          'wb',
          getCardSpellDefinition(wbCard),
          {},
          getBattlefieldTriggeredAbilities,
          { morph: true },
        )
        assert.equal(castRes.ok, true, castRes.error)
        drainWave10(game, 10330)
        // Entering as a face-down 2/2 creature DOES trigger Soul Warden once (20 -> 21):
        assert.equal(game.seat(1).lifeTotal, 21)
        const bfWb = game.find('wb')
        assert.equal(bfWb.isMorphedFaceDown, true)
        bfWb.plusOneCounters = 2
        assert.equal(game.view('wb').power, 4)
        assert.equal(game.view('wb').toughness, 4)
        assert.deepEqual(game.view('wb').colors, [])

        // Insufficient mana ({2} instead of {3}{W}) cannot turn Weathered Bodyguards face up:
        game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
        assert.equal(
          activateKeywordAbility(game.seats, game.state, 1, 'wb', 'morph', undefined, getBattlefieldTriggeredAbilities).ok,
          false,
        )

        // Pay {3}{W} -> turns face up immediately (2/5 base + 2 counters = 4/7) without triggering Soul Warden again!
        game.seat(1).manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
        const upRes = activateKeywordAbility(game.seats, game.state, 1, 'wb', 'morph', undefined, getBattlefieldTriggeredAbilities)
        assert.equal(upRes.ok, true, upRes.error)
        drainWave10(game, 10331)
        assert.equal(bfWb.isMorphedFaceDown, undefined)
        assert.equal(game.view('wb').power, 4)
        assert.equal(game.view('wb').toughness, 7)
        assert.equal(game.seat(1).lifeTotal, 21, `${title}: turning face up must not fire ETB triggers`)
        assertBoardInvariants(game, title)
        return ['Weathered Bodyguards', 'Soul Warden']
      },
    })
  }

  if (hasAll('Dog Walker')) {
    const title = 'CR 702.168 Disguise lifecycle: face-down 2/2 creature has Ward {2}, turns face up via disguise & fires face-up token trigger'
    tasks.push({
      id: 'A30a:disguise-dog-walker',
      tier: 'A',
      suite: 'A30-FaceDown-MorphDisguiseManifestCloak-And-PregameActions',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, hand: [{ name: 'Dog Walker', id: 'dw' }] },
            { id: 2 },
          ],
        })
        const dwCard = game.seat(1).handCards[0]
        const castRes = castSpell(
          game.seats,
          game.state,
          1,
          'dw',
          getCardSpellDefinition(dwCard),
          {},
          getBattlefieldTriggeredAbilities,
          { disguise: true },
        )
        assert.equal(castRes.ok, true, castRes.error)
        drainWave10(game, 10332)
        const downView = game.view('dw')
        assert.equal(downView.power, 2)
        assert.equal(downView.toughness, 2)
        assert.ok(downView.keywords.some((k) => /^Ward\b/i.test(k)), `${title}: Disguised creature must have Ward {2}`)

        game.refillMana()
        const upRes = activateKeywordAbility(game.seats, game.state, 1, 'dw', 'disguise', undefined, getBattlefieldTriggeredAbilities)
        assert.equal(upRes.ok, true, upRes.error)
        if (upRes.events?.length) game.trigger(upRes.events)
        drainWave10(game, 10333)
        assert.equal(game.find('dw').isDisguisedFaceDown, undefined)
        assert.equal(game.view('dw').power, 3)
        assert.equal(game.view('dw').toughness, 1)
        const dogTokens = game.seat(1).battlefieldCards.filter((c) => c.name === 'Dog' && c.isToken)
        assert.equal(dogTokens.length, 2, `${title}: Dog Walker turning face up must create two 1/1 Dog tokens`)
        assertBoardInvariants(game, title)
        return ['Dog Walker']
      },
    })
  }

  // A30b: Manifest & Cloak Creature vs Instant/Sorcery Turn-Face-Up Rules (CR 701.40g & CR 701.58f)
  if (hasAll('Grizzly Bears', 'Lightning Bolt')) {
    for (const cloakMode of [false, true]) {
      for (const topCardName of ['Grizzly Bears', 'Lightning Bolt']) {
        const mechLabel = cloakMode ? 'Cloak' : 'Manifest'
        const isCreatureCard = topCardName === 'Grizzly Bears'
        const title = `CR ${cloakMode ? '701.58' : '701.40'} ${mechLabel} (${topCardName}): 2/2 face-down${cloakMode ? ' with Ward {2}' : ''}, ${isCreatureCard ? 'turns face up for mana cost' : 'refuses turning noncreature face up'}`
        tasks.push({
          id: `A30b:${mechLabel.toLowerCase()}-${isCreatureCard ? 'creature' : 'instant'}`,
          tier: 'A',
          suite: 'A30-FaceDown-MorphDisguiseManifestCloak-And-PregameActions',
          title,
          run: () => {
            const game = createMassBoardstate(cardMap, {
              seats: [{ id: 1 }, { id: 2 }],
            })
            const topCard = {
              ...structuredClone(cardMap.get(topCardName)),
              id: 'top-fd-card',
              ownerSeatId: 1,
            }
            game.seat(1).mainDeck.push(topCard)
            game.seat(1).deckCount = game.seat(1).mainDeck.length

            const cont = createContinuation([
              { op: 'manifestTop', player: 'you', ...(cloakMode ? { cloak: true } : {}) },
            ])
            const res = runContinuation(
              {
                seats: game.seats,
                turnState: game.state,
                stackObject: { id: 'stk-fd', controllerSeatId: 1, sourceCardId: 'src-fd' },
                events: [],
              },
              cont,
            )
            assert.equal(res.status, 'done')
            const bfCard = game.find('top-fd-card')
            assert.ok(bfCard)
            if (cloakMode) {
              assert.equal(bfCard.isCloakedFaceDown, true)
              assert.ok(game.view('top-fd-card').keywords.some((k) => /^Ward\b/i.test(k)))
            } else {
              assert.equal(bfCard.isManifestedFaceDown, true)
              assert.equal(game.view('top-fd-card').keywords.some((k) => /^Ward\b/i.test(k)), false)
            }
            assert.equal(game.view('top-fd-card').power, 2)
            assert.equal(game.view('top-fd-card').toughness, 2)

            game.refillMana()
            const turnUp = activateKeywordAbility(
              game.seats,
              game.state,
              1,
              'top-fd-card',
              'disguise',
              undefined,
              getBattlefieldTriggeredAbilities,
            )
            if (isCreatureCard) {
              assert.equal(turnUp.ok, true, turnUp.error)
              assert.equal(bfCard.isManifestedFaceDown, undefined)
              assert.equal(bfCard.isCloakedFaceDown, undefined)
              assert.equal(game.view('top-fd-card').name, 'Grizzly Bears')
              assert.equal(game.view('top-fd-card').keywords.some((k) => /^Ward\b/i.test(k)), false)
            } else {
              assert.equal(turnUp.ok, false, `${title}: Instant/Sorcery must not turn face up via ${mechLabel}`)
              assert.equal(Boolean(bfCard.isManifestedFaceDown || bfCard.isCloakedFaceDown), true)
            }
            assertBoardInvariants(game, title)
            return [topCardName]
          },
        })
      }
    }
  }

  // A30c: CR 103.6 Pregame Window — 4-Player Clockwise Leylines + Chancellors + Hidden-Information Redaction
  if (hasAll('Leyline of Sanctity', 'Leyline of Vitality', 'Leyline of Anticipation', 'Chancellor of the Dross', 'Island')) {
    for (const startingSeatId of [1, 2, 4]) {
      const title = `CR 103.6 4P Pregame Window (startingSeat=${startingSeatId}): clockwise Leylines + Chancellor of the Dross reveal-once & Turn-1 upkeep drain`
      tasks.push({
        id: `A30c:pregame-4p-start-${startingSeatId}`,
        tier: 'A',
        suite: 'A30-FaceDown-MorphDisguiseManifestCloak-And-PregameActions',
        title,
        run: () => {
          const makePregameCard = (name, id, ownerSeatId) => {
            const c = { ...structuredClone(cardMap.get(name)), id, ownerSeatId }
            const ruleDef = getCardRuleDefinition(c)
            if (ruleDef) c.rulesDefinition = ruleDef
            return c
          }
          const makeFiller = (seatId, count) =>
            Array.from({ length: count }, (_, idx) => makePregameCard('Island', `isl-s${seatId}-${idx}`, seatId))

          const seats = [1, 2, 3, 4].map((id) => ({
            id,
            ownerSocketId: `sock-${id}`,
            resumeToken: `tok-${id}`,
            occupied: true,
            isEliminated: false,
            lifeTotal: 40,
            startingLifeTotal: 40,
            poisonCounters: 0,
            energyCounters: 0,
            manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
            endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
            snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
            landManaProvenance: [],
            handCards:
              id === 1
                ? [
                  makePregameCard('Leyline of Vitality', 'ley-s1', 1),
                  makePregameCard('Chancellor of the Dross', 'dross-s1', 1),
                  ...makeFiller(1, 5),
                ]
                : id === 2
                  ? [makePregameCard('Leyline of Sanctity', 'ley-s2', 2), ...makeFiller(2, 6)]
                  : id === 3
                    ? [makePregameCard('Leyline of Anticipation', 'ley-s3', 3), ...makeFiller(3, 6)]
                    : makeFiller(4, 7),
            handCount: 7,
            mainDeck: makeFiller(id, 12),
            deckCount: 12,
            battlefieldCards: [],
            battlefieldCount: 0,
            graveyardCards: [],
            graveyardCount: 0,
            exileCards: [],
            exileCount: 0,
          }))

          let state = {
            ...createRulesRuntimeState(),
            gameStarted: true,
            rulesEnabled: true,
            mulliganWindowOpen: true,
            startingSeatId,
          }

          for (const id of [1, 2, 3, 4]) {
            const lockRes = lockInOpeningHand(seats, state, id, {
              startingSeatId,
              triggerDefinitions: getBattlefieldTriggeredAbilities,
            })
            assert.equal(lockRes.ok, true, lockRes.error)
            if (lockRes.turnState) state = lockRes.turnState
          }

          // Public turnState must hide private pregameWindow and pendingKeywordChoice while exposing pregameStatus!
          const pub = getPublicTurnState(state)
          assert.equal(pub.pregameWindow, undefined)
          assert.equal(pub.pendingKeywordChoice, undefined)
          assert.equal(pub.pregameStatus?.active, true)

          // Resolve every seat's pregame prompts: Seat 1 reveals Chancellor + puts Leyline, Seat 2 puts Leyline, Seat 3 declines!
          for (let guard = 0; guard < 12 && state.pendingKeywordChoice; guard += 1) {
            const ch = state.pendingKeywordChoice
            const opts = (ch.decision?.options ?? []).map((o) => o.value)
            let pick = 'decline'
            if (ch.chooserSeatId === 1) {
              pick = opts.includes('dross-s1') ? 'dross-s1' : opts.includes('ley-s1') ? 'ley-s1' : 'decline'
            } else if (ch.chooserSeatId === 2 && opts.includes('ley-s2')) {
              pick = 'ley-s2'
            } else if (ch.chooserSeatId === 3) {
              pick = 'decline'
            }
            const ans = answerKeywordChoice(seats, state, ch.chooserSeatId, { value: pick }, getBattlefieldTriggeredAbilities)
            assert.equal(ans.ok, true, ans.error)
            state = ans.turnState
          }

          // Turn 1 begins in startingSeatId's upkeep!
          assert.equal(state.turnNumber, 1)
          assert.equal(state.activeSeatId, startingSeatId)
          assert.equal(state.step, 'upkeep')
          assert.ok(seats[0].battlefieldCards.some((c) => c.id === 'ley-s1'))
          assert.ok(seats[1].battlefieldCards.some((c) => c.id === 'ley-s2'))
          assert.equal(seats[2].battlefieldCards.length, 0, `${title}: declined Leyline stays in Seat 3's hand`)
          assert.ok(seats[2].handCards.some((c) => c.id === 'ley-s3'))

          // Resolve Chancellor of the Dross Turn-1 upkeep trigger (each opponent loses 3 life -> 37; Seat 1 gains 9 life -> 49)!
          assert.equal(state.stack.length, 1)
          const res = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
          assert.equal(res.ok, true, res.error)
          assert.equal(seats[0].lifeTotal, 49)
          assert.equal(seats[1].lifeTotal, 37)
          assert.equal(seats[2].lifeTotal, 37)
          assert.equal(seats[3].lifeTotal, 37)
          return ['Leyline of Sanctity', 'Leyline of Vitality', 'Leyline of Anticipation', 'Chancellor of the Dross']
        },
      })
    }
  }

  return tasks
}
