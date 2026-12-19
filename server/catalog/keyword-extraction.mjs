const NUMERIC_KEYWORDS = [
  'Toxic',
  'Afflict',
  'Bushido',
  'Rampage',
  'Bloodthirst',
  'Renown',
  'Frenzy',
  'Poisonous',
  'Afterlife',
  'Adapt',
  'Monstrosity',
  'Reinforce',
  'Ward',
  'Cycling',
  'Annihilator',
  'Absorb',
  'Graft',
  'Modular',
  'Soulshift',
  'Backup',
  'Fading',
  'Vanishing',
  'Mobilize',
  'Firebending',
  'Dredge',
  'Hideaway',
  'Station',
  'Saddle',
  'Awaken',
  'Casualty',
  'Impending',
  'Ripple',
  'Max speed',
  // KV1: the numbers the engine's general Fabricate, Devour and Amplify read.
  'Fabricate',
  'Devour',
  'Amplify',
  // Round 30 review: Teamwork N (the casting code reads it; Earth's Mightiest Heroes).
  'Teamwork',
]

export function extractKeywordValues(card) {
  const text = [
    card.oracle_text,
    ...(card.card_faces ?? []).map((face) => face.oracle_text),
  ].filter((value) => typeof value === 'string').join('\n')
  const values = {}
  for (const keyword of NUMERIC_KEYWORDS) {
    if (Array.isArray(card.keywords) && card.keywords.length > 0
      && !card.keywords.some((item) => item.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
      continue
    }
    const matches = [...text.matchAll(new RegExp(`\\b${keyword}\\s+(?:\\{(\\d+)\\}(?!\\{)|(\\d+))`, 'gi'))]
      .map((match) => Number(match[1] ?? match[2]))
    if (matches.length === 0
      || !matches.every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 999)
      || !matches.every((value) => value === matches[0])) continue
    values[keyword] = matches[0]
  }
  return values
}

export function extractStartingIntensity(card) {
  const text = [
    card.oracle_text,
    ...(card.card_faces ?? []).map((face) => face.oracle_text),
  ].filter((value) => typeof value === 'string').join('\n')
  const match = text.match(/\bStarting intensity\s+(\d+)\b/i)
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// DF6 (open defect 3): the lines of a text that are keyword lines (702.16): no reminder or
// quoted text, no ability word, no final period. "Enchanted creature has protection
// from red." or "~ gains protection from ... until end of turn." are not.
function ownKeywordLines(text) {
  return text.replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '').split('\n')
    .map((line) => line.trim().replace(/^[^—]{1,40} — /, '').toLocaleLowerCase('en'))
    .filter((line) => line && !line.endsWith('.'))
}

const GRANTABLE_KEYWORDS = new Set(['flying', 'trample', 'haste', 'vigilance', 'lifelink', 'deathtouch', 'first strike', 'double strike',
  'reach', 'menace', 'hexproof', 'indestructible', 'defender', 'shroud', 'fear', 'intimidate'])

export function extractCardKeywords(card) {
  const text = [
    card.oracle_text,
    ...(card.card_faces ?? []).map((face) => face.oracle_text),
  ].filter((value) => typeof value === 'string').join('\n')
  const own = ownKeywordLines(text)
  const isOwn = (keyword) => own.some((line) => line.includes(keyword.toLocaleLowerCase('en')))
  // A protection the text only gives to others or gains is no keyword of the card; earlier
  // catalogs stored them, so stored keywords are filtered too.
  // The 27,000 step: an evergreen keyword the text only grants to others or gains under a condition is no keyword of
  // the card either (Commander Mustard: "Other Soldiers you control have vigilance, trample, and haste").
  const keywords = (Array.isArray(card.keywords) ? [...card.keywords] : [])
    .filter((keyword) => typeof keyword !== 'string' || !(/^protection from /i.test(keyword) || GRANTABLE_KEYWORDS.has(keyword.toLocaleLowerCase('en')))
      || isOwn(keyword))
  for (const match of text.matchAll(/\bProtection from ([^.(),\n]+)/gi)) {
    const keyword = `Protection from ${match[1].trim()}`
    if (!isOwn(keyword)) continue
    if (!keywords.some((existing) => existing.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
      keywords.push(keyword)
    }
  }
  if (/\bRegenerate\b/i.test(text)
    && !keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'regenerate')) {
    keywords.push('Regenerate')
  }
  return keywords
}

const MANA_COLORS_BY_SYMBOL = Object.freeze({
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
  C: 'colorless',
  S: 'snow',
})

// The catalog's keyword costs: the extracted ones with the stored ones over them, except those the
// extraction finds cut short (earlier catalogs stored the cut value).
export function mergeKeywordCosts(card, stored) {
  const cut = []
  const merged = { ...extractKeywordCosts(card, cut), ...(stored ?? {}) }
  for (const keyword of cut) delete merged[keyword]
  return merged
}

const COST_KEYWORDS = [
  'Echo',
  'Unearth',
  'Regenerate',
  'Cumulative upkeep',
  'Embalm',
  'Eternalize',
  'Encore',
  'Transmute',
  'Replicate',
  'Multikicker',
  'Offspring',
  'Prototype',
  'Disguise',
  'Exhaust',
  'Cycling',
  'Affinitycycling',
  'Landcycling',
  'Basic landcycling',
  'Plainscycling',
  'Islandcycling',
  'Swampcycling',
  'Mountaincycling',
  'Forestcycling',
  'Wizardcycling',
  'Slivercycling',
  'Halflingcycling',
  'Warp',
  'Mayhem',
  'Freerunning',
  'Prowl',
  'Miracle',
  'Sneak',
  'Level up',
  'Awaken',
  'Megamorph',
  'Squad',
  'Bestow',
  'Harmonize',
  'Beam me up',
  'Recover',
  'Aura Swap',
  'Reconfigure',
  'Disturb',
  'More Than Meets the Eye',
  'Impending',
  'Web-slinging',
  'Commander ninjutsu',
  'Craft',
  'Mutate',
  'Augment',
  'Forecast',
  'Specialize',
  'Splice onto Arcane',
]

export function extractKeywordCosts(card, cutKeywordCosts) {
  const text = [
    card.oracle_text,
    ...(card.card_faces ?? []).map((face) => face.oracle_text),
  ].filter((value) => typeof value === 'string').join('\n')
  const values = {}
  for (const keyword of COST_KEYWORDS) {
    const hasKeyword = Array.isArray(card.keywords)
      && card.keywords.some((item) => item.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
    if (!hasKeyword && !(keyword === 'Regenerate' && /\bRegenerate\b/i.test(text))) continue
    if (keyword === 'Cumulative upkeep') {
      const lifeCosts = [...text.matchAll(
        /\bCumulative upkeep\s*[—–-]\s*Pay\s+([1-9]\d*) life\./gi,
      )].map((match) => Number(match[1]))
      if (lifeCosts.length > 0 && lifeCosts.every((cost) => cost === lifeCosts[0])) {
        values[keyword] = { life: lifeCosts[0] }
        continue
      }
    }
    const manaSymbols = '((?:\\{(?:\\d+|[WUBRGCS])\\})+)'
    const pattern = keyword === 'Regenerate'
      ? `(?:${manaSymbols}\\s*:\\s*Regenerate|Regenerate\\s+${manaSymbols})`
      : keyword === 'Craft'
        ? `Craft\\s+with\\s+[^{}\\n]+\\s*${manaSymbols}`
      : keyword === 'Forecast'
        ? `Forecast\\s*[—–-]\\s*${manaSymbols}`
      : keyword === 'Splice onto Arcane'
        ? `Splice\\s+onto\\s+Arcane\\s+${manaSymbols}`
      : keyword === 'Exhaust'
        ? `Exhaust\\s*[—-]\\s*${manaSymbols}\\s*:`
        : keyword === 'Warp'
          ? `Warp\\s*[—-]\\s*${manaSymbols}`
            : keyword === 'Awaken'
              ? `Awaken\\s+\\d+\\s*[—–-]\\s*${manaSymbols}`
              : keyword === 'Impending'
                ? `Impending\\s+\\d+\\s*[—–-]\\s*${manaSymbols}`
            : keyword === 'Squad'
              ? `Squad\\s+${manaSymbols}`
            : `${keyword.replaceAll(' ', '\\s+')}\\s+${manaSymbols}`
    const matches = [...text.matchAll(new RegExp(pattern, 'gi'))]
    if (matches.length === 0) continue
    // A cost that goes on with a symbol the pattern doesn't read (hybrid, Phyrexian, X) would be
    // cut short ({2} for Mutate {2}{B/G}{B/G}): no catalog cost; such a card writes its cost itself.
    if (matches.some((match) => text[match.index + match[0].length] === '{')) {
      cutKeywordCosts?.push(keyword)
      continue
    }
    const costs = matches.map((match) => {
      const cost = {
        generic: 0,
        white: 0,
        blue: 0,
        black: 0,
        red: 0,
        green: 0,
        colorless: 0,
      }
      const symbols = (match[1] ?? match[2] ?? match[3]).match(/\{(\d+|[WUBRGCS])\}/g) ?? []
      for (const symbol of symbols) {
        const value = symbol.slice(1, -1)
        if (/^\d+$/.test(value)) cost.generic += Number(value)
        else if (value === 'S') cost.snow = (cost.snow ?? 0) + 1
        else cost[MANA_COLORS_BY_SYMBOL[value]] += 1
      }
      return cost
    })
    if (keyword === 'Exhaust' || (keyword === 'Regenerate' && costs.length > 1)) {
      values[keyword] = costs
    } else if (costs.every((cost) => Object.keys(cost).every((key) => cost[key] === costs[0][key]))) {
      values[keyword] = costs[0]
    }
  }
  return values
}
