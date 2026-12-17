export interface QuoteApiResponse {
  quote: string;
  author: string;
  category?: string;
}

export interface DailyQuote {
  quote: string;
  author: string;
  category: string | null;
}
