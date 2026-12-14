import { readLanCredentialsGitHub } from '@lody/shared/node/lan-credentials'
import { readGitHubCliToken, type GitHubCliTokenResult } from '../../services/github-cli-token'
import { readGitHubToken } from '../../services/github-token-source'
import { assertProductWindowSender } from '../assert-sender'

import { ProductWindowIpcService } from '../product-window-ipc-service'
import { getIpcContext, IpcMethod } from 'electron-ipc-decorator'
import { getLoroRepoStorageBaseDir } from '@lody/shared/node/installation-profile'
import {
  assertLegacyWorkspaceWriteBackSafe,
  initAppServerCutoverSwitch
} from '../../app-server-cutover-switch'
import { getIpcServiceDeps } from '../ipc-service-deps'
import {
  isLocalPlatform,
  nativeWorkspaceMetaEnabled,
  readLocalPlatformSnapshot
} from '../../platform'

export class LocalPlatformIpc extends ProductWindowIpcService {
  static override readonly groupName = 'localPlatform'

  @IpcMethod()
  async getSnapshot() {
    if (!isLocalPlatform()) return null
    const snapshot = await readLocalPlatformSnapshot(
      getIpcServiceDeps().lanHubStore?.getState().lans ?? []
    )
    if (!snapshot) return snapshot

    const cutover = initAppServerCutoverSwitch()
    const appServerRuntime = (() => {
      try {
        return getIpcServiceDeps().appServerRuntime
      } catch {
        return undefined
      }
    })()

    for (const workspace of snapshot.workspaces) {
      if (workspace.lan) continue
      const directory = getLoroRepoStorageBaseDir(workspace.workspaceId, 'local')
      await assertLegacyWorkspaceWriteBackSafe({
        directory,
        workspaceId: workspace.workspaceId,
        nativeMetaEnabled: nativeWorkspaceMetaEnabled(),
        cutoverWorkspaceMetaEnabled: cutover.enabled && cutover.modules.workspaceMeta,
        appServerReady: Boolean(appServerRuntime?.isBridgeReady)
      })
    }
    return snapshot
  }
  /**
   * The token a LAN host keeps, or else this machine's `gh` login token, for
   * pull request details and actions.
   */
  @IpcMethod()
  async getGitHubToken(): Promise<GitHubCliTokenResult | null> {
    assertProductWindowSender(getIpcContext().event)
    if (!isLocalPlatform()) return null
    return await readGitHubToken(getIpcServiceDeps().lanHubStore?.getHubs() ?? [], {
      readGhLogin: () => readGitHubCliToken(),
      readCopy: (hubId) => readLanCredentialsGitHub(hubId)
    })
  }
}
