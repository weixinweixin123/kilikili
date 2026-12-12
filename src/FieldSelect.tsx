import { createElement, type ComponentProps } from 'react';

// Chromium's customizable select needs an explicit text box to ellipsize long names.
const supportsSelectedContent = typeof CSS !== 'undefined' && CSS.supports('appearance', 'base-select');

export function FieldSelect({ children, ...props }: ComponentProps<'select'>) {
  return <select {...props}>
    {supportsSelectedContent && <button type="button" tabIndex={-1}>{createElement('selectedcontent')}</button>}
    {children}
  </select>;
}
