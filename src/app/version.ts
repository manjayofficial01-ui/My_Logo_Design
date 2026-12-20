/** Build identity, injected by Vite from package.json (version) and the build time. */
declare const __APP_VERSION__: string;
declare const __BUILD_ID__: string;

export const APP_NAME = 'My Logo Design';
export const APP_TAGLINE = 'Geometric logo studio';
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '2.3.0';
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';

export const VERSION_LABEL = `v${APP_VERSION} · build ${BUILD_ID}`;

/** File-name stem used for exports: the logo name, or the app name when untitled. */
export const appStamp = (): string => `${APP_NAME} ${VERSION_LABEL}`;
