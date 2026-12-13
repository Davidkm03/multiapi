import { expect, test } from 'bun:test';
import { ServiceRouter } from '../lib/router';
import type { AIService } from '../types';

function fake(name: string, behaviour: 'ok' | 'fail' | 'empty', configured = true): AIService {
    return {
        name,
        configured,
        async *chat() {
            if (behaviour === 'fail') throw new Error(`${name} down`);
            if (behaviour === 'ok') yield `hi from ${name}`;
        },
    };
}

async function collect(gen: AsyncGenerator<string>) {
    let out = '';
    for await (const chunk of gen) out += chunk;
    return out;
}

const msgs = [{ role: 'user' as const, content: 'hola' }];

test('rotates between providers', async () => {
    const router = new ServiceRouter([fake('a', 'ok'), fake('b', 'ok')]);
    expect(await collect(router.route(msgs).stream)).toBe('hi from a');
    expect(await collect(router.route(msgs).stream)).toBe('hi from b');
    expect(await collect(router.route(msgs).stream)).toBe('hi from a');
});

test('fails over when a provider errors or returns nothing', async () => {
    const router = new ServiceRouter([fake('a', 'fail'), fake('b', 'empty'), fake('c', 'ok')]);
    const routed = router.route(msgs);
    expect(await collect(routed.stream)).toBe('hi from c');
    expect(routed.provider()).toBe('c');
});

test('skips unconfigured providers and honours a preferred one', async () => {
    const router = new ServiceRouter([fake('a', 'ok', false), fake('b', 'ok'), fake('c', 'ok')]);
    expect(router.available().map(s => s.name)).toEqual(['b', 'c']);
    expect(await collect(router.route(msgs, 'c').stream)).toBe('hi from c');
});

test('throws when every provider fails', async () => {
    const router = new ServiceRouter([fake('a', 'fail')]);
    await expect(collect(router.route(msgs).stream)).rejects.toThrow('All providers failed');
});
