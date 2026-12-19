// Lead tools: sweeps over every `full` card (docs/phase-5-plan.md, "Reliability": they
// found more than the reviewers at 25,000). Each sweep compares the stored definition
// with the printed card and lists the cards that differ; a hit is a lead to read, not
// proof of a defect.
//
//   npm run cards:sweeps [-- --only cost,ward,...] [-- --names <JSON file>]
//
// cost               the spell's mana cost against the printed one (single-faced; X, hybrid and Phyrexian skipped)
// ward               "Ward—<not mana>" in the Oracle text, no ward in the definition
// protection         a creature whose catalog keywords list a protection none of its own lines grants
//                    (open defect: corrected at runtime by withOwnProtections, not in the catalog)
// loyalty            a planeswalker's loyalty ability costs against the printed ones
// keywordCost        a keyword ability's or cast option's mana cost against "<Keyword> {cost}" in the text
// tokens             a token's power/toughness that the Oracle text doesn't print
// divideMinTargets   divideAmount target without minTargets >= 1 (CR 601.2d), or "among up to" / "up to that many" with one (divideAmongUpTo, divideUpTo, 115.6)
// emblemDamageSource dealDamage inside an emblem delayedTrigger without a colorless sourceCardSnapshot
// sacrificeFilter    chooseObjects on the battlefield feeding op:sacrifice without canBeSacrificed: true
// anyTypeMana        "mana of any type" in Oracle text stored as anyColorMana instead of anyTypeMana
// extraCombatMain    "additional combat phase" + "additional main phase" stored as extraCombat instead of extraCombatAndMain
// firstTimeDiscard   "discard ... for the first time each turn" stored as oncePerTurn without firstMatchingThisTurn
// lkiSourceSaddled   attack/combat-damage trigger checking saddled via live battlefield source instead of lastKnownObject (CR 608.2h)
// afterThisMainPhase "After this main phase" spell checking yourMainPhase instead of mainPhase (CR 500.8a)
// requireAllTargets  multi-target spell using requireAllTargets without an "if all targets" Oracle clause (CR 608.2b)
// attackEventTargetSeat selfAttacks trigger binding targetSeatId to eventTargetSeat instead of eventDefenderSeat (CR 508.5)
// interveningIfProgram triggered ability with eventCondition but no resolution-time if/condition guard in program (CR 603.4)
// modifyDuration     direct modify step without duration on a card whose Oracle text does not say "until end of turn" / "this turn"
// recipientBatchDamage "whenever a source deals damage to ..." that would trigger once for all sources (no source filter, no oncePerBatch: false)
// stackAbilityWhere  requireStackKinds with activated/triggered + where without requireAbilitySourceType
// damageTriggerThatPlayerControls damage-dealt trigger saying "that player/opponent controls" using requireOpponentControlled without requireControllerSeatId
// exileIfWouldDieDealtThisWay "dealt damage this way ... would die this turn, exile it instead" with dealDamage missing bind
// asYouActivatePlayerWhere "as you activate" + playerWhere without playerWhereAtActivationOnly: true
// triggerBattlefieldLookup triggered ability using lookup: 'battlefield' where battlefieldOrSnapshot is needed for CR 608.2h LKI
// whileInterveningIf triggered ability whose Oracle text says "while ..." compiled into an intervening-if resolution check (CR 603.4)
// eachPlayerDiscardsSimultaneous "each player/opponent discards" implemented player-by-player via forEach -> discard instead of simultaneous CR 101.4
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { definitionAbilities, loadCards, loadStoredDefinitions, parseArgs } from './cards.mjs'
import { isDealtDamageTrigger } from '../../server/engine/dealt-damage-batches.mjs'

const COLOR = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }

// "{2}{U}{U}" as { generic: 2, blue: 2 }; null when it has X, hybrid, Phyrexian or snow.
export function parseMana(text) {
  const mana = {}
  for (const [, symbol] of String(text).matchAll(/\{([^}]+)\}/g)) {
    if (/^\d+$/.test(symbol)) mana.generic = (mana.generic ?? 0) + Number(symbol)
    else if (COLOR[symbol]) mana[COLOR[symbol]] = (mana[COLOR[symbol]] ?? 0) + 1
    else return null
  }
  return mana
}
const sameMana = (a, b) => {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])
  return [...keys].every((key) => (a?.[key] ?? 0) === (b?.[key] ?? 0))
}
const show = (mana) => JSON.stringify(Object.fromEntries(Object.entries(mana ?? {}).filter(([, amount]) => amount)))
// The Oracle text without reminder text and quoted abilities (granted, not its own).
const ownText = (oracle) => oracle.replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '')

export const sweeps = {
  cost(card, definition) {
    if (card.faces.length > 1 || !card.cost) return null
    const want = parseMana(card.cost)
    const spell = definitionAbilities(definition).find((ability) => ability.kind === 'spell')
    if (!want || !spell?.cost?.mana || sameMana(want, spell.cost.mana)) return null
    return `${card.cost} stored ${show(spell.cost.mana)}`
  },
  ward(card, definition) {
    const line = ownText(card.oracle).match(/(?:^|\n|, )Ward—([^\n]*)/)
    if (!line) return null
    const text = JSON.stringify(definition).replace(/"label":"[^"]*"/g, '').replace(/[Rr]eward|[Ff]orward|[Tt]oward|[Ss]teward/g, '')
    return /ward/i.test(text) ? null : `Ward—${line[1].slice(0, 80)}`
  },
  protection(card) {
    if (!/\bCreature\b/.test(card.type)) return null
    const lines = ownText(card.oracle).toLowerCase().split('\n')
    const own = (quality) => lines.some((line) => line.replace(/^[^—]{1,40} — /, '').split(/[,;]/)
      .some((part) => part.trim().startsWith('protection from ') && part.includes(quality)))
    const extra = card.keywords.filter((keyword) => /^protection from /i.test(keyword))
      // A keyword the catalog joined after ";" ("Protection from red; banding") is no quality.
      .flatMap((keyword) => keyword.slice(16).toLowerCase().split(';')[0].split(/,? (?:and )?from /)).map((quality) => quality.trim())
      .filter((quality) => quality && !own(quality))
    return extra.length ? `catalog lists protection from ${extra.join(', ')}` : null
  },
  loyalty(card, definition) {
    if (!/\bPlaneswalker\b/.test(card.type) || card.faces.length > 1) return null
    // "−X" is stored as loyalty 0 with `loyaltyX`; both sides write it as "X" (sorted last).
    const order = (a, b) => (a === 'X') - (b === 'X') || (a === 'X' ? 0 : a - b)
    const printed = [...card.oracle.matchAll(/^([+−-]?)(\d+|X): /gm)]
      .map(([, sign, amount]) => amount === 'X' ? 'X' : (sign === '−' || sign === '-' ? -1 : 1) * Number(amount)).sort(order)
    // `ruleActivated` repeats an `activated` ability on the rule surface.
    const stored = definitionAbilities(definition).filter((ability) => ability.kind === 'activated')
      .map((ability) => ability.cost?.loyaltyX ? 'X' : ability.cost?.loyalty)
      .filter((cost) => cost === 'X' || Number.isSafeInteger(cost)).sort(order)
    return JSON.stringify(printed) === JSON.stringify(stored) ? null : `printed ${printed.join(' ')} stored ${stored.join(' ')}`
  },
  keywordCost(card, definition) {
    if (card.faces.length > 1) return null
    const text = ownText(card.oracle)
    const printedCost = (keyword) => {
      const match = text.match(new RegExp(`(?:^|\\n|, )${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: [^\\n{—]*)? ((?:\\{[^}]+\\})+)[ ]*(?=$|\\n)`, 'im'))
      return match ? parseMana(match[1]) : undefined
    }
    const found = []
    for (const ability of definitionAbilities(definition)) {
      // Foretelling itself costs {2}; the printed foretell cost is the cast option's.
      if (ability.kind === 'keyword' && typeof ability.keyword === 'string' && ability.keyword !== 'foretell' && ability.cost?.mana && Object.keys(ability.cost.mana).length) {
        const want = printedCost(ability.keyword)
        if (want && !sameMana(want, ability.cost.mana)) found.push(`${ability.keyword} printed ${show(want)} stored ${show(ability.cost.mana)}`)
      }
      for (const [option, mana] of Object.entries(ability.castOptions ?? {})) {
        if (!mana || typeof mana !== 'object' || Array.isArray(mana) || !Object.keys(mana).every((key) => key === 'generic' || Object.values(COLOR).includes(key))) continue
        const want = printedCost(option)
        if (want && !sameMana(want, mana)) found.push(`${option} printed ${show(want)} stored ${show(mana)}`)
      }
    }
    return found.length ? found.join('; ') : null
  },
  tokens(card, definition) {
    const sizes = new Set()
    // A token whose power and toughness the same program sets ("Its power is equal to that card's power": Ritual of the Returned).
    const sizedLater = (bind) => typeof bind === 'string' && JSON.stringify(definition).includes(`{"op":"modify","objects":{"binding":"${bind}"},"basePower":`)
    const walk = (value) => {
      if (Array.isArray(value)) { value.forEach(walk); return }
      if (!value || typeof value !== 'object') return
      // A 0/0 token with its own P/T text, or a predefined token (Walker, Hero), prints no size.
      const predefined = value.token && (value.token.power === 0 && value.token.oracleText
        || card.oracle.includes(`${value.token.name} token`) || /Job select/.test(card.oracle))
      if (value.token && !predefined && !sizedLater(value.bind) && Number.isSafeInteger(value.token.power) && Number.isSafeInteger(value.token.toughness)) sizes.add(`${value.token.power}/${value.token.toughness}`)
      Object.values(value).forEach(walk)
    }
    walk(definition)
    const missing = [...sizes].filter((size) => !card.oracle.includes(size))
    return missing.length ? `token ${missing.join(', ')} not printed` : null
  },
  divideMinTargets(card, definition) {
    let found = 0
    const upTo = /among up to/i.test(card.oracle)
    const walk = (value) => {
      if (Array.isArray(value)) { value.forEach(walk); return }
      if (!value || typeof value !== 'object') return
      if (value.divideAmount !== undefined && value.divideAmount !== null && value.divideAmount !== false) {
        const least = Number.isInteger(value.minTargets) ? value.minTargets : 0
        // "distribute up to that many among any number of targets" (divideUpTo): none may be chosen (RV45S).
        const none = upTo ? value.divideAmongUpTo === true : value.divideUpTo === true
        if (upTo || none ? !(none && least === 0) : least < 1) found += 1
      }
      Object.values(value).forEach(walk)
    }
    walk(definition)
    return found ? `divideAmount with the wrong least number of targets (${found})` : null
  },
  emblemDamageSource(card, definition) {
    let found = 0
    const checkDamage = (value) => {
      if (Array.isArray(value)) { value.forEach(checkDamage); return }
      if (!value || typeof value !== 'object') return
      if (value.op === 'dealDamage') {
        const snap = value.sourceCardSnapshot
        const colorless = snap && Array.isArray(snap.colors) && snap.colors.length === 0
        if (!colorless) found += 1
      }
      Object.values(value).forEach(checkDamage)
    }
    const walk = (value) => {
      if (Array.isArray(value)) { value.forEach(walk); return }
      if (!value || typeof value !== 'object') return
      if (value.op === 'delayedTrigger') {
        const isEmblem = /emblem/i.test(String(value.label ?? ''))
          || (/\bPlaneswalker\b/.test(card.type) && value.repeat === 'always')
        if (isEmblem) { checkDamage(value); return }
      }
      Object.values(value).forEach(walk)
    }
    walk(definition)
    return found ? `emblem dealDamage missing colorless sourceCardSnapshot (${found})` : null
  },
  sacrificeFilter(_card, definition) {
    const hits = new Set()
    const walkSteps = (steps, bindings) => {
      if (!Array.isArray(steps)) return
      const scope = new Map(bindings)
      for (const step of steps) {
        if (!step || typeof step !== 'object') continue
        if ((step.do === 'chooseObjects' || step.op === 'chooseObjects')
          && step.all !== true && step.random !== true && typeof step.bind === 'string') {
          const from = step.from
          const isBattlefieldFilter = from && typeof from === 'object' && !from.cards
            && (from.zone === undefined || from.zone === 'battlefield')
          if (isBattlefieldFilter) scope.set(step.bind, from.canBeSacrificed === true)
        }
        if (step.op === 'sacrifice') {
          const bind = step.objects?.binding ?? step.cards?.binding ?? step.cardId?.binding
          if (typeof bind === 'string' && scope.has(bind) && !scope.get(bind)) hits.add(bind)
        }
        for (const key of ['then', 'else', 'body', 'program', 'steps']) {
          if (Array.isArray(step[key])) walkSteps(step[key], scope)
        }
        if (Array.isArray(step.modes)) {
          for (const mode of step.modes) walkSteps(mode?.program ?? mode?.steps, scope)
        }
        if (Array.isArray(step.cases)) {
          for (const branch of step.cases) walkSteps(branch?.then ?? branch?.program ?? branch?.steps, scope)
        }
      }
    }
    const walk = (value) => {
      if (Array.isArray(value)) {
        if (value.some((item) => item && typeof item === 'object' && (item.op || item.do))) {
          walkSteps(value, new Map())
        }
        value.forEach(walk)
        return
      }
      if (!value || typeof value !== 'object') return
      Object.values(value).forEach(walk)
    }
    walk(definition)
    return hits.size ? `chooseObjects(${[...hits].join(', ')}) -> sacrifice missing canBeSacrificed: true` : null
  },
  anyTypeMana(card, definition) {
    if (!/mana of any type/i.test(ownText(card.oracle))) return null
    const text = JSON.stringify(definition)
    return text.includes('"anyColorMana":true') && !text.includes('"anyTypeMana":true')
      ? 'Oracle says "mana of any type" but definition uses anyColorMana without anyTypeMana' : null
  },
  extraCombatMain(card, definition) {
    const text = ownText(card.oracle)
    if (!/additional combat phase/i.test(text) || !/additional main phase/i.test(text)) return null
    const jsonText = JSON.stringify(definition)
    return jsonText.includes('"change":"extraCombat"') && !jsonText.includes('"change":"extraCombatAndMain"')
      ? 'Oracle grants additional main phase but definition uses extraCombat' : null
  },
  firstTimeDiscard(card, definition) {
    const text = ownText(card.oracle)
    if (!/whenever[^,\n]*discard[^,\n]*for the first time each turn|whenever[^,\n]*for the first time each turn[^,\n]*discard/i.test(text)) return null
    const jsonText = JSON.stringify(definition)
    return jsonText.includes('"oncePerTurn":true') && !jsonText.includes('"firstMatchingThisTurn":true')
      ? 'Oracle says discard for the first time each turn but uses oncePerTurn without firstMatchingThisTurn' : null
  },
  lkiSourceSaddled(_card, definition) {
    const hits = []
    for (const ability of definitionAbilities(definition)) {
      if (ability.kind !== 'triggered') continue
      if (!['creature-attacks', 'damage-dealt'].includes(ability.event?.type)) continue
      const text = JSON.stringify(ability.effect ?? [])
      if (text.includes('"objects":{"source":true},"match":{"saddled":true}')) hits.push('saddled checks live source instead of lastKnownObject')
      if (text.includes('"of":{"lookup":"battlefield"}') && text.includes('"createTokenCopy"')) hits.push('counters lookup uses battlefield instead of battlefieldOrSnapshot')
    }
    return hits.length ? hits.join('; ') : null
  },
  afterThisMainPhase(card, definition) {
    const text = ownText(card.oracle)
    if (!/after this main phase/i.test(text) || /your main phase/i.test(text)) return null
    const jsonText = JSON.stringify(definition)
    return jsonText.includes('"fact":"yourMainPhase"') ? 'Oracle says "After this main phase" but checks yourMainPhase instead of mainPhase' : null
  },
  requireAllTargets(card, definition) {
    const text = ownText(card.oracle)
    if (/exchange|fight|bite|both targets|all targets|deals\b[^.\n]*\bequal to|deals X damage to any other target|gains control of|becomes a copy of|attach\b|move all counters|blocks target|would be dealt/i.test(text)) return null
    const hits = []
    for (const ability of definitionAbilities(definition)) {
      if (ability.kind !== 'spell') continue
      for (const eff of ability.effect ?? []) {
        if (eff?.requireAllTargets === true && Array.isArray(eff.targets) && eff.targets.length >= 2) {
          hits.push(eff.label?.slice(0, 60) || 'spell')
        }
      }
    }
    return hits.length ? `requireAllTargets on multi-target spell (${hits.join('; ')})` : null
  },
  attackEventTargetSeat(_card, definition) {
    for (const ability of definitionAbilities(definition)) {
      if (ability.kind !== 'triggered' || ability.event?.type !== 'creature-attacks') continue
      for (const eff of ability.effect ?? []) {
        if (eff?.targetSeatId === 'eventTargetSeat') return 'creature-attacks trigger binds eventTargetSeat instead of eventDefenderSeat'
      }
    }
    return null
  },
  interveningIfProgram(_card, definition) {
    const hits = []
    for (const ability of definitionAbilities(definition)) {
      if (ability.kind !== 'triggered' || !ability.eventCondition) continue
      const text = JSON.stringify(ability.effect ?? [])
      if (!text.includes('"do":"if"') && !text.includes('"condition":')) {
        hits.push(ability.event?.type ?? 'trigger')
      }
    }
    return hits.length ? `eventCondition without resolution-time if guard (${hits.join(', ')})` : null
  },
  modifyDuration(card, definition) {
    const text = ownText(card.oracle)
    const cardHasEot = /\buntil end of turn\b|\bthis turn\b/i.test(text)
    const hits = []
    const walk = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const item of node) walk(item); return }
      if (node.op === 'modify' && node.effect === undefined && node.duration === undefined) {
        hits.push(JSON.stringify(node).slice(0, 80))
      }
      for (const value of Object.values(node)) walk(value)
    }
    for (const ability of definitionAbilities(definition)) {
      for (const eff of ability.effect ?? []) {
        const lbl = String(eff?.label ?? '')
        if (cardHasEot && (!lbl || /\buntil end of turn\b|\bthis turn\b/i.test(lbl))) continue
        walk(eff)
      }
    }
    return hits.length ? `modify step without duration (${hits.length})` : null
  },
  // Since PRE47 a trigger about the recipient triggers once for each batch by itself; only one that names a source must say so.
  recipientBatchDamage(card, definition) {
    if (!/\bwhenever a source\b[^.]*\bdeals damage to\b/i.test(ownText(card.oracle))) return null
    const hits = definitionAbilities(definition).filter((ability) => ability.kind === 'triggered' && isDealtDamageTrigger(ability)
      && !/\bis dealt\b/i.test(ability.effect?.[0]?.label ?? ''))
    return hits.length ? `"a source deals damage to" trigger without a source filter or oncePerBatch: false (${hits.length})` : null
  },
  stackAbilityWhere(_card, definition) {
    let found = 0
    const walk = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const item of node) walk(item); return }
      if (Array.isArray(node.requireStackKinds)
        && node.requireStackKinds.some((kind) => /activated|triggered/i.test(String(kind)))
        && node.where !== undefined
        && !node.requireAbilitySourceType) {
        found += 1
      }
      for (const value of Object.values(node)) walk(value)
    }
    walk(definition)
    return found ? `requireStackKinds(activated/triggered) + where without requireAbilitySourceType (${found})` : null
  },
  damageTriggerThatPlayerControls(card, definition) {
    if (!/\bthat (?:player|opponent) controls\b/i.test(ownText(card.oracle))) return null
    const hits = []
    const walkTargets = (node) => {
      if (!node || typeof node !== 'object') return false
      if (Array.isArray(node)) return node.some(walkTargets)
      if (node.requireOpponentControlled === true && !node.requireControllerSeatId) return true
      return Object.values(node).some(walkTargets)
    }
    for (const ability of definitionAbilities(definition)) {
      if (ability.kind !== 'triggered' || ability.event?.type !== 'damage-dealt') continue
      if (walkTargets(ability.targets) || walkTargets((ability.effect ?? []).map((eff) => eff?.targets))) {
        hits.push(ability.label?.slice(0, 60) || 'damage-dealt')
      }
    }
    return hits.length ? `damage-dealt "that player/opponent controls" uses requireOpponentControlled without requireControllerSeatId (${hits.join('; ')})` : null
  },
  exileIfWouldDieDealtThisWay(card, definition) {
    if (!/\bdealt damage this way\b[^.\n]*\bwould die this turn,\s*exile it instead\b/i.test(ownText(card.oracle))) return null
    let found = 0
    const walkDamage = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const item of node) walkDamage(item); return }
      if (node.op === 'dealDamage' && !(typeof node.bind === 'string' && node.bind.length > 0)) {
        found += 1
      }
      for (const value of Object.values(node)) walkDamage(value)
    }
    for (const ability of definitionAbilities(definition)) {
      const json = JSON.stringify(ability.effect ?? [])
      if (json.includes('exileIfWouldDie')) walkDamage(ability.effect)
    }
    return found ? `exile-if-would-die dealDamage missing bind (${found})` : null
  },
  asYouActivatePlayerWhere(card, definition) {
    if (!/\bas you activate\b/i.test(ownText(card.oracle))) return null
    let found = 0
    const walk = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const item of node) walk(item); return }
      if (node.playerWhere && node.playerWhereAtActivationOnly !== true) {
        found += 1
      }
      for (const value of Object.values(node)) walk(value)
    }
    walk(definition)
    return found ? `"as you activate" playerWhere without playerWhereAtActivationOnly: true (${found})` : null
  },
  triggerBattlefieldLookup(card, definition) {
    // CR 608.2h: verified cards whose triggered ability counts/moves counters actually removed from the
    // source on the battlefield (if the source left the battlefield before resolution, 0 counters are
    // removed/moved, so lookup: 'battlefield' is required by Oracle).
    const SELF_COUNTER_REMOVAL_ALLOWLIST = new Set([
      'Coalition Relic',
      'Ventifact Bottle',
      'Delaying Shield',
      'Sarulf, Realm Eater',
      'Scrounging Bandar',
      'Forgotten Ancient',
      'Afiya Grove',
      'Magnanimous Magistrate',
      'Immard, the Stormcleaver',
    ])
    const text = ownText(card.oracle)
    const hasCumUpkeep = /\bcumulative upkeep\b/i.test(text)
    const hits = []
    for (const ability of definitionAbilities(definition)) {
      if (ability.kind !== 'triggered') continue
      const json = JSON.stringify(ability.effect ?? [])
      if (!json.includes('"lookup":"battlefield"')) continue
      // CR 702.24a cumulative upkeep only applies while the permanent is on the battlefield.
      if (hasCumUpkeep && ability.event?.type === 'upkeep-begins'
        && json.includes('"counters":"age"') && json.includes('"objects":{"source":true}')) continue
      if (SELF_COUNTER_REMOVAL_ALLOWLIST.has(card.name)) continue
      // Lily Bowen, Raging Grandma: power check uses battlefieldOrSnapshot; only the "for each +1/+1
      // counter removed this way" branch uses lookup: 'battlefield'.
      if (card.name === 'Lily Bowen, Raging Grandma'
        && !json.includes('"powerOfSource":{"lookup":"battlefield"}')
        && !json.includes('"toughnessOfSource":{"lookup":"battlefield"}')) continue
      hits.push(ability.event?.type ?? 'trigger')
    }
    return hits.length ? `triggered ability uses lookup: 'battlefield' instead of battlefieldOrSnapshot (${hits.join(', ')})` : null
  },
  whileInterveningIf(card, definition) {
    const whileLines = ownText(card.oracle).split('\n')
      .filter((line) => /\b(?:when|whenever|at)\b[^.\n]*\bwhile\b/i.test(line))
    if (whileLines.length === 0) return null
    const hits = []
    for (const ability of definitionAbilities(definition)) {
      if (ability.kind !== 'triggered' || !ability.condition) continue
      const label = String(ability.effect?.[0]?.label ?? '')
      if (/\b(?:when|whenever|at)\b[^.\n]*,\s*if\b/i.test(label)) continue
      const condJson = JSON.stringify(ability.condition)
      const effJson = JSON.stringify(ability.effect ?? [])
      if (effJson.includes(`"do":"if","condition":${condJson}`)) {
        hits.push(ability.event?.type ?? 'trigger')
      }
    }
    return hits.length ? `"while ..." trigger compiled as intervening-if resolution check (${hits.join(', ')})` : null
  },
  eachPlayerDiscardsSimultaneous(card, definition) {
    if (!/\beach (?:player|opponent) discards\b/i.test(ownText(card.oracle))) return null
    const MULTI_PLAYERS = new Set(['all', 'opponents', 'other', 'each'])
    const isMultiPlayer = (players) => typeof players === 'string'
      ? MULTI_PLAYERS.has(players)
      : Boolean(players && typeof players === 'object' && MULTI_PLAYERS.has(players.set))
    const hasChoiceDiscard = (node) => {
      if (!node || typeof node !== 'object') return false
      if (Array.isArray(node)) return node.some(hasChoiceDiscard)
      if (node.op === 'discard' && node.random !== true) return true
      return Object.values(node).some(hasChoiceDiscard)
    }
    let found = 0
    const walk = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const item of node) walk(item); return }
      if (node.do === 'forEach' && isMultiPlayer(node.players) && hasChoiceDiscard(node.body)) {
        found += 1
        return
      }
      for (const value of Object.values(node)) walk(value)
    }
    walk(definition)
    return found ? `"each player/opponent discards" uses sequential forEach -> discard instead of simultaneous CR 101.4 (${found})` : null
  },
}
export function parseOnlyOption(onlyOption) {
  if (onlyOption === undefined || onlyOption === null || onlyOption === false) return null
  if (onlyOption === true || !String(onlyOption).trim()) {
    throw new Error(`--only requires one or more sweep names. Available: ${Object.keys(sweeps).join(', ')}`)
  }
  const requested = String(onlyOption).split(',').map((s) => s.trim()).filter(Boolean)
  if (requested.length === 0) {
    throw new Error(`--only requires one or more sweep names. Available: ${Object.keys(sweeps).join(', ')}`)
  }
  const unknown = requested.filter((name) => !Object.prototype.hasOwnProperty.call(sweeps, name))
  if (unknown.length > 0) {
    throw new Error(`Unknown sweep(s) for --only: ${unknown.join(', ')}. Available: ${Object.keys(sweeps).join(', ')}`)
  }
  return new Set(requested)
}

export function runSweeps({ cards, definitions, only = null, log = console.log } = {}) {
  let totalHits = 0
  const results = {}
  for (const [name, sweep] of Object.entries(sweeps)) {
    if (only && !only.has(name)) continue
    let hits = 0
    let checked = 0
    const findings = []
    for (const card of cards) {
      const rawDefs = definitions.get(card.name)
      const profiles = Array.isArray(rawDefs) ? rawDefs : (rawDefs ? [rawDefs] : [])
      if (profiles.length === 0 && name !== 'protection') continue
      checked += 1
      if (name === 'protection') {
        const found = sweep(card, profiles[0])
        if (found) {
          hits += 1
          findings.push({ card: card.name, detail: found })
          log(`${name} | ${card.name} | ${found}`)
        }
        continue
      }
      for (const definition of profiles) {
        const found = sweep(card, definition)
        if (found) {
          hits += 1
          findings.push({ card: card.name, detail: found })
          log(`${name} | ${card.name} | ${found}`)
        }
      }
    }
    totalHits += hits
    results[name] = { hits, checked, findings }
    log(`== ${name}: ${hits} of ${checked} full cards`)
  }
  return { totalHits, results }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv)
  let only = null
  try {
    only = parseOnlyOption(options.only)
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
    return
  }

  let cards = (await loadCards()).filter((card) => card.status === 'full')
  if (options.names) {
    const wanted = new Set(JSON.parse(readFileSync(options.names, 'utf8')))
    cards = cards.filter((card) => wanted.has(card.name))
  }
  const definitions = options['data-dir']
    ? loadStoredDefinitions(resolve(String(options['data-dir'])))
    : loadStoredDefinitions()

  const { totalHits } = runSweeps({ cards, definitions, only })
  if (totalHits > 0) {
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
