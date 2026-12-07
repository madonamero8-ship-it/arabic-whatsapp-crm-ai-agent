import fs from 'node:fs';
import path from 'node:path';
import type { Dialect, Intent, RoutingResult } from '../agent/dialectRouter.js';
import type { HandoffDecision } from '../guardrails/handoff.js';

export type MarketTier = 'gulf_priority' | 'regional' | 'international';
export type LeadGrade = 'hot' | 'warm' | 'cold';

export interface CountryMetadata {
  code: string;
  name: string;
  dialPrefix: string;
  tier: MarketTier;
  marketBonus: number;
}

export interface LeadInteraction {
  timestamp: string;
  message: string;
  reply: string;
  intent: Intent;
  dialect: Dialect;
  confidence: number;
  escalated: boolean;
}

export interface LeadRecord {
  phone: string;
  name: string;
  countryCode: string;
  countryName: string;
  marketTier: MarketTier;
  dialect: Dialect;
  lastIntent: Intent;
  topics: string[];
  teamSize?: number;
  score: number;
  grade: LeadGrade;
  escalated: boolean;
  escalationReasons: string[];
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  history: LeadInteraction[];
}

const COUNTRY_PREFIXES: CountryMetadata[] = [
  { code: 'AE', name: 'United Arab Emirates', dialPrefix: '+971', tier: 'gulf_priority', marketBonus: 20 },
  { code: 'SA', name: 'Saudi Arabia', dialPrefix: '+966', tier: 'gulf_priority', marketBonus: 20 },
  { code: 'KW', name: 'Kuwait', dialPrefix: '+965', tier: 'gulf_priority', marketBonus: 20 },
  { code: 'QA', name: 'Qatar', dialPrefix: '+974', tier: 'gulf_priority', marketBonus: 20 },
  { code: 'BH', name: 'Bahrain', dialPrefix: '+973', tier: 'gulf_priority', marketBonus: 18 },
  { code: 'OM', name: 'Oman', dialPrefix: '+968', tier: 'gulf_priority', marketBonus: 18 },
  { code: 'JO', name: 'Jordan', dialPrefix: '+962', tier: 'regional', marketBonus: 14 },
  { code: 'EG', name: 'Egypt', dialPrefix: '+20', tier: 'regional', marketBonus: 15 },
];

export function normalizePhone(rawPhone: string): string {
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    return `+${digits.slice(2)}`;
  }
  return `+${digits}`;
}

export function detectCountryByPhone(rawPhone: string): CountryMetadata {
  const normalized = normalizePhone(rawPhone);
  // Longest prefixes first to prevent ambiguous matches
  const sorted = [...COUNTRY_PREFIXES].sort((a, b) => b.dialPrefix.length - a.dialPrefix.length);
  for (const country of sorted) {
    if (normalized.startsWith(country.dialPrefix)) {
      return country;
    }
  }
  return {
    code: 'INTL',
    name: 'International',
    dialPrefix: normalized.slice(0, 4) || '+',
    tier: 'international',
    marketBonus: 10,
  };
}

const INTENT_SCORE_MAP: Record<Intent, number> = {
  corporate_service_quote: 42,
  human_escalation: 30,
  training_inquiry: 28,
  technical_support: 18,
  general_inquiry: 12,
};

export function calculateLeadScore(
  country: CountryMetadata,
  routing: RoutingResult,
  messageCount: number,
  escalated: boolean,
): { score: number; grade: LeadGrade } {
  let score = country.marketBonus + INTENT_SCORE_MAP[routing.intent];

  if (routing.entities.hasBudgetSignal) score += 10;
  if (routing.entities.hasUrgencySignal) score += 8;
  if (routing.entities.topics.length > 0) score += Math.min(10, routing.entities.topics.length * 5);
  if (routing.entities.teamSize) {
    score += routing.entities.teamSize >= 10 ? 15 : 8;
  }
  if (escalated) score += 6;
  // Engagement depth bonus for multi-turn leads
  score += Math.min(12, Math.max(0, messageCount - 1) * 4);

  const bounded = Math.min(100, Math.max(0, Math.round(score)));
  const grade: LeadGrade = bounded >= 75 ? 'hot' : bounded >= 50 ? 'warm' : 'cold';
  return { score: bounded, grade };
}

function escapeCsvField(value: string | number | boolean | undefined): string {
  const str = value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface UpsertLeadInput {
  phone: string;
  name?: string;
  message: string;
  reply: string;
  routing: RoutingResult;
  handoff: HandoffDecision;
}

export interface LeadFilter {
  grade?: LeadGrade;
  countryCode?: string;
  escalated?: boolean;
}

/**
 * Persistent CRM Lead Store backed by append-only JSONL audit log + atomic JSON index.
 */
export class LeadStore {
  private readonly dataDir: string;
  private readonly jsonPath: string;
  private readonly jsonlPath: string;
  private readonly leads = new Map<string, LeadRecord>();

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.jsonPath = path.join(this.dataDir, 'leads.json');
    this.jsonlPath = path.join(this.dataDir, 'events.jsonl');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.jsonPath)) return;
    const raw = fs.readFileSync(this.jsonPath, 'utf8').trim();
    if (!raw) return;
    const parsed = JSON.parse(raw) as LeadRecord[];
    for (const record of parsed) {
      this.leads.set(record.phone, record);
    }
  }

  private persistSnapshot(): void {
    const tmpPath = `${this.jsonPath}.tmp`;
    const serialized = JSON.stringify(Array.from(this.leads.values()), null, 2);
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, this.jsonPath);
  }

  upsertLead(input: UpsertLeadInput): LeadRecord {
    const phone = normalizePhone(input.phone);
    if (!phone) {
      throw new Error('Phone number is required to store a CRM lead');
    }

    const now = new Date().toISOString();
    const country = detectCountryByPhone(phone);
    const existing = this.leads.get(phone);
    const messageCount = (existing?.messageCount ?? 0) + 1;

    const mergedTopics = Array.from(
      new Set([...(existing?.topics ?? []), ...input.routing.entities.topics]),
    );
    const teamSize = input.routing.entities.teamSize ?? existing?.teamSize;
    const escalated = Boolean(existing?.escalated || input.handoff.shouldEscalate);
    const escalationReasons = Array.from(
      new Set([...(existing?.escalationReasons ?? []), ...input.handoff.reasons]),
    );

    const { score, grade } = calculateLeadScore(
      country,
      {
        ...input.routing,
        entities: {
          ...input.routing.entities,
          topics: mergedTopics,
          teamSize,
        },
      },
      messageCount,
      escalated,
    );

    const interaction: LeadInteraction = {
      timestamp: now,
      message: input.message,
      reply: input.reply,
      intent: input.routing.intent,
      dialect: input.routing.dialect,
      confidence: input.routing.confidence,
      escalated: input.handoff.shouldEscalate,
    };

    const record: LeadRecord = {
      phone,
      name: input.name?.trim() || existing?.name || 'WhatsApp Contact',
      countryCode: country.code,
      countryName: country.name,
      marketTier: country.tier,
      dialect: input.routing.dialect,
      lastIntent: input.routing.intent,
      topics: mergedTopics,
      teamSize,
      score: Math.max(score, existing?.score ?? 0),
      grade: Math.max(score, existing?.score ?? 0) >= 75 ? 'hot' : grade,
      escalated,
      escalationReasons,
      messageCount,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      history: [...(existing?.history ?? []), interaction].slice(-25),
    };

    this.leads.set(phone, record);

    const auditEvent = {
      event: 'inbound_message',
      timestamp: now,
      phone,
      countryCode: country.code,
      intent: input.routing.intent,
      dialect: input.routing.dialect,
      score: record.score,
      grade: record.grade,
      escalated: input.handoff.shouldEscalate,
    };
    fs.appendFileSync(this.jsonlPath, `${JSON.stringify(auditEvent)}\n`, 'utf8');
    this.persistSnapshot();

    return record;
  }

  getLead(rawPhone: string): LeadRecord | undefined {
    return this.leads.get(normalizePhone(rawPhone));
  }

  listLeads(filter: LeadFilter = {}): LeadRecord[] {
    let records = Array.from(this.leads.values());
    if (filter.grade) {
      records = records.filter((lead) => lead.grade === filter.grade);
    }
    if (filter.countryCode) {
      const code = filter.countryCode.toUpperCase();
      records = records.filter((lead) => lead.countryCode === code);
    }
    if (filter.escalated !== undefined) {
      records = records.filter((lead) => lead.escalated === filter.escalated);
    }
    return records.sort((a, b) => b.score - a.score || b.updatedAt.localeCompare(a.updatedAt));
  }

  count(): number {
    return this.leads.size;
  }

  exportCsv(filter: LeadFilter = {}, includeUtf8Bom = true): string {
    const header = [
      'phone',
      'name',
      'country_code',
      'country_name',
      'market_tier',
      'dialect',
      'last_intent',
      'topics',
      'team_size',
      'score',
      'grade',
      'escalated',
      'escalation_reasons',
      'message_count',
      'updated_at',
    ];
    const rows = this.listLeads(filter).map((lead) =>
      [
        lead.phone,
        lead.name,
        lead.countryCode,
        lead.countryName,
        lead.marketTier,
        lead.dialect,
        lead.lastIntent,
        lead.topics.join('|'),
        lead.teamSize ?? '',
        lead.score,
        lead.grade,
        lead.escalated,
        lead.escalationReasons.join('|'),
        lead.messageCount,
        lead.updatedAt,
      ]
        .map(escapeCsvField)
        .join(','),
    );
    const csv = [header.join(','), ...rows].join('\r\n');
    return includeUtf8Bom ? `\uFEFF${csv}` : csv;
  }
}
