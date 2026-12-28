import { Component } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { StorageService } from '../services/storage.service';
import { MealService } from '../services/meal.service';
import { ToastService } from '../services/toast.service';
import { environment } from '../../environments/environment';
import { AuthService } from '../services/auth.service';
import { SettingsService } from '../services/settings.service';
import { PushService } from '../services/push.service';

@Component({
  selector: 'app-login',
  templateUrl: './login.page.html',
  styleUrls: ['./login.page.scss'],
  standalone: false,
})
export class LoginPage {
  step: 1 | 2 = 1;
  email = '';
  otp = '';
  sending = false;
  verifying = false;

  private apiUrl = environment.apiUrl;

  constructor(
    private modalCtrl: ModalController,
    private storageService: StorageService,
    private mealService: MealService,
    private toastService: ToastService,
    private http: HttpClient,
    private authService: AuthService,
    private settingsService: SettingsService,
    private pushService: PushService,
  ) {}

  async sendOtp(): Promise<void> {
    const email = this.email.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      this.toastService.warning('Enter a valid email address');
      return;
    }
    this.sending = true;
    try {
      await firstValueFrom(
        this.http.post(`${this.apiUrl}/auth/send-otp`, { email }),
      );
      this.step = 2;
      this.otp = '';
      this.toastService.success('Code sent', { detail: email, icon: 'mail-outline' });
    } catch (err: any) {
      this.toastService.error("Couldn't send the code", { detail: err?.error?.error || 'Check your connection', action: { label: 'Retry', handler: () => this.sendOtp() } });
    } finally {
      this.sending = false;
    }
  }

  async verifyOtp(): Promise<void> {
    const otp = String(this.otp).trim();
    if (!otp || otp.length !== 6) {
      this.toastService.warning('Enter the 6-digit code', { detail: "It's in the email we just sent" });
      return;
    }
    this.verifying = true;
    try {
      const response = await firstValueFrom(
        this.http.post<{ success: boolean; token: string }>(`${this.apiUrl}/auth/verify-otp`, {
          email: this.email.trim().toLowerCase(),
          otp,
        }),
      );
      if (!response.token) throw new Error('No authentication token returned');
      const email = this.email.trim().toLowerCase();
      await this.authService.saveSession(email, response.token);
      this.storageService.setUserEmail(email);
      // This phone's copy was another account's: wipe it and start the app
      // fresh, so nothing of theirs stays on screen or gets saved into this one.
      if (await this.storageService.claimFor(email)) {
        window.location.replace('/');
        return;
      }
      await this.mealService.reloadAfterLogin();
      await this.settingsService.reload().catch(() => undefined); // this account's settings, not the last one's
      void this.pushService.refresh(); // reminders on for this account: this phone gets them
      this.toastService.success("You're signed in");
      await this.modalCtrl.dismiss({ success: true });
    } catch (err: any) {
      this.toastService.error("That code didn't work", { detail: err?.error?.error || 'It may have expired. Send a new one.' });
    } finally {
      this.verifying = false;
    }
  }

  backToEmail(): void {
    this.step = 1;
    this.otp = '';
  }
}
