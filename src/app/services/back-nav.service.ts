import { Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { NavController } from '@ionic/angular';

/**
 * "Back" for the pages that sit above the tabs. Ionic keeps Meal and Add food
 * in separate stacks from the tab they were opened from, so a plain pop can't
 * find the way back. The order is fixed instead:
 *   Add food → its meal → where the meal was opened (History, else Today).
 *   Journal → Today.
 * The meal's origin rides along as ?from=history.
 * Used by the pages' back buttons and the phone's Back button alike.
 */
@Injectable({ providedIn: 'root' })
export class BackNavService {
  constructor(private router: Router, private navCtrl: NavController) {}

  /** Goes back one level from a meal or add-food page. False on any other page. */
  async back(): Promise<boolean> {
    const tree = this.router.parseUrl(this.router.url);
    const segs = tree.root.children['primary']?.segments.map((s) => s.path) || [];
    const from = tree.queryParams['from'] === 'history' ? 'history' : null;
    const query = from ? { from } : {};

    if (segs[0] === 'tabs' && segs[1] === 'add-food' && segs.length >= 4) {
      await this.navCtrl.navigateBack(['/tabs/meal', segs[2], segs[3]], { queryParams: query });
      return true;
    }
    if (segs[0] === 'tabs' && segs[1] === 'journal') {
      await this.navCtrl.navigateBack(['/tabs/today']);
      return true;
    }
    if (segs[0] === 'tabs' && segs[1] === 'meal') {
      await this.navCtrl.navigateBack([from === 'history' ? '/tabs/history' : '/tabs/today']);
      return true;
    }
    return false;
  }
}
