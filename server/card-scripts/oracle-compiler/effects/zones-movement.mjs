// Zone-movement, destruction, exile, blink, sacrifice, bounce, library tuck,
// tap/untap/prevent-untap, counterspell/copy-spell, regenerate, goad, and transform clauses.

import { parsePlainManaCost, parseSmallInt } from '../mana.mjs'
import { parseQuantity as parseQuantityExpr } from '../statics.mjs'
import { parseObjectFilter } from '../filters.mjs'
import {
  SELF_NOUN_RE,
  allocateTarget,
  nextBind,
  parseQuantity,
  resolveObjectNoun,
  resolvePlayerNoun,
  withObjects,
} from './shared.mjs'

/**
 * Put a card from hand onto the battlefield, and Tap or untap (handled before generic "You may ...").
 */
export function tryParseHandToBfAndTapOrUntapClause(s, state) {
  // --- Put a <filter> card from your hand onto the battlefield [tapped] ---
  // Note: `chooseOption` already offers a Decline button, so match both "You may put ..." and "Put ..." directly!
  const fromHandMatch = /^(?:you may )?put (?:a|an) (.+?) card from your hand onto the battlefield( tapped)?$/i.exec(s)
  if (fromHandMatch) {
    const filter = parseObjectFilter(fromHandMatch[1], { allowCardWord: true })
    if (filter && Object.keys(filter).length > 0) {
      const b = nextBind(state, 'hc')
      return [
        {
          do: 'chooseOption',
          chooser: 'you',
          bind: b,
          prompt: `Choose a ${fromHandMatch[1]} card from your hand to put onto the battlefield.`,
          from: { cards: { player: 'you', zones: [{ zone: 'hand', where: filter, label: 'Put', labelSuffix: 'onto the battlefield' }], decline: 'Decline' } },
        },
        {
          do: 'if',
          condition: { bound: b },
          then: [{ op: 'putHandPermanent', player: 'you', cardFrom: b, ...(fromHandMatch[2] ? { tapped: true } : {}) }],
        },
      ]
    }
  }

  // --- Tap or untap (handled BEFORE generic "You may ..." so "You may tap or untap" emits 3-option chooseMode!) ---
  const tapOrUntapLead = /^(you may )?tap or untap (.+)$/i.exec(s)
  if (tapOrUntapLead) {
    const optional = Boolean(tapOrUntapLead[1])
    const obj = resolveObjectNoun(tapOrUntapLead[2], state)
    if (obj && !obj.multi) {
      return [{
        do: 'chooseMode',
        chooser: 'you',
        min: 1,
        max: 1,
        prompt: optional ? 'Tap or untap that permanent?' : 'Tap or untap that permanent.',
        modes: [
          { label: 'Tap', program: [{ op: 'tap', objects: obj.objRef }] },
          { label: 'Untap', program: [{ op: 'untap', objects: obj.objRef }] },
          ...(optional ? [{ label: 'Neither', program: [] }] : []),
        ],
      }]
    }
  }

  return null
}

/**
 * Destroy, Exile, Blink, Sacrifice, Return from graveyard / Bounce, Put on top/bottom of library.
 */
export function tryParseDestroyExileSacrificeReturnClause(s, state) {
  const ctx = state.ctx

  const destroyMatch = /^destroy (.+?)(?:\.\s*(?:it|they) can't be regenerated)?$/i.exec(s)
  if (destroyMatch) {
    const cantRegen = /can't be regenerated$/i.test(s)
    const obj = resolveObjectNoun(destroyMatch[1], state)
    if (obj) {
      return withObjects(state, obj, (objects) => [{ op: 'destroy', objects, ...(cantRegen ? { cantBeRegenerated: true } : {}) }])
    }
  }
  if (/^(?:it|they) can't be regenerated$/i.test(s)) {
    // Handled as modifier when combined; standalone sentence rejected unless paired
    return null
  }
  const exileUntil = new RegExp(`^exile (.+?) until ${SELF_NOUN_RE} leaves the battlefield$`, 'i').exec(s)
  if (exileUntil && ctx.isPermanent) {
    const obj = resolveObjectNoun(exileUntil[1], state)
    if (obj && !obj.multi && obj.field) {
      return [{ op: 'exileUntilSourceLeaves', card: { slot: obj.field }, anyPermanent: true }]
    }
  }
  const blinkTransformed = new RegExp(`^exile (?:this saga|${SELF_NOUN_RE}), then return it to the battlefield transformed under (its owner's|your) control$`, 'i').exec(s)
  if (blinkTransformed && ctx.isPermanent) {
    const underOwner = /its owner's$/i.test(blinkTransformed[1])
    return [{ op: 'blink', objects: { source: true }, ...(underOwner ? { underOwner: true } : {}), transformed: true }]
  }
  const blinkMatch = /^exile (.+?), then return (?:it|that card) to the battlefield( tapped)? under (?:its owner's|your) control$/i.exec(s)
  if (blinkMatch) {
    const obj = resolveObjectNoun(blinkMatch[1], state)
    const underOwner = /its owner's control$/i.test(s)
    if (obj) {
      return withObjects(state, obj, (objects) => [{
        op: 'blink',
        objects,
        ...(underOwner ? { underOwner: true } : {}),
        ...(blinkMatch[2] ? { tapped: true } : {}),
      }])
    }
  }
  const exileMatch = /^exile (.+)$/i.exec(s)
  if (exileMatch) {
    const raw = exileMatch[1].trim()
    if (ctx.isInstantOrSorcery && new RegExp(`^${SELF_NOUN_RE}$`, 'i').test(raw)) {
      return [{ op: 'moveResolvingSpell', to: 'exile' }]
    }
    const obj = resolveObjectNoun(raw, state)
    if (obj) {
      if (ctx.inGraveyardTrigger && !obj.multi) {
        if (obj.objRef?.source) return [{ op: 'exileGraveyardCard', source: true }]
        if (obj.objRef?.card?.slot === 'eventCardId') return [{ op: 'exileGraveyardCard', card: { slot: 'eventCardId' } }]
      }
      if (obj.zone === 'graveyard' && obj.multi) {
        const eb = nextBind(state, 'exg')
        return [{
          do: 'forEach',
          cardIds: { slot: 'targetCardIds' },
          bind: eb,
          body: [{ op: 'exileGraveyardCard', cardFrom: eb }],
        }]
      }
      if (obj.zone === 'graveyard' && !obj.multi && obj.field) {
        return [{ op: 'exileGraveyardCard', card: { slot: obj.field } }]
      }
      if (obj.zone !== 'graveyard') {
        return withObjects(state, obj, (objects) => [{ op: 'exilePermanent', objects }])
      }
    }
  }
  if (ctx.isInstantOrSorcery && new RegExp(`^shuffle ${SELF_NOUN_RE} into its owner's library$`, 'i').test(s)) {
    return [{ op: 'moveResolvingSpell', to: 'libraryShuffled' }]
  }
  if (ctx.isInstantOrSorcery && new RegExp(`^put ${SELF_NOUN_RE} on the bottom of its owner's library$`, 'i').test(s)) {
    return [{ op: 'moveResolvingSpell', to: 'libraryBottom' }]
  }

  // Sacrifice self / player sacrifices a <filter> [of their choice]
  const sacSelf = new RegExp(`^sacrifice (?:${SELF_NOUN_RE}|it)$`, 'i').exec(s)
  if (sacSelf && ctx.isPermanent) {
    return [{ op: 'sacrifice', objects: { source: true } }]
  }
  const sacBare = /^sacrifice (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X)\s+(.+)$/i.exec(s)
  if (sacBare) {
    const count = parseQuantity(sacBare[1], ctx, { state })
    const filter = parseObjectFilter(sacBare[2])
    if (count !== null && filter) {
      const b = nextBind(state, 'sac')
      return [
        {
          do: 'chooseObjects',
          chooser: 'you',
          bind: b,
          count,
          prompt: `Sacrifice ${sacBare[1]} ${sacBare[2]}.`,
          from: { ...filter, controller: 'you', canBeSacrificed: true },
        },
        { op: 'sacrifice', objects: { binding: b } },
      ]
    }
  }
  const sacPlayer = /^(.+?)\s+sacrifices?\s+(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+|X)\s+(.+?)(?:\s+of (?:their|his or her) choice)?$/i.exec(s)
  if (sacPlayer) {
    const p = resolvePlayerNoun(sacPlayer[1], state)
    const count = parseQuantity(sacPlayer[2], ctx, { state })
    const filter = parseObjectFilter(sacPlayer[3])
    if (p && count !== null && filter) {
      const b = nextBind(state, 'sac')
      if (p.single) {
        return [
          {
            do: 'chooseObjects',
            chooser: p.players,
            bind: b,
            count,
            prompt: `Sacrifice ${sacPlayer[2]} ${sacPlayer[3]}.`,
            from: { ...filter, controller: p.players, canBeSacrificed: true },
          },
          { op: 'sacrifice', objects: { binding: b } },
        ]
      }
      const pBind = nextBind(state, 'sp')
      return [{
        do: 'forEach',
        players: p.players,
        bind: pBind,
        body: [
          {
            do: 'chooseObjects',
            chooser: { binding: pBind },
            bind: b,
            count,
            prompt: `Sacrifice ${sacPlayer[2]} ${sacPlayer[3]}.`,
            from: { ...filter, controller: { binding: pBind }, canBeSacrificed: true },
          },
          { op: 'sacrifice', objects: { binding: b } },
        ],
      }]
    }
  }

  // Return all matching cards from your graveyard to hand / battlefield (Dusk // Dawn, Praetor's Counsel, Angel of Glory's Rise)
  const returnAllGy = /^return all(?: (.+?))? cards?(?:\s+(with\s+.+?))? from your graveyard to (your hand|the battlefield(?: tapped)?)$/i.exec(s)
  if (returnAllGy) {
    const filterRaw = `${returnAllGy[1] ?? ''}${returnAllGy[2] ? ` ${returnAllGy[2]}` : ''}`.trim()
    const filter = filterRaw ? parseObjectFilter(filterRaw, { allowCardWord: true, xExpr: state.whereX }) : {}
    if (filter) {
      const destRaw = returnAllGy[3].toLocaleLowerCase('en')
      const toBf = destRaw.startsWith('the battlefield')
      const tapped = destRaw.includes('tapped')
      const bAll = nextBind(state, 'gya')
      const bEach = nextBind(state, 'gye')
      return [
        {
          do: 'chooseObjects',
          chooser: 'you',
          all: true,
          bind: bAll,
          prompt: `All matching cards in your graveyard.`,
          from: { cards: { player: 'you', zones: [{ zone: 'graveyard', ...(Object.keys(filter).length > 0 ? { where: filter } : {}) }] } },
        },
        {
          do: 'forEach',
          entries: bAll,
          bind: bEach,
          body: [
            toBf
              ? { op: 'returnPermanentFromGraveyard', cardFrom: bEach, ...(tapped ? { tapped: true } : {}) }
              : { op: 'moveChosenGraveyardCard', cardFrom: bEach, to: 'hand' },
          ],
        },
      ]
    }
  }

  // Return to hand / battlefield from graveyard / battlefield bounce
  const returnGyHandSelf = /^return this card from your graveyard to your hand$/i.exec(s)
  if (returnGyHandSelf) {
    return [{ op: 'moveGraveyardCard', source: true, to: 'hand' }]
  }
  const returnGyBfSelf = /^return this card from your graveyard to the battlefield( tapped)?$/i.exec(s)
  if (returnGyBfSelf) {
    return [{ op: 'returnPermanentFromGraveyard', source: true, ...(returnGyBfSelf[1] ? { tapped: true } : {}) }]
  }
  const returnGyHand = /^return (.+?) to your hand$/i.exec(s)
  if (returnGyHand) {
    const obj = resolveObjectNoun(returnGyHand[1], state)
    if (obj && obj.zone === 'graveyard') {
      if (obj.multi) {
        const b = nextBind(state, 'gy')
        return [{
          do: 'forEach',
          cardIds: { slot: 'targetCardIds' },
          bind: b,
          body: [{ op: 'moveGraveyardCard', cardFrom: b, to: 'hand' }],
        }]
      }
      if (obj.field) return [{ op: 'moveGraveyardCard', card: { slot: obj.field }, to: 'hand' }]
    }
  }
  const returnGyBf = /^return (.+?) to the battlefield( tapped)?(?: under (your|its owner's) control)?$/i.exec(s)
  if (returnGyBf) {
    const obj = resolveObjectNoun(returnGyBf[1], state)
    if (obj && !obj.multi) {
      if (obj.zone === 'graveyard' && obj.field) {
        return [{ op: 'returnPermanentFromGraveyard', card: { slot: obj.field }, ...(returnGyBf[2] ? { tapped: true } : {}) }]
      }
      if (ctx.inGraveyardTrigger && obj.objRef?.card?.slot === 'eventCardId') {
        return [{ op: 'returnPermanentFromGraveyard', card: { slot: 'eventCardId' }, ...(returnGyBf[2] ? { tapped: true } : {}) }]
      }
    }
  }
  const bounceSelfFromGy = new RegExp(`^return (?:${SELF_NOUN_RE}|it|that creature|that card) to its owner's hand$`, 'i').exec(s)
  if (bounceSelfFromGy && ctx.isPermanent && ctx.inGraveyardTrigger) {
    if (ctx.defaultPronounEventCard && /^(?:return (?:it|that creature|that card))/i.test(s)) {
      state.slotFields.eventCardId = 'eventCard'
      return [{ op: 'moveGraveyardCard', card: { slot: 'eventCardId' }, to: 'hand' }]
    }
    return [{ op: 'moveGraveyardCard', source: true, to: 'hand' }]
  }
  // Non-target self-controlled bounce: "Return a <filter> you control to its owner's hand"
  const bounceOwnNonTarget = /^return (?:a|an|another) (.+?) you control to its owner's hand$/i.exec(s)
  if (bounceOwnNonTarget) {
    const isAnother = /^return another /i.test(s)
    const filter = parseObjectFilter(bounceOwnNonTarget[1])
    if (filter) {
      const b = nextBind(state, 'bnc')
      return [
        {
          do: 'chooseObjects',
          chooser: 'you',
          bind: b,
          count: 1,
          prompt: `Return a ${bounceOwnNonTarget[1]} you control to its owner's hand.`,
          from: { ...filter, controller: 'you', ...(isAnother ? { another: true } : {}) },
        },
        { op: 'move', objects: { binding: b }, to: 'hand' },
      ]
    }
  }
  const bounceMatch = /^return (.+?) to (?:its owner's|their owners') hands?$/i.exec(s)
  if (bounceMatch) {
    const obj = resolveObjectNoun(bounceMatch[1], state)
    if (obj && obj.zone !== 'graveyard') {
      const isCreatureMove = obj.isCreature === true || Boolean(obj.objRef?.all?.types?.includes('Creature'))
      return withObjects(state, obj, (objects) => [{ op: 'move', objects, to: 'hand', ...(isCreatureMove ? { creature: true } : {}) }])
    }
  }
  const toLibMatch = /^put (.+?) on (top|the bottom) of (?:its owner's|their owners'|your) librar(?:y|ies)$/i.exec(s)
  if (toLibMatch) {
    const obj = resolveObjectNoun(toLibMatch[1], state)
    if (obj) {
      const libraryPosition = toLibMatch[2].toLocaleLowerCase('en') === 'top' ? 'top' : 'bottom'
      const gyDest = libraryPosition === 'top' ? 'libraryTop' : 'libraryBottom'
      if (ctx.inGraveyardTrigger && !obj.multi) {
        if (obj.objRef?.source) return [{ op: 'moveGraveyardCard', source: true, to: gyDest }]
        if (obj.objRef?.card?.slot === 'eventCardId') return [{ op: 'moveGraveyardCard', card: { slot: 'eventCardId' }, to: gyDest }]
      }
      if (obj.zone === 'graveyard' && !obj.multi && obj.field) {
        return [{ op: 'moveGraveyardCard', card: { slot: obj.field }, to: gyDest }]
      }
      if (obj.zone !== 'graveyard') {
        return withObjects(state, obj, (objects) => [{ op: 'move', objects, to: 'library', libraryPosition }])
      }
    }
  }

  return null
}

/**
 * Untap up to N (non-targeted), Tap, Untap, Prevent untap, Counterspell, Copy spell.
 */
export function tryParseTapUntapAndCounterspellClause(s, state) {
  const ctx = state.ctx

  // --- Untap up to N (non-targeted) / Tap / Untap / Prevent untap ---
  const untapUpToNonTarget = /^untap up to (one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?!target\b)(.+)$/i.exec(s)
  if (untapUpToNonTarget) {
    const max = parseSmallInt(untapUpToNonTarget[1], { min: 1, max: 10 })
    const filter = parseObjectFilter(untapUpToNonTarget[2])
    if (max !== null && filter && Object.keys(filter).length > 0) {
      const b = nextBind(state, 'utp')
      return [
        {
          do: 'chooseObjects',
          chooser: 'you',
          min: 0,
          max,
          bind: b,
          prompt: `Untap up to ${untapUpToNonTarget[1]} ${untapUpToNonTarget[2]}.`,
          from: filter,
        },
        { op: 'untap', objects: { binding: b } },
      ]
    }
  }
  const tapMatch = /^tap (.+)$/i.exec(s)
  if (tapMatch) {
    const obj = resolveObjectNoun(tapMatch[1], state)
    if (obj) return withObjects(state, obj, (objects) => [{ op: 'tap', objects }])
  }
  const untapMatch = /^untap (.+)$/i.exec(s)
  if (untapMatch) {
    const obj = resolveObjectNoun(untapMatch[1], state)
    if (obj) return withObjects(state, obj, (objects) => [{ op: 'untap', objects }])
  }
  if (/^lands you control don't untap during your next untap step$/i.test(s)) {
    return [{ op: 'restrictPlayers', players: 'you', restriction: 'landsDontUntapNextUntapStep' }]
  }
  if (/^(?:those creatures|creatures that player controls) don't untap during that player's next untap step$/i.test(s) && state.lastTarget?.kind === 'seat') {
    return [{ op: 'restrictPlayers', players: state.lastTarget.playerRef, restriction: 'creaturesDontUntapNextUntapStep' }]
  }
  const selfNoUntapNext = new RegExp(`^${SELF_NOUN_RE} doesn't untap during your next untap step$`, 'i').exec(s)
  if (selfNoUntapNext && ctx.isPermanent) {
    return [{ op: 'preventUntap', objects: { source: true } }]
  }
  const objNoUntapNext = /^(it|that creature|that permanent|those creatures|those permanents) (?:doesn't|don't) untap during (?:its controller's|their controller(?:'s|s')|your|that player's) next untap step$/i.exec(s)
  if (objNoUntapNext) {
    const obj = resolveObjectNoun(objNoUntapNext[1], state)
    if (obj) return withObjects(state, obj, (objects) => [{ op: 'preventUntap', objects }])
  }

  // --- Counterspell ---
  const counterUnlessForEach = /^counter (target .+?) unless its controller pays \{(\d+)\} for each (.+)$/i.exec(s)
  if (counterUnlessForEach) {
    const unit = Number(counterUnlessForEach[2])
    const qty = parseQuantityExpr(counterUnlessForEach[3])
    if (unit >= 1 && unit <= 5 && qty) {
      const t = allocateTarget(state, counterUnlessForEach[1])
      if (t && t.kind === 'stack') {
        const times = unit === 1 ? qty : { times: [unit, qty] }
        return [{
          do: 'payCost',
          payer: { controllerOfStackObject: { slot: 'targetStackObjectId' } },
          mana: { generic: 1 },
          times,
          prompt: `Pay {${unit}} for each ${counterUnlessForEach[3]} to prevent your spell from being countered?`,
          payLabel: 'Pay',
          declineLabel: 'Decline',
          then: [],
          else: [{ op: 'counter', stackObject: { slot: 'targetStackObjectId' } }],
        }]
      }
    }
  }
  const counterUnlessX = /^counter (target .+?) unless its controller pays \{X\}$/i.exec(s)
  if (counterUnlessX && ctx.hasX) {
    const t = allocateTarget(state, counterUnlessX[1])
    if (t && t.kind === 'stack') {
      return [{
        do: 'payCost',
        payer: { controllerOfStackObject: { slot: 'targetStackObjectId' } },
        mana: { generic: 1 },
        times: { stackX: { max: 999 } },
        prompt: 'Pay {X} to keep your spell from being countered?',
        payLabel: 'Pay {X}',
        declineLabel: 'Decline',
        then: [],
        else: [{ op: 'counter', stackObject: { slot: 'targetStackObjectId' } }],
      }]
    }
  }
  const counterUnless = /^counter (target .+?) unless its controller pays ((?:\{[^}]+\})+)$/i.exec(s)
  if (counterUnless) {
    const t = allocateTarget(state, counterUnless[1])
    const mana = parsePlainManaCost(counterUnless[2])
    if (t && t.kind === 'stack' && mana) {
      return [{
        do: 'payCost',
        payer: { controllerOfStackObject: { slot: 'targetStackObjectId' } },
        mana,
        prompt: `Pay ${counterUnless[2]} to prevent your spell from being countered?`,
        payLabel: `Pay ${counterUnless[2]}`,
        declineLabel: 'Decline',
        then: [],
        else: [{ op: 'counter', stackObject: { slot: 'targetStackObjectId' } }],
      }]
    }
  }
  const counterSimple = /^counter (target .+)$/i.exec(s)
  if (counterSimple) {
    const t = allocateTarget(state, counterSimple[1])
    if (t && t.kind === 'stack') {
      return [{ op: 'counter', stackObject: { slot: 'targetStackObjectId' } }]
    }
  }
  const copySpellSimple = /^copy (target .+)$/i.exec(s)
  if (copySpellSimple) {
    const t = allocateTarget(state, copySpellSimple[1])
    if (t && t.kind === 'stack') {
      return [{ op: 'copyStackObject', stackObjectId: { slot: 'targetStackObjectId' }, mayChooseNewTargets: true }]
    }
  }
  if (/^when you next cast an instant or sorcery spell this turn, copy that spell$/i.test(s)) {
    return [{ op: 'grantNextSpellCopy' }]
  }

  return null
}

/**
 * Regenerate clause (ordered right before tail damage prevention).
 */
export function tryParseRegenerateClause(s, state) {
  const regenMatch = /^regenerate (.+)$/i.exec(s)
  if (regenMatch) {
    const obj = resolveObjectNoun(regenMatch[1], state)
    if (obj) return withObjects(state, obj, (objects) => [{ op: 'regenerate', objects }])
  }
  return null
}

/**
 * Gain control until end of turn, Goad, Transform self.
 */
export function tryParseControlGoadTransformClause(s, state) {
  const ctx = state.ctx
  const gainCtrl = /^gain control of (.+?) until end of turn$/i.exec(s)
  if (gainCtrl) {
    const obj = resolveObjectNoun(gainCtrl[1], state)
    if (obj) return withObjects(state, obj, (objects) => [{ op: 'gainControlUntilEndOfTurn', objects, duration: 'untilEndOfTurn' }])
  }
  const goadMatch = /^goad (.+)$/i.exec(s)
  if (goadMatch) {
    const obj = resolveObjectNoun(goadMatch[1], state)
    if (obj) return withObjects(state, obj, (objects) => [{ op: 'combatRequirement', objects, requirement: 'goad' }])
  }
  const transformSelf = new RegExp(`^transform ${SELF_NOUN_RE}$`, 'i').exec(s)
  if (transformSelf && ctx.isPermanent) {
    return [{ op: 'transform', objects: { source: true } }]
  }
  return null
}
