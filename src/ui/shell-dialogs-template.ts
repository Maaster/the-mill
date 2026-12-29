export function renderGameplayDialogsTemplate(): string {
  return `  <dialog class="deck-dialog combat-choice-dialog" id="combat-choice-dialog" aria-labelledby="combat-choice-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">COMBAT</span><h2 id="combat-choice-title">Choose a player</h2></div>
        <div class="dialog-header-actions">
          <button type="button" id="combat-choice-close" aria-label="Close combat choice">×</button>
        </div>
      </header>
      <form id="combat-choice-form">
        <label class="deck-action-title" id="combat-choice-label" for="combat-choice-select">Choose a player</label>
        <div class="combat-attacker-gallery" id="combat-attacker-gallery" role="listbox" aria-label="Attacking creatures" hidden></div>
        <select id="combat-choice-select" required></select>
        <label class="deck-action-title" id="combat-enlist-label" for="combat-enlist-select" hidden>Enlist a creature (optional)</label>
        <select id="combat-enlist-select" hidden></select>
        <label class="deck-action-title" id="combat-sacrifice-label" for="combat-sacrifice-select" hidden>Sacrifice a permanent to attack</label>
        <select id="combat-sacrifice-select" hidden></select>
        <label id="combat-exert-option" hidden>
          <input type="checkbox" id="combat-exert" />
          Exert it as it attacks (it won't untap during your next untap step)
        </label>
        <label class="deck-action-title" id="combat-band-label" for="combat-band-select" hidden>Join an attacking band (optional)</label>
        <select id="combat-band-select" hidden></select>
        <output class="deck-action-status" id="combat-choice-status" aria-live="polite"></output>
        <div class="deck-dialog-actions">
          <button type="button" id="combat-choice-cancel">Cancel</button>
          <button type="submit" id="combat-choice-submit">Confirm</button>
        </div>
      </form>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog unified-decision-dialog" id="land-mana-choice-dialog" aria-labelledby="land-mana-choice-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">DECISION</span><h2 id="land-mana-choice-title">Choose mana output</h2></div>
        <div class="dialog-header-actions">
          <button type="button" id="land-mana-choice-close" aria-label="Cancel mana choice">×</button>
        </div>
      </header>
      <form id="land-mana-choice-form">
        <label class="deck-action-title" id="land-mana-choice-label" for="land-mana-choice-select">Choose one mana ability this land can produce</label>
        <select id="land-mana-choice-select" required></select>
        <label class="deck-action-title" id="land-mana-creature-label" for="land-mana-creature-select" hidden>Choose an untapped creature you control to tap</label>
        <select id="land-mana-creature-select" hidden></select>
        <output class="deck-action-status" id="land-mana-choice-status" aria-live="polite"></output>
        <div class="deck-dialog-actions">
          <button type="button" id="land-mana-choice-cancel">Cancel</button>
          <button type="submit" id="land-mana-choice-submit">Confirm</button>
        </div>
      </form>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog" id="land-entry-choice-dialog" aria-labelledby="land-entry-choice-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">DECISION</span><h2 id="land-entry-choice-title">Choose a land entry option</h2></div>
        <div class="dialog-header-actions">
          <button type="button" id="land-entry-choice-close" aria-label="Cancel land entry choice">×</button>
        </div>
      </header>
      <form id="land-entry-choice-form">
        <label class="deck-action-title" id="land-entry-choice-label" for="land-entry-choice-select">Choose an option</label>
        <select id="land-entry-choice-select" required></select>
        <output class="deck-action-status" id="land-entry-choice-status" aria-live="polite"></output>
        <div class="deck-dialog-actions">
          <button type="button" id="land-entry-choice-cancel">Cancel</button>
          <button type="button" id="land-entry-choice-decline">Decline</button>
          <button type="submit" id="land-entry-choice-submit">Confirm</button>
        </div>
      </form>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog unified-decision-dialog" id="rules-cast-dialog" aria-labelledby="rules-cast-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">RULES CASTING</span><h2 id="rules-cast-title">Choose a target</h2></div>
        <div class="dialog-header-actions">
          <button class="dialog-hide-button" id="rules-cast-hide" data-testid="dialog-hide-button" type="button" aria-label="Hide prompt to inspect battlefield">Hide</button>
          <button class="dialog-close" id="rules-cast-close" type="button" aria-label="Cancel casting">Cancel</button>
        </div>
      </header>
      <p class="rules-cast-prompt" id="rules-cast-prompt"></p>
      <div class="rules-cast-costs rules-cast-dynamic-options" id="rules-cast-dynamic-options" hidden></div>
      <div class="rules-cast-targets" id="rules-cast-targets" role="group" aria-label="Legal spell targets"></div>
      <output class="deck-action-status" id="rules-cast-status" aria-live="polite"></output>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog" id="combat-order-dialog" aria-labelledby="combat-order-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">COMBAT</span><h2 id="combat-order-title">Order blockers</h2></div>
        <div class="dialog-header-actions">
          <button type="button" id="combat-order-close" aria-label="Close blocker order">×</button>
        </div>
      </header>
      <label class="deck-action-title" for="combat-order-attacker">Attacking creature</label>
      <select id="combat-order-attacker"></select>
      <ol id="combat-order-list" class="combat-order-list" aria-label="Blockers in damage order"></ol>
      <output id="combat-order-status" class="deck-action-status" aria-live="polite"></output>
      <div class="deck-dialog-actions">
        <button type="button" id="combat-order-cancel">Cancel</button>
        <button type="button" id="combat-order-save">Save order</button>
      </div>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog" id="camouflage-piles-dialog" data-testid="camouflage-piles-dialog" aria-labelledby="camouflage-piles-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">CAMOUFLAGE</span><h2 id="camouflage-piles-title">Assign Blocker Piles</h2></div>
        <div class="dialog-header-actions">
          <button type="button" id="camouflage-piles-close" aria-label="Close Camouflage pile assignment">×</button>
        </div>
      </header>
      <form id="camouflage-piles-form">
        <p class="deck-action-title" id="camouflage-piles-summary"></p>
        <div class="camouflage-piles-list" id="camouflage-piles-list" data-testid="camouflage-piles-list"></div>
        <output class="deck-action-status" id="camouflage-piles-status" aria-live="polite"></output>
        <div class="deck-dialog-actions">
          <button type="button" id="camouflage-piles-cancel">Cancel</button>
          <button type="submit" class="load-card-button" id="camouflage-piles-submit" data-testid="camouflage-piles-submit">Confirm Piles</button>
        </div>
      </form>
    </section>
  </dialog>
  <dialog class="deck-dialog library-search-dialog" id="library-search-dialog" aria-labelledby="library-search-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow" id="library-search-eyebrow">SEARCH</span><h2 id="library-search-title">Search library</h2></div>
        <div class="dialog-header-actions">
          <button class="dialog-close" id="library-search-close" type="button" aria-label="Close library search">Close</button>
        </div>
      </header>
      <label class="single-card-label" for="library-search-filter">FILTER CARDS</label>
      <input class="card-name-input library-search-input" id="library-search-filter" type="search" autocomplete="off" placeholder="Name, type, or subtype" />
      <output class="library-search-status" id="library-search-status" aria-live="polite">Loading library...</output>
      <div class="library-search-results" id="library-search-results" aria-label="Library cards"></div>
    </section>
  </dialog>
  <dialog class="deck-dialog library-search-dialog supplemental-dialog" id="supplemental-dialog" aria-labelledby="supplemental-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">CARD CATALOG</span><h2 id="supplemental-title">Supplemental cards</h2></div>
        <div class="dialog-header-actions">
          <button class="dialog-close" id="supplemental-close" type="button" aria-label="Close supplemental cards">Close</button>
        </div>
      </header>
      <div class="supplemental-filters">
        <label class="supplemental-filter-control" for="supplemental-type-filter">
          <span class="single-card-label">CARD TYPE</span>
          <select class="card-name-input" id="supplemental-type-filter">
            <option value="all">All types</option>
            <option value="counter">Counter</option>
            <option value="conspiracy">Conspiracy</option>
            <option value="dungeon">Dungeon</option>
            <option value="phenomenon">Phenomenon</option>
            <option value="plane">Plane</option>
            <option value="scheme">Scheme</option>
            <option value="vanguard">Vanguard</option>
          </select>
        </label>
        <label class="supplemental-filter-control" for="supplemental-card-filter">
          <span class="single-card-label">SEARCH</span>
          <input class="card-name-input" id="supplemental-card-filter" type="search" autocomplete="off" placeholder="Name or type" />
        </label>
      </div>
      <output class="library-search-status" id="supplemental-card-status" aria-live="polite">Loading supplemental cards...</output>
      <div class="library-search-results" id="supplemental-card-results" aria-label="Supplemental cards"></div>
    </section>
  </dialog>
  <dialog class="deck-dialog dungeon-room-dialog" id="dungeon-room-dialog" aria-labelledby="dungeon-room-title">
    <section class="deck-dialog-panel dungeon-room-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow" id="dungeon-room-owner">DUNGEON</span><h2 id="dungeon-room-title">Dungeon rooms</h2></div>
        <div class="dialog-header-actions">
          <button class="dialog-close" id="dungeon-room-close" type="button" aria-label="Close Dungeon view">Close</button>
        </div>
      </header>
      <div class="dungeon-room-content">
        <img class="dungeon-room-card-image" id="dungeon-room-image" alt="" />
        <div class="dungeon-room-list" id="dungeon-room-list" aria-label="Dungeon rooms"></div>
      </div>
      <output class="dungeon-room-status" id="dungeon-room-status" aria-live="polite"></output>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog unified-decision-dialog discover-dialog" id="discover-dialog" aria-labelledby="discover-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">DECISION</span><h2 id="discover-title">Discover</h2></div>
        <div class="dialog-header-actions">
          <button class="dialog-close" id="discover-close" type="button">Close</button>
        </div>
      </header>
      <form class="discover-form" id="discover-form">
        <label class="single-card-label" for="discover-mana-value">MANA VALUE X</label>
        <div class="single-card-controls">
          <input class="card-name-input" id="discover-mana-value" type="number" min="0" max="1000" step="1" value="0" required />
          <button class="load-card-button" type="submit">Discover</button>
        </div>
      </form>
      <output class="discover-status" id="discover-status" aria-live="polite">Exile from the top until a nonland card with mana value X or less is found.</output>
      <article class="discover-result unified-feature-card-box" id="discover-result" hidden>
        <img class="discover-card-image" id="discover-card-image" alt="" />
        <div class="discover-result-details unified-feature-card-meta">
          <strong class="unified-feature-card-name" id="discover-card-name"></strong>
          <span class="unified-feature-card-sub" id="discover-card-type"></span>
        </div>
      </article>
      <p class="discover-cast-note" id="discover-cast-note">Casting is simplified: all cards enter the battlefield without resolving spell effects.</p>
      <div class="discover-choices" id="discover-choices" hidden>
        <button class="load-card-button" type="button" data-discover-choice="cast">Cast</button>
        <button class="dialog-close" type="button" data-discover-choice="hand">Put into hand</button>
      </div>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog unified-decision-dialog unified-search-dialog landcycling-dialog" id="landcycling-dialog" aria-labelledby="landcycling-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow" id="landcycling-eyebrow">SEARCH</span><h2 id="landcycling-title">Choose a card</h2></div>
        <div class="dialog-header-actions">
          <button class="dialog-hide-button" id="landcycling-hide" data-testid="dialog-hide-button" type="button" aria-label="Hide prompt to inspect battlefield">Hide</button>
        </div>
      </header>
      <output class="discover-status" id="landcycling-status" aria-live="polite"></output>
      <input class="unified-search-filter" id="landcycling-filter" data-testid="unified-search-filter" type="search" autocomplete="off" placeholder="Filter legal cards by name..." aria-label="Filter legal search targets" hidden />
      <div class="combat-attacker-gallery landcycling-card-choices" id="landcycling-card-choices" role="group" aria-label="Matching legal cards"></div>
      <div class="discover-choices target-gallery-actions">
        <button class="rules-cast-target dialog-close" id="landcycling-fail-to-find" type="button">Fail to find</button>
        <button class="rules-cast-target dialog-close" id="landcycling-decline-search" type="button" hidden>Don't search</button>
      </div>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog unified-decision-dialog" id="keyword-choice-dialog" aria-labelledby="keyword-choice-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">RULES CHOICE</span><h2 id="keyword-choice-title">Choose an option</h2></div>
        <div class="dialog-header-actions">
          <button class="dialog-hide-button" id="keyword-choice-hide" data-testid="dialog-hide-button" type="button" aria-label="Hide prompt to inspect battlefield">Hide</button>
        </div>
      </header>
      <output class="discover-status" id="keyword-choice-prompt" aria-live="polite"></output>
      <div class="rules-cast-targets" id="keyword-choice-options"></div>
      <output class="discover-status" id="keyword-choice-status" aria-live="polite"></output>
    </section>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog unified-decision-dialog auto-tap-dialog" id="auto-tap-dialog" data-testid="auto-tap-dialog" aria-labelledby="auto-tap-title">
    <section class="deck-dialog-panel">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">DECISION</span><h2 id="auto-tap-title">Choose lands to tap</h2></div>
        <div class="dialog-header-actions">
          <button class="dialog-close" id="auto-tap-close" type="button" aria-label="Cancel mana selection">Cancel</button>
        </div>
      </header>
      <output class="auto-tap-summary" id="auto-tap-summary" data-testid="auto-tap-summary" aria-live="polite"></output>
      <div class="auto-tap-sources" id="auto-tap-sources" data-testid="auto-tap-sources"></div>
      <div class="deck-dialog-actions">
        <button type="button" id="auto-tap-cancel">Cancel</button>
        <div class="auto-tap-right-actions">
          <button type="button" id="auto-tap-autopick" data-testid="auto-tap-autopick">Auto-pick</button>
          <button type="button" class="load-card-button" id="auto-tap-confirm" data-testid="auto-tap-confirm" disabled>Tap &amp; Cast</button>
        </div>
      </div>
    </section>
  </dialog>`
}

export function renderSeatAndInspectDialogsTemplate(): string {
  return `  <dialog class="deck-dialog combat-choice-dialog seat-name-dialog" id="seat-name-dialog" data-testid="seat-name-dialog" aria-labelledby="seat-name-title">
    <form class="deck-dialog-panel" id="seat-name-form" method="dialog">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow" id="seat-name-eyebrow">PLAYER NAME</span><h2 id="seat-name-title">Take Seat</h2></div>
        <button class="dialog-close" id="seat-name-close" type="button" aria-label="Close player name dialog">Close</button>
      </header>
      <div class="single-card-import">
        <label class="single-card-label" for="seat-name-input">YOUR NAME (PERSISTS FOR FUTURE GAMES &amp; STATS)</label>
        <input class="card-name-input" id="seat-name-input" data-testid="seat-name-input" type="text" maxlength="40" autocomplete="nickname" placeholder="Enter your name (optional)" />
      </div>
      <div class="seat-name-suggestions-wrap" id="seat-name-suggestions-wrap" hidden>
        <span class="single-card-label">RETURNING PLAYERS</span>
        <div class="seat-name-suggestions" id="seat-name-suggestions" data-testid="seat-name-suggestions"></div>
      </div>
      <output class="loader-status" id="seat-name-status" aria-live="polite"></output>
      <div class="deck-dialog-actions">
        <button type="button" id="seat-name-cancel" data-testid="seat-name-cancel">Cancel</button>
        <button type="submit" class="load-card-button" id="seat-name-submit" data-testid="seat-name-submit">Take seat</button>
      </div>
    </form>
  </dialog>
  <dialog class="deck-dialog combat-choice-dialog" id="ai-seat-dialog" data-testid="ai-seat-dialog" aria-labelledby="ai-seat-title">
    <form class="deck-dialog-panel" id="ai-seat-form" method="dialog">
      <header class="deck-dialog-heading">
        <div><span class="eyebrow">AI OPPONENT</span><h2 id="ai-seat-title">Add AI opponent</h2></div>
        <button class="dialog-close" id="ai-seat-close" type="button" aria-label="Close AI opponent setup">Close</button>
      </header>
      <div class="single-card-import">
        <label class="single-card-label" for="ai-seat-select">SEAT</label>
        <select class="card-name-input" id="ai-seat-select" data-testid="ai-seat-select"></select>
      </div>
      <div class="single-card-import">
        <label class="single-card-label" for="ai-deck-select">DECK</label>
        <select class="card-name-input" id="ai-deck-select" data-testid="ai-deck-select">
          <option value="random">Random Commander deck</option>
        </select>
      </div>
      <div class="single-card-import">
        <label class="single-card-label" for="ai-difficulty-select">DIFFICULTY</label>
        <select class="card-name-input" id="ai-difficulty-select" data-testid="ai-difficulty-select">
          <option value="easy">Easy — Casual</option>
          <option value="medium" selected>Medium — Tactical</option>
          <option value="hard">Hard — Lookahead</option>
        </select>
      </div>
      <div class="single-card-import">
        <label class="single-card-label" for="ai-seat-name">AI NAME (OPTIONAL)</label>
        <input class="card-name-input" id="ai-seat-name" type="text" maxlength="32" placeholder="Leave blank to use deck name" />
      </div>
      <output class="loader-status" id="ai-seat-status" aria-live="polite"></output>
      <div class="deck-dialog-actions">
        <button type="button" id="ai-seat-cancel">Cancel</button>
        <button type="submit" class="load-card-button" id="ai-seat-submit" data-testid="confirm-add-ai">Add AI Opponent</button>
      </div>
    </form>
  </dialog>
  <dialog class="deck-dialog card-inspect-dialog" id="card-inspect-dialog" data-testid="card-inspect-dialog" aria-labelledby="card-inspect-title">
    <section class="deck-dialog-panel card-inspect-panel">
      <header class="deck-dialog-heading">
        <div>
          <span class="eyebrow">CARD INSPECTOR</span>
          <h2 id="card-inspect-title">Card details</h2>
        </div>
        <div class="card-inspect-header-actions">
          <button type="button" class="dialog-close" id="card-inspect-back" hidden>← Back</button>
          <button type="button" class="dialog-close" id="card-inspect-flip" hidden>Show back face</button>
          <button type="button" class="dialog-close" id="card-inspect-ask-judge" data-testid="card-inspect-ask-judge" hidden>Ask Judge</button>
          <button type="button" class="dialog-close" id="card-inspect-close" aria-label="Close card inspector">Close</button>
        </div>
      </header>
      <div class="card-inspect-body">
        <div class="card-inspect-art">
          <img id="card-inspect-image" alt="" />
        </div>
        <div class="card-inspect-details" id="card-inspect-details" data-testid="card-inspect-details"></div>
      </div>
    </section>
  </dialog>
  <dialog class="deck-dialog sticker-sheets-dialog" id="sticker-sheets-dialog" aria-labelledby="sticker-sheets-title">
    <section class="deck-dialog-panel sticker-sheets-panel">
      <header class="deck-dialog-heading">
        <div>
          <span class="eyebrow">STICKER SHEETS</span>
          <h2 id="sticker-sheets-title">Active Sticker Sheets</h2>
        </div>
        <button type="button" class="dialog-close" id="sticker-sheets-close" aria-label="Close sticker sheets">Close</button>
      </header>
      <div class="sticker-sheets-grid" id="sticker-sheets-grid" data-testid="sticker-sheets-grid"></div>
    </section>
  </dialog>
  <dialog class="deck-dialog attractions-dialog" id="attractions-dialog" aria-labelledby="attractions-dialog-title">
    <section class="deck-dialog-panel attractions-panel">
      <header class="deck-dialog-heading">
        <div>
          <span class="eyebrow">ASTROTORIUM ATTRACTIONS</span>
          <h2 id="attractions-dialog-title">Attractions &amp; Junkyard</h2>
        </div>
        <button type="button" class="dialog-close" id="attractions-dialog-close" aria-label="Close Attractions">Close</button>
      </header>
      <div class="attractions-dialog-body" id="attractions-dialog-body" data-testid="attractions-dialog-body"></div>
    </section>
  </dialog>
  <dialog class="deck-dialog parent-board-dialog" id="parent-board-dialog" aria-labelledby="parent-board-title">
    <section class="deck-dialog-panel parent-board-panel">
      <header class="deck-dialog-heading">
        <div>
          <span class="eyebrow">SUSPENDED PARENT GAME</span>
          <h2 id="parent-board-title">Parent Game Boardstate</h2>
        </div>
        <button type="button" class="dialog-close" id="parent-board-close" aria-label="Close parent board preview">Close</button>
      </header>
      <div class="parent-board-body" id="parent-board-body" data-testid="parent-board-body"></div>
    </section>
  </dialog>
  <dialog class="deck-dialog planechase-dialog" id="planechase-dialog" aria-labelledby="planechase-dialog-title">
    <section class="deck-dialog-panel planechase-panel">
      <header class="deck-dialog-heading">
        <div>
          <span class="eyebrow">PLANECHASE · COMMAND ZONE</span>
          <h2 id="planechase-dialog-title">Active Plane</h2>
        </div>
        <button type="button" class="dialog-close" id="planechase-dialog-close" aria-label="Close Planechase view">Close</button>
      </header>
      <div class="planechase-dialog-body" id="planechase-dialog-body" data-testid="planechase-dialog-body"></div>
    </section>
  </dialog>`
}
