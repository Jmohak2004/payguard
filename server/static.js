import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { ServiceError } from './errors.js';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
};
/** Single `bytes` range only; multiple ranges and absent headers serve the full file. */
function parseRange(header, size) {
  if (typeof header !== 'string' || !header.startsWith('bytes=') || header.includes(',')) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || size === 0) return null;
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;
  let start, end;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return null;
  }
  return { start, end };
}

export async function serveStatic(req, res, root, path) {
  let name;
  try { name = decodeURIComponent(path); }
  catch { throw new ServiceError(400, 'Invalid URL.'); }
  if (name.includes('\\') || name.includes('\0') || name.split('/').some(segment => segment.startsWith('.'))) {
    throw new ServiceError(404, 'File unavailable.');
  }
  if (name === '/app') name = '/app/index.html';
  if (name.endsWith('/') && !name.includes('//')) name = `${name}index.html`;
  try {
    const directory = await realpath(root);
    const target = await realpath(join(directory, name));
    if (!target.startsWith(resolve(directory) + sep) || !Object.hasOwn(types, extname(target))) throw new Error();
    const info = await stat(target);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error();
    res.setHeader('Content-Type', types[extname(target)]);
    if (name.startsWith('/assets/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
    res.setHeader('Accept-Ranges', 'bytes');
    const range = parseRange(req.headers?.range, info.size);
    if (range === null) throw new ServiceError(416, 'Requested range is not satisfiable.');
    if (range) {
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`);
      res.setHeader('Content-Length', String(range.end - range.start + 1));
      if (req.method === 'HEAD') return res.end();
      const bytes = await readFile(target);
      return res.end(bytes.subarray(range.start, range.end + 1));
    }
    res.setHeader('Content-Length', String(info.size));
    res.end(req.method === 'HEAD' ? undefined : await readFile(target));
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(404, 'File unavailable. Build the app with npm run build.');
  }
}
