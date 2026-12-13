import { config } from '../lib/config';
import { openAICompatibleService } from './openai-compatible';

export const cerebrasService = openAICompatibleService({
    name: 'cerebras',
    apiKey: process.env.CEREBRAS_API_KEY,
    baseURL: 'https://api.cerebras.ai/v1',
    model: config.models.cerebras,
    params: { temperature: 0.6, top_p: 0.95, max_tokens: 8192 },
});
