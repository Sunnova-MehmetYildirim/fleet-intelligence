type CachedGet = { status: number; text: string; contentType: string };

const stored = new Map<string, CachedGet>();
const storedOrder: string[] = [];
const inflight = new Map<string, Promise<CachedGet>>();
const CACHE_LIMIT = 40;

function shareableGet(input: string, init: RequestInit) {
  const method = (init.method || "GET").toUpperCase();
  return method === "GET" && !init.body && !input.includes("/api/auth/");
}

function remember(input: string, value: CachedGet) {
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
  stored.clear();
  storedOrder.length = 0;
}

export function apiFetch(input: string, init: RequestInit = {}) {
  if (!shareableGet(input, init)) {
    return fetch(input, { ...init, credentials: "include" }).then((response) => {
      if (response.status === 401 && !input.includes("/api/auth/")) {
        window.dispatchEvent(new CustomEvent("fi-unauthorized"));
      }
      return response;
    });
  }

  const hit = stored.get(input);
  if (hit) return Promise.resolve(asResponse(hit));

  let pending = inflight.get(input);
  if (!pending) {
    pending = fetch(input, { credentials: "include" })
      .then(async (response) => {
        if (response.status === 401) {
          window.dispatchEvent(new CustomEvent("fi-unauthorized"));
        }
        const value = {
          status: response.status,
          text: await response.text(),
          contentType: response.headers.get("content-type") || "application/json",
        };
        remember(input, value);
        return value;
      })
      .finally(() => {
        inflight.delete(input);
      });
    inflight.set(input, pending);
  }
  return pending.then(asResponse);
}
