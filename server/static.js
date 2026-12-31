import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { ServiceError } from './errors.js';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
};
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
    res.setHeader('Content-Length', String(info.size));
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
    res.end(req.method === 'HEAD' ? undefined : await readFile(target));
  } catch { throw new ServiceError(404, 'File unavailable. Build the app with npm run build.'); }
}
