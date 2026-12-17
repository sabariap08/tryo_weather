export interface WeatherConditionApi {
  text: string;
  icon: string;
  code: number;
}

export interface WeatherLocationApi {
  name: string;
  region: string;
  country: string;
  lat: number;
  lon: number;
  tz_id: string;
  localtime_epoch: number;
  localtime: string;
}

export interface WeatherCurrentApi {
  last_updated: string;
  temp_c: number;
  is_day: number;
  condition: WeatherConditionApi;
  wind_kph: number;
  wind_dir: string;
  pressure_mb: number;
  precip_mm: number;
  humidity: number;
  feelslike_c: number;
  vis_km: number;
  uv: number;
}

export interface WeatherAstroApi {
  sunrise: string;
  sunset: string;
}

export interface WeatherDaySummaryApi {
  maxtemp_c: number;
  mintemp_c: number;
  avgtemp_c: number;
  totalprecip_mm: number;
  avghumidity: number;
  condition: WeatherConditionApi;
  uv: number;
}

export interface WeatherHourApi {
  time_epoch: number;
  time: string;
  temp_c: number;
  condition: WeatherConditionApi;
}

export interface WeatherForecastDayApi {
  date: string;
  date_epoch: number;
  day: WeatherDaySummaryApi;
  astro?: WeatherAstroApi;
  hour?: WeatherHourApi[];
}

export interface WeatherForecastResponseApi {
  location: WeatherLocationApi;
  current: WeatherCurrentApi;
  forecast?: {
    forecastday: WeatherForecastDayApi[];
  };
}

export interface WeatherHistoryResponseApi {
  location: WeatherLocationApi;
  forecast?: {
    forecastday: WeatherForecastDayApi[];
  };
}

export interface WeatherApiErrorBody {
  error?: {
    code?: number;
    message?: string;
  };
}

export type WeatherTone = 'sunny' | 'cloudy' | 'rainy' | 'storm' | 'snow' | 'night';

export interface WeatherLocation {
  name: string;
  region: string;
  country: string;
  displayName: string;
  localtime: string;
  lat: number;
  lon: number;
}

export interface HourlyWeatherSlot {
  time: string;
  cond: string;
  tempC: number;
}

export interface CurrentWeather {
  location: WeatherLocation;
  temperatureC: number;
  feelsLikeC: number;
  maxTempC: number;
  minTempC: number;
  precipMm: number;
  conditionText: string;
  conditionIconUrl: string;
  conditionCode: number;
  isDay: boolean;
  tone: WeatherTone;
  humidity: number;
  windKph: number;
  windDir: string;
  pressureMb: number;
  uvIndex: number;
  visibilityKm: number;
  sunrise: string | null;
  sunset: string | null;
  lastUpdated: string;
  hourlyForecast: HourlyWeatherSlot[];
}

export interface HistoricalWeatherDay {
  date: string;
  dayName: string;
  shortDate: string;
  maxTempC: number;
  minTempC: number;
  avgTempC: number;
  humidity: number | null;
  precipitationMm: number | null;
  conditionText: string;
  conditionIconUrl: string;
}

export type HistoricalDataStatus = 'available' | 'partial' | 'unavailable';

export interface HistoricalWeatherResult {
  days: HistoricalWeatherDay[];
  status: HistoricalDataStatus;
  dateRangeLabel: string;
  dataTypeLabel: string;
  notice: string | null;
}

export interface WeatherDashboardData {
  current: CurrentWeather;
  resolvedQuery: string;
}
