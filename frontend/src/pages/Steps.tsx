import { Capacitor } from "@capacitor/core";
import { useMemo, useRef, useState } from "react";

import { deleteManualSteps, getSteps, saveManualSteps, type StepDay } from "../api";
import { BarChart, ProgressChart, type ChartBar } from "../components/Charts";
import DatePicker from "../components/DatePicker";
import { dayKey, formatDayShort, parseDayKey, relativeDayLabel } from "../lib/dates";
import { errorMessage } from "../lib/errors";
import {
  MAX_STEPS_PER_DAY,
  dayWindow,
  formatSteps,
  isInWindow,
  parseStepsInput,
  summarizeSteps,
  windowValues,
  type StepsSummary,
} from "../lib/steps";
import { useAsyncLoad } from "../lib/useAsyncLoad";
import { useAthleteAccess, useAthleteId } from "../state/athlete";
import { useUndo } from "../state/undo";
import PhoneStepsCard from "./steps/PhoneStepsCard";

const NO_DAYS: StepDay[] = [];

function dayLabel(key: string, todayKey: string): string {
  return relativeDayLabel(key, todayKey) ?? formatDayShort(parseDayKey(key));
}

function SummaryCard({ title, summary }: { title: string; summary: StepsSummary }) {
  return (
    <article className="statCard">
      <div className="smallLabel">{title}</div>
      <strong className={summary.average === null ? "mutedValue" : "cardValue"}>
        {summary.average === null ? "—" : formatSteps(summary.average)}
      </strong>
      <span className="small">{`${summary.daysWithData} de ${summary.totalDays} días con dato`}</span>
    </article>
  );
}

export default function Steps() {
  const [athleteId] = useAthleteId();
  // Al cambiar de sujeto se remonta: ni el formulario ni los datos del anterior deben poder guardarse en el nuevo.
  return <StepsScreen key={athleteId} />;
}

function StepsScreen() {
  const [athleteId] = useAthleteId();
  const { activeSubject } = useAthleteAccess();
  const { registerUndo } = useUndo();
  const formRef = useRef<HTMLElement | null>(null);

  const todayKey = useMemo(() => dayKey(new Date()), []);
  const keys30 = useMemo(() => dayWindow(todayKey, 30), [todayKey]);
  const keys7 = useMemo(() => keys30.slice(-7), [keys30]);

  const { data, error, reload } = useAsyncLoad(
    () => getSteps(athleteId, keys30[0], todayKey),
    [athleteId, keys30, todayKey],
    { skip: !athleteId },
  );
  const days = data?.days ?? NO_DAYS;
  const dayByDate = useMemo(() => new Map(days.map((day) => [day.date, day])), [days]);

  const [formDay, setFormDay] = useState(todayKey);
  const [formValue, setFormValue] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyDate, setBusyDate] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  const values7 = useMemo(() => windowValues(days, keys7), [days, keys7]);
  const values30 = useMemo(() => windowValues(days, keys30), [days, keys30]);
  const summary7 = summarizeSteps(values7);
  const summary30 = summarizeSteps(values30);
  const today = dayByDate.get(todayKey) ?? null;

  const bars7 = useMemo<ChartBar[]>(
    () =>
      summary7.daysWithData === 0
        ? []
        : keys7.map((key, idx) => {
            const value = values7[idx];
            return {
              label: dayLabel(key, todayKey),
              value,
              valueLabel: value === null ? undefined : formatSteps(value),
              showZero: true,
            };
          }),
    [keys7, summary7.daysWithData, todayKey, values7],
  );
  const points30 = keys30.flatMap((key, idx) => {
    const value = values30[idx];
    return value === null ? [] : [{ key, value }];
  });
  const formDayData = dayByDate.get(formDay) ?? null;

  function selectDay(key: string) {
    setFormDay(key);
    setFormError("");
    const existing = dayByDate.get(key);
    setFormValue(existing ? String(existing.manual_steps ?? existing.steps) : "");
  }

  function editDay(key: string) {
    selectDay(key);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** Deja el dato manual de `date` como estaba antes (o sin dato manual si no había). */
  async function restoreManual(targetAthleteId: string, date: string, previous: number | null) {
    if (previous === null) await deleteManualSteps(targetAthleteId, date);
    else await saveManualSteps(targetAthleteId, date, previous);
    reload();
  }

  async function save() {
    if (saving) return;
    if (!isInWindow(formDay, keys30)) {
      setFormError("Solo puedes registrar pasos de los últimos 30 días.");
      return;
    }
    const steps = parseStepsInput(formValue);
    if (steps === null) {
      setFormError(`Escribe un número entero entre 0 y ${formatSteps(MAX_STEPS_PER_DAY)}.`);
      return;
    }
    const date = formDay;
    const targetAthleteId = athleteId;
    const previous = dayByDate.get(date)?.manual_steps ?? null;
    if (previous === steps) return;

    setSaving(true);
    setFormError("");
    try {
      await saveManualSteps(targetAthleteId, date, steps);
      reload();
      registerUndo({
        message: `Pasos de ${dayLabel(date, todayKey).toLowerCase()} guardados.`,
        onUndo: () => restoreManual(targetAthleteId, date, previous),
      });
    } catch (cause: unknown) {
      setFormError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  async function removeManual(day: StepDay) {
    const previous = day.manual_steps;
    if (previous === null) return;
    const targetAthleteId = athleteId;
    setBusyDate(day.date);
    setActionError("");
    try {
      await deleteManualSteps(targetAthleteId, day.date);
      reload();
      registerUndo({
        message: `Pasos de ${dayLabel(day.date, todayKey).toLowerCase()} borrados.`,
        onUndo: () => restoreManual(targetAthleteId, day.date, previous),
      });
    } catch (cause: unknown) {
      setActionError(errorMessage(cause));
    } finally {
      setBusyDate(null);
    }
  }

  const viewing = activeSubject && activeSubject.kind !== "self" ? `Viendo: ${activeSubject.label}` : "";

  return (
    <div className="container stack">
      <header className="titleBlock">
        <h1>Pasos</h1>
        <p>{viewing || "Registra a mano los pasos de cada día."}</p>
      </header>

      {actionError ? <section className="message error">{actionError}</section> : null}

      {!athleteId ? (
        <section className="surface">
          <div className="emptyState">Elige un sujeto para ver sus pasos.</div>
        </section>
      ) : !data ? (
        error ? (
          <section className="message error">
            {`No se pudieron cargar los pasos: ${error}`}
            <div className="quickActions" style={{ marginTop: 8 }}>
              <button type="button" className="btn" onClick={reload}>
                Reintentar
              </button>
            </div>
          </section>
        ) : (
          <section className="surface">
            <div className="emptyState">Cargando pasos...</div>
          </section>
        )
      ) : (
        <>
          <section className="surface">
            <div className="statsGrid">
              <article className="statCard">
                <div className="smallLabel">Hoy</div>
                <strong className={today ? "cardValue" : "mutedValue"}>{today ? formatSteps(today.steps) : "—"}</strong>
                <span className="small">{today ? "pasos" : "Sin dato"}</span>
              </article>
              <SummaryCard title="Promedio 7 días" summary={summary7} />
              <SummaryCard title="Promedio 30 días" summary={summary30} />
            </div>
          </section>

          {/* Solo en tu propio perfil: un coach no debe subir sus pasos a un atleta. */}
          {Capacitor.isNativePlatform() && activeSubject?.kind === "self" ? (
            <PhoneStepsCard key={athleteId} athleteId={athleteId} keys={keys30} onSynced={reload} />
          ) : null}

          <section className="surface stack compactStack" ref={formRef}>
            <div className="sectionHead">
              <h3>Registrar pasos</h3>
              <p>Últimos 30 días. Si el día ya tiene pasos tuyos, se reemplazan; puedes deshacerlo.</p>
            </div>
            <div className="splitGrid">
              <DatePicker label="Día" value={formDay} onChange={selectDay} max={todayKey} />
              <label>
                <span className="smallLabel">Pasos</span>
                <input
                  className="input"
                  inputMode="numeric"
                  autoComplete="off"
                  value={formValue}
                  onChange={(event) => setFormValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void save();
                  }}
                  aria-invalid={formError ? true : undefined}
                  placeholder={formDayData ? `Ahora: ${formatSteps(formDayData.steps)}` : undefined}
                />
              </label>
            </div>
            {formDayData?.synced_steps != null ? (
              <div className="small">
                {`El teléfono registró ${formatSteps(formDayData.synced_steps)} ese día. Si guardas, se muestra tu dato y el del teléfono se conserva.`}
              </div>
            ) : null}
            {formError ? <div className="message error">{formError}</div> : null}
            <div className="quickActions">
              <button type="button" className="btn primary" onClick={() => void save()} disabled={saving}>
                {saving ? "Guardando..." : "Guardar"}
              </button>
            </div>
          </section>

          <section className="surface">
            <div className="sectionHead">
              <h3>Últimos 7 días</h3>
            </div>
            <div style={{ marginTop: 12 }}>
              <BarChart bars={bars7} />
            </div>
          </section>

          <section className="surface">
            <div className="sectionHead">
              <h3>Últimos 30 días</h3>
              <p>La línea une solo los días con dato.</p>
            </div>
            <div style={{ marginTop: 12 }}>
              <ProgressChart
                values={points30.map((point) => point.value)}
                startLabel={points30.length > 0 ? dayLabel(points30[0].key, todayKey) : undefined}
                endLabel={points30.length > 0 ? dayLabel(points30[points30.length - 1].key, todayKey) : undefined}
              />
            </div>
          </section>

          <section className="surface">
            <div className="sectionHead">
              <h3>Registros</h3>
              <p>Días con dato de los últimos 30 días.</p>
            </div>
            {days.length === 0 ? (
              <div className="emptyState" style={{ marginTop: 12 }}>
                Aún no hay pasos registrados en los últimos 30 días.
              </div>
            ) : (
              <div className="stack compactStack" style={{ marginTop: 12 }}>
                {[...days].reverse().map((day) => {
                  const label = dayLabel(day.date, todayKey);
                  return (
                    <article key={day.date} className="listItem">
                      <div className="listMain">
                        <strong>{label}</strong>
                        <span className="cardValue">{`${formatSteps(day.steps)} pasos`}</span>
                        {day.source === "synced" ? <span className="chip">Del teléfono</span> : null}
                      </div>
                      {day.source === "manual" && day.synced_steps !== null ? (
                        <span className="small">{`El teléfono registró ${formatSteps(day.synced_steps)}; se muestra tu dato.`}</span>
                      ) : null}
                      <div className="quickActions">
                        <button
                          type="button"
                          className="btn"
                          onClick={() => editDay(day.date)}
                          aria-label={`${day.manual_steps === null ? "Corregir" : "Editar"} pasos de ${label}`}
                        >
                          {day.manual_steps === null ? "Corregir" : "Editar"}
                        </button>
                        {day.manual_steps !== null ? (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => void removeManual(day)}
                            disabled={busyDate === day.date}
                            aria-label={`Borrar pasos de ${label}`}
                          >
                            Borrar
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
