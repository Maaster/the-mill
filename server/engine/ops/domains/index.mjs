// Comprehensive Rules domain effect operations aggregated for server/engine/ops/index.mjs.

import { ABILITIES_GRANTS_TEXT_OPS } from './abilities-grants-text-ops.mjs'
import { CHOICES_GROUP_AND_TRIBAL_OPS } from './choices-group-and-tribal-ops.mjs'
import { CHOICES_NAMING_AND_SELECTION_OPS } from './choices-naming-and-selection-ops.mjs'
import { CHOICES_PILES_AND_DICE_OPS } from './choices-piles-and-dice-ops.mjs'
import { CHOICES_PILES_AND_FLIPS_OPS } from './choices-piles-and-flips-ops.mjs'
import { CHOICES_SECRET_AND_MODES_OPS } from './choices-secret-and-modes-ops.mjs'
import { CHOICES_VOTES_AND_TYPES_OPS } from './choices-votes-and-types-ops.mjs'
import { COMBAT_ATTACKERS_AND_GOAD_OPS } from './combat-attackers-and-goad-ops.mjs'
import { COMBAT_AURA_EQUIPMENT_ATTACH_OPS } from './combat-aura-equipment-attach-ops.mjs'
import { COMBAT_AURA_REATTACH_AND_ANIMATE_OPS } from './combat-aura-reattach-and-animate-ops.mjs'
import { COMBAT_AURA_RETURN_OPS } from './combat-aura-return-ops.mjs'
import { COMBAT_BLOCKERS_AND_SECTORS_OPS } from './combat-blockers-and-sectors-ops.mjs'
import { COMBAT_DAMAGE_PREVENTION_AND_FIGHT_OPS } from './combat-damage-prevention-and-fight-ops.mjs'
import { COMBAT_DAMAGE_TRIGGERS_AND_END_OPS } from './combat-damage-triggers-and-end-ops.mjs'
import { COPIES_PERMANENT_AND_TOKEN_OPS } from './copies-permanent-and-token-ops.mjs'
import { COPIES_SPELL_AND_CAST_OPS } from './copies-spell-and-cast-ops.mjs'
import { COPIES_TRIGGER_AND_EXILE_OPS } from './copies-trigger-and-exile-ops.mjs'
import { COUNTERS_MOVE_AND_LKI_OPS } from './counters-move-and-lki-ops.mjs'
import { COUNTERS_PROLIFERATE_AND_ENERGY_OPS } from './counters-proliferate-and-energy-ops.mjs'
import { COUNTERS_SUSPEND_AND_ENTRY_OPS } from './counters-suspend-and-entry-ops.mjs'
import { LAYERS_BINDINGS_AND_REVEAL_OPS } from './layers-bindings-and-reveal-ops.mjs'
import { LAYERS_PLAYER_AND_TYPE_OPS } from './layers-player-and-type-ops.mjs'
import { LAYERS_PT_AND_ROTATION_OPS } from './layers-pt-and-rotation-ops.mjs'
import { LIBRARY_DOOMSDAY_AND_SPLIT_OPS } from './library-doomsday-and-split-ops.mjs'
import { LIBRARY_DRAW_AND_TOP_OPS } from './library-draw-and-top-ops.mjs'
import { LIBRARY_MILL_AND_IMPULSE_OPS } from './library-mill-and-impulse-ops.mjs'
import { LIBRARY_SCRY_SURVEIL_OPS } from './library-scry-surveil-ops.mjs'
import { LIBRARY_SEARCH_AND_DIG_OPS } from './library-search-and-dig-ops.mjs'
import { LIBRARY_TOP_CAST_AND_PACT_OPS } from './library-top-cast-and-pact-ops.mjs'
import { LIBRARY_TUTOR_AND_ULTIMATUM_OPS } from './library-tutor-and-ultimatum-ops.mjs'
import { MANA_COSTS_AND_METALWORKER_OPS } from './mana-costs-and-metalworker-ops.mjs'
import { MANA_PRODUCTION_AND_RULES_OPS } from './mana-production-and-rules-ops.mjs'
import { MONARCH_DUNGEON_RING_OPS } from './monarch-dungeon-ring-ops.mjs'
import { PLANESWALKERS_COMMANDERS_AND_LOYALTY_OPS } from './planeswalkers-commanders-and-loyalty-ops.mjs'
import { PLANESWALKERS_EMBLEMS_AND_SAGAS_OPS } from './planeswalkers-emblems-and-sagas-ops.mjs'
import { PLAYERS_LIFE_TURN_OPS } from './players-life-turn-ops.mjs'
import { REPLACEMENTS_DELAYED_OPS } from './replacements-delayed-ops.mjs'
import { SHIELDS_PREVENTION_REGEN_OPS } from './shields-prevention-regen-ops.mjs'
import { SPELLS_COST_AND_TEXT_CHANGE_OPS } from './spells-cost-and-text-change-ops.mjs'
import { SPELLS_FREE_CAST_AND_GRAVEYARD_OPS } from './spells-free-cast-and-graveyard-ops.mjs'
import { STACK_COUNTER_REDIRECT_OPS } from './stack-counter-redirect-ops.mjs'
import { TOKENS_COPY_AND_CASCADE_OPS } from './tokens-copy-and-cascade-ops.mjs'
import { TOKENS_SPECIALIZED_AND_AUCTION_OPS } from './tokens-specialized-and-auction-ops.mjs'
import { TRIGGERS_COMBAT_AND_UPKEEP_OPS } from './triggers-combat-and-upkeep-ops.mjs'
import { TRIGGERS_DELAY_OPS } from './triggers-delay-ops.mjs'
import { TRIGGERS_STACK_AND_REFLEXIVE_OPS } from './triggers-stack-and-reflexive-ops.mjs'
import { ZONES_BATTLEFIELD_CHOICES_AND_COMMAND_OPS } from './zones-battlefield-choices-and-command-ops.mjs'
import { ZONES_BATTLEFIELD_UPKEEP_AND_EXPLOIT_OPS } from './zones-battlefield-upkeep-and-exploit-ops.mjs'
import { ZONES_BATTLEFIELD_WARP_OPS } from './zones-battlefield-warp-ops.mjs'
import { ZONES_BOUNCE_BLINK_OPS } from './zones-bounce-blink-ops.mjs'
import { ZONES_CONTROL_OWNERSHIP_OPS } from './zones-control-ownership-ops.mjs'
import { ZONES_EXILE_LINKED_AND_RETURN_OPS } from './zones-exile-linked-and-return-ops.mjs'
import { ZONES_EXILE_RECOVERY_AND_RESTART_OPS } from './zones-exile-recovery-and-restart-ops.mjs'
import { ZONES_GRAVEYARD_OPS } from './zones-graveyard-ops.mjs'

export const DOMAIN_OPS = [
  ...ABILITIES_GRANTS_TEXT_OPS,
  ...CHOICES_GROUP_AND_TRIBAL_OPS,
  ...CHOICES_NAMING_AND_SELECTION_OPS,
  ...CHOICES_PILES_AND_DICE_OPS,
  ...CHOICES_PILES_AND_FLIPS_OPS,
  ...CHOICES_SECRET_AND_MODES_OPS,
  ...CHOICES_VOTES_AND_TYPES_OPS,
  ...COMBAT_ATTACKERS_AND_GOAD_OPS,
  ...COMBAT_AURA_EQUIPMENT_ATTACH_OPS,
  ...COMBAT_AURA_REATTACH_AND_ANIMATE_OPS,
  ...COMBAT_AURA_RETURN_OPS,
  ...COMBAT_BLOCKERS_AND_SECTORS_OPS,
  ...COMBAT_DAMAGE_PREVENTION_AND_FIGHT_OPS,
  ...COMBAT_DAMAGE_TRIGGERS_AND_END_OPS,
  ...COPIES_PERMANENT_AND_TOKEN_OPS,
  ...COPIES_SPELL_AND_CAST_OPS,
  ...COPIES_TRIGGER_AND_EXILE_OPS,
  ...COUNTERS_MOVE_AND_LKI_OPS,
  ...COUNTERS_PROLIFERATE_AND_ENERGY_OPS,
  ...COUNTERS_SUSPEND_AND_ENTRY_OPS,
  ...LAYERS_BINDINGS_AND_REVEAL_OPS,
  ...LAYERS_PLAYER_AND_TYPE_OPS,
  ...LAYERS_PT_AND_ROTATION_OPS,
  ...LIBRARY_DOOMSDAY_AND_SPLIT_OPS,
  ...LIBRARY_DRAW_AND_TOP_OPS,
  ...LIBRARY_MILL_AND_IMPULSE_OPS,
  ...LIBRARY_SCRY_SURVEIL_OPS,
  ...LIBRARY_SEARCH_AND_DIG_OPS,
  ...LIBRARY_TOP_CAST_AND_PACT_OPS,
  ...LIBRARY_TUTOR_AND_ULTIMATUM_OPS,
  ...MANA_COSTS_AND_METALWORKER_OPS,
  ...MANA_PRODUCTION_AND_RULES_OPS,
  ...MONARCH_DUNGEON_RING_OPS,
  ...PLANESWALKERS_COMMANDERS_AND_LOYALTY_OPS,
  ...PLANESWALKERS_EMBLEMS_AND_SAGAS_OPS,
  ...PLAYERS_LIFE_TURN_OPS,
  ...REPLACEMENTS_DELAYED_OPS,
  ...SHIELDS_PREVENTION_REGEN_OPS,
  ...SPELLS_COST_AND_TEXT_CHANGE_OPS,
  ...SPELLS_FREE_CAST_AND_GRAVEYARD_OPS,
  ...STACK_COUNTER_REDIRECT_OPS,
  ...TOKENS_COPY_AND_CASCADE_OPS,
  ...TOKENS_SPECIALIZED_AND_AUCTION_OPS,
  ...TRIGGERS_COMBAT_AND_UPKEEP_OPS,
  ...TRIGGERS_DELAY_OPS,
  ...TRIGGERS_STACK_AND_REFLEXIVE_OPS,
  ...ZONES_BATTLEFIELD_CHOICES_AND_COMMAND_OPS,
  ...ZONES_BATTLEFIELD_UPKEEP_AND_EXPLOIT_OPS,
  ...ZONES_BATTLEFIELD_WARP_OPS,
  ...ZONES_BOUNCE_BLINK_OPS,
  ...ZONES_CONTROL_OWNERSHIP_OPS,
  ...ZONES_EXILE_LINKED_AND_RETURN_OPS,
  ...ZONES_EXILE_RECOVERY_AND_RESTART_OPS,
  ...ZONES_GRAVEYARD_OPS,
]
