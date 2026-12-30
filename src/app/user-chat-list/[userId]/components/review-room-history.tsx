import Link from "next/link";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { QueryDocumentSnapshot } from "firebase/firestore";
import { fetchReviewRoomHistory } from "@/apis/firestore/fetch-review-room-history";

export default function ReviewRoomHistory({ userId }: { userId: number }) {
  const [open, setOpen] = useState(false);
  const history = useInfiniteQuery({
    queryKey: ["reviewRoomHistory", userId],
    enabled: open && Number.isSafeInteger(userId) && userId > 0,
    initialPageParam: null as QueryDocumentSnapshot | null,
    queryFn: ({ pageParam }) => fetchReviewRoomHistory(userId, pageParam),
    getNextPageParam: page => page.next,
    retry: false
  });
  const pages = history.data?.pages ?? [];
  const rooms = pages.flatMap(page => page.rooms)
    .sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));
  return (
    <details className="mb-3 rounded-lg border p-3 text-sm" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">리뷰특가 채팅 기록 보기 (퇴장한 방 포함)</summary>
      {history.hasNextPage && (
        <p className="mt-2 text-gray-600">불러온 기록만 최근 업데이트순으로 표시합니다. 더 최근 기록이 다음 페이지에 있을 수 있습니다.</p>
      )}
      {history.isLoading && <p>기록을 불러오는 중입니다.</p>}
      {history.isError && <p role="alert">기록을 불러오지 못했습니다. <button onClick={() => history.isFetchNextPageError ? history.fetchNextPage() : history.refetch()}>다시 시도</button></p>}
      {pages.some(page => page.invalid > 0) && <p>형식이 올바르지 않은 방은 제외했습니다.</p>}
      {history.isSuccess && !rooms.length && !history.hasNextPage && <p>리뷰특가 v2 채팅 기록이 없습니다.</p>}
      {rooms.map(room => (
        <Link key={room.id} className="mt-2 flex flex-wrap justify-between gap-2 border-t pt-2 hover:underline"
          href={`/user-chat-list/${userId}/${encodeURIComponent(room.id)}?channelType=review-special`}>
          <span>{room.status} · 상대 회원 #{room.peerId}</span>
          <span>{room.updatedAt?.toDate().toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</span>
        </Link>
      ))}
      {history.hasNextPage && !history.isError && <button className="mt-2 underline" disabled={history.isFetching}
        onClick={() => history.fetchNextPage()}>기록 더 보기</button>}
    </details>
  );
}
