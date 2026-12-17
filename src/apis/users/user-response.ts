import type { User } from "@/types/user";

export type UserResponseData = Omit<User, "DisplayName"> & {
  displayName?: string | null;
  DisplayName?: string | null;
};

export function normalizeUser(data: UserResponseData): User {
  // 구버전 API는 displayName을 DisplayName으로 변환해 반환했다.
  const { displayName, DisplayName, ...user } = data;
  return { ...user, DisplayName: displayName ?? DisplayName ?? "" };
}
