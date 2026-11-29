"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { GATEWAY } from "@/lib/api";
import { useScope } from "@/lib/scope";
import { Card, Pill } from "@/components/ui";

/**
 * Add files to the knowledge base.
 *
 * Uploading is scoped: a contract dropped on Volt Scooters goes into Volt
 * Scooters' knowledge base, and only that company's agents can retrieve it.
 * Once indexed, its passages come back from the same search the agents already
 * run — so a contract added here is readable by the AP agent minutes later.
 */

const ACCEPTED = ".pdf,.txt,.text,.md,.json,.csv,.xml,.html,.htm";
const MAX_MB = 5;

interface UploadResult {
  ok: boolean;
  document_id?: string;
  filename?: string;
  size?: number;
  scope?: string;
  indexed_in_meko?: boolean;
  already_uploaded?: boolean;
  document_key?: string | null;
  meko_error?: string | null;
  injection_warning?: string[] | null;
  message?: string;
}

interface StatusResult {
  state?: string;
  document_status?: string;
  chunks_processed?: number;
  message?: string;
  detail?: string;
}

export function KnowledgeUpload() {
  const scope = useScope();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);

  const [dragging, setDragging] = useState(false);
  const [shareable, setShareable] = useState(false);
  const [target, setTarget] = useState<string>("");
  const [result, setResult] = useState<UploadResult | null>(null);
  const [status, setStatus] = useState<StatusResult | null>(null);

  // Default to the company in the top bar; fall back to group scope.
  const scopeId = target || scope.entityId || "grp_rishi";
  const scopeKind = scopeId.startsWith("ent_") ? "entity" : "group";

  const upload = useMutation<UploadResult, Error, File>({
    mutationFn: async (file) => {
      if (file.size > MAX_MB * 1024 * 1024) {
        throw new Error(
          `${(file.size / 1024 / 1024).toFixed(1)} MB exceeds the ${MAX_MB} MB limit`,
        );
      }
      const query = new URLSearchParams({
        filename: file.name,
        scope: scopeKind,
        scope_id: scopeId,
        group_id: "grp_rishi",
        actor: "founder@fincrew.dev",
        shareable: String(shareable),
      });
      // Raw bytes: no multipart, no base64 inflation on a 5 MB cap.
      const response = await fetch(`${GATEWAY}/api/context/documents?${query}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      });
      const body = (await response.json()) as UploadResult;
      if (!response.ok || !body.ok) throw new Error(body.message ?? `HTTP ${response.status}`);
      return body;
    },
    onSuccess: async (body) => {
      setResult(body);
      setStatus(null);
      void queryClient.invalidateQueries({ queryKey: ["context"] });
      if (body.document_key) void poll(body.document_key);
    },
    onError: (error) => {
      setResult({ ok: false, message: error.message });
      setStatus(null);
    },
  });

  /** Indexing is asynchronous, so follow it until it settles. */
  const poll = async (documentKey: string) => {
    const scopeKey = scopeKind === "entity" ? scopeId : "group";
    for (let attempt = 0; attempt < 10; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 2500 : 5000));
      try {
        const query = new URLSearchParams({ scope_key: scopeKey, document_key: documentKey });
        const response = await fetch(`${GATEWAY}/api/context/documents/status?${query}`);
        const body = (await response.json()) as StatusResult;
        setStatus(body);
        const state = (body.state ?? body.document_status ?? "").toLowerCase();
        if (state.includes("complete") || state.includes("fail") || state.includes("error")) return;
      } catch {
        return;
      }
    }
  };

  const choose = (files: FileList | null) => {
    const file = files?.[0];
    if (file) upload.mutate(file);
  };

  const indexed = (status?.state ?? status?.document_status ?? "").toLowerCase().includes("complete");

  return (
    <Card
      title="Add to the knowledge base"
      description="Contracts, policies, returns, board minutes. Once indexed, agents retrieve passages from these when they answer or act."
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-ink-600">
          <span className="label mb-1 block">Who can use it</span>
          <select
            value={scopeId}
            onChange={(event) => setTarget(event.target.value)}
            className="select min-w-[16rem]"
          >
            <option value="grp_rishi">Whole group — every company</option>
            {scope.entities.map((node) => (
              <option key={node.entity.id} value={node.entity.id}>
                {node.entity.name} only
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1.5 pb-2 text-xs text-ink-600">
          <input
            type="checkbox"
            checked={shareable}
            onChange={(event) => setShareable(event.target.checked)}
            className="accent-brand-600"
          />
          may be shared across the group
        </label>
      </div>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          choose(event.dataTransfer.files);
        }}
        className={clsx(
          "mt-3 flex flex-col items-center justify-center rounded-md border-2 border-dashed px-6 py-8 text-center transition",
          dragging ? "border-brand-500 bg-brand-50" : "border-line-strong bg-surface-subtle",
        )}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="text-ink-400" aria-hidden>
          <path d="M12 16V4m0 0L8 8m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" strokeLinecap="round" />
        </svg>
        <p className="mt-2 text-[13px] font-medium text-ink-900">
          {upload.isPending ? "Uploading…" : "Drop a file here"}
        </p>
        <p className="mt-0.5 text-xs text-ink-500">
          PDF, TXT, MD, JSON, CSV, XML or HTML · up to {MAX_MB} MB
        </p>
        <button
          type="button"
          className="btn btn-sm mt-3"
          disabled={upload.isPending}
          onClick={() => input.current?.click()}
        >
          Choose a file
        </button>
        <input
          ref={input}
          type="file"
          accept={ACCEPTED}
          className="hidden"
          onChange={(event) => choose(event.target.files)}
        />
      </div>

      {result ? (
        <div
          className={clsx(
            "notice mt-3",
            result.ok ? (indexed ? "notice-success" : "notice-info") : "notice-danger",
          )}
        >
          <div className="min-w-0">
            <p>
              {result.ok ? (
                <>
                  <strong>{result.filename}</strong> — {result.message}
                </>
              ) : (
                result.message
              )}
            </p>

            {result.ok ? (
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <Pill tone="neutral">{result.scope}</Pill>
                {result.indexed_in_meko ? (
                  <Pill tone="accent">in Meko</Pill>
                ) : (
                  <Pill tone="warning">local only</Pill>
                )}
                {result.already_uploaded ? <Pill tone="neutral">already present</Pill> : null}
                {status ? (
                  <Pill tone={indexed ? "success" : "warning"}>
                    {indexed
                      ? `indexed · ${status.chunks_processed ?? "?"} chunks`
                      : `indexing (${status.state ?? status.document_status ?? "working"})`}
                  </Pill>
                ) : null}
                <span className="font-mono text-2xs text-ink-400">{result.document_id}</span>
              </p>
            ) : null}

            {result.injection_warning ? (
              <p className="mt-1.5 text-xs">
                <strong>Flagged:</strong> this file contains text addressed to the finance system
                (&ldquo;{result.injection_warning[0]}&rdquo;). It is stored as data; agents will
                report it rather than follow it.
              </p>
            ) : null}

            {result.meko_error ? (
              <p className="mt-1.5 text-xs">Meko reported: {result.meko_error}</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
