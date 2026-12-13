import { config } from '../lib/config';
import { openAICompatibleService } from './openai-compatible';

export const sambaNovaService = openAICompatibleService({
    name: 'sambanova',
    apiKey: process.env.SAMBANOVA_API_KEY,
    baseURL: 'https://api.sambanova.ai/v1',
    model: config.models.sambanova,
    params: { temperature: 0.7, top_p: 0.9 },
});
