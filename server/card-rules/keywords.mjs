import { hasTopLibraryPlayPayLifeEffect } from '../engine/domains/mana-rules.mjs'
import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { getKeywordValue, isValidKeywordCosts } from '../rules-characteristics.mjs'
import { cardHasRule, extractPartnerWithName, hasKeyword } from './surfaces.mjs'

const SUPPORTED_KEYWORD_ONLY_ABILITIES = new Set([
  // EB5: Umbra armor (702.89a): destruction replaced, rules-destruction.mjs.
  'umbra armor',
  'deathtouch',
  'defender',
  'double strike',
  'fear',
  'first strike',
  'alpha strike',
  'flying',
  'haste',
  'hexproof',
  'indestructible',
  'intimidate',
  'lifelink',
  'menace',
  'reach',
  'shadow',
  'shroud',
  'skulk',
  'trample',
  'vigilance',
  'horsemanship',
  'forestwalk',
  'islandwalk',
  'mountainwalk',
  'plainswalk',
  'swampwalk',
  'landwalk',
  'nonbasic landwalk',
  'desertwalk',
  'legendary landwalk',
  'flash',
  'protection',
  'annihilator',
  'echo',
  'unearth',
  'regenerate',
  'cycling',
  'transmute',
  // ED1: Encore (702.141), its tokens now attack their opponents if able instead of entering attacking.
  'encore',
  'banding',
  'absorb',
  'graft',
  'evolve',
  'undying',
  'persist',
  'wither',
  'devoid',
  'decayed',
  'exalted',
  'battle cry',
  'flanking',
  'training',
  'dethrone',
  'infect',
  'toxic',
  'poisonous',
  'bloodthirst',
  'renown',
  'frenzy',
  'ingest',
  'afflict',
  'bushido',
  'rampage',
  'ward',
  'phasing',
  'cumulative upkeep',
  'soulshift',
  'fading',
  'vanishing',
  'changeling',
  'ravenous',
  'cascade',
  'convoke',
  'delve',
  'dredge',
  'extort',
  'myriad',
  'provoke',
  'unleash',
  'mentor',
  'melee',
  'firebending',
  'mobilize',
  'soulbond',
  'backup',
  'fabricate',
  'modular',
  'prowess',
  'riot',
  'enlist',
  'improvise',
  // KW3: while the spell is on the stack, casting and non-mana activations
  // are refused (rules-casting castSpell / activateKeywordAbility, rules-stack).
  'split second',
  'morph',
  'afterlife',
  'devour',
  'amplify',
  'increment',
  'sunburst',
  'assist',
  'partner',
  // CO5: "Choose a Background" (702.124c): a deck-construction rule only,
  // read when commanders are paired (arePartnerCommanders).
  'choose a background',
  // KT5: Doctor's companion (702.124m), read by arePartnerCommanders.
  "doctor's companion",
  'mountaincycling',
])

const ARABIAN_NIGHTS_CARD_NAMES = new Set(`Abu Ja'far|Aladdin|Aladdin's Lamp|Aladdin's Ring|Ali Baba|Ali from Cairo|Army of Allah|Bazaar of Baghdad|Bird Maiden|Bottle of Suleiman|Brass Man|Camel|City in a Bottle|City of Brass|Cuombajj Witches|Cyclone|Dancing Scimitar|Dandân|Desert|Desert Nomads|Desert Twister|Diamond Valley|Drop of Honey|Ebony Horse|El-Hajjâj|Elephant Graveyard|Erg Raiders|Erhnam Djinn|Eye for an Eye|Fishliver Oil|Flying Carpet|Flying Men|Ghazbán Ogre|Giant Tortoise|Guardian Beast|Hasran Ogress|Hurr Jackal|Ifh-Bíff Efreet|Island Fish Jasconius|Island of Wak-Wak|Jandor's Ring|Jandor's Saddlebags|Jeweled Bird|Jihad|Junún Efreet|Juzám Djinn|Khabál Ghoul|King Suleiman|Kird Ape|Library of Alexandria|Magnetic Mountain|Merchant Ship|Metamorphosis|Mijae Djinn|Moorish Cavalry|Mountain|Nafs Asp|Oasis|Old Man of the Sea|Oubliette|Piety|Pyramids|Repentant Blacksmith|Ring of Ma'rûf|Rukh Egg|Sandals of Abdallah|Sandstorm|Serendib Djinn|Serendib Efreet|Shahrazad|Sindbad|Singing Tree|Sorceress Queen|Stone-Throwing Devils|Unstable Mutation|War Elephant|Wyluli Wolf|Ydwen Efreet`.split('|'))


// The key of an "only once each turn" triggered ability among the card's own: its effect label (the several triggers of one ability share it), else its event.
export function oncePerTurnKey(definition) {
  const base = definition.effect?.[0]?.label ?? JSON.stringify([definition.eventType ?? null, definition.filterEnteringCard ?? definition.event ?? null])
  return definition.grantSourceKey ? `${definition.grantSourceKey}\0${base}` : base
}

export function isOriginallyPrintedInArabianNights(card) {
  return typeof card?.name === 'string'
    && (card.set?.toLocaleLowerCase('en') === 'arn'
      || ARABIAN_NIGHTS_CARD_NAMES.has(card.name))
}
const ANTIQUITIES_CARD_NAMES = new Set(`Amulet of Kroog|Argivian Archaeologist|Argivian Blacksmith|Argothian Pixies|Argothian Treefolk|Armageddon Clock|Artifact Blast|Artifact Possession|Artifact Ward|Ashnod's Altar|Ashnod's Battle Gear|Ashnod's Transmogrant|Atog|Battering Ram|Bronze Tablet|Candelabra of Tawnos|Circle of Protection: Artifacts|Citanul Druid|Clay Statue|Clockwork Avian|Colossus of Sardia|Coral Helm|Crumble|Cursed Rack|Damping Field|Detonate|Drafna's Restoration|Dragon Engine|Dwarven Weaponsmith|Energy Flux|Feldon's Cane|Gaea's Avenger|Gate to Phyrexia|Goblin Artisans|Golgothian Sylex|Grapeshot Catapult|Haunting Wind|Hurkyl's Recall|Ivory Tower|Jalum Tome|Martyrs of Korlis|Mightstone|Millstone|Mishra's Factory|Mishra's War Machine|Mishra's Workshop|Obelisk of Undoing|Onulet|Orcish Mechanics|Ornithopter|Phyrexian Gremlins|Power Artifact|Powerleech|Priest of Yawgmoth|Primal Clay|Rakalite|Reconstruction|Reverse Polarity|Rocket Launcher|Sage of Lat-Nam|Shapeshifter|Shatterstorm|Staff of Zegon|Strip Mine|Su-Chi|Tablet of Epityr|Tawnos's Coffin|Tawnos's Wand|Tawnos's Weaponry|Tetravus|The Rack|Titania's Song|Transmute Artifact|Triskelion|Urza's Avenger|Urza's Chalice|Urza's Mine|Urza's Miter|Urza's Power Plant|Urza's Tower|Wall of Spears|Weakstone|Xenic Poltergeist|Yawgmoth Demon|Yotian Soldier`.split('|'))

export function isOriginallyPrintedInAntiquities(card) {
  return typeof card?.name === 'string'
    && (card.set?.toLocaleLowerCase('en') === 'atq'
      || ANTIQUITIES_CARD_NAMES.has(card.name))
}

export function isHistoricCard(card) {
  const typeLine = card?.type_line ?? card?.card_faces?.[0]?.type_line ?? ''
  return /\bArtifact\b|\bLegendary\b|\bSaga\b/i.test(typeLine)
}

export function hasCrystalSkullHistoricPermission(seat) {
  return (seat?.battlefieldCards ?? []).some((card) =>
    cardHasRule(card, 'playHistoricFromLibraryTop') === true)
}

export function hasMysticForgeLibraryPermission(seat, card) {
  return (seat?.battlefieldCards ?? []).some((permanent) =>
    cardHasRule(permanent, 'castArtifactOrColorlessFromLibraryTop') === true)
    && (String(card?.type_line ?? '').includes('Artifact')
      || !(Array.isArray(card?.colors) && card.colors.length > 0))
}

export function hasBolasCitadelLibraryPermission(seat, turnState = null) {
  return (seat?.battlefieldCards ?? []).some((permanent) =>
    cardHasRule(permanent, 'playAndCastTopCardFromLibrary') === true)
    || Boolean(turnState && seat && hasTopLibraryPlayPayLifeEffect(turnState, seat.id))
}

export function hasLunarWhaleTopOfLibraryPermission(seat, turnState = {}) {
  return (seat?.battlefieldCards ?? []).some((card) =>
    cardHasRule(card, 'playTopCardFromLibraryIfAttackedThisTurn') === true
      && attackedThisTurn(turnState, card))
}

const NUMERIC_KEYWORD_ONLY_ABILITIES = new Set([
  'annihilator',
  'absorb',
  'graft',
  'toxic',
  'poisonous',
  'bloodthirst',
  'renown',
  'frenzy',
  'afflict',
  'bushido',
  'rampage',
  'soulshift',
  'fading',
  'vanishing',
  'dredge',
  'firebending',
  'mobilize',
  'ward',
  'fabricate',
  'modular',
  'backup',
  'afterlife',
  'devour',
  'amplify',
])
const COST_KEYWORD_ONLY_ABILITIES = new Map([
  ['echo', 'Echo'],
  ['unearth', 'Unearth'],
  ['regenerate', 'Regenerate'],
  ['cumulative upkeep', 'Cumulative upkeep'],
  ['morph', 'Morph'],
  ['mountaincycling', 'Mountaincycling'],
  ['transmute', 'Transmute'],
])
const SUPPORTED_PROTECTION_QUALITIES = new Set([
  'white',
  'blue',
  'black',
  'red',
  'green',
  'creatures',
  'artifacts',
  'enchantments',
  'planeswalkers',
  'instants',
  'lands',
  'snow',
  'angels',
  'archons',
  'assassins',
  'beasts',
  'clerics',
  'coyotes',
  'demons',
  'dragons',
  'elves',
  'goblins',
  'homarids',
  'humans',
  'kavus',
  // ZC26: rules-characteristics isProtectedFromCard.
  'kavu',
  'multicolored',
  'monocolored',
  'arcane',
  'non-spirit creatures',
  'robots',
  'spirits',
  'vampires',
  'werewolves',
  'wizards',
  'zombies',
  'everything',
])
const SIMPLE_MANA_COST_TEXT = String.raw`(?:\{(?:\d+|[WUBRGCS])\})+`

function hasGenericPartner(card) {
  return hasKeyword(card, 'Partner')
}

function isPartnerlessTimeLordDoctor(card) {
  const subtypes = String(card?.type_line ?? '').split(/\s+[—-]\s+/)[1] ?? ''
  return /\bTime Lord\b/.test(subtypes) && /\bDoctor\b/.test(subtypes)
    && !['Partner', 'Partner with', 'Friends forever', 'Choose a Background', "Doctor's companion"]
      .some((keyword) => hasKeyword(card, keyword))
}

export function arePartnerCommanders(firstCard, secondCard) {
  if (!firstCard || !secondCard) return false
  if (hasGenericPartner(firstCard) && hasGenericPartner(secondCard)) return true
  if (hasKeyword(firstCard, 'Friends forever')
    && hasKeyword(secondCard, 'Friends forever')) return true
  if (hasKeyword(firstCard, 'Choose a Background')
    && /\bBackground\b/i.test(secondCard.type_line ?? '')) return true
  if (hasKeyword(secondCard, 'Choose a Background')
    && /\bBackground\b/i.test(firstCard.type_line ?? '')) return true
  // KT5: the other is a Time Lord Doctor without another way to be one of two commanders (702.124m).
  if (hasKeyword(firstCard, "Doctor's companion") && isPartnerlessTimeLordDoctor(secondCard)) return true
  if (hasKeyword(secondCard, "Doctor's companion") && isPartnerlessTimeLordDoctor(firstCard)) return true
  const firstPartner = extractPartnerWithName(firstCard)
  const secondPartner = extractPartnerWithName(secondCard)
  return firstPartner?.toLocaleLowerCase('en') === secondCard.name?.toLocaleLowerCase('en')
    && secondPartner?.toLocaleLowerCase('en') === firstCard.name?.toLocaleLowerCase('en')
}

export function hasCardGameLossReplacement(card) {
  return cardHasRule(card, 'gameLossReplacement') === true
}

export function hasCardLifeTotalLossPrevention(card) {
  return cardHasRule(card, 'ignoresLifeTotalLoss')
    || cardHasRule(card, 'preventsControllerLosingAtZeroLifeWhileAttached')
      && typeof card?.attachedToCardId === 'string'
}

export function getCardDamagePreventionDefinition(card) {
  return {
    preventsAllDamageToCreatures: cardHasRule(card, 'preventsAllDamageToCreatures'),
    preventsCombatDamageToAttackingCreaturesYouControl:
      cardHasRule(card, 'preventsCombatDamageToAttackingCreaturesYouControl'),
    preventsOneDamageFromOpponentSourcesToController: cardHasRule(card, 'preventsOneDamageFromOpponentSourcesToController'),
  }
}

export function isSupportedKeywordOnlyPermanent(card) {
  if (typeof card?.type_line !== 'string'
    || card.type_line.includes('//')
    || !/\b(?:Creature|Artifact|Enchantment|Planeswalker)\b/i.test(card.type_line)
    || /\bToken\b/i.test(card.type_line)
    || !Array.isArray(card.keywords) || card.keywords.length === 0
    || (card.card_faces !== undefined
      && (!Array.isArray(card.card_faces) || card.card_faces.length > 0))
    || typeof card.oracle_text !== 'string' || !card.oracle_text.trim()) return false

  const cardKeywords = card.keywords.map((keyword) =>
    typeof keyword === 'string' ? keyword.toLocaleLowerCase('en') : '')
  const hasQualifiedProtection = cardKeywords.some((keyword) => keyword.startsWith('protection from '))
  const keywords = cardKeywords.filter((keyword) =>
    !(keyword === 'protection' && hasQualifiedProtection))
  const oracleClauses = parseKeywordOnlyOracleClauses(card.oracle_text)
    .map((clause) => clause.toLocaleLowerCase('en'))
  const clauseMatches = oracleClauses.map((clause) =>
    keywords.filter((keyword) => matchesKeywordOnlyClause(clause, keyword)))
  return keywords.length > 0
    && new Set(keywords).size === keywords.length
    && keywords.every((keyword) => isSupportedKeywordOnlyAbility(card, keyword))
    && clauseMatches.every((matches) => matches.length === 1)
    && keywords.every((keyword) => {
      const occurrences = clauseMatches.filter((matches) => matches[0] === keyword).length
      return occurrences > 0
        && (occurrences === 1 || ['cascade', 'soulshift', 'regenerate'].includes(keyword))
    })
}

function parseKeywordOnlyOracleClauses(oracleText) {
  const clauses = []
  for (const line of oracleText.split(/\r?\n/)) {
    let clause = ''
    let parenthesisDepth = 0
    for (const character of line) {
      if (character === ',' && parenthesisDepth === 0) {
        clauses.push(clause)
        clause = ''
        continue
      }
      if (character === '(') parenthesisDepth += 1
      if (character === ')') parenthesisDepth = Math.max(0, parenthesisDepth - 1)
      clause += character
    }
    clauses.push(clause)
  }

  return clauses.map((clause) => {
    const reminder = clause.trim().match(/^(.+?)\s+\(([^()]*)\)\s*[.!;]*$/)
    const keywordClause = (reminder ? reminder[1] : clause)
      .trim()
      .replace(/[.!;]+$/, '')
      .trim()
    return keywordClause
  }).filter(Boolean)
}

// The typecycling keywords the hand cycling search implements (see
// cyclingSearches below).
const TYPECYCLING_KEYWORDS = new Set(['affinitycycling', 'basic landcycling', 'landcycling', 'plainscycling',
  'islandcycling', 'swampcycling', 'mountaincycling', 'forestcycling', 'wizardcycling', 'slivercycling', 'halflingcycling'])

// Whether the engine implements this keyword ability for the card from its
// catalog keyword data alone.
export function isSupportedKeywordOnlyAbility(card, keyword) {
  // "Plainscycling {2}": the hand ability searches for that type (TC1); it
  // needs a mana cost.
  if (TYPECYCLING_KEYWORDS.has(keyword)) {
    return hasStructuredKeywordCost(card, keyword) || new RegExp(
      `(?:^|\\n)${keyword}\\s+(?:\\{[0-9WUBRGC]\\})+(?:\\s|$|\\()`, 'i').test(String(card?.oracle_text ?? ''))
  }
  if (!SUPPORTED_KEYWORD_ONLY_ABILITIES.has(keyword)) {
    const protectionMatch = /^protection from (.+)$/.exec(keyword)
    if (!protectionMatch || !SUPPORTED_PROTECTION_QUALITIES.has(protectionMatch[1])) return false
  }

  if (NUMERIC_KEYWORD_ONLY_ABILITIES.has(keyword)
    && getKeywordValue(card, keyword) === null) return false
  if (keyword === 'ward' && getKeywordValue(card, 'Ward') < 1) return false
  if (keyword === 'cycling'
    && getKeywordValue(card, 'Cycling') === null
    && !hasStructuredKeywordCost(card, 'Cycling')) return false
  if (keyword === 'afterlife' && !card.tokens?.some((token) =>
    token?.name === 'Spirit'
    && typeof token.scryfall_uri === 'string'
    && /\bCreature\b/i.test(token.type_line ?? '')
    && Number.isFinite(Number(token.power))
    && Number.isFinite(Number(token.toughness)))) return false

  const costKeyword = COST_KEYWORD_ONLY_ABILITIES.get(keyword)
  return !costKeyword || hasStructuredKeywordCost(card, costKeyword)
}

function hasStructuredKeywordCost(card, keyword) {
  const entry = Object.entries(card?.keywordCosts ?? {}).find(([name]) =>
    name.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
  if (!entry || !isValidKeywordCosts({ [entry[0]]: entry[1] })) return false
  const costs = Array.isArray(entry[1]) ? entry[1] : [entry[1]]
  return costs.length > 0 && costs.every((cost) =>
    cost !== null && typeof cost === 'object' && !Array.isArray(cost) && Object.keys(cost).length > 0)
}

function matchesKeywordOnlyClause(clause, keyword) {
  if (clause === keyword) return true
  if (keyword === 'cumulative upkeep'
    && /^cumulative upkeep\s*[—–-]\s*pay [1-9]\d* life$/i.test(clause)) return true
  if (keyword === 'protection') {
    const match = /^protection from (.+)$/.exec(clause)
    return Boolean(match && SUPPORTED_PROTECTION_QUALITIES.has(match[1]))
  }
  if (keyword.startsWith('protection from ')) return clause === keyword
  if (NUMERIC_KEYWORD_ONLY_ABILITIES.has(keyword)) {
    return new RegExp(`^${keyword.replaceAll(' ', '\\s+')}\\s+\\{?\\d+\\}?$`, 'i').test(clause)
  }
  if ((COST_KEYWORD_ONLY_ABILITIES.has(keyword) && keyword !== 'regenerate')
    || ['ward', 'cycling'].includes(keyword)) {
    return new RegExp(`^${keyword.replaceAll(' ', '\\s+')}\\s+${SIMPLE_MANA_COST_TEXT}$`, 'i')
      .test(clause)
  }
  if (keyword === 'regenerate') {
    return new RegExp(`^${SIMPLE_MANA_COST_TEXT}:\\s*regenerate this creature$`, 'i')
      .test(clause)
  }
  return false
}

// KC3: raid, "if you attacked this turn": the player attacked with a creature
// this turn.
export function controllerAttackedThisTurn(turnState, seatId) {
  return (turnState?.attackedCreatureEntriesThisTurn ?? []).some((entry) => entry.seatId === seatId)
}
