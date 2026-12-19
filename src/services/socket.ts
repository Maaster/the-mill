import { io, type Socket } from 'socket.io-client'
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/types/protocol.ts'

export type TableSocket = Socket<ServerToClientEvents, ClientToServerEvents>

export const socket: TableSocket = import.meta.env.DEV
	? io(`${window.location.protocol}//${window.location.hostname}:${import.meta.env.VITE_SERVER_PORT ?? '3001'}`)
	: io()