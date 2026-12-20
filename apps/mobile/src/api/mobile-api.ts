import { createApiClient } from "./client";
import { API_BASE_URL, MOBILE_ORIGIN } from "./config";
import { getSessionToken } from "./session";

export const mobileApi = createApiClient(API_BASE_URL, MOBILE_ORIGIN, globalThis.fetch, getSessionToken);
