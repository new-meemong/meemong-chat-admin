import { useEffect, useState, type FormEvent } from "react";
import { cancellationLabel, type Cancellation } from "@/apis/firestore/cancellation-history";
import type { User } from "@/types/user";
import type { ChatNotice } from "@/apis/firestore/chat-notices";

interface Props {
  notices: Map<string, ChatNotice>;
  participantIds: number[];
  users: User[];
}

export default function CancellationHistory({ notices, participantIds, users }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reviewIncomplete, setReviewIncomplete] = useState(false);
  const [rows, setRows] = useState<Cancellation[] | null>(null);
  const reservations = new Map<string, ChatNotice>();
  for (const notice of notices.values()) {
    if (notice.reservationKey) reservations.set(notice.reservationKey, notice);
  }
  useEffect(() => {
    if (!rows) return;
    const clear = () => { setRows(null); setOpen(false); };
    const timeout = setTimeout(clear, 5 * 60 * 1000);
    window.addEventListener("pagehide", clear);
    return () => { clearTimeout(timeout); window.removeEventListener("pagehide", clear); };
  }, [rows]);
  if (!reservations.size) return null;
  const missing = rows ? [...reservations].filter(([key, notice]) =>
    notice.canceled && !rows.some(row => row.key === key)) : [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    event.currentTarget.reset();
    setBusy(true);
    setError("");
    const ids = new Set([...notices.values()].flatMap(({ designerId }) =>
      designerId && participantIds.includes(designerId) ? [designerId] : []));
    const designers = users.filter(user => user.role === 2 && participantIds.includes(user.id));
    const designerId = ids.size === 1 ? [...ids][0] : !ids.size && designers.length === 1 ? designers[0].id : undefined;
    try {
      const response = await fetch("/api/reservation-cancellations", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ name: form.get("name"), password: form.get("password"), keys: [...reservations.keys()], designerId })
      });
      if (response.status === 401 || response.status === 403) {
        setError("관리자 계정과 비밀번호를 확인해 주세요.");
      } else if (!response.ok) {
        setError("취소 기록을 불러오지 못했습니다. 다시 시도해 주세요.");
      } else {
        setReviewIncomplete(response.headers.get("X-Review-History") === "incomplete");
        setRows(await response.json());
      }
    } catch {
      setError("취소 기록을 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally { setBusy(false); }
  }

  return (
    <section className="my-3 rounded-lg border p-3 text-sm">
      <button className="font-semibold underline" disabled={busy} aria-expanded={open}
        onClick={() => { setRows(null); setError(""); setOpen(!open); }}>
        {open ? "취소 기록 닫기" : "예약 취소자 확인 (관리자 전용)"}
      </button>
      {open && !rows && (
        <form onSubmit={submit} className="mt-2 flex flex-wrap gap-2">
          <input name="name" autoComplete="username" aria-label="관리자 이름" placeholder="관리자 이름" required className="min-w-0 rounded border p-2" />
          <input name="password" type="password" autoComplete="current-password" aria-label="비밀번호" placeholder="비밀번호" required className="min-w-0 rounded border p-2" />
          <button disabled={busy} className="rounded bg-gray-900 px-3 py-2 text-white">{busy ? "조회 중…" : "관리자 로그인 후 조회"}</button>
          {error && <p role="alert" className="w-full text-red-700">{error}</p>}
        </form>
      )}
      {rows && reviewIncomplete && <p role="alert" className="mt-2">일부 리뷰특가의 서버 기록을 확인하지 못했습니다.</p>}
      {rows?.length === 0 && !reviewIncomplete && !missing.length && <p className="mt-2">이 방의 예약에 저장된 취소 기록이 없습니다.</p>}
      {missing.map(([key]) => (
        <p key={key} className="mt-2">{key.replace("general:", "일반 예약 #").replace("review:", "리뷰특가 #")} · {reviewIncomplete && key.startsWith("review:") ? "서버 기록 확인 불가" : "취소자 기록 없음"}</p>
      ))}
      {rows?.map(row => {
        const details = reservations.get(row.key)?.details;
        const [source, id] = row.key.split(":");
        return (
          <div key={row.key} className="mt-2 break-words border-t pt-2">
            <p>{source === "review" ? "리뷰특가" : "일반 예약"} #{id} · {details?.menu ?? details?.treatment} {details?.time}</p>
            <p>취소자　{cancellationLabel(row, participantIds, users) ?? "참여자 불일치로 확인 불가"}</p>
            <p>취소 기록 시각　{new Date(row.recordedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</p>
          </div>
        );
      })}
    </section>
  );
}
