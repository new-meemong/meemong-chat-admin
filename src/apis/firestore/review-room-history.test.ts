import test from "node:test";
import assert from "node:assert/strict";
import { reviewRoomHistoryItem } from "./review-room-history.ts";
import { cancellationLabel, loadCancellations } from "./cancellation-history.ts";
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
  assert.deepEqual([...notices.values()].map(n => n.reservationKey), ["general:9", "general:9", "review:9", undefined]);
  assert.equal(notices.get("RESERVATION_CANCELLED")?.canceled, true);
  const record = { actorId: 12, automatic: false, recordedAt: 123, key: "general:9" };
  assert.equal(cancellationLabel(record, [12, 57], []), "#12");
  assert.equal(cancellationLabel(record, [57, 90], []), null);
  assert.equal(cancellationLabel({ ...record, automatic: true }, [12, 57], []), "앱 자동 취소");
});

test("관리자 로그인 후에만 기록을 조회하고 토큰 및 추가 요청 필드를 전달하지 않는다", async () => {
  const input = { name: "fixture", password: "fixture", keys: ["review:9"], actorId: 90 };
  let calls = 0;
  const request: typeof fetch = async (url, options) => {
    calls++;
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    if (url === "https://api.meemong.com/api/v1/auth/admins/login") {
      assert.deepEqual(JSON.parse(String(options.body)), { name: "fixture", password: "fixture" });
      return Response.json({ data: { token: "JWT test-admin" } });
    }
    assert.equal(url, "https://asia-northeast3-new-meemong.cloudfunctions.net/readReservationCancellations");
    assert.equal(new Headers(options.headers).get("Authorization"), "JWT test-admin");
    assert.deepEqual(JSON.parse(String(options.body)), ["review:9"]);
    return Response.json([{ key: "review:9", actorId: 12, recordedAt: 123, automatic: false, extra: true }]);
  };
  assert.equal((await loadCancellations({ ...input, keys: ["invalid"] }, request)).status, 400);
  assert.equal(calls, 0);
  assert.equal((await loadCancellations(input, async () => new Response(null, { status: 400 }))).status, 401);
  assert.deepEqual(await loadCancellations(input, request), {
    status: 200, rows: [{ key: "review:9", actorId: 12, recordedAt: 123, automatic: false }]
  });
  assert.equal(calls, 2);
});

test("101개 예약은 한 번 로그인하고 두 묶음으로 조회하며 뒤 묶음 실패 시 일부만 노출하지 않는다", async () => {
  const keys = Array.from({ length: 101 }, (_, i) => "general:" + (i + 1));
  for (const fail of [false, true]) {
    let calls = 0;
    const result = await loadCancellations({ name: "fixture", password: "fixture", keys }, async (url, opts) => {
      assert.equal(opts?.method, "POST");
      const body = JSON.parse(String(opts.body));
      if (++calls === 1) {
        assert.equal(url, "https://api.meemong.com/api/v1/auth/admins/login");
        assert.deepEqual(body, { name: "fixture", password: "fixture" });
        return Response.json({ data: { token: "JWT test-admin" } });
      }
      assert.equal(url, "https://asia-northeast3-new-meemong.cloudfunctions.net/readReservationCancellations");
      assert.equal(new Headers(opts.headers).get("Authorization"), "JWT test-admin");
      assert.deepEqual(body, calls === 2 ? keys.slice(0, 100) : keys.slice(100));
      if (fail && calls === 3) return new Response(null, { status: 503 });
      return Response.json([{ key: body[0], actorId: 12, recordedAt: 123, automatic: false }]);
    });
    assert.equal(calls, 3);
    assert.equal(result.status, fail ? 503 : 200);
    assert.deepEqual(result.rows?.map(row => row.key), fail ? undefined : ["general:1", "general:101"]);
  }
});

test("관리자 조회는 Firebase 누락 시 정확히 일치하는 리뷰특가 직접 취소만 복구한다", async () => {
  const keys = ["review:9", "review:8", "review:7", "review:3", "general:9"];
  const result = await loadCancellations({ name: "fixture", password: "fixture", designerId: 57, keys }, async (url, opts) => {
    if (url === "https://api.meemong.com/api/v1/auth/admins/login") {
      assert.equal(opts?.method, "POST");
      assert.deepEqual(JSON.parse(String(opts?.body)), { name: "fixture", password: "fixture" });
      return Response.json({ data: { token: "JWT test-admin" } });
    }
    assert.equal(new Headers(opts?.headers).get("Authorization"), "JWT test-admin");
    assert.equal(opts?.redirect, "error");
    if (opts?.method === "POST") {
      assert.equal(url, "https://asia-northeast3-new-meemong.cloudfunctions.net/readReservationCancellations");
      assert.deepEqual(JSON.parse(String(opts.body)), keys);
      return Response.json([]);
    }
    assert.equal(opts?.method, "GET");
    assert.equal(opts?.body, undefined);
    const base = "https://api.meemong.com/api/v1/admins/time-sale-menu-reservation-requests?designerUserId=57&status=CANCELED&cursor=";
    const row = { id: 9, status: "CANCELED", isDirectCancellation: true, designerUserId: 57,
      customerUserId: 12, canceledByUserId: 12, canceledAt: "2026-12-29T00:00:00Z" };
    if (url === base + "10&size=50") return Response.json({ dataList: [
      row, { ...row, id: 8, isDirectCancellation: false }, { ...row, id: 7, canceledByUserId: 13 },
      { ...row, id: 6 }
    ], nextCursor: 6 });
    assert.equal(url, base + "4&size=50");
    return Response.json({ dataList: [{ ...row, id: 3, canceledByUserId: 57 }], nextCursor: null });
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.rows?.map(row => [row.key, row.actorId]), [["review:9", 12], ["review:3", 57]]);
});

test("보완 조회 실패와 디자이너 미확인은 기존 확정 기록을 유지하고 부분 조회로 구분한다", async () => {
  const rows = ["general:9", "review:8"].map(key => ({ key, actorId: 12, automatic: false, recordedAt: 123 }));
  for (const failure of ["missing", "403", "503", "timeout"]) {
    let attempts = 0;
    const result = await loadCancellations({
      name: "fixture", password: "fixture", designerId: failure === "missing" ? undefined : 57,
      keys: ["general:9", "review:8", "review:7"]
    }, async (url, opts) => {
      if (url === "https://api.meemong.com/api/v1/auth/admins/login") {
        assert.equal(opts?.method, "POST");
        assert.deepEqual(JSON.parse(String(opts.body)), { name: "fixture", password: "fixture" });
        return Response.json({ data: { token: "JWT test-admin" } });
      }
      assert.equal(new Headers(opts?.headers).get("Authorization"), "JWT test-admin");
      if (opts?.method === "POST") {
        assert.equal(url, "https://asia-northeast3-new-meemong.cloudfunctions.net/readReservationCancellations");
        assert.deepEqual(JSON.parse(String(opts.body)), ["general:9", "review:8", "review:7"]);
        return Response.json(rows);
      }
      if (opts?.method !== "GET" || opts.body !== undefined ||
          url !== "https://api.meemong.com/api/v1/admins/time-sale-menu-reservation-requests?designerUserId=57&status=CANCELED&cursor=8&size=50")
        throw new Error("unexpected request");
      attempts++;
      if (failure === "timeout") throw new Error("timeout");
      return new Response(null, { status: Number(failure) });
    });
    assert.equal(attempts, failure === "missing" ? 0 : 1);
    assert.deepEqual(result, { status: 200, rows, reviewIncomplete: true });
  }
});
