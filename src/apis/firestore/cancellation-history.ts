import type { User } from "@/types/user";

export interface Cancellation {
  key: string;
  actorId: number;
  automatic: boolean;
  recordedAt: number;
}

export function cancellationLabel(record: Cancellation, participantIds: number[], users: User[]) {
  if (!participantIds.includes(record.actorId)) return null;
  if (record.automatic) return "앱 자동 취소";
  const user = users.find(item => item.id === record.actorId);
  const role = user?.role === 1 ? "고객" : user?.role === 2 ? "디자이너" : "";
  return [role, user?.DisplayName, "#" + record.actorId].filter(Boolean).join(" ");
}

// 웹뷰 회원 JWT에는 관리자 권한이 없다. 관리자 로그인 결과는 이 요청에만 사용한다.
export async function loadCancellations(input: unknown, request = fetch) {
  if (!input || typeof input !== "object" || !("name" in input) || !("password" in input) || !("keys" in input)) return { status: 400 };
  const { name, password, keys } = input;
  if (typeof name !== "string" || !name.trim() || typeof password !== "string" || !password ||
      !Array.isArray(keys) || !keys.length ||
      !keys.every(key => typeof key === "string" && /^(general|review):[1-9]\d{0,15}$/.test(key))) return { status: 400 };

  const login = await request("https://api.meemong.com/api/v1/auth/admins/login", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password })
  });
  if (!login.ok) return { status: login.status === 400 ? 401 : 503 };
  const token = (await login.json())?.data?.token;
  if (typeof token !== "string" || !token) return { status: 401 };
  // Node의 관리자 로그인 응답은 JWT 접두사를 포함한다. 검증 함수로 원문을 넘긴다.
  const all: Cancellation[] = [];
  const unique = [...new Set<string>(keys)];
  for (let start = 0; start < unique.length; start += 100) {
    const batch = unique.slice(start, start + 100);
    const result = await request("https://asia-northeast3-new-meemong.cloudfunctions.net/readReservationCancellations", {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
      headers: { Authorization: token, "Content-Type": "application/json" }, body: JSON.stringify(batch)
    });
    if (!result.ok) return { status: result.status === 403 ? 403 : 503 };
    const rows: Cancellation[] = await result.json();
    if (!Array.isArray(rows) || !rows.every(row => row && batch.includes(row.key) &&
      Number.isSafeInteger(row.actorId) && typeof row.automatic === "boolean" && Number.isSafeInteger(row.recordedAt))) {
      return { status: 503 };
    }
    all.push(...rows.map(({ key, actorId, automatic, recordedAt }) => ({ key, actorId, automatic, recordedAt })));
  }
  // 취소가 커밋되기 전에 게이트웨이가 응답을 끊으면 Firebase에 이력이 없을 수 있다.
  // 승인된 관리자 계정으로 서버가 확인한 직접 취소만 복구한다.
  const designerId = "designerId" in input ? input.designerId : undefined;
  const saved = new Set(all.map(row => row.key));
  const missing = new Set(unique.filter(key => key.startsWith("review:") && !saved.has(key)));
  if (!missing.size) return { status: 200, rows: all };
  const partial = () => ({ status: 200, rows: all, reviewIncomplete: true });
  if (typeof designerId !== "number" || !Number.isSafeInteger(designerId) || designerId <= 0) return partial();
  try {
    const signal = AbortSignal.timeout(8000);
    while (missing.size) {
      const latest = Math.max(...Array.from(missing, key => Number(key.slice(7))));
      if (!Number.isSafeInteger(latest + 1)) return partial();
      const url = new URL("https://api.meemong.com/api/v1/admins/time-sale-menu-reservation-requests");
      url.search = new URLSearchParams({
        designerUserId: String(designerId), status: "CANCELED", cursor: String(latest + 1), size: "50"
      }).toString();
      const response = await request(url.href, {
        method: "GET", redirect: "error", cache: "no-store", signal, headers: { Authorization: token }
      });
      if (!response.ok) return partial();
      const { dataList, nextCursor } = await response.json();
      if (!Array.isArray(dataList) || (nextCursor !== null &&
          (!Number.isSafeInteger(nextCursor) || nextCursor < 1 || nextCursor > latest))) return partial();
      for (const row of dataList) {
        const key = "review:" + row.id;
        if (!missing.has(key) || row.designerUserId !== designerId || row.status !== "CANCELED" ||
            row.isDirectCancellation !== true || !Number.isSafeInteger(row.canceledByUserId) ||
            ![designerId, row.customerUserId].includes(row.canceledByUserId)) continue;
        const recordedAt = Date.parse(row.canceledAt);
        if (!Number.isFinite(recordedAt)) continue;
        all.push({ key, actorId: row.canceledByUserId, automatic: false, recordedAt });
        missing.delete(key);
      }
      for (const key of missing) {
        if (nextCursor === null || Number(key.slice(7)) >= nextCursor) missing.delete(key);
      }
    }
  } catch {
    return partial();
  }
  return { status: 200, rows: all };
}
