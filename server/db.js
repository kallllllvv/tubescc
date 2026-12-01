import 'dotenv/config'
import mysql from 'mysql2/promise'
import {
  buildSeedOrders,
  seedCustomer,
  seedProducts,
  seedSettings,
  seedStaff,
} from './seed.js'

export const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME ?? 'kopilaju',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
})

export async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params)
  return rows
}

export async function getOne(sql, params = []) {
  const rows = await query(sql, params)
  return rows[0] ?? null
}

export async function withTransaction(callback) {
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    const result = await callback(connection)
    await connection.commit()
    return result
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
}

async function createTables() {
  const statements = [
    `CREATE TABLE IF NOT EXISTS products (
      id VARCHAR(100) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      short_name VARCHAR(255) NOT NULL,
      description TEXT NOT NULL,
      price INT NOT NULL,
      category VARCHAR(100) NOT NULL,
      image VARCHAR(500) NOT NULL,
      badge VARCHAR(100),
      rating DOUBLE NOT NULL DEFAULT 0,
      stock INT NOT NULL DEFAULT 0,
      minimum_stock INT NOT NULL DEFAULT 0,
      sku VARCHAR(100) NOT NULL UNIQUE,
      calories INT,
      active TINYINT NOT NULL DEFAULT 1,
      created_at VARCHAR(50) NOT NULL,
      updated_at VARCHAR(50) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS customers (
      id VARCHAR(100) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      phone VARCHAR(50) NOT NULL UNIQUE,
      email VARCHAR(255) NOT NULL UNIQUE,
      member_since VARCHAR(50) NOT NULL,
      points INT NOT NULL DEFAULT 0,
      visits INT NOT NULL DEFAULT 0,
      loyalty_stamps INT NOT NULL DEFAULT 0,
      favorite_product_id VARCHAR(100),
      order_notifications TINYINT NOT NULL DEFAULT 1,
      promo_notifications TINYINT NOT NULL DEFAULT 0,
      created_at VARCHAR(50) NOT NULL,
      updated_at VARCHAR(50) NOT NULL,
      FOREIGN KEY (favorite_product_id) REFERENCES products(id)
    )`,
    `CREATE TABLE IF NOT EXISTS cafe_tables (
      id VARCHAR(100) PRIMARY KEY,
      number VARCHAR(20) NOT NULL UNIQUE,
      qr_code VARCHAR(255) NOT NULL UNIQUE,
      status VARCHAR(50) NOT NULL DEFAULT 'available',
      active TINYINT NOT NULL DEFAULT 1,
      created_at VARCHAR(50) NOT NULL,
      updated_at VARCHAR(50) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS orders (
      id INT PRIMARY KEY AUTO_INCREMENT,
      code VARCHAR(100) NOT NULL UNIQUE,
      sequence INT NOT NULL UNIQUE,
      customer_id VARCHAR(100),
      customer_name VARCHAR(255) NOT NULL,
      phone VARCHAR(50) NOT NULL,
      order_type VARCHAR(50) NOT NULL,
      table_number VARCHAR(20),
      payment_method VARCHAR(50) NOT NULL,
      payment_status VARCHAR(50) NOT NULL DEFAULT 'pending',
      status VARCHAR(50) NOT NULL DEFAULT 'new',
      subtotal INT NOT NULL,
      service_fee INT NOT NULL DEFAULT 0,
      total INT NOT NULL,
      note TEXT,
      loyalty_awarded TINYINT NOT NULL DEFAULT 0,
      created_at VARCHAR(50) NOT NULL,
      updated_at VARCHAR(50) NOT NULL,
      paid_at VARCHAR(50),
      completed_at VARCHAR(50),
      FOREIGN KEY (customer_id) REFERENCES customers(id)
    )`,
    `CREATE TABLE IF NOT EXISTS order_items (
      id INT PRIMARY KEY AUTO_INCREMENT,
      order_id INT NOT NULL,
      product_id VARCHAR(100) NOT NULL,
      product_name VARCHAR(255) NOT NULL,
      short_name VARCHAR(255) NOT NULL,
      quantity INT NOT NULL,
      size VARCHAR(50) NOT NULL,
      temperature VARCHAR(50) NOT NULL,
      note TEXT,
      unit_price INT NOT NULL,
      line_total INT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    )`,
    `CREATE TABLE IF NOT EXISTS payments (
      id VARCHAR(100) PRIMARY KEY,
      order_id INT NOT NULL,
      method VARCHAR(50) NOT NULL,
      amount INT NOT NULL,
      status VARCHAR(50) NOT NULL DEFAULT 'pending',
      provider VARCHAR(100) NOT NULL DEFAULT 'prototype',
      external_reference VARCHAR(100),
      expires_at VARCHAR(50),
      created_at VARCHAR(50) NOT NULL,
      paid_at VARCHAR(50),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS stock_movements (
      id INT PRIMARY KEY AUTO_INCREMENT,
      product_id VARCHAR(100) NOT NULL,
      quantity INT NOT NULL,
      stock_before INT NOT NULL,
      stock_after INT NOT NULL,
      reason VARCHAR(255) NOT NULL,
      order_id INT,
      created_at VARCHAR(50) NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (order_id) REFERENCES orders(id)
    )`,
    `CREATE TABLE IF NOT EXISTS staff (
      id VARCHAR(100) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      role VARCHAR(100) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      active TINYINT NOT NULL DEFAULT 1,
      created_at VARCHAR(50) NOT NULL,
      updated_at VARCHAR(50) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS settings (
      \`key\` VARCHAR(100) PRIMARY KEY,
      \`value\` TEXT NOT NULL,
      updated_at VARCHAR(50) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sequences (
      name VARCHAR(100) PRIMARY KEY,
      \`value\` INT NOT NULL
    )`,
  ]

  for (const sql of statements) {
    await query(sql)
  }
}

export async function seedDatabase() {
  const row = await getOne('SELECT COUNT(*) AS count FROM products')
  if (Number(row?.count ?? 0) > 0) return

  const now = new Date().toISOString()

  await withTransaction(async (conn) => {
    for (const product of seedProducts) {
      await conn.execute(
        `INSERT INTO products (
          id, name, short_name, description, price, category, image, badge, rating,
          stock, minimum_stock, sku, calories, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          product.id,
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
          now,
          now,
        ],
      )
    }

    await conn.execute(
      `INSERT INTO customers (
        id, name, phone, email, member_since, points, visits, loyalty_stamps,
        favorite_product_id, order_notifications, promo_notifications, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        seedCustomer.id,
        seedCustomer.name,
        seedCustomer.phone,
        seedCustomer.email,
        seedCustomer.memberSince,
        seedCustomer.points,
        seedCustomer.visits,
        seedCustomer.loyaltyStamps,
        seedCustomer.favoriteProductId,
        Number(seedCustomer.orderNotifications),
        Number(seedCustomer.promoNotifications),
        now,
        now,
      ],
    )

    for (let index = 1; index <= 12; index += 1) {
      const number = String(index).padStart(2, '0')
      await conn.execute(
        `INSERT INTO cafe_tables (id, number, qr_code, status, active, created_at, updated_at)
         VALUES (?, ?, ?, 'available', 1, ?, ?)`,
        [`table-${number}`, number, `kopilaju://table/${number}`, now, now],
      )
    }

    for (const member of seedStaff) {
      await conn.execute(
        `INSERT INTO staff (id, name, role, email, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [member.id, member.name, member.role, member.email, Number(member.active), now, now],
      )
    }

    for (const [key, value] of Object.entries(seedSettings)) {
      await conn.execute(
        'INSERT INTO settings (`key`, `value`, updated_at) VALUES (?, ?, ?)',
        [key, JSON.stringify(value), now],
      )
    }

    const [productRows] = await conn.execute('SELECT id, name, short_name, price FROM products')
    const productById = new Map(productRows.map((p) => [p.id, p]))

    for (const order of buildSeedOrders()) {
      const itemRows = order.items.map((item) => {
        const product = productById.get(item.productId)
        const unitPrice = product.price + (item.size === 'Large' ? 5000 : 0)
        return { ...item, product, unitPrice, lineTotal: unitPrice * item.quantity }
      })
      const subtotal = itemRows.reduce((total, item) => total + item.lineTotal, 0)
      const serviceFee = order.orderType === 'dine-in' ? 3000 : 0
      const total = subtotal + serviceFee
      const paidAt = order.paymentStatus === 'paid' ? order.createdAt : null
      const completedAt = order.status === 'completed' ? order.createdAt : null

      const [result] = await conn.execute(
        `INSERT INTO orders (
          code, sequence, customer_id, customer_name, phone, order_type, table_number,
          payment_method, payment_status, status, subtotal, service_fee, total, note,
          loyalty_awarded, created_at, updated_at, paid_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          order.code,
          order.sequence,
          order.customerId ?? null,
          order.customerName,
          order.phone,
          order.orderType,
          order.tableNumber,
          order.paymentMethod,
          order.paymentStatus,
          order.status,
          subtotal,
          serviceFee,
          total,
          order.note ?? null,
          order.status === 'completed' && order.customerId ? 1 : 0,
          order.createdAt,
          order.createdAt,
          paidAt,
          completedAt,
        ],
      )
      const orderId = Number(result.insertId)

      for (const item of itemRows) {
        await conn.execute(
          `INSERT INTO order_items (
            order_id, product_id, product_name, short_name, quantity, size,
            temperature, note, unit_price, line_total
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orderId,
            item.product.id,
            item.product.name,
            item.product.short_name,
            item.quantity,
            item.size,
            item.temperature,
            item.note ?? null,
            item.unitPrice,
            item.lineTotal,
          ],
        )
      }

      const expiresAt = new Date(new Date(order.createdAt).getTime() + 15 * 60 * 1000).toISOString()
      await conn.execute(
        `INSERT INTO payments (
          id, order_id, method, amount, status, provider, external_reference,
          expires_at, created_at, paid_at
        ) VALUES (?, ?, ?, ?, ?, 'prototype', ?, ?, ?, ?)`,
        [
          `pay-${order.sequence}`,
          orderId,
          order.paymentMethod,
          total,
          order.paymentStatus,
          `KL-${order.sequence}`,
          expiresAt,
          order.createdAt,
          paidAt,
        ],
      )
    }

    await conn.execute("INSERT INTO sequences (name, `value`) VALUES ('order', 47)")

    for (const tableNumber of ['03', '07', '11']) {
      await conn.execute(
        "UPDATE cafe_tables SET status = 'occupied', updated_at = ? WHERE number = ?",
        [now, tableNumber],
      )
    }
  })
}

export async function resetDatabase() {
  await query('DELETE FROM stock_movements')
  await query('DELETE FROM payments')
  await query('DELETE FROM order_items')
  await query('DELETE FROM orders')
  await query('DELETE FROM cafe_tables')
  await query('DELETE FROM customers')
  await query('DELETE FROM staff')
  await query('DELETE FROM settings')
  await query('DELETE FROM sequences')
  await query('DELETE FROM products')
  await seedDatabase()
}

export const dbReady = (async () => {
  await createTables()
  await seedDatabase()
  console.log('Terhubung ke Amazon RDS MySQL & tabel siap.')
})()