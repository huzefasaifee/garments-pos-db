# Garments POS Backend Architecture

## Overview

The Garments POS backend is a **RESTful API** built with **Node.js** and **Express.js**. It serves as the business logic layer between the React frontend and the SQLite database, handling inventory management, sales processing, analytics, and product operations.

---

## Architecture

```text
                 React Frontend
                  (Vite + React)
                        │
                HTTP REST API (JSON)
                        │
                Express.js Server
                        │
      ┌─────────────────┼─────────────────┐
      │                 │                 │
  API Routes      Business Logic     Validation
      │                 │                 │
      └─────────────────┼─────────────────┘
                        │
                SQLite Database
              (pos_database.db)
```

---

## Major Components

### 1. Express Server

- Hosts the REST API.
- Enables CORS for frontend communication.
- Parses JSON request bodies.
- Serves all API endpoints under `/api`.

### 2. API Layer

Provides endpoints for:

- Product Management
- Category Management
- Brand Management
- Inventory
- Sales
- Barcode Lookup
- Bulk Import
- Analytics

Responses are returned in JSON format.

### 3. Business Logic

Implements:

- Product CRUD operations
- Stock validation
- Inventory updates
- Sales transaction processing
- Barcode generation and lookup
- Sales analytics
- Inventory reporting

### 4. Database Layer

Uses SQLite through the `sqlite3` Node.js driver.

Database file:

```text
db/pos_database.db
```

Primary tables include:

- Items
- Sales
- Sale_Items
- Categories
- Brands
- Barcode Counter

---

## Request Flow

```text
Client Request
      │
      ▼
Express Route
      │
      ▼
Business Logic
      │
      ▼
SQLite Query
      │
      ▼
JSON Response
```

Example:

```text
GET /api/products

React Frontend
        │
        ▼
Express Route
        │
        ▼
SELECT * FROM Items
        │
        ▼
JSON Response
```

---

## Deployment Architecture

```text
Internet
    │
Cloudflare DNS
    │
HTTPS
    │
Nginx Reverse Proxy
    │
Express.js (Port 3001)
    │
SQLite Database
```

Hosted on:

- Ubuntu 24.04 LTS
- Node.js LTS
- Express.js
- Nginx
- systemd
- Cloudflare (SSL Full Strict)

---

## Key Design Principles

- Lightweight REST architecture
- SQLite for zero-maintenance local database
- Single-user optimized
- Stateless HTTP API
- JSON-based communication
- Simple deployment with minimal infrastructure
- Separation of presentation, business logic, and data storage

---

## Technology Stack

| Layer | Technology |
|--------|------------|
| Runtime | Node.js |
| Framework | Express.js |
| Database | SQLite |
| Database Driver | sqlite3 |
| API Format | REST / JSON |
| Reverse Proxy | Nginx |
| Process Manager | systemd |
| SSL | Cloudflare + Nginx |
| Frontend | React + Vite |

---

## Summary

The backend follows a simple three-tier architecture where the React frontend communicates with a stateless Express REST API, which encapsulates business logic and persists data in a local SQLite database. This design is lightweight, easy to deploy, and well-suited for a small to medium-sized single-store POS system.