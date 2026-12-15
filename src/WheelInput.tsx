import type { InputHTMLAttributes } from 'react';
import { useWheelTarget } from './useRangeWheel';

type Props = InputHTMLAttributes<HTMLInputElement> & {
  type: 'range' | 'number';
  min: string | number;
  max: string | number;
  wheelStep?: number;
  onValueChange(value: number): void;
};

export function WheelInput({ wheelStep, onValueChange, onChange, ...props }: Props) {
  const ref = useWheelTarget<HTMLInputElement>((direction, input) => {
    if (input.readOnly) return;
    const min = Number(input.min);
    const max = Number(input.max);
    const step = wheelStep ?? (Number(input.step) || 1);
    const value = input.valueAsNumber;
    const next = Number.isFinite(value) ? Number((value + direction * step).toFixed(8)) : min;
    const bounded = Math.max(min, Math.min(max, next));
    if (bounded !== value) onValueChange(bounded);
  });
  // Number fields may keep incomplete typed text as a draft. Wheel steps are always complete.
  return <input {...props} ref={ref} onChange={onChange ?? (event => onValueChange(event.currentTarget.valueAsNumber))} />;
}
