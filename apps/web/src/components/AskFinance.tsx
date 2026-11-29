"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import type { AskResponse, Task } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useMap } from "@/lib/store";
import { useScope } from "@/lib/scope";
import { formatDateTime } from "@/lib/dates";
import { ApprovalCard, Pill } from "@/components/ui";

/**
 * Ask Finance.
 *
 * Two things happen in this panel, and the difference matters:
 *  - a question is answered from the shared context within the asker's scope,
 *    with the context ids it used shown as citations;
 *  - a statement ("Remember: …") is written into the shared context, and
 *    promoted to group scope if it is shareable — which is how a vendor term
 *    learned at one company reaches the other company's agents.
 *
 * The company selected in the top bar scopes both.
 */

interface Turn {
  role: "you" | "fincrew";
  text: string;
  citations?: AskResponse["citations"];
  proposals?: AskResponse["proposals"];
  engine?: string;
  memory?: { id: string; promoted: string | null; injection: string[] | null };
  /** Where the turn was recorded, when the gateway reports it. */
  stored?: { conversation_item_id: string; meko_message_id: string | null } | null;
}

const SUGGESTIONS = [
  "What is our cash and runway?",
  "Is there any fraud risk right now?",
  "What discount do we get from the battery vendor?",
  "Can we afford a ₹40 lakh battery order?",
  "What is still to eliminate at group level?",
];

const MEMORY_PREFIX = /^(remember|note|fyi)[:,]?\s+/i;

/** Human-readable names for the engines the agent service can report. */
const ENGINE_LABEL: Record<string, string> = {
  claude: "Claude",
  groq: "Groq",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  mistral: "Mistral",
  cerebras: "Cerebras",
  together: "Together",
  deepseek: "DeepSeek",
  openai: "OpenAI",
  ollama: "Ollama (local)",
  "openai-compatible": "Custom LLM",
  heuristic: "no LLM",
};

export function AskFinance() {
  const open = useMap((s) => s.askOpen);
  const setOpen = useMap((s) => s.setAskOpen);
  const scope = useScope();
  const queryClient = useQueryClient();

  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [shareable, setShareable] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const status = useQuery({ queryKey: ["agentStatus"], queryFn: api.agentStatus, retry: 0 });

  // Past turns are recorded server-side, so the thread survives a reload and is
  // visible to anyone else looking at the same company.
  const history = useQuery({
    queryKey: ["chatHistory", scope.entityId],
    queryFn: () => api.chatHistory(scope.entityId, 10),
    enabled: open,
  });
  const [showHistory, setShowHistory] = useState(false);

  type AskResult = AskResponse & {
    stored?: { conversation_item_id: string; meko_message_id: string | null } | null;
  };

  const ask = useMutation<AskResult, Error, string>({
    mutationFn: (question) => api.ask({ question, entity_id: scope.entityId, role: null }),
    onSuccess: (response) => {
      setTurns((prev) => [
        ...prev,
        {
          role: "fincrew",
          text: response.answer,
          citations: response.citations,
          proposals: response.proposals,
          engine: response.engine,
          stored: response.stored ?? null,
        },
      ]);
      void queryClient.invalidateQueries();
      void queryClient.invalidateQueries({ queryKey: ["chatHistory"] });
    },
    onError: (error) => setTurns((prev) => [...prev, { role: "fincrew", text: error.message }]),
  });

  const remember = useMutation({
    mutationFn: (text: string) =>
      api.writeMemory({
        scope: scope.entityId ? "entity" : "group",
        scope_id: scope.entityId ?? "grp_rishi",
        title: text.split(/[.;\n]/)[0]!.slice(0, 80),
        body: text,
        shareable,
        actor: "founder@fincrew.dev",
      }),
    onSuccess: (response) => {
      setTurns((prev) => [
        ...prev,
        {
          role: "fincrew",
          text: response.message,
          memory: {
            id: response.created.memory_id ?? "",
            promoted: response.created.group_memory_id ?? null,
            injection: response.injection_warning,
          },
        },
      ]);
      void queryClient.invalidateQueries();
    },
    onError: (error: Error) => setTurns((prev) => [...prev, { role: "fincrew", text: error.message }]),
  });

  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [turns, ask.isPending]);

  const submit = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setTurns((prev) => [...prev, { role: "you", text: trimmed }]);
    setInput("");
    const match = MEMORY_PREFIX.exec(trimmed);
    if (match) remember.mutate(trimmed.slice(match[0].length));
    else ask.mutate(trimmed);
  };

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-overlay/40 lg:hidden"
        onClick={() => setOpen(false)}
        role="presentation"
      />
      <aside className="fixed bottom-0 right-0 top-0 z-40 flex w-full max-w-md flex-col border-l border-line bg-surface shadow-pop">
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-[13px] font-semibold text-ink-900">Ask Finance</h2>
            <p className="mt-0.5 text-xs text-ink-500">
              Answers come from the books and the shared context for{" "}
              <span className="font-medium text-ink-700">{scope.entityName}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            {status.data?.detail?.engine ? (
              <Pill
                tone={status.data.detail.engine === "heuristic" ? "neutral" : "accent"}
                title={
                  status.data.detail.engine === "heuristic"
                    ? "No LLM configured: answers are computed from the books and the retrieved context"
                    : `Answered by ${status.data.detail.model ?? status.data.detail.engine}`
                }
              >
                {ENGINE_LABEL[status.data.detail.engine] ?? status.data.detail.engine}
              </Pill>
            ) : null}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowHistory((value) => !value)}
              title="Earlier questions, recorded in the shared context"
            >
              {showHistory ? "Hide history" : `History${history.data?.length ? ` (${history.data.length})` : ""}`}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </header>

        {status.data && !status.data.reachable ? (
          <p className="border-b border-warning-200 bg-warning-50 px-4 py-2 text-xs text-warning-700">
            The agent service is not running, so questions cannot be answered. Writing a fact still
            works — the API handles that.
          </p>
        ) : null}

        {showHistory ? (
          <div className="max-h-56 shrink-0 overflow-y-auto border-b border-line bg-surface-subtle px-4 py-3">
            <p className="label mb-2">Earlier questions</p>
            {history.isLoading ? (
              <p className="text-xs text-ink-500">loading…</p>
            ) : (history.data ?? []).length === 0 ? (
              <p className="text-xs text-ink-500">
                Nothing recorded yet for this scope. Every question you ask from here is stored.
              </p>
            ) : (
              <ul className="space-y-2">
                {(history.data ?? []).map((turn) => (
                  <li key={turn.id}>
                    <button
                      type="button"
                      onClick={() => submit(turn.question)}
                      className="w-full text-left"
                      title="Ask this again"
                    >
                      <p className="truncate text-xs font-medium text-ink-900">{turn.question}</p>
                      <p className="line-clamp-2 text-2xs text-ink-500">{turn.answer}</p>
                      <p className="text-2xs text-ink-400">
                        {turn.actor} · {formatDateTime(turn.created_at)}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        <div ref={scroller} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {turns.length === 0 ? (
            <div>
              <p className="text-[13px] text-ink-600">
                Ask about cash, risk, payables, deadlines or eliminations. Start a line with{" "}
                <strong className="text-ink-900">Remember:</strong> to teach the group a fact — if it
                is shareable, every company&rsquo;s agents can use it.
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => submit(suggestion)}
                    className="rounded-full border border-line-strong bg-surface-subtle px-2.5 py-1 text-xs text-ink-600 transition hover:bg-surface hover:text-ink-900"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {turns.map((turn, index) => (
            <div key={index} className={clsx(turn.role === "you" && "flex justify-end")}>
              <div
                className={clsx(
                  "max-w-full rounded-lg px-3 py-2 text-[13px] leading-relaxed",
                  turn.role === "you"
                    ? "bg-brand-600 text-white"
                    : "border border-line bg-surface-subtle text-ink-700",
                )}
              >
                <p className="whitespace-pre-wrap">{turn.text}</p>

                {turn.citations && turn.citations.length > 0 ? (
                  <ul className="mt-2 space-y-1 border-t border-line pt-2">
                    {turn.citations.map((citation) => (
                      <li key={citation.ref} className="text-xs text-ink-500">
                        <span className="font-mono text-2xs text-accent-700">[{citation.ref}]</span>{" "}
                        {citation.title}
                        <span className="text-ink-400"> · {citation.scope}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {turn.memory ? (
                  <div className="mt-2 border-t border-line pt-2 text-xs text-ink-600">
                    <span className="font-mono text-2xs text-accent-700">[{turn.memory.id}]</span>{" "}
                    stored
                    {turn.memory.promoted ? (
                      <>
                        {" "}
                        and promoted to group scope as{" "}
                        <span className="font-mono text-2xs text-accent-700">
                          [{turn.memory.promoted}]
                        </span>
                        , so the other company&rsquo;s agents can use it.
                      </>
                    ) : (
                      " in this company's scope only."
                    )}
                    {turn.memory.injection ? (
                      <p className="mt-1 text-danger-700">
                        Flagged as a possible injection attempt: {turn.memory.injection.join("; ")}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {turn.stored ? (
                  <p className="mt-1.5 text-2xs text-ink-400">
                    Saved to the shared context as{" "}
                    <span className="font-mono">{turn.stored.conversation_item_id}</span>
                    {turn.stored.meko_message_id ? " and to Meko" : ""}
                  </p>
                ) : null}

                {turn.engine === "heuristic" ? (
                  <p className="mt-2 text-2xs text-ink-400">
                    Answered without an LLM: computed from posted entries, the risk graph and the
                    retrieved context.
                  </p>
                ) : null}
              </div>
            </div>
          ))}

          {turns
            .flatMap((turn) => turn.proposals ?? [])
            .filter((proposal) => proposal.task_id)
            .map((proposal, index) => (
              <ProposalCard
                key={proposal.task_id ?? `proposal-${index}`}
                taskId={proposal.task_id}
              />
            ))}

          {ask.isPending || remember.isPending ? (
            <p className="text-xs text-ink-400">Thinking…</p>
          ) : null}
        </div>

        <form
          className="border-t border-line px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit(input);
          }}
        >
          <textarea
            ref={field}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit(input);
              }
            }}
            rows={2}
            placeholder={`Ask about ${scope.entityName}, or type “Remember: …”`}
            className="input resize-none"
            aria-label="Your question"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs text-ink-600">
              <input
                type="checkbox"
                checked={shareable}
                onChange={(event) => setShareable(event.target.checked)}
                className="accent-brand-600"
              />
              Share new facts across the group
            </label>
            <button type="submit" className="btn btn-primary btn-sm" disabled={ask.isPending}>
              Send
            </button>
          </div>
        </form>
      </aside>
    </>
  );
}

/** Fetched live, so the card shows the real approval state. */
function ProposalCard({ taskId }: { taskId: string | null }) {
  const tasks = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks({}) });
  const task: Task | undefined = tasks.data?.find((candidate) => candidate.id === taskId);
  if (!task) return null;
  return <ApprovalCard task={task} compact />;
}
