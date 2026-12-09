import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Download,
  Edit3,
  Filter,
  Laptop,
  MapPin,
  MoreHorizontal,
  Network,
  Plus,
  RefreshCcw,
  Router,
  Search,
  Pencil,
  Save,
  Trash2,
  Settings2,
  ShieldCheck,
  SignalHigh,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import {
  Button,
  EmptyState,
  Field,
  IconButton,
  Modal,
  PageHeader,
  SectionCard,
  StatusPill,
  cx,
  formatDate,
  fridaySabbathMessage,
  isFridayISO,
  inputClass,
  todayISO,
} from "@/components/app-ui";
import { Calendar } from "@/components/ui/calendar";
import { type Period, useRoomDirectory } from "@/lib/room-directory";
import {
  isReservationInProgress,
  isWeekdayISO,
  canCancelReservation,
  defaultCampusSettings,
  findWifiRoom,
  getCartScheduleForDate,
  isSameDayReservationAllowed,
  reservationSameDayWindowLabel,
  type Reservation,
  type ReservationKind,
  type Segment,
  normalizeTeacherName,
  isCartTransitionConflict,
  reservationsOverlap,
  useCampusData,
} from "@/lib/campus-data";
import {
  deleteSharedReservation,
  saveSharedReservation,
} from "@/lib/reservations-api";
import { loadSharedHistory, type SavedHistoryEvent } from "@/lib/history-api";
import {
  loadTeacherAccounts,
  sortTeacherAccounts,
  type TeacherAccessAccount,
} from "@/lib/teacher-accounts";
import { getAuthenticatedSession } from "@/lib/auth-session";
import { isReservationCompleted } from "@/lib/movement-schedule";

const isoToDate = (value: string) => new Date(`${value}T12:00:00`);
const dateToISO = (value: Date) => {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
};
const currentBrazilTime = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("hour")}:${value("minute")}`;
};
const addMinutesToTime = (time: string, minutes: number) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return time;
  const [hours, remainingMinutes] = time.split(":").map(Number);
  const totalMinutes = Math.min(hours * 60 + remainingMinutes + minutes, 23 * 60 + 59);
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
};
const reservationConflictDetails = (reservations: Reservation[]) => {
  const conflicts: Array<{ reservation: Reservation; other: Reservation }> = [];
  reservations.forEach((reservation) =>
    reservations.forEach((other) => {
      if (
        reservation.id >= other.id ||
        reservation.date !== other.date ||
        reservation.cart !== other.cart
      )
        return;
      if (reservation.start < other.end && other.start < reservation.end) {
        conflicts.push({ reservation, other });
      }
    }),
  );
  return conflicts;
};

function Metric({
  label,
  value,
  detail,
  icon: Icon,
  tone = "teal",
  href,
  onClick,
}: {
  label: string;
  value: string;
  detail?: string;
  icon: typeof Activity;
  tone?: "teal" | "gold" | "green" | "red";
  href?: string;
  onClick?: () => void;
}) {
  const colors = {
    teal: "bg-[hsl(var(--primary)/.1)] text-[hsl(var(--primary))]",
    gold: "bg-[hsl(var(--accent)/.2)] text-[hsl(34_60%_32%)]",
    green: "bg-[hsl(var(--primary)/.12)] text-[hsl(var(--primary))]",
    red: "bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]",
  };
  const content = (
    <div
      className={cx(
        "group rounded-2xl border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] p-5 shadow-[0_8px_28px_hsl(187_30%_20%/.045)] transition-all duration-200 hover:-translate-y-0.5",
        href &&
          "cursor-pointer hover:border-[hsl(var(--primary)/.35)] hover:shadow-[0_12px_32px_hsl(187_30%_20%/.1)]",
      )}
      data-testid={`metric-${label.toLowerCase().replaceAll(" ", "-")}`}
    >
      <div className="flex items-start justify-between">
        <p className="text-[11px] font-bold uppercase tracking-[.13em] text-[hsl(var(--muted-foreground))]">
          {label}
        </p>
        <span
          className={cx(
            "grid h-9 w-9 place-items-center rounded-xl",
            colors[tone],
          )}
        >
          <Icon size={17} />
        </span>
      </div>
      <p className="mt-4 font-display text-3xl font-semibold tracking-[-.04em]">
        {value}
      </p>
      {detail && (
        <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
          {detail}
        </p>
      )}
    </div>
  );
  return href ? (
        <Link href={href} onClick={onClick} aria-label={`Abrir ${label}`}>
          {content}
        </Link>
      ) : (
        content
      );
}

function ProgressBar({
  value,
  tone = "teal",
}: {
  value: number;
  tone?: "teal" | "gold" | "red";
}) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-[hsl(var(--muted))]">
      <div
        className={cx(
          "h-full rounded-full transition-[width] duration-500",
          tone === "teal" && "bg-[hsl(var(--primary))]",
          tone === "gold" && "bg-[hsl(var(--accent))]",
          tone === "red" && "bg-[hsl(var(--destructive))]",
        )}
        style={{ width: `${value}%` }}
      />
    </div>
  );
}

export function OverviewPage() {
  const {
    adminAccounts,
    operatorAccounts,
    carts,
    reservations,
    movements,
    campusSettings,
  } = useCampusData();
  const storedAdminName = typeof window !== "undefined"
    ? window.localStorage.getItem("controle-carrinhos-admin-name")
    : null;
  const storedOperatorName = typeof window !== "undefined"
    ? window.localStorage.getItem("controle-carrinhos-operator-name")
    : null;
  const authenticatedSession = getAuthenticatedSession();
  const configuredAdminName = campusSettings.coordinatorName?.trim();
  const storedAdminDisplayName =
    adminAccounts.find((account) => account.name === storedAdminName)?.name ??
    storedAdminName;
  const storedOperatorDisplayName =
    operatorAccounts.find((account) => account.name === storedOperatorName)?.name ??
    storedOperatorName;
  const userName = authenticatedSession?.role === "operator"
    ? authenticatedSession.name || storedOperatorDisplayName || "TI"
    : configuredAdminName ||
      (authenticatedSession?.role === "admin" ? authenticatedSession.name : null) ||
      storedAdminDisplayName ||
      storedOperatorDisplayName ||
      "Administrador";
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefresh, setLastRefresh] = useState("06:55");
  const [loading, setLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const movementByReservationId = useMemo(
    () => new Map(movements.map((movement) => [movement.reservationId, movement])),
    [movements],
  );
  const liveCartAvailability = useMemo(() => {
    const today = todayISO();
    const time = currentTime.toTimeString().slice(0, 5);
    return carts.reduce(
      (summary, cart) => {
        const unavailableUnits = cart.unavailable
          ? cart.total
          : cart.unavailableUnits.length + cart.reservedUnits.length;
        const reservedUnits = reservations
          .filter((reservation) =>
            reservation.date === today &&
            reservation.cart === cart.name &&
            !isReservationCompleted(
              reservation,
              movementByReservationId.get(reservation.id),
            ) &&
            reservation.start <= time &&
            time < reservation.end,
          )
          .reduce((total, reservation) => total + reservation.quantity, 0);
        const available = Math.max(0, cart.total - unavailableUnits - reservedUnits);
        summary.total += cart.total;
        summary.available += available;
        summary.inUse += reservedUnits;
        summary.unavailable += unavailableUnits;
        return summary;
      },
      { total: 0, available: 0, inUse: 0, unavailable: 0 },
    );
  }, [carts, reservations, movementByReservationId, currentTime]);
  const overviewConflicts = useMemo(
    () => reservationConflictDetails(reservations),
    [reservations],
  );
  const todayReservations = useMemo(
    () => reservations
      .filter((reservation) => reservation.date === todayISO())
      .sort((a, b) => a.start.localeCompare(b.start)),
    [reservations],
  );
  const completedTodayCount = todayReservations.filter((reservation) =>
    isReservationCompleted(
      reservation,
      movementByReservationId.get(reservation.id),
    ),
  ).length;
  const pendingTodayCount = todayReservations.length - completedTodayCount;
  const nextOverviewConflict = overviewConflicts[0];
  const refresh = () => {
    setRefreshing(true);
    setLoading(true);
    window.setTimeout(() => {
      setRefreshing(false);
      setLoading(false);
      setLastRefresh(
        new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
    }, 650);
  };
  if (loading)
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Quarta-feira, 19 de março"
          title={`Bom dia, ${userName}.`}
          description={
            campusSettings.campusName
              ? `Preparando o pulso operacional do ${campusSettings.campusName}.`
              : ""
          }
        />
        <SectionCard>
          <div className="p-6">
            <div className="skeleton h-5 w-52 rounded" />
            <div className="mt-5 grid gap-4 sm:grid-cols-3">
              <div className="skeleton h-28 rounded-2xl" />
              <div className="skeleton h-28 rounded-2xl" />
              <div className="skeleton h-28 rounded-2xl" />
            </div>
          </div>
        </SectionCard>
      </div>
    );
  return (
    <div className="animate-rise space-y-7">
      <PageHeader
        eyebrow="Quarta-feira, 19 de março · turno da manhã"
        title={`Bom dia, ${userName}.`}
        description="O essencial para colocar a primeira aula em movimento, sem surpresas."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden text-[11px] text-[hsl(var(--muted-foreground))] sm:inline">
              Atualizado às {lastRefresh}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={refresh}
              data-testid="button-refresh-overview"
            >
              <RefreshCcw
                size={14}
                className={refreshing ? "animate-spin" : ""}
              />{" "}
              Atualizar
            </Button>
            <Link
              href="/reservas?hoje=1"
              className="inline-flex h-8 items-center gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 text-xs font-semibold transition hover:border-[hsl(var(--primary)/.4)]"
              data-testid="link-today-reservation"
            >
              <CalendarDays size={14} /> Reserva de hoje
            </Link>
            <Link
              href="/reservas"
              className="inline-flex h-8 items-center gap-2 rounded-lg bg-[hsl(var(--primary))] px-3 text-xs font-semibold text-[hsl(var(--primary-foreground))] transition hover:brightness-105"
              data-testid="link-new-reservation"
            >
              <Plus size={14} /> Nova reserva
            </Link>
          </div>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Reservas hoje"
          value={String(todayReservations.length)}
          detail={`${completedTodayCount} ${
            completedTodayCount === 1 ? "concluída" : "concluídas"
          } · ${pendingTodayCount} ${
            pendingTodayCount === 1 ? "pendente" : "pendentes"
          }`}
          icon={CalendarDays}
          tone="teal"
          href="/reservas?hoje=1"
        />
        <Metric
          label="Chromebooks prontos"
          value={`${liveCartAvailability.available} / ${liveCartAvailability.total}`}
          detail={`${carts.length} carrinhos cadastrados`}
          icon={Laptop}
          tone="gold"
          href="/carrinhos"
        />
        <Metric
          label="Wi-Fi saudável"
          value="0 / 0"
          detail="Nenhum ponto cadastrado"
          icon={SignalHigh}
          tone="green"
          href="/wifi"
        />
        <Metric
          label="Conflitos"
          value={String(overviewConflicts.length)}
          detail={nextOverviewConflict
            ? `Requer decisão até ${nextOverviewConflict.reservation.start}`
            : "Nenhuma sobreposição de carrinhos"}
          icon={AlertTriangle}
          tone="red"
          href="/reservas?conflitos=1"
        />
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-[1.45fr_.85fr]">
        <SectionCard
          title="Pulso do dia"
          eyebrow="Acompanhamento em tempo real"
          defaultExpanded
          action={
            <Link
              href="/reservas"
              className="inline-flex items-center gap-1 text-xs font-bold text-[hsl(var(--primary))] hover:underline"
              data-testid="link-view-all-reservations"
            >
              Ver agenda <ArrowUpRight size={14} />
            </Link>
          }
        >
          <div className="divide-y divide-[hsl(var(--border))]">
            {todayReservations.map((reservation, index) => {
              const hasConflict = overviewConflicts.some(
                (conflict) => conflict.reservation.id === reservation.id,
              );
              const movement = movementByReservationId.get(reservation.id);
              const movementStatus = isReservationCompleted(reservation, movement)
                ? "Concluído"
                : movement?.status ?? reservation.status;
              return (
              <Link
                key={reservation.id}
                href={
                  hasConflict
                    ? "/reservas?conflitos=1"
                    : `/reservas?hoje=1`
                }
                className={cx(
                  "flex items-center gap-4 px-5 py-4 transition-colors hover:bg-[hsl(var(--muted)/.45)] sm:px-6",
                  hasConflict && "bg-[hsl(var(--accent)/.07)]",
                )}
                data-testid={`row-timeline-${reservation.start.replace(":", "")}`}
              >
                <div className="w-12 shrink-0">
                  <p className="font-data text-sm font-semibold">{reservation.start}</p>
                  <span
                    className={cx(
                      "mt-1 block h-1.5 w-1.5 rounded-full",
                      hasConflict ? "bg-[hsl(var(--destructive))]" : "bg-[hsl(var(--primary))]",
                    )}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{reservation.className} · {reservation.subject}</p>
                  <p className="mt-0.5 truncate text-xs text-[hsl(var(--muted-foreground))]">
                    {reservation.teacher} · {reservation.room}
                  </p>
                </div>
                <div className="hidden text-right sm:block">
                  <p className="text-xs font-semibold">{reservation.cart}</p>
                  <p className="mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                    {hasConflict
                      ? "Conflito"
                      : movementStatus}
                  </p>
                </div>
                <ChevronRight
                  size={16}
                  className="text-[hsl(var(--muted-foreground))]"
                />
              </Link>
              );
            })}
            {!todayReservations.length && (
              <div className="p-8 text-center text-sm text-[hsl(var(--muted-foreground))]">
                Nenhum agendamento para hoje.
              </div>
            )}
          </div>
        </SectionCard>
        <SectionCard
          title="Pronto para a aula?"
          eyebrow="Checklist de abertura"
          defaultExpanded
        >
          <div className="space-y-5 p-5 sm:p-6">
            <Link href="/carrinhos" className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">
            <div className="flex items-center gap-3 transition-colors hover:text-[hsl(var(--primary))]">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-[hsl(var(--primary)/.12)] text-[hsl(var(--primary))]">
                <Check size={18} />
              </span>
              <div className="flex-1">
                <p className="text-sm font-semibold">Carrinhos conferidos</p>
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  {liveCartAvailability.available} de {liveCartAvailability.total} Chromebooks disponíveis agora
                </p>
              </div>
              <span className="font-data text-xs font-bold text-[hsl(var(--primary))]">
                {liveCartAvailability.total > 0
                  ? `${Math.round((liveCartAvailability.available / liveCartAvailability.total) * 100)}%`
                  : "0%"}
              </span>
            </div>
            <ProgressBar value={liveCartAvailability.total > 0 ? (liveCartAvailability.available / liveCartAvailability.total) * 100 : 0} />
            </Link>
            <div className="grid grid-cols-3 gap-2 text-[11px] text-[hsl(var(--muted-foreground))]">
              <span><strong className="text-[hsl(var(--foreground))]">{liveCartAvailability.available}</strong> disponíveis</span>
              <span><strong className="text-[hsl(var(--foreground))]">{liveCartAvailability.inUse}</strong> em agenda</span>
              <span><strong className="text-[hsl(var(--foreground))]">{liveCartAvailability.unavailable}</strong> indisponíveis</span>
            </div>
            <Link
              href="/wifi"
              className="flex items-center justify-between rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-xs font-semibold transition hover:border-[hsl(var(--primary)/.4)]"
              data-testid="link-check-wifi"
            >
              <span>Ver pontos que precisam de atenção</span>
              <ArrowUpRight size={15} className="text-[hsl(var(--primary))]" />
            </Link>
          </div>
        </SectionCard>
      </div>
      <SectionCard
        title="Últimas movimentações"
        eyebrow="Registro da operação"
        defaultExpanded
        action={
          <Link
            href="/historico"
            className="text-xs font-bold text-[hsl(var(--primary))] hover:underline"
            data-testid="link-view-history"
          >
            Abrir histórico
          </Link>
        }
      >
        <div className="p-8 text-center text-sm text-[hsl(var(--muted-foreground))]">
          Nenhuma movimentação registrada.
        </div>
      </SectionCard>
    </div>
  );
}

export function ReservationModal({
  reservation,
  initialDate: initialDateValue,
  initialKind,
  mode = "admin",
  onClose,
  onSave,
  teacher,
  reserveAvailable,
}: {
  reservation?: Reservation;
  initialDate?: string;
  initialKind?: ReservationKind;
  mode?: "admin" | "user" | "operator";
  onClose: () => void;
  onSave: (value: Omit<Reservation, "id" | "status">) => boolean | string | Promise<boolean | string>;
  teacher: { name: string; segment: Segment; subject: string; className?: string };
  reserveAvailable: number;
  teacherReserved: number;
}) {
  const { classEntries, segmentOptions, roomForClass, classesForRoom, roomOptionsForSegment } =
    useRoomDirectory();
  const { carts, reservations, wifiRooms, wifiPoints, movementSettings, campusSettings, cartSchedules } = useCampusData();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [teacherAccounts, setTeacherAccounts] = useState<TeacherAccessAccount[]>([]);
  const [teacherAccountsLoading, setTeacherAccountsLoading] = useState(mode === "admin");
  const [teacherAccountsError, setTeacherAccountsError] = useState("");
  const [selectedTeacherAccountId, setSelectedTeacherAccountId] = useState(
    mode === "admin" ? reservation?.teacherAccountId ?? "" : "",
  );
  const scheduleFor = (cart: string, period: "Manhã" | "Tarde", date?: string) => {
    const schedule = cartSchedules[cart];
    if (!schedule) return [];
    return date ? getCartScheduleForDate(schedule, date, period) : schedule[period] ?? [];
  };
  const initialPeriod = reservation?.period ?? ("Manhã" as Period);
  const initialSegment = reservation?.segment ?? teacher.segment;
  const initialClassName = reservation?.className ??
    (initialSegment === "Contraturno"
      ? "Contraturno"
      : (initialSegment === "Educação Infantil" || initialSegment === "Fundamental 1")
        ? teacher.className ?? ""
        : "");
  const initialRoom = reservation?.room ??
    (initialClassName ? roomForClass(initialClassName, initialPeriod, initialSegment) : "");
  const initialCart = reservation?.cart ?? "Carrinho A";
  const selectedInitialDate = reservation?.date ?? initialDateValue ?? todayISO();
  const initialSlots = scheduleFor(initialCart, initialPeriod, selectedInitialDate);
  const initialSlot =
    initialSlots.find((slot) => slot.start === reservation?.start) ??
    initialSlots[0];
  const initialKindValue = reservation?.kind ?? initialKind ?? "Aula";
  const initialStart = reservation?.start ??
    (initialKindValue === "Reserva" ? currentBrazilTime() : initialSlot?.start ?? "07:00");
  const [form, setForm] = useState({
    teacher: reservation?.teacher ?? (mode === "admin" ? "" : teacher.name),
    segment: initialSegment,
    subject: reservation?.subject ?? teacher.subject,
    kind: initialKindValue,
    className: initialClassName,
    room: initialRoom,
    period: initialPeriod,
    date: selectedInitialDate,
    start: initialStart,
    end: reservation?.end ??
      (initialKindValue === "Reserva"
        ? addMinutesToTime(initialStart, 30)
        : initialSlot?.end ?? "07:45"),
    cart: initialCart,
    quantity: String(reservation?.quantity ?? 1),
    reservedChromebooks: reservation?.reservedChromebooks?.join(", ") ?? "",
  });
  useEffect(() => {
    if (mode !== "admin") return;
    let active = true;
    void loadTeacherAccounts()
      .then((accounts) => {
        if (active) setTeacherAccounts(sortTeacherAccounts(accounts));
      })
      .catch((loadError: unknown) => {
        if (active) {
          setTeacherAccountsError(
            loadError instanceof Error
              ? loadError.message
              : "Não foi possível carregar os professores cadastrados.",
          );
        }
      })
      .finally(() => {
        if (active) setTeacherAccountsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode]);
  useEffect(() => {
    if (mode !== "admin" || !reservation || selectedTeacherAccountId) return;
    const matches = teacherAccounts.filter(
      (account) =>
        normalizeTeacherName(account.name) ===
        normalizeTeacherName(reservation.teacher),
    );
    if (matches.length === 1) setSelectedTeacherAccountId(matches[0].id);
  }, [mode, reservation, selectedTeacherAccountId, teacherAccounts]);
  const selectedTeacherAccount = teacherAccounts.find(
    (account) => account.id === selectedTeacherAccountId,
  );
  const reserveReservationsForDate = reservations.filter(
    (item) =>
      item.kind === "Reserva" &&
      item.date === form.date &&
      item.id !== reservation?.id,
  );
  const selectedTeacherReserved = mode === "admin" && selectedTeacherAccount
    ? reserveReservationsForDate
        .filter((item) =>
          item.teacherAccountId === selectedTeacherAccount.id ||
          (!item.teacherAccountId &&
            normalizeTeacherName(item.teacher) ===
              normalizeTeacherName(selectedTeacherAccount.name)),
        )
        .reduce((total, item) => total + item.quantity, 0)
    : reserveReservationsForDate
        .filter(
          (item) =>
            normalizeTeacherName(item.teacher) ===
            normalizeTeacherName(teacher.name),
        )
        .reduce((total, item) => total + item.quantity, 0);
  const eligibleEntries = classEntries.filter(
    (item) => item.segment === form.segment,
  );
  const eligibleRooms = roomOptionsForSegment(form.segment);
  const update = (key: keyof typeof form, value: string) =>
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (key === "kind" && value === "Reserva") {
        next.cart = "Reservas";
        next.className = "";
        next.room = "";
        next.start = currentBrazilTime();
        next.end = addMinutesToTime(next.start, 30);
      }
      if (key === "kind" && value === "Aula" && next.cart === "Reservas")
        next.cart = "Carrinho A";
      if (key === "segment") {
        const segment = value as Segment;
        const rooms = roomOptionsForSegment(segment);
        next.room = rooms.length === 1 ? rooms[0] : "";
        next.className = segment === "Contraturno"
          ? classEntries.some((entry) => entry.segment === segment && entry.className === "Contraturno")
            ? "Contraturno"
            : ""
          : segment === "Educação Infantil" || segment === "Fundamental 1"
            ? next.room
            : "";
      }
      if (key === "className") {
        const roomsForPeriod = classEntries
          .filter((entry) => entry.segment === next.segment && entry.period === next.period)
          .map((entry) => entry.room);
        next.room = next.segment === "Contraturno"
          ? roomsForPeriod.includes(next.room) ? next.room : ""
          : roomForClass(value, next.period, next.segment);
      }
      if (key === "room") {
        const matchingClasses = classesForRoom(value, next.period, next.segment);
        if (matchingClasses.length === 1) next.className = matchingClasses[0];
      }
      if (key === "period") {
        const period = value as Period;
        const matchingRoom = roomForClass(next.className, period, next.segment);
        if (matchingRoom) {
          next.room = matchingRoom;
        } else {
          const currentClassRooms = classEntries
            .filter((entry) =>
              entry.period === period &&
              entry.segment === next.segment &&
              normalizeTeacherName(entry.className) === normalizeTeacherName(next.className),
            )
            .map((entry) => entry.room);
          if (!currentClassRooms.includes(next.room)) next.room = "";
        }
        const matchingClasses = classesForRoom(next.room, period, next.segment);
        if (matchingClasses.length === 1) next.className = matchingClasses[0];
      }
      if (key === "start" && next.kind === "Aula") {
        const slot = scheduleFor(next.cart, next.period, next.date).find(
          (item) => item.start === value,
        );
        if (slot) next.end = slot.end;
      }
      if (key === "start" && next.kind === "Reserva") {
        next.end = addMinutesToTime(value, 30);
      }
      if (
        (key === "cart" || key === "period" || key === "kind" || key === "date") &&
        next.kind === "Aula"
      ) {
        const slots = scheduleFor(next.cart, next.period, next.date);
        const slot =
          slots.find((item) => item.start === next.start) ?? slots[0];
        if (slot) {
          next.start = slot.start;
          next.end = slot.end;
        }
      }
      return next;
    });
  const matchedRoom = form.segment === "Contraturno"
    ? ""
    : roomForClass(form.className, form.period, form.segment);
  const roomClasses = classesForRoom(form.room, form.period, form.segment);
  const selectedRoomWifi = findWifiRoom(wifiRooms, form.room);
  const mobileWifiPoints = wifiPoints.filter((point) => point.type === "Antena volante");
  const isSameDayClassBooking =
    mode === "user" && form.kind === "Aula" && form.date === todayISO();
  const sameDayBlocked = isSameDayClassBooking &&
    !isSameDayReservationAllowed(
      form.date,
      form.start,
      form.end,
      {
        sameDayBookingEnabled: campusSettings.sameDayBookingEnabled ?? false,
        sameDayBookingWindows: campusSettings.sameDayBookingWindows ?? [],
      },
    );
  const sameDayWindowsLabel = reservationSameDayWindowLabel(
    campusSettings.sameDayBookingWindows ?? defaultCampusSettings.sameDayBookingWindows,
  );
  const freezeHours = campusSettings.reservationFreezeHours ??
    defaultCampusSettings.reservationFreezeHours;
  const freezeEnabled = campusSettings.reservationFreezeEnabled ??
    defaultCampusSettings.reservationFreezeEnabled;
  const changeWindowBlocked =
    mode === "user" &&
    reservation !== undefined &&
    !canCancelReservation(
      reservation,
      reservation.kind === "Aula" ? campusSettings : defaultCampusSettings,
    );
  const isReserve = form.kind === "Reserva";
  const weekendBlocked = !isWeekdayISO(form.date);
  const reserveCapacity = carts.some((cart) => Array.isArray(cart.reservedUnits))
    ? carts.reduce(
        (total, cart) =>
          total +
          (cart.reservedUnits ?? []).filter(
            (unit) =>
              !cart.unavailable &&
              !(cart.unavailableUnits ?? []).includes(unit) &&
              !(cart.deletedUnits ?? []).includes(unit) &&
              !cart.reserveAssignments?.[unit],
          ).length,
        0,
      )
    : reserveAvailable +
      reservations
        .filter((item) => item.kind === "Reserva" && item.date === todayISO())
        .reduce((total, item) => total + item.quantity, 0);
  const reserveAvailableForDate = Math.max(
    0,
    reserveCapacity -
      reserveReservationsForDate.reduce((total, item) => total + item.quantity, 0),
  );
  const availableSchedule = isReserve
    ? []
    : scheduleFor(form.cart, form.period, form.date).filter(
        (slot) =>
          !isCartTransitionConflict({
            cart: form.cart,
            start: slot.start,
            kind: form.kind,
          }, movementSettings.allowCartATransitionScheduling),
      );
  const selectedScheduleSlot = availableSchedule.find(
    (slot) => slot.start === form.start && slot.end === form.end,
  );
  const maxForTeacher = Math.max(
    0,
    campusSettings.reservationLimit - selectedTeacherReserved,
  );
  const selectTeacher = (accountId: string) => {
    setSelectedTeacherAccountId(accountId);
    setError("");
    const account = teacherAccounts.find((item) => item.id === accountId);
    if (!account) {
      setForm((current) => ({ ...current, teacher: "" }));
      return;
    }
    setForm((current) => {
      const className = account.className;
      return {
        ...current,
        teacher: account.name,
        segment: account.segment,
        subject: account.subject,
        className,
        room: className
          ? roomForClass(className, current.period, account.segment)
          : "",
      };
    });
  };

  return (
    <Modal
      title={reservation ? "Editar reserva" : mode === "user" && isReserve ? "Chromebooks de reserva" : mode === "user" ? "Reserva rápida" : "Nova reserva"}
      onClose={onClose}
    >
      <form
        className="space-y-5 p-5 sm:p-6"
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          if (mode === "admin" && !selectedTeacherAccount) {
            setError("Selecione um professor com cadastro ativo.");
            return;
          }
          if (mode === "user" && form.date < todayISO()) {
            setError("Não é possível agendar em uma data que já passou.");
            return;
          }
          const quantity = Math.max(1, Number(form.quantity) || 1);
          if (isReserve && !campusSettings.reservationsEnabled) {
            setError("As reservas de Chromebooks estão desativadas pelo administrador.");
            return;
          }
          if (isReserve && form.start >= form.end) {
            setError(
              "O horário de devolução deve ser posterior ao início e ocorrer no mesmo dia.",
            );
            return;
          }
          if (isReserve && quantity > maxForTeacher) {
            setError(
              `Você pode reservar no máximo ${maxForTeacher} Chromebook(s).`,
            );
            return;
          }
          if (
            isReserve &&
            quantity > reserveAvailableForDate
          ) {
            setError(
              "Não há Chromebooks suficientes disponíveis para esta data.",
            );
            return;
          }
          if (weekendBlocked) {
            setError(
              isReserve
                ? "As solicitações de Chromebook Reserva só podem ser feitas em dias úteis."
                : "As aulas só podem ser agendadas em dias úteis.",
            );
            return;
          }
          if (!isReserve && !selectedScheduleSlot) {
            setError(
              "O horário escolhido não faz parte do cronograma deste carrinho.",
            );
            return;
          }
          const reservationData = {
            ...form,
            ...(mode === "admin" && selectedTeacherAccount
              ? { teacherAccountId: selectedTeacherAccount.id }
              : {}),
            quantity,
            reservedChromebooks: form.reservedChromebooks.split(",").map((item) => item.trim()).filter(Boolean).slice(0, quantity),
            segment: form.segment,
            subject: form.subject,
            kind: form.kind,
            className: isReserve
              ? "Chromebooks de reserva"
              : form.className || form.room,
            room: isReserve ? "Reserva" : form.room,
            cart: isReserve ? "Reservas" : form.cart,
          };
          if (!isReserve && isCartTransitionConflict(reservationData, movementSettings.allowCartATransitionScheduling)) {
            setError("O horário de transição entre turnos (11:50–12:45 ou 12:00–12:45) está indisponível para todos os carrinhos.");
            return;
          }
          if (!isReserve && reservations.some(
            (item) => item.id !== reservation?.id && reservationsOverlap(item, reservationData),
          )) {
            setError("Este carrinho já está reservado nesse horário. Escolha outro horário ou carrinho.");
            return;
          }
          if (!sameDayBlocked && !changeWindowBlocked) {
            setSaving(true);
            try {
              const result = await onSave(reservationData);
              if (result !== true) {
                setError(
                  typeof result === "string"
                    ? result
                    : "Este carrinho acabou de ser reservado nesse horário. Escolha outro horário ou carrinho.",
                );
              }
            } finally {
              setSaving(false);
            }
          }
        }}
        data-testid="form-reservation"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Professor(a)"
            hint={mode === "admin"
              ? "Selecione um professor com cadastro ativo; os dados do perfil serão preenchidos."
              : "Preenchido automaticamente pelo seu cadastro."}
          >
            {mode === "admin" ? (
              <select
                required
                value={selectedTeacherAccountId}
                disabled={teacherAccountsLoading || Boolean(teacherAccountsError) || teacherAccounts.length === 0}
                onChange={(event) => selectTeacher(event.target.value)}
                className={inputClass}
                data-testid="select-reservation-teacher"
              >
                <option value="">
                  {teacherAccountsLoading
                    ? "Carregando professores..."
                    : teacherAccounts.length
                      ? "Selecione um professor"
                      : "Nenhum professor cadastrado"}
                </option>
                {teacherAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                required
                readOnly
                value={form.teacher}
                className={`${inputClass} bg-[hsl(var(--muted))]`}
                data-testid="input-reservation-teacher"
              />
            )}
          </Field>
          {mode === "admin" && teacherAccountsError && (
            <p role="alert" className="sm:col-span-2 rounded-lg bg-[hsl(var(--destructive)/.1)] p-3 text-xs font-semibold text-[hsl(var(--destructive))]">
              {teacherAccountsError}
            </p>
          )}
          {mode !== "user" && (
            <Field label="Tipo de solicitação">
              <select
                value={form.kind}
                onChange={(event) => update("kind", event.target.value)}
                className={inputClass}
                data-testid="select-reservation-kind"
              >
                <option value="Aula">Reserva para aula</option>
                <option value="Reserva">Chromebooks de reserva</option>
              </select>
            </Field>
          )}
          {!isReserve && (
            <Field label="Seguimento">
              <select
                value={form.segment}
                onChange={(event) => update("segment", event.target.value)}
                className={inputClass}
                data-testid="select-reservation-segment"
              >
                {segmentOptions.map((segment) => (
                  <option key={segment} value={segment}>
                    {segment}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {!isReserve && (
            <Field
              label="Matéria"
              hint="Obrigatória para Fundamental 2 e Ensino Médio."
            >
              <input
                required={
                  form.segment === "Fundamental 2" ||
                  form.segment === "Ensino Médio"
                }
                value={form.subject}
                onChange={(event) => update("subject", event.target.value)}
                className={inputClass}
                placeholder="Ex.: Ciências"
                data-testid="input-reservation-subject"
              />
            </Field>
          )}
          {!isReserve && (
            <Field
              label="Turma e disciplina"
              hint={
                form.segment === "Contraturno"
                  ? "Escolha uma sala cadastrada no segmento Contraturno."
                  : form.segment === "Educação Infantil" ||
                form.segment === "Fundamental 1"
                  ? "Este seguimento usa a sala cadastrada pelo administrador."
                  : "Escolha uma turma do seu seguimento para preencher a sala."
              }
            >
              <input
                list="reservation-classes"
                required
                value={form.className}
                onChange={(event) => update("className", event.target.value)}
                className={inputClass}
                placeholder="Ex.: 7º ano A · Matemática"
                data-testid="input-reservation-class"
              />
              <datalist id="reservation-classes">
                {eligibleEntries.map((item) => (
                  <option
                    key={`${item.period}-${item.room}-${item.className}`}
                    value={item.className}
                  >
                    {item.room} · {item.period}
                  </option>
                ))}
              </datalist>
            </Field>
          )}
          {!isReserve && (
            <Field label="Período">
              <select
                value={form.period}
                onChange={(event) => update("period", event.target.value)}
                className={inputClass}
                data-testid="select-reservation-period"
              >
                <option value="Manhã">Manhã</option>
                <option value="Tarde">Tarde</option>
              </select>
            </Field>
          )}
          <Field label="Data">
            <input
              required
              type="date"
              value={form.date}
              min={mode === "user" ? todayISO() : undefined}
              onChange={(event) => update("date", event.target.value)}
              className={inputClass}
              data-testid="input-reservation-date"
            />
          </Field>
          {!isReserve && (
            <Field
              label="Sala"
              hint={
                matchedRoom
                  ? "Sala preenchida automaticamente."
                  : roomClasses.length > 1
                    ? `${roomClasses.length} turmas cadastradas nesta sala.`
                    : "Salas filtradas pelo seguimento do professor."
              }
            >
              <input
                required
                list="reservation-rooms"
                value={form.room}
                readOnly={Boolean(matchedRoom) || eligibleRooms.length === 1}
                onChange={(event) => update("room", event.target.value)}
                className={cx(
                  inputClass,
                  (matchedRoom || eligibleRooms.length === 1) &&
                    "bg-[hsl(var(--muted))]",
                )}
                placeholder="Ex.: Sala 14"
                data-testid="input-reservation-room"
              />
              <datalist id="reservation-rooms">
                {eligibleRooms.map((room) => (
                  <option key={room} value={room} />
                ))}
              </datalist>
            </Field>
          )}
          {!isReserve && selectedRoomWifi && !selectedRoomWifi.hasWifi && (
            <div
              className="sm:col-span-2 flex items-start gap-3 rounded-xl border border-[hsl(var(--accent)/.6)] bg-[hsl(var(--accent)/.12)] p-4 text-xs leading-5 text-[hsl(34_60%_32%)]"
              data-testid="alert-reservation-mobile-antenna"
            >
              <WifiOff size={17} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">
                  Esta sala não tem acesso ao Wi‑Fi fixo
                </p>
                <p className="mt-1">
                  Ao agendar o carrinho para {form.room}, será necessário levar
                  a <strong>antena volante</strong>. O ponto será cadastrado
                  pela coordenação na tela Pontos Wi‑Fi.
                </p>
                <p className="mt-1">
                  Antenas cadastradas:{" "}
                  <strong>
                    {mobileWifiPoints.length
                      ? mobileWifiPoints.map((point) => point.point).join(", ")
                      : "nenhuma"}
                  </strong>
                </p>
              </div>
            </div>
          )}
          <Field
            label="Início"
            hint={
              isReserve
                ? "O horário inicial acompanha a hora atual; o fim é sugerido 30 minutos depois. Ajuste o fim se precisar de mais tempo."
                : "Horários conforme o cronograma do carrinho."
            }
          >
            {isReserve ? (
              <input
                required
                type="time"
                value={form.start}
                onChange={(event) => update("start", event.target.value)}
                className={inputClass}
                data-testid="input-reservation-start"
              />
            ) : (
              <select
                required
                value={form.start}
                onChange={(event) => update("start", event.target.value)}
                className={inputClass}
                data-testid="select-reservation-start"
              >
                {availableSchedule.map((slot) => (
                  <option key={slot.start} value={slot.start}>
                    {slot.start}
                    {slot.label ? ` · ${slot.label}` : ""}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label={isReserve ? "Fim / devolução" : "Fim"}
            hint={
              isReserve
                ? "Defina o tempo de uso; a devolução deve ocorrer no mesmo dia."
                : undefined
            }
          >
            {isReserve ? (
              <input
                required
                type="time"
                max="23:59"
                value={form.end}
                onChange={(event) => update("end", event.target.value)}
                className={inputClass}
                data-testid="input-reservation-end"
              />
            ) : (
              <input
                readOnly
                value={form.end}
                className={`${inputClass} bg-[hsl(var(--muted))]`}
                data-testid="input-reservation-end"
              />
            )}
          </Field>
          {isReserve && (
            <div className="rounded-xl border border-[hsl(var(--accent)/.45)] bg-[hsl(var(--accent)/.1)] px-3 py-3 text-xs leading-5 text-[hsl(34_60%_32%)]">
              A reserva é válida para a data escolhida. O equipamento deve ser devolvido até o fim desse dia.
            </div>
          )}
          {isReserve && (
            <Field
              label="Quantidade"
              hint={`Limite por professor: ${campusSettings.reservationLimit}. Disponíveis nesta data: ${reserveAvailableForDate}.`}
            >
              <input
                required
                type="number"
                min={1}
                max={Math.min(campusSettings.reservationLimit, maxForTeacher)}
                value={form.quantity}
                onChange={(event) => update("quantity", event.target.value)}
                className={inputClass}
                data-testid="input-reservation-quantity"
              />
            </Field>
          )}
        </div>
        {(mode === "user" || weekendBlocked) && (
          <div
            className={cx(
              "rounded-xl border px-3 py-3 text-xs leading-5",
              sameDayBlocked || weekendBlocked || changeWindowBlocked
                ? "border-[hsl(var(--destructive)/.35)] bg-[hsl(var(--destructive)/.08)] text-[hsl(var(--destructive))]"
                : isSameDayClassBooking
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-[hsl(var(--accent)/.45)] bg-[hsl(var(--accent)/.1)] text-[hsl(34_60%_32%)]",
            )}
            data-testid="text-reservation-date-rule"
          >
            {sameDayBlocked
              ? !campusSettings.sameDayBookingEnabled
                ? "Não é possível criar ou alterar uma reserva de aula para hoje."
                : sameDayWindowsLabel
                  ? `Este horário está bloqueado para hoje. Faixas liberadas: ${sameDayWindowsLabel}.`
                  : "Não há horários liberados para agendamento ou alteração no mesmo dia."
              : isSameDayClassBooking
                ? "Este horário está disponível para agendamento ou alteração hoje."
              : changeWindowBlocked
                ? `A alteração está bloqueada nas últimas ${freezeHours} hora(s) antes da aula. Procure o TI.`
              : weekendBlocked
                ? isReserve
                  ? "As solicitações de Chromebook Reserva só podem ser feitas em dias úteis."
                  : "Agendamentos só podem ser feitos de segunda a sexta-feira."
                : isReserve
                  ? "Chromebooks de reserva podem ser solicitados em qualquer horário e utilizados pelo período necessário, com devolução no mesmo dia."
                  : freezeEnabled
                    ? `Cancelamentos e alterações de horário ficam bloqueados nas últimas ${freezeHours} hora(s) antes da aula.`
                    : "Cancelamentos e alterações de aulas futuras estão liberados até o início da aula."}
          </div>
        )}
        {!isReserve && (
          <Field label="Carrinho">
            <select
              value={form.cart}
              onChange={(event) => update("cart", event.target.value)}
              className={inputClass}
              data-testid="select-reservation-cart"
            >
              {carts
                .filter(
                  (cart) => !cart.unavailable && cart.status !== "Manutenção",
                )
                .map((cart) => (
                  <option key={cart.id} value={cart.name}>
                    {cart.name} · {cart.available} Chromebooks disponíveis
                  </option>
                ))}
            </select>
          </Field>
        )}
        {error && (
          <p
            className="rounded-lg bg-[hsl(var(--destructive)/.1)] px-3 py-2 text-xs font-semibold text-[hsl(var(--destructive))]"
            data-testid="text-reservation-error"
          >
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-[hsl(var(--border))] pt-4">
          <Button
            variant="ghost"
            onClick={onClose}
            data-testid="button-cancel-reservation"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            disabled={
              sameDayBlocked ||
              changeWindowBlocked ||
              weekendBlocked ||
              saving
            }
            data-testid="button-save-reservation"
          >
            <Check size={15} />{" "}
            {reservation
              ? "Salvar alterações"
              : isReserve
                ? "Solicitar Chromebooks"
                : saving ? "Salvando..." : "Criar reserva"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ReservationsPage({
  mode = "admin",
}: {
  mode?: "admin" | "user" | "operator";
}) {
  const [location] = useLocation();
  const { floorForRoom, segmentOptions } = useRoomDirectory();
  const {
    reservations,
    replaceReservations,
    saveReservation,
    teacher,
    reserveAvailable,
    teacherReserved,
    movements,
    updateMovementStatus,
    reportNotReceived,
    requestMovementAgain,
    deleteReservation,
    carts,
    movementSettings,
    campusSettings,
  } = useCampusData();
  const freezeHours = campusSettings.reservationFreezeHours ??
    defaultCampusSettings.reservationFreezeHours;
  const freezeEnabled = campusSettings.reservationFreezeEnabled ??
    defaultCampusSettings.reservationFreezeEnabled;
  const recommendCart = (data: Omit<Reservation, "id" | "status">) => {
    if (data.kind !== "Aula" || data.cart === "Reservas") return data.cart;
    const floor = floorForRoom(data.room);
    const candidates = ["Carrinho A", "Carrinho B", "Carrinho C"].filter((cart) => {
      const matchingCart = carts.find((item) => item.name === cart);
      return !matchingCart?.unavailable &&
        !isCartTransitionConflict({ cart, start: data.start, kind: data.kind }, movementSettings.allowCartATransitionScheduling);
    });
    const available = candidates.filter((cart) =>
      !reservations.some((item) =>
        item.id !== modal.reservation?.id &&
        item.date === data.date &&
        item.cart === cart &&
        item.start < data.end &&
        data.start < item.end,
      ),
    );
    // Keep the requested cart when every candidate is occupied so the save
    // layer can reject the request instead of creating a duplicate booking.
    if (available.length === 0) return data.cart;
    const pool = available;
    const floorHistory = reservations.filter((item) =>
      item.date === data.date &&
      item.kind === "Aula" &&
      floorForRoom(item.room) === floor &&
      pool.includes(item.cart),
    );
    return [...pool].sort((first, second) => {
      const firstLast = floorHistory.filter((item) => item.cart === first).sort((a, b) => b.start.localeCompare(a.start))[0];
      const secondLast = floorHistory.filter((item) => item.cart === second).sort((a, b) => b.start.localeCompare(a.start))[0];
      if (firstLast && !secondLast) return -1;
      if (secondLast && !firstLast) return 1;
      return first === data.cart ? -1 : second === data.cart ? 1 : first.localeCompare(second);
    })[0] ?? data.cart;
  };
  const [query, setQuery] = useState("");
  const [dateFilter, setDateFilter] = useState(() =>
    mode === "user" ? "Todos" : "Hoje",
  );
  const [conflictOnly, setConflictOnly] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).has("conflitos"),
  );
  const [calendarDate, setCalendarDate] = useState<string | null>(null);
  const [segmentFilter, setSegmentFilter] = useState("Todos");
  const [kindFilter, setKindFilter] = useState("Todos");
  const [expandedReservationId, setExpandedReservationId] = useState<number | null>(null);
  const [modal, setModal] = useState<{
    open: boolean;
    reservation?: Reservation;
    initialKind?: ReservationKind;
  }>({ open: false });
  useEffect(() => {
    const params = new URLSearchParams(
      typeof window !== "undefined" ? window.location.search : "",
    );
    if (mode !== "operator" && params.get("nova") === "1") {
      const requestedDate = params.get("data");
      if (requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
        setCalendarDate(requestedDate);
        setDateFilter("Calendário");
      }
      setModal({
        open: true,
        reservation: undefined,
        initialKind: mode === "user" && params.get("chromebooks") === "1"
          ? "Reserva"
          : "Aula",
      });
      if (location.startsWith("/usuario/reservas")) {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete("nova");
        nextUrl.searchParams.delete("chromebooks");
        window.history.replaceState({}, "", nextUrl);
      }
    }
  }, [location]);
  const conflictDetails = useMemo(
    () => reservationConflictDetails(reservations),
    [reservations],
  );
  const conflictIds = useMemo(
    () =>
      new Set(
        conflictDetails.flatMap(({ reservation, other }) => [
          reservation.id,
          other.id,
        ]),
      ),
    [conflictDetails],
  );
  const visibleReservations = useMemo(
    () =>
      mode === "user"
        ? reservations.filter((item) => item.teacher === teacher.name)
        : reservations,
    [mode, reservations, teacher.name],
  );
  const filtered = useMemo(
    () =>
      visibleReservations.filter((item) => {
        const matchesQuery =
          `${item.teacher} ${item.className} ${item.room} ${item.cart}`
            .toLowerCase()
            .includes(query.toLowerCase());
        const matchesDate =
          dateFilter === "Todos" ||
          (dateFilter === "Hoje" && item.date === todayISO()) ||
          (dateFilter === "Agendamento futuro" && item.date > todayISO()) ||
          (dateFilter === "Calendário" && item.date === calendarDate);
        const matchesSegment =
          segmentFilter === "Todos" || item.segment === segmentFilter;
        const matchesKind = kindFilter === "Todos" || item.kind === kindFilter;
        const matchesConflict = !conflictOnly || conflictIds.has(item.id);
        return (
          matchesQuery &&
          matchesDate &&
          matchesSegment &&
          matchesKind &&
          matchesConflict
        );
      }),
    [
      visibleReservations,
      query,
      dateFilter,
      calendarDate,
      segmentFilter,
      kindFilter,
      conflictOnly,
      conflictIds,
    ],
  );
  const groupedReservations = useMemo(
    () =>
      filtered.reduce<Record<string, Reservation[]>>((groups, item) => {
        (groups[item.date] ??= []).push(item);
        return groups;
      }, {}),
    [filtered],
  );
  const nextConflict = conflictDetails[0];
  const bookedDates = visibleReservations.map((item) => isoToDate(item.date));
  const calendarSelectedDate = calendarDate
    ? isoToDate(calendarDate)
    : undefined;
  const selectedFridayMessage = calendarDate && isFridayISO(calendarDate)
    ? fridaySabbathMessage(calendarDate)
    : null;
  const selectCalendarDate = (date?: Date) => {
    if (!date) return;
    setCalendarDate(dateToISO(date));
    setDateFilter("Calendário");
  };
  const handleSaveReservation = async (data: Omit<Reservation, "id" | "status">) => {
    const sharedData = { ...data, cart: recommendCart(data) };
    const previousReservation = modal.reservation;
    const localId = previousReservation?.id
      ?? Math.max(...reservations.map((reservation) => reservation.id), 0) + 1;
    if (!saveReservation(sharedData, previousReservation?.id)) return false;
    try {
      const savedId = await saveSharedReservation(sharedData, previousReservation?.id);
      if (savedId !== localId) {
        replaceReservations((current) =>
          current.map((reservation) =>
            reservation.id === localId ? { ...reservation, id: savedId } : reservation,
          ),
        );
      }
      setModal({ open: false });
      return true;
    } catch (error) {
      replaceReservations((current) => {
        const withoutAttempt = current.filter((reservation) => reservation.id !== localId);
        if (!previousReservation) return withoutAttempt;
        const previousIndex = withoutAttempt.findIndex(
          (reservation) => reservation.id === previousReservation.id,
        );
        if (previousIndex < 0) return [previousReservation, ...withoutAttempt];
        return withoutAttempt.map((reservation) =>
          reservation.id === previousReservation.id ? previousReservation : reservation,
        );
      });
      return error instanceof Error
        ? `Não foi possível salvar na agenda compartilhada: ${error.message}`
        : "Não foi possível salvar na agenda compartilhada.";
    }
  };
  const handleDeleteReservation = async (id: number) => {
    try {
      await deleteSharedReservation(id);
      deleteReservation(id);
    } catch (error) {
      window.alert(
        error instanceof Error
          ? `Não foi possível cancelar na agenda compartilhada: ${error.message}`
          : "Não foi possível cancelar na agenda compartilhada.",
      );
    }
  };
  return (
    <div className="animate-rise space-y-4">
      <PageHeader
        eyebrow={mode === "user" ? "Área do professor" : mode === "operator" ? "Área do TI" : "Agenda compartilhada"}
        title="Reservas"
        description={
          mode === "user"
            ? "Escolha um dia no calendário para consultar ou criar uma reserva."
            : mode === "operator"
              ? "Consulte os agendamentos para organizar a movimentação dos carrinhos."
            : "Consulte a agenda por dia e distribua os carrinhos sem conflitos."
        }
        action={
          mode !== "operator" && <Button
              onClick={() => setModal({ open: true, reservation: undefined })}
              data-testid="button-new-reservation"
            >
              <Plus size={16} /> {mode === "user" ? "Reserva rápida" : "Nova reserva"}
            </Button>
        }
      />
      {selectedFridayMessage && (
        <div className="flex items-start gap-3 rounded-2xl border border-[hsl(var(--accent)/.5)] bg-[hsl(var(--accent)/.14)] p-4 text-sm">
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-[hsl(34_60%_32%)]" />
          <div>
            <p className="font-semibold text-[hsl(34_60%_28%)]">Preparação para o Sábado do Senhor</p>
            <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">{selectedFridayMessage}</p>
          </div>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Metric
          label={mode === "user" ? "Minhas reservas" : "Hoje"}
          value={
            mode === "user"
              ? String(
                  reservations.filter((item) => item.teacher === teacher.name)
                    .length,
                )
              : String(
                  reservations.filter((item) => item.date === todayISO())
                    .length,
                )
          }
          detail={mode === "user" ? teacher.name : "reservas na agenda"}
          icon={CalendarDays}
        />
        <Metric
          label="Chromebooks de reserva"
          value={String(reserveAvailable)}
          detail="disponíveis para solicitação"
          icon={Laptop}
          tone={reserveAvailable > 0 ? "green" : "red"}
        />
        {mode !== "user" && (
          <Metric
            label="Próximo conflito"
            value={nextConflict?.reservation.start ?? "—"}
            detail={
              nextConflict
                ? `${nextConflict.reservation.cart} · ${nextConflict.reservation.room}`
                : "Nenhum conflito"
            }
            icon={AlertTriangle}
            tone="red"
          />
        )}
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-[20rem_1fr]">
        <SectionCard
          title="Calendário"
          eyebrow="Agendamentos por dia"
          defaultExpanded
        >
          <div className="p-3">
            <Calendar
              mode="single"
              selected={calendarSelectedDate}
              onSelect={selectCalendarDate}
              modifiers={{ agendado: bookedDates }}
              modifiersClassNames={{
                agendado: "font-bold text-[hsl(var(--primary))]",
              }}
              disabled={mode === "user" ? { dayOfWeek: [0, 6] } : undefined}
              data-testid="calendar-reservations"
            />
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-[hsl(var(--border))] pt-3">
              <span className="text-xs text-[hsl(var(--muted-foreground))]">
                {calendarDate
                  ? `Dia selecionado: ${formatDate(calendarDate)}`
                  : "Todos os dias"}
              </span>
              {calendarDate && (
                <button
                  type="button"
                  className="text-xs font-semibold text-[hsl(var(--primary))] hover:underline"
                  onClick={() => {
                    setCalendarDate(null);
                    setDateFilter("Todos");
                  }}
                >
                  Limpar
                </button>
              )}
            </div>
            {mode === "user" && (
              <p className="mt-3 text-[11px] leading-5 text-[hsl(var(--muted-foreground))]">
                Aulas podem ser agendadas de segunda a sexta. Os dias com ponto
                indicam agendamentos existentes.
              </p>
            )}
          </div>
        </SectionCard>
        <SectionCard defaultExpanded>
          <div className="flex flex-col gap-3 border-b border-[hsl(var(--border))] p-4 sm:px-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1 sm:max-w-xs">
                <Search
                  size={15}
                  className="absolute left-3 top-3 text-[hsl(var(--muted-foreground))]"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className={cx(inputClass, "pl-9")}
                  placeholder={
                    mode === "user" ? "Buscar em minhas reservas..." : "Buscar professor, sala..."
                  }
                  data-testid="input-search-reservations"
                />
              </div>
              <div className="flex items-center gap-2 overflow-auto">
                <Filter
                  size={14}
                  className="shrink-0 text-[hsl(var(--muted-foreground))]"
                />
                {["Todos", "Hoje", "Agendamento futuro"].map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => {
                      setDateFilter(filter);
                      setConflictOnly(false);
                      if (filter !== "Calendário") setCalendarDate(null);
                    }}
                    className={cx(
                      "whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold",
                      dateFilter === filter
                        ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
                        : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]",
                    )}
                  >
                    {filter}
                  </button>
                ))}
              </div>
            </div>
            {mode !== "user" && (
              <div className="flex gap-1 overflow-auto">
                {["Todos", ...segmentOptions].map((segment) => (
                  <button
                    key={segment}
                    type="button"
                    onClick={() => setSegmentFilter(segment)}
                    className={cx(
                      "whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold",
                      segmentFilter === segment
                        ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
                        : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]",
                    )}
                  >
                    {segment}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setKindFilter(kindFilter === "Reserva" ? "Todos" : "Reserva");
                    setConflictOnly(false);
                  }}
                  className={cx(
                    "whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold",
                    kindFilter === "Reserva"
                      ? "bg-[hsl(var(--accent))] text-[hsl(34_60%_25%)]"
                      : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]",
                  )}
                >
                  Reservas
                </button>
                <button
                  type="button"
                  onClick={() => setConflictOnly((value) => !value)}
                  className={cx(
                    "whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold",
                    conflictOnly
                      ? "bg-[hsl(var(--destructive))] text-white"
                      : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]",
                  )}
                  data-testid="button-filter-conflicts"
                >
                  Conflitos
                </button>
              </div>
            )}
          </div>
          {conflictDetails.length > 0 && (
            <div className="m-4 rounded-xl border border-[hsl(var(--destructive)/.45)] bg-[hsl(var(--destructive)/.07)] p-4 text-xs">
              <strong className="text-[hsl(var(--destructive))]">
                Conflito de carrinho:
              </strong>{" "}
              {conflictDetails[0].reservation.teacher} e{" "}
              {conflictDetails[0].other.teacher} no mesmo horário.
            </div>
          )}
          {filtered.length === 0 ? (
            <EmptyState
              title="Nenhuma reserva encontrada"
              message="Escolha outro dia ou crie um novo agendamento."
              action={
                <Button
                  size="sm"
                  onClick={() =>
                    setModal({ open: true, reservation: undefined })
                  }
                >
                  <Plus size={14} /> Criar reserva
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table w-full min-w-[760px] text-left">
                <thead>
                  <tr className="border-b border-[hsl(var(--border))]">
                    <th className="px-6 py-3">Horário</th>
                    <th className="px-3 py-3">Professor e turma</th>
                    <th className="px-3 py-3">Sala</th>
                    <th className="px-3 py-3">Carrinho</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(groupedReservations)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([date, items]) => (
                      <Fragment key={date}>
                        <tr className="bg-[hsl(var(--muted)/.45)]">
                          <td
                            colSpan={6}
                            className="px-6 py-3 text-xs font-bold uppercase tracking-[.1em] text-[hsl(var(--primary))]"
                          >
                            {date === todayISO() ? "Hoje" : formatDate(date)} ·{" "}
                            {items.length} agendamento
                            {items.length === 1 ? "" : "s"}
                          </td>
                        </tr>
                        {items
                          .sort((a, b) => a.start.localeCompare(b.start))
                          .map((item) => {
                            const cancellationAllowed = canCancelReservation(
                              item,
                              item.kind === "Aula" ? campusSettings : defaultCampusSettings,
                            );
                            const sameDayReservation = item.date === todayISO();
                            const sameDayRestriction = !campusSettings.sameDayBookingEnabled
                              ? "Agendamentos e alterações para hoje estão bloqueados pelo administrador."
                              : reservationSameDayWindowLabel(campusSettings.sameDayBookingWindows ?? [])
                                ? `No mesmo dia, somente horários entre ${reservationSameDayWindowLabel(campusSettings.sameDayBookingWindows ?? [])} estão liberados.`
                                : "Não há horários liberados para alteração no mesmo dia.";
                            const movement = movements.find(
                              (entry) => entry.reservationId === item.id,
                            );
                            const movementStatus = isReservationCompleted(item, movement)
                              ? "Concluído"
                              : movement?.status ?? "Não movido";
                            return (
                            <Fragment key={item.id}>
                            <tr
                              key={item.id}
                              data-testid={`row-reservation-${item.id}`}
                              className={mode === "user" ? "cursor-pointer hover:bg-[hsl(var(--muted)/.35)]" : undefined}
                              onClick={() => mode === "user" && setExpandedReservationId((current) => current === item.id ? null : item.id)}
                            >
                              <td className="px-6 py-4 font-data text-sm">
                                {item.start}–{item.end}
                              </td>
                              <td className="px-3 py-4">
                                <p className="text-sm font-semibold">
                                  {item.teacher}
                                </p>
                                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                                  {item.className}
                                </p>
                              </td>
                              <td className="px-3 py-4 text-sm"><p>{item.room}</p><p className="text-xs text-[hsl(var(--muted-foreground))]">{floorForRoom(item.room)}</p></td>
                              <td className="px-3 py-4 text-sm">{item.cart}</td>
                              <td className="px-3 py-4">
                                <StatusPill
                                  status={
                                    conflictIds.has(item.id)
                                      ? "Conflito: carrinho ocupado"
                                      : movementStatus
                                  }
                                />
                              </td>
                              <td className="px-6 py-4 text-right">
                                {mode === "user" ? (
                                  <span className="text-[11px] font-semibold text-[hsl(var(--primary))]">
                                    {expandedReservationId === item.id ? "Fechar" : "Ver agendamento"}
                                  </span>
                                ) : mode === "operator" ? (
                                  <div className="flex flex-wrap justify-end gap-2" onClick={(event) => event.stopPropagation()}>
                                    <Button
                                      size="sm"
                                      variant={movements.find((entry) => entry.reservationId === item.id)?.status === "Movendo" ? "primary" : "secondary"}
                                      disabled={!isReservationInProgress(item) || isReservationCompleted(item, movement) || movement?.status === "Não atendida"}
                                      onClick={() => updateMovementStatus(item.id, "Movendo")}
                                    >
                                      Movendo
                                    </Button>
                                    <Button
                                      size="sm"
                                      disabled={!isReservationInProgress(item) || isReservationCompleted(item, movement)}
                                      onClick={() => updateMovementStatus(item.id, "Concluído")}
                                    >
                                      <Check size={14} /> Concluir
                                    </Button>
                                  </div>
                                ) : (
                                  <IconButton
                                    label={`Editar reserva ${item.id}`}
                                    onClick={() =>
                                      setModal({
                                        open: true,
                                        reservation: item,
                                      })
                                    }
                                  >
                                    <Edit3 size={15} />
                                  </IconButton>
                                )}
                              </td>
                            </tr>
                            {mode === "user" && expandedReservationId === item.id && (
                              <tr className="bg-[hsl(var(--primary)/.04)]">
                                <td colSpan={6} className="px-6 py-4">
                                  <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                      <p className="text-xs font-bold uppercase tracking-[.1em] text-[hsl(var(--primary))]">Status da entrega</p>
                                      <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">Confirme o recebimento do carrinho ou avise a operação.</p>
                                      {movement?.notReceived && (
                                        <p className="mt-2 text-xs font-semibold text-[hsl(var(--destructive))]">Carrinho não movimentado: a operação foi avisada.</p>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap gap-2" onClick={(event) => event.stopPropagation()}>
                                      <Button size="sm" disabled={!isReservationInProgress(item) || isReservationCompleted(item, movement)} onClick={() => updateMovementStatus(item.id, "Concluído")}><Check size={14} /> Concluir</Button>
                                      <Button size="sm" variant="secondary" disabled={!isReservationInProgress(item) || (isReservationCompleted(item, movement) && !movement?.autoCompleted)} onClick={() => reportNotReceived(item.id)}>Não Recebi</Button>
                                      <Button size="sm" variant="secondary" disabled={!isReservationInProgress(item) || isReservationCompleted(item, movement) || !movement?.notReceived} onClick={() => requestMovementAgain(item.id)}>Pedir novamente</Button>
                                      <div className="basis-full pt-8">
                                        <Button
                                          size="sm"
                                          variant="danger"
                                          disabled={!cancellationAllowed}
                                          onClick={() => {
                                            if (cancellationAllowed && window.confirm("Cancelar este agendamento?")) {
                                              void handleDeleteReservation(item.id);
                                              setExpandedReservationId(null);
                                            }
                                          }}
                                        >
                                          Cancelar agendamento
                                        </Button>
                                      </div>
                                      {!cancellationAllowed && (
                                        <span className="self-center text-xs text-[hsl(var(--muted-foreground))]">
                                          {sameDayReservation
                                            ? sameDayRestriction
                                            : freezeEnabled
                                              ? `Cancelamento/alteração bloqueado nas últimas ${freezeHours} hora(s) antes da aula. Procure o TI.`
                                              : "Cancelamento/alteração bloqueado. Procure o TI."}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                            </Fragment>
                            );
                          })}
                      </Fragment>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>
      {modal.open && (
        <ReservationModal
          mode={mode}
          reservation={modal.reservation}
          initialKind={modal.initialKind}
          initialDate={calendarDate ?? undefined}
          teacher={teacher}
          reserveAvailable={reserveAvailable}
          teacherReserved={teacherReserved}
          onClose={() => setModal({ open: false })}
          onSave={handleSaveReservation}
        />
      )}
    </div>
  );
}

export function CartsPage({ readOnly = false }: { readOnly?: boolean }) {
  const {
    carts,
    addCart,
    addCartUnit,
    deleteCart,
    toggleCartUnavailable,
    toggleCartUnitUnavailable,
    setCartUnitsStatus,
    setCartUnitUnavailableReason,
    deleteCartUnit,
    deleteCartUnits,
    toggleCartUnitReserved,
    restoreReservedUnits,
    reservations,
    reserveAvailable,
  } = useCampusData();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("Todos");
  const [modalOpen, setModalOpen] = useState(false);
  const [newCart, setNewCart] = useState({ letter: "", location: "" });
  const [cartFormError, setCartFormError] = useState("");
  const [expandedCarts, setExpandedCarts] = useState<string[]>([]);
  const [selectedReserveUnits, setSelectedReserveUnits] = useState<string[]>([]);
  const [selectedCartUnits, setSelectedCartUnits] = useState<
    Array<{ cartId: string; unit: string }>
  >([]);
  const cartUnitSelectionDraggingRef = useRef(false);
  const cartUnitSelectionBaseCartIdRef = useRef<string | null>(null);
  const cartUnitSelectionBaseUnitRef = useRef<string | null>(null);
  const cartUnitSelectionBaseRef = useRef<Array<{ cartId: string; unit: string }>>([]);
  const cartUnitSelectionPathRef = useRef<string[]>([]);
  const cartUnitSelectionMovedRef = useRef(false);
  const cartUnitSelectionMouseStartedRef = useRef(false);
  const reserveSelectionDraggingRef = useRef(false);
  const reserveSelectionBaseUnitRef = useRef<string | null>(null);
  const reserveSelectionBaseRef = useRef<string[]>([]);
  const reserveSelectionPathRef = useRef<string[]>([]);
  const reserveSelectionMovedRef = useRef(false);
  const reserveSelectionAdditiveRef = useRef(false);
  const reserveSelectionMouseStartedRef = useRef(false);
  const [unitSelectionMode, setUnitSelectionMode] = useState<
    "select" | "unavailable" | "reserved" | "deleted"
  >("unavailable");
  const [unavailableObservationUnit, setUnavailableObservationUnit] =
    useState<{ cartId: string; unit: string } | null>(null);
  const [unavailableObservationDraft, setUnavailableObservationDraft] = useState("");
  const filtered = carts.filter(
    (cart) =>
      (filter === "Todos" || filter === "Reservas"
        ? filter === "Todos" || cart.reserveCapacity > 0
        : cart.name === filter) &&
      `${cart.name} ${cart.code} ${cart.location}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const reserveUsed = reservations
    .filter((item) => item.kind === "Reserva" && item.date === todayISO())
    .reduce((total, item) => total + item.quantity, 0);
  const reserveUnits = carts.flatMap((cart) =>
    cart.reservedUnits.map((unit) => ({ unit, cartName: cart.name })),
  );
  const clearAllCartUnitSelection = () => {
    cartUnitSelectionDraggingRef.current = false;
    cartUnitSelectionBaseCartIdRef.current = null;
    cartUnitSelectionBaseUnitRef.current = null;
    cartUnitSelectionBaseRef.current = [];
    cartUnitSelectionPathRef.current = [];
    cartUnitSelectionMovedRef.current = false;
    cartUnitSelectionMouseStartedRef.current = false;
    setSelectedCartUnits([]);
  };
  const stopCartUnitSelectionDrag = () => {
    cartUnitSelectionDraggingRef.current = false;
  };
  useEffect(() => {
    if (selectedReserveUnits.length === 0) return;
    const clearSelectionOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      reserveSelectionDraggingRef.current = false;
      reserveSelectionPathRef.current = [];
      setSelectedReserveUnits([]);
    };
    window.addEventListener("keydown", clearSelectionOnEscape);
    return () => window.removeEventListener("keydown", clearSelectionOnEscape);
  }, [selectedReserveUnits.length]);
  useEffect(() => {
    if (selectedCartUnits.length === 0) return;
    const clearSelectionOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearAllCartUnitSelection();
    };
    window.addEventListener("keydown", clearSelectionOnEscape);
    return () => window.removeEventListener("keydown", clearSelectionOnEscape);
  }, [selectedCartUnits.length]);
  const selectReserveInventoryUnit = (unit: string, additive: boolean) => {
    setSelectedReserveUnits((current) => {
      if (!additive) {
        return current.length === 1 && current.includes(unit) ? [] : [unit];
      }
      return current.includes(unit)
        ? current.filter((selected) => selected !== unit)
        : [...current, unit];
    });
  };
  const toggleCartUnitSelection = (cartId: string, unit: string) => {
    setSelectedCartUnits((current) =>
      current.some((selected) => selected.cartId === cartId && selected.unit === unit)
        ? current.filter((selected) => selected.cartId !== cartId || selected.unit !== unit)
        : [...current, { cartId, unit }],
    );
  };
  const startCartUnitSelectionDrag = (
    event: ReactMouseEvent<HTMLButtonElement>,
    cartId: string,
    unit: string,
  ) => {
    if (readOnly || unitSelectionMode !== "select") return;
    event.preventDefault();
    const additive = event.ctrlKey || event.metaKey;
    const selected = selectedCartUnits.some(
      (item) => item.cartId === cartId && item.unit === unit,
    );
    const wasSelected = selected && selectedCartUnits.length === 1;
    cartUnitSelectionDraggingRef.current = true;
    cartUnitSelectionBaseCartIdRef.current = cartId;
    cartUnitSelectionBaseUnitRef.current = unit;
    cartUnitSelectionPathRef.current = [];
    cartUnitSelectionMovedRef.current = false;
    cartUnitSelectionMouseStartedRef.current = true;
    const nextSelection = additive
      ? selected
        ? selectedCartUnits.filter(
            (item) => item.cartId !== cartId || item.unit !== unit,
          )
        : [...selectedCartUnits, { cartId, unit }]
      : wasSelected
        ? []
        : [{ cartId, unit }];
    cartUnitSelectionBaseRef.current = nextSelection;
    setSelectedCartUnits(nextSelection);
  };
  const extendCartUnitSelectionDrag = (cartId: string, unit: string) => {
    if (
      readOnly ||
      !cartUnitSelectionDraggingRef.current ||
      cartUnitSelectionBaseCartIdRef.current !== cartId
    ) {
      return;
    }
    cartUnitSelectionMovedRef.current = true;
    const currentPath = cartUnitSelectionPathRef.current;
    const pathIndex = currentPath.indexOf(unit);
    const nextPath =
      unit === cartUnitSelectionBaseUnitRef.current
        ? []
        : pathIndex >= 0
          ? currentPath.slice(0, pathIndex + 1)
          : [...currentPath, unit];
    cartUnitSelectionPathRef.current = nextPath;
    const nextSelection = [...cartUnitSelectionBaseRef.current];
    nextPath.forEach((pathUnit) => {
      if (
        !nextSelection.some(
          (item) => item.cartId === cartId && item.unit === pathUnit,
        )
      ) {
        nextSelection.push({ cartId, unit: pathUnit });
      }
    });
    setSelectedCartUnits(nextSelection);
  };
  const handleCartUnitSelectionClick = (
    cartId: string,
    unit: string,
  ) => {
    if (cartUnitSelectionMouseStartedRef.current) {
      cartUnitSelectionMouseStartedRef.current = false;
      if (cartUnitSelectionMovedRef.current) {
        cartUnitSelectionMovedRef.current = false;
        return;
      }
      return;
    }
    if (cartUnitSelectionMovedRef.current) {
      cartUnitSelectionMovedRef.current = false;
      return;
    }
    toggleCartUnitSelection(cartId, unit);
  };
  const clearCartUnitSelection = (cartId: string) => {
    if (cartUnitSelectionBaseCartIdRef.current === cartId) {
      stopCartUnitSelectionDrag();
      cartUnitSelectionBaseCartIdRef.current = null;
      cartUnitSelectionBaseUnitRef.current = null;
      cartUnitSelectionBaseRef.current = [];
      cartUnitSelectionPathRef.current = [];
    }
    setSelectedCartUnits((current) =>
      current.filter((selected) => selected.cartId !== cartId),
    );
  };
  const applyCartUnitSelection = (
    cart: (typeof carts)[number],
    action: "unavailable" | "reserved" | "deleted",
  ) => {
    const units = selectedCartUnits
      .filter((selected) => selected.cartId === cart.id)
      .map((selected) => selected.unit);
    if (action === "deleted") {
      if (
        !window.confirm(
          `Excluir ${units.length} unidade(s) permanentemente do ${cart.name}?`,
        ) ||
        !deleteCartUnits(cart.id, units)
      ) {
        return;
      }
      clearCartUnitSelection(cart.id);
      return;
    }
    if (!setCartUnitsStatus(cart.id, units, action)) return;
    if (action === "unavailable") {
      const firstUnit = units.find(
        (unit) => !cart.unavailable && !cart.unavailableUnits.includes(unit),
      );
      if (firstUnit) {
        setUnavailableObservationUnit({ cartId: cart.id, unit: firstUnit });
        setUnavailableObservationDraft(
          cart.unavailableUnitReasons?.[firstUnit] ?? "",
        );
      }
    }
    clearCartUnitSelection(cart.id);
  };
  return (
    <div className="animate-rise space-y-7">
      <PageHeader
        eyebrow="Ativos e disponibilidade"
        title="Carrinhos"
        description="Clique em cada Chromebook para marcar apenas a unidade quebrada ou indisponível. A categoria Reservas fica separada para solicitações de professores."
        action={
          !readOnly && (
          <Button
            onClick={() => {
              setCartFormError("");
              setModalOpen(true);
            }}
            data-testid="button-new-cart"
          >
            <Plus size={16} /> Adicionar carrinho
          </Button>
          )
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Metric
          label="Inventário total"
          value={String(carts.reduce((total, cart) => total + cart.total - (cart.deletedUnits ?? []).length, 0))}
          detail={`${carts.length} carrinhos cadastrados`}
          icon={Laptop}
        />
        <Metric
          label="Disponíveis agora"
          value={String(
            carts.reduce(
              (total, cart) =>
                total +
                (cart.unavailable
                  ? 0
                  : Math.max(0, cart.available - cart.reservedUnits.length)),
              0,
            ),
          )}
          detail="Clique no card para indisponibilizar"
          icon={CheckCircle2}
          tone="green"
        />
        <Metric
          label="Reservas"
          value={`${reserveAvailable}`}
          detail={`${reserveUsed} Chromebooks solicitados`}
          icon={Settings2}
          tone={reserveAvailable > 0 ? "gold" : "red"}
        />
      </div>
      <SectionCard
        title="Inventário operacional"
        eyebrow="Cada Chromebook é identificado individualmente: A1, A2, B1..."
        defaultExpanded
        action={
          <div className="flex items-center gap-2">
            <select
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className={`${inputClass} h-9 w-32 text-xs`}
              data-testid="select-filter-carts"
            >
              <option value="Todos">Todos</option>
              <option value="Reservas">Reservas</option>
              {carts.map((cart) => (
                <option key={cart.id} value={cart.name}>
                  {cart.name}
                </option>
              ))}
            </select>
            <div className="relative w-40">
              <Search
                size={14}
                className="absolute left-3 top-2.5 text-[hsl(var(--muted-foreground))]"
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className={cx(inputClass, "h-9 pl-8 text-xs")}
                placeholder="Buscar A1, B2..."
                data-testid="input-search-carts"
              />
            </div>
          </div>
        }
      >
        {filter === "Reservas" && (
          <div className="border-b border-[hsl(var(--border))] bg-[hsl(var(--accent)/.1)] px-5 py-4 text-xs leading-5 text-[hsl(34_60%_32%)] sm:px-6">
            <button type="button" className="w-full text-left" onClick={() => setFilter("Reservas")}>
              <strong>Categoria Reservas</strong>
              <span className="ml-2">· Últimos Chromebooks adicionados automaticamente · Disponíveis agora: <strong>{reserveAvailable}</strong>.</span>
            </button>
          </div>
        )}
        {filtered.length === 0 ? (
          <EmptyState
            title="Nenhum carrinho encontrado"
            message="Tente outra letra, Chromebook ou localização."
          />
        ) : (
          <div className="grid gap-px bg-[hsl(var(--border))] sm:grid-cols-2">
            {filtered.map((cart) => {
              const expanded = expandedCarts.includes(cart.id);
              const units = Array.from(
                { length: cart.total },
                (_, index) => `${cart.prefix}${index + 1}`,
              ).filter((unit) => !(cart.deletedUnits ?? []).includes(unit));
              const reserveUnits = units.slice(-Math.max(1, cart.reserveCapacity));
              const visibleUnits = filter === "Reservas"
                ? reserveUnits
                : expanded ? units : units.slice(0, 12);
              const activeTotal = units.length;
              return (
                <div
                  key={cart.id}
                  className="bg-[hsl(var(--card))] p-5 transition-colors hover:bg-[hsl(var(--muted)/.3)] sm:p-6"
                  data-testid={`card-cart-${cart.id}`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <span
                        className={cx(
                          "grid h-11 w-11 place-items-center rounded-2xl text-white shadow-sm",
                          cart.accent,
                        )}
                      >
                        <Laptop size={19} />
                      </span>
                      <div>
                        <p className="font-display text-lg font-semibold">
                          {cart.name}
                        </p>
                        <p className="font-data text-[11px] text-[hsl(var(--muted-foreground))]">
                          Código {cart.code} · Observação: {cart.location}
                        </p>
                      </div>
                    </div>
                    <StatusPill
                      status={cart.unavailable ? "Indisponível" : cart.status}
                    />
                  </div>
                  <div className="mt-6 flex items-end justify-between">
                    <div className="w-2/3">
                      <div className="mb-2 flex justify-between text-xs">
                        <span className="text-[hsl(var(--muted-foreground))]">
                          Chromebooks disponíveis
                        </span>
                        <span className="font-data font-semibold">
                          {cart.unavailable
                            ? 0
                            : Math.max(0, cart.available - cart.reservedUnits.length)}
                          /{activeTotal}
                        </span>
                      </div>
                      <ProgressBar
                        value={
                          cart.unavailable
                            ? 0
                            : (cart.available / Math.max(1, activeTotal)) * 100
                        }
                        tone={
                          cart.unavailable
                            ? "red"
                            : cart.status === "Atenção"
                              ? "red"
                              : cart.status === "Em uso"
                                ? "gold"
                                : "teal"
                        }
                      />
                    </div>
                    <span className="text-[11px] text-[hsl(var(--muted-foreground))]">
                      {cart.lastCheck}
                    </span>
                  </div>
                  <div
                    className="mt-5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3"
                    data-testid={`list-chromebooks-${cart.id}`}
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-[.12em] text-[hsl(var(--muted-foreground))]">
                        Identificação dos Chromebooks
                      </span>
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-semibold">
                        <button
                          type="button"
                          disabled={readOnly}
                          aria-pressed={unitSelectionMode === "select"}
                          onClick={() => {
                            if (unitSelectionMode !== "select") {
                              clearAllCartUnitSelection();
                            }
                            setUnitSelectionMode("select");
                            setUnavailableObservationUnit(null);
                          }}
                          className={cx(
                            "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 transition",
                            unitSelectionMode === "select"
                              ? "bg-[hsl(var(--primary)/.1)] text-[hsl(var(--primary))]"
                              : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]",
                          )}
                          data-testid={`button-select-units-${cart.id}`}
                        >
                          Selecionar
                        </button>
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            setUnitSelectionMode("unavailable");
                            clearAllCartUnitSelection();
                          }}
                          className={cx(
                            "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 transition",
                            unitSelectionMode === "unavailable"
                              ? "bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]"
                              : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]",
                          )}
                        >
                          <ShieldCheck size={12} /> Indisponível
                        </button>
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            setUnitSelectionMode("reserved");
                            setUnavailableObservationUnit(null);
                            clearAllCartUnitSelection();
                          }}
                          className={cx(
                            "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 transition",
                            unitSelectionMode === "reserved"
                              ? "bg-[hsl(var(--primary)/.1)] text-[hsl(var(--primary))]"
                              : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]",
                          )}
                        >
                          Reserva
                        </button>
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            setUnitSelectionMode("deleted");
                            setUnavailableObservationUnit(null);
                            clearAllCartUnitSelection();
                          }}
                          className={cx(
                            "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 transition",
                            unitSelectionMode === "deleted"
                              ? "bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]"
                              : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]",
                          )}
                        >
                          <Trash2 size={12} /> Excluir
                        </button>
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            const unit = addCartUnit(cart.id);
                            if (unit) setExpandedCarts((current) => current.includes(cart.id) ? current : [...current, cart.id]);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[hsl(var(--primary))] transition hover:bg-[hsl(var(--muted))]"
                          data-testid={`button-add-unit-${cart.id}`}
                        >
                          <Plus size={12} /> Adicionar unidade
                        </button>
                      </div>
                      <span className="shrink-0 font-data text-[11px] font-semibold">
                        {cart.prefix}1–{cart.prefix}
                        {activeTotal}
                      </span>
                    </div>
                    {!readOnly && unitSelectionMode === "select" && (
                      <p className="mb-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
                        Clique para selecionar, use Ctrl/Cmd para adicionar ou arraste sobre as unidades. Esc cancela.
                      </p>
                    )}
                    <div
                      className="flex flex-wrap gap-1.5"
                      aria-label={`Chromebooks do ${cart.name}`}
                      onMouseUp={stopCartUnitSelectionDrag}
                      onMouseLeave={stopCartUnitSelectionDrag}
                    >
                      {visibleUnits.map((unit) => {
                        const unavailable =
                          cart.unavailable ||
                          cart.unavailableUnits.includes(unit);
                        const reserved = cart.reservedUnits.includes(unit);
                        const observation =
                          cart.unavailableUnitReasons?.[unit] ?? "";
                        const selected = selectedCartUnits.some(
                          (item) => item.cartId === cart.id && item.unit === unit,
                        );
                        return (
                          <button
                            type="button"
                            key={unit}
                            disabled={readOnly}
                            aria-pressed={unitSelectionMode === "select" ? selected : undefined}
                            onMouseDown={(event) =>
                              startCartUnitSelectionDrag(event, cart.id, unit)
                            }
                            onMouseEnter={() =>
                              extendCartUnitSelectionDrag(cart.id, unit)
                            }
                            onClick={() => {
                              if (unitSelectionMode === "select") {
                                handleCartUnitSelectionClick(cart.id, unit);
                              } else if (unitSelectionMode === "deleted") {
                                if (window.confirm(`Excluir a unidade ${unit} permanentemente do ${cart.name}?`)) {
                                  deleteCartUnit(cart.id, unit);
                                }
                              } else if (unitSelectionMode === "reserved") {
                                if (!unavailable) {
                                  toggleCartUnitReserved(cart.id, unit);
                                }
                              } else {
                                if (!unavailable) {
                                  toggleCartUnitUnavailable(cart.id, unit);
                                }
                                setUnavailableObservationUnit({
                                  cartId: cart.id,
                                  unit,
                                });
                                setUnavailableObservationDraft(observation);
                              }
                            }}
                            className={cx(
                              "rounded-md border px-2 py-1 font-data text-[11px] transition-colors",
                              unavailable
                                ? "border-[hsl(var(--destructive)/.35)] bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))] line-through"
                                : reserved
                                  ? "border-[hsl(var(--primary)/.55)] bg-[hsl(var(--primary)/.08)] text-[hsl(var(--primary))] line-through"
                                : selected
                                  ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary)/.1)] text-[hsl(var(--primary))] ring-1 ring-[hsl(var(--primary)/.35)]"
                                : "border-[hsl(var(--border))] bg-[hsl(var(--card))] hover:border-[hsl(var(--primary)/.6)]",
                            )}
                            title={observation ? `Motivo: ${observation}` : undefined}
                            aria-label={`${unit}: ${unitSelectionMode === "select" ? (selected ? "desmarcar unidade" : "selecionar unidade") : unitSelectionMode === "deleted" ? "excluir unidade" : unitSelectionMode === "reserved" ? (reserved ? "remover da reserva" : "marcar para reserva") : unavailable ? "editar observação de indisponibilidade" : "marcar indisponível"}`}
                            data-testid={`button-unit-${unit}`}
                          >
                            {unit}
                          </button>
                        );
                      })}
                    </div>
                    {!readOnly &&
                      unitSelectionMode === "select" &&
                      selectedCartUnits.some((item) => item.cartId === cart.id) && (
                        <div
                          className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[hsl(var(--muted)/.55)] p-2"
                          data-testid={`selected-cart-units-${cart.id}`}
                        >
                          <span className="mr-auto text-[11px] font-semibold text-[hsl(var(--muted-foreground))]">
                            {selectedCartUnits.filter((item) => item.cartId === cart.id).length} unidade(s) selecionada(s)
                          </span>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => applyCartUnitSelection(cart, "unavailable")}
                            data-testid={`button-mark-selected-unavailable-${cart.id}`}
                          >
                            Indisponível
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => applyCartUnitSelection(cart, "reserved")}
                            data-testid={`button-mark-selected-reserved-${cart.id}`}
                          >
                            Reserva
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => applyCartUnitSelection(cart, "deleted")}
                            data-testid={`button-delete-selected-cart-units-${cart.id}`}
                          >
                            Excluir selecionados
                          </Button>
                          <button
                            type="button"
                            className="px-2 py-1 text-[11px] font-semibold text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
                            onClick={() => clearCartUnitSelection(cart.id)}
                            data-testid={`button-cancel-cart-unit-selection-${cart.id}`}
                          >
                            Cancelar seleção
                          </button>
                        </div>
                      )}
                    {!readOnly &&
                      unavailableObservationUnit?.cartId === cart.id &&
                      units.includes(unavailableObservationUnit.unit) && (
                      <div
                        className="mt-4 rounded-xl border border-[hsl(var(--destructive)/.25)] bg-[hsl(var(--destructive)/.05)] p-4"
                        data-testid={`unit-observation-panel-${unavailableObservationUnit.unit}`}
                      >
                        <label
                          htmlFor={`unit-observation-${unavailableObservationUnit.unit}`}
                          className="block text-xs font-bold text-[hsl(var(--foreground))]"
                        >
                          Observação · {unavailableObservationUnit.unit}
                        </label>
                        <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                          Informe por que este Chromebook está indisponível.
                        </p>
                        <textarea
                          id={`unit-observation-${unavailableObservationUnit.unit}`}
                          aria-label={`Observação do Chromebook ${unavailableObservationUnit.unit}`}
                          maxLength={500}
                          rows={3}
                          value={unavailableObservationDraft}
                          onChange={(event) =>
                            setUnavailableObservationDraft(event.target.value)
                          }
                          placeholder="Ex.: tela quebrada, carregador ausente ou em manutenção."
                          className={`${inputClass} mt-2 resize-y`}
                          data-testid={`input-unit-observation-${unavailableObservationUnit.unit}`}
                        />
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] text-[hsl(var(--muted-foreground))]">
                            {unavailableObservationDraft.length}/500 caracteres
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {cart.unavailableUnits.includes(
                              unavailableObservationUnit.unit,
                            ) && !cart.unavailable && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  toggleCartUnitUnavailable(
                                    cart.id,
                                    unavailableObservationUnit.unit,
                                  );
                                  setUnavailableObservationUnit(null);
                                  setUnavailableObservationDraft("");
                                }}
                                data-testid={`button-restore-unit-${unavailableObservationUnit.unit}`}
                              >
                                Marcar disponível
                              </Button>
                            )}
                            <Button
                              size="sm"
                              onClick={() => {
                                setCartUnitUnavailableReason(
                                  cart.id,
                                  unavailableObservationUnit.unit,
                                  unavailableObservationDraft,
                                );
                              }}
                              data-testid={`button-save-unit-observation-${unavailableObservationUnit.unit}`}
                            >
                              Salvar observação
                            </Button>
                          </div>
                        </div>
                      </div>
                      )}
                    {activeTotal > 12 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCarts((current) =>
                            expanded
                              ? current.filter((id) => id !== cart.id)
                              : [...current, cart.id],
                          )
                        }
                        className="mt-2 text-[11px] font-semibold text-[hsl(var(--primary))] hover:underline"
                      >
                        {expanded
                          ? "Mostrar menos"
                          : `Ver todos os ${activeTotal} Chromebooks`}
                      </button>
                    )}
                  </div>
                  {cart.reserveCapacity > 0 && (
                    <p className="mt-3 rounded-lg bg-[hsl(var(--card))] px-3 py-2 text-[11px] font-semibold text-[hsl(var(--muted-foreground))]">
                      Categoria Reservas
                    </p>
                  )}
                  <div className="mt-5 flex items-center justify-between border-t border-[hsl(var(--border))] pt-4">
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => toggleCartUnavailable(cart.id)}
                      className="flex items-center gap-1.5 text-left text-xs text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
                    >
                      <ShieldCheck
                        size={14}
                        className="text-[hsl(var(--primary))]"
                      />{" "}
                      {cart.unavailable
                        ? "Disponibilizar carrinho inteiro"
                        : "Indisponibilizar carrinho inteiro"}
                    </button>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          const used = reservations.some((item) => item.cart === cart.name);
                          const warning = used
                            ? `Este carrinho aparece em agendamentos existentes. Excluir ${cart.name} mesmo assim?`
                            : `Excluir ${cart.name}? Esta ação não pode ser desfeita.`;
                          if (window.confirm(warning)) deleteCart(cart.id);
                        }}
                        data-testid={`button-delete-cart-${cart.id}`}
                      >
                        <Trash2 size={14} /> Excluir carrinho
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
            {filter === "Todos" && (
              <div
                className="bg-[hsl(var(--card))] p-5 sm:p-6"
                data-testid="card-cart-reservas-independent"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[hsl(var(--accent))] text-[hsl(34_60%_32%)]">
                      <Settings2 size={19} />
                    </span>
                    <div>
                      <p className="font-display text-lg font-semibold">Reservas</p>
                      <p className="font-data text-[11px] text-[hsl(var(--muted-foreground))]">
                        Card independente · {reserveUnits.length} unidade(s)
                      </p>
                    </div>
                  </div>
                  <StatusPill status={reserveUnits.length ? "Pronto" : "Atenção"} />
                </div>
                <div className="mt-6 flex justify-between text-xs">
                  <span>Chromebooks em reserva</span>
                  <span className="font-data font-semibold">{reserveUnits.length}</span>
                </div>
                <ProgressBar value={reserveUnits.length ? 100 : 0} tone={reserveUnits.length ? "gold" : "teal"} />
                <div className="mt-5 rounded-xl border border-[hsl(var(--accent)/.45)] bg-[hsl(var(--accent)/.08)] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-[.12em]">Unidades reservadas</span>
                    {!readOnly && reserveUnits.length > 0 && (
                      <button
                        type="button"
                        className="text-[10px] font-semibold text-[hsl(var(--primary))]"
                        onClick={() => setSelectedReserveUnits((current) =>
                          reserveUnits.length > 0 &&
                            reserveUnits.every((item) => current.includes(item.unit))
                            ? []
                            : reserveUnits.map((item) => item.unit),
                        )}
                      >
                        {reserveUnits.length > 0 &&
                        reserveUnits.every((item) => selectedReserveUnits.includes(item.unit))
                          ? "Desmarcar todos"
                          : "Selecionar todos"}
                      </button>
                    )}
                  </div>
                  {!readOnly && reserveUnits.length > 0 && (
                    <p className="mb-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
                      Clique para selecionar; use Ctrl/Cmd para adicionar ou remover unidades, ou arraste sobre elas. Pressione Esc para cancelar.
                    </p>
                  )}
                  <div
                    className="flex flex-wrap gap-1.5"
                    aria-label="Unidades reservadas"
                    onMouseUp={() => {
                      reserveSelectionDraggingRef.current = false;
                    }}
                    onMouseLeave={() => {
                      reserveSelectionDraggingRef.current = false;
                    }}
                  >
                    {reserveUnits.map(({ unit, cartName }) => {
                      const selected = selectedReserveUnits.includes(unit);
                      return (
                        <button
                          key={unit}
                          type="button"
                          disabled={readOnly}
                          aria-pressed={selected}
                          aria-label={`Selecionar unidade reservada ${unit}`}
                          data-testid={`reserve-inventory-unit-${unit}`}
                          title={`Origem: ${cartName}`}
                          onMouseDown={(event) => {
                            if (readOnly) return;
                            event.preventDefault();
                            const additive = event.ctrlKey || event.metaKey;
                            const wasSelected =
                              selected && selectedReserveUnits.length === 1;
                            reserveSelectionDraggingRef.current = true;
                            reserveSelectionMouseStartedRef.current = true;
                            reserveSelectionBaseUnitRef.current = unit;
                            reserveSelectionPathRef.current = [];
                            reserveSelectionMovedRef.current = false;
                            reserveSelectionAdditiveRef.current = additive;
                            const nextSelection = additive
                              ? selected
                                ? selectedReserveUnits.filter((item) => item !== unit)
                                : [...selectedReserveUnits, unit]
                              : wasSelected
                                ? []
                                : [unit];
                            reserveSelectionBaseRef.current = nextSelection;
                            setSelectedReserveUnits(nextSelection);
                          }}
                          onMouseEnter={() => {
                            if (readOnly || !reserveSelectionDraggingRef.current) return;
                            reserveSelectionMovedRef.current = true;
                            const currentPath = reserveSelectionPathRef.current;
                            const pathIndex = currentPath.indexOf(unit);
                            const nextPath = unit === reserveSelectionBaseUnitRef.current
                              ? []
                              : pathIndex >= 0
                                ? currentPath.slice(0, pathIndex + 1)
                                : [...currentPath, unit];
                            reserveSelectionPathRef.current = nextPath;
                            setSelectedReserveUnits([
                              ...new Set([
                                ...reserveSelectionBaseRef.current,
                                ...nextPath,
                              ]),
                            ]);
                          }}
                          onClick={(event) => {
                            if (reserveSelectionMouseStartedRef.current) {
                              reserveSelectionMouseStartedRef.current = false;
                              if (reserveSelectionMovedRef.current) {
                                reserveSelectionMovedRef.current = false;
                                return;
                              }
                              reserveSelectionAdditiveRef.current = false;
                              return;
                            }
                            if (reserveSelectionMovedRef.current) {
                              reserveSelectionMovedRef.current = false;
                              return;
                            }
                            selectReserveInventoryUnit(
                              unit,
                              event.ctrlKey ||
                                event.metaKey ||
                                reserveSelectionAdditiveRef.current,
                            );
                            reserveSelectionAdditiveRef.current = false;
                          }}
                          className={cx(
                            "select-none rounded-md border px-2 py-1 font-data text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
                            selected
                              ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary)/.15)] text-[hsl(var(--primary))]"
                              : "border-[hsl(var(--accent)/.55)] bg-[hsl(var(--card))] hover:bg-[hsl(var(--accent)/.12)]",
                          )}
                        >
                          {unit}
                        </button>
                      );
                    })}
                  </div>
                  {!readOnly && selectedReserveUnits.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-2">
                      <p className="min-w-0 flex-1 text-[11px] font-semibold text-[hsl(var(--foreground))]">
                        {selectedReserveUnits.length} unidade(s) selecionada(s):{" "}
                        <span className="font-data font-normal">
                          {selectedReserveUnits.join(", ")}
                        </span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label="Cancelar seleção"
                          data-testid="button-cancel-reserve-inventory-selection"
                          onClick={() => {
                            setSelectedReserveUnits([]);
                            reserveSelectionPathRef.current = [];
                          }}
                        >
                          <X size={14} /> Cancelar seleção
                        </Button>
                        <Button
                          size="sm"
                          data-testid="button-move-selected-reserve-units"
                          onClick={() => {
                            restoreReservedUnits(selectedReserveUnits);
                            setSelectedReserveUnits([]);
                          }}
                        >
                          Mover selecionados
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="mt-5 flex items-center justify-between border-t border-[hsl(var(--border))] pt-4">
                  <span className="text-xs text-[hsl(var(--muted-foreground))]">Retorna ao carrinho de origem.</span>
                  {!readOnly && reserveUnits.length > 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (window.confirm("Mover todas as reservas para os carrinhos de origem?")) {
                          restoreReservedUnits();
                          setSelectedReserveUnits([]);
                        }
                      }}
                    >
                      Mover todos
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </SectionCard>
      {modalOpen && (
        <Modal title="Adicionar Carrinho" onClose={() => setModalOpen(false)}>
          <form
            className="space-y-5 p-5 sm:p-6"
            onSubmit={(event) => {
              event.preventDefault();
              const letter =
                newCart.letter.trim().toUpperCase().slice(0, 1) || "D";
              const added = addCart({
                name: `Carrinho ${letter}`,
                code: letter,
                prefix: letter,
                total: 60,
                available: 60,
                location: newCart.location.trim() || "A definir",
                status: "Pronto",
                lastCheck: "Agora",
                accent: "bg-[hsl(var(--primary))]",
                unavailable: false,
                unavailableUnits: [],
                reservedUnits: [],
                deletedUnits: [],
                reserveCapacity: 0,
              });
              if (!added) {
                setCartFormError(
                  `Já existe um carrinho com a letra ${letter}. Escolha outra letra.`,
                );
                return;
              }
              setCartFormError("");
              setNewCart({ letter: "", location: "" });
              setModalOpen(false);
            }}
            data-testid="form-cart"
          >
            {cartFormError && (
              <p
                role="alert"
                className="rounded-lg border border-[hsl(var(--destructive)/.3)] bg-[hsl(var(--destructive)/.08)] px-3 py-2 text-sm text-[hsl(var(--destructive))]"
                data-testid="cart-form-error"
              >
                {cartFormError}
              </p>
            )}
            <Field
              label="Letra do carrinho"
              hint="Essa letra será usada para nomear os Chromebooks: D1, D2, D3..."
            >
              <input
                required
                maxLength={1}
                value={newCart.letter}
                onChange={(event) => {
                  setCartFormError("");
                  setNewCart({ ...newCart, letter: event.target.value })
                }}
                className={inputClass}
                placeholder="Ex.: D"
                data-testid="input-cart-letter"
              />
            </Field>
            <Field label="Observação">
              <input
                required
                value={newCart.location}
                onChange={(event) =>
                  setNewCart({ ...newCart, location: event.target.value })
                }
                className={inputClass}
                placeholder="Ex.: Carrinho azul · sala de tecnologia"
                data-testid="input-cart-location"
              />
            </Field>
            <div className="flex justify-end gap-2 border-t border-[hsl(var(--border))] pt-4">
              <Button
                variant="ghost"
                onClick={() => setModalOpen(false)}
                data-testid="button-cancel-cart"
              >
                Cancelar
              </Button>
              <Button type="submit" data-testid="button-save-cart">
                <Plus size={15} /> Adicionar
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function WifiPage({ readOnly = false }: { readOnly?: boolean }) {
  const {
    wifiPoints,
    wifiRooms,
    toggleRoomWifi,
    updateWifiPointStatus,
    updateWifiPoint,
    addWifiPoint,
    deleteWifiPoint,
    assignMobileAntenna,
  } = useCampusData();
  const { roomOptions } = useRoomDirectory();
  const [selected, setSelected] = useState<string | null>(null);
  const [roomTab, setRoomTab] = useState<"fixed" | "mobile">("fixed");
  const [roomSearch, setRoomSearch] = useState("");
  const [editingRoom, setEditingRoom] = useState<string | null>(null);
  const [editingPointId, setEditingPointId] = useState<string | null>(null);
  const [draftPoint, setDraftPoint] = useState({ name: "", point: "", rack: "", observations: "" });
  const [newAntennaOpen, setNewAntennaOpen] = useState(false);
  const [editingAntenna, setEditingAntenna] = useState<string | null>(null);
  const [newAntenna, setNewAntenna] = useState({ name: "", point: "", rack: "", observations: "" });
  const [antennaError, setAntennaError] = useState("");
  const activePoint = wifiPoints.find((point) => point.id === selected);
  const allWifiRooms = roomOptions.map(
    (room) => findWifiRoom(wifiRooms, room) ?? { room, hasWifi: true },
  );
  const fixedPoints = wifiPoints.filter((point) => point.type === "Ponto fixo");
  const mobilePoints = wifiPoints.filter(
    (point) => point.type === "Antena volante",
  );
  const filtered = mobilePoints;
  const roomsWithoutWifi = allWifiRooms.filter((room) => !room.hasWifi);
  const roomsWithWifi = allWifiRooms.filter((room) => room.hasWifi);
  const mobileRoomOptions = activePoint?.assignedRoom
    ? [...new Set([
        ...roomsWithoutWifi.map((room) => room.room),
        activePoint.assignedRoom,
      ])]
    : roomsWithoutWifi.map((room) => room.room);
  const visibleRoomList = (roomTab === "fixed" ? roomsWithWifi : roomsWithoutWifi)
    .filter((room) => room.room.toLowerCase().includes(roomSearch.trim().toLowerCase()));
  return (
    <div className="animate-rise space-y-7">
      <PageHeader
        eyebrow="Conectividade do colégio"
        title="Pontos Wi‑Fi"
        description="Cadastre os pontos físicos e identifique as salas sem cobertura fixa. Quando uma sala sem Wi‑Fi receber um agendamento, a reserva avisará que será preciso levar uma antena volante."
        action={
          !readOnly && (
          <div className="flex gap-2">
          <Button variant="secondary" onClick={() => { setAntennaError(""); setNewAntennaOpen(true); }} data-testid="button-create-mobile-antenna">
            <Plus size={15} /> Nova antena volante
          </Button>
          <Button
            variant="secondary"
            onClick={() => { setSelected(null); setEditingRoom(null); setNewAntennaOpen(false); }}
            data-testid="button-refresh-wifi"
          >
            <RefreshCcw size={15} /> Atualizar cadastro
          </Button>
          </div>
          )
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Metric
          label="Pontos fixos"
          value={String(fixedPoints.length)}
          detail="Pontos de acesso Wi-Fi cadastrados"
          icon={Network}
          href="#wifi-rooms"
          onClick={() => {
            setSelected(null);
            setRoomSearch("");
            setRoomTab("fixed");
          }}
        />
        <Metric
          label="Salas sem Wi‑Fi fixo"
          value={String(roomsWithoutWifi.length)}
          detail="exigem antena volante na reserva"
          icon={WifiOff}
          tone={roomsWithoutWifi.length ? "gold" : "green"}
          href="#wifi-rooms-without-coverage"
          onClick={() => {
            setSelected(null);
            setRoomSearch("");
            setRoomTab("mobile");
          }}
        />
        <Metric
          label="Antenas disponíveis"
          value={String(
            mobilePoints.filter((point) => point.status === "Disponível")
              .length,
          )}
          detail="prontas para deslocamento"
          icon={Router}
          tone="teal"
          href="#mobile-antennas"
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1.15fr_.85fr]">
        <div id="mobile-antennas" className="scroll-mt-24">
          <SectionCard
            title="Antenas volantes"
            eyebrow="Acompanhe a antena e a sala atendida"
            defaultExpanded
            action={<span className="rounded-full bg-[hsl(var(--accent)/.2)] px-3 py-1.5 text-xs font-semibold text-[hsl(34_60%_32%)]">{mobilePoints.length} cadastradas</span>}
          >
          {filtered.length === 0 ? (
            <EmptyState
              title="Nenhuma antena volante cadastrada"
              message="Use o botão Nova antena volante para cadastrar uma antena."
            />
          ) : (
            <div className="divide-y divide-[hsl(var(--border))]">
              {filtered.map((point) => (
                <button
                  type="button"
                  key={point.id}
                  onClick={() => setSelected(point.id)}
                  className={cx(
                    "flex w-full items-start gap-4 px-5 py-5 text-left transition-colors hover:bg-[hsl(var(--muted)/.35)] sm:px-6",
                    selected === point.id && "bg-[hsl(var(--primary)/.06)]",
                  )}
                  data-testid={`row-wifi-${point.id}`}
                >
                  <span
                    className={cx(
                      "grid h-10 w-10 shrink-0 place-items-center rounded-xl",
                      point.type === "Antena volante"
                        ? "bg-[hsl(var(--accent)/.2)] text-[hsl(34_60%_32%)]"
                        : "bg-[hsl(var(--primary)/.1)] text-[hsl(var(--primary))]",
                    )}
                  >
                    {point.type === "Antena volante" ? (
                      <Router size={18} />
                    ) : (
                      <Wifi size={18} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-semibold">
                        {point.name}
                      </p>
                      <StatusPill status={point.status} />
                    </div>
                    <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                      {point.point} · {point.type}
                    </p>
                    <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                      {point.location}{point.rack ? ` · ${point.rack}` : ""}
                    </p>
                    <p className={cx("mt-2 text-xs font-semibold", point.assignedRoom ? "text-[hsl(var(--primary))]" : "text-[hsl(var(--muted-foreground))]")}>
                      {point.assignedRoom ? `Sala atendida: ${point.assignedRoom} · ${point.point}` : `Sem sala atendida · ${point.point}`}
                    </p>
                    {point.attendedRoom && !point.assignedRoom && (
                      <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                        Última sala atendida: {point.attendedRoom}
                      </p>
                    )}
                    {point.observations && (
                      <p className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                        {point.observations}
                      </p>
                    )}
                  </div>
                  <ChevronRight
                    size={16}
                    className="mt-2 text-[hsl(var(--muted-foreground))]"
                  />
                </button>
              ))}
            </div>
          )}
          </SectionCard>
        </div>
        <div id="wifi-rooms" className="scroll-mt-24">
          <SectionCard
            title={activePoint ? activePoint.point : "Salas e cobertura"}
            defaultExpanded
            eyebrow={
              activePoint ? activePoint.name : "Organize as salas por cobertura"
            }
          >
          {activePoint ? (
            <div className="space-y-5 p-5 sm:p-6">
              <div className="rounded-xl bg-[hsl(var(--muted)/.5)] p-4">
                <p className="text-xs font-bold uppercase tracking-[.1em] text-[hsl(var(--muted-foreground))]">
                  Identificação operacional
                </p>
                <p className="mt-2 text-sm font-semibold">
                  {activePoint.location}
                </p>
                <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                  {activePoint.rack || "Rack não informado"}
                </p>
                {activePoint.attendedRoom && (
                  <p className="mt-2 text-xs font-semibold text-[hsl(var(--primary))]">
                    Sala atendida: {activePoint.attendedRoom}
                  </p>
                )}
                {activePoint.observations && (
                  <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">
                    {activePoint.observations}
                  </p>
                )}
              </div>
              <Field label="Status do ponto">
                <select
                  value={activePoint.status}
                  onChange={(event) =>
                    updateWifiPointStatus(
                      activePoint.id,
                      event.target.value as
                        "Disponível" | "Em uso" | "Em manutenção",
                    )
                  }
                  className={inputClass}
                  disabled={readOnly}
                  data-testid={`select-wifi-status-${activePoint.id}`}
                >
                  <option>Disponível</option>
                  <option>Em uso</option>
                  <option>Em manutenção</option>
                </select>
              </Field>
              {activePoint.type === "Antena volante" && (
                <Field
                  label="Sala atendida agora"
                  hint="A antena volta para Disponível quando a sala é removida."
                >
                  <select
                    value={activePoint.assignedRoom ?? ""}
                    onChange={(event) =>
                      assignMobileAntenna(
                        activePoint.id,
                        event.target.value || undefined,
                      )
                    }
                    className={inputClass}
                    disabled={readOnly}
                    data-testid={`select-wifi-room-${activePoint.id}`}
                  >
                    <option value="">Nenhuma sala</option>
                    {mobileRoomOptions.map((room) => (
                      <option key={room} value={room}>
                        {room}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {!readOnly && activePoint.type === "Antena volante" && (
                  <div className="flex flex-wrap gap-2">
                    {!readOnly && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setEditingAntenna(activePoint.id);
                          setNewAntenna({
                            name: activePoint.name,
                            point: activePoint.point,
                            rack: activePoint.rack ?? "",
                            observations: activePoint.observations ?? "",
                          });
                          setAntennaError("");
                        }}
                      >
                        <Pencil size={14} /> Editar antena
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-[hsl(var(--destructive))] hover:text-[hsl(var(--destructive))]"
                      onClick={() => {
                        if (window.confirm(`Excluir ${activePoint.name}?`)) {
                          deleteWifiPoint(activePoint.id);
                          setSelected(null);
                        }
                      }}
                      data-testid={`button-delete-wifi-${activePoint.id}`}
                    >
                      <Trash2 size={14} /> Excluir antena volante
                    </Button>
                  </div>
                )}
            </div>
          ) : (
            <div className="p-5 sm:p-6">
              <div className="relative mb-4">
                <Search
                  size={15}
                  className="absolute left-3 top-3 text-[hsl(var(--muted-foreground))]"
                />
                <input
                  type="search"
                  value={roomSearch}
                  onChange={(event) => setRoomSearch(event.target.value)}
                  className={cx(inputClass, "pl-9")}
                  placeholder="Buscar por sala..."
                  aria-label="Buscar por sala"
                  data-testid="input-search-wifi-room"
                />
              </div>
              <div id="wifi-rooms-without-coverage" className="scroll-mt-24 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/.25)] p-1">
                <div className="grid grid-cols-2 gap-1">
                  {([
                    ["fixed", "Salas com Wi‑Fi", Wifi, roomsWithWifi.length],
                    ["mobile", "Salas sem cobertura fixa", WifiOff, roomsWithoutWifi.length],
                  ] as const).map(([value, label, Icon, count]) => (
                    <button
                      type="button"
                      key={value}
                      onClick={() => setRoomTab(value)}
                      className={cx(
                        "flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors",
                        roomTab === value
                          ? "bg-[hsl(var(--card))] text-[hsl(var(--foreground))] shadow-sm"
                          : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]",
                      )}
                      data-testid={`tab-wifi-rooms-${value}`}
                    >
                      <Icon size={14} />
                      <span>{label}</span>
                      <span className="rounded-full bg-[hsl(var(--muted))] px-1.5 py-0.5 text-[10px]">{count}</span>
                    </button>
                  ))}
                </div>
              </div>
              {roomTab === "mobile" && (
                <p className="mt-4 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                  Salas sem cobertura fixa. Ao criar uma reserva, o sistema avisará que será necessário levar uma antena volante.
                </p>
              )}
              <div className="mt-4 space-y-2">
                {visibleRoomList.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[hsl(var(--border))] p-5 text-center text-xs text-[hsl(var(--muted-foreground))]">
                    Nenhuma sala nesta aba.
                  </div>
                ) : visibleRoomList.map((room) => {
                  const assignedPoints = wifiPoints.filter((point) => point.assignedRoom === room.room);
                  const availablePoints = wifiPoints.filter(
                    (point) => point.type === "Ponto fixo" && (!point.assignedRoom || point.assignedRoom === room.room),
                  );
                  const startEdit = (point?: typeof wifiPoints[number]) => {
                    setEditingPointId(point?.id ?? null);
                    setEditingRoom(room.room);
                    setDraftPoint({ name: point?.name ?? room.room, point: point?.point ?? "", rack: point?.rack ?? "", observations: point?.observations ?? "" });
                  };
                  return (
                  <div
                    key={room.room}
                    className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 text-sm"
                  >
                    {room.hasWifi ? <Wifi size={16} className="shrink-0 text-[hsl(var(--primary))]" /> : <WifiOff size={16} className="shrink-0 text-[hsl(34_60%_32%)]" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{room.room}</p>
                      {assignedPoints.map((assignedPoint) => (
                        <div key={assignedPoint.id} className="mt-1 space-y-0.5 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">
                          <p className="break-words"><span className="font-medium text-[hsl(var(--muted-foreground))]">Ponto:</span>{" "}{assignedPoint.point}</p>
                          {assignedPoint.rack && <p className="break-words"><span className="font-medium text-[hsl(var(--muted-foreground))]">Rack:</span>{" "}{assignedPoint.rack}</p>}
                          {assignedPoint.observations && <p className="break-words"><span className="font-medium text-[hsl(var(--muted-foreground))]">Observações:</span>{" "}{assignedPoint.observations}</p>}
                        </div>
                      ))}
                    </div>
                    <Button type="button" size="sm" variant="ghost" disabled={readOnly} onClick={() => startEdit(assignedPoints[0])} className="shrink-0" data-testid={`button-edit-wifi-room-${room.room.replaceAll(" ", "-")}`}>
                      <Pencil size={14} /> Editar
                    </Button>
                    {room.hasWifi && (
                      <Button type="button" size="sm" variant="ghost" disabled={readOnly} onClick={() => startEdit()} className="shrink-0">
                        <Plus size={14} /> Adicionar ponto
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="max-w-full shrink-0"
                      disabled={readOnly}
                      onClick={() => toggleRoomWifi(room.room)}
                      data-testid={`button-move-wifi-room-${room.room.replaceAll(" ", "-")}`}
                    >
                      {room.hasWifi ? "Mover para sem cobertura" : "Mover para com Wi‑Fi"}
                    </Button>
                    {editingRoom === room.room && (
                      <div className="basis-full min-w-0 border-t border-[hsl(var(--border))] pt-3">
                        <div className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1.4fr_auto]">
                        <select
                          value={editingPointId ?? ""}
                          onChange={(event) => {
                            const point = wifiPoints.find((item) => item.id === event.target.value);
                            setEditingPointId(point?.id ?? null);
                            setDraftPoint({
                              name: point?.name ?? room.room,
                              point: point?.point ?? "",
                              rack: point?.rack ?? "",
                              observations: point?.observations ?? "",
                            });
                          }}
                          className={`${inputClass} h-9 min-w-0 text-xs`}
                          aria-label={`Selecionar ponto da ${room.room}`}
                        >
                          <option value="">Novo ponto</option>
                          {availablePoints.map((point) => (
                            <option key={point.id} value={point.id}>
                              {point.point} · {point.name}
                            </option>
                          ))}
                        </select>
                        <input value={draftPoint.name} onChange={(event) => setDraftPoint({ ...draftPoint, name: event.target.value })} className={`${inputClass} h-9 min-w-0 text-xs`} placeholder="Nome do ponto" />
                        <input value={draftPoint.point} onChange={(event) => setDraftPoint({ ...draftPoint, point: event.target.value })} className={`${inputClass} h-9 min-w-0 text-xs`} placeholder="Ponto" />
                        <input value={draftPoint.rack} onChange={(event) => setDraftPoint({ ...draftPoint, rack: event.target.value })} className={`${inputClass} h-9 min-w-0 text-xs`} placeholder="Rack (opcional)" />
                        <input value={draftPoint.observations} onChange={(event) => setDraftPoint({ ...draftPoint, observations: event.target.value })} className={`${inputClass} h-9 min-w-0 text-xs`} placeholder="Observações: switch, ponto..." />
                        <IconButton
                          label="Cancelar edição do ponto"
                          onClick={() => {
                            setEditingRoom(null);
                            setEditingPointId(null);
                          }}
                        >
                          <X size={15} />
                        </IconButton>
                        <Button type="button" size="sm" className="w-full lg:w-auto" disabled={!draftPoint.name.trim() || !draftPoint.point.trim()} onClick={() => {
                          const data = { name: draftPoint.name.trim(), point: draftPoint.point.trim(), rack: draftPoint.rack.trim() || undefined, observations: draftPoint.observations.trim() || undefined };
                          const pointToUpdate = wifiPoints.find((point) => point.id === editingPointId);
                          if (pointToUpdate) {
                            updateWifiPoint(pointToUpdate.id, { ...data, assignedRoom: room.room });
                          } else {
                            addWifiPoint({
                              ...data,
                              type: "Ponto fixo",
                              location: room.room,
                              status: "Disponível",
                              assignedRoom: room.room,
                            });
                          }
                          setEditingRoom(null);
                          setEditingPointId(null);
                        }}><Save size={14} /> Salvar</Button>
                        {editingPointId && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="w-full text-[hsl(var(--destructive))] hover:text-[hsl(var(--destructive))] lg:w-auto"
                            onClick={() => {
                              const pointToDelete = wifiPoints.find((point) => point.id === editingPointId);
                              if (pointToDelete && window.confirm(`Excluir o ponto ${pointToDelete.point}?`)) {
                                deleteWifiPoint(pointToDelete.id);
                                setEditingRoom(null);
                                setEditingPointId(null);
                              }
                            }}
                          >
                            <Trash2 size={14} /> Excluir ponto
                          </Button>
                        )}
                        </div>
                      </div>
                    )}
                  </div>
                );
                })}
              </div>
            </div>
          )}
          </SectionCard>
        </div>
      </div>
      {(newAntennaOpen || editingAntenna) && (
        <Modal
          title={editingAntenna ? "Editar antena volante" : "Nova antena volante"}
          onClose={() => {
            setNewAntennaOpen(false);
            setEditingAntenna(null);
            setAntennaError("");
          }}
        >
          <form className="space-y-4 p-5" onSubmit={(event) => {
            event.preventDefault();
            const name = newAntenna.name.trim();
            const point = newAntenna.point.trim();
            if (!name || !point) {
              setAntennaError("Informe o nome da antena e a nomenclatura do ponto.");
              return;
            }
            const data = {
              name,
              point,
              rack: newAntenna.rack.trim() || undefined,
              observations: newAntenna.observations.trim() || undefined,
            };
            if (editingAntenna) {
              updateWifiPoint(editingAntenna, data);
            } else {
              addWifiPoint({ ...data, type: "Antena volante", location: "Armário de conectividade", status: "Disponível" });
            }
            setNewAntenna({ name: "", point: "", rack: "", observations: "" });
            setAntennaError("");
            setNewAntennaOpen(false);
            setEditingAntenna(null);
          }}>
            <Field label="Nome da antena"><input required autoFocus value={newAntenna.name} onChange={(event) => setNewAntenna({ ...newAntenna, name: event.target.value })} className={inputClass} placeholder="Ex.: Antena volante 03" /></Field>
            <Field label="Ponto"><input required value={newAntenna.point} onChange={(event) => setNewAntenna({ ...newAntenna, point: event.target.value })} className={inputClass} placeholder="Ex.: Antena AV-03" /></Field>
            <Field label="Rack (opcional)"><input value={newAntenna.rack} onChange={(event) => setNewAntenna({ ...newAntenna, rack: event.target.value })} className={inputClass} placeholder="Ex.: Armário móvel · porta 03" /></Field>
            <Field label="Observações" hint="Informe rack, switch, porta e ponto de rede."><textarea value={newAntenna.observations} onChange={(event) => setNewAntenna({ ...newAntenna, observations: event.target.value })} className={`${inputClass} h-20 resize-none py-2`} placeholder="Ex.: Switch SW-02 · porta 18 · ponto de rede P-18" /></Field>
            {antennaError && <p className="rounded-lg bg-[hsl(var(--destructive)/.1)] p-3 text-xs font-semibold text-[hsl(var(--destructive))]">{antennaError}</p>}
            <div className="flex items-center justify-end gap-2">
              <IconButton
                label="Cancelar cadastro da antena"
                onClick={() => {
                  setNewAntennaOpen(false);
                  setEditingAntenna(null);
                  setAntennaError("");
                }}
              >
                <X size={15} />
              </IconButton>
              <Button type="submit"><Save size={14} /> {editingAntenna ? "Salvar alterações" : "Criar antena"}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function HistoryPage() {
  const { movements, reservations, carts = [] } = useCampusData();
  const [storedEvents, setStoredEvents] = useState<SavedHistoryEvent[]>([]);
  const [historyLoadError, setHistoryLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("Todos");
  const [period, setPeriod] = useState("Todos");
  const [profile, setProfile] = useState("Todos");
  const [person, setPerson] = useState("Todos");
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [exported, setExported] = useState(false);
  const types = ["Todos", "Reservas", "Aulas", "Equipamento", "Wi-Fi", "Movimentação"];
  type HistoryEvent = { id: string | number; time: string; date: string; title: string; detail: string; type: string; tone: string; person?: string; profile?: "Professor" | "Funcionário/Autorizado" | "TI"; entityKeys?: string[] };
  useEffect(() => {
    let active = true;
    const refreshHistory = () => {
      void loadSharedHistory()
        .then((events) => {
          if (!active) return;
          setStoredEvents(events);
          setHistoryLoadError(null);
        })
        .catch((error: unknown) => {
          if (!active) return;
          setHistoryLoadError(
            error instanceof Error
              ? `Não foi possível carregar o histórico salvo: ${error.message}`
              : "Não foi possível carregar o histórico salvo.",
          );
        });
    };
    refreshHistory();
    const interval = window.setInterval(refreshHistory, 30_000);
    window.addEventListener("focus", refreshHistory);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshHistory);
    };
  }, []);
  const formatHistoryDate = (value: string) => {
    const date = new Date(`${value}T12:00:00`);
    if (Number.isNaN(date.getTime())) return "Data indisponível";
    return new Intl.DateTimeFormat("pt-BR", {
      weekday: "short",
      day: "2-digit",
      month: "long",
      year: "numeric",
    }).format(date);
  };
  const reservationHistory: HistoryEvent[] = reservations.map((reservation) => {
    const isReserveChromebooks = reservation.kind === "Reserva";
    const assignedUnits = reservation.reservedChromebooks?.join(", ");
    return {
      id: `reservation-${reservation.id}`,
      time: reservation.start,
      date: reservation.date,
      title: isReserveChromebooks
        ? `Chromebooks de reserva ${reservation.status.toLocaleLowerCase("pt-BR")}`
        : `Aula ${reservation.status.toLocaleLowerCase("pt-BR")}`,
      detail: isReserveChromebooks
        ? `${reservation.quantity} Chromebook${reservation.quantity === 1 ? "" : "s"}${assignedUnits ? ` · Unidades: ${assignedUnits}` : ""} · Professor: ${reservation.teacher}`
        : `${reservation.className} · ${reservation.room} · ${reservation.cart} · Professor: ${reservation.teacher}`,
      type: isReserveChromebooks ? "Reserva" : "Aula",
      tone: reservation.status === "Concluída" ? "good" : "neutral",
      person: reservation.teacher,
      profile: "Professor",
      entityKeys: [`reservation:${reservation.id}`],
    };
  });
  const reserveAssignmentHistory: HistoryEvent[] = carts.flatMap((cart) => {
    const groups = new Map<string, {
      date: string;
      start: string;
      teacher: string;
      personType?: "Professor" | "Funcionário/Autorizado";
      units: string[];
    }>();
    Object.entries(cart.reserveAssignments ?? {}).forEach(([unit, assignment]) => {
      const start = assignment.start?.slice(0, 5) ?? "";
      const key = [
        normalizeTeacherName(assignment.teacher),
        assignment.date,
        start,
        assignment.personType ?? "",
      ].join("\u0000");
      const group = groups.get(key) ?? {
        date: assignment.date,
        start,
        teacher: assignment.teacher,
        personType: assignment.personType,
        units: [],
      };
      group.units.push(unit);
      groups.set(key, group);
    });
    return [...groups.values()].map((assignment) => ({
      id: `reserve-assignment-${cart.id}-${assignment.date}-${assignment.start || "no-time"}-${assignment.personType ?? "unknown"}-${normalizeTeacherName(assignment.teacher).replace(/[^a-z0-9]+/g, "-")}`,
      time: assignment.start,
      date: assignment.date,
      title: "Chromebooks de reserva atribuídos",
      detail: `${cart.name} · Chromebooks: ${assignment.units.sort((first, second) => first.localeCompare(second, "pt-BR", { numeric: true })).join(", ")}`,
      type: "Reserva",
      tone: "neutral",
      person: assignment.teacher,
      profile: assignment.personType,
      entityKeys: assignment.units.map((unit) => `reserve-assignment:${cart.id}:${unit}`),
    }));
  });
  const movementHistory: HistoryEvent[] = movements.flatMap((movement) => {
    const reservation = reservations.find((item) => item.id === movement.reservationId);
    if (!reservation) return [];
    const eventDate = (value?: string) => {
      if (!value) return reservation.date;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return reservation.date;
      const pad = (part: number) => String(part).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };
    const eventPerson = (value?: string) => value ?? reservation.teacher;
    const events: HistoryEvent[] = [];
    if (movement.movedAt) {
      events.push({
        id: `movement-${movement.reservationId}-moved`,
        time: new Date(movement.movedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        date: eventDate(movement.movedAt),
        title: movement.movedLate ? "Carrinho movido com atraso" : "Carrinho em movimentação",
        detail: `${reservation.cart} · ${reservation.room} · Movido por: ${movement.movedBy ?? "TI"}`,
        type: "Movimentação",
        tone: "warm",
        person: eventPerson(movement.movedBy),
        profile: "TI",
        entityKeys: [`movement:${movement.reservationId}:moved`],
      });
    }
    if (movement.completedAt) {
      events.push({
        id: `movement-${movement.reservationId}-completed`,
        time: new Date(movement.completedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        date: eventDate(movement.completedAt),
        title: "Movimentação concluída",
        detail: movement.autoCompleted
          ? `${reservation.cart} · ${reservation.room} · Movido automaticamente`
          : `${reservation.cart} · ${reservation.room} · Concluído por: ${movement.completedBy ?? "TI"}`,
        type: "Movimentação",
        tone: "good",
        person: eventPerson(movement.completedBy),
        profile: "TI",
        entityKeys: [`movement:${movement.reservationId}:completed`],
      });
    }
    if (movement.notReceivedAt) {
      events.push({
        id: `movement-${movement.reservationId}-not-received`,
        time: new Date(movement.notReceivedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        date: eventDate(movement.notReceivedAt),
        title: "Professor informou que não recebeu",
        detail: `${reservation.cart} · ${reservation.room} · Professor: ${reservation.teacher}`,
        type: "Movimentação",
        tone: "bad",
        person: reservation.teacher,
        profile: "Professor",
        entityKeys: [`movement:${movement.reservationId}:not-received`],
      });
    }
    if (movement.notAttendedAt) {
      events.push({
        id: `movement-${movement.reservationId}-not-attended`,
        time: new Date(movement.notAttendedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        date: eventDate(movement.notAttendedAt),
        title: "Movimentação não atendida",
        detail: `${reservation.cart} · ${reservation.room} · O carrinho não foi movimentado no horário da aula.`,
        type: "Movimentação",
        tone: "bad",
        person: reservation.teacher,
        profile: "TI",
        entityKeys: [`movement:${movement.reservationId}:not-attended`],
      });
    }
    if (movement.requestAgainAt) {
      events.push({
        id: `movement-${movement.reservationId}-request-again`,
        time: new Date(movement.requestAgainAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        date: eventDate(movement.requestAgainAt),
        title: "Professor pediu nova movimentação",
        detail: `${reservation.cart} · ${reservation.room} · Solicitação ${movement.requestCount}x`,
        type: "Movimentação",
        tone: "warm",
        person: reservation.teacher,
        profile: "Professor",
        entityKeys: [`movement:${movement.reservationId}:request-again`],
      });
    }
    if (movement.confirmedAt) {
      events.push({
        id: `movement-${movement.reservationId}-confirmed`,
        time: new Date(movement.confirmedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        date: eventDate(movement.confirmedAt),
        title: "Recebimento confirmado pelo professor",
        detail: `${reservation.cart} · ${reservation.room} · Confirmado por: ${movement.confirmedBy ?? reservation.teacher}`,
        type: "Movimentação",
        tone: "good",
        person: eventPerson(movement.confirmedBy),
        profile: "Professor",
        entityKeys: [`movement:${movement.reservationId}:confirmed`],
      });
    }
    return events;
  });
  const persistedEntityKeys = new Set(storedEvents.flatMap((event) => event.entityKeys ?? []));
  const legacyEvents: HistoryEvent[] = [
    ...reservationHistory,
    ...reserveAssignmentHistory,
    ...movementHistory,
  ].filter((event) =>
    !(event.entityKeys ?? []).some((key) => persistedEntityKeys.has(key)),
  );
  const historyEvents: HistoryEvent[] = [
    ...storedEvents,
    ...legacyEvents,
  ].sort(
    (first, second) =>
      second.date.localeCompare(first.date) ||
      second.time.localeCompare(first.time),
  );
  const localToday = (() => {
    const date = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  })();
  const periodStart = (() => {
    if (period === "Todos") return undefined;
    const date = new Date(`${localToday}T12:00:00`);
    if (period === "Mês") return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`;
    if (period === "Semana") date.setDate(date.getDate() - 6);
    return dateToISO(date);
  })();
  const filtered = historyEvents.filter(
    (event) =>
      (type === "Todos" || (type === "Reservas" ? event.type === "Reserva" : type === "Aulas" ? event.type === "Aula" : event.type === type)) &&
      (profile === "Todos" || event.profile === profile) &&
      (person === "Todos" || event.person === person) &&
      (!periodStart || event.date >= periodStart) &&
      (period !== "Dia" || event.date === localToday) &&
      (event.person ?? "").toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="animate-rise space-y-7">
      <PageHeader
        eyebrow="Rastro da operação"
        title="Histórico"
        description="Tudo que aconteceu com as reservas, equipamentos e conectividade do colégio."
        action={
          <Button
            variant="secondary"
            onClick={() => {
              setExported(true);
              window.setTimeout(() => setExported(false), 2200);
            }}
            data-testid="button-export-history"
          >
            <Download size={15} />{" "}
            {exported ? "Arquivo preparado" : "Exportar registro"}
          </Button>
        }
      />
      <SectionCard defaultExpanded>
        <div className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/.18)] p-4 sm:p-5">
          <div className="relative">
            <Search
              size={15}
              className="absolute left-3 top-3 text-[hsl(var(--muted-foreground))]"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className={cx(inputClass, "pl-9")}
              placeholder="Buscar pelo nome da pessoa..."
              data-testid="input-search-history"
            />
          </div>
          {historyLoadError && (
            <p className="mt-2 text-xs font-medium text-[hsl(var(--destructive))]" role="alert">
              {historyLoadError}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-1">
              <span className="px-2 text-[10px] font-bold uppercase tracking-[.12em] text-[hsl(var(--muted-foreground))]">Período</span>
              {["Todos", "Dia", "Semana", "Mês"].map((item) => (
                <button type="button" key={item} onClick={() => setPeriod(item)} className={cx("rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors", period === item ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))] shadow-sm" : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]")} data-testid={`button-filter-period-${item.toLowerCase()}`}>{item}</button>
              ))}
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-1">
              <span className="px-2 text-[10px] font-bold uppercase tracking-[.12em] text-[hsl(var(--muted-foreground))]">Perfil</span>
              {["Todos", "Professor", "Funcionário/Autorizado", "TI"].map((item) => (
                <button type="button" key={item} onClick={() => { setProfile(item); setPerson("Todos"); }} className={cx("rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors", profile === item ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))] shadow-sm" : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]")} data-testid={`button-filter-profile-${item.toLowerCase()}`}>{item === "Professor" ? "Professores" : item}</button>
              ))}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[10px] font-bold uppercase tracking-[.12em] text-[hsl(var(--muted-foreground))]">Tipo</span>
            {types.map((item) => (
              <button
                type="button"
                key={item}
                onClick={() => setType(item)}
                className={cx(
                  "whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                  type === item
                    ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))] shadow-sm"
                    : "border-transparent bg-[hsl(var(--card))] text-[hsl(var(--muted-foreground))] hover:border-[hsl(var(--border))]",
                )}
                data-testid={`button-filter-history-${item.toLowerCase().replaceAll("-", "")}`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[hsl(var(--border))] px-4 py-3 sm:px-5">
          <p className="text-xs text-[hsl(var(--muted-foreground))]" role="status" data-testid="history-results-count">
            {filtered.length} {filtered.length === 1 ? "atividade encontrada" : "atividades encontradas"}
          </p>
          <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
            <Clock3 size={13} /> Mais recentes primeiro
          </p>
        </div>
        {filtered.length === 0 ? (
          <EmptyState
            title="Nenhuma atividade encontrada"
            message="Tente remover filtros ou buscar por outro termo."
          />
        ) : (
          <div className="space-y-3 bg-[hsl(var(--muted)/.14)] p-3 sm:p-5">
            {filtered.map((event) => (
              <div
                key={event.id}
                className="group flex gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 shadow-sm transition-shadow hover:shadow-md sm:gap-4 sm:p-4"
                data-testid={`row-history-${event.id}`}
              >
                <div className="flex w-[88px] shrink-0 flex-col items-start gap-1.5 border-r border-[hsl(var(--border))] pr-3 sm:w-32">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-[hsl(var(--primary)/.08)] px-2 py-1 text-[10px] font-semibold capitalize text-[hsl(var(--primary))] sm:text-xs" data-testid={`date-history-${event.id}`}>
                    <CalendarDays size={12} className="shrink-0" />
                    {formatHistoryDate(event.date)}
                  </span>
                  <span className="inline-flex items-center gap-1 font-data text-xs font-bold text-[hsl(var(--foreground))]">
                    <Clock3 size={12} className="text-[hsl(var(--muted-foreground))]" />
                    {event.time || "Horário não informado"}
                  </span>
                </div>
                <div
                  className={cx(
                    "grid h-9 w-9 shrink-0 place-items-center rounded-xl",
                    event.tone === "neutral" && "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]",
                    event.tone === "good" &&
                      "bg-[hsl(var(--primary)/.12)] text-[hsl(var(--primary))]",
                    event.tone === "warm" &&
                      "bg-[hsl(var(--accent)/.18)] text-[hsl(34_60%_32%)]",
                    event.tone === "bad" &&
                      "bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]",
                  )}
                >
                  {event.type === "Wi-Fi" ? (
                    <Wifi size={16} />
                  ) : event.type === "Reserva" ? (
                    <CalendarDays size={16} />
                  ) : event.type === "Movimentação" ? (
                    <Activity size={16} />
                  ) : (
                    <Laptop size={16} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">{event.title}</p>
                    <span className="rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--muted)/.45)] px-2 py-0.5 text-[10px] font-semibold text-[hsl(var(--muted-foreground))]">
                      {event.type}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                    {event.detail}
                  </p>
                  {event.person && (
                    <p className="mt-2 text-[10px] font-semibold text-[hsl(var(--muted-foreground))]">
                      {event.profile ?? "Pessoa"} · {event.person}
                    </p>
                  )}
                </div>
                <div className="relative shrink-0">
                  <button type="button" className="rounded-lg p-1.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]" aria-label={`Opções de ${event.title}`} onClick={() => setActiveMenu(activeMenu === String(event.id) ? null : String(event.id))} data-testid={`button-history-menu-${event.id}`}>
                    <MoreHorizontal size={17} />
                  </button>
                  {activeMenu === String(event.id) && (
                    <div className="absolute right-0 top-9 z-10 w-44 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-1.5 shadow-lg">
                      <button type="button" className="w-full rounded-lg px-3 py-2 text-left text-xs font-semibold hover:bg-[hsl(var(--muted))]" onClick={() => { setQuery(event.title); setActiveMenu(null); }}>Filtrar este evento</button>
                      {event.person && <button type="button" className="w-full rounded-lg px-3 py-2 text-left text-xs font-semibold hover:bg-[hsl(var(--muted))]" onClick={() => { setPerson(event.person ?? "Todos"); setActiveMenu(null); }}>Ver por esta pessoa</button>}
                      <button type="button" className="w-full rounded-lg px-3 py-2 text-left text-xs font-semibold hover:bg-[hsl(var(--muted))]" onClick={() => { setType(event.type === "Reserva" ? "Reservas" : event.type === "Aula" ? "Aulas" : event.type); setActiveMenu(null); }}>Ver por tipo</button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
