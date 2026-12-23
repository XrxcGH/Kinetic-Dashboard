// The text box under every field for a typed number.  Not a browser number box: on an English computer that one drops the
// comma of "2,5" and reads 25.  The field keeps the text and reads it with parseDecimal.
import { createContext, forwardRef, useContext, useRef, type InputHTMLAttributes } from 'react';
import { numberProblem, parseDecimal, stepText } from '../lib/num';
import { notify } from './toast';

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'>;

interface NumberBoxProps extends InputProps {
  text: string;
  onText(text: string): void;
  min?: number;
  max?: number;
  step?: number;
}

/**
 * True in a form with its own Save button (widget settings): a box there keeps text it cannot read, with the reason under
 * it, and Save waits for it.  Anywhere else the box shows the stored value again when it is left, and a message says why.
 */
export const FormWithSave = createContext(false);

/** What a box does with typed text that is no clear number (null: nothing typed). */
export function useRefusedText(text: string | null): { note: string; leave(): boolean } {
  const inForm = useContext(FormWithSave);
  const why = text == null ? '' : numberProblem(text);
  return {
    /** The reason to show under the box now. */
    note: inForm ? why : '',
    /** The box is left: true when its text must stay. */
    leave: () => {
      if (why && !inForm) refuseNumber(why);
      return !!why && inForm;
    },
  };
}

/** The message for typed text a box did not take (`why`: numberProblem). */
export function refuseNumber(why: string) {
  notify(`${why} The old value stays.`, 'warn', { once: true });
}

export function NumberNote({ id, text }: { id: string; text: string }) {
  return text ? (
    <span id={id} className="hint text-stop" role="alert" style={{ flex: '1 1 100%', overflowWrap: 'anywhere' }}>
      <span aria-hidden>✕ </span>
      {text}
    </span>
  ) : null;
}

/**
 * For a box that stores each number while it is typed: "1,000" stores 1 on its way, so `refuse` (the text is no usable
 * number now) puts back the value from before the typing.  `end`: the box is left.
 */
export function useTypedValue<T, R>(value: T, store: (v: T) => R): { store(v: T): R; refuse(): void; end(): void } {
  const from = useRef<{ value: T; stored: boolean } | null>(null);
  return {
    store: (v) => {
      from.current = { value: from.current ? from.current.value : value, stored: true };
      return store(v);
    },
    refuse: () => {
      if (!from.current?.stored) return;
      from.current.stored = false;
      store(from.current.value);
    },
    end: () => {
      from.current = null;
    },
  };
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
