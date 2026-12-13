import { beforeAll, describe, expect, test } from 'bun:test';

// Isolated config for these tests: in-memory DB, known admin secret, no provider keys.
process.env.DATABASE_PATH = ':memory:';
process.env.ADMIN_SECRET = 'test-admin-secret-123';
process.env.RATE_LIMIT_PER_MINUTE = '3';
for (const k of ['GROQ_API_KEY', 'CEREBRAS_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'SAMBANOVA_API_KEY']) delete process.env[k];

let handle: (req: Request) => Promise<Response>;
const admin = { 'X-Admin-Secret': 'test-admin-secret-123', 'Content-Type': 'application/json' };
const call = (path: string, init?: RequestInit) => handle(new Request(`http://local${path}`, init));

beforeAll(async () => {
    ({ handle } = await import('../app'));
});

describe('admin endpoints', () => {
    test('reject requests without the admin secret', async () => {
        expect((await call('/api/keys')).status).toBe(401);
        expect((await call('/api/keys', { method: 'POST', body: '{}' })).status).toBe(401);
        expect((await call('/api/keys/1', { method: 'DELETE' })).status).toBe(401);
        expect((await call('/api/workflows')).status).toBe(401);
        expect((await call('/api/workflows/execute-direct', { method: 'POST', body: '{"steps":[{"type":"code","jsCode":"return 1"}]}' })).status).toBe(401);
    });

    test('create, list and delete a key', async () => {
        const created = await call('/api/keys', { method: 'POST', headers: admin, body: JSON.stringify({ name: 'Demo' }) });
        expect(created.status).toBe(201);
        const key = await created.json() as { id: number; key: string };
        expect(key.key).toStartWith('sk-multi-');
        expect(key.key.length).toBeGreaterThan(40);

        const list = await (await call('/api/keys', { headers: admin })).json() as unknown[];
        expect(list.length).toBe(1);

        expect((await call(`/api/keys/${key.id}`, { method: 'DELETE', headers: admin })).status).toBe(200);
        expect((await call(`/api/keys/${key.id}`, { method: 'DELETE', headers: admin })).status).toBe(404);
    });

    test('code steps are disabled by default', async () => {
        const res = await call('/api/workflows/execute-direct', {
            method: 'POST', headers: admin,
            body: JSON.stringify({ steps: [{ type: 'code', jsCode: 'return process.env' }] }),
        });
        const body = await res.json() as { success: boolean; error: string };
        expect(body.success).toBe(false);
        expect(body.error).toContain('Code steps are disabled');
    });

    test('http steps cannot reach private addresses', async () => {
        const res = await call('/api/workflows/execute-direct', {
            method: 'POST', headers: admin,
            body: JSON.stringify({ steps: [{ type: 'http_request', url: 'http://169.254.169.254/latest/meta-data' }] }),
        });
        const body = await res.json() as { success: boolean; error: string };
        expect(body.success).toBe(false);
        expect(body.error).toContain('private or local');
    });
});

describe('chat endpoints', () => {
    let apiKey = '';
    beforeAll(async () => {
        const res = await call('/api/keys', { method: 'POST', headers: admin, body: JSON.stringify({ name: 'chat' }) });
        apiKey = ((await res.json()) as { key: string }).key;
    });

    test('require a valid API key', async () => {
        const res = await call('/chat', { method: 'POST', body: '{"messages":[]}' });
        expect(res.status).toBe(401);
    });

    test('validate the messages', async () => {
        const res = await call('/chat', {
            method: 'POST', headers: { Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ messages: [{ role: 'hacker', content: 'x' }] }),
        });
        expect(res.status).toBe(400);
    });

    test('answer 502 when no provider is configured', async () => {
        const res = await call('/v1/chat/completions', {
            method: 'POST', headers: { Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ messages: [{ role: 'user', content: 'hola' }] }),
        });
        expect(res.status).toBe(502);
    });

    test('rate limit per key', async () => {
        let res = await call('/v1/models', { headers: { Authorization: `Bearer ${apiKey}` } });
        for (let i = 0; i < 5 && res.status !== 429; i++) {
            res = await call('/v1/models', { headers: { Authorization: `Bearer ${apiKey}` } });
        }
        expect(res.status).toBe(429);
        expect(res.headers.get('Retry-After')).not.toBeNull();
    });
});

test('static files cannot escape public/', async () => {
    expect((await call('/../package.json')).status).toBe(404);
    expect((await call('/%2e%2e/package.json')).status).toBe(404);
    expect((await call('/')).status).toBe(200);
});

test('health reports providers without secrets', async () => {
    const body = await (await call('/health')).json() as { providers: { configured: boolean }[] };
    expect(body.providers.length).toBe(5);
    expect(body.providers.every(p => p.configured === false)).toBe(true);
});
