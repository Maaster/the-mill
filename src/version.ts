declare const __FRONTEND_VERSION__: string | undefined
declare const __FRONTEND_BUILD_DATE__: string | undefined

export const FRONTEND_VERSION: string =
  typeof __FRONTEND_VERSION__ === 'string' && __FRONTEND_VERSION__.length > 0
    ? __FRONTEND_VERSION__
    : '1.5.10'

export const FRONTEND_BUILD_DATE: string =
  typeof __FRONTEND_BUILD_DATE__ === 'string' && __FRONTEND_BUILD_DATE__.length > 0
    ? __FRONTEND_BUILD_DATE__
    : 'dev'
