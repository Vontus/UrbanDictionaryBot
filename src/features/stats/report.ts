import { StatsStore, Totals } from "./store";
import { addDays, formatDate, isSameDay } from "./date";

export const PERIOD_DAYS = { week: 7, month: 30, year: 365 };
export type Period = keyof typeof PERIOD_DAYS;

const TREND_DAYS = 7;
const YEAR_BARS = 12;
// Without ▄ and █: many devices draw them with another font, at another height.
const BARS = "▁▂▃▅▆▇";

const number = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0, useGrouping: true });
const weekday = new Intl.DateTimeFormat("es-ES", { weekday: "long" });
const month = new Intl.DateTimeFormat("es-ES", { month: "short" });
const shortDay = (date: Date): string => `${date.getDate()} ${month.format(date)} ${date.getFullYear()}`;

/** One day, compared with the daily average of the 7 days before it. */
export function dayReport(store: StatsStore, date: Date, now = new Date()): string {
  const day = formatDate(date);
  const from = addDays(date, -TREND_DAYS);
  const to = addDays(date, -1);
  const totals = store.totals(day, day);
  const previous = hasDataSince(store, from) ? store.totals(formatDate(from), formatDate(to)) : null;
  const usersBefore = sum(dailyUsers(store, from, to));
  // Adding up daily users, since the same person can come back on another day.
  const average = previous && mapTotals({ ...previous, users: usersBefore }, (n) => n / TREND_DAYS);

  const title = `${weekday.format(date)} ${shortDay(date)}`;
  const inProgress = isSameDay(date, now);
  // A day in progress would always look like a drop.
  const trendEnd = inProgress ? to : date;
  const lines = [`📊 <b>${title[0].toUpperCase()}${title.slice(1)}</b>`, ""];
  if (inProgress) {
    lines[0] += " (hasta ahora)";
    lines.push(...totalLines(totals, null));
  } else {
    lines.push(...totalLines(totals, average, "media"));
  }
  lines.push("", `Usuarios, 7 días${inProgress ? " anteriores" : ""}: ${sparkline(dailyUsers(store, addDays(trendEnd, 1 - TREND_DAYS), trendEnd))}`);
  if (average && !inProgress) {
    lines.push("<i>Comparado con la media de los 7 días anteriores</i>");
  }
  return lines.join("\n");
}

/** The last complete days up to yesterday, compared with as many days before. */
export function periodReport(store: StatsStore, period: Period, now = new Date()): string {
  const days = PERIOD_DAYS[period];
  const from = addDays(now, -days);
  const to = addDays(now, -1);
  const previousFrom = addDays(from, -days);
  const previous = hasDataSince(store, previousFrom)
    ? store.totals(formatDate(previousFrom), formatDate(addDays(from, -1)))
    : null;
  const users = dailyUsers(store, from, to);
  const trend = period === "year" ? averages(users, YEAR_BARS) : users;

  return [
    `📊 <b>Últimos ${days} días</b>`,
    `${shortDay(from)} – ${shortDay(to)}`,
    "",
    ...totalLines(store.totals(formatDate(from), formatDate(to)), previous, "antes"),
    "",
    `Media: ${number.format(sum(users) / days)} usuarios al día`,
    `Tendencia: ${sparkline(trend)}`,
    `<i>${previous ? `Comparado con los ${days} días anteriores` : "Sin datos suficientes para comparar"}</i>`,
  ].join("\n");
}

function totalLines(totals: Totals, before: Totals | null, newUsersLabel = ""): string[] {
  const line = (icon: string, key: keyof Totals, one: string, many: string): string =>
    `${icon} ${number.format(totals[key])} ${totals[key] === 1 ? one : many}`;
  const change = (key: keyof Totals): string => (before ? formatChange(totals[key], before[key]) : "");
  return [
    line("👥", "users", "usuario", "usuarios") + change("users"),
    line("✨", "newUsers", "nuevo", "nuevos") +
      (before ? ` (${newUsersLabel}: ${number.format(before.newUsers)})` : ""),
    "",
    line("💬", "messages", "mensaje", "mensajes") + change("messages"),
    line("🔘", "buttonClicks", "clic", "clics") + change("buttonClicks"),
    line("🔎", "inlineQueries", "inline", "inline") + change("inlineQueries"),
  ];
}

export function formatChange(current: number, before: number): string {
  if (before === 0) return "";
  const percent = Math.round((current / before - 1) * 100);
  if (percent === 0) return "  = 0 %";
  return `  ${percent > 0 ? "▲" : "▼"} ${number.format(Math.abs(percent))} %`;
}

export function sparkline(values: number[]): string {
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  return values
    .map((v) => BARS[range === 0 ? 0 : Math.round(((v - min) / range) * (BARS.length - 1))])
    .join("");
}

/** Splits `values` into `count` similar groups and averages each one. */
export function averages(values: number[], count: number): number[] {
  return Array.from({ length: count }, (_, i) => {
    const group = values.slice(
      Math.floor((i * values.length) / count),
      Math.floor(((i + 1) * values.length) / count),
    );
    return sum(group) / group.length;
  });
}

function dailyUsers(store: StatsStore, from: Date, to: Date): number[] {
  const last = formatDate(to);
  const byDay = store.usersByDay(formatDate(from), last);
  const result: number[] = [];
  for (let date = from; formatDate(date) <= last; date = addDays(date, 1)) {
    result.push(byDay.get(formatDate(date)) ?? 0);
  }
  return result;
}

function hasDataSince(store: StatsStore, date: Date): boolean {
  const first = store.firstDate();
  return first != null && first <= formatDate(date);
}

function mapTotals(totals: Totals, fn: (n: number) => number): Totals {
  return Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, fn(v)])) as unknown as Totals;
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
