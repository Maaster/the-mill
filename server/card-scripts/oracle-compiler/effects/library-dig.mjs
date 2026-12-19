// Draw, scry, surveil, mill, investigate, proliferate, explore, discard, wheel,
// look at hand, basic land ramp, library tutors, top-N dig sequences, and hand disruption.

import { parseSmallInt } from '../mana.mjs'
import { parseObjectFilter } from '../filters.mjs'
import { getCounterProperty } from '../../../rules-state/rules-counters.mjs'
import {
  EFFECT_COUNTER_TYPES,
  PREDEFINED_TOKENS,
  SELF_NOUN_RE,
  nextBind,
  parseAmountWithForEach,
  parseQuantity,
  parseWhereXClause,
  resolvePlayerNoun,
  restoreState,
  snapshotState,
} from './shared.mjs'

/**
 * Draw, Scry/Surveil/Mill/Investigate/Proliferate/Explore, Rummage, and Discard clauses.
 */
export function tryParseDrawInspectDiscardClause(s, state) {
  const ctx = state.ctx

  // --- Draw cards ---
  if (/^(?:you )?draw that many cards$/i.test(s) && ctx.eventDamageAmount) {
    state.slotFields.amount = 'eventDamageAmount'
    return [{ op: 'draw', players: 'you', amount: { slot: 'amount', else: 0 } }]
  }
  const drawForEachCnt = /^draw (?:a|one) card for each ([+-−]\d+\/[+-−]\d+|[a-z ]+?) counter on (?:this (?:creature|permanent)|it)$/i.exec(s)
  if (drawForEachCnt && ctx.isPermanent) {
    const rawKind = drawForEachCnt[1].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = EFFECT_COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    if (counterType) {
      return [{ op: 'draw', players: 'you', amount: { counters: counterType, of: { lookup: 'battlefieldOrSnapshot' } } }]
    }
  }
  const drawForEach = /^(?:you )?draw (a|one|two|three|\d+) cards? for each (.+)$/i.exec(s)
  if (drawForEach) {
    const amount = parseAmountWithForEach(drawForEach[1], drawForEach[2], ctx, state)
    if (amount !== null) return [{ op: 'draw', players: 'you', amount }]
  }
  const drawEqual = /^(?:you )?draw cards equal to (.+)$/i.exec(s)
  if (drawEqual) {
    const qty = parseWhereXClause(drawEqual[1], state)
    if (qty) return [{ op: 'draw', players: 'you', amount: qty }]
  }
  const drawSelf = /^draw (a|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) cards?$/i.exec(s)
  if (drawSelf) {
    const amount = parseQuantity(drawSelf[1], ctx, { state })
    if (amount !== null) return [{ op: 'draw', players: 'you', amount }]
  }
  const drawPlayer = /^(.+?)\s+draws?\s+(a|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) cards?$/i.exec(s)
  if (drawPlayer) {
    const p = resolvePlayerNoun(drawPlayer[1], state)
    const amount = parseQuantity(drawPlayer[2], ctx, { state })
    if (p && amount !== null) return [{ op: 'draw', players: p.players, amount }]
  }
  if (/^draw a card at the beginning of the next turn's upkeep$/i.test(s)) {
    return [{
      do: 'delayedTrigger',
      when: { events: ['turn-upkeep-begins'] },
      label: "Draw a card at the beginning of the next turn's upkeep.",
      program: [{ op: 'draw', players: 'you', amount: 1 }],
    }]
  }

  // --- Scry / Surveil / Mill / Investigate / Proliferate / Explore ---
  const scrySurveil = /^(scry|surveil)\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+|X)$/i.exec(s)
  if (scrySurveil) {
    const count = parseQuantity(scrySurveil[2], ctx)
    if (count !== null) {
      return [{ op: 'inspectLibrary', player: 'you', mode: scrySurveil[1].toLocaleLowerCase('en'), count }]
    }
  }
  const millSelf = /^mill (a|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) cards?$/i.exec(s)
  if (millSelf) {
    const amount = parseQuantity(millSelf[1], ctx)
    if (amount !== null) return [{ op: 'mill', players: 'you', amount }]
  }
  const millPlayer = /^(.+?)\s+mills?\s+(a|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) cards?$/i.exec(s)
  if (millPlayer) {
    const p = resolvePlayerNoun(millPlayer[1], state)
    const amount = parseQuantity(millPlayer[2], ctx)
    if (p && amount !== null) return [{ op: 'mill', players: p.players, amount }]
  }
  if (/^investigate$/i.test(s)) {
    return [{ op: 'createTokens', amount: 1, token: structuredClone(PREDEFINED_TOKENS.clue) }]
  }
  if (/^proliferate$/i.test(s)) {
    const pBind = nextBind(state, 'prp')
    const plBind = nextBind(state, 'prpl')
    return [
      {
        do: 'chooseObjects',
        chooser: 'you',
        from: { hasCounters: true },
        min: 0,
        max: 100,
        bind: pBind,
        prompt: 'Proliferate: choose any number of permanents with counters.',
      },
      { op: 'proliferate', objects: { binding: pBind } },
      {
        do: 'forEach',
        players: { set: 'all', where: { hasCounters: true } },
        bind: plBind,
        body: [{
          do: 'may',
          chooser: 'you',
          prompt: 'Proliferate: give {player} another counter of each kind they have?',
          promptPlayer: plBind,
          yesLabel: 'Add the counters',
          noLabel: 'Skip',
          then: [{ op: 'proliferate', players: { binding: plBind } }],
        }],
      },
    ]
  }
  const exploreSelf = new RegExp(`^${SELF_NOUN_RE} explores$`, 'i').exec(s)
  if (exploreSelf && ctx.isPermanent) {
    return [{ op: 'inspectLibrary', player: 'you', mode: 'explore', creature: { source: true } }]
  }

  // --- Discard up to N cards, then draw that many cards ---
  const rummageUpTo = /^discard up to (one|two|three|four|five|\d+) cards?, then draw that many cards$/i.exec(s)
  if (rummageUpTo) {
    const count = parseSmallInt(rummageUpTo[1], { min: 1, max: 10 })
    if (count !== null) {
      const b = nextBind(state, 'rmg')
      return [
        { op: 'discard', player: 'you', count, optional: true, bind: b, prompt: `Discard up to ${rummageUpTo[1]} cards.` },
        { op: 'draw', players: 'you', amount: { boundCards: b } },
      ]
    }
  }

  // --- Discard all cards in hand, then draw that many cards ---
  if (/^discard all the cards in your hand, then draw that many cards$/i.test(s)) {
    const db = nextBind(state, 'dha')
    return [
      { op: 'discardHand', player: 'you', bind: db },
      { op: 'draw', players: 'you', amount: { boundCards: db } },
    ]
  }

  // --- Discard your hand / <player> discards their hand ---
  if (/^(?:you )?discard your hand$/i.test(s)) {
    return [{ op: 'discardHand', player: 'you' }]
  }
  const discHandPlayer = /^(.+?)\s+discards?\s+(?:their|his or her) hand$/i.exec(s)
  if (discHandPlayer) {
    const p = resolvePlayerNoun(discHandPlayer[1], state)
    if (p) {
      if (p.single) return [{ op: 'discardHand', player: p.players }]
      const pb = nextBind(state, 'dhp')
      return [{ do: 'forEach', players: p.players, bind: pb, body: [{ op: 'discardHand', player: { binding: pb } }] }]
    }
  }

  // --- Discard ---
  const discSelf = /^discard (a|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) cards?( at random)?$/i.exec(s)
  if (discSelf) {
    const count = parseQuantity(discSelf[1], ctx)
    if (count !== null) {
      return [{ op: 'discard', player: 'you', count, ...(discSelf[2] ? { random: true } : {}) }]
    }
  }
  const discPlayer = /^(.+?)\s+discards?\s+(a|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X) cards?( at random)?$/i.exec(s)
  if (discPlayer) {
    const p = resolvePlayerNoun(discPlayer[1], state)
    const count = parseQuantity(discPlayer[2], ctx)
    if (p && count !== null) {
      return [{
        op: 'discard',
        ...(p.single ? { player: p.players } : { players: p.players }),
        count,
        ...(discPlayer[3] ? { random: true } : {}),
      }]
    }
  }

  return null
}

/**
 * Look at opponent's / player's hand.
 */
export function tryParseLookAtHandClause(s, state) {
  const lookHand = /^look at (target opponent's|target player's|that player's) hand$/i.exec(s)
  if (lookHand) {
    const p = resolvePlayerNoun(lookHand[1].replace(/'s$/i, ''), state)
    if (p && p.single) {
      return [{ do: 'look', chooser: 'you', prompt: `Look at ${lookHand[1]} hand.`, cards: { player: p.players, zones: [{ zone: 'hand' }] } }]
    }
  }
  return null
}

/**
 * Basic land ramp & general library search tutors.
 */
export function tryParseLibrarySearchClause(s, state) {
  const ctx = state.ctx

  // Cultivate / Kodama's Reach: "Search your library for up to two basic land cards, reveal them, put one onto the battlefield tapped and the other into your hand, then shuffle."
  const cultivateMatch = /^search your library for up to two basic land cards, reveal (?:them|those cards), (?:and )?put one onto the battlefield tapped and the other into your hand, then shuffle$/i.exec(s)
  if (cultivateMatch) {
    return [{
      op: 'searchLibrary',
      player: 'you',
      spec: {
        keyword: ctx.cardName || 'Library search',
        searchKind: 'basic-land',
        searchValue: 'Basic',
        searchLabel: 'basic land',
        searchCount: 2,
        destination: 'battlefieldTapped',
        searchDestinations: ['battlefieldTapped', 'hand'],
        reveal: true,
      },
    }]
  }
  // Path to Exile / Assassin's Trophy / White Orchid Phantom: "Its controller may search their library for a basic land card, put it/that card onto the battlefield [tapped], then shuffle."
  const playerBasicRamp = /^(.+?)\s+(may search|searches)\s+their library for a basic land card, puts? (?:it|that card) onto the battlefield( tapped)?, then shuffles?$/i.exec(s)
  if (playerBasicRamp) {
    const p = resolvePlayerNoun(playerBasicRamp[1], state)
    if (p && p.single) {
      const isMay = /^may /i.test(playerBasicRamp[2])
      const destination = playerBasicRamp[3] ? 'battlefieldTapped' : 'battlefield'
      return [{
        op: 'searchLibrary',
        player: p.players,
        spec: {
          keyword: ctx.cardName || 'Library search',
          searchKind: 'basic-land',
          searchValue: 'Basic',
          searchLabel: 'basic land',
          searchCount: 1,
          destination,
          ...(isMay ? { optionalSearch: true } : {}),
        },
      }]
    }
  }
  // Planeswalker-deck tutor: "(You may )?Search your library and/or graveyard for a card named <Name>, reveal it, and put it into your hand"
  const namedLibGyTutor = /^(?:you may )?search your library and\/or graveyard for a card named ([^,]+), reveal it, and put it into your hand(?:, then shuffle)?$/i.exec(s)
  if (namedLibGyTutor) {
    const targetName = namedLibGyTutor[1].trim()
    const isMay = /^you may /i.test(s)
    const gyBind = nextBind(state, 'ngy')
    const gyEntry = nextBind(state, 'ngye')
    const inner = [
      {
        do: 'chooseObjects',
        chooser: 'you',
        min: 0,
        max: 1,
        bind: gyBind,
        from: { cards: { player: 'you', zones: [{ zone: 'graveyard', where: { name: targetName } }] } },
        prompt: `You may put a card named ${targetName} from your graveyard into your hand. Choose none to search your library instead.`,
      },
      {
        do: 'if',
        condition: { bound: gyBind },
        then: [{
          do: 'forEach',
          entries: gyBind,
          bind: gyEntry,
          body: [{ op: 'moveChosenGraveyardCard', cardFrom: gyEntry, to: 'hand' }],
        }],
        else: [{
          op: 'searchLibrary',
          player: 'you',
          spec: {
            keyword: ctx.cardName || 'Library search',
            searchKind: 'name',
            searchValue: targetName,
            searchLabel: targetName,
            searchCount: 1,
            destination: 'hand',
            optionalSearch: true,
            reveal: true,
          },
        }],
      },
    ]
    return isMay
      ? [{ do: 'may', chooser: 'you', prompt: `Search your library and/or graveyard for ${targetName}?`, yesLabel: 'Search', noLabel: 'Decline', then: inner }]
      : inner
  }
  const rampTopMatch = /^search your library for a basic land card, reveal it, then shuffle and put (?:that card|it) on top$/i.exec(s)
  if (rampTopMatch) {
    return [{
      op: 'searchLibrary',
      player: 'you',
      spec: {
        keyword: ctx.cardName || 'Library search',
        searchKind: 'basic-land',
        searchValue: '',
        searchLabel: 'basic land',
        searchCount: 1,
        destination: 'libraryTop',
        reveal: true,
      },
    }]
  }
  const rampMatch = /^search your library for (?:a|up to (one|two|three)) basic land cards?, (?:reveal (?:it|that card|them|those cards), )?put (?:it|that card|them|those cards) (onto the battlefield(?: tapped)?|into your hand), then shuffle$/i.exec(s)
  if (rampMatch) {
    const count = rampMatch[1] ? parseSmallInt(rampMatch[1], { min: 1, max: 3 }) : 1
    const destRaw = rampMatch[2].toLocaleLowerCase('en')
    const destination = destRaw === 'into your hand' ? 'hand' : destRaw.includes('tapped') ? 'battlefieldTapped' : 'battlefield'
    return [{
      op: 'searchLibrary',
      player: 'you',
      spec: {
        keyword: ctx.cardName || 'Library search',
        searchKind: 'basic-land',
        searchValue: '',
        searchLabel: 'basic land',
        searchCount: count,
        destination,
        ...(destination === 'hand' ? { reveal: true } : {}),
      },
    }]
  }
  const tutorAny = /^search your library for a card, put (?:that card|it) (into your hand|into your graveyard), then shuffle$/i.exec(s)
  if (tutorAny) {
    const destination = tutorAny[1].toLocaleLowerCase('en').includes('graveyard') ? 'graveyard' : 'hand'
    return [{
      op: 'searchLibrary',
      player: 'you',
      spec: {
        keyword: ctx.cardName || 'Library search',
        searchKind: 'any-card',
        searchValue: '',
        searchLabel: 'card',
        searchCount: 1,
        destination,
      },
    }]
  }
  const tutorAnyTop = /^search your library for a card, then shuffle and put (?:that card|it) on top$/i.exec(s)
  if (tutorAnyTop) {
    return [{
      op: 'searchLibrary',
      player: 'you',
      spec: {
        keyword: ctx.cardName || 'Library search',
        searchKind: 'any-card',
        searchValue: '',
        searchLabel: 'card',
        searchCount: 1,
        destination: 'libraryTop',
      },
    }]
  }
  const tutorNamed = /^search your library for (?:a card|up to (two|three|four|\d+) cards) named ([^,]+), (?:reveal (?:it|that card|them|those cards), )?put (?:it|that card|them|those cards) (onto the battlefield(?: tapped)?|into your hand), then shuffle$/i.exec(s)
  if (tutorNamed) {
    const searchCount = tutorNamed[1] ? parseSmallInt(tutorNamed[1], { min: 1, max: 4 }) : 1
    const rawName = tutorNamed[2].trim()
    const cardName = /^this (?:permanent|creature|card)$/i.test(rawName) ? ctx.cardName : rawName
    const destRaw = tutorNamed[3].toLocaleLowerCase('en')
    const destination = destRaw === 'into your hand' ? 'hand' : destRaw.includes('tapped') ? 'battlefieldTapped' : 'battlefield'
    if (searchCount !== null && cardName) {
      return [{
        op: 'searchLibrary',
        player: 'you',
        spec: {
          keyword: ctx.cardName || 'Library search',
          searchKind: 'filter',
          searchValue: JSON.stringify({ name: cardName }),
          searchLabel: cardName.slice(0, 60),
          searchCount,
          destination,
          ...(destination === 'hand' ? { reveal: true } : {}),
        },
      }]
    }
  }
  const tutorFilter = /^search your library for (?:(?:a|an)|up to (one|two|three)) (.+?) cards?((?:\s+with\s+[^,]+)?), (?:reveal (?:it|that card|them|those cards), (?:and )?)?put (?:it|that card|them|those cards) (onto the battlefield(?: tapped)?|into your hand|into your graveyard), then shuffle$/i.exec(s)
  if (tutorFilter) {
    const searchCount = tutorFilter[1] ? parseSmallInt(tutorFilter[1], { min: 1, max: 3 }) : 1
    const rawFilter = `${tutorFilter[2]}${tutorFilter[3] ?? ''}`.trim()
    const filter = parseObjectFilter(rawFilter, { allowCardWord: true })
    if (searchCount !== null && filter && Object.keys(filter).length > 0) {
      const destRaw = tutorFilter[4].toLocaleLowerCase('en')
      const destination = destRaw === 'into your hand' ? 'hand'
        : destRaw === 'into your graveyard' ? 'graveyard'
        : destRaw.includes('tapped') ? 'battlefieldTapped' : 'battlefield'
      const filterKeys = Object.keys(filter)
      const pureTypes = filterKeys.length === 1 && (filter.anyTypes ?? filter.types)
      return [{
        op: 'searchLibrary',
        player: 'you',
        spec: {
          keyword: ctx.cardName || 'Library search',
          searchKind: pureTypes ? 'card-types' : 'filter',
          searchValue: pureTypes ? pureTypes.join('|') : JSON.stringify(filter),
          searchLabel: rawFilter.slice(0, 60),
          searchCount,
          destination,
          ...(destination === 'hand' ? { reveal: true } : {}),
        },
      }]
    }
  }
  const tutorFilterTop = /^search your library for (?:a|an) (.+?) card((?:\s+with\s+[^,]+)?), reveal it, then shuffle and put (?:that card|it) on top$/i.exec(s)
  if (tutorFilterTop) {
    const rawFilter = `${tutorFilterTop[1]}${tutorFilterTop[2] ?? ''}`.trim()
    const filter = parseObjectFilter(rawFilter, { allowCardWord: true })
    if (filter && Object.keys(filter).length > 0) {
      const filterKeys = Object.keys(filter)
      const pureTypes = filterKeys.length === 1 && (filter.anyTypes ?? filter.types)
      return [{
        op: 'searchLibrary',
        player: 'you',
        spec: {
          keyword: ctx.cardName || 'Library search',
          searchKind: pureTypes ? 'card-types' : 'filter',
          searchValue: pureTypes ? pureTypes.join('|') : JSON.stringify(filter),
          searchLabel: rawFilter.slice(0, 60),
          searchCount: 1,
          destination: 'libraryTop',
          reveal: true,
        },
      }]
    }
  }

  return null
}

/**
 * Pattern D: Look at / reveal the top N cards of your library, choose 1 (optional or required) matching a filter,
 * put it into hand/battlefield, put the rest on bottom (random/any) or into graveyard.
 */
export function tryParseDigSequence(sentences, idx, state) {
  const s0 = sentences[idx]
  const s1 = sentences[idx + 1]
  const s2 = sentences[idx + 2]
  if (!s0 || !s1) return null

  const lookMatch = /^look at the top (two|three|four|five|six|seven|eight|nine|ten|\d+) cards of your library\.$/i.exec(s0)
  if (!lookMatch) return null
  const topN = parseSmallInt(lookMatch[1], { min: 2, max: 12 })
  if (topN === null) return null

  // Case 1 (2 sentences): "Put one/two/three of them into your hand and the rest/other (on the bottom of your library [in a random order / in any order] / into your graveyard)."
  const putNRest = /^put (one|two|three|a card) of them into your hand and (?:the rest|the other) (on the bottom of your library in a random order|on the bottom of your library in any order|on the bottom of your library|into your graveyard)\.$/i.exec(s1)
  if (putNRest) {
    const pickCount = putNRest[1].toLocaleLowerCase('en') === 'a card' ? 1 : parseSmallInt(putNRest[1], { min: 1, max: 3 })
    const restRaw = putNRest[2].toLocaleLowerCase('en')
    const isBareBottom = restRaw === 'on the bottom of your library'
    if (pickCount !== null && pickCount < topN && (!isBareBottom || topN - pickCount === 1)) {
      const rest = restRaw.includes('graveyard') ? 'graveyard'
        : (restRaw.includes('random') || isBareBottom) ? 'libraryBottomRandom'
        : 'libraryBottom'
      const looked = nextBind(state, 'dlk')
      const chosen = nextBind(state, 'dch')
      const restBind = rest === 'libraryBottom' ? nextBind(state, 'drst') : null
      const orderBind = rest === 'libraryBottom' ? nextBind(state, 'dord') : null
      return {
        consumed: 2,
        steps: [
          {
            do: 'chooseObjects',
            chooser: 'you',
            all: true,
            bind: looked,
            prompt: `The top ${topN} cards of your library.`,
            from: { cards: { player: 'you', zones: [{ zone: 'library', top: topN }] } },
          },
          {
            do: 'chooseObjects',
            chooser: 'you',
            bind: chosen,
            min: pickCount,
            max: pickCount,
            prompt: `Put ${putNRest[1]} of them into your hand.`,
            from: { cards: { player: 'you', zones: [{ zone: 'library', top: topN, where: { bound: looked } }] } },
          },
          ...(orderBind ? [
            {
              do: 'chooseObjects',
              chooser: 'you',
              all: true,
              bind: restBind,
              prompt: 'The remaining cards.',
              from: { cards: { player: 'you', zones: [{ zone: 'library', top: topN, where: { bound: looked, notBound: chosen } }] } },
            },
            {
              do: 'orderObjects',
              chooser: 'you',
              objects: restBind,
              bind: orderBind,
              prompt: 'Order the remaining cards for the bottom of your library. The first card goes on the very bottom.',
            },
          ] : []),
          { op: 'digResolve', player: 'you', looked, chosen, ...(orderBind ? { order: orderBind } : {}), to: 'hand', rest },
        ],
      }
    }
  }

  // Case 2 (3 sentences):
  // - "You may reveal a/an <filter> card from among them and put (it|that card) (into your hand|on top of your library)."
  // - "You may reveal any number of <filter> cards from among them and put the revealed cards into your hand."
  // - "You may put a/an <filter> card from among them onto the battlefield( tapped)?."
  // + "Put the rest on the bottom of your library in a random order / in any order / into your graveyard."
  if (s2) {
    const restSent = /^put the rest (on the bottom of your library in a random order|on the bottom of your library in any order|into your graveyard)\.$/i.exec(s2)
    if (restSent) {
      const restRaw = restSent[1].toLocaleLowerCase('en')
      const rest = restRaw.includes('graveyard') ? 'graveyard'
        : restRaw.includes('random') ? 'libraryBottomRandom'
        : 'libraryBottom'

      const revPick = /^you may reveal (?:a|an) (.+?) card from among them and put (?:it|that card) (into your hand|on top of your library)\.$/i.exec(s1)
      const revAny = !revPick && /^you may reveal any number of (.+?) cards from among them and put (?:the revealed cards|them) into your hand\.$/i.exec(s1)
      const putBf = !revPick && !revAny && /^you may put (?:a|an) (.+?) card from among them onto the battlefield( tapped)?\.$/i.exec(s1)

      if (revPick || revAny || putBf) {
        const rawFilter = (revPick?.[1] ?? revAny?.[1] ?? putBf?.[1]).trim()
        const filter = parseObjectFilter(rawFilter, { allowCardWord: true })
        if (filter && Object.keys(filter).length > 0) {
          const to = putBf
            ? 'battlefield'
            : (revPick && /on top of your library/i.test(revPick[2]) ? 'libraryTop' : 'hand')
          const tapped = Boolean(putBf && putBf[2])
          const maxPick = revAny ? topN : 1
          const revealChosen = Boolean(revPick || revAny)
          const looked = nextBind(state, 'dlk')
          const chosen = nextBind(state, 'dch')
          return {
            consumed: 3,
            steps: [
              {
                do: 'chooseObjects',
                chooser: 'you',
                all: true,
                bind: looked,
                prompt: `The top ${topN} cards of your library.`,
                from: { cards: { player: 'you', zones: [{ zone: 'library', top: topN }] } },
              },
              {
                do: 'chooseObjects',
                chooser: 'you',
                bind: chosen,
                min: 0,
                max: maxPick,
                prompt: s1,
                from: { cards: { player: 'you', zones: [{ zone: 'library', top: topN, where: { bound: looked, ...filter } }] } },
              },
              { op: 'digResolve', player: 'you', looked, chosen, to, ...(tapped ? { tapped: true } : {}), rest, ...(revealChosen ? { revealChosen: true } : {}) },
            ],
          }
        }
      }
    }
  }

  return null
}

/**
 * Pattern E: Hand reveal + choose a [<filter>] card + discard/exile it
 * (e.g., Duress, Coercion, Ostracize, Despise, Divest, Dreams of Steel and Oil).
 */
export function tryParseHandDisruptionSequence(sentences, idx, state) {
  const s0 = sentences[idx]
  const s1 = sentences[idx + 1]
  const s2 = sentences[idx + 2]
  if (!s0 || !s1) return null

  const revMatch = /^(target (?:opponent|player)) reveals (?:their|his or her) hand\.$/i.exec(s0)
  if (!revMatch) return null

  const snap = snapshotState(state)
  const targetP = resolvePlayerNoun(revMatch[1], state)
  if (!targetP || !targetP.single) {
    restoreState(state, snap)
    return null
  }

  // 2-sentence form: "You choose a [<filter>] card from it and exile that card."
  const chooseAndExile = /^you choose (?:a|an) (.+?) from it and exile that card\.$/i.exec(s1)
  if (chooseAndExile) {
    const filter = parseHandCardFilter(chooseAndExile[1])
    if (filter !== null) {
      return {
        consumed: 2,
        steps: buildHandDisruptionSteps(targetP.players, filter, 'exile', state),
      }
    }
  }

  // 3-sentence form: "You choose a [<filter>] card from it." + "That player discards that card." / "Exile that card."
  if (s2) {
    const chooseOnly = /^you choose (?:a|an) (.+?) from it\.$/i.exec(s1)
    const isDiscard = /^that player discards that card\.$/i.test(s2)
    const isExile = /^exile that card\.$/i.test(s2)
    if (chooseOnly && (isDiscard || isExile)) {
      const filter = parseHandCardFilter(chooseOnly[1])
      if (filter !== null) {
        return {
          consumed: 3,
          steps: buildHandDisruptionSteps(targetP.players, filter, isDiscard ? 'discard' : 'exile', state),
        }
      }
    }
  }

  restoreState(state, snap)
  return null
}

function parseHandCardFilter(rawPhrase) {
  const lower = rawPhrase.trim().toLocaleLowerCase('en')
  if (lower === 'card') return {}
  if (lower === 'nonland card') return { not: { types: ['Land'] } }
  if (lower === 'noncreature, nonland card') return { not: { anyOf: [{ types: ['Creature'] }, { types: ['Land'] }] } }
  const m = /^(.+?)\s+card$/i.exec(rawPhrase.trim())
  if (m) {
    const f = parseObjectFilter(m[1], { allowCardWord: true })
    if (f && Object.keys(f).length > 0) return f
  }
  return null
}

function buildHandDisruptionSteps(playerRef, filter, mode, state) {
  const revBind = nextBind(state, 'rvh')
  const chBind = nextBind(state, 'chh')
  const hasFilter = Object.keys(filter).length > 0
  const zoneEntry = hasFilter ? { zone: 'hand', where: filter } : { zone: 'hand' }
  const actionStep = mode === 'exile'
    ? { do: 'if', condition: { bound: chBind }, then: [{ op: 'exileHandCard', cardFrom: chBind }] }
    : {
      do: 'forEach',
      entries: chBind,
      bind: nextBind(state, 'dhc'),
      body: [{ op: 'mark', mark: 'chosenCardDiscardedOrSacrificed', cardFrom: `dhc${state.bindCounter}` }],
    }
  return [
    { op: 'mark', mark: 'handRevealed', player: playerRef },
    {
      do: 'chooseObjects',
      chooser: 'you',
      all: true,
      bind: revBind,
      prompt: 'The revealed hand.',
      from: { cards: { player: playerRef, zones: [{ zone: 'hand' }] } },
    },
    { op: 'recordCardsRevealed', player: playerRef, cardsFrom: revBind },
    {
      do: 'chooseObjects',
      chooser: 'you',
      bind: chBind,
      count: 1,
      prompt: `Choose a card for that player to ${mode}.`,
      from: { cards: { player: playerRef, zones: [zoneEntry] } },
    },
    actionStep,
  ]
}
