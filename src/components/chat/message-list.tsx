import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import React, { useEffect, useRef, useState } from "react";

import { User } from "@/types/user";
import { User as UserIcon } from "lucide-react";
import { useChatMessages } from "@/hooks/use-chat-messages";
import { useRouter, useSearchParams } from "next/navigation";
import { ChatChannelType } from "@/types/chat";
import { useChatReadStatus } from "@/hooks/use-chat-read-status";
import ReadStatusChip from "@/components/chat/read-status-chip";
import ReadStatusNotice from "@/components/chat/read-status-notice";

interface MessageListProps {
  channelId: string;
  users: User[];
  channelType: ChatChannelType;
  /** v2 채널 생성 당시의 불변 참여자 쌍. */
  participantIds: number[];
  /** 이 상세 화면에서 오른쪽에 표시할 참여자 ID. */
  rightAlignedUserId: number;
  /** 레거시 읽기 전용 화면에서는 v2 읽음 메타를 조회하지 않는다. */
  readStatusEnabled?: boolean;
}

export default function MessageList({
  channelId,
  users,
  channelType,
  participantIds,
  rightAlignedUserId,
  readStatusEnabled = true
}: MessageListProps) {
  const {
    data: messages,
    isLoading,
    isError,
    error
  } = useChatMessages(channelId, users, channelType);
  const router = useRouter();
  const params = useSearchParams();
  const messageId = params.get("messageId");
  const target = useRef<HTMLLIElement>(null);
  const found = Boolean(messages?.some(message => message.id === messageId));
  useEffect(() => {
    if (found) target.current?.scrollIntoView({ block: "center" });
  }, [channelId, found, messageId]);
  const { isMessageRead, readStatus } = useChatReadStatus(
    readStatusEnabled ? channelId : "",
    channelType,
    readStatusEnabled ? participantIds : []
  );
  const readStatusNotice = readStatusEnabled ? (
    <ReadStatusNotice readStatus={readStatus} />
  ) : null;

  // 이미지 모달 상태 추가
  const [modalImage, setModalImage] = useState<string | null>(null);

  if (isLoading) return <div>메시지 불러오는 중...</div>;
  if (isError) return <div>에러 발생: {error?.message}</div>;
  if (!messages || messages.length === 0)
    return (
      <>
        {readStatusNotice}
        <div>{messageId ? "해당 메시지를 찾을 수 없습니다." : "메시지가 없습니다."}</div>
      </>
    );

  return (
    <>
      <div className="sm:hidden flex items-center gap-2 mb-2 sticky top-0 bg-white z-10 py-2 px-1 border-b">
        <button
          onClick={() => router.back()}
          className="text-2xl text-gray-700 hover:text-black px-2"
          aria-label="뒤로가기"
        >
          ←
        </button>
        <span className="text-base font-semibold">채팅방</span>
      </div>
      {readStatusNotice}
      {messageId && !found && <p role="status">해당 메시지를 찾을 수 없습니다.</p>}
      <ul className="flex flex-col space-y-2 mt-4 ">
        {messages.map((msg) => {
          const isSystemSender = String(msg.senderId) === "0";
          const isSystemType = msg.messageType === "system";
          const isWarningNormal = msg.messageType === "warningNormal";
          const isWarningStrong = msg.messageType === "warningStrong";

          const isSystemMessage =
            isSystemSender ||
            isSystemType ||
            isWarningNormal ||
            isWarningStrong;
          const isRead =
            readStatusEnabled &&
            !isSystemMessage &&
            isMessageRead(msg.senderId, msg.createdAt);

          const isRightAlignedUser = rightAlignedUserId === msg.senderId;
          const senderUser =
            users.find((user) => user.id === msg.senderId) ?? msg.user;
          // 정렬 클래스 결정
          const alignClass = isSystemMessage
            ? "justify-center"
            : isRightAlignedUser
            ? "justify-end"
            : "justify-start";

          // 말풍선 스타일 결정
          let bubbleStyle = "";
          if (isWarningStrong) {
            bubbleStyle = "bg-red-100 text-red-700 text-center";
          } else if (isSystemSender || isSystemType || isWarningNormal) {
            bubbleStyle = "bg-gray-200 text-gray-600 text-center";
          } else if (isRightAlignedUser) {
            bubbleStyle = "bg-blue-500 text-white rounded-br-none ml-auto";
          } else {
            bubbleStyle = "bg-gray-100 text-gray-800 rounded-bl-none mr-auto";
          }

          const bubbleClass = [
            "max-w-xs px-3 py-2 rounded-lg",
            bubbleStyle
          ].join(" ");

          const selected = msg.id === messageId;
          const link = new URLSearchParams(params);
          link.set("messageId", msg.id);
          return (
            <li ref={selected ? target : undefined} key={msg.id} className={`flex w-full ${alignClass} items-end`}>
              {/* 메시지 말풍선 */}
              <div className={bubbleClass + (selected ? " ring-2 ring-amber-500" : "")}>
                {msg.messageType === "image" ? (
                  (channelType === "hair-consultation"
                    ? msg.message.split(",").map(url => url.trim()).filter(url => /^https?:\/\//.test(url))
                    : [msg.message]).map((url, index) => (
                      <div key={index}>
                        <img src={url} alt="첨부 이미지" className="max-w-xs rounded cursor-pointer"
                          style={{ maxHeight: 300 }} onClick={() => setModalImage(url)} />
                        {!msg.deletedAt && msg.deletedPhotoIndices?.includes(index) && <span>삭제됨</span>}
                      </div>
                    ))
                ) : (
                  <div className="text-sm sm:text-base">{msg.message}</div>
                )}
                <div
                  className={`flex items-center justify-end gap-1.5 text-[12px] sm:text-xs mt-1 ${
                    isRightAlignedUser ? "text-gray-200" : "text-gray-500"
                  }`}
                >
                  {msg.deletedAt && <span>삭제됨</span>}
                  {isRead && <ReadStatusChip />}
                  <a href={`?${link}`} className="underline" aria-label="메시지 바로가기" onClick={event => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    window.history.pushState(null, "", `?${link}`);
                  }}>
                    {msg.createdAt?.toDate?.().toLocaleString?.() || "바로가기"}
                  </a>
                </div>
              </div>

              {/* 발신자 아바타: 왼쪽 메시지는 말풍선 앞으로 순서를 바꾼다. */}
              {!isSystemMessage && (
                <Avatar
                  className={`w-8 h-8 self-end ${
                    isRightAlignedUser ? "ml-2" : "order-first mr-2"
                  }`}
                >
                  {senderUser?.profileUrl ? (
                    <AvatarImage src={senderUser.profileUrl} alt="avatar" />
                  ) : null}
                  <AvatarFallback>
                    <UserIcon className="w-5 h-5 text-gray-400" />
                  </AvatarFallback>
                </Avatar>
              )}
            </li>
          );
        })}
      </ul>
      {/* 이미지 확대 모달 */}
      {modalImage && (
        <div
          className="fixed inset-0 bg-black bg-opacity-70 flex items-center justify-center z-50"
          onClick={() => setModalImage(null)}
        >
          {/* X 닫기 버튼 */}
          <button
            className="absolute top-4 right-4 text-white text-3xl font-bold z-60 hover:text-gray-300"
            onClick={(e) => {
              e.stopPropagation();
              setModalImage(null);
            }}
            aria-label="닫기"
          >
            ×
          </button>
          <img
            src={modalImage}
            alt="확대 이미지"
            className="max-w-full max-h-[90vh] rounded shadow-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
}
