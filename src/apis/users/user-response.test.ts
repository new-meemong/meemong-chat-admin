import assert from "node:assert/strict";
import test from "node:test";
import { normalizeUser } from "./user-response.ts";

const user = {
  id: 1,
  role: 1,
  profileUrl: "",
  sex: "",
  createdAt: "",
  FcmToken: ""
};

test("현재 사용자 API의 displayName을 채팅 참여자 이름으로 사용한다", () => {
  assert.deepEqual(normalizeUser({ ...user, displayName: "모델" }), {
    ...user,
    DisplayName: "모델"
  });
});

test("구버전 이름도 지원하고 두 값이 있으면 현재 이름을 우선한다", () => {
  const legacy = { ...user, role: 2, DisplayName: "이전" };
  assert.equal(normalizeUser(legacy).DisplayName, "이전");
  assert.equal(normalizeUser({ ...legacy, displayName: "현재" }).DisplayName, "현재");
});

test("닉네임이 없으면 화면의 기존 대체 표시를 사용하도록 빈 문자열을 반환한다", () => {
  assert.equal(normalizeUser({ ...user, displayName: null }).DisplayName, "");
  assert.equal(normalizeUser(user).DisplayName, "");
});
