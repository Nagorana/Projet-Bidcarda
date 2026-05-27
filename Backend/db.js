// db.js — Couche de persistance SQLite (sqlite3)
const sqlite3 = require("sqlite3").verbose();
const path = require("path");
const fs = require("fs");

const DATA_DIR = path.join(__dirname, "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

const db = new sqlite3.Database(path.join(DATA_DIR, "tcg.db"));

// ─── UTILITAIRES DB ──────────────────────────────────────────────────────────
function run(sql, params = {}) {
    return new Promise((resolve, reject) => {
        // Convertit les @param en ? pour sqlite3
        const { query, values } = namedToPositional(sql, params);
        db.run(query, values, function (err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row || null);
        });
    });
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

function exec(sql) {
    return new Promise((resolve, reject) => {
        db.exec(sql, (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

// Convertit les requêtes @param en ? positionnels pour sqlite3
function namedToPositional(sql, params) {
    const values = [];
    const query = sql.replace(/@(\w+)/g, (_, key) => {
        values.push(params[key]);
        return "?";
    });
    return { query, values };
}

// ─── UTILITAIRE ──────────────────────────────────────────────────────────────
function genId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// ─── INITIALISATION ──────────────────────────────────────────────────────────
async function initDB() {
    await exec(`PRAGMA journal_mode = WAL`);
    await exec(`PRAGMA foreign_keys = ON`);

    await exec(`
        CREATE TABLE IF NOT EXISTS users (
            id          TEXT PRIMARY KEY,
            email       TEXT UNIQUE NOT NULL,
            username    TEXT UNIQUE NOT NULL,
            password    TEXT NOT NULL,
            role        TEXT NOT NULL DEFAULT 'user',
            created_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS extensions (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            description TEXT DEFAULT '',
            created_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cards (
            id           TEXT PRIMARY KEY,
            extension_id TEXT NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
            name         TEXT NOT NULL,
            image        TEXT DEFAULT '',
            rarity       TEXT DEFAULT 'commune'
        );

        CREATE TABLE IF NOT EXISTS listings (
            id              TEXT PRIMARY KEY,
            seller_id       TEXT NOT NULL REFERENCES users(id),
            seller_username TEXT NOT NULL,
            extension_id    TEXT NOT NULL,
            extension_name  TEXT NOT NULL,
            card_id         TEXT NOT NULL,
            card_name       TEXT NOT NULL,
            card_image      TEXT DEFAULT '',
            card_rarity     TEXT DEFAULT 'commune',
            price           REAL NOT NULL,
            currency        TEXT DEFAULT '€',
            mode            TEXT NOT NULL CHECK(mode IN ('immediate','auction')),
            end_time        INTEGER,
            status          TEXT NOT NULL DEFAULT 'active',
            winner_id       TEXT,
            winner_username TEXT,
            winner_amount   REAL,
            created_at      INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS bids (
            id              TEXT PRIMARY KEY,
            listing_id      TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
            bidder_id       TEXT NOT NULL REFERENCES users(id),
            bidder_username TEXT NOT NULL,
            amount          REAL NOT NULL,
            placed_at       INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cart_items (
            id             TEXT PRIMARY KEY,
            user_id        TEXT NOT NULL REFERENCES users(id),
            listing_id     TEXT NOT NULL,
            card_name      TEXT NOT NULL,
            card_image     TEXT DEFAULT '',
            extension_name TEXT NOT NULL,
            price          REAL NOT NULL,
            currency       TEXT DEFAULT '€',
            added_at       INTEGER NOT NULL,
            UNIQUE(user_id, listing_id)
        );
    `);
}

// ─── USERS ───────────────────────────────────────────────────────────────────
const Users = {
    all: () => all("SELECT * FROM users"),

    findByEmail: (email) =>
        get("SELECT * FROM users WHERE email = ?", [email]),

    findById: (id) =>
        get("SELECT * FROM users WHERE id = ?", [id]),

    findByUsername: (username) =>
        get("SELECT * FROM users WHERE LOWER(username) = LOWER(?)", [username]),

    create: async (data) => {
        const user = {
            id: genId(),
            created_at: Date.now(),
            role: "user",
            ...data
        };
        await run(`
            INSERT INTO users (id, email, username, password, role, created_at)
            VALUES (@id, @email, @username, @password, @role, @created_at)
        `, user);
        return user;
    },

    ensureAdmin: async (email, hashedPassword) => {
        const exists = await get("SELECT id FROM users WHERE role = 'admin'");
        if (!exists) {
            const admin = {
                id: genId(),
                email,
                username: "Admin",
                password: hashedPassword,
                role: "admin",
                created_at: Date.now()
            };
            await run(`
                INSERT INTO users (id, email, username, password, role, created_at)
                VALUES (@id, @email, @username, @password, @role, @created_at)
            `, admin);
        }
    }
};

// ─── EXTENSIONS ──────────────────────────────────────────────────────────────
const Extensions = {
    all: async () => {
        const exts = await all("SELECT * FROM extensions ORDER BY created_at DESC");
        return Promise.all(exts.map(async ext => ({
            ...ext,
            cards: await all("SELECT * FROM cards WHERE extension_id = ?", [ext.id])
        })));
    },

    findById: async (id) => {
        const ext = await get("SELECT * FROM extensions WHERE id = ?", [id]);
        if (!ext) return null;
        ext.cards = await all("SELECT * FROM cards WHERE extension_id = ?", [id]);
        return ext;
    },

    create: async (data) => {
        const ext = { id: genId(), created_at: Date.now(), description: "", ...data };
        await run(`
            INSERT INTO extensions (id, name, description, created_at)
            VALUES (@id, @name, @description, @created_at)
        `, ext);
        return { ...ext, cards: [] };
    },

    update: async (id, data) => {
        const fields = Object.keys(data).map(k => `${k} = @${k}`).join(", ");
        await run(`UPDATE extensions SET ${fields} WHERE id = @id`, { ...data, id });
        return Extensions.findById(id);
    },

    delete: async (id) => {
        await run("DELETE FROM extensions WHERE id = ?", [id]);
    },

    addCard: async (extId, cardData) => {
        const card = { id: genId(), extension_id: extId, rarity: "commune", image: "", ...cardData };
        await run(`
            INSERT INTO cards (id, extension_id, name, image, rarity)
            VALUES (@id, @extension_id, @name, @image, @rarity)
        `, card);
        return card;
    },

    removeCard: async (extId, cardId) => {
        await run("DELETE FROM cards WHERE id = ? AND extension_id = ?", [cardId, extId]);
        return Extensions.findById(extId);
    }
};

// ─── LISTINGS ────────────────────────────────────────────────────────────────
const Listings = {
    all: async () => {
        const listings = await all("SELECT * FROM listings ORDER BY created_at DESC");
        return Promise.all(listings.map(async l => ({
            ...l,
            bids: await all("SELECT * FROM bids WHERE listing_id = ? ORDER BY amount DESC", [l.id])
        })));
    },

    active: async () => {
        const listings = await all("SELECT * FROM listings WHERE status = 'active' ORDER BY created_at DESC");
        return Promise.all(listings.map(async l => ({
            ...l,
            bids: await all("SELECT * FROM bids WHERE listing_id = ? ORDER BY amount DESC", [l.id])
        })));
    },

    findById: async (id) => {
        const listing = await get("SELECT * FROM listings WHERE id = ?", [id]);
        if (!listing) return null;
        listing.bids = await all("SELECT * FROM bids WHERE listing_id = ? ORDER BY amount DESC", [id]);
        return listing;
    },

    create: async (data) => {
        const listing = {
            id: genId(),
            status: "active",
            created_at: Date.now(),
            end_time: null,
            winner_id: null,
            winner_username: null,
            winner_amount: null,
            card_image: "",
            card_rarity: "commune",
            currency: "€",
            ...data
        };
        await run(`
            INSERT INTO listings
            (id, seller_id, seller_username, extension_id, extension_name,
             card_id, card_name, card_image, card_rarity,
             price, currency, mode, end_time, status, created_at)
            VALUES
            (@id, @seller_id, @seller_username, @extension_id, @extension_name,
             @card_id, @card_name, @card_image, @card_rarity,
             @price, @currency, @mode, @end_time, @status, @created_at)
        `, listing);
        return { ...listing, bids: [] };
    },

    update: async (id, data) => {
        const allowed = ["status", "winner_id", "winner_username", "winner_amount"];
        const filtered = Object.fromEntries(
            Object.entries(data).filter(([k]) => allowed.includes(k))
        );
        if (Object.keys(filtered).length === 0) return Listings.findById(id);
        const fields = Object.keys(filtered).map(k => `${k} = @${k}`).join(", ");
        await run(`UPDATE listings SET ${fields} WHERE id = @id`, { ...filtered, id });
        return Listings.findById(id);
    },

    addBid: async (listingId, bid) => {
        const bidObj = { id: genId(), listing_id: listingId, placed_at: Date.now(), ...bid };
        await run(`
            INSERT INTO bids (id, listing_id, bidder_id, bidder_username, amount, placed_at)
            VALUES (@id, @listing_id, @bidder_id, @bidder_username, @amount, @placed_at)
        `, bidObj);
        return bidObj;
    }
};

// ─── CART ─────────────────────────────────────────────────────────────────────
const Cart = {
    getByUser: async (userId) => {
        const items = await all("SELECT * FROM cart_items WHERE user_id = ? ORDER BY added_at DESC", [userId]);
        return { userId, items };
    },

    addItem: async (userId, item) => {
        const cartItem = { id: genId(), user_id: userId, added_at: Date.now(), ...item };
        await run(`
            INSERT OR IGNORE INTO cart_items
            (id, user_id, listing_id, card_name, card_image, extension_name, price, currency, added_at)
            VALUES (@id, @user_id, @listing_id, @card_name, @card_image, @extension_name, @price, @currency, @added_at)
        `, cartItem);
        return Cart.getByUser(userId);
    },

    removeItem: async (userId, listingId) => {
        await run("DELETE FROM cart_items WHERE user_id = ? AND listing_id = ?", [userId, listingId]);
    },

    clear: async (userId) => {
        await run("DELETE FROM cart_items WHERE user_id = ?", [userId]);
    }
};

module.exports = { Users, Extensions, Listings, Cart, genId, db, initDB };
