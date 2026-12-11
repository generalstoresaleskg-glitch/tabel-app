// Сотрудники, за чьими чатами бот магазина не следит: все участники рабочей
// группы (по умолчанию «Команда “Ayay kyz”»). Список обновляется сам раз в
// 10 минут — новых сотрудников добавлять руками не нужно.
//
//   STAFF_GROUP_ID — другая группа сотрудников; off — не брать из группы.

const DEFAULT_GROUP = "120363418713267022@g.us";
const KEY = "reply:staff";
const REFRESH_MS = 10 * 60 * 1000;

// Все ключи, под которыми участник может появиться в личных чатах: номер
// телефона и скрытый id (lid) — WhatsApp присылает то одно, то другое.
export async function participantKeys(p, chatRef) {
  const jids = [p.id, p.phoneNumber, p.lid].filter(Boolean);
  const keys = new Set();
  for (const j of jids) {
    const [user, server] = String(j).split("@");
    const id = user.split(":")[0];
    if (server === "s.whatsapp.net") keys.add(id);
    if (server === "lid") keys.add("lid:" + id);
  }
  // Номер не пришёл вместе с участником — спрашиваем соответствие lid → номер.
  for (const j of jids) {
    const ref = await chatRef(j);
    if (ref?.phone) keys.add(ref.phone);
  }
  return [...keys];
}

export function createStaffList({ getSock, chatRef, redis, logger, groupId = process.env.STAFF_GROUP_ID || DEFAULT_GROUP }) {
  const enabled = groupId !== "off";
  let keys = null;
  let syncedAt = 0;

  async function refresh() {
    if (!enabled) return;
    // После перезапуска до первой синхронизации действует сохранённый список.
    if (!keys) keys = new Set(await redis.smembers(KEY));
    const sock = getSock();
    if (!sock?.user || Date.now() - syncedAt < REFRESH_MS) return;
    try {
      const meta = await sock.groupMetadata(groupId);
      const next = new Set();
      for (const p of meta.participants ?? []) for (const k of await participantKeys(p, chatRef)) next.add(k);
      if (!next.size) return;
      keys = next;
      syncedAt = Date.now();
      await redis.multi().del(KEY).sadd(KEY, ...next).exec();
      logger.info({ members: meta.participants.length, group: meta.subject }, "Список сотрудников обновлён");
    } catch (err) {
      logger.warn({ err: err?.message }, "Не удалось получить участников группы сотрудников");
    }
  }

  const has = (chat, phone) => !!keys && (keys.has(chat) || (!!phone && keys.has(phone)));

  return { refresh, has };
}
