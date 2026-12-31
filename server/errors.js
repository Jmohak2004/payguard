export class ServiceError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code !== undefined) this.code = code;
  }
}

export function requireFields(value, fields) {
  if (!value || Array.isArray(value) || typeof value !== 'object' ||
      Object.keys(value).length !== fields.length ||
      fields.some(field => !Object.hasOwn(value, field))) {
    throw new ServiceError(400, 'Request fields do not match the expected format.');
  }
}

export async function postJson(url, headers, data, fetcher = fetch) {
  let response;
  try {
    response = await fetcher(url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      redirect: 'error', signal: AbortSignal.timeout(20_000), body: JSON.stringify(data),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) {
        throw new ServiceError(429, 'The provider rate limit was reached. Try again shortly.');
      }
      throw new ServiceError(502,
        'The provider declined the request. Check service configuration, liquidity and quota.');
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > 512 * 1024) throw new ServiceError(502, 'Provider response exceeds the size limit.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(502, 'Provider unavailable or response unreadable.');
  }
}
