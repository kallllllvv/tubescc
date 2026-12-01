import { randomUUID } from 'node:crypto'
import { getOne, query, withTransaction } from './db.js'

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function bool(value) {
  return Boolean(Number(value))
}

function normalizePhone(value) {
  return String(value ?? '')
    .replace(/\D/g, '')
    .replace(/^62/, '')
    .replace(/^0/, '')
}

function productFromRow(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    shortName: row.short_name,
    description: row.description,
    price: Number(row.price),
    category: row.category,
    image: row.image,
    badge: row.badge ?? undefined,
    rating: Number(row.rating),
    stock: Number(row.stock),
    minimumStock: Number(row.minimum_stock),
    sku: row.sku,
    calories: row.calories ?? undefined,
    active: bool(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listProducts({ category, query: search, includeInactive = false } = {}) {
  const conditions = []
  const parameters = []

  if (!includeInactive) conditions.push('active = 1')
  if (category && category !== 'Semua') {
    conditions.push('category = ?')
    parameters.push(category)
  }
  if (search) {
    conditions.push('(LOWER(name) LIKE ? OR LOWER(short_name) LIKE ?)')
    const value = `%${String(search).toLowerCase()}%`
    parameters.push(value, value)
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = await query(`SELECT * FROM products ${where} ORDER BY category, name`, parameters)
  return rows.map(productFromRow)
}

export async function getProduct(id) {
  const row = await getOne('SELECT * FROM products WHERE id = ?', [id])
  return productFromRow(row)
}

const productCategories = new Set(['Kopi Susu', 'Espresso', 'Non Kopi', 'Pastry'])

function validatedProduct(input) {
  const name = String(input.name ?? '').trim()
  const shortName = String(input.shortName ?? name).trim()
  const description = String(input.description ?? '').trim().slice(0, 1000)
  const category = String(input.category ?? '')
  const image = String(input.image ?? '/images/kopi-susu.jpg').trim()
  const sku = String(input.sku ?? `KL-NEW-${randomUUID().slice(0, 8)}`)
    .trim()
    .toUpperCase()
  const price = Number(input.price)
  const stock = Number(input.stock ?? 0)
  const minimumStock = Number(input.minimumStock ?? 10)
  const rating = Number(input.rating ?? 0)
  const calories =
    input.calories === null || input.calories === undefined
      ? null
      : Number(input.calories)

  if (name.length < 2 || shortName.length < 2) {
    throw new ApiError(400, 'INVALID_PRODUCT_NAME', 'Nama produk tidak valid.')
  }
  if (!productCategories.has(category)) {
    throw new ApiError(400, 'INVALID_PRODUCT_CATEGORY', 'Kategori produk tidak valid.')
  }
  if (!Number.isInteger(price) || price < 0 || price > 100_000_000) {
    throw new ApiError(400, 'INVALID_PRODUCT_PRICE', 'Harga produk tidak valid.')
  }
  if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) {
    throw new ApiError(400, 'INVALID_PRODUCT_STOCK', 'Stok produk tidak valid.')
  }
  if (!Number.isInteger(minimumStock) || minimumStock < 0 || minimumStock > 1_000_000) {
    throw new ApiError(400, 'INVALID_MINIMUM_STOCK', 'Batas minimum stok tidak valid.')
  }
  if (!Number.isFinite(rating) || rating < 0 || rating > 5) {
    throw new ApiError(400, 'INVALID_PRODUCT_RATING', 'Rating produk tidak valid.')
  }
  if (calories !== null && (!Number.isInteger(calories) || calories < 0)) {
    throw new ApiError(400, 'INVALID_PRODUCT_CALORIES', 'Kalori produk tidak valid.')
  }
  if (!sku || sku.length > 80) {
    throw new ApiError(400, 'INVALID_PRODUCT_SKU', 'SKU produk tidak valid.')
  }
  if (!image || image.length > 500) {
    throw new ApiError(400, 'INVALID_PRODUCT_IMAGE', 'Gambar produk tidak valid.')
  }

  return {
    name,
    shortName,
    description,
    price,
    category,
    image,
    badge: input.badge ? String(input.badge).trim().slice(0, 80) : null,
    rating,
    stock,
    minimumStock,
    sku,
    calories,
    active: input.active !== false,
  }
}

export async function createProduct(input) {
  const now = new Date().toISOString()
  const product = validatedProduct(input)
  const id = String(
    input.id ??
      product.name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, ''),
  )
  if (!id || id.length > 100) {
    throw new ApiError(400, 'INVALID_PRODUCT_ID', 'ID produk tidak valid.')
  }
  if (await getProduct(id)) {
    throw new ApiError(409, 'PRODUCT_EXISTS', 'Produk dengan ID tersebut sudah ada.')
  }

  try {
    await query(
      `INSERT INTO products (
        id, name, short_name, description, price, category, image, badge, rating,
        stock, minimum_stock, sku, calories, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        product.name,
        product.shortName,
        product.description,
        product.price,
        product.category,
        product.image,
        product.badge,
        product.rating,
        product.stock,
        product.minimumStock,
        product.sku,
        product.calories,
        Number(product.active),
        now,
        now,
      ],
    )
  } catch (error) {
    if (String(error.message).includes('Duplicate entry')) {
      throw new ApiError(409, 'PRODUCT_CONFLICT', 'ID atau SKU produk sudah digunakan.')
    }
    throw error
  }
  return getProduct(id)
}

export async function updateProduct(id, input) {
  const existing = await getProduct(id)
  if (!existing) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Produk tidak ditemukan.')

  const next = validatedProduct({ ...existing, ...input })
  const updatedAt = new Date().toISOString()
  try {
    await query(
      `UPDATE products SET
        name = ?, short_name = ?, description = ?, price = ?, category = ?, image = ?,
        badge = ?, rating = ?, stock = ?, minimum_stock = ?, sku = ?, calories = ?,
        active = ?, updated_at = ?
      WHERE id = ?`,
      [
        next.name,
        next.shortName,
        next.description,
        next.price,
        next.category,
        next.image,
        next.badge,
        next.rating,
        next.stock,
        next.minimumStock,
        next.sku,
        next.calories,
        Number(next.active),
        updatedAt,
        id,
      ],
    )
  } catch (error) {
    if (String(error.message).includes('Duplicate entry')) {
      throw new ApiError(409, 'PRODUCT_CONFLICT', 'SKU produk sudah digunakan.')
    }
    throw error
  }
  return getProduct(id)
}

function itemProductFromRow(row) {
  return productFromRow({
    id: row.product_id,
    name: row.catalog_name ?? row.product_name,
    short_name: row.catalog_short_name ?? row.short_name,
    description: row.description ?? '',
    price: row.catalog_price ?? row.unit_price,
    category: row.category ?? 'Kopi Susu',
    image: row.image ?? '/images/kopi-susu.jpg',
    badge: row.badge,
    rating: row.rating ?? 0,
    stock: row.stock ?? 0,
    minimum_stock: row.minimum_stock ?? 0,
    sku: row.sku ?? '',
    calories: row.calories,
    active: row.active ?? 1,
    created_at: row.product_created_at ?? '',
    updated_at: row.product_updated_at ?? '',
  })
}

async function orderItems(orderId) {
  const rows = await query(
    `SELECT
      oi.*,
      p.name AS catalog_name,
      p.short_name AS catalog_short_name,
      p.description,
      p.price AS catalog_price,
      p.category,
      p.image,
      p.badge,
      p.rating,
      p.stock,
      p.minimum_stock,
      p.sku,
      p.calories,
      p.active,
      p.created_at AS product_created_at,
      p.updated_at AS product_updated_at
    FROM order_items oi
    LEFT JOIN products p ON p.id = oi.product_id
    WHERE oi.order_id = ?
    ORDER BY oi.id`,
    [orderId],
  )
  return rows.map((row) => ({
    key: `${row.product_id}-${row.size}-${row.temperature}-${row.id}`,
    product: itemProductFromRow(row),
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    size: row.size,
    temperature: row.temperature,
    note: row.note ?? '',
    lineTotal: Number(row.line_total),
  }))
}

async function paymentForOrder(orderId) {
  const payment = await getOne(
    'SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1',
    [orderId],
  )
  if (!payment) return null
  return {
    id: payment.id,
    method: payment.method,
    amount: Number(payment.amount),
    status: payment.status,
    provider: payment.provider,
    reference: payment.external_reference,
    expiresAt: payment.expires_at,
    createdAt: payment.created_at,
    paidAt: payment.paid_at,
  }
}

async function orderFromRow(row) {
  if (!row) return null
  return {
    code: row.code,
    sequence: Number(row.sequence),
    customerId: row.customer_id,
    customerName: row.customer_name,
    phone: row.phone,
    orderType: row.order_type,
    table: row.table_number ? `Meja ${row.table_number}` : null,
    tableNumber: row.table_number,
    payment: row.payment_method,
    paymentStatus: row.payment_status,
    status: row.status,
    subtotal: Number(row.subtotal),
    serviceFee: Number(row.service_fee),
    total: Number(row.total),
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    paidAt: row.paid_at,
    completedAt: row.completed_at,
    items: await orderItems(row.id),
    paymentDetails: await paymentForOrder(row.id),
  }
}

export async function getOrder(code) {
  const row = await getOne('SELECT * FROM orders WHERE code = ?', [code])
  return orderFromRow(row)
}

function elapsedLabel(createdAt) {
  const elapsedMinutes = Math.max(
    1,
    Math.round((Date.now() - new Date(createdAt).getTime()) / 60000),
  )
  if (elapsedMinutes < 60) return `${elapsedMinutes} mnt`
  return `${Math.floor(elapsedMinutes / 60)} jam`
}

export function toPosOrder(order) {
  return {
    id: `#KL-${String(order.sequence).padStart(3, '0')}`,
    code: order.code,
    customer: order.customerName,
    type: order.orderType === 'dine-in' ? 'Dine in' : 'Takeaway',
    table: order.table ?? undefined,
    items: order.items.map((item) => `${item.quantity}× ${item.product.shortName}`),
    total: order.total,
    payment: order.payment === 'qris' ? 'QRIS' : 'Tunai',
    paid: order.paymentStatus === 'paid',
    time: elapsedLabel(order.createdAt),
    status: order.status,
    note:
      order.note ||
      order.items
        .map((item) => item.note)
        .filter(Boolean)
        .join(', ') ||
      undefined,
  }
}

export async function listOrders({
  status,
  type,
  query: search,
  includeCompleted = true,
  customerId,
  limit = 100,
} = {}) {
  const conditions = []
  const parameters = []
  if (!includeCompleted) {
    conditions.push("status IN ('new', 'processing', 'ready')")
    conditions.push("(payment_status = 'paid' OR payment_method = 'cash')")
  }
  if (status) {
    conditions.push('status = ?')
    parameters.push(status)
  }
  if (type) {
    conditions.push('order_type = ?')
    parameters.push(type)
  }
  if (customerId) {
    conditions.push('customer_id = ?')
    parameters.push(customerId)
  }
  if (search) {
    conditions.push('(LOWER(code) LIKE ? OR LOWER(customer_name) LIKE ?)')
    const value = `%${String(search).toLowerCase()}%`
    parameters.push(value, value)
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100))
  const rows = await query(
    `SELECT * FROM orders ${where} ORDER BY created_at DESC LIMIT ${safeLimit}`,
    parameters,
  )
  return Promise.all(rows.map(orderFromRow))
}

async function validateOrderItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ApiError(400, 'EMPTY_ORDER', 'Pesanan harus memiliki minimal satu item.')
  }
  if (items.length > 30) {
    throw new ApiError(400, 'TOO_MANY_ITEMS', 'Terlalu banyak jenis item dalam pesanan.')
  }
  const result = []
  for (const item of items) {
    const product = await getProduct(String(item.productId))
    if (!product || !product.active) {
      throw new ApiError(
        404,
        'PRODUCT_NOT_FOUND',
        `Produk ${item.productId} tidak tersedia.`,
      )
    }
    const quantity = Number(item.quantity)
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new ApiError(400, 'INVALID_QUANTITY', 'Jumlah produk tidak valid.')
    }
    if (product.stock < quantity) {
      throw new ApiError(
        409,
        'INSUFFICIENT_STOCK',
        `Stok ${product.name} hanya tersisa ${product.stock}.`,
        { productId: product.id, available: product.stock },
      )
    }
    const size = item.size === 'Large' ? 'Large' : 'Regular'
    const temperature = item.temperature === 'Hot' ? 'Hot' : 'Ice'
    const unitPrice = product.price + (size === 'Large' ? 5000 : 0)
    result.push({
      product,
      quantity,
      size,
      temperature,
      note: String(item.note ?? '').trim().slice(0, 160),
      unitPrice,
      lineTotal: unitPrice * quantity,
    })
  }
  return result
}

async function nextOrderIdentity(conn) {
  const [rows] = await conn.execute("SELECT `value` FROM sequences WHERE name = 'order' FOR UPDATE")
  const sequence = Number(rows[0]?.value ?? 0) + 1
  await conn.execute(
    "INSERT INTO sequences (name, `value`) VALUES ('order', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)",
    [sequence],
  )
  const date = new Date()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return {
    sequence,
    code: `KL-${month}${day}-${String(sequence).padStart(3, '0')}`,
  }
}

export async function createOrder(input) {
  const customerName = String(input.customerName ?? '').trim()
  const phone = normalizePhone(input.phone)
  const orderType = input.orderType === 'takeaway' ? 'takeaway' : 'dine-in'
  const paymentMethod = input.payment === 'cash' ? 'cash' : 'qris'

  if (customerName.length < 2) {
    throw new ApiError(400, 'INVALID_CUSTOMER_NAME', 'Nama pemesan minimal 2 karakter.')
  }
  if (phone.length < 9 || phone.length > 15) {
    throw new ApiError(400, 'INVALID_PHONE', 'Nomor WhatsApp tidak valid.')
  }

  const code = await withTransaction(async (conn) => {
    const items = await validateOrderItems(input.items)
    const [custRows] = await conn.execute('SELECT id FROM customers WHERE phone = ?', [phone])
    const customer = custRows[0]
    const identity = await nextOrderIdentity(conn)
    const now = new Date().toISOString()
    const subtotal = items.reduce((total, item) => total + item.lineTotal, 0)
    const serviceFee = orderType === 'dine-in' ? 3000 : 0
    const total = subtotal + serviceFee
    const tableNumber =
      orderType === 'dine-in' ? String(input.tableNumber ?? '07').padStart(2, '0') : null

    if (tableNumber) {
      const [tableRows] = await conn.execute(
        'SELECT * FROM cafe_tables WHERE number = ? AND active = 1',
        [tableNumber],
      )
      if (!tableRows[0]) throw new ApiError(404, 'TABLE_NOT_FOUND', 'Meja tidak ditemukan.')
    }

    const [result] = await conn.execute(
      `INSERT INTO orders (
        code, sequence, customer_id, customer_name, phone, order_type, table_number,
        payment_method, payment_status, status, subtotal, service_fee, total, note,
        loyalty_awarded, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'new', ?, ?, ?, ?, 0, ?, ?)`,
      [
        identity.code,
        identity.sequence,
        customer?.id ?? null,
        customerName,
        phone,
        orderType,
        tableNumber,
        paymentMethod,
        subtotal,
        serviceFee,
        total,
        String(input.note ?? '').trim().slice(0, 160) || null,
        now,
        now,
      ],
    )
    const orderId = Number(result.insertId)

    for (const item of items) {
      await conn.execute(
        `INSERT INTO order_items (
          order_id, product_id, product_name, short_name, quantity, size,
          temperature, note, unit_price, line_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          item.product.id,
          item.product.name,
          item.product.shortName,
          item.quantity,
          item.size,
          item.temperature,
          item.note || null,
          item.unitPrice,
          item.lineTotal,
        ],
      )
      const nextStock = item.product.stock - item.quantity
      await conn.execute('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', [
        nextStock,
        now,
        item.product.id,
      ])
      await conn.execute(
        `INSERT INTO stock_movements (
          product_id, quantity, stock_before, stock_after, reason, order_id, created_at
        ) VALUES (?, ?, ?, ?, 'Pesanan baru', ?, ?)`,
        [item.product.id, -item.quantity, item.product.stock, nextStock, orderId, now],
      )
    }

    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString()
    await conn.execute(
      `INSERT INTO payments (
        id, order_id, method, amount, status, provider, external_reference,
        expires_at, created_at
      ) VALUES (?, ?, ?, ?, 'pending', 'prototype', ?, ?, ?)`,
      [`pay-${randomUUID()}`, orderId, paymentMethod, total, identity.code, expiresAt, now],
    )

    if (tableNumber) {
      await conn.execute(
        "UPDATE cafe_tables SET status = 'occupied', updated_at = ? WHERE number = ?",
        [now, tableNumber],
      )
    }

    return identity.code
  })

  return getOrder(code)
}

async function awardLoyalty(conn, orderRow, now) {
  if (!orderRow.customer_id || orderRow.loyalty_awarded) return
  const points = Math.floor(Number(orderRow.total) / 1000)
  await conn.execute(
    `UPDATE customers
     SET points = points + ?, visits = visits + 1,
         loyalty_stamps = CASE WHEN loyalty_stamps >= 7 THEN 0 ELSE loyalty_stamps + 1 END,
         updated_at = ?
     WHERE id = ?`,
    [points, now, orderRow.customer_id],
  )
  await conn.execute('UPDATE orders SET loyalty_awarded = 1 WHERE id = ?', [orderRow.id])
}

async function markOrderPaid(conn, orderRow, now) {
  if (orderRow.payment_status === 'paid') return
  await conn.execute(
    `UPDATE orders
     SET payment_status = 'paid', paid_at = ?, updated_at = ?
     WHERE id = ?`,
    [now, now, orderRow.id],
  )
  await conn.execute(
    `UPDATE payments
     SET status = 'paid', paid_at = ?
     WHERE order_id = ?`,
    [now, orderRow.id],
  )
  await awardLoyalty(conn, orderRow, now)
}

export async function confirmPayment(code) {
  await withTransaction(async (conn) => {
    const [rows] = await conn.execute('SELECT * FROM orders WHERE code = ?', [code])
    const row = rows[0]
    if (!row) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.')
    if (row.status === 'cancelled') {
      throw new ApiError(409, 'ORDER_CANCELLED', 'Pesanan sudah dibatalkan.')
    }
    const now = new Date().toISOString()
    await markOrderPaid(conn, row, now)
  })
  return getOrder(code)
}

export async function advanceOrder(code) {
  await withTransaction(async (conn) => {
    const [rows] = await conn.execute('SELECT * FROM orders WHERE code = ?', [code])
    const row = rows[0]
    if (!row) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.')
    const now = new Date().toISOString()

    if (row.payment_status !== 'paid') {
      if (row.payment_method !== 'cash') {
        throw new ApiError(409, 'PAYMENT_REQUIRED', 'Pembayaran belum dikonfirmasi.')
      }
      await markOrderPaid(conn, row, now)
      return
    }

    const nextStatus = {
      new: 'processing',
      processing: 'ready',
      ready: 'completed',
    }[row.status]
    if (!nextStatus) {
      throw new ApiError(409, 'INVALID_ORDER_STATE', 'Status pesanan tidak dapat dilanjutkan.')
    }

    await conn.execute(
      `UPDATE orders
       SET status = ?, updated_at = ?, completed_at = ?
       WHERE id = ?`,
      [nextStatus, now, nextStatus === 'completed' ? now : null, row.id],
    )

    if (nextStatus === 'completed' && row.table_number) {
      const [activeRows] = await conn.execute(
        `SELECT COUNT(*) AS count
         FROM orders
         WHERE table_number = ?
           AND id != ?
           AND status IN ('new', 'processing', 'ready')`,
        [row.table_number, row.id],
      )
      const otherActiveOrders = Number(activeRows[0]?.count ?? 0)
      await conn.execute(
        'UPDATE cafe_tables SET status = ?, updated_at = ? WHERE number = ?',
        [otherActiveOrders > 0 ? 'occupied' : 'available', now, row.table_number],
      )
    }
  })
  return getOrder(code)
}

export async function adjustStock(productId, quantity, reason = 'Penyesuaian manual') {
  const delta = Number(quantity)
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 10000) {
    throw new ApiError(400, 'INVALID_ADJUSTMENT', 'Jumlah penyesuaian stok tidak valid.')
  }

  await withTransaction(async (conn) => {
    const product = await getProduct(productId)
    if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Produk tidak ditemukan.')
    const nextStock = Math.max(0, product.stock + delta)
    const appliedDelta = nextStock - product.stock
    const now = new Date().toISOString()
    await conn.execute('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', [
      nextStock,
      now,
      productId,
    ])
    await conn.execute(
      `INSERT INTO stock_movements (
        product_id, quantity, stock_before, stock_after, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      [productId, appliedDelta, product.stock, nextStock, String(reason).slice(0, 120), now],
    )
  })
  return getProduct(productId)
}

async function customerFromRow(row) {
  if (!row) return null
  const favoriteProduct = row.favorite_product_id
    ? await getProduct(row.favorite_product_id)
    : null
  const currentMonth = new Date().toISOString().slice(0, 7)
  const cupsRow = await getOne(
    `SELECT COALESCE(SUM(oi.quantity), 0) AS total
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE o.customer_id = ?
       AND o.payment_status = 'paid'
       AND LEFT(o.created_at, 7) = ?`,
    [row.id, currentMonth],
  )
  const monthlyCups = Number(cupsRow?.total ?? 0)

  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    memberSince: row.member_since,
    points: Number(row.points),
    visits: Number(row.visits),
    monthlyCups,
    favoriteProduct,
    notifications: {
      orders: bool(row.order_notifications),
      promos: bool(row.promo_notifications),
    },
    loyalty: {
      stamps: Number(row.loyalty_stamps),
      goal: 8,
      remaining: Math.max(0, 8 - Number(row.loyalty_stamps)),
    },
  }
}

export async function getProfile(id = 'cust-001') {
  const row = await getOne('SELECT * FROM customers WHERE id = ?', [id])
  return customerFromRow(row)
}

export async function updateProfile(id = 'cust-001', input) {
  const existing = await getOne('SELECT * FROM customers WHERE id = ?', [id])
  if (!existing) throw new ApiError(404, 'PROFILE_NOT_FOUND', 'Profil tidak ditemukan.')

  const name = String(input.name ?? existing.name).trim()
  const phone = normalizePhone(input.phone ?? existing.phone)
  const email = String(input.email ?? existing.email).trim().toLowerCase()
  if (name.length < 2) throw new ApiError(400, 'INVALID_NAME', 'Nama tidak valid.')
  if (phone.length < 9) throw new ApiError(400, 'INVALID_PHONE', 'Nomor tidak valid.')
  if (!email.includes('@')) throw new ApiError(400, 'INVALID_EMAIL', 'Email tidak valid.')

  try {
    await query(
      `UPDATE customers
       SET name = ?, phone = ?, email = ?, order_notifications = ?,
           promo_notifications = ?, updated_at = ?
       WHERE id = ?`,
      [
        name,
        phone,
        email,
        input.orderNotifications === undefined
          ? existing.order_notifications
          : Number(Boolean(input.orderNotifications)),
        input.promoNotifications === undefined
          ? existing.promo_notifications
          : Number(Boolean(input.promoNotifications)),
        new Date().toISOString(),
        id,
      ],
    )
  } catch (error) {
    if (String(error.message).includes('Duplicate entry')) {
      throw new ApiError(409, 'PROFILE_CONFLICT', 'Email atau nomor sudah digunakan.')
    }
    throw error
  }
  return getProfile(id)
}

export async function profileOrders(id = 'cust-001') {
  return listOrders({ customerId: id, limit: 50 })
}

export async function listTables() {
  const rows = await query('SELECT * FROM cafe_tables WHERE active = 1 ORDER BY number')
  return rows.map((table) => ({
    id: table.id,
    number: table.number,
    qrCode: table.qr_code,
    status: table.status,
    occupied: table.status === 'occupied',
    active: bool(table.active),
  }))
}

export async function createTable(input) {
  const highestRow = await getOne(
    'SELECT MAX(CAST(number AS UNSIGNED)) AS highest FROM cafe_tables',
  )
  const number = String(input.number ?? Number(highestRow?.highest ?? 0) + 1).padStart(2, '0')
  const now = new Date().toISOString()
  try {
    await query(
      `INSERT INTO cafe_tables (id, number, qr_code, status, active, created_at, updated_at)
       VALUES (?, ?, ?, 'available', 1, ?, ?)`,
      [`table-${number}`, number, `kopilaju://table/${number}`, now, now],
    )
  } catch (error) {
    if (String(error.message).includes('Duplicate entry')) {
      throw new ApiError(409, 'TABLE_EXISTS', 'Nomor meja sudah tersedia.')
    }
    throw error
  }
  const tables = await listTables()
  return tables.find((table) => table.number === number)
}

export async function listStaff() {
  const rows = await query('SELECT * FROM staff ORDER BY active DESC, name')
  return rows.map((member) => ({
    id: member.id,
    name: member.name,
    role: member.role,
    email: member.email,
    active: bool(member.active),
  }))
}

export async function createStaff(input) {
  const name = String(input.name ?? '').trim()
  const email = String(input.email ?? '').trim().toLowerCase()
  if (name.length < 2 || !email.includes('@')) {
    throw new ApiError(400, 'INVALID_STAFF', 'Nama dan email pengguna wajib diisi.')
  }
  const now = new Date().toISOString()
  const id = `staff-${randomUUID()}`
  try {
    await query(
      `INSERT INTO staff (id, name, role, email, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [id, name, input.role ?? 'Kasir', email, now, now],
    )
  } catch (error) {
    if (String(error.message).includes('Duplicate entry')) {
      throw new ApiError(409, 'STAFF_EXISTS', 'Email pengguna sudah terdaftar.')
    }
    throw error
  }
  const staffList = await listStaff()
  return staffList.find((member) => member.id === id)
}

export async function getSettings() {
  const rows = await query('SELECT `key`, `value` FROM settings ORDER BY `key`')
  return Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value)]))
}

export async function updateSettings(input) {
  const now = new Date().toISOString()
  await withTransaction(async (conn) => {
    for (const [key, value] of Object.entries(input)) {
      if (
        [
          'storeName',
          'address',
          'whatsapp',
          'opensAt',
          'closesAt',
          'preparationEstimate',
          'dailySalesTarget',
        ].includes(key)
      ) {
        await conn.execute(
          `INSERT INTO settings (\`key\`, \`value\`, updated_at)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`), updated_at = VALUES(updated_at)`,
          [key, JSON.stringify(value), now],
        )
      }
    }
  })
  return getSettings()
}

function percentChange(current, previous) {
  if (!previous) return current ? 100 : 0
  return Math.round(((current - previous) / previous) * 1000) / 10
}

function isoDateDaysAgo(daysAgo = 0) {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  return d.toISOString().slice(0, 10)
}

async function daySummary(offset = 0) {
  const targetDate = isoDateDaysAgo(offset)
  const row = await getOne(
    `SELECT
      COALESCE(SUM(total), 0) AS revenue,
      COUNT(*) AS transactions
    FROM orders
    WHERE payment_status = 'paid'
      AND LEFT(created_at, 10) = ?`,
    [targetDate],
  )
  return {
    revenue: Number(row?.revenue ?? 0),
    transactions: Number(row?.transactions ?? 0),
  }
}

export async function getDashboard() {
  const today = await daySummary(0)
  const yesterday = await daySummary(1)
  const todayStr = isoDateDaysAgo(0)
  const yesterdayStr = isoDateDaysAgo(1)

  const todayProdRow = await getOne(
    `SELECT COALESCE(SUM(oi.quantity), 0) AS total
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE o.payment_status = 'paid' AND LEFT(o.created_at, 10) = ?`,
    [todayStr],
  )
  const productsSold = Number(todayProdRow?.total ?? 0)

  const yestProdRow = await getOne(
    `SELECT COALESCE(SUM(oi.quantity), 0) AS total
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE o.payment_status = 'paid' AND LEFT(o.created_at, 10) = ?`,
    [yesterdayStr],
  )
  const yesterdayProducts = Number(yestProdRow?.total ?? 0)

  const weekly = []
  for (let day = 6; day >= 0; day -= 1) {
    const dateStr = isoDateDaysAgo(day)
    const row = await getOne(
      `SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(id) AS transactions
       FROM orders
       WHERE LEFT(created_at, 10) = ? AND payment_status = 'paid'`,
      [dateStr],
    )
    weekly.push({
      date: dateStr,
      revenue: Number(row?.revenue ?? 0),
      transactions: Number(row?.transactions ?? 0),
    })
  }

  const bestSellersRows = await query(
    `SELECT
      oi.product_id AS productId,
      oi.product_name AS name,
      SUM(oi.quantity) AS quantity,
      SUM(oi.line_total) AS revenue
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    WHERE o.payment_status = 'paid' AND LEFT(o.created_at, 10) = ?
    GROUP BY oi.product_id, oi.product_name
    ORDER BY revenue DESC
    LIMIT 5`,
    [todayStr],
  )
  const bestSellers = bestSellersRows.map((r) => ({
    ...r,
    quantity: Number(r.quantity),
    revenue: Number(r.revenue),
  }))

  const recentOrders = await listOrders({ limit: 6 })
  const allProducts = await listProducts({ includeInactive: false })
  const lowStock = allProducts
    .filter((product) => product.stock <= product.minimumStock)
    .slice(0, 5)
  const settings = await getSettings()
  const target = Number(settings.dailySalesTarget ?? 3000000)

  return {
    date: new Date().toISOString(),
    metrics: {
      revenue: today.revenue,
      revenueChange: percentChange(today.revenue, yesterday.revenue),
      transactions: today.transactions,
      transactionChange: today.transactions - yesterday.transactions,
      averageOrder: today.transactions ? Math.round(today.revenue / today.transactions) : 0,
      averageOrderChange: percentChange(
        today.transactions ? today.revenue / today.transactions : 0,
        yesterday.transactions ? yesterday.revenue / yesterday.transactions : 0,
      ),
      productsSold,
      productsChange: productsSold - yesterdayProducts,
    },
    weekly,
    bestSellers,
    target: {
      current: today.revenue,
      target,
      remaining: Math.max(0, target - today.revenue),
      percentage: target ? Math.min(100, (today.revenue / target) * 100) : 0,
    },
    recentOrders,
    lowStock,
  }
}

export async function getReport(period = 'month') {
  let dateCondition = 'LEFT(o.created_at, 7) = ?'
  let dateParam = new Date().toISOString().slice(0, 7)

  if (period === 'day') {
    dateCondition = 'LEFT(o.created_at, 10) = ?'
    dateParam = isoDateDaysAgo(0)
  } else if (period === 'week') {
    dateCondition = 'LEFT(o.created_at, 10) >= ?'
    dateParam = isoDateDaysAgo(6)
  }

  const summaryRow = await getOne(
    `SELECT
      COALESCE(SUM(o.total), 0) AS grossRevenue,
      COUNT(o.id) AS completedTransactions,
      COALESCE(SUM(CASE WHEN o.payment_method = 'qris' THEN o.total ELSE 0 END), 0) AS qrisRevenue
    FROM orders o
    WHERE o.payment_status = 'paid' AND ${dateCondition}`,
    [dateParam],
  )
  const summary = {
    grossRevenue: Number(summaryRow?.grossRevenue ?? 0),
    completedTransactions: Number(summaryRow?.completedTransactions ?? 0),
    qrisRevenue: Number(summaryRow?.qrisRevenue ?? 0),
  }

  const prodRow = await getOne(
    `SELECT COALESCE(SUM(oi.quantity), 0) AS total
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE o.payment_status = 'paid' AND ${dateCondition}`,
    [dateParam],
  )
  const productsSold = Number(prodRow?.total ?? 0)

  const categoryRows = await query(
    `SELECT p.category AS label, SUM(oi.line_total) AS revenue
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     JOIN products p ON p.id = oi.product_id
     WHERE o.payment_status = 'paid' AND ${dateCondition}
     GROUP BY p.category
     ORDER BY revenue DESC`,
    [dateParam],
  )
  const categories = categoryRows.map((c) => ({
    label: c.label,
    revenue: Number(c.revenue),
  }))

  const bestSeller = await getOne(
    `SELECT oi.product_name AS name, SUM(oi.quantity) AS quantity
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE o.payment_status = 'paid' AND ${dateCondition}
     GROUP BY oi.product_id, oi.product_name
     ORDER BY quantity DESC
     LIMIT 1`,
    [dateParam],
  )

  const peakHour = await getOne(
    `SELECT SUBSTRING(o.created_at, 12, 2) AS hour, COUNT(*) AS total
     FROM orders o
     WHERE o.payment_status = 'paid' AND ${dateCondition}
     GROUP BY hour
     ORDER BY total DESC
     LIMIT 1`,
    [dateParam],
  )

  return {
    period,
    generatedAt: new Date().toISOString(),
    summary: { ...summary, productsSold },
    categories,
    insights: {
      peakHour: peakHour
        ? `${peakHour.hour}.00—${String(Number(peakHour.hour) + 1).padStart(2, '0')}.00`
        : '—',
      bestSeller: bestSeller?.name ?? '—',
      bestSellerQuantity: Number(bestSeller?.quantity ?? 0),
      qrisShare: summary.grossRevenue
        ? Math.round((summary.qrisRevenue / summary.grossRevenue) * 1000) / 10
        : 0,
    },
  }
}

export async function reportCsv(period = 'month') {
  const report = await getReport(period)
  const rows = [
    ['Metrik', 'Nilai'],
    ['Pendapatan kotor', report.summary.grossRevenue],
    ['Transaksi', report.summary.completedTransactions],
    ['Pendapatan QRIS', report.summary.qrisRevenue],
    ['Produk terjual', report.summary.productsSold],
    [],
    ['Kategori', 'Pendapatan'],
    ...report.categories.map((category) => [category.label, category.revenue]),
  ]
  return rows.map((row) => row.map((cell) => `"${cell ?? ''}"`).join(',')).join('\n')
}