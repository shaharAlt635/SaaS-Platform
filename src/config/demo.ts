/**
 * The shared demo workspace. Its credentials are public on purpose (README, sign-in page in demo mode);
 * with DEMO_MODE=true the workspace and its accounts are read-only so visitors can't break it.
 */
export const DEMO = {
  emailDomain: "acme.test",
  ownerEmail: "demo@acme.test",
  password: "demo-password-123",
  /** The seeded people, in role order. They all share `password`. */
  accounts: [
    { name: "Alex Morgan", email: "demo@acme.test", role: "OWNER" },
    { name: "Jordan Lee", email: "jordan@acme.test", role: "ADMIN" },
    { name: "Sam Rivera", email: "sam@acme.test", role: "MEMBER" },
    { name: "Riley Chen", email: "riley@acme.test", role: "VIEWER" },
  ],
  organizationSlugs: ["acme", "side-project"],
  homeSlug: "acme",
} as const;

export function isDemoEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${DEMO.emailDomain}`);
}
