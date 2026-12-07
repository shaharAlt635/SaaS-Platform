import { DEMO } from "@/config/demo";
import { ROLE_META } from "@/domain/rbac";

/** Demo mode only: the shared accounts, as plain text to copy into the sign-in form. */
export function DemoAccounts() {
  return (
    <section aria-labelledby="demo-accounts-title" className="rounded-xl border bg-card p-4 text-sm shadow-xs">
      <h2 id="demo-accounts-title" className="font-medium">
        Demo accounts
      </h2>
      <p className="mt-0.5 text-muted-foreground">
        Password for all: <span className="font-mono text-foreground select-all">{DEMO.password}</span>
      </p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        {DEMO.accounts.map(({ email, role }) => (
          <div key={email} className="contents">
            <dt className="text-muted-foreground">{ROLE_META[role].label}</dt>
            <dd className="font-mono select-all">{email}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
