import { renderAuthEmail, sendAuthEmail } from "../email/email.service.js";

const INVITATION_HOURS = 24;

function authBaseUrl() {
  return (process.env.APP_BASE_URL || process.env.WEB_ORIGIN || process.env.NETLIFY_SITE_URL || "http://localhost:5173").replace(/\/$/, "");
}

export async function sendTeamInvitationNotification(invitation: { id: string; fullName: string; email: string; role: string }) {
  const webUrl = new URL("/team-accept", `${authBaseUrl()}/`);
  webUrl.searchParams.set("invitationId", invitation.id);
  const mobileUrl = new URL("/team-accept", "codemind:///");
  mobileUrl.searchParams.set("invitationId", invitation.id);
  const message = "You have been invited to join the official CODEMIND team. Open this secure setup link and enter the six-digit setup code shared with you privately by your CODEMIND administrator.";
  const html = renderAuthEmail(
    "CODEMIND team invitation",
    invitation.fullName,
    `${message} Your assigned team role is ${invitation.role}.`,
    webUrl.toString(),
    "Set up team account",
    `${INVITATION_HOURS} hours`,
    mobileUrl.toString(),
  );
  await sendAuthEmail(
    invitation.email,
    "Your CODEMIND team invitation",
    `Hello ${invitation.fullName},\n\n${message}\n\n${webUrl.toString()}\n\nThis invitation expires in ${INVITATION_HOURS} hours.`,
    html,
  );
}
