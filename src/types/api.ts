export interface User {
  id: number;
  name: string;
  email: string;
}

export interface Team {
  id: number;
  name: string;
  personal_team: boolean;
  /**
   * Registry path segment for this team: `cr.danubedata.ro/{registry_namespace}/...`,
   * and the Kubernetes tenant slug.
   *
   * NOT derivable from `name` — a team called "Safi" can own the namespace
   * `safi4`, because the slug is uniquified when assigned. Guessing it produces
   * an opaque authorization failure from the registry.
   *
   * Null for a team that has no tenant yet. Optional because older deployments
   * do not return it.
   */
  registry_namespace?: string | null;
}

export interface TeamsResponse {
  /**
   * A list sorted by name. Older deployments sent an object keyed "0", "3",
   * "1"... to anyone in more than one project; teamsArray() reads both.
   */
  data: Team[] | Record<string, Team>;
  /** The project this request acts on: the token's, else `X-Team-Id`'s, else the current one. */
  current_team_id: number;
  /**
   * The project the token is locked to, or null for a token that works in
   * every project of the account. Such a lock refuses any other project, so a
   * locked token must not be pointed at one. Undefined from older deployments.
   */
  token_team_id?: number | null;
}

export function teamsArray(res: TeamsResponse): Team[] {
  return Array.isArray(res.data) ? res.data : Object.values(res.data);
}

/** `SshKeyResource`. An SSH key belongs to the user, not to a project. */
export interface SshKey {
  id: number;
  name: string;
  fingerprint: string;
  public_key: string;
  /** The account's default key, which `vps create` offers first. */
  is_default: boolean;
  created_at: string;
  updated_at: string;
  user_id: number;
}

/**
 * `StaticSiteResource`. Checked against the OpenAPI spec in parity.ts — the
 * previous hand-written shape (numeric id, `team_id`, `current_deployment_id`)
 * described fields the API has never returned.
 */
export interface StaticSite {
  id: string;
  name: string;
  slug: string;
  status: string;
  last_error: string | null;
  plan: string;
  deploy_method: string;
  url: string;
  /** Equals the revision number of the newest deployment. */
  deployment_count: number;
  deployed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StaticSiteBuild {
  id: string;
  build_number: number;
  status: 'pending' | 'processing' | 'building_image' | 'pushing' | 'succeeded' | 'failed' | 'cancelled';
  source_type: string;
  trigger_type: string;
  file_count: number | null;
  source_size_bytes: number | null;
  duration_seconds: number | null;
  error_message: string | null;
  commit_sha: string | null;
  commit_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface StaticSiteDeployment {
  id: string;
  revision_number: number;
  status: 'pending' | 'building' | 'deploying' | 'active' | 'failed' | 'inactive';
  image_ref: string | null;
  trigger_type: string;
  is_current: boolean;
  file_count: number | null;
  file_size_bytes: number | null;
  build_duration_seconds: number | null;
  commit_sha: string | null;
  commit_message: string | null;
  deployed_at: string | null;
  created_at: string;
}

/** The TXT record that proves ownership of a custom domain. */
export interface StaticSiteDnsInstructions {
  record_type: string;
  record_name: string;
  record_value: string;
  instructions: string;
}

/**
 * `StaticSiteDomainResource`. The previous hand-written shape (`type`,
 * `status`, `verification_record`) matched nothing the API returns, so
 * `domains ls` crashed on the first real domain and `domains add` never
 * showed the DNS record to create.
 */
export interface StaticSiteDomain {
  id: string;
  domain: string;
  verification_status: 'pending' | 'verified' | 'failed' | string;
  tls_status: string;
  deployment_status: string;
  is_primary: boolean;
  dns_instructions: StaticSiteDnsInstructions | null;
  created_at: string;
}

export interface Pagination {
  current_page: number;
  last_page: number;
  per_page: number;
  total: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: Pagination;
}

export type RegistryKeyScope = 'push_pull' | 'pull';

export interface RegistryAccessKey {
  id: string;
  name: string;
  username: string;
  scope: RegistryKeyScope;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

/** The token (`cr_...`) is in this answer and nowhere else. */
export interface CreateRegistryAccessKeyResponse {
  key: RegistryAccessKey;
  token: string;
}

export interface MessageResponse {
  message: string;
}

export interface MessageWithDataResponse<T> {
  message: string;
  data: T;
}

export interface DeployResponse {
  message: string;
  site_id: string;
  status: string;
}

export interface StorageBucket {
  id: string;
  team_id: number;
  name: string;
  minio_bucket_name: string | null;
  region: string;
  /**
   * Which storage endpoint the bucket is on (`ceph` or `minio`). A bucket policy
   * can be edited only on one of them; absent on a server that does not say.
   */
  provider?: string;
  status: string;
  endpoint: string | null;
  public_access: boolean;
  versioning_enabled: boolean;
  encryption_enabled: boolean;
  size_bytes: number | null;
  object_count: number | null;
  size_limit_bytes: number | null;
  monthly_cost_cents: number | null;
  /** Absent on servers that only send `monthly_cost_dollars`. */
  monthly_cost?: number | string;
  monthly_cost_dollars: number;
  /** The currency of `monthly_cost`; absent on an older server. */
  currency?: string;
  /** Absent on a server without delete protection. */
  delete_protection?: boolean;
  /** Set when the storage gateway did not accept the last delete protection change. */
  delete_protection_error?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Where an access key reaches. `team`: every bucket of the project (the key
 * signs as the team). `buckets`: only the buckets it was limited to. `none`: no
 * access of its own — only what a bucket policy allows it.
 */
export type StorageKeyScope = 'team' | 'buckets' | 'none';

/** What a key may do in a bucket: get objects; also add and overwrite them; also delete them. */
export type StorageKeyLevel = 'read' | 'readwrite' | 'full';

export interface StorageKeyBucketPermission {
  bucket_id: string;
  /** `null` when the bucket is gone or the API could not name it. */
  bucket_name: string | null;
  /** One of `StorageKeyLevel`; the spec types it as a plain string. */
  level: string;
}

export interface StorageAccessKey {
  id: string;
  team_id: number;
  name: string;
  access_key_id: string;
  /**
   * Names the key as the principal of a bucket policy statement. `null` for a
   * key that signs as the team, which every team-wide key shares; absent on a
   * server that predates the field. Optional like `scope` and
   * `bucket_permissions`, which older servers do not report.
   */
  arn?: string | null;
  scope?: StorageKeyScope;
  bucket_permissions?: StorageKeyBucketPermission[];
  status: string;
  is_expired?: boolean;
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAccessKeyResponse {
  id: string;
  name: string;
  access_key_id: string;
  secret_access_key: string;
  arn?: string | null;
  scope?: StorageKeyScope;
  bucket_permissions?: Array<{ bucket_id: string; level: string }>;
  expires_at: string | null;
  message: string;
}

/** One statement of an S3 bucket policy, as the API stores and returns it. */
export type BucketPolicyStatement = Record<string, unknown>;

export interface BucketPolicyDocument {
  Version: string;
  Statement: BucketPolicyStatement[];
}

/**
 * A bucket's policy. `status` is the bucket's: `updating` while a change is on
 * its way to the storage gateway. `active` means none is being applied any
 * more — and a change the gateway refused also ends there, so it does not prove
 * the gateway holds the change.
 */
export interface BucketPolicy {
  custom_policy_statements: BucketPolicyStatement[];
  effective_policy: BucketPolicyDocument | null;
  status: string;
}

/** What a folder grant answers with: the policy as it stands, and what the grant did. */
export interface BucketPolicyGrant extends BucketPolicy {
  /** The statements this request added: up to two, none when the policy held them already. */
  added_statements: BucketPolicyStatement[];
  warnings: string[];
}

export interface StorageMetrics {
  size_bytes: number;
  size_human: string;
  object_count: number;
  requests_24h: number | null;
  requests_24h_by_method: {
    GET: number;
    PUT: number;
    DELETE: number;
    HEAD: number;
  } | null;
  requests_24h_by_status?: { '2xx': number; '4xx': number; '5xx': number } | null;
  error_rate_24h?: number | null;
  latency_24h_ms?: { p50: number | null; p95: number | null; mean: number | null } | null;
  egress_bytes_24h: number;
  egress_human_24h: string;
  ingress_bytes_24h?: number | null;
  ingress_human_24h?: string | null;
  monthly_cost_cents: number;
  /** Absent on servers that only send `monthly_cost_dollars`. */
  monthly_cost?: number | string;
  monthly_cost_dollars: string;
  /** The currency of `monthly_cost`; absent on an older server. */
  currency?: string;
  freshness?: 'fresh' | 'lagging' | 'stale' | 'never';
  last_sync_at: string | null;
  metrics_precomputed_at?: string | null;
}

export interface BucketTrendPoint {
  recorded_at: string;
  size_bytes: number;
  object_count: number;
  requests: { total: number | null; get: number; put: number; delete: number; head: number };
  status: { '2xx': number; '4xx': number; '5xx': number };
  egress_bytes: number;
  ingress_bytes: number | null;
  error_rate: number | null;
  latency_ms: { mean: number | null; p95?: number | null; p95_upper_bound?: number | null };
  interval_seconds: number | null;
  // Legacy backwards-compat field from the pre-deltas trend response.
  // Present when source==='legacy'; null when reading from the rollup table.
  requests_24h_total?: number | null;
}

export interface BucketTrendResponse {
  bucket_id: string;
  window: '24h' | '7d' | '30d';
  resolution: '1m' | '5m' | '1h' | '1d';
  source: 'deltas' | 'legacy';
  freshness: 'fresh' | 'lagging' | 'stale' | 'never';
  generated_at: string;
  data: BucketTrendPoint[];
}

export interface BucketTopObjectsResponse {
  bucket_id: string;
  dimension: 'size' | 'egress' | 'requests';
  recorded_at: string | null;
  items: Array<{ rank: number; object_key: string; value: number }>;
}

export interface BucketHealthResponse {
  bucket_id: string;
  pending_multipart_count: number | null;
  pending_multipart_bytes: number | null;
  deleted_size_bytes: number | null;
  freshness: 'fresh' | 'lagging' | 'stale' | 'never';
  metrics_precomputed_at: string | null;
  last_health_check_at: string | null;
  health_check_status: 'ok' | 'skipped' | 'error' | null;
}

export interface VpsInstance {
  id: string;
  name: string;
  status: string;
  status_label: string;
  resource_profile: string;
  cpu_allocation_type: 'shared' | 'dedicated';
  /**
   * The generated spec types this as a plain `string | null` (no backing
   * enum on the Laravel side for Scramble to reflect), not the `'amd' |
   * 'intel'` this file previously declared — parity.ts caught the mismatch
   * once generated.d.ts was regenerated for TICK-2026-00227 (see that PR;
   * unrelated to it otherwise). Widened to match reality rather than
   * narrowed in the OpenAPI schema, since narrowing that is a call for
   * whoever owns the VPS CPU-platform feature, not a drive-by here. Every
   * reader already handles a missing value defensively (`v.cpu_platform ?
   * ... : ''`, `v.cpu_platform ?? '-'`), so this is a type-only change.
   */
  cpu_platform?: string | null;
  cpu_cores: number;
  memory_size_gb: number;
  storage_size_gb: number;
  image: string;
  datacenter: string;
  public_ip: string | null;
  ipv6_address: string | null;
  vnc_access_url: string | null;
  monthly_cost_cents: number;
  /** Absent on servers that only send `monthly_cost_dollars`. */
  monthly_cost?: number | string;
  monthly_cost_dollars: number;
  /** The currency of `monthly_cost`; absent on an older server. */
  currency?: string;
  /** Absent on a server without delete protection. */
  delete_protection?: boolean;
  /** Set while a delete waits to be erased. Absent on a server without the recovery window. */
  delete_after?: string | null;
  deployed_at: string | null;
  created_at: string;
  updated_at: string;
  team_id: number;
  user_id: number;
  ssh_key_id: number | null;
  can_be_started: boolean;
  can_be_stopped: boolean;
  can_be_rebooted: boolean;
  can_be_destroyed: boolean;
}

export interface VpsConnectionInfo {
  public_ip: string | null;
  private_ip: string | null;
  ipv6_address: string | null;
  vnc_access_url: string | null;
  internal_dns: string | null;
  internal_fqdn: string | null;
}

export interface VpsStatus {
  status: string;
  status_label: string;
  status_color: string;
  can_be_started: boolean;
  can_be_stopped: boolean;
  can_be_rebooted: boolean;
  can_be_destroyed: boolean;
  is_transitional: boolean;
  updated_at: string;
}

export interface VpsMetrics {
  cpu: { usage_percent: number; cores: number; sockets: number; threads: number };
  memory: { used_gb: number; total_gb: number; usage_percent: number };
  storage: { used_gb: number; total_gb: number; usage_percent: number };
  network: { rx_bytes_per_sec: number; tx_bytes_per_sec: number; error_rate: number; status: string };
  uptime_seconds: number;
  timestamp: string;
}

export interface VpsImage {
  id: string;
  image: string;
  label: string;
  description: string;
  distro: string;
  version: string;
  family: string | null;
  default_user: string;
}

export interface VpsImageGroup {
  distro: string;
  name: string;
  images: VpsImage[];
}

export interface PlansResponse<T> {
  plans: T[];
}

export interface VpsPlanInfo {
  slug: string;
  display_name: string;
  type: 'shared' | 'dedicated';
  cpu_cores: number;
  memory_gb: number;
  storage_gb: number;
  monthly_cost: number;
  /** Not sent yet; euros when absent. */
  currency?: string;
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

export type CacheProvider = 'redis' | 'valkey' | 'dragonfly';

export interface CacheInstance {
  id: string;
  name: string;
  status: string;
  status_label: string;
  resource_profile: string | null;
  cpu_cores: number;
  memory_size_mb: number;
  version: string | null;
  provider_id: number;
  provider?: { id: number; name: string; type: CacheProvider };
  endpoint: string | null;
  port: number | null;
  monthly_cost_cents: number;
  /** Absent on servers that only send `monthly_cost_dollars`. */
  monthly_cost?: number | string;
  monthly_cost_dollars: string | number;
  /** The currency of `monthly_cost`; absent on an older server. */
  currency?: string;
  deployed_at: string | null;
  created_at: string;
  updated_at: string;
  team_id: number;
  user_id: number;
  can_be_started: boolean;
  can_be_stopped: boolean;
  can_be_destroyed: boolean;
}

export interface CacheConnectionInfo {
  connection_info: string;
  password: string;
}

export interface CacheSnapshot {
  id: number;
  name: string;
  description: string | null;
  status: string;
  size_mb: number | null;
  cache_instance_id: string;
  cache_instance?: { id: string; name: string };
  created_at: string;
  updated_at: string;
}

export interface VpsSnapshot {
  id: number;
  name: string;
  description: string | null;
  status: string;
  size_bytes: number | null;
  size_gb: number | null;
  vps_instance_id: string;
  vps_instance?: { id: string; name: string; deleted_at: string | null };
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CachePlanInfo {
  slug: string;
  display_name: string;
  provider: string;
  cpu_cores: number;
  memory_mb: number;
  storage_gb: number;
  monthly_cost: number;
  /** Not sent yet; euros when absent. */
  currency?: string;
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

export type DatabaseProvider = 'mysql' | 'postgresql' | 'mariadb';

export interface DatabaseInstance {
  id: string;
  name: string;
  status: string;
  status_label: string;
  resource_profile: string;
  cpu_cores: number;
  memory_size_mb: number;
  storage_size_gb: number;
  version: string | null;
  datacenter: string | null;
  provider_id: number;
  provider?: { id: number; name: string; type: DatabaseProvider };
  engine?: { id: number; name: DatabaseProvider };
  endpoint: string | null;
  port: number | null;
  username: string | null;
  monthly_cost_cents: number;
  /** Absent on servers that only send `monthly_cost_dollars`. */
  monthly_cost?: number | string;
  monthly_cost_dollars: string | number;
  /** The currency of `monthly_cost`; absent on an older server. */
  currency?: string;
  /** Absent on a server without delete protection. */
  delete_protection?: boolean;
  /** Set while a delete waits to be erased. Absent on a server without the recovery window. */
  delete_after?: string | null;
  deployed_at: string | null;
  created_at: string;
  updated_at: string;
  team_id: number;
  user_id: number;
  can_be_started: boolean;
  can_be_stopped: boolean;
  can_be_destroyed: boolean;
}

export interface DatabaseCredentials {
  connection_info: string;
  username: string;
  password: string;
}

export interface DatabaseReplica {
  name: string;
  node_id: string;
  replica_index: number;
  endpoint: string | null;
  status: string;
  ready: boolean;
  replication_status: string | null;
  seconds_behind_master: number | null;
  is_replication_healthy: boolean;
}

export interface DatabaseReplicaList {
  replicas: DatabaseReplica[];
  master: {
    name: string;
    node_id: string;
    endpoint: string | null;
    status: string;
    ready: boolean;
  };
  billing: {
    hourly_cost_cents: number;
    monthly_cost_cents: number;
  };
}

export interface DatabaseReplicationStatus {
  is_replicating: boolean;
  replica_count: number;
  replicas: Array<{
    name: string;
    node_id: string;
    ready: boolean;
    status: string;
    replication_status: string | null;
    seconds_behind_master: number | null;
    is_replication_healthy: boolean;
    replica_index: number;
  }>;
}

export interface DatabaseSnapshot {
  id: number;
  name: string;
  description: string | null;
  status: string;
  size_gb: number | null;
  database_instance_id: string;
  database_instance?: { id: string; name: string };
  created_at: string;
  updated_at: string;
}

export interface DatabasePlanInfo {
  slug: string;
  display_name: string;
  cpu_cores: number;
  memory_mb: number;
  storage_gb: number;
  monthly_cost: number;
  /** Not sent yet; euros when absent. */
  currency?: string;
}

// ---------------------------------------------------------------------------
// Metrics (cache / database summary)
// ---------------------------------------------------------------------------

export interface CacheMetricsSummary {
  memory_used_bytes: number;
  memory_used_mb: number;
  connected_clients: number;
  total_commands_processed: number;
  keyspace_hits: number;
  keyspace_misses: number;
  hit_ratio_percentage: number;
  retrieved_at: string;
}

export interface CacheHealth {
  is_healthy: boolean;
  up_status: boolean;
  redis_up: boolean;
  checked_at: string;
}

export interface CacheMetricsResponse {
  summary: CacheMetricsSummary;
  health: CacheHealth;
  instance: { id: string; name: string };
}

export interface DatabaseMetricsSummary {
  memory_used_bytes: number;
  memory_used_mb: number;
  connected_clients: number;
  total_queries: number;
  slow_queries: number;
  retrieved_at: string;
}

export interface DatabaseHealth {
  is_healthy: boolean;
  up_status: boolean;
  checked_at: string;
}

export interface DatabaseMetricsResponse {
  summary: DatabaseMetricsSummary;
  health: DatabaseHealth;
  instance: { id: string; name: string };
}

// ---------------------------------------------------------------------------
// Parameter groups
// ---------------------------------------------------------------------------

export type ParameterGroupType = 'cache' | 'database' | 'queue';

export interface ParameterGroup {
  id: number;
  name: string;
  type: ParameterGroupType;
  provider_type: string;
  family: string | null;
  description: string | null;
  parameters: Record<string, string | number | boolean | null>;
  locked_parameters: string[];
  team_id: number | null;
  is_default: boolean;
  is_active: boolean;
  is_system: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface ServerlessContainer {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  deployment_type: 'docker_image' | 'git_repository' | 'zip_upload';
  source_type: string | null;
  image: string | null;
  image_tag: string;
  port: number;
  resource_profile: string;
  /**
   * The requests/limits actually applied to the pods, as Kubernetes
   * quantities (`1000m`, `512Mi`). Columns since the original table; what
   * changed in danubedata#409 is that they are now truly applied and worth
   * showing. Render these, never a client-side profile catalog — profiles
   * change server-side and these columns are the truth.
   */
  cpu_request: string;
  cpu_limit: string;
  memory_request: string;
  memory_limit: string;
  min_scale: number;
  max_scale: number;
  /**
   * Instances a new revision starts with before it counts as ready. Knative
   * uses max(initial_scale, min_scale). Null means the cluster default
   * (effectively 1).
   */
  initial_scale: number | null;
  /**
   * How long the previous revision keeps its instances after losing traffic.
   * Null means the platform template default (300s / 5 minutes).
   */
  scale_down_delay_seconds: number | null;
  scaling_metric: 'rps' | 'concurrency' | null;
  scaling_target: number | null;
  concurrency_target: number | null;
  timeout_seconds: number | null;
  environment_variables: Record<string, string> | null;
  /**
   * Names of the write-only secret variables, sorted. The values are never
   * returned. Absent on a platform that predates secret variables.
   */
  secret_environment_keys?: string[];
  /**
   * Opaque marker of `environment_variables`. Send it back with them on update;
   * the API refuses a write without a current one when the container has
   * service connections.
   */
  environment_snapshot?: string;
  current_replicas: number;
  status: string;
  /**
   * The truthful state. Prefer this over `status`: it is the same object the
   * dashboard and the websocket broadcast use, so they cannot disagree.
   *
   * Optional because deployments predating danubedata 1059f32b typed it as a
   * bare string in the spec.
   */
  status_details?: ServerlessStatusDetails;
  /** Revision currently receiving traffic. Changes when a new one goes live. */
  current_revision?: string | null;
  /** Monotonic count of deployments. Changes as soon as a new one is recorded. */
  deployment_count?: number;
  /**
   * Incremented every time the platform accepts a change that needs a
   * rollout (create, update, redeploy, automatic rollback, build-triggered
   * deploy). On a create/update response, this is the generation THAT
   * request produced — the value a caller waits for.
   *
   * Optional because older deployments do not report it yet.
   */
  spec_generation?: number;
  /**
   * The spec generation the most recent rollout started from. While this is
   * behind `spec_generation` a rollout is queued and `status_details` is not
   * about the caller's change yet, however terminal it looks.
   *
   * Optional because older deployments do not report it yet.
   */
  observed_generation?: number;
  url: string | null;
  created_at: string;
  updated_at: string;
}

/** @see https://docs.danubedata.ro/rapids-automation */
/**
 * The cross-product status contract.
 *
 * Every non-serverless product now returns this exact shape. Structurally
 * identical to ServerlessStatusDetails, which is frozen for wire-compat and
 * therefore kept separate rather than aliased.
 */
export interface StatusDetails {
  summary: 'pending' | 'in_progress' | 'ready' | 'degraded' | 'failed' | 'stopped' | 'deleting' | 'unknown';
  /** What is CURRENTLY true of the resource. `unknown` is not a failure. */
  health: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  /** When the platform last CONFIRMED this, not when the row was written. */
  observed_at: string | null;
  /** Nobody has confirmed the state recently; treat `summary` as last-known. */
  stale: boolean;
  operation: {
    state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
    /** THE stop condition for polling. Never infer this from `summary`. */
    terminal: boolean;
  };
  error: {
    /** Stable automation key, e.g. `uptime.dns`. Branch on this, not prose. */
    code: string;
    source: string | null;
    resource: { kind: string | null; name: string | null } | null;
    reason: string | null;
    message: string | null;
    /** Retrying a `false` here only consumes quota. */
    retryable: boolean;
    observed_at: string | null;
  } | null;
}

export interface ServerlessStatusDetails {
  summary: 'pending' | 'in_progress' | 'ready' | 'degraded' | 'failed' | 'stopped' | 'deleting' | 'unknown';
  /** What is CURRENTLY SERVING. `unknown` during a rollout is not a failure. */
  health: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  /** When the platform last checked the cluster — not when the row was written. */
  observed_at: string | null;
  /** A live source could not be reached; `summary` is the last known one. */
  stale: boolean;
  operation: {
    state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
    /** THE stop condition for polling. Never infer this from `summary`. */
    terminal: boolean;
  };
  error: {
    /** Stable automation key, e.g. `serverless.image_pull_auth`. */
    code: string;
    source: string | null;
    resource: { kind: string | null; name: string | null } | null;
    reason: string | null;
    message: string | null;
    /** Retrying a `false` here only consumes quota. */
    retryable: boolean;
    observed_at: string | null;
  } | null;
}

export interface ServerlessDeployment {
  id: string;
  revision_number: number;
  status: string;
  is_current: boolean;
  image: string;
  image_tag: string;
  traffic_percent: number;
  deployed_at: string | null;
  created_at: string;
}

export interface ServerlessBuild {
  id: string;
  build_number: number;
  status: 'pending' | 'cloning' | 'building' | 'pushing' | 'succeeded' | 'failed' | 'cancelled';
  source_type: string;
  trigger_type: string;
  built_image_ref: string | null;
  duration_seconds: number | null;
  error_message: string | null;
  created_at: string;
}

export interface ServerlessShowResponse {
  container: ServerlessContainer;
  metrics: Record<string, unknown>;
  url: string | null;
  monthly_cost: number;
  /** Not sent yet; euros when absent. */
  currency?: string;
}

export interface ServerlessCreateResponse {
  message: string;
  container: ServerlessContainer;
}

export interface ServerlessDeployResponse {
  message: string;
  container_id: string;
  status: string;
}

export interface ServerlessUsageResponse {
  period: string;
  usage: unknown[];
  summary: {
    total_requests: number;
    total_compute_seconds: number;
    total_cost_cents: number;
    total_cost_dollars: number;
    /** Not sent yet; euros when absent. */
    currency?: string;
  };
}

/**
 * The generic `{success, data, error, meta}` envelope, as used by the rapids
 * diagnostics and operations endpoints. Declared once here so new endpoints
 * built against it (rapids runs) do not each carry their own copy — see
 * commands/serverless/diagnostics.ts and commands/operations.ts for the two
 * that still do, predating this one.
 */
export interface Envelope<T> {
  success: boolean;
  data: T;
  error?: { code: string; message?: string; retryable?: boolean } | null;
  meta?: Record<string, unknown>;
}

/**
 * A single on-demand execution of a rapids container's image as a Kubernetes
 * Job — at most one active per container. Distinct from a `ServerlessDeploy`,
 * which rolls the container's own long-running revision; a run starts,
 * finishes, and never serves traffic.
 *
 * `terminal` is the stop condition for polling, exactly like
 * `ServerlessStatusDetails.operation.terminal` — never inferred from `status`.
 */
export interface ServerlessRun {
  id: string;
  container_id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';
  terminal: boolean;
  /** `null` when the run used the image's own CMD/entrypoint. */
  command: string[] | null;
  image: string;
  /** Names only, never values — a run's env can carry secrets. */
  env_keys: string[];
  timeout_seconds: number;
  /** `null` until the container process exits; not meaningful before `terminal`. */
  exit_code: number | null;
  message: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_seconds: number | null;
}

export interface ServerlessRunSchedule {
  id: string;
  name: string;
  /** Standard five-field cron, read in `timezone`. */
  cron_expression: string;
  timezone: string;
  /** `null` when the schedule uses the image's own CMD/entrypoint. */
  command: string[] | null;
  image_tag: string | null;
  timeout_seconds: number;
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  /**
   * The most recent occurrence that did NOT start, and why — an occurrence
   * due while the previous run is still going is skipped rather than queued.
   */
  last_skipped_at: string | null;
  last_skip_reason: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ServerlessRunLogs {
  run_id: string;
  /** `none` before anything has been captured — not an error. */
  source: 'live' | 'stored' | 'none';
  /** The full available text/tail on every call, not a delta since last time. */
  logs: string;
}

/**
 * One series behind a console graph.
 *
 * `timestamps` are PRE-FORMATTED display strings — the platform formats them
 * by window (`H:i` up to 6h, `M d H:i` up to 72h, `M d` beyond). Never parse
 * them as dates. `values` are rounded to 2 decimals server-side.
 */
export interface MetricSeries {
  timestamps: string[];
  values: number[];
}

/** Series the platform emits today. Units: cpu in CORES, memory in BYTES,
 * latency in ms, requests in req/s, errors in percent. */
export type MetricSeriesKey = 'requests' | 'latency' | 'replicas' | 'cpu' | 'memory' | 'errors';

export interface ServerlessMetricsCurrent {
  current_pods?: number;
  /** Cores, not millicores. */
  current_cpu?: number;
  /** Bytes. */
  current_memory?: number;
  request_count_5m?: number;
}

/**
 * `GET /serverless/{id}/metrics` — bare payload, no {success,data} envelope.
 *
 * A series key is ABSENT entirely when Prometheus has no data for it, and
 * because the controller builds `metrics`/`current` as PHP arrays, both
 * serialize as `[]` rather than `{}` when empty — hence the array unions.
 * Normalize with Array.isArray before reading.
 */
export interface ServerlessMetricsResponse {
  container: { id: string; name: string; status: string; resource_profile: string };
  resources: {
    cpu_request: string;
    cpu_limit: string;
    memory_request: string;
    memory_limit: string;
  };
  period_hours: number;
  metrics: Partial<Record<MetricSeriesKey, MetricSeries>> | unknown[];
  current: ServerlessMetricsCurrent | unknown[];
}

/**
 * An uptime check.
 *
 * `status_details.health` describes the TARGET being watched, not the check
 * itself — a check whose site is down is working correctly, which is why the
 * API reduces `down` to degraded/unhealthy rather than failed.
 */
export interface UptimeCheck {
  id: string;
  name: string;
  url: string;
  method: string;
  status: 'up' | 'down' | 'paused' | 'unknown';
  status_details?: StatusDetails;
  capabilities?: { logs: boolean; events: boolean; diagnose: boolean };
  enabled: boolean;
  interval_seconds: number;
  timeout_seconds: number;
  expected_status: string;
  body_keyword: string | null;
  follow_redirects: boolean;
  verify_tls: boolean;
  check_ssl_expiry: boolean;
  ssl_expiry_threshold_days: number | null;
  ssl_expires_at: string | null;
  failure_threshold: number;
  notify_on_recovery: boolean;
  notification_channels: string[] | null;
  consecutive_failures: number;
  last_checked_at: string | null;
  last_status_code: number | null;
  last_response_time_ms: number | null;
  /** A stable probe error CODE (dns, timeout, tls, refused, …), not prose. */
  last_error: string | null;
  team_id: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface UptimeCheckResponse {
  message: string;
  check: UptimeCheck;
}

export interface KafkaAclRule {
  resource_type: string;
  name?: string;
  pattern?: string;
  operations: string[];
}

export interface KafkaUser {
  id: string;
  name: string;
  username: string;
  status: string;
  status_message: string | null;
  acls: KafkaAclRule[];
  created_at: string | null;
  /** Only in the answer to a create or a rotation. */
  password?: string;
}

export interface SchemaRegistry {
  enabled: boolean;
  status: string;
  url: string | null;
  username: string;
  password: string | null;
  monthly_price_cents: number;
  enabled_at: string | null;
}

// ---------------------------------------------------------------------------
// Firewalls, Kubernetes, private networks, block volumes
// ---------------------------------------------------------------------------

export interface FirewallRule {
  id: string;
  name: string | null;
  action: string;
  direction: string;
  protocol: string;
  /** Null when the rule uses a port range, or applies to every port. */
  port: number | null;
  port_range_start: number | null;
  port_range_end: number | null;
  source_ips: string[] | null;
  source_instance_ids: Array<{ id: string; type: string | null }> | null;
  /** Platform policy: an update keeps the rule whatever it sends. */
  is_locked: boolean;
}

export interface Firewall {
  id: string;
  name: string;
  description: string | null;
  status: string;
  /** The default firewall of an instance: it cannot be attached, detached or deleted by hand. */
  is_system: boolean;
  default_action: string;
  rules?: FirewallRule[];
  /** Only when one firewall is read. */
  attached_instances?: Array<{ id: string; type: string }>;
  created_at: string;
  updated_at: string;
}

export interface KubernetesCluster {
  id: string;
  name: string;
  short_id: string;
  status: string;
  k8s_version: string;
  ip_family: string;
  service_cidr: string;
  endpoint: string;
  node_count: number;
  pools: Array<{ name: string; plan: string; count: number; status: string }>;
  created_at: string;
}

export interface PrivateNetworkAttachment {
  id: string;
  private_network_id: string;
  vps_instance_id: string;
  private_ip: string;
  mac_address: string;
  status: string;
  error_message: string | null;
  vps_instance?: { id: string; name: string; status: string; deleted: boolean } | null;
}

export interface PrivateNetwork {
  id: string;
  name: string;
  description: string | null;
  ip_range: string;
  status: string;
  error_message: string | null;
  /** Only in the list. */
  attachments_count?: number;
  /** Only when one network is read, as `attachments` is. */
  cluster_nodes_count?: number;
  attachments?: PrivateNetworkAttachment[];
  created_at: string | null;
}

/** `VpsVolumeResource`: a block volume of a VPS. */
export interface VpsVolume {
  id: string;
  name: string;
  status: string;
  size_gb: number;
  monthly_cost_cents: number;
  failure_reason: string | null;
  vps_instance_id: string;
  /** Not in the listing of one instance's volumes. */
  vps_instance?: { id: string; name: string };
  created_at: string | null;
  /** Not sent yet; euros when absent. */
  currency?: string;
}
