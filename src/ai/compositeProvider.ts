import { logger } from '../utils/logger.js';
import type { AIGenerateOptions, AIGenerateResult, AIProvider } from './provider.js';

const FALLBACK_TRIGGER_ERRORS = new Set(['rate_limit', 'overloaded', 'invalid_keys']);

export class FallbackAIProvider implements AIProvider {
  constructor(
    private readonly primary: AIProvider,
    private readonly secondary?: AIProvider | null,
  ) {}

  async generate(options: AIGenerateOptions): Promise<AIGenerateResult> {
    const primaryResult = await this.primary.generate(options);
    if (
      !primaryResult.error ||
      !this.secondary ||
      !FALLBACK_TRIGGER_ERRORS.has(primaryResult.error)
    ) {
      return primaryResult;
    }

    logger.warn(
      {
        primaryModel: primaryResult.modelUsed,
        primaryError: primaryResult.error,
      },
      'Primary Gemini pool unavailable, falling back to Groq provider',
    );
    return this.secondary.generate(options);
  }
}
