import { apiFetch } from "../fetch";
import { normalizeUser, type UserResponseData } from "./user-response";

interface GetUserResponse {
  data?: UserResponseData;
}

export const getUser = async (userId: number) => {
  const response = await apiFetch<GetUserResponse | null>(
    `/api/v1/users/${userId}`,
    "GET"
  );

  if (!response?.data) {
    throw new Error(`사용자 응답 데이터가 없습니다. userId=${userId}`);
  }

  return normalizeUser(response.data);
};
