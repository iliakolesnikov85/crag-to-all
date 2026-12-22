import {
  ASCENT_TRIES_MAX,
  ASCENT_TRIES_MIN,
  type AscentType,
  type AscentView,
  type AscentWrite,
  type RouteType,
} from '@crag-to-all/shared-crag';
import { FONT_GRADES } from '../editors/routeEditor';

const EARLIEST_DAY = '1900-01-01';
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UNKNOWN_GRADE = '?';
const DATE_ERROR = 'Enter the day of the ascent.';
const EARLY_DATE_ERROR = `The day must be ${EARLIEST_DAY} or later.`;
const FUTURE_DATE_ERROR = 'The day cannot be in the future.';
const TAKEN_DATE_ERROR = 'You already logged this route on this day.';
const TYPE_ERROR = 'Choose how you climbed it.';
const TRIES_ERROR = `Tries must be a whole number from ${ASCENT_TRIES_MIN} to ${ASCENT_TRIES_MAX}.`;
/** Grades a climber can give: the route editor's scale without "unknown". */
const OPINION_GRADES = FONT_GRADES.filter((grade) => grade !== UNKNOWN_GRADE);

/** What the form holds. Text fields stay as typed until Save. */
interface AscentDraft {
  date: string;
  type: AscentType | '';
  tries: string;
  /** Starts as the route's grade, `?` when the route has none. */
  gradeOpinion: string;
  /** 0 means no rating. */
  rating: number;
  comment: string;
}

type AscentDraftErrors = Partial<Record<'date' | 'type' | 'tries', string>>;

type AscentWriteResult =
  | { ok: true; write: AscentWrite }
  | { ok: false; errors: AscentDraftErrors };

/** What a save must meet besides the form's own fields. */
interface AscentWriteRules {
  /** The ascent types the route allows. */
  allowedTypes: readonly AscentType[];
  /** The climber's day, `YYYY-MM-DD`. An ascent cannot be later. */
  today: string;
  /** Days of the climber's other ascents of the route: one ascent of a route a day. */
  takenDays: readonly string[];
}

/** The route fields the form reads. */
interface AscentDraftRoute {
  grade: string;
  type?: RouteType;
}

/** False for a day that does not exist, such as 2026-02-31. */
function isCalendarDay(value: string): boolean {
  if (!DAY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** A blank grade is unknown. */
function gradeOrUnknown(grade: string): string {
  return grade.trim() || UNKNOWN_GRADE;
}

function dateError(date: string, { today, takenDays }: AscentWriteRules): string | undefined {
  if (!isCalendarDay(date)) return DATE_ERROR;
  if (date < EARLIEST_DAY) return EARLY_DATE_ERROR;
  if (date > today) return FUTURE_DATE_ERROR;
  if (takenDays.includes(date)) return TAKEN_DATE_ERROR;
  return undefined;
}

/** The tries of a redpoint: undefined when left blank, null when not a valid count. */
function readTries(value: string): number | undefined | null {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) return null;
  const tries = Number(trimmed);
  return tries >= ASCENT_TRIES_MIN && tries <= ASCENT_TRIES_MAX ? tries : null;
}

export const ASCENT_TYPE_LABELS: Readonly<Record<AscentType, string>> = {
  onsight: 'Onsight',
  flash: 'Flash',
  redpoint: 'Red point',
};

export const EARLIEST_ASCENT_DAY = EARLIEST_DAY;

export type { AscentDraft, AscentDraftErrors, AscentDraftRoute, AscentWriteResult, AscentWriteRules };

/** The local calendar day of `now`, `YYYY-MM-DD`. */
export function localDay(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** A new ascent starts today, as a redpoint of the route's grade. An edit starts from the ascent. */
export function ascentDraft(ascent: AscentView | null, route: AscentDraftRoute, today: string): AscentDraft {
  if (!ascent) {
    return {
      date: today,
      type: 'redpoint',
      tries: '',
      gradeOpinion: gradeOrUnknown(route.grade),
      rating: 0,
      comment: '',
    };
  }
  return {
    date: ascent.date,
    type: ascent.type,
    tries: ascent.tries === undefined ? '' : String(ascent.tries),
    gradeOpinion: gradeOrUnknown(ascent.gradeOpinion),
    rating: ascent.rating ?? 0,
    comment: ascent.comment ?? '',
  };
}

export function sameAscentDraft(left: AscentDraft, right: AscentDraft): boolean {
  return left.date === right.date
    && left.type === right.type
    && left.tries === right.tries
    && left.gradeOpinion === right.gradeOpinion
    && left.rating === right.rating
    && left.comment === right.comment;
}

/** The grade scale, with `current` first when it is not on it. */
export function gradeOpinionChoices(current: string): string[] {
  if (!current || OPINION_GRADES.includes(current)) return [...OPINION_GRADES];
  return [current, ...OPINION_GRADES];
}

/**
 * The body to send, or what to fix first. The grade always goes, so the API
 * never puts the route's grade in its place. Tries go only with a redpoint,
 * and a blank comment and a rating of 0 are left out, so an edit clears them.
 */
export function buildAscentWrite(draft: AscentDraft, rules: AscentWriteRules): AscentWriteResult {
  const errors: AscentDraftErrors = {};
  const date = draft.date.trim();
  const badDate = dateError(date, rules);
  if (badDate) errors.date = badDate;
  const type = draft.type && rules.allowedTypes.includes(draft.type) ? draft.type : null;
  if (!type) errors.type = TYPE_ERROR;
  const tries = type === 'redpoint' ? readTries(draft.tries) : undefined;
  if (tries === null) errors.tries = TRIES_ERROR;
  if (!type || badDate || tries === null) return { ok: false, errors };

  const write: AscentWrite = { date, type, gradeOpinion: gradeOrUnknown(draft.gradeOpinion) };
  if (tries !== undefined) write.tries = tries;
  if (draft.rating > 0) write.rating = draft.rating;
  const comment = draft.comment.trim();
  if (comment) write.comment = comment;
  return { ok: true, write };
}
