import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Capacitor } from '@capacitor/core';

@Component({
  selector: 'app-banner',
  templateUrl: './app-banner.component.html',
  styleUrls: ['./app-banner.component.scss'],
  standalone: false,
})
export class AppBannerComponent implements OnInit, OnDestroy {
  visible = false;
  readonly apkUrl =
    'https://github.com/nallapaneni-sreehari/macro-tracker/releases/download/release-v1.0/MacroTracker.apk';

  private observer?: ResizeObserver;

  @ViewChild('bar') set bar(el: ElementRef<HTMLElement> | undefined) {
    this.observer?.disconnect();
    if (!el) { this.setHeight(0); return; }
    this.setHeight(el.nativeElement.offsetHeight);
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.setHeight(el.nativeElement.offsetHeight));
      this.observer.observe(el.nativeElement);
    }
  }

  ngOnInit(): void {
    // Only show on web browser, not on native Capacitor app
    if (!Capacitor.isNativePlatform()) {
      const dismissed = sessionStorage.getItem('app-banner-dismissed');
      this.visible = !dismissed;
    }
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.setHeight(0);
  }

  dismiss(): void {
    this.visible = false;
    sessionStorage.setItem('app-banner-dismissed', '1');
  }

  /** Publishes the banner height so the app shell sits below it (see global.scss). */
  private setHeight(px: number): void {
    document.documentElement.style.setProperty('--app-banner-h', `${px}px`);
  }
}
