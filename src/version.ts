declare const __FRONTEND_VERSION__: string | undefined

export const FRONTEND_VERSION: string =
  typeof __FRONTEND_VERSION__ === 'string' && __FRONTEND_VERSION__.length > 0
    ? __FRONTEND_VERSION__
    : '0.35.8'
