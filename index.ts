import { handle } from './app';
import { config } from './lib/config';
import { textRouter } from './services/registry';

const server = Bun.serve({
    port: config.port,
    idleTimeout: 120, // image generation (Flux) can take more than 10 s
    maxRequestBodySize: config.maxBodyBytes,
    async fetch(req) {
        try {
            return await handle(req);
        } catch (e) {
            console.error('[server]', e);
            return new Response(JSON.stringify({ error: 'Server Error' }), {
                status: 500, headers: { 'Content-Type': 'application/json' },
            });
        }
    },
});

const providers = textRouter.available().map(s => s.name);
console.log(`🚀 MultiAPI running at http://localhost:${server.port}`);
console.log(`   Providers: ${providers.length ? providers.join(', ') : 'none configured (add API keys to .env)'}`);
if (!config.adminSecret) {
    console.warn('   ⚠️  Admin endpoints disabled: set a strong ADMIN_SECRET (12+ characters) to manage keys and workflows.');
}
