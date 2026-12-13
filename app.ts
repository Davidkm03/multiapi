import { config } from './lib/config';
import { bearerToken, publicFilePath, RateLimiter, safeEqual } from './lib/security';
import { textRouter, textServices } from './services/registry';
import { imageService } from './services/images';
import { isWorkflowRequest, generateWorkflow } from './services/workflow-generator';
import { dbManager } from './db';
import type { ChatMessage, Role } from './types';

const limiter = new RateLimiter(config.rateLimitPerMinute);
const ROLES: Role[] = ['user', 'assistant', 'system'];
const encoder = new TextEncoder();

// ---------- helpers ----------

function corsHeaders(req: Request): Record<string, string> {
    const origin = req.headers.get('Origin');
    const allowAny = config.allowedOrigins.includes('*');
    const allowed = allowAny ? '*' : (origin && config.allowedOrigins.includes(origin) ? origin : '');
    return {
        ...(allowed ? { 'Access-Control-Allow-Origin': allowed } : {}),
        ...(allowAny ? {} : { Vary: 'Origin' }),
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Secret',
        'Access-Control-Expose-Headers': 'X-Service-Name, X-Provider, Retry-After',
    };
}

function json(req: Request, body: unknown, status = 200, extra: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders(req), 'Content-Type': 'application/json', ...extra },
    });
}

function error(req: Request, status: number, message: string, extra: Record<string, string> = {}): Response {
    return json(req, { error: message }, status, extra);
}

async function readJson<T>(req: Request): Promise<T | null> {
    try {
        return (await req.json()) as T;
    } catch {
        return null;
    }
}

/** Admin endpoints need X-Admin-Secret; they are off until a strong ADMIN_SECRET is configured. */
function adminCheck(req: Request): Response | null {
    if (!config.adminSecret) {
        return error(req, 503, 'Admin endpoints are disabled: set a strong ADMIN_SECRET (12+ characters) in .env.');
    }
    if (!safeEqual(req.headers.get('X-Admin-Secret'), config.adminSecret)) {
        return error(req, 401, 'Unauthorized: invalid admin secret');
    }
    return null;
}

/** API key auth plus per-key rate limit. Returns the key id or an error response. */
function apiKeyCheck(req: Request): { keyId: number } | Response {
    const token = bearerToken(req);
    const keyId = token ? dbManager.validateAndTrack(token) : null;
    if (keyId === null) return error(req, 401, 'Unauthorized: Invalid API Key');
    const wait = limiter.check(`key:${keyId}`);
    if (wait > 0) return error(req, 429, `Rate limit exceeded. Try again in ${wait}s.`, { 'Retry-After': String(wait) });
    return { keyId };
}

/** Validates and normalises the chat history. Returns an error string when invalid. */
export function parseMessages(input: unknown): ChatMessage[] | string {
    if (!Array.isArray(input) || input.length === 0) return 'messages must be a non-empty array';
    if (input.length > config.maxMessages) return `Too many messages (max ${config.maxMessages})`;
    const messages: ChatMessage[] = [];
    for (const raw of input) {
        if (!raw || typeof raw !== 'object') return 'Each message must be an object';
        const role = (raw as any).role;
        let content = (raw as any).content;
        if (!ROLES.includes(role)) return `Invalid role: ${String(role)}`;
        // Accept OpenAI-style content parts by joining their text.
        if (Array.isArray(content)) {
            content = content.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('');
        }
        if (typeof content !== 'string') return 'Message content must be a string';
        if (content.length > config.maxMessageChars) return `Message too long (max ${config.maxMessageChars} characters)`;
        messages.push({ role, content });
    }
    return messages;
}

/** Removes inline base64 images so text providers do not reject huge payloads (HTTP 413). */
function stripInlineImages(messages: ChatMessage[]): ChatMessage[] {
    return messages.map(m => ({
        ...m,
        content: m.content.replace(/!\[[^\]]*\]\(data:image\/[^)]*\)/g, '[Imagen omitida por peso]'),
    }));
}

function isImageRequest(text: string): boolean {
    const t = text.toLowerCase();
    return t.startsWith('/img') || t.startsWith('dibuja') || t.startsWith('crea una imagen') ||
        t.startsWith('genera una imagen') || t.includes('generame una imagen') || t.includes('genérame una imagen');
}

/**
 * Pulls the first chunk before answering, so a total provider failure becomes a clean
 * 502 instead of a broken 200 stream.
 */
async function primeStream(stream: AsyncGenerator<string>): Promise<{ first: string; rest: AsyncGenerator<string> } | null> {
    const first = await stream.next();
    if (first.done) return null;
    return { first: first.value, rest: stream };
}

// ---------- handlers ----------

async function handleChat(req: Request): Promise<Response> {
    const auth = apiKeyCheck(req);
    if (auth instanceof Response) return auth;

    const body = await readJson<{ messages?: unknown; provider?: string }>(req);
    const parsed = parseMessages(body?.messages);
    if (typeof parsed === 'string') return error(req, 400, parsed);

    const raw = parsed[parsed.length - 1]?.content.trim() ?? '';
    const messages = stripInlineImages(parsed);
    const content = messages[messages.length - 1]?.content.trim() ?? '';

    let source: AsyncGenerator<string>;
    let serviceName: string;
    let provider: () => string | null;
    if (isImageRequest(content)) {
        // The image service needs the original message (it checks for an attached image).
        source = imageService.chat([...messages.slice(0, -1), { role: 'user', content: raw }]);
        serviceName = 'image';
        provider = () => 'pollinations';
    } else if (isWorkflowRequest(content)) {
        source = generateWorkflow(content);
        serviceName = 'workflow-generator';
        provider = () => null;
    } else {
        const routed = textRouter.route(messages, typeof body?.provider === 'string' ? body.provider : undefined);
        source = routed.stream;
        serviceName = 'ai-chat';
        provider = routed.provider;
    }

    let primed;
    try {
        primed = await primeStream(source);
    } catch (e) {
        console.error('[chat]', e);
        return error(req, 502, e instanceof Error ? e.message : 'All AI providers failed');
    }
    if (!primed) return error(req, 502, 'The AI provider returned an empty answer');

    const stream = new ReadableStream({
        async start(controller) {
            controller.enqueue(encoder.encode(primed!.first));
            try {
                for await (const chunk of primed!.rest) controller.enqueue(encoder.encode(chunk));
                controller.close();
            } catch (e) {
                console.error('[chat stream]', e);
                controller.enqueue(encoder.encode('\n\n[Error: the provider stopped mid-answer]'));
                controller.close();
            }
        },
    });

    return new Response(stream, {
        headers: {
            ...corsHeaders(req),
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            'X-Service-Name': serviceName,
            'X-Provider': provider() ?? 'unknown',
        },
    });
}

/** OpenAI-compatible endpoint, so any OpenAI SDK or tool can use MultiAPI as its base URL. */
async function handleOpenAIChat(req: Request): Promise<Response> {
    const auth = apiKeyCheck(req);
    if (auth instanceof Response) return auth;

    const body = await readJson<{ messages?: unknown; model?: string; stream?: boolean }>(req);
    const parsed = parseMessages(body?.messages);
    if (typeof parsed === 'string') return error(req, 400, parsed);

    const model = typeof body?.model === 'string' && body.model !== 'auto' ? body.model : undefined;
    const routed = textRouter.route(stripInlineImages(parsed), model);
    const id = `chatcmpl-${crypto.randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);

    let primed;
    try {
        primed = await primeStream(routed.stream);
    } catch (e) {
        return error(req, 502, e instanceof Error ? e.message : 'All AI providers failed');
    }
    if (!primed) return error(req, 502, 'The AI provider returned an empty answer');
    const usedModel = routed.provider() ?? 'auto';

    if (!body?.stream) {
        let text = primed.first;
        try {
            for await (const chunk of primed.rest) text += chunk;
        } catch (e) {
            return error(req, 502, 'The provider stopped mid-answer');
        }
        return json(req, {
            id, object: 'chat.completion', created, model: usedModel,
            choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
        }, 200, { 'X-Provider': usedModel });
    }

    const frame = (delta: Record<string, string>, finish: string | null = null) =>
        encoder.encode(`data: ${JSON.stringify({
            id, object: 'chat.completion.chunk', created, model: usedModel,
            choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`);

    const stream = new ReadableStream({
        async start(controller) {
            controller.enqueue(frame({ role: 'assistant', content: primed!.first }));
            try {
                for await (const chunk of primed!.rest) controller.enqueue(frame({ content: chunk }));
            } catch (e) {
                console.error('[v1 stream]', e);
            }
            controller.enqueue(frame({}, 'stop'));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
        },
    });

    return new Response(stream, {
        headers: { ...corsHeaders(req), 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Provider': usedModel },
    });
}

async function handleWorkflows(req: Request, pathname: string): Promise<Response | null> {
    const isList = pathname === '/api/workflows' || pathname === '/workflows';
    const runMatch = pathname.match(/^\/api\/workflows\/(\d+)\/run$/);
    const idMatch = pathname.match(/^\/api\/workflows\/(\d+)$/);
    const isDirect = pathname === '/api/workflows/execute-direct';
    if (!isList && !runMatch && !idMatch && !isDirect) return null;

    const denied = adminCheck(req);
    if (denied) return denied;

    if (isList && req.method === 'GET') return json(req, dbManager.listWorkflows());

    if (isList && req.method === 'POST') {
        const body = await readJson<{ name?: unknown; description?: unknown; steps?: unknown }>(req);
        if (typeof body?.name !== 'string' || !body.name.trim() || !Array.isArray(body.steps)) {
            return error(req, 400, 'Invalid workflow data: name and steps are required');
        }
        if (body.steps.length > config.maxWorkflowSteps) return error(req, 400, `Too many steps (max ${config.maxWorkflowSteps})`);
        const result = dbManager.createWorkflow(body.name.trim(), typeof body.description === 'string' ? body.description : '', body.steps);
        return json(req, { success: true, id: result.id });
    }

    if (idMatch && req.method === 'DELETE') {
        const ok = dbManager.deleteWorkflow(Number(idMatch[1]));
        return ok ? json(req, { success: true }) : error(req, 404, 'Workflow not found');
    }

    if ((runMatch || isDirect) && req.method === 'POST') {
        const body = await readJson<{ input?: unknown; steps?: unknown }>(req);
        const input = typeof body?.input === 'string' ? body.input : '';
        try {
            const { workflowEngine } = await import('./services/workflow');
            let output: string;
            if (runMatch) {
                output = await workflowEngine.execute(Number(runMatch[1]), input);
            } else {
                if (!Array.isArray(body?.steps) || body.steps.length === 0) return error(req, 400, 'No steps provided');
                output = await workflowEngine.executeDirect(body.steps, input || 'Direct execution');
            }
            return json(req, { success: true, output });
        } catch (e) {
            return json(req, { success: false, error: e instanceof Error ? e.message : String(e) }, 500);
        }
    }

    return error(req, 405, 'Method not allowed');
}

async function handleKeys(req: Request, pathname: string): Promise<Response | null> {
    const idMatch = pathname.match(/^\/api\/keys\/(\d+)$/);
    if (pathname !== '/api/keys' && !idMatch) return null;

    const denied = adminCheck(req);
    if (denied) return denied;

    if (pathname === '/api/keys' && req.method === 'GET') return json(req, dbManager.listKeys());

    if (pathname === '/api/keys' && req.method === 'POST') {
        const body = await readJson<{ name?: unknown }>(req);
        const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 100) : 'Unnamed Project';
        return json(req, dbManager.createKey(name), 201);
    }

    if (idMatch && req.method === 'DELETE') {
        const ok = dbManager.deleteKey(Number(idMatch[1]));
        return ok ? json(req, { success: true }) : error(req, 404, 'Key not found');
    }

    return error(req, 405, 'Method not allowed');
}

// ---------- entry ----------

export async function handle(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });

    if (req.method === 'GET' && pathname === '/health') {
        return json(req, {
            status: 'ok',
            admin: config.adminSecret ? 'enabled' : 'disabled',
            providers: textServices.map(s => ({ name: s.name, model: s.model, configured: s.configured !== false })),
        });
    }

    if (req.method === 'GET' && pathname === '/v1/models') {
        const auth = apiKeyCheck(req);
        if (auth instanceof Response) return auth;
        const data = [{ id: 'auto', object: 'model', owned_by: 'multiapi' },
            ...textRouter.available().map(s => ({ id: s.name, object: 'model', owned_by: s.name, model: s.model }))];
        return json(req, { object: 'list', data });
    }

    if (req.method === 'POST' && (pathname === '/chat' || pathname === '/api/chat')) return handleChat(req);
    if (req.method === 'POST' && pathname === '/v1/chat/completions') return handleOpenAIChat(req);

    const keys = await handleKeys(req, pathname);
    if (keys) return keys;
    const workflows = await handleWorkflows(req, pathname);
    if (workflows) return workflows;

    if (req.method === 'GET') {
        const file = publicFilePath(pathname === '/' ? '/index.html' : pathname);
        if (file) {
            const asset = Bun.file(file);
            if (await asset.exists()) return new Response(asset);
        }
    }

    return error(req, 404, 'Not Found');
}
