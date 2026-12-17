import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, catchError, forkJoin, map, of, throwError } from 'rxjs';
import {
  API_ENDPOINTS,
  buildWeatherForecastParams,
  buildWeatherHistoryParams,
} from '../endpoints/api-endpoints';
import {
  CurrentWeather,
  HistoricalWeatherDay,
  HistoricalWeatherResult,
  HourlyWeatherSlot,
  WeatherApiErrorBody,
  WeatherDashboardData,
  WeatherForecastDayApi,
  WeatherForecastResponseApi,
  WeatherHistoryResponseApi,
  WeatherHourApi,
  WeatherLocationApi,
  WeatherTone,
} from '../models/weather.model';

export interface GeolocationResult {
  coordsQuery: string;
}

export type GeolocationFailureReason =
  | 'unsupported'
  | 'permission-denied'
  | 'unavailable'
  | 'timeout';

const HISTORICAL_DAY_COUNT = 6;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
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
] as const;

const COUNTRY_NAME_TO_ISO: Record<string, string> = {
  india: 'IN',
  iceland: 'IS',
  'united states': 'US',
  'united states of america': 'US',
  usa: 'US',
  'united kingdom': 'GB',
  uk: 'GB',
  canada: 'CA',
  australia: 'AU',
  germany: 'DE',
  france: 'FR',
  japan: 'JP',
  singapore: 'SG',
  norway: 'NO',
  sweden: 'SE',
  denmark: 'DK',
  finland: 'FI',
  netherlands: 'NL',
  spain: 'ES',
  italy: 'IT',
  brazil: 'BR',
  'new zealand': 'NZ',
  ireland: 'IE',
  switzerland: 'CH',
};

@Injectable({
  providedIn: 'root',
})
export class WeatherService {
  private readonly http = inject(HttpClient);

  readonly activeWeather = signal<CurrentWeather | null>(null);
  readonly detectedCountryCode = signal<string>('IN');

  /**
   * Fetches current weather and location metadata using WeatherAPI IP auto-detection.
   */
  getCurrentLocationWeather(): Observable<WeatherDashboardData> {
    return this.getWeatherByLocation(API_ENDPOINTS.weather.autoIpQuery);
  }

  /**
   * Fetches current weather and astro/day metadata for a user-entered city, town,
   * country, or coordinate pair.
   */
  getWeatherByLocation(rawQuery: string): Observable<WeatherDashboardData> {
    const query = rawQuery.trim();
    if (!query) {
      return throwError(() => new Error('Please enter a city, town, or country name.'));
    }

    const params = buildWeatherForecastParams(query);

    return this.http
      .get<WeatherForecastResponseApi>(API_ENDPOINTS.weather.forecast, { params })
      .pipe(
        map((response) => {
          const current = this.mapCurrentWeather(response);
          this.activeWeather.set(current);
          this.detectedCountryCode.set(this.resolveCountryCode(current.location.country));
          return {
            current,
            resolvedQuery: `${response.location.lat},${response.location.lon}`,
          };
        }),
        catchError((error: unknown) => throwError(() => new Error(this.extractWeatherError(error)))),
      );
  }

  getWeatherForDate(rawQuery: string, dateIso: string): Observable<HistoricalWeatherDay | null> {
    const query = rawQuery.trim();
    if (!query || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return of(null);
    return this.http
      .get<WeatherHistoryResponseApi>(API_ENDPOINTS.weather.history, { params: buildWeatherHistoryParams(query, dateIso) })
      .pipe(
        map((res) => {
          const day = res.forecast?.forecastday?.[0];
          return day ? this.mapHistoricalDay(day) : null;
        }),
        catchError(() => of(null)),
      );
  }

  /**
   * Retrieves the previous 6 calendar days of historical weather observations.
   * Falls back gracefully if the API subscription restricts range queries or
   * historical access, without ever inventing or substituting forecast records.
   */
  getHistoricalWeather(
    rawQuery: string,
    referenceLocaltime?: string,
  ): Observable<HistoricalWeatherResult> {
    const query = rawQuery.trim();
    const dates = this.getPreviousDates(HISTORICAL_DAY_COUNT, referenceLocaltime);
    const startDate = dates[0];
    const endDate = dates[dates.length - 1];
    const requestedRangeLabel = this.formatDateRange(startDate, endDate);

    if (!query) {
      return of({
        days: [],
        status: 'unavailable',
        dateRangeLabel: requestedRangeLabel,
        dataTypeLabel: 'Historical observations unavailable',
        notice: 'Select a valid location to view historical weather.',
      });
    }

    const params = buildWeatherHistoryParams(query, startDate, endDate);

    return this.http
      .get<WeatherHistoryResponseApi>(API_ENDPOINTS.weather.history, { params })
      .pipe(
        map((response) => this.buildHistoricalResult(response.forecast?.forecastday ?? [], dates)),
        catchError((error: unknown) => {
          if (this.isSubscriptionRestrictionError(error)) {
            return of({
              days: [],
              status: 'unavailable' as const,
              dateRangeLabel: requestedRangeLabel,
              dataTypeLabel: 'Historical weather restricted by API plan',
              notice:
                'Six-day historical weather is unavailable under the current WeatherAPI subscription plan. Forecast data is not shown as history.',
            });
          }

          if (error instanceof HttpErrorResponse && error.status === 400) {
            return this.fetchIndividualHistoricalDays(query, dates);
          }

          return of({
            days: [],
            status: 'unavailable' as const,
            dateRangeLabel: requestedRangeLabel,
            dataTypeLabel: 'Historical weather unavailable',
            notice: this.extractWeatherError(error),
          });
        }),
      );
  }

  /**
   * Attempts browser geolocation for higher-precision coordinates when the user
   * explicitly requests current location detection.
   */
  detectBrowserCoordinates(): Observable<GeolocationResult> {
    return new Observable<GeolocationResult>((observer) => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        observer.error('unsupported' satisfies GeolocationFailureReason);
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const lat = position.coords.latitude.toFixed(4);
          const lon = position.coords.longitude.toFixed(4);
          observer.next({ coordsQuery: `${lat},${lon}` });
          observer.complete();
        },
        (geoError) => {
          const reason: GeolocationFailureReason =
            geoError.code === geoError.PERMISSION_DENIED
              ? 'permission-denied'
              : geoError.code === geoError.TIMEOUT
                ? 'timeout'
                : 'unavailable';
          observer.error(reason);
        },
        {
          enableHighAccuracy: false,
          timeout: 8000,
          maximumAge: 300_000,
        },
      );
    });
  }

  private fetchIndividualHistoricalDays(
    query: string,
    dates: string[],
  ): Observable<HistoricalWeatherResult> {
    const requests = dates.map((dt) =>
      this.http
        .get<WeatherHistoryResponseApi>(API_ENDPOINTS.weather.history, {
          params: buildWeatherHistoryParams(query, dt),
        })
        .pipe(
          map((res) => res.forecast?.forecastday?.[0] ?? null),
          catchError(() => of(null)),
        ),
    );

    return forkJoin(requests).pipe(
      map((items) => {
        const validDays = items.filter((item): item is WeatherForecastDayApi => item !== null);
        return this.buildHistoricalResult(validDays, dates);
      }),
    );
  }

  private buildHistoricalResult(
    apiDays: WeatherForecastDayApi[],
    expectedDates: string[],
  ): HistoricalWeatherResult {
    const mappedDays = apiDays
      .map((entry) => this.mapHistoricalDay(entry))
      .sort((a, b) => a.date.localeCompare(b.date));

    if (mappedDays.length === 0) {
      return {
        days: [],
        status: 'unavailable',
        dateRangeLabel: this.formatDateRange(
          expectedDates[0],
          expectedDates[expectedDates.length - 1],
        ),
        dataTypeLabel: 'Historical observations unavailable',
        notice:
          'Historical weather records could not be retrieved for this location and date range.',
      };
    }

    const actualRange = this.formatDateRange(
      mappedDays[0].date,
      mappedDays[mappedDays.length - 1].date,
    );

    if (mappedDays.length < expectedDates.length) {
      return {
        days: mappedDays,
        status: 'partial',
        dateRangeLabel: actualRange,
        dataTypeLabel: `Observed Historical Data (${mappedDays.length} of ${expectedDates.length} days)`,
        notice: `Showing ${mappedDays.length} available historical days (${actualRange}). Remaining dates were not returned by the API plan.`,
      };
    }

    return {
      days: mappedDays,
      status: 'available',
      dateRangeLabel: actualRange,
      dataTypeLabel: `Observed Historical Data (Previous ${mappedDays.length} Days)`,
      notice: null,
    };
  }

  private mapCurrentWeather(response: WeatherForecastResponseApi): CurrentWeather {
    const { location, current, forecast } = response;
    const todayForecast = forecast?.forecastday?.[0];
    const todayAstro = todayForecast?.astro;
    const isDay = current.is_day === 1;

    return {
      location: {
        name: location.name,
        region: location.region,
        country: location.country,
        displayName: this.formatLocationName(location),
        localtime: location.localtime,
        lat: location.lat,
        lon: location.lon,
      },
      temperatureC: current.temp_c,
      feelsLikeC: current.feelslike_c,
      maxTempC: todayForecast?.day?.maxtemp_c ?? current.temp_c,
      minTempC: todayForecast?.day?.mintemp_c ?? current.temp_c,
      precipMm: Number.isFinite(current.precip_mm)
        ? current.precip_mm
        : (todayForecast?.day?.totalprecip_mm ?? 0),
      conditionText: current.condition.text,
      conditionIconUrl: this.normalizeIconUrl(current.condition.icon),
      conditionCode: current.condition.code,
      isDay,
      tone: this.resolveWeatherTone(current.condition.code, isDay),
      humidity: current.humidity,
      windKph: current.wind_kph,
      windDir: current.wind_dir,
      pressureMb: current.pressure_mb,
      uvIndex: current.uv,
      visibilityKm: current.vis_km,
      sunrise: todayAstro?.sunrise ?? null,
      sunset: todayAstro?.sunset ?? null,
      lastUpdated: current.last_updated,
      hourlyForecast: this.extractNext12Hours(forecast?.forecastday ?? [], location.localtime_epoch),
    };
  }

  resolveCountryCode(countryName: string): string {
    const clean = countryName.trim().toLowerCase();
    if (!clean) return 'IN';
    if (COUNTRY_NAME_TO_ISO[clean]) return COUNTRY_NAME_TO_ISO[clean];
    for (const [name, code] of Object.entries(COUNTRY_NAME_TO_ISO)) {
      if (clean.includes(name)) return code;
    }
    return 'US';
  }

  private extractNext12Hours(
    days: WeatherForecastDayApi[],
    localtimeEpoch: number,
  ): HourlyWeatherSlot[] {
    const allHours: WeatherHourApi[] = days.flatMap((d) => d.hour ?? []);
    if (allHours.length === 0) return [];

    const upcoming = allHours.filter((h) => h.time_epoch >= localtimeEpoch - 1800);
    const pool = upcoming.length >= 12 ? upcoming : allHours;
    const indices = [0, 3, 6, 9];
    const slots: HourlyWeatherSlot[] = [];

    for (const idx of indices) {
      const item = pool[idx];
      if (!item) continue;
      const timePart = item.time.split(' ')[1] ?? item.time.slice(-5);
      slots.push({
        time: timePart,
        cond: item.condition.text,
        tempC: Math.round(item.temp_c),
      });
    }
    return slots;
  }

  private mapHistoricalDay(entry: WeatherForecastDayApi): HistoricalWeatherDay {
    const { dayName, shortDate } = this.formatIsoDate(entry.date);

    return {
      date: entry.date,
      dayName,
      shortDate,
      maxTempC: entry.day.maxtemp_c,
      minTempC: entry.day.mintemp_c,
      avgTempC: entry.day.avgtemp_c,
      humidity: Number.isFinite(entry.day.avghumidity) ? entry.day.avghumidity : null,
      precipitationMm: Number.isFinite(entry.day.totalprecip_mm) ? entry.day.totalprecip_mm : null,
      conditionText: entry.day.condition.text,
      conditionIconUrl: this.normalizeIconUrl(entry.day.condition.icon),
    };
  }

  private formatLocationName(location: WeatherLocationApi): string {
    const parts = [location.name, location.region, location.country]
      .map((part) => part.trim())
      .filter((part, idx, arr) => part.length > 0 && arr.indexOf(part) === idx);
    return parts.join(', ');
  }

  private normalizeIconUrl(iconPath: string): string {
    if (!iconPath) {
      return '';
    }
    return iconPath.startsWith('//') ? `https:${iconPath}` : iconPath;
  }

  private resolveWeatherTone(code: number, isDay: boolean): WeatherTone {
    if (!isDay) {
      return 'night';
    }
    if ([1087, 1273, 1276, 1279, 1282].includes(code)) {
      return 'storm';
    }
    if (
      [1114, 1117, 1210, 1213, 1216, 1219, 1222, 1225, 1237, 1249, 1252, 1255, 1258, 1261, 1264].includes(
        code,
      )
    ) {
      return 'snow';
    }
    if (code >= 1063 && code <= 1264) {
      return 'rainy';
    }
    if (code === 1000) {
      return 'sunny';
    }
    return 'cloudy';
  }

  private getPreviousDates(count: number, referenceLocaltime?: string): string[] {
    const baseUtcMs = this.parseReferenceUtcDate(referenceLocaltime);
    const dayMs = 86_400_000;
    const dates: string[] = [];

    for (let offset = count; offset >= 1; offset--) {
      const target = new Date(baseUtcMs - offset * dayMs);
      const y = target.getUTCFullYear();
      const m = String(target.getUTCMonth() + 1).padStart(2, '0');
      const d = String(target.getUTCDate()).padStart(2, '0');
      dates.push(`${y}-${m}-${d}`);
    }

    return dates;
  }

  private parseReferenceUtcDate(referenceLocaltime?: string): number {
    if (referenceLocaltime) {
      const datePart = referenceLocaltime.split(' ')[0];
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
      if (match) {
        return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      }
    }

    const now = new Date();
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  }

  private formatIsoDate(isoDate: string): { dayName: string; shortDate: string } {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
    if (!match) {
      return { dayName: '', shortDate: isoDate };
    }

    const utcDate = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    const dayName = WEEKDAYS[utcDate.getUTCDay()];
    const monthName = MONTHS[utcDate.getUTCMonth()];
    const dayNum = utcDate.getUTCDate();

    return {
      dayName,
      shortDate: `${monthName} ${dayNum}`,
    };
  }

  private formatDateRange(startIso: string, endIso: string): string {
    const start = this.formatIsoDate(startIso).shortDate;
    const end = this.formatIsoDate(endIso).shortDate;
    return start === end ? start : `${start} – ${end}`;
  }

  private isSubscriptionRestrictionError(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse)) {
      return false;
    }

    if (error.status === 401 || error.status === 403) {
      return true;
    }

    const body = error.error as WeatherApiErrorBody | undefined;
    const code = body?.error?.code;
    const msg = body?.error?.message?.toLowerCase() ?? '';
    return code === 1008 || msg.includes('plan') || msg.includes('subscription');
  }

  private extractWeatherError(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const body = error.error as WeatherApiErrorBody | undefined;
      const apiMessage = body?.error?.message;
      if (apiMessage) {
        return apiMessage;
      }
      if (error.status === 0) {
        return 'Unable to reach the weather service. Please check your connection.';
      }
      if (error.status === 400) {
        return 'No matching location found. Try a different city, town, or country.';
      }
      return `Weather service error (${error.status}).`;
    }

    if (error instanceof Error) {
      return error.message;
    }

    return 'An unexpected error occurred while fetching weather data.';
  }
}
