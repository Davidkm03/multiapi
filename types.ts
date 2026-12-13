// Definición de tipos para el sistema de chat

export type Role = 'user' | 'assistant' | 'system';

export interface ChatMessage {
  role: Role;
  content: string;
}

export interface AIService {
  /** Short provider id, e.g. "groq". */
  name: string;
  /** Model the provider is called with. */
  model?: string;
  /** False when the provider's API key is missing: the router skips it. */
  configured?: boolean;
  /** Streams the answer. Throws on provider errors so the router can fail over. */
  chat(messages: ChatMessage[]): AsyncGenerator<string, void, unknown>;
}
