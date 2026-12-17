import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, effect, inject, signal } from '@angular/core';
import { DailyDiaryEntry, DiaryMood } from '../models/diary.model';
import { AuthService } from './auth.service';
import { FirebaseService } from './firebase.service';
import { GoogleDriveService } from './google-drive.service';

const DIARY_STORAGE_PREFIX = 'antigravity_daily_diary_v1';

@Injectable({
  providedIn: 'root',
})
export class DiaryService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly authService = inject(AuthService);
  private readonly firebaseService = inject(FirebaseService);
  private readonly googleDriveService = inject(GoogleDriveService);

  readonly entriesByDate = signal<Record<string, DailyDiaryEntry>>({});
  readonly cloudSyncStatus = signal<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  readonly cloudSyncNotice = signal<string | null>(null);

  readonly allEntriesSorted = computed<DailyDiaryEntry[]>(() =>
    Object.values(this.entriesByDate()).sort((a, b) => b.date.localeCompare(a.date)),
  );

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
        this.loadLocalForAccount(uid);
        void this.syncFromCloud(uid);
      } else if (!uid && this.lastSyncedUid !== null) {
        this.lastSyncedUid = null;
        this.lastSyncedToken = null;
        this.loadLocalForAccount(null);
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
    this.loadLocalForAccount(this.authService.uid());
  }

  getEntryForDate(dateStr: string): DailyDiaryEntry | null {
    return this.entriesByDate()[dateStr] ?? null;
  }

  saveEntry(input: {
    date: string;
    title: string;
    content: string;
    mood: DiaryMood;
  }): DailyDiaryEntry {
    const entry: DailyDiaryEntry = {
      date: input.date,
      title: input.title.trim() || 'Daily Reflection',
      content: input.content.trim(),
      mood: input.mood,
      updatedAt: new Date().toISOString(),
    };

    this.entriesByDate.update((current) => ({
      ...current,
      [entry.date]: entry,
    }));

    this.persist();
    void this.pushToCloud();
    return entry;
  }

  deleteEntry(dateStr: string): void {
    this.entriesByDate.update((current) => {
      const next = { ...current };
      delete next[dateStr];
      return next;
    });
    this.persist();
    void this.pushToCloud();
  }

  private storageKey(uid: string | null): string {
    return uid ? `${DIARY_STORAGE_PREFIX}_${uid}` : DIARY_STORAGE_PREFIX;
  }

  private loadLocalForAccount(uid: string | null): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const raw = localStorage.getItem(this.storageKey(uid));
      if (!raw) {
        this.entriesByDate.set({});
        return;
      }
      const parsed = JSON.parse(raw) as Record<string, DailyDiaryEntry>;
      this.entriesByDate.set(parsed && typeof parsed === 'object' ? parsed : {});
    } catch {
      this.entriesByDate.set({});
    }
  }

  private async syncFromCloud(uid: string): Promise<void> {
    const accountLabel =
      this.authService.user()?.email || this.authService.displayName() || 'Google account';
    this.cloudSyncStatus.set('syncing');
    this.cloudSyncNotice.set(`Syncing diary with ${accountLabel}...`);

    let syncedFromDrive = false;
    if (this.authService.driveAccessToken()) {
      const driveData = await this.googleDriveService.readAppData();
      const diaryEntries = driveData?.diary?.entriesByDate;
      if (diaryEntries && typeof diaryEntries === 'object') {
        this.entriesByDate.set(diaryEntries);
        this.persist();
        syncedFromDrive = true;
      }
    }

    try {
      const [db, { doc, getDoc, setDoc }] = await Promise.all([
        this.firebaseService.getFirestore(),
        import('firebase/firestore'),
      ]);
      if (db) {
        const ref = doc(db, 'users', uid, 'app_data', 'diary');
        const snap = await getDoc(ref);
        if (snap.exists() && !syncedFromDrive) {
          const data = snap.data() as { entriesByDate?: Record<string, DailyDiaryEntry> };
          if (data.entriesByDate && typeof data.entriesByDate === 'object') {
            this.entriesByDate.set(data.entriesByDate);
            this.persist();
          }
        } else if (Object.keys(this.entriesByDate()).length > 0) {
          await setDoc(
            ref,
            {
              accountEmail: this.authService.user()?.email ?? null,
              entriesByDate: this.entriesByDate(),
              updatedAt: new Date().toISOString(),
            },
            { merge: true },
          );
        }
      }
    } catch {
      // Firestore optional if Google Drive succeeded
    }

    let driveSaved = syncedFromDrive;
    if (this.authService.driveAccessToken() && !syncedFromDrive) {
      driveSaved = await this.googleDriveService.saveSection({
        diary: { entriesByDate: this.entriesByDate() },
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

  private async pushToCloud(): Promise<void> {
    const uid = this.authService.uid();
    if (!uid || !isPlatformBrowser(this.platformId)) return;

    const accountLabel =
      this.authService.user()?.email || this.authService.displayName() || 'Google account';
    const diarySection = { entriesByDate: this.entriesByDate() };
    const payload = {
      accountEmail: this.authService.user()?.email ?? null,
      ...diarySection,
      updatedAt: new Date().toISOString(),
    };

    const drivePromise = this.authService.driveAccessToken()
      ? this.googleDriveService.saveSection({ diary: diarySection })
      : Promise.resolve(false);

    const firestorePromise = (async () => {
      try {
        const [db, { doc, setDoc }] = await Promise.all([
          this.firebaseService.getFirestore(),
          import('firebase/firestore'),
        ]);
        if (!db) return false;
        const ref = doc(db, 'users', uid, 'app_data', 'diary');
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

  private persist(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.setItem(
        this.storageKey(this.authService.uid()),
        JSON.stringify(this.entriesByDate()),
      );
    } catch {
      // Ignore storage write errors
    }
  }
}
