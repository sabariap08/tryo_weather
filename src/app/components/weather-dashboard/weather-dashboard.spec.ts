import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_ENDPOINTS } from '../../endpoints/api-endpoints';
import { AuthService } from '../../services/auth.service';
import { WeatherDashboardComponent } from './weather-dashboard';

describe('WeatherDashboardComponent', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [WeatherDashboardComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should show live weather without Auto-Cycle and display name only after Google authentication', async () => {
    const fixture = TestBed.createComponent(WeatherDashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const weatherReq = httpMock.expectOne((r) => r.url === API_ENDPOINTS.weather.forecast);
    expect(weatherReq.request.params.get('q')).toBe('auto:ip');
    weatherReq.flush({
      location: {
        name: 'Bengaluru',
        region: 'Karnataka',
        country: 'India',
        lat: 12.97,
        lon: 77.59,
        tz_id: 'Asia/Kolkata',
        localtime_epoch: 1797325024,
        localtime: '2026-12-16 12:30',
      },
      current: {
        last_updated: '2026-12-16 12:15',
        temp_c: 26,
        is_day: 1,
        condition: { text: 'Sunny', icon: '', code: 1000 },
        wind_kph: 14,
        wind_dir: 'ENE',
        pressure_mb: 1015,
        precip_mm: 0,
        humidity: 44,
        feelslike_c: 27,
        vis_km: 10,
        uv: 6,
      },
      forecast: {
        forecastday: [
          {
            date: '2026-12-16',
            date_epoch: 1797292800,
            day: {
              maxtemp_c: 28,
              mintemp_c: 17,
              avgtemp_c: 22,
              totalprecip_mm: 0,
              avghumidity: 50,
              condition: { text: 'Sunny', icon: '', code: 1000 },
              uv: 6,
            },
            hour: [
              { time_epoch: 1797325200, time: '2026-12-16 13:00', temp_c: 26, condition: { text: 'Sunny', icon: '', code: 1000 } },
              { time_epoch: 1797328800, time: '2026-12-16 14:00', temp_c: 27, condition: { text: 'Sunny', icon: '', code: 1000 } },
              { time_epoch: 1797332400, time: '2026-12-16 15:00', temp_c: 28, condition: { text: 'Clear', icon: '', code: 1000 } },
              { time_epoch: 1797336000, time: '2026-12-16 16:00', temp_c: 27, condition: { text: 'Clear', icon: '', code: 1000 } },
            ],
          },
        ],
      },
    });

    const quoteReq = httpMock.expectOne(API_ENDPOINTS.ninjas.quotes);
    quoteReq.flush([
      { quote: 'Keep your face always toward the sunshine.', author: 'Walt Whitman' },
    ]);

    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('#autoCycleBtn')).toBeNull();
    expect(el.querySelectorAll('.weather-icon-orb .weather-svg').length).toBe(1);
    expect(el.querySelector('#anim-sunny')).toBeTruthy();
    expect(el.querySelector('#anim-rainy')).toBeNull();
    expect(el.querySelector('.greeting-name')?.textContent?.trim()).toBe('Greetings!');
    expect(el.querySelector('.greeting-kicker')).toBeNull();
    expect(el.querySelector('#locationPillText')?.textContent?.trim()).toBe('Bengaluru, India');
    expect(el.querySelector('#weatherTempBig')?.textContent?.trim()).toBe('26°C');
    expect(el.querySelector('#weatherQuoteText')?.textContent).toContain('sunshine');

    // Open Daily Diary from main page, save today's diary, and verify it appears in Past Diaries
    (el.querySelector('#openDailyDiaryBtn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#dailyDiaryModal')).toBeTruthy();

    const diaryTitle = el.querySelector('#diaryTitleInput') as HTMLInputElement;
    diaryTitle.value = 'Sunny Afternoon Walk';
    diaryTitle.dispatchEvent(new Event('input'));
    const diaryContent = el.querySelector('#diaryContentInput') as HTMLTextAreaElement;
    diaryContent.value = 'Clear skies and calm breeze.';
    diaryContent.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (el.querySelector('#saveDiaryBtn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.past-diaries-list')?.textContent).toContain('Sunny Afternoon Walk');

    (el.querySelector('#closeDiaryModalBtn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#dailyDiaryModal')).toBeNull();

    // Authenticate via Firebase AuthService and verify display name appears in greeting
    const authService = TestBed.inject(AuthService);
    const signInSpy = vi.spyOn(authService, 'signInWithGoogle').mockImplementation(async () => {
      const mockUser = {
        uid: 'uid-123',
        name: 'Sabarish',
        email: 'sabarish@example.com',
        photoURL: null,
      };
      authService.user.set(mockUser);
      return mockUser;
    });

    (el.querySelector('#dashboardGoogleAuthBtn') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(el.querySelector('#googleDisplayNameInput')).toBeNull();
    (el.querySelectorAll('.google-term-checkbox') as NodeListOf<HTMLInputElement>).forEach((cb) =>
      cb.click(),
    );
    fixture.detectChanges();

    (el.querySelector('#continueGoogleBtn') as HTMLButtonElement).click();
    await Promise.resolve();
    fixture.detectChanges();

    expect(signInSpy).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.greeting-kicker')?.textContent?.trim()).toBe('Greetings,');
    expect(el.querySelector('.greeting-name')?.textContent?.trim()).toBe('Sabarish');

    // Toggle units to Fahrenheit / mph
    const unitBtn = el.querySelector('#unitToggleBtn') as HTMLButtonElement;
    unitBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('#weatherTempBig')?.textContent?.trim()).toBe('79°F');

    // Open telemetry drawer
    const knowMoreBtn = el.querySelector('#knowMoreBtn') as HTMLButtonElement;
    knowMoreBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('#forecastDrawer')).toBeTruthy();
    expect(el.querySelector('#metricWind')?.textContent?.trim()).toBe('9 mph');

    // Close drawer
    const closeBtn = el.querySelector('#closeDrawerBtn') as HTMLButtonElement;
    closeBtn.click();
    fixture.detectChanges();
    expect(el.querySelector('#forecastDrawer')).toBeNull();
  });
});
