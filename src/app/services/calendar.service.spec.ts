import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_ENDPOINTS } from '../endpoints/api-endpoints';
import { CalendarService } from './calendar.service';

describe('CalendarService', () => {
  let service: CalendarService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CalendarService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should provide seeded entries and highlights', () => {
    const dec16 = service.getEntriesForDate('2026-12-16');
    expect(dec16.length).toBe(2);
    expect(service.getHighlightForDate('2026-12-16')).toBe('#EDE9FE');
  });

  it('should fetch and map Calendarific holidays via /api/calendar/holidays', () => {
    let loadedCount = 0;
    service.loadHolidays('IN', 2026).subscribe((list) => {
      loadedCount = list.length;
    });

    const req = httpMock.expectOne((r) => r.url === API_ENDPOINTS.calendar.holidays);
    expect(req.request.params.get('country')).toBe('IN');
    expect(req.request.params.get('year')).toBe('2026');
    expect(req.request.params.get('type')).toBe('national');

    req.flush({
      meta: { code: 200 },
      response: {
        holidays: [
          {
            name: 'Republic Day',
            description: 'Commemorates the adoption of the Constitution of India.',
            primary_type: 'Gazetted Holiday',
            type: ['National holiday'],
            locations: 'All',
            date: { iso: '2026-01-26' },
          },
          {
            name: 'Regional State Day',
            description: 'State-only holiday that should be filtered out.',
            primary_type: 'State Holiday',
            type: ['Local holiday'],
            locations: 'SK',
            date: { iso: '2026-05-16' },
          },
          {
            name: 'Christmas Day',
            description: 'Annual festival commemorating the birth of Jesus Christ.',
            primary_type: 'Gazetted Holiday',
            type: ['National holiday'],
            locations: 'All',
            date: { iso: '2026-12-25' },
          },
        ],
      },
    });

    expect(loadedCount).toBe(2);
    expect(service.getHolidaysForDate('2026-01-26')[0]?.name).toBe('Republic Day');
    expect(service.getHolidaysForDate('2026-05-16').length).toBe(0);
    expect(service.getHighlightForDate('2026-12-25')).toBe('#FFE4E6');
  });

  it('should add, update (including date move), and delete an entry', () => {
    const created = service.addEntry({
      type: 'todo',
      date: '2026-12-18',
      time: '11:00',
      title: 'Pack winter coat',
      details: 'For Reykjavik trip',
    });

    expect(service.getEntriesForDate('2026-12-18').some((e) => e.id === created.id)).toBe(true);

    service.updateEntry('2026-12-18', created.id, {
      type: 'event',
      date: '2026-12-19',
      time: '12:00',
      title: 'Airport transfer',
      details: 'Updated details',
    });

    expect(service.getEntriesForDate('2026-12-18').some((e) => e.id === created.id)).toBe(false);
    const moved = service.getEntriesForDate('2026-12-19').find((e) => e.id === created.id);
    expect(moved?.type).toBe('event');
    expect(moved?.title).toBe('Airport transfer');

    service.deleteEntry('2026-12-19', created.id);
    expect(service.getEntriesForDate('2026-12-19').some((e) => e.id === created.id)).toBe(false);
  });

  it('should compute accessible contrast text color for custom highlights', () => {
    expect(service.getContrastTextColor('#FFE4E6')).toBe('#0F2942');
    expect(service.getContrastTextColor('#0F2942')).toBe('#FFFFFF');
  });
});
