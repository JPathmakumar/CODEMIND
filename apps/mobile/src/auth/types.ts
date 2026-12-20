export interface AuthUser {
  id: string;
  email: string;
  displayName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  bio?: string | null;
  emailVerifiedAt?: string | null;
  createdAt?: string;
}
