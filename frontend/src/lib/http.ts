type CachedGet = { status: number; text: string; contentType: string };

const stored = new Map<string, CachedGet>();
const storedOrder: string[] = [];
const inflight = new Map<string, Promise<CachedGet>>();
const CACHE_LIMIT = 40;
let cacheEpoch = 0;

function shareableGet(input: string, init: RequestInit) {
  const method = (init.method || "GET").toUpperCase();
  return method === "GET" && !init.body && !input.includes("/api/auth/");
}

function remember(input: string, value: CachedGet, epoch: number) {
  if (epoch !== cacheEpoch) return;
  if (value.status < 200 || value.status >= 300) return;
  if (!stored.has(input)) storedOrder.push(input);
  stored.set(input, value);
  while (storedOrder.length > CACHE_LIMIT) {
    const oldest = storedOrder.shift();
    if (oldest) stored.delete(oldest);
  }
}

function asResponse(value: CachedGet) {
  return new Response(value.text, {
    status: value.status,
    headers: { "content-type": value.contentType },
  });
}

export function clearGetCache() {
  cacheEpoch += 1;
  stored.clear();
  storedOrder.length = 0;
  inflight.clear();
}

export function apiFetch(input: string, init: RequestInit = {}) {
  const epoch = cacheEpoch;
  if (!shareableGet(input, init)) {
    return fetch(input, { ...init, credentials: "include", cache: "no-store" }).then((response) => {
      if (response.status === 401 && !input.includes("/api/auth/")) {
        window.dispatchEvent(new CustomEvent("fi-unauthorized"));
      }
      return response;
    });
  }

  const hit = stored.get(input);
  if (hit && epoch === cacheEpoch) return Promise.resolve(asResponse(hit));

  let pending = inflight.get(input);
  if (!pending || epoch !== cacheEpoch) {
    const request = fetch(input, { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401) {
          window.dispatchEvent(new CustomEvent("fi-unauthorized"));
        }
        const value = {
          status: response.status,
          text: await response.text(),
          contentType: response.headers.get("content-type") || "application/json",
        };
        remember(input, value, epoch);
        return value;
      })
      .finally(() => {
        if (inflight.get(input) === request) inflight.delete(input);
      });
    pending = request;
    if (epoch === cacheEpoch) inflight.set(input, pending);
  }
  return pending.then(asResponse);
}
