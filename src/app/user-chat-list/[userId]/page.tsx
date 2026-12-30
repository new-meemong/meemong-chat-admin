"use client";

import ReviewRoomHistory from "./components/review-room-history";
import UserChatV2List from "./components/user-chat-v2-list";
import { useParams } from "next/navigation";

export default function UserChatListPage() {
  const params = useParams();
  const userId = params.userId as string;

  return (
    <>
      {/^[1-9]\d*$/.test(userId) && Number.isSafeInteger(Number(userId)) && (
        <ReviewRoomHistory key={userId} userId={Number(userId)} />
      )}
      <UserChatV2List userId={userId} />
    </>
  );
}
