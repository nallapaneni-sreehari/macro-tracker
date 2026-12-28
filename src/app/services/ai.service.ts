import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../environments/environment';

export interface AIParsedItem {
  name: string;
  servingSize: number;
  servingUnit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  sodium: number;
}

/** One food from a spoken or typed meal, with the words it came from. */
export interface SpokenItem {
  name: string;
  /** The words in the text this food came from ("two idlis"). */
  phrase: string;
  portionCount: number;
  portionUnit: string;
  grams: number;
  unit: 'g' | 'ml';
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  sodium: number;
  /** The amount was vague ("half a plate"): ask before trusting it. */
  unsure: boolean;
  /** Amounts the person may have meant; factor scales grams and macros. */
  options: { label: string; factor: number }[];
}

@Injectable({ providedIn: 'root' })
export class AiService {
  private apiUrl = `${environment.apiUrl}/ai`;

  constructor(private http: HttpClient) {}

  /** "two idlis with sambar" → foods with amounts and macros, plus the meal if the text names one. */
  parseSpoken(text: string): Promise<{ meal: string | null; items: SpokenItem[] }> {
    return firstValueFrom(this.http.post<{ meal: string | null; items: SpokenItem[] }>(`${this.apiUrl}/parse-spoken`, { text }));
  }

  /** Turn a voice recording into text (OpenAI transcription, tuned for food names). */
  async transcribe(audio: Blob, mime: string): Promise<string> {
    const data = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(audio);
    });
    const res = await firstValueFrom(
      this.http.post<{ text: string }>(`${this.apiUrl}/transcribe`, { audio: data, mime }).pipe(timeout(25000)),
    );
    return res.text || '';
  }

  async parseRecipe(text: string): Promise<AIParsedItem[]> {
    const res = await firstValueFrom(
      this.http.post<{ items: AIParsedItem[] }>(`${this.apiUrl}/parse-recipe`, { text })
    );
    return res.items;
  }
}
