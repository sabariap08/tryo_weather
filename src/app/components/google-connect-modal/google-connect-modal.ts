import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { AuthService, GoogleUser } from '../../services/auth.service';

@Component({
  selector: 'app-google-connect-modal',
  templateUrl: './google-connect-modal.html',
  styleUrl: './google-connect-modal.scss',
})
export class GoogleConnectModalComponent {
  private readonly authService = inject(AuthService);

  readonly open = input(false);
  readonly closed = output<void>();
  readonly authenticated = output<GoogleUser>();

  protected readonly termAgreePolicy = signal(false);
  protected readonly termAgreeCloud = signal(false);
  protected readonly termAgreeSync = signal(false);

  protected readonly signingIn = this.authService.signingIn;
  protected readonly authError = this.authService.authError;

  protected readonly canContinue = computed(
    () =>
      !this.signingIn() &&
      this.termAgreePolicy() &&
      this.termAgreeCloud() &&
      this.termAgreeSync(),
  );

  constructor() {
    effect(() => {
      if (this.open()) {
        this.termAgreePolicy.set(false);
        this.termAgreeCloud.set(false);
        this.termAgreeSync.set(false);
        this.authService.clearError();
      }
    });
  }

  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget && !this.signingIn()) {
      this.closed.emit();
    }
  }

  protected async onSubmit(): Promise<void> {
    if (!this.canContinue()) return;
    const user = await this.authService.signInWithGoogle();
    if (user) {
      this.authenticated.emit(user);
    }
  }
}
