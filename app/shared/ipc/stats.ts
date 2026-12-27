// Public season stats (stats.*).

// --- stats --- (types)

/** Where stats.fetch goes: FTCScout (no key) or the FTC Events API (the user's own key, Advanced). */
export type StatsSource = 'ftcscout' | 'ftcEvents';
export interface StatsFetchRequest {
  source: StatsSource;
  /**
   * The path under the source's base URL, starting with '/': FTCScout REST "/rest/v1/teams/<n>/events/<season>" or
   * "/graphql"; FTC Events "/v2.0/<season>/...".  The main process refuses anything that leaves the allowlisted host.
   */
  route: string;
  /** Query-string values (encoded by the main process). */
  query?: Record<string, string | number>;
  /** FTCScout GraphQL only (route "/graphql"): sent as a POST body. */
  graphql?: { query: string; variables?: Record<string, unknown> };
  /** Skip the cache (the Refresh button); the answer still refreshes the cache. */
  refresh?: boolean;
}
export interface StatsFetchResult {
  ok: boolean;
  /** HTTP status (0 when no answer arrived: offline, timeout, refused redirect). */
  status: number;
  /** The parsed JSON body, or null. */
  data: unknown;
  /** When the data was fetched from the source (ms since the epoch; for a cache hit, the original fetch time). */
  fetchedAt: number;
  fromCache: boolean;
  /** One sentence for the user when ok is false. */
  error?: string;
}
/** The FTC Events API key's storage (never the key itself). */
export interface StatsEventsKeyStatus {
  /** A key is available (stored, or held for this session only). */
  stored: boolean;
  /** The username that goes with the key, for "Signed in as". */
  user?: string;
  /** False when safeStorage cannot encrypt here: the key is kept for this session only and never written. */
  encrypted: boolean;
}
