export function sessionTokenFromHeaders(cookieHeader?: string, authorizationHeader?: string) {
  const sessionCookie = cookieHeader?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("codemind_session="))
    ?.slice("codemind_session=".length);
  if (sessionCookie && sessionCookie.length <= 256) return sessionCookie;

  const bearerMatch = /^Bearer ([A-Za-z0-9_-]{32,256})$/i.exec(authorizationHeader ?? "");
  return bearerMatch?.[1];
}
