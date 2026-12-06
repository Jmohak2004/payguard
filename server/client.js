// Browser-only client. The local relay owns all provider keys.
let statusPromise;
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
  const response = await fetch(path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(45_000),
    headers: { 'content-type': 'application/json', 'x-payguard-token': csrfToken }, body: JSON.stringify(body),
  });
  if (response.status === 403) statusPromise = undefined;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Local provider request failed.');
  return result;
}
