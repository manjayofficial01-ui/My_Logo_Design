export {};

declare global {
  interface DesktopPrintResult {
    ok: boolean;
    error?: string;
  }

  interface DesktopAppInfo {
    version: string;
    platform: string;
    packaged: boolean;
  }

  /** Bridge exposed by electron/preload.cjs; undefined in a regular browser. */
  interface LogoDesktopBridge {
    readonly isDesktop: true;
    readonly platform: string;
    printGuide: (html: string) => Promise<DesktopPrintResult>;
    info: () => Promise<DesktopAppInfo>;
  }

  interface Window {
    logoDesktop?: LogoDesktopBridge;
  }
}
