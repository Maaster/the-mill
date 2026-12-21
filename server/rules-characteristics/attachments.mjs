import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import {
  allowAdditionalBlock,
  findBattlefieldCard,
  getSeatCommanders,
  hasCreatureSubtype,
  isCreature,
  isSeatCommanderCard,
} from './shared.mjs'

export function applyAttachedModifiers(ctx, { ptOnly = false } = {}) {
  const {
    card,
    continuousEffects,
    seats,
    turnState,
    options,
    derived,
    cardController,
    deriveCardCharacteristics,
    getPartyMemberCount,
  } = ctx
  const indexedAttachments = ctx.battlefieldIndex
    ? (ctx.battlefieldIndex.attachmentsByTargetId.get(card.id) ?? [])
    : null
  const attachmentEntries = indexedAttachments ?? seats.flatMap((equipmentSeat) =>
    (equipmentSeat.battlefieldCards ?? [])
      .filter((equipment) => equipment.attachedToCardId === card.id)
      .map((equipment) => ({ seat: equipmentSeat, card: equipment })))
  for (const { seat: equipmentSeat, card: equipment } of attachmentEntries) {
      if (!ptOnly) {
        if (Number.isSafeInteger(equipment.attachedBasePower)) {
          derived.power = equipment.attachedBasePower
        }
        if (Number.isSafeInteger(equipment.attachedBaseToughness)) {
          derived.toughness = equipment.attachedBaseToughness
        }
        if (equipment.attachedBasePowerFromControllerLifeTotal === true
          && Number.isSafeInteger(equipmentSeat.lifeTotal)) {
          derived.power = equipmentSeat.lifeTotal
        }
        if (equipment.attachedBaseToughnessFromControllerLifeTotal === true
          && Number.isSafeInteger(equipmentSeat.lifeTotal)) {
          derived.toughness = equipmentSeat.lifeTotal
        }
        if (typeof equipment.chosenCreatureName === 'string') {
          derived.name = equipment.chosenCreatureName
        }
        if (typeof equipment.chosenCreatureType === 'string') {
          const [cardTypes] = derived.typeLine.split(/\s+[—-]\s+/, 2)
          derived.typeLine = `${cardTypes} — ${equipment.chosenCreatureType}`
        }
        if (equipment.attachedBecomesCreature === true) {
          const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
          const types = cardTypes.split(/\s+/).filter((type) =>
            type.toLocaleLowerCase('en') !== 'planeswalker')
          if (!types.some((type) => type.toLocaleLowerCase('en') === 'creature')) {
            types.push('Creature')
          }
          derived.typeLine = `${types.join(' ')}${subtypeLine ? ` — ${subtypeLine}` : ''}`
          if (derived.power === null) derived.power = 0
          if (derived.toughness === null) derived.toughness = 0
        }
        if (equipment.attachedToLand === true
          && equipment.grantsAttachedLandIndestructible === true
          && /\bLand\b/i.test(derived.typeLine)
          && !derived.keywords.some((keyword) =>
            keyword.toLocaleLowerCase('en') === 'indestructible')) {
          derived.keywords.push('Indestructible')
        }
      }
      if (ptOnly) {
        if (derived.power !== null && Number.isSafeInteger(equipment.attachedPowerBonus)) {
          derived.power += equipment.attachedPowerBonus
        }
        if (derived.toughness !== null && Number.isSafeInteger(equipment.attachedToughnessBonus)) {
          derived.toughness += equipment.attachedToughnessBonus
        }
      }
      if (!ptOnly && equipment.attachedDoesNotUntapWhileAttached === true) {
        derived.doesNotUntap = true
      }
      if (!ptOnly && equipment.attachedProtectionFromCommanderColors === true) {
        const commanderIdentity = new Set(
          getSeatCommanders(equipmentSeat, seats)
            .flatMap((commander) => commander?.color_identity ?? [])
            .map((color) => String(color).toLocaleLowerCase('en')))
        const commanderColors = new Set([...commanderIdentity].flatMap((color) => ({
          w: 'white',
          white: 'white',
          u: 'blue',
          blue: 'blue',
          b: 'black',
          black: 'black',
          r: 'red',
          red: 'red',
          g: 'green',
          green: 'green',
        }[color] ?? [])))
        for (const color of ['white', 'blue', 'black', 'red', 'green']) {
          if (commanderColors.has(color)) continue
          const keyword = `Protection from ${color}`
          if (!derived.keywords.some((current) =>
            current.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
            derived.keywords.push(keyword)
          }
        }
      }
      if (!ptOnly && equipment.attachedCanBlockAdditional === true) allowAdditionalBlock(derived)
      const scaling = ptOnly ? equipment.attachedScaling : null
      if (scaling && typeof scaling === 'object' && options.skipDynamicPowerToughness !== true) {
        let scalingCount = 0
        if (scaling.per === 'charge-counter-on-source') {
          scalingCount = Number.isSafeInteger(equipment.chargeCounters) ? equipment.chargeCounters : 0
        } else if (scaling.per === 'all-counters-on-source') {
          scalingCount = getPermanentCounterTypes(equipment).reduce(
            (total, counterType) => total + getCounterAmount(equipment, counterType),
            0,
          )
        } else if (scaling.per === 'counter-on-source'
          && typeof scaling.counterType === 'string') {
          scalingCount = getCounterAmount(equipment, scaling.counterType)
        } else if (scaling.per === 'attached-creature-mana-value') {
          scalingCount = Number.isSafeInteger(card.cmc) && card.cmc > 0 ? card.cmc : 0
        } else if (scaling.per === 'linked-exiled-creature-power') {
          const linkedCreature = seats.flatMap((seat) => seat.exileCards ?? [])
            .findLast((candidate) => candidate.exiledWithCardId === equipment.id
              && isCreature(candidate, deriveCardCharacteristics(
                candidate,
                continuousEffects,
                seats,
                turnState,
                { skipDynamicPowerToughness: true },
              )))
          const linkedPower = linkedCreature
            ? deriveCardCharacteristics(
              linkedCreature,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).power
            : null
          scalingCount = Number.isSafeInteger(linkedPower) ? Math.max(0, linkedPower) : 0
        } else if (scaling.per === 'land-sharing-imprinted-name') {
          const imprintedName = equipment.imprintedCardName
          scalingCount = typeof imprintedName === 'string'
            ? equipmentSeat.battlefieldCards.filter((candidate) =>
              candidate.name === imprintedName
              && /\bLand\b/i.test(deriveCardCharacteristics(
                candidate,
                continuousEffects,
                seats,
                turnState,
                { skipDynamicPowerToughness: true },
              ).typeLine)).length
            : 0
        } else if (scaling.per === 'creature-card-in-all-graveyards') {
          scalingCount = seats.reduce((total, seat) =>
            total + (seat.graveyardCards ?? []).filter((candidate) =>
              /\bCreature\b/i.test((candidate.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]))
              .length, 0)
        } else if (scaling.per === 'greatest-commander-mana-value') {
          scalingCount = Math.max(0, ...getSeatCommanders(equipmentSeat, seats).map((commander) =>
            Number.isSafeInteger(commander?.cmc) ? commander.cmc : 0))
        } else if (scaling.per === 'all-counters-on-attached-permanent') {
          scalingCount = getPermanentCounterTypes(card).reduce(
            (total, counterType) => total + getCounterAmount(card, counterType),
            0,
          )
        } else if (scaling.per === 'artifact-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) =>
            /\bArtifact\b/i.test(deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine.split(/\s+[—-]\s+/, 1)[0])).length
        } else if (scaling.per === 'land-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) =>
            /\bLand\b/i.test(deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine.split(/\s+[—-]\s+/, 1)[0])).length
        } else if (scaling.per === 'forest-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) => {
            const typeLine = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine
            return /\bLand\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
              && /\bForest\b/i.test(typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
          }).length
        } else if (scaling.per === 'swamp-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) => {
            const typeLine = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine
            return /\bLand\b/i.test(typeLine)
              && /\bSwamp\b/i.test(typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
          }).length
        } else if (scaling.per === 'dwarf-equipment-vehicle-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) => {
            const typeLine = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine
            return /\b(?:Equipment|Vehicle)\b/i.test(typeLine)
              || hasCreatureSubtype(candidate, 'Dwarf')
          }).length
        } else if (scaling.per === 'opponent-you-have') {
          scalingCount = seats.filter((candidate) =>
            candidate.id !== equipmentSeat.id && !candidate.isEliminated).length
        } else if (scaling.per === 'equipped-creature-color') {
          scalingCount = new Set(derived.colors).size
        } else if (scaling.per === 'distinct-colors-among-permanents-you-control') {
          scalingCount = new Set(equipmentSeat.battlefieldCards.flatMap((candidate) =>
            deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).colors)).size
        } else if (scaling.per === 'creature-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) => {
            const characteristics = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            )
            return isCreature(candidate, characteristics)
          }).length
        } else if (scaling.per === 'party-you-control') {
          scalingCount = getPartyMemberCount(
            equipmentSeat.id,
            seats,
            continuousEffects,
            turnState,
          )
        } else if (scaling.per === 'creature-sharing-subtype') {
          const targetSubtypeLine = derived.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
          const targetSubtypes = new Set(targetSubtypeLine.split(/\s+/)
            .filter(Boolean)
            .map((subtype) => subtype.toLocaleLowerCase('en')))
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) => {
            if (candidate.id === card.id) return false
            const characteristics = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            )
            if (!isCreature(candidate, characteristics)) return false
            if (derived.allCreatureTypes === true || characteristics.allCreatureTypes === true) {
              return true
            }
            const subtypeLine = characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
            return subtypeLine.split(/\s+/).some((subtype) =>
              targetSubtypes.has(subtype.toLocaleLowerCase('en')))
          }).length
        } else if (scaling.per === 'creature-with-base-power-or-toughness-one-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) => {
            const characteristics = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            )
            if (!isCreature(candidate, characteristics)) return false
            const faceIndex = candidate.isTransformed === true
              ? 1
              : Number.isSafeInteger(candidate.specializeFaceIndex)
                ? candidate.specializeFaceIndex
                : 0
            const face = candidate.card_faces?.[faceIndex]
            const basePower = face?.power ?? candidate.power
            const baseToughness = face?.toughness ?? candidate.toughness
            return basePower === '1' || basePower === 1
              || baseToughness === '1' || baseToughness === 1
          }).length
        } else if (scaling.per === 'equipment-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) =>
            /\bEquipment\b/i.test(deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine)).length
        } else if (scaling.per === 'aura-or-equipment-attached-to-creature') {
          scalingCount = seats.flatMap((seat) => seat.battlefieldCards).filter((candidate) =>
            candidate.attachedToCardId === card.id
              && /\b(?:Aura|Equipment)\b/i.test(deriveCardCharacteristics(
                candidate,
                continuousEffects,
                seats,
                turnState,
                { skipDynamicPowerToughness: true },
              ).typeLine)).length
        } else if (scaling.per === 'artifact-or-enchantment-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) => {
            const typeLine = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine.split(/\s+[—-]\s+/, 1)[0]
            return /\b(?:Artifact|Enchantment)\b/i.test(typeLine)
          }).length
        } else if (scaling.per === 'cards-in-hand') {
          scalingCount = equipmentSeat.handCards?.length ?? 0
        } else if (scaling.per === 'gate-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) => {
            const typeLine = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine
            return /\bLand\b/i.test(typeLine)
              && /\bGate\b/i.test(typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
          }).length
        } else if (scaling.per === 'enchantment-you-control') {
          scalingCount = equipmentSeat.battlefieldCards.filter((candidate) =>
            /\bEnchantment\b/i.test(deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine.split(/\s+[—-]\s+/, 1)[0])).length
        } else if (scaling.per === 'basic-land-types-you-control') {
          scalingCount = new Set(equipmentSeat.battlefieldCards.flatMap((candidate) => {
            const typeLine = deriveCardCharacteristics(
              candidate,
              continuousEffects,
              seats,
              turnState,
              { skipDynamicPowerToughness: true },
            ).typeLine
            if (!/\bLand\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])) return []
            const subtypes = typeLine.split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/) ?? []
            return subtypes.filter((subtype) =>
              ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(subtype))
          })).size
        } else if (scaling.per === 'instant-or-sorcery-in-controller-graveyard') {
          scalingCount = (equipmentSeat.graveyardCards ?? []).filter((candidate) =>
            /\b(?:Instant|Sorcery)\b/i.test(candidate.type_line ?? '')).length
        } else if (scaling.per === 'equipment-attached-to-creature') {
          scalingCount = seats.flatMap((seat) => seat.battlefieldCards).filter((candidate) =>
            candidate.attachedToCardId === card.id
              && /\bEquipment\b/i.test(deriveCardCharacteristics(
                candidate,
                continuousEffects,
                seats,
                turnState,
                { skipDynamicPowerToughness: true },
              ).typeLine)).length
        }
        if (scalingCount > 0) {
          if (derived.power !== null && Number.isSafeInteger(scaling.power)) {
            derived.power += scaling.power * scalingCount
          }
          if (derived.toughness !== null && Number.isSafeInteger(scaling.toughness)) {
            derived.toughness += scaling.toughness * scalingCount
          }
        }
      }
      const conditionalBonuses = [
        ...(equipment.attachedConditionalBonus
          && typeof equipment.attachedConditionalBonus === 'object'
          ? [equipment.attachedConditionalBonus]
          : []),
        ...(Array.isArray(equipment.attachedConditionalBonuses)
          ? equipment.attachedConditionalBonuses
          : []),
      ]
      if (conditionalBonuses.length > 0 && options.skipDynamicPowerToughness !== true) {
        for (const conditionalBonus of conditionalBonuses) {
          if (!conditionalBonus || typeof conditionalBonus !== 'object') continue
          const condition = conditionalBonus.condition
          const applies = condition?.type === 'controller-life-at-least'
            ? Number.isSafeInteger(equipmentSeat.lifeTotal)
              && equipmentSeat.lifeTotal >= condition.amount
            : condition?.type === 'named-equipment-attached-to-creature'
              ? equipmentSeat.battlefieldCards.some((candidate) =>
                candidate.id !== equipment.id
                && candidate.name === condition.cardName
                && typeof candidate.attachedToCardId === 'string'
                && findBattlefieldCard(seats, candidate.attachedToCardId)?.seat.id === equipmentSeat.id)
              : condition?.type === 'equipped-creature-has-subtype'
                ? typeof condition.subtype === 'string'
                  && hasCreatureSubtype(card, condition.subtype, derived)
                : condition?.type === 'equipped-creature-has-any-subtype'
                  ? Array.isArray(condition.subtypes)
                    && condition.subtypes.some((subtype) =>
                      typeof subtype === 'string' && hasCreatureSubtype(card, subtype, derived))
                : condition?.type === 'opponent-graveyard-cards-at-least'
                  ? seats.some((opponent) => opponent.id !== equipmentSeat.id
                    && !opponent.isEliminated
                    && (opponent.graveyardCards?.length ?? 0) >= condition.amount)
                  : condition?.type === 'controller-turn'
                    ? turnState?.activeSeatId === equipmentSeat.id
                    : condition?.type === 'equipped-creature-is-legendary'
                      ? /\bLegendary\b/i.test(derived.typeLine.split(/\s+[—-]\s+/, 1)[0])
                      : condition?.type === 'equipped-creature-has-color'
                        ? typeof condition.color === 'string'
                          && derived.colors.some((color) =>
                            String(color).toLocaleUpperCase('en')
                            === condition.color.toLocaleUpperCase('en'))
                        : false
          if (applies) {
            if (ptOnly) {
              if (derived.power !== null && Number.isSafeInteger(conditionalBonus.power)) {
                derived.power += conditionalBonus.power
              }
              if (derived.toughness !== null && Number.isSafeInteger(conditionalBonus.toughness)) {
                derived.toughness += conditionalBonus.toughness
              }
            } else {
              for (const keyword of Array.isArray(conditionalBonus.grantedKeywords)
                ? conditionalBonus.grantedKeywords
                : []) {
                if (typeof keyword === 'string'
                  && !derived.keywords.some((current) =>
                    current.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
                  derived.keywords.push(keyword)
                }
              }
            }
          }
        }
      }
      if (ptOnly) continue
      const isAttacking = (turnState?.attackers ?? []).some((attack) => attack.cardId === card.id)
      if (isAttacking && equipment.attachedMustBeBlockedWhileAttacking === true) {
        derived.mustBeBlockedWhileAttacking = true
      }
      const sourceCounterCondition = equipment.attachedGrantedKeywordsIfCounterAtLeast
      const sourceCounterCount = sourceCounterCondition?.counterType === 'any'
        ? getPermanentCounterTypes(equipment).reduce(
          (total, counterType) => total + getCounterAmount(equipment, counterType),
          0,
        )
        : sourceCounterCondition?.counterType === 'charge'
          ? equipment.chargeCounters
          : equipment.counters?.[sourceCounterCondition?.counterType]
      const controllerSubtypeKeywords = (
        Array.isArray(equipment.attachedGrantedKeywordsIfControllerControlsSubtype)
          ? equipment.attachedGrantedKeywordsIfControllerControlsSubtype
          : []
      ).filter((condition) =>
        typeof condition?.subtype === 'string'
        && equipmentSeat.battlefieldCards.some((candidate) =>
          hasCreatureSubtype(candidate, condition.subtype)))
        .flatMap((condition) => Array.isArray(condition.keywords) ? condition.keywords : [])
      const equipmentAttachedCondition = equipment.attachedGrantedKeywordsIfEquipmentAttachedAtLeast
      const attachedEquipmentCount = equipmentSeat.battlefieldCards.filter((candidate) =>
        candidate.attachedToCardId === card.id && /\bEquipment\b/i.test(candidate.type_line ?? ''))
        .length
      const exiledKeywordGrants = Array.isArray(equipment.attachedGrantedKeywordsIfExiledCardsHave)
        ? equipmentSeat.exileCards
          ?.filter((exiledCard) => exiledCard.exiledWithCardId === equipment.id)
          .flatMap((exiledCard) => exiledCard.keywords ?? [])
          .filter((keyword) =>
            typeof keyword === 'string'
            && (equipment.attachedGrantedKeywordsIfExiledCardsHave.some((granted) =>
              granted.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
              || equipment.attachedGrantedKeywordsIfExiledCardsHave
                .some((granted) => granted.toLocaleLowerCase('en') === 'protection')
                && keyword.toLocaleLowerCase('en').startsWith('protection from '))) ?? []
        : []
      for (const keyword of [
        ...(Array.isArray(equipment.attachedGrantedKeywords) ? equipment.attachedGrantedKeywords : []),
        ...(typeof equipment.chosenProtectionColor === 'string'
          ? [`protection from ${equipment.chosenProtectionColor}`]
          : []),
        ...(isAttacking && Array.isArray(equipment.attachedGrantedKeywordsWhileAttacking)
          ? equipment.attachedGrantedKeywordsWhileAttacking
          : []),
        ...((card.rotation ?? 0) === 0
          && Array.isArray(equipment.attachedGrantedKeywordsWhileUntapped)
          ? equipment.attachedGrantedKeywordsWhileUntapped
          : []),
        ...(turnState?.activeSeatId === equipmentSeat.id
          && Array.isArray(equipment.attachedGrantedKeywordsDuringYourTurn)
          ? equipment.attachedGrantedKeywordsDuringYourTurn
          : []),
        ...(turnState?.activeSeatId !== equipmentSeat.id
          && Array.isArray(equipment.attachedGrantedKeywordsOutsideYourTurn)
          ? equipment.attachedGrantedKeywordsOutsideYourTurn
          : []),
        ...(/\bLegendary\b/i.test(derived.typeLine.split(/\s+[—-]\s+/, 1)[0])
          && Array.isArray(equipment.attachedGrantedKeywordsIfLegendary)
          ? equipment.attachedGrantedKeywordsIfLegendary
          : []),
        ...(sourceCounterCondition
          && Number.isSafeInteger(sourceCounterCount)
          && sourceCounterCount >= sourceCounterCondition.amount
          && Array.isArray(sourceCounterCondition.keywords)
          ? sourceCounterCondition.keywords
          : []),
        ...controllerSubtypeKeywords,
        ...(Number.isSafeInteger(equipmentAttachedCondition?.amount)
          && attachedEquipmentCount >= equipmentAttachedCondition.amount
          && Array.isArray(equipmentAttachedCondition.keywords)
          ? equipmentAttachedCondition.keywords
          : []),
        ...exiledKeywordGrants,
      ]) {
        if (typeof keyword === 'string'
          && !derived.keywords.some((existing) =>
            existing.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
          derived.keywords.push(keyword)
        }
      }
      if (equipment.attachedAllCreatureTypes === true) {
        derived.allCreatureTypes = true
      }
      if (equipment.attachedAllNonlegendaryCreatureCardNames === true) {
        derived.allNonlegendaryCreatureCardNames = true
      }
      if (Array.isArray(equipment.attachedFirstStrikeWhileBlockingOrBlockedBySubtype)) {
        const blockerAssignments = turnState?.blockers ?? []
        const hasMatchingSubtype = (permanent) => {
          if (!permanent) return false
          const characteristics = deriveCardCharacteristics(
            permanent.card,
            continuousEffects,
            seats,
            turnState,
          )
          return equipment.attachedFirstStrikeWhileBlockingOrBlockedBySubtype.some((subtype) =>
            hasCreatureSubtype(permanent.card, subtype, characteristics))
        }
        const isBlockingByMatchingSubtype = blockerAssignments.some((blocker) =>
          blocker.cardId === card.id
          && hasMatchingSubtype(findBattlefieldCard(seats, blocker.attackerId)))
        const isBlockedByMatchingSubtype = (turnState?.attackers ?? [])
          .some((attacker) => attacker.cardId === card.id
            && blockerAssignments.some((blocker) => {
              if (blocker.attackerId !== card.id) return false
              const blockerPermanent = findBattlefieldCard(seats, blocker.cardId)
              return hasMatchingSubtype(blockerPermanent)
            }))
        if (isBlockingByMatchingSubtype || isBlockedByMatchingSubtype) {
          if (!derived.keywords.some((keyword) =>
            keyword.toLocaleLowerCase('en') === 'first strike')) {
            derived.keywords.push('First strike')
          }
        }
      }
      if (Array.isArray(equipment.attachedGrantedTypes)
        && equipment.attachedGrantedTypes.length > 0) {
        const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
        const existingTypes = new Set(cardTypes.split(/\s+/)
          .filter(Boolean)
          .map((type) => type.toLocaleLowerCase('en')))
        const added = equipment.attachedGrantedTypes.filter((type) =>
          typeof type === 'string' && !existingTypes.has(type.toLocaleLowerCase('en')))
        if (added.length > 0) {
          derived.typeLine = `${[cardTypes, ...added].join(' ')}${subtypeLine ? ` — ${subtypeLine}` : ''}`
        }
      }
      if (Array.isArray(equipment.attachedGrantedSubtypes)
        && equipment.attachedGrantedSubtypes.length > 0) {
        const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
        const existingSubtypes = new Set(subtypeLine.split(/\s+/)
          .filter(Boolean)
          .map((subtype) => subtype.toLocaleLowerCase('en')))
        const added = equipment.attachedGrantedSubtypes.filter((subtype) =>
          typeof subtype === 'string' && !existingSubtypes.has(subtype.toLocaleLowerCase('en')))
        if (added.length > 0) {
          derived.typeLine = `${cardTypes} — ${[subtypeLine, ...added].filter(Boolean).join(' ')}`
        }
      }
      if (Array.isArray(equipment.attachedGrantedColors)) {
        for (const color of equipment.attachedGrantedColors) {
          if (typeof color === 'string' && !derived.colors.includes(color)) {
            derived.colors.push(color)
          }
        }
      }
      if (equipment.attachedCantBeBlockedByMoreThanOne === true) {
        derived.cantBeBlockedByMoreThanOne = true
      }
      if (Number.isSafeInteger(equipment.attachedCantBeBlockedByPowerAtMost)) {
        derived.cantBeBlockedByPowerAtMost = Math.max(
          derived.cantBeBlockedByPowerAtMost ?? -1,
          equipment.attachedCantBeBlockedByPowerAtMost,
        )
      }
      if (Number.isSafeInteger(equipment.attachedCantBeBlockedByPowerAtLeast)) {
        derived.cantBeBlockedByPowerAtLeast = Math.min(
          derived.cantBeBlockedByPowerAtLeast ?? Number.POSITIVE_INFINITY,
          equipment.attachedCantBeBlockedByPowerAtLeast,
        )
      }
      if (equipment.attachedCantBeBlockedByFlying === true) {
        derived.cantBeBlockedByFlying = true
      }
      if (typeof equipment.attachedCantBeBlockedExceptBySubtype === 'string') {
        derived.cantBeBlockedExceptBySubtype =
          equipment.attachedCantBeBlockedExceptBySubtype
      }
      if (Array.isArray(equipment.attachedCantBeBlockedBySubtypes)) {
        derived.cantBeBlockedBySubtypes = [
          ...new Set([
            ...(Array.isArray(derived.cantBeBlockedBySubtypes)
              ? derived.cantBeBlockedBySubtypes
              : []),
            ...equipment.attachedCantBeBlockedBySubtypes.filter((subtype) =>
              typeof subtype === 'string'),
          ]),
        ]
      }
      if (equipment.attachedRemovesFlyingFromAttachedCreature === true) {
        derived.keywords = derived.keywords.filter((keyword) =>
          typeof keyword !== 'string'
          || keyword.toLocaleLowerCase('en') !== 'flying')
      }
  }
  if (isSeatCommanderCard(cardController, card)) {
    for (const equipmentSeat of seats) {
      if (equipmentSeat.id !== cardController.id) continue
      for (const equipment of equipmentSeat.battlefieldCards ?? []) {
        const equipped = typeof equipment.attachedToCardId === 'string'
          ? findBattlefieldCard(seats, equipment.attachedToCardId)
          : null
        if (!equipped || equipped.seat.id !== cardController.id
          || equipped.card.id === card.id) continue
        if (ptOnly) {
          if (Number.isSafeInteger(equipment.attachedOtherCommanderPowerBonus)
            && derived.power !== null) {
            derived.power += equipment.attachedOtherCommanderPowerBonus
          }
          if (Number.isSafeInteger(equipment.attachedOtherCommanderToughnessBonus)
            && derived.toughness !== null) {
            derived.toughness += equipment.attachedOtherCommanderToughnessBonus
          }
        } else {
          for (const keyword of equipment.attachedOtherCommanderGrantedKeywords ?? []) {
            if (typeof keyword === 'string'
              && !derived.keywords.some((current) =>
                current.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
              derived.keywords.push(keyword)
            }
          }
        }
      }
    }
  }
}

export function applyAttachedPowerToughnessModifiers(ctx) {
  applyAttachedModifiers(ctx, { ptOnly: true })
}
