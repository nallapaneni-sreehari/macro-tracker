import { Component, OnInit, OnDestroy, NgZone } from '@angular/core';
import { ModalController, NavController, Platform } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { distinctUntilChanged } from 'rxjs/operators';
import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { StorageService } from './services/storage.service';
import { ToastService } from './services/toast.service';
import { LoginPage } from './login/login.page';
import { BackNavService } from './services/back-nav.service';
import { AuthService } from './services/auth.service';
import { PushService } from './services/push.service';
import { WidgetService } from './services/widget.service';
import { AppUpdateService } from './services/app-update.service';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  styleUrls: ['app.component.scss'],
  standalone: false,
})
export class AppComponent implements OnInit, OnDestroy {
  private offlineToastId: string | null = null;
  private lastBackAt = 0;
  private connectSub?: Subscription;
  constructor(
    private modalCtrl: ModalController,
    private platform: Platform,
    private navCtrl: NavController,
    private backNav: BackNavService,
    private router: Router,
    private zone: NgZone,
    private storageService: StorageService,
    private toastService: ToastService,
    private authService: AuthService,
    private pushService: PushService,
    private widgetService: WidgetService,
    private appUpdate: AppUpdateService
  ) {
    this.initializeApp();
  }

  initializeApp(): void {
    this.platform.ready().then(async () => {
      // Dismiss launch splash screen
      if ((window as any).__removeSplash) {
        (window as any).__removeSplash();
      }
      // Restore email from persistent storage before checking login
      await this.authService.restoreSession();
      await this.storageService.restoreEmail();
      const email = this.storageService.getUserEmail();
      if (!this.authService.isAuthenticated() || !email) {
        this.promptForEmail();
      } else {
        await this.storageService.adoptOwner(email).catch(() => undefined);
      }
      this.registerBackButton();
      // Meal reminders (Android): listen for taps, refresh this phone's token on the server
      this.pushService.start().catch((err) => console.warn('[push] start failed', err));
      // Home screen widgets (Android): keep them current, open what their buttons ask for
      this.widgetService.start().catch((err) => console.warn('[widget] start failed', err));
      // In-app updates (Android): a newer version opens the What's new page with Update
      this.appUpdate.start().catch((err) => console.warn('[update] start failed', err));
    });
  }

  ngOnInit(): void {
    this.connectSub = this.storageService.serverReachable$
      .pipe(distinctUntilChanged())
      .subscribe(reachable => this.zone.run(() => this.onConnectivityChange(reachable)));
  }

  ngOnDestroy(): void {
    this.connectSub?.unsubscribe();
  }

  private onConnectivityChange(reachable: boolean): void {
    if (!reachable) {
      if (this.offlineToastId) return;
      this.offlineToastId = this.toastService.offline("You're offline", { detail: 'Changes sync when you\'re back' });
    } else {
      if (this.offlineToastId) {
        this.toastService.dismiss(this.offlineToastId);
        this.offlineToastId = null;
        this.toastService.success('Back online', { detail: 'All changes synced', icon: 'cloud-done-outline' });
      }
    }
  }

  /**
   * Android Back button / back gesture. Ionic first closes any open sheet,
   * dialog or modal (priority 100), then the open quick-add dial (60) or a
   * swiped meal row (50). Whatever is left comes here, above Ionic's own page
   * pop (0), so one press never does two things:
   *  - a modal that can't be dismissed (sign-in, loader) is on top: do nothing
   *  - Add food → its meal → History or Today (BackNavService)
   *  - any other page to go back to: go back
   *  - another tab: go to Today
   *  - Today: press twice within 2 s to leave the app
   */
  private registerBackButton(): void {
    this.platform.backButton.subscribeWithPriority(1, async () => {
      if (await this.modalCtrl.getTop()) return;
      if (await this.backNav.back()) return;
      if (await this.navCtrl.pop()) return;
      const path = this.router.url.split('?')[0];
      if (path !== '/tabs/today') {
        await this.navCtrl.navigateRoot('/tabs/today', { animated: false });
        return;
      }
      const now = Date.now();
      if (now - this.lastBackAt < 2000) {
        this.lastBackAt = 0;
        App.minimizeApp().catch(() => undefined);
        return;
      }
      this.lastBackAt = now;
      this.toastService.info('Press back again to exit', { icon: 'exit-outline', duration: 2000 });
    });
  }

  private async promptForEmail(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: LoginPage,
      backdropDismiss: false,
      cssClass: 'login-modal-fullscreen',
    });
    await modal.present();
  }
}

