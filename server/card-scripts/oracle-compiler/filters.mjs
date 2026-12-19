// Clean-room English object-filter & target-declaration parser for Scryfall Oracle text.
// Produces validated native `OBJECT_FILTER` objects (server/engine/filters.mjs)
// and `targets` entries (server/engine/card-script-validator.mjs).

import { COLOR_WORD_TO_LETTER, parseSmallInt } from './mana.mjs'

const CARD_TYPES = Object.freeze({
  creature: 'Creature',
  creatures: 'Creature',
  artifact: 'Artifact',
  artifacts: 'Artifact',
  enchantment: 'Enchantment',
  enchantments: 'Enchantment',
  land: 'Land',
  lands: 'Land',
  planeswalker: 'Planeswalker',
  planeswalkers: 'Planeswalker',
  battle: 'Battle',
  battles: 'Battle',
  instant: 'Instant',
  instants: 'Instant',
  sorcery: 'Sorcery',
  sorceries: 'Sorcery',
})

const FILTER_KEYWORDS = new Set([
  'flying', 'first strike', 'double strike', 'deathtouch', 'defender', 'flash',
  'haste', 'hexproof', 'indestructible', 'lifelink', 'menace', 'reach', 'shroud',
  'trample', 'vigilance', 'fear', 'intimidate', 'shadow', 'skulk', 'prowess',
  'infect', 'wither', 'toxic', 'ward',
])

// Common creature/permanent subtypes (singular -> canonical TitleCase)
const COMMON_PLURAL_TO_SINGULAR = Object.freeze({
  allies: 'Ally', angels: 'Angel', apes: 'Ape', archers: 'Archer', archons: 'Archon',
  artificers: 'Artificer', assassins: 'Assassin', auras: 'Aura', avatars: 'Avatar',
  barbarians: 'Barbarian', bards: 'Bard', bats: 'Bat', bears: 'Bear', beasts: 'Beast',
  berserkers: 'Berserker', birds: 'Bird', boars: 'Boar', cats: 'Cat', centaurs: 'Centaur',
  citizens: 'Citizen', clerics: 'Cleric', constructs: 'Construct', crabs: 'Crab',
  demons: 'Demon', devils: 'Devil', dinosaurs: 'Dinosaur', dogs: 'Dog', dragons: 'Dragon',
  drakes: 'Drake', druids: 'Druid', dwarves: 'Dwarf', elders: 'Elder', elementals: 'Elemental',
  elephants: 'Elephant', elves: 'Elf', equipments: 'Equipment', faeries: 'Faerie',
  fishes: 'Fish', foods: 'Food', forests: 'Forest', foxes: 'Fox', frogs: 'Frog',
  fungi: 'Fungus', funguses: 'Fungus', giants: 'Giant', gnomes: 'Gnome', goblins: 'Goblin',
  gods: 'God', golems: 'Golem', gorgons: 'Gorgon', griffins: 'Griffin', halflings: 'Halfling',
  horrors: 'Horror', horses: 'Horse', humans: 'Human', hydras: 'Hydra', illusions: 'Illusion',
  imps: 'Imp', insects: 'Insect', islands: 'Island', knights: 'Knight', kobolds: 'Kobold',
  kors: 'Kor', krakens: 'Kraken', lizards: 'Lizard', merfolk: 'Merfolk', mercenaries: 'Mercenary',
  minotaurs: 'Minotaur', monks: 'Monk', mounts: 'Mount', mountains: 'Mountain', mice: 'Mouse',
  mutants: 'Mutant', myr: 'Myr', nightmares: 'Nightmare', ninjas: 'Ninja', nobles: 'Noble',
  octopuses: 'Octopus', ogres: 'Ogre', oozes: 'Ooze', orcs: 'Orc', otters: 'Otter',
  pegasi: 'Pegasus', phoenixes: 'Phoenix', phyrexians: 'Phyrexian', pirates: 'Pirate',
  plains: 'Plains', plants: 'Plant', rabbits: 'Rabbit', rats: 'Rat', rebels: 'Rebel',
  rhinos: 'Rhino', rogues: 'Rogue', sagas: 'Saga', salamanders: 'Salamander', samurai: 'Samurai',
  saprolings: 'Saproling', satyrs: 'Satyr', scarecrows: 'Scarecrow', scorpions: 'Scorpion',
  scouts: 'Scout', serpents: 'Serpent', shades: 'Shade', shamans: 'Shaman', shapeshifters: 'Shapeshifter',
  sharks: 'Shark', sheep: 'Sheep', skeletons: 'Skeleton', slivers: 'Sliver', snakes: 'Snake',
  soldiers: 'Soldier', sphinxes: 'Sphinx', spiders: 'Spider', spirits: 'Spirit',
  squirrels: 'Squirrel', swamps: 'Swamp', thopters: 'Thopter', thrulls: 'Thrull',
  treasures: 'Treasure', treefolk: 'Treefolk', trolls: 'Troll', turtles: 'Turtle',
  unicorns: 'Unicorn', vampires: 'Vampire', vehicles: 'Vehicle', walls: 'Wall',
  warlocks: 'Warlock', warriors: 'Warrior', werewolves: 'Werewolf', whales: 'Whale',
  wizards: 'Wizard', wolves: 'Wolf', wurms: 'Wurm', zombies: 'Zombie',
  clues: 'Clue', bloods: 'Blood', maps: 'Map', deserts: 'Desert', gates: 'Gate',
  shrines: 'Shrine', caves: 'Cave', towns: 'Town', outlaws: 'Outlaw',
})

const NON_SUBTYPE_ADJECTIVES = new Set([
  'other', 'another', 'all', 'each', 'any', 'target', 'the', 'a', 'an', 'your',
  'attacking', 'blocking', 'blocked', 'unblocked', 'tapped', 'untapped',
  'token', 'nontoken', 'legendary', 'nonlegendary', 'historic', 'modified',
  'artifact', 'enchantment', 'creature', 'land', 'planeswalker', 'permanent',
  'nonland', 'noncreature', 'nonartifact', 'nonenchantment', 'nonbasic', 'basic',
  'white', 'blue', 'black', 'red', 'green', 'colorless', 'multicolored', 'monocolored',
  'nonwhite', 'nonblue', 'nonblack', 'nonred', 'nongreen', 'snow', 'equipped', 'enchanted',
  'facing', 'face-down', 'face-up', 'suspended', 'exiled', 'instant', 'sorcery',
  'spell', 'spells', 'card', 'cards', 'chosen', 'defending', 'opposing', 'single',
  'second', 'third', 'first', 'more', 'fewer', 'different', 'same',
])

function singularizeSubtype(word) {
  const lower = word.toLocaleLowerCase('en')
  if (Object.hasOwn(COMMON_PLURAL_TO_SINGULAR, lower)) return COMMON_PLURAL_TO_SINGULAR[lower]
  if (NON_SUBTYPE_ADJECTIVES.has(lower)) return null
  if (/^[A-Z][a-z]+$/.test(word)) return word
  return null
}

/**
 * Parse a battlefield/zone object description phrase (WITHOUT leading "target" or "a/an/each/all")
 * into a validated native `OBJECT_FILTER` (server/engine/filters.mjs), or `null` if unrecognized.
 *
 * Examples:
 *  - "creature" -> { types: ['Creature'] }
 *  - "creature you control" -> { types: ['Creature'], controller: 'you' }
 *  - "other creatures you control" -> { types: ['Creature'], controller: 'you', another: true }
 *  - "nonland permanent an opponent controls" -> { not: { types: ['Land'] }, controller: 'opponents' }
 *  - "tapped creature with power 3 or less" -> { types: ['Creature'], tapped: true, power: { lte: 3 } }
 *  - "artifact or enchantment" -> { anyTypes: ['Artifact', 'Enchantment'] }
 *  - "nonblack creature" -> { types: ['Creature'], not: { hasColor: 'B' } }
 */
export function parseObjectFilter(rawPhrase, { allowCardWord = false, xExpr = null } = {}) {
  let s = String(rawPhrase ?? '').trim().replace(/\.$/, '')
  if (!s) return null

  const filter = {}
  const notClauses = []

  // Strip optional trailing "on the battlefield"
  s = s.replace(/\s+on the battlefield$/i, '').trim()

  // Combined trailing suffix loop: handles BOTH "creatures you control with flying"
  // AND "creatures with flying you control" in any order!
  for (let i = 0; i < 5; i += 1) {
    let matched = false
    if (/\s+you control$/i.test(s)) {
      filter.controller = 'you'
      s = s.replace(/\s+you control$/i, '').trim()
      matched = true
    } else if (/\s+(?:an opponent controls|your opponents control|opponents control|you don't control)$/i.test(s)) {
      filter.controller = 'opponents'
      s = s.replace(/\s+(?:an opponent controls|your opponents control|opponents control|you don't control)$/i, '').trim()
      matched = true
    } else if (/\s+defending player controls$/i.test(s)) {
      filter.controller = 'defending'
      s = s.replace(/\s+defending player controls$/i, '').trim()
      matched = true
    } else if (/\s+you own$/i.test(s)) {
      filter.owner = 'you'
      s = s.replace(/\s+you own$/i, '').trim()
      matched = true
    }
    const withStatXLte = !matched && xExpr && /\s+with (power|toughness|mana value) X or less$/i.exec(s)
    if (withStatXLte) {
      const stat = withStatXLte[1].toLocaleLowerCase('en') === 'mana value' ? 'manaValue' : withStatXLte[1].toLocaleLowerCase('en')
      filter.statCompare = { stat, compare: 'lte', to: structuredClone(xExpr) }
      s = s.slice(0, withStatXLte.index).trim()
      matched = true
    }
    const withStatXGte = !matched && xExpr && /\s+with (power|toughness|mana value) X or greater$/i.exec(s)
    if (withStatXGte) {
      const stat = withStatXGte[1].toLocaleLowerCase('en') === 'mana value' ? 'manaValue' : withStatXGte[1].toLocaleLowerCase('en')
      filter.statCompare = { stat, compare: 'gte', to: structuredClone(xExpr) }
      s = s.slice(0, withStatXGte.index).trim()
      matched = true
    }
    const withPowerLte = !matched && /\s+with power (\d+) or less$/i.exec(s)
    if (withPowerLte) {
      filter.power = { ...(filter.power ?? {}), lte: Number(withPowerLte[1]) }
      s = s.slice(0, withPowerLte.index).trim()
      matched = true
    }
    const withPowerGte = !matched && /\s+with power (\d+) or greater$/i.exec(s)
    if (withPowerGte) {
      filter.power = { ...(filter.power ?? {}), gte: Number(withPowerGte[1]) }
      s = s.slice(0, withPowerGte.index).trim()
      matched = true
    }
    const withToughLte = !matched && /\s+with toughness (\d+) or less$/i.exec(s)
    if (withToughLte) {
      filter.toughness = { ...(filter.toughness ?? {}), lte: Number(withToughLte[1]) }
      s = s.slice(0, withToughLte.index).trim()
      matched = true
    }
    const withToughGte = !matched && /\s+with toughness (\d+) or greater$/i.exec(s)
    if (withToughGte) {
      filter.toughness = { ...(filter.toughness ?? {}), gte: Number(withToughGte[1]) }
      s = s.slice(0, withToughGte.index).trim()
      matched = true
    }
    const withMvLte = !matched && /\s+with mana value (\d+) or less$/i.exec(s)
    if (withMvLte) {
      filter.manaValueAtMost = Number(withMvLte[1])
      s = s.slice(0, withMvLte.index).trim()
      matched = true
    }
    const withMvGte = !matched && /\s+with mana value (\d+) or greater$/i.exec(s)
    if (withMvGte) {
      filter.manaValueAtLeast = Number(withMvGte[1])
      s = s.slice(0, withMvGte.index).trim()
      matched = true
    }
    const withMvEq = !matched && /\s+with mana value (\d+)$/i.exec(s)
    if (withMvEq) {
      filter.manaValueIs = Number(withMvEq[1])
      s = s.slice(0, withMvEq.index).trim()
      matched = true
    }
    const withKw = !matched && /\s+with (flying|first strike|double strike|deathtouch|defender|haste|hexproof|indestructible|lifelink|menace|reach|trample|vigilance)$/i.exec(s)
    if (withKw) {
      filter.hasKeyword = withKw[1].toLocaleLowerCase('en')
      s = s.slice(0, withKw.index).trim()
      matched = true
    }
    const withoutKw = !matched && /\s+without (flying|first strike|double strike|deathtouch|defender|haste|hexproof|indestructible|lifelink|menace|reach|trample|vigilance)$/i.exec(s)
    if (withoutKw) {
      filter.lacksKeyword = withoutKw[1].toLocaleLowerCase('en')
      s = s.slice(0, withoutKw.index).trim()
      matched = true
    }
    const withCounter = !matched && /\s+(?:with|that has) (?:a|an) (\+1\/\+1|-1\/-1|−1\/−1) counter on (?:it|them)$/i.exec(s)
    if (withCounter) {
      const cType = withCounter[1].replace(/−/g, '-')
      filter.counters = { type: cType, count: { gte: 1 } }
      s = s.slice(0, withCounter.index).trim()
      matched = true
    }
    const thatIsTwoCol = !matched && /\s+that's (white|blue|black|red|green) or (white|blue|black|red|green)$/i.exec(s)
    if (thatIsTwoCol) {
      const c1 = COLOR_WORD_TO_LETTER[thatIsTwoCol[1].toLocaleLowerCase('en')]
      const c2 = COLOR_WORD_TO_LETTER[thatIsTwoCol[2].toLocaleLowerCase('en')]
      filter.anyOf = [...(filter.anyOf ?? []), { hasColor: c1 }, { hasColor: c2 }]
      s = s.slice(0, thatIsTwoCol.index).trim()
      matched = true
    }
    const withTwoKw = !matched && /\s+with (flying|reach|first strike|double strike|deathtouch|haste|trample|vigilance|lifelink|menace) or (flying|reach|first strike|double strike|deathtouch|haste|trample|vigilance|lifelink|menace)$/i.exec(s)
    if (withTwoKw) {
      filter.anyOf = [...(filter.anyOf ?? []), { hasKeyword: withTwoKw[1].toLocaleLowerCase('en') }, { hasKeyword: withTwoKw[2].toLocaleLowerCase('en') }]
      s = s.slice(0, withTwoKw.index).trim()
      matched = true
    }
    if (!matched && /\s+that was dealt damage this turn$/i.test(s)) {
      filter.dealtDamageThisTurn = true
      s = s.replace(/\s+that was dealt damage this turn$/i, '').trim()
      matched = true
    }
    if (!matched) break
  }

  // Strip optional trailing "card" / "cards" if allowCardWord
  if (allowCardWord) {
    s = s.replace(/\s+cards?$/i, '').trim()
  }

  // Leading prefix modifiers (strip iteratively; allow comma between lowercase prefix adjectives like "nonartifact, nonblack creature")
  let changed = true
  while (changed) {
    changed = false
    s = s.replace(/^(non[a-z-]+|tapped|untapped|attacking|blocking|nontoken|token|legendary|nonlegendary|basic|nonbasic|snow|white|blue|black|red|green|colorless|multicolored),\s+/i, '$1 ')
    const tryPrefix = (re, fn) => {
      const m = re.exec(s)
      if (m) {
        fn(m)
        s = s.slice(m[0].length).trim()
        changed = true
      }
    }
    tryPrefix(/^(?:another|other)\s+/i, () => { filter.another = true })
    tryPrefix(/^tapped\s+/i, () => { filter.tapped = true })
    tryPrefix(/^untapped\s+/i, () => { filter.tapped = false })
    tryPrefix(/^attacking or blocking\s+/i, () => {
      filter.anyOf = [...(filter.anyOf ?? []), { attacking: true }, { blocking: true }]
    })
    tryPrefix(/^attacking\s+/i, () => { filter.attacking = true })
    tryPrefix(/^blocking\s+/i, () => { filter.blocking = true })
    tryPrefix(/^blocked\s+/i, () => { filter.blocked = true })
    tryPrefix(/^nontoken\s+/i, () => { filter.token = false })
    tryPrefix(/^token\s+/i, () => { filter.token = true })
    tryPrefix(/^legendary\s+/i, () => { filter.supertypes = [...(filter.supertypes ?? []), 'Legendary'] })
    tryPrefix(/^nonlegendary\s+/i, () => { notClauses.push({ supertypes: ['Legendary'] }) })
    tryPrefix(/^basic\s+/i, () => { filter.supertypes = [...(filter.supertypes ?? []), 'Basic'] })
    tryPrefix(/^nonbasic\s+/i, () => { notClauses.push({ supertypes: ['Basic'] }) })
    tryPrefix(/^snow\s+/i, () => { filter.supertypes = [...(filter.supertypes ?? []), 'Snow'] })
    tryPrefix(/^historic\s+/i, () => { filter.historic = true })
    tryPrefix(/^modified\s+/i, () => { filter.modified = true })
    tryPrefix(/^enchanted\s+/i, () => { filter.enchanted = true })
    tryPrefix(/^equipped\s+/i, () => { filter.equipped = true })
    tryPrefix(/^commander\s+/i, () => { filter.commander = true })
    tryPrefix(/^colorless\s+/i, () => { filter.colorless = true })
    tryPrefix(/^multicolored\s+/i, () => { filter.multicolored = true })
    tryPrefix(/^monocolored\s+/i, () => { filter.multicolored = false; filter.colorless = false })
    tryPrefix(/^(white|blue|black|red|green) or (white|blue|black|red|green)\s+/i, (m) => {
      const c1 = COLOR_WORD_TO_LETTER[m[1].toLocaleLowerCase('en')]
      const c2 = COLOR_WORD_TO_LETTER[m[2].toLocaleLowerCase('en')]
      filter.anyOf = [...(filter.anyOf ?? []), { hasColor: c1 }, { hasColor: c2 }]
    })
    tryPrefix(/^(white|blue|black|red|green)\s+/i, (m) => {
      filter.hasColor = COLOR_WORD_TO_LETTER[m[1].toLocaleLowerCase('en')]
    })
    tryPrefix(/^non(white|blue|black|red|green)\s+/i, (m) => {
      notClauses.push({ hasColor: COLOR_WORD_TO_LETTER[m[1].toLocaleLowerCase('en')] })
    })
    tryPrefix(/^nonland\s+/i, () => { notClauses.push({ types: ['Land'] }) })
    tryPrefix(/^noncreature\s+/i, () => { notClauses.push({ types: ['Creature'] }) })
    tryPrefix(/^nonartifact\s+/i, () => { notClauses.push({ types: ['Artifact'] }) })
    tryPrefix(/^nonenchantment\s+/i, () => { notClauses.push({ types: ['Enchantment'] }) })
    tryPrefix(/^non-([A-Z][a-z]+)\s+/, (m) => { filter.lacksSubtype = m[1] })
    tryPrefix(/^artifact\s+(?=creatures?\b)/i, () => {
      filter.types = [...new Set([...(filter.types ?? []), 'Artifact'])]
    })
    tryPrefix(/^enchantment\s+(?=creatures?\b)/i, () => {
      filter.types = [...new Set([...(filter.types ?? []), 'Enchantment'])]
    })
  }

  // Core noun: single type, "X or Y", "X and Y", "X, Y, and Z", "permanent", "creature tokens", or "<Subtype> [creature]"
  const lower = s.toLocaleLowerCase('en')
  if (lower === 'permanent' || lower === 'permanents') {
    if (allowCardWord) {
      filter.anyTypes = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker']
    }
  } else if (allowCardWord && (lower === '' || lower === 'card' || lower === 'cards')) {
    // No extra type constraint needed
  } else if (lower === 'token' || lower === 'tokens') {
    filter.token = true
  } else if (lower === 'creature token' || lower === 'creature tokens') {
    filter.types = [...new Set([...(filter.types ?? []), 'Creature'])]
    filter.token = true
  } else if (lower === 'artifact token' || lower === 'artifact tokens') {
    filter.types = [...new Set([...(filter.types ?? []), 'Artifact'])]
    filter.token = true
  } else if (Object.hasOwn(CARD_TYPES, lower)) {
    filter.types = [...new Set([...(filter.types ?? []), CARD_TYPES[lower]])]
  } else if (/^[A-Za-z]+(?:,\s+[A-Za-z]+)*,?\s+(?:or|and|and\/or)\s+[A-Za-z]+$/i.test(s)) {
    const parts = s.split(/,\s+(?:or|and\/or|and)\s+|,\s+|\s+(?:or|and\/or|and)\s+/i).map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2 && parts.length <= 5) {
      const allTypes = parts.every((p) => Object.hasOwn(CARD_TYPES, p.toLocaleLowerCase('en')))
      if (allTypes && !filter.types) {
        filter.anyTypes = parts.map((p) => CARD_TYPES[p.toLocaleLowerCase('en')])
      } else {
        const branches = []
        let ok = true
        for (const p of parts) {
          const ct = CARD_TYPES[p.toLocaleLowerCase('en')]
          if (ct) {
            branches.push({ types: [ct] })
          } else {
            const sub = singularizeSubtype(p)
            if (!sub) { ok = false; break }
            branches.push({ subtype: sub })
          }
        }
        if (!ok) return null
        filter.anyOf = branches
      }
    } else {
      return null
    }
  } else if (/^([A-Z][a-z]+)\s+tokens?$/.test(s)) {
    const [, sub] = /^([A-Z][a-z]+)\s+tokens?$/.exec(s)
    if (NON_SUBTYPE_ADJECTIVES.has(sub.toLocaleLowerCase('en'))) return null
    filter.subtype = sub
    filter.token = true
  } else if (/^([A-Z][a-z]+(?:-[A-Z][a-z]+)?)\s+creatures?$/.test(s)) {
    const [, sub] = /^([A-Z][a-z]+(?:-[A-Z][a-z]+)?)\s+creatures?$/.exec(s)
    if (NON_SUBTYPE_ADJECTIVES.has(sub.toLocaleLowerCase('en'))) return null
    filter.types = [...new Set([...(filter.types ?? []), 'Creature'])]
    filter.subtype = sub
  } else if (/^([A-Z][a-z]+)\s+permanents?$/.test(s)) {
    const [, sub] = /^([A-Z][a-z]+)\s+permanents?$/.exec(s)
    if (NON_SUBTYPE_ADJECTIVES.has(sub.toLocaleLowerCase('en'))) return null
    filter.subtype = sub
    if (allowCardWord) {
      filter.anyTypes = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker']
    }
  } else if (/^([A-Z][a-z]+)$/.test(s)) {
    const sub = singularizeSubtype(s)
    if (!sub) return null
    filter.subtype = sub
  } else if (/(?:,\s+or\s+|\s+or\s+)/i.test(s) && Object.keys(filter).length === 0 && notClauses.length === 0) {
    // Multi-phrase disjunction: "Knight, Aura, Equipment, or legendary artifact", "basic land card or Gate card"
    const parts = s.split(/,\s+or\s+|,\s+|\s+or\s+/i).map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2 && parts.length <= 5) {
      const branches = parts.map((p) => parseObjectFilter(p, { allowCardWord, xExpr }))
      if (branches.every((b) => b && Object.keys(b).length > 0)) {
        filter.anyOf = branches
      } else {
        return null
      }
    } else {
      return null
    }
  } else {
    return null
  }

  if (notClauses.length === 1) {
    filter.not = notClauses[0]
  } else if (notClauses.length > 1) {
    filter.allOf = [...(filter.allOf ?? []), ...notClauses.map((c) => ({ not: c }))]
  }

  return filter
}

/**
 * Parse a "target ..." noun phrase into a validated native target declaration
 * (`targets[i]` in card-script-validator.mjs) plus metadata on slot kind (`card` | `seat` | `anyDamage` | `stack`).
 *
 * Examples:
 *  - "any target"
 *  - "target creature"
 *  - "up to two target creatures"
 *  - "target player" / "target opponent"
 *  - "target creature an opponent controls"
 *  - "target artifact or enchantment"
 *  - "target nonland permanent"
 *  - "target spell" / "target noncreature spell" / "target creature spell" / "target instant or sorcery spell"
 *  - "target creature card from your graveyard" / "target creature card in your graveyard"
 */
export function parseTargetPhrase(rawPhrase, { slotIndex = 0, allowXTargets = false } = {}) {
  const CARD_SLOTS = ['targetCard', 'secondTargetCard', 'thirdTargetCard', 'fourthTargetCard', 'fifthTargetCard']
  const SEAT_SLOTS = ['targetSeat', 'secondTargetSeat', 'thirdTargetSeat']
  const cardSlot = CARD_SLOTS[slotIndex]
  const seatSlot = SEAT_SLOTS[slotIndex]
  if (!cardSlot || !seatSlot) return null

  let s = String(rawPhrase ?? '').trim().replace(/\.$/, '')
  const lower = s.toLocaleLowerCase('en')

  // 1. "any target"
  if (lower === 'any target') {
    return {
      kind: 'anyDamage',
      decl: { cardId: cardSlot, seatId: seatSlot, requirePermanent: true, requireAnyDamageTarget: true },
      cardSlot,
      seatSlot,
    }
  }

  // 2. "target player or planeswalker" / "target opponent or planeswalker"
  if (lower === 'target player or planeswalker') {
    return {
      kind: 'anyDamage',
      decl: { cardId: cardSlot, seatId: seatSlot, requirePermanent: true, requirePlaneswalker: true },
      cardSlot,
      seatSlot,
    }
  }
  if (lower === 'target opponent or planeswalker') {
    return {
      kind: 'anyDamage',
      decl: { cardId: cardSlot, seatId: seatSlot, requirePermanent: true, requirePlaneswalker: true, requireOpponent: true },
      cardSlot,
      seatSlot,
    }
  }

  // 3. "target player" / "target opponent"
  if (lower === 'target player') {
    return { kind: 'seat', decl: { seatId: seatSlot, requirePlayer: true }, seatSlot }
  }
  if (lower === 'target opponent') {
    return { kind: 'seat', decl: { seatId: seatSlot, requirePlayer: true, requireOpponent: true }, seatSlot }
  }

  // 4. Multiplicity prefix: "up to X target ...", "X target ...", "up to one target ...", "up to N target ...", "N target ...", "another target ...", "target ..."
  let minTargets
  let maxTargets
  let xTargets
  let excludeSourceCard = false
  let requireDifferentTarget = false

  const upToXMatch = allowXTargets && slotIndex === 0 && /^up to X target\s+(.+)$/i.exec(s)
  const exactXMatch = allowXTargets && slotIndex === 0 && !upToXMatch && /^(?:each of )?X target\s+(.+)$/i.exec(s)
  const upToMatch = !upToXMatch && !exactXMatch && /^up to (one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(other )?target\s+(.+)$/i.exec(s)
  const countMatch = !upToXMatch && !exactXMatch && !upToMatch && /^(?:each of )?(two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(other )?target\s+(.+)$/i.exec(s)
  const anotherMatch = !upToXMatch && !exactXMatch && !upToMatch && !countMatch && /^another target\s+(.+)$/i.exec(s)
  const singleMatch = !upToXMatch && !exactXMatch && !upToMatch && !countMatch && !anotherMatch && /^target\s+(.+)$/i.exec(s)

  if (upToXMatch) {
    minTargets = 0
    maxTargets = 99
    xTargets = 'upTo'
    s = upToXMatch[1].trim()
  } else if (exactXMatch) {
    minTargets = 0
    maxTargets = 20
    xTargets = 'exactly'
    s = exactXMatch[1].trim()
  } else if (upToMatch) {
    const n = parseSmallInt(upToMatch[1], { min: 1, max: 10 })
    if (n === null) return null
    minTargets = 0
    maxTargets = n
    if (upToMatch[2]) excludeSourceCard = true
    s = upToMatch[3].trim()
  } else if (countMatch) {
    const n = parseSmallInt(countMatch[1], { min: 2, max: 10 })
    if (n === null) return null
    minTargets = n
    maxTargets = n
    if (countMatch[2]) excludeSourceCard = true
    s = countMatch[3].trim()
  } else if (anotherMatch) {
    if (slotIndex === 0) excludeSourceCard = true
    else requireDifferentTarget = true
    s = anotherMatch[1].trim()
  } else if (singleMatch) {
    s = singleMatch[1].trim()
  } else {
    return null
  }

  const sLower = s.toLocaleLowerCase('en')

  // 5. Stack targets ("target spell", "target noncreature spell", "target spell with mana value 4 or greater", etc.)
  if (/\bspell(?:\s+with\s+mana\s+value\s+\d+(?:\s+or\s+(?:greater|less))?)?$/i.test(sLower) && slotIndex === 0 && minTargets === undefined) {
    const stackDecl = { stackObjectId: 'targetStackObjectId', zone: 'stack' }
    let spellBase = s
    const mvGte = /\s+with mana value (\d+) or greater$/i.exec(spellBase)
    const mvLte = !mvGte && /\s+with mana value (\d+) or less$/i.exec(spellBase)
    const mvEq = !mvGte && !mvLte && /\s+with mana value (\d+)$/i.exec(spellBase)
    const stackWhere = {}
    if (mvGte) {
      stackWhere.manaValueAtLeast = Number(mvGte[1])
      spellBase = spellBase.slice(0, mvGte.index).trim()
    } else if (mvLte) {
      stackWhere.manaValueAtMost = Number(mvLte[1])
      spellBase = spellBase.slice(0, mvLte.index).trim()
    } else if (mvEq) {
      stackWhere.manaValueIs = Number(mvEq[1])
      spellBase = spellBase.slice(0, mvEq.index).trim()
    }
    const baseLower = spellBase.toLocaleLowerCase('en')
    const finalizeStack = (extra = {}, extraWhere = null) => {
      const mergedWhere = { ...stackWhere, ...(extraWhere ?? {}) }
      return {
        kind: 'stack',
        decl: {
          ...stackDecl,
          ...extra,
          ...(Object.keys(mergedWhere).length > 0 ? { where: mergedWhere } : {}),
        },
      }
    }
    if (baseLower === 'spell') return finalizeStack()
    if (baseLower === 'noncreature spell') return finalizeStack({ requireNoncreatureSpell: true })
    if (baseLower === 'creature spell') return finalizeStack({ requireCreatureSpell: true })
    if (baseLower === 'instant or sorcery spell') return finalizeStack({ requireInstantOrSorcery: true })
    if (baseLower === 'creature or planeswalker spell') return finalizeStack({ requireCreatureOrPlaneswalkerSpell: true })
    if (baseLower === 'legendary spell') return finalizeStack({ requireLegendarySpell: true })
    if (baseLower === 'artifact or enchantment spell') return finalizeStack({ requireAnySpellType: ['Artifact', 'Enchantment'] })
    if (baseLower === 'artifact or creature spell') return finalizeStack({ requireAnySpellType: ['Artifact', 'Creature'] })
    if (baseLower === 'artifact, creature, or enchantment spell') return finalizeStack({ requireAnySpellType: ['Artifact', 'Creature', 'Enchantment'] })
    if (baseLower === 'artifact spell') return finalizeStack({ requireAnySpellType: ['Artifact'] })
    if (baseLower === 'enchantment spell') return finalizeStack({ requireAnySpellType: ['Enchantment'] })
    if (baseLower === 'planeswalker spell') return finalizeStack({ requireAnySpellType: ['Planeswalker'] })
    if (baseLower === 'instant spell') return finalizeStack({ requireAnySpellType: ['Instant'] })
    if (baseLower === 'sorcery spell') return finalizeStack({ requireAnySpellType: ['Sorcery'] })
    if (baseLower === 'colorless spell') return finalizeStack({}, { colorless: true })
    if (baseLower === 'multicolored spell') return finalizeStack({}, { multicolored: true })
    if (baseLower === 'historic spell') return finalizeStack({}, { historic: true })
    const colorSpell = /^(white|blue|black|red|green) spell$/i.exec(baseLower)
    if (colorSpell) return finalizeStack({ requireSpellColor: COLOR_WORD_TO_LETTER[colorSpell[1]] })
    const nonColorSpell = /^non(white|blue|black|red|green) spell$/i.exec(baseLower)
    if (nonColorSpell) return finalizeStack({}, { not: { hasColor: COLOR_WORD_TO_LETTER[nonColorSpell[1]] } })
    const twoColorSpell = /^(white|blue|black|red|green) or (white|blue|black|red|green) spell$/i.exec(baseLower)
    if (twoColorSpell) {
      return finalizeStack({}, { anyOf: [{ hasColor: COLOR_WORD_TO_LETTER[twoColorSpell[1]] }, { hasColor: COLOR_WORD_TO_LETTER[twoColorSpell[2]] }] })
    }
    const subOrSubSpell = /^([A-Z][a-z]+) or ([A-Z][a-z]+) spell$/.exec(spellBase)
    if (subOrSubSpell) {
      const s1 = singularizeSubtype(subOrSubSpell[1])
      const s2 = singularizeSubtype(subOrSubSpell[2])
      if (s1 && s2) return finalizeStack({}, { anyOf: [{ subtype: s1 }, { subtype: s2 }] })
    }
    const subSpell = /^([A-Z][a-z]+) spell$/.exec(spellBase)
    if (subSpell) {
      const s1 = singularizeSubtype(subSpell[1])
      if (s1) return finalizeStack({ requireSubtype: s1 })
    }
    return null
  }

  // 5b. Stack ability targets ("target spell or ability", "target activated or triggered ability", etc.)
  if (slotIndex === 0 && minTargets === undefined) {
    if (sLower === 'spell or ability' || sLower === 'spell, activated ability, or triggered ability') {
      return { kind: 'stack', decl: { stackObjectId: 'targetStackObjectId', zone: 'stack', requireStackKinds: ['spell', 'activatedAbility', 'triggeredAbility'] } }
    }
    if (sLower === 'activated or triggered ability') {
      return { kind: 'stack', decl: { stackObjectId: 'targetStackObjectId', zone: 'stack', requireStackKinds: ['activatedAbility', 'triggeredAbility'] } }
    }
    if (sLower === 'activated ability') {
      return { kind: 'stack', decl: { stackObjectId: 'targetStackObjectId', zone: 'stack', requireStackKinds: ['activatedAbility'] } }
    }
    if (sLower === 'triggered ability') {
      return { kind: 'stack', decl: { stackObjectId: 'targetStackObjectId', zone: 'stack', requireStackKinds: ['triggeredAbility'] } }
    }
  }

  // 6. Graveyard card targets: "target [filter] card [with <qual>] from/in your graveyard" / "in a graveyard" / "in an opponent's graveyard" / "from a single graveyard"
  const gyMatch = /^(?:(.+?)\s+)?cards?(?:\s+(with\s+.+?))?\s+(?:from|in)\s+(your|an opponent's|a single|a|any)\s+graveyard$/i.exec(s)
  if (gyMatch) {
    const body = `${gyMatch[1] ?? ''}${gyMatch[2] ? ` ${gyMatch[2]}` : ''}`.trim()
    const bodyLower = body.toLocaleLowerCase('en')
    const ownerRaw = gyMatch[3].toLocaleLowerCase('en')
    const decl = { cardId: cardSlot, zone: 'graveyard' }
    if (ownerRaw === 'your') decl.requireController = true
    else if (ownerRaw === "an opponent's") decl.requireOpponent = true
    else if (ownerRaw === 'a single') decl.sameController = true

    if (bodyLower === '' || bodyLower === 'card') {
      // Any card in graveyard
    } else if (bodyLower === 'permanent') {
      decl.requirePermanentCard = true
    } else if (bodyLower === 'creature') {
      decl.requireCreature = true
    } else if (bodyLower === 'instant or sorcery') {
      decl.requireInstantOrSorcery = true
    } else if (bodyLower === 'artifact') {
      decl.requireArtifact = true
    } else if (bodyLower === 'enchantment') {
      decl.requireEnchantment = true
    } else if (bodyLower === 'land') {
      decl.where = { types: ['Land'] }
    } else if (bodyLower === 'planeswalker') {
      decl.requirePlaneswalker = true
    } else {
      const filter = parseObjectFilter(body, { allowCardWord: true })
      if (!filter) return null
      if (Object.keys(filter).length > 0) decl.where = filter
    }
    if (excludeSourceCard) decl.excludeSourceCard = true
    if (requireDifferentTarget) decl.requireDifferentTarget = true
    if (minTargets !== undefined) decl.minTargets = minTargets
    if (maxTargets !== undefined) decl.maxTargets = maxTargets
    return { kind: 'card', zone: 'graveyard', multi: maxTargets !== undefined && maxTargets > 1, decl, cardSlot }
  }

  // 7. Battlefield permanent targets
  const filter = parseObjectFilter(s)
  if (!filter) return null

  const decl = { cardId: cardSlot }
  const isCreatureOnly = filter.types?.length === 1 && filter.types[0] === 'Creature'
  const keys = Object.keys(filter)
  let creatureTarget = false
  if (keys.length === 1 && isCreatureOnly) {
    decl.requireCreature = true
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.controller === 'you') {
    decl.requireCreature = true
    decl.requireController = true
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.controller === 'opponents') {
    decl.requireCreature = true
    decl.requireOpponentControlled = true
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.controller === 'defending') {
    decl.requirePermanent = true
    decl.requireCreature = true
    decl.requireControllerSeatId = 'defendingSeatId'
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.power?.gte !== undefined && Object.keys(filter.power).length === 1) {
    decl.requireCreature = true
    decl.requirePowerAtLeast = filter.power.gte
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.power?.lte !== undefined && Object.keys(filter.power).length === 1) {
    decl.requireCreature = true
    decl.requirePowerAtMost = filter.power.lte
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.blocking === true) {
    decl.requireCreature = true
    decl.requireBlocking = true
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.attacking === true) {
    decl.requireCreature = true
    decl.requireAttacking = true
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.tapped === true) {
    decl.requireCreature = true
    decl.requireTapped = true
    creatureTarget = true
  } else if (keys.length === 2 && isCreatureOnly && filter.tapped === false) {
    decl.requireCreature = true
    decl.requireUntapped = true
    creatureTarget = true
  } else if (keys.length === 1 && filter.types?.length === 1 && filter.types[0] === 'Artifact') {
    decl.requirePermanent = true
    decl.requireArtifact = true
  } else if (keys.length === 1 && filter.types?.length === 1 && filter.types[0] === 'Enchantment') {
    decl.requirePermanent = true
    decl.requireEnchantment = true
  } else if (keys.length === 1 && filter.types?.length === 1 && filter.types[0] === 'Land') {
    decl.requirePermanent = true
    decl.requireLand = true
  } else if (keys.length === 1 && filter.types?.length === 1 && filter.types[0] === 'Planeswalker') {
    decl.requirePermanent = true
    decl.requirePlaneswalker = true
  } else if (keys.length === 1 && filter.anyTypes?.length === 2
    && filter.anyTypes.includes('Artifact') && filter.anyTypes.includes('Enchantment')) {
    decl.requirePermanent = true
    decl.requireArtifactOrEnchantment = true
  } else if (keys.length === 1 && filter.anyTypes?.length === 2
    && filter.anyTypes.includes('Creature') && filter.anyTypes.includes('Planeswalker')) {
    decl.requirePermanent = true
    decl.requireCreatureOrPlaneswalker = true
  } else if (keys.length === 1 && filter.not?.types?.length === 1 && filter.not.types[0] === 'Land') {
    decl.requirePermanent = true
    decl.requireNonlandPermanent = true
  } else if (keys.length === 0) {
    decl.requirePermanent = true
  } else {
    decl.requirePermanent = true
    if (filter.controller === 'defending') {
      const { controller: _drop, ...restFilter } = filter
      decl.requireControllerSeatId = 'defendingSeatId'
      if (Object.keys(restFilter).length > 0) decl.where = restFilter
    } else {
      decl.where = filter
    }
    if (isCreatureOnly) creatureTarget = true
  }

  if (excludeSourceCard) decl.excludeSourceCard = true
  if (requireDifferentTarget) decl.requireDifferentTarget = true
  if (minTargets !== undefined) decl.minTargets = minTargets
  if (maxTargets !== undefined) decl.maxTargets = maxTargets
  if (xTargets !== undefined) decl.xTargets = xTargets

  return {
    kind: 'card',
    zone: 'battlefield',
    multi: maxTargets !== undefined && maxTargets > 1,
    xTargets: Boolean(xTargets),
    isCreature: creatureTarget,
    decl,
    cardSlot,
  }
}
