import { useCallback, useEffect, useMemo, useState } from "react";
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

type CalendarCustomEvent = {
  id: string;
  dateKey: string;
  time: string;
  title: string;
  calendar: string;
  color: string;
  notes?: string;
};

type CalendarEventItem = {
  id: string;
  dateKey: string;
  time: string;
  hour: number | null;
  title: string;
  calendar: string;
  color: string;
  emailId?: number;
  sender?: string;
  notes?: string;
  isDeadline?: boolean;
  status: "past" | "today" | "upcoming";
  urgencyLabel?: string;
  urgencyTone?: "today" | "tomorrow" | "upcoming" | "past";
};

const CALENDAR_VIEW_STORAGE_KEY = "auramail-calendar-view";
const CALENDAR_CUSTOM_DAYS_STORAGE_KEY = "auramail-calendar-custom-days";
const CALENDAR_EVENTS_STORAGE_KEY = "auramail-calendar-events";
const WEEKDAY_SHORT_FR = ["Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam.", "Dim."];
const WEEKDAY_TINY_FR = ["L", "M", "M", "J", "V", "S", "D"];
const DEFAULT_WORKWEEK_DAYS = [0, 1, 2, 3, 4];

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

function capitalizeFr(s: string): string {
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
  const [calendars, setCalendars] = useState([
    { name: "Échéances Aura", color: "#7161d0", enabled: true, source: "Automatique" },
    { name: "Aura Studio", color: "#4f9a82", enabled: true, source: "Google" },
    { name: "Personnel", color: "#e09550", enabled: true, source: "iCloud" },
    { name: "Jours fériés", color: "#8b8790", enabled: false, source: "Abonnement ICS" },
  ]);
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
            time: "Échéance",
            hour: null,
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
    [deadlineEmails, todayKey],
  );

  const normalizedCustomEvents = useMemo<CalendarEventItem[]>(
    () =>
      customEvents.map((ev) => ({
        id: ev.id,
        dateKey: ev.dateKey,
        time: ev.time || "Journée",
        hour: parseEventHour(ev.time),
        title: ev.title,
        calendar: ev.calendar,
        color: ev.color,
        notes: ev.notes,
        isDeadline: false,
        status: compareIsoToToday(ev.dateKey, todayKey),
      })),
    [customEvents, todayKey],
  );

  const enabledCalendarNames = useMemo(
    () => new Set(calendars.filter((c) => c.enabled).map((c) => c.name)),
    [calendars],
  );

  const events = useMemo(
    () =>
      [...auraDeadlineEvents, ...normalizedCustomEvents].filter((ev) =>
        enabledCalendarNames.has(ev.calendar),
      ),
    [auraDeadlineEvents, normalizedCustomEvents, enabledCalendarNames],
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const ev of events) {
      const list = map.get(ev.dateKey);
      if (list) {
        list.push(ev);
      } else {
        map.set(ev.dateKey, [ev]);
      }
    }
    return map;
  }, [events]);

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
      return capitalizeFr(
        selectedDate.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }),
      );
    }
    if (calendarView === "Jour") {
      const weekday = capitalizeFr(selectedDate.toLocaleDateString("fr-FR", { weekday: "long" }));
      return `${weekday} · ${formatAuraDate(selectedKey, dateFormat)}`;
    }
    if (weekDates.length === 0) return "";
    const first = weekDates[0].date;
    const last = weekDates[weekDates.length - 1].date;
    if (first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear()) {
      const monthYear = capitalizeFr(
        first.toLocaleDateString("fr-FR", { month: "short", year: "numeric" }),
      );
      return `${first.getDate()} – ${last.getDate()} ${monthYear}`;
    }
    const startPart = first.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
    const endPart = last.toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    return `${startPart} – ${endPart}`;
  }, [calendarView, selectedDate, selectedKey, dateFormat, weekDates]);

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
            Organisation
          </span>
          <h1>Calendrier</h1>
          <p>Vos événements et les échéances détectées par Aura.</p>
        </div>
        <div className="calendar-header-actions">
          <div className="calendar-view-switch" role="tablist" aria-label="Mode d’affichage du calendrier">
            {(
              [
                { id: "Mois", label: "Mois" },
                { id: "Semaine", label: "Semaine" },
                {
                  id: "Lun–Ven",
                  label: isCustomWorkweekPreset
                    ? "Lun–Ven"
                    : `Perso (${customWeekDays.length}j)`,
                },
                { id: "Jour", label: "Jour" },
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
                title="Personnaliser les jours affichés"
              >
                <Icon name="settings" size={13} />
                Jours
              </button>
              {customDaysPopoverOpen && (
                <div className="calendar-custom-days-popover" role="dialog" aria-label="Jours affichés">
                  <div className="calendar-custom-days-head">
                    <b>Jours de la semaine</b>
                    <button
                      type="button"
                      onClick={() => setCustomDaysPopoverOpen(false)}
                      aria-label="Fermer"
                    >
                      <Icon name="close" size={13} />
                    </button>
                  </div>
                  <div className="calendar-custom-days-pills">
                    {WEEKDAY_SHORT_FR.map((label, idx) => {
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
                      Lun–Ven (sans week-end)
                    </button>
                    <button type="button" onClick={() => setCustomWeekDays([0, 1, 2, 3, 4, 5])}>
                      Lun–Sam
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
            Nouvel événement
          </button>
        </div>
      </header>

      <div className="calendar-layout">
        <aside className="calendar-sidebar">
          <button type="button" className="calendar-today-button" onClick={jumpToToday}>
            Aujourd’hui
          </button>
          <div className="mini-calendar">
            <div>
              <b>
                {capitalizeFr(
                  miniCalMonth.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }),
                )}
              </b>
              <span>
                <button
                  type="button"
                  aria-label="Mois précédent"
                  onClick={() => setMiniCalMonth((m) => addCalendarMonths(m, -1))}
                >
                  ‹
                </button>
                <button
                  type="button"
                  aria-label="Mois suivant"
                  onClick={() => setMiniCalMonth((m) => addCalendarMonths(m, 1))}
                >
                  ›
                </button>
              </span>
            </div>
            <div className="mini-calendar-grid weekdays">
              {WEEKDAY_TINY_FR.map((day, index) => (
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
              <span>Mes calendriers</span>
              <button type="button" onClick={() => setSubscriptionOpen(true)}>
                +
              </button>
            </div>
            {calendars.map((calendar, index) => (
              <button
                type="button"
                key={`${calendar.name}-${index}`}
                onClick={() =>
                  setCalendars((items) =>
                    items.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, enabled: !item.enabled } : item,
                    ),
                  )
                }
              >
                <i
                  className={calendar.enabled ? "enabled" : ""}
                  style={{ "--calendar-color": calendar.color } as React.CSSProperties}
                >
                  {calendar.enabled && <Icon name="check" size={10} />}
                </i>
                <span>
                  <b>{calendar.name}</b>
                  <small>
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
                    {calendar.source}
                  </small>
                </span>
                <Icon name="more" size={15} />
              </button>
            ))}
            <button
              type="button"
              className="subscribe-calendar-button"
              onClick={() => setSubscriptionOpen(true)}
            >
              <Icon name="calendar" size={14} />
              Ajouter un calendrier
            </button>
          </div>
        </aside>

        <div className="calendar-main">
          <div className="calendar-month-toolbar">
            <div>
              <button
                type="button"
                aria-label="Période précédente"
                onClick={() => navigatePeriod(-1)}
              >
                <Icon name="arrowLeft" size={16} />
              </button>
              <button
                type="button"
                aria-label="Période suivante"
                onClick={() => navigatePeriod(1)}
              >
                <Icon name="arrowLeft" size={16} />
              </button>
              <button
                type="button"
                className="calendar-toolbar-today"
                onClick={jumpToToday}
              >
                Aujourd’hui
              </button>
              <h2>{periodTitle}</h2>
            </div>
            <span>
              <i />
              {deadlineEmails.length} échéance{deadlineEmails.length > 1 ? "s" : ""} par Aura
            </span>
          </div>

          {calendarView === "Mois" && (
            <>
              <div className="month-calendar">
                <div className="month-weekdays">
                  {WEEKDAY_SHORT_FR.map((day) => (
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
                      {capitalizeFr(selectedDate.toLocaleDateString("fr-FR", { weekday: "long" }))}{" "}
                      · {formatAuraDate(selectedKey, dateFormat)}
                    </strong>
                    <span>
                      {selectedDayEvents.length === 0
                        ? "Aucun événement ni échéance"
                        : `${selectedDayEvents.length} élément${selectedDayEvents.length > 1 ? "s" : ""}`}
                    </span>
                  </div>
                  <div className="calendar-selected-day-actions">
                    <button
                      type="button"
                      onClick={() => setCalendarView("Jour")}
                    >
                      Vue Jour
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => openNewEventAt(selectedDate, "09:00")}
                    >
                      + Ajouter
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
                            {ev.time}
                            {ev.sender ? ` · ${ev.sender}` : ` · ${ev.calendar}`}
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
                            Ouvrir l’e-mail
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="calendar-item-action danger"
                            onClick={() => deleteCustomEvent(ev.id)}
                          >
                            Supprimer
                          </button>
                        )}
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
                <div className="week-corner-cell">Heure</div>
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
                      <span>{WEEKDAY_SHORT_FR[wd.offset]}</span>
                      <strong>{wd.date.getDate()}</strong>
                    </button>
                  );
                })}
              </div>

              <div className="week-allday-row">
                <div className="week-allday-label">Journée</div>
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
                        const slotEvents = (eventsByDate.get(wd.key) || []).filter(
                          (ev) => ev.hour === hour,
                        );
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
                            {slotEvents.map((ev) => (
                              <button
                                key={ev.id}
                                type="button"
                                className={`week-event-chip timed status-${ev.status}`}
                                style={{ "--event-color": ev.color } as React.CSSProperties}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  selectDay(wd.date);
                                  if (ev.emailId !== undefined) onOpenDeadline(ev.emailId);
                                }}
                              >
                                <small>{ev.time}</small>
                                <span>{ev.title}</span>
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {calendarView === "Jour" && (
            <div className="day-calendar">
              <div className="day-nav-bar">
                <div className="day-nav-buttons">
                  <button type="button" onClick={() => selectDay(addCalendarDays(selectedDate, -1))}>
                    ← Jour précédent
                  </button>
                  <button type="button" className="today-pill" onClick={jumpToToday}>
                    Aujourd’hui
                  </button>
                  <button type="button" onClick={() => selectDay(addCalendarDays(selectedDate, 1))}>
                    Jour suivant →
                  </button>
                </div>
                <span className="day-nav-count">
                  {selectedDayEvents.length} élément{selectedDayEvents.length > 1 ? "s" : ""}
                </span>
              </div>

              <div className="day-allday-section">
                <div className="day-section-title">Échéances & journée entière</div>
                {selectedDayEvents.filter((ev) => ev.hour === null).length === 0 ? (
                  <p className="day-allday-empty">
                    Aucune échéance ou événement sans horaire pour ce jour.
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
                              {ev.calendar}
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
                              Ouvrir l’e-mail
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="calendar-item-action danger"
                              onClick={() => deleteCustomEvent(ev.id)}
                            >
                              Supprimer
                            </button>
                          )}
                        </div>
                      ))}
                  </div>
                )}
              </div>

              <div className="day-timeline">
                {dayHours.map((hour) => {
                  const slotEvents = selectedDayEvents.filter((ev) => ev.hour === hour);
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
                        {slotEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className={`day-event-card timed status-${ev.status}`}
                            style={{ "--event-color": ev.color } as React.CSSProperties}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="day-event-main">
                              <b>
                                {ev.time} · {ev.title}
                              </b>
                              <small>
                                {ev.calendar}
                                {ev.notes ? ` · ${ev.notes}` : ""}
                              </small>
                            </div>
                            {ev.emailId !== undefined ? (
                              <button
                                type="button"
                                className="calendar-item-action"
                                onClick={() => onOpenDeadline(ev.emailId!)}
                              >
                                Ouvrir l’e-mail
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="calendar-item-action danger"
                                onClick={() => deleteCustomEvent(ev.id)}
                              >
                                Supprimer
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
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
              setCustomEvents((items) => [
                ...items,
                {
                  id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  dateKey: chosenDate ? toIsoDateKey(chosenDate) : selectedKey,
                  time: String(data.get("time") || "09:00"),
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
                <b>Nouvel événement</b>
              </div>
              <button type="button" onClick={() => setEventModalOpen(false)}>
                <Icon name="close" size={17} />
              </button>
            </header>
            <div className="calendar-event-body">
              <label className="event-title-field">
                <input required name="title" autoFocus placeholder="Titre de l’événement" />
              </label>
              <div className="event-form-row">
                <span>
                  <Icon name="clock" size={16} />
                </span>
                <div>
                  <label>
                    <span>Date</span>
                    <input name="date" type="date" defaultValue={selectedKey} required />
                  </label>
                  <label>
                    <span>Heure</span>
                    <input required name="time" type="time" defaultValue={prefillTime} />
                  </label>
                </div>
              </div>
              <div className="event-form-row">
                <span>
                  <Icon name="calendar" size={16} />
                </span>
                <label>
                  <span>Calendrier</span>
                  <select name="calendar">
                    {calendars.map((calendar) => (
                      <option key={calendar.name}>{calendar.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="event-form-row">
                <span>
                  <Icon name="users" size={16} />
                </span>
                <label>
                  <span>Invités</span>
                  <input name="guests" placeholder="Ajouter des adresses e-mail" />
                </label>
              </div>
              <label className="event-note-field">
                <span>Notes</span>
                <textarea name="notes" placeholder="Ajouter une description…" />
              </label>
            </div>
            <footer>
              <button type="button" onClick={() => setEventModalOpen(false)}>
                Annuler
              </button>
              <button type="submit">Créer l’événement</button>
            </footer>
          </form>
        </div>
      )}

      {subscriptionOpen && (
        <div className="calendar-modal-backdrop" onMouseDown={() => setSubscriptionOpen(false)}>
          <form
            className="calendar-subscription-modal"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              setCalendars((items) => [
                ...items,
                {
                  name: String(data.get("name")),
                  color: String(data.get("color")),
                  enabled: true,
                  source: String(data.get("source")),
                },
              ]);
              setSubscriptionOpen(false);
            }}
          >
            <header>
              <div>
                <span>
                  <Icon name="calendar" size={17} />
                </span>
                <div>
                  <b>Ajouter un calendrier</b>
                  <small>Connectez un compte ou abonnez-vous à un calendrier.</small>
                </div>
              </div>
              <button type="button" onClick={() => setSubscriptionOpen(false)}>
                <Icon name="close" size={17} />
              </button>
            </header>
            <div className="subscription-body">
              <div className="calendar-provider-options">
                <label>
                  <input type="radio" name="source" value="Google Calendar" defaultChecked />
                  <span className="provider-google">
                    <BrandLogo brand="google-calendar" label="Google Calendar" />
                  </span>
                  <b>Google</b>
                  <small>Connecter un compte</small>
                </label>
                <label>
                  <input type="radio" name="source" value="iCloud" />
                  <span className="provider-icloud">
                    <BrandLogo brand="apple" label="Apple iCloud" />
                  </span>
                  <b>iCloud</b>
                  <small>Calendrier Apple</small>
                </label>
                <label>
                  <input type="radio" name="source" value="Abonnement ICS" />
                  <span className="provider-ics">ICS</span>
                  <b>Abonnement</b>
                  <small>URL ICS / iCal</small>
                </label>
              </div>
              <label>
                <span>Nom du calendrier</span>
                <input required name="name" placeholder="Ex. Abonnements SaaS" />
              </label>
              <label>
                <span>URL du calendrier</span>
                <input type="url" placeholder="https://exemple.com/calendrier.ics" />
                <small>Formats ICS, iCal et calendriers web publics acceptés.</small>
              </label>
              <label className="subscription-color">
                <span>Couleur</span>
                <input name="color" type="color" defaultValue="#4f9a82" />
              </label>
              <div className="subscription-info">
                <Icon name="sparkles" size={15} />
                <p>
                  Les échéances détectées dans vos mails restent synchronisées dans le calendrier
                  Aura, sans modifier vos calendriers externes.
                </p>
              </div>
            </div>
            <footer>
              <button type="button" onClick={() => setSubscriptionOpen(false)}>
                Annuler
              </button>
              <button type="submit">Ajouter le calendrier</button>
            </footer>
          </form>
        </div>
      )}
    </section>
  );
}

