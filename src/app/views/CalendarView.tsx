import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useI18n } from "../../i18n";
import {
  type AuraDateFormat,
  type Email,
  BrandLogo,
  GoogleLogo,
  Icon,
  computeDeadlineUrgency,
  formatAuraDate,
} from "../shared";

type CalendarViewMode = "Mois" | "Semaine" | "Lun–Ven" | "Jour";

type CalendarItem = {
  id: string;
  name: string;
  color: string;
  enabled: boolean;
  source: string;
  url?: string;
  lastSyncedAt?: string;
  builtIn?: boolean;
  timeOffsetMinutes?: number;
};

type CalendarCustomEvent = {
  id: string;
  dateKey: string;
  time: string;
  endTime?: string;
  durationMinutes?: number;
  title: string;
  calendar: string;
  color: string;
  notes?: string;
};

type CalendarIcsEvent = {
  id: string;
  calendarId: string;
  calendar: string;
  color: string;
  dateKey: string;
  time: string;
  endTime?: string;
  durationMinutes?: number;
  title: string;
  location?: string;
  description?: string;
  allDay?: boolean;
};

type CalendarFeedEvent = {
  uid: string;
  title: string;
  dateKey: string;
  time?: string | null;
  endTime?: string | null;
  durationMinutes?: number | null;
  endDateKey?: string | null;
  location?: string | null;
  description?: string | null;
  allDay: boolean;
};

type CalendarFeedResult = {
  calendarName?: string | null;
  events: CalendarFeedEvent[];
};

type CalendarEventItem = {
  id: string;
  dateKey: string;
  time: string;
  endTime?: string;
  hour: number | null;
  startMinutes: number | null;
  durationMinutes: number;
  title: string;
  calendar: string;
  color: string;
  emailId?: number;
  sender?: string;
  notes?: string;
  location?: string;
  isDeadline?: boolean;
  isIcs?: boolean;
  status: "past" | "today" | "upcoming";
  urgencyLabel?: string;
  urgencyTone?: "today" | "tomorrow" | "upcoming" | "past";
};

const CALENDAR_VIEW_STORAGE_KEY = "auramail-calendar-view";
const CALENDAR_CUSTOM_DAYS_STORAGE_KEY = "auramail-calendar-custom-days";
const CALENDAR_EVENTS_STORAGE_KEY = "auramail-calendar-events";
const CALENDARS_STORAGE_KEY = "auramail-calendars";
const CALENDAR_ICS_EVENTS_STORAGE_KEY = "auramail-calendar-ics-events";
const DEFAULT_WORKWEEK_DAYS = [0, 1, 2, 3, 4];

const DEFAULT_CALENDARS: CalendarItem[] = [
  {
    id: "aura-deadlines",
    name: "Échéances Aura",
    color: "#7161d0",
    enabled: true,
    source: "Automatique",
    builtIn: true,
  },
  {
    id: "aura-studio",
    name: "Aura Studio",
    color: "#4f9a82",
    enabled: true,
    source: "Google",
    builtIn: true,
  },
  {
    id: "personal",
    name: "Personnel",
    color: "#e09550",
    enabled: true,
    source: "iCloud",
    builtIn: true,
  },
  {
    id: "holidays",
    name: "Jours fériés",
    color: "#8b8790",
    enabled: false,
    source: "Abonnement ICS",
    builtIn: true,
  },
];

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function mapFeedEventsToIcsEvents(
  calendarId: string,
  calendarName: string,
  color: string,
  feedEvents: CalendarFeedEvent[],
): CalendarIcsEvent[] {
  return feedEvents.map((ev, idx) => ({
    id: `ics-${calendarId}-${ev.uid || "evt"}-${idx}`,
    calendarId,
    calendar: calendarName,
    color,
    dateKey: ev.dateKey,
    time: ev.allDay ? "" : ev.time || "",
    endTime: ev.allDay ? undefined : ev.endTime || undefined,
    durationMinutes:
      !ev.allDay && typeof ev.durationMinutes === "number" && ev.durationMinutes > 0
        ? ev.durationMinutes
        : undefined,
    title: ev.title,
    location: ev.location || undefined,
    description: ev.description || undefined,
    allDay: ev.allDay,
  }));
}

function parseTimeToMinutes(time?: string): number | null {
  if (!time) return null;
  const match = time.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function addMinutesToTime(time: string | undefined, deltaMinutes: number): string | undefined {
  const start = parseTimeToMinutes(time);
  if (start === null) return undefined;
  const mod = ((start + deltaMinutes) % 1440 + 1440) % 1440;
  return `${String(Math.floor(mod / 60)).padStart(2, "0")}:${String(mod % 60).padStart(2, "0")}`;
}

type LaidOutTimedEvent = {
  event: CalendarEventItem;
  topPx: number;
  heightPx: number;
  leftPct: number;
  widthPct: number;
};

function layoutDayTimedEvents(
  events: CalendarEventItem[],
  firstHour: number,
  lastHour: number,
  hourHeightPx: number,
): LaidOutTimedEvent[] {
  const minVisible = firstHour * 60;
  const maxVisible = (lastHour + 1) * 60;

  const timed = events
    .filter((ev) => ev.startMinutes !== null)
    .map((ev) => {
      const start = ev.startMinutes as number;
      const dur = Math.max(15, ev.durationMinutes || 60);
      const end = start + dur;
      return { ev, start, end };
    })
    .filter((item) => item.end > minVisible && item.start < maxVisible)
    .sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));

  if (timed.length === 0) return [];

  // Group into connected overlapping clusters
  const clusters: Array<typeof timed> = [];
  let currentCluster: typeof timed = [];
  let clusterEnd = -1;

  for (const item of timed) {
    if (currentCluster.length === 0 || item.start < clusterEnd) {
      currentCluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.end);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = item.end;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  const result: LaidOutTimedEvent[] = [];
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const assignments: Array<{ item: (typeof timed)[number]; col: number }> = [];

    for (const item of cluster) {
      let colIdx = colEnds.findIndex((endMin) => endMin <= item.start);
      if (colIdx === -1) {
        colIdx = colEnds.length;
        colEnds.push(item.end);
      } else {
        colEnds[colIdx] = item.end;
      }
      assignments.push({ item, col: colIdx });
    }

    const colCount = Math.max(1, colEnds.length);
    for (const { item, col } of assignments) {
      const clampedStart = Math.max(minVisible, item.start);
      const clampedEnd = Math.min(maxVisible, item.end);
      const topPx = ((clampedStart - minVisible) / 60) * hourHeightPx;
      const rawHeight = ((clampedEnd - clampedStart) / 60) * hourHeightPx;
      const heightPx = Math.max(20, rawHeight - 2);
      result.push({
        event: item.ev,
        topPx,
        heightPx,
        leftPct: (col / colCount) * 100,
        widthPct: 100 / colCount,
      });
    }
  }

  return result;
}

function applyTimeOffset(
  dateKey: string,
  time: string | undefined,
  offsetMinutes: number,
  allDay?: boolean,
): { dateKey: string; time?: string } {
  if (!offsetMinutes || allDay || !time) {
    return { dateKey, time };
  }
  const match = time.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    return { dateKey, time };
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    return { dateKey, time };
  }
  const totalMinutes = hours * 60 + minutes + offsetMinutes;
  const dayShift = Math.floor(totalMinutes / 1440);
  const modMinutes = ((totalMinutes % 1440) + 1440) % 1440;
  const nextHours = Math.floor(modMinutes / 60);
  const nextMins = modMinutes % 60;
  let nextDateKey = dateKey;
  if (dayShift !== 0) {
    const parsed = parseIsoDateLocal(dateKey);
    if (parsed) {
      nextDateKey = toIsoDateKey(addCalendarDays(parsed, dayShift));
    }
  }
  return {
    dateKey: nextDateKey,
    time: `${String(nextHours).padStart(2, "0")}:${String(nextMins).padStart(2, "0")}`,
  };
}

function formatOffsetBadge(offsetMinutes: number): string {
  const sign = offsetMinutes > 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (m === 0) return `${sign}${h}h`;
  if (h === 0) return `${sign}${m}m`;
  return `${sign}${h}h${String(m).padStart(2, "0")}`;
}

const TIME_OFFSET_MINUTES_LIST = [
  -720, -660, -600, -540, -480, -420, -360, -300, -240, -180, -120, -90, -60, -30,
  0,
  30, 60, 90, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660, 720,
];

function deriveFallbackCalendarName(url?: string, filename?: string): string {
  if (filename) {
    const stripped = filename.replace(/\.ics$/i, "").trim();
    if (stripped) return stripped;
  }
  if (url) {
    try {
      const normalized = url.trim().replace(/^webcals?:\/\//i, "https://");
      const parsed = new URL(normalized);
      if (parsed.hostname) return parsed.hostname;
    } catch {
      // ignore invalid URL
    }
  }
  return "ICS";
}

function toIsoDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseIsoDateLocal(iso?: string | null): Date | null {
  if (!iso) return null;
  const match = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== y ||
    dt.getMonth() !== m - 1 ||
    dt.getDate() !== d
  ) {
    return null;
  }
  return dt;
}

function addCalendarDays(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta, 12, 0, 0, 0);
}

function addCalendarMonths(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1, 12, 0, 0, 0);
}

function getMondayOfWeek(date: Date): Date {
  const isoDay = (date.getDay() + 6) % 7;
  return addCalendarDays(date, -isoDay);
}

function buildMonthGrid(anchor: Date): Array<{ date: Date; key: string; outside: boolean }> {
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1, 12, 0, 0, 0);
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = addCalendarDays(firstOfMonth, -startOffset);
  return Array.from({ length: 42 }, (_, idx) => {
    const date = addCalendarDays(gridStart, idx);
    return {
      date,
      key: toIsoDateKey(date),
      outside: date.getMonth() !== anchor.getMonth(),
    };
  });
}

function compareIsoToToday(dateKey: string, todayKey: string): "past" | "today" | "upcoming" {
  if (dateKey < todayKey) return "past";
  if (dateKey === todayKey) return "today";
  return "upcoming";
}

function parseEventHour(time?: string): number | null {
  if (!time) return null;
  const match = time.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
}

function capitalizeFirst(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export default function CalendarView({
  deadlineEmails,
  dateFormat,
  onOpenDeadline,
}: {
  deadlineEmails: Email[];
  dateFormat: AuraDateFormat;
  onOpenDeadline: (id: number) => void;
}) {
  const { locale, t } = useI18n();
  const weekdayShort = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: "short" });
    return Array.from({ length: 7 }, (_, i) =>
      capitalizeFirst(fmt.format(new Date(2024, 0, 1 + i))),
    );
  }, [locale]);
  const weekdayTiny = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: "narrow" });
    return Array.from({ length: 7 }, (_, i) =>
      fmt.format(new Date(2024, 0, 1 + i)).toUpperCase(),
    );
  }, [locale]);
  const calendarDisplayName = useCallback(
    (name: string) => {
      if (name === "Échéances Aura") return t("views.calendar.calAuraDeadlines");
      if (name === "Personnel") return t("views.calendar.calPersonal");
      if (name === "Jours fériés") return t("views.calendar.calHolidays");
      return name;
    },
    [t],
  );
  const sourceDisplayName = useCallback(
    (source: string) => {
      if (source === "Automatique") return t("views.calendar.sourceAuto");
      if (source === "Abonnement ICS") return t("views.calendar.sourceIcs");
      return source;
    },
    [t],
  );
  const todayDate = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  }, []);
  const todayKey = useMemo(() => toIsoDateKey(todayDate), [todayDate]);

  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [subscriptionOpen, setSubscriptionOpen] = useState(false);
  const [customDaysPopoverOpen, setCustomDaysPopoverOpen] = useState(false);
  const [prefillTime, setPrefillTime] = useState("09:00");
  const [selectedDate, setSelectedDate] = useState<Date>(todayDate);
  const [miniCalMonth, setMiniCalMonth] = useState<Date>(
    () => new Date(todayDate.getFullYear(), todayDate.getMonth(), 1, 12, 0, 0, 0),
  );
  const [calendarView, setCalendarView] = useState<CalendarViewMode>(() => {
    try {
      const saved = localStorage.getItem(CALENDAR_VIEW_STORAGE_KEY);
      if (saved === "Mois" || saved === "Semaine" || saved === "Lun–Ven" || saved === "Jour") {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return "Mois";
  });
  const [customWeekDays, setCustomWeekDays] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem(CALENDAR_CUSTOM_DAYS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = Array.from(
            new Set(parsed.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6)),
          ).sort((a, b) => a - b);
          if (valid.length > 0) return valid;
        }
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_WORKWEEK_DAYS;
  });
  const [calendars, setCalendars] = useState<CalendarItem[]>(() => {
    try {
      const raw = localStorage.getItem(CALENDARS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed
            .filter((item): item is CalendarItem => Boolean(item && typeof item.name === "string"))
            .map((item, idx) => ({
              id: typeof item.id === "string" && item.id ? item.id : `cal-${idx}-${item.name}`,
              name: item.name,
              color: typeof item.color === "string" ? item.color : "#4f9a82",
              enabled: Boolean(item.enabled),
              source: typeof item.source === "string" ? item.source : "Abonnement ICS",
              url: typeof item.url === "string" ? item.url : undefined,
              lastSyncedAt: typeof item.lastSyncedAt === "string" ? item.lastSyncedAt : undefined,
              builtIn: Boolean(item.builtIn),
              timeOffsetMinutes:
                typeof item.timeOffsetMinutes === "number" && Number.isFinite(item.timeOffsetMinutes)
                  ? item.timeOffsetMinutes
                  : undefined,
            }));
        }
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_CALENDARS;
  });
  const [customEvents, setCustomEvents] = useState<CalendarCustomEvent[]>(() => {
    try {
      const raw = localStorage.getItem(CALENDAR_EVENTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (ev): ev is CalendarCustomEvent =>
              Boolean(ev && typeof ev.id === "string" && typeof ev.dateKey === "string" && typeof ev.title === "string"),
          );
        }
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });
  const [icsEvents, setIcsEvents] = useState<CalendarIcsEvent[]>(() => {
    try {
      const raw = localStorage.getItem(CALENDAR_ICS_EVENTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (ev): ev is CalendarIcsEvent =>
              Boolean(
                ev &&
                  typeof ev.id === "string" &&
                  typeof ev.calendarId === "string" &&
                  typeof ev.calendar === "string" &&
                  typeof ev.dateKey === "string" &&
                  typeof ev.title === "string",
              ),
          );
        }
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  const [syncingCalendarIds, setSyncingCalendarIds] = useState<Record<string, boolean>>({});
  const [calibratingCalendarId, setCalibratingCalendarId] = useState<string | null>(null);
  const [subSource, setSubSource] = useState<string>("Google Calendar");
  const [subName, setSubName] = useState<string>("");
  const [subUrl, setSubUrl] = useState<string>("");
  const [subColor, setSubColor] = useState<string>("#4f9a82");
  const [subOffsetMinutes, setSubOffsetMinutes] = useState<number>(0);
  const [subLoading, setSubLoading] = useState<boolean>(false);
  const [subError, setSubError] = useState<string | null>(null);
  const [pendingIcsFile, setPendingIcsFile] = useState<{
    filename: string;
    result: CalendarFeedResult;
  } | null>(null);
  const [icsDropActive, setIcsDropActive] = useState<boolean>(false);
  const icsFileInputRef = useRef<HTMLInputElement | null>(null);
  const lastIcsDropRef = useRef<{ key: string; ts: number }>({ key: "", ts: 0 });
  const autoSyncedOnMountRef = useRef<boolean>(false);

  const openSubscriptionModal = useCallback(() => {
    setSubSource("Google Calendar");
    setSubName("");
    setSubUrl("");
    setSubColor("#4f9a82");
    setSubOffsetMinutes(0);
    setSubLoading(false);
    setSubError(null);
    setPendingIcsFile(null);
    setIcsDropActive(false);
    setSubscriptionOpen(true);
  }, []);

  const closeSubscriptionModal = useCallback(() => {
    setSubscriptionOpen(false);
    setSubLoading(false);
    setIcsDropActive(false);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CALENDAR_VIEW_STORAGE_KEY, calendarView);
    } catch {
      // ignore
    }
  }, [calendarView]);

  useEffect(() => {
    try {
      localStorage.setItem(CALENDAR_CUSTOM_DAYS_STORAGE_KEY, JSON.stringify(customWeekDays));
    } catch {
      // ignore
    }
  }, [customWeekDays]);

  useEffect(() => {
    try {
      localStorage.setItem(CALENDAR_EVENTS_STORAGE_KEY, JSON.stringify(customEvents));
    } catch {
      // ignore
    }
  }, [customEvents]);

  useEffect(() => {
    try {
      localStorage.setItem(CALENDARS_STORAGE_KEY, JSON.stringify(calendars));
    } catch {
      // ignore
    }
  }, [calendars]);

  useEffect(() => {
    try {
      localStorage.setItem(CALENDAR_ICS_EVENTS_STORAGE_KEY, JSON.stringify(icsEvents));
    } catch {
      // ignore
    }
  }, [icsEvents]);

  const syncCalendar = useCallback(async (cal: CalendarItem) => {
    if (!cal.url) return;
    setSyncingCalendarIds((prev) => ({ ...prev, [cal.id]: true }));
    try {
      const result = await invoke<CalendarFeedResult>("calendar_fetch_ics_url", {
        url: cal.url,
      });
      const nextEvents = mapFeedEventsToIcsEvents(cal.id, cal.name, cal.color, result.events);
      setIcsEvents((prev) => [...prev.filter((ev) => ev.calendarId !== cal.id), ...nextEvents]);
      const syncedAt = new Date().toISOString();
      setCalendars((prev) =>
        prev.map((item) => (item.id === cal.id ? { ...item, lastSyncedAt: syncedAt } : item)),
      );
    } catch {
      // keep existing events on background/manual sync error
    } finally {
      setSyncingCalendarIds((prev) => {
        const next = { ...prev };
        delete next[cal.id];
        return next;
      });
    }
  }, []);

  const deleteCalendar = useCallback((calId: string) => {
    setCalendars((prev) => prev.filter((item) => item.id !== calId));
    setIcsEvents((prev) => prev.filter((ev) => ev.calendarId !== calId));
  }, []);

  useEffect(() => {
    if (autoSyncedOnMountRef.current) return;
    autoSyncedOnMountRef.current = true;
    const urlCalendars = calendars.filter((c) => Boolean(c.url));
    for (const cal of urlCalendars) {
      void syncCalendar(cal);
    }
  }, [calendars, syncCalendar]);

  const handleLocalIcsText = useCallback(
    async (filename: string, rawIcs: string) => {
      setSubLoading(true);
      setSubError(null);
      try {
        const result = await invoke<CalendarFeedResult>("calendar_parse_ics_feed", { rawIcs });
        setPendingIcsFile({ filename, result });
        setSubSource("Abonnement ICS");
        setSubName((prev) => {
          if (prev.trim()) return prev;
          return result.calendarName?.trim() || deriveFallbackCalendarName(undefined, filename);
        });
      } catch (err) {
        setSubError(t("views.calendar.icsFetchError", { error: String(err) }));
      } finally {
        setSubLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (!subscriptionOpen) return;
    let isCancelled = false;
    const unlisteners: Array<() => void> = [];

    const handleDroppedIcsPaths = async (paths: string[]) => {
      if (isCancelled || paths.length === 0) return;
      const now = Date.now();
      const key = [...paths].sort().join("\n");
      if (now - lastIcsDropRef.current.ts < 400 && lastIcsDropRef.current.key === key) {
        return;
      }
      lastIcsDropRef.current = { key, ts: now };

      const icsPath = paths.find((p) => /\.ics$/i.test(p.trim()));
      if (!icsPath) return;

      try {
        const res = await invoke<{
          filename: string;
          mimeType: string;
          dataBase64: string;
        }>("read_attachment_from_path", { path: icsPath });
        if (isCancelled) return;
        const rawIcs = decodeBase64Utf8(res.dataBase64);
        await handleLocalIcsText(res.filename, rawIcs);
      } catch (err) {
        if (!isCancelled) {
          setSubError(t("views.calendar.icsFetchError", { error: String(err) }));
        }
      }
    };

    try {
      listen("auramail://drag-enter", () => {
        if (!isCancelled) setIcsDropActive(true);
      })
        .then((unlisten) => {
          if (isCancelled) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch(() => {});

      listen("auramail://drag-leave", () => {
        if (!isCancelled) setIcsDropActive(false);
      })
        .then((unlisten) => {
          if (isCancelled) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch(() => {});

      listen<{ paths?: string[] }>("auramail://drag-drop", (event) => {
        if (isCancelled) return;
        setIcsDropActive(false);
        if (event.payload?.paths?.length) {
          void handleDroppedIcsPaths(event.payload.paths);
        }
      })
        .then((unlisten) => {
          if (isCancelled) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch(() => {});

      getCurrentWindow()
        .onDragDropEvent((event) => {
          if (isCancelled) return;
          if (event.payload.type === "enter" || event.payload.type === "over") {
            setIcsDropActive(true);
          } else if (event.payload.type === "leave") {
            setIcsDropActive(false);
          } else if (event.payload.type === "drop") {
            setIcsDropActive(false);
            if (event.payload.paths?.length) {
              void handleDroppedIcsPaths(event.payload.paths);
            }
          }
        })
        .then((unlisten) => {
          if (isCancelled) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch(() => {});
    } catch {
      // pure browser dev mode
    }

    return () => {
      isCancelled = true;
      setIcsDropActive(false);
      for (const unlisten of unlisteners) {
        try {
          unlisten();
        } catch {
          // ignore
        }
      }
    };
  }, [subscriptionOpen, handleLocalIcsText, t]);

  const handleSubscriptionSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubError(null);
    const trimmedUrl = subUrl.trim();
    const trimmedName = subName.trim();

    if (subSource === "Abonnement ICS" && !trimmedUrl && !pendingIcsFile) {
      setSubError(t("views.calendar.icsUrlOrFileRequired"));
      return;
    }

    if (trimmedUrl) {
      setSubLoading(true);
      try {
        const result = await invoke<CalendarFeedResult>("calendar_fetch_ics_url", {
          url: trimmedUrl,
        });
        const finalName =
          trimmedName || result.calendarName?.trim() || deriveFallbackCalendarName(trimmedUrl);
        const calendarId = `cal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newCal: CalendarItem = {
          id: calendarId,
          name: finalName,
          color: subColor,
          enabled: true,
          source: subSource,
          url: trimmedUrl,
          lastSyncedAt: new Date().toISOString(),
          builtIn: false,
          timeOffsetMinutes: subOffsetMinutes || undefined,
        };
        const nextEvents = mapFeedEventsToIcsEvents(
          calendarId,
          finalName,
          subColor,
          result.events,
        );
        setCalendars((items) => [...items, newCal]);
        setIcsEvents((items) => [...items, ...nextEvents]);
        closeSubscriptionModal();
      } catch (err) {
        setSubError(t("views.calendar.icsFetchError", { error: String(err) }));
      } finally {
        setSubLoading(false);
      }
      return;
    }

    if (pendingIcsFile) {
      const finalName =
        trimmedName ||
        pendingIcsFile.result.calendarName?.trim() ||
        deriveFallbackCalendarName(undefined, pendingIcsFile.filename);
      const calendarId = `cal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const newCal: CalendarItem = {
        id: calendarId,
        name: finalName,
        color: subColor,
        enabled: true,
        source: subSource || "Abonnement ICS",
        lastSyncedAt: new Date().toISOString(),
        builtIn: false,
        timeOffsetMinutes: subOffsetMinutes || undefined,
      };
      const nextEvents = mapFeedEventsToIcsEvents(
        calendarId,
        finalName,
        subColor,
        pendingIcsFile.result.events,
      );
      setCalendars((items) => [...items, newCal]);
      setIcsEvents((items) => [...items, ...nextEvents]);
      closeSubscriptionModal();
      return;
    }

    const finalName = trimmedName || subSource;
    const calendarId = `cal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setCalendars((items) => [
      ...items,
      {
        id: calendarId,
        name: finalName,
        color: subColor,
        enabled: true,
        source: subSource,
        builtIn: false,
        timeOffsetMinutes: subOffsetMinutes || undefined,
      },
    ]);
    closeSubscriptionModal();
  };

  const selectedKey = useMemo(() => toIsoDateKey(selectedDate), [selectedDate]);

  const auraDeadlineEvents = useMemo<CalendarEventItem[]>(
    () =>
      deadlineEmails
        .map((email) => {
          const parsed = parseIsoDateLocal(email.deadline);
          if (!parsed) return null;
          const dateKey = toIsoDateKey(parsed);
          const urgency = computeDeadlineUrgency(dateKey);
          const status = compareIsoToToday(dateKey, todayKey);
          return {
            id: `deadline-${email.id}`,
            dateKey,
            time: t("views.calendar.deadlineTag"),
            hour: null,
            startMinutes: null,
            durationMinutes: 0,
            title: email.subject,
            calendar: "Échéances Aura",
            color: status === "past" ? "#8f7a81" : "#7161d0",
            emailId: email.id,
            sender: email.sender,
            isDeadline: true,
            status,
            urgencyLabel: urgency?.label,
            urgencyTone: urgency?.tone,
          } as CalendarEventItem;
        })
        .filter((ev): ev is CalendarEventItem => ev !== null),
    [deadlineEmails, todayKey, t],
  );

  const normalizedCustomEvents = useMemo<CalendarEventItem[]>(
    () =>
      customEvents.map((ev) => {
        const startMinutes = parseTimeToMinutes(ev.time);
        const endMinutes = parseTimeToMinutes(ev.endTime);
        let durationMinutes = ev.durationMinutes && ev.durationMinutes > 0 ? ev.durationMinutes : 60;
        if (startMinutes !== null && endMinutes !== null && endMinutes > startMinutes) {
          durationMinutes = endMinutes - startMinutes;
        }
        const computedEnd =
          ev.endTime ||
          (startMinutes !== null ? addMinutesToTime(ev.time, durationMinutes) : undefined);
        return {
          id: ev.id,
          dateKey: ev.dateKey,
          time: ev.time || t("views.calendar.allDay"),
          endTime: computedEnd,
          hour: parseEventHour(ev.time),
          startMinutes,
          durationMinutes,
          title: ev.title,
          calendar: ev.calendar,
          color: ev.color,
          notes: ev.notes,
          isDeadline: false,
          status: compareIsoToToday(ev.dateKey, todayKey),
        };
      }),
    [customEvents, todayKey, t],
  );

  const updateCalendarOffset = useCallback((calendarId: string, nextOffsetMinutes: number) => {
    const clamped = Math.max(-720, Math.min(720, nextOffsetMinutes));
    setCalendars((items) =>
      items.map((item) =>
        item.id === calendarId
          ? { ...item, timeOffsetMinutes: clamped === 0 ? undefined : clamped }
          : item,
      ),
    );
  }, []);

  const calendarOffsetMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const cal of calendars) {
      if (cal.timeOffsetMinutes) {
        map.set(cal.id, cal.timeOffsetMinutes);
      }
    }
    return map;
  }, [calendars]);

  const normalizedIcsEvents = useMemo<CalendarEventItem[]>(
    () =>
      icsEvents.map((ev) => {
        const offset = calendarOffsetMap.get(ev.calendarId) ?? 0;
        const adjusted = applyTimeOffset(ev.dateKey, ev.time, offset, ev.allDay);
        const startMinutes = ev.allDay ? null : parseTimeToMinutes(adjusted.time);
        const durationMinutes =
          !ev.allDay && ev.durationMinutes && ev.durationMinutes > 0 ? ev.durationMinutes : 60;
        const adjustedEndTime = ev.allDay
          ? undefined
          : ev.endTime
            ? applyTimeOffset(ev.dateKey, ev.endTime, offset, false).time
            : addMinutesToTime(adjusted.time, durationMinutes);
        const displayTime = ev.allDay
          ? t("views.calendar.allDay")
          : adjusted.time || t("views.calendar.allDay");
        return {
          id: ev.id,
          dateKey: adjusted.dateKey,
          time: displayTime,
          endTime: adjustedEndTime,
          hour: ev.allDay ? null : parseEventHour(adjusted.time),
          startMinutes,
          durationMinutes,
          title: ev.title,
          calendar: ev.calendar,
          color: ev.color,
          location: ev.location,
          notes: [ev.location, ev.description].filter(Boolean).join(" · ") || undefined,
          isDeadline: false,
          isIcs: true,
          status: compareIsoToToday(adjusted.dateKey, todayKey),
        };
      }),
    [icsEvents, calendarOffsetMap, todayKey, t],
  );

  const enabledCalendarNames = useMemo(
    () => new Set(calendars.filter((c) => c.enabled).map((c) => c.name)),
    [calendars],
  );

  const allEvents = useMemo(
    () =>
      [...auraDeadlineEvents, ...normalizedCustomEvents, ...normalizedIcsEvents].filter((ev) =>
        enabledCalendarNames.has(ev.calendar),
      ),
    [auraDeadlineEvents, normalizedCustomEvents, normalizedIcsEvents, enabledCalendarNames],
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const ev of allEvents) {
      const list = map.get(ev.dateKey);
      if (list) {
        list.push(ev);
      } else {
        map.set(ev.dateKey, [ev]);
      }
    }
    return map;
  }, [allEvents]);

  const monthDays = useMemo(() => buildMonthGrid(selectedDate), [selectedDate]);
  const miniMonthDays = useMemo(() => buildMonthGrid(miniCalMonth), [miniCalMonth]);

  const visibleWeekDayIndices = useMemo(
    () => (calendarView === "Semaine" ? [0, 1, 2, 3, 4, 5, 6] : customWeekDays),
    [calendarView, customWeekDays],
  );

  const weekDates = useMemo(() => {
    const monday = getMondayOfWeek(selectedDate);
    return visibleWeekDayIndices.map((offset) => ({
      offset,
      date: addCalendarDays(monday, offset),
      key: toIsoDateKey(addCalendarDays(monday, offset)),
    }));
  }, [selectedDate, visibleWeekDayIndices]);

  const periodTitle = useMemo(() => {
    if (calendarView === "Mois") {
      return capitalizeFirst(
        selectedDate.toLocaleDateString(locale, { month: "long", year: "numeric" }),
      );
    }
    if (calendarView === "Jour") {
      const weekday = capitalizeFirst(selectedDate.toLocaleDateString(locale, { weekday: "long" }));
      return `${weekday} · ${formatAuraDate(selectedKey, dateFormat)}`;
    }
    if (weekDates.length === 0) return "";
    const first = weekDates[0].date;
    const last = weekDates[weekDates.length - 1].date;
    if (first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear()) {
      const monthYear = capitalizeFirst(
        first.toLocaleDateString(locale, { month: "short", year: "numeric" }),
      );
      return `${first.getDate()} – ${last.getDate()} ${monthYear}`;
    }
    const startPart = first.toLocaleDateString(locale, { day: "numeric", month: "short" });
    const endPart = last.toLocaleDateString(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    return `${startPart} – ${endPart}`;
  }, [calendarView, selectedDate, selectedKey, dateFormat, weekDates, locale]);

  const selectDay = useCallback((nextDate: Date) => {
    const normalized = new Date(
      nextDate.getFullYear(),
      nextDate.getMonth(),
      nextDate.getDate(),
      12,
      0,
      0,
      0,
    );
    setSelectedDate(normalized);
    setMiniCalMonth(new Date(normalized.getFullYear(), normalized.getMonth(), 1, 12, 0, 0, 0));
  }, []);

  const navigatePeriod = useCallback(
    (dir: -1 | 1) => {
      if (calendarView === "Jour") {
        selectDay(addCalendarDays(selectedDate, dir));
      } else if (calendarView === "Semaine" || calendarView === "Lun–Ven") {
        selectDay(addCalendarDays(selectedDate, dir * 7));
      } else {
        selectDay(
          new Date(
            selectedDate.getFullYear(),
            selectedDate.getMonth() + dir,
            Math.min(selectedDate.getDate(), 28),
            12,
            0,
            0,
            0,
          ),
        );
      }
    },
    [calendarView, selectedDate, selectDay],
  );

  const jumpToToday = useCallback(() => {
    selectDay(todayDate);
  }, [selectDay, todayDate]);

  const toggleCustomWeekDay = (dayIdx: number) => {
    setCustomWeekDays((prev) => {
      if (prev.includes(dayIdx)) {
        if (prev.length <= 1) return prev;
        return prev.filter((d) => d !== dayIdx);
      }
      return [...prev, dayIdx].sort((a, b) => a - b);
    });
  };

  const openNewEventAt = (date: Date, time = "09:00") => {
    selectDay(date);
    setPrefillTime(time);
    setEventModalOpen(true);
  };

  const deleteCustomEvent = (id: string) => {
    setCustomEvents((items) => items.filter((item) => item.id !== id));
  };

  const selectedDayEvents = eventsByDate.get(selectedKey) || [];
  const isCustomWorkweekPreset =
    customWeekDays.length === 5 &&
    customWeekDays.every((d, idx) => d === DEFAULT_WORKWEEK_DAYS[idx]);

  const now = new Date();
  const nowHour = now.getHours();
  const nowPercent = (now.getMinutes() / 60) * 100;
  const weekHours = Array.from({ length: 13 }, (_, idx) => 8 + idx);
  const dayHours = Array.from({ length: 15 }, (_, idx) => 7 + idx);

  return (
    <section className="calendar-view">
      <header className="calendar-header">
        <div>
          <span className="section-kicker">
            <Icon name="calendar" size={13} />
            {t("views.calendar.kicker")}
          </span>
          <h1>{t("views.calendar.title")}</h1>
          <p>{t("views.calendar.subtitle")}</p>
        </div>
        <div className="calendar-header-actions">
          <div className="calendar-view-switch" role="tablist" aria-label={t("views.calendar.viewModeAria")}>
            {(
              [
                { id: "Mois", label: t("views.calendar.viewMonth") },
                { id: "Semaine", label: t("views.calendar.viewWeek") },
                {
                  id: "Lun–Ven",
                  label: isCustomWorkweekPreset
                    ? t("views.calendar.viewWorkweek")
                    : t("views.calendar.viewCustomDays", { count: customWeekDays.length }),
                },
                { id: "Jour", label: t("views.calendar.viewDay") },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={calendarView === item.id}
                className={calendarView === item.id ? "active" : ""}
                onClick={() => {
                  setCalendarView(item.id);
                  if (item.id !== "Lun–Ven") setCustomDaysPopoverOpen(false);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          {calendarView === "Lun–Ven" && (
            <div className="calendar-custom-days-wrap">
              <button
                type="button"
                className={`calendar-days-config-btn${customDaysPopoverOpen ? " active" : ""}`}
                onClick={() => setCustomDaysPopoverOpen((open) => !open)}
                title={t("views.calendar.customizeDaysTitle")}
              >
                <Icon name="settings" size={13} />
                {t("views.calendar.daysBtn")}
              </button>
              {customDaysPopoverOpen && (
                <div className="calendar-custom-days-popover" role="dialog" aria-label={t("views.calendar.daysDialogAria")}>
                  <div className="calendar-custom-days-head">
                    <b>{t("views.calendar.weekdaysTitle")}</b>
                    <button
                      type="button"
                      onClick={() => setCustomDaysPopoverOpen(false)}
                      aria-label={t("views.calendar.closeAria")}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  </div>
                  <div className="calendar-custom-days-pills">
                    {weekdayShort.map((label, idx) => {
                      const active = customWeekDays.includes(idx);
                      return (
                        <button
                          key={label}
                          type="button"
                          className={active ? "active" : ""}
                          onClick={() => toggleCustomWeekDay(idx)}
                        >
                          {label.replace(".", "")}
                        </button>
                      );
                    })}
                  </div>
                  <div className="calendar-custom-days-presets">
                    <button type="button" onClick={() => setCustomWeekDays([0, 1, 2, 3, 4])}>
                      {t("views.calendar.presetWorkweek")}
                    </button>
                    <button type="button" onClick={() => setCustomWeekDays([0, 1, 2, 3, 4, 5])}>
                      {t("views.calendar.presetMonSat")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            className="calendar-add-button"
            onClick={() => openNewEventAt(selectedDate, "09:00")}
          >
            <span>+</span>
            {t("views.calendar.newEvent")}
          </button>
        </div>
      </header>

      <div className="calendar-layout">
        <aside className="calendar-sidebar">
          <button type="button" className="calendar-today-button" onClick={jumpToToday}>
            {t("views.calendar.today")}
          </button>
          <div className="mini-calendar">
            <div>
              <b>
                {capitalizeFirst(
                  miniCalMonth.toLocaleDateString(locale, { month: "long", year: "numeric" }),
                )}
              </b>
              <span>
                <button
                  type="button"
                  aria-label={t("views.calendar.prevMonthAria")}
                  onClick={() => setMiniCalMonth((m) => addCalendarMonths(m, -1))}
                >
                  ‹
                </button>
                <button
                  type="button"
                  aria-label={t("views.calendar.nextMonthAria")}
                  onClick={() => setMiniCalMonth((m) => addCalendarMonths(m, 1))}
                >
                  ›
                </button>
              </span>
            </div>
            <div className="mini-calendar-grid weekdays">
              {weekdayTiny.map((day, index) => (
                <span key={`${day}-${index}`}>{day}</span>
              ))}
            </div>
            <div className="mini-calendar-grid">
              {miniMonthDays.map((cell) => {
                const isToday = cell.key === todayKey;
                const isSelected = cell.key === selectedKey;
                const hasEvents = (eventsByDate.get(cell.key)?.length ?? 0) > 0;
                return (
                  <button
                    key={cell.key}
                    type="button"
                    className={`${cell.outside ? "outside" : ""} ${isToday ? "today" : ""} ${
                      isSelected && !isToday ? "selected" : ""
                    } ${hasEvents ? "has-events" : ""}`}
                    onClick={() => selectDay(cell.date)}
                  >
                    {cell.date.getDate()}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="calendar-sources">
            <div className="calendar-sources-title">
              <span>{t("views.calendar.myCalendars")}</span>
              <button type="button" onClick={openSubscriptionModal}>
                +
              </button>
            </div>
            {calendars.map((calendar, index) => {
              const isSyncing = Boolean(syncingCalendarIds[calendar.id]);
              const offsetMinutes = calendar.timeOffsetMinutes ?? 0;
              const isCalibrating = calibratingCalendarId === calendar.id;
              return (
                <div key={calendar.id || `${calendar.name}-${index}`}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      minHeight: "35px",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCalendars((items) =>
                          items.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, enabled: !item.enabled } : item,
                          ),
                        )
                      }
                      style={{
                        flex: 1,
                        minWidth: 0,
                        minHeight: "35px",
                        display: "grid",
                        gridTemplateColumns: "auto 1fr",
                        alignItems: "center",
                        gap: "7px",
                        padding: "4px 3px",
                        textAlign: "left",
                      }}
                    >
                      <i
                        className={calendar.enabled ? "enabled" : ""}
                        style={{
                          "--calendar-color": calendar.color,
                          width: "13px",
                          height: "13px",
                          display: "grid",
                          placeItems: "center",
                          border: "1px solid var(--calendar-color)",
                          borderRadius: "3px",
                          color: "white",
                          background: calendar.enabled ? "var(--calendar-color)" : undefined,
                        } as React.CSSProperties}
                      >
                        {calendar.enabled && <Icon name="check" size={10} />}
                      </i>
                      <span style={{ minWidth: 0 }}>
                        <b
                          style={{
                            display: "block",
                            color: "var(--appearance-text, #554f5a)",
                            fontSize: "7.5px",
                            fontWeight: 500,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {calendarDisplayName(calendar.name)}
                        </b>
                        <small
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            marginTop: "1px",
                            color: "#aaa4ae",
                            fontSize: "6px",
                          }}
                        >
                          {calendar.source === "Google" && (
                            <span className="calendar-source-brand">
                              <GoogleLogo />
                            </span>
                          )}
                          {calendar.source === "iCloud" && (
                            <span className="calendar-source-brand">
                              <BrandLogo brand="apple" label="Apple" />
                            </span>
                          )}
                          <span>{sourceDisplayName(calendar.source)}</span>
                          {offsetMinutes !== 0 && (
                            <span
                              style={{
                                padding: "0 4px",
                                borderRadius: "4px",
                                background: "rgba(110, 95, 202, 0.14)",
                                color: "#6e5fca",
                                fontWeight: 600,
                              }}
                            >
                              {formatOffsetBadge(offsetMinutes)}
                            </span>
                          )}
                        </small>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={t("views.calendar.calibrateAria")}
                      title={t("views.calendar.calibrateAria")}
                      onClick={(e) => {
                        e.stopPropagation();
                        setCalibratingCalendarId((prev) =>
                          prev === calendar.id ? null : calendar.id,
                        );
                      }}
                      style={{
                        padding: "4px",
                        borderRadius: "4px",
                        color: isCalibrating || offsetMinutes !== 0 ? "#6e5fca" : "#8b8790",
                        flexShrink: 0,
                      }}
                    >
                      <Icon name="clock" size={13} />
                    </button>
                    {calendar.url && (
                      <button
                        type="button"
                        aria-label={t("views.calendar.syncCalendarAria")}
                        title={
                          calendar.lastSyncedAt
                            ? `${t("views.calendar.syncCalendarAria")} (${t("views.calendar.lastSynced")})`
                            : t("views.calendar.syncCalendarAria")
                        }
                        disabled={isSyncing}
                        onClick={(e) => {
                          e.stopPropagation();
                          void syncCalendar(calendar);
                        }}
                        style={{
                          padding: "4px",
                          borderRadius: "4px",
                          color: isSyncing ? "#6e5fca" : "#8b8790",
                          opacity: isSyncing ? 0.6 : 1,
                          flexShrink: 0,
                        }}
                      >
                        <Icon name="refresh" size={13} />
                      </button>
                    )}
                    {!calendar.builtIn && (
                      <button
                        type="button"
                        aria-label={t("views.calendar.deleteCalendarAria")}
                        title={t("views.calendar.deleteCalendarAria")}
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteCalendar(calendar.id);
                        }}
                        style={{
                          padding: "4px",
                          borderRadius: "4px",
                          color: "#b45a68",
                          flexShrink: 0,
                        }}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    )}
                  </div>
                  {isCalibrating && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "4px",
                        padding: "4px 6px 6px 22px",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => updateCalendarOffset(calendar.id, offsetMinutes - 60)}
                        style={{
                          padding: "2px 6px",
                          borderRadius: "4px",
                          border: "1px solid var(--appearance-border, #d5d0da)",
                          fontSize: "6.5px",
                          color: "var(--appearance-text, #554f5a)",
                        }}
                      >
                        -1h
                      </button>
                      <select
                        aria-label={t("views.calendar.timeOffsetLabel")}
                        value={offsetMinutes}
                        onChange={(e) =>
                          updateCalendarOffset(calendar.id, Number(e.target.value))
                        }
                        style={{
                          flex: 1,
                          minWidth: 0,
                          padding: "2px 4px",
                          borderRadius: "4px",
                          border: "1px solid var(--appearance-border, #d5d0da)",
                          fontSize: "6.5px",
                          background: "transparent",
                          color: "var(--appearance-text, #554f5a)",
                        }}
                      >
                        {TIME_OFFSET_MINUTES_LIST.map((mins) => (
                          <option key={mins} value={mins}>
                            {mins === 0
                              ? t("views.calendar.timeOffsetAuto")
                              : formatOffsetBadge(mins)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => updateCalendarOffset(calendar.id, offsetMinutes + 60)}
                        style={{
                          padding: "2px 6px",
                          borderRadius: "4px",
                          border: "1px solid var(--appearance-border, #d5d0da)",
                          fontSize: "6.5px",
                          color: "var(--appearance-text, #554f5a)",
                        }}
                      >
                        +1h
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className="subscribe-calendar-button"
              onClick={openSubscriptionModal}
            >
              <Icon name="calendar" size={14} />
              {t("views.calendar.addCalendar")}
            </button>
          </div>
        </aside>

        <div className="calendar-main">
          <div className="calendar-month-toolbar">
            <div>
              <button
                type="button"
                aria-label={t("views.calendar.prevPeriodAria")}
                onClick={() => navigatePeriod(-1)}
              >
                <Icon name="arrowLeft" size={16} />
              </button>
              <button
                type="button"
                aria-label={t("views.calendar.nextPeriodAria")}
                onClick={() => navigatePeriod(1)}
              >
                <Icon name="arrowLeft" size={16} />
              </button>
              <button
                type="button"
                className="calendar-toolbar-today"
                onClick={jumpToToday}
              >
                {t("views.calendar.today")}
              </button>
              <h2>{periodTitle}</h2>
            </div>
            <span>
              <i />
              {deadlineEmails.length === 1
                ? t("views.calendar.deadlineOne")
                : t("views.calendar.deadlineMany", { count: deadlineEmails.length })}
            </span>
          </div>

          {calendarView === "Mois" && (
            <>
              <div className="month-calendar">
                <div className="month-weekdays">
                  {weekdayShort.map((day) => (
                    <span key={day}>{day}</span>
                  ))}
                </div>
                <div className="month-grid">
                  {monthDays.map((cell) => {
                    const dayEvents = eventsByDate.get(cell.key) || [];
                    const isToday = cell.key === todayKey;
                    const isSelected = cell.key === selectedKey;
                    return (
                      <button
                        type="button"
                        key={cell.key}
                        className={`calendar-day ${cell.outside ? "outside" : ""} ${
                          isToday ? "today" : ""
                        } ${isSelected ? "selected" : ""}`}
                        onClick={() => selectDay(cell.date)}
                      >
                        <span>{cell.date.getDate()}</span>
                        <div>
                          {dayEvents.slice(0, 2).map((event) => (
                            <i
                              key={event.id}
                              className={`calendar-event-pill status-${event.status}`}
                              style={{ "--event-color": event.color } as React.CSSProperties}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectDay(cell.date);
                                if (event.emailId !== undefined) {
                                  onOpenDeadline(event.emailId);
                                }
                              }}
                            >
                              <small>{event.time}</small>
                              {event.title}
                            </i>
                          ))}
                        </div>
                        {dayEvents.length > 2 && <b>+{dayEvents.length - 2}</b>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="calendar-selected-day-panel">
                <div className="calendar-selected-day-head">
                  <div>
                    <strong>
                      {capitalizeFirst(selectedDate.toLocaleDateString(locale, { weekday: "long" }))}{" "}
                      · {formatAuraDate(selectedKey, dateFormat)}
                    </strong>
                    <span>
                      {selectedDayEvents.length === 0
                        ? t("views.calendar.noEvents")
                        : selectedDayEvents.length === 1
                          ? t("views.calendar.itemOne")
                          : t("views.calendar.itemMany", { count: selectedDayEvents.length })}
                    </span>
                  </div>
                  <div className="calendar-selected-day-actions">
                    <button
                      type="button"
                      onClick={() => setCalendarView("Jour")}
                    >
                      {t("views.calendar.dayViewBtn")}
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => openNewEventAt(selectedDate, "09:00")}
                    >
                      {t("views.calendar.addBtn")}
                    </button>
                  </div>
                </div>
                {selectedDayEvents.length > 0 && (
                  <div className="calendar-selected-day-list">
                    {selectedDayEvents.map((ev) => (
                      <div key={ev.id} className="calendar-selected-day-item">
                        <i style={{ background: ev.color }} />
                        <div className="calendar-selected-day-copy">
                          <b>{ev.title}</b>
                          <small>
                            {ev.endTime ? `${ev.time}–${ev.endTime}` : ev.time}
                            {ev.sender ? ` · ${ev.sender}` : ` · ${calendarDisplayName(ev.calendar)}`}
                          </small>
                        </div>
                        {ev.urgencyLabel && (
                          <span className={`urgency urgency-${ev.urgencyTone || "upcoming"}`}>
                            {ev.urgencyLabel}
                          </span>
                        )}
                        {ev.emailId !== undefined ? (
                          <button
                            type="button"
                            className="calendar-item-action"
                            onClick={() => onOpenDeadline(ev.emailId!)}
                          >
                            {t("views.calendar.openEmail")}
                          </button>
                        ) : !ev.isIcs ? (
                          <button
                            type="button"
                            className="calendar-item-action danger"
                            onClick={() => deleteCustomEvent(ev.id)}
                          >
                            {t("views.calendar.delete")}
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {(calendarView === "Semaine" || calendarView === "Lun–Ven") && (
            <div
              className="week-calendar"
              style={{ "--week-cols": Math.max(1, weekDates.length) } as React.CSSProperties}
            >
              <div className="week-header-row">
                <div className="week-corner-cell">{t("views.calendar.hourHeader")}</div>
                {weekDates.map((wd) => {
                  const isToday = wd.key === todayKey;
                  const isSelected = wd.key === selectedKey;
                  return (
                    <button
                      key={wd.key}
                      type="button"
                      className={`week-day-header ${isToday ? "today" : ""} ${
                        isSelected ? "selected" : ""
                      }`}
                      onClick={() => selectDay(wd.date)}
                      onDoubleClick={() => {
                        selectDay(wd.date);
                        setCalendarView("Jour");
                      }}
                    >
                      <span>{weekdayShort[wd.offset]}</span>
                      <strong>{wd.date.getDate()}</strong>
                    </button>
                  );
                })}
              </div>

              <div className="week-allday-row">
                <div className="week-allday-label">{t("views.calendar.allDay")}</div>
                {weekDates.map((wd) => {
                  const allDayEvents = (eventsByDate.get(wd.key) || []).filter(
                    (ev) => ev.hour === null,
                  );
                  return (
                    <div key={`allday-${wd.key}`} className="week-allday-cell">
                      {allDayEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          className={`week-event-chip status-${ev.status}`}
                          style={{ "--event-color": ev.color } as React.CSSProperties}
                          onClick={() => {
                            selectDay(wd.date);
                            if (ev.emailId !== undefined) onOpenDeadline(ev.emailId);
                          }}
                        >
                          <small>{ev.urgencyLabel || ev.time}</small>
                          <span>{ev.title}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>

              <div className="week-time-scroll">
                <div className="week-time-grid">
                  {weekHours.map((hour) => (
                    <div key={`row-${hour}`} className="week-time-row">
                      <div className="week-hour-label">{`${String(hour).padStart(2, "0")}:00`}</div>
                      {weekDates.map((wd) => {
                        const showNowLine = wd.key === todayKey && nowHour === hour;
                        return (
                          <div
                            key={`${wd.key}-${hour}`}
                            className={`week-time-cell ${wd.key === selectedKey ? "selected" : ""}`}
                            onClick={() =>
                              openNewEventAt(wd.date, `${String(hour).padStart(2, "0")}:00`)
                            }
                          >
                            {showNowLine && (
                              <span
                                className="week-now-line"
                                style={{ top: `${nowPercent}%` }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  <div className="week-events-overlay">
                    <div className="week-events-gutter" />
                    {weekDates.map((wd) => {
                      const laidOut = layoutDayTimedEvents(
                        eventsByDate.get(wd.key) || [],
                        weekHours[0],
                        weekHours[weekHours.length - 1],
                        48,
                      );
                      return (
                        <div key={`col-${wd.key}`} className="week-events-col">
                          {laidOut.map(({ event: ev, topPx, heightPx, leftPct, widthPct }) => (
                            <button
                              key={ev.id}
                              type="button"
                              className={`week-event-chip timed status-${ev.status}`}
                              style={{
                                "--event-color": ev.color,
                                top: `${topPx}px`,
                                height: `${heightPx}px`,
                                left: `calc(${leftPct}% + 2px)`,
                                width: `calc(${widthPct}% - 4px)`,
                              } as React.CSSProperties}
                              title={`${ev.endTime ? `${ev.time}–${ev.endTime}` : ev.time} · ${ev.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectDay(wd.date);
                                if (ev.emailId !== undefined) onOpenDeadline(ev.emailId);
                              }}
                            >
                              <small>{ev.endTime ? `${ev.time}–${ev.endTime}` : ev.time}</small>
                              <span>{ev.title}</span>
                              {heightPx >= 42 && ev.location && (
                                <em className="week-event-loc">{ev.location}</em>
                              )}
                            </button>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {calendarView === "Jour" && (
            <div className="day-calendar">
              <div className="day-nav-bar">
                <div className="day-nav-buttons">
                  <button type="button" onClick={() => selectDay(addCalendarDays(selectedDate, -1))}>
                    {t("views.calendar.prevDay")}
                  </button>
                  <button type="button" className="today-pill" onClick={jumpToToday}>
                    {t("views.calendar.today")}
                  </button>
                  <button type="button" onClick={() => selectDay(addCalendarDays(selectedDate, 1))}>
                    {t("views.calendar.nextDay")}
                  </button>
                </div>
                <span className="day-nav-count">
                  {selectedDayEvents.length === 1
                    ? t("views.calendar.itemOne")
                    : t("views.calendar.itemMany", { count: selectedDayEvents.length })}
                </span>
              </div>

              <div className="day-allday-section">
                <div className="day-section-title">{t("views.calendar.allDaySection")}</div>
                {selectedDayEvents.filter((ev) => ev.hour === null).length === 0 ? (
                  <p className="day-allday-empty">
                    {t("views.calendar.noAllDayEvents")}
                  </p>
                ) : (
                  <div className="day-allday-list">
                    {selectedDayEvents
                      .filter((ev) => ev.hour === null)
                      .map((ev) => (
                        <div
                          key={ev.id}
                          className={`day-event-card status-${ev.status}`}
                          style={{ "--event-color": ev.color } as React.CSSProperties}
                        >
                          <div className="day-event-main">
                            <b>{ev.title}</b>
                            <small>
                              {ev.sender ? `${ev.sender} · ` : ""}
                              {calendarDisplayName(ev.calendar)}
                            </small>
                          </div>
                          {ev.urgencyLabel && (
                            <span className={`urgency urgency-${ev.urgencyTone || "upcoming"}`}>
                              {ev.urgencyLabel}
                            </span>
                          )}
                          {ev.emailId !== undefined ? (
                            <button
                              type="button"
                              className="calendar-item-action"
                              onClick={() => onOpenDeadline(ev.emailId!)}
                            >
                              {t("views.calendar.openEmail")}
                            </button>
                          ) : !ev.isIcs ? (
                            <button
                              type="button"
                              className="calendar-item-action danger"
                              onClick={() => deleteCustomEvent(ev.id)}
                            >
                              {t("views.calendar.delete")}
                            </button>
                          ) : null}
                        </div>
                      ))}
                  </div>
                )}
              </div>

              <div className="day-timeline">
                {dayHours.map((hour) => {
                  const showNowLine = selectedKey === todayKey && nowHour === hour;
                  return (
                    <div
                      key={`day-${hour}`}
                      className="day-slot-row"
                      onClick={() =>
                        openNewEventAt(selectedDate, `${String(hour).padStart(2, "0")}:00`)
                      }
                    >
                      <span className="day-slot-hour">{`${String(hour).padStart(2, "0")}:00`}</span>
                      <div className="day-slot-body">
                        {showNowLine && (
                          <span className="day-now-line" style={{ top: `${nowPercent}%` }} />
                        )}
                      </div>
                    </div>
                  );
                })}
                <div className="day-events-overlay">
                  {layoutDayTimedEvents(
                    selectedDayEvents,
                    dayHours[0],
                    dayHours[dayHours.length - 1],
                    56,
                  ).map(({ event: ev, topPx, heightPx, leftPct, widthPct }) => (
                    <div
                      key={ev.id}
                      className={`day-event-card timed status-${ev.status}`}
                      style={{
                        "--event-color": ev.color,
                        top: `${topPx}px`,
                        height: `${heightPx}px`,
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                      } as React.CSSProperties}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="day-event-main">
                        <b>
                          {ev.endTime ? `${ev.time}–${ev.endTime}` : ev.time} · {ev.title}
                        </b>
                        {heightPx >= 36 && (
                          <small>
                            {calendarDisplayName(ev.calendar)}
                            {ev.notes ? ` · ${ev.notes}` : ""}
                          </small>
                        )}
                      </div>
                      {ev.emailId !== undefined ? (
                        <button
                          type="button"
                          className="calendar-item-action"
                          onClick={() => onOpenDeadline(ev.emailId!)}
                        >
                          {t("views.calendar.openEmail")}
                        </button>
                      ) : !ev.isIcs ? (
                        <button
                          type="button"
                          className="calendar-item-action danger"
                          onClick={() => deleteCustomEvent(ev.id)}
                        >
                          {t("views.calendar.delete")}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {eventModalOpen && (
        <div className="calendar-modal-backdrop" onMouseDown={() => setEventModalOpen(false)}>
          <form
            className="calendar-event-modal"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const calendarName = String(data.get("calendar"));
              const calendar = calendars.find((item) => item.name === calendarName) || calendars[0];
              const chosenDateKey = String(data.get("date") || selectedKey);
              const chosenDate = parseIsoDateLocal(chosenDateKey);
              if (chosenDate) selectDay(chosenDate);
              const startTime = String(data.get("time") || "09:00");
              const endTimeRaw = String(data.get("endTime") || "").trim();
              const startMins = parseTimeToMinutes(startTime);
              const endMins = parseTimeToMinutes(endTimeRaw);
              const durationMinutes =
                startMins !== null && endMins !== null && endMins > startMins
                  ? endMins - startMins
                  : 60;
              setCustomEvents((items) => [
                ...items,
                {
                  id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  dateKey: chosenDate ? toIsoDateKey(chosenDate) : selectedKey,
                  time: startTime,
                  endTime: endTimeRaw || addMinutesToTime(startTime, 60),
                  durationMinutes,
                  title: String(data.get("title") || "").trim(),
                  calendar: calendarName,
                  color: calendar.color,
                  notes: String(data.get("notes") || "").trim() || undefined,
                },
              ]);
              setEventModalOpen(false);
            }}
          >
            <header>
              <div>
                <span>
                  <Icon name="calendar" size={17} />
                </span>
                <b>{t("views.calendar.newEvent")}</b>
              </div>
              <button type="button" onClick={() => setEventModalOpen(false)}>
                <Icon name="close" size={17} />
              </button>
            </header>
            <div className="calendar-event-body">
              <label className="event-title-field">
                <input required name="title" autoFocus placeholder={t("views.calendar.eventTitlePlaceholder")} />
              </label>
              <div className="event-form-row">
                <span>
                  <Icon name="clock" size={16} />
                </span>
                <div>
                  <label>
                    <span>{t("views.calendar.dateLabel")}</span>
                    <input name="date" type="date" defaultValue={selectedKey} required />
                  </label>
                  <label>
                    <span>{t("views.calendar.timeLabel")}</span>
                    <input required name="time" type="time" defaultValue={prefillTime} />
                  </label>
                  <label>
                    <span>–</span>
                    <input
                      name="endTime"
                      type="time"
                      defaultValue={addMinutesToTime(prefillTime, 60) || "10:00"}
                    />
                  </label>
                </div>
              </div>
              <div className="event-form-row">
                <span>
                  <Icon name="calendar" size={16} />
                </span>
                <label>
                  <span>{t("views.calendar.calendarLabel")}</span>
                  <select name="calendar">
                    {calendars.map((calendar) => (
                      <option key={calendar.name} value={calendar.name}>
                        {calendarDisplayName(calendar.name)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="event-form-row">
                <span>
                  <Icon name="users" size={16} />
                </span>
                <label>
                  <span>{t("views.calendar.guestsLabel")}</span>
                  <input name="guests" placeholder={t("views.calendar.guestsPlaceholder")} />
                </label>
              </div>
              <label className="event-note-field">
                <span>{t("views.calendar.notesLabel")}</span>
                <textarea name="notes" placeholder={t("views.calendar.notesPlaceholder")} />
              </label>
            </div>
            <footer>
              <button type="button" onClick={() => setEventModalOpen(false)}>
                {t("views.calendar.cancel")}
              </button>
              <button type="submit">{t("views.calendar.createEvent")}</button>
            </footer>
          </form>
        </div>
      )}

      {subscriptionOpen && (
        <div className="calendar-modal-backdrop" onMouseDown={closeSubscriptionModal}>
          <form
            className="calendar-subscription-modal"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={handleSubscriptionSubmit}
          >
            <header>
              <div>
                <span>
                  <Icon name="calendar" size={17} />
                </span>
                <div>
                  <b>{t("views.calendar.addCalendar")}</b>
                  <small>{t("views.calendar.addCalendarSubtitle")}</small>
                </div>
              </div>
              <button type="button" onClick={closeSubscriptionModal}>
                <Icon name="close" size={17} />
              </button>
            </header>
            <div className="subscription-body">
              <div className="calendar-provider-options">
                <label>
                  <input
                    type="radio"
                    name="source"
                    value="Google Calendar"
                    checked={subSource === "Google Calendar"}
                    onChange={() => setSubSource("Google Calendar")}
                  />
                  <span className="provider-google">
                    <BrandLogo brand="google-calendar" label="Google Calendar" />
                  </span>
                  <b>Google</b>
                  <small>{t("views.calendar.connectAccountSub")}</small>
                </label>
                <label>
                  <input
                    type="radio"
                    name="source"
                    value="iCloud"
                    checked={subSource === "iCloud"}
                    onChange={() => setSubSource("iCloud")}
                  />
                  <span className="provider-icloud">
                    <BrandLogo brand="apple" label="Apple iCloud" />
                  </span>
                  <b>iCloud</b>
                  <small>{t("views.calendar.appleCalendarSub")}</small>
                </label>
                <label>
                  <input
                    type="radio"
                    name="source"
                    value="Abonnement ICS"
                    checked={subSource === "Abonnement ICS"}
                    onChange={() => setSubSource("Abonnement ICS")}
                  />
                  <span className="provider-ics">ICS</span>
                  <b>{t("views.calendar.subscriptionTitle")}</b>
                  <small>{t("views.calendar.icsSub")}</small>
                </label>
              </div>
              {subError && (
                <div
                  role="alert"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    marginBottom: "12px",
                    padding: "8px 10px",
                    borderRadius: "6px",
                    border: "1px solid #e4b4bc",
                    background: "#fdf2f4",
                    color: "#9f3143",
                    fontSize: "8px",
                    lineHeight: 1.4,
                  }}
                >
                  <Icon name="alertTriangle" size={14} />
                  <span>{subError}</span>
                </div>
              )}
              <label>
                <span>{t("views.calendar.calendarNameLabel")}</span>
                <input
                  name="name"
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder={t("views.calendar.calendarNamePlaceholder")}
                />
              </label>
              <label>
                <span>{t("views.calendar.calendarUrlLabel")}</span>
                <input
                  name="url"
                  type="text"
                  value={subUrl}
                  onChange={(e) => {
                    setSubUrl(e.target.value);
                    if (e.target.value.trim()) setPendingIcsFile(null);
                  }}
                  placeholder={t("views.calendar.calendarUrlPlaceholder")}
                />
                <small>{t("views.calendar.calendarUrlHint")}</small>
              </label>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIcsDropActive(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIcsDropActive(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIcsDropActive(false);
                  const file = Array.from(e.dataTransfer.files).find((f) =>
                    /\.ics$/i.test(f.name) || f.type === "text/calendar",
                  );
                  if (file) {
                    void file.text().then((text) => handleLocalIcsText(file.name, text));
                  }
                }}
                onClick={() => icsFileInputRef.current?.click()}
                style={{
                  marginTop: "10px",
                  padding: "10px 12px",
                  border: `1px dashed ${icsDropActive ? "#6e5fca" : "var(--appearance-border, #d5d0da)"}`,
                  borderRadius: "7px",
                  background: icsDropActive ? "rgba(110, 95, 202, 0.08)" : "transparent",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: "7.5px",
                      fontWeight: 600,
                      color: "var(--appearance-text, #4b4650)",
                    }}
                  >
                    {t("views.calendar.icsFileLabel")}
                  </div>
                  <div
                    style={{
                      fontSize: "7px",
                      color: pendingIcsFile ? "#4f9a82" : "#85808a",
                      marginTop: "2px",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {pendingIcsFile
                      ? t("views.calendar.icsFileLoaded", {
                          filename: pendingIcsFile.filename,
                          count: pendingIcsFile.result.events.length,
                        })
                      : t("views.calendar.icsFileHint")}
                  </div>
                </div>
                <Icon name="paperclip" size={14} />
                <input
                  ref={icsFileInputRef}
                  type="file"
                  accept=".ics,text/calendar"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      void file.text().then((text) => handleLocalIcsText(file.name, text));
                    }
                    e.target.value = "";
                  }}
                />
              </div>
              <label className="subscription-color">
                <span>{t("views.calendar.colorLabel")}</span>
                <input
                  name="color"
                  type="color"
                  value={subColor}
                  onChange={(e) => setSubColor(e.target.value)}
                />
              </label>
              <label>
                <span>{t("views.calendar.timeOffsetLabel")}</span>
                <select
                  name="timeOffsetMinutes"
                  value={subOffsetMinutes}
                  onChange={(e) => setSubOffsetMinutes(Number(e.target.value))}
                >
                  {TIME_OFFSET_MINUTES_LIST.map((mins) => (
                    <option key={mins} value={mins}>
                      {mins === 0 ? t("views.calendar.timeOffsetAuto") : formatOffsetBadge(mins)}
                    </option>
                  ))}
                </select>
                <small>{t("views.calendar.timeOffsetHint")}</small>
              </label>
              <div className="subscription-info">
                <Icon name="sparkles" size={15} />
                <p>{t("views.calendar.subscriptionInfo")}</p>
              </div>
            </div>
            <footer>
              <button type="button" onClick={closeSubscriptionModal} disabled={subLoading}>
                {t("views.calendar.cancel")}
              </button>
              <button type="submit" disabled={subLoading}>
                {subLoading ? t("views.calendar.icsAdding") : t("views.calendar.addCalendarSubmit")}
              </button>
            </footer>
          </form>
        </div>
      )}
    </section>
  );
}

