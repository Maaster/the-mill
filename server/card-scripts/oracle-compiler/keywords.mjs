// Clean-room keyword & keyword-cost line parser for Scryfall Oracle text.
// Distinguishes keywords handled directly from Scryfall catalog data by the
// engine (server/card-rules/keywords.mjs) from keywords that emit explicit
// fields onto permanentSpell, spell, or face.abilities.

import { parseManaCostWithOptionalX, parsePlainManaCost, parseSmallInt } from './mana.mjs'

// Keywords the runtime engine reads directly from Scryfall catalog `card.keywords`
// (and `keywordValues` / `keywordCosts`) with zero extra fields required on the face.
const CATALOG_BARE_KEYWORDS = new Set([
  'flying', 'first strike', 'double strike', 'deathtouch', 'defender', 'flash',
  'haste', 'hexproof', 'indestructible', 'lifelink', 'menace', 'reach', 'shroud',
  'trample', 'vigilance', 'prowess', 'changeling', 'devoid', 'decayed', 'wither',
  'infect', 'undying', 'persist', 'exalted', 'battle cry', 'flanking', 'horsemanship',
  'fear', 'intimidate', 'shadow', 'skulk', 'banding', 'phasing', 'evolve', 'extort',
  'ingest', 'melee', 'mentor', 'myriad', 'provoke', 'training', 'unleash', 'dethrone',
  'cascade', 'convoke', 'delve', 'improvise', 'ravenous', 'riot', 'enlist', 'soulbond',
  'sunburst', 'split second', 'umbra armor', 'assist', 'partner', 'choose a background',
  "doctor's companion", 'friends forever', 'living weapon', 'for mirrodin!',
  'forestwalk', 'islandwalk', 'mountainwalk', 'plainswalk', 'swampwalk',
  'nonbasic landwalk', 'desertwalk', 'legendary landwalk', 'snow forestwalk',
  'snow islandwalk', 'snow mountainwalk', 'snow plainswalk', 'snow swampwalk',
  'islandhome', 'exploit', 'storm', 'gravestorm', 'undaunted', 'ascend',
  'daybound', 'nightbound', 'disturb', 'cleave', 'bargain', 'celebration',
  'start your engines!', 'offspring', 'harmonize', 'behold', 'void',
  'mayhem', 'sneak', 'warp', 'rebound', 'retrace', 'jump-start', 'conspire', 'cipher',
  'epic', 'fuse', 'aftermath', 'partner—character select',
])

// Numeric keywords read directly from catalog `keywordValues` (e.g. "Toxic 2", "Modular 1").
// Note: 'backup' is excluded because Backup cards grant subsequent abilities to the backed-up creature.
const CATALOG_NUMERIC_KEYWORDS = new Set([
  'annihilator', 'absorb', 'graft', 'toxic', 'poisonous', 'bloodthirst', 'renown',
  'frenzy', 'afflict', 'bushido', 'rampage', 'soulshift', 'fading', 'vanishing',
  'dredge', 'firebending', 'mobilize', 'fabricate', 'modular', 'afterlife',
  'amplify', 'tribute', 'crew', 'saddle', 'station', 'endure', 'star', 'ripple',
  'suspend', 'hideaway',
])

// Simple mana-cost keywords read directly from catalog `keywordCosts` when plain mana.
// Note: 'outlast' and 'scavenge' are excluded because they require explicit activated abilities.
const CATALOG_COST_KEYWORDS = new Set([
  'cycling', 'plainscycling', 'islandcycling', 'swampcycling', 'mountaincycling',
  'forestcycling', 'basic landcycling', 'landcycling', 'wizardcycling', 'slivercycling',
  'typecycling', 'transmute', 'unearth', 'echo', 'encore', 'cumulative upkeep',
  'regenerate', 'transfigure', 'embalm', 'eternalize', 'reinforce',
  'bloodrush', 'level up', 'monstrosity', 'adapt', 'replicate',
])

const PROTECTION_QUALITY_RE = /^(?:white|blue|black|red|green|creatures|artifacts|enchantments|planeswalkers|instants|sorceries|lands|snow|multicolored|monocolored|arcane|everything|non-spirit creatures|angels|archons|assassins|beasts|clerics|coyotes|demons|dragons|elves|goblins|homarids|humans|kavus|kavu|robots|spirits|vampires|werewolves|wizards|zombies)$/i

const AFFINITY_MAP = Object.freeze({
  artifacts: 'artifacts',
  creatures: 'creatures',
  'artifact creatures': 'artifactCreatures',
  enchantments: 'enchantments',
  planeswalkers: 'planeswalkers',
  outlaws: 'outlaws',
})

const HEXPROOF_FROM_QUALITIES = new Set([
  'white', 'blue', 'black', 'red', 'green', 'monocolored', 'multicolored',
  'instants', 'sorceries', 'artifacts', 'enchantments', 'creatures', 'planeswalkers',
  'black and from green', 'white and from blue', 'blue and from black',
  'red and from green', 'white and from black',
])

function isPlainProtectionClause(clause) {
  const m = /^protection from (.+)$/i.exec(clause.trim())
  if (!m) return false
  const parts = m[1].split(/,\s*(?:and\s+)?from\s+|\s+and\s+from\s+|\s+and\s+/i)
  return parts.length > 0 && parts.every((p) => PROTECTION_QUALITY_RE.test(p.trim()))
}

/**
 * Attempt to parse a single Oracle text line as pure keyword(s) and/or keyword-cost
 * declarations, mutating `ctx.permanentSpell`, `ctx.spellExtras`, `ctx.abilities`,
 * or `ctx.catalogKeywords` as appropriate.
 * Returns `true` if the entire line was consumed cleanly, `false` otherwise.
 */
export function tryParseKeywordLine(line, ctx) {
  const trimmed = line.trim()
  if (!trimmed) return true

  // 0. Standalone full-line keyword clauses that legitimately contain periods/commas
  //    (e.g. "Escape—{1}{B}{B}, Exile three other cards from your graveyard.", "Ward—Pay 3 life.", "Partner with ...")
  if (/^(?:escape[—-]|ward[—-]|partner with )/i.test(trimmed)) {
    const staged = { permanentSpell: {}, spellExtras: {}, abilities: [], catalogKeywords: [] }
    if (/^partner with [A-Z]/i.test(trimmed)) {
      ctx.catalogKeywords.push('partner')
      return true
    }
    if (matchSingleKeywordClause(trimmed, ctx, staged)) {
      Object.assign(ctx.permanentSpell, staged.permanentSpell)
      Object.assign(ctx.spellExtras, staged.spellExtras)
      ctx.abilities.push(...staged.abilities)
      ctx.catalogKeywords.push(...staged.catalogKeywords)
      return true
    }
  }

  // 1. Comma-separated list of bare/numeric/protection keywords on one line
  //    e.g., "Flying, first strike, lifelink", "Flying, ward {2}", "Protection from red, haste"
  //    Be careful not to split lines that contain sentences/periods/colons/em-dashes unless pure keyword clauses.
  if (!trimmed.includes('.') && !trimmed.includes(':') && !trimmed.includes('"')) {
    const clauses = trimmed.split(/[,;]\s+/)
    const staged = { permanentSpell: {}, spellExtras: {}, abilities: [], catalogKeywords: [] }
    let allMatched = true
    for (const clause of clauses) {
      if (!matchSingleKeywordClause(clause.trim(), ctx, staged)) {
        allMatched = false
        break
      }
    }
    if (allMatched && clauses.length > 0) {
      Object.assign(ctx.permanentSpell, staged.permanentSpell)
      Object.assign(ctx.spellExtras, staged.spellExtras)
      ctx.abilities.push(...staged.abilities)
      ctx.catalogKeywords.push(...staged.catalogKeywords)
      return true
    }
  }

  return false
}

function matchSingleKeywordClause(clause, ctx, staged) {
  const lower = clause.toLocaleLowerCase('en')
  const isPermanent = ctx.isPermanent
  const isSpell = ctx.isInstantOrSorcery

  // Bare evergreen / deciduous keyword
  if (CATALOG_BARE_KEYWORDS.has(lower)) {
    if (lower === 'riot' && isPermanent) staged.permanentSpell.riot = true
    if (lower === 'ravenous' && isPermanent && ctx.hasX) staged.permanentSpell.entryCounterFromX = { counterType: '+1/+1' }
    if (lower === 'rebound' && isSpell) staged.spellExtras.rebound = true
    if (lower === 'retrace' && isSpell) staged.spellExtras.retrace = true
    if (lower === 'jump-start' && isSpell) staged.spellExtras.jumpStart = true
    if (lower === 'conspire' && isSpell) staged.spellExtras.conspire = true
    if (lower === 'cipher' && isSpell) staged.spellExtras.cipher = true
    if (lower === 'epic' && isSpell) staged.spellExtras.epic = true
    if (lower === 'demonstrate' && isSpell) staged.spellExtras.demonstrate = true
    if (lower === 'fuse' && isSpell && !ctx.isSecondFace) staged.spellExtras.fuse = true
    if (lower === 'aftermath' && isSpell) staged.spellExtras.aftermath = true
    staged.catalogKeywords.push(lower)
    return true
  }

  // Protection from <quality> [and from <quality>]
  if (isPlainProtectionClause(clause)) {
    staged.catalogKeywords.push(lower)
    return true
  }

  // Hexproof from <quality>
  const hexMatch = /^hexproof from (.+)$/i.exec(clause)
  if (hexMatch && isPermanent) {
    const rawQ = hexMatch[1].trim().toLocaleLowerCase('en')
    const parts = rawQ.split(/\s+and\s+from\s+/i).map((s) => s.trim())
    const valid = new Set(['white', 'blue', 'black', 'red', 'green', 'monocolored', 'multicolored',
      'instants', 'sorceries', 'artifacts', 'enchantments', 'creatures', 'planeswalkers'])
    if (parts.length > 0 && parts.every((p) => valid.has(p))) {
      staged.abilities.push({ kind: 'hexproofFrom', qualities: parts })
      return true
    }
  }

  // Ward {N} (plain mana cost is read natively from catalog; Ward—Pay N life handled via ability)
  const wardManaMatch = /^ward\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (wardManaMatch && isPermanent) {
    const mana = parsePlainManaCost(wardManaMatch[1])
    if (mana) {
      staged.catalogKeywords.push('ward')
      return true
    }
  }
  const wardLifeMatch = /^ward[—-]pay\s+(\d+)\s+life\.?$/i.exec(clause)
  if (wardLifeMatch && isPermanent) {
    const amount = Number(wardLifeMatch[1])
    if (Number.isSafeInteger(amount) && amount >= 1 && amount <= 20) {
      const label = `Pay ${amount} life`
      staged.abilities.push({
        kind: 'triggered',
        trigger: 'opponentControlsSpellOrAbilityTargetsSelf',
        ward: true,
        effect: [{
          type: 'effectProgram',
          bindings: { wardPayer: 'eventSourceController' },
          targetStackObjectId: 'eventStackObject',
          label: `Ward—${label}`,
          program: [
            {
              do: 'if',
              condition: { compare: { payableLife: { binding: 'wardPayer' } }, is: 'gte', to: amount },
              then: [
                {
                  do: 'chooseOption',
                  chooser: { binding: 'wardPayer' },
                  bind: 'wardChoice',
                  prompt: `Ward: ${label}?`,
                  from: { values: [{ value: 'pay', label }, { value: 'decline', label: 'Decline' }] },
                },
                {
                  do: 'if',
                  condition: { chosen: 'wardChoice', value: 'pay' },
                  then: [{ op: 'loseLife', players: { binding: 'wardPayer' }, amount }],
                  else: [{ op: 'counter', stackObject: { slot: 'targetStackObjectId' } }],
                },
              ],
              else: [{ op: 'counter', stackObject: { slot: 'targetStackObjectId' } }],
            },
          ],
        }],
      })
      return true
    }
  }

  // Numeric keywords: "<Keyword> N"
  const numMatch = /^([a-z][a-z ]*?)\s+(\d+|X)$/i.exec(clause)
  if (numMatch) {
    const kw = numMatch[1].toLocaleLowerCase('en')
    const rawN = numMatch[2]
    if (kw === 'devour' && isPermanent) {
      if (rawN === 'X') { staged.permanentSpell.devourX = true; return true }
      const n = Number(rawN)
      if (n >= 1 && n <= 20) { staged.permanentSpell.devour = n; return true }
    }
    if (kw === 'casualty') {
      const n = Number(rawN)
      if (Number.isSafeInteger(n) && n >= 1 && n <= 20) {
        if (isSpell) { staged.spellExtras.casualty = n; return true }
        if (isPermanent) { staged.permanentSpell.casualty = n; return true }
      }
    }
    if (rawN !== 'X' && CATALOG_NUMERIC_KEYWORDS.has(kw)) {
      staged.catalogKeywords.push(kw)
      return true
    }
  }

  // Affinity for <kind> (artifacts, creatures, basic lands, tribes)
  const affMatch = /^affinity for ([a-z][a-z ]*)$/i.exec(clause)
  if (affMatch) {
    const kindLower = affMatch[1].trim().toLocaleLowerCase('en')
    const landMap = { plains: 'Plains', islands: 'Island', swamps: 'Swamp', mountains: 'Mountain', forests: 'Forest' }
    const mapped = AFFINITY_MAP[kindLower] ?? landMap[kindLower]
    if (mapped) {
      if (isPermanent) { staged.permanentSpell.affinityFor = mapped; return true }
      if (isSpell) { staged.spellExtras.affinityFor = mapped; return true }
    }
  }

  // Splice onto Arcane {cost} / Splice onto instant or sorcery {cost}
  const spliceMatch = /^splice onto (arcane|instant or sorcery)\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (spliceMatch && isSpell) {
    const cost = parsePlainManaCost(spliceMatch[2])
    if (cost) {
      const onto = /^arcane$/i.test(spliceMatch[1]) ? 'Arcane' : 'instantOrSorcery'
      staged.spellExtras.splice = { cost, onto }
      staged.catalogKeywords.push('splice')
      return true
    }
  }

  // Awaken N—{cost}
  const awakenMatch = /^awaken\s+(\d+)[—-]((?:\{[^}]+\})+)$/i.exec(clause)
  if (awakenMatch && isSpell) {
    const amount = Number(awakenMatch[1])
    const cost = parsePlainManaCost(awakenMatch[2])
    if (amount >= 1 && amount <= 10 && cost) {
      staged.spellExtras.awakenCost = cost
      staged.spellExtras.awakenAmount = amount
      staged.catalogKeywords.push('awaken')
      return true
    }
  }

  // Reinforce N—{cost}
  const reinforceMatch = /^reinforce\s+(\d+)[—-]((?:\{[^}]+\})+)$/i.exec(clause)
  if (reinforceMatch && isPermanent) {
    const amount = Number(reinforceMatch[1])
    const cost = parsePlainManaCost(reinforceMatch[2])
    if (amount >= 1 && amount <= 20 && cost) {
      const targets = [{ cardId: 'targetCard', requirePermanent: true, requireCreature: true }]
      staged.abilities.push({
        kind: 'activated',
        cost: { manaCost: cost },
        activationZone: 'hand',
        discardSource: true,
        targets,
        effect: [{
          type: 'effectProgram',
          label: `Reinforce ${amount}—${reinforceMatch[2]}: Put ${amount} +1/+1 counter${amount > 1 ? 's' : ''} on target creature.`,
          targets,
          targetCardId: 'targetCard',
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } }, counterType: '+1/+1', amount }],
        }],
      })
      return true
    }
  }

  // Enchant <target> on Auras
  const enchantMatch = /^enchant\s+(.+)$/i.exec(clause)
  if (enchantMatch && isPermanent && /\bAura\b/i.test(ctx.typeLine)) {
    const targetText = enchantMatch[1].trim().toLocaleLowerCase('en')
    if (targetText === 'creature') { staged.permanentSpell.enchant = 'creature'; return true }
    if (targetText === 'creature you control') { staged.permanentSpell.enchant = 'creatureYouControl'; return true }
    if (targetText === 'land') { staged.permanentSpell.enchant = 'land'; return true }
    if (targetText === 'player') { staged.permanentSpell.enchant = 'player'; return true }
    if (targetText === 'opponent') { staged.permanentSpell.enchant = 'opponent'; return true }
    if (targetText === 'artifact') { staged.permanentSpell.enchant = 'artifact'; return true }
    if (targetText === 'artifact or creature') { staged.permanentSpell.enchant = 'artifactOrCreature'; return true }
    if (targetText === 'permanent') { staged.permanentSpell.enchant = { where: {} }; return true }
    if (targetText === 'nonland permanent') { staged.permanentSpell.enchant = { where: { not: { types: ['Land'] } } }; return true }
    if (targetText === 'creature an opponent controls') { staged.permanentSpell.enchant = { where: { types: ['Creature'], controller: 'opponents' } }; return true }
    if (targetText === 'land you control') { staged.permanentSpell.enchant = { where: { types: ['Land'], controller: 'you' } }; return true }
    if (targetText === 'artifact or enchantment') { staged.permanentSpell.enchant = { where: { anyTypes: ['Artifact', 'Enchantment'] } }; return true }
    if (targetText === 'enchantment') { staged.permanentSpell.enchant = { where: { types: ['Enchantment'] } }; return true }
    if (targetText === 'planeswalker') { staged.permanentSpell.enchant = { where: { types: ['Planeswalker'] } }; return true }
    if (targetText === 'creature or planeswalker') { staged.permanentSpell.enchant = { where: { anyTypes: ['Creature', 'Planeswalker'] } }; return true }
    if (targetText === 'tapped creature') { staged.permanentSpell.enchant = { where: { types: ['Creature'], tapped: true } }; return true }
    if (targetText === 'green creature') { staged.permanentSpell.enchant = { where: { types: ['Creature'], hasColor: 'G' } }; return true }
    if (targetText === 'white creature') { staged.permanentSpell.enchant = { where: { types: ['Creature'], hasColor: 'W' } }; return true }
    if (targetText === 'blue creature') { staged.permanentSpell.enchant = { where: { types: ['Creature'], hasColor: 'U' } }; return true }
    if (targetText === 'black creature') { staged.permanentSpell.enchant = { where: { types: ['Creature'], hasColor: 'B' } }; return true }
    if (targetText === 'red creature') { staged.permanentSpell.enchant = { where: { types: ['Creature'], hasColor: 'R' } }; return true }
  }

  // Equip {cost}
  const equipMatch = /^equip\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (equipMatch && isPermanent && /\bEquipment\b/i.test(ctx.typeLine)) {
    const mana = parsePlainManaCost(equipMatch[1])
    if (mana) {
      staged.abilities.push({ kind: 'equip', cost: { manaCost: mana } })
      return true
    }
  }

  // Ninjutsu {cost}
  const ninjutsuMatch = /^ninjutsu\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (ninjutsuMatch && isPermanent) {
    const mana = parsePlainManaCost(ninjutsuMatch[1])
    if (mana) {
      staged.abilities.push({ kind: 'ninjutsu', cost: { manaCost: mana } })
      return true
    }
  }

  // Megamorph {cost} (702.37b): runtime already adds the Megamorph +1/+1 counter automatically from catalog keywords
  const megamorphMatch = /^megamorph\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (megamorphMatch && isPermanent) {
    const mana = parsePlainManaCost(megamorphMatch[1])
    if (mana) {
      staged.permanentSpell.morph = mana
      staged.catalogKeywords.push('megamorph')
      return true
    }
  }

  // Prototype {cost} — P/T (718.3)
  const protoMatch = /^prototype\s+((?:\{[^}]+\})+)\s*[—-]\s*(\d+)\/(\d+)$/i.exec(clause)
  if (protoMatch && isPermanent) {
    const cost = parsePlainManaCost(protoMatch[1])
    const power = Number(protoMatch[2])
    const toughness = Number(protoMatch[3])
    if (cost && Number.isSafeInteger(power) && Number.isSafeInteger(toughness)) {
      const COLOR_TO_LETTER = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }
      const colors = Object.entries(COLOR_TO_LETTER)
        .filter(([k]) => (cost[k] ?? 0) > 0)
        .map(([, letter]) => letter)
      staged.permanentSpell.prototype = { cost, power, toughness, colors }
      return true
    }
  }

  // Permanent cast-option keywords with plain mana cost
  const permCostKw = /^(morph|disguise|dash|evoke|madness|foretell|blitz|bestow|plot|squad|offspring|spectacle|surge|emerge|warp|sneak|mayhem|freerunning|disturb)\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (permCostKw && isPermanent) {
    const kw = permCostKw[1].toLocaleLowerCase('en')
    const parsed = parseManaCostWithOptionalX(permCostKw[2])
    if (parsed && !parsed.hasX) {
      if (kw === 'offspring' && ctx.permanentType !== 'creature') return false
      if (kw === 'squad' && !['creature', 'enchantment', 'artifact'].includes(ctx.permanentType)) return false
      staged.permanentSpell[kw] = parsed.manaCost
      return true
    }
    if (parsed && parsed.hasX && (kw === 'morph' || kw === 'disguise')) {
      staged.permanentSpell[kw] = parsed.manaCost
      staged.permanentSpell[`${kw}X`] = true
      if (parsed.xMultiplier) staged.permanentSpell[`${kw}XMultiplier`] = parsed.xMultiplier
      return true
    }
  }

  // Spell cast-option keywords with plain mana cost (flashback, buyback, madness, foretell, spectacle, surge, plot, overload, strive, entwine, escalate)
  const spellCostKw = /^(flashback|buyback|madness|foretell|spectacle|surge|plot|overload|strive|entwine|escalate|harmonize|mayhem|sneak|freerunning)\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (spellCostKw && isSpell) {
    const kw = spellCostKw[1].toLocaleLowerCase('en')
    const parsed = parseManaCostWithOptionalX(spellCostKw[2])
    if (parsed && !parsed.hasX) {
      staged.spellExtras[`${kw}Cost`] = parsed.manaCost
      return true
    }
    if (parsed && parsed.hasX && kw === 'foretell') {
      staged.spellExtras.foretellCost = parsed.manaCost
      staged.spellExtras.foretellX = true
      if (parsed.xMultiplier) staged.spellExtras.foretellXMultiplier = parsed.xMultiplier
      return true
    }
  }

  // Suspend N—{cost} (handled natively via catalog/textFacts when plain mana)
  const suspendMatch = /^suspend\s+(\d+)[—-]((?:\{[^}]+\})+)$/i.exec(clause)
  if (suspendMatch) {
    const mana = parsePlainManaCost(suspendMatch[2])
    if (mana) {
      staged.catalogKeywords.push('suspend')
      return true
    }
  }

  // Impending N—{cost}
  const impendingMatch = /^impending\s+(\d+)[—-]((?:\{[^}]+\})+)$/i.exec(clause)
  if (impendingMatch && isPermanent) {
    const amount = Number(impendingMatch[1])
    const cost = parsePlainManaCost(impendingMatch[2])
    if (cost && amount >= 1 && amount <= 20) {
      staged.permanentSpell.impending = { amount, cost }
      return true
    }
  }

  // Escape—{cost}, Exile N other cards from your graveyard.
  const escapeMatch = /^escape[—-]((?:\{[^}]+\})+),\s+exile\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+other\s+cards?\s+from\s+your\s+graveyard\.?$/i.exec(clause)
  if (escapeMatch) {
    const cost = parsePlainManaCost(escapeMatch[1])
    const count = parseSmallInt(escapeMatch[2], { min: 1, max: 20 })
    if (cost && count !== null) {
      if (isPermanent) {
        staged.permanentSpell.escape = cost
        staged.permanentSpell.escapeExileCount = count
        return true
      }
      if (isSpell) {
        staged.spellExtras.escapeCost = cost
        staged.spellExtras.escapeExileCount = count
        return true
      }
    }
  }

  // Outlast {cost} (702.107a): "{cost}, {T}: Put a +1/+1 counter on this creature. Activate only as a sorcery."
  const outlastMatch = /^outlast\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (outlastMatch && isPermanent) {
    const mana = parsePlainManaCost(outlastMatch[1])
    if (mana) {
      staged.abilities.push({
        kind: 'activated',
        cost: { manaCost: mana, tap: true },
        sorcerySpeed: true,
        effect: [{
          type: 'effectProgram',
          label: `Outlast ${outlastMatch[1]}`,
          program: [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }],
        }],
      })
      return true
    }
  }

  // Scavenge {cost} (702.97a): "{cost}, Exile this card from your graveyard: Put a number of +1/+1 counters equal to this card's power on target creature. Activate only as a sorcery."
  const scavengeMatch = /^scavenge\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (scavengeMatch && isPermanent) {
    const mana = parsePlainManaCost(scavengeMatch[1])
    if (mana) {
      const target = [{ cardId: 'targetCard', requireCreature: true }]
      staged.abilities.push({
        kind: 'activated',
        activationZone: 'graveyard',
        exileSource: true,
        cost: { manaCost: mana },
        sorcerySpeed: true,
        targets: target,
        effect: [{
          type: 'effectProgram',
          label: `Scavenge ${scavengeMatch[1]}`,
          targets: target,
          targetCardId: 'targetCard',
          program: [{
            op: 'addCounters',
            objects: { card: { slot: 'targetCardId' } },
            counterType: '+1/+1',
            amount: { powerOfSource: { lookup: 'battlefieldOrSnapshot' } },
          }],
        }],
      })
      return true
    }
  }

  // Catalog-backed cost keywords (Cycling {2}, Unearth {1}{B}, Echo {3}, Transmute {1}{U}{U}, etc.)
  const catCostMatch = /^([a-z][a-z ]*?)\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (catCostMatch) {
    const kw = catCostMatch[1].toLocaleLowerCase('en')
    if (CATALOG_COST_KEYWORDS.has(kw) && parsePlainManaCost(catCostMatch[2])) {
      staged.catalogKeywords.push(kw)
      return true
    }
  }

  // Kicker {cost} (702.33): optional additional cost `id: 'kicker'`
  const kickerMatch = /^kicker\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (kickerMatch) {
    const mana = parsePlainManaCost(kickerMatch[1])
    if (mana) {
      const opt = { id: 'kicker', parts: [{ mana }] }
      if (isPermanent) {
        staged.permanentSpell.optionalCosts = [...(staged.permanentSpell.optionalCosts ?? []), opt]
        return true
      }
      if (isSpell) {
        staged.spellExtras.optionalCosts = [...(staged.spellExtras.optionalCosts ?? []), opt]
        return true
      }
    }
  }

  // Multikicker {cost}
  const multikickerMatch = /^multikicker\s+((?:\{[^}]+\})+)$/i.exec(clause)
  if (multikickerMatch && parsePlainManaCost(multikickerMatch[1])) {
    if (isPermanent) { staged.permanentSpell.multikicker = true; return true }
    if (isSpell) { staged.spellExtras.multikicker = true; return true }
  }

  return false
}
