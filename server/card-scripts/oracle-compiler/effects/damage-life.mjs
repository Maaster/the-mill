// Damage, life gain/loss, damage prevention, poison, mana addition,
// upkeep tax, and win/lose game effect clauses.

import { MANA_SYMBOL_TO_COLOR, parsePlainManaCost } from '../mana.mjs'
import { parseQuantity as parseQuantityExpr } from '../statics.mjs'
import { parseObjectFilter } from '../filters.mjs'
import {
  SELF_NOUN_RE,
  allocateTarget,
  nextBind,
  parseAmountWithForEach,
  parseQuantity,
  parseWhereXClause,
  resolveObjectNoun,
  resolvePlayerNoun,
  restoreState,
  snapshotState,
  withObjects,
} from './shared.mjs'

/**
 * Poison counters ("<player> gets N poison counter(s)").
 */
export function tryParsePoisonClause(s, state) {
  const ctx = state.ctx
  const poisonMatch = /^(.+?)\s+gets?\s+(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X)\s+poison counters?$/i.exec(s)
  if (poisonMatch) {
    const p = resolvePlayerNoun(poisonMatch[1], state)
    const amount = parseQuantity(poisonMatch[2], ctx, { state })
    if (p && amount !== null) return [{ op: 'addPoison', players: p.players, amount }]
  }
  return null
}

/**
 * Win / Lose the game.
 */
export function tryParseWinLoseClause(s, state) {
  if (/^you win the game$/i.test(s)) {
    return [{ op: 'endGame', result: 'win' }]
  }
  const loseGameMatch = /^(.+?)\s+loses? the game$/i.exec(s)
  if (loseGameMatch) {
    const p = resolvePlayerNoun(loseGameMatch[1], state)
    if (p && p.single) return [{ op: 'endGame', result: 'lose', player: p.players }]
  }
  return null
}

/**
 * Add mana (fixed, dynamic "Add {C} for each <Q>", or "Add an amount of {C} equal to <Q>").
 */
export function tryParseAddManaClause(s, state) {
  const addManaForEach = /^add \{([WUBRGC])\} for each (.+)$/i.exec(s)
  if (addManaForEach) {
    const color = MANA_SYMBOL_TO_COLOR[addManaForEach[1].toUpperCase()]
    const amount = parseQuantityExpr(addManaForEach[2], { state })
    if (color && amount) return [{ op: 'addMana', color, amount }]
  }
  const addManaEqual = /^add an amount of \{([WUBRGC])\} equal to (.+)$/i.exec(s)
  if (addManaEqual) {
    const color = MANA_SYMBOL_TO_COLOR[addManaEqual[1].toUpperCase()]
    const amount = parseWhereXClause(addManaEqual[2], state)
    if (color && amount) return [{ op: 'addMana', color, amount }]
  }
  const addManaEff = /^add\s+((?:\{[WUBRGC]\})+)$/i.exec(s)
  if (addManaEff) {
    const syms = [...addManaEff[1].matchAll(/\{([WUBRGC])\}/g)].map((m) => MANA_SYMBOL_TO_COLOR[m[1]])
    const counts = new Map()
    for (const c of syms) counts.set(c, (counts.get(c) ?? 0) + 1)
    if (counts.size >= 1) {
      return [...counts.entries()].map(([color, amount]) => ({ op: 'addMana', color, amount }))
    }
  }
  return null
}

/**
 * Upkeep / Triggered tax: "Sacrifice this permanent unless you pay {cost}".
 */
export function tryParseUpkeepTaxClause(s, state) {
  const ctx = state.ctx
  const sacUnlessMana = new RegExp(`^sacrifice (?:${SELF_NOUN_RE}|it) unless you pay ((?:\\{[^}]+\\})+)$`, 'i').exec(s)
  if (sacUnlessMana && ctx.isPermanent) {
    const mana = parsePlainManaCost(sacUnlessMana[1])
    if (mana) {
      return [{
        do: 'payCost',
        payer: 'you',
        mana,
        prompt: `Pay ${sacUnlessMana[1]} to keep ${ctx.cardName}?`,
        payLabel: `Pay ${sacUnlessMana[1]}`,
        declineLabel: 'Sacrifice',
        then: [],
        else: [{ op: 'sacrifice', objects: { source: true } }],
      }]
    }
  }
  return null
}

/**
 * Gain / Lose life and Deal damage / Bite / Fight clauses.
 */
export function tryParseLifeAndDamageClause(s, state) {
  const ctx = state.ctx

  // --- Gain / Lose life ---
  if (/^you gain that much life$/i.test(s) && ctx.eventDamageAmount) {
    state.slotFields.amount = 'eventDamageAmount'
    return [{ op: 'gainLife', players: 'you', amount: { slot: 'amount', else: 0 } }]
  }
  const loseThatMuchLife = /^(.+?)\s+loses? that much life$/i.exec(s)
  if (loseThatMuchLife && (ctx.eventLifeGained || ctx.eventDamageAmount)) {
    const p = resolvePlayerNoun(loseThatMuchLife[1], state)
    if (p) {
      if (ctx.eventLifeGained) {
        state.bindings.gained = 'eventLifeGained'
        return [{ op: 'loseLife', players: p.players, amount: { boundNumber: 'gained' } }]
      }
      state.slotFields.amount = 'eventDamageAmount'
      return [{ op: 'loseLife', players: p.players, amount: { slot: 'amount', else: 0 } }]
    }
  }
  const lifeSimple = /^(?:(you|target player|target opponent|each opponent|each player|that player|defending player|enchanted player)\s+)?(gain|gains|lose|loses)\s+(\d+|X)\s+life(?:\s+for each\s+(.+))?$/i.exec(s)
  if (lifeSimple) {
    const whoRaw = lifeSimple[1] ?? 'you'
    const p = resolvePlayerNoun(whoRaw, state)
    const isGain = lifeSimple[2].toLocaleLowerCase('en').startsWith('gain')
    const amount = parseAmountWithForEach(lifeSimple[3], lifeSimple[4], ctx, state)
    if (p && amount !== null) {
      return [{ op: isGain ? 'gainLife' : 'loseLife', players: p.players, amount }]
    }
  }
  const lifeEqual = /^(?:(you|target player|target opponent|each opponent|each player|that player|its controller|that creature's controller|that permanent's controller)\s+)?(gain|gains|lose|loses)\s+life equal to\s+(.+)$/i.exec(s)
  if (lifeEqual) {
    const whoRaw = lifeEqual[1] ?? 'you'
    const p = resolvePlayerNoun(whoRaw, state)
    const isGain = lifeEqual[2].toLocaleLowerCase('en').startsWith('gain')
    const qtyRaw = lifeEqual[3].trim()
    let amount = parseWhereXClause(qtyRaw, state)
    if (!amount) {
      const ptOfTarget = /^(.+?)'s (power|toughness|mana value)$/i.exec(qtyRaw)
      if (ptOfTarget) {
        const obj = resolveObjectNoun(ptOfTarget[1], state)
        if (obj && !obj.multi && obj.field) {
          const stat = ptOfTarget[2].toLocaleLowerCase('en')
          amount = stat === 'power'
            ? { powerOf: { card: { slot: obj.field } } }
            : stat === 'toughness'
              ? { toughnessOf: { card: { slot: obj.field } } }
              : { manaValueOf: { slot: obj.field } }
        }
      }
    }
    if (p && amount !== null) {
      return [{ op: isGain ? 'gainLife' : 'loseLife', players: p.players, amount }]
    }
  }

  // --- Deal damage ---
  // Divided damage: "<source> deals N damage divided as you choose among any number of targets / up to N targets / one, two, or three targets"
  const divDmg = new RegExp(
    `^(?:${SELF_NOUN_RE}|it)\\s+deals\\s+(\\d+)\\s+damage divided as you choose among (?:any number of|up to (?:two|three|four|five|\\d+)|one or two|one, two, or three) (targets|target creatures|target creatures and/or planeswalkers)$`,
    'i'
  ).exec(s)
  if (divDmg && state.cardSlotsUsed === 0 && state.seatSlotsUsed === 0) {
    const total = Number(divDmg[1])
    const kindRaw = divDmg[2].toLocaleLowerCase('en')
    if (total >= 2 && total <= 10) {
      if (kindRaw === 'targets') {
        state.cardSlotsUsed += 1
        state.seatSlotsUsed += 1
        state.targets.push({
          cardId: 'targetCard',
          seatId: 'targetSeat',
          requirePermanent: true,
          requireAnyDamageTarget: true,
          minTargets: 1,
          maxTargets: total,
          divideAmount: total,
        })
        state.slotFields.targetCardId = 'targetCard'
        state.slotFields.targetSeatId = 'targetSeat'
        return [{ op: 'dealDamage', amount: { slot: 'dividedAmount', else: 0 }, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }]
      }
      if (kindRaw === 'target creatures') {
        state.cardSlotsUsed += 1
        state.targets.push({
          cardId: 'targetCard',
          requireCreature: true,
          minTargets: 1,
          maxTargets: total,
          divideAmount: total,
        })
        state.slotFields.targetCardId = 'targetCard'
        return [{ op: 'dealDamage', amount: { slot: 'dividedAmount', else: 0 }, targetCardId: { slot: 'targetCardId' } }]
      }
      if (kindRaw === 'target creatures and/or planeswalkers') {
        state.cardSlotsUsed += 1
        state.targets.push({
          cardId: 'targetCard',
          requirePermanent: true,
          requireCreatureOrPlaneswalker: true,
          minTargets: 1,
          maxTargets: total,
          divideAmount: total,
        })
        state.slotFields.targetCardId = 'targetCard'
        return [{ op: 'dealDamage', amount: { slot: 'dividedAmount', else: 0 }, targetCardId: { slot: 'targetCardId' } }]
      }
    }
  }
  // Dual damage: "<source> deals N damage to <recip1> and M damage to <recip2>"
  const dualDmgMatch = new RegExp(
    `^(?:${SELF_NOUN_RE}|it)\\s+deals\\s+(\\d+|X)\\s+damage\\s+to\\s+(.+?)\\s+and\\s+(\\d+|X)\\s+damage\\s+to\\s+(.+)$`,
    'i'
  ).exec(s)
  if (dualDmgMatch) {
    const snap = snapshotState(state)
    const a1 = parseQuantity(dualDmgMatch[1], ctx, { state })
    const a2 = parseQuantity(dualDmgMatch[3], ctx, { state })
    if (a1 !== null && a2 !== null) {
      const steps1 = emitDamageToRecipient(dualDmgMatch[2].trim(), a1, state)
      const steps2 = steps1 ? emitDamageToRecipient(dualDmgMatch[4].trim(), a2, state) : null
      if (steps1 && steps2) return [...steps1, ...steps2]
    }
    restoreState(state, snap)
  }
  // "<source> deals damage equal to <qty> to <recipient>" AND "<source> deals damage to <recipient> equal to <qty>"
  const dmgEqual = new RegExp(`^(?:${SELF_NOUN_RE}|it)\\s+deals damage equal to (.+?) to (.+)$`, 'i').exec(s)
  if (dmgEqual && !(ctx.defaultPronounEventCard && /^its power$/i.test(dmgEqual[1].trim()))) {
    const qty = parseWhereXClause(dmgEqual[1], state)
    if (qty) {
      const snap = snapshotState(state)
      const steps = emitDamageToRecipient(dmgEqual[2].trim(), qty, state)
      if (steps) return steps
      restoreState(state, snap)
    }
  }
  const dmgToEqual = new RegExp(`^(?:${SELF_NOUN_RE}|it)\\s+deals damage to (.+?) equal to (.+)$`, 'i').exec(s)
  if (dmgToEqual) {
    const qty = parseWhereXClause(dmgToEqual[2], state)
    if (qty) {
      const snap = snapshotState(state)
      const steps = emitDamageToRecipient(dmgToEqual[1].trim(), qty, state)
      if (steps) return steps
      restoreState(state, snap)
    }
  }
  // "<source> deals N/X damage to <recipient> [for each <filter>]."
  const dmgMatch = new RegExp(
    `^(?:${SELF_NOUN_RE}|it)\\s+deals\\s+(\\d+|X|(?:this creature's|its) power)\\s+damage\\s+to\\s+(.+?)(?:\\s+for each\\s+(.+))?$`,
    'i'
  ).exec(s)
  if (dmgMatch) {
    const amount = parseAmountWithForEach(dmgMatch[1], dmgMatch[3], ctx, state)
    const recipRaw = dmgMatch[2].trim()
    if (amount !== null) {
      const steps = emitDamageToRecipient(recipRaw, amount, state)
      if (steps) return steps
    }
  }
  // "Target creature deals damage to itself equal to its power"
  const selfBite = /^(.+?)\s+deals damage to itself equal to its power$/i.exec(s)
  if (selfBite) {
    const tgtObj = resolveObjectNoun(selfBite[1], state)
    if (tgtObj && !tgtObj.multi && tgtObj.field) {
      return [{
        op: 'dealDamage',
        amount: { powerOf: { card: { slot: tgtObj.field } } },
        sourceCardId: { slot: tgtObj.field },
        targetCardId: { slot: tgtObj.field },
      }]
    }
  }
  // "Target creature you control deals damage equal to its power to target creature an opponent controls" (bite)
  // Also handles trigger event-card damage ("Whenever a creature enters/dies, it deals damage equal to its power to any target / target player or planeswalker")!
  const biteMatch = /^(.+?)\s+deals damage equal to its power to\s+(.+)$/i.exec(s)
  if (biteMatch) {
    const srcObj = resolveObjectNoun(biteMatch[1], state)
    const recipRaw = biteMatch[2].trim()
    const recipLower = recipRaw.toLocaleLowerCase('en')
    if (srcObj && !srcObj.multi) {
      if (srcObj.objRef?.card?.slot === 'eventCardId' && (recipLower === 'any target' || recipLower === 'target player or planeswalker' || recipLower === 'target opponent or planeswalker')) {
        const t = allocateTarget(state, recipRaw)
        if (t && t.kind === 'anyDamage') {
          state.bindings.evSrc = 'eventCard'
          return [{
            op: 'dealDamage',
            amount: { powerOf: { card: { slot: 'eventCardId' } } },
            sourceCardId: { binding: 'evSrc' },
            targetCardId: { slot: t.cardField },
            targetSeatId: { slot: t.seatField },
          }]
        }
      }
      const tgtObj = resolveObjectNoun(recipRaw, state)
      if (tgtObj && !tgtObj.multi && tgtObj.field) {
        if (srcObj.objRef.source) {
          return [{
            op: 'dealDamage',
            amount: { powerOfSource: { lookup: 'battlefieldOrSnapshot' } },
            targetCardId: { slot: tgtObj.field },
          }]
        }
        if (srcObj.objRef.card) {
          return [{
            op: 'dealDamage',
            amount: { powerOf: { card: srcObj.objRef.card } },
            sourceCardId: srcObj.objRef.card,
            targetCardId: { slot: tgtObj.field },
          }]
        }
      }
    }
  }
  // "<first> fights <second>"
  const fightMatch = /^(.+?)\s+fights\s+(.+)$/i.exec(s)
  if (fightMatch) {
    const first = resolveObjectNoun(fightMatch[1], state)
    const second = resolveObjectNoun(fightMatch[2], state)
    if (first && second && !first.multi && !second.multi) {
      let firstId = first.objRef.card
      if (first.objRef.source) {
        state.slotFields.sourceCardId = 'sourceCard'
        firstId = { slot: 'sourceCardId' }
      }
      const secondId = second.objRef.source ? undefined : second.objRef.card
      if (firstId && secondId) {
        return [{ op: 'fight', first: firstId, second: secondId }]
      }
    }
  }

  return null
}

/**
 * Prevent combat damage / Prevent all damage to target / Prevent next N damage (mid-precedence).
 */
export function tryParsePreventDamageMidClause(s, state) {
  const ctx = state.ctx
  if (/^prevent all combat damage that would be dealt this turn$/i.test(s)) {
    return [{ op: 'preventDamageThisTurn', combatOnly: true }]
  }
  if (/^prevent all damage that would be dealt this turn$/i.test(s)) {
    return [{ op: 'preventDamageThisTurn' }]
  }
  const prevAllToObj = /^prevent all (combat )?damage that would be dealt to (.+?) this turn$/i.exec(s)
  if (prevAllToObj) {
    const obj = resolveObjectNoun(prevAllToObj[2].trim(), state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{ op: 'preventAllDamage', objects, dealtTo: true, ...(prevAllToObj[1] ? { combatOnly: true } : {}) }])
    }
  }
  const prevNextDmg = /^prevent the next (\d+|X) damage that would be dealt to (.+?) this turn$/i.exec(s)
  if (prevNextDmg) {
    const amount = parseQuantity(prevNextDmg[1], ctx, { state })
    const rawRecip = prevNextDmg[2].trim()
    if (amount !== null) {
      if (/^any target$/i.test(rawRecip)) {
        const t = allocateTarget(state, rawRecip)
        if (t) return [{ op: 'preventDamage', targetCardId: { slot: t.cardField }, targetSeatId: { slot: t.seatField }, amount }]
      }
      const p = resolvePlayerNoun(rawRecip, state)
      if (p) return [{ op: 'preventDamage', players: p.players, amount }]
      const obj = resolveObjectNoun(rawRecip, state)
      if (obj) return withObjects(state, obj, (objects) => [{ op: 'preventDamage', objects, amount }])
    }
  }
  return null
}

/**
 * Tail damage-prevention clauses ("prevent all combat damage that would be dealt to and dealt by ...").
 */
export function tryParsePreventDamageTailClause(s, state) {
  const ctx = state.ctx
  const prevNext = /^prevent the next (\d+|X) damage that would be dealt to (.+?) this turn$/i.exec(s)
  if (prevNext) {
    const amount = parseQuantity(prevNext[1], ctx)
    const recipRaw = prevNext[2].trim()
    if (amount !== null) {
      if (recipRaw.toLocaleLowerCase('en') === 'any target') {
        const t = allocateTarget(state, 'any target')
        if (t) {
          return [{
            op: 'preventDamage',
            amount,
            targetCardId: { slot: t.cardField },
            targetSeatId: { slot: t.seatField },
          }]
        }
      }
      if (recipRaw.toLocaleLowerCase('en') === 'you') {
        return [{ op: 'preventDamage', amount, players: 'you' }]
      }
      const obj = resolveObjectNoun(recipRaw, state)
      if (obj) return withObjects(state, obj, (objects) => [{ op: 'preventDamage', amount, objects }])
      const p = resolvePlayerNoun(recipRaw, state)
      if (p) return [{ op: 'preventDamage', amount, players: p.players }]
    }
  }
  if (/^prevent all combat damage that would be dealt this turn$/i.test(s)) {
    return [{ op: 'preventDamageThisTurn', combatOnly: true }]
  }
  const prevAllCombatObj = /^prevent all combat damage that would be dealt to and dealt by (.+?) this turn$/i.exec(s)
  if (prevAllCombatObj) {
    const obj = resolveObjectNoun(prevAllCombatObj[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{ op: 'preventAllDamage', objects, dealtBy: true, dealtTo: true, combatOnly: true }])
    }
  }
  return null
}

export function emitDamageToRecipient(recipRaw, amount, state) {
  const lower = recipRaw.toLocaleLowerCase('en')

  if (lower === 'any target' || lower === 'target player or planeswalker' || lower === 'target opponent or planeswalker') {
    const t = allocateTarget(state, recipRaw)
    if (!t) return null
    return [{
      op: 'dealDamage',
      amount,
      targetCardId: { slot: t.cardField },
      targetSeatId: { slot: t.seatField },
    }]
  }

  // "each <filter> and each player" / "each <filter> and each opponent" (Earthquake, Blockbuster, etc.)
  const eachObjAndPlayers = /^each (.+?) and each (player|opponent)$/i.exec(recipRaw)
  if (eachObjAndPlayers) {
    const f = parseObjectFilter(eachObjAndPlayers[1])
    if (f && Object.keys(f).length > 0) {
      const players = eachObjAndPlayers[2].toLocaleLowerCase('en') === 'player' ? 'all' : 'opponents'
      const pBind = nextBind(state, 'dp')
      return [
        { op: 'dealDamage', amount, objects: { all: f } },
        { do: 'forEach', players, bind: pBind, body: [{ op: 'dealDamage', amount, targetSeatId: { binding: pBind } }] },
      ]
    }
  }

  // "target player" / "target opponent" / "each opponent" / "each player" / "you" / "that player"
  const p = resolvePlayerNoun(recipRaw, state)
  if (p) {
    if (p.single && p.players?.seat) {
      return [{ op: 'dealDamage', amount, targetSeatId: p.players.seat }]
    }
    const pBind = nextBind(state, 'dp')
    return [{
      do: 'forEach',
      players: p.players,
      bind: pBind,
      body: [{ op: 'dealDamage', amount, targetSeatId: { binding: pBind } }],
    }]
  }

  // Battlefield permanent target or "each <filter>"
  const obj = resolveObjectNoun(recipRaw, state)
  if (obj) {
    if (obj.kind === 'card' && !obj.multi && obj.field) {
      return [{ op: 'dealDamage', amount, targetCardId: { slot: obj.field } }]
    }
    return withObjects(state, obj, (objects) => [{ op: 'dealDamage', amount, objects }])
  }

  return null
}
