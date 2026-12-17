import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Injectable, PLATFORM_ID, effect, inject, signal } from '@angular/core';
import { Observable, catchError, map, of, tap } from 'rxjs';
import { API_ENDPOINTS, buildCalendarHolidaysParams } from '../endpoints/api-endpoints';
import {
  CalendarEntry,
  CalendarHoliday,
  CalendarificHolidayApi,
  CalendarificResponseApi,
} from '../models/calendar.model';
import { AuthService } from './auth.service';
import { FirebaseService } from './firebase.service';
import { GoogleDriveService } from './google-drive.service';

const ENTRIES_STORAGE_PREFIX = 'antigravity_calendar_entries_v1';
const HIGHLIGHTS_STORAGE_PREFIX = 'antigravity_calendar_highlights_v1';
const GOOGLE_CONNECTED_KEY = 'antigravity_calendar_google_connected_v1';
const HOLIDAY_HIGHLIGHT_HEX = '#FFE4E6';

const SEEDED_ENTRIES: Record<string, CalendarEntry[]> = {
  '2026-12-04': [
    {
      id: 'seed-1',
      type: 'event',
      date: '2026-12-04',
      time: '10:00',
      title: 'Winter Briefing',
      details: 'Quarterly weather telemetry sync with coastal team.',
    },
  ],
  '2026-12-10': [
    {
      id: 'seed-2',
      type: 'todo',
      date: '2026-12-10',
      time: '08:30',
      title: 'Check Sensor Calibration',
      details: 'Verify anemometer readings before weekend frost.',
    },
  ],
  '2026-12-16': [
    {
      id: 'seed-3',
      type: 'notes',
      date: '2026-12-16',
      time: '07:45',
      title: 'Crisp Harbor Morning',
      details: 'Clear icy-blue skies at sunrise, calm winds across the bay.',
    },
    {
      id: 'seed-4',
      type: 'todo',
      date: '2026-12-16',
      time: '14:00',
      title: 'Review Weekly Forecast',
      details: 'Prepare Antigravity calendar schedule for the week.',
    },
  ],
  '2026-12-21': [
    {
      id: 'seed-5',
      type: 'notes',
      date: '2026-12-21',
      time: '18:00',
      title: 'Winter Solstice Note',
      details: 'Shortest daylight window of the year; clear evening expected.',
    },
  ],
};

const SEEDED_HIGHLIGHTS: Record<string, string> = {
  '2026-12-04': '#FEF3C7',
  '2026-12-10': '#DBEAFE',
  '2026-12-16': '#EDE9FE',
  '2026-12-21': '#CCFBF1',
};

function cloneSeededEntries(): Record<string, CalendarEntry[]> {
  const copy: Record<string, CalendarEntry[]> = {};
  for (const [date, list] of Object.entries(SEEDED_ENTRIES)) {
    copy[date] = list.map((item) => ({ ...item }));
  }
  return copy;
}

@Injectable({
  providedIn: 'root',
})
export class CalendarService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);
  private readonly firebaseService = inject(FirebaseService);
  private readonly googleDriveService = inject(GoogleDriveService);

  readonly entriesByDate = signal<Record<string, CalendarEntry[]>>(cloneSeededEntries());
  readonly dateHighlights = signal<Record<string, string>>({ ...SEEDED_HIGHLIGHTS });
  readonly holidaysByDate = signal<Record<string, CalendarHoliday[]>>({});
  readonly holidaysLoading = signal<boolean>(false);
  readonly holidaysStatus = signal<string | null>(null);
  readonly googleConnected = signal<boolean>(false);
  readonly cloudSyncStatus = signal<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  readonly cloudSyncNotice = signal<string | null>(null);

  private readonly holidayCache = new Map<string, CalendarHoliday[]>();
  private hydrated = false;
  private lastSyncedUid: string | null = null;
  private lastSyncedToken: string | null = null;

  constructor() {
    effect(() => {
      const uid = this.authService.uid();
      const token = this.authService.driveAccessToken();
      if (!isPlatformBrowser(this.platformId)) return;

      if (uid && (uid !== this.lastSyncedUid || (token && token !== this.lastSyncedToken))) {
        this.lastSyncedUid = uid;
        this.lastSyncedToken = token;
        this.setGoogleConnected(true);
        this.loadLocalStateForAccount(uid);
        void this.syncFromCloud(uid);
      } else if (!uid && this.lastSyncedUid !== null) {
        this.lastSyncedUid = null;
        this.lastSyncedToken = null;
        this.setGoogleConnected(false);
        this.googleDriveService.resetSession();
        this.loadLocalStateForAccount(null);
        this.cloudSyncStatus.set('idle');
        this.cloudSyncNotice.set(null);
      }
    });
  }

  hydrateFromStorage(): void {
    if (this.hydrated || !isPlatformBrowser(this.platformId)) {
      return;
    }
    this.hydrated = true;

    const uid = this.authService.uid();
    this.loadLocalStateForAccount(uid);

    try {
      const rawGoogle = localStorage.getItem(GOOGLE_CONNECTED_KEY);
      if (rawGoogle === 'true' && uid) {
        this.googleConnected.set(true);
      }
    } catch {
      // Ignore storage errors
    }
  }

  loadHolidays(countryCode: string, year: number): Observable<CalendarHoliday[]> {
    const code = countryCode.trim().toUpperCase() || 'IN';
    const cacheKey = `${code}|${year}`;
    const cached = this.holidayCache.get(cacheKey);

    if (cached) {
      this.applyHolidays(cached, code, year);
      return of(cached);
    }

    this.holidaysLoading.set(true);
    this.holidaysStatus.set(`Loading ${code} holidays for ${year}...`);

    return this.http
      .get<CalendarificResponseApi>(API_ENDPOINTS.calendar.holidays, {
        params: buildCalendarHolidaysParams(code, year, 'national'),
      })
      .pipe(
        map((res) => this.mapHolidays(res?.response?.holidays ?? [], code)),
        tap((holidays) => {
          this.holidayCache.set(cacheKey, holidays);
          this.holidaysLoading.set(false);
          this.applyHolidays(holidays, code, year);
        }),
        catchError(() => {
          this.holidaysLoading.set(false);
          this.holidaysStatus.set(`Unable to load ${code} holidays right now.`);
          return of([]);
        }),
      );
  }

  getEntriesForDate(dateStr: string): CalendarEntry[] {
    return this.entriesByDate()[dateStr] ?? [];
  }

  getHolidaysForDate(dateStr: string): CalendarHoliday[] {
    return this.holidaysByDate()[dateStr] ?? [];
  }

  getHighlightForDate(dateStr: string): string | null {
    const custom = this.dateHighlights()[dateStr];
    if (custom) return custom;
    if ((this.holidaysByDate()[dateStr] ?? []).length > 0) {
      return HOLIDAY_HIGHLIGHT_HEX;
    }
    return null;
  }

  addEntry(input: {
    type: CalendarEntry['type'];
    date: string;
    time: string;
    title: string;
    details: string;
  }): CalendarEntry {
    const entry: CalendarEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: input.type,
      date: input.date,
      time: input.time,
      title: input.title.trim(),
      details: input.details.trim(),
    };

    this.entriesByDate.update((current) => {
      const next = { ...current };
      const list = next[entry.date] ? [...next[entry.date]] : [];
      list.push(entry);
      next[entry.date] = list;
      return next;
    });

    this.persistEntries();
    void this.pushCalendarToFirestore();
    return entry;
  }

  updateEntry(
    originalDate: string,
    entryId: string,
    input: {
      type: CalendarEntry['type'];
      date: string;
      time: string;
      title: string;
      details: string;
    },
  ): CalendarEntry {
    const updated: CalendarEntry = {
      id: entryId,
      type: input.type,
      date: input.date,
      time: input.time,
      title: input.title.trim(),
      details: input.details.trim(),
    };

    this.entriesByDate.update((current) => {
      const next = { ...current };
      const oldList = (next[originalDate] ?? []).filter((item) => item.id !== entryId);
      if (oldList.length > 0) {
        next[originalDate] = oldList;
      } else {
        delete next[originalDate];
      }

      const targetList = next[updated.date] ? [...next[updated.date]] : [];
      targetList.push(updated);
      next[updated.date] = targetList;
      return next;
    });

    this.persistEntries();
    void this.pushCalendarToFirestore();
    return updated;
  }

  deleteEntry(dateStr: string, entryId: string): void {
    this.entriesByDate.update((current) => {
      const next = { ...current };
      const filtered = (next[dateStr] ?? []).filter((item) => item.id !== entryId);
      if (filtered.length > 0) {
        next[dateStr] = filtered;
      } else {
        delete next[dateStr];
      }
      return next;
    });
    this.persistEntries();
    void this.pushCalendarToFirestore();
  }

  setDateHighlight(dateStr: string, hexColor: string | null): void {
    this.dateHighlights.update((current) => {
      const next = { ...current };
      if (hexColor) {
        next[dateStr] = hexColor;
      } else {
        delete next[dateStr];
      }
      return next;
    });
    this.persistHighlights();
    void this.pushCalendarToFirestore();
  }

  setGoogleConnected(connected: boolean): void {
    this.googleConnected.set(connected);
    if (isPlatformBrowser(this.platformId)) {
      try {
        localStorage.setItem(GOOGLE_CONNECTED_KEY, String(connected));
      } catch {
        // Ignore storage errors
      }
    }
  }

  getContrastTextColor(hex: string | null): string {
    if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) {
      return '#0F2942';
    }
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return lum < 0.5 ? '#FFFFFF' : '#0F2942';
  }

  private storageKey(prefix: string, uid: string | null): string {
    return uid ? `${prefix}_${uid}` : prefix;
  }

  private loadLocalStateForAccount(uid: string | null): void {
    if (!isPlatformBrowser(this.platformId)) return;

    try {
      const rawEntries = localStorage.getItem(this.storageKey(ENTRIES_STORAGE_PREFIX, uid));
      if (rawEntries) {
        const parsed = JSON.parse(rawEntries) as Record<string, CalendarEntry[]>;
        if (parsed && typeof parsed === 'object') {
          this.entriesByDate.set(parsed);
        } else {
          this.entriesByDate.set(cloneSeededEntries());
        }
      } else {
        this.entriesByDate.set(cloneSeededEntries());
      }

      const rawHighlights = localStorage.getItem(this.storageKey(HIGHLIGHTS_STORAGE_PREFIX, uid));
      if (rawHighlights) {
        const parsed = JSON.parse(rawHighlights) as Record<string, string>;
        if (parsed && typeof parsed === 'object') {
          this.dateHighlights.set(parsed);
        } else {
          this.dateHighlights.set({ ...SEEDED_HIGHLIGHTS });
        }
      } else {
        this.dateHighlights.set({ ...SEEDED_HIGHLIGHTS });
      }
    } catch {
      this.entriesByDate.set(cloneSeededEntries());
      this.dateHighlights.set({ ...SEEDED_HIGHLIGHTS });
    }
  }

  private async syncFromCloud(uid: string): Promise<void> {
    const accountLabel =
      this.authService.user()?.email || this.authService.displayName() || 'Google account';
    this.cloudSyncStatus.set('syncing');
    this.cloudSyncNotice.set(`Syncing with ${accountLabel}...`);

    // 1. Try single Google Drive file ("My Drive / Antigravity Weather / antigravity-data.json")
    let syncedFromDrive = false;
    if (this.authService.driveAccessToken()) {
      const driveData = await this.googleDriveService.readAppData();
      const cal = driveData?.calendar;
      if (cal) {
        if (cal.entriesByDate && typeof cal.entriesByDate === 'object') {
          this.entriesByDate.set(cal.entriesByDate);
          this.persistEntries();
        }
        if (cal.dateHighlights && typeof cal.dateHighlights === 'object') {
          this.dateHighlights.set(cal.dateHighlights);
          this.persistHighlights();
        }
        syncedFromDrive = true;
      }
    }

    // 2. Also sync with Cloud Firestore (fallback / backup)
    try {
      const [db, { doc, getDoc, setDoc }] = await Promise.all([
        this.firebaseService.getFirestore(),
        import('firebase/firestore'),
      ]);
      if (db) {
        const ref = doc(db, 'users', uid, 'app_data', 'calendar');
        const snap = await getDoc(ref);
        if (snap.exists() && !syncedFromDrive) {
          const data = snap.data() as {
            entriesByDate?: Record<string, CalendarEntry[]>;
            dateHighlights?: Record<string, string>;
          };
          if (data.entriesByDate && typeof data.entriesByDate === 'object') {
            this.entriesByDate.set(data.entriesByDate);
            this.persistEntries();
          }
          if (data.dateHighlights && typeof data.dateHighlights === 'object') {
            this.dateHighlights.set(data.dateHighlights);
            this.persistHighlights();
          }
        } else {
          await setDoc(
            ref,
            {
              accountEmail: this.authService.user()?.email ?? null,
              entriesByDate: this.entriesByDate(),
              dateHighlights: this.dateHighlights(),
              updatedAt: new Date().toISOString(),
            },
            { merge: true },
          );
        }
      }
    } catch {
      // Firestore optional if Google Drive succeeded
    }

    // 3. Patch calendar section into the single antigravity-data.json file if not present yet
    let driveSaved = syncedFromDrive;
    if (this.authService.driveAccessToken() && !syncedFromDrive) {
      driveSaved = await this.googleDriveService.saveSection({
        calendar: {
          entriesByDate: this.entriesByDate(),
          dateHighlights: this.dateHighlights(),
        },
      });
    }

    if (driveSaved) {
      this.cloudSyncStatus.set('synced');
      this.cloudSyncNotice.set(`Saved in Google Drive / Antigravity Weather / antigravity-data.json (${accountLabel})`);
    } else if (this.googleDriveService.driveNotice()) {
      this.cloudSyncStatus.set('error');
      this.cloudSyncNotice.set(this.googleDriveService.driveNotice());
    } else {
      this.cloudSyncStatus.set('synced');
      this.cloudSyncNotice.set(`Synced to ${accountLabel}`);
    }
  }

  private async pushCalendarToFirestore(): Promise<void> {
    const uid = this.authService.uid();
    if (!uid || !isPlatformBrowser(this.platformId)) return;

    const accountLabel =
      this.authService.user()?.email || this.authService.displayName() || 'Google account';
    const calendarSection = {
      entriesByDate: this.entriesByDate(),
      dateHighlights: this.dateHighlights(),
    };
    const payload = {
      accountEmail: this.authService.user()?.email ?? null,
      ...calendarSection,
      updatedAt: new Date().toISOString(),
    };

    const drivePromise = this.authService.driveAccessToken()
      ? this.googleDriveService.saveSection({ calendar: calendarSection })
      : Promise.resolve(false);

    const firestorePromise = (async () => {
      try {
        const [db, { doc, setDoc }] = await Promise.all([
          this.firebaseService.getFirestore(),
          import('firebase/firestore'),
        ]);
        if (!db) return false;
        const ref = doc(db, 'users', uid, 'app_data', 'calendar');
        await setDoc(ref, payload, { merge: true });
        return true;
      } catch {
        return false;
      }
    })();

    const [driveOk, firestoreOk] = await Promise.all([drivePromise, firestorePromise]);

    if (driveOk) {
      this.cloudSyncStatus.set('synced');
      this.cloudSyncNotice.set(`Saved in Google Drive / Antigravity Weather / antigravity-data.json (${accountLabel})`);
    } else if (firestoreOk) {
      this.cloudSyncStatus.set('synced');
      this.cloudSyncNotice.set(
        this.googleDriveService.driveNotice() || `Synced to ${accountLabel}`,
      );
    } else {
      this.cloudSyncStatus.set('error');
      this.cloudSyncNotice.set(
        this.googleDriveService.driveNotice() || 'Saved locally (cloud sync pending).',
      );
    }
  }

  private mapHolidays(items: CalendarificHolidayApi[], countryCode: string): CalendarHoliday[] {
    const seen = new Set<string>();
    const result: CalendarHoliday[] = [];

    for (const item of items) {
      const dateStr = this.normalizeHolidayDate(item);
      const name = item.name?.trim();
      if (!dateStr || !name) continue;

      const locations = item.locations?.trim();
      const types = (item.type ?? []).map((t) => t.toLowerCase());
      const isNational = types.some((t) => t.includes('national'));
      const isCountrywide = !locations || locations.toLowerCase() === 'all';
      if (!isNational && !isCountrywide) continue;

      const dedupeKey = `${dateStr}|${name.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      result.push({
        id: `holiday-${countryCode}-${dateStr}-${result.length}`,
        date: dateStr,
        name,
        description:
          item.description?.trim() || `${item.primary_type || 'Holiday'} observed in ${countryCode}.`,
        primaryType: item.primary_type?.trim() || item.type?.[0] || 'National holiday',
        countryCode,
      });
    }

    return result;
  }

  private normalizeHolidayDate(item: CalendarificHolidayApi): string {
    const iso = item.date?.iso?.trim() ?? '';
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
    if (match) {
      return match[1];
    }
    const dt = item.date?.datetime;
    if (dt?.year && dt?.month && dt?.day) {
      return `${dt.year}-${String(dt.month).padStart(2, '0')}-${String(dt.day).padStart(2, '0')}`;
    }
    return '';
  }

  private applyHolidays(holidays: CalendarHoliday[], code: string, year: number): void {
    const grouped: Record<string, CalendarHoliday[]> = {};
    for (const holiday of holidays) {
      if (!grouped[holiday.date]) {
        grouped[holiday.date] = [];
      }
      grouped[holiday.date].push(holiday);
    }
    this.holidaysByDate.set(grouped);
    this.holidaysStatus.set(
      holidays.length > 0
        ? `${holidays.length} holidays loaded (${code} · ${year})`
        : `No holidays returned (${code} · ${year})`,
    );
  }

  private persistEntries(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const key = this.storageKey(ENTRIES_STORAGE_PREFIX, this.authService.uid());
      localStorage.setItem(key, JSON.stringify(this.entriesByDate()));
    } catch {
      // Ignore storage errors
    }
  }

  private persistHighlights(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const key = this.storageKey(HIGHLIGHTS_STORAGE_PREFIX, this.authService.uid());
      localStorage.setItem(key, JSON.stringify(this.dateHighlights()));
    } catch {
      // Ignore storage errors
    }
  }
}
