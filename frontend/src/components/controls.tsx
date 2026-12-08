import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff, Lock, Moon, Sun } from 'lucide-react';
import { isTimeZone, localParts, WEEKDAY_NAMES } from '@delta-hrms/shared';
import { useTheme } from '../context/ThemeContext';
import { serverNow } from '../lib/serverClock';
import { timeZoneOptions } from '../lib/timeZones';
import { FormField } from './FormField';
import { AnyItemsLogo, AnyItemsSymbol } from './brand/AnyItemsLogo';
import { Empty } from './ui';

/**
 * The Any Items logo with the product's name beside it, as on the sidebar and the sign-in card.
 * The logo is the brand kit's own drawing (v1.1.0, the Play-Tag), never retyped: ink "Any" on a
 * light page, white "Any" on a dark one (`reversed`), and the tile alone where the sidebar is
 * folded. It is 36 px tall: the tile fills the whole height, so the name's letters are a third of it.
 */
export function Brand({ reversed = false }: { reversed?: boolean }) {
  // Both forms are drawn and the theme on the page shows one, so the logo is right whatever set the
  // theme (the toggle, the device, the script that runs before the first paint).
  return (
    <div className="brand" data-reversed={reversed || undefined}>
      <AnyItemsLogo className="brand-logo for-light" variant="color" height={36} title="Any Items" />
      <AnyItemsLogo className="brand-logo for-dark" variant="reversed" height={36} title="Any Items" />
      <AnyItemsSymbol className="brand-symbol" size={36} />
      <span className="brand-product">HRMS</span>
    </div>
  );
}

export function ThemeToggle({ className = 'icon-btn' }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  return (
    <button type="button" className={className} onClick={toggle} aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} theme`}>
      {resolved === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
    </button>
  );
}

export function NoAccess({ section }: { section: string }) {
  return (
    <section className="card">
      <Empty icon={<Lock size={32} />} title={`${section} is not available for your role`} body="Ask an Admin if you need access." heading />
    </section>
  );
}

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'>;

/** A password box with a button to show what was typed. */
export function PasswordInput(props: PasswordInputProps) {
  const [shown, setShown] = useState(false);
  return (
    <span className="input-icon">
      <Lock size={17} />
      <input className="input" type={shown ? 'text' : 'password'} {...props} />
      <button type="button" className="icon-btn sm" onClick={() => setShown((s) => !s)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}>
        {shown ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </span>
  );
}

const TIME_ZONE_LIST = 'time-zone-options';

/**
 * A time zone, typed or picked from the suggestions. Underneath it says what time it is there
 * now, which is the quickest way to see that the right zone was chosen.
 */
export function TimeZoneField({ value, onChange, error, label = 'Time zone' }: { value: string; onChange: (zone: string) => void; error?: string; label?: string }) {
  const zone = value.trim();
  const valid = isTimeZone(zone);
  const there = valid ? localParts(serverNow(), zone) : null;
  return (
    <FormField
      label={label}
      required
      error={error ?? (zone && !valid ? 'Not a time zone. Choose one from the list.' : undefined)}
      hint={there ? <span className="field-hint">It is {there.time} on {WEEKDAY_NAMES[there.weekday]} there now.</span> : <span className="field-hint">Type a region or city, for example Asia/Kolkata.</span>}
    >
      {({ id, describedBy, invalid }) => (
        <>
          <input
            id={id}
            className="input"
            list={TIME_ZONE_LIST}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            autoComplete="off"
            spellCheck={false}
            placeholder="Asia/Kolkata"
            required
          />
          <datalist id={TIME_ZONE_LIST}>
            {timeZoneOptions().map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        </>
      )}
    </FormField>
  );
}
