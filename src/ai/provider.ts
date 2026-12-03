export interface AIInlineData {
  mimeType: string;
  data: string; // base64
}

export interface AIFunctionCall {
  name: string;
  args: Record<string, unknown>;
}

export interface AIFunctionResponse {
  name: string;
  response: Record<string, unknown>;
}

export interface AIPart {
  text?: string;
  inlineData?: AIInlineData;
  functionCall?: AIFunctionCall;
  functionResponse?: AIFunctionResponse;
  thoughtSignature?: string;
}

export interface AIMessage {
  role: 'user' | 'model';
  parts: AIPart[];
}

export interface AIToolParameterSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
}

export interface AIToolDeclaration {
  name: string;
  description: string;
  parameters: AIToolParameterSchema;
}

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface AIGenerateOptions {
  systemPrompt: string;
  history: AIMessage[];
  currentParts: AIPart[];
  model?: string;
  thinkingLevel?: GeminiThinkingLevel;
  temperature?: number;
  signal?: AbortSignal;
  getTools?: () => AIToolDeclaration[];
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<string>;
}

export interface AIGenerateResult {
  text: string;
  modelUsed: string;
  error?: 'rate_limit' | 'overloaded' | 'invalid_keys' | 'aborted' | 'unknown';
  errorMessage?: string;
}

export interface AIProvider {
  generate(options: AIGenerateOptions): Promise<AIGenerateResult>;
}
