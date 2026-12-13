import type { AIService, ChatMessage } from '../types';

export interface RoutedStream {
    /** Provider that answered (known once the first chunk arrived). */
    provider(): string | null;
    stream: AsyncGenerator<string, void, unknown>;
}

/**
 * Round-robin across the configured providers. If a provider fails before sending any
 * text, the next one is tried, so one exhausted free tier does not break the request.
 */
export class ServiceRouter {
    private next = 0;

    constructor(private services: AIService[]) {}

    available(): AIService[] {
        return this.services.filter(s => s.configured !== false);
    }

    route(messages: ChatMessage[], preferred?: string): RoutedStream {
        const pool = this.available();
        let answered: string | null = null;

        let order: AIService[];
        const pinned = preferred ? pool.find(s => s.name === preferred) : undefined;
        if (pinned) {
            order = [pinned, ...pool.filter(s => s !== pinned)];
        } else {
            const start = pool.length ? this.next % pool.length : 0;
            this.next = (start + 1) % Math.max(pool.length, 1);
            order = [...pool.slice(start), ...pool.slice(0, start)];
        }

        async function* run(): AsyncGenerator<string, void, unknown> {
            if (order.length === 0) {
                throw new Error('No AI provider is configured. Add at least one provider API key to .env.');
            }
            const failures: string[] = [];
            for (const service of order) {
                let started = false;
                try {
                    for await (const chunk of service.chat(messages)) {
                        if (!started) {
                            started = true;
                            answered = service.name;
                        }
                        yield chunk;
                    }
                    if (started) return;
                    failures.push(`${service.name}: empty answer`);
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    console.error(`[router] ${service.name} failed: ${message}`);
                    // Mid-stream failures cannot be retried without duplicating text.
                    if (started) throw error;
                    failures.push(`${service.name}: ${message}`);
                }
            }
            throw new Error(`All providers failed (${failures.length}).`);
        }

        return { provider: () => answered, stream: run() };
    }
}
