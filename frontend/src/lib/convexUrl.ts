/**
 * Where this page reaches the database. A phone on the lab Wi-Fi can't reach this Mac's 127.0.0.1,
 * so a local database is reached through the website itself (vite.config.ts relays DB_PROXY to it).
 */
export const DB_PROXY = '/__db';

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];

export function convexUrl(configured: string, page: Location = window.location): string {
  let host: string;
  try { host = new URL(configured).hostname; } catch { return configured; }
  if (!LOOPBACK.includes(host) || LOOPBACK.includes(page.hostname)) return configured;
  return `${page.origin}${DB_PROXY}`;
}
