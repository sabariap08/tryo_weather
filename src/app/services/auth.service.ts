import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import type { User } from 'firebase/auth';
import { FirebaseService } from './firebase.service';

export interface GoogleUser {
  uid: string;
  name: string;
  email: string | null;
  photoURL: string | null;
}

const GOOGLE_USER_STORAGE_KEY = 'antigravity_google_user_v1';
const DRIVE_TOKEN_STORAGE_KEY = 'antigravity_drive_token_v1';
export const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly firebaseService = inject(FirebaseService);

  readonly user = signal<GoogleUser | null>(null);
  readonly driveAccessToken = signal<string | null>(null);
  readonly signingIn = signal<boolean>(false);
  readonly authError = signal<string | null>(null);
  readonly isAuthenticated = computed(() => this.user() !== null);
  readonly hasDriveAccess = computed(() => this.driveAccessToken() !== null);
  readonly displayName = computed(() => this.user()?.name ?? null);
  readonly uid = computed(() => this.user()?.uid ?? null);

  private initialized = false;

  hydrateFromStorage(): void {
    if (this.initialized || !isPlatformBrowser(this.platformId)) {
      return;
    }
    this.initialized = true;

    try {
      const raw = localStorage.getItem(GOOGLE_USER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<GoogleUser>;
        if (parsed.uid && parsed.name?.trim()) {
          this.user.set({
            uid: parsed.uid,
            name: parsed.name.trim(),
            email: parsed.email?.trim() || null,
            photoURL: parsed.photoURL || null,
          });
        }
      }

      const rawToken = sessionStorage.getItem(DRIVE_TOKEN_STORAGE_KEY);
      if (rawToken) {
        const parsedToken = JSON.parse(rawToken) as { token?: string; expiresAt?: number };
        if (parsedToken.token && (!parsedToken.expiresAt || Date.now() < parsedToken.expiresAt)) {
          this.driveAccessToken.set(parsedToken.token);
        } else {
          sessionStorage.removeItem(DRIVE_TOKEN_STORAGE_KEY);
        }
      }
    } catch {
      // Ignore storage errors
    }

    void this.attachAuthListener();
  }

  async signInWithGoogle(): Promise<GoogleUser | null> {
    if (!isPlatformBrowser(this.platformId)) return null;

    this.signingIn.set(true);
    this.authError.set(null);

    try {
      const [auth, { GoogleAuthProvider, signInWithPopup, signInWithRedirect }] =
        await Promise.all([this.firebaseService.getAuth(), import('firebase/auth')]);

      if (!auth) {
        throw new Error('Firebase Authentication is not available in this environment.');
      }

      const provider = new GoogleAuthProvider();
      provider.addScope(GOOGLE_DRIVE_FILE_SCOPE);
      provider.setCustomParameters({ prompt: 'select_account' });

      try {
        const credential = await signInWithPopup(auth, provider);
        const oauthCred = GoogleAuthProvider.credentialFromResult(credential);
        if (oauthCred?.accessToken) {
          this.storeDriveToken(oauthCred.accessToken);
        }
        return this.applyFirebaseUser(credential.user);
      } catch (popupErr: unknown) {
        if (this.extractFirebaseCode(popupErr) === 'auth/popup-blocked') {
          await signInWithRedirect(auth, provider);
          return null;
        }
        throw popupErr;
      }
    } catch (err: unknown) {
      this.authError.set(this.formatAuthError(err));
      return null;
    } finally {
      this.signingIn.set(false);
    }
  }

  async signOut(): Promise<void> {
    this.authError.set(null);
    this.clearLocalUser();

    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const [auth, { signOut }] = await Promise.all([
        this.firebaseService.getAuth(),
        import('firebase/auth'),
      ]);
      if (auth) {
        await signOut(auth);
      }
    } catch {
      // Local state already cleared
    }
  }

  clearDriveToken(): void {
    this.driveAccessToken.set(null);
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      sessionStorage.removeItem(DRIVE_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  clearError(): void {
    this.authError.set(null);
  }

  private async attachAuthListener(): Promise<void> {
    try {
      const [auth, { GoogleAuthProvider, getRedirectResult, onAuthStateChanged }] =
        await Promise.all([this.firebaseService.getAuth(), import('firebase/auth')]);
      if (!auth) return;

      void getRedirectResult(auth)
        .then((cred) => {
          if (cred?.user) {
            const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
            if (oauthCred?.accessToken) {
              this.storeDriveToken(oauthCred.accessToken);
            }
            this.applyFirebaseUser(cred.user);
          }
        })
        .catch((err: unknown) => {
          this.authError.set(this.formatAuthError(err));
        });

      onAuthStateChanged(auth, (fbUser) => {
        if (fbUser) {
          this.applyFirebaseUser(fbUser);
        } else {
          this.clearLocalUser();
        }
      });
    } catch {
      // Ignore Firebase initialization errors in restricted environments
    }
  }

  private storeDriveToken(token: string): void {
    this.driveAccessToken.set(token);
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      // Google OAuth access tokens typically last 60 minutes; cache for 50 minutes
      const payload = { token, expiresAt: Date.now() + 50 * 60 * 1000 };
      sessionStorage.setItem(DRIVE_TOKEN_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }

  private applyFirebaseUser(fbUser: User): GoogleUser {
    const resolvedName =
      fbUser.displayName?.trim() || fbUser.email?.split('@')[0] || 'Google User';

    const googleUser: GoogleUser = {
      uid: fbUser.uid,
      name: resolvedName,
      email: fbUser.email ?? null,
      photoURL: fbUser.photoURL ?? null,
    };

    this.user.set(googleUser);
    this.persistLocalUser(googleUser);
    return googleUser;
  }

  private persistLocalUser(googleUser: GoogleUser): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.setItem(GOOGLE_USER_STORAGE_KEY, JSON.stringify(googleUser));
    } catch {
      // Ignore storage errors
    }
  }

  private clearLocalUser(): void {
    this.user.set(null);
    this.clearDriveToken();
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.removeItem(GOOGLE_USER_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  private extractFirebaseCode(err: unknown): string {
    if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
      return err.code;
    }
    return '';
  }

  private formatAuthError(err: unknown): string {
    const code = this.extractFirebaseCode(err);
    switch (code) {
      case 'auth/configuration-not-found':
        return 'Firebase Authentication is not initialized yet. Open Firebase Console (rightknow) → Build → Authentication → click "Get started" and enable Google.';
      case 'auth/operation-not-allowed':
        return 'Google Sign-In is not enabled in your Firebase Console (Authentication → Sign-in method → Google).';
      case 'auth/unauthorized-domain':
        return 'This domain is not authorized in Firebase Console (Authentication → Settings → Authorized domains).';
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return 'Sign-in popup was closed before completing.';
      case 'auth/network-request-failed':
        return 'Network error while contacting Google Authentication.';
      default:
        return err instanceof Error
          ? err.message
          : 'Unable to sign in with Google right now.';
    }
  }
}
