export type DiaryMood = 'Calm' | 'Inspired' | 'Grateful' | 'Reflective' | 'Focused';

export interface DailyDiaryEntry {
  date: string; // YYYY-MM-DD
  title: string;
  content: string;
  mood: DiaryMood;
  updatedAt: string; // ISO timestamp
}

export const DIARY_MOODS: readonly DiaryMood[] = [
  'Calm',
  'Inspired',
  'Grateful',
  'Reflective',
  'Focused',
];
