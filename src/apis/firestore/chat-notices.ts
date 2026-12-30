import type { ChatChannelType, ChatMessage } from "@/types/chat";

export const reservationGuide = {
  title: "안전한 이용을 위해 꼭 ‘예약 잡기’를 이용해 주세요.",
  description: "‘예약 잡기’로 예약을 완료하지 않으면 노쇼, 예약 취소, 비용 분쟁 등으로 발생한 피해에 대해 미몽은 도움을 드릴 수 없습니다."
};
export const noShow = "노쇼나 일방적인 예약 취소는 신뢰도 후기에 기록되며 페널티가 적용될 수 있습니다.";

type Message = Pick<ChatMessage, "id" | "senderId" | "message" | "messageType" | "metaPathList">;
type Details = { time?: string; treatment?: string; menu?: string; price?: string; priceType?: string; discount?: string; extra?: string };
export type ChatNotice = {
  title: string;
  description?: string;
  details?: Details;
  confirmed?: boolean;
  special?: boolean;
  participant?: boolean;
  archived?: boolean;
  reservationKey?: string;
  designerId?: number;
  canceled?: boolean;
  treatmentHistory?: boolean;
};

function metadata(message: Message) {
  const fields = new Map<string, string>();
  if (Array.isArray(message.metaPathList)) {
    for (const item of message.metaPathList) {
      if (!item || typeof item !== "object" || !("key" in item) || !("value" in item)) continue;
      if (typeof item.key !== "string" || fields.has(item.key)) continue;
      if (typeof item.value !== "string" && typeof item.value !== "number") continue;
      const value = String(item.value).trim();
      if (value && value !== "null" && value !== "undefined") fields.set(item.key, value);
    }
  }
  return (key: string) => fields.get(key);
}

function schedule(raw: string | undefined, special: boolean) {
  if (!raw || !/^\d{4}-\d\d-\d\d/.test(raw)) return;
  const zoned = /Z$|[+-]\d\d:?\d\d$/i.test(raw) ? raw : raw + (raw.length === 10 ? "T00:00:00+09:00" : "+09:00");
  const date = new Date(Date.parse(zoned) + 9 * 3600000);
  if (Number.isNaN(date.getTime())) return;
  const pad = (n: number) => String(n).padStart(2, "0");
  const month = date.getUTCMonth() + 1, day = date.getUTCDate(), hour = date.getUTCHours();
  const short = pad(month) + "." + pad(day);
  const label = special ? [date.getUTCFullYear(), month, day].join(".") : short;
  const clock = special ? pad(hour) : (hour < 12 ? "오전 " : "오후 ") + (hour % 12 || 12);
  return { short, text: label + "(" + "일월화수목금토"[date.getUTCDay()] + ") " + clock + ":" + pad(date.getUTCMinutes()) };
}

function won(value: unknown) {
  if (typeof value === "string" && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) value = Number(value.replaceAll(",", ""));
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value.toLocaleString("ko-KR") + "원" : undefined;
}

function reviewCost(raw?: string): Details {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return {};
    const discount = data.timeSaleMenuDiscountPrice;
    const extra = data.extraCostAmount ?? (Array.isArray(data.selectedExtraCostList)
      ? data.selectedExtraCostList.reduce((sum: number, item: {price?: unknown; type?: string; name?: string}) =>
          item && ["service", "length"].includes(item.type ?? "") && typeof item.name === "string" &&
          item.name.trim() && won(item.price) ? sum + Number(item.price) : sum, 0)
      : 0);
    const total = data.treatmentPrice ?? (won(discount) && won(extra) ? Number(discount) + Number(extra) : undefined);
    if (!won(total)) return {};
    return {
      price: won(total),
      ...(extra > 0 && won(extra) ? { discount: won(discount), extra: "+" + won(extra) } : {})
    };
  } catch {
    return {};
  }
}

// Flutter treatment_history_notice_policy.dart의 대상 시술과 레거시 두피케어 값.
const historyTreatments = new Set(["펌", "염색", "클리닉", "매직", "탈색", "붙임머리", "블랙빼기", "헤드스파", "두피케어", "컨설팅"]);
const specialAccepted = "REVIEW_SPECIAL_RESERVATION_ACCEPTED";
const specialCanceled = "REVIEW_SPECIAL_RESERVATION_CANCELED";

export function chatNotices(
  messages: Message[],
  channel: ChatChannelType,
  { viewerId, role, viewerName, peerName }: {
    viewerId: number; role?: number; viewerName?: string; peerName?: string;
  }
) {
  const notices = new Map<string, ChatNotice>();
  const reservations = new Map<string, Details>();
  const accepted = new Map<string, ChatNotice>();
  const review = channel === "review-special";
  for (const msg of messages) {
    if (!msg.metaPathList?.length || msg.messageType === "image") continue;
    const get = metadata(msg);
    const type = get("MESSAGE_TYPE");
    const start = get("RESERVATION_START_AT") ?? get("START_AT");
    if (type === "ACCOUNT_TRANSFER_WARNING" && msg.messageType === "warningStrong") {
      notices.set(msg.id, {
        title: "계좌이체 주의",
        description: "사기 예방을 위해 네이버 예약 사용을 권장드리며, 불가피하게 계좌이체 시 해당 매장의 네이버 톡톡 혹은 매장 전화를 통해 실제 근무 및 모델작업 진행 여부를 꼭 확인해주세요."
      });
      continue;
    }
    if (type === "TRUST_REVIEW_RESERVATION_CANCELED") {
      const when = schedule(start, false);
      const id = get("RESERVATION_ID");
      const reservationKey = id && /^[1-9]\d*$/.test(id) && get("RESERVATION_SOURCE") === "RESERVATION"
        ? "general:" + id : undefined;
      notices.set(msg.id, { reservationKey, canceled: true, details: { time: when?.text }, title: when ? when.short + " 예약이 확정되지 않아 자동 취소되었습니다" : msg.message });
      continue;
    }
    // 앱에서 제외한 구형 이벤트도 관리자 메시지 바로가기에서는 원문을 열 수 있어야 한다.
    if (review && type && ["RESERVATION_STARTED", "RESERVATION_CANCELED", "REVIEW_SPECIAL_RESERVATION_NOTICE"].includes(type)) {
      const id = get("TIME_SALE_MENU_RESERVATION_REQUEST_ID") ?? get("REVIEW_SPECIAL_RESERVATION_REQUEST_ID");
      const reservationKey = id && /^[1-9]\d*$/.test(id) ? "review:" + id : undefined;
      notices.set(msg.id, { title: msg.message, archived: true, reservationKey, canceled: type === "RESERVATION_CANCELED" });
      continue;
    }
    if (!type || !["reservation", "review-special-reservation"].includes(msg.messageType)) continue;
    const special = review && get("RESERVATION_SOURCE") !== "RESERVATION";
    if (special && ["REVIEW_GUIDE", "REVIEW_SPECIAL_REVIEW_GUIDE"].includes(type)) {
      notices.set(msg.id, { title: "리뷰작성 안내", description: msg.message || "시술 후 리뷰를 작성해주세요." });
      continue;
    }
    if (special ? ![specialAccepted, specialCanceled].includes(type)
      : !["RESERVATION_REQUEST", "RESERVATION_CREATED", "RESERVATION_UPDATED", "RESERVATION_ACCEPTED", "RESERVATION_CANCELLED"].includes(type)) continue;

    // 방 안에서도 일반 예약과 리뷰특가의 숫자 ID는 겹칠 수 있다.
    const id = get("RESERVATION_ID") ?? (special ? get("REVIEW_SPECIAL_RESERVATION_REQUEST_ID") ?? get("TIME_SALE_MENU_RESERVATION_REQUEST_ID") : undefined);
    const key = id && /^[1-9]\d*$/.test(id) ? (special ? "review:" : "general:") + id : undefined;
    const when = schedule(start, special);
    const cost = special ? reviewCost(get("REVIEW_PRICE")) : {};
    const details: Details = {
      time: when?.text ?? get("RESERVATION_DATE_TIME"),
      menu: get("MENU_NAME"),
      treatment: get("TREATMENT_NAME") ?? get("TREATMENT_TYPE"),
      priceType: get("PRICE_TYPE"),
      price: cost.price ?? get("PRICE_TEXT") ?? won(get("PRICE")),
      ...cost
    };
    if (details.priceType === "페이 모델 (모델료 지급)" && (role === 1 || role === 2)) {
      details.priceType = role === 1 ? "모델료 받기" : "모델료 지급";
    }
    const designerId = special ? Number(get("DESIGNER_USER_ID")) || undefined : undefined;
    const canceled = type === specialCanceled || type === "RESERVATION_CANCELLED";
    const confirmed = type === specialAccepted || type === "RESERVATION_ACCEPTED";
    // 일부 확정·취소 이벤트에는 ID만 있다. 이후 수정 내역을 과거에 소급하지 않는다.
    if (key && (confirmed || canceled || type === "RESERVATION_UPDATED")) {
      const previous = reservations.get(key);
      details.time ??= previous?.time;
      details.treatment ??= previous?.treatment;
      details.menu ??= previous?.menu;
      details.price ??= previous?.price;
      details.priceType ??= previous?.priceType;
    }
    if (key && type !== "RESERVATION_REQUEST") reservations.set(key, details);
    if (canceled) {
      const prior = key && special && accepted.get(key);
      if (prior) {
        prior.title = "리뷰특가 예약이 취소되었습니다";
        prior.description = "예약이 취소되었습니다. 다시 예약이 필요한 경우 리뷰특가 상세에서 예약을 진행해 주세요.";
        prior.confirmed = false;
      }
      notices.set(msg.id, {
        title: (when ? when.short + " " : "") + "예약이 취소되었습니다",
        details, special, designerId, canceled: true, reservationKey: key
      });
    } else if (special) {
      const reviewType = get("CUSTOMER_ANSWER_TYPE") === "바로 예약" ? "포토리뷰" : "네이버 포토리뷰";
      const customer = viewerId > 0 && Number(get("CUSTOMER_USER_ID")) === viewerId;
      const designer = role === 2 || (role == null && viewerId > 0 && Number(get("DESIGNER_USER_ID")) === viewerId);
      const card = {
        treatmentHistory: !designer && customer && historyTreatments.has(get("TREATMENT_NAME") ?? ""),
        title: "리뷰특가 예약이 완료되었습니다",
        description: designer
          ? "시술 후 네이버 포토리뷰만 요청해 주세요.\n얼굴 촬영은 고객이 동의할 때만 가능해요"
          : "본 상품은 " + reviewType + " 작성을 조건으로 제공되는 특가입니다. 미작성 시 서비스 이용이 제한될 수 있으니 꼭 완료해 주세요!",
        details, special, designerId, confirmed, reservationKey: key
      };
      notices.set(msg.id, card);
      if (key) accepted.set(key, card);
    } else {
      const sender = msg.senderId === viewerId;
      const name = peerName?.trim() || "모델";
      let title = msg.message;
      let description: string | undefined;
      if (confirmed) {
        title = "예약이 확정되었습니다";
      } else if (type === "RESERVATION_REQUEST" && channel === "model-matching") {
        title = sender ? "예약을 요청했습니다!" : name + "님이 예약을 요청했어요!";
        // 앱은 요청을 보낸 모델의 로그인 표시명을 이 문구에 사용한다.
        if (sender) description = (viewerName?.trim() || "모델") + "님의 확인을 기다리고있어요.\n아래 정보를 알려주시면 더 빠르게 진행할 수 있어요\n현재 머리 사진\n최근 받은 시술\n원하는 스타일 사진\n원하는 날짜 및 시간";
      } else if (type === "RESERVATION_CREATED" || (type === "RESERVATION_UPDATED" && channel === "model-matching")) {
        if (!sender) title = "예약을 확정해주세요!\n확정하지 않은 예약은 자동 취소됩니다.";
        else if (channel === "model-matching") title = "예약을 요청했습니다. 상대방의 확정을 기다리고 있어요.";
        else title = "예약을 요청했습니다! " + name + "님의 확인을 기다리고있어요.";
      }
      notices.set(msg.id, { title, description, details, confirmed, reservationKey: key, participant: !confirmed });
    }
  }
  return notices;
}
