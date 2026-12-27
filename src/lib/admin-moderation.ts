import "server-only";

import { randomUUID } from "node:crypto";
import type { PrismaClient, Prisma } from "@/generated/prisma/client";

export type ModerationStatus = "PENDING" | "APPROVED" | "REJECTED" | "PUBLISHED";
export type ModerationAction = "APPROVE" | "REJECT" | "PUBLISH";
const transitions = {
  APPROVE: { from: "PENDING", to: "APPROVED" },
  REJECT: { from: "PENDING", to: "REJECTED" },
  PUBLISH: { from: "APPROVED", to: "PUBLISHED" },
} as const satisfies Record<
  ModerationAction,
  { from: ModerationStatus; to: ModerationStatus }
>;

export type ModerationQuery = {
  page: number;
  pageSize: number;
  status?: ModerationStatus;
  search?: string;
  sort: "asc" | "desc";
};

export class ModerationError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "CONFLICT" | "INVALID_TRANSITION" | "REASON_REQUIRED",
  ) {
    super(code);
    this.name = "ModerationError";
  }
}

type ModerationDatabase = Pick<
  PrismaClient,
  "$queryRaw" | "menfess" | "moderationLog" | "publicationRemoval"
> & { $transaction: <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T> };

function isUniqueViolation(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    code?: string;
    meta?: { code?: string; driverAdapterError?: { cause?: { originalCode?: string } } };
  };
  const postgresCode = candidate.meta?.code ??
    candidate.meta?.driverAdapterError?.cause?.originalCode;
  return candidate.code === "P2002" || candidate.code === "23505" ||
    (candidate.code === "P2010" && postgresCode === "23505");
}

function queueWhere(query: ModerationQuery) {
  return {
    ...(query.status ? { status: query.status } : {}),
    ...(query.search
      ? { message: { contains: query.search, mode: "insensitive" as const } }
      : {}),
  };
}

export function createAdminModerationRepository(database: ModerationDatabase) {
  return {
    async dashboard() {
      const [counts, recent] =
        await Promise.all([
          database.menfess.groupBy({
            by: ["status"],
            _count: { _all: true },
          }),
          database.moderationLog.findMany({
            orderBy: { createdAt: "desc" },
            take: 8,
            select: {
              id: true,
              action: true,
              fromStatus: true,
              toStatus: true,
              note: true,
              createdAt: true,
              menfessId: true,
              actor: { select: { name: true } },
            },
          }),
        ]);

      return {
        stats: {
          total: counts.reduce((sum, row) => sum + row._count._all, 0),
          pending: counts.find((row) => row.status === "PENDING")?._count._all ?? 0,
          approved: counts.find((row) => row.status === "APPROVED")?._count._all ?? 0,
          published: counts.find((row) => row.status === "PUBLISHED")?._count._all ?? 0,
          rejected: counts.find((row) => row.status === "REJECTED")?._count._all ?? 0,
        },
        recentActivity: recent,
      };
    },

    async list(query: ModerationQuery) {
      const where = queueWhere(query);
      const [total, items] = await Promise.all([
        database.menfess.count({ where }),
        database.menfess.findMany({
          where,
          orderBy: [
            { submittedAt: query.sort },
            { id: query.sort },
          ],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: {
            id: true,
            message: true,
            songRequest: true,
            status: true,
            version: true,
            submittedAt: true,
            photo: { select: { state: true } },
          },
        }),
      ]);

      return {
        items: items.map(({ photo, ...item }) => ({
          ...item,
          hasPhoto: photo?.state === "ATTACHED" &&
            (item.status === "PENDING" || item.status === "APPROVED"),
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
        pageCount: Math.ceil(total / query.pageSize),
      };
    },

    async detail(id: string) {
      return database.menfess.findUnique({
        where: { id },
        select: {
          id: true,
          message: true,
          songRequest: true,
          status: true,
          version: true,
          submittedAt: true,
          updatedAt: true,
          publishedAt: true,
          publicationReference: true,
          photo: { select: { state: true, contentType: true, byteSize: true } },
          publicationRemoval: {
            select: {
              reason: true,
              removedAt: true,
              actor: { select: { name: true } },
            },
          },
          moderationLogs: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              action: true,
              fromStatus: true,
              toStatus: true,
              note: true,
              createdAt: true,
              actor: { select: { name: true } },
            },
          },
        },
      });
    },

    async recordPublicationRemoval(input: {
      id: string;
      actorUserId: string;
      reason: string;
    }) {
      if (!input.reason.trim()) {
        throw new ModerationError("REASON_REQUIRED");
      }

      const current = await database.menfess.findUnique({
        where: { id: input.id },
        select: { status: true },
      });
      if (!current) throw new ModerationError("NOT_FOUND");
      if (current.status !== "PUBLISHED") {
        throw new ModerationError("INVALID_TRANSITION");
      }

      try {
        const [recorded] = await database.$queryRaw<
          Array<{ menfessId: string; removedAt: Date }>
        >`
          INSERT INTO app_private.publication_removal (
            menfess_id, actor_user_id, idempotency_key, reason
          ) VALUES (
            ${input.id}::uuid,
            ${input.actorUserId}::uuid,
            ${randomUUID()}::uuid,
            ${input.reason.trim()}
          )
          RETURNING menfess_id AS "menfessId", removed_at AS "removedAt"
        `;
        if (!recorded) throw new Error("Publication removal returned no record.");
        return recorded;
      } catch (error) {
        if (isUniqueViolation(error)) throw new ModerationError("CONFLICT");
        throw error;
      }
    },

    async moderate(input: {
      id: string;
      actorUserId: string;
      action: ModerationAction;
      expectedVersion: number;
      reason?: string;
      publicationReference?: string;
      idempotencyKey?: string;
    }) {
      if (
        input.action === "REJECT" &&
        !input.reason?.trim()
      ) {
        throw new ModerationError("REASON_REQUIRED");
      }

      try {
        return await database.$transaction(async (transaction) => {
          const current = await transaction.menfess.findUnique({
            where: { id: input.id },
            select: { status: true, version: true },
          });

          if (!current) {
            throw new ModerationError("NOT_FOUND");
          }
          if (current.version !== input.expectedVersion) {
            throw new ModerationError("CONFLICT");
          }

          const transition = transitions[input.action];

          if (current.status !== transition.from) {
            throw new ModerationError("INVALID_TRANSITION");
          }

          const nextStatus = transition.to;
          const now = new Date();
          const updated = await transaction.menfess.updateMany({
            where: {
              id: input.id,
              status: current.status,
              version: input.expectedVersion,
            },
            data: {
              status: nextStatus,
              version: { increment: 1 },
              updatedAt: now,
              ...(input.action === "PUBLISH"
                ? {
                    publishedAt: now,
                    publicationReference: input.publicationReference ?? null,
                  }
                : {}),
            },
          });

          if (updated.count !== 1) {
            throw new ModerationError("CONFLICT");
          }

          const activityAction = input.action === "PUBLISH"
            ? "MARK_PUBLISHED"
            : input.action;
          const note = input.action === "PUBLISH" && input.publicationReference
            ? `Referensi Instagram: ${input.publicationReference}`
            : input.reason?.trim() || null;
          const [activity] = await transaction.$queryRaw<
            Array<{ id: string; createdAt: Date }>
          >`
            INSERT INTO app_private.moderation_log (
              menfess_id,
              actor_user_id,
              idempotency_key,
              action,
              from_status,
              to_status,
              note
            )
            VALUES (
              ${input.id}::uuid,
              ${input.actorUserId}::uuid,
              ${input.idempotencyKey ?? randomUUID()}::uuid,
              ${activityAction}::app_private."ModerationAction",
              ${current.status}::app_private."MenfessStatus",
              ${nextStatus}::app_private."MenfessStatus",
              ${note}
            )
            RETURNING id, created_at AS "createdAt"
          `;
          if (!activity) {
            throw new Error("Moderation log returned no record.");
          }

          if (nextStatus === "REJECTED" || nextStatus === "PUBLISHED") {
            await transaction.menfessPhoto.updateMany({
              where: { menfessId: input.id, state: "ATTACHED" },
              data: { state: "DELETE_PENDING", updatedAt: now },
            });
          }

          return {
            id: input.id,
            status: nextStatus,
            version: input.expectedVersion + 1,
            updatedAt: now,
            publishedAt: input.action === "PUBLISH" ? now : null,
            publicationReference:
              input.action === "PUBLISH"
                ? input.publicationReference ?? null
                : null,
            activity: {
              id: activity.id,
              action: activityAction,
              fromStatus: current.status,
              toStatus: nextStatus,
              note,
              createdAt: activity.createdAt,
            },
          };
        });
      } catch (error) {
        if (error instanceof ModerationError) {
          throw error;
        }
        if (isUniqueViolation(error)) {
          throw new ModerationError("CONFLICT");
        }
        throw error;
      }
    },
  };
}

export type AdminModerationRepository = ReturnType<
  typeof createAdminModerationRepository
>;

// Reuse the individual transition and all its side effects inside a caller's
// transaction. Never opens a nested transaction or commits independently.
export function moderationWithinTransaction(transaction: Prisma.TransactionClient) {
  return createAdminModerationRepository({
    menfess: transaction.menfess,
    moderationLog: transaction.moderationLog,
    publicationRemoval: transaction.publicationRemoval,
    $queryRaw: transaction.$queryRaw.bind(transaction),
    $transaction: async (work) => work(transaction),
  });
}
