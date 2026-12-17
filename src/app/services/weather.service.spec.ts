import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_ENDPOINTS } from '../endpoints/api-endpoints';
import { WeatherService } from './weather.service';

describe('WeatherService', () => {
  let service: WeatherService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    service = TestBed.inject(WeatherService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should call the server forecast proxy with auto:ip and no API key in the browser', () => {
    let resultName = '';
    let resultIcon = '';

    service.getCurrentLocationWeather().subscribe((data) => {
      resultName = data.current.location.displayName;
      resultIcon = data.current.conditionIconUrl;
    });

    const request = httpMock.expectOne(
      (request) => request.url === API_ENDPOINTS.weather.forecast,
    );
    expect(request.request.params.get('q')).toBe('auto:ip');
    expect(request.request.params.get('days')).toBe('3');
    expect(request.request.params.get('key')).toBeNull();
    expect(request.request.headers.has('X-Api-Key')).toBe(false);

    request.flush({
      location: {
        name: 'Bengaluru',
        region: 'Karnataka',
        country: 'India',
        lat: 12.97,
        lon: 77.59,
        tz_id: 'Asia/Kolkata',
        localtime_epoch: 1797325024,
        localtime: '2026-12-15 14:30',
      },
      current: {
        last_updated: '2026-12-15 14:15',
        temp_c: 27,
        is_day: 1,
        condition: {
          text: 'Sunny',
          icon: '//cdn.weatherapi.com/weather/64x64/day/113.png',
          code: 1000,
        },
        wind_kph: 10,
        wind_dir: 'E',
        pressure_mb: 1012,
        precip_mm: 0,
        humidity: 45,
        feelslike_c: 28,
        vis_km: 10,
        uv: 6,
      },
      forecast: {
        forecastday: [
          {
            date: '2026-12-15',
            date_epoch: 1797292800,
            day: {
              maxtemp_c: 28,
              mintemp_c: 18,
              avgtemp_c: 23,
              totalprecip_mm: 0,
              avghumidity: 50,
              condition: { text: 'Sunny', icon: '', code: 1000 },
              uv: 6,
            },
            astro: { sunrise: '06:34 AM', sunset: '05:56 PM' },
          },
        ],
      },
    });

    expect(resultName).toBe('Bengaluru, Karnataka, India');
    expect(resultIcon).toBe('https://cdn.weatherapi.com/weather/64x64/day/113.png');
  });

  it('should fetch previous 6 days through the proxy and handle plan restriction gracefully', () => {
    let status = '';
    let notice: string | null = null;
    let dayCount = -1;

    service.getHistoricalWeather('London', '2026-12-15 10:00').subscribe((result) => {
      status = result.status;
      notice = result.notice;
      dayCount = result.days.length;
    });

    const request = httpMock.expectOne(
      (request) => request.url === API_ENDPOINTS.weather.history,
    );
    expect(request.request.params.get('q')).toBe('London');
    expect(request.request.params.get('dt')).toBe('2026-12-09');
    expect(request.request.params.get('end_dt')).toBe('2026-12-14');
    expect(request.request.params.get('key')).toBeNull();

    request.flush(
      { error: { code: 1008, message: 'API key is limited to get history data.' } },
      { status: 403, statusText: 'Forbidden' },
    );

    expect(status).toBe('unavailable');
    expect(dayCount).toBe(0);
    expect(notice).toContain('subscription plan');
  });

  it('should map observed historical humidity and precipitation from the proxy', () => {
    let humidity: number | null = null;
    let precipitation: number | null = null;

    service.getHistoricalWeather('New York', '2026-12-15 10:00').subscribe((result) => {
      humidity = result.days[0]?.humidity ?? null;
      precipitation = result.days[0]?.precipitationMm ?? null;
    });

    const request = httpMock.expectOne(
      (request) => request.url === API_ENDPOINTS.weather.history,
    );
    expect(request.request.params.get('q')).toBe('New York');
    request.flush({
      location: {
        name: 'New York',
        region: 'New York',
        country: 'United States',
        lat: 40.71,
        lon: -74.01,
        tz_id: 'America/New_York',
        localtime_epoch: 1797325024,
        localtime: '2026-12-15 10:00',
      },
      forecast: {
        forecastday: [
          {
            date: '2026-12-14',
            date_epoch: 1797196800,
            day: {
              maxtemp_c: 9,
              mintemp_c: 2,
              avgtemp_c: 5,
              totalprecip_mm: 1.8,
              avghumidity: 81,
              condition: { text: 'Cloudy', icon: '', code: 1003 },
              uv: 1,
            },
          },
        ],
      },
    });

    expect(humidity).toBe(81);
    expect(precipitation).toBe(1.8);
  });
});
