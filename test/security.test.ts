import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { assertPublicUrl, escapeHtml, publicFilePath, RateLimiter, safeEqual } from '../lib/security';

describe('safeEqual', () => {
    test('matches equal strings only', () => {
        expect(safeEqual('abc', 'abc')).toBe(true);
        expect(safeEqual('abc', 'abd')).toBe(false);
        expect(safeEqual('abc', 'abcd')).toBe(false);
        expect(safeEqual(null, 'abc')).toBe(false);
    });
});

describe('publicFilePath', () => {
    const root = resolve('public');
    test('serves files inside public/', () => {
        expect(publicFilePath('/js/main.js', root)).toBe(resolve(root, 'js/main.js'));
    });
    test('blocks traversal and hidden files', () => {
        expect(publicFilePath('/../database.sqlite', root)).toBeNull();
        expect(publicFilePath('/%2e%2e/.env', root)).toBeNull();
        expect(publicFilePath('/.env', root)).toBeNull();
        expect(publicFilePath('/%00', root)).toBeNull();
    });
});

describe('assertPublicUrl', () => {
    test('blocks local and private addresses', async () => {
        for (const url of ['http://127.0.0.1/', 'http://localhost:3000/', 'http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'file:///etc/passwd']) {
            await expect(assertPublicUrl(url)).rejects.toThrow();
        }
    });
    test('allows a public IP', async () => {
        await expect(assertPublicUrl('https://1.1.1.1/')).resolves.toBeInstanceOf(URL);
    });
});

describe('RateLimiter', () => {
    test('blocks after the limit and resets after the window', () => {
        const limiter = new RateLimiter(2, 1000);
        expect(limiter.check('k', 0)).toBe(0);
        expect(limiter.check('k', 10)).toBe(0);
        expect(limiter.check('k', 20)).toBeGreaterThan(0);
        expect(limiter.check('k', 1001)).toBe(0);
    });
});

test('escapeHtml', () => {
    expect(escapeHtml('<img src=x onerror="a">')).toBe('&lt;img src=x onerror=&quot;a&quot;&gt;');
});
