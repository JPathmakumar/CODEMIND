export interface AuthUser {
  id: string;
  email: string;
  displayName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  bio?: string | null;
  role?: "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "USER";
  teamRole?: "OWNER" | "ADMIN" | "DEVELOPER" | "MODERATOR" | "TEAM_MEMBER" | null;
  emailVerifiedAt?: string | null;
  createdAt?: string;
}
