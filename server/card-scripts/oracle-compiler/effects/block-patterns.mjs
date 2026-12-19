// Multi-sentence effect-block patterns for `compileEffectBlock`
// (Patterns 0, A, B, C, D, E, F, G, H, I, J, K, L, M, N).

import { parseSmallInt } from '../mana.mjs'
import { parseObjectFilter } from '../filters.mjs'
import { nextBind, restoreState, snapshotState } from './shared.mjs'
import { tryParseDigSequence, tryParseHandDisruptionSequence } from './library-dig.mjs'
import { tryParseOptionalCostIfYouDo, tryParseOptionalCostIfYouDoMulti } from './modifiers-control.mjs'

/**
 * Attempt to match a multi-sentence (or follow-up) pattern starting at `sentences[idx]`.
 * Returns:
 *   - `{ handled: true, consumed, steps? }` if matched (`steps` omitted for no-op follow-ups or in-place mutations)
 *   - `{ handled: false, abort: true }` if a committed multi-sentence pattern failed to parse (bail out of block)
 *   - `null` if no special pattern matched (caller should parse `sentences[idx]` normally).
 */
export function tryMatchBlockPattern(sentences, idx, state, sentenceGroups, tStart, { parseSentence }) {
  const sentence = sentences[idx]
  const nextSentence = sentences[idx + 1]
  const optCostDeps = { parseSentence, tryParseDigSequence }

  // Pattern 0: Destroy/Exile/Move a single target permanent OR Counter a target spell + follow-up referencing its controller
  // (Beast Within, Path to Exile, Swords to Plowshares, Condemn, Countermand, Ionize): bind the controller BEFORE it leaves!
  if (nextSentence && /\b(?:its|that (?:creature|permanent|spell)'s) controller\b/i.test(nextSentence)) {
    const snap = snapshotState(state)
    const firstSteps = parseSentence(sentence, state)
    if (firstSteps && firstSteps.length === 1) {
      if ((firstSteps[0].op === 'destroy' || firstSteps[0].op === 'exilePermanent' || firstSteps[0].op === 'move')
        && state.lastTarget?.kind === 'card' && state.lastTarget.field) {
        const ctrlBind = nextBind(state, 'tctrl')
        const prevBound = state.boundTargetController
        state.boundTargetController = ctrlBind
        const followSteps = parseSentence(nextSentence, state)
        state.boundTargetController = prevBound
        if (followSteps && followSteps.length > 0) {
          return {
            handled: true,
            consumed: 2,
            steps: [
              { op: 'bindPlayer', player: { controllerOf: { card: { slot: state.lastTarget.field } } }, bind: ctrlBind },
              ...firstSteps,
              ...followSteps,
            ],
          }
        }
      }
      if (firstSteps[0].op === 'counter' && state.lastTarget?.kind === 'stack') {
        const ctrlBind = nextBind(state, 'sctrl')
        const prevBound = state.boundTargetController
        state.boundTargetController = ctrlBind
        const followSteps = parseSentence(nextSentence, state)
        state.boundTargetController = prevBound
        if (followSteps && followSteps.length > 0) {
          return {
            handled: true,
            consumed: 2,
            steps: [
              { op: 'bindPlayer', player: { controllerOfStackObject: { slot: 'targetStackObjectId' } }, bind: ctrlBind },
              ...firstSteps,
              ...followSteps,
            ],
          }
        }
      }
    }
    restoreState(state, snap)
  }

  // Pattern A: "You may discard a card / pay {M} / pay N life / sacrifice a <filter>. If you do, <reward (1+ sentences)>."
  if (nextSentence && /^if you do,\s+/i.test(nextSentence)) {
    const rewardSingle = nextSentence.replace(/^if you do,\s+/i, '').trim()
    const optStep = tryParseOptionalCostIfYouDo(sentence, rewardSingle, state, optCostDeps)
    if (optStep) {
      return { handled: true, consumed: 2, steps: optStep }
    }
    if (idx + 2 < sentences.length) {
      const restSentences = [rewardSingle, ...sentences.slice(idx + 2)]
      const optMulti = tryParseOptionalCostIfYouDoMulti(sentence, restSentences, state, optCostDeps)
      if (optMulti) {
        return { handled: true, consumed: sentences.length - idx, steps: optMulti }
      }
    }
  }

  // Pattern B: "<dealDamage sentence>. If (that creature|that creature or planeswalker|a creature dealt damage this way) would die this turn, exile it instead."
  if (nextSentence && /^if (?:that (?:creature|permanent|creature or planeswalker)|a (?:creature|permanent) dealt damage this way) would die this turn, exile it instead\.$/i.test(nextSentence)) {
    const snap = snapshotState(state)
    const dmgSteps = parseSentence(sentence, state)
    if (dmgSteps && dmgSteps.length === 1 && dmgSteps[0].op === 'dealDamage') {
      const b = nextBind(state, 'dmgd')
      const creaturesOnly = /^if (?:that|a) creature\b/i.test(nextSentence) && !/creature or planeswalker/i.test(nextSentence)
      const markStep = creaturesOnly
        ? {
          do: 'forEach',
          entries: b,
          bind: nextBind(state, 'dmge'),
          body: [{
            do: 'if',
            condition: { objects: { binding: `dmge${state.bindCounter}` }, match: { types: ['Creature'] } },
            then: [{ op: 'mark', mark: 'exileIfWouldDieUntilTurn', objects: { binding: `dmge${state.bindCounter}` } }],
          }],
        }
        : { op: 'mark', mark: 'exileIfWouldDieUntilTurn', objects: { binding: b } }
      return {
        handled: true,
        consumed: 2,
        steps: [
          { ...dmgSteps[0], bind: b },
          {
            do: 'if',
            condition: { compare: { boundCards: b }, is: 'gte', to: 1 },
            then: [markStep],
          },
        ],
      }
    }
    restoreState(state, snap)
  }

  // Pattern C: Impulse draw ("Exile the top [N] card(s) of your library. Until [end of turn / the end of your next turn], you may play [that card / them]." OR "You may play that card this turn.")
  if (nextSentence) {
    const impExile = /^exile the top (?:(two|three|four|\d+) cards|card) of your library\.$/i.exec(sentence)
    const impPlay = /^(?:until (end of turn|the end of your next turn), you may (play|cast) (?:that card|them|those cards)|you may (play|cast) (?:that card|them|those cards) (?:until (end of turn|the end of your next turn)|(this turn)))\.?$/i.exec(nextSentence)
    if (impExile && impPlay) {
      const amount = impExile[1] ? parseSmallInt(impExile[1], { min: 1, max: 10 }) : 1
      const durRaw = (impPlay[1] ?? impPlay[4] ?? impPlay[5]).toLocaleLowerCase('en')
      const verb = (impPlay[2] ?? impPlay[3]).toLocaleLowerCase('en')
      const duration = durRaw === 'end of turn' || durRaw === 'this turn' ? 'endOfCurrentTurn' : 'endOfNextTurn'
      const permission = verb === 'play' ? 'play' : 'castNonland'
      if (amount !== null) {
        return {
          handled: true,
          consumed: 2,
          steps: [{
            op: 'exileTopForPlay',
            library: 'you',
            permission,
            duration,
            forController: true,
            ...(amount > 1 ? { amount } : {}),
          }],
        }
      }
    }
  }

  // Pattern D: Dig / Look at top N cards ("Look at the top N cards of your library. ...")
  const digRes = tryParseDigSequence(sentences, idx, state)
  if (digRes) {
    return { handled: true, consumed: digRes.consumed, steps: digRes.steps }
  }

  // Pattern E: Hand reveal + choose + discard/exile ("Target opponent reveals their hand. ...")
  const handRes = tryParseHandDisruptionSequence(sentences, idx, state)
  if (handRes) {
    return { handled: true, consumed: handRes.consumed, steps: handRes.steps }
  }

  // Pattern F: Token / token-copy + "It gains haste until end of turn." / "Sacrifice/Exile it/them at the beginning of the next end step."
  if (nextSentence && /^(?:(?:it|that token) gains|they gain) haste until end of turn\.$/i.test(nextSentence)) {
    const snap = snapshotState(state)
    const tokSteps = parseSentence(sentence, state)
    if (tokSteps && tokSteps.length >= 1 && tokSteps.every((st) => st.op === 'createTokens' || st.op === 'createTokenCopy')) {
      const mapped = tokSteps.map((st) => st.op === 'createTokens'
        ? { ...st, hasteUntilEndOfTurn: true }
        : { ...st, temporaryKeywords: [...(st.temporaryKeywords ?? []), 'Haste'] })
      const third = sentences[idx + 2]
      if (third && /^(?:sacrifice|exile) (?:it|them|that token|those tokens) at the beginning of the next end step\.$/i.test(third)) {
        const flag = /^sacrifice\b/i.test(third) ? { sacrificeAtNextEndStep: true } : { exileAtNextEndStep: true }
        return { handled: true, consumed: 3, steps: mapped.map((st) => ({ ...st, ...flag })) }
      }
      return { handled: true, consumed: 2, steps: mapped }
    }
    restoreState(state, snap)
  }
  if (nextSentence && /^(?:sacrifice|exile) (?:it|them|that token|those tokens) at the beginning of the next end step\.$/i.test(nextSentence)) {
    const snap = snapshotState(state)
    const tokSteps = parseSentence(sentence, state)
    if (tokSteps && tokSteps.length >= 1 && tokSteps.every((st) => st.op === 'createTokens' || st.op === 'createTokenCopy')) {
      const flag = /^sacrifice\b/i.test(nextSentence) ? { sacrificeAtNextEndStep: true } : { exileAtNextEndStep: true }
      return { handled: true, consumed: 2, steps: tokSteps.map((st) => ({ ...st, ...flag })) }
    }
    restoreState(state, snap)
  }

  // Pattern G: Trailing "If you search your library this way, shuffle." after an optional search
  if (nextSentence && /^if you search your library this way, shuffle\.$/i.test(nextSentence)) {
    const snap = snapshotState(state)
    const rewritten = sentence.replace(/\.$/, ', then shuffle.')
    const searchSteps = parseSentence(rewritten, state)
    if (searchSteps && searchSteps.length > 0) {
      return { handled: true, consumed: 2, steps: searchSteps }
    }
    restoreState(state, snap)
  }

  // Pattern H: Counterspell + exile instead ("If that spell is countered this way, exile it instead of putting it into its owner's graveyard.")
  if (nextSentence && /^if that spell is countered this way, exile it instead of putting it into its owner's graveyard\.$/i.test(nextSentence)) {
    const snap = snapshotState(state)
    const ctrSteps = parseSentence(sentence, state)
    if (ctrSteps && ctrSteps.length === 1) {
      if (ctrSteps[0].op === 'counter') {
        return { handled: true, consumed: 2, steps: [{ ...ctrSteps[0], destination: 'exile' }] }
      }
      if (ctrSteps[0].do === 'payCost' && ctrSteps[0].else?.length === 1 && ctrSteps[0].else[0].op === 'counter') {
        return { handled: true, consumed: 2, steps: [{ ...ctrSteps[0], else: [{ ...ctrSteps[0].else[0], destination: 'exile' }] }] }
      }
    }
    restoreState(state, snap)
  }

  // Pattern I: Slow blink ("Exile <target>." + "Return (it|that card) to the battlefield [tapped] under (its owner's|your) control at the beginning of the next end step.")
  if (nextSentence) {
    const slowRet = /^return (?:it|that card) to the battlefield( tapped)? under (its owner's|your) control at the beginning of the next end step\.$/i.exec(nextSentence)
    if (slowRet) {
      const snap = snapshotState(state)
      const exSteps = parseSentence(sentence, state)
      if (exSteps && exSteps.length === 1 && exSteps[0].op === 'exilePermanent') {
        const underYourControl = /^your$/i.test(slowRet[2])
        return {
          handled: true,
          consumed: 2,
          steps: [{
            op: 'move',
            objects: exSteps[0].objects,
            to: 'exile',
            untilNextEndStep: true,
            ...(slowRet[1] ? { returnTapped: true } : {}),
            ...(underYourControl ? { returnUnderYourControl: true } : {}),
          }],
        }
      }
      restoreState(state, snap)
    }
  }

  // Pattern J: Eldrazi Spawn/Scion follow-up sentence (`It has "Sacrifice this token: Add {C}."` / `They have "..."`)
  if (/^(?:it has|they have) "Sacrifice this (?:token|creature): Add \{C\}\."$/i.test(sentence)
    && sentenceGroups.length > 0) {
    const prevStep = sentenceGroups.at(-1).steps.at(-1)
    const tokStep = prevStep?.op === 'createTokens'
      ? prevStep
      : (prevStep?.do === 'may' && prevStep.then?.at(-1)?.op === 'createTokens' ? prevStep.then.at(-1) : null)
    if (tokStep && /^Eldrazi (?:Spawn|Scion)$/.test(tokStep.token?.name ?? '')) {
      return { handled: true, consumed: 1 }
    }
  }

  // Pattern L: Flip a coin ("Flip a coin. If you win the flip, <A>. [If you lose the flip, <B>.]")
  if (/^flip a coin\.$/i.test(sentence) && nextSentence && /^if you (?:win|lose) the flip,\s+/i.test(nextSentence)) {
    const snap = snapshotState(state)
    const isWinFirst = /^if you win the flip,/i.test(nextSentence)
    const firstBody = nextSentence.replace(/^if you (?:win|lose) the flip,\s+/i, '').trim()
    const firstSteps = parseSentence(firstBody, state)
    if (firstSteps && firstSteps.length > 0) {
      const third = sentences[idx + 2]
      let secondSteps = null
      let consumed = 2
      if (third && (isWinFirst ? /^if you lose the flip,\s+/i : /^if you win the flip,\s+/i).test(third)) {
        const secondBody = third.replace(/^if you (?:win|lose) the flip,\s+/i, '').trim()
        secondSteps = parseSentence(secondBody, state)
        if (!secondSteps) { restoreState(state, snap); return { handled: false, abort: true } }
        consumed = 3
      }
      const fb = nextBind(state, 'flp')
      const winSteps = isWinFirst ? firstSteps : (secondSteps ?? [])
      const loseSteps = isWinFirst ? (secondSteps ?? []) : firstSteps
      return {
        handled: true,
        consumed,
        steps: [
          { op: 'flipCoin', bind: fb },
          {
            do: 'if',
            condition: { chosen: fb, value: 'won' },
            then: winSteps,
            ...(loseSteps.length > 0 ? { else: loseSteps } : {}),
          },
        ],
      }
    }
    restoreState(state, snap)
  }

  // Pattern M: Clash ("Clash with an opponent. If you win, <A>.")
  if (/^clash with an opponent\.$/i.test(sentence) && nextSentence && /^if you win,\s+/i.test(nextSentence)) {
    const snap = snapshotState(state)
    const winBody = nextSentence.replace(/^if you win,\s+/i, '').trim()
    const winSteps = parseSentence(winBody, state)
    if (winSteps && winSteps.length > 0) {
      const oppBind = nextBind(state, 'cop')
      const clBind = nextBind(state, 'clsh')
      const youPlace = nextBind(state, 'cpy')
      const oppPlace = nextBind(state, 'cpo')
      const topBottom = { values: [{ value: 'top', label: 'Top of the library' }, { value: 'bottom', label: 'Bottom of the library' }] }
      return {
        handled: true,
        consumed: 2,
        steps: [
          { do: 'choosePlayer', chooser: 'you', prompt: 'Clash with an opponent.', from: 'opponents', bind: oppBind },
          { op: 'clash', opponent: { binding: oppBind }, bind: clBind },
          { do: 'chooseOption', chooser: 'you', prompt: 'Clash: put your revealed card on the top or bottom of your library.', from: topBottom, bind: youPlace },
          { do: 'if', condition: { chosen: youPlace, value: 'bottom' }, then: [{ op: 'putTopOnBottom', player: 'you' }] },
          { do: 'chooseOption', chooser: { binding: oppBind }, prompt: 'Clash: put your revealed card on the top or bottom of your library.', from: topBottom, bind: oppPlace },
          { do: 'if', condition: { chosen: oppPlace, value: 'bottom' }, then: [{ op: 'putTopOnBottom', player: { binding: oppBind } }] },
          { do: 'if', condition: { chosen: clBind, value: 'won' }, then: winSteps },
        ],
      }
    }
    restoreState(state, snap)
  }

  // Pattern N: Conditional target-type follow-up ("If it's a(n) <filter>, <bonus>." — Defy Death, Rush the Room)
  const ifItsMatch = /^if (?:it's|that (?:creature|permanent|land|card) (?:is|was)) (?:a|an) ([^,]+),\s+(.+)\.$/i.exec(sentence)
  if (ifItsMatch && sentenceGroups.length > 0 && state.lastTarget?.kind === 'card' && !state.lastTarget.multi && state.lastTarget.field) {
    const typeFilter = parseObjectFilter(ifItsMatch[1].trim(), { allowCardWord: true })
    if (typeFilter && Object.keys(typeFilter).length > 0) {
      const snap = snapshotState(state)
      const bonusText = ifItsMatch[2].trim().replace(/\balso\s+/i, '')
      const bonusSteps = parseSentence(bonusText, state)
      if (bonusSteps && bonusSteps.length > 0 && state.targets.length === tStart) {
        sentenceGroups.at(-1).steps.push({
          do: 'if',
          condition: { cardAnywhere: { slot: state.lastTarget.field }, match: typeFilter },
          then: bonusSteps,
        })
        return { handled: true, consumed: 1 }
      }
      restoreState(state, snap)
    }
  }

  // Pattern K: Follow-up "It's still a land." / "They're still lands." after land animation, or "You may choose new targets for the copy." after copyStackObject/grantNextSpellCopy
  if (/^(?:it's still (?:a land|an artifact)|they're still (?:lands|artifacts))\.$/i.test(sentence)
    && sentenceGroups.length > 0 && sentenceGroups.at(-1).steps.at(-1)?.op === 'modify'
    && sentenceGroups.at(-1).steps.at(-1)?.addCardTypes?.includes('Creature')) {
    return { handled: true, consumed: 1 }
  }
  if (/^you may choose new targets for the copy\.$/i.test(sentence)
    && sentenceGroups.length > 0 && (sentenceGroups.at(-1).steps.at(-1)?.op === 'copyStackObject' || sentenceGroups.at(-1).steps.at(-1)?.op === 'grantNextSpellCopy')) {
    return { handled: true, consumed: 1 }
  }
  if (/^the flashback cost is equal to its mana cost\.$/i.test(sentence)
    && sentenceGroups.length > 0 && sentenceGroups.at(-1).steps.at(-1)?.op === 'grantFlashback') {
    return { handled: true, consumed: 1 }
  }

  return null
}
