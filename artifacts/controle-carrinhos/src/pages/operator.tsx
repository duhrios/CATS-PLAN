import {
  CalendarDays,
  Check,
  Clock3,
  LogIn,
  MoveRight,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import {
  Button,
  Field,
  PageHeader,
  SectionCard,
  StatusPill,
  inputClass,
  todayISO,
} from "@/components/app-ui";
import {
  hasFixedWifiCoverage,
  isReservationInProgress,
  type Reservation,
  useCampusData,
} from "@/lib/campus-data";
import { Calendar } from "@/components/ui/calendar";
import { useRoomDirectory } from "@/lib/room-directory";
import { useNotificationSettings } from "@/lib/notification-settings";
import {
  getAlreadyInRoomReservationIds,
  isReservationCompleted,
} from "@/lib/movement-schedule";
import {
  getAuthenticatedSession,
  getRememberedOperatorName,
  loginWithCredentials,
  rememberOperatorName,
} from "@/lib/auth-session";
import { playOperatorAlert } from "@/lib/operator-audio";
import {
  readOperatorSettings,
  type OperatorSettings,
} from "@/lib/operator-settings";

export { playOperatorAlert } from "@/lib/operator-audio";
export { readOperatorSettings, type OperatorSettings };
type FutureFilter = "day" | "week" | "month" | "calendar";
const toLocalDate = (value: string) => new Date(`${value}T12:00:00`);
const isoDate = (value: Date) => value.toISOString().slice(0, 10);
const startOfWeek = (value: Date) => {
  const date = new Date(value);
  date.setDate(date.getDate() - date.getDay());
  return date;
};

function FutureReservations({
  reservations,
  movements,
  onViewChange,
}: {
  reservations: Reservation[];
  movements: ReturnType<typeof useCampusData>["movements"];
  onViewChange: (view: "pending" | "completed") => void;
}) {
  const [filter, setFilter] = useState<FutureFilter>("day");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const today = toLocalDate(todayISO());
  const futureReservations = reservations
    .filter((item) => item.kind === "Aula" && toLocalDate(item.date) > today)
    .sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
  const filterDate = toLocalDate(
    selectedDate ?? futureReservations[0]?.date ?? todayISO(),
  );
  const visible = futureReservations.filter((item) => {
    const date = toLocalDate(item.date);
    if (filter === "day" || filter === "calendar")
      return item.date === isoDate(filterDate);
    if (filter === "week") {
      const start = startOfWeek(filterDate);
      const end = new Date(start);
      end.setDate(end.getDate() + 7);
      return date >= start && date < end;
    }
    return (
      date.getFullYear() === filterDate.getFullYear() &&
      date.getMonth() === filterDate.getMonth()
    );
  });
  return (
    <div className="space-y-4">
      <div className="flex gap-2 border-b border-[hsl(var(--border))]">
        <button
          type="button"
          onClick={() => onViewChange("pending")}
          className="border-b-2 border-transparent px-1 pb-3 text-xs font-bold text-[hsl(var(--muted-foreground))]"
        >
          Para atender
        </button>
        <button
          type="button"
          onClick={() => onViewChange("completed")}
          className="border-b-2 border-transparent px-1 pb-3 text-xs font-bold text-[hsl(var(--muted-foreground))]"
        >
          Concluído
        </button>
        <span className="border-b-2 border-[hsl(var(--primary))] px-1 pb-3 text-xs font-bold text-[hsl(var(--primary))]">
          Futuras
        </span>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(220px,280px)]">
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 border-b border-[hsl(var(--border))] pb-3">
            <span className="mr-2 inline-flex items-center gap-1.5 text-xs font-bold text-[hsl(var(--muted-foreground))]">
              <CalendarDays size={14} /> Filtrar
            </span>
            {(
              [
                ["day", "Dia"],
                ["week", "Semana"],
                ["month", "Mês"],
                ["calendar", "Dia selecionado"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold ${filter === value ? "bg-[hsl(var(--primary))] text-white" : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="p-4 text-sm text-[hsl(var(--muted-foreground))]">
              {futureReservations.length === 0
                ? "Nenhum agendamento futuro."
                : "Nenhum agendamento neste filtro."}
            </p>
          ) : (
            <div className="divide-y divide-[hsl(var(--border))] rounded-xl border border-[hsl(var(--border))]">
              {visible.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center gap-3 p-4"
                >
                  <div className="min-w-32">
                    <p className="font-data text-sm font-semibold">
                      {item.start}–{item.end}
                    </p>
                    <p className="text-xs text-[hsl(var(--muted-foreground))]">
                      {item.date}
                    </p>
                  </div>
                  <div className="min-w-[180px] flex-1">
                    <p className="text-sm font-semibold">{item.className}</p>
                    <p className="text-xs text-[hsl(var(--muted-foreground))]">
                      {item.room} · {item.teacher}
                    </p>
                  </div>
                  <span className="rounded-full bg-[hsl(var(--muted))] px-3 py-1 text-[11px] font-bold uppercase text-[hsl(var(--muted-foreground))]">
                    {movements.find((entry) => entry.reservationId === item.id)
                      ?.status ?? "Não movido"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="rounded-xl border border-[hsl(var(--border))] p-3">
          <p className="mb-2 text-xs font-bold text-[hsl(var(--muted-foreground))]">
            Escolha uma data para os filtros
          </p>
          <Calendar
            mode="single"
            selected={filterDate}
            onSelect={(date) => setSelectedDate(date ? isoDate(date) : null)}
          />
        </div>
      </div>
    </div>
  );
}

export function OperatorLoginPage() {
  const [, setLocation] = useLocation();
  const [name, setName] = useState(() => getRememberedOperatorName() || "TI");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(() =>
    Boolean(getRememberedOperatorName()),
  );
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  return (
    <div className="flex min-h-[calc(100dvh-76px)] items-center justify-center px-4 py-8">
      <form
        className="w-full max-w-md space-y-5 rounded-2xl border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] p-6 shadow-lg sm:p-8"
        autoComplete="on"
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitting(true);
          setError("");
          void loginWithCredentials("operator", name, password)
            .then((session) => {
              rememberOperatorName(session.name, remember);
              window.localStorage.setItem(
                "controle-carrinhos-operator-name",
                session.name,
              );
              setLocation("/operador");
            })
            .catch((loginError: unknown) => {
              setError(loginError instanceof Error ? loginError.message : "Não foi possível autenticar.");
            })
            .finally(() => setSubmitting(false));
        }}
      >
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 items-center justify-center rounded-2xl bg-[hsl(var(--primary))] text-white">
            <LogIn size={20} />
          </span>
          <div>
            <h1 className="font-display text-xl font-semibold">Acesso do TI</h1>
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Equipe TI ou administrador: agenda e movimentação dos carrinhos
            </p>
          </div>
        </div>
        <Field label="Nome">
          <input
            required
            name="username"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={inputClass}
            autoComplete="username"
          />
        </Field>
        <Field label="Senha">
          <input
            required
            name="password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={inputClass}
            placeholder="Senha do TI"
            autoComplete="current-password"
          />
        </Field>
        <label className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
            className="h-4 w-4 accent-[hsl(var(--primary))]"
          />{" "}
          Lembrar meu usuário neste dispositivo (não salva a senha)
        </label>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          Para salvar a senha, aceite a opção oferecida pelo navegador após entrar.
        </p>
        {error && (
          <p className="rounded-lg bg-[hsl(var(--destructive)/.1)] p-3 text-xs font-semibold text-[hsl(var(--destructive))]">
            {error}
          </p>
        )}
        <Button className="w-full" type="submit" disabled={submitting}>
          {submitting ? "Verificando..." : "Entrar"}
        </Button>
        <Link
          href="/"
          className="block text-center text-xs font-semibold text-[hsl(var(--primary))]"
        >
          Voltar para acessos
        </Link>
      </form>
    </div>
  );
}

export function OperatorPage() {
  const {
    settings: notificationSettings,
    loading: notificationSettingsLoading,
    error: notificationSettingsError,
  } = useNotificationSettings();
  const {
    reservations,
    movements,
    carts,
    movementSettings,
    updateMovementStatus,
    wifiRooms,
    wifiPoints,
    assignMobileAntenna,
    releaseMobileAntenna,
  } = useCampusData();
  const { floorForRoom } = useRoomDirectory();
  const session = getAuthenticatedSession();
  const isOperatorAdmin = session?.role === "admin";
  const [warning, setWarning] = useState("");
  const [view, setView] = useState<
    "pending" | "completed" | "notAttended" | "future"
  >("pending");
  const operatorSettings = readOperatorSettings();
  const today = reservations
    .filter((item) => item.date === todayISO() && item.kind === "Aula")
    .sort((a, b) => a.start.localeCompare(b.start));
  const [now, setNow] = useState(Date.now());
  const alreadyInRoomReservationIds = getAlreadyInRoomReservationIds(
    today,
    movements,
  );
  const liveAvailability = useMemo(() => {
    const time = new Date(now).toTimeString().slice(0, 5);
    return carts.reduce(
      (summary, cart) => {
        const unavailable = cart.unavailable
          ? cart.total
          : cart.unavailableUnits.length + cart.reservedUnits.length;
        const inUse = reservations
          .filter(
            (item) =>
              item.date === todayISO() &&
              item.cart === cart.name &&
              item.status !== "Concluída" &&
              item.start <= time &&
              time < item.end,
          )
          .reduce((total, item) => total + item.quantity, 0);
        summary.available += Math.max(0, cart.total - unavailable - inUse);
        summary.total += cart.total;
        return summary;
      },
      { available: 0, total: 0 },
    );
  }, [carts, reservations, now]);
  const playMovementAlert = () => {
    if (
      notificationSettingsLoading ||
      notificationSettingsError ||
      !notificationSettings.ti["movement-audio"]
    ) return;
    playOperatorAlert(operatorSettings, movementSettings.alertRepeat);
  };
  const movementActor = () =>
    session?.name ?? "TI";
  const canUpdateMovement = (start: string, end: string) => {
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    const [startHour, startMinute] = start.split(":").map(Number);
    const [endHour, endMinute] = end.split(":").map(Number);
    const startMinutes = startHour * 60 + startMinute;
    const endMinutes = endHour * 60 + endMinute;
    const isEarly = currentMinutes < startMinutes;
    const isWithinWarningWindow =
      isEarly &&
      currentMinutes >= startMinutes - movementSettings.earlyWarningMinutes;
    if (movementSettings.earlyWarningEnabled && isWithinWarningWindow) {
      setWarning(
        `Atenção: o carrinho está sendo movimentado ${startMinutes - currentMinutes} minuto${startMinutes - currentMinutes === 1 ? "" : "s"} antes do início da aula (${start}–${end}).`,
      );
    } else {
      setWarning("");
    }

    return { allowed: true, late: currentMinutes > startMinutes };
  };
  useEffect(() => {
    const refreshTime = () => setNow(Date.now());
    const timer = window.setInterval(refreshTime, 5000);
    window.addEventListener("focus", refreshTime);
    document.addEventListener("visibilitychange", refreshTime);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshTime);
      document.removeEventListener("visibilitychange", refreshTime);
    };
  }, []);
  useEffect(() => {
    const current = new Date();
    const currentMinutes = current.getHours() * 60 + current.getMinutes();
    wifiPoints
      .filter(
        (point) =>
          point.type === "Antena volante" &&
          point.assignedRoom &&
          point.status === "Em uso",
      )
      .forEach((point) => {
        const stillInUse = today.some((reservation) => {
          if (reservation.room !== point.assignedRoom) return false;
          const [hour, minute] = reservation.end.split(":").map(Number);
          return currentMinutes < hour * 60 + minute;
        });
        if (!stillInUse) releaseMobileAntenna(point.id);
      });
  }, [now, today, wifiPoints, releaseMobileAntenna]);
  const visibleToday = today.filter((item) => {
    if (view === "pending" && alreadyInRoomReservationIds.has(item.id))
      return false;
    const movement = movements.find((entry) => entry.reservationId === item.id);
    if (view === "completed") return isReservationCompleted(item, movement);
    if (view === "notAttended") return movement?.status === "Não atendida";
    return (
      !isReservationCompleted(item, movement) &&
      movement?.status !== "Não atendida"
    );
  });
  return (
    <div className="animate-rise space-y-7">
      <PageHeader
        eyebrow="Área do TI"
        title="Agenda de movimentações"
        description={`Leve os carrinhos até as salas e atualize cada etapa. Disponíveis agora: ${liveAvailability.available} de ${liveAvailability.total} Chromebooks.`}
        action={
          isOperatorAdmin ? (
            <Link
              href="/admin"
              className="text-xs font-semibold text-[hsl(var(--primary))]"
            >
              Voltar ao administrador
            </Link>
          ) : undefined
        }
      />
      {warning && (
        <div
          role="alert"
          className="rounded-xl border border-[hsl(var(--destructive)/.4)] bg-[hsl(var(--destructive)/.08)] p-4 text-sm font-semibold text-[hsl(var(--destructive))]"
        >
          {warning}
        </div>
      )}
      {view === "future" ? (
        <SectionCard
          title="Agendamentos futuros"
          eyebrow="Próximas movimentações"
          defaultExpanded
        >
          <FutureReservations
            reservations={reservations}
            movements={movements}
            onViewChange={(nextView) => setView(nextView)}
          />
        </SectionCard>
      ) : (
        <SectionCard
          title="Movimentações de hoje"
          eyebrow={`${visibleToday.length} agendamento${visibleToday.length === 1 ? "" : "s"} ${view === "completed" ? "concluído" : view === "notAttended" ? "não atendido" : "para atender"}`}
          defaultExpanded
        >
          <div className="flex flex-wrap gap-2 border-b border-[hsl(var(--border))] px-5 pt-4 sm:px-6">
            <button
              type="button"
              onClick={() => setView("pending")}
              className={`border-b-2 px-1 pb-3 text-xs font-bold ${view === "pending" ? "border-[hsl(var(--primary))] text-[hsl(var(--primary))]" : "border-transparent text-[hsl(var(--muted-foreground))]"}`}
            >
              Para atender
            </button>{" "}
            <button
              type="button"
              onClick={() => setView("completed")}
              className={`border-b-2 px-1 pb-3 text-xs font-bold ${view === "completed" ? "border-[hsl(var(--primary))] text-[hsl(var(--primary))]" : "border-transparent text-[hsl(var(--muted-foreground))]"}`}
            >
              Concluídos
            </button>
            <button
              type="button"
              onClick={() => setView("notAttended")}
              className={`border-b-2 px-1 pb-3 text-xs font-bold ${view === "notAttended" ? "border-[hsl(var(--primary))] text-[hsl(var(--primary))]" : "border-transparent text-[hsl(var(--muted-foreground))]"}`}
            >
              Não atendidas
            </button>
            <button
              type="button"
              onClick={() => setView("future")}
              className="border-b-2 border-transparent px-1 pb-3 text-xs font-bold text-[hsl(var(--muted-foreground))]"
            >
              Futuras
            </button>
          </div>
          {visibleToday.length === 0 ? (
            <p className="p-6 text-sm text-[hsl(var(--muted-foreground))]">
              {" "}
              {view === "completed"
                ? "Nenhuma movimentação concluída hoje."
                : view === "notAttended"
                  ? "Nenhuma movimentação não atendida hoje."
                  : "Nenhuma movimentação para hoje."}
            </p>
          ) : (
            <div className="space-y-4 p-4 sm:p-5">
              {visibleToday.map((item) => {
                const movement = movements.find(
                  (entry) => entry.reservationId === item.id,
                );
                const status = isReservationCompleted(item, movement)
                  ? "Concluído"
                  : movement?.status ?? "Não movido";
                const roomNeedsAntenna = !hasFixedWifiCoverage(
                  wifiRooms,
                  item.room,
                );
                const mobileAntenna = wifiPoints.find(
                  (point) =>
                    point.type === "Antena volante" &&
                    (!point.assignedRoom || point.assignedRoom === item.room) &&
                    point.status === "Disponível",
                );
                const previousCartReservation = reservations
                  .filter(
                    (entry) =>
                      entry.cart === item.cart &&
                      `${entry.date}${entry.start}` <
                        `${item.date}${item.start}`,
                  )
                  .sort((a, b) =>
                    `${b.date}${b.start}`.localeCompare(`${a.date}${a.start}`),
                  )[0];
                return (
                  <div
                    key={item.id}
                    className="rounded-[24px] border border-[#e7edf5] bg-[linear-gradient(180deg,#ffffff_0%,#f5f7fb_100%)] p-4 shadow-[0_10px_24px_rgba(15,23,42,0.04)]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#edf3fc] text-[hsl(var(--primary))] ring-1 ring-[#dfe8f3]">
                          <MoveRight size={18} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                            Agendamento
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <p className="text-[1.55rem] font-black leading-none tracking-[-0.06em] text-slate-900">
                              {item.start}–{item.end}
                            </p>{" "}
                            <span className="rounded-full border border-[#f0b400] bg-[#ffd84d] px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-[#684900] shadow-[0_2px_8px_rgba(240,180,0,0.2)]">
                              {item.cart}
                            </span>
                          </div>
                          <p className="mt-1 text-base font-semibold text-slate-800">
                            {item.className}
                          </p>{" "}
                          <p className="mt-1 text-sm text-slate-700">
                            {item.room} · {floorForRoom(item.room)} · Professor:{" "}
                            {item.teacher}
                          </p>
                          {previousCartReservation && (
                            <p
                              className="mt-1 text-[11px] leading-4 text-slate-500"
                              data-testid={`text-last-cart-use-${item.id}`}
                            >
                              Último uso do carrinho:{" "}
                              {previousCartReservation.room} →{" "}
                              {floorForRoom(previousCartReservation.room)}
                            </p>
                          )}
                          {movement?.notReceived && (
                            <p className="mt-2 rounded-lg bg-[hsl(var(--destructive)/.08)] p-2 text-xs font-semibold text-[hsl(var(--destructive))]">
                              Carrinho não movimentado — o professor não
                              recebeu. Solicitação{" "}
                              {movement.requestCount > 1
                                ? `repetida (${movement.requestCount}x)`
                                : "registrada"}
                              .
                            </p>
                          )}
                          {roomNeedsAntenna && (
                            <p className="mt-2 rounded-lg border border-[#d7dee8] bg-[#f3f5f8] p-2 text-xs font-semibold text-black">
                              Sala sem conexão fixa ·{" "}
                              {mobileAntenna
                                ? `${mobileAntenna.name} (${mobileAntenna.point})`
                                : "nenhuma antena volante disponível"}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <StatusPill status={status} />
                        {movement?.status === "Movendo" && movement.movedBy && (
                          <p className="mt-1 text-[10px] font-medium text-slate-500">
                            Por: {movement.movedBy}
                          </p>
                        )}
                      </div>
                    </div>
                    {view === "pending" && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant={
                            status === "Movendo" ? "primary" : "secondary"
                          }
                          onClick={() => {
                            const timing = canUpdateMovement(
                              item.start,
                              item.end,
                            );
                            if (!timing.allowed) return;
                            if (roomNeedsAntenna && mobileAntenna)
                              assignMobileAntenna(mobileAntenna.id, item.room);
                            playMovementAlert();
                            updateMovementStatus(
                              item.id,
                              "Movendo",
                              false,
                              movementActor(),
                              timing.late,
                            );
                          }}
                        >
                          <Clock3 size={14} /> Movendo
                        </Button>
                        <Button
                          size="sm"
                          variant={
                            status === "Concluído" ? "primary" : "secondary"
                          }
                          onClick={() => {
                            const timing = canUpdateMovement(
                              item.start,
                              item.end,
                            );
                            if (!timing.allowed) return;
                            if (roomNeedsAntenna && mobileAntenna)
                              assignMobileAntenna(mobileAntenna.id, item.room);
                            updateMovementStatus(
                              item.id,
                              "Concluído",
                              false,
                              movementActor(),
                              timing.late,
                            );
                          }}
                        >
                          {" "}
                          <Check size={14} /> Concluir
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
