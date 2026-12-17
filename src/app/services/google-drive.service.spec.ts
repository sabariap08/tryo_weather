import { TestBed } from '@angular/core/testing';
import { AuthService } from './auth.service';
import { DRIVE_DATA_FILENAME, GoogleDriveService } from './google-drive.service';

describe('GoogleDriveService', () => {
  let service: GoogleDriveService;
  let authService: AuthService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(GoogleDriveService);
    authService = TestBed.inject(AuthService);
    authService.driveAccessToken.set('mock-drive-token');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should create one single antigravity-data.json file and PATCH it on subsequent updates', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // 1. Folder search -> empty
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      // 2. Folder create -> returns folderId
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'folder-123',
            name: 'Antigravity Weather',
            webViewLink: 'https://drive.google.com/drive/folders/folder-123',
          }),
          { status: 200 },
        ),
      )
      // 3. Data file search -> empty
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      // 4. First upload (POST) -> creates single antigravity-data.json
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'file-single-1',
            name: DRIVE_DATA_FILENAME,
            webViewLink: 'https://drive.google.com/file/d/file-single-1/view',
          }),
          { status: 200 },
        ),
      )
      // 5. Legacy cleanup search (daily-diary.json) -> empty
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      // 6. Legacy cleanup search (calendar-data.json) -> empty
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      // 7. Second save (concurrent or subsequent) -> PATCHes existing file-single-1 directly
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'file-single-1',
            name: DRIVE_DATA_FILENAME,
          }),
          { status: 200 },
        ),
      );

    // Trigger two concurrent section saves
    const [ok1, ok2] = await Promise.all([
      service.saveSection({ calendar: { entriesByDate: {}, dateHighlights: {} } }),
      service.saveSection({ diary: { entriesByDate: {} } }),
    ]);

    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(service.folderId()).toBe('folder-123');
    expect(service.dataFileId()).toBe('file-single-1');
    expect(service.driveStatus()).toBe('synced');
    expect(fetchSpy).toHaveBeenCalledTimes(7);

    // Verify 4th call was POST (create) and 7th call was PATCH (in-place update on same fileId)
    expect(fetchSpy.mock.calls[3]?.[1]?.method).toBe('POST');
    expect(String(fetchSpy.mock.calls[6]?.[0])).toContain('file-single-1');
    expect(fetchSpy.mock.calls[6]?.[1]?.method).toBe('PATCH');
  });
});
