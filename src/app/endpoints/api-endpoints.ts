import { HttpParams } from '@angular/common/http';

export const API_ENDPOINTS = {
  weather: {
    forecast: '/api/weather/forecast',
    history: '/api/weather/history',
    autoIpQuery: 'auto:ip',
    defaultForecastDays: 3,
  },
  ninjas: {
    quotes: '/api/quotes',
  },
  calendar: {
    holidays: '/api/calendar/holidays',
  },
} as const;

export function buildWeatherForecastParams(
  query: string,
  days: number = API_ENDPOINTS.weather.defaultForecastDays,
): HttpParams {
  return new HttpParams().set('q', query).set('days', String(days));
}

export function buildWeatherHistoryParams(
  query: string,
  startDate: string,
  endDate?: string,
): HttpParams {
  let params = new HttpParams().set('q', query).set('dt', startDate);

  if (endDate) {
    params = params.set('end_dt', endDate);
  }

  return params;
}

export function buildCalendarHolidaysParams(
  countryCode: string,
  year: number,
  type: 'national' | 'local' | 'religious' | 'observance' = 'national',
): HttpParams {
  return new HttpParams()
    .set('country', countryCode.trim().toUpperCase())
    .set('year', String(year))
    .set('type', type);
}
