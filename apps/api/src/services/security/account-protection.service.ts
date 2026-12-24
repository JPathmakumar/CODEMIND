const platformOwnerEmail = (process.env.PLATFORM_OWNER_EMAIL || "pathmakumarjonathan@gmail.com").trim().toLowerCase();
const platformOwnerUserId = process.env.PLATFORM_OWNER_USER_ID?.trim();

export function isPlatformOwner(user: { id: string; email: string }) {
  return platformOwnerUserId
    ? user.id === platformOwnerUserId
    : user.email.trim().toLowerCase() === platformOwnerEmail;
}

export function canChangePlatformOwnerPrivileges(actor: { id: string; email: string }) {
  return isPlatformOwner(actor);
}
