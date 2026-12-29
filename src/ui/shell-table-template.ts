import { manaColors, type Player } from '../models.ts'
import { renderPhaseTrackMarkup } from './phase-bar.ts'

function renderPlayer(player: Player, allPlayers: Player[]): string {
  return `
  <article class="player-panel is-hidden-seat" data-player-id="${player.id}" data-view-role="hidden" data-testid="player-panel-${player.id}" style="--seat-color: var(--${player.color})" aria-label="Open ${player.seat}" hidden>
    <div class="player-zones">
      <div class="command-zone-strip" aria-label="${player.seat} Commander and Partner zones">
        <section class="zone command-zone" data-command-zone="commander" data-seat-id="${player.id}" aria-label="${player.seat} Commander zone">
          <div class="command-zone-heading">
            <span class="command-zone-label">Command</span>
            <button class="command-zone-counter" type="button" data-command-counter="commander-${player.id}" aria-label="${player.seat} Commander count: 0" title="Left-click or press Up to add 2; right-click or press Down to subtract 2.">0</button>
          </div>
          <div class="command-zone-slot" data-command-slot="commander-${player.id}"><span class="command-zone-empty">Empty</span></div>
        </section>
        <section class="zone command-zone command-zone-partner" data-command-zone="companion" data-seat-id="${player.id}" aria-label="${player.seat} Partner zone">
          <div class="command-zone-heading">
            <span class="command-zone-label">Partner</span>
            <button class="command-zone-counter" type="button" data-command-counter="partner-${player.id}" aria-label="${player.seat} Partner count: 0" title="Left-click or press Up to add 2; right-click or press Down to subtract 2.">0</button>
          </div>
          <div class="command-zone-slot" data-command-slot="companion-${player.id}"><span class="command-zone-empty">Empty</span></div>
        </section>
        <section class="zone command-zone command-zone-companion-extra" data-command-zone="companion-extra" data-seat-id="${player.id}" aria-label="${player.seat} Companion zone" hidden>
          <div class="command-zone-heading">
            <span class="command-zone-label">Companion</span>
          </div>
          <div class="command-zone-slot" data-command-slot="companion-extra-${player.id}"><span class="command-zone-empty">Empty</span></div>
        </section>
      </div>

      <section class="zone battlefield-zone" aria-label="Battlefield">
        <div class="zone-heading battlefield-heading">
          <div class="battlefield-controls">
            <span class="battlefield-seat-pill" data-seat-pill="${player.id}">${player.seat}</span>
            <span class="you-tag" data-you-tag="${player.id}" hidden>YOU</span>
            <button class="seat-rename-button" type="button" data-rename-seat="${player.id}" data-testid="rename-seat-${player.id}" title="Change your player name" hidden>Rename</button>
            <span class="eliminated-tag" data-eliminated-tag="${player.id}" hidden>ELIMINATED</span>
            <button class="seat-button" type="button" data-seat-action="${player.id}" data-state="open" disabled>Take seat</button>
          </div>
          <div class="battlefield-toolbar-right">
            <div class="mana-counter-row" role="group" aria-label="${player.seat} mana counters">
              <span class="mana-counter-label">Mana</span>
              ${manaColors.map((color) => `<button class="mana-counter" type="button" data-mana-counter="${color.id}-${player.id}" data-mana-color="${color.id}" aria-label="${player.seat} ${color.label} mana: 0" title="${color.label} mana: left-click or press Up to add 1; right-click or press Down to subtract 1."><span data-mana-value="${color.id}-${player.id}">0</span></button>`).join('')}
              <button class="mana-counter" type="button" data-mana-counter="colorless-${player.id}" data-mana-color="colorless" aria-label="${player.seat} Colorless mana: 0" title="Colorless mana: left-click or press Up to add 1; right-click or press Down to subtract 1."><span data-mana-value="colorless-${player.id}">0</span></button>
            </div>
            <section class="commander-damage-tracker" data-commander-damage-seat="${player.id}" role="group" aria-label="${player.seat} commander damage received">
              <span class="commander-damage-title">CMD</span>
              <div class="commander-damage-list">
                ${allPlayers.filter((source) => source.id !== player.id).map((source) => `
                  <div class="commander-damage-opponent" data-damage-source="${source.id}" style="--damage-source-color: var(--${source.color})">
                    <span class="commander-damage-source" title="${source.seat}" aria-hidden="true"></span>
                    <button class="commander-damage-counter" type="button" data-damage-target="${player.id}" data-damage-source="${source.id}" data-damage-kind="commander" aria-label="${source.seat} Commander damage to ${player.seat}: 0. Left-click or press Up to add 1; right-click or press Down to subtract 1." title="${source.seat} Commander damage: left-click/Up +1; right-click/Down -1."><span data-damage-value="${player.id}-${source.id}-commander">0</span></button>
                  </div>`).join('')}
              </div>
            </section>
            <div class="seat-player-counters-inline" data-seat-player-counters="${player.id}" role="group" aria-label="${player.seat} player counters" hidden></div>
          </div>
        </div>
        <div class="battlefield-surface" data-battlefield="${player.id}" data-testid="battlefield-${player.id}" aria-label="${player.seat} battlefield"></div>
      </section>

      <aside class="utility-zones" aria-label="Zone rail">
        <button class="zone rail-zone public-zone-button" type="button" data-public-zone-open="${player.id}" data-public-zone="exile" data-testid="zone-exile-${player.id}" aria-label="View ${player.seat} exile">
          <img class="rail-zone-preview" data-public-zone-preview="exile-${player.id}" alt="" hidden />
          <span class="small-zone-label">Exile</span>
          <span class="small-zone-value" data-exile-count="${player.id}">0</span>
          <span class="zone-view-indicators" data-zone-view-indicators="exile-${player.id}" hidden aria-hidden="true"></span>
        </button>
        <button class="zone rail-zone public-zone-button" type="button" data-public-zone-open="${player.id}" data-public-zone="graveyard" data-testid="zone-graveyard-${player.id}" aria-label="View ${player.seat} graveyard">
          <img class="rail-zone-preview" data-public-zone-preview="graveyard-${player.id}" alt="" hidden />
          <span class="small-zone-label">Graveyard</span>
          <span class="small-zone-value" data-graveyard-count="${player.id}">0</span>
          <span class="zone-view-indicators" data-zone-view-indicators="graveyard-${player.id}" hidden aria-hidden="true"></span>
        </button>
        <button class="zone rail-zone public-zone-button" type="button" data-public-zone-open="${player.id}" data-public-zone="phased-out" data-testid="zone-phased-out-${player.id}" aria-label="View ${player.seat} phased-out cards">
          <span class="small-zone-label">Phased out</span>
          <span class="small-zone-value" data-phased-out-count="${player.id}">0</span>
        </button>
        <section class="zone rail-zone library-zone" data-library-zone="${player.id}" data-testid="zone-library-${player.id}" aria-label="${player.seat} library" aria-haspopup="menu" aria-controls="library-context-menu" tabindex="-1">
          <span class="zone-view-indicators" data-zone-view-indicators="library-${player.id}" hidden aria-hidden="true"></span>
          <div class="library-zone-body">
            <button class="library-top-card" data-library-top-card="${player.id}" type="button" hidden></button>
            <div class="deck-stack" data-library-stack="${player.id}" role="img" aria-label="Right-click for library options, including drawing from the bottom; drag the top card to your hand to draw or to a battlefield facedown" title="Right-click for library options, including drawing from the bottom; drag to your hand to draw or to a battlefield to play facedown" draggable="false"><span></span><span></span><span></span></div>
          </div>
          <div class="rail-library-meta"><span class="small-zone-label">Library</span><span class="small-zone-value zone-count" data-deck-count="${player.id}">0</span></div>
        </section>
        <section class="zone rail-zone library-zone supplemental-library-zone" data-special-library-zone="${player.id}" aria-label="${player.seat} Attraction and Contraption decks" hidden>
          <div class="zone-heading"><span data-special-deck-label="${player.id}">Extra decks</span><span class="zone-count" data-special-deck-count="${player.id}">0</span></div>
          <div class="supplemental-library-stacks" data-supplemental-stacks="${player.id}"></div>
        </section>
        <span class="sr-only" data-hand-count="${player.id}">0</span>
      </aside>
    </div>
  </article>
`
}

export function renderTableArenaTemplate(players: Player[]): string {
  return `    <header class="table-hud-top">
      <div class="hud-left">
        <button class="hud-home-btn" id="back-to-homescreen" data-testid="back-to-homescreen" type="button" title="Return to Homescreen lobby">← Lobby</button>
        <div class="brand-badge" data-testid="brand-badge" title="The Mill">
          <img class="brand-logo-img" src="/the-mill-logo.png" alt="" aria-hidden="true" />
          <span class="brand-badge-title">The Mill</span>
        </div>
        <div class="table-status-pill" id="table-status-pill" data-testid="table-status-pill" data-status="active">
          <span class="table-name-badge" id="table-name-badge" data-testid="table-name-badge">Main Table</span>
          <span class="table-status-label" id="table-status-label" data-testid="table-status-label">Active</span>
        </div>
        <div class="turn-status-pill" data-testid="turn-status-pill" aria-live="polite">
          <span class="status-dot" id="connection-dot" data-state="offline" title="Connection status"></span>
          <strong class="turn-player" id="turn-player">Waiting for a player</strong>
          <span class="hud-sep" aria-hidden="true">·</span>
          <span class="turn-number" id="turn-number">TURN 0</span>
          <span class="turn-step" id="turn-step"></span>
          <span class="sr-only" id="connection-label">CONNECTING</span>
          <span class="hud-seated-pill"><span id="occupied-seat-count">0</span>/4</span>
        </div>
        <button class="hud-action-pill" id="toggle-combat-rules" type="button" data-testid="toggle-rules" title="Toggle rules engine enforcement (casting, priority, stack, combat)." disabled>Enable rules</button>
        <output class="table-notice" id="table-notice" data-testid="table-notice" aria-live="polite"></output>
      </div>

      <div class="hud-center">
        <div class="opponent-hand-fan" id="opponent-hand-fan" data-testid="opponent-hand-fan" aria-label="Selected opponent's hand" hidden></div>
      </div>

      <div class="hud-right">
        <nav class="player-switcher" id="player-switcher" data-testid="player-switcher" aria-label="Players at the table"></nav>
      </div>
    </header>
    <div class="table-lifecycle-banner" id="table-lifecycle-banner" data-testid="table-lifecycle-banner" role="status" hidden>
      <span class="table-lifecycle-banner-text" id="table-lifecycle-banner-text" data-testid="table-lifecycle-banner-text"></span>
      <div class="table-lifecycle-banner-actions">
        <div class="replay-controls" id="replay-controls" data-testid="replay-controls" hidden>
          <button type="button" class="table-lifecycle-btn" id="replay-prev-btn" data-testid="replay-prev-btn" disabled>← Prev</button>
          <span class="replay-frame-label" id="replay-frame-label" data-testid="replay-frame-label"></span>
          <button type="button" class="table-lifecycle-btn" id="replay-next-btn" data-testid="replay-next-btn" disabled>Next →</button>
        </div>
        <button type="button" class="table-lifecycle-btn is-primary" id="banner-resume-table" data-testid="banner-resume-table" hidden>Resume Game</button>
        <button type="button" class="table-lifecycle-btn" id="banner-back-home" data-testid="banner-back-home">Back to Homescreen</button>
      </div>
    </div>

    <main class="playmat-arena">
      <section class="playmat" data-layout="two-player-focus" data-testid="playmat" aria-label="Magic: The Gathering tabletop">
        ${players.map((player) => renderPlayer(player, players)).join('')}

        <section class="phase-bar" id="phase-bar" data-testid="phase-bar" aria-label="Turn phases and actions">
          <div class="phase-bar-main">
            <button class="phase-bar-btn phase-stack-btn" id="stack-toggle" type="button" data-testid="stack-toggle" aria-expanded="false" aria-controls="stack-panel">
              <span>Stack</span>
              <span class="stack-count-badge" id="stack-count-badge" data-testid="stack-count-badge" hidden>0</span>
            </button>
            <span class="sr-only" id="turn-stack" hidden></span>

            <button class="phase-bar-btn phase-start-btn" id="start-game" type="button" data-testid="btn-start-game" disabled>Start game</button>
            <button class="phase-bar-btn phase-primary-btn" id="advance-combat-step" type="button" data-testid="advance-step" hidden disabled>Pass priority</button>
            <button class="phase-bar-btn phase-secondary-btn" id="undo-last-action" type="button" data-testid="btn-undo" title="Undo your last action" hidden disabled>Undo</button>
            <button class="phase-bar-btn phase-secondary-btn" id="order-combat-blockers" type="button" hidden disabled>Order blockers</button>

            <div class="phase-track" id="phase-track" data-testid="phase-track" role="list" aria-label="Turn phases">
              ${renderPhaseTrackMarkup()}
            </div>

            <button class="phase-bar-btn phase-skip-cancel-btn" id="cancel-phase-skip" type="button" data-testid="cancel-phase-skip" hidden>Skipping ×</button>
            <button class="phase-bar-btn phase-secondary-btn" id="pass-turn" type="button" data-testid="pass-turn" title="Pass priority for the rest of this turn (only passes your own priority)" hidden disabled>Pass turn</button>
            <button class="phase-bar-btn phase-autopass-btn" id="toggle-auto-pass" type="button" data-testid="toggle-auto-pass" aria-pressed="false" title="Automatically pass priority when you have no legal plays" hidden disabled>Auto-pass: Off</button>
            <button class="phase-bar-btn phase-secondary-btn" id="end-turn" type="button" data-testid="end-turn" disabled>End turn</button>
            <button class="phase-bar-btn" type="button" id="toggle-sideboard" data-testid="btn-sideboard" aria-expanded="false" disabled>Sideboard <span id="sideboard-total">0</span></button>
            <button class="phase-bar-btn" type="button" id="toggle-hand-tray" data-testid="toggle-hand" aria-expanded="true" aria-controls="player-hand-tray">Hand ▾</button>
          </div>

          <div class="phase-bar-special-actions" id="special-actions-bar" data-testid="special-actions-bar" role="group" aria-label="Special actions" hidden></div>

          <div class="phase-bar-quick-actions" id="phase-bar-quick-actions" role="group" aria-label="Library and table actions">
            <button class="phase-bar-btn" type="button" data-library-action="mulligan" data-testid="btn-mulligan" hidden disabled>Mulligan</button>
            <button class="phase-bar-btn phase-keep-btn" type="button" data-library-action="lock-in" data-testid="btn-keep-hand" hidden disabled>Keep / Lock In</button>
            <button class="phase-bar-btn" type="button" data-library-action="serum-powder" hidden disabled>Serum Powder</button>
            <button class="phase-bar-btn" type="button" data-library-action="draw" data-testid="btn-draw" disabled>Draw</button>
            <button class="phase-bar-btn" type="button" id="untap-cards" data-testid="btn-untap" title="Untap all tapped cards on your battlefield" disabled>Untap</button>
            <button class="phase-bar-btn" type="button" data-library-action="shuffle" data-testid="btn-shuffle" disabled>Shuffle</button>
            <button class="phase-bar-btn" type="button" data-library-action="mill" data-testid="btn-mill" disabled>Mill 1</button>
            <button class="phase-bar-btn" type="button" data-library-action="scry" data-testid="btn-scry" disabled>Scry</button>
            <button class="phase-bar-btn" type="button" data-library-action="surveil" data-testid="btn-surveil" disabled>Surveil</button>
          </div>
        </section>
      </section>

      <aside class="stack-panel" id="stack-panel" data-testid="stack-panel" aria-label="The Stack" hidden>
        <header class="stack-panel-header">
          <div class="stack-panel-title-wrap">
            <span class="eyebrow">LIFO ORDER</span>
            <h2>The Stack</h2>
          </div>
          <button class="stack-panel-close" id="stack-panel-close" type="button" aria-label="Collapse stack">×</button>
        </header>
        <div class="stack-panel-list" id="stack-panel-list" data-testid="stack-panel-list"></div>
      </aside>

      <section class="sideboard-drawer" id="sideboard-drawer" data-testid="sideboard-drawer" aria-label="Your sideboard" hidden>
        <div class="sideboard-drawer-heading">
          <span>YOUR SIDEBOARD</span>
          <span class="sideboard-subtitle">Outside the game (Wish / Learn / Companion)</span>
        </div>
        <form class="sideboard-editor-bar" id="sideboard-editor-form" hidden>
          <input type="text" id="sideboard-card-input" placeholder="Add card (e.g. 1 Lightning Bolt)" autocomplete="off" />
          <button type="submit" id="sideboard-add-button">Add</button>
          <button type="button" id="sideboard-clear-button">Clear</button>
        </form>
        <div class="sideboard-drawer-list" id="owned-sideboard-list"></div>
      </section>

      <dialog class="deck-dialog combat-choice-dialog unified-decision-dialog inspection-dialog" id="inspection-choice" aria-labelledby="inspection-title">
        <section class="deck-dialog-panel">
          <header class="deck-dialog-heading">
            <div><span class="eyebrow" id="inspection-eyebrow">LIBRARY</span><h2 id="inspection-title">Top-card inspection</h2></div>
            <div class="dialog-header-actions">
              <button class="dialog-hide-button" id="inspection-hide" data-testid="dialog-hide-button" type="button" aria-label="Hide prompt to inspect battlefield">Hide</button>
            </div>
          </header>
          <output class="discover-status" id="inspection-prompt" aria-live="polite"></output>
          <div class="inspection-cards" id="inspection-cards"></div>
          <div class="deck-dialog-actions">
            <button type="button" class="inspection-more-button" id="inspection-more-button">Scry one more</button>
          </div>
        </section>
      </dialog>

      <section class="player-hand-tray" id="player-hand-tray" data-testid="player-hand" aria-label="Your hand" hidden>
        <header class="player-hand-heading">
          <span class="player-hand-count" id="player-hand-count">0 cards</span>
        </header>
        <div class="player-hand-cards" id="player-hand-cards" data-testid="player-hand-cards"></div>
      </section>
    </main>`
}

export function renderTableContextMenusTemplate(): string {
  return `  <div class="library-context-menu" id="library-context-menu" role="menu" aria-label="Library options" hidden>
    <button type="button" role="menuitem" tabindex="-1" data-library-menu-action="search">Search</button>
    <button type="button" role="menuitem" tabindex="-1" data-library-menu-action="draw-bottom">Draw from bottom</button>
    <button type="button" role="menuitem" tabindex="-1" data-basic-land="Island" hidden>Fetch Basic Island</button>
    <button type="button" role="menuitem" tabindex="-1" data-basic-land="Forest" hidden>Fetch Basic Forest</button>
    <button type="button" role="menuitem" tabindex="-1" data-basic-land="Swamp" hidden>Fetch Basic Swamp</button>
    <button type="button" role="menuitem" tabindex="-1" data-basic-land="Plains" hidden>Fetch Basic Plains</button>
    <button type="button" role="menuitem" tabindex="-1" data-basic-land="Mountain" hidden>Fetch Basic Mountain</button>
    <button type="button" role="menuitem" tabindex="-1" data-basic-land="Wastes" hidden>Fetch Basic Wastes</button>
    <span class="library-context-separator" role="separator" data-basic-land-separator hidden></span>
    <button type="button" role="menuitem" tabindex="-1" data-library-menu-action="discover">Discover X...</button>
    <button type="button" role="menuitem" tabindex="-1" data-library-menu-action="cascade">Cascade X...</button>
  </div>
  <div id="card-context-menu" class="card-context-menu" role="menu" aria-label="Card actions" hidden></div>`
}

export function renderPhaseActionMenuTemplate(): string {
  return `  <div class="library-context-menu phase-action-menu" id="phase-action-menu" data-testid="phase-action-menu" role="menu" aria-label="Phase priority options" hidden>
    <button type="button" role="menuitem" tabindex="-1" id="phase-menu-until" data-testid="phase-menu-until"></button>
    <button type="button" role="menuitem" tabindex="-1" id="phase-menu-end-turn" data-testid="phase-menu-end-turn">Pass through end of turn</button>
    <button type="button" role="menuitem" tabindex="-1" id="phase-menu-cancel-skip" data-testid="phase-menu-cancel-skip" hidden>Cancel skip</button>
  </div>`
}
