import { collection, getDocs, limit, query, startAfter, Timestamp, where, type QueryDocumentSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { CHAT_V2_SERVICES } from "./constants";
import { reviewRoomHistoryItem } from "./review-room-history";

export async function fetchReviewRoomHistory(userId: number, after: QueryDocumentSnapshot | null) {
  const size = 50;
  const snapshot = await getDocs(query(
    collection(db, CHAT_V2_SERVICES["review-special"].sourceCollection),
    where("participantIds", "array-contains", String(userId)),
    ...(after ? [startAfter(after)] : []),
    limit(size)
  ));
  const rooms = [];
  let invalid = 0;
  for (const doc of snapshot.docs) {
    const data = doc.data();
    try {
      const room = reviewRoomHistoryItem(userId, doc.id, data);
      if (room) rooms.push({ ...room, updatedAt: data.updatedAt instanceof Timestamp ? data.updatedAt : null });
    } catch {
      invalid++;
    }
  }
  return { rooms, invalid, next: snapshot.size === size ? snapshot.docs.at(-1) : undefined };
}
