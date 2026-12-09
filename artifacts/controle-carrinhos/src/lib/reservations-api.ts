import { type Reservation, type Segment } from "@/lib/campus-data";

const refreshReservationsEvent = "controle-carrinhos:refresh-reservations";

export const requestSharedReservationsRefresh = () =>
  new Promise<void>((resolve) => {
    window.dispatchEvent(
      new CustomEvent(refreshReservationsEvent, { detail: resolve }),
    );
  });

export const onSharedReservationsRefresh = (
  listener: (complete: () => void) => void,
) => {
  const handleRefresh = (event: Event) => {
    const complete = (event as CustomEvent<() => void>).detail;
    listener(typeof complete === "function" ? complete : () => {});
  };
  window.addEventListener(refreshReservationsEvent, handleRefresh);
  return () => window.removeEventListener(refreshReservationsEvent, handleRefresh);
};

type ReservationRecord = {
  id: number;
  teacherId?: number | null;
  teacherName: string;
  segment: string;
  subject: string;
  className: string;
  room: string;
  period: string;
  scheduledDate: string;
  startTime: string;
  endTime: string;
  cartId: number;
  cartName: string;
  kind: string;
  quantity: number;
  status: string;
};

type CartRecord = { id: number; name: string; code: string };

const requireResponse = async (response: Response) => {
  if (response.ok) return response;
  const body = await response.json().catch(() => null) as { error?: string } | null;
  throw new Error(body?.error ?? `Falha na API (${response.status}).`);
};

const loadSharedCarts = async () => {
  const response = await requireResponse(await fetch("/api/carts", { cache: "no-store" }));
  return response.json() as Promise<CartRecord[]>;
};

const fromRecord = (item: ReservationRecord): Reservation => ({
  id: item.id,
  teacher: item.teacherName,
  ...(typeof item.teacherId === "number"
    ? { teacherAccountId: String(item.teacherId) }
    : {}),
  segment: item.className.trim().toLocaleLowerCase("pt-BR") === "contraturno"
    ? "Contraturno"
    : typeof item.segment === "string" && item.segment.trim() && item.segment.length <= 80
      ? item.segment as Segment
      : "Fundamental 2",
  subject: item.subject,
  className: item.className,
  room: item.room,
  period: item.period === "Tarde" ? "Tarde" : "Manhã",
  date: item.scheduledDate,
  start: item.startTime.slice(0, 5),
  end: item.endTime.slice(0, 5),
  cart: item.kind === "Reserva" ? "Reservas" : item.cartName,
  status: item.status === "Confirmada" || item.status === "Concluída" ? item.status : "Aguardando",
  kind: item.kind === "Reserva" ? "Reserva" : "Aula",
  quantity: item.quantity,
});

export async function loadSharedReservations(): Promise<Reservation[]> {
  const response = await requireResponse(await fetch("/api/reservations", { cache: "no-store" }));
  const records = await response.json() as ReservationRecord[];
  return records.map(fromRecord);
}

const saveSharedReservationWithCarts = async (
  reservation: Omit<Reservation, "id" | "status">,
  id: number | undefined,
  carts: CartRecord[],
): Promise<number> => {
  const cart = carts.find((item) =>
    reservation.kind === "Reserva"
      ? item.code === "A"
      : item.name === reservation.cart,
  );
  if (!cart) throw new Error(`O ${reservation.cart} não foi encontrado na agenda compartilhada.`);

  const response = await requireResponse(await fetch(
    id ? `/api/reservations/${id}` : "/api/reservations",
    {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        teacherName: reservation.teacher,
        ...(reservation.teacherAccountId
          ? { teacherId: reservation.teacherAccountId }
          : {}),
        segment: reservation.segment,
        subject: reservation.subject,
        className: reservation.className,
        room: reservation.room,
        period: reservation.period,
        scheduledDate: reservation.date,
        startTime: reservation.start,
        endTime: reservation.end,
        cartId: cart.id,
        kind: reservation.kind,
        quantity: reservation.quantity,
      }),
    },
  ));
  const saved = await response.json() as { id?: number };
  const savedId = saved.id ?? id;
  if (!Number.isInteger(savedId) || !savedId) {
    throw new Error("A API não confirmou o identificador do agendamento salvo.");
  }
  return savedId;
};

export async function saveSharedReservation(
  reservation: Omit<Reservation, "id" | "status">,
  id?: number,
): Promise<number> {
  return saveSharedReservationWithCarts(reservation, id, await loadSharedCarts());
}

export async function moveSharedReservationsToCart(
  reservations: Reservation[],
): Promise<void> {
  const carts = await loadSharedCarts();
  let movedCount = 0;
  let firstError: unknown;
  for (const reservation of reservations) {
    const { id, status: _status, ...data } = reservation;
    try {
      await saveSharedReservationWithCarts(data, id, carts);
      movedCount += 1;
    } catch (error) {
      firstError ??= error;
    }
  }
  if (movedCount !== reservations.length) {
    const details = firstError instanceof Error
      ? ` ${firstError.message}`
      : "";
    throw new Error(
      `${movedCount} de ${reservations.length} aulas foram salvas; as demais não foram movidas.${details}`,
    );
  }
}

export async function deleteSharedReservation(id: number): Promise<void> {
  await requireResponse(await fetch(`/api/reservations/${id}`, { method: "DELETE" }));
}

export async function clearSharedReservations(): Promise<void> {
  const reservations = await loadSharedReservations();
  await Promise.all(reservations.map((reservation) => deleteSharedReservation(reservation.id)));
}

const reservationKey = (reservation: Reservation) => [
  reservation.teacher,
  reservation.segment,
  reservation.subject,
  reservation.className,
  reservation.room,
  reservation.period,
  reservation.date,
  reservation.start,
  reservation.end,
  reservation.cart,
  reservation.kind,
  reservation.quantity,
].join("\u0000");

export async function replaceSharedReservations(next: Reservation[]): Promise<void> {
  const existing = await loadSharedReservations();
  const nextLessons = next.filter((reservation) => reservation.kind === "Aula");
  const existingKeys = new Set(existing.map(reservationKey));
  const additions = nextLessons.filter((reservation) => !existingKeys.has(reservationKey(reservation)));
  if (additions.length > 0) {
    const carts = await loadSharedCarts();
    let savedCount = 0;
    try {
      for (const reservation of additions) {
        const { id: _id, status: _status, ...data } = reservation;
        await saveSharedReservationWithCarts(data, undefined, carts);
        savedCount += 1;
      }
    } catch (error) {
      const details = error instanceof Error ? ` ${error.message}` : "";
      throw new Error(
        `${savedCount} de ${additions.length} novos agendamentos foram salvos; os existentes foram mantidos.${details}`,
      );
    }
  }

  const nextKeys = new Set(nextLessons.map(reservationKey));
  const obsolete = existing.filter(
    (reservation) => reservation.kind === "Aula" && !nextKeys.has(reservationKey(reservation)),
  );
  try {
    await Promise.all(obsolete.map((reservation) => deleteSharedReservation(reservation.id)));
  } catch (error) {
    const details = error instanceof Error ? ` ${error.message}` : "";
    throw new Error(
      `Os novos agendamentos foram salvos, mas não foi possível concluir a remoção dos antigos.${details}`,
    );
  }
}
