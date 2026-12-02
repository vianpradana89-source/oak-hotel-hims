const TOKEN_KEY = 'oak_hims_auth_token';
const MAX_429_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function authenticatedFetch(
  url: string,
  init?: RequestInit
): Promise<Response> {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = new Headers(init?.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let lastResponse: Response | null = null;
  for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt++) {
    if (attempt > 0) {
      const delayMs = 350 * attempt + Math.floor(Math.random() * 120);
      await sleep(delayMs);
    }
    const res = await fetch(url, { ...init, headers });
    if (res.status !== 429) {
      return res;
    }
    lastResponse = res;
  }
  return lastResponse!;
}

