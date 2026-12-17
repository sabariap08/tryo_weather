import { Routes } from '@angular/router';
import { CalendarPageComponent } from './components/calendar-page/calendar-page';
import { WeatherDashboardComponent } from './components/weather-dashboard/weather-dashboard';

export const routes: Routes = [
  {
    path: '',
    component: WeatherDashboardComponent,
    title: 'Antigravity Weather — Adaptive',
  },
  {
    path: 'calendar',
    component: CalendarPageComponent,
    title: 'Antigravity Calendar',
  },
  {
    path: '**',
    redirectTo: '',
  },
];
