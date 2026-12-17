export type CalendarEntryType = 'todo' | 'notes' | 'event';

export const SELECTABLE_ENTRY_TYPES: ReadonlyArray<{ value: CalendarEntryType; label: string }> = [
  { value: 'todo', label: 'To-do' },
  { value: 'notes', label: 'Notes' },
  { value: 'event', label: 'Event' },
];

export interface CalendarEntry {
  id: string;
  type: CalendarEntryType;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  title: string;
  details: string;
}

export interface CalendarHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
  description: string;
  primaryType: string;
  countryCode: string;
}

export interface CalendarificHolidayApi {
  name: string;
  description?: string;
  primary_type?: string;
  type?: string[];
  locations?: string;
  date?: {
    iso?: string;
    datetime?: {
      year: number;
      month: number;
      day: number;
    };
  };
}

export interface CalendarificResponseApi {
  meta?: {
    code?: number;
  };
  response?: {
    holidays?: CalendarificHolidayApi[];
  };
}

export interface EntryTypeMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
}

export const ENTRY_TYPE_META: Record<CalendarEntryType, EntryTypeMeta> = {
  todo: {
    label: 'To-do',
    badgeClass: 'badge-todo',
    dotClass: 'dot-todo',
  },
  notes: {
    label: 'Notes',
    badgeClass: 'badge-notes',
    dotClass: 'dot-notes',
  },
  event: {
    label: 'Event',
    badgeClass: 'badge-event',
    dotClass: 'dot-event',
  },
};

export const MONTH_NAMES: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const SHORT_MONTH_NAMES: readonly string[] = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export interface HighlightSwatch {
  hex: string;
  label: string;
}

export const HIGHLIGHT_SWATCHES: readonly HighlightSwatch[] = [
  { hex: '#FFE4E6', label: 'Holiday Rose' },
  { hex: '#FEF3C7', label: 'Event Amber' },
  { hex: '#DBEAFE', label: 'To-do Sky' },
  { hex: '#EDE9FE', label: 'Diary Violet' },
  { hex: '#CCFBF1', label: 'Notes Teal' },
];

export interface CountryOption {
  code: string;
  name: string;
}

export const CALENDAR_COUNTRIES: readonly CountryOption[] = [
  { code: 'IN', name: 'India' },
  { code: 'US', name: 'United States' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'IS', name: 'Iceland' },
  { code: 'CA', name: 'Canada' },
  { code: 'AU', name: 'Australia' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'JP', name: 'Japan' },
  { code: 'SG', name: 'Singapore' },
];
