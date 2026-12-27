import {
  CalendarDays,
  CircleAlert,
  FileText,
  FlaskConical,
  HeartPulse,
  Pill,
  ShieldAlert,
  Stethoscope,
  Syringe,
  type LucideIcon,
} from 'lucide-react';
import type { Average, RecordItem } from './api';

/** Format a FHIR date, which can be "2026-08-02", "2026-08" or "2026", without a time zone shift. */
export function formatDate(text: string, options: { year?: boolean } = {}): string {
  const [year, month, day] = text.split('-').map(Number);
  if (!year) return 'No date';
  if (!month) return String(year);
  const showYear = options.year !== false || year !== new Date().getFullYear();
  return new Date(year, month - 1, day ?? 1).toLocaleDateString('en-US', {
    month: 'short',
    day: day ? 'numeric' : undefined,
    year: showYear || !day ? 'numeric' : undefined,
  });
}

/** What an average is based on, such as "4 results, Jan 5, 2026 to Nov 28, 2026". */
export function averageBasis({ results }: Pick<Average, 'results'>): string {
  const [first, last] = [formatDate(results[0]!.date), formatDate(results.at(-1)!.date)];
  return `${results.length} results, ${first === last ? first : `${first} to ${last}`}`;
}

/** Say "Today" or "Yesterday" for recent dates. */
export function formatRecentDate(text: string, now = new Date()): string {
  const [year, month, day] = text.split('-').map(Number);
  if (year && month && day) {
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const days = Math.round((midnight - new Date(year, month - 1, day).getTime()) / 86_400_000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
  }
  return formatDate(text, { year: false });
}

/** The clock time written in a FHIR dateTime, or "" when it has none. */
export function formatTime(dateTime: string | null): string {
  const match = /T(\d{2}):(\d{2})/.exec(dateTime ?? '');
  if (!match) return '';
  const time = new Date(2000, 0, 1, Number(match[1]), Number(match[2]));
  return time.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function greeting(now = new Date()): string {
  const hour = now.getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function today(now = new Date()): string {
  return now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

export function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((word) => word?.[0]?.toUpperCase() ?? '').join('');
}

const FLAGS: Record<string, string> = {
  high: 'Above range',
  low: 'Below range',
  abnormal: 'Flagged by the lab',
  normal: 'Within range',
};

export const flagLabel = (flag: string) => FLAGS[flag] ?? '';

export const isOutsideRange = (record: Pick<RecordItem, 'flag'>) => record.flag !== '' && record.flag !== 'normal';

const CATEGORIES: Record<string, { label: string; icon: LucideIcon; color: string }> = {
  lab: { label: 'Lab', icon: FlaskConical, color: 'teal' },
  visit: { label: 'Visit', icon: Stethoscope, color: 'blue' },
  medication: { label: 'Medication', icon: Pill, color: 'purple' },
  document: { label: 'Document', icon: FileText, color: 'yellow' },
  condition: { label: 'Condition', icon: CircleAlert, color: 'peach' },
  allergy: { label: 'Allergy', icon: ShieldAlert, color: 'peach' },
  immunization: { label: 'Immunization', icon: Syringe, color: 'teal' },
  vital: { label: 'Vital sign', icon: HeartPulse, color: 'purple' },
  appointment: { label: 'Appointment', icon: CalendarDays, color: 'yellow' },
};

export const categoryStyle = (category: string) =>
  CATEGORIES[category] ?? { label: 'Record', icon: FileText, color: 'blue' };
