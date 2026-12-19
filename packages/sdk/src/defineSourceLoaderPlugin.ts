import type { ProvisionReport, SourceLoaderContext, SourceLoaderPlugin, SourceUnitLinksInput, SourceUpstream, SourceWebUrlInput, SyncReport, WebhookCapability, WebhookDelivery } from '@braidhq/core'
import type { AbsolutePath, LoaderKind, PluginId } from '@braidhq/schema'
import type { z } from 'zod'
import type { PluginSkillRef } from './types.js'
import { assertNonEmpty } from './validation.js'

export interface DefineSourceLoaderInput<TSchema extends z.ZodTypeAny> {
  readonly kind: string
  /** Zod schema for the loader's per-source config, parsed before `provision` and `sync` run. */
  readonly configSchema: TSchema
  /** Required. Fill `destination` with content drawn from somewhere external. */
  readonly provision: (config: z.infer<TSchema>, destination: AbsolutePath, context: SourceLoaderContext) => Promise<ProvisionReport>
  /** Optional. Refresh `destination` in place. Loaders that can't refresh may omit this. */
  readonly sync?: (config: z.infer<TSchema>, destination: AbsolutePath, context: SourceLoaderContext) => Promise<SyncReport>
  /**
   * Optional. Declare that this loader's sources can be refreshed by a push.
   * `upstream` reports where the content lives, host and path, so a delivery can be matched to a source.
   * `shouldDispatch` decides whether an event changes this loader's content.
   * Neither names a platform.
   * Loaders that omit this field cannot serve webhooks, the receiver 400s.
   */
  readonly webhook?: {
    readonly upstream: (config: z.infer<TSchema>) => SourceUpstream | undefined
    readonly shouldDispatch?: (config: z.infer<TSchema>, delivery: WebhookDelivery) => boolean
  }
  /**
   * Optional.
   * Turn a location inside a source into a URL on its own host,
   * so evidence can reach the canonical copy instead of the local mirror.
   * Omit it when the host has no web presence, as a local directory has none.
   */
  readonly webUrlFor?: (input: SourceWebUrlInput & { readonly config: z.infer<TSchema> }) => Promise<string | null> | string | null
  /**
   * Optional.
   * Name the other units of this source that one unit's text refers to, as unit paths relative to the provisioned root.
   * Omit it when the host has no way of naming one unit from another.
   */
  readonly unitLinks?: (input: SourceUnitLinksInput & { readonly config: z.infer<TSchema> }) => readonly string[]
  /** Skills this plugin ships (e.g. a migration walkthrough). */
  readonly skills?: readonly PluginSkillRef[]
  /** Optional explicit plugin id, defaults to `source-loader.<kind>`. */
  readonly pluginId?: string
}

/**
 * Build a SourceLoader plugin from a declarative spec.
 *
 * The wrapper validates the config against `configSchema`, before each call to `provision` and `sync`,
 * so the loader body always receives a statically-typed config object, and never has to parse it itself.
 *
 * `TSchema` is inferred from the declared schema, so the callback's `config` is `z.infer<TSchema>`,
 * and a Zod default or transform surfaces as its post-parse shape.
 * For example `z.boolean().default(true)` reaches the callback as `boolean`, not `boolean | undefined`.
 *
 * Loaders must honour the destination boundary, writing only inside the path they were handed.
 */
export function defineSourceLoaderPlugin<TSchema extends z.ZodTypeAny>(
  input: DefineSourceLoaderInput<TSchema>,
): SourceLoaderPlugin {
  assertNonEmpty('source-loader kind', input.kind)

  const parse = (raw: unknown): z.infer<TSchema> => input.configSchema.parse(raw) as z.infer<TSchema>

  const webhook: WebhookCapability | undefined = input.webhook
    ? {
        upstream: rawConfig => input.webhook!.upstream(parse(rawConfig)),
        ...(input.webhook.shouldDispatch
          ? { shouldDispatch: (rawConfig: unknown, delivery: WebhookDelivery) => input.webhook!.shouldDispatch!(parse(rawConfig), delivery) }
          : {}),
      }
    : undefined

  const loader: SourceLoaderPlugin & { readonly skills: readonly PluginSkillRef[] } = {
    id: (input.pluginId ?? `source-loader.${input.kind}`) as PluginId,
    type: 'source-loader' as const,
    kind: input.kind as LoaderKind,
    configSchema: input.configSchema,
    skills: input.skills ?? [],
    // `async` so that a parse error surfaces as a rejected promise,
    // not a synchronous throw the caller has to wrap separately.
    provision: async (rawConfig, destination, context) => input.provision(parse(rawConfig), destination, context),
    ...(input.sync
      ? { sync: async (rawConfig: unknown, destination: AbsolutePath, context: SourceLoaderContext) => input.sync!(parse(rawConfig), destination, context) }
      : {}),
    ...(webhook ? { webhook } : {}),
    ...(input.webUrlFor
      ? { webUrlFor: (urlInput: SourceWebUrlInput) => input.webUrlFor!({ ...urlInput, config: parse(urlInput.config) }) }
      : {}),
    ...(input.unitLinks
      ? { unitLinks: (linksInput: SourceUnitLinksInput) => input.unitLinks!({ ...linksInput, config: parse(linksInput.config) }) }
      : {}),
  }

  return Object.freeze(loader)
}
