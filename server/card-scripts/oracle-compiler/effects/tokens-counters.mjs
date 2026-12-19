// Token creation, token specs, counter placement/removal, connive, energy,
// monarch, initiative, manifest, bolster, support, endure, amass, monstrosity, and adapt.

import { COLOR_WORD_TO_LETTER } from '../mana.mjs'
import { parseQuantity as parseQuantityExpr, parseStaticKeywordList } from '../statics.mjs'
import { getCounterProperty } from '../../../rules-state/rules-counters.mjs'
import {
  EFFECT_COUNTER_TYPES,
  PREDEFINED_TOKENS,
  SELF_NOUN_RE,
  nextBind,
  parseQuantity,
  resolveObjectNoun,
  resolvePlayerNoun,
  withObjects,
} from './shared.mjs'

export function parseTokenSpec(phrase, ctx, state = null) {
  let trimmed = phrase.trim().replace(/\.$/, '')
  let attacking = null
  let tappedSuffix = false
  let multiplier = null

  // Trailing "for each <Q>"
  const forEachTail = /^(.+?)\s+for each\s+(.+)$/i.exec(trimmed)
  if (forEachTail) {
    const qty = parseQuantityExpr(forEachTail[2], { state })
    if (!qty) return null
    multiplier = qty
    trimmed = forEachTail[1].trim()
  }

  // Trailing "that's/that are tapped and attacking" or "tapped and attacking" (CR 508.4: controller chooses defender)
  const tapAtk = /^(.+?)(?:,\s*|\s+)(?:that's |that are )?tapped and attacking$/i.exec(trimmed)
  if (tapAtk) {
    tappedSuffix = true
    attacking = { chosen: true }
    trimmed = tapAtk[1].trim()
  }

  // Predefined noncreature artifact tokens: "a Treasure token", "two Food tokens", "a tapped Powerstone token", "a Lander token"
  const predef = /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X)\s+(tapped\s+)?(Treasure|Food|Clue|Blood|Map|Powerstone|Lander)\s+tokens?$/i.exec(trimmed)
  if (predef) {
    const amount = parseQuantity(predef[1], ctx, { state })
    if (amount === null) return null
    const token = PREDEFINED_TOKENS[predef[3].toLocaleLowerCase('en')]
    return {
      amount,
      ...(multiplier ? { multiplier } : {}),
      token: structuredClone(token),
      ...(predef[2] || tappedSuffix ? { tapped: true } : {}),
      ...(attacking ? { attacking } : {}),
    }
  }

  // Eldrazi Spawn / Eldrazi Scion tokens (with or without inline quoted mana ability)
  const eldraziTok = /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X)\s+(tapped\s+)?(0\/1|1\/1)\s+colorless\s+Eldrazi\s+(Spawn|Scion)\s+creature tokens?(?:\s+with\s+"Sacrifice this (?:token|creature): Add \{C\}\.")?$/i.exec(trimmed)
  if (eldraziTok) {
    const amount = parseQuantity(eldraziTok[1], ctx, { state })
    const kind = eldraziTok[4].toLocaleLowerCase('en')
    const validPt = (kind === 'spawn' && eldraziTok[3] === '0/1') || (kind === 'scion' && eldraziTok[3] === '1/1')
    if (amount !== null && validPt) {
      const token = kind === 'spawn' ? PREDEFINED_TOKENS.eldraziSpawn : PREDEFINED_TOKENS.eldraziScion
      return {
        amount,
        ...(multiplier ? { multiplier } : {}),
        token: structuredClone(token),
        ...(eldraziTok[2] || tappedSuffix ? { tapped: true } : {}),
        ...(attacking ? { attacking } : {}),
      }
    }
  }

  // Standard creature token (forbid commas inside color/subtype list so multi-token sentences split cleanly!):
  const m = /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X)\s+(tapped\s+)?(\d+|X)\/(\d+|X)\s+([^,]+?)\s+(artifact\s+|enchantment\s+|land\s+)?creature tokens?(?:\s+with\s+(.+))?$/i.exec(trimmed)
  if (!m) return null
  const amount = parseQuantity(m[1], ctx, { state })
  const power = parseQuantity(m[3], ctx, { state })
  const toughness = parseQuantity(m[4], ctx, { state })
  if (amount === null || power === null || toughness === null) return null

  const tapped = Boolean(m[2]) || tappedSuffix
  const colorAndSubtypes = m[5].trim()
  const extraRaw = m[6]?.trim().toLocaleLowerCase('en')
  const extraType = extraRaw === 'artifact' ? 'Artifact ' : extraRaw === 'enchantment' ? 'Enchantment ' : extraRaw === 'land' ? 'Land ' : ''
  const rawKws = m[7]?.trim()

  const tokens = colorAndSubtypes.split(/\s+/)
  const colors = []
  let idx = 0
  while (idx < tokens.length) {
    const w = tokens[idx].toLocaleLowerCase('en').replace(/,$/, '')
    if (w === 'and') { idx += 1; continue }
    if (w === 'colorless') { idx += 1; break }
    if (COLOR_WORD_TO_LETTER[w]) {
      const letter = COLOR_WORD_TO_LETTER[w]
      if (!colors.includes(letter)) colors.push(letter)
      idx += 1
      continue
    }
    break
  }
  const subtypes = tokens.slice(idx).filter((t) => /^[A-Z][a-z]+$/.test(t))
  if (subtypes.length === 0 || subtypes.length > 3 || idx + subtypes.length !== tokens.length) return null

  let keywords = []
  if (rawKws) {
    if (/^"this (?:token|creature) can't block\.?"$/i.test(rawKws)) {
      keywords = ["Can't block"]
    } else {
      const parsedKws = parseStaticKeywordList(rawKws)
      if (!parsedKws) return null
      keywords = parsedKws
    }
  }

  const name = subtypes.join(' ')
  return {
    amount,
    ...(multiplier ? { multiplier } : {}),
    token: {
      name,
      typeLine: `${extraType}Creature — ${name}`,
      colors,
      power,
      toughness,
      keywords,
    },
    ...(tapped ? { tapped: true } : {}),
    ...(attacking ? { attacking } : {}),
  }
}

/**
 * Connive ("This creature / it connives").
 */
export function tryParseConniveClause(s, state) {
  const ctx = state.ctx
  if (new RegExp(`^(?:${SELF_NOUN_RE}|it) connives$`, 'i').test(s) && ctx.isPermanent) {
    const b = nextBind(state, 'cnv')
    return [
      { op: 'draw', players: 'you', amount: 1 },
      { op: 'discard', player: 'you', count: 1, bind: b, prompt: 'Connive: discard a card.' },
      { op: 'mark', mark: 'conniveCounterIfNonland', cardsFrom: b, data: { targetCardId: 'source' } },
    ]
  }
  return null
}

/**
 * Energy, Monarch, Initiative, Ring, Venture, Manifest, Extra turn, Exile graveyard,
 * Bolster, Support, Endure, and Amass clauses.
 */
export function tryParseMechanicsAndCountersClause(s, state) {
  const ctx = state.ctx

  const energyMatch = /^you get ((?:\{E\})+)$/i.exec(s)
  if (energyMatch) {
    const amount = (energyMatch[1].match(/\{E\}/g) ?? []).length
    if (amount >= 1 && amount <= 20) return [{ op: 'addEnergy', players: 'you', amount }]
  }
  if (/^you become the monarch$/i.test(s)) {
    return [{ op: 'playerDesignation', player: 'you', designation: 'monarch' }]
  }
  if (/^you take the initiative$/i.test(s)) {
    return [{ op: 'playerDesignation', player: 'you', designation: 'initiative' }]
  }
  if (/^the ring tempts you$/i.test(s)) {
    return [{ op: 'ringTempts', player: 'you' }]
  }
  if (/^venture into the dungeon$/i.test(s)) {
    return [{ do: 'venture' }]
  }
  // --- Manifest top + put N/X +1/+1 counters on it (Wildcall, Fierce Invocation) ---
  const manifestAndCnt = /^manifest the top card of your library, then put (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) \+1\/\+1 counters? on it$/i.exec(s)
  if (manifestAndCnt) {
    const amount = parseQuantity(manifestAndCnt[1], ctx, { state })
    if (amount !== null) {
      const mb = nextBind(state, 'mnf')
      return [
        { op: 'manifestTop', player: 'you', bind: mb },
        { op: 'addCounters', objects: { binding: mb }, counterType: '+1/+1', amount },
      ]
    }
  }
  if (/^manifest the top card of your library$/i.test(s)) {
    return [{ op: 'manifestTop', player: 'you' }]
  }
  if (/^manifest dread$/i.test(s)) {
    const b = nextBind(state, 'mdr')
    return [
      {
        do: 'chooseObjects',
        chooser: 'you',
        bind: b,
        min: 1,
        max: 1,
        prompt: 'Manifest dread: choose a card to manifest.',
        from: { cards: { player: 'you', zones: [{ zone: 'library', top: 2 }] } },
      },
      { do: 'if', condition: { bound: b }, then: [{ op: 'mark', mark: 'manifestDreaded', cardFrom: b }] },
    ]
  }
  if (/^take an extra turn after this one$/i.test(s)) {
    return [{ op: 'extraTurn', players: 'you' }]
  }
  if (/^exile all graveyards$/i.test(s)) {
    return [{ op: 'exileGraveyard', players: 'all' }]
  }
  const exilePlayerGy = /^exile (target player's|target opponent's|each opponent's) graveyard$/i.exec(s)
  if (exilePlayerGy) {
    const rawP = exilePlayerGy[1].replace(/'s$/i, '')
    const p = resolvePlayerNoun(rawP, state)
    if (p) return [{ op: 'exileGraveyard', players: p.players }]
  }
  const bolsterMatch = /^bolster (\d+)$/i.exec(s)
  if (bolsterMatch) {
    const amount = Number(bolsterMatch[1])
    if (amount >= 1 && amount <= 20) {
      const b = nextBind(state, 'bls')
      const yours = { types: ['Creature'], controller: 'you' }
      const leastToughness = { aggregate: { op: 'least', of: 'toughness', zones: ['battlefield'], where: yours } }
      return [
        {
          do: 'chooseObjects',
          chooser: 'you',
          min: 1,
          max: 1,
          bind: b,
          prompt: `Bolster ${amount}: choose a creature with the least toughness among creatures you control.`,
          from: { ...yours, statCompare: { stat: 'toughness', compare: 'lte', to: leastToughness } },
        },
        { op: 'addCounters', objects: { binding: b }, counterType: '+1/+1', amount },
      ]
    }
  }
  const supportMatch = /^support (\d+)$/i.exec(s)
  if (supportMatch && state.cardSlotsUsed === 0) {
    const n = Number(supportMatch[1])
    if (n >= 1 && n <= 5) {
      const excludeSelf = ctx.isPermanent && /\bCreature\b/i.test(ctx.typeLine)
      state.cardSlotsUsed += 1
      state.targets.push({
        cardId: 'targetCard',
        requireCreature: true,
        ...(excludeSelf ? { excludeSourceCard: true } : {}),
        minTargets: 0,
        maxTargets: n,
      })
      state.slotFields.targetCardIds = 'targetCards'
      const b = nextBind(state, 'sup')
      return [{
        do: 'forEach',
        cardIds: { slot: 'targetCardIds' },
        bind: b,
        body: [{ op: 'addCounters', objects: { binding: b }, counterType: '+1/+1', amount: 1 }],
      }]
    }
  }
  const endureMatch = new RegExp(`^(?:${SELF_NOUN_RE}|it) endures (\\d+)$`, 'i').exec(s)
  if (endureMatch && ctx.isPermanent) {
    const n = Number(endureMatch[1])
    if (n >= 1 && n <= 20) {
      return [{
        do: 'chooseMode',
        chooser: 'you',
        prompt: `Endure ${n}: put ${n} +1/+1 counter${n === 1 ? '' : 's'} on ${ctx.cardName}, or create a ${n}/${n} white Spirit token?`,
        min: 1,
        max: 1,
        modes: [
          {
            label: `Put ${n} +1/+1 counter${n === 1 ? '' : 's'} on ${ctx.cardName}`,
            program: [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: n }],
          },
          {
            label: `Create a ${n}/${n} white Spirit creature token`,
            program: [{
              op: 'createTokens',
              amount: 1,
              token: { name: 'Spirit', typeLine: 'Creature — Spirit', power: n, toughness: n, colors: ['W'], keywords: [] },
            }],
          },
        ],
      }]
    }
  }
  // --- Amass [Subtype] N / X ("amass Zombies 2", "amass Orcs 1", "amass 2") ---
  const amassMatch = /^amass (?:(Zombies|Orcs|Goblins|Slivers|Phyrexians|Spirits)\s+)?(\d+|X)$/i.exec(s)
  if (amassMatch) {
    const amount = parseQuantity(amassMatch[2], ctx, { state })
    if (amount !== null) {
      const subMap = { zombies: 'Zombie', orcs: 'Orc', goblins: 'Goblin', slivers: 'Sliver', phyrexians: 'Phyrexian', spirits: 'Spirit' }
      const armySubtype = amassMatch[1] ? subMap[amassMatch[1].toLocaleLowerCase('en')] : 'Zombie'
      const ab = nextBind(state, 'army')
      return [
        {
          do: 'chooseObjects',
          chooser: 'you',
          bind: ab,
          min: 1,
          max: 1,
          prompt: `Choose an Army to get +1/+1 counters.`,
          from: { controller: 'you', types: ['Creature'], typeLineHas: 'Army' },
        },
        {
          do: 'if',
          condition: { bound: ab },
          then: [{ op: 'mark', mark: 'amassed', cardFrom: ab, data: { amount, armySubtype } }],
          else: [{ op: 'mark', mark: 'amassed', data: { amount, armySubtype } }],
        },
      ]
    }
  }
  return null
}

/**
 * Put its counters on target creature (dies trigger LKI).
 */
export function tryParsePutItsCountersClause(s, state) {
  const ctx = state.ctx
  const putItsCnt = /^put its counters on (.+)$/i.exec(s)
  if (putItsCnt && ctx.inGraveyardTrigger) {
    const obj = resolveObjectNoun(putItsCnt[1], state)
    if (obj && !obj.multi) {
      state.slotFields.eventCardSnapshot = 'eventCardSnapshot'
      return [{ op: 'putLastKnownCounters', snapshot: { slot: 'eventCardSnapshot' }, to: obj.objRef }]
    }
  }
  return null
}

/**
 * Monstrosity N/X and Adapt N.
 */
export function tryParseMonstrosityAdaptClause(s, state) {
  const ctx = state.ctx
  const monstrosityMatch = /^monstrosity (\d+|X)$/i.exec(s)
  if (monstrosityMatch && ctx.isPermanent) {
    const amount = parseQuantity(monstrosityMatch[1], ctx)
    if (amount !== null) {
      return [{
        do: 'if',
        condition: { objects: { source: true }, match: { monstrous: false } },
        then: [
          { op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount },
          { op: 'designate', objects: { source: true }, designation: 'monstrous' },
        ],
      }]
    }
  }
  const adaptMatch = /^adapt (\d+)$/i.exec(s)
  if (adaptMatch && ctx.isPermanent) {
    const amount = Number(adaptMatch[1])
    if (amount >= 1 && amount <= 20) {
      return [{
        do: 'if',
        condition: { objects: { source: true }, match: { not: { counters: { type: '+1/+1', count: { gte: 1 } } } } },
        then: [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount }],
      }]
    }
  }
  return null
}

/**
 * Add / Remove counters ("Put N <type> counter(s) on <obj>", "Remove N <type> counter(s) from <obj>").
 */
export function tryParseAddRemoveCountersClause(s, state) {
  const ctx = state.ctx
  const addCnt = /^put (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) ([+-−]\d+\/[+-−]\d+|[a-z ]+?) counters? on (.+)$/i.exec(s)
  if (addCnt) {
    const amount = parseQuantity(addCnt[1], ctx, { state })
    const rawKind = addCnt[2].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = EFFECT_COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    const obj = resolveObjectNoun(addCnt[3], state)
    if (amount !== null && counterType && obj) {
      return withObjects(state, obj, (objects) => [{ op: 'addCounters', objects, counterType, amount }])
    }
  }
  const remCntEff = /^remove (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) ([+-−]\d+\/[+-−]\d+|[a-z ]+?) counters? from (.+)$/i.exec(s)
  if (remCntEff) {
    const amount = parseQuantity(remCntEff[1], ctx, { state })
    const rawKind = remCntEff[2].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = EFFECT_COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    const obj = resolveObjectNoun(remCntEff[3], state)
    if (amount !== null && counterType && obj) {
      return withObjects(state, obj, (objects) => [{ op: 'removeCounters', objects, counterType, amount }])
    }
  }
  return null
}

/**
 * Create token copy & Create tokens (including multi-token lists and player-scoped creation).
 */
export function tryParseCreateTokensClause(s, state) {
  const ctx = state.ctx

  // --- Create token copy ("Create a token that's a copy of ...") ---
  const copyTokenMatch = /^create (a|one|two|three|X)\s+(tapped\s+)?tokens? that(?:'s a cop(?:y|ies)| are copies) of (.+?)(?:,\s+except (?:it|they) (?:has|have|gains?) (.+))?$/i.exec(s)
  if (copyTokenMatch) {
    const count = parseQuantity(copyTokenMatch[1], ctx)
    const tapped = Boolean(copyTokenMatch[2])
    const objRaw = copyTokenMatch[3].trim()
    const exceptRaw = copyTokenMatch[4]?.trim()
    let addKeywords = null
    if (exceptRaw) {
      const kws = parseStaticKeywordList(exceptRaw)
      if (!kws) return null
      addKeywords = kws
    }
    if (count !== null) {
      const obj = resolveObjectNoun(objRaw, state)
      if (obj && !obj.multi) {
        const isSelf = Boolean(obj.objRef?.source)
        const isEventCard = obj.objRef?.card?.slot === 'eventCardId'
        if (isSelf || obj.field || isEventCard) {
          return [{
            op: 'createTokenCopy',
            of: 'any',
            ...(isSelf ? { fromSource: true }
              : isEventCard ? { card: { slot: 'eventCardId' }, targetController: 'any' }
              : { card: { slot: obj.field }, targetController: 'any' }),
            ...(count !== 1 ? { count } : {}),
            ...(tapped ? { tapped: true } : {}),
            ...(addKeywords ? { addKeywords } : {}),
          }]
        }
      }
    }
  }

  // --- Create tokens (optionally for another player or each player/opponent!) ---
  const playerCreateTok = /^(.+?)\s+creates?\s+(.+)$/i.exec(s)
  if (playerCreateTok) {
    const p = resolvePlayerNoun(playerCreateTok[1], state)
    if (p) {
      const spec = parseTokenSpec(playerCreateTok[2].trim(), ctx, state)
      if (spec) {
        if (p.single) {
          return [{ op: 'createTokens', ...spec, ...(p.players !== 'you' ? { for: p.players } : {}) }]
        }
        const pb = nextBind(state, 'tkp')
        return [{
          do: 'forEach',
          players: p.players,
          bind: pb,
          body: [{ op: 'createTokens', ...spec, for: { binding: pb } }],
        }]
      }
    }
  }
  const tokenMatch = /^create (.+)$/i.exec(s)
  if (tokenMatch) {
    const rawList = tokenMatch[1].trim()
    const singleSpec = parseTokenSpec(rawList, ctx, state)
    if (singleSpec) return [{ op: 'createTokens', ...singleSpec }]
    // Multi-token list: "a 1/1 green Snake creature token, a 2/2 green Wolf creature token, and a 3/3 green Elephant creature token"
    const parts = rawList.split(/,\s+and\s+|,\s+|\s+and\s+(?=(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X)\s+)/i)
    if (parts.length >= 2) {
      const specs = parts.map((p) => parseTokenSpec(p, ctx, state))
      if (specs.every(Boolean)) {
        return specs.map((spec) => ({ op: 'createTokens', ...spec }))
      }
    }
  }

  return null
}
