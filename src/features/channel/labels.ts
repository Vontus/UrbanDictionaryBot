import encode from "../definitions/encoder";
import type { QueuedWotd } from "./queue";

const day = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short" });

/** "2027-02-14" as "dom, 14 feb". */
export const dayLabel = (date: string): string => day.format(new Date(`${date}T00:00:00`));

export const occasionLabel = ({ occasion }: QueuedWotd): string =>
  occasion != null ? ` · ${encode(occasion)}` : "";
