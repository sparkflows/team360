import { Pipe, PipeTransform } from '@angular/core';
import { hours } from '../../my-work/my-work-format';

/** {{ 1.5 | hm }} → "1h 30m"; {{ null | hm:'—' }} → "—". Same format as F.hours everywhere. */
@Pipe({ name: 'hm', standalone: true })
export class HmPipe implements PipeTransform {
  transform(h: number | string | null | undefined, empty = '0h'): string {
    if (h == null || h === '') return empty;
    const n = Number(h);
    return Number.isNaN(n) ? String(h) : hours(n);
  }
}
