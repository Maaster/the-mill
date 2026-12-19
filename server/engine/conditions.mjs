// Condition schemas and evaluation.

import { dilemmasFacedThisTurn, isFirstSpellCastThisGame, rolledThisTurn, cardDealtDamageThisTurn, getDamageEventsThisTurn, opponentCreatureOrPlaneswalkerDealtExcessDamageThisTurn } from './damage-history.mjs'
import { didStartTurnUntapped, wasOpponentDealtNoncombatDamageLastTurn } from './domains/layers-and-text.mjs'
import { creatureHasUniqueNameOnFieldAndGraveyard, hasDoneAllFourBendsThisTurn } from './domains/mana-rules.mjs'
import {
  didAnyPlayerAttackSeatDuringTheirLastTurn,
  isChosenColorStrictlyMostCommon,
  wasNoncreatureDestroyedByOpponentThisTurn,
} from './domains/cost-and-static-modifiers.mjs'
import { hasSameNamePermanents } from './domains/choices-and-players.mjs'
import { didSeatAttackSeatLastTurn } from './combat-restrictions.mjs'
import { controlsCreaturesSharingType, wasCreatureForcedToAttackThisCombat } from './domains/combat-statics.mjs'
import { hasSourceFlag, isAbilityDoneThisTurn, isBoundCardInExile } from './domains/multiface-and-rooms.mjs'
import { sourceInGraveyard, sourceMatchesSnapshot } from './source-object.mjs'
import { hasCompletedDungeonNamed, monarchAsTurnBegan } from './cycling-and-designations.mjs'
import { getManaPayment, hasUsedAllLandPlays } from '../rules-mana.mjs'
import { OBJECT_FILTER, PLAYER_FILTER, collectBattlefield, matchesObject, matchesPlayer } from './filters.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  hasEveryCreatureType,
  isCreature,
} from '../rules-characteristics.mjs'
import { OBJECT_SET, PLAYER_REF, PLAYER_SET, resolveObjects, resolvePlayer, resolvePlayers } from './refs.mjs'
import {
  hasCarpetManaAddedThisTurn,
  hasLandPlayedNotFromHandOrSpellNotFromHandThisTurn,
  opponentCastSpellOfColorsThisTurn,
  wasAttackedByAssassinThisTurn,
  wasExploitedBySourceThisTurn,
} from './domains/turn-event-tracking.mjs'
import {
  didSeatPutCounterOnPermanentThisTurn,
  didSeatSurveilThisTurn,
  getCardsAboveInGraveyard,
} from './domains/zone-and-target-rules.mjs'
import {
  didAnyPermanentLeaveBattlefieldThisTurn,
  hadAnotherCreatureEnterLastTurn,
  hasCastOrActivatedFromGraveyardThisTurn,
} from './domains/trigger-and-counter-statics.mjs'
import {
  LIST_SLOTS,
  TARGET_SLOTS,
  UNFILLED_PLACEHOLDERS,
  arrayOf,
  integer,
  json,
  lazy,
  literal,
  object,
  optional,
  string,
  union,
} from './schema.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { getPlayerStatics, isLibrarySearchProhibited } from '../card-rules.mjs'
import { hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { castDuringMainPhase } from './cast-history.mjs'
import { stepsBeganThisTurn } from './turn-step-scheduling.mjs'
import { cardAnywhere, cardColors, characteristicsOf, lastKnownInformation } from './aggregates.mjs'
import { QUANTITY, evaluateQuantity } from './quantities.mjs'

const COMPARISON_OPERATOR = literal('eq', 'gte', 'lte', 'gt', 'lt')

export const CONDITION = lazy(() => CONDITION_SHAPE)
export const CONDITION_SHAPE = union(
  object({ compare: lazy(() => QUANTITY), is: COMPARISON_OPERATOR, to: lazy(() => QUANTITY) }),
  object({ exists: OBJECT_FILTER }),
  // P6.2C: permanent flag on source (Huatli, Jin-Gitaxias) & "Do this only once each turn" guard (She-Hulk).
  object({ sourceFlag: string({ maxLength: 64 }) }),
  object({ abilityDoneThisTurn: literal(true) }),
  // P6.3C: Rasputin Dreamweaver — "if Rasputin started the turn untapped".
  object({ startedTurnUntapped: literal(true) }),
  // P6.5D: Chrome Replicator / Mechanized Production — "control N or more [nonland nontoken / artifact] permanents with the same name".
  object({
    sameNamePermanents: object({
      min: integer({ min: 2, max: 99 }),
      nonland: optional(literal(true)),
      nontoken: optional(literal(true)),
      artifactOnly: optional(literal(true)),
    }),
  }),
  // P6.3E: graveyard order checks ("with a creature card directly above it" / "three or more creature cards above it").
  object({ graveyardDirectlyAboveSource: OBJECT_FILTER }),
  object({ graveyardAboveSourceCount: object({ where: OBJECT_FILTER, min: integer({ min: 1, max: 99 }) }) }),
  object({ playerExists: PLAYER_SET }),
  // B15: a specific player matches a PLAYER_FILTER (Battle Angels of Tyr, Namor).
  object({ playerMatches: object({ player: PLAYER_REF, where: PLAYER_FILTER }) }),
  // The player's zone holds a card with the same name as the bound card.
  object({ zoneHasSameName: object({ player: PLAYER_REF, zone: literal('graveyard', 'hand'), cardFrom: string({ maxLength: 40 }) }) }),
  // Something happened earlier in this resolution: damage was dealt (to
  // `card`), or a creature (`controller`: one you controlled) was destroyed.
  object({ happened: object({ event: literal('damage', 'creatureDestroyed', 'creatureCardMilled'), card: optional(string({ maxLength: 64 })),
    controller: optional(literal('you')) }) }),
  // The player can pay this much generic mana right now.
  object({ canPayGenericMana: object({ player: PLAYER_REF, amount: integer({ min: 0, max: 99 }) }) }),
  // A permanent (or graveyard card, with zone 'graveyard') is a legal target
  // for this chooseTarget template.
  object({ targetExists: json({ maxLength: 2000 }) }),
  // This target (a full target template) is legal for the resolving ability.
  object({ legalTarget: json({ maxLength: 2000 }) }),
  // At least one object in the set matches the filter.
  object({ objects: OBJECT_SET, match: OBJECT_FILTER }),
  // TC1: the permanent matches the filter as it is on the battlefield, or,
  // once it left, as it last existed there (608.2h: "if that land was
  // nonbasic" after destroying it).
  object({ lastKnownObject: string({ maxLength: 64 }), match: OBJECT_FILTER }),
  // TC4: a permanent sacrificed to pay the resolving object's costs matches
  // the filter as it last existed on the battlefield ("if the sacrificed
  // permanent was an artifact").
  object({ sacrificedObject: literal(true), match: OBJECT_FILTER }),
  // O14: a card discarded to pay a cost matches the filter, as it is now (in its owner's graveyard): "if the discarded card was a Zombie card".
  object({ discardedObject: literal(true), match: OBJECT_FILTER }),
  // TC3: the card matches the filter wherever it is now: as a permanent on
  // the battlefield, or as a card in a graveyard, exile, a hand or a library
  // ("Return target creature card ... If it's an Angel", "Exile target card
  // from a graveyard. If it was a creature card").
  // O22: `{ binding }`: the card a step or an event binding names ("if the drawn card is a creature card").
  object({ cardAnywhere: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) })), match: OBJECT_FILTER }),
  // TC2: the spell (a stack object id) matches the filter as it is on the
  // stack, or, once an earlier step countered it, as it last existed there;
  // `costPaid`: an optional cost (kicker) was paid for it.
  object({ spell: string({ maxLength: 64 }), match: optional(OBJECT_FILTER),
    costPaid: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9]{0,39}$/ })) }),
  // A binding (for example from chooseObjects) holds at least one entry.
  object({ bound: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  // A chooseOption binding holds this value.
  object({ chosen: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }), value: string({ maxLength: 80 }) }),
  // The player's hand has a card with the name bound by a chooseName step.
  object({ handHasCardNamed: object({ player: PLAYER_REF, nameFrom: string({ maxLength: 40,
    pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }) }),
  // The top card of the player's library has the name bound by a chooseName.
  object({ libraryTopNamed: object({ player: PLAYER_REF, nameFrom: string({ maxLength: 40,
    pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }) }),
  // O13J: the top card of the player's library matches a filter ("as long as the top card of your library is black").
  object({ libraryTopMatches: object({ player: PLAYER_REF, where: lazy(() => OBJECT_FILTER) }) }),
  // TRK P02: the exact bound card is still on top of the player's library ("If that card is still on top of your library").
  object({ libraryTopIsCard: object({ player: PLAYER_REF, cardFrom: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }) }),
  // The card with this id (in any zone) has the name bound by a chooseName.
  object({ cardNamed: object({ card: optional(string({ maxLength: 64 })), cardFrom: optional(string({ maxLength: 40 })), nameFrom: string({ maxLength: 40,
    pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }) }),
  // ON1: the turn's step is one of these ('combat': any step of the combat phase).
  object({ duringStep: union(string({ maxLength: 20 }), arrayOf(string({ maxLength: 20 }), { min: 1, max: 13 })) }),
  // EY1: the name chosen as the source entered ("choose Khans or Dragons").
  object({ sourceChose: string({ maxLength: 40 }) }),
  // O6H: the player has the most life or is tied for the most life among the players still in the game.
  object({ hasMostLife: PLAYER_REF }),
  // A4B: "controls the most creatures or is tied for the most".
  object({ hasMostCreatures: PLAYER_REF }),
  // B20: the controller completed the dungeon with this name this game ("if you haven't completed Tomb of Annihilation").
  object({ completedDungeonNamed: string({ maxLength: 80 }) }),
  // P6.3F: Guardian Project intervening-if resolution guard.
  object({ uniqueCreatureName: object({ cardFrom: string({ maxLength: 40 }) }) }),
  // P6.4B: Avatar Aang all four bends this turn, Storm Elemental exiled top library cost match, Skyway Robber escaped source.
  object({ allFourBendsThisTurn: PLAYER_REF }),
  object({ paidExiledTopMatches: OBJECT_FILTER }),
  object({ sourceEscaped: literal(true) }),
  // P6.4D: Littjara Kinseekers, O-Kagachi, Breena, Suppressor Skyguard, Jin Sakai, Firkraag.
  object({ controlsCreaturesSharingType: integer({ min: 2, max: 99 }) }),
  object({ attackedYouLastTurn: PLAYER_REF }),
  object({ opponentHasMoreLifeThanAnotherOpponent: PLAYER_REF }),
  object({ attackerHasAnotherUnattackedOpponent: PLAYER_REF }),
  object({ noOtherCreatureAttackingPlayer: object({ player: PLAYER_REF, attackerBinding: string({ maxLength: 40 }) }) }),
  object({ wasForcedToAttackThisCombat: string({ maxLength: 40 }) }),
  // Facts about the controller recorded by turn tracking.
  // yourTurn: the controller is the active player; teamworkPaid: the
  // resolving spell was cast paying its Teamwork cost.
  // T7: 'sourceCastThisTurn': the source permanent was cast this turn (this visit to the battlefield, as a spell, not a copy; 400.7).
  object({ fact: literal('landPlayedThisTurn', 'handEmptyAtTurnStart', 'handNonemptyAtTurnStart',
    'hasCityBlessing', 'hasInitiative', 'yourTurn', 'teamworkPaid', 'librarySearchProhibited', 'sourceCastThisTurn', 'canPlayLand', 'castCheckMet',
    // The turn's first combat phase is under way.
    'firstCombatPhase',
    // B23: the turn's first upkeep / end step is under way (additional ones come after it; engine/b23-control-turns.mjs).
    'firstUpkeepOfTurn', 'firstUpkeepOfGame', 'firstEndStepOfTurn', 'facedDilemmaThisTurn', 'thisSpellIsFirstCastThisGame',
    // O19: it is a step of a combat phase ("dies during combat").
    'duringCombat',
    // V8: it is your main phase (your turn, precombat or postcombat main); A6A: any main phase.
    'yourMainPhase', 'mainPhase',
    // P6.4C: Norn's Decree & Jabari's Influence.
    'anyAttackedPlayerIsPoisoned', 'afterCombat',
    // #405: Shahrazad and Sindbad trigger-time intervening-if (CR 603.4).
    'noSubgamesPlayedThisMatch',
    // #408: Now I Know My ABC's, Bloodletter, Checks and Balances.
    'controlsAllAlphabetLetters', 'threeNonlandsShareStartingLetter', 'atLeastThreePlayersInGame',
    // B28: the source card is in the command zone ('if Oloro is in the command zone'), or there or on the battlefield (eminence).
    'sourceInCommandZone', 'sourceInCommandZoneOrOnBattlefield',
    // RW3: no creature has attacked this turn (any player's).
    'noCreatureAttackedThisTurn',
    'notDealtCombatDamageSinceLastTurn',
    'loyaltyAbilityActivatedThisTurn',
    // O2B, S2A: Void (a nonland permanent left the battlefield this turn or a spell was warped this turn).
    'voidThisTurn',
    // An artifact entered the battlefield under the controller's control this turn.
    'artifactEnteredThisTurn',
    // Revolt: a permanent the controller controlled left the battlefield this turn (TN4).
    'permanentLeftBattlefieldThisTurn',
    // A1Q: the controller scried or surveilled this turn.
    'scriedOrSurveilledThisTurn',
    // P6.4E: Darkblade Agent (surveilled this turn) & Fractal Tender (controller put counter on source this turn).
    'surveilledThisTurn',
    'putCounterOnSourceThisTurn',
    // TV3: the controller descended this turn (700.14).
    'descendedThisTurn',
    // W1D: the controller has an enduring story (Storied, `seat.hasEnduringStory`, marked at their end step by card-rules).
    'enduringStory',
    // MY1: the controller is the monarch (725); thereIsAMonarch: any live player is the monarch.
    'isMonarch', 'thereIsAMonarch',
    // B20: the controller was the monarch as the turn began (engine/b20-mechanics.mjs).
    'wereMonarchAsTurnBegan',
    // TT5: the controller committed a crime this turn (700.13).
    'committedCrimeThisTurn',
    // R1C: a card left the controller's graveyard this turn.
    'cardLeftYourGraveyardThisTurn',
    // A creature card was put into the controller's graveyard from anywhere this turn (event-based).
    'creatureCardPutIntoYourGraveyardThisTurn',
    // R1H: the controller (an opponent of the controller) lost life during the previous turn.
    'youLostLifeLastTurn', 'opponentLostLifeLastTurn',
    // R1J: the controller has completed a dungeon this game (309.7, completedDungeonSeatIds).
    'completedDungeon',
    // A4F: an opponent was dealt noncombat damage this turn (Grim Repriser); you played a card from exile this turn (Visions of Phyrexia).
    'opponentDealtNoncombatDamageThisTurn', 'playedCardFromExileThisTurn',
    // A5C: currently in an extra turn (Medomai the Ageless); TRK P12: controller has begun an extra turn this game (H.M.S. Bounty).
    'isExtraTurn', 'begunExtraTurnThisGame',
    // P6.4A: additive turn/source facts.
    'opponentCreatureOrPlaneswalkerDealtExcessDamageThisTurn',
    'opponentCastBlueOrBlackThisTurn',
    'playedLandOrCastSpellNotFromHandThisTurn',
    'carpetNotAddedManaThisTurn',
    'attackedThisTurn',
    'sourceNotSpiritLki',
    'eventDiedWasExploitedBySource',
    'eventLostPlayerAttackedByYourAssassinThisTurn',
    // P6.5A: additive turn/board facts.
    'opponentsControlNoCreatures',
    'hadAnotherCreatureEnterLastTurn',
    'castOrActivatedFromGraveyardThisTurn',
    'noPermanentsLeftBattlefieldThisTurn',
    'noCreaturesOnBattlefield',
    'sourceExiledWithScreamCounter',
    // P6.5B: additive turn/source facts.
    'callToArmsColorNotStrictlyMostCommon',
    'attackedByPlayerLastTurn',
    'noncreatureDestroyedByOpponentThisTurn',
    // P6.5E: Mindbreak Trap (opponent cast 3+ spells this turn).
    'opponentCastThreeOrMoreSpellsThisTurn') }),
  // The instruction's slot field holds a chosen object (an optional target,
  // or the chosen damage source).
  object({ filled: literal(...TARGET_SLOTS, ...LIST_SLOTS) }),
  // The card is in this zone (of this player, when given) and matches the
  // filter, read from the card's current characteristics.
  // SU1: `source`: the ability's own card ("if this card is suspended").
  object({ cardIn: object({ card: optional(string({ maxLength: 64 })), cardFrom: optional(string({ maxLength: 40 })), source: optional(literal(true)),
    zone: literal('hand', 'graveyard', 'exile', 'library', 'battlefield'),
    player: optional(PLAYER_REF), where: optional(OBJECT_FILTER) }) }),
  // The card (in any zone, or a spell on the stack) shares a color with
  // another card, or with the card imprinted on the source.
  object({ sharesColor: object({ card: string({ maxLength: 64 }),
    with: union(literal('sourceImprinted'), string({ maxLength: 64 })) }) }),
  // The spell on the stack shares a color with any battlefield permanent matching `where`.
  object({ sharesColorWith: object({ stackObject: string({ maxLength: 64 }), where: lazy(() => OBJECT_FILTER) }) }),
  // The creature is currently declared as attacking a Battle permanent.
  object({ attackingBattle: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) })) }) }),
  // The card (in any zone) has the same name as the spell on the stack.
  object({ sameName: object({ card: string({ maxLength: 64 }), stackObject: string({ maxLength: 64 }) }) }),
  // An optional cost was paid for the resolving spell ("if this spell was
  // kicked"), or for the source permanent as it was cast ("if it was kicked").
  object({ costPaid: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9]{0,39}$/ }) }),
  // P6.3A: whether this permanent's sneak cost was paid this turn (Karai, Future of the Foot).
  object({ sneakCostPaidThisTurn: literal(true) }),
  // P6.5C: Command the Stage — whether an opponent was dealt noncombat damage last turn.
  object({ opponentDealtNoncombatDamageLastTurn: literal(true) }),
  // EF4: the resolving spell was cast from this zone ("if this spell was cast
  // from your hand", "from a graveyard"); a copy wasn't cast (707.10).
  // 'notHand': it was cast, from anywhere other than your hand.
  object({ castFrom: literal('hand', 'graveyard', 'notHand', 'exile', 'escape') }),
  // V4: a spell cast this turn has this color as it was cast ("protection from each of that spell's colors"); `card`: its card id, or a binding such as the event's `eventCard`.
  object({ spellHasColor: object({ card: union(string({ maxLength: 64 }), object({ binding: string({ maxLength: 40 }) })), color: literal('W', 'U', 'B', 'R', 'G') }) }),
  // O9A: "if this spell was foretold": cast from exile for its foretell cost (the stack object's sourceZone).
  object({ wasForetold: literal(true) }),
  // AA1: Addendum — "if you cast this spell during your main phase" (a fact of the cast; false for a copy).
  object({ castDuringYourMainPhase: literal(true) }),
  // B9: whether `attacker` declared an attacker against `defender` this turn (Faramir, Prince of Ithilien).
  object({ playerAttacked: object({ attacker: PLAYER_REF, defender: PLAYER_REF }) }),
  // B3: "as long as you've rolled a 6 this turn" (server/engine/d20-tables.mjs): a die you rolled this turn showed the number.
  object({ youRolledThisTurn: integer({ min: 1, max: 100 }) }),
  // L9: "if it's night" / "if it's day" (726).
  object({ dayNight: literal('day', 'night') }),
  // V14: two or more cards in this binding share a card type ("two cards that share a card type").
  object({ boundCardsShareCardType: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  // B10: whether the source card dealt combat damage to a player this turn (works in graveyard too, Wave of Rats).
  object({ sourceDealtCombatDamageToPlayerThisTurn: literal(true) }),
  // RV45S: this ability's own card is still in the graveyard it went to ("you may exile it").
  object({ sourceInGraveyard: literal(true) }),
  // A10: whether any single source you controlled dealt at least N damage this turn (Dragon Cultist).
  object({ anySourceYouControlledDealtAtLeast: integer({ min: 1, max: 100 }) }),
  // P6.2D: whether the card held in a binding is currently in exile (Cosima, Uvilda).
  object({ cardInExile: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  // Stickers (#383): check sticker kind from triggering event or whether a bound putSticker placed a sticker.
  object({ eventStickerKind: literal('name', 'ability', 'pt', 'art') }),
  object({ boundStickerPlaced: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }),
  object({ not: CONDITION }),
  object({ all: arrayOf(CONDITION, { min: 1, max: 8 }) }),
  object({ any: arrayOf(CONDITION, { min: 1, max: 8 }) }),
)

const CARD_ZONE_FIELDS = Object.freeze({ hand: 'handCards', graveyard: 'graveyardCards', exile: 'exileCards',
  library: 'mainDeck', battlefield: 'battlefieldCards' })

// TC1: a permanent as it is on the battlefield, or as it last existed there
// (608.2h), matched with an object filter.
function matchesLastKnownObject(ctx, cardId, match, ofSource = false) {
  const entry = typeof cardId === 'string' ? findBattlefieldCard(ctx.seats, cardId) : null
  // RV46 (400.7): a source that left and came back is another object; the ability's is the one that left.
  if (entry && !(ofSource && !sourceMatchesSnapshot(ctx, entry))) return matchesObject(ctx, entry.card, entry.seat, match)
  const known = lastKnownInformation(ctx, cardId)
  if (!known?.card || !known.characteristics || !Number.isSafeInteger(known.controllerSeatId)) return false
  const seat = ctx.seats.find((item) => item.id === known.controllerSeatId) ?? { id: known.controllerSeatId, isEliminated: true }
  return matchesObject({ ...ctx, characteristicsOverride: { cardId, characteristics: known.characteristics } },
    known.card, seat, match)
}

export function evaluateCondition(ctx, condition) {
  if (condition.eventStickerKind !== undefined) {
    return ctx.stackObject?.eventStickerKind === condition.eventStickerKind
      || ctx.bindings?.eventStickerKind?.value === condition.eventStickerKind
  }
  if (condition.boundStickerPlaced !== undefined) {
    const bound = ctx.bindings?.[condition.boundStickerPlaced]
    return Boolean(bound && typeof bound.id === 'string')
  }
  if (condition.sameNamePermanents !== undefined) {
    const spec = condition.sameNamePermanents
    return hasSameNamePermanents(ctx.seats, ctx.turnState, ctx.stackObject?.controllerSeatId, {
      nonland: spec.nonland === true,
      nontoken: spec.nontoken === true,
      artifactOnly: spec.artifactOnly === true,
    }, spec.min, deriveCardCharacteristics)
  }
  // Before costPaid: a spell condition may name a cost paid for the targeted spell.
  if (condition.spell !== undefined) {
    const onStack = (ctx.turnState.stack ?? []).find((item) => item.id === condition.spell && item.kind === 'spell')
    const known = onStack ? null : lastKnownInformation(ctx, condition.spell)
    const card = onStack?.cardSnapshot ?? known?.spell
    if (!card || typeof card !== 'object') return false
    const paid = onStack ? onStack.paidOptionalCosts : known.paidOptionalCosts
    // A kicker paid through a card's own cast options marks the card (kickerPaid).
    const paidCost = Array.isArray(paid) && paid.includes(condition.costPaid)
      || condition.costPaid === 'kicker' && card.kickerPaid === true
    if (condition.costPaid !== undefined && !paidCost) return false
    if (condition.match === undefined) return true
    const controllerSeatId = onStack?.controllerSeatId ?? known?.controllerSeatId
    const seat = ctx.seats.find((item) => item.id === controllerSeatId) ?? { id: controllerSeatId, isEliminated: true }
    return matchesObject(ctx, card, seat, condition.match)
  }
  if (condition.castDuringYourMainPhase !== undefined) return castDuringMainPhase(ctx)
  if (condition.graveyardDirectlyAboveSource !== undefined) {
    const info = getCardsAboveInGraveyard(ctx.seats, ctx.stackObject?.sourceCardId)
    if (!info?.directlyAbove) return false
    return matchesObject(ctx, info.directlyAbove, info.seat, condition.graveyardDirectlyAboveSource)
  }
  if (condition.graveyardAboveSourceCount !== undefined) {
    const info = getCardsAboveInGraveyard(ctx.seats, ctx.stackObject?.sourceCardId)
    if (!info) return false
    const matched = info.above.filter((card) => matchesObject(ctx, card, info.seat, condition.graveyardAboveSourceCount.where))
    return matched.length >= condition.graveyardAboveSourceCount.min
  }
  if (condition.youRolledThisTurn !== undefined) return rolledThisTurn(ctx.turnState, ctx.stackObject?.controllerSeatId, condition.youRolledThisTurn)
  if (condition.dayNight !== undefined) return ctx.turnState?.dayNight === condition.dayNight
  if (condition.spellHasColor !== undefined) {
    const reference = condition.spellHasColor.card
    const cardId = typeof reference === 'string' ? reference : [ctx.bindings?.[reference.binding]].flat()[0]?.cardId
    const entry = (ctx.turnState?.spellsCastThisTurn ?? []).findLast((item) => item.cardId === cardId)
    return (entry?.colors ?? []).some((color) => String(color).toUpperCase() === condition.spellHasColor.color)
  }
  if (condition.castFrom !== undefined) {
    const zone = ctx.stackObject?.kind === 'spell' && ctx.stackObject.spellCopy !== true ? ctx.stackObject.castFromZone : undefined
    // O9A: from exile: a foretold card, or a permission that casts from exile (the zone recorded with the cast, R1B).
    if (condition.castFrom === 'exile') {
      const spell = ctx.stackObject
      return spell?.kind === 'spell' && spell.spellCopy !== true
        && (spell.castOriginZone === 'exile' || spell.sourceZone === 'foretell' || spell.sourceZone === 'exile')
    }
    if (condition.castFrom === 'escape') {
      const spell = ctx.stackObject
      return spell?.kind === 'spell' && spell.spellCopy !== true && spell.sourceZone === 'escape'
    }
    return condition.castFrom === 'notHand' ? zone !== undefined && zone !== 'hand' : zone === condition.castFrom
  }
  if (condition.wasForetold !== undefined) {
    return ctx.stackObject?.kind === 'spell' && ctx.stackObject.spellCopy !== true && ctx.stackObject.sourceZone === 'foretell'
  }
  if (condition.opponentDealtNoncombatDamageLastTurn === true) {
    return wasOpponentDealtNoncombatDamageLastTurn(ctx.seats, ctx.turnState, ctx.stackObject?.controllerSeatId)
  }
  if (condition.sneakCostPaidThisTurn === true) {
    const bucket = ctx.turnState?.[Symbol.for('p63aSneakPaidTurn')]
    if (!bucket || bucket.turnNumber !== ctx.turnState?.turnNumber) return false
    const sourceCard = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card ?? ctx.stackObject?.cardSnapshot
    if (!sourceCard?.id) return false
    return bucket.counts[`${sourceCard.id}:${sourceCard.battlefieldExits ?? 0}`] === true
  }
  if (condition.costPaid !== undefined) {
    // RV43 (608.2h): an ability reads its source as it was when it triggered, also when it left or came back as another object since.
    const snapshot = ctx.stackObject?.kind !== 'spell' && ctx.stackObject?.cardSnapshot?.id === ctx.stackObject?.sourceCardId
      ? ctx.stackObject?.cardSnapshot : null
    const paid = ctx.stackObject?.paidOptionalCosts ?? snapshot?.paidOptionalCosts
      ?? ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === ctx.stackObject?.sourceCardId
        && (!snapshot || (card.battlefieldExits ?? 0) === (snapshot.battlefieldExits ?? 0)))?.paidOptionalCosts
      // A spell still on the stack ("when you cast this spell, if it was kicked"; CT1).
      ?? ctx.turnState?.stack?.find((item) => item.kind === 'spell' && item.sourceCardId === ctx.stackObject?.sourceCardId)
        ?.paidOptionalCosts
    return Array.isArray(paid) && paid.includes(condition.costPaid)
  }
  if (condition.zoneHasSameName !== undefined) {
    const { player, zone, cardFrom } = condition.zoneHasSameName
    const bound = [ctx.bindings?.[cardFrom]].flat()[0]
    const cardId = bound?.cardId ?? bound?.value
    const card = ctx.seats.flatMap((seat) => [...(seat.mainDeck ?? []), ...(seat.handCards ?? []), ...(seat.graveyardCards ?? []),
      ...(seat.exileCards ?? []), ...(seat.battlefieldCards ?? [])]).find((entry) => entry.id === cardId)
    const holder = resolvePlayer(ctx, player)
    const cards = zone === 'graveyard' ? holder?.graveyardCards : holder?.handCards
    return Boolean(card) && (cards ?? []).some((entry) => entry.id !== card.id && entry.name === card.name)
  }
  if (condition.happened !== undefined) {
    const { event, card, controller } = condition.happened
    if (event === 'creatureCardMilled') {
      const graveyard = ctx.seats.flatMap((seat) => seat.graveyardCards ?? [])
      return (ctx.events ?? []).some((entry) => entry.type === 'cards-milled' && (entry.cardIds ?? []).some((cardId) =>
        /\bCreature\b/i.test(graveyard.find((card) => card.id === cardId)?.type_line ?? '')))
    }
    return (ctx.events ?? []).some((entry) => event === 'damage'
      ? (entry.type === 'damage' || entry.type === 'damage-dealt') && Number.isSafeInteger(entry.amount) && entry.amount > 0
        && (card === undefined || entry.targetCardId === card)
      // A destroyed creature reports 'creature-died' with the destroy reason.
      : (entry.type === 'creature-died' || entry.type === 'permanent-destroyed')
        && (entry.reason === 'destroyed' || entry.reason === 'destroy')
        && /\bCreature\b/i.test(entry.typeLine ?? '')
        && (controller === undefined || entry.seatId === ctx.stackObject.controllerSeatId))
  }
  if (condition.canPayGenericMana !== undefined) {
    const payer = resolvePlayer(ctx, condition.canPayGenericMana.player)
    return Boolean(payer && getManaPayment(payer, { generic: condition.canPayGenericMana.amount },
      undefined, false, false, ctx.seats))
  }
  if (condition.compare !== undefined) {
    const left = evaluateQuantity(ctx, condition.compare)
    const right = evaluateQuantity(ctx, condition.to)
    if (condition.is === 'eq') return left === right
    if (condition.is === 'gte') return left >= right
    if (condition.is === 'lte') return left <= right
    if (condition.is === 'gt') return left > right
    return left < right
  }
  if (condition.exists) return collectBattlefield(ctx, condition.exists).length > 0
  if (condition.sourceFlag !== undefined) return hasSourceFlag(ctx, condition.sourceFlag)
  if (condition.abilityDoneThisTurn === true) return isAbilityDoneThisTurn(ctx.turnState, ctx.stackObject)
  if (condition.duringStep !== undefined) {
    const raw = [condition.duringStep].flat()
    // T2-B4: "during combat after blockers are declared" (Curtain of Light, Trap Runner) requires blockersFinalized during declareBlockers.
    if (raw.includes('afterBlockers')) {
      const step = ctx.turnState?.step
      if (step === 'declareBlockers') return ctx.turnState?.blockersFinalized === true
      if (['firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(step)) return true
    }
    const steps = raw.filter((step) => step !== 'afterBlockers').flatMap((step) => step === 'combat'
      ? ['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'] : [step])
    return steps.includes(ctx.turnState?.step)
  }
  if (condition.hasMostLife !== undefined) {
    const seat = resolvePlayer(ctx, condition.hasMostLife)
    const lives = ctx.seats.filter((candidate) => !candidate.isEliminated).map((candidate) => candidate.lifeTotal)
    return Boolean(seat) && !seat.isEliminated && seat.lifeTotal >= Math.max(...lives)
  }
  if (condition.hasMostCreatures !== undefined) {
    const seat = resolvePlayer(ctx, condition.hasMostCreatures)
    if (!seat || seat.isEliminated) return false
    const countFor = (candidate) => (candidate.battlefieldCards ?? []).filter((card) =>
      matchesObject(ctx, card, candidate, { types: ['Creature'] })).length
    const counts = ctx.seats.filter((candidate) => !candidate.isEliminated).map(countFor)
    return countFor(seat) >= Math.max(...counts)
  }
  if (condition.sourceChose !== undefined) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card ?? ctx.stackObject?.cardSnapshot
    // T2B: a color chosen as the source entered ("white") is read as well (Floating Shield: the source is already sacrificed; its snapshot holds the choice).
    return source?.chosenOption === condition.sourceChose || source?.chosenManaColor === condition.sourceChose
  }
  if (condition.cardIn !== undefined) {
    const { card, cardFrom, zone, player, where, source } = condition.cardIn
    // `card`, or the card bound to `cardFrom` (a { cardId } or chooseOption { value } entry), or the source.
    const boundEntry = cardFrom === undefined ? undefined : [ctx.bindings?.[cardFrom]].flat()[0]
    const cardId = card ?? (source === true ? ctx.stackObject?.sourceCardId : undefined) ?? boundEntry?.cardId ?? boundEntry?.value
    const field = CARD_ZONE_FIELDS[zone]
    const holders = player === undefined ? ctx.seats : [resolvePlayer(ctx, player)].filter(Boolean)
    return holders.some((seat) => (seat[field] ?? []).some((card) => card.id === cardId
      && matchesObject(ctx, card, seat, where)))
  }
  if (condition.filled !== undefined) {
    const value = ctx.legacyInstruction?.[condition.filled]
    return Array.isArray(value)
      || (typeof value === 'string' || Number.isSafeInteger(value)) && !UNFILLED_PLACEHOLDERS.has(value)
  }
  if (condition.sharesColor) {
    const otherId = condition.sharesColor.with === 'sourceImprinted'
      ? ctx.seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .find((card) => card.id === ctx.stackObject.sourceCardId)?.imprintedCardId
      : condition.sharesColor.with
    const first = cardColors(ctx, condition.sharesColor.card)
    const second = cardColors(ctx, otherId)
    return first.some((color) => second.includes(color))
  }
  if (condition.sharesColorWith !== undefined) {
    const spell = (ctx.turnState.stack ?? []).find((item) => item.id === condition.sharesColorWith.stackObject)
    const snapshot = spell?.cardSnapshot ?? lastKnownInformation(ctx, condition.sharesColorWith.stackObject)?.spell
    const spellColors = (snapshot?.colors ?? []).map((color) => String(color).toUpperCase())
    if (spellColors.length === 0) return false
    return collectBattlefield(ctx, condition.sharesColorWith.where).some(({ card }) => {
      const permColors = (characteristicsOf(ctx, card).colors ?? []).map((color) => String(color).toUpperCase())
      return permColors.some((color) => spellColors.includes(color))
    })
  }
  if (condition.attackingBattle !== undefined) {
    const ref = condition.attackingBattle.card
    const cardId = typeof ref === 'string' ? ref : [ctx.bindings?.[ref.binding]].flat()[0]?.cardId
    if (typeof cardId !== 'string') return false
    const attack = (ctx.turnState?.attackers ?? []).find((entry) => entry.cardId === cardId)
    if (typeof attack?.defenderCardId !== 'string') return false
    const defender = findBattlefieldCard(ctx.seats, attack.defenderCardId)
    return Boolean(defender && /\bBattle\b/i.test(characteristicsOf(ctx, defender.card).typeLine ?? ''))
  }
  if (condition.sameName) {
    const name = cardAnywhere(ctx, condition.sameName.card)?.name
    const spell = (ctx.turnState.stack ?? []).find((item) => item.id === condition.sameName.stackObject)
    return typeof name === 'string' && name.length > 0 && spell?.cardSnapshot?.name === name
  }
  if (condition.playerExists) return resolvePlayers(ctx, condition.playerExists).length > 0
  if (condition.playerMatches) {
    const seat = resolvePlayer(ctx, condition.playerMatches.player)
    return Boolean(seat && matchesPlayer(ctx, seat, condition.playerMatches.where))
  }
  if (condition.legalTarget) {
    return isLegalTarget(ctx.seats, ctx.turnState, condition.legalTarget, ctx.stackObject.controllerSeatId,
      ctx.stackObject.cardSnapshot)
  }
  if (condition.targetExists) {
    const template = condition.targetExists
    const zone = template?.zone === 'graveyard' ? 'graveyardCards' : 'battlefieldCards'
    return ctx.seats.some((seat) => !seat.isEliminated && (seat[zone] ?? []).some((card) =>
      isLegalTarget(ctx.seats, ctx.turnState, { ...template, cardId: card.id }, ctx.stackObject.controllerSeatId,
        ctx.stackObject.cardSnapshot)))
  }
  if (condition.objects) {
    return resolveObjects(ctx, condition.objects).some(({ card, seat }) =>
      matchesObject(ctx, card, seat, condition.match))
  }
  if (condition.cardAnywhere !== undefined) {
    const cardId = typeof condition.cardAnywhere === 'object' && condition.cardAnywhere !== null
      ? [ctx.bindings?.[condition.cardAnywhere.binding]].flat()[0]?.cardId : condition.cardAnywhere
    const entry = typeof cardId === 'string' ? findBattlefieldCard(ctx.seats, cardId) : null
    if (entry) return matchesObject(ctx, entry.card, entry.seat, condition.match)
    for (const seat of ctx.seats) {
      for (const field of ['graveyardCards', 'exileCards', 'handCards', 'mainDeck']) {
        const card = (seat[field] ?? []).find((item) => item.id === cardId)
        if (card) return matchesObject(ctx, card, seat, condition.match)
      }
      const commander = [seat.commanderCard, seat.partnerCommanderCard].find((item) => item?.id === cardId)
      if (commander) return matchesObject(ctx, commander, seat, condition.match)
    }
    return false
  }
  // O21B: 'source' is the ability's own source, as it last existed ("when this creature dies, if it was blocked this turn").
  if (condition.lastKnownObject !== undefined) return matchesLastKnownObject(ctx, condition.lastKnownObject === 'source' ? ctx.stackObject?.sourceCardId : condition.lastKnownObject, condition.match,
    condition.lastKnownObject === 'source')
  if (condition.sacrificedObject === true) {
    return (ctx.stackObject?.paidCosts ?? []).filter((entry) => entry?.kind === 'sacrifice')
      .flatMap((entry) => entry.cards ?? []).some((card) => matchesLastKnownObject(ctx, card?.id, condition.match))
  }
  if (condition.discardedObject === true) {
    const discarded = (ctx.stackObject?.paidCosts ?? []).filter((entry) => entry?.kind === 'discard').flatMap((entry) => entry.cards ?? [])
    return discarded.some((paid) => {
      const seat = ctx.seats.find((item) => (item.graveyardCards ?? []).some((card) => card.id === paid?.id))
      if (seat) return matchesObject(ctx, seat.graveyardCards.find((card) => card.id === paid.id), seat, condition.match)
      // The card has left the graveyard since: the card as it was discarded ("if the discarded card was a land card").
      const controller = ctx.seats.find((item) => item.id === ctx.stackObject?.controllerSeatId)
      return typeof paid?.type_line === 'string' && controller !== undefined
        && matchesObject(ctx, { id: paid.id, name: paid.name, type_line: paid.type_line, cmc: paid.manaValue,
          power: paid.power, toughness: paid.toughness, mana_cost: paid.mana_cost,
          ...(Array.isArray(paid.colors) ? { colors: paid.colors } : {}) }, controller, condition.match)
    })
  }
  if (condition.allFourBendsThisTurn !== undefined) {
    const seat = resolvePlayer(ctx, condition.allFourBendsThisTurn)
    return Boolean(seat && hasDoneAllFourBendsThisTurn(ctx.turnState, seat.id))
  }
  if (condition.paidExiledTopMatches !== undefined) {
    const controller = ctx.seats.find((item) => item.id === ctx.stackObject?.controllerSeatId)
    const exiled = (ctx.stackObject?.paidCosts ?? []).filter((entry) => entry?.kind === 'exileTopLibrary').flatMap((entry) => entry.cards ?? [])
    return Boolean(controller && exiled.some((card) => card && matchesObject(ctx, card, controller, condition.paidExiledTopMatches)))
  }
  if (condition.sourceEscaped === true) {
    const src = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card ?? ctx.stackObject?.cardSnapshot
    return src?.escaped === true
  }
  if (condition.controlsCreaturesSharingType !== undefined) {
    return controlsCreaturesSharingType(
      ctx.seats, ctx.turnState, ctx.stackObject?.controllerSeatId, condition.controlsCreaturesSharingType,
      deriveCardCharacteristics, getCreatureTypes, hasEveryCreatureType,
    )
  }
  if (condition.attackedYouLastTurn !== undefined) {
    const seat = resolvePlayer(ctx, condition.attackedYouLastTurn)
    return Boolean(seat && didSeatAttackSeatLastTurn(ctx.seats, seat.id, ctx.stackObject?.controllerSeatId))
  }
  if (condition.opponentHasMoreLifeThanAnotherOpponent !== undefined) {
    const target = resolvePlayer(ctx, condition.opponentHasMoreLifeThanAnotherOpponent)
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    if (!target || target.id === controllerSeatId) return false
    return (ctx.seats ?? []).some((other) => other.id !== controllerSeatId && other.id !== target.id
      && other.resumeToken && !other.isEliminated && (target.lifeTotal ?? 0) > (other.lifeTotal ?? 0))
  }
  if (condition.attackerHasAnotherUnattackedOpponent !== undefined) {
    const attacker = resolvePlayer(ctx, condition.attackerHasAnotherUnattackedOpponent)
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    if (!attacker) return false
    const attackedSeats = new Set((ctx.turnState?.attackers ?? ctx.turnState?.combat?.attackers ?? [])
      .filter((a) => !a.defenderCardId && !a.targetPlaneswalkerCardId && !a.targetBattleCardId)
      .map((a) => a.defenderSeatId))
    return (ctx.seats ?? []).some((other) => other.id !== attacker.id && other.id !== controllerSeatId
      && other.resumeToken && !other.isEliminated && !attackedSeats.has(other.id))
  }
  if (condition.noOtherCreatureAttackingPlayer !== undefined) {
    const player = resolvePlayer(ctx, condition.noOtherCreatureAttackingPlayer.player)
    const bound = ctx.bindings?.[condition.noOtherCreatureAttackingPlayer.attackerBinding]
    const attackerId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    if (!player || typeof attackerId !== 'string') return false
    const attackingThatPlayer = (ctx.turnState?.attackers ?? ctx.turnState?.combat?.attackers ?? []).filter((a) =>
      a.defenderSeatId === player.id && !a.defenderCardId && !a.targetPlaneswalkerCardId && !a.targetBattleCardId)
    return attackingThatPlayer.some((a) => a.cardId === attackerId)
      && !attackingThatPlayer.some((a) => a.cardId !== attackerId)
  }
  if (condition.wasForcedToAttackThisCombat !== undefined) {
    const bound = ctx.bindings?.[condition.wasForcedToAttackThisCombat]
    const entry = Array.isArray(bound) ? bound[0] : bound
    if (!entry?.cardId) return false
    const live = findBattlefieldCard(ctx.seats, entry.cardId)
    const exits = live?.card?.battlefieldExits ?? entry.exits ?? 0
    return wasCreatureForcedToAttackThisCombat(ctx.turnState, entry.cardId, exits)
  }
  if (condition.chosen !== undefined) return ctx.bindings?.[condition.chosen]?.value === condition.value
  if (condition.handHasCardNamed) {
    const name = ctx.bindings?.[condition.handHasCardNamed.nameFrom]?.value
    const seat = resolvePlayer(ctx, condition.handHasCardNamed.player)
    return typeof name === 'string' && (seat?.handCards ?? []).some((card) =>
      card.name?.toLocaleLowerCase('en') === name.toLocaleLowerCase('en'))
  }
  if (condition.libraryTopNamed) {
    const name = ctx.bindings?.[condition.libraryTopNamed.nameFrom]?.value
    const top = resolvePlayer(ctx, condition.libraryTopNamed.player)?.mainDeck?.at(-1)
    return typeof name === 'string' && typeof top?.name === 'string'
      && top.name.toLocaleLowerCase('en') === name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
  }
  if (condition.libraryTopMatches) {
    const seat = resolvePlayer(ctx, condition.libraryTopMatches.player)
    const top = Array.isArray(seat?.mainDeck) ? seat.mainDeck.at(-1) : undefined
    return top !== undefined && matchesObject(ctx, top, seat, condition.libraryTopMatches.where)
  }
  if (condition.libraryTopIsCard) {
    const seat = resolvePlayer(ctx, condition.libraryTopIsCard.player)
    const top = Array.isArray(seat?.mainDeck) ? seat.mainDeck.at(-1) : undefined
    const bound = ctx.bindings?.[condition.libraryTopIsCard.cardFrom]
    const cardId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    return typeof cardId === 'string' && top?.id === cardId
  }
  if (condition.cardNamed) {
    const name = ctx.bindings?.[condition.cardNamed.nameFrom]?.value
    // `card`, or the card bound to `cardFrom`.
    const bound = condition.cardNamed.cardFrom === undefined ? undefined : ctx.bindings?.[condition.cardNamed.cardFrom]
    const cardId = condition.cardNamed.card ?? (Array.isArray(bound) ? bound[0] : bound)?.cardId
    const card = ctx.seats.flatMap((seat) => [...(seat.handCards ?? []), ...(seat.mainDeck ?? []),
      ...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])])
      .find((entry) => entry.id === cardId)
    return typeof name === 'string' && typeof card?.name === 'string'
      && card.name.toLocaleLowerCase('en') === name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
  }
  if (condition.boundCardsShareCardType !== undefined) {
    const bound = ctx.bindings?.[condition.boundCardsShareCardType]
    const entries = Array.isArray(bound) ? bound : bound ? [bound] : []
    const SHAREABLE_CARD_TYPES = new Set(['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker', 'kindred'])
    const seen = new Set()
    for (const entry of entries) {
      const cardId = entry?.cardId
      if (typeof cardId !== 'string') continue
      let card = null
      for (const seat of ctx.seats) {
        for (const field of Object.values(CARD_ZONE_FIELDS)) {
          const found = (seat[field] ?? []).find((item) => item.id === cardId)
          if (found) { card = found; break }
        }
        if (card) break
      }
      const head = String(card?.type_line ?? lastKnownInformation(ctx, cardId)?.characteristics?.typeLine ?? '')
        .split(/\s+[—-]/, 1)[0]
      for (const word of head.split(/\s+/).map((w) => w.toLowerCase())) {
        if (!SHAREABLE_CARD_TYPES.has(word)) continue
        if (seen.has(word)) return true
        seen.add(word)
      }
    }
    return false
  }
  if (condition.bound !== undefined) {
    const value = ctx.bindings?.[condition.bound]
    return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null
  }
  if (condition.playerAttacked) {
    const attacker = resolvePlayer(ctx, condition.playerAttacked.attacker)
    const defender = resolvePlayer(ctx, condition.playerAttacked.defender)
    const rec = ctx.turnState.attackedOpponentsThisTurn
    return Boolean(attacker && defender && rec?.turnNumber === ctx.turnState.turnNumber
      && Array.isArray(rec.bySeat?.[attacker.id]) && rec.bySeat[attacker.id].includes(defender.id))
  }
  if (condition.completedDungeonNamed !== undefined) {
    return hasCompletedDungeonNamed(ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId), condition.completedDungeonNamed)
  }
  if (condition.fact) {
    const seatId = ctx.stackObject.controllerSeatId
    if (condition.fact === 'hasInitiative') return ctx.turnState.initiativeSeatId === seatId
    if (condition.fact === 'isExtraTurn') return ctx.turnState.isExtraTurn === true
    if (condition.fact === 'callToArmsColorNotStrictlyMostCommon') {
      const src = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
      if (!src || typeof src.chosenColor !== 'string' || !Number.isSafeInteger(src.chosenPlayerSeatId)) return false
      return !isChosenColorStrictlyMostCommon(ctx.seats, ctx.turnState, src.chosenPlayerSeatId, src.chosenColor, deriveCardCharacteristics)
    }
    if (condition.fact === 'attackedByPlayerLastTurn') {
      return ctx.seats.some((s) => s.id !== seatId && !s.isEliminated && didSeatAttackSeatLastTurn(ctx.seats, s.id, seatId))
        || didAnyPlayerAttackSeatDuringTheirLastTurn(ctx.turnState, seatId)
    }
    if (condition.fact === 'noncreatureDestroyedByOpponentThisTurn') {
      return wasNoncreatureDestroyedByOpponentThisTurn(ctx.turnState, seatId)
    }
    if (condition.fact === 'opponentCastThreeOrMoreSpellsThisTurn') {
      const counts = new Map()
      for (const entry of ctx.turnState?.spellsCastThisTurn ?? []) {
        if (entry.seatId !== seatId && Number.isSafeInteger(entry.seatId)) {
          counts.set(entry.seatId, (counts.get(entry.seatId) ?? 0) + 1)
        }
      }
      return [...counts.values()].some((c) => c >= 3)
    }
    if (condition.fact === 'opponentCreatureOrPlaneswalkerDealtExcessDamageThisTurn') {
      return opponentCreatureOrPlaneswalkerDealtExcessDamageThisTurn(ctx.turnState, seatId)
    }
    if (condition.fact === 'opponentCastBlueOrBlackThisTurn') {
      return opponentCastSpellOfColorsThisTurn(ctx.seats, ctx.turnState, seatId, ['U', 'B'])
    }
    if (condition.fact === 'playedLandOrCastSpellNotFromHandThisTurn') {
      return hasLandPlayedNotFromHandOrSpellNotFromHandThisTurn(ctx.turnState, seatId)
    }
    if (condition.fact === 'carpetNotAddedManaThisTurn') {
      const src = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)
      return !hasCarpetManaAddedThisTurn(ctx.turnState, ctx.stackObject?.sourceCardId, src?.card?.battlefieldExits ?? 0)
    }
    if (condition.fact === 'attackedThisTurn') {
      return (ctx.turnState.attackedCreatureEntriesThisTurn ?? []).some((e) => e?.seatId === seatId)
        || (ctx.turnState.attackedOpponentsThisTurn?.turnNumber === ctx.turnState.turnNumber
          && Array.isArray(ctx.turnState.attackedOpponentsThisTurn?.bySeat?.[seatId])
          && ctx.turnState.attackedOpponentsThisTurn.bySeat[seatId].length > 0)
    }
    if (condition.fact === 'sourceNotSpiritLki') {
      const srcId = ctx.stackObject?.sourceCardId
      const lki = typeof srcId === 'string'
        ? (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === srcId) : null
      const tl = String(lki?.characteristics?.typeLine ?? lki?.card?.type_line ?? ctx.stackObject?.cardSnapshot?.type_line ?? '')
      const kw = lki?.characteristics?.keywords ?? lki?.card?.keywords ?? []
      return !/\bSpirit\b/i.test(tl) && !kw.some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
    }
    if (condition.fact === 'eventDiedWasExploitedBySource') {
      const died = ctx.bindings?.diedCreature
      const diedId = Array.isArray(died) ? died[0]?.cardId : died?.cardId
      const src = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)
      return typeof diedId === 'string' && wasExploitedBySourceThisTurn(ctx.turnState, diedId, ctx.stackObject?.sourceCardId, src?.card?.battlefieldExits ?? 0)
    }
    if (condition.fact === 'eventLostPlayerAttackedByYourAssassinThisTurn') {
      const lost = ctx.bindings?.lostPlayer
      const lostSeatId = Array.isArray(lost) ? lost[0]?.seatId : lost?.seatId
      return Number.isSafeInteger(lostSeatId) && wasAttackedByAssassinThisTurn(ctx.turnState, lostSeatId, seatId)
    }
    if (condition.fact === 'opponentsControlNoCreatures') {
      return (ctx.seats ?? []).every((s) => s.id === seatId || s.isEliminated
        || !(s.battlefieldCards ?? []).some((p) =>
          isCreature(p, deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))))
    }
    if (condition.fact === 'hadAnotherCreatureEnterLastTurn') {
      const src = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)
      return hadAnotherCreatureEnterLastTurn(ctx.turnState, seatId, ctx.stackObject?.sourceCardId, src?.card?.battlefieldExits ?? 0)
    }
    if (condition.fact === 'castOrActivatedFromGraveyardThisTurn') {
      return hasCastOrActivatedFromGraveyardThisTurn(ctx.turnState, seatId)
    }
    if (condition.fact === 'noPermanentsLeftBattlefieldThisTurn') {
      return !didAnyPermanentLeaveBattlefieldThisTurn(ctx.turnState)
    }
    if (condition.fact === 'noCreaturesOnBattlefield') {
      return !(ctx.seats ?? []).some((s) => !s.isEliminated && (s.battlefieldCards ?? []).some((p) =>
        isCreature(p, deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))))
    }
    if (condition.fact === 'sourceExiledWithScreamCounter') {
      const srcId = ctx.stackObject?.sourceCardId
      if (typeof srcId !== 'string') return false
      for (const s of ctx.seats ?? []) {
        const hit = (s.exileCards ?? []).find((c) => c.id === srcId)
        if (hit) return (Number(hit.counters?.scream ?? hit.otherCounters?.scream ?? 0)) > 0
      }
      return false
    }
    if (condition.fact === 'enduringStory') return ctx.seats.find((seat) => seat.id === seatId)?.hasEnduringStory === true
    if (condition.fact === 'isMonarch') return Number.isSafeInteger(seatId) && ctx.turnState.monarchSeatId === seatId
    if (condition.fact === 'wereMonarchAsTurnBegan') return Number.isSafeInteger(seatId) && monarchAsTurnBegan(ctx.turnState) === seatId
    if (condition.fact === 'thereIsAMonarch') {
      return Number.isSafeInteger(ctx.turnState.monarchSeatId)
        && ctx.seats.some((seat) => seat.id === ctx.turnState.monarchSeatId && !seat.isEliminated)
    }
    if (condition.fact === 'noCreatureAttackedThisTurn') return (ctx.turnState.attackedCreatureEntriesThisTurn ?? []).length === 0
    if (condition.fact === 'notDealtCombatDamageSinceLastTurn') {
      const set = ctx.turnState?.[Symbol.for('mtg.p62b.combatDamageSinceLastTurn')]
      return !(set instanceof Set && set.has(seatId))
    }
    if (condition.fact === 'loyaltyAbilityActivatedThisTurn') {
      return Number.isSafeInteger(seatId) && ctx.turnState?.loyaltyAbilityActivatedTurnNumbersBySeatId?.[seatId] === ctx.turnState?.turnNumber
    }
    if (condition.fact === 'firstCombatPhase') return ctx.turnState.combatPhaseNumber === 1
    if (condition.fact === 'firstUpkeepOfTurn') return ctx.turnState.step === 'upkeep' && stepsBeganThisTurn(ctx.turnState, 'upkeep') <= 1
    if (condition.fact === 'firstUpkeepOfGame') return (ctx.turnState.turnNumber ?? 1) === 1 && ctx.turnState.step === 'upkeep' && stepsBeganThisTurn(ctx.turnState, 'upkeep') <= 1
    if (condition.fact === 'firstEndStepOfTurn') return ctx.turnState.step === 'endStep' && stepsBeganThisTurn(ctx.turnState, 'endStep') <= 1
    if (condition.fact === 'facedDilemmaThisTurn') return Number.isSafeInteger(seatId) && dilemmasFacedThisTurn(ctx.turnState, seatId) >= 1
    if (condition.fact === 'thisSpellIsFirstCastThisGame') {
      return Number.isSafeInteger(seatId) && isFirstSpellCastThisGame(ctx.turnState, seatId, ctx.stackObject?.id)
    }
    if (condition.fact === 'duringCombat') {
      return ['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(ctx.turnState.step)
    }
    if (condition.fact === 'yourMainPhase') {
      return Number.isSafeInteger(seatId) && ctx.turnState.activeSeatId === seatId && ['precombatMain', 'postcombatMain'].includes(ctx.turnState.step)
    }
    if (condition.fact === 'anyAttackedPlayerIsPoisoned') {
      return (ctx.turnState?.attackers ?? []).some((attack) => {
        if (attack.defenderCardId) return false
        const defender = (ctx.seats ?? []).find((s) => s.id === attack.defenderSeatId)
        return Number(defender?.poisonCounters ?? 0) > 0
      })
    }
    if (condition.fact === 'afterCombat') {
      return ctx.turnState?.step === 'postcombatMain'
        || ctx.turnState?.step === 'end'
        || ctx.turnState?.step === 'cleanup'
        || ctx.turnState?.combatOccurredThisTurn === true
    }
    if (condition.fact === 'sourceInCommandZone' || condition.fact === 'sourceInCommandZoneOrOnBattlefield') {
      const sourceId = ctx.stackObject?.sourceCardId
      const inCommand = typeof sourceId === 'string' && ctx.seats.some((seat) => seat.commanderCard?.id === sourceId || seat.partnerCommanderCard?.id === sourceId)
      return inCommand || (condition.fact === 'sourceInCommandZoneOrOnBattlefield'
        && ctx.seats.some((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === sourceId)))
    }
    if (condition.fact === 'mainPhase') {
      return ['precombatMain', 'postcombatMain'].includes(ctx.turnState.step)
    }
    if (condition.fact === 'voidThisTurn') return ctx.turnState.nonlandPermanentLeftBattlefieldThisTurn === true || ctx.turnState.spellWarpedThisTurn === true
    if (condition.fact === 'yourTurn') return Number.isSafeInteger(seatId) && ctx.turnState.activeSeatId === seatId
    if (condition.fact === 'teamworkPaid') return ctx.stackObject.cardSnapshot?.teamworkPaid === true
    if (condition.fact === 'librarySearchProhibited') return isLibrarySearchProhibited(ctx.seats, ctx.turnState, ctx.stackObject?.controllerSeatId)
    if (condition.fact === 'canPlayLand') {
      const controllerId = ctx.stackObject?.controllerSeatId
      return Number.isSafeInteger(controllerId) && ctx.turnState?.activeSeatId === controllerId
        && !hasPlayerEffect(ctx.turnState, 'cantPlayLands', controllerId)
        && !getPlayerStatics(ctx.seats, ctx.turnState, controllerId).cantPlayLands
        && !hasUsedAllLandPlays(ctx.turnState, ctx.seats, controllerId)
    }
    if (condition.fact === 'hasCityBlessing') {
      return ctx.seats.find((seat) => seat.id === seatId)?.hasCityBlessing === true
    }
    if (condition.fact === 'noSubgamesPlayedThisMatch') {
      return (ctx.turnState?.subgamesPlayedThisMatch ?? 0) === 0
    }
    if (condition.fact === 'threeNonlandsShareStartingLetter') {
      const counts = new Map()
      for (const s of ctx.seats ?? []) {
        if (s.isEliminated) continue
        for (const perm of s.battlefieldCards ?? []) {
          const ch = deriveCardCharacteristics(perm, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
          if (/\bLand\b/i.test(ch?.typeLine ?? perm?.type_line ?? '')) continue
          const first = String(ch?.name ?? perm?.name ?? '').trim().toLocaleLowerCase('en')[0]
          if (first && first >= 'a' && first <= 'z') {
            const next = (counts.get(first) ?? 0) + 1
            if (next >= 3) return true
            counts.set(first, next)
          }
        }
      }
      return false
    }
    if (condition.fact === 'atLeastThreePlayersInGame') {
      return (ctx.seats ?? []).filter((s) => !s.isEliminated).length >= 3
    }
    if (condition.fact === 'controlsAllAlphabetLetters') {
      const seat = ctx.seats.find((s) => s.id === seatId)
      const letters = new Set()
      for (const perm of seat?.battlefieldCards ?? []) {
        for (const ch of String(perm?.name ?? '').toLocaleLowerCase('en')) {
          if (ch >= 'a' && ch <= 'z') letters.add(ch)
        }
      }
      return letters.size >= 26
    }
    if (condition.fact === 'begunExtraTurnThisGame') {
      const begun = ctx.turnState?.[Symbol.for('mtg.extraTurnsBegunSeatIds')]
      return Number.isSafeInteger(seatId) && Array.isArray(begun) && begun.includes(seatId)
    }
    if (condition.fact === 'opponentDealtNoncombatDamageThisTurn') {
      const rec = ctx.turnState.noncombatDamagedSeatsThisTurn
      return rec?.turnNumber === ctx.turnState.turnNumber
        && (rec.seatIds ?? []).some((damagedId) => Number.isSafeInteger(damagedId) && damagedId !== seatId)
    }
    if (condition.fact === 'playedCardFromExileThisTurn') {
      const rec = ctx.turnState.playedFromExileThisTurn
      return rec?.turnNumber === ctx.turnState.turnNumber && (rec.seatIds ?? []).includes(seatId)
    }
    if (condition.fact === 'scriedOrSurveilledThisTurn') {
      return Number.isSafeInteger(seatId)
        && ctx.turnState.scriedOrSurveilledTurnBySeatId?.[seatId] === ctx.turnState.turnNumber
    }
    if (condition.fact === 'surveilledThisTurn') {
      return didSeatSurveilThisTurn(ctx.turnState, seatId)
    }
    if (condition.fact === 'putCounterOnSourceThisTurn') {
      const srcId = ctx.stackObject?.sourceCardId
      const srcLive = typeof srcId === 'string' ? findBattlefieldCard(ctx.seats, srcId) : null
      const exits = srcLive?.card?.battlefieldExits ?? ctx.stackObject?.cardSnapshot?.battlefieldExits ?? 0
      return didSeatPutCounterOnPermanentThisTurn(ctx.turnState, seatId, srcId, exits)
    }
    if (condition.fact === 'permanentLeftBattlefieldThisTurn') {
      return Number.isSafeInteger(seatId)
        && ctx.turnState.permanentLeftBattlefieldTurnBySeatId?.[seatId] === ctx.turnState.turnNumber
    }
    if (condition.fact === 'committedCrimeThisTurn') {
      return Number.isSafeInteger(seatId)
        && ctx.turnState.crimeCommittedTurnBySeatId?.[seatId] === ctx.turnState.turnNumber
    }
    if (condition.fact === 'youLostLifeLastTurn' || condition.fact === 'opponentLostLifeLastTurn') {
      return Object.entries(ctx.turnState.lifeLostLastTurnBySeatId ?? {}).some(([lostSeatId, amount]) => amount > 0
        && (condition.fact === 'youLostLifeLastTurn' ? Number(lostSeatId) === seatId : Number(lostSeatId) !== seatId))
    }
    if (condition.fact === 'completedDungeon') {
      return Number.isSafeInteger(seatId) && (ctx.turnState.completedDungeonSeatIds ?? []).includes(seatId)
    }
    if (condition.fact === 'cardLeftYourGraveyardThisTurn') {
      return Number.isSafeInteger(seatId) && ctx.turnState.cardLeftOwnGraveyardThisTurnBySeatId?.[seatId] === ctx.turnState.turnNumber
    }
    if (condition.fact === 'creatureCardPutIntoYourGraveyardThisTurn') {
      return Number.isSafeInteger(seatId) && ctx.turnState.creatureCardIntoGraveyardTurnBySeatId?.[seatId] === ctx.turnState.turnNumber
    }
    if (condition.fact === 'descendedThisTurn') {
      return Number.isSafeInteger(seatId) && ctx.turnState.descendedTurnBySeatId?.[seatId] === ctx.turnState.turnNumber
    }
    if (condition.fact === 'artifactEnteredThisTurn') {
      return (ctx.turnState.artifactsEnteredThisTurnBySeatId?.[seatId] ?? 0) > 0
    }
    if (condition.fact === 'sourceCastThisTurn') {
      const sourceId = ctx.stackObject?.sourceCardId
      const permanent = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === sourceId)
      return Boolean(permanent?.castManaSpent) && permanent.castManaSpent.exits === (permanent.battlefieldExits ?? 0)
        && (ctx.turnState.spellsCastThisTurn ?? []).some((entry) => entry.cardId === sourceId)
    }
    if (condition.fact === 'landPlayedThisTurn') {
      return (ctx.turnState.landPlayedSeatIdsThisTurn ?? []).includes(seatId)
    }
    if (condition.fact === 'castCheckMet') {
      // RV45: a copy of the spell wasn't cast, so nothing was true "as you cast this spell" (707.10).
      if (ctx.stackObject?.kind === 'spell' && ctx.stackObject.spellCopy === true) return false
      if (ctx.stackObject?.cardSnapshot?.castCheckMet === true) return true
      // A14: a permanent the spell became (`castCheckMet`: the battlefield exits it entered with; a later object doesn't have it).
      const stamped = (card) => Number.isSafeInteger(card?.castCheckMet) && card.castCheckMet === (card.battlefieldExits ?? 0)
      if (ctx.stackObject?.kind === 'spell') return false
      if (ctx.stackObject?.cardSnapshot) return stamped(ctx.stackObject.cardSnapshot)
      return stamped(ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === ctx.stackObject?.sourceCardId))
    }
    const handSize = ctx.turnState.handSizeAtTurnStartBySeatId?.[seatId]
    return condition.fact === 'handEmptyAtTurnStart'
      ? handSize === 0
      : Number.isSafeInteger(handSize) && handSize > 0
  }
  if (condition.sourceInGraveyard === true) return sourceInGraveyard(ctx)
  if (condition.startedTurnUntapped === true) {
    const source = findBattlefieldCard(ctx.seats ?? [], ctx.stackObject?.sourceCardId)?.card
    return didStartTurnUntapped(source, ctx.turnState)
  }
  if (condition.sourceDealtCombatDamageToPlayerThisTurn === true) {
    return cardDealtDamageThisTurn(ctx.turnState, ctx.stackObject?.sourceCardId, { combatOnly: true, toPlayer: true })
  }
  if (Number.isSafeInteger(condition.anySourceYouControlledDealtAtLeast)) {
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const totals = new Map()
    for (const entry of getDamageEventsThisTurn(ctx.turnState)) {
      if (entry.sourceControllerSeatId !== controllerSeatId) continue
      const key = entry.sourceCardId ?? `anon:${entry.sourceName}`
      const next = (totals.get(key) ?? 0) + entry.amount
      if (next >= condition.anySourceYouControlledDealtAtLeast) return true
      totals.set(key, next)
    }
    return false
  }
  if (condition.cardInExile !== undefined) return isBoundCardInExile(ctx, condition.cardInExile)
  if (condition.uniqueCreatureName !== undefined) {
    const bound = ctx.bindings?.[condition.uniqueCreatureName.cardFrom]
    const cardId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    if (typeof cardId !== 'string') return false
    const found = findBattlefieldCard(ctx.seats ?? [], cardId)
    if (!found || found.seat.id !== ctx.stackObject?.controllerSeatId || found.card.isToken === true) return false
    return creatureHasUniqueNameOnFieldAndGraveyard(ctx.seats, ctx.turnState, found.seat, found.card, deriveCardCharacteristics)
  }
  if (condition.not) return !evaluateCondition(ctx, condition.not)
  if (condition.all) return condition.all.every((entry) => evaluateCondition(ctx, entry))
  if (condition.any) return condition.any.some((entry) => evaluateCondition(ctx, entry))
  throw new Error('Unsupported condition.')
}
