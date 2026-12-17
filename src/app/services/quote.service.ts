import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, throwError } from 'rxjs';
import { API_ENDPOINTS } from '../endpoints/api-endpoints';
import { DailyQuote, QuoteApiResponse } from '../models/quote.model';

@Injectable({
  providedIn: 'root',
})
export class QuoteService {
  private readonly http = inject(HttpClient);

  /**
   * Fetches a quote from API Ninjas using the centralized endpoint and X-Api-Key header.
   */
  getDailyQuote(): Observable<DailyQuote> {
    return this.http
      .get<QuoteApiResponse | QuoteApiResponse[]>(API_ENDPOINTS.ninjas.quotes)
      .pipe(
        map((response) => {
          const item = Array.isArray(response) ? response[0] : response;
          if (!item || !item.quote) {
            throw new Error('No quote was returned by the quote service.');
          }

          return {
            quote: item.quote.trim(),
            author: item.author?.trim() || 'Unknown',
            category: item.category?.trim() || null,
          };
        }),
        catchError((error: unknown) => throwError(() => new Error(this.extractQuoteError(error)))),
      );
  }

  private extractQuoteError(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 401 || error.status === 403) {
        return 'Quote service authentication failed. Verify the API Ninjas key.';
      }
      if (error.status === 429) {
        return 'Quote service rate limit reached. Please try again shortly.';
      }
      if (error.status === 0) {
        return 'Unable to reach the quote service. Check your network connection.';
      }
      return `Unable to load quote (HTTP ${error.status}).`;
    }

    if (error instanceof Error) {
      return error.message;
    }

    return 'Unable to load the Quote of the Day.';
  }
}
