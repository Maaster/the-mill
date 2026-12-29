import type { Player } from '../models.ts'

function renderLifeCounter(player: Player): string {
  return `
  <div class="life-counter" data-life-counter="${player.id}" style="--seat-color: var(--${player.color})">
    <button class="life-adjust-button" type="button" data-life-seat="${player.id}" data-life-adjust="-1" aria-label="Decrease seat ${player.id} life" disabled>-</button>
    <div class="life-values">
      <span class="life-value" data-life-total="${player.id}">40</span>
      <span class="poison-value" data-speed="${player.id}" aria-label="Speed 0">Speed 0</span>
      <span class="poison-value" data-poison-total="${player.id}" aria-label="0 poison counters" hidden>P 0</span>
      <span class="poison-value" data-energy-total="${player.id}" aria-label="0 energy" hidden>E 0</span>
      <span class="poison-value ticket-badge" data-ticket-total="${player.id}" aria-label="0 ticket counters" hidden>TK 0</span>
      <button type="button" class="poison-value sticker-sheets-btn" data-sticker-sheets-btn="${player.id}" aria-label="View sticker sheets" hidden>Stickers</button>
      <button type="button" class="poison-value attractions-btn" data-attractions-btn="${player.id}" aria-label="View Attractions and Junkyard" hidden>Attractions</button>
      <span class="poison-value" data-city-blessing="${player.id}" aria-label="City's Blessing" hidden>Blessing</span>
      <span class="poison-value" data-enduring-story="${player.id}" aria-label="Enduring Story" hidden>Story</span>
      <span class="poison-value" data-ring-status="${player.id}" aria-label="No Ring emblem" hidden></span>
    </div>
    <button class="life-adjust-button" type="button" data-life-seat="${player.id}" data-life-adjust="1" aria-label="Increase seat ${player.id} life" disabled>+</button>
  </div>
`
}

export function renderShellDrawersTemplate(players: Player[]): string {
  return `    <div class="subgame-banner" id="subgame-banner" data-testid="subgame-banner" role="status" hidden>
      <span class="subgame-banner-label" id="subgame-banner-label"></span>
      <button type="button" class="subgame-banner-btn" id="subgame-peek-parent-btn" data-testid="subgame-peek-parent-btn">Peek Parent Board</button>
      <button type="button" class="subgame-banner-btn is-danger" id="subgame-concede-btn" data-testid="subgame-concede-btn">Concede Subgame</button>
    </div>
    <div class="planechase-banner" id="planechase-banner" data-testid="planechase-banner" role="status" hidden>
      <span class="planechase-banner-label" id="planechase-banner-label"></span>
      <span class="planechase-die-badge" id="planechase-die-badge" data-testid="planechase-die-badge" hidden></span>
      <div class="planechase-choice-chips" id="planechase-choice-chips" data-testid="planechase-choice-chips" hidden></div>
      <button type="button" class="planechase-banner-btn" id="planechase-inspect-btn" data-testid="planechase-inspect-btn">View Plane</button>
      <button type="button" class="planechase-banner-btn is-primary" id="planechase-roll-die-btn" data-testid="planechase-roll-die-btn">Roll Planar Die (Free)</button>
    </div>
    <aside class="side-edge-tabs" aria-label="Side panels">
      <button class="side-edge-tab" id="open-judge-drawer" type="button" data-testid="judge-tab" aria-expanded="false" aria-controls="judge-drawer">
        <span>Judge</span>
        <span class="judge-tab-unread" id="judge-tab-unread" data-testid="judge-tab-unread" hidden></span>
      </button>
      <button class="side-edge-tab" id="open-game-log" type="button" data-testid="history-tab" aria-expanded="false" aria-controls="game-log-dialog">
        <span>History</span>
      </button>
      <button class="side-edge-tab" id="open-tools-drawer" type="button" data-testid="table-tab" aria-expanded="false" aria-controls="tools-drawer">
        <span>Table</span>
      </button>
    </aside>

    <aside class="judge-drawer" id="judge-drawer" data-testid="judge-drawer" aria-label="Rules Judge chat" hidden>
      <header class="tools-drawer-header judge-drawer-header">
        <div>
          <span class="eyebrow">RULES JUDGE</span>
          <h2 id="judge-heading">Ask the Judge</h2>
          <span class="judge-mode-pill" id="judge-mode-pill" data-testid="judge-mode-pill">Engine Diagnostics</span>
        </div>
        <div class="judge-header-actions">
          <button class="dialog-close" id="judge-clear-chat" data-testid="judge-clear-chat" type="button" title="Clear current Judge thread">Clear</button>
          <button class="dialog-close" id="judge-drawer-close" data-testid="judge-drawer-close" type="button" aria-label="Close Judge drawer">Close</button>
        </div>
      </header>
      <div class="judge-scope-bar" role="tablist" aria-label="Judge call visibility">
        <button class="judge-scope-btn is-active" id="judge-scope-private" data-testid="judge-scope-private" type="button" role="tab" aria-selected="true">
          Private · Only you
        </button>
        <button class="judge-scope-btn" id="judge-scope-public" data-testid="judge-scope-public" type="button" role="tab" aria-selected="false">
          <span>Public · Table</span>
          <span class="judge-unread-badge" id="judge-public-unread" data-testid="judge-public-unread" hidden></span>
        </button>
      </div>
      <p class="judge-scope-hint" id="judge-scope-hint" data-testid="judge-scope-hint"></p>
      <div class="judge-messages-wrap">
        <div class="judge-empty" id="judge-empty" data-testid="judge-empty">
          Ask about the live board state, stack timing, continuous effects, or card interactions.
          Use <strong>Private</strong> to plan around cards in your hand, or <strong>Public</strong> to share a ruling with the whole table.
        </div>
        <div class="judge-messages" id="judge-messages" data-testid="judge-messages" aria-live="polite"></div>
      </div>
      <div class="judge-composer-area">
        <div class="judge-quick-chips" id="judge-quick-chips" data-testid="judge-quick-chips"></div>
        <div class="judge-focus-chip" id="judge-focus-chip" data-testid="judge-focus-chip" hidden>
          <span>Asking about: <strong id="judge-focus-name"></strong></span>
          <button type="button" class="judge-focus-clear" id="judge-focus-clear" data-testid="judge-focus-clear" aria-label="Remove attached card">×</button>
        </div>
        <p class="judge-error" id="judge-error" data-testid="judge-error" role="alert" hidden></p>
        <form class="judge-form" id="judge-form" data-testid="judge-form">
          <textarea
            class="judge-input"
            id="judge-input"
            data-testid="judge-input"
            rows="2"
            maxlength="800"
            placeholder="Why can't I use my hideaway ability?…"
          ></textarea>
          <button class="judge-submit" id="judge-submit" data-testid="judge-submit" type="submit">Ask Privately</button>
        </form>
      </div>
    </aside>

    <aside class="tools-drawer" id="tools-drawer" data-testid="tools-drawer" aria-label="Table tools and decks" hidden>
      <header class="tools-drawer-header">
        <div class="tools-drawer-brand">
          <img class="brand-logo-img tools-drawer-logo" src="/the-mill-logo.png" alt="" aria-hidden="true" />
          <div>
            <span class="eyebrow" id="drawer-table-eyebrow">THE MILL · ROOM 7F2A</span>
            <h1 id="table-heading">Table &amp; Decks</h1>
          </div>
        </div>
        <button class="dialog-close" id="tools-drawer-close" type="button" aria-label="Close table drawer">Close</button>
      </header>
      <div class="tools-drawer-section">
        <span class="tools-section-title">TABLE CONTROLS</span>
        <div class="tools-button-grid">
          <button class="topbar-import-button" id="drawer-back-home" data-testid="drawer-back-home" type="button">← Homescreen</button>
          <button class="topbar-import-button" id="toggle-pause-table" data-testid="toggle-pause-table" type="button">Pause game</button>
          <button class="topbar-import-button" id="complete-table-btn" data-testid="complete-table-btn" type="button">Archive game</button>
          <button class="topbar-import-button" id="toggle-all-ability-badges" data-testid="toggle-all-ability-badges" type="button" aria-pressed="false" title="Show all keyword ability badges on creatures, not only added effects">Ability badges: Added</button>
        </div>
      </div>
      <div class="tools-drawer-section">
        <span class="tools-section-title">DECKS &amp; CARDS</span>
        <div class="tools-button-grid">
          <button class="topbar-import-button" id="open-deck-import" type="button" aria-label="Import a deck" disabled>
            <span aria-hidden="true">+</span> Import deck
          </button>
          <button class="topbar-import-button" id="open-saved-decks" type="button">Saved decks</button>
          <button class="topbar-import-button" id="open-add-ai" type="button" data-testid="btn-add-ai">
            <span aria-hidden="true">+</span> Add AI
          </button>
          <button class="topbar-import-button" id="open-card-lookup" type="button">Card lookup</button>
          <button class="topbar-import-button" id="open-supplemental-cards" type="button">Extra Cards</button>
          <button class="topbar-import-button" id="open-player-stats" data-testid="open-player-stats" type="button">Player stats</button>
        </div>
      </div>
      <div class="tools-drawer-section">
        <span class="tools-section-title">GAME VARIANTS</span>
        <div class="planechase-toggle-row">
          <button class="topbar-import-button" id="toggle-planechase" data-testid="toggle-planechase" type="button" aria-pressed="false">
            Planechase: Off
          </button>
          <button class="topbar-import-button" id="toggle-planechase-deck-mode" data-testid="toggle-planechase-deck-mode" type="button" hidden>
            Planar Deck: Shared
          </button>
        </div>
      </div>
      <div class="tools-drawer-section">
        <span class="tools-section-title">PLAYER STATUS &amp; COUNTERS</span>
        <div class="life-total-hub" aria-label="All seat life totals and counters">
          ${players.map(renderLifeCounter).join('')}
        </div>
      </div>
      <div class="tools-drawer-section">
        <span class="tools-section-title">LIBRARY STATUS</span>
        <output class="deck-action-status" id="deck-action-status" aria-live="polite">Take a seat to use library actions.</output>
      </div>
      <div class="tools-drawer-section tools-danger-section">
        <button class="topbar-import-button topbar-export-button" id="export-boardstate" data-testid="export-boardstate" type="button" title="Download a JSON snapshot of the current boardstate for debugging">Export boardstate</button>
        <button class="topbar-reset-button" id="reset-board" type="button" disabled>Reset board</button>
        <div class="tools-version-bar" data-testid="app-versions" aria-label="Application versions">
          <div class="tools-version-row"><span>Frontend</span><strong id="frontend-version" data-testid="frontend-version">v0.1.0</strong></div>
          <div class="tools-version-row"><span>Backend</span><strong id="backend-version" data-testid="backend-version">Connecting…</strong></div>
        </div>
        <p class="tools-legal-notice" data-testid="table-fan-content-notice">
          The Mill is unofficial Fan Content permitted under the <a href="https://company.wizards.com/en/legal/fancontentpolicy" target="_blank" rel="noopener noreferrer">Fan Content Policy</a>. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. &copy;Wizards of the Coast LLC.
        </p>
      </div>
    </aside>`
}

export function renderCatalogAndDeckDialogsTemplate(): string {
  return `  <dialog class="deck-dialog" id="deck-dialog" aria-labelledby="deck-dialog-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">DECK IMPORT</span><h2 id="deck-dialog-title">Import deck for your seat</h2></div>
        <button class="dialog-close" type="button" aria-label="Close deck import">Close</button>
      </header>
      <section class="single-card-import card-catalog-import" aria-label="Card catalog import">
        <label class="single-card-label" for="import-card-catalog">LOCAL CARD CATALOG</label>
        <div class="single-card-controls">
          <button class="load-card-button" id="import-card-catalog" type="button" disabled>Import all cards</button>
          <button class="load-card-button" id="refresh-card-catalog" type="button" hidden disabled>Refresh catalog</button>
        </div>
        <output class="loader-status" id="card-catalog-status" aria-live="polite">Card catalog not imported.</output>
      </section>
      <section class="single-card-import card-images-sync" aria-label="Local card images">
        <label class="single-card-label" for="card-images-sets">LOCAL CARD IMAGES (.WEBP)</label>
        <div class="single-card-controls">
          <input class="card-name-input" id="card-images-sets" type="text" maxlength="120" placeholder="Optional sets (e.g. trk, trc) — blank for all" aria-label="Optional set codes for card image download" />
          <button class="load-card-button" id="sync-card-images" type="button" disabled>Download images</button>
          <button class="load-card-button" id="cancel-card-images-sync" type="button" hidden disabled>Stop</button>
        </div>
        <output class="loader-status" id="card-images-status" aria-live="polite">Checking local card images...</output>
      </section>
      <div class="single-card-import">
        <label class="single-card-label" for="deck-name">DECK NAME</label>
        <div class="single-card-controls">
          <input class="card-name-input" id="deck-name" type="text" maxlength="100" placeholder="Name this deck" aria-label="Deck name" />
        </div>
      </div>
      <form class="single-card-import" id="deck-url-import-form">
        <label class="single-card-label" for="deck-url">DECK URL</label>
        <div class="single-card-controls">
          <input class="card-name-input" id="deck-url" type="url" required placeholder="Moxfield or Archidekt deck URL" aria-label="Deck URL" />
          <button class="load-card-button" type="submit" disabled>Load deck</button>
        </div>
      </form>
      <form id="deck-import-form">
        <label class="decklist-label" for="decklist-input">DECKLIST</label>
        <textarea class="decklist-input" id="decklist-input" spellcheck="false" placeholder="Paste a decklist (e.g. 1 Sol Ring)..." required></textarea>
        <div class="deck-dialog-actions">
          <output class="deck-import-status" id="deck-import-status" aria-live="polite">Paste a decklist or load from a URL.</output>
          <button class="deck-submit-button" type="submit">Import deck</button>
        </div>
      </form>
    </section>
  </dialog>
  <dialog class="deck-dialog library-search-dialog card-lookup-dialog" id="card-lookup-dialog" aria-labelledby="card-lookup-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow" id="card-lookup-eyebrow">LOCAL CARD DATABASE</span><h2 id="card-lookup-title">Card lookup</h2></div>
        <button class="dialog-close" id="card-lookup-close" type="button" aria-label="Close card lookup">Close</button>
      </header>
      <form class="single-card-import card-lookup-search" id="card-lookup-form" role="search">
        <label class="single-card-label" for="card-lookup-input">SEARCH CARDS</label>
        <input class="card-name-input" id="card-lookup-input" type="search" autocomplete="off" placeholder="Type a card name" aria-label="Search the local card database" />
      </form>
      <output class="library-search-status" id="card-lookup-status" aria-live="polite">Type at least 2 characters to search.</output>
      <div class="library-search-results card-lookup-results" id="card-lookup-results" aria-label="Card search results"></div>
      <div class="card-lookup-selection">
        <output class="loader-status" id="card-lookup-selection-status" aria-live="polite">Select a card to import it.</output>
        <button class="load-card-button" id="import-selected-card" type="button" disabled>Import selected card</button>
      </div>
    </section>
  </dialog>
  <dialog class="deck-dialog library-search-dialog saved-decks-dialog" id="saved-decks-dialog" aria-labelledby="saved-decks-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">LOCAL LIBRARY</span><h2 id="saved-decks-title">Saved decks</h2></div>
        <button class="dialog-close" id="saved-decks-close" type="button" aria-label="Close saved decks">Close</button>
      </header>
      <output class="library-search-status" id="saved-decks-status" aria-live="polite">Loading saved decks...</output>
      <div class="saved-deck-player-tabs" id="saved-deck-player-tabs" role="tablist" aria-label="Player names"></div>
      <div class="saved-deck-list" id="saved-deck-list" aria-label="Saved decks"></div>
    </section>
  </dialog>
  <dialog class="deck-dialog game-log-dialog" id="game-log-dialog" aria-labelledby="game-log-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">TABLE ACTIVITY</span><h2 id="game-log-title">Game log</h2></div>
        <button class="dialog-close" id="game-log-close" type="button" aria-label="Close game log">Close</button>
      </header>
      <p class="game-log-empty" id="game-log-empty">No actions yet.</p>
      <ol class="game-log-entries" id="game-log-entries" aria-live="polite" aria-relevant="additions text"></ol>
    </section>
  </dialog>
  <dialog class="deck-dialog library-search-dialog saved-deck-new-player-dialog" id="saved-deck-new-player-dialog" aria-labelledby="saved-deck-new-player-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">NEW PLAYER</span><h2 id="saved-deck-new-player-title">Assign to a new name</h2></div>
        <button class="dialog-close" id="saved-deck-new-player-close" type="button" aria-label="Close new player dialog">Close</button>
      </header>
      <form class="saved-deck-new-player-form" id="saved-deck-new-player-form">
        <label class="supplemental-filter-control" for="saved-deck-new-player-name">
          <span class="single-card-label">PLAYER NAME</span>
          <input class="card-name-input" id="saved-deck-new-player-name" type="text" maxlength="80" autocomplete="off" required />
        </label>
        <output class="library-search-status" id="saved-deck-new-player-status" aria-live="polite"></output>
        <div class="saved-deck-new-player-actions">
          <button class="dialog-close" id="saved-deck-new-player-cancel" type="button">Cancel</button>
          <button class="load-card-button" type="submit">Assign deck</button>
        </div>
      </form>
    </section>
  </dialog>
  <dialog class="deck-dialog library-search-dialog saved-deck-detail-dialog" id="saved-deck-detail-dialog" aria-labelledby="saved-deck-detail-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">SAVED DECK</span><h2 id="saved-deck-detail-title">Decklist</h2></div>
        <div class="saved-deck-detail-actions">
          <button class="saved-deck-delete-button" id="saved-deck-detail-delete" data-testid="saved-deck-detail-delete" type="button">Delete deck</button>
          <button class="dialog-close" id="saved-deck-detail-close" type="button" aria-label="Close saved decklist">Close</button>
        </div>
      </header>
      <div class="saved-deck-filters">
        <label class="supplemental-filter-control" for="saved-deck-card-filter">
          <span class="single-card-label">SEARCH</span>
          <input class="card-name-input" id="saved-deck-card-filter" type="search" autocomplete="off" placeholder="Name or type" />
        </label>
      </div>
      <output class="library-search-status" id="saved-deck-card-status" aria-live="polite"></output>
      <div class="library-search-results" id="saved-deck-card-results" aria-label="Saved deck cards"></div>
    </section>
  </dialog>
  <dialog class="deck-dialog public-zone-dialog" id="public-zone-dialog" aria-labelledby="public-zone-dialog-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">PUBLIC ZONE</span><h2 id="public-zone-dialog-title">Graveyard</h2></div>
        <div class="public-zone-dialog-actions">
          <button class="dialog-close" id="public-zone-dialog-close" type="button" aria-label="Close public zone">Close</button>
        </div>
      </header>
      <div class="public-zone-card-list" id="public-zone-card-list"></div>
    </section>
  </dialog>
  <dialog class="deck-dialog library-search-dialog player-stats-dialog" id="player-stats-dialog" data-testid="player-stats-dialog" aria-labelledby="player-stats-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">CAREER STATS</span><h2 id="player-stats-title">Player statistics</h2></div>
        <div class="saved-deck-detail-actions">
          <button class="dialog-close" id="player-stats-refresh" type="button" aria-label="Refresh player statistics">Refresh</button>
          <button class="dialog-close" id="player-stats-close" type="button" aria-label="Close player statistics">Close</button>
        </div>
      </header>
      <output class="library-search-status" id="player-stats-status" aria-live="polite">Loading player statistics...</output>
      <div class="player-stats-list" id="player-stats-list" data-testid="player-stats-list" aria-label="Player statistics"></div>
    </section>
  </dialog>`
}
