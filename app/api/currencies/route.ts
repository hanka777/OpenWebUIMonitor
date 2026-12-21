import { NextRequest, NextResponse } from "next/server";
import {
  createCurrency,
  ensureTablesExist,
  getCurrencySettings,
} from "@/lib/db";
import { isAdminRequest } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureTablesExist();
    return NextResponse.json(await getCurrencySettings());
  } catch (error) {
    console.error("获取货币设置失败:", error);
    return NextResponse.json({ error: "获取货币设置失败" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "未授权" }, { status: 401 });
  }

  try {
    let data: unknown;
    try {
      data = await request.json();
    } catch {
      return NextResponse.json({ error: "无效的货币数据" }, { status: 400 });
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return NextResponse.json({ error: "无效的货币数据" }, { status: 400 });
    }

    const body = data as Record<string, unknown>;
    const code =
      typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const symbol = typeof body.symbol === "string" ? body.symbol.trim() : "";
    const usdRate = body.usd_rate;

    if (
      !/^[A-Z][A-Z0-9]{2,9}$/.test(code) ||
      !name ||
      name.length > 100 ||
      !symbol ||
      symbol.length > 10 ||
      typeof usdRate !== "number" ||
      !Number.isFinite(usdRate) ||
      usdRate <= 0 ||
      usdRate >= 10_000_000_000 ||
      Number(usdRate.toFixed(8)) !== usdRate ||
      (code === "USD" && usdRate !== 1)
    ) {
      return NextResponse.json({ error: "无效的货币数据" }, { status: 400 });
    }

    await ensureTablesExist();
    const currency = await createCurrency({
      code,
      name,
      symbol,
      usd_rate: usdRate,
    });

    if (!currency) {
      return NextResponse.json({ error: "该货币代码已存在" }, { status: 409 });
    }

    return NextResponse.json(currency, { status: 201 });
  } catch (error) {
    console.error("创建货币失败:", error);
    return NextResponse.json({ error: "创建货币失败" }, { status: 500 });
  }
}
