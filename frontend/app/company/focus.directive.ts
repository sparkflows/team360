import { AfterViewInit, Directive, ElementRef, inject } from '@angular/core';

/** Moves the focus here when it appears (the browser's own autofocus works only once per page), so Escape and Tab work in dialogs. */
@Directive({ selector: '[appFocus]', standalone: true })
export class FocusDirective implements AfterViewInit {
  private el: ElementRef<HTMLElement> = inject(ElementRef);
  ngAfterViewInit() { this.el.nativeElement.focus(); }
}
