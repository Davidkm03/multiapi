import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../lib/config';
import type { AIService, ChatMessage } from '../types';

const apiKey = process.env.GEMINI_API_KEY;
const genAI = apiKey ? new GoogleGenerativeAI(apiKey) : null;

export const geminiService: AIService = {
    name: 'gemini',
    model: config.models.gemini,
    configured: genAI !== null,
    async *chat(messages: ChatMessage[]) {
        if (!genAI) throw new Error('gemini is not configured');

        // Gemini takes the system prompt separately and only "user" / "model" turns.
        const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
        const turns = messages.filter(m => m.role !== 'system');
        const last = turns[turns.length - 1];
        if (!last) throw new Error('No message to send');

        const model = genAI.getGenerativeModel({
            model: config.models.gemini,
            ...(system ? { systemInstruction: system } : {}),
        });
        const chat = model.startChat({
            history: turns.slice(0, -1).map(m => ({
                role: m.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: m.content }],
            })),
        });

        const result = await chat.sendMessageStream(last.content);
        for await (const chunk of result.stream) {
            const text = chunk.text();
            if (text) yield text;
        }
    },
};
