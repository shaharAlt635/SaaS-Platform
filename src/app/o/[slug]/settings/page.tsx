import { ArrowRight, ScrollText, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type * as React from "react";
import { can, type OrgContext } from "@/application/context";
import { listAuditLog } from "@/application/use-cases/audit-log";
import { getOrganizationPlan } from "@/application/use-cases/billing";
import { listInvitations } from "@/application/use-cases/invitations";
import { listMembers } from "@/application/use-cases/members";
import { ScrollToHash } from "@/components/client";
import { RoleBadge } from "@/components/layout/app-shell";
import { EmptyState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { PlanLimitError } from "@/domain/errors";
import { PLANS, remaining } from "@/domain/plans";
import { ROLE_META, ROLES } from "@/domain/rbac";
import { ActivityFeed } from "@/features/audit/components/activity-feed";
import { InviteMemberDialog, MembersTable, PendingInvitations } from "@/features/members/components/members";
import { DangerZone, OrganizationSettingsForm } from "@/features/organizations/components/organization-forms";
import { container } from "@/infrastructure/container";
import { getOrgContext } from "@/server/session";

export const metadata: Metadata = { title: "Settings" };

const ACTIVITY_PAGE_SIZE = 10;

/** Everything about running the organization itself: details, people, recent activity, roles. */
export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ cursor?: string }>;
}) {
  const ctx = await getOrgContext((await params).slug);
  const { cursor } = await searchParams;
  const isOwner = ctx.membership.role === "OWNER";
  const [members, invitations, plan, owners] = await Promise.all([
    listMembers(container, ctx),
    listInvitations(container, ctx),
    getOrganizationPlan(container, ctx.organization.id),
    isOwner ? container.memberships.countByRole(ctx.organization.id, "OWNER") : 0,
  ]);
  const slug = ctx.organization.slug;
  const seatLimit = PLANS[plan].limits.members;
  const seatsLeft = remaining(seatLimit, members.length + invitations.length);

  return (
    <>
      <PageHeader title="Organization settings" description={`Details, members and recent activity for ${ctx.organization.name}.`} />
      <div className="grid gap-6">
        <section id="general" className="scroll-mt-20">
          <OrganizationSettingsForm organization={ctx.organization} canEdit={can(ctx, "organization:update")} />
        </section>

        <section id="members" className="grid scroll-mt-20 gap-6">
          <Card className="overflow-hidden">
            <CardHeader className="pb-4 sm:flex-row sm:items-start sm:justify-between sm:pb-4">
              <div className="grid gap-1.5">
                <CardTitle>Members</CardTitle>
                <CardDescription>
                  {members.length} member{members.length === 1 ? "" : "s"}
                  {seatLimit === null ? "" : ` · ${seatLimit} seats on the ${PLANS[plan].name} plan`}
                </CardDescription>
              </div>
              {can(ctx, "members:invite") && (
                <InviteMemberDialog
                  slug={slug}
                  viewerRole={ctx.membership.role}
                  seatsLeft={seatsLeft}
                  disabled={container.config.invitationsDisabled}
                />
              )}
            </CardHeader>
            <MembersTable
              members={members.map((member) => ({ ...member, joinedAt: member.joinedAt.toISOString() }))}
              viewer={{
                slug,
                userId: ctx.actor.userId,
                role: ctx.membership.role,
                canUpdate: can(ctx, "members:update"),
                canRemove: can(ctx, "members:remove"),
              }}
            />
          </Card>

          {invitations.length > 0 && (
            <Card className="overflow-hidden">
              <CardHeader className="pb-4 sm:pb-4">
                <CardTitle>Pending invitations</CardTitle>
                <CardDescription>Invitations count toward your seat limit until they expire.</CardDescription>
              </CardHeader>
              <PendingInvitations
                slug={slug}
                canRevoke={can(ctx, "members:invite")}
                invitations={invitations.map((invitation) => ({
                  id: invitation.id,
                  email: invitation.email,
                  role: invitation.role,
                  createdAt: invitation.createdAt.toISOString(),
                  expiresAt: invitation.expiresAt.toISOString(),
                  invitedBy: invitation.invitedBy?.name ?? null,
                }))}
              />
            </Card>
          )}
        </section>

        {can(ctx, "audit_log:read") && (
          <section id="activity" className="scroll-mt-20">
            <RecentActivity ctx={ctx} cursor={cursor} />
          </section>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Your role <RoleBadge role={ctx.membership.role} />
            </CardTitle>
            <CardDescription>What each role can do in this organization.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-3 sm:grid-cols-2">
              {ROLES.map((role) => (
                <div key={role} className="rounded-lg border p-3">
                  <dt className="text-sm font-medium">{ROLE_META[role].label}</dt>
                  <dd className="mt-0.5 text-sm text-muted-foreground">{ROLE_META[role].description}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <DangerZone slug={slug} canDelete={can(ctx, "organization:delete")} canLeave={!isOwner || owners > 1} />
      </div>
      <ScrollToHash />
    </>
  );
}

async function RecentActivity({ ctx, cursor }: { ctx: OrgContext; cursor?: string }) {
  const base = `/o/${ctx.organization.slug}/settings`;
  const header = (
    <CardHeader>
      <CardTitle>Recent activity</CardTitle>
      <CardDescription>Who changed members, keys, settings and billing, and when.</CardDescription>
    </CardHeader>
  );

  let page;
  try {
    page = await listAuditLog(container, ctx, { cursor, limit: ACTIVITY_PAGE_SIZE });
  } catch (error) {
    if (!(error instanceof PlanLimitError)) throw error;
    return (
      <Card>
        {header}
        <EmptyState
          icon={Sparkles}
          title="Unlock the audit log"
          description={error.message}
          action={
            can(ctx, "billing:read") && (
              <Button asChild size="sm">
                <Link href={`/o/${ctx.organization.slug}/billing`}>Upgrade plan</Link>
              </Button>
            )
          }
        />
      </Card>
    );
  }

  return (
    <Card>
      {header}
      <CardContent>
        {page.items.length === 0 ? (
          <EmptyState icon={ScrollText} title="Nothing here yet" description="Changes to members, keys, settings and billing appear here." className="py-6" />
        ) : (
          <ActivityFeed entries={page.items} />
        )}
      </CardContent>
      {(cursor || page.nextCursor) && (
        <CardFooter>
          {cursor && <PageLink href={`${base}#activity`}>Newest</PageLink>}
          {page.nextCursor && (
            <PageLink href={`${base}?cursor=${page.nextCursor}#activity`}>
              Older <ArrowRight />
            </PageLink>
          )}
        </CardFooter>
      )}
    </Card>
  );
}

function PageLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={href}>{children}</Link>
    </Button>
  );
}
