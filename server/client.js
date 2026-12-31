// Browser-only client. The local relay owns all provider keys.
let statusPromise;
try {
  globalThis.localStorage?.removeItem('payguard_demo_token');
} catch { /* Storage can be unavailable. */ }

function storedDemoToken() {
  try {
    if (typeof sessionStorage === 'undefined') return undefined;
    return sessionStorage.getItem('payguard_demo_token') || undefined;
  } catch { return undefined; }
}

function askDemoToken() {
  try {
    if (typeof window === 'undefined' || typeof window.prompt !== 'function') return null;
    return window.prompt('Enter the demo key to run vault actions') || null;
  } catch { return null; }
}

function rememberDemoToken(token) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem('payguard_demo_token', token);
  } catch { /* Private browsing keeps the key for this page only. */ }
}

export async function relayStatus() {
  if (!statusPromise) {
    statusPromise = fetch('/api/status', {
      credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(5000),
    }).then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('Start the PayGuard local relay to use this provider.');
      }
      const status = await response.json();
      if (!/^[a-f0-9]{64}$/.test(status.csrfToken)) throw new Error('Local relay session unavailable.');
      return status;
    }).catch(error => { statusPromise = undefined; throw error; });
  }
  return statusPromise;
}

export async function relayPost(path, body) {
  if (!['/api/extract', '/api/audit', '/api/uniswap/quote', '/api/uniswap/swap',
      '/api/vault/status', '/api/vault/submit', '/api/vault/requests', '/api/vault/approve', '/api/vault/reject'].includes(path)) {
    throw new Error('Unknown local relay route.');
  }
  const { csrfToken } = await relayStatus();
  const send = demoToken => fetch(path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(45_000),
    headers: { 'content-type': 'application/json', 'x-payguard-token': csrfToken,
      ...(demoToken ? { 'x-demo-token': demoToken } : {}) },
    body: JSON.stringify(body),
  });
  const finish = async response => {
    if (response.status === 403) statusPromise = undefined;
    let result;
    try { result = await response.json(); }
    catch { throw new Error('The local relay returned an unreadable response.'); }
    if (!response.ok) {
      const error = new Error(result.error || 'Local provider request failed.');
      if (result.code) error.code = result.code;
      throw error;
    }
    return result;
  };
  try {
    return await finish(await send(storedDemoToken()));
  } catch (error) {
    if (error.code !== 'demo_token_required') throw error;
  }
  const entered = askDemoToken();
  if (!entered) throw new Error('Demo key required.');
  try {
    const result = await finish(await send(entered));
    rememberDemoToken(entered);
    return result;
  } catch (error) {
    if (error.code === 'demo_token_required') throw new Error('Demo key required.');
    throw error;
  }
}
