import { SOCKET_PATH } from '../../../shared/src/index.ts';
import type { Memory } from './session.ts';

/** The server is where the page came from, unless the build says otherwise. */
export function socketUrl(): string {
  const url = new URL(import.meta.env['VITE_SERVER_URL'] ?? location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = SOCKET_PATH;
  url.search = url.hash = '';
  return url.href;
}

const attempt = <T>(action: () => T, otherwise: T): T => {
  try {
    return action();
  } catch {
    // Storage can be blocked. Online play works without it, except across a reload.
    return otherwise;
  }
};

/** Remembered by this tab only, so two tabs can sit at the same table. */
export const tabMemory: Memory = {
  getItem: (key) => attempt(() => sessionStorage.getItem(key), null),
  setItem: (key, value) => attempt(() => sessionStorage.setItem(key, value), undefined),
  removeItem: (key) => attempt(() => sessionStorage.removeItem(key), undefined),
};
