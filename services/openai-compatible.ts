import OpenAI from 'openai';
import type { AIService, ChatMessage } from '../types';

/** Builds a streaming chat service for any OpenAI-compatible provider. */
export function openAICompatibleService(options: {
    name: string;
    apiKey: string | undefined;
    baseURL?: string;
    model: string;
    defaultHeaders?: Record<string, string>;
    params?: Record<string, unknown>;
}): AIService {
    const client = options.apiKey
        ? new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL, defaultHeaders: options.defaultHeaders })
        : null;

    return {
        name: options.name,
        model: options.model,
        configured: client !== null,
        async *chat(messages: ChatMessage[]) {
            if (!client) throw new Error(`${options.name} is not configured`);
            const stream = await client.chat.completions.create({
                model: options.model,
                messages,
                stream: true,
                ...(options.params ?? {}),
            });
            for await (const chunk of stream) {
                const content = chunk.choices[0]?.delta?.content;
                if (content) yield content;
            }
        },
    };
}
