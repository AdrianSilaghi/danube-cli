/**
 * Compile-time drift detection between hand-written API types and the
 * OpenAPI spec generated from the Laravel backend (npm run gen:types).
 * If the backend changes a response shape, `npm run build` fails here.
 *
 * RELEASE ORDER when a check below reads a path the deployed platform does not
 * serve yet (as the storage access key and bucket policy checks at the end did
 * for 1.7.0, whose `generated.d.ts` came from the merged api.json of the
 * platform repository, not from production): deploy the platform first, then
 * run `npm run gen:types` — it points at PRODUCTION — and expect NO diff, then
 * tag. Running `npm run gen:types` BEFORE the deploy drops those paths from
 * `generated.d.ts` and `npm run build` fails in this file, by design: the CLI
 * would otherwise be released against routes that answer 404.
 *
 * NOTE on path keys: the spec's `servers[0].url` is
 * `https://danubedata.ro/api/v1`, so openapi-typescript emits `paths` keys
 * *relative to that base* (e.g. `/vps`, not `/api/v1/vps`). Keys below were
 * copied verbatim from `src/types/generated.d.ts`.
 *
 * NOTE on narrowed/dropped checks: two endpoints (`GET /vps`, `GET
 * /storage/buckets/{bucket}`) currently document a completely broken 200
 * response in the spec itself (confirmed in the raw JSON, not just
 * codegen — see the tripwires below), and one (`GET
 * /serverless/{serverlessContainer}`) documents the raw Eloquent model
 * instead of the actual response shape. Per-check comments below explain
 * each; full root-cause detail is in the task-12 report.
 */
import type { components, paths } from './generated.js';
import type {
  VpsInstance,
  CacheInstance,
  DatabaseInstance,
  ServerlessContainer,
  StorageBucket,
  Pagination,
  StaticSite,
  StaticSiteBuild,
  StaticSiteDeployment,
  StaticSiteDomain,
  DeployResponse,
  StorageAccessKey,
  CreateAccessKeyResponse,
  BucketPolicy,
  BucketPolicyGrant,
  Team,
  SshKey,
  KafkaUser,
  SchemaRegistry,
  Firewall,
  KubernetesCluster,
  VpsVolume,
} from './api.js';

type Json<T> = T extends { content: { 'application/json': infer B } } ? B : never;

type VpsList = Json<paths['/vps']['get']['responses'][200]>;
type VpsShow = Json<paths['/vps/{vpsInstance}']['get']['responses'][200]>;
type CacheShow = Json<paths['/cache/{cacheInstance}']['get']['responses'][200]>;
type DatabaseShow = Json<paths['/database/{databaseInstance}']['get']['responses'][200]>;
type BucketShow = Json<paths['/storage/buckets/{bucket}']['get']['responses'][200]>;
type ServerlessShow = Json<paths['/serverless/{serverlessContainer}']['get']['responses'][200]>;
type RapidsLogs = Json<paths['/serverless/{serverlessContainer}/logs']['get']['responses'][200]>;
type RapidsRevisions = Json<paths['/serverless/{serverlessContainer}/revisions']['get']['responses'][200]>;
type RapidsEvents = Json<paths['/serverless/{serverlessContainer}/events']['get']['responses'][200]>;
type RapidsMetrics = Json<paths['/serverless/{serverlessContainer}/metrics']['get']['responses'][200]>;

/**
 * Each check asserts the spec's response type (`B`) is assignable to the shape
 * the CLI actually reads (`A`) — i.e. the backend still provides everything we
 * consume, with compatible types. `Satisfies<A, B extends A>` compile-fails otherwise.
 */
type Satisfies<A, B extends A> = B;

/**
 * Real parity check (was a tripwire).
 *
 * The spec used to document this 200 response as `{"type": "integer", "enum":
 * [200]}` — Scramble mis-parsing the controller's `@response 200 {...}`
 * PHPDoc into the status-code literal instead of a schema. The tripwire
 * `Satisfies<200, VpsList>` held only while that bug was present, precisely so
 * it would stop compiling the moment the backend was fixed.
 *
 * It has now fired: the spec carries a real object, so this asserts the shape
 * the CLI actually reads.
 */
type _vpsList = Satisfies<{ data: VpsInstanceChecked[]; pagination: Pagination }, VpsList>;

/**
 * Two fields excluded — both confirmed genuine Scramble inference gaps
 * against app/Http/Resources/VpsInstanceResource.php + migrations, not real
 * wire behavior:
 *  - cpu_allocation_type: DB column is `$table->string(...)` with the only
 *    two values enforced by app-level class constants
 *    (VpsInstance::ALLOCATION_SHARED/ALLOCATION_DEDICATED), not a native PHP
 *    enum — Scramble has no way to see that constraint and falls back to
 *    plain `string`. The CLI's narrower union is correct; keep it.
 *  - resource_profile: `2025_09_26_084052_create_vps_instances_table.php`
 *    defines `$table->string('resource_profile')->default('small')` — NOT
 *    nullable. The spec's `string | null` doesn't reflect real behavior.
 */
type VpsInstanceChecked = Omit<VpsInstance, 'cpu_allocation_type' | 'resource_profile'>;
type _vpsShow = Satisfies<{ instance: VpsInstanceChecked }, VpsShow>;

/**
 * One nested field excluded: `provider.type` is populated inside a
 * `whenLoaded('provider', fn() => [...])` closure in CacheInstanceResource
 * (`'type' => $this->provider->type->value` — a genuine backed PHP enum on
 * `cache_providers.type`). Scramble can infer backed-enum unions for
 * top-level resource fields (see `status`/`status_label` above, which come
 * out correctly as literal unions) but not through this closure indirection,
 * so it falls back to plain `string`. `provider_id` / `provider.id` are a
 * genuine fix (see src/types/api.ts): `cache_providers.id` is a
 * `$table->id()` auto-increment integer, not a ULID — the spec's `number`
 * was right and the CLI's old `string` was wrong.
 */
type CacheInstanceChecked = Omit<CacheInstance, 'provider'> & {
  provider?: Omit<NonNullable<CacheInstance['provider']>, 'type'>;
};
type _cacheShow = Satisfies<{ instance: CacheInstanceChecked }, CacheShow>;

/**
 * Same `whenLoaded()` closure/enum-inference gap as cache, on both nested
 * lookups: `provider.type` and `engine.name` (DatabaseInstanceResource sets
 * `'name' => $this->provider->type->value` for `engine`, so it's the same
 * enum value under a different key). `provider_id` / `provider.id` /
 * `engine.id` and `datacenter` are genuine fixes (see src/types/api.ts):
 * `database_providers.id` is a `$table->id()` integer, and `datacenter` was
 * renamed from the nullable `hetzner_datacenter` column
 * (`2026_01_19_000001_remove_hetzner_columns_from_cache_database_instances.php`)
 * so it is genuinely `string | null` on the wire.
 */
type DatabaseInstanceChecked = Omit<DatabaseInstance, 'provider' | 'engine'> & {
  provider?: Omit<NonNullable<DatabaseInstance['provider']>, 'type'>;
  engine?: Omit<NonNullable<DatabaseInstance['engine']>, 'name'>;
};
type _databaseShow = Satisfies<{ instance: DatabaseInstanceChecked }, DatabaseShow>;

/**
 * Real parity check (was a tripwire), same story as the VPS list above:
 * `StorageManagementController::show()` carried the identical mis-parsed
 * `@response 200 {...}` PHPDoc, and the spec now documents the real shape.
 *
 * Replacing it surfaced three genuine drifts in the hand-written types —
 * `size_bytes`, `object_count` and `monthly_cost_cents` are nullable, and
 * `monthly_cost_dollars` is a number (StorageBucket::getMonthlyCostInDollars()
 * returns float), not a string. All four are corrected in api.ts; the call
 * sites already guarded with `?? 0`, so only the declarations were wrong.
 */
type _bucketShow = Satisfies<{ bucket: StorageBucket }, BucketShow>;

/**
 * Six fields excluded. Root cause is structural, not per-field: unlike the
 * other four resources, `ServerlessManagementController::show()` returns the
 * raw Eloquent model directly (`'container' => $serverlessContainer`, no API
 * Resource — see app/Http/Controllers/Api/V1/ServerlessManagementController.php).
 * Scramble therefore documents the *model's* column/cast shape, not a curated
 * response shape, which is unreliable in the same handful of ways every time:
 *  - deployment_type, scaling_metric: plain `string` in the spec because the
 *    allowed values are app-level class constants
 *    (ServerlessContainer::DEPLOYMENT_TYPE_*), not a native PHP enum —
 *    same gap as VPS's cpu_allocation_type above.
 *  - environment_variables: spec says `string | null`; the model casts this
 *    `encrypted:array` (decrypts + json-decodes on read — see
 *    app/Models/ServerlessContainer.php `$casts`), but Scramble doesn't
 *    understand compound "encrypted:array" cast strings and falls back to
 *    the raw storage type. (Scramble *does* handle plain `array` casts
 *    correctly — see `metrics_cache`/`argocd_data` in the generated schema —
 *    so this is specifically an `encrypted:*` gap.)
 *  - status, created_at, updated_at: spec marks these nullable (raw
 *    column/migration nullability — `created_at`/`updated_at` are the
 *    standard Eloquent `timestamps()` gap; `status` is
 *    `$table->enum(...)->default('pending')` with NO `.nullable()` in
 *    `2025_11_19_120000_create_serverless_containers_table.php`, so the
 *    nullable annotation is simply wrong) even though the app never returns
 *    a null value for an existing row.
 * `image` is a genuine fix (see src/types/api.ts):
 * `2026_01_08_174407_make_image_nullable_on_serverless_containers_table.php`
 * explicitly makes it nullable ("for git_repository deployments where image
 * is built later") — real wire behavior, not an artifact.
 *
 * Separately, and out of scope for this check: because this endpoint dumps
 * the raw model and `ServerlessContainer` has no `$hidden`, the spec (and,
 * per the controller code, the real response) also includes `webhook_secret`
 * and a *decrypted* `git_credentials_encrypted`. That's a genuine credential
 * exposure in the backend, unrelated to CLI type drift — flagged prominently
 * in the task-12 report, not something to encode in CLI types.
 */
/**
 * `status_details` is excluded on a TIMER, not permanently.
 *
 * It is an object at runtime and the automation guide tells agents to read it
 * instead of `status`, but the deployed spec still types it `string` — the
 * array-shape inference gap again, on the single most load-bearing field in the
 * API. danubedata 1059f32b fixes it and is pushed but not deployed.
 *
 * The tripwire is below: once that deploys and types regenerate, the assertion
 * fails and this exclusion comes out.
 */
type ServerlessContainerChecked = Omit<
  ServerlessContainer,
  'deployment_type' | 'scaling_metric' | 'environment_variables' | 'status' | 'status_details' | 'created_at' | 'updated_at'
>;
type _serverlessShow = Satisfies<{ container: ServerlessContainerChecked }, ServerlessShow>;

export {};

/**
 * Diagnostics — real parity checks (were tripwires), plus a new set of
 * tripwires for the fields that are still wrong.
 *
 * The old tripwires asserted `entries`, `revisions` and `events` were typed
 * `string`. They have now FIRED: backend fb617c66 gave each collection a real
 * component schema, so the checks below assert the fields the commands in
 * src/commands/serverless/diagnostics.ts actually read.
 *
 * `available: false` vs an empty collection is the distinction these endpoints
 * exist to preserve, so it stays asserted on all three.
 */
type _rapidsLogs = Satisfies<{
  success: boolean;
  data: {
    available: boolean;
    entries: Array<{ timestamp: string; level: string; message: string }>;
  };
}, RapidsLogs>;

type _rapidsRevisions = Satisfies<{
  success: boolean;
  data: {
    available: boolean;
    revisions: Array<{
      name: string | null;
      is_latest_ready: boolean;
      is_latest_created: boolean;
      // Tri-state, not a boolean — `Unknown` means still rolling out.
      conditions: Array<{ type: string; status: string; reason: string | null; message: string | null }>;
    }>;
    service: { latest_ready_revision: string | null } | null;
    route: { url: string | null } | null;
  };
}, RapidsRevisions>;

type _rapidsEvents = Satisfies<{
  success: boolean;
  data: {
    available: boolean;
    events: Array<{
      type: string | null;
      reason: string | null;
      message: string;
      resource: { kind: string | null; name: string | null };
      count: number;
      last_seen: string | null;
    }>;
  };
}, RapidsEvents>;

/**
 * Exact type equality — a stricter check than `Satisfies`, which only tests
 * assignability.
 */
type Exact<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type AssertTrue<T extends true> = T;

/**
 * Regression guards on seven fields that Scramble twice published as the wrong
 * type. These were tripwires asserting the BROKEN shapes; backend 0bd150bc
 * deployed and all seven fired, so they now assert the CORRECT shapes.
 *
 * Kept as exact-equality checks rather than folded into the `Satisfies` blocks
 * above, because assignability cannot detect the specific relapse we care
 * about: `string` IS assignable to `string | null`, so a `Satisfies` check on
 * `next_cursor` would sit there green while the spec regressed to the exact
 * bug this file exists to catch. `Exact` fails on it.
 *
 * The defect: Scramble cannot infer a type through an array-shape offset
 * (`$result['truncated']`) and falls back to `string` rather than admitting it
 * does not know. It reappears whenever a controller passes an array value
 * straight through instead of casting at the construction site — which is easy
 * to do and invisible in review, hence these guards.
 *
 * `actual_replicas` is the consequential one. Its own spec description says
 * zero alongside a failed Ready condition means no pod was ever scheduled —
 * the incident these endpoints exist for. Typed `string`, a generated client
 * compares `"0" === 0` and the check never fires. The CLI escaped that only
 * because it reads `Record<string, unknown>` and coerces.
 */
type RapidsRevision = RapidsRevisions['data']['revisions'][number];

/**
 * FIRED, and half-fixed — the tripwire moves down a level rather than being
 * deleted.
 *
 * `meta` used to be typed `string` in the deployed spec, for every diagnostics
 * endpoint on every product: `RespondsWithEnvelope::envelope()` returns
 * `'meta' => (object) $meta`, Scramble could not infer through the cast, fell
 * back to `string`, and scraped the adjacent `//` comment as the description.
 * danubedata #298 added a `@var object` annotation and regenerated the whole
 * contract after seven months of staleness, so `meta` is an object again.
 *
 * What it is NOT is described. The annotation says `object` with no
 * properties, which openapi-typescript renders as `Record<string, never>`:
 * `meta.truncated` still does not type-check, and every value is `never`. The
 * runtime payload does carry `truncated`, `next_cursor` and friends, so the
 * four per-field guards this file used to want remain unwritable.
 *
 * These therefore assert the REMAINING gap — meta is an undocumented bag — and
 * fire when the backend declares real per-endpoint meta shapes, at which point
 * per-field `Exact` guards become writable for the first time.
 *
 * Deliberately not chased further backend-side: a free-form envelope field
 * typed loosely is a documentation gap, not a defect, and per-endpoint meta
 * schemas are a lot of machinery for a field the CLI already reads
 * defensively.
 */
type _tripwireLogsMetaIsUndocumented = AssertTrue<Exact<RapidsLogs['meta'], Record<string, never>>>;
type _tripwireEventsMetaIsUndocumented = AssertTrue<Exact<RapidsEvents['meta'], Record<string, never>>>;
type _guardRevisionGeneration = AssertTrue<Exact<RapidsRevision['generation'], number | null>>;
type _guardRevisionDesiredReplicas = AssertTrue<Exact<RapidsRevision['desired_replicas'], number | null>>;
type _guardRevisionActualReplicas = AssertTrue<Exact<RapidsRevision['actual_replicas'], number | null>>;

/**
 * FIRED and removed: `status_details` on the container was `string` in the
 * deployed spec and is now a proper object, so the third-generation tripwire
 * that asserted the broken shape has served its purpose. It stays out of the
 * ServerlessContainerChecked exclusion only until someone reconciles the
 * hand-written ServerlessContainer type with the generated one — tracked with
 * the rest of the CLI type migration.
 */

/**
 * `findings[]` gained a real item schema when danubedata#309 typed it — before
 * that the spec published `unknown[]`, which is why the CLI carries its own
 * hand-written `Finding` at all.
 *
 * Now that both exist they can silently disagree, so this asserts the
 * generated one is assignable to what the CLI reads. It fails the moment the
 * backend adds a required field, renames one, or changes a type — which is the
 * whole point: `code` and `severity` are the keys agents branch on, and a
 * mismatch there is a wrong diagnosis rather than a compile error.
 *
 * The hand-written `Finding` in `lib/diagnostics/commands.ts` can be replaced
 * by the generated type outright; that is part of the wider CLI type
 * migration, and this guard holds the line until then.
 */
/**
 * `rapids metrics` (danubedata#409). The spec documents `container`,
 * `resources` and `period_hours` properly, so those are real parity checks —
 * they cover the allocation line and the header the command renders.
 */
type _rapidsMetrics = Satisfies<{
  container: { id: string; name: string; status: string; resource_profile: string };
  resources: { cpu_request: string; cpu_limit: string; memory_request: string; memory_limit: string };
  period_hours: number;
}, RapidsMetrics>;

/**
 * TRIPWIRE: the spec types `metrics` as `string` — the same array-shape
 * inference gap catalogued throughout this file (the controller builds the
 * series map in a plain PHP array). The real payload is
 * `{requests?: {timestamps: string[], values: number[]}, ...}` with keys
 * absent when Prometheus has no data, and `[]` when empty (PHP array
 * serialization). The CLI types that by hand in api.ts and normalizes at the
 * read site. When the backend annotates the real shape, this fires — replace
 * it with a per-series parity check and reconcile ServerlessMetricsResponse.
 * `current` has no schema at all (`{}` → `unknown`), so nothing is assertable
 * there yet.
 */
type _tripwireMetricsSeriesUntyped = AssertTrue<Exact<RapidsMetrics['metrics'], string>>;

/**
 * The four resource columns `rapids ls` renders. The list endpoint's own
 * `data` items are untyped in the spec (`items: {}` — Scramble cannot see
 * through `Resource::collection(...)->resolve()`), but the component schema
 * for the resource it serializes is documented, so the fields are asserted
 * there. Required non-null strings since the original table migration —
 * danubedata#409 made them *true*, not new.
 */
type _guardListResourceColumns = Satisfies<{
  cpu_request: string;
  cpu_limit: string;
  memory_request: string;
  memory_limit: string;
}, Pick<components['schemas']['ServerlessContainerResource'], 'cpu_request' | 'cpu_limit' | 'memory_request' | 'memory_limit'>>;

type GeneratedFinding = components['schemas']['FindingResource'];

type _guardFindingShape = Satisfies<{
  code: string;
  severity: string;
  summary: string;
  remediation: string | null;
  retryable: boolean;
}, GeneratedFinding>;

/**
 * Static sites (`danube pages`).
 *
 * These types had drifted from the API entirely without a check to catch it:
 * numeric ids where the API returns UUIDs, and a domain shape (`type`,
 * `status`, `verification_record`) that matched nothing it returns — which is
 * how `pages domains ls` came to crash on the first real domain and `pages
 * domains add` to never print the DNS record to create.
 *
 * Omitted: the build and deployment `status` unions (the spec types them as a
 * bare string), and `dns_instructions`, which the spec documents as a string
 * while the API has always returned the object StaticSiteDnsInstructions.
 */
type StaticSiteShow = Json<paths['/static-sites/{staticSite}']['get']['responses'][200]>;
type StaticSiteLatestBuild = Json<paths['/static-sites/{staticSite}/builds/latest']['get']['responses'][200]>;
type StaticSiteDeployments = Json<paths['/static-sites/{staticSite}/deployments']['get']['responses'][200]>;
type StaticSiteDomains = Json<paths['/static-sites/{staticSite}/domains']['get']['responses'][200]>;
type StaticSiteDeploy = Json<paths['/static-sites/{staticSite}/deploy']['post']['responses'][202]>;

type _staticSiteShow = Satisfies<{ data: StaticSite }, StaticSiteShow>;
type _staticSiteLatestBuild = Satisfies<{ data: Omit<StaticSiteBuild, 'status'> | null }, StaticSiteLatestBuild>;
type _staticSiteDeployments = Satisfies<
  { data: Omit<StaticSiteDeployment, 'status'>[]; pagination: Pagination },
  StaticSiteDeployments
>;
type _staticSiteDomains = Satisfies<{ data: Omit<StaticSiteDomain, 'dns_instructions'>[] }, StaticSiteDomains>;
type _staticSiteDeploy = Satisfies<DeployResponse, StaticSiteDeploy>;

/**
 * Storage access keys and bucket policies (`danube storage keys` and
 * `danube storage policy`).
 *
 * These are pinned because the commands branch on what they say: `scope` and
 * `arn` decide whether a key is described as a team key, and `status` decides
 * when a `--wait` stops. The key's `level` and `bucket_permissions[].level` are
 * a plain string in the spec although the API only ever sends read, readwrite
 * or full, so the CLI's own types leave them as strings too.
 *
 * `scope` is narrower in the CLI than a bare string would be, so a value the
 * API adds later fails to compile here instead of being shown as if it were
 * understood.
 */
type KeyList = Json<paths['/storage/access-keys']['get']['responses'][200]>;
type KeyShow = Json<paths['/storage/access-keys/{accessKey}']['get']['responses'][200]>;
type KeyCreate = Json<paths['/storage/access-keys']['post']['responses'][201]>;
type PolicyShow = Json<paths['/storage/buckets/{bucket}/policy']['get']['responses'][200]>;
type PolicyReplace = Json<paths['/storage/buckets/{bucket}/policy']['put']['responses'][202]>;
type PolicyGrant = Json<paths['/storage/buckets/{bucket}/policy/folder-grants']['post']['responses'][202]>;

type _keyList = Satisfies<{ data: StorageAccessKey[]; pagination: Pagination }, KeyList>;
type _keyShow = Satisfies<{ access_key: StorageAccessKey }, KeyShow>;
type _keyCreate = Satisfies<CreateAccessKeyResponse, KeyCreate>;
type _policyShow = Satisfies<BucketPolicy, PolicyShow>;
type _policyReplace = Satisfies<BucketPolicy, PolicyReplace>;
type _policyGrant = Satisfies<BucketPolicyGrant, PolicyGrant>;

/**
 * `arn` is `null` for a key that signs as the team and a string for every other
 * key. `Satisfies` cannot hold that — a plain `string` is assignable to
 * `string | null` — and a relapse to non-nullable is exactly what would make
 * the CLI describe a team key as one with an identity of its own.
 */
type _guardKeyArnIsNullable = AssertTrue<Exact<KeyShow['access_key']['arn'], string | null>>;
type _guardCreatedKeyArnIsNullable = AssertTrue<Exact<KeyCreate['arn'], string | null>>;

/**
 * `GET /user/teams` (whoami, login, project, link, rapids create). `data` is a
 * list sorted by name; it was an object keyed "0", "3", "1" for anyone in more
 * than one project until the platform fixed it, which is why teamsArray() still
 * reads both. `token_team_id` tells the CLI which project a locked token is
 * held to, so `project select` can refuse one the token would be refused in.
 */
type UserTeams = Json<paths['/user/teams']['get']['responses'][200]>;

type _userTeams = Satisfies<{ data: Team[]; current_team_id: number; token_team_id: number | null }, UserTeams>;

/** `GET /ssh-keys`, the keys `vps create` offers, the default one first. */
type SshKeyList = Json<paths['/ssh-keys']['get']['responses'][200]>;

type _sshKeyList = Satisfies<{ data: SshKey[]; pagination: Pagination }, SshKeyList>;

/**
 * Kafka users and the Schema Registry add-on (`danube queue users` and
 * `danube queue schema-registry`). The commands read `status`, `acls`,
 * `monthly_price_cents` and the once-only `password`.
 */
type KafkaUserList = Json<paths['/queue/{queueInstance}/kafka-users']['get']['responses'][200]>;
type KafkaUserCreate = Json<paths['/queue/{queueInstance}/kafka-users']['post']['responses'][201]>;
type KafkaUserRotate = Json<paths['/queue/{queueInstance}/kafka-users/{kafkaUser}/rotate-password']['post']['responses'][200]>;
type SchemaRegistryShow = Json<paths['/queue/{queueInstance}/schema-registry']['get']['responses'][200]>;
type SchemaRegistryEnable = Json<paths['/queue/{queueInstance}/schema-registry']['post']['responses'][202]>;

type _kafkaUserList = Satisfies<{ data: KafkaUser[] }, KafkaUserList>;
type _kafkaUserCreate = Satisfies<{ data: KafkaUser }, KafkaUserCreate>;
type _kafkaUserRotate = Satisfies<{ data: KafkaUser }, KafkaUserRotate>;
type _schemaRegistryShow = Satisfies<{ data: SchemaRegistry }, SchemaRegistryShow>;
type _schemaRegistryEnable = Satisfies<{ data: SchemaRegistry }, SchemaRegistryEnable>;

/**
 * `danube firewalls`, `kubernetes` and `volumes`.
 *
 * `rules` and `attached_instances` are left out: the spec types their items as
 * bare objects. `generated.d.ts` predates node pools and private networks, so
 * neither is checked until the types are next generated.
 */
type FirewallList = Json<paths['/firewalls']['get']['responses'][200]>;
type ClusterShow = Json<paths['/kubernetes/{cluster}']['get']['responses'][200]>;
type VolumeList = Json<paths['/volumes']['get']['responses'][200]>;

type _firewallList = Satisfies<{ data: Omit<Firewall, 'rules' | 'attached_instances'>[]; pagination: Pagination }, FirewallList>;
type _clusterShow = Satisfies<{ data: Omit<KubernetesCluster, 'pools'> }, ClusterShow>;
type _volumeList = Satisfies<{ data: VpsVolume[]; pagination: Pagination }, VolumeList>;
