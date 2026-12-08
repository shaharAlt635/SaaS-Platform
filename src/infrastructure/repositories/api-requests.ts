import type { ApiRequestRepository } from "@/application/ports";
import { type ApiRequestEntry, type ApiRequestFilter, isRequestOutcome, type NewApiRequest, type RequestOutcome } from "@/domain/api-requests";
import type { Prisma } from "@/generated/prisma/client";
import type { Database } from "../db";

function where(organizationId: string, since: Date, filter: ApiRequestFilter = {}): Prisma.ApiRequestWhereInput {
  return {
    organizationId,
    createdAt: { gte: since },
    ...(filter.apiKeyId ? { apiKeyId: filter.apiKeyId } : {}),
    ...(filter.outcome
      ? { outcome: filter.outcome }
      : filter.result === "accepted"
        ? { outcome: "accepted" }
        : filter.result === "rejected"
          ? { outcome: { not: "accepted" } }
          : {}),
  };
}

const toOutcome = (value: string): RequestOutcome => (isRequestOutcome(value) ? value : "internal_error");

export class PrismaApiRequestRepository implements ApiRequestRepository {
  constructor(private readonly db: Database) {}

  async record(entry: NewApiRequest): Promise<void> {
    await this.db.apiRequest.create({ data: entry });
  }

  async list(organizationId: string, { since, filter, limit, offset }: { since: Date; filter?: ApiRequestFilter; limit: number; offset: number }): Promise<ApiRequestEntry[]> {
    const rows = await this.db.apiRequest.findMany({
      where: where(organizationId, since, filter),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      skip: offset,
      include: { apiKey: { select: { id: true, name: true, prefix: true } } },
    });
    return rows.map(({ apiKeyId: _key, outcome, ...row }) => ({ ...row, outcome: toOutcome(outcome) }));
  }

  count(organizationId: string, { since, filter }: { since: Date; filter?: ApiRequestFilter }): Promise<number> {
    return this.db.apiRequest.count({ where: where(organizationId, since, filter) });
  }

  async outcomes(organizationId: string, since: Date) {
    const rows = await this.db.apiRequest.groupBy({ by: ["outcome"], where: where(organizationId, since), _count: { _all: true } });
    return rows.map((row) => ({ outcome: toOutcome(row.outcome), count: row._count._all }));
  }
}
