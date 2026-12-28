import { NextRequest, NextResponse } from "next/server";
import { validateApiKey } from "@/server/api-keys/service";
import { db } from "@/server/db";
import { products, productPackages, productQuantityConfig, categories, orders, wallets } from "@/server/db/schema";
import { eq, inArray } from "drizzle-orm";
import { createOrder, customerCancelOrder } from "@/server/orders/service";
import { AppError } from "@/server/errors";
import { assignServiceIds, getNumericServiceId } from "@/lib/smm";
import { randomUUID } from "crypto";
import { displayAmount } from "@/lib/money";

export const runtime = "nodejs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
};

/** Extract numeric integer ID from orderNo or UUID for response */
function getNumericOrderId(ord: { id: string; orderNo: string }): number {
  const digits = ord.orderNo.replace(/\D/g, "");
  if (digits.length >= 3) {
    return parseInt(digits, 10);
  }
  return getNumericServiceId(ord.id);
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

export async function GET(req: NextRequest) {
  return handleRequest(req);
}

export async function POST(req: NextRequest) {
  return handleRequest(req);
}

async function handleRequest(req: NextRequest) {
  try {
    let body: Record<string, any> = {};

    // 1) Parse parameters from GET query string
    req.nextUrl.searchParams.forEach((val, key) => {
      body[key] = val;
    });

    // 2) Safely parse POST body without double-consuming request stream
    if (req.method === "POST") {
      try {
        const rawText = await req.text();
        if (rawText) {
          try {
            const json = JSON.parse(rawText);
            body = { ...body, ...json };
          } catch {
            const params = new URLSearchParams(rawText);
            params.forEach((val, k) => {
              body[k] = val;
            });
          }
        }
      } catch {}
    }

    // Header authorization bearer fallback
    const authHeader = req.headers.get("authorization");
    if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
      body.key = body.key || authHeader.slice(7).trim();
    }

    const key = String(body.key || body.api_key || "").trim();
    let action = String(body.action || "").trim().toLowerCase();

    // Default action for /api/v2/services route
    if (!action && req.nextUrl.pathname.endsWith("/services")) {
      action = "services";
    }

    // --- PerfectPanel Provider Auto-Detect Fallback ---
    // When PerfectPanel tests a URL directly without action, it expects {"error":"Incorrect request"}
    if (!action) {
      return NextResponse.json(
        { error: "Incorrect request" },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // --- Action 1: Services Catalog ---
    // Standard SMM Panels fetch services when action=services
    if (action === "services" || action === "service") {
      return await handleServicesCatalog(CORS_HEADERS);
    }

    // --- Action 2: User Balance ---
    if (action === "balance") {
      if (!key) {
        return NextResponse.json(
          { error: "API key is required" },
          { status: 200, headers: CORS_HEADERS }
        );
      }

      const user = await validateApiKey(key);
      if (!user || user.status !== "active") {
        return NextResponse.json(
          { error: "Invalid API key" },
          { status: 200, headers: CORS_HEADERS }
        );
      }

      const [wallet] = await db
        .select()
        .from(wallets)
        .where(eq(wallets.userId, user.id))
        .limit(1);

      return NextResponse.json(
        {
          balance: wallet ? displayAmount(wallet.balance) : "0.00",
          currency: wallet?.currency || "USD",
        },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // --- Authentication Check for state-modifying actions ---
    if (!key) {
      return NextResponse.json(
        { error: "API key is required" },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    const user = await validateApiKey(key);
    if (!user || user.status !== "active") {
      return NextResponse.json(
        { error: "Invalid API key" },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // --- Action 3: Add Order ---
    if (action === "add") {
      const serviceId = String(body.service || body.package || body.service_id || "").trim();
      const link = String(body.link || body.url || body.username || body.target || body.account || "").trim();
      const quantity = body.quantity || body.qty || body.count;

      if (!serviceId) {
        return NextResponse.json(
          { error: "Incorrect request" },
          { status: 200, headers: CORS_HEADERS }
        );
      }

      const allPkgs = await db.select().from(productPackages);
      const allProds = await db.select().from(products);

      let productId: string | undefined = undefined;
      let packageId: string | undefined = undefined;
      let qtyStr: string | undefined = quantity ? String(quantity) : undefined;

      const serviceIds = assignServiceIds([...allPkgs, ...allProds]);

      // 1. Check matching package by UUID or by numeric integer ID
      const targetPkg = allPkgs.find(
        (pkg) => pkg.id === serviceId || String(serviceIds.get(pkg.id)) === serviceId
      );

      if (targetPkg) {
        productId = targetPkg.productId;
        packageId = targetPkg.id;
        if (targetPkg.packageType !== "quantity") {
          qtyStr = undefined;
        }
      } else {
        // 2. Check matching product by UUID or by numeric integer ID
        const targetProd = allProds.find(
          (prod) => prod.id === serviceId || String(serviceIds.get(prod.id)) === serviceId
        );

        if (targetProd) {
          productId = targetProd.id;
        } else {
          return NextResponse.json(
            { error: "Incorrect request" },
            { status: 200, headers: CORS_HEADERS }
          );
        }
      }

      try {
        const inputsObj: Record<string, string> = {
          link,
          url: link,
          username: link,
          target: link,
          account: link,
        };

        const result = await createOrder({
          userId: user.id,
          productId,
          packageId,
          quantity: qtyStr,
          inputs: inputsObj,
          idempotencyKey: `api-v2-${randomUUID()}`,
        });

        const numericOrderId = getNumericOrderId(result.order);

        return NextResponse.json(
          { order: numericOrderId },
          { status: 200, headers: CORS_HEADERS }
        );
      } catch (err: any) {
        return NextResponse.json(
          { error: err.message || "Failed to create order" },
          { status: 200, headers: CORS_HEADERS }
        );
      }
    }

    // --- Action 4: Order Status ---
    if (action === "status") {
      const orderId = body.order ? String(body.order).trim() : null;
      const orderIdsParam = body.orders ? String(body.orders).trim() : null;

      const userOrders = await db.select().from(orders).where(eq(orders.userId, user.id));

      if (orderId) {
        const ord = findOrderByIdOrNo(userOrders, orderId);

        if (!ord) {
          return NextResponse.json(
            { error: "Incorrect order ID" },
            { status: 200, headers: CORS_HEADERS }
          );
        }

        return NextResponse.json(
          {
            charge: displayAmount(ord.totalPrice),
            start_count: "0",
            status: mapSmmStatus(ord.status),
            remains: remainsFor(ord),
            currency: "USD",
          },
          { status: 200, headers: CORS_HEADERS }
        );
      }

      if (orderIdsParam) {
        const ids = orderIdsParam.split(",").map((s) => s.trim()).filter(Boolean);
        const responseMap: Record<string, any> = {};

        for (const id of ids) {
          const ord = findOrderByIdOrNo(userOrders, id);
          if (ord) {
            responseMap[id] = {
              charge: displayAmount(ord.totalPrice),
              start_count: "0",
              status: mapSmmStatus(ord.status),
              remains: remainsFor(ord),
              currency: "USD",
            };
          } else {
            responseMap[id] = { error: "Incorrect order ID" };
          }
        }

        return NextResponse.json(responseMap, { status: 200, headers: CORS_HEADERS });
      }

      return NextResponse.json(
        { error: "Incorrect request" },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // --- Actions 5/6: Refill — غير مدعوم؛ لا نرد بنجاح وهمي ---
    if (action === "refill" || action === "refill_status") {
      return NextResponse.json(
        { error: "Refill is not available" },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    // --- Action 7: Cancel ---
    if (action === "cancel") {
      const orderIdsParam = body.orders ? String(body.orders).trim() : null;

      if (orderIdsParam) {
        const userOrders = await db.select().from(orders).where(eq(orders.userId, user.id));
        const ids = orderIdsParam.split(",").map((s) => s.trim()).filter(Boolean);
        const responseList: { order: number | string; cancel: 1 | { error: string } }[] = [];

        // بالتتابع: كل إلغاء معاملة مالية تقفل صف المحفظة نفسه.
        for (const id of ids) {
          const order = Number(id) || id;
          const matches = userOrders.filter((o) => findOrderByIdOrNo([o], id));
          // رقم يطابق أكثر من طلب: لا نلغي بالتخمين.
          if (matches.length !== 1) {
            responseList.push({ order, cancel: { error: "Incorrect order ID" } });
            continue;
          }
          try {
            await customerCancelOrder({ orderId: matches[0].id, userId: user.id });
            responseList.push({ order, cancel: 1 });
          } catch (err) {
            const error = err instanceof AppError ? err.message : "Cancel failed";
            responseList.push({ order, cancel: { error } });
          }
        }
        return NextResponse.json(responseList, { status: 200, headers: CORS_HEADERS });
      }
    }

    return NextResponse.json(
      { error: "Incorrect request" },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: "Incorrect request" },
      { status: 200, headers: CORS_HEADERS }
    );
  }
}

/** Fetch public services list for SMM panel integration with integer service IDs */
async function handleServicesCatalog(headers: Record<string, string>) {
  try {
    const allProducts = await db
      .select({
        id: products.id,
        name: products.name,
        type: products.type,
        status: products.status,
        categoryId: products.categoryId,
        categoryName: categories.name,
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(eq(products.status, "active"));

    const servicesList: Array<{
      service: number;
      name: string;
      type: string;
      category: string;
      rate: string;
      min: string;
      max: string;
      refill: boolean;
      cancel: boolean;
    }> = [];

    const serviceIds = assignServiceIds([
      ...(await db.select({ id: productPackages.id, createdAt: productPackages.createdAt }).from(productPackages)),
      ...(await db.select({ id: products.id, createdAt: products.createdAt }).from(products)),
    ]);

    for (const p of allProducts) {
      const catName = p.categoryName || "General Services";

      if (p.type === "package") {
        const pkgs = await db
          .select()
          .from(productPackages)
          .where(eq(productPackages.productId, p.id));

        for (const pkg of pkgs) {
          if (pkg.isAvailable) {
            const rawRate = Number(pkg.salePrice || 0);
            servicesList.push({
              service: serviceIds.get(pkg.id)!,
              name: `${p.name} - ${pkg.name}`,
              type: "Default",
              category: catName,
              rate: rawRate.toFixed(2),
              min: "1",
              max: "10000",
              refill: false,
              cancel: true,
            });
          }
        }
      } else {
        const [cfg] = await db
          .select()
          .from(productQuantityConfig)
          .where(eq(productQuantityConfig.productId, p.id))
          .limit(1);

        if (cfg) {
          const rawRate = Number(cfg.pricePer1000 || 0);
          servicesList.push({
            service: serviceIds.get(p.id)!,
            name: p.name,
            type: "Default",
            category: catName,
            rate: rawRate.toFixed(2),
            min: displayAmount(cfg.minQty || "1"),
            max: cfg.maxQty ? displayAmount(cfg.maxQty) : "1000000",
            refill: false,
            cancel: true,
          });
        }
      }
    }

    return NextResponse.json(servicesList, { status: 200, headers });
  } catch {
    return NextResponse.json([], { status: 200, headers });
  }
}

function findOrderByIdOrNo(ordersList: any[], queryId: string) {
  const q = queryId.trim();
  return ordersList.find((ord) => {
    if (ord.id === q || ord.orderNo === q) return true;
    if (String(getNumericOrderId(ord)) === q) return true;
    if (ord.orderNo.replace(/\D/g, "") === q) return true;
    return false;
  });
}

/** لا تقدّم جزئيًا لدينا: المنتهي (مكتمل أو مسترجع) لا يتبقى فيه شيء. */
function remainsFor(ord: { status: string; quantity: string | null }): string {
  if (ord.status === "completed" || ord.status === "refunded") return "0";
  return ord.quantity ? displayAmount(ord.quantity) : "0";
}

function mapSmmStatus(status: string): string {
  switch (status) {
    case "pending":
    case "awaiting_payment":
    case "under_review":
      return "Pending";
    case "in_progress":
    case "sent_to_provider":
      return "In progress";
    case "completed":
      return "Completed";
    case "partially_completed":
      return "Partial";
    case "cancelled":
    case "refunded":
    case "failed":
      return "Canceled";
    default:
      return "Pending";
  }
}
