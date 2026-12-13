import { ServiceRouter } from '../lib/router';
import { cerebrasService } from './cerebras';
import { geminiService } from './gemini';
import { groqService } from './groq';
import { openRouterService } from './openrouter';
import { sambaNovaService } from './sambanova';

/** Every text provider, in rotation order. Unconfigured ones are skipped. */
export const textServices = [groqService, cerebrasService, geminiService, openRouterService, sambaNovaService];

export const textRouter = new ServiceRouter(textServices);
