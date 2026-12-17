import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express, { type Request, type Response } from 'express';
import { join } from 'node:path';

const browserDistFolder = join(import.meta.dirname, '../browser');

const weatherApiBaseUrl = 'https://api.weatherapi.com/v1';
const apiNinjasBaseUrl = 'https://api.api-ninjas.com/v1';
const calendarificBaseUrl = 'https://calendarific.com/api/v2';
const weatherApiKey =
  process.env['WEATHER_API_KEY'] ?? '2543cdfe58c64538b7375753262609';
const apiNinjasKey =
  process.env['API_NINJAS_KEY'] ?? 'FKs3uFl14eq0sriKja0Qbb1HJg7LMly5mg9l0fui';
const calendarificApiKey =
  process.env['CALENDARIFIC_API_KEY'] ?? '1akLLpyQFcCzDrsR7iEjZLdNA3JmJDHI';

const app = express();
const angularApp = new AngularNodeAppEngine();

function readQueryValue(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }
  return null;
}

function invalidRequest(res: Response, message: string): void {
  res.status(400).json({ error: { code: 1008, message } });
}

function serverError(res: Response): void {
  res.status(500).json({ error: { code: 1008, message: 'API credentials are not configured.' } });
}

async function proxyJsonRequest(
  res: Response,
  url: URL,
  headers: Record<string, string> = {},
): Promise<void> {
  try {
    const response = await fetch(url, { headers });
    const body = await response.text();
    const contentType = response.headers.get('content-type') ?? 'application/json';
    res.status(response.status).type(contentType).send(body);
  } catch {
    res
      .status(502)
      .json({ error: { code: 1008, message: 'The upstream service is temporarily unavailable.' } });
  }
}

app.get('/api/weather/forecast', (req: Request, res: Response) => {
  const query = readQueryValue(req.query['q'])?.trim() ?? '';
  const daysRaw = readQueryValue(req.query['days']) ?? '3';
  const days = Number(daysRaw);

  if (!query || query.length > 120 || !/^[\p{L}\p{N}.,:'()\/\-\s]+$/u.test(query)) {
    invalidRequest(res, 'Enter a valid city, region, or coordinate query.');
    return;
  }
  if (!Number.isInteger(days) || days < 1 || days > 7) {
    invalidRequest(res, 'Forecast day count must be between 1 and 7.');
    return;
  }
  if (!weatherApiKey) {
    serverError(res);
    return;
  }

  const url = new URL(`${weatherApiBaseUrl}/forecast.json`);
  url.searchParams.set('key', weatherApiKey);
  url.searchParams.set('q', query);
  url.searchParams.set('days', String(days));

  void proxyJsonRequest(res, url);
});

app.get('/api/weather/history', (req: Request, res: Response) => {
  const query = readQueryValue(req.query['q'])?.trim() ?? '';
  const dt = readQueryValue(req.query['dt']) ?? '';
  const endDt = readQueryValue(req.query['end_dt'])?.trim() ?? '';
  const isoDate = /^\d{4}-\d{2}-\d{2}$/;

  if (!query || query.length > 120 || !/^[\p{L}\p{N}.,:'()\/\-\s]+$/u.test(query)) {
    invalidRequest(res, 'Enter a valid city, region, or coordinate query.');
    return;
  }
  if (!isoDate.test(dt) || (endDt && !isoDate.test(endDt))) {
    invalidRequest(res, 'Enter a valid historical date range.');
    return;
  }
  if (!weatherApiKey) {
    serverError(res);
    return;
  }

  const url = new URL(`${weatherApiBaseUrl}/history.json`);
  url.searchParams.set('key', weatherApiKey);
  url.searchParams.set('q', query);
  url.searchParams.set('dt', dt);
  if (endDt) {
    url.searchParams.set('end_dt', endDt);
  }

  void proxyJsonRequest(res, url);
});

app.get('/api/quotes', (_req: Request, res: Response) => {
  if (!apiNinjasKey) {
    serverError(res);
    return;
  }

  void proxyJsonRequest(res, new URL(`${apiNinjasBaseUrl}/quotes`), {
    'X-Api-Key': apiNinjasKey,
  });
});

app.get('/api/calendar/holidays', (req: Request, res: Response) => {
  const country = (readQueryValue(req.query['country']) ?? 'IN').trim().toUpperCase();
  const yearRaw = readQueryValue(req.query['year']) ?? String(new Date().getFullYear());
  const year = Number(yearRaw);
  const type = (readQueryValue(req.query['type']) ?? 'national').trim().toLowerCase();

  if (!/^[A-Z]{2}$/.test(country)) {
    invalidRequest(res, 'Country must be a valid 2-letter ISO code.');
    return;
  }
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    invalidRequest(res, 'Year must be between 2000 and 2100.');
    return;
  }
  if (!['national', 'local', 'religious', 'observance'].includes(type)) {
    invalidRequest(res, 'Holiday type must be national, local, religious, or observance.');
    return;
  }
  if (!calendarificApiKey) {
    serverError(res);
    return;
  }

  const url = new URL(`${calendarificBaseUrl}/holidays`);
  url.searchParams.set('api_key', calendarificApiKey);
  url.searchParams.set('country', country);
  url.searchParams.set('year', String(year));
  url.searchParams.set('type', type);

  void proxyJsonRequest(res, url);
});

app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }

    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);
