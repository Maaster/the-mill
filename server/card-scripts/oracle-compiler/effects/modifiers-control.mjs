// Temporary P/T & keyword modifications, type/color/land-type overrides,
// animation, combat restrictions, detain, attach, permanent gain control,
// player casting restrictions, grant flashback, and "You may <cost>. If you do, <reward>." patterns.

import { COLOR_WORD_TO_LETTER, parsePlainManaCost, parseSmallInt } from '../mana.mjs'
import { normalizeSelfRef, parsePTMod, parseQuantity as parseQuantityExpr, parseStaticKeywordList } from '../statics.mjs'
import { parseObjectFilter } from '../filters.mjs'
import {
  SELF_NOUN_RE,
  nextBind,
  parseQuantity,
  resolveObjectNoun,
  resolvePlayerNoun,
  restoreState,
  snapshotState,
  withObjects,
} from './shared.mjs'

/**
 * Player casting restriction ("Your opponents / Defending player / Players can't cast [noncreature] spells this turn").
 */
export function tryParsePlayerCastRestrictionClause(s, state) {
  const cantCastTurn = /^(your opponents|each opponent|target player|target opponent|defending player|players|each player)\s+can't cast (?:(.+?)\s+)?spells this turn$/i.exec(s)
  if (cantCastTurn) {
    const who = cantCastTurn[1].toLocaleLowerCase('en')
    let players = null
    if (who === 'your opponents' || who === 'each opponent') players = 'opponents'
    else if (who === 'players' || who === 'each player') players = 'all'
    else {
      const p = resolvePlayerNoun(who, state)
      if (p) players = p.players
    }
    const spellKind = cantCastTurn[2]?.trim()
    const spells = !spellKind ? null
      : /^noncreature$/i.test(spellKind) ? { not: { types: ['Creature'] } }
      : parseObjectFilter(spellKind, { allowCardWord: true })
    if (players && (!spellKind || (spells && Object.keys(spells).length > 0))) {
      return [{ op: 'restrictPlayers', players, restriction: 'cantCastSpells', ...(spells ? { spells } : {}) }]
    }
  }
  return null
}

/**
 * Grant flashback until end of turn.
 */
export function tryParseGrantFlashbackClause(s, state) {
  const grantFb = /^(.+?)\s+gains flashback(?: ((?:\{[^}]+\})+))? until end of turn$/i.exec(s)
  if (grantFb) {
    const obj = resolveObjectNoun(grantFb[1], state)
    const manaCost = grantFb[2] ? parsePlainManaCost(grantFb[2]) : null
    if (obj && obj.zone === 'graveyard' && !obj.multi && obj.field && (!grantFb[2] || manaCost)) {
      return [{ op: 'grantFlashback', card: { slot: obj.field }, ...(manaCost ? { manaCost } : {}) }]
    }
  }
  return null
}

/**
 * P/T and/or keyword modification until EOT, become creature type/color/land type,
 * attack as though no defender, switch P/T, lose abilities, base P/T, double power.
 */
export function tryParseModifyUntilEotClause(s, state) {
  const ctx = state.ctx

  const modXPt = /^(.+?)\s+(?:gets?\s+([+-−](?:X|\d+))\/([+-−](?:X|\d+))(?:\s+and\s+gains?\s+(.+?))?|gains?\s+(.+?)\s+and\s+gets?\s+([+-−](?:X|\d+))\/([+-−](?:X|\d+)))\s+until end of turn$/i.exec(s)
  if (modXPt && (ctx.hasX || state.whereX)) {
    const pTok = modXPt[2] ?? modXPt[6]
    const tTok = modXPt[3] ?? modXPt[7]
    const kwTok = modXPt[4] ?? modXPt[5]
    if (pTok.includes('X') || tTok.includes('X')) {
      const obj = resolveObjectNoun(modXPt[1], state)
      const xExpr = state.whereX ? structuredClone(state.whereX) : { stackX: { max: 999 } }
      const parseXorInt = (tok) => {
        if (tok === '+X') return structuredClone(xExpr)
        if (tok === '-X' || tok === '−X') return { minus: [0, structuredClone(xExpr)] }
        const n = Number(tok.replace(/−/g, '-'))
        return Number.isSafeInteger(n) ? n : null
      }
      const p = parseXorInt(pTok)
      const t = parseXorInt(tTok)
      const kws = kwTok ? parseStaticKeywordList(kwTok) : null
      if (obj && p !== null && t !== null && (!kwTok || kws)) {
        return withObjects(state, obj, (objects) => [{
          op: 'modify',
          objects,
          duration: 'untilEndOfTurn',
          power: p,
          toughness: t,
          ...(kws ? { addKeywords: kws } : {}),
        }])
      }
    }
  }
  const modPtKw = /^(.+?)\s+(?:each\s+)?gets?\s+([+-−]\d+\/[+-−]\d+)(?:\s+and\s+(?:each\s+)?gains?\s+(.+?))?\s+until end of turn$/i.exec(s)
  if (modPtKw) {
    const obj = resolveObjectNoun(modPtKw[1], state)
    const pt = parsePTMod(modPtKw[2])
    const kws = modPtKw[3] ? parseStaticKeywordList(modPtKw[3]) : null
    if (obj && pt && (!modPtKw[3] || kws)) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        power: pt.power,
        toughness: pt.toughness,
        ...(kws ? { addKeywords: kws } : {}),
      }])
    }
  }
  const modKwOnly = /^(.+?)\s+(?:each\s+)?gains?\s+(.+?)\s+until end of turn$/i.exec(s)
  if (modKwOnly) {
    const obj = resolveObjectNoun(modKwOnly[1], state)
    const kws = parseStaticKeywordList(modKwOnly[2])
    if (obj && kws) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        addKeywords: kws,
        duration: 'untilEndOfTurn',
      }])
    }
  }
  const loseKwOnly = /^(.+?)\s+(?:each\s+)?loses?\s+(.+?)\s+until end of turn$/i.exec(s)
  if (loseKwOnly) {
    const obj = resolveObjectNoun(loseKwOnly[1], state)
    const kws = parseStaticKeywordList(loseKwOnly[2])
    if (obj && kws) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        removeKeywords: kws,
      }])
    }
  }
  // --- Become creature type / color / basic land type of your choice until end of turn ---
  const becomeCType = /^(.+?)\s+becomes? the creature type of your choice until end of turn$/i.exec(s)
  if (becomeCType) {
    const obj = resolveObjectNoun(becomeCType[1], state)
    if (obj && !obj.multi) {
      const b = nextBind(state, 'ctyp')
      return [
        { do: 'chooseName', chooser: 'you', nameKind: 'creatureType', bind: b, prompt: 'Choose a creature type.' },
        { op: 'modify', objects: obj.objRef, creatureTypeFrom: b, duration: 'untilEndOfTurn' },
      ]
    }
  }
  const becomeColor = /^(.+?)\s+becomes? the color of your choice until end of turn$/i.exec(s)
  if (becomeColor) {
    const obj = resolveObjectNoun(becomeColor[1], state)
    if (obj && !obj.multi) {
      const b = nextBind(state, 'cclr')
      const colorPairs = [['white', 'W'], ['blue', 'U'], ['black', 'B'], ['red', 'R'], ['green', 'G']]
      return [
        {
          do: 'chooseOption',
          chooser: 'you',
          bind: b,
          prompt: 'Choose a color.',
          from: { values: colorPairs.map(([word]) => ({ value: word, label: word[0].toUpperCase() + word.slice(1) })) },
        },
        ...colorPairs.map(([word, col]) => ({
          do: 'if',
          condition: { chosen: b, value: word },
          then: [{ op: 'modify', objects: obj.objRef, setColors: [col], duration: 'untilEndOfTurn' }],
        })),
      ]
    }
  }
  const becomeLandType = /^(.+?)\s+becomes? the basic land type of your choice until end of turn$/i.exec(s)
  if (becomeLandType) {
    const obj = resolveObjectNoun(becomeLandType[1], state)
    if (obj && !obj.multi) {
      const b = nextBind(state, 'bltp')
      const basics = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
      return [
        {
          do: 'chooseOption',
          chooser: 'you',
          bind: b,
          prompt: 'Choose a basic land type.',
          from: { values: basics.map((v) => ({ value: v, label: v })) },
        },
        ...basics.map((lt) => ({
          do: 'if',
          condition: { chosen: b, value: lt },
          then: [{ op: 'modify', objects: obj.objRef, setBasicLandSubtype: lt, duration: 'untilEndOfTurn' }],
        })),
      ]
    }
  }

  // --- Can attack this turn as though it didn't have defender ---
  const attackNoDef = /^(.+?)\s+can attack this turn as though it didn't have defender$/i.exec(s)
  if (attackNoDef) {
    const obj = resolveObjectNoun(attackNoDef[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        addKeywords: ["Can attack as though it didn't have defender"],
        duration: 'untilEndOfTurn',
      }])
    }
  }

  // --- Switch power and toughness / Lose all abilities / Base power and toughness until end of turn ---
  const switchPt = /^switch (.+?)'s power and toughness until end of turn$/i.exec(s)
  if (switchPt) {
    const obj = resolveObjectNoun(switchPt[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{ op: 'modify', objects, switchPowerToughness: true, duration: 'untilEndOfTurn' }])
    }
  }
  const loseAndBasePt = /^(.+?)\s+loses? all abilities and (?:has|have) base power and toughness (\d+|X)\/(\d+|X) until end of turn$/i.exec(s)
  if (loseAndBasePt) {
    const obj = resolveObjectNoun(loseAndBasePt[1], state)
    const bp = parseQuantity(loseAndBasePt[2], ctx, { state })
    const bt = parseQuantity(loseAndBasePt[3], ctx, { state })
    if (obj && bp !== null && bt !== null) {
      return withObjects(state, obj, (objects) => [{ op: 'modify', objects, loseAllAbilities: true, basePower: bp, baseToughness: bt, duration: 'untilEndOfTurn' }])
    }
  }
  const basePtOnly = /^(.+?)\s+(?:has|have) base power and toughness (\d+|X)\/(\d+|X) until end of turn$/i.exec(s)
  if (basePtOnly) {
    const obj = resolveObjectNoun(basePtOnly[1], state)
    const bp = parseQuantity(basePtOnly[2], ctx, { state })
    const bt = parseQuantity(basePtOnly[3], ctx, { state })
    if (obj && bp !== null && bt !== null) {
      return withObjects(state, obj, (objects) => [{ op: 'modify', objects, basePower: bp, baseToughness: bt, duration: 'untilEndOfTurn' }])
    }
  }
  const loseAllTurn = /^(.+?)\s+loses? all abilities until end of turn$/i.exec(s)
  if (loseAllTurn) {
    const obj = resolveObjectNoun(loseAllTurn[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{ op: 'modify', objects, loseAllAbilities: true, duration: 'untilEndOfTurn' }])
    }
  }

  // --- Double power until end of turn ("Double the power of target creature until end of turn" / "Double target creature's power until end of turn") ---
  const dblPow = /^double (?:the power of (.+)|(.+?)'s power) until end of turn$/i.exec(s)
  if (dblPow) {
    const obj = resolveObjectNoun((dblPow[1] ?? dblPow[2]).trim(), state)
    if (obj && !obj.multi && obj.field) {
      return [{ op: 'modify', objects: obj.objRef, power: { powerOf: { card: { slot: obj.field } } }, toughness: 0, duration: 'untilEndOfTurn' }]
    }
  }

  return null
}

/**
 * Scaling P/T pump until EOT, animate noncreature, lure, can't block / unblockable / must block,
 * detain, attach, and permanent gain control.
 */
export function tryParseScalingPumpAnimateAndControlClause(s, state) {
  // --- Scaling P/T pump until end of turn (supports BOTH "gets +N/+M for each Q until end of turn" AND "gets +N/+M until end of turn for each Q") ---
  const modForEach = /^(.+?)\s+(?:each\s+)?gets?\s+([+-−]\d+\/[+-−]\d+)(?:\s+for each\s+(.+?)(?:\s+and\s+(?:each\s+)?gains?\s+(.+?))?\s+until end of turn|\s+until end of turn\s+for each\s+(.+))$/i.exec(s)
  if (modForEach) {
    const obj = resolveObjectNoun(modForEach[1], state)
    const pt = parsePTMod(modForEach[2])
    const qtyRaw = (modForEach[3] ?? modForEach[5]).trim()
    const qty = parseQuantityExpr(qtyRaw)
    const kws = modForEach[4] ? parseStaticKeywordList(modForEach[4]) : null
    if (obj && pt && qty && (!modForEach[4] || kws)) {
      const scaleNum = (n) => {
        if (n === 0) return 0
        if (n === 1) return structuredClone(qty)
        if (n === -1) return { minus: [0, structuredClone(qty)] }
        if (n > 1) return { times: [n, structuredClone(qty)] }
        return { minus: [0, { times: [-n, structuredClone(qty)] }] }
      }
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        power: scaleNum(pt.power),
        toughness: scaleNum(pt.toughness),
        ...(kws ? { addKeywords: kws } : {}),
      }])
    }
  }
  // --- Animate noncreature into creature until end of turn ("<obj> becomes a P/T [color] [Subtype] creature [with <kws>] [that's still a land] until end of turn") ---
  const animateMatch = /^(.+?)\s+(?:becomes?|become)\s+(?:a\s+)?(\d+)\/(\d+)\s+(.+?)\s+creatures?(?:\s+with\s+(.+?))?(?:\s+that(?:'s still a land| are still lands))?\s+until end of turn$/i.exec(s)
  if (animateMatch) {
    const obj = resolveObjectNoun(animateMatch[1], state)
    const basePower = Number(animateMatch[2])
    const baseToughness = Number(animateMatch[3])
    const descTokens = animateMatch[4].trim().split(/\s+/)
    const colors = []
    let ti = 0
    while (ti < descTokens.length) {
      const w = descTokens[ti].toLocaleLowerCase('en')
      if (w === 'and') { ti += 1; continue }
      if (w === 'colorless') { ti += 1; break }
      if (COLOR_WORD_TO_LETTER[w]) {
        if (!colors.includes(COLOR_WORD_TO_LETTER[w])) colors.push(COLOR_WORD_TO_LETTER[w])
        ti += 1
        continue
      }
      break
    }
    const subtypes = descTokens.slice(ti).filter((t) => /^[A-Z][a-z]+$/.test(t))
    const kws = animateMatch[5] ? parseStaticKeywordList(animateMatch[5]) : null
    if (obj && ti + subtypes.length === descTokens.length && (!animateMatch[5] || kws)) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        addCardTypes: ['Creature'],
        ...(subtypes.length > 0 ? { addSubtypes: subtypes } : {}),
        ...(colors.length > 0 ? { setColors: colors } : {}),
        basePower,
        baseToughness,
        ...(kws ? { addKeywords: kws } : {}),
      }])
    }
  }
  const animatePlain = /^(.+?)\s+(?:becomes?|become)\s+(?:a\s+)?(\d+)\/(\d+)\s+creatures?(?:\s+with\s+(.+?))?(?:\s+that(?:'s still a land| are still lands))?\s+until end of turn$/i.exec(s)
  if (animatePlain) {
    const obj = resolveObjectNoun(animatePlain[1], state)
    const basePower = Number(animatePlain[2])
    const baseToughness = Number(animatePlain[3])
    const kws = animatePlain[4] ? parseStaticKeywordList(animatePlain[4]) : null
    if (obj && (!animatePlain[4] || kws)) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        addCardTypes: ['Creature'],
        basePower,
        baseToughness,
        ...(kws ? { addKeywords: kws } : {}),
      }])
    }
  }
  const lureTurn = /^all creatures able to block (.+?) this turn do so$/i.exec(s)
  if (lureTurn) {
    const obj = resolveObjectNoun(lureTurn[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        addKeywords: ['All creatures able to block it do so'],
      }])
    }
  }
  const cantBlockTurn = /^(.+?)\s+can't block this turn$/i.exec(s)
  if (cantBlockTurn) {
    const obj = resolveObjectNoun(cantBlockTurn[1], state)
    if (obj) {
      // Group "can't block this turn" (Falter, Hazardous Blast) is a rule effect (CR 611.2c) so creatures entering later also can't block!
      if (obj.kind === 'all' && obj.objRef?.all) {
        return [{
          op: 'modify',
          effect: {
            affected: obj.objRef.all,
            controllerSeatId: 'controller',
            layer: 'ability',
            operation: { type: 'addKeyword', keyword: "Can't block" },
            duration: 'untilEndOfTurn',
          },
        }]
      }
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        addKeywords: ["Can't block"],
      }])
    }
  }
  const unblockableExceptTurn = /^(.+?)\s+can't be blocked (?:this turn except|except) by (.+?)(?: this turn)?$/i.exec(s)
  if (unblockableExceptTurn && /this turn/i.test(s)) {
    const obj = resolveObjectNoun(unblockableExceptTurn[1], state)
    const allowed = parseObjectFilter(unblockableExceptTurn[2])
    if (obj && allowed && Object.keys(allowed).length > 0) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        blockerRestrictions: { blockerFilter: { not: allowed } },
      }])
    }
  }
  const unblockableByTurn = /^(.+?)\s+can't be blocked by (.+?) this turn$/i.exec(s)
  if (unblockableByTurn) {
    const obj = resolveObjectNoun(unblockableByTurn[1], state)
    const forbidden = parseObjectFilter(unblockableByTurn[2])
    if (obj && forbidden && Object.keys(forbidden).length > 0) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        blockerRestrictions: { blockerFilter: forbidden },
      }])
    }
  }
  const unblockableTurn = /^(.+?)\s+can't be blocked this turn$/i.exec(s)
  if (unblockableTurn) {
    const obj = resolveObjectNoun(unblockableTurn[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        duration: 'untilEndOfTurn',
        addKeywords: ["Can't be blocked"],
      }])
    }
  }
  const mustBlockTurn = /^(.+?)\s+blocks? this turn if able$/i.exec(s)
  if (mustBlockTurn) {
    const obj = resolveObjectNoun(mustBlockTurn[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{
        op: 'modify',
        objects,
        addKeywords: ['Blocks each combat if able'],
        duration: 'untilEndOfTurn',
      }])
    }
  }
  const detainMatch = /^detain (.+)$/i.exec(s)
  if (detainMatch) {
    const obj = resolveObjectNoun(detainMatch[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{ op: 'combatRequirement', objects, requirement: 'detain' }])
    }
  }
  const attachMatch = /^attach (.+?) to (.+)$/i.exec(s)
  if (attachMatch) {
    const eq = resolveObjectNoun(attachMatch[1], state)
    const dest = eq ? resolveObjectNoun(attachMatch[2], state) : null
    if (eq && dest && !eq.multi && !dest.multi) {
      return [{ op: 'attach', equipment: eq.objRef, to: dest.objRef }]
    }
  }
  const gainCtrlPerm = /^gain control of (target .+)$/i.exec(s)
  if (gainCtrlPerm && !/until end of turn$/i.test(s)) {
    const obj = resolveObjectNoun(gainCtrlPerm[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{ op: 'giveControl', objects, to: 'you' }])
    }
  }

  return null
}

/**
 * Multi-sentence "You may pay {M} / discard a card. If you do, <reward sentences>."
 */
export function tryParseOptionalCostIfYouDoMulti(costSentence, rewardSentences, state, { parseSentence, tryParseDigSequence }) {
  const snap = snapshotState(state)
  const rewardSteps = []
  for (let i = 0; i < rewardSentences.length; i += 1) {
    const dig = tryParseDigSequence(rewardSentences, i, state)
    if (dig) { rewardSteps.push(...dig.steps); i += dig.consumed - 1; continue }
    const next = rewardSentences[i + 1]
    if (next && /^(?:(?:it|that token) gains|they gain) haste until end of turn\.$/i.test(next)) {
      const tokSteps = parseSentence(rewardSentences[i], state)
      if (tokSteps && tokSteps.length >= 1 && tokSteps.every((st) => st.op === 'createTokens' || st.op === 'createTokenCopy')) {
        rewardSteps.push(...tokSteps.map((st) => st.op === 'createTokens'
          ? { ...st, hasteUntilEndOfTurn: true }
          : { ...st, temporaryKeywords: [...(st.temporaryKeywords ?? []), 'Haste'] }))
        i += 1
        continue
      }
    }
    const st = parseSentence(rewardSentences[i], state)
    if (!st || st.length === 0) { restoreState(state, snap); return null }
    rewardSteps.push(...st)
  }
  if (rewardSteps.length === 0) { restoreState(state, snap); return null }
  const s = normalizeSelfRef(costSentence, state.ctx).trim().replace(/\.$/, '')
  const payMana = /^you may pay ((?:\{[^}]+\})+)$/i.exec(s)
  if (payMana) {
    const mana = parsePlainManaCost(payMana[1])
    if (mana) {
      return [{
        do: 'payCost',
        payer: 'you',
        mana,
        prompt: `Pay ${payMana[1]}?`,
        payLabel: `Pay ${payMana[1]}`,
        declineLabel: 'Decline',
        then: rewardSteps,
      }]
    }
  }
  if (/^you may discard a card$/i.test(s)) {
    const b = nextBind(state, 'disc')
    return [{
      do: 'may',
      chooser: 'you',
      prompt: 'You may discard a card.',
      yesLabel: 'Discard a card',
      noLabel: 'Decline',
      then: [
        { op: 'discard', player: 'you', count: 1, bind: b },
        { do: 'if', condition: { compare: { boundCards: b }, is: 'gte', to: 1 }, then: rewardSteps },
      ],
    }]
  }
  restoreState(state, snap)
  return null
}

/**
 * Single-sentence "You may pay {E} / N life / {M} / draw / discard / sacrifice. If you do, <reward>."
 */
export function tryParseOptionalCostIfYouDo(costSentence, rewardText, state, { parseSentence }) {
  const s = normalizeSelfRef(costSentence, state.ctx).trim().replace(/\.$/, '')

  // "You may pay {E}{E}..." + "If you do, <reward>."
  const payEnergy = /^you may pay ((?:\{E\})+)$/i.exec(s)
  if (payEnergy) {
    const amount = (payEnergy[1].match(/\{E\}/g) ?? []).length
    if (amount >= 1 && amount <= 20) {
      const snap = snapshotState(state)
      const reward = parseSentence(rewardText, state)
      if (reward) {
        return [{
          do: 'if',
          condition: { compare: { energy: 'you' }, is: 'gte', to: amount },
          then: [{
            do: 'may',
            chooser: 'you',
            prompt: `Pay ${payEnergy[1]}?`,
            yesLabel: `Pay ${payEnergy[1]}`,
            noLabel: 'Decline',
            then: [
              { op: 'mark', mark: 'energyPaid', player: 'you', amount },
              ...reward,
            ],
          }],
        }]
      }
      restoreState(state, snap)
    }
  }

  // "You may pay N life." + "If you do, <reward>."
  const payLife = /^you may pay (\d+) life$/i.exec(s)
  if (payLife) {
    const amount = Number(payLife[1])
    if (amount >= 1 && amount <= 99) {
      const snap = snapshotState(state)
      const reward = parseSentence(rewardText, state)
      if (reward) {
        return [{
          do: 'if',
          condition: { compare: { payableLife: 'you' }, is: 'gte', to: amount },
          then: [{
            do: 'may',
            chooser: 'you',
            prompt: `Pay ${amount} life?`,
            yesLabel: `Pay ${amount} life`,
            noLabel: 'Decline',
            then: [
              { op: 'loseLife', players: 'you', amount, isPayment: true },
              ...reward,
            ],
          }],
        }]
      }
      restoreState(state, snap)
    }
  }

  // "You may pay {cost}." + "If you do, <reward>."
  const payMana = /^you may pay ((?:\{[^}]+\})+)$/i.exec(s)
  if (payMana) {
    const mana = parsePlainManaCost(payMana[1])
    if (mana) {
      const snap = snapshotState(state)
      const reward = parseSentence(rewardText, state)
      if (reward) {
        return [{
          do: 'payCost',
          payer: 'you',
          mana,
          prompt: `Pay ${payMana[1]}?`,
          payLabel: `Pay ${payMana[1]}`,
          declineLabel: 'Decline',
          then: reward,
        }]
      }
      restoreState(state, snap)
    }
  }

  // "You may draw a card / N cards." + "If you do, <reward>."
  const mayDraw = /^you may draw (a|one|two|three|\d+) cards?$/i.exec(s)
  if (mayDraw) {
    const amount = parseSmallInt(mayDraw[1], { min: 1, max: 10 })
    if (amount !== null) {
      const snap = snapshotState(state)
      const reward = parseSentence(rewardText, state)
      if (reward) {
        return [{
          do: 'may',
          chooser: 'you',
          prompt: `Draw ${mayDraw[1]} card${amount > 1 ? 's' : ''}?`,
          yesLabel: 'Draw',
          noLabel: 'Decline',
          then: [
            { op: 'draw', players: 'you', amount },
            ...reward,
          ],
        }]
      }
      restoreState(state, snap)
    }
  }

  // "You may discard a card." + "If you do, <reward>."
  if (/^you may discard a card$/i.test(s)) {
    const snap = snapshotState(state)
    const reward = parseSentence(rewardText, state)
    if (reward) {
      const b = nextBind(state, 'disc')
      if (state.ctx.isInstantOrSorcery && state.targets.length === 0) {
        return [{
          do: 'if',
          condition: { compare: { handSize: 'you' }, is: 'gte', to: 1 },
          then: [{
            do: 'may',
            chooser: 'you',
            prompt: 'You may discard a card.',
            yesLabel: 'Discard a card',
            noLabel: 'Decline',
            then: [
              { op: 'discard', player: 'you', count: 1, bind: b },
              { do: 'if', condition: { compare: { boundCards: b }, is: 'gte', to: 1 }, then: reward },
            ],
          }],
        }]
      }
      return [{
        do: 'if',
        condition: { compare: { handSize: 'you' }, is: 'gte', to: 1 },
        then: [
          { op: 'discard', player: 'you', count: 1, optional: true, bind: b, prompt: 'You may discard a card.' },
          { do: 'if', condition: { compare: { boundCards: b }, is: 'gte', to: 1 }, then: reward },
        ],
      }]
    }
    restoreState(state, snap)
  }

  // "You may sacrifice this creature / a <filter>." + "If you do, <reward>."
  if (state.ctx.isPermanent && new RegExp(`^you may sacrifice ${SELF_NOUN_RE}$`, 'i').test(s)) {
    const snap = snapshotState(state)
    const reward = parseSentence(rewardText, state)
    if (reward) {
      const b = nextBind(state, 'sac')
      return [{
        do: 'may',
        chooser: 'you',
        prompt: `You may sacrifice ${state.ctx.cardName}.`,
        yesLabel: 'Sacrifice',
        noLabel: 'Decline',
        then: [
          { op: 'sacrifice', objects: { source: true }, bind: b },
          { do: 'if', condition: { compare: { boundCards: b }, is: 'gte', to: 1 }, then: reward },
        ],
      }]
    }
    restoreState(state, snap)
  }

  // "You may sacrifice a/an/another <filter>." + "If you do, <reward>."
  const sacFilterOpt = /^you may sacrifice (?:a|an|another)\s+(.+)$/i.exec(s)
  if (sacFilterOpt) {
    const isAnother = /^you may sacrifice another /i.test(s)
    const filter = parseObjectFilter(sacFilterOpt[1])
    if (filter) {
      const snap = snapshotState(state)
      const reward = parseSentence(rewardText, state)
      if (reward) {
        const b = nextBind(state, 'sac')
        const fromFilter = { ...filter, controller: 'you', canBeSacrificed: true, ...(isAnother ? { another: true } : {}) }
        return [{
          do: 'if',
          condition: { exists: fromFilter },
          then: [
            {
              do: 'chooseObjects',
              chooser: 'you',
              bind: b,
              min: 0,
              max: 1,
              prompt: `You may sacrifice ${isAnother ? 'another' : 'a'} ${sacFilterOpt[1]}.`,
              from: fromFilter,
            },
            {
              do: 'if',
              condition: { compare: { boundCards: b }, is: 'gte', to: 1 },
              then: [
                { op: 'sacrifice', objects: { binding: b } },
                ...reward,
              ],
            },
          ],
        }]
      }
      restoreState(state, snap)
    }
  }

  return null
}
