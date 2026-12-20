import { Platform } from "react-native";

const developmentApiUrl = Platform.select({
  android: "http://10.0.2.2:4000/api",
  ios: "http://localhost:4000/api",
  default: "http://localhost:4000/api",
});

export const API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_URL || developmentApiUrl || "http://localhost:4000/api"
).replace(/\/+$/, "");

export const MOBILE_ORIGIN = process.env.EXPO_PUBLIC_APP_ORIGIN || "codemind://app";
