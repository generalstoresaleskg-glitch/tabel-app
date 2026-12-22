import Link from "next/link";
import { requireUser } from "@/lib/session";
import { mondayOf, addDays, weekDates, formatDateHuman, todayISO } from "@/lib/dates";
import {
  getScheduleByWeek,
  getShiftsWithDetails,
  getAllActivePoints,
  getAssignableUsers,
  getMissingShiftSlots,
  ShiftRow,
} from "@/lib/schedule-queries";
import {
  createWeek,
  copyPreviousWeek,
  addShift,
  deleteShift,
} from "./actions";
import { checkIn, checkOut, markVisit } from "./attendance-actions";
import { WeekGrid, CellEntry } from "@/components/week-grid";
import { buildUserColorMap } from "@/lib/user-color";

type PointLite = { id: string; name: string };
type AssignableUser = { id: string; name: string; role: string };

// Собираем плоский список смен в структуру "точка -> дата -> список людей",
// сразу упорядочивая обязательные смены (SHIFT) перед визитами (VISIT) —
// именно в таком порядке они должны идти внутри ячейки.
function buildCells(rows: ShiftRow[], viewerId: string): Record<string, Record<string, CellEntry[]>> {
  const result: Record<string, Record<string, CellEntry[]>> = {};
  for (const row of rows) {
    if (!row.user) continue;
    const pointId = row.shift.pointId;
    const date = row.shift.date;
    result[pointId] ??= {};
    result[pointId][date] ??= [];
    result[pointId][date].push({
      shiftId: row.shift.id,
      userId: row.user.id,
      userName: row.user.name,
      userRole: row.user.role,
      type: row.shift.type,
      note: row.shift.note,
      isMe: row.user.id === viewerId,
      attendance: row.attendance
        ? { checkinAt: row.attendance.checkinAt, checkoutAt: row.attendance.checkoutAt }
        : null,
    });
  }
  for (const byDate of Object.values(result)) {
    for (const list of Object.values(byDate)) {
      list.sort((a, b) => (a.type === b.type ? 0 : a.type === "SHIFT" ? -1 : 1));
    }
  }
  return result;
}

async function WeekSection({
  weekStart,
  label,
  readOnly,
  me,
  canManage,
  allPoints,
  assignableUsers,
  userColors,
  today,
}: {
  weekStart: string;
  label: string;
  readOnly: boolean;
  me: { id: string; role: string };
  canManage: boolean;
  allPoints: PointLite[];
  assignableUsers: AssignableUser[];
  userColors: Record<string, string>;
  today: string;
}) {
  const dates = weekDates(weekStart);
  const schedule = await getScheduleByWeek(weekStart);
  const shiftRows = schedule ? await getShiftsWithDetails(schedule.id) : [];
  const cells = buildCells(shiftRows, me.id);
  const missing = schedule ? [...(await getMissingShiftSlots(schedule.id, weekStart))] : [];

  const prevWeekStart = addDays(weekStart, -7);
  const canCopyPrev = canManage && !schedule && !!(await getScheduleByWeek(prevWeekStart));

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <span className="badge-brand">{label}</span>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">
            {formatDateHuman(dates[0])}–{formatDateHuman(dates[6])}
          </h2>
        </div>
      </div>

      {!readOnly && canManage && !schedule && (
        <div className="card-pad flex flex-wrap items-center gap-3">
          <span className="text-sm text-slate-500">Графика на эту неделю ещё нет.</span>
          <form action={createWeek.bind(null, weekStart)}>
            <button className="btn-primary btn-sm">Составить график</button>
          </form>
          {canCopyPrev && (
            <form action={copyPreviousWeek.bind(null, weekStart)}>
              <button className="btn-secondary btn-sm">Скопировать с прошлой недели</button>
            </form>
          )}
        </div>
      )}

      {!readOnly && !schedule && !canManage && (
        <p className="text-sm text-slate-500">График на эту неделю ещё не составлен.</p>
      )}

      {!readOnly && canManage && schedule && (
        <p className="text-sm text-slate-500">
          Нажмите на ячейку, чтобы добавить или убрать человека — сотрудники видят изменения сразу.
        </p>
      )}

      {!readOnly && canManage && missing.length > 0 && (
        <p className="text-sm text-amber-700">
          ⚠ Не хватает обязательного сотрудника на {missing.length}{" "}
          {missing.length === 1 ? "точке/дне" : "точках/днях"} — отмечены жёлтым в таблице ниже.
        </p>
      )}

      {schedule && (
        <WeekGrid
          points={allPoints}
          dates={dates}
          today={today}
          cells={cells}
          missing={readOnly ? [] : missing}
          scheduleId={schedule.id}
          canManage={!readOnly && canManage}
          allowCheckIn={!readOnly}
          assignableUsers={assignableUsers}
          userColors={userColors}
          addShiftAction={!readOnly ? addShift.bind(null, schedule.id) : undefined}
          deleteShiftAction={!readOnly ? deleteShift : undefined}
          checkInAction={!readOnly ? checkIn : undefined}
          checkOutAction={!readOnly ? checkOut : undefined}
          markVisitAction={!readOnly ? markVisit : undefined}
        />
      )}
    </section>
  );
}

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>;
}) {
  const me = await requireUser();
  const { week } = await searchParams;
  const canManage = me.role === "owner" || me.role === "manager";
  const today = todayISO();
  const currentWeekStart = mondayOf(today);
  const nextWeekStart = addDays(currentWeekStart, 7);

  const allPoints = await getAllActivePoints();
  const assignableUsers = await getAssignableUsers();
  // Один цвет на человека на всю страницу (и обе недели, и историю) — иначе
  // при разном порядке пользователей в разных секциях один и тот же человек
  // мог бы окраситься по-разному.
  const userColors = buildUserColorMap(assignableUsers.map((u) => u.id));

  const requestedWeek = week ? mondayOf(week) : null;
  const isHistory = requestedWeek !== null && requestedWeek !== currentWeekStart && requestedWeek !== nextWeekStart;

  if (isHistory) {
    const weekStart = requestedWeek!;
    const weekLabel =
      weekStart < currentWeekStart ? "Прошедшая неделя" : "Будущая неделя";
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <Link href="/schedule" className="btn-secondary btn-sm">
            ← Вернуться к текущей неделе
          </Link>
          <div className="flex gap-2">
            <Link href={`/schedule?week=${addDays(weekStart, -7)}`} className="btn-secondary btn-sm">
              ← Пред. неделя
            </Link>
            <Link href={`/schedule?week=${addDays(weekStart, 7)}`} className="btn-secondary btn-sm">
              След. неделя →
            </Link>
          </div>
        </div>
        <p className="text-sm text-slate-500">
          Просмотр архива — только чтение, без редактирования и отметок.
        </p>
        <WeekSection
          weekStart={weekStart}
          label={weekLabel}
          readOnly
          me={me}
          canManage={canManage}
          allPoints={allPoints}
          assignableUsers={assignableUsers}
          userColors={userColors}
          today={today}
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <WeekSection
        weekStart={currentWeekStart}
        label="Текущая неделя"
        readOnly={false}
        me={me}
        canManage={canManage}
        allPoints={allPoints}
        assignableUsers={assignableUsers}
        userColors={userColors}
        today={today}
      />

      <WeekSection
        weekStart={nextWeekStart}
        label="Следующая неделя"
        readOnly={false}
        me={me}
        canManage={canManage}
        allPoints={allPoints}
        assignableUsers={assignableUsers}
        userColors={userColors}
        today={today}
      />

      <Link href={`/schedule?week=${addDays(currentWeekStart, -7)}`} className="btn-link block text-center">
        Показать прошлые недели →
      </Link>
    </div>
  );
}
