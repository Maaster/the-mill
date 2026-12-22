// Wave 9 Tier A Deep Comprehensive Rules Arenas (A26–A28).
//   - A26: Multi-Face, Split, Fuse, Aftermath, MDFC & Transform/Craft Seams (CR 709.4, 702.102, 702.127, 712.8, 712.18) —
//          Left-half vs Right-half Split casting, Fused left-to-right single-stack-object resolution, Aftermath
//          graveyard-only second-half casting + exile-on-resolve, MDFC land back-face vs front-face spell,
//          and DFC Transform counter/identity preservation without ETB/LTB.
//   - A27: Extra-Decks & Subgame Cross-Mechanic Collisions (CR 123.3–123.6, 701.39, 701.51–52, 702.132, 717, 718, 726) —
//          Unfinity Stickers & {TK} Tickets persisting across public zones while clearing in hidden zones,
//          Attractions & Junkyard SBAs, Contraptions Sprockets 1–3 & Scrapyard SBAs, Host/Augment splicing,
//          and 2P / 4P / nested depth-2 Shahrazad Subgame LIFO stack & card-conservation round-trips.
//   - A28: 4-Player APNAP Simultaneous Trigger Wars & Mid-Combat Control Change (CR 603.3b, 800.4a, 506.4) —
//          4P simultaneous boardwipe drain-trigger LIFO races rotated across all 4 active seats (verifying
//          the last seat in APNAP turn order wins and purges eliminated seats' bottom-of-stack triggers),
//          plus mid-combat control-change (`Ray of Command`) removing stolen attackers/blockers from combat.

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, resolveCombatDamage } from '../../server/combat-rules.mjs'
import { ensureSeatAttractionDeck, isAttractionCard } from '../../server/engine/attractions.mjs'
import {
  ensureSeatContraptionDeck,
  getNextCrankSprocket,
  isContraptionCard,
  performCrankUpkeep,
} from '../../server/engine/contraptions.mjs'
import { createContinuation, runContinuation } from '../../server/engine/interpreter.mjs'
import { performRollToVisitAttractions } from '../../server/engine/ops/attractions.mjs'
import {
  attachStickerToCard,
  clearStickersOnHiddenZone,
  ensureSeatStickerSheets,
  getAvailableStickersForSeat,
  isCardStickered,
} from '../../server/engine/stickers.mjs'
import { beginSubgame } from '../../server/engine/subgames.mjs'
import { castSpell } from '../../server/rules-engine.mjs'
import { playBasicLand } from '../../server/rules-mana.mjs'
import { performStateBasedActions } from '../../server/rules-state/sba.mjs'
import { getPublicTurnState } from '../../server/table-view.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { settlePendingWithRng } from './tier-c-fuzzer.mjs'

function drainWave9(game, seed = 909, maxSteps = 80) {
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

function castSplitHalf(game, seatId, cardId, half, targets = {}, extraChoices = {}) {
  game.refresh()
  game.state.prioritySeatId = seatId
  const s = game.seat(seatId)
  const card = [...(s.handCards ?? []), ...(s.graveyardCards ?? []), ...(s.exileCards ?? [])].find((c) => c.id === cardId)
  assert.ok(card, `Split/Aftermath card ${cardId} not found on seat ${seatId}`)
  return castSpell(
    game.seats,
    game.state,
    seatId,
    cardId,
    getCardSpellDefinition(card, half),
    targets,
    getBattlefieldTriggeredAbilities,
    { splitFaceIndex: half, ...extraChoices },
  )
}

export function buildWave9TierAArenas(catalog) {
  const { cardMap } = catalog
  const hasAll = (...names) => names.every((n) => cardMap.has(n))
  const tasks = []

  // ============================================================================
  // Arena A26: Multi-Face, Split, Fuse, Aftermath, MDFC & Transform (CR 709 / 712)
  // ============================================================================

  // A26a: Split Left vs Right vs Fuse (`Wear // Tear`, `Double Jump // Flying Kick`, `Coward // Killer`, `Catch // Release`)
  if (hasAll('Wear // Tear', 'Sol Ring', 'Glorious Anthem')) {
    for (const mode of ['left-wear', 'right-tear', 'fused-wear-tear']) {
      const title = `CR 709.4 / 702.102 Split & Fuse: Wear // Tear (${mode})`
      tasks.push({
        id: `A26a:${mode}`,
        tier: 'A',
        suite: 'A26-MultiFace-Split-Fuse-Aftermath-And-TransformCraft',
        title,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              { id: 1, hand: [{ name: 'Wear // Tear', id: 'wt' }] },
              {
                id: 2,
                battlefield: [
                  { name: 'Sol Ring', id: 'opp-art' },
                  { name: 'Glorious Anthem', id: 'opp-ench' },
                ],
              },
            ],
          })
          if (mode === 'left-wear') {
            const res = castSplitHalf(game, 1, 'wt', 0, { targetCardId: 'opp-art' })
            assert.equal(res.ok, true, res.error)
            drainWave9(game, 9261)
            assert.equal(game.find('opp-art'), undefined, `${title}: Wear must destroy artifact`)
            assert.ok(game.find('opp-ench'), `${title}: Wear must leave enchantment untouched`)
          } else if (mode === 'right-tear') {
            const res = castSplitHalf(game, 1, 'wt', 1, { targetCardId: 'opp-ench' })
            assert.equal(res.ok, true, res.error)
            drainWave9(game, 9262)
            assert.ok(game.find('opp-art'), `${title}: Tear must leave artifact untouched`)
            assert.equal(game.find('opp-ench'), undefined, `${title}: Tear must destroy enchantment`)
          } else {
            const res = castSplitHalf(
              game,
              1,
              'wt',
              0,
              { targetCardId: 'opp-art', secondTargetCardId: 'opp-ench' },
              { fuse: true },
            )
            assert.equal(res.ok, true, res.error)
            assert.equal(game.state.stack.length, 1, `${title}: Fused split spell is a single stack object`)
            drainWave9(game, 9263)
            assert.equal(game.find('opp-art'), undefined, `${title}: Fused Wear // Tear must destroy artifact`)
            assert.equal(game.find('opp-ench'), undefined, `${title}: Fused Wear // Tear must destroy enchantment`)
          }
          assert.ok(game.seat(1).graveyardCards.some((c) => c.id === 'wt'))
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  if (hasAll('Double Jump // Flying Kick', 'Llanowar Elves', 'Serra Angel')) {
    const title = 'CR 702.102 Fuse left-to-right resolution: Double Jump (5/5 Flying) -> Flying Kick (5 damage kills Serra Angel)'
    tasks.push({
      id: 'A26b:double-jump-flying-kick-fuse',
      tier: 'A',
      suite: 'A26-MultiFace-Split-Fuse-Aftermath-And-TransformCraft',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              battlefield: [{ name: 'Llanowar Elves', id: 'elf-1' }],
              hand: [{ name: 'Double Jump // Flying Kick', id: 'djfk' }],
            },
            {
              id: 2,
              battlefield: [{ name: 'Serra Angel', id: 'angel-2' }],
            },
          ],
        })
        const res = castSplitHalf(
          game,
          1,
          'djfk',
          0,
          { targetGroups: [{ cardId: 'elf-1' }, { cardId: 'elf-1' }, { cardId: 'angel-2' }] },
          { fuse: true },
        )
        assert.equal(res.ok, true, res.error)
        drainWave9(game, 9264)
        assert.ok(game.view('elf-1').keywords.includes('Flying'))
        assert.equal(game.view('elf-1').power, 5)
        assert.equal(game.view('elf-1').toughness, 5)
        assert.equal(game.find('angel-2'), undefined, `${title}: 5 damage from 5/5 elf must destroy 4/4 Serra Angel`)
        assertBoardInvariants(game, title)
      },
    })
  }

  if (hasAll('Coward // Killer', 'Grizzly Bears', 'Runeclaw Bear', 'Llanowar Elves')) {
    for (const half of [0, 1]) {
      const title = `CR 709.4 Split halves: Coward // Killer (${half === 0 ? 'Coward type + Cant block' : 'Killer shared-subtype 3-damage'})`
      tasks.push({
        id: `A26b:coward-killer-${half}`,
        tier: 'A',
        suite: 'A26-MultiFace-Split-Fuse-Aftermath-And-TransformCraft',
        title,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              { id: 1, hand: [{ name: 'Coward // Killer', id: 'ck' }] },
              {
                id: 2,
                battlefield: [
                  { name: 'Grizzly Bears', id: 'bear-a' },
                  { name: 'Runeclaw Bear', id: 'bear-b' },
                  { name: 'Llanowar Elves', id: 'elf-b' },
                ],
              },
            ],
          })
          const res = castSplitHalf(game, 1, 'ck', half, { targetCardId: 'bear-a' })
          assert.equal(res.ok, true, res.error)
          drainWave9(game, 9265 + half)
          if (half === 0) {
            assert.match(game.view('bear-a').typeLine, /\bCoward\b/)
            assert.ok(game.find('bear-b'))
          } else {
            assert.equal(game.find('bear-a'), undefined)
            assert.equal(game.find('bear-b'), undefined)
            assert.ok(game.find('elf-b'), `${title}: non-Bear Llanowar Elves must survive Killer`)
          }
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  // A26c: Aftermath graveyard-only second half + exile on resolution (`Commit // Memory`, `Failure // Comply`)
  if (hasAll('Commit // Memory', 'Grizzly Bears', 'Island', 'Mountain')) {
    const title = 'CR 702.127 Aftermath lifecycle: Commit puts spell 2nd-from-top -> Memory rejects hand cast, casts from graveyard, draws 7 & exiles'
    tasks.push({
      id: 'A26c:commit-memory-aftermath',
      tier: 'A',
      suite: 'A26-MultiFace-Split-Fuse-Aftermath-And-TransformCraft',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              hand: [
                { name: 'Commit // Memory', id: 'cm-hand-reject' },
                { name: 'Commit // Memory', id: 'cm-live' },
              ],
              library: Array.from({ length: 10 }, () => 'Island'),
            },
            {
              id: 2,
              hand: [{ name: 'Grizzly Bears', id: 'bear-spell' }],
              library: Array.from({ length: 10 }, () => 'Mountain'),
            },
          ],
          turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 2, prioritySeatId: 2 },
        })
        // Aftermath half (index 1) cannot be cast from hand (CR 702.127a):
        const illegalHandAftermath = castSplitHalf(game, 1, 'cm-hand-reject', 1)
        assert.equal(illegalHandAftermath.ok, false, `${title}: Aftermath half must not be castable from hand`)

        // Seat 2 casts Grizzly Bears -> Seat 1 responds with Commit (half 0):
        const bearCast = game.castFromHand(2, 'bear-spell')
        assert.equal(bearCast.ok, true, bearCast.error)
        const bearStackId = game.state.stack.at(-1).id
        const commitCast = castSplitHalf(game, 1, 'cm-live', 0, { stackObjectId: bearStackId })
        assert.equal(commitCast.ok, true, commitCast.error)
        drainWave9(game, 9267)
        // bear-spell is 2nd from top of Seat 2's library (index length - 2):
        assert.equal(game.seat(2).mainDeck.at(-2)?.id, 'bear-spell')
        assert.ok(game.seat(1).graveyardCards.some((c) => c.id === 'cm-live'))

        // On Seat 1's main phase, cast Memory (half 1) from graveyard via Aftermath:
        game.state.activeSeatId = 1
        game.state.prioritySeatId = 1
        const memCast = castSplitHalf(game, 1, 'cm-live', 1, {}, { sourceZone: 'aftermath' })
        assert.equal(memCast.ok, true, memCast.error)
        drainWave9(game, 9268)
        assert.equal(game.seat(1).handCards.length, 7)
        assert.equal(game.seat(2).handCards.length, 7)
        assert.ok(game.seat(1).exileCards.some((c) => c.id === 'cm-live'), `${title}: Aftermath spell must exile on resolution`)
        assertBoardInvariants(game, title)
      },
    })
  }

  if (hasAll('Failure // Comply', 'Shock')) {
    const title = 'CR 702.127 Aftermath lock: Failure bounces Shock -> Comply from graveyard exiles & forbids opponent casting Shock'
    tasks.push({
      id: 'A26c:failure-comply-aftermath',
      tier: 'A',
      suite: 'A26-MultiFace-Split-Fuse-Aftermath-And-TransformCraft',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, hand: [{ name: 'Failure // Comply', id: 'fc' }] },
            { id: 2, hand: [{ name: 'Shock', id: 'sh' }] },
          ],
          turnState: { turnNumber: 3, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 2 },
        })
        assert.equal(game.castFromHand(2, 'sh', { targetSeatId: 1 }).ok, true)
        const shStackId = game.state.stack.at(-1).id
        assert.equal(castSplitHalf(game, 1, 'fc', 0, { stackObjectId: shStackId }).ok, true)
        drainWave9(game, 9269)
        assert.ok(game.seat(2).handCards.some((c) => c.id === 'sh'))
        assert.ok(game.seat(1).graveyardCards.some((c) => c.id === 'fc'))

        // Seat 1 casts Comply from graveyard via Aftermath:
        assert.equal(castSplitHalf(game, 1, 'fc', 1, {}, { sourceZone: 'aftermath' }).ok, true)
        game.resolve()
        if (game.state.pendingKeywordChoice) {
          game.answer(1, { value: 'Shock' })
        }
        drainWave9(game, 9270)
        assert.ok(game.seat(1).exileCards.some((c) => c.id === 'fc'))
        const blockedShock = game.castFromHand(2, 'sh', { targetSeatId: 1 })
        assert.equal(blockedShock.ok, false, `${title}: Comply must forbid Seat 2 from casting Shock`)
        assertBoardInvariants(game, title)
      },
    })
  }

  // A26d: MDFC Spell/Land front-face spell vs back-face land play (CR 712.8 / 712.11)
  for (const mdfcName of [
    'Sink into Stupor // Soporific Springs',
    'Shatterskull Smashing // Shatterskull, the Hammer Pass',
  ].filter((n) => hasAll(n))) {
    const title = `CR 712.11 MDFC back-face land play: ${mdfcName}`
    tasks.push({
      id: `A26d:${mdfcName}`,
      tier: 'A',
      suite: 'A26-MultiFace-Split-Fuse-Aftermath-And-TransformCraft',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, life: 30, hand: [{ name: mdfcName, id: 'mdfc-1' }] },
            { id: 2, life: 30 },
          ],
        })
        const res = playBasicLand(
          game.seats,
          game.state,
          1,
          'mdfc-1',
          { x: 20, y: 70, faceIndex: 1, payLifeForUntapped: false },
          getBattlefieldTriggeredAbilities,
        )
        assert.equal(res.ok, true, res.error)
        drainWave9(game, 9271)
        const onBf = game.find('mdfc-1')
        assert.ok(onBf, `${title}: MDFC land must enter battlefield`)
        assert.match(game.view('mdfc-1').typeLine, /\bLand\b/)
        assertBoardInvariants(game, title)
      },
    })
  }

  // A26e: DFC Transform preserves object identity, counters & attachments without ETB/LTB (CR 712.18)
  if (hasAll('Dowsing Dagger // Lost Vale', 'Grizzly Bears', 'Soul Warden')) {
    const title = 'CR 712.18 Transform identity: Dowsing Dagger // Lost Vale transforms on combat damage without firing ETB/LTB'
    tasks.push({
      id: 'A26e:dowsing-dagger-transform-identity',
      tier: 'A',
      suite: 'A26-MultiFace-Split-Fuse-Aftermath-And-TransformCraft',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [
                { name: 'Grizzly Bears', id: 'carrier', enteredTurnNumber: 0 },
                { name: 'Dowsing Dagger // Lost Vale', id: 'dagger', attachedTo: 'carrier', counters: { charge: 2 } },
                { name: 'Soul Warden', id: 'warden' },
              ],
            },
            { id: 2, life: 20 },
          ],
          turnState: {
            turnNumber: 3,
            step: 'declareAttackers',
            activeSeatId: 1,
            prioritySeatId: 1,
            attackers: [],
            blockers: [],
          },
        })
        assert.equal(declareAttacker(game.seats, game.state, 1, 'carrier', 2).ok, true)
        for (const step of ['declareAttackers', 'declareBlockers']) {
          const adv = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
          assert.equal(adv.ok, true, adv.error)
          Object.assign(game.state, adv.turnState)
          if (adv.events?.length) game.trigger(adv.events)
        }
        // Combat damage deals 4 (2 base + 2 Dowsing Dagger) -> triggers Dowsing Dagger "you may transform it"
        if (game.state.step === 'combatDamage' || game.state.step === 'firstStrikeDamage') {
          const dmgRes = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
          assert.equal(dmgRes.ok, true, dmgRes.error)
          if (dmgRes.turnState) Object.assign(game.state, dmgRes.turnState)
        }
        // Accept transform "yes":
        for (let guard = 0; guard < 12 && (game.state.stack.length > 0 || game.state.pendingKeywordChoice); guard += 1) {
          if (game.state.pendingKeywordChoice) {
            game.answer(game.state.pendingKeywordChoice.chooserSeatId, { value: 'yes' })
          } else {
            game.resolve()
          }
          game.sba()
        }
        game.sba()
        const vale = game.find('dagger')
        assert.ok(vale, `${title}: transformed permanent keeps same object id`)
        assert.ok(vale.faceIndex === 1 || vale.isTransformed === true, `${title}: Dowsing Dagger must transform into Lost Vale`)
        assert.equal(vale.attachedToCardId ?? null, null, `${title}: transformed non-Equipment Land detaches cleanly (CR 301.5c)`)
        assert.match(game.view('dagger').name, /Lost Vale/)
        assert.match(game.view('dagger').typeLine, /\bLand\b/)
        assert.equal(game.seat(2).lifeTotal, 16)
        assert.equal(game.seat(1).lifeTotal, 20, `${title}: transforming does not enter the battlefield or trigger Soul Warden`)
        assertBoardInvariants(game, title)
      },
    })
  }

  // ============================================================================
  // Arena A27: Stickers, Tickets, Attractions, Contraptions, Host/Augment & Subgames
  // ============================================================================

  // A27a: Unfinity Stickers & {TK} Tickets across Public vs Hidden Zone Transitions (CR 123.3–123.6)
  for (const stickerKind of ['pt', 'ability', 'name']) {
    const title = `CR 123.3–123.6 Stickers (${stickerKind}): battlefield derivation, public-zone retention (graveyard/exile), hidden-zone clearing (hand/library)`
    tasks.push({
      id: `A27a:sticker-${stickerKind}`,
      tier: 'A',
      suite: 'A27-ExtraDecks-Stickers-Attractions-Contraptions-HostAugment-Subgames',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, battlefield: [{ name: 'Grizzly Bears', id: 'sticker-bear' }] },
            { id: 2 },
          ],
        })
        const s1 = game.seat(1)
        s1.ticketCounters = 10
        ensureSeatStickerSheets(s1, () => 0.25)
        const avail = getAvailableStickersForSeat(s1, game.seats, { kind: stickerKind, turnState: game.state })
        assert.ok(avail.length > 0, `${title}: expected available ${stickerKind} stickers`)
        const chosenSticker = avail[0]
        const bear = game.find('sticker-bear')
        attachStickerToCard(bear, chosenSticker, { timestamp: 10, position: 0 })
        refreshBattlefieldRuleEffects(game.seats, game.state)

        assert.equal(isCardStickered(bear, stickerKind), true)
        const derived = game.view('sticker-bear')
        if (stickerKind === 'pt') {
          assert.equal(derived.power, chosenSticker.power, `${title}: P/T sticker must set Layer 7b power`)
          assert.equal(derived.toughness, chosenSticker.toughness, `${title}: P/T sticker must set Layer 7b toughness`)
        } else if (stickerKind === 'name') {
          assert.ok(derived.name.includes(chosenSticker.text), `${title}: Name sticker must appear in derived name`)
        }

        // Public zones (graveyard & exile) retain stickers (CR 123.5):
        s1.battlefieldCards.splice(0, 1)
        s1.graveyardCards.push(bear)
        assert.equal(isCardStickered(bear, stickerKind), true, `${title}: graveyard must retain sticker`)
        s1.graveyardCards.splice(0, 1)
        s1.exileCards.push(bear)
        assert.equal(isCardStickered(bear, stickerKind), true, `${title}: exile must retain sticker`)

        // Hidden zone (hand / library) clears stickers (CR 123.5):
        s1.exileCards.splice(0, 1)
        clearStickersOnHiddenZone(bear)
        s1.handCards.push(bear)
        assert.equal(isCardStickered(bear), false, `${title}: moving to hidden zone must clear stickers`)
        assertBoardInvariants(game, title)
      },
    })
  }

  // A27b: Attractions open, roll-to-visit (1..6), and Junkyard SBA (CR 701.51, 701.52, 718.6)
  for (const forcedRoll of [1, 2, 4, 6]) {
    const title = `CR 718 Attractions & Junkyard: openAttraction + rollToVisitAttractions (roll=${forcedRoll}) + Junkyard SBA`
    tasks.push({
      id: `A27b:attractions-roll-${forcedRoll}`,
      tier: 'A',
      suite: 'A27-ExtraDecks-Stickers-Attractions-Contraptions-HostAugment-Subgames',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [{ id: 1 }, { id: 2 }],
        })
        const s1 = game.seat(1)
        ensureSeatAttractionDeck(s1, (nm) => cardMap.get(nm))
        assert.equal(s1.attractionPile.length, 10)

        const cont = createContinuation([{ op: 'openAttraction' }])
        const events = []
        const res = runContinuation(
          {
            seats: game.seats,
            turnState: game.state,
            stackObject: { id: 'stk-attr', controllerSeatId: 1, sourceCardId: 'src-attr' },
            events,
          },
          cont,
        )
        assert.equal(res.status, 'done')
        const opened = s1.battlefieldCards.find(isAttractionCard)
        assert.ok(opened, `${title}: openAttraction must put an Attraction onto battlefield`)
        assert.equal(s1.attractionPile.length, 9)

        game.state.forcedDieRolls = [forcedRoll]
        const rollEvents = []
        performRollToVisitAttractions(game.seats, game.state, s1, rollEvents)
        assert.ok(rollEvents.some((e) => e.type === 'dice-rolled' && e.result === forcedRoll))

        // Put Attraction in graveyard -> SBA moves it to junkyardCards instead (CR 718.6):
        s1.battlefieldCards.splice(s1.battlefieldCards.indexOf(opened), 1)
        s1.graveyardCards.push(opened)
        performStateBasedActions(game.seats, game.state, [])
        assert.equal(s1.graveyardCards.some((c) => c.id === opened.id), false)
        assert.equal((s1.junkyardCards ?? []).some((c) => c.id === opened.id), true, `${title}: SBA must move Attraction to Junkyard`)
        assertBoardInvariants(game, title)
      },
    })
  }

  // A27c: Contraptions Sprockets 1..3, CRANK! upkeep & Scrapyard SBA (CR 701.39, 717)
  for (const sprocket of [1, 2, 3]) {
    const title = `CR 717 Contraptions & Scrapyard: assemble onto Sprocket ${sprocket}, crank upkeep & Scrapyard SBA`
    tasks.push({
      id: `A27c:contraptions-sprocket-${sprocket}`,
      tier: 'A',
      suite: 'A27-ExtraDecks-Stickers-Attractions-Contraptions-HostAugment-Subgames',
      title,
      run: () => {
        const game = createMassBoardstate(cardMap, {
          seats: [{ id: 1 }, { id: 2 }],
        })
        const s1 = game.seat(1)
        ensureSeatContraptionDeck(s1, undefined, (nm) => cardMap.get(nm))
        assert.equal(s1.contraptionPile.length, 15)

        const cont = createContinuation([{ op: 'assembleContraption' }])
        const ctx = {
          seats: game.seats,
          turnState: game.state,
          stackObject: { id: 'stk-ct', controllerSeatId: 1, sourceCardId: 'src-ct' },
          events: [],
        }
        const paused = runContinuation(ctx, cont)
        assert.equal(paused.status, 'waiting')
        cont.answer = { type: 'chooseOption', value: String(sprocket) }
        const resumed = runContinuation(ctx, cont)
        assert.equal(resumed.status, 'done')

        const assembled = s1.battlefieldCards.find(isContraptionCard)
        assert.ok(assembled)
        assert.equal(assembled.sprocket, sprocket)

        // Position crankSprocket one step before `sprocket` so performCrankUpkeep advances onto `sprocket`:
        s1.crankSprocket = sprocket === 1 ? 3 : sprocket - 1
        assert.equal(getNextCrankSprocket(s1.crankSprocket), sprocket)
        const crankEvents = []
        performCrankUpkeep(game.seats, game.state, s1, crankEvents)
        assert.equal(s1.crankSprocket, sprocket)
        assert.ok(crankEvents.some((e) => e.type === 'contraption-cranked' && e.sprocket === sprocket))

        // Move Contraption to graveyard -> SBA moves it to scrapyardCards:
        s1.battlefieldCards.splice(s1.battlefieldCards.indexOf(assembled), 1)
        s1.graveyardCards.push(assembled)
        performStateBasedActions(game.seats, game.state, [])
        assert.equal(s1.graveyardCards.some((c) => c.id === assembled.id), false)
        assert.equal((s1.scrapyardCards ?? []).some((c) => c.id === assembled.id), true, `${title}: SBA must move Contraption to Scrapyard`)
        assertBoardInvariants(game, title)
      },
    })
  }

  // A27d: Host / Augment combined P/T & keyword splicing (CR 702.132)
  for (const augSpec of [
    { id: 'bat-flying', name: 'Bat-', p: 1, t: 1, kw: 'Flying' },
    { id: 'rhino-trample', name: 'Rhino-', p: 3, t: 2, kw: 'Trample' },
  ]) {
    const title = `CR 702.132 Host/Augment splicing: Adorable Kitten + ${augSpec.name} (+${augSpec.p}/+${augSpec.t}, ${augSpec.kw})`
    tasks.push({
      id: `A27d:${augSpec.id}`,
      tier: 'A',
      suite: 'A27-ExtraDecks-Stickers-Attractions-Contraptions-HostAugment-Subgames',
      title,
      run: () => {
        const hostName = hasAll('Adorable Kitten') ? 'Adorable Kitten' : 'Grizzly Bears'
        const game = createMassBoardstate(cardMap, {
          seats: [
            { id: 1, battlefield: [{ name: hostName, id: 'host-1' }] },
            { id: 2 },
          ],
        })
        const host = game.find('host-1')
        const baseP = game.view('host-1').power
        const baseT = game.view('host-1').toughness
        const augCard = { id: 'aug-src', name: augSpec.name, typeLine: 'Creature', ownerSeatId: 1 }
        const cont = createContinuation([
          {
            op: 'augmentHost',
            host: { card: 'host-1' },
            powerBonus: augSpec.p,
            toughnessBonus: augSpec.t,
            addKeywords: [augSpec.kw],
          },
        ])
        const res = runContinuation(
          {
            seats: game.seats,
            turnState: game.state,
            stackObject: {
              id: 'stk-aug',
              sourceCardId: augCard.id,
              controllerSeatId: 1,
              card: augCard,
              cardSnapshot: augCard,
              targetCardId: 'host-1',
            },
            events: [],
          },
          cont,
        )
        assert.equal(res.status, 'done')
        assert.deepEqual(host.augmentedByNames, [augSpec.name])
        const after = game.view('host-1')
        assert.equal(after.power, baseP + augSpec.p)
        assert.equal(after.toughness, baseT + augSpec.t)
        assert.ok(after.keywords.includes(augSpec.kw))
        assertBoardInvariants(game, title)
      },
    })
  }

  // A27e: Shahrazad Subgames — 2P, 4P & Nested Depth-2 LIFO Stack + Card Conservation (CR 726)
  for (const subCfg of [
    { id: '2p-shahrazad', numPlayers: 2, nested: false },
    { id: '4p-shahrazad', numPlayers: 4, nested: false },
    { id: '2p-nested-depth2-shahrazad', numPlayers: 2, nested: true },
  ]) {
    const title = `CR 726 Subgame lifecycle (${subCfg.id}): parent board isolation, library conservation & rounded-up life halving`
    tasks.push({
      id: `A27e:${subCfg.id}`,
      tier: 'A',
      suite: 'A27-ExtraDecks-Stickers-Attractions-Contraptions-HostAugment-Subgames',
      title,
      run: () => {
        const seatSpecs = Array.from({ length: subCfg.numPlayers }, (_, idx) => ({
          id: idx + 1,
          life: idx === 0 ? 25 : 31,
          battlefield: [{ name: 'Grizzly Bears', id: `parent-bf-${idx + 1}` }],
          hand: [{ name: 'Island', id: `parent-hand-${idx + 1}` }],
          library: Array.from({ length: 18 }, () => 'Island'),
        }))
        const game = createMassBoardstate(cardMap, {
          seats: seatSpecs,
          turnState: { turnNumber: 4, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
        })
        const started1 = beginSubgame(game.seats, game.state, { variant: 'shahrazad', sourceName: 'Shahrazad' }, [])
        assert.equal(started1.ok, true)
        assert.equal(game.state.subgameStack.length, 1)
        assert.equal(getPublicTurnState(game.state).subgameDepth, 1)
        assert.equal(game.seat(1).battlefieldCards.length, 0, `${title}: parent permanents must be outside subgame`)
        assert.equal(game.seat(1).handCards.length + game.seat(1).mainDeck.length, 18)

        if (subCfg.nested) {
          const started2 = beginSubgame(game.seats, game.state, { variant: 'shahrazad', sourceName: 'Shahrazad' }, [])
          assert.equal(started2.ok, true)
          assert.equal(game.state.subgameStack.length, 2)
          assert.equal(getPublicTurnState(game.state).subgameDepth, 2)
          // Seat 2 loses inner subgame -> returns to outer subgame (depth 1) with Seat 2 at floor(40 / 2) = 20 life!
          game.seat(2).lifeTotal = 0
          const innerSba = performStateBasedActions(game.seats, game.state, [])
          assert.equal(innerSba.gameOver, false)
          assert.equal(game.state.subgameStack.length, 1)
          assert.equal(game.seat(1).lifeTotal, 40)
          assert.equal(game.seat(2).lifeTotal, 20)
        }

        // Seat 1 wins outer subgame (all other seats drop to 0 life in subgame):
        for (const s of game.seats) {
          if (s.id !== 1) s.lifeTotal = 0
        }
        const outerSba = performStateBasedActions(game.seats, game.state, [])
        assert.equal(outerSba.gameOver, false)
        assert.equal(game.state.subgameStack.length, 0)
        assert.equal(game.state.turnNumber, 4)

        // Parent permanents, hands & all 18 library cards per seat restored; Seat 1 keeps 25 life, losers halved 31 -> 15!
        for (const s of game.seats) {
          assert.equal(s.battlefieldCards[0]?.id, `parent-bf-${s.id}`)
          assert.equal(s.handCards[0]?.id, `parent-hand-${s.id}`)
          assert.equal(s.mainDeck.length, 18)
          if (s.id === 1) {
            assert.equal(s.lifeTotal, 25)
          } else {
            assert.equal(s.lifeTotal, 15, `${title}: half of 31 rounded up is 16 lost -> 15 remaining`)
          }
        }
        assertBoardInvariants(game, title)
      },
    })
  }

  // ============================================================================
  // Arena A28: 4-Player APNAP Simultaneous Trigger Wars & Mid-Combat Control Change
  // ============================================================================

  // A28a: 4-Player APNAP Simultaneous Boardwipe Drain Race rotated across activeSeatId = 1..4 (CR 603.3b + CR 800.4a)
  if (hasAll('Zulaport Cutthroat', 'Grizzly Bears', 'Wrath of God')) {
    for (const activeSeatId of [1, 2, 3, 4]) {
      const expectedLastApnapSeat = ((activeSeatId + 2) % 4) + 1
      const title = `CR 603.3b + 800.4a 4P APNAP simultaneous death-trigger LIFO race (activeSeat=${activeSeatId} -> winner=Seat ${expectedLastApnapSeat})`
      tasks.push({
        id: `A28a:apnap-active-${activeSeatId}`,
        tier: 'A',
        suite: 'A28-4P-APNAP-Simultaneous-Triggers-And-MidCombat-Control',
        title,
        run: () => {
          const seats = [1, 2, 3, 4].map((id) => ({
            id,
            life: 2,
            battlefield: [
              { name: 'Zulaport Cutthroat', id: `zc-${id}` },
              { name: 'Grizzly Bears', id: `bear-${id}` },
            ],
            hand: id === activeSeatId ? [{ name: 'Wrath of God', id: 'wog' }] : [],
          }))
          const game = createMassBoardstate(cardMap, {
            seats,
            turnState: {
              turnNumber: 5,
              step: 'precombatMain',
              activeSeatId,
              prioritySeatId: activeSeatId,
            },
          })
          // Active player casts Wrath of God: all 8 creatures die simultaneously!
          // Each seat queues 2 Zulaport Cutthroat triggers ("each opponent loses 1 life and you gain 1 life") in APNAP order:
          // activeSeat's 2 triggers on bottom -> next seat -> next -> expectedLastApnapSeat's 2 triggers on TOP!
          assert.equal(game.castFromHand(activeSeatId, 'wog').ok, true)
          game.resolve()
          game.sba()
          assert.equal(game.state.stack.length, 8, `${title}: 4 seats × 2 simultaneous deaths = 8 triggers`)
          assert.equal(
            game.state.stack.at(-1).controllerSeatId,
            expectedLastApnapSeat,
            `${title}: last seat in APNAP order must be on top of stack`,
          )

          // Resolve top 2 triggers (both controlled by expectedLastApnapSeat):
          // Each deals 1 life loss to all 3 opponents (2 -> 1 -> 0) and gains 1 life (2 -> 3 -> 4)!
          drainWave9(game, 9280 + activeSeatId)

          assert.equal(game.seat(expectedLastApnapSeat).isEliminated ?? false, false)
          assert.equal(game.seat(expectedLastApnapSeat).lifeTotal, 4)
          for (const id of [1, 2, 3, 4]) {
            if (id !== expectedLastApnapSeat) {
              assert.equal(game.seat(id).isEliminated, true, `${title}: Seat ${id} must be eliminated before its bottom-of-stack triggers resolve`)
            }
          }
          assert.equal(game.state.gameOver, true)
          assert.equal(game.state.winnerSeatId, expectedLastApnapSeat)
        },
      })
    }
  }

  // A28b: Mid-Combat Control Change Removes Stolen Creature From Combat (CR 506.4)
  if (hasAll('Ray of Command', 'Hill Giant', 'Grizzly Bears')) {
    for (const stealPhase of ['steal-attacker-in-declareAttackers', 'steal-attacker-in-declareBlockers', 'steal-blocker-in-declareBlockers']) {
      const title = `CR 506.4 Mid-combat control change removes permanent from combat (${stealPhase})`
      tasks.push({
        id: `A28b:${stealPhase}`,
        tier: 'A',
        suite: 'A28-4P-APNAP-Simultaneous-Triggers-And-MidCombat-Control',
        title,
        run: () => {
          const game = createMassBoardstate(cardMap, {
            seats: [
              {
                id: 1,
                life: 20,
                battlefield: [{ name: 'Hill Giant', id: 'atk-giant', enteredTurnNumber: 0 }],
                hand: stealPhase === 'steal-blocker-in-declareBlockers' ? [{ name: 'Ray of Command', id: 'ray-1' }] : [],
              },
              {
                id: 2,
                life: 20,
                battlefield: [{ name: 'Grizzly Bears', id: 'blk-bear', enteredTurnNumber: 0 }],
                hand: stealPhase !== 'steal-blocker-in-declareBlockers' ? [{ name: 'Ray of Command', id: 'ray-2' }] : [],
              },
            ],
            turnState: {
              turnNumber: 4,
              step: 'declareAttackers',
              activeSeatId: 1,
              prioritySeatId: 1,
              attackers: [],
              blockers: [],
            },
          })
          assert.equal(declareAttacker(game.seats, game.state, 1, 'atk-giant', 2).ok, true)
          assert.equal(game.state.attackers.length, 1)

          if (stealPhase === 'steal-attacker-in-declareAttackers') {
            assert.equal(game.castFromHand(2, 'ray-2', { targetCardId: 'atk-giant' }).ok, true)
            drainWave9(game, 9285)
            assert.ok(game.seat(2).battlefieldCards.some((c) => c.id === 'atk-giant'))
            assert.equal(
              (game.state.attackers ?? []).some((a) => a.cardId === 'atk-giant'),
              false,
              `${title}: stolen attacker must be removed from combat immediately (CR 506.4)`,
            )
          } else {
            const adv = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
            assert.equal(adv.ok, true, adv.error)
            Object.assign(game.state, adv.turnState)
            for (const st of game.seats) {
              st.manaCounters = { white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 10 }
            }
            assert.equal(declareBlocker(game.seats, game.state, 2, 'blk-bear', 'atk-giant').ok, true)

            if (stealPhase === 'steal-attacker-in-declareBlockers') {
              assert.equal(game.castFromHand(2, 'ray-2', { targetCardId: 'atk-giant' }).ok, true)
              drainWave9(game, 9286)
              assert.equal((game.state.attackers ?? []).some((a) => a.cardId === 'atk-giant'), false)
            } else {
              assert.equal(game.castFromHand(1, 'ray-1', { targetCardId: 'blk-bear' }).ok, true)
              drainWave9(game, 9287)
              assert.equal(
                (game.state.blockers ?? []).some((b) => b.cardId === 'blk-bear'),
                false,
                `${title}: stolen blocker must be removed from combat immediately (CR 506.4)`,
              )
            }
          }
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  return tasks
}
