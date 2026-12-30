import type { ChatNotice } from "./chat-notices";
import type { User } from "@/types/user";

const sources = {
  general: { path: "reservations", status: "취소" },
  review: { path: "time-sale-menu-reservation-requests", status: "CANCELED" }
};
type Source = keyof typeof sources;

export interface Cancellation {
  key: string;
  role: "CUSTOMER" | "DESIGNER" | "AUTO" | null;
  actorId: number | null;
  canceledAt?: number;
  chatClosed?: boolean;
}

export function reservationNotices(notices: Map<string, ChatNotice>) {
  const reservations = new Map<string, ChatNotice>();
  for (const notice of notices.values()) {
    const key = notice.reservationKey;
    if (!key) continue;
    const previous = reservations.get(key);
    // 자동 취소와 구형 알림에는 예약 상세가 일부 또는 전부 빠져 있다.
    reservations.set(key, {
      ...notice,
      canceled: notice.canceled || previous?.canceled,
      details: {
        time: notice.details?.time || previous?.details?.time,
        menu: notice.details?.menu || previous?.details?.menu,
        treatment: notice.details?.treatment || previous?.details?.treatment
      }
    });
  }
  return reservations;
}

export function reservationParticipants(notices: Map<string, ChatNotice>, participantIds: number[],
  users: Pick<User, "id" | "role">[]) {
  if (new Set(participantIds).size !== 2 || participantIds.length !== 2) return null;
  const ids = new Set([...notices.values()].flatMap(({ designerId }) =>
    designerId && participantIds.includes(designerId) ? [designerId] : []));
  const members = users.filter(user => participantIds.includes(user.id));
  const designers = members.filter(user => user.role === 2);
  const customers = members.filter(user => user.role === 1);
  if (ids.size > 1) return null;
  let designerId: number | undefined = [...ids][0];
  if (!designerId && designers.length === 1) designerId = designers[0].id;
  if (!designerId && !designers.length && customers.length === 1) {
    // 탈퇴 등으로 한 회원만 남아도 원래 두 참여자와 서버 예약의 역할을 대조한다.
    designerId = participantIds.find(id => id !== customers[0].id);
  }
  const customerId = participantIds.find(id => id !== designerId);
  return designerId && customerId ? { designerId, customerId } : null;
}

export function cancellationLabel(record: Cancellation, participantIds: number[], users: User[]) {
  if (record.role === "AUTO") return "자동 취소";
  if (!record.role) return "취소자 미상";
  const role = record.role === "CUSTOMER" ? "고객" : "디자이너";
  if (record.actorId == null) return role;
  if (!participantIds.includes(record.actorId)) return null;
  const user = users.find(item => item.id === record.actorId);
  return [role, user?.DisplayName, "#" + record.actorId].filter(Boolean).join(" ");
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

async function readCanceled(source: Source, keys: string[], designerId: number, customerId: number,
  token: string, request: typeof fetch) {
  const { path, status } = sources[source];
  const pending = new Set(keys.filter(key => key.startsWith(source + ":")).map(key => Number(key.split(":")[1])));
  const rows: Cancellation[] = [];
  const signal = AbortSignal.timeout(10000);
  try {
    while (pending.size) {
      // cursor는 미만 조건이다. 예약 번호 간격이 큰 방은 관련 없는 페이지를 건너뛴다.
      const cursor = Math.max(...pending) + 1;
      const query = new URLSearchParams({
        designerUserId: String(designerId), status, cursor: String(cursor), size: "50"
      });
      const response = await request("https://api.meemong.com/api/v1/admins/" + path + "?" + query, {
        method: "GET", redirect: "error", cache: "no-store", signal, headers: { Authorization: token }
      });
      if (!response.ok) break;
      const { dataList, nextCursor } = await response.json();
      if (!Array.isArray(dataList) || (nextCursor !== null &&
          (!positive(nextCursor) || nextCursor >= cursor || nextCursor !== dataList.at(-1)?.id))) break;
      for (const row of dataList) {
        if (!pending.has(row.id) || row.status !== status || row.designerUserId !== designerId ||
            row.customerUserId !== customerId) continue;
        const role = row.canceledByUserRole;
        const expected = role === "CUSTOMER" ? customerId : role === "DESIGNER" ? designerId : null;
        const known = expected !== null && (row.canceledByUserId == null || row.canceledByUserId === expected);
        const time = source === "review" ? Date.parse(row.canceledAt) : NaN;
        rows.push({
          key: source + ":" + row.id,
          role: known ? role : role === "AUTO" ? "AUTO" : null,
          actorId: known ? row.canceledByUserId ?? null : null,
          ...(Number.isFinite(time) && { canceledAt: time }),
          ...(source === "review" && row.cancelReason === "CHAT_CLOSED" && { chatClosed: true })
        });
        pending.delete(row.id);
      }
      for (const id of pending) if (nextCursor === null || id >= nextCursor) pending.delete(id);
    }
  } catch {
    // 한쪽 조회가 지연돼도 다른 유형과 앞 페이지의 확인된 결과는 유지한다.
  }
  return { rows, unavailable: Array.from(pending, id => source + ":" + id) };
}

export async function loadCancellations(input: unknown, request = fetch) {
  if (!input || typeof input !== "object" || !("name" in input) || !("password" in input) ||
      !("keys" in input) || !("designerId" in input) || !("customerId" in input)) return { status: 400 };
  const { name, password, keys, designerId, customerId } = input;
  if (typeof name !== "string" || !name.trim() || typeof password !== "string" || !password ||
      !positive(designerId) || !positive(customerId) || designerId === customerId ||
      !Array.isArray(keys) || !keys.length || !keys.every(key => typeof key === "string" &&
        /^(general|review):[1-9]\d{0,15}$/.test(key) && Number.isSafeInteger(Number(key.split(":")[1]) + 1))) {
    return { status: 400 };
  }

  const login = await request("https://api.meemong.com/api/v1/auth/admins/login", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password })
  });
  if (!login.ok) return { status: [400, 401, 403].includes(login.status) ? 401 : 503 };
  const token = (await login.json())?.data?.token;
  if (typeof token !== "string" || !token) return { status: 401 };
  const results = await Promise.all((["general", "review"] as const).map(source =>
    readCanceled(source, keys, designerId, customerId, token, request)));
  return { status: 200, rows: results.flatMap(result => result.rows),
    unavailable: results.flatMap(result => result.unavailable) };
}
