import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const serverPort = process.env.VITE_SERVER_PORT ?? process.env.SOCKET_PORT ?? '3001'
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const SCRYFALL_CARD_BACK_URL = 'https://backs.scryfall.io/normal/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg'

function cardBackHotlinkPlugin() {
  const middleware = (req: { method?: string; url?: string }, res: { writeHead: (status: number, headers: Record<string, string>) => void; end: () => void }, next: () => void) => {
    const pathname = (req.url ?? '').split('?')[0]
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/card-back.webp') {
      res.writeHead(302, {
        Location: SCRYFALL_CARD_BACK_URL,
        'Cache-Control': 'public, max-age=86400',
      })
      res.end()
      return
    }
    next()
  }
  return {
    name: 'card-back-hotlink-redirect',
    configureServer(server: { middlewares: { use: (fn: typeof middleware) => void } }) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server: { middlewares: { use: (fn: typeof middleware) => void } }) {
      server.middlewares.use(middleware)
    },
  }
}

export default defineConfig({
  plugins: [cardBackHotlinkPlugin()],
  define: {
    __FRONTEND_VERSION__: JSON.stringify(pkg.version ?? '0.1.0'),
    __FRONTEND_BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('socket.io-client') || id.includes('engine.io-client')) {
              return 'vendor-socket'
            }
            return 'vendor'
          }
          if (id.includes('/src/ui/')) {
            return 'ui-components'
          }
          if (
            id.includes('/src/features/spell-cast-')
            || id.includes('/src/features/ability-')
            || id.includes('/src/features/action-declaration-')
            || id.includes('/src/features/activated-ability-')
            || id.includes('/src/features/keyword-activation-')
            || id.includes('/src/features/land-ability-activation')
            || id.includes('/src/features/target-group-prompt')
          ) {
            return 'rules-casting-ui'
          }
          if (
            id.includes('/src/features/deck-importer')
            || id.includes('/src/features/saved-decks-')
            || id.includes('/src/features/card-lookup-')
            || id.includes('/src/features/library-')
          ) {
            return 'deck-and-library-ui'
          }
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: `http://localhost:${serverPort}`,
        changeOrigin: true,
      },
    },
  },
})
