// The text box under every field for a typed number.  Not a browser number box: on an English computer that one drops the
// comma of "2,5" and reads 25.  The field keeps the text and reads it with parseDecimal.
import { forwardRef, type InputHTMLAttributes } from 'react';
import { parseDecimal, stepText } from '../lib/num';

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'>;

interface NumberBoxProps extends InputProps {
  text: string;
  onText(text: string): void;
  min?: number;
  max?: number;
  step?: number;
}

export const NumberBox = forwardRef<HTMLInputElement, NumberBoxProps>(function NumberBox({ text, onText, min, max, step, onKeyDown, ...rest }, ref) {
  const n = parseDecimal(text);
  return (
    <input
      inputMode="decimal"
      autoComplete="off"
      aria-invalid={text.trim() !== '' && !Number.isFinite(n) ? true : undefined}
      {...rest}
      ref={ref}
      type="text"
      role="spinbutton"
      aria-valuenow={Number.isFinite(n) ? n : undefined}
      aria-valuemin={min}
      aria-valuemax={max}
      value={text}
      onChange={(e) => onText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const next = stepText(text, e.key === 'ArrowUp' ? 1 : -1, { step, min, max });
          if (next != null) onText(next);
        }
        onKeyDown?.(e);
      }}
    />
  );
});
