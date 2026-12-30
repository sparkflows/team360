import { Pipe, PipeTransform } from '@angular/core';
import { markdownToText } from './markdown';

/** Markdown → plain text, for one-line or clamped previews: {{ item.description | mdText }} */
@Pipe({ name: 'mdText', standalone: true })
export class MdTextPipe implements PipeTransform {
  transform(v: string | null | undefined): string { return markdownToText(v); }
}
