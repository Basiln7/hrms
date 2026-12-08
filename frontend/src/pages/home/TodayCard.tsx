import { useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { CalendarOff, CircleCheck, CircleSlash, Clock, ClockAlert, Coffee, Fingerprint, Lock, LogOut, Pause, Play, Power, ShieldCheck, Sunrise, Sunset, Timer, TreePalm, TriangleAlert, type LucideIcon } from 'lucide-react';
import {
  checkOutInWords,
  checkOutLockInWords,
  dayInWords,
  describeToday,
  flagWords,
  formatMinutes,
  liveDay,
  liveWords,
  localParts,
  punchTimesInWords,
  STATUS_LABEL,
  WEEKDAY_NAMES,
  weekdayOf,
  type TodayPayload,
  type TodayState,
} from '@delta-hrms/shared';
import { FlagBadges, StatusBadge, TONE_COLOR } from '../../components/attendance';
import { Modal, tone } from '../../components/ui';
import { useMe } from '../../context/AuthContext';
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

/** Under the button the state is said as a punch: the pill in the head already says how the day reads ("Working"). */
const HEADLINE: Partial<Record<TodayState, string>> = { working: 'Checked in' };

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

/**
 * The time now where the person works: the server's clock, never the device's. It only shows
 * the time; a punch is timed by the server. Its place is in the tooltip and for a screen
 * reader; the line under the card's title names it when it is not the company's own.
 */
function WallClock({ timeZone }: { timeZone: string }) {
  const now = useServerNow(1000);
  return (
    <p className="today-clock" title={`The time in ${timeZone}`}>
      <span className="sr-only">The time now in {timeZone}: </span>
      {clockTime(now, timeZone)}
    </p>
  );
}

interface DialProps {
  /** The colour of the face and of what is on it. */
  color: string;
  /** The colour of the ring, when it is not the face's. */
  ring?: string;
  /** How much of the ring is drawn, from 0 to 1. */
  fraction: number;
  /** Where on the ring half a day lies, from 0 to 1: a notch is cut there. */
  halfAt?: number | null;
  /** The ring in words, while it is measuring an open day. */
  progress?: string | null;
  icon: LucideIcon;
  /** The words on the face. With none, the dial only shows the state, and is smaller. */
  label?: string;
  /** Nothing is punched yet and a check-in is what it is waiting for: the ring calls for it. */
  waiting?: boolean;
  /** The day is running: the glow breathes. */
  moving?: boolean;
  disabled?: boolean;
  /** With nothing to press, the face is not a button. */
  onPress?: () => void;
}

/** A point on the ring, as the drawing has it: 0 is where the ring starts, and it goes round once. */
const onRing = (at: number, radius: number) => ({ x: 50 + radius * Math.cos(at * 2 * Math.PI), y: 50 + radius * Math.sin(at * 2 * Math.PI) });

/**
 * The round button in the middle of the card: the one thing to do next. Its picture changes
 * with what pressing it would do. A fingerprint checks in. While a check-out is not yet
 * possible it is a lock, and not a button. Once it is possible it is a power switch.
 *
 * The ring around it is the open day on its way to a full one, with a notch where half a day
 * lies (which is where the lock opens), and is whole once the day is checked out.
 */
function Dial({ color, ring, fraction, halfAt = null, progress = null, icon: Icon, label, waiting, moving, disabled, onPress }: DialProps) {
  const style = { ...tone(color), ...(ring ? { '--ring': ring } : {}) } as CSSProperties;
  const picture =
    Icon === Fingerprint ? (
      <span className="dial-print" aria-hidden="true">
        <Icon size={48} strokeWidth={1.4} />
      </span>
    ) : (
      <Icon size={Icon === Power ? 44 : label ? 36 : 32} strokeWidth={Icon === Power ? 2.1 : 1.8} aria-hidden="true" />
    );
  const notch = halfAt !== null && halfAt > 0 && halfAt < 1 ? { from: onRing(halfAt, 43.6), to: onRing(halfAt, 50.4) } : null;
  return (
    <div className="dial" style={style} data-moving={moving ?? false} data-waiting={waiting || undefined} data-quiet={label ? undefined : true}>
      <svg
        className="dial-ring"
        viewBox="0 0 100 100"
        {...(progress ? { role: 'progressbar', 'aria-label': 'Progress to a full day', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(fraction * 100), 'aria-valuetext': progress } : { 'aria-hidden': true })}
      >
        <circle className="dial-track" cx="50" cy="50" r="47" />
        {fraction > 0 && <circle className="dial-arc" cx="50" cy="50" r="47" pathLength={100} strokeDasharray={`${Math.min(1, fraction) * 100} 100`} />}
        {notch && <line className="dial-half" x1={notch.from.x} y1={notch.from.y} x2={notch.to.x} y2={notch.to.y} />}
      </svg>
      {onPress ? (
        <button type="button" className="dial-face" disabled={disabled} onClick={onPress}>
          {picture}
          <span>{label}</span>
        </button>
      ) : label ? (
        <span className="dial-face">
          {picture}
          <span>{label}</span>
        </span>
      ) : (
        <span className="dial-face" aria-hidden="true">
          {picture}
        </span>
      )}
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
 * Daily attendance: the day's hours, the clock, the round button for the one thing to do
 * next, the state with the time worked, and the two times punched.
 *
 * Every state and every sentence comes from shared (`describeToday`, `liveWords`,
 * `checkOutLockInWords`), and the buttons are the ones the server says are possible right
 * now; this component only lays them out. That goes for the lock too: a working day cannot be
 * checked out before half of it is worked (plan.md, D97). The page shows a lock until then,
 * counted on the server's clock; the server refuses the check-out itself.
 */
export function TodayCard({ today, onChanged, onStale }: Props) {
  const toast = useToast();
  const { company } = useMe();
  const [sending, setSending] = useState<Action | null>(null);
  const [confirming, setConfirming] = useState(false);
  // State is set a moment after a tap. This is set at once, so a second tap in between sends nothing.
  const inFlight = useRef(false);
  // The open day, counted again every second: the time worked, how far the ring has come, and whether the lock is open.
  const now = useServerNow(1000);

  const { day, can } = today;
  const words = describeToday(today);
  const live = liveDay(today, now);
  const running = live ? liveWords(today, live) : null;
  const lock = live ? checkOutLockInWords(today, live) : null;
  const otherDay = day.date !== today.today;
  const weekday = WEEKDAY_NAMES[weekdayOf(day.date)];
  const zone = today.dayRules?.timeZone ?? today.timeZone;
  const hours = today.hours ? (today.hours.start && today.hours.end ? `${today.hours.start} to ${today.hours.end}` : `Flexible, ${formatMinutes(today.hours.requiredMinutes)}`) : null;
  // The company's own zone is named in the sidebar. Another one is named here, beside the hours it belongs to.
  const sub = [hours, zone !== company.timeZone ? zone : null].filter(Boolean).join(' · ');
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

  // Whether checking in now would be a late entry is the engine's word, as the server last read the day
  // ("not in": the start and its grace have passed). The page asks again every minute, so the colour follows.
  const lateNow = words.state === 'not_in';
  const stateColor = lateNow ? 'var(--late)' : TONE_COLOR[words.tone];
  const headline = HEADLINE[words.state] ?? words.headline;
  // The pill says how the day reads; it is left out where the words under the button are the same ones.
  const showStatus = day.kind !== null && STATUS_LABEL[day.status].toLowerCase() !== headline.toLowerCase();

  // The dial carries the one thing to do next. Before a check-in: a fingerprint, green while that would be on
  // time and red once it would be late, calling until it is pressed. After it: a lock, until half a day is
  // worked, and then the switch that checks out. On a break the next thing is going back to work.
  const dial: Pick<DialProps, 'color' | 'ring' | 'icon' | 'label' | 'waiting' | 'onPress'> = can.checkIn
    ? { color: lateNow ? 'var(--late)' : 'var(--go)', icon: Fingerprint, label: label('check-in', checkInText), waiting: true, onPress: () => void act('check-in') }
    : can.endBreak
      ? { color: 'var(--amber)', icon: Play, label: label('break/end', 'End break'), onPress: () => void act('break/end') }
      : can.checkOut
        ? lock
          ? { color: 'var(--text-2)', ring: 'var(--go)', icon: Lock, label: 'Locked' }
          : { color: 'var(--go)', icon: Power, label: label('check-out', checkOutText), onPress: () => setConfirming(true) }
        : { color: stateColor, icon: STATE_ICON[words.state] };
  const checkOutBeside = can.checkOut && can.endBreak && !lock;
  const punched = day.checkInAt !== null || day.checkOutAt !== null || can.checkIn;
  const closed = !live && day.checkInAt !== null && day.checkOutAt !== null;
  // The boxes below give the times punched, so the sentence that only repeats them is left out.
  const repeated = punched ? punchTimesInWords(today) : null;
  const notes = words.lines.filter((line) => line !== repeated);
  // A recorded break is already said, with its time, by the state's own sentence. Why the count stands still is added for the other reasons.
  const paused = running?.paused && !day.onBreakSince ? running.paused : null;
  const none = (
    <span className="none">
      <span aria-hidden="true">—</span>
      <span className="sr-only">Not yet</span>
    </span>
  );

  return (
    <section className="card today" aria-labelledby="today-title">
      <div className="card-head">
        <div>
          <h2 className="card-title" id="today-title">
            Daily attendance
          </h2>
          {sub && <p className="card-sub">{sub}</p>}
        </div>
        {showStatus && <StatusBadge status={day.status} />}
      </div>

      <WallClock timeZone={zone} />
      <Dial
        {...dial}
        fraction={live ? (running?.progress?.fraction ?? 0) : day.checkOutAt ? 1 : 0}
        halfAt={running?.progress?.halfAt}
        progress={running?.progress?.text}
        moving={live?.moving}
        waiting={dial.waiting && !busy}
        disabled={busy}
      />

      <div className="today-state">
        <b className="today-headline" style={tone(stateColor)}>
          {headline}
        </b>
        {live && (
          <p className="today-worked" data-moving={live.moving}>
            Worked{' '}
            {/* A timer is not read out as it ticks; its label gives the time in words when asked. */}
            <span className="today-digits" role="timer" aria-label={`Worked so far: ${formatMinutes(live.workedMinutes)}`}>
              {stopwatch(live.workedMinutes, live.seconds)}
            </span>
          </p>
        )}
        {closed && (
          <p className="today-worked">
            Worked <b>{formatMinutes(day.workedMinutes)}</b>
            {day.breakMinutes > 0 ? ` after ${formatMinutes(day.breakMinutes)} of break` : ''}
          </p>
        )}
        <div className="today-lines" aria-live="polite">
          {notes.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
        {/* These change with the minute, so they are not read out as they change. */}
        {live && (lock || running?.progress || paused || live.grossMinutes !== live.workedMinutes) && (
          <div className="today-lines">
            {lock ? <p>{lock}</p> : running?.progress && <p>{running.progress.text}</p>}
            {paused && (
              <p className="today-paused">
                <Pause size={13} aria-hidden="true" />
                {paused}
              </p>
            )}
            {live.grossMinutes !== live.workedMinutes && (
              <p>
                {formatMinutes(live.grossMinutes)} since check-in, {formatMinutes(live.breakMinutes)} of break taken off.
              </p>
            )}
          </div>
        )}
      </div>

      {flagWords(day).length > 0 && (
        <div className="badges today-flags">
          <FlagBadges day={day} />
        </div>
      )}

      {punched && (
        <dl className="punches">
          <div>
            <dt>
              <Sunrise size={16} aria-hidden="true" /> Check-in
            </dt>
            <dd>{timeOf(day.checkInAt) ?? none}</dd>
          </div>
          <div>
            <dt>
              <Sunset size={16} aria-hidden="true" /> Check-out
            </dt>
            <dd>{timeOf(day.checkOutAt) ?? none}</dd>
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
            {words.state === 'missing_check_out' ? 'Ask for a correction of this day' : 'Open that day to ask for a correction'}
          </Link>
        </p>
      )}

      {punched && (
        <p className="today-note">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>Timed by the server’s clock. Your network address and browser are recorded.</span>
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
