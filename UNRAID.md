# Unraid deployment

This runs the production website and Socket.IO server in one container. Nginx Proxy Manager handles HTTPS and forwards the website and live connections to the container.

## Publish the image

The GitHub Actions workflow at `.github/workflows/publish-image.yml` builds the Docker image and publishes `ghcr.io/maaster/the-mill:latest` whenever a commit is pushed to `main`. You can also start it manually from the repository's **Actions** tab using **Publish Docker image**.

On the first push, GitHub creates a private container package linked to this repository. Keep it private to match the source repo's visibility. Before starting the stack, authenticate Unraid's Docker engine to `ghcr.io` with a GitHub personal access token (classic) that has `read:packages` permission. On the Unraid terminal, run `docker login ghcr.io --username Maaster` and enter the token at the password prompt. Do not put the token in `compose.yaml`.

If you intentionally want anyone to be able to pull the built app, you can change the package visibility to **Public** in the package's **Package settings**; then Unraid does not need registry credentials. The source repository itself can stay private.

## Start the container on Unraid

1. Copy only `compose.yaml` to a directory on Unraid. The Docker image is built and hosted by GitHub; Unraid does not need the source files or `Dockerfile`.
2. Create a `.env` file beside `compose.yaml`:
   - *(Recommended for internet access)* Set `SITE_PASSWORD` to a shared password for your playgroup. When set, visitors see a password-only sign-in screen and receive a 30-day `HttpOnly` session cookie verified on every HTTP route and Socket.IO WebSocket connection (leave unset for open LAN-only access). *(Tip: if configuring `SITE_PASSWORD` as a Container Variable in the Unraid GUI, switch the top-right toggle from **Basic View** to **Advanced View**, click **EDIT** on the variable, and set **Password Mask** to **Yes** so the value displays as `••••••••`.)*
   - *(Optional)* `ALLOWED_ORIGINS` can be left empty behind Nginx Proxy Manager (same-origin requests matching `Host` over HTTPS are allowed automatically alongside direct LAN IP access). If you set `ALLOWED_ORIGINS` (comma-separated, e.g. `https://mill.domain1.com,https://mill.domain2.com`), it acts as a strict allowlist — include `http://<unraid-lan-ip>:3001` if you also open the container directly by LAN IP.
   - Set `MOXFIELD_USER_AGENT` to the custom value provided by Moxfield. The app refuses Moxfield requests when this value is missing and waits at least three seconds after each request completes before starting another (Archidekt and plain-text deck imports work without extra configuration).
   - *(Optional — Rules Judge Bot)* To enable AI-powered Judge answers (Gemini Flash by default), also set `JUDGE_API_KEY` (or `GEMINI_API_KEY` / `OPENAI_API_KEY`) in `.env` (and optionally `JUDGE_MODEL` / `JUDGE_API_BASE_URL` for another OpenAI-compatible provider). If omitted, the Judge runs in offline **Engine Diagnostics** mode using local rules-engine probes and the bundled Comprehensive Rules.
   - After starting the container, you can verify Judge health at `GET /api/judge/status` and offline Comprehensive Rules lookup at `GET /api/cr/702.75a`.
3. In Unraid's Compose Manager, add a stack from the directory containing `compose.yaml` and start it. The `pull_policy: always` setting makes it check GHCR for the image when the stack starts.
4. The container publishes port `3001` on the Unraid host. Under `/mnt/user/appdata/the-mill/` (mapped to `/data`), multi-table state and completed-game replays are saved under `tables/` (`index.json`, `<tableId>/state.json`, and `<tableId>/replay.json.gz`), player profiles and lifetime statistics are saved in `players.json`, saved decks in `saved-decks.json`, the English paper card catalog (`cards.sqlite`) and Comprehensive Rules (`MagicCompRules.txt`) are downloaded automatically in the background on first startup, and local `.webp` card images are saved under `card-images/` (all persist across container updates; any legacy `/data/table-state.json` is migrated automatically).
   - *(Optional — Local `.webp` Card Images)* Open **Deck Import** in the web UI and use **LOCAL CARD IMAGES (.WEBP)** to download missing/updated `.webp` images for all printings (~4–6 GB total, resumable) or for specific set codes (e.g. `trk, trc`), or run `docker exec the-mill node scripts/sync-card-images.mjs` (supports `--set <code>` and `--status`). Clicking **Refresh catalog** automatically downloads `.webp` images for any newly added cards and re-downloads cached cards whose Scryfall `image_updated_at` timestamp changed. Any image not yet cached on disk automatically hotlinks from Scryfall; cached images are served directly from `/api/card-images/...` with zero Scryfall requests. To store images on a separate Unraid share instead of appdata, mount that share into the container and set `CARD_IMAGES_DIR` in `.env`.

If your appdata location differs, change the left side of the volume mapping in `compose.yaml` to the directory you want to use on Unraid.

For local development in PowerShell, set `$env:MOXFIELD_USER_AGENT` to the supplied value before running `npm run dev`. Tests must inject a mocked fetch and never contact Moxfield.

## Add the Nginx Proxy Manager host

Create a Proxy Host with:

- Domain Names: your chosen hostname, such as `table.example.com`
- Scheme: `http`
- Forward Hostname / IP: your Unraid server's LAN IP
- Forward Port: `3001`
- Websockets Support: enabled

On the SSL tab, request or select your certificate and enable **Force SSL**. Point your DNS record at the address where NPM is reachable. Open the hostname in a browser; do not add `:3001` to the URL.

The app uses same-origin Socket.IO in production, so NPM's normal proxy host forwards both the website and live game traffic. Only port-forward `80`/`443` to Nginx Proxy Manager on your router — port `3001` should stay on your Unraid LAN/Docker network and never be exposed directly to the public internet. For the full security audit and internet-hosting checklist, see `docs/security-audit.md`.

## Updating

Push changes to `main` to publish a new `latest` image. Then pull/recreate the stack in Compose Manager on Unraid. The appdata volume preserves table state across updates.