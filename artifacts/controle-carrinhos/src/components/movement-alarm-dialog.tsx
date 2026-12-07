import { ChevronLeft, ChevronRight } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/app-ui";

interface MovementAlarmDialogProps {
  now: number | Date;
  description: string;
  start: string;
  end: string;
  cart: string;
  className: string;
  room: string;
  teacher: string;
  actor: string;
  isEarlyReminder?: boolean;
  queue?: { current: number; total: number };
  previousRoom?: string;
  testId?: string;
  onAcknowledge: () => void;
  onMove: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
}

export function MovementAlarmDialog({
  now,
  description,
  start,
  end,
  cart,
  className,
  room,
  teacher,
  actor,
  isEarlyReminder = false,
  queue,
  previousRoom,
  testId,
  onAcknowledge,
  onMove,
  onPrevious,
  onNext,
}: MovementAlarmDialogProps) {
  const id = useId();
  const hasQueue = !isEarlyReminder && (queue?.total ?? 0) > 1;
  const hasPreviousRoom = Boolean(previousRoom);
  const dialogHeight = hasPreviousRoom ? "h-[378px]" : "h-[350px]";
  const cardHeight = hasPreviousRoom ? "h-[184px]" : "h-[156px]";
  const actionTop = hasPreviousRoom ? "top-[319px]" : "top-[291px]";
  const actionLayout = hasQueue
    ? "grid grid-cols-[44px_44px_149fr_153fr]"
    : isEarlyReminder
      ? "flex justify-center"
      : "grid grid-cols-[202fr_206fr]";

  return (
    <section
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={`operator-alarm-title-${id}`}
      aria-describedby={`operator-alarm-description-${id}`}
      data-testid={testId}
      className={`relative ${dialogHeight} max-h-[calc(100dvh_-_32px)] w-full max-w-[456px] overflow-y-auto overflow-x-hidden rounded-[28px] border border-[#d7e4f6] bg-[linear-gradient(135deg,#eaf3ff_0%,#dfeeff_28%,#ffffff_100%)] text-slate-800 shadow-[0_28px_90px_rgba(4,20,45,0.45)]`}
    >
      <p className="absolute left-5 right-5 top-[14px] h-[42px] text-center font-data text-4xl font-semibold leading-[42px] tracking-tight text-[#0f2340]">
        {new Date(now).toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })}
      </p>
      <h2
        id={`operator-alarm-title-${id}`}
        className="absolute left-5 right-5 top-[60px] m-0 h-[30px] text-center text-[22px] font-black leading-[30px] text-[#0f2340]"
      >
        Alarme de movimentação
      </h2>
      <p
        id={`operator-alarm-description-${id}`}
        className="absolute left-5 right-5 top-[92px] h-5 text-center text-[13px] leading-5 text-slate-600"
      >
        {description}
      </p>
      <div
        className={`absolute left-5 right-5 top-[122px] ${cardHeight} rounded-[22px] border border-[#bfd6f6] bg-white p-4`}
      >
        <p className="absolute left-4 top-[10px] h-[18px] text-[10px] font-bold uppercase leading-[18px] tracking-[0.24em] text-[#2f5e8f]">
          Agendamento
        </p>
        {hasQueue && queue && (
          <span className="absolute right-4 top-[10px] h-[18px] text-right text-[10px] font-bold leading-[18px] text-[#2f5e8f]">
            Movimentação {queue.current} de {queue.total}
          </span>
        )}
        <div className="absolute left-4 top-[34px] flex h-[29px] items-center gap-[6px] whitespace-nowrap">
          <p className="w-[126px] shrink-0 whitespace-nowrap text-[20px] font-black leading-[29px] tracking-[-0.04em] text-[#102b4d]">
            {start}–{end}
          </p>
          <span className="flex h-[23px] w-[86px] shrink-0 items-center justify-center rounded-full border border-[#93c5fd] bg-[linear-gradient(135deg,#eff6ff_0%,#bfdbfe_100%)] text-[10px] font-black uppercase tracking-[0.12em] text-[#1d4ed8]">
            {cart}
          </span>
        </div>
        <p className="absolute left-4 right-4 top-[65px] h-6 text-[15px] font-semibold leading-6 text-slate-800">
          {className}
        </p>
        <p className="absolute left-4 right-4 top-[88px] h-[22px] text-[13px] font-medium leading-[22px] text-slate-700">
          {room} · {teacher}
        </p>
        <p className="absolute left-4 right-4 top-[111px] h-[34px] text-[11px] leading-[17px] text-slate-500">
          {isEarlyReminder ? (
            <>
              A movimentação estará disponível no horário previsto.
              <br />
              Para mover antes, acesse a Área do TI.
            </>
          ) : (
            <>
              Movimentar como <strong>{actor}</strong>
            </>
          )}
        </p>
        {previousRoom && (
          <p className="absolute left-4 right-4 top-[148px] h-[20px] truncate text-[10px] font-semibold leading-5 text-[#234b79]">
            Último uso do carrinho: {previousRoom}
          </p>
        )}
      </div>
      <div
        className={`absolute left-5 right-5 ${actionTop} h-11 gap-2 ${actionLayout}`}
      >
        {hasQueue && (
          <>
            <button
              type="button"
              onClick={onPrevious}
              className="grid h-11 w-11 place-items-center rounded-[12px] border border-[#cbd5e1] bg-white text-[#174d8d] hover:bg-[#eef6ff]"
              aria-label="Movimentação anterior"
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              onClick={onNext}
              className="grid h-11 w-11 place-items-center rounded-[12px] border border-[#cbd5e1] bg-white text-[#174d8d] hover:bg-[#eef6ff]"
              aria-label="Próxima movimentação"
            >
              <ChevronRight size={20} />
            </button>
          </>
        )}
        <Button
          size="sm"
          variant="secondary"
          className={`h-11 min-h-11 rounded-[12px] border-[#cbd5e1] text-xs ${
            isEarlyReminder ? "w-[190px] max-w-[190px]" : ""
          }`}
          onClick={onAcknowledge}
        >
          OK
        </Button>
        {!isEarlyReminder && (
          <Button
            size="sm"
            className="h-11 min-h-11 rounded-[12px] text-xs"
            onClick={onMove}
          >
            Movimentar
          </Button>
        )}
      </div>
    </section>
  );
}
