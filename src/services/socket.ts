import { io, type Socket } from 'socket.io-client'
import type { ClientToServerEvents, ServerToClientEvents, ServerVersionPayload } from '../../shared/types/protocol.ts'

export type TableSocket = Socket<ServerToClientEvents, ClientToServerEvents>

export const socket: TableSocket = import.meta.env.DEV
	? io(`${window.location.protocol}//${window.location.hostname}:${import.meta.env.VITE_SERVER_PORT ?? '3001'}`, {
		query: { clientMode: 'spa' },
	})
	: io({ query: { clientMode: 'spa' } })

let cachedServerVersion: ServerVersionPayload | null = null
socket.on('server-version', (payload) => {
	cachedServerVersion = payload
})

socket.on('connect_error', (err) => {
	if (err?.message === 'authentication-required' && !import.meta.env.DEV) {
		window.location.reload()
	}
})

export function getCachedServerVersion(): ServerVersionPayload | null {
	return cachedServerVersion
}
