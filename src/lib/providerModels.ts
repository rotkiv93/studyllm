import { LOCAL_ROUTER_PLACEHOLDER_KEY, PROVIDER_MANIFEST, type ProviderType } from "./providers";
import { fetchModelCatalog, lookupToolSupport } from "./modelCatalog";

/**
 * A live model plus what we know about its tool-calling support:
 * `true`/`false` when known, `undefined` when we couldn't determine it (the UI then
 * leaves it unbadged and never filters it out).
 */
export interface ModelInfo {
  id: string;
  supportsTools?: boolean;
}

interface ModelsSource {
  /** Absolute URL to GET (the default; a local router's URL is derived from the saved base URL). */
  url: string;
  /** True for a router on the student's machine whose `/models` lives under their own base URL. */
  usesBaseURL?: boolean;
  /** False for registries that are public (no key needed to list models). */
  requiresApiKey: boolean;
  /** Extracts models from the parsed JSON body — shapes differ per provider. */
  parse: (body: unknown) => ModelInfo[];
  /** Drops ids that aren't usable chat models (audio/embedding/image variants etc). */
  filter?: (id: string) => boolean;
}

/** OpenAI-style `{ data: [{ id }] }` — no capability metadata, so supportsTools stays unknown. */
function openAiStyle(body: unknown): ModelInfo[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data
    .map((m) => (m as { id?: unknown })?.id)
    .filter((id): id is string => typeof id === "string")
    .map((id) => ({ id }));
}

/** OpenRouter exposes `supported_parameters`, which contains "tools" for tool-capable models. */
function openRouterStyle(body: unknown): ModelInfo[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data
    .map((m) => m as { id?: unknown; supported_parameters?: unknown })
    .filter((m): m is { id: string; supported_parameters?: unknown } => typeof m?.id === "string")
    .map((m) => ({
      id: m.id,
      supportsTools: Array.isArray(m.supported_parameters)
        ? m.supported_parameters.includes("tools")
        : undefined,
    }));
}

/** Mistral exposes `capabilities.function_calling` per model. */
function mistralStyle(body: unknown): ModelInfo[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data
    .map((m) => m as { id?: unknown; capabilities?: { function_calling?: unknown } })
    .filter((m): m is { id: string; capabilities?: { function_calling?: unknown } } => typeof m?.id === "string")
    .map((m) => ({
      id: m.id,
      supportsTools:
        typeof m.capabilities?.function_calling === "boolean"
          ? m.capabilities.function_calling
          : undefined,
    }));
}

const excludes = (keywords: string[]) => (id: string) => {
  const lower = id.toLowerCase();
  return !keywords.some((k) => lower.includes(k));
};

const MODELS_SOURCE: Partial<Record<ProviderType, ModelsSource>> = {
  groq: {
    url: "https://api.groq.com/openai/v1/models",
    requiresApiKey: true,
    parse: openAiStyle,
    filter: excludes(["whisper", "tts"]),
  },
  cerebras: {
    url: "https://api.cerebras.ai/v1/models",
    requiresApiKey: true,
    parse: openAiStyle,
  },
  mistral: {
    url: "https://api.mistral.ai/v1/models",
    requiresApiKey: true,
    parse: mistralStyle,
    filter: excludes(["embed", "moderat", "ocr"]),
  },
  gemini: {
    // The OpenAI-compatible surface (same one used for chat) also serves GET /models.
    url: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    requiresApiKey: true,
    parse: openAiStyle,
    filter: excludes(["embedding", "aqa", "imagen", "veo", "tts"]),
  },
  openrouter: {
    // Public catalog with pricing; only the $0 "free" tier is relevant to this app.
    url: "https://openrouter.ai/api/v1/models",
    requiresApiKey: false,
    parse: openRouterStyle,
    filter: (id) => id.endsWith(":free"),
  },
  nvidia: {
    // OpenAI-compatible catalog; capability metadata comes from models.dev enrichment.
    url: "https://integrate.api.nvidia.com/v1/models",
    requiresApiKey: true,
    parse: openAiStyle,
    filter: excludes(["embed", "rerank", "embedqa", "vila", "ocr"]),
  },
  cohere: {
    // Cohere's OpenAI-compatibility surface serves GET /models with a (trial) key.
    url: "https://api.cohere.ai/compatibility/v1/models",
    requiresApiKey: true,
    parse: openAiStyle,
    filter: excludes(["embed", "rerank"]),
  },
  "github-models": {
    // The inference host's own /models needs a token; the public catalog doesn't.
    url: "https://models.github.ai/catalog/models",
    requiresApiKey: false,
    parse: (body) =>
      Array.isArray(body)
        ? body
            .map((m) => (m as { id?: unknown })?.id)
            .filter((id): id is string => typeof id === "string")
            .map((id) => ({ id }))
        : [],
  },
  omniroute: {
    // OmniRoute serves an OpenAI-style catalog from the router the student runs locally. The key is
    // optional (a fresh local install may not enforce one), so listing never waits for it.
    url: "http://localhost:20128/v1/models",
    usesBaseURL: true,
    requiresApiKey: false,
    parse: openAiStyle,
  },
  ollama: {
    url: "http://localhost:11434/api/tags",
    usesBaseURL: true,
    requiresApiKey: false,
    parse: ollamaTags,
    // Embedding-only models can't chat.
    filter: excludes(["embed", "bge-", "minilm"]),
  },
};

const OLLAMA_CAPS_CACHE = new Map<string, boolean>();
/** Models beyond this many get no badge instead of one more request each. */
const OLLAMA_SHOW_LIMIT = 50;

/** Forgets cached `/api/show` answers — on an explicit "Check again", or between tests. */
export function clearOllamaCapsCache(): void {
  OLLAMA_CAPS_CACHE.clear();
}

/**
 * Asks a running Ollama what a model can do (`/api/show` → `capabilities`, e.g. ["completion",
 * "tools"]). Local and exact, so it beats the catalog; undefined when the answer isn't there.
 */
async function ollamaSupportsTools(
  root: string,
  model: string,
  headers: Record<string, string>,
): Promise<boolean | undefined> {
  const cacheKey = `${root}|${model}`;
  const cached = OLLAMA_CAPS_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;
  try {
    const res = await fetch(joinUrl(root, "api/show"), {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
    });
    if (!res.ok) return undefined;
    const caps = ((await res.json()) as { capabilities?: unknown }).capabilities;
    if (!Array.isArray(caps)) return undefined;
    const tools = caps.includes("tools");
    OLLAMA_CAPS_CACHE.set(cacheKey, tools);
    return tools;
  } catch {
    return undefined;
  }
}

/** Ollama's `/api/tags`: `{ models: [{ name }] }`. Capabilities come later from `/api/show`. */
function ollamaTags(body: unknown): ModelInfo[] {
  const models = (body as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return [];
  return models
    .map((m) => (m as { name?: unknown })?.name)
    .filter((id): id is string => typeof id === "string")
    .map((id) => ({ id }));
}

/** Joins a base URL and a path without doubling or dropping the slash between them. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

/**
 * Tidies a server address the student typed or pasted into the OpenAI-compatible base URL the chat
 * needs: adds `http://` when there is no scheme and `/v1` when there is no path, and drops a pasted
 * `/chat/completions`.
 */
export function normalizeBaseURL(input: string): string {
  let url = input.trim();
  if (!url) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
  url = url.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
  return /^[a-z]+:\/\/[^/]+$/i.test(url) ? `${url}/v1` : url;
}

/**
 * Model list of an Ollama server. Ollama itself (local or remote) answers `/api/tags`; an
 * OpenAI-compatible proxy in front of it (LiteLLM) has no such route, so fall back to `/models`.
 */
async function fetchOllamaModels(
  source: ModelsSource,
  baseURL: string,
  headers: Record<string, string>,
): Promise<ModelInfo[] | null> {
  const v1 = normalizeBaseURL(baseURL) || PROVIDER_MANIFEST.ollama.baseURL;
  const root = v1.replace(/\/v1$/, "");
  const usable = (models: ModelInfo[]) =>
    models.filter((m) => source.filter!(m.id)).sort((a, b) => a.id.localeCompare(b.id));

  const tags = await fetch(joinUrl(root, "api/tags"), { headers });
  if (tags.ok) {
    const body = (await tags.json().catch(() => null)) as { models?: unknown } | null;
    if (Array.isArray(body?.models)) {
      return Promise.all(
        usable(ollamaTags(body)).map(async (m, i) => ({
          ...m,
          supportsTools: i < OLLAMA_SHOW_LIMIT ? await ollamaSupportsTools(root, m.id, headers) : undefined,
        })),
      );
    }
  }

  const res = await fetch(joinUrl(v1, "models"), { headers });
  if (!res.ok) return null;
  return usable(openAiStyle(await res.json()));
}

/** Long enough for a server that has to load the model into memory first. */
const TEST_TIMEOUT_MS = 90_000;

/**
 * Sends one tiny chat request, the same call the chat makes, and reports what came back. Listing
 * models can work while chatting doesn't (a key not allowed to use that model), so this asks for real.
 */
export async function testChatConnection(
  baseURL: string,
  apiKey: string,
  model: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = apiKey.trim();
  if (key && key !== LOCAL_ROUTER_PLACEHOLDER_KEY) headers.Authorization = `Bearer ${key}`;
  try {
    const res = await fetch(joinUrl(normalizeBaseURL(baseURL), "chat/completions"), {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages: [{ role: "user", content: "Hi" }], max_tokens: 5 }),
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    if (res.ok) return { ok: true };
    // OpenAI-style `{error:{message}}`, Ollama's `{error:"..."}`, or plain text.
    const text = await res.text();
    let detail = text;
    try {
      const body = JSON.parse(text) as { error?: string | { message?: string } };
      detail = (typeof body.error === "string" ? body.error : body.error?.message) ?? text;
    } catch {
      /* not JSON */
    }
    return { ok: false, error: `${res.status} ${detail}`.trim().slice(0, 300) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function providerSupportsLiveModels(type: ProviderType): boolean {
  return type in MODELS_SOURCE;
}

export function providerModelsNeedApiKey(type: ProviderType): boolean {
  return MODELS_SOURCE[type]?.requiresApiKey ?? false;
}

/**
 * Fetches the live model list for a provider directly from its HTTPS API — same
 * cross-origin path the chat requests already use, no Rust hop needed. Each model is
 * enriched with tool-calling support: the provider's own metadata when available
 * (OpenRouter/Mistral), otherwise the models.dev catalog, otherwise left unknown.
 * Returns null (never throws) when the list can't be loaded, so callers fall back to
 * the manifest's hardcoded `suggestedModels` and the model field stays a free-text input.
 */
export async function fetchProviderModels(
  type: ProviderType,
  apiKey: string,
  /** Saved/edited base URL — only consulted for OmniRoute and Ollama, whose address can differ. */
  baseURL?: string,
): Promise<ModelInfo[] | null> {
  const source = MODELS_SOURCE[type];
  if (!source) return null;
  if (source.requiresApiKey && !apiKey.trim()) return null;

  try {
    const headers: Record<string, string> = {};
    // The placeholder stands for "no key" (a local server), so it is never sent.
    const key = apiKey.trim();
    if (key && key !== LOCAL_ROUTER_PLACEHOLDER_KEY) headers.Authorization = `Bearer ${key}`;
    if (type === "ollama") return await fetchOllamaModels(source, baseURL ?? "", headers);
    const root = baseURL?.trim() ?? "";
    const url = source.usesBaseURL && root ? joinUrl(root, "models") : source.url;
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    const body: unknown = await res.json();

    const seen = new Set<string>();
    const parsed = source.parse(body).filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
    const filtered = source.filter ? parsed.filter((m) => source.filter!(m.id)) : parsed;

    // Fill in any still-unknown capability from the external catalog.
    const catalog = await fetchModelCatalog();
    const enriched = filtered.map((m) =>
      m.supportsTools === undefined
        ? { ...m, supportsTools: lookupToolSupport(catalog, type, m.id) }
        : m,
    );

    return enriched.sort((a, b) => a.id.localeCompare(b.id));
  } catch {
    return null;
  }
}

/**
 * Picks the model to auto-select for a provider once its live list is known, preferring
 * tool-capable free models so a freshly-added provider can run MCP tools out of the box:
 *   1. the highest-priority curated `suggestedModel` present in the live list and not known to
 *      lack tools (curation is trusted, so unknown capability still counts here);
 *   2. otherwise the first live model explicitly flagged tool-capable;
 *   3. otherwise the manifest's `defaultModel` (also the fallback when `models` is empty/undefined).
 * Users can always override afterward — this only chooses a sensible starting point.
 */
export function pickBestModel(type: ProviderType, models: ModelInfo[] | null): string {
  const fallback = PROVIDER_MANIFEST[type].defaultModel;
  if (!models || models.length === 0) return fallback;

  // 1. Curated suggestions in priority order — pick the flagship first when it's live.
  for (const id of PROVIDER_MANIFEST[type].suggestedModels) {
    // Ollama lists models with their tag (`llama3.2:latest`).
    const live = models.find((m) => m.id === id || (type === "ollama" && m.id.startsWith(`${id}:`)));
    if (live && live.supportsTools !== false) return live.id;
  }

  // 2. Any other model the live list explicitly reports as tool-capable.
  const firstToolCapable = models.find((m) => m.supportsTools === true);
  if (firstToolCapable) return firstToolCapable.id;

  // Whatever the student has installed beats a model they would still have to download.
  if (type === "ollama") return (models.find((m) => m.supportsTools !== false) ?? models[0]).id;

  return fallback;
}
