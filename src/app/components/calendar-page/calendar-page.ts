import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  DestroyRef,
  HostListener,
  PLATFORM_ID,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  CALENDAR_COUNTRIES,
  CalendarEntry,
  CalendarEntryType,
  CalendarHoliday,
  ENTRY_TYPE_META,
  HIGHLIGHT_SWATCHES,
  MONTH_NAMES,
  SELECTABLE_ENTRY_TYPES,
  SHORT_MONTH_NAMES,
} from '../../models/calendar.model';
import { AuthService, GoogleUser } from '../../services/auth.service';
import { CalendarService } from '../../services/calendar.service';
import { GoogleDriveService } from '../../services/google-drive.service';
import { WeatherService } from '../../services/weather.service';
import { GoogleConnectModalComponent } from '../google-connect-modal/google-connect-modal';

const HOLIDAY_BG_HEX = '#FFE4E6';

interface MiniCalendarCell {
  key: string;
  dayNum: number | null;
  dateStr: string | null;
  isToday: boolean;
  isSelected: boolean;
  highlightHex: string | null;
  textColor: string | null;
  dots: string[];
}

interface MonthCardModel {
  monthIndex: number;
  title: string;
  cells: MiniCalendarCell[];
}

interface SingleMonthCell {
  key: string;
  dayNum: number | null;
  dateStr: string | null;
  isToday: boolean;
  isSelected: boolean;
  highlightHex: string | null;
  textColor: string | null;
  holidays: CalendarHoliday[];
  items: Array<{ entry: CalendarEntry; label: string; badgeClass: string; dotClass: string }>;
  extraCount: number;
}

interface SavedSummary {
  type: CalendarEntryType;
  typeLabel: string;
  badgeClass: string;
  formattedDateTime: string;
  title: string;
  details: string;
}

@Component({
  selector: 'app-calendar-page',
  imports: [GoogleConnectModalComponent],
  templateUrl: './calendar-page.html',
  styleUrl: './calendar-page.scss',
})
export class CalendarPageComponent {
  private readonly router = inject(Router);
  private readonly calendarService = inject(CalendarService);
  private readonly weatherService = inject(WeatherService);
  private readonly authService = inject(AuthService);
  private readonly googleDriveService = inject(GoogleDriveService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  protected readonly monthNames = MONTH_NAMES;
  protected readonly entryTypeMeta = ENTRY_TYPE_META;
  protected readonly selectableEntryTypes = SELECTABLE_ENTRY_TYPES;
  protected readonly highlightSwatches = HIGHLIGHT_SWATCHES;
  protected readonly availableYears = [2025, 2026, 2027];
  protected readonly pickerHours = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  protected readonly pickerMinutes = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];

  protected readonly viewMode = signal<'all' | 'month'>('all');
  protected readonly activeMonth = signal<number>(11); // December (0-indexed)
  protected readonly activeYear = signal<number>(2026);
  protected readonly activeCountry = signal<string>(this.weatherService.detectedCountryCode());
  protected readonly todayDateStr = signal<string>('2026-12-16');
  protected readonly selectedDateStr = signal<string | null>(null);
  protected readonly slideDirection = signal<'next' | 'prev' | null>(null);

  protected readonly countryOptions = computed(() => {
    const code = this.activeCountry();
    if (CALENDAR_COUNTRIES.some((c) => c.code === code)) {
      return CALENDAR_COUNTRIES;
    }
    return [{ code, name: code }, ...CALENDAR_COUNTRIES];
  });

  // Modals state
  protected readonly datePopupOpen = signal(false);
  protected readonly entryModalOpen = signal(false);
  protected readonly entryModalMode = signal<'add' | 'edit'>('add');
  protected readonly successModalOpen = signal(false);
  protected readonly googleModalOpen = signal(false);

  // Entry form state
  protected readonly editingTarget = signal<{ dateStr: string; id: string } | null>(null);
  protected readonly formType = signal<CalendarEntryType>('todo');
  protected readonly formDate = signal<string>('2026-12-16');
  protected readonly formTime = signal<string>('09:30');
  protected readonly formTitle = signal<string>('');
  protected readonly formDetails = signal<string>('');
  protected readonly formHighlightColor = signal<string>('#DBEAFE');
  protected readonly formHighlightEnabled = signal<boolean>(true);
  protected readonly formError = signal<string | null>(null);

  // Material Date & Time Picker state
  protected readonly datePickerOpen = signal(false);
  protected readonly timePickerOpen = signal(false);
  protected readonly pickerMonth = signal(11);
  protected readonly pickerYear = signal(2026);

  protected readonly formattedFormDate = computed(() => this.formatShortDate(this.formDate()));

  protected readonly formattedFormTime = computed(() => {
    const [hStr, mStr] = (this.formTime() || '09:30').split(':');
    const h24 = Number(hStr);
    const min = mStr ?? '00';
    if (!Number.isFinite(h24)) return '09:30 AM';
    const meridiem = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${String(h12).padStart(2, '0')}:${min} ${meridiem}`;
  });

  protected readonly selectedHour12 = computed(() => {
    const h24 = Number((this.formTime() || '09:30').split(':')[0]);
    return h24 % 12 === 0 ? 12 : h24 % 12;
  });

  protected readonly selectedMinute = computed(() => (this.formTime() || '09:30').split(':')[1] ?? '30');

  protected readonly selectedMeridiem = computed<'AM' | 'PM'>(() => {
    const h24 = Number((this.formTime() || '09:30').split(':')[0]);
    return h24 >= 12 ? 'PM' : 'AM';
  });

  protected readonly pickerMonthTitle = computed(
    () => `${MONTH_NAMES[this.pickerMonth()]} ${this.pickerYear()}`,
  );

  protected readonly pickerCalendarCells = computed(() => {
    const year = this.pickerYear();
    const month = this.pickerMonth();
    const selected = this.formDate();
    const today = this.todayDateStr();

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;

    const cells: Array<{ key: string; dayNum: number | null; dateStr: string | null; isSelected: boolean; isToday: boolean }> = [];
    for (let i = 0; i < totalCells; i++) {
      const dayNum = i - firstDay + 1;
      if (dayNum < 1 || dayNum > daysInMonth) {
        cells.push({ key: `p-empty-${i}`, dayNum: null, dateStr: null, isSelected: false, isToday: false });
        continue;
      }
      const dateStr = `${year}-${this.pad(month + 1)}-${this.pad(dayNum)}`;
      cells.push({
        key: dateStr,
        dayNum,
        dateStr,
        isSelected: dateStr === selected,
        isToday: dateStr === today,
      });
    }
    return cells;
  });

  // Saved summary state
  protected readonly savedSummary = signal<SavedSummary | null>(null);

  protected readonly googleConnected = computed(
    () => this.authService.isAuthenticated() || this.calendarService.googleConnected(),
  );
  protected readonly googleDisplayName = this.authService.displayName;
  protected readonly holidaysLoading = this.calendarService.holidaysLoading;
  protected readonly holidaysStatus = this.calendarService.holidaysStatus;
  protected readonly cloudSyncNotice = this.calendarService.cloudSyncNotice;
  protected readonly driveFolderUrl = this.googleDriveService.folderUrl;
  protected readonly driveStatus = this.googleDriveService.driveStatus;

  protected readonly activeMonthName = computed(() => MONTH_NAMES[this.activeMonth()]);

  protected readonly selectedDateFormatted = computed(() => {
    const dateStr = this.selectedDateStr();
    return dateStr ? this.formatLongDate(dateStr) : '';
  });

  protected readonly selectedDateHolidays = computed<CalendarHoliday[]>(() => {
    const dateStr = this.selectedDateStr();
    if (!dateStr) return [];
    return this.calendarService.holidaysByDate()[dateStr] ?? [];
  });

  protected readonly selectedDateEntries = computed(() => {
    const dateStr = this.selectedDateStr();
    if (!dateStr) return [];
    return (this.calendarService.entriesByDate()[dateStr] ?? []).map((entry) => ({
      entry,
      meta: ENTRY_TYPE_META[entry.type] ?? ENTRY_TYPE_META.event,
    }));
  });

  protected readonly allMonthsGrid = computed<MonthCardModel[]>(() => {
    const year = this.activeYear();
    const selected = this.selectedDateStr();
    const today = this.todayDateStr();
    const entriesMap = this.calendarService.entriesByDate();
    const holidaysMap = this.calendarService.holidaysByDate();
    const highlightsMap = this.calendarService.dateHighlights();

    const months: MonthCardModel[] = [];
    for (let m = 0; m < 12; m++) {
      const firstDay = new Date(year, m, 1).getDay();
      const daysInMonth = new Date(year, m + 1, 0).getDate();
      const totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;

      const cells: MiniCalendarCell[] = [];
      for (let i = 0; i < totalCells; i++) {
        const dayNum = i - firstDay + 1;
        if (dayNum < 1 || dayNum > daysInMonth) {
          cells.push({
            key: `empty-${m}-${i}`,
            dayNum: null,
            dateStr: null,
            isToday: false,
            isSelected: false,
            highlightHex: null,
            textColor: null,
            dots: [],
          });
          continue;
        }

        const dateStr = `${year}-${this.pad(m + 1)}-${this.pad(dayNum)}`;
        const isSelected = selected === dateStr;
        const isToday = today === dateStr;
        const dayHolidays = holidaysMap[dateStr] ?? [];
        const customHex = highlightsMap[dateStr] ?? null;
        const effectiveHex = customHex ?? (dayHolidays.length > 0 ? HOLIDAY_BG_HEX : null);
        const highlightHex = !isSelected ? effectiveHex : null;
        const textColor = highlightHex
          ? this.calendarService.getContrastTextColor(highlightHex)
          : null;

        const dots: string[] = [];
        if (dayHolidays.length > 0) {
          dots.push('dot-holiday');
        }
        for (const item of entriesMap[dateStr] ?? []) {
          if (dots.length >= 2) break;
          dots.push((ENTRY_TYPE_META[item.type] ?? ENTRY_TYPE_META.event).dotClass);
        }

        cells.push({
          key: dateStr,
          dayNum,
          dateStr,
          isToday,
          isSelected,
          highlightHex,
          textColor,
          dots,
        });
      }

      months.push({
        monthIndex: m,
        title: `${MONTH_NAMES[m]} ${year}`,
        cells,
      });
    }
    return months;
  });

  protected readonly singleMonthCells = computed<SingleMonthCell[]>(() => {
    const year = this.activeYear();
    const month = this.activeMonth();
    const selected = this.selectedDateStr();
    const today = this.todayDateStr();
    const entriesMap = this.calendarService.entriesByDate();
    const holidaysMap = this.calendarService.holidaysByDate();
    const highlightsMap = this.calendarService.dateHighlights();

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;

    const cells: SingleMonthCell[] = [];
    for (let i = 0; i < totalCells; i++) {
      const dayNum = i - firstDay + 1;
      if (dayNum < 1 || dayNum > daysInMonth) {
        cells.push({
          key: `blank-${month}-${i}`,
          dayNum: null,
          dateStr: null,
          isToday: false,
          isSelected: false,
          highlightHex: null,
          textColor: null,
          holidays: [],
          items: [],
          extraCount: 0,
        });
        continue;
      }

      const dateStr = `${year}-${this.pad(month + 1)}-${this.pad(dayNum)}`;
      const isSelected = selected === dateStr;
      const isToday = today === dateStr;
      const dayHolidays = holidaysMap[dateStr] ?? [];
      const customHex = highlightsMap[dateStr] ?? null;
      const effectiveHex = customHex ?? (dayHolidays.length > 0 ? HOLIDAY_BG_HEX : null);
      const highlightHex = !isSelected ? effectiveHex : null;
      const textColor = highlightHex
        ? this.calendarService.getContrastTextColor(highlightHex)
        : null;

      const rawItems = entriesMap[dateStr] ?? [];
      const items = rawItems.slice(0, 3).map((entry) => {
        const meta = ENTRY_TYPE_META[entry.type] ?? ENTRY_TYPE_META.event;
        return {
          entry,
          label: meta.label,
          badgeClass: meta.badgeClass,
          dotClass: meta.dotClass,
        };
      });

      const totalVisibleCount = dayHolidays.length + rawItems.length;
      cells.push({
        key: dateStr,
        dayNum,
        dateStr,
        isToday,
        isSelected,
        highlightHex,
        textColor,
        holidays: dayHolidays,
        items,
        extraCount: Math.max(0, totalVisibleCount - 2),
      });
    }
    return cells;
  });

  constructor() {
    afterNextRender(() => {
      if (!isPlatformBrowser(this.platformId)) return;
      this.authService.hydrateFromStorage();
      this.calendarService.hydrateFromStorage();

      const now = new Date();
      const todayIso = `${now.getFullYear()}-${this.pad(now.getMonth() + 1)}-${this.pad(now.getDate())}`;
      this.todayDateStr.set(todayIso);

      const activeWeather = this.weatherService.activeWeather();
      if (activeWeather) {
        this.activeCountry.set(this.weatherService.detectedCountryCode());
        this.fetchHolidaysForCurrentState();
      } else {
        // Load holidays immediately for default country, and refine if IP lookup resolves a different country
        this.fetchHolidaysForCurrentState();
        this.weatherService
          .getCurrentLocationWeather()
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: () => {
              const detected = this.weatherService.detectedCountryCode();
              if (detected && detected !== this.activeCountry()) {
                this.activeCountry.set(detected);
                this.fetchHolidaysForCurrentState();
              }
            },
            error: () => {
              // Keep initial country holidays
            },
          });
      }
    });
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.datePickerOpen() || this.timePickerOpen()) {
      this.datePickerOpen.set(false);
      this.timePickerOpen.set(false);
      return;
    }
    if (this.entryModalOpen()) {
      this.closeEntryModal();
      return;
    }
    if (this.googleModalOpen()) {
      this.closeGoogleModal();
      return;
    }
    if (this.successModalOpen()) {
      this.closeSuccessModal();
      return;
    }
    if (this.datePopupOpen()) {
      this.closeDatePopup();
    }
  }

  protected backToWeather(): void {
    void this.router.navigate(['/']);
  }

  protected setViewMode(mode: 'all' | 'month'): void {
    if (this.viewMode() === mode) return;
    this.viewMode.set(mode);
    this.triggerSlide('next');
  }

  protected onYearChange(yearValue: string | number): void {
    this.activeYear.set(Number(yearValue));
    this.triggerSlide('next');
    this.fetchHolidaysForCurrentState();
  }

  protected onCountryChange(countryCode: string): void {
    this.activeCountry.set(countryCode);
    this.fetchHolidaysForCurrentState();
  }

  protected focusMonth(monthIndex: number): void {
    this.activeMonth.set(monthIndex);
    this.viewMode.set('month');
    this.triggerSlide('next');
  }

  protected navigatePrev(): void {
    const prevYear = this.activeYear();
    if (this.viewMode() === 'all') {
      const idx = this.availableYears.indexOf(prevYear);
      if (idx > 0) {
        this.activeYear.set(this.availableYears[idx - 1]);
      }
    } else {
      if (this.activeMonth() > 0) {
        this.activeMonth.update((m) => m - 1);
      } else {
        const idx = this.availableYears.indexOf(prevYear);
        if (idx > 0) {
          this.activeYear.set(this.availableYears[idx - 1]);
          this.activeMonth.set(11);
        } else {
          this.activeMonth.set(11);
        }
      }
    }
    this.triggerSlide('prev');
    if (this.activeYear() !== prevYear) {
      this.fetchHolidaysForCurrentState();
    }
  }

  protected navigateNext(): void {
    const prevYear = this.activeYear();
    if (this.viewMode() === 'all') {
      const idx = this.availableYears.indexOf(prevYear);
      if (idx < this.availableYears.length - 1) {
        this.activeYear.set(this.availableYears[idx + 1]);
      }
    } else {
      if (this.activeMonth() < 11) {
        this.activeMonth.update((m) => m + 1);
      } else {
        const idx = this.availableYears.indexOf(prevYear);
        if (idx < this.availableYears.length - 1) {
          this.activeYear.set(this.availableYears[idx + 1]);
          this.activeMonth.set(0);
        } else {
          this.activeMonth.set(0);
        }
      }
    }
    this.triggerSlide('next');
    if (this.activeYear() !== prevYear) {
      this.fetchHolidaysForCurrentState();
    }
  }

  protected selectDate(dateStr: string, openPopup = true): void {
    this.selectedDateStr.set(dateStr);
    if (openPopup) {
      this.datePopupOpen.set(true);
    }
  }

  protected closeDatePopup(): void {
    this.datePopupOpen.set(false);
  }

  protected openAddModal(dateOverride?: string): void {
    const targetDate = dateOverride ?? this.selectedDateStr() ?? this.todayDateStr();
    this.selectedDateStr.set(targetDate);
    this.editingTarget.set(null);
    this.entryModalMode.set('add');
    this.formType.set('todo');
    this.formDate.set(targetDate);
    this.formTime.set('09:30');
    this.formTitle.set('');
    this.formDetails.set('');
    this.formHighlightColor.set(this.calendarService.getHighlightForDate(targetDate) ?? '#DBEAFE');
    this.formHighlightEnabled.set(true);
    this.formError.set(null);
    this.syncPickerToDate(targetDate);
    this.datePickerOpen.set(false);
    this.timePickerOpen.set(false);
    this.datePopupOpen.set(false);
    this.successModalOpen.set(false);
    this.entryModalOpen.set(true);
  }

  protected openEditModal(entry: CalendarEntry): void {
    this.editingTarget.set({ dateStr: entry.date, id: entry.id });
    this.entryModalMode.set('edit');
    const safeType: CalendarEntryType =
      entry.type === 'todo' || entry.type === 'notes' || entry.type === 'event'
        ? entry.type
        : 'notes';
    this.formType.set(safeType);
    this.formDate.set(entry.date);
    this.formTime.set(entry.time || '09:30');
    this.formTitle.set(entry.title);
    this.formDetails.set(entry.details);
    this.formHighlightColor.set(this.calendarService.getHighlightForDate(entry.date) ?? '#DBEAFE');
    this.formHighlightEnabled.set(true);
    this.formError.set(null);
    this.syncPickerToDate(entry.date);
    this.datePickerOpen.set(false);
    this.timePickerOpen.set(false);
    this.datePopupOpen.set(false);
    this.entryModalOpen.set(true);
  }

  protected closeEntryModal(): void {
    this.datePickerOpen.set(false);
    this.timePickerOpen.set(false);
    this.entryModalOpen.set(false);
    this.editingTarget.set(null);
    this.formError.set(null);
  }

  protected toggleDatePicker(): void {
    this.timePickerOpen.set(false);
    this.syncPickerToDate(this.formDate());
    this.datePickerOpen.update((v) => !v);
  }

  protected toggleTimePicker(): void {
    this.datePickerOpen.set(false);
    this.timePickerOpen.update((v) => !v);
  }

  protected prevPickerMonth(): void {
    if (this.pickerMonth() > 0) {
      this.pickerMonth.update((m) => m - 1);
    } else {
      this.pickerMonth.set(11);
      this.pickerYear.update((y) => y - 1);
    }
  }

  protected nextPickerMonth(): void {
    if (this.pickerMonth() < 11) {
      this.pickerMonth.update((m) => m + 1);
    } else {
      this.pickerMonth.set(0);
      this.pickerYear.update((y) => y + 1);
    }
  }

  protected pickDateFromPicker(dateStr: string): void {
    this.formDate.set(dateStr);
    this.syncPickerToDate(dateStr);
    this.datePickerOpen.set(false);
  }

  protected setPickerToday(): void {
    this.pickDateFromPicker(this.todayDateStr());
  }

  protected setTimeHour(hour12: number): void {
    const min = this.selectedMinute();
    const meridiem = this.selectedMeridiem();
    this.applyTimeParts(hour12, min, meridiem);
  }

  protected setTimeMinute(minute: string): void {
    this.applyTimeParts(this.selectedHour12(), minute, this.selectedMeridiem());
  }

  protected setTimeMeridiem(meridiem: 'AM' | 'PM'): void {
    this.applyTimeParts(this.selectedHour12(), this.selectedMinute(), meridiem);
  }

  private applyTimeParts(hour12: number, minute: string, meridiem: 'AM' | 'PM'): void {
    let h24 = hour12 % 12;
    if (meridiem === 'PM') h24 += 12;
    this.formTime.set(`${String(h24).padStart(2, '0')}:${minute}`);
  }

  private syncPickerToDate(dateStr: string): void {
    const [y, m] = dateStr.split('-').map(Number);
    if (y && m) {
      this.pickerYear.set(y);
      this.pickerMonth.set(m - 1);
    }
  }

  protected selectHighlightSwatch(hex: string): void {
    this.formHighlightColor.set(hex);
    this.formHighlightEnabled.set(true);
  }

  protected saveEntry(): void {
    const title = this.formTitle().trim();
    const targetDate = this.formDate();
    if (!title) {
      this.formError.set('Please enter a title for this entry.');
      return;
    }
    if (!targetDate) {
      this.formError.set('Please select a valid date.');
      return;
    }

    const payload = {
      type: this.formType(),
      date: targetDate,
      time: this.formTime() || '09:30',
      title,
      details: this.formDetails().trim(),
    };

    const editing = this.editingTarget();
    if (editing) {
      this.calendarService.updateEntry(editing.dateStr, editing.id, payload);
    } else {
      this.calendarService.addEntry(payload);
    }

    if (this.formHighlightEnabled() && this.formHighlightColor()) {
      this.calendarService.setDateHighlight(targetDate, this.formHighlightColor());
    } else if (!this.formHighlightEnabled()) {
      this.calendarService.setDateHighlight(targetDate, null);
    }

    this.selectedDateStr.set(targetDate);
    this.syncViewToSavedDate(targetDate);

    const meta = ENTRY_TYPE_META[payload.type] ?? ENTRY_TYPE_META.todo;
    this.savedSummary.set({
      type: payload.type,
      typeLabel: meta.label,
      badgeClass: meta.badgeClass,
      formattedDateTime: `${this.formatShortDate(payload.date)} • ${payload.time}`,
      title: payload.title,
      details: payload.details || 'No extra details provided.',
    });

    this.entryModalOpen.set(false);
    this.editingTarget.set(null);
    this.successModalOpen.set(true);
  }

  protected deleteEditingEntry(): void {
    const editing = this.editingTarget();
    if (!editing) return;
    this.calendarService.deleteEntry(editing.dateStr, editing.id);
    this.entryModalOpen.set(false);
    this.editingTarget.set(null);
  }

  protected closeSuccessModal(): void {
    this.successModalOpen.set(false);
  }

  protected addAnotherFromSuccess(): void {
    const targetDate = this.selectedDateStr() ?? this.todayDateStr();
    this.openAddModal(targetDate);
  }

  protected onGoogleButtonClick(): void {
    if (this.googleConnected()) {
      void this.authService.signOut();
      this.calendarService.setGoogleConnected(false);
      return;
    }
    this.googleModalOpen.set(true);
  }

  protected closeGoogleModal(): void {
    this.googleModalOpen.set(false);
  }

  protected onGoogleAuthenticated(_user: GoogleUser): void {
    this.calendarService.setGoogleConnected(true);
    this.googleModalOpen.set(false);
  }

  protected async reconnectDrive(): Promise<void> {
    await this.authService.signInWithGoogle();
  }

  protected onBackdropClick(event: MouseEvent, closer: () => void): void {
    if (event.target === event.currentTarget) {
      closer();
    }
  }

  private fetchHolidaysForCurrentState(): void {
    this.calendarService
      .loadHolidays(this.activeCountry(), this.activeYear())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe();
  }

  private syncViewToSavedDate(dateStr: string): void {
    const [yStr, mStr] = dateStr.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const prevYear = this.activeYear();
    if (this.availableYears.includes(y)) {
      this.activeYear.set(y);
      if (y !== prevYear) {
        this.fetchHolidaysForCurrentState();
      }
    }
    if (m >= 1 && m <= 12 && this.viewMode() === 'month') {
      this.activeMonth.set(m - 1);
    }
  }

  private triggerSlide(direction: 'next' | 'prev'): void {
    this.slideDirection.set(null);
    setTimeout(() => {
      this.slideDirection.set(direction);
    });
  }

  private pad(n: number): string {
    return String(n).padStart(2, '0');
  }

  private formatLongDate(dateStr: string): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    return `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
  }

  private formatShortDate(dateStr: string): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    return `${SHORT_MONTH_NAMES[m - 1]} ${d}, ${y}`;
  }
}
