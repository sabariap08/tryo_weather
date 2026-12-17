import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_ENDPOINTS } from '../../endpoints/api-endpoints';
import { AuthService } from '../../services/auth.service';
import { CalendarPageComponent } from './calendar-page';

describe('CalendarPageComponent', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [CalendarPageComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  function flushInitialCalendarRequests(): void {
    const holidayReq = httpMock.expectOne((r) => r.url === API_ENDPOINTS.calendar.holidays);
    holidayReq.flush({
      meta: { code: 200 },
      response: {
        holidays: [
          {
            name: 'Christmas Day',
            description: 'National holiday across the country.',
            primary_type: 'National holiday',
            date: { iso: '2026-12-25' },
          },
        ],
      },
    });

    const weatherReq = httpMock.expectOne((r) => r.url === API_ENDPOINTS.weather.forecast);
    weatherReq.flush({}, { status: 503, statusText: 'Offline in test' });
  }

  it('should default to All Month view, show Calendarific holidays, and complete date popup -> add -> success -> edit -> delete flow', async () => {
    const fixture = TestBed.createComponent(CalendarPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    flushInitialCalendarRequests();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.month-card').length).toBe(12);
    expect(el.querySelector('.legend-tip')?.textContent).toContain('1 holidays loaded');
    expect(el.querySelector('#allMonthsTabBtn')?.classList.contains('is-active')).toBe(true);
    expect(el.querySelector('#currentMonthRadioLabel')?.classList.contains('is-blurred')).toBe(true);
    expect(el.querySelector('input[name="calendarViewMode"]')).toBeNull();

    // Click December 2026 month card header to expand single month view
    const monthHeaders = el.querySelectorAll('.month-card-header');
    (monthHeaders[11] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#singleMonthSection')).toBeTruthy();
    expect(el.querySelector('#currentMonthRadioLabel')?.textContent?.trim()).toBe('December');
    expect(el.querySelector('#currentMonthRadioLabel')?.classList.contains('is-active')).toBe(true);
    expect(el.querySelector('#allMonthsTabBtn')?.classList.contains('is-blurred')).toBe(true);
    expect(el.querySelector('#singleMonthSection')?.textContent).toContain('Christmas Day');

    // Step to Previous month -> November
    (el.querySelector('#prevNavBtn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#currentMonthRadioLabel')?.textContent?.trim()).toBe('November');

    // Step to Next month -> December
    (el.querySelector('#nextNavBtn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#currentMonthRadioLabel')?.textContent?.trim()).toBe('December');

    // Click date 2026-12-16 to open Date Details Popup
    const dec16Btn = el.querySelector('button[aria-label="2026-12-16"]') as HTMLButtonElement;
    dec16Btn.click();
    fixture.detectChanges();
    expect(el.querySelector('#datePopupModal')).toBeTruthy();
    expect(el.querySelector('#datePopupTitle')?.textContent?.trim()).toBe('December 16, 2026');

    // Click New Entry -> Add Modal
    (el.querySelector('#popupNewEntryBtn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#addModal')).toBeTruthy();
    expect(el.querySelector('input[name="entryType"]')).toBeNull();
    expect(el.querySelector('.type-pills-grid')?.textContent).not.toContain('Daily Diary');
    expect(el.querySelector('.custom-color-dot')).toBeTruthy();

    // Open Material Date & Time pickers
    (el.querySelector('#entryDate') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.mat-days-grid')).toBeTruthy();
    (el.querySelector('#entryTime') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.material-time-popover')).toBeTruthy();
    (el.querySelector('.material-time-popover .mat-footer-done') as HTMLButtonElement).click();
    fixture.detectChanges();

    // Fill title and submit
    const titleInput = el.querySelector('#entryTitle') as HTMLInputElement;
    titleInput.value = 'Aurora Watch';
    titleInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (el.querySelector('#saveEntryBtn') as HTMLButtonElement).click();
    fixture.detectChanges();

    // Entry Saved Success Modal should appear
    expect(el.querySelector('#successModal')).toBeTruthy();
    expect(el.querySelector('#successModalTitle')?.textContent?.trim()).toBe(
      'Entry Saved Successfully',
    );
    expect(el.querySelector('.success-summary-box')?.textContent).toContain('Aurora Watch');

    // Close success modal -> back to calendar with details panel visible
    (el.querySelector('#closeSuccessModalBtn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#successModal')).toBeNull();
    expect(el.querySelector('#dateDetailsPanel')?.textContent).toContain('Aurora Watch');

    // Click Edit on an entry -> Edit Modal with Delete button
    const editButtons = el.querySelectorAll('.edit-pill-btn');
    expect(editButtons.length).toBeGreaterThan(0);
    (editButtons[0] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#addModalTitle')?.textContent?.trim()).toBe('Edit Calendar Entry');
    expect(el.querySelector('#deleteEntryBtn')).toBeTruthy();

    // Delete entry
    (el.querySelector('#deleteEntryBtn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('#addModal')).toBeNull();
  });

  it('should enforce Google Terms checklist before enabling Continue with Google', async () => {
    const fixture = TestBed.createComponent(CalendarPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    flushInitialCalendarRequests();
    fixture.detectChanges();

    const authService = TestBed.inject(AuthService);
    const signInSpy = vi.spyOn(authService, 'signInWithGoogle').mockImplementation(async () => {
      const mockUser = {
        uid: 'uid-456',
        name: 'Asha',
        email: 'asha@example.com',
        photoURL: null,
      };
      authService.user.set(mockUser);
      return mockUser;
    });

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('#googleConnectBtn') as HTMLButtonElement).click();
    fixture.detectChanges();

    const continueBtn = el.querySelector('#continueGoogleBtn') as HTMLButtonElement;
    expect(continueBtn.disabled).toBe(true);

    const checkboxes = el.querySelectorAll('.google-term-checkbox') as NodeListOf<HTMLInputElement>;
    expect(checkboxes.length).toBe(3);
    checkboxes.forEach((cb) => cb.click());
    fixture.detectChanges();

    expect(continueBtn.disabled).toBe(false);
    continueBtn.click();
    await Promise.resolve();
    fixture.detectChanges();

    expect(signInSpy).toHaveBeenCalledTimes(1);
    expect(el.querySelector('#googleTermsModal')).toBeNull();
    expect(el.querySelector('#googleConnectLabel')?.textContent?.trim()).toBe('Google: Asha');
  });
});
