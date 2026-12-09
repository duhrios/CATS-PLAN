import { AlertTriangle, CalendarX, ChevronRight, Clock3, Database, Download, Factory, History, Plus, Trash2, Upload, Users, UserRound } from "lucide-react";
import { PageHeader, SectionCard, Button, Field, Modal, inputClass } from "@/components/app-ui";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  buildCartSchedule,
  cartScheduleWeekdays,
  getCartScheduleForWeekday,
  hasCartScheduleWeekdayOverride,
  isCartTransitionConflict,
  segments,
  useCampusData,
  type CartScheduleTemplate,
  type CartScheduleWeekday,
  type Reservation,
  type ReservationTimeWindow,
  defaultCampusSettings,
} from "@/lib/campus-data";
import { loadSharedReservations, replaceSharedReservations } from "@/lib/reservations-api";
import { getAuthenticatedSession, verifySuperAdminCredentials } from "@/lib/auth-session";
import {
  loadTeacherReserveRequestsVisible,
  loadTeacherSpreadsheetEnabled,
  saveTeacherReserveRequestsVisible,
  saveTeacherSpreadsheetEnabled,
} from "@/lib/teacher-spreadsheet";
import * as XLSX from "xlsx";
import { AdminNotifications } from "@/components/admin-notifications";
import { OperatorSettingsPage } from "@/pages/operator-settings";

const normalizeSpreadsheetHeader = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const spreadsheetTime = (value: unknown) => {
  if (typeof value === "number" && value >= 0 && value < 1) {
    const totalMinutes = Math.round(value * 24 * 60);
    return `${String(Math.floor(totalMinutes / 60) % 24).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
  }
  const text = String(value ?? "").trim();
  const match = text.match(/^(\d{1,2})[:h](\d{2})/i);
  if (!match) return "";
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}` : "";
};

const spreadsheetDate = (value: unknown) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  const text = String(value ?? "").trim();
  const brDate = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (brDate) return `${brDate[3]}-${brDate[2].padStart(2, "0")}-${brDate[1].padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
};

const spreadsheetSegment = (value: unknown) => {
  const normalized = normalizeSpreadsheetHeader(value);
  return segments.find((segment) => normalizeSpreadsheetHeader(segment) === normalized) ?? "Fundamental 2";
};

export function ScheduleManagementPage() {
  const { carts, cartSchedules, updateCartSchedules, syncCartSchedules } = useCampusData();
  const cartNames = useMemo(() => carts.length ? carts.map((cart) => cart.name) : Object.keys(cartSchedules), [carts, cartSchedules]);
  const [selectedCart, setSelectedCart] = useState<string>(cartNames[0] ?? "Carrinho A");
  const [period, setPeriod] = useState<"Manhã" | "Tarde">("Manhã");
  const [weekday, setWeekday] = useState<CartScheduleWeekday>(1);
  const [draft, setDraft] = useState({ start: "07:00", end: "07:45", label: "" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [scheduleError, setScheduleError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [syncSource, setSyncSource] = useState<Record<string, boolean>>({});
  const [syncTarget, setSyncTarget] = useState<Record<string, boolean>>({});
  const schedule = cartSchedules[selectedCart] ?? buildCartSchedule(selectedCart);
  const currentSlots = getCartScheduleForWeekday(schedule, weekday, period);
  const hasWeekdayOverride = hasCartScheduleWeekdayOverride(schedule, weekday, period);
  const getDraftForPeriod = (
    nextPeriod: "Manhã" | "Tarde",
  ) => {
    if (nextPeriod === "Manhã") {
      const firstSlot = getCartScheduleForWeekday(schedule, weekday, "Manhã")[0];
      return {
        start: firstSlot?.start ?? "07:00",
        end: firstSlot?.end ?? "07:45",
        label: "",
      };
    }
    const firstSlot = getCartScheduleForWeekday(schedule, weekday, "Tarde")[0];
    return {
      start: firstSlot?.start ?? "12:45",
      end: firstSlot?.end ?? "13:30",
      label: "",
    };
  };
  const resetEditor = () => {
    setEditingId(null);
    setDraft(getDraftForPeriod(period));
  };

  useEffect(() => {
    if (!cartNames.includes(selectedCart) && cartNames.length) {
      setSelectedCart(cartNames[0]);
    }
  }, [cartNames, selectedCart]);

  useEffect(() => {
    const nextSource: Record<string, boolean> = {};
    const nextTarget: Record<string, boolean> = {};
    cartNames.forEach((cartName) => {
      nextSource[cartName] = cartName === selectedCart;
      nextTarget[cartName] = cartName !== selectedCart;
    });
    setSyncSource(nextSource);
    setSyncTarget(nextTarget);
  }, [cartNames, selectedCart]);

  const updateWeekdaySlots = (nextSlots: CartScheduleTemplate["Manhã"]) => {
    const weekdaySchedules = { ...schedule.weekdays };
    const daySchedule = { ...weekdaySchedules[weekday] };
    daySchedule[period] = nextSlots;
    weekdaySchedules[weekday] = daySchedule;
    updateCartSchedules(selectedCart, { ...schedule, weekdays: weekdaySchedules });
  };

  const handleSave = () => {
    const start = draft.start;
    const end = draft.end;
    if (!start || !end || start >= end) return;
    if (isCartTransitionConflict({
      cart: selectedCart,
      start,
      kind: "Aula",
    })) {
      setScheduleError(
        "Os horários de transição (11:50 e 12:00) são bloqueados para o Carrinho A.",
      );
      return;
    }
    const nextSlots = editingId
      ? currentSlots.map((slot) =>
          slot.id === editingId ? { ...slot, start, end, label: draft.label.trim() || undefined } : slot,
        )
      : [...currentSlots, { id: `slot-${Date.now()}`, start, end, label: draft.label.trim() || undefined }];
    updateWeekdaySlots(nextSlots);
    setScheduleError("");
    setDraft(getDraftForPeriod(period));
    setEditingId(null);
  };

  const handleDelete = (slotId: string) => {
    updateWeekdaySlots(currentSlots.filter((slot) => slot.id !== slotId));
    if (editingId === slotId) resetEditor();
  };

  const handleUseDefaultSchedule = () => {
    const weekdaySchedules = { ...schedule.weekdays };
    const daySchedule = { ...weekdaySchedules[weekday] };
    delete daySchedule[period];
    if (Object.keys(daySchedule).length) weekdaySchedules[weekday] = daySchedule;
    else delete weekdaySchedules[weekday];
    updateCartSchedules(selectedCart, { ...schedule, weekdays: weekdaySchedules });
    resetEditor();
  };

  const handleSync = () => {
    const sources = cartNames.filter((name) => syncSource[name]);
    const targets = cartNames.filter((name) => syncTarget[name]);
    if (!sources.length || !targets.length) return;
    if (
      targets.includes("Carrinho A") &&
      !sources.includes("Carrinho A")
    ) {
      const sourceSchedule = cartSchedules[sources[0]] ?? buildCartSchedule(sources[0]);
      const sourceSlots = [
        ...sourceSchedule["Manhã"],
        ...sourceSchedule["Tarde"],
        ...Object.values(sourceSchedule.weekdays ?? {}).flatMap((periods) => [
          ...(periods?.["Manhã"] ?? []),
          ...(periods?.["Tarde"] ?? []),
        ]),
      ];
      if (sourceSlots.some((slot) => isCartTransitionConflict({
        cart: "Carrinho A",
        start: slot.start,
        kind: "Aula",
      }))) {
        setSyncError(
          "Não é possível sincronizar horários de transição (11:50 e 12:00) para o Carrinho A.",
        );
        return;
      }
    }
    syncCartSchedules(sources, targets);
    setSyncError("");
  };

  const toggleAll = (kind: "source" | "target", checked: boolean) => {
    const nextValues = Object.fromEntries(cartNames.map((name) => [name, checked]));
    if (kind === "source") setSyncSource(nextValues); else setSyncTarget(nextValues);
  };


  return (
    <div className="animate-rise space-y-7">
      <PageHeader eyebrow="Acesso exclusivo · Administrador" title="Horários" description="Gerencie os horários de cada carrinho, sincronize as faixas entre os veículos e mantenha a agenda escolar consistente." />
      <SectionCard title="Configuração por carrinho" eyebrow="Agenda operacional" defaultExpanded>
        <div className="grid gap-5 p-4 xl:grid-cols-[260px_1fr] xl:p-6">
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-[.14em] text-[hsl(var(--muted-foreground))]">Carrinho</p>
              <div className="space-y-2">
                {cartNames.map((cartName) => (
                  <button
                    key={cartName}
                    type="button"
                    onClick={() => { setSelectedCart(cartName); resetEditor(); }}
                    className={cartName === selectedCart ? "w-full rounded-xl border border-[hsl(var(--primary))] bg-[hsl(var(--primary)/.08)] px-3 py-2 text-left text-sm font-semibold text-[hsl(var(--primary))]" : "w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2 text-left text-sm font-medium text-[hsl(var(--foreground))]"}
                  >
                    {cartName}
                  </button>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))] p-3">
              <p className="mb-3 text-[11px] font-bold uppercase tracking-[.14em] text-[hsl(var(--muted-foreground))]">Período</p>
              <div className="flex gap-2">
                {(["Manhã", "Tarde"] as const).map((value) => (
                  <button key={value} type="button" onClick={() => { setPeriod(value); setEditingId(null); setDraft(getDraftForPeriod(value)); }} className={period === value ? "flex-1 rounded-lg bg-[hsl(var(--primary))] px-3 py-2 text-xs font-semibold text-[hsl(var(--primary-foreground))]" : "flex-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2 text-xs font-semibold text-[hsl(var(--muted-foreground))]"}>
                    {value}
                  </button>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))] p-3">
              <p className="mb-3 text-[11px] font-bold uppercase tracking-[.14em] text-[hsl(var(--muted-foreground))]">Dia da semana</p>
              <div className="grid grid-cols-2 gap-2">
                {cartScheduleWeekdays.map((day) => (
                  <button
                    key={day.value}
                    type="button"
                    onClick={() => { setWeekday(day.value); resetEditor(); }}
                    className={weekday === day.value ? "rounded-lg bg-[hsl(var(--primary))] px-2 py-2 text-xs font-semibold text-[hsl(var(--primary-foreground))]" : "rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2 py-2 text-left text-xs font-semibold text-[hsl(var(--muted-foreground))]"}
                  >
                    {day.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="space-y-4">
            <div className="overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-3 py-2">
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  {cartScheduleWeekdays.find((day) => day.value === weekday)?.label} · {hasWeekdayOverride ? "Horário específico deste dia" : "Usando o horário padrão"}
                </p>
                {hasWeekdayOverride && (
                  <Button type="button" variant="ghost" onClick={handleUseDefaultSchedule}>
                    Usar horário padrão
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-3 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-3 py-2 text-[11px] font-bold uppercase tracking-[.12em] text-[hsl(var(--muted-foreground))]">
                <span>Início</span>
                <span>Fim</span>
                <span>Observação</span>
                <span>Ações</span>
              </div>
              {currentSlots.length ? currentSlots.map((slot) => (
                <div key={slot.id} className="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-3 border-b border-[hsl(var(--border))] px-3 py-3 last:border-b-0">
                  <span className="text-sm font-medium">{slot.start}</span>
                  <span className="text-sm font-medium">{slot.end}</span>
                  <span className="text-sm text-[hsl(var(--muted-foreground))]">{slot.label ?? "-"}</span>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => { setEditingId(slot.id); setDraft({ start: slot.start, end: slot.end, label: slot.label ?? "" }); }} className="text-xs font-semibold text-[hsl(var(--primary))]">Editar</button>
                    <button type="button" onClick={() => handleDelete(slot.id)} className="text-xs font-semibold text-[hsl(var(--destructive))]">Excluir</button>
                  </div>
                </div>
              )) : <div className="p-5 text-sm text-[hsl(var(--muted-foreground))]">Nenhum horário cadastrado para este período.</div>}
            </div>

            <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
              <p className="mb-3 text-[11px] font-bold uppercase tracking-[.14em] text-[hsl(var(--muted-foreground))]">{editingId ? "Editar faixa" : "Adicionar faixa"}</p>
              <div className="grid gap-3 md:grid-cols-4">
                <label className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                  Início
                  <input type="time" value={draft.start} onChange={(event) => setDraft((current) => ({ ...current, start: event.target.value }))} className={`${inputClass} mt-1 h-10`} />
                </label>
                <label className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                  Fim
                  <input type="time" value={draft.end} onChange={(event) => setDraft((current) => ({ ...current, end: event.target.value }))} className={`${inputClass} mt-1 h-10`} />
                </label>
                <label className="text-xs font-semibold text-[hsl(var(--muted-foreground))] md:col-span-2">
                  Observação
                  <input value={draft.label} onChange={(event) => setDraft((current) => ({ ...current, label: event.target.value }))} placeholder="Opcional" className={`${inputClass} mt-1 h-10`} />
                </label>
              </div>
              {scheduleError && (
                <p role="alert" className="mt-3 rounded-lg bg-[hsl(var(--destructive)/.1)] p-3 text-xs font-semibold text-[hsl(var(--destructive))]">
                  {scheduleError}
                </p>
              )}
              <div className="mt-4 flex justify-end gap-2">
                {editingId && <Button type="button" variant="ghost" onClick={resetEditor}>Cancelar</Button>}
                <Button type="button" onClick={handleSave}>
                  <span className="inline-flex items-center gap-2"><Plus size={14} /> {editingId ? "Salvar alterações" : "Adicionar horário"}</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Sincronizar carrinhos" eyebrow="Replicar horários">
        <div className="space-y-4 p-4 xl:p-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[11px] font-bold uppercase tracking-[.14em] text-[hsl(var(--muted-foreground))]">Origem</p>
                <button type="button" onClick={() => toggleAll("source", true)} className="text-xs font-semibold text-[hsl(var(--primary))]">Todos</button>
              </div>
              <div className="space-y-2">
                {cartNames.map((cartName) => (
                  <label key={`source-${cartName}`} className="flex items-center gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2 text-sm">
                    <input type="checkbox" checked={Boolean(syncSource[cartName])} onChange={(event) => setSyncSource((current) => ({ ...current, [cartName]: event.target.checked }))} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                    {cartName}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[11px] font-bold uppercase tracking-[.14em] text-[hsl(var(--muted-foreground))]">Destino</p>
                <button type="button" onClick={() => toggleAll("target", true)} className="text-xs font-semibold text-[hsl(var(--primary))]">Todos</button>
              </div>
              <div className="space-y-2">
                {cartNames.map((cartName) => (
                  <label key={`target-${cartName}`} className="flex items-center gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2 text-sm">
                    <input type="checkbox" checked={Boolean(syncTarget[cartName])} onChange={(event) => setSyncTarget((current) => ({ ...current, [cartName]: event.target.checked }))} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                    {cartName}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="button" variant="secondary" onClick={handleSync}><span className="inline-flex items-center gap-2"><Clock3 size={14} /> Sincronizar horários</span></Button>
          </div>
          {syncError && (
            <p role="alert" className="rounded-lg bg-[hsl(var(--destructive)/.1)] p-3 text-xs font-semibold text-[hsl(var(--destructive))]">
              {syncError}
            </p>
          )}
        </div>
      </SectionCard>

    </div>
  );
}

export function ConfigurationPage() {
  const actions = [
    ["reservations", "Redefinir Agenda", "Apagar todos os agendamentos.", CalendarX],
    ["profiles", "Apagar todos os perfis", "Remover professores e usuários TI.", Users],
    ["history", "Apagar históricos", "Remover registros de movimentação.", History],
    ["teachers", "Apagar professores", "Remover apenas os perfis de professores.", UserRound],
    ["factory", "Restaurar padrões de fábrica", "Limpar configurações e dados, preservando o Administrador.", Factory],
  ] as const;
  const { resetData, movementSettings, updateMovementSettings, campusSettings, updateCampusSettings, reservations, replaceReservations, carts } = useCampusData();
  const sameDayBookingWindows =
    campusSettings.sameDayBookingWindows ?? defaultCampusSettings.sameDayBookingWindows;
  const reservationFreezeHours =
    campusSettings.reservationFreezeHours ?? defaultCampusSettings.reservationFreezeHours;
  const updateReservationPolicy = (
    changes: Partial<typeof campusSettings>,
  ) => updateCampusSettings({ ...defaultCampusSettings, ...campusSettings, ...changes });
  const updateSameDayBookingWindow = (
    index: number,
    changes: Partial<ReservationTimeWindow>,
  ) => updateReservationPolicy({
    sameDayBookingWindows: sameDayBookingWindows.map((window, currentIndex) =>
      currentIndex === index ? { ...window, ...changes } : window,
    ),
  });
  const scheduleFileInputRef = useRef<HTMLInputElement>(null);
  const [reserveCategoryDetailsOpen, setReserveCategoryDetailsOpen] = useState(false);
  const [teacherSpreadsheetEnabled, setTeacherSpreadsheetEnabled] = useState(true);
  const [teacherSpreadsheetLoading, setTeacherSpreadsheetLoading] = useState(true);
  const [teacherSpreadsheetSaving, setTeacherSpreadsheetSaving] = useState(false);
  const [teacherSpreadsheetError, setTeacherSpreadsheetError] = useState("");
  const [teacherReserveRequestsVisible, setTeacherReserveRequestsVisible] = useState(true);
  const [teacherReserveRequestsLoading, setTeacherReserveRequestsLoading] = useState(true);
  const [teacherReserveRequestsSaving, setTeacherReserveRequestsSaving] = useState(false);
  const [teacherReserveRequestsError, setTeacherReserveRequestsError] = useState("");
  const [pendingAction, setPendingAction] = useState<typeof actions[number] | null>(null);
  const [superAdminUsername, setSuperAdminUsername] = useState(() =>
    getAuthenticatedSession()?.isSuperAdmin ? getAuthenticatedSession()?.name ?? "" : "",
  );
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [verifyingSuperAdmin, setVerifyingSuperAdmin] = useState(false);
  useEffect(() => {
    let active = true;
    void loadTeacherSpreadsheetEnabled()
      .then((enabled) => {
        if (active) setTeacherSpreadsheetEnabled(enabled);
      })
      .catch((error: unknown) => {
        if (active) {
          setTeacherSpreadsheetError(
            error instanceof Error ? error.message : "Não foi possível carregar a opção de acesso à planilha.",
          );
        }
      })
      .finally(() => {
        if (active) setTeacherSpreadsheetLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    void loadTeacherReserveRequestsVisible()
      .then((visible) => {
        if (active) setTeacherReserveRequestsVisible(visible);
      })
      .catch((error: unknown) => {
        if (active) {
          setTeacherReserveRequestsError(
            error instanceof Error
              ? error.message
              : "Não foi possível carregar a opção de visibilidade das solicitações.",
          );
        }
      })
      .finally(() => {
        if (active) setTeacherReserveRequestsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const toggleTeacherSpreadsheet = async () => {
    if (teacherSpreadsheetSaving || teacherSpreadsheetLoading) return;
    const next = !teacherSpreadsheetEnabled;
    setTeacherSpreadsheetSaving(true);
    setTeacherSpreadsheetError("");
    try {
      setTeacherSpreadsheetEnabled(await saveTeacherSpreadsheetEnabled(next));
    } catch (error) {
      setTeacherSpreadsheetError(
        error instanceof Error ? error.message : "Não foi possível salvar a opção de acesso à planilha.",
      );
    } finally {
      setTeacherSpreadsheetSaving(false);
    }
  };
  const toggleTeacherReserveRequests = async () => {
    if (teacherReserveRequestsSaving || teacherReserveRequestsLoading) return;
    const next = !teacherReserveRequestsVisible;
    setTeacherReserveRequestsSaving(true);
    setTeacherReserveRequestsError("");
    try {
      setTeacherReserveRequestsVisible(
        await saveTeacherReserveRequestsVisible(next),
      );
    } catch (error) {
      setTeacherReserveRequestsError(
        error instanceof Error
          ? error.message
          : "Não foi possível salvar a visibilidade das solicitações.",
      );
    } finally {
      setTeacherReserveRequestsSaving(false);
    }
  };
  const run = (action: typeof actions[number]) => {
    setPendingAction(action);
    setSuperAdminUsername(
      getAuthenticatedSession()?.isSuperAdmin ? getAuthenticatedSession()?.name ?? "" : "",
    );
    setPassword("");
    setPasswordError("");
    setVerifyingSuperAdmin(false);
  };
  const dismissAction = () => {
    if (verifyingSuperAdmin) return;
    setPendingAction(null);
    setPassword("");
    setPasswordError("");
  };
  const confirmAction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pendingAction) return;
    setVerifyingSuperAdmin(true);
    setPasswordError("");
    try {
      await verifySuperAdminCredentials(superAdminUsername, password);
      const action = pendingAction;
      if (window.confirm(`${action[1]}? Esta ação não pode ser desfeita.`)) {
        resetData(action[0]);
      }
      setPendingAction(null);
      setPassword("");
      setSuperAdminUsername("");
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : "Não foi possível validar as credenciais do superadministrador.");
    } finally {
      setVerifyingSuperAdmin(false);
    }
  };
  const exportAppointments = () => {
    const rows = reservations
      .filter((reservation) => reservation.kind === "Aula")
      .map((reservation) => ({
        Data: reservation.date,
        Professor: reservation.teacher,
        Segmento: reservation.segment,
        Disciplina: reservation.subject,
        Turma: reservation.className,
        Sala: reservation.room,
        Período: reservation.period,
        Início: reservation.start,
        Fim: reservation.end,
        Carrinho: reservation.cart,
        Quantidade: reservation.quantity,
      }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    worksheet["!cols"] = [
      { wch: 13 }, { wch: 24 }, { wch: 18 }, { wch: 22 }, { wch: 24 },
      { wch: 20 }, { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 18 }, { wch: 12 },
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Agendamentos");
    XLSX.writeFile(workbook, `agendamentos-carrinhos-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  const importAppointments = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("A planilha não possui uma aba válida.");
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }) as unknown[][];
      const headers = (rows.shift() ?? []).map(normalizeSpreadsheetHeader);
      const column = (names: string[]) => headers.findIndex((header) => names.includes(header));
      const dateColumn = column(["data", "date"]);
      const teacherColumn = column(["professor", "docente", "teacher"]);
      const subjectColumn = column(["disciplina", "materia", "subject"]);
      const classColumn = column(["turma", "classe", "class", "classname"]);
      const roomColumn = column(["sala", "ambiente", "room"]);
      const periodColumn = column(["periodo", "turno", "period"]);
      const startColumn = column(["inicio", "horainicio", "start", "horario"]);
      const endColumn = column(["fim", "horafim", "end"]);
      const cartColumn = column(["carrinho", "cart", "veiculo"]);
      const segmentColumn = column(["segmento", "etapa", "segment"]);
      const quantityColumn = column(["quantidade", "qtd", "alunos", "quantity"]);
      if ([dateColumn, teacherColumn, subjectColumn, classColumn, roomColumn, startColumn, endColumn, cartColumn].some((item) => item < 0)) {
        throw new Error("Use as colunas Data, Professor, Disciplina, Turma, Sala, Início, Fim e Carrinho.");
      }
      const validCarts = carts.map((cart) => cart.name);
      const imported: Reservation[] = [];
      const errors: string[] = [];
      rows.forEach((row, index) => {
        if (row.every((cell) => String(cell ?? "").trim() === "")) return;
        const date = spreadsheetDate(row[dateColumn]);
        const start = spreadsheetTime(row[startColumn]);
        const end = spreadsheetTime(row[endColumn]);
        const cartValue = String(row[cartColumn] ?? "").trim();
        const cart = validCarts.find((name) => normalizeSpreadsheetHeader(name) === normalizeSpreadsheetHeader(cartValue))
          ?? validCarts.find((name) => normalizeSpreadsheetHeader(name).endsWith(normalizeSpreadsheetHeader(cartValue)));
        const periodValue = periodColumn >= 0 ? normalizeSpreadsheetHeader(row[periodColumn]) : "";
        const period = periodValue.includes("tarde") ? "Tarde" : "Manhã";
        if (!date || !start || !end || start >= end || !cart) {
          errors.push(`linha ${index + 2}`);
          return;
        }
        imported.push({
          id: 0,
          teacher: String(row[teacherColumn] ?? "").trim(),
          segment: segmentColumn >= 0 ? spreadsheetSegment(row[segmentColumn]) : "Fundamental 2",
          subject: String(row[subjectColumn] ?? "").trim(),
          className: String(row[classColumn] ?? "").trim(),
          room: String(row[roomColumn] ?? "").trim(),
          period,
          date,
          start,
          end,
          cart,
          status: "Aguardando",
          kind: "Aula",
          quantity: Math.max(1, Number(row[quantityColumn] ?? 30) || 30),
        });
      });
      if (!imported.length) throw new Error("Nenhum agendamento válido foi encontrado.");
      const nextId = Math.max(...reservations.map((reservation) => reservation.id), 0);
      const withIds = imported.map((reservation, index) => ({ ...reservation, id: nextId + index + 1 }));
      const nextReservations = [...reservations.filter((reservation) => reservation.kind !== "Aula"), ...withIds];
      await replaceSharedReservations(nextReservations);
      const suffix = errors.length ? ` Linhas ignoradas: ${errors.join(", ")}.` : "";
      try {
        replaceReservations(await loadSharedReservations());
      } catch (error) {
        replaceReservations((current) => [
          ...current.filter((reservation) => reservation.kind !== "Aula"),
          ...withIds,
        ]);
        window.alert(
          `${withIds.length} agendamento(s) foram salvos, mas a tela não pôde ser atualizada agora.${suffix} ${
            error instanceof Error ? error.message : ""
          }`.trim(),
        );
        return;
      }
      window.alert(`${withIds.length} agendamento(s) importado(s).${suffix}`);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Não foi possível importar a planilha.");
    }
  };
  return <div className="animate-rise space-y-5">
    <PageHeader eyebrow="Acesso exclusivo · Administrador" title="Configuração" description="Ações de manutenção do sistema e validação rápida de fluxos do aplicativo." />
    <AdminNotifications />
    <SectionCard
      title="Configurações operacionais"
      eyebrow="Administração do sistema"
      defaultExpanded
    >
      <div className="grid items-start gap-4 p-4 lg:grid-cols-2">
        <SectionCard title="Duração do login" eyebrow="Sessão neste dispositivo">
          <div className="grid max-w-2xl gap-3 p-4 sm:grid-cols-[minmax(220px,280px)_1fr] sm:items-end sm:p-5">
            <Field label="Manter sessão ativa por">
              <select
                value={campusSettings.sessionDurationHours ?? defaultCampusSettings.sessionDurationHours}
                onChange={(event) => updateCampusSettings({
                  ...campusSettings,
                  sessionDurationHours: Number(event.target.value),
                })}
                className={`${inputClass} h-10`}
                data-testid="select-session-duration"
              >
                {[1, 2, 4, 8, 12, 24, 48, 72].map((hours) => (
                  <option key={hours} value={hours}>{hours} horas</option>
                ))}
              </select>
            </Field>
            <p className="pb-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
              Padrão: 12 horas. Fechar a janela do app não encerra a sessão; este prazo vale para os próximos logins neste perfil do navegador.
            </p>
          </div>
        </SectionCard>
        <SectionCard title="Identidade do colégio" eyebrow="Dados institucionais">
          <div className="grid max-w-2xl gap-3 p-4 sm:grid-cols-2 sm:p-5">
            <Field label="Unidade">
              <input value={campusSettings.campusName} onChange={(event) => updateCampusSettings({ ...campusSettings, campusName: event.target.value })} className={`${inputClass} h-9`} />
            </Field>
            <Field label="Nome do administrador">
              <input value={campusSettings.coordinatorName} onChange={(event) => updateCampusSettings({ ...campusSettings, coordinatorName: event.target.value })} className={`${inputClass} h-9`} placeholder="Nome da pessoa responsável" />
            </Field>
            <Field label="Nome do colégio">
              <input value={campusSettings.agendaLabel} onChange={(event) => updateCampusSettings({ ...campusSettings, agendaLabel: event.target.value })} className={`${inputClass} h-9`} />
            </Field>
          </div>
        </SectionCard>
      </div>
    </SectionCard>
    <SectionCard
      title="Agenda/Chromebooks"
      eyebrow="Agendamentos e disponibilidade"
      defaultExpanded
    >
      <div className="grid items-start gap-4 p-4 lg:grid-cols-2">
    <SectionCard
      title="Categoria Reservas"
      eyebrow="Configuração operacional"
      action={
        <button
          type="button"
          onClick={() => setReserveCategoryDetailsOpen((open) => !open)}
          aria-expanded={reserveCategoryDetailsOpen}
          className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[hsl(var(--primary))] transition hover:bg-[hsl(var(--muted))]"
        >
          {reserveCategoryDetailsOpen ? "Recolher" : "Abrir"}
          <ChevronRight
            size={15}
            className={reserveCategoryDetailsOpen ? "rotate-90 transition-transform" : "transition-transform"}
          />
        </button>
      }
    >
      <div className="flex items-center justify-between gap-4 px-5 py-4 sm:px-6">
        <button
          type="button"
          onClick={() => setReserveCategoryDetailsOpen((open) => !open)}
          aria-expanded={reserveCategoryDetailsOpen}
          aria-label="Mostrar detalhes da Categoria Reservas"
          className="min-w-0 flex-1 text-left"
        >
          <span className="block text-sm font-semibold">Permitir solicitações de Chromebook Reserva</span>
          <span className="mt-1 block text-xs text-[hsl(var(--muted-foreground))]">
            Controle compartilhado para ADM/TI. Ative para receber solicitações; quando desativado, professores não podem solicitar. A reserva não segue os horários de aula e deve ser devolvida no mesmo dia.
          </span>
        </button>
        <button
          type="button"
          onClick={() => updateReservationPolicy({
            reservationsEnabled: !campusSettings.reservationsEnabled,
          })}
          aria-pressed={campusSettings.reservationsEnabled}
          aria-label="Disponibilizar reservas"
          className="shrink-0 rounded-full border border-[hsl(var(--border))] px-3 py-1 text-xs font-semibold text-[hsl(var(--primary))] transition hover:border-[hsl(var(--primary)/.55)] hover:bg-[hsl(var(--primary)/.06)]"
          data-testid="toggle-reservations-enabled"
        >
          {campusSettings.reservationsEnabled ? "Ativa" : "Desativada"}
        </button>
      </div>
      {reserveCategoryDetailsOpen && (
        <div className="grid gap-3 border-t border-[hsl(var(--border))] p-5 sm:grid-cols-[1fr_180px] sm:items-end">
          <p className="text-xs leading-5 text-[hsl(var(--muted-foreground))]">
            Os Chromebooks podem ser escolhidos na reserva; quando não forem informados, o sistema adiciona automaticamente os últimos disponíveis.
          </p>
          <Field label="Limite por professor">
            <input
              type="number"
              min="1"
              value={campusSettings.reservationLimit}
              onChange={(event) => updateReservationPolicy({
                reservationLimit: Math.max(1, Number(event.target.value) || 1),
              })}
              className={`${inputClass} h-9`}
              data-testid="input-reservation-limit"
            />
          </Field>
        </div>
      )}
    </SectionCard>
    <SectionCard
      title="Agendamentos dos carrinhos"
      eyebrow="Planilha de professores"
    >
      <div className="flex flex-col gap-3 p-4 text-sm text-[hsl(var(--muted-foreground))] sm:p-5">
        <p>Use o modelo com Data, Professor, Disciplina, Turma, Sala, Período, Início, Fim, Carrinho e Quantidade.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={exportAppointments}><span className="inline-flex items-center gap-2"><Download size={14} /> Exportar agendamentos</span></Button>
          <Button type="button" onClick={() => scheduleFileInputRef.current?.click()}><span className="inline-flex items-center gap-2"><Upload size={14} /> Importar planilha</span></Button>
          <input ref={scheduleFileInputRef} type="file" accept=".xlsx,.xls,.csv" onChange={importAppointments} className="hidden" />
        </div>
      </div>
    </SectionCard>
    <SectionCard
      title="Movimentação dos carrinhos"
      eyebrow="Operação dos carrinhos"
    >
      <div className="grid gap-4 p-4 sm:p-5 xl:grid-cols-2">
        <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
          <label className="flex cursor-pointer items-start justify-between gap-3">
            <span>
              <span className="block text-sm font-bold text-[hsl(var(--foreground))]">
                Avisar antes da movimentação
              </span>
              <span className="mt-1 block text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                Quando ativado, o sistema mostra o alarme e toca o aviso antes do horário marcado da aula.
              </span>
            </span>
            <input
              type="checkbox"
              checked={movementSettings.earlyWarningEnabled}
              onChange={(event) => updateMovementSettings({
                ...movementSettings,
                earlyWarningEnabled: event.target.checked,
              })}
              className="mt-1 h-4 w-4 accent-[hsl(var(--primary))]"
              data-testid="toggle-movement-early-warning"
            />
          </label>
          <Field
            label="Quantos minutos antes?"
            hint={movementSettings.earlyWarningEnabled
              ? "Exemplo: 10 minutos exibe o aviso 10 minutos antes do início."
              : "Ative a opção acima para configurar o aviso antecipado."}
          >
            <input
              type="number"
              min="1"
              max="120"
              disabled={!movementSettings.earlyWarningEnabled}
              value={movementSettings.earlyWarningMinutes}
              onChange={(event) => updateMovementSettings({
                ...movementSettings,
                earlyWarningMinutes: Math.min(120, Math.max(1, Number(event.target.value))),
              })}
              className={`${inputClass} h-9`}
              data-testid="input-movement-early-warning-minutes"
            />
          </Field>
        </div>

        <div className="space-y-4 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
          <label className="flex cursor-pointer items-start justify-between gap-3">
            <span>
              <span className="block text-sm font-bold text-[hsl(var(--foreground))]">
                Concluir movimentação automaticamente
              </span>
              <span className="mt-1 block text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                Conclui automaticamente os carrinhos que não forem confirmados após o tempo informado abaixo.
              </span>
            </span>
            <input
              type="checkbox"
              checked={movementSettings.autoComplete}
              onChange={(event) => updateMovementSettings({
                ...movementSettings,
                autoComplete: event.target.checked,
              })}
              className="mt-1 h-4 w-4 accent-[hsl(var(--primary))]"
            />
          </label>
          <Field
            label="Tempo de espera para conclusão automática"
            hint="Aplicado em minutos após o início da movimentação ou da aula."
          >
            <input
              type="number"
              min="1"
              max="60"
              disabled={!movementSettings.autoComplete}
              value={movementSettings.alertIntervalMinutes}
              onChange={(event) => updateMovementSettings({
                ...movementSettings,
                alertIntervalMinutes: Math.max(1, Number(event.target.value)),
              })}
              className={`${inputClass} h-9`}
            />
          </Field>
          <Field
            label="Quantas vezes o alerta deve tocar?"
            hint="A repetição ocorre em sequência enquanto o carrinho aguarda movimentação."
          >
            <input
              type="number"
              min="1"
              max="10"
              value={movementSettings.alertRepeat}
              onChange={(event) => updateMovementSettings({
                ...movementSettings,
                alertRepeat: Math.max(1, Number(event.target.value)),
              })}
              className={`${inputClass} h-9`}
            />
          </Field>
        </div>
      </div>
    </SectionCard>
    <SectionCard
      title="Acesso do professor à planilha"
      eyebrow="Permissões de visualização"
    >
      <div className="space-y-3 p-4 sm:p-5">
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[hsl(var(--border))] p-4 text-sm">
          <input
            type="checkbox"
            checked={teacherSpreadsheetEnabled}
            disabled={teacherSpreadsheetLoading || teacherSpreadsheetSaving}
            onChange={() => void toggleTeacherSpreadsheet()}
            className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
            data-testid="toggle-teacher-spreadsheet"
          />
          <span>
            <span className="block font-semibold">Permitir que professores vejam a Visão Rápida da planilha</span>
            <span className="mt-1 block text-xs text-[hsl(var(--muted-foreground))]">
              Professores terão acesso somente à visualização semanal rápida, sem mover ou editar agendamentos.
            </span>
          </span>
        </label>
        {teacherSpreadsheetLoading && <p role="status" className="text-xs text-[hsl(var(--muted-foreground))]">Carregando configuração...</p>}
        {teacherSpreadsheetSaving && <p role="status" className="text-xs text-[hsl(var(--muted-foreground))]">Salvando configuração...</p>}
        {teacherSpreadsheetError && <p role="alert" className="rounded-lg bg-[hsl(var(--destructive)/.1)] p-3 text-xs font-semibold text-[hsl(var(--destructive))]">{teacherSpreadsheetError}</p>}
      </div>
    </SectionCard>
    <SectionCard
      title="Solicitações de Chromebook para professores"
      eyebrow="Permissões de visualização"
    >
      <div className="space-y-3 p-4 sm:p-5">
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[hsl(var(--border))] p-4 text-sm">
          <input
            type="checkbox"
            checked={teacherReserveRequestsVisible}
            disabled={teacherReserveRequestsLoading || teacherReserveRequestsSaving}
            onChange={() => void toggleTeacherReserveRequests()}
            className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
            data-testid="toggle-teacher-reserve-requests"
          />
          <span>
            <span className="block font-semibold">Mostrar solicitações e responsáveis na Planilha para professores</span>
            <span className="mt-1 block text-xs text-[hsl(var(--muted-foreground))]">
              Controla os dados de reservas exibidos na Planilha. Na aba Chromebook Reserva, professores veem apenas a orientação para retirar os equipamentos no setor de TI; estoque e responsáveis permanecem exclusivos de ADM/TI.
            </span>
          </span>
        </label>
        {teacherReserveRequestsLoading && <p role="status" className="text-xs text-[hsl(var(--muted-foreground))]">Carregando configuração...</p>}
        {teacherReserveRequestsSaving && <p role="status" className="text-xs text-[hsl(var(--muted-foreground))]">Salvando configuração...</p>}
        {teacherReserveRequestsError && <p role="alert" className="rounded-lg bg-[hsl(var(--destructive)/.1)] p-3 text-xs font-semibold text-[hsl(var(--destructive))]">{teacherReserveRequestsError}</p>}
      </div>
    </SectionCard>
    <SectionCard
      title="Congelamento e agendamento no mesmo dia"
      eyebrow="Disponibilidade da agenda"
    >
      <div className="space-y-4 p-4 sm:p-5">
        <p className="max-w-3xl text-sm leading-6 text-[hsl(var(--muted-foreground))]">
          Defina quando os professores podem agendar ou alterar aulas. As regras de agendamento no mesmo dia são independentes do prazo para cancelar ou alterar aulas futuras.
        </p>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[hsl(var(--border))] p-4 text-sm">
          <input
            type="checkbox"
            checked={campusSettings.sameDayBookingEnabled ?? defaultCampusSettings.sameDayBookingEnabled}
            onChange={(event) => updateReservationPolicy({ sameDayBookingEnabled: event.target.checked })}
            className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
            data-testid="toggle-same-day-booking"
          />
          <span>
            <span className="block font-semibold">Permitir agendamentos e alterações no mesmo dia</span>
            <span className="mt-1 block text-xs text-[hsl(var(--muted-foreground))]">
              Quando ativado, somente horários inteiramente dentro das faixas liberadas abaixo ficam disponíveis. Os demais continuam congelados.
            </span>
          </span>
        </label>
        <div className="grid max-w-3xl gap-4 md:grid-cols-[minmax(220px,280px)_1fr]">
          <div className="space-y-3">
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[hsl(var(--border))] p-4 text-sm">
              <input
                type="checkbox"
                checked={campusSettings.reservationFreezeEnabled ?? defaultCampusSettings.reservationFreezeEnabled}
                onChange={(event) => updateReservationPolicy({
                  reservationFreezeEnabled: event.target.checked,
                  reservationFreezeHours: event.target.checked
                    ? (reservationFreezeHours || defaultCampusSettings.reservationFreezeHours)
                    : reservationFreezeHours,
                })}
                className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
                data-testid="toggle-reservation-freeze"
              />
              <span>
                <span className="block font-semibold">Bloquear cancelamentos e alterações antes da aula</span>
                <span className="mt-1 block text-xs text-[hsl(var(--muted-foreground))]">
                  Quando desativado, aulas futuras podem ser canceladas ou alteradas até o início.
                </span>
              </span>
            </label>
            <Field label="Prazo de bloqueio antes do início (horas)">
              <input
                type="number"
                min="1"
                max="168"
                step="1"
                value={reservationFreezeHours}
                disabled={!(campusSettings.reservationFreezeEnabled ?? defaultCampusSettings.reservationFreezeEnabled)}
                onChange={(event) => updateReservationPolicy({
                  reservationFreezeHours: Math.min(168, Math.max(1, Number(event.target.value) || 1)),
                })}
                className={`${inputClass} h-10`}
                data-testid="input-reservation-freeze-hours"
              />
              <span className="mt-1 block text-[11px] text-[hsl(var(--muted-foreground))]">
                O professor poderá cancelar ou alterar até esse número de horas antes da aula.
              </span>
            </Field>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[hsl(var(--foreground))]">Faixas liberadas no mesmo dia</p>
            {sameDayBookingWindows.map((window, index) => (
              <div key={index} className="flex flex-wrap items-end gap-2 rounded-lg border border-[hsl(var(--border))] p-3" data-testid={`same-day-window-${index}`}>
                <Field label="Início">
                  <input
                    type="time"
                    value={window.start}
                    onChange={(event) => updateSameDayBookingWindow(index, { start: event.target.value })}
                    className={`${inputClass} h-9`}
                    data-testid={`same-day-window-start-${index}`}
                  />
                </Field>
                <Field label="Fim">
                  <input
                    type="time"
                    value={window.end}
                    onChange={(event) => updateSameDayBookingWindow(index, { end: event.target.value })}
                    className={`${inputClass} h-9`}
                    data-testid={`same-day-window-end-${index}`}
                  />
                </Field>
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={`Remover faixa liberada ${index + 1}`}
                  onClick={() => updateReservationPolicy({
                    sameDayBookingWindows: sameDayBookingWindows.filter((_, currentIndex) => currentIndex !== index),
                  })}
                  data-testid={`button-remove-same-day-window-${index}`}
                >
                  <Trash2 size={14} /> Remover
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={() => updateReservationPolicy({
                sameDayBookingWindows: [...sameDayBookingWindows, { start: "12:00", end: "13:00" }],
              })}
              data-testid="button-add-same-day-window"
            >
              <Plus size={14} /> Adicionar faixa
            </Button>
            <p className="text-[11px] leading-5 text-[hsl(var(--muted-foreground))]">
              Exemplo: liberar 12:00–13:00 permite reservar uma aula das 12:00 às 12:45; os períodos da manhã e da tarde permanecem bloqueados.
            </p>
          </div>
        </div>
      </div>
    </SectionCard>
      </div>
    </SectionCard>
    <div className="space-y-5">
      <OperatorSettingsPage embedded />
    </div>
    <SectionCard title="Manutenção de dados" eyebrow="Operações irreversíveis">
      <div className="p-5">
        <div className="mb-4 flex items-start gap-3 rounded-2xl border border-[hsl(var(--destructive)/.35)] bg-[hsl(var(--destructive)/.06)] p-4 text-sm"><AlertTriangle size={18} className="mt-0.5 text-[hsl(var(--destructive))]" /><p>As ações abaixo apagam dados locais permanentemente. Confirme somente quando necessário.</p></div>
        <div className="grid gap-3 sm:grid-cols-2">
          {actions.map((action) => { const [kind, label, description, Icon] = action; return <div key={kind} className="flex items-center justify-between gap-4 rounded-xl border border-[hsl(var(--border))] p-4"><div className="flex items-center gap-3"><Icon size={19} className="text-[hsl(var(--primary))]" /><div><p className="text-sm font-semibold">{label}</p><p className="text-xs text-[hsl(var(--muted-foreground))]">{description}</p></div></div><Button size="sm" variant={kind === "factory" ? "danger" : "secondary"} onClick={() => run(action)}><Trash2 size={14} /> Executar</Button></div>; })}
        </div>
      </div>
    </SectionCard>
    {pendingAction && <Modal title="Confirmar ação protegida" onClose={dismissAction}>
      <form className="space-y-5 p-5 sm:p-6" onSubmit={confirmAction}>
        <p className="text-sm leading-6 text-[hsl(var(--muted-foreground))]">Esta operação exige autorização do superadministrador. Informe as credenciais dele para executar <strong>{pendingAction[1]}</strong>.</p>
        <Field label="Usuário do superadministrador">
          <input autoFocus required autoComplete="username" value={superAdminUsername} onChange={(event) => { setSuperAdminUsername(event.target.value); setPasswordError(""); }} className={inputClass} />
        </Field>
        <Field label="Senha do superadministrador">
          <input required autoComplete="current-password" type="password" value={password} onChange={(event) => { setPassword(event.target.value); setPasswordError(""); }} className={inputClass} />
        </Field>
        {passwordError && <p role="alert" className="rounded-lg bg-[hsl(var(--destructive)/.1)] p-3 text-xs font-semibold text-[hsl(var(--destructive))]">{passwordError}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={verifyingSuperAdmin} onClick={dismissAction}>Cancelar</Button>
          <Button type="submit" disabled={verifyingSuperAdmin} variant={pendingAction[0] === "factory" ? "danger" : "primary"}><Trash2 size={14} /> {verifyingSuperAdmin ? "Validando..." : "Confirmar e executar"}</Button>
        </div>
      </form>
    </Modal>}
  </div>;
}
