import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  PLATFORM_ID,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { DailyQuote } from '../../models/quote.model';
import { CurrentWeather } from '../../models/weather.model';
import { AuthService, GoogleUser } from '../../services/auth.service';
import { CalendarService } from '../../services/calendar.service';
import { QuoteService } from '../../services/quote.service';
import { GeolocationFailureReason, WeatherService } from '../../services/weather.service';
import { DailyDiaryModalComponent } from '../daily-diary-modal/daily-diary-modal';
import { GoogleConnectModalComponent } from '../google-connect-modal/google-connect-modal';

export type WeatherVisualMode = 'sunny' | 'rainy' | 'stormy' | 'snowy' | 'breezy';

@Component({
  selector: 'app-weather-dashboard',
  imports: [GoogleConnectModalComponent, DailyDiaryModalComponent],
  templateUrl: './weather-dashboard.html',
  styleUrl: './weather-dashboard.scss',
})
export class WeatherDashboardComponent {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly weatherService = inject(WeatherService);
  private readonly quoteService = inject(QuoteService);
  private readonly authService = inject(AuthService);
  private readonly calendarService = inject(CalendarService);

  private readonly knowMoreBtn = viewChild<ElementRef<HTMLButtonElement>>('knowMoreBtn');
  private readonly closeDrawerBtn = viewChild<ElementRef<HTMLButtonElement>>('closeDrawerBtn');

  private clockTimer: ReturnType<typeof setInterval> | null = null;

  protected readonly useMetric = signal(true);
  protected readonly drawerOpen = signal(false);
  protected readonly googleModalOpen = signal(false);
  protected readonly diaryModalOpen = signal(false);

  // Live weather & location state (only real API data)
  protected readonly liveWeather = signal<CurrentWeather | null>(null);
  protected readonly weatherLoading = signal(true);
  protected readonly weatherError = signal<string | null>(null);
  protected readonly liveQuote = signal<DailyQuote | null>(null);
  protected readonly quoteLoading = signal(true);
  protected readonly quoteError = signal<string | null>(null);
  protected readonly detectingGps = signal(false);
  protected readonly locationPanelOpen = signal(false);
  protected readonly locationSearchQuery = signal('');
  protected readonly locationNotice = signal<string | null>(null);
  protected readonly locationSource = signal<'ip' | 'gps' | 'search'>('ip');

  protected readonly utcTimeLabel = signal('--:-- UTC');

  protected readonly googleDisplayName = this.authService.displayName;
  protected readonly isAuthenticated = this.authService.isAuthenticated;

  protected readonly visualMode = computed<WeatherVisualMode>(() => {
    const live = this.liveWeather();
    return live ? this.resolveModeFromLiveWeather(live) : 'sunny';
  });

  protected readonly ambientLayer = computed<'rain' | 'snow' | null>(() => {
    const mode = this.visualMode();
    if (mode === 'rainy' || mode === 'stormy') return 'rain';
    if (mode === 'snowy') return 'snow';
    return null;
  });

  protected readonly locationLabel = computed(() => {
    const live = this.liveWeather();
    if (live) {
      return live.location.region && live.location.region !== live.location.name
        ? `${live.location.name}, ${live.location.country}`
        : live.location.displayName;
    }
    return this.weatherLoading() ? 'Detecting location...' : 'Location unavailable';
  });

  protected readonly moodBadgeText = computed(() => {
    const live = this.liveWeather();
    if (!live) {
      return this.weatherLoading() ? 'Connecting to live weather...' : 'Weather service offline';
    }
    const sourceTag =
      this.locationSource() === 'gps'
        ? 'GPS Live'
        : this.locationSource() === 'search'
          ? 'Live Weather'
          : 'Auto-Detected';
    return `${sourceTag} · ${live.location.name}`;
  });

  protected readonly weatherSummaryText = computed(() => {
    const live = this.liveWeather();
    if (!live) {
      if (this.weatherError()) {
        return this.weatherError()!;
      }
      return 'Detecting your current location and retrieving live atmospheric observations.';
    }
    return `${live.conditionText} across ${live.location.displayName} right now, feeling like ${this.formatTemp(Math.round(live.feelsLikeC))}. Winds at ${this.formatWind(Math.round(live.windKph))} ${live.windDir} with ${live.humidity}% humidity and ${this.formatDistance(live.visibilityKm)} visibility.`;
  });

  protected readonly unitLabel = computed(() => (this.useMetric() ? '°C / km/h' : '°F / mph'));

  protected readonly formattedTemp = computed(() => {
    const live = this.liveWeather();
    if (!live) return this.useMetric() ? '--°C' : '--°F';
    return this.formatTemp(Math.round(live.temperatureC));
  });

  protected readonly formattedFeelsLike = computed(() => {
    const live = this.liveWeather();
    return live ? this.formatTemp(Math.round(live.feelsLikeC)) : '--';
  });

  protected readonly formattedHigh = computed(() => {
    const live = this.liveWeather();
    return live ? this.formatTemp(Math.round(live.maxTempC)) : '--';
  });

  protected readonly formattedLow = computed(() => {
    const live = this.liveWeather();
    return live ? this.formatTemp(Math.round(live.minTempC)) : '--';
  });

  protected readonly formattedWind = computed(() => {
    const live = this.liveWeather();
    return live ? this.formatWind(Math.round(live.windKph)) : '--';
  });

  protected readonly formattedHumidity = computed(() => {
    const live = this.liveWeather();
    return live ? `${live.humidity}%` : '--';
  });

  protected readonly formattedUv = computed(() => {
    const live = this.liveWeather();
    return live ? this.formatUvLabel(live.uvIndex) : '--';
  });

  protected readonly formattedPressure = computed(() => {
    const live = this.liveWeather();
    return live ? `${Math.round(live.pressureMb)} hPa` : '--';
  });

  protected readonly formattedVisibility = computed(() => {
    const live = this.liveWeather();
    return live ? this.formatDistance(live.visibilityKm) : '--';
  });

  protected readonly formattedPrecip = computed(() => {
    const live = this.liveWeather();
    return live ? this.formatPrecipitation(live.precipMm) : '--';
  });

  protected readonly hourlySlots = computed(() => {
    const live = this.liveWeather();
    if (!live) return [];
    return live.hourlyForecast.map((slot) => ({
      ...slot,
      formattedTemp: this.formatTemp(slot.tempC),
    }));
  });

  protected readonly quoteDisplay = computed(() => {
    const quote = this.liveQuote();
    if (quote) {
      return {
        text: `“${quote.quote}”`,
        author: quote.category ? `${quote.author} · ${quote.category}` : quote.author,
      };
    }
    if (this.quoteLoading()) {
      return {
        text: 'Loading daily reflection...',
        author: 'Live Quote Service',
      };
    }
    return {
      text: this.quoteError() ?? 'Live quote unavailable right now.',
      author: 'Quote Service',
    };
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.clockTimer) {
        clearInterval(this.clockTimer);
        this.clockTimer = null;
      }
    });

    afterNextRender(() => {
      if (!isPlatformBrowser(this.platformId)) return;

      this.authService.hydrateFromStorage();
      this.calendarService.hydrateFromStorage();

      this.updateUtcClock();
      this.clockTimer = setInterval(() => this.updateUtcClock(), 30_000);

      this.initializeLiveLocationWeather();
      this.fetchLiveQuote();
    });
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.diaryModalOpen()) {
      this.diaryModalOpen.set(false);
      return;
    }
    if (this.googleModalOpen()) {
      this.googleModalOpen.set(false);
      return;
    }
    if (this.drawerOpen()) {
      this.closeDrawer();
      return;
    }
    if (this.locationPanelOpen()) {
      this.locationPanelOpen.set(false);
    }
  }

  protected toggleUnits(): void {
    this.useMetric.update((metric) => !metric);
  }

  protected toggleLocationPanel(): void {
    this.locationPanelOpen.update((open) => !open);
    this.locationNotice.set(null);
  }

  protected searchLocation(): void {
    const query = this.locationSearchQuery().trim();
    if (!query) {
      this.locationNotice.set('Enter a city, town, or country.');
      return;
    }
    this.fetchWeatherForQuery(query, 'search');
  }

  protected retryWeather(): void {
    this.fetchWeatherForQuery('auto:ip', 'ip');
  }

  protected detectCurrentLocationGps(): void {
    if (this.detectingGps()) return;
    this.detectingGps.set(true);
    this.locationNotice.set(null);

    this.weatherService
      .detectBrowserCoordinates()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ coordsQuery }) => {
          this.detectingGps.set(false);
          this.fetchWeatherForQuery(coordsQuery, 'gps');
        },
        error: (reason: GeolocationFailureReason) => {
          this.detectingGps.set(false);
          this.locationNotice.set(this.formatGeolocationNotice(reason));
          this.fetchWeatherForQuery('auto:ip', 'ip');
        },
      });
  }

  protected onGoogleAuthClick(): void {
    if (this.isAuthenticated()) {
      void this.authService.signOut();
      this.calendarService.setGoogleConnected(false);
      return;
    }
    this.googleModalOpen.set(true);
  }

  protected onGoogleAuthenticated(_user: GoogleUser): void {
    this.calendarService.setGoogleConnected(true);
    this.googleModalOpen.set(false);
  }

  protected openDrawer(): void {
    if (!this.liveWeather()) return;
    this.drawerOpen.set(true);
    setTimeout(() => this.closeDrawerBtn()?.nativeElement.focus());
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
    setTimeout(() => this.knowMoreBtn()?.nativeElement.focus());
  }

  protected onDrawerBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.closeDrawer();
    }
  }

  protected goToCalendar(): void {
    void this.router.navigate(['/calendar']);
  }

  private initializeLiveLocationWeather(): void {
    const existing = this.weatherService.activeWeather();
    if (existing) {
      this.liveWeather.set(existing);
      this.weatherLoading.set(false);
      this.weatherError.set(null);
      this.locationSource.set('ip');
    } else {
      this.fetchWeatherForQuery('auto:ip', 'ip');
    }

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((status) => {
          if (status.state === 'granted') {
            this.weatherService
              .detectBrowserCoordinates()
              .pipe(takeUntilDestroyed(this.destroyRef))
              .subscribe({
                next: ({ coordsQuery }) => this.fetchWeatherForQuery(coordsQuery, 'gps'),
                error: () => {
                  // Keep IP-detected location
                },
              });
          }
        })
        .catch(() => {
          // Ignore browsers without Permissions API geolocation support
        });
    }
  }

  private fetchWeatherForQuery(query: string, source: 'ip' | 'gps' | 'search'): void {
    this.weatherLoading.set(true);
    this.weatherError.set(null);
    this.locationNotice.set(null);

    const request$ =
      query === 'auto:ip'
        ? this.weatherService.getCurrentLocationWeather()
        : this.weatherService.getWeatherByLocation(query);

    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (data) => {
        this.weatherLoading.set(false);
        this.weatherError.set(null);
        this.liveWeather.set(data.current);
        this.locationSource.set(source);
        if (source === 'search' || source === 'gps') {
          this.locationPanelOpen.set(false);
          this.locationSearchQuery.set('');
        }
      },
      error: (err: unknown) => {
        this.weatherLoading.set(false);
        const message = err instanceof Error ? err.message : 'Unable to fetch live weather.';
        if (source === 'search') {
          this.locationNotice.set(message);
        } else {
          this.weatherError.set(message);
        }
      },
    });
  }

  private fetchLiveQuote(): void {
    this.quoteLoading.set(true);
    this.quoteError.set(null);
    this.quoteService
      .getDailyQuote()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (quote) => {
          this.liveQuote.set(quote);
          this.quoteLoading.set(false);
        },
        error: (err: unknown) => {
          this.quoteLoading.set(false);
          this.quoteError.set(err instanceof Error ? err.message : 'Unable to load daily quote.');
        },
      });
  }

  private resolveModeFromLiveWeather(weather: CurrentWeather): WeatherVisualMode {
    const cond = weather.conditionText.toLowerCase();
    if (weather.tone === 'storm' || cond.includes('thunder') || cond.includes('storm')) {
      return 'stormy';
    }
    if (weather.tone === 'snow' || cond.includes('snow') || cond.includes('blizzard')) {
      return 'snowy';
    }
    if (
      weather.tone === 'rainy' ||
      cond.includes('rain') ||
      cond.includes('drizzle') ||
      cond.includes('shower')
    ) {
      return 'rainy';
    }
    if (
      weather.windKph >= 18 ||
      weather.tone === 'cloudy' ||
      cond.includes('wind') ||
      cond.includes('cloud') ||
      cond.includes('haze') ||
      cond.includes('mist') ||
      cond.includes('fog')
    ) {
      return 'breezy';
    }
    return 'sunny';
  }

  private formatUvLabel(uv: number): string {
    if (uv <= 2) return `${uv} Low`;
    if (uv <= 5) return `${uv} Moderate`;
    if (uv <= 7) return `${uv} High`;
    return `${uv} Very High`;
  }

  private formatGeolocationNotice(reason: GeolocationFailureReason): string {
    switch (reason) {
      case 'permission-denied':
        return 'Location permission denied. Using IP-detected location instead.';
      case 'timeout':
        return 'GPS timed out. Using IP-detected location instead.';
      default:
        return 'GPS unavailable. Using IP-detected location instead.';
    }
  }

  private updateUtcClock(): void {
    const now = new Date();
    const hh = String(now.getUTCHours()).padStart(2, '0');
    const mm = String(now.getUTCMinutes()).padStart(2, '0');
    this.utcTimeLabel.set(`${hh}:${mm} UTC`);
  }

  private formatTemp(celsius: number): string {
    return this.useMetric() ? `${celsius}°C` : `${Math.round((celsius * 9) / 5 + 32)}°F`;
  }

  private formatWind(kmh: number): string {
    return this.useMetric() ? `${kmh} km/h` : `${Math.round(kmh * 0.621371)} mph`;
  }

  private formatDistance(km: number): string {
    return this.useMetric() ? `${km} km` : `${Math.round(km * 0.621371)} mi`;
  }

  private formatPrecipitation(mm: number): string {
    return this.useMetric() ? `${mm.toFixed(1)} mm` : `${(mm * 0.03937).toFixed(2)} in`;
  }
}
