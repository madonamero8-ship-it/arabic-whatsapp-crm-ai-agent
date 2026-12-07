import type { RoutingResult } from './dialectRouter.js';
import type { HandoffDecision } from '../guardrails/handoff.js';

export type ProviderKind = 'deterministic' | 'openai' | 'gemini' | 'ollama';

export interface LLMContext {
  customerName?: string;
  phone: string;
  message: string;
  routing: RoutingResult;
  handoff: HandoffDecision;
}

export interface LLMResponse {
  reply: string;
  provider: ProviderKind;
  model: string;
  fallbackUsed: boolean;
}

export interface LLMProvider {
  readonly kind: ProviderKind;
  generateReply(ctx: LLMContext): Promise<LLMResponse>;
}

export interface LLMProviderConfig {
  provider?: ProviderKind;
  openAiApiKey?: string;
  openAiModel?: string;
  geminiApiKey?: string;
  geminiModel?: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  timeoutMs?: number;
}

const SYSTEM_PROMPT = [
  'You are the official bilingual (Arabic & English) WhatsApp & CRM AI Assistant for Learn AI Academy, founded by Eng. Ibrahim Elghazaly (AI Solutions Lead @ ELARABY Group).',
  'Always reply in the exact dialect or language used by the customer (Egyptian Arabic, Gulf Arabic, Modern Standard Arabic, or English).',
  'Keep replies concise, warm, accurate, and action-oriented for WhatsApp (3-5 short sentences max).',
  'Official links you may share when relevant:',
  '- Academy & Curricula: https://tantajobs.com',
  '- Corporate AI & Automation Services: https://tantajobs.com/services',
  '- Direct International WhatsApp: +20 109 803 0332',
  'Never fabricate pricing, legal guarantees, or credentials. If the message is flagged for human handoff, acknowledge clearly and share the WhatsApp escalation contact.',
].join('\n');

function buildUserPrompt(ctx: LLMContext): string {
  return [
    `Customer Name: ${ctx.customerName || 'Valued Guest'}`,
    `Detected Dialect: ${ctx.routing.dialect}`,
    `Detected Intent: ${ctx.routing.intent} (confidence: ${ctx.routing.confidence})`,
    `Topics: ${ctx.routing.entities.topics.join(', ') || 'general'}`,
    `Needs Human Escalation: ${ctx.handoff.shouldEscalate ? `YES (${ctx.handoff.reasons.join(', ')})` : 'NO'}`,
    `Customer Message: ${ctx.message}`,
  ].join('\n');
}

export class DeterministicProvider implements LLMProvider {
  readonly kind: ProviderKind = 'deterministic';

  async generateReply(ctx: LLMContext): Promise<LLMResponse> {
    const { routing, handoff, customerName } = ctx;
    if (handoff.shouldEscalate) {
      return {
        reply: handoff.customerNotice,
        provider: 'deterministic',
        model: 'rule-engine-v1',
        fallbackUsed: false,
      };
    }

    const greetingName = customerName ? ` ${customerName}` : '';
    let reply: string;

    if (routing.language === 'en') {
      switch (routing.intent) {
        case 'corporate_service_quote':
          reply =
            `Hello${greetingName}! Thank you for contacting Learn AI Academy's corporate solutions team (led by Eng. Ibrahim Elghazaly, AI Solutions Lead @ ELARABY Group). ` +
            `We design production WhatsApp/CRM AI agents, n8n workflows, and private on-premise RAG systems. ` +
            `Explore packages at https://tantajobs.com/services or message our team directly on +20 109 803 0332 with your team size and target use case.`;
          break;
        case 'training_inquiry':
          reply =
            `Welcome${greetingName}! Learn AI Academy offers hands-on Arabic & English tracks in AI Agents, n8n Automation, Local LLMs/RAG, and AI Data Analysis. ` +
            `Browse full curricula at https://tantajobs.com or tell me your current role so I can recommend the best track.`;
          break;
        case 'technical_support':
          reply =
            `Hi${greetingName}, I'd be glad to help troubleshoot! Please share the exact error message, HTTP status code, and deployment mode (Docker, Node.js, or n8n) so we can pinpoint the fix immediately.`;
          break;
        default:
          reply =
            `Hello${greetingName}! Welcome to Learn AI Academy (https://tantajobs.com). ` +
            `Let me know if you're inquiring about our AI training tracks or corporate automation services (https://tantajobs.com/services).`;
      }
    } else if (routing.dialect === 'gulf') {
      switch (routing.intent) {
        case 'corporate_service_quote':
          reply =
            `حياك الله${greetingName}! يسعدنا في Learn AI Academy (بإشراف م. إبراهيم الغزالي — AI Solutions Lead @ ELARABY Group) بناء وكلاء واتساب وCRM وأنظمة RAG محلية مخصصة لشركتكم. ` +
            `تقدر تستعرض خدمات الشركات من هنا: https://tantajobs.com/services أو ترسل لنا حجم الفريق والمتطلبات لإعداد عرض السعر مباشرة.`;
          break;
        case 'training_inquiry':
          reply =
            `هلا وغلا${greetingName}! في Learn AI Academy نقدم مسارات عملية في وكلاء الذكاء الاصطناعي، الأتمتة بـ n8n، أنظمة RAG المحلية، وتحليل البيانات. ` +
            `اطّلع على المناهج عبر https://tantajobs.com وخبرني بمستواك الحالي لأرشح لك المسار الأنسب.`;
          break;
        case 'technical_support':
          reply =
            `أبشر${greetingName}! أرسل لنا نص الخطأ الظاهر مع بيئة التشغيل (Docker أو n8n أو Node.js) وسنساعدك في حله فوراً.`;
          break;
        default:
          reply =
            `حياك الله${greetingName} في Learn AI Academy (https://tantajobs.com)! ` +
            `كيف نقدر نخدمك اليوم؟ هل استفسارك عن البرامج التدريبية أم حلول الذكاء الاصطناعي للشركات (https://tantajobs.com/services)؟`;
      }
    } else {
      // Egyptian Arabic or MSA
      switch (routing.intent) {
        case 'corporate_service_quote':
          reply =
            `أهلاً بحضرتك${greetingName}! يسعدنا في Learn AI Academy (بقيادة م. إبراهيم الغزالي — AI Solutions Lead @ ELARABY Group) تنفيذ أنظمة WhatsApp CRM AI Agents وn8n وLocal RAG لشركتكم. ` +
            `تقدر تراجع تفاصيل خدمات الشركات على https://tantajobs.com/services وتبعت لنا عدد الفريق والهدف المطلوب لتجهيز عرض فني ومالي مناسب.`;
          break;
        case 'training_inquiry':
          reply =
            `أهلاً بك${greetingName} في Learn AI Academy! عندنا برامج عملية من الصفر للاحتراف في بناء AI Agents وn8n وLocal RAG وتحليل البيانات بالذكاء الاصطناعي. ` +
            `تقدر تشوف كل المناهج على https://tantajobs.com، وقولّي مجالك الحالي علشان أرشح لك أنسب مسار.`;
          break;
        case 'technical_support':
          reply =
            `أهلاً بك${greetingName}! يا ريت تبعت لنا رسالة الخطأ بالضبط وكود الحالة وطريقة التشغيل (Docker أو n8n أو Node.js) وهنساعدك تحلها فوراً.`;
          break;
        default:
          reply =
            `أهلاً بك${greetingName} في Learn AI Academy (https://tantajobs.com)! ` +
            `تحت أمرك — هل حابب تستفسر عن الكورسات والمسارات التدريبية ولا خدمات الذكاء الاصطناعي للشركات (https://tantajobs.com/services)؟`;
      }
    }

    return {
      reply,
      provider: 'deterministic',
      model: 'rule-engine-v1',
      fallbackUsed: false,
    };
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class OpenAIProvider implements LLMProvider {
  readonly kind: ProviderKind = 'openai';
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, model = 'gpt-4o-mini', timeoutMs = 15000) {
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async generateReply(ctx: LLMContext): Promise<LLMResponse> {
    const res = await fetchWithTimeout(
      'https://api.openai.com/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.3,
          max_tokens: 350,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: buildUserPrompt(ctx) },
          ],
        }),
      },
      this.timeoutMs,
    );

    if (!res.ok) {
      throw new Error(`OpenAI API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error('OpenAI API returned an empty completion');
    }

    return {
      reply: content,
      provider: 'openai',
      model: this.model,
      fallbackUsed: false,
    };
  }
}

export class GeminiProvider implements LLMProvider {
  readonly kind: ProviderKind = 'gemini';
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, model = 'gemini-2.5-flash', timeoutMs = 15000) {
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async generateReply(ctx: LLMContext): Promise<LLMResponse> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.model,
    )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: buildUserPrompt(ctx) }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 350 },
        }),
      },
      this.timeoutMs,
    );

    if (!res.ok) {
      throw new Error(`Gemini API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = data.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? '')
      .join('')
      .trim();
    if (!content) {
      throw new Error('Gemini API returned an empty response');
    }

    return {
      reply: content,
      provider: 'gemini',
      model: this.model,
      fallbackUsed: false,
    };
  }
}

export class OllamaProvider implements LLMProvider {
  readonly kind: ProviderKind = 'ollama';
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(baseUrl = 'http://localhost:11434', model = 'qwen2.5:7b', timeoutMs = 30000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async generateReply(ctx: LLMContext): Promise<LLMResponse> {
    const res = await fetchWithTimeout(
      `${this.baseUrl}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          stream: false,
          options: { temperature: 0.3 },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: buildUserPrompt(ctx) },
          ],
        }),
      },
      this.timeoutMs,
    );

    if (!res.ok) {
      throw new Error(`Ollama API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    const content = data.message?.content?.trim();
    if (!content) {
      throw new Error('Ollama returned an empty chat response');
    }

    return {
      reply: content,
      provider: 'ollama',
      model: this.model,
      fallbackUsed: false,
    };
  }
}

/**
 * Resilient wrapper that falls back to DeterministicProvider if the configured
 * upstream LLM fails or times out, ensuring WhatsApp customers never receive silence.
 */
export class ResilientLLMProvider implements LLMProvider {
  readonly kind: ProviderKind;
  private readonly primary: LLMProvider;
  private readonly fallback = new DeterministicProvider();

  constructor(primary: LLMProvider) {
    this.primary = primary;
    this.kind = primary.kind;
  }

  async generateReply(ctx: LLMContext): Promise<LLMResponse> {
    if (this.primary.kind === 'deterministic') {
      return this.primary.generateReply(ctx);
    }
    try {
      return await this.primary.generateReply(ctx);
    } catch {
      const fb = await this.fallback.generateReply(ctx);
      return { ...fb, fallbackUsed: true };
    }
  }
}

export function createLLMProvider(config: LLMProviderConfig = {}): LLMProvider {
  const kind = config.provider ?? 'deterministic';
  const timeoutMs = config.timeoutMs ?? 15000;

  if (kind === 'openai' && config.openAiApiKey) {
    return new ResilientLLMProvider(
      new OpenAIProvider(config.openAiApiKey, config.openAiModel ?? 'gpt-4o-mini', timeoutMs),
    );
  }
  if (kind === 'gemini' && config.geminiApiKey) {
    return new ResilientLLMProvider(
      new GeminiProvider(config.geminiApiKey, config.geminiModel ?? 'gemini-2.5-flash', timeoutMs),
    );
  }
  if (kind === 'ollama') {
    return new ResilientLLMProvider(
      new OllamaProvider(
        config.ollamaBaseUrl ?? 'http://localhost:11434',
        config.ollamaModel ?? 'qwen2.5:7b',
        config.timeoutMs ?? 30000,
      ),
    );
  }
  return new DeterministicProvider();
}
