import { describe, expect, it } from 'vitest'
import { asUser, asUserJson, buildMultiUserApp } from '../helpers/multiUser.js'
import { readJson } from '../helpers/readJson.js'

interface WorkspaceBody { productManifest: { language?: string } }

describe('the language a workspace writes for people in', () => {
  it('is saved, read back, and cleared by its owner', async () => {
    const handle = await buildMultiUserApp({ members: { maintainer: false, guest: false } })
    const path = `/workspaces/${handle.workspaceId}`
    const read = async (): Promise<string | undefined> =>
      (await readJson<WorkspaceBody>(await handle.app.request(path, asUser(handle.users.owner.id)))).productManifest.language

    expect(await read()).toBeUndefined()
    expect((await handle.app.request(path, asUserJson(handle.users.owner.id, 'PATCH', { language: 'zh-Hant' }))).status).toBe(200)
    expect(await read()).toBe('zh-Hant')
    expect((await handle.app.request(path, asUserJson(handle.users.owner.id, 'PATCH', { language: null }))).status).toBe(200)
    expect(await read()).toBeUndefined()
  })

  it('refuses a language the product ships no translations for', async () => {
    const handle = await buildMultiUserApp({ members: { maintainer: false, guest: false } })
    const response = await handle.app.request(
      `/workspaces/${handle.workspaceId}`,
      asUserJson(handle.users.owner.id, 'PATCH', { language: 'fr' }),
    )
    expect(response.status).toBe(400)
  })
})
