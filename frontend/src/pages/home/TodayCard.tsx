import { useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { CalendarOff, CircleCheck, CircleSlash, Clock, ClockAlert, Coffee, LogIn, LogOut, Pause, Play, Power, Timer, TreePalm, TriangleAlert, type LucideIcon } from 'lucide-react';
import {
  checkOutInWords,
  dayInWords,
  describeToday,
  flagWords,
  formatMinutes,
  liveDay,
  liveWords,
  localParts,
  WEEKDAY_NAMES,
  weekdayOf,
  type TodayPayload,
  type TodayState,
} from '@delta-hrms/shared';
import { FlagBadges, StatusBadge, TONE_COLOR } from '../../components/attendance';
import { Modal, tone } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { api, messageOf } from '../../lib/api';
import { stopwatch } from '../../lib/format';
import { syncServerClock, useServerNow } from '../../lib/serverClock';

type Action = 'check-in' | 'check-out' | 'break/start' | 'break/end';

const STATE_ICON: Record<TodayState, LucideIcon> = {
  no_schedule: CalendarOff,
  not_counted: CircleSlash,
  day_off: CalendarOff,
  on_leave: TreePalm,
  not_due: Clock,
  not_in: ClockAlert,
  working: Timer,
  on_break: Coffee,
  checked_out: CircleCheck,
  missing_check_out: TriangleAlert,
};

const SENDING: Record<Action, string> = { 'check-in': 'Checking in…', 'check-out': 'Checking out…', 'break/start': 'Starting break…', 'break/end': 'Ending break…' };

/** What a punch did, for the toast, which is also what a screen reader hears. */
function doneInWords(action: Action, after: TodayPayload): string {
  const { day } = after;
  const time = (moment: string | null) => (moment ? localParts(moment, after.dayRules?.timeZone ?? after.timeZone).time : '');
  if (action === 'check-in') {
    const late = flagWords(day).find((word) => word.flag === 'late');
    return `Checked in at ${time(day.checkInAt)}.${late ? ` ${late.text}.` : ''}`;
  }
  if (action === 'check-out') return `Checked out at ${time(day.checkOutAt)}. ${formatMinutes(day.workedMinutes)} worked.`;
  if (action === 'break/start') return `Break started at ${time(day.onBreakSince)}.`;
  return 'Break ended.';
}

const clockFormats = new Map<string, Intl.DateTimeFormat>();
/** A moment as "14:05:09" on the wall clock of a time zone. */
function clockTime(moment: Date, timeZone: string): string {
  let format = clockFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    clockFormats.set(timeZone, format);
  }
  return format.format(moment);
}

/** The time now where the person works: the server's clock, never the device's. It only shows the time; a punch is timed by the server. */
function WallClock({ timeZone }: { timeZone: string }) {
  const now = useServerNow(1000);
  return (
    <p className="today-clock">
      <span className="sr-only">The time now: </span>
      {clockTime(now, timeZone)}
      <small>{timeZone}</small>
    </p>
  );
}

interface DialProps {
  today: TodayPayload;
  /** The colour of the ring and of what is inside it. */
  color: string;
  icon: LucideIcon;
  /** The words on the button. With none, the dial only shows the state. */
  label?: string;
  disabled?: boolean;
  onPress?: () => void;
}

/**
 * The round button in the middle of the card: the one thing to do next. The ring around it
 * fills as the open day goes towards a full one (the same number the bar below reads out),
 * and is whole once the day is checked out. Drawn again every second while a day is open.
 */
function Dial({ today, color, icon: Icon, label, disabled, onPress }: DialProps) {
  const now = useServerNow(1000);
  const live = liveDay(today, now);
  const filled = live ? (liveWords(today, live).progress?.fraction ?? 0) : today.day.checkOutAt ? 1 : 0;
  const style = { ...tone(color), '--p': filled } as CSSProperties;
  return (
    <div className="dial" style={style} data-moving={live?.moving ?? false}>
      {onPress ? (
        <button type="button" className="dial-face" disabled={disabled} onClick={onPress}>
          <Icon size={38} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ) : (
        <span className="dial-face" aria-hidden="true">
          <Icon size={42} />
        </span>
      )}
    </div>
  );
}

/**
 * The time worked so far, counted on the server's clock with the engine's own arithmetic, so
 * it shows what checking out now would record. It is drawn again every second.
 */
function LiveTimer({ today }: { today: TodayPayload }) {
  const now = useServerNow(1000);
  const live = liveDay(today, now);
  if (!live) return null;
  const words = liveWords(today, live);
  const tracksBreak = today.dayRules?.break.mode !== 'none';
  return (
    <div className="timer" data-moving={live.moving}>
      <div className="timer-main">
        {/* A timer is not read out as it ticks; its label gives the time in words when asked. */}
        <span className="timer-digits" role="timer" aria-label={`Worked so far: ${formatMinutes(live.workedMinutes)}`}>
          {stopwatch(live.workedMinutes, live.seconds)}
        </span>
        <span className="timer-label">worked so far</span>
      </div>
      {words.paused && (
        <p className="timer-paused">
          <Pause size={14} aria-hidden="true" />
          {words.paused}
        </p>
      )}
      {words.progress && (
        <div>
          <div
            className="progress"
            role="progressbar"
            aria-label="Progress to a full day"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(words.progress.fraction * 100)}
            aria-valuetext={words.progress.text}
            style={{ '--p': words.progress.fraction } as CSSProperties}
          >
            <i />
            {words.progress.halfAt !== null && <span className="progress-mark" style={{ '--at': words.progress.halfAt } as CSSProperties} />}
          </div>
          <p className="timer-caption">{words.progress.text}</p>
        </div>
      )}
      <dl className="timer-facts">
        <div>
          <dt>Since check-in</dt>
          <dd>{formatMinutes(live.grossMinutes)}</dd>
        </div>
        {tracksBreak && (
          <div>
            <dt>Break taken off</dt>
            <dd>{formatMinutes(live.breakMinutes)}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

/** Asked before a check-out, which cannot be taken back: what the day will count as. */
function CheckOutDialog({ today, onConfirm, onClose }: { today: TodayPayload; onConfirm: () => void; onClose: () => void }) {
  // The wording is to the minute, so it only needs to keep up with the minute.
  const now = useServerNow(5000);
  const words = checkOutInWords(today, now);
  const title = today.day.date === today.today ? 'Check out now?' : `Check out for ${dayInWords(today.day.date)}?`;
  return (
    <Modal
      title={title}
      onClose={onClose}
      width={440}
      footer={
        <>
          <button type="button" className="btn ghost on-surface" onClick={onClose}>
            Not yet
          </button>
          <button type="button" className="btn" onClick={onConfirm}>
            <LogOut size={16} aria-hidden="true" /> Check out
          </button>
        </>
      }
    >
      <div className="confirm-lines" data-warn={words?.warn ?? false}>
        {(words?.lines ?? ['The time is recorded as it is now.']).map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
    </Modal>
  );
}

interface Props {
  today: TodayPayload;
  /** A punch went through: this is the new state. */
  onChanged: (today: TodayPayload) => void;
  /** A punch was refused, so what is on screen is out of date: fetch it again. */
  onStale: () => void;
}

/**
 * Today: the clock, the round button for the one thing to do next, the state in words, the
 * live timer while a day is open, and the two times recorded so far. Every state and every
 * sentence comes from `describeToday` in shared, and the buttons are the ones the server says
 * are possible right now; this component only lays them out.
 */
export function TodayCard({ today, onChanged, onStale }: Props) {
  const toast = useToast();
  const [sending, setSending] = useState<Action | null>(null);
  const [confirming, setConfirming] = useState(false);
  // State is set a moment after a tap. This is set at once, so a second tap in between sends nothing.
  const inFlight = useRef(false);

  const { day, can } = today;
  const words = describeToday(today);
  const otherDay = day.date !== today.today;
  const weekday = WEEKDAY_NAMES[weekdayOf(day.date)];
  const zone = today.dayRules?.timeZone ?? today.timeZone;
  const hours = today.hours ? (today.hours.start && today.hours.end ? `${today.hours.start} to ${today.hours.end}` : `Flexible, ${formatMinutes(today.hours.requiredMinutes)}`) : null;
  const sub = [dayInWords(today.today), today.dayRules?.name ?? today.rules?.name, hours].filter(Boolean).join(' · ');
  const timeOf = (moment: string | null) => (moment ? localParts(moment, zone).time : null);

  async function act(action: Action) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(action);
    try {
      // Nothing is sent but the request itself: the time is the server's.
      const after = await api.post<TodayPayload>(`/attendance/${action}`);
      syncServerClock(after.serverNow);
      onChanged(after);
      toast(doneInWords(action, after));
    } catch (error) {
      toast(messageOf(error), 'error');
      onStale();
    } finally {
      inFlight.current = false;
      setSending(null);
    }
  }

  const label = (action: Action, text: string) => (sending === action ? SENDING[action] : text);
  const busy = sending !== null;
  const checkInText = day.kind !== null && day.kind !== 'working' ? 'Check in on a day off' : otherDay ? `Check in for ${weekday}` : 'Check in';
  const checkOutText = otherDay ? `Check out for ${weekday}` : 'Check out';

  // The dial carries the one thing to do next. On a break that is going back to work; checking
  // out stays possible beside it.
  const dial: { color: string; icon: LucideIcon; label?: string; onPress?: () => void } = can.checkIn
    ? { color: 'var(--accent)', icon: Power, label: label('check-in', checkInText), onPress: () => void act('check-in') }
    : can.endBreak
      ? { color: 'var(--amber)', icon: Play, label: label('break/end', 'End break'), onPress: () => void act('break/end') }
      : can.checkOut
        ? { color: 'var(--green)', icon: Power, label: label('check-out', checkOutText), onPress: () => setConfirming(true) }
        : { color: TONE_COLOR[words.tone], icon: STATE_ICON[words.state] };
  const checkOutBeside = can.checkOut && can.endBreak;
  const punched = day.checkInAt !== null || day.checkOutAt !== null || can.checkIn;

  return (
    <section className="card today" aria-labelledby="today-title">
      <div className="card-head">
        <div>
          <h2 className="card-title" id="today-title">
            Today
          </h2>
          <p className="card-sub">{sub}</p>
        </div>
        {day.kind !== null && <StatusBadge status={day.status} />}
      </div>

      <WallClock timeZone={zone} />
      <Dial today={today} color={dial.color} icon={dial.icon} label={dial.label} disabled={busy} onPress={dial.onPress} />

      <div className="today-words" aria-live="polite">
        <b className="today-headline" style={tone(TONE_COLOR[words.tone])}>
          {words.headline}
        </b>
        <div className="today-lines">
          {words.lines.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      </div>

      {flagWords(day).length > 0 && (
        <div className="badges today-flags">
          <FlagBadges day={day} />
        </div>
      )}

      {can.checkOut && <LiveTimer today={today} />}

      {punched && (
        <dl className="punches">
          <div>
            <dt>
              <LogIn size={15} aria-hidden="true" /> Check-in
            </dt>
            <dd>{timeOf(day.checkInAt) ?? <span className="none">Not yet</span>}</dd>
          </div>
          <div>
            <dt>
              <LogOut size={15} aria-hidden="true" /> Check-out
            </dt>
            <dd>{timeOf(day.checkOutAt) ?? <span className="none">Not yet</span>}</dd>
          </div>
        </dl>
      )}

      {(checkOutBeside || can.startBreak) && (
        <div className="today-actions">
          {checkOutBeside && (
            <button type="button" className="btn ghost on-surface" disabled={busy} onClick={() => setConfirming(true)}>
              <LogOut size={17} aria-hidden="true" /> {label('check-out', checkOutText)}
            </button>
          )}
          {can.startBreak && (
            <button type="button" className="btn ghost on-surface" disabled={busy} onClick={() => void act('break/start')}>
              <Coffee size={17} aria-hidden="true" /> {label('break/start', 'Start break')}
            </button>
          )}
        </div>
      )}

      {/* A day that was never checked out, or one still open from an earlier date: the other way out is a correction. */}
      {(words.state === 'missing_check_out' || today.openFromEarlier) && (
        <p className="today-more">
          <Link className="link" to={`/attendance?day=${day.date}${words.state === 'missing_check_out' ? '&ask=1' : ''}`}>
            {words.state === 'missing_check_out' ? 'Ask for a correction of this day' : 'Open that day, to ask for a correction once it has closed'}
          </Link>
        </p>
      )}

      {confirming && (
        <CheckOutDialog
          today={today}
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void act('check-out');
          }}
        />
      )}
    </section>
  );
}
