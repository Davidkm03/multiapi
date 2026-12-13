import { config } from '../lib/config';
import { openAICompatibleService } from './openai-compatible';

export const groqService = openAICompatibleService({
    name: 'groq',
    apiKey: process.env.GROQ_API_KEY,
    baseURL: 'https://api.groq.com/openai/v1',
    model: config.models.groq,
    params: { temperature: 0.6, max_tokens: 4096 },
});
