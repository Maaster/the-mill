// Combat declaration (#combat-choice-dialog) and multi-blocker damage ordering (#combat-order-dialog).
// Extracted from table-controller.ts.

import { buildCardInspectData } from '../domain/card-inspect-model.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { BattlefieldCard, SeatSnapshot, ServerResponse, TurnState } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { createCardPreview } from '../ui/card-preview.ts'

type CombatDialogsDeps = {
  doc: Document
  socket: TableSocket
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  cardPreview?: ReturnType<typeof createCardPreview>
}

export function createCombatDialogsController(deps: CombatDialogsDeps) {
  const {
    doc,
    socket,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    cardPreview,
  } = deps

  const orderCombatBlockersButton = doc.querySelector<HTMLButtonElement>('#order-combat-blockers')!
  const combatOrderDialog = doc.querySelector<HTMLDialogElement>('#combat-order-dialog')!
  const combatOrderAttacker = doc.querySelector<HTMLSelectElement>('#combat-order-attacker')!
  const combatOrderList = doc.querySelector<HTMLOListElement>('#combat-order-list')!
  const combatOrderStatus = doc.querySelector<HTMLOutputElement>('#combat-order-status')!
  const combatOrderCloseButton = doc.querySelector<HTMLButtonElement>('#combat-order-close')!
  const combatOrderCancelButton = doc.querySelector<HTMLButtonElement>('#combat-order-cancel')!
  const combatOrderSaveButton = doc.querySelector<HTMLButtonElement>('#combat-order-save')!

  const combatChoiceDialog = doc.querySelector<HTMLDialogElement>('#combat-choice-dialog')!
  const combatChoiceTitle = doc.querySelector<HTMLHeadingElement>('#combat-choice-title')!
  const combatChoiceLabel = doc.querySelector<HTMLLabelElement>('#combat-choice-label')!
  const combatAttackerGallery = doc.querySelector<HTMLDivElement>('#combat-attacker-gallery')
  const combatChoiceSelect = doc.querySelector<HTMLSelectElement>('#combat-choice-select')!
  const combatBandLabel = doc.querySelector<HTMLLabelElement>('#combat-band-label')!
  const combatBandSelect = doc.querySelector<HTMLSelectElement>('#combat-band-select')!
  const combatEnlistLabel = doc.querySelector<HTMLLabelElement>('#combat-enlist-label')!
  const combatEnlistSelect = doc.querySelector<HTMLSelectElement>('#combat-enlist-select')!
  const combatSacrificeLabel = doc.querySelector<HTMLLabelElement>('#combat-sacrifice-label')!
  const combatSacrificeSelect = doc.querySelector<HTMLSelectElement>('#combat-sacrifice-select')!
  const combatExertOption = doc.querySelector<HTMLLabelElement>('#combat-exert-option')!
  const combatExertCheckbox = doc.querySelector<HTMLInputElement>('#combat-exert')!
  const combatChoiceStatus = doc.querySelector<HTMLOutputElement>('#combat-choice-status')!
  const combatChoiceForm = doc.querySelector<HTMLFormElement>('#combat-choice-form')!
  const combatChoiceCloseButton = doc.querySelector<HTMLButtonElement>('#combat-choice-close')!
  const combatChoiceCancelButton = doc.querySelector<HTMLButtonElement>('#combat-choice-cancel')!

  let attackSacrificeCardIds: string[] = []
  let pendingCombatChoice: { kind: 'attacker' | 'blocker'; cardId: string } | null = null
  let selectedCombatOrder: string[] = []

  const offerAttackSacrifice = (choice?: ServerResponse['attackSacrificeChoice']): void => {
    attackSacrificeCardIds = choice?.chosenCardIds ?? []
    combatSacrificeLabel.hidden = combatSacrificeSelect.hidden = !choice?.options.length
    combatSacrificeSelect.replaceChildren(...(choice?.options ?? []).map((option) => new Option(option.name, option.id)))
  }

  function renderCombatOrderList(): void {
    const tableSeats = getSeats()
    const rows = selectedCombatOrder.map((cardId, index) => {
      const card = tableSeats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
      const row = doc.createElement('li')
      const name = doc.createElement('span')
      name.textContent = card?.name ?? 'Missing blocker'
      const earlier = doc.createElement('button')
      earlier.type = 'button'
      earlier.textContent = '↑'
      earlier.setAttribute('aria-label', `Move ${name.textContent} earlier in damage order`)
      earlier.dataset.orderMove = String(index - 1)
      earlier.disabled = index === 0
      const later = doc.createElement('button')
      later.type = 'button'
      later.textContent = '↓'
      later.setAttribute('aria-label', `Move ${name.textContent} later in damage order`)
      later.dataset.orderMove = String(index + 1)
      later.disabled = index === selectedCombatOrder.length - 1
      row.append(name, earlier, later)
      return row
    })
    combatOrderList.replaceChildren(...rows)
    combatOrderSaveButton.disabled = selectedCombatOrder.length < 2
  }

  function loadCombatOrder(): void {
    const turnState = getTurnState()
    const attackerId = combatOrderAttacker.value
    const blockerIds = (turnState.blockers ?? [])
      .filter((blocker) => blocker.attackerId === attackerId)
      .map((blocker) => blocker.cardId)
    const saved = (turnState.attackers ?? []).find((attack) => attack.cardId === attackerId)?.blockerOrder ?? []
    selectedCombatOrder = [
      ...saved.filter((id) => blockerIds.includes(id)),
      ...blockerIds.filter((id) => !saved.includes(id)),
    ]
    combatOrderStatus.textContent = ''
    renderCombatOrderList()
  }

  function openCombatOrderDialog(): void {
    const tableSeats = getSeats()
    const turnState = getTurnState()
    const multiBlocked = (turnState.attackers ?? []).filter((attack) =>
      (turnState.blockers ?? []).filter((blocker) => blocker.attackerId === attack.cardId).length >= 2)
    if (multiBlocked.length === 0) return
    combatOrderAttacker.replaceChildren(...multiBlocked.map((attack) => {
      const card = tableSeats.flatMap((seat) => seat.battlefieldCards).find((item) => item.id === attack.cardId)
      const option = doc.createElement('option')
      option.value = attack.cardId
      option.textContent = card?.name ?? attack.cardId
      return option
    }))
    loadCombatOrder()
    if (!combatOrderDialog.open) combatOrderDialog.showModal()
  }

  function updateCombatBandOptions(): void {
    const tableSeats = getSeats()
    const turnState = getTurnState()
    combatBandLabel.hidden = true
    combatBandSelect.hidden = true
    combatBandSelect.replaceChildren()
    if (pendingCombatChoice?.kind !== 'attacker') return
    const owner = ownedSeat()
    const declaringCard = owner?.battlefieldCards.find((card) => card.id === pendingCombatChoice?.cardId)
    if (!owner || !declaringCard) return
    const [targetKind, targetId] = combatChoiceSelect.value.split(':', 2)
    const defenderCard = targetKind === 'permanent' || targetKind === 'battle'
      ? tableSeats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === targetId)
      : undefined
    const defenderSeatId = targetKind === 'player'
      ? Number(targetId)
      : targetKind === 'battle'
        ? defenderCard?.battleProtectorSeatId
        : defenderCard
          ? tableSeats.find((seat) => seat.battlefieldCards.includes(defenderCard))?.id
          : undefined
    const hasBanding = (card: BattlefieldCard) =>
      card.keywords?.some((keyword) =>
        ['banding', 'bands with other legendary creatures'].includes(
          keyword.toLocaleLowerCase('en'),
        )) === true
    const hasRestrictedBanding = (card: BattlefieldCard) =>
      card.keywords?.some((keyword) =>
        keyword.toLocaleLowerCase('en') === 'bands with other legendary creatures') === true
    const candidates = (turnState.attackers ?? []).flatMap((attack) => {
      if (attack.defenderSeatId !== defenderSeatId
        || (attack.defenderCardId ?? null) !== (
          targetKind === 'permanent' || targetKind === 'battle' ? targetId : null)
        || attack.cardId === declaringCard.id) return []
      const memberCard = tableSeats.flatMap((candidate) => candidate.battlefieldCards)
        .find((card) => card.id === attack.cardId)
      if (!memberCard) return []
      const bandId = attack.bandId ?? attack.cardId
      const members = (turnState.attackers ?? []).filter((candidate) =>
        candidate.bandId === bandId || candidate.cardId === bandId)
      const memberCards = members.flatMap((member) => {
        const card = tableSeats.flatMap((candidate) => candidate.battlefieldCards)
          .find((candidate) => candidate.id === member.cardId)
        return card ? [card] : []
      })
      const bandHasBanding = hasBanding(declaringCard) || memberCards.some(hasBanding)
      const nonBandingCount = memberCards.filter((card) => !hasBanding(card)).length
        + (hasBanding(declaringCard) ? 0 : 1)
      const bandCards = [...memberCards, declaringCard]
      const restrictedBanding = bandCards.some(hasRestrictedBanding)
      const onlyLegendary = bandCards.every((card) => /\bLegendary\b/i.test(card.type_line))
      return bandHasBanding && nonBandingCount <= 1
        && (!restrictedBanding || onlyLegendary)
        ? [{ card: memberCard, bandId }]
        : []
    })
    if (candidates.length === 0) return
    const noBand = doc.createElement('option')
    noBand.value = ''
    noBand.textContent = 'Do not join a band'
    combatBandSelect.append(noBand)
    const seenBandIds = new Set<string>()
    for (const candidate of candidates) {
      if (seenBandIds.has(candidate.bandId)) continue
      seenBandIds.add(candidate.bandId)
      const option = doc.createElement('option')
      option.value = candidate.card.id
      option.textContent = candidate.card.name
      combatBandSelect.append(option)
    }
    combatBandLabel.hidden = false
    combatBandSelect.hidden = false
  }

  function openCombatChoice(kind: 'attacker' | 'blocker', cardId: string): void {
    const tableSeats = getSeats()
    const turnState = getTurnState()
    const seat = ownedSeat()
    if (!seat) return
    const attackingCard = seat.battlefieldCards.find((card) => card.id === cardId)
    const canEnlist = kind === 'attacker'
      && attackingCard?.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'enlist') === true
    const blockerAttackers = kind === 'blocker'
      ? (turnState.attackers ?? [])
        .filter((attack) => attack.defenderSeatId === seat.id)
        .flatMap((attack) => {
          for (const target of tableSeats) {
            const attacker = target.battlefieldCards.find((card) => card.id === attack.cardId)
            if (attacker) return [{ attack, attacker, ownerSeat: target }]
          }
          return []
        })
      : []
    const options = kind === 'attacker'
      ? tableSeats
        .filter((target) => target.occupied && !target.isEliminated && target.id !== seat.id)
        .flatMap((target) => [
          { value: `player:${target.id}`, label: getSeatDisplayName(target) },
          ...target.battlefieldCards
            .filter((card) => /\bPlaneswalker\b/i.test(card.type_line))
            .map((card) => ({
              value: `permanent:${card.id}`,
              label: `${getSeatDisplayName(target)} — ${card.name} (Planeswalker)`,
            })),
          ...tableSeats.flatMap((controller) => controller.battlefieldCards
            .filter((card) => /\bBattle\b/i.test(card.type_line)
              && card.battleProtectorSeatId === target.id
              && controller.id !== seat.id)
            .map((card) => ({
              value: `battle:${card.id}`,
              label: `${getSeatDisplayName(target)} — ${card.name} (Battle)`,
            }))),
        ])
      : blockerAttackers.map(({ attack, attacker }) => ({ value: attack.cardId, label: attacker.name }))
    if (options.length === 0) {
      showTableNotice(kind === 'attacker' ? 'No opposing player is available to attack.' : 'There are no unblocked attackers to block.')
      return
    }

    pendingCombatChoice = { kind, cardId }
    combatChoiceTitle.textContent = kind === 'attacker'
      ? 'Choose a defending player, planeswalker, or Battle'
      : 'Choose an attacker to block'
    combatChoiceLabel.textContent = kind === 'blocker'
      ? 'Select an attacking creature to block (hold Ctrl to zoom)'
      : combatChoiceTitle.textContent
    combatChoiceSelect.replaceChildren(...options.map((option) => {
      const element = doc.createElement('option')
      element.value = option.value
      element.textContent = option.label
      return element
    }))
    const showGallery = Boolean(combatAttackerGallery)
    combatChoiceDialog.classList.toggle('is-blocker-gallery', showGallery)
    combatChoiceSelect.hidden = showGallery
    if (combatAttackerGallery) {
      cardPreview?.clearWithin(combatAttackerGallery)
      combatAttackerGallery.replaceChildren()
      combatAttackerGallery.hidden = !showGallery
      if (showGallery) {
        const updateSelectedCard = (selectedId: string) => {
          combatChoiceSelect.value = selectedId
          combatAttackerGallery.querySelectorAll<HTMLButtonElement>('.combat-attacker-card').forEach((tile) => {
            const isSelected = tile.dataset.attackerCardId === selectedId
            tile.classList.toggle('is-selected', isSelected)
            tile.setAttribute('aria-selected', String(isSelected))
          })
        }
        const tiles: HTMLButtonElement[] = kind === 'attacker'
          ? options.map((option, index) => {
            const tile = doc.createElement('button')
            tile.type = 'button'
            tile.className = `combat-attacker-card${index === 0 ? ' is-selected' : ''}`
            tile.dataset.attackerCardId = option.value
            tile.setAttribute('role', 'option')
            tile.setAttribute('aria-selected', String(index === 0))
            const isPw = option.value.startsWith('planeswalker:')
            const isBattle = option.value.startsWith('battle:')
            const targetCardId = isPw ? option.value.slice('planeswalker:'.length)
              : isBattle ? option.value.slice('battle:'.length) : null
            const targetCard = targetCardId
              ? tableSeats.flatMap((s) => s.battlefieldCards).find((c) => c.id === targetCardId)
              : undefined
            const targetSeat = !targetCardId
              ? tableSeats.find((s) => String(s.id) === option.value)
              : undefined
            const caption = doc.createElement('span')
            caption.className = 'combat-attacker-caption'
            const nameEl = doc.createElement('span')
            nameEl.className = 'combat-attacker-name'
            const metaEl = doc.createElement('span')
            metaEl.className = 'combat-attacker-meta'
            if (targetCard) {
              const imgUrl = targetCard.isTransformed && targetCard.backImageUrl ? targetCard.backImageUrl : targetCard.imageUrl
              const img = doc.createElement('img')
              img.src = sanitizeCardImageUrl(imgUrl)
              img.alt = targetCard.name
              img.draggable = false
              tile.append(img)
              nameEl.textContent = targetCard.name
              const loyalty = isPw
                ? `Loyalty ${targetCard.numberCounter ?? targetCard.loyalty ?? '?'}`
                : `Defense ${targetCard.defenseCounters ?? targetCard.defense ?? '?'}`
              metaEl.textContent = loyalty
              if (cardPreview) {
                const ownerSeat = tableSeats.find((s) => s.battlefieldCards.some((c) => c.id === targetCard.id))
                cardPreview.attach(
                  tile,
                  imgUrl,
                  targetCard.name,
                  () => buildCardInspectData(
                    targetCard,
                    tableSeats,
                    getTurnState(),
                    getSeatDisplayName,
                    ownerSeat ? `Battlefield · ${getSeatDisplayName(ownerSeat)}` : undefined,
                  ),
                )
              }
            } else {
              nameEl.textContent = targetSeat ? getSeatDisplayName(targetSeat) : option.label
              metaEl.textContent = targetSeat ? `Player · ${targetSeat.lifeTotal} life` : 'Player'
            }
            caption.append(nameEl, metaEl)
            tile.append(caption)
            tile.addEventListener('click', () => updateSelectedCard(option.value))
            tile.addEventListener('dblclick', () => {
              updateSelectedCard(option.value)
              combatChoiceDialog.close('confirm')
            })
            return tile
          })
          : blockerAttackers.map(({ attack, attacker, ownerSeat }, index) => {
          const tile = doc.createElement('button')
          tile.type = 'button'
          tile.className = `combat-attacker-card${index === 0 ? ' is-selected' : ''}`
          tile.dataset.attackerCardId = attack.cardId
          tile.setAttribute('role', 'option')
          tile.setAttribute('aria-selected', String(index === 0))
          const imgUrl = attacker.isTransformed && attacker.backImageUrl ? attacker.backImageUrl : attacker.imageUrl
          const img = doc.createElement('img')
          img.src = sanitizeCardImageUrl(imgUrl)
          img.alt = attacker.name
          img.draggable = false
          const caption = doc.createElement('span')
          caption.className = 'combat-attacker-caption'
          const nameEl = doc.createElement('span')
          nameEl.className = 'combat-attacker-name'
          nameEl.textContent = attacker.name
          const baseP = Number(attacker.power)
          const baseT = Number(attacker.toughness)
          const curP = (attacker as { currentPower?: number | string }).currentPower
          const curT = (attacker as { currentToughness?: number | string }).currentToughness
          const counterDelta = (attacker.plusOneCounters ?? 0) - (attacker.minusOneCounters ?? 0)
          const displayP = curP !== undefined ? curP : (Number.isFinite(baseP) ? baseP + counterDelta + (attacker.powerModifier ?? 0) : attacker.power)
          const displayT = curT !== undefined ? curT : (Number.isFinite(baseT) ? baseT + counterDelta + (attacker.toughnessModifier ?? 0) : attacker.toughness)
          const statsText = (displayP !== undefined || displayT !== undefined)
            ? `${displayP ?? '?'}/${displayT ?? '?'}`
            : ''
          const metaEl = doc.createElement('span')
          metaEl.className = 'combat-attacker-meta'
          const kwText = (attacker.keywords ?? []).slice(0, 3).join(', ')
          metaEl.textContent = [statsText, kwText].filter(Boolean).join(' · ') || getSeatDisplayName(ownerSeat)
          caption.append(nameEl, metaEl)
          tile.append(img, caption)
          tile.addEventListener('click', () => updateSelectedCard(attack.cardId))
          tile.addEventListener('dblclick', () => {
            updateSelectedCard(attack.cardId)
            combatChoiceForm.requestSubmit()
          })
          cardPreview?.attach(
            tile,
            imgUrl,
            attacker.name,
            () => buildCardInspectData(
              attacker,
              getSeats(),
              getTurnState(),
              getSeatDisplayName,
              `Attacking · ${getSeatDisplayName(ownerSeat)}`,
            ),
          )
          return tile
        })
        combatAttackerGallery.replaceChildren(...tiles)
      }
    }
    combatEnlistLabel.hidden = !canEnlist
    combatEnlistSelect.hidden = !canEnlist
    const canExert = kind === 'attacker'
      && /\bexert (?:it|him|her|this creature|[^.]*?) as (?:it|he|she) attacks\b/i.test(attackingCard?.oracle_text ?? '')
    combatExertOption.hidden = !canExert
    combatExertCheckbox.checked = false
    combatEnlistSelect.replaceChildren()
    if (canEnlist) {
      const optional = doc.createElement('option')
      optional.value = ''
      optional.textContent = 'Do not enlist a creature'
      combatEnlistSelect.append(optional)
      const attackingIds = new Set((turnState.attackers ?? []).map((attack) => attack.cardId))
      for (const card of seat.battlefieldCards) {
        if (card.id === cardId || !/\bCreature\b/i.test(card.type_line)
          || (card.rotation ?? 0) !== 0 || attackingIds.has(card.id)
          || (card.enteredTurnNumber === turnState.turnNumber
            && !card.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'haste'))) continue
        const candidate = doc.createElement('option')
        candidate.value = card.id
        candidate.textContent = card.name
        combatEnlistSelect.append(candidate)
      }
    }
    updateCombatBandOptions()
    offerAttackSacrifice()
    combatChoiceStatus.textContent = ''
    combatChoiceStatus.dataset.state = ''
    if (!combatChoiceDialog.open) combatChoiceDialog.showModal()
    if (showGallery && combatAttackerGallery) {
      combatAttackerGallery.querySelector<HTMLButtonElement>('.combat-attacker-card')?.focus()
    } else {
      combatChoiceSelect.focus()
    }
  }

  combatChoiceSelect.addEventListener('change', updateCombatBandOptions)
  orderCombatBlockersButton.addEventListener('click', openCombatOrderDialog)
  combatOrderAttacker.addEventListener('change', loadCombatOrder)
  combatOrderList.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-order-move]')
    const targetIndex = Number(button?.dataset.orderMove)
    if (!button || !Number.isSafeInteger(targetIndex) || targetIndex < 0 || targetIndex >= selectedCombatOrder.length) return
    const row = button.closest('li')
    const currentIndex = row ? Array.from(combatOrderList.children).indexOf(row) : -1
    if (!Number.isSafeInteger(currentIndex) || currentIndex < 0 || currentIndex >= selectedCombatOrder.length) return
    const [moved] = selectedCombatOrder.splice(currentIndex, 1)
    selectedCombatOrder.splice(targetIndex, 0, moved)
    renderCombatOrderList()
  })
  const closeCombatOrderDialog = (): void => combatOrderDialog.close()
  combatOrderCloseButton.addEventListener('click', closeCombatOrderDialog)
  combatOrderCancelButton.addEventListener('click', closeCombatOrderDialog)
  combatOrderSaveButton.addEventListener('click', () => {
    if (!socket.connected) return
    combatOrderSaveButton.disabled = true
    socket.timeout(5000).emit(
      'order-combat-blockers',
      { attackerId: combatOrderAttacker.value, blockerIds: selectedCombatOrder },
      (error: Error | null, response: ServerResponse) => {
        combatOrderSaveButton.disabled = false
        if (error) combatOrderStatus.textContent = 'The table server did not respond.'
        else if (!response.ok) combatOrderStatus.textContent = response.error ?? 'Unable to save blocker order.'
        else {
          combatOrderDialog.close()
          showTableNotice('Blocker damage order saved.', 'success')
        }
      },
    )
  })

  combatChoiceCloseButton.addEventListener('click', () => combatChoiceDialog.close())
  combatChoiceCancelButton.addEventListener('click', () => combatChoiceDialog.close())
  combatChoiceDialog.addEventListener('close', () => {
    pendingCombatChoice = null
    if (combatAttackerGallery) cardPreview?.clearWithin(combatAttackerGallery)
    combatChoiceDialog.classList.remove('is-blocker-gallery')
  })
  combatChoiceForm.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!pendingCombatChoice || !socket.connected) return
    const tableSeats = getSeats()
    const choice = pendingCombatChoice
    const [targetKind, targetId] = combatChoiceSelect.value.split(':', 2)
    const selectedDefenderCard = targetKind === 'permanent' || targetKind === 'battle'
      ? tableSeats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === targetId)
      : undefined
    const defenderSeatId = targetKind === 'player'
      ? Number(targetId)
      : targetKind === 'battle'
        ? selectedDefenderCard?.battleProtectorSeatId
        : selectedDefenderCard
          ? tableSeats.find((seat) => seat.battlefieldCards.includes(selectedDefenderCard))?.id
          : undefined
    const eventName = choice.kind === 'attacker' ? 'declare-attacker' : 'declare-blocker'
    const payload = choice.kind === 'attacker'
      ? {
        cardId: choice.cardId,
        defenderSeatId,
        ...(targetKind === 'permanent' || targetKind === 'battle'
          ? { defenderCardId: targetId }
          : {}),
        ...(combatEnlistSelect.value ? { enlistedCardId: combatEnlistSelect.value } : {}),
        ...(combatBandSelect.value ? { bandWithCardId: combatBandSelect.value } : {}),
        ...(!combatExertOption.hidden && combatExertCheckbox.checked ? { exert: true } : {}),
        ...(combatSacrificeSelect.value
          ? { attackTaxPayments: { [choice.cardId]: { sacrificeCardIds: [...attackSacrificeCardIds, combatSacrificeSelect.value] } } } : {}),
      }
      : { cardId: choice.cardId, attackerId: combatChoiceSelect.value }
    combatChoiceStatus.dataset.state = 'loading'
    combatChoiceStatus.textContent = 'Submitting combat choice...'
    socket.timeout(5000).emit(eventName, payload, (error: Error | null, response: ServerResponse) => {
      if (error) {
        combatChoiceStatus.dataset.state = 'error'
        combatChoiceStatus.textContent = 'The table server did not respond.'
      } else if (!response.ok) {
        combatChoiceStatus.dataset.state = 'error'
        combatChoiceStatus.textContent = response.error ?? 'The combat choice was rejected.'
        if (choice.kind === 'attacker') offerAttackSacrifice(response.attackSacrificeChoice)
      } else {
        combatChoiceDialog.close()
        showTableNotice(choice.kind === 'attacker' ? 'Attacker declared.' : 'Blocker assigned.', 'success')
      }
    })
  })

  return {
    openCombatChoice,
    openCombatOrderDialog,
  }
}
