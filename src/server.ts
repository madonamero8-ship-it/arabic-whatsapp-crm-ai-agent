import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { routeMessage, type RoutingResult } from './agent/dialectRouter.js';
import { createLLMProvider, type LLMProvider, type ProviderKind } from './agent/llmProvider.js';
import { LeadStore, type LeadGrade, type LeadRecord } from './crm/leadStore.js';
import { evaluateHandoff, type HandoffDecision } from './guardrails/handoff.js';

export interface ServerConfig {
  port?: number;
  host?: string;
  verifyToken?: string;
  whatsappAccessToken?: string;
  whatsappPhoneNumberId?: string;
  whatsappAppSecret?: string;
  whatsappApiVersion?: string;
  crmDataDir?: string;
  handoffConfidenceThreshold?: number;
  humanAgentWhatsApp?: string;
  llmProvider?: LLMProvider;
}

export interface InboundWhatsAppMessage {
  from: string;
  name?: string;
  text: string;
  messageId?: string;
}

export interface ProcessedMessageResult {
  inbound: InboundWhatsAppMessage;
  routing: RoutingResult;
  handoff: HandoffDecision;
  reply: string;
  provider: ProviderKind;
  fallbackUsed: boolean;
  lead: LeadRecord;
  whatsappDispatched: boolean;
}

const MAX_BODY_BYTES = 256 * 1024;

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendText(res: ServerResponse, statusCode: number, text: string, contentType = 'text/plain; charset=utf-8'): void {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readRawBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function verifyMetaSignature(rawBody: Buffer, signatureHeader: string | undefined, appSecret: string): boolean {
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const provided = signatureHeader.slice('sha256='.length);
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const providedBuf = Buffer.from(provided, 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Extracts normalized inbound messages from either Meta WhatsApp Cloud API webhooks
 * or direct JSON test payloads (`{ from, name, text }`).
 */
export function extractInboundMessages(payload: unknown): InboundWhatsAppMessage[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;

  // Direct JSON payload format for testing or custom gateways
  if (typeof obj.from === 'string' && typeof obj.text === 'string') {
    return [
      {
        from: obj.from,
        name: typeof obj.name === 'string' ? obj.name : undefined,
        text: obj.text,
        messageId: typeof obj.messageId === 'string' ? obj.messageId : undefined,
      },
    ];
  }

  // Official Meta WhatsApp Cloud API webhook payload
  const entries = Array.isArray(obj.entry) ? obj.entry : [];
  const extracted: InboundWhatsAppMessage[] = [];

  for (const entry of entries) {
    const changes = Array.isArray((entry as Record<string, unknown>).changes)
      ? ((entry as Record<string, unknown>).changes as Array<Record<string, unknown>>)
      : [];
    for (const change of changes) {
      const value = (change.value ?? {}) as Record<string, unknown>;
      const contacts = Array.isArray(value.contacts)
        ? (value.contacts as Array<{ wa_id?: string; profile?: { name?: string } }>)
        : [];
      const contactMap = new Map<string, string>();
      for (const contact of contacts) {
        if (contact.wa_id && contact.profile?.name) {
          contactMap.set(contact.wa_id, contact.profile.name);
        }
      }

      const messages = Array.isArray(value.messages)
        ? (value.messages as Array<{
            id?: string;
            from?: string;
            type?: string;
            text?: { body?: string };
            button?: { text?: string };
          }>)
        : [];

      for (const msg of messages) {
        const body = msg.text?.body ?? msg.button?.text;
        if (msg.from && body) {
          extracted.push({
            from: msg.from,
            name: contactMap.get(msg.from),
            text: body,
            messageId: msg.id,
          });
        }
      }
    }
  }

  return extracted;
}

async function dispatchWhatsAppReply(
  to: string,
  body: string,
  config: Required<Pick<ServerConfig, 'whatsappAccessToken' | 'whatsappPhoneNumberId' | 'whatsappApiVersion'>>,
): Promise<boolean> {
  if (!config.whatsappAccessToken || !config.whatsappPhoneNumberId) {
    return false;
  }
  const url = `https://graph.facebook.com/${config.whatsappApiVersion}/${config.whatsappPhoneNumberId}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.whatsappAccessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to.replace(/^\+/, ''),
      type: 'text',
      text: { preview_url: true, body },
    }),
  });
  return res.ok;
}

export function createAppServer(config: ServerConfig = {}) {
  const verifyToken = config.verifyToken ?? process.env.WHATSAPP_VERIFY_TOKEN ?? 'learn_ai_academy_verify_token';
  const whatsappAccessToken = config.whatsappAccessToken ?? process.env.WHATSAPP_ACCESS_TOKEN ?? '';
  const whatsappPhoneNumberId = config.whatsappPhoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID ?? '';
  const whatsappAppSecret = config.whatsappAppSecret ?? process.env.WHATSAPP_APP_SECRET ?? '';
  const whatsappApiVersion = config.whatsappApiVersion ?? process.env.WHATSAPP_API_VERSION ?? 'v21.0';
  const confidenceThreshold =
    config.handoffConfidenceThreshold ?? Number(process.env.HANDOFF_CONFIDENCE_THRESHOLD ?? '0.65');
  const humanAgentContact = config.humanAgentWhatsApp ?? process.env.HUMAN_AGENT_WHATSAPP ?? '+20 109 803 0332';

  const leadStore = new LeadStore(config.crmDataDir ?? process.env.CRM_DATA_DIR ?? './data');
  const llmProvider =
    config.llmProvider ??
    createLLMProvider({
      provider: (process.env.LLM_PROVIDER as ProviderKind | undefined) ?? 'deterministic',
      openAiApiKey: process.env.OPENAI_API_KEY,
      openAiModel: process.env.OPENAI_MODEL,
      geminiApiKey: process.env.GEMINI_API_KEY,
      geminiModel: process.env.GEMINI_MODEL,
      ollamaBaseUrl: process.env.OLLAMA_BASE_URL,
      ollamaModel: process.env.OLLAMA_MODEL,
    });

  const startedAt = Date.now();

  const processMessage = async (inbound: InboundWhatsAppMessage): Promise<ProcessedMessageResult> => {
    const routing = routeMessage(inbound.text);
    const handoff = evaluateHandoff(inbound.text, routing, {
      confidenceThreshold,
      humanAgentContact,
    });
    const llmResult = await llmProvider.generateReply({
      customerName: inbound.name,
      phone: inbound.from,
      message: inbound.text,
      routing,
      handoff,
    });
    const lead = leadStore.upsertLead({
      phone: inbound.from,
      name: inbound.name,
      message: inbound.text,
      reply: llmResult.reply,
      routing,
      handoff,
    });
    const whatsappDispatched = await dispatchWhatsAppReply(inbound.from, llmResult.reply, {
      whatsappAccessToken,
      whatsappPhoneNumberId,
      whatsappApiVersion,
    });

    return {
      inbound,
      routing,
      handoff,
      reply: llmResult.reply,
      provider: llmResult.provider,
      fallbackUsed: llmResult.fallbackUsed,
      lead,
      whatsappDispatched,
    };
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      const pathname = url.pathname.replace(/\/+$/, '') || '/';

      if (req.method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          status: 'ok',
          service: 'arabic-whatsapp-crm-ai-agent',
          maintainer: 'Eng. Ibrahim Elghazaly — AI Solutions Lead @ ELARABY Group | Founder @ Learn AI Academy',
          website: 'https://tantajobs.com/services',
          provider: llmProvider.kind,
          leadsTracked: leadStore.count(),
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        });
        return;
      }

      // WhatsApp Cloud API Webhook Verification
      if (req.method === 'GET' && pathname === '/webhook') {
        const mode = url.searchParams.get('hub.mode');
        const token = url.searchParams.get('hub.verify_token');
        const challenge = url.searchParams.get('hub.challenge');
        if (mode === 'subscribe' && token === verifyToken && challenge) {
          sendText(res, 200, challenge);
          return;
        }
        sendJson(res, 403, { error: 'verification_failed', message: 'Invalid webhook verify token or mode.' });
        return;
      }

      // WhatsApp Cloud API Inbound Messages
      if (req.method === 'POST' && pathname === '/webhook') {
        const rawBody = await readRawBody(req);
        if (whatsappAppSecret) {
          const signature = req.headers['x-hub-signature-256'] as string | undefined;
          if (!verifyMetaSignature(rawBody, signature, whatsappAppSecret)) {
            sendJson(res, 403, { error: 'invalid_signature', message: 'X-Hub-Signature-256 verification failed.' });
            return;
          }
        }

        let payload: unknown;
        try {
          payload = JSON.parse(rawBody.toString('utf8'));
        } catch {
          sendJson(res, 400, { error: 'invalid_json', message: 'Request body must be valid JSON.' });
          return;
        }

        const inboundMessages = extractInboundMessages(payload);
        if (inboundMessages.length === 0) {
          sendJson(res, 200, { status: 'ignored', processed: 0, results: [] });
          return;
        }

        const results: ProcessedMessageResult[] = [];
        for (const msg of inboundMessages) {
          results.push(await processMessage(msg));
        }
        sendJson(res, 200, { status: 'processed', processed: results.length, results });
        return;
      }

      // CRM Leads Listing & CSV Export
      if (req.method === 'GET' && pathname === '/leads') {
        const gradeParam = url.searchParams.get('grade') as LeadGrade | null;
        const countryCode = url.searchParams.get('country') ?? undefined;
        const escalatedParam = url.searchParams.get('escalated');
        const format = url.searchParams.get('format');

        const filter = {
          grade: gradeParam && ['hot', 'warm', 'cold'].includes(gradeParam) ? gradeParam : undefined,
          countryCode,
          escalated: escalatedParam === 'true' ? true : escalatedParam === 'false' ? false : undefined,
        };

        if (format === 'csv') {
          const csv = leadStore.exportCsv(filter, true);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="crm-leads.csv"',
            'Content-Length': Buffer.byteLength(csv),
          });
          res.end(csv);
          return;
        }

        const leads = leadStore.listLeads(filter);
        sendJson(res, 200, { count: leads.length, leads });
        return;
      }

      // Single Lead Lookup
      if (req.method === 'GET' && pathname.startsWith('/leads/')) {
        const phone = decodeURIComponent(pathname.slice('/leads/'.length));
        const lead = leadStore.getLead(phone);
        if (!lead) {
          sendJson(res, 404, { error: 'lead_not_found', message: `No lead found for ${phone}` });
          return;
        }
        sendJson(res, 200, lead);
        return;
      }

      sendJson(res, 404, { error: 'not_found', message: `Route ${req.method} ${pathname} not found.` });
    } catch (error) {
      const err = error as Error;
      if (err.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { error: 'payload_too_large', message: 'Webhook body exceeds 256KB limit.' });
        return;
      }
      sendJson(res, 500, { error: 'internal_error', message: err.message || 'Unexpected server error.' });
    }
  });

  return { server, leadStore, llmProvider, processMessage };
}

const isEntrypoint = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isEntrypoint) {
  const port = Number(process.env.PORT ?? '3000');
  const host = process.env.HOST ?? '0.0.0.0';
  const { server } = createAppServer({ port, host });
  server.listen(port, host, () => {
    console.log(
      `[arabic-whatsapp-crm-ai-agent] Listening on http://${host}:${port} | Learn AI Academy (https://tantajobs.com/services)`,
    );
  });
}
