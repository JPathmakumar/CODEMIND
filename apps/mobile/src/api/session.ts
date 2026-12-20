import * as SecureStore from "expo-secure-store";

export const SESSION_KEY = "codemind.session.v1";

export const getSessionToken = () => SecureStore.getItemAsync(SESSION_KEY);

export async function saveSessionToken(token: string) {
  await SecureStore.setItemAsync(SESSION_KEY, token);
}

export async function clearSessionToken() {
  await SecureStore.deleteItemAsync(SESSION_KEY);
}
