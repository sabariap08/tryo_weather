import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import type { FirebaseApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import { environment } from '../../environments/environment';

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {
  private readonly platformId = inject(PLATFORM_ID);

  private appPromise: Promise<FirebaseApp | null> | null = null;
  private authPromise: Promise<Auth | null> | null = null;
  private firestorePromise: Promise<Firestore | null> | null = null;

  get isSupported(): boolean {
    return isPlatformBrowser(this.platformId);
  }

  getApp(): Promise<FirebaseApp | null> {
    if (!this.isSupported) return Promise.resolve(null);
    if (!this.appPromise) {
      this.appPromise = import('firebase/app').then(({ getApp, getApps, initializeApp }) =>
        getApps().length > 0 ? getApp() : initializeApp({ ...environment.firebase }),
      );
    }
    return this.appPromise;
  }

  getAuth(): Promise<Auth | null> {
    if (!this.isSupported) return Promise.resolve(null);
    if (!this.authPromise) {
      this.authPromise = Promise.all([this.getApp(), import('firebase/auth')]).then(
        ([app, { getAuth }]) => (app ? getAuth(app) : null),
      );
    }
    return this.authPromise;
  }

  getFirestore(): Promise<Firestore | null> {
    if (!this.isSupported) return Promise.resolve(null);
    if (!this.firestorePromise) {
      this.firestorePromise = Promise.all([this.getApp(), import('firebase/firestore')]).then(
        ([app, { getFirestore }]) => (app ? getFirestore(app) : null),
      );
    }
    return this.firestorePromise;
  }
}
