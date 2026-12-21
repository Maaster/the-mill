// Tier B: Auto-Mined Behavioral `A -> B -> C` Cohort Sweeps across all 32,000+ `full` cards.
// Exercises 3,500+ cards across 26 behavioral cohorts with 100% authentic catalog hydration,
// positive & negative target verification, Stax/suppressor interaction, and removal rollback checks.

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import { getLandManaOptionsForGame } from '../../server/rules-engine.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { buildWave3FullCatalogTierBTasks } from './tier-b-wave3-full-catalog.mjs'
import { settlePendingWithRng } from './tier-c-fuzzer.mjs'

function stripReminderText(oracle) {
  return String(oracle ?? '').replace(/\([^)]*\)/g, '')
}

function isSimplePermanentFrontFace(card) {
  const tl = String(card.type_line ?? '').split('//')[0]
  if (!/\b(Creature|Enchantment|Artifact)\b/i.test(tl)) return false
  if (/\b(Instant|Sorcery|Aura|Equipment|Vehicle|Saga|Class|Case|Room|Battle|Planeswalker)\b/i.test(tl)) return false
  if (Array.isArray(card.card_faces) && card.card_faces.length > 1) return false
  return true
}

function hasNoConditionalWrapper(line) {
  return !/\b(as long as|during your turn|during each|if you|unless|while|whenever|when|at the beginning|until end of turn|this turn|in your graveyard|chosen|named)\b/i.test(line)
}

function drainAllWithRng(game, seed = 101, maxSteps = 80) {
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
  settlePendingWithRng(game, rng)
}

const CANONICAL_KEYWORDS = new Map([
  ['flying', 'Flying'],
  ['first strike', 'First strike'],
  ['double strike', 'Double strike'],
  ['deathtouch', 'Deathtouch'],
  ['haste', 'Haste'],
  ['hexproof', 'Hexproof'],
  ['indestructible', 'Indestructible'],
  ['lifelink', 'Lifelink'],
  ['menace', 'Menace'],
  ['reach', 'Reach'],
  ['trample', 'Trample'],
  ['vigilance', 'Vigilance'],
  ['flash', 'Flash'],
  ['defender', 'Defender'],
])

const EVERGREEN_LINE_RE = /^(?:Flying|First strike|Double strike|Deathtouch|Haste|Hexproof|Indestructible|Lifelink|Menace|Reach|Trample|Vigilance|Flash|Defender)(?:,\s*(?:flying|first strike|double strike|deathtouch|haste|hexproof|indestructible|lifelink|menace|reach|trample|vigilance|flash|defender))*$/i

const MANA_SYMBOL_TO_COLOR = {
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
  C: 'colorless',
}

function wordToCount(word) {
  const w = String(word ?? '').toLowerCase()
  if (w === 'a' || w === 'an' || w === 'one') return 1
  if (w === 'two') return 2
  if (w === 'three') return 3
  if (w === 'four') return 4
  const n = Number(w)
  return Number.isSafeInteger(n) ? n : 1
}

export function buildTierBTasks(catalog, { tierBWave = 'all', setFilterNames = null } = {}) {
  const { cardMap, fullCards } = catalog
  const tasks = []

  const hasHelperCards = (...names) => names.every((n) => cardMap.has(n))

  // Build exact set of real printed creature subtypes from the catalog ("Creature — Elf Druid" -> "elf", "druid")
  const realCreatureSubtypes = new Set()
  for (const { card } of fullCards) {
    const frontTl = String(card.type_line ?? '').split('//')[0]
    const [typesPart, subPart] = frontTl.split(/\s+—\s+/)
    if (subPart && /\bCreature\b/.test(typesPart) && !/\b(Plane|Dungeon|Attraction|Contraption)\b/.test(typesPart)) {
      for (const st of subPart.trim().split(/\s+/)) {
        if (/^[A-Z][a-z'-]+$/.test(st)) realCreatureSubtypes.add(st.toLowerCase())
      }
    }
  }

  // Wave 1 cohorts (B1–B10)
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

  // Wave 2 cohorts (B11–B26)
  const subtypeLordAnthems = []
  const subtypeLordKeywords = []
  const etbLifegainPerms = []
  const tapManaPerms = []
  const tapLifeOrDrawPerms = []
  const drawOrLifeSpells = []
  const burnOrKillSpells = []
  const spellCostReducers = []
  const keywordCreaturesHumility = []
  const pumpSpells = []
  const equipmentBuffs = []
  const auraBuffs = []
  const nonbasicDualLands = []
  const astSelfEtbCreatures = []
  const astSelfDiesCreatures = []

  for (const { card, definition } of fullCards) {
    if (!definition) continue
    const singleFace = !Array.isArray(card.card_faces) || card.card_faces.length <= 1
    if (!singleFace) continue

    const frontTl = String(card.type_line ?? '').split('//')[0]
    const cleanOracle = stripReminderText(card.oracle_text).trim()
    if (/\bLevel up\b/i.test(cleanOracle)) continue
    const lines = cleanOracle.split('\n').map((l) => l.trim()).filter(Boolean)
    const escapedName = card.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const hasCleanCastCost = !/\{X\}|\{[WUBRG2C]\/[WUBRGP]\}/i.test(card.mana_cost ?? '')
    const hasNoAltCastComplication = !/additional cost|sacrifice a|discard a|pay \{|kicker|prototype|bargain|emerge|exploit|as (?:this|[\w', -]+) enters|devour|amplify|bloodthirst|riot|fabricate|modular|graft|sunburst|radiance|subgame|win the game|lose the game|champion a/i.test(cleanOracle)

    if (isSimplePermanentFrontFace(card)) {
      for (const line of lines) {
        if (hasNoConditionalWrapper(line)) {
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
            teamAnthems.push({ card, isOther: /^Other\b/i.test(anthemMatch[1]), bonus: Number(anthemMatch[2]) })
          }

          const kwMatch = line.match(
            /^(Other creatures|Creatures) you control have (flying|haste|vigilance|trample|lifelink|deathtouch|menace|hexproof|indestructible)\.$/i,
          )
          if (kwMatch) {
            const canonicalKw = CANONICAL_KEYWORDS.get(kwMatch[2].toLowerCase())
            teamKeywords.push({ card, keyword: canonicalKw })
          }

          if (/^If a card or token would be put into (a|an opponent's) graveyard from anywhere, exile it instead\.$/i.test(line)) {
            gyExilers.push(card)
          }

          // B11: Subtype / Tribal Lord Anthems ("Other Elf creatures you control get +1/+1.")
          const lordAnthemMatch = line.match(/^(Other )?([A-Z][a-z'-]+) creatures you control get \+([123])\/\+([123])\.$/i)
          if (lordAnthemMatch && realCreatureSubtypes.has(lordAnthemMatch[2].toLowerCase())) {
            subtypeLordAnthems.push({
              card,
              isOther: Boolean(lordAnthemMatch[1]),
              subtype: lordAnthemMatch[2],
              dP: Number(lordAnthemMatch[3]),
              dT: Number(lordAnthemMatch[4]),
            })
          }

          // B12: Subtype / Tribal Lord Keyword Grants ("Other Merfolk creatures you control have flying.")
          const lordKwMatch = line.match(
            /^(Other )?([A-Z][a-z'-]+) creatures you control have (flying|haste|vigilance|trample|lifelink|deathtouch|menace|first strike|double strike|hexproof|indestructible|reach)\.$/i,
          )
          if (lordKwMatch && realCreatureSubtypes.has(lordKwMatch[2].toLowerCase())) {
            subtypeLordKeywords.push({
              card,
              isOther: Boolean(lordKwMatch[1]),
              subtype: lordKwMatch[2],
              keyword: CANONICAL_KEYWORDS.get(lordKwMatch[3].toLowerCase()),
            })
          }

          // B20: Type-based spell cost reducers
          const costRedMatch = line.match(/^(Artifact|Enchantment|Creature|Instant and sorcery|Noncreature) spells you cast cost \{([12])\} less to cast\.$/i)
          if (costRedMatch) {
            spellCostReducers.push({
              card,
              category: costRedMatch[1].toLowerCase(),
              reduction: Number(costRedMatch[2]),
            })
          }
        }

        // B13: Unconditional ETB gain N life permanents
        const etbLifeMatch = line.match(new RegExp(`^When (?:this (?:creature|artifact|enchantment|permanent)|${escapedName}) enters, you gain (\\d+) life\\.$`, 'i'))
        if (etbLifeMatch && hasCleanCastCost && hasNoAltCastComplication && (!/\bCreature\b/i.test(frontTl) || Number(card.toughness) > 0)) {
          const spellAb = definition.faces?.[0]?.abilities?.find((a) => a.kind === 'spell')
          if (!spellAb?.target && !spellAb?.cost?.parts?.length) {
            etbLifegainPerms.push({ card, life: Number(etbLifeMatch[1]) })
          }
        }

        // B16: Nonland Artifacts & Creatures with "{T}: Add {X}."
        const tapManaMatch = line.match(/^\{T\}: Add \{([WUBRGC])\}\.$/i)
        if (tapManaMatch && /\b(Artifact|Creature)\b/i.test(frontTl) && !/\bLand\b/i.test(frontTl)) {
          if (!/\bCreature\b/i.test(frontTl) || Number(card.toughness) > 0) {
            tapManaPerms.push({
              card,
              isArtifact: /\bArtifact\b/i.test(frontTl),
              isCreature: /\bCreature\b/i.test(frontTl),
              color: MANA_SYMBOL_TO_COLOR[tapManaMatch[1].toUpperCase()],
            })
          }
        }

        // B17: Artifacts & Creatures with "{T}: You gain N life." or "{T}: Draw a card."
        const tapLifeMatch = line.match(/^\{T\}: You gain (\d+) life\.$/i)
        const tapDrawMatch = /^\{T\}: Draw a card\.$/i.test(line)
        if ((tapLifeMatch || tapDrawMatch) && /\b(Artifact|Creature)\b/i.test(frontTl) && !/\bLand\b/i.test(frontTl)) {
          if (!/\bCreature\b/i.test(frontTl) || Number(card.toughness) > 0) {
            tapLifeOrDrawPerms.push({
              card,
              gainLife: tapLifeMatch ? Number(tapLifeMatch[1]) : 0,
              drawCards: tapDrawMatch ? 1 : 0,
            })
          }
        }
      }
    }

    // B10: Single-faced creatures with unconditional "When this creature / <name> enters, draw a card."
    if (
      /\bCreature\b/i.test(frontTl)
      && !/\b(Aura|Vehicle)\b/i.test(frontTl)
      && hasCleanCastCost
      && hasNoAltCastComplication
      && Number(card.toughness) > 0
    ) {
      const selfDrawRe = new RegExp(`^When (?:this creature|${escapedName}) enters, draw a card\\.$`, 'i')
      if (lines.some((l) => selfDrawRe.test(l))) {
        etbDrawCreatures.push(card)
      }

      // B21: Evergreen Keyword Creatures tested against Humility + Glorious Anthem (A -> B -> C)
      if (/^\d+$/.test(String(card.power)) && /^\d+$/.test(String(card.toughness)) && lines.length >= 1 && lines.every((l) => EVERGREEN_LINE_RE.test(l))) {
        const kws = lines
          .flatMap((l) => l.split(','))
          .map((s) => CANONICAL_KEYWORDS.get(s.trim().toLowerCase()))
          .filter(Boolean)
        if (kws.length >= 1) {
          keywordCreaturesHumility.push({
            card,
            baseP: Number(card.power),
            baseT: Number(card.toughness),
            keywords: [...new Set(kws)],
          })
        }
      }

      // B25 & B26: AST-mined complex self-ETB and self-Dies creatures
      const spellAb = definition.faces?.[0]?.abilities?.find((a) => a.kind === 'spell')
      if (!spellAb?.target && !spellAb?.cost?.parts?.length && !spellAb?.body?.additionalCosts?.length) {
        const trigs = (definition.abilities ?? []).filter((a) => a.kind === 'triggered')
        const hasSpellCastTrig = trigs.some((t) => t.event?.type === 'spell-cast')
        const hasLtbTrig = trigs.some((t) => t.event?.type === 'permanent-left-battlefield')

        const selfEtbs = trigs.filter((t) =>
          t.event?.type === 'permanent-entered'
          && t.event?.cardId === 'sourceCard'
          && !t.target
          && !t.condition
          && !t.requires
          && !(t.effect ?? []).some((ins) => Array.isArray(ins?.targets) && ins.targets.length > 0),
        )
        if (selfEtbs.length >= 1 && !hasSpellCastTrig && !etbDrawCreatures.includes(card)) {
          astSelfEtbCreatures.push(card)
        }

        const selfDies = trigs.filter((t) =>
          t.event?.type === 'creature-died'
          && t.event?.cardId === 'sourceCard'
          && !t.target
          && !t.condition
          && !t.requires
          && !(t.effect ?? []).some((ins) => Array.isArray(ins?.targets) && ins.targets.length > 0),
        )
        if (selfDies.length >= 1 && !hasLtbTrig) {
          astSelfDiesCreatures.push(card)
        }
      }
    }

    // B22: Equipment with "Equipped creature gets +N/+M [and has <kw>]." + "Equip {K}"
    if (/\bEquipment\b/i.test(frontTl) && lines.length === 2 && /^Equip \{\d+\}$/i.test(lines[1])) {
      const eqM = lines[0].match(/^Equipped creature gets \+(\d+)\/\+(\d+)(?: and has (flying|haste|vigilance|trample|lifelink|deathtouch|menace|first strike|double strike|reach|hexproof|indestructible))?\.$/i)
      if (eqM) {
        equipmentBuffs.push({
          card,
          dP: Number(eqM[1]),
          dT: Number(eqM[2]),
          keyword: eqM[3] ? CANONICAL_KEYWORDS.get(eqM[3].toLowerCase()) : null,
        })
      }
    }

    // B23: Auras with "Enchant creature" + "Enchanted creature gets ±N/±M [and has <kw>]."
    if (/\bEnchantment\b/i.test(frontTl) && /\bAura\b/i.test(frontTl) && hasCleanCastCost && lines.length === 2 && /^Enchant creature$/i.test(lines[0])) {
      const auM = lines[1].match(/^Enchanted creature gets ([+-]\d+)\/([+-]\d+)(?: and has (flying|haste|vigilance|trample|lifelink|deathtouch|menace|first strike|double strike|reach|hexproof|indestructible))?\.$/i)
      if (auM && Number(auM[2]) >= -2) {
        auraBuffs.push({
          card,
          dP: Number(auM[1]),
          dT: Number(auM[2]),
          keyword: auM[3] ? CANONICAL_KEYWORDS.get(auM[3].toLowerCase()) : null,
        })
      }
    }

    // B24: Nonbasic Dual/Tri Lands under Blood Moon (A -> B -> C)
    if (/\bLand\b/i.test(frontTl) && !/\b(Basic|Creature|Saga|Urza's)\b/i.test(frontTl) && lines.length >= 1 && lines.length <= 2) {
      const allSimpleLandLines = lines.every(
        (l) => /^(?:This land|[A-Z][\w', -]+) enters tapped\.$/i.test(l)
          || /^\{T\}: Add \{[WUBRGC]\}(?:, \{[WUBRGC]\})*,? or \{[WUBRGC]\}\.$/i.test(l),
      )
      const addLine = lines.find((l) => /^\{T\}: Add /i.test(l))
      const nonRedSym = addLine?.match(/\{([WUBG])\}/)?.[1]
      if (allSimpleLandLines && nonRedSym) {
        nonbasicDualLands.push({
          card,
          expectedColor: MANA_SYMBOL_TO_COLOR[nonRedSym],
        })
      }
    }

    // B18 & B19: Single-line Instants & Sorceries (Draw/Life, Burn/Destroy/Exile, Pump)
    if (/^(?:Instant|Sorcery)\b/i.test(frontTl) && lines.length === 1 && hasCleanCastCost) {
      const l0 = lines[0]
      const drawOnlyM = l0.match(/^Draw (a|two|three|four) cards?\.$/i)
      const lifeOnlyM = l0.match(/^You gain (\d+) life\.$/i)
      if (drawOnlyM || lifeOnlyM) {
        drawOrLifeSpells.push({
          card,
          draws: drawOnlyM ? wordToCount(drawOnlyM[1]) : 0,
          life: lifeOnlyM ? Number(lifeOnlyM[1]) : 0,
        })
      }

      const destroyM = /^Destroy target creature\.$/i.test(l0)
      const exileM = /^Exile target creature\.$/i.test(l0)
      const burnAnyM = l0.match(new RegExp(`^(?:${escapedName}|This spell) deals (\\d+) damage to (?:any target|target player or planeswalker)\\.$`, 'i'))
      if (destroyM || exileM || burnAnyM) {
        burnOrKillSpells.push({
          card,
          mode: destroyM ? 'destroy' : exileM ? 'exile' : 'burnPlayer',
          dmg: burnAnyM ? Number(burnAnyM[1]) : 0,
        })
      }

      const pumpM = l0.match(/^Target creature gets \+(\d+)\/\+(\d+)(?: and gains (flying|haste|vigilance|trample|lifelink|deathtouch|menace|first strike|double strike|reach|hexproof|indestructible))? until end of turn\.$/i)
      if (pumpM) {
        pumpSpells.push({
          card,
          dP: Number(pumpM[1]),
          dT: Number(pumpM[2]),
          keyword: pumpM[3] ? CANONICAL_KEYWORDS.get(pumpM[3].toLowerCase()) : null,
        })
      }
    }
  }

  // ============================================================================
  // Wave 1 Suites (B1–B10)
  // ============================================================================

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
  if (hasHelperCards("Chaplain's Blessing")) {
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
          const c1 = game.castFromHand(1, 'c-suppressed')
          assert.equal(c1.ok, true, `Failed to cast ${creature.name}: ${c1.error}`)
          game.drain()
          assert.equal(game.seat(1).handCards.length, 1, `${creature.name} drew a card despite Torpor Orb`)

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

  // ============================================================================
  // Wave 2 Suites (B11–B26)
  // ============================================================================

  // 11. B11: Subtype / Tribal Lord Anthems — Positive (Changeling), Negative (non-matching Bear & "Other" self), Rollback
  if (hasHelperCards('Universal Automaton', 'Grizzly Bears')) {
    for (const { card: lord, isOther, subtype, dP, dT } of subtypeLordAnthems) {
      const spec = {
        seats: [
          {
            id: 1,
            battlefield: [
              { name: lord.name, id: 'lord' },
              { name: 'Universal Automaton', id: 'changeling' },
              { name: 'Grizzly Bears', id: 'nonmatch-bear' },
            ],
          },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B11:${lord.name}:${subtype}`,
        tier: 'B',
        suite: 'B11-Subtype-Lord-Anthems',
        title: `Tribal lord (${isOther ? 'Other ' : ''}${subtype} +${dP}/+${dT}) A->B->C: ${lord.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          // Universal Automaton has Changeling (all creature types) -> MUST get +dP/+dT!
          const chView = game.view('changeling')
          assert.equal(chView.power, 1 + dP, `${lord.name}: Changeling expected power ${1 + dP}, got ${chView.power}`)
          assert.equal(chView.toughness, 1 + dT, `${lord.name}: Changeling expected toughness ${1 + dT}, got ${chView.toughness}`)

          // Grizzly Bears is only a Bear -> must NOT be buffed unless subtype === 'Bear' (or lord grants Bear subtype)
          if (subtype.toLowerCase() !== 'bear' && !/\bbecomes?\b|\bin addition to\b/i.test(lord.oracle_text ?? '')) {
            const bearView = game.view('nonmatch-bear')
            assert.equal(bearView.power, 2, `${lord.name} (${subtype} lord) leaked buff onto non-${subtype} Grizzly Bears!`)
          }

          // If "Other <Subtype>...", lord must NOT buff itself (when numeric P/T and single anthem line)!
          if (isOther && /^\d+$/.test(String(lord.power)) && (lord.oracle_text ?? '').split('\n').filter((l) => /get \+/i.test(l)).length === 1) {
            const selfView = game.view('lord')
            assert.equal(selfView.power, Number(lord.power), `${lord.name}: "Other ${subtype}" lord erroneously buffed itself!`)
          }

          game.removeFromBattlefield('lord')
          assert.equal(game.view('changeling').power, 1, `${lord.name}: Changeling power did not revert after removal`)
          assert.equal(game.view('changeling').toughness, 1, `${lord.name}: Changeling toughness did not revert after removal`)
          assertBoardInvariants(game, lord.name)
        },
      })
    }
  }

  // 12. B12: Subtype / Tribal Lord Keyword Grants (A -> B -> C)
  if (hasHelperCards('Universal Automaton', 'Grizzly Bears')) {
    for (const { card: lord, subtype, keyword } of subtypeLordKeywords) {
      const spec = {
        seats: [
          {
            id: 1,
            battlefield: [
              { name: lord.name, id: 'lord' },
              { name: 'Universal Automaton', id: 'changeling' },
              { name: 'Grizzly Bears', id: 'nonmatch-bear' },
            ],
          },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B12:${lord.name}:${subtype}:${keyword}`,
        tier: 'B',
        suite: 'B12-Subtype-Lord-Keywords',
        title: `Tribal keyword lord (${subtype} -> ${keyword}) A->B->C: ${lord.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const chView = game.view('changeling')
          assert.ok(
            chView.keywords.some((k) => k.toLowerCase() === keyword.toLowerCase()),
            `${lord.name}: failed to grant ${keyword} to Changeling (got ${JSON.stringify(chView.keywords)})`,
          )
          if (subtype.toLowerCase() !== 'bear' && !/\bin addition to\b/i.test(lord.oracle_text ?? '')) {
            assert.ok(
              !game.view('nonmatch-bear').keywords.some((k) => k.toLowerCase() === keyword.toLowerCase()),
              `${lord.name}: leaked ${keyword} onto non-${subtype} Grizzly Bears`,
            )
          }
          game.removeFromBattlefield('lord')
          assert.ok(
            !game.view('changeling').keywords.some((k) => k.toLowerCase() === keyword.toLowerCase()),
            `${lord.name}: ${keyword} persisted on Changeling after removal`,
          )
          assertBoardInvariants(game, lord.name)
        },
      })
    }
  }

  // 13. B13: ETB Life-Gain Permanents × Sulfuric Vortex No-Lifegain Lock (A -> B -> C)
  if (hasHelperCards('Sulfuric Vortex')) {
    for (const { card: perm, life } of etbLifegainPerms) {
      const spec = {
        seats: [
          {
            id: 1,
            life: 20,
            hand: [
              { name: perm.name, id: 'p-locked' },
              { name: perm.name, id: 'p-open' },
            ],
          },
          { id: 2, life: 20, battlefield: [{ name: 'Sulfuric Vortex', id: 'vortex' }] },
        ],
      }
      tasks.push({
        id: `B13:${perm.name}`,
        tier: 'B',
        suite: 'B13-ETB-Lifegain-Permanents',
        title: `ETB gain ${life} life × Sulfuric Vortex A->B->C: ${perm.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const c1 = game.castFromHand(1, 'p-locked')
          assert.equal(c1.ok, true, `${perm.name}: cast failed: ${c1.error}`)
          drainAllWithRng(game, 13)
          assert.ok(game.lifeOf(1) <= 20, `${perm.name}: gained life despite Sulfuric Vortex`)

          game.removeFromBattlefield('vortex')
          game.removeFromBattlefield('p-locked')
          game.seat(1).lifeTotal = 20
          game.refillMana()
          const c2 = game.castFromHand(1, 'p-open')
          assert.equal(c2.ok, true, `${perm.name}: 2nd cast failed: ${c2.error}`)
          drainAllWithRng(game, 14)
          assert.ok(game.lifeOf(1) >= 20 + life, `${perm.name}: expected life >= ${20 + life}, got ${game.lifeOf(1)}`)
          assertBoardInvariants(game, perm.name)
        },
      })
    }
  }

  // 14. B16: Tap Mana Rocks & Mana Dorks × Collector Ouphe / Linvala Lock (A -> B -> C)
  if (hasHelperCards('Collector Ouphe', 'Linvala, Keeper of Silence')) {
    for (const { card: perm, isArtifact, color } of tapManaPerms) {
      const lockName = isArtifact ? 'Collector Ouphe' : 'Linvala, Keeper of Silence'
      const spec = {
        seats: [
          {
            id: 1,
            mana: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
            battlefield: [{ name: perm.name, id: 'mana-src', enteredTurnNumber: 0 }],
          },
          { id: 2, battlefield: [{ name: lockName, id: 'lock' }] },
        ],
      }
      tasks.push({
        id: `B16:${perm.name}:${color}`,
        tier: 'B',
        suite: 'B16-Tap-Mana-Rocks-And-Dorks',
        title: `Tap mana (${color}) × ${lockName} A->B->C: ${perm.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const blocked = game.activate('mana-src', { seatId: 1, index: 0 })
          assert.equal(blocked.ok, false, `${perm.name}: mana activation should be blocked by ${lockName}`)

          game.removeFromBattlefield('lock')
          // Find the matching {T}: Add {<color>} ability index (usually 0, or higher if creature has earlier abilities)
          let activatedOk = false
          for (let idx = 0; idx < 4; idx += 1) {
            const res = game.activate('mana-src', { seatId: 1, index: idx })
            if (res.ok && game.seat(1).manaCounters[color] >= 1) {
              activatedOk = true
              break
            }
          }
          assert.equal(activatedOk, true, `${perm.name}: failed to tap for ${color} mana after ${lockName} removed`)
          assert.equal(game.find('mana-src')?.rotation, 90, `${perm.name}: should be tapped after {T} mana activation`)
          assertBoardInvariants(game, perm.name)
        },
      })
    }
  }

  // 15. B17: Tap Activated Life/Draw Permanents × Pithing Needle Lock (A -> B -> C)
  if (hasHelperCards('Pithing Needle')) {
    for (const { card: perm, gainLife, drawCards } of tapLifeOrDrawPerms) {
      const spec = {
        seats: [
          {
            id: 1,
            life: 20,
            battlefield: [{ name: perm.name, id: 'act-src', enteredTurnNumber: 0 }],
          },
          {
            id: 2,
            battlefield: [{ name: 'Pithing Needle', id: 'needle', extra: { chosenCardName: perm.name } }],
          },
        ],
      }
      tasks.push({
        id: `B17:${perm.name}`,
        tier: 'B',
        suite: 'B17-Tap-Activated-Life-Draw',
        title: `Tap activated ability × Pithing Needle A->B->C: ${perm.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          // Ensure Pithing Needle has both common card-name fields set for pre-placed permanents
          const needle = game.find('needle')
          needle.chosenCardName = perm.name
          needle.namedCard = perm.name
          game.refresh()

          const blocked = game.activate('act-src', { seatId: 1, index: 0 })
          assert.equal(blocked.ok, false, `${perm.name}: should be blocked by Pithing Needle naming ${perm.name}`)

          game.removeFromBattlefield('needle')
          let ok = false
          for (let idx = 0; idx < 4; idx += 1) {
            const res = game.activate('act-src', { seatId: 1, index: idx })
            if (res.ok) {
              ok = true
              break
            }
          }
          assert.equal(ok, true, `${perm.name}: failed to activate after Pithing Needle removed`)
          drainAllWithRng(game, 17)
          if (gainLife > 0) assert.equal(game.lifeOf(1), 20 + gainLife, `${perm.name}: expected ${20 + gainLife} life`)
          if (drawCards > 0) assert.equal(game.seat(1).handCards.length, drawCards, `${perm.name}: expected ${drawCards} drawn card`)
          assertBoardInvariants(game, perm.name)
        },
      })
    }
  }

  // 16. B18: Direct Draw & Life-Gain Instants/Sorceries
  for (const { card: sp, draws, life } of drawOrLifeSpells) {
    const spec = {
      seats: [
        { id: 1, life: 20, hand: [{ name: sp.name, id: 'sp' }] },
        { id: 2, life: 20 },
      ],
    }
    tasks.push({
      id: `B18:${sp.name}`,
      tier: 'B',
      suite: 'B18-Draw-And-Life-Spells',
      title: `Spell resolution (draws=${draws}, life=${life}): ${sp.name}`,
      reproSpec: spec,
      run: () => {
        const game = createMassBoardstate(cardMap, spec)
        const cRes = game.castFromHand(1, 'sp')
        assert.equal(cRes.ok, true, `${sp.name}: cast failed: ${cRes.error}`)
        drainAllWithRng(game, 18)
        assert.equal(game.seat(1).handCards.length, draws, `${sp.name}: expected ${draws} cards in hand`)
        assert.equal(game.lifeOf(1), 20 + life, `${sp.name}: expected ${20 + life} life`)
        assertBoardInvariants(game, sp.name)
      },
    })
  }

  // 17. B19: Burn, Destroy & Exile Removal Instants/Sorceries
  if (hasHelperCards('Grizzly Bears')) {
    for (const { card: sp, mode, dmg } of burnOrKillSpells) {
      const spec = {
        seats: [
          { id: 1, life: 20, hand: [{ name: sp.name, id: 'sp' }] },
          { id: 2, life: 20, battlefield: [{ name: 'Grizzly Bears', id: 'victim' }] },
        ],
      }
      tasks.push({
        id: `B19:${sp.name}`,
        tier: 'B',
        suite: 'B19-Removal-And-Burn-Spells',
        title: `Removal/burn spell (${mode}): ${sp.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const targets = mode === 'burnPlayer' ? { targetSeatId: 2 } : { targetCardId: 'victim' }
          const cRes = game.castFromHand(1, 'sp', targets)
          assert.equal(cRes.ok, true, `${sp.name}: cast failed: ${cRes.error}`)
          drainAllWithRng(game, 19)
          game.sba()
          if (mode === 'destroy') {
            assert.equal(game.find('victim'), undefined, `${sp.name}: failed to destroy Grizzly Bears`)
            assert.ok(game.seat(2).graveyardCards.some((c) => c.id === 'victim'))
          } else if (mode === 'exile') {
            assert.equal(game.find('victim'), undefined, `${sp.name}: failed to exile Grizzly Bears`)
            assert.ok(game.seat(2).exileCards.some((c) => c.id === 'victim'))
          } else {
            assert.equal(game.lifeOf(2), 20 - dmg, `${sp.name}: expected seat 2 life ${20 - dmg}, got ${game.lifeOf(2)}`)
          }
          assertBoardInvariants(game, sp.name)
        },
      })
    }
  }

  // 18. B20: Type-Specific Spell Cost Reducers (A -> B -> C)
  if (hasHelperCards('Hill Giant', 'Juggernaut', 'Divination', 'Pacifism')) {
    const sampleByCat = {
      artifact: { name: 'Juggernaut', generic: 4, color: 'colorless', colored: 0, targets: {} },
      creature: { name: 'Hill Giant', generic: 3, color: 'red', colored: 1, targets: {} },
      'instant and sorcery': { name: 'Divination', generic: 2, color: 'blue', colored: 1, targets: {} },
      noncreature: { name: 'Divination', generic: 2, color: 'blue', colored: 1, targets: {} },
      enchantment: { name: 'Pacifism', generic: 1, color: 'white', colored: 1, targets: { targetCardId: 'opp-bear' } },
    }
    for (const { card: reducer, category, reduction } of spellCostReducers) {
      const sample = sampleByCat[category]
      if (!sample || !cardMap.has(sample.name)) continue
      const reducedGeneric = Math.max(0, sample.generic - reduction)
      const spec = {
        seats: [
          {
            id: 1,
            mana: { [sample.color]: sample.colored, ...(sample.color === 'colorless' ? {} : { colorless: reducedGeneric }) },
            battlefield: [{ name: reducer.name, id: 'red' }],
            hand: [{ name: sample.name, id: 'sp-1' }, { name: sample.name, id: 'sp-2' }],
          },
          { id: 2, battlefield: [{ name: 'Grizzly Bears', id: 'opp-bear' }] },
        ],
      }
      if (sample.color === 'colorless') spec.seats[0].mana.colorless = reducedGeneric
      tasks.push({
        id: `B20:${reducer.name}`,
        tier: 'B',
        suite: 'B20-Spell-Cost-Reducers',
        title: `Cost reducer (${category} -{${reduction}}) A->B->C: ${reducer.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const c1 = game.castFromHand(1, 'sp-1', sample.targets)
          assert.equal(c1.ok, true, `${reducer.name}: reduced mana should cast ${sample.name}: ${c1.error}`)
          drainAllWithRng(game, 20)

          // Remove reducer and provide the exact same reduced mana -> must now FAIL (short by reduction)!
          game.removeFromBattlefield('red')
          game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, [sample.color]: sample.colored }
          if (sample.color === 'colorless') game.seat(1).manaCounters.colorless = reducedGeneric
          else game.seat(1).manaCounters.colorless = reducedGeneric
          const c2Short = game.castFromHand(1, 'sp-2', sample.targets)
          assert.equal(c2Short.ok, false, `${reducer.name}: discount persisted after removal!`)
          assertBoardInvariants(game, reducer.name)
        },
      })
    }
  }

  // 19. B21: Evergreen Keyword Creatures × Humility + Glorious Anthem Layers (A -> B -> C)
  if (hasHelperCards('Humility', 'Glorious Anthem')) {
    for (const { card: cr, baseP, baseT, keywords } of keywordCreaturesHumility) {
      const spec = {
        seats: [
          { id: 1, battlefield: [{ name: cr.name, id: 'subj' }] },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B21:${cr.name}`,
        tier: 'B',
        suite: 'B21-Keyword-Creatures-Humility',
        title: `Keyword creature × Humility + Anthem A->B->C: ${cr.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          // Phase A: exact printed P/T and keywords
          const vA = game.view('subj')
          assert.equal(vA.power, baseP, `${cr.name}: baseline power mismatch`)
          assert.equal(vA.toughness, baseT, `${cr.name}: baseline toughness mismatch`)
          for (const kw of keywords) {
            assert.ok(vA.keywords.some((k) => k.toLowerCase() === kw.toLowerCase()), `${cr.name}: missing printed ${kw}`)
          }

          // Phase B: Humility (1/1, loses abilities) + Glorious Anthem (+1/+1) => 2/2 with 0 keywords
          game.put(2, 'Humility', 'hum')
          game.put(1, 'Glorious Anthem', 'anth')
          const vB = game.view('subj')
          assert.equal(vB.power, 2, `${cr.name}: expected 2/2 under Humility + Anthem, got ${vB.power}/${vB.toughness}`)
          assert.equal(vB.toughness, 2)
          for (const kw of keywords) {
            assert.ok(!vB.keywords.some((k) => k.toLowerCase() === kw.toLowerCase()), `${cr.name}: retained ${kw} under Humility`)
          }

          // Phase C: Remove Humility & Anthem -> restores printed P/T and keywords
          game.removeFromBattlefield('hum')
          game.removeFromBattlefield('anth')
          const vC = game.view('subj')
          assert.equal(vC.power, baseP)
          assert.equal(vC.toughness, baseT)
          for (const kw of keywords) {
            assert.ok(vC.keywords.some((k) => k.toLowerCase() === kw.toLowerCase()), `${cr.name}: failed to restore ${kw}`)
          }
          assertBoardInvariants(game, cr.name)
        },
      })
    }
  }

  // 20. B22: Combat Pump Spells (Layer 7c + Layer 6 EOT Grant)
  if (hasHelperCards('Grizzly Bears')) {
    for (const { card: sp, dP, dT, keyword } of pumpSpells) {
      const spec = {
        seats: [
          { id: 1, battlefield: [{ name: 'Grizzly Bears', id: 'bear' }], hand: [{ name: sp.name, id: 'pump' }] },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B22:${sp.name}`,
        tier: 'B',
        suite: 'B22-Pump-Spells',
        title: `Pump spell (+${dP}/+${dT}${keyword ? ' ' + keyword : ''}): ${sp.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const cRes = game.castFromHand(1, 'pump', { targetCardId: 'bear' })
          assert.equal(cRes.ok, true, `${sp.name}: cast failed: ${cRes.error}`)
          drainAllWithRng(game, 22)
          const v = game.view('bear')
          assert.equal(v.power, 2 + dP, `${sp.name}: expected power ${2 + dP}, got ${v.power}`)
          assert.equal(v.toughness, 2 + dT, `${sp.name}: expected toughness ${2 + dT}, got ${v.toughness}`)
          if (keyword) {
            assert.ok(v.keywords.some((k) => k.toLowerCase() === keyword.toLowerCase()), `${sp.name}: missing granted ${keyword}`)
          }
          assertBoardInvariants(game, sp.name)
        },
      })
    }
  }

  // 21. B23: Equipment Equip Activation & Unattach Lifecycle
  if (hasHelperCards('Grizzly Bears')) {
    for (const { card: eq, dP, dT, keyword } of equipmentBuffs) {
      const spec = {
        seats: [
          {
            id: 1,
            battlefield: [
              { name: eq.name, id: 'eq' },
              { name: 'Grizzly Bears', id: 'bear-1' },
              { name: 'Grizzly Bears', id: 'bear-2' },
            ],
          },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B23:${eq.name}`,
        tier: 'B',
        suite: 'B23-Equipment-Lifecycle',
        title: `Equipment Equip (+${dP}/+${dT}) move lifecycle: ${eq.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const eq1 = game.activateKeyword(1, 'eq', 'equip', { targetCardId: 'bear-1' })
          assert.equal(eq1.ok, true, `${eq.name}: equip to bear-1 failed: ${eq1.error}`)
          drainAllWithRng(game, 23)
          const v1 = game.view('bear-1')
          assert.equal(v1.power, 2 + dP, `${eq.name}: bear-1 power mismatch`)
          assert.equal(v1.toughness, 2 + dT, `${eq.name}: bear-1 toughness mismatch`)
          if (keyword) assert.ok(v1.keywords.some((k) => k.toLowerCase() === keyword.toLowerCase()))

          // Re-equip onto bear-2 -> bear-1 reverts to 2/2, bear-2 gets +dP/+dT!
          game.refillMana()
          const eq2 = game.activateKeyword(1, 'eq', 'equip', { targetCardId: 'bear-2' })
          assert.equal(eq2.ok, true, `${eq.name}: re-equip to bear-2 failed: ${eq2.error}`)
          drainAllWithRng(game, 24)
          assert.equal(game.view('bear-1').power, 2, `${eq.name}: bear-1 did not lose buff on re-equip`)
          assert.equal(game.view('bear-2').power, 2 + dP, `${eq.name}: bear-2 did not gain buff on re-equip`)
          assertBoardInvariants(game, eq.name)
        },
      })
    }
  }

  // 22. B24: Aura Enchant Creature + CR 704.5m SBA Falloff Lifecycle
  if (hasHelperCards('Hill Giant')) {
    for (const { card: aura, dP, dT, keyword } of auraBuffs) {
      const spec = {
        seats: [
          {
            id: 1,
            battlefield: [{ name: 'Hill Giant', id: 'host' }],
            hand: [{ name: aura.name, id: 'aura' }],
          },
          { id: 2 },
        ],
      }
      tasks.push({
        id: `B24:${aura.name}`,
        tier: 'B',
        suite: 'B24-Aura-Enchant-And-SBA',
        title: `Aura enchant (${dP >= 0 ? '+' : ''}${dP}/${dT >= 0 ? '+' : ''}${dT}) + SBA falloff: ${aura.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const cRes = game.castFromHand(1, 'aura', { targetCardId: 'host' })
          assert.equal(cRes.ok, true, `${aura.name}: cast failed: ${cRes.error}`)
          drainAllWithRng(game, 25)
          const v = game.view('host')
          assert.equal(v.power, 3 + dP, `${aura.name}: host power mismatch`)
          assert.equal(v.toughness, 3 + dT, `${aura.name}: host toughness mismatch`)
          if (keyword) assert.ok(v.keywords.some((k) => k.toLowerCase() === keyword.toLowerCase()))

          // Kill host -> SBA puts unattached Aura into Seat 1's graveyard (CR 704.5m)
          game.kill('host')
          game.sba()
          assert.equal(game.find('aura'), undefined, `${aura.name}: Aura stayed on battlefield after host died`)
          assert.ok(game.seat(1).graveyardCards.some((c) => c.id === 'aura'))
          assertBoardInvariants(game, aura.name)
        },
      })
    }
  }

  // 23. B25: Nonbasic Dual/Tri Lands × Blood Moon Suppression & Restoration (A -> B -> C)
  if (hasHelperCards('Blood Moon')) {
    for (const { card: land, expectedColor } of nonbasicDualLands) {
      const spec = {
        seats: [
          { id: 1, battlefield: [{ name: land.name, id: 'land' }] },
          { id: 2, battlefield: [{ name: 'Blood Moon', id: 'moon' }] },
        ],
      }
      tasks.push({
        id: `B25:${land.name}`,
        tier: 'B',
        suite: 'B25-Nonbasic-Lands-Blood-Moon',
        title: `Nonbasic land × Blood Moon A->B->C: ${land.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          assert.match(game.view('land').typeLine, /Mountain/, `${land.name}: should become Mountain under Blood Moon`)
          const moonOpts = getLandManaOptionsForGame(game.find('land'), game.seats, game.state)
          assert.deepEqual(moonOpts, ['red'], `${land.name}: should only produce red under Blood Moon, got ${JSON.stringify(moonOpts)}`)

          game.removeFromBattlefield('moon')
          const restoredOpts = getLandManaOptionsForGame(game.find('land'), game.seats, game.state)
          assert.ok(
            restoredOpts.includes(expectedColor),
            `${land.name}: failed to restore ${expectedColor} mana option after Blood Moon removed (got ${JSON.stringify(restoredOpts)})`,
          )
          assertBoardInvariants(game, land.name)
        },
      })
    }
  }

  // 24. B26: AST-Mined Complex Self-ETB Creatures × Torpor Orb Suppression & Live Resolution
  if (hasHelperCards('Torpor Orb', 'Grizzly Bears', 'Sol Ring')) {
    for (const creature of astSelfEtbCreatures) {
      const spec = {
        seats: [
          {
            id: 1,
            life: 20,
            battlefield: [{ name: 'Grizzly Bears', id: 'ally-bear' }, { name: 'Sol Ring', id: 'ally-art' }],
            hand: [{ name: creature.name, id: 'c-sup' }, { name: creature.name, id: 'c-live' }],
            graveyard: [{ name: 'Grizzly Bears', id: 'gy-bear' }],
          },
          {
            id: 2,
            life: 20,
            battlefield: [{ name: 'Torpor Orb', id: 'orb' }, { name: 'Grizzly Bears', id: 'opp-bear' }],
          },
        ],
      }
      tasks.push({
        id: `B26:${creature.name}`,
        tier: 'B',
        suite: 'B26-Self-ETB-Creatures-Torpor-Orb',
        title: `Self-ETB creature × Torpor Orb & live resolution: ${creature.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          // Phase A: cast under Torpor Orb -> creature enters without queueing any triggered ability
          const c1 = game.castFromHand(1, 'c-sup')
          assert.equal(c1.ok, true, `${creature.name}: cast under Torpor Orb failed: ${c1.error}`)
          game.resolve()
          game.sba()
          assert.equal(
            game.state.stack.filter((i) => i.kind === 'triggeredAbility').length,
            0,
            `${creature.name}: queued ETB trigger despite Torpor Orb!`,
          )
          drainAllWithRng(game, 26)

          // Phase B: remove Torpor Orb & first copy -> cast 2nd copy -> drain full ETB resolution & check invariants
          game.removeFromBattlefield('orb')
          game.removeFromBattlefield('c-sup')
          game.refillMana()
          const c2 = game.castFromHand(1, 'c-live')
          assert.equal(c2.ok, true, `${creature.name}: 2nd cast failed: ${c2.error}`)
          drainAllWithRng(game, 27)
          game.sba()
          assertBoardInvariants(game, creature.name)
        },
      })
    }
  }

  // 25. B27: AST-Mined Complex Self-Dies Creatures × Rest in Peace Suppression & Teysa Karlov Doubling
  if (hasHelperCards('Rest in Peace', 'Teysa Karlov', 'Grizzly Bears')) {
    for (const creature of astSelfDiesCreatures) {
      const spec = {
        seats: [
          {
            id: 1,
            life: 20,
            battlefield: [
              { name: creature.name, id: 'd-exiled' },
              { name: creature.name, id: 'd-doubled' },
            ],
            graveyard: [{ name: 'Grizzly Bears', id: 'gy-bear' }],
          },
          {
            id: 2,
            life: 20,
            battlefield: [{ name: 'Rest in Peace', id: 'rip' }, { name: 'Grizzly Bears', id: 'opp-bear' }],
          },
        ],
      }
      tasks.push({
        id: `B27:${creature.name}`,
        tier: 'B',
        suite: 'B27-Self-Dies-RestInPeace-And-Teysa',
        title: `Self-dies creature × Rest in Peace & Teysa Karlov: ${creature.name}`,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          // Phase A: Under Rest in Peace -> creature is exiled instead of dying, 0 death triggers queue
          game.kill('d-exiled')
          assert.equal(
            game.state.stack.filter((i) => i.kind === 'triggeredAbility').length,
            0,
            `${creature.name}: queued dies trigger despite Rest in Peace exile replacement!`,
          )

          // Phase B: Remove Rest in Peace, add Teysa Karlov -> kill 2nd copy -> drain doubled death triggers cleanly!
          game.removeFromBattlefield('rip')
          game.put(1, 'Teysa Karlov', 'teysa')
          game.kill('d-doubled')
          drainAllWithRng(game, 28)
          game.sba()
          assertBoardInvariants(game, creature.name)
        },
      })
    }
  }

  for (const t of tasks) {
    if (!t.cardNames) {
      const cardName = t.id.split(':').at(-1)
      if (cardName && catalog.fullSet?.has(cardName)) t.cardNames = [cardName]
    }
  }

  const filterBySet = (list) => {
    if (!(setFilterNames instanceof Set)) return list
    return list.filter((t) => (t.cardNames ?? []).some((n) => setFilterNames.has(n)))
  }

  if (tierBWave === '1-2') {
    return filterBySet(tasks)
  }

  const coveredInWaves1And2 = new Set(tasks.flatMap((t) => t.cardNames ?? []))
  const wave3Tasks = buildWave3FullCatalogTierBTasks(catalog, coveredInWaves1And2)

  if (tierBWave === '3') {
    return filterBySet(wave3Tasks)
  }

  tasks.push(...wave3Tasks)
  return filterBySet(tasks)
}
