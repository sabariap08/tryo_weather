import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { CalendarEntry } from '../models/calendar.model';
import { DailyDiaryEntry } from '../models/diary.model';
import { AuthService } from './auth.service';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const APP_FOLDER_NAME = 'Antigravity Weather';
export const DRIVE_DATA_FILENAME = 'antigravity-data.json';
const LEGACY_FILENAMES = ['daily-diary.json', 'calendar-data.json'] as const;

export interface DriveAppData {
  accountEmail: string | null;
  updatedAt: string;
  calendar?: {
    entriesByDate: Record<string, CalendarEntry[]>;
    dateHighlights: Record<string, string>;
  };
  diary?: {
    entriesByDate: Record<string, DailyDiaryEntry>;
  };
}

interface DriveFileMeta {
  id: string;
  name: string;
  webViewLink?: string;
}

interface DriveFileListResponse {
  files?: DriveFileMeta[];
}

@Injectable({
  providedIn: 'root',
})
export class GoogleDriveService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly authService = inject(AuthService);

  readonly folderId = signal<string | null>(null);
  readonly folderUrl = signal<string | null>(null);
  readonly dataFileId = signal<string | null>(null);
  readonly dataFileUrl = signal<string | null>(null);
  readonly driveStatus = signal<'idle' | 'syncing' | 'synced' | 'needs-reauth' | 'error'>('idle');
  readonly driveNotice = signal<string | null>(null);

  private opQueue: Promise<unknown> = Promise.resolve();
  private cachedAppData: DriveAppData | null = null;
  private legacyCleaned = false;

  resetSession(): void {
    this.folderId.set(null);
    this.folderUrl.set(null);
    this.dataFileId.set(null);
    this.dataFileUrl.set(null);
    this.driveStatus.set('idle');
    this.driveNotice.set(null);
    this.cachedAppData = null;
    this.legacyCleaned = false;
  }

  /**
   * Reads the single `antigravity-data.json` file from `My Drive / Antigravity Weather`.
   * Automatically migrates and cleans up any duplicate/legacy files created earlier.
   */
  readAppData(): Promise<DriveAppData | null> {
    return this.enqueue(async () => {
      if (!isPlatformBrowser(this.platformId)) return null;
      const token = this.authService.driveAccessToken();
      if (!token) {
        if (this.authService.isAuthenticated()) {
          this.driveStatus.set('needs-reauth');
          this.driveNotice.set('Reconnect Google to grant Drive folder access.');
        }
        return null;
      }

      this.driveStatus.set('syncing');
      try {
        const parentId = await this.ensureAppFolderLocked(token);
        if (!parentId) return null;

        const existing = await this.findOrDeduplicateDataFileLocked(token, parentId);
        let data: DriveAppData | null = null;

        if (existing) {
          this.dataFileId.set(existing.id);
          this.dataFileUrl.set(
            existing.webViewLink || `https://drive.google.com/file/d/${existing.id}/view`,
          );
          data = await this.downloadJsonLocked<DriveAppData>(token, existing.id);
        }

        if (!this.legacyCleaned) {
          const migrated = await this.migrateAndCleanupLegacyFilesLocked(token, parentId);
          if (migrated) {
            data = {
              accountEmail: this.authService.user()?.email ?? data?.accountEmail ?? null,
              updatedAt: new Date().toISOString(),
              calendar: data?.calendar ?? migrated.calendar,
              diary: data?.diary ?? migrated.diary,
            };
          }
          this.legacyCleaned = true;
        }

        if (data) {
          this.cachedAppData = data;
        }
        this.driveStatus.set('synced');
        this.driveNotice.set(`Synced with Google Drive / ${APP_FOLDER_NAME} / ${DRIVE_DATA_FILENAME}`);
        return data;
      } catch {
        this.driveStatus.set('error');
        this.driveNotice.set('Unable to read from Google Drive right now.');
        return null;
      }
    });
  }

  /**
   * Patches a section (`calendar` or `diary`) inside the single `antigravity-data.json` file.
   * Always updates the existing file via PATCH rather than creating a new file.
   */
  saveSection(patch: {
    calendar?: DriveAppData['calendar'];
    diary?: DriveAppData['diary'];
  }): Promise<boolean> {
    return this.enqueue(async () => {
      if (!isPlatformBrowser(this.platformId)) return false;
      const token = this.authService.driveAccessToken();
      if (!token) {
        if (this.authService.isAuthenticated()) {
          this.driveStatus.set('needs-reauth');
          this.driveNotice.set('Reconnect Google to save changes to Google Drive.');
        }
        return false;
      }

      this.driveStatus.set('syncing');
      try {
        const parentId = await this.ensureAppFolderLocked(token);
        if (!parentId) return false;

        let fileId = this.dataFileId();
        if (!fileId) {
          const existing = await this.findOrDeduplicateDataFileLocked(token, parentId);
          if (existing) {
            fileId = existing.id;
            this.dataFileId.set(existing.id);
            this.dataFileUrl.set(
              existing.webViewLink || `https://drive.google.com/file/d/${existing.id}/view`,
            );
            if (!this.cachedAppData) {
              this.cachedAppData = await this.downloadJsonLocked<DriveAppData>(token, existing.id);
            }
          }
        }

        const mergedPayload: DriveAppData = {
          accountEmail: this.authService.user()?.email ?? this.cachedAppData?.accountEmail ?? null,
          updatedAt: new Date().toISOString(),
          calendar: patch.calendar ?? this.cachedAppData?.calendar,
          diary: patch.diary ?? this.cachedAppData?.diary,
        };

        const saved = await this.uploadSingleFileLocked(token, parentId, fileId, mergedPayload);
        if (!saved) return false;

        this.cachedAppData = mergedPayload;

        if (!this.legacyCleaned) {
          await this.migrateAndCleanupLegacyFilesLocked(token, parentId);
          this.legacyCleaned = true;
        }

        this.driveStatus.set('synced');
        this.driveNotice.set(
          `Saved in Google Drive / ${APP_FOLDER_NAME} / ${DRIVE_DATA_FILENAME}`,
        );
        return true;
      } catch {
        this.driveStatus.set('error');
        this.driveNotice.set('Unable to write to Google Drive right now.');
        return false;
      }
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(task, task);
    this.opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async ensureAppFolderLocked(token: string): Promise<string | null> {
    if (this.folderId()) {
      return this.folderId();
    }

    const q = `name='${APP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const searchUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(q)}&orderBy=createdTime&spaces=drive&fields=files(id,name,webViewLink)`;
    const searchRes = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!searchRes.ok) {
      await this.handleDriveHttpError(searchRes);
      return null;
    }

    const list = (await searchRes.json()) as DriveFileListResponse;
    const found = list.files?.[0];
    if (found?.id) {
      this.folderId.set(found.id);
      this.folderUrl.set(found.webViewLink || `https://drive.google.com/drive/folders/${found.id}`);
      return found.id;
    }

    const createRes = await fetch(`${DRIVE_FILES_API}?fields=id,name,webViewLink`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: APP_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });

    if (!createRes.ok) {
      await this.handleDriveHttpError(createRes);
      return null;
    }

    const created = (await createRes.json()) as DriveFileMeta;
    this.folderId.set(created.id);
    this.folderUrl.set(
      created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
    );
    return created.id;
  }

  private async findOrDeduplicateDataFileLocked(
    token: string,
    parentId: string,
  ): Promise<DriveFileMeta | null> {
    const q = `name='${DRIVE_DATA_FILENAME}' and '${parentId}' in parents and trashed=false`;
    const url = `${DRIVE_FILES_API}?q=${encodeURIComponent(q)}&orderBy=createdTime&spaces=drive&fields=files(id,name,webViewLink)`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) {
      await this.handleDriveHttpError(res);
      return null;
    }

    const data = (await res.json()) as DriveFileListResponse;
    const files = data.files ?? [];
    if (files.length === 0) return null;

    const primary = files[0];
    // Trash any extra duplicate files if more than one existed
    for (const dup of files.slice(1)) {
      await this.trashFileLocked(token, dup.id);
    }
    return primary;
  }

  private async migrateAndCleanupLegacyFilesLocked(
    token: string,
    parentId: string,
  ): Promise<Partial<DriveAppData> | null> {
    let migratedCalendar: DriveAppData['calendar'] | undefined;
    let migratedDiary: DriveAppData['diary'] | undefined;

    for (const legacyName of LEGACY_FILENAMES) {
      const q = `name='${legacyName}' and '${parentId}' in parents and trashed=false`;
      const url = `${DRIVE_FILES_API}?q=${encodeURIComponent(q)}&orderBy=createdTime&spaces=drive&fields=files(id,name)`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) continue;

      const list = (await res.json()) as DriveFileListResponse;
      const files = list.files ?? [];
      for (const file of files) {
        if (legacyName === 'daily-diary.json' && !migratedDiary) {
          const parsed = await this.downloadJsonLocked<{
            entriesByDate?: Record<string, DailyDiaryEntry>;
          }>(token, file.id);
          if (parsed?.entriesByDate) {
            migratedDiary = { entriesByDate: parsed.entriesByDate };
          }
        }
        if (legacyName === 'calendar-data.json' && !migratedCalendar) {
          const parsed = await this.downloadJsonLocked<{
            entriesByDate?: Record<string, CalendarEntry[]>;
            dateHighlights?: Record<string, string>;
          }>(token, file.id);
          if (parsed?.entriesByDate || parsed?.dateHighlights) {
            migratedCalendar = {
              entriesByDate: parsed.entriesByDate ?? {},
              dateHighlights: parsed.dateHighlights ?? {},
            };
          }
        }
        await this.trashFileLocked(token, file.id);
      }
    }

    if (!migratedCalendar && !migratedDiary) {
      return null;
    }
    return { calendar: migratedCalendar, diary: migratedDiary };
  }

  private async downloadJsonLocked<T>(token: string, fileId: string): Promise<T | null> {
    const res = await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      await this.handleDriveHttpError(res);
      return null;
    }
    return (await res.json()) as T;
  }

  private async uploadSingleFileLocked(
    token: string,
    parentId: string,
    existingFileId: string | null,
    payload: DriveAppData,
  ): Promise<boolean> {
    const metadata = existingFileId
      ? { name: DRIVE_DATA_FILENAME, mimeType: 'application/json' }
      : { name: DRIVE_DATA_FILENAME, mimeType: 'application/json', parents: [parentId] };

    const boundary = `antigravity_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const prettyJson = JSON.stringify(payload, null, 2);
    const multipartBody = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      prettyJson,
      `--${boundary}--`,
    ].join('\r\n');

    const uploadUrl = existingFileId
      ? `${DRIVE_UPLOAD_API}/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,webViewLink`
      : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,webViewLink`;

    const res = await fetch(uploadUrl, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });

    if (!res.ok) {
      await this.handleDriveHttpError(res);
      return false;
    }

    const savedMeta = (await res.json()) as DriveFileMeta;
    if (savedMeta.id) {
      this.dataFileId.set(savedMeta.id);
      this.dataFileUrl.set(
        savedMeta.webViewLink || `https://drive.google.com/file/d/${savedMeta.id}/view`,
      );
    }
    return true;
  }

  private async trashFileLocked(token: string, fileId: string): Promise<void> {
    try {
      await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ trashed: true }),
      });
    } catch {
      // Best-effort cleanup
    }
  }

  private async handleDriveHttpError(res: Response): Promise<void> {
    if (res.status === 401) {
      this.authService.clearDriveToken();
      this.driveStatus.set('needs-reauth');
      this.driveNotice.set('Google Drive token expired — reconnect Google to sync Drive.');
      return;
    }

    let message = '';
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      message = body?.error?.message ?? '';
    } catch {
      // Ignore parse failure
    }

    if (res.status === 403 && message.toLowerCase().includes('drive api')) {
      this.driveStatus.set('error');
      this.driveNotice.set(
        'Enable Google Drive API in Google Cloud Console (project rightknow) to save files in My Drive.',
      );
      return;
    }

    this.driveStatus.set('error');
    this.driveNotice.set(message || `Google Drive error (${res.status}).`);
  }
}
