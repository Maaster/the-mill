// Tier B: Auto-Mined Behavioral `A -> B -> C` Cohort Sweeps across all 31,980 `full` cards.
// Upgrades the original Colab notebook's 4-family (32-card) sweep to 10 behavioral cohorts
// covering hundreds of cards with 100% authentic catalog hydration and continuous-effect lifecycle checks.

import assert from 'node:assert/strict'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'

function stripReminderText(oracle) {
  return String(oracle ?? '').replace(/\([^)]*\)/g, '')
}

function isSimplePermanentFrontFace(card) {
  const tl = String(card.type_line ?? '').split('//')[0]
  if (!/\b(Creature|Enchantment|Artifact)\b/i.test(tl)) return false
  if (/\b(Instant|Sorcery|Aura|Equipment|Vehicle|Saga|Class|Case|Room|Battle|Planeswalker)\b/i.test(tl)) return false
  // Skip DFCs whose static might live only on the transformed back face
  if (Array.isArray(card.card_faces) && card.card_faces.length > 1) return false
  return true
}

function hasNoConditionalWrapper(line) {
  return !/\b(as long as|during your turn|during each|if you|unless|while|whenever|when|at the beginning|until end of turn|this turn|in your graveyard|chosen|named)\b/i.test(line)
}

export function buildTierBTasks(catalog) {
  const { cardMap, fullCards } = catalog
  const tasks = []

  const hasHelperCards = (...names) => names.every((n) => cardMap.has(n))

  // Mine cohorts in a single pass over all `full` catalog cards
  const castLimiters = []
  const noLifegain = []
  const entersTapped = []
  const etbSuppressors = []
  const tokenDoublers = []
  const counterEnhancers = []
  const teamAnthems = []
  const teamKeywords = []
  const gyExilers = []
  const etbDrawCreatures = []

  for (const { card, definition } of fullCards) {
    if (!definition) continue
    const cleanOracle = stripReminderText(card.oracle_text)
    if (/\bLevel up\b/i.test(cleanOracle)) continue
    const lines = cleanOracle.split('\n').map((l) => l.trim()).filter(Boolean)

    if (isSimplePermanentFrontFace(card)) {
      for (const line of lines) {
        if (!hasNoConditionalWrapper(line)) continue

        if (/^Each player can't cast more than one spell each turn\.$/i.test(line)) {
          castLimiters.push(card)
        }
        if (/^(Players|Your opponents) can't gain life\.$/i.test(line)) {
          noLifegain.push(card)
        }
        if (/^(Creatures|Artifacts and creatures) your opponents control enter tapped\.$/i.test(line)) {
          entersTapped.push(card)
        }
        if (/^Creatures entering don't cause abilities to trigger\.$/i.test(line)) {
          etbSuppressors.push(card)
        }
        if (/^If one or more tokens would be created under your control, twice that many of those tokens are created instead\.$/i.test(line)) {
          tokenDoublers.push(card)
        }
        if (/^If one or more \+1\/\+1 counters would be put on a creature you control, (that many plus one|twice that many) \+1\/\+1 counters are put on it instead\.$/i.test(line)) {
          counterEnhancers.push(card)
        }

        const anthemMatch = line.match(/^(Other creatures|Creatures) you control get \+([12])\/\+([12])\.$/i)
        if (anthemMatch && anthemMatch[2] === anthemMatch[3]) {
          teamAnthems.push({ card, bonus: Number(anthemMatch[2]) })
        }

        const kwMatch = line.match(
          /^(Other creatures|Creatures) you control have (flying|haste|vigilance|trample|lifelink|deathtouch|menace|hexproof|indestructible)\.$/i,
        )
        if (kwMatch) {
          const rawKw = kwMatch[2].toLowerCase()
          const canonicalKw = rawKw.charAt(0).toUpperCase() + rawKw.slice(1)
          teamKeywords.push({ card, keyword: canonicalKw })
        }

        if (/^If a card or token would be put into (a|an opponent's) graveyard from anywhere, exile it instead\.$/i.test(line)) {
          gyExilers.push(card)
        }
      }
    }

    // Single-faced creatures with an unconditional "When this creature / <name> enters, draw a card."
    const frontTl = String(card.type_line ?? '').split('//')[0]
    if (
      /\bCreature\b/i.test(frontTl)
      && !/\b(Aura|Vehicle)\b/i.test(frontTl)
      && (!Array.isArray(card.card_faces) || card.card_faces.length <= 1)
      && !/additional cost|sacrifice a|discard a|pay \{|kicker|prototype|bargain|emerge|exploit/i.test(cleanOracle)
    ) {
      const escapedName = card.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const selfNameRe = new RegExp(`^When (?:this creature|${escapedName}) enters, draw a card\\.$`, 'i')
      if (lines.some((l) => selfNameRe.test(l))) {
        etbDrawCreatures.push(card)
      }
    }
  }

  // 1. B1: Cast Limiters (A -> B -> C)
  if (hasHelperCards('Opt', 'Divination')) {
    for (const enforcer of castLimiters) {
      const spec = {
        seats: [
          { id: 1, hand: [{ name: 'Opt', id: 's1' }, { name: 'Divination', id: 's2' }] },
          { id: 2, battlefield: [{ name: enforcer.name, id: 'enf' }] },
        ],
      }
      tasks.push({
        id: `B1:${enforcer.name}`,
        tier: 'B',
        suite: 'B1-Cast-Limiters',
        title: `Cast limiter A->B->C: ${enforcer.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const c1 = game.castFromHand(1, 's1')
          assert.equal(c1.ok, true, `${enforcer.name} blocked 1st spell: ${c1.error}`)
          game.drain()
          const c2Blocked = game.castFromHand(1, 's2')
          assert.equal(c2Blocked.ok, false, `${enforcer.name} failed to block 2nd spell`)
          game.removeFromBattlefield('enf')
          const c2Allowed = game.castFromHand(1, 's2')
          assert.equal(c2Allowed.ok, true, `2nd spell still blocked after ${enforcer.name} removed: ${c2Allowed.error}`)
          game.drain()
          assertBoardInvariants(game, enforcer.name)
        },
      })
    }
  }

  // 2. B2: No-Lifegain Statics (A -> B -> C)
  if (hasHelperCards('Chaplain\'s Blessing')) {
    for (const enforcer of noLifegain) {
      const spec = {
        seats: [
          { id: 1, life: 20, hand: [{ name: "Chaplain's Blessing", id: 'lg-1' }, { name: "Chaplain's Blessing", id: 'lg-2' }] },
          { id: 2, life: 20, battlefield: [{ name: enforcer.name, id: 'enf' }] },
        ],
      }
      tasks.push({
        id: `B2:${enforcer.name}`,
        tier: 'B',
        suite: 'B2-No-Lifegain',
        title: `No-lifegain A->B->C: ${enforcer.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const c1 = game.castFromHand(1, 'lg-1')
          assert.equal(c1.ok, true, c1.error)
          game.drain()
          const lifeAfterFirst = game.lifeOf(1)
          assert.ok(lifeAfterFirst <= 20, `${enforcer.name} failed to prevent life gain (life became ${lifeAfterFirst})`)
          game.removeFromBattlefield('enf')
          const c2 = game.castFromHand(1, 'lg-2')
          assert.equal(c2.ok, true, c2.error)
          game.drain()
          assert.equal(game.lifeOf(1), lifeAfterFirst + 5, `Life gain still prevented after ${enforcer.name} removed`)
          assertBoardInvariants(game, enforcer.name)
        },
      })
    }
  }

  // 3. B3: Enters-Tapped Statics (A -> B -> C)
  if (hasHelperCards('Grizzly Bears')) {
    for (const enforcer of entersTapped) {
      const spec = {
        seats: [
          { id: 1, hand: [{ name: 'Grizzly Bears', id: 'b1' }, { name: 'Grizzly Bears', id: 'b2' }] },
          { id: 2, battlefield: [{ name: enforcer.name, id: 'enf' }] },
        ],
      }
      tasks.push({
        id: `B3:${enforcer.name}`,
        tier: 'B',
        suite: 'B3-Enters-Tapped',
        title: `Enters-tapped A->B->C: ${enforcer.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          assert.equal(game.castFromHand(1, 'b1').ok, true)
          game.drain()
          assert.equal(game.find('b1')?.rotation, 90, `${enforcer.name} failed to make creature enter tapped`)
          game.removeFromBattlefield('enf')
          assert.equal(game.castFromHand(1, 'b2').ok, true)
          game.drain()
          assert.equal(game.find('b2')?.rotation ?? 0, 0, `Creature still entered tapped after ${enforcer.name} removed`)
          assertBoardInvariants(game, enforcer.name)
        },
      })
    }
  }

  // 4. B4: ETB Trigger Suppressors (A -> B -> C)
  if (hasHelperCards('Elvish Visionary')) {
    for (const enforcer of etbSuppressors) {
      const spec = {
        seats: [
          { id: 1, hand: [{ name: 'Elvish Visionary', id: 'ev-1' }, { name: 'Elvish Visionary', id: 'ev-2' }] },
          { id: 2, battlefield: [{ name: enforcer.name, id: 'enf' }] },
        ],
      }
      tasks.push({
        id: `B4:${enforcer.name}`,
        tier: 'B',
        suite: 'B4-ETB-Suppressors',
        title: `ETB suppressor A->B->C: ${enforcer.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          assert.equal(game.castFromHand(1, 'ev-1').ok, true)
          game.drain()
          assert.equal(game.seat(1).handCards.length, 1, `${enforcer.name} failed to suppress Elvish Visionary draw`)
          game.removeFromBattlefield('enf')
          assert.equal(game.castFromHand(1, 'ev-2').ok, true)
          game.drain()
          assert.equal(game.seat(1).handCards.length, 1, `Elvish Visionary draw still suppressed after ${enforcer.name} removed`)
          assertBoardInvariants(game, enforcer.name)
        },
      })
    }
  }

  // 5. B5: Token Doublers (A -> B -> C)
  if (hasHelperCards('Raise the Alarm')) {
    for (const doubler of tokenDoublers) {
      const spec = {
        seats: [
          {
            id: 1,
            battlefield: [{ name: doubler.name, id: 'dbl' }],
            hand: [{ name: 'Raise the Alarm', id: 'rta-1' }, { name: 'Raise the Alarm', id: 'rta-2' }],
          },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B5:${doubler.name}`,
        tier: 'B',
        suite: 'B5-Token-Doublers',
        title: `Token doubler A->B->C: ${doubler.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          assert.equal(game.castFromHand(1, 'rta-1').ok, true)
          game.drain()
          const tokensWith = game.seat(1).battlefieldCards.filter((c) => c.isToken).length
          assert.equal(tokensWith, 4, `${doubler.name}: expected 4 tokens from Raise the Alarm, got ${tokensWith}`)
          game.removeFromBattlefield('dbl')
          assert.equal(game.castFromHand(1, 'rta-2').ok, true)
          game.drain()
          const tokensAfter = game.seat(1).battlefieldCards.filter((c) => c.isToken).length
          assert.equal(tokensAfter, 6, `Expected +2 tokens (6 total) after ${doubler.name} removed, got ${tokensAfter}`)
          assertBoardInvariants(game, doubler.name)
        },
      })
    }
  }

  // 6. B6: +1/+1 Counter Enhancers (A -> B -> C)
  if (hasHelperCards("Basri's Solidarity", 'Grizzly Bears')) {
    for (const enhancer of counterEnhancers) {
      const spec = {
        seats: [
          {
            id: 1,
            battlefield: [
              { name: enhancer.name, id: 'enh' },
              { name: 'Grizzly Bears', id: 'bear' },
            ],
            hand: [{ name: "Basri's Solidarity", id: 'bs-1' }, { name: "Basri's Solidarity", id: 'bs-2' }],
          },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B6:${enhancer.name}`,
        tier: 'B',
        suite: 'B6-Counter-Enhancers',
        title: `+1/+1 counter enhancer A->B->C: ${enhancer.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          assert.equal(game.castFromHand(1, 'bs-1').ok, true)
          game.drain()
          const firstCounters = game.find('bear')?.plusOneCounters ?? 0
          assert.equal(firstCounters, 2, `${enhancer.name}: expected 2 +1/+1 counters on Grizzly Bears, got ${firstCounters}`)
          game.removeFromBattlefield('enh')
          assert.equal(game.castFromHand(1, 'bs-2').ok, true)
          game.drain()
          const secondCounters = game.find('bear')?.plusOneCounters ?? 0
          assert.equal(secondCounters, 3, `Expected +1 counter (3 total) after ${enhancer.name} removed, got ${secondCounters}`)
          assertBoardInvariants(game, enhancer.name)
        },
      })
    }
  }

  // 7. B7: Unconditional Team Anthems (A -> B -> C)
  if (hasHelperCards('Grizzly Bears')) {
    for (const { card: anthem, bonus } of teamAnthems) {
      const spec = {
        seats: [
          {
            id: 1,
            battlefield: [
              { name: anthem.name, id: 'anthem' },
              { name: 'Grizzly Bears', id: 'bear' },
            ],
          },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B7:${anthem.name}`,
        tier: 'B',
        suite: 'B7-Team-Anthems',
        title: `Team anthem (+${bonus}/+${bonus}) A->B->C: ${anthem.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const buffed = game.view('bear')
          assert.equal(buffed.power, 2 + bonus, `${anthem.name}: expected Grizzly Bears power ${2 + bonus}, got ${buffed.power}`)
          assert.equal(buffed.toughness, 2 + bonus, `${anthem.name}: expected Grizzly Bears toughness ${2 + bonus}, got ${buffed.toughness}`)
          game.removeFromBattlefield('anthem')
          const unbuffed = game.view('bear')
          assert.equal(unbuffed.power, 2, `${anthem.name}: Grizzly Bears power did not revert after removal`)
          assert.equal(unbuffed.toughness, 2, `${anthem.name}: Grizzly Bears toughness did not revert after removal`)
          assertBoardInvariants(game, anthem.name)
        },
      })
    }
  }

  // 8. B8: Unconditional Team Keyword Grants (A -> B -> C)
  if (hasHelperCards('Grizzly Bears')) {
    for (const { card: lord, keyword } of teamKeywords) {
      const spec = {
        seats: [
          {
            id: 1,
            battlefield: [
              { name: lord.name, id: 'lord' },
              { name: 'Grizzly Bears', id: 'bear' },
            ],
          },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B8:${lord.name}:${keyword}`,
        tier: 'B',
        suite: 'B8-Team-Keyword-Grants',
        title: `Team keyword grant (${keyword}) A->B->C: ${lord.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const granted = game.view('bear')
          assert.ok(
            granted.keywords.some((k) => k.toLowerCase() === keyword.toLowerCase()),
            `${lord.name}: failed to grant ${keyword} to Grizzly Bears (got ${JSON.stringify(granted.keywords)})`,
          )
          game.removeFromBattlefield('lord')
          const reverted = game.view('bear')
          assert.ok(
            !reverted.keywords.some((k) => k.toLowerCase() === keyword.toLowerCase()),
            `${lord.name}: ${keyword} persisted on Grizzly Bears after removal`,
          )
          assertBoardInvariants(game, lord.name)
        },
      })
    }
  }

  // 9. B9: Graveyard-Exile Replacements (A -> B -> C)
  if (hasHelperCards('Blood Artist', 'Grizzly Bears')) {
    for (const exiler of gyExilers) {
      const spec = {
        seats: [
          {
            id: 1,
            life: 20,
            battlefield: [
              { name: 'Blood Artist', id: 'artist' },
              { name: 'Grizzly Bears', id: 'bear-1' },
              { name: 'Grizzly Bears', id: 'bear-2' },
            ],
          },
          {
            id: 2,
            life: 20,
            battlefield: [{ name: exiler.name, id: 'exiler' }],
          },
        ],
      }
      tasks.push({
        id: `B9:${exiler.name}`,
        tier: 'B',
        suite: 'B9-Graveyard-Exile-Replacements',
        title: `Graveyard-exile replacement A->B->C: ${exiler.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          game.kill('bear-1')
          game.drain()
          assert.equal(game.seat(1).exileCards.some((c) => c.id === 'bear-1'), true, `${exiler.name} did not exile dying creature`)
          assert.equal(game.lifeOf(1), 20, `${exiler.name}: Blood Artist should not trigger when creature is exiled instead of dying`)

          game.removeFromBattlefield('exiler')
          game.kill('bear-2')
          game.drain(['2'])
          assert.equal(game.seat(1).graveyardCards.some((c) => c.id === 'bear-2'), true, `Creature did not go to graveyard after ${exiler.name} removed`)
          assert.equal(game.lifeOf(1), 21, `Blood Artist did not trigger after ${exiler.name} removed`)
          assertBoardInvariants(game, exiler.name)
        },
      })
    }
  }

  // 10. B10: Unconditional ETB-Draw Creatures × Torpor Orb Suppression (A -> B -> C)
  if (hasHelperCards('Torpor Orb')) {
    for (const creature of etbDrawCreatures) {
      // Skip creatures with X or hybrid mana in cost, or <= 0 printed toughness
      if (/\{X\}|\{[WUBRG2C]\/[WUBRGP]\}/i.test(creature.mana_cost ?? '') || Number(creature.toughness) <= 0) continue
      const spec = {
        seats: [
          {
            id: 1,
            hand: [
              { name: creature.name, id: 'c-suppressed' },
              { name: creature.name, id: 'c-active' },
            ],
          },
          {
            id: 2,
            battlefield: [{ name: 'Torpor Orb', id: 'orb' }],
          },
        ],
      }
      tasks.push({
        id: `B10:${creature.name}`,
        tier: 'B',
        suite: 'B10-ETB-Draw-Creatures',
        title: `ETB-draw creature × Torpor Orb A->B->C: ${creature.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          // Under Torpor Orb: enters battlefield, draws 0 cards
          const c1 = game.castFromHand(1, 'c-suppressed')
          assert.equal(c1.ok, true, `Failed to cast ${creature.name}: ${c1.error}`)
          game.drain()
          assert.equal(game.seat(1).handCards.length, 1, `${creature.name} drew a card despite Torpor Orb`)

          // Remove Torpor Orb (and first copy in case legendary!): enters battlefield and draws 1 card
          game.removeFromBattlefield('orb')
          game.removeFromBattlefield('c-suppressed')
          game.refillMana()
          const c2 = game.castFromHand(1, 'c-active')
          assert.equal(c2.ok, true, `Failed to cast 2nd ${creature.name}: ${c2.error}`)
          game.drain()
          assert.ok(game.seat(1).handCards.length >= 1, `${creature.name} failed to draw at least 1 card on ETB`)
          assertBoardInvariants(game, creature.name)
        },
      })
    }
  }

  return tasks
}
