"use client";

import {
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { normalizeInstagramPublicationReference } from "@/lib/instagram-publication";
import { InstagramGraphicEditor } from "@/components/admin/instagram-graphic-editor";
import { SavedGraphicManager } from "@/components/admin/saved-graphic-manager";

export type Status = "PENDING" | "APPROVED" | "REJECTED" | "PUBLISHED";
export type ModerationAction = "APPROVE" | "REJECT" | "PUBLISH" | "REMOVE_PUBLICATION";
type Category = { slug: string; label: string; isActive: boolean };
export type QueueItem = {
  id: string;
  message: string;
  songRequest?: string | null;
  status: Status;
  version: number;
  submittedAt: string;
  hasPhoto?: boolean;
  category: { slug: string; label: string };
};
type Activity = {
  id: string;
  action: "APPROVE" | "REJECT" | "MARK_PUBLISHED";
  fromStatus: Status;
  toStatus: Status;
  note: string | null;
  createdAt: string;
  menfessId: string;
  actor: { name: string };
};
export type DashboardData = {
  stats: {
    total: number;
    pending: number;
    approved: number;
    published: number;
    rejected: number;
  };
  categories: Category[];
  recentActivity: Activity[];
  queue: {
    items: QueueItem[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
  };
};
export type Detail = QueueItem & {
  photo?: { contentType: string; byteSize: number } | null;
  updatedAt: string;
  publishedAt: string | null;
  publicationReference: string | null;
  publicationRemoval: {
    reason: string;
    removedAt: string;
    actor: { name: string };
  } | null;
  trackingCredentials: string;
  moderationLogs: Array<{
    id: string;
    action: Activity["action"];
    fromStatus: Status;
    toStatus: Status;
    note: string | null;
    createdAt: string;
    actor: { name: string };
  }>;
};

export type DetailCache = Map<string, Detail>;

export function detailCacheKey(item: Pick<QueueItem, "id" | "version">) {
  return `${item.id}:${item.version}`;
}

export function readCachedDetail(
  cache: DetailCache,
  item: Pick<QueueItem, "id" | "version">,
) {
  return cache.get(detailCacheKey(item));
}

export function storeCachedDetail(cache: DetailCache, detail: Detail) {
  invalidateCachedDetail(cache, detail.id);
  cache.set(detailCacheKey(detail), detail);
}

export function invalidateCachedDetail(cache: DetailCache, id: string) {
  const prefix = `${id}:`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

type ModerationMutationResult = {
  kind: "MODERATION";
  id: string;
  status: Status;
  version: number;
  updatedAt: string;
  publishedAt: string | null;
  publicationReference: string | null;
  activity: Activity;
};

type PublicationRemovalResult = {
  kind: "PUBLICATION_REMOVAL";
  menfessId: string;
  reason: string;
  removedAt: string;
  actor: { name: string };
};

type ActionResponse = {
  result: ModerationMutationResult | PublicationRemovalResult;
};

const statuses: Array<{ value: Status | ""; label: string }> = [
  { value: "", label: "Semua status" },
  { value: "PENDING", label: "Menunggu" },
  { value: "APPROVED", label: "Disetujui" },
  { value: "PUBLISHED", label: "Dipublikasikan" },
  { value: "REJECTED", label: "Ditolak" },
];

const statusLabels: Record<Status, string> = {
  PENDING: "Menunggu",
  APPROVED: "Disetujui",
  PUBLISHED: "Dipublikasikan",
  REJECTED: "Ditolak",
};

const actionLabels: Record<Activity["action"], string> = {
  APPROVE: "Menyetujui",
  REJECT: "Menolak",
  MARK_PUBLISHED: "Mempublikasikan",
};

const targetStatuses = {
  APPROVE: "APPROVED",
  REJECT: "REJECTED",
  PUBLISH: "PUBLISHED",
} as const satisfies Record<Exclude<ModerationAction, "REMOVE_PUBLICATION">, Status>;

const statKeys: Record<Status, keyof DashboardData["stats"]> = {
  PENDING: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
  PUBLISHED: "published",
};

export function applyOptimisticModeration(
  data: DashboardData | undefined,
  detail: Detail,
  input: {
    action: Exclude<ModerationAction, "REMOVE_PUBLICATION">;
    activeStatus: Status | "";
    publicationReference?: string;
    timestamp: string;
  },
) {
  const nextStatus = targetStatuses[input.action];
  const fromKey = statKeys[detail.status];
  const toKey = statKeys[nextStatus];
  const removeFromQueue = Boolean(
    input.activeStatus && input.activeStatus !== nextStatus,
  );
  const queueContainsItem = Boolean(
    data?.queue.items.some((item) => item.id === detail.id),
  );
  const nextQueueTotal = data
    ? Math.max(
        0,
        data.queue.total - (removeFromQueue && queueContainsItem ? 1 : 0),
      )
    : 0;

  return {
    data: data
      ? {
          ...data,
          stats: {
            ...data.stats,
            [fromKey]: Math.max(0, data.stats[fromKey] - 1),
            [toKey]: data.stats[toKey] + 1,
          },
          queue: {
            ...data.queue,
            items: data.queue.items.flatMap((item) => {
              if (item.id !== detail.id) return [item];
              if (removeFromQueue) return [];
              return [
                {
                  ...item,
                  status: nextStatus,
                  version: detail.version + 1,
                  hasPhoto: nextStatus === "APPROVED" && item.hasPhoto,
                },
              ];
            }),
            total: nextQueueTotal,
            pageCount: Math.ceil(nextQueueTotal / data.queue.pageSize),
          },
        }
      : undefined,
    detail: {
      ...detail,
      status: nextStatus,
      version: detail.version + 1,
      hasPhoto: nextStatus === "APPROVED" && detail.hasPhoto,
      photo: nextStatus === "APPROVED" ? detail.photo : null,
      updatedAt: input.timestamp,
      ...(input.action === "PUBLISH"
        ? {
            publishedAt: input.timestamp,
            publicationReference: input.publicationReference ?? null,
          }
        : {}),
    },
  };
}

export function applyConfirmedModeration(
  data: DashboardData | undefined,
  detail: Detail | undefined,
  result: ModerationMutationResult,
) {
  const moderationLog = {
    id: result.activity.id,
    action: result.activity.action,
    fromStatus: result.activity.fromStatus,
    toStatus: result.activity.toStatus,
    note: result.activity.note,
    createdAt: result.activity.createdAt,
    actor: result.activity.actor,
  };

  return {
    data: data
      ? {
          ...data,
          recentActivity: [
            result.activity,
            ...data.recentActivity.filter(
              (activity) => activity.id !== result.activity.id,
            ),
          ].slice(0, 8),
          queue: {
            ...data.queue,
            items: data.queue.items.map((item) =>
              item.id === result.id
                ? {
                    ...item,
                    status: result.status,
                    version: result.version,
                    hasPhoto: result.status === "APPROVED" && item.hasPhoto,
                  }
                : item,
            ),
          },
        }
      : undefined,
    detail:
      detail?.id === result.id
        ? {
            ...detail,
            status: result.status,
            version: result.version,
            hasPhoto: result.status === "APPROVED" && detail.hasPhoto,
            photo: result.status === "APPROVED" ? detail.photo : null,
            updatedAt: result.updatedAt,
            publishedAt: result.publishedAt,
            publicationReference: result.publicationReference,
            moderationLogs: [
              moderationLog,
              ...detail.moderationLogs.filter(
                (activity) => activity.id !== result.activity.id,
              ),
            ],
          }
        : detail,
  };
}

export async function runOptimisticModerationRequest<T>(input: {
  apply: () => void;
  request: () => Promise<T>;
  confirm: (result: T) => void;
  rollback: () => void;
}) {
  input.apply();
  try {
    const result = await input.request();
    input.confirm(result);
    return result;
  } catch (error) {
    input.rollback();
    throw error;
  }
}

export async function runModerationActionOnce(
  lock: { current: boolean },
  action: ModerationAction,
  perform: (action: ModerationAction) => Promise<boolean>,
) {
  if (lock.current) return false;
  lock.current = true;
  try {
    return await perform(action);
  } finally {
    lock.current = false;
  }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

async function readResponse<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? "Permintaan belum dapat diproses.");
  }
  return body;
}

export function ModerationDashboard({ generatedGraphicPersistenceEnabled = false }: { generatedGraphicPersistenceEnabled?: boolean }) {
  const [data, setData] = useState<DashboardData>();
  const [detail, setDetail] = useState<Detail>();
  const [selectedId, setSelectedId] = useState<string>();
  const [selectedPreview, setSelectedPreview] = useState<QueueItem>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string>();
  const [detailSource, setDetailSource] = useState<"server" | "cache">();
  const [detailRetry, setDetailRetry] = useState(0);
  const [status, setStatus] = useState<Status | "">("PENDING");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<"asc" | "desc">("desc");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [reason, setReason] = useState("");
  const [publicationReference, setPublicationReference] = useState("");
  const [acting, setActing] = useState(false);
  const [confirmation, setConfirmation] = useState<ModerationAction>();
  const actingRef = useRef(false);
  const actionTrigger = useRef<HTMLElement | null>(null);
  const detailCache = useRef<DetailCache>(new Map());
  const detailRequest = useRef<
    | {
        key: string;
        controller: AbortController;
        promise: Promise<Detail>;
      }
    | undefined
  >(undefined);
  const query = useMemo(() => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "20",
      sort,
    });
    if (status) params.set("status", status);
    if (category) params.set("category", category);
    if (appliedSearch) params.set("search", appliedSearch);
    return params.toString();
  }, [appliedSearch, category, page, sort, status]);
  const selectedDetail =
    selectedId && detail?.id === selectedId ? detail : undefined;
  const selectedQueuePreview =
    selectedId && selectedPreview?.id === selectedId
      ? selectedPreview
      : undefined;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/moderation?${query}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(readResponse<DashboardData>)
      .then(setData)
      .catch((reasonValue: unknown) => {
        if (reasonValue instanceof DOMException && reasonValue.name === "AbortError") {
          return;
        }
        setError(
          reasonValue instanceof Error
            ? reasonValue.message
            : "Data moderasi belum dapat dimuat.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query]);

  useEffect(() => {
    if (!selectedId || !selectedQueuePreview) return;
    const requestKey = detailCacheKey(selectedQueuePreview);
    const cached = readCachedDetail(detailCache.current, selectedQueuePreview);

    if (cached) {
      if (detailRequest.current?.key !== requestKey) {
        detailRequest.current?.controller.abort();
      }
      setDetail(cached);
      setDetailLoading(false);
      setDetailError(undefined);
      setDetailSource("cache");
      return;
    }

    if (detailRequest.current?.key !== requestKey) {
      detailRequest.current?.controller.abort();
      const controller = new AbortController();
      const promise = fetch(`/api/admin/moderation/${selectedId}`, {
        cache: "no-store",
        signal: controller.signal,
      })
        .then(readResponse<{ item: Detail }>)
        .then(({ item }) => item);
      const request = { key: requestKey, controller, promise };
      detailRequest.current = request;
      void promise.then(
        () => {
          if (detailRequest.current === request) detailRequest.current = undefined;
        },
        () => {
          if (detailRequest.current === request) detailRequest.current = undefined;
        },
      );
    }

    const request = detailRequest.current;
    if (!request) return;
    let current = true;
    setDetailLoading(true);
    setDetailError(undefined);
    setDetailSource(undefined);

    void request.promise.then(
      (item) => {
        storeCachedDetail(detailCache.current, item);
        if (!current) return;
        setDetail(item);
        setDetailLoading(false);
        setDetailSource("server");
        if (item.version !== selectedQueuePreview.version) {
          setSelectedPreview(item);
        }
      },
      (reasonValue: unknown) => {
        if (!current) return;
        if (reasonValue instanceof DOMException && reasonValue.name === "AbortError") {
          return;
        }
        setDetailLoading(false);
        setDetailError(
          reasonValue instanceof Error
            ? reasonValue.message
            : "Detail belum dapat dimuat.",
        );
      },
    );

    return () => {
      current = false;
    };
  }, [detailRetry, selectedId, selectedQueuePreview]);

  useEffect(
    () => () => {
      detailRequest.current?.controller.abort();
      detailCache.current.clear();
    },
    [],
  );

  function selectQueueItem(item: QueueItem) {
    const cached = readCachedDetail(detailCache.current, item);
    if (!cached) invalidateCachedDetail(detailCache.current, item.id);
    setActionError(undefined);
    setDetailError(undefined);
    setDetail(cached);
    setDetailLoading(!cached);
    setDetailSource(cached ? "cache" : undefined);
    setReason("");
    setPublicationReference("");
    setSelectedPreview(item);
    setSelectedId(item.id);
  }

  function retrySelectedDetail() {
    if (!selectedQueuePreview) return;
    invalidateCachedDetail(detailCache.current, selectedQueuePreview.id);
    detailRequest.current?.controller.abort();
    detailRequest.current = undefined;
    setDetail(undefined);
    setDetailError(undefined);
    setDetailLoading(true);
    setDetailSource(undefined);
    setDetailRetry((value) => value + 1);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextSearch = search.trim();
    if (nextSearch === appliedSearch && page === 1) {
      void reload().catch(() => setError("Data belum dapat dimuat."));
      return;
    }
    setLoading(true);
    setError(undefined);
    setPage(1);
    setAppliedSearch(nextSearch);
  }

  async function performAction(action: ModerationAction) {
    if (!selectedDetail) return false;
    const previousData = data;
    const previousDetail = selectedDetail;
    const normalizedPublicationReference = normalizeInstagramPublicationReference(
      publicationReference.trim() || undefined,
    );
    const optimistic = action === "REMOVE_PUBLICATION"
      ? undefined
      : applyOptimisticModeration(data, selectedDetail, {
          action,
          activeStatus: status,
          ...(normalizedPublicationReference
            ? { publicationReference: normalizedPublicationReference }
            : {}),
          timestamp: new Date().toISOString(),
        });

    setActing(true);
    setActionError(undefined);
    try {
      await runOptimisticModerationRequest({
        apply: () => {
          if (!optimistic) return;
          invalidateCachedDetail(detailCache.current, previousDetail.id);
          setData(optimistic.data);
          setDetail(optimistic.detail);
          setDetailSource(undefined);
        },
        request: async () => {
          const response = await fetch(
            `/api/admin/moderation/${previousDetail.id}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action,
                expectedVersion: previousDetail.version,
                ...(["REJECT", "REMOVE_PUBLICATION"].includes(action) && reason.trim()
                  ? { reason: reason.trim() }
                  : {}),
                ...(action === "PUBLISH" && publicationReference.trim()
                  ? { publicationReference: publicationReference.trim() }
                  : {}),
              }),
            },
          );
          return readResponse<ActionResponse>(response);
        },
        confirm: ({ result }) => {
          if (result.kind === "MODERATION") {
            const confirmedDetail = applyConfirmedModeration(
              undefined,
              optimistic?.detail ?? previousDetail,
              result,
            ).detail;
            if (confirmedDetail) {
              storeCachedDetail(detailCache.current, confirmedDetail);
            }
            setData((current) =>
              applyConfirmedModeration(current, undefined, result).data,
            );
            setDetail((current) =>
              applyConfirmedModeration(undefined, current, result).detail,
            );
            setSelectedPreview((current) =>
              current?.id === result.id
                ? {
                    ...current,
                    status: result.status,
                    version: result.version,
                    hasPhoto: result.status === "APPROVED" && current.hasPhoto,
                  }
                : current,
            );
            setDetailSource("server");
            return;
          }
          const updatedDetail = {
            ...previousDetail,
            publicationRemoval: {
              reason: result.reason,
              removedAt: result.removedAt,
              actor: result.actor,
            },
          };
          storeCachedDetail(detailCache.current, updatedDetail);
          setDetail((current) =>
            current?.id === result.menfessId ? updatedDetail : current,
          );
          setDetailSource("server");
        },
        rollback: () => {
          if (!optimistic) return;
          storeCachedDetail(detailCache.current, previousDetail);
          setData(previousData);
          setDetail((current) =>
            current?.id === previousDetail.id ? previousDetail : current,
          );
          setDetailSource("cache");
        },
      });
      setReason("");
      setPublicationReference("");
    } catch (reasonValue) {
      setActionError(
        reasonValue instanceof Error
          ? reasonValue.message
          : "Aksi moderasi belum dapat disimpan.",
      );
      try {
        await reload(false);
      } catch {
        setError("Data belum dapat dimuat ulang.");
      }
      setActing(false);
      return false;
    }

    setActing(false);
    return true;
  }

  function requestConfirmation(action: ModerationAction) {
    actionTrigger.current = document.activeElement as HTMLElement | null;
    setActionError(undefined);
    setConfirmation(action);
  }

  function closeConfirmation() {
    if (actingRef.current) return;
    setConfirmation(undefined);
    window.setTimeout(() => actionTrigger.current?.focus(), 0);
  }

  async function confirmAction() {
    if (!confirmation) return;
    const succeeded = await runModerationActionOnce(
      actingRef,
      confirmation,
      performAction,
    );
    if (succeeded) closeConfirmation();
  }

  async function reload(blocking = true) {
    if (blocking) setLoading(true);
    setError(undefined);
    try {
      const [next, nextDetail] = await Promise.all([
        fetch(`/api/admin/moderation?${query}`, { cache: "no-store" }).then(
          readResponse<DashboardData>,
        ),
        selectedId
          ? fetch(`/api/admin/moderation/${selectedId}`, {
              cache: "no-store",
            }).then(readResponse<{ item: Detail }>)
          : Promise.resolve(undefined),
      ]);
      setData(next);
      if (nextDetail) {
        storeCachedDetail(detailCache.current, nextDetail.item);
        setDetail(nextDetail.item);
        setSelectedPreview(nextDetail.item);
        setDetailLoading(false);
        setDetailError(undefined);
        setDetailSource("server");
      }
    } finally {
      if (blocking) setLoading(false);
    }
  }

  function changeQueueFilter(update: () => void) {
    setLoading(true);
    setError(undefined);
    update();
  }

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-bm-gold">
            Ruang kendali
          </p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-bm-brand md:text-4xl">
            Moderasi menfess
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-bm-muted">
            Tinjau cerita dengan cermat. Identitas pengirim dan kredensial
            pelacakan tidak ditampilkan kepada moderator.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <SavedGraphicManager persistenceEnabled={generatedGraphicPersistenceEnabled} />
        <button
          type="button"
          disabled={loading}
          onClick={() => void reload().catch(() => setError("Data belum dapat dimuat."))}
          className="rounded-xl border border-bm-border bg-white px-4 py-3 text-sm font-bold text-bm-brand hover:bg-bm-admin-surface-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand"
        >
          Muat ulang
        </button>
        </div>
      </section>

      <section
        id="dashboard-summary"
        aria-label="Ringkasan menfess"
        className="scroll-mt-24 grid gap-4 sm:grid-cols-2 xl:grid-cols-5"
      >
        <StatCard label="Total kiriman" value={data?.stats.total} tone="green" />
        <StatCard label="Menunggu moderasi" value={data?.stats.pending} tone="gold" />
        <StatCard label="Disetujui, belum tayang" value={data?.stats.approved} tone="mint" />
        <StatCard label="Dipublikasikan" value={data?.stats.published} tone="green" />
        <StatCard label="Ditolak" value={data?.stats.rejected} tone="neutral" />
      </section>

      <section
        id="moderation-queue"
        className="scroll-mt-24 grid items-start gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(340px,0.7fr)]"
      >
        <div className="overflow-hidden rounded-[22px] border border-bm-border bg-white shadow-sm">
          <div className="border-b border-bm-border p-5 md:p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-extrabold text-bm-brand">Antrean moderasi</h2>
                <p className="mt-1 text-sm text-bm-muted">
                  {data ? `${data.queue.total} kiriman ditemukan` : "Memuat antrean…"}
                </p>
              </div>
            </div>
            <form
              onSubmit={submitSearch}
              className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              <label className="text-xs font-bold text-bm-brand sm:col-span-2 xl:col-span-1">
                Cari isi pesan
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  maxLength={200}
                  className="mt-1.5 h-11 w-full rounded-xl border border-bm-border px-3 text-sm font-normal text-bm-text outline-none focus:border-bm-brand focus:ring-2 focus:ring-bm-brand/15"
                  placeholder="Kata atau frasa…"
                />
              </label>
              <label className="text-xs font-bold text-bm-brand">
                Status
                <select
                  value={status}
                  onChange={(event) => {
                    changeQueueFilter(() => {
                      setStatus(event.target.value as Status | "");
                      setPage(1);
                    });
                  }}
                  className="mt-1.5 h-11 w-full rounded-xl border border-bm-border bg-white px-3 text-sm font-normal text-bm-text"
                >
                  {statuses.map((item) => (
                    <option key={item.value || "all"} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold text-bm-brand">
                Kategori
                <select
                  value={category}
                  onChange={(event) => {
                    changeQueueFilter(() => {
                      setCategory(event.target.value);
                      setPage(1);
                    });
                  }}
                  className="mt-1.5 h-11 w-full rounded-xl border border-bm-border bg-white px-3 text-sm font-normal text-bm-text"
                >
                  <option value="">Semua kategori</option>
                  {data?.categories.map((item) => (
                    <option key={item.slug} value={item.slug}>
                      {item.label}{item.isActive ? "" : " (nonaktif)"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold text-bm-brand">
                Urutan tanggal
                <select
                  value={sort}
                  onChange={(event) => {
                    changeQueueFilter(() => {
                      setSort(event.target.value as "asc" | "desc");
                      setPage(1);
                    });
                  }}
                  className="mt-1.5 h-11 w-full rounded-xl border border-bm-border bg-white px-3 text-sm font-normal text-bm-text"
                >
                  <option value="desc">Terbaru</option>
                  <option value="asc">Terlama</option>
                </select>
              </label>
              <button
                type="submit"
                className="rounded-xl bg-bm-brand px-4 py-3 text-sm font-bold text-white hover:bg-bm-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand sm:col-span-2 xl:col-span-4"
              >
                Terapkan pencarian
              </button>
            </form>
          </div>

          {error ? (
            <div className="m-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
              {error}
            </div>
          ) : null}
          {loading ? (
            <p className="p-8 text-center text-sm text-bm-muted" role="status">
              Memuat antrean…
            </p>
          ) : null}
          {!loading && !error && data?.queue.items.length === 0 ? (
            <div className="p-10 text-center">
              <p className="font-bold text-bm-brand">Tidak ada kiriman di sini.</p>
              <p className="mt-2 text-sm text-bm-muted">
                Ubah filter atau coba pencarian lain.
              </p>
            </div>
          ) : null}
          {!loading && !error && data?.queue.items.length ? (
            <>
              <ul className="divide-y divide-bm-border">
                {data.queue.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => selectQueueItem(item)}
                      aria-pressed={selectedId === item.id}
                      className={`block w-full px-5 py-4 text-left transition-colors hover:bg-bm-admin-surface-soft focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-bm-brand md:px-6 ${
                        selectedId === item.id ? "bg-bm-mint/60" : ""
                      }`}
                    >
                      <span className="flex flex-wrap items-center justify-between gap-3">
                        <span className="flex items-center gap-2">
                          <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusStyle(item.status)}`}>
                            {statusLabels[item.status]}
                          </span>
                          <span className="text-xs font-semibold text-bm-gold">
                            {item.category.label}
                          </span>
                        </span>
                        <time className="text-xs text-bm-muted" dateTime={item.submittedAt}>
                          {formatDate(item.submittedAt)}
                        </time>
                      </span>
                      <span className="mt-3 block whitespace-pre-wrap break-words text-sm leading-6 text-bm-text">
                        {item.message}
                      </span>
                      <span className="mt-2 block text-[11px] text-bm-muted">
                        Referensi internal · {item.id.slice(0, 8)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-3 border-t border-bm-border px-5 py-4">
                <p className="text-xs text-bm-muted">
                  Halaman {data.queue.page} dari {Math.max(data.queue.pageCount, 1)}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1 || loading}
                    onClick={() =>
                      changeQueueFilter(() =>
                        setPage((value) => Math.max(1, value - 1)),
                      )
                    }
                    className="rounded-lg border border-bm-border px-3 py-2 text-xs font-bold text-bm-brand disabled:opacity-45"
                  >
                    Sebelumnya
                  </button>
                  <button
                    type="button"
                    disabled={page >= data.queue.pageCount || loading}
                    onClick={() =>
                      changeQueueFilter(() => setPage((value) => value + 1))
                    }
                    className="rounded-lg border border-bm-border px-3 py-2 text-xs font-bold text-bm-brand disabled:opacity-45"
                  >
                    Berikutnya
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </div>

        <div className="space-y-6">
          <SubmissionDetail
            generatedGraphicPersistenceEnabled={generatedGraphicPersistenceEnabled}
            detail={selectedDetail}
            preview={selectedQueuePreview}
            selected={Boolean(selectedId)}
            detailError={detailError}
            detailLoading={detailLoading}
            detailSource={detailSource}
            reason={reason}
            onReasonChange={setReason}
            onAction={requestConfirmation}
            onRetry={retrySelectedDetail}
            actionError={actionError}
            acting={acting}
          />
          <RecentActivity activities={data?.recentActivity ?? []} loading={loading} />
        </div>
      </section>
      <ModerationConfirmationDialog
        action={confirmation}
        acting={acting}
        detail={selectedDetail}
        error={actionError}
        publicationReference={publicationReference}
        reason={reason}
        onCancel={closeConfirmation}
        onConfirm={() => void confirmAction()}
        onPublicationReferenceChange={setPublicationReference}
      />
    </div>
  );
}

function StatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value?: number;
  tone: "green" | "gold" | "mint" | "neutral";
}) {
  const tones = {
    green: "border-l-bm-brand",
    gold: "border-l-bm-accent",
    mint: "border-l-[#8cae9d]",
    neutral: "border-l-[#a9b0aa]",
  };
  return (
    <article className={`rounded-2xl border border-bm-border border-l-4 ${tones[tone]} bg-white p-5 shadow-sm`}>
      <p className="text-xs font-bold uppercase tracking-wide text-bm-muted">{label}</p>
      <p className="mt-3 text-3xl font-extrabold tabular-nums text-bm-brand">
        {value ?? "—"}
      </p>
    </article>
  );
}

function statusStyle(status: Status) {
  if (status === "PENDING") return "bg-amber-50 text-amber-800";
  if (status === "APPROVED") return "bg-emerald-50 text-emerald-800";
  if (status === "PUBLISHED") return "bg-bm-mint text-bm-brand";
  return "bg-stone-100 text-stone-700";
}

export function SubmissionDetail({
  generatedGraphicPersistenceEnabled = false,
  detail,
  preview,
  selected,
  detailError,
  detailLoading,
  detailSource,
  reason,
  onReasonChange,
  onAction,
  onRetry,
  actionError,
  acting,
}: {
  generatedGraphicPersistenceEnabled?: boolean;
  detail?: Detail;
  preview?: QueueItem;
  selected: boolean;
  detailError?: string;
  detailLoading: boolean;
  detailSource?: "server" | "cache";
  reason: string;
  onReasonChange: (value: string) => void;
  onAction: (action: ModerationAction) => void;
  onRetry: () => void;
  actionError?: string;
  acting: boolean;
}) {
  const [graphicEditorId, setGraphicEditorId] = useState<string>();
  const displayItem = detail ?? preview;
  const safePublicationReference = normalizeInstagramPublicationReference(
    detail?.publicationReference ?? undefined,
  );

  return (
    <section
      aria-busy={acting || detailLoading || undefined}
      className="rounded-[22px] border border-bm-border bg-white p-5 shadow-sm md:p-6"
    >
      <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-bm-gold">
        Ruang tinjau
      </p>
      <h2 className="mt-2 text-xl font-extrabold text-bm-brand">Detail kiriman</h2>
      {displayItem && (displayItem.status === "PENDING" || displayItem.status === "APPROVED") ? (
        <button
          type="button"
          disabled={acting}
          onClick={() => setGraphicEditorId(displayItem.id)}
          className="mt-4 rounded-xl border border-bm-brand bg-white px-4 py-2.5 text-sm font-bold text-bm-brand hover:bg-bm-mint disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand"
        >
          Edit / Generate Post
        </button>
      ) : null}
      {!selected ? (
        <p className="mt-4 rounded-xl bg-bm-admin-surface-soft p-4 text-sm leading-6 text-bm-muted">
          Pilih kiriman dari antrean untuk membaca riwayat dan mengambil tindakan.
        </p>
      ) : null}
      {selected && !displayItem ? (
        <p className="mt-4 text-sm text-bm-muted" role="status">
          Menyiapkan detail…
        </p>
      ) : null}
      {displayItem ? (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${statusStyle(displayItem.status)}`}>
              {statusLabels[displayItem.status]}
            </span>
            <span className="text-xs font-bold text-bm-gold">{displayItem.category.label}</span>
          </div>
          <p className="mt-3 text-xs text-bm-muted">
            Dikirim {formatDate(displayItem.submittedAt)} · versi {displayItem.version}
          </p>
          {acting ? (
            <p
              className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
              role="status"
            >
              Perubahan ditampilkan sementara · menyimpan ke server…
            </p>
          ) : null}
          <div className="mt-5 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-bm-border bg-[#fdfbf6] p-4 text-sm leading-7 text-bm-text">
            {displayItem.message}
          </div>
          {displayItem.songRequest ? (
            <p className="mt-3 break-words rounded-xl border border-bm-border bg-bm-admin-surface-soft px-4 py-3 text-sm text-bm-text">
              <span className="font-bold text-bm-brand">Request lagu (manual Instagram): </span>
              {displayItem.songRequest}
            </p>
          ) : null}
          {displayItem.hasPhoto && (displayItem.status === "PENDING" || displayItem.status === "APPROVED") ? (
            <AdminPhoto key={`${displayItem.id}:${displayItem.version}`} id={displayItem.id} />
          ) : null}
          {detailLoading ? (
            <div
              aria-label="Memuat riwayat dan data publikasi"
              className="mt-4 space-y-2 rounded-xl border border-bm-border bg-bm-admin-surface-soft p-4"
              role="status"
            >
              <p className="text-xs font-semibold text-bm-muted">
                Memuat riwayat dan data publikasi…
              </p>
              <span className="block h-2.5 w-4/5 animate-pulse rounded-full bg-bm-border" />
              <span className="block h-2.5 w-3/5 animate-pulse rounded-full bg-bm-border" />
            </div>
          ) : null}
          {detailError ? (
            <div
              className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
              role="alert"
            >
              <p>{detailError}</p>
              <button
                className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-bold text-red-800 hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                onClick={onRetry}
                type="button"
              >
                Coba lagi
              </button>
            </div>
          ) : null}
          {detailSource === "cache" && detail ? (
            <p className="mt-3 text-[11px] leading-5 text-bm-muted" role="status">
              Detail versi {detail.version} ditampilkan dari cache sesi. Gunakan Muat ulang untuk sinkronisasi manual.
            </p>
          ) : null}
          {detail ? (
            <>
          <p className="mt-3 text-xs leading-5 text-bm-muted">
            {detail.trackingCredentials}
          </p>
          {safePublicationReference ? (
            <p className="mt-3 text-xs leading-5 text-bm-muted">
              Referensi publikasi:{" "}
              <a
                className="font-bold text-bm-brand underline"
                href={safePublicationReference}
                rel="noreferrer noopener"
                target="_blank"
              >
                Buka posting Instagram
              </a>
            </p>
          ) : null}

          <div className="mt-6 border-t border-bm-border pt-5">
            <h3 className="text-sm font-extrabold text-bm-brand">Riwayat moderasi</h3>
            {detail.moderationLogs.length ? (
              <ol className="mt-3 space-y-3">
                {detail.moderationLogs.map((log) => (
                  <li key={log.id} className="border-l-2 border-bm-accent pl-3">
                    <p className="text-xs font-bold text-bm-brand">
                      {actionLabels[log.action]} · {statusLabels[log.fromStatus]} → {statusLabels[log.toStatus]}
                    </p>
                    <p className="mt-1 text-[11px] text-bm-muted">
                      {log.actor.name} · {formatDate(log.createdAt)}
                    </p>
                    {log.note ? (
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-bm-text">
                        {log.note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-xs text-bm-muted">Belum ada tindakan moderasi.</p>
            )}
          </div>

          {detail.status !== "REJECTED" && detail.status !== "PUBLISHED" ? (
            <div className="mt-6 space-y-3 border-t border-bm-border pt-5">
              {detail.status === "PENDING" ? (
                <>
                  <label className="block text-xs font-bold text-bm-brand" htmlFor="moderation-reason">
                    Alasan penolakan <span className="font-normal text-bm-muted">(wajib jika menolak)</span>
                    <textarea
                      id="moderation-reason"
                      value={reason}
                      onChange={(event) => onReasonChange(event.target.value)}
                      maxLength={1_000}
                      rows={3}
                      className="mt-2 w-full resize-y rounded-xl border border-bm-border px-3 py-2.5 text-sm font-normal text-bm-text outline-none focus:border-bm-brand focus:ring-2 focus:ring-bm-brand/15"
                      placeholder="Jelaskan alasan penolakan secara singkat dan profesional."
                    />
                  </label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => onAction("APPROVE")}
                      className="rounded-xl bg-bm-brand px-4 py-3 text-sm font-bold text-white hover:bg-bm-deep disabled:opacity-50"
                    >
                      Setujui
                    </button>
                    <button
                      type="button"
                      disabled={acting || !reason.trim()}
                      onClick={() => onAction("REJECT")}
                      className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800 hover:bg-red-100 disabled:opacity-50"
                    >
                      Tolak kiriman
                    </button>
                  </div>
                </>
              ) : (
                <>
                {detail.hasPhoto ? (
                  <p className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                    Unduh foto dan pastikan posting Instagram sudah terbit sebelum mengonfirmasi. Setelah konfirmasi, foto pribadi ini akan dihapus.
                  </p>
                ) : null}
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => onAction("PUBLISH")}
                  className="w-full rounded-xl bg-bm-brand px-4 py-3 text-sm font-bold text-white hover:bg-bm-deep disabled:opacity-50"
                >
                  Tandai dipublikasikan
                </button>
                </>
              )}
              {actionError ? (
                <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-5 text-red-800" role="alert">
                  {actionError}
                </p>
              ) : null}
            </div>
          ) : null}
          {detail.status === "PUBLISHED" ? (
            detail.publicationRemoval ? (
              <div className="mt-5 rounded-xl bg-bm-mint p-3 text-xs leading-5 text-bm-brand">
                <p className="font-bold">Publikasi telah dicatat sebagai dihapus.</p>
                <p>{detail.publicationRemoval.actor.name} · {formatDate(detail.publicationRemoval.removedAt)}</p>
                <p className="mt-1 whitespace-pre-wrap">{detail.publicationRemoval.reason}</p>
              </div>
            ) : (
              <div className="mt-6 space-y-3 border-t border-bm-border pt-5">
                <label className="block text-xs font-bold text-bm-brand" htmlFor="publication-removal-reason">
                  Alasan penghapusan publikasi
                  <textarea id="publication-removal-reason" value={reason} onChange={(event) => onReasonChange(event.target.value)} maxLength={1_000} rows={3} className="mt-2 w-full resize-y rounded-xl border border-bm-border px-3 py-2.5 text-sm font-normal text-bm-text outline-none focus:border-bm-brand focus:ring-2 focus:ring-bm-brand/15" />
                </label>
                <button type="button" disabled={acting || !reason.trim()} onClick={() => onAction("REMOVE_PUBLICATION")} className="w-full rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800 disabled:opacity-50">
                  Catat penghapusan publikasi
                </button>
              </div>
            )
          ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {displayItem && (displayItem.status === "PENDING" || displayItem.status === "APPROVED") && graphicEditorId === displayItem.id ? (
        <InstagramGraphicEditor
          key={`${displayItem.id}:${displayItem.version}`}
          id={displayItem.id}
          version={displayItem.version}
          message={displayItem.message}
          category={displayItem.category.label}
          status={displayItem.status}
          hasPhoto={Boolean(displayItem.hasPhoto)}
          persistenceEnabled={generatedGraphicPersistenceEnabled}
          onClose={() => setGraphicEditorId(undefined)}
        />
      ) : null}
    </section>
  );
}

function AdminPhoto({ id }: { id: string }) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const url = `/api/admin/moderation/${id}/photo`;
  return (
    <section className="mt-4 rounded-xl border border-bm-border bg-bm-admin-surface-soft p-4">
      <h3 className="text-sm font-bold text-bm-brand">Foto kiriman</h3>
      {state === "loading" ? <p className="mt-2 text-xs text-bm-muted" role="status">Memuat foto…</p> : null}
      {state === "error" ? (
        <div className="mt-2 text-xs text-red-800" role="alert">
          Foto belum dapat dimuat. <button type="button" className="font-bold underline" onClick={() => setState("loading")}>Coba lagi</button>
        </div>
      ) : null}
      {state !== "error" ? (
        // Authenticated same-origin binary responses must not pass through the image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt="Foto terlampir pada menfess"
          className={`mt-3 max-h-80 max-w-full rounded-lg object-contain ${state === "loading" ? "hidden" : ""}`}
          onLoad={() => setState("ready")}
          onError={() => setState("error")}
        />
      ) : null}
      <a href={`${url}?download=1`} download className="mt-3 inline-block rounded-lg bg-white px-3 py-2 text-xs font-bold text-bm-brand underline focus-visible:outline-2 focus-visible:outline-bm-brand">
        Unduh foto untuk publikasi
      </a>
    </section>
  );
}

const confirmationCopy: Record<
  ModerationAction,
  { title: string; description: string; confirmLabel: string }
> = {
  APPROVE: {
    title: "Setujui menfess ini?",
    description:
      "Kiriman akan berpindah ke status disetujui dan siap menunggu publikasi manual.",
    confirmLabel: "Ya, setujui",
  },
  REJECT: {
    title: "Tolak menfess ini?",
    description:
      "Kiriman akan ditolak secara final pada alur saat ini. Alasan penolakan dicatat dalam audit internal.",
    confirmLabel: "Ya, tolak",
  },
  PUBLISH: {
    title: "Tandai sebagai dipublikasikan?",
    description:
      "Gunakan tindakan ini hanya setelah publikasi manual benar-benar dilakukan di Instagram.",
    confirmLabel: "Ya, tandai tayang",
  },
  REMOVE_PUBLICATION: {
    title: "Catat penghapusan publikasi?",
    description:
      "Gunakan setelah posting Instagram benar-benar dihapus. Status PUBLISHED tetap dipertahankan dan catatan ini tidak dapat diubah.",
    confirmLabel: "Ya, catat penghapusan",
  },
};

export function ModerationConfirmationDialog({
  action,
  acting,
  detail,
  error,
  publicationReference,
  reason,
  onCancel,
  onConfirm,
  onPublicationReferenceChange,
}: {
  action?: ModerationAction;
  acting: boolean;
  detail?: Detail;
  error?: string;
  publicationReference: string;
  reason: string;
  onCancel: () => void;
  onConfirm: () => void;
  onPublicationReferenceChange: (value: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (action && element && !element.open) element.showModal();
  }, [action]);

  if (!action || !detail) return null;
  const copy = confirmationCopy[action];

  return (
    <dialog
      ref={dialog}
      aria-describedby="moderation-confirmation-description"
      aria-labelledby="moderation-confirmation-title"
      className="m-auto w-[min(92vw,34rem)] rounded-[22px] border border-bm-border bg-white p-0 text-bm-text shadow-2xl backdrop:bg-bm-deep/60"
      onCancel={(event) => {
        event.preventDefault();
        if (!acting) onCancel();
      }}
    >
      <div className="p-6 md:p-7">
        <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-bm-gold">
          Konfirmasi tindakan
        </p>
        <h2
          id="moderation-confirmation-title"
          className="mt-2 text-xl font-extrabold text-bm-brand"
        >
          {copy.title}
        </h2>
        <p
          id="moderation-confirmation-description"
          className="mt-3 text-sm leading-6 text-bm-muted"
        >
          {copy.description}
        </p>
        <div className="mt-5 rounded-xl bg-bm-admin-surface-soft p-4">
          <p className="text-xs font-bold text-bm-brand">
            {detail.category.label} · {detail.id.slice(0, 8)}
          </p>
          <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-sm leading-6 text-bm-text">
            {detail.message}
          </p>
        </div>
        {["REJECT", "REMOVE_PUBLICATION"].includes(action) ? (
          <p className="mt-4 text-xs leading-5 text-bm-muted">
            Alasan audit: {reason}
          </p>
        ) : null}
        {action === "PUBLISH" ? (
          <>
          {detail.hasPhoto ? (
            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
              Pastikan foto sudah diunduh dan posting Instagram sudah berhasil sebelum konfirmasi. Foto akan dihapus setelah status PUBLISHED tersimpan.
            </p>
          ) : null}
          <label className="mt-5 block text-xs font-bold text-bm-brand">
            Tautan posting Instagram{" "}
            <span className="font-normal text-bm-muted">(opsional)</span>
            <input
              autoFocus
              className="mt-2 h-11 w-full rounded-xl border border-bm-border px-3 text-sm font-normal text-bm-text outline-none focus:border-bm-brand focus:ring-2 focus:ring-bm-brand/15"
              inputMode="url"
              maxLength={500}
              onChange={(event) =>
                onPublicationReferenceChange(event.target.value)
              }
              placeholder="https://www.instagram.com/p/.../"
              type="url"
              value={publicationReference}
            />
          </label>
          </>
        ) : null}
        {error ? (
          <p
            className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-5 text-red-800"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            autoFocus={action !== "PUBLISH"}
            className="rounded-xl border border-bm-border px-4 py-3 text-sm font-bold text-bm-brand disabled:opacity-50"
            disabled={acting}
            onClick={onCancel}
            type="button"
          >
            Batal
          </button>
          <button
            className={`rounded-xl px-4 py-3 text-sm font-bold text-white disabled:opacity-50 ${
              ["REJECT", "REMOVE_PUBLICATION"].includes(action) ? "bg-red-700" : "bg-bm-brand"
            }`}
            disabled={acting}
            onClick={onConfirm}
            type="button"
          >
            {acting ? "Menyimpan..." : copy.confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function RecentActivity({
  activities,
  loading,
}: {
  activities: Activity[];
  loading: boolean;
}) {
  return (
    <section
      id="recent-activity"
      className="scroll-mt-24 rounded-[22px] border border-bm-border bg-white p-5 shadow-sm md:p-6"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-extrabold text-bm-brand">Aktivitas terbaru</h2>
        <span className="text-[11px] font-semibold text-bm-muted">Audit moderasi</span>
      </div>
      {loading && !activities.length ? (
        <p className="mt-4 text-sm text-bm-muted">Memuat aktivitas…</p>
      ) : null}
      {!loading && !activities.length ? (
        <p className="mt-4 rounded-xl bg-bm-admin-surface-soft p-4 text-sm text-bm-muted">
          Belum ada aktivitas moderasi.
        </p>
      ) : null}
      {activities.length ? (
        <ol className="mt-4 space-y-4">
          {activities.map((activity) => (
            <li key={activity.id} className="flex gap-3">
              <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-bm-accent" />
              <div className="min-w-0">
                <p className="text-xs leading-5 text-bm-text">
                  <span className="font-bold">{activity.actor.name}</span>{" "}
                  {actionLabels[activity.action].toLowerCase()}{" "}
                  <span className="font-mono text-bm-muted">{activity.menfessId.slice(0, 8)}</span>
                </p>
                <p className="mt-1 text-[11px] text-bm-muted">
                  {statusLabels[activity.fromStatus]} → {statusLabels[activity.toStatus]} · {formatDate(activity.createdAt)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
