import { Router } from "express";
import { publish } from "../lib/bus.js";
import { buildGraph, caseView, listAlerts, scanGroup, setAlertStatus } from "../services/risk.js";

export const riskRouter = Router();

riskRouter.get("/alerts", async (req, res) => {
  res.json(
    await listAlerts({
      entity_id: req.query.entity_id ? String(req.query.entity_id) : undefined,
      group_id: req.query.group_id ? String(req.query.group_id) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    }),
  );
});

/** Re-runs Watch over the whole graph and pushes anything new to the UI. */
riskRouter.post("/scan/:groupId", async (req, res) => {
  const result = await scanGroup(req.params.groupId);
  for (const alert of result.alerts) publish({ type: "alert", alert });
  res.json({
    scanned: result.scanned,
    alerts: result.alerts.length,
    max_hops: result.max_hops,
    ms: result.ms,
    findings: result.findings.map((f) => ({
      subject_id: f.subject.id,
      subject: f.subject.label,
      score: f.score,
      rule: f.rule,
      features: f.features,
      path: f.path,
    })),
  });
});

riskRouter.post("/alerts/:id/status", async (req, res) => {
  const status = String(req.body?.status ?? "");
  const allowed = ["open", "investigating", "confirmed", "dismissed", "reported"];
  if (!allowed.includes(status)) {
    res.status(400).json({ error: `status must be one of ${allowed.join(", ")}` });
    return;
  }
  const alert = await setAlertStatus(req.params.id, status as never);
  if (!alert) {
    res.status(404).json({ error: "unknown alert" });
    return;
  }
  publish({ type: "alert", alert });
  res.json(alert);
});

/** Investigator case view: subject, features that fired, the chain, neighbours. */
riskRouter.get("/case/:groupId/:subjectId", async (req, res) => {
  const view = await caseView(req.params.groupId, req.params.subjectId);
  if (!view) {
    res.status(404).json({ error: "unknown subject" });
    return;
  }
  res.json(view);
});

/** The whole graph, for the 2D Cytoscape view. */
riskRouter.get("/graph/:groupId", async (req, res) => {
  const graph = await buildGraph(req.params.groupId);
  res.json({
    nodes: [...graph.nodes.values()],
    edges: graph.edges,
  });
});
