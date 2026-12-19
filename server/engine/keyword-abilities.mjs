// Portable keyword ability records that have an engine expansion produce one
// of the native ability kinds (static or triggered).

import { wardPaymentProgram } from './common-programs.mjs'

const STATIC_KEYWORDS = new Set(['Flying', 'Haste', 'Trample', 'Vigilance', 'Reach',
  'Menace', 'First Strike', 'Lifelink', 'Deathtouch', 'Defender', 'Double Strike',
  'Indestructible', 'Hexproof', 'Flash', 'Fear', 'Shadow', 'Shroud', 'Horsemanship', 'Infect', 'Flanking',
  'Intimidate', 'Skulk', 'Devoid', 'Training', 'Toxic', 'Wither', 'Decayed'])
const LANDWALK_KEYWORDS = new Map([
  ['island', 'Islandwalk'],
  ['swamp', 'Swampwalk'],
  ['forest', 'Forestwalk'],
  ['mountain', 'Mountainwalk'],
  ['plains', 'Plainswalk'],
  ['desert', 'Desertwalk'],
  ['land.legendary:legendary land', 'Legendary landwalk'],
  ['land.nonbasic:nonbasic land', 'Nonbasic landwalk'],
  ['land.snow:snow land', 'Snow landwalk'],
  ['forest.snow:snow forest', 'Snow Forestwalk'],
  ['plains.snow:snow plains', 'Snow Plainswalk'],
  ['swamp.snow:snow swamp', 'Snow Swampwalk'],
])
const PROTECTION_COLORS = new Map([
  ['white', 'White'],
  ['blue', 'Blue'],
  ['black', 'Black'],
  ['red', 'Red'],
  ['green', 'Green'],
])
const SPECIAL_PROTECTION_KEYWORDS = new Map([
  ['protection from each color', [...PROTECTION_COLORS.values()].map((color) => `Protection from ${color}`)],
  ['protection from everything', ['Protection from Everything']],
])
const PROTECTION_TYPE_QUALIFIERS = new Map([
  ['artifact', 'Protection from artifacts'],
  ['creature', 'Protection from creatures'],
  ['enchantment', 'Protection from enchantments'],
  ['planeswalker', 'Protection from planeswalkers'],
  ['instant', 'Protection from instants'],
  ['land', 'Protection from lands'],
  ['snow', 'Protection from snow'],
])
const PROTECTION_CREATURE_SUBTYPES = new Map([
  ['angel', ['angels', 'Angel']], ['archon', ['archons', 'Archon']],
  ['assassin', ['assassins', 'Assassin']], ['beast', ['beasts', 'Beast']],
  ['cleric', ['clerics', 'Cleric']], ['coyote', ['coyotes', 'Coyote']],
  ['demon', ['demons', 'Demon']], ['dragon', ['dragons', 'Dragon']],
  ['elf', ['elves', 'Elf']], ['goblin', ['goblins', 'Goblin']],
  ['homarid', ['homarids', 'Homarid']], ['human', ['humans', 'Human']],
  ['kavu', ['kavus', 'Kavu']], ['robot', ['robots', 'Robot']],
  ['spirit', ['spirits', 'Spirit']], ['vampire', ['vampires', 'Vampire']],
  ['werewolf', ['werewolves', 'Werewolf']], ['wizard', ['wizards', 'Wizard']],
  ['zombie', ['zombies', 'Zombie']],
])

export function expandKeywordAbility(ability, sourceCardId, event = null) {
  if (ability?.kind !== 'keyword' || typeof ability.keyword !== 'string' || typeof sourceCardId !== 'string') return null
  if (ability.keyword.toLocaleLowerCase('en') === 'prowess') {
    return {
      kind: 'triggered',
      eventType: 'noncreature-spell-cast',
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: 1, toughness: 1, duration: 'untilEndOfTurn' }] }],
    }
  }
  // Undying and Persist: when this creature dies, if it had no +1/+1
  // (-1/-1) counter on it, return it under its owner's control with one.
  // The producer checks the counters on the death event.
  const returning = { undying: 'plusOne', persist: 'minusOne' }[ability.keyword.toLocaleLowerCase('en')]
  if (returning) {
    return {
      kind: 'triggered',
      eventType: 'creature-died',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', targetCardId: 'eventCard', program: [
        { op: 'mark', mark: 'returnedWithCounter', card: { slot: 'targetCardId' }, data: { counterType: returning } },
      ] }],
    }
  }
  // Fading and Vanishing: at the beginning of your upkeep, remove a fade or
  // time counter (Fading sacrifices the permanent when it can't; Vanishing
  // sacrifices it when the last one is removed). The counters it enters with
  // are handled on entry.
  const tick = { fading: 'fadingTick', vanishing: 'vanishingTick' }[ability.keyword.toLocaleLowerCase('en')]
  if (tick) {
    return {
      kind: 'triggered',
      eventType: 'upkeep-begins',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: tick, objects: { source: true } }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'exalted') {
    return {
      kind: 'triggered',
      eventType: 'creature-attacks-alone',
      instructions: [{ type: 'effectProgram', eventCardId: 'eventCard',
        program: [{ op: 'modify', objects: { card: { slot: 'eventCardId' } },
          power: 1, toughness: 1, duration: 'untilEndOfTurn' }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'afterlife') {
    const amount = Array.isArray(ability.parameters) && ability.parameters.length === 1
      ? Number(ability.parameters[0])
      : 0
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999) return null
    return {
      kind: 'triggered',
      eventType: 'creature-died',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', program: [{ op: 'createTokens', amount, token: {
        // 702.135a: "a 1/1 white and black Spirit creature token with flying" (KL1: was white only).
        name: 'Spirit', typeLine: 'Token Creature — Spirit', power: 1, toughness: 1,
        colors: ['W', 'B'], keywords: ['Flying'], oracleText: '',
      } }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'afflict') {
    const amount = Array.isArray(ability.parameters) && ability.parameters.length === 1
      ? Number(ability.parameters[0])
      : 0
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999) return null
    return {
      kind: 'triggered',
      eventType: 'creature-becomes-blocked',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', targetSeatId: 'eventDefenderSeat',
        program: [{ op: 'loseLife', players: { seat: { slot: 'targetSeatId' } }, amount }] }],
    }
  }
  // Frenzy N: whenever this creature attacks and isn't blocked, it gets
  // +N/+0 until end of turn.
  if (ability.keyword.toLocaleLowerCase('en') === 'frenzy') {
    const amount = Array.isArray(ability.parameters) && ability.parameters.length === 1
      ? Number(ability.parameters[0])
      : 0
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999) return null
    return {
      kind: 'triggered',
      eventType: 'attacker-unblocked',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: amount, duration: 'untilEndOfTurn' }] }],
    }
  }
  // Poisonous N: whenever this creature deals combat damage to a player, that
  // player gets N poison counters.
  if (ability.keyword.toLocaleLowerCase('en') === 'poisonous') {
    const amount = Array.isArray(ability.parameters) && ability.parameters.length === 1
      ? Number(ability.parameters[0])
      : 0
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999) return null
    return {
      kind: 'triggered',
      eventType: 'damage-dealt',
      filterSourceCardId: sourceCardId,
      filterPlayerDamage: true,
      instructions: [{ type: 'effectProgram', targetSeatId: 'eventTargetSeat',
        program: [{ op: 'addPoison', players: { seat: { slot: 'targetSeatId' } }, amount }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'bushido') {
    const amount = Array.isArray(ability.parameters) && ability.parameters.length === 1
      ? Number(ability.parameters[0])
      : 0
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999
      || !['creature-blocks', 'creature-becomes-blocked'].includes(event?.type)) return null
    return {
      kind: 'triggered',
      eventType: event.type,
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: amount, toughness: amount, duration: 'untilEndOfTurn' }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'rampage') {
    const amount = Array.isArray(ability.parameters) && ability.parameters.length === 1
      ? Number(ability.parameters[0])
      : 0
    const blockerCount = event?.blockerCount
    const bonus = Number.isSafeInteger(amount) && amount > 0 && amount <= 999
      && Number.isSafeInteger(blockerCount) && blockerCount > 1
      ? amount * (blockerCount - 1)
      : 0
    if (!Number.isSafeInteger(bonus) || bonus < 1 || bonus > 999) return null
    return {
      kind: 'triggered',
      eventType: 'creature-becomes-blocked',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: bonus, toughness: bonus, duration: 'untilEndOfTurn' }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'dethrone') {
    return {
      kind: 'triggered',
      eventType: 'dethrone-triggered',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', eventCardId: 'eventCard',
        program: [{ op: 'addCounters', objects: { card: { slot: 'eventCardId' } },
          counterType: '+1/+1', amount: 1 }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'melee') {
    const amount = event?.opponentCount
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999
      || event?.type !== 'melee-triggered') return null
    return {
      kind: 'triggered',
      eventType: 'melee-triggered',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: amount, toughness: amount, duration: 'untilEndOfTurn' }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'ingest') {
    return {
      kind: 'triggered',
      eventType: 'damage-dealt',
      filterSourceCardId: sourceCardId,
      filterPlayerDamage: true,
      filterCombatDamage: true,
      instructions: [{ type: 'effectProgram', targetSeatId: 'eventTargetSeat',
        program: [{ op: 'exileFromLibrary', player: { seat: { slot: 'targetSeatId' } }, reason: 'ingest' }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'renown') {
    const amount = Array.isArray(ability.parameters) && ability.parameters.length === 1
      ? Number(ability.parameters[0])
      : 0
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999) return null
    return {
      kind: 'triggered',
      eventType: 'damage-dealt',
      filterSourceCardId: sourceCardId,
      filterPlayerDamage: true,
      filterCombatDamage: true,
      instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'renowned',
        objects: { source: true }, amount }] }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'battle cry') {
    const attackingCardIds = Array.isArray(event?.attackingCardIds)
      ? event.attackingCardIds.filter((cardId) => typeof cardId === 'string' && cardId !== sourceCardId)
      : []
    if (event?.type !== 'creature-attacked' || event.cardId !== sourceCardId
      || attackingCardIds.length === 0) return null
    return {
      kind: 'triggered',
      eventType: 'creature-attacked',
      filterCardId: sourceCardId,
      instructions: [{ type: 'effectProgram', program: attackingCardIds.map((cardId) => ({
        op: 'modify', objects: { card: cardId }, power: 1, toughness: 0, duration: 'untilEndOfTurn',
      })) }],
    }
  }
  if (ability.keyword.toLocaleLowerCase('en') === 'ward') {
    const amount = Array.isArray(ability.parameters) && ability.parameters.length === 1
      ? Number(ability.parameters[0])
      : 0
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999
      || !['spell-cast', 'spell-targeted', 'ability-targeted'].includes(event?.type)
      || event.targetCardId !== sourceCardId || !Number.isSafeInteger(event.seatId)
      || !Number.isSafeInteger(event.stackObjectId) && typeof event.stackObjectId !== 'string'
      || event.seatId === event.controllerSeatId) return null
    return {
      kind: 'triggered',
      eventType: event.type,
      filterTargetCardId: sourceCardId,
      filterSeatId: event.seatId,
      instructions: [wardPaymentProgram(event.stackObjectId, event.seatId, amount)],
    }
  }
  const landwalk = ability.keyword.toLocaleLowerCase('en') === 'landwalk'
    && Array.isArray(ability.parameters) && ability.parameters.length > 0
    && ability.parameters.every((parameter) => typeof parameter === 'string')
    ? LANDWALK_KEYWORDS.get(ability.parameters.join(':').toLocaleLowerCase('en'))
    : null
  const specialProtection = SPECIAL_PROTECTION_KEYWORDS.get(ability.keyword.toLocaleLowerCase('en'))
  const allCreatureTypes = ability.keyword.toLocaleLowerCase('en') === 'changeling'
  const protectionType = ability.keyword.toLocaleLowerCase('en') === 'protection'
    && Array.isArray(ability.parameters) && ability.parameters.length === 1
    ? PROTECTION_TYPE_QUALIFIERS.get(ability.parameters[0].toLocaleLowerCase('en'))
    : null
  const protectionCreatureSubtype = ability.keyword.toLocaleLowerCase('en') === 'protection'
    && Array.isArray(ability.parameters) && ability.parameters.length === 1
    ? PROTECTION_CREATURE_SUBTYPES.get(ability.parameters[0].toLocaleLowerCase('en'))?.[0]
    : null
  const protectionColor = PROTECTION_COLORS.get(
    /^protection from (white|blue|black|red|green)$/i.exec(ability.keyword)?.[1]?.toLocaleLowerCase('en'))
  const keywords = specialProtection ?? [protectionType
    ?? (protectionCreatureSubtype
      ? `Protection from ${protectionCreatureSubtype[0].toLocaleUpperCase('en')}${protectionCreatureSubtype.slice(1)}`
      : null)
    ?? landwalk
    ?? (protectionColor ? `Protection from ${protectionColor}` : null)
    ?? (STATIC_KEYWORDS.has(ability.keyword) ? ability.keyword : null)].filter(Boolean)
  if (allCreatureTypes) {
    return { kind: 'static', affected: { cardIds: [sourceCardId] }, allCreatureTypes: true }
  }
  if (keywords.length === 0) return null
  return {
    kind: 'static',
    affected: { cardIds: [sourceCardId] },
    addKeywords: keywords,
    ...(keywords.includes('Devoid') ? { setColors: [] } : {}),
  }
}
