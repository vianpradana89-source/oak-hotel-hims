const TOKEN_KEY = 'oak_hims_auth_token';
const MAX_429_RETRIES = 3;
const MAX_GET_NET_RETRIES = 2;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function authenticatedFetch(
  url: string,
  init?: RequestInit
): Promise<Response> {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = new Headers(init?.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const method = (init?.method || 'GET').toUpperCase();
  const isIdempotent = method === 'GET' || method === 'HEAD';
  let lastResponse: Response | null = null;
  let netErrorCount = 0;

  for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt++) {
    if (attempt > 0) {
      const delayMs = 300 * attempt + Math.floor(Math.random() * 120);
      await sleep(delayMs);
    }
    try {
      const res = await fetch(url, { ...init, headers });
      const shouldRetry =
        res.status === 429 ||
        (isIdempotent && (res.status === 502 || res.status === 503 || res.status === 504));
      if (!shouldRetry) {
        return res;
      }
      lastResponse = res;
    } catch (netErr: any) {
      // Strictly never auto-retry mutating requests (POST/PUT/PATCH/DELETE) or aborted requests
      const isAborted =
        netErr?.name === 'AbortError' || Boolean(init?.signal && init.signal.aborted);
      if (!isIdempotent || isAborted || netErrorCount >= MAX_GET_NET_RETRIES) {
        throw netErr;
      }
      netErrorCount += 1;
    }
  }
  return lastResponse!;
}



