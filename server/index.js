import { createServer } from 'node:http'
import { dbReady } from './db.js'
import {
  ApiError,
  adjustStock,
  advanceOrder,
  confirmPayment,
  createOrder,
  createProduct,
  createStaff,
  createTable,
  getDashboard,
  getOrder,
  getProduct,
  getProfile,
  getReport,
  getSettings,
  listOrders,
  listProducts,
  listStaff,
  listTables,
  profileOrders,
  reportCsv,
  toPosOrder,
  updateProduct,
  updateProfile,
  updateSettings,
} from './repository.js'

const port = Number(process.env.PORT ?? 8787)
const host = process.env.HOST ?? '127.0.0.1'
const allowedMethods = 'GET,POST,PATCH,OPTIONS'

function send(response, status, payload, headers = {}) {
  const body = payload === undefined ? '' : JSON.stringify(payload)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  response.end(body)
}

function sendData(response, data, status = 200) {
  send(response, status, { data })
}

function sendError(response, error) {
  if (error instanceof ApiError) {
    send(response, error.status, {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    })
    return
  }

  console.error(error)
  send(response, 500, {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Terjadi kesalahan pada server.',
    },
  })
}

async function readJson(request) {
  const chunks = []
  let size = 0

  for await (const chunk of request) {
    size += chunk.length
    if (size > 1_000_000) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Data permintaan terlalu besar.')
    }
    chunks.push(chunk)
  }

  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks).toString('utf8')
  try {
    return JSON.parse(raw)
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Format data JSON tidak valid.')
  }
}

function pathMatch(pathname, pattern) {
  const match = pathname.match(pattern)
  return match ? match.slice(1).map(decodeURIComponent) : null
}

function booleanParameter(value, fallback) {
  if (value === null) return fallback
  return value !== 'false' && value !== '0'
}

async function route(request, response) {
  await dbReady
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
  const { pathname, searchParams } = url
  const method = request.method ?? 'GET'

  if (method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': allowedMethods,
      'Access-Control-Max-Age': '86400',
    })
    response.end()
    return
  }

  response.setHeader('Access-Control-Allow-Origin', '*')

  if (method === 'GET' && pathname === '/api/health') {
    sendData(response, {
      status: 'ok',
      service: 'kopi-laju-api',
      timestamp: new Date().toISOString(),
    })
    return
  }

  if (method === 'GET' && pathname === '/api/products') {
    sendData(
      response,
      await listProducts({
        category: searchParams.get('category') ?? undefined,
        query: searchParams.get('query') ?? undefined,
        includeInactive: booleanParameter(searchParams.get('includeInactive'), false),
      }),
    )
    return
  }

  if (method === 'POST' && pathname === '/api/products') {
    sendData(response, await createProduct(await readJson(request)), 201)
    return
  }

  let match = pathMatch(pathname, /^\/api\/products\/([^/]+)$/)
  if (match && method === 'GET') {
    const product = await getProduct(match[0])
    if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Produk tidak ditemukan.')
    sendData(response, product)
    return
  }
  if (match && method === 'PATCH') {
    sendData(response, await updateProduct(match[0], await readJson(request)))
    return
  }

  match = pathMatch(pathname, /^\/api\/inventory\/([^/]+)\/adjust$/)
  if (match && method === 'POST') {
    const body = await readJson(request)
    sendData(response, await adjustStock(match[0], body.quantity, body.reason))
    return
  }

  if (pathname === '/api/orders' && method === 'GET') {
    sendData(
      response,
      await listOrders({
        status: searchParams.get('status') ?? undefined,
        type: searchParams.get('type') ?? undefined,
        query: searchParams.get('query') ?? undefined,
        includeCompleted: booleanParameter(searchParams.get('includeCompleted'), true),
        customerId: searchParams.get('customerId') ?? undefined,
        limit: Number(searchParams.get('limit') ?? 100),
      }),
    )
    return
  }
  if (pathname === '/api/orders' && method === 'POST') {
    sendData(response, await createOrder(await readJson(request)), 201)
    return
  }

  if (pathname === '/api/pos/orders' && method === 'GET') {
    const orders = await listOrders({
      includeCompleted: false,
      query: searchParams.get('query') ?? undefined,
      type: searchParams.get('type') ?? undefined,
      limit: 100,
    })
    sendData(response, orders.map(toPosOrder))
    return
  }

  match = pathMatch(pathname, /^\/api\/orders\/([^/]+)\/pay$/)
  if (match && method === 'POST') {
    sendData(response, await confirmPayment(match[0]))
    return
  }

  match = pathMatch(pathname, /^\/api\/orders\/([^/]+)\/advance$/)
  if (match && method === 'POST') {
    sendData(response, await advanceOrder(match[0]))
    return
  }

  match = pathMatch(pathname, /^\/api\/orders\/([^/]+)$/)
  if (match && method === 'GET') {
    const order = await getOrder(match[0])
    if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan.')
    sendData(response, order)
    return
  }

  if (pathname === '/api/profile' && method === 'GET') {
    const profile = await getProfile()
    if (!profile) throw new ApiError(404, 'PROFILE_NOT_FOUND', 'Profil tidak ditemukan.')
    sendData(response, profile)
    return
  }
  if (pathname === '/api/profile' && method === 'PATCH') {
    sendData(response, await updateProfile('cust-001', await readJson(request)))
    return
  }
  if (pathname === '/api/profile/orders' && method === 'GET') {
    sendData(response, await profileOrders())
    return
  }

  if (pathname === '/api/dashboard' && method === 'GET') {
    sendData(response, await getDashboard())
    return
  }

  if (pathname === '/api/reports' && method === 'GET') {
    sendData(response, await getReport(searchParams.get('period') ?? 'month'))
    return
  }
  if (pathname === '/api/reports/export' && method === 'GET') {
    const csv = `\uFEFF${await reportCsv(searchParams.get('period') ?? 'month')}`
    response.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="laporan-kopi-laju.csv"',
      'Content-Length': Buffer.byteLength(csv),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    })
    response.end(csv)
    return
  }

  if (pathname === '/api/tables' && method === 'GET') {
    sendData(response, await listTables())
    return
  }
  if (pathname === '/api/tables' && method === 'POST') {
    sendData(response, await createTable(await readJson(request)), 201)
    return
  }

  if (pathname === '/api/staff' && method === 'GET') {
    sendData(response, await listStaff())
    return
  }
  if (pathname === '/api/staff' && method === 'POST') {
    sendData(response, await createStaff(await readJson(request)), 201)
    return
  }

  if (pathname === '/api/settings' && method === 'GET') {
    sendData(response, await getSettings())
    return
  }
  if (pathname === '/api/settings' && method === 'PATCH') {
    sendData(response, await updateSettings(await readJson(request)))
    return
  }

  throw new ApiError(404, 'ROUTE_NOT_FOUND', 'Endpoint tidak ditemukan.')
}

export async function handleRequest(request, response) {
  try {
    await route(request, response)
  } catch (error) {
    sendError(response, error)
  }
}

export const server = createServer((request, response) => {
  void handleRequest(request, response)
})

if (process.env.NODE_ENV !== 'test' && process.env.VERCEL !== '1') {
  dbReady
    .then(() => {
      server.listen(port, host, () => {
        console.log(`Kopi Laju API berjalan di http://${host}:${port}`)
      })
    })
    .catch((err) => {
      console.error('Gagal terhubung ke Amazon RDS MySQL:', err)
      process.exit(1)
    })
}