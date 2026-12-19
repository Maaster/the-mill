// Static and player-static ability validation for card-script definitions.

// B16: keywords a static may grant that the engine reads as triggers (provoke, myriad, afterlife N, rampage N, renown N, bushido N).
import { GRANTABLE_NUMERIC_KEYWORDS, GRANTABLE_TRIGGER_KEYWORDS } from '../keyword-counters.mjs'
import { CONDITION, QUANTITY } from '../quantities.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { castFromZonePermissionError, costPartError } from '../costs.mjs'
import { DEFINITION_FIELD_EXTENSIONS } from '../card-script-fields/index.mjs'
import { extensionError } from './spell-and-cost-validator.mjs'
import { effectError, modesError, targetsError, triggeredError } from './trigger-and-target-validator.mjs'
import { activatedError } from './activated-validator.mjs'

const STATIC_FIELDS = new Set(['kind', 'affected', 'subtype', 'color', 'condition', 'power', 'toughness', 'keywords',
  'mustAttack', 'cantAttack', 'cantAttackUnlessDefenderControls', 'doesNotUntap', 'cantTurnFaceUp', 'entersTapped', 'blockerRestrictions', 'cantBlockAttackers', 'cantBeTargetedBy', 'spellCostReduction', 'spellCostIncrease',
  // CB2: "can block an additional creature each combat".
  'canBlockAdditional',
  // GA1: "<affected> has '<ability>'": the activated and triggered abilities it grants (layer 6).
  'grantAbilities',
  // SX1: characteristic-setting statics: base power and toughness (layer 7b),
  // types (layer 4), colors (layer 5) and "loses all abilities" (layer 6).
  'basePower', 'baseToughness', 'addTypes', 'addSubtypes', 'replaceTypes', 'removeCreatureTypes', 'setColors',
  'addColors', 'loseAllAbilities',
  // EY1: the chosen color, creature type or basic land type.
  'fromSourceChoice',
  // PM4: "nonbasic lands are Mountains", "enchanted land is an Island": the
  // land has only that basic land type (layer 4, 305.7).
  'setBasicLandSubtype',
  // SX3: "its activated abilities can't be activated [unless they're mana abilities]".
  'cantBeActivated',
  // SX4: "can be blocked as though they didn't have forestwalk", "can block
  // creatures with landwalk abilities as though they didn't have those
  // abilities", "assigns combat damage equal to its toughness rather than its
  // power", "is goaded".
  'ignoreLandwalk', 'blocksIgnoringLandwalk', 'assignsDamageByToughness', 'goaded',
  // O22: "can block creatures with shadow as though it had shadow" / "can block Dragons as though it had reach": `{ keyword, attackerSubtype? }`.
  'blocksAsThough',
  // SC4: "you may have it assign its combat damage as though it weren't blocked" (510.1c).
  'assignsDamageAsUnblocked',
  // TH2: "untap all permanents you control during each other player's untap step" (502.3).
  'untapsDuringOtherUntapSteps',
  // TH2: "crews Vehicles [and saddles Mounts] as though its power were 2 greater" / "using its toughness".
  'tapPowerValue',
  // SC5: "<permanents> have ward {N}": a granted ward with a generic mana cost.
  'ward',
  // SC7: "can't attack you [or planeswalkers you control]".
  'cantAttackController',
  // SN6: "[combat] damage [dealt by this creature] can't be prevented" (615.12),
  // and "can't be blocked as long as defending player controls <a permanent>".
  'damageCantBePrevented', 'cantBeBlockedWhileDefenderControls',
  // SN7: a triggered mana ability (605.1b) as a static on the permanents it
  // watches: "whenever <it> is tapped for mana, its controller adds an additional {G}".
  'additionalManaWhenTapped',
  // A1G: the number of a granted numeric keyword ("All Slivers have frenzy 1"): `keywordValues: { Frenzy: 1 }` beside `keywords`.
  'keywordValues',
  // MY4: "can't attack [or block] unless [its controller / you] pay(s) {N} [for each ...]".
  'attackCost', 'blockCost',
  // SX6: "equip abilities you activate that target this creature cost {N} less".
  'equipCostReduction',
  // EB4: "that ability triggers an additional time" (603.2d).
  'additionalTriggers',
  // TF4: "<permanents> entering don't cause abilities to trigger" (603.2g).
  'disableTriggers',
  // SC2: "you control enchanted creature" (layer 2; server/rules-static-control.mjs).
  'gainControl',
  // MZ4: "loses flying" (layer 6), "can't have or gain flying", "can block any number of creatures".
  'removeKeywords', 'cantHaveKeywords', 'canBlockAnyNumber'])

const STATIC_EXTENSION_FIELDS = new Set()
for (const extension of DEFINITION_FIELD_EXTENSIONS) {
  for (const key of Object.keys(extension.static ?? {})) {
    STATIC_FIELDS.add(key)
    STATIC_EXTENSION_FIELDS.add(key)
  }
}

const STATIC_AFFECTED = new Set(['self', 'attached', 'creaturesYouControl', 'otherCreaturesYouControl', 'creaturesOpponentsControl',
  'allCreatures', 'creatureTokensYouControl', 'creaturesOfSubtypeYouControl',
  // B24: "the same is true for creature spells you control and creature cards you own that aren't on the battlefield" (Maskwood Nexus's
  // selectors, read by rules-characteristics).
  'creatureSpellsYouCast', 'creatureCardsYouOwnOutsideBattlefieldOrStack'])
const SPELL_COST_REDUCTION_TYPES = new Set(['any', 'creature', 'instant', 'sorcery', 'instantOrSorcery', 'artifact', 'enchantment'])
// A1G: the numeric keywords a static may grant with `keywordValues` (the engine reads the granted number with getKeywordValue).
const NUMERIC_STATIC_KEYWORDS = new Set(['Toxic', 'Poisonous', 'Frenzy', 'Absorb'])
const STATIC_KEYWORDS = new Set(['Flying', 'First Strike', 'Alpha strike', 'Double Strike', 'Double strike', 'Reach', 'Trample', 'Vigilance',
  'Deathtouch', 'Lifelink', 'Haste', 'Menace', 'Hexproof', 'Indestructible', 'Defender', "Can't block", "Can't be blocked",
  // Keywords the engine enforces once granted (PK1).
  'Shroud', 'Fear', 'Intimidate', 'Shadow', 'Horsemanship', 'Wither', 'Infect',
  // T2D: a granted undying is read when the creature dies (card-rules.mjs, `hasKeyword('Undying')`); T2E: "creature tokens you control have training"
  // (combat-rules.mjs and card-rules.mjs read the granted keyword); P6.4F: "Other Dogs you control have unleash" (Tesak, Judith's Hellhound; card-rules.mjs and combat-rules.mjs read `hasKeyword('Unleash')`).
  'Undying', 'Persist', 'Training', 'Unleash',
  // U1C: a granted extort is read like the printed one (card-rules.mjs, `hasKeyword('Extort')`): Pontiff of Blight.
  'Extort',
  // MBC: Ekthi, Contaminator Priest ("Each Equipment you control has living weapon.").
  'Living weapon',
  'Forestwalk', 'Islandwalk', 'Swampwalk', 'Mountainwalk', 'Plainswalk',
  // O15J: "creatures you control have skulk" (combat-rules.mjs and combat-legality.mjs read the creature's current keywords).
  'Skulk',
  // O10G: a card whose catalog keywords lack it (Rime Dryad's snow forestwalk; combat-legality reads the snow landwalks).
  'Snow Forestwalk', 'Snow Swampwalk',
  // T8: "If this creature would be destroyed, regenerate it": rules-state.mjs consumeRegenerationShield reads it.
  'Regenerates when it would be destroyed',
  // T8: "If enchanted permanent would be destroyed, instead sacrifice this Aura and it gains indestructible until end of turn" (rules-state.mjs findUmbraArmorAura).
  'Sacrifice this Aura instead of destroying enchanted permanent',
  // AD1: combat-rules CAN_ATTACK_WITH_DEFENDER, read when attackers are declared.
  "Can attack as though it didn't have defender",
  // CW1: combat-block-requirements.mjs, read when blockers are declared.
  'Must be blocked if able', 'Must be blocked by two or more creatures if able', 'All creatures able to block it do so', 'Exploit',
  // KE2: combat-block-requirements.mjs, read when blockers are finished (509.1c).
  'Blocks each combat if able',
  // CW2: combat-block-requirements.mjs, read when attackers and blockers are finished (506.5).
  "Can't attack alone", "Can't block alone", 'Can only attack alone',
  // DX3: protection from a color, granted by a static ability; the engine reads
  // it from the characteristics for damage, enchanting, blocking and targeting
  // (isProtectedFromCard).
  'Protection from white', 'Protection from blue', 'Protection from black', 'Protection from red', 'Protection from green',
  // O1E: the qualities isProtectedFromCard also reads (multicolored: 105.2c; creatures: the source is a creature).
  'Protection from multicolored', 'Protection from creatures',
  // O10B: "has protection from artifacts" (isProtectedFromCard reads the 'artifacts' quality).
  'Protection from artifacts',
  // O9A: a level-granted protection (Hexdrinker), read by isProtectedFromCard like the others.
  'Protection from instants', 'Protection from everything',
  // T8: "other Knights you control have protection from Assassins" (isProtectedFromCard reads the creature subtype quality).
  'Protection from Assassins',
  // V7: "other Cats you control have protection from Dogs" (Feline Sovereign); "protection from enchantments" (Tattoo Ward); F1E: "protection from Vampires" (Katilda's Rising Dawn).
  'Protection from Dogs', 'Protection from enchantments', 'Protection from Vampires',
  // A16: "Green creatures and white creatures have protection from Gorgons" (Masked Gorgon), read as the subtype quality like the others.
  'Protection from Gorgons',
  // P6.3B: "both creatures have protection from Zombies" (Diregraf Escort).
  'Protection from Zombies',
  // P6.5C: "Cats you control have protection from Rats" (Hungry Lynx).
  'Protection from Rats',
  // P6.5A: "Wraiths you control have protection from Ring-bearers" (Lord of the Nazgûl).
  'Protection from ring-bearers',
  // S2G: "has mentor" (card-rules.mjs reads a granted Mentor from the characteristics when attackers are declared).
  'Mentor',
  // T1F: "other Spirits you control have melee" (keyword-abilities.mjs reads the granted keyword from the characteristics, as it does for Fang of the Pack's until-end-of-turn grant).
  'Melee',
  // T3B: "other creatures you control have dethrone" (combat-rules.mjs and card-rules.mjs read the granted keyword from the characteristics when attackers are declared).
  'Dethrone',
  // O11A: "has banding as long as ..." (combat-rules.mjs reads it from the characteristics).
  'Banding',
  // T4A: "has prowess" (card-rules.mjs reads a granted Prowess from the characteristics for the cast trigger).
  'Prowess',
  // O17: "Auras attached to permanents you control have umbra armor" (rules-state.mjs findUmbraArmorAura reads the Aura's derived keywords).
  'Umbra armor',
  // A1C: "gains battle cry until end of turn" (card-rules.mjs reads the current keywords) and "creature tokens you control have evolve".
  'Battle cry', 'Evolve', 'Toxic', 'Poisonous', 'Frenzy', 'Absorb', 'Flanking', 'Phasing',
  // O20H: "tapped creatures you control can block as though they were untapped" (combat-rules.mjs and combat-legality.mjs read the granted keyword).
  'Can block while tapped'])

// Player effects of a static ability (PS1): each a flag or a small number.
const PLAYER_EFFECTS = Object.freeze({ hexproof: 'flag', shroud: 'flag', cantGainLife: 'flag', noMaximumHandSize: 'flag',
  // A2J: "You can't play lands" / "Players can't play lands".
  cantPlayLands: 'flag',
  maximumHandSize: 'count', maximumHandSizeChange: 'change', additionalLandPlays: 'count', unlimitedLandPlays: 'flag',
  // O23F: "if you would roll one or more dice, instead roll that many dice plus one and ignore the lowest roll": the extra dice (each such static adds one).
  rollsExtraDice: 'count',
  // #401: Planechase statics (Ichor Elixir, Susan Foreman).
  rollsExtraPlanarDice: 'count',
  planeswalkLookTopTwo: 'flag',
  // O23G: "damage that would reduce your life total to less than 1 reduces it to 1 instead" (Ali from Cairo, Worship).
  damageCantReduceLifeBelowOne: 'flag',
  // A6I: "damage that would reduce your life total to less than N reduces it to N instead" (Elderscale Wurm).
  damageCantReduceLifeBelow: 'count',
  // "You may cast <spells> as though they had flash" (FL3): an object filter on the spell's card.
  castWithFlash: 'filter',
  // "<Players> can't cast <spells>" (CC1): an object filter on the spell's card;
  // "can't cast more than N spells each turn".
  cantCast: 'filter', spellsEachTurnLimit: 'count',
  // S3F: "activated abilities of sources matching a filter can't be activated" (mana abilities included): an object filter on the source.
  cantActivate: 'filter',
  // "You can't sacrifice <permanents>" (e.g. Treasure tokens): an object filter on the permanent.
  cantSacrifice: 'filter',
  // B4: "<players> can't activate abilities that aren't mana abilities" (an object filter on the source).
  cantActivateNonMana: 'filter',
  // P6.2B: "<players> can't activate abilities that aren't mana abilities or loyalty abilities" (Overwhelming Splendor).
  cantActivateNonManaNonLoyalty: 'filter',
  // P6.2B: "You may spend mana as though it were mana of any color to cast <spells>" (Oath of Nissa).
  spendAnyColorForSpells: 'filter',
  // SC3: "can't cast more than one noncreature spell each turn".
  noncreatureSpellsEachTurnLimit: 'count',
  // "<Spells> you cast [from your hand] have cascade" (SZ1): keywords the
  // player's matching spells have as they're cast.
  grantSpellKeywords: 'spellKeywords',
  // "You may play lands from your graveyard" (SZ2).
  playLandsFromGraveyard: 'flag',
  // The top card of a library (SZ3 / B1): "you may look at it any time", "play with
  // it revealed", and "you may play <cards> from the top of your library" (an
  // object filter on the card, or `{ cards, oncePerTurn?, asThoughFlash?, grantHasteUntilEndOfTurn? }`).
  lookAtTopOfLibrary: 'flag', revealTopOfLibrary: 'flag', playFromTopOfLibrary: 'topOfLibraryPlay',
  cantCastSharedTypeWithTopOfLibrary: 'flag',
  stickerKickerCreatures: 'flag',
  // #408: Un-set dice statics (Squirrel-Powered Scheme, Krark's Other Thumb, Clam-I-Am).
  dieRollBonus: 'count',
  krarksOtherThumb: 'flag',
  clamRerollThree: 'flag',
  // "Creatures can't attack you [or planeswalkers you control] unless their
  // controller pays {N} for each of those creatures" (AT1).
  attackTax: 'attackTax',
  // "You can't lose the game" and "your opponents can't win the game" (RL2).
  cantLoseGame: 'flag', cantWinGame: 'flag',
  // "You don't lose the game for having 0 or less life" (704.5a; Transcendence).
  noLossForZeroLife: 'flag',
  // "Skip your draw step", "players skip their untap steps" (RL3).
  skipDrawStep: 'flag', skipUntapStep: 'flag',
  // V9A: "Skip your upkeep step" (500.11); A5C: "If an opponent would begin an extra turn, they skip that turn instead" (Trouble in Pairs).
  skipUpkeepStep: 'flag', skipExtraTurns: 'flag', radiationGainsLife: 'flag',
  // B6: "your opponents can't search libraries" (the players it covers).
  cantSearchLibraries: 'flag',
  castOnlyAsSorcery: 'flag',
  // "<Spells> [you control] can't be countered" (RL4): an object filter on the spell's card.
  uncounterableSpells: 'filter',
  // "Cards in graveyards can't be the targets of spells or abilities" (ST4),
  // on the players whose graveyards it covers.
  graveyardCardsCantBeTargeted: 'flag',
  // PZ2: "each <kind> card in your graveyard has unearth {N} / flashback"
  // (server/zone-keyword-grants.mjs).
  grantZoneKeyword: 'zoneKeyword',
  // PZ3 / B1: "during each of your turns, you may cast a <kind> spell [or play a land] from your [or any] graveyard".
  castFromGraveyard: 'graveyardCast',
  // B1: separate graveyard land-play static with filter / oncePerTurn / anyGraveyard (Coram).
  playLandFromGraveyard: 'graveyardLandPlay',
  // B1: "you [or any player] may cast <cards> [from your hand] without paying their mana costs [once each turn] [as though they had flash]".
  castWithoutPayingManaCost: 'freeCastStatic',
  // PZ4: "can't cast more than one <kind> spell each turn": { cards, limit }.
  kindSpellsEachTurnLimit: 'kindLimit',
  // B12: player protection and hexproof-from statics (Serra's Emissary, Gor Muldrak).
  protections: 'protectionList',
  hexproofFrom: 'stringList',
  // B15: hand revealed, life total can't change, draw from bottom, counter-based max hand size.
  playWithHandRevealed: 'flag',
  lifeTotalCantChange: 'flag',
  drawFromBottom: 'flag',
  maximumHandSizeCounter: 'counterType',
  // B14: static play/cast permissions from exile (linked-exile or counter-tagged exile cards).
  playFromExile: 'exilePlay',
  // B24: "Plotting / Foretelling cards from your hand costs {N} less" and "can be done on any player's turn".
  specialActionCost: 'specialActionCost',
  // B24: "Each nonland card in your hand without foretell has foretell. Its foretell cost is its mana cost reduced by {N}."
  grantHandForetell: 'grantHandForetell',
  // B24: "The top card of your library has plot. The plot cost is equal to its mana cost. You may plot nonland cards from the top of your library."
  plotFromLibraryTop: 'flag',
  // P6.2D: Room unlock cost reduction (Inquisitive Glimmer), Boast twice (Birgi), permanent spells add types (Secret Arcade).
  unlockCostReduction: 'count',
  canBoastTwice: 'flag',
  permanentSpellsAddTypes: 'stringList' })

// B24: { action: 'plot' | 'foretell', generic?: N less, anyTurn?: true (foretell on any player's turn) }.
function specialActionCostValid(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every((key) => ['action', 'generic', 'anyTurn'].includes(key))
    && ['plot', 'foretell'].includes(value.action)
    && (value.generic === undefined || Number.isSafeInteger(value.generic) && value.generic >= 1 && value.generic <= 20)
    && (value.anyTurn === undefined || value.anyTurn === true && value.action === 'foretell')
    && (value.generic !== undefined || value.anyTurn !== undefined)
}

function kindLimitError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['cards', 'limit'].includes(key))
    || value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null
    || !Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 10
}

function graveyardCastError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true
  if (Object.keys(value).some((key) => !['cards', 'exileInstead', 'additionalCostParts', 'anyGraveyard', 'allowLandPlay', 'allowSideboard', 'landCards', 'grantDiesExileAndGainLife', 'unlimited', 'entryCounters', 'perPermanentType', 'entersTapped'].includes(key))) return true
  if (value.entersTapped !== undefined && value.entersTapped !== true) return true
  if (value.allowSideboard !== undefined && value.allowSideboard !== true) return true
  if (value.perPermanentType !== undefined && (value.perPermanentType !== true || value.unlimited !== undefined)) return true
  // A7: `unlimited` (no once-each-turn cap: "you may cast Insect spells from your graveyard"); `entryCounters`
  // ("that creature enters with a finality counter on it"), the shape of castFromZones' entry counters.
  if (value.unlimited !== undefined && value.unlimited !== true) return true
  if (value.entryCounters !== undefined && castFromZonePermissionError({ zones: ['graveyard'], entryCounters: value.entryCounters }) !== null) return true
  if (value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null) return true
  if (value.exileInstead !== undefined && value.exileInstead !== true) return true
  if (value.anyGraveyard !== undefined && value.anyGraveyard !== true) return true
  if (value.allowLandPlay !== undefined && value.allowLandPlay !== true) return true
  if (value.landCards !== undefined && (value.landCards === null || typeof value.landCards !== 'object' || Array.isArray(value.landCards)
    || OBJECT_FILTER.check(value.landCards, 'landCards') !== null)) return true
  if (value.grantDiesExileAndGainLife !== undefined && (!Number.isSafeInteger(value.grantDiesExileAndGainLife)
    || value.grantDiesExileAndGainLife < 1 || value.grantDiesExileAndGainLife > 20)) return true
  if (value.additionalCostParts !== undefined && (!Array.isArray(value.additionalCostParts)
    || value.additionalCostParts.length < 1 || value.additionalCostParts.length > 4
    || value.additionalCostParts.some((part, index) => costPartError(part, `additionalCostParts[${index}]`) !== null))) return true
  return false
}

function graveyardLandPlayError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['cards', 'oncePerTurn', 'anyGraveyard'].includes(key))
    || value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null
    || value.oncePerTurn !== undefined && value.oncePerTurn !== true
    || value.anyGraveyard !== undefined && value.anyGraveyard !== true
}

function freeCastStaticError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['cards', 'fromHand', 'fromZones', 'oncePerTurn', 'asThoughFlash', 'manaCost', 'energy', 'costParts', 'payLifeEqualToManaValue', 'yourTurnOnly'].includes(key))
    // B24: `costParts`, the non-mana alternative cost ("collect evidence 10 rather than pay the mana cost").
    || value.costParts !== undefined && (!Array.isArray(value.costParts) || value.costParts.length < 1 || value.costParts.length > 2
      || value.manaCost !== undefined || value.costParts.some((part, index) => costPartError(part, `costParts[${index}]`) !== null))
    // B24: "by paying {E} rather than paying their mana costs" (free, and that much energy).
    || value.energy !== undefined && (!Number.isSafeInteger(value.energy) || value.energy < 1 || value.energy > 20 || value.manaCost !== undefined)
    || value.payLifeEqualToManaValue !== undefined && (value.payLifeEqualToManaValue !== true || value.manaCost !== undefined || value.energy !== undefined)
    || value.yourTurnOnly !== undefined && value.yourTurnOnly !== true
    || value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null
    || value.fromHand !== undefined && value.fromHand !== true
    || value.fromZones !== undefined && (!Array.isArray(value.fromZones) || value.fromZones.length < 1
      || value.fromZones.some((z) => !['hand', 'libraryTop', 'graveyard', 'exile'].includes(z)))
    || value.oncePerTurn !== undefined && value.oncePerTurn !== true
    || value.asThoughFlash !== undefined && value.asThoughFlash !== true
    // A8A: `manaCost`: "you may pay <mana> rather than pay the mana cost for <spells> you cast" (an alternative cost, not free).
    || value.manaCost !== undefined && costPartError({ mana: value.manaCost }, 'manaCost') !== null
}

function exilePlayError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true
  const allowed = ['linkedToSource', 'withCounter', 'cards', 'allowLandPlay', 'anyColorMana', 'anyTypeMana',
    'free', 'oncePerTurn', 'ownedByControllerOnly', 'notOwnedByController', 'exiledByYourAbility',
    'onlyExiledThisTurn', 'entersWithFinalityCounter', 'additionalCostParts', 'duringYourTurn', 'flash']
  if (Object.keys(value).some((key) => !allowed.includes(key))) return true
  if (value.cards !== undefined && (value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null)) return true
  if (value.withCounter !== undefined && (typeof value.withCounter !== 'string' || !value.withCounter || value.withCounter.length > 40)) return true
  for (const flag of ['linkedToSource', 'allowLandPlay', 'anyColorMana', 'anyTypeMana', 'free', 'oncePerTurn',
    'ownedByControllerOnly', 'notOwnedByController', 'exiledByYourAbility', 'onlyExiledThisTurn', 'entersWithFinalityCounter',
    'duringYourTurn', 'flash']) {
    if (value[flag] !== undefined && value[flag] !== true) return true
  }
  if (value.additionalCostParts !== undefined && (!Array.isArray(value.additionalCostParts)
    || value.additionalCostParts.length < 1 || value.additionalCostParts.length > 4
    || value.additionalCostParts.some((part, index) => costPartError(part, `additionalCostParts[${index}]`) !== null))) return true
  return false
}

function topOfLibraryPlayError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true
  if (value.cards !== undefined) {
    return Object.keys(value).some((key) => !['cards', 'oncePerTurn', 'asThoughFlash', 'grantHasteUntilEndOfTurn', 'entryCounters', 'sharesTypeWithExiledWithSource', 'additionalCostParts'].includes(key))
      || value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
      || OBJECT_FILTER.check(value.cards, 'cards') !== null
      || value.oncePerTurn !== undefined && value.oncePerTurn !== true
      || value.asThoughFlash !== undefined && value.asThoughFlash !== true
      || value.grantHasteUntilEndOfTurn !== undefined && value.grantHasteUntilEndOfTurn !== true
      || value.sharesTypeWithExiledWithSource !== undefined && value.sharesTypeWithExiledWithSource !== true
      || value.additionalCostParts !== undefined && (!Array.isArray(value.additionalCostParts)
        || value.additionalCostParts.length < 1 || value.additionalCostParts.length > 4
        || value.additionalCostParts.some((part, index) => costPartError(part, `additionalCostParts[${index}]`) !== null))
      || value.entryCounters !== undefined && castFromZonePermissionError({ zones: ['graveyard'], entryCounters: value.entryCounters }) !== null
  }
  return OBJECT_FILTER.check(value, 'playFromTopOfLibrary') !== null
}

const MANA_COST_KEYS = new Set(['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'])
function zoneKeywordGrantError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true
  if (Object.keys(value).some((key) => !['zone', 'cards', 'keyword', 'manaCost'].includes(key)) || value.zone !== 'graveyard') return true
  if (value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null) return true
  if (['retrace', 'escape', 'mayhem', 'jumpStart', 'scavenge'].includes(value.keyword)) return value.manaCost !== undefined
  if (value.keyword === 'flashback') {
    if (value.manaCost === undefined) return false
    const cost = value.manaCost
    return cost === null || typeof cost !== 'object' || Array.isArray(cost) || !Object.keys(cost).length
      || Object.entries(cost).some(([key, amount]) => !MANA_COST_KEYS.has(key) || !Number.isSafeInteger(amount) || amount < 0 || amount > 20)
  }
  if (value.keyword !== 'unearth') return true
  const cost = value.manaCost
  return cost === null || typeof cost !== 'object' || Array.isArray(cost) || !Object.keys(cost).length
    || Object.entries(cost).some(([key, amount]) => !MANA_COST_KEYS.has(key) || !Number.isSafeInteger(amount) || amount < 1 || amount > 20)
}

const ATTACK_TAX_DEFENDERS = new Set(['player', 'planeswalkers', 'playerAndPlaneswalkers'])
function attackTaxError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['generic', 'genericCount', 'attackers', 'attacking'].includes(key))
    || combatCostError({ ...(value.generic !== undefined ? { generic: value.generic } : {}),
      ...(value.genericCount !== undefined ? { genericCount: value.genericCount } : {}) }) !== null
    || value.attackers !== undefined && (!value.attackers || typeof value.attackers !== 'object' || Array.isArray(value.attackers)
      || OBJECT_FILTER.check(value.attackers, 'attackers') !== null)
    || !ATTACK_TAX_DEFENDERS.has(value.attacking)
}

// MY4: a generic mana cost paid to attack or block ({ generic: 1-20 }), or a
// counted one ({ genericCount: quantity }).
function combatCostError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 'expected an object'
  const keys = Object.keys(value)
  if (!keys.every((k) => ['generic', 'genericCount', 'sacrifice', 'attackerFilter'].includes(k))) return 'expected generic, genericCount, sacrifice, or attackerFilter'
  const coreKeys = keys.filter((k) => k !== 'attackerFilter')
  if (coreKeys.length !== 1) return 'expected generic, genericCount or sacrifice'
  if (value.attackerFilter !== undefined && (!value.attackerFilter || typeof value.attackerFilter !== 'object'
    || Array.isArray(value.attackerFilter) || OBJECT_FILTER.check(value.attackerFilter, 'attackerFilter') !== null)) {
    return 'expected an attackerFilter'
  }
  // A11H: "can't attack unless you sacrifice a land" (508.1g): a permanent you control, sacrificed as it is declared.
  if (value.sacrifice !== undefined) return value.sacrifice && typeof value.sacrifice === 'object' && !Array.isArray(value.sacrifice)
    && OBJECT_FILTER.check(value.sacrifice, 'sacrifice') === null ? null : 'expected a sacrifice filter'
  if (value.generic !== undefined && !(Number.isSafeInteger(value.generic) && value.generic >= 1 && value.generic <= 20)) {
    return 'expected generic 1-20'
  }
  if (value.genericCount !== undefined && (value.genericCount === null || typeof value.genericCount !== 'object'
    || QUANTITY.check(value.genericCount, 'genericCount') !== null)) return 'expected a quantity'
  return null
}

// The keywords a player static can give the spells a player casts (SZ1, A4G, F2, B1, P6.3A, MBC).
const GRANTED_SPELL_KEYWORDS = new Set(['Cascade', 'Deathtouch', 'Rebound', 'Convoke', 'Lifelink', 'Improvise', 'Delve', 'Split second', 'Conspire', 'Demonstrate', 'Storm', 'Assist'])
function grantedSpellKeywordsError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['spells', 'fromHand', 'fromExile', 'notFromHand', 'keywords', 'firstThisTurn', 'firstMatchingCategory', 'maxManaValue'].includes(key))
    // B24: "the first spell you cast each turn has <keyword>".
    || value.firstThisTurn !== undefined && value.firstThisTurn !== true
    || value.firstMatchingCategory !== undefined && !['fromExile', 'notFromHand', 'instantOrSorcery', 'nonlegendaryArtifact', 'nonlegendaryCreature'].includes(value.firstMatchingCategory)
    || value.maxManaValue !== undefined && QUANTITY.check(value.maxManaValue, 'maxManaValue') !== null
    || value.spells === null || typeof value.spells !== 'object' || Array.isArray(value.spells)
    || OBJECT_FILTER.check(value.spells, 'spells') !== null
    || value.fromHand !== undefined && value.fromHand !== true
    || value.fromExile !== undefined && value.fromExile !== true
    || value.notFromHand !== undefined && value.notFromHand !== true
    || !Array.isArray(value.keywords) || value.keywords.length < 1 || value.keywords.length > 4
    || !value.keywords.every((keyword) => GRANTED_SPELL_KEYWORDS.has(keyword))
}

function playerStaticError(path, ability) {
  if (Object.keys(ability).some((key) => !['kind', 'affectedPlayers', 'playerEffect', 'condition'].includes(key))) {
    return `${path}: a player static has only players, an effect and a condition`
  }
  // SC3: the players who aren't the active player, and the enchanted creature's controller.
  // AP1: the player the source Aura enchants.
  // A12: 'defendingOfSource', the defending player of this attacking creature ("as long as this creature is attacking, defending player ...").
  if (!['you', 'opponents', 'all', 'active', 'nonActive', 'enchantedController', 'enchantedControllerOpponents', 'enchantedPlayer', 'defendingOfSource', 'opponentsWhoAttackedYouOrPlaneswalkerThisTurn'].includes(ability.affectedPlayers)) {
    return `${path}.affectedPlayers: invalid players`
  }
  const entries = Object.entries(ability.playerEffect ?? {})
  if (entries.length !== 1 || !entries.every(([key, value]) => PLAYER_EFFECTS[key] === 'flag' ? value === true
    : PLAYER_EFFECTS[key] === 'filter' ? value !== null && typeof value === 'object' && !Array.isArray(value)
      && OBJECT_FILTER.check(value, key) === null
    : PLAYER_EFFECTS[key] === 'topOfLibraryPlay' ? !topOfLibraryPlayError(value)
    : PLAYER_EFFECTS[key] === 'spellKeywords' ? !grantedSpellKeywordsError(value)
    : PLAYER_EFFECTS[key] === 'attackTax' ? !attackTaxError(value)
    : PLAYER_EFFECTS[key] === 'zoneKeyword' ? !zoneKeywordGrantError(value)
    : PLAYER_EFFECTS[key] === 'graveyardCast' ? !graveyardCastError(value)
    : PLAYER_EFFECTS[key] === 'graveyardLandPlay' ? !graveyardLandPlayError(value)
    : PLAYER_EFFECTS[key] === 'freeCastStatic' ? !freeCastStaticError(value)
    : PLAYER_EFFECTS[key] === 'exilePlay' ? !exilePlayError(value)
    : PLAYER_EFFECTS[key] === 'specialActionCost' ? specialActionCostValid(value)
    : PLAYER_EFFECTS[key] === 'grantHandForetell' ? value !== null && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === 1 && Number.isSafeInteger(value.costReduction) && value.costReduction >= 0 && value.costReduction <= 20
    : PLAYER_EFFECTS[key] === 'kindLimit' ? !kindLimitError(value)
    : PLAYER_EFFECTS[key] === 'protectionList' ? Array.isArray(value) && value.length >= 1 && value.length <= 8
      && value.every((entry) => typeof entry === 'string' || (entry && typeof entry === 'object' && !Array.isArray(entry) && typeof entry.kind === 'string'))
    : PLAYER_EFFECTS[key] === 'stringList' ? Array.isArray(value) && value.length >= 1 && value.length <= 8
      && value.every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 64)
    : PLAYER_EFFECTS[key] === 'count' ? Number.isSafeInteger(value) && value >= 0 && value <= 99
      : PLAYER_EFFECTS[key] === 'counterType' ? typeof value === 'string' && value.length > 0 && value.length <= 40
        : PLAYER_EFFECTS[key] === 'change' && Number.isSafeInteger(value) && value !== 0 && Math.abs(value) <= 99)) {
    return `${path}.playerEffect: invalid player effect`
  }
  if (ability.condition !== undefined) return CONDITION.check(ability.condition, `${path}.condition`)
  return null
}

// SX1: base power and toughness, types, colors and ability loss.
const STATIC_CARD_TYPES = new Set(['Artifact', 'Creature', 'Enchantment', 'Land'])
const STATIC_SUBTYPE = /^[A-Z][A-Za-z'-]{1,30}$/
function characteristicChangeError(path, ability) {
  for (const key of ['basePower', 'baseToughness']) {
    if (ability[key] !== undefined && !(Number.isSafeInteger(ability[key]) && ability[key] >= 0 && ability[key] <= 99)) {
      return `${path}.${key}: expected an integer from 0 to 99`
    }
  }
  const list = (value, valid, max) => Array.isArray(value) && value.length > 0 && value.length <= max
    && new Set(value).size === value.length && value.every(valid)
  if (ability.addTypes !== undefined && !list(ability.addTypes, (type) => STATIC_CARD_TYPES.has(type), 4)) {
    return `${path}.addTypes: expected card types`
  }
  if (ability.addSubtypes !== undefined && !list(ability.addSubtypes, (type) => typeof type === 'string' && STATIC_SUBTYPE.test(type), 8)) {
    return `${path}.addSubtypes: expected subtypes`
  }
  if (ability.setBasicLandSubtype !== undefined
    && !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(ability.setBasicLandSubtype)) {
    return `${path}.setBasicLandSubtype: expected a basic land type`
  }
  for (const key of ['setColors', 'addColors']) {
    // O21M: an empty `setColors` is colorless ("a colorless Forest land").
    if (ability[key] !== undefined && !(key === 'setColors' && Array.isArray(ability[key]) && ability[key].length === 0)
      && !list(ability[key], (color) => ['W', 'U', 'B', 'R', 'G'].includes(color), 5)) {
      return `${path}.${key}: expected colors`
    }
  }
  if (ability.setColors !== undefined && ability.addColors !== undefined) return `${path}.addColors: colors are set or added, not both`
  for (const key of ['replaceTypes', 'removeCreatureTypes', 'loseAllAbilities']) {
    if (ability[key] !== undefined && ability[key] !== true) return `${path}.${key}: expected true`
  }
  // Replacing the types names the new card types; removing creature types only
  // goes with keeping the card types.
  if (ability.replaceTypes && (!ability.addTypes || ability.removeCreatureTypes)) return `${path}.replaceTypes: needs addTypes`
  return null
}

// GA1: the abilities a static grants ("enchanted creature has '{T}: ...'"),
// each in the imported activated or triggered form; "this creature" in them is
// the permanent that has the ability (rules-characteristics grantAbilities).
function grantAbilitiesError(path, ability) {
  if (ability.grantAbilities === undefined) return null
  if (!Array.isArray(ability.grantAbilities) || ability.grantAbilities.length < 1 || ability.grantAbilities.length > 4) {
    return `${path}.grantAbilities: expected 1-4 abilities`
  }
  for (const [index, granted] of ability.grantAbilities.entries()) {
    const grantPath = `${path}.grantAbilities[${index}]`
    if (!granted || typeof granted !== 'object' || !['activated', 'triggered'].includes(granted.kind)) {
      return `${grantPath}: expected an activated or triggered ability`
    }
    if (granted.grantedToAttached !== undefined) return `${grantPath}.grantedToAttached: not in a granted ability`
    const problem = (granted.kind === 'activated' ? activatedError(grantPath, granted) : triggeredError(grantPath, granted))
      ?? targetsError(grantPath, granted.targets)
      ?? (granted.modes !== undefined ? modesError(grantPath, granted) : granted.mana ? null : effectError(grantPath, granted.effect))
    if (problem) return problem
  }
  return null
}

export function staticError(path, ability) {
  if (ability.affectedPlayers !== undefined) return playerStaticError(path, ability)
  for (const key of Object.keys(ability)) {
    if (!STATIC_FIELDS.has(key)) return `${path}.${key}: unknown static ability field`
  }
  const extensionProblem = extensionError('static', ability, path)
  if (extensionProblem) return extensionProblem
  const grantProblem = grantAbilitiesError(path, ability)
  if (grantProblem) return grantProblem
  if (ability.spellCostReduction !== undefined) {
    const reduction = ability.spellCostReduction
    if (Object.keys(ability).some((key) => !['kind', 'spellCostReduction'].includes(key))
      || !reduction || typeof reduction !== 'object' || Array.isArray(reduction)
      || Object.keys(reduction).some((key) => !['spellType', 'color', 'generic', 'genericCount', 'targetsSource', 'targetsAttached', 'targetsFilter', 'targetsController', 'duringOtherTurns', 'scope', 'spellFilter', 'castFrom', 'spellNumberThisTurn', 'firstThisTurn', 'duringYourTurn', 'coloredLess', 'coloredOrGenericCount', 'genericPerSharedCardTypeWithExiled', 'requiredSourceChosenCreatureType', 'condition'].includes(key))
      // "Spells you cast from your graveyard (or not from your hand) cost {N} less" (rules-casting).
      || reduction.castFrom !== undefined && (!['graveyard', 'notHand', 'graveyardOrExile'].includes(reduction.castFrom) || reduction.spellType !== 'any')
      // SN1: "<kind of> spells you cast cost {N} less": an object filter on the spell.
      || reduction.spellFilter !== undefined && (reduction.spellType !== 'any' || reduction.color !== undefined
        || !reduction.spellFilter || typeof reduction.spellFilter !== 'object'
        || OBJECT_FILTER.check(reduction.spellFilter, 'spellFilter') !== null)
      // O19: "the first <kind of> spell you cast each turn costs {N} less": the first spell of the `spellFilter` kind the caster casts this turn.
      || reduction.firstThisTurn !== undefined && (reduction.firstThisTurn !== true || reduction.spellFilter === undefined)
      // SX6: "cost {1} less for each <counted thing>": an engine quantity instead of a number.
      || reduction.genericCount !== undefined && (reduction.generic !== undefined
        || !reduction.genericCount || typeof reduction.genericCount !== 'object'
        || QUANTITY.check(reduction.genericCount, 'genericCount') !== null)
      // SX6: "spells [you cast] that target <this permanent> cost {N} less".
      || reduction.targetsSource !== undefined && reduction.targetsSource !== true
      || reduction.targetsAttached !== undefined && reduction.targetsAttached !== true
      || reduction.genericPerSharedCardTypeWithExiled !== undefined && reduction.genericPerSharedCardTypeWithExiled !== true
      || reduction.coloredOrGenericCount !== undefined && (!reduction.coloredOrGenericCount || typeof reduction.coloredOrGenericCount !== 'object'
        || Object.keys(reduction.coloredOrGenericCount).some((k) => k !== 'color' && k !== 'count')
        || !['white', 'blue', 'black', 'red', 'green'].includes(reduction.coloredOrGenericCount.color)
        || QUANTITY.check(reduction.coloredOrGenericCount.count, 'coloredOrGenericCount.count') !== null)
      // S7A / P6.2C: "<kind of> spells cost {N} less" for every player (`all`) or opponents (`opponents`).
      || reduction.scope !== undefined && !['all', 'opponents'].includes(reduction.scope)
      // O6A: "spells you cast that target <a filter>" / "that target you or a permanent you control".
      || reduction.targetsFilter !== undefined && (reduction.spellType !== 'any' || !reduction.targetsFilter || typeof reduction.targetsFilter !== 'object'
        || OBJECT_FILTER.check(reduction.targetsFilter, 'targetsFilter') !== null)
      // O18: "the second spell you cast each turn costs {N} less": the spell's number among those its caster cast this turn.
      || reduction.spellNumberThisTurn !== undefined && (!Number.isSafeInteger(reduction.spellNumberThisTurn) || reduction.spellNumberThisTurn < 1
        || reduction.spellNumberThisTurn > 9 || reduction.spellType !== 'any')
      || reduction.duringOtherTurns !== undefined && (reduction.duringOtherTurns !== true || reduction.spellType !== 'any')
      || reduction.duringYourTurn !== undefined && (reduction.duringYourTurn !== true || reduction.duringOtherTurns !== undefined)
      || reduction.targetsController !== undefined && (reduction.targetsController !== true || reduction.spellType !== 'any')
      || !SPELL_COST_REDUCTION_TYPES.has(reduction.spellType)
      || reduction.color !== undefined && !['white', 'blue', 'black', 'red', 'green'].includes(reduction.color)
      // O20B: "This effect reduces only the amount of colored mana you pay": one of each listed color less.
      || reduction.coloredLess !== undefined && (!Array.isArray(reduction.coloredLess) || reduction.coloredLess.length < 1
        || new Set(reduction.coloredLess).size !== reduction.coloredLess.length || reduction.generic !== undefined || reduction.genericCount !== undefined
        || !reduction.coloredLess.every((color) => ['white', 'blue', 'black', 'red', 'green'].includes(color)))
      || reduction.requiredSourceChosenCreatureType !== undefined && reduction.requiredSourceChosenCreatureType !== true
      // O21A: a condition of the static's own permanent (a Class's level), checked as the spell is cast.
      || reduction.condition !== undefined && CONDITION.check(reduction.condition, `${path}.condition`) !== null
      || reduction.genericCount === undefined && reduction.coloredLess === undefined
        && reduction.coloredOrGenericCount === undefined && reduction.genericPerSharedCardTypeWithExiled !== true
        && (!Number.isSafeInteger(reduction.generic) || reduction.generic < 1 || reduction.generic > 999)) {
      return `${path}.spellCostReduction: invalid spell cost reduction`
    }
    return null
  }
  // EB4: { source: filter } (the ability's permanent) or { cause: { event, where } }
  // (the object entering, dying or attacking).
  if (ability.additionalTriggers !== undefined) {
    // W1D: `condition` (an engine condition of the static's permanent: "as long as you have an enduring story").
    const { condition: entryCondition, includeStackSpells, another, ...entry } = ability.additionalTriggers ?? {}
    const valid = Object.keys(ability).every((key) => ['kind', 'additionalTriggers'].includes(key))
      && (entryCondition === undefined || CONDITION.check(entryCondition, `${path}.additionalTriggers.condition`) === null)
      && (includeStackSpells === undefined || includeStackSpells === true)
      && (another === undefined || another === true)
      && ability.additionalTriggers && typeof ability.additionalTriggers === 'object' && !Array.isArray(ability.additionalTriggers)
      && (Object.keys(entry).length === 1 && entry.source !== undefined
        ? OBJECT_FILTER.check(entry.source, 'source') === null
        : Object.keys(entry).length === 1 && entry.cause && typeof entry.cause === 'object'
          && Object.keys(entry.cause).every((key) => ['event', 'where'].includes(key))
          && ['enters', 'dies', 'attacks', 'draws', 'damaged', 'entersOrLeaves', 'castOrCopyInstantOrSorcery', 'gainsLife'].includes(entry.cause.event)
          && (entry.cause.where === undefined || OBJECT_FILTER.check(entry.cause.where, 'where') === null))
    return valid ? null : `${path}.additionalTriggers: invalid additional-trigger static`
  }
  // TF4: { event: 'enters', where: filter (the entering permanent), abilitiesOf?: 'opponents' }.
  if (ability.disableTriggers !== undefined) {
    const entry = ability.disableTriggers
    const valid = Object.keys(ability).every((key) => ['kind', 'disableTriggers'].includes(key))
      && entry && typeof entry === 'object' && !Array.isArray(entry)
      && Object.keys(entry).every((key) => ['event', 'where', 'abilitiesOf'].includes(key))
      && ['enters', 'dies'].includes(entry.event) && OBJECT_FILTER.check(entry.where, 'where') === null
      && (entry.abilitiesOf === undefined || entry.abilitiesOf === 'opponents')
    return valid ? null : `${path}.disableTriggers: invalid disable-triggers static`
  }
  if (ability.gainControl !== undefined) {
    return Object.keys(ability).every((key) => ['kind', 'affected', 'gainControl'].includes(key))
      // A14: 'monarch': "The monarch controls enchanted creature".
      && ability.affected === 'attached' && (ability.gainControl === true || ability.gainControl === 'monarch') ? null : `${path}.gainControl: invalid control static`
  }
  if (ability.equipCostReduction !== undefined) {
    const reduction = ability.equipCostReduction
    if (Object.keys(ability).some((key) => !['kind', 'equipCostReduction'].includes(key))
      || !reduction || typeof reduction !== 'object' || Array.isArray(reduction)
      // O20F: `allYours`: "Equip costs you pay cost {1} less" (every equip ability you activate), not only those targeting this permanent.
      // B11: `targetsAttached`: "Equip abilities you activate that target enchanted creature cost {N} less".
      || Object.keys(reduction).some((key) => key !== 'generic' && key !== 'allYours' && key !== 'targetsAttached' && key !== 'condition')
      || reduction.condition !== undefined && CONDITION.check(reduction.condition, `${path}.condition`) !== null
      || reduction.allYours !== undefined && reduction.allYours !== true
      || reduction.targetsAttached !== undefined && reduction.targetsAttached !== true
      || !Number.isSafeInteger(reduction.generic) || reduction.generic < 1 || reduction.generic > 20) {
      return `${path}.equipCostReduction: invalid equip cost reduction`
    }
    return null
  }
  if (ability.spellCostIncrease !== undefined) {
    const increase = ability.spellCostIncrease
    if (Object.keys(ability).some((key) => !['kind', 'spellCostIncrease'].includes(key))
      || !increase || typeof increase !== 'object' || Array.isArray(increase)
      || Object.keys(increase).some((key) => !['spellType', 'generic', 'genericCount', 'life', 'scope', 'duringYourTurn', 'targetsSource', 'targetsFilter', 'targetsController', 'sourceChose', 'chosenCardName', 'chosenCardType', 'color', 'spellFilter', 'addColor', 'castFrom'].includes(key))
      // B24: "spells ... cast from graveyards or from exile".
      || increase.castFrom !== undefined && (increase.castFrom !== 'graveyardOrExile' || increase.spellType !== 'any')
      || increase.duringYourTurn !== undefined && increase.duringYourTurn !== true
      || increase.genericCount !== undefined && (increase.generic !== undefined || QUANTITY.check(increase.genericCount, 'genericCount') !== null)
      // S3A: "<kind of> spells cost {N} / {C} more": an object filter on the spell; `addColor` adds one mana of a color instead of generic.
      || increase.spellFilter !== undefined && (increase.spellType !== 'any' || !increase.spellFilter || typeof increase.spellFilter !== 'object'
        || OBJECT_FILTER.check(increase.spellFilter, 'spellFilter') !== null)
      || increase.addColor !== undefined && (increase.generic !== undefined || increase.life !== undefined || !['white', 'blue', 'black', 'red', 'green'].includes(increase.addColor))
      // A4G: "cost an additional N life to cast" (Terror of the Peaks).
      || increase.life !== undefined && (increase.generic !== undefined || !Number.isSafeInteger(increase.life) || increase.life < 1 || increase.life > 20)
      // AP1: "spells with the chosen name enchanted player casts cost {N} more".
      || (increase.spellType === 'named') !== (increase.chosenCardName === true)
      || increase.chosenCardName !== undefined && increase.chosenCardName !== true
      // SX6: "spells your opponents cast that target <this permanent> cost {N} more".
      || increase.targetsSource !== undefined && increase.targetsSource !== true
      // O6A: "spells your opponents cast that target <a filter>" / "that target you or a permanent you control".
      || increase.targetsFilter !== undefined && (increase.spellType !== 'any' || !increase.targetsFilter || typeof increase.targetsFilter !== 'object'
        || OBJECT_FILTER.check(increase.targetsFilter, 'targetsFilter') !== null)
      || increase.sourceChose !== undefined && (typeof increase.sourceChose !== 'string' || increase.sourceChose.length > 40)
      || increase.targetsController !== undefined && (increase.targetsController !== true || increase.spellType !== 'any')
      // S2: "Sorcery spells cost {3} more" (sorcery) and "Red spells cost {2} more" (a color beside any).
      || !['any', 'creature', 'noncreature', 'named', 'sorcery'].includes(increase.spellType)
      || increase.color !== undefined && !['white', 'blue', 'black', 'red', 'green'].includes(increase.color)
      || increase.addColor === undefined && increase.life === undefined && increase.genericCount === undefined && (!Number.isSafeInteger(increase.generic) || increase.generic < 1 || increase.generic > 999)
      || !['all', 'opponents', 'you', 'notActivePlayerTurn', 'caster', 'enchantedPlayer'].includes(increase.scope)) {
      return `${path}.spellCostIncrease: invalid spell cost increase`
    }
    return null
  }
  // `affected`: a selector, or an object filter matched per layer (SF1).
  if (ability.affected !== null && typeof ability.affected === 'object') {
    const error = OBJECT_FILTER.check(ability.affected, `${path}.affected`)
    if (error) return error
    if (ability.subtype !== undefined || ability.color !== undefined) {
      return `${path}.affected: a filter says its own subtype and color`
    }
  } else if (!STATIC_AFFECTED.has(ability.affected)) return `${path}.affected: unsupported static selector`
  const validSubtype = typeof ability.subtype === 'string' && /^[A-Z][a-z]{1,30}$/.test(ability.subtype)
  if (ability.affected === 'creaturesOfSubtypeYouControl' && !validSubtype
    || ability.subtype !== undefined
      && (!validSubtype || !['allCreatures', 'otherCreaturesYouControl',
        'creaturesOfSubtypeYouControl'].includes(ability.affected))) {
    return `${path}.subtype: invalid subtype`
  }
  if (ability.color !== undefined && !(['W', 'U', 'B', 'R', 'G'].includes(ability.color)
    && ['allCreatures', 'creaturesYouControl'].includes(ability.affected))) return `${path}.color: invalid color`
  if (ability.condition !== undefined) {
    const error = CONDITION.check(ability.condition, `${path}.condition`)
    if (error) return error
  }
  for (const key of ['power', 'toughness']) {
    const amount = ability[key]
    if (amount !== undefined
      && !(Number.isSafeInteger(amount) && Math.abs(amount) <= 20)
      && !(amount !== null && typeof amount === 'object' && QUANTITY.check(amount, `${path}.${key}`) === null)) {
      return `${path}.${key}: invalid amount`
    }
  }
  // KC6: a static may grant exalted (counted per grant by rules-characteristics).
  if (ability.keywords !== undefined && !(Array.isArray(ability.keywords) && ability.keywords.length > 0
    && ability.keywords.every((keyword) => STATIC_KEYWORDS.has(keyword) || keyword === 'Exalted'
      || GRANTABLE_TRIGGER_KEYWORDS.has(keyword)))) return `${path}.keywords: unsupported keywords`
  if (ability.keywordValues !== undefined && !(ability.keywordValues && typeof ability.keywordValues === 'object' && !Array.isArray(ability.keywordValues)
    && Object.keys(ability.keywordValues).length > 0 && Object.entries(ability.keywordValues).every(([keyword, value]) =>
      (NUMERIC_STATIC_KEYWORDS.has(keyword) || GRANTABLE_NUMERIC_KEYWORDS.has(keyword)) && (ability.keywords ?? []).includes(keyword) && Number.isSafeInteger(value) && value >= 1 && value <= 20))) {
    return `${path}.keywordValues: expected a number for each granted Toxic, Poisonous, Frenzy or Absorb`
  }
  if (ability.mustAttack !== undefined && ability.mustAttack !== true) return `${path}.mustAttack: expected true`
  if (ability.cantAttack !== undefined && ability.cantAttack !== true) return `${path}.cantAttack: expected true`
  // EK2: "can't attack unless defending player controls <a permanent>".
  if (ability.cantAttackUnlessDefenderControls !== undefined && (ability.cantAttack !== undefined
    || OBJECT_FILTER.check(ability.cantAttackUnlessDefenderControls, 'cantAttackUnlessDefenderControls') !== null)) {
    return `${path}.cantAttackUnlessDefenderControls: expected an object filter`
  }
  if (ability.doesNotUntap !== undefined && ability.doesNotUntap !== true) return `${path}.doesNotUntap: expected true`
  if (ability.cantTurnFaceUp !== undefined && ability.cantTurnFaceUp !== true) return `${path}.cantTurnFaceUp: expected true`
  if (ability.canBlockAdditional !== undefined && ability.canBlockAdditional !== true
    // A11: "can block an additional creature each combat for each Equipment attached to this creature" (Kemba's Legion).
    && ability.canBlockAdditional !== 'perAttachedEquipment'
    && !(Number.isSafeInteger(ability.canBlockAdditional) && ability.canBlockAdditional >= 1 && ability.canBlockAdditional <= 99)) {
    return `${path}.canBlockAdditional: expected true, 1-99 or 'perAttachedEquipment'`
  }
  if (ability.canBlockAnyNumber !== undefined && ability.canBlockAnyNumber !== true) return `${path}.canBlockAnyNumber: expected true`
  // MZ4: removed keywords; with cantHaveKeywords, the same keywords can't be gained either.
  for (const key of ['removeKeywords', 'cantHaveKeywords']) {
    if (ability[key] !== undefined && !(Array.isArray(ability[key]) && ability[key].length > 0 && ability[key].length <= 8
      && ability[key].every((keyword) => STATIC_KEYWORDS.has(keyword)))) return `${path}.${key}: unsupported keywords`
  }
  if (ability.cantHaveKeywords !== undefined && JSON.stringify(ability.cantHaveKeywords) !== JSON.stringify(ability.removeKeywords)) {
    return `${path}.cantHaveKeywords: expected the removed keywords`
  }
  const sx1Error = characteristicChangeError(path, ability)
  if (sx1Error) return sx1Error
  if (ability.ignoreLandwalk !== undefined
    && !['plainswalk', 'islandwalk', 'swampwalk', 'mountainwalk', 'forestwalk'].includes(ability.ignoreLandwalk)) {
    return `${path}.ignoreLandwalk: expected a basic landwalk keyword`
  }
  if (ability.cantAttackController !== undefined && !['player', 'playerAndPlaneswalkers'].includes(ability.cantAttackController)) {
    return `${path}.cantAttackController: expected player or playerAndPlaneswalkers`
  }
  if (ability.damageCantBePrevented !== undefined && (ability.affected !== 'self' || !ability.damageCantBePrevented
    || typeof ability.damageCantBePrevented !== 'object' || Array.isArray(ability.damageCantBePrevented)
    || Object.entries(ability.damageCantBePrevented).some(([key, value]) => !['combatOnly', 'fromSource'].includes(key) || value !== true))) {
    return `${path}.damageCantBePrevented: expected { combatOnly?, fromSource? } on the source`
  }
  if (ability.additionalManaWhenTapped !== undefined) {
    // PB1A: the mana is one fixed `color`, one chosen color as the source entered (`chosenColor: true`), or each mana a
    // color the player picks from `colors`; `amount` is 1-3 or a quantity (counted as the mana is added).
    const mana = ability.additionalManaWhenTapped
    const allColors = ['white', 'blue', 'black', 'red', 'green', 'colorless']
    const kinds = [mana?.color !== undefined, mana?.colors !== undefined, mana?.chosenColor !== undefined, mana?.sameAsProduced !== undefined].filter(Boolean).length
    const amountOk = Number.isSafeInteger(mana?.amount) ? mana.amount >= 1 && mana.amount <= 3
      : mana?.amount !== null && typeof mana?.amount === 'object' && !Array.isArray(mana.amount) && QUANTITY.check(mana.amount, 'amount') === null
    if (!mana || typeof mana !== 'object' || Object.keys(mana).some((key) => !['color', 'colors', 'chosenColor', 'sameAsProduced', 'amount', 'damageToTapper'].includes(key))
      || kinds !== 1 || !amountOk
      || (mana.color !== undefined && !allColors.includes(mana.color))
      || (mana.chosenColor !== undefined && mana.chosenColor !== true)
      || (mana.sameAsProduced !== undefined && mana.sameAsProduced !== true)
      // B29: "... and this enchantment deals 1 damage to the player" (Overabundance).
      || (mana.damageToTapper !== undefined && (!Number.isSafeInteger(mana.damageToTapper) || mana.damageToTapper < 1 || mana.damageToTapper > 3))
      || (mana.colors !== undefined && (!Array.isArray(mana.colors) || mana.colors.length < 2 || mana.colors.length > 6
        || new Set(mana.colors).size !== mana.colors.length || mana.colors.some((color) => !allColors.includes(color))))) {
      return `${path}.additionalManaWhenTapped: expected { color | colors | chosenColor: true, amount 1-3 or a quantity }`
    }
  }
  if (ability.cantBeBlockedWhileDefenderControls !== undefined) {
    const filter = ability.cantBeBlockedWhileDefenderControls
    if (!['self', 'creaturesYouControl'].includes(ability.affected) || !filter || typeof filter !== 'object' || Array.isArray(filter)) {
      return `${path}.cantBeBlockedWhileDefenderControls: expected a filter on the source`
    }
    const error = OBJECT_FILTER.check(filter, `${path}.cantBeBlockedWhileDefenderControls`)
    if (error) return error
  }
  if (ability.cantAttackUnlessDefenderControls !== undefined) {
    const filter = ability.cantAttackUnlessDefenderControls
    if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return `${path}.cantAttackUnlessDefenderControls: expected a filter`
    const error = OBJECT_FILTER.check(filter, `${path}.cantAttackUnlessDefenderControls`)
    if (error) return error
  }
  for (const key of ['attackCost', 'blockCost']) {
    const error = ability[key] === undefined ? null : combatCostError(ability[key])
    if (error) return `${path}.${key}: ${error}`
  }
  if (ability.ward !== undefined && !(Number.isSafeInteger(ability.ward) && ability.ward >= 1 && ability.ward <= 20)) {
    return `${path}.ward: expected 1-20`
  }
  if (ability.blocksAsThough !== undefined) {
    const entry = ability.blocksAsThough
    if (!entry || typeof entry !== 'object' || !['Shadow', 'Reach'].includes(entry.keyword)
      || Object.keys(entry).some((key) => !['keyword', 'attackerSubtype'].includes(key))
      || entry.attackerSubtype !== undefined && !(typeof entry.attackerSubtype === 'string' && /^[A-Z][A-Za-z'-]{0,39}$/.test(entry.attackerSubtype))) {
      return `${path}.blocksAsThough: expected { keyword: 'Shadow' | 'Reach', attackerSubtype? }`
    }
  }
  for (const key of ['blocksIgnoringLandwalk', 'assignsDamageByToughness', 'goaded', 'assignsDamageAsUnblocked', 'untapsDuringOtherUntapSteps']) {
    if (ability[key] !== undefined && ability[key] !== true
      // O2A: "each creature you control with toughness greater than its power assigns combat damage equal to its toughness".
      && !(key === 'assignsDamageByToughness' && ability[key] === 'ifToughnessGreaterThanPower')) return `${path}.${key}: expected true`
  }
  if (ability.tapPowerValue !== undefined) {
    const value = ability.tapPowerValue
    const changeKinds = [value?.bonus !== undefined, value?.toughness !== undefined, value?.multiplier !== undefined].filter(Boolean).length
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some((key) => !['abilities', 'bonus', 'toughness', 'multiplier'].includes(key))
      || !Array.isArray(value.abilities) || value.abilities.length === 0
      || !value.abilities.every((name) => ['crew', 'saddle', 'station'].includes(name)) || new Set(value.abilities).size !== value.abilities.length
      || changeKinds !== 1
      || value.bonus !== undefined && !(Number.isSafeInteger(value.bonus) && value.bonus >= 1 && value.bonus <= 20)
      || value.toughness !== undefined && value.toughness !== true
      || value.multiplier !== undefined && !(Number.isSafeInteger(value.multiplier) && value.multiplier >= 2 && value.multiplier <= 10)) {
      return `${path}.tapPowerValue: invalid crew power change`
    }
  }
  if (ability.cantBeActivated !== undefined) {
    const value = ability.cantBeActivated
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some((key) => !['exceptMana', 'opponents'].includes(key))
      || Object.values(value).some((entry) => entry !== true)) {
      return `${path}.cantBeActivated: expected { exceptMana?: true, opponents?: true }`
    }
  }
  // "<Permanents matching a filter> enter tapped" (ET1) or "this creature enters tapped [if ...]" (A5D).
  if (ability.entersTapped !== undefined && (ability.entersTapped !== true || (ability.affected !== 'self'
    && (ability.affected === null || typeof ability.affected !== 'object')))) return `${path}.entersTapped: expected true with 'self' or an object filter`
  // "Can block only creatures with flying" / "can't block <creatures>" (CB1): the
  // attackers the affected creature can't block.
  if (ability.cantBlockAttackers !== undefined && (!ability.cantBlockAttackers || typeof ability.cantBlockAttackers !== 'object'
    || Array.isArray(ability.cantBlockAttackers) || OBJECT_FILTER.check(ability.cantBlockAttackers, 'cantBlockAttackers') !== null)) {
    return `${path}.cantBlockAttackers: expected an object filter`
  }
  // "<Permanents> can't be the targets of <color> spells or abilities from
  // <color> sources / of spells or abilities your opponents control" (ST4): an
  // object filter on the targeting spell's or ability's source, and/or only
  // spells and abilities the static's controller's opponents control.
  if (ability.cantBeTargetedBy !== undefined) {
    const by = ability.cantBeTargetedBy
    if (!by || typeof by !== 'object' || Array.isArray(by) || Object.keys(by).length === 0
      || Object.keys(by).some((key) => !['sources', 'opponents', 'only'].includes(key))
      || by.opponents !== undefined && by.opponents !== true
      || by.only !== undefined && !['spells', 'abilities'].includes(by.only)
      || by.sources !== undefined && (!by.sources || typeof by.sources !== 'object' || Array.isArray(by.sources)
        || OBJECT_FILTER.check(by.sources, 'sources') !== null)) {
      return `${path}.cantBeTargetedBy: expected { sources?: object filter, opponents?: true, only?: 'spells' | 'abilities' }`
    }
  }
  if (ability.blockerRestrictions !== undefined) {
    const restrictions = ability.blockerRestrictions
    const subtypeValid = restrictions && Array.isArray(restrictions.subtypes)
      && restrictions.subtypes.length > 0 && restrictions.subtypes.length <= 32
      && restrictions.subtypes.every((subtype) => typeof subtype === 'string'
        && /^[A-Za-z][A-Za-z'-]{0,31}$/.test(subtype))
    if (!restrictions || typeof restrictions !== 'object' || Array.isArray(restrictions)
      || Object.keys(restrictions).some((key) => !['powerAtMost', 'powerAtLeast', 'flying', 'subtypes', 'blockerFilter',
        'maxBlockers', 'minBlockers'].includes(key))
      // "Can't be blocked by more than one creature" / "except by N or more creatures" (MB1).
      || restrictions.maxBlockers !== undefined && restrictions.maxBlockers !== 1
      || restrictions.minBlockers !== undefined
        && !(Number.isSafeInteger(restrictions.minBlockers) && restrictions.minBlockers >= 2 && restrictions.minBlockers <= 10)
      || restrictions.blockerFilter !== undefined && (!restrictions.blockerFilter || typeof restrictions.blockerFilter !== 'object'
        || OBJECT_FILTER.check(restrictions.blockerFilter, 'blockerFilter') !== null)
      || restrictions.powerAtMost !== undefined
        && (!Number.isSafeInteger(restrictions.powerAtMost) || restrictions.powerAtMost < 0 || restrictions.powerAtMost > 99)
      || restrictions.powerAtLeast !== undefined
        && (!Number.isSafeInteger(restrictions.powerAtLeast) || restrictions.powerAtLeast < 0 || restrictions.powerAtLeast > 99)
      || restrictions.flying !== undefined && restrictions.flying !== true
      || restrictions.subtypes !== undefined && !subtypeValid
      || Object.keys(restrictions).length === 0) return `${path}.blockerRestrictions: invalid blocker restrictions`
  }
  if (ability.power === undefined && ability.toughness === undefined && !ability.keywords
    && ability.mustAttack !== true && ability.cantAttack !== true && ability.doesNotUntap !== true && ability.cantTurnFaceUp !== true
    && ability.entersTapped !== true && !ability.blockerRestrictions && !ability.cantBlockAttackers
    && !ability.cantBeTargetedBy && !ability.canBlockAdditional
    && !['basePower', 'baseToughness', 'addTypes', 'addSubtypes', 'replaceTypes', 'removeCreatureTypes', 'setColors',
      'addColors', 'loseAllAbilities', 'setBasicLandSubtype', 'cantBeActivated', 'ignoreLandwalk', 'blocksIgnoringLandwalk', 'blocksAsThough',
      'assignsDamageByToughness', 'goaded', 'assignsDamageAsUnblocked', 'ward', 'cantAttackUnlessDefenderControls',
      'cantAttackController', 'damageCantBePrevented', 'cantBeBlockedWhileDefenderControls', 'additionalManaWhenTapped', 'removeKeywords', 'canBlockAnyNumber', 'attackCost', 'blockCost', 'untapsDuringOtherUntapSteps', 'tapPowerValue',
      // GA1: "has '<ability>'" alone.
      'grantAbilities', 'fromSourceChoice']
      .some((key) => ability[key] !== undefined)
    && ![...STATIC_EXTENSION_FIELDS].some((key) => ability[key] !== undefined)) return `${path}: no effect`
  return null
}
