import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  PLATFORM_ID,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MONTH_NAMES, SHORT_MONTH_NAMES } from '../../models/calendar.model';
import { DIARY_MOODS, DailyDiaryEntry, DiaryMood } from '../../models/diary.model';
import { AuthService } from '../../services/auth.service';
import { DiaryService } from '../../services/diary.service';
import { GoogleDriveService } from '../../services/google-drive.service';

interface DiaryCalendarCell {
  key: string;
  dayNum: number | null;
  dateStr: string | null;
  isToday: boolean;
  isSelected: boolean;
  hasEntry: boolean;
}

@Component({
  selector: 'app-daily-diary-modal',
  templateUrl: './daily-diary-modal.html',
  styleUrl: './daily-diary-modal.scss',
})
export class DailyDiaryModalComponent {
  private readonly diaryService = inject(DiaryService);
  private readonly authService = inject(AuthService);
  private readonly googleDriveService = inject(GoogleDriveService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly open = input(false);
  readonly closed = output<void>();

  protected readonly moods = DIARY_MOODS;
  protected readonly todayStr = signal(this.toIso(new Date()));
  protected readonly selectedDate = signal(this.toIso(new Date()));
  protected readonly calendarMonth = signal(new Date().getMonth());
  protected readonly calendarYear = signal(new Date().getFullYear());

  protected readonly draftTitle = signal('');
  protected readonly draftContent = signal('');
  protected readonly draftMood = signal<DiaryMood>('Calm');
  protected readonly statusMessage = signal<string | null>(null);

  protected readonly pastDiaries = this.diaryService.allEntriesSorted;
  protected readonly cloudSyncNotice = this.diaryService.cloudSyncNotice;
  protected readonly isAuthenticated = this.authService.isAuthenticated;
  protected readonly driveFolderUrl = this.googleDriveService.folderUrl;
  protected readonly driveStatus = this.googleDriveService.driveStatus;

  protected readonly monthTitle = computed(
    () => `${MONTH_NAMES[this.calendarMonth()]} ${this.calendarYear()}`,
  );

  protected readonly selectedDateLabel = computed(() => this.formatReadableDate(this.selectedDate()));

  protected readonly isSelectedToday = computed(() => this.selectedDate() === this.todayStr());

  protected readonly hasExistingForSelected = computed(
    () => !!this.diaryService.entriesByDate()[this.selectedDate()],
  );

  protected readonly calendarCells = computed<DiaryCalendarCell[]>(() => {
    const year = this.calendarYear();
    const month = this.calendarMonth();
    const selected = this.selectedDate();
    const today = this.todayStr();
    const entries = this.diaryService.entriesByDate();

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;

    const cells: DiaryCalendarCell[] = [];
    for (let i = 0; i < totalCells; i++) {
      const dayNum = i - firstDay + 1;
      if (dayNum < 1 || dayNum > daysInMonth) {
        cells.push({
          key: `empty-${i}`,
          dayNum: null,
          dateStr: null,
          isToday: false,
          isSelected: false,
          hasEntry: false,
        });
        continue;
      }

      const dateStr = `${year}-${this.pad(month + 1)}-${this.pad(dayNum)}`;
      cells.push({
        key: dateStr,
        dayNum,
        dateStr,
        isToday: dateStr === today,
        isSelected: dateStr === selected,
        hasEntry: !!entries[dateStr],
      });
    }
    return cells;
  });

  constructor() {
    afterNextRender(() => {
      if (!isPlatformBrowser(this.platformId)) return;
      this.diaryService.hydrateFromStorage();
      const nowIso = this.toIso(new Date());
      this.todayStr.set(nowIso);
    });

    effect(() => {
      if (this.open()) {
        this.diaryService.hydrateFromStorage();
        const now = new Date();
        const nowIso = this.toIso(now);
        this.todayStr.set(nowIso);
        this.selectDate(nowIso);
      }
    });
  }

  protected prevMonth(): void {
    if (this.calendarMonth() > 0) {
      this.calendarMonth.update((m) => m - 1);
    } else {
      this.calendarMonth.set(11);
      this.calendarYear.update((y) => y - 1);
    }
  }

  protected nextMonth(): void {
    if (this.calendarMonth() < 11) {
      this.calendarMonth.update((m) => m + 1);
    } else {
      this.calendarMonth.set(0);
      this.calendarYear.update((y) => y + 1);
    }
  }

  protected jumpToToday(): void {
    const now = new Date();
    this.calendarMonth.set(now.getMonth());
    this.calendarYear.set(now.getFullYear());
    this.selectDate(this.toIso(now));
  }

  protected selectDate(dateStr: string): void {
    this.selectedDate.set(dateStr);
    const [y, m] = dateStr.split('-').map(Number);
    if (y && m) {
      this.calendarYear.set(y);
      this.calendarMonth.set(m - 1);
    }

    const existing = this.diaryService.getEntryForDate(dateStr);
    if (existing) {
      this.draftTitle.set(existing.title);
      this.draftContent.set(existing.content);
      this.draftMood.set(existing.mood);
    } else {
      this.draftTitle.set('');
      this.draftContent.set('');
      this.draftMood.set('Calm');
    }
    this.statusMessage.set(null);
  }

  protected saveDiary(): void {
    const content = this.draftContent().trim();
    if (!content) {
      this.statusMessage.set('Write a few lines before saving your diary entry.');
      return;
    }

    const saved = this.diaryService.saveEntry({
      date: this.selectedDate(),
      title: this.draftTitle(),
      content,
      mood: this.draftMood(),
    });
    this.draftTitle.set(saved.title);
    this.statusMessage.set(`Saved diary for ${this.formatShortDate(saved.date)}.`);
  }

  protected deleteDiary(dateStr: string): void {
    this.diaryService.deleteEntry(dateStr);
    if (dateStr === this.selectedDate()) {
      this.draftTitle.set('');
      this.draftContent.set('');
      this.draftMood.set('Calm');
    }
    this.statusMessage.set(`Removed diary entry for ${this.formatShortDate(dateStr)}.`);
  }

  protected reviewPastEntry(entry: DailyDiaryEntry): void {
    this.selectDate(entry.date);
  }

  protected formatShortDate(dateStr: string): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    return `${SHORT_MONTH_NAMES[m - 1]} ${d}, ${y}`;
  }

  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.closed.emit();
    }
  }

  protected async reconnectDrive(): Promise<void> {
    await this.authService.signInWithGoogle();
  }

  private formatReadableDate(dateStr: string): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    const dt = new Date(y, m - 1, d);
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(dt);
  }

  private toIso(d: Date): string {
    return `${d.getFullYear()}-${this.pad(d.getMonth() + 1)}-${this.pad(d.getDate())}`;
  }

  private pad(n: number): string {
    return String(n).padStart(2, '0');
  }
}
