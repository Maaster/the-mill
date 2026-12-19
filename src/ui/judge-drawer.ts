// Rules Judge Chat Drawer UI (Private per-seat & Public table-wide modes).
// Renders all model/engine responses via safe DOM APIs (never innerHTML) with clickable CR citation popovers.

import type {
  JudgeAskPayload,
  JudgeAskResponse,
  JudgeCitation,
  JudgeEntry,
  JudgeFocusTarget,
  JudgeScope,
  JudgeStatus,
} from '../models.ts'

export type { JudgeAskResponse, JudgeEntry, JudgeFocusTarget, JudgeStatus }

type JudgeDrawerDeps = {
  drawer: HTMLElement
  tabButton: HTMLButtonElement
  closeButton: HTMLButtonElement
  askJudge: (payload: JudgeAskPayload) => Promise<JudgeAskResponse>
  clearJudge: (scope: JudgeScope) => Promise<{ ok: boolean; error?: string }>
  fetchCrRule?: (ruleId: string) => Promise<JudgeCitation | null>
  onOpenChange?: (open: boolean) => void
  hasClaimedSeat?: () => boolean
}

const CR_TOKEN_REGEX = /\bCR\s+(\d{3}(?:\.\d+[a-z]*)?)\b/gi

function defaultFetchCrRule(ruleId: string): Promise<JudgeCitation | null> {
  return fetch(`/api/cr/${encodeURIComponent(ruleId)}`)
    .then(async (res) => {
      if (!res.ok) return null
      const data = await res.json()
      return data?.id && data?.text ? { id: String(data.id), text: String(data.text) } : null
    })
    .catch(() => null)
}

function appendInlineFormatted(
  parent: HTMLElement,
  text: string,
  onClickCr: (ruleId: string, button: HTMLButtonElement) => void,
): void {
  // Tokenize bold (**...**), inline code (`...`), italics (_..._), and CR citations (CR 702.75a).
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_|\bCR\s+\d{3}(?:\.\d+[a-z]*)?\b)/gi
  let lastIndex = 0
  for (const match of text.matchAll(tokenRegex)) {
    const start = match.index ?? 0
    if (start > lastIndex) {
      parent.append(document.createTextNode(text.slice(lastIndex, start)))
    }
    const token = match[0]
    if (token.startsWith('**') && token.endsWith('**')) {
      const strong = document.createElement('strong')
      appendInlineFormatted(strong, token.slice(2, -2), onClickCr)
      parent.append(strong)
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const inner = token.slice(1, -1)
      const crMatch = inner.match(/^CR\s+(\d{3}(?:\.\d+[a-z]*)?)$/i)
      if (crMatch) {
        parent.append(createCrBadge(crMatch[1], onClickCr))
      } else {
        const code = document.createElement('code')
        code.className = 'judge-inline-code'
        code.textContent = inner
        parent.append(code)
      }
    } else if (token.startsWith('_') && token.endsWith('_')) {
      const em = document.createElement('em')
      appendInlineFormatted(em, token.slice(1, -1), onClickCr)
      parent.append(em)
    } else {
      const crMatch = token.match(new RegExp(CR_TOKEN_REGEX.source, 'i'))
      if (crMatch) {
        parent.append(createCrBadge(crMatch[1], onClickCr))
      } else {
        parent.append(document.createTextNode(token))
      }
    }
    lastIndex = start + token.length
  }
  if (lastIndex < text.length) {
    parent.append(document.createTextNode(text.slice(lastIndex)))
  }
}

function createCrBadge(
  ruleId: string,
  onClickCr: (ruleId: string, button: HTMLButtonElement) => void,
): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'judge-cr-badge'
  btn.dataset.crRuleId = ruleId
  btn.dataset.testid = `judge-cr-${ruleId}`
  btn.textContent = `CR ${ruleId}`
  btn.setAttribute('aria-expanded', 'false')
  btn.addEventListener('click', () => onClickCr(ruleId, btn))
  return btn
}

function renderAnswerBody(
  answer: string,
  onClickCr: (ruleId: string, button: HTMLButtonElement) => void,
): DocumentFragment {
  const frag = document.createDocumentFragment()
  const lines = String(answer ?? '').replace(/\r\n/g, '\n').split('\n')
  let listEl: HTMLUListElement | null = null

  const flushList = () => {
    if (listEl) {
      frag.append(listEl)
      listEl = null
    }
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      flushList()
      continue
    }
    const bulletMatch = trimmed.match(/^[-*]\s+(.*)$/)
    if (bulletMatch) {
      if (!listEl) {
        listEl = document.createElement('ul')
        listEl.className = 'judge-answer-list'
      }
      const li = document.createElement('li')
      appendInlineFormatted(li, bulletMatch[1], onClickCr)
      listEl.append(li)
    } else {
      flushList()
      const p = document.createElement('p')
      p.className = 'judge-answer-paragraph'
      appendInlineFormatted(p, trimmed, onClickCr)
      frag.append(p)
    }
  }
  flushList()
  return frag
}

const TOOL_LABELS: Record<string, string> = {
  get_board_summary: 'Board state',
  inspect_card: 'Card inspector',
  lookup_card_oracle: 'Oracle lookup',
  probe_action: 'Engine probe',
  lookup_cr: 'Comp Rules',
}

export function createJudgeDrawer(deps: JudgeDrawerDeps) {
  const { drawer, tabButton, closeButton, askJudge, clearJudge, onOpenChange } = deps
  const fetchCrRule = deps.fetchCrRule ?? defaultFetchCrRule

  const modePill = drawer.querySelector<HTMLElement>('#judge-mode-pill')!
  const privateTabBtn = drawer.querySelector<HTMLButtonElement>('#judge-scope-private')!
  const publicTabBtn = drawer.querySelector<HTMLButtonElement>('#judge-scope-public')!
  const publicUnreadBadge = drawer.querySelector<HTMLElement>('#judge-public-unread')!
  const tabUnreadBadge = tabButton.querySelector<HTMLElement>('#judge-tab-unread')
  const scopeHintEl = drawer.querySelector<HTMLElement>('#judge-scope-hint')!
  const messagesEl = drawer.querySelector<HTMLElement>('#judge-messages')!
  const emptyEl = drawer.querySelector<HTMLElement>('#judge-empty')!
  const quickChipsEl = drawer.querySelector<HTMLElement>('#judge-quick-chips')!
  const focusChipEl = drawer.querySelector<HTMLElement>('#judge-focus-chip')!
  const focusNameEl = drawer.querySelector<HTMLElement>('#judge-focus-name')!
  const focusClearBtn = drawer.querySelector<HTMLButtonElement>('#judge-focus-clear')!
  const errorEl = drawer.querySelector<HTMLElement>('#judge-error')!
  const formEl = drawer.querySelector<HTMLFormElement>('#judge-form')!
  const inputEl = drawer.querySelector<HTMLTextAreaElement>('#judge-input')!
  const submitBtn = drawer.querySelector<HTMLButtonElement>('#judge-submit')!
  const clearBtn = drawer.querySelector<HTMLButtonElement>('#judge-clear-chat')!

  let open = false
  let activeScope: JudgeScope = 'private'
  let status: JudgeStatus = { configured: false, mode: 'diagnostics-only', model: null }
  let privateEntries: JudgeEntry[] = []
  let publicEntries: JudgeEntry[] = []
  let unreadPublicCount = 0
  let focusTarget: JudgeFocusTarget | null = null
  let isLoading = false
  let requestGeneration = 0
  let isClearing = false

  function updateUnreadBadges(): void {
    const hasUnread = unreadPublicCount > 0
    publicUnreadBadge.hidden = !hasUnread
    publicUnreadBadge.textContent = hasUnread ? String(unreadPublicCount) : ''
    if (tabUnreadBadge) {
      tabUnreadBadge.hidden = !hasUnread
      tabUnreadBadge.textContent = hasUnread ? String(unreadPublicCount) : ''
    }
  }

  function showError(message: string | null): void {
    if (!message) {
      errorEl.hidden = true
      errorEl.textContent = ''
    } else {
      errorEl.hidden = false
      errorEl.textContent = message
    }
  }

  function updateScopeControls(): void {
    const publicLocked = Boolean(focusTarget?.isHiddenZone)
    privateTabBtn.classList.toggle('is-active', activeScope === 'private')
    privateTabBtn.setAttribute('aria-selected', String(activeScope === 'private'))
    publicTabBtn.classList.toggle('is-active', activeScope === 'public')
    publicTabBtn.setAttribute('aria-selected', String(activeScope === 'public'))
    publicTabBtn.disabled = publicLocked
    publicTabBtn.title = publicLocked
      ? 'Hidden cards (hand or face-down) can only be asked in Private mode'
      : 'Ask publicly — visible to everyone at the table'

    scopeHintEl.textContent = activeScope === 'private'
      ? 'Private — only visible to you (safe for planning & hand questions).'
      : 'Public — visible to the whole table (uses public board info only).'

    submitBtn.textContent = isLoading
      ? 'Asking…'
      : activeScope === 'public' ? 'Ask Publicly' : 'Ask Privately'
    submitBtn.disabled = isLoading
    inputEl.disabled = isLoading
  }

  function renderQuickChips(): void {
    quickChipsEl.replaceChildren()
    const prompts = focusTarget
      ? [
          `Why can't I use ${focusTarget.name}?`,
          `What is affecting ${focusTarget.name}?`,
          `How does ${focusTarget.name} work right now?`,
        ]
      : [
          "Why can't I act right now?",
          'Explain the current stack',
          'What continuous effects are active?',
        ]

    for (const prompt of prompts) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'judge-quick-chip'
      btn.textContent = prompt
      btn.disabled = isLoading
      btn.addEventListener('click', () => {
        inputEl.value = prompt
        void handleSubmit()
      })
      quickChipsEl.append(btn)
    }
  }

  function renderFocusChip(): void {
    if (!focusTarget) {
      focusChipEl.hidden = true
      focusNameEl.textContent = ''
    } else {
      focusChipEl.hidden = false
      focusNameEl.textContent = focusTarget.isHiddenZone
        ? `${focusTarget.name} (private only)`
        : focusTarget.name
    }
    updateScopeControls()
    renderQuickChips()
  }

  function renderEntries(): void {
    const list = activeScope === 'public' ? publicEntries : privateEntries
    messagesEl.replaceChildren()
    emptyEl.hidden = list.length > 0 || isLoading

    for (const entry of list) {
      const card = document.createElement('article')
      card.className = `judge-exchange judge-scope-${entry.scope}`
      card.dataset.testid = `judge-exchange-${entry.scope}`

      // User question bubble
      const qWrap = document.createElement('div')
      qWrap.className = 'judge-question'
      const qMeta = document.createElement('div')
      qMeta.className = 'judge-meta'
      const authorSpan = document.createElement('span')
      authorSpan.className = 'judge-author'
      authorSpan.textContent = entry.scope === 'public' ? `${entry.askedByName} · Public` : 'You · Private'
      qMeta.append(authorSpan)
      if (entry.focusCardName) {
        const focusTag = document.createElement('span')
        focusTag.className = 'judge-card-tag'
        focusTag.textContent = entry.focusCardName
        qMeta.append(focusTag)
      }
      const qText = document.createElement('p')
      qText.className = 'judge-question-text'
      qText.textContent = entry.question
      qWrap.append(qMeta, qText)

      // Judge answer bubble
      const aWrap = document.createElement('div')
      aWrap.className = 'judge-answer'
      const aHead = document.createElement('div')
      aHead.className = 'judge-meta'
      const judgeLabel = document.createElement('span')
      judgeLabel.className = 'judge-role-label'
      judgeLabel.textContent = entry.mode === 'llm' ? 'Rules Judge' : 'Rules Judge · Diagnostics'
      aHead.append(judgeLabel)

      const crPopoverSlot = document.createElement('div')
      crPopoverSlot.className = 'judge-cr-popover'
      crPopoverSlot.dataset.testid = 'judge-cr-popover'
      crPopoverSlot.hidden = true

      const citationMap = new Map<string, JudgeCitation>()
      for (const c of entry.citations ?? []) {
        citationMap.set(c.id.toLowerCase(), c)
      }

      let activeCrId: string | null = null
      const onClickCr = (ruleId: string, btn: HTMLButtonElement) => {
        const normalized = ruleId.toLowerCase()
        if (activeCrId === normalized && !crPopoverSlot.hidden) {
          crPopoverSlot.hidden = true
          crPopoverSlot.replaceChildren()
          btn.setAttribute('aria-expanded', 'false')
          activeCrId = null
          return
        }
        activeCrId = normalized
        aWrap.querySelectorAll<HTMLButtonElement>('.judge-cr-badge').forEach((b) => {
          b.setAttribute('aria-expanded', String(b === btn))
        })

        const renderRule = (rule: JudgeCitation | null) => {
          crPopoverSlot.replaceChildren()
          const title = document.createElement('div')
          title.className = 'judge-cr-popover-title'
          title.textContent = rule ? `Comprehensive Rules ${rule.id}` : `CR ${ruleId}`
          const body = document.createElement('p')
          body.className = 'judge-cr-popover-text'
          body.textContent = rule ? rule.text : `Rule CR ${ruleId} could not be loaded.`
          crPopoverSlot.append(title, body)
          crPopoverSlot.hidden = false
        }

        const cached = citationMap.get(normalized)
        if (cached) {
          renderRule(cached)
        } else {
          crPopoverSlot.replaceChildren()
          crPopoverSlot.textContent = `Loading CR ${ruleId}…`
          crPopoverSlot.hidden = false
          void fetchCrRule(ruleId).then((fetched) => {
            if (!crPopoverSlot.isConnected) return
            if (fetched) citationMap.set(fetched.id.toLowerCase(), fetched)
            if (activeCrId === normalized) renderRule(fetched)
          })
        }
      }

      const bodyEl = document.createElement('div')
      bodyEl.className = 'judge-answer-body'
      bodyEl.append(renderAnswerBody(entry.answer, onClickCr))

      aWrap.append(aHead, bodyEl, crPopoverSlot)

      // Citations bar (for any verified CR rules not already inline, or quick access)
      if (Array.isArray(entry.citations) && entry.citations.length > 0) {
        const citeRow = document.createElement('div')
        citeRow.className = 'judge-citations-row'
        for (const c of entry.citations) {
          citeRow.append(createCrBadge(c.id, onClickCr))
        }
        aWrap.append(citeRow)
      }

      // Collapsible transparency footer
      if (Array.isArray(entry.toolsUsed) && entry.toolsUsed.length > 0) {
        const details = document.createElement('details')
        details.className = 'judge-checked'
        const summary = document.createElement('summary')
        const labels = entry.toolsUsed.map((t) => TOOL_LABELS[t] ?? t)
        summary.textContent = `Checked: ${labels.join(' · ')}`
        const listNote = document.createElement('div')
        listNote.className = 'judge-checked-body'
        listNote.textContent = entry.citations.length > 0
          ? `Grounded tools: ${entry.toolsUsed.join(', ')} | Verified rules: ${entry.citations.map((c) => `CR ${c.id}`).join(', ')}`
          : `Grounded tools: ${entry.toolsUsed.join(', ')}`
        details.append(summary, listNote)
        aWrap.append(details)
      }

      card.append(qWrap, aWrap)
      messagesEl.append(card)
    }

    if (isLoading) {
      const loadingEl = document.createElement('div')
      loadingEl.className = 'judge-loading'
      loadingEl.dataset.testid = 'judge-loading'
      loadingEl.textContent = 'Consulting rules engine & Comprehensive Rules…'
      messagesEl.append(loadingEl)
    }

    messagesEl.scrollTop = messagesEl.scrollHeight
  }

  async function handleSubmit(): Promise<void> {
    if (isLoading) return
    const question = inputEl.value.trim()
    if (!question) {
      showError('Type a rules question first.')
      return
    }
    if (activeScope === 'private' && deps.hasClaimedSeat && !deps.hasClaimedSeat()) {
      showError('Claim a seat to ask Private Judge questions, or switch to Public mode.')
      return
    }

    showError(null)
    isLoading = true
    updateScopeControls()
    renderQuickChips()
    renderEntries()

    const payload: JudgeAskPayload = {
      question,
      scope: activeScope,
      ...(focusTarget?.cardId ? { focusCardId: focusTarget.cardId } : {}),
      ...(focusTarget?.stackObjectId ? { focusStackObjectId: focusTarget.stackObjectId } : {}),
    }

    const generation = ++requestGeneration
    try {
      const res = await askJudge(payload)
      if (generation !== requestGeneration) return
      if (!res.ok) {
        showError(res.error ?? 'The Judge could not answer that question.')
      } else {
        inputEl.value = ''
        if (res.entry) {
          if (res.entry.scope === 'public') {
            addPublicEntry(res.entry, { markUnread: false })
          } else {
            privateEntries = [...privateEntries, res.entry]
          }
        }
      }
    } catch (err) {
      if (generation !== requestGeneration) return
      showError(err instanceof Error ? err.message : 'Unable to reach the Judge.')
    } finally {
      if (generation === requestGeneration) {
        isLoading = false
        updateScopeControls()
        renderQuickChips()
        renderEntries()
      }
    }
  }

  function setOpen(nextOpen: boolean): void {
    open = nextOpen
    drawer.hidden = !open
    tabButton.setAttribute('aria-expanded', String(open))
    tabButton.classList.toggle('is-active', open)
    if (open && activeScope === 'public') {
      unreadPublicCount = 0
      updateUnreadBadges()
    }
    onOpenChange?.(open)
    if (open) {
      renderFocusChip()
      renderEntries()
      inputEl.focus()
    }
  }

  function setScope(nextScope: JudgeScope): void {
    if (nextScope === 'public' && focusTarget?.isHiddenZone) {
      showError('Hidden cards (hand or face-down) can only be asked in Private mode. Remove the attached card to switch to Public.')
      return
    }
    activeScope = nextScope
    showError(null)
    if (open && activeScope === 'public') {
      unreadPublicCount = 0
      updateUnreadBadges()
    }
    updateScopeControls()
    renderEntries()
  }

  function setStatus(nextStatus: JudgeStatus): void {
    status = nextStatus
    modePill.textContent = status.configured
      ? (status.model ? `AI · ${status.model}` : 'AI Judge')
      : 'Engine Diagnostics'
    modePill.classList.toggle('is-llm', status.configured)
  }

  function setPublicHistory(entries: JudgeEntry[]): void {
    publicEntries = Array.isArray(entries) ? [...entries] : []
    renderEntries()
  }

  function addPublicEntry(entry: JudgeEntry, options: { markUnread?: boolean } = {}): void {
    if (!entry?.id) return
    if (publicEntries.some((existing) => existing.id === entry.id)) return
    publicEntries = [...publicEntries, entry]
    const shouldMarkUnread = options.markUnread !== false && (!open || activeScope !== 'public')
    if (shouldMarkUnread) {
      unreadPublicCount += 1
      updateUnreadBadges()
    }
    if (open && activeScope === 'public') {
      renderEntries()
    }
  }

  function clearPublicHistory(): void {
    publicEntries = []
    unreadPublicCount = 0
    updateUnreadBadges()
    renderEntries()
  }

  function resetAll(): void {
    requestGeneration += 1
    isLoading = false
    privateEntries = []
    publicEntries = []
    unreadPublicCount = 0
    focusTarget = null
    showError(null)
    updateScopeControls()
    updateUnreadBadges()
    renderFocusChip()
    renderEntries()
  }

  function openWithFocus(target: JudgeFocusTarget): void {
    focusTarget = target
    if (target.isHiddenZone) {
      activeScope = 'private'
    }
    showError(null)
    setOpen(true)
    renderFocusChip()
    inputEl.focus()
  }

  function clearFocus(): void {
    focusTarget = null
    showError(null)
    renderFocusChip()
  }

  // Event bindings
  tabButton.addEventListener('click', () => setOpen(!open))
  closeButton.addEventListener('click', () => setOpen(false))
  privateTabBtn.addEventListener('click', () => setScope('private'))
  publicTabBtn.addEventListener('click', () => setScope('public'))
  focusClearBtn.addEventListener('click', () => clearFocus())

  formEl.addEventListener('submit', (event) => {
    event.preventDefault()
    void handleSubmit()
  })

  inputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSubmit()
    }
  })

  clearBtn.addEventListener('click', () => {
    if (isClearing) return
    isClearing = true
    const scopeToClear = activeScope
    const generation = ++requestGeneration
    void clearJudge(scopeToClear)
      .then((res) => {
        if (generation !== requestGeneration) return
        if (!res?.ok) {
          showError(res?.error ?? 'Unable to clear Judge chat.')
          return
        }
        showError(null)
        if (scopeToClear === 'public') clearPublicHistory()
        else {
          privateEntries = []
          renderEntries()
        }
      })
      .finally(() => {
        isClearing = false
      })
  })

  // Initial render
  setStatus(status)
  updateUnreadBadges()
  renderFocusChip()
  renderEntries()

  return {
    isOpen: () => open,
    getScope: () => activeScope,
    setOpen,
    toggle: () => setOpen(!open),
    setScope,
    setStatus,
    setPublicHistory,
    addPublicEntry,
    clearPublicHistory,
    resetAll,
    openWithFocus,
    clearFocus,
  }
}
