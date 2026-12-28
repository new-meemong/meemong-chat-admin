import { test } from "node:test";
import assert from "node:assert/strict";
import { chatNotices } from "./chat-notices.ts";

function event(id: string, type: string, fields: Record<string, unknown> = {}, messageType = "reservation") {
  return { id, senderId: 2, messageType, message: "원문",
    metaPathList: Object.entries({ MESSAGE_TYPE: type, ...fields }).map(([key, value]) => ({ key, value })) };
}

test("일반 예약은 같은 방의 직전 예약 정보만 사용하고 역할별로 표시한다", () => {
  const events = [
    event("1", "RESERVATION_CREATED", { RESERVATION_ID: "3", PRICE: "21,000", START_AT: "2026-12-27T15:05:00Z", TREATMENT_TYPE: "펌", PRICE_TYPE: "페이 모델 (모델료 지급)" }),
    event("2", "RESERVATION_ACCEPTED", { RESERVATION_ID: 3, RESERVATION_PHONE: "private" }),
    event("3", "RESERVATION_UPDATED", { RESERVATION_ID: 3, PRICE: 0 }),
    event("4", "RESERVATION_CANCELLED", { RESERVATION_ID: 3, START_AT: "2026-12-31T00:00:00Z" })
  ];
  const cards = chatNotices(events, "model-matching", { viewerId: 1, role: 1 });
  assert.match(cards.get("1")!.title, /확정해주세요/);
  const card = cards.get("2")!;
  assert.equal(card.confirmed, true);
  assert.equal(card.details?.time, "12.28(월) 오전 12:05");
  assert.equal(card.details?.price, "21,000원");
  assert.equal(card.details?.treatment, "펌");
  assert.equal(card.details?.priceType, "모델료 받기");
  assert.ok(!JSON.stringify(card).includes("private"));
  assert.equal(cards.get("4")?.title, "12.31 예약이 취소되었습니다");
  assert.equal(cards.get("4")?.details?.price, "0원");
  assert.equal(chatNotices(events, "model-matching", { viewerId: 2, role: 2 }).get("1")?.details?.priceType, "모델료 지급");
});

test("리뷰특가 합계, 직접 예약 안내, 취소 및 같은 번호 일반 예약 분리", () => {
  const event1 = event("a", "REVIEW_SPECIAL_RESERVATION_ACCEPTED", {
    REVIEW_SPECIAL_RESERVATION_REQUEST_ID: 1, CUSTOMER_ANSWER_TYPE: "바로 예약", CUSTOMER_USER_ID: 1, TREATMENT_NAME: "펌",
    RESERVATION_START_AT: "2026-12-28T04:00:00Z", MENU_NAME: "단발펌", PRICE_TEXT: "이전 금액",
    REVIEW_PRICE: JSON.stringify({ treatmentPrice: 33000, timeSaleMenuDiscountPrice: 30000, extraCostAmount: 2000 })
  }, "review-special-reservation");
  const card = chatNotices([event1], "review-special", { viewerId: 1, role: 1 }).get("a")!;
  assert.equal(card.details?.time, "2026.12.28(월) 13:00");
  assert.equal(card.details?.price, "33,000원");
  assert.equal(card.details?.extra, "+2,000원");
  assert.equal(card.details?.menu, "단발펌");
  assert.equal(card.treatmentHistory, true);
  assert.equal(chatNotices([event1], "review-special", { viewerId: 2, role: 2 }).get("a")?.treatmentHistory, false);
  assert.doesNotMatch(card.description!, /네이버/);
  const cards = chatNotices([event1,
    event("b", "RESERVATION_ACCEPTED", { RESERVATION_SOURCE: "RESERVATION", RESERVATION_ID: 1 }),
    event("c", "REVIEW_SPECIAL_RESERVATION_CANCELED", { RESERVATION_ID: "1" })
  ], "review-special", { viewerId: 2, role: 2 });
  assert.equal(cards.get("a")?.confirmed, false);
  assert.equal(cards.get("b")?.confirmed, true);
  assert.equal(cards.get("b")?.details?.price, undefined);
  assert.equal(cards.get("c")?.details?.price, "33,000원");
});

test("금액 파싱 실패, 미등록 타입, 경고 및 자동 취소", () => {
  const cards = chatNotices([
    event("a", "REVIEW_SPECIAL_RESERVATION_ACCEPTED", { REVIEW_PRICE: "{", PRICE_TEXT: "무료", RESERVATION_DATE_TIME: "내일" }),
    event("b", "UNKNOWN"), event("c", "REVIEW_GUIDE"),
    event("d", "ACCOUNT_TRANSFER_WARNING", {}, "warningStrong"),
    event("e", "TRUST_REVIEW_RESERVATION_CANCELED", { RESERVATION_START_AT: "2026-12-28T16:00:00Z" }, "system"),
    event("f", "RESERVATION_ACCEPTED", {}, "text"),
    { ...event("g", "UNKNOWN"), metaPathList: [null, {}, 3] }
  ], "review-special", { viewerId: 2, role: 2 });
  assert.equal(cards.get("a")?.details?.price, "무료");
  assert.equal(cards.get("a")?.details?.time, "내일");
  assert.match(cards.get("a")!.description!, /얼굴 촬영/);
  assert.equal(cards.get("c")?.title, "리뷰작성 안내");
  assert.equal(cards.get("d")?.title, "계좌이체 주의");
  assert.equal(cards.get("e")?.title, "12.29 예약이 확정되지 않아 자동 취소되었습니다");
  assert.deepEqual([...cards.keys()], ["a", "c", "d", "e"]);
});

test("리뷰특가 방의 일반 예약은 요청 발신자와 수정 원문을 유지한다", () => {
  const fields = { RESERVATION_SOURCE: "RESERVATION", RESERVATION_ID: 9 };
  const cards = chatNotices([
    event("a", "RESERVATION_CREATED", { ...fields, TREATMENT_TYPE: "염색", PRICE_TYPE: "페이 모델 (모델료 지급)" }),
    event("b", "RESERVATION_UPDATED", { ...fields, PRICE: 1000 }),
    event("c", "RESERVATION_ACCEPTED", fields),
    event("d", "RESERVATION_STARTED")
  ], "review-special", { viewerId: 2, peerName: "테스트" });
  assert.match(cards.get("a")!.title, /테스트님의 확인/);
  assert.equal(cards.get("a")?.participant, true);
  assert.equal(cards.get("b")?.title, "원문");
  assert.equal(cards.get("c")?.details?.treatment, "염색");
  assert.equal(cards.get("c")?.details?.priceType, "페이 모델 (모델료 지급)");
  assert.equal(cards.get("d")?.archived, true);
});

test("모델의 예약 요청은 시술과 발신자를 유지한다", () => {
  const events = [event("a", "RESERVATION_REQUEST", { TREATMENT_TYPE: "컷" })];
  const card = chatNotices(events, "model-matching", { viewerId: 1, role: 2, peerName: "테스트" }).get("a");
  assert.equal(card?.details?.treatment, "컷");
  assert.equal(card?.participant, true);
  assert.equal(card?.title, "테스트님이 예약을 요청했어요!");
  const sent = chatNotices(events, "model-matching", { viewerId: 2, role: 1, viewerName: "본인", peerName: "상대" });
  assert.match(sent.get("a")!.description!, /^본인님의 확인을 기다리고있어요/);
});
