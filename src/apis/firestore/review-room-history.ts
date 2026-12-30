import { parseChatV2ChannelIdentity } from "./chat-v2-contract.ts";

// 원본 참여자 쌍은 양쪽이 퇴장해도 남는다. 퇴장만으로 예약 취소를 추정하지 않는다.
export function reviewRoomHistoryItem(userId: number, documentId: string, data: Record<string, unknown>) {
  if (data.schemaVersion !== 2) return null;
  const room = parseChatV2ChannelIdentity({ documentId, chatType: "review-special", rawData: data });
  if (!room.participantIds.includes(userId)) return null;
  const summary = data.latestReviewSpecialReservationSummary;
  const canceled = summary && typeof summary === "object" &&
    "status" in summary && summary.status === "CANCELED";
  return {
    id: documentId,
    peerId: room.participantIds.find(id => id !== userId),
    status: canceled ? "예약 취소" : room.activeParticipantIds.length === 0 ? "모두 퇴장" :
      room.activeParticipantIds.length === 1 ? "한 명 퇴장" : "참여 중"
  };
}
