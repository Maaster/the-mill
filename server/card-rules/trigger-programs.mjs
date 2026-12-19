import { hasEchoZeroAlternative } from '../engine/domains/tokens-and-counters.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import {
  cardHasRule,
  getCardSpell,
  getCardSpellDefinition,
  permanentFields,
  permanentRef,
} from './surfaces.mjs'

// Flanking: the blocking creature gets -1/-1 until end of turn.
export function flankingProgram() {
  const effect = {
    layer: 'powerToughnessModify',
    duration: 'untilEndOfTurn',
    operation: { type: 'modifyPowerToughness', power: -1, toughness: -1 },
  }
  return {
    effect: { targetCardId: 'eventTargetCard', ...effect },
    type: 'effectProgram',
    clause: 'addContinuousEffect',
    targetCardId: 'eventTargetCard',
    program: [{ op: 'modify', effect: { targetCardId: { slot: 'targetCardId' }, ...effect } }],
  }
}

// Put a +1/+1 counter on the creature.
export function addPlusOneCounterProgram({ targetCardId, targetController }) {
  return {
    type: 'effectProgram',
    ...permanentFields(targetCardId, { requireCreature: true }),
    ...(targetController ? { targetController } : {}),
    program: [{ op: 'addCounters', objects: permanentRef(targetCardId, { types: ['Creature'] }), counterType: '+1/+1', amount: 1 }],
  }
}

// Backup N as a targeted engine program.
export function backupProgram(amount, keywords) {
  const target = { card: { slot: 'targetCardId' } }
  return {
    type: 'effectProgram',
    label: 'Backup',
    targetCardId: 'targetCard',
    targets: [{ cardId: 'targetCard', requireCreature: true }],
    program: [
      { op: 'addCounters', objects: target, counterType: '+1/+1', amount },
      ...(keywords.length > 0 ? [{ do: 'if', condition: { objects: target, match: { another: true } },
        then: [{ op: 'modify', objects: target, duration: 'untilEndOfTurn', addKeywords: keywords.slice(0, 16) }] }] : []),
    ],
  }
}

// Keyword triggers written as programs at the source.

// Case: "To solve -- [condition]": the Case becomes solved (unless it already
// is or has left the battlefield), then the Case's solved steps, if any, run.
export function solveCaseProgram(caseCardId, solvedProgram = []) {
  return [{ do: 'if', condition: { objects: { card: caseCardId }, match: { caseSolved: false } },
    then: [{ op: 'mark', mark: 'caseSolved', objects: { card: caseCardId } }, ...structuredClone(solvedProgram)] }]
}

// Cipher: whenever the encoded creature deals combat damage to a player, its
// controller may cast a copy of the encoded card without paying its mana
// cost (rule 702.99a). Its targets are chosen as it is cast.
export function cipherCopyProgram(encodedCard, exileSeatId) {
  return [
    { do: 'chooseObjects', chooser: 'you', prompt: 'The encoded card.', min: 1, max: 1, all: true, bind: 'encoded',
      from: { listed: [{ id: encodedCard.id, seatId: exileSeatId,
        name: typeof encodedCard.name === 'string' ? encodedCard.name.slice(0, 200) : 'Card' }] } },
    { do: 'offerCast', chooser: 'you', cardsFrom: 'encoded', cast: { copy: true, free: true }, bind: 'castSpells',
      prompt: 'You may cast a copy of the encoded card without paying its mana cost.' },
  ]
}

// Cipher on a spell cast from hand: you may encode it on a creature you
// control (it is exiled as it resolves).
export const CIPHER_ENCODE_PROGRAM = [
  { do: 'chooseObjects', chooser: 'you', from: { controller: 'you', types: ['Creature'] }, min: 0, max: 1,
    bind: 'encoded', prompt: 'Cipher: you may encode this spell on a creature you control.' },
  { do: 'if', condition: { bound: 'encoded' },
    then: [{ op: 'mark', mark: 'cipherEncoded', objects: { binding: 'encoded' } }] },
]

// Exploit: you may sacrifice a creature you control (including itself, 702.110a);
// if you do, the card's exploit steps happen.
export function exploitProgram(onExploit = []) {
  return [
    { do: 'chooseObjects', chooser: 'you', from: { controller: 'you', types: ['Creature'] },
      min: 0, max: 1, bind: 'exploited', prompt: 'Exploit: you may sacrifice a creature you control.' },
    { do: 'if', condition: { bound: 'exploited' },
      then: [{ op: 'sacrifice', objects: { binding: 'exploited' } },
        { op: 'mark', mark: 'creatureExploited', cardsFrom: 'exploited' },
        ...structuredClone(onExploit)] },
  ]
}

// Provoke: the target creature the defending player controls blocks the
// attacker if able (the provoked mark), while the attacker is still attacking.
export function provokeInstruction(attackerCardId, defendingSeatId, optionalTarget = false) {
  return { type: 'effectProgram', attackerCardId, defendingSeatId, targetCardId: 'targetCard',
    ...(optionalTarget ? { optionalTarget: true } : {}),
    // Target creature the defending player controls.
    targets: [{ cardId: 'targetCard', requireCreature: true, requireControllerSeatId: 'defendingSeatId' }],
    program: [{ do: 'if', condition: { all: [
      { objects: { card: { slot: 'targetCardId' } }, match: { controller: { seat: { slot: 'defendingSeatId' } } } },
      { objects: { card: { slot: 'attackerCardId' } }, match: { attacking: true } },
    ] }, then: [{ op: 'mark', mark: 'provoked', objects: { card: { slot: 'targetCardId' } },
      data: { attacker: { slot: 'attackerCardId' }, defendingSeatId: { slot: 'defendingSeatId' } } }] }] }
}

// Soulbond: pair this creature with another unpaired creature you control
// (the one that entered, or one you choose when this enters).
export function soulbondProgram(sourceId, otherId) {
  const filter = { controller: 'you', types: ['Creature'], paired: false, excludeCard: sourceId }
  const pair = (objects) => [{ op: 'mark', mark: 'soulbondPaired', objects, card: sourceId }]
  const choice = typeof otherId === 'string'
    ? [{ do: 'if', condition: { objects: { card: otherId, where: filter }, match: {} }, then: [{ do: 'may', chooser: 'you',
      prompt: 'Soulbond: you may pair these creatures.', yesLabel: 'Pair', noLabel: 'Decline',
      then: pair({ card: otherId, where: filter }) }] }]
    : [{ do: 'chooseObjects', chooser: 'you', from: filter, min: 0, max: 1, bind: 'partner',
      prompt: 'Soulbond: you may pair this creature with an unpaired creature you control.' },
    { do: 'if', condition: { bound: 'partner' }, then: pair({ binding: 'partner' }) }]
  // The Soulbond creature must still be an unpaired creature on the battlefield.
  return [{ do: 'if', condition: { objects: { card: sourceId }, match: { types: ['Creature'], paired: false } },
    then: choice }]
}

// Soulshift N, Champion a [type], and Hideaway N.
export function soulshiftProgram(amount) {
  if (!Number.isSafeInteger(amount) || amount < 0) return []
  return [
    { do: 'chooseOption', chooser: 'you', bind: 'soulshift',
      prompt: `Soulshift ${amount}: choose a Spirit card with mana value ${amount} or less to return to your hand.`,
      from: { cards: { player: 'you',
        zones: [{ zone: 'graveyard', where: { subtype: 'Spirit', manaValueAtMost: amount } }] } } },
    { op: 'mark', mark: 'returnedToHand', cardFrom: 'soulshift' },
  ]
}

export function championProgram(sourceId, subtype) {
  // KT5: `subtype` may be an imported Champion's { label, filter }.
  const label = typeof subtype === 'string' ? subtype : subtype.label
  const filter = typeof subtype === 'string'
    ? { controller: 'you', types: ['Creature'], creatureType: subtype, excludeCard: sourceId }
    : { ...structuredClone(subtype.filter), excludeCard: sourceId }
  const article = /^[aeiou]/i.test(label) ? 'an' : 'a'
  return [
    { do: 'chooseObjects', chooser: 'you', bind: 'championed', min: 1, max: 1, from: filter,
      prompt: `Champion ${typeof subtype === 'string' ? 'a' : article} ${label}: choose another ${label} you control to exile.` },
    { do: 'if', condition: { bound: 'championed' },
      then: [{ op: 'move', objects: { binding: 'championed' }, to: 'exile', creature: true },
        { op: 'mark', mark: 'championExiled', card: sourceId, cardsFrom: 'championed' }],
      else: [{ op: 'sacrifice', objects: { card: sourceId } }] },
  ]
}

export function hideawayProgram(amount) {
  return [
    { do: 'chooseOption', chooser: 'you', bind: 'hidden', prompt: `Hideaway ${amount}: choose a card to exile face down.`,
      from: { cards: { player: 'you', zones: [{ zone: 'library', top: Math.min(amount, 100) }] } } },
    { op: 'mark', mark: 'hiddenAway', amount, cardFrom: 'hidden' },
  ]
}

// Rebound and Suspend: the card's time in exile ends, and its owner may cast
// it free (a suspended creature gains haste).
export function castFromExileProgram(cardId, endMark, prompt, how) {
  return [{ do: 'if', condition: { cardIn: { card: cardId, zone: 'exile' } }, then: [
    { op: 'mark', mark: endMark, card: cardId },
    { do: 'chooseObjects', chooser: 'you', prompt: 'The exiled card.',
      from: { cards: { zones: [{ zone: 'exile', where: { cardIds: [cardId] } }] } }, min: 0, max: 1, all: true,
      bind: 'exiledCard' },
    { do: 'offerCast', chooser: 'you', prompt, cardsFrom: 'exiledCard', cast: how, bind: 'castSpells' },
  ] }]
}

// Fabricate N: put N +1/+1 counters on it or create N 1/1 Servos.
export function fabricateProgram(amount, sourceId) {
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`
  return [
    { do: 'chooseOption', chooser: 'you', bind: 'fabricate', prompt: `Fabricate ${amount}: choose one.`,
      from: { values: [
        { value: 'counters', label: `Put ${plural(amount, '+1/+1 counter')} on it` },
        { value: 'tokens', label: `Create ${plural(amount, 'Servo')}` },
      ] } },
    { do: 'if', condition: { chosen: 'fabricate', value: 'counters' }, then: [{ op: 'addCounters',
      objects: { card: sourceId, where: { types: ['Creature'] } }, counterType: '+1/+1', amount }] },
    { do: 'if', condition: { chosen: 'fabricate', value: 'tokens' }, then: [{ op: 'createTokens', amount,
      spec: { tokenName: 'Servo', count: amount, tokenDefinition: { typeLine: 'Token Artifact Creature — Servo', power: 1, toughness: 1, colors: [], keywords: [] } } }] },
  ]
}

// Recover: when a creature is put into your graveyard, pay the Recover cost
// to return this card to your hand, or exile it.
export function recoverProgram(card) {
  const MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless']
  const entries = Object.entries(getCardSpell(card)?.castOptions.recover ?? {})
  const valid = entries.length > 0 && entries.every(([key, value]) => MANA_KEYS.includes(key)
    && Number.isSafeInteger(value) && value >= 0 && value <= 99)
  const name = String(card.name ?? 'this card').slice(0, 120)
  return [{ do: 'if', condition: { cardIn: { card: card.id, zone: 'graveyard', player: 'you' } }, then: valid
    ? [{ do: 'payCost', payer: 'you', mana: Object.fromEntries(entries.filter(([, value]) => value > 0)),
      prompt: `Recover: pay to return ${name} to your hand, or exile it.`, payLabel: 'Pay Recover',
      declineLabel: 'Exile it', then: [{ op: 'moveGraveyardCard', card: card.id, to: 'hand' }],
      else: [{ op: 'mark', mark: 'exiledFromGraveyard', card: card.id }] }]
    : [{ do: 'fail', error: 'The Recover choice is no longer available.' }] }]
}

// Evolve: put a +1/+1 counter on the creature if the entering creature has
// greater power or toughness.
export function evolveProgram(targetId, entrantId, lastPower, lastToughness) {
  const last = (value) => Number.isSafeInteger(value) ? { lastKnown: value } : {}
  return [{ do: 'if', condition: { all: [
    { objects: { card: targetId }, match: { types: ['Creature'] } },
    // The entering creature, if it's still on the battlefield, is a creature.
    { any: [{ not: { objects: { card: entrantId }, match: {} } },
      { objects: { card: entrantId }, match: { types: ['Creature'] } }] },
    // Its power or toughness (last known if it left) is greater.
    { any: [
      { compare: { powerOf: { card: entrantId, ...last(lastPower) } }, is: 'gt', to: { powerOf: { card: targetId } } },
      { compare: { toughnessOf: { card: entrantId, ...last(lastToughness) } }, is: 'gt',
        to: { toughnessOf: { card: targetId } } },
    ] },
  ] }, then: [{ op: 'addCounters', objects: { card: targetId, where: { types: ['Creature'] } },
    counterType: '+1/+1', amount: 1 },
    { op: 'mark', mark: 'creatureEvolved', card: targetId }] }]
}

// Cumulative upkeep: put an age counter on it, then pay the cost once for each
// age counter (mana, or life), or sacrifice it.
export function cumulativeUpkeepProgram(cost, name) {
  const AGE = { counters: 'age', of: { lookup: 'battlefield' } }
  // B16: the payment (or not) is an event ("whenever you pay this enchantment's cumulative upkeep"); {S} is paid with snow mana.
  const paid = { op: 'mark', mark: 'cumulativeUpkeepPaid', objects: { source: true } }
  const sacrifice = [{ op: 'mark', mark: 'cumulativeUpkeepNotPaid', objects: { source: true } }, { op: 'sacrifice', objects: { source: true } }]
  const addAge = { op: 'mark', mark: 'ageCounterAdded', objects: { source: true } }
  const MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'snow']
  if (cost && Number.isSafeInteger(cost.life) && cost.life > 0) {
    const life = { times: [cost.life, AGE] }
    const choose = (values) => ({ do: 'chooseOption', chooser: 'you', bind: 'upkeep',
      prompt: 'Pay {n} life for Cumulative upkeep, or sacrifice this permanent.', number: life,
      from: { values } })
    const pay = { value: 'pay', label: 'Pay {n} life' }
    const sacrificeOption = { value: 'sacrifice', label: 'Sacrifice it' }
    return [addAge,
      { do: 'if', condition: { compare: { lifeTotal: 'you' }, is: 'gte', to: life },
        then: [choose([pay, sacrificeOption])], else: [choose([sacrificeOption])] },
      { do: 'if', condition: { chosen: 'upkeep', value: 'pay' },
        then: [{ op: 'mark', mark: 'lifePaid', player: 'you', amount: life }, paid], else: sacrifice }]
  }
  const entries = Object.entries(cost ?? {})
  if (entries.length === 0 || !entries.every(([key, value]) => MANA_KEYS.includes(key)
    && Number.isSafeInteger(value) && value >= 0 && value <= 99)) {
    return [{ do: 'fail', error: `${name} needs a structured Cumulative upkeep cost.` }]
  }
  return [addAge, { do: 'payCost', payer: 'you', mana: Object.fromEntries(entries.filter(([, value]) => value > 0)),
    times: AGE, cumulativeUpkeep: true, prompt: 'Pay the Cumulative upkeep cost for each age counter, or sacrifice this permanent.',
    payLabel: 'Pay', declineLabel: 'Sacrifice it', then: [paid], else: sacrifice }]
}

// Extort: you may pay {W/B}; if you do, each opponent loses 1 life and you
// gain that much life.
export const EXTORT_PROGRAM = [{ do: 'payCost', payer: 'you', mana: { hybrid: [['white', 'black']] },
  prompt: 'Extort: you may pay {W/B}.', payLabel: 'Pay', declineLabel: 'Decline', then: [
    { do: 'require', condition: { playerExists: 'you' }, error: 'The ability controller can no longer gain life.' },
    { do: 'require', condition: { compare: { times: [{ countPlayers: 'opponents' }, 1] }, is: 'lte', to: 10000 },
      error: 'The life gain amount exceeds the supported limit.' },
    { op: 'loseLife', players: 'opponents', amount: 1, error: 'An opponent cannot lose that much life.' },
    { op: 'gainLife', players: 'you', amount: { times: [{ countPlayers: 'opponents' }, 1] } },
  ] }]

// Haunt: when this dies (or the haunt spell resolves), exile it haunting a
// creature you choose.
export function hauntInstruction(cardId) {
  return { type: 'effectProgram', program: [
    { do: 'chooseObjects', chooser: 'you', from: { controller: 'you', types: ['Creature'], excludeCard: cardId },
      min: 1, max: 1, bind: 'haunted', prompt: 'Haunt: choose a creature you control to haunt.' },
    { do: 'if', condition: { bound: 'haunted' },
      then: [{ op: 'mark', mark: 'haunting', card: cardId, cardsFrom: 'haunted' }] },
  ] }
}

// The Tabernacle at Pendrell Vale: each creature's upkeep, pay {1} or destroy it.
export function tabernacleUpkeepInstruction(cardId, name) {
  return { type: 'effectProgram', program: [{ do: 'if',
    condition: { objects: { card: String(cardId ?? '') }, match: { types: ['Creature'] } },
    then: [{ do: 'payCost', payer: 'you', mana: { generic: 1 },
      prompt: `Pay {1} or destroy ${String(name).slice(0, 120)}.`,
      payLabel: 'Pay {1}', declineLabel: 'Destroy this creature', then: [],
      else: [{ op: 'destroy', objects: { card: String(cardId ?? '') }, creaturesOnly: true }] }] }] }
}

// Annihilator N: the defending player sacrifices N permanents (all of them if
// they have fewer).
export function annihilatorInstruction(amount, seat) {
  if (!Number.isSafeInteger(seat) || !Number.isSafeInteger(amount) || amount <= 0) {
    return { type: 'effectProgram', program: [] }
  }
  const count = Math.min(amount, 100)
  return { type: 'effectProgram', program: [{ do: 'if', condition: { playerExists: { seat } }, then: [
    { do: 'chooseObjects', chooser: { seat }, from: { controller: { seat } }, min: count, max: count,
      bind: 'annihilated', prompt: `Annihilator ${amount}: choose ${amount} permanent${amount === 1 ? '' : 's'} to sacrifice.` },
    { op: 'sacrifice', objects: { binding: 'annihilated' } },
  ] }] }
}

export const IMPENDING_PROGRAM = [{ op: 'mark', mark: 'impendingCounterRemoved', objects: { source: true } }]
export const UNLEASH_PROGRAM = [{ do: 'may', chooser: 'you',
  prompt: 'You may put a +1/+1 counter on this creature. If it has a +1/+1 counter, it cannot block.',
  yesLabel: 'Add a +1/+1 counter', noLabel: 'Decline',
  then: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } },
    counterType: '+1/+1', amount: 1 }] }]
export const GRAFT_PROGRAM = [{ do: 'if', condition: { all: [
  { objects: { source: true }, match: { counters: { type: '+1/+1', count: { gte: 1 } } } },
  { objects: { card: { slot: 'targetCardId' } }, match: { types: ['Creature'] } },
] }, then: [{ do: 'may', chooser: 'you',
  prompt: 'You may move a +1/+1 counter from this creature onto the entering creature.',
  yesLabel: 'Move a +1/+1 counter', noLabel: 'Decline',
  then: [
    { op: 'removeCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 },
    { op: 'addCounters', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } },
      counterType: '+1/+1', amount: 1 },
  ] }] }]
const ECHO_MANA_KEYS = new Set(['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'])

// Echo: pay the Echo cost or sacrifice the permanent; either way the Echo is
// no longer due.
export function echoInstruction(card, seats = null, turnState = null, seatId = null) {
  const name = String(card?.name ?? 'The permanent').slice(0, 120)
  const hasFreeEcho = hasEchoZeroAlternative(seats, turnState, seatId, cardHasRule, hasLostAllAbilities)
  const wrapFreeEcho = (steps) => (hasFreeEcho
    ? [{
      do: 'may',
      chooser: 'you',
      prompt: `Pay {0} instead of ${name}'s Echo cost?`,
      yesLabel: 'Pay {0}',
      noLabel: 'Pay normal Echo',
      then: [{ op: 'mark', mark: 'echoPaid', objects: { source: true } }],
      else: steps,
    }]
    : steps)
  // B16: an authored Echo cost that isn't mana (card-script-fields/b16-auras-keywords-upkeep.mjs).
  const authoredEcho = getCardSpellDefinition(card)?.echoProgram
  if (Array.isArray(authoredEcho) && authoredEcho.length > 0) {
    return { type: 'effectProgram', program: [{ op: 'mark', mark: 'echoResolved', objects: { source: true } }, ...wrapFreeEcho(structuredClone(authoredEcho))] }
  }
  const entries = Object.entries(card?.keywordCosts?.Echo ?? {})
  const valid = entries.length > 0 && entries.every(([key, value]) =>
    ECHO_MANA_KEYS.has(key) && Number.isSafeInteger(value) && value >= 0 && value <= 99)
  if (!valid) return { type: 'effectProgram', program: [{ do: 'fail', error: `${name} needs a structured Echo cost.` }] }
  return { type: 'effectProgram', program: [
    { op: 'mark', mark: 'echoResolved', objects: { source: true } },
    ...wrapFreeEcho([{ do: 'payCost', payer: 'you', mana: Object.fromEntries(entries.filter(([, value]) => value > 0)),
      prompt: `Pay the Echo cost of ${name}, or sacrifice it.`, payLabel: 'Pay Echo', declineLabel: 'Sacrifice',
      then: [{ op: 'mark', mark: 'echoPaid', objects: { source: true } }], else: [{ op: 'sacrifice', objects: { source: true } }] }]),
  ] }
}
