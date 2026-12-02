const TOKEN_KEY = 'oak_hims_auth_token';

const MAX_CONCURRENT_REQUESTS = 4;
const MAX_429_RETRIES = 3;

let activeRequests = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeRequests < MAX_CONCURRENT_REQUESTS) {
    activeRequests++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    waitQueue.push(() => {
      activeRequests++;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeRequests = Math.max(0, activeRequests - 1);
  const next = waitQueue.shift();
  if (next) {
    next();
  }
}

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

  await acquireSlot();
  try {
    let lastResponse: Response | null = null;
    for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt++) {
      if (attempt > 0) {
        const delayMs = 450 * attempt + Math.floor(Math.random() * 150);
        await sleep(delayMs);
      }
      const res = await fetch(url, { ...init, headers });
      if (res.status !== 429) {
        return res;
      }
      lastResponse = res;
    }
    return lastResponse!;
  } finally {
    releaseSlot();
  }
}

