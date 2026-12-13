// Central configuration, read once from the environment (Bun loads .env automatically).

const WEAK_SECRETS = new Set(['', 'admin', 'admin123', 'password', 'changeme', 'secret']);

function int(name: string, fallback: number): number {
    const value = Number.parseInt(process.env[name] ?? '', 10);
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

const adminSecret = (process.env.ADMIN_SECRET ?? '').trim();

export const config = {
    port: int('PORT', 3000),
    databasePath: process.env.DATABASE_PATH || 'database.sqlite',

    /** Admin endpoints (keys, workflows) stay disabled until a strong ADMIN_SECRET is set. */
    adminSecret: WEAK_SECRETS.has(adminSecret) || adminSecret.length < 12 ? null : adminSecret,

    /** Comma-separated list of allowed browser origins, or "*" (default) for any. */
    allowedOrigins: (process.env.ALLOWED_ORIGINS || '*').split(',').map(o => o.trim()).filter(Boolean),

    /** Requests per minute allowed for each API key on the chat endpoints. */
    rateLimitPerMinute: int('RATE_LIMIT_PER_MINUTE', 30),

    /** Largest request body accepted, in bytes (images travel as data URLs). */
    maxBodyBytes: int('MAX_BODY_BYTES', 10 * 1024 * 1024),

    /** Chat limits. */
    maxMessages: int('MAX_MESSAGES', 100),
    maxMessageChars: int('MAX_MESSAGE_CHARS', 200_000),

    /** Workflow "code" steps run arbitrary JavaScript on the server: off unless explicitly enabled. */
    enableCodeSteps: process.env.ENABLE_CODE_STEPS === 'true',
    /** Workflow "http_request" steps may not call private or local network addresses unless enabled. */
    allowPrivateHttp: process.env.ALLOW_PRIVATE_HTTP === 'true',
    maxDelaySeconds: int('MAX_DELAY_SECONDS', 30),
    maxWorkflowSteps: int('MAX_WORKFLOW_STEPS', 50),

    models: {
        groq: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        cerebras: process.env.CEREBRAS_MODEL || 'gpt-oss-120b',
        gemini: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
        openrouter: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free',
        sambanova: process.env.SAMBANOVA_MODEL || 'Meta-Llama-3.3-70B-Instruct',
    },
};
