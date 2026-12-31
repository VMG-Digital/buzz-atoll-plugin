// Dates and grouping. Calendar dates are read as local dates, never as UTC.
import type { Task } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;
const two = (n: number) => String(n).padStart(2, "0");

export function localDay(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, "0")}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function parseDay(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return localDay(date) === `${m[1]}-${m[2]}-${m[3]}` ? date : null;
}

/** A whole YYYY-MM-DD. A half-typed year such as 0202 is not one. */
export function completeDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number(value.slice(0, 4)) >= 1900 && parseDay(value) !== null;
}

/** "26 Dec", with the year only when the date is far from today. */
export function shortDate(value: string, now: number): string {
  const date = parseDay(value);
  if (!date) return value;
  const far = Math.abs(date.getTime() - now) > 300 * DAY_MS;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${far ? ` ${date.getFullYear()}` : ""}`;
}

export function clock(value: string | number): string {
  const date = new Date(value);
  return isNaN(date.getTime()) ? String(value) : `${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** "10:42", or "26 Dec, 10:42" for another day. */
export function listTime(at: number, now: number): string {
  const day = localDay(new Date(at));
  return day === localDay(new Date(now)) ? clock(at) : `${shortDate(day, now)}, ${clock(at)}`;
}

export function dateTime(value: string, now: number): string {
  const date = new Date(value);
  return isNaN(date.getTime()) ? value : `${shortDate(localDay(date), now)}, ${clock(value)}`;
}

/** "in 1 second", "in 20 seconds", and above 90 seconds "in 3 minutes". */
export function waitText(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds > 90) return `in ${Math.ceil(seconds / 60)} minutes`;
  return seconds === 1 ? "in 1 second" : `in ${seconds} seconds`;
}

export function longDate(value: string): string {
  const date = new Date(value);
  return isNaN(date.getTime()) ? value : `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function ago(value: string, now: number): string {
  const then = new Date(value);
  if (isNaN(then.getTime())) return "";
  const minutes = Math.floor((now - then.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const today = parseDay(localDay(new Date(now)))!;
  const days = Math.round((today.getTime() - parseDay(localDay(then))!.getTime()) / DAY_MS);
  if (days <= 0) {
    const hours = Math.floor(minutes / 60);
    return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  }
  return days === 1 ? "Yesterday" : `${days} days ago`;
}

export type Groups = { late: Task[]; week: Task[]; later: Task[] };

/** Late; today to today+7; later or no date. Nearest due date first. */
export function groupAssigned(tasks: Task[], now: number): Groups {
  const date = new Date(now);
  const today = localDay(date);
  const limit = localDay(new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7));
  const due = (task: Task) => (task.dueDate ? task.dueDate.slice(0, 10) : "");
  const sorted = [...tasks].sort((a, b) => (due(a) || "9999-99-99").localeCompare(due(b) || "9999-99-99"));
  const groups: Groups = { late: [], week: [], later: [] };
  for (const task of sorted) {
    const day = due(task);
    if (day && day < today) groups.late.push(task);
    else if (day && day <= limit) groups.week.push(task);
    else groups.later.push(task);
  }
  return groups;
}
