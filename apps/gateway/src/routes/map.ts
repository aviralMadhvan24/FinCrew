import { Router } from "express";
import { OverlayMode } from "@fincrew/schema";
import {
  agentRoom,
  entityMap,
  groupMap,
  itemView,
  overlay,
  replay,
  search,
} from "../services/views.js";

export const mapRouter = Router();

mapRouter.get("/group/:groupId", async (req, res) => {
  res.json(await groupMap(req.params.groupId));
});

mapRouter.get("/entity/:entityId", async (req, res) => {
  res.json(await entityMap(req.params.entityId));
});

mapRouter.get("/agent/:agentId", async (req, res) => {
  res.json(await agentRoom(req.params.agentId));
});

mapRouter.get("/item/:kind/:id", async (req, res) => {
  const item = await itemView(req.params.kind, req.params.id);
  if (!item) {
    res.status(404).json({ error: `no ${req.params.kind} ${req.params.id}` });
    return;
  }
  res.json(item);
});

mapRouter.get("/overlay/:groupId/:mode", async (req, res) => {
  const mode = OverlayMode.safeParse(req.params.mode);
  if (!mode.success) {
    res.status(400).json({ error: "unknown overlay mode" });
    return;
  }
  res.json(await overlay(req.params.groupId, mode.data));
});

mapRouter.get("/replay/:groupId", async (req, res) => {
  res.json(await replay(req.params.groupId));
});

mapRouter.get("/search/:groupId", async (req, res) => {
  const q = String(req.query.q ?? "").trim();
  if (q.length < 2) {
    res.json([]);
    return;
  }
  res.json(await search(req.params.groupId, q));
});
