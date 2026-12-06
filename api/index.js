import { fileURLToPath } from 'node:url';
import { createRelay } from '../server/index.js';

let relay;
export default function handler(req, res) {
  relay ??= createRelay({ env: process.env, root: fileURLToPath(new URL('../dist/', import.meta.url)) });
  relay.emit('request', req, res);
}
