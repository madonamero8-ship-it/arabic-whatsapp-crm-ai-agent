import { normalizeText, type RoutingResult } from '../agent/dialectRouter.js';

export type EscalationPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface HandoffConfig {
  confidenceThreshold?: number;
  humanAgentContact?: string;
  enterpriseTeamThreshold?: number;
}

export interface HandoffDecision {
  shouldEscalate: boolean;
  priority: EscalationPriority;
  reasons: string[];
  escalationContact: string;
  customerNotice: string;
}

const SENSITIVE_KEYWORDS: Array<{ category: string; priority: EscalationPriority; terms: string[] }> = [
  {
    category: 'refund_or_billing_dispute',
    priority: 'urgent',
    terms: [
      'استرداد',
      'رجع فلوسي',
      'مشكله دفع',
      'اتخصم مرتين',
      'نصب',
      'refund',
      'chargeback',
      'double charged',
      'billing dispute',
      'invoice dispute',
    ],
  },
  {
    category: 'legal_or_compliance',
    priority: 'urgent',
    terms: [
      'قانوني',
      'محامي',
      'تسريب بيانات',
      'خرق امني',
      'nda',
      'lawsuit',
      'legal notice',
      'gdpr',
      'data breach',
      'compliance audit',
    ],
  },
  {
    category: 'customer_complaint',
    priority: 'high',
    terms: [
      'شكوي',
      'سيء جدا',
      'زعلان',
      'فاشل',
      'مشكله كبيره',
      'complaint',
      'terrible service',
      'unacceptable',
      'escalate',
    ],
  },
  {
    category: 'enterprise_rfp_contract',
    priority: 'high',
    terms: [
      'مناقصة',
      'مناقصه',
      'عقد سنوي',
      'اتفاقيه مستوي خدمه',
      'rfp',
      'tender',
      'sla contract',
      'enterprise agreement',
    ],
  },
];

function buildCustomerNotice(routing: RoutingResult, contact: string): string {
  if (routing.language === 'en') {
    return `Thank you for reaching out! I am escalating your request directly to a human specialist at Learn AI Academy (${contact}) so you receive dedicated follow-up right away.`;
  }
  if (routing.dialect === 'gulf') {
    return `أبشر، تم تحويل طلبك مباشرة إلى الفريق المختص في Learn AI Academy للمتابعة الشخصية الفورية عبر واتساب: ${contact}`;
  }
  return `تم تحويل رسالتك مباشرة لأحد المختصين في فريق Learn AI Academy للمتابعة مع حضرتك بشكل فوري عبر واتساب: ${contact}`;
}

/**
 * Evaluates whether a conversation requires Human-in-the-Loop (HITL) escalation.
 */
export function evaluateHandoff(
  rawText: string,
  routing: RoutingResult,
  config: HandoffConfig = {},
): HandoffDecision {
  const confidenceThreshold = config.confidenceThreshold ?? 0.65;
  const escalationContact = config.humanAgentContact ?? '+20 109 803 0332';
  const enterpriseTeamThreshold = config.enterpriseTeamThreshold ?? 20;

  const normalized = normalizeText(rawText);
  const reasons: string[] = [];
  let priority: EscalationPriority = 'normal';

  const upgradePriority = (next: EscalationPriority) => {
    const order: Record<EscalationPriority, number> = { low: 0, normal: 1, high: 2, urgent: 3 };
    if (order[next] > order[priority]) {
      priority = next;
    }
  };

  if (routing.intent === 'human_escalation') {
    reasons.push('explicit_human_request');
    upgradePriority('high');
  }

  for (const rule of SENSITIVE_KEYWORDS) {
    const matched = rule.terms.some((term) => normalized.includes(normalizeText(term)));
    if (matched) {
      reasons.push(`sensitive_keyword:${rule.category}`);
      upgradePriority(rule.priority);
    }
  }

  if (routing.confidence < confidenceThreshold) {
    reasons.push(`low_confidence:${routing.confidence.toFixed(2)}<${confidenceThreshold.toFixed(2)}`);
    upgradePriority('normal');
  }

  if (routing.entities.teamSize && routing.entities.teamSize >= enterpriseTeamThreshold) {
    reasons.push(`enterprise_lead_size:${routing.entities.teamSize}`);
    upgradePriority('high');
  }

  const shouldEscalate = reasons.length > 0;
  return {
    shouldEscalate,
    priority: shouldEscalate ? priority : 'low',
    reasons,
    escalationContact,
    customerNotice: shouldEscalate ? buildCustomerNotice(routing, escalationContact) : '',
  };
}
