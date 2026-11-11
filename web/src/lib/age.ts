import type { Kid } from "../../../shared/types.ts";

const DAY_MS = 86_400_000;
/** Term pregnancy length used for gestational age arithmetic. */
export const TERM_DAYS = 280;
export const DAYS_PER_MONTH = 30.4375;
export const DAYS_PER_YEAR = 365.25;

export type AgeBasis = "actual" | "corrected";

/** Day number of an ISO date (YYYY-MM-DD), timezone independent. */
export function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

export function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Days the kid arrived before the due date (negative when born after it). */
export function daysEarly(kid: Kid): number {
  return kid.dueDate ? dayNumber(kid.dueDate) - dayNumber(kid.birthDate) : 0;
}

/**
 * Age in days. Corrected age counts from the due date and, as in clinical
 * practice, only applies to kids born before 37 weeks; for everyone else it
 * equals actual age.
 */
export function ageDays(kid: Kid, date: string, basis: AgeBasis): number {
  return dayNumber(date) - dayNumber(ageOrigin(kid, basis));
}

function ageOrigin(kid: Kid, basis: AgeBasis): string {
  return basis === "corrected" && isPreterm(kid) && kid.dueDate ? kid.dueDate : kid.birthDate;
}

/**
 * A kid's age on a date, counting calendar months so that birthdays and "month-days"
 * read as whole months (1 Mar to 1 Mar is 12 months, not "11 mo 4 wk").
 */
export function formatAgeOn(kid: Kid, date: string, basis: AgeBasis): string {
  const days = ageDays(kid, date, basis);
  if (days < 13 * 7) return formatAge(days);
  const [y1, m1, d1] = ageOrigin(kid, basis).split("-").map(Number);
  const [y2, m2, d2] = date.split("-").map(Number);
  const months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  // The month-day reached after `months` months, clamped to short months (31 Jan + 1 mo = 28 Feb).
  const anchorMonth = m1 - 1 + months;
  const anchorYear = y1 + Math.floor(anchorMonth / 12);
  const anchorMonthIndex = ((anchorMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(anchorYear, anchorMonthIndex + 1, 0)).getUTCDate();
  const anchor = Date.UTC(anchorYear, anchorMonthIndex, Math.min(d1, lastDay)) / DAY_MS;
  const weeks = Math.floor((dayNumber(date) - anchor) / 7);
  if (months < 24) return `${months} mo${weeks ? ` ${weeks} wk` : ""}`;
  const rest = months % 12;
  return `${Math.floor(months / 12)} y${rest ? ` ${rest} mo` : ""}`;
}

/** Gestational age at birth in days, if a due date is known. */
export function gestationalAgeDays(kid: Kid): number | null {
  return kid.dueDate ? TERM_DAYS - daysEarly(kid) : null;
}

/** Born before 37+0 weeks. */
export function isPreterm(kid: Kid): boolean {
  const ga = gestationalAgeDays(kid);
  return ga !== null && ga < 37 * 7;
}

/** German notation: 33+1 = 33 weeks and 1 day. */
export function formatGestationalAge(days: number): string {
  return `${Math.floor(days / 7)}+${days % 7}`;
}

/** A duration in days: days, then weeks, then 30.4-day months. Prefer formatAgeOn for ages. */
export function formatAge(days: number): string {
  const sign = days < 0 ? "−" : "";
  const d = Math.abs(Math.round(days));
  if (d < 14) return `${sign}${d} ${d === 1 ? "day" : "days"}`;
  if (d < 13 * 7) {
    const w = Math.floor(d / 7);
    const r = d % 7;
    return `${sign}${w} wk${r ? ` ${r} d` : ""}`;
  }
  if (d < 2 * DAYS_PER_YEAR) {
    const m = Math.floor(d / DAYS_PER_MONTH);
    const w = Math.floor((d - m * DAYS_PER_MONTH) / 7);
    return `${sign}${m} mo${w ? ` ${w} wk` : ""}`;
  }
  const y = Math.floor(d / DAYS_PER_YEAR);
  const m = Math.floor((d - y * DAYS_PER_YEAR) / DAYS_PER_MONTH);
  return `${sign}${y} y${m ? ` ${m} mo` : ""}`;
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatDate(iso: string): string {
  return dateFormatter.format(new Date(dayNumber(iso) * DAY_MS));
}
