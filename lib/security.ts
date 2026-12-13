import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { resolve, sep } from 'node:path';

/** Compares two secrets in constant time so response timing does not leak them. */
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
}

/** Reads "Authorization: Bearer <token>". */
export function bearerToken(req: Request): string | null {
    const header = req.headers.get('Authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return match ? match[1]!.trim() : null;
}

/** Escapes text for safe insertion into HTML. */
export function escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, ch => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!
    ));
}

const PUBLIC_ROOT = resolve('public');

/**
 * Maps a URL path to a file inside public/, or null when the path escapes the folder
 * or points at a hidden file.
 */
export function publicFilePath(pathname: string, root: string = PUBLIC_ROOT): string | null {
    let decoded: string;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        return null;
    }
    if (decoded.includes('\0')) return null;
    if (decoded.split('/').some(part => part.startsWith('.'))) return null;
    const full = resolve(root, '.' + (decoded.startsWith('/') ? decoded : '/' + decoded));
    return full === root || full.startsWith(root + sep) ? full : null;
}

function isPrivateAddress(ip: string): boolean {
    if (isIP(ip) === 4) {
        const [a, b] = ip.split('.').map(Number) as [number, number];
        return a === 10 || a === 127 || a === 0 ||
            (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 100 && b >= 64 && b <= 127) ||
            a >= 224;
    }
    const v6 = ip.toLowerCase();
    if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
    return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

/**
 * Throws unless the URL is http(s) and resolves only to public addresses, so workflow
 * HTTP steps cannot reach the server's own network (SSRF).
 */
export async function assertPublicUrl(raw: string): Promise<URL> {
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new Error(`Invalid URL: ${raw}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('Only http and https URLs are allowed');
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map(a => a.address);
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
        throw new Error(`Blocked request to a private or local address: ${url.hostname}`);
    }
    return url;
}

/** Fixed-window rate limiter kept in memory (per process). */
export class RateLimiter {
    private hits = new Map<string, { windowStart: number; count: number }>();

    constructor(private limit: number, private windowMs = 60_000) {}

    /** Returns 0 when allowed, otherwise the seconds to wait. */
    check(id: string, now = Date.now()): number {
        const entry = this.hits.get(id);
        if (!entry || now - entry.windowStart >= this.windowMs) {
            this.hits.set(id, { windowStart: now, count: 1 });
            if (this.hits.size > 10_000) this.prune(now);
            return 0;
        }
        if (entry.count >= this.limit) {
            return Math.ceil((entry.windowStart + this.windowMs - now) / 1000);
        }
        entry.count++;
        return 0;
    }

    private prune(now: number) {
        for (const [key, entry] of this.hits) {
            if (now - entry.windowStart >= this.windowMs) this.hits.delete(key);
        }
    }
}
