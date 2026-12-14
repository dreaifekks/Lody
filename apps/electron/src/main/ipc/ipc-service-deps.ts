import type { createElectronAppIconService } from '../services/app-icon-service'
import type { BrowserWindow } from 'electron'
import type { AppUpdater } from '../services/app-updater'
import type { AuthService } from '../services/auth-service'
import type { CliService } from '../services/cli-service'
import type { GlobalShortcutsService } from '../services/global-shortcuts-service'
import type { LanHubStore } from '@lody/shared/node/lan-hub-store'
import type { LoroDataPlaneRelay } from '../services/loro-data-plane-relay'
import type { NotificationService } from '../services/notification-service'
import type { PublicBrowserService } from '../services/public-browser-service'
import type { StorageGuard } from '../services/storage-guard'
import type { TerminalRelay } from '../services/terminal-relay'
import type { WindowBadgeService } from '../services/window-badge-service'
import type { AppServerRuntime } from '../services/app-server-runtime'

export type IpcServiceDeps = {
  appIconService: ReturnType<typeof createElectronAppIconService>
  cliService: CliService
  appUpdaterService: AppUpdater
  authService: AuthService
  notificationService: NotificationService
  terminalRelay: TerminalRelay
  publicBrowserService: PublicBrowserService
  storageGuard: StorageGuard
  loroDataPlaneRelay: LoroDataPlaneRelay
  windowBadgeService: WindowBadgeService
  globalShortcutsService: GlobalShortcutsService
  /** `null` on the cloud platform, which has accounts instead of LANs. */
  lanHubStore: LanHubStore | null
  appServerRuntime?: AppServerRuntime
  getMainWindow: () => BrowserWindow | null
  completeOnboarding: (window: BrowserWindow) => void
  restartOnboarding: (window: BrowserWindow) => void
  reloadMainWindowForDevbar: (window: BrowserWindow, enabled: boolean) => Promise<void>
}

let deps: IpcServiceDeps | null = null

export function setIpcServiceDeps(next: IpcServiceDeps): void {
  deps = next
}

export function getIpcServiceDeps(): IpcServiceDeps {
  if (!deps) {
    throw new Error('IPC service deps not set')
  }
  return deps
}
