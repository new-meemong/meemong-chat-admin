import test from "node:test";
import assert from "node:assert/strict";
import { reviewRoomHistoryItem } from "./review-room-history.ts";
import { cancellationLabel, loadCancellations, reservationNotices, reservationParticipants } from "./cancellation-history.ts";
import { chatNotices } from "./chat-notices.ts";

const id = "v2_reviewSpecial_REVIEW_SPECIAL_9_12_57_1";
const room = {
  schemaVersion: 2, channelId: id, channelType: "reviewSpecial", postType: "REVIEW_SPECIAL",
  postId: "9", participantIds: ["12", "57"], participantsIds: [], channelOpenUserId: "57", roomInstanceId: "1"
};

test("양쪽 퇴장한 원본 방을 두 회원에게만 보여주고 취소와 구분한다", () => {
  assert.deepEqual(reviewRoomHistoryItem(12, id, room), { id, peerId: 57, status: "모두 퇴장" });
  assert.equal(reviewRoomHistoryItem(57, id, room)?.peerId, 12);
  assert.equal(reviewRoomHistoryItem(13, id, room), null);
  assert.equal(reviewRoomHistoryItem(12, id, { ...room, schemaVersion: 1 }), null);
  assert.throws(() => reviewRoomHistoryItem(12, id, { ...room, participantsIds: ["13"] }));
  assert.equal(reviewRoomHistoryItem(12, id, { ...room, latestReviewSpecialReservationSummary: { status: "CANCELED" } })?.status, "예약 취소");
});

test("같은 번호의 일반·특가 예약은 분리하고 발신자는 취소자로 사용하지 않는다", () => {
  const messages = ["RESERVATION_CREATED", "RESERVATION_CANCELLED", "REVIEW_SPECIAL_RESERVATION_ACCEPTED",
    "TRUST_REVIEW_RESERVATION_CANCELED"].map(value => ({
    id: value, senderId: 57, message: "안내", messageType: "reservation", metaPathList: [
      { key: "MESSAGE_TYPE", value }, { key: "RESERVATION_ID", value: "9" },
      { key: "RESERVATION_SOURCE", value: value.startsWith("REVIEW_SPECIAL") ? "REVIEW_SPECIAL" : "RESERVATION" }
    ]
  }));
  const notices = chatNotices(messages, "review-special", { viewerId: 12 });
  assert.deepEqual([...notices.values()].map(n => n.reservationKey), ["general:9", "general:9", "review:9", "general:9"]);
  assert.equal(notices.get("RESERVATION_CANCELLED")?.canceled, true);
  const record = { actorId: 12, role: "CUSTOMER" as const, key: "general:9" };
  assert.equal(cancellationLabel(record, [12, 57], []), "고객 #12");
  assert.equal(cancellationLabel(record, [57, 90], []), null);
  assert.equal(cancellationLabel({ ...record, role: "AUTO", actorId: null }, [12, 57], []), "자동 취소");
});

const input = { name: "fixture", password: "fixture", designerId: 57, customerId: 12,
  keys: ["general:9", "review:9"], actorId: 90 };
const admin = "https://api.meemong.com/api/v1/";
const general = admin + "admins/reservations?designerUserId=57&status=" + encodeURIComponent("취소");
const review = admin + "admins/time-sale-menu-reservation-requests?designerUserId=57&status=CANCELED";
const row = { id: 9, designerUserId: 57, customerUserId: 12, status: "취소",
  canceledByUserRole: "DESIGNER", canceledByUserId: 57 };
const special = { ...row, status: "CANCELED", canceledByUserRole: "CUSTOMER", canceledByUserId: 12,
  canceledAt: "2026-12-29T00:00:00Z", isDirectCancellation: true };

function server(pages: Map<string, Response | Error>, calls: string[]): typeof fetch {
  return async (url, opts) => {
    calls.push(String(url));
    assert.equal(opts?.redirect, "error");
    assert.equal(opts?.cache, "no-store");
    if (url === admin + "auth/admins/login") {
      assert.equal(opts.method, "POST");
      assert.deepEqual(JSON.parse(String(opts.body)), { name: "fixture", password: "fixture" });
      return Response.json({ data: { token: "JWT test-admin" } });
    }
    assert.equal(opts.method, "GET");
    assert.equal(opts.body, undefined);
    assert.equal(new Headers(opts.headers).get("Authorization"), "JWT test-admin");
    const response = pages.get(String(url));
    if (!response || response instanceof Error) throw new Error("unavailable");
    return response;
  };
}

test("인증 실패·참여자 누락·잘못된 키는 조회하지 않는다", async () => {
  const calls: string[] = [];
  for (const change of [{ keys: ["invalid"] }, { designerId: undefined }, { customerId: 57 }]) {
    assert.equal((await loadCancellations({ ...input, ...change }, server(new Map(), calls))).status, 400);
  }
  assert.deepEqual(calls, []);
  assert.equal((await loadCancellations(input, async () => new Response(null, { status: 400 }))).status, 401);
});

test("서버의 유형별 취소 ID·역할만 표시하고 일반 예약 시각은 추정하지 않는다", async () => {
  const calls: string[] = [];
  const pages = new Map([
    [general + "&cursor=10&size=50", Response.json({ dataList: [row,
      { ...row, id: 8, canceledByUserId: null, canceledByUserRole: "AUTO" },
      { ...row, id: 7, canceledByUserId: null, canceledByUserRole: null },
      { ...row, id: 6, customerUserId: 71 }, { ...row, id: 5, status: "예약중" },
      { ...row, id: 4, canceledByUserId: 12 }], nextCursor: null })],
    [review + "&cursor=10&size=50", Response.json({ dataList: [special], nextCursor: 9 })],
    [review + "&cursor=4&size=50", Response.json({ dataList: [
      { ...special, id: 3, isDirectCancellation: false, cancelReason: "CHAT_CLOSED" }], nextCursor: null })]
  ]);
  const result = await loadCancellations({ ...input, keys: [...input.keys, "review:3",
    "general:8", "general:7", "general:6", "general:5", "general:4"] }, server(pages, calls));
  assert.deepEqual(calls, [admin + "auth/admins/login", ...pages.keys()]);
  assert.deepEqual(result.unavailable, []);
  assert.deepEqual(result.rows?.map(r => [r.key, cancellationLabel(r, [12, 57], [])]), [
    ["general:9", "디자이너 #57"], ["general:8", "자동 취소"], ["general:7", "취소자 미상"],
    ["general:4", "취소자 미상"], ["review:9", "고객 #12"], ["review:3", "고객 #12"]
  ]);
  assert.equal(result.rows?.[0].canceledAt, undefined);
  assert.equal(result.rows?.[4].canceledAt, Date.parse(special.canceledAt));
  assert.equal(result.rows?.[5].chatClosed, true);
});

test("101건을 한 번 로그인해 페이지별 조회하고 403·503·시간 초과는 해당 키만 미확인 처리한다", async () => {
  for (const fail of [null, 403, 503, "timeout"]) {
    const calls: string[] = [];
    const keys = Array.from({ length: 101 }, (_, i) => "general:" + (101 - i));
    const pages = new Map<string, Response | Error>();
    for (const cursor of [102, 52, 2]) {
      const dataList = Array.from({ length: Math.min(50, cursor - 1) }, (_, i) => ({ ...row, id: cursor - 1 - i }));
      pages.set(general + "&cursor=" + cursor + "&size=50", Response.json({ dataList, nextCursor: cursor > 2 ? cursor - 50 : null }));
    }
    pages.set(review + "&cursor=10&size=50", fail === "timeout" ? new Error("timeout") :
      fail ? new Response(null, { status: fail }) : Response.json({ dataList: [special], nextCursor: null }));
    const result = await loadCancellations({ ...input, keys: [...keys, "review:9"] }, server(pages, calls));
    assert.equal(calls.length, 5);
    assert.deepEqual(result.rows?.map(r => r.key), fail ? keys : [...keys, "review:9"]);
    assert.deepEqual(result.unavailable, fail ? ["review:9"] : []);
  }
});

test("자동 취소와 구형 안내 뒤에도 시술과 예약 일시 및 취소 여부를 유지한다", () => {
  const notices = chatNotices(["RESERVATION_CREATED", "TRUST_REVIEW_RESERVATION_CANCELED"].map((value, i) => ({
    id: value, senderId: 57, message: "", messageType: "reservation", metaPathList: [
      { key: "MESSAGE_TYPE", value }, { key: "RESERVATION_SOURCE", value: "RESERVATION" },
      { key: "RESERVATION_ID", value: "9" },
      ...i ? [] : [{ key: "TREATMENT_TYPE", value: "헤어" }, { key: "START_AT", value: "2026-12-30T03:00:00Z" }]
    ]
  })), "model-matching", { viewerId: 12 });
  const entry = reservationNotices(notices).get("general:9");
  assert.equal(entry?.details?.treatment, "헤어");
  assert.match(entry?.details?.time ?? "", /12\.30/);
  assert.equal(entry?.canceled, true);
  const legacy = chatNotices(["RESERVATION_CANCELED", "RESERVATION_STARTED"].map(value => ({
    id: value, senderId: 57, message: "", messageType: "reservation", metaPathList: [
      { key: "MESSAGE_TYPE", value }, { key: "TIME_SALE_MENU_RESERVATION_REQUEST_ID", value: "9" }
    ]
  })), "review-special", { viewerId: 12 });
  assert.equal(reservationNotices(legacy).get("review:9")?.canceled, true);
});

test("원래 두 참여자 중 고객만 조회되어도 서버와 대조할 두 ID를 찾고 모호하면 중단한다", () => {
  const customer = { id: 12, role: 1 };
  assert.deepEqual(reservationParticipants(new Map(), [57, 12], [customer]), { designerId: 57, customerId: 12 });
  assert.equal(reservationParticipants(new Map(), [57, 12], [customer, { id: 57, role: 1 }]), null);
  assert.equal(reservationParticipants(new Map(), [12], [customer]), null);
  assert.equal(reservationParticipants(new Map(), [57, 12], []), null);
});
