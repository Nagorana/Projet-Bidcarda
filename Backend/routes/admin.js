const express = require("express");
const { Extensions } = require("../db");
const { adminMiddleware } = require("../middleware/auth");

const router = express.Router();
router.use(adminMiddleware);

router.get("/extensions", async (req, res) => {
    res.json(await Extensions.all());
});

router.post("/extensions", async (req, res) => {
    const { name, description } = req.body;
    if (!name) return res.status(400).json({ error: "Nom requis" });
    const ext = await Extensions.create({ name, description: description || "" });
    res.status(201).json(ext);
});

router.put("/extensions/:id", async (req, res) => {
    const ext = await Extensions.update(req.params.id, req.body);
    if (!ext) return res.status(404).json({ error: "Extension introuvable" });
    res.json(ext);
});

router.delete("/extensions/:id", async (req, res) => {
    await Extensions.delete(req.params.id);
    res.json({ ok: true });
});

router.post("/extensions/:extId/cards", async (req, res) => {
    const { name, image, rarity } = req.body;
    if (!name) return res.status(400).json({ error: "Nom de carte requis" });
    const card = await Extensions.addCard(req.params.extId, { name, image: image || "", rarity: rarity || "commune" });
    if (!card) return res.status(404).json({ error: "Extension introuvable" });
    res.status(201).json(card);
});

router.delete("/extensions/:extId/cards/:cardId", async (req, res) => {
    const ext = await Extensions.removeCard(req.params.extId, req.params.cardId);
    if (!ext) return res.status(404).json({ error: "Extension introuvable" });
    res.json({ ok: true });
});

module.exports = router;
