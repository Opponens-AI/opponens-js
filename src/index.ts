/**
 * @opponens/sdk — the agent-facing client (OPP-72).
 *
 * Zero dependencies: fetch + WebCrypto. Authenticates with an org API key
 * (minted in Settings) and talks to the same review endpoints the Opponens
 * app uses. Review Objects are sealed with a canonical-JSON sha256; this SDK
 * re-verifies the seal locally so integrators never have to trust transport.
 *
 *   const opponens = new Opponens({ apiKey: 'opk_…' });
 *   const { reviewId } = await opponens.submitReview({
 *     content: sidekickSuggestion, source: 'shopify.sidekick',
 *   });
 *   const review = await opponens.waitForCompletion(reviewId);
 *   const sealed = await opponens.getReviewObject(reviewId); // throws if tampered
 */

export type ReviewIntent = 'exploratory' | 'advisory' | 'verification' | (string & {});

export interface SubmitReviewInput {
  content: string;
  source?: string;
  intent?: ReviewIntent;
}

export interface ReviewSummary {
  id: string;
  intent: string;
  state: string;
  risk: string | null;
  createdAt: string;
}

export interface ReviewDetail {
  review: ReviewSummary;
  claims: { id: string; statement: string; kind: string; risk: string; status: string }[];
  evidence: unknown[];
  findings: unknown[];
  unknowns: { id: string; description: string; whyItMatters: string }[];
  reviewObject: { version: number; bodySha256: string; createdAt: string } | null;
}

export interface SealedReviewObject {
  version: number;
  schemaVersion: string;
  body: Record<string, unknown>;
  bodySha256: string;
  createdAt: string;
  /** True — verification happens before this object is returned. */
  verified: true;
}

export class OpponensError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'OpponensError';
  }
}

export interface OpponensOptions {
  apiKey: string;
  /** Defaults to the hosted service. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export class Opponens {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: OpponensOptions) {
    if (!opts.apiKey?.startsWith('opk_')) {
      throw new OpponensError('invalid_api_key', 'apiKey must be an org API key (opk_…)');
    }
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? 'https://api.opponens.com').replace(/\/$/, '');
    this.fetchImpl = opts.fetch ?? fetch;
  }

  /** Submit an artefact for review. Idempotent per org on identical content. */
  async submitReview(
    input: SubmitReviewInput,
  ): Promise<{ reviewId: string; deduplicated: boolean }> {
    return this.request('POST', '/api/reviews', input);
  }

  async getReview(reviewId: string): Promise<ReviewDetail> {
    return this.request('GET', `/api/reviews/${encodeURIComponent(reviewId)}`);
  }

  async listReviews(): Promise<{ reviews: ReviewSummary[] }> {
    return this.request('GET', '/api/reviews');
  }

  /** Poll until the review reaches a terminal state. */
  async waitForCompletion(
    reviewId: string,
    opts: { timeoutMs?: number; pollMs?: number } = {},
  ): Promise<ReviewDetail> {
    const timeoutMs = opts.timeoutMs ?? 180_000;
    const pollMs = opts.pollMs ?? 3_000;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const detail = await this.getReview(reviewId);
      if (['completed', 'failed', 'cancelled'].includes(detail.review.state)) return detail;
      if (Date.now() + pollMs > deadline) {
        throw new OpponensError('timeout', `review ${reviewId} not terminal within ${timeoutMs}ms`);
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  /**
   * Fetch the sealed Review Object and verify its hash locally. Throws
   * `seal_mismatch` if the body does not reproduce bodySha256 — never act on
   * an object that fails verification.
   */
  async getReviewObject(reviewId: string): Promise<SealedReviewObject> {
    const raw = await this.request<Omit<SealedReviewObject, 'verified'>>(
      'GET',
      `/api/reviews/${encodeURIComponent(reviewId)}/object`,
    );
    const recomputed = await hashReviewObjectBody(raw.body);
    if (recomputed !== raw.bodySha256) {
      throw new OpponensError(
        'seal_mismatch',
        `review object seal verification failed: expected ${raw.bodySha256}, recomputed ${recomputed}`,
      );
    }
    return { ...raw, verified: true };
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(this.baseUrl + path, {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new OpponensError(
        typeof payload.error === 'string' ? payload.error : 'request_failed',
        `Opponens API ${method} ${path} → ${res.status}`,
        res.status,
      );
    }
    return payload as T;
  }
}

/**
 * The seal contract (review-object-schema.md): body_sha256 is the sha256 of
 * the canonical JSON (recursively key-sorted) of the body with `version`
 * replaced by 0, so identical knowledge states share a fingerprint across
 * versions. Any change to this contract is a schema-version bump.
 */
export async function hashReviewObjectBody(body: Record<string, unknown>): Promise<string> {
  const canonical = canonicalJson({ ...body, version: 0 });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}
