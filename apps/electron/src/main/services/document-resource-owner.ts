import type { WebContents } from 'electron'
import { LocalFileResources } from './local-file-resource'
import { LocalHtmlPreviewSites } from './local-html-preview'

/**
 * Another kind of resource of the scheme, under a host of its own. It is added
 * by the module that owns it once the application loads: what the entry
 * reaches before that stays free of business imports.
 */
type ResourceHost = {
  respond(request: Request): Promise<Response>
  releaseOwner(owner: number): void
}
export const resourceHosts = new Map<string, ResourceHost>()
export function addResourceHost(host: string, resources: ResourceHost) {
  resourceHosts.set(host, resources)
}

// A renderer's resources end together, whichever kind they are.
export const localFileResources = new (class extends LocalFileResources {
  override releaseOwner(owner: number) {
    super.releaseOwner(owner)
    for (const resources of resourceHosts.values()) resources.releaseOwner(owner)
  }
})()

export const localHtmlPreviewSites = new LocalHtmlPreviewSites()

// Each document gets a distinct owner, including reloads to the same URL. A late
// response from the old document must never revoke a new document's resources.
const resourceOwners = new Map<number, number>()
let nextResourceOwner = 0
export function isCurrentResourceOwner(owner: WebContents, generation: number) {
  return !owner.isDestroyed() && resourceOwners.get(owner.id) === generation
}
export function getResourceOwner(owner: WebContents): number {
  const current = resourceOwners.get(owner.id)
  if (current !== undefined) return current
  const generation = ++nextResourceOwner
  resourceOwners.set(owner.id, generation)
  owner.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return
    const previous = resourceOwners.get(owner.id)
    if (previous !== undefined) releaseResources(previous)
    resourceOwners.set(owner.id, ++nextResourceOwner)
  })
  owner.once('destroyed', () => {
    const previous = resourceOwners.get(owner.id)
    if (previous !== undefined) releaseResources(previous)
    resourceOwners.delete(owner.id)
  })
  return generation
}

function releaseResources(generation: number) {
  localFileResources.releaseOwner(generation)
  localHtmlPreviewSites.releaseOwner(generation)
}
