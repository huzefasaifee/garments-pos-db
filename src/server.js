const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { saveImage, deleteImage, getImageUrl } = require('./services/localProductImages');

// Load local .env in non-production so developers can set secrets locally
if (process.env.NODE_ENV !== 'production') {
    try {
        require('dotenv').config();
    } catch (e) {
        // dotenv is optional in environments where it's not installed
    }
}

// JWT secret must come from environment in production. In dev, a local .env or default may be used.
const JWT_SECRET = process.env.JWT_SECRET;

if (process.env.NODE_ENV === 'production') {
    if (!JWT_SECRET || JWT_SECRET.length < 32) {
        console.error('\nFATAL: Missing or weak JWT_SECRET. In production set a strong JWT_SECRET (>=32 chars) as an environment variable.');
        process.exit(1);
    }
}

const app = express();
const PORT = process.env.NODE_ENV === 'production' ? (process.env.PORT ? Number(process.env.PORT) : 3001) : (process.env.PORT ? Number(process.env.PORT) : 3002);

// Log the environment and port
console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
console.log(`Using port: ${PORT}`);

// Middleware
app.use(express.json());

// Add logging middleware to debug requests
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  const origin = req.get('origin') || 'no-origin';
  console.log(`[${timestamp}] >>> REQUEST: ${req.method} ${req.path}`);
  console.log(`    Origin: ${origin}`);
  console.log(`    Auth: ${req.get('authorization') ? 'present' : 'missing'}`);
  
  // Log response when it finishes
  res.on('finish', () => {
    console.log(`[${timestamp}] <<< RESPONSE: ${req.method} ${req.path} -> ${res.statusCode}`);
  });
  
  next();
});

// Configure CORS with explicit origins
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000,https://pos.nileit.co.in').split(/\s*,\s*/);
console.log(`CORS Origins configured: ${JSON.stringify(allowedOrigins)}`);

const corsOptions = {
  origin: function(origin, callback) {
    // Allow requests with no origin (curl, mobile apps, server-to-server)
    if (!origin) {
      console.log('  ✓ CORS: No origin header - allowed');
      return callback(null, true);
    }
    // Check if origin is in allowlist
    console.log(`  → CORS: Checking origin "${origin}"`);
    if (allowedOrigins.includes(origin)) {
      console.log(`  ✓ CORS: Origin "${origin}" allowed`);
      return callback(null, true);
    } else {
      console.warn(`  ✗ CORS: Origin "${origin}" REJECTED (allowed: ${allowedOrigins.join(', ')})`);
      return callback(null, true); // Allow anyway in dev mode
    }
  },
  methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
  credentials: true,
  optionsSuccessStatus: 200 // Changed from 204 to 200 for better compatibility
};

// Apply CORS middleware
app.use(cors(corsOptions));

// Add security headers middleware (place after logging middleware)
app.use((req, res, next) => {
  // Prevent framing via legacy header and modern CSP directive
    res.setHeader('X-Frame-Options', process.env.X_FRAME_OPTIONS || 'DENY'); // 'DENY' or 'SAMEORIGIN'

    // Build default frame-ancestors: use env override if present, otherwise allow 'self'.
    // During development, also allow localhost:3000 so front-end dev servers can embed/embed in an iframe.
    let frameAncestors = process.env.FRAME_ANCESTORS;
    if (!frameAncestors) {
        if (process.env.NODE_ENV !== 'production') {
            frameAncestors = "'self' http://localhost:3000";
        } else {
            frameAncestors = "'self'";
        }
    }

    res.setHeader('Content-Security-Policy', `frame-ancestors ${frameAncestors}`);
  next();
});

// Serve static files after security middleware so headers are applied to static responses as well
app.use('/api/uploads/products', express.static(path.resolve(__dirname, '../public/uploads/products')));
app.use(express.static(path.resolve(__dirname, '../public')));

const productImageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        callback(null, allowedTypes.includes(file.mimetype));
    },
});

// --- Database setup ---
const { Server } = require('http');
const dbPath = path.resolve(__dirname, '../db', 'pos_database.db');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Error opening database:', err.message);
    } else {
        console.log('Connected to SQLite database.');
        initializeTables();
    }
});

// // Initialize SQLite Database
// const db = new sqlite3.Database('db/pos_database.db', (err) => {
//     if (err) {
//         console.error('Error opening database:', err.message);
//     } else {
//         console.log('Connected to SQLite database.');
//         initializeTables();
//     }
// });

// Initialize database tables
function initializeTables() {
    // Users table
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'STAFF',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`, (err) => {
        if (err) {
            console.error('Error creating users table:', err);
        }
    });

    // Products table
    db.run(`CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        size TEXT NOT NULL,
        color TEXT DEFAULT 'Mixed',
        price REAL NOT NULL,
        stock INTEGER NOT NULL,
        barcode TEXT UNIQUE NOT NULL,
        category TEXT NOT NULL,
        brand TEXT DEFAULT 'Generic',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`, (err) => {
        if (err) {
            console.error('Error creating products table:', err);
        } else {
            // Insert initial data if table is empty
            insertInitialProducts();

            db.run('ALTER TABLE products ADD COLUMN image_id TEXT', (alterErr) => {
                if (alterErr && !alterErr.message.includes('duplicate column')) {
                    console.error('Error migrating products table:', alterErr);
                }
            });
        }
    });

    // Sales table
    db.run(`CREATE TABLE IF NOT EXISTS sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        total REAL NOT NULL,
        cart_discount REAL NOT NULL DEFAULT 0,
        sale_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        customer_name TEXT
    )`, (err) => {
        if (err) {
            console.error('Error creating sales table:', err);
        } else {
            db.run('ALTER TABLE sales ADD COLUMN cart_discount REAL NOT NULL DEFAULT 0', (alterErr) => {
                if (alterErr && !alterErr.message.includes('duplicate column')) {
                    console.error('Error migrating sales table:', alterErr);
                }
            });
        }
    });

    // Sale items table
    db.run(`CREATE TABLE IF NOT EXISTS sale_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        unit_price REAL NOT NULL,
        total_price REAL NOT NULL,
        FOREIGN KEY (sale_id) REFERENCES sales (id),
        FOREIGN KEY (product_id) REFERENCES products (id)
    )`, (err) => {
        if (err) {
            console.error('Error creating sale_items table:', err);
        }
    });

    // Returned items per sale (tracks cumulative returns for validation)
    db.run(`CREATE TABLE IF NOT EXISTS sale_return_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        FOREIGN KEY (sale_id) REFERENCES sales (id),
        FOREIGN KEY (product_id) REFERENCES products (id)
    )`, (err) => {
        if (err) {
            console.error('Error creating sale_return_items table:', err);
        }
    });

    // Open store credits (owner reminder — money owed to customer)
    db.run(`CREATE TABLE IF NOT EXISTS open_credits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL,
        amount REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        used_sale_id INTEGER,
        FOREIGN KEY (sale_id) REFERENCES sales (id)
    )`, (err) => {
        if (err) {
            console.error('Error creating open_credits table:', err);
        }
    });

    // barcode_counter
    db.exec(`
    CREATE TABLE IF NOT EXISTS barcode_counter (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        counter_name VARCHAR(50) NOT NULL UNIQUE,
        current_value INTEGER NOT NULL DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    INSERT OR IGNORE INTO barcode_counter (counter_name, current_value) VALUES ('clothing', 0);
`);
}

// Insert initial products if table is empty
function insertInitialProducts() {
    db.get("SELECT COUNT(*) as count FROM products", (err, row) => {
        if (err) {
            console.error('Error checking products count:', err);
            return;
        }

        if (row.count === 0) {
            const initialProducts = [
                // [name, size, color, price, stock, barcode, category, brand]
                // ["Cotton T-Shirt", "M", "Blue", 499, 25, "8901234567890", "T-Shirts", "ComfortWear"],
                // ["Cotton T-Shirt", "L", "Blue", 499, 15, "8901234567891", "T-Shirts", "ComfortWear"],
                // ["Cotton T-Shirt", "XL", "Blue", 549, 10, "8901234567892", "T-Shirts", "ComfortWear"],
                // ["Denim Jeans", "32", "Dark Blue", 1299, 15, "8901234567893", "Jeans", "DenimCo"],
                // ["Denim Jeans", "34", "Dark Blue", 1299, 10, "8901234567894", "Jeans", "DenimCo"],
                // ["Denim Jeans", "36", "Dark Blue", 1299, 5, "8901234567895", "Jeans", "DenimCo"],
                // ["Formal Shirt", "M", "White", 899, 12, "8901234567896", "Shirts", "FormalFit"],
                // ["Formal Shirt", "L", "White", 899, 8, "8901234567897", "Shirts", "FormalFit"],
                // ["Cotton Kurta", "M", "Cream", 699, 20, "8901234567898", "Ethnic", "Traditional"],
                // ["Cotton Kurta", "L", "Cream", 699, 15, "8901234567899", "Ethnic", "Traditional"],
                // ["Polo T-Shirt", "M", "Navy", 649, 18, "8901234567900", "T-Shirts", "SportWear"],
                // ["Polo T-Shirt", "L", "Navy", 649, 12, "8901234567901", "T-Shirts", "SportWear"],
                // ["Women's Kurti", "S", "Pink", 549, 22, "8901234567902", "Ethnic", "ElegantWear"],
                // ["Women's Kurti", "M", "Pink", 549, 18, "8901234567903", "Ethnic", "ElegantWear"],
                // ["Women's Kurti", "L", "Pink", 549, 12, "8901234567904", "Ethnic", "ElegantWear"],
                // ["Cargo Pants", "32", "Khaki", 999, 10, "8901234567905", "Pants", "OutdoorWear"],
                // ["Cargo Pants", "34", "Khaki", 999, 8, "8901234567906", "Pants", "OutdoorWear"],
                // ["Casual Hoodie", "M", "Gray", 1199, 8, "8901234567907", "Hoodies", "ComfortWear"],
                // ["Casual Hoodie", "L", "Gray", 1199, 5, "8901234567908", "Hoodies", "ComfortWear"],
                // ["Women's Leggings", "S", "Black", 349, 30, "8901234567909", "Bottoms", "ActiveWear"],
                // ["Women's Leggings", "M", "Black", 349, 25, "8901234567910", "Bottoms", "ActiveWear"],
                // ["Women's Leggings", "L", "Black", 349, 20, "8901234567911", "Bottoms", "ActiveWear"],
                // ["Designer Blazer", "M", "Navy", 2499, 5, "8901234567912", "Formal", "LuxuryWear"],
                // ["Designer Blazer", "L", "Navy", 2499, 3, "8901234567913", "Formal", "LuxuryWear"]
            ];

            const stmt = db.prepare("INSERT INTO products (name, size, color, price, stock, barcode, category, brand) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");

            initialProducts.forEach(product => {
                stmt.run(product, (err) => {
                    if (err) {
                        console.error('Error inserting product:', err);
                    }
                });
            });

            stmt.finalize();
            console.log('Initial products inserted successfully.');
        }
    });
}

// Authentication middleware
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: 'Authentication token required' });
    }

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(403).json({ error: 'Invalid or expired token' });
        }
        req.user = user;
        next();
    });
};

function serializeProduct(product) {
    if (!product) return product;
    return {
        ...product,
        imageUrl: getImageUrl(product.image_id),
    };
}

function deleteImageIfUnused(filename) {
    if (!filename) return;
    db.get('SELECT COUNT(*) AS count FROM products WHERE image_id = ?', [filename], (err, row) => {
        if (!err && row?.count === 0) deleteImage(filename);
    });
}

// API Routes

// Login endpoint
app.post('/api/auth/login', async (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required' });
    }

    db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
        if (err) {
            return res.status(500).json({ error: 'Database error' });
        }

        if (!user || !bcrypt.compareSync(password, user.password)) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }

        // Generate JWT token
        const token = jwt.sign({
            username: user.username,
            role: user.role,
            exp: Math.floor(Date.now() / 1000) + (24 * 60 * 60), // 24 hours expiry
        }, JWT_SECRET);

        res.json({ token });
    });
});

// Get all products
app.get('/api/products', (req, res) => {
    db.all("SELECT * FROM products ORDER BY name", (err, rows) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows.map(serializeProduct));
    });
});

// Get product by barcode
app.get('/api/products/barcode/:barcode', (req, res) => {
    const barcode = req.params.barcode;
    db.get("SELECT * FROM products WHERE barcode = ?", [barcode], (err, row) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        if (row) {
            res.json(serializeProduct(row));
        } else {
            res.status(404).json({ error: 'Product not found' });
        }
    });
});

// Update product details by barcode (useful when operator scans barcode to edit price/details)
app.put('/api/products/barcode/:barcode', authenticateToken, (req, res) => {
    const barcode = req.params.barcode;
    const { name, size, color, price, stock, category, brand } = req.body;

    // Validate price if provided
    if (price !== undefined && (isNaN(price) || Number(price) < 0)) {
        res.status(400).json({ error: 'Invalid price' });
        return;
    }

    db.run(`UPDATE products SET 
            name = COALESCE(?, name),
            size = COALESCE(?, size),
            color = COALESCE(?, color),
            price = COALESCE(?, price),
            stock = COALESCE(?, stock),
            category = COALESCE(?, category),
            brand = COALESCE(?, brand),
            updated_at = CURRENT_TIMESTAMP 
            WHERE barcode = ?`,
        [name, size, color, price, stock, category, brand, barcode], function (err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            if (this.changes === 0) {
                res.status(404).json({ error: 'Product not found' });
                return;
            }

            // Return the updated product
            db.get("SELECT * FROM products WHERE barcode = ?", [barcode], (err, row) => {
                if (err) {
                    res.status(500).json({ error: err.message });
                    return;
                }
                res.json({ message: 'Product updated successfully', product: row });
            });
        });
});

// Add new product
app.post('/api/products', authenticateToken, (req, res) => {
    const { name, size, color, price, stock, barcode, category, brand } = req.body;

    // Validate required fields
    if (!name || !size || !price || !stock || !barcode || !category) {
        res.status(400).json({ error: 'Missing required fields' });
        return;
    }

    db.run(`INSERT INTO products (name, size, color, price, stock, barcode, category, brand, image_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, (
            SELECT image_id FROM products
            WHERE name = ? COLLATE NOCASE AND color = ? COLLATE NOCASE AND image_id IS NOT NULL
            ORDER BY id LIMIT 1
        ))`,
        [name, size, color || 'Mixed', price, stock, barcode, category, brand || 'Generic', name, color || 'Mixed'], function (err) {
            if (err) {
                if (err.message.includes('UNIQUE constraint failed')) {
                    res.status(400).json({ error: 'Barcode already exists' });
                } else {
                    res.status(500).json({ error: err.message });
                }
                return;
            }
            res.json({
                message: 'Product added successfully',
                id: this.lastID
            });
        });
});

// Upload a product photo to the VM and attach its generated filename to the product
app.post('/api/products/:id/image', authenticateToken, productImageUpload.single('file'), (req, res) => {
    const productId = Number(req.params.id);
    if (!Number.isInteger(productId) || productId <= 0) {
        return res.status(400).json({ error: 'Invalid product id' });
    }
    if (!req.file) {
        return res.status(400).json({ error: 'A JPG, PNG, or WebP image is required' });
    }

    db.get('SELECT name, color FROM products WHERE id = ?', [productId], (err, product) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!product) return res.status(404).json({ error: 'Product not found' });

        try {
            const filename = saveImage(req.file, productId);
            db.all(`SELECT DISTINCT image_id FROM products
                WHERE name = ? COLLATE NOCASE AND color = ? COLLATE NOCASE AND image_id IS NOT NULL`,
                [product.name, product.color], (selectErr, existingImages) => {
                    if (selectErr) {
                        deleteImage(filename);
                        return res.status(500).json({ error: selectErr.message });
                    }

                    db.run(`UPDATE products SET image_id = ?, updated_at = CURRENT_TIMESTAMP
                        WHERE name = ? COLLATE NOCASE AND color = ? COLLATE NOCASE`,
                    [filename, product.name, product.color], (updateErr) => {
                        if (updateErr) {
                            deleteImage(filename);
                            return res.status(500).json({ error: updateErr.message });
                        }
                        existingImages.forEach(({ image_id }) => deleteImageIfUnused(image_id));
                        res.json({ imageUrl: getImageUrl(filename), imageName: filename });
                    });
            });
        } catch (deleteErr) {
            console.error('Product image save failed:', deleteErr);
            res.status(500).json({ error: 'Unable to save product image' });
        }
    });
});

// Remove the current VM-stored product photo
app.delete('/api/products/:id/image', authenticateToken, (req, res) => {
    const productId = Number(req.params.id);
    if (!Number.isInteger(productId) || productId <= 0) {
        return res.status(400).json({ error: 'Invalid product id' });
    }

    db.get('SELECT image_id FROM products WHERE id = ?', [productId], (err, product) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!product) return res.status(404).json({ error: 'Product not found' });
        if (!product.image_id) return res.json({ message: 'Product has no image' });

        db.run('UPDATE products SET image_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [productId], (updateErr) => {
            if (updateErr) return res.status(500).json({ error: updateErr.message });
            deleteImageIfUnused(product.image_id);
            res.json({ message: 'Product image removed' });
        });
    });
});

// Update existing product stock (restock)
app.put('/api/products/:id/restock', authenticateToken, (req, res) => {
    const { id } = req.params;
    const { additionalStock } = req.body;

    if (!additionalStock || additionalStock <= 0) {
        res.status(400).json({ error: 'Additional stock must be positive' });
        return;
    }

    db.run("UPDATE products SET stock = stock + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [additionalStock, id], function (err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            if (this.changes === 0) {
                res.status(404).json({ error: 'Product not found' });
                return;
            }
            res.json({ message: 'Stock updated successfully', changes: this.changes });
        });
});

// Update product details
app.put('/api/products/:id', authenticateToken, (req, res) => {
    const { id } = req.params;
    const { name, size, color, price, stock, category, brand } = req.body;

    db.run(`UPDATE products SET 
            name = COALESCE(?, name),
            size = COALESCE(?, size),
            color = COALESCE(?, color),
            price = COALESCE(?, price),
            stock = COALESCE(?, stock),
            category = COALESCE(?, category),
            brand = COALESCE(?, brand),
            updated_at = CURRENT_TIMESTAMP 
            WHERE id = ?`,
        [name, size, color, price, stock, category, brand, id], function (err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            if (this.changes === 0) {
                res.status(404).json({ error: 'Product not found' });
                return;
            }
            res.json({ message: 'Product updated successfully', changes: this.changes });
        });
});

// Bulk stock import from CSV-like data
app.post('/api/products/bulk-import', authenticateToken, (req, res) => {
    const { products } = req.body;

    if (!products || !Array.isArray(products)) {
        res.status(400).json({ error: 'Products array is required' });
        return;
    }

    db.serialize(() => {
        db.run("BEGIN TRANSACTION");

        let completed = 0;
        let errors = [];
        let hasError = false;

        const stmt = db.prepare(`INSERT INTO products (name, size, color, price, stock, barcode, category, brand, image_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, (
                SELECT image_id FROM products
                WHERE name = ? COLLATE NOCASE AND color = ? COLLATE NOCASE AND image_id IS NOT NULL
                ORDER BY id LIMIT 1
            ))`);

        products.forEach((product, index) => {
            const { name, size, color, price, stock, barcode, category, brand } = product;

            // Validate required fields
            if (!name || !size || !price || stock === undefined || !barcode || !category) {
                errors.push(`Row ${index + 1}: Missing required fields`);
                completed++;
                if (completed === products.length) {
                    db.run("ROLLBACK");
                    res.status(400).json({ error: 'Validation errors', details: errors });
                }
                return;
            }

            stmt.run([name, size, color || 'Mixed', price, stock, barcode, category, brand || 'Generic', name, color || 'Mixed'], (err) => {
                if (err) {
                    if (!hasError) {
                        hasError = true;
                        if (err.message.includes('UNIQUE constraint failed')) {
                            errors.push(`Row ${index + 1}: Barcode ${barcode} already exists`);
                        } else {
                            errors.push(`Row ${index + 1}: ${err.message}`);
                        }
                    }
                }

                completed++;
                if (completed === products.length) {
                    if (hasError || errors.length > 0) {
                        db.run("ROLLBACK");
                        res.status(400).json({
                            error: 'Import failed',
                            details: errors,
                            message: 'Transaction rolled back due to errors'
                        });
                    } else {
                        db.run("COMMIT");
                        res.json({
                            message: `Successfully imported ${products.length} products`,
                            imported: products.length
                        });
                    }
                }
            });
        });

        stmt.finalize();
    });
});

// Delete product
app.delete('/api/products/:id', authenticateToken, (req, res) => {
    const { id } = req.params;

    db.run("DELETE FROM products WHERE id = ?", [id], function (err) {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        if (this.changes === 0) {
            res.status(404).json({ error: 'Product not found' });
            return;
        }
        res.json({ message: 'Product deleted successfully', changes: this.changes });
    });
});

// Get categories for dropdown
app.get('/api/categories', (req, res) => {
    db.all("SELECT DISTINCT category FROM products ORDER BY category", (err, rows) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows.map(row => row.category));
    });
});

// Get brands for dropdown
app.get('/api/brands', (req, res) => {
    db.all("SELECT DISTINCT brand FROM products WHERE brand IS NOT NULL ORDER BY brand", (err, rows) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows.map(row => row.brand));
    });
});

// Create a new sale
app.post('/api/sales', authenticateToken, (req, res) => {
    const { items, total, customerName, cartDiscount, openCreditId } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'items must be a non-empty array' });
    }

    const discount = Number(cartDiscount) || 0;
    if (discount < 0) {
        return res.status(400).json({ error: 'cartDiscount must be non-negative' });
    }

    const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (discount > subtotal) {
        return res.status(400).json({ error: 'cartDiscount cannot exceed subtotal' });
    }

    const afterDiscount = Math.round((subtotal - discount) * 100) / 100;

    const finishSale = (creditAmount, creditId) => {
        const finalTotal = Math.round((afterDiscount - creditAmount) * 100) / 100;

        if (total !== undefined && Math.abs(Number(total) - finalTotal) > 0.01) {
            return res.status(400).json({ error: 'total does not match items, cartDiscount, and credit' });
        }

        db.serialize(() => {
            db.run("BEGIN TRANSACTION");

            db.run("INSERT INTO sales (total, customer_name, cart_discount) VALUES (?, ?, ?)",
                [finalTotal, customerName || null, discount], function (err) {
                    if (err) {
                        db.run("ROLLBACK");
                        res.status(500).json({ error: err.message });
                        return;
                    }

                    const saleId = this.lastID;
                    let completed = 0;
                    let hasError = false;

                    const commitSale = () => {
                        if (creditId) {
                            db.run(
                                "UPDATE open_credits SET status = 'used', used_sale_id = ? WHERE id = ? AND status = 'open'",
                                [saleId, creditId],
                                (err) => {
                                    if (err) {
                                        db.run("ROLLBACK");
                                        res.status(500).json({ error: err.message });
                                        return;
                                    }
                                    db.run("COMMIT");
                                    res.json({ message: 'Sale completed successfully', saleId });
                                }
                            );
                        } else {
                            db.run("COMMIT");
                            res.json({ message: 'Sale completed successfully', saleId });
                        }
                    };

                    items.forEach(item => {
                        db.run("INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, total_price) VALUES (?, ?, ?, ?, ?)",
                            [saleId, item.id, item.quantity, item.price, item.price * item.quantity], (err) => {
                                if (err && !hasError) {
                                    hasError = true;
                                    db.run("ROLLBACK");
                                    res.status(500).json({ error: err.message });
                                    return;
                                }

                                db.run("UPDATE products SET stock = stock - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                                    [item.quantity, item.id], (err) => {
                                        if (err && !hasError) {
                                            hasError = true;
                                            db.run("ROLLBACK");
                                            res.status(500).json({ error: err.message });
                                            return;
                                        }

                                        completed++;
                                        if (completed === items.length && !hasError) {
                                            commitSale();
                                        }
                                    });
                            });
                    });
                });
        });
    };

    if (openCreditId) {
        db.get("SELECT id, amount, status FROM open_credits WHERE id = ?", [openCreditId], (err, credit) => {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            if (!credit) {
                return res.status(404).json({ error: 'Open credit not found' });
            }
            if (credit.status !== 'open') {
                return res.status(400).json({ error: 'Credit has already been used' });
            }
            if (credit.amount > afterDiscount) {
                return res.status(400).json({ error: 'Credit amount exceeds bill total after discount' });
            }
            finishSale(credit.amount, credit.id);
        });
    } else {
        finishSale(0, null);
    }
});

// Get sales history
app.get('/api/sales', authenticateToken, (req, res) => {
    const query = `
        SELECT 
            s.id,
            s.total,
            s.cart_discount,
            s.sale_date,
            s.customer_name,
            si.product_id,
            si.quantity,
            si.unit_price,
            si.total_price,
            p.name as product_name,
            COALESCE((
                SELECT SUM(sri.quantity)
                FROM sale_return_items sri
                WHERE sri.sale_id = s.id AND sri.product_id = si.product_id
            ), 0) as returned_quantity
        FROM sales s
        LEFT JOIN sale_items si ON s.id = si.sale_id
        LEFT JOIN products p ON si.product_id = p.id
        ORDER BY s.sale_date DESC
    `;

    db.all(query, (err, rows) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }

        // Group results by sale
        const salesMap = new Map();
        rows.forEach(row => {
            if (!salesMap.has(row.id)) {
                salesMap.set(row.id, {
                    id: row.id,
                    total: row.total,
                    cartDiscount: row.cart_discount || 0,
                    date: row.sale_date,
                    customerName: row.customer_name,
                    items: []
                });
            }

            if (row.product_id) {
                salesMap.get(row.id).items.push({
                    id: row.product_id,
                    name: row.product_name,
                    quantity: row.quantity,
                    price: row.unit_price,
                    totalPrice: row.total_price,
                    returnedQuantity: row.returned_quantity || 0
                });
            }
        });

        res.json(Array.from(salesMap.values()));
    });
});

// List open store credits (owner reminder)
app.get('/api/open-credits', authenticateToken, (req, res) => {
    const status = req.query.status || 'open';
    const query = `
        SELECT
            oc.id,
            oc.sale_id,
            oc.amount,
            oc.status,
            oc.note,
            oc.created_at,
            oc.used_sale_id,
            s.customer_name,
            s.sale_date
        FROM open_credits oc
        JOIN sales s ON s.id = oc.sale_id
        WHERE oc.status = ?
        ORDER BY oc.created_at DESC
    `;

    db.all(query, [status], (err, rows) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }

        res.json(rows.map(row => ({
            id: row.id,
            saleId: row.sale_id,
            amount: row.amount,
            status: row.status,
            note: row.note,
            createdAt: row.created_at,
            usedSaleId: row.used_sale_id,
            customerName: row.customer_name,
            saleDate: row.sale_date
        })));
    });
});

// Record a sale return and create open store credit
app.post('/api/sales/:saleId/returns', authenticateToken, (req, res) => {
    const saleId = Number(req.params.saleId);
    const { items, note, creditAmount: requestedCreditAmount } = req.body;

    if (!Number.isInteger(saleId) || saleId <= 0) {
        return res.status(400).json({ error: 'Invalid sale id' });
    }
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'items must be a non-empty array' });
    }

    db.all(
        `SELECT product_id, quantity, unit_price FROM sale_items WHERE sale_id = ?`,
        [saleId],
        (err, saleItems) => {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            if (saleItems.length === 0) {
                return res.status(404).json({ error: 'Sale not found' });
            }

            db.all(
                `SELECT product_id, COALESCE(SUM(quantity), 0) as returned
                 FROM sale_return_items WHERE sale_id = ? GROUP BY product_id`,
                [saleId],
                (err, returnedRows) => {
                    if (err) {
                        res.status(500).json({ error: err.message });
                        return;
                    }

                    const returnedMap = new Map(returnedRows.map(r => [r.product_id, r.returned]));
                    const saleItemMap = new Map(saleItems.map(s => [s.product_id, s]));

                    let creditAmount = 0;
                    const returnLines = [];

                    for (const item of items) {
                        const productId = Number(item.productId);
                        const quantity = Number(item.quantity);

                        if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity <= 0) {
                            return res.status(400).json({ error: 'Each item needs a valid productId and positive quantity' });
                        }

                        const saleItem = saleItemMap.get(productId);
                        if (!saleItem) {
                            return res.status(400).json({ error: `Product ${productId} was not part of this sale` });
                        }

                        const alreadyReturned = returnedMap.get(productId) || 0;
                        const maxReturnable = saleItem.quantity - alreadyReturned;
                        if (quantity > maxReturnable) {
                            return res.status(400).json({
                                error: `Cannot return ${quantity} of product ${productId}; only ${maxReturnable} remaining`
                            });
                        }

                        creditAmount += saleItem.unit_price * quantity;
                        returnLines.push({ productId, quantity, unitPrice: saleItem.unit_price });
                    }

                    creditAmount = Math.round(creditAmount * 100) / 100;
                    if (requestedCreditAmount !== undefined) {
                        const amount = Number(requestedCreditAmount);
                        if (!Number.isFinite(amount) || amount <= 0) {
                            return res.status(400).json({ error: 'Credit amount must be a positive number' });
                        }
                        creditAmount = Math.round(amount * 100) / 100;
                    }
                    if (creditAmount <= 0) {
                        return res.status(400).json({ error: 'Credit amount must be positive' });
                    }

                    db.serialize(() => {
                        db.run('BEGIN TRANSACTION');

                        let completed = 0;
                        let hasError = false;

                        const finishReturn = (creditId) => {
                            db.run('COMMIT');
                            res.json({
                                message: 'Return recorded',
                                creditId,
                                creditAmount,
                                saleId
                            });
                        };

                        returnLines.forEach(line => {
                            db.run(
                                'INSERT INTO sale_return_items (sale_id, product_id, quantity) VALUES (?, ?, ?)',
                                [saleId, line.productId, line.quantity],
                                (err) => {
                                    if (err && !hasError) {
                                        hasError = true;
                                        db.run('ROLLBACK');
                                        res.status(500).json({ error: err.message });
                                        return;
                                    }

                                    db.run(
                                        'UPDATE products SET stock = stock + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                                        [line.quantity, line.productId],
                                        (err) => {
                                            if (err && !hasError) {
                                                hasError = true;
                                                db.run('ROLLBACK');
                                                res.status(500).json({ error: err.message });
                                                return;
                                            }

                                            completed++;
                                            if (completed === returnLines.length && !hasError) {
                                                db.run(
                                                    'INSERT INTO open_credits (sale_id, amount, note) VALUES (?, ?, ?)',
                                                    [saleId, creditAmount, note || null],
                                                    function (err) {
                                                        if (err) {
                                                            db.run('ROLLBACK');
                                                            res.status(500).json({ error: err.message });
                                                            return;
                                                        }
                                                        finishReturn(this.lastID);
                                                    }
                                                );
                                            }
                                        }
                                    );
                                }
                            );
                        });
                    });
                }
            );
        }
    );
});

// Mark open credit as used without a new sale (manual settlement)
app.patch('/api/open-credits/:id/mark-used', authenticateToken, (req, res) => {
    const creditId = Number(req.params.id);
    if (!Number.isInteger(creditId) || creditId <= 0) {
        return res.status(400).json({ error: 'Invalid credit id' });
    }

    db.run(
        "UPDATE open_credits SET status = 'used' WHERE id = ? AND status = 'open'",
        [creditId],
        function (err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            if (this.changes === 0) {
                return res.status(404).json({ error: 'Open credit not found or already used' });
            }
            res.json({ message: 'Credit marked as used' });
        }
    );
});

// Get sales analytics
app.get('/api/analytics', authenticateToken, (req, res) => {
    const queries = {
        totalSales: "SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as revenue FROM sales",
        monthlySales: `
            SELECT
                strftime('%Y-%m', sale_date) as month,
                COUNT(*) as count,
                COALESCE(SUM(total), 0) as revenue
            FROM sales
            GROUP BY strftime('%Y-%m', sale_date)
            ORDER BY month DESC
            LIMIT 12
        `,
        topProducts: `
            SELECT 
                p.name,
                p.category,
                SUM(si.quantity) as total_sold,
                SUM(si.total_price) as revenue
            FROM sale_items si
            JOIN products p ON si.product_id = p.id
            GROUP BY p.id, p.name, p.category
            ORDER BY total_sold DESC
            LIMIT 5
        `,
        lowStock: "SELECT * FROM products WHERE stock < 15 ORDER BY stock ASC"
    };

    const analytics = {};
    let completed = 0;
    const totalQueries = Object.keys(queries).length;

    Object.entries(queries).forEach(([key, query]) => {
        db.all(query, (err, rows) => {
            if (err) {
                analytics[key] = { error: err.message };
            } else {
                analytics[key] = rows;
            }

            completed++;
            if (completed === totalQueries) {
                res.json(analytics);
            }
        });
    });
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({
        status: 'OK',
        timestamp: new Date().toISOString(),
        database: 'Connected'
    });
});

// barcode api
app.post('/api/barcode/generate', async (req, res) => {
    console.log('Barcode generate endpoint hit');
    console.log('Request body:', req.body);
  try {
    const { counterName } = req.body;
    const barcode = await generateBarcode(counterName || 'clothing');
    
    res.status(200).json({
      success: true,
      barcode: barcode,
      message: 'Barcode generated successfully'
    });
  } catch (error) {
    console.error('Error generating barcode:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to generate barcode',
      error: error.message
    });
  }
});

// 404 handler - must be after all routes
app.use((req, res) => {
  console.log('404 - Route not found:', req.method, req.path);
  res.status(404).json({
    success: false,
    message: 'Endpoint not found',
    path: req.path,
    method: req.method
  });
});

// Error handling middleware

app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    // Set CORS headers on error responses
    const origin = req.get('origin');
    if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Accept');
        res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS');
    }
    // 1. CATCH MULTER-SPECIFIC ERRORS FIRST
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({
                success: false,
                message: 'Image upload failed: File size exceeds the 10MB limit.',
                error: err.code
            });
        }
        return res.status(400).json({
            success: false,
            message: 'File upload error occurred.',
            error: err.message
        });
    }

    // 2. FALLBACK TO GENERIC 500 INTERNAL ERROR (Your original logic)
    res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: err.message
    });
});

// Start server
// Express is only reachable from local machine, with all external access going through Nginx
app.listen(PORT, '127.0.0.1', () => {
    console.log(`\n========================================`);
    console.log(`✓ POS Backend Server running on http://localhost:${PORT}`);
    console.log(`✓ API endpoints available at http://localhost:${PORT}/api`);
    console.log(`✓ Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`✓ CORS allowed origins: ${allowedOrigins.join(', ')}`);
    console.log(`========================================\n`);
});

/// --- Graceful shutdown ---
function shutdown(signal) {
    console.log(`\nReceived ${signal}. Shutting down server...`);

    if (server) {
        server.close(() => {
            console.log('HTTP server closed.');

            if (db) {
                db.close((err) => {
                    if (err) {
                        console.error('Error closing DB:', err.message);
                    } else {
                        console.log('SQLite DB connection closed.');
                    }
                    process.exit(0);
                });
            } else {
                process.exit(0);
            }
        });
    } else {
        if (db) {
            db.close(() => process.exit(0));
        } else {
            process.exit(0);
        }
    }

    // Safety net: force exit after 5s if stuck
    setTimeout(() => {
        console.error('Force exiting process...');
        process.exit(1);
    }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

const generateBarcode = (counter_name) => {
    return new Promise((resolve, reject) => {
        db.serialize(() => {
            db.run("BEGIN TRANSACTION");
            
            db.run(
                "UPDATE barcode_counter SET current_value = current_value + 1 WHERE counter_name = ?",
                [counter_name],
                function(err) {
                    if (err) {
                        db.run("ROLLBACK");
                        reject(err);
                        return;
                    }
                    
                    db.get(
                        "SELECT current_value FROM barcode_counter WHERE counter_name = ?",
                        [counter_name],
                        (err, row) => {
                            if (err) {
                                db.run("ROLLBACK");
                                reject(err);
                                return;
                            }
                            
                            db.run("COMMIT");
                            const barcode = row.current_value.toString().padStart(5, '0');
                            resolve(barcode);
                        }
                    );
                }
            );
        });
    });
};

// expose an api endpoint that uses above method generateBarcode to generate barcode and return to client
