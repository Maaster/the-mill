import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageJsonPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json')
const packageMetadata = JSON.parse(readFileSync(packageJsonPath, 'utf8'))

export const APP_VERSION = typeof packageMetadata?.version === 'string' && packageMetadata.version.trim()
  ? packageMetadata.version.trim()
  : '0.0.0'

export const SCRYFALL_USER_AGENT = `TheMill/${APP_VERSION} (+https://github.com/Maaster/the-mill)`
