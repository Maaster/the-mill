// Structured object and player filters. Filters are data; they are evaluated
// against derived characteristics, never raw catalog fields.

// XR1: quantities.mjs reads this module, so it registers its schema and
// evaluator here instead of being imported.
var QUANTITIES
QUANTITIES ??= {}
export function registerQuantities(entries) { Object.assign((QUANTITIES ??= {}), entries) }

import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { getCounterProperty } from '../rules-state/rules-counters.mjs'
import { currentManaValue } from './object-characteristics.mjs'
import {
  arrayOf,
  boolean,
  integer,
  json,
  lazy,
  literal,
  object,
  optional,
  string,
  union,
} from './schema.mjs'
import {
  COMPARISON,
  PLAYER_FILTER,
  PLAYER_FILTER_SHAPE,
  compareNumber,
  matchesPlayer,
} from './player-filters.mjs'
import { OBJECT_FILTER_MATCHERS } from './object-filter-matchers.mjs'

export { COMPARISON, PLAYER_FILTER, PLAYER_FILTER_SHAPE, compareNumber, matchesPlayer }

const TYPE_NAME = string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z' -]{0,39}$/ })
const COUNTER_TYPE = {
  kind: 'counterType',
  check(value, path) {
    return typeof value === 'string' && getCounterProperty(value) !== null ? null : `${path}: unsupported counter type`
  },
}

export const OBJECT_FILTER = lazy(() => OBJECT_FILTER_SHAPE)
const OBJECT_FILTER_SHAPE = object({
  anyOf: optional(arrayOf(OBJECT_FILTER, { min: 1, max: 12 })),
  controller: optional(union(
    literal('you', 'opponents'),
    object({ seat: integer() }),
    // EY1: the player chosen as the source entered; the active player.
    object({ chosenPlayer: literal(true) }),
    literal('active'),
    // The player bound by an enclosing forEach.
    object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
    // AP1: the player the source Aura enchants ("creatures enchanted player controls").
    literal('enchantedPlayer'),
    // O15O: the controller of the permanent the source Aura is attached to ("its controller controls no other creatures").
    literal('attachedController'),
    // The 27,000 step: a defending player, one an attacking creature attacks this combat (Kjeldoran Guard).
    literal('defending'),
    // B22: the player the ability's source (an attacking creature) is attacking ("Forests defending player controls").
    literal('sourceDefending'),
    // B10: a permanent controlled by a player matching a player filter (Admiral Beckett Brass).
    object({ where: lazy(() => PLAYER_FILTER) }),
  )),
  types: optional(arrayOf(TYPE_NAME, { min: 1, max: 6 })),
  anyTypes: optional(arrayOf(TYPE_NAME, { min: 1, max: 6 })),
  supertypes: optional(arrayOf(TYPE_NAME, { min: 1, max: 4 })),
  subtype: optional(TYPE_NAME),
  lacksSubtype: optional(TYPE_NAME),
  creatureType: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z' -]{0,39}$/ })),
  colorless: optional(boolean()),
  // S6C: a double-faced card (a card with two faces, as a library or hand card: "a land or double-faced card").
  doubleFaced: optional(boolean()),
  // O15N: a transformed permanent (its back face is up: "as long as you control a transformed permanent").
  transformed: optional(boolean()),
  tapped: optional(boolean()),
  attacking: optional(boolean()),
  // A13: controlled by the defending player of the attacking source ("target creature defending player controls" on an activated ability).
  controlledByDefendingPlayerOfSource: optional(literal(true)),
  // T7: attacking alone (it is the only attacking creature: "a creature that's attacking alone", 506.5).
  attackingAlone: optional(boolean()),
  // T8: attacking the player the source last chose (`chosenOpponentSeatId`): "Creatures attacking the last chosen player".
  attackingChosenPlayer: optional(literal(true)),
  // B15: attacking this bound player (not a planeswalker or battle; Namor, Atlantean King).
  attackingPlayer: optional(object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) })),
  // T8: historic (an artifact, a legendary permanent or a Saga: 700.6).
  historic: optional(boolean()),
  // T8: another permanent on the battlefield has the same name ("each permanent with the same name as another permanent"); has the name of the permanent a binding holds ("destroy all other permanents with that name").
  sameNameAsAnother: optional(literal(true)),
  // B31: has the same name as the ability's source, the source included ("this creature or another creature with the same name").
  sameNameAsSource: optional(literal(true)),
  sameNameAsBound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // A14: a token created with the source ("exile all tokens created with this enchantment"; ops/copies.mjs `linkToSource`).
  createdWithSource: optional(literal(true)),
  // A14: an Equipment that was attached to the source as the source left ("an Equipment that was attached to Zack Fair").
  wasAttachedToSource: optional(literal(true)),
  // W1L: has (true) or doesn't have (false) the same name as a token the ability's controller controls ("that doesn't have the same name as a token you control").
  sameNameAsYourToken: optional(boolean()),
  blocking: optional(boolean()),
  // A8N: currently blocked attacking creature (CR 509.1h).
  blocked: optional(boolean()),
  // DX6: blocking the ability's source ("target creature blocking it"), or
  // blocked by it ("blocking or blocked by it").
  blockingSource: optional(literal(true)),
  blockedBySource: optional(literal(true)),
  // V9A: blocking the creature with this id ("each creature blocking target attacking creature"; a card slot is filled before the program runs).
  blockingCardId: optional(string({ maxLength: 64 })),
  // B26: blocking the creature bound by an enclosing forEach ("creatures you control blocking that creature").
  blockingBound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  blockedByCardId: optional(string({ maxLength: 64 })),
  // A5C / B1: creature that dealt damage this turn (Executioner's Swing), creature attacking one of your opponents (Oviya),
  // creature attacking an opponent or a planeswalker they control (Roar of Resistance), creature with no abilities (Muraganda Petroglyphs).
  sourceDealtDamageThisTurn: optional(literal(true)),
  attackingOpponent: optional(literal(true)),
  attackingOpponentOrPlaneswalker: optional(literal(true)),
  attackingSameDefenderAsSource: optional(literal(true)),
  hasNoAbilities: optional(literal(true)),
  // O21B: "if it was blocked this turn" (a creature blocked it, turnState.blockPairsThisTurn); `blockedOrBlockedByThisTurn`: it blocked, or was blocked by, a creature
  // matching this filter this turn ("a creature that blocked or was blocked by a Zombie this turn").
  wasBlockedThisTurn: optional(boolean()),
  blockedOrBlockedByThisTurn: optional(lazy(() => OBJECT_FILTER)),
  // It was blocked this turn by a creature matching this filter ("creatures that were blocked by that Wall").
  blockedByThisTurn: optional(lazy(() => OBJECT_FILTER)),
  // A Case that is solved.
  caseSolved: optional(boolean()),
  // O23E: the permanent became an Aura enchantment through an effect (a Licid).
  becameAura: optional(boolean()),
  // D1: the permanent was turned face up this turn (Kaust, Eyes of the Glade).
  turnedFaceUpThisTurn: optional(boolean()),
  // Attacked at some point this turn (also after combat).
  attackedThisTurn: optional(boolean()),
  attackedYouThisTurn: optional(boolean()),
  // P6.2B: an activated ability of this permanent was activated this turn (CR 602.1, CR 400.7; Cut Short).
  activatedThisTurn: optional(boolean()),
  attackedBattleThisTurn: optional(boolean()),
  manaValueLteControllerGraveyardCount: optional(literal(true)),
  notPrintedSubtype: optional(string({ maxLength: 40 })),
  // It attacked in the current combat phase (turnState.attackers, reset at each beginning of combat); not one earlier this turn.
  attackedThisCombat: optional(boolean()),
  // T5W: the creature is goaded (by an effect that goaded it, or a static ability).
  goaded: optional(boolean()),
  // TRK-P04: the ability's controller put a counter on this permanent this turn.
  counterPutByYouThisTurn: optional(boolean()),
  // A9: whether the creature has a name (false for face-down / nameless creatures; Pompous Gadabout).
  hasName: optional(boolean()),
  // R1H: the creature blocked this turn (turnState.blockedCardIdsThisTurn).
  blockedThisTurn: optional(boolean()),
  // MY7: attacked during its controller's last turn (Goblin Rock Sled, Tangle Kelp).
  attackedLastTurn: optional(boolean()),
  // MY7: its controller is the monarch (725; Fall from Favor).
  controllerIsMonarch: optional(boolean()),
  // B23: a Vehicle the source crewed this turn ("a Vehicle crewed by <this> this turn").
  crewedThisTurnBySource: optional(literal(true)),
  // B9D: its controller controls a permanent with this subtype (Seasinger: "whose controller controls an Island").
  controllerControlsSubtype: optional(string({ maxLength: 40 })),
  another: optional(boolean()),
  // TV7: the ability's source itself ("this creature or another creature with flying").
  isSource: optional(literal(true)),
  // O10C: was dealt damage by the ability's source this turn ("a creature dealt damage by this creature this turn would die").
  damagedBySourceThisTurn: optional(literal(true)),
  // P6.2C: dealt damage this turn by a source controlled by the ability's controller (Etching of Kumano).
  damagedByControllerThisTurn: optional(literal(true)),
  // A11S: a card that died this turn (a creature put into a graveyard from the battlefield this turn, the same object; turn-history.mjs).
  diedThisTurn: optional(literal(true)),
  // V3: was dealt damage this turn by the creature the ability's source is attached to ("a creature dealt damage by enchanted creature this turn").
  damagedByAttachedThisTurn: optional(literal(true)),
  // O10M: the card has an Adventure (a face with the Adventure subtype).
  hasAdventure: optional(literal(true)),
  excludeCard: optional(union(string({ maxLength: 64 }), arrayOf(string({ maxLength: 64 }), { max: 101 }))),
  // TZ4: has the same name as the card with this id (usually the target slot,
  // filled as the ability resolves), in whatever zone that card is now. A
  // face-down permanent has no name, so it shares a name with nothing (201.2,
  // 708.2).
  sameNameAsCard: optional(union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) }))),
  canBeAttachedBy: optional(string({ maxLength: 64 })),
  canTakeAurasOf: optional(string({ maxLength: 64 })),
  // The card was exiled with this card (linked exile), or with the resolving
  // object's source.
  exiledWith: optional(string({ maxLength: 64 })),
  exiledWithSource: optional(literal(true)),
  assimilatedWithSource: optional(literal(true)),
  sharesCreatureTypeWithConvoker: optional(literal(true)),
  // B2: the card is one of the exiled cards used to craft the source (702.167c; engine/craft.mjs).
  craftedIntoSource: optional(literal(true)),
  // S7N: the card has the same name as a card exiled with the source ("spells with the same name as the exiled card").
  nameOfExiledWithSource: optional(literal(true)),
  // The card is one of these ids (cards a lowering found when it ran).
  cardIds: optional(arrayOf(string({ maxLength: 64 }), { max: 100 })),
  // The ability's controller could target it (hexproof, shroud, protection).
  targetable: optional(boolean()),
  // Among the objects a step bound (for example the cards a mill bound).
  bound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // Not among the objects a chooseObjects step bound (or any of several bindings).
  notBound: optional(union(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }),
    arrayOf(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }), { min: 1, max: 20 }))),
  // true: only tokens; false: only nontoken permanents.
  token: optional(boolean()),
  // SC3: a card with {X} in its mana cost ("spells with {X} in their mana costs").
  manaCostHasX: optional(literal(true)),
  // A12: a permanent that was cast for its warp cost (it hasn't left the battlefield since).
  castForWarp: optional(literal(true)),
  // CC1: a commander (any player's commander or partner commander).
  commander: optional(boolean()),
  // Soulbond: true only paired creatures; false only unpaired ones.
  paired: optional(boolean()),
  // SX5: the resolving object's (a static's) source or the creature it is
  // paired with, while the two are paired under one controller (702.95).
  inSourcePair: optional(boolean()),
  // P6.3B: the creature paired via soulbond with the given card id (Joint Assault).
  pairedWith: optional(string({ maxLength: 64 })),
  // P6.3B: permanents tapped this turn to pay for the source permanent's activated abilities (Vodalian War Machine).
  tappedToPaySourceAbilitiesThisTurn: optional(literal(true)),
  // P6.3B: attacking creatures banded with the source creature (Icatian Skirmishers, Urza's Engine).
  bandedWithSource: optional(literal(true)),
  // P6.3B: creatures blocking the attacker bound under the given binding name (Wall of Caltrops).
  blockingAttackerFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // P6.3B: creatures that could have attacked this turn (Season of the Witch).
  couldHaveAttackedThisTurn: optional(literal(true)),
  // RG3: true only its controller's Ring-bearer (701.54a; server/ring-tempts.mjs).
  ringBearer: optional(boolean()),
  // KW1: saddled this turn (702.171b); a creature that saddled the source permanent this turn.
  saddled: optional(boolean()),
  saddledSource: optional(literal(true)),
  // Stickers (#383): CR 123.4 stickered permanent/card checks.
  stickered: optional(boolean()),
  hasStickerKind: optional(literal('name', 'ability', 'pt', 'art')),
  // #407 (Angelic Harold): creature has at least N words in its name (including name stickers).
  minNameWords: optional(integer({ min: 1, max: 20 })),
  name: optional(string({ maxLength: 200 })),
  // Declarative name exclusion ("not named <X>").
  notNamed: optional(string({ maxLength: 200 })),
  // The card's name is one of these.
  names: optional(arrayOf(string({ maxLength: 200 }), { min: 1, max: 200 })),
  // P6.3C: the permanent chosen and stored on the source (Zenos yae Galvus).
  chosenBySourcePermanent: optional(literal(true)),
  // CQ4: has the card name bound to this binding ({ value }: a chooseName),
  // compared as the chosen-card-name checks do, or its front face's name.
  nameFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // EW1: has the card name chosen for the ability's source ("spells with the chosen name").
  sourceChosenName: optional(literal(true)),
  // A whole word anywhere in the type line, including subtypes.
  typeLineHas: optional(TYPE_NAME),
  lacksTypeLineHas: optional(TYPE_NAME),
  // Shares a creature type with the resolving object's card (Amplify).
  sharesCreatureTypeWithSource: optional(boolean()),
  // Has the creature type chosen for the resolving object's card (printed
  // subtypes; no match when no type was chosen).
  hasChosenCreatureType: optional(boolean()),
  // Has (printed) a creature type that every entry of this binding has in its
  // `creatureTypes` (for example the creatures tapped for a cost).
  sharesCreatureTypeWithAll: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  multicolored: optional(boolean()),
  // F3: exact number of colors ("that's exactly two colors").
  colorCount: optional(integer({ min: 0, max: 5 })),
  ownedByController: optional(boolean()),
  // Attached to this player (a Curse enchanting a player).
  // AP1: or to the player the source Aura enchants ("Curses attached to them").
  attachedToPlayer: optional(literal('you', 'enchantedPlayer')),
  // Attached to a permanent matching this filter (an Aura on a land).
  attachedTo: optional(lazy(() => OBJECT_FILTER)),
  // A name originally printed in the Antiquities expansion (Golgothian Sylex).
  printedInAntiquities: optional(literal(true)),
  printedInArabianNights: optional(literal(true)),
  // Another permanent sharing a card type (artifact, battle, creature,
  // enchantment, land, planeswalker, kindred) with this permanent.
  sharesCardTypeWith: optional(string({ maxLength: 64 })),
  // B6: a card sharing a card type with a card a step bound, as it last existed (608.2h) when it left the battlefield
  // ("reveal cards until you reveal a card that shares a card type with that permanent").
  sharesCardTypeWithBound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // B17: shares any card type (instant and sorcery too) with a card (any zone) or a spell that was on the stack (its
  // last known information, a copy too): "cast a spell that shares a card type with it" (the countered spell).
  sharesAnyCardTypeWith: optional(string({ maxLength: 64 })),
  // V9A: the same for permanent types only (no Kindred): "two target permanents that share a permanent type".
  sharesPermanentTypeWith: optional(string({ maxLength: 64 })),
  sharesArtifactOrCreatureWith: optional(union(string({ maxLength: 64 }), object({ slot: literal('targetCardId') }))),
  controllerControlsAtMostLands: optional(integer({ min: 0, max: 99 })),
  // A5B: another card/permanent sharing a creature type with this card (battlefield or graveyard): "two target creature cards that share a creature type".
  sharesCreatureTypeWith: optional(string({ maxLength: 64 })),
  sharesCreatureTypeWithBound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  excludeBoundCard: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // DF5: another permanent that shares a color with the card of this id
  // (Radiance), as that card is now or, gone, as it last was.
  sharesColorWith: optional(string({ maxLength: 64 })),
  // B10: shares a color with the first permanent/card in a named binding (Guard Dogs).
  sharesColorWithBound: optional(string({ maxLength: 40 })),
  // B19: shares a color with an object that paid a cost part of this kind, as it last existed ("all cards of each of the
  // sacrificed creature's colors").
  sharesColorWithPaidCost: optional(literal('sacrifice', 'discard', 'exilePermanent')),
  // B19: shares a card type with an object that paid a cost part of this kind, as it last existed ("a permanent they
  // control that shares a card type with the sacrificed permanent").
  sharesCardTypeWithPaidCost: optional(literal('sacrifice', 'discard', 'exilePermanent')),
  // The permanent the source is attached to; or attachments attached to the source.
  equippedBySource: optional(literal(true)),
  attachedToSource: optional(literal(true)),
  attachedToSubject: optional(literal(true)),
  // Host permanent currently enchanting/equipping the given attachment id.
  hostOfCardId: optional(string({ maxLength: 64 })),
  // A11: attached to the permanent of this id (a target slot: "target Equipment attached to that creature"; Fiery Annihilation).
  attachedToCardId: optional(string({ maxLength: 64 })),
  // O12: the permanent that the Equipment the source (an Aura) enchants is attached to ("As long as enchanted permanent is an
  // Equipment, it has 'Equipped creature has flying'").
  equippedByAttachedEquipment: optional(literal(true, 'granted')),
  // RV47: it still has an ability this source's static grants it: it didn't lose all abilities, or lost them before the source's static
  // began (613.7). 'granted' above: the same for the attached Equipment ("it has 'Equipped creature ...'": the Runes).
  keepsAbilityFromSource: optional(literal(true)),
  // O12: an Aura the filter's controller (the source's controller) controls is attached to it ("if an Aura you controlled was attached to it").
  auraYouControl: optional(literal(true)),
  // An Aura that could enchant this creature (under the Aura's controller).
  canEnchant: optional(string({ maxLength: 64 })),
  // A13: a name different from each permanent you control that matches this filter ("with a different name than each Aura you control").
  nameDiffersFromEachYouControl: optional(lazy(() => OBJECT_FILTER)),
  // RV36 / K1E: a permanent the Aura card with this id (string or binding, in a graveyard) could legally enchant.
  enchantableByCard: optional(union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }))),
  // An attacking creature attacking you (not a permanent of yours) that isn't blocked.
  attackingYouUnblocked: optional(literal(true)),
  // L9: an attacking creature that is blocked (true) or isn't blocked (false) ("each blocked creature", "each unblocked creature").
  attackerBlocked: optional(boolean()),
  // ZN8: an attacking creature attacking you (not a planeswalker or battle of yours), blocked or not.
  attackingYou: optional(literal(true)),
  // T8: an attacking creature attacking you or a planeswalker you control.
  attackingYouOrYourPlaneswalkers: optional(literal(true)),
  // AP1: an attacking creature attacking the player the source Aura enchants (not a planeswalker or battle).
  attackingEnchantedPlayer: optional(literal(true)),
  // T5X: an attacking creature attacking the player bound by an enclosing forEach (not a planeswalker or battle): "creatures attacking them".
  attackingBoundPlayer: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // RV36: an attacking creature whose defending player is the player bound by an enclosing forEach: it attacks that player or a planeswalker or battle that player controls or protects ("defending player").
  attackingDefendedBy: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // Shares a creature type with this type line (or creature type name).
  sharesCreatureTypeWithTypeLine: optional(string({ maxLength: 300 })),
  // Shares a creature type with the creature the source is attached to.
  sharesCreatureTypeWithEquipped: optional(literal(true)),
  // A8D: card shares a creature type with at least one creature the ability's controller controls (Descendants' Path).
  sharesCreatureTypeWithControlledCreature: optional(literal(true)),
  // A8E: card doesn't have the same name as any permanent attached to enchanted player (Curse of Misfortunes).
  notSameNameAsAttachedToEnchantedPlayer: optional(literal(true)),
  // A13: controlled by a player who chose this option as the source entered ("creatures controlled by players who chose war").
  controllerChoseOnSource: optional(string({ maxLength: 40 })),
  // A card with the name of a spell the controller cast this turn.
  nameCastThisTurn: optional(literal(true)),
  // Has this name in a zone other than the battlefield or stack (either face).
  nameInOtherZones: optional(string({ maxLength: 200 })),
  // Has any counter, or has an Equipment or Aura attached.
  modified: optional(boolean()),
  hasKeyword: optional(TYPE_NAME),
  lacksKeyword: optional(TYPE_NAME),
  // Color letter (W, U, B, R, G) among current colors.
  hasColor: optional(literal('W', 'U', 'B', 'R', 'G')),
  hasColorFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  power: optional(COMPARISON),
  // ZC1: "creatures with toughness 2 or less".
  toughness: optional(COMPARISON),
  // A3B: "with base power and toughness 2/2" (the printed numbers or the ones a setting effect gave it, before counters and pumps).
  // A3G: "creatures with toughness greater than their power".
  toughnessGreaterThanPower: optional(literal(true)),
  // V9A: power and toughness aren't equal ("a creature whose power and toughness aren't equal").
  powerNotEqualToughness: optional(literal(true)),
  // B22: "with power greater than its base power" (613.4b: the base power before counters and pumps, 613.4c).
  powerGreaterThanBase: optional(literal(true)),
  // A15: power different from base power ("if its power was different from its base power"; a dying creature as it last existed).
  powerDiffersFromBase: optional(literal(true)),
  // B22: "with base power or toughness N or less".
  basePowerOrToughnessAtMost: optional(integer({ min: 0, max: 99 })),
  basePowerToughness: optional(object({ power: integer({ min: 0, max: 99 }), toughness: integer({ min: 0, max: 99 }) })),
  // The number of counters of one kind on the permanent.
  counters: optional(object({ type: COUNTER_TYPE, count: COMPARISON })),
  // R45: the level of a Class (716.2), a designation and not a counter.
  classLevel: optional(COMPARISON),
  // The permanent is monstrous (rule 701.37b).
  monstrous: optional(boolean()),
  // EF4: the permanent is renowned (rule 702.112b).
  renowned: optional(boolean()),
  // CO3: the permanent is suspected (rule 701.60; engine/ops/permanents.mjs).
  suspected: optional(boolean()),
  // MF3: the permanent is prepared (server/prepared.mjs).
  prepared: optional(boolean()),
  // SX2: an Equipment is attached to the permanent ("equipped", 301.5), or an
  // Aura is ("enchanted", 303.4).
  equipped: optional(boolean()),
  // B18: an Equipment matching this filter is attached to it ("a creature you control with a legendary Equipment attached to it").
  equippedBy: optional(lazy(() => OBJECT_FILTER)),
  // B20: an Aura matching this filter is attached to it ("the creature the Role token was attached to"; Curse of the Werefox).
  enchantedBy: optional(lazy(() => OBJECT_FILTER)),
  enchanted: optional(boolean()),
  // O17: enchanted by an Aura the permanent's own controller controls ("enchanted by Auras you control").
  enchantedByOwnControllerAura: optional(boolean()),
  // B16: an Aura other than the source is attached ("Enchant creature with another Aura attached to it"; aura-filters.mjs).
  enchantedByAnotherAura: optional(boolean()),
  // B16: blocking the permanent the source is attached to ("creatures blocking enchanted creature"; aura-filters.mjs).
  blockingAttachedToSource: optional(literal(true)),
  // The permanent has at least one counter of any kind.
  hasCounters: optional(boolean()),
  withCounter: optional(string({ maxLength: 40 })),
  // N4: "a creature with a mana ability" (a mana ability the permanent has now: a tap-for-mana ability of its rules definition).
  hasManaAbility: optional(boolean()),
  // Owned by the stack object's controller, or (ZT1) by another player (the
  // engine has no teams: an opponent).
  // A12: 'enchantedPlayer', the player the ability's source Aura enchants ("enchanted player's graveyard").
  owner: optional(literal('you', 'opponents', 'enchantedPlayer')),
  // Printed mana value: an integer value or 0 compared for equality, and an
  // integer value required for "at most".
  manaValueIs: optional(integer({ min: 0, max: 1000 })),
  // T6: the printed ("base") power equals this ("creature with base power 1"); a value from an effect isn't read.
  basePowerIs: optional(integer({ min: -99, max: 999 })),
  // B12: an Aura card with "enchant creature" (Tallowisp).
  enchantCreature: optional(literal(true)),
  // O17: an odd or an even mana value (zero is even; 107.1).
  manaValueParity: optional(literal('odd', 'even')),
  // O18: the creature's current power is odd or even (zero is even): "each creature with power of the chosen quality".
  powerParity: optional(literal('odd', 'even')),
  manaValueAtMost: optional(integer({ min: 0, max: 1000 })),
  // Printed mana value at least this (a finite value is required).
  manaValueAtLeast: optional(integer({ min: 0, max: 1000 })),
  // Mana value at most / exactly a number bound earlier (bindNumber); no
  // match if unbound.
  manaValueAtMostBound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  manaValueIsBound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // Toughness equal to a number bound earlier (bindNumber).
  toughnessIsBound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  notPhasedOutBySource: optional(literal(true)),
  // ZC12: power, toughness or (printed) mana value compared with a number
  // bound earlier (bindNumber: "with mana value X or less"); no match if unbound.
  statBound: optional(object({
    stat: literal('power', 'toughness', 'manaValue'),
    compare: literal('eq', 'lte', 'lt', 'gte', 'gt'),
    binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }),
  })),
  // XR1: power, toughness or mana value compared with any quantity, read as the
  // filter is applied ("mana value X or less", "power less than or equal to the
  // number of Vampires you control", "mana value less than this creature's power").
  statCompare: optional(object({
    stat: literal('power', 'toughness', 'manaValue', 'powerPlusToughness'),
    compare: literal('eq', 'lte', 'lt', 'gte', 'gt'),
    to: lazy(() => QUANTITIES.shape),
  })),
  // ZC12: owned by the player bound by an enclosing step (a choosePlayer).
  ownerBinding: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // ZC18: a card put into a graveyard from the battlefield this turn
  // (`turnState.cardsPutIntoGraveyardFromBattlefieldThisTurn`).
  putIntoGraveyardFromBattlefieldThisTurn: optional(literal(true)),
  // A7: a card milled this turn (server/engine/milled-history.mjs).
  milledThisTurn: optional(literal(true)),
  // TS1 / B1: a card put into a graveyard from anywhere (or matching origin zone) this turn.
  putIntoGraveyardThisTurn: optional(union(
    literal(true),
    object({
      from: optional(union(
        literal('battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside'),
        arrayOf(literal('battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside'), { min: 1, max: 6 }),
      )),
      notFrom: optional(literal('battlefield', 'hand', 'library', 'graveyard', 'stack', 'exile', 'command', 'outside')),
    }),
  )),
  // Has a color (W, U, B, R or G) whose name is in this list (mana produced).
  colorAmong: optional(arrayOf(string({ maxLength: 20 }), { max: 6 })),
  // A card of the creature type chosen for the source.
  sourceChosenCreatureType: optional(literal(true)),
  // EY1: of the color chosen as the source entered.
  sourceChosenColor: optional(literal(true)),
  // CH2: has the creature type a step bound ({ value }, a chooseName of a
  // creature type; changelings count); no match when nothing is bound.
  creatureTypeFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // A graveyard card that may enter the battlefield (no prohibition applies).
  enterableFromGraveyard: optional(literal(true)),
  // A library card that may enter the battlefield (no prohibition applies).
  enterableFromLibrary: optional(literal(true)),
  // A suspended card in exile.
  suspended: optional(literal(true)),
  // P6.4C: Space Beleren sector filter, Yenna unique name, Ravager Wurm nonmana activated ability, Corrosion MV <= counters.
  spaceSectorFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  uniqueNameAmongControlled: optional(literal(true)),
  hasNonmanaActivatedAbility: optional(literal(true)),
  mvLteCounters: optional(string({ maxLength: 40 })),
  // A face-up card (not face down in any way).
  faceUp: optional(literal(true)),
  // P6.5D (Storrev): card in graveyard not put there this combat.
  notPutIntoGraveyardThisCombat: optional(literal(true)),
  // CO1: has the greatest power (or printed mana value) among the battlefield
  // permanents matching this filter, ties included ("a creature with the
  // greatest power among creatures that player controls").
  greatestPowerAmong: optional(lazy(() => OBJECT_FILTER)),
  greatestManaValueAmong: optional(lazy(() => OBJECT_FILTER)),
  // Power greater than a number bound earlier (bindNumber).
  powerGreaterThanBound: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // MZ7: power less than the source permanent's power ("creatures with power
  // less than this creature's power can't block it"); no match without the source.
  powerLessThanSource: optional(literal(true)),
  // ET7: power greater than the source permanent's power ("can't be blocked by
  // creatures with greater power"); no match without the source.
  powerGreaterThanSource: optional(literal(true)),
  // Dealt damage to the stack object's controller this turn.
  damagedYouThisTurn: optional(boolean()),
  // R1E: dealt damage to an opponent of the stack object's controller this turn.
  damagedOpponentThisTurn: optional(boolean()),
  // T8: dealt damage to a creature other than itself this turn (the turn's record of who damaged each permanent; a token that is gone counts as a creature).
  damagedAnotherCreatureThisTurn: optional(boolean()),
  enteredThisTurn: optional(boolean()),
  enteredUnderYourControlThisTurn: optional(boolean()),
  // P6.4B: Cycle of Life ("target creature you cast this turn") & Protective Sphere ("shares a color with the mana spent on this activation cost").
  castByYouThisTurn: optional(boolean()),
  sharesColorWithActivationMana: optional(literal(true)),
  // P6.5B: Break the Ice / Obsidian Charmaw ("land that could produce {C}") & Ringsight ("shares a color with a legendary creature you control").
  couldProduceColorless: optional(literal(true)),
  sharesColorWithControlledLegendaryCreature: optional(literal(true)),
  // L7: the permanent's controller has controlled it continuously since this turn began ("that they controlled since the beginning of the turn").
  controlledSinceTurnStart: optional(boolean()),
  // Was dealt damage this turn (as this object; set by the damage paths).
  dealtDamageThisTurn: optional(boolean()),
  dealtDamageToYouThisTurn: optional(boolean()),
  // A6F: dealt noncombat damage this turn (Grisly Sigil), or has dealt any damage as this permanent (Karakyk Guardian, Palladia-Mors).
  dealtNoncombatDamageThisTurn: optional(boolean()),
  hasDealtDamage: optional(boolean()),
  // B10: per-source / per-recipient damage history filters.
  hasDealtCombatDamage: optional(boolean()),
  dealtCombatDamageToPlayerThisTurn: optional(boolean()),
  wasDealtExcessDamageThisTurn: optional(boolean()),
  wasDealtDamageBySpecThisTurn: optional(json({ maxLength: 500 })),
  // A6G: whether a spell was kicked (for spellCostReduction / cast-history matching, Vine Gecko).
  kicked: optional(boolean()),
  flipped: optional(boolean()),
  // Can be sacrificed right now (not protected by effects such as Assault Suit).
  canBeSacrificed: optional(boolean()),
  attachedToPermanent: optional(boolean()),
  // P6.2D: foretold cards in exile (Alrund), Room name non-overlap (Central Elevator), bound card type (Alrund).
  isForetold: optional(boolean()),
  notSameNameAsControlledRoom: optional(literal(true)),
  cardTypeFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  // The permanent's controller has not left the game.
  controllerInGame: optional(boolean()),
  // #407: Unstable silver-border filters (Garbage Elemental "wordy", Kindly Cognician rules text reference).
  wordy: optional(literal(true)),
  oracleMentions: optional(arrayOf(string({ maxLength: 40 }), { min: 1, max: 6 })),
  // #406: Planechase per-player planar choice (Two Streams Facility).
  controllerPlanarChoice: optional(string({ maxLength: 40 })),
  // #408: Rarity, reminder-text, word-count, letter, and alphabetical filters.
  rarities: optional(arrayOf(literal('common', 'uncommon', 'rare', 'mythic', 'special', 'bonus'), { min: 1, max: 6 })),
  hasReminderText: optional(boolean()),
  nameWordCount: optional(object({
    gte: optional(integer({ min: 0, max: 20 })),
    lte: optional(integer({ min: 0, max: 20 })),
    eq: optional(integer({ min: 0, max: 20 })),
    parity: optional(literal('odd', 'even')),
  })),
  nameLetterMatch: optional(object({
    letter: optional(string({ maxLength: 8 })),
    boundLetter: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    sourceChosenLetter: optional(literal(true)),
    inFirstWord: optional(boolean()),
    startsWith: optional(boolean()),
    contains: optional(boolean()),
    lowercase: optional(boolean()),
    countAtLeast: optional(integer({ min: 1, max: 20 })),
  })),
  isAlliterative: optional(literal(true)),
  inAlphaStrikeCombat: optional(literal(true)),
  containsSourceChosenWord: optional(literal('textBox', 'card')),
  matchesSourceChosenNumberStat: optional(literal(true)),
  hasBaronIndicatedNumeral: optional(literal(true)),
  alphabeticallyFirst: optional(literal(true)),
  alphabeticallyLast: optional(literal(true)),
  allOf: optional(arrayOf(OBJECT_FILTER, { min: 1, max: 8 })),
  not: optional(OBJECT_FILTER),
})

export function matchesStatCompare(ctx, card, { stat, compare, to }, seat = null) {
  const value = stat === 'manaValue' ? currentManaValue(card)
    : stat === 'powerPlusToughness'
      ? (() => {
        const ch = characteristicsFor(ctx, card)
        return Number.isFinite(ch.power) && Number.isFinite(ch.toughness) ? ch.power + ch.toughness : Number.NaN
      })()
      : Number(characteristicsFor(ctx, card)[stat])
  const evalCtx = seat && Number.isSafeInteger(seat.id) ? { ...ctx, filterCardSeatId: seat.id } : ctx
  const bound = QUANTITIES.evaluate(evalCtx, to)
  return Number.isFinite(value) && Number.isSafeInteger(bound) && compareNumber(value, { [compare]: bound })
}

// XR1: the filter with the quantities of its `statCompare`s replaced by their values
// now (a search description keeps the filter without the resolving object).
export function resolveFilterQuantities(ctx, filter) {
  if (Array.isArray(filter)) return filter.map((entry) => resolveFilterQuantities(ctx, entry))
  if (!filter || typeof filter !== 'object') return filter
  return Object.fromEntries(Object.entries(filter).map(([key, value]) => [key, key === 'statCompare'
    ? { ...value, to: Math.trunc(QUANTITIES.evaluate(ctx, value.to)) || 0 } : resolveFilterQuantities(ctx, value)]))
}

function splitTypeLine(typeLine) {
  const [types = '', subtypes = ''] = (typeLine ?? '').split(/\s+[—-]\s+/, 2)
  return { types, subtypes: subtypes.split(/\s+/).filter(Boolean) }
}

// Not cached across calls: game state can change between steps of one program.
// While a card's characteristics are being derived, a static ability's filter
// reads that card's characteristics as they stand at that layer.
export function characteristicsFor(ctx, card) {
  if (ctx.characteristicsOverride && ctx.characteristicsOverride.cardId === card.id) return ctx.characteristicsOverride.characteristics
  return deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
}

const FACE_DOWN_FIELDS = ['faceDown', 'isFaceDown', 'isHideawayFaceDown', 'isCloakedFaceDown', 'isManifestedFaceDown',
  'isForetoldFaceDown', 'isMorphedFaceDown', 'isDisguisedFaceDown']
// TZ4: the name a card has now: none face down; a double-faced card's face up
// face ("Front // Back" is the card's full name); otherwise its name.
export const isFaceDownObject = (card) => FACE_DOWN_FIELDS.some((field) => card?.[field] === true)
// The name of an object in a prompt, which other players see too: not that of one that is face down (708.5, 406.3).
export const publicCardName = (card, fallback = 'Card') => isFaceDownObject(card) ? 'Face-down card'
  : typeof card?.name === 'string' && card.name ? card.name.slice(0, 150) : fallback
export const publicStackObjectName = (item, fallback = 'Spell') => item?.morphCast === true || item?.disguiseCast === true ? 'Face-down spell'
  : isFaceDownObject(item?.cardSnapshot) ? 'Face-down card' : String(item?.cardSnapshot?.name ?? item?.label ?? fallback).slice(0, 150)

export function currentName(card) {
  if (isFaceDownObject(card) || card?.hasNoName === true) return null
  const faces = Array.isArray(card.card_faces) ? card.card_faces : []
  if (faces.length >= 2 && typeof card.name === 'string' && card.name.includes(' // ') && !/\b(?:Split|Adventure)\b/i.test(card.layout ?? '')) {
    const face = card.isTransformed === true || card.isFlipped === true ? faces[1] : faces[0]
    if (typeof face?.name === 'string') return face.name.toLocaleLowerCase('en')
  }
  return typeof card.name === 'string' && card.name ? card.name.toLocaleLowerCase('en') : null
}

const SPELL_CARD_TYPES = ['artifact', 'battle', 'creature', 'enchantment', 'instant', 'kindred', 'land', 'planeswalker', 'sorcery', 'tribal']
// The card types in a type line (its front face's).
export const cardTypesIn = (typeLine) => String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]/, 1)[0].split(/\s+/)
  .map((value) => value.toLowerCase()).filter((value) => SPELL_CARD_TYPES.includes(value))
// B17: the card types of a spell (on the stack, or as it last existed there: the face it was cast with) or of a card in any zone.
export function cardTypesOfObject(ctx, id) {
  const known = (ctx.turnState?.lastKnownInformation ?? []).findLast((info) => info.cardId === id)
  const onStack = (ctx.turnState?.stack ?? []).find((item) => item.id === id)
  const castTypeLine = (object) => object?.cardSnapshot?.card_faces?.[object.adventureFaceIndex]?.type_line ?? object?.cardSnapshot?.type_line
  return cardTypesIn(castTypeLine(onStack) ?? castTypeLine(known?.stackObject) ?? known?.spell?.type_line
    ?? ctx.seats.flatMap((entry) => [...(entry.battlefieldCards ?? []), ...(entry.graveyardCards ?? []), ...(entry.exileCards ?? []),
      ...(entry.handCards ?? []), ...(entry.mainDeck ?? [])]).find((item) => item.id === id)?.type_line ?? known?.characteristics?.typeLine)
}

// Does a battlefield card controlled by `seat` match `filter`?
// Dispatches only over the keys actually present on `filter` (O(|filter|)).
export function matchesObject(ctx, card, seat, filter) {
  if (!filter) return true
  let cachedChars
  let cachedTypeLine
  const state = {
    getChars: () => (cachedChars ??= characteristicsFor(ctx, card)),
    getTypeLine: () => (cachedTypeLine ??= splitTypeLine((cachedChars ??= characteristicsFor(ctx, card)).typeLine)),
  }
  const keys = Object.keys(filter)
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]
    const value = filter[key]
    if (value === undefined) continue
    const matcher = OBJECT_FILTER_MATCHERS[key]
    if (matcher && !matcher(ctx, card, seat, value, state)) return false
  }
  return true
}

// All battlefield permanents matching `filter`, in seat order.
export function collectBattlefield(ctx, filter) {
  return ctx.seats.flatMap((seat) => (seat.battlefieldCards ?? [])
    .filter((card) => matchesObject(ctx, card, seat, filter))
    .map((card) => ({ card, seat })))
}
