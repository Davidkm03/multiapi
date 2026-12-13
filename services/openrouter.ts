import { config } from '../lib/config';
import { openAICompatibleService } from './openai-compatible';

export const openRouterService = openAICompatibleService({
    name: 'openrouter',
    apiKey: process.env.OPENROUTER_API_KEY,
    baseURL: 'https://openrouter.ai/api/v1',
    model: config.models.openrouter,
    defaultHeaders: {
        'HTTP-Referer': process.env.OPENROUTER_REFERER || 'https://github.com/Davidkm03/multiapi',
        'X-Title': 'MultiAPI',
    },
});
