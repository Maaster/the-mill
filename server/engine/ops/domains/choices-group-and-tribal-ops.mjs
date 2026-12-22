// Comprehensive Rules domain effect operations: choices-votes-naming.

import { cardHasRule } from '../../../card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  hasEveryCreatureType,
  hasLostAllAbilities,
  isCreature,
} from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { createCopyToken, putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { adjustPermanentCounterForRules } from '../../../rules-state.mjs'
import { destroyForRules } from '../../../rules-state/rules-destruction.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import { createReflexiveTrigger } from '../../delayed.mjs'
import { getExtraVillainousChoiceCount } from '../../domains/combat-statics.mjs'
import { BINDING_NAME, OBJECT_SET, resolveObjects, seatedLiveSeats } from '../../refs.mjs'
import { defineOp } from '../define.mjs'
import { cardManaValue, COLOR_OPTIONS, pickCardId, seatsInTurnOrder } from './op-context-helpers.mjs'
import { pushContinuous } from './op-zone-helpers.mjs'

const COMMON_CREATURE_TYPES = Object.freeze([
  'Advisor', 'Ally', 'Angel', 'Ape', 'Archer', 'Artificer', 'Assassin', 'Avatar',
  'Barbarian', 'Bat', 'Bear', 'Beast', 'Berserker', 'Bird', 'Boar', 'Cat', 'Centaur',
  'Cleric', 'Construct', 'Crab', 'Crocodile', 'Demon', 'Devil', 'Dinosaur', 'Dog',
  'Dragon', 'Drake', 'Druid', 'Dwarf', 'Eldrazi', 'Elemental', 'Elephant', 'Elf',
  'Faerie', 'Fish', 'Fox', 'Frog', 'Fungus', 'Gargoyle', 'Giant', 'Gnome', 'Goblin',
  'God', 'Golem', 'Gorgon', 'Griffin', 'Halfling', 'Horror', 'Horse', 'Human', 'Hydra',
  'Illusion', 'Imp', 'Insect', 'Kavu', 'Kithkin', 'Knight', 'Kobold', 'Kor', 'Kraken',
  'Leviathan', 'Lizard', 'Mercenary', 'Merfolk', 'Minion', 'Minotaur', 'Monk', 'Mouse',
  'Mutant', 'Myr', 'Necron', 'Nightmare', 'Ninja', 'Noble', 'Octopus', 'Ogre', 'Ooze',
  'Orc', 'Otter', 'Ox', 'Pegasus', 'Phoenix', 'Phyrexian', 'Pilot', 'Pirate', 'Plant',
  'Praetor', 'Rabbit', 'Raccoon', 'Rat', 'Rebel', 'Rhino', 'Rogue', 'Samurai', 'Saproling',
  'Satyr', 'Scarecrow', 'Scout', 'Serpent', 'Shade', 'Shaman', 'Shapeshifter', 'Shark',
  'Skeleton', 'Sliver', 'Snake', 'Soldier', 'Sorcerer', 'Sphinx', 'Spider', 'Spirit',
  'Squirrel', 'Thopter', 'Thrull', 'Treefolk', 'Troll', 'Turtle', 'Tyranid', 'Unicorn',
  'Vampire', 'Vedalken', 'Villain', 'Wall', 'Warlock', 'Warrior', 'Werewolf', 'Whale',
  'Wizard', 'Wolf', 'Wurm', 'Zombie',
])

const CREATURE_TYPES = [
  'Advisor', 'Ally', 'Angel', 'Ape', 'Archer', 'Artificer', 'Assassin', 'Avatar', 'Barbarian', 'Bard',
  'Beast', 'Berserker', 'Bird', 'Cat', 'Centaur', 'Citizen', 'Cleric', 'Construct', 'Demon', 'Detective',
  'Devil', 'Dinosaur', 'Djinn', 'Dog', 'Dragon', 'Drake', 'Druid', 'Dwarf', 'Efreet', 'Eldrazi',
  'Elemental', 'Elephant', 'Elf', 'Faerie', 'Fish', 'Fox', 'Fungus', 'Giant', 'Gnome', 'Goblin',
  'God', 'Golem', 'Gorgon', 'Griffin', 'Halfling', 'Horror', 'Human', 'Hydra', 'Illusion', 'Imp',
  'Insect', 'Kavu', 'Kithkin', 'Knight', 'Kobold', 'Kor', 'Kraken', 'Leviathan', 'Lizard', 'Mercenary',
  'Merfolk', 'Minotaur', 'Monk', 'Mount', 'Mutant', 'Myr', 'Nightmare', 'Ninja', 'Noble', 'Ogre',
  'Ooze', 'Orc', 'Otter', 'Ox', 'Pegasus', 'Phoenix', 'Phyrexian', 'Pilot', 'Pirate', 'Plant',
  'Praetor', 'Rabbit', 'Rat', 'Rebel', 'Rhino', 'Robot', 'Rogue', 'Salamander', 'Samurai', 'Saproling',
  'Scout', 'Serpent', 'Servo', 'Shade', 'Shaman', 'Shapeshifter', 'Shark', 'Skeleton', 'Sliver', 'Snake',
  'Soldier', 'Sphinx', 'Spider', 'Spirit', 'Squirrel', 'Thopter', 'Treefolk', 'Troll', 'Turtle', 'Vampire',
  'Villain', 'Wall', 'Warlock', 'Warrior', 'Werewolf', 'Wizard', 'Wolf', 'Wraith', 'Wurm', 'Yeti', 'Zombie',
]

// ============================================================================
// #70 The Horus Heresy Ch III: Starting with you, each player chooses a
//     creature. Destroy each creature chosen this way.
// ============================================================================
const p65aEachPlayerChoosesCreatureDestroy = defineOp({
  op: 'p65aEachPlayerChoosesCreatureDestroy',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const allCreatures = () => ctx.seats.flatMap((s) => (s.battlefieldCards ?? [])
      .filter((p) => isCreature(p, deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
      .map((p) => ({ id: p.id, name: p.name, seatId: s.id })))

    const activeSeats = seatedLiveSeats(ctx)
    const startIdx = Math.max(0, activeSeats.findIndex((s) => s.id === ctx.stackObject.controllerSeatId))
    const orderedSeats = [...activeSeats.slice(startIdx), ...activeSeats.slice(0, startIdx)]

    let idx = 0
    let chosenIds = []
    if (resume?.state) {
      idx = resume.state.idx + 1
      chosenIds = [...resume.state.chosenIds]
      const picked = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedCardIds?.[0] ?? resume.answer?.value
      if (typeof picked === 'string' && picked) chosenIds.push(picked)
    }

    const candidates = allCreatures()
    if (candidates.length === 0) return undefined

    if (idx < orderedSeats.length) {
      const chooser = orderedSeats[idx]
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: chooser.id,
          prompt: 'The Horus Heresy: Choose a creature to destroy.',
          min: 1,
          max: 1,
          options: candidates,
        },
        state: { idx, chosenIds },
      }
    }

    const unique = [...new Set(chosenIds)]
    for (const cid of unique) {
      const entry = findBattlefieldCard(ctx.seats, cid)
      if (entry) {
        destroyForRules(ctx.seats, ctx.turnState, entry, {
          destroyerSeatId: ctx.stackObject.controllerSeatId,
          bySpellOrAbility: true,
        }, ctx.events)
      }
    }
    return undefined
  },
})

// ============================================================================
// #12 Hylda of the Icy Crown: Whenever you tap an untapped creature an opponent
//     controls, you may pay {1}. When you do, choose one —
//     • Create a 4/4 white and blue Elemental creature token.
//     • Put a +1/+1 counter on each creature you control.
//     • Scry 2, then draw a card.
// ============================================================================
const p65aHyldaPayAndChoose = defineOp({
  op: 'p65aHyldaPayAndChoose',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    if (resume?.state) {
      const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      if (choice !== 'pay') return undefined
      const payment = getManaPayment(seat, { generic: 1 })
      if (!payment) return undefined
      spendManaPayment(seat, payment)
      // "When you do, choose one —" is a reflexive trigger (CR 603.12).
      createReflexiveTrigger(ctx, {
        label: "Hylda of the Icy Crown's reflexive trigger",
        program: [{ op: 'p65aHyldaReflexiveModal' }],
      })
      return undefined
    }
    const canPay = Boolean(getManaPayment(seat, { generic: 1 }))
    if (!canPay) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: 'Hylda of the Icy Crown: You may pay {1}.',
        options: [
          { value: 'pay', label: 'Pay {1}' },
          { value: 'decline', label: 'Decline' },
        ],
      },
      state: { asked: true },
    }
  },
})

const p65aHyldaReflexiveModal = defineOp({
  op: 'p65aHyldaReflexiveModal',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    if (resume?.state) {
      const mode = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      if (mode === 'elemental') {
        createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          targetSeatId: seat.id,
          tokenName: 'Elemental',
          tokenDefinition: {
            typeLine: 'Token Creature — Elemental',
            power: 4,
            toughness: 4,
            colors: ['W', 'U'],
            keywords: [],
          },
        }, ctx.events, () => ({ baseCount: 1, count: 1 }))
        return undefined
      }
      if (mode === 'counters') {
        for (const perm of seat.battlefieldCards ?? []) {
          const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          if (!isCreature(perm, chars)) continue
          adjustPermanentCounterForRules(seat, perm, '+1/+1', 1, ctx.events, ctx.turnState)
        }
        return undefined
      }
      if (mode === 'scryDraw') {
        // Scry 2 (look at top 2; keep on top for deterministic flow if no interactive scry needed or prompt).
        const look = Math.min(2, (seat.mainDeck ?? []).length)
        if (look > 0) {
          seat.lastCardsLookedAt = look
          ctx.events.push({ type: 'scry-completed', seatId: seat.id, cardsLookedAt: look })
        }
        return { branch: [{ op: 'draw', players: { seat: seat.id }, amount: 1 }] }
      }
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: 'Hylda of the Icy Crown: Choose one —',
        options: [
          { value: 'elemental', label: 'Create a 4/4 white and blue Elemental creature token.' },
          { value: 'counters', label: 'Put a +1/+1 counter on each creature you control.' },
          { value: 'scryDraw', label: 'Scry 2, then draw a card.' },
        ],
      },
      state: { modeChoice: true },
    }
  },
})

// ============================================================================
// #38 Mistform Sliver: This permanent becomes the creature type of your choice
//     in addition to its other types until end of turn.
// ============================================================================
const p65aMistformChooseType = defineOp({
  op: 'p65aMistformChooseType',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!live) return undefined
    if (resume?.state) {
      const chosen = String(resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? '').trim()
      if (!chosen) return undefined
      pushContinuous(ctx, {
        targetCardId: live.card.id,
        targetExits: live.card.battlefieldExits ?? 0,
        duration: 'untilEndOfTurn',
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
        layer: 'type',
        operation: { type: 'addSubtype', subtype: chosen },
      })
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: `Choose a creature type for ${live.card.name}.`,
        options: CREATURE_TYPES.map((t) => ({ value: t, label: t })),
      },
      state: { cardId: live.card.id },
    }
  },
})

// ============================================================================
// #42 Rivaz of the Claw: Whenever you cast a Dragon creature spell from your
//     graveyard, it gains "When this creature dies, exile it."
// ============================================================================
const p65aRivazGrantDiesExile = defineOp({
  op: 'p65aRivazGrantDiesExile',
  fields: { stackObjectFrom: BINDING_NAME },
  execute(ctx, step) {
    const bound = [ctx.bindings?.[step.stackObjectFrom]].flat()[0]
    const targetStackId = bound?.stackObjectId ?? bound?.id ?? ctx.stackObject.eventStackObjectId
    const stackObj = (ctx.turnState.stack ?? []).find((item) => item.id === targetStackId && item.kind === 'spell')
    if (stackObj) {
      stackObj.p65aGrantedDiesExile = true
      return undefined
    }
    // If spell already resolved onto battlefield, grant directly.
    const cardId = bound?.cardId ?? ctx.stackObject.eventCardId
    if (typeof cardId === 'string') {
      const live = findBattlefieldCard(ctx.seats, cardId)
      if (live) {
        live.card.copiedTriggeredAbilities ??= []
        live.card.copiedTriggeredAbilities.push({
          eventType: 'creature-died',
          filterCardId: 'sourceCard',
          label: 'When this creature dies, exile it.',
          instructions: [{
            type: 'effectProgram',
            sourceCardId: 'sourceCard',
            label: 'Exile this card from your graveyard.',
            program: [{ op: 'exileGraveyardCard', card: { slot: 'sourceCardId' } }],
          }],
        })
      }
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 10. Call to Arms (#47): as it enters, choose a color and an opponent
// ---------------------------------------------------------------------------
const p65bCallToArmsEntry = defineOp({
  op: 'p65bCallToArmsEntry',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card ?? ctx.stackObject.cardSnapshot
    if (!source) return undefined
    const state = resume.state ? structuredClone(resume.state) : { step: 'color', color: null }
    if (resume.state) {
      if (state.step === 'color') {
        const val = resume.answer?.value
        if (!COLOR_OPTIONS.some((o) => o.value === val)) return undefined
        state.color = val
        state.step = 'opponent'
      } else {
        const oppId = Number.parseInt(String(resume.answer?.value ?? ''), 10)
        source.chosenColor = state.color
        if (Number.isSafeInteger(oppId)) source.chosenPlayerSeatId = oppId
        return undefined
      }
    }
    if (state.step === 'color') {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: 'Choose a color for Call to Arms.',
          options: [...COLOR_OPTIONS],
        },
        state,
      }
    }
    const opps = seatedLiveSeats(ctx).filter((s) => s.id !== ctx.stackObject.controllerSeatId)
    if (opps.length === 0) {
      source.chosenColor = state.color
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        prompt: 'Choose an opponent for Call to Arms.',
        options: opps.map((o) => ({ value: String(o.id), label: o.name ?? `Seat ${o.id}` })),
      },
      state,
    }
  },
  describe: () => 'choose a color and an opponent',
})

// ---------------------------------------------------------------------------
// 17. Dawnbreak Reclaimer (#70): choose creature card in an opponent's graveyard,
//     that opponent chooses creature card in your graveyard, you may return them
// ---------------------------------------------------------------------------
const p65bDawnbreakReclaimer = defineOp({
  op: 'p65bDawnbreakReclaimer',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const state = resume.state ? structuredClone(resume.state) : { phase: 'oppGy', oppCardId: null, oppSeatId: null, ownCardId: null }

    if (state.phase === 'oppGy') {
      const oppCreatures = []
      for (const opp of seatedLiveSeats(ctx)) {
        if (opp.id === seat.id) continue
        for (const c of opp.graveyardCards ?? []) {
          if (/\bCreature\b/i.test(String(c.type_line ?? '').split('//', 1)[0])) {
            oppCreatures.push({ card: c, seat: opp })
          }
        }
      }
      if (oppCreatures.length === 0) return undefined
      if (!resume.state) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: seat.id,
            prompt: 'Choose a creature card in an opponent\'s graveyard.',
            min: 1,
            max: 1,
            options: oppCreatures.map(({ card, seat: s }) => ({
              id: card.id,
              cardName: card.name,
              name: card.name,
              seatId: s.id,
              zone: 'graveyard',
              manaValue: cardManaValue(card),
            })),
          },
          state,
        }
      }
      const chosenId = pickCardId(resume.answer)
      const hit = oppCreatures.find(({ card }) => card.id === chosenId) ?? oppCreatures[0]
      state.oppCardId = hit.card.id
      state.oppSeatId = hit.seat.id
      state.phase = 'ownGy'
    }

    if (state.phase === 'ownGy') {
      const ownCreatures = (seat.graveyardCards ?? []).filter((c) => /\bCreature\b/i.test(String(c.type_line ?? '').split('//', 1)[0]))
      if (ownCreatures.length === 0) {
        state.phase = 'confirm'
      } else if (resume.state?.phase !== 'ownGy') {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: state.oppSeatId,
            prompt: 'Choose a creature card in Dawnbreak Reclaimer\'s controller\'s graveyard.',
            min: 1,
            max: 1,
            options: ownCreatures.map((c) => ({
              id: c.id,
              cardName: c.name,
              name: c.name,
              seatId: seat.id,
              zone: 'graveyard',
              manaValue: cardManaValue(c),
            })),
          },
          state,
        }
      } else {
        state.ownCardId = pickCardId(resume.answer) ?? ownCreatures[0].id
        state.phase = 'confirm'
      }
    }

    if (state.phase === 'confirm') {
      if (resume.state?.phase !== 'confirm') {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: 'Return the chosen creature card(s) to the battlefield under their owners\' control?',
            options: [
              { value: 'yes', label: 'Return them to the battlefield' },
              { value: 'no', label: 'Do not return them' },
            ],
          },
          state,
        }
      }
      if (resume.answer?.value !== 'yes') return undefined
      const pairs = [
        { seatId: state.oppSeatId, cardId: state.oppCardId },
        ...(state.ownCardId ? [{ seatId: seat.id, cardId: state.ownCardId }] : []),
      ]
      for (const { seatId, cardId } of pairs) {
        const owner = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
        if (!owner) continue
        const idx = (owner.graveyardCards ?? []).findIndex((c) => c.id === cardId)
        if (idx < 0) continue
        const [card] = owner.graveyardCards.splice(idx, 1)
        owner.graveyardCount = owner.graveyardCards.length
        ctx.events.push({ type: 'cards-left-graveyard', seatId: owner.id, cardIds: [card.id] })
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, owner, card, ctx.events, 'graveyard')
      }
      return undefined
    }
    return undefined
  },
  describe: () => 'choose creature cards in graveyards and optionally return them',
})

// ---------------------------------------------------------------------------
// 7. Hunted by The Family (#33): for each target creature, controller faces villainous choice
// ---------------------------------------------------------------------------
const p65bHuntedByTheFamily = defineOp({
  op: 'p65bHuntedByTheFamily',
  decides: true,
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step, resume = {}) {
    const state = resume.state
      ? structuredClone(resume.state)
      : {
          ids: resolveObjects(ctx, step.objects).map((e) => e.card?.id ?? e.cardId).filter(Boolean),
          index: 0,
          remainingForCurrent: 0,
          initializedCurrent: false,
        }

    while (state.index < state.ids.length) {
      const cardId = state.ids[state.index]
      const found = findBattlefieldCard(ctx.seats, cardId)
      if (!found) {
        state.index += 1
        state.initializedCurrent = false
        continue
      }
      if (!state.initializedCurrent) {
        const extra = getExtraVillainousChoiceCount(ctx.seats, ctx.turnState, found.seat.id, cardHasRule, hasLostAllAbilities)
        state.remainingForCurrent = 1 + extra
        state.initializedCurrent = true
      } else if (resume.state) {
        const choice = resume.answer?.value
        resume = {}
        if (choice === 'human') {
          const base = {
            sourceCardId: ctx.stackObject.sourceCardId,
            controllerSeatId: ctx.stackObject.controllerSeatId,
            duration: 'permanent',
            targetCardId: found.card.id,
          }
          pushContinuous(ctx, { ...base, layer: 'type', operation: { type: 'replaceCardTypes', cardTypes: ['Creature'], subtypes: ['Human'], keepFittingSubtypes: false } })
          pushContinuous(ctx, { ...base, layer: 'color', operation: { type: 'setColors', colors: ['W'] } })
          pushContinuous(ctx, { ...base, layer: 'ability', operation: { type: 'removeAllAbilities' } })
          pushContinuous(ctx, { ...base, layer: 'powerToughnessSet', operation: { type: 'setPowerToughness', power: 1, toughness: 1 } })
        } else {
          createCopyToken(ctx.seats, ctx.turnState, ctx.stackObject, found.card.id, 'any', false, 0, ctx.events, 'any')
        }
        state.remainingForCurrent -= 1
        if (state.remainingForCurrent <= 0) {
          state.index += 1
          state.initializedCurrent = false
          continue
        }
      }
      if (state.remainingForCurrent > 0) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: found.seat.id,
            prompt: `Face a villainous choice for ${found.card.name}:`,
            options: [
              { value: 'human', label: `${found.card.name} becomes a 1/1 white Human creature and loses all abilities` },
              { value: 'copy', label: `Spell controller creates a token that's a copy of ${found.card.name}` },
            ],
          },
          state,
        }
      }
    }
    return undefined
  },
  describe: () => 'each targeted creature\'s controller faces a villainous choice',
})

// ---------------------------------------------------------------------------
// 19. Patriarch's Bidding (#74): each player chooses a creature type, then each player
//     returns all creature cards of any chosen type from their graveyard to the battlefield
// ---------------------------------------------------------------------------
const p65bPatriarchsBidding = defineOp({
  op: 'p65bPatriarchsBidding',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const order = seatsInTurnOrder(ctx, ctx.turnState?.activeSeatId ?? ctx.stackObject?.controllerSeatId)
    const state = resume.state ? structuredClone(resume.state) : { idx: 0, chosenTypes: [] }
    if (resume.state) {
      const val = resume.answer?.value
      if (typeof val === 'string' && val.length > 0 && !state.chosenTypes.includes(val)) {
        state.chosenTypes.push(val)
      }
      state.idx += 1
    }
    if (state.idx < order.length) {
      const chooser = order[state.idx]
      // Include all creature types present in any graveyard plus standard list
      const typeSet = new Set(COMMON_CREATURE_TYPES)
      for (const s of ctx.seats ?? []) {
        for (const c of s.graveyardCards ?? []) {
          for (const t of getCreatureTypes(c, null)) typeSet.add(t)
        }
      }
      const options = [...typeSet].sort().map((t) => ({ value: t, label: t }))
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: chooser.id,
          prompt: 'Choose a creature type for Patriarch\'s Bidding.',
          options,
        },
        state,
      }
    }
    const lowerSet = new Set(state.chosenTypes.map((t) => t.toLowerCase()))
    const toReturn = []
    for (const s of order) {
      const gy = s.graveyardCards ?? []
      const matches = gy.filter((c) => {
        if (!/\bCreature\b/i.test(String(c.type_line ?? '').split('//', 1)[0])) return false
        if (hasEveryCreatureType(c, null)) return lowerSet.size > 0
        return getCreatureTypes(c, null).some((t) => lowerSet.has(t.toLowerCase()))
      })
      if (matches.length > 0) toReturn.push({ seat: s, cards: matches })
    }
    for (const { seat: s, cards } of toReturn) {
      const leftIds = []
      for (const c of cards) {
        const idx = s.graveyardCards.indexOf(c)
        if (idx >= 0) {
          s.graveyardCards.splice(idx, 1)
          leftIds.push(c.id)
        }
      }
      s.graveyardCount = s.graveyardCards.length
      if (leftIds.length > 0) ctx.events.push({ type: 'cards-left-graveyard', seatId: s.id, cardIds: leftIds })
      for (const c of cards) {
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, s, c, ctx.events, 'graveyard')
      }
    }
    return undefined
  },
  describe: () => 'each player chooses a creature type and returns all creature cards of chosen types from their graveyard',
})

export const CHOICES_GROUP_AND_TRIBAL_OPS = [
  p65aEachPlayerChoosesCreatureDestroy,
  p65aHyldaPayAndChoose,
  p65aHyldaReflexiveModal,
  p65aMistformChooseType,
  p65aRivazGrantDiesExile,
  p65bCallToArmsEntry,
  p65bDawnbreakReclaimer,
  p65bHuntedByTheFamily,
  p65bPatriarchsBidding,
]
