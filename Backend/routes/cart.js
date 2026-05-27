const express = require("express");
const { Cart, Listings } = require("../db");
const { authMiddleware } = require("../middleware/auth");

const router = express.Router();
router.use(authMiddleware);

router.get("/", async (req, res) => {
    res.json(await Cart.getByUser(req.user.id));
});

router.post("/add", async (req, res) => {
    const { listingId } = req.body;
    const listing = await Listings.findById(listingId);
    if (!listing) return res.status(404).json({ error: "Listing introuvable" });
    if (listing.mode !== "immediate") return res.status(400).json({ error: "Seuls les achats immédiats vont au panier" });
    if (listing.status !== "active") return res.status(400).json({ error: "Ce listing n'est plus disponible" });
    if (listing.seller_id === req.user.id) return res.status(403).json({ error: "Vous ne pouvez pas acheter votre propre carte" });

    await Cart.addItem(req.user.id, {
        listing_id: listingId,
        card_name: listing.card_name,
        card_image: listing.card_image,
        extension_name: listing.extension_name,
        price: listing.price,
        currency: listing.currency
    });
    res.json(await Cart.getByUser(req.user.id));
});

router.delete("/:listingId", async (req, res) => {
    await Cart.removeItem(req.user.id, req.params.listingId);
    res.json({ ok: true });
});

router.post("/checkout", async (req, res) => {
    const cart = await Cart.getByUser(req.user.id);
    if (!cart.items.length) return res.status(400).json({ error: "Panier vide" });
    for (const item of cart.items) {
        await Listings.update(item.listing_id, { status: "sold" });
    }
    await Cart.clear(req.user.id);
    res.json({ ok: true, message: "Commande validée !", itemCount: cart.items.length });
});

module.exports = router;
